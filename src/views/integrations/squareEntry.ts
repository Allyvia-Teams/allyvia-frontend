// Where a Square button goes, and what its card says.
//
// Square has two integrations in the backend. The POS connector (the shared
// wizard, like Lightspeed and Shopify) keeps a store in sync: review and
// approve, nightly poll, token refresh, drift audit. The legacy integration at
// /integrations/square copied Square data in once at connect and never again.
// Every new connection goes through the POS connector. The legacy page stays
// only for a company that still has a legacy connection, so it can see its
// status and disconnect.
//
// A legacy connection is read from GET /square/status/:companyId/ (`connected`,
// which the backend derives from the merchant id and refresh token stored on
// the Company). Pure, no axios, so the rules test without a DOM.

import type { PosConnection } from 'api/posIntegrations.api';
import type { SquareConnectionStatus } from 'api/square';
import { connectionPath, findLiveConnection } from 'views/pos-integrations/resumeRoutes';

export const SQUARE_CONNECT_ROUTE = '/integrations/pos/connect/square';

/** The react-query key for GET /square/status/:companyId/, shared by the legacy page's gate and the wizard. */
export const legacySquareStatusKey = (companyId: string | null | undefined) => ['square-legacy-status', companyId ?? null] as const;
export const LEGACY_SQUARE_ROUTE = '/integrations/square';

export type LegacySquareStatus = Pick<SquareConnectionStatus, 'connected' | 'token_valid'>;

/** Whether the company still has a connection made through the legacy Square integration. */
export const hasLegacySquare = (status: Partial<LegacySquareStatus> | null | undefined): boolean => !!status?.connected;

export type SquareEntryStatus = 'available' | 'connected' | 'needs_attention';

export interface SquareEntry {
  /** Which integration the card stands for. `none` means nothing is connected yet. */
  source: 'pos' | 'legacy' | 'none';
  status: SquareEntryStatus;
  route: string;
  /** The live POS connection, when the card stands for it. */
  connection?: PosConnection;
  /** A POS connection and a legacy one at the same time: the legacy one should be disconnected. */
  legacyAlsoConnected: boolean;
}

/**
 * The one Square card. A POS connection past sign-in wins: Manage opens its
 * connection page, and needs attention when it is not active, as Lightspeed's
 * card does. Otherwise a legacy connection keeps its page. Otherwise Connect
 * opens the wizard, which also resumes a POS connection still finishing sign-in.
 */
export const squareEntry = (
  connections: PosConnection[] | undefined,
  legacy: Partial<LegacySquareStatus> | null | undefined
): SquareEntry => {
  const pos = findLiveConnection(connections, 'square');
  const legacyConnected = hasLegacySquare(legacy);
  if (pos && pos.status !== 'connecting') {
    return {
      source: 'pos',
      status: pos.status === 'active' ? 'connected' : 'needs_attention',
      route: connectionPath(pos.id),
      connection: pos,
      legacyAlsoConnected: legacyConnected
    };
  }
  if (legacyConnected) {
    return {
      source: 'legacy',
      status: legacy?.token_valid === false ? 'needs_attention' : 'connected',
      route: LEGACY_SQUARE_ROUTE,
      legacyAlsoConnected: false
    };
  }
  return { source: 'none', status: 'available', route: SQUARE_CONNECT_ROUTE, legacyAlsoConnected: false };
};

export type LegacySquareGate = 'loading' | 'error' | 'show' | 'redirect';

/**
 * What /integrations/square does: wait for the legacy status, show the page to
 * a company with a legacy connection, and send everyone else to the wizard. A
 * failed status read is an error, not a redirect: sending a legacy company to
 * the wizard because a request failed would hide its only way to disconnect.
 */
export const legacySquareGate = ({
  loading,
  error,
  status
}: {
  loading: boolean;
  error: boolean;
  status: Partial<LegacySquareStatus> | null | undefined;
}): LegacySquareGate => {
  if (loading) return 'loading';
  if (error) return 'error';
  return hasLegacySquare(status) ? 'show' : 'redirect';
};

/**
 * Whether the wizard must stop a Square connect: the company still has a
 * legacy connection and no POS one. Both connections write the same Square
 * orders as separate sales (the backend matches neither against the other),
 * so the legacy one has to go first. A company that already has both is not
 * stopped here: the wizard is how its POS connection signs in again.
 */
export const squareWizardBlocked = (
  provider: string | undefined,
  connections: PosConnection[] | undefined,
  legacy: Partial<LegacySquareStatus> | null | undefined
): boolean => provider === 'square' && hasLegacySquare(legacy) && squareEntry(connections, legacy).source !== 'pos';
