import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { getAccessToken, getRefreshToken, clearTokens, setTokens, getRoleId } from './authStorage';
import { store } from 'store';
import { logoutAsync } from 'store/slices/auth';
import { fetchQBConnectionStatus } from 'store/slices/integrations';
import { clearKioskSession } from 'store/kioskSlice';
import { isKioskSessionActive } from 'store/selectors/effectiveRole';
import { isKioskSessionExpiredError, kioskRoleIdHeader, scopeLocationForRole } from './kioskRequest';
import { endExpiredImpersonation } from 'features/impersonation/session';

// ALL-52: the mock API is a 22KB development fixture. It was statically
// imported here, and the ticket expects it to be lazy-loaded behind the env
// flag.
//
// Measured first: it was ALREADY absent from the production bundle. Vite
// inlined `isMockApiEnabled()`, folded it to false and tree-shook the module,
// so this is not a bundle-size fix -- verified by building both versions and
// grepping the output.
//
// What it does fix is that the exclusion depended on the minifier choosing to
// inline a function call across a module boundary. Vite replaces
// `import.meta.env.VITE_USE_MOCK_API` with a literal at build time, so this
// constant folds to `false` and the branch below is unambiguously dead code
// with no cross-module inlining required. Keep it a module-level const:
// reading import.meta.env inside the interceptor would defeat the folding.
const MOCK_API_ENABLED = import.meta.env.VITE_USE_MOCK_API === 'true';

const axiosServices = axios.create({
  baseURL: import.meta.env.VITE_APP_API_URL || 'http://localhost:8000/api/v1/',
  // ALL-83. Without this a request has no deadline at all: a stalled checkout
  // never rejects, the spinner never stops, and the clerk's only exit is
  // Escape — after which they have no idea whether the sale was rung. Twenty
  // seconds is longer than any endpoint we serve and short enough that the
  // clerk finds out while the customer is still at the till. Retrying is safe
  // because the writes that matter now carry an Idempotency-Key.
  timeout: 20000
});

// Always send cookies (for HttpOnly refresh token)
axiosServices.defaults.withCredentials = true;

let isRefreshing = false;
let failedQueue: {
  resolve: (value?: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];
let retryCount = 0;
const MAX_RETRY_ATTEMPTS = 2;

function goToKioskLogin() {
  try {
    if (window.location.pathname === '/kiosk/login') return;
  } catch {
    return;
  }
  // Imported lazily: the router imports every view, which import this module.
  import('routes').then(({ default: router }) => router.navigate('/kiosk/login', { replace: true })).catch(() => {});
}

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((p) => {
    if (error) {
      p.reject(error);
    } else {
      p.resolve(token);
    }
  });
  failedQueue = [];
};

axiosServices.interceptors.request.use(
  async (config) => {
    const accessToken = getAccessToken();
    if (accessToken && config.headers) {
      config.headers['Authorization'] = `Bearer ${accessToken}`;
    }

    const state = store.getState();
    const currentRole = state.auth?.currentRole;
    // While a kiosk session is active the request acts as the kiosk employee's
    // own role, never the owner's (the backend enforces the same, K2).
    const kioskRoleId = kioskRoleIdHeader(state);
    if (kioskRoleId && config.headers) {
      config.headers['X-Role-ID'] = kioskRoleId;
    } else if (currentRole?.id && config.headers) {
      config.headers['X-Role-ID'] = currentRole.id;
    } else {
      const roleId = getRoleId();
      if (roleId && config.headers) {
        config.headers['X-Role-ID'] = roleId;
      }
    }

    // Attach kiosk token for kiosk-originated actions so backend can resolve employee without user auth context
    try {
      const kioskToken = (state as any)?.kiosk?.token as string | null;
      if (kioskToken && config.headers) {
        // Custom header understood by our backend
        config.headers['X-Kiosk-Token'] = kioskToken;
      }
      // The kiosk role's store grant applies to X-Location-Id (K2): a store the
      // owner picked that this employee is not granted would 404, so scope it.
      const location = config.headers?.['X-Location-Id'];
      if (location && isKioskSessionActive(state) && config.headers) {
        const scoped = scopeLocationForRole(String(location), state.kiosk.role);
        if (scoped) config.headers['X-Location-Id'] = scoped;
      }
    } catch {}

    // Handle mock API if enabled (excluding employee endpoints)
    if (MOCK_API_ENABLED) {
      const url = config.url || '';
      // Only use mock API for non-employee endpoints
      if (!url.includes('/employee/')) {
        const { mockApiHandler } = await import('./mockApi');
        const mockResponse = await mockApiHandler.handleRequest(config);
        if (mockResponse) {
          // Simple adapter to return mock response
          config.adapter = async () => mockResponse;
        }
      }
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

axiosServices.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: any) => {
    const originalRequest = error.config as AxiosRequestConfig & { _retry?: boolean; _retryQB?: boolean };

    // The kiosk session ended (locked elsewhere, expired, grants revoked). The
    // owner's session underneath is fine: lock the kiosk, never refresh or log out.
    if (isKioskSessionExpiredError(error)) {
      store.dispatch(clearKioskSession());
      goToKioskLogin();
      return Promise.reject(error);
    }

    // Handle QuickBooks API 401 or 400 token errors
    const isQBEndpoint = originalRequest.url?.includes('/qb/') || originalRequest.url?.includes('/company/');
    const isTokenError =
      error.response?.data?.detail?.toLowerCase()?.includes('token') ||
      error.response?.data?.detail?.toLowerCase()?.includes('authentication') ||
      error.response?.data?.message?.toLowerCase()?.includes('token');

    if ((error.response?.status === 401 || (error.response?.status === 400 && isTokenError)) && isQBEndpoint && !originalRequest._retryQB) {
      originalRequest._retryQB = true;

      try {
        const state = store.getState();
        const companyId = state.integrations?.quickbooks?.connection?.companyId;

        if (companyId) {
          await axios.post(
            `${import.meta.env.VITE_APP_API_URL}/quickbooks/refresh/`,
            {
              company_id: companyId
            },
            {
              headers: {
                Authorization: `Bearer ${getAccessToken()}`,
                'X-Role-ID': getRoleId() || ''
              }
            }
          );

          // Re-fetch connection status to update Redux state with new token validity
          await store.dispatch(fetchQBConnectionStatus(companyId) as any);

          return axiosServices(originalRequest);
        }
      } catch {
        const state = store.getState();
        if (state.integrations?.quickbooks) {
          state.integrations.quickbooks.connection.status = 'expired';
        }
        return Promise.reject(error);
      }
    }

    // Handle regular auth 401 errors
    // Skip redirect for auth-related pages that handle their own flows
    const authPages = ['/login', '/register', '/verify-email', '/verify-email-pending', '/forgot-password', '/reset-password'];
    const isOnAuthPage = authPages.some((page) => window.location.href.includes(page));

    if (error.response?.status === 401 && !originalRequest._retry && !isOnAuthPage) {
      if (retryCount >= MAX_RETRY_ATTEMPTS) {
        retryCount = 0;
        // An impersonation that stops refreshing hands the superuser their own
        // session back rather than signing them out.
        if (endExpiredImpersonation()) return Promise.reject(error);
        clearTokens();
        // Dispatch logout and let AuthGuard handle redirect via React Router
        store.dispatch(logoutAsync());
        return Promise.reject(error);
      }

      originalRequest._retry = true;

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({
            resolve: (token) => {
              if (originalRequest.headers && token) {
                originalRequest.headers['Authorization'] = `Bearer ${token}`;
              }
              resolve(axiosServices(originalRequest));
            },
            reject
          });
        });
      }

      isRefreshing = true;
      retryCount++;

      try {
        const refreshToken = getRefreshToken();
        let access: string | null = null;
        let refresh: string | null = null;

        if (!refreshToken) {
          throw new Error('No refresh token available');
        }

        const { data } = await axios.post(`${import.meta.env.VITE_APP_API_URL}/auth/refresh/`, { refresh: refreshToken });
        access = data.access;
        refresh = data.refresh;

        if (!access) {
          throw new Error('No access token from refresh');
        }

        setTokens(access, refresh || '');
        axiosServices.defaults.headers.common['Authorization'] = `Bearer ${access}`;
        processQueue(null, access);
        retryCount = 0;

        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${access}`;
        }

        return axiosServices(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        // The impersonation session hit its one-hour end (or was revoked):
        // back to the superuser's own session, not to the sign-in page.
        if (endExpiredImpersonation()) return Promise.reject(refreshError);
        clearTokens();
        // Dispatch logout and let AuthGuard handle redirect via React Router
        store.dispatch(logoutAsync());
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }
    return Promise.reject(error);
  }
);

export default axiosServices;

export async function fetcher(args: string | [string, AxiosRequestConfig]) {
  const [url, config] = Array.isArray(args) ? args : [args];

  const res = await axiosServices.get(url, { ...config });

  return res.data;
}
