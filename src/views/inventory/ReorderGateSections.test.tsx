// The reorder gate's sections (Fix 1), rendered statically: the ask rows with their sizes line, sentence and two
// buttons (off for an item with no style), the page-at-a-time list, the collapsed slow-repeat section with its
// count, and the quiet footer line that opens the hidden list. Effects never run under SSR, so no list is fetched.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

import ReorderAskSection, { NO_STYLE_NOTE } from './ReorderAskSection';
import ReorderHeldSections from './ReorderHeldSections';
import { readAskStyles, readGateSummary } from './reorderGate';

const STORE = 'a1b00c79-e372-452d-a2cb-97da70240bc5';

const style = (i: number, over: Record<string, unknown> = {}) => ({
  product_id: `c0427ebe-ab46-4542-9420-${String(i).padStart(12, '0')}`,
  item_id: null,
  name: `Style ${i}`,
  style_code: `S${i}`,
  location_id: STORE,
  location_name: 'Main',
  sentence: '',
  evidence: { months_sold: 1, receipt_days: 1, pace: '0.4286', margin: '225.00', cost: '45.00' },
  can_answer: true,
  variants: [{ suggestion_id: `s${i}`, size: 'M', color: '', sku: '', on_hand: 0, suggested_qty: 2 }],
  ...over
});

const text = (html: string) =>
  html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('ReorderAskSection', () => {
  it('draws one row per style with the sizes line, the sentence and Restock / One-time', () => {
    const styles = readAskStyles({ styles: [style(1)] });
    const html = renderToStaticMarkup(<ReorderAskSection styles={styles} loading={false} problem={null} onAnswer={() => undefined} />);
    const said = text(html);
    expect(said).toContain('Bring it back? 1 style');
    expect(said).toContain('S1 · Main · Sold out in M');
    expect(said).toContain('Selling about 3 a week while in stock, and this order would earn about $225 of margin.');
    expect(said).toContain('Restock');
    expect(said).toContain('One-time');
    expect(html.match(/data-testid="reorder-ask-row"/g)).toHaveLength(1);
  });

  it('an item with no style cannot be answered: both buttons are off', () => {
    const styles = readAskStyles({ styles: [style(1, { product_id: null, item_id: 9, can_answer: false })] });
    const html = renderToStaticMarkup(<ReorderAskSection styles={styles} loading={false} problem={null} onAnswer={() => undefined} />);
    expect(html.match(/disabled=""/g)?.length).toBe(2);
    expect(NO_STYLE_NOTE).toMatch(/no style/);
  });

  it('a long list shows ten rows and says how many more', () => {
    const styles = readAskStyles({ styles: Array.from({ length: 35 }, (_, i) => style(i + 1)) });
    const html = renderToStaticMarkup(<ReorderAskSection styles={styles} loading={false} problem={null} onAnswer={() => undefined} />);
    expect(html.match(/data-testid="reorder-ask-row"/g)).toHaveLength(10);
    expect(text(html)).toContain('35 styles');
    expect(text(html)).toContain('Show 10 more of 25');
  });

  it('nothing to ask draws nothing; a problem is said', () => {
    expect(renderToStaticMarkup(<ReorderAskSection styles={[]} loading={false} problem={null} onAnswer={() => undefined} />)).toBe('');
    expect(
      text(renderToStaticMarkup(<ReorderAskSection styles={[]} loading={false} problem="Could not load." onAnswer={() => undefined} />))
    ).toContain('Could not load.');
  });
});

describe('ReorderHeldSections', () => {
  const summary = (piles: Record<string, number>) =>
    readGateSummary({ gate: 'on', piles, reasons: { hidden: { no_history: 50, thin: 30 } } });

  it('the slow-repeat section is collapsed with its count, and the footer line says how many are not shown', () => {
    const html = renderToStaticMarkup(
      <ReorderHeldSections summary={summary({ slow_repeat: 2, hidden: 76 })} locationId="" refreshKey={0} />
    );
    const said = text(html);
    expect(said).toContain('Repeat items that are not earning a restock 2 items');
    expect(html).toContain('aria-expanded="false"');
    expect(said).toContain('76 sold-through items are not shown · see why');
    expect(html).not.toContain('data-testid="reorder-held-row"');
  });

  it('nothing held back draws neither', () => {
    const html = renderToStaticMarkup(<ReorderHeldSections summary={summary({ reorder: 4 })} locationId="" refreshKey={0} />);
    expect(html).not.toContain('reorder-slow-section');
    expect(html).not.toContain('reorder-hidden-line');
  });
});
