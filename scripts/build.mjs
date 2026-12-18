// Turns the saved history into the numbers the page shows (site/data.json).
//   d1  = installs per 24 hours from Google's two latest updates of the app's count (data/ticks.json, scripts/ticks.mjs);
//         apps with no count history yet: installs gained since the previous snapshot, scaled to 24 hours
//   d7  = average installs per day over about the last 7 days
//   d30 = average installs per day over about the last 30 days
//   est = total installs / days since release (a rough estimate, used until history exists)
//   g   = country andaaj (estimate): [confidence, daily-share lines, total-share lines] (scripts/geo.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calibrate,
  catOf,
  chartedOf,
  confidence,
  isPreinstalled,
  keysOf,
  levelOf,
  linesStr,
  ranksSnap,
  rowTime,
  shares,
  shownSet,
  stepTotals,
  toLines,
  windowOf,
} from './geo.mjs';
import { dailyOf, googleActive, lastCheck } from './ticks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f, d) => {
  const p = path.join(ROOT, f);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d;
};
const cfg = read('config.json');
const apps = read('data/apps.json', {});
const hist = read('data/history.json', { snaps: [], apps: {} });
const run = read('data/last-run.json', null);
const DAY = 864e5;
const latest = hist.snaps.at(-1) || Date.now();
// Every count Google showed us, from the daily run and the quick checks (scripts/ticks.mjs).
let ticks = null;
try {
  ticks = read('data/ticks.json', null);
  if (ticks && (!ticks.apps || typeof ticks.apps !== 'object')) throw new Error('no "apps" in it');
} catch (e) {
  // Damaged file: daily installs fall back to the difference between daily snapshots.
  console.log(`::warning::data/ticks.json could not be read (${e.message}); daily installs from snapshots only.`);
  ticks = null;
}
const checkedAt = lastCheck(ticks, latest);
const active = googleActive(ticks, checkedAt);
const watch = new Set(cfg.watchlist || []);
const srOk = run?.rankTerm === (cfg.rankTerm || 'gallery').toLowerCase();

function points(id) {
  const arr = hist.apps[id] || [];
  const out = [];
  arr.forEach((v, i) => {
    if (v != null && hist.snaps[i] != null) out.push([hist.snaps[i], v]);
  });
  return out;
}
// Average installs per day between point `endIdx` and the earlier point whose distance is closest to `days`
// (only points between 0.75x and 1.5x `days` back count; otherwise there is not enough history -> null).
function rateOver(pts, days, endIdx = pts.length - 1) {
  if (endIdx < 1) return null;
  const [tEnd, vEnd] = pts[endIdx];
  let best = null;
  let bestGap = Infinity;
  for (let i = endIdx - 1; i >= 0; i--) {
    const span = (tEnd - pts[i][0]) / DAY;
    if (span < days * 0.75) continue;
    if (span > days * 1.5) break;
    const gap = Math.abs(span - days);
    if (gap < bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  if (best == null) return null;
  const span = (tEnd - pts[best][0]) / DAY;
  return Math.max(0, Math.round((vEnd - pts[best][1]) / span));
}
// Installs per day for each step between snapshots that are 0.8 to 2 days apart (gaps are skipped). Google updates
// each count about once a day, so a shorter step can hold a full day of installs or none (e.g. 07:27 -> 22:17).
function dailyRates(pts) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const span = (pts[i][0] - pts[i - 1][0]) / DAY;
    if (span >= 0.8 && span <= 2) out.push({ t: pts[i][0], v: Math.max(0, Math.round((pts[i][1] - pts[i - 1][1]) / span)) });
  }
  return out;
}

// Country chart movement: for each country, the app's chart position at the snapshot closest to 7 days back
// (anything from 0.5 to 10 days back counts), so the page can show "▲12 in 7 days". { country: [oldPosition, days] }
// hist.ranks[id]["country|CHART"] = { snapshotIndex: position } (same chart only).
function rankMoves(id, a) {
  const R = hist.ranks?.[id];
  if (!R) return {};
  const out = {};
  const end = hist.snaps.length - 1;
  for (const [c, r] of Object.entries(a.ranks || {})) {
    const m = R[`${c}|${r.c}`] || {};
    if (m[end] == null) continue;
    let best = null;
    let gap = Infinity;
    for (const k of Object.keys(m)) {
      const i = +k;
      if (i >= end || hist.snaps[i] == null) continue;
      const span = (hist.snaps[end] - hist.snaps[i]) / DAY;
      if (span < 0.5 || span > 10.5) continue;
      if (Math.abs(span - 7) < gap) {
        gap = Math.abs(span - 7);
        best = i;
      }
    }
    if (best != null) out[c] = [m[best], Math.round((hist.snaps[end] - hist.snaps[best]) / DAY)];
  }
  return out;
}

const list = [];
const geoIn = []; // per-app inputs of the country andaaj (below)
for (const [id, a] of Object.entries(apps)) {
  if (a.removed || a.stale) continue;
  let pts = points(id);
  // Not updated for 3+ days: leave it out. Not in the latest snapshot: show totals but no daily numbers.
  let lagDays = pts.length ? (latest - pts.at(-1)[0]) / DAY : Infinity;
  // An app you just added from the dashboard has no daily snapshot yet: its first count (inst0) is shown
  // with no daily numbers until the daily job has looked at it.
  const manual = lagDays > 3 && a.inst0 != null && a.inst0At >= latest - 3 * DAY;
  if (manual) {
    pts = [];
    lagDays = Infinity;
  } else if (lagDays > 3) continue;
  const fresh = lagDays < 0.5;
  const inst = manual ? a.inst0 : pts.at(-1)[1];
  const relT = a.rel ? Date.parse(a.rel) : NaN;
  const age = Number.isNaN(relT) ? null : Math.max(0, Math.floor((latest - relT) / DAY));
  const updDays = a.upd ? Math.max(0, Math.floor((latest - a.upd) / DAY)) : null;
  // Google sometimes shows a recent "released" date for an old, re-listed app. Signs: last update is older
  // than the release, or far too many ratings for its age. Such apps are not treated as new.
  const relOk = age != null && !(updDays != null && updDays > age + 1) && !((a.ratings || 0) > 100000 && age < 60);
  const rates = dailyRates(pts);
  // Daily installs from Google's own count updates. Only an app with no count history (older data) falls back to
  // the difference between the two latest snapshots (Google updates each count about once a day, at its own time,
  // so snapshots less than a day apart can hold a full day of installs or none).
  const tk = ticks?.apps?.[id];
  const td = tk ? dailyOf(tk, checkedAt, active) : null;
  const d1 = tk ? (td ? td.d1 : null) : fresh && rates.length && rates.at(-1).t === pts.at(-1)[0] ? rates.at(-1).v : null;
  // Total shown: the newest exact count (a quick check can be newer than the daily snapshot).
  const instNow = tk?.length && tk.at(-1)[2] >= (manual ? a.inst0At || 0 : pts.at(-1)[0]) ? tk.at(-1)[1] : inst;
  const d7 = fresh ? rateOver(pts, 7) : null;
  const d30 = fresh ? rateOver(pts, 30) : null;
  // growth: last 7 days vs the 7 days before
  let g7 = null;
  if (d7 != null) {
    // the point about 7 days back (same rule as d7), then the week before it
    let cut = -1;
    let gap = Infinity;
    for (let i = pts.length - 2; i >= 0; i--) {
      const span = (pts.at(-1)[0] - pts[i][0]) / DAY;
      if (span < 7 * 0.75) continue;
      if (span > 7 * 1.5) break;
      if (Math.abs(span - 7) < gap) {
        gap = Math.abs(span - 7);
        cut = i;
      }
    }
    const prev = cut > 0 ? rateOver(pts, 7, cut) : null;
    if (prev) g7 = +(d7 / prev - 1).toFixed(2);
  }
  // Rough estimate, only until the app has its first daily number, and only with a trustworthy release date.
  const est = (tk ? d1 == null : pts.length < 2) && relOk ? Math.round(instNow / Math.max(1, age)) : null;
  const last30 = rates.slice(-30).map((r) => r.v);
  let cv = null;
  if (last30.length >= 7) {
    const mean = last30.reduce((s, x) => s + x, 0) / last30.length;
    const sd = Math.sqrt(last30.reduce((s, x) => s + (x - mean) ** 2, 0) / last30.length);
    cv = mean > 0 ? +(sd / mean).toFixed(2) : null;
  }
  list.push({
    id,
    t: a.t,
    dev: a.dev,
    genre: a.genre || '',
    icon: a.icon || null,
    rel: a.rel || null,
    age,
    relOk,
    h: pts.length,
    fs: a.firstSeen,
    inst: instNow,
    d1,
    // time of Google's latest count update of this app (null: none seen yet)
    da: td?.at ?? null,
    // 1 = from a single Google update so far (taken as one day; can miss part of an update that began before tracking)
    df: td?.first ? 1 : undefined,
    d7,
    d30,
    g7,
    est,
    cv,
    spark: last30,
    ranks: a.ranks || {},
    mv: fresh ? rankMoves(id, a) : {},
    // Search rank only within the top `rankTop` results (same depth in every country), and only when it was
    // collected for the same search term (older data used the best of many searches).
    sr: srOk ? Object.fromEntries(Object.entries(a.sr || {}).filter(([, p]) => p <= (cfg.rankTop || 30))) : {},
    score: a.score,
    ratings: a.ratings || 0,
    upd: updDays,
    // date of the app's last update on Google Play (YYYY-MM-DD)
    ud: a.upd ? new Date(a.upd).toISOString().slice(0, 10) : null,
    w: watch.has(id),
  });
  geoIn.push({ e: list.at(-1), id, a, manual, t: pts.at(-1)?.[0] ?? null, inst, d7, age, young: relOk && age <= (cfg.geo?.params.youngDays ?? 60) });
}

// ---- Country andaaj (estimate): the exact worldwide numbers split over countries (scripts/geo.mjs, config.json "geo").
// Per app "g": [confidence, daily-share lines, total-share lines]; the page multiplies them with the exact numbers.
// Keeps data/geo-state.json (per-country totals) and data/geo-calib.json (fits from the exact daily numbers).
// Every update is keyed to the snapshot time, so building the same snapshot again changes nothing.
function andaaj(items) {
  const G = cfg.geo;
  const P0 = G.params;
  const C = G.calib;
  const keys = keysOf(G);
  // Review languages (collect.mjs step 6). Without the file the model runs on chart ranks only.
  const rev = read('data/reviews.json', null);
  const n30Of = (id) => {
    const rows = rev?.apps?.[id];
    if (!rows?.length) return null;
    const row = rows.reduce((x, y) => (y[0] > x[0] ? y : x));
    if ((latest - rowTime(row)) / DAY > G.reviews.keepDays) return null; // too old to trust
    return Object.fromEntries(rev.langs.map((L, j) => [L, row[j + 1] || 0]));
  };
  for (const x of items) {
    x.snaps = x.manual ? [ranksSnap(x.a)] : windowOf(hist, x.id, x.a, P0);
    x.k = chartedOf(x.snaps, G).size;
    x.cat = catOf(x.a, hist, x.id);
    x.pre = isPreinstalled(x.id, x.a.dev, x.inst, G);
    x.n30 = n30Of(x.id);
    x.N = x.n30 ? Object.values(x.n30).reduce((s, v) => s + v, 0) : 0;
    x.D = x.d7 > 0 ? x.d7 : null;
  }

  const cal = calibrate(read('data/geo-calib.json', null), items, latest, G, P0, C);
  for (const id in cal.over) if (!apps[id]) delete cal.over[id];
  for (const [id, days] of Object.entries(cal.over)) {
    if (days >= 7) console.log(`Country andaaj: ${id} installs far above its chart ranks for ${days} days (preinstall, ads, search?)`);
  }
  const Gc = cal.E ? { ...G, propensity: cal.E } : G;
  const P = { ...P0, b: cal.bUsed ?? P0.b };

  // Per-country totals. A changed key list (countries added by hand) starts every app again.
  const old = read('data/geo-state.json', null);
  const states = {};
  if (old && JSON.stringify(old.keys) === JSON.stringify(keys)) {
    for (const [id, st] of Object.entries(old.apps || {})) {
      if (apps[id]) states[id] = { ...st, T: Object.fromEntries(keys.map((k, j) => [k, st.T[j]])) };
    }
  }
  const sumT = (T) => Object.values(T).reduce((s, v) => s + v, 0);
  const n = { h: 0, m: 0, l: 0 };
  for (const x of items) {
    const adj = cal.gate.on && x.k && !x.pre && x.D ? { A: levelOf(cal.A, x.cat), D: x.D, beta: C.beta } : null;
    const r = shares(x.snaps, x.n30, Gc, P, adj);
    const q = confidence(r, x.pre, P);
    // Totals move only with a new snapshot of this app (its latest point is the latest snapshot).
    if (!x.manual && x.t === latest) {
      const flags = (x.k ? 1 : 0) | (r.N >= P.minReviewsNoChart ? 2 : 0);
      const now = { t: x.t, inst: x.inst, s: q ? r.s : null, base: q ? r.base : null, young: x.young, flags, version: G.version };
      const st = stepTotals(states[x.id], now);
      if (st) states[x.id] = st;
    }
    if (!q) continue;
    const st = states[x.id];
    if (st && sumT(st.T) !== st.inst) continue; // warned below
    const shown = shownSet(x.snaps, r, x.n30, Gc, P);
    const sL = toLines(r.s, shown, Gc);
    // Basis points: the page's country total (inst x bp) is rounded to 0.01%; the exact daily growth is only in the state.
    const bL = toLines(st ? st.T : x.young ? r.s : r.base, shown, Gc);
    if (sumT(sL) !== 10000 || sumT(bL) !== 10000) {
      console.log(`::warning::Country andaaj: shares of ${x.id} do not add up to 100%; left out.`);
      continue;
    }
    const g = [q, linesStr(sL)];
    if (linesStr(bL) !== g[1]) g.push(linesStr(bL));
    x.e.g = g;
    n[q]++;
  }
  for (const [id, st] of Object.entries(states)) {
    if (sumT(st.T) !== st.inst) console.log(`::warning::Country andaaj: totals of ${id} do not add up (${sumT(st.T)} vs ${st.inst}); left out.`);
  }

  const outStates = {};
  for (const id of Object.keys(states).sort()) outStates[id] = { ...states[id], T: keys.map((k) => states[id].T[k] || 0) };
  fs.writeFileSync(path.join(ROOT, 'data/geo-state.json'), JSON.stringify({ v: 1, keys, apps: outStates }));
  fs.writeFileSync(path.join(ROOT, 'data/geo-calib.json'), JSON.stringify(cal));
  return {
    v: G.version,
    b: P.b,
    cal: cal.days ? { days: cal.days, A: Math.round(cal.A.PHOTOGRAPHY ?? cal.A.ALL), gate: cal.gate.on } : null,
    groups: G.groups,
    n,
  };
}
let geoOut = null;
if (cfg.geo) {
  try {
    geoOut = andaaj(geoIn);
  } catch (e) {
    // The country andaaj must never stop the worldwide numbers from being published.
    for (const x of list) delete x.g;
    console.log(`::warning::Country andaaj skipped: ${e.stack || e.message}`);
  }
}

const out = {
  gen: latest,
  // latest count check (daily run or quick check)
  chk: checkedAt,
  snaps: hist.snaps.length,
  first: hist.snaps[0] || null,
  category: cfg.category,
  rules: {
    newDays: cfg.newDays,
    risingMaxAgeDays: cfg.risingMaxAgeDays,
    risingMinDaily: cfg.risingMinDaily,
    stableMinAgeDays: cfg.stableMinAgeDays,
  },
  countries: cfg.chartCountries,
  rankTerm: cfg.rankTerm || 'gallery',
  rankTop: cfg.rankTop || 30,
  // For the page's "+ Add app" button (it opens a GitHub issue here) and its "My apps" list.
  repo: cfg.repo || process.env.GITHUB_REPOSITORY || null,
  watch: [...watch],
  // Apps you added that Google Play does not have (wrong link) or no longer has.
  watchGone: [...watch].filter((id) => apps[id]?.removed || (run?.watchMissing || []).includes(id)),
  run,
  // Country andaaj settings for the page (null when config.json has no "geo").
  geo: geoOut,
  apps: list,
};
fs.mkdirSync(path.join(ROOT, 'site'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'site/data.json'), JSON.stringify(out));
console.log(`site/data.json: ${list.length} apps, ${hist.snaps.length} snapshots` + (geoOut ? `, country andaaj ${JSON.stringify(geoOut.n)}` : ''));
