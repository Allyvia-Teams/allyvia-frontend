import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import {
  getSummary,
  getTrends,
  createItem,
  updateItem,
  deleteItem,
  getItemDetails,
  getItemByBarcode as apiGetItemByBarcode,
  uploadCsvV1,
  downloadCsvTemplateV1,
  getInventoryItemsPage
} from 'api/inventory.api';
import { DEFAULT_ITEMS_QUERY, InventoryItemsQuery } from 'api/inventoryPaging';
import { InventoryItem, InventorySummary, InventoryTrend } from 'types/inventory';

// Use InventoryItem directly from types/inventory.ts
export type Item = InventoryItem & {
  // Additional properties from the original system
  qb_item_id?: string;
  sync_status?: string;
  last_synced?: string;
};

export interface PaginationInfo {
  current_page: number;
  total_pages: number;
  total_items: number;
  page_size: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface InventoryResponse {
  items: Item[];
  pagination: PaginationInfo;
}

interface InventoryState {
  items: Item[];
  pagination: PaginationInfo;
  loading: boolean;
  error: string | null;
  /**
   * Summary-only status. `loading`/`error` above are shared by every thunk in
   * this slice, and the items and summary fetches are dispatched concurrently
   * — each one's `fulfilled` clears the other's error, so the last to settle
   * wins. The KPI tiles need to know about their OWN call to avoid presenting
   * a locally-computed figure as though the server had returned it.
   */
  summaryLoading: boolean;
  summaryError: string | null;
  summary: InventorySummary | null;
  trends: InventoryTrend | null;
  itemDetails: InventoryItem | null;
  uploadProgress: number;
  uploadStatus: 'idle' | 'uploading' | 'success' | 'error';
  uploadResult: any | null;
  /**
   * The Items view's page. `items` holds ONE server page, never the whole
   * catalogue: `itemsQuery` is what was asked for (page, size, search,
   * filters, sort) and `pagination` what the server answered.
   * `itemsRequestId` is the LATEST request and is never cleared: only that
   * request may write the list, so a slower earlier one (a search typed a
   * moment ago) cannot overwrite it. `itemsCompanyId` is the company whose rows
   * `items` holds, and `itemsTotal` the number of rows matching the query.
   */
  itemsQuery: InventoryItemsQuery;
  itemsRequestId: string | null;
  itemsLoading: boolean;
  itemsCompanyId: string | null;
  itemsTotal: number;
}

const initialState: InventoryState = {
  items: [],
  pagination: {
    current_page: 1,
    total_pages: 0,
    total_items: 0,
    page_size: 20,
    has_next: false,
    has_previous: false
  },
  loading: false,
  error: null,
  summaryLoading: false,
  summaryError: null,
  summary: null,
  trends: null,
  itemDetails: null,
  uploadProgress: 0,
  uploadStatus: 'idle',
  uploadResult: null,
  itemsQuery: DEFAULT_ITEMS_QUERY,
  itemsRequestId: null,
  itemsLoading: false,
  itemsCompanyId: null,
  itemsTotal: 0
};

// Legacy thunk removed - using enhanced thunks only

type LegacyInventoryPage = Awaited<ReturnType<typeof getInventoryItemsPage>>;
type LegacyInventoryItem = LegacyInventoryPage['items'][number];

const selectedCompanyOf = (state: any): string | undefined => state.auth?.currentRole?.company_id;

interface FetchInventoryItemsResult {
  companyId: string;
  items: LegacyInventoryItem[];
  pagination: PaginationInfo;
}

/**
 * Changes to the Items query. Whatever is not given keeps its current value,
 * so a bare `fetchInventoryItems()` (Refresh, or after an add, edit, delete,
 * stock adjust or import) reloads the page the merchant is looking at.
 */
export type FetchInventoryItemsArg = Partial<InventoryItemsQuery> | void;

/** The query a dispatch will run: the stored one with `arg` applied. */
const nextQuery = (state: any, arg: FetchInventoryItemsArg): InventoryItemsQuery => ({
  ...((state.inventory as InventoryState | undefined)?.itemsQuery ?? DEFAULT_ITEMS_QUERY),
  ...(arg || {})
});

/**
 * ONE page of GET /inventory/, searched, filtered and sorted on the server.
 *
 * This used to walk every page into the store so the table could search and
 * paginate client-side. For Foxfire (~7,600 visible items) that was 77
 * requests on opening the view, each queued behind the others for 2-14 s.
 */
export const fetchInventoryItems = createAsyncThunk<
  FetchInventoryItemsResult,
  FetchInventoryItemsArg,
  { pendingMeta: { companyId: string | null; query: InventoryItemsQuery } }
>(
  'inventory/fetchItems',
  async (arg, { getState, signal }) => {
    const state = getState();
    const selectedCompanyId = selectedCompanyOf(state);

    if (!selectedCompanyId) {
      throw new Error('No company selected');
    }

    const response = await getInventoryItemsPage(selectedCompanyId, nextQuery(state, arg), signal);
    return { companyId: selectedCompanyId, items: response.items, pagination: response.pagination };
  },
  {
    getPendingMeta: ({ arg }, { getState }) => ({
      companyId: selectedCompanyOf(getState()) ?? null,
      query: nextQuery(getState(), arg)
    })
  }
);

/** Map a backend row to the store's Item (unchanged from the old fulfilled reducer). */
export function toItem(legacyItem: LegacyInventoryItem): Item {
  const unitPrice = parseFloat(legacyItem.unit_price || '0');
  const costPrice = parseFloat(legacyItem.cost_price || '0');
  const value = legacyItem.quantity_on_hand * unitPrice;

  return {
    id: String(legacyItem.id),
    name: legacyItem.name,
    sku: legacyItem.sku,
    description: legacyItem.description,
    quantity_on_hand: legacyItem.quantity_on_hand,
    unit_price: unitPrice,
    value: value,
    category: legacyItem.category || null,
    item_type: legacyItem.item_type as 'Inventory' | 'NonInventory' | 'Service' | undefined,
    status: legacyItem.status as 'active' | 'inactive' | 'discontinued' | undefined,
    is_active: legacyItem.is_active,
    // Additional properties from legacy system
    qb_item_id: legacyItem.qb_item_id,
    sync_status: legacyItem.sync_status,
    last_synced: legacyItem.last_synced,
    // Additional fields from backend - these were previously missing
    reorder_point: legacyItem.reorder_point,
    max_stock_level: legacyItem.max_stock_level,
    barcode: legacyItem.barcode,
    cost_price: costPrice,
    is_taxable: legacyItem.is_taxable,
    weight: legacyItem.weight ? parseFloat(legacyItem.weight) : null,
    dimensions_length: legacyItem.dimensions_length ? parseFloat(legacyItem.dimensions_length) : null,
    dimensions_width: legacyItem.dimensions_width ? parseFloat(legacyItem.dimensions_width) : null,
    dimensions_height: legacyItem.dimensions_height ? parseFloat(legacyItem.dimensions_height) : null,
    location: legacyItem.location,
    bin_location: legacyItem.bin_location,
    size: (legacyItem as any).size || '',
    color: (legacyItem as any).color || '',
    product: (legacyItem as any).product ?? null,
    // Recurring items R1/R2: carried only when the server sent them (the switch is on), so an off row is unchanged.
    ...(typeof legacyItem.is_recurring === 'boolean' ? { is_recurring: legacyItem.is_recurring } : {}),
    ...(legacyItem.stock_state !== undefined ? { stock_state: legacyItem.stock_state } : {}),
    // Recurring items R4/R7: the low-stock number and its source, also only when sent.
    ...(legacyItem.low_stock_point !== undefined ? { low_stock_point: legacyItem.low_stock_point } : {}),
    ...(typeof legacyItem.low_stock_point_source === 'string' ? { low_stock_point_source: legacyItem.low_stock_point_source } : {})
  };
}

export const fetchInventorySummary = createAsyncThunk('inventory/fetchSummary', async () => {
  const response = await getSummary();
  return response;
});

export const fetchInventoryTrends = createAsyncThunk('inventory/fetchTrends', async () => {
  const response = await getTrends();
  return response;
});

export const createInventoryItem = createAsyncThunk(
  'inventory/createItem',
  async (itemData: Partial<InventoryItem>, { getState, dispatch }) => {
    const state = getState() as any;
    const currentRole = state.auth?.currentRole;
    const selectedCompanyId = currentRole?.company_id;

    if (!selectedCompanyId) {
      throw new Error('No company selected');
    }

    const response = await createItem(itemData, selectedCompanyId);

    // Refresh all inventory data after successful creation
    await Promise.all([
      dispatch(fetchInventoryItems() as any),
      dispatch(fetchInventorySummary() as any),
      dispatch(fetchInventoryTrends() as any)
    ]);

    return response;
  }
);

export const updateInventoryItem = createAsyncThunk(
  'inventory/updateItem',
  async ({ itemId, itemData }: { itemId: string; itemData: Partial<InventoryItem> }, { getState, dispatch }) => {
    const state = getState() as any;
    const currentRole = state.auth?.currentRole;
    const selectedCompanyId = currentRole?.company_id;

    if (!selectedCompanyId) {
      throw new Error('No company selected');
    }

    const response = await updateItem(itemId, itemData, selectedCompanyId);

    // Refresh all inventory data after successful update
    await Promise.all([
      dispatch(fetchInventoryItems() as any),
      dispatch(fetchInventorySummary() as any),
      dispatch(fetchInventoryTrends() as any)
    ]);

    return response;
  }
);

export const deleteInventoryItem = createAsyncThunk(
  'inventory/deleteItem',
  async ({ itemId }: { itemId: string }, { getState, dispatch }) => {
    const state = getState() as any;
    const currentRole = state.auth?.currentRole;
    const selectedCompanyId = currentRole?.company_id;

    if (!selectedCompanyId) {
      throw new Error('No company selected');
    }

    const response = await deleteItem(itemId, selectedCompanyId);

    // Refresh all inventory data after successful deletion
    await Promise.all([
      dispatch(fetchInventoryItems() as any),
      dispatch(fetchInventorySummary() as any),
      dispatch(fetchInventoryTrends() as any)
    ]);

    return { ...response, itemId };
  }
);

export const fetchInventoryItemDetails = createAsyncThunk('inventory/fetchItemDetails', async (itemId: string, { getState }) => {
  const state = getState() as any;
  const currentRole = state.auth?.currentRole;
  const selectedCompanyId = currentRole?.company_id;

  if (!selectedCompanyId) {
    throw new Error('No company selected');
  }

  const response = await getItemDetails(itemId, selectedCompanyId);
  return response;
});

export const uploadCsvFile = createAsyncThunk('inventory/uploadCsv', async (file: File, { dispatch, rejectWithValue }) => {
  try {
    const response = await uploadCsvV1(file, (progress: number) => {
      dispatch(setUploadProgress(progress));
    });
    // refresh items, summary, and trends after upload
    await Promise.all([
      dispatch(fetchInventoryItems() as any),
      dispatch(fetchInventorySummary() as any),
      dispatch(fetchInventoryTrends() as any)
    ]);
    return response;
  } catch (error: any) {
    // Extract error details from response
    const errorData = error.response?.data || { error: error.message || 'Failed to upload CSV file' };
    return rejectWithValue(errorData);
  }
});

export const downloadCsvTemplate = createAsyncThunk('inventory/downloadTemplate', async () => {
  const blob = await downloadCsvTemplateV1();
  return blob;
});

export const getItemByBarcode = createAsyncThunk('inventory/getItemByBarcode', async (barcode: string, { getState }) => {
  const state = getState() as any;
  const currentRole = state.auth?.currentRole;
  const selectedCompanyId = currentRole?.company_id;

  if (!selectedCompanyId) {
    throw new Error('No company selected');
  }

  const response = await apiGetItemByBarcode(barcode, selectedCompanyId);
  return response;
});

const inventorySlice = createSlice({
  name: 'inventory',
  initialState,
  reducers: {
    updateItemList: (state, action: PayloadAction<Item[]>) => {
      state.items = action.payload;
    },
    clearError: (state) => {
      state.error = null;
    },
    setLoading: (state, action: PayloadAction<boolean>) => {
      state.loading = action.payload;
    },
    setUploadProgress: (state, action: PayloadAction<number>) => {
      state.uploadProgress = action.payload;
    },
    resetUpload: (state) => {
      state.uploadProgress = 0;
      state.uploadStatus = 'idle';
      state.uploadResult = null;
    },
    setPage: (state, action: PayloadAction<number>) => {
      state.pagination.current_page = action.payload;
    },
    setPageSize: (state, action: PayloadAction<number>) => {
      state.pagination.page_size = action.payload;
      state.pagination.current_page = 1;
    }
  },
  extraReducers: (builder) => {
    // Legacy fetchItemsFromInventory reducers removed

    // Enhanced fetchInventoryItems
    builder
      .addCase(fetchInventoryItems.pending, (state, action) => {
        state.itemsLoading = true;
        state.error = null;
        state.itemsRequestId = action.meta.requestId;
        state.itemsQuery = action.meta.query;
        // Another company's rows never stay on screen under this one's query.
        if (state.itemsCompanyId && state.itemsCompanyId !== action.meta.companyId) {
          state.items = [];
          state.itemsTotal = 0;
          state.itemsCompanyId = null;
        }
      })
      .addCase(fetchInventoryItems.fulfilled, (state, action) => {
        // A request superseded by a newer one must not overwrite its result.
        if (state.itemsRequestId !== action.meta.requestId) return;
        state.itemsLoading = false;
        state.items = action.payload.items.map(toItem);
        state.itemsCompanyId = action.payload.companyId;
        state.itemsTotal = action.payload.pagination.total_items;
        state.pagination = action.payload.pagination;
        // Asking past the end (the last row of the last page was deleted)
        // gets the server's last page; keep the query in step with it.
        if (action.payload.pagination.current_page >= 1) {
          state.itemsQuery = { ...state.itemsQuery, page: action.payload.pagination.current_page };
        }
        state.error = null;
      })
      .addCase(fetchInventoryItems.rejected, (state, action) => {
        // A superseded request's failure or abort says nothing about the current one.
        if (state.itemsRequestId !== action.meta.requestId) return;
        state.itemsLoading = false;
        // An abort is the page being left, not a failure: nothing to report.
        // Every real failure still lands in `error` exactly as before (ALL-103).
        if (action.meta.aborted) return;
        state.error = action.error.message || 'Failed to fetch inventory items';
      });

    // Fetch Summary
    builder
      .addCase(fetchInventorySummary.pending, (state) => {
        state.loading = true;
        state.error = null;
        state.summaryLoading = true;
        state.summaryError = null;
      })
      .addCase(fetchInventorySummary.fulfilled, (state, action) => {
        state.loading = false;
        state.summary = action.payload;
        state.error = null;
        state.summaryLoading = false;
        state.summaryError = null;
      })
      .addCase(fetchInventorySummary.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to fetch inventory summary';
        state.summaryLoading = false;
        state.summaryError = action.error.message || 'Failed to fetch inventory summary';
      });

    // Fetch Trends
    builder
      .addCase(fetchInventoryTrends.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchInventoryTrends.fulfilled, (state, action) => {
        state.loading = false;
        state.trends = action.payload;
        state.error = null;
      })
      .addCase(fetchInventoryTrends.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to fetch inventory trends';
      });

    // Create Item
    builder
      .addCase(createInventoryItem.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(createInventoryItem.fulfilled, (state, action) => {
        state.loading = false;
        // Data will be refreshed by the fetchInventoryItems call in the thunk
        state.error = null;
      })
      .addCase(createInventoryItem.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to create inventory item';
      });

    // Update Item
    builder
      .addCase(updateInventoryItem.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(updateInventoryItem.fulfilled, (state, action) => {
        state.loading = false;
        // Data will be refreshed by the fetchInventoryItems call in the thunk
        state.error = null;
      })
      .addCase(updateInventoryItem.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to update inventory item';
      });

    // Delete Item
    builder
      .addCase(deleteInventoryItem.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(deleteInventoryItem.fulfilled, (state, action) => {
        state.loading = false;
        // Data will be refreshed by the fetchInventoryItems call in the thunk
        state.error = null;
      })
      .addCase(deleteInventoryItem.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to delete inventory item';
      });

    // Upload CSV
    builder
      .addCase(uploadCsvFile.pending, (state) => {
        state.uploadStatus = 'uploading';
        state.uploadProgress = 0;
        state.error = null;
      })
      .addCase(uploadCsvFile.fulfilled, (state, action) => {
        state.uploadStatus = 'success';
        state.uploadResult = action.payload;
        state.error = null;
      })
      .addCase(uploadCsvFile.rejected, (state, action) => {
        state.uploadStatus = 'error';
        const errorPayload = action.payload as any;
        // Store error details in uploadResult so StepImportResult can display them
        state.uploadResult = errorPayload || {
          error: action.error.message || 'Failed to upload CSV file',
          errors: [],
          csvData: []
        };
        state.error = errorPayload?.error || errorPayload?.details || action.error.message || 'Failed to upload CSV file';
      });

    // Download Template
    builder
      .addCase(downloadCsvTemplate.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(downloadCsvTemplate.fulfilled, (state) => {
        state.loading = false;
        state.error = null;
      })
      .addCase(downloadCsvTemplate.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to download CSV template';
      });

    // Get Item by Barcode
    builder
      .addCase(getItemByBarcode.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(getItemByBarcode.fulfilled, (state, action) => {
        state.loading = false;
        state.error = null;
      })
      .addCase(getItemByBarcode.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to lookup item by barcode';
      });

    // Fetch Item Details
    builder
      .addCase(fetchInventoryItemDetails.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchInventoryItemDetails.fulfilled, (state, action) => {
        state.loading = false;
        state.itemDetails = {
          ...action.payload,
          id: String(action.payload.id || '')
        };
        state.error = null;
      })
      .addCase(fetchInventoryItemDetails.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || 'Failed to fetch item details';
      });
  }
});

export const { updateItemList, clearError, setLoading, setUploadProgress, resetUpload, setPage, setPageSize } = inventorySlice.actions;
export default inventorySlice.reducer;
