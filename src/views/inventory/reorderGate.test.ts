// The reorder gate's seam (Fix 1, session 1b). The fixtures are the rig's real payloads from backend
// fix/reorder-gate (PR #327), trimmed: Rig Boutique (planted) at 2026-12-08 16:00 UTC.
import { describe, expect, it } from 'vitest';

import {
  ANSWER_UNDO_MS,
  AskStyle,
  GateVerdict,
  answerFailedNotice,
  answerPayload,
  answerSavedNotice,
  answerToast,
  askCountLabel,
  askPage,
  gateLoadProblem,
  gateSectionsShown,
  showMoreLabel,
  askSentence,
  askSizesLine,
  gateQuery,
  gateSentence,
  hiddenLine,
  hiddenReasonsLine,
  itemCountLabel,
  moneyWords,
  paceWords,
  pileListQuery,
  readAskStyles,
  readGateSummary,
  readGateVerdict,
  reorderEmptyState,
  visibleAskStyles,
  withAnswer,
  withoutAnswer
} from './reorderGate';

const STORE = 'a1b00c79-e372-452d-a2cb-97da70240bc5';
const OTHER_STORE = 'b2c11d8a-f483-4a3d-b3dc-08eb81351cd6';
const JACKET = 'c0427ebe-ab46-4542-9420-951b1e2064e1';
const DRESS = 'd1538fcf-bc57-4653-8531-062c92175df2';

const evidence = (over: Record<string, unknown> = {}) => ({
  cost: '45.00',
  pace: '0.4286',
  peers: 7,
  price: '120.00',
  margin: '225.00',
  median_pace: '0.1905',
  months_sold: 1,
  sales_count: 15,
  sales_value: null,
  receipt_days: 1,
  compared_with: 'store',
  days_in_stock: 28,
  last_receipts: ['2026-11-11'],
  suggested_qty: 3,
  variant_months_sold: 1,
  ...over
});

const verdict = (pile: string, reasons: Array<[string, Record<string, unknown>]>, ev: Record<string, unknown> = {}, sentence = '') =>
  readGateVerdict({ pile, sentence, reasons: reasons.map(([key, params]) => ({ key, params })), evidence: evidence(ev) }) as GateVerdict;

const ASK_BODY = {
  styles: [
    {
      product_id: JACKET,
      item_id: null,
      name: 'Rain Jacket',
      style_code: 'JACKET',
      location_id: STORE,
      location_name: 'Main',
      sentence: 'Sold in 1 of the last 12 months and received here once, so nothing yet says it comes back.',
      evidence: evidence(),
      can_answer: true,
      variants: [
        {
          suggestion_id: '8a85f612-6b05-4187-b3cd-ebb1209c75d3',
          inventory_item_id: 5,
          sku: 'JACKET',
          size: '',
          color: '',
          on_hand: 5,
          suggested_qty: 3
        }
      ]
    },
    {
      product_id: DRESS,
      item_id: null,
      name: 'Lotus Dress',
      style_code: 'LOTUS',
      location_id: STORE,
      location_name: 'Main',
      sentence: '',
      evidence: evidence({ months_sold: 2, receipt_days: 0, pace: '0.3', margin: '120.00' }),
      can_answer: true,
      variants: [
        { suggestion_id: 's-m', inventory_item_id: 11, sku: 'LOT-M', size: 'M', color: '', on_hand: 0, suggested_qty: 2 },
        { suggestion_id: 's-l', inventory_item_id: 12, sku: 'LOT-L', size: 'L', color: '', on_hand: 0, suggested_qty: 2 },
        { suggestion_id: 's-s', inventory_item_id: 10, sku: 'LOT-S', size: 'S', color: '', on_hand: 2, suggested_qty: 1 }
      ]
    },
    {
      product_id: DRESS,
      item_id: null,
      name: 'Lotus Dress',
      style_code: 'LOTUS',
      location_id: OTHER_STORE,
      location_name: 'Uptown',
      sentence: '',
      evidence: evidence({ months_sold: 2, receipt_days: 0 }),
      can_answer: true,
      variants: [{ suggestion_id: 's-u', inventory_item_id: 11, sku: 'LOT-M', size: 'M', color: '', on_hand: 0, suggested_qty: 2 }]
    },
    {
      product_id: null,
      item_id: 77,
      name: 'Loose Candle',
      style_code: null,
      location_id: STORE,
      location_name: 'Main',
      // What the server sends for this row. (This was a junk 'x' while the sentence was not read.)
      sentence:
        'Sold in 1 of the last 12 months and received here once, so nothing yet says it comes back. The cost is missing, so it is judged on sales instead of margin.',
      evidence: evidence({ cost: null, margin: null, sales_value: '90.00' }),
      can_answer: false,
      variants: [{ suggestion_id: 's-c', inventory_item_id: 77, sku: 'CAN', size: '', color: '', on_hand: 0, suggested_qty: 6 }]
    }
  ],
  count: 4
};

const askStyles = (): AskStyle[] => readAskStyles(ASK_BODY);

describe('paceWords (the backend pace_words steps)', () => {
  it.each([
    ['0.4286', 'about 3 a week'],
    ['0.0833', 'about one a week'],
    ['0.2857', 'about 2 a week'],
    ['1', 'about one a day'],
    ['2.6', 'about 3 a day'],
    ['0.95', 'about one a day'],
    ['0.05', 'about 2 a month'],
    ['0.03', 'about one a month'],
    ['0.01', 'less than one a month']
  ])('%s a day reads %s', (pace, words) => {
    expect(paceWords(pace)).toBe(words);
  });

  it('no rate is no words, never "0 a week"', () => {
    expect(paceWords('0')).toBeNull();
    expect(paceWords(null)).toBeNull();
    expect(paceWords('')).toBeNull();
    expect(paceWords('abc')).toBeNull();
  });
});

describe('moneyWords', () => {
  it('drops cents on whole dollars and keeps them otherwise', () => {
    expect(moneyWords('225.00')).toBe('$225');
    expect(moneyWords('12.50')).toBe('$12.50');
    expect(moneyWords('1234.00')).toBe('$1,234');
    expect(moneyWords('-2.00')).toBe('-$2');
    expect(moneyWords(null)).toBeNull();
    expect(moneyWords('x')).toBeNull();
  });
});

describe('gateSentence: every reason, as the owner reads it', () => {
  it('reorder: sold often, with the pace in the same sentence and the margin after (the prompt’s example shape)', () => {
    const v = verdict('reorder', [['sold_often', { months: 6 }]], { pace: '0.2857', margin: '40.00' });
    expect(gateSentence(v)).toBe('Sold in 6 of the last 12 months and selling about 2 a week. This order would earn about $40 of margin.');
  });

  it('reorder: received often (plural) and sold often', () => {
    const v = verdict(
      'reorder',
      [
        ['received_often', { days: 3 }],
        ['sold_often', { months: 11 }]
      ],
      { pace: '0.5714', margin: '40.00' }
    );
    expect(gateSentence(v)).toBe(
      'Received here on 3 separate days. Sold in 11 of the last 12 months and selling about 4 a week. This order would earn about $40 of margin.'
    );
  });

  it('reorder with no cost: judged on sales, and says the cost is missing', () => {
    const v = verdict(
      'reorder',
      [
        ['received_often', { days: 2 }],
        ['cost_missing', {}]
      ],
      {
        cost: null,
        margin: null,
        sales_value: '100.00',
        pace: '0.2857'
      }
    );
    expect(gateSentence(v)).toBe(
      'Received here on 2 separate days. Selling about 2 a week while in stock, and this order would bring in about $100 of sales. The cost is missing, so it is judged on sales instead of margin.'
    );
  });

  it('released by her answer: says she said it comes back', () => {
    const v = verdict('reorder', [['marked_restock', {}]], { pace: '0.4286', margin: '225.00' });
    expect(gateSentence(v)).toBe(
      'You said this style comes back. Selling about 3 a week while in stock, and this order would earn about $225 of margin.'
    );
  });

  it('marked core', () => {
    const v = verdict('reorder', [['marked_core', {}]], { pace: null, margin: '30.00' });
    expect(gateSentence(v)).toBe('You marked this style as a core item. This order would earn about $30 of margin.');
  });

  it('ask: one month, received once', () => {
    const v = verdict('ask', [['no_history', { months: 1, receipts: 1 }]]);
    expect(gateSentence(v)).toBe(
      'Sold in only one of the last 12 months and received here once, so nothing yet says it comes back. Selling about 3 a week while in stock, and this order would earn about $225 of margin.'
    );
  });

  it('ask: never received, several months', () => {
    const v = verdict('ask', [['no_history', { months: 3, receipts: 0 }]], { margin: '60.00', pace: null });
    expect(gateSentence(v)).toBe(
      'Sold in 3 of the last 12 months and never received here, so nothing yet says it comes back. This order would earn about $60 of margin.'
    );
  });

  it('hidden: looks like a one-time piece, with the thin and slow reasons (singular day, twice)', () => {
    const v = verdict('hidden', [
      ['no_history', { months: 1, receipts: 1 }],
      ['thin', { units: 2, days: 1 }],
      ['slow', { pace: '0.1818', compared_with: 'store' }]
    ]);
    expect(gateSentence(v)).toBe(
      'Sold in only one of the last 12 months and received here once. Looks like a one-time piece. Sold only twice in 1 day in stock, too little to go on. Selling about one a week while in stock, in the slower half of what sells in this store.'
    );
  });

  it('thin: once, and nothing sold', () => {
    expect(gateSentence(verdict('hidden', [['thin', { units: 1, days: 9 }]]))).toBe(
      'Sold only once in 9 days in stock, too little to go on.'
    );
    expect(gateSentence(verdict('hidden', [['thin', { units: 0, days: 3 }]]))).toBe(
      'Nothing sold in 3 days in stock, too little to go on.'
    );
    expect(gateSentence(verdict('hidden', [['thin', { units: 5, days: 10 }]]))).toBe(
      'Sold only 5 times in 10 days in stock, too little to go on.'
    );
  });

  it('hidden because she said one-time', () => {
    expect(gateSentence(verdict('hidden', [['one_time', {}]]))).toBe('You said this is a one-time piece.');
  });

  it('slow repeat: compared with its category', () => {
    const v = verdict('slow_repeat', [
      ['sold_often', { months: 5 }],
      ['slow', { pace: '0.0833', compared_with: 'category' }]
    ]);
    expect(gateSentence(v)).toBe(
      'Sold in 5 of the last 12 months. Selling about one a week while in stock, in the slower half of its category here.'
    );
  });

  it('slow repeat: below cost', () => {
    const v = verdict(
      'slow_repeat',
      [
        ['sold_often', { months: 6 }],
        ['below_cost', {}]
      ],
      { margin: '-2.00' }
    );
    expect(gateSentence(v)).toBe('Sold in 6 of the last 12 months. Priced at or under its cost, so a restock would lose money.');
  });

  it('small order, on margin and on sales', () => {
    expect(gateSentence(verdict('slow_repeat', [['small_order', { margin: '12.00', floor: '20.00' }]]))).toBe(
      'This order would earn about $12 of margin, under the $20 a restock needs.'
    );
    expect(
      gateSentence(
        verdict('hidden', [
          ['small_order', { sales: '25.50', floor: '40.00' }],
          ['cost_missing', {}]
        ])
      )
    ).toBe(
      'This order would bring in about $25.50 of sales, under the $40 a restock needs. The cost is missing, so it is judged on sales instead of margin.'
    );
  });

  it('not sold in any month', () => {
    expect(gateSentence(verdict('hidden', [['no_history', { months: 0, receipts: 0 }]]))).toBe(
      'Not sold in any of the last 12 months and never received here. Looks like a one-time piece.'
    );
  });

  it('a reason this file does not know falls back to the server’s sentence, never drops it', () => {
    const v = verdict('hidden', [['brand_new_reason', {}]], {}, 'The server says why.');
    expect(gateSentence(v)).toBe('The server says why.');
  });

  it('no verdict says nothing', () => {
    expect(gateSentence(null)).toBe('');
    expect(readGateVerdict(undefined)).toBeNull();
    expect(readGateVerdict({ pile: 'nope' })).toBeNull();
  });
});

describe('readAskStyles and the ask row', () => {
  it('reads one row per style at a store, and an item with no style cannot be answered', () => {
    const styles = askStyles();
    expect(styles.map((s) => [s.name, s.locationName, s.canAnswer])).toEqual([
      ['Rain Jacket', 'Main', true],
      ['Lotus Dress', 'Main', true],
      ['Lotus Dress', 'Uptown', true],
      ['Loose Candle', 'Main', false]
    ]);
    expect(new Set(styles.map((s) => s.key)).size).toBe(4);
  });

  it('a body that is not the ask list reads as no rows', () => {
    expect(readAskStyles(null)).toEqual([]);
    expect(readAskStyles({ styles: [{ name: '' }, 'x'] })).toEqual([]);
  });

  it('the row’s sentence', () => {
    expect(askSentence(askStyles()[0])).toBe(
      'Sold in only one of the last 12 months and received here once, so nothing yet says it comes back. Selling about 3 a week while in stock, and this order would earn about $225 of margin.'
    );
    expect(askSentence(askStyles()[3])).toBe(
      'Sold in only one of the last 12 months and received here once, so nothing yet says it comes back. Selling about 3 a week while in stock, and this order would bring in about $90 of sales. The cost is missing, so it is judged on sales instead of margin.'
    );
  });

  it('the sizes line never says sold out about a size with stock left', () => {
    const [jacket, lotus, , candle] = askStyles();
    expect(askSizesLine(jacket.variants)).toBe('5 left');
    expect(askSizesLine(lotus.variants)).toBe('Sold out in M and L · S: 2 left');
    expect(askSizesLine(candle.variants)).toBe('Sold out');
    expect(
      askSizesLine([
        { suggestionId: 'a', size: 'S', color: 'Red', sku: '', onHand: 0, suggestedQty: 1 },
        { suggestionId: 'b', size: 'M', color: 'Red', sku: '', onHand: 0, suggestedQty: 1 },
        { suggestionId: 'c', size: 'L', color: 'Red', sku: '', onHand: 0, suggestedQty: 1 }
      ])
    ).toBe('Sold out in S Red, M Red and L Red');
  });
});

describe('the summary, the counts and the footer line', () => {
  const SUMMARY = {
    location_id: null,
    gate: 'on',
    piles: { reorder: 4, ask: 1, slow_repeat: 2, hidden: 1 },
    reasons: {
      reorder: { cost_missing: 1, received_often: 3, sold_often: 3 },
      ask: { no_history: 1 },
      slow_repeat: { below_cost: 1, slow: 2, sold_often: 2 },
      hidden: { no_history: 1, slow: 1, thin: 1 }
    }
  };

  it('reads the piles and reasons', () => {
    const summary = readGateSummary(SUMMARY);
    expect(summary.on).toBe(true);
    expect(summary.piles).toEqual({ reorder: 4, ask: 1, slow_repeat: 2, hidden: 1 });
    expect(summary.reasons.hidden).toEqual({ no_history: 1, slow: 1, thin: 1 });
  });

  it('gate off, or a body that is not a summary, reads as off with nothing counted', () => {
    expect(readGateSummary({ ...SUMMARY, gate: 'off' }).on).toBe(false);
    expect(readGateSummary('<html>')).toEqual({
      on: false,
      piles: { reorder: 0, ask: 0, slow_repeat: 0, hidden: 0 },
      reasons: { reorder: {}, ask: {}, slow_repeat: {}, hidden: {} }
    });
  });

  it('section counts, singular and plural', () => {
    expect(askCountLabel(1)).toBe('1 style');
    expect(askCountLabel(35)).toBe('35 styles');
    expect(itemCountLabel(1)).toBe('1 item');
    expect(itemCountLabel(2)).toBe('2 items');
  });

  it('the footer line: nothing hidden says nothing; one and many', () => {
    expect(hiddenLine(0)).toBeNull();
    expect(hiddenLine(1)).toBe('1 sold-through item is not shown');
    expect(hiddenLine(76)).toBe('76 sold-through items are not shown');
  });

  it('why they are hidden, most first, and says one item can have more than one reason', () => {
    expect(hiddenReasonsLine({ no_history: 40, thin: 31, slow: 12, cost_missing: 9 })).toBe(
      'Why: Nothing says it comes back (40), too few sales to judge (31), selling slowly (12). An item can have more than one reason.'
    );
    expect(hiddenReasonsLine({ one_time: 3 })).toBe('Why: You said one-time (3).');
    expect(hiddenReasonsLine({})).toBeNull();
  });
});

describe('the two empty states (and the others)', () => {
  const summary = (piles: Partial<Record<'reorder' | 'ask' | 'slow_repeat' | 'hidden', number>>) =>
    readGateSummary({ gate: 'on', piles: { reorder: 0, ask: 0, slow_repeat: 0, hidden: 0, ...piles }, reasons: {} });

  it('nothing at all: nothing needs reordering today', () => {
    expect(reorderEmptyState({ filtered: false, summary: summary({}), askStyles: 0 }).title).toBe('Nothing needs reordering today');
  });

  it('only hidden items: every sold-out item looks one-time (a different fact)', () => {
    const state = reorderEmptyState({ filtered: false, summary: summary({ hidden: 76 }), askStyles: 0 });
    expect(state.title).toBe('Nothing to show: every sold-out item looks one-time');
    expect(state.title).not.toBe(reorderEmptyState({ filtered: false, summary: summary({}), askStyles: 0 }).title);
  });

  it('styles waiting for her answer', () => {
    expect(reorderEmptyState({ filtered: false, summary: summary({ ask: 1 }), askStyles: 1 }).description).toBe(
      '1 style is selling well but waiting for your answer below.'
    );
    expect(reorderEmptyState({ filtered: false, summary: summary({ ask: 9 }), askStyles: 3 }).description).toBe(
      '3 styles are selling well but waiting for your answer below.'
    );
  });

  it('slow repeats held: nothing worth reordering', () => {
    expect(reorderEmptyState({ filtered: false, summary: summary({ slow_repeat: 2, hidden: 1 }), askStyles: 0 }).title).toBe(
      'Nothing worth reordering today'
    );
  });

  it('filters win; an unknown summary claims nothing about what is held', () => {
    expect(reorderEmptyState({ filtered: true, summary: summary({ hidden: 4 }), askStyles: 0 }).title).toBe(
      'No suggestions match these filters'
    );
    expect(reorderEmptyState({ filtered: false, summary: null, askStyles: 0 }).title).toBe('Nothing to reorder');
    expect(reorderEmptyState({ filtered: false, summary: readGateSummary({ gate: 'off' }), askStyles: 0 }).title).toBe(
      'Nothing to reorder'
    );
  });
});

describe('store scope', () => {
  it('sends ?location_id= only for a uuid', () => {
    expect(gateQuery(STORE)).toBe(`location_id=${STORE}`);
    expect(gateQuery('')).toBe('');
    expect(gateQuery('main')).toBe('');
    expect(gateQuery(null)).toBe('');
  });

  it('the pile list keeps the inbox’s store and vendor filters', () => {
    expect(pileListQuery('hidden')).toBe('pile=hidden');
    expect(pileListQuery('slow_repeat', { locationId: STORE, supplierId: 'not-a-uuid' })).toBe(`pile=slow_repeat&location_id=${STORE}`);
  });
});

describe('answers and undo', () => {
  it('what each button sends', () => {
    const [jacket] = askStyles();
    expect(answerPayload(jacket, 'restock')).toEqual({ product_id: JACKET, choice: 'restock' });
    expect(answerPayload(jacket, 'one_time')).toEqual({ product_id: JACKET, choice: 'one_time' });
  });

  it('an item with no style sends nothing', () => {
    expect(answerPayload(askStyles()[3], 'restock')).toBeNull();
    expect(answerPayload({ productId: 'nope', canAnswer: true }, 'restock')).toBeNull();
  });

  it('answering removes the style at once, at every store it is listed for', () => {
    const styles = askStyles();
    const pending = withAnswer([], styles, DRESS, 'one_time');
    expect(pending).toEqual([{ productId: DRESS, choice: 'one_time', name: 'Lotus Dress', suggestions: 4, stores: 2 }]);
    expect(visibleAskStyles(styles, pending).map((s) => s.name)).toEqual(['Rain Jacket', 'Loose Candle']);
  });

  it('undo puts it back; answering again replaces the earlier answer', () => {
    const styles = askStyles();
    let pending = withAnswer([], styles, JACKET, 'restock');
    pending = withAnswer(pending, styles, JACKET, 'one_time');
    expect(pending).toHaveLength(1);
    expect(pending[0].choice).toBe('one_time');
    pending = withoutAnswer(pending, JACKET);
    expect(visibleAskStyles(styles, pending)).toHaveLength(4);
  });

  it('an unknown style changes nothing', () => {
    expect(withAnswer([], askStyles(), '00000000-0000-0000-0000-000000000000', 'restock')).toEqual([]);
  });

  it('the toast, singular and plural, one store and many', () => {
    const styles = askStyles();
    expect(answerToast(withAnswer([], styles, JACKET, 'restock')[0])).toBe(
      'Bringing back Rain Jacket. Its suggestion joins the reorder list in a moment.'
    );
    expect(answerToast(withAnswer([], styles, DRESS, 'restock')[0])).toBe(
      'Bringing back Lotus Dress. Its 4 suggestions join the reorder list in a moment. This applies at every store.'
    );
    expect(answerToast(withAnswer([], styles, JACKET, 'one_time')[0])).toBe(
      'Rain Jacket marked one-time. It will not be asked about again.'
    );
  });

  it('the undo window is a few seconds, not instant and not a minute', () => {
    expect(ANSWER_UNDO_MS).toBeGreaterThanOrEqual(4000);
    expect(ANSWER_UNDO_MS).toBeLessThanOrEqual(10000);
  });

  it('once saved, the page says the server’s own counts', () => {
    expect(answerSavedNotice({ name: 'Rain Jacket', choice: 'restock' }, { released: 1, hidden: 0 })).toBe(
      'Rain Jacket: 1 suggestion moved to the reorder list.'
    );
    expect(answerSavedNotice({ name: 'Lotus Dress', choice: 'restock' }, { released: 4, hidden: 0 })).toBe(
      'Lotus Dress: 4 suggestions moved to the reorder list.'
    );
    expect(answerSavedNotice({ name: 'Lotus Dress', choice: 'restock' }, { released: 0 })).toBe(
      'Lotus Dress saved as a repeat item. Nothing was waiting to be reordered.'
    );
    expect(answerSavedNotice({ name: 'Lotus Dress', choice: 'one_time' }, { released: 0, hidden: 4 })).toBe(
      'Lotus Dress saved as one-time; 4 suggestions hidden.'
    );
    expect(answerSavedNotice({ name: 'Lotus Dress', choice: 'one_time' }, null)).toBe('Lotus Dress saved as one-time.');
  });

  it('a failed save says so and puts the row back', () => {
    expect(answerFailedNotice({ name: 'Rain Jacket' }, 'Network error.')).toBe(
      'Your answer for Rain Jacket was not saved: Network error. It is back in the list.'
    );
  });
});

describe('page rules', () => {
  it('pages a long ask list ten at a time', () => {
    const many = Array.from({ length: 35 }, (_, i) => ({ ...askStyles()[0], key: `k${i}` }));
    expect(askPage(many, 0)).toMatchObject({ more: 25 });
    expect(askPage(many, 0).rows).toHaveLength(10);
    expect(askPage(many, 20).rows).toHaveLength(20);
    expect(askPage(many, 40)).toMatchObject({ more: 0 });
    expect(showMoreLabel(25)).toBe('Show 10 more of 25');
    expect(showMoreLabel(3)).toBe('Show 3 more of 3');
  });

  it('the sections show for an admin on the live list only', () => {
    expect(gateSectionsShown({ isAdmin: true, statuses: [], supplierId: '' })).toEqual({ shown: true, note: null });
    expect(gateSectionsShown({ isAdmin: false, statuses: [], supplierId: '' })).toEqual({ shown: false, note: null });
    expect(gateSectionsShown({ isAdmin: true, statuses: ['dismissed'], supplierId: '' }).shown).toBe(false);
    const vendor = gateSectionsShown({ isAdmin: true, statuses: [], supplierId: STORE });
    expect(vendor.shown).toBe(false);
    expect(vendor.note).toMatch(/vendor filter cleared/);
  });

  it('a backend without the gate is silent; any other failure is said', () => {
    expect(gateLoadProblem(404, 'Not found.')).toBeNull();
    expect(gateLoadProblem(500, 'Server error.')).toBe('Could not load the items held back from reordering: Server error.');
    expect(gateLoadProblem(null, 'Network error.')).toMatch(/Network error/);
  });
});
