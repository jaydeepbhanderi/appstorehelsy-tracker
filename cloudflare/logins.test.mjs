// The "Logins" program (logins.mjs) without Cloudflare: made-up tokens with a key of our own, a made-up login record,
// and a table in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import worker, { TEMP, addAsk, addUse, companyList, copyLogins, signedIn } from './logins.mjs';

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
  const post = (path) => (who, x, o = {}) => get(path, { ...who, origin: 'https://panel.example', ...o }, 'POST', typeof x === 'string' ? x : JSON.stringify(x));
  return { w, env, get, use: post('/logins/use'), want: post('/logins/ask'), reply: post('/logins/answer') };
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
  assert.deepEqual((await get('/logins.json?me', owner)).slice(0, 2), [200, { owner: true, asks: 0 }]);
  assert.deepEqual((await get('/logins.json?me=1', friend)).slice(0, 2), [200, { owner: false, asks: 0 }]);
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
  const at = (iso, x) => addUse(JSON.parse(JSON.stringify(x)), env, 'a@example.com', Date.parse(iso));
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

test('topic requests: anyone signed in asks; the owner sees who asked for what, others see only their own, without an email', { skip: !DatabaseSync }, async () => {
  const { get, want, reply } = setup();
  const owner = { 'cf-access-jwt-assertion': await token() };
  const [a, b] = await Promise.all(['Friend@example.com', 'other@example.com'].map(async (email) => ({ 'cf-access-jwt-assertion': await token({ email }) })));
  const [s1, r1] = await want(a, { name: ' PDF   reader ', note: 'open and\nsign PDF files', email: 'owner@example.com', st: 1 });
  assert.deepEqual([s1, r1.ok, /^[0-9a-f-]{36}$/.test(r1.id)], [200, true, true]);
  await want(b, { name: 'Compass' });
  const [status, x, res] = await get('/logins/asks.json', owner);
  assert.deepEqual([status, res.headers.get('cache-control')], [200, 'no-store']);
  assert.deepEqual(x.rows.map((r) => r.slice(2)).sort(), [['friend@example.com', 'PDF reader', 'open and sign PDF files', 0, 0, ''], ['other@example.com', 'Compass', '', 0, 0, '']]);
  assert.ok(x.rows.every((r) => r[1] >= NOW && r[1] <= Date.now()));
  // the others: their own, and no address at all
  assert.deepEqual((await get('/logins/asks.json', a))[1].rows.map((r) => r.slice(2)), [['', 'PDF reader', 'open and sign PDF files', 0, 0, '']]);
  assert.doesNotMatch(JSON.stringify((await get('/logins/asks.json', b))[1]), /@|PDF/);
  assert.equal((await get('/logins/asks.json'))[0], 403);
  // how many wait for the owner; how many somebody made
  const me = async (h) => (await get('/logins.json?me', h))[1];
  assert.deepEqual([await me(owner), await me(a), await me({})], [{ owner: true, asks: 2 }, { owner: false, asks: 1 }, { owner: false }]);
  // the answer: seen by the person who asked; it can be taken back
  assert.deepEqual((await reply(owner, { id: r1.id, st: 1, topic: 'pdf-reader' })).slice(0, 2), [200, { ok: true }]);
  const mine = async () => (await get('/logins/asks.json', a))[1].rows[0].slice(5);
  const [st, t1, topic] = await mine();
  assert.deepEqual([st, t1 >= NOW, topic, (await me(owner)).asks], [1, true, 'pdf-reader', 2]); // (being added: still counted)
  assert.equal((await get('/logins/asks.json', owner))[1].rows[0][3], 'Compass'); // the ones that wait come first
  await reply(owner, { id: r1.id, st: 2, topic: 'pdf-reader' });
  assert.deepEqual([(await mine()).filter((v, i) => i !== 1), (await me(owner)).asks], [[2, ''], 1]);
  await reply(owner, { id: r1.id, st: 0 });
  assert.deepEqual([await mine(), (await me(owner)).asks], [[0, 0, ''], 2]);
  // only the owner answers
  for (const h of [a, b, {}]) assert.equal((await reply(h, { id: r1.id, st: 2 }))[0], 403);
  assert.equal((await reply(owner, { id: 'x', st: 2 }))[0], 404);
  for (const bad of ['', 'null', '[]', { id: r1.id }, { id: r1.id, st: 3 }, { id: r1.id, st: '1' }, { id: [r1.id], st: 1 }]) assert.equal((await reply(owner, bad))[0], 400);
  await reply(owner, { id: r1.id, st: 1, topic: '"><b>' });
  assert.deepEqual((await mine()).filter((v, i) => i !== 1), [1, '']);
});

test('topic requests: only from the panel\'s page; a real name; each one waits once; one person cannot fill the table; kept for a year', { skip: !DatabaseSync }, async () => {
  const { env, get, want, reply } = setup();
  const owner = { 'cf-access-jwt-assertion': await token() };
  const a = { 'cf-access-jwt-assertion': await token({ email: 'a@example.com' }) };
  const rows = () => env.DB.prepare('SELECT * FROM asks ORDER BY t, name').all().results.map((r) => ({ ...r }));
  assert.equal((await want({}, { name: 'Compass' }))[0], 403);
  for (const origin of ['https://evil.example', 'null', '']) assert.deepEqual([(await want(a, { name: 'Compass' }, { origin }))[0], (await reply(owner, { id: 'x', st: 1 }, { origin }))[0]], [403, 403]);
  assert.deepEqual([(await get('/logins/ask', a))[0], (await get('/logins/answer', owner))[0], (await get('/logins/asks.json', a, 'POST'))[0], (await get('/logins/asks', a))[0]], [405, 405, 405, 404]);
  for (const x of ['', 'not json', 'null', '[]', {}, { name: 7 }, { name: ['Compass'] }, { name: 'x' }, { name: '  ' }, { name: '?!' }, { name: 'a, b' }, { name: '<b>Compass</b>' }, { name: 'n'.repeat(41) }, { name: 'n'.repeat(4e4) }]) {
    const [no, r] = await want(a, x);
    assert.deepEqual([no, r.why], [400, 'name'], JSON.stringify(x).slice(0, 30));
  }
  assert.equal(rows().length, 0);
  // any language; the note is one line of at most 300 characters, without control and direction marks
  assert.equal((await want(a, { name: 'ગેલેરી (Gallery)', note: '\u202e<i>x</i>\u0000 ' + 'n'.repeat(900) }))[0], 200);
  assert.deepEqual([rows()[0].name, rows()[0].note.length, rows()[0].note.slice(0, 11)], ['ગેલેરી (Gallery)', 300, '<i>x</i> nn']);
  assert.equal((await want(a, { name: 'Compass', note: { x: 1 } }))[0], 200);
  assert.deepEqual((await want(a, { name: 'compass' })).slice(0, 2), [409, { error: 'this one is waiting already', why: 'again' }]);
  for (let i = 0; i < 8; i++) assert.equal((await want(a, { name: 'Topic ' + i }))[0], 200);
  assert.deepEqual((await want(a, { name: 'One more' })).slice(0, 2), [429, { error: 'too many requests', why: 'many' }]); // 10 wait
  assert.equal((await want({ 'cf-access-jwt-assertion': await token({ email: 'b@example.com' }) }, { name: 'Compass' }))[0], 200); // somebody else can
  // answered: the same one can be asked for again, up to 20 a day
  for (const r of rows()) await reply(owner, { id: r.id, st: 2 });
  for (let i = 0; i < 10; i++) assert.equal((await want(a, { name: 'Topic ' + i }))[0], 200);
  for (const r of rows()) await reply(owner, { id: r.id, st: 2 });
  assert.equal((await want(a, { name: 'One more' }))[0], 429);
  assert.equal((await addAsk({ name: 'One more' }, env, 'a@example.com', Date.now() + 864e5)).status, 200); // the next day
  // the timer takes away what is older than a year
  const n = rows().length;
  await worker.scheduled({}, env, null, Date.now() + 300 * 864e5);
  assert.equal(rows().length, n);
  await worker.scheduled({}, env, null, Date.now() + 366.5 * 864e5);
  assert.deepEqual(rows().map((r) => r.name), ['One more']);
});

test('who the owner is does not depend on the topic requests: without their table the answer has no number', { skip: !DatabaseSync }, async () => {
  const { env, get } = setup();
  await env.DB.batch([env.DB.prepare('DROP TABLE asks')]);
  assert.deepEqual((await get('/logins.json?me', { 'cf-access-jwt-assertion': await token() })).slice(0, 2), [200, { owner: true }]);
  assert.deepEqual((await get('/logins.json?me', { 'cf-access-jwt-assertion': await token({ email: 'a@example.com' }) })).slice(0, 2), [200, { owner: false }]);
});

// ---- Companies (made-up ones; the tables as in the owner's tool, only the columns that are read)
test('companies: an app belongs to the company of its account, or to the one it was noted for; one of several has them all', () => {
  const { at, c, a, p } = companyList(
    [{ c: 7, n: ' Zebra  Labs ' }, { c: 2, n: 'acme' }, { c: 3, n: 'Bold 10' }, { c: 4, n: 'Bold 9' }, { c: 5, n: '' }, { c: 6, n: 'acme' }],
    [{ c: 7, k: 'Zed Apps' }, { c: 7, k: 'Zed Games' }, { c: 2, k: 'Acme Studio' }, { c: 3, k: 'Acme Studio' }, { c: 6, k: 'Acme Two' }, { c: 5, k: 'Nobody' }, { c: 99, k: 'Gone' }, { c: 2, k: null }],
    [{ c: 7, k: 'com.zed.one', d: 'Zed Apps' }, { c: 7, k: 'com.waits', d: 'Waits Inc' }, { c: 2, k: 'com.acme', d: 'Acme Studio' }, { c: 3, k: 'com.acme', d: 'Acme Studio' }, { c: 3, k: 'com.both', d: 'Acme Studio' }, { c: 4, k: 'com.moved', d: 'Zed Games' }, { c: 7, k: 'com.nodev', d: null }],
    5
  );
  assert.deepEqual([at, c], [5, ['acme', 'Bold 9', 'Bold 10', 'Zebra Labs']]);
  assert.deepEqual(a, { 'Zed Apps': 3, 'Zed Games': 3, 'Acme Studio': [0, 2], 'Acme Two': 0 });
  // (only the apps that their developer's name does not tell, or tells otherwise)
  assert.deepEqual(p, { 'com.waits': 3, 'com.both': 2, 'com.moved': 1, 'com.nodev': 3 });
});

test('companies: for anyone signed in, from the owner\'s tool at most once an hour, only read; the last list stays when it fails', { skip: !DatabaseSync }, async () => {
  const { env, get } = setup();
  const friend = { 'cf-access-jwt-assertion': await token({ email: 'friend@example.com' }) };
  assert.equal((await get('/logins/companies.json', friend))[0], 404); // no such tool
  const tool = new DatabaseSync(':memory:');
  tool.exec(`CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE accounts (company_id INTEGER, name TEXT, approved INTEGER, found_via TEXT, email TEXT);
    CREATE TABLE apps (company_id INTEGER, pkg TEXT, account_name TEXT);
    INSERT INTO companies VALUES (1, 'Acme'), (2, 'Bold'), (3, '${TEMP} – Newcomer Ltd');
    INSERT INTO accounts VALUES (1, 'Acme Studio', 1, 'ads', 'secret@example.com'), (1, 'Waiting Ads', 0, 'ads', ''), (1, 'Waiting Play', 0, 'play', ''), (2, 'Left Out', -1, 'play', ''), (2, 'Bold Apps', 1, 'play', '');
    INSERT INTO apps VALUES (3, 'n.app', NULL), (1, 'a.studio', 'Acme Studio'), (1, 'a.ads', 'Waiting Ads'), (1, 'a.play', 'Waiting Play'), (2, 'b.left', 'Left Out'), (2, 'b.none', 'No Such Account');`);
  let asked = 0, down = false;
  env.COMPANIES = {
    prepare: (sql) => { assert.match(sql, /^SELECT /); assert.doesNotMatch(sql, /;|email/); return sql; },
    batch: async (l) => { asked++; if (down) throw new Error('D1_ERROR'); return l.map((sql) => ({ results: tool.prepare(sql).all() })); },
  };
  assert.equal((await get('/logins/companies.json'))[0], 403);
  assert.equal((await get('/logins/companies.json', friend, 'POST'))[0], 405);
  assert.equal(asked, 0);
  const [status, x, res] = await get('/logins/companies.json', friend);
  assert.equal(status, 200);
  assert.ok(Math.abs(x.at - Date.now()) < 5000);
  // (the entry that read.mjs makes for a short time is no company of the list)
  assert.deepEqual([x.c, x.a, x.p], [['Acme', 'Bold'], { 'Acme Studio': 0, 'Bold Apps': 1 }, { 'a.play': 0, 'b.none': 1 }]);
  assert.doesNotMatch(JSON.stringify(x), /secret/);
  assert.match(res.headers.get('cache-control'), /^private, max-age=86400$/);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  // asked again within the hour: the copy
  tool.exec("UPDATE companies SET name = 'Acme Group' WHERE id = 1");
  assert.deepEqual((await get('/logins/companies.json', friend))[1], x);
  assert.equal(asked, 1);
  // an hour later: the new name; and when the tool does not answer, the last list
  const old = () => env.DB.prepare("UPDATE kept SET t = t - 3600001").all();
  old();
  assert.deepEqual((await get('/logins/companies.json', friend))[1].c, ['Acme Group', 'Bold']);
  old();
  down = true;
  const [s2, y] = await get('/logins/companies.json', friend);
  assert.deepEqual([s2, y.c, asked], [200, ['Acme Group', 'Bold'], 3]);
  env.DB.prepare('DELETE FROM kept').all();
  assert.equal((await get('/logins/companies.json', friend))[0], 502);
  // the timer has it ready: nobody waits for the tool; and one that does not answer does not stop the timer
  down = false;
  await worker.scheduled({}, env);
  const n = asked;
  assert.deepEqual([(await get('/logins/companies.json', friend))[1].c, asked], [['Acme Group', 'Bold'], n]);
  await worker.scheduled({}, env);
  assert.equal(asked, n); // not over an hour old yet
  old();
  down = true;
  await worker.scheduled({}, env);
  assert.deepEqual([(await get('/logins/companies.json', friend))[1].c, asked], [['Acme Group', 'Bold'], n + 2]);
});
