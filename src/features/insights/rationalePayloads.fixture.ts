// Rationale endpoint payloads for the pure tests: a reorder card as the backend
// answers after fix/reorder-rationale (the Daisy Dotts screenshot's card), and a
// model card. Plain data, no imports beyond the type.

import type { RecommendationRationale } from 'api/agent.api';

export const REORDER_WHY =
  'It has been selling about one a week over the 28 days it was in stock. You have none on hand and none on order. ' +
  'This order has to last 17 days: 7 days for delivery (a default, because no vendor is set for this item), ' +
  '7 days until stock is next checked, and 3 days of safety margin. At that pace you need 3 to get through those 17 days. ' +
  'Restocking protects about $66 of sales over the next three weeks.';

const BASELINES: RecommendationRationale['ground_truth'] = [
  {
    metric: 'company_revenue',
    baseline_value: '4210.00',
    baseline_window_days: 28,
    method: 'trailing_local_days',
    source: 'computed',
    label: 'Store sales, last 28 days',
    group: 'Sales'
  },
  {
    metric: 'sku_revenue:68507831',
    baseline_value: '0.00',
    baseline_window_days: 28,
    method: 'trailing_local_days',
    source: 'pos',
    sku: '68507831',
    label: "This item's sales, last 28 days",
    group: 'Sales',
    unreliable: true
  },
  {
    metric: 'quantity_on_hand:68507831',
    baseline_value: '0',
    baseline_window_days: null,
    method: 'point_in_time',
    source: 'erp',
    sku: '68507831',
    label: 'On hand when suggested',
    group: 'Stock'
  },
  {
    metric: 'days_of_cover:68507831',
    baseline_value: '2.40',
    baseline_window_days: null,
    method: 'point_in_time',
    source: 'erp',
    sku: '68507831',
    label: 'Days of stock when suggested',
    group: 'Stock'
  }
];

export const REORDER_PAYLOAD: RecommendationRationale = {
  recommendation_id: 'rec-reorder',
  rec_type: 'reorder',
  engine_version: 'inventory_reorder/1',
  generated_at: '2026-12-06T12:00:00Z',
  summary: { text: REORDER_WHY, source: 'computed' },
  signals: [],
  ground_truth: BASELINES,
  expected_value: null,
  learned_facts: [],
  computation: { velocity_daily: '0.1429' },
  facts: [
    { label: 'Selling pace', value: 'About one a week', note: 'Over the 28 days it was in stock', group: 'Sales' },
    { label: 'Days it was in stock', value: '28 days', note: null, group: 'Sales' },
    { label: 'On hand', value: '0', note: null, group: 'Stock' },
    { label: 'On order', value: '0', note: null, group: 'Stock' },
    { label: 'Delivery time', value: '7 days', note: 'A default, because no vendor is set for this item', group: 'Vendor' },
    {
      label: 'Days this order covers',
      value: '17 days',
      note: '7 for delivery, 7 until the next check, and 3 of safety margin',
      group: 'Result'
    },
    { label: 'Suggested order', value: '3', note: null, group: 'Result' },
    { label: 'Sales this order protects', value: '$66', note: 'Over the next three weeks', group: 'Result' }
  ]
};

/** The same card without its facts: the page falls back to the labelled baselines. */
export const BASELINES_ONLY_PAYLOAD: RecommendationRationale = { ...REORDER_PAYLOAD, facts: undefined };

export const MODEL_PAYLOAD: RecommendationRationale = {
  recommendation_id: 'rec-model',
  rec_type: 'reorder',
  engine_version: 'agent_graph/7',
  generated_at: null,
  summary: { text: 'Socks are selling fast.', source: 'model' },
  signals: [{ key: 'sales_trend', source: 'pos', cited: true, facts: { units_last_7_days: 14, trend: 'up' } }],
  ground_truth: [{ metric: 'weekly_units', baseline_value: '6', baseline_window_days: 56, method: null, source: 'inventory_status' }],
  expected_value: null,
  learned_facts: [],
  computation: null
};

/** An old card: nothing stored, nothing composed. */
export const EMPTY_PAYLOAD: RecommendationRationale = {
  ...MODEL_PAYLOAD,
  summary: null,
  signals: [],
  ground_truth: []
};
