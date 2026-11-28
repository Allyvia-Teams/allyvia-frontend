import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { PosConnection } from 'api/posIntegrations.api';
import { hasLegacySquare, LEGACY_SQUARE_ROUTE, legacySquareGate, SQUARE_CONNECT_ROUTE, squareEntry } from './squareEntry';

const square = (status: PosConnection['status'], id = 'sq-1') => ({ id, provider: 'square', status, latest_run: null }) as PosConnection;

describe('squareEntry', () => {
  it('connects through the POS wizard when nothing is connected', () => {
    expect(squareEntry([], null)).toEqual({ source: 'none', status: 'available', route: SQUARE_CONNECT_ROUTE, legacyAlsoConnected: false });
    expect(squareEntry(undefined, { connected: false })).toMatchObject({ source: 'none', route: '/integrations/pos/connect/square' });
  });

  it('manages a POS Square connection on its connection page, needing attention when it is not active', () => {
    expect(squareEntry([square('active')], null)).toMatchObject({
      source: 'pos',
      status: 'connected',
      route: '/integrations/pos/connections/sq-1'
    });
    expect(squareEntry([square('needs_reauth')], null).status).toBe('needs_attention');
    expect(squareEntry([square('needs_attention')], null).status).toBe('needs_attention');
  });

  it('ignores a disconnected POS connection and resumes one still finishing sign-in in the wizard', () => {
    expect(squareEntry([square('disconnected')], null).source).toBe('none');
    expect(squareEntry([square('connecting')], null)).toMatchObject({ source: 'none', route: SQUARE_CONNECT_ROUTE });
  });

  it('keeps the legacy page for a legacy connection, needing attention when its token is no longer valid', () => {
    expect(squareEntry([], { connected: true, token_valid: true })).toMatchObject({
      source: 'legacy',
      status: 'connected',
      route: LEGACY_SQUARE_ROUTE
    });
    expect(squareEntry([], { connected: true, token_valid: false }).status).toBe('needs_attention');
  });

  it('prefers the POS connection when a company has both, and says the legacy one is still on', () => {
    const entry = squareEntry([square('active')], { connected: true, token_valid: true });
    expect(entry.source).toBe('pos');
    expect(entry.legacyAlsoConnected).toBe(true);
  });

  it('ignores other providers', () => {
    const lightspeed = { id: 'ls', provider: 'lightspeed', status: 'active', latest_run: null } as PosConnection;
    expect(squareEntry([lightspeed], null).source).toBe('none');
  });
});

describe('the legacy Square page gate', () => {
  it('detects a legacy connection from /square/status/ connected', () => {
    expect(hasLegacySquare({ connected: true })).toBe(true);
    expect(hasLegacySquare({ connected: false })).toBe(false);
    expect(hasLegacySquare(null)).toBe(false);
  });

  it('shows the page only to a company with a legacy connection', () => {
    expect(legacySquareGate({ loading: false, error: false, status: { connected: true, token_valid: true } })).toBe('show');
    // An expired legacy token is still a legacy connection: it must be able to disconnect.
    expect(legacySquareGate({ loading: false, error: false, status: { connected: true, token_valid: false } })).toBe('show');
  });

  it('sends everyone else to the POS wizard', () => {
    expect(legacySquareGate({ loading: false, error: false, status: { connected: false } })).toBe('redirect');
  });

  it('waits while loading and never redirects on a failed read', () => {
    expect(legacySquareGate({ loading: true, error: false, status: undefined })).toBe('loading');
    expect(legacySquareGate({ loading: false, error: true, status: undefined })).toBe('error');
  });
});

describe('the legacy Square page', () => {
  const source = readFileSync(resolve(__dirname, 'Square.tsx'), 'utf8');

  it('cannot start a legacy connection', () => {
    // initiateSquareConnection is the legacy OAuth kickoff (GET /square/redirect/).
    expect(source).not.toContain('initiateSquareConnection');
    expect(source).not.toContain('getAuthUrl');
    expect(source).not.toMatch(/Connect to Square|Reconnect/);
  });

  it('is wrapped in the gate', () => {
    expect(source).toMatch(/export default function SquareLegacyGate/);
    expect(source).toContain('<Navigate to={SQUARE_CONNECT_ROUTE} replace />');
  });
});
