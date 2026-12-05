// api/inventoryPaging.ts
//
// How the inventory screens ask for ONE page of a list, kept free of axios on
// purpose: `utils/axios` reads sessionStorage at module load, so anything that
// imports it cannot be collected by vitest in node. The api modules build their
// requests from these helpers; the tests drive the helpers directly.
//
// Why paging at all: Foxfire Shoppes has ~7,600 visible items and ~2,000 styles.
// Loading every page of GET /inventory/ (77 requests, fired together) or the
// whole style list in one response (28 s) left both screens unusable. Each
// screen now asks the server for the page it shows, with the server doing the
// search, filter and sort.

export interface PaginationInfo {
  current_page: number;
  total_pages: number;
  total_items: number;
  page_size: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface PagedResponse<T> {
  items: T[];
  pagination: PaginationInfo;
}

// ---------------------------------------------------------------------------
// Items: GET /inventory/
// ---------------------------------------------------------------------------

/** The backend caps GET /inventory/ at 100 rows a page. */
export const ITEMS_MAX_PAGE_SIZE = 100;
export const ITEMS_PAGE_SIZE_OPTIONS = [25, 50, 100];

export interface InventoryItemsQuery {
  /** 1-based, as the API counts. */
  page: number;
  pageSize: number;
  /** Server search: name, SKU or description. */
  search: string;
  /** Exact category, case-insensitive on the server. */
  category: string;
  itemType: string;
  status: string;
  /** One of ITEMS_ORDERING_FIELDS, optionally prefixed with '-'; '' = server default. */
  ordering: string;
  /** Include items hidden as "not at a mapped store". */
  includeHidden: boolean;
}

export const DEFAULT_ITEMS_QUERY: InventoryItemsQuery = {
  page: 1,
  pageSize: 25,
  search: '',
  category: '',
  itemType: '',
  status: '',
  ordering: '',
  includeHidden: false
};

/**
 * Columns the server can sort GET /inventory/ by (DBInventoryService._apply_ordering).
 * It always sorts by status first (active, discontinued, inactive), then by this.
 */
export const ITEMS_ORDERING_FIELDS = ['name', 'sku', 'category', 'unit_price', 'quantity_on_hand'] as const;

export type SortDirection = 'asc' | 'desc';
export interface TableSort {
  field: string;
  sort: SortDirection;
}

export const orderingFromSort = (sort: TableSort | null): string => {
  if (!sort || !(ITEMS_ORDERING_FIELDS as readonly string[]).includes(sort.field)) return '';
  return sort.sort === 'desc' ? `-${sort.field}` : sort.field;
};

export const sortFromOrdering = (ordering: string): TableSort | null => {
  if (!ordering) return null;
  const desc = ordering.startsWith('-');
  const field = desc ? ordering.slice(1) : ordering;
  if (!(ITEMS_ORDERING_FIELDS as readonly string[]).includes(field)) return null;
  return { field, sort: desc ? 'desc' : 'asc' };
};

const clampPageSize = (size: number, max: number) => Math.min(Math.max(1, Math.floor(size) || 1), max);

/**
 * Query params for one page of GET /inventory/. Empty filters are left out
 * rather than sent blank. `low_stock` is not sent: the endpoint documents it
 * but does not apply it, so it would read as a filter that silently does nothing.
 */
export const buildItemsParams = (companyId: string, query: InventoryItemsQuery): Record<string, string | number> => {
  const params: Record<string, string | number> = {
    company_id: companyId,
    page: Math.max(1, Math.floor(query.page) || 1),
    page_size: clampPageSize(query.pageSize, ITEMS_MAX_PAGE_SIZE)
  };
  const search = query.search.trim();
  if (search) params.search = search;
  const category = query.category.trim();
  if (category) params.category = category;
  if (query.itemType) params.item_type = query.itemType;
  if (query.status) params.status = query.status;
  if (query.ordering) params.ordering = query.ordering;
  if (query.includeHidden) params.include_hidden = 'true';
  return params;
};

// ---------------------------------------------------------------------------
// Styles: GET /inventory/products/ (opt-in paging, backend #319)
// ---------------------------------------------------------------------------

export const STYLES_DEFAULT_PAGE_SIZE = 50;
export const STYLES_MAX_PAGE_SIZE = 200;
export const STYLES_PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

export interface ProductsPageQuery {
  page: number;
  pageSize?: number;
  search?: string;
  category?: string;
}

/** Sending page/page_size is what switches the endpoint to its paged shape. */
export const buildProductsPageParams = (query: ProductsPageQuery): Record<string, string | number> => {
  const params: Record<string, string | number> = {
    page: Math.max(1, Math.floor(query.page) || 1),
    page_size: clampPageSize(query.pageSize ?? STYLES_DEFAULT_PAGE_SIZE, STYLES_MAX_PAGE_SIZE)
  };
  const search = (query.search ?? '').trim();
  if (search) params.search = search;
  const category = (query.category ?? '').trim();
  if (category) params.category = category;
  return params;
};

/**
 * A backend without #319 ignores page/page_size and answers with the plain
 * array. Read that as one page holding everything, so the screen still works
 * (slowly, as before) if the frontend ships first.
 */
export const asPagedResponse = <T>(data: PagedResponse<T> | T[]): PagedResponse<T> => {
  if (!Array.isArray(data)) return data;
  return {
    items: data,
    pagination: {
      current_page: 1,
      total_pages: 1,
      total_items: data.length,
      page_size: data.length,
      has_next: false,
      has_previous: false
    }
  };
};

// ---------------------------------------------------------------------------
// Export: every page of the current filter, ONE REQUEST AT A TIME
// ---------------------------------------------------------------------------

export class PageWalkAbortedError extends Error {
  constructor() {
    super('Page walk aborted');
    this.name = 'AbortError';
  }
}

/**
 * Only for an explicit "download everything that matches" action. Pages are
 * fetched strictly one after another, so an export never floods the server the
 * way the old on-open load did. Follows has_next, and keeps the first copy of
 * a row seen twice (a sale mid-walk can shift offsets).
 */
export async function fetchPagesInSequence<T extends { id: string | number }>(options: {
  fetchPage: (page: number) => Promise<PagedResponse<T>>;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
  /** A hard stop against a server that never says has_next=false. */
  maxPages?: number;
}): Promise<T[]> {
  const { fetchPage, signal, onProgress } = options;
  const maxPages = options.maxPages ?? 1000;
  const seen = new Set<string>();
  const out: T[] = [];
  let page = 1;
  for (;;) {
    if (signal?.aborted) throw new PageWalkAbortedError();
    const response = await fetchPage(page);
    if (signal?.aborted) throw new PageWalkAbortedError();
    for (const item of response.items) {
      const key = String(item.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    onProgress?.(out.length, response.pagination.total_items);
    if (!response.pagination.has_next || response.items.length === 0 || page >= maxPages) return out;
    page += 1;
  }
}

/** "Showing 26–50 of 7,605" for a page of a paged list; null when it is empty. */
export const pageRangeLabel = (pagination: Pick<PaginationInfo, 'current_page' | 'page_size' | 'total_items'>, shown: number) => {
  if (pagination.total_items <= 0 || shown <= 0) return null;
  const fmt = (n: number) => n.toLocaleString('en-US');
  const start = (pagination.current_page - 1) * pagination.page_size + 1;
  const end = start + shown - 1;
  return `Showing ${fmt(start)}–${fmt(end)} of ${fmt(pagination.total_items)}`;
};
