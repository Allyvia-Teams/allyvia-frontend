import { jwtDecode } from 'jwt-decode';
import { KIOSK_SESSION_STORAGE_KEY } from 'store/kioskSlice';

// Superuser impersonation, client side.
//
// POST /auth/impersonate/ returns tokens for the target user that carry two
// extra claims: "imp" (the superuser's id) and "imp_email" (the superuser's
// email). The app runs on whatever tokens are in localStorage, so starting is
// a swap: the superuser's own session is parked under ADMIN_SESSION_KEY and
// the target's tokens take its place. Stopping, or the session's one-hour hard
// end, swaps them back.
//
// Every swap is followed by a full page load (see `reloadTo`). Redux, SWR and
// react-query all hold the previous identity's company data; a reload is the
// only way to be sure none of it is shown, or written back, as the other user.
//
// Nothing here verifies a token. The claims only choose what to show; the
// backend decides what each token may do.

export const ADMIN_SESSION_KEY = 'adminSession';
/** sessionStorage flag: the next page load says the impersonation ended. */
export const IMPERSONATION_ENDED_KEY = 'impersonationEnded';

const ACCESS_KEY = 'access';
const REFRESH_KEY = 'refresh';
// Role and company keys the axios layer turns into X-Role-ID / company scope.
// The superuser's must not travel with the target's token, so they are parked
// alongside the tokens and put back on the way out.
const ROLE_KEYS = ['role_id', 'currentRoleId'] as const;
const COMPANY_KEY = 'company_id';

/**
 * Fired on window after this tab starts, restores or flags the end of an
 * impersonation. The browser's own "storage" event only reaches other tabs.
 */
export const IMPERSONATION_CHANGE_EVENT = 'allyvia:impersonation-change';

function announceChange(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(IMPERSONATION_CHANGE_EVENT));
  } catch {
    // No DOM (tests, SSR): nothing is listening.
  }
}

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface AdminSession {
  access: string;
  refresh: string;
  roleId: string | null;
  currentRoleId: string | null;
  companyId: string | null;
  /** Where the superuser was when they started; Exit returns here. */
  returnTo: string;
  /** The impersonated user's email. Tokens carry only their id. */
  targetEmail: string;
}

export interface ImpersonationClaims {
  /** The superuser's user id. */
  imp: string;
  /** The superuser's email. */
  imp_email?: string;
  exp?: number;
}

export function browserStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function browserSessionStorage(): KeyValueStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The impersonation claims of a token, or null for any other token or none. Not verified. */
export function readImpersonationClaims(token: string | null | undefined): ImpersonationClaims | null {
  if (!token) return null;
  try {
    const payload = jwtDecode<Partial<ImpersonationClaims>>(token);
    if (!payload || typeof payload.imp !== 'string' || !payload.imp) return null;
    return {
      imp: payload.imp,
      imp_email: typeof payload.imp_email === 'string' ? payload.imp_email : undefined,
      exp: typeof payload.exp === 'number' ? payload.exp : undefined
    };
  } catch {
    return null;
  }
}

export function readAdminSession(storage: KeyValueStorage | null = browserStorage()): AdminSession | null {
  const raw = storage?.getItem(ADMIN_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AdminSession>;
    if (typeof parsed.access !== 'string' || typeof parsed.refresh !== 'string' || !parsed.access || !parsed.refresh) return null;
    return {
      access: parsed.access,
      refresh: parsed.refresh,
      roleId: parsed.roleId ?? null,
      currentRoleId: parsed.currentRoleId ?? null,
      companyId: parsed.companyId ?? null,
      returnTo: typeof parsed.returnTo === 'string' && parsed.returnTo.startsWith('/') ? parsed.returnTo : '/settings',
      targetEmail: typeof parsed.targetEmail === 'string' ? parsed.targetEmail : ''
    };
  } catch {
    return null;
  }
}

export interface ImpersonationState {
  claims: ImpersonationClaims;
  targetEmail: string;
}

/** What the banner shows: set only while the active access token carries "imp". */
export function readActiveImpersonation(storage: KeyValueStorage | null = browserStorage()): ImpersonationState | null {
  const claims = readImpersonationClaims(storage?.getItem(ACCESS_KEY));
  if (!claims) return null;
  return { claims, targetEmail: readAdminSession(storage)?.targetEmail ?? '' };
}

/**
 * When the impersonation session hard-ends, in epoch ms: the impersonation
 * refresh token's exp. The backend never moves it on rotation.
 */
export function impersonationEndsAt(storage: KeyValueStorage | null = browserStorage()): number | null {
  const claims = readImpersonationClaims(storage?.getItem(REFRESH_KEY));
  return claims?.exp ? claims.exp * 1000 : null;
}

export class ImpersonationStartError extends Error {}

/**
 * Park the superuser's session and make the target's tokens the active ones.
 * Refuses to nest: a second start would park the first impersonation's
 * tokens as if they were the superuser's own.
 */
export function beginImpersonationSession(
  tokens: { access: string; refresh: string; targetEmail: string; returnTo: string },
  storage: KeyValueStorage | null = browserStorage()
): void {
  if (!storage) throw new ImpersonationStartError('Browser storage is unavailable.');
  if (readAdminSession(storage)) throw new ImpersonationStartError('Already impersonating. Exit first.');
  if (!readImpersonationClaims(tokens.access)) throw new ImpersonationStartError('The server did not return an impersonation token.');

  const access = storage.getItem(ACCESS_KEY);
  const refresh = storage.getItem(REFRESH_KEY);
  if (!access || !refresh) throw new ImpersonationStartError('Your own session is missing. Sign in again first.');

  const parked: AdminSession = {
    access,
    refresh,
    roleId: storage.getItem(ROLE_KEYS[0]),
    currentRoleId: storage.getItem(ROLE_KEYS[1]),
    companyId: storage.getItem(COMPANY_KEY),
    returnTo: tokens.returnTo.startsWith('/') ? tokens.returnTo : '/settings',
    targetEmail: tokens.targetEmail
  };
  storage.setItem(ADMIN_SESSION_KEY, JSON.stringify(parked));

  storage.setItem(ACCESS_KEY, tokens.access);
  storage.setItem(REFRESH_KEY, tokens.refresh);
  ROLE_KEYS.forEach((k) => storage.removeItem(k));
  storage.removeItem(COMPANY_KEY);
  // The backend forbids password changes while impersonating; the flag would
  // trap the session on /change-password.
  storage.removeItem('mustChangePassword');
  // A kiosk token sends every request as the kiosk employee instead.
  storage.removeItem(KIOSK_SESSION_STORAGE_KEY);
  announceChange();
}

/**
 * Put the parked superuser session back as the active one and drop the
 * impersonation tokens. Returns the session it restored, or null if none was
 * parked (nothing is touched then).
 */
export function restoreAdminSession(storage: KeyValueStorage | null = browserStorage()): AdminSession | null {
  const admin = readAdminSession(storage);
  if (!admin || !storage) {
    // A corrupt slot must not outlive the impersonation it belonged to.
    storage?.removeItem(ADMIN_SESSION_KEY);
    return null;
  }
  storage.setItem(ACCESS_KEY, admin.access);
  storage.setItem(REFRESH_KEY, admin.refresh);
  const restore = (key: string, value: string | null) => (value ? storage.setItem(key, value) : storage.removeItem(key));
  restore(ROLE_KEYS[0], admin.roleId);
  restore(ROLE_KEYS[1], admin.currentRoleId);
  restore(COMPANY_KEY, admin.companyId);
  storage.removeItem('mustChangePassword');
  storage.removeItem(ADMIN_SESSION_KEY);
  announceChange();
  return admin;
}

export function clearAdminSession(storage: KeyValueStorage | null = browserStorage()): void {
  storage?.removeItem(ADMIN_SESSION_KEY);
}

export function flagImpersonationEnded(session: KeyValueStorage | null = browserSessionStorage()): void {
  session?.setItem(IMPERSONATION_ENDED_KEY, '1');
  announceChange();
}

/** Whether this page load follows an impersonation that ended on its own. */
export function hasImpersonationEndedFlag(session: KeyValueStorage | null = browserSessionStorage()): boolean {
  return Boolean(session?.getItem(IMPERSONATION_ENDED_KEY));
}

export function clearImpersonationEndedFlag(session: KeyValueStorage | null = browserSessionStorage()): void {
  session?.removeItem(IMPERSONATION_ENDED_KEY);
}

/** Full page load at `path`: drops every in-memory cache of the previous identity. */
export function reloadTo(path: string): void {
  window.location.assign(path);
}

/**
 * The impersonation session is over without an Exit click (its hour ran out,
 * or its refresh token stopped working): restore the superuser and say so
 * quietly. No stop call: the token that call needs is the one that died.
 *
 * Returns false when no superuser session was parked, so the caller falls
 * back to its ordinary sign-out.
 */
export function endExpiredImpersonation(
  navigate: (path: string) => void = reloadTo,
  storage: KeyValueStorage | null = browserStorage(),
  session: KeyValueStorage | null = browserSessionStorage()
): boolean {
  const admin = restoreAdminSession(storage);
  if (!admin) return false;
  flagImpersonationEnded(session);
  navigate(admin.returnTo);
  return true;
}

/**
 * For page load: if an impersonation was parked and its hard end has passed,
 * restore the superuser before anything tries the dead tokens. Returns true
 * when it restored.
 */
export function restoreIfImpersonationExpired(
  now: number = Date.now(),
  storage: KeyValueStorage | null = browserStorage(),
  session: KeyValueStorage | null = browserSessionStorage()
): boolean {
  if (!readAdminSession(storage)) return false;
  const endsAt = impersonationEndsAt(storage);
  // A parked session with no impersonation refresh token in place is broken
  // either way; hand the superuser their own session back.
  if (endsAt !== null && endsAt > now) return false;
  if (!restoreAdminSession(storage)) return false;
  flagImpersonationEnded(session);
  return true;
}
