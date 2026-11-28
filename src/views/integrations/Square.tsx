// The legacy Square integration's page. It copied Square data into Allyvia
// once, at connect, and never kept it up to date. New connections go through
// the POS connector (/integrations/pos/connect/square). This page stays only
// for a company that still has a legacy connection, to see its status and
// disconnect; nothing here starts a new legacy connection. Everyone else is
// sent to the wizard (legacySquareGate in squareEntry.ts).

import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDispatch, useSelector } from 'store';
import { Box, Typography, Button, Alert, CircularProgress, Stack, Switch, Tab, Tabs } from '@mui/material';
import { IconUnlink } from '@tabler/icons-react';
import MainCard from 'ui-component/cards/MainCard';
import AnimateButton from 'ui-component/extended/AnimateButton';
import ImportJobProgress from 'ui-component/integrations/ImportJobProgress';
import SyncHistory from 'ui-component/integrations/SyncHistory';
import DataMapping from 'ui-component/integrations/DataMapping';
import squareApi from 'api/square';
import {
  fetchSquareConnectionStatus,
  revokeSquareConnection,
  fetchSquareImportStatus,
  triggerSquareImport
} from 'store/slices/integrations';
import { useTheme } from '@mui/material/styles';
import { useConnections } from 'views/pos-integrations/hooks/usePosIntegrations';
import { INTEGRATIONS_HUB_ROUTE } from './routes';
import { legacySquareGate, legacySquareStatusKey, SQUARE_CONNECT_ROUTE, squareEntry } from './squareEntry';
import { LEGACY_SQUARE_COPY } from './legacySquareCopy';

interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

function TabPanel(props: TabPanelProps) {
  const { children, value, index, ...other } = props;

  return (
    <div role="tabpanel" hidden={value !== index} id={`square-tab-panel-${index}`} {...other}>
      {value === index && <Box sx={{ pt: 3 }}>{children}</Box>}
    </div>
  );
}

/** Shows the legacy page to a company with a legacy Square connection; sends everyone else to the wizard. */
export default function SquareLegacyGate() {
  const { currentRole } = useSelector((state) => state.auth);
  const companyId = currentRole?.company_id || null;
  const status = useQuery({
    queryKey: legacySquareStatusKey(companyId),
    queryFn: () => squareApi.getConnectionStatus(companyId as string),
    enabled: !!companyId,
    retry: false
  });

  if (!currentRole) {
    return (
      <MainCard title="Square">
        <Alert severity="warning">Please log in to manage Square.</Alert>
      </MainCard>
    );
  }

  const gate = legacySquareGate({ loading: status.isLoading, error: status.isError, status: status.data });
  if (gate === 'redirect') return <Navigate to={SQUARE_CONNECT_ROUTE} replace />;
  if (gate === 'loading') {
    return (
      <MainCard title="Square">
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      </MainCard>
    );
  }
  if (gate === 'error') {
    return (
      <MainCard title="Square">
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={() => status.refetch()}>
              Try again
            </Button>
          }
        >
          {LEGACY_SQUARE_COPY.statusError}
        </Alert>
      </MainCard>
    );
  }
  return <SquareIntegration />;
}

function SquareIntegration() {
  const theme = useTheme();
  const client = useQueryClient();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [tabValue, setTabValue] = useState(0);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [webhooksEnabled, setWebhooksEnabled] = useState(false);
  const [webhookLoading, setWebhookLoading] = useState(false);

  const { square } = useSelector((state) => state.integrations);
  const { currentRole } = useSelector((state) => state.auth);

  const companyId = currentRole?.company_id || null;
  const isConnected = square.connection.status === 'connected' || square.connection.status === 'expired';
  const isExpired = square.connection.status === 'expired';

  useEffect(() => {
    if (currentRole && companyId) {
      dispatch(fetchSquareConnectionStatus(companyId));
    }
  }, [dispatch, currentRole, companyId]);

  useEffect(() => {
    if (companyId && isConnected) {
      dispatch(fetchSquareImportStatus(companyId));
    }
  }, [dispatch, companyId, isConnected]);

  useEffect(() => {
    if (companyId && isConnected) {
      squareApi.getIntegrationSettings(companyId).then((s) => setWebhooksEnabled(s.webhooks_enabled));
    }
  }, [companyId, isConnected]);

  const handleWebhookToggle = async (enabled: boolean) => {
    if (!companyId) return;
    setWebhookLoading(true);
    try {
      await squareApi.updateIntegrationSettings(companyId, enabled);
      setWebhooksEnabled(enabled);
    } finally {
      setWebhookLoading(false);
    }
  };

  // A POS Square connection alongside this one: the two write the same sales.
  const posConnections = useConnections({ enabled: !!companyId });
  const alsoOnPos = squareEntry(posConnections.data, { connected: true }).source === 'pos';

  const handleDisconnect = async () => {
    if (!companyId || !confirmDisconnect) return;

    await dispatch(revokeSquareConnection(companyId));
    setConfirmDisconnect(false);
    // The gate rereads the status and, with no legacy connection left, sends
    // the merchant to the wizard.
    client.invalidateQueries({ queryKey: legacySquareStatusKey(companyId) });
  };

  const handleTabChange = (_event: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
  };

  const formatDateTime = (dateString: string | null) => {
    if (!dateString) return 'Never';
    const date = new Date(dateString);
    const today = new Date();
    const isToday = date.toDateString() === today.toDateString();

    if (isToday) {
      return `Today at ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  if (!currentRole) {
    return (
      <MainCard title="Square Integration">
        <Alert severity="warning">Please login to use Square integration.</Alert>
      </MainCard>
    );
  }

  return (
    <MainCard
      title="Square Integration"
      secondary={
        <Button size="small" onClick={() => navigate(INTEGRATIONS_HUB_ROUTE)} sx={{ color: 'text.secondary' }}>
          Back to Integrations
        </Button>
      }
    >
      <Box>
        <Box
          sx={{
            bgcolor: 'background.paper',
            borderRadius: 1,
            p: 2,
            mb: 3,
            border: `1px solid ${theme.palette.divider}`
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Typography variant="h4" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {currentRole?.company_name || 'Company'}
                </Typography>
                <Typography variant="h4">·</Typography>
                <Typography variant="h4">Square</Typography>
              </Box>
              <Typography variant="body2" color={isExpired ? 'warning.main' : 'textSecondary'} sx={{ mt: 1 }}>
                {isConnected ? (isExpired ? 'Expired' : `Connected: ${formatDateTime(square.connection.connectedAt)}`) : 'Not Connected'}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
              {/* No connect button: a new connection goes through the POS wizard. */}
              {isConnected && (
                <>
                  {!confirmDisconnect ? (
                    <AnimateButton>
                      <Button variant="outlined" color="error" startIcon={<IconUnlink />} onClick={() => setConfirmDisconnect(true)}>
                        Disconnect
                      </Button>
                    </AnimateButton>
                  ) : (
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                      <Typography variant="body2" color="error">
                        Are you sure?
                      </Typography>
                      <Button size="small" color="error" onClick={handleDisconnect}>
                        Yes
                      </Button>
                      <Button size="small" onClick={() => setConfirmDisconnect(false)}>
                        Cancel
                      </Button>
                    </Box>
                  )}
                </>
              )}
            </Box>
          </Box>
        </Box>

        <Stack spacing={2} sx={{ mb: 3 }}>
          {alsoOnPos && <Alert severity="warning">{LEGACY_SQUARE_COPY.alsoOnPos}</Alert>}
          {confirmDisconnect && <Alert severity="warning">{LEGACY_SQUARE_COPY.disconnectWarning}</Alert>}
          {isExpired && <Alert severity="warning">{LEGACY_SQUARE_COPY.expired}</Alert>}
          <Alert severity="info">{LEGACY_SQUARE_COPY.notice}</Alert>
        </Stack>

        {/* Tabs and Content */}
        <Box>
          <Box
            sx={{
              borderBottom: 1,
              borderColor: 'divider'
            }}
          >
            <Tabs value={tabValue} onChange={handleTabChange}>
              <Tab label="Connection" />
              <Tab label="Allyvia Data Import" disabled={!isConnected} />
              <Tab label="Data Mapping" disabled={!isConnected} />
              <Tab label="Sync History" />
            </Tabs>
          </Box>

          <TabPanel value={tabValue} index={0}>
            {isConnected ? (
              <Alert severity="success">
                Connected to Square{square.connection.merchantId ? ` (Merchant ${square.connection.merchantId})` : ''}. Use the Allyvia Data
                Import tab to import your data and the Sync History tab to review activity.
              </Alert>
            ) : (
              <Alert severity="info">{LEGACY_SQUARE_COPY.checking}</Alert>
            )}
          </TabPanel>

          <TabPanel value={tabValue} index={1}>
            {isConnected && companyId ? (
              <Box
                sx={{
                  bgcolor: 'background.paper',
                  borderRadius: 1,
                  p: 2,
                  border: `1px solid ${theme.palette.divider}`
                }}
              >
                <Typography variant="h5" sx={{ mb: 1 }}>
                  Allyvia Data Import
                </Typography>
                <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
                  Import your Square catalog, customers, and orders into Allyvia. Your data is never overwritten: re-running adds new
                  records only.
                </Typography>
                <AnimateButton>
                  <Button
                    variant="contained"
                    color="primary"
                    onClick={() => dispatch(triggerSquareImport(companyId))}
                    disabled={
                      alsoOnPos ||
                      square.importJobLoading ||
                      square.importJob?.status === 'pending' ||
                      square.importJob?.status === 'running'
                    }
                  >
                    {square.importJob?.status === 'pending' || square.importJob?.status === 'running'
                      ? 'Importing...'
                      : 'Import to Allyvia'}
                  </Button>
                </AnimateButton>
                <ImportJobProgress source="square" companyId={companyId} />
                <Box sx={{ mt: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box>
                    <Typography variant="subtitle2">Automatic Sync</Typography>
                    <Typography variant="caption" color="textSecondary">
                      Receive real-time updates via Square webhooks
                    </Typography>
                  </Box>
                  <Switch
                    checked={webhooksEnabled}
                    onChange={(e) => handleWebhookToggle(e.target.checked)}
                    disabled={webhookLoading || !isConnected}
                  />
                </Box>
              </Box>
            ) : (
              <Alert severity="info">{LEGACY_SQUARE_COPY.checking}</Alert>
            )}
          </TabPanel>

          <TabPanel value={tabValue} index={2}>
            {isConnected && companyId ? (
              <DataMapping source="square" companyId={companyId} />
            ) : (
              <Alert severity="info">{LEGACY_SQUARE_COPY.checking}</Alert>
            )}
          </TabPanel>

          <TabPanel value={tabValue} index={3}>
            <SyncHistory source="square" companyId={companyId || ''} />
          </TabPanel>
        </Box>
      </Box>
    </MainCard>
  );
}
