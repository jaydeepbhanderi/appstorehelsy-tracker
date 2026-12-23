// Per-country install estimate ("andaaj"). Google Play gives one exact worldwide install count per app; this splits it
// over countries using Top Free chart positions (last 7 days), the phone language of recent reviews and each
// country's Google Play size. Settings: config.json "geo". Pure functions only (no files, no network), so every
// number can be checked by scripts/geo.test.mjs. collect.mjs uses the review helpers, build.mjs everything else.
import { GAMES } from './topics.mjs';

export const DAY = 864e5;
// Play genre -> the chart category used in hist.ranks / hist.chartFail keys ("country|CATEGORY").
const { Sports: _, ...GAME_CATS } = GAMES; // ("Sports" is an app category too)
export const CAT = {
  ...GAME_CATS,
  Photography: 'PHOTOGRAPHY',
  Tools: 'TOOLS',
  Productivity: 'PRODUCTIVITY',
  'Video Players & Editors': 'VIDEO_PLAYERS',
  Personalization: 'PERSONALIZATION',
  Lifestyle: 'LIFESTYLE',
  Business: 'BUSINESS',
  Education: 'EDUCATION',
  'Books & Reference': 'BOOKS_AND_REFERENCE',
  Events: 'EVENTS',
};
// Group lines: hidden countries and ROW groups of these languages share one line; every other hidden key is 'R'.
const LINE = { en: 'E', es: 'S', ar: 'A' };
// Review counts above this per app are scaled down in the calibration fits, so one huge app cannot dominate them.
const REV_CAP = 300;

const sum = (o) => Object.values(o).reduce((s, x) => s + x, 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const norm = (o) => {
  const t = sum(o);
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, t > 0 ? v / t : 0]));
};

// Largest-remainder rounding: whole numbers >= 0 in proportion to `weights` that add up to exactly `total`.
// Ties go to the earlier key. Used for every integer split, so country numbers always add up to Google's number.
export function lr(total, weights) {
  const keys = Object.keys(weights);
  const W = keys.reduce((s, k) => s + Math.max(0, weights[k]), 0);
  const out = {};
  if (total <= 0 || W <= 0) {
    for (const k of keys) out[k] = 0;
    if (total > 0 && keys.length) out[keys[keys.length - 1]] = total;
    return out;
  }
  let used = 0;
  const rem = [];
  keys.forEach((k, i) => {
    const x = (total * Math.max(0, weights[k])) / W;
    out[k] = Math.floor(x);
    used += out[k];
    rem.push([x - out[k], i, k]);
  });
  rem.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let j = 0; j < total - used; j++) out[rem[j][2]]++;
  return out;
}

// 22 tracked countries, then the rest of the world by device language (ROW_en ... ROW_other).
export const keysOf = (G) => [...Object.keys(G.M), ...Object.keys(G.row).map((g) => 'ROW_' + g)];
// Review-language mix of a key. A ROW group speaks only its own language; "other" is no language we fetch.
export const mixOf = (G, key) =>
  key.startsWith('ROW_') ? (G.langs.includes(key.slice(4)) ? { [key.slice(4)]: 1 } : {}) : G.mix[key] || {};

// ---------- Reviews (collect.mjs step 6)

// Reviews per 30 days in one language, from one page of the newest reviews.
// page: { n: reviews on the page, times: review times (ms), fetchedAt (ms) }; relMs: trusted release time or null.
// The window is the same for every language of an app, so the language ratios stay unbiased.
export function est30(page, relMs = null, pageSize = 150, lagMs = DAY) {
  const cut = page.fetchedAt - lagMs; // the feed only shows reviews older than ~24 h
  const win = clamp(relMs != null ? (cut - relMs) / DAY : 30, 1, 30); // a 10-day-old app has a 10-day window
  if (!page.n) return 0;
  const inWin = () => page.times.filter((t) => t > cut - win * DAY).length;
  // A page that is not full holds every review in that language: count the window exactly
  // (extrapolating from the oldest review turned 1 review written 2 h before the cut into 360).
  if (page.n < pageSize) return (inWin() * 30) / win;
  const span = Math.max(1 / 24, (cut - Math.min(...page.times)) / DAY);
  return span >= win ? (inWin() * 30) / win : (page.n * 30) / span;
}
// Saved value: 1 decimal under 10, whole numbers above.
export const r30 = (v) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v));
// Release time for the est30 window, or null (30-day window) when the date is doubtful. Same doubt rule as
// build.mjs relOk: Google shows a recent "released" date for some old re-listed apps.
export function relMsOf(a, now) {
  const rel = a?.rel ? Date.parse(a.rel) : NaN;
  if (Number.isNaN(rel)) return null;
  if ((a.ratings || 0) > 100000) return null;
  if (a.upd && (now - a.upd) / DAY > (now - rel) / DAY + 1) return null; // last update before the release
  return rel;
}
// Rows in data/reviews.json start with the fetch date as a number: 20261218.
export const rowDate = (ms) => +new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
export const rowTime = (r) => Date.UTC(Math.floor(r[0] / 1e4), (Math.floor(r[0] / 100) % 100) - 1, r[0] % 100);

// Apps whose review languages are fetched today, in order. cands: [{ id, m: momentum }] (apps checked today),
// rows: data/reviews.json "apps", today: 'YYYY-MM-DD', R: geo.reviews, followed: number of followed apps.
export function reviewsDue(cands, rows, today, R, followed) {
  const t0 = Date.parse(today);
  const due = [];
  for (const { id, m } of cands) {
    const rs = rows[id];
    if (!rs?.length) {
      due.push({ id, m, fresh: true, over: 0 });
      continue;
    }
    // Apps with almost no reviews change little: refetch them less often.
    const small = rs.length >= 2 && rs.slice(-2).every((r) => r.slice(1).reduce((s, x) => s + x, 0) < 3);
    const every = small ? R.smallEveryDays : R.everyDays;
    const age = (t0 - rowTime(rs.at(-1))) / DAY; // whole days: rows only keep the date
    if (age >= every - 0.5) due.push({ id, m, fresh: false, over: age - every });
  }
  // never fetched first (fastest growing first), then the most overdue
  due.sort((a, b) => (a.fresh !== b.fresh ? (a.fresh ? -1 : 1) : a.fresh ? b.m - a.m : b.over - a.over) || (a.id < b.id ? -1 : 1));
  return due.slice(0, Math.ceil(followed / R.everyDays) + R.extraApps).map((x) => x.id);
}

// ---------- Chart weights and shares (build.mjs)

// Snapshot window of one app: newest first, at most P.smooth snapshots within 7.5 days, none before the app's first
// recorded point. Each snapshot: { pos: {country: best chart position}, fail: [countries whose chart request failed] }.
export function windowOf(hist, id, a, P) {
  const L = hist.snaps.length - 1;
  const first = (hist.apps?.[id] || []).findIndex((v) => v != null);
  if (L < 0 || first < 0) return [ranksSnap(a)]; // no history point yet (just added from the dashboard)
  const R = hist.ranks?.[id] || {};
  // the app's own chart category, plus any category it was seen in (a failed request there says nothing either)
  const cats = new Set([CAT[a.genre], ...Object.keys(R).map((k) => k.split('|')[1])].filter(Boolean));
  const out = [];
  for (let i = L; i >= first && out.length < (P.smooth || 7); i--) {
    if (hist.snaps[L] - hist.snaps[i] > 7.5 * DAY) break;
    const pos = {};
    for (const [key, m] of Object.entries(R)) {
      const p = m[i];
      const c = key.split('|')[0];
      if (p != null && !(pos[c] <= p)) pos[c] = p;
    }
    const fail = [];
    for (const f of hist.chartFail?.[i] || []) {
      const [c, cat] = f.split('|');
      if (cats.has(cat) && !fail.includes(c)) fail.push(c);
    }
    out.push({ pos, fail });
  }
  return out;
}
export const ranksSnap = (a) => ({ pos: Object.fromEntries(Object.entries(a.ranks || {}).map(([c, r]) => [c, r.p])), fail: [] });
// Tracked countries with a chart position in any window snapshot.
export const chartedOf = (snaps, G) =>
  new Set(snaps.flatMap((s) => Object.keys(s.pos || {})).filter((c) => Object.hasOwn(G.M, c)));
// Chart category for calibration: from the Play genre, else the category it charted in.
export function catOf(a, hist, id) {
  if (CAT[a.genre]) return CAT[a.genre];
  const k = Object.keys(hist?.ranks?.[id] || {})[0] || Object.values(a.ranks || {})[0]?.c;
  return k ? k.split('|').at(-1) : 'PHOTOGRAPHY';
}

// Unnormalised weights: M_c x mean of rank^-b (or the floor when off chart) over the window; ROW groups get
// rho x their size x the tracked average. Failed chart requests are skipped, not read as "dropped out".
export function chartPart(snaps, G, P) {
  const C = Object.keys(G.M);
  const k = chartedOf(snaps, G).size;
  const w = {};
  if (!k) {
    for (const c of C) w[c] = G.M[c];
  } else {
    // the floor rises with breadth: an app in 20 charts is likely just under 200 in the others
    const floor = P.phi0 * Math.sqrt(k / C.length) * 200 ** -P.b;
    for (const c of C) {
      let s = 0;
      let n = 0;
      for (const sn of snaps) {
        if ((sn.fail || []).includes(c)) continue;
        const p = sn.pos?.[c];
        s += p ? p ** -P.b : floor;
        n++;
      }
      w[c] = G.M[c] * (n ? s / n : floor);
    }
  }
  const fbar = sum(w) / sum(G.M); // = 1 when k = 0
  for (const g of Object.keys(G.row)) w['ROW_' + g] = P.rho * G.row[g] * fbar;
  return { k, w };
}

// Shares for one app: s = daily share, base = installed-base share (start value of the per-country totals).
// n30: {lang: reviews per 30 days} or null. adj (only when the calibration gate is on): { A, D, beta }.
export function shares(snaps, n30, G, P, adj = null) {
  const { k, w } = chartPart(snaps, G, P);
  if (adj && k) {
    const s0 = norm(w);
    const a = adjustOffChart({ sCh: s0, w }, chartedOf(snaps, G), adj.D, adj.A, adj.beta);
    for (const x of Object.keys(w)) if (s0[x] > 0) w[x] *= a[x] / s0[x];
  }
  const sCh = norm(w);
  const N = n30 ? sum(n30) : 0;
  const keys = keysOf(G).filter((x) => x !== 'ROW_other');
  let sRev = null;
  const bucketShare = {}; // lang -> {key: share of that language's reviews}, also used for the shown countries
  if (N > 0) {
    const v = Object.fromEntries(keys.map((x) => [x, 0]));
    for (const L of G.langs) {
      const n = n30[L] || 0;
      if (n <= 0) continue;
      const den = keys.reduce((s, x) => s + w[x] * (mixOf(G, x)[L] || 0), 0);
      if (den <= 0) continue;
      bucketShare[L] = {};
      for (const x of keys) {
        const p = mixOf(G, x)[L] || 0;
        if (!p) continue;
        const part = (w[x] * p) / den;
        bucketShare[L][x] = part;
        v[x] += (n / (G.propensity[L] || 1)) * part;
      }
    }
    const vs = sum(v);
    if (vs > 0) {
      // reviews say nothing about languages we do not fetch: ROW_other keeps its chart share
      const other = sCh.ROW_other || 0;
      sRev = { ROW_other: other };
      for (const x of keys) sRev[x] = (v[x] / vs) * (1 - other);
    }
  }
  const lam = sRev ? ((k ? P.lamChart : P.lamNoChart) * N) / (N + P.n0) : 0;
  const lamB = sRev ? (P.lamBase * N) / (N + P.n0) : 0;
  const mix = (l) => Object.fromEntries(Object.keys(sCh).map((x) => [x, (1 - l) * sCh[x] + l * (sRev ? sRev[x] : sCh[x])]));
  const tv = sRev ? 0.5 * Object.keys(sCh).reduce((t, x) => t + Math.abs(sCh[x] - sRev[x]), 0) : null;
  return { k, N, w, sCh, sRev, lam, lamB, s: mix(lam), base: mix(lamB), tv, bucketShare };
}

// Confidence: null (no andaaj), 'l' low, 'm' medium, 'h' high.
export function confidence(r, preinstalled, P) {
  if (!r.k && r.N < P.minReviewsNoChart) return null;
  if (preinstalled || r.k <= 1 || (r.k <= 3 && r.N < 30)) return 'l';
  if (r.k >= 8 && r.N >= 30 && r.tv != null && r.tv <= 0.4) return 'h';
  return 'm';
}
// Preinstalled / OEM apps install mostly at phone setup, which charts and reviews do not see.
export const isPreinstalled = (id, dev, inst, G) =>
  G.preinstalled.includes(id) || new RegExp(G.preinstalledDev, 'i').test(dev || '') || inst >= 1e9;

// Countries with their own line: charted in the window, or getting most of a single-country language's reviews.
// en/es/ar reviews never single out one country (India vs US vs Pakistan cannot be told apart by language).
export function shownSet(snaps, r, n30, G, P) {
  const shown = chartedOf(snaps, G);
  for (const [L, parts] of Object.entries(r.bucketShare)) {
    if (G.groups[L]) continue;
    if ((n30?.[L] || 0) < P.showMinReviews) continue;
    for (const [x, p] of Object.entries(parts)) if (Object.hasOwn(G.M, x) && p >= P.showMinBucketShare) shown.add(x);
  }
  return shown;
}
export function lineOf(key, shown, G) {
  if (key.startsWith('ROW_')) return LINE[key.slice(4)] || 'R';
  if (shown.has(key)) return key;
  for (const [L, cs] of Object.entries(G.groups)) if (cs.includes(key)) return LINE[L] || 'R';
  return 'R';
}
// Share vector (or installs) over all keys -> {line: basis points}, largest first, adding up to exactly 10000.
export function toLines(vec, shown, G) {
  const agg = {};
  for (const [x, v] of Object.entries(vec)) {
    const l = lineOf(x, shown, G);
    agg[l] = (agg[l] || 0) + v;
  }
  const order = Object.keys(agg).sort((a, b) => agg[b] - agg[a] || (a < b ? -1 : 1));
  const bp = lr(10000, Object.fromEntries(order.map((l) => [l, agg[l]])));
  return Object.fromEntries(order.filter((l) => bp[l] > 0).map((l) => [l, bp[l]]));
}
// {E: 3521, pk: 3464} -> "E3521 pk3464" (the compact form in site/data.json)
export const linesStr = (o) => Object.entries(o).map(([l, v]) => l + v).join(' ');

// ---------- Per-country totals (data/geo-state.json)

// st: { v, t, inst, e, T: {key: installs} } or undefined. flags: 1 = charted in the window, 2 = enough reviews.
// A country's total grows by exactly its daily andaaj; it starts again only on a version bump or new evidence.
export function stepTotals(st, { t, inst, s, base, young, flags, version }) {
  if (!st || st.v !== version || (flags & ~st.e) !== 0) {
    if (!s) return st; // nothing to start from
    return { v: version, t, inst, e: (st?.v === version ? st.e : 0) | flags, T: lr(inst, young ? s : base) };
  }
  if (t <= st.t || inst == null) return st; // same snapshot again (e.g. the build after a quick pass): nothing to add
  const dI = inst - st.inst;
  const T = { ...st.T };
  if (dI >= 0) {
    const add = lr(dI, s || st.T); // no share today: new installs follow the app's own totals
    for (const x of Object.keys(add)) T[x] = (T[x] || 0) + add[x];
  } else {
    Object.assign(T, lr(inst, st.T)); // Google lowered the count: scale every country down
  }
  return { ...st, t, inst, T };
}

// ---------- Calibration from the exact worldwide deltas (data/geo-calib.json)

// Level per chart category: median of ln(installs/day) - ln(sum of weights); a category with fewer than `shrink`
// apps is pulled toward the median of all apps. Returns lnA per category, the all-app median and the scatter (MAD).
function levels(apps, G, P, shrink) {
  const y = apps.map((a) => ({ cat: a.cat, y: Math.log(a.D) - Math.log(sum(chartPart(a.snaps, G, P).w)) }));
  const all = median(y.map((z) => z.y));
  const lnA = {};
  for (const cat of new Set(y.map((z) => z.cat))) {
    const ys = y.filter((z) => z.cat === cat).map((z) => z.y);
    lnA[cat] = ys.length >= shrink ? median(ys) : (ys.length * median(ys) + (shrink - ys.length) * all) / shrink;
  }
  return { lnA, all, mad: median(y.map((z) => Math.abs(z.y - lnA[z.cat]))) };
}
const expA = (lnA) => Object.fromEntries(Object.entries(lnA).map(([c, v]) => [c, Math.exp(v)]));
// apps: [{ D: installs/day (d7), cat, snaps }]. A = installs/day per unit of chart weight.
export function fitA(apps, G, P, shrink = 8) {
  const { lnA, all, mad } = levels(apps, G, P, shrink);
  return { A: expA(lnA), all: Math.exp(all), mad };
}
// The rank-curve exponent b that best explains today's installs (smallest scatter).
export function fitB(apps, G, P, grid = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.0], shrink = 8) {
  let best = null;
  for (const b of grid) {
    const { lnA, mad } = levels(apps, G, { ...P, b }, shrink);
    if (!best || mad < best.mad - 1e-12) best = { b, mad, A: expA(lnA) };
  }
  return best;
}
// Slow average of the daily best b; the b in use moves only after C.minDays days and in C.bStep steps.
// The first day only starts the average at P.b.
export function nextB(calib, bStar, P, C) {
  const bE = calib.bE == null ? P.b : calib.bE + C.emaAlpha * (bStar - calib.bE);
  const days = (calib.days || 0) + 1;
  const bUsed = days >= C.minDays ? clamp(Math.round(bE / C.bStep) * C.bStep, C.bMin, C.bMax) : P.b;
  return { bE: +bE.toFixed(4), days, bUsed: +bUsed.toFixed(2) };
}
// Per-app off-chart adjustment: move the share of the charted countries part of the way (beta) toward what the
// chart ranks explain of the exact worldwide installs. r: { sCh, w }; charted: Set; D: installs/day; A: level.
export function adjustOffChart(r, charted, D, A, beta) {
  const inC = (x) => charted.has(x);
  const Sm = Object.entries(r.sCh).reduce((t, [x, v]) => t + (inC(x) ? v : 0), 0);
  const explained = A * Object.entries(r.w).reduce((t, [x, v]) => t + (inC(x) ? v : 0), 0);
  if (!(Sm > 0 && Sm < 1) || !(D > 0) || !(A > 0)) return r.sCh;
  const Sd = clamp(explained / D, 0.02, 0.98);
  const Sa = clamp(Math.exp((1 - beta) * Math.log(Sm) + beta * Math.log(Sd)), 0.02, 0.98);
  return Object.fromEntries(Object.entries(r.sCh).map(([x, v]) => [x, inC(x) ? (v * Sa) / Sm : (v * (1 - Sa)) / (1 - Sm)]));
}
// Expected review mass per language for a share vector (propensity E, or 1).
function langMass(sCh, G, E = null) {
  const m = Object.fromEntries(G.langs.map((L) => [L, 0]));
  for (const [x, v] of Object.entries(sCh)) for (const [L, p] of Object.entries(mixOf(G, x))) if (L in m) m[L] += v * p;
  if (E) for (const L of G.langs) m[L] *= E[L] ?? 1;
  return m;
}
const capped = (n30, G) => {
  const N = G.langs.reduce((s, L) => s + (n30[L] || 0), 0);
  const f = N > REV_CAP ? REV_CAP / N : 1;
  return { n: Object.fromEntries(G.langs.map((L) => [L, (n30[L] || 0) * f])), N: N * f };
};
// Weekly refresh of the review propensity E (reviews per install, per language).
// apps: [{ n30, sCh }] charted, not preinstalled, with enough reviews. E0: current E.
export function refreshE(apps, G, E0, C) {
  const obs = Object.fromEntries(G.langs.map((L) => [L, 0]));
  const pred = { ...obs };
  for (const a of apps) {
    const { n, N } = capped(a.n30, G);
    const m = langMass(a.sCh, G);
    const mt = sum(m);
    if (!(N > 0 && mt > 0)) continue;
    for (const L of G.langs) {
      obs[L] += n[L];
      pred[L] += (N * m[L]) / mt;
    }
  }
  const E = { ...E0 };
  for (const L of G.langs) {
    if (pred[L] < 1) continue;
    E[L] = +clamp(C.eKeep * (E0[L] ?? 1) + (1 - C.eKeep) * (obs[L] / pred[L]), 0.2, 5).toFixed(4);
  }
  return E;
}
// Review deviance of one app: how badly a share vector predicts its review languages (lower is better).
export function revDeviance(n30, sCh, G, E) {
  const { n, N } = capped(n30, G);
  const m = langMass(sCh, G, E);
  const mt = sum(m);
  let d = 0;
  for (const L of G.langs) if (n[L] > 0) d += 2 * n[L] * Math.log(n[L] / N / Math.max(1e-12, mt > 0 ? m[L] / mt : 0));
  return d;
}
// Gate: the off-chart adjustment is used only once it predicts the review languages better than plain charts.
// apps: [{ n30, r: shares() without reviews, charted, D, A }].
export function gateCheck(apps, G, E, C) {
  let dPlain = 0;
  let dAdj = 0;
  for (const a of apps) {
    dPlain += revDeviance(a.n30, a.r.sCh, G, E);
    dAdj += revDeviance(a.n30, adjustOffChart(a.r, a.charted, a.D, a.A, C.beta), G, E);
  }
  const n = apps.length;
  return { on: n >= C.gateMinApps && dAdj < dPlain * (1 - C.gateGain), dPlain: +dPlain.toFixed(1), dAdj: +dAdj.toFixed(1), n };
}
export const newCalib = () => ({
  v: 1,
  last: null,
  days: 0,
  bE: null,
  bUsed: null,
  A: {},
  hist: [],
  E: null,
  eAt: null,
  gate: { on: false, at: null, dPlain: null, dAdj: null, n: 0 },
  over: {},
});
// Level for a category; a category with no fitted apps today uses the all-app level.
export const levelOf = (A, cat) => A?.[cat] ?? A?.ALL ?? null;

// One build's calibration update, keyed to the snapshot time `latest`, so a second build of the same snapshot
// changes nothing. apps: [{ id, cat, snaps, k, D (fresh d7 or null), pre, age, n30, N }]. Returns a new object.
export function calibrate(cal0, apps, latest, G, P, C) {
  const cal = { ...newCalib(), ...JSON.parse(JSON.stringify(cal0 || {})) };
  const eligible = apps.filter((a) => a.D > 0 && a.k >= 1 && !a.pre && (a.age == null || a.age >= 14));
  // Daily: b and the level A per chart category. A collector re-run within 12 hours replaces the latest snapshot
  // (new time, same day): it does not count as another day.
  if (latest - (cal.last ?? -Infinity) >= DAY / 2 && eligible.length >= C.minApps) {
    const best = fitB(eligible, G, P, C.bGrid, C.catShrink);
    Object.assign(cal, nextB(cal, best.b, P, C));
    const Pb = { ...P, b: cal.bUsed };
    const fa = fitA(eligible, G, Pb, C.catShrink);
    cal.A = Object.fromEntries([...Object.entries(fa.A).sort(), ['ALL', fa.all]].map(([c, v]) => [c, +v.toFixed(1)]));
    const day = new Date(latest).toISOString().slice(0, 10);
    cal.hist = [...cal.hist, [day, best.b, cal.A.PHOTOGRAPHY ?? null, eligible.length, +best.mad.toFixed(4)]].slice(-120);
    // Apps whose installs are far above what their chart ranks explain (preinstall, ads, search). Logged only.
    // Built fresh each day, so the count means consecutive days: an app not measured today starts again at 0.
    const over = {};
    for (const a of eligible) {
      const x = a.D / (levelOf(cal.A, a.cat) * sum(chartPart(a.snaps, G, Pb).w));
      if (x > C.excess) over[a.id] = (cal.over[a.id] || 0) + 1;
    }
    cal.over = over;
    cal.last = latest;
  }
  // Weekly: review propensity E, then the gate of the off-chart adjustment.
  if (cal.eAt == null || latest - cal.eAt >= (C.eEveryDays - 0.5) * DAY) {
    const Pu = { ...P, b: cal.bUsed ?? P.b };
    const rev = apps.filter((a) => a.k >= 1 && !a.pre && a.n30 && a.N >= P.minReviewsNoChart);
    if (rev.length >= C.minApps) {
      const withR = rev.map((a) => ({ ...a, r: shares(a.snaps, null, G, Pu) }));
      cal.E = refreshE(withR.map((a) => ({ n30: a.n30, sCh: a.r.sCh })), G, cal.E || G.propensity, C);
      cal.eAt = latest;
      if (cal.days >= C.minDays) {
        const ok = new Set(eligible.map((a) => a.id));
        const gApps = withR
          .filter((a) => ok.has(a.id) && levelOf(cal.A, a.cat) > 0)
          .map((a) => ({ n30: a.n30, r: a.r, charted: chartedOf(a.snaps, G), D: a.D, A: levelOf(cal.A, a.cat) }));
        const g = gateCheck(gApps, G, cal.E, C);
        cal.gate = { on: g.on, at: latest, dPlain: g.dPlain, dAdj: g.dAdj, n: g.n };
      }
    }
  }
  return cal;
}
