import { describe, expect, it } from 'vitest';

import {
  COLUMN_FIELD_OPTIONS,
  MODE_OPTIONS,
  VendorImport,
  VendorPlan,
  VendorPlanRow,
  VendorSuggestion,
  acceptAllLabel,
  buildQuestions,
  canImport,
  confidentRows,
  countRows,
  describeCommitResult,
  describeConflict,
  describeCostsKept,
  describeFreight,
  describeRowCounts,
  describeSuggestion,
  describeImportError,
  describeNoChange,
  describePlanSummary,
  importButtonLabel,
  incomingOrdersQuery,
  pickDroppedFiles,
  receivedLabelLines,
  receiveAllPayload,
  rejectFlags,
  rowState,
  rowStatusChip
} from './vendorImport';

const suggestion = (over: Partial<VendorSuggestion> = {}): VendorSuggestion => ({
  item_id: '501',
  name: 'Monarch Butterfly Chala / Key Fob',
  sku: '646492057384',
  cost: '9.00',
  score: 92,
  reasons: ['name', 'vendor in name', 'same cost'],
  hidden: false,
  confident: true,
  conflict_rows: [],
  ...over
});

const row = (over: Partial<VendorPlanRow> = {}): VendorPlanRow => ({
  row_number: 2,
  vendor_key: 'honey',
  order_number: 'F-88213',
  external_key: 'hx-1',
  status: 'new',
  problem: null,
  matched_by: null,
  inventory_item_id: null,
  style_key: 'mug',
  title: 'Mug',
  option_name: 'Sage',
  size: '',
  color: 'Sage',
  sku: 'HX-1',
  barcode: '',
  quantity: 4,
  cost: '4.00',
  retail_price: '8.00',
  price_change: { cost: null, retail_price: null },
  apply_price_change: false,
  include: true,
  fields: {},
  ...over
});

const plan = (over: Partial<VendorPlan> = {}): VendorPlan => ({
  kind: 'order',
  summary: { vendors: 3, orders: 3, items: 42, new_items: 20, matched_items: 22, units: 310, wholesale_total: '2914.00', problems: 0 },
  needs: [],
  vendors: [{ key: 'honey', name: 'Honey & Oak', supplier_id: null, action: 'create', suggested_supplier_id: null }],
  orders: [
    { vendor_key: 'honey', order_number: 'F-88213', po_number: 'FAIRE-F-88213', order_date: null, state: 'new', purchase_order_id: null },
    { vendor_key: 'honey', order_number: 'F-88214', po_number: 'FAIRE-F-88214', order_date: null, state: 'new', purchase_order_id: null },
    { vendor_key: 'lark', order_number: 'F-88215', po_number: 'FAIRE-F-88215', order_date: null, state: 'new', purchase_order_id: null }
  ],
  rows: [row()],
  ...over
});

const vi = (over: Partial<VendorImport> = {}): VendorImport => ({
  id: 'imp-1',
  filename: 'faire.csv',
  kind: 'order',
  status: 'planned',
  understanding: { columns: {}, kind: 'order', preset: 'faire', questions: [], ai_used: false, degraded: false, warnings: [] },
  plan: plan(),
  result: null,
  ...over
});

describe('describePlanSummary', () => {
  it('reads an order file the way the preview screen does', () => {
    expect(describePlanSummary(plan())).toBe('Order from 3 vendors · 42 items · 310 units · $2,914.00 wholesale');
  });

  it('uses singular forms', () => {
    const one = plan({
      summary: { vendors: 1, orders: 1, items: 1, new_items: 1, matched_items: 0, units: 1, wholesale_total: '4.00', problems: 0 }
    });
    expect(describePlanSummary(one)).toBe('Order from 1 vendor · 1 item · 1 unit · $4.00 wholesale');
  });

  it('says nothing about units or money for a catalog file', () => {
    const catalog = plan({
      kind: 'catalog',
      summary: { vendors: 3, orders: 0, items: 42, new_items: 42, matched_items: 0, units: 0, wholesale_total: '0.00', problems: 0 }
    });
    const text = describePlanSummary(catalog);
    expect(text).toBe('Catalog from 3 vendors · 42 items');
    expect(text).not.toMatch(/unit|\$/);
  });
});

describe('rowStatusChip', () => {
  it('maps the four row statuses, and says a new row creates a catalog item', () => {
    expect(rowStatusChip(row({ status: 'new' }))).toMatchObject({ label: 'New item', color: 'success' });
    expect(rowStatusChip(row({ status: 'new' })).hint).toBe('Creates a new item in your catalog.');
    expect(rowStatusChip(row({ status: 'matched', matched_by: 'sku' }))).toMatchObject({ label: 'Matched', color: 'default' });
    expect(rowStatusChip(row({ status: 'problem' }))).toMatchObject({ label: 'Needs a look', color: 'warning' });
    expect(rowStatusChip(row({ status: 'skipped' }))).toMatchObject({ label: 'Skipped', color: 'default' });
  });

  it('tells a suggested row, a linked row and a row the owner skipped apart', () => {
    expect(rowStatusChip(row({ suggestions: [suggestion()] }))).toMatchObject({ label: 'Suggested', color: 'info' });
    expect(rowStatusChip(row({ suggestions: [suggestion()] })).hint).toContain('creates a new item');
    expect(rowStatusChip(row({ status: 'matched', matched_by: 'owner' })).label).toBe('Linked');
    expect(rowStatusChip(row({ include: false, suggestions: [suggestion()] })).label).toBe('Skipped');
  });
});

describe('buildQuestions', () => {
  it('is empty when the plan needs nothing', () => {
    expect(buildQuestions(vi())).toEqual([]);
  });

  it('turns a column need into a question carrying the guess and the samples', () => {
    const withColumn = vi({
      understanding: {
        columns: {},
        kind: 'order',
        preset: null,
        questions: [{ header: 'Whsl', guess: 'cost', samples: ['4.00', '6.50'], needed_for: 'cost' }],
        ai_used: true,
        degraded: false,
        warnings: []
      },
      plan: plan({ needs: [{ code: 'column', header: 'Whsl' }] })
    });
    expect(buildQuestions(withColumn)).toEqual([
      { kind: 'column', header: 'Whsl', guess: 'cost', samples: ['4.00', '6.50'], neededFor: 'cost' }
    ]);
  });

  it('still asks about a column when the model was unavailable and offered no guess', () => {
    const noGuess = vi({
      understanding: { columns: {}, kind: 'order', preset: null, questions: [], ai_used: false, degraded: true, warnings: [] },
      plan: plan({ needs: [{ code: 'column', header: 'Whsl' }] })
    });
    expect(buildQuestions(noGuess)).toEqual([{ kind: 'column', header: 'Whsl', guess: null, samples: [], neededFor: '' }]);
  });

  it('asks whether a similar vendor name is the same vendor', () => {
    const similar = vi({
      plan: plan({
        needs: [{ code: 'vendor', vendor_key: 'honey' }],
        vendors: [{ key: 'honey', name: 'Honey and Oak LLC', supplier_id: null, action: 'confirm_match', suggested_supplier_id: 's-1' }]
      })
    });
    expect(buildQuestions(similar, { 's-1': 'Honey & Oak' })).toEqual([
      { kind: 'vendor', vendorKey: 'honey', name: 'Honey and Oak LLC', suggestedSupplierId: 's-1', suggestedName: 'Honey & Oak' }
    ]);
  });

  it('asks for a vendor and a destination when the plan needs them', () => {
    const needy = vi({ plan: plan({ needs: [{ code: 'supplier' }, { code: 'destination' }] }) });
    expect(buildQuestions(needy).map((q) => q.kind)).toEqual(['supplier', 'destination']);
  });
});

describe('canImport', () => {
  it('is true when nothing is needed and a row will import', () => {
    expect(canImport(plan())).toBe(true);
  });

  it('is false while anything is still needed', () => {
    expect(canImport(plan({ needs: [{ code: 'destination' }] }))).toBe(false);
  });

  it('is false when every row is a problem or skipped', () => {
    expect(canImport(plan({ rows: [row({ status: 'problem' }), row({ row_number: 3, status: 'skipped' })] }))).toBe(false);
  });

  it('is false when the owner unticks every row', () => {
    expect(canImport(plan({ rows: [row({ include: false })] }))).toBe(false);
  });

  it('is false when every order in the file is already in', () => {
    const done = plan({
      orders: [
        {
          vendor_key: 'honey',
          order_number: 'F-1',
          po_number: 'FAIRE-F-1',
          order_date: null,
          state: 'unchanged',
          purchase_order_id: 'po-1'
        }
      ]
    });
    expect(canImport(done)).toBe(false);
    expect(describeNoChange(done)).toBe('Everything in this file is already in Allyvia. Nothing will change.');
  });

  it('says nothing about a plan that can be imported', () => {
    expect(describeNoChange(plan())).toBeNull();
  });
});

describe('importButtonLabel', () => {
  it('counts orders, linked rows and new items for an order file', () => {
    expect(importButtonLabel(plan())).toBe('Place 3 orders: 0 lines linked, 1 new item');
  });

  it('uses the singular for one order', () => {
    expect(importButtonLabel(plan({ orders: [plan().orders[0]] }))).toBe('Place order: 0 lines linked, 1 new item');
  });

  it('counts items for a catalog file', () => {
    const rows = Array.from({ length: 42 }, (_, i) => row({ row_number: i + 2 }));
    expect(importButtonLabel(plan({ kind: 'catalog', orders: [], rows }))).toBe('Import 42 items');
  });

  it('does not count a row the owner unticked', () => {
    const rows = [row(), row({ row_number: 3, include: false }), row({ row_number: 4, status: 'problem' })];
    expect(importButtonLabel(plan({ kind: 'catalog', orders: [], rows }))).toBe('Import 1 item');
  });
});

describe('receiveAllPayload', () => {
  const po = {
    lines: [
      { id: 'l1', qty_ordered: 10, qty_received: 0 },
      { id: 'l2', qty_ordered: 6, qty_received: 2 },
      { id: 'l3', qty_ordered: 4, qty_received: 4 }
    ]
  };

  it('receives every line at its outstanding quantity', () => {
    expect(receiveAllPayload(po).lines.slice(0, 2)).toEqual([
      { line_id: 'l1', qty: 10 },
      { line_id: 'l2', qty: 4 }
    ]);
  });

  it('leaves out a line that has fully arrived', () => {
    expect(receiveAllPayload(po).lines.map((l) => l.line_id)).toEqual(['l1', 'l2']);
  });
});

describe('describeImportError', () => {
  const failure = (status: number, data: unknown) => ({ response: { status, data } });

  it('explains each reader error in plain words', () => {
    expect(describeImportError(failure(400, { code: 'xls', detail: 'x' }))).toMatch(/\.xlsx/);
    expect(describeImportError(failure(400, { code: 'not_a_sheet', detail: 'x' }))).toMatch(/spreadsheet|table/i);
    expect(describeImportError(failure(400, { code: 'no_header', detail: 'x' }))).toMatch(/header/i);
    expect(describeImportError(failure(400, { code: 'empty', detail: 'x' }))).toMatch(/no rows|empty/i);
    expect(describeImportError(failure(400, { code: 'too_large', detail: 'x' }))).toMatch(/too large|too big/i);
    expect(describeImportError(failure(400, { code: 'too_many_rows', detail: 'x' }))).toMatch(/5,000/);
  });

  it('explains a 413', () => {
    expect(describeImportError(failure(413, {}))).toMatch(/20 MB/);
  });

  it('explains a 409 that lists what is still needed', () => {
    expect(describeImportError(failure(409, { needs: [{ code: 'destination' }] }))).toMatch(/answers/i);
  });

  it('explains a 409 that is a busy or finished import', () => {
    expect(describeImportError(failure(409, { detail: 'busy' }))).toMatch(/already/i);
  });

  it('falls back to the reader sentence for a code it does not know', () => {
    expect(describeImportError(failure(400, { code: 'weird', detail: 'The file is odd.' }))).toBe('The file is odd.');
  });

  it('falls back to a generic sentence when there is no response at all', () => {
    expect(describeImportError(new Error('boom'))).toMatch(/try again/i);
  });

  it('never uses an em dash', () => {
    ['xls', 'not_a_sheet', 'no_header', 'empty', 'too_large', 'too_many_rows'].forEach((code) =>
      expect(describeImportError(failure(400, { code, detail: '' }))).not.toContain('—')
    );
    expect(describeImportError(failure(413, {}))).not.toContain('—');
    expect(describeImportError(failure(409, {}))).not.toContain('—');
  });
});

describe('describeCommitResult', () => {
  it('names the orders that are on their way', () => {
    const result = {
      suppliers_created: [],
      items_created: 5,
      items_updated: 1,
      purchase_orders: [
        { id: 'a', po_number: 'FAIRE-1', state: 'new' },
        { id: 'b', po_number: 'FAIRE-2', state: 'new' },
        { id: 'c', po_number: 'FAIRE-3', state: 'new' }
      ],
      photos_queued: 0,
      warnings: []
    };
    expect(describeCommitResult(result)).toBe('3 orders are on their way. They are under Incoming orders.');
  });

  it('uses the singular for one order', () => {
    const result = {
      suppliers_created: [],
      items_created: 1,
      items_updated: 0,
      purchase_orders: [{ id: 'a', po_number: 'FAIRE-1', state: 'new' }],
      photos_queued: 0,
      warnings: []
    };
    expect(describeCommitResult(result)).toBe('1 order is on its way. It is under Incoming orders.');
  });

  it('reports a catalog import that made no order', () => {
    const result = { suppliers_created: [], items_created: 42, items_updated: 3, purchase_orders: [], photos_queued: 0, warnings: [] };
    expect(describeCommitResult(result)).toBe('42 items added and 3 updated. No stock changed.');
  });
});

describe('incomingOrdersQuery', () => {
  it('asks for the open orders only', () => {
    expect(incomingOrdersQuery()).toBe('open=1');
  });
});

describe('COLUMN_FIELD_OPTIONS', () => {
  it('offers every field plus ignore, and ignore is last', () => {
    const values = COLUMN_FIELD_OPTIONS.map((o) => o.value);
    expect(values).toContain('cost');
    expect(values).toContain('quantity');
    expect(values[values.length - 1]).toBe('ignore');
  });

  it('has no em dashes in its labels', () => {
    COLUMN_FIELD_OPTIONS.forEach((o) => expect(o.label).not.toContain('—'));
  });
});

describe('receivedLabelLines', () => {
  const result = {
    lines: [
      { id: 'l1', inventory_item_id: 11, name: 'Mug', sku: 'HX-1' },
      { id: 'l2', inventory_item_id: 12, name: 'Tote', sku: null },
      { id: 'l3', inventory_item_id: 13, name: 'Card', sku: 'HX-3' }
    ],
    received_now: [
      { line_id: 'l1', delta: 4 },
      { line_id: 'l2', delta: 2 }
    ]
  };

  it('has one label line per line that arrived, at the quantity that arrived', () => {
    expect(receivedLabelLines(result)).toEqual([
      { itemId: 11, name: 'Mug', sku: 'HX-1', quantity: 4 },
      { itemId: 12, name: 'Tote', sku: '', quantity: 2 }
    ]);
  });

  it('skips a line that was not part of this delivery', () => {
    expect(receivedLabelLines(result).map((l) => l.itemId)).not.toContain(13);
  });

  it('adds up two movements on one line', () => {
    const twice = { ...result, received_now: [...result.received_now, { line_id: 'l1', delta: 1 }] };
    expect(receivedLabelLines(twice)[0].quantity).toBe(5);
  });
});

describe('pickDroppedFiles', () => {
  const f = (name: string) => ({ name }) as File;

  it('takes one vendor file', () => {
    expect(pickDroppedFiles([f('faire.csv')])).toEqual({ file: f('faire.csv'), photos: null, error: null });
  });

  it('sends a zip dropped with a file as the photos', () => {
    const picked = pickDroppedFiles([f('photos.zip'), f('faire.CSV')]);
    expect(picked.file?.name).toBe('faire.CSV');
    expect(picked.photos?.name).toBe('photos.zip');
    expect(picked.error).toBeNull();
  });

  it('accepts Excel and PDF files', () => {
    expect(pickDroppedFiles([f('sheet.xlsx')]).file?.name).toBe('sheet.xlsx');
    expect(pickDroppedFiles([f('order.pdf')]).file?.name).toBe('order.pdf');
  });

  it('asks for the file when only a zip was dropped', () => {
    const picked = pickDroppedFiles([f('photos.zip')]);
    expect(picked.file).toBeNull();
    expect(picked.error).toMatch(/along with the zip/);
  });

  it('asks for one file at a time', () => {
    expect(pickDroppedFiles([f('a.csv'), f('b.csv')]).error).toMatch(/one vendor file at a time/i);
  });

  it('refuses a type it cannot read', () => {
    expect(pickDroppedFiles([f('notes.docx')]).error).toMatch(/CSV, Excel \(\.xlsx\) and PDF/);
  });

  it('has nothing to say about an empty drop', () => {
    expect(pickDroppedFiles([])).toEqual({ file: null, photos: null, error: null });
  });
});

// ---------------------------------------------------------------------------
// Past invoices: suggestions, on order or delivered, freight
// ---------------------------------------------------------------------------

const invoiceRows = (): VendorPlanRow[] => [
  row({ row_number: 2, status: 'matched', matched_by: 'barcode', inventory_item_id: '11' }),
  row({ row_number: 3, status: 'matched', matched_by: 'owner', inventory_item_id: '12' }),
  row({ row_number: 4, suggestions: [suggestion()] }),
  row({ row_number: 5, suggestions: [suggestion({ item_id: '502', score: 71, confident: false })] }),
  row({ row_number: 6 }),
  row({ row_number: 7, include: false, suggestions: [suggestion({ item_id: '503' })] }),
  row({ row_number: 8, status: 'skipped', quantity: 0, backordered: 4 }),
  row({ row_number: 9, status: 'problem' })
];

const invoice = (over: Partial<VendorPlan> = {}): VendorPlan =>
  plan({
    mode: 'delivered',
    mode_default: 'delivered',
    orders: [
      { vendor_key: 'honey', order_number: 'F-88213', po_number: 'INV-500123', order_date: null, state: 'new', purchase_order_id: null }
    ],
    rows: invoiceRows(),
    summary: {
      ...plan().summary,
      freight: '528.00',
      document_total: '13893.50',
      wholesale_total: '13365.50',
      costs_kept: 0
    },
    ...over
  });

describe('rowState', () => {
  it('gives every row one state', () => {
    expect(invoiceRows().map(rowState)).toEqual(['matched', 'linked', 'suggested', 'suggested', 'new', 'skipped', 'skipped', 'problem']);
  });
});

describe('countRows and describeRowCounts', () => {
  it('counts matched (linked included), suggested, new and skipped rows for the header', () => {
    expect(countRows(invoice())).toEqual({ matched: 2, suggested: 2, new: 1, orderOnly: 0, recorded: 0, skipped: 2, problems: 1 });
    expect(describeRowCounts(invoice())).toBe('2 matched · 2 suggested · 1 new · 2 skipped · 1 needs a look');
  });

  it('leaves problems out when there are none', () => {
    expect(describeRowCounts(plan({ rows: [row()] }))).toBe('0 matched · 0 suggested · 1 new · 0 skipped');
  });
});

describe('suggestions', () => {
  it('offers the bulk accept for ticked rows whose top suggestion is confident only', () => {
    expect(confidentRows(invoice())).toEqual([4]);
    expect(acceptAllLabel(invoice())).toBe('Accept 1 sure match');
    expect(acceptAllLabel(plan({ rows: [row({ suggestions: [suggestion({ confident: false })] })] }))).toBeNull();
  });

  it('never offers a linked or matched row for the bulk accept', () => {
    const rows = [row({ status: 'matched', matched_by: 'owner', suggestions: [suggestion()] })];
    expect(confidentRows(plan({ rows }))).toEqual([]);
  });

  it('keeps earlier rejects when the owner turns down another suggestion', () => {
    expect(rejectFlags(row({ rejected: ['77'] }), '501')).toEqual({ reject: [77, 501] });
    expect(rejectFlags(row(), '501')).toEqual({ reject: [501] });
    expect(rejectFlags(row({ rejected: ['501'] }), '501')).toEqual({ reject: [501] });
  });

  it('describes a suggestion by its score and reasons, and says when it is hidden', () => {
    expect(describeSuggestion(suggestion())).toBe('92% match · vendor in name · same cost');
    expect(describeSuggestion(suggestion({ hidden: true, reasons: ['name'], score: 64 }))).toBe('64% match · hidden from your catalog');
  });

  it('warns when the same item is on top of another row', () => {
    expect(describeConflict(suggestion())).toBeNull();
    expect(describeConflict(suggestion({ conflict_rows: [12] }))).toBe('Also suggested for row 12. An item can be on one row only.');
    expect(describeConflict(suggestion({ conflict_rows: [12, 40] }))).toBe(
      'Also suggested for rows 12, 40. An item can be on one row only.'
    );
  });
});

describe('on order or already delivered', () => {
  it('offers both choices, each with one sentence', () => {
    expect(MODE_OPTIONS.map((option) => option.label)).toEqual(['On order', 'Already delivered']);
    MODE_OPTIONS.forEach((option) => {
      expect(option.help.split('. ').length).toBe(1);
      expect(option.help).not.toContain('\u2014');
    });
    expect(MODE_OPTIONS[1].help).toContain('no stock change');
  });

  it('labels the confirm by what will happen: linked rows and new items', () => {
    expect(importButtonLabel(invoice())).toBe('Record delivered order: 2 lines linked, 3 new items');
    expect(importButtonLabel(invoice({ mode: 'on_order' }))).toBe('Place order: 2 lines linked, 3 new items');
  });

  it('counts a suggested row nobody accepted as a new item', () => {
    const rows = [row({ status: 'matched', matched_by: 'sku' }), row({ row_number: 3, suggestions: [suggestion()] })];
    expect(importButtonLabel(invoice({ rows }))).toBe('Record delivered order: 1 line linked, 1 new item');
  });

  it('does not count rows of an order that will not be written', () => {
    const orders = [
      {
        vendor_key: 'honey',
        order_number: 'F-88213',
        po_number: 'INV-1',
        order_date: null,
        state: 'new' as const,
        purchase_order_id: null
      },
      { vendor_key: 'honey', order_number: 'F-2', po_number: 'INV-2', order_date: null, state: 'locked' as const, purchase_order_id: 'po' }
    ];
    const rows = [row(), row({ row_number: 3, order_number: 'F-2' })];
    expect(importButtonLabel(invoice({ orders, rows }))).toBe('Record delivered order: 0 lines linked, 1 new item');
  });

  it('says how many items keep their own cost, in delivered mode only', () => {
    const kept = invoice({ summary: { ...invoice().summary, costs_kept: 3 } });
    expect(describeCostsKept(kept)).toBe('3 items keep their own cost. The invoice price is kept on the order line.');
    expect(describeCostsKept({ ...kept, mode: 'on_order' })).toBeNull();
    expect(describeCostsKept(invoice())).toBeNull();
  });

  it('reports a delivered order as recorded, not on its way', () => {
    const result = {
      suppliers_created: ['Chala Group, Inc.'],
      items_created: 21,
      items_updated: 0,
      purchase_orders: [{ id: 'a', po_number: 'INV-500123', state: 'recorded', recorded_delivered: true }],
      photos_queued: 0,
      warnings: []
    };
    expect(describeCommitResult(result)).toBe('1 delivered order recorded. Nothing is on order and no stock changed.');
  });
});

describe('describeFreight', () => {
  it('shows the freight beside the document total, kept out of item costs', () => {
    expect(describeFreight(invoice())).toBe('Freight $528.00, not added to item costs · Document total $13,893.50');
  });

  it('says nothing when the document bills no freight', () => {
    expect(describeFreight(plan())).toBeNull();
    expect(describeFreight(invoice({ summary: { ...invoice().summary, freight: '0.00' } }))).toBeNull();
  });
});
