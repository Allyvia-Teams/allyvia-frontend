// Order history H5, outside the import dialog: order lines with no catalog item, an order's delivery dates, and
// where a vendor's delivery time comes from. Every name and number is invented.

import { describe, expect, it } from 'vitest';

import {
  BOOKED_AHEAD_HELP,
  BOOKED_AHEAD_LABEL,
  describeDaysToDeliver,
  describeLineProgress,
  describeOrderDelivery,
  describePurchasingError,
  isOrderOnlyLine,
  lineCostDisplay,
  lineOutstanding,
  poLineLabel,
  poLineNote,
  receiptProgress,
  type PurchaseOrderLine
} from './purchasing';
import { deliveryTimeNote, deliveryTimeWords } from './vendorRules';

const itemLine = (over: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine => ({
  id: 'line-1',
  inventory_item_id: 41,
  sku: 'LWD-S',
  name: 'Linen Wrap Dress / Sage / S',
  size: 'S',
  color: 'Sage',
  qty_ordered: 2,
  qty_received: 2,
  unit_cost: '21.0000',
  landed_unit_cost: null,
  projected_landed_unit_cost: '21.0000',
  line_value: '42.0000',
  order_only: false,
  vendor_option: '',
  style_id: null,
  style_name: null,
  ...over
});

const orderOnly = (over: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine =>
  itemLine({
    inventory_item_id: null,
    order_only: true,
    sku: 'JL-1',
    name: 'Linen Wrap Dress',
    size: 'XL',
    color: 'Sage',
    vendor_option: 'Sage / XL',
    ...over
  });

describe('an order line with no catalog item', () => {
  it('an item line reads exactly as before', () => {
    expect(poLineLabel(itemLine())).toBe('LWD-S · Sage / S');
    expect(poLineLabel(itemLine({ sku: null, size: '', color: '' }))).toBe('Linen Wrap Dress / Sage / S');
    expect(poLineNote(itemLine())).toBeNull();
  });

  it('shows the vendor name, SKU, colour and size, and says it is kept on the order only', () => {
    expect(isOrderOnlyLine(orderOnly())).toBe(true);
    expect(poLineLabel(orderOnly())).toBe('Linen Wrap Dress · SKU JL-1 · Sage / XL');
    expect(poLineNote(orderOnly())).toBe('Kept on the order only');
  });

  it('names the style the owner accepted for it, when there is one', () => {
    expect(poLineNote(orderOnly({ style_id: 'p1', style_name: 'Linen Wrap Dress' }))).toBe(
      'Kept on the order only · your style: Linen Wrap Dress'
    );
  });

  it('is told by the missing item even when an older payload has no flag', () => {
    const { order_only: _flag, ...older } = orderOnly();
    expect(isOrderOnlyLine(older)).toBe(true);
    expect(poLineNote(older)).toBe('Kept on the order only');
  });

  it('is never a blank row: no SKU, no size, no colour, and even no name', () => {
    expect(poLineLabel(orderOnly({ sku: null, size: '', color: '', vendor_option: '' }))).toBe('Linen Wrap Dress');
    expect(poLineLabel(orderOnly({ sku: null, size: null, color: null, vendor_option: 'One Size' }))).toBe('Linen Wrap Dress · One Size');
    expect(poLineLabel(orderOnly({ sku: null, name: '', size: '', color: '', vendor_option: 'One Size' }))).toBe('One Size');
    expect(poLineLabel(orderOnly({ sku: null, name: '', size: '', color: '', vendor_option: '' }))).toBe('Item from the vendor file');
  });

  it('every figure a line list computes still works without an item', () => {
    const line = orderOnly();
    expect(lineOutstanding(line)).toBe(0);
    expect(receiptProgress([line, itemLine({ qty_received: 0 })])).toMatchObject({ ordered: 4, received: 2 });
    expect(describeLineProgress(line)).toBeTruthy();
    expect(lineCostDisplay(line).text).toBeTruthy();
  });

  it("shows the register's plain 409 sentence for a receive that names such a line", () => {
    const detail =
      "A line on this order has no item in your inventory. It was recorded from a vendor's file as already delivered, so there is nothing to receive.";
    expect(describePurchasingError({ response: { status: 409, data: { detail } } })).toBe(detail);
  });
});

describe("an order's delivery dates", () => {
  const order = {
    ordered_on: '2026-08-01',
    shipped_on: '2026-08-05',
    delivered_on: '2026-08-14',
    days_to_deliver: 13,
    booked_ahead: false
  };

  it('says the days from order to delivery', () => {
    expect(describeDaysToDeliver(order)).toBe('13 days');
    expect(describeDaysToDeliver({ days_to_deliver: 1 })).toBe('1 day');
    expect(describeDaysToDeliver({ days_to_deliver: 0 })).toBe('0 days');
    expect(describeDaysToDeliver({ days_to_deliver: null })).toBeNull();
    expect(describeDaysToDeliver({})).toBeNull();
  });

  it('puts what the order carries on one line in the list', () => {
    expect(describeOrderDelivery(order)).toBe('Ordered 2026-08-01 · shipped 2026-08-05 · delivered 2026-08-14 · 13 days');
    expect(describeOrderDelivery({ ...order, shipped_on: null, booked_ahead: true, days_to_deliver: 72, delivered_on: '2026-10-12' })).toBe(
      'Ordered 2026-08-01 · delivered 2026-10-12 · 72 days · booked ahead'
    );
    expect(
      describeOrderDelivery({ ordered_on: null, shipped_on: null, delivered_on: null, days_to_deliver: null, booked_ahead: false })
    ).toBeNull();
    expect(describeOrderDelivery({})).toBeNull();
  });

  it('explains the booked-ahead tick without an em dash', () => {
    expect(BOOKED_AHEAD_LABEL).toBe('Booked ahead');
    expect(BOOKED_AHEAD_HELP).toContain('left out of the delivery time');
    expect(BOOKED_AHEAD_HELP).not.toMatch(/[\u2014\u2013]/);
  });
});

describe("where a vendor's delivery time comes from", () => {
  const range = { default_lead_time_days: 9, lead_time_min_days: 5, lead_time_max_days: 9 };
  const none = { default_lead_time_days: 14, lead_time_min_days: null, lead_time_max_days: null };

  it('assumed', () => {
    expect(
      deliveryTimeWords({ ...none, lead_time_days: 14, lead_time_source: 'assumed', lead_time_samples: 0, lead_time_booked_ahead: 0 })
    ).toBe('14 days, assumed');
  });

  it('set by the owner', () => {
    expect(
      deliveryTimeWords({
        ...range,
        lead_time_days: 9,
        lead_time_source: 'supplier_stated',
        lead_time_samples: 2,
        lead_time_booked_ahead: 0
      })
    ).toBe('5 to 9 days, set by you');
  });

  it('measured, with the orders left out as booked ahead', () => {
    expect(
      deliveryTimeWords({
        ...none,
        lead_time_days: 12,
        lead_time_source: 'observed_median',
        lead_time_samples: 9,
        lead_time_booked_ahead: 3
      })
    ).toBe('12 days, measured from 9 deliveries (3 booked ahead left out)');
    expect(
      deliveryTimeWords({
        ...none,
        lead_time_days: 1,
        lead_time_source: 'observed_median',
        lead_time_samples: 3,
        lead_time_booked_ahead: 0
      })
    ).toBe('1 day, measured from 3 deliveries');
  });

  it('says "measured" only for a measured median, however many samples there are', () => {
    const stated = deliveryTimeWords({
      ...range,
      lead_time_days: 9,
      lead_time_source: 'supplier_stated',
      lead_time_samples: 2,
      lead_time_booked_ahead: 4
    });
    const assumed = deliveryTimeWords({
      ...none,
      lead_time_days: 14,
      lead_time_source: 'assumed',
      lead_time_samples: 2,
      lead_time_booked_ahead: 0
    });
    expect(stated).not.toContain('measured');
    expect(assumed).not.toContain('measured');
  });

  it('reads as R7 left it on a backend that sends no source', () => {
    expect(deliveryTimeWords(range)).toBe('5 to 9 days');
    expect(deliveryTimeWords(none)).toBe('Not set (14 days assumed)');
  });

  it('the vendor form says what reordering uses, and keeps the range the owner set', () => {
    expect(
      deliveryTimeNote({
        ...range,
        lead_time_days: 12,
        lead_time_source: 'observed_median',
        lead_time_samples: 9,
        lead_time_booked_ahead: 3
      })
    ).toBe('Reordering uses 12 days, measured from 9 deliveries (3 booked ahead left out). Your range above is kept as you set it.');
    expect(
      deliveryTimeNote({
        ...none,
        lead_time_days: 11,
        lead_time_source: 'observed_median',
        lead_time_samples: 15,
        lead_time_booked_ahead: 10
      })
    ).toBe('Reordering uses 11 days, measured from 15 deliveries (10 booked ahead left out).');
    expect(
      deliveryTimeNote({
        ...range,
        lead_time_days: 9,
        lead_time_source: 'supplier_stated',
        lead_time_samples: 2,
        lead_time_booked_ahead: 0
      })
    ).toBe('Reordering uses the range you set. 2 deliveries measured so far.');
    expect(
      deliveryTimeNote({ ...none, lead_time_days: 14, lead_time_source: 'assumed', lead_time_samples: 0, lead_time_booked_ahead: 0 })
    ).toBe('Reordering assumes 14 days until you set a range.');
    expect(deliveryTimeNote(range)).toBeNull();
    expect(deliveryTimeNote(null)).toBeNull();
  });
});
