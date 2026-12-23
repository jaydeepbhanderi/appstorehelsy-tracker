// The Search program (search.mjs) without Cloudflare and without Google Play: a made-up Google Play with a few apps, made-up
// logins with a key of our own, and tables in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import worker, { COUNTRIES, countApp, dueAfter, row, wordsOf } from './search.mjs';
import { DAY, dayOf, listingOf, plain } from '../scripts/play.mjs';

const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
const need = { skip: !DatabaseSync };
const HOUR = 36e5;
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const ours = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', ours.publicKey)), kid: 'k1' };
async function token(now) {
  const p = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'https://team.example', aud: ['panel-app'], email: 'friend@example.com', nbf: now / 1000 - 60, exp: now / 1000 + 9e6 })}`;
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
    if (a.ls) Object.assign(rest, { 73: [[null, a.ls.d]], 74: [[null, a.ls.s]], 79: [[[null, 2, [1920, 1080], [null, null, 'https://play-lh.googleusercontent.com/shot1']], [null, 2, [10, 10], [null, null, 'https://evil.example/x.png']]]], 97: [[null, 2, [500, 1024], [null, null, 'https://play-lh.googleusercontent.com/banner']]], 141: [[['1.2.3']]] });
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
    Ws7gDc: (c, cc) => (shown(c[5][0][0], cc) ? details(c[5][0][0]) : null),
    IJ4APc: () => [[w.suggest.map((s) => [s])]],
  };
  w.fetch = async (url, o) => {
    const u = new URL(url);
    if (u.href === 'https://team.example/cdn-cgi/access/certs') return Response.json({ keys: [jwk] });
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
  const timer = async () => worker.scheduled({}, env, {}, t);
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
  clock(3 * 24 + 1);
  clock(-1);
  clock(1 / 60);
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

test('an app that is gone is tried for a week, then forgotten; apps no search shows for 60 days too', need, async () => {
  const { w, get, clock, timer, q } = setup({ apps: some(2), searches: { a: ['app.nr0', 'app.nr1'] } });
  await get('/search/q.json?q=a');
  delete w.apps['app.nr1'];
  clock(19); // 01:00
  for (let i = 0; i < 6; i++) {
    await timer();
    clock(24);
  }
  assert.equal(q('SELECT COUNT(*) AS n FROM apps')[0].n, 2);
  await timer();
  assert.deepEqual(q('SELECT id FROM apps').map((x) => x.id), ['app.nr0']);
  clock(54 * 24);
  await timer();
  assert.equal(q('SELECT COUNT(*) AS n FROM apps')[0].n, 0);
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

test('one app: its listing without contact data, HTML as plain text, only Google\'s own pictures', need, async () => {
  const { w, get } = setup({ apps: { 'x.y': { t: 'X', n: 10, only: ['in'], ls: { s: 'Fast &amp; <b>free</b>', d: 'One<br>Two &#39;x&#39;<p>Three</p><script>alert(1)</script>' } } } });
  const [s, x] = await get('/search/app.json?id=x.y');
  assert.equal(s, 200);
  assert.deepEqual(x.ls, { s: 'Fast & free', d: "One\nTwo 'x'Three\nalert(1)", sh: [['shot1', 1080, 1920]], fg: 'banner', vd: '', ver: '1.2.3', age: '' });
  assert.equal(x.app.t, 'X');
  const n = w.asked.length;
  await get('/search/app.json?id=x.y');
  assert.equal(w.asked.length, n);
  assert.deepEqual((await get('/search/app.json?id=no.such.app')).slice(0, 2), [404, { error: 'none' }]);
});

test('text of Google\'s HTML; a listing with nothing in it', () => {
  assert.equal(plain('a<br/>b&lt;i&gt; &unknown; &#x1F600; &#0;'), 'a\nb<i> &unknown; 😀');
  assert.deepEqual(listingOf([null, [null, null, [['X']]]]), { s: '', d: '', sh: [], fg: '', vd: '', ver: '', age: '' });
  assert.equal(listingOf(null), null);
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
