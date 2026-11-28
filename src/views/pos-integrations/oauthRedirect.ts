// Where each POS provider sends the merchant back after they approve access.
//
// Most providers come back to the shared route. Square cannot: it allows one
// production redirect URL per app, and the registered one is the path the
// legacy Square integration used, /integrations/square/callback. That route
// now renders the shared callback page, so Square lands in the same place as
// everyone else without a change in Square's dashboard.
//
// The backend seals the redirect_uri sent to authorize inside the signed
// state and uses that same value for the token exchange, so whatever this
// module returns at authorize is what the exchange sends. Pure, no axios, so it
// tests without a DOM.

import type { Provider } from 'api/posIntegrations.api';

/** The shared callback route, for every provider without its own. */
export const OAUTH_REDIRECT_PATH = '/integrations/pos/callback';

/** The callback route Square's dashboard has registered. */
export const SQUARE_OAUTH_REDIRECT_PATH = '/integrations/square/callback';

/** Providers whose registered redirect URL is not the shared route. */
export const PROVIDER_REDIRECT_PATHS: Partial<Record<Provider, string>> = {
  square: SQUARE_OAUTH_REDIRECT_PATH
};

export const oauthRedirectPath = (provider: Provider | undefined): string =>
  (provider && PROVIDER_REDIRECT_PATHS[provider]) || OAUTH_REDIRECT_PATH;

export const oauthRedirectUri = (provider: Provider | undefined, origin: string = window.location.origin): string =>
  `${origin}${oauthRedirectPath(provider)}`;
