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

  // Order history H5: what an unmatched row becomes is the server's outcome.
  it('offers the three-way choice on a delivered order, and says the row is kept on the order only', () => {
    const html = render(row({ mode: 'delivered', outcome: 'order_only', outcome_default: 'order_only' }));
    expect(html).toContain('Kept on the order only: the order&#x27;s history and cost are recorded, and nothing is added to your catalog.');
    expect(html).not.toContain('It will be added as a new item.');
    // Skip is one of the three choices there, so the separate link is gone.
    expect(html).not.toContain('>Skip</button>');
  });

  it('says a new item has no stock when that is the outcome on a delivered order (an invoice PDF)', () => {
    const html = render(row({ mode: 'delivered', outcome: 'new', outcome_default: 'new' }));
    expect(html).toContain('It will be added as a new item.');
    expect(html).toContain('Adds a new item to your catalog with no stock.');
  });

  it('never offers order only on an order still coming', () => {
    const html = render(row({ mode: 'on_order', outcome: 'new', outcome_default: 'new' }));
    expect(html).not.toContain('Kept on the order only');
    expect(html).toContain('>Skip</button>');
  });

  it('says a size its style has no variant for, and offers it no other item', () => {
    const html = render(
      row({
        mode: 'delivered',
        outcome: 'order_only',
        suggested_style: { product_id: 'p1', name: 'Linen Wrap Dress', how: 'no_variant', conflict_row: null }
      })
    );
    expect(html).toContain('Linen Wrap Dress has no variant for this size.');
    expect(html).not.toContain('>Accept</button>');
  });

  it('a line already on a recorded order can be linked but has no outcome to choose', () => {
    const html = render(row({ mode: 'delivered', outcome: 'order_only', on_order_line: true }));
    expect(html).toContain('Already on this order with no item.');
    expect(html).toContain('Find another item');
    expect(html).not.toContain('Keep on the order only');
  });
});
