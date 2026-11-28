// The authorize call with the provider's own redirect URI. Split out of the
// hooks module (which pulls in the store) so the wiring tests with axios mocked.

import { authorizeConnection } from 'api/posIntegrations.api';
import type { Provider } from 'api/posIntegrations.api';

import { oauthRedirectUri } from './oauthRedirect';

/** Ask the backend for the consent URL, sending the callback route this provider has registered. */
export const authorizeFor = (connectionId: string, provider: Provider | undefined, origin: string = window.location.origin) =>
  authorizeConnection(connectionId, oauthRedirectUri(provider, origin));
