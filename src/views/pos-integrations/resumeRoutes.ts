// Where a merchant who already has a POS connection should land, for the
// integrations catalog and the connect wizard. Kept free of api/axios imports
// so it can be tested without a DOM (the repo has no jsdom).

import type { PosConnection, Provider, RunStatus } from 'api/posIntegrations.api';
import { isMerchantImport, isRunActive } from './syncStatus';

/**
 * Router state for sending a merchant into the wizard to reconnect or finish
 * authorizing. The wizard then stays put even if an import is in flight.
 */
export const RECONNECT_STATE = { reconnect: true } as const;

export const isReconnecting = (state: unknown): boolean => !!state && (state as { reconnect?: unknown }).reconnect === true;

export const connectionPath = (connectionId: string) => `/integrations/pos/connections/${connectionId}`;

/** The provider's connection the wizard reuses: any that is not disconnected. */
export const findLiveConnection = (connections: PosConnection[] | undefined, provider: Provider | undefined) =>
  provider ? connections?.find((c) => c.provider === provider && c.status !== 'disconnected') : undefined;

// --- reconnecting to grant staff access -------------------------------------
//
// The wizard is the wrong place to land after this: the connection is already
// active, so the wizard skips sign-in and offers a fresh import. The settings
// page starts the consent itself, leaves a marker for the trip through the
// provider, and the callback returns the merchant to where they started.

const STAFF_RECONNECT_KEY = 'pos.staffReconnect';

type MarkerStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const sessionStore = (): MarkerStore | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null; // private mode, blocked site data
  }
};

/** Remember, across the redirect to the provider, which connection asked for staff access. */
export const markStaffReconnect = (connectionId: string, store: MarkerStore | null = sessionStore()) => {
  try {
    store?.setItem(STAFF_RECONNECT_KEY, connectionId);
  } catch {
    // Without the marker the merchant lands in the wizard, as every other reconnect does.
  }
};

/** The connection that asked, read once: a marker never outlives one callback. */
export const takeStaffReconnect = (store: MarkerStore | null = sessionStore()): string | null => {
  try {
    const id = store?.getItem(STAFF_RECONNECT_KEY) ?? null;
    store?.removeItem(STAFF_RECONNECT_KEY);
    return id;
  } catch {
    return null;
  }
};

/** Router state the settings page reads to say what the reconnect achieved. */
export const STAFF_RECONNECTED_STATE = { staffReconnected: true } as const;

export const cameFromStaffReconnect = (state: unknown): boolean =>
  !!state && (state as { staffReconnected?: unknown }).staffReconnected === true;

/**
 * Where a finished OAuth exchange sends the merchant: back to the connection's
 * settings when that page started it for staff access, else into the wizard.
 */
export const afterOAuthRoute = (
  connection: Pick<PosConnection, 'id' | 'provider'>,
  staffReconnectId: string | null
): { path: string; state: object } =>
  staffReconnectId === connection.id
    ? { path: connectionPath(connection.id), state: STAFF_RECONNECTED_STATE }
    : { path: `/integrations/pos/connect/${connection.provider}`, state: RECONNECT_STATE };

const isRunInFlight = (status: RunStatus) => status === 'awaiting_approval' || isRunActive(status);

/**
 * Where the wizard should send a merchant whose connection already has an
 * import in flight, or null to show the wizard. A finished, failed or
 * cancelled run returns null so a re-import is still possible, and so does any
 * run the merchant did not start (a webhook delta or an incremental poll).
 */
export const wizardResumeRoute = (
  connection: Pick<PosConnection, 'status' | 'latest_run'> | undefined,
  { reconnecting = false }: { reconnecting?: boolean } = {}
): string | null => {
  if (!connection || reconnecting || connection.status === 'needs_reauth') return null;
  const run = connection.latest_run;
  if (!run || !isMerchantImport(run) || !isRunInFlight(run.status)) return null;
  return run.status === 'awaiting_approval' ? `/integrations/pos/runs/${run.id}/report` : `/integrations/pos/runs/${run.id}`;
};
