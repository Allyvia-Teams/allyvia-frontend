// views/inventory/vendorImport.ts
//
// The Vendors tab's file import, as pure functions. No React and no axios, so the
// wording and the "can she press Import" rule can be tested directly (the house
// convention in this folder, see purchasing.ts).
//
// The shapes below mirror backend Task 9 (`POST/PATCH/GET inventory/vendor-imports/`).
// The server decides everything that matters: what matched, what is new, what is
// still unsure. This file only turns that answer into words and a button state.
// Nothing here computes a quantity or a price.

import { formatMoney, lineOutstanding, type ReceivePayload } from './purchasing';

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export type VendorImportKind = 'order' | 'catalog';
export type VendorImportStatus = 'planned' | 'committing' | 'committed' | 'failed';
export type VendorRowStatus = 'new' | 'matched' | 'problem' | 'skipped';
/** `link`: an order recorded earlier whose lines with no item this import will link. Nothing else on it is rewritten. */
export type VendorOrderState = 'new' | 'unchanged' | 'changed' | 'locked' | 'link';
export type VendorAction = 'existing' | 'create' | 'confirm_match';
/**
 * What an order file becomes. `on_order`: a submitted order whose units count as
 * on order until received. `delivered`: a past invoice recorded as closed and
 * received, with no stock moved and nothing on order. Catalog files have none.
 */
export type VendorImportMode = 'on_order' | 'delivered';

export interface VendorColumnChoice {
  field: string;
  source: 'memory' | 'preset' | 'alias' | 'ai' | 'owner';
  confidence: number | null;
}

export interface VendorColumnQuestion {
  header: string;
  /** The model's best guess, preselected in the dropdown. */
  guess: string | null;
  samples: string[];
  needed_for: string;
}

export interface VendorUnderstanding {
  columns: Record<string, VendorColumnChoice>;
  kind: VendorImportKind;
  preset: string | null;
  questions: VendorColumnQuestion[];
  ai_used: boolean;
  /** The model was unavailable, so the flow fell back to asking. */
  degraded: boolean;
  warnings: string[];
}

/**
 * Something the plan cannot finish without. `supplier` and `destination` are
 * answered with a PATCH; `column` names the header; `vendor` names a vendor key
 * whose name resembles an existing vendor. Unknown codes are kept, not dropped.
 */
export interface VendorNeed {
  code: 'supplier' | 'destination' | 'column' | 'vendor' | string;
  header?: string;
  vendor_key?: string;
}

export interface VendorPlanVendor {
  key: string;
  name: string;
  supplier_id: string | null;
  action: VendorAction;
  suggested_supplier_id: string | null;
}

export interface VendorPlanOrder {
  vendor_key: string;
  order_number: string;
  po_number: string;
  order_date: string | null;
  state: VendorOrderState;
  purchase_order_id: string | null;
  /** The order's own key: per-order answers go as PATCH `orders: {<key>: {...}}`. Absent before backend H3. */
  key?: string;
  /** Each order has its own mode. `mode_default` is what the server would pick for it. */
  mode?: VendorImportMode | null;
  mode_default?: VendorImportMode | null;
  /** 'YYYY-MM-DD' from the file's ship and delivered date columns. Delivered only on an order recorded as delivered. */
  shipped_on?: string | null;
  delivered_on?: string | null;
  /** Days from the order date to the delivered date. */
  days_to_deliver?: number | null;
  /** Placed ahead of season: kept as history, left out of the vendor's delivery time. The owner's to change. */
  booked_ahead?: boolean;
  /** The app proposed the tick (the order took longer than a restock does). */
  booked_ahead_suggested?: boolean;
  /** An order recorded earlier: its lines that have no item, and how many of them this import will link. */
  unlinked_lines?: number;
  links?: number;
}

/** How one size of a vendor style met a variant of the store's style. */
export type VendorLineUpHow = 'exact' | 'close_spelling' | 'colour_assumed' | 'no_variant' | 'taken';

/** One row of a style group against one suggested (or accepted) style. */
export interface VendorStyleRow {
  row_number: number;
  /** The variant the row would link to; null when the style has none for it. */
  item_id: string | null;
  name: string | null;
  sku: string | null;
  cost: string | null;
  size: string | null;
  color: string | null;
  hidden: boolean;
  how: VendorLineUpHow;
  /** `taken`: the row that already holds the variant. */
  conflict_row: number | null;
}

/** One of the store's styles proposed for a whole style group. Never linked until the owner accepts it. */
export interface VendorStyleSuggestion {
  product_id: string;
  name: string;
  style_code: string;
  cost: string | null;
  score: number;
  reasons: string[];
  hidden: boolean;
  confident: boolean;
  /** Other groups of this file whose top suggestion is the same style. */
  conflict_styles: string[];
  /** How many of the group's sizes found a variant, out of `options`. */
  lined_up: number;
  options: number;
  colour_assumed: boolean;
  /** Sure enough, and lined up cleanly enough, for the bulk accept. */
  bulk: boolean;
  rows: VendorStyleRow[];
}

/** The rows of one vendor style (same style code, several sizes or colours), suggested and answered together. */
export interface VendorStyleGroup {
  style_key: string;
  vendor_key: string;
  title: string;
  style_code: string;
  rows: number[];
  answer: { product_id: string; name: string; lined_up: number; options: number; rows: VendorStyleRow[] } | null;
  suggestions: VendorStyleSuggestion[];
}

/** What becomes of a row that matched nothing: a new catalog item, or a line kept on its order with no item. */
export type VendorRowOutcome = 'new' | 'order_only';

/**
 * One of the store's items proposed for a row that matched nothing by barcode,
 * SKU or an earlier link. Never linked until the owner accepts it.
 */
export interface VendorSuggestion {
  item_id: string;
  name: string;
  sku: string;
  /** The item's own cost, a decimal string. */
  cost: string | null;
  /** 0 to 100. */
  score: number;
  reasons: string[];
  /** Hidden from the catalog (not at a mapped store): offered only as a fallback. */
  hidden: boolean;
  /** Sure enough to accept in bulk. */
  confident: boolean;
  /** Other rows of this file whose top suggestion is the same item. */
  conflict_rows: number[];
}

export interface VendorPlanRow {
  row_number: number;
  vendor_key: string;
  order_number: string;
  external_key: string;
  status: VendorRowStatus;
  problem: string | null;
  /** `owner`: linked by hand (an accepted suggestion or a searched item). */
  matched_by: 'barcode' | 'vendor_ref' | 'sku' | 'owner' | null;
  inventory_item_id: string | null;
  style_key: string;
  title: string;
  option_name: string;
  size: string;
  color: string;
  sku: string;
  barcode: string;
  quantity: number | null;
  /** Decimal strings on the wire. */
  cost: string | null;
  retail_price: string | null;
  /** [old, new] for a matched item whose file price differs. Never applied unless ticked. */
  price_change: { cost: [string, string] | null; retail_price: [string, string] | null };
  apply_price_change: boolean;
  include: boolean;
  fields: Record<string, unknown>;
  /** Up to three, best first; only on rows that matched nothing. */
  suggestions?: VendorSuggestion[];
  /** Item ids the owner turned down for this row. */
  rejected?: string[];
  /** The row number already holding the item this row was linked to: refused. */
  link_conflict?: number | null;
  /** Delivered mode: the item keeps its own cost; the order line keeps the invoice's. */
  cost_kept?: boolean;
  /** Units ordered but not shipped on this document: the row is skipped. */
  backordered?: number | null;
  /** The vendor's style code when its SKU is shared by every size (the row's own `sku` is then blank). */
  style_code?: string;
  /** A pre-pack line split into sizes: the file row it came from. */
  source_row?: number | null;
  /** The group's top (or accepted) style and how this row met it. Null outside a style group. */
  suggested_style?: { product_id: string; name: string; how: VendorLineUpHow; conflict_row: number | null } | null;
  /** The mode of the order this row is on. */
  mode?: VendorImportMode | null;
  /**
   * Only on a row that matched nothing. The server decides the default (`outcome_default`): a spreadsheet of past
   * orders at a POS store keeps the row on the order only, an invoice PDF adds a new item. Absent before backend H3.
   */
  outcome?: VendorRowOutcome | null;
  outcome_default?: VendorRowOutcome | null;
  /** Already a line with no item on an order recorded earlier: nothing is written for it unless it is linked. */
  on_order_line?: boolean;
}

export interface VendorPlanSummary {
  vendors: number;
  orders: number;
  items: number;
  new_items: number;
  matched_items: number;
  units: number;
  wholesale_total: string;
  problems: number;
  /** Freight the document bills, a decimal string. Never added to item costs. */
  freight?: string | null;
  /** The document's own total (goods plus freight and the like). */
  document_total?: string | null;
  linked_items?: number;
  suggested_items?: number;
  confident_suggestions?: number;
  skipped_rows?: number;
  costs_kept?: number;
  styles?: number;
  style_groups?: number;
  suggested_styles?: number;
  confident_styles?: number;
  /** Rows kept on their order with no catalog item. `new_items` counts only rows that create one. */
  order_only_items?: number;
  delivered_orders?: number;
  on_order_orders?: number;
  /** Orders recorded earlier: lines with no item this import links, and those it leaves as they are. */
  links?: number;
  unlinked_lines?: number;
}

export interface VendorPlan {
  kind: VendorImportKind;
  /** Order files only; null for a catalog. */
  mode?: VendorImportMode | null;
  /** What the server would pick by itself: delivered for an invoice when a POS owns the stock. */
  mode_default?: VendorImportMode | null;
  /** Plan-level notes for the owner (unmatched rows, refused links). */
  warnings?: string[];
  summary: VendorPlanSummary;
  needs: VendorNeed[];
  vendors: VendorPlanVendor[];
  orders: VendorPlanOrder[];
  rows: VendorPlanRow[];
  /** Style groups among the rows. Absent before backend H2. */
  styles?: VendorStyleGroup[];
}

export interface VendorCommitResult {
  suppliers_created: string[];
  items_created: number;
  items_updated: number;
  purchase_orders: Array<{ id: string; po_number: string; state: string; recorded_delivered?: boolean }>;
  photos_queued: number;
  warnings: string[];
  /** Lines written with no catalog item, and lines of earlier orders linked to an item by this import. */
  order_only_lines?: number;
  lines_linked?: number;
}

export interface VendorImport {
  id: string;
  filename: string;
  kind: VendorImportKind;
  status: VendorImportStatus;
  understanding: VendorUnderstanding;
  plan: VendorPlan;
  result: VendorCommitResult | null;
}

/** The body of PATCH inventory/vendor-imports/<id>/. Every key is optional. */
export interface VendorImportPatch {
  columns?: Record<string, string>;
  supplier?: string;
  destination?: string;
  /** vendor key -> an existing supplier id, or "create". */
  vendors?: Record<string, string>;
  rows?: Record<number, VendorRowFlags>;
  /** "Set all": applies to every order and clears the per-order modes (booked-ahead answers are kept). */
  mode?: VendorImportMode;
  /** One order's own answers, by `order.key`. Null takes the default again. */
  orders?: Record<string, VendorOrderFlags>;
  /** Bulk accept: the server links only the rows whose top suggestion is confident. */
  accept?: number[];
}

export interface VendorOrderFlags {
  mode?: VendorImportMode | null;
  booked_ahead?: boolean | null;
}

export interface VendorRowFlags {
  include?: boolean;
  apply_price_change?: boolean;
  /** Link to one of the store's items; null takes the link away. */
  item?: number | null;
  /** The whole list of rejected item ids for the row (replaced, not added to). */
  reject?: number[];
  /** On any row of a style group: link the group to this style (a product id). Null takes the answer away. */
  style?: string | null;
  /** Styles turned down for the row's group (replaced, not added to). */
  reject_style?: string[];
  /** What an unmatched row becomes. Null takes the server's default. Ignored on an order that is on order. */
  outcome?: VendorRowOutcome | null;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** "Order from 3 vendors · 42 items · 310 units · $2,914.00 wholesale". */
export const describePlanSummary = (plan: VendorPlan): string => {
  const { summary } = plan;
  const vendors = plural(summary.vendors, 'vendor', 'vendors');
  const items = plural(summary.items, 'item', 'items');
  if (plan.kind === 'catalog') return `Catalog from ${vendors} · ${items}`;
  const units = plural(summary.units, 'unit', 'units');
  return `Order from ${vendors} · ${items} · ${units} · ${formatMoney(summary.wholesale_total)} wholesale`;
};

/**
 * Where a row stands, as the preview shows it:
 * - `matched`: found by barcode, SKU or an earlier link;
 * - `linked`: the owner linked it (accepted a suggestion, a style or picked an item);
 * - `suggested`: matched nothing, has a suggestion waiting; left alone it takes its outcome below;
 * - `new`: matched nothing and will create a new catalog item (only when the server's outcome says so);
 * - `order_only`: matched nothing and is kept on its order with no catalog item;
 * - `recorded`: already a line with no item on an order recorded earlier; nothing is written for it;
 * - `unmatched`: matched nothing and the server gave no outcome;
 * - `skipped`: left out (unticked, backordered, cancelled);
 * - `problem`: cannot import as it is.
 */
export type RowState = 'matched' | 'linked' | 'suggested' | 'new' | 'order_only' | 'recorded' | 'unmatched' | 'skipped' | 'problem';

type RowForState = Pick<VendorPlanRow, 'status' | 'include' | 'matched_by'> &
  Partial<Pick<VendorPlanRow, 'suggestions' | 'outcome' | 'on_order_line'>>;

/**
 * What an unmatched row becomes if it is left as it is. The server decides: a row is a new item only when its
 * `outcome` says so. A backend from before the outcome existed sends no key at all, and there every unmatched
 * row did create an item, so a missing key (not a null one) still reads as new.
 */
export const unmatchedOutcome = (
  row: Partial<Pick<VendorPlanRow, 'outcome' | 'on_order_line'>>
): 'new' | 'order_only' | 'recorded' | 'unmatched' => {
  if (row.on_order_line) return 'recorded';
  if (row.outcome === 'order_only') return 'order_only';
  if (row.outcome === 'new' || row.outcome === undefined) return 'new';
  return 'unmatched';
};

export const rowState = (row: RowForState): RowState => {
  if (row.status === 'problem') return 'problem';
  if (row.status === 'skipped' || !row.include) return 'skipped';
  if (row.status === 'matched') return row.matched_by === 'owner' ? 'linked' : 'matched';
  if ((row.suggestions ?? []).length > 0) return 'suggested';
  return unmatchedOutcome(row);
};

export interface RowChip {
  label: 'New item' | 'Matched' | 'Linked' | 'Suggested' | 'Order only' | 'On the order' | 'Unmatched' | 'Needs a look' | 'Skipped';
  color: 'success' | 'default' | 'warning' | 'info';
  /** Says what the state does, for a tooltip. */
  hint: string;
}

const LEFT_AS_IT_IS: Record<ReturnType<typeof unmatchedOutcome>, string> = {
  new: 'Left as it is, this creates a new item in your catalog.',
  order_only: 'Left as it is, this is kept on the order only and nothing is added to your catalog.',
  recorded: 'Left as it is, the line stays on its order with no item.',
  unmatched: 'Left as it is, this matches nothing in your catalog.'
};

export const rowStatusChip = (row: RowForState): RowChip => {
  switch (rowState(row)) {
    case 'new':
      return { label: 'New item', color: 'success', hint: 'Creates a new item in your catalog.' };
    case 'order_only':
      return {
        label: 'Order only',
        color: 'default',
        hint: "Kept on the order only: the order's history and cost are recorded, and nothing is added to your catalog."
      };
    case 'recorded':
      return {
        label: 'On the order',
        color: 'default',
        hint: 'Already on this order with no item. Link it to an item, or leave it as it is.'
      };
    case 'unmatched':
      return { label: 'Unmatched', color: 'warning', hint: 'Matches nothing in your catalog.' };
    case 'suggested':
      return {
        label: 'Suggested',
        color: 'info',
        hint: `Accept the suggestion to link your item. ${LEFT_AS_IT_IS[unmatchedOutcome(row)]}`
      };
    case 'linked':
      return { label: 'Linked', color: 'default', hint: 'Linked by you to an item you already have.' };
    case 'matched':
      return { label: 'Matched', color: 'default', hint: 'Found in your inventory by barcode, SKU or an earlier link.' };
    case 'problem':
      return { label: 'Needs a look', color: 'warning', hint: 'Left out until fixed.' };
    default:
      return { label: 'Skipped', color: 'default', hint: 'Not imported.' };
  }
};

export interface RowCounts {
  /** Found by identifier or linked by the owner. */
  matched: number;
  suggested: number;
  new: number;
  /** Kept on the order with no catalog item. */
  orderOnly: number;
  /** Already on an order recorded earlier, with no item. */
  recorded: number;
  skipped: number;
  problems: number;
}

export const countRows = (plan: Pick<VendorPlan, 'rows'>): RowCounts => {
  const counts: RowCounts = { matched: 0, suggested: 0, new: 0, orderOnly: 0, recorded: 0, skipped: 0, problems: 0 };
  (plan.rows ?? []).forEach((row) => {
    const state = rowState(row);
    if (state === 'matched' || state === 'linked') counts.matched += 1;
    else if (state === 'suggested') counts.suggested += 1;
    else if (state === 'new') counts.new += 1;
    else if (state === 'order_only') counts.orderOnly += 1;
    else if (state === 'recorded') counts.recorded += 1;
    else if (state === 'problem') counts.problems += 1;
    else if (state === 'skipped') counts.skipped += 1;
  });
  return counts;
};

/** "140 matched · 12 suggested · 97 kept on the order only · 9 new · 4 skipped" (the order-only, recorded and problem parts only when there are some). */
export const describeRowCounts = (plan: Pick<VendorPlan, 'rows'>): string => {
  const counts = countRows(plan);
  const parts = [`${counts.matched} matched`, `${counts.suggested} suggested`];
  if (counts.orderOnly > 0) parts.push(`${counts.orderOnly} kept on the order only`);
  if (counts.recorded > 0) parts.push(`${counts.recorded} already on the order`);
  parts.push(`${counts.new} new`, `${counts.skipped} skipped`);
  if (counts.problems > 0) parts.push(plural(counts.problems, 'needs a look', 'need a look'));
  return parts.join(' · ');
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/** Rows whose top suggestion is sure enough for the bulk accept, among the ones still ticked. */
export const confidentRows = (plan: Pick<VendorPlan, 'rows'>): number[] =>
  (plan.rows ?? []).filter((row) => rowState(row) === 'suggested' && (row.suggestions ?? [])[0]?.confident).map((row) => row.row_number);

/**
 * "Accept 15 sure styles and 3 sure matches", or null when there is nothing to accept in bulk. A style group counts
 * once however many sizes it has: the server takes the whole style, and only when every size lined up cleanly.
 */
export const acceptAllLabel = (plan: Pick<VendorPlan, 'rows' | 'styles'>): string | null => {
  const sure = new Set(confidentRows(plan));
  if (sure.size === 0) return null;
  let styles = 0;
  const grouped = new Set<number>();
  (plan.styles ?? []).forEach((group) => {
    if (group.answer || !group.suggestions[0]?.bulk) return;
    const members = group.rows.filter((number) => sure.has(number));
    if (members.length === 0) return;
    styles += 1;
    members.forEach((number) => grouped.add(number));
  });
  const singles = sure.size - grouped.size;
  const parts = [];
  if (styles > 0) parts.push(plural(styles, 'sure style', 'sure styles'));
  if (singles > 0) parts.push(plural(singles, 'sure match', 'sure matches'));
  return `Accept ${parts.join(' and ')}`;
};

/** The reject body for a row: everything it already turned down, plus this item. */
export const rejectFlags = (row: Pick<VendorPlanRow, 'rejected'>, itemId: string): VendorRowFlags => ({
  reject: Array.from(new Set([...(row.rejected ?? []), itemId])).map(Number)
});

/** "86% · same cost · vendor in name", with a hidden item said so. */
export const describeSuggestion = (suggestion: Pick<VendorSuggestion, 'score' | 'reasons' | 'hidden'>): string => {
  const reasons = suggestion.reasons.filter((reason) => reason !== 'name');
  const parts = [`${suggestion.score}% match`, ...reasons];
  if (suggestion.hidden) parts.push('hidden from your catalog');
  return parts.join(' · ');
};

/** Said under a suggestion that is also the top one for other rows. */
export const describeConflict = (suggestion: Pick<VendorSuggestion, 'conflict_rows'>): string | null => {
  const rows = suggestion.conflict_rows ?? [];
  if (rows.length === 0) return null;
  const list = rows.join(', ');
  return `Also suggested for row${rows.length === 1 ? '' : 's'} ${list}. An item can be on one row only.`;
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** A style group as the preview shows it: one block for the vendor's style, with its sizes inside. */
export interface StyleBlock {
  group: VendorStyleGroup;
  /** The group's rows shown in the block: everything not already matched by barcode, SKU or an earlier link. */
  rows: VendorPlanRow[];
  /** The style the owner accepted, else the top suggestion, else null. */
  top: VendorStyleSuggestion | null;
  others: VendorStyleSuggestion[];
  units: number;
  /** The rows' one cost, or null when they differ or have none. */
  cost: string | null;
}

export type PreviewEntry = { kind: 'row'; row: VendorPlanRow } | { kind: 'style'; block: StyleBlock };

const inBlock = (row: VendorPlanRow): boolean => !(row.status === 'matched' && row.matched_by !== 'owner');

/**
 * The preview's rows in file order, with each style group folded into one block at its first row. A row matched by
 * barcode, SKU or an earlier link stays an ordinary row, and so does a group with a single row left to decide and no
 * answer: both look exactly as they did before style groups existed.
 */
export const previewEntries = (plan: Pick<VendorPlan, 'rows' | 'styles'>): PreviewEntry[] => {
  const byNumber = new Map((plan.rows ?? []).map((row) => [row.row_number, row]));
  const blockOf = new Map<number, StyleBlock>();
  (plan.styles ?? []).forEach((group) => {
    const rows = group.rows
      .map((number) => byNumber.get(number))
      .filter((row): row is VendorPlanRow => Boolean(row) && inBlock(row as VendorPlanRow));
    if (rows.length === 0 || (rows.length < 2 && !group.answer)) return;
    const [top, ...others] = group.suggestions;
    const costs = new Set(rows.map((row) => row.cost ?? ''));
    const block: StyleBlock = {
      group,
      rows,
      top: top ?? null,
      others,
      units: rows.reduce((total, row) => total + (row.include ? (row.quantity ?? 0) : 0), 0),
      cost: costs.size === 1 ? rows[0].cost : null
    };
    rows.forEach((row) => blockOf.set(row.row_number, block));
  });

  const entries: PreviewEntry[] = [];
  const emitted = new Set<StyleBlock>();
  (plan.rows ?? []).forEach((row) => {
    const block = blockOf.get(row.row_number);
    if (!block) entries.push({ kind: 'row', row });
    else if (!emitted.has(block)) {
      emitted.add(block);
      entries.push({ kind: 'style', block });
    }
  });
  return entries;
};

/**
 * What the vendor's file calls a row's option: "Red / L", else its option name, else its row number. Once a row is
 * linked its `size` and `color` are the store item's own fields (the size is empty on a Lightspeed item), so a linked
 * row is named by the file's option name first.
 */
export const rowOptionLabel = (
  row: Pick<VendorPlanRow, 'color' | 'size' | 'option_name' | 'row_number'> & Partial<Pick<VendorPlanRow, 'status'>>
): string => {
  const axes = [row.color, row.size].filter(Boolean).join(' / ');
  return (row.status === 'matched' ? row.option_name || axes : axes || row.option_name) || `row ${row.row_number}`;
};

const listSome = (names: string[], limit = 3): string => {
  if (names.length <= limit) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
  return `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;
};

/**
 * "4 of 4 sizes line up", or "3 of 4 sizes line up. XL has no variant." A size whose variant another row already
 * holds is said too. `rows` are the plan's rows, for the vendor's own name of each size.
 */
export const describeLineUp = (
  style: Pick<VendorStyleSuggestion, 'lined_up' | 'options' | 'rows'>,
  rows: Array<Pick<VendorPlanRow, 'color' | 'size' | 'option_name' | 'row_number'> & Partial<Pick<VendorPlanRow, 'status'>>>
): string => {
  const byNumber = new Map(rows.map((row) => [row.row_number, row]));
  const name = (entry: VendorStyleRow): string => {
    const row = byNumber.get(entry.row_number);
    return row ? rowOptionLabel(row) : `row ${entry.row_number}`;
  };
  const unique = (how: VendorLineUpHow): string[] => Array.from(new Set(style.rows.filter((entry) => entry.how === how).map(name)));
  const parts = [`${style.lined_up} of ${plural(style.options, 'size', 'sizes')} line up`];
  const missing = unique('no_variant');
  if (missing.length > 0) parts.push(`${listSome(missing)} ${missing.length === 1 ? 'has' : 'have'} no variant`);
  const taken = unique('taken');
  if (taken.length > 0) parts.push(`${listSome(taken)} ${taken.length === 1 ? 'is' : 'are'} already on another row`);
  return parts.length > 1 ? `${parts.join('. ')}.` : parts[0];
};

/** Said under a style lined up on colour by assumption. Null when no colour was assumed. */
export const describeColourAssumed = (style: Pick<VendorStyleSuggestion, 'colour_assumed'>): string | null =>
  style.colour_assumed
    ? 'Colour assumed: your style has one colour and so does this one, so they were lined up. Check it before you accept.'
    : null;

/** Said under a style that is also the top suggestion of another group in the file. */
export const describeStyleConflict = (style: Pick<VendorStyleSuggestion, 'conflict_styles'>): string | null =>
  (style.conflict_styles ?? []).length > 0
    ? 'Also the top suggestion for another style in this file. A style can take one of them only.'
    : null;

/** How one size met the style, for the compact list: the variant's name, or why there is none. */
export const describeStyleRow = (entry: VendorStyleRow): string => {
  if (entry.how === 'no_variant') return 'no variant for this size';
  if (entry.how === 'taken') return entry.conflict_row ? `already on row ${entry.conflict_row}` : 'already on another row';
  const name = entry.name ?? '';
  if (entry.how === 'colour_assumed') return `${name} (colour assumed)`;
  return entry.hidden ? `${name} (hidden)` : name;
};

/** Accept a style for its group: one answer, on the group's first row. */
export const acceptStylePatch = (group: Pick<VendorStyleGroup, 'rows'>, productId: string | null): Record<number, VendorRowFlags> => ({
  [group.rows[0]]: { style: productId }
});

/** Turn styles down for a group. `rejected` is every style already turned down for it: the list is replaced, not added to. */
export const rejectStylePatch = (
  group: Pick<VendorStyleGroup, 'rows'>,
  rejected: string[],
  productId: string
): Record<number, VendorRowFlags> => ({
  [group.rows[0]]: { reject_style: Array.from(new Set([...rejected, productId])) }
});

// ---------------------------------------------------------------------------
// What an unmatched row becomes
// ---------------------------------------------------------------------------

export type UnmatchedChoice = 'order_only' | 'new' | 'skip';

export const OUTCOME_OPTIONS: Array<{ value: UnmatchedChoice; label: string; help: string }> = [
  {
    value: 'order_only',
    label: 'Keep on the order only',
    help: "Kept on the order only: the order's history and cost are recorded, and nothing is added to your catalog."
  },
  { value: 'new', label: 'Add as a new item', help: 'Adds a new item to your catalog with no stock.' },
  { value: 'skip', label: 'Skip', help: 'Left out: it is not on the order and nothing is added.' }
];

type OutcomeRow = Pick<VendorPlanRow, 'status' | 'include'> & Partial<Pick<VendorPlanRow, 'mode' | 'outcome' | 'on_order_line'>>;

/**
 * What the owner may choose for a row that matched nothing. Keeping it on the order only exists just on an order
 * recorded as already delivered: an order still coming needs real items to receive against, and the server ignores
 * the answer there. A row already on a recorded order, and any row that is not unmatched, has no choice to make.
 */
export const outcomeChoices = (row: OutcomeRow): UnmatchedChoice[] => {
  if (row.status !== 'new' || row.on_order_line) return [];
  return row.mode === 'delivered' ? ['order_only', 'new', 'skip'] : ['new', 'skip'];
};

/** The choice in force for an unmatched row. Null when the server gave no outcome. */
export const unmatchedChoice = (row: OutcomeRow): UnmatchedChoice | null => {
  if (!row.include) return 'skip';
  const outcome = unmatchedOutcome(row);
  return outcome === 'new' || outcome === 'order_only' ? outcome : null;
};

/** One answer for every row given, as a single PATCH of row flags. */
export const outcomePatch = (rows: Array<Pick<VendorPlanRow, 'row_number'>>, choice: UnmatchedChoice): Record<number, VendorRowFlags> =>
  Object.fromEntries(rows.map((row) => [row.row_number, choice === 'skip' ? { include: false } : { include: true, outcome: choice }]));

/** The one choice every row shares, or null when they differ (or there are none). */
export const sharedChoice = (rows: OutcomeRow[]): UnmatchedChoice | null => {
  const choices = new Set(rows.map(unmatchedChoice));
  return choices.size === 1 ? (rows.length > 0 ? unmatchedChoice(rows[0]) : null) : null;
};

// ---------------------------------------------------------------------------
// Orders: mode, dates, booked ahead
// ---------------------------------------------------------------------------

/** An order's own mode. A backend from before per-order modes sends none, and the file's mode stands. */
export const orderMode = (order: Pick<VendorPlanOrder, 'mode'>, plan: Pick<VendorPlan, 'mode'>): VendorImportMode | null =>
  order.mode ?? plan.mode ?? null;

/** Written by this import: a new order, or an open one it updates. */
export const orderIsWritten = (order: Pick<VendorPlanOrder, 'state'>): boolean => order.state === 'new' || order.state === 'changed';

/**
 * The mode every order of the file shares, for the "set all" control. Null when they differ: the file-level
 * `plan.mode` cannot say "mixed" (it reads on_order then), so it is never shown as the answer.
 */
export const sharedMode = (plan: Pick<VendorPlan, 'mode' | 'orders'>): VendorImportMode | null => {
  const orders = plan.orders ?? [];
  if (orders.length === 0) return plan.mode ?? null;
  const modes = new Set(orders.map((order) => orderMode(order, plan)));
  return modes.size === 1 ? orderMode(orders[0], plan) : null;
};

/** What the server would pick for every order, when it is the same for all of them. */
export const sharedModeDefault = (plan: Pick<VendorPlan, 'mode_default' | 'orders'>): VendorImportMode | null => {
  const orders = plan.orders ?? [];
  if (orders.length === 0) return plan.mode_default ?? null;
  const defaults = new Set(orders.map((order) => order.mode_default ?? plan.mode_default ?? null));
  return defaults.size === 1 ? (orders[0].mode_default ?? plan.mode_default ?? null) : null;
};

export const describeOrderState = (order: VendorPlanOrder, plan: Pick<VendorPlan, 'mode'>): string => {
  const delivered = orderMode(order, plan) === 'delivered';
  const left = (order.unlinked_lines ?? 0) - (order.links ?? 0);
  switch (order.state) {
    case 'unchanged':
      return left > 0 ? `Already imported. ${plural(left, 'line is', 'lines are')} on the order with no item` : 'Already imported';
    case 'locked':
      return 'Already received, left alone';
    case 'link': {
      const linking = `Already recorded. ${plural(order.links ?? 0, 'line', 'lines')} will be linked to your items`;
      return left > 0 ? `${linking}, ${left} left on the order only` : linking;
    }
    case 'changed':
      return delivered ? 'Will close the open order as delivered' : 'Will update the open order';
    default:
      return delivered ? 'New, recorded as delivered' : 'New order';
  }
};

const daysBetween = (from: string | null | undefined, to: string | null | undefined): number | null => {
  if (!from || !to) return null;
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.round((end - start) / 86_400_000) : null;
};

const BOOKED_AHEAD_KEPT = 'It is kept as history and left out of the delivery time.';

/**
 * Why the app ticked "booked ahead" for an order, or null when it did not. The server decides (the ship wait when the
 * file has a ship date, else the days to deliver); this only puts the order's own dates into the sentence.
 */
export const bookedAheadReason = (
  order: Pick<VendorPlanOrder, 'booked_ahead_suggested' | 'days_to_deliver' | 'order_date' | 'shipped_on'>
): string | null => {
  if (!order.booked_ahead_suggested) return null;
  const shipWait = daysBetween(order.order_date, order.shipped_on);
  if (shipWait !== null) {
    return `It shipped ${plural(shipWait, 'day', 'days')} after it was ordered, so this looks like an order booked ahead. ${BOOKED_AHEAD_KEPT}`;
  }
  if (typeof order.days_to_deliver === 'number') {
    return `${plural(order.days_to_deliver, 'day', 'days')} from order to delivery, so this looks like an order booked ahead. ${BOOKED_AHEAD_KEPT}`;
  }
  return `This looks like an order booked ahead. ${BOOKED_AHEAD_KEPT}`;
};

/** "26 orders · 20 with a delivered date · 3 booked ahead", counted from the orders (the summary has no such keys). Null with no dates and no ticks. */
export const describeOrderDates = (plan: Pick<VendorPlan, 'orders'>): string | null => {
  const orders = plan.orders ?? [];
  const dated = orders.filter((order) => order.delivered_on).length;
  const booked = orders.filter((order) => order.booked_ahead).length;
  if (dated === 0 && booked === 0) return null;
  return [plural(orders.length, 'order', 'orders'), `${dated} with a delivered date`, `${booked} booked ahead`].join(' · ');
};

// ---------------------------------------------------------------------------
// On order or already delivered
// ---------------------------------------------------------------------------

export const MODE_OPTIONS: Array<{ value: VendorImportMode; label: string; help: string }> = [
  {
    value: 'on_order',
    label: 'On order',
    help: 'The goods are still coming: the order is placed and its units count as on order until you receive them.'
  },
  {
    value: 'delivered',
    label: 'Already delivered',
    help: 'The goods have arrived and your POS already counts them: the order is recorded as received, with no stock change and nothing on order.'
  }
];

/** The freight line, e.g. "Freight $528.00, not added to item costs · Document total $13,893.50". */
export const describeFreight = (plan: Pick<VendorPlan, 'summary'>): string | null => {
  const { freight, document_total: total } = plan.summary ?? ({} as VendorPlanSummary);
  if (!freight || Number(freight) === 0) return null;
  const line = `Freight ${formatMoney(freight)}, not added to item costs`;
  return total ? `${line} · Document total ${formatMoney(total)}` : line;
};

/** Delivered mode keeps an item's own cost when the invoice's differs. */
export const describeCostsKept = (plan: Pick<VendorPlan, 'summary' | 'mode'>): string | null => {
  const kept = plan.summary?.costs_kept ?? 0;
  // Costs are kept only on orders recorded as delivered. The file's own mode reads on_order when its orders differ,
  // so the count of delivered orders is asked too.
  const anyDelivered = plan.mode === 'delivered' || (plan.summary?.delivered_orders ?? 0) > 0;
  if (!anyDelivered || kept === 0) return null;
  return `${plural(kept, 'item keeps its', 'items keep their')} own cost. The invoice price is kept on the order line.`;
};

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export type Question =
  | { kind: 'column'; header: string; guess: string | null; samples: string[]; neededFor: string }
  | { kind: 'vendor'; vendorKey: string; name: string; suggestedSupplierId: string | null; suggestedName: string | null }
  | { kind: 'supplier' }
  | { kind: 'destination' };

/**
 * One question per entry in `plan.needs`. A column question carries the model's
 * guess and sample values from `understanding.questions`; when the model was
 * unavailable there is no guess and the owner picks from the list.
 *
 * `supplierNames` (id -> name) is only for the sentence "Is X the same as Y?".
 */
export const buildQuestions = (
  vi: Pick<VendorImport, 'plan' | 'understanding'>,
  supplierNames: Record<string, string> = {}
): Question[] => {
  const questions: Question[] = [];
  const byHeader = new Map((vi.understanding?.questions ?? []).map((question) => [question.header, question]));

  (vi.plan?.needs ?? []).forEach((need) => {
    if (need.code === 'column') {
      const header = need.header ?? '';
      const known = byHeader.get(header);
      questions.push({
        kind: 'column',
        header,
        guess: known?.guess ?? null,
        samples: known?.samples ?? [],
        neededFor: known?.needed_for ?? ''
      });
    } else if (need.code === 'vendor') {
      const vendor = (vi.plan.vendors ?? []).find((entry) => entry.key === need.vendor_key);
      if (!vendor) return;
      const suggestedId = vendor.suggested_supplier_id;
      questions.push({
        kind: 'vendor',
        vendorKey: vendor.key,
        name: vendor.name,
        suggestedSupplierId: suggestedId,
        suggestedName: suggestedId ? (supplierNames[suggestedId] ?? null) : null
      });
    } else if (need.code === 'supplier') {
      questions.push({ kind: 'supplier' });
    } else if (need.code === 'destination') {
      questions.push({ kind: 'destination' });
    }
  });

  return questions;
};

/** The sentence over a vendor confirmation. */
export const describeVendorQuestion = (question: Extract<Question, { kind: 'vendor' }>): string =>
  question.suggestedName
    ? `Is ${question.name} the same as ${question.suggestedName}?`
    : `${question.name} looks like a vendor you already have. Is it the same one?`;

/** What the dropdown on a column question offers. `ignore` is always last. */
export const COLUMN_FIELD_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'title', label: 'Product name' },
  { value: 'description', label: 'Description' },
  { value: 'vendor', label: 'Vendor' },
  { value: 'status', label: 'Status' },
  { value: 'product_type', label: 'Product type' },
  { value: 'collections', label: 'Collections' },
  { value: 'tags', label: 'Tags' },
  { value: 'cost', label: 'Cost per item (wholesale)' },
  { value: 'retail_price', label: 'Retail price' },
  { value: 'taxable', label: 'Taxable' },
  { value: 'sku', label: 'SKU' },
  { value: 'barcode', label: 'Barcode' },
  { value: 'weight', label: 'Shipping weight' },
  { value: 'image_url', label: 'Image link' },
  { value: 'style_code', label: 'Style code' },
  { value: 'option_name', label: 'Option name' },
  { value: 'size', label: 'Size' },
  { value: 'color', label: 'Colour' },
  { value: 'quantity', label: 'Quantity' },
  { value: 'order_number', label: 'Order number' },
  { value: 'order_date', label: 'Order date' },
  { value: 'ship_date', label: 'Ship date' },
  { value: 'delivered_date', label: 'Delivered date' },
  { value: 'line_status', label: 'Line status' },
  { value: 'line_total', label: 'Line total' },
  { value: 'ignore', label: 'Ignore this column' }
];

// ---------------------------------------------------------------------------
// The Import button
// ---------------------------------------------------------------------------

const importable = (row: VendorPlanRow): boolean => row.include && (row.status === 'new' || row.status === 'matched');

/**
 * An order whose lines are already in Allyvia (`unchanged`) or that has been
 * received (`locked`) is never written, so a file made only of those has nothing
 * to import. Pressing Import would do nothing and say so late. An order recorded
 * earlier with lines this import can link (`link`) does have something to do.
 */
const actionableOrders = (plan: VendorPlan): VendorPlanOrder[] =>
  (plan.orders ?? []).filter((order) => orderIsWritten(order) || order.state === 'link');

export const canImport = (plan: VendorPlan): boolean => {
  if ((plan.needs ?? []).length > 0) return false;
  if (!(plan.rows ?? []).some(importable)) return false;
  if (plan.kind === 'order' && actionableOrders(plan).length === 0) return false;
  return true;
};

/** Why the button is off when the cause is "nothing to do", else null. */
export const describeNoChange = (plan: VendorPlan): string | null => {
  if ((plan.needs ?? []).length > 0) return null;
  if (plan.kind === 'order' && (plan.orders ?? []).length > 0 && actionableOrders(plan).length === 0) {
    const unlinked = plan.summary?.unlinked_lines ?? 0;
    return unlinked > 0
      ? `Everything in this file is already in Allyvia. ${plural(unlinked, 'line is', 'lines are')} on an order with no item: accept a suggestion to link one, or close this.`
      : 'Everything in this file is already in Allyvia. Nothing will change.';
  }
  return null;
};

export interface ImportCounts {
  deliveredOrders: number;
  onOrderOrders: number;
  /** Rows written onto an order with one of the store's items. */
  linked: number;
  /** Rows written onto an order with no catalog item. */
  orderOnly: number;
  /** Rows that create a catalog item. */
  newItems: number;
  /** Lines with no item, on orders recorded earlier, that this import links. */
  links: number;
  /** Orders recorded earlier that get a link. */
  linkOrders: number;
}

const orderKey = (vendorKey: string, orderNumber: string): string => `${vendorKey}\u0000${orderNumber}`;

/**
 * What pressing the button will write. On a file none of whose orders is in Allyvia yet these are the plan
 * summary's own numbers (`delivered_orders`, `on_order_orders`, `matched_items`, `order_only_items`, `new_items`,
 * `links`). They are counted here per order instead because the summary also counts orders that are already
 * imported or received, which this import leaves alone, and the button must not claim those.
 */
export const importCounts = (plan: VendorPlan): ImportCounts => {
  const orders = plan.orders ?? [];
  const written = orders.filter(orderIsWritten);
  const linking = orders.filter((order) => order.state === 'link');
  const keys = new Set(written.map((order) => orderKey(order.vendor_key, order.order_number)));
  const rows = (plan.rows ?? []).filter((row) => importable(row) && keys.has(orderKey(row.vendor_key, row.order_number)));
  const unmatched = rows.filter((row) => row.status === 'new');
  const deliveredOrders = written.filter((order) => orderMode(order, plan) === 'delivered').length;
  return {
    deliveredOrders,
    onOrderOrders: written.length - deliveredOrders,
    linked: rows.filter((row) => row.status === 'matched').length,
    orderOnly: unmatched.filter((row) => unmatchedOutcome(row) === 'order_only').length,
    newItems: unmatched.filter((row) => unmatchedOutcome(row) === 'new').length,
    links: linking.reduce((total, order) => total + (order.links ?? 0), 0),
    linkOrders: linking.length
  };
};

/**
 * The confirm button says what will happen:
 * "Record 26 delivered orders: 68 lines linked, 97 kept on the order only, 0 new items",
 * "Place order: 140 lines linked, 21 new items", or for a second drop "Link 5 lines on 2 orders already recorded".
 * The new item count is always there when an order is written, and is the exact count.
 */
export const importButtonLabel = (plan: VendorPlan): string => {
  if (plan.kind === 'catalog') {
    return `Import ${plural((plan.rows ?? []).filter(importable).length, 'item', 'items')}`;
  }
  const counts = importCounts(plan);
  const whats: string[] = [];
  if (counts.deliveredOrders > 0) {
    whats.push(counts.deliveredOrders === 1 ? 'Record delivered order' : `Record ${counts.deliveredOrders} delivered orders`);
  }
  if (counts.onOrderOrders > 0) {
    const place = counts.onOrderOrders === 1 ? 'place order' : `place ${counts.onOrderOrders} orders`;
    whats.push(whats.length === 0 ? `P${place.slice(1)}` : place);
  }
  const linking = `${plural(counts.links, 'line', 'lines')} on ${plural(counts.linkOrders, 'order', 'orders')} already recorded`;
  if (whats.length === 0) return counts.links > 0 ? `Link ${linking}` : 'Nothing to import';

  const details = [`${plural(counts.linked, 'line', 'lines')} linked`];
  if (counts.orderOnly > 0) details.push(`${counts.orderOnly} kept on the order only`);
  details.push(plural(counts.newItems, 'new item', 'new items'));
  if (counts.links > 0) details.push(`${linking} linked`);
  return `${whats.join(' and ')}: ${details.join(', ')}`;
};

// ---------------------------------------------------------------------------
// After the import
// ---------------------------------------------------------------------------

export const describeCommitResult = (result: VendorCommitResult): string => {
  const linkedOnly = result.purchase_orders.filter((order) => order.state === 'linked').length;
  const orders = result.purchase_orders.filter((order) => order.state !== 'linked');
  const delivered = orders.filter((order) => order.recorded_delivered).length;
  const coming = orders.length - delivered;
  const kept = result.order_only_lines ?? 0;
  const linked = result.lines_linked ?? 0;

  const sentences: string[] = [];
  if (delivered > 0 && coming === 0) {
    sentences.push(`${plural(delivered, 'delivered order', 'delivered orders')} recorded. Nothing is on order and no stock changed.`);
  } else if (delivered > 0) {
    sentences.push(
      `${plural(delivered, 'delivered order', 'delivered orders')} recorded with no stock change, and ${plural(coming, 'order is', 'orders are')} on ${coming === 1 ? 'its' : 'their'} way under Incoming orders.`
    );
  } else if (coming === 1) {
    sentences.push('1 order is on its way. It is under Incoming orders.');
  } else if (coming > 1) {
    sentences.push(`${coming} orders are on their way. They are under Incoming orders.`);
  } else if (linkedOnly === 0) {
    const added = plural(result.items_created, 'item', 'items');
    return `${added} added and ${result.items_updated} updated. No stock changed.`;
  }
  if (kept > 0) sentences.push(`${plural(kept, 'line was', 'lines were')} kept on the order only, with nothing added to your catalog.`);
  if (linked > 0 || linkedOnly > 0) {
    sentences.push(
      `${plural(linked, 'line', 'lines')} on ${plural(linkedOnly, 'order', 'orders')} already recorded ${linked === 1 ? 'was' : 'were'} linked to your items. No quantity, cost or stock changed.`
    );
  }
  return sentences.join(' ');
};

/** GET inventory/purchase-orders/?open=1: the orders still on their way. */
export const incomingOrdersQuery = (): string => 'open=1';

type ReceivableOrder = { lines: Array<{ id: string; qty_ordered: number; qty_received: number }> };

/**
 * "Receive everything outstanding" in the shape the receive endpoint wants.
 * A line that has fully arrived is left out: a quantity of 0 is refused there.
 */
export const receiveAllPayload = (po: ReceivableOrder): ReceivePayload => ({
  lines: (po.lines ?? []).map((line) => ({ line_id: line.id, qty: lineOutstanding(line) })).filter((line) => line.qty > 0)
});

export interface ReceivedLabelLine {
  itemId: number;
  name: string;
  sku: string;
  quantity: number;
}

/**
 * What to offer to print labels for after a receipt: one entry per PO line that
 * arrived in THIS delivery, at the quantity that arrived. The barcode is not on a
 * PO line, so the caller looks it up by `itemId`.
 */
export const receivedLabelLines = (result: {
  lines: Array<{ id: string; inventory_item_id: number | null; name: string; sku: string | null }>;
  received_now: Array<{ line_id: string; delta: number }>;
}): ReceivedLabelLine[] => {
  const arrived = new Map<string, number>();
  (result.received_now ?? []).forEach((move) => arrived.set(move.line_id, (arrived.get(move.line_id) ?? 0) + move.delta));
  // A line kept on the order only has no item, so there is nothing to print a label for.
  return (result.lines ?? []).flatMap((line) => {
    const quantity = arrived.get(line.id) ?? 0;
    if (quantity <= 0 || line.inventory_item_id === null) return [];
    return [{ itemId: line.inventory_item_id, name: line.name, sku: line.sku ?? '', quantity }];
  });
};

// ---------------------------------------------------------------------------
// Dropped files
// ---------------------------------------------------------------------------

export interface DroppedFiles {
  file: File | null;
  /** A Faire photos zip dropped beside the CSV. */
  photos: File | null;
  error: string | null;
}

const extensionOf = (name: string): string => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';

/** Sort what was dropped into the vendor file and an optional photos zip. */
export const pickDroppedFiles = (files: File[]): DroppedFiles => {
  const dropped = files ?? [];
  if (dropped.length === 0) return { file: null, photos: null, error: null };

  const zips = dropped.filter((item) => extensionOf(item.name) === 'zip');
  const others = dropped.filter((item) => extensionOf(item.name) !== 'zip');

  if (others.length === 0) {
    return {
      file: null,
      photos: null,
      error: 'Drop the CSV, Excel file or PDF along with the zip. A zip of photos on its own cannot be imported.'
    };
  }
  if (others.length > 1 || zips.length > 1) {
    return { file: null, photos: null, error: 'Drop one vendor file at a time, with an optional zip of photos.' };
  }
  if (!['csv', 'xlsx', 'pdf'].includes(extensionOf(others[0].name))) {
    return { file: null, photos: null, error: 'We can read CSV, Excel (.xlsx) and PDF files.' };
  }
  return { file: others[0], photos: zips[0] ?? null, error: null };
};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const READER_ERRORS: Record<string, string> = {
  xls: 'Old Excel files (.xls) cannot be read. Save it as .xlsx or CSV and drop it again.',
  not_a_sheet: 'That does not look like a spreadsheet or a table of products. Drop a CSV, an Excel file or a PDF order.',
  no_header: 'We could not find a header row with column names. Check that the first rows hold the titles of the columns.',
  empty: 'That file has no rows to import.',
  too_large: 'That file is too large to read. Send it in smaller pieces.',
  too_many_rows: 'That file has more than 5,000 rows. Split it into smaller files.'
};

const bodyOf = (err: unknown): Record<string, unknown> | null => {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
};

/**
 * The commit's 400 "Nothing was imported" (code `not_imported`): a second drop of a file with nothing left to link.
 * It is an answer, not a failure, so the dialog shows its sentence as a plain message.
 */
export const nothingImportedMessage = (err: unknown): string | null => {
  const status = (err as { response?: { status?: number } })?.response?.status ?? null;
  const body = bodyOf(err);
  if (status !== 400 || body?.code !== 'not_imported') return null;
  return typeof body.detail === 'string' && body.detail ? body.detail : 'Nothing was imported.';
};

/** Turn a failed vendor-import call into one sentence for an Alert. No em dashes. */
export const describeImportError = (err: unknown): string => {
  const status = (err as { response?: { status?: number } })?.response?.status ?? null;
  const body = bodyOf(err);

  if (status === 413) return 'That file is too large. A file can be up to 20 MB and a photos zip up to 200 MB.';
  if (status === 409) {
    return Array.isArray(body?.needs) && body.needs.length > 0
      ? 'A few answers are still needed before this can be imported.'
      : 'This import is already in progress or finished. Reload to see where it stands.';
  }

  const code = typeof body?.code === 'string' ? body.code : '';
  if (code && READER_ERRORS[code]) return READER_ERRORS[code];
  if (typeof body?.detail === 'string' && body.detail) return body.detail;
  return 'The request failed. Please try again.';
};
