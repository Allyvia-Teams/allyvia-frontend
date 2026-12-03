import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('utils/axios', () => ({ default: { post: vi.fn() } }));

import ImpersonationBanner, { ImpersonationBannerView } from './ImpersonationBanner';
import { ADMIN_SESSION_KEY } from './session';
import { adminAccess, adminRefresh, impAccess, impRefresh, memoryStorage } from './testUtils';

afterEach(() => vi.unstubAllGlobals());

const parked = JSON.stringify({ access: adminAccess, refresh: adminRefresh, returnTo: '/settings', targetEmail: 'owner@shop.test' });

describe('impersonation banner', () => {
  it('renders nothing under an ordinary access token', () => {
    vi.stubGlobal('localStorage', memoryStorage({ access: adminAccess, refresh: adminRefresh }));
    expect(renderToStaticMarkup(<ImpersonationBanner />)).toBe('');
  });

  it('renders nothing when signed out', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(renderToStaticMarkup(<ImpersonationBanner />)).toBe('');
  });

  it('renders nothing for a stray parked session once the active token is ordinary again', () => {
    vi.stubGlobal('localStorage', memoryStorage({ access: adminAccess, refresh: adminRefresh, [ADMIN_SESSION_KEY]: parked }));
    expect(renderToStaticMarkup(<ImpersonationBanner />)).toBe('');
  });

  it('names the target and the superuser under an imp token, with Exit and no close control', () => {
    vi.stubGlobal('localStorage', memoryStorage({ access: impAccess, refresh: impRefresh, [ADMIN_SESSION_KEY]: parked }));
    const html = renderToStaticMarkup(<ImpersonationBanner />);
    expect(html).toContain('Viewing owner@shop.test as ops@allyvia.test.');
    expect(html).toContain('Exit impersonation');
    expect(html).toContain('role="status"');
    expect(html).not.toMatch(/aria-label="close"/i);
  });

  it('still shows the superuser under an imp token if the parked slot is lost', () => {
    vi.stubGlobal('localStorage', memoryStorage({ access: impAccess, refresh: impRefresh }));
    expect(renderToStaticMarkup(<ImpersonationBanner />)).toContain('Viewing another user&#x27;s account as ops@allyvia.test.');
  });

  it('disables Exit while the stop call is in flight', () => {
    const html = renderToStaticMarkup(
      <ImpersonationBannerView targetEmail="a@b.test" impersonatorEmail="c@d.test" exiting onExit={() => {}} />
    );
    expect(html).toContain('Exiting…');
    expect(html).toMatch(/<button[^>]*disabled/);
  });
});
