import { beforeEach, describe, expect, it, vi } from 'vitest';

// utils/axios cannot be imported under vitest's node environment (it reads
// storage at module load), so it is mocked outright, as in inventory.labels.test.ts.
// That lets the requests themselves be asserted: one page, with paging params.
const get = vi.fn();

vi.mock('utils/axios', () => ({
  default: {
    get: (...args: unknown[]) => get(...args)
  }
}));
vi.mock('store', () => ({ store: { getState: () => ({}) } }));
vi.mock('utils/authStorage', () => ({ getRoleId: () => 'role-1' }));
vi.mock('utils/imageUrl', () => ({ absoluteImageUrl: (url: string) => url }));

import { getInventoryItemsPage } from './inventory.api';
import { listProductsPage } from './inventoryStock.api';
import { DEFAULT_ITEMS_QUERY } from './inventoryPaging';

const pagination = { current_page: 1, total_pages: 41, total_items: 2022, page_size: 50, has_next: true, has_previous: false };

beforeEach(() => {
  get.mockReset();
});

describe('getInventoryItemsPage', () => {
  it('asks GET /inventory/ for one page with the server-side filters and the abort signal', async () => {
    get.mockResolvedValue({ data: { items: [], pagination } });
    const controller = new AbortController();
    await getInventoryItemsPage('co-1', { ...DEFAULT_ITEMS_QUERY, page: 4, search: 'wool' }, controller.signal);

    expect(get).toHaveBeenCalledTimes(1);
    const [url, config] = get.mock.calls[0];
    expect(url).toBe('/inventory/');
    expect(config.params).toEqual({ company_id: 'co-1', page: 4, page_size: 25, search: 'wool' });
    expect(config.signal).toBe(controller.signal);
  });
});

describe('listProductsPage (Stock > Styles)', () => {
  it('sends page and page_size so the style list comes back paged', async () => {
    get.mockResolvedValue({ data: { items: [{ id: 's1' }], pagination } });
    const result = await listProductsPage({ page: 2, search: 'dress' });

    const [url, config] = get.mock.calls[0];
    expect(url).toBe('/inventory/products/');
    expect(config.params).toEqual({ page: 2, page_size: 50, search: 'dress' });
    expect(result.pagination.total_items).toBe(2022);
    expect(result.items).toHaveLength(1);
  });

  it('still works against a backend without paging (#319 not deployed): the array is one page', async () => {
    get.mockResolvedValue({ data: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] });
    const result = await listProductsPage({ page: 1 });

    expect(result.items).toHaveLength(3);
    expect(result.pagination).toMatchObject({ total_items: 3, total_pages: 1, has_next: false });
  });
});
