import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Use the existing Vite toolchain, not a second runtime loader or the network.
// Only TypeScript syntax and Vite's environment constants are transformed.
const { transform } = createRequire(import.meta.resolve('vite'))('esbuild');
const source = await readFile(new URL('../src/game/supabaseOnline.ts', import.meta.url), 'utf8');
const { code } = await transform(source, {
  loader: 'ts', format: 'esm', target: 'es2022',
  define: { 'import.meta.env': JSON.stringify({
    VITE_SUPABASE_URL: 'http://controlled.invalid',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only',
  }) },
});
const sessionKey = 'dungeon-veil-supabase-session-v1';
const eventName = 'dungeon-veil-online-session';
const uidA = '33333333-3333-4333-8333-333333333333';
const uidB = '44444444-4444-4444-8444-444444444444';
const session = (id, token) => ({
  user: { id }, access_token: token, refresh_token: token + '-refresh',
  expires_at: 4102444800, token_type: 'bearer',
});
const a = session(uidA, 'A'), b = session(uidB, 'B'), fresh = session(uidA, 'A-new');
const reply = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
async function run(mode) {
  const values = new Map([[sessionKey, JSON.stringify(a)]]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  globalThis.localStorage = storage;
  globalThis.window = Object.assign(new EventTarget(), { setTimeout });
  const switchTo = value => {
    if (value) storage.setItem(sessionKey, JSON.stringify(value));
    else storage.removeItem(sessionKey);
    window.dispatchEvent(new Event(eventName));
  };
  const path = '/rest/v1/rpc/create_coop_lobby';
  const calls = [];
  let mutations = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    // Nothing calls real fetch, even on an unexpected route.
    assert.equal(url.origin, 'http://controlled.invalid');
    const auth = new Headers(init.headers).get('authorization');
    const body = JSON.parse(init.body ?? '{}');
    calls.push({ path: url.pathname, auth, body });
    if (url.pathname === '/auth/v1/token') {
      if (mode === 'switch-during-refresh') switchTo(b);
      return reply(body.refresh_token === b.refresh_token ? b : fresh);
    }
    assert.equal(url.pathname, path);
    if (++mutations === 1) {
      if (mode === 'switch') switchTo(b);
      if (mode === 'logout') switchTo(null);
      return reply({ message: 'JWT expired' }, 401);
    }
    return reply([{ ok: true }]);
  };
  // Each test imports a fresh module so no singleflight/session generation leaks.
  const online = await import('data:text/javascript;base64,' + Buffer.from(code + '\n//' + mode).toString('base64'));
  const invoke = online.authenticatedSupabaseRest('rpc/create_coop_lobby', {
    method: 'POST', body: JSON.stringify({ fixture: 42 }),
  });
  const first = { path, auth: 'Bearer A', body: { fixture: 42 } };
  const refresh = { path: '/auth/v1/token', auth: null, body: { refresh_token: 'A-refresh' } };
  if (mode === 'normal') {
    assert.deepEqual(await invoke, [{ ok: true }]);
    assert.deepEqual(calls, [first, refresh, { ...first, auth: 'Bearer A-new' }]);
    assert.deepEqual(online.currentOnlineSession(), fresh);
  } else {
    const outcome = await invoke.then(value => ({ value }), error => ({ error }));
    assert.deepEqual(calls, mode === 'switch-during-refresh' ? [first, refresh] : [first],
      'No mutation retry or token refresh may run as a different account');
    assert.ok(outcome.error instanceof Error, 'Superseded request must reject');
    assert.deepEqual(online.currentOnlineSession(), mode === 'logout' ? null : b);
  }
  console.log('PASS', mode);
}
for (const mode of ['switch', 'logout', 'switch-during-refresh', 'normal']) await run(mode);
