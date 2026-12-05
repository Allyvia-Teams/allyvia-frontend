import { combineReducers, configureStore } from '@reduxjs/toolkit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real thunk and reducers, driven against a fake backend. The API module is
// mocked whole, so nothing here touches axios or web storage.
const getInventoryItemsPage = vi.fn();
vi.mock('api/inventory.api', () => ({
  getInventoryItemsPage: (...args: unknown[]) => getInventoryItemsPage(...args),
  getSummary: vi.fn(),
  getTrends: vi.fn(),
  createItem: vi.fn(),
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  getItemDetails: vi.fn(),
  getItemByBarcode: vi.fn(),
  uploadCsvV1: vi.fn(),
  downloadCsvTemplateV1: vi.fn()
}));

const { default: inventoryReducer, fetchInventoryItems } = await import('./inventory');

const COMPANY = 'company-a';

function row(id: number) {
  return { id, name: `Item ${id}`, sku: `SKU-${id}`, quantity_on_hand: 1, unit_price: '10.00', cost_price: '4.00', is_active: true };
}

/** A catalogue of `total` rows; each call answers with the page it was asked for. */
function serve(total: number, gate?: (page: number) => Promise<void>) {
  getInventoryItemsPage.mockImplementation(async (_company: string, query: { page: number; pageSize: number }) => {
    if (gate) await gate(query.page);
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const start = (page - 1) * query.pageSize;
    const items = Array.from({ length: Math.max(0, Math.min(query.pageSize, total - start)) }, (_, i) => row(start + i));
    return {
      items,
      pagination: {
        current_page: page,
        total_pages: pages,
        total_items: total,
        page_size: query.pageSize,
        has_next: page < pages,
        has_previous: page > 1
      }
    };
  });
}

function makeStore(companyId = COMPANY) {
  const auth = (state = { currentRole: { company_id: companyId } }) => state;
  return configureStore({
    reducer: combineReducers({ inventory: inventoryReducer, auth }),
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
  });
}

beforeEach(() => {
  getInventoryItemsPage.mockReset();
});

describe('fetchInventoryItems (one server page)', () => {
  it('opening the view makes ONE request, for one page, not one per page of the catalogue', async () => {
    serve(7605);
    const store = makeStore();
    await store.dispatch(fetchInventoryItems());

    expect(getInventoryItemsPage).toHaveBeenCalledTimes(1);
    const state = store.getState().inventory;
    expect(state.items).toHaveLength(25);
    expect(state.itemsTotal).toBe(7605);
    expect(state.pagination.total_pages).toBe(305);
    expect(state.itemsLoading).toBe(false);
  });

  it('sends the search, filters and sort to the server and remembers them', async () => {
    serve(40);
    const store = makeStore();
    await store.dispatch(fetchInventoryItems({ search: 'linen', category: 'Tops', status: 'active', ordering: '-name', page: 2 }));

    const [company, query] = getInventoryItemsPage.mock.calls[0];
    expect(company).toBe(COMPANY);
    expect(query).toMatchObject({ search: 'linen', category: 'Tops', status: 'active', ordering: '-name', page: 2, pageSize: 25 });
    expect(store.getState().inventory.itemsQuery).toMatchObject({ search: 'linen', page: 2 });
  });

  it('a bare dispatch (Refresh, after an edit) reloads the page and filters on screen', async () => {
    serve(400);
    const store = makeStore();
    await store.dispatch(fetchInventoryItems({ search: 'coat', page: 3 }));
    await store.dispatch(fetchInventoryItems());

    expect(getInventoryItemsPage.mock.calls[1][1]).toMatchObject({ search: 'coat', page: 3 });
  });

  it('follows the server to its last page when asked past the end', async () => {
    serve(30);
    const store = makeStore();
    await store.dispatch(fetchInventoryItems({ page: 9 }));

    const state = store.getState().inventory;
    expect(state.itemsQuery.page).toBe(2);
    expect(state.items).toHaveLength(5);
  });

  it('a slower earlier request cannot overwrite a newer one', async () => {
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    serve(100, (page) => (page === 1 ? firstGate : Promise.resolve()));
    const store = makeStore();

    const first = store.dispatch(fetchInventoryItems({ page: 1 }));
    await store.dispatch(fetchInventoryItems({ page: 2 }));
    releaseFirst();
    await first;

    const state = store.getState().inventory;
    expect(state.items[0].id).toBe('25');
    expect(state.itemsQuery.page).toBe(2);
  });

  it('an aborted request (the view was left) clears loading and reports no error', async () => {
    serve(100, () => new Promise(() => {}));
    const store = makeStore();
    const request = store.dispatch(fetchInventoryItems());
    request.abort();
    await request;

    const state = store.getState().inventory;
    expect(state.itemsLoading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('a real failure still lands in error, as before (ALL-103)', async () => {
    getInventoryItemsPage.mockRejectedValue(new Error('Request failed with status code 500'));
    const store = makeStore();
    await store.dispatch(fetchInventoryItems());

    expect(store.getState().inventory.error).toBe('Request failed with status code 500');
  });

  it('passes the abort signal down so leaving the view cancels the request itself', async () => {
    serve(10);
    const store = makeStore();
    await store.dispatch(fetchInventoryItems());

    expect(getInventoryItemsPage.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
  });
});
