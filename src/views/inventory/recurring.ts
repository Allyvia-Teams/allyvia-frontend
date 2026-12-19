// views/inventory/recurring.ts
//
// Recurring items (R6): every sentence and payload about the owner's "Recurring" tick and the stock flags that follow
// from it. Pure: no axios, no React, no store. The components render what these return and decide no wording.
//
// The server is the source of truth for the flags. While the company's switch is on, items and style variants carry
// `stock_state` (`ok`, `low`, `out`, `sold_through`) and `is_recurring`; while it is off neither key is sent, and the
// old reorder-point rule in `utils/lowStock.ts` and `stockFormat.stockSeverity` still decides. Nothing here recomputes
// a state the server sent.

import { stockSeverity, type StockSeverity } from './stockFormat';

// ---------------------------------------------------------------------------
// The tick's words
// ---------------------------------------------------------------------------

export const RECURRING_LABEL = 'Recurring item: we reorder this when it runs low';
export const RECURRING_HELP = 'Leave unticked for one-time buys. When they sell out they are done, with no low or out of stock flag.';
export const RECURRING_ON_STYLE = 'Set on the style, for every size and colour.';

// ---------------------------------------------------------------------------
// POST inventory/recurring/
// ---------------------------------------------------------------------------

export interface RecurringSelection {
  itemIds?: ReadonlyArray<number>;
  productIds?: ReadonlyArray<string>;
  supplierId?: string | null;
}

export interface RecurringPayload {
  item_ids?: number[];
  product_ids?: string[];
  supplier_id?: string;
  recurring: boolean;
}

/** The POST body, or null when nothing is selected. Never sends an empty array (the server reads one as a selector). */
export const recurringPayload = (selection: RecurringSelection, recurring: boolean): RecurringPayload | null => {
  const itemIds = (selection.itemIds ?? []).filter((id) => Number.isInteger(id));
  const productIds = (selection.productIds ?? []).filter((id) => typeof id === 'string' && id !== '');
  const supplierId = typeof selection.supplierId === 'string' && selection.supplierId !== '' ? selection.supplierId : null;
  if (!itemIds.length && !productIds.length && !supplierId) return null;
  return {
    ...(itemIds.length ? { item_ids: [...itemIds] } : {}),
    ...(productIds.length ? { product_ids: [...productIds] } : {}),
    ...(supplierId ? { supplier_id: supplierId } : {}),
    recurring
  };
};

/** The grid hands row ids over as strings; the server's item ids are integers. Anything else is dropped. */
export const itemIdsFrom = (ids: ReadonlyArray<string | number>): number[] =>
  ids.map((id) => (typeof id === 'number' ? id : /^\d+$/.test(String(id)) ? Number(id) : NaN)).filter((id) => Number.isInteger(id));

/** How many the server says it changed: `{styles, items}`, 0 for anything unreadable. */
export const readChanged = (body: unknown): { styles: number; items: number } => {
  const value = (body ?? {}) as Record<string, unknown>;
  const count = (raw: unknown) => (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0);
  return { styles: count(value.styles), items: count(value.items) };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const RECURRING_SAVE_FAILED = 'Could not save that.';

/** A failed recurring call, as one sentence: the server's own `detail` when it sent one. */
export const recurringError = (err: unknown): string => {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' && detail.trim() ? detail : RECURRING_SAVE_FAILED;
};

/** The snackbar after a bulk change, from the server's own count. */
export const bulkDone = (body: unknown, recurring: boolean): string => {
  const { styles, items } = readChanged(body);
  const parts = [styles ? plural(styles, 'style', 'styles') : null, items ? plural(items, 'item', 'items') : null].filter(Boolean);
  if (!parts.length) return 'Nothing changed.';
  return `${parts.join(' and ')} marked ${recurring ? 'recurring' : 'one-time'}.`;
};

// ---------------------------------------------------------------------------
// GET inventory/recurring/
// ---------------------------------------------------------------------------

export interface RecurringCandidate {
  product_id?: string;
  item_id?: number;
  name: string;
  style_code: string;
  vendor: string | null;
  basis: 'orders' | 'sales';
  orders: number;
  months_sold: number;
  units_12m: number;
  /** Amendment E. Not sent by every backend; the reason leaves the pace out when it is missing. */
  pace_per_week?: number | null;
  category_median_per_week?: number | null;
}

export interface RecurringSummary {
  enabled: boolean;
  styles: number;
  items: number;
  candidates: RecurringCandidate[];
}

const whole = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0);
const numberOrNull = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null);

const readCandidate = (raw: unknown): RecurringCandidate | null => {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const productId = typeof row.product_id === 'string' && row.product_id ? row.product_id : undefined;
  const itemId = typeof row.item_id === 'number' && Number.isInteger(row.item_id) ? row.item_id : undefined;
  if (!productId && itemId === undefined) return null;
  return {
    ...(productId ? { product_id: productId } : { item_id: itemId }),
    name: typeof row.name === 'string' && row.name.trim() ? row.name : 'Unnamed item',
    style_code: typeof row.style_code === 'string' ? row.style_code : '',
    vendor: typeof row.vendor === 'string' && row.vendor.trim() ? row.vendor : null,
    basis: row.basis === 'sales' ? 'sales' : 'orders',
    orders: whole(row.orders),
    months_sold: whole(row.months_sold),
    units_12m: whole(row.units_12m),
    pace_per_week: numberOrNull(row.pace_per_week),
    category_median_per_week: numberOrNull(row.category_median_per_week)
  };
};

/** The GET body, or null when it is not one (an older backend, an error page). Rows keep the server's order. */
export const readRecurringSummary = (body: unknown): RecurringSummary | null => {
  if (!body || typeof body !== 'object') return null;
  const value = body as Record<string, unknown>;
  if (typeof value.enabled !== 'boolean') return null;
  const candidates = Array.isArray(value.candidates)
    ? value.candidates.map(readCandidate).filter((row): row is RecurringCandidate => row !== null)
    : [];
  return { enabled: value.enabled, styles: whole(value.styles), items: whole(value.items), candidates };
};

/** The reorder list's line: null when off or unknown. */
export const recurringLine = (summary: { enabled: boolean; styles: number; items: number } | null | undefined): string | null => {
  if (!summary || !summary.enabled) return null;
  const n = whole(summary.styles) + whole(summary.items);
  if (n === 0) return 'No items are marked recurring yet, so there is nothing to suggest. Tick Recurring on the items you keep in stock.';
  return `Only recurring items get reorder suggestions. ${n === 1 ? '1 is marked recurring.' : `${n} are marked recurring.`}`;
};

/** The switch is on and nothing is ticked yet: nothing can be suggested until she picks her recurring items. */
export const nothingTickedYet = (summary: { enabled: boolean; styles: number; items: number } | null | undefined): boolean =>
  !!summary && summary.enabled && whole(summary.styles) + whole(summary.items) === 0;

export interface StockoutEmpty {
  title: string;
  description: string;
  /** Offer "Pick your recurring items" (only when the server has rows to pick from). */
  pick: boolean;
}

/**
 * The "Running out soon" strip when it has no row to show.
 *
 * `live` is how many live suggestions came back. None at all used to mean one thing, "the nightly run has not
 * written any yet". With the recurring switch on and nothing ticked that is wrong: nothing is suggested because
 * nothing is ticked, so the strip says that in the reorder list's own words and offers the review list.
 */
export const stockoutEmpty = (live: number, summary: RecurringSummary | null | undefined): StockoutEmpty => {
  if (live > 0) {
    return {
      title: 'Nothing is running out soon',
      // Says what was actually checked, not more: "none is close" rather than "all of them have time left", because a
      // row with no lead time recorded is excluded too and has no restock time to have left.
      description:
        `None of the ${live} live ${live === 1 ? 'suggestion is' : 'suggestions are'} inside twice its restock time. ` +
        'Items that are not selling are not counted here — they never run out.',
      pick: false
    };
  }
  if (nothingTickedYet(summary)) {
    return {
      title: 'No recurring items yet',
      description: recurringLine(summary) as string,
      pick: (summary?.candidates.length ?? 0) > 0
    };
  }
  return {
    title: 'No reorder suggestions yet',
    description: 'The nightly run writes these. You can also regenerate them on demand from the reorder inbox.',
    pick: false
  };
};

/**
 * The reorder list's recurring line. The list's own `held_summary.recurring` is read first (it came with the rows on
 * screen); the shared summary stands in until the list has loaded.
 */
export const inboxRecurringLine = (
  held: { recurring?: { styles: number; items: number } } | null | undefined,
  summary: { enabled: boolean; styles: number; items: number } | null | undefined
): string | null => (held?.recurring ? recurringLine({ enabled: true, ...held.recurring }) : recurringLine(summary));

/** The quiet line under the reorder list: her rules' and one-offs' sentence, then the recurring one. */
export const joinNotes = (...notes: Array<string | null | undefined>): string | null => {
  const parts = notes.filter((note): note is string => !!note);
  return parts.length ? parts.join(' ') : null;
};

// ---------------------------------------------------------------------------
// The review list (Amendments A, B, E)
// ---------------------------------------------------------------------------

export const CANDIDATES_BANNER = 'Pick your recurring items';
export const CANDIDATES_BANNER_BODY =
  'Only items marked recurring get low stock flags and reorder suggestions. These look like things you keep in stock.';
export const CANDIDATES_TITLE = 'Pick your recurring items';
export const CANDIDATES_INTRO = 'Tick the ones you keep in stock. Anything you leave unticked stays a one-time buy.';

/** "about 3 a week", "less than one a week". */
export const paceWords = (perWeek: number): string => {
  if (perWeek < 1) return 'less than one a week';
  const rounded = perWeek < 10 ? Math.round(perWeek * 10) / 10 : Math.round(perWeek);
  return `about ${rounded} a week`;
};

/** Why a row is on the review list (Amendment B), with the pace when the server sends it (Amendment E). */
export const candidateReason = (row: Pick<RecurringCandidate, 'basis' | 'orders' | 'months_sold' | 'pace_per_week'>): string => {
  const ordered = row.orders > 0 ? `ordered ${plural(row.orders, 'time', 'times')}` : null;
  const months = row.months_sold;
  const sold = months > 0 ? `sold in ${months} of the last 12 months` : null;
  const pace = sold && typeof row.pace_per_week === 'number' && Number.isFinite(row.pace_per_week) ? paceWords(row.pace_per_week) : null;
  const soldWithPace = sold ? [sold, pace].filter(Boolean).join(', ') : null;
  if (row.basis === 'sales') return soldWithPace ?? (ordered as string) ?? 'sold often';
  if (ordered && soldWithPace) return `${ordered}, ${soldWithPace}`;
  return ordered ?? soldWithPace ?? 'ordered often';
};

/** One row's key in the dialog's tick set. */
export const candidateKey = (row: Pick<RecurringCandidate, 'product_id' | 'item_id'>): string =>
  row.product_id ? `p:${row.product_id}` : `i:${row.item_id}`;

/** The dialog's Save: the ticked rows as one POST body, or null when nothing is ticked. */
export const candidateSelectionPayload = (
  rows: ReadonlyArray<RecurringCandidate>,
  ticked: ReadonlySet<string>
): RecurringPayload | null => {
  const chosen = rows.filter((row) => ticked.has(candidateKey(row)));
  return recurringPayload(
    {
      productIds: chosen.filter((row) => row.product_id).map((row) => row.product_id as string),
      itemIds: chosen.filter((row) => !row.product_id && row.item_id !== undefined).map((row) => row.item_id as number)
    },
    true
  );
};

/** The banner shows only while the switch is on and the server has rows to offer. */
export const showCandidatesBanner = (summary: RecurringSummary | null | undefined): boolean =>
  !!summary && summary.enabled && summary.candidates.length > 0;

/** The Save button's words. */
export const candidatesSaveLabel = (count: number): string => (count > 0 ? `Mark ${count} recurring` : 'Mark recurring');

// ---------------------------------------------------------------------------
// The Vendors row action
// ---------------------------------------------------------------------------

export const VENDOR_ACTION = 'Mark every style from this vendor as recurring';

/** How many of the listed styles name this vendor. */
export const vendorStyleCount = (products: ReadonlyArray<{ primary_supplier_id?: string | null }>, supplierId: string): number =>
  products.filter((product) => product.primary_supplier_id === supplierId).length;

/** The confirm's sentence, or null when there is nothing to mark (the action is then refused with `vendorNone`). */
export const vendorConfirm = (vendorName: string, count: number): string | null =>
  count > 0 ? `Mark ${plural(count, 'style', 'styles')} from ${vendorName} as recurring? You can untick any of them later.` : null;

export const vendorNone = (vendorName: string): string => `No styles name ${vendorName} as their vendor yet.`;

/** After the POST, from the server's count. */
export const vendorDone = (vendorName: string, body: unknown): string => {
  const { styles } = readChanged(body);
  return styles ? `${plural(styles, 'style', 'styles')} from ${vendorName} marked recurring.` : `No styles from ${vendorName} changed.`;
};

// ---------------------------------------------------------------------------
// The Items form
// ---------------------------------------------------------------------------

export type ItemRecurringControl =
  /** An item with no style carries its own tick. `known` is false while the switch is off (no read exists). */
  | { kind: 'checkbox'; checked: boolean; known: boolean }
  /** An item with a style takes the style's tick, read only here. `recurring` null when the server did not say. */
  | { kind: 'on_style'; recurring: boolean | null }
  | { kind: 'none' };

export const itemRecurringControl = (
  item: { product?: { id?: string } | null; is_recurring?: boolean | null; item_type?: string | null } | null | undefined,
  mode: 'add' | 'edit'
): ItemRecurringControl => {
  if (mode === 'add' || !item) return { kind: 'checkbox', checked: false, known: true };
  if (item.product && item.product.id) {
    return { kind: 'on_style', recurring: typeof item.is_recurring === 'boolean' ? item.is_recurring : null };
  }
  if (typeof item.is_recurring === 'boolean') return { kind: 'checkbox', checked: item.is_recurring, known: true };
  return { kind: 'checkbox', checked: false, known: false };
};

/** The line under a style's item: "Set on the style ..." and its state when known. */
export const onStyleLine = (recurring: boolean | null): string =>
  recurring === null ? RECURRING_ON_STYLE : `${RECURRING_ON_STYLE} This style is ${recurring ? 'recurring' : 'a one-time buy'}.`;

/**
 * The tick's part of the item PATCH: `{is_core}` only when this session changed it.
 * `touched` is whether she clicked the box. With the stored tick unknown (switch off) a click is the only evidence of
 * intent, so it sends whatever she left; an untouched unknown box never sends.
 */
export const itemRecurringPatch = (control: ItemRecurringControl, ticked: boolean, touched: boolean): { is_core?: boolean } => {
  if (control.kind !== 'checkbox') return {};
  if (!control.known) return touched ? { is_core: ticked } : {};
  return ticked !== control.checked ? { is_core: ticked } : {};
};

// ---------------------------------------------------------------------------
// Chips, tiles and flags
// ---------------------------------------------------------------------------

export type StockState = 'ok' | 'low' | 'out' | 'sold_through';

const isState = (value: unknown): value is StockState => value === 'ok' || value === 'low' || value === 'out' || value === 'sold_through';

export const stockStateChip = (state: string | null | undefined): { label: string; tone: 'error' | 'warning' | 'default' } | null => {
  if (state === 'out') return { label: 'Out of stock', tone: 'error' };
  if (state === 'low') return { label: 'Low stock', tone: 'warning' };
  if (state === 'sold_through') return { label: 'Sold through', tone: 'default' };
  return null;
};

/**
 * A variant or item: the server's state when it sent the key, else the reorder-point rule. A present `null` is the
 * server's answer too: the item is stocked at no store, so it carries no flag (it is never recomputed as "out").
 */
export const variantSeverity = (variant: {
  quantity_on_hand: number;
  reorder_point?: number | null;
  stock_state?: string | null;
}): StockSeverity => {
  if (isState(variant.stock_state)) return variant.stock_state;
  if (variant.stock_state === null) return 'ok';
  return stockSeverity(variant.quantity_on_hand, variant.reorder_point);
};

/**
 * One store's chip. The server sends a state per item, not per store, so this mirrors its rule
 * (`inventory/stock_flags.py::state`) for a store's own count when the tick is known; unknown falls back to the old
 * rule. Ticked: at or below 0 out, at or below the typed point low. Unticked: at or below 0 sold through.
 */
export const levelSeverity = (quantity: number, reorderPoint: number | null | undefined, isRecurring?: boolean | null): StockSeverity => {
  if (isRecurring === false) return quantity <= 0 ? 'sold_through' : 'ok';
  if (isRecurring === true) {
    if (quantity <= 0) return 'out';
    return reorderPoint !== null && reorderPoint !== undefined && quantity <= reorderPoint ? 'low' : 'ok';
  }
  return stockSeverity(quantity, reorderPoint);
};

/** "3 on hand", or "0 on hand, sold through" for a one-time item that is done. */
export const onHandLabel = (quantityText: string, severity: StockSeverity): string =>
  severity === 'sold_through' ? `${quantityText} on hand, sold through` : `${quantityText} on hand`;

/** The matrix cell's tooltip suffix. */
export const severityNote = (severity: StockSeverity): string => (severity === 'sold_through' ? ' · sold through, a one-time buy' : '');

/** The Items grid's quantity colour. */
export const quantityTone = (row: { quantity_on_hand: number; reorder_point?: number | null; stock_state?: string | null }) => {
  const severity = variantSeverity(row);
  if (severity === 'out') return 'error.main';
  if (severity === 'low') return '#E65100';
  if (severity === 'sold_through') return 'text.secondary';
  return 'text.primary';
};

/** The Items grid's Recurring cell: null when the server did not say (switch off). */
export const recurringCell = (row: { is_recurring?: boolean | null }): string | null =>
  typeof row.is_recurring === 'boolean' ? (row.is_recurring ? 'Recurring' : 'One-time') : null;

/** True when any row carries the server's state key (null included): the client must not then count flags itself. */
export const hasServerStates = (rows: ReadonlyArray<{ stock_state?: unknown }>): boolean =>
  rows.some((row) => row.stock_state === null || isState(row.stock_state));

/** The alert lists, by the server's state when it sent one. */
export const alertBuckets = <T extends { stock_state?: string | null }>(rows: ReadonlyArray<T>) => ({
  low: rows.filter((row) => row.stock_state === 'low'),
  out: rows.filter((row) => row.stock_state === 'out')
});

export type FlagSurface = 'today' | 'dashboard' | 'analytics';

const OFF_BASIS: Record<FlagSurface, { low: string; out: string }> = {
  today: { low: 'at or below reorder point', out: 'nothing on hand' },
  dashboard: { low: 'items at or below reorder point', out: 'items at zero' },
  analytics: { low: 'Items at or below their reorder point', out: 'Items with nothing on hand' }
};

const ON_BASIS = { low: 'recurring items at or below their low-stock number', out: 'recurring items with nothing on hand' };

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The words under the Low and Out tiles: today's words off, R6's on. */
export const flagBasis = (enabled: boolean, surface: FlagSurface = 'today'): { low: string; out: string } => {
  if (!enabled) return OFF_BASIS[surface];
  return surface === 'analytics' ? { low: capitalise(ON_BASIS.low), out: capitalise(ON_BASIS.out) } : ON_BASIS;
};

// ---------------------------------------------------------------------------
// "Stop reordering" on a slow row (recurring items R7)
// ---------------------------------------------------------------------------

export const STOP_REORDERING = 'Stop reordering';
export const STOP_REORDERING_HELP = 'Take it off your recurring items: every size and colour of the style. It is never deleted.';

/** The POST body: untick the row's item (the server unticks its style when it has one). Null without an item id. */
export const stopReorderingPayload = (row: { inventory_item_id?: number | null }): RecurringPayload | null =>
  typeof row.inventory_item_id === 'number' ? recurringPayload({ itemIds: [row.inventory_item_id] }, false) : null;

/**
 * What she reads after it saved. With the reorder gate on the held slow row leaves at once (the untick hides it);
 * with the gate off the row is a live suggestion, which the next run retires.
 */
export const stopReorderingDone = (name: string, leavesNow: boolean): string =>
  `${name} is off your recurring items.${leavesNow ? '' : ' It leaves this list on the next run.'}`;
