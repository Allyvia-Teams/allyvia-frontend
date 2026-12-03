import { useEffect, useState } from 'react';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import GlobalStyles from '@mui/material/GlobalStyles';
import Snackbar from '@mui/material/Snackbar';
import Typography from '@mui/material/Typography';

import { stopImpersonation } from './impersonation';
import {
  clearImpersonationEndedFlag,
  endExpiredImpersonation,
  hasImpersonationEndedFlag,
  IMPERSONATION_CHANGE_EVENT,
  impersonationEndsAt,
  readActiveImpersonation
} from './session';

const BANNER_HEIGHT = 48;

export interface ImpersonationBannerViewProps {
  targetEmail: string;
  impersonatorEmail: string;
  exiting: boolean;
  onExit: () => void;
}

/** The bar itself. No close control: it stays until the session ends. */
export function ImpersonationBannerView({ targetEmail, impersonatorEmail, exiting, onExit }: ImpersonationBannerViewProps) {
  const target = targetEmail || "another user's account";
  const as = impersonatorEmail || 'a superuser';
  return (
    <>
      {/* Keeps the last screenful of every page clear of the fixed bar. */}
      <GlobalStyles styles={{ body: { paddingBottom: BANNER_HEIGHT } }} />
      <Box
        role="status"
        aria-live="polite"
        data-testid="impersonation-banner"
        sx={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          minHeight: BANNER_HEIGHT,
          // Above dialogs and drawers: Exit must always be reachable.
          zIndex: (theme) => theme.zIndex.tooltip + 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexWrap: 'wrap',
          columnGap: 2,
          rowGap: 0.5,
          px: 2,
          py: 1,
          bgcolor: 'warning.main',
          color: 'warning.contrastText'
        }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600, color: 'inherit', overflowWrap: 'anywhere' }}>
          Viewing {target} as {as}.
        </Typography>
        <Button size="small" variant="contained" color="inherit" onClick={onExit} disabled={exiting} sx={{ color: 'text.primary' }}>
          {exiting ? 'Exiting…' : 'Exit impersonation'}
        </Button>
      </Box>
    </>
  );
}

/**
 * Mounted once at the app root, on every route. Shows the banner whenever the
 * active access token carries "imp", ends the session at its hard end, and
 * reloads this tab when another tab starts or ends an impersonation, so a tab
 * never keeps showing one identity's data on the other's tokens.
 */
export default function ImpersonationBanner() {
  const [active, setActive] = useState(() => readActiveImpersonation());
  const [exiting, setExiting] = useState(false);

  // The one-hour hard end. The axios layer catches it too, but only on the
  // next request; an idle tab would otherwise keep the banner up past it.
  useEffect(() => {
    if (!active) return undefined;
    const endsAt = impersonationEndsAt();
    if (endsAt === null) return undefined;
    // setTimeout overflows past ~24.8 days; the session is an hour at most.
    const delay = Math.min(Math.max(endsAt - Date.now(), 0), 2 ** 31 - 1);
    const timer = window.setTimeout(() => endExpiredImpersonation(), delay);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    // This tab swapped tokens itself (start, Exit, or initializeAuth falling
    // back to the parked session): follow it.
    const onChange = () => setActive(readActiveImpersonation());
    // Another tab swapped them: this tab's in-memory data now belongs to the
    // wrong identity, so start over.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'access' && event.key !== null) return;
      if (Boolean(readActiveImpersonation()) !== Boolean(active)) window.location.reload();
    };
    window.addEventListener(IMPERSONATION_CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(IMPERSONATION_CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [active]);

  if (!active) return null;

  const onExit = async () => {
    setExiting(true);
    try {
      await stopImpersonation();
    } finally {
      // Only reached if the page did not reload (no parked session).
      setExiting(false);
    }
  };

  return (
    <ImpersonationBannerView
      targetEmail={active.targetEmail}
      impersonatorEmail={active.claims.imp_email ?? ''}
      exiting={exiting}
      onExit={onExit}
    />
  );
}

/** "Impersonation ended", once, on the first load after the session ran out. */
export function ImpersonationEndedNotice() {
  // Read in render, cleared in an effect: StrictMode runs initializers twice.
  const [open, setOpen] = useState(() => hasImpersonationEndedFlag());
  useEffect(() => {
    if (open) clearImpersonationEndedFlag();
  }, [open]);
  // Flagged after mount: initializeAuth fell back to the parked session.
  useEffect(() => {
    const onChange = () => {
      if (hasImpersonationEndedFlag()) setOpen(true);
    };
    window.addEventListener(IMPERSONATION_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(IMPERSONATION_CHANGE_EVENT, onChange);
  }, []);
  return (
    <Snackbar open={open} autoHideDuration={6000} onClose={() => setOpen(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      <Alert severity="info" variant="outlined" onClose={() => setOpen(false)} sx={{ bgcolor: 'background.paper' }}>
        Impersonation ended. You are back in your own account.
      </Alert>
    </Snackbar>
  );
}
