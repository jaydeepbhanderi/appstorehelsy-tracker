// Tests of the country andaaj model (scripts/geo.mjs). Run: npm test
// Expected values are the reviewed test vectors of the model spec (floats compared to 1e-4).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DAY,
  lr,
  est30,
  r30,
  rowDate,
  rowTime,
  reviewsDue,
  relMsOf,
  windowOf,
  chartPart,
  shares,
  confidence,
  isPreinstalled,
  shownSet,
  toLines,
  linesStr,
  stepTotals,
  fitA,
  fitB,
  nextB,
  adjustOffChart,
  mixOf,
  refreshE,
  calibrate,
} from './geo.mjs';
import { farUnder } from './play.mjs';
import { dayNow, H_FILES, hFileOf, readSeries, recordAll, shardOf } from './series.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The tests use fixed copies of the first 3 topics (scripts/fixtures/topics/): the live topics/ change from the page.
const TROOT = path.join(ROOT, 'scripts/fixtures');
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).geo;
const P = G.params;

const near = (got, want, msg = '') => assert.ok(Math.abs(got - want) <= 1e-4, `${msg} got ${got}, want ${want}`);
const nearObj = (got, want, msg = '') => {
  for (const [k, v] of Object.entries(want)) near(got[k], v, `${msg} ${k}:`);
};
const sumV = (o) => Object.values(o).reduce((s, x) => s + x, 0);

// Toy config: 2 tracked countries, 2 languages
const GT = { version: 1, M: { aa: 4, bb: 1 }, row: { en: 1, other: 1 }, langs: ['en', 'xx'],
  mix: { aa: { en: 1 }, bb: { xx: 0.8, en: 0.2 } }, propensity: { en: 1, xx: 2 }, groups: { en: ['aa'] } };
const PT = { b: 1, phi0: 0.5, rho: 1, lamChart: 0.5, lamNoChart: 0.8, lamBase: 0.8, n0: 10,
  minReviewsNoChart: 10, showMinReviews: 5, showMinBucketShare: 0.5 };
const snapsBB = [{ pos: { bb: 10 }, fail: [] }];
const noChart = [{ pos: {}, fail: [] }];
const n4 = { en: 20, xx: 10 };

test('T1 lr: largest remainder, sums exactly', () => {
  assert.deepEqual(lr(10, { a: 1, b: 1, c: 1 }), { a: 4, b: 3, c: 3 });
  assert.deepEqual(lr(7, { x: 0.5, y: 0.3, z: 0.2 }), { x: 4, y: 2, z: 1 });
  assert.deepEqual(lr(0, { x: 1 }), { x: 0 });
  const eq = Object.fromEntries(Array.from({ length: 22 }, (_, i) => ['c' + String(i).padStart(2, '0'), 1]));
  const r = lr(20, eq);
  assert.deepEqual(Object.keys(r).filter((k) => !r[k]), ['c20', 'c21']);
  assert.equal(sumV(r), 20);
  assert.deepEqual(lr(5, { a: 0, b: 0 }), { a: 0, b: 5 }); // no weights: everything to the last key
});

test('T2 est30', () => {
  const F = 1e12 + 31 * DAY;
  const cut = F - DAY;
  const e = (times, rel = null, n = times.length) => est30({ n, times, fetchedAt: F }, rel);
  near(e([cut - 1 * DAY, cut - 10 * DAY, cut - 40 * DAY]), 2);
  near(e([cut - 1 * DAY, cut - 9 * DAY], cut - 10 * DAY), 6);
  near(e(Array.from({ length: 150 }, (_, i) => cut - (i / 149) * 5 * DAY)), 900);
  near(e([cut - 2 * 3600e3]), 1);
  near(e([]), 0);
  const f = [
    ...Array.from({ length: 40 }, (_, i) => cut - (i + 0.5) * 0.7 * DAY),
    ...Array.from({ length: 110 }, (_, i) => cut - (31 + i * 0.1) * DAY),
  ];
  near(e(f), 40);
});

test('T2b saved values, row dates, release-date doubt', () => {
  assert.equal(r30(8.666), 8.7);
  assert.equal(r30(519.4), 519);
  assert.equal(rowDate(Date.UTC(2026, 11, 18, 22, 17)), 20261218);
  assert.equal(rowTime([20261218]), Date.UTC(2026, 11, 18));
  const now = Date.UTC(2026, 11, 18);
  assert.equal(relMsOf({ rel: '2026-12-10', ratings: 50 }, now), Date.UTC(2026, 11, 10));
  assert.equal(relMsOf({ rel: '2026-12-10', ratings: 200000 }, now), null); // too many ratings for a new app
  assert.equal(relMsOf({ rel: '2026-12-10', upd: Date.UTC(2026, 10, 1) }, now), null); // updated before release
  assert.equal(relMsOf({ rel: null }, now), null);
});

test('T3 chart weights and shares without reviews', () => {
  const c = chartPart(snapsBB, GT, PT);
  assert.equal(c.k, 1);
  nearObj(c.w, { aa: 0.0071, bb: 0.1, ROW_en: 0.0214, ROW_other: 0.0214 }, 'w');
  const r = shares(snapsBB, null, GT, PT);
  nearObj(r.sCh, { aa: 0.0472, bb: 0.6671, ROW_en: 0.1429, ROW_other: 0.1429 }, 'sCh');
  assert.equal(r.lam, 0);
  nearObj(r.s, r.sCh, 's');
});

test('T3b failed chart request is skipped', () => {
  const snaps = [{ pos: { bb: 10 } }, { pos: {} }, { pos: { bb: 5 } }, { pos: {}, fail: ['bb'] }];
  const r = shares(snaps, null, GT, PT);
  near(r.w.bb, (0.1 + 0.5 * Math.sqrt(1 / 2) / 200 + 0.2) / 3, 'w_bb');
  near(r.w.bb, 0.1006);
  near(r.w.aa, 0.0071);
  nearObj(r.sCh, { aa: 0.0469, bb: 0.6674, ROW_en: 0.1429, ROW_other: 0.1429 }, 'sCh');
});

test('T4 shares with reviews', () => {
  const r = shares(snapsBB, n4, GT, PT);
  nearObj(r.bucketShare.en, { aa: 0.1458, bb: 0.4125, ROW_en: 0.4417 }, 'part_en');
  nearObj(r.bucketShare.xx, { bb: 1 }, 'part_xx');
  nearObj(r.sRev, { aa: 0.1, bb: 0.4543, ROW_en: 0.3029, ROW_other: 0.1429 }, 'sRev');
  near(r.lam, 0.375);
  nearObj(r.s, { aa: 0.067, bb: 0.5873, ROW_en: 0.2029, ROW_other: 0.1429 }, 's');
  near(r.lamB, 0.6);
  nearObj(r.base, { aa: 0.0789, bb: 0.5394, ROW_en: 0.2389, ROW_other: 0.1429 }, 'base');
  near(r.tv, 0.2128);
});

test('T4n reviews, no chart', () => {
  const r = shares(noChart, n4, GT, PT);
  assert.equal(r.k, 0);
  nearObj(r.sCh, { aa: 0.5714, bb: 0.1429, ROW_en: 0.1429, ROW_other: 0.1429 }, 'sCh');
  near(r.lam, 0.6);
  nearObj(r.s, { aa: 0.5451, bb: 0.1758, ROW_en: 0.1363, ROW_other: 0.1429 }, 's');
});

test('T5 confidence', () => {
  const cases = [
    [0, 9, null, false, null],
    [0, 10, 0.1, false, 'l'],
    [1, 500, 0.1, false, 'l'],
    [3, 29, 0.1, false, 'l'],
    [3, 30, 0.1, false, 'm'],
    [8, 30, 0.4, false, 'h'],
    [8, 30, 0.41, false, 'm'],
    [8, 29, 0.1, false, 'm'],
    [22, 9999, 0.1, true, 'l'],
    [8, 0, null, false, 'm'],
  ];
  for (const [k, N, tv, pre, want] of cases) assert.equal(confidence({ k, N, tv }, pre, P), want, JSON.stringify({ k, N, tv, pre }));
  assert.ok(isPreinstalled('com.google.android.apps.photos', 'Google LLC', 1, G));
  assert.ok(isPreinstalled('x.y', 'Samsung Electronics Co., Ltd.', 1, G));
  assert.ok(isPreinstalled('x.y', 'Someone', 1e9, G));
  assert.ok(!isPreinstalled('ws.clockthevault', 'WS INFOTECH', 52361385, G));
});

test('T6 shown countries and lines (toy)', () => {
  const r = shares(snapsBB, n4, GT, PT);
  const sh = shownSet(snapsBB, r, n4, GT, PT);
  assert.deepEqual([...sh], ['bb']);
  assert.deepEqual(toLines(r.s, sh, GT), { bb: 5873, E: 2698, R: 1429 });
  assert.deepEqual(toLines(r.base, sh, GT), { bb: 5394, E: 3177, R: 1429 });

  const n2 = { en: 20, xx: 4 }; // xx below showMinReviews
  const r2 = shares(noChart, n2, GT, PT);
  const sh2 = shownSet(noChart, r2, n2, GT, PT);
  assert.deepEqual([...sh2], []);
  near(r2.lam, 0.5647);
  assert.deepEqual(toLines(r2.s, sh2, GT), { E: 7340, R: 2660 });

  const r3 = shares(noChart, n4, GT, PT);
  const sh3 = shownSet(noChart, r3, n4, GT, PT);
  assert.deepEqual([...sh3], ['bb']); // aa gets 77 % of en but en never singles out a country
  near(r3.bucketShare.xx.bb, 1);
  assert.deepEqual(toLines(r3.s, sh3, GT), { E: 6813, bb: 1758, R: 1429 });
  assert.equal(linesStr(toLines(r3.s, sh3, GT)), 'E6813 bb1758 R1429');
});

test('T7 per-country totals', () => {
  const s = { aa: 0.5, bb: 0.3, ROW_en: 0.2 };
  const base = { aa: 0.6, bb: 0.2, ROW_en: 0.2 };
  const T = (st) => [st.T.aa, st.T.bb, st.T.ROW_en];
  let st = stepTotals(undefined, { t: 1, inst: 1000, s, base, young: false, flags: 1, version: 1 });
  assert.deepEqual(T(st), [600, 200, 200]);
  assert.equal(st.e, 1);
  assert.deepEqual(T(stepTotals(undefined, { t: 1, inst: 1000, s, base, young: true, flags: 1, version: 1 })), [500, 300, 200]);
  st = stepTotals(st, { t: 1, inst: 1000, s, base, flags: 1, version: 1 });
  assert.deepEqual(T(st), [600, 200, 200]);
  st = stepTotals(st, { t: 2, inst: 1007, s, base, flags: 1, version: 1 });
  assert.deepEqual(T(st), [604, 202, 201]);
  st = stepTotals(st, { t: 3, inst: 1007, s: null, base: null, flags: 0, version: 1 });
  assert.deepEqual(T(st), [604, 202, 201]);
  st = stepTotals(st, { t: 4, inst: 1010, s: null, base: null, flags: 0, version: 1 });
  assert.deepEqual(T(st), [606, 203, 201]);
  st = stepTotals(st, { t: 5, inst: 900, s, base, flags: 1, version: 1 });
  assert.deepEqual(T(st), [540, 181, 179]);
  st = stepTotals(st, { t: 6, inst: 950, s, base, flags: 3, version: 1 });
  assert.deepEqual(T(st), [570, 190, 190]);
  assert.equal(st.e, 3);
  st = stepTotals(st, { t: 7, inst: 960, s, base, flags: 3, version: 2 });
  assert.deepEqual(T(st), [576, 192, 192]);
  assert.equal(sumV(st.T), 960);
  // no state and no estimate: no state
  assert.equal(stepTotals(undefined, { t: 1, inst: 5, s: null, base: null, flags: 0, version: 1 }), undefined);
});

// 40 synthetic apps whose installs follow the model exactly at b = 0.8 (fixed seed)
function synthApps() {
  const C = Object.keys(G.M);
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const apps = [];
  for (let i = 0; i < 40; i++) {
    const pos = {};
    const kk = 1 + Math.floor(rnd() * 10);
    for (let j = 0; j < kk; j++) pos[C[Math.floor(rnd() * C.length)]] = 1 + Math.floor(rnd() * 200);
    const snaps = [{ pos, fail: [] }];
    const cat = i % 4 === 0 ? 'TOOLS' : 'PHOTOGRAPHY';
    const W = sumV(chartPart(snaps, G, { ...P, b: 0.8 }).w);
    apps.push({ id: 'app' + i, D: (cat === 'TOOLS' ? 6000 : 2000) * W, cat, snaps, k: Object.keys(pos).length, pre: false, age: null });
  }
  return apps;
}
const CB = { ...G.calib };

test('T8 calibration: fitB and nextB', () => {
  const fb = fitB(synthApps(), G, P, CB.bGrid, CB.catShrink);
  assert.equal(fb.b, 0.8);
  near(fb.mad, 0);
  near(fb.A.PHOTOGRAPHY, 2000);
  near(fb.A.TOOLS, 6000);
  const run = (days, bStar) => {
    let cal = {};
    for (let d = 0; d < days; d++) cal = { ...cal, ...nextB(cal, bStar, P, CB) };
    return cal;
  };
  const c1 = run(15, 0.8);
  near(c1.bE, 0.7771);
  assert.equal(c1.days, 15);
  near(c1.bUsed, 0.8);
  const c2 = run(13, 1.0);
  near(c2.bE, 0.9153);
  near(c2.bUsed, 0.7);
  const c3 = run(60, 1.0);
  near(c3.bE, 0.9995);
  near(c3.bUsed, 0.9);
});

test('T8b calibrate: keyed to the snapshot time, A per category', () => {
  const apps = synthApps();
  const t = Date.UTC(2026, 11, 25);
  const c1 = calibrate(null, apps, t, G, P, CB);
  assert.equal(c1.days, 1);
  assert.equal(c1.last, t);
  assert.equal(c1.bUsed, 0.7); // not switched before minDays
  assert.deepEqual(c1.hist, [['2026-12-25', 0.8, c1.A.PHOTOGRAPHY, 40, 0]]);
  assert.deepEqual(calibrate(c1, apps, t, G, P, CB), c1); // same snapshot again: no change
  assert.equal(calibrate(c1, apps, t + 3 * 3600e3, G, P, CB).days, 1); // collector re-run the same day
  const c2 = calibrate(c1, apps, t + DAY, G, P, CB);
  assert.equal(c2.days, 2);
  near(c2.bE, 0.71);
  // fewer than minApps eligible apps: nothing runs
  assert.equal(calibrate(null, apps.slice(0, 19), t, G, P, CB).days, 0);
  // fitA at the true b gives the true levels
  const fa = fitA(apps, G, { ...P, b: 0.8 }, CB.catShrink);
  near(fa.A.TOOLS, 6000);
  near(fa.mad, 0);
});

test('T8d excess flag counts consecutive days only', () => {
  const t = Date.UTC(2026, 11, 25);
  const day = (cal, d, D0) => {
    const apps = synthApps();
    apps[0].D = D0 === undefined ? apps[0].D * 10 : D0; // app0: 10x what its charts explain
    return calibrate(cal, apps, t + d * DAY, G, P, CB);
  };
  let cal = null;
  for (let d = 0; d < 7; d++) cal = day(cal, d);
  assert.deepEqual(cal.over, { app0: 7 });
  cal = day(cal, 7, null); // no d7 today: not measured, so the run of days ends
  assert.deepEqual(cal.over, {});
  cal = day(cal, 8);
  assert.deepEqual(cal.over, { app0: 1 });
});

test('T8c weekly E refresh keeps E when reviews match the model', () => {
  const sCh = shares([{ pos: { us: 3, de: 17, jp: 10 } }], null, G, P).sCh;
  // reviews exactly as the charts predict with propensity 1 -> E_new = 1 for every language with mass
  const mass = {};
  for (const [x, v] of Object.entries(sCh)) for (const [L, p] of Object.entries(mixOf(G, x))) mass[L] = (mass[L] || 0) + v * p;
  const tot = sumV(mass);
  const n30 = Object.fromEntries(Object.entries(mass).map(([L, m]) => [L, (300 * m) / tot]));
  const E = refreshE([{ n30, sCh }, { n30, sCh }], G, G.propensity, CB);
  near(E.en, 0.7 * G.propensity.en + 0.3);
  near(E.ko, G.propensity.ko); // no Korean mass predicted: unchanged
});

test('T9 off-chart adjustment', () => {
  const r = shares(snapsBB, null, GT, PT);
  const ch = new Set(['bb']);
  nearObj(adjustOffChart(r, ch, 100, 1000, 0.5), { aa: 0.0271, bb: 0.8086, ROW_en: 0.0822, ROW_other: 0.0822 }, 'D100');
  nearObj(adjustOffChart(r, ch, 200, 1000, 0.5), { aa: 0.0599, bb: 0.5775, ROW_en: 0.1813, ROW_other: 0.1813 }, 'D200');
  nearObj(adjustOffChart(r, ch, 400, 1000, 0.5), { aa: 0.0838, bb: 0.4084, ROW_en: 0.2539, ROW_other: 0.2539 }, 'D400');
  const ra = shares(snapsBB, n4, GT, PT, { A: 1000, D: 400, beta: 0.5 });
  nearObj(ra.sCh, { aa: 0.0838, bb: 0.4084, ROW_en: 0.2539, ROW_other: 0.2539 }, 'sCh');
  nearObj(ra.s, { aa: 0.0971, bb: 0.3548, ROW_en: 0.2942, ROW_other: 0.2539 }, 's');
});

test('T10 real config regression', () => {
  const pk = [{ pos: { pk: 79 }, fail: [] }];
  const r = shares(pk, null, G, P);
  near(Object.entries(r.sCh).filter(([k]) => k.startsWith('ROW_')).reduce((s, [, v]) => s + v, 0), 0.2962, 'ROW');
  const r2 = shares([{ pos: { us: 3, it: 50 } }], null, G, P);
  near(Object.entries(r2.sCh).filter(([k]) => k.startsWith('ROW_')).reduce((s, [, v]) => s + v, 0), 0.2962, 'ROW any app');
  const top = Object.entries(r.sCh).sort((a, b) => b[1] - a[1]).slice(0, 5);
  assert.deepEqual(top.map(([k]) => k), ['pk', 'in', 'ROW_en', 'ROW_es', 'ROW_other']);
  nearObj(Object.fromEntries(top), { pk: 0.2836, in: 0.1235, ROW_en: 0.0862, ROW_es: 0.0635, ROW_other: 0.0616 }, 'Clock Vault');

  const cvN = { en: 519, pt: 7, id: 3, es: 19, tr: 4, ar: 22, ru: 3, fr: 17, it: 2 };
  const cv = shares(pk, cvN, G, P);
  assert.equal(cv.k, 1);
  near(cv.N, 596);
  near(cv.lam, 0.4917);
  const cvS = shownSet(pk, cv, cvN, G, P);
  assert.deepEqual([...cvS], ['pk', 'br']);
  assert.equal(linesStr(toLines(cv.s, cvS, G)), 'E3521 pk3464 R1673 S608 A411 br323');
  assert.equal(linesStr(toLines(cv.base, cvS, G)), 'E3899 pk3841 R1330 S398 A333 br199');
  assert.equal(confidence(cv, false, P), 'l');

  const am = [{ pos: { us: 3, br: 149, de: 17, gb: 2, mx: 70, jp: 10, fr: 13, it: 14, es: 8 }, fail: [] }];
  const amN = { en: 290.8, pt: 15, es: 124, de: 112, ja: 59, ru: 1, fr: 52, it: 129, ko: 1 };
  const ar = shares(am, amN, G, P);
  assert.equal(ar.k, 9);
  near(ar.lam, 0.4937);
  near(ar.tv, 0.2809);
  assert.equal(confidence(ar, false, P), 'h');
  assert.equal(
    linesStr(toLines(ar.s, shownSet(am, ar, amN, G, P), G)),
    'us3280 R1158 E962 de843 it748 gb634 S611 jp508 es290 mx270 br259 fr233 A204'
  );

  const v0N = { en: 60, es: 9, ar: 3, pt: 2, id: 2 };
  const v0 = shares(noChart, v0N, G, P);
  near(v0.lam, 0.707);
  const v0S = shownSet(noChart, v0, v0N, G, P);
  assert.deepEqual([...v0S], []);
  assert.equal(confidence(v0, false, P), 'l');
  assert.equal(linesStr(toLines(v0.s, v0S, G)), 'E6643 R1956 S978 A423');
});

test('snapshot window: 7 snapshots, 7.5 days, first point, failed charts', () => {
  const t0 = Date.UTC(2026, 11, 1);
  const hist = {
    snaps: Array.from({ length: 10 }, (_, i) => t0 + i * DAY),
    apps: { a: [null, 1, 2, 3, 4, 5, 6, 7, 8, 9], b: [null, null, null, null, null, null, null, null, 8, 9] },
    ranks: { a: { 'pk|TOOLS': { 9: 79, 8: 70 }, 'in|TOOLS': { 9: 150 } }, b: { 'us|PHOTOGRAPHY': { 9: 5 } } },
    chartFail: { 9: ['in|TOOLS', 'us|PHOTOGRAPHY'], 8: ['jp|TOOLS'] },
  };
  const w = windowOf(hist, 'a', { genre: 'Tools' }, P);
  assert.equal(w.length, 7);
  assert.deepEqual(w[0], { pos: { pk: 79, in: 150 }, fail: ['in'] });
  assert.deepEqual(w[1], { pos: { pk: 70 }, fail: ['jp'] });
  const wb = windowOf(hist, 'b', { genre: 'Photography' }, P);
  assert.equal(wb.length, 2); // starts at the app's first point
  assert.deepEqual(wb[0].fail, ['us']);
  const gap = { ...hist, snaps: hist.snaps.map((t, i) => (i < 9 ? t - 5 * DAY : t)) }; // snapshot 8 is 6 days back, 6 is 8
  assert.equal(windowOf(gap, 'a', { genre: 'Tools' }, P).length, 3); // stops at snapshots older than 7.5 days
  assert.deepEqual(windowOf(hist, 'new', { ranks: { jp: { c: 'TOOLS', p: 3 } } }, P), [{ pos: { jp: 3 }, fail: [] }]);
});

test('reviews due: never fetched first, then most overdue, capped', () => {
  const R = G.reviews;
  const rows = {
    old: [[20261201, 5, 1]],
    recent: [[20261210, 5, 1]],
    tiny: [[20261101, 1], [20261115, 1]], // small app: every 42 days
    tinyOld: [[20261001, 1], [20261101, 1]],
  };
  const cands = ['old', 'recent', 'tiny', 'tinyOld', 'n1', 'n2'].map((id, i) => ({ id, m: i }));
  assert.deepEqual(reviewsDue(cands, rows, '2026-12-18', R, 10), ['n2', 'n1', 'tinyOld', 'old']);
  assert.deepEqual(reviewsDue(cands, rows, '2026-12-14', R, 10), ['n2', 'n1', 'tinyOld']); // 13 days: not yet
  assert.equal(reviewsDue(cands, rows, '2026-12-18', { ...R, extraApps: 1 }, 10).length, 2); // ceil(10/14) + 1
});

// A temporary copy of the repo's build inputs (scripts, config, topics, today's real data/*.json).
function tmpRepo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'geo-build-'));
  fs.mkdirSync(path.join(tmp, 'scripts'));
  fs.mkdirSync(path.join(tmp, 'data'));
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => x.endsWith('.mjs') && !x.includes('.test.'))) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(tmp, 'scripts', f));
  fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(tmp, 'config.json'));
  // build.mjs -> requests.mjs (GitHub minutes), listing.mjs (site/l) -> discover.mjs imports google-play-scraper
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  fs.cpSync(path.join(TROOT, 'topics'), path.join(tmp, 'topics'), { recursive: true });
  for (const f of ['apps.json', 'history.json', 'last-run.json', 'ticks.json', 'series.json']) {
    if (fs.existsSync(path.join(ROOT, 'data', f))) fs.copyFileSync(path.join(ROOT, 'data', f), path.join(tmp, 'data', f));
  }
  return tmp;
}
const siteFiles = (tmp) => [
  'site/topics.json',
  'site/data.json',
  ...fs.readdirSync(path.join(tmp, 'site/t')).sort().map((f) => 'site/t/' + f),
  ...(fs.existsSync(path.join(tmp, 'site/h')) ? fs.readdirSync(path.join(tmp, 'site/h')).sort().map((f) => 'site/h/' + f) : []),
];

// Property tests on today's real data (data/*.json), chart ranks only, in a temporary copy of the repo.
test('build on real data: lines add up, totals add up, a second build changes nothing', () => {
  const tmp = tmpRepo();
  try {
    const build = () => execFileSync(process.execPath, [path.join(tmp, 'scripts/build.mjs')], { encoding: 'utf8' });
    const files = ['data/geo-state.json', 'data/geo-calib.json'];
    const snap = () => [...files, ...siteFiles(tmp)].map((f) => [f, fs.readFileSync(path.join(tmp, f), 'utf8')]);
    const check = () => {
      const d = JSON.parse(fs.readFileSync(path.join(tmp, 'site/data.json'), 'utf8'));
      const st = JSON.parse(fs.readFileSync(path.join(tmp, 'data/geo-state.json'), 'utf8'));
      // every app once, from all topic files (an app can be in two topics)
      const all = new Map();
      for (const f of siteFiles(tmp).filter((x) => x.startsWith('site/t/'))) {
        for (const a of JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8')).apps) all.set(a.id, a);
      }
      let n = 0;
      for (const a of all.values()) {
        if (!a.g) continue;
        n++;
        for (const s of a.g.slice(1)) assert.equal(s.split(' ').reduce((t, x) => t + +/\d+$/.exec(x)[0], 0), 10000, a.id);
      }
      for (const [id, s] of Object.entries(st.apps)) assert.equal(sumV(s.T), s.inst, id);
      assert.equal(d.geo.n.h + d.geo.n.m + d.geo.n.l, n);
      return { d, st };
    };
    assert.doesNotThrow(build);
    const first = snap();
    const { d, st } = check();
    assert.ok(Object.keys(st.apps).length > 0);
    build();
    assert.deepEqual(snap(), first);

    // Next day: every app gains installs; each country's total grows, and the sum stays exact.
    const hist = JSON.parse(fs.readFileSync(path.join(tmp, 'data/history.json'), 'utf8'));
    const L = hist.snaps.length - 1;
    hist.snaps.push(hist.snaps[L] + DAY);
    for (const [id, arr] of Object.entries(hist.apps)) arr.push(arr[L] == null ? null : arr[L] + 1000 + (id.length % 7) * 333);
    for (const m of Object.values(hist.ranks || {})) for (const k of Object.keys(m)) if (m[k][L] != null) m[k][L + 1] = m[k][L];
    fs.writeFileSync(path.join(tmp, 'data/history.json'), JSON.stringify(hist));
    build();
    const after = check();
    for (const [id, s] of Object.entries(after.st.apps)) {
      const prev = st.apps[id];
      if (prev) s.T.forEach((v, j) => assert.ok(v >= prev.T[j], `${id} total went down`));
    }
    const again = snap();
    build();
    assert.deepEqual(snap(), again);
    assert.ok(d.geo && after.d.geo);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Topic files: an app in two topics is in both files with the same numbers; apps found today are counted (the
// topic's first run is not); an app without a topic is left out; data.json is the gallery file.
test('build: one file per topic, found today, data.json = gallery', () => {
  const tmp = tmpRepo();
  try {
    const apps = JSON.parse(fs.readFileSync(path.join(tmp, 'data/apps.json'), 'utf8'));
    const ticks = JSON.parse(fs.readFileSync(path.join(tmp, 'data/ticks.json'), 'utf8'));
    const ids = Object.keys(apps).filter((id) => apps[id].topics?.gallery && !apps[id].removed && !apps[id].stale);
    assert.ok(ids.length >= 3);
    const chk = Math.max(...JSON.parse(fs.readFileSync(path.join(tmp, 'data/history.json'), 'utf8')).snaps, ...(ticks.checks || []));
    const [both, gone, fresh] = ids;
    // the calendar topic holds only the test app (its start then comes from that app's find time alone)
    for (const a of Object.values(apps)) delete a.topics?.calendar;
    // and no real gallery app counts as found today (the copied data/ is the live data of the day)
    for (const a of Object.values(apps)) if (a.topics?.gallery) a.topics.gallery.base = true;
    apps[both].topics.calendar = { why: 'test', fl: [], fd: chk - 60e3, via: ['search', 'in', 'calendar', 3], base: false, drops: 0 };
    apps[both].sr.calendar = { in: 3, us: 45 };
    apps[fresh].topics.gallery = { ...apps[fresh].topics.gallery, fd: chk - 2 * 60e3, via: ['newchart', 'in', 'PRODUCTIVITY', 172], base: false };
    delete apps[gone].topics;
    fs.writeFileSync(path.join(tmp, 'data/apps.json'), JSON.stringify(apps));
    execFileSync(process.execPath, [path.join(tmp, 'scripts/build.mjs')], { encoding: 'utf8' });
    const rd = (f) => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'));
    const idx = rd('site/topics.json');
    const gal = rd('site/t/gallery.json');
    const cal = rd('site/t/calendar.json');
    assert.deepEqual(rd('site/data.json'), gal);
    // the 3 first topics; topics added from the page (topics/*.json of the live repo) come after them
    assert.deepEqual(idx.topics.map((t) => t.id).slice(0, 3), ['gallery', 'calendar', 'pdf-reader']);
    assert.equal(idx.def, 'gallery');
    for (const t of idx.topics) assert.equal(t.n, rd(`site/t/${t.id}.json`).apps.length, t.id);
    assert.ok(!gal.apps.some((a) => a.id === gone));
    const g1 = gal.apps.find((a) => a.id === both);
    const c1 = cal.apps.find((a) => a.id === both);
    assert.ok(g1 && c1);
    for (const k of ['inst', 'd1', 'g', 'ranks', 'est']) assert.deepEqual(c1[k], g1[k], k);
    // per-topic fields
    assert.deepEqual(c1.sr, { in: 3 }); // only ranks within rankTop
    assert.deepEqual(c1.via, ['search', 'in', 'calendar', 3]);
    assert.equal(c1.base, false);
    assert.equal(g1.base, true);
    assert.equal(cal.topic.id, 'calendar');
    assert.equal(cal.rankTerm, 'calendar');
    const it = (id) => idx.topics.find((t) => t.id === id);
    assert.equal(it('gallery').today, 1);
    assert.equal(it('calendar').today, 1);
    assert.deepEqual(it('gallery').recent, [chk - 2 * 60e3]);
    // a topic's start is never before the tracker's first data, and only the calendar app's find time counts there
    assert.ok(it('gallery').start >= Math.min(...(ticks.checks || [Infinity])));
    assert.equal(it('calendar').start, chk - 60e3);
    // days of data of the calendar topic: snapshots from about its start on (an hour of slack)
    const snapsAll = JSON.parse(fs.readFileSync(path.join(tmp, 'data/history.json'), 'utf8')).snaps;
    assert.equal(cal.snaps, snapsAll.filter((t) => t >= chk - 60e3 - 3600e3).length);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// In-app purchases / ads (collect.mjs reads them from the app page): passed to the topic files only when known.
test('build: iap / ads flags only when known', () => {
  const tmp = tmpRepo();
  try {
    const apps = JSON.parse(fs.readFileSync(path.join(tmp, 'data/apps.json'), 'utf8'));
    const ids = Object.keys(apps).filter((id) => apps[id].topics?.gallery && !apps[id].removed && !apps[id].stale);
    const [yes, no, unknown] = ids;
    Object.assign(apps[yes], { iap: true, ads: true });
    Object.assign(apps[no], { iap: false, ads: false });
    delete apps[unknown].iap;
    delete apps[unknown].ads;
    fs.writeFileSync(path.join(tmp, 'data/apps.json'), JSON.stringify(apps));
    execFileSync(process.execPath, [path.join(tmp, 'scripts/build.mjs')], { encoding: 'utf8' });
    const gal = JSON.parse(fs.readFileSync(path.join(tmp, 'site/t/gallery.json'), 'utf8'));
    const row = (id) => gal.apps.find((a) => a.id === id);
    assert.ok(row(yes) && row(no) && row(unknown));
    assert.equal(row(yes).iap, true);
    assert.equal(row(yes).ads, true);
    assert.equal(row(no).iap, false);
    assert.equal(row(no).ads, false);
    assert.ok(!('iap' in row(unknown)) && !('ads' in row(unknown)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Daily installs history files (site/h/<n>.json, scripts/series.mjs hFileOf, shardOf) for every app of a daily topic with
// a day of data: written only when their content changed, deleted with the app. And "pre" for preinstalled apps.
test('build: daily installs history files (site/h) and the preinstalled flag', () => {
  const tmp = tmpRepo();
  try {
    const build = () => execFileSync(process.execPath, [path.join(tmp, 'scripts/build.mjs')], { encoding: 'utf8' });
    const rd = (f) => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'));
    const hList = () => fs.readdirSync(path.join(tmp, 'site/h')).sort();
    const want = () => {
      const series = readSeries(path.join(tmp, 'data/series.json'));
      recordAll(series, rd('data/ticks.json'));
      const cards = new Map();
      for (const f of fs.readdirSync(path.join(tmp, 'site/t'))) for (const a of rd(`site/t/${f}`).apps) cards.set(a.id, a);
      // (none for an app whose only step so far can be the small part of a day: its card has no number then)
      const small = (a, d) => a.d1 == null && !a.gone && d?.first && farUnder(d.v, a.inst, a.relOk ? a.age : null);
      return new Map([...cards].filter(([id, a]) => !small(a, dayNow(series.apps[id]))).map(([id]) => [id, hFileOf(id, series.apps[id])]).filter(([, h]) => h));
    };
    assert.match(build(), /site\/h: \d+ apps with daily history in \d+ files \(\d+ written, 0 removed\)/);
    const W = want();
    assert.ok(W.size > 50, `${W.size} history files`);
    const file = (id) => `${shardOf(id, H_FILES)}.json`;
    assert.deepEqual(hList(), [...new Set([...W.keys()].map(file))].sort());
    assert.equal(hList().reduce((n, f) => n + Object.keys(rd(`site/h/${f}`)).length, 0), W.size);
    for (const [id, h] of W) {
      const f = rd(`site/h/${file(id)}`)[id];
      assert.deepEqual(f, h, id);
      // (a, r: shared steps; nf: the first day was left out; away: days off Google Play; only when the app has them)
      assert.deepEqual(Object.keys(f).filter((k) => !['a', 'r', 'nf', 'away'].includes(k)), ['id', 'd0', 'v', 'since', 'upd']);
      assert.match(f.d0, /^\d{4}-\d\d-\d\d$/);
      assert.ok(f.v.length >= 1 && f.v.every((x) => x === null || (Number.isInteger(x) && x >= 0)), id);
    }
    // the same data again: no file is written (so upload.mjs sends none of them)
    const mt = new Map(hList().map((f) => [f, fs.statSync(path.join(tmp, 'site/h', f)).mtimeMs]));
    assert.match(build(), /\(0 written, 0 removed\)/);
    for (const [f, t] of mt) assert.equal(fs.statSync(path.join(tmp, 'site/h', f)).mtimeMs, t, f);
    // an app that left every topic goes out of its file (the last one of a file: the file goes too); an app with a new day of
    // installs gets them in its file
    const apps = rd('data/apps.json');
    const shown = [...W.keys()].filter((id) => apps[id] && !apps[id].removed && !apps[id].stale);
    const alone = (id) => Object.keys(rd(`site/h/${file(id)}`)).length === 1;
    const left = shown.find(alone);
    const grew = shown.find((id) => !alone(id) && id !== left);
    delete apps[left].topics;
    fs.writeFileSync(path.join(tmp, 'data/apps.json'), JSON.stringify(apps));
    const ticks = rd('data/ticks.json');
    const r = ticks.apps[grew].at(-1);
    ticks.apps[grew].push([r[2] + DAY, r[1] + 4321, r[2] + DAY]);
    fs.writeFileSync(path.join(tmp, 'data/ticks.json'), JSON.stringify(ticks));
    assert.match(build(), /\(1 written, 1 removed\)/);
    assert.ok(!fs.existsSync(path.join(tmp, 'site/h', file(left))));
    const sum = (v) => v.reduce((t, x) => t + (x || 0), 0);
    const g = rd(`site/h/${file(grew)}`)[grew];
    assert.equal(sum(g.v) - sum(W.get(grew).v), 4321);
    assert.equal(g.d0, W.get(grew).d0);
    assert.ok(g.upd > W.get(grew).upd);
    // preinstalled: Google's and the phone makers' own apps, never other apps
    const gal = rd('site/t/gallery.json');
    const row = (id) => gal.apps.find((a) => a.id === id);
    for (const id of ['com.google.android.apps.photos', 'com.coloros.gallery3d']) if (row(id)) assert.equal(row(id).pre, true, id);
    if (row('com.amazon.clouddrive.photos')) assert.ok(!('pre' in row('com.amazon.clouddrive.photos')));
    assert.ok(gal.apps.every((a) => !('pre' in a) || a.pre === true));
    assert.ok(gal.apps.some((a) => a.pre) && gal.apps.filter((a) => a.pre).length < gal.apps.length / 10);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Apps Google Play no longer shows (scripts/gone.mjs) stay in their topic with their last numbers and "gone": no daily
// number, no chart ranks, not counted as found today, counted in topics.json "gone"; their history file stays.
test('build: apps gone from Google Play stay, with their last numbers', () => {
  const tmp = tmpRepo();
  try {
    const build = () => execFileSync(process.execPath, [path.join(tmp, 'scripts/build.mjs')], { encoding: 'utf8' });
    const rd = (f) => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'));
    const apps = rd('data/apps.json');
    const ticks = rd('data/ticks.json');
    const chk = Math.max(...rd('data/history.json').snaps, ...(ticks.checks || []));
    const ids = Object.keys(apps).filter((id) => apps[id].topics?.gallery && !apps[id].removed && !apps[id].stale && ticks.apps[id]?.length && Object.keys(apps[id].ranks || {}).length);
    const [sure, maybe] = ids;
    assert.ok(sure && maybe);
    for (const a of Object.values(apps)) if (a.topics?.gallery) a.topics.gallery.base = true;
    fs.writeFileSync(path.join(tmp, 'data/apps.json'), JSON.stringify(apps));
    build();
    const before = rd('site/t/gallery.json');
    const was = (id) => before.apps.find((a) => a.id === id);
    assert.ok(was(sure) && was(maybe));
    // removed for sure (3 runs in a row), and found today by a new search (still not "found today": it is gone)
    Object.assign(apps[sure], { removed: true, removedAt: new Date(chk).toISOString().slice(0, 10), missAt: chk - 2 * DAY, miss: 3 });
    apps[sure].topics.gallery = { ...apps[sure].topics.gallery, base: false, fd: chk - 60e3 };
    // missing since the last check only (not sure yet)
    Object.assign(apps[maybe], { missAt: chk - 3600e3, miss: 1, missT: chk - 3600e3 });
    fs.writeFileSync(path.join(tmp, 'data/apps.json'), JSON.stringify(apps));
    assert.match(build(), /gallery \d+ apps \(found today 0, 2 gone from Google Play\)/);
    const gal = rd('site/t/gallery.json');
    const row = (id) => gal.apps.find((a) => a.id === id);
    assert.deepEqual(row(sure).gone, { at: chk - 2 * DAY, sure: true });
    assert.deepEqual(row(maybe).gone, { at: chk - 3600e3, sure: false });
    for (const id of [sure, maybe]) {
      const x = row(id);
      assert.equal(x.d1, null, id);
      assert.deepEqual(x.ranks, {}, id);
      assert.deepEqual(x.mv, {}, id);
      assert.equal(x.inst, was(id).inst, id);
      assert.ok(rd(`site/h/${shardOf(id, H_FILES)}.json`)[id], id);
    }
    assert.equal(gal.apps.length, before.apps.length);
    assert.equal(gal.apps.filter((a) => a.gone).length, 2);
    const it = rd('site/topics.json').topics.find((t) => t.id === 'gallery');
    assert.equal(it.gone, 2);
    assert.equal(it.today, 0);
    assert.equal(it.n, gal.apps.length);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
