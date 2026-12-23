// Order history H5: style groups, the outcome of an unmatched row, per-order mode, delivery dates and the confirm
// label, against the plan the backend ships after H1 to H4. Every name and number here is invented.

import { describe, expect, it } from 'vitest';

import {
  COLUMN_FIELD_OPTIONS,
  OUTCOME_OPTIONS,
  acceptAllLabel,
  acceptStylePatch,
  bookedAheadReason,
  canImport,
  confidentRows,
  countRows,
  describeColourAssumed,
  describeCommitResult,
  describeCostsKept,
  describeLineUp,
  describeNoChange,
  describeOrderDates,
  describeOrderState,
  describeRowCounts,
  describeStyleConflict,
  describeStyleRow,
  importButtonLabel,
  importCounts,
  nothingImportedMessage,
  outcomeChoices,
  outcomePatch,
  previewEntries,
  receivedLabelLines,
  rejectStylePatch,
  rowOptionLabel,
  rowState,
  rowStatusChip,
  sharedChoice,
  sharedMode,
  sharedModeDefault,
  unmatchedChoice,
  type VendorPlan,
  type VendorPlanOrder,
  type VendorPlanRow,
  type VendorStyleGroup,
  type VendorStyleRow,
  type VendorStyleSuggestion
} from './vendorImport';

const row = (over: Partial<VendorPlanRow> = {}): VendorPlanRow => ({
  row_number: 2,
  vendor_key: 'juniper',
  order_number: 'JLX4417',
  external_key: 'jl-1|sage / s',
  status: 'new',
  problem: null,
  matched_by: null,
  inventory_item_id: null,
  style_key: 'jl-1',
  style_code: 'JL-1',
  title: 'Linen Wrap Dress',
  option_name: 'Sage / S',
  size: 'S',
  color: 'Sage',
  sku: '',
  barcode: '',
  quantity: 2,
  cost: '21.00',
  retail_price: '48.00',
  price_change: { cost: null, retail_price: null },
  apply_price_change: false,
  include: true,
  fields: {},
  suggestions: [],
  mode: 'delivered',
  outcome: 'order_only',
  outcome_default: 'order_only',
  on_order_line: false,
  suggested_style: null,
  ...over
});

const order = (over: Partial<VendorPlanOrder> = {}): VendorPlanOrder => ({
  key: 'juniper|JLX4417',
  vendor_key: 'juniper',
  order_number: 'JLX4417',
  po_number: 'FAIRE-JLX4417',
  order_date: '2026-08-01',
  state: 'new',
  purchase_order_id: null,
  mode: 'delivered',
  mode_default: 'delivered',
  shipped_on: null,
  delivered_on: null,
  days_to_deliver: null,
  booked_ahead: false,
  booked_ahead_suggested: false,
  unlinked_lines: 0,
  links: 0,
  ...over
});

const plan = (over: Partial<VendorPlan> = {}): VendorPlan => ({
  kind: 'order',
  mode: 'delivered',
  mode_default: 'delivered',
  summary: { vendors: 1, orders: 1, items: 4, new_items: 0, matched_items: 0, units: 8, wholesale_total: '168.00', problems: 0 },
  needs: [],
  vendors: [{ key: 'juniper', name: 'Juniper Lane', supplier_id: null, action: 'create', suggested_supplier_id: null }],
  orders: [order()],
  rows: [row()],
  styles: [],
  ...over
});

const SIZES = ['S', 'M', 'L', 'XL'];

/** Four sizes of one vendor style, rows 2 to 5. */
const sizes = (over: (size: string, index: number) => Partial<VendorPlanRow> = () => ({})): VendorPlanRow[] =>
  SIZES.map((size, index) =>
    row({
      row_number: 2 + index,
      size,
      option_name: `Sage / ${size}`,
      external_key: `jl-1|sage / ${size.toLowerCase()}`,
      ...over(size, index)
    })
  );

const lined = (number: number, size: string, over: Partial<VendorStyleRow> = {}): VendorStyleRow => ({
  row_number: number,
  item_id: String(700 + number),
  name: `Linen Wrap Dress / Sage / ${size}`,
  sku: `LWD-${size}`,
  cost: '20.00',
  size: '',
  color: 'Sage',
  hidden: false,
  how: 'exact',
  conflict_row: null,
  ...over
});

const style = (over: Partial<VendorStyleSuggestion> = {}): VendorStyleSuggestion => ({
  product_id: '0b0e6a52-1111-4a6e-9f0e-000000000001',
  name: 'Linen Wrap Dress',
  style_code: '',
  cost: '20.00',
  score: 94,
  reasons: ['name', 'same cost'],
  hidden: false,
  confident: true,
  conflict_styles: [],
  lined_up: 4,
  options: 4,
  colour_assumed: false,
  bulk: true,
  rows: SIZES.map((size, index) => lined(2 + index, size)),
  ...over
});

const group = (over: Partial<VendorStyleGroup> = {}): VendorStyleGroup => ({
  style_key: 'jl-1',
  vendor_key: 'juniper',
  title: 'Linen Wrap Dress',
  style_code: 'JL-1',
  rows: [2, 3, 4, 5],
  answer: null,
  suggestions: [style()],
  ...over
});

describe('the outcome of an unmatched row comes from the API, not the file type', () => {
  it('labels a row "New item" only when its outcome says so', () => {
    expect(rowStatusChip(row({ outcome: 'new' })).label).toBe('New item');
    expect(rowStatusChip(row({ outcome: 'order_only' })).label).toBe('Order only');
    expect(rowStatusChip(row({ outcome: null })).label).toBe('Unmatched');
    expect(rowState(row({ outcome: 'order_only' }))).toBe('order_only');
  });

  it('a Faire spreadsheet at a POS store keeps the row on the order; an invoice PDF adds an item', () => {
    // The two differ only in what the server sent. Nothing here looks at the filename.
    const spreadsheet = row({ outcome: 'order_only', outcome_default: 'order_only' });
    const invoice = row({ outcome: 'new', outcome_default: 'new' });
    expect(rowStatusChip(spreadsheet).hint).toBe(
      "Kept on the order only: the order's history and cost are recorded, and nothing is added to your catalog."
    );
    expect(rowStatusChip(invoice).hint).toBe('Creates a new item in your catalog.');
  });

  it('still reads a backend from before outcomes existed as creating items (no key at all)', () => {
    const { outcome: _outcome, ...older } = row();
    expect(rowState(older as VendorPlanRow)).toBe('new');
  });

  it('says what a suggested row becomes if nobody accepts the suggestion', () => {
    const waiting = [
      { item_id: '1', name: 'x', sku: '', cost: null, score: 80, reasons: [], hidden: false, confident: false, conflict_rows: [] }
    ];
    expect(rowStatusChip(row({ suggestions: waiting, outcome: 'order_only' })).hint).toContain('kept on the order only');
    expect(rowStatusChip(row({ suggestions: waiting, outcome: 'new' })).hint).toContain('creates a new item');
  });

  it('a row already on a recorded order with no item is neither new nor order only', () => {
    const recorded = row({ on_order_line: true });
    expect(rowState(recorded)).toBe('recorded');
    expect(rowStatusChip(recorded).label).toBe('On the order');
    expect(outcomeChoices(recorded)).toEqual([]);
  });

  it('offers the three-way choice on a delivered order and never "order only" on an order still coming', () => {
    expect(outcomeChoices(row({ mode: 'delivered' }))).toEqual(['order_only', 'new', 'skip']);
    expect(outcomeChoices(row({ mode: 'on_order', outcome: 'new', outcome_default: 'new' }))).toEqual(['new', 'skip']);
    expect(outcomeChoices(row({ mode: null, outcome: 'new' }))).toEqual(['new', 'skip']);
    expect(outcomeChoices(row({ status: 'matched' }))).toEqual([]);
  });

  it('reads the choice in force, and its defaults in each mode', () => {
    expect(unmatchedChoice(row())).toBe('order_only');
    expect(unmatchedChoice(row({ outcome: 'new' }))).toBe('new');
    expect(unmatchedChoice(row({ include: false }))).toBe('skip');
    expect(unmatchedChoice(row({ mode: 'on_order', outcome: 'new' }))).toBe('new');
    expect(sharedChoice(sizes())).toBe('order_only');
    expect(sharedChoice(sizes((size) => (size === 'XL' ? { outcome: 'new' } : {})))).toBeNull();
  });

  it('sends one answer for every row of a style in a single PATCH', () => {
    expect(outcomePatch(sizes(), 'new')).toEqual({
      2: { include: true, outcome: 'new' },
      3: { include: true, outcome: 'new' },
      4: { include: true, outcome: 'new' },
      5: { include: true, outcome: 'new' }
    });
    expect(outcomePatch([row()], 'skip')).toEqual({ 2: { include: false } });
    expect(outcomePatch([row({ include: false })], 'order_only')).toEqual({ 2: { include: true, outcome: 'order_only' } });
  });

  it('says what each choice does, and that a new item has no stock', () => {
    const help = Object.fromEntries(OUTCOME_OPTIONS.map((option) => [option.value, option.help]));
    expect(help.order_only).toBe(
      "Kept on the order only: the order's history and cost are recorded, and nothing is added to your catalog."
    );
    expect(help.new).toContain('with no stock');
  });

  it('counts rows kept on the order apart from new ones in the header', () => {
    const rows = [...sizes(), row({ row_number: 9, outcome: 'new' }), row({ row_number: 10, status: 'matched', matched_by: 'barcode' })];
    expect(countRows({ rows })).toMatchObject({ matched: 1, orderOnly: 4, new: 1 });
    expect(describeRowCounts({ rows })).toBe('1 matched · 0 suggested · 4 kept on the order only · 1 new · 0 skipped');
  });
});

describe('style blocks', () => {
  it('folds the sizes of a style into one block at its first row and leaves other rows alone', () => {
    const single = row({ row_number: 6, style_key: 'mug', title: 'Stoneware Mug' });
    const entries = previewEntries(plan({ rows: [...sizes(), single], styles: [group()] }));
    expect(entries.map((entry) => entry.kind)).toEqual(['style', 'row']);
    const block = entries[0].kind === 'style' ? entries[0].block : null;
    expect(block?.rows.map((member) => member.row_number)).toEqual([2, 3, 4, 5]);
    expect(block?.units).toBe(8);
    expect(block?.cost).toBe('21.00');
    expect(block?.top?.name).toBe('Linen Wrap Dress');
  });

  it('a row matched by barcode or an earlier link stays an ordinary row', () => {
    const rows = sizes((size) => (size === 'S' ? { status: 'matched', matched_by: 'barcode' } : {}));
    const entries = previewEntries(plan({ rows, styles: [group()] }));
    expect(entries.map((entry) => entry.kind)).toEqual(['row', 'style']);
    expect(entries[1].kind === 'style' && entries[1].block.rows.map((member) => member.row_number)).toEqual([3, 4, 5]);
  });

  it('a group with one row left and no answer looks exactly as a single row does', () => {
    const rows = sizes((size) => (size === 'XL' ? {} : { status: 'matched', matched_by: 'vendor_ref' }));
    expect(previewEntries(plan({ rows, styles: [group()] })).map((entry) => entry.kind)).toEqual(['row', 'row', 'row', 'row']);
  });

  it('keeps an accepted style as a block so it can be undone', () => {
    const rows = sizes(() => ({ status: 'matched', matched_by: 'owner' }));
    const answered = group({
      answer: { product_id: style().product_id, name: 'Linen Wrap Dress', lined_up: 4, options: 4, rows: style().rows }
    });
    const entries = previewEntries(plan({ rows, styles: [answered] }));
    expect(entries.map((entry) => entry.kind)).toEqual(['style']);
  });

  it('a plan with no style groups (an older backend, or an invoice) is all ordinary rows', () => {
    const { styles: _styles, ...older } = plan({ rows: sizes() });
    expect(previewEntries(older).map((entry) => entry.kind)).toEqual(['row', 'row', 'row', 'row']);
  });

  it("names a linked size by the file's option, not the item's own (empty) size", () => {
    // After linking, size and color are the store item's fields: a Lightspeed item has no size of its own.
    const linked = row({ status: 'matched', matched_by: 'owner', size: '', color: 'Sage', option_name: 'SAGE / M' });
    expect(rowOptionLabel(linked)).toBe('SAGE / M');
    expect(rowOptionLabel(row())).toBe('Sage / S');
    expect(rowOptionLabel(row({ size: '', color: '', option_name: '' }))).toBe('row 2');
  });

  it('says how many sizes line up', () => {
    expect(describeLineUp(style(), sizes())).toBe('4 of 4 sizes line up');
  });

  it('names the size the style has no variant for', () => {
    const missing = style({
      lined_up: 3,
      rows: SIZES.map((size, index) =>
        size === 'XL' ? lined(5, size, { item_id: null, name: null, sku: null, how: 'no_variant' }) : lined(2 + index, size)
      )
    });
    expect(describeLineUp(missing, sizes())).toBe('3 of 4 sizes line up. Sage / XL has no variant.');
    expect(describeStyleRow(missing.rows[3])).toBe('no variant for this size');
  });

  it('names a size whose variant another row already holds', () => {
    const taken = style({
      lined_up: 3,
      rows: [lined(2, 'S'), lined(3, 'M', { item_id: null, how: 'taken', conflict_row: 12 }), lined(4, 'L'), lined(5, 'XL')]
    });
    expect(describeLineUp(taken, sizes())).toBe('3 of 4 sizes line up. Sage / M is already on another row.');
    expect(describeStyleRow(taken.rows[1])).toBe('already on row 12');
  });

  it('shortens a long list of missing sizes', () => {
    const none = style({
      lined_up: 0,
      options: 5,
      rows: [2, 3, 4, 5, 6].map((number) => lined(number, 'S', { item_id: null, how: 'no_variant' }))
    });
    const five = [2, 3, 4, 5, 6].map((number) => row({ row_number: number, color: '', size: `${number}X` }));
    expect(describeLineUp(none, five)).toBe('0 of 5 sizes line up. 2X, 3X, 4X and 2 more have no variant.');
  });

  it('says an assumed colour, a hidden variant and a style two groups share', () => {
    expect(describeColourAssumed(style())).toBeNull();
    expect(describeColourAssumed(style({ colour_assumed: true }))).toContain('Colour assumed');
    expect(describeStyleRow(lined(2, 'S', { how: 'colour_assumed' }))).toBe('Linen Wrap Dress / Sage / S (colour assumed)');
    expect(describeStyleRow(lined(2, 'S', { hidden: true }))).toBe('Linen Wrap Dress / Sage / S (hidden)');
    expect(describeStyleConflict(style())).toBeNull();
    expect(describeStyleConflict(style({ conflict_styles: ['jl-2'] }))).toContain('another style in this file');
  });

  it('accept style sends one style answer, on the first row of the group', () => {
    expect(acceptStylePatch(group(), style().product_id)).toEqual({ 2: { style: style().product_id } });
    expect(acceptStylePatch(group(), null)).toEqual({ 2: { style: null } });
  });

  it('turning a style down sends the whole list, earlier ones included', () => {
    expect(rejectStylePatch(group(), ['a'], 'b')).toEqual({ 2: { reject_style: ['a', 'b'] } });
    expect(rejectStylePatch(group(), ['a'], 'a')).toEqual({ 2: { reject_style: ['a'] } });
  });

  it('bulk accept counts a style once and single rows one by one', () => {
    const sure = {
      item_id: '1',
      name: 'x',
      sku: '',
      cost: null,
      score: 90,
      reasons: [],
      hidden: false,
      confident: true,
      conflict_rows: []
    };
    const rows = [...sizes(() => ({ suggestions: [sure] })), row({ row_number: 9, style_key: 'mug', suggestions: [sure] })];
    const withStyle = plan({ rows, styles: [group()] });
    expect(confidentRows(withStyle)).toEqual([2, 3, 4, 5, 9]);
    expect(acceptAllLabel(withStyle)).toBe('Accept 1 sure style and 1 sure match');
    expect(acceptAllLabel(plan({ rows: rows.slice(0, 4), styles: [group()] }))).toBe('Accept 1 sure style');
    expect(acceptAllLabel(plan({ rows: [rows[4]] }))).toBe('Accept 1 sure match');
    expect(acceptAllLabel(plan({ rows: sizes(), styles: [group({ suggestions: [style({ bulk: false })] })] }))).toBeNull();
  });
});

describe('mode per order', () => {
  const mixed = plan({
    mode: 'on_order',
    mode_default: 'on_order',
    orders: [
      order(),
      order({ key: 'juniper|JLX4418', order_number: 'JLX4418', po_number: 'FAIRE-JLX4418', mode: 'on_order', mode_default: 'on_order' })
    ]
  });

  it('the top control shows a mode only when every order shares it', () => {
    expect(sharedMode(plan())).toBe('delivered');
    // The file-level mode reads on_order for a mixed file. It must not be shown as the answer.
    expect(mixed.mode).toBe('on_order');
    expect(sharedMode(mixed)).toBeNull();
    expect(sharedModeDefault(mixed)).toBeNull();
    expect(sharedModeDefault(plan())).toBe('delivered');
  });

  it('falls back to the file mode on a backend with no per-order mode', () => {
    const { mode: _mode, mode_default: _default, key: _key, ...older } = order();
    expect(sharedMode(plan({ mode: 'on_order', orders: [older] }))).toBe('on_order');
  });

  it('each order says what happens to it in its own mode', () => {
    expect(describeOrderState(mixed.orders[0], mixed)).toBe('New, recorded as delivered');
    expect(describeOrderState(mixed.orders[1], mixed)).toBe('New order');
    expect(describeOrderState(order({ state: 'changed' }), mixed)).toBe('Will close the open order as delivered');
    expect(describeOrderState(order({ state: 'unchanged' }), mixed)).toBe('Already imported');
    expect(describeOrderState(order({ state: 'unchanged', unlinked_lines: 3 }), mixed)).toBe(
      'Already imported. 3 lines are on the order with no item'
    );
    expect(describeOrderState(order({ state: 'link', unlinked_lines: 5, links: 2 }), mixed)).toBe(
      'Already recorded. 2 lines will be linked to your items, 3 left on the order only'
    );
  });

  it('keeps saying costs are kept when only some orders are delivered', () => {
    const kept = { ...mixed, summary: { ...mixed.summary, costs_kept: 2, delivered_orders: 1, on_order_orders: 1 } };
    expect(describeCostsKept(kept)).toBe('2 items keep their own cost. The invoice price is kept on the order line.');
  });
});

describe('delivery dates and booked ahead', () => {
  it('gives the reason from the days to deliver', () => {
    const late = order({ delivered_on: '2026-10-12', days_to_deliver: 72, booked_ahead: true, booked_ahead_suggested: true });
    expect(bookedAheadReason(late)).toBe(
      '72 days from order to delivery, so this looks like an order booked ahead. It is kept as history and left out of the delivery time.'
    );
  });

  it('gives the days to deliver when the file has a ship date too (the server no longer judges the ship wait)', () => {
    const shippedLate = order({ shipped_on: '2026-08-21', delivered_on: '2026-08-25', days_to_deliver: 24, booked_ahead_suggested: true });
    expect(bookedAheadReason(shippedLate)).toBe(
      '24 days from order to delivery, so this looks like an order booked ahead. It is kept as history and left out of the delivery time.'
    );
  });

  it('gives no reason when the app did not propose the tick', () => {
    expect(bookedAheadReason(order({ booked_ahead: true, days_to_deliver: 72 }))).toBeNull();
  });

  it('counts dated and booked-ahead orders from the orders, since the summary has no such keys', () => {
    const orders = [
      order({ delivered_on: '2026-08-14', days_to_deliver: 13 }),
      order({ key: 'b', delivered_on: '2026-10-12', days_to_deliver: 72, booked_ahead: true, booked_ahead_suggested: true }),
      order({ key: 'c' })
    ];
    expect(describeOrderDates({ orders })).toBe('3 orders · 2 with a delivered date · 1 booked ahead');
    expect(describeOrderDates({ orders: [order()] })).toBeNull();
  });

  it('offers Ship date and Delivered date in the column mapping', () => {
    const labels = Object.fromEntries(COLUMN_FIELD_OPTIONS.map((option) => [option.value, option.label]));
    expect(labels.ship_date).toBe('Ship date');
    expect(labels.delivered_date).toBe('Delivered date');
  });
});

describe('the confirm label', () => {
  /** 26 delivered orders: 68 rows linked, 97 kept on the order only. */
  const history = (): VendorPlan => {
    const orders = Array.from({ length: 26 }, (_, index) =>
      order({ key: `juniper|${index}`, order_number: String(index), po_number: `FAIRE-${index}` })
    );
    const rows = Array.from({ length: 165 }, (_, index) =>
      row({
        row_number: 2 + index,
        order_number: String(index % 26),
        ...(index < 68 ? { status: 'matched' as const, matched_by: 'owner' as const, outcome: null } : {})
      })
    );
    return plan({
      orders,
      rows,
      summary: {
        ...plan().summary,
        orders: 26,
        items: 165,
        matched_items: 68,
        new_items: 0,
        order_only_items: 97,
        delivered_orders: 26,
        on_order_orders: 0,
        links: 0,
        unlinked_lines: 0
      }
    });
  };

  it('says linked, order-only and new for a history file, with a zero for new items', () => {
    expect(importButtonLabel(history())).toBe('Record 26 delivered orders: 68 lines linked, 97 kept on the order only, 0 new items');
  });

  it('agrees with the plan summary on a file none of whose orders is in Allyvia yet', () => {
    const fresh = history();
    const counts = importCounts(fresh);
    expect(counts.deliveredOrders).toBe(fresh.summary.delivered_orders);
    expect(counts.onOrderOrders).toBe(fresh.summary.on_order_orders);
    expect(counts.linked).toBe(fresh.summary.matched_items);
    expect(counts.orderOnly).toBe(fresh.summary.order_only_items);
    expect(counts.newItems).toBe(fresh.summary.new_items);
    expect(counts.links).toBe(fresh.summary.links);
  });

  it('counts a new item exactly, never as zero', () => {
    const one = history();
    one.rows[100] = { ...one.rows[100], outcome: 'new' };
    expect(importButtonLabel(one)).toBe('Record 26 delivered orders: 68 lines linked, 96 kept on the order only, 1 new item');
  });

  it('leaves a skipped row out of every count', () => {
    const skipped = history();
    skipped.rows[100] = { ...skipped.rows[100], include: false };
    expect(importButtonLabel(skipped)).toBe('Record 26 delivered orders: 68 lines linked, 96 kept on the order only, 0 new items');
  });

  it('names both kinds of order in a mixed file', () => {
    const mixed = plan({
      mode: 'on_order',
      orders: [order(), order({ key: 'k2', order_number: 'B', mode: 'on_order', mode_default: 'on_order' })],
      rows: [row(), row({ row_number: 3, order_number: 'B', mode: 'on_order', outcome: 'new', outcome_default: 'new' })]
    });
    expect(importButtonLabel(mixed)).toBe('Record delivered order and place order: 0 lines linked, 1 kept on the order only, 1 new item');
  });

  it('an order still coming says nothing about order-only lines', () => {
    const coming = plan({
      mode: 'on_order',
      orders: [order({ mode: 'on_order' })],
      rows: [row({ mode: 'on_order', outcome: 'new' }), row({ row_number: 3, status: 'matched', matched_by: 'barcode' })]
    });
    expect(importButtonLabel(coming)).toBe('Place order: 1 line linked, 1 new item');
  });

  it('a second drop that only links says so, and can be confirmed', () => {
    const again = plan({
      orders: [order({ state: 'link', unlinked_lines: 4, links: 2 }), order({ key: 'k2', order_number: 'B', state: 'unchanged' })],
      rows: [row({ status: 'matched', matched_by: 'owner' }), row({ row_number: 3, on_order_line: true })]
    });
    expect(canImport(again)).toBe(true);
    expect(importButtonLabel(again)).toBe('Link 2 lines on 1 order already recorded');
    expect(describeNoChange(again)).toBeNull();
  });

  it('does not claim orders that are already imported', () => {
    const partly = plan({
      orders: [order(), order({ key: 'k2', order_number: 'B', state: 'unchanged' })],
      rows: [row(), row({ row_number: 3, order_number: 'B', on_order_line: true })],
      summary: { ...plan().summary, delivered_orders: 2 }
    });
    expect(importButtonLabel(partly)).toBe('Record delivered order: 0 lines linked, 1 kept on the order only, 0 new items');
  });

  it('a second drop with nothing to link cannot be confirmed and says what is still unlinked', () => {
    const nothing = plan({
      orders: [order({ state: 'unchanged', unlinked_lines: 3 })],
      rows: [row({ on_order_line: true })],
      summary: { ...plan().summary, unlinked_lines: 3 }
    });
    expect(canImport(nothing)).toBe(false);
    expect(describeNoChange(nothing)).toBe(
      'Everything in this file is already in Allyvia. 3 lines are on an order with no item: accept a suggestion to link one, or close this.'
    );
  });
});

describe('after the import', () => {
  const base = { suppliers_created: [], items_created: 0, items_updated: 0, photos_queued: 0, warnings: [] };

  it('shows the lines kept on the order only', () => {
    const result = {
      ...base,
      purchase_orders: Array.from({ length: 26 }, (_, index) => ({
        id: String(index),
        po_number: `FAIRE-${index}`,
        state: 'created',
        recorded_delivered: true
      })),
      order_only_lines: 97,
      lines_linked: 0
    };
    expect(describeCommitResult(result)).toBe(
      '26 delivered orders recorded. Nothing is on order and no stock changed. 97 lines were kept on the order only, with nothing added to your catalog.'
    );
  });

  it('shows the lines linked on a second drop', () => {
    const result = {
      ...base,
      purchase_orders: [{ id: '1', po_number: 'FAIRE-1', state: 'linked', recorded_delivered: true }],
      order_only_lines: 0,
      lines_linked: 2
    };
    expect(describeCommitResult(result)).toBe(
      '2 lines on 1 order already recorded were linked to your items. No quantity, cost or stock changed.'
    );
  });

  it('tells delivered orders from the ones still coming', () => {
    const result = {
      ...base,
      purchase_orders: [
        { id: '1', po_number: 'A', state: 'created', recorded_delivered: true },
        { id: '2', po_number: 'B', state: 'created' }
      ],
      order_only_lines: 1
    };
    expect(describeCommitResult(result)).toBe(
      '1 delivered order recorded with no stock change, and 1 order is on its way under Incoming orders. 1 line was kept on the order only, with nothing added to your catalog.'
    );
  });

  it('reads "Nothing was imported" as a plain message, not an error', () => {
    const refused = {
      response: { status: 400, data: { code: 'not_imported', detail: 'Nothing was imported. Nothing in it could be written.' } }
    };
    expect(nothingImportedMessage(refused)).toBe('Nothing was imported. Nothing in it could be written.');
    expect(nothingImportedMessage({ response: { status: 400, data: { code: 'empty', detail: 'x' } } })).toBeNull();
    expect(nothingImportedMessage({ response: { status: 409, data: { code: 'not_imported' } } })).toBeNull();
  });

  it('offers no label for a received line that has no item', () => {
    const result = {
      lines: [
        { id: 'a', inventory_item_id: 7, name: 'Mug', sku: 'M-1' },
        { id: 'b', inventory_item_id: null, name: 'Vendor thing', sku: null }
      ],
      received_now: [
        { line_id: 'a', delta: 2 },
        { line_id: 'b', delta: 1 }
      ]
    };
    expect(receivedLabelLines(result)).toEqual([{ itemId: 7, name: 'Mug', sku: 'M-1', quantity: 2 }]);
  });
});

describe('no em dashes in anything the owner reads', () => {
  it('holds for every sentence these functions can produce here', () => {
    const texts = [
      ...OUTCOME_OPTIONS.flatMap((option) => [option.label, option.help]),
      rowStatusChip(row()).hint,
      rowStatusChip(row({ on_order_line: true })).hint,
      describeLineUp(style(), sizes()),
      describeColourAssumed(style({ colour_assumed: true })) ?? '',
      describeStyleConflict(style({ conflict_styles: ['x'] })) ?? '',
      bookedAheadReason(order({ booked_ahead_suggested: true, days_to_deliver: 72 })) ?? '',
      describeOrderState(order({ state: 'link', unlinked_lines: 2, links: 1 }), plan()),
      importButtonLabel(plan())
    ];
    texts.forEach((text) => expect(text).not.toMatch(/[\u2014\u2013]/));
  });
});
