import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// utils/axios cannot load under node (see posIntegrations.oauth.test.ts).
const post = vi.fn();
vi.mock('utils/axios', () => ({ default: { post: (...args: unknown[]) => post(...args) } }));

import { completeOAuth } from 'api/posIntegrations.api';
import { authorizeFor } from './authorize';
import { OAUTH_REDIRECT_PATH, oauthRedirectPath, oauthRedirectUri, SQUARE_OAUTH_REDIRECT_PATH } from './oauthRedirect';

const ORIGIN = 'https://app.allyvia.co';

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { authorize_url: 'https://connect.squareup.com/oauth2/authorize?x=1' } });
});

describe('oauthRedirectPath', () => {
  it('sends Square to the one redirect URL its dashboard has registered', () => {
    expect(oauthRedirectPath('square')).toBe('/integrations/square/callback');
    expect(oauthRedirectUri('square', ORIGIN)).toBe('https://app.allyvia.co/integrations/square/callback');
  });

  it('keeps every other provider on the shared route', () => {
    for (const provider of ['shopify', 'lightspeed', 'clover', 'csv'] as const) {
      expect(oauthRedirectPath(provider)).toBe(OAUTH_REDIRECT_PATH);
    }
    expect(OAUTH_REDIRECT_PATH).toBe('/integrations/pos/callback');
    expect(oauthRedirectPath(undefined)).toBe(OAUTH_REDIRECT_PATH);
  });
});

describe('the Square redirect in authorize and exchange', () => {
  it('sends the Square path to authorize, which the backend seals into the signed state', async () => {
    await authorizeFor('conn-1', 'square', ORIGIN);
    expect(post).toHaveBeenCalledWith('/integrations/connections/conn-1/authorize/', {
      redirect_uri: 'https://app.allyvia.co/integrations/square/callback'
    });
  });

  it('sends the shared path for other providers', async () => {
    await authorizeFor('conn-2', 'lightspeed', ORIGIN);
    expect(post.mock.calls[0][1]).toEqual({ redirect_uri: 'https://app.allyvia.co/integrations/pos/callback' });
  });

  it('exchanges with the state only, so the backend uses the redirect_uri sealed at authorize', async () => {
    // OAuthCallbackView reads redirect_uri from the signed state, never the
    // request. Sending one here could only drift from the authorize value.
    await completeOAuth({ provider: 'square', code: 'CODE', state: 'STATE' });
    expect(post).toHaveBeenCalledWith('/integrations/oauth/callback/', { provider: 'square', code: 'CODE', state: 'STATE' });
  });

  it('routes the Square path to the shared callback page that runs the exchange', () => {
    const routes = readFileSync(resolve(__dirname, '../../routes/MainRoutes.tsx'), 'utf8');
    const line = routes.split('\n').find((l) => l.includes(`path: '${SQUARE_OAUTH_REDIRECT_PATH}'`));
    expect(line).toContain('<PosOAuthCallback provider="square" />');
    expect(routes).not.toContain("import('views/integrations/SquareCallback')");
    // The legacy page stays routed; its gate decides who may see it.
    expect(routes).toContain("{ path: '/integrations/square', element: <SquarePage /> }");
  });

  it('has the wizard ask for the provider-specific redirect', () => {
    const wizard = readFileSync(resolve(__dirname, 'ConnectWizard.tsx'), 'utf8');
    expect(wizard).toContain("useAuthorize(connectionId ?? '', provider)");
  });
});
