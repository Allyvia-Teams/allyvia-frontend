// views/inventory/index.tsx
// Main Inventory Management Page using AllyviaPaginatedTable

import React from 'react';
import { useSnackbar } from 'notistack';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box,
  Typography,
  Stack,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Tooltip,
  LinearProgress,
  FormControlLabel,
  Switch
} from '@mui/material';
import { TableColumnConfig } from 'ui-component/common/AllyviaPaginatedTable';
import ConfirmDelete from 'ui-component/common/ConfirmDelete';
import MainCard from 'ui-component/cards/MainCard';
import { PageHeader } from 'ui-component/frame';
import { useDispatch, useSelector } from 'store';
import { fetchInventoryItems, fetchInventorySummary, deleteInventoryItem, updateInventoryItem, toItem, Item } from 'store/slices/inventory';
import { getItemDetails, getInventoryItemsPage } from 'api/inventory.api';
import {
  DEFAULT_ITEMS_QUERY,
  ITEMS_MAX_PAGE_SIZE,
  ITEMS_ORDERING_FIELDS,
  ITEMS_PAGE_SIZE_OPTIONS,
  InventoryItemsQuery,
  fetchPagesInSequence,
  orderingFromSort,
  sortFromOrdering
} from 'api/inventoryPaging';
import { ServerTableControl } from 'ui-component/common/AllyviaPaginatedTable';
import { getItemStock, listLocations, ItemStockResponse, Location } from 'api/inventoryStock.api';
import {
  IconFileTypeCsv,
  IconPlus,
  IconRefresh,
  IconDownload,
  IconEye,
  IconEdit,
  IconTrash,
  IconBan,
  IconCircleCheck,
  IconScan,
  IconPackageImport,
  IconAdjustments
} from '@tabler/icons-react';
import { formatRatio, ratioOf } from 'utils/financeFormat';
import { downloadInventoryTableCsv } from 'utils/reports/inventory/exportInventoryCsv';
import { downloadInventoryPdf } from 'utils/reports/inventory/inventoryPdfReport';
import { loadLogoAsDataUrl } from 'utils/reports/ReportUtils';
import logoUrl from 'assets/images/allyvia_logo.svg';
import {
  InventoryCSVImportModal,
  InventoryStats,
  InventoryTable,
  InventoryModal,
  InventoryDetailsModal,
  BarcodeScannerModal,
  LabelPrintModal
} from 'ui-component/inventory';
import { withGarmentFields } from './garmentFields';
import StockAdjustDialog from './StockAdjustDialog';
import { bulkDone, itemIdsFrom, quantityTone, recurringCell, recurringError, recurringPayload } from './recurring';
import { lowStockNumberWords, showsLowStockNumbers } from './reorder';
import { RECURRING_QUERY_KEY } from './useRecurringSummary';
import { setRecurring } from 'api/inventoryRecurring.api';
import { withoutParam } from './tabs';

/** Wait this long after the last keystroke before asking the server. */
const SEARCH_DEBOUNCE_MS = 300;

const ITEM_TYPE_OPTIONS = ['Inventory', 'NonInventory', 'Service'];
const STATUS_OPTIONS = ['active', 'inactive', 'discontinued'];

const InventoryPage: React.FC = () => {
  const dispatch = useDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currentRole } = useSelector((state) => state.auth);
  const { loading, items, summary, uploadStatus, uploadProgress, itemsTotal, itemsLoading, itemsQuery, itemsCompanyId } = useSelector(
    (state) => state.inventory
  );

  // What the merchant is typing. The store's itemsQuery is what the server was
  // last asked; these catch up with it after a pause in typing.
  const [searchInput, setSearchInput] = React.useState(itemsQuery.search);
  const [categoryInput, setCategoryInput] = React.useState(itemsQuery.category);

  // Export walks every page of the current filter, one request at a time.
  const [exportProgress, setExportProgress] = React.useState<string | null>(null);
  const exportAbortRef = React.useRef<AbortController | null>(null);

  const [isImportOpen, setIsImportOpen] = React.useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = React.useState(false);

  // Modal states
  const [detailsModalOpen, setDetailsModalOpen] = React.useState(false);
  const [inventoryModalOpen, setInventoryModalOpen] = React.useState(false);
  const [inventoryModalMode, setInventoryModalMode] = React.useState<'add' | 'edit'>('add');
  const [selectedItem, setSelectedItem] = React.useState<any>(null);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkPrintOpen, setBulkPrintOpen] = React.useState(false);
  const [markingRecurring, setMarkingRecurring] = React.useState(false);
  const { enqueueSnackbar } = useSnackbar();
  const queryClient = useQueryClient();

  // Delete confirmation state
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [itemToDelete, setItemToDelete] = React.useState<any>(null);
  // export menu state
  const [exportAnchorEl, setExportAnchorEl] = React.useState<null | HTMLElement>(null);
  const exportMenuOpen = Boolean(exportAnchorEl);

  const [adjustOpen, setAdjustOpen] = React.useState(false);
  const [adjustItem, setAdjustItem] = React.useState<any>(null);
  const [adjustStock, setAdjustStock] = React.useState<ItemStockResponse | null>(null);
  const [locations, setLocations] = React.useState<Location[]>([]);

  // One page on open: the page last shown, or page 1 of an unfiltered list when
  // the rows held are another company's. Aborted if the view is left first.
  React.useEffect(() => {
    const otherCompany = Boolean(itemsCompanyId && currentRole?.company_id && itemsCompanyId !== currentRole.company_id);
    if (otherCompany) {
      setSearchInput('');
      setCategoryInput('');
    }
    const request = dispatch(fetchInventoryItems(otherCompany ? DEFAULT_ITEMS_QUERY : undefined) as any);
    dispatch(fetchInventorySummary() as any);
    return () => {
      request?.abort?.();
      exportAbortRef.current?.abort();
    };
    // Mount (and company switch) only; later loads are driven by the query.
  }, [dispatch, currentRole?.company_id]);

  // Changes made together go out as one request. Clicking a column header
  // makes the grid reset to page 1 and then report the new sort from a render
  // later; without this that was two requests, the first thrown away.
  const pendingChangeRef = React.useRef<Partial<InventoryItemsQuery> | null>(null);
  const runQuery = React.useCallback(
    (change: Partial<InventoryItemsQuery>) => {
      const scheduled = pendingChangeRef.current !== null;
      pendingChangeRef.current = { ...(pendingChangeRef.current ?? {}), ...change };
      if (scheduled) return;
      setTimeout(() => {
        const merged = pendingChangeRef.current ?? {};
        pendingChangeRef.current = null;
        dispatch(fetchInventoryItems(merged) as any);
      }, 0);
    },
    [dispatch]
  );

  // Search and category go to the server after a pause in typing, from page 1.
  React.useEffect(() => {
    if (searchInput === itemsQuery.search && categoryInput === itemsQuery.category) return undefined;
    const timer = setTimeout(() => runQuery({ search: searchInput, category: categoryInput, page: 1 }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, categoryInput, itemsQuery.search, itemsQuery.category, runQuery]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await listLocations();
        if (!cancelled) setLocations(rows.filter((l) => l.is_active));
      } catch {
        // Adjust dialog falls back to company default when locations fail to load.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const processedItemDeepLinkRef = React.useRef<string | null>(null);
  const itemIdParam = searchParams.get('itemId');

  React.useEffect(() => {
    if (!itemIdParam || !currentRole?.company_id || processedItemDeepLinkRef.current === itemIdParam) {
      return;
    }

    let cancelled = false;

    const openInventoryRecord = async () => {
      const existingItem = items.find((item) => String(item.id) === itemIdParam);
      try {
        const item = existingItem || (await getItemDetails(itemIdParam, currentRole.company_id));
        if (!cancelled) {
          setSelectedItem(item);
          setDetailsModalOpen(true);
          processedItemDeepLinkRef.current = itemIdParam;
          setSearchParams((prev) => withoutParam(prev, 'itemId'), { replace: true });
        }
      } catch {
        if (!cancelled) {
          processedItemDeepLinkRef.current = itemIdParam;
          setSearchParams((prev) => withoutParam(prev, 'itemId'), { replace: true });
        }
      }
    };

    void openInventoryRecord();

    return () => {
      cancelled = true;
    };
  }, [currentRole?.company_id, itemIdParam, items, setSearchParams]);

  // withGarmentFields projects style name / style code / size / colour onto
  // each row as top-level strings, so the columns can render them. Order is the
  // server's: it always sorts active, then discontinued, then inactive, and the
  // chosen column within that.
  const rows = React.useMemo(() => withGarmentFields([...items]), [items]);

  // Selection can span pages (the grid keeps ids it cannot see), so remember
  // every row shown, to hand the label printer the rows behind the ids.
  const seenRowsRef = React.useRef(new Map<string, (typeof rows)[number]>());
  React.useEffect(() => {
    rows.forEach((row) => seenRowsRef.current.set(String(row.id), row));
  }, [rows]);
  const selectedRows = React.useMemo(
    () => selectedIds.map((id) => seenRowsRef.current.get(id)).filter((row): row is (typeof rows)[number] => Boolean(row)),
    // rows: a selection made on this page resolves once the page is in.

    [selectedIds, rows]
  );

  const server: ServerTableControl = {
    rowCount: itemsTotal,
    page: Math.max(0, itemsQuery.page - 1),
    pageSize: itemsQuery.pageSize,
    pageSizeOptions: ITEMS_PAGE_SIZE_OPTIONS,
    onPaginationChange: (page, pageSize) =>
      runQuery(pageSize !== itemsQuery.pageSize ? { page: 1, pageSize: Math.min(pageSize, ITEMS_MAX_PAGE_SIZE) } : { page: page + 1 }),
    search: searchInput,
    onSearchChange: setSearchInput,
    searchPlaceholder: 'Search name, SKU or description…',
    filters: { category: categoryInput, item_type: itemsQuery.itemType, status: itemsQuery.status },
    onFilterChange: (field, value) => {
      if (field === 'category') setCategoryInput(value);
      else if (field === 'item_type') runQuery({ itemType: value, page: 1 });
      else if (field === 'status') runQuery({ status: value, page: 1 });
    },
    onClearFilters: () => {
      setSearchInput('');
      setCategoryInput('');
      runQuery({ search: '', category: '', itemType: '', status: '', page: 1 });
    },
    filterOptions: { item_type: ITEM_TYPE_OPTIONS, status: STATUS_OPTIONS },
    sortableFields: ITEMS_ORDERING_FIELDS,
    sort: sortFromOrdering(itemsQuery.ordering),
    onSortChange: (sort) => runQuery({ ordering: orderingFromSort(sort), page: 1 }),
    loading: itemsLoading,
    toolbarExtra: (
      <Tooltip title="Items from a shared POS catalogue that are not stocked at any of your stores are hidden unless you ask for them.">
        <FormControlLabel
          sx={{ ml: 1, mr: 0 }}
          control={
            <Switch
              size="small"
              checked={itemsQuery.includeHidden}
              onChange={(e) => runQuery({ includeHidden: e.target.checked, page: 1 })}
            />
          }
          label={<Typography variant="caption">Show hidden</Typography>}
        />
      </Tooltip>
    )
  };

  /**
   * Every row matching the current search and filters, for an export. Fetched
   * one page after another, never together, and only when asked for.
   */
  const loadAllMatching = async (): Promise<Item[] | null> => {
    const companyId = currentRole?.company_id;
    if (!companyId) return null;
    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    const query: InventoryItemsQuery = { ...itemsQuery, pageSize: ITEMS_MAX_PAGE_SIZE };
    setExportProgress('Preparing export…');
    try {
      const all = await fetchPagesInSequence({
        fetchPage: (page) => getInventoryItemsPage(companyId, { ...query, page }, controller.signal),
        signal: controller.signal,
        onProgress: (loaded, total) =>
          setExportProgress(`Preparing export: ${loaded.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} items…`)
      });
      return all.map(toItem);
    } catch (error) {
      if (!controller.signal.aborted) console.error('Failed to load items for export:', error);
      return null;
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExportProgress(null);
      }
    }
  };

  const handleOpenExport = (e: React.MouseEvent<HTMLElement>) => setExportAnchorEl(e.currentTarget);
  const handleCloseExport = () => setExportAnchorEl(null);
  const handleExportCsv = async () => {
    handleCloseExport();
    const all = await loadAllMatching();
    if (!all) return;
    downloadInventoryTableCsv(`inventory_${new Date().toISOString().slice(0, 10)}.csv`, withGarmentFields(all));
  };
  const handleExportPdf = async () => {
    handleCloseExport();
    const allItems = await loadAllMatching();
    if (!allItems) return;
    try {
      const title = 'Inventory Report';
      const subtitle = `Generated on ${new Date().toLocaleDateString()}`;
      const logoDataUrl = await loadLogoAsDataUrl(logoUrl as unknown as string).catch(() => undefined);

      const totalItems = summary?.unique_items ?? summary?.total_items ?? allItems.length;
      const totalQoh = summary?.total_quantity_on_hand ?? allItems.reduce((a, b) => a + (b.quantity_on_hand || 0), 0);
      const lowStock =
        summary?.low_stock ??
        allItems.filter(
          (i) => i.item_type === 'Inventory' && (i.quantity_on_hand || 0) > 0 && (i.quantity_on_hand || 0) <= (i.reorder_point || 0)
        ).length;
      const outOfStock =
        summary?.out_of_stock ?? allItems.filter((i) => i.item_type === 'Inventory' && (i.quantity_on_hand || 0) === 0).length;
      const totalValue = summary?.inventory_value ?? allItems.reduce((a, b) => a + (b.unit_price || 0) * (b.quantity_on_hand || 0), 0);

      const kpis = [
        { label: 'Unique Items', value: totalItems },
        { label: 'Total QOH', value: totalQoh },
        { label: 'Low Stock', value: lowStock },
        { label: 'Out of Stock', value: outOfStock },
        {
          label: 'Inventory Value',
          value: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(totalValue) || 0)
        },
        {
          label: 'Average Item Price',
          // Em dash when nothing is on hand — the average is undefined, and the
          // old (value || 0) / (qoh || 1) fallback reported the whole inventory
          // value as a per-unit price.
          value: formatRatio(ratioOf(totalValue, totalQoh))
        }
      ];

      // Generate categories data from current inventory allItems
      const categoryMap = new Map<string, { total_quantity: number; total_value: number }>();

      allItems.forEach((item) => {
        if (item.item_type === 'Inventory' && item.category) {
          const category = item.category;
          const quantity = item.quantity_on_hand || 0;
          const value = (item.unit_price || 0) * quantity;

          if (categoryMap.has(category)) {
            const existing = categoryMap.get(category)!;
            existing.total_quantity += quantity;
            existing.total_value += value;
          } else {
            categoryMap.set(category, { total_quantity: quantity, total_value: value });
          }
        }
      });

      const totalCategoryValue = Array.from(categoryMap.values()).reduce((sum, cat) => sum + cat.total_value, 0);

      const categories = Array.from(categoryMap.entries()).map(([category, data]) => ({
        category,
        total_quantity: data.total_quantity,
        total_value: data.total_value,
        percentage: totalCategoryValue > 0 ? (data.total_value / totalCategoryValue) * 100 : 0
      }));

      const alerts = allItems
        .filter(
          (i) =>
            i.item_type === 'Inventory' &&
            ((i.quantity_on_hand || 0) === 0 || ((i.reorder_point ?? -1) >= 0 && (i.quantity_on_hand || 0) <= (i.reorder_point ?? -1)))
        )
        .map((i) => ({ name: i.name, sku: i.sku ?? '', qty: i.quantity_on_hand || 0, reorder_point: i.reorder_point ?? undefined }));

      await downloadInventoryPdf({ title, subtitle, kpis, categories, alerts, logoDataUrl });
    } catch (error) {
      console.error('Failed to build the inventory PDF:', error);
    }
  };

  // The bulk tick (R6): the selected items (each item with a style sets its style), counted by the server.
  const markRecurring = async (recurring: boolean) => {
    const payload = recurringPayload({ itemIds: itemIdsFrom(selectedIds) }, recurring);
    if (!payload) return;
    setMarkingRecurring(true);
    try {
      const body = await setRecurring(payload);
      enqueueSnackbar(bulkDone(body, recurring), { variant: 'success' });
      await queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
      dispatch(fetchInventoryItems() as any);
      dispatch(fetchInventorySummary() as any);
    } catch (err: unknown) {
      enqueueSnackbar(recurringError(err), { variant: 'error' });
    } finally {
      setMarkingRecurring(false);
    }
  };

  // Define column configuration for inventory items
  const inventoryColumns: TableColumnConfig[] = [
    {
      field: 'name',
      headerName: 'Product Name',
      width: 200, // Ensure enough space for product names
      renderCell: (params: any) => (
        <Typography variant="body2" fontWeight="medium">
          {params.value}
        </Typography>
      )
    },
    // Style / Size / Color sit directly after Name: a boutique identifies a
    // piece by them before it reaches for a SKU. All three are plain top-level
    // string fields on the row, so the DataGrid sorts them and the search box
    // finds them without any per-column wiring.
    {
      field: 'style_name',
      headerName: 'Style',
      width: 180,
      renderCell: (params: any) => {
        // Blank when the style was deleted (product is SET_NULL) — the row is
        // still a real garment and must render.
        if (!params.value) {
          return (
            <Typography variant="body2" color="text.secondary">
              —
            </Typography>
          );
        }
        return (
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight="medium" noWrap>
              {params.value}
            </Typography>
            {params.row.style_code && (
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                {params.row.style_code}
              </Typography>
            )}
          </Box>
        );
      }
    },
    {
      field: 'size',
      headerName: 'Size',
      width: 90,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'color',
      headerName: 'Color',
      width: 120,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'sku',
      headerName: 'SKU',
      width: 120, // Fixed width for SKU codes
      renderCell: (params: any) => (
        <Typography variant="body2" fontWeight="bold" color="text.primary">
          {params.value}
        </Typography>
      )
    },
    {
      field: 'size',
      headerName: 'Size',
      width: 90,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'color',
      headerName: 'Colour',
      width: 110,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'description',
      headerName: 'Description',
      width: 200,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.secondary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'unit_price',
      headerName: 'Unit Price',
      type: 'number',
      width: 120, // Fixed width for currency
      renderCell: (params: any) => (
        <Typography variant="body2" fontWeight="bold" color="text.primary">
          {new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD'
          }).format(params.value)}
        </Typography>
      )
    },
    {
      field: 'cost_price',
      headerName: 'Cost Price',
      type: 'number',
      width: 120, // Fixed width for currency
      renderCell: (params: any) => (
        <Typography variant="body2" fontWeight="bold" color="text.primary">
          {new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD'
          }).format(params.value)}
        </Typography>
      )
    },
    // Quantity only shows for Inventory items
    {
      field: 'quantity_on_hand',
      headerName: 'Quantity',
      type: 'number',
      width: 100,
      renderCell: (params: any) => {
        const itemType = params.row.item_type;
        const quantity = params.value;
        const reorderPoint = params.row.reorder_point ?? null;

        // Service and NonInventory items don't have quantity
        if (itemType === 'Service' || itemType === 'NonInventory') {
          return (
            <Typography variant="body2" color="text.secondary">
              N/A
            </Typography>
          );
        }

        // The server's flag when it sent one (recurring items R6); otherwise the reorder-point rule.
        const color = quantityTone({ quantity_on_hand: quantity, reorder_point: reorderPoint, stock_state: params.row.stock_state });

        return (
          <Typography variant="body2" fontWeight="bold" color={color}>
            {quantity}
          </Typography>
        );
      }
    },
    {
      field: 'barcode',
      headerName: 'Barcode',
      width: 140,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    {
      field: 'category',
      headerName: 'Category',
      width: 160,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    // Reorder point only shows for Inventory items
    {
      field: 'reorder_point',
      headerName: 'Reorder Point',
      type: 'number',
      width: 140,
      renderCell: (params: any) => {
        const itemType = params.row.item_type;

        // Service and NonInventory items don't have reorder point
        if (itemType === 'Service' || itemType === 'NonInventory') {
          return (
            <Typography variant="body2" color="text.secondary">
              N/A
            </Typography>
          );
        }

        return (
          <Typography variant="body2" color="text.primary">
            {params.value ?? '—'}
          </Typography>
        );
      }
    },
    // The low-stock number (R7), only while the server sends it (the company's recurring switch is on): typed, worked
    // out from sales and delivery time, or none yet.
    ...(showsLowStockNumbers(rows)
      ? [
          {
            field: 'low_stock_point',
            headerName: 'Low-stock number',
            width: 160,
            renderCell: (params: any) =>
              params.row.item_type === 'Service' || params.row.item_type === 'NonInventory' ? (
                <Typography variant="body2" color="text.secondary">
                  N/A
                </Typography>
              ) : (
                <Typography variant="body2" color={params.row.low_stock_point_source === 'none' ? 'text.secondary' : 'text.primary'}>
                  {lowStockNumberWords(params.row) ?? ''}
                </Typography>
              )
          } as TableColumnConfig
        ]
      : []),
    {
      field: 'max_stock_level',
      headerName: 'Max Stock',
      type: 'number',
      width: 120,
      renderCell: (params: any) => {
        const itemType = params.row.item_type;

        // Service and NonInventory items don't have max stock level
        if (itemType === 'Service' || itemType === 'NonInventory') {
          return (
            <Typography variant="body2" color="text.secondary">
              N/A
            </Typography>
          );
        }

        return (
          <Typography variant="body2" color="text.primary">
            {params.value ?? '—'}
          </Typography>
        );
      }
    },
    {
      field: 'item_type',
      headerName: 'Type',
      width: 120,
      renderCell: (params: any) => {
        const getTypeColor = (type: string) => {
          switch (type) {
            case 'Inventory':
              return 'primary.main';
            case 'NonInventory':
              return 'secondary.main';
            case 'Service':
              return 'info.main';
            default:
              return 'text.primary';
          }
        };
        return (
          <Typography variant="body2" fontWeight="medium" color={getTypeColor(params.value)}>
            {params.value || '—'}
          </Typography>
        );
      }
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 120,
      renderCell: (params: any) => {
        const getStatusColor = (status: string) => {
          switch (status) {
            case 'active':
              return 'success.main';
            case 'inactive':
              return 'error.main';
            case 'discontinued':
              return 'error.main';
            default:
              return 'text.primary';
          }
        };
        return (
          <Typography variant="body2" fontWeight="medium" color={getStatusColor(params.value)}>
            {params.value || '—'}
          </Typography>
        );
      }
    },
    // The Recurring column (R6), only while the server sends the tick (the company's switch is on).
    ...(rows.some((row) => recurringCell(row as { is_recurring?: boolean }) !== null)
      ? [
          {
            field: 'is_recurring',
            headerName: 'Recurring',
            width: 120,
            renderCell: (params: any) => (
              <Typography variant="body2" color={params.row.is_recurring ? 'text.primary' : 'text.secondary'}>
                {recurringCell(params.row) ?? '—'}
              </Typography>
            )
          } as TableColumnConfig
        ]
      : []),
    {
      field: 'location',
      headerName: 'Location',
      width: 140,
      renderCell: (params: any) => (
        <Typography variant="body2" color="text.primary">
          {params.value || '—'}
        </Typography>
      )
    },
    // Weight only shows for Inventory and NonInventory items
    {
      field: 'weight',
      headerName: 'Weight',
      type: 'number',
      width: 100,
      renderCell: (params: any) => {
        const itemType = params.row.item_type;

        // Service items don't have weight
        if (itemType === 'Service') {
          return (
            <Typography variant="body2" color="text.secondary">
              N/A
            </Typography>
          );
        }

        return (
          <Typography variant="body2" color="text.primary">
            {params.value ? `${params.value} lbs` : '—'}
          </Typography>
        );
      }
    },
    // Dimensions only show for Inventory and NonInventory items
    {
      field: 'dimensions',
      headerName: 'Dimensions (L×W×H)',
      width: 190,
      renderCell: (params: any) => {
        const itemType = params.row.item_type;

        // Service items don't have dimensions
        if (itemType === 'Service') {
          return (
            <Typography variant="body2" color="text.secondary">
              N/A
            </Typography>
          );
        }

        const { dimensions_length, dimensions_width, dimensions_height } = params.row;
        if (dimensions_length && dimensions_width && dimensions_height) {
          return (
            <Typography variant="body2" color="text.primary">
              {dimensions_length}" × {dimensions_width}" × {dimensions_height}"
            </Typography>
          );
        }
        return (
          <Typography variant="body2" color="text.secondary">
            —
          </Typography>
        );
      }
    },
    {
      field: 'actions',
      headerName: 'Actions',
      width: 260,
      renderCell: (params: any) => (
        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
          <Tooltip title="View Details">
            <IconButton size="small" color="primary" onClick={() => handleViewDetails(params.row)}>
              <IconEye size={18} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Adjust stock">
            <IconButton
              size="small"
              color="primary"
              disabled={params.row.item_type === 'Service' || params.row.item_type === 'NonInventory'}
              onClick={() => handleAdjustStock(params.row)}
            >
              <IconAdjustments size={18} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Edit Item">
            <IconButton size="small" color="primary" onClick={() => handleEditItem(params.row)}>
              <IconEdit size={18} />
            </IconButton>
          </Tooltip>
          <Tooltip title={params.row.status === 'inactive' ? 'Mark as Active' : 'Mark as Inactive'}>
            <IconButton size="small" color="primary" onClick={() => handleToggleActiveStatus(params.row)}>
              {params.row.status === 'inactive' ? <IconCircleCheck size={18} /> : <IconBan size={18} />}
            </IconButton>
          </Tooltip>
          <Tooltip title="Delete Item">
            <IconButton size="small" color="error" onClick={() => handleDeleteItem(params.row)}>
              <IconTrash size={18} />
            </IconButton>
          </Tooltip>
        </Stack>
      )
    }
  ];

  // filterFields managed inside InventoryTableSection

  // Stats computed in InventoryStatsSection

  // Handlers: Import/Export/Add/Refresh
  // Import handled in modal

  // CSV handled via export menu helpers

  const handleAddItem = () => {
    setInventoryModalMode('add');
    setInventoryModalOpen(true);
  };

  const handleViewDetails = (item: any) => {
    setSelectedItem(item);
    setDetailsModalOpen(true);
  };

  const handleEditItem = (item: any) => {
    setSelectedItem(item);
    setInventoryModalMode('edit');
    setInventoryModalOpen(true);
  };

  const handleAdjustStock = async (item: any) => {
    setAdjustItem(item);
    setAdjustStock(null);
    setAdjustOpen(true);
    try {
      const stock = await getItemStock(Number(item.id));
      setAdjustStock(stock);
    } catch {
      setAdjustStock(null);
    }
  };

  const handleToggleActiveStatus = async (item: any) => {
    try {
      // Toggle between 'active' and 'inactive'
      const newStatus = item.status === 'inactive' ? 'active' : 'inactive';
      await dispatch(updateInventoryItem({ itemId: item.id, itemData: { status: newStatus } }) as any);
    } catch (error) {
      console.error('Failed to toggle item status:', error);
    }
  };

  const handleDeleteItem = (item: any) => {
    setItemToDelete(item);
    setDeleteConfirmOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (itemToDelete) {
      try {
        await dispatch(deleteInventoryItem({ itemId: itemToDelete.id }) as any);
        setDeleteConfirmOpen(false);
        setItemToDelete(null);
      } catch (error) {
        console.error('Failed to delete item:', error);
      }
    }
  };

  const handleCancelDelete = () => {
    setDeleteConfirmOpen(false);
    setItemToDelete(null);
  };

  const handleRefresh = () => {
    dispatch(fetchInventoryItems() as any);
    dispatch(fetchInventorySummary() as any);
  };

  return (
    <>
      {/* Global Upload Progress Bar */}
      {uploadStatus === 'uploading' && (
        <Box sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999 }}>
          <LinearProgress
            variant="determinate"
            value={uploadProgress}
            sx={{
              height: 4,
              backgroundColor: 'grey.200',
              '& .MuiLinearProgress-bar': {
                background: 'linear-gradient(90deg, #1976d2 0%, #42a5f5 100%)',
                boxShadow: '0 2px 4px rgba(25, 118, 210, 0.3)'
              }
            }}
          />
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none'
            }}
          >
            <Typography
              variant="caption"
              sx={{
                color: 'primary.main',
                fontWeight: 600,
                textShadow: '0 1px 2px rgba(255,255,255,0.8)'
              }}
            >
              CSV Upload: {uploadProgress}%
            </Typography>
          </Box>
        </Box>
      )}

      <PageHeader
        title="Inventory"
        subtitle="Snapshot as of now"
        right={
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            {/* Date range moved into InventoryDetailsModal */}

            <Button
              variant="outlined"
              startIcon={<IconFileTypeCsv size={16} />}
              onClick={() => setIsImportOpen(true)}
              size="small"
              disabled={loading}
            >
              Import CSV
            </Button>

            <Button
              variant="outlined"
              startIcon={<IconScan size={16} />}
              onClick={() => setBarcodeScannerOpen(true)}
              size="small"
              disabled={loading}
            >
              Scan
            </Button>

            <Button
              component={RouterLink}
              to="/inventory/update"
              variant="outlined"
              startIcon={<IconPackageImport size={16} />}
              size="small"
              disabled={loading}
            >
              Receive inventory
            </Button>

            <Button variant="contained" startIcon={<IconPlus size={16} />} onClick={handleAddItem} size="small" disabled={loading}>
              Add item
            </Button>
            <Button variant="outlined" size="small" disabled={!selectedIds.length} onClick={() => setBulkPrintOpen(true)}>
              Print selected labels{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </Button>
            <Button
              variant="outlined"
              size="small"
              disabled={!selectedIds.length || markingRecurring}
              onClick={() => void markRecurring(true)}
            >
              Mark recurring
            </Button>
            <Button
              variant="outlined"
              size="small"
              disabled={!selectedIds.length || markingRecurring}
              onClick={() => void markRecurring(false)}
            >
              Not recurring
            </Button>
            <Tooltip title="Export">
              <IconButton
                size="small"
                onClick={handleOpenExport}
                disabled={Boolean(exportProgress)}
                sx={{
                  bgcolor: 'common.main',
                  color: 'primary.white',
                  border: '1px solid',
                  borderColor: 'primary.light',
                  '&:hover': { bgcolor: 'grey.100' }
                }}
              >
                <IconDownload size={18} />
              </IconButton>
            </Tooltip>
            <IconButton onClick={handleRefresh} size="small" disabled={loading} aria-label="Refresh">
              <IconRefresh />
            </IconButton>
          </Stack>
        }
      />
      <MainCard content={false}>
        <Box sx={{ p: 3 }}>
          {/* Top Stats */}
          <InventoryStats />

          {exportProgress && (
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 1 }}>
              {exportProgress}
            </Typography>
          )}

          {/*
            Main table, in server mode: it holds the one page the server sent,
            and search, filters, sort and paging each ask the server for the
            matching page. It used to load every page of the catalogue on open
            and do all of that client-side (77 requests for Foxfire).
          */}
          <InventoryTable rows={rows} columns={inventoryColumns} checkboxSelection onSelectionChange={setSelectedIds} server={server} />
        </Box>
        <InventoryCSVImportModal open={isImportOpen} onClose={() => setIsImportOpen(false)} />
      </MainCard>
      <Menu
        anchorEl={exportAnchorEl}
        open={exportMenuOpen}
        onClose={handleCloseExport}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem onClick={handleExportCsv}>Download CSV</MenuItem>
        <MenuItem onClick={handleExportPdf}>Download PDF Report</MenuItem>
      </Menu>

      {/* Inventory Modals */}
      <InventoryDetailsModal open={detailsModalOpen} onClose={() => setDetailsModalOpen(false)} item={selectedItem} />

      {/*
        No metadataOnly any more, and nothing lost by dropping it: the modal
        never PATCHes quantity_on_hand from edit mode, for any caller. It used
        to need asking, which is how BarcodeScannerModal — the one edit door
        that never passed the flag — went on overwriting stock movements
        recorded while the modal sat open. Stock changes go through "Adjust
        stock", which records a ledger movement with a reason.

        Add is a different route entirely now: an Inventory item goes through
        create_style or add-variant, so its opening quantity is a ledger
        movement rather than a column write.
      */}
      <InventoryModal
        open={inventoryModalOpen}
        onClose={() => setInventoryModalOpen(false)}
        mode={inventoryModalMode}
        item={inventoryModalMode === 'edit' ? selectedItem : undefined}
      />

      <BarcodeScannerModal open={barcodeScannerOpen} onClose={() => setBarcodeScannerOpen(false)} />
      <LabelPrintModal open={bulkPrintOpen} onClose={() => setBulkPrintOpen(false)} items={selectedRows} />

      {adjustItem && (
        <StockAdjustDialog
          open={adjustOpen}
          onClose={() => {
            setAdjustOpen(false);
            setAdjustItem(null);
            setAdjustStock(null);
          }}
          onAdjusted={() => {
            dispatch(fetchInventoryItems() as any);
            dispatch(fetchInventorySummary() as any);
          }}
          itemId={Number(adjustItem.id)}
          itemName={adjustItem.name}
          stock={adjustStock}
          locations={locations}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDelete
        open={deleteConfirmOpen}
        onClose={handleCancelDelete}
        onConfirm={handleConfirmDelete}
        title="Delete Inventory Item"
        message="Are you sure you want to delete the item?"
        itemName={itemToDelete?.name}
        loading={loading}
        confirmText="Delete Item"
        cancelText="Cancel"
        severity="error"
      />
    </>
  );
};

export default InventoryPage;
