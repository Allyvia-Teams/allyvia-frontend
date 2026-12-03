import type { KeyValueStorage } from './session';

/** An unsigned JWT with `payload`: the client only decodes, never verifies. */
export function fakeJwt(payload: Record<string, unknown>): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.signature`;
}

export function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { dump: () => Record<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
    dump: () => Object.fromEntries(data)
  };
}

export const HOUR = 60 * 60;
export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const adminAccess = fakeJwt({ user_id: 'admin-1', exp: nowSeconds() + 300 });
export const adminRefresh = fakeJwt({ user_id: 'admin-1', exp: nowSeconds() + 24 * HOUR });
export const impAccess = fakeJwt({ user_id: 'merchant-9', imp: 'admin-1', imp_email: 'ops@allyvia.test', exp: nowSeconds() + 900 });
export const impRefresh = fakeJwt({ user_id: 'merchant-9', imp: 'admin-1', imp_email: 'ops@allyvia.test', exp: nowSeconds() + HOUR });
