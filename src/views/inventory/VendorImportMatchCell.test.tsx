import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

import VendorImportMatchCell from './VendorImportMatchCell';
import type { VendorPlanRow, VendorSuggestion } from './vendorImport';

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
  row_number: 4,
  vendor_key: 'chala',
  order_number: '500123',
  external_key: '806mb0',
  status: 'new',
  problem: null,
  matched_by: null,
  inventory_item_id: null,
  style_key: '806mb0',
  title: 'Coin Purse / Key Fob - Monarch Butterfly',
  option_name: '',
  size: '',
  color: '',
  sku: '806MB0',
  barcode: '',
  quantity: 4,
  cost: '9.00',
  retail_price: null,
  price_change: { cost: null, retail_price: null },
  apply_price_change: false,
  include: true,
  fields: {},
  ...over
});

const render = (r: VendorPlanRow) =>
  renderToStaticMarkup(<VendorImportMatchCell row={r} busy={false} companyId="co-1" onChange={() => undefined} />);

describe('VendorImportMatchCell', () => {
  it('shows the top suggestion with its SKU, cost and score, and the row actions', () => {
    const html = render(row({ suggestions: [suggestion(), suggestion({ item_id: '502', score: 70, confident: false })] }));
    expect(html).toContain('Monarch Butterfly Chala / Key Fob · SKU 646492057384 · cost $9.00');
    expect(html).toContain('92% match · vendor in name · same cost');
    ['Accept', 'Not this one', '1 other', 'Find another item', 'Skip'].forEach((text) => expect(html).toContain(text));
  });

  it('labels a hidden item and a suggestion shared with another row', () => {
    const html = render(row({ suggestions: [suggestion({ hidden: true, conflict_rows: [9] })] }));
    expect(html).toContain('Hidden');
    expect(html).toContain('Also suggested for row 9');
  });

  it('says a row with nothing close becomes a new item, and still offers search and skip', () => {
    const html = render(row());
    expect(html).toContain('It will be added as a new item.');
    expect(html).toContain('Find another item');
    expect(html).toContain('Skip');
    expect(html).not.toContain('Accept');
  });

  it('lets the owner undo a link and bring back a row they skipped', () => {
    expect(render(row({ status: 'matched', matched_by: 'owner', inventory_item_id: '501' }))).toContain('Undo');
    expect(render(row({ include: false }))).toContain('Import this row');
  });

  it('shows nothing for a row matched by barcode or SKU, or one the server skipped', () => {
    expect(render(row({ status: 'matched', matched_by: 'barcode', inventory_item_id: '11' }))).toBe('');
    expect(render(row({ status: 'skipped', backordered: 4 }))).toBe('');
  });

  it('says when the owner linked an item another row holds', () => {
    expect(render(row({ link_conflict: 7 }))).toContain('That item is already on row 7 of this file.');
  });
});
