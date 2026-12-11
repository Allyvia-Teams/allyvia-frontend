// views/inventory/RecurringCandidatesDialog.tsx
//
// Recurring items R6: the review list. The server picks the rows (styles received on two or more orders, or sold
// steadily: Amendments A and E) and their order; this dialog shows each row's name, vendor and why it is listed, a
// tick box per row with nothing ticked for her, and one Save. Every sentence comes from `recurring.ts`.

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';

import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography
} from '@mui/material';

import { setRecurring } from 'api/inventoryRecurring.api';

import {
  CANDIDATES_INTRO,
  CANDIDATES_TITLE,
  bulkDone,
  candidateKey,
  candidateReason,
  candidateSelectionPayload,
  candidatesSaveLabel,
  recurringError,
  type RecurringCandidate
} from './recurring';
import { RECURRING_QUERY_KEY } from './useRecurringSummary';

export interface RecurringCandidatesDialogProps {
  open: boolean;
  candidates: RecurringCandidate[];
  onClose: () => void;
  /** After a save: the lists on screen read the ticks again. */
  onSaved?: () => void;
}

export default function RecurringCandidatesDialog({ open, candidates, onClose, onSaved }: RecurringCandidatesDialogProps) {
  const queryClient = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (key: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const close = () => {
    setTicked(new Set());
    setError(null);
    onClose();
  };

  const payload = candidateSelectionPayload(candidates, ticked);

  const save = async () => {
    if (!payload) return;
    setSaving(true);
    setError(null);
    try {
      const body = await setRecurring(payload);
      enqueueSnackbar(bulkDone(body, true), { variant: 'success' });
      await queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
      onSaved?.();
      close();
    } catch (err) {
      setError(recurringError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth>
      <DialogTitle>{CANDIDATES_TITLE}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {CANDIDATES_INTRO}
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mb: 1 }}>
            {error}
          </Alert>
        )}
        <List dense disablePadding>
          {candidates.map((row) => {
            const key = candidateKey(row);
            return (
              <ListItem key={key} disablePadding>
                <ListItemButton onClick={() => toggle(key)} disabled={saving}>
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <Checkbox
                      edge="start"
                      size="small"
                      checked={ticked.has(key)}
                      tabIndex={-1}
                      disableRipple
                      slotProps={{ input: { 'aria-label': row.name } }}
                    />
                  </ListItemIcon>
                  <ListItemText primary={row.vendor ? `${row.name} · ${row.vendor}` : row.name} secondary={candidateReason(row)} />
                </ListItemButton>
              </ListItem>
            );
          })}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={!payload || saving}>
          {candidatesSaveLabel(ticked.size)}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
