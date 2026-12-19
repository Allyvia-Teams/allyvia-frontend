// The recurring switch on and nothing ticked yet (Daisy Dotts, December 2026): the "Bring it back?" questions are
// the only thing the owner can act on. These are the pure rules behind that screen: the ask row's sentence, the
// questions counted as things to do, the Today tab's title and empty line, and the Stock strip's empty state.
//
// A store with the switch off passes `null` questions and a summary that is off: every rule then returns what it
// returned before, which the "switch off" cases pin.
import { describe, expect, it } from 'vitest';

import { CANDIDATES_BANNER, nothingTickedYet, readRecurringSummary, recurringLine, stockoutEmpty } from './recurring';
import {
  ASK_BLURB,
  ASK_BLURB_NOT_RECURRING,
  GateVerdict,
  NOT_RECURRING_LEAD,
  TODAY_EMPTY,
  TODAY_QUESTIONS_LINK,
  askBlurb,
  askSentence,
  askedAsNotRecurring,
  gateSentence,
  inboxOpensForQuestions,
  inboxSectionTitle,
  questionsLabel,
  readAskStyles,
  readGateVerdict,
  thingsToDo,
  todayEmptyLine
} from './reorderGate';

const STORE = 'a1b00c79-e372-452d-a2cb-97da70240bc5';
const EM_DASH = '\u2014';

const evidence = (over: Record<string, unknown> = {}) => ({
  cost: '18.00',
  pace: '0.2857',
  price: '48.00',
  margin: '180.00',
  sales_value: null,
  months_sold: 10,
  variant_months_sold: 6,
  receipt_days: 1,
  suggested_qty: 6,
  ...over
});

const ask = (sentence: string, ev: Record<string, unknown> = {}) =>
  readAskStyles({
    styles: [
      {
        product_id: 'c0427ebe-ab46-4542-9420-951b1e2064e1',
        name: 'Indiana Mineral Sweatshirts',
        style_code: 'IMS',
        location_id: STORE,
        location_name: 'Main',
        sentence,
        evidence: evidence(ev),
        can_answer: true,
        variants: []
      }
    ]
  })[0];

describe('the ask row’s lead comes from the server’s sentence (the ask route sends no reasons)', () => {
  it('a steady seller that is not ticked: not on the list, and never "nothing yet says it comes back"', () => {
    const said = askSentence(ask('Not on your recurring list yet. Sold in 10 of the last 12 months.'));
    expect(said).toBe(
      'Not on your recurring list yet. Sold in 10 of the last 12 months. Selling about 2 a week while in stock, and this order would earn about $180 of margin.'
    );
    expect(said).not.toContain('nothing yet says it comes back');
  });

  it('an unticked style with no history keeps both sentences, the second in this file’s words', () => {
    expect(
      askSentence(
        ask('Not on your recurring list yet. Sold in 0 of the last 12 months and received here once, so nothing yet says it comes back.', {
          months_sold: 0,
          pace: '0.4286'
        })
      )
    ).toBe(
      'Not on your recurring list yet. Not sold in any of the last 12 months and received here once, so nothing yet says it comes back. Selling about 3 a week while in stock, and this order would earn about $180 of margin.'
    );
  });

  it('other repeat evidence is the server’s sentence, unchanged', () => {
    expect(askSentence(ask('Not on your recurring list yet. Received here on 3 separate days.', { months_sold: 2, receipt_days: 3 }))).toBe(
      'Not on your recurring list yet. Received here on 3 separate days. Selling about 2 a week while in stock, and this order would earn about $180 of margin.'
    );
  });

  it('the cost sentence is said once, last, wherever the server put it', () => {
    const said = askSentence(
      ask(
        'Not on your recurring list yet. Sold in 10 of the last 12 months. The cost is missing, so it is judged on sales instead of margin.',
        {
          cost: null,
          margin: null,
          sales_value: '288.00'
        }
      )
    );
    expect(said).toBe(
      'Not on your recurring list yet. Sold in 10 of the last 12 months. Selling about 2 a week while in stock, and this order would bring in about $288 of sales. The cost is missing, so it is judged on sales instead of margin.'
    );
    expect(said.match(/The cost is missing/g)).toHaveLength(1);
  });

  it('a full stop inside a number does not cut the server’s sentence', () => {
    expect(askSentence(ask('Priced at $12.50 today. Sold in 10 of the last 12 months.', { pace: null, margin: null }))).toBe(
      'Priced at $12.50 today. Sold in 10 of the last 12 months.'
    );
  });

  it('with no sentence at all, the evidence decides, and most months sold is never "nothing yet"', () => {
    expect(askSentence(ask(''))).toBe(
      'Sold in 10 of the last 12 months. Selling about 2 a week while in stock, and this order would earn about $180 of margin.'
    );
    expect(askSentence(ask('', { months_sold: 1, receipt_days: 3 }))).toContain(
      'Received here on 3 separate days. Sold in only one of the last 12 months.'
    );
    expect(askSentence(ask('', { months_sold: 1 }))).toContain(
      'Sold in only one of the last 12 months and received here once, so nothing yet says it comes back.'
    );
  });

  it('the switch off: an ask row reads as it did before', () => {
    const row = ask('Sold in 1 of the last 12 months and received here once, so nothing yet says it comes back.', {
      months_sold: 1,
      pace: '0.4286',
      margin: '225.00'
    });
    expect(askSentence(row)).toBe(
      'Sold in only one of the last 12 months and received here once, so nothing yet says it comes back. Selling about 3 a week while in stock, and this order would earn about $225 of margin.'
    );
    expect(askedAsNotRecurring(row)).toBe(false);
    expect(askBlurb([row])).toBe(ASK_BLURB);
  });

  it('the blurb says why they are asked when they are not on the recurring list', () => {
    const row = ask('Not on your recurring list yet. Sold in 10 of the last 12 months.');
    expect(askedAsNotRecurring(row)).toBe(true);
    expect(askBlurb([row])).toBe(ASK_BLURB_NOT_RECURRING);
    expect(ASK_BLURB_NOT_RECURRING).not.toContain('nothing yet says');
  });
});

describe('gateSentence knows not_recurring', () => {
  const verdict = (reasons: Array<[string, Record<string, unknown>]>, sentence = '') =>
    readGateVerdict({
      pile: 'ask',
      sentence,
      reasons: reasons.map(([key, params]) => ({ key, params })),
      evidence: evidence()
    }) as GateVerdict;

  it('gives it its own lead sentence, then the reason the gate found', () => {
    expect(
      gateSentence(
        verdict([
          ['not_recurring', {}],
          ['sold_often', { months: 10 }]
        ])
      )
    ).toBe(
      `${NOT_RECURRING_LEAD} Sold in 10 of the last 12 months and selling about 2 a week. This order would earn about $180 of margin.`
    );
  });

  it('is a known reason: the server’s sentence is not used in its place', () => {
    expect(gateSentence(verdict([['not_recurring', {}]], 'The server says why.'))).not.toBe('The server says why.');
  });
});

describe('questions are things to do', () => {
  it('the header count adds the questions waiting to the cards', () => {
    expect(thingsToDo(0, 10)).toBe(10);
    expect(thingsToDo(3, 10)).toBe(13);
  });

  it('the switch off (null questions): the count is the cards, as before', () => {
    expect(thingsToDo(3, null)).toBe(3);
    expect(thingsToDo(0, null)).toBe(0);
    expect(thingsToDo(0, undefined)).toBe(0);
  });

  it('never counts while the cards are unknown', () => {
    expect(thingsToDo(null, 10)).toBeNull();
  });

  it('the section title carries the questions', () => {
    expect(inboxSectionTitle(0, 10)).toBe('Reorder suggestions (0), 10 questions');
    expect(inboxSectionTitle(4, 1)).toBe('Reorder suggestions (4), 1 question');
    expect(inboxSectionTitle(null, 10)).toBe('Reorder suggestions, 10 questions');
    expect(questionsLabel(1)).toBe('1 question');
  });

  it('the switch off, or no question waiting: the title is the old one', () => {
    expect(inboxSectionTitle(0, null)).toBe('All reorder suggestions (0)');
    expect(inboxSectionTitle(7, null)).toBe('All reorder suggestions (7)');
    expect(inboxSectionTitle(null, null)).toBe('All reorder suggestions');
    expect(inboxSectionTitle(7, 0)).toBe('All reorder suggestions (7)');
  });

  it('the section opens by itself only with questions and no suggestions', () => {
    expect(inboxOpensForQuestions(0, 10)).toBe(true);
    expect(inboxOpensForQuestions(2, 10)).toBe(false);
    expect(inboxOpensForQuestions(null, 10)).toBe(false);
    expect(inboxOpensForQuestions(0, 0)).toBe(false);
    expect(inboxOpensForQuestions(0, null)).toBe(false);
  });

  it('with no cards, Today says the questions are waiting below', () => {
    expect(todayEmptyLine(10)).toBe(
      'Nothing to reorder right now, but 10 questions about bringing a style back are waiting for your answer below.'
    );
    expect(todayEmptyLine(1)).toBe(
      'Nothing to reorder right now, but 1 question about bringing a style back is waiting for your answer below.'
    );
  });

  it('the switch off, or no question: the old empty line', () => {
    expect(TODAY_EMPTY).toBe('No inventory recommendations right now.');
    expect(todayEmptyLine(null)).toBe(TODAY_EMPTY);
    expect(todayEmptyLine(0)).toBe(TODAY_EMPTY);
  });
});

describe('the Stock strip with nothing to show', () => {
  const summary = (over: Record<string, unknown> = {}) =>
    readRecurringSummary({
      enabled: true,
      styles: 0,
      items: 0,
      candidates: [{ product_id: 'p1', name: 'Indiana Mineral Sweatshirts', basis: 'sales', months_sold: 10 }],
      ...over
    });

  it('the switch on and nothing ticked: the recurring wording and "Pick your recurring items", not the nightly run', () => {
    const empty = stockoutEmpty(0, summary());
    expect(empty.description).toBe(recurringLine({ enabled: true, styles: 0, items: 0 }));
    expect(empty.description).toBe(
      'No items are marked recurring yet, so there is nothing to suggest. Tick Recurring on the items you keep in stock.'
    );
    expect(empty.title).toBe('No recurring items yet');
    expect(empty.pick).toBe(true);
    expect(CANDIDATES_BANNER).toBe('Pick your recurring items');
    expect(`${empty.title} ${empty.description}`).not.toContain('nightly');
  });

  it('with nothing to pick from, the button is not offered', () => {
    expect(stockoutEmpty(0, summary({ candidates: [] })).pick).toBe(false);
  });

  it('the switch off: the nightly-run line, as before', () => {
    const before = {
      title: 'No reorder suggestions yet',
      description: 'The nightly run writes these. You can also regenerate them on demand from the reorder inbox.',
      pick: false
    };
    expect(stockoutEmpty(0, summary({ enabled: false }))).toEqual(before);
    expect(stockoutEmpty(0, null)).toEqual(before);
    expect(stockoutEmpty(0, undefined)).toEqual(before);
  });

  it('the switch on with something ticked and no suggestion yet: still the nightly-run line', () => {
    expect(stockoutEmpty(0, summary({ styles: 3 })).title).toBe('No reorder suggestions yet');
    expect(nothingTickedYet(summary({ styles: 3 }))).toBe(false);
    expect(nothingTickedYet(summary({ items: 1 }))).toBe(false);
    expect(nothingTickedYet(summary())).toBe(true);
    expect(nothingTickedYet(null)).toBe(false);
  });

  it('live suggestions and none close: the calm sentence, as before', () => {
    expect(stockoutEmpty(1, summary()).description).toContain('None of the 1 live suggestion is inside twice its restock time.');
    expect(stockoutEmpty(4, null).title).toBe('Nothing is running out soon');
    expect(stockoutEmpty(4, null).pick).toBe(false);
  });
});

describe('no em dashes in anything new the owner reads', () => {
  it.each([
    NOT_RECURRING_LEAD,
    ASK_BLURB_NOT_RECURRING,
    TODAY_QUESTIONS_LINK,
    todayEmptyLine(10),
    todayEmptyLine(1),
    inboxSectionTitle(0, 10),
    inboxSectionTitle(null, 1),
    stockoutEmpty(0, readRecurringSummary({ enabled: true, styles: 0, items: 0, candidates: [] })).title,
    stockoutEmpty(0, readRecurringSummary({ enabled: true, styles: 0, items: 0, candidates: [] })).description,
    askSentence(ask('Not on your recurring list yet. Sold in 10 of the last 12 months.'))
  ])('%s', (said) => {
    expect(said).not.toContain(EM_DASH);
    expect(said).not.toContain('\u2013');
  });
});
