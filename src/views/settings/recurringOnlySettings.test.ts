// Recurring items R6: the switch above the one-off rule on Settings > Store rules.
import { describe, expect, it } from 'vitest';

import {
  RECURRING_ONLY_BLURB,
  RECURRING_ONLY_TITLE,
  recurringOnlyPayload,
  recurringOnlySaved,
  recurringOnlyVisible
} from './recurringOnlySettings';

describe('the recurring switch', () => {
  it('reads exactly as R6 words it, with no dashes', () => {
    expect(RECURRING_ONLY_TITLE).toBe('Only flag and suggest reorders for recurring items');
    expect(RECURRING_ONLY_BLURB).toBe(
      'Items are one-time buys unless you tick Recurring on them. One-time buys never show as low or out of stock and get no reorder suggestions.'
    );
    expect(`${RECURRING_ONLY_TITLE} ${RECURRING_ONLY_BLURB}`).not.toMatch(/—|–/);
  });

  it('shows only when the company payload carries the setting', () => {
    expect(recurringOnlyVisible(null)).toBe(false);
    expect(recurringOnlyVisible({})).toBe(false);
    expect(recurringOnlyVisible({ reorder_recurring_only: false })).toBe(true);
  });

  it('sends the one key, and nothing when the switch is where the server has it', () => {
    expect(recurringOnlyPayload(true, false)).toEqual({ reorder_recurring_only: true });
    expect(recurringOnlyPayload(false, true)).toEqual({ reorder_recurring_only: false });
    expect(recurringOnlyPayload(true, true)).toBeNull();
    expect(recurringOnlyPayload(true, undefined)).toEqual({ reorder_recurring_only: true });
  });

  it('says what changed', () => {
    expect(recurringOnlySaved(true)).toBe('Only recurring items are flagged and suggested now.');
    expect(recurringOnlySaved(false)).toBe('Every item is flagged and suggested again.');
  });
});
