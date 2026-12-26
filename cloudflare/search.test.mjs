// The Search program (search.mjs) without Cloudflare and without Google Play: a made-up Google Play with a few apps, made-up
// logins with a key of our own, and tables in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import worker, { COUNTRIES, countApp, dueAfter, row, wordsOf } from './search.mjs';
import { link, some as ads, world } from './testing.mjs';
import { DAY, dayOf, detailsCall, listingOf, plain } from '../scripts/play.mjs';

const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
const need = { skip: !DatabaseSync };
const HOUR = 36e5;
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const ours = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', ours.publicKey)), kid: 'k1' };
async function token(now, email = 'friend@example.com') {
  const p = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'https://team.example', aud: ['panel-app'], email, nbf: now / 1000 - 60, exp: now / 1000 + 9e6 })}`;
  return `${p}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', ours.privateKey, Buffer.from(p))).toString('base64url')}`;
}
const TABLES = /SEARCH_TABLES = """([^]*?)"""/.exec(fs.readFileSync(new URL('deploy.py', import.meta.url), 'utf8'))[1]; // the real ones
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(TABLES);
  const st = (sql, args = []) => ({
    bind: (...a) => st(sql, a),
    first: async (c) => { const r = db.prepare(sql).get(...args); return r ? (c ? r[c] : r) : null; },
    all: async () => (/^SELECT/.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
    run: async () => (db.prepare(sql).run(...args), {}),
  });
  return { prepare: (sql) => st(sql), batch: async (list) => { const out = []; for (const x of list) out.push(await x.all()); return out; }, db };
}

// ---- A Google Play of our own: apps { id: { t, n, dev, acc, only: [countries] } }, searches { words: { cc: [ids] } }
const words = (o) => Object.fromEntries(Object.entries(o).map(([q, l]) => [q, Array.isArray(l) ? Object.fromEntries(COUNTRIES.map((c) => [c, l])) : l]));
function play({ apps = {}, searches = {}, suggest = [], names = true } = {}) {
  const w = { apps, searches: words(searches), suggest, asked: [], down: null, badCc: null };
  const shown = (id, cc) => w.apps[id] && (!w.apps[id].only || w.apps[id].only.includes(cc));
  const pages = new Map(); // token -> the rest of a list
  const token1 = (rest) => { const t = 'T'.repeat(80) + pages.size; pages.set(t, rest); return t; };
  const more = (rest) => (rest.length ? [null, token1(rest)] : null);
  const details = (id) => {
    const a = w.apps[id];
    const d = [];
    d[0] = [a.t]; // 1 title
    if (a.rel) d[10] = [null, [Date.parse(a.rel) / 1000]]; // 11
    d[13] = [null, null, a.n]; // 14
    const rest = { 52: [[null, a.s ?? 4.25], null, [null, a.r ?? 10]], 69: [a.dev || 'Dev', [], String(a.acc || 1)], 80: [[[a.g || 'Tools', null, a.c || 'TOOLS']]], 96: [[null, null, null, [null, null, 'https://play-lh.googleusercontent.com/ic-' + id]]], 146: [[null, [Date.parse(a.upd || '2026-12-01') / 1000]]] };
    if (a.home) rest[70] = [['https://dev.example'], ['mail@dev.example'], null, null, ['Legal Name', ['mail@dev.example'], [a.home], '+10 000 000']];
    if (a.ls) Object.assign(rest, { 73: [[null, a.ls.d]], 74: [[null, a.ls.s]], 79: [[[null, 2, [1920, 1080], [null, null, 'https://play-lh.googleusercontent.com/shot1']], [null, 2, [10, 10], [null, null, 'https://evil.example/x.png']]]], 97: [[null, 2, [500, 1024], [null, null, 'https://play-lh.googleusercontent.com/banner']]], 141: [[['1.2.3']]], 145: a.ls.w ? [null, [null, a.ls.w]] : null });
    d[60] = rest;
    return [null, [null, null, d]];
  };
  const reply = {
    // a search: 50 apps, then a token for the rest
    lGYRle: (c, cc) => {
      const l = (w.searches[c[0][2][0]]?.[cc] || []).filter((id) => shown(id, cc));
      if (!l.length) return [[null, []]];
      const s = [];
      s[22] = [l.slice(0, 50).map((id) => [[[id, 7]]]), [null, null, null, more(l.slice(50))]];
      return [[null, [[null], s]]];
    },
    qnKhOb: (c) => {
      const l = pages.get(c[0][3]) || [];
      const m = [l.slice(0, 100).map((id) => { const x = []; x[12] = [id, 7]; return x; })];
      m[7] = more(l.slice(100));
      return [[m]];
    },
    // an account, by its number and by its name
    MRTdke: (c, cc) => {
      const l = Object.keys(w.apps).filter((id) => String(w.apps[id].acc) === String(c[2][3][0]) && shown(id, cc) && !w.apps[id].hidden);
      const s = [];
      s[21] = [l.slice(0, 50).map((id) => [[id, 7]]), [null, null, null, more(l.slice(50))]];
      return [[null, [null, s].filter((x) => l.length || !x)]];
    },
    IRWBmd: (c, cc) => {
      const l = names ? Object.keys(w.apps).filter((id) => 'pub:' + (w.apps[id].dev || 'Dev') === c[0][2][0] && shown(id, cc)) : [];
      const s = [];
      s[22] = [l.slice(0, 50).map((id) => [[[id, 7]]]), [null, null, null, more(l.slice(50))]];
      return [[null, [s]]];
    },
    Ws7gDc: (c, cc) => {
      // (Google answers a call for "What's new" only with its mark)
      if (c[2][0].includes(145)) assert.deepEqual(c[3], [[...Array(22).fill(null), [1]]]);
      return shown(c[5][0][0], cc) ? details(c[5][0][0]) : null;
    },
    IJ4APc: () => [[w.suggest.map((s) => [s])]],
  };
  w.fetch = async (url, o) => {
    const u = new URL(url);
    if (u.href === 'https://team.example/cdn-cgi/access/certs') return Response.json({ keys: [jwk] });
    // the panel's topics
    if (u.hostname === 'raw.githubusercontent.com') return w.topics ? Response.json(w.topics) : new Response('no', { status: 404 });
    assert.equal(u.origin + u.pathname, 'https://play.google.com/_/PlayStoreUi/data/batchexecute');
    const [id, cc] = [u.searchParams.get('rpcids'), u.searchParams.get('gl')];
    const calls = JSON.parse(new URLSearchParams(o.body).get('f.req'))[0];
    w.asked.push([id, cc, calls.length]);
    if (w.down || w.badCc === cc) return new Response('no', { status: w.down || 500 });
    return new Response(")]}'\n\n" + JSON.stringify(calls.map(([r, c, , n]) => { const x = reply[r](JSON.parse(c), cc); return ['wrb.fr', r, x ? JSON.stringify(x) : null, null, null, null, n]; })) + '\n');
  };
  return w;
}
const logs = [];
console.log = console.error = (...a) => logs.push(a.join(' '));
const setup = (o) => {
  const w = play(o);
  globalThis.fetch = w.fetch;
  const env = { TEAM: 'team.example', AUD: 'panel-app', HOST: 'panel.example', DB: d1() };
  const real = Date.now;
  let t = Date.UTC(2026, 11, 23, 6, 0);
  const clock = (h) => (t += h * HOUR);
  const get = async (path, headers) => {
    const later = [];
    Date.now = () => t;
    try {
      const r = await worker.fetch(new Request('https://panel.example' + path, { headers: headers ?? { 'cf-access-jwt-assertion': await token(t), 'sec-fetch-site': 'same-origin' } }), env, { waitUntil: (p) => later.push(p) });
      await Promise.all(later);
      return [r.status, await r.json(), r];
    } finally {
      Date.now = real;
    }
  };
  const timer = async () => {
    const later = [];
    await worker.scheduled({}, env, { waitUntil: (p) => later.push(p) }, t);
    await Promise.all(later);
  };
  const q = (sql, ...a) => env.DB.db.prepare(sql).all(...a);
  return { w, env, get, clock, timer, q, now: () => t };
};
const some = (n, o = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`app.nr${i}`, { t: `App ${i}`, n: 1000 * (i + 1), ...o }]));

test('words: small letters, one space, no control or direction marks, at most 80; nothing without a letter or digit', () => {
  assert.equal(wordsOf('  Photo \n EDITOR\u202e '), 'photo editor');
  assert.equal(wordsOf('ગુજરાતી કેલેન્ડર'), 'ગુજરાતી કેલેન્ડર');
  assert.equal(wordsOf('x'.repeat(200)).length, 80);
  for (const s of ['', '  ', '!!', '\u0000', null, undefined]) assert.equal(wordsOf(s), '');
});

test('the next count: in the night, when Google has added the installs of the day (00:30 UTC)', () => {
  const at = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);
  for (const [t, due] of [[at(23, 0, 10), at(23, 0, 30)], [at(23, 0, 30), at(24, 0, 30)], [at(23, 6), at(24, 0, 30)], [at(23, 14), at(24, 0, 30)], [at(23, 23), at(24, 0, 30)]]) assert.equal(dueAfter(t), due);
});

test('only signed-in people, only from the panel\'s page, only readable questions', need, async () => {
  const { w, get } = setup({ apps: some(2), searches: { a: ['app.nr0'] } });
  assert.deepEqual((await get('/search/q.json?q=a', {})).slice(0, 2), [403, { error: 'login' }]);
  assert.deepEqual((await get('/search/q.json?q=a', { 'sec-fetch-site': 'cross-site' })).slice(0, 2), [403, { error: 'other' }]);
  for (const [path, status, error] of [
    ['/search/q.json', 400, 'words'],
    ['/search/q.json?q=%3F%3F', 400, 'words'],
    ['/search/q.json?q=a&cc=zz', 400, 'country'],
    ['/search/app.json?id=1;drop', 400, 'id'],
    ['/search/app.json', 400, 'id'],
    ['/search/dev.json?id=12x', 400, 'id'],
    ['/search/dev.json', 400, 'id'],
    ['/search/other.json', 404, 'path'],
  ])
    assert.deepEqual((await get(path)).slice(0, 2), [status, { error }], path);
  assert.equal(w.asked.length, 0); // Google Play was not asked for any of them
  const [s, , r] = await get('/search/q.json?q=a');
  assert.equal(s, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('a worldwide search: four countries together, all pages, places, apps of one country only, suggestions', need, async () => {
  const apps = { ...some(260), 'only.in': { t: 'Only in India', n: 5, only: ['in'] } };
  const all = Object.keys(some(260));
  const { w, get, q } = setup({ apps, searches: { gallery: { us: all, in: ['only.in', 'app.nr3', 'app.nr0'], br: ['app.nr0'], id: ['gone.app'] } }, suggest: ['gallery', 'Gallery Vault', 'gallery lock'] });
  const [s, x] = await get('/search/q.json?q=Gallery');
  assert.equal(s, 200);
  assert.deepEqual([x.q, x.cc, x.ccs, x.old, x.sug], ['gallery', '', ['us', 'in', 'br', 'id'], undefined, ['gallery vault', 'gallery lock']]);
  assert.equal(x.apps.length, 261); // 260 = 50 + 100 + 100 + 10, and one only in India (gone.app is not on Google Play)
  const by = Object.fromEntries(x.apps.map((a) => [a.id, a]));
  assert.equal(by['app.nr0'].p, 'us1 in3 br1');
  assert.equal(by['only.in'].p, 'in1');
  assert.deepEqual([by['app.nr0'].t, by['app.nr0'].n, by['app.nr0'].acc, by['app.nr0'].s, by['app.nr0'].ic], ['App 0', 1000, '1', 4.3, 'ic-app.nr0']);
  assert.equal(by['app.nr0'].d, undefined); // no daily number yet
  assert.equal(JSON.parse(q("SELECT v FROM apps WHERE id = 'only.in'")[0].v).cc, 'in');
  // every request has at most 100 apps
  assert.ok(w.asked.filter(([r]) => r === 'Ws7gDc').every(([, , n]) => n <= 100));
  assert.ok(!logs.join('\n').includes('gallery')); // the words are not logged
});

test('kept 24 hours, then asked again; when Google does not answer: the older list, marked; removed after three days', need, async () => {
  const { w, get, clock, timer, q } = setup({ apps: some(3), searches: { a: ['app.nr0', 'app.nr1'] } });
  const [, one] = await get('/search/q.json?q=a');
  const asked = w.asked.length;
  clock(23);
  w.searches.a.us = ['app.nr2'];
  const [, two] = await get('/search/q.json?q=A');
  assert.equal(w.asked.length, asked);
  assert.deepEqual(two, one);
  clock(2);
  w.down = 500;
  const [s, three] = await get('/search/q.json?q=a');
  assert.deepEqual([s, three.old, three.at, three.apps.length], [200, 1, one.at, 2]);
  assert.deepEqual((await get('/search/q.json?q=b')).slice(0, 2), [502, { error: 'google' }]);
  w.down = null;
  const [, four] = await get('/search/q.json?q=a');
  assert.equal(four.old, undefined);
  assert.equal(four.apps[0].id, 'app.nr2');
  clock(3 * 24 + 1 / 60);
  await timer();
  assert.equal(q("SELECT COUNT(*) AS n FROM lists WHERE k LIKE 'q|%'")[0].n, 0);
  assert.equal(q('SELECT COUNT(*) AS n FROM apps')[0].n, 3); // the apps stay followed
});

test('one of the four countries does not answer: the list of the others, with a note', need, async () => {
  const { w, get } = setup({ apps: some(3), searches: { a: ['app.nr0'] } });
  w.badCc = 'br';
  const [s, x] = await get('/search/q.json?q=a');
  assert.deepEqual([s, x.no, x.apps.length], [200, ['br'], 1]);
});

test('Google asks to slow down: nothing is asked for five minutes', need, async () => {
  const { w, get, clock } = setup({ apps: some(3), searches: { a: ['app.nr0'] } });
  w.down = 429;
  assert.deepEqual((await get('/search/q.json?q=a')).slice(0, 2), [503, { error: 'busy' }]);
  w.down = null;
  const n = w.asked.length;
  clock(4 / 60);
  assert.deepEqual((await get('/search/q.json?q=a')).slice(0, 2), [503, { error: 'busy' }]);
  assert.equal(w.asked.length, n);
  clock(2 / 60);
  assert.equal((await get('/search/q.json?q=a'))[0], 200);
});

test('at most 400 new lists an hour', need, async () => {
  const { env, get, now } = setup({ apps: some(1), searches: { a: ['app.nr0'], b: ['app.nr0'] } });
  await get('/search/q.json?q=b');
  for (let i = 0; i < 400; i++) env.DB.db.prepare('INSERT INTO lists VALUES (?, ?, ?)').run('q|ww|x' + i, now() - 1000, '{}');
  assert.deepEqual((await get('/search/q.json?q=a')).slice(0, 2), [429, { error: 'many' }]);
  assert.equal((await get('/search/q.json?q=b'))[0], 200); // a kept one still opens
});

test('daily installs: counted every night after 00:30 UTC, exact from the next day on; late apps are asked for again', need, async () => {
  const { w, get, clock, timer } = setup({ apps: { 'x.y': { t: 'X', n: 1000, rel: '2020-01-01' }, 'new.app': { t: 'New', n: 900, rel: '2026-12-13', upd: '2026-12-20' } }, searches: { a: ['x.y', 'new.app'] } });
  const now = async () => Object.fromEntries((await get('/search/q.json?q=a'))[1].apps.map((a) => [a.id, a]));
  let x = await now(); // 23 Dec 06:00 UTC = the counts of the 22nd
  assert.deepEqual([x['x.y'].d, x['new.app'].d, x['new.app'].e], [undefined, 100, 1]); // new app: 900 in 9 days, an estimate
  await timer();
  w.apps['x.y'].n = 1500; // Google's update of the 23rd
  w.apps['new.app'].n = 1300;
  clock(8); // 14:00 UTC: Google is updating, the timer waits
  let n = w.asked.length;
  await timer();
  assert.equal(w.asked.length, n);
  clock(4.1); // 18:06: not yet either (many apps have their installs of the day later)
  await timer();
  assert.equal(w.asked.length, n);
  clock(6.5); // 00:36
  await timer();
  assert.ok(w.asked.length > n);
  x = await now();
  assert.deepEqual([x['x.y'].d, x['x.y'].n, x['new.app'].d, x['new.app'].e], [500, 1500, 400, undefined]);
  n = w.asked.filter(([r]) => r === 'Ws7gDc').length;
  clock(1);
  await timer(); // once a day
  assert.equal(w.asked.filter(([r]) => r === 'Ws7gDc').length, n);
  w.apps['x.y'].n = 1950;
  w.apps['new.app'].n = 1700;
  clock(23);
  await timer();
  x = await now();
  assert.deepEqual([x['x.y'].d, x['x.y'].n], [475, 1950]); // average of its days: 500 and 450
  const [, one] = await get('/search/app.json?id=x.y');
  assert.deepEqual(one.h, { since: '2026-12-22', d0: '2026-12-23', v: [500, 450] });
  // the third night Google has added only a small part when the app is counted: asked for again 3 hours later, that day only
  w.apps['x.y'].n = 1953;
  w.apps['new.app'].n = 2100;
  clock(24);
  await timer();
  x = await now();
  assert.deepEqual([x['x.y'].d, x['x.y'].n], [477, 1953]); // (that day is left out for now)
  const asked = () => w.asked.filter(([r]) => r === 'Ws7gDc').map(([, , k]) => k);
  n = asked().length;
  clock(1);
  await timer();
  assert.equal(asked().length, n);
  w.apps['x.y'].n = 2350;
  clock(2.1);
  await timer();
  assert.deepEqual(asked().slice(n), [1]);
  x = await now();
  assert.deepEqual([x['x.y'].d, x['x.y'].n], [450, 2350]); // 500, 450 and 400
  clock(3.1);
  await timer();
  assert.equal(asked().length, n + 1);
});

test('a first count while Google updates the counts is made again in the night; the night\'s count of a day stays', () => {
  const at = (d, h) => Date.UTC(2026, 11, d, h);
  const a = countApp({}, { t: 'X', n: 100 }, at(23, 14));
  countApp(a, { t: 'X', n: 130 }, at(24, 1));
  assert.deepEqual([a.l, a.n, a.i], [dayOf(at(23, 18)), 130, []]);
  countApp(a, { t: 'X', n: 135 }, at(24, 6)); // (a search later that morning: a part of the next day can be in it)
  assert.deepEqual([a.n, a.m], [130, 135]);
  countApp(a, { t: 'X', n: 170 }, at(24, 14)); // (some apps have their update of the day by then, others not)
  assert.deepEqual([a.n, a.m, a.i], [130, 170, []]);
  assert.equal(row('x.y', a, dayOf(at(24, 14))).n, 170); // the total on the page is the latest one
  countApp(a, { t: 'X', n: 175 }, at(24, 19));
  assert.deepEqual([a.n, a.i], [175, [45]]);
  countApp(a, { t: 'X', n: 180 }, at(25, 1)); // the evening's count of a search: made again in the night
  assert.deepEqual([a.n, a.i], [180, [50]]);
});

const known = (q, id) => { const [x] = q('SELECT v, due FROM apps WHERE id = ?', id); return x && { ...JSON.parse(x.v), due: x.due }; };
test('an app that leaves Google Play stays known: missing in 3 nights it counts as removed, then it is looked for once a week; back again', need, async () => {
  const { w, get, clock, timer, q, now } = setup({ apps: some(2, { rel: '2020-01-01' }), searches: { a: ['app.nr0', 'app.nr1'] } });
  const list = async () => Object.fromEntries((await get('/search/q.json?q=a'))[1].apps.map((a) => [a.id, a]));
  await list();
  clock(18.6); // 00:36
  w.apps['app.nr1'].n = 2500;
  await timer();
  const app = w.apps['app.nr1'];
  delete w.apps['app.nr1'];
  const asked = () => w.asked.filter(([r]) => r === 'Ws7gDc').length;
  clock(24);
  await timer();
  const first = now();
  assert.deepEqual([known(q, 'app.nr1').miss, known(q, 'app.nr1').gone, known(q, 'app.nr1').due], [1, first, dueAfter(first)]);
  let x = await list();
  assert.equal(x['app.nr1'], undefined); // a new list does not have it ...
  let [s, y] = await get('/search/app.json?id=app.nr1'); // ... its own page does, with its last numbers
  assert.deepEqual([s, y.app.gone, y.app.d, y.app.n, y.h.v, y.ls], [200, { at: first }, 500, 2500, [500], null]);
  assert.equal(known(q, 'app.nr1').miss, 1); // (the same day: no second check)
  clock(24);
  await timer();
  const n = asked();
  clock(24);
  await timer(); // the third night: looked for in all countries first
  assert.ok(asked() - n >= COUNTRIES.length);
  assert.deepEqual([known(q, 'app.nr1').miss, known(q, 'app.nr1').due], [3, now() + 7 * DAY]);
  [s, y] = await get('/search/app.json?id=app.nr1');
  assert.deepEqual([s, y.app.gone], [200, { at: first, sure: 1 }]);
  assert.equal(JSON.parse(q("SELECT v FROM meta WHERE k = 'count'")[0].v).gone, 1);
  for (let i = 0; i < 6; i++) {
    clock(24);
    await timer();
  }
  assert.equal(known(q, 'app.nr1').miss, 3); // (not looked for in that week)
  w.apps['app.nr1'] = { ...app, n: 2600 };
  clock(2 * 24);
  await timer();
  const back = known(q, 'app.nr1');
  assert.deepEqual([back.miss, back.gone, back.mt, back.m], [undefined, undefined, undefined, 2600]);
});

test('missing in its own country and the big ones, but on Google Play elsewhere: not removed', need, async () => {
  const { w, get, clock, timer, q } = setup({ apps: some(1, { only: ['us'] }), searches: { a: ['app.nr0'] } });
  await get('/search/q.json?q=a');
  w.apps['app.nr0'].only = ['kr'];
  clock(18.6);
  for (let i = 0; i < 3; i++) {
    await timer();
    clock(24);
  }
  assert.deepEqual([known(q, 'app.nr0').miss, known(q, 'app.nr0').gone, known(q, 'app.nr0').cc], [undefined, undefined, 'kr']);
});

test('trouble at Google is no news of removed apps', need, async () => {
  const apps = some(60);
  const { w, get, clock, timer, q } = setup({ apps, searches: { a: Object.keys(apps) } });
  await get('/search/q.json?q=a');
  w.apps = Object.fromEntries(Object.entries(apps).slice(0, 5)); // most apps have no answer
  clock(18.6);
  await assert.rejects(timer(), /counting: only 5 of 60 apps/);
  assert.equal(q("SELECT COUNT(*) AS n FROM apps WHERE json_extract(v, '$.miss') IS NOT NULL")[0].n, 0);
  w.apps = apps;
  clock(0.1);
  await timer();
  assert.equal(JSON.parse(q("SELECT v FROM meta WHERE k = 'count'")[0].v).got, 60);
});

test('no list shows an app for 60 days: counted once a month; shown again: every night', need, async () => {
  const { w, get, clock, timer, q, now } = setup({ apps: some(1), searches: { a: ['app.nr0'] } });
  await get('/search/q.json?q=a');
  clock(18.6);
  await timer();
  clock(61 * 24);
  await timer();
  assert.equal(known(q, 'app.nr0').due, now() + 30 * DAY);
  const n = w.asked.length;
  clock(24);
  await timer();
  assert.ok(w.asked.slice(n).every(([, cc]) => cc === 'in')); // (only the small search of its own)
  await get('/search/app.json?id=app.nr0');
  assert.equal(known(q, 'app.nr0').due, dueAfter(now()));
});

test('an account: by its number and its name, in three countries, only its own apps', need, async () => {
  const apps = { ...some(120, { dev: 'Big Studio', acc: 77 }), 'big.india': { t: 'India', n: 1, dev: 'Big Studio', acc: 77, only: ['in'] }, 'big.hidden': { t: 'Hidden', n: 1, dev: 'Big Studio', acc: 77, hidden: 1 }, 'same.name': { t: 'Another account', n: 1, dev: 'Big Studio', acc: 78 }, 'small.one': { t: 'One', n: 1, dev: 'Small', acc: 5 } };
  const { w, get } = setup({ apps });
  const [s, x] = await get('/search/dev.json?id=77');
  assert.deepEqual([s, x.id, x.name, x.apps.length], [200, '77', 'Big Studio', 122]);
  assert.ok(x.apps.some((a) => a.id === 'big.india') && x.apps.some((a) => a.id === 'big.hidden') && !x.apps.some((a) => a.id === 'same.name'));
  const n = w.asked.length;
  assert.deepEqual((await get('/search/dev.json?id=77'))[1], x); // kept
  assert.deepEqual((await get('/search/dev.json?app=app.nr3'))[1], x); // the account of one of its apps
  assert.equal(w.asked.length, n);
  assert.deepEqual((await get('/search/dev.json?app=small.one'))[1].apps.map((a) => a.id), ['small.one']); // an app no list had yet
  assert.deepEqual((await get('/search/dev.json?id=999')).slice(0, 2), [404, { error: 'none' }]);
  assert.deepEqual((await get('/search/dev.json?app=no.such.app')).slice(0, 2), [404, { error: 'none' }]);
});

test('an account: its removed apps, an app that moved away, and one with no app left', need, async () => {
  const apps = { ...some(4, { dev: 'Studio', acc: 77, rel: '2021-01-01' }), 'other.one': { t: 'Other', n: 1, dev: 'Other', acc: 5 } };
  const { w, get, clock, timer, q, now } = setup({ apps });
  let [s, x] = await get('/search/dev.json?id=77');
  assert.deepEqual([s, x.apps.length, x.gone, x.since], [200, 4, [], '2026-12-23']); // the record begins today
  clock(25);
  delete w.apps['app.nr1'];
  Object.assign(w.apps['app.nr2'], { acc: 5, dev: 'Other' });
  w.apps['app.nr3'].hidden = 1; // left out of Google's list by number ...
  w.apps['app.nr3'].dev = 'Studio Two'; // ... and by name
  [s, x] = await get('/search/dev.json?id=77');
  assert.deepEqual([x.apps.map((a) => a.id), x.gone.map((a) => [a.id, a.n, a.gone])], [['app.nr0', 'app.nr3'], [['app.nr1', 2000, { at: now() }]]]);
  const first = now();
  assert.deepEqual((await get('/search/dev.json?id=77'))[1], x); // kept: the same answer from the tables
  assert.ok((await get('/search/dev.json?id=5'))[1].apps.some((a) => a.id === 'app.nr2'));
  clock(18); // 01:00
  for (let i = 0; i < 3; i++) {
    await timer();
    clock(24);
  }
  [s, x] = await get('/search/dev.json?id=77');
  assert.deepEqual([x.gone.map((a) => [a.id, a.gone]), x.since], [[['app.nr1', { at: first, sure: 1 }]], '2026-12-23']);
  // all apps gone: the account's page still tells what it had
  delete w.apps['app.nr0'];
  delete w.apps['app.nr3'];
  clock(25);
  [s, x] = await get('/search/dev.json?id=77');
  assert.deepEqual([s, x.name, x.apps, x.gone.map((a) => a.id).sort()], [200, 'Studio', [], ['app.nr0', 'app.nr1', 'app.nr3']]);
  assert.equal(x.gone[2].id, 'app.nr1'); // the latest first
  assert.equal((await get('/search/dev.json?app=app.nr1'))[1].id, '77');
});

test("the topics' apps are followed, and the accounts behind them read once a week", need, async () => {
  const apps = { ...some(3, { dev: 'Studio', acc: 77 }), 'other.one': { t: 'Other', n: 1, dev: 'Other', acc: 5 }, 'other.two': { t: 'Other 2', n: 1, dev: 'Other', acc: 5 } };
  const { w, clock, timer, q } = setup({ apps });
  await timer();
  assert.match(JSON.parse(q("SELECT v FROM meta WHERE k = 'topics'")[0].v).err, /HTTP 404/);
  w.topics = { 'app.nr0': { t: 'App 0' }, 'other.one': {}, 'gone.app': { missAt: 1 }, 'not an app': {} };
  clock(1.1); // (tried again after an hour)
  await timer();
  const { t, ...r } = JSON.parse(q("SELECT v FROM meta WHERE k = 'topics'")[0].v);
  assert.deepEqual(r, { apps: 2, added: 2, accounts: 2 });
  assert.deepEqual(q('SELECT id FROM apps ORDER BY id').map((x) => x.id), ['app.nr0', 'app.nr1', 'app.nr2', 'other.one', 'other.two']);
  let n = w.asked.length;
  clock(1);
  await timer();
  assert.equal(w.asked.length, n);
  apps['app.new'] = { t: 'New', n: 1, dev: 'Studio', acc: 77 };
  w.apps = apps;
  clock(7 * 24);
  await timer();
  assert.ok(q("SELECT id FROM apps WHERE id = 'app.new'").length);
});

test('one app: its listing without contact data, HTML as plain text, only Google\'s own pictures', need, async () => {
  const { w, get, clock, timer, q } = setup({ apps: { 'x.y': { t: 'X', n: 10, only: ['in'], ls: { s: 'Fast &amp; <b>free</b>', d: 'One<br>Two &#39;x&#39;<p>Three</p><script>alert(1)</script>', w: '- Faster &amp; smaller<br>- <i>Bug</i> fixes' } } } });
  const [s, x] = await get('/search/app.json?id=x.y');
  assert.equal(s, 200);
  assert.deepEqual(x.ls, { s: 'Fast & free', d: "One\nTwo 'x'Three\nalert(1)", sh: [['shot1', 1080, 1920]], fg: 'banner', vd: '', ver: '1.2.3', nw: '- Faster & smaller\n- Bug fixes', age: '' });
  assert.equal(x.app.t, 'X');
  const n = w.asked.length;
  await get('/search/app.json?id=x.y');
  assert.equal(w.asked.length, n);
  assert.deepEqual((await get('/search/app.json?id=no.such.app')).slice(0, 2), [404, { error: 'none' }]);
  // it leaves Google Play: its last listing stays, with its date, also when nobody opens it for months
  const at = x.at;
  delete w.apps['x.y'];
  clock(25);
  let y = (await get('/search/app.json?id=x.y'))[1];
  assert.deepEqual([y.app.gone, y.ls], [{ at: y.at }, { ...x.ls, at }]);
  clock(25);
  y = (await get('/search/app.json?id=x.y'))[1];
  assert.equal(y.ls.at, at);
  clock(100 * 24 + 0.1 - 2);
  await timer();
  assert.equal(q("SELECT k FROM lists WHERE k = 'i|x.y'").length, 1);
});

test("the country of a developer's Play Console account: only the country, nothing else of the address", need, async () => {
  const { w, get, q, clock, timer } = setup({ apps: { 'a.sg': { t: 'A', n: 10, acc: 7, home: '1 Example Road\n#01-01\nSingapore 068896' }, 'b.none': { t: 'B', n: 9, acc: 8 } }, searches: { word: ['a.sg', 'b.none'] } });
  const [, l] = await get('/search/q.json?q=word');
  assert.deepEqual(l.apps.map((x) => [x.id, x.dc]), [['a.sg', 'sg'], ['b.none', '']]);
  assert.equal((await get('/search/app.json?id=a.sg'))[1].app.dc, 'sg');
  assert.deepEqual((await get('/search/dev.json?id=7'))[1].apps.map((x) => x.dc), ['sg']);
  const kept = JSON.stringify([q('SELECT * FROM apps'), q('SELECT * FROM lists')]);
  assert.doesNotMatch(kept, /Example Road|068896|Legal Name|dev\.example|000 000/);
  // an answer without the address changes nothing of what is known; a move to another country does
  delete w.apps['a.sg'].home;
  clock(24);
  await timer();
  assert.equal(JSON.parse(q("SELECT v FROM apps WHERE id = 'a.sg'")[0].v).dc, 'sg');
  w.apps['a.sg'].home = 'Example Street 5\n1010 Wien\nAustria';
  clock(24);
  await timer();
  assert.equal(JSON.parse(q("SELECT v FROM apps WHERE id = 'a.sg'")[0].v).dc, 'at');
});
test('text of Google\'s HTML; a listing with nothing in it', () => {
  assert.equal(plain('a<br/>b&lt;i&gt; &unknown; &#x1F600; &#0;'), 'a\nb<i> &unknown; 😀');
  assert.deepEqual(listingOf([null, [null, null, [['X']]]]), { s: '', d: '', sh: [], fg: '', vd: '', ver: '', nw: '', age: '' });
  assert.equal(listingOf(null), null);
  assert.equal(JSON.parse(detailsCall('x.y'))[3], null); // the daily counts: without that mark
});

test('once a day a small search of its own says whether Google Play answers this program', need, async () => {
  const { w, clock, timer, q } = setup({ apps: some(60), searches: { gallery: Object.keys(some(60)) } });
  await timer();
  const last = () => JSON.parse(q("SELECT v FROM meta WHERE k = 'trial'")[0].v);
  assert.deepEqual([last().apps, last().details, last().installs, last().err], [60, 60, 60, undefined]);
  const n = w.asked.length;
  clock(2);
  await timer();
  assert.equal(w.asked.length, n);
  w.down = 403;
  clock(23);
  await timer();
  assert.match(last().err, /google HTTP 403/);
});

// Like the panel's page, with somebody's login: -> [status, error or state, the answer] (a file: its response and bytes)
const asked = ({ env, now }, who = 'friend@example.com') => async (path, { email = who, body, method = body ? 'POST' : 'GET', ...h } = {}) => {
  const headers = { 'sec-fetch-site': 'same-origin', ...(method === 'POST' ? { origin: 'https://panel.example' } : {}), ...(email ? { 'cf-access-jwt-assertion': await token(now(), email) } : {}), ...h };
  const real = Date.now;
  const later = [];
  Date.now = now;
  try {
    const r = await worker.fetch(new Request('https://panel.example' + path, { method, headers, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }), env, { waitUntil: (p) => later.push(p) });
    if (r.headers.get('content-type') === 'application/zip') return [r.status, r, Buffer.from(await r.arrayBuffer())];
    const x = await r.json();
    await Promise.all(later);
    return [r.status, x.error || x.st, x];
  } finally {
    Date.now = real;
  }
};
test("the button for an app's Google ads (read.mjs): for everybody who is signed in, only from the panel's page", need, async () => {
  const s = setup();
  const { env, q, now, clock, timer } = s;
  const ask = asked(s);
  const go = { body: { id: 'com.sample.app' } };
  const see = '/search/read.json?id=com.sample.app';
  env.OWNER = 'owner@example.com';
  for (const [path, o] of [[see, {}], ['/search/read', go]]) {
    assert.deepEqual((await ask(path, { ...o, email: '' })).slice(0, 2), [403, 'login']);
    assert.deepEqual((await ask(path, { ...o, 'sec-fetch-site': 'cross-site' })).slice(0, 2), [403, 'other']);
  }
  for (const origin of ['https://evil.example', '']) assert.deepEqual((await ask('/search/read', { ...go, origin })).slice(0, 2), [403, 'other']);
  assert.deepEqual((await ask('/search/read')).slice(0, 2), [405, 'method']);
  assert.deepEqual((await ask('/search/read.json', go)).slice(0, 2), [405, 'method']);
  assert.deepEqual((await ask('/search/read.json?id=no')).slice(0, 2), [400, 'id']);
  for (const body of ['no JSON', '[]', { id: 7 }, { id: 'a b.c' }, { id: "com.x'y.z" }]) assert.deepEqual((await ask('/search/read', { body })).slice(0, 2), [400, 'id'], JSON.stringify(body));
  // no tool: no button
  assert.deepEqual(await ask(see), [200, '', { id: 'com.sample.app', st: '', hp: null }]);
  assert.deepEqual((await ask('/search/read', go)).slice(0, 2), [404, 'none']);
  // an app that nobody opened there; then one that somebody did
  const { tool } = world();
  globalThis.fetch = s.w.fetch;
  env.COMPANIES = { ...tool, prepare: (sql) => (assert.match(sql, /^(SELECT|WITH) /), tool.prepare(sql)) }; // (it only reads there)
  assert.deepEqual((await ask('/search/read', go)).slice(0, 2), [404, 'none']);
  env.DB.db.prepare("INSERT INTO ads VALUES ('com.sample.app', 1, 9e15, 1, '', '', ?)").run(JSON.stringify({ id: 'com.sample.app', g: { in: 0, n: 0 }, p: { t: 'Sample', dev: 'Sample dev', legal: 'ACME WORKS LTD' }, w: null }));
  const [status, st, x] = await ask('/search/read', go);
  assert.deepEqual([status, st, x.out, x.co, x.ok, x.names], [200, 'done', 'known', 'Acme', 1, ['ACME WORKS LTD', 'Sample dev']]);
  assert.deepEqual((await ask(see))[2], x);
  // the tool does not answer: it waits, and can be stopped
  env.COMPANIES = { prepare: () => { throw new Error('D1_ERROR'); } };
  assert.deepEqual((await ask('/search/read', go)).slice(0, 2), [200, 'wait']);
  const [, , y] = await ask('/search/read', { body: { id: 'com.sample.app', stop: 1 } });
  assert.deepEqual([y.st, y.out], ['done', 'stop']);
  // what is over goes after 60 days
  clock(24 * 59);
  await timer();
  assert.deepEqual(q('SELECT (SELECT COUNT(*) FROM reads) AS r, (SELECT COUNT(*) FROM wants) AS w').map((y) => [y.r, y.w]), [[1, 1]]);
  clock(24 * 2);
  await timer();
  assert.deepEqual(q('SELECT (SELECT COUNT(*) FROM reads) AS r, (SELECT COUNT(*) FROM wants) AS w').map((y) => [y.r, y.w]), [[0, 0]]);
});

test('the page "Ads" (many.mjs): apps and companies are typed, their names come from Google Play, and their ads into the tables', need, async () => {
  const other = { 'com.example.other': { t: 'Other app', n: 70, dev: 'Example Studio', acc: 5 }, 'com.example.new': { t: 'New app', n: 5, dev: 'New Maker', acc: 6 } };
  const s = setup({ apps: { 'com.example.sand': { t: 'Example Sand', n: 5000, dev: 'Example Sand Limited', acc: 5 }, 'com.acme.one': { t: 'One', n: 9, dev: 'Acme Apps', acc: 7 }, ...other } });
  const { env, w, q, now, clock } = s;
  const ask = asked(s);
  env.OWNER = 'Owner@example.com ';
  // the made-up tool beside the made-up Google Play
  const t = world({ own: 1, lib: { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 60]] }, ads: { AR0000009: ads(60) } });
  globalThis.fetch = (u, o) => (String(u).startsWith(link('')) ? t.fetch(String(u)) : w.fetch(u, o));
  env.COMPANIES = t.tool;
  const go = (add) => ({ body: { add } });
  for (const [path, o] of [['/search/many.json', {}], ['/search/many', go('x y')]]) {
    assert.deepEqual((await ask(path, { ...o, email: '' })).slice(0, 2), [403, 'login']);
    assert.deepEqual((await ask(path, { ...o, 'sec-fetch-site': 'cross-site' })).slice(0, 2), [403, 'other']);
  }
  assert.deepEqual((await ask('/search/many', { ...go('x y'), origin: 'https://evil.example' })).slice(0, 2), [403, 'other']);
  assert.deepEqual((await ask('/search/many')).slice(0, 2), [405, 'method']);
  for (const body of [{}, { add: 7 }, { again: 'a b' }, { stop: 5 }, { drop: "x'y" }, { pick: ['com.a.b'] }, []]) assert.deepEqual((await ask('/search/many', { body, email: 'owner@example.com' })).slice(0, 2), [400, 'id'], JSON.stringify(body));
  assert.deepEqual((await ask('/search/many.json?co=AR0000009')).slice(0, 2), [404, 'none']);
  const empty = (await ask('/search/many.json'))[2];
  assert.deepEqual([empty.line, empty.no, empty.co, empty.a, empty.all, empty.v], [[], [], [], {}, 0, '0-0']);
  // an app, one of the tool's list, one that is not there, and the page of a developer
  const [status, , x] = await ask('/search/many', go('https://play.google.com/store/apps/details?id=com.example.sand&hl=en\ncom.acme.one\ncom.not.there\nhttps://play.google.com/store/apps/dev?id=6'));
  assert.equal(status, 200);
  assert.deepEqual(x.said, [['https://play.google.com/store/apps/details?id=com.example.sand&hl=en', 'new', 'Example Sand'], ['com.acme.one', 'panel', 'One'], ['com.not.there', 'none', ''], ['https://play.google.com/store/apps/dev?id=6', 'new', 'New Maker']]);
  assert.deepEqual(x.line.map((y) => [y.id, y.st, y.t, y.n, y.app, y.na]), [['k1', 'copy', 'Acme', 'Acme', [['com.acme.one', 'One', 'ic-com.acme.one']], 1], ['com.example.sand', 'wait', 'Example Sand', 'Example Sand Limited', [['com.example.sand', 'Example Sand', 'ic-com.example.sand']], 1], ['com.example.new', 'wait', 'New Maker', 'New Maker', [['com.example.new', 'New app', 'ic-com.example.new']], 1]].filter((y) => y[1] !== 'copy'));
  // the first one is there already; the page asks every few seconds, and the line goes on with that
  assert.deepEqual(x.co.map((y) => [y.id, y.n, y.k, y.ads, y.adv, y.names]), [['k1', 'Acme', 1, 2, undefined, undefined]]);
  let y;
  for (let i = 0; i < 300 && !(y?.co?.length === 2); i++) {
    clock(1 / 360);
    t.t = now();
    if (i % 6 === 0) t.work();
    [, , y] = await ask('/search/many.json?v=' + (y || x).v);
  }
  assert.deepEqual(y.co.map((c) => [c.id, c.n, c.c, c.ads, c.apps, c.top.map((a) => a[0])]), [['AR0000009', 'Example Sand Limited', 'hk', 60, 2, ['com.example.other', 'com.example.sand']], ['k1', 'Acme', 'in', 2, 1, ['com.acme.one']]]);
  assert.deepEqual([y.a['com.example.sand'], y.a['com.acme.one'], y.line.map((l) => [l.id, l.st])], [['Example Sand', 'ic-com.example.sand'], ['One', 'ic-com.acme.one'], [['com.example.new', 'find']]]);
  // (nothing new: the companies are not sent again)
  assert.equal((await ask('/search/many.json?v=' + y.v))[2].co, undefined);
  // the company's page: its apps as in the lists of the panel; one that the panel did not know is asked from Google Play and followed
  const [, , c] = await ask('/search/many.json?co=AR0000009');
  assert.deepEqual([c.id, c.v.ads, c.g.n, c.apps.map(([n, r, a]) => [n, r, a.id, a.t, a.n])], ['AR0000009', 60, 60, [[30, 30, 'com.example.other', 'Other app', 70], [30, 30, 'com.example.sand', 'Example Sand', 5000]]]);
  assert.deepEqual(q("SELECT id FROM apps WHERE id = 'com.example.other'").length, 1);
  const [, , a] = await ask('/search/many.json?co=AR0000009&app=com.example.sand');
  assert.deepEqual([a.g.n, a.g.once > 0, a.g.v.length], [30, true, 30]);
  assert.deepEqual((await ask('/search/many.json?co=AR0000009&app=com.not.of.it')).slice(0, 2), [404, 'none']);
  // taken off the page, for everybody: only by the owner (nobody is that as long as none is set)
  const drop = { body: { drop: 'AR0000009' } };
  assert.deepEqual((await ask('/search/many', drop)).slice(0, 2), [403, 'owner']);
  env.OWNER = undefined;
  for (const email of ['owner@example.com', 'undefined']) assert.deepEqual((await ask('/search/many', { ...drop, email })).slice(0, 2), [403, 'owner']);
  env.OWNER = 'Owner@example.com ';
  assert.deepEqual((await ask('/search/many.json'))[2].co.map((z) => z.id), ['AR0000009', 'k1']);
  assert.deepEqual((await ask('/search/many', { ...drop, email: 'owner@example.com' }))[2].co.map((z) => z.id), ['k1']);
  assert.equal(q("SELECT COUNT(*) AS n FROM coads WHERE co = 'AR0000009'")[0].n, 0);
});

test('the helper that reads at Google: everybody who is signed in can load it down, nobody else', need, async () => {
  const s = setup();
  const ask = asked(s);
  const [info, zip] = ['/search/helper.json', '/search/helper.zip'];
  // it is there only after a deploy has put it there
  for (const path of [info, zip]) assert.deepEqual((await ask(path)).slice(0, 2), [404, 'none']);
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 0, 255, 128, 10, 13]);
  const x = { v: '1.2.0', t: 'Example Helper', d: 'example "../helper', n: bytes.length };
  s.env.DB.db.prepare("INSERT INTO meta VALUES ('helper', ?)").run(JSON.stringify({ ...x, z: bytes.toString('base64') }));
  assert.deepEqual((await ask(info))[2], x);
  const [status, r, got] = await ask(zip);
  assert.deepEqual([status, got.equals(bytes)], [200, true]);
  assert.deepEqual(['content-disposition', 'cache-control', 'x-content-type-options', 'cross-origin-resource-policy'].map((h) => r.headers.get(h)), ['attachment; filename="examplehelper.zip"', 'no-store', 'nosniff', 'same-origin']);
  for (const path of [info, zip]) {
    assert.deepEqual((await ask(path, { email: '' })).slice(0, 2), [403, 'login']);
    assert.deepEqual((await ask(path, { 'sec-fetch-site': 'cross-site' })).slice(0, 2), [403, 'other']);
    assert.deepEqual((await ask(path, { body: {} })).slice(0, 2), [405, 'method']);
  }
  assert.deepEqual((await ask('/search/helper')).slice(0, 2), [404, 'path']);
});
