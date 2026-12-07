import { describe, expect, it } from 'vitest';

import { baselineValue, categoryFor, confidenceFor, rationaleFromAgent, recommendationFromAgent, relativeStamp } from './fromAgent';
import { BASELINES_ONLY_PAYLOAD, MODEL_PAYLOAD, REORDER_PAYLOAD, REORDER_WHY } from './rationalePayloads.fixture';
import type { PendingRecommendation } from 'api/agent.api';

const row = (fields: Partial<PendingRecommendation> & { sector?: string }) => fields as PendingRecommendation & { sector?: string };

describe('relativeStamp', () => {
  // Local-time constructors, so the test holds in any timezone.
  const now = new Date(2026, 10, 6, 15, 0);

  it('says today, yesterday, or the date', () => {
    expect(relativeStamp(new Date(2026, 10, 6, 7, 2).toISOString(), now)).toBe('today at 7:02 AM');
    expect(relativeStamp(new Date(2026, 10, 5, 18, 40).toISOString(), now)).toBe('yesterday at 6:40 PM');
    expect(relativeStamp(new Date(2026, 10, 3, 7, 0).toISOString(), now)).toBe('Nov 3 at 7:00 AM');
  });

  it('is empty for a missing or broken timestamp', () => {
    expect(relativeStamp(null, now)).toBe('');
    expect(relativeStamp('not a date', now)).toBe('');
  });
});

describe('categoryFor', () => {
  it('prefers rec_type, then sector, then inventory', () => {
    expect(categoryFor(row({ rec_type: 'overstock_markdown', sector: 'inventory' }))).toBe('pricing');
    expect(categoryFor(row({ rec_type: null, sector: 'finance' }))).toBe('cash');
    expect(categoryFor(row({ sector: 'general' }))).toBe('inventory');
  });
});

describe('confidenceFor', () => {
  it('bands the 0..1 score', () => {
    expect(confidenceFor(0.75)).toBe('high');
    expect(confidenceFor(0.5)).toBe('medium');
    expect(confidenceFor(0.49)).toBe('low');
    expect(confidenceFor(Number.NaN)).toBe('low');
  });
});

describe('recommendationFromAgent', () => {
  it('carries the Recommendation id the chat takes, which is not the pending row id', () => {
    const card = recommendationFromAgent(
      row({
        id: 'pending-1',
        recommendation_id: 'rec-1',
        recommendation_text: 'Reorder the sweater. It sells fast.',
        generated_at: '2026-11-17T10:00:00Z'
      })
    );
    expect(card.id).toBe('pending-1');
    expect(card.recommendationId).toBe('rec-1');
  });

  it('leaves it out when the row has none, so the card cannot be attached', () => {
    const card = recommendationFromAgent(
      row({ id: 'pending-2', recommendation_text: 'Hold the line.', generated_at: '2026-11-17T10:00:00Z' })
    );
    expect(card.recommendationId).toBeUndefined();
  });
});

describe('rationaleFromAgent', () => {
  it('shows a reorder card’s why and its facts, grouped under their group names', () => {
    const detail = rationaleFromAgent(REORDER_PAYLOAD);
    expect(detail.rationale.narrative).toBe(REORDER_WHY);
    expect(detail.facts.map((fact) => [fact.group, fact.label, fact.value, fact.sub])).toEqual([
      ['Sales', 'Selling pace', 'About one a week', 'Over the 28 days it was in stock'],
      ['Sales', 'Days it was in stock', '28 days', ''],
      ['Stock', 'On hand', '0', ''],
      ['Stock', 'On order', '0', ''],
      ['Vendor', 'Delivery time', '7 days', 'A default, because no vendor is set for this item'],
      ['Result', 'Days this order covers', '17 days', '7 for delivery, 7 until the next check, and 3 of safety margin'],
      ['Result', 'Suggested order', '3', ''],
      ['Result', 'Sales this order protects', '$66', 'Over the next three weeks']
    ]);
    expect(detail.facts.map((fact) => fact.source)).toEqual([
      'sales_history',
      'sales_history',
      'inventory',
      'inventory',
      'vendor_terms',
      'cash',
      'cash',
      'cash'
    ]);
  });

  it('renders a model card as before', () => {
    const detail = rationaleFromAgent(MODEL_PAYLOAD);
    expect(detail.rationale).toEqual({ narrative: 'Socks are selling fast.', steps: [] });
    expect(detail.signalCount).toBe(1);
    expect(detail.facts).toEqual([
      { source: 'sales_history', label: 'Units Last 7 Days', value: '14', sub: 'Sales Trend' },
      { source: 'sales_history', label: 'Trend', value: 'up', sub: 'Sales Trend' },
      { source: 'inventory', label: 'Weekly Units', value: '6', sub: '56-day baseline' }
    ]);
  });

  it('falls back to the labelled baselines, in their units, and skips the unreliable one', () => {
    const detail = rationaleFromAgent(BASELINES_ONLY_PAYLOAD);
    expect(detail.facts.map((fact) => [fact.group, fact.label, fact.value])).toEqual([
      ['Sales', 'Store sales, last 28 days', '$4,210'],
      ['Stock', 'On hand when suggested', '0'],
      ['Stock', 'Days of stock when suggested', '2 days']
    ]);
    expect(detail.facts.some((fact) => fact.label.startsWith("This item's sales"))).toBe(false);
  });

  it('keeps money as money, units whole and days as days', () => {
    expect(baselineValue('sku_revenue:A', '1234.5')).toBe('$1,234.50');
    expect(baselineValue('company_revenue', '4210.00')).toBe('$4,210');
    expect(baselineValue('quantity_on_hand:A', '13.0')).toBe('13');
    expect(baselineValue('days_of_cover:A', '1.2')).toBe('1 day');
    expect(baselineValue('weekly_units', '6')).toBe('6');
  });

  it('puts no raw key or SKU in any label, even from a backend that sends no label', () => {
    const unlabelled = {
      ...BASELINES_ONLY_PAYLOAD,
      ground_truth: BASELINES_ONLY_PAYLOAD.ground_truth.map(({ label: _label, group: _group, ...baseline }) => ({
        ...baseline,
        unreliable: false
      }))
    };
    for (const payload of [REORDER_PAYLOAD, BASELINES_ONLY_PAYLOAD, unlabelled]) {
      for (const fact of rationaleFromAgent(payload).facts) {
        expect(fact.label).not.toMatch(/[_:]/);
        expect(fact.label).not.toContain('68507831');
        expect(fact.group ?? '').not.toBe('Sales history');
      }
    }
  });
});
