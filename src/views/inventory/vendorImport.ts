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

export interface VendorPlanRow {
  row_number: number;
  vendor_key: string;
  order_number: string;
  external_key: string;
  status: VendorRowStatus;
  problem: string | null;
  matched_by: 'barcode' | 'vendor_ref' | 'sku' | null;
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
}

export interface VendorPlan {
  kind: VendorImportKind;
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
  purchase_orders: Array<{ id: string; po_number: string; state: string }>;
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
  rows?: Record<number, { include?: boolean; apply_price_change?: boolean }>;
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

export interface RowChip {
  label: 'New' | 'Matched' | 'Needs a look' | 'Skipped';
  color: 'success' | 'default' | 'warning';
}

export const rowStatusChip = (row: Pick<VendorPlanRow, 'status'>): RowChip => {
  switch (row.status) {
    case 'new':
      return { label: 'New', color: 'success' };
    case 'matched':
      return { label: 'Matched', color: 'default' };
    case 'problem':
      return { label: 'Needs a look', color: 'warning' };
    default:
      return { label: 'Skipped', color: 'default' };
  }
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

export const importButtonLabel = (plan: VendorPlan): string => {
  if (plan.kind === 'catalog') {
    return `Import ${plural((plan.rows ?? []).filter(importable).length, 'item', 'items')}`;
  }
  return `Import ${plural(actionableOrders(plan).length, 'order', 'orders')}`;
};

// ---------------------------------------------------------------------------
// After the import
// ---------------------------------------------------------------------------

export const describeCommitResult = (result: VendorCommitResult): string => {
  const orders = result.purchase_orders.length;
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
