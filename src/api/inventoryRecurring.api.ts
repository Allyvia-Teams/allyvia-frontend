// api/inventoryRecurring.api.ts
//
// Recurring items (R1 backend): the owner's tick in bulk, and the review list. Transport only; the wording, the
// payload and the tolerant read live in views/inventory/recurring.ts.

import axiosServices from 'utils/axios';

import { readRecurringSummary, type RecurringPayload, type RecurringSummary } from 'views/inventory/recurring';

const URL = '/inventory/recurring/';

/** `{enabled, styles, items, candidates}`, or null from a backend that does not answer with one. */
export const getRecurring = async (): Promise<RecurringSummary | null> => {
  const response = await axiosServices.get(URL);
  return readRecurringSummary(response.data);
};

/** Admin only. Answers `{styles, items}`: how many it changed. */
export const setRecurring = async (payload: RecurringPayload): Promise<unknown> => {
  const response = await axiosServices.post(URL, payload);
  return response.data;
};
