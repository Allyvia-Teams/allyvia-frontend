import { Box, Button, Paper, Stack, Typography } from '@mui/material';

/**
 * Shown by the AuthGuard when the subscription check for this role failed on
 * every retry (timeout, network error, 5xx) and access was not yet known. A
 * failed check is not an answer, so this is never the plan page: Retry runs
 * the check again.
 */
export default function SubscriptionUnreachableNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2 }}>
      <Paper variant="outlined" sx={{ p: 4, maxWidth: 440, width: '100%' }}>
        <Stack spacing={2}>
          <Typography variant="h3">We couldn&apos;t reach Allyvia</Typography>
          <Typography variant="body1" color="text.secondary">
            We couldn&apos;t reach Allyvia. Check your connection and try again.
          </Typography>
          <Button variant="contained" fullWidth onClick={onRetry}>
            Retry
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}
