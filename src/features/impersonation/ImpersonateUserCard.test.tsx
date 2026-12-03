import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('utils/axios', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
vi.mock('api/settings', () => ({ getUserProfile: vi.fn() }));
const swrMock = vi.fn();
vi.mock('swr', () => ({ default: (...args: unknown[]) => swrMock(...args) }));

import ImpersonateUserCard from './ImpersonateUserCard';
import { ADMIN_SESSION_KEY } from './session';
import { adminAccess, adminRefresh, impAccess, impRefresh, memoryStorage } from './testUtils';

beforeEach(() => {
  swrMock.mockReset();
  vi.stubGlobal('localStorage', memoryStorage({ access: adminAccess, refresh: adminRefresh }));
});
afterEach(() => vi.unstubAllGlobals());

const profile = (extra: Record<string, unknown>) => ({ data: { id: 'u1', email: 'me@shop.test', ...extra } });

describe('impersonate control', () => {
  it('is absent for a non-superuser', () => {
    swrMock.mockReturnValue(profile({ is_superuser: false }));
    expect(renderToStaticMarkup(<ImpersonateUserCard />)).toBe('');
  });

  it('is absent when the profile does not carry the flag at all', () => {
    swrMock.mockReturnValue(profile({}));
    expect(renderToStaticMarkup(<ImpersonateUserCard />)).toBe('');
  });

  it('is absent while the profile is still loading', () => {
    swrMock.mockReturnValue({ data: undefined });
    expect(renderToStaticMarkup(<ImpersonateUserCard />)).toBe('');
  });

  it('is shown to a superuser, reading the shared user-profile cache', () => {
    swrMock.mockReturnValue(profile({ is_superuser: true }));
    const html = renderToStaticMarkup(<ImpersonateUserCard />);
    expect(swrMock.mock.calls[0][0]).toBe('user-profile');
    expect(html).toContain('Impersonate a user');
    expect(html).toContain('>Impersonate</button>');
    // Nothing typed yet: the button cannot open the reason prompt.
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Impersonate<\/button>/);
  });

  it('is absent while already impersonating', () => {
    vi.stubGlobal(
      'localStorage',
      memoryStorage({
        access: impAccess,
        refresh: impRefresh,
        [ADMIN_SESSION_KEY]: JSON.stringify({ access: adminAccess, refresh: adminRefresh })
      })
    );
    swrMock.mockReturnValue(profile({ is_superuser: true }));
    expect(renderToStaticMarkup(<ImpersonateUserCard />)).toBe('');
  });
});
