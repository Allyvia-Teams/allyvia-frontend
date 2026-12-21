import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

import { Table, TableBody } from '@mui/material';

import VendorImportStyleBlock from './VendorImportStyleBlock';
import {
  previewEntries,
  type StyleBlock,
  type VendorPlanRow,
  type VendorStyleGroup,
  type VendorStyleRow,
  type VendorStyleSuggestion
} from './vendorImport';

// Invented names and numbers throughout.
const SIZES = ['S', 'M', 'L', 'XL'];

const rows = (over: (size: string) => Partial<VendorPlanRow> = () => ({})): VendorPlanRow[] =>
  SIZES.map((size, index) => ({
    row_number: 2 + index,
    vendor_key: 'juniper',
    order_number: 'JLX4417',
    external_key: `jl-1|sage / ${size.toLowerCase()}`,
    status: 'new',
    problem: null,
    matched_by: null,
    inventory_item_id: null,
    style_key: 'jl-1',
    style_code: 'JL-1',
    title: 'Linen Wrap Dress',
    option_name: `Sage / ${size}`,
    size,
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
    ...over(size)
  }));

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

const blockOf = (g: VendorStyleGroup, r: VendorPlanRow[] = rows()): StyleBlock => {
  const entry = previewEntries({ rows: r, styles: [g] }).find((candidate) => candidate.kind === 'style');
  if (!entry || entry.kind !== 'style') throw new Error('no style block');
  return entry.block;
};

const render = (block: StyleBlock) =>
  renderToStaticMarkup(
    <Table>
      <TableBody>
        <VendorImportStyleBlock
          block={block}
          busy={false}
          companyId="co-1"
          colSpan={11}
          rejected={[]}
          onPatch={() => undefined}
          onReject={() => undefined}
          renderRow={() => null}
        />
      </TableBody>
    </Table>
  );

/** The text the owner reads, without MUI's inline style blocks. */
const text = (html: string): string =>
  html
    .replace(/<style[^>]*>.*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

describe('VendorImportStyleBlock', () => {
  it('shows the style once: name, code, cost, units, and each size with the variant it would link to', () => {
    const shown = text(render(blockOf(group())));
    expect(shown).toContain('Linen Wrap Dress');
    expect(shown).toContain('Style JL-1 · cost $21.00 · 8 units · 4 sizes');
    expect(shown).toContain('Sage / S × 2 to Linen Wrap Dress / Sage / S');
    expect(shown).toContain('94% match · same cost');
    expect(shown).toContain('4 of 4 sizes line up');
    expect(shown).toContain('Accept style');
    expect(shown).toContain('Not this one');
    expect(shown).toContain('Find another style');
    expect(shown).toContain('Fix one size by hand');
  });

  it('says which size has no variant', () => {
    const missing = style({
      lined_up: 3,
      bulk: false,
      rows: SIZES.map((size, index) => lined(2 + index, size, size === 'XL' ? { item_id: null, name: null, how: 'no_variant' } : {}))
    });
    const shown = text(render(blockOf(group({ suggestions: [missing] }))));
    expect(shown).toContain('3 of 4 sizes line up. Sage / XL has no variant.');
    expect(shown).toContain('Sage / XL × 2 to no variant for this size');
  });

  it('says an assumed colour', () => {
    const assumed = style({
      colour_assumed: true,
      bulk: false,
      rows: SIZES.map((size, index) => lined(2 + index, size, { how: 'colour_assumed' }))
    });
    const shown = text(render(blockOf(group({ suggestions: [assumed] }))));
    expect(shown).toContain('Colour assumed');
    expect(shown).toContain('(colour assumed)');
  });

  it('labels a hidden suggestion', () => {
    const shown = text(render(blockOf(group({ suggestions: [style({ hidden: true, bulk: false })] }))));
    expect(shown).toContain('Hidden');
    expect(shown).toContain('hidden from your catalog');
  });

  it('offers the other suggestions', () => {
    const shown = text(render(blockOf(group({ suggestions: [style(), style({ product_id: 'p2', name: 'Linen Dress Plus' })] }))));
    expect(shown).toContain('1 other style');
  });

  it('has the three-way choice with the sentence for the one in force, on a delivered order', () => {
    const shown = text(render(blockOf(group())));
    expect(shown).toContain('If this style stays unmatched:');
    expect(shown).toContain("Kept on the order only: the order's history and cost are recorded, and nothing is added to your catalog.");
  });

  it('says a new item is added with no stock when that is the choice', () => {
    const shown = text(
      render(
        blockOf(
          group(),
          rows(() => ({ outcome: 'new' }))
        )
      )
    );
    expect(shown).toContain('Adds a new item to your catalog with no stock.');
  });

  it('offers no order-only choice on an order still coming', () => {
    const coming = rows(() => ({ mode: 'on_order', outcome: 'new', outcome_default: 'new' }));
    const shown = text(render(blockOf(group(), coming)));
    expect(shown).not.toContain('stays unmatched');
    expect(shown).not.toContain('Kept on the order only');
  });

  it('an accepted style says what it linked, offers Undo, and asks only about the sizes left over', () => {
    const answerRows = SIZES.map((size, index) =>
      lined(2 + index, size, size === 'XL' ? { item_id: null, name: null, how: 'no_variant' } : {})
    );
    const answered = group({
      answer: { product_id: 'p1', name: 'Linen Wrap Dress', lined_up: 3, options: 4, rows: answerRows },
      suggestions: []
    });
    const linked = rows((size) => (size === 'XL' ? {} : { status: 'matched', matched_by: 'owner', outcome: null }));
    const shown = text(render(blockOf(answered, linked)));
    expect(shown).toContain('Linked by you to Linen Wrap Dress. 3 of 4 sizes line up. Sage / XL has no variant.');
    expect(shown).toContain('Undo');
    expect(shown).not.toContain('Accept style');
    expect(shown).toContain('For the 1 size with no item:');
  });

  it('says so when nothing in the store looks like the style', () => {
    const shown = text(render(blockOf(group({ suggestions: [] }))));
    expect(shown).toContain('Nothing in your inventory looks like this style.');
    expect(shown).toContain('Find another style');
  });

  it('has no em dash anywhere', () => {
    expect(text(render(blockOf(group())))).not.toMatch(/[\u2014\u2013]/);
  });
});
