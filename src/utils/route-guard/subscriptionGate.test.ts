import { describe, expect, it } from 'vitest';
import {
  RETRY_DELAYS_MS,
  accessForRole,
  afterCheck,
  classifyCheck,
  isSubscriptionRoutePath,
  subscriptionGateView,
  type CheckOutcome,
  type CheckResult,
  type GateState
} from './subscriptionGate';

const allowedFor = (roleKey: string) => ({ roleKey, allowed: true });

describe('subscriptionGateView', () => {
  it('shows the Loader while nothing is known yet (first load)', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: null, roleKey: 'r1' })).toBe('loader');
  });

  // The U10 defect: a re-check after navigation must NOT tear the app down.
  // The guard no longer even tells the seam that a check is running, so a
  // known-allowed role renders its children whatever the check is doing.
  it('keeps the app mounted while a known-allowed role is re-checked', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: allowedFor('r1'), roleKey: 'r1' })).toBe('children');
  });

  it('redirects to the payment plan once the role is known not to be allowed', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: { roleKey: 'r1', allowed: false }, roleKey: 'r1' })).toBe(
      'paymentplan'
    );
  });

  it('never carries an "allowed" over to a different role (another company)', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: allowedFor('r1'), roleKey: 'r2' })).toBe('loader');
  });

  it('does not carry a refusal over to a different role either', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: { roleKey: 'r1', allowed: false }, roleKey: 'r2' })).toBe(
      'loader'
    );
  });

  it('never gates the subscription routes themselves', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: true, remembered: null, roleKey: 'r1' })).toBe('children');
    expect(subscriptionGateView({ isSubscriptionRoute: true, remembered: { roleKey: 'r1', allowed: false }, roleKey: 'r1' })).toBe(
      'children'
    );
  });
});

describe('accessForRole', () => {
  it('is unknown with no answer, the answer for the same role, unknown for another', () => {
    expect(accessForRole(null, 'r1')).toBeNull();
    expect(accessForRole(allowedFor('r1'), 'r1')).toBe(true);
    expect(accessForRole(allowedFor('r1'), 'r2')).toBeNull();
  });
});

const answered = (data: unknown): CheckResult => ({ answered: true, data });
const failed = (error: unknown = new Error('timeout of 20000ms exceeded')): CheckResult => ({ answered: false, error });

describe('classifyCheck', () => {
  it('allows an answered active, trialing, or cancel-at-period-end subscription', () => {
    expect(classifyCheck(answered({ status: 'active' }))).toBe('allowed');
    expect(classifyCheck(answered({ status: 'TRIALING' }))).toBe('allowed');
    expect(classifyCheck(answered({ status: 'canceled', cancelAtPeriodEnd: true }))).toBe('allowed');
  });

  it('denies an answered canceled, past_due, or missing subscription', () => {
    expect(classifyCheck(answered({ status: 'canceled' }))).toBe('denied');
    expect(classifyCheck(answered({ status: 'past_due' }))).toBe('denied');
    expect(classifyCheck(answered({ status: null }))).toBe('denied');
  });

  it('calls anything without a 200 body a failure: timeout, network, 5xx, 401, empty or HTML body', () => {
    expect(classifyCheck(failed())).toBe('failed');
    expect(classifyCheck(failed(new Error('Network Error')))).toBe('failed');
    expect(classifyCheck(failed({ response: { status: 503 } }))).toBe('failed');
    expect(classifyCheck(failed({ response: { status: 401 } }))).toBe('failed');
    expect(classifyCheck(answered(undefined))).toBe('failed');
    expect(classifyCheck(answered('<html>502 Bad Gateway</html>'))).toBe('failed');
  });
});

/**
 * Runs one check the way AuthGuard does: classify each result in turn,
 * retrying while afterCheck says so, and records the view after every step.
 */
function runCheck(start: GateState, roleKey: string, results: CheckResult[]) {
  let state = start;
  const views: string[] = [];
  const delays: number[] = [];
  let redirected = false;
  for (let i = 0; i < results.length; i++) {
    const step = afterCheck(state, roleKey, classifyCheck(results[i]), i);
    if (step.kind === 'retry') {
      delays.push(step.delayMs);
      views.push(subscriptionGateView({ isSubscriptionRoute: false, roleKey, ...state }));
      continue;
    }
    state = step.state;
    redirected = step.redirect;
    views.push(subscriptionGateView({ isSubscriptionRoute: false, roleKey, ...state }));
    break;
  }
  return { state, views, delays, redirected, finalView: views[views.length - 1] };
}

const unknown: GateState = { remembered: null, unreachable: null };
const knownAllowed: GateState = { remembered: allowedFor('r1'), unreachable: null };

describe('afterCheck: only an answer decides', () => {
  it.each<[string, Record<string, unknown>]>([
    ['active', { status: 'active' }],
    ['trialing', { status: 'trialing' }],
    ['cancelAtPeriodEnd', { status: 'active', cancelAtPeriodEnd: true }]
  ])('an answered %s subscription renders the app', (_label, body) => {
    const run = runCheck(unknown, 'r1', [answered(body)]);
    expect(run.finalView).toBe('children');
    expect(run.redirected).toBe(false);
  });

  it.each(['canceled', 'past_due'])('an answered %s subscription goes to the plan page', (status) => {
    const run = runCheck(unknown, 'r1', [answered({ status })]);
    expect(run.finalView).toBe('paymentplan');
    expect(run.redirected).toBe(true);
  });

  it.each(['canceled', 'past_due'])('an answered %s wins over a remembered "allowed"', (status) => {
    const run = runCheck(knownAllowed, 'r1', [answered({ status })]);
    expect(run.finalView).toBe('paymentplan');
    expect(run.redirected).toBe(true);
  });

  it('a failed check keeps a role remembered as allowed: children, no redirect, no retry', () => {
    const run = runCheck(knownAllowed, 'r1', [failed()]);
    expect(run.views).toEqual(['children']);
    expect(run.delays).toEqual([]);
    expect(run.redirected).toBe(false);
    expect(run.state.remembered).toEqual(allowedFor('r1'));
  });

  it('a failed check with access unknown retries behind the Loader, then shows unreachable, never the plan page', () => {
    const results = [failed(), failed(new Error('Network Error')), failed({ response: { status: 502 } }), failed()];
    const run = runCheck(unknown, 'r1', results);
    expect(run.delays).toEqual([1000, 2000, 4000]);
    expect(RETRY_DELAYS_MS).toHaveLength(3);
    expect(run.views).toEqual(['loader', 'loader', 'loader', 'unreachable']);
    expect(run.views).not.toContain('paymentplan');
    expect(run.redirected).toBe(false);
    expect(run.state).toEqual({ remembered: null, unreachable: 'r1' });
  });

  it('a success on a retry renders the app', () => {
    const run = runCheck(unknown, 'r1', [failed(), failed(), answered({ status: 'active' })]);
    expect(run.views).toEqual(['loader', 'loader', 'children']);
    expect(run.redirected).toBe(false);
  });

  it('a success after the unreachable notice (Retry) clears it and renders the app', () => {
    const stuck = runCheck(unknown, 'r1', [failed(), failed(), failed(), failed()]);
    expect(stuck.finalView).toBe('unreachable');
    const retried = runCheck(stuck.state, 'r1', [failed(), answered({ status: 'trialing' })]);
    expect(retried.finalView).toBe('children');
    expect(retried.state.unreachable).toBeNull();
  });

  it('a denial on a retry still goes to the plan page', () => {
    const run = runCheck(unknown, 'r1', [failed(), answered({ status: 'past_due' })]);
    expect(run.finalView).toBe('paymentplan');
    expect(run.redirected).toBe(true);
  });

  it('a role switch does not inherit the previous role\'s "allowed" when its check fails', () => {
    const run = runCheck(knownAllowed, 'r2', [failed(), failed(), failed(), failed()]);
    expect(run.views).toEqual(['loader', 'loader', 'loader', 'unreachable']);
    expect(run.redirected).toBe(false);
  });

  it('"unreachable" for one role does not show for another', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: false, remembered: null, roleKey: 'r2', unreachable: 'r1' })).toBe('loader');
  });

  it('the subscription routes are never gated, even while unreachable', () => {
    expect(subscriptionGateView({ isSubscriptionRoute: true, remembered: null, roleKey: 'r1', unreachable: 'r1' })).toBe('children');
  });

  it('no outcome but an answered refusal ever redirects', () => {
    const outcomes: CheckOutcome[] = ['allowed', 'denied', 'failed'];
    for (const state of [unknown, knownAllowed]) {
      for (const outcome of outcomes) {
        for (let retries = 0; retries <= RETRY_DELAYS_MS.length; retries++) {
          const step = afterCheck(state, 'r1', outcome, retries);
          const redirects = step.kind === 'settle' && step.redirect;
          expect(redirects).toBe(outcome === 'denied');
        }
      }
    }
  });
});

describe('isSubscriptionRoutePath', () => {
  it('skips the check on exactly the three subscription routes', () => {
    expect(isSubscriptionRoutePath('/paymentplan')).toBe(true);
    expect(isSubscriptionRoutePath('/checkout/success')).toBe(true);
    expect(isSubscriptionRoutePath('/onboarding/branding')).toBe(true);
    expect(isSubscriptionRoutePath('/dashboard')).toBe(false);
    expect(isSubscriptionRoutePath('/onboarding')).toBe(false);
  });
});
