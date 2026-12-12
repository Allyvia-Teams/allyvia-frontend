// Recurring items R7: when to order, the low-stock number and pace, as reorder.ts says them.
//
// Dates are local calendar days. "Today" is built from LOCAL fields at 00:30 and at 23:30, the two hours at which
// a UTC reading lands on a different calendar day in New York (23:30 is 04:30 UTC the next day) and in Auckland
// (00:30 is 11:30 UTC the day before). Run this file under TZ=UTC, America/New_York and Pacific/Auckland: every
// expectation must hold in all three.

import { describe, expect, it } from 'vitest';

import {
  ReorderSuggestion,
  assumedLeadTimeDetail,
  daysBetween,
  describeLeadTime,
  describeOrderBy,
  isSlowRow,
  localIsoDay,
  lowStockNumberWords,
  matrixPointNote,
  showsLowStockNumbers,
  paceChip,
  rowNotes,
  shortDay,
  urgentStockouts
} from './reorder';

/** Dec 9 2026 at a local hour and minute, whatever the process's time zone. */
const dec9 = (hour: number, minute: number) => new Date(2026, 11, 9, hour, minute);
const EARLY = dec9(0, 30);
const LATE = dec9(23, 30);

let seed = 0;
const row = (over: Partial<ReorderSuggestion> = {}): ReorderSuggestion => {
  seed += 1;
  return {
    id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(seed).padStart(12, '0')}`,
    status: 'suggested',
    name: 'Wool Beanie',
    location_id: '33333333-3333-4333-8333-333333333333',
    location_name: 'Bloomington',
    supplier_id: null,
    supplier_name: 'Faire',
    forecast_stockout_date: '2026-12-19',
    days_until_stockout: 10,
    lead_time_days: 7,
    suggested_qty: 24,
    ...over
  };
};

describe('localIsoDay and shortDay', () => {
  it('reads the calendar day from local fields at both ends of the day', () => {
    expect(localIsoDay(EARLY)).toBe('2026-12-09');
    expect(localIsoDay(LATE)).toBe('2026-12-09');
    expect(localIsoDay(new Date(2027, 0, 3, 12, 0))).toBe('2027-01-03');
  });

  it('says a day the way the card does, without a Date', () => {
    expect(shortDay('2026-12-09')).toBe('Dec 9');
    expect(shortDay('2027-01-31')).toBe('Jan 31');
    expect(shortDay('not a day')).toBe('not a day');
  });

  it('counts calendar days, across a month end and a DST change', () => {
    expect(daysBetween('2026-12-09', '2026-12-19')).toBe(10);
    expect(daysBetween('2026-12-19', '2026-12-09')).toBe(-10);
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
  });
});

describe('describeOrderBy', () => {
  for (const [label, today] of [
    ['00:30', EARLY],
    ['23:30', LATE]
  ] as const) {
    it(`a day ahead reads "Order by" (${label})`, () => {
      expect(describeOrderBy(row({ order_by_date: '2026-12-10', expected_sellout_date: '2026-12-20' }), today)).toEqual({
        headline: 'Order by Dec 10',
        tone: 'default'
      });
    });

    it(`today reads "Order today" (${label})`, () => {
      expect(describeOrderBy(row({ order_by_date: '2026-12-09', expected_sellout_date: '2026-12-19' }), today)).toEqual({
        headline: 'Order today',
        tone: 'warning'
      });
    });

    it(`a passed day says how long the shelf sits empty (${label})`, () => {
      // Sells out Dec 12, delivery takes 7: an order today lands Dec 16, 4 days after.
      expect(describeOrderBy(row({ order_by_date: '2026-12-02', expected_sellout_date: '2026-12-12', lead_time_days: 7 }), today)).toEqual({
        headline: 'Order now: new stock would arrive about 4 days after the shelf is empty',
        tone: 'error'
      });
    });
  }

  it('says 1 day, and says 0 days the way the engine does (the order-by day keeps the safety days)', () => {
    expect(
      describeOrderBy(row({ order_by_date: '2026-12-08', expected_sellout_date: '2026-12-15', lead_time_days: 7 }), EARLY)?.headline
    ).toBe('Order now: new stock would arrive about 1 day after the shelf is empty');
    expect(
      describeOrderBy(row({ order_by_date: '2026-12-08', expected_sellout_date: '2026-12-17', lead_time_days: 7 }), LATE)?.headline
    ).toBe('Order now: new stock would arrive about 0 days after the shelf is empty');
  });

  it('falls back to the stockout date, and to a bare "Order now" without one', () => {
    expect(
      describeOrderBy(row({ order_by_date: '2026-12-01', forecast_stockout_date: '2026-12-11', lead_time_days: 7 }), EARLY)?.headline
    ).toBe('Order now: new stock would arrive about 5 days after the shelf is empty');
    expect(describeOrderBy(row({ order_by_date: '2026-12-01', forecast_stockout_date: null, lead_time_days: 7 }), EARLY)).toEqual({
      headline: 'Order now',
      tone: 'error'
    });
  });

  it('is null without a day to order by (the switch is off, or nothing sells)', () => {
    expect(describeOrderBy(row(), EARLY)).toBeNull();
    expect(describeOrderBy(row({ order_by_date: null }), EARLY)).toBeNull();
    expect(describeOrderBy(row({ order_by_date: '12/09/2026' }), EARLY)).toBeNull();
  });
});

describe('lowStockNumberWords', () => {
  it('a reorder row: typed wins, else the worked-out number, else none', () => {
    expect(lowStockNumberWords({ low_stock_point: 15, current_reorder_point: null })).toBe('15 (worked out)');
    expect(lowStockNumberWords({ low_stock_point: 15, current_reorder_point: 4 })).toBe('4 (typed)');
    expect(lowStockNumberWords({ low_stock_point: null, current_reorder_point: null })).toBe('No number yet');
    expect(lowStockNumberWords({ low_stock_point: null })).toBe('No number yet');
  });

  it('an item row: the server says where the number came from', () => {
    expect(lowStockNumberWords({ low_stock_point: 15, low_stock_point_source: 'derived' })).toBe('15 (worked out)');
    expect(lowStockNumberWords({ low_stock_point: 4, low_stock_point_source: 'typed' })).toBe('4 (typed)');
    expect(lowStockNumberWords({ low_stock_point: null, low_stock_point_source: 'none' })).toBe('No number yet');
    expect(lowStockNumberWords({ low_stock_point: 1200, low_stock_point_source: 'derived' })).toBe('1200 (worked out)');
  });

  it('is null when the row carries no number at all (the switch is off)', () => {
    expect(lowStockNumberWords({ current_reorder_point: 4 })).toBeNull();
    expect(lowStockNumberWords({})).toBeNull();
  });
});

describe('paceChip, isSlowRow and rowNotes', () => {
  it('names only fast and slow', () => {
    expect(paceChip({ pace: 'fast' })).toBe('Fast seller');
    expect(paceChip({ pace: 'slow' })).toBe('Slow mover');
    expect(paceChip({ pace: 'steady' })).toBeNull();
    expect(paceChip({ pace: 'unknown' })).toBeNull();
    expect(paceChip({})).toBeNull();
    expect(isSlowRow({ pace: 'slow' })).toBe(true);
    expect(isSlowRow({ pace: 'fast' })).toBe(false);
  });

  it('keeps each note as its own line and drops blanks', () => {
    expect(rowNotes({ notes: ['One.', ' ', 'Two.'] })).toEqual(['One.', 'Two.']);
    expect(rowNotes({})).toEqual([]);
  });
});

describe('describeLeadTime, not confirmed', () => {
  const base = { lead_time_source: 'supplier_stated', lead_time_days: 14, supplier_name: 'Northwind', lead_time_observations: [] };

  it('says the days are assumed when no delivery time is set', () => {
    const reading = describeLeadTime({ ...base, lead_time_confirmed: false });
    expect(reading.label).toBe('Assumed');
    expect(reading.detail).toBe('No delivery time set for this vendor, so 14 days is assumed.');
    expect(reading.isLeadTime).toBe(true);
  });

  it('keeps the vendor wording when the range is set, and when the key is absent (switch off)', () => {
    expect(describeLeadTime({ ...base, lead_time_confirmed: true }).label).toBe("Vendor's own figure");
    expect(describeLeadTime(base).label).toBe("Vendor's own figure");
    expect(describeLeadTime({ ...base, lead_time_source: 'observed_median', lead_time_confirmed: true }).label).toBe('Measured');
  });

  it('says the figure it was given', () => {
    expect(assumedLeadTimeDetail(9)).toBe('No delivery time set for this vendor, so 9 days is assumed.');
    expect(assumedLeadTimeDetail(1)).toBe('No delivery time set for this vendor, so 1 day is assumed.');
  });
});

describe('urgentStockouts ordering', () => {
  it("without order-by days, keeps the server order (today's rule)", () => {
    const a = row({ name: 'A', forecast_stockout_date: '2026-12-11', days_until_stockout: 2 });
    const b = row({ name: 'B', forecast_stockout_date: '2026-12-12', days_until_stockout: 3, lead_time_days: 20 });
    expect(urgentStockouts([a, b]).map((entry) => entry.suggestion.name)).toEqual(['A', 'B']);
  });

  it('with order-by days, the sooner the order must go in, the higher; rows without one last', () => {
    const a = row({ name: 'A', days_until_stockout: 2, order_by_date: '2026-12-06' });
    const b = row({ name: 'B', days_until_stockout: 3, lead_time_days: 20, order_by_date: '2026-11-20' });
    const c = row({ name: 'C', days_until_stockout: 4 });
    const d = row({ name: 'D', days_until_stockout: 5, order_by_date: '2026-12-06' });
    expect(urgentStockouts([a, b, c, d]).map((entry) => entry.suggestion.name)).toEqual(['B', 'A', 'D', 'C']);
  });

  it('still leaves out the calm rows', () => {
    const calm = row({ name: 'Calm', days_until_stockout: 40, order_by_date: '2026-12-01' });
    const none = row({ name: 'None', forecast_stockout_date: null, days_until_stockout: null, order_by_date: '2026-12-01' });
    expect(urgentStockouts([calm, none])).toEqual([]);
  });
});

describe('the matrix tooltip and the Items grid column', () => {
  it("names the low-stock number while the variant carries it, else today's reorder point", () => {
    expect(matrixPointNote({ reorder_point: null, low_stock_point: 15, low_stock_point_source: 'derived' })).toBe(
      ' · low-stock number 15 (worked out)'
    );
    expect(matrixPointNote({ reorder_point: 4, low_stock_point: 4, low_stock_point_source: 'typed' })).toBe(
      ' · low-stock number 4 (typed)'
    );
    expect(matrixPointNote({ reorder_point: null, low_stock_point: null, low_stock_point_source: 'none' })).toBe(
      ' · low-stock number No number yet'
    );
    expect(matrixPointNote({ reorder_point: 4 })).toBe(' · reorder at 4');
    expect(matrixPointNote({ reorder_point: null })).toBe('');
  });

  it('shows the column only while a row carries the source', () => {
    expect(showsLowStockNumbers([{ id: 1 }, { id: 2, low_stock_point: null, low_stock_point_source: 'none' }])).toBe(true);
    expect(showsLowStockNumbers([{ id: 1, reorder_point: 4 }])).toBe(false);
    expect(showsLowStockNumbers([])).toBe(false);
  });
});
