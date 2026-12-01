// The decisions behind the daily pull and the disconnect on the connection
// settings screen, kept out of the component so they can be tested without a
// DOM (the repo has no jsdom).
//
// Nothing here is Shopify-specific: the backend reports the same `sync` shape
// for every connector that can stay in sync, so the screen reads it the same
// way for each.

import { formatDistance } from 'date-fns';

import type {
  ConnectionMode,
  ConnectionSync,
  MigrationRunSummary,
  PosConnection,
  Provider,
  PullStatus,
  RunStatus
} from 'api/posIntegrations.api';

/**
 * The "reconnect to grant staff access" prompt, or null when there is nothing
 * to ask. Only for a connection that is otherwise working: `needs_reauth` has
 * its own, louder prompt, and reconnecting there grants staff access too.
 */
export const staffAccessPrompt = (
  connection: Pick<PosConnection, 'status' | 'provider_label' | 'staff_access'>
): { title: string; body: string; action: string } | null => {
  if (connection.status !== 'active' && connection.status !== 'needs_attention') return null;
  if (!connection.staff_access?.needs_reconnect) return null;
  const label = connection.provider_label;
  return {
    title: `Your ${label} team isn’t in Allyvia yet`,
    body:
      `This connection was set up before Allyvia could import staff, so ${label} hasn’t been asked for permission to share your team. ` +
      `Reconnect and approve it, then pull to bring your team in. Customers, items and sales keep syncing either way.`,
    action: `Reconnect ${label} to grant staff access`
  };
};

/** What the settings page says once the merchant is back from granting it. */
export const staffReconnectOutcome = (
  connection: Pick<PosConnection, 'provider_label' | 'staff_access'>
): { severity: 'success' | 'warning'; text: string } =>
  connection.staff_access?.needs_reconnect
    ? {
        severity: 'warning',
        text: `${connection.provider_label} is connected, but staff access wasn’t approved, so your team still can’t be imported.`
      }
    : {
        severity: 'success',
        text: `Staff access granted. Use “Pull now” below to bring your ${connection.provider_label} team in. Nobody is invited or given a login.`
      };

/** Statuses where the server is still working on a run and the screen should keep asking. */
export const ACTIVE_RUN_STATUSES: RunStatus[] = ['pending', 'extracting', 'validating', 'committing'];

export const isRunActive = (status?: RunStatus) => !!status && ACTIVE_RUN_STATUSES.includes(status);

/**
 * An import the merchant started. Webhook deltas (one run per webhook, about a
 * second apart on a busy store) and incremental polls are runs too, and
 * `latest_run` is the newest of any kind, so check this before treating a run
 * as "the import".
 */
export const isMerchantImport = (run: Pick<MigrationRunSummary, 'kind'> | null | undefined) => run?.kind === 'initial';

/** The Imports table: merchant-started imports only, in the API's newest-first order. */
export const merchantImports = (runs: MigrationRunSummary[] | undefined) => (runs ?? []).filter(isMerchantImport);

export const PULL_STATUS_LABELS: Record<PullStatus, string> = {
  succeeded: 'Succeeded',
  failed: 'Failed',
  skipped: 'Skipped'
};

/** Statuses the backend will pull from (integrations/pulls.py PULLABLE). */
const PULLABLE = ['active', 'needs_attention'];

/** "5 minutes ago", or '' for a missing or unreadable time. */
export const relativeTime = (iso: string | null | undefined, now: Date = new Date()): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return formatDistance(date, now, { addSuffix: true });
};

// Singular and plural, in the order a merchant cares about: sales first.
const COMMITTED_NOUNS: Array<[string, string, string]> = [
  ['order', 'order', 'orders'],
  ['inventory_level', 'stock level', 'stock levels'],
  ['customer', 'customer', 'customers'],
  ['product', 'product', 'products'],
  ['variant', 'variant', 'variants'],
  ['employee', 'staff member', 'staff members']
];

/** "3 orders, 1 stock level", or 'No changes' when nothing was committed. */
export const committedSummary = (committed: Record<string, number> | null | undefined): string => {
  const counts = committed ?? {};
  const known = new Set(COMMITTED_NOUNS.map(([entity]) => entity));
  const parts = COMMITTED_NOUNS.filter(([entity]) => counts[entity] > 0).map(
    ([entity, one, many]) => `${counts[entity]} ${counts[entity] === 1 ? one : many}`
  );
  Object.entries(counts)
    .filter(([entity, count]) => !known.has(entity) && count > 0)
    .forEach(([entity, count]) => parts.push(`${count} ${entity.replace(/_/g, ' ')}`));
  return parts.length ? parts.join(', ') : 'No changes';
};

/** "Last pull: 2 hours ago · Succeeded", or null before the first pull. */
export const lastPullLine = (sync: ConnectionSync | undefined, now: Date = new Date()): string | null => {
  const last = sync?.last_pull;
  if (!last) return null;
  const when = relativeTime(last.at, now) || 'at an unknown time';
  return `Last pull: ${when} · ${PULL_STATUS_LABELS[last.status] ?? last.status}`;
};

/** The failure error or the skip reason, whichever applies, or ''. */
export const lastPullDetail = (sync: ConnectionSync | undefined): string => {
  const last = sync?.last_pull;
  if (!last) return '';
  if (last.status === 'failed') return last.error || 'The pull failed.';
  if (last.status === 'skipped') return last.reason || '';
  return '';
};

/** True while the server is working on a pull or a disconnect, so the screen should keep asking. */
export const shouldPollSync = (connection: PosConnection | undefined): boolean =>
  !!connection?.sync?.pull_requested_at || connection?.sync?.disconnect?.state === 'pulling';

/**
 * Why "Pull now" is off, or null when it can be pressed. The backend refuses
 * the same cases with a 400/409; saying so up front saves the round trip.
 */
export const pullNowBlocker = (connection: PosConnection): string | null => {
  if (connection.status === 'disconnected' || !PULLABLE.includes(connection.status)) return 'This connection is not connected.';
  if (connection.mode !== 'ongoing') return 'Turn on keep in sync to pull changes every day.';
  if (connection.sync?.disconnect?.state === 'pulling') return 'Disconnecting. The final pull is running.';
  if (connection.sync?.pull_requested_at) return 'A pull is running.';
  if (isMerchantImport(connection.latest_run) && isRunActive(connection.latest_run?.status))
    return 'An import is running. Try again when it finishes.';
  return null;
};

export type DisconnectView = 'idle' | 'pulling' | 'failed' | 'done';

/** Which disconnect state the screen shows. */
export const disconnectView = (connection: PosConnection): DisconnectView => {
  if (connection.status === 'disconnected' || connection.sync?.disconnect?.state === 'disconnected') return 'done';
  const state = connection.sync?.disconnect?.state;
  if (state === 'pulling') return 'pulling';
  if (state === 'final_pull_failed') return 'failed';
  return 'idle';
};

/** Why the final pull failed, in the merchant's words where the backend gave some. */
export const finalPullError = (connection: PosConnection): string => {
  const progress = connection.sync?.disconnect;
  return asSentence(progress?.error || progress?.final_pull?.error || 'The final pull did not finish.');
};

/** Capitalised and closed with a stop, so a backend fragment reads as a sentence. */
const asSentence = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const capped = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
};

/**
 * Connectors that keep a store in sync (backend `supports_ongoing_sync`), for
 * when the providers list has not loaded. The server's answer wins once it has.
 */
export const ONGOING_SYNC_PROVIDERS: readonly Provider[] = ['shopify', 'lightspeed', 'square'];

/**
 * Whether a provider can keep in sync: the providers endpoint's
 * `supports_ongoing_sync` when known, otherwise ONGOING_SYNC_PROVIDERS. A
 * spreadsheet never can.
 */
export const supportsOngoingSync = (provider: Provider | undefined, supports?: boolean | null): boolean => {
  if (!provider || provider === 'csv') return false;
  if (typeof supports === 'boolean') return supports;
  return ONGOING_SYNC_PROVIDERS.includes(provider);
};

/**
 * The mode the connect wizard starts on: keep in sync for every provider that
 * supports it, because the nightly pull only runs for ongoing connections. A
 * one-time connection imports once and then goes stale. CSV, and any provider
 * that cannot keep in sync, start on one-time.
 */
export const defaultConnectMode = (provider: Provider | undefined, supports?: boolean | null): ConnectionMode =>
  supportsOngoingSync(provider, supports) ? 'ongoing' : 'one_time';

/**
 * The wizard's mode: a connection it resumes keeps the mode it was saved with;
 * a new one starts on defaultConnectMode.
 */
export const wizardStartMode = (
  provider: Provider | undefined,
  existing: Pick<PosConnection, 'mode'> | null | undefined,
  supports?: boolean | null
): ConnectionMode => existing?.mode ?? defaultConnectMode(provider, supports);

export const ONE_TIME_HINT =
  'This connection imported once and is not updating. Turn on Keep in sync to pull new sales and stock every night.';

/**
 * The line under the connection page's mode switch for a one-time connection
 * that could keep in sync, or null. Only while the switch is on screen
 * (an active connection), since the line tells the merchant to use it.
 */
export const oneTimeHint = (connection: Pick<PosConnection, 'mode' | 'status' | 'provider'>, supports?: boolean | null): string | null =>
  connection.mode === 'one_time' && connection.status === 'active' && supportsOngoingSync(connection.provider, supports)
    ? ONE_TIME_HINT
    : null;
