// project imports
import { lazy } from 'react';
import { Navigate } from 'react-router-dom';
import Loadable from 'ui-component/Loadable';
import MainLayout from 'layout/MainLayout';
import AuthGuard from 'utils/route-guard/AuthGuard';
import MemberGuard from './guards/memberGuard';
import CrmRedirect from './CrmRedirect';
import VendorsRedirect from './VendorsRedirect';
import ImmersiveThemeProvider from 'views/inner-circle/ImmersiveThemeProvider';
import LegacyInventoryRedirect from 'views/inventory/workspace/LegacyInventoryRedirect';
import { LEGACY_INVENTORY_PATHS } from 'views/inventory/legacyRoutes';

// ALL-108 — every route below is code-split.
//
// They were all statically imported, and `Loadable` was used only in the auth
// routes. That meant analytics, the calendar, QuickBooks and the PDF generator
// all downloaded before the POS could paint — on shop wifi, at open-up, on the
// one screen a boutique cannot open the doors without. Nothing here changes
// what the routes render; it changes when their code arrives.
//
// Deliberately still eager: the layout, the guards, the redirect and the
// Inner Circle theme provider. They wrap other routes rather than being routes,
// and a Suspense boundary around a provider buys nothing.

const InventoryWorkspace = Loadable(lazy(() => import('views/inventory/workspace/InventoryWorkspace')));
const AddStockPage = Loadable(lazy(() => import('views/inventory/AddStock')));
const InventoryLocationsPage = Loadable(lazy(() => import('views/inventory/Locations')));
const PurchaseOrderEditorPage = Loadable(lazy(() => import('views/inventory/PurchaseOrderEditor')));
const TransferDetailPage = Loadable(lazy(() => import('views/inventory/TransferDetail')));
const StockCountEntryPage = Loadable(lazy(() => import('views/inventory/StockCountEntry')));
const StockCountReviewPage = Loadable(lazy(() => import('views/inventory/StockCountReview')));
const BuyPlanListPage = Loadable(lazy(() => import('views/inventory/plan/components/PlanList')));
const BuyPlanPage = Loadable(lazy(() => import('views/inventory/plan/components/PlanPage')));
const QbPostingLogPage = Loadable(lazy(() => import('views/inventory/QbPostingLog')));
const FindSizePage = Loadable(lazy(() => import('views/inventory/FindSize')));
const SizeScaleSettingsPage = Loadable(lazy(() => import('views/inventory/SizeScaleSettings')));
const SchedulingPage = Loadable(lazy(() => import('views/scheduling/index')));
const VendorsPage = Loadable(lazy(() => import('views/vendors')));
const EmployeeManagementPage = Loadable(lazy(() => import('views/employees').then((m) => ({ default: m.EmployeeManagementPage }))));
const ClockInOutPage = Loadable(lazy(() => import('views/employees').then((m) => ({ default: m.ClockInOutPage }))));
const TimeApprovalPage = Loadable(lazy(() => import('views/employees').then((m) => ({ default: m.TimeApprovalPage }))));
const KioskLogin = Loadable(lazy(() => import('views/kiosk/KioskLogin')));
const MyProfile = Loadable(lazy(() => import('views/MyProfile')));
const PaymentPlanSelection = Loadable(lazy(() => import('views/subscription/PaymentPlanSelection')));
const CheckoutSuccessPage = Loadable(lazy(() => import('views/subscription/SuccessfulCheckout')));
const BrandingOnboarding = Loadable(lazy(() => import('views/subscription/BrandingOnboarding')));
const POSRoute = Loadable(lazy(() => import('features/pos/POSRoute')));
const RefundsPage = Loadable(lazy(() => import('features/pos/RefundsPage')));

// dashboard page routing
const DashboardPage = Loadable(lazy(() => import('views/dashboard')));
const InnerCirclePage = Loadable(lazy(() => import('views/inner-circle')));
const DocumentsPage = Loadable(lazy(() => import('views/documents')));
const AnalyticsPage = Loadable(lazy(() => import('views/analytics')));
const TrendsPage = Loadable(lazy(() => import('views/analytics/trends/TrendsPage')));
const InsightsDashboard = Loadable(lazy(() => import('views/insights')));
const InsightsHistory = Loadable(lazy(() => import('views/insights/history')));
const CalendarPage = Loadable(lazy(() => import('views/calendar')));
const FinancePage = Loadable(lazy(() => import('views/finance')));
const FinanceSalesPage = Loadable(lazy(() => import('views/finance/snapshot/SalesDetail')));
const FinanceExpensesPage = Loadable(lazy(() => import('views/finance/snapshot/ExpensesDetail')));
const FinanceProfitPage = Loadable(lazy(() => import('views/finance/snapshot/ProfitDetail')));
const FinanceCashPage = Loadable(lazy(() => import('views/finance/snapshot/CashDetail')));
const FinancePositionPage = Loadable(lazy(() => import('views/finance/snapshot/PositionDetail')));
const FinanceQuickBooksPage = Loadable(lazy(() => import('views/finance/snapshot/QuickBooksExtras')));
const PlaygroundPage = Loadable(lazy(() => import('views/playground')));
const ExpensePage = Loadable(lazy(() => import('views/expense')));

// demo page routing
const RBACDemo = Loadable(lazy(() => import('views/demo/RBACDemo')));

// integrations routing
const QuickBooksPage = Loadable(lazy(() => import('views/integrations/QuickBooks')));
const XeroPage = Loadable(lazy(() => import('views/integrations/Xero')));
const BankIntegration = Loadable(lazy(() => import('views/integrations/Bank')));
// Owner trust T15: Instagram sends her back here (the server's SOCIAL_INSTAGRAM_REDIRECT_URI points at this path).
const InstagramCallback = Loadable(lazy(() => import('views/integrations/InstagramCallback')));
const SquarePage = Loadable(lazy(() => import('views/integrations/Square')));
// POS data migration (the `integrations` Django app) — distinct from the
// QuickBooks/Square financial connectors above, which sync an ongoing ledger.
const PosIntegrationsHome = Loadable(lazy(() => import('views/pos-integrations')));
const PosConnectWizard = Loadable(lazy(() => import('views/pos-integrations/ConnectWizard')));
const PosMigrationProgress = Loadable(lazy(() => import('views/pos-integrations/MigrationProgress')));
const PosReconciliationReport = Loadable(lazy(() => import('views/pos-integrations/ReconciliationReport')));
const PosConnectionSettings = Loadable(lazy(() => import('views/pos-integrations/ConnectionSettings')));
const PosOAuthCallback = Loadable(lazy(() => import('views/pos-integrations/OAuthCallback')));
// The file front door (context-graph P1b): one drop for every export.
const ImportDropPage = Loadable(lazy(() => import('views/integrations/import/ImportDropPage')));
const SettingsPage = Loadable(lazy(() => import('views/settings')));
// Stripe Connect payments onboarding. The /return and /refresh paths are the
// backend's Account Link return_url / refresh_url (services._onboarding_urls,
// overridable via STRIPE_ONBOARDING_RETURN_PATH / _REFRESH_PATH) — keep them
// in sync with the backend settings.
const StripeOnboardingStatusPage = Loadable(lazy(() => import('views/settings/payments/StripeOnboardingStatus')));
const StripeOnboardingRefreshPage = Loadable(lazy(() => import('views/settings/payments/StripeOnboardingRefresh')));

// auth routing
const GoogleDriveCallback = Loadable(lazy(() => import('views/auth/GoogleDriveCallback')));

// ==============================|| MAIN ROUTING ||============================== //

const StorefrontOverview = Loadable(lazy(() => import('views/storefront/overview')));
const StorefrontBuilder = Loadable(lazy(() => import('views/storefront/builder')));
const StorefrontProducts = Loadable(lazy(() => import('views/storefront/products')));
const StorefrontDomains = Loadable(lazy(() => import('views/storefront/domains')));
const StorefrontOrders = Loadable(lazy(() => import('views/storefront/orders')));
const StorefrontSettings = Loadable(lazy(() => import('views/storefront/settings')));

const MainRoutes = {
  path: '/',
  children: [
    {
      path: '/',
      element: (
        <AuthGuard>
          <MemberGuard>
            <MainLayout />
          </MemberGuard>
        </AuthGuard>
      ),
      children: [
        { path: '/', element: <DashboardPage /> },
        { path: '/storefront', element: <Navigate to="/storefront/overview" replace /> },
        { path: '/storefront/overview/*', element: <StorefrontOverview /> },
        { path: '/storefront/builder/*', element: <StorefrontBuilder /> },
        { path: '/storefront/products/*', element: <StorefrontProducts /> },
        { path: '/storefront/domains/*', element: <StorefrontDomains /> },
        { path: '/storefront/orders/*', element: <StorefrontOrders /> },
        { path: '/storefront/settings/*', element: <StorefrontSettings /> },
        { path: '/dashboard', element: <DashboardPage /> },
        { path: '/pos', element: <POSRoute /> },
        // Hangs off the `pos` module in memberGuard's MODULE_PATHS, not a
        // module of its own: `pos.refund` is a dotted ACTION key inside the
        // pos module server-side, not a separate grantable module.
        { path: '/pos/refunds', element: <RefundsPage /> },
        { path: '/refunds', element: <Navigate to="/pos/refunds" replace /> },
        { path: '/demo', element: <RBACDemo /> },
        { path: '/finance', element: <FinancePage /> },
        // Finance detail pages (finance plan Task 8); each shares the snapshot's ?start=&end=&location_id=.
        { path: '/finance/sales', element: <FinanceSalesPage /> },
        { path: '/finance/expenses', element: <FinanceExpensesPage /> },
        { path: '/finance/profit', element: <FinanceProfitPage /> },
        { path: '/finance/cash', element: <FinanceCashPage /> },
        { path: '/finance/position', element: <FinancePositionPage /> },
        { path: '/finance/quickbooks', element: <FinanceQuickBooksPage /> },
        // The old tabbed and bank pages are gone; an old bookmark lands on the snapshot.
        { path: '/finance/classic', element: <Navigate to="/finance" replace /> },
        { path: '/expense/bills', element: <ExpensePage /> },
        { path: '/employees', element: <EmployeeManagementPage /> },
        { path: '/crm', element: <CrmRedirect /> },
        {
          path: '/inner-circle',
          element: (
            <ImmersiveThemeProvider>
              <InnerCirclePage />
            </ImmersiveThemeProvider>
          )
        },
        {
          path: '/inner-circle/surveys/drafts',
          element: <Navigate to="/inner-circle?tab=outreach" replace />
        },
        // One page: the Inventory workspace (?tab=&view=, see views/inventory/tabs.ts).
        { path: '/inventory', element: <InventoryWorkspace /> },
        // Every old list route lands on its tab (views/inventory/legacyRoutes.ts).
        ...LEGACY_INVENTORY_PATHS.map((path) => ({ path, element: <LegacyInventoryRedirect /> })),
        // /inventory/update is Add stock: scan barcode → qty → ledger adjust.
        { path: '/inventory/update', element: <AddStockPage /> },
        // The counter tool: "do you have this in a 32, and where?" — scan-first.
        { path: '/inventory/find', element: <FindSizePage /> },
        { path: '/inventory/locations', element: <InventoryLocationsPage /> },
        { path: '/inventory/size-scales', element: <SizeScaleSettingsPage /> },
        // Plan mode (buy planner B9). planListing.ts's planHref and dashboard.ts build links to these.
        { path: '/inventory/plan', element: <BuyPlanListPage /> },
        { path: '/inventory/plan/:planId', element: <BuyPlanPage /> },
        { path: '/inventory/quickbooks/log', element: <QbPostingLogPage /> },
        // 'new' and a uuid are the same component: it serves a fresh draft, an
        // editable draft and a read-only order, chosen from the PO's status.
        // Session 8's reorder inbox deep-links straight to the uuid form.
        { path: '/inventory/purchase-orders/new', element: <PurchaseOrderEditorPage /> },
        { path: '/inventory/purchase-orders/:purchaseOrderId', element: <PurchaseOrderEditorPage /> },
        // TransferDetail owns a real id; a new or edited draft lives on the Counts tab.
        { path: '/inventory/transfers/:transferId', element: <TransferDetailPage /> },
        { path: '/inventory/stock-counts/:stockCountId', element: <StockCountEntryPage /> },
        { path: '/inventory/stock-counts/:stockCountId/review', element: <StockCountReviewPage /> },
        { path: '/scheduling', element: <SchedulingPage /> },
        // Bills and payees: the payables page, moved under Finance & accounting (owner trust T5). /vendors redirects.
        { path: '/finance/payees', element: <VendorsPage /> },
        { path: '/vendors', element: <VendorsRedirect /> },
        { path: '/documents', element: <DocumentsPage /> },
        { path: '/analytics', element: <AnalyticsPage /> },
        // Owner trust T14: one chart for one store. Gated with /analytics (moduleAccess matches by prefix).
        { path: '/analytics/trends', element: <TrendsPage /> },
        { path: '/insights', element: <InsightsDashboard /> },
        // Insights redesign S5: this visit's actions. Gated with /insights (moduleAccess matches by prefix).
        { path: '/insights/history', element: <InsightsHistory /> },
        { path: '/calendar', element: <CalendarPage /> },
        { path: '/playground', element: <PlaygroundPage /> },
        // Integrations lives in Settings now (owner, 2026-09-11); the connector sub-routes stay.
        { path: '/integrations', element: <Navigate to="/settings?tab=integrations" replace /> },
        // Redirect old onboarding route to new settings tab location
        { path: '/onboarding', element: <Navigate to="/settings?tab=onboarding" replace /> },
        { path: '/integrations/quickbooks', element: <QuickBooksPage /> },
        { path: '/integrations/xero', element: <XeroPage /> },
        { path: '/integrations/bank', element: <BankIntegration /> },
        { path: '/integrations/instagram/callback', element: <InstagramCallback /> },
        // Only a company with a legacy Square connection stays here (status and
        // disconnect); everyone else is sent to the POS wizard.
        { path: '/integrations/square', element: <SquarePage /> },
        // Square's registered redirect URL. It now finishes the POS connector's
        // OAuth (views/pos-integrations/oauthRedirect.ts).
        { path: '/integrations/square/callback', element: <PosOAuthCallback provider="square" /> },
        { path: '/integrations/pos', element: <PosIntegrationsHome /> },
        { path: '/integrations/import', element: <ImportDropPage /> },
        { path: '/integrations/import/:dropId', element: <ImportDropPage /> },
        // The four-slot CSV wizard is superseded by Import data; kept one release behind this redirect.
        { path: '/integrations/pos/connect/csv', element: <Navigate to="/integrations/import" replace /> },
        { path: '/integrations/pos/connect/:provider', element: <PosConnectWizard /> },
        // One redirect URL for every provider but Square (above): the signed
        // state says which connection came back.
        { path: '/integrations/pos/callback', element: <PosOAuthCallback /> },
        { path: '/integrations/pos/runs/:runId', element: <PosMigrationProgress /> },
        { path: '/integrations/pos/runs/:runId/report', element: <PosReconciliationReport /> },
        { path: '/integrations/pos/connections/:connectionId', element: <PosConnectionSettings /> },
        { path: '/me', element: <MyProfile /> },
        { path: '/settings', element: <SettingsPage /> },
        { path: '/settings/payments/onboarding', element: <StripeOnboardingStatusPage /> },
        // Stripe redirects here when the hosted flow is completed or exited.
        { path: '/settings/payments/onboarding/return', element: <StripeOnboardingStatusPage /> },
        // Stripe redirects here when an Account Link is expired/already used.
        { path: '/settings/payments/onboarding/refresh', element: <StripeOnboardingRefreshPage /> },
        { path: '/employees/clock', element: <ClockInOutPage /> },
        { path: '/employees/time-approval', element: <TimeApprovalPage /> },
        { path: '/auth/google-drive/callback', element: <GoogleDriveCallback /> },
        // Kiosk mode routes
        { path: '/kiosk/login', element: <KioskLogin /> },
        // Redirect bare kiosk path to clock directly (no intermediate shell page)
        { path: '/kiosk', element: <ClockInOutPage /> },
        {
          path: '/kiosk/clock',
          element: (
            <MemberGuard>
              <ClockInOutPage />
            </MemberGuard>
          )
        },
        {
          // Kiosk-safe lookup: same screen, search-only entry, no nav-out links.
          path: '/kiosk/find-size',
          element: (
            <MemberGuard>
              <FindSizePage kiosk />
            </MemberGuard>
          )
        },
        {
          // Owner-confirmed repoint (size-scales spec Part 3 #5): kiosk users get
          // the counter lookup, not the old flat table — "do we have it, and
          // where" is what floor staff actually need at this URL.
          path: '/kiosk/inventory',
          element: (
            <MemberGuard>
              <FindSizePage kiosk />
            </MemberGuard>
          )
        }
      ]
    },
    // The subscription pages sit outside MainLayout (full page) but behind the
    // same MemberGuard: on a locked kiosk the owner's session is still signed in
    // underneath, and picking a plan or rebranding the store must not be one
    // typed URL away.
    {
      path: '/paymentplan',
      element: (
        <AuthGuard>
          <MemberGuard>
            <PaymentPlanSelection />
          </MemberGuard>
        </AuthGuard>
      )
    },
    {
      path: '/checkout/success',
      element: (
        <AuthGuard>
          <MemberGuard>
            <CheckoutSuccessPage />
          </MemberGuard>
        </AuthGuard>
      )
    },
    {
      // Optional post-checkout "Make it yours" branding step (full-screen, outside MainLayout).
      path: '/onboarding/branding',
      element: (
        <AuthGuard>
          <MemberGuard>
            <BrandingOnboarding />
          </MemberGuard>
        </AuthGuard>
      )
    }
  ]
};

export default MainRoutes;
