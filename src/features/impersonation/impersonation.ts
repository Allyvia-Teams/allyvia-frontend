import axiosServices from 'utils/axios';
import {
  beginImpersonationSession,
  browserStorage,
  ImpersonationStartError,
  readAdminSession,
  reloadTo,
  restoreAdminSession,
  type KeyValueStorage
} from './session';

export type ImpersonationTarget = { email: string } | { user_id: string };

interface ImpersonateResponse {
  access: string;
  refresh: string;
  user_id: string;
  email: string;
  impersonating?: boolean;
}

function detailOf(error: unknown): string | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    if (typeof d.detail === 'string') return d.detail;
    const first = Object.values(d).find((v) => Array.isArray(v) && typeof v[0] === 'string') as string[] | undefined;
    if (first) return first[0];
  }
  return null;
}

/**
 * Start impersonating `target` (superusers only; the backend enforces it).
 * On success the superuser's session is parked and the page reloads at
 * /dashboard as the target. Throws with the server's reason otherwise.
 */
export async function startImpersonation(
  target: ImpersonationTarget,
  reason: string,
  options: { returnTo?: string; navigate?: (path: string) => void; storage?: KeyValueStorage | null } = {}
): Promise<void> {
  const trimmed = reason.trim();
  if (!trimmed) throw new ImpersonationStartError('A reason is required.');

  let data: ImpersonateResponse;
  try {
    ({ data } = await axiosServices.post<ImpersonateResponse>('/auth/impersonate/', { ...target, reason: trimmed }));
  } catch (error) {
    throw new ImpersonationStartError(detailOf(error) ?? 'Could not start impersonation.');
  }

  beginImpersonationSession(
    { access: data.access, refresh: data.refresh, targetEmail: data.email, returnTo: options.returnTo ?? '/settings' },
    options.storage
  );
  (options.navigate ?? reloadTo)('/dashboard');
}

/**
 * Exit: close the session server-side (audit row, revokes the impersonation
 * refresh token), then put the superuser's own session back and reload where
 * they started. The local restore happens even if the stop call fails: the
 * superuser must never be stuck inside someone else's account.
 */
export async function stopImpersonation(
  options: { navigate?: (path: string) => void; storage?: KeyValueStorage | null } = {}
): Promise<void> {
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const navigate = options.navigate ?? reloadTo;
  if (!readAdminSession(storage)) return;

  const refresh = storage?.getItem('refresh');
  try {
    await axiosServices.post('/auth/impersonate/stop/', refresh ? { refresh } : {});
  } catch {
    // Best effort: the session ends within the hour regardless.
  }

  // Null when the stop call's own 401 already ended the session (axios.ts).
  const admin = restoreAdminSession(storage);
  if (admin) navigate(admin.returnTo);
}
