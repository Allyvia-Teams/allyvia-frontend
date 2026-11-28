import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Grid, Stack, Typography } from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'store';
import { selectEffectiveRole } from 'store/selectors/effectiveRole';
import { useEffect } from 'react';
import useSWR from 'swr';
import MainCard from 'ui-component/cards/MainCard';
import { PageHeader } from 'ui-component/frame';
import { gridSpacing } from 'store/constant';
import QuickBooksIcon from 'assets/images/icons/quickbooks_logo.png';
import SquareIcon from 'assets/images/icons/square_logo.png';
import AccountBalanceOutlinedIcon from '@mui/icons-material/AccountBalanceOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import ExtensionOutlinedIcon from '@mui/icons-material/ExtensionOutlined';
import FileUploadOutlinedIcon from '@mui/icons-material/FileUploadOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import { fetchQBConnectionStatus, fetchSquareConnectionStatus } from 'store/slices/integrations';
import { fetchAllSyncStatus } from 'store/slices/syncProgress';
import { useGlobalSync } from 'hooks/useGlobalSync';
import stripeApi from 'api/stripe.api';
import subscriptionAPI from 'api/subscription.api';
import FinancialSourcePicker from './FinancialSourcePicker';
import { useFinancialSource } from 'views/finance/useFinancialSource';
import { withoutPlaidTile } from 'views/finance/expenseTruth';
import { isAdminOrAbove } from 'utils/role';
import type { PosConnection } from 'api/posIntegrations.api';
import { useConnections } from 'views/pos-integrations/hooks/usePosIntegrations';
import { connectionPath, findLiveConnection } from 'views/pos-integrations/resumeRoutes';
import type { ImportBanner, TileSync } from './tileSync';
import { bankLastSynced, importBanner, posLastSynced, quickbooksLastSynced, squareLastSynced, tileSync } from './tileSync';
import type { LegacySquareStatus } from './squareEntry';
import { SQUARE_CONNECT_ROUTE, squareEntry } from './squareEntry';

export interface IntegrationCatalogItem {
  id: string;
  name: string;
  description: string;
  category: 'Accounting' | 'Banking' | 'Payments' | 'Point of sale' | 'Data import';
  availability: 'available' | 'coming_soon';
  route?: string;
}

export const createIntegrationCatalog = (): IntegrationCatalogItem[] => [
  {
    id: 'bank',
    name: 'Bank account',
    description: 'Connect your business accounts for daily transaction updates.',
    category: 'Banking',
    availability: 'available',
    route: '/integrations/bank'
  },
  {
    id: 'quickbooks',
    name: 'QuickBooks',
    description: 'Sync invoices, customers, and accounting entries.',
    category: 'Accounting',
    availability: 'available',
    route: '/integrations/quickbooks'
  },
  {
    id: 'square',
    name: 'Square',
    description: 'Connect sales, inventory, and payment data from Square.',
    category: 'Point of sale',
    availability: 'available',
    route: SQUARE_CONNECT_ROUTE
  },
  {
    id: 'stripe-connect',
    name: 'Stripe Payments',
    description: 'Take card payments in store and receive payouts.',
    category: 'Payments',
    availability: 'available',
    route: '/settings/payments/onboarding'
  },
  {
    id: 'stripe-billing',
    name: 'Stripe Billing',
    description: 'Manage subscription billing for your Allyvia plan.',
    category: 'Payments',
    availability: 'available',
    route: '/settings?tab=billing'
  },
  {
    id: 'csv',
    name: 'CSV import',
    description:
      'Drop any number of exports — customers, products, stock, sales, expenses — and review one report before anything imports.',
    category: 'Data import',
    availability: 'available',
    route: '/integrations/import'
  },
  {
    id: 'shopify',
    name: 'Shopify',
    description: 'Connect Shopify and Shopify POS data.',
    category: 'Point of sale',
    availability: 'available',
    route: '/integrations/pos/connect/shopify'
  },
  {
    id: 'lightspeed',
    name: 'Lightspeed',
    description: 'Connect Lightspeed Retail X-Series (formerly Vend): catalogue, customers, stock and sales.',
    category: 'Point of sale',
    availability: 'available',
    route: '/integrations/pos/connect/lightspeed'
  },
  {
    id: 'clover',
    name: 'Clover',
    description: 'Connect Clover inventory, customers, and orders.',
    category: 'Point of sale',
    availability: 'coming_soon'
  },
  {
    id: 'xero',
    name: 'Xero',
    description: 'Sync accounting data with Xero.',
    category: 'Accounting',
    availability: 'coming_soon'
  }
];

export type IntegrationDisplayStatus = 'available' | 'connected' | 'needs_attention' | 'unavailable' | 'loading';

const POS_CATALOG_PROVIDERS = ['square', 'shopify', 'lightspeed'] as const;

/**
 * Status and route for the POS cards that connect through the shared wizard.
 * A live connection's Manage opens its connection page (history, approvals);
 * one still finishing sign-in stays on Connect, which resumes the wizard.
 * Square only: a company with a legacy Square connection and no POS one keeps
 * Manage on the legacy page (see squareEntry).
 */
export const posCatalogOverrides = (connections: PosConnection[] | undefined, legacySquare?: Partial<LegacySquareStatus> | null) => {
  const statusById: Partial<Record<string, IntegrationDisplayStatus>> = {};
  const routeById: Partial<Record<string, string>> = {};
  POS_CATALOG_PROVIDERS.forEach((provider) => {
    const connection = findLiveConnection(connections, provider);
    if (!connection || connection.status === 'connecting') return;
    statusById[provider] = connection.status === 'active' ? 'connected' : 'needs_attention';
    routeById[provider] = connectionPath(connection.id);
  });
  const square = squareEntry(connections, legacySquare);
  if (square.source === 'legacy') {
    statusById.square = square.status;
    routeById.square = square.route;
  }
  return { statusById, routeById };
};

interface IntegrationCatalogGridProps {
  items: IntegrationCatalogItem[];
  statusById: Partial<Record<string, IntegrationDisplayStatus>>;
  /** Replaces an item's catalog route, e.g. a connected POS goes to its connection page. */
  routeById?: Partial<Record<string, string>>;
  /** The first-import tag, a failed import's reason and the "Last synced" line per tile; see tileSync. */
  syncById?: Partial<Record<string, TileSync>>;
  canManage: boolean;
  onNavigate: (route: string) => void;
}

const statusDetails = (status: IntegrationDisplayStatus | 'coming_soon') => {
  switch (status) {
    case 'connected':
      return { label: 'Connected', color: 'success' as const };
    case 'needs_attention':
      return { label: 'Needs attention', color: 'warning' as const };
    case 'unavailable':
      return { label: 'Unavailable here', color: 'default' as const };
    case 'loading':
      return { label: 'Checking…', color: 'default' as const };
    case 'coming_soon':
      return { label: 'Coming soon', color: 'default' as const };
    default:
      return { label: 'Available', color: 'info' as const };
  }
};

const actionDetails = (item: IntegrationCatalogItem, status: IntegrationDisplayStatus | 'coming_soon') => {
  if (status === 'coming_soon') return { label: 'Coming soon', ariaLabel: `${item.name} is coming soon` };
  if (status === 'unavailable') return { label: 'Unavailable', ariaLabel: `${item.name} is unavailable` };
  if (status === 'loading') return { label: 'Checking…', ariaLabel: `Checking ${item.name} connection status` };
  if (status === 'connected' || status === 'needs_attention') return { label: 'Manage', ariaLabel: `Manage ${item.name}` };
  if (item.id === 'csv') return { label: 'Import', ariaLabel: 'Import from CSV' };
  if (item.id === 'stripe-billing') return { label: 'Manage plan', ariaLabel: 'Manage Stripe Billing' };
  return { label: 'Connect', ariaLabel: `Connect ${item.name}` };
};

const integrationIcon = (item: IntegrationCatalogItem) => {
  if (item.id === 'quickbooks' || item.id === 'square') {
    return (
      <img
        src={item.id === 'quickbooks' ? QuickBooksIcon : SquareIcon}
        alt=""
        aria-hidden="true"
        style={{ display: 'block', maxWidth: 42, maxHeight: 42 }}
      />
    );
  }
  if (item.id === 'bank') return <AccountBalanceOutlinedIcon aria-hidden="true" />;
  if (item.id === 'stripe-connect') return <CreditCardOutlinedIcon aria-hidden="true" />;
  if (item.id === 'stripe-billing') return <ReceiptLongOutlinedIcon aria-hidden="true" />;
  if (item.id === 'csv') return <FileUploadOutlinedIcon aria-hidden="true" />;
  return <ExtensionOutlinedIcon aria-hidden="true" />;
};

export function IntegrationCatalogGrid({
  items,
  statusById,
  routeById = {},
  syncById = {},
  canManage,
  onNavigate
}: IntegrationCatalogGridProps) {
  const renderGroup = (title: string, group: IntegrationCatalogItem[]) => (
    <Stack spacing={1.5}>
      <Typography variant="h5" component="h2">
        {title}
      </Typography>
      <Grid container spacing={gridSpacing}>
        {group.map((item) => {
          const status = item.availability === 'coming_soon' ? 'coming_soon' : statusById[item.id] || 'available';
          const statusCopy = statusDetails(status);
          const action = actionDetails(item, status);
          const route = routeById[item.id] ?? item.route;
          const disabled = !canManage || status === 'coming_soon' || status === 'unavailable' || status === 'loading' || !route;
          const sync = syncById[item.id];

          return (
            <Grid key={item.id} size={{ xs: 12, sm: 6, lg: 4 }}>
              <Card
                variant="outlined"
                sx={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: 'none',
                  transition: 'border-color 180ms ease, background-color 180ms ease',
                  '&:hover': disabled ? undefined : { borderColor: 'primary.light', bgcolor: 'action.hover' }
                }}
              >
                <CardContent sx={{ flexGrow: 1, p: 2.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1.5}>
                    <Box
                      sx={{
                        width: 48,
                        height: 48,
                        flexShrink: 0,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 1.5,
                        bgcolor: 'action.hover',
                        color: 'primary.main',
                        '& svg': { fontSize: 28 }
                      }}
                    >
                      {integrationIcon(item)}
                    </Box>
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" justifyContent="flex-end" useFlexGap>
                      {sync?.tag && <Chip size="small" label={sync.tag.label} color={sync.tag.color} />}
                      <Chip size="small" label={statusCopy.label} color={statusCopy.color} variant="outlined" />
                    </Stack>
                  </Stack>
                  <Typography variant="h4" component="h3" sx={{ mt: 2, mb: 0.75 }}>
                    {item.name}
                  </Typography>
                  <Typography variant="caption" color="primary.main" sx={{ display: 'block', mb: 1, fontWeight: 600 }}>
                    {item.category}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {item.description}
                  </Typography>
                  {sync?.reason && (
                    <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1 }}>
                      {sync.reason}
                    </Typography>
                  )}
                  {sync?.lastSynced && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                      {sync.lastSynced}
                    </Typography>
                  )}
                </CardContent>
                <CardActions sx={{ px: 2.5, pb: 2.5, pt: 0 }}>
                  <Button
                    fullWidth
                    variant={status === 'connected' || status === 'needs_attention' ? 'outlined' : 'contained'}
                    disabled={disabled}
                    aria-label={action.ariaLabel}
                    onClick={() => route && onNavigate(route)}
                    sx={{ minHeight: 44 }}
                  >
                    {action.label}
                  </Button>
                </CardActions>
              </Card>
            </Grid>
          );
        })}
      </Grid>
    </Stack>
  );

  const available = items.filter((item) => item.availability === 'available');
  const comingSoon = items.filter((item) => item.availability === 'coming_soon');

  return (
    <Stack spacing={{ xs: 3, sm: 4 }}>
      {renderGroup('Available now', available)}
      {renderGroup('Coming soon', comingSoon)}
    </Stack>
  );
}

/** The banner above the tiles while a first import runs or waits for review. Nothing otherwise. */
export function ImportBannerAlert({ banner }: { banner: ImportBanner | null }) {
  if (!banner) return null;
  return (
    <Alert severity="info">
      <Stack spacing={1}>
        {banner.importing && <span>{banner.importing}</span>}
        {banner.reviews.map((review) => (
          <Stack key={review.key} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <span>{review.text}</span>
            <Button component={RouterLink} to={review.path} size="small" variant="outlined" sx={{ flexShrink: 0 }}>
              Open
            </Button>
          </Stack>
        ))}
      </Stack>
    </Alert>
  );
}

export default function IntegrationsHub({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const currentRole = useSelector(selectEffectiveRole);
  const { quickbooks, square } = useSelector((state) => state.integrations);
  const qbSyncStatuses = useSelector((state) => state.syncProgress.statuses);
  const financialSource = useFinancialSource();
  const { all: firstImports } = useGlobalSync();

  const isAdmin = isAdminOrAbove(currentRole?.role_type);
  const companyId = currentRole?.company_id || null;
  const subscription = useSWR(currentRole ? 'integration-subscription' : null, () => subscriptionAPI.checkSubscription(), {
    shouldRetryOnError: false
  });
  const posConnections = useConnections({ enabled: !!currentRole && isAdmin });
  const legacySquare: LegacySquareStatus = {
    connected: square.connection.status === 'connected' || square.connection.status === 'expired',
    token_valid: square.connection.status !== 'expired'
  };
  const pos = posCatalogOverrides(posConnections.data, legacySquare);
  const squareCard = squareEntry(posConnections.data, legacySquare);
  const stripeConnect = useSWR(
    companyId ? `integration-stripe-connect-${companyId}` : null,
    () => stripeApi.getConnectionStatus(companyId || ''),
    { shouldRetryOnError: false }
  );

  // Determine connection status
  const qbStatus: IntegrationDisplayStatus =
    quickbooks.connection.status === 'expired'
      ? 'needs_attention'
      : quickbooks.connection.status === 'connected' || quickbooks.connection.status === 'refreshing'
        ? 'connected'
        : 'available';

  // Fetch connection statuses on mount
  useEffect(() => {
    if (currentRole && companyId && isAdmin) {
      dispatch(fetchQBConnectionStatus(companyId));
      dispatch(fetchSquareConnectionStatus(companyId));
    }
  }, [dispatch, currentRole, companyId, isAdmin]);

  // QuickBooks's "Last synced" comes from its per-entity syncs; read them once it is connected.
  const qbConnected = qbStatus === 'connected' || qbStatus === 'needs_attention';
  useEffect(() => {
    if (companyId && isAdmin && qbConnected) dispatch(fetchAllSyncStatus(companyId));
  }, [dispatch, companyId, isAdmin, qbConnected]);

  const stripeBillingStatus = String(subscription.data?.status || '').toLowerCase();
  const statusById: Partial<Record<string, IntegrationDisplayStatus>> = {
    bank: financialSource.isLoading
      ? 'loading'
      : !financialSource.data?.bank_available
        ? 'unavailable'
        : financialSource.data.connection?.error_code
          ? 'needs_attention'
          : financialSource.data.connection
            ? 'connected'
            : 'available',
    quickbooks: qbStatus,
    'stripe-connect': stripeConnect.isLoading
      ? 'loading'
      : stripeConnect.data?.action_required && stripeConnect.data?.connected
        ? 'needs_attention'
        : stripeConnect.data?.state === 'complete'
          ? 'connected'
          : 'available',
    'stripe-billing': subscription.isLoading
      ? 'loading'
      : stripeBillingStatus === 'active' || stripeBillingStatus === 'trialing' || !!subscription.data?.cancelAtPeriodEnd
        ? 'connected'
        : 'available',
    csv: 'available',
    ...pos.statusById
  };

  // The first-import states come from the header's engine, so the tags and the
  // banner always agree with the chip. Routine syncs only ever give a "Last synced" line.
  const firstImport = (key: string) => firstImports.find((item) => item.key === key);
  const isConnected = (id: string) => statusById[id] === 'connected' || statusById[id] === 'needs_attention';
  const posConnection = (provider: (typeof POS_CATALOG_PROVIDERS)[number]) => findLiveConnection(posConnections.data, provider);
  const syncById: Partial<Record<string, TileSync>> = {
    bank: tileSync(firstImport('bank'), bankLastSynced(financialSource.data), isConnected('bank')),
    quickbooks: tileSync(firstImport('quickbooks'), quickbooksLastSynced(qbSyncStatuses, quickbooks.importJob), isConnected('quickbooks'))
  };
  POS_CATALOG_PROVIDERS.forEach((provider) => {
    const connection = posConnection(provider);
    syncById[provider] = tileSync(connection && firstImport(`pos:${connection.id}`), posLastSynced(connection), isConnected(provider));
  });
  // A legacy Square connection keeps the legacy import job's rule; a POS one follows the POS rules above.
  if (squareCard.source === 'legacy') {
    syncById.square = tileSync(firstImport('square'), squareLastSynced(square.importJob), isConnected('square'));
  }
  const banner = importBanner(firstImports);

  const body = (
    <Stack spacing={{ xs: 3, sm: 4 }}>
      {currentRole && isAdmin && <ImportBannerAlert banner={banner} />}
      {currentRole && isAdmin && (
        <Box>
          <FinancialSourcePicker />
        </Box>
      )}
      {!currentRole && <Alert severity="warning">Please login to connect integrations.</Alert>}

      {currentRole && !isAdmin && (
        <Alert severity="info">
          Only administrators can manage integrations. Your role: {currentRole.role_display || currentRole.role_type}
        </Alert>
      )}
      <IntegrationCatalogGrid
        items={withoutPlaidTile(createIntegrationCatalog(), financialSource.data?.provider)}
        statusById={statusById}
        routeById={pos.routeById}
        syncById={syncById}
        canManage={!!isAdmin}
        onNavigate={(route) => navigate(route)}
      />
    </Stack>
  );

  if (embedded) return body;

  return (
    <>
      <PageHeader title="Integrations" subtitle="Connect the tools and services your shop already runs on" />
      <MainCard>{body}</MainCard>
    </>
  );
}
