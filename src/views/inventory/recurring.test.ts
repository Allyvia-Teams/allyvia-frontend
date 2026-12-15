// Recurring items R6: the tick's words, the bulk payload, the review list's reasons and the flags.
import { describe, expect, it } from 'vitest';

import {
  STOP_REORDERING,
  stopReorderingDone,
  stopReorderingPayload,
  RECURRING_HELP,
  RECURRING_LABEL,
  RECURRING_ON_STYLE,
  alertBuckets,
  bulkDone,
  candidateKey,
  candidateReason,
  candidateSelectionPayload,
  candidatesSaveLabel,
  flagBasis,
  hasServerStates,
  inboxRecurringLine,
  itemIdsFrom,
  itemRecurringControl,
  itemRecurringPatch,
  joinNotes,
  levelSeverity,
  onHandLabel,
  onStyleLine,
  paceWords,
  quantityTone,
  readRecurringSummary,
  recurringCell,
  recurringError,
  recurringLine,
  recurringPayload,
  showCandidatesBanner,
  stockStateChip,
  variantSeverity,
  vendorConfirm,
  vendorDone,
  vendorNone,
  vendorStyleCount,
  type RecurringCandidate
} from './recurring';

const NO_DASH = /—|–/;

describe('the tick words', () => {
  it('reads exactly as R6 words them, with no dashes', () => {
    expect(RECURRING_LABEL).toBe('Recurring item: we reorder this when it runs low');
    expect(RECURRING_HELP).toBe('Leave unticked for one-time buys. When they sell out they are done, with no low or out of stock flag.');
    expect(RECURRING_ON_STYLE).toBe('Set on the style, for every size and colour.');
    expect(`${RECURRING_LABEL} ${RECURRING_HELP} ${RECURRING_ON_STYLE}`).not.toMatch(NO_DASH);
  });
});

describe('recurringPayload', () => {
  it('is null for an empty selection', () => {
    expect(recurringPayload({}, true)).toBeNull();
    expect(recurringPayload({ itemIds: [], productIds: [], supplierId: '' }, true)).toBeNull();
    expect(recurringPayload({ supplierId: null }, false)).toBeNull();
  });

  it('sends each selector alone', () => {
    expect(recurringPayload({ itemIds: [3, 4] }, true)).toEqual({ item_ids: [3, 4], recurring: true });
    expect(recurringPayload({ productIds: ['p1'] }, false)).toEqual({ product_ids: ['p1'], recurring: false });
    expect(recurringPayload({ supplierId: 's1' }, true)).toEqual({ supplier_id: 's1', recurring: true });
  });

  it('never sends an empty array beside a real selector', () => {
    const body = recurringPayload({ itemIds: [], productIds: ['p1'] }, true);
    expect(body).toEqual({ product_ids: ['p1'], recurring: true });
    expect(Object.prototype.hasOwnProperty.call(body, 'item_ids')).toBe(false);
  });

  it('turns the grid row ids into integers and drops anything else', () => {
    expect(itemIdsFrom(['12', 7, 'abc', '3.5'])).toEqual([12, 7]);
  });
});

describe('bulkDone', () => {
  it('reports the server count in words', () => {
    expect(bulkDone({ styles: 2, items: 1 }, true)).toBe('2 styles and 1 item marked recurring.');
    expect(bulkDone({ styles: 1, items: 0 }, false)).toBe('1 style marked one-time.');
    expect(bulkDone({}, true)).toBe('Nothing changed.');
  });
});

describe('recurringError', () => {
  it("uses the server's detail, else one plain sentence", () => {
    expect(recurringError({ response: { data: { detail: 'Not found.' } } })).toBe('Not found.');
    expect(recurringError(new Error('boom'))).toBe('Could not save that.');
  });
});

describe('readRecurringSummary', () => {
  it('is null for anything that is not the summary', () => {
    expect(readRecurringSummary(null)).toBeNull();
    expect(readRecurringSummary('<html>')).toBeNull();
    expect(readRecurringSummary({ styles: 1 })).toBeNull();
  });

  it('keeps the rows in the server order and drops rows with no id', () => {
    const summary = readRecurringSummary({
      enabled: true,
      styles: 2,
      items: 1,
      candidates: [
        { product_id: 'b', name: 'Beanie', basis: 'orders', orders: 3, months_sold: 0, units_12m: 0, vendor: 'Faire' },
        { name: 'No id' },
        { item_id: 9, name: 'Sticker', basis: 'sales', orders: 0, months_sold: 5, units_12m: 30, vendor: '' }
      ]
    });
    expect(summary?.enabled).toBe(true);
    expect(summary?.candidates.map((row) => row.name)).toEqual(['Beanie', 'Sticker']);
    expect(summary?.candidates[1].vendor).toBeNull();
    expect(summary?.candidates[0].pace_per_week).toBeNull();
  });
});

describe('recurringLine', () => {
  it('is null when off or unknown', () => {
    expect(recurringLine(null)).toBeNull();
    expect(recurringLine(undefined)).toBeNull();
    expect(recurringLine({ enabled: false, styles: 4, items: 0 })).toBeNull();
  });

  it('with nothing ticked, says there is nothing to suggest', () => {
    expect(recurringLine({ enabled: true, styles: 0, items: 0 })).toBe(
      'No items are marked recurring yet, so there is nothing to suggest. Tick Recurring on the items you keep in stock.'
    );
  });

  it('counts styles and items together, singular and plural', () => {
    expect(recurringLine({ enabled: true, styles: 1, items: 0 })).toBe(
      'Only recurring items get reorder suggestions. 1 is marked recurring.'
    );
    expect(recurringLine({ enabled: true, styles: 3, items: 2 })).toBe(
      'Only recurring items get reorder suggestions. 5 are marked recurring.'
    );
  });

  it("the inbox reads the list's own held summary first", () => {
    expect(inboxRecurringLine({ recurring: { styles: 1, items: 0 } }, { enabled: true, styles: 9, items: 9 })).toBe(
      'Only recurring items get reorder suggestions. 1 is marked recurring.'
    );
    expect(inboxRecurringLine({}, { enabled: true, styles: 2, items: 0 })).toBe(
      'Only recurring items get reorder suggestions. 2 are marked recurring.'
    );
    expect(inboxRecurringLine({}, null)).toBeNull();
    expect(joinNotes('A.', null, 'B.')).toBe('A. B.');
    expect(joinNotes(null, undefined)).toBeNull();
  });
});

describe('candidateReason (Amendments B and E)', () => {
  const row = (patch: Partial<RecurringCandidate>) => ({ basis: 'orders' as const, orders: 0, months_sold: 0, ...patch });

  it('says how often it was ordered on the orders basis', () => {
    expect(candidateReason(row({ orders: 4 }))).toBe('ordered 4 times');
    expect(candidateReason(row({ orders: 1 }))).toBe('ordered 1 time');
  });

  it('says in how many months it sold on the sales basis', () => {
    expect(candidateReason(row({ basis: 'sales', months_sold: 6 }))).toBe('sold in 6 of the last 12 months');
    expect(candidateReason(row({ basis: 'sales', months_sold: 1 }))).toBe('sold in 1 of the last 12 months');
  });

  it('says both when a row qualifies both ways', () => {
    expect(candidateReason(row({ orders: 2, months_sold: 7 }))).toBe('ordered 2 times, sold in 7 of the last 12 months');
  });

  it('adds the pace only when the server sends it', () => {
    expect(candidateReason(row({ basis: 'sales', months_sold: 8, pace_per_week: 3.24 }))).toBe(
      'sold in 8 of the last 12 months, about 3.2 a week'
    );
    expect(candidateReason(row({ basis: 'sales', months_sold: 8, pace_per_week: null }))).toBe('sold in 8 of the last 12 months');
    expect(candidateReason(row({ orders: 2, months_sold: 5, pace_per_week: 14.6 }))).toBe(
      'ordered 2 times, sold in 5 of the last 12 months, about 15 a week'
    );
    expect(paceWords(0.4)).toBe('less than one a week');
    expect(paceWords(1)).toBe('about 1 a week');
  });
});

describe('the review list', () => {
  const rows: RecurringCandidate[] = [
    { product_id: 'p1', name: 'Beanie', style_code: 'B', vendor: 'Faire', basis: 'orders', orders: 3, months_sold: 0, units_12m: 0 },
    { item_id: 7, name: 'Sticker', style_code: 'S', vendor: null, basis: 'sales', orders: 0, months_sold: 5, units_12m: 20 },
    { product_id: 'p2', name: 'Scarf', style_code: 'SC', vendor: null, basis: 'sales', orders: 0, months_sold: 4, units_12m: 9 }
  ];

  it('keys styles and items apart', () => {
    expect(candidateKey(rows[0])).toBe('p:p1');
    expect(candidateKey(rows[1])).toBe('i:7');
  });

  it('saves only the ticked rows, nothing when none is ticked', () => {
    expect(candidateSelectionPayload(rows, new Set())).toBeNull();
    expect(candidateSelectionPayload(rows, new Set(['p:p2', 'i:7']))).toEqual({ item_ids: [7], product_ids: ['p2'], recurring: true });
  });

  it('shows the banner only while on with rows to offer', () => {
    expect(showCandidatesBanner(null)).toBe(false);
    expect(showCandidatesBanner({ enabled: false, styles: 0, items: 0, candidates: rows })).toBe(false);
    expect(showCandidatesBanner({ enabled: true, styles: 0, items: 0, candidates: [] })).toBe(false);
    expect(showCandidatesBanner({ enabled: true, styles: 0, items: 0, candidates: rows })).toBe(true);
  });

  it('names the count on Save', () => {
    expect(candidatesSaveLabel(0)).toBe('Mark recurring');
    expect(candidatesSaveLabel(2)).toBe('Mark 2 recurring');
  });
});

describe('the Vendors action', () => {
  it('counts the styles that name the vendor and states the count', () => {
    const products = [{ primary_supplier_id: 's1' }, { primary_supplier_id: 's2' }, { primary_supplier_id: 's1' }, {}];
    expect(vendorStyleCount(products, 's1')).toBe(2);
    expect(vendorConfirm('Faire', 2)).toBe('Mark 2 styles from Faire as recurring? You can untick any of them later.');
    expect(vendorConfirm('Faire', 1)).toBe('Mark 1 style from Faire as recurring? You can untick any of them later.');
    expect(vendorConfirm('Faire', 0)).toBeNull();
    expect(vendorNone('Faire')).toBe('No styles name Faire as their vendor yet.');
    expect(vendorDone('Faire', { styles: 3, items: 0 })).toBe('3 styles from Faire marked recurring.');
    expect(vendorDone('Faire', {})).toBe('No styles from Faire changed.');
  });
});

describe('the Items form tick', () => {
  it('a new item has a checkbox, unticked and known', () => {
    expect(itemRecurringControl(null, 'add')).toEqual({ kind: 'checkbox', checked: false, known: true });
  });

  it('an item with a style shows the style tick, read only', () => {
    expect(itemRecurringControl({ product: { id: 'p1' }, is_recurring: true }, 'edit')).toEqual({ kind: 'on_style', recurring: true });
    expect(itemRecurringControl({ product: { id: 'p1' } }, 'edit')).toEqual({ kind: 'on_style', recurring: null });
    expect(onStyleLine(true)).toBe('Set on the style, for every size and colour. This style is recurring.');
    expect(onStyleLine(false)).toBe('Set on the style, for every size and colour. This style is a one-time buy.');
    expect(onStyleLine(null)).toBe(RECURRING_ON_STYLE);
  });

  it('an item with no style reads its own tick, unknown while the switch is off', () => {
    expect(itemRecurringControl({ product: null, is_recurring: false }, 'edit')).toEqual({ kind: 'checkbox', checked: false, known: true });
    expect(itemRecurringControl({ product: null }, 'edit')).toEqual({ kind: 'checkbox', checked: false, known: false });
  });

  it('sends is_core only when this session changed it', () => {
    const known = { kind: 'checkbox', checked: false, known: true } as const;
    expect(itemRecurringPatch(known, false, true)).toEqual({});
    expect(itemRecurringPatch(known, true, true)).toEqual({ is_core: true });
    expect(itemRecurringPatch({ ...known, checked: true }, false, true)).toEqual({ is_core: false });
  });

  it('an unknown tick stays silent until she clicks it', () => {
    const unknown = { kind: 'checkbox', checked: false, known: false } as const;
    expect(itemRecurringPatch(unknown, false, false)).toEqual({});
    expect(itemRecurringPatch(unknown, true, true)).toEqual({ is_core: true });
    expect(itemRecurringPatch(unknown, false, true)).toEqual({ is_core: false });
    expect(itemRecurringPatch({ kind: 'on_style', recurring: true }, false, true)).toEqual({});
  });
});

describe('stockStateChip', () => {
  it('names the four states and nothing else', () => {
    expect(stockStateChip('out')).toEqual({ label: 'Out of stock', tone: 'error' });
    expect(stockStateChip('low')).toEqual({ label: 'Low stock', tone: 'warning' });
    expect(stockStateChip('sold_through')).toEqual({ label: 'Sold through', tone: 'default' });
    expect(stockStateChip('ok')).toBeNull();
    expect(stockStateChip(undefined)).toBeNull();
    expect(stockStateChip('gone')).toBeNull();
  });
});

describe('severities', () => {
  it("a variant reads the server's state, else the reorder-point rule", () => {
    expect(variantSeverity({ quantity_on_hand: 0, reorder_point: 2, stock_state: 'sold_through' })).toBe('sold_through');
    expect(variantSeverity({ quantity_on_hand: 9, reorder_point: 2, stock_state: 'low' })).toBe('low');
    expect(variantSeverity({ quantity_on_hand: 0, reorder_point: 2 })).toBe('out');
    expect(variantSeverity({ quantity_on_hand: 2, reorder_point: 2 })).toBe('low');
  });

  it('a present null is the server saying "no flag" (stocked nowhere), never recomputed as out', () => {
    expect(variantSeverity({ quantity_on_hand: 0, reorder_point: 2, stock_state: null })).toBe('ok');
    expect(quantityTone({ quantity_on_hand: 0, stock_state: null })).toBe('text.primary');
    expect(hasServerStates([{ stock_state: null }])).toBe(true);
  });

  it("one store's chip mirrors the server rule at the point, at 0 and below 0", () => {
    expect(levelSeverity(2, 2, true)).toBe('low');
    expect(levelSeverity(3, 2, true)).toBe('ok');
    expect(levelSeverity(0, 0, true)).toBe('out');
    expect(levelSeverity(-1, null, true)).toBe('out');
    expect(levelSeverity(1, null, true)).toBe('ok');
    expect(levelSeverity(0, 5, false)).toBe('sold_through');
    expect(levelSeverity(-2, 5, false)).toBe('sold_through');
    expect(levelSeverity(1, 5, false)).toBe('ok');
    expect(levelSeverity(0, 5, undefined)).toBe('out');
    expect(levelSeverity(4, 5, null)).toBe('low');
  });

  it('colours and labels follow the severity', () => {
    expect(quantityTone({ quantity_on_hand: 0, stock_state: 'sold_through' })).toBe('text.secondary');
    expect(quantityTone({ quantity_on_hand: 0 })).toBe('error.main');
    expect(onHandLabel('0', 'sold_through')).toBe('0 on hand, sold through');
    expect(onHandLabel('3', 'ok')).toBe('3 on hand');
    expect(recurringCell({ is_recurring: true })).toBe('Recurring');
    expect(recurringCell({ is_recurring: false })).toBe('One-time');
    expect(recurringCell({})).toBeNull();
  });

  it('the alert lists follow the server states', () => {
    const rows = [{ stock_state: 'low' }, { stock_state: 'out' }, { stock_state: 'sold_through' }, { stock_state: 'ok' }];
    expect(hasServerStates(rows)).toBe(true);
    expect(hasServerStates([{}, {}])).toBe(false);
    expect(alertBuckets(rows)).toEqual({ low: [{ stock_state: 'low' }], out: [{ stock_state: 'out' }] });
  });
});

describe('flagBasis', () => {
  it("keeps each surface's words while off", () => {
    expect(flagBasis(false)).toEqual({ low: 'at or below reorder point', out: 'nothing on hand' });
    expect(flagBasis(false, 'dashboard')).toEqual({ low: 'items at or below reorder point', out: 'items at zero' });
    expect(flagBasis(false, 'analytics').low).toBe('Items at or below their reorder point');
  });

  it('names recurring items while on', () => {
    expect(flagBasis(true)).toEqual({
      low: 'recurring items at or below their low-stock number',
      out: 'recurring items with nothing on hand'
    });
    expect(flagBasis(true, 'dashboard')).toEqual(flagBasis(true, 'today'));
    expect(flagBasis(true, 'analytics')).toEqual({
      low: 'Recurring items at or below their low-stock number',
      out: 'Recurring items with nothing on hand'
    });
  });
});

describe('Stop reordering (recurring items R7)', () => {
  it("unticks the row's item, and sends nothing without one", () => {
    expect(stopReorderingPayload({ inventory_item_id: 12 })).toEqual({ item_ids: [12], recurring: false });
    expect(stopReorderingPayload({ inventory_item_id: null })).toBeNull();
    expect(stopReorderingPayload({})).toBeNull();
  });

  it('says whether the row leaves now or on the next run', () => {
    expect(STOP_REORDERING).toBe('Stop reordering');
    expect(stopReorderingDone('Felt Hat', true)).toBe('Felt Hat is off your recurring items.');
    expect(stopReorderingDone('Felt Hat', false)).toBe('Felt Hat is off your recurring items. It leaves this list on the next run.');
  });
});
