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

const list = [];
for (const [id, a] of Object.entries(apps)) {
  if (a.removed || a.stale) continue;
  const pts = points(id);
  if (!pts.length) continue;
  // Not updated for 3+ days: leave it out. Not in the latest snapshot: show totals but no daily numbers.
  const lagDays = (latest - pts.at(-1)[0]) / DAY;
  if (lagDays > 3) continue;
  const fresh = lagDays < 0.5;
  const inst = pts.at(-1)[1];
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
    sr: a.sr || {},
    score: a.score,
    ratings: a.ratings || 0,
    upd: updDays,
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
  run,
  apps: list,
};
fs.mkdirSync(path.join(ROOT, 'site'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'site/data.json'), JSON.stringify(out));
console.log(`site/data.json: ${list.length} apps, ${hist.snaps.length} snapshots`);
