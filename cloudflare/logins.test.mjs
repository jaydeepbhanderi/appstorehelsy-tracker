// The "Logins" program (logins.mjs) without Cloudflare: made-up tokens with a key of our own, a made-up login record,
// and a table in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { copyLogins, signedIn } from './logins.mjs';

const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
const NOW = Date.now();
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const pair = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const ours = await pair();
const other = await pair();
const jwk = { ...(await crypto.subtle.exportKey('jwk', ours.publicKey)), kid: 'k1' };
async function token(over = {}, { head = {}, key = ours.privateKey } = {}) {
  const p = `${b64({ alg: 'RS256', kid: 'k1', ...head })}.${b64({ iss: 'https://team.example', aud: ['panel-app'], email: 'Owner@Example.com', iat: NOW / 1000 - 60, nbf: NOW / 1000 - 60, exp: NOW / 1000 + 3600, ...over })}`;
  return `${p}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(p))).toString('base64url')}`;
}
const TABLES = `CREATE TABLE logins (id TEXT PRIMARY KEY, t INTEGER NOT NULL, email TEXT NOT NULL, kind INTEGER NOT NULL, country TEXT NOT NULL);
CREATE INDEX logins_t ON logins (t); CREATE TABLE meta (k TEXT PRIMARY KEY, v INTEGER);`;
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(TABLES);
  const st = (sql, args = []) => ({
    bind: (...a) => st(sql, a),
    first: async (c) => { const r = db.prepare(sql).get(...args); return r ? (c ? r[c] : r) : null; },
    all: () => (/^SELECT/.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
  });
  return { prepare: (sql) => st(sql), batch: async (list) => list.map((x) => x.all()) };
}
const setup = () => {
  const w = { asked: [], record: [], fail: null };
  const env = { TEAM: 'team.example', AUD: 'panel-app', OWNER: 'owner@example.com', ACCOUNT: 'acc1', HOST: 'panel.example', TOKEN: 'secret-key', DB: DatabaseSync && d1() };
  globalThis.fetch = async (url, o) => {
    w.asked.push([String(url), o?.headers?.authorization]);
    if (String(url) === 'https://team.example/cdn-cgi/access/certs') return Response.json({ keys: [{ ...jwk, kid: 'old' }, jwk] });
    if (w.fail) return Response.json({ success: false, errors: [{ code: 10000 }] }, { status: w.fail });
    return Response.json({ success: true, result: w.record });
  };
  const get = async (path, headers = {}, method = 'GET') => {
    const r = await worker.fetch(new Request('https://panel.example' + path, { headers, method }), env);
    return [r.status, await r.json(), r];
  };
  return { w, env, get };
};
const login = (n, min, email, o = {}) => ({ ray_id: 'ray' + n, created_at: new Date(NOW - min * 60e3).toISOString().slice(0, 19) + 'Z', user_email: email, action: 'login', allowed: true, app_domain: 'panel.example', country: 'in', ip_address: '203.0.113.9', ...o });
console.log = console.error = () => {};

test('signedIn: only a token of this application, signed by the login service, in time; from the header or the cookie', async () => {
  const { env } = setup();
  const who = async (t, h = 'cf-access-jwt-assertion') => signedIn(new Request('https://panel.example/logins.json', { headers: t ? { [h]: t } : {} }), env, NOW);
  assert.equal(await who(await token()), 'owner@example.com');
  assert.equal(await who(`a=b; CF_Authorization=${await token()}; c=d`, 'cookie'), 'owner@example.com');
  assert.equal(await who(null), null);
  assert.equal(await who('x.y.z'), null);
  assert.equal(await who(await token({}, { key: other.privateKey })), null); // signed by somebody else
  assert.equal(await who(await token({}, { head: { kid: 'k9' } })), null);
  assert.equal(await who(await token({}, { head: { alg: 'none' } })), null);
  assert.equal(await who(await token({ aud: ['another-panel'] })), null);
  assert.equal(await who(await token({ iss: 'https://evil.example' })), null);
  assert.equal(await who(await token({ exp: NOW / 1000 - 1 })), null);
  assert.equal(await who(await token({ nbf: NOW / 1000 + 600 })), null);
  assert.equal(await who(await token({ email: undefined, common_name: 'a service' })), null);
  const [h, , s] = (await token()).split('.');
  assert.equal(await who([h, b64({ iss: 'https://team.example', aud: ['panel-app'], email: 'owner@example.com', exp: NOW / 1000 + 9e9 }), s].join('.')), null); // changed after signing
});

test('the list: the owner only; others are told no more than that; nothing without a login', { skip: !DatabaseSync }, async () => {
  const { w, get } = setup();
  w.record = [login(1, 5, 'someone@example.com')];
  const owner = { 'cf-access-jwt-assertion': await token() };
  const friend = { 'cf-access-jwt-assertion': await token({ email: 'friend@example.com' }) };
  assert.deepEqual((await get('/logins.json?me', owner)).slice(0, 2), [200, { owner: true }]);
  assert.deepEqual((await get('/logins.json?me=1', friend)).slice(0, 2), [200, { owner: false }]);
  assert.deepEqual((await get('/logins.json?me')).slice(0, 2), [200, { owner: false }]);
  for (const h of [friend, {}]) {
    const [status, body] = await get('/logins.json', h);
    assert.equal(status, 403);
    assert.doesNotMatch(JSON.stringify(body), /@/);
  }
  assert.ok(!w.asked.some(([u]) => u.includes('access_requests'))); // the record is not even asked for
  const [status, body, res] = await get('/logins.json?t=1', owner);
  assert.deepEqual([status, body.rows], [200, [[Date.parse(w.record[0].created_at), 'someone@example.com', 1, 'in']]]);
  assert.deepEqual(['cache-control', 'cross-origin-resource-policy'].map((k) => res.headers.get(k)), ['no-store', 'same-origin']);
  assert.equal((await get('/logins', owner))[0], 404);
  assert.equal((await get('/logins.json', owner, 'POST'))[0], 405);
});

test('the copy: this panel only, each login once, kept after Cloudflare forgets it; refused and log out marked', { skip: !DatabaseSync }, async () => {
  const { w, env, get } = setup();
  const owner = { 'cf-access-jwt-assertion': await token() };
  w.record = [login(1, 300, 'A@example.com '), login(2, 200, 'b@example.com'), login(3, 100, 'x@example.com', { app_domain: 'other.example' }), login(4, 90, 'stranger@example.com', { allowed: false, country: 'us' }), login(5, 80, 'a@example.com', { action: 'logout' }), { ray_id: '', created_at: 'no date' }];
  await worker.scheduled({}, env);
  await worker.scheduled({}, env); // again: nothing twice
  assert.deepEqual(w.asked[0], ['https://api.cloudflare.com/client/v4/accounts/acc1/access/logs/access_requests?limit=1000&direction=desc', 'Bearer secret-key']);
  w.record = [login(6, 1, 'a@example.com')]; // a day later: the older ones are gone from the record
  env.DB.prepare("UPDATE meta SET v = 0 WHERE k = 'at'").all();
  const [, x] = await get('/logins.json', owner);
  assert.deepEqual(x.rows.map((r) => r.slice(1)), [['a@example.com', 1, 'in'], ['a@example.com', 2, 'in'], ['stranger@example.com', 0, 'us'], ['b@example.com', 1, 'in'], ['a@example.com', 1, 'in']]);
  assert.deepEqual(x.by.map((r) => [r[0], r[2]]), [['a@example.com', 2], ['b@example.com', 1]]); // refused and log out are no logins
  assert.deepEqual([x.n, x.old, x.since === x.rows.at(-1)[0], x.at > NOW - 1000], [5, undefined, true, true]);
  assert.doesNotMatch(JSON.stringify(x), /203\.0\.113|ray|secret/); // no network addresses, no ids, no key
});

test('when the record cannot be read: the list as it was, marked; the timer fails (Cloudflare shows it) and tries again later', { skip: !DatabaseSync }, async () => {
  const { w, env, get } = setup();
  w.record = [login(1, 300, 'a@example.com')];
  await copyLogins(env, NOW - 36e5);
  w.fail = 403;
  await assert.rejects(copyLogins(env), /login record: HTTP 403 10000/);
  const [status, x] = await get('/logins.json', { 'cf-access-jwt-assertion': await token() });
  assert.deepEqual([status, x.old, x.at, x.rows.length], [200, 1, NOW - 36e5, 1]);
  // opened twice within seconds: asked once
  w.fail = null;
  await copyLogins(env);
  const n = w.asked.length;
  await get('/logins.json', { 'cf-access-jwt-assertion': await token() });
  assert.equal(w.asked.slice(n).filter(([u]) => u.includes('access_requests')).length, 0);
});
