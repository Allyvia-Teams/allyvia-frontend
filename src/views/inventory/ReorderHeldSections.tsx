// views/inventory/ReorderHeldSections.tsx
//
// What the reorder gate holds back and does not ask about (Fix 1):
//   - "Repeat items that are not earning a restock": collapsed by default, a plain list with the reason.
//   - One quiet line at the foot: "76 sold-through items are not shown", which opens the hidden list with reasons.
// Nothing is hidden without a way to see it. Both lists are fetched only when opened (`?pile=` on the inbox's list
// route, with the inbox's store filter), and every sentence is reorderGate.ts's.

import { useCallback, useEffect, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Stack,
  Typography
} from '@mui/material';
import { IconChevronDown } from '@tabler/icons-react';

import { listReorderSuggestions } from 'api/inventoryReorder.api';

import { parseApiError } from './apiErrors';
import { ReorderSuggestion, normalizeReorderResponse } from './reorder';
import {
  GatePile,
  GateSummary,
  HIDDEN_BLURB,
  HIDDEN_TITLE,
  SLOW_BLURB,
  SLOW_TITLE,
  gateSentence,
  hiddenLine,
  hiddenReasonsLine,
  itemCountLabel,
  pileListQuery,
  readGateVerdict
} from './reorderGate';

/** One held pile's rows, fetched when first opened and again whenever `refreshKey` moves. */
function usePile(pile: GatePile, open: boolean, locationId: string, refreshKey: number) {
  const [rows, setRows] = useState<ReorderSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const body = await listReorderSuggestions(pileListQuery(pile, { locationId }));
      setRows(normalizeReorderResponse(body).items);
      setError(null);
    } catch (err) {
      setError(parseApiError(err).summary);
    } finally {
      setLoading(false);
    }
  }, [pile, locationId]);

  useEffect(() => {
    if (open) load();
  }, [open, load, refreshKey]);

  return { rows, error, loading };
}

function HeldRows({ rows }: { rows: ReorderSuggestion[] }) {
  return (
    <Stack spacing={1.25}>
      {rows.map((row) => (
        <Box key={row.id} sx={{ borderTop: 1, borderColor: 'divider', pt: 1 }} data-testid="reorder-held-row">
          <Typography variant="subtitle2">
            {row.name}
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              {[row.size, row.color, row.location_name].filter((part) => (part ?? '').trim() !== '').join(' · ')}
            </Typography>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {gateSentence(readGateVerdict(row.gate))}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}

export interface ReorderHeldSectionsProps {
  summary: GateSummary;
  locationId: string;
  /** Moves after an answer or a regenerate, so an open list is fetched again. */
  refreshKey: number;
}

export default function ReorderHeldSections({ summary, locationId, refreshKey }: ReorderHeldSectionsProps) {
  const [slowOpen, setSlowOpen] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const slow = usePile('slow_repeat', slowOpen, locationId, refreshKey);
  const hidden = usePile('hidden', hiddenOpen, locationId, refreshKey);
  const slowCount = summary.piles.slow_repeat;
  const footer = hiddenLine(summary.piles.hidden);
  const why = hiddenReasonsLine(summary.reasons.hidden);

  return (
    <Stack spacing={1.5}>
      {slowCount > 0 && (
        <Accordion
          disableGutters
          variant="outlined"
          expanded={slowOpen}
          onChange={(_event, expanded) => setSlowOpen(expanded)}
          data-testid="reorder-slow-section"
        >
          <AccordionSummary expandIcon={<IconChevronDown size={18} />}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {SLOW_TITLE}
              <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                {itemCountLabel(slowCount)}
              </Typography>
            </Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              {SLOW_BLURB}
            </Typography>
            {slow.loading && !slow.rows && <CircularProgress size={18} />}
            {slow.error && <Alert severity="warning">{slow.error}</Alert>}
            {slow.rows && <HeldRows rows={slow.rows} />}
          </AccordionDetails>
        </Accordion>
      )}

      {footer && (
        <Typography variant="caption" color="text.secondary" data-testid="reorder-hidden-line">
          <Link component="button" type="button" underline="hover" color="inherit" onClick={() => setHiddenOpen(true)}>
            {footer}
          </Link>
          {' · see why'}
        </Typography>
      )}

      <Dialog open={hiddenOpen} onClose={() => setHiddenOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{HIDDEN_TITLE}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {HIDDEN_BLURB}
              {why ? ` ${why}` : ''}
            </Typography>
            {hidden.loading && !hidden.rows && <CircularProgress size={18} />}
            {hidden.error && <Alert severity="warning">{hidden.error}</Alert>}
            {hidden.rows && <HeldRows rows={hidden.rows} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHiddenOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
