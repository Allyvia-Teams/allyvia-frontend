import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ITEMS_QUERY,
  PagedResponse,
  asPagedResponse,
  buildItemsParams,
  buildProductsPageParams,
  fetchPagesInSequence,
  orderingFromSort,
  pageRangeLabel,
  sortFromOrdering
} from './inventoryPaging';

describe('buildItemsParams (one page of GET /inventory/)', () => {
  it('asks for one page and leaves empty filters out', () => {
    expect(buildItemsParams('co-1', DEFAULT_ITEMS_QUERY)).toEqual({ company_id: 'co-1', page: 1, page_size: 25 });
  });

  it('sends every server-side filter it is given, trimmed', () => {
    const params = buildItemsParams('co-1', {
      page: 3,
      pageSize: 50,
      search: '  linen  ',
      category: ' Tops ',
      itemType: 'Inventory',
      status: 'active',
      ordering: '-quantity_on_hand',
      includeHidden: true
    });
    expect(params).toEqual({
      company_id: 'co-1',
      page: 3,
      page_size: 50,
      search: 'linen',
      category: 'Tops',
      item_type: 'Inventory',
      status: 'active',
      ordering: '-quantity_on_hand',
      include_hidden: 'true'
    });
  });

  it('never asks for more than the 100 rows a page the server allows', () => {
    expect(buildItemsParams('co-1', { ...DEFAULT_ITEMS_QUERY, pageSize: 5000 }).page_size).toBe(100);
    expect(buildItemsParams('co-1', { ...DEFAULT_ITEMS_QUERY, page: 0 }).page).toBe(1);
  });

  it('does not send low_stock, which the endpoint documents but ignores', () => {
    expect(Object.keys(buildItemsParams('co-1', DEFAULT_ITEMS_QUERY))).not.toContain('low_stock');
  });
});

describe('sort <-> ordering', () => {
  it('maps a grid sort onto the server ordering field', () => {
    expect(orderingFromSort({ field: 'name', sort: 'asc' })).toBe('name');
    expect(orderingFromSort({ field: 'unit_price', sort: 'desc' })).toBe('-unit_price');
    expect(orderingFromSort(null)).toBe('');
  });

  it('drops a column the server cannot sort by rather than sending it', () => {
    expect(orderingFromSort({ field: 'style_name', sort: 'asc' })).toBe('');
  });

  it('reads an ordering back as the grid sort', () => {
    expect(sortFromOrdering('-quantity_on_hand')).toEqual({ field: 'quantity_on_hand', sort: 'desc' });
    expect(sortFromOrdering('sku')).toEqual({ field: 'sku', sort: 'asc' });
    expect(sortFromOrdering('')).toBeNull();
    expect(sortFromOrdering('-updated_at')).toBeNull();
  });
});

describe('buildProductsPageParams (styles, backend #319)', () => {
  it('always sends page and page_size, which is what switches the endpoint to paging', () => {
    expect(buildProductsPageParams({ page: 1 })).toEqual({ page: 1, page_size: 50 });
  });

  it('caps page_size at the server maximum of 200 and passes the search', () => {
    expect(buildProductsPageParams({ page: 2, pageSize: 1000, search: ' coat ' })).toEqual({ page: 2, page_size: 200, search: 'coat' });
  });
});

describe('asPagedResponse', () => {
  it('passes a paged response through', () => {
    const paged: PagedResponse<{ id: number }> = {
      items: [{ id: 1 }],
      pagination: { current_page: 2, total_pages: 4, total_items: 4, page_size: 1, has_next: true, has_previous: true }
    };
    expect(asPagedResponse(paged)).toBe(paged);
  });

  it('reads a plain array (a backend without #319) as one page holding everything', () => {
    const result = asPagedResponse([{ id: 1 }, { id: 2 }]);
    expect(result.items).toHaveLength(2);
    expect(result.pagination).toMatchObject({ current_page: 1, total_pages: 1, total_items: 2, has_next: false });
  });
});

describe('fetchPagesInSequence (export only)', () => {
  const pageOf = (page: number, totalPages: number, size = 2): PagedResponse<{ id: number }> => ({
    items: Array.from({ length: size }, (_, i) => ({ id: (page - 1) * size + i })),
    pagination: {
      current_page: page,
      total_pages: totalPages,
      total_items: totalPages * size,
      page_size: size,
      has_next: page < totalPages,
      has_previous: page > 1
    }
  });

  it('fetches pages strictly one at a time, in order', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const asked: number[] = [];
    const rows = await fetchPagesInSequence({
      fetchPage: async (page) => {
        asked.push(page);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return pageOf(page, 4);
      }
    });
    expect(maxInFlight).toBe(1);
    expect(asked).toEqual([1, 2, 3, 4]);
    expect(rows.map((r) => r.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps the first copy of a row that shows up on two pages', async () => {
    const rows = await fetchPagesInSequence({
      fetchPage: async (page) => {
        const base = pageOf(page, 2);
        return page === 2 ? { ...base, items: [{ id: 1 }, { id: 2 }] } : base;
      }
    });
    expect(rows.map((r) => r.id)).toEqual([0, 1, 2]);
  });

  it('reports progress against the server total', async () => {
    const seen: Array<[number, number]> = [];
    await fetchPagesInSequence({ fetchPage: async (page) => pageOf(page, 3), onProgress: (loaded, total) => seen.push([loaded, total]) });
    expect(seen).toEqual([
      [2, 6],
      [4, 6],
      [6, 6]
    ]);
  });

  it('stops asking once aborted', async () => {
    const controller = new AbortController();
    const asked: number[] = [];
    await expect(
      fetchPagesInSequence({
        signal: controller.signal,
        fetchPage: async (page) => {
          asked.push(page);
          if (page === 2) controller.abort();
          return pageOf(page, 10);
        }
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(asked).toEqual([1, 2]);
  });

  it('stops at maxPages against a server that never says it is done', async () => {
    const rows = await fetchPagesInSequence({
      maxPages: 3,
      fetchPage: async (page) => ({ ...pageOf(page, 1), pagination: { ...pageOf(page, 1).pagination, has_next: true } })
    });
    expect(rows).toHaveLength(6);
  });
});

describe('pageRangeLabel', () => {
  it('says which rows of how many are on screen', () => {
    expect(pageRangeLabel({ current_page: 2, page_size: 50, total_items: 2022 }, 50)).toBe('Showing 51–100 of 2,022');
    expect(pageRangeLabel({ current_page: 41, page_size: 50, total_items: 2022 }, 22)).toBe('Showing 2,001–2,022 of 2,022');
  });

  it('is null for an empty list', () => {
    expect(pageRangeLabel({ current_page: 1, page_size: 50, total_items: 0 }, 0)).toBeNull();
  });
});
