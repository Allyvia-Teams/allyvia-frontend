import * as React from 'react';
import { useSnackbar } from 'notistack';
import useSWR from 'swr';
import { useQueryClient } from '@tanstack/react-query';

import { Alert, Box, FormControlLabel, Switch, Typography } from '@mui/material';

import { getCompanyBusinessInfo, updateRecurringOnlySettings } from 'api/settings';
import { RECURRING_QUERY_KEY } from 'views/inventory/useRecurringSummary';
import {
  RECURRING_ONLY_BLURB,
  RECURRING_ONLY_TITLE,
  recurringOnlyPayload,
  recurringOnlySaved,
  recurringOnlyVisible
} from './recurringOnlySettings';
import { serverMessage } from './storeRulesView';

/**
 * The recurring switch on Settings > Store rules (recurring items R6), above the one-off rule. It saves on toggle,
 * like the event-promos switch. Hidden when the company payload does not carry the setting (an older backend). It
 * reads the company through the same SWR key as `OneOffRule`, so that row's wording follows this switch at once.
 * Every sentence and the payload come from `recurringOnlySettings.ts`.
 */
const RecurringOnlyRule: React.FC<{ companyId: string }> = ({ companyId }) => {
  const { enqueueSnackbar } = useSnackbar();
  const queryClient = useQueryClient();
  const {
    data,
    error: loadError,
    mutate
  } = useSWR(companyId ? `company-${companyId}` : null, () => getCompanyBusinessInfo(companyId), {
    revalidateOnFocus: false
  });
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  if (loadError || !recurringOnlyVisible(data)) return null;
  const stored = data?.reorder_recurring_only === true;

  const toggle = async (on: boolean) => {
    const payload = recurringOnlyPayload(on, stored);
    if (!payload) return;
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await updateRecurringOnlySettings(companyId, payload);
      await mutate(updated, { revalidate: false });
      // Every flag, count and the review list read the switch through this query.
      await queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
      enqueueSnackbar(recurringOnlySaved(on), { variant: 'success' });
    } catch (err: unknown) {
      const body = (err as { response?: { data?: unknown } })?.response?.data;
      setSaveError(serverMessage(body, 'Could not save that.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box data-testid="recurring-only-rule" sx={{ pb: 2, mb: 2, borderBottom: 1, borderColor: 'divider' }}>
      <FormControlLabel
        sx={{ mr: 0, alignItems: 'flex-start' }}
        control={
          <Switch
            size="small"
            checked={stored}
            disabled={saving}
            onChange={(e) => toggle(e.target.checked)}
            slotProps={{ input: { 'aria-label': RECURRING_ONLY_TITLE } }}
          />
        }
        label={
          <Typography variant="body2" fontWeight={600}>
            {RECURRING_ONLY_TITLE}
          </Typography>
        }
      />
      <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mt: 0.75 }}>
        {RECURRING_ONLY_BLURB}
      </Typography>
      {saveError && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {saveError}
        </Alert>
      )}
    </Box>
  );
};

export default RecurringOnlyRule;
