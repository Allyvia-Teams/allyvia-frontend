// views/inventory/useRecurringSummary.ts
//
// The one read of GET inventory/recurring/ every surface shares (recurring items R6), so a tick saved in one place
// refreshes the switch state, the counts and the review list everywhere. Writers invalidate RECURRING_QUERY_KEY.

import { useQuery } from '@tanstack/react-query';

import { getRecurring } from 'api/inventoryRecurring.api';

export const RECURRING_QUERY_KEY = ['inventory-recurring'] as const;

export const useRecurringSummary = () =>
  useQuery({ queryKey: RECURRING_QUERY_KEY, queryFn: getRecurring, staleTime: 60_000, retry: false });

/** True only when the server said the switch is on. Loading, failed or an older backend reads as off. */
export const useRecurringEnabled = (): boolean => !!useRecurringSummary().data?.enabled;
