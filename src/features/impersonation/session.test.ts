import { describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SESSION_KEY,
  beginImpersonationSession,
  endExpiredImpersonation,
  IMPERSONATION_ENDED_KEY,
  readActiveImpersonation,
  readAdminSession,
  readImpersonationClaims,
  restoreAdminSession,
  restoreIfImpersonationExpired
} from './session';
import { adminAccess, adminRefresh, fakeJwt, impAccess, impRefresh, memoryStorage, nowSeconds } from './testUtils';

const signedInAdmin = () =>
  memoryStorage({
    access: adminAccess,
    refresh: adminRefresh,
    role_id: 'role-admin',
    currentRoleId: 'role-admin',
    company_id: 'company-admin',
    kioskSession: '{"token":"k"}'
  });

const start = (storage: ReturnType<typeof memoryStorage>) =>
  beginImpersonationSession(
    { access: impAccess, refresh: impRefresh, targetEmail: 'owner@shop.test', returnTo: '/settings?tab=general' },
    storage
  );

describe('readImpersonationClaims', () => {
  it('reads imp and imp_email without verifying', () => {
    expect(readImpersonationClaims(impAccess)).toMatchObject({ imp: 'admin-1', imp_email: 'ops@allyvia.test' });
  });

  it('is null for an ordinary token, garbage, or nothing', () => {
    expect(readImpersonationClaims(adminAccess)).toBeNull();
    expect(readImpersonationClaims(fakeJwt({ imp: '' }))).toBeNull();
    expect(readImpersonationClaims('not-a-jwt')).toBeNull();
    expect(readImpersonationClaims(null)).toBeNull();
  });
});

describe('beginImpersonationSession', () => {
  it('parks the superuser session and makes the impersonation tokens active', () => {
    const storage = signedInAdmin();
    start(storage);

    const data = storage.dump();
    expect(data.access).toBe(impAccess);
    expect(data.refresh).toBe(impRefresh);
    // The superuser's role, company and kiosk session must not ride along.
    expect(data.role_id).toBeUndefined();
    expect(data.currentRoleId).toBeUndefined();
    expect(data.company_id).toBeUndefined();
    expect(data.kioskSession).toBeUndefined();

    expect(readAdminSession(storage)).toEqual({
      access: adminAccess,
      refresh: adminRefresh,
      roleId: 'role-admin',
      currentRoleId: 'role-admin',
      companyId: 'company-admin',
      returnTo: '/settings?tab=general',
      targetEmail: 'owner@shop.test'
    });
    expect(readActiveImpersonation(storage)).toMatchObject({ targetEmail: 'owner@shop.test', claims: { imp_email: 'ops@allyvia.test' } });
  });

  it('refuses to nest, which would park impersonation tokens as the superuser', () => {
    const storage = signedInAdmin();
    start(storage);
    expect(() => start(storage)).toThrow(/Already impersonating/);
    expect(readAdminSession(storage)?.access).toBe(adminAccess);
  });

  it('refuses tokens without the imp claim and leaves the session alone', () => {
    const storage = signedInAdmin();
    expect(() =>
      beginImpersonationSession({ access: adminAccess, refresh: adminRefresh, targetEmail: 'x@y.test', returnTo: '/' }, storage)
    ).toThrow();
    expect(storage.dump()[ADMIN_SESSION_KEY]).toBeUndefined();
    expect(storage.dump().access).toBe(adminAccess);
  });
});

describe('restoreAdminSession', () => {
  it('puts back exactly what was parked and empties the slot', () => {
    const storage = signedInAdmin();
    start(storage);
    restoreAdminSession(storage);

    const data = storage.dump();
    expect(data.access).toBe(adminAccess);
    expect(data.refresh).toBe(adminRefresh);
    expect(data.role_id).toBe('role-admin');
    expect(data.currentRoleId).toBe('role-admin');
    expect(data.company_id).toBe('company-admin');
    expect(data[ADMIN_SESSION_KEY]).toBeUndefined();
    expect(readActiveImpersonation(storage)).toBeNull();
  });

  it('does nothing when no session was parked', () => {
    const storage = signedInAdmin();
    expect(restoreAdminSession(storage)).toBeNull();
    expect(storage.dump().access).toBe(adminAccess);
  });
});

describe('the one-hour hard end', () => {
  it('endExpiredImpersonation restores the superuser, flags the notice and goes back', () => {
    const storage = signedInAdmin();
    const session = memoryStorage();
    const navigate = vi.fn();
    start(storage);

    expect(endExpiredImpersonation(navigate, storage, session)).toBe(true);
    expect(storage.dump().access).toBe(adminAccess);
    expect(session.dump()[IMPERSONATION_ENDED_KEY]).toBe('1');
    expect(navigate).toHaveBeenCalledWith('/settings?tab=general');
  });

  it('endExpiredImpersonation leaves an ordinary session to the sign-out path', () => {
    const navigate = vi.fn();
    expect(endExpiredImpersonation(navigate, signedInAdmin(), memoryStorage())).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('on page load, restores only once the impersonation refresh token has expired', () => {
    const storage = signedInAdmin();
    const session = memoryStorage();
    start(storage);

    expect(restoreIfImpersonationExpired(Date.now(), storage, session)).toBe(false);
    expect(storage.dump().access).toBe(impAccess);

    const pastTheHour = (nowSeconds() + 2 * 60 * 60) * 1000;
    expect(restoreIfImpersonationExpired(pastTheHour, storage, session)).toBe(true);
    expect(storage.dump().access).toBe(adminAccess);
    expect(session.dump()[IMPERSONATION_ENDED_KEY]).toBe('1');
  });
});
