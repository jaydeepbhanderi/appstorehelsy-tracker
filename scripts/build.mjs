// Turns the saved history into the numbers the page shows, one file per topic (topics/<id>.json):
//   site/topics.json   list of topics for the page's topic switcher (apps, new apps, found today / yesterday, gone,
//                      goneSure); hFiles = the number of site/h/*.json files this build left (null: the history files
//                      were not updated), so upload.mjs deletes old history files on Bunny only after a good build
//   site/t/<id>.json   the apps of one topic with their numbers (site/data.json = copy of the gallery file, for
//                      pages still cached with the old address)
//   site/h/<n>.json    daily installs history of the apps of the daily topics (from data/series.json, scripts/series.mjs
//                      hFileOf): { "<appId>": { id, d0, v, a?, r?, nf?, since, upd, away? } }, 512 files, n = series.mjs
//                      shardOf(appId), read by the page only on an app's own page
//   site/l/<appId>.json  store listing of one app of a daily topic, country by country, with its conclusion (from
//                      data/listings.json, scripts/listing.mjs pageFile), read by the page only on the app's own page;
//                      lFiles in site/topics.json = the number of site/l/*.json files (null: not updated), like hFiles
// One-time topics ("track": "once") come from their latest look (data/once/<id>.json, scripts/once.mjs entriesOf):
// the same per-app fields, d1 only from two looks, d7/d30/g7 null; topic files and topics.json entries then also have
// track, lookAt, prevLookAt and looks. A daily topic without daily data yet shows its first look the same way.
// Per app (computed once, even when the app is in two topics):
//   d1  = installs a day now: the average of the last 3 days of its daily installs history, the last bars of its chart
//         (data/series.json, scripts/series.mjs dayNow; dn = how many days when fewer than 3; df = 1: only the history's
//         first step so far); ticks.mjs dailyOf decides when there is no number (null) and when it is 0 (no count change
//         for 2.5 days), and gives it for apps without a history; apps with no count history yet: installs gained since
//         the previous snapshot, scaled to 24 hours
//   d7  = average installs per day over about the last 7 days
//   d30 = average installs per day over about the last 30 days
//   est = total installs / days since release (a rough estimate, used until history exists)
//   g   = country andaaj (estimate): [confidence, daily-share lines, total-share lines] (scripts/geo.mjs)
//   iap / ads = true: the app page says it offers in-app purchases / shows ads; false: not stated (the page shows only
//               true); left out while the app has not been read since this field was added
//   pre = true: preinstalled on many phones (scripts/topics.mjs preinstalledTest); Google's count of such an app also
//         grows with new phones. Left out otherwise.
//   gone = { at, sure }: Google Play no longer shows the app (scripts/gone.mjs; at = first check that found it missing
//          in every country, sure = confirmed by 3 runs in a row). It keeps its last known numbers (inst, est, d7, d30,
//          rating, dates, country andaaj, sr), with d1 null and no chart ranks; never "found today". Left out
//          otherwise.
//   ld  = a gone app's last known installs a day: the average of its last 7 days with a value in its daily history
//         (data/series.json, the same numbers as its chart). Left out for other apps.
//   ldn = the number of those days when it had fewer than 7 (left out at 7).
//   dc  = the country of the developer's Play Console account, two letters (data/dev-country.json, scripts/country.mjs); ''
//         when Google Play gives none. Left out while it has not been read yet.
//   s   = 1: a small app (topics.mjs isMain; data/apps-small.json): no site/l file (the page shows the live store listing).
//         Left out for the main apps.
// Per app and topic: fd = when the tracker found it in the topic (ms), via = how, base = found by the topic's first
// run (not counted as "found today"), fl = rule flags (also-vault, ...), sr = search ranks of the topic's rank term.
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
import { readApps } from './apps.mjs';
import { goneOf } from './gone.mjs';
import { dailyRates, entriesOf, pointsOf } from './once.mjs';
import { listingCfg, pageFile, readListings } from './listing.mjs';
import { aboutOf, editOf, minutesOf } from './requests.mjs';
import { farUnder } from './play.mjs';
import { awayMap, dayNow, H_FILES, hFileOf, readSeries, recordAll, shardOf, shownDays } from './series.mjs';
import { dailyOf, googleActive, lastCheck } from './ticks.mjs';
import { compile, followOf, isDaily, isFirst, loadTopics, oldData, preinstalledTest, stays, topicKeys, trackOf } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f, d) => {
  const p = path.join(ROOT, f);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d;
};
const cfg = read('config.json');
// Daily topics (their numbers come from the daily runs), and every switched-on topic in page order.
const topics = loadTopics(ROOT);
const topicIds = new Set(topics.map((T) => T.id));
const allTopics = loadTopics(ROOT, { once: true });
// "pre": apps preinstalled on many phones (scripts/topics.mjs preinstalledTest: every topic file's list, config.json
// counts.preinstalledPrefixes less counts.notPreinstalled)
const isPre = preinstalledTest(cfg, loadTopics(ROOT, { all: true }));
// Looks (data/once/<id>.json, written by topic requests). A damaged file only leaves its topic without apps.
const looks = {};
for (const T of allTopics) {
  try {
    const d = read(`data/once/${T.id}.json`, null);
    if (d && d.apps && Number.isFinite(d.lookAt)) looks[T.id] = d;
  } catch (e) {
    console.log(`::warning::data/once/${T.id}.json could not be read (${e.message}).`);
  }
}
const apps = readApps(ROOT);
{
  const why = oldData(ROOT, apps);
  if (why) {
    console.error(`Old data format (${why}): run node scripts/migrate-topics.mjs first. Page data not built.`);
    process.exit(1);
  }
}
const hist = read('data/history.json', { snaps: [], apps: {} });
const run = read('data/last-run.json', null);
const DAY = 864e5;
// Days on the page are India days (the owner's time zone, UTC+5:30, no summer time).
const IST = 5.5 * 3600e3;
const dayOf = (t) => Math.floor((t + IST) / DAY);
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
// Daily installs per UTC day of every app (data/series.json, written by the collector, scripts/series.mjs; steps still
// only in data/ticks.json are added here in memory): the site/h files below and a gone app's last known daily number.
// null: a damaged data/series.json (site/h is then left as it is).
const away = awayMap(apps);
let series = null;
let seriesErr = null;
try {
  series = readSeries(path.join(ROOT, 'data/series.json'));
  if (ticks) recordAll(series, ticks, { away });
} catch (e) {
  seriesErr = e;
  series = null;
}
// An app's daily installs history as its chart shows it: the days with a value, oldest first.
const daysOf = (id) => (shownDays(series?.apps?.[id], away[id])?.v || []).filter(Number.isFinite);
// Average of its last 7 days: { v, n: days } (null: none).
function lastDays(id, n = 7) {
  const v = daysOf(id).slice(-n);
  return v.length ? { v: Math.round(v.reduce((s, x) => s + x, 0) / v.length), n: v.length } : null;
}
const rankTop = cfg.rankTop || 30;
// Search ranks are only shown when they were collected for the topic's current rank term (a changed term shows
// none until the next daily run). last-run.json: rankTerms { topic: term }, or the older rankTerm (gallery only).
function srOk(T) {
  const term = run?.rankTerms?.[T.id] ?? (T.id === 'gallery' ? run?.rankTerm : undefined);
  return term == null || String(term).toLowerCase() === String(T.find?.rankTerm || '').toLowerCase();
}

const points = (id) => pointsOf(hist, id);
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
// dailyRates (scripts/once.mjs): installs per day for each step between snapshots that are 0.8 to 2 days apart.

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

const held = new Set(); // apps whose only step so far can be the small part of a day: no daily number and no chart yet
const list = []; // [{ e: the app's numbers, a: its apps.json row }], apps in at least one switched-on topic
const geoIn = []; // per-app inputs of the country andaaj (below)
for (const [id, a] of Object.entries(apps)) {
  // Apps Google Play no longer shows (scripts/gone.mjs: missing in every country; sure after 3 runs in a row) stay on
  // the page with their last known numbers and a "gone" field: no daily number, no chart ranks.
  const gone = goneOf(a);
  if (a.stale && !gone) continue;
  if (!Object.keys(a.topics || {}).some((t) => topicIds.has(t))) continue;
  const tk = ticks?.apps?.[id];
  let pts = points(id);
  // Not updated for 3+ days: leave it out (an app gone from Google Play: its last numbers). Not in the latest
  // snapshot: show totals but no daily numbers.
  let lagDays = pts.length ? (latest - pts.at(-1)[0]) / DAY : Infinity;
  // Nobody has installed it yet: Google Play shows "0+", so no check brought a count. It is shown with 0 once its release date is
  // known (28 Dec 2026: 384 of 489 such apps were under 30 days old), so New apps has a new app from its first day.
  const zero = !gone && !pts.length && !tk?.length && a.inst0 == null && Boolean(a.rel);
  // An app just found by a quick discovery pass has no daily snapshot yet: its first count (inst0) is shown
  // with no daily numbers until the daily job has looked at it.
  const manual = zero || (lagDays > 3 && a.inst0 != null && a.inst0At >= latest - 3 * DAY);
  if (manual) {
    pts = [];
    lagDays = Infinity;
  } else if (lagDays > 3 && !(gone && (pts.length || tk?.length || a.inst0 != null))) continue;
  const fresh = lagDays < 0.5;
  const inst = zero ? 0 : manual ? a.inst0 : pts.length ? pts.at(-1)[1] : tk?.length ? tk.at(-1)[1] : a.inst0;
  const relT = a.rel ? Date.parse(a.rel) : NaN;
  const age = Number.isNaN(relT) ? null : Math.max(0, Math.floor((latest - relT) / DAY));
  const updDays = a.upd ? Math.max(0, Math.floor((latest - a.upd) / DAY)) : null;
  // Google sometimes shows a recent "released" date for an old, re-listed app. Signs: last update is older
  // than the release, or far too many ratings for its age. Such apps are not treated as new.
  const relOk = age != null && !(updDays != null && updDays > age + 1) && !((a.ratings || 0) > 100000 && age < 60);
  const rates = dailyRates(pts);
  // Total shown: the newest exact count (a quick check can be newer than the daily snapshot).
  const instNow = tk?.length && tk.at(-1)[2] >= (manual ? a.inst0At || 0 : (pts.at(-1)?.[0] ?? 0)) ? tk.at(-1)[1] : inst;
  // Daily installs from Google's own count updates. Only an app with no count history (older data) falls back to
  // the difference between the two latest snapshots (Google updates each count about once a day, at its own time,
  // so snapshots less than a day apart can hold a full day of installs or none). An app back on Google Play after a
  // time away (data/apps.json "away"): its days count from its return.
  // The card shows what the chart shows: the average of the last 3 days of the app's daily installs history (first: only
  // its first step so far), whenever dailyOf has a number that is not the 0 of "no change for 2.5 days". A first step far
  // under the app's average since release can be the small part of a day only (play.mjs): no number and no chart yet.
  let td = tk && !gone ? dailyOf(tk, checkedAt, active, away[id]) : null;
  const now = td && !td.stall ? dayNow(series?.apps?.[id], away[id]) : null;
  const small = Boolean(now?.first && farUnder(now.v, instNow, relOk ? age : null));
  if (small) held.add(id);
  if (now) td = { ...td, d1: small ? null : now.v, first: !small && now.first };
  // a gone app: its daily number at its last count (only for its last known estimate below)
  const tdLast = gone && tk?.length ? dailyOf(tk, tk.at(-1)[2], active, away[id]) : td;
  const d1 = gone ? null : tk ? (td ? td.d1 : null) : fresh && rates.length && rates.at(-1).t === pts.at(-1)[0] ? rates.at(-1).v : null;
  // (a gone app: over the days up to its last snapshot)
  const d7 = fresh || gone ? rateOver(pts, 7) : null;
  const d30 = fresh || gone ? rateOver(pts, 30) : null;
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
  // Rough estimate, only until the app has its first daily number, and only with a trustworthy release date (a gone
  // app: as at its last count).
  const est = (tk ? (gone ? tdLast?.d1 : d1) == null : pts.length < 2) && relOk ? Math.round(instNow / Math.max(1, age)) : null;
  // the last 30 days of its history (an app without one: from the daily snapshots)
  const days = daysOf(id);
  const last30 = held.has(id) ? [] : days.length ? days.slice(-30) : rates.slice(-30).map((r) => r.v);
  // a gone app: the days after its last count change hold no update (it went missing before Google's next one)
  if (gone) while (last30.length && last30.at(-1) === 0) last30.pop();
  const ld = gone ? lastDays(id) : null;
  let cv = null;
  if (last30.length >= 7) {
    const mean = last30.reduce((s, x) => s + x, 0) / last30.length;
    const sd = Math.sqrt(last30.reduce((s, x) => s + (x - mean) ** 2, 0) / last30.length);
    cv = mean > 0 ? +(sd / mean).toFixed(2) : null;
  }
  const e = {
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
    // 1 = from a single Google update so far (taken as one day)
    df: td?.first ? 1 : undefined,
    // the days that d1 is the average of, when they are fewer than 3
    ...(now && !small && now.n < 3 ? { dn: now.n } : {}),
    d7,
    d30,
    g7,
    est,
    cv,
    spark: last30,
    ranks: gone ? {} : a.ranks || {},
    mv: fresh && !gone ? rankMoves(id, a) : {},
    score: a.score,
    ratings: a.ratings || 0,
    upd: updDays,
    // date of the app's last update on Google Play (YYYY-MM-DD)
    ud: a.upd ? new Date(a.upd).toISOString().slice(0, 10) : null,
    // in-app purchases / ads (from the app page; false = not stated; left out while never read)
    ...(typeof a.iap === 'boolean' ? { iap: a.iap } : {}),
    ...(typeof a.ads === 'boolean' ? { ads: a.ads } : {}),
    // preinstalled on many phones (Google's count also grows with new phones)
    ...(isPre(id) ? { pre: true } : {}),
    // Google Play no longer shows it: { at: first check that found it missing (ms), sure: confirmed by 3 runs }, and
    // its last known installs a day (average of its last 7 days with a value in its daily history)
    ...(gone ? { gone } : {}),
    ...(gone && ld != null ? { ld: ld.v, ...(ld.n < 7 ? { ldn: ld.n } : {}) } : {}),
    ...(a.s ? { s: 1 } : {}),
  };
  list.push({ e, a });
  if (!zero) geoIn.push({ e, id, a, manual, gone: Boolean(gone), t: pts.at(-1)?.[0] ?? null, inst, d7, age, young: relOk && age <= (cfg.geo?.params.youngDays ?? 60) });
}

// ---- Country andaaj (estimate): the exact worldwide numbers split over countries (scripts/geo.mjs, config.json "geo").
// Per app "g": [confidence, daily-share lines, total-share lines]; the page multiplies them with the exact numbers.
// Keeps data/geo-state.json (per-country totals) and data/geo-calib.json (fits from the exact daily numbers).
// Every update is keyed to the snapshot time, so building the same snapshot again changes nothing.
function andaaj(items) {
  // Preinstalled apps: config.json geo.preinstalled plus every topic's own list (Google Calendar, ...).
  const G = { ...cfg.geo, preinstalled: [...new Set([...(cfg.geo.preinstalled || []), ...topics.flatMap((T) => T.preinstalled || [])])] };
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
    // a gone app: its last known chart ranks (data/apps.json keeps them), so it keeps its last estimate
    x.snaps = x.manual || x.gone ? [ranksSnap(x.a)] : windowOf(hist, x.id, x.a, P0);
    x.k = chartedOf(x.snaps, G).size;
    x.cat = catOf(x.a, hist, x.id);
    x.pre = isPreinstalled(x.id, x.a.dev, x.inst, G);
    x.n30 = n30Of(x.id);
    x.N = x.n30 ? Object.values(x.n30).reduce((s, v) => s + v, 0) : 0;
    x.D = !x.gone && x.d7 > 0 ? x.d7 : null;
  }

  // (apps gone from Google Play have no new numbers: never in the calibration)
  const cal = calibrate(read('data/geo-calib.json', null), items.filter((x) => !x.gone), latest, G, P0, C);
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
    for (const x of list) delete x.e.g;
    console.log(`::warning::Country andaaj skipped: ${e.stack || e.message}`);
  }
}

// ---- One file per topic
// First data of the tracker (first count check or daily snapshot).
const firstData = Math.min(hist.snaps[0] ?? Infinity, ticks?.checks?.[0] ?? Infinity);
// When the topic was switched on: data/topics-state.json (written by collect.mjs at the topic's first run), else the
// time its first run found its apps (base apps); never before the tracker's first data. Used for "days of data" and
// the page's "daily installs are filling in" box.
const tstate = read('data/topics-state.json', {});
function startOf(T) {
  const s = tstate?.[T.id]?.start;
  if (Number.isFinite(s)) return Number.isFinite(firstData) ? Math.max(s, firstData) : s;
  const fds = (base) =>
    Object.values(apps)
      .map((a) => a.topics?.[T.id])
      .filter((m) => m && Number.isFinite(m.fd) && (!base || m.base))
      .map((m) => m.fd);
  const f = fds(true).length ? fds(true) : fds(false);
  if (!f.length) return null;
  const t = Math.min(...f);
  return Number.isFinite(firstData) ? Math.max(t, firstData) : t;
}
// Countries of a topic's apps (chart rank, search rank or own estimate line), in config order.
function countriesOf(rows) {
  const have = new Set();
  for (const x of rows) {
    for (const c of [...Object.keys(x.ranks || {}), ...Object.keys(x.sr || {})]) have.add(c);
    for (const m of String(x.g?.[1] || '').matchAll(/\b([a-z]{2})\d+/g)) have.add(m[1]);
  }
  const order = cfg.countries?.charts || [];
  return [...order.filter((c) => have.has(c)), ...[...have].filter((c) => !order.includes(c)).sort()];
}
const today = dayOf(checkedAt);
const index = [];
const files = {};
const hIds = new Set(); // apps of the daily topics (each gets its history in site/h)
// A daily topic changed after the latest daily data ("Edit topic", or its file): data/topics-state.json has other keys, or the
// time a quick pass saw the change. Its apps are judged again here, until the next daily run has read their pages.
const changedSince = (T) => {
  const s = tstate?.[T.id];
  return Boolean(s?.start && !s.off && ((s.h != null && s.h !== topicKeys(T, cfg).h) || s.changedAt > latest));
};
// Country andaaj of a look's apps: the same model on the look's chart ranks only (no review languages, no per-country
// totals), with the daily runs' calibration (data/geo-calib.json, only read here).
function geoOfLook(rows) {
  if (!cfg.geo) return null;
  try {
    const G = { ...cfg.geo, preinstalled: [...new Set([...(cfg.geo.preinstalled || []), ...allTopics.flatMap((T) => T.preinstalled || [])])] };
    const cal = read('data/geo-calib.json', null) || {};
    const Gc = cal.E ? { ...G, propensity: cal.E } : G;
    const P = { ...G.params, b: cal.bUsed ?? G.params.b };
    const sumT = (T) => Object.values(T).reduce((s, v) => s + v, 0);
    const n = { h: 0, m: 0, l: 0 };
    for (const x of rows) {
      const snaps = [ranksSnap(x.rec)];
      const r = shares(snaps, null, Gc, P, null);
      const q = confidence(r, isPreinstalled(x.e.id, x.rec.dev, x.e.inst, G), P);
      if (!q) continue;
      const shown = shownSet(snaps, r, null, Gc, P);
      const young = x.e.relOk && x.e.age <= (P.youngDays ?? 60);
      const sL = toLines(r.s, shown, Gc);
      const bL = toLines(young ? r.s : r.base, shown, Gc);
      if (sumT(sL) !== 10000 || sumT(bL) !== 10000) continue;
      const g = [q, linesStr(sL)];
      if (linesStr(bL) !== g[1]) g.push(linesStr(bL));
      x.e.g = g;
      n[q]++;
    }
    return { v: G.version, b: P.b, cal: geoOut?.cal ?? null, groups: G.groups, n };
  } catch (e) {
    for (const x of rows) delete x.e.g;
    console.log(`::warning::Country andaaj of a look skipped: ${e.message}`);
    return null;
  }
}
for (const T of allTopics) {
  const F = followOf(T, cfg);
  const C = compile(T);
  // Topic file "first" (video-player: video players first, apps that only also play video after them): the extras get
  // x: 1, and the page lists them after the main apps, under the topic file's first.label (topic.also).
  const markExtras = (rows) => {
    if (C.first) for (const x of rows) if (!isFirst(C, x.t, x.genre)) x.x = 1;
  };
  const rules = {
    newDays: F.newDays,
    risingMaxAgeDays: F.risingMaxAgeDays,
    risingMinDaily: F.risingMinDaily,
    stableMinAgeDays: F.stableMinAgeDays,
  };
  const track = trackOf(T);
  let rows = [];
  if (isDaily(T)) {
    const useSr = srOk(T);
    const again = changedSince(T);
    for (const { e, a } of list) {
      const m = a.topics?.[T.id];
      if (!m || (again && !stays({ ...e, fl: Array.isArray(m.fl) ? m.fl : [] }, C, F, latest))) continue;
      rows.push({
        ...e,
        // Search rank only within the top `rankTop` results (same depth in every country).
        sr: useSr ? Object.fromEntries(Object.entries(a.sr?.[T.id] || {}).filter(([, p]) => p <= rankTop)) : {},
        fd: Number.isFinite(m.fd) ? m.fd : null,
        via: Array.isArray(m.via) ? m.via : [],
        base: !!m.base,
        fl: Array.isArray(m.fl) ? m.fl : [],
      });
    }
  }
  // A one-time topic, or a daily topic before its first daily run (data/topics-state.json): its latest look. That is
  // also the case after "Track daily" on a topic that stopped daily tracking earlier (state "off"): its apps' old
  // memberships are still in data/apps.json, but their numbers are from before the stop until the next daily run.
  const st = tstate?.[T.id];
  const L = !isDaily(T) || (!(st?.start && !st.off) && (!rows.length || st?.off)) ? looks[T.id] : null;
  if (L) {
    const lr = entriesOf(L, { rankTop });
    const lookGeo = geoOfLook(lr);
    rows = lr.map(({ e, rec, sr }) => ({
      ...e,
      ...(isPre(e.id) ? { pre: true } : {}),
      sr,
      fd: Number.isFinite(rec.fd) ? rec.fd : null,
      via: Array.isArray(rec.via) ? rec.via : [],
      base: !!rec.base,
      fl: Array.isArray(rec.fl) ? rec.fl : [],
    }))
      // the topic's rules may have changed since the look: judged again by title and genre (the descriptions are not saved)
      .filter((x) => stays(x, C));
    const start = Number.isFinite(L.first) ? L.first : L.lookAt;
    markExtras(rows);
    const found = rows.filter((x) => !x.base && x.fd != null && !x.gone);
    files[T.id] = {
      gen: L.lookAt,
      chk: L.lookAt,
      snaps: L.looks || 1,
      first: start,
      topic: { id: T.id, label: T.label, about: aboutOf(T), start, charts: T.find?.chartCategories || [], ...(T.first?.label ? { also: T.first.label } : {}) },
      rules,
      countries: countriesOf(rows),
      rankTerm: T.find?.rankTerm || T.id,
      rankTop,
      run: null,
      geo: lookGeo,
      apps: rows,
      track,
      lookAt: L.lookAt,
      prevLookAt: L.prevLookAt ?? null,
      looks: L.looks || 1,
      // the latest look's numbers (requests, pages, time); from: "daily" = a daily topic's view frozen by "Stop daily"
      look: L.stat ?? null,
      from: L.from || 'look',
    };
    index.push({
      id: T.id,
      label: T.label,
      about: aboutOf(T),
      edit: editOf(T),
      n: rows.length,
      new30: rows.filter((x) => !x.gone && x.relOk && x.age <= F.newDays).length,
      today: found.filter((x) => dayOf(x.fd) === today).length,
      yday: found.filter((x) => dayOf(x.fd) === today - 1).length,
      // apps no longer on Google Play (shown with their last numbers; in n too); goneSure: of them, removed for sure
      gone: rows.filter((x) => x.gone).length,
      goneSure: rows.filter((x) => x.gone?.sure).length,
      start,
      rankTerm: T.find?.rankTerm || T.id,
      rankTop,
      recent: found.map((x) => x.fd).filter((t) => t >= checkedAt - 8 * DAY).sort((x, y) => x - y),
      track,
      lookAt: L.lookAt,
      prevLookAt: L.prevLookAt ?? null,
      looks: L.looks || 1,
    });
    continue;
  }
  const start = startOf(T);
  // daily installs history files (site/h, below) for the apps of the daily topics
  for (const x of rows) hIds.add(x.id);
  // Found by the tracker (the topic's first run excluded; apps gone from Google Play too): today / yesterday in India
  // time.
  markExtras(rows);
  const found = rows.filter((x) => !x.base && x.fd != null && !x.gone);
  // (the snapshot of the run that switched the topic on is taken at the start of that run, a little before)
  const snaps = start != null ? hist.snaps.filter((t) => t >= start - 3600e3) : rows.length ? hist.snaps : [];
  const topic = { id: T.id, label: T.label, about: aboutOf(T), start, charts: T.find?.chartCategories || [], ...(T.first?.label ? { also: T.first.label } : {}) };
  files[T.id] = {
    gen: latest,
    // latest count check (daily run or quick check)
    chk: checkedAt,
    snaps: snaps.length,
    first: snaps[0] ?? null,
    topic,
    rules,
    countries: countriesOf(rows),
    rankTerm: T.find?.rankTerm || T.id,
    rankTop,
    run,
    // Country andaaj settings for the page (null when config.json has no "geo").
    geo: geoOut,
    apps: rows,
    track,
  };
  index.push({
    id: T.id,
    label: T.label,
    about: aboutOf(T),
    // its details as "Edit topic" (Manage) shows them
    edit: editOf(T),
    n: rows.length,
    new30: rows.filter((x) => !x.gone && x.relOk && x.age <= F.newDays).length,
    today: found.filter((x) => dayOf(x.fd) === today).length,
    yday: found.filter((x) => dayOf(x.fd) === today - 1).length,
    // apps no longer on Google Play (shown with their last numbers; in n too); goneSure: of them, removed for sure (3
    // checks in a row), the others are "not found" while the tracker checks again
    gone: rows.filter((x) => x.gone).length,
    goneSure: rows.filter((x) => x.gone?.sure).length,
    start,
    rankTerm: T.find?.rankTerm || T.id,
    rankTop,
    // Found times of the last 8 days, for the page's "new since your last visit" badge.
    recent: found.map((x) => x.fd).filter((t) => t >= checkedAt - 8 * DAY).sort((x, y) => x - y),
    track,
  });
}

// ---- The country of each app's developer (a damaged or missing file: the page shows no countries, everything else as usual)
let devCountry = null;
try {
  devCountry = read('data/dev-country.json', null)?.a;
} catch (e) {
  console.log(`::warning::data/dev-country.json is damaged (${e.message.split('\n')[0]}): the page shows no countries until the next run reads them again.`);
}
if (devCountry && typeof devCountry === 'object') for (const f of Object.values(files)) for (const x of f.apps) if (typeof devCountry[x.id] === 'string') x.dc = devCountry[x.id];

const site = path.join(ROOT, 'site');
fs.mkdirSync(path.join(site, 't'), { recursive: true });
for (const [id, f] of Object.entries(files)) fs.writeFileSync(path.join(site, 't', `${id}.json`), JSON.stringify(f));
// Files of topics that were switched off or renamed go away (upload.mjs sends the files of site/t that changed).
for (const f of fs.readdirSync(path.join(site, 't'))) if (f.endsWith('.json') && !files[f.slice(0, -5)]) fs.rmSync(path.join(site, 't', f));

// ---- site/x.json: what the page's Search needs of the daily topics, in one small file (it finds apps on Google Play itself):
// { t: [topic ids], a: { <appId>: [installs a day, index of its topic, 1 = a small app: its history is in a shared file] } the
// exact daily installs of the apps followed here,
// g: [the topics' apps that Google Play does not show any more, for the page of their developer's account: { id, t, dev, acc: the
// account's number when it is known, img: its icon here, g: category, n: total installs, d: its last known installs a day, rel, ro: 0 =
// doubtful release date, upd, s, r, f: 1 = in-app purchases + 2 = ads, gone: { at: ms of the first check without it, sure: 1 =
// removed }, k: index of its topic }] }
{
  const t = allTopics.filter((T) => isDaily(T)).map((T) => T.id);
  const a = {};
  const g = new Map();
  for (const [i, id] of t.entries())
    for (const x of files[id]?.apps || []) {
      if (x.d1 != null && !x.gone && hIds.has(x.id)) a[x.id] ??= [x.d1, i];
      if (!x.gone || g.has(x.id)) continue;
      const acc = String(apps[x.id]?.devId ?? '');
      g.set(x.id, {
        id: x.id,
        t: x.t,
        dev: x.dev,
        ...(/^\d{1,24}$/.test(acc) ? { acc } : {}),
        ...(x.icon ? { img: x.icon } : {}),
        g: x.genre,
        n: x.inst,
        ...(x.ld != null ? { d: x.ld } : {}),
        ...(x.rel ? { rel: x.rel, ...(x.relOk ? {} : { ro: 0 }) } : {}),
        ...(x.ud ? { upd: x.ud } : {}),
        ...(x.score ? { s: x.score, r: x.ratings } : {}),
        ...(x.iap || x.ads ? { f: (x.iap ? 1 : 0) + (x.ads ? 2 : 0) } : {}),
        gone: { at: x.gone.at, ...(x.gone.sure ? { sure: 1 } : {}) },
        k: i,
      });
    }
  fs.writeFileSync(path.join(site, 'x.json'), JSON.stringify({ t, a, g: [...g.values()] }));
}

// ---- Daily installs history of each app, the chart on its page: site/h/<n>.json = { "<appId>": scripts/series.mjs hFileOf },
// many apps in one file (n = shardOf(appId, H_FILES)), for every app of a daily topic with at least one day of data (the page
// says so for the others). From
// data/series.json (written by the collector; steps still only in data/ticks.json are added here in memory), with the
// days the app was not on Google Play (data/apps.json "away"). Written only when its content changed; files that hold no app
// any more are deleted. A damaged data/series.json leaves site/h as it is.
// hFiles (site/topics.json): the .json files in site/h after this step's own cleanup; null when the step failed.
let hStat = null;
let hFiles = null;
try {
  if (!series) throw seriesErr || new Error('no series');
  const hDir = path.join(site, 'h');
  fs.mkdirSync(hDir, { recursive: true });
  const inFile = new Map(); // file name -> its apps
  let n = 0;
  for (const id of [...hIds].sort()) {
    const h = held.has(id) ? null : hFileOf(id, series.apps[id], away[id]);
    if (!h) continue;
    n++;
    const f = `${shardOf(id, H_FILES)}.json`;
    inFile.set(f, { ...inFile.get(f), [id]: h });
  }
  const want = new Map([...inFile].map(([f, x]) => [f, JSON.stringify(x)]));
  hStat = { apps: n, files: want.size, wrote: 0, removed: 0 };
  for (const [f, text] of want) {
    const p = path.join(hDir, f);
    if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') === text) continue;
    fs.writeFileSync(p, text);
    hStat.wrote++;
  }
  for (const f of fs.readdirSync(hDir)) {
    if (want.has(f)) continue;
    fs.rmSync(path.join(hDir, f), { force: true, recursive: true });
    hStat.removed++;
  }
  hFiles = fs.readdirSync(hDir).filter((f) => f.endsWith('.json')).length;
} catch (e) {
  console.log(`::warning::Daily installs history files (site/h) not updated: ${e.message}`);
}

// ---- Store listing of each app: site/l/<appId>.json (scripts/listing.mjs pageFile), the "Store listing" section of
// the app's page, for every app of a daily topic with an entry in data/listings.json (written by the collector), with
// "today" = the UTC day of the latest count check (the same data always gives the same files). Written only when its
// content changed; files of other apps are deleted. A damaged or missing data/listings.json leaves site/l as it is.
// lFiles (site/topics.json): the .json files in site/l after this step's own cleanup; null when the step failed.
let lStat = null;
let lFiles = null;
try {
  const lFile = path.join(ROOT, 'data/listings.json');
  if (!fs.existsSync(lFile)) throw new Error('no data/listings.json yet');
  const store = readListings(lFile);
  if (!store) throw new Error('data/listings.json could not be read');
  const LC = listingCfg(cfg);
  const day = new Date(checkedAt).toISOString().slice(0, 10);
  // installs a day (the card's numbers): fast apps are swept more often, so their next check comes sooner
  const momentum = new Map(list.map(({ e }) => [e.id, e.d1 ?? e.d7 ?? e.est ?? 0]));
  // apps gone from Google Play: their last known listing, with no next check
  const goneIds = new Set(list.filter(({ e }) => e.gone).map(({ e }) => e.id));
  const lDir = path.join(site, 'l');
  fs.mkdirSync(lDir, { recursive: true });
  const want = new Map();
  for (const id of [...hIds].sort()) {
    if (!/^[A-Za-z0-9_.]+$/.test(id) || !Object.hasOwn(store.apps, id)) continue; // an app id is a package name: never a path
    const f = pageFile(store.apps[id], { id, today: day, cfg: LC, store, momentum, gone: goneIds.has(id) });
    if (f) want.set(`${id}.json`, JSON.stringify(f));
  }
  lStat = { files: want.size, wrote: 0, removed: 0 };
  for (const [f, text] of want) {
    const p = path.join(lDir, f);
    if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') === text) continue;
    fs.writeFileSync(p, text);
    lStat.wrote++;
  }
  for (const f of fs.readdirSync(lDir)) {
    if (want.has(f)) continue;
    fs.rmSync(path.join(lDir, f), { force: true, recursive: true });
    lStat.removed++;
  }
  lFiles = fs.readdirSync(lDir).filter((f) => f.endsWith('.json')).length;
} catch (e) {
  console.log(`::warning::Store listing files (site/l) not updated: ${e.message}`);
}
const def = files[cfg.defaultTopic] ? cfg.defaultTopic : allTopics[0]?.id ?? null;
// GitHub minutes (rough, scripts/requests.mjs minutesOf): per topic "mins" = its minutes a day in the daily crawling
// (one-time topics: what "Track daily" would add); "minutes" = the daily crawling's total a day and a month, the
// budget (config.json minutesBudget) and the free minutes. The page shows them next to its daily choices.
const mp = minutesOf(allTopics, cfg, (t) => index.find((x) => x.id === t.id)?.n || null);
for (const x of index) x.mins = mp.per[x.id] ?? null;
const minutes = { day: mp.day, month: mp.month, budget: mp.budget, free: mp.free };
// repo: "owner/name" of the GitHub repository (config.json "repo"): the page's topic requests are issues there.
// hFiles, lFiles: the site/h and site/l files of this build (above), read by upload.mjs.
fs.writeFileSync(
  path.join(site, 'topics.json'),
  JSON.stringify({ gen: latest, chk: checkedAt, snaps: hist.snaps.length, first: hist.snaps[0] ?? null, def, run, topics: index, repo: cfg.repo || null, minutes, hFiles, lFiles })
);
// Pages still cached with the old address load data.json: the gallery topic (or the first one).
const old = files.gallery || (def && files[def]);
if (old) fs.writeFileSync(path.join(site, 'data.json'), JSON.stringify(old));
console.log(
  `site/topics.json: ${index.map((x) => `${x.id} ${x.n} apps (found today ${x.today}${x.gone ? `, ${x.gone} gone from Google Play` : ''})`).join(', ')}; ${list.length} apps in all, ` +
    `${hist.snaps.length} snapshots` +
    (geoOut ? `, country andaaj ${JSON.stringify(geoOut.n)}` : '') +
    (hStat ? `; site/h: ${hStat.apps} apps with daily history in ${hStat.files} files (${hStat.wrote} written, ${hStat.removed} removed)` : '') +
    (lStat ? `; site/l: ${lStat.files} apps with a store listing (${lStat.wrote} written, ${lStat.removed} removed)` : '')
);
