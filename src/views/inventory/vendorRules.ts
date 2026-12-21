// views/inventory/vendorRules.ts
//
// The rules an owner has agreed with a vendor, as pure functions (owner trust T5). The backend field
// names stay `Supplier.*`; only what the owner reads says "vendor".
//
// Numbers are numbers because the planner does arithmetic on them (design 4.2). An empty field is
// "not set" and travels as null; a typed 0 stays 0. The two are different facts.

export type ReorderPolicy = 'unknown' | 'anytime' | 'seasonal';

/** The six fields T4 added to a supplier. `min_order_value` is a decimal STRING on the wire. */
export interface VendorRulesFields {
  description: string;
  min_order_units: number | null;
  min_order_value: string | number | null;
  reorder_policy: ReorderPolicy;
  order_ahead_days: number | null;
  season_cover_days: number | null;
}

/** Everything is text while it is being typed. */
export interface VendorRulesDraft {
  description: string;
  min_order_units: string;
  min_order_value: string;
  reorder_policy: ReorderPolicy;
  order_ahead_days: string;
  season_cover_days: string;
}

export type VendorRulesPayload = VendorRulesFields & { min_order_value: string | null };

export const REORDER_POLICY_OPTIONS: ReadonlyArray<{ value: ReorderPolicy; label: string }> = [
  { value: 'unknown', label: 'Not sure' },
  { value: 'anytime', label: 'Any time' },
  { value: 'seasonal', label: 'One order per season' }
];

// The backend's ceilings (purchasing_serializers.py): two years of days, a 32-bit unit count, and a
// 12-digit decimal with two places.
const MAX_DAYS = 730;
const MAX_UNITS = 2_147_483_647;
const VALUE_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;

export const emptyRulesDraft = (): VendorRulesDraft => ({
  description: '',
  min_order_units: '',
  min_order_value: '',
  reorder_policy: 'unknown',
  order_ahead_days: '',
  season_cover_days: ''
});

const asText = (value: string | number | null | undefined): string => (value === null || value === undefined ? '' : String(value));

export const rulesDraftFrom = (supplier: Partial<VendorRulesFields>): VendorRulesDraft => ({
  description: supplier.description ?? '',
  min_order_units: asText(supplier.min_order_units),
  min_order_value: asText(supplier.min_order_value),
  reorder_policy: supplier.reorder_policy ?? 'unknown',
  order_ahead_days: asText(supplier.order_ahead_days),
  season_cover_days: asText(supplier.season_cover_days)
});

const wholeNumberError = (raw: string, max: number, label: string): string | null => {
  const text = raw.trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return `${label}: whole number, zero or more`;
  if (Number(text) > max) return `${label}: at most ${max.toLocaleString('en-US')}`;
  return null;
};

export type VendorRulesErrors = Partial<Record<'min_order_units' | 'min_order_value' | 'order_ahead_days' | 'season_cover_days', string>>;

export const rulesErrors = (draft: VendorRulesDraft): VendorRulesErrors => {
  const errors: VendorRulesErrors = {};
  const units = wholeNumberError(draft.min_order_units, MAX_UNITS, 'Units');
  if (units) errors.min_order_units = units;
  const ahead = wholeNumberError(draft.order_ahead_days, MAX_DAYS, 'Days');
  if (ahead) errors.order_ahead_days = ahead;
  const cover = wholeNumberError(draft.season_cover_days, MAX_DAYS, 'Days');
  if (cover) errors.season_cover_days = cover;
  const value = draft.min_order_value.trim();
  if (value !== '' && !VALUE_PATTERN.test(value)) errors.min_order_value = 'Amount, zero or more, up to two decimals';
  return errors;
};

const nullable = (raw: string): number | null => (raw.trim() === '' ? null : Number(raw.trim()));

/** The six fields for a create or a PATCH. Throws on an invalid draft: callers gate on `rulesErrors`. */
export const toPayload = (draft: VendorRulesDraft): VendorRulesPayload => {
  if (Object.keys(rulesErrors(draft)).length > 0) throw new Error('Vendor rules are not valid');
  const value = draft.min_order_value.trim();
  return {
    description: draft.description.trim(),
    min_order_units: nullable(draft.min_order_units),
    min_order_value: value === '' ? null : value,
    reorder_policy: draft.reorder_policy,
    order_ahead_days: nullable(draft.order_ahead_days),
    season_cover_days: nullable(draft.season_cover_days)
  };
};

const positive = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const dollars = (n: number): string => {
  const text = n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  // 2,500.5 reads as money only with both places.
  return `$${/\.\d$/.test(text) ? `${text}0` : text}`;
};

/** One short line for the vendors table, or '' when nothing is set. Zero is not a rule. */
export const rulesSummary = (supplier: Partial<VendorRulesFields>): string => {
  const parts: string[] = [];
  const units = positive(supplier.min_order_units);
  const value = positive(supplier.min_order_value);
  if (units !== null && value !== null) parts.push(`Min ${plural(units, 'unit', 'units')} and ${dollars(value)}.`);
  else if (units !== null) parts.push(`Min ${plural(units, 'unit', 'units')}.`);
  else if (value !== null) parts.push(`Min ${dollars(value)}.`);
  if (supplier.reorder_policy === 'seasonal') parts.push('One order per season.');
  if (supplier.reorder_policy === 'anytime') parts.push('Reorder any time.');
  const ahead = positive(supplier.order_ahead_days);
  if (ahead !== null) parts.push(`Order ${plural(ahead, 'day', 'days')} ahead.`);
  const cover = positive(supplier.season_cover_days);
  if (cover !== null) parts.push(`One order lasts ${plural(cover, 'day', 'days')}.`);
  return parts.join(' ');
};

// ---------------------------------------------------------------------------
// Delivery time, as a range (recurring items R3 backend, R7 screen)
// ---------------------------------------------------------------------------
//
// "Usually arrives in [min] to [max] days". The reorder engine uses the slow end, so an order goes in early enough
// for the slow delivery; saving a range also makes the server write the old single figure from the max. Both ends
// or neither. A vendor with no range is not confirmed: the engine still uses the stored single figure (14 unless
// somebody typed another), and every surface says it is assumed.

/** The two range fields on a supplier response. Absent on a backend before R3. */
export interface LeadRangeFields {
  default_lead_time_days?: number | null;
  lead_time_min_days?: number | null;
  lead_time_max_days?: number | null;
}

export const LEAD_RANGE_LABEL = 'Usually arrives in';
export const LEAD_RANGE_HELP = 'We order early enough for the longer end. Real deliveries refine this once three have arrived.';
export const LEAD_RANGE_COLUMN = 'Delivery time';
export const LEAD_RANGE_CAPTION =
  'Delivery time feeds the reorder engine. It orders for the longer end, and uses the measured median once three deliveries have arrived.';

/** The most days the form accepts at either end. */
export const MAX_LEAD_DAYS = 365;

/** The form's text for the two ends. */
export const leadRangeDraftFrom = (supplier: LeadRangeFields | null | undefined): { min: string; max: string } => ({
  min: asText(supplier?.lead_time_min_days),
  max: asText(supplier?.lead_time_max_days)
});

const leadEndError = (text: string): string | null => {
  if (!/^\d+$/.test(text)) return 'Whole days, zero or more';
  if (Number(text) > MAX_LEAD_DAYS) return `At most ${MAX_LEAD_DAYS} days`;
  return null;
};

/** Why the range cannot be saved, or null. Blank at both ends is fine: it clears the range. */
export const leadRangeError = (min: string, max: string): string | null => {
  const low = min.trim();
  const high = max.trim();
  if (low === '' && high === '') return null;
  if (low === '' || high === '') return 'Give both ends, or leave both blank';
  const endError = leadEndError(low) ?? leadEndError(high);
  if (endError) return endError;
  if (Number(low) > Number(high)) return 'The first number cannot be above the second';
  return null;
};

/** The two fields for a create or a PATCH. Throws on an invalid range: callers gate on `leadRangeError`. */
export const leadRangePayload = (min: string, max: string): { lead_time_min_days: number | null; lead_time_max_days: number | null } => {
  if (leadRangeError(min, max) !== null) throw new Error('Delivery time is not valid');
  const low = min.trim();
  const high = max.trim();
  if (low === '') return { lead_time_min_days: null, lead_time_max_days: null };
  return { lead_time_min_days: Number(low), lead_time_max_days: Number(high) };
};

const days = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'day' : 'days'}`;

const wholeDays = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

/**
 * The vendors table's cell: `5 to 9 days`, `7 days` when both ends are equal, `Not set (14 days assumed)` with no
 * range. The assumed figure is the vendor's own stored one, which is what the engine uses and what the reorder card
 * prints: 14 for every vendor nobody typed. A backend before R3 sends no range keys, and the cell then reads as it
 * did before (`14 days`).
 */
export const leadRangeWords = (supplier: LeadRangeFields): string => {
  const stated = wholeDays(supplier.default_lead_time_days) ?? 14;
  if (!('lead_time_min_days' in supplier) && !('lead_time_max_days' in supplier)) return days(stated);
  const low = wholeDays(supplier.lead_time_min_days);
  const high = wholeDays(supplier.lead_time_max_days);
  if (low === null || high === null) return `Not set (${days(stated)} assumed)`;
  if (low === high) return days(high);
  return `${low.toLocaleString('en-US')} to ${days(high)}`;
};

// ---------------------------------------------------------------------------
// Delivery time and where it comes from (order history H4)
// ---------------------------------------------------------------------------
//
// R7 above shows the range the owner typed. Since H4 the supplier response also says which delivery time the reorder
// engine really uses and why: measured from real deliveries, the owner's range, or an assumed figure. This extends
// `leadRangeWords` with that source rather than replacing it: the range wording is still R7's.

export interface DeliveryTimeFields extends LeadRangeFields {
  lead_time_days?: number;
  lead_time_source?: 'observed_median' | 'supplier_stated' | 'assumed' | string;
  lead_time_samples?: number;
  lead_time_booked_ahead?: number;
}

const deliveries = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'delivery' : 'deliveries'}`;

const leftOut = (supplier: DeliveryTimeFields): string => {
  const booked = wholeDays(supplier.lead_time_booked_ahead) ?? 0;
  return booked > 0 ? ` (${booked.toLocaleString('en-US')} booked ahead left out)` : '';
};

/**
 * The vendors table's cell, with the source: `12 days, measured from 9 deliveries (3 booked ahead left out)`,
 * `5 to 9 days, set by you`, or `14 days, assumed`. "Measured" is said only for a measured median. A backend before
 * H4 sends no source, and the cell then reads exactly as R7 left it.
 */
export const deliveryTimeWords = (supplier: DeliveryTimeFields): string => {
  const source = supplier.lead_time_source;
  const used = wholeDays(supplier.lead_time_days);
  if (source === 'observed_median' && used !== null) {
    return `${days(used)}, measured from ${deliveries(wholeDays(supplier.lead_time_samples) ?? 0)}${leftOut(supplier)}`;
  }
  if (source === 'supplier_stated') return `${leadRangeWords(supplier)}, set by you`;
  if (source === 'assumed') return `${days(used ?? wholeDays(supplier.default_lead_time_days) ?? 14)}, assumed`;
  return leadRangeWords(supplier);
};

/**
 * One sentence for the vendor form, under the range the owner types: what the reorder engine uses today. Null on a
 * backend before H4, and for a new vendor.
 */
export const deliveryTimeNote = (supplier: DeliveryTimeFields | null | undefined): string | null => {
  if (!supplier || !supplier.lead_time_source) return null;
  const used = wholeDays(supplier.lead_time_days);
  const samples = wholeDays(supplier.lead_time_samples) ?? 0;
  if (supplier.lead_time_source === 'observed_median' && used !== null) {
    const hasRange = wholeDays(supplier.lead_time_min_days) !== null || wholeDays(supplier.lead_time_max_days) !== null;
    const measured = `Reordering uses ${days(used)}, measured from ${deliveries(samples)}${leftOut(supplier)}.`;
    return hasRange ? `${measured} Your range above is kept as you set it.` : measured;
  }
  const soFar =
    samples > 0
      ? ` ${deliveries(samples)} measured so far${leftOut(supplier)}.`
      : leftOut(supplier)
        ? ` No delivery measured yet${leftOut(supplier)}.`
        : '';
  if (supplier.lead_time_source === 'supplier_stated') return `Reordering uses the range you set.${soFar}`;
  if (supplier.lead_time_source === 'assumed' && used !== null) return `Reordering assumes ${days(used)} until you set a range.${soFar}`;
  return null;
};
