// views/inventory/useAskQuestions.ts
//
// How many "Bring it back?" questions are waiting, for the two places that count them as things to do: the workspace
// header and the Today tab. One shared read of GET reorder-suggestions/ask/, so the two never disagree.
//
// COUNTED ONLY WHILE THE RECURRING SWITCH IS ON. With the switch on and nothing ticked, the questions are the only
// thing the owner can act on, and they sat inside a collapsed section titled "(0)". With the switch off this returns
// null and asks the server nothing, so that store's header, title and empty line stay exactly as they were.
//
// Null also covers: a reader who is not an admin (the route is admin only), a read still loading, and a read that
// failed. None of those is "no questions", and none of them adds to a count.

import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';

import { getReorderAsk } from 'api/inventoryReorder.api';
import { useSelector } from 'store';
import { selectEffectiveRoleType } from 'store/selectors/effectiveRole';
import { isAdminOrAbove } from 'utils/role';

import { gateQuery, readAskStyles } from './reorderGate';
import { useRecurringSummary } from './useRecurringSummary';

export const ASK_QUESTIONS_QUERY_KEY = ['inventory-reorder-ask-questions'] as const;

/** One entry per store scope (the inbox's own `?location_id=` rule: a uuid, or every store). */
export const askQuestionsQueryKey = (locationId?: string | null) => [...ASK_QUESTIONS_QUERY_KEY, gateQuery(locationId)] as const;

/** The ask styles waiting (rows on screen, never sizes), or null when they are not counted. */
export const useAskQuestions = (locationId?: string | null): number | null => {
  const roleType = useSelector(selectEffectiveRoleType) as string | undefined;
  const recurring = useRecurringSummary();
  const enabled = !!recurring.data?.enabled && isAdminOrAbove(roleType);
  const ask = useQuery({
    queryKey: askQuestionsQueryKey(locationId),
    queryFn: async () => readAskStyles(await getReorderAsk(gateQuery(locationId))).length,
    enabled,
    staleTime: 60_000,
    retry: false
  });

  // A tick saved anywhere refreshes the shared recurring summary, and a ticked style leaves the ask list: read the
  // questions again when it does. The first summary is skipped (the query above has just run).
  const seen = useRef<number | null>(null);
  const { refetch } = ask;
  useEffect(() => {
    const at = recurring.dataUpdatedAt;
    if (!at) return;
    if (enabled && seen.current !== null && seen.current !== at) void refetch();
    seen.current = at;
  }, [recurring.dataUpdatedAt, enabled, refetch]);

  return enabled && !ask.isError && typeof ask.data === 'number' ? ask.data : null;
};
