// Screen 2 — the connect wizard.
//
// Four steps: pick how it should work, upload files, check the mapping, start.
// The mapping-review step is the one that earns the whole design — it is where
// a guess becomes a confirmation, and it is why the synonym table is allowed to
// be aggressive.
//
// An OAuth provider has no files to map, but a multi-location store has
// locations to map instead: which Allyvia store each one's sales and stock go
// into. The backend refuses to start a Shopify import with an open location
// undecided, so the wizard asks before offering the button.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import Step from '@mui/material/Step';
import StepLabel from '@mui/material/StepLabel';
import Stepper from '@mui/material/Stepper';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import MainCard from 'ui-component/cards/MainCard';
import squareApi from 'api/square';
import { useSelector } from 'store';
import { LEGACY_SQUARE_COPY } from 'views/integrations/legacySquareCopy';
import { LEGACY_SQUARE_ROUTE, legacySquareStatusKey, squareWizardBlocked } from 'views/integrations/squareEntry';
import type { ConnectionLocations, ConnectionMode, CsvEntity, DateOrder, Provider } from 'api/posIntegrations.api';
import { ENTITY_LABELS, PROVIDER_LABELS } from 'api/posIntegrations.api';
import FileUploadStep from './components/FileUploadStep';
import LocationMappingStep from './components/LocationMappingStep';
import MappingReviewTable from './components/MappingReviewTable';
import { isValidShopDomain, normalizeShopDomain, pendingShopDomain, PROVIDER_FIELDS } from './providerFields';
import { findLiveConnection, isReconnecting, wizardResumeRoute } from './resumeRoutes';
import { defaultConnectMode, wizardStartMode } from './syncStatus';
import {
  useAuthorize,
  useConfirmMapping,
  useConnection,
  useConnections,
  useProviders,
  useCreateConnection,
  useMapping,
  useSetShopDomain,
  useStartRun,
  useUploadFiles
} from './hooks/usePosIntegrations';

const CSV_STEPS = ['How it works', 'Your files', 'Check the columns', 'Import'];
// An OAuth provider has no files and no columns to check: the merchant approves
// access at the provider, comes back to choose a store for each location, and
// then imports.
const OAUTH_STEPS = ['How it works', 'Sign in', 'Your locations', 'Import'];

export default function ConnectWizard() {
  const { provider } = useParams<{ provider: Provider }>();
  const navigate = useNavigate();
  const reconnecting = isReconnecting(useLocation().state);

  const [step, setStep] = useState(0);
  // Every provider that can keep in sync starts on it: the nightly pull only
  // runs for ongoing connections, for every provider, not only Shopify, so a
  // one-time connection imports once and then goes stale. A resumed
  // connection keeps its saved mode (see the effect below).
  const [mode, setModeState] = useState<ConnectionMode>(defaultConnectMode(provider));
  // Set once the merchant picks a mode or a connection is resumed, so the
  // providers list arriving late never overrides either.
  const modeSettled = useRef(false);
  const setMode = useCallback((next: ConnectionMode) => {
    modeSettled.current = true;
    setModeState(next);
  }, []);
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [pending, setPending] = useState<Partial<Record<CsvEntity, File>>>({});
  const [entityTab, setEntityTab] = useState(0);
  const [shopDomain, setShopDomain] = useState('');
  // Whether every open location has a store; set by the locations step.
  const [locationsReady, setLocationsReady] = useState(false);
  const handleLocationsLoaded = useCallback((locations: ConnectionLocations) => setLocationsReady(locations.ready), []);
  // Local mapping edits, keyed by entity, until the merchant confirms them.
  const [edits, setEdits] = useState<Record<string, { targets: Record<string, string>; date_order: DateOrder }>>({});
  const providerFields = PROVIDER_FIELDS[provider ?? ''] ?? [];
  const shopDomainReady = !providerFields.some((field) => field.key === 'shop_domain') || isValidShopDomain(shopDomain);

  // CSV is the only provider that uploads anything; everything else connects
  // by OAuth and never asks the merchant for a field.
  const isOauth = provider !== 'csv';
  const STEPS = isOauth ? OAUTH_STEPS : CSV_STEPS;

  const { data: connections } = useConnections();
  const { data: providerCards } = useProviders();
  const supportsOngoing = providerCards?.find((card) => card.provider === provider)?.supports_ongoing_sync;
  // The server's supports_ongoing_sync, once loaded, decides a new connection's default.
  useEffect(() => {
    if (!modeSettled.current) setModeState(defaultConnectMode(provider, supportsOngoing));
  }, [provider, supportsOngoing]);
  // Square only: a company still on the legacy Square integration must
  // disconnect it first, or both would write the same sales.
  const companyId = useSelector((state) => state.auth.currentRole?.company_id) ?? null;
  const legacySquare = useQuery({
    queryKey: legacySquareStatusKey(companyId),
    queryFn: () => squareApi.getConnectionStatus(companyId as string),
    enabled: provider === 'square' && !!companyId,
    retry: false
  });
  const legacyBlocked = squareWizardBlocked(provider, connections, legacySquare.data);
  // Not knowing yet is not a yes: hold Continue until the legacy status is in.
  const legacyPending = provider === 'square' && legacySquare.isLoading;
  const createConnection = useCreateConnection();
  const { data: connection } = useConnection(connectionId ?? undefined);
  const uploadFiles = useUploadFiles(connectionId ?? '');
  const authorize = useAuthorize(connectionId ?? '', provider);
  const setShopDomainOnConnection = useSetShopDomain(connectionId ?? '');
  const { data: mapping, isLoading: mappingLoading } = useMapping(connectionId ?? undefined, step >= 2);
  const confirmMapping = useConfirmMapping(connectionId ?? '');
  const startRun = useStartRun(connectionId ?? '');

  // Reuse an existing connection for this provider rather than creating a
  // second one — the backend refuses a duplicate anyway, and re-importing into
  // the same connection is what keeps RecordLink idempotency working.
  // An import already in flight on it is resumed rather than started again,
  // unless the merchant came here to reconnect.
  useEffect(() => {
    if (connectionId || !connections || !provider) return;
    const existing = findLiveConnection(connections, provider);
    if (existing) {
      const resume = wizardResumeRoute(existing, { reconnecting });
      if (resume) {
        navigate(resume, { replace: true });
        return;
      }
      setConnectionId(existing.id);
      setMode(wizardStartMode(provider, existing, supportsOngoing));
      if (existing.shop_domain) setShopDomain(existing.shop_domain);
    }
  }, [connections, connectionId, provider, reconnecting, navigate, setMode, supportsOngoing]);

  // Coming back from the provider's consent screen: the connection is already
  // authorized, so skip straight to the locations step rather than making the
  // merchant walk the wizard again to reach it.
  useEffect(() => {
    if (!isOauth || !connection) return;
    if (connection.status === 'active' && step < 2) setStep(2);
  }, [isOauth, connection, step]);

  const entities = useMemo(() => (mapping ? (Object.keys(mapping.files) as CsvEntity[]) : []), [mapping]);
  const activeEntity = entities[Math.min(entityTab, Math.max(entities.length - 1, 0))];
  const activeProposal = activeEntity ? mapping?.files[activeEntity] : undefined;

  // Seed local edits from the server's proposal the first time we see a file.
  useEffect(() => {
    if (!mapping) return;
    setEdits((prev) => {
      const next = { ...prev };
      (Object.entries(mapping.files) as Array<[CsvEntity, NonNullable<typeof activeProposal>]>).forEach(([entity, proposal]) => {
        if (next[entity]) return;
        next[entity] = {
          targets: Object.fromEntries(proposal.columns.map((c) => [c.header, c.target])),
          // An ambiguous file gets no silent default: the radio starts
          // unselected-equivalent at mdy but the alert insists on a choice.
          date_order: proposal.date_order === 'ambiguous' ? 'mdy' : proposal.date_order
        };
      });
      return next;
    });
  }, [mapping]);

  const handleStart = async () => {
    if (!provider) return;
    if (connectionId) {
      // A reused connection keeps whatever store an earlier attempt typed, and
      // the authorize URL is built from that — so a corrected domain has to be
      // saved here or the merchant is sent to a store they cannot open.
      const stored = connection?.shop_domain ?? connections?.find((c) => c.id === connectionId)?.shop_domain;
      const next = pendingShopDomain(stored, shopDomain);
      if (next) await setShopDomainOnConnection.mutateAsync(next);
      setStep(1);
      return;
    }
    const created = await createConnection.mutateAsync({
      provider,
      mode,
      ...(shopDomainReady && shopDomain ? { shop_domain: normalizeShopDomain(shopDomain) } : {})
    });
    setConnectionId(created.id);
    setStep(1);
  };

  const handleSignIn = async () => {
    if (!connectionId) return;
    const { authorize_url: url } = await authorize.mutateAsync();
    // A full navigation, not a popup: the provider's consent screen refuses to
    // render in a frame, and a popup is the thing browsers block.
    window.location.assign(url);
  };

  const handleUpload = async () => {
    if (!connectionId) return;
    // Nothing new to send: the merchant is continuing with files they uploaded
    // earlier, so skip the round trip rather than POSTing an empty body.
    if (Object.keys(pending).length) {
      await uploadFiles.mutateAsync(pending);
      setPending({});
      setEdits({});
    }
    setStep(2);
  };

  const handleConfirmAll = async () => {
    if (!connectionId) return;
    for (const entity of entities) {
      const edit = edits[entity];
      if (!edit) continue;
      await confirmMapping.mutateAsync({ entity, targets: edit.targets, date_order: edit.date_order });
    }
    setStep(3);
  };

  const handleImport = async () => {
    try {
      const run = await startRun.mutateAsync();
      navigate(`/integrations/pos/runs/${run.id}`);
    } catch (error) {
      // A location opened (or unmapped) since the locations step: the backend
      // names it in the snackbar, and the step is where it gets a store.
      const code = (error as { response?: { data?: { code?: string } } })?.response?.data?.code;
      if (code === 'locations_unmapped') setStep(2);
    }
  };

  const uploadedCount = Object.keys(connection?.files ?? {}).length;
  const providerLabel = connection?.provider_label ?? PROVIDER_LABELS[provider ?? 'csv'] ?? 'your old system';
  // Named rather than counted: "across Main Street and Airport Kiosk" is what
  // tells a multi-store merchant we found all of their shops.
  const locations = Object.values(connection?.locations ?? {});
  const locationSummary = locations.length ? ` across ${locations.join(', ')}` : '';

  return (
    <MainCard title="Connect and import">
      <Stack spacing={3}>
        <Stepper activeStep={step} alternativeLabel>
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        <Divider />

        {legacyBlocked && (
          <Alert
            severity="warning"
            action={
              <Button color="inherit" size="small" onClick={() => navigate(LEGACY_SQUARE_ROUTE)}>
                {LEGACY_SQUARE_COPY.wizardBlockedAction}
              </Button>
            }
          >
            {LEGACY_SQUARE_COPY.wizardBlocked}
          </Alert>
        )}

        {step === 0 && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              A one-time import brings everything across once. Ongoing sync keeps reading from your old system so you can run both side by
              side — only available for systems Allyvia can connect to directly.
            </Typography>
            <RadioGroup value={mode} onChange={(event) => setMode(event.target.value as ConnectionMode)}>
              <FormControlLabel value="one_time" control={<Radio />} label="One-time import" />
              <FormControlLabel
                value="ongoing"
                control={<Radio />}
                disabled={provider === 'csv'}
                label={provider === 'csv' ? 'Keep in sync (not available for spreadsheet imports)' : 'Keep in sync after the first import'}
              />
            </RadioGroup>
            {providerFields.map((field) =>
              field.key === 'shop_domain' ? (
                <TextField
                  key={field.key}
                  label={field.label}
                  helperText={field.helper}
                  placeholder={field.placeholder}
                  value={shopDomain}
                  onChange={(event) => setShopDomain(event.target.value)}
                  error={Boolean(shopDomain) && !isValidShopDomain(shopDomain)}
                  fullWidth
                />
              ) : null
            )}
            <Box>
              <Button
                variant="contained"
                onClick={handleStart}
                disabled={
                  createConnection.isPending || setShopDomainOnConnection.isPending || !shopDomainReady || legacyBlocked || legacyPending
                }
              >
                Continue
              </Button>
            </Box>
          </Stack>
        )}

        {step === 1 && connectionId && isOauth && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              You’ll sign in to {providerLabel} and approve read-only access. Allyvia never gets permission to change anything in your old
              system — we only read your customers, catalogue, stock and sales history.
            </Typography>
            <Box>
              <Button variant="contained" onClick={handleSignIn} disabled={authorize.isPending || legacyBlocked || legacyPending}>
                {authorize.isPending ? 'Opening…' : `Sign in to ${providerLabel}`}
              </Button>
            </Box>
          </Stack>
        )}

        {step === 2 && isOauth && connectionId && (
          <Stack spacing={2}>
            <LocationMappingStep connectionId={connectionId} providerLabel={providerLabel} refresh onLoaded={handleLocationsLoaded} />
            <Box>
              <Button variant="contained" onClick={() => setStep(3)} disabled={!locationsReady}>
                Continue
              </Button>
            </Box>
          </Stack>
        )}

        {step === 1 && connectionId && !isOauth && (
          <FileUploadStep
            existing={connection?.files ?? {}}
            pending={pending}
            uploading={uploadFiles.isPending}
            onFile={(entity, file) => setPending((prev) => ({ ...prev, [entity]: file }))}
            onUpload={handleUpload}
          />
        )}

        {step === 2 && !isOauth && (
          <Stack spacing={2}>
            {mappingLoading && (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress />
              </Box>
            )}

            {!mappingLoading && !entities.length && (
              <Alert severity="warning">
                No files yet.{' '}
                <Button size="small" onClick={() => setStep(1)}>
                  Go back and upload one
                </Button>
              </Alert>
            )}

            {entities.length > 0 && (
              <>
                <Typography variant="body2" color="text.secondary">
                  Here’s how we read each column. Change anything we got wrong — nothing is imported until you’ve confirmed this.
                </Typography>
                <Tabs
                  value={Math.min(entityTab, entities.length - 1)}
                  onChange={(_event, value) => setEntityTab(value)}
                  variant="scrollable"
                >
                  {entities.map((entity) => (
                    <Tab key={entity} label={ENTITY_LABELS[entity] ?? entity} />
                  ))}
                </Tabs>

                {activeProposal && activeEntity && edits[activeEntity] && (
                  <MappingReviewTable
                    proposal={activeProposal}
                    fields={mapping?.fields[activeEntity] ?? []}
                    targets={edits[activeEntity].targets}
                    dateOrder={edits[activeEntity].date_order}
                    disabled={confirmMapping.isPending}
                    onTargetChange={(header, target) =>
                      setEdits((prev) => ({
                        ...prev,
                        [activeEntity]: {
                          ...prev[activeEntity],
                          targets: { ...prev[activeEntity].targets, [header]: target }
                        }
                      }))
                    }
                    onDateOrderChange={(order) =>
                      setEdits((prev) => ({
                        ...prev,
                        [activeEntity]: { ...prev[activeEntity], date_order: order }
                      }))
                    }
                  />
                )}

                <Stack direction="row" spacing={1}>
                  <Button onClick={() => setStep(1)}>Back</Button>
                  <Button variant="contained" onClick={handleConfirmAll} disabled={confirmMapping.isPending}>
                    {confirmMapping.isPending ? 'Saving…' : 'These look right'}
                  </Button>
                </Stack>
              </>
            )}
          </Stack>
        )}

        {step === 3 && (
          <Stack spacing={2}>
            <Card variant="outlined">
              <CardContent>
                <Typography variant="h4" gutterBottom>
                  Ready to read your data
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {isOauth ? (
                    <>
                      We’ll read your {providerLabel} customers, catalogue, stock and sales history{locationSummary}, check everything, and
                      show you a summary.
                    </>
                  ) : (
                    <>
                      We’ll read {uploadedCount} file{uploadedCount === 1 ? '' : 's'}, check everything, and show you a summary.
                    </>
                  )}{' '}
                  <strong>Nothing is written to Allyvia yet</strong> — you’ll approve the summary first.
                </Typography>
              </CardContent>
            </Card>
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setStep(2)}>Back</Button>
              <Button variant="contained" onClick={handleImport} disabled={startRun.isPending}>
                {startRun.isPending ? 'Starting…' : 'Read my data'}
              </Button>
            </Stack>
          </Stack>
        )}
      </Stack>
    </MainCard>
  );
}
