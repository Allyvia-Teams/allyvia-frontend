// views/inventory/workspace/StockTab.tsx
//
// I1: Stock is the style catalogue or the flat item grid, chosen by ?view=.
// I3 replaces both with one embedded list.
//
// Recurring items R6: while the company's switch is on and the server has a review list, a banner above both views
// opens it ("Pick your recurring items").

import { lazy, useState } from 'react';

import { Alert, Button } from '@mui/material';

import Loadable from 'ui-component/Loadable';

import RecurringCandidatesDialog from '../RecurringCandidatesDialog';
import { CANDIDATES_BANNER, CANDIDATES_BANNER_BODY, showCandidatesBanner } from '../recurring';
import { useRecurringSummary } from '../useRecurringSummary';
import SegmentedViews from './SegmentedViews';

const StyleCatalog = Loadable(lazy(() => import('views/inventory/StyleCatalog')));
const InventoryPage = Loadable(lazy(() => import('views/inventory')));

const OPTIONS = [
  { view: 'styles', label: 'Styles' },
  { view: 'items', label: 'Items' }
] as const;

export default function StockTab({ view }: { view: string | null }) {
  const recurring = useRecurringSummary();
  const [reviewing, setReviewing] = useState(false);
  // Remounts the list under the banner after a save, so its rows read the new ticks.
  const [listKey, setListKey] = useState(0);
  const summary = recurring.data ?? null;

  return (
    <>
      <SegmentedViews tab="stock" view={view} options={OPTIONS} label="Stock views" />
      {showCandidatesBanner(summary) && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => setReviewing(true)}>
              {CANDIDATES_BANNER}
            </Button>
          }
        >
          {CANDIDATES_BANNER_BODY}
        </Alert>
      )}
      {view === 'items' ? <InventoryPage key={listKey} /> : <StyleCatalog key={listKey} />}
      <RecurringCandidatesDialog
        open={reviewing}
        candidates={summary?.candidates ?? []}
        onClose={() => setReviewing(false)}
        onSaved={() => setListKey((n) => n + 1)}
      />
    </>
  );
}
