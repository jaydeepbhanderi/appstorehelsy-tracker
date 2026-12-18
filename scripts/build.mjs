// Turns the saved history into the numbers the page shows (site/data.json).
//   d1  = installs gained since the previous snapshot, scaled to 24 hours
//   d7  = average installs per day over about the last 7 days
//   d30 = average installs per day over about the last 30 days
//   est = total installs / days since release (a rough estimate, used until history exists)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
// Installs per day for each step between snapshots that are 0.5 to 2 days apart (gaps are skipped).
function dailyRates(pts) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const span = (pts[i][0] - pts[i - 1][0]) / DAY;
    if (span >= 0.5 && span <= 2) out.push({ t: pts[i][0], v: Math.max(0, Math.round((pts[i][1] - pts[i - 1][1]) / span)) });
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
  const d1 = fresh && rates.length && rates.at(-1).t === pts.at(-1)[0] ? rates.at(-1).v : null;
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
  // Rough estimate, only for apps with no history yet (first day) and a trustworthy release date.
  const est = pts.length < 2 && relOk ? Math.round(inst / Math.max(1, age)) : null;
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
    inst,
    d1,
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
}

const out = {
  gen: latest,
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
  apps: list,
};
fs.mkdirSync(path.join(ROOT, 'site'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'site/data.json'), JSON.stringify(out));
console.log(`site/data.json: ${list.length} apps, ${hist.snaps.length} snapshots`);
