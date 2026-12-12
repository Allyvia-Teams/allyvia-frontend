// Recurring items (R6): the switch above the one-off rule on Settings > Store rules. Pure: the component renders
// these and decides no wording.

export const RECURRING_ONLY_TITLE = 'Only flag and suggest reorders for recurring items';
export const RECURRING_ONLY_BLURB =
  'Items are one-time buys unless you tick Recurring on them. One-time buys never show as low or out of stock and get no reorder suggestions.';

/** Shown only when the company payload carries the setting (a backend without R1 does not). */
export const recurringOnlyVisible = (company: { reorder_recurring_only?: unknown } | null | undefined): boolean =>
  !!company && typeof company.reorder_recurring_only === 'boolean';

export interface RecurringOnlyPayload {
  reorder_recurring_only: boolean;
}

/** The PUT body, or null when the switch is where the server already has it. */
export const recurringOnlyPayload = (on: boolean, stored: unknown): RecurringOnlyPayload | null =>
  typeof stored === 'boolean' && stored === on ? null : { reorder_recurring_only: on };

/** The snackbar after a save. */
export const recurringOnlySaved = (on: boolean): string =>
  on ? 'Only recurring items are flagged and suggested now.' : 'Every item is flagged and suggested again.';
