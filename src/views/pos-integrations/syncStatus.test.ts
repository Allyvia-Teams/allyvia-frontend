import { describe, expect, it } from 'vitest';

import type { ConnectionSync, MigrationRunSummary, PosConnection } from 'api/posIntegrations.api';
import {
  committedSummary,
  defaultConnectMode,
  oneTimeHint,
  ONE_TIME_HINT,
  wizardStartMode,
  disconnectView,
  finalPullError,
  lastPullDetail,
  lastPullLine,
  merchantImports,
  pullNowBlocker,
  relativeTime,
  shouldPollSync,
  staffAccessPrompt,
  staffReconnectOutcome
} from './syncStatus';

const NOW = new Date('2026-10-27T12:00:00Z');

const sync = (over: Partial<ConnectionSync> = {}): ConnectionSync => ({
  last_pull: null,
  last_successful_pull_at: null,
  pull_requested_at: null,
  disconnect: null,
  backfill_years_done: [],
  own_app: false,
  ...over
});

const connection = (over: Partial<PosConnection> = {}, syncOver: Partial<ConnectionSync> = {}): PosConnection => ({
  id: 'c1',
  provider: 'shopify',
  provider_label: 'Shopify',
  status: 'active',
  mode: 'ongoing',
  external_account_id: 'shop',
  token_expires_at: null,
  files: {},
  locations: {},
  latest_run: null,
  auto_commit: false,
  default_currency: 'USD',
  shop_domain: 'shop.myshopify.com',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  sync: sync(syncOver),
  ...over
});

describe('relativeTime', () => {
  it('reads an ISO time relative to now, and is empty for nothing', () => {
    expect(relativeTime('2026-10-27T10:00:00Z', NOW)).toBe('about 2 hours ago');
    expect(relativeTime(null, NOW)).toBe('');
    expect(relativeTime('not a date', NOW)).toBe('');
  });
});

describe('committedSummary', () => {
  it('names what came across, sales first, singular where it is one', () => {
    expect(committedSummary({ inventory_level: 1, order: 3 })).toBe('3 orders, 1 stock level');
    expect(committedSummary({ customer: 2, product: 1, variant: 4, order: 0 })).toBe('2 customers, 1 product, 4 variants');
  });

  it('says so when nothing changed', () => {
    expect(committedSummary({ order: 0 })).toBe('No changes');
    expect(committedSummary(null)).toBe('No changes');
  });

  it('keeps an entity it does not know rather than dropping it', () => {
    expect(committedSummary({ gift_card: 2 })).toBe('2 gift card');
  });
});

describe('lastPullLine and lastPullDetail', () => {
  it('is null before the first pull', () => {
    expect(lastPullLine(sync(), NOW)).toBeNull();
    expect(lastPullLine(undefined, NOW)).toBeNull();
  });

  it('gives when and how it ended, with no em dash', () => {
    const line = lastPullLine(sync({ last_pull: { at: '2026-10-27T11:55:00Z', trigger: 'schedule', status: 'succeeded' } }), NOW);
    expect(line).toBe('Last pull: 5 minutes ago · Succeeded');
    expect(line).not.toContain(String.fromCharCode(0x2014));
  });

  it('carries the error for a failure and the reason for a skip', () => {
    const failed = sync({ last_pull: { at: '2026-10-27T11:00:00Z', trigger: 'manual', status: 'failed', error: 'Shopify said no.' } });
    const skipped = sync({
      last_pull: { at: '2026-10-27T11:00:00Z', trigger: 'schedule', status: 'skipped', reason: 'An import was running.' }
    });
    expect(lastPullLine(failed, NOW)).toBe('Last pull: about 1 hour ago · Failed');
    expect(lastPullDetail(failed)).toBe('Shopify said no.');
    expect(lastPullDetail(skipped)).toBe('An import was running.');
    expect(lastPullDetail(sync({ last_pull: { at: '2026-10-27T11:00:00Z', trigger: 'manual', status: 'failed' } }))).toBe(
      'The pull failed.'
    );
    expect(lastPullDetail(sync({ last_pull: { at: '2026-10-27T11:00:00Z', trigger: 'schedule', status: 'succeeded' } }))).toBe('');
  });
});

describe('pullNowBlocker', () => {
  it('allows a pull on a connected, kept-in-sync connection with nothing running', () => {
    expect(pullNowBlocker(connection())).toBeNull();
    expect(pullNowBlocker(connection({ status: 'needs_attention' }))).toBeNull();
  });

  it('is off while a pull is requested, a disconnect is pulling, or an import is in flight', () => {
    expect(pullNowBlocker(connection({}, { pull_requested_at: '2026-10-27T11:59:00Z' }))).toBe('A pull is running.');
    expect(pullNowBlocker(connection({}, { disconnect: { state: 'pulling' } }))).toMatch(/final pull/);
    const run = { kind: 'initial', status: 'extracting' } as PosConnection['latest_run'];
    expect(pullNowBlocker(connection({ latest_run: run }))).toMatch(/import is running/);
  });

  it('is off for a one-time or unconnected connection', () => {
    expect(pullNowBlocker(connection({ mode: 'one_time' }))).toMatch(/keep in sync/);
    expect(pullNowBlocker(connection({ status: 'needs_reauth' }))).toMatch(/not connected/);
    expect(pullNowBlocker(connection({ status: 'disconnected' }))).toMatch(/not connected/);
  });

  it('allows a pull while only a webhook run is in flight', () => {
    // The backend's pull-now never refuses for a running run, and a busy
    // Lightspeed store has a webhook run in flight about every second.
    const run = { kind: 'webhook', status: 'validating' } as PosConnection['latest_run'];
    expect(pullNowBlocker(connection({ latest_run: run }))).toBeNull();
  });

  it('allows a pull once a run has finished', () => {
    const run = { status: 'completed' } as PosConnection['latest_run'];
    expect(pullNowBlocker(connection({ latest_run: run }))).toBeNull();
  });
});

describe('shouldPollSync', () => {
  it('polls while a pull is requested or the final pull runs, and not otherwise', () => {
    expect(shouldPollSync(connection({}, { pull_requested_at: '2026-10-27T11:59:00Z' }))).toBe(true);
    expect(shouldPollSync(connection({}, { disconnect: { state: 'pulling' } }))).toBe(true);
    expect(shouldPollSync(connection({}, { disconnect: { state: 'final_pull_failed' } }))).toBe(false);
    expect(shouldPollSync(connection())).toBe(false);
    expect(shouldPollSync(connection({ sync: undefined }))).toBe(false);
    expect(shouldPollSync(undefined)).toBe(false);
  });
});

describe('disconnectView and finalPullError', () => {
  it('maps the disconnect progress to the state the screen shows', () => {
    expect(disconnectView(connection())).toBe('idle');
    expect(disconnectView(connection({}, { disconnect: { state: 'pulling' } }))).toBe('pulling');
    expect(disconnectView(connection({}, { disconnect: { state: 'final_pull_failed' } }))).toBe('failed');
    expect(disconnectView(connection({}, { disconnect: { state: 'disconnected' } }))).toBe('done');
    expect(disconnectView(connection({ status: 'disconnected' }))).toBe('done');
  });

  it('names why the final pull failed, falling back to a plain sentence', () => {
    expect(finalPullError(connection({}, { disconnect: { state: 'final_pull_failed', error: 'Shopify timed out.' } }))).toBe(
      'Shopify timed out.'
    );
    expect(
      finalPullError(
        connection({}, { disconnect: { state: 'final_pull_failed', final_pull: { status: 'failed', error: 'Token expired.' } } })
      )
    ).toBe('Token expired.');
    expect(finalPullError(connection({}, { disconnect: { state: 'final_pull_failed' } }))).toBe('The final pull did not finish.');
    // The backend's own 503 fragment is lower case with no stop.
    expect(
      finalPullError(connection({}, { disconnect: { state: 'final_pull_failed', error: 'the final pull could not be queued' } }))
    ).toBe('The final pull could not be queued.');
  });
});

describe('defaultConnectMode', () => {
  it('starts every provider that can keep in sync on keep in sync, and CSV on one-time', () => {
    expect(defaultConnectMode('shopify')).toBe('ongoing');
    expect(defaultConnectMode('square')).toBe('ongoing');
    expect(defaultConnectMode('lightspeed')).toBe('ongoing');
    expect(defaultConnectMode('csv')).toBe('one_time');
    expect(defaultConnectMode(undefined)).toBe('one_time');
  });

  it('follows the providers endpoint once it is loaded', () => {
    expect(defaultConnectMode('clover')).toBe('one_time');
    expect(defaultConnectMode('clover', true)).toBe('ongoing');
    expect(defaultConnectMode('square', false)).toBe('one_time');
    // A spreadsheet is a snapshot whatever the server says.
    expect(defaultConnectMode('csv', true)).toBe('one_time');
  });
});

describe('wizardStartMode', () => {
  it('keeps a resumed connection on the mode it was saved with', () => {
    expect(wizardStartMode('square', { mode: 'one_time' })).toBe('one_time');
    expect(wizardStartMode('lightspeed', { mode: 'one_time' }, true)).toBe('one_time');
    expect(wizardStartMode('csv', { mode: 'one_time' })).toBe('one_time');
  });

  it('starts a new connection on the default', () => {
    expect(wizardStartMode('square', null)).toBe('ongoing');
    expect(wizardStartMode('csv', undefined)).toBe('one_time');
  });
});

describe('oneTimeHint', () => {
  const conn = (over: Partial<PosConnection>) => connection({ provider: 'square', mode: 'one_time', status: 'active', ...over });

  it('tells a one-time connection that could keep in sync that it is not updating', () => {
    expect(oneTimeHint(conn({}))).toBe(ONE_TIME_HINT);
    expect(ONE_TIME_HINT).toBe(
      'This connection imported once and is not updating. Turn on Keep in sync to pull new sales and stock every night.'
    );
    expect(ONE_TIME_HINT).not.toContain('\u2014');
  });

  it('says nothing for an ongoing connection, CSV, a provider that cannot keep in sync, or with no switch on screen', () => {
    expect(oneTimeHint(conn({ mode: 'ongoing' }))).toBeNull();
    expect(oneTimeHint(conn({ provider: 'csv' }))).toBeNull();
    expect(oneTimeHint(conn({}), false)).toBeNull();
    expect(oneTimeHint(conn({ status: 'needs_reauth' }))).toBeNull();
    expect(oneTimeHint(conn({ status: 'disconnected' }))).toBeNull();
  });
});

describe('merchantImports', () => {
  it('keeps only the imports a merchant started, in the order the API returned them', () => {
    const runs = [
      { id: 'w3', kind: 'webhook' },
      { id: 'i2', kind: 'initial' },
      { id: 'p1', kind: 'incremental' },
      { id: 'w2', kind: 'webhook' },
      { id: 'i1', kind: 'initial' }
    ] as MigrationRunSummary[];
    expect(merchantImports(runs).map((run) => run.id)).toEqual(['i2', 'i1']);
    expect(merchantImports(undefined)).toEqual([]);
  });
});

describe('reconnect to grant staff access', () => {
  const square = (over: Partial<PosConnection> = {}) => connection({ provider: 'square', provider_label: 'Square', ...over });
  const missing = { granted: false, needs_reconnect: true, reason: 'Staff were not imported', since: '2026-11-30T10:00:00Z' };
  const granted = { granted: true, needs_reconnect: false, reason: '', since: '2026-11-30T10:00:00Z' };

  it('asks when the connection works but was never granted staff access', () => {
    const prompt = staffAccessPrompt(square({ staff_access: missing }));

    expect(prompt?.action).toBe('Reconnect Square to grant staff access');
    expect(prompt?.body).toContain('Customers, items and sales keep syncing');
  });

  it('asks on a drifted connection too: drift is not a reason to hide it', () => {
    expect(staffAccessPrompt(square({ status: 'needs_attention', staff_access: missing }))).not.toBeNull();
  });

  it('says nothing once access is granted, or before the server has checked', () => {
    expect(staffAccessPrompt(square({ staff_access: granted }))).toBeNull();
    expect(staffAccessPrompt(square({ staff_access: { granted: null, needs_reconnect: false, reason: '', since: null } }))).toBeNull();
  });

  it('says nothing for a provider or a server without the field', () => {
    expect(staffAccessPrompt(connection({ staff_access: null }))).toBeNull();
    expect(staffAccessPrompt(connection())).toBeNull();
  });

  it('leaves a connection that needs re-authorizing to its own prompt', () => {
    expect(staffAccessPrompt(square({ status: 'needs_reauth', staff_access: missing }))).toBeNull();
    expect(staffAccessPrompt(square({ status: 'disconnected', staff_access: missing }))).toBeNull();
  });

  it('tells the merchant to pull once access is granted, and promises no invitations', () => {
    const outcome = staffReconnectOutcome(square({ staff_access: granted }));

    expect(outcome.severity).toBe('success');
    expect(outcome.text).toContain('Pull now');
    expect(outcome.text).toContain('Nobody is invited');
  });

  it('says so when the merchant came back without approving it', () => {
    expect(staffReconnectOutcome(square({ staff_access: missing })).severity).toBe('warning');
  });

  it('counts imported staff in the pull summary', () => {
    expect(committedSummary({ employee: 1 })).toBe('1 staff member');
    expect(committedSummary({ order: 2, employee: 14 })).toBe('2 orders, 14 staff members');
  });
});
