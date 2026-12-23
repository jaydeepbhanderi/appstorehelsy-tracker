// Market (scripts/market.mjs) with made-up Google answers and stores: reading the answers, counting, the lists, the state
// and its copies, and a whole run of several days without the network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { bunnyStore } from './bunny.mjs';
import { evenDays, historyOf, isLate, lateCount, partOf, rateOf } from './play.mjs';
import { CATS, DAY, LISTS, addCount, answersOf, buildMarket, checkCategories, checkLate, checkMarket, countryShares, dateOf, dayOf, detailsOf, doneDay, due, lateApps, lateDue, loadState, marketCfg, marketNet, newState, numbersOf, packState, placeFactors, saveAll, shardOf, trimDays } from './market.mjs';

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

test('due: one check a day, between 00:00 and 12:00 UTC (Google has added the installs of most apps then), the first one always', () => {
  const at = (d, h) => Date.UTC(2026, 11, d, h, 30);
  assert.equal(due(newState(), at(22, 15)), true);
  const s = { ...newState(), days: [[dayOf(at(22, 0)), at(22, 0), 100, 95]] }; // the check of 21 Dec
  assert.deepEqual([at(22, 3), at(22, 11), at(22, 12), at(22, 17), at(22, 18), at(23, 0)].map((t) => due(s, t)), [false, false, false, false, false, true]);
  s.days[0][3] = 60; // Google stopped it half-way: the next run tries again
  assert.equal(due(s, at(22, 3)), true);
  // a check by hand at 14:30 UTC (some apps counted before their update of the day): the night run counts the day again
  const h = { ...newState(), days: [[dayOf(at(22, 14)), at(22, 14), 100, 100]] };
  assert.deepEqual([doneDay(h, dayOf(at(22, 14))), at(22, 15), at(22, 19), at(23, 0)].map((t) => (typeof t === 'boolean' ? t : due(h, t))), [false, false, false, true]);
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
  assert.deepEqual(a, { t: 'My <b>App</b>', n: 1234567, dev: 'Dev & Co', g: 'Tools', c: 'TOOLS', gm: 0, ic: 'abc_-1', rel: '2026-12-01', upd: '2026-12-20', s: 4.3, r: 1500, f: 3 });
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
  // the category charts of a country: two for each category in one request; no answer (the 6th call) is not an empty chart
  assert.deepEqual(await net.catCharts('in', ['TOOLS', 'GAME_WORD', 'FAMILY'], 100), { TOOLS: [['x.0', 'y'], ['x.1', 'y']], GAME_WORD: [['x.2', 'y'], ['x.3', 'y']], FAMILY: [['x.4', 'y'], null] });
  assert.deepEqual(seen.at(-1), ['vyAe2', 'in', 6]);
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
  // counted first shortly after Google's update of that day: that 0 is no day without installs (of two days: the second can
  // hold both, so something in between)
  assert.deepEqual([[0, 600], [0, 600, 500], [0, 0, 300], [5, 0, 1], [0, 600, 500, 400]].map((i) => numbersOf(app({ i }), today).d), [400, 550, 150, 2, 500]);
  assert.equal(numbersOf(app({ i: [100], l: today - 3 }), today).d, null); // not counted for 3 days
  const young = numbersOf(app({ rel: '2026-12-12', upd: '2026-12-20' }), today);
  assert.deepEqual([young.d, young.e, young.ro], [900, 1, true]);
  assert.equal(numbersOf(app({ rel: '2026-09-01' }), today).d, null); // over 60 days old: no estimate
  // a release date after the update, or a "new" app with very many ratings: not trusted, no estimate
  assert.deepEqual([numbersOf(app({ rel: '2026-12-20', upd: '2026-12-01' }), today).ro, numbersOf(app({ rel: '2026-12-12', upd: '2026-12-20', r: 5e6 }), today).ro], [false, false]);
  const w = numbersOf(app({ i: [...Array(7).fill(100), ...Array(7).fill(150)] }), today);
  assert.deepEqual([w.w, w.gr], [150, 0.5]);
});

test('evenDays: a day whose installs came late is evened out with the double day after it; a small rest is no day of its own', () => {
  const v = (x, q, off) => { const e = evenDays(x, q, off); return [e.v, e.steps, e.from]; };
  // real counts of 18-23 Dec 2026. Gallery Go: the first and the last value are the small part of a day
  assert.deepEqual(v([2714, 966467, 1005572, 1036578, 963315, 43566]), [[966467, 1005572, 1036578, 1006881], [], 1]);
  // Google Photos: only the first one
  assert.deepEqual(v([18648, 5029107, 5198646, 5271220, 5050508, 5178231]), [[5029107, 5198646, 5271220, 5050508, 5178231], [], 1]);
  // an empty day and the double day before or after it
  assert.deepEqual(v([100, 110, null, 212, 104]), [[100, 110, 106, 106, 104], [[2, 2]], 0]);
  assert.deepEqual(v([100, 110, 212, 3, 104]), [[100, 110, 107, 108, 104], [[2, 2]], 0]);
  // with usual days between them
  assert.deepEqual(v([100, 5, 98, 103, 190, 100]), [[100, 99, 99, 99, 99, 100], [[1, 4]], 0]);
  // a late step over two days that holds one day only: one day (the other one is not there yet)
  assert.deepEqual(v([100, 110, 105, 52, 53], [[3, 2]]), [[100, 110, 105, 105], [], 0]);
  assert.deepEqual(v([100, 110, 105, 104, 106], [[3, 2]]), [[100, 110, 105, 104, 106], [[3, 2]], 0]);
  // nothing is changed: a normal course, a real peak, a real fall (two small days at the end), one weak day, few days
  for (const x of [[100, 90, 120, 60, 80, 130, 75], [100, 100, 100, 390, 100, 100], [100, 100, 100, 9, 8], [100, 100, 9, 100, 100], [100], [100, 40], []]) assert.deepEqual(v(x), [x, [], 0]);
  // the latest day with a small part, or none, is not there yet
  assert.deepEqual([v([100, 100, 100, 9])[0], v([100, 100, 100, null])[0], v([100, 0])[0]], [[100, 100, 109], [100, 100, 100], [100]]);
  // days off Google Play stay as they are; so does the total
  assert.deepEqual(v([100, 100, null, null, 200, 100], [], [2, 3]), [[100, 100, null, null, 200, 100], [], 0]);
  for (const x of [[500, 20, 990, 480, null, 1010, 30], [70, 3, 150, 80, 160, 1, 75, 2]]) assert.equal(v(x)[0].reduce((s, n) => s + (n ?? 0), 0), x.reduce((s, n) => s + (n ?? 0), 0));
  // the number: the average of the last 3 days with a value
  assert.deepEqual([rateOf(evenDays([300, 330, null, 660, 300])), rateOf(evenDays([20])), rateOf(evenDays([]))], [{ v: 320, n: 3 }, { v: 20, n: 1 }, null]);
});

test('an app whose installs of the day are not there yet: no number from its first day, asked for again, its day made whole', () => {
  const today = day('2026-12-22');
  // Instagram, 23 Dec 2026: 44,221 at the check, 2,064,795 more two hours later
  const a = { rel: '2010-10-06', upd: '2026-12-18', r: 1.6e8 };
  addCount(a, today - 1, 7e9);
  addCount(a, today, 7e9 + 44221);
  assert.deepEqual([partOf(a).part, partOf(a).first, isLate(a), numbersOf(a, today).d, historyOf(a)], [true, true, true, null, { since: '2026-12-21' }]);
  const b = lateCount(a, today, 7e9 + 44221 + 2064795);
  assert.deepEqual([b.i, b.n, isLate(b), numbersOf(b, today).d], [[2109016], 7002109016, false, 2109016]);
  assert.deepEqual([a.i, lateCount(a, today, 7e9 + 60000)], [[44221], null]); // (a little more: still not there)
  // the same against its usual day before; an app of a few installs a day is not asked for again
  const c = {};
  [1000, 1500, 2010, 2500, 2510].forEach((n, i) => addCount(c, today - 4 + i, n));
  assert.deepEqual([isLate(c), numbersOf(c, today).d, historyOf(c)], [true, 503, { since: '2026-12-18', d0: '2026-12-19', v: [500, 510, 500] }]);
  const d = {};
  [10, 20, 30, 40, 40].forEach((n, i) => addCount(d, today - 4 + i, n));
  assert.deepEqual([partOf(d).part, isLate(d)], [true, false]);
  // days shared over a step keep their place when the first day is left out
  const e = {};
  [[0, 0], [1, 5], [2, 305], [4, 905], [5, 1205]].forEach(([k, n]) => addCount(e, today - 5 + k, n));
  assert.deepEqual([e.i, e.q, historyOf(e)], [[5, 300, 300, 300, 300], [[2, 2]], { since: '2026-12-17', d0: '2026-12-19', v: [300, 300, 300, 300], q: [[1, 2]] }]);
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
  // the file for the page's Search: every daily number, no estimates
  assert.deepEqual([m1.get('x.json'), f2.get('x.json')['big.app'], f2.get('x.json')['a.game'] > 0], [{}, 5e6, true]);
  // details file
  const big = f2.get(`h/${shardOf('big.app', CFG.shards)}.json`)['big.app'];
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

// The category charts of the made-up Google: Tools and Puzzle games have more apps than the charts of all categories.
function catWorld() {
  const w = world();
  Object.assign(w.apps, {
    'cat.in': { n: 5000, day: 400 },
    'cat.new': { n: 100, day: 90, only: 'in' },
    'cat.game': { n: 7000, day: 700, gid: 'GAME_PUZZLE' },
  });
  w.cat = {
    us: { TOOLS: [['big.app', 'us.app'], []], GAME_PUZZLE: [['a.game', 'cat.game'], ['b.game']] },
    in: { TOOLS: [['in.app', 'big.app', 'cat.in'], ['cat.new']], GAME_PUZZLE: [['a.game'], ['b.game']] },
    jp: { TOOLS: [['big.app', 'jp.only'], []], GAME_PUZZLE: [['cat.game'], []] },
  };
  w.catFail = [];
  w.net.catCharts = async (cc, cats) => {
    w.log.push(`cats ${cc} ${cats.length}`);
    if (w.catFail.includes(cc)) throw new Error('HTTP 500');
    return Object.fromEntries(cats.map((c) => [c, w.cat[cc][c] || [[], []]]));
  };
  return w;
}
const CATN = new Set([...CATS.a, ...CATS.g].map(([id]) => id)).size;

test('categories: their own part of the check; apps counted by part one are not asked again; then a daily number for all', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const one = () => checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  const two = () => checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  assert.equal(CATN, 52);
  assert.deepEqual([CATS.a.length, CATS.g.length], [35, 18]);
  await one();
  assert.deepEqual([doneDay(state, D0), due(state, w.t, 'cdays')], [true, true]);
  w.log.length = 0;
  const r = await two();
  assert.deepEqual([r.asked, r.got, r.failed, r.why], [9, 9, [], '']);
  // only the three apps that part one did not have
  assert.deepEqual(w.log, ['cats us 52', 'cats in 52', 'cats jp 52', 'details us 3', 'details in 1']);
  assert.deepEqual([state.apps['cat.in'].ci, state.apps['cat.in'].in, state.apps['big.app'].ci, state.apps['big.app'].in], [D0, undefined, D0, D0]);
  assert.deepEqual([state.cats.in.L.TOOLS, state.cats.in.d, state.cdays], [[['in.app', 'big.app', 'cat.in'], ['cat.new']], D0, [[D0, w.t, 9, 9]]]);
  assert.deepEqual([due(state, w.t, 'cdays'), due(state, w.t)], [false, false]);
  // the next day: every app has its installs of one day
  w.t += DAY;
  await one();
  assert.deepEqual(state.apps['cat.in'].i, []); // part one does not count (or forget) the apps of the categories
  await two();
  assert.deepEqual(['cat.in', 'cat.new', 'cat.game', 'big.app'].map((id) => state.apps[id].i), [[400], [90], [700], [5e6]]);
  // again on the same day (by hand): the charts are new, nothing is counted twice
  w.t += 36e5;
  w.apps['cat.in'].n += 50;
  w.log.length = 0;
  await two();
  assert.deepEqual([w.log.filter((x) => x.startsWith('details')), state.apps['cat.in'].i, state.cdays.length], [[], [400], 2]);
});

test('late apps: asked for once more some hours after the check, only they, and their day gets its installs', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const one = () => checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  const two = () => checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  const late = () => checkLate({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  await one();
  await two();
  assert.deepEqual([lateApps(state, D0), lateDue(state, w.t + 3 * 36e5, cfg)], [[], true]); // the first day has no installs yet
  w.t += DAY;
  // Google has not added the installs of two apps yet when the day's check runs
  for (const [id, n] of [['big.app', 10000], ['cat.game', 0]]) Object.assign(w.apps[id], { n: w.apps[id].n + n, day: 0 });
  await one();
  assert.equal(lateDue(state, w.t + 4 * 36e5, cfg), false); // the categories are missing
  await two();
  assert.deepEqual([state.apps['big.app'].i, state.apps['cat.game'].i, lateApps(state, D0 + 1)], [[10000], [0], ['big.app']]); // (10 a day on average: too small to matter)
  assert.deepEqual([1, 3, 11, 12, 20].map((h) => lateDue(state, w.t + h * 36e5, cfg)), [false, true, true, false, false]);
  w.t += 3 * 36e5;
  w.log.length = 0;
  assert.deepEqual(await late(), { day: D0 + 1, asked: 1, got: 0, failed: [], why: '' }); // nothing new yet
  assert.deepEqual([w.log, state.apps['big.app'].i, lateDue(state, w.t + 36e5, cfg), lateDue(state, w.t + 3 * 36e5, cfg)], [['details us 1'], [10000], false, true]);
  w.t += 3 * 36e5;
  w.apps['big.app'].n += 4990000;
  assert.equal((await late()).got, 1);
  assert.deepEqual(state.apps['big.app'].i, [5e6]);
  assert.deepEqual([lateApps(state, D0 + 1), state.late.length, state.late.at(-1)], [[], 1, [D0 + 1, w.t, 1, 1]]);
  assert.equal(buildMarket(state, cfg, GEO).files.get('index.json').late, w.t);
});

test('an app that leaves Google Play: out of the lists, removed after 3 checks without it, kept for its own and its developer\'s page; back again', async () => {
  const w = catWorld();
  const state = newState();
  delete state.gone; // (a state of before)
  const cfg = { ...CFG, catsPerRequest: 60 };
  const day = async (o = {}) => {
    w.log.length = 0;
    const args = { net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet, ...o };
    await checkMarket(args);
    const r = await checkCategories(args);
    w.t += DAY;
    return r;
  };
  const details = w.net.details;
  w.net.details = async (ids, cc) => new Map([...(await details(ids, cc))].map(([id, x]) => [id, x && { ...x, acc: id === 'cat.in' ? '77' : '5' }]));
  const files = () => buildMarket(state, cfg, GEO).files;
  const page = (f, id) => f.get(`h/${shardOf(id, cfg.shards)}.json`)[id];
  const ofAcc = (f, acc) => f.get(`r/${shardOf(acc, cfg.goneShards)}.json`)[acc];
  await day();
  await day();
  assert.deepEqual([ofAcc(files(), '77'), page(files(), 'cat.in').acc, files().get('index.json').rs], [undefined, '77', 256]);
  // gone from Google Play and its charts
  const was = w.apps['cat.in'];
  delete w.apps['cat.in'];
  w.cat.in.TOOLS[0].pop();
  // a request that fails says nothing about its apps
  w.net.details = ((ok) => async (ids, cc) => { if (cc === 'us' && ids.includes('cat.in')) throw new Error('HTTP 500'); return ok(ids, cc); })(w.net.details);
  await day();
  assert.equal(state.apps['cat.in'].x, undefined);
  w.net.details = async (ids, cc) => new Map([...(await details(ids, cc))].map(([id, x]) => [id, x && { ...x, acc: '77' }]));
  const first = w.t;
  assert.equal((await day()).gone, 0);
  assert.deepEqual(state.apps['cat.in'].x, [first, 1, dayOf(first)]);
  let f = files();
  assert.ok(!f.get('c/a-tools.json').apps.some((x) => x.id === 'cat.in') && !('cat.in' in f.get('x.json')));
  assert.deepEqual([page(f, 'cat.in').gone, page(f, 'cat.in').d, page(f, 'cat.in').v], [{ at: first }, 400, [400]]);
  assert.deepEqual(ofAcc(f, '77').map((x) => [x.id, x.t, x.n, x.gone]), [['cat.in', 'cat.in', 5400, { at: first }]]);
  await day();
  assert.equal((await day()).gone, 1); // the third check: asked for in every country, then removed
  assert.ok(w.log.includes('details jp 1'));
  assert.deepEqual([state.apps['cat.in'], state.gone['cat.in'].x], [undefined, [first, 3, dayOf(first) + 2]]);
  f = files();
  assert.deepEqual([page(f, 'cat.in').gone, ofAcc(f, '77')[0].gone, page(f, 'cat.in').k], [{ at: first, sure: 1 }, { at: first, sure: 1 }, 'a']);
  assert.ok(![...f].some(([n, x]) => !/^[hr]\//.test(n) && JSON.stringify(x).includes('cat.in')));
  // gone before its account was read: under its developer's name
  delete state.gone['cat.in'].acc;
  state.gone['cat.in'].dev = 'Café "Studio" 工房';
  f = files();
  assert.deepEqual([ofAcc(f, '77'), ofAcc(f, '=Café "Studio" 工房').map((x) => [x.id, x.acc])], [undefined, [['cat.in', undefined]]]);
  Object.assign(state.gone['cat.in'], { acc: '77', dev: was.dev });
  // looked for again a week later
  for (let i = 0; i < 6; i++) await day();
  assert.equal(state.gone['cat.in'].x[2], dayOf(first) + 2);
  await day();
  assert.equal(state.gone['cat.in'].x[2], dayOf(first) + 9);
  // back in a chart: it goes on with its old days
  w.apps['cat.in'] = was;
  w.cat.in.TOOLS[0].push('cat.in');
  await day();
  assert.deepEqual([state.gone['cat.in'], state.apps['cat.in'].x, state.apps['cat.in'].i.length, state.apps['cat.in'].d], [undefined, undefined, 13, D0]);
  assert.equal(ofAcc(files(), '77'), undefined);
});

test('an app missing in its usual countries but shown in another one is not removed; one back without a chart is let go', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const day = async () => {
    const args = { net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet };
    await checkMarket(args);
    await checkCategories(args);
    w.t += DAY;
  };
  await day();
  w.cat.in.TOOLS = [['in.app', 'big.app'], []];
  w.apps['cat.in'].only = 'jp';
  const [was] = [w.apps['cat.new']];
  delete w.apps['cat.new'];
  for (let i = 0; i < 3; i++) await day();
  assert.deepEqual([state.apps['cat.in'].x, state.apps['cat.in'].cc, state.gone['cat.in']], [undefined, 'jp', undefined]);
  assert.ok(state.gone['cat.new']);
  w.apps['cat.new'] = was;
  for (let i = 0; i < 7; i++) await day();
  assert.deepEqual([state.gone['cat.new'], state.apps['cat.new']], [undefined, undefined]);
});

test('categories: a country that fails keeps its charts; an unanswered chart its places; most failing changes nothing', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const two = () => checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  await two(); // also without part one
  assert.equal(state.days.length, 0);
  w.t += DAY;
  w.catFail = ['us'];
  w.cat.in = { TOOLS: [null, []], GAME_PUZZLE: [['b.game'], []] };
  assert.deepEqual((await two()).failed, ['us']);
  assert.deepEqual([state.cats.us.d, state.cats.in.d], [D0, D0 + 1]);
  assert.deepEqual(state.cats.in.L.TOOLS, [['in.app', 'big.app', 'cat.in'], []]); // no answer: as before; an empty chart: empty
  assert.deepEqual(state.apps['us.app'].i.length, 1); // still followed
  const before = JSON.stringify(state);
  w.t += DAY;
  w.catFail = ['us', 'in'];
  await assert.rejects(two(), /category charts of only 1 of 3 countries/);
  assert.equal(JSON.stringify(state), before);
});

test('categories: cut short, the counted apps stay and the next run of the day asks only for the rest', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60, perRequest: 2 };
  const g = gate();
  let n = 0;
  const net = { ...w.net, details: async (ids, cc) => { if (++n > 2) { g.stop = 'HTTP 429'; throw Object.assign(new Error('HTTP 429'), { status: 429 }); } return w.net.details(ids, cc); } };
  const r = await checkCategories({ net, gate: g, state, cfg, now: w.t, log: quiet });
  assert.deepEqual([r.asked, r.got, r.why], [9, 4, ' (HTTP 429)']);
  const first = new Set(Object.values(w.cat).flatMap((l) => Object.values(l).flatMap((x) => x.map((ids) => ids[0]))));
  assert.ok(Object.keys(state.apps).length === 4 && Object.keys(state.apps).every((id) => first.has(id))); // the best places are asked for first
  assert.deepEqual([doneDay(state, D0, 'cdays'), due(state, w.t + 3 * 36e5, 'cdays')], [false, true]);
  w.log.length = 0;
  const r2 = await checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t + 3 * 36e5, log: quiet });
  assert.deepEqual([r2.got, w.log.filter((x) => x.startsWith('details us')).map((x) => +x.split(' ')[2]).reduce((a, b) => a + b)], [9, 5]);
  assert.deepEqual([doneDay(state, D0, 'cdays'), Object.values(state.apps).every((a) => a.i.length === 0)], [true, true]);
});

test('categories: an app is followed 7 days after its last category chart; apps of all categories 14 days, as before', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const both = async () => { await checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet }); await checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet }); };
  await both();
  w.cat.in.TOOLS = [['in.app'], []];
  w.ch.in.am = ['big.app']; // late.app was only here
  for (let d = 1; d <= 7; d++) { w.t += DAY; await both(); }
  assert.deepEqual([state.apps['cat.in'].i.length, state.apps['late.app'].i.length], [7, 7]);
  w.t += DAY;
  await both();
  assert.deepEqual([state.apps['cat.in'], state.apps['late.app'].i.length], [undefined, 8]);
  for (let d = 9; d <= 15; d++) { w.t += DAY; await both(); }
  assert.equal(state.apps['late.app'], undefined);
});

test('categories counted while Google was updating (by hand) are counted again by the night run', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const both = async (t) => { w.t = t; await checkMarket({ net: w.net, gate: gate(), state, cfg, now: t, log: quiet }); await checkCategories({ net: w.net, gate: gate(), state, cfg, now: t, log: quiet }); };
  await both(T0);
  await both(T0 + 14 * 36e5); // 14:37 UTC: only a part of the next day's installs
  assert.ok(state.apps['cat.in'].i[0] < 400 && !doneDay(state, D0 + 1, 'cdays'));
  await both(T0 + DAY);
  assert.deepEqual([state.apps['cat.in'].i, state.apps['big.app'].i, doneDay(state, D0 + 1, 'cdays')], [[400], [5e6], true]);
});

test('category files: Trending, Top free and Top new of each category, worldwide and by country, with places, shares and moves', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  const day2 = { net: w.net, state, cfg, log: quiet };
  const both = async () => { await checkMarket({ ...day2, gate: gate(), now: w.t }); buildMarket(state, cfg, GEO); await checkCategories({ ...day2, gate: gate(), now: w.t }); return buildMarket(state, cfg, GEO).files; };
  w.cat.us.FAMILY = [['cat.game', 'us.app', 'a.game'], []];
  const list = (f, r, l) => f.L[r][l].i.map((i) => f.apps[i].id);
  const f1 = await both();
  const ix = f1.get('index.json');
  // only categories with a chart are offered: [address, name, apps followed, their installs a day]
  assert.deepEqual(ix.cats, { a: [['tools', 'Tools', 8, 0], ['kids', 'Kids', 1, 0]], g: [['puzzle', 'Puzzle', 3, 0], ['kids', 'Kids', 2, 0]] });
  assert.deepEqual([ix.cat, ix.cd, ix.cdays, ix.cby, ix.sh], [w.t, dateOf(D0), 1, 'charts', 512]);
  const t1 = f1.get('c/a-tools.json');
  // before the second check: by chart places (India counts most here)
  assert.deepEqual(list(t1, 'ww', 'trend').slice(0, 2), ['big.app', 'in.app']);
  assert.deepEqual([list(t1, 'in', 'free'), list(t1, 'in', 'new'), list(t1, 'us', 'free')], [['in.app', 'big.app', 'cat.in'], ['cat.new'], ['big.app', 'us.app']]);
  assert.deepEqual([t1.L.in.free.m, t1.L.in.free.c.length, t1.L.ww.free.c], [undefined, 3, undefined]);
  assert.equal(t1.apps.find((x) => x.id === 'cat.in').g, undefined); // the category's name is not repeated for each app
  // Kids: one chart of Google with apps and games: each kind has its own
  assert.deepEqual([list(f1.get('c/a-kids.json'), 'us', 'free'), list(f1.get('c/g-kids.json'), 'us', 'free')], [['us.app'], ['cat.game', 'a.game']]);
  assert.equal(f1.get('c/g-kids.json').apps[0].g, 'Tools'); // (every made-up app has this name)

  w.t += DAY;
  w.cat.in.TOOLS = [['cat.in', 'in.app', 'big.app'], ['cat.new']];
  const f2 = await both();
  assert.deepEqual([f2.get('index.json').cby, f2.get('index.json').cats.a[0]], ['daily', ['tools', 'Tools', 8, 5e6 + 40000 + 30000 + 700 + 900 + 5000 + 400 + 90]]);
  const t2 = f2.get('c/a-tools.json');
  assert.deepEqual(list(t2, 'ww', 'trend'), ['big.app', 'in.app', 'us.app', 'late.app', 'jp.only', 'new.app', 'cat.in', 'cat.new']); // also the ones that are in the charts of all apps only
  assert.deepEqual([list(t2, 'in', 'free'), t2.L.in.free.m, t2.L.ww.trend.m], [['cat.in', 'in.app', 'big.app'], [2, -1, -1], undefined]);
  // Trending in India: its charts' apps, by worldwide installs x India's share
  const est = t2.L.in.trend.i.map((i, j) => t2.apps[i].d * t2.L.in.trend.c[j]);
  assert.ok(est.length === 6 && est.every((x, i) => !i || est[i - 1] >= x));
  assert.ok(!list(t2, 'in', 'trend').includes('us.app'));
  // the details: places in its categories' charts, its own category first
  const det = (f, id) => f.get(`h/${shardOf(id, 512)}.json`)[id];
  assert.deepEqual([det(f2, 'us.app').G, det(f2, 'us.app').F], [[['a-tools', 'us2', ''], ['a-kids', 'us1', '']], 'us2']);
  assert.deepEqual([det(f2, 'cat.in').G, det(f2, 'cat.in').F, det(f2, 'cat.in').v], [[['a-tools', 'in1', '']], undefined, [400]]);
  assert.match(det(f2, 'cat.in').S, /^in\d+ us\d+ jp\d+$/);
  // moves: against the day before, also after a part one alone, and when the files are made again
  w.t += DAY;
  w.apps['cat.in'].n += 1e6;
  const f3 = await both();
  const t3 = f3.get('c/a-tools.json');
  assert.deepEqual([list(t3, 'ww', 'trend').slice(0, 3), t3.L.ww.trend.m.slice(0, 3)], [['big.app', 'cat.in', 'in.app'], [0, 5, -1]]);
  assert.deepEqual(buildMarket(state, cfg, GEO).files.get('c/a-tools.json').L.ww.trend.m, t3.L.ww.trend.m);
  // a country whose category charts fail: its lists of the day before, marked
  w.t += DAY;
  w.catFail = ['us'];
  const f4 = await both();
  assert.deepEqual([f4.get('c/a-tools.json').L.us.old, f4.get('c/a-tools.json').L.in.old], [dateOf(D0 + 2), undefined]);
  // the page and the state stay whole through a save
  assert.deepEqual(JSON.parse(JSON.stringify(state)).ctop.F['a-tools'].ids.length, 8);
});

test('categories counted for the first time later than the rest: all categories keep their daily order', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  await checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  w.t += DAY;
  await checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  for (let i = 0; i < 40; i++) { w.apps[`more.${i}`] = { n: 1000, day: 10 }; w.cat.in.TOOLS[0].push(`more.${i}`); }
  await checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  const ix = buildMarket(state, cfg, GEO).files.get('index.json');
  assert.deepEqual([ix.by, ix.cby, ix.days, ix.cdays], ['daily', 'charts', 2, 1]);
});

test('placeFactors: place among all apps / place in the category, by the apps in both charts', () => {
  const tops = { in: new Map([['a', 1], ['b', 10], ['c', 21]]), us: new Map([['a', 30]]), jp: new Map() };
  const cats = { in: { X: ['a', 'b', 'c', 'd'], Y: ['e'] }, us: { X: ['a'] }, jp: { X: ['d'] } };
  const f = placeFactors(tops, cats);
  assert.ok(Math.abs(f('in', 'X') - 5) < 1e-9); // median of 1, 5, 7
  assert.ok(f('us', 'X') > 5 && f('us', 'X') < 30); // one app in both: drawn to the usual factor
  assert.equal(f('jp', 'X'), 201); // none in the first 200: its #1 is below them
  assert.equal(Math.round(f('in', 'Y')), 300); // nothing known about the category
});

test('country shares: a place below the 200 of all apps counts by the category chart; in no chart: least', async () => {
  const w = catWorld();
  const state = newState();
  const cfg = { ...CFG, catsPerRequest: 60 };
  await checkMarket({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  const share = (id, cc) => Number(new RegExp(`${cc}(\\d+)`).exec(buildMarket(state, cfg, GEO).files.get(`h/${shardOf(id, 512)}.json`)[id].S || '')?.[1] || 0);
  const before = share('in.app', 'us');
  w.cat.us.TOOLS = [['big.app', 'us.app', 'in.app'], []];
  await checkCategories({ net: w.net, gate: gate(), state, cfg, now: w.t, log: quiet });
  assert.ok(share('in.app', 'us') > before && share('in.app', 'in') > share('in.app', 'us')); // #1 of all in India; in the US only #3 of Tools
  assert.ok(share('us.app', 'us') > 5 * share('us.app', 'in'));
});

test('country shares: an app of one country is small elsewhere; the countries not followed count by their language', () => {
  const geo = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url))).geo;
  const C = Object.keys(geo.M);
  const of = (pos, k = 'a', end = Object.fromEntries(C.map((c) => [c, 1500]))) => {
    const s = countryShares({ pos, end }, k, geo);
    return { s, all: Object.values(s).reduce((x, y) => x + y, 0) };
  };
  const everywhere = of(Object.fromEntries(C.map((c) => [c, 5])));
  assert.ok(Math.abs(everywhere.all - 0.7) < 0.005); // the same place everywhere: the country sizes, 30% for the others
  assert.ok(Math.abs(everywhere.s.in / everywhere.s.us - geo.M.in / geo.M.us) < 1e-9);
  assert.ok(of({ in: 10 }).s.in > 0.85); // PhonePe
  assert.ok(of({ br: 40 }).s.br > 0.75 && of({ br: 40 }).s.br > 10 * of({ br: 40 }).s.in);
  // charted in Mexico: the other countries (many speak Spanish) count more than for an app charted in Japan
  const rest = (x) => 1 - x.all;
  assert.ok(rest(of({ mx: 10 })) > 1.5 * rest(of({ jp: 10 })));
  // more countries with a place: the ones without are worth more, never more than their chart's end
  const inUs = (n) => of(Object.fromEntries(C.filter((c) => c !== 'us').slice(0, n).map((c) => [c, 50])));
  const part = (n) => (inUs(n).s.us / geo.M.us) / (inUs(n).s.in / geo.M.in);
  assert.ok(part(2) > part(1) && part(8) > part(2) && part(20) > part(8) && part(20) < (1500 / 50) ** -0.7);
  assert.deepEqual(of({}).s, countryShares({ pos: {} }, 'g', geo)); // no place at all: the country sizes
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

test('shardOf: names in hex digits, the same for the page (index.json has their number)', () => {
  const many = new Set(Array.from({ length: 9000 }, (_, i) => shardOf(`com.example.app${i}`, 512)));
  assert.ok(many.size > 500 && [...many].every((x) => /^[01]?[0-9a-f]{2}$/.test(x)));
  assert.equal(shardOf('com.whatsapp'), shardOf('com.whatsapp'));
  const s = new Set(Array.from({ length: 5000 }, (_, i) => shardOf(`com.example.app${i}`)));
  assert.ok(s.size > 240 && [...s].every((x) => /^[0-9a-f]{2}$/.test(x)));
});

test('the lists the charts are asked for', () => {
  assert.deepEqual(LISTS.map((l) => l[0]), ['af', 'an', 'am', 'gf', 'gn', 'gm']);
});
