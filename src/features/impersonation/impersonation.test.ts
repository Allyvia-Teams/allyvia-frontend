import { beforeEach, describe, expect, it, vi } from 'vitest';

// utils/axios cannot load under vitest's node environment (see auth.logout.test.ts).
const post = vi.fn();
vi.mock('utils/axios', () => ({ default: { post: (...args: unknown[]) => post(...args) } }));

import { startImpersonation, stopImpersonation } from './impersonation';
import { ADMIN_SESSION_KEY, readAdminSession } from './session';
import { adminAccess, adminRefresh, impAccess, impRefresh, memoryStorage } from './testUtils';

beforeEach(() => post.mockReset());

const impersonating = () => {
  const storage = memoryStorage({ access: adminAccess, refresh: adminRefresh, role_id: 'role-admin', currentRoleId: 'role-admin' });
  post.mockResolvedValueOnce({ data: { access: impAccess, refresh: impRefresh, user_id: 'merchant-9', email: 'owner@shop.test' } });
  return storage;
};

describe('startImpersonation', () => {
  it('posts the target and trimmed reason, swaps tokens and reloads as the target', async () => {
    const storage = impersonating();
    const navigate = vi.fn();

    await startImpersonation({ email: 'owner@shop.test' }, '  ticket 412  ', { returnTo: '/settings', navigate, storage });

    expect(post).toHaveBeenCalledWith('/auth/impersonate/', { email: 'owner@shop.test', reason: 'ticket 412' });
    expect(storage.getItem('access')).toBe(impAccess);
    expect(readAdminSession(storage)?.access).toBe(adminAccess);
    expect(navigate).toHaveBeenCalledWith('/dashboard');
  });

  it('never calls the endpoint without a reason', async () => {
    await expect(startImpersonation({ email: 'owner@shop.test' }, '   ', { storage: memoryStorage(), navigate: vi.fn() })).rejects.toThrow(
      /reason is required/
    );
    expect(post).not.toHaveBeenCalled();
  });

  it("surfaces the server's refusal and leaves the superuser's session in place", async () => {
    const storage = memoryStorage({ access: adminAccess, refresh: adminRefresh });
    const navigate = vi.fn();
    post.mockRejectedValueOnce({ response: { status: 400, data: { detail: 'Staff and superuser accounts cannot be impersonated.' } } });

    await expect(startImpersonation({ email: 'ops2@allyvia.test' }, 'why', { storage, navigate })).rejects.toThrow(
      'Staff and superuser accounts cannot be impersonated.'
    );
    expect(storage.getItem('access')).toBe(adminAccess);
    expect(storage.getItem(ADMIN_SESSION_KEY)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('stopImpersonation (Exit)', () => {
  const started = async () => {
    const storage = impersonating();
    await startImpersonation({ email: 'owner@shop.test' }, 'ticket 412', { returnTo: '/settings?tab=general', navigate: vi.fn(), storage });
    post.mockReset();
    return storage;
  };

  it('closes the session server-side with the impersonation refresh token, then restores the superuser', async () => {
    const storage = await started();
    const navigate = vi.fn();
    post.mockResolvedValueOnce({ data: { detail: 'Impersonation ended.' } });

    await stopImpersonation({ storage, navigate });

    expect(post).toHaveBeenCalledWith('/auth/impersonate/stop/', { refresh: impRefresh });
    expect(storage.getItem('access')).toBe(adminAccess);
    expect(storage.getItem('refresh')).toBe(adminRefresh);
    expect(storage.getItem('currentRoleId')).toBe('role-admin');
    expect(storage.getItem(ADMIN_SESSION_KEY)).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/settings?tab=general');
  });

  it('restores the superuser even when the stop call fails', async () => {
    const storage = await started();
    const navigate = vi.fn();
    post.mockRejectedValueOnce(new Error('offline'));

    await stopImpersonation({ storage, navigate });

    expect(storage.getItem('access')).toBe(adminAccess);
    expect(navigate).toHaveBeenCalledWith('/settings?tab=general');
  });

  it('is a no-op outside an impersonation', async () => {
    const storage = memoryStorage({ access: adminAccess, refresh: adminRefresh });
    const navigate = vi.fn();
    await stopImpersonation({ storage, navigate });
    expect(post).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
