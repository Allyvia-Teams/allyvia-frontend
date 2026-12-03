import { useState, type FormEvent } from 'react';
import useSWR from 'swr';

import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';

import { IconUserShield } from '@tabler/icons-react';

import SettingsSectionCard from 'ui-component/settings/SettingsSectionCard';
import { getUserProfile } from 'api/settings';
import { startImpersonation } from './impersonation';
import { readActiveImpersonation } from './session';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ReasonDialogProps {
  open: boolean;
  targetEmail: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

/** Asks why before anything is sent: the reason goes into the audit row. */
export function ImpersonationReasonDialog({ open, targetEmail, onClose, onConfirm }: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const canSubmit = reason.trim().length > 0 && !submitting;

  const close = () => {
    if (submitting) return;
    setReason('');
    setError(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      // Success reloads the page as the target; nothing more to do here.
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start impersonation.');
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>Impersonate {targetEmail}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <DialogContentText>
              You will see and act in the app as this user for up to an hour. Everything you do is recorded against your account.
            </DialogContentText>
            <TextField
              label="Reason"
              placeholder="Support ticket or what you are reproducing"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              multiline
              minRows={2}
              fullWidth
              autoFocus
              inputProps={{ maxLength: 500 }}
              helperText="Required. Saved in the audit log."
            />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" color="warning" disabled={!canSubmit}>
            {submitting ? 'Starting…' : 'Start impersonation'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * Settings entry point. Renders nothing at all unless the signed-in user's
 * profile says is_superuser, and nothing while already impersonating (the
 * backend refuses nesting too).
 */
export default function ImpersonateUserCard() {
  const { data: profile } = useSWR('user-profile', getUserProfile);
  const [email, setEmail] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);

  if (profile?.is_superuser !== true || readActiveImpersonation()) return null;

  const trimmed = email.trim();
  const valid = EMAIL_RE.test(trimmed);

  return (
    <SettingsSectionCard
      title="Impersonate a user"
      description="Superusers only: view the app as a merchant to reproduce an issue"
      icon={<IconUserShield size={24} stroke={1.5} />}
    >
      <Stack
        component="form"
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        alignItems={{ sm: 'flex-start' }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (valid) setDialogOpen(true);
        }}
        noValidate
      >
        <TextField
          label="User email"
          type="email"
          size="small"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <Button type="submit" variant="outlined" color="warning" disabled={!valid}>
          Impersonate
        </Button>
      </Stack>
      <ImpersonationReasonDialog
        open={dialogOpen}
        targetEmail={trimmed}
        onClose={() => setDialogOpen(false)}
        onConfirm={(reason) =>
          startImpersonation({ email: trimmed }, reason, { returnTo: `${window.location.pathname}${window.location.search}` })
        }
      />
    </SettingsSectionCard>
  );
}
