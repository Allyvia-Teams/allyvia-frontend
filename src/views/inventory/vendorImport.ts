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
export type VendorOrderState = 'new' | 'unchanged' | 'changed' | 'locked';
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
}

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
}

export interface VendorCommitResult {
  suppliers_created: string[];
  items_created: number;
  items_updated: number;
  purchase_orders: Array<{ id: string; po_number: string; state: string; recorded_delivered?: boolean }>;
  photos_queued: number;
  warnings: string[];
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
  mode?: VendorImportMode;
  /** Bulk accept: the server links only the rows whose top suggestion is confident. */
  accept?: number[];
}

export interface VendorRowFlags {
  include?: boolean;
  apply_price_change?: boolean;
  /** Link to one of the store's items; null takes the link away. */
  item?: number | null;
  /** The whole list of rejected item ids for the row (replaced, not added to). */
  reject?: number[];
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
 * - `linked`: the owner linked it (accepted a suggestion or picked an item);
 * - `suggested`: matched nothing, has a suggestion waiting; still creates a new item if left;
 * - `new`: matched nothing and will create a new catalog item;
 * - `skipped`: left out (unticked, backordered, cancelled);
 * - `problem`: cannot import as it is.
 */
export type RowState = 'matched' | 'linked' | 'suggested' | 'new' | 'skipped' | 'problem';

type RowForState = Pick<VendorPlanRow, 'status' | 'include' | 'matched_by'> & Partial<Pick<VendorPlanRow, 'suggestions'>>;

export const rowState = (row: RowForState): RowState => {
  if (row.status === 'problem') return 'problem';
  if (row.status === 'skipped' || !row.include) return 'skipped';
  if (row.status === 'matched') return row.matched_by === 'owner' ? 'linked' : 'matched';
  return (row.suggestions ?? []).length > 0 ? 'suggested' : 'new';
};

export interface RowChip {
  label: 'New item' | 'Matched' | 'Linked' | 'Suggested' | 'Needs a look' | 'Skipped';
  color: 'success' | 'default' | 'warning' | 'info';
  /** Says what the state does, for a tooltip. */
  hint: string;
}

export const rowStatusChip = (row: RowForState): RowChip => {
  switch (rowState(row)) {
    case 'new':
      return { label: 'New item', color: 'success', hint: 'Creates a new item in your catalog.' };
    case 'suggested':
      return {
        label: 'Suggested',
        color: 'info',
        hint: 'Accept the suggestion to link your item. Left as it is, this creates a new item in your catalog.'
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
  skipped: number;
  problems: number;
}

export const countRows = (plan: Pick<VendorPlan, 'rows'>): RowCounts => {
  const counts: RowCounts = { matched: 0, suggested: 0, new: 0, skipped: 0, problems: 0 };
  (plan.rows ?? []).forEach((row) => {
    const state = rowState(row);
    if (state === 'matched' || state === 'linked') counts.matched += 1;
    else if (state === 'suggested') counts.suggested += 1;
    else if (state === 'new') counts.new += 1;
    else if (state === 'problem') counts.problems += 1;
    else counts.skipped += 1;
  });
  return counts;
};

/** "140 matched · 12 suggested · 9 new · 4 skipped" (problems only when there are some). */
export const describeRowCounts = (plan: Pick<VendorPlan, 'rows'>): string => {
  const counts = countRows(plan);
  const parts = [`${counts.matched} matched`, `${counts.suggested} suggested`, `${counts.new} new`, `${counts.skipped} skipped`];
  if (counts.problems > 0) parts.push(plural(counts.problems, 'needs a look', 'need a look'));
  return parts.join(' · ');
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/** Rows whose top suggestion is sure enough for the bulk accept, among the ones still ticked. */
export const confidentRows = (plan: Pick<VendorPlan, 'rows'>): number[] =>
  (plan.rows ?? []).filter((row) => rowState(row) === 'suggested' && (row.suggestions ?? [])[0]?.confident).map((row) => row.row_number);

/** "Accept 124 sure matches", or null when there is nothing to accept in bulk. */
export const acceptAllLabel = (plan: Pick<VendorPlan, 'rows'>): string | null => {
  const count = confidentRows(plan).length;
  return count > 0 ? `Accept ${plural(count, 'sure match', 'sure matches')}` : null;
};

/** The reject body for a row: everything it already turned down, plus this item. */
export const rejectFlags = (row: Pick<VendorPlanRow, 'rejected'>, itemId: string): VendorRowFlags => ({
  reject: Array.from(new Set([...(row.rejected ?? []), itemId])).map(Number)
});

/** "86% · same cost · vendor in name", with a hidden item said so. */
export const describeSuggestion = (suggestion: VendorSuggestion): string => {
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
  if (plan.mode !== 'delivered' || kept === 0) return null;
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
 * to import. Pressing Import would do nothing and say so late.
 */
const actionableOrders = (plan: VendorPlan): VendorPlanOrder[] =>
  (plan.orders ?? []).filter((order) => order.state === 'new' || order.state === 'changed');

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
    return 'Everything in this file is already in Allyvia. Nothing will change.';
  }
  return null;
};

/**
 * The confirm button says what will happen:
 * "Record delivered order: 140 linked, 21 new items" or "Place order: 140 linked, 21 new items".
 * Rows inside orders already in Allyvia are not counted: they will not be written.
 */
export const importButtonLabel = (plan: VendorPlan): string => {
  if (plan.kind === 'catalog') {
    return `Import ${plural((plan.rows ?? []).filter(importable).length, 'item', 'items')}`;
  }
  const orders = actionableOrders(plan);
  const written = new Set(orders.map((order) => `${order.vendor_key}\u0000${order.order_number}`));
  const rows = (plan.rows ?? []).filter((row) => importable(row) && written.has(`${row.vendor_key}\u0000${row.order_number}`));
  const linked = rows.filter((row) => row.status === 'matched').length;
  const created = plural(rows.filter((row) => row.status === 'new').length, 'new item', 'new items');
  const delivered = plan.mode === 'delivered';
  const what =
    orders.length === 1
      ? delivered
        ? 'Record delivered order'
        : 'Place order'
      : delivered
        ? `Record ${orders.length} delivered orders`
        : `Place ${orders.length} orders`;
  return `${what}: ${linked} linked, ${created}`;
};

// ---------------------------------------------------------------------------
// After the import
// ---------------------------------------------------------------------------

export const describeCommitResult = (result: VendorCommitResult): string => {
  const orders = result.purchase_orders.length;
  if (orders > 0 && result.purchase_orders.every((order) => order.recorded_delivered)) {
    return orders === 1
      ? '1 delivered order recorded. Nothing is on order and no stock changed.'
      : `${orders} delivered orders recorded. Nothing is on order and no stock changed.`;
  }
  if (orders === 1) return '1 order is on its way. It is under Incoming orders.';
  if (orders > 1) return `${orders} orders are on their way. They are under Incoming orders.`;
  const added = plural(result.items_created, 'item', 'items');
  return `${added} added and ${result.items_updated} updated. No stock changed.`;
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
  lines: Array<{ id: string; inventory_item_id: number; name: string; sku: string | null }>;
  received_now: Array<{ line_id: string; delta: number }>;
}): ReceivedLabelLine[] => {
  const arrived = new Map<string, number>();
  (result.received_now ?? []).forEach((move) => arrived.set(move.line_id, (arrived.get(move.line_id) ?? 0) + move.delta));
  return (result.lines ?? [])
    .filter((line) => (arrived.get(line.id) ?? 0) > 0)
    .map((line) => ({ itemId: line.inventory_item_id, name: line.name, sku: line.sku ?? '', quantity: arrived.get(line.id) as number }));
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
