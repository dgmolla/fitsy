// The mobile app ends its session on any 401 from a data route, so a menu read that answered
// 401 for a valid token signed out a fresh Dev Login. A Supabase key-set outage must answer as
// an outage, while a token the loaded key set rejects keeps its 401.
const mockIngest = jest.fn();
jest.mock('@axiomhq/js', () => ({ Axiom: jest.fn(() => ({ ingest: mockIngest, flush: jest.fn(async () => {}) })) }));

import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { NextRequest } from 'next/server';

// A local Supabase stack's address: the runtime database guard refuses any other project
// beside the local database the verify gate provides.
const supabaseUrl = 'http://localhost:54321';
const keySetUrl = `${supabaseUrl}/auth/v1/.well-known/jwks.json`;
const originalEnv = process.env;
let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  // A fresh module registry gives each test an empty key-set cache.
  jest.resetModules();
  process.env = { ...originalEnv, SUPABASE_URL: supabaseUrl, AXIOM_TOKEN: 'fixture-token' };
  for (const name of ['VERCEL', 'VERCEL_ENV', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[name];
  mockIngest.mockClear();
  jest.spyOn(console, 'info').mockImplementation(() => {});
  fetchSpy = jest.spyOn(globalThis, 'fetch');
});
afterEach(() => { process.env = originalEnv; jest.restoreAllMocks(); });

// An access token shaped like the one Supabase issues for a password sign-in.
async function supabaseSession(keyId = 'fixture-key') {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({
    email: 'seed-pro@fitsy.dev', phone: '', role: 'authenticated', aal: 'aal1', is_anonymous: false,
    app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
    amr: [{ method: 'password', timestamp: now }], session_id: '0b7f6c0e-3c55-4a43-9a0e-5d8c1a2f9e61',
  }).setProtectedHeader({ alg: 'ES256', kid: keyId, typ: 'JWT' })
    .setIssuer(`${supabaseUrl}/auth/v1`).setAudience('authenticated').setSubject('c4d2ca38-5f0e-4d1b-9a43-2b7e8f1d6a90')
    .setIssuedAt(now).setExpirationTime(now + 3600).sign(privateKey);
  return { token, key: { ...(await exportJWK(publicKey)), kid: keyId, alg: 'ES256', use: 'sig' } };
}

async function readMenu(token: string) {
  const { GET } = await import('./restaurants/[id]/menu/route');
  return GET(new NextRequest('https://fitsy.org/api/restaurants/fixture-restaurant/menu', {
    headers: { authorization: `Bearer ${token}` },
  }), { params: Promise.resolve({ id: 'fixture-restaurant' }) });
}

test.each([
  // fetch rejects with this DOMException when jose's AbortSignal.timeout fires.
  ['times out', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
  ['cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
  ['answers 503', () => Promise.resolve(new Response('upstream unavailable', { status: 503 }))],
  ['answers unreadable JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
])('a key-set fetch that %s answers 503 with an alert, not 401', async (_, keySet) => {
  const { token } = await supabaseSession();
  fetchSpy.mockImplementation(keySet);

  const response = await readMenu(token);

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'Authentication provider unavailable' });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(fetchSpy).toHaveBeenCalledWith(keySetUrl, expect.anything());
  expect(mockIngest).toHaveBeenCalledWith('fitsy-pipeline', [expect.objectContaining({
    type: 'api_request', method: 'GET', route: '/api/restaurants/[id]/menu', status: 503, alert: true,
  })]);
});

test.each([
  ['names a key the set lacks', async () => {
    const signed = await supabaseSession('rotated-out-key');
    return { token: signed.token, keys: [(await supabaseSession()).key] };
  }],
  ['is signed by a different key under the same id', async () => {
    const signed = await supabaseSession();
    return { token: signed.token, keys: [(await supabaseSession()).key] };
  }],
])('a token that %s still answers 401 once the key set loads', async (_, scenario) => {
  const { token, keys } = await scenario();
  fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ keys }), { status: 200 }));

  const response = await readMenu(token);

  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: 'Unauthorized' });
  expect(fetchSpy).toHaveBeenCalledWith(keySetUrl, expect.anything());
});
