// Market (scripts/market.mjs) with made-up Google answers and stores: reading the answers, counting, the lists, the state
// and its copies, and a whole run of several days without the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bunnyStore } from './bunny.mjs';
import { addCount, answersOf, buildMarket, checkMarket, dateOf, dayOf, DAY, detailsOf, doneDay, due, LISTS, loadState, marketCfg, marketNet, newState, numbersOf, packState, saveAll, shardOf, trimDays } from './market.mjs';

const T0 = Date.UTC(2026, 11, 22, 0, 37);
const D0 = dayOf(T0);
const day = (s) => Date.parse(s) / DAY;
const GEO = { M: { in: 18, us: 6, jp: 1 }, row: { en: 5, other: 4 }, params: { b: 0.7, phi0: 0.5, rho: 1.5 } };
const quiet = () => {};
// Gate without pauses between requests
const gate = () => ({ stop: null, paused: 0, req: 0, ask(fn) { this.req++; return this.stop ? Promise.reject(new Error('stopped')) : fn(); } });

test('dayOf: a check belongs to the UTC date 12 hours before it', () => {
  assert.equal(dateOf(dayOf(Date.UTC(2026, 11, 22, 0, 37))), '2026-12-21');
  assert.equal(dateOf(dayOf(Date.UTC(2026, 11, 22, 11, 59))), '2026-12-21');
  assert.equal(dateOf(dayOf(Date.UTC(2026, 11, 22, 12, 0))), '2026-12-22');
});

test('due: one check a day, none while Google updates the counts (12:00-18:00 UTC), the first one always', () => {
  const at = (d, h) => Date.UTC(2026, 11, d, h, 30);
  assert.equal(due(newState(), at(22, 15)), true);
  const s = { ...newState(), days: [[dayOf(at(22, 0)), at(22, 0), 100, 95]] }; // the check of 21 Dec
  assert.deepEqual([at(22, 3), at(22, 11), at(22, 12), at(22, 17), at(22, 18), at(23, 0)].map((t) => due(s, t)), [false, false, false, false, true, true]);
  s.days[0][3] = 60; // Google stopped it half-way: the next run tries again
  assert.equal(due(s, at(22, 3)), true);
  // a check by hand at 14:30 UTC (some apps counted before their update of the day): the night run counts the day again
  const h = { ...newState(), days: [[dayOf(at(22, 14)), at(22, 14), 100, 100]] };
  assert.deepEqual([doneDay(h, dayOf(at(22, 14))), at(22, 15), at(22, 19), at(23, 0)].map((t) => (typeof t === 'boolean' ? t : due(h, t))), [false, false, true, true]);
});

// One details answer, as Google sends it: the first fields in place, the later ones in an object by number.
const row = (over = {}) => {
  const o = { t: 'My <b>App</b>', n: 1234567, dev: 'Dev & Co', g: 'Tools', gid: 'TOOLS', ic: 'https://play-lh.googleusercontent.com/abc_-1', rel: Date.UTC(2026, 11, 1) / 1000, upd: Date.UTC(2026, 11, 20) / 1000, s: 4.26, r: 1500, ...over };
  return [null, [null, null, [[o.t], { 11: ['Dec 1, 2026', [o.rel, 0]], 14: ['1,000,000+', 1000000, o.n, '1M+'], 20: ['$1 per item'], 49: ['Contains ads'], 52: [['4.3', o.s], [], ['1.5K', o.r]], 69: [o.dev, [], '123'], 80: [[[o.g, [], o.gid]]], 96: [[null, 2, [512, 512], [null, null, o.ic]]], 146: [['Dec 20, 2026', [o.upd, 0]]] }]]];
};
const chunk = (id, rows) => ")]}'\n\n123\n" + JSON.stringify(rows.map(([n, d]) => ['wrb.fr', id, d == null ? null : JSON.stringify(d), null, null, null, String(n)])) + '\n25\n[["di",12]]\n';

test('answersOf / detailsOf: several answers in one, in any order; missing apps are null; only known icon addresses', () => {
  const got = answersOf(chunk('Ws7gDc', [[3, row({ n: 5 })], [1, row()], [2, null]]) + 'not json\n[[broken', 'Ws7gDc');
  assert.deepEqual([...got.keys()].sort(), [1, 2, 3]);
  assert.equal(got.get(2), null);
  const a = detailsOf(got.get(1));
  assert.deepEqual(a, { t: 'My <b>App</b>', n: 1234567, dev: 'Dev & Co', g: 'Tools', gm: 0, ic: 'abc_-1', rel: '2026-12-01', upd: '2026-12-20', s: 4.3, r: 1500, f: 3 });
  assert.equal(detailsOf(got.get(2)), null);
  assert.equal(detailsOf(row({ gid: 'GAME_PUZZLE' })).gm, 1);
  assert.equal(detailsOf(row({ ic: 'https://evil.example/x.png' })).ic, '');
  // the short form, without the object at the end (all fields in place)
  assert.equal(detailsOf([null, [null, null, [['Short']]]]).n, null);
  assert.equal(detailsOf([null, [null, null, [['Short'], null, null]]]).t, 'Short');
});

test('marketNet: the 6 charts of a country, and up to 100 apps, are one request each; HTTP errors carry their status', async () => {
  const seen = [];
  const http = async (url, init) => {
    const u = new URL(url);
    const calls = JSON.parse(new URLSearchParams(init.body).get('f.req'))[0];
    seen.push([u.searchParams.get('rpcids'), u.searchParams.get('gl'), calls.length]);
    if (u.searchParams.get('gl') === 'jp') return { ok: false, status: 429 };
    const id = calls[0][0];
    const rows = calls.map((c, i) => [i + 1, id === 'vyAe2' ? (i === 5 ? null : [[null, [Array.from({ length: 29 }, (_, k) => (k === 28 ? [[[[[`x.${i}`, 7]]], [[['y', 7]]]]] : null))]]]) : row({ t: JSON.parse(c[1])[5][0][0] })]);
    return { ok: true, status: 200, text: async () => chunk(id, rows) };
  };
  const net = marketNet({ fetch: http });
  const c = await net.charts('in');
  assert.deepEqual(Object.keys(c), ['af', 'an', 'am', 'gf', 'gn']); // the last chart had no answer
  assert.deepEqual(c.af, ['x.0', 'y']);
  const d = await net.details(['a.b', 'c.d'], 'us');
  assert.deepEqual([...d].map(([id, x]) => [id, x.t]), [['a.b', 'a.b'], ['c.d', 'c.d']]);
  await assert.rejects(net.charts('jp'), (e) => e.status === 429);
  assert.deepEqual(seen, [['vyAe2', 'in', 6], ['Ws7gDc', 'us', 2], ['vyAe2', 'jp', 6]]);
});

test('addCount: installs per day; a missed day is shared; a second check of the day replaces the first; lowered counts', () => {
  const a = {};
  addCount(a, 100, 1000);
  assert.deepEqual([a.d, a.i, a.l, a.n], [100, [], 100, 1000]);
  addCount(a, 101, 1300);
  assert.deepEqual(a.i, [300]);
  addCount(a, 101, 1350); // the same day again
  assert.deepEqual([a.i, a.n], [[350], 1350]);
  addCount(a, 104, 1450); // two days missed: 100 over 3 days
  assert.deepEqual([a.i, a.q, a.l], [[350, 33, 33, 34], [[1, 3]], 104]);
  addCount(a, 104, 1650);
  assert.deepEqual([a.i, a.q], [[350, 100, 100, 100], [[1, 3]]]);
  addCount(a, 105, 1600); // Google lowered the count: its way back up is no new installs
  addCount(a, 106, 1750);
  assert.deepEqual([a.i, a.hi, a.lo], [[350, 100, 100, 100, 0, 100], undefined, undefined]);
  addCount(a, 103, 9999); // an older day: ignored
  assert.equal(a.n, 1750);
  // the first day checked twice
  const b = {};
  addCount(b, 100, 10);
  addCount(b, 100, 30);
  addCount(b, 101, 35);
  assert.deepEqual([b.i, b.d], [[5], 100]);
  // only the last days stay, with their days and steps
  trimDays(a, 3);
  assert.deepEqual([a.d, a.d0, a.i, a.q], [103, 100, [100, 0, 100], []]);
  addCount(a, 107, 1850);
  assert.deepEqual([a.i, a.d + a.i.length], [[100, 0, 100, 100], 107]);
  trimDays(a, 3);
  assert.deepEqual([a.d, a.d0], [104, 100]); // followed since: the first count, whatever is left out later
  // lowered for good: the third check below the old count makes the lower one the new start (also when checked twice)
  const c = {};
  [[1, 1000], [2, 900], [3, 910], [4, 905], [4, 920], [5, 950]].forEach(([d, n]) => addCount(c, d, n));
  assert.deepEqual([c.i, c.hi], [[0, 0, 0, 30], undefined]);
});

test('numbersOf: average of the last 3 days; new apps get an estimate before their second count; 0 only after 3 days', () => {
  const today = day('2026-12-22');
  const app = (o) => ({ n: 9000, l: today, d: today - (o.i?.length ?? 0), i: [], r: 10, rel: '2024-01-01', upd: '2026-12-01', ...o });
  assert.equal(numbersOf(app({ i: [300, 0, 600] }), today).d, 300); // 0 one day, double the next
  assert.equal(numbersOf(app({ i: [100] }), today).d, 100);
  assert.equal(numbersOf(app({ i: [0] }), today).d, null); // maybe not updated since the first check
  assert.equal(numbersOf(app({ i: [0, 0, 0] }), today).d, 0);
  // counted first shortly after Google's update of that day: that 0 is no day without installs
  assert.deepEqual([[0, 600], [0, 600, 500], [0, 0, 300], [5, 0, 1], [0, 600, 500, 400]].map((i) => numbersOf(app({ i }), today).d), [600, 550, 150, 2, 500]);
  assert.equal(numbersOf(app({ i: [100], l: today - 3 }), today).d, null); // not counted for 3 days
  const young = numbersOf(app({ rel: '2026-12-12', upd: '2026-12-20' }), today);
  assert.deepEqual([young.d, young.e, young.ro], [900, 1, true]);
  assert.equal(numbersOf(app({ rel: '2026-09-01' }), today).d, null); // over 60 days old: no estimate
  // a release date after the update, or a "new" app with very many ratings: not trusted, no estimate
  assert.deepEqual([numbersOf(app({ rel: '2026-12-20', upd: '2026-12-01' }), today).ro, numbersOf(app({ rel: '2026-12-12', upd: '2026-12-20', r: 5e6 }), today).ro], [false, false]);
  const w = numbersOf(app({ i: [...Array(7).fill(100), ...Array(7).fill(150)] }), today);
  assert.deepEqual([w.w, w.gr], [150, 0.5]);
});

// A made-up Google Play: apps with a rate a day, charts by country
function world() {
  const apps = {
    'big.app': { n: 5e9, day: 5e6 }, 'in.app': { n: 1e6, day: 40000 }, 'us.app': { n: 1e6, day: 30000 }, 'new.app': { n: 7000, day: 700, rel: '2026-12-12' },
    'jp.only': { n: 3e5, day: 900, only: 'jp' }, 'a.game': { n: 2e7, day: 90000, gid: 'GAME_CASUAL' }, 'b.game': { n: 1e7, day: 10000, gid: 'GAME_PUZZLE' }, 'late.app': { n: 500, day: 5000 },
  };
  const ch = {
    in: { af: ['in.app', 'big.app'], an: ['new.app'], am: ['late.app'], gf: ['a.game', 'b.game'], gn: ['b.game'], gm: ['a.game'] },
    us: { af: ['big.app', 'us.app'], an: ['new.app'], am: ['us.app'], gf: ['b.game', 'a.game'], gn: ['b.game'], gm: ['a.game'] },
    jp: { af: ['jp.only', 'big.app'], an: ['new.app'], am: ['big.app'], gf: ['a.game'], gn: ['b.game'], gm: ['a.game'] },
  };
  const w = {
    t: T0, apps, ch, log: [],
    net: {
      async charts(cc) { w.log.push('charts ' + cc); if (w.fail?.includes(cc)) throw Object.assign(new Error('HTTP 500'), { status: 500 }); return structuredClone(ch[cc]); },
      async details(ids, cc) {
        w.log.push(`details ${cc} ${ids.length}`);
        return new Map(ids.map((id) => { const a = apps[id]; if (!a || (a.only && a.only !== cc)) return [id, null]; return [id, { ...detailsOf(row({ t: id, gid: a.gid || 'TOOLS', rel: Date.parse(a.rel || '2023-01-01') / 1000 })), n: Math.round(a.n + a.day * ((w.t - T0) / DAY)) }]; }));
      },
    },
  };
  return w;
}
const CFG = marketCfg({ countries: { charts: ['us', 'in', 'jp'] }, market: { gapMs: 0 } });

test('a run of days: Trending by daily installs worldwide and by country, Top free and Top new in chart order, moves', async () => {
  const w = world();
  const state = newState();
  const run = () => checkMarket({ net: w.net, gate: gate(), state, cfg: CFG, now: w.t, log: quiet });
  const r1 = await run();
  assert.deepEqual([r1.asked, r1.got, r1.failed], [8, 8, []]);
  assert.ok(doneDay(state, D0));
  assert.deepEqual(w.log.filter((x) => x.startsWith('details')), ['details us 8', 'details jp 1']); // jp.only: asked again where it is charted
  assert.equal(state.apps['jp.only'].cc, 'jp');
  const m1 = buildMarket(state, CFG, GEO, { version: 'v1' }).files;
  const ids = (f, l) => { const x = m1.get(f); return x[l].i.map((i) => x.apps[i].id); };
  // the first day: no daily numbers yet, Trending by chart places
  assert.equal(m1.get('index.json').by, 'charts');
  assert.deepEqual(m1.get('index.json').cs, ['in', 'us', 'jp']);
  assert.deepEqual(ids('in-a.json', 'free'), ['in.app', 'big.app']);
  assert.deepEqual(ids('ww-a.json', 'free').slice(0, 2), ['in.app', 'big.app']); // #1 in the biggest country, against #1, #2, #2
  assert.deepEqual(ids('ww-g.json', 'new'), ['b.game']);
  assert.equal(m1.get('in-a.json').free.m, undefined);

  // the next day
  w.t += DAY;
  w.ch.in.af = ['big.app', 'late.app', 'in.app'];
  await run();
  const f2 = buildMarket(state, CFG, GEO, { version: 'v2' }).files;
  const ix = f2.get('index.json');
  assert.deepEqual([ix.by, ix.days, ix.v, ix.n], ['daily', 2, 'v2', { a: 6, g: 2 }]);
  const of = (f, l) => { const x = f2.get(f); return x[l].i.map((i, k) => [x.apps[i].id, x.apps[i].d, x[l].m?.[k]]); };
  assert.deepEqual(of('ww-a.json', 'trend').map((x) => x.slice(0, 2)), [['big.app', 5e6], ['in.app', 40000], ['us.app', 30000], ['late.app', 5000], ['jp.only', 900], ['new.app', 700]]);
  assert.deepEqual(of('ww-g.json', 'trend').map((x) => x[0]), ['a.game', 'b.game']);
  // Top free of India: the chart's order, with the moves since yesterday (null = new in the list)
  assert.deepEqual(of('in-a.json', 'free').map(([id, , m]) => [id, m]), [['big.app', 1], ['late.app', null], ['in.app', -2]]);
  // Trending of a country: only its charts' apps, by worldwide installs x the country's share
  const inT = f2.get('in-a.json');
  assert.ok(!inT.trend.i.some((i) => ['us.app', 'jp.only'].includes(inT.apps[i].id)));
  const est = inT.trend.i.map((i) => inT.apps[i].d * inT.apps[i].c);
  assert.ok(est.every((x, i) => !i || est[i - 1] >= x));
  assert.ok(inT.apps.find((x) => x.id === 'big.app').c > 4000); // India: the biggest country here, and #1 there
  assert.equal(inT.apps.find((x) => x.id === 'big.app').r, 1500); // ratings (not the state's step list)
  // an app without a Top free place: its share comes from its Movers (or Top new) places
  assert.ok(inT.apps.find((x) => x.id === 'new.app').c > 2000);
  assert.ok(f2.get('us-a.json').apps.find((x) => x.id === 'us.app').c > 5000);
  // details file
  const big = f2.get(`h/${shardOf('big.app')}.json`)['big.app'];
  assert.deepEqual([big.k, big.F, big.v, big.d0, big.since, big.n], ['a', 'us1 in1 jp2', [5e6], dateOf(D0 + 1), dateOf(D0), 5005000000]);
  assert.match(big.S, /^in\d+ us\d+ jp\d+$/);
  // building again the same day keeps the moves
  assert.deepEqual(buildMarket(state, CFG, GEO).files.get('in-a.json').free.m, [1, null, -2]);
  // Trending: no moves on the first day of daily numbers (the day before was in chart order), then day by day
  assert.equal(f2.get('ww-a.json').trend.m, undefined);
  w.t += DAY;
  w.apps['us.app'].n += 9e5;
  await run();
  const f3 = buildMarket(state, CFG, GEO).files.get('ww-a.json');
  assert.deepEqual(f3.trend.i.map((i, k) => [f3.apps[i].id, f3.trend.m[k]]).slice(0, 3), [['big.app', 0], ['us.app', 1], ['in.app', -1]]);
});

test('a check by hand: after the day was done its counts stay; while Google was updating, the night run counts again', async () => {
  const w = world();
  const state = newState();
  const run = (t) => checkMarket({ net: w.net, gate: gate(), state, cfg: CFG, now: (w.t = t), log: quiet });
  await run(T0);
  await run(T0 + DAY);
  const n = state.apps['big.app'].n;
  // 9 hours later: the charts are new, the count of the day is not taken again
  w.ch.in.af = ['late.app', 'big.app'];
  await run(T0 + DAY + 9 * 36e5);
  assert.deepEqual([state.apps['big.app'].i, state.apps['big.app'].n, state.lists.in.af[0], state.days.length], [[5e6], n, 'late.app', 2]);
  // 14:37 UTC: the next day already, but only a part of its installs; the night run makes the day whole
  await run(T0 + DAY + 14 * 36e5);
  assert.ok(state.apps['big.app'].i[1] < 3e6 && !doneDay(state, D0 + 2));
  await run(T0 + 2 * DAY);
  assert.deepEqual([state.apps['big.app'].i, state.days.length, doneDay(state, D0 + 2)], [[5e6, 5e6], 3, true]);
});

test('apps that left every chart are counted followDays more, then forgotten', async () => {
  const w = world();
  const state = newState();
  const run = () => checkMarket({ net: w.net, gate: gate(), state, cfg: { ...CFG, followDays: 2 }, now: w.t, log: quiet });
  await run();
  w.ch.in.am = ['big.app'];
  for (let d = 1; d <= 2; d++) { w.t += DAY; await run(); }
  assert.deepEqual(state.apps['late.app'].i, [5000, 5000]);
  w.t += DAY;
  await run();
  assert.equal(state.apps['late.app'], undefined);
  assert.equal(state.apps['big.app'].i.length, 3);
});

test('a country without charts today keeps its lists of the day before (marked); most countries failing changes nothing', async () => {
  const w = world();
  const state = newState();
  const run = () => checkMarket({ net: w.net, gate: gate(), state, cfg: CFG, now: w.t, log: quiet });
  await run();
  w.t += DAY;
  w.fail = ['us'];
  assert.deepEqual((await run()).failed, ['us']);
  const f = buildMarket(state, CFG, GEO).files;
  assert.equal(f.get('us-a.json').old, dateOf(D0));
  assert.equal(f.get('in-a.json').old, undefined);
  const before = JSON.stringify(state);
  w.t += DAY;
  w.fail = ['us', 'in'];
  await assert.rejects(run(), /charts of only 1 of 3 countries/);
  assert.equal(JSON.stringify(state), before);
});

test('Google stops the details half-way: nothing is saved', async () => {
  const w = world();
  const state = newState();
  const g = gate();
  const net = { ...w.net, async details() { g.stop = 'HTTP 429'; throw Object.assign(new Error('HTTP 429'), { status: 429 }); } };
  await assert.rejects(checkMarket({ net, gate: g, state, cfg: CFG, now: w.t, log: quiet }), (e) => e.status === 429 && /install counts of only 0 of 8 apps/.test(e.message));
  assert.deepEqual(state, newState());
  // answers without install counts (Google changed them): nothing is saved either
  const noN = { ...w.net, async details(ids, cc) { return new Map([...(await w.net.details(ids, cc))].map(([id, x]) => [id, x && { ...x, n: null }])); } };
  await assert.rejects(checkMarket({ net: noN, gate: gate(), state, cfg: CFG, now: w.t, log: quiet }), /install counts of only 0 of 8 apps/);
  // too slow: stopped by its time limit
  await assert.rejects(checkMarket({ net: w.net, gate: gate(), state, cfg: { ...CFG, maxMinutes: -1 }, now: w.t, log: quiet }), /stopped after -1 minutes/);
  assert.deepEqual(state, newState());
  // one cut connection: asked once more, nothing missing
  let cut = 0;
  const flaky = { charts: async (cc) => { if (cc === 'us' && !cut++) throw new Error('fetch failed'); return w.net.charts(cc); }, details: w.net.details };
  assert.deepEqual((await checkMarket({ net: flaky, gate: gate(), state, cfg: CFG, now: w.t, log: quiet })).failed, []);
});

test('state: saved with a weekday copy, index.json last; a damaged state is read from its newest copy; an unreadable store is an error', async () => {
  const w = world();
  const state = newState();
  await checkMarket({ net: w.net, gate: gate(), state, cfg: CFG, now: w.t, log: quiet });
  const { files } = buildMarket(state, CFG, GEO);
  const mem = new Map();
  const order = [];
  const store = { get: async (f) => mem.get(f) ?? null, put: async (f, b) => { order.push(f); mem.set(f, Buffer.from(b)); } };
  assert.equal(await loadState(store, quiet), null); // nothing there: the first run
  await saveAll(store, state, files);
  assert.equal(order[0], 'state.json.gz');
  assert.match(order[1], /^bak\/[0-6]\.json\.gz$/);
  assert.equal(order.at(-1), 'index.json');
  assert.equal(order.length, files.size + 2);
  assert.deepEqual(await loadState(store, quiet), JSON.parse(JSON.stringify(state)));
  mem.set('state.json.gz', Buffer.from('damaged'));
  assert.deepEqual((await loadState(store, quiet)).days, state.days);
  mem.set(order[1], Buffer.from('damaged too'));
  await assert.rejects(loadState(store, quiet), /damaged/);
  await assert.rejects(loadState({ get: async () => { throw new Error('HTTP 503'); } }, quiet), /503/);
  // a copy with other content is not taken for a state
  mem.set('state.json.gz', packState({ v: 2 }));
  await assert.rejects(loadState(store, quiet), /damaged/);
});

test('bunnyStore: only Bunny storage hosts, the key in a header, no redirects, 404 = no file, 401 stops at once', async () => {
  assert.throws(() => bunnyStore({ host: 'evil.example', zone: 'z', password: 'p' }), /not a Bunny storage host/);
  assert.throws(() => bunnyStore({ host: 'sg.storage.bunnycdn.com', zone: 'z', password: '' }), /missing/);
  const calls = [];
  const answers = [{ status: 503 }, { status: 404 }, { status: 200, body: 'hi' }, { status: 201 }, { status: 401 }];
  const s = bunnyStore({ host: 'sg.storage.bunnycdn.com', zone: 'my zone', password: 'p', retryMs: 1, fetch: async (url, init) => {
    calls.push([url, init.method, init.headers.AccessKey, init.redirect]);
    const a = answers[calls.length - 1];
    return { status: a.status, ok: a.status < 300, arrayBuffer: async () => new TextEncoder().encode(a.body || '').buffer };
  } });
  assert.equal(await s.get('m/x y.json'), null);
  assert.equal(String(await s.get('m/a.json')), 'hi');
  assert.equal(await s.put('m/a.json', '{}'), true);
  await assert.rejects(s.get('m/a.json'), /401/);
  assert.deepEqual(calls[0], ['https://sg.storage.bunnycdn.com/my%20zone/m/x%20y.json', 'GET', 'p', 'error']);
  assert.equal(calls.length, 5);
});

test('shardOf: 256 names of two hex digits, the same for the page', () => {
  assert.equal(shardOf('com.whatsapp'), shardOf('com.whatsapp'));
  const s = new Set(Array.from({ length: 5000 }, (_, i) => shardOf(`com.example.app${i}`)));
  assert.ok(s.size > 240 && [...s].every((x) => /^[0-9a-f]{2}$/.test(x)));
});

test('the lists the charts are asked for', () => {
  assert.deepEqual(LISTS.map((l) => l[0]), ['af', 'an', 'am', 'gf', 'gn', 'gm']);
});
