// The "Logins" program (logins.mjs) without Cloudflare: made-up tokens with a key of our own, a made-up login record,
// and a table in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import worker, { addUse, copyLogins, signedIn } from './logins.mjs';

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
const TABLES = /TABLES = """([^]*?)"""/.exec(fs.readFileSync(new URL('deploy.py', import.meta.url), 'utf8'))[1]; // the real ones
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
  const get = async (path, headers = {}, method = 'GET', body = undefined) => {
    const r = await worker.fetch(new Request('https://panel.example' + path, { headers, method, body }), env);
    return [r.status, await r.json(), r];
  };
  const use = (who, x, o = {}) => get('/logins/use', { ...who, origin: 'https://panel.example', ...o }, 'POST', typeof x === 'string' ? x : JSON.stringify(x));
  return { w, env, get, use };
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

test('activity: clicks and opened apps add up per day, person and type, under the email of the login; the owner reads it, nobody else', { skip: !DatabaseSync }, async () => {
  const { w, env, get, use } = setup();
  const owner = { 'cf-access-jwt-assertion': await token() };
  const friend = { 'cf-access-jwt-assertion': await token({ email: 'Friend@example.com' }) };
  const X = { t: [['gallery', 'Gallery', 5], ['market/a-photography', 'Photography', 0]], a: [['gallery', 'com.a.photos', 'Photos', 2]], email: 'owner@example.com' };
  assert.deepEqual((await use(friend, X)).slice(0, 2), [200, { ok: true }]);
  await use(friend, { t: [['gallery', 'Gallery', 7]], a: [['gallery', 'com.a.photos', 'Photos: Albums', 1], ['gallery', 'com.b.album', 'Album', 1]] });
  await use(owner, { t: [['video-player', 'Video player', 1]], a: [] });
  // not signed in, or sent by another site: nothing is added
  assert.equal((await use({}, X))[0], 403);
  for (const origin of ['https://evil.example', 'null', '']) assert.equal((await use(friend, X, { origin }))[0], 403);
  assert.equal((await get('/logins/use', friend))[0], 405);
  assert.equal((await use(owner, X).then(() => get('/logins/use.json', owner, 'POST')))[0], 405);
  const [status, x, res] = await get('/logins/use.json', owner);
  const day = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  assert.deepEqual([status, x.today, x.since, res.headers.get('cache-control')], [200, day, day, 'no-store']);
  assert.deepEqual(x.rows.map((r) => r.slice(0, 6)), [
    [day, 'friend@example.com', 'gallery', 'Gallery', 12, 4],
    [day, 'friend@example.com', 'market/a-photography', 'Photography', 0, 0],
    [day, 'owner@example.com', 'gallery', 'Gallery', 5, 2],
    [day, 'owner@example.com', 'video-player', 'Video player', 1, 0],
    [day, 'owner@example.com', 'market/a-photography', 'Photography', 0, 0],
  ]);
  assert.ok(x.rows.every((r) => r[6] >= NOW && r[7] >= r[6] && r[7] <= Date.now()));
  // who the owner is, and the last login of everybody (also without a click); refused ones, log outs and old ones are none
  assert.deepEqual([x.me, x.logins], ['owner@example.com', []]);
  w.record = [login(1, 50, 'quiet@example.com'), login(2, 90, 'quiet@example.com'), login(3, 9, 'no@example.com', { allowed: false }), login(4, 5, 'quiet@example.com', { action: 'logout' }), login(5, 91 * 1440, 'old@example.com')];
  await copyLogins(env);
  assert.deepEqual((await get('/logins/use.json', owner))[1].logins, [['quiet@example.com', Date.parse(w.record[0].created_at)]]);
  const [, d] = await get('/logins/use.json?day=' + day, owner);
  assert.deepEqual(d.apps.filter((r) => r[0] === 'friend@example.com'), [['friend@example.com', 'gallery', 'com.a.photos', 'Photos: Albums', 3], ['friend@example.com', 'gallery', 'com.b.album', 'Album', 1]]);
  assert.deepEqual((await get('/logins/use.json?day=2020-01-01', owner)).slice(0, 2), [200, { apps: [] }]);
  assert.equal((await get('/logins/use.json?day=x', owner))[0], 400);
  for (const h of [friend, {}])
    for (const p of ['/logins/use.json', '/logins/use.json?me', '/logins/use.json?day=' + day]) {
      const [no, body] = await get(p, h);
      assert.equal(no, 403);
      assert.doesNotMatch(JSON.stringify(body), /@|Photos/);
    }
});

test('activity: India days; what cannot be a count of the page is left out; kept for a year', { skip: !DatabaseSync }, async () => {
  const { env, get, use } = setup();
  const owner = { 'cf-access-jwt-assertion': await token() };
  const at = (iso, x) => addUse(new Request('https://panel.example/logins/use', { method: 'POST', headers: { origin: 'https://panel.example' }, body: JSON.stringify(x) }), env, 'a@example.com', Date.parse(iso));
  const rows = (t) => env.DB.prepare(`SELECT * FROM ${t}`).all().results.map((r) => ({ ...r }));
  await at('2026-12-22T18:29:59Z', { t: [['gallery', 'Gallery', 1]], a: [] });
  await at('2026-12-22T18:30:00Z', { t: [['gallery', 'Gallery', 1]], a: [] }); // midnight in India
  assert.deepEqual(rows('used').map((r) => [r.day, r.clicks]), [['2026-12-22', 1], ['2026-12-23', 1]]);
  for (const x of ['', 'not json', '[]', '{}', '{"t":[]}', '{"t":{},"a":[]}', 'null', '7', JSON.stringify({ t: [['gallery', 'x'.repeat(4e4), 1]], a: [] })]) assert.equal((await use(owner, x))[0], 400, x.slice(0, 20));
  const bad = [null, 7, {}, [], ['../x', 'n', 1], ['Gallery', 'n', 1], ['market/x', 'n', 1], ['market/a-', 'n', 1], [['gallery'], 'n', 1], [7, 'n', 1], ['<b>', 'n', 1]];
  await at('2026-12-24T06:00:00Z', { t: bad, a: [['gallery', 'com.x', 'n', 0], ['gallery', 'com.x', 'n', -1], ['gallery', 'com.x', 'n', '3'], ['gallery', 'x', 'n', 1], ['gallery', 'com..x', 'n', 1], ['gallery', 'com.x"><b>', 'n', 1], ['gallery', ['com.x'], 'n', 1], ...bad] });
  assert.equal(rows('used').length + rows('opened').length, 2);
  await at('2026-12-24T06:00:00Z', { t: [['market/g', '  All\u0000 \n\u202egames\ud800 ', 9e9], ['pdf-reader', '', 2.5]], a: [['market/g', 'com.x_1.Y', '\ud83d\udc68\u200d\ud83d\udc69 ' + 'n'.repeat(400), 9e9], ['market/g', 'com.x2', null, 1]] });
  assert.deepEqual(rows('used').slice(2).map((r) => [r.type, r.name, r.clicks]), [['market/g', 'All games', 2000], ['pdf-reader', 'pdf-reader', 0]]);
  assert.deepEqual(rows('opened').map((r) => [r.app, r.title.length, r.title.slice(0, 7), r.n]), [['com.x2', 6, 'com.x2', 1], ['com.x_1.Y', 122, '\ud83d\udc68\u200d\ud83d\udc69 n', 200]]);
  // one batch: 40 types and 60 apps at most; one person and day: about 3,000 rows
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  await at('2026-12-25T06:00:00Z', { t: many(50, (i) => ['t' + i, 'T', 1]), a: many(70, (i) => ['gallery', 'com.a' + i, 'T', 1]) });
  assert.deepEqual(['used', 'opened'].map((t) => rows(t).filter((r) => r.day === '2026-12-25').length), [40, 60]);
  await env.DB.batch(many(3000, (i) => env.DB.prepare("INSERT INTO opened VALUES ('2026-12-26', 'a@example.com', 'gallery', ?, 'T', 1, 1)").bind('com.b' + i)));
  await at('2026-12-26T06:00:00Z', { t: [['gallery', 'Gallery', 1]], a: [] });
  await at('2026-12-26T06:00:00Z', { t: [['gallery', 'Gallery', 1]], a: [] });
  assert.deepEqual(rows('used').filter((r) => r.day === '2026-12-26').map((r) => r.clicks), [1]);
  // the timer takes away what is older than a year
  await worker.scheduled({}, env, null, Date.parse('2027-12-24T06:00:00Z'));
  assert.deepEqual([...new Set(rows('used').map((r) => r.day))], ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']);
  assert.equal((await get('/logins/use.json?day=2026-12-24', owner))[1].apps.length, 2);
});
