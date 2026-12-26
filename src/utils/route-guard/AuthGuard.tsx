import { Navigate, useLocation, useNavigate } from 'react-router-dom';

// project imports
import useAuth from 'hooks/useAuth';
import { GuardProps } from 'types';
import { useCallback, useEffect, useRef, useState } from 'react';
import MustChangePasswordGuard from './MustChangePasswordGuard';
import Loader from 'ui-component/Loader';
import subscriptionAPI from 'api/subscription.api';
import SubscriptionUnreachableNotice from 'routes/guards/SubscriptionUnreachableNotice';
import {
  afterCheck,
  classifyCheck,
  isSubscriptionRoutePath,
  subscriptionGateView,
  type CheckResult,
  type GateState
} from './subscriptionGate';

// ==============================|| AUTH GUARD ||============================== //

/**
 * Authentication guard for routes
 * @param {PropTypes.node} children children element/node
 */
export default function AuthGuard({ children }: GuardProps): React.ReactElement | null {
  const { isLoggedIn, isInitialized, mustChangePassword, currentRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // The last answer, remembered for the role it was given for. A re-check on
  // navigation updates it in the background; see subscriptionGate.ts for why
  // the app must stay mounted meanwhile. `unreachable` names the role whose
  // check failed on every retry (a failure is never treated as a refusal).
  const [gateState, setGateState] = useState<GateState>({ remembered: null, unreachable: null });
  const gateStateRef = useRef(gateState);
  gateStateRef.current = gateState;
  // Bumped by the unreachable notice's Retry button to run the check again.
  const [retryNonce, setRetryNonce] = useState(0);
  const roleKey = currentRole?.id ? String(currentRole.id) : '';

  // Routes that are part of the pre-dashboard onboarding flow and must NOT be gated by the
  // subscription check (single source of truth for both the effect and the render below).
  const isSubscriptionRoute = isSubscriptionRoutePath(location.pathname);

  useEffect(() => {
    // Wait for initialization to complete before checking auth
    if (isInitialized && !isLoggedIn && !mustChangePassword) {
      navigate('/login', { replace: true });
    }
  }, [isLoggedIn, isInitialized, mustChangePassword, navigate]);

  useEffect(() => {
    if (!isInitialized || !isLoggedIn || mustChangePassword || isSubscriptionRoute) {
      setGateState({ remembered: null, unreachable: null });
      return;
    }

    // `cancelled` stops a stale check (or a pending retry) from acting after
    // the route, role or session changed; cleanup also clears the retry timer.
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const checkAccess = async (retriesDone: number) => {
      let result: CheckResult;
      try {
        result = { answered: true, data: await subscriptionAPI.checkSubscription() };
      } catch (error) {
        // Includes a 401: the axios interceptor owns that (refresh, logout,
        // end an expired impersonation); the guard never navigates for it.
        result = { answered: false, error };
      }
      if (cancelled) return;
      const step = afterCheck(gateStateRef.current, roleKey, classifyCheck(result), retriesDone);
      if (step.kind === 'retry') {
        retryTimer = setTimeout(() => {
          if (!cancelled) checkAccess(retriesDone + 1);
        }, step.delayMs);
        return;
      }
      setGateState(step.state);
      if (step.redirect) {
        navigate('/paymentplan', { replace: true, state: { fromSubscriptionGate: true } });
      }
    };

    checkAccess(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [isInitialized, isLoggedIn, mustChangePassword, isSubscriptionRoute, location.pathname, navigate, roleKey, retryNonce]);

  const retryCheck = useCallback(() => {
    // Back to the Loader while the check (and its retries) runs again.
    setGateState((s) => ({ ...s, unreachable: null }));
    setRetryNonce((n) => n + 1);
  }, []);

  // Show loading or nothing while initializing
  if (!isInitialized) {
    return <Loader />;
  }

  if (!isLoggedIn) {
    return <Navigate to="/login" replace />;
  }

  // If user must change password, wrap with MustChangePasswordGuard
  if (mustChangePassword) {
    return <MustChangePasswordGuard>{children}</MustChangePasswordGuard>;
  }

  const gate = subscriptionGateView({ isSubscriptionRoute, remembered: gateState.remembered, roleKey, unreachable: gateState.unreachable });
  if (gate === 'loader') {
    return <Loader />;
  }
  if (gate === 'unreachable') {
    return <SubscriptionUnreachableNotice onRetry={retryCheck} />;
  }
  if (gate === 'paymentplan') {
    return <Navigate to="/paymentplan" replace state={{ fromSubscriptionGate: true }} />;
  }

  // If logged in, wrap with MustChangePasswordGuard (for normal flow)
  if (isLoggedIn) {
    return <MustChangePasswordGuard>{children}</MustChangePasswordGuard>;
  }

  return <>{children}</>;
}
