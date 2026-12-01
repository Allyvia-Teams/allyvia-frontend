import { describe, expect, it } from 'vitest';

import {
  COLUMN_FIELD_OPTIONS,
  VendorImport,
  VendorPlan,
  VendorPlanRow,
  buildQuestions,
  canImport,
  describeCommitResult,
  describeImportError,
  describeNoChange,
  describePlanSummary,
  importButtonLabel,
  incomingOrdersQuery,
  pickDroppedFiles,
  receivedLabelLines,
  receiveAllPayload,
  rowStatusChip
} from './vendorImport';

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
  it('maps the four row statuses', () => {
    expect(rowStatusChip(row({ status: 'new' }))).toEqual({ label: 'New', color: 'success' });
    expect(rowStatusChip(row({ status: 'matched' }))).toEqual({ label: 'Matched', color: 'default' });
    expect(rowStatusChip(row({ status: 'problem' }))).toEqual({ label: 'Needs a look', color: 'warning' });
    expect(rowStatusChip(row({ status: 'skipped' }))).toEqual({ label: 'Skipped', color: 'default' });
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
  it('counts orders for an order file', () => {
    expect(importButtonLabel(plan())).toBe('Import 3 orders');
  });

  it('uses the singular for one order', () => {
    expect(importButtonLabel(plan({ orders: [plan().orders[0]] }))).toBe('Import 1 order');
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
