/**
 * What the AuthGuard renders while it knows (or does not know) whether the
 * current role may use the app.
 *
 * The guard re-checks the subscription on every navigation. It used to render
 * the full-screen Loader for the length of EVERY re-check, which unmounted the
 * whole shell (sidebar, header, page) and mounted it again when the answer came
 * back — so every tab change rendered the page twice and every on-mount fetch
 * fired twice (measured in U10: Dashboard 34 requests, each one doubled; the
 * sidebar <nav> removed and re-added on a single click).
 *
 * The rule now: the Loader shows only while access for the CURRENT role is
 * unknown (first load, after logout, after switching role). A re-check of a
 * role already known to be allowed runs in the background with the app still
 * mounted; if it comes back "not allowed" the guard still redirects to the
 * payment plan, so the gate itself is unchanged.
 *
 * The answer is remembered per role because the backend resolves the
 * subscription through the role's company: a role switch must never inherit
 * the previous company's "allowed".
 */

export interface RememberedAccess {
  /** The role the answer was given for. */
  roleKey: string;
  allowed: boolean;
}

/**
 * 'unreachable': access for this role is unknown and the check failed on
 * every retry (see FAILED CHECKS below). Never 'paymentplan' for a failure.
 */
export type GateView = 'children' | 'loader' | 'paymentplan' | 'unreachable';

/**
 * Routes that are part of the pre-dashboard onboarding flow and must NOT be
 * gated by the subscription check.
 */
export const SUBSCRIPTION_ROUTES: readonly string[] = ['/paymentplan', '/checkout/success', '/onboarding/branding'];

export function isSubscriptionRoutePath(pathname: string): boolean {
  return SUBSCRIPTION_ROUTES.includes(pathname);
}

/** The remembered answer if it belongs to this role, else unknown (null). */
export function accessForRole(remembered: RememberedAccess | null, roleKey: string): boolean | null {
  if (!remembered || remembered.roleKey !== roleKey) return null;
  return remembered.allowed;
}

export function subscriptionGateView(input: {
  isSubscriptionRoute: boolean;
  remembered: RememberedAccess | null;
  roleKey: string;
  /** The role whose check failed on every retry, if any. */
  unreachable?: string | null;
}): GateView {
  if (input.isSubscriptionRoute) return 'children';
  const allowed = accessForRole(input.remembered, input.roleKey);
  if (allowed === null) return input.unreachable === input.roleKey ? 'unreachable' : 'loader';
  return allowed ? 'children' : 'paymentplan';
}

// ==============================|| FAILED CHECKS ||============================== //
//
// Only an ANSWER decides. A 200 whose status is not active/trialing (and not
// cancelAtPeriodEnd) is a refusal and still sends the role to the plan page.
// A check that failed (timeout, network error, 5xx, 401, anything without a
// 200 body) says nothing about the subscription, so it never redirects to the
// plan page. The shared 20 s axios timeout made this matter: under load the
// old guard treated a timed-out check as "not subscribed" and threw paying
// accounts (and superusers impersonating them) onto the plan page.
//
// A failure for a role already known to be allowed keeps that answer: the app
// stays mounted. A failure while access is unknown retries with backoff behind
// the Loader, then shows the 'unreachable' notice. A 401 needs nothing here:
// the axios interceptor refreshes, logs out, or ends an expired impersonation,
// and the guard's effect is cancelled and re-run when the session changes.

/** What a single check told us. */
export type CheckOutcome = 'allowed' | 'denied' | 'failed';

/** The raw result of one call to the subscription status endpoint. */
export type CheckResult = { answered: true; data: unknown } | { answered: false; error?: unknown };

/** Waits before each retry while access is unknown; one entry per retry. */
export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

export function classifyCheck(result: CheckResult): CheckOutcome {
  if (!result.answered) return 'failed';
  const data = result.data;
  // A 200 without a JSON body (an HTML error page from a proxy, an empty
  // response) is not an answer about the subscription.
  if (!data || typeof data !== 'object') return 'failed';
  const sub = data as { status?: unknown; cancelAtPeriodEnd?: unknown };
  const status = String(sub.status || '').toLowerCase();
  const allowed = status === 'active' || status === 'trialing' || Boolean(sub.cancelAtPeriodEnd);
  return allowed ? 'allowed' : 'denied';
}

/** Everything the guard keeps between renders. */
export interface GateState {
  remembered: RememberedAccess | null;
  /** The role whose check could not be completed after every retry, if any. */
  unreachable: string | null;
}

export type CheckStep =
  /** Store `state`; navigate to the plan page only when `redirect`. */
  | { kind: 'settle'; state: GateState; redirect: boolean }
  /** Check again after `delayMs`, leaving the state as it is (Loader). */
  | { kind: 'retry'; delayMs: number };

/**
 * What the guard does with one check's outcome. `retriesDone` counts the
 * retries already made for this check (0 for the first attempt).
 */
export function afterCheck(state: GateState, roleKey: string, outcome: CheckOutcome, retriesDone: number): CheckStep {
  if (outcome === 'allowed') {
    return { kind: 'settle', state: { remembered: { roleKey, allowed: true }, unreachable: null }, redirect: false };
  }
  // A refusal always wins, even over a remembered "allowed".
  if (outcome === 'denied') {
    return { kind: 'settle', state: { remembered: { roleKey, allowed: false }, unreachable: null }, redirect: true };
  }
  // Failed: keep whatever this role already knows.
  if (accessForRole(state.remembered, roleKey) !== null) {
    return { kind: 'settle', state: { remembered: state.remembered, unreachable: null }, redirect: false };
  }
  if (retriesDone < RETRY_DELAYS_MS.length) {
    return { kind: 'retry', delayMs: RETRY_DELAYS_MS[retriesDone] };
  }
  return { kind: 'settle', state: { remembered: state.remembered, unreachable: roleKey }, redirect: false };
}
