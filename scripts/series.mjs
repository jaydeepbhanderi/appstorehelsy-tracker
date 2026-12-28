// Long-term daily installs of every followed app (data/series.json), from Google's own count updates.
//
// data/ticks.json keeps the counts seen in the last 10 days only (scripts/ticks.mjs). Every Google update step found
// there is added here for good, as installs per UTC day, by the daily run (collect.mjs) and every quick pass
// (quick.mjs), whichever sees it first. Reading the same counts again (a re-run, the next pass) adds nothing twice.
// The page's daily installs chart per app (site/h/<n>.json, scripts/build.mjs, hFileOf below) comes from it.
//
// data/series.json: { v: 1, apps: { appId: { d0, v, a, r, s, c } } }, one app per line, ids sorted (small git deltas)
//   d0  UTC date of v[0] ("YYYY-MM-DD")
//   v   installs Google added per UTC day from d0 on, one entry per day, up to the latest day with a value;
//       null = no Google update counted for that day
//   a   (only when not empty) indices into v of days that hold an average: a step that covered k >= 2 days (Google
//       did not update the app's count for a while, or the tracker could not check it) is spread evenly over them
//   r   (only when not empty) those steps: [[i, k], ...], one per step, in order: the step is spread over v[i] to
//       v[i + k - 1] (k >= 2; steps next to each other can hold the same share, and two steps can share a day). Moves
//       with v when d0 moves earlier, as "a". Files written before it have none.
//   s   ms: when tracking of the app started (its first count in data/ticks.json)
//   c   cursor [f, u, k, m, g]: f = first-seen time of the newest count row already added (later rows are new);
//       u = estimated time of the latest Google update added (null: none since tracking started); k = the days that
//       update was spread over; m = highest count added so far (a count Google lowers adds nothing, and the way
//       back up is not counted twice; a lowering that lasts: growth from the lower count is counted, see recordApp);
//       g = the installs that update added (files written before it have no g)
//
// Rules (as ticks.mjs dailyOf):
// - A step's installs go to the UTC day of its estimated update time (ticks.mjs changeAt: the middle of the gap
//   between the two checks, at most 12 hours before the check that saw the new count).
// - A change within MERGE (8 hours) of an update's first change is part of that update (same days). A part that ends
//   lower than the update's highest count: the update's change is to that lower count (as ticks.mjs updatesOf), so
//   what the update added above it is taken back from its days (never below 0), and the lower count is the new mark
//   (never below the count the update started from, so a dip below it that comes back within the update is not
//   counted again).
// - A step that covers k = wholeDays(time since the app's previous update) >= 2 days is spread evenly over the k days
//   ending on its day (the last days get the odd installs), and those days are listed in "a".
// - The first step after tracking started counts as one day (or over the whole days since tracking started, if
//   more: as dailyOf "first").
// - An app that was not on Google Play for a while (data/apps.json "away", scripts/gone.mjs) had no installs then: the
//   first step seen after it came back counts its days from the last check that still found it missing, not from its
//   update before it went missing (those days stay null; the page marks them from the h file's "away"). A count that
//   changed while it was away is dated after that last miss, and from the next UTC day on when the app was found again
//   on a later day (ticks.mjs changeAt; its days: stepDays), never on a day every check missed it.
// - Count rows the cursor points to that are gone from data/ticks.json (an app that left its topics and came back, or
//   a series file older than data/ticks.json's 10 days): the growth since the last count added is one step spread
//   evenly over the whole days since the app's update before (as above, from its return to Google Play when later)
//   up to the day its oldest row kept was first seen. A count lower than the last one added starts again from it.
// Apps: a series is kept while its app is in data/apps.json (followed, stale or removed from Google Play). After an
// app leaves data/apps.json (left its topics, forgotten) its series stays until its last value is KEEP_LEFT_DAYS old,
// so an app that comes back soon goes on with its chart, then it is dropped.
// The file keeps every step on the day Google made it. The page shows whole days (shownDays: a day's installs that came late
// or in two parts are put together, scripts/play.mjs evenDays; an update that Google took back is left out until it comes
// again), and the card the average of the chart's last 3 days (dayNow).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { APPS, readApps } from './apps.mjs';
import { awayEnd, awayOf } from './gone.mjs';
import { evenDays, rateOf } from './play.mjs';
import { changeAt, DAY, dailyOf, foundAfter, MERGE, stepDays, wholeDays } from './ticks.mjs';

export const KEEP_LEFT_DAYS = 90;
export const newSeries = () => ({ v: 1, apps: {} });

// UTC day number <-> "YYYY-MM-DD"
export const dayOf = (t) => Math.floor(t / DAY);
export const dateOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const dayNum = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);

// Adds `x` installs to day `d` of a record (growing v at either end); avg: the day holds part of a multi-day step.
function put(rec, d, x, avg) {
  if (rec.d0 == null) {
    rec.d0 = dateOf(d);
    rec.v = [];
  }
  let d0 = dayNum(rec.d0);
  if (d < d0) {
    const n = d0 - d;
    rec.v = [...Array(n).fill(null), ...rec.v];
    if (rec.a) rec.a = rec.a.map((i) => i + n);
    if (rec.r) rec.r = rec.r.map(([i, k]) => [i + n, k]);
    rec.d0 = dateOf(d);
    d0 = d;
  }
  const i = d - d0;
  while (rec.v.length <= i) rec.v.push(null);
  rec.v[i] = (rec.v[i] ?? 0) + x;
  if (avg && !rec.a?.includes(i)) rec.a = [...(rec.a || []), i].sort((p, q) => p - q);
}
// `add` installs spread evenly over the `k` days ending on day `d` (the last days get the odd installs); a step of 2 or
// more days goes to "r" as [index of its first day, k] (once: a later part of the same update has the same days).
function spread(rec, d, k, add) {
  const base = Math.floor(add / k);
  const rem = add - base * k;
  for (let j = 0; j < k; j++) put(rec, d - k + 1 + j, base + (j >= k - rem ? 1 : 0), k >= 2);
  if (k < 2) return;
  const i = d - k + 1 - dayNum(rec.d0);
  if (!rec.r?.some((x) => x[0] === i && x[1] === k)) rec.r = [...(rec.r || []), [i, k]].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}
// Takes `x` installs back from the `k` days ending on day `d`, as evenly as spread put them (the last days give the odd
// ones), never below 0 on a day (what a day does not hold is taken from the others, the last day first). Returns the
// installs taken back (less than x only when the days hold less).
function unspread(rec, d, k, x) {
  const i0 = d - k + 1 - dayNum(rec.d0);
  const base = Math.floor(x / k);
  const rem = x - base * k;
  let left = x;
  const take = (i, n) => {
    const y = Math.min(n, rec.v[i] ?? 0);
    if (y > 0) {
      rec.v[i] -= y;
      left -= y;
    }
  };
  for (let j = 0; j < k; j++) take(i0 + j, base + (j >= k - rem ? 1 : 0));
  for (let j = k - 1; j >= 0 && left > 0; j--) take(i0 + j, left);
  return x - left;
}
// A cursor (see the file format above); g = null: not known (a cursor of a file written before g).
const cursor = (f, u, k, m, g) => (g == null ? [f, u, k, m] : [f, u, k, m, g]);
const addedOf = (c) => (Number.isFinite(c?.[4]) ? c[4] : null);

// Adds the new Google update steps of one app (its data/ticks.json rows) to the series. Returns true when it added any.
// away: the app's times off Google Play ([[from, to], ...] ms, data/apps.json "away"; null: never).
export function recordApp(series, id, rows, away = null) {
  if (!rows?.length) return false;
  const old = series.apps[id];
  const copy = () => (old ? { ...old, v: [...old.v], ...(old.a ? { a: [...old.a] } : {}), ...(old.r ? { r: old.r.map((x) => [...x]) } : {}) } : { d0: null, v: [], s: rows[0][0] });
  let c;
  let rec = null;
  if (old?.c && rows[0][0] <= old.c[0]) c = [...old.c];
  else if (old?.c && rows[0][1] >= old.c[3]) {
    // The rows the cursor points to are gone (data/ticks.json keeps 10 days: the file is older than that, or the app
    // left its topics and came back): its growth since the last count added (exact: Google's own count) is one step
    // over the whole days from its update before (or its return to Google Play, when later) to the first check that
    // saw the count of its oldest row kept, shared evenly: the days of the updates in between are not known
    // (node scripts/series.mjs --replay finds them).
    const add = rows[0][1] - old.c[3];
    if (add > 0) {
      const t = rows[0][0];
      const k = wholeDays(t - Math.max(old.c[1] ?? old.c[0], awayEnd(away, t) ?? -Infinity));
      rec = copy();
      spread(rec, dayOf(t), k, add);
      c = cursor(rows[0][0], t, k, rows[0][1], add);
    } else c = cursor(rows[0][0], old.c[1], old.c[2], old.c[3], addedOf(old.c));
  } else c = cursor(rows[0][0], null, 0, rows[0][1], 0); // a new app, or its count is lower than before it was away: from its first row on
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row[0] <= c[0]) continue; // added before
    // (an app back on Google Play since the row before: dated after its last miss, ticks.mjs changeAt)
    const t = Math.round(changeAt(rows[i - 1], row, away));
    rec ||= copy();
    const g = addedOf(c);
    if (c[1] != null && t - c[1] <= MERGE) {
      // A later part of the latest update: the same days. A part lower than the update's highest count (the update's
      // change is to this count, as ticks.mjs updatesOf): what it added above this count is taken back from its days
      // (never below 0; g not known: as much as those days hold), and this count is the new mark, but never below the
      // count the update started from (c[3] - g): a count that dips below it and comes back within the update adds
      // only what the update added from there (as updatesOf).
      if (row[1] >= c[3]) {
        const add = row[1] - c[3];
        if (add) spread(rec, dayOf(c[1]), c[2], add);
        c = cursor(row[0], c[1], c[2], row[1], g == null ? null : g + add);
      } else {
        const back = unspread(rec, dayOf(c[1]), c[2], Math.min(c[3] - row[1], g ?? Infinity));
        c = cursor(row[0], c[1], c[2], g == null ? row[1] : Math.max(row[1], c[3] - g), g == null ? null : g - back);
      }
    } else {
      // A new update. Growth from a count Google lowered in an earlier update (the count before this row is below the
      // highest one, this row is higher than it) is counted from the lower count, which becomes the new mark: the
      // lowering lasts. A count that only goes back up to exactly the highest one is a flip back (adds 0).
      const prev = rows[i - 1][1];
      const low = prev < c[3] && row[1] > prev && row[1] !== c[3];
      const add = low ? row[1] - prev : Math.max(0, row[1] - c[3]);
      // k whole days since the previous update (the first one: since tracking started), or since the app came back to
      // Google Play when that is later (it had no installs while it was away; ticks.mjs stepDays: found again on a later
      // UTC day than its last miss, never back to that day)
      const miss = awayEnd(away, row[0]);
      const k = stepDays(t, c[1] ?? c[0], miss, foundAfter(rows, miss));
      spread(rec, dayOf(t), k, add);
      c = cursor(row[0], t, k, low ? row[1] : Math.max(c[3], row[1]), add);
    }
  }
  if (!rec) return false;
  rec.c = c;
  series.apps[id] = { d0: rec.d0, v: rec.v, ...(rec.a?.length ? { a: rec.a } : {}), ...(rec.r?.length ? { r: rec.r } : {}), s: rec.s, c: rec.c };
  return true;
}

// A record without the days of its newest update when that update has brought no installs: Google showed a new count, then
// the old one again (ticks.mjs updatesOf), or a lower one. Those days have no number yet (they are not 0 installs): they come
// back with the count, at one of the next checks.
function settled(rec) {
  const [, u, k, , g] = rec?.c || [];
  if (g !== 0 || u == null || rec.d0 == null) return rec;
  const from = Math.max(0, dayOf(u) - k + 1 - dayNum(rec.d0));
  let n = rec.v.length;
  while (n > from && !rec.v[n - 1]) n--;
  return n === rec.v.length ? rec : { ...rec, v: rec.v.slice(0, n), ...(rec.a ? { a: rec.a.filter((i) => i < n) } : {}), ...(rec.r ? { r: rec.r.filter(([i, d]) => i + d <= n) } : {}) };
}
// The days of a record as the page's chart shows them: { d0, v, a, r } as in the file, from = days left out at the start
// (counting began between the two parts of a day). null: no value. away: its times off Google Play; those days stay empty.
export function shownDays(rec, away = null) {
  rec = settled(rec);
  if (rec?.d0 == null || !rec.v?.some(Number.isFinite)) return null;
  const d0 = dayNum(rec.d0);
  const off = awayOf({ away }).flatMap(([f, t]) => Array.from({ length: dayOf(t) - dayOf(f) + 1 }, (_, i) => dayOf(f) - d0 + i));
  const { v, from, steps } = evenDays(rec.v, rec.r, off);
  const within = (q, i) => q.some(([s, k]) => i >= s && i < s + k);
  const old = (rec.a || []).filter((i) => !within(rec.r || [], i)).map((i) => i - from); // files written before "r"
  return { d0: dateOf(d0 + from), v, a: v.flatMap((_, i) => (within(steps, i) || old.includes(i) ? [i] : [])), r: steps, from };
}
// The daily number of an app's card (scripts/build.mjs): { v, n, first } = the average of the chart's last n days with a
// value (3, fewer at the start); first = all of them belong to the series' first step (its first measurement). null: no value.
export function dayNow(rec, away = null) {
  rec = settled(rec);
  const now = rateOf(shownDays(rec, away) || { v: [] });
  return now && { v: Math.round(now.v), n: now.n, first: rec.v.findLastIndex(Number.isFinite) < (rec.r?.find((x) => x[0] === 0)?.[1] ?? 1) };
}
// The same from an app's counts alone (data/ticks.json rows): ticks.mjs dailyOf with that number.
export function dailyNow(rows, now, active = true) {
  const td = dailyOf(rows, now, active);
  if (!td || td.stall) return td;
  const s = newSeries();
  recordApp(s, 'x', rows);
  const d = dayNow(s.apps.x);
  return d ? { ...td, d1: d.v, first: d.first } : td;
}

// Every app of data/ticks.json; then drops the series of apps that left data/apps.json (keepIds) KEEP_LEFT_DAYS ago.
// away: { appId: [[from, to], ...] } times off Google Play (data/apps.json "away"). Returns { added: apps with new
// steps, dropped, restarted (only when > 0): apps whose count rows its cursor points to are no longer in
// data/ticks.json (their steps in between were added as one shared step), of `known` apps that had a series }.
export function recordAll(series, ticks, { keepIds = null, now = Date.now(), keepLeftDays = KEEP_LEFT_DAYS, away = {} } = {}) {
  let added = 0;
  let restarted = 0;
  let known = 0;
  for (const [id, rows] of Object.entries(ticks?.apps || {})) {
    const old = series.apps[id];
    if (old?.c && rows?.length) {
      known++;
      if (rows[0][0] > old.c[0]) restarted++;
    }
    if (recordApp(series, id, rows, Object.hasOwn(away || {}, id) ? away[id] : null)) added++;
  }
  let dropped = 0;
  if (keepIds) {
    for (const [id, rec] of Object.entries(series.apps)) {
      if (keepIds.has(id)) continue;
      const last = dayNum(rec.d0) + rec.v.length - 1;
      if (dayOf(now) - last > keepLeftDays) {
        delete series.apps[id];
        dropped++;
      }
    }
  }
  return { added, dropped, ...(restarted ? { restarted, known } : {}) };
}

// Stable text: one app per line, ids sorted, fields in a fixed order (the file is committed by every run).
export function serialize(series) {
  const ids = Object.keys(series.apps).sort();
  const line = (id) => {
    const r = series.apps[id];
    return `${JSON.stringify(id)}:${JSON.stringify({ d0: r.d0, v: r.v, ...(r.a?.length ? { a: r.a } : {}), ...(r.r?.length ? { r: r.r } : {}), s: r.s, c: r.c })}`;
  };
  return `{"v":1,"apps":{${ids.length ? `\n${ids.map(line).join(',\n')}\n` : ''}}}\n`;
}

// Reads data/series.json (missing: a new one). A damaged file throws: it is never overwritten (it can be repaired).
export function readSeries(file) {
  if (!fs.existsSync(file)) return newSeries();
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s?.v !== 1 || !s.apps || typeof s.apps !== 'object') throw new Error('not a v1 series file');
  const steps = (r) => r == null || (Array.isArray(r) && r.every((x) => Array.isArray(x) && x.length === 2 && Number.isInteger(x[0]) && x[0] >= 0 && Number.isInteger(x[1]) && x[1] >= 2));
  for (const [id, r] of Object.entries(s.apps)) {
    if (typeof r?.d0 !== 'string' || !Array.isArray(r.v) || !Array.isArray(r.c) || !steps(r.r)) throw new Error(`bad entry ${id}`);
  }
  return s;
}

// collect.mjs / quick.mjs: the new steps of `ticks` into the file (written only when it changed). Never throws:
// a problem is a warning (the day's other data is saved anyway). Returns the recordAll result or null.
// Many apps whose count rows are gone at once means the file is older than the 10 days data/ticks.json keeps (for
// example the first commit of this file long after it was made): each one's growth in between is one step shared
// evenly over those days (recordApp), unless the file is rebuilt from the committed versions of data/ticks.json with
// their exact days (node scripts/series.mjs --replay, on a full clone).
export function updateSeriesFile(file, ticks, { keepIds = null, now = Date.now(), log = console.log, away = {} } = {}) {
  try {
    const series = readSeries(file);
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const r = recordAll(series, ticks, { keepIds, now, away });
    if (r.restarted >= 5 && r.restarted >= 0.2 * r.known) {
      log(`::warning::${path.basename(file)}: ${r.restarted} of ${r.known} apps had no count rows left after the file's last ones (the file is older than data/ticks.json's 10 days): their growth in between is shared evenly over those days. For the exact days rebuild it on a full clone with: node scripts/series.mjs --replay`);
    }
    const text = serialize(series);
    if (text !== before) fs.writeFileSync(file, text);
    return r;
  } catch (e) {
    log(`::warning::${path.basename(path.dirname(file))}/${path.basename(file)} not updated: ${e.message}`);
    return null;
  }
}

// One app's part of its page file site/h/<n>.json (the page's daily installs chart): { id, d0, v, a?, r?, nf?, since, upd, away? }:
// the days of shownDays. a, r = as in data/series.json (r: where each shared step starts and how many days it has). nf: 0 =
// v[0] is no first measurement (the first day was left out).
// since = when tracking of the app started (ms), upd = Google's latest count update (ms). null: no value yet.
// away = [[first UTC day, last UTC day], ...] ("YYYY-MM-DD") of the times the app was not on Google Play (data/apps.json
// "away": from its first to its last check that found it missing); left out when never.
export function hFileOf(id, rec, away = null) {
  const { d0, v, a, r, from } = shownDays(rec, away) || {};
  if (!v) return null;
  const aw = awayOf({ away }).map(([f, t]) => [dateOf(dayOf(f)), dateOf(dayOf(t))]);
  return { id, d0, v, ...(a.length ? { a } : {}), ...(r.length ? { r } : {}), ...(from ? { nf: 0 } : {}), since: rec.s ?? null, upd: rec.c?.[1] ?? null, ...(aw.length ? { away: aw } : {}) };
}

// Many apps share a page file (site/h/<n>.json here, the Market's m/h/<n>.json): n = shardOf(appId, the number of files). So a
// day's new numbers of many thousands of apps are a few hundred uploads. The page has the same formula (site/index.html mShard).
export const H_FILES = 512;
export function shardOf(id, n = 256) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % n).toString(16).padStart(2, '0');
}

// { appId: away list } of data/apps.json (apps that were off Google Play for a while).
export const awayMap = (apps) => Object.fromEntries(Object.entries(apps || {}).map(([id, a]) => [id, awayOf(a)]).filter(([, x]) => x.length));

// Time of the last check in a version of data/ticks.json (0: none).
const lastCheckOf = (t) => Object.values(t.apps).reduce((m, rows) => Math.max(m, (Array.isArray(rows) && rows.at(-1)?.[2]) || 0), t.checks?.at?.(-1) || 0);
// The series rebuilt from versions of data/ticks.json, oldest first (each holds only its last 10 days of counts, so
// every committed version is needed for the days before): the same steps the collector would have recorded at the time,
// with its drop rule. After each version, as the run that wrote it: the series of apps no longer in it (they had left
// data/apps.json) are dropped once their last value is KEEP_LEFT_DAYS old at its last check. At the end the same for
// the apps not in keepIds (data/apps.json; null: none dropped), at `now` (default: the versions' latest check).
export function replaySeries(versions, { keepIds = null, away = {}, now = null } = {}) {
  const series = newSeries();
  let last = 0;
  for (const t of versions) {
    if (!t?.apps || typeof t.apps !== 'object') continue;
    const at = lastCheckOf(t);
    last = Math.max(last, at);
    recordAll(series, t, { away, ...(at ? { keepIds: new Set(Object.keys(t.apps)), now: at } : {}) });
  }
  if (keepIds) recordAll(series, { apps: {} }, { keepIds, now: now ?? (last || Date.now()) });
  return series;
}
// Is the git repository at `root` a shallow clone (git clone --depth: only its latest commits)? false without git.
export function isShallow(root) {
  try {
    return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true';
  } catch {
    return false;
  }
}
// Every committed version of a file (git history of the current branch, oldest first); [] without git or history.
export function gitVersions(root, file) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  let shas = [];
  try {
    shas = git(['log', '--reverse', '--format=%H', '--', file]).split('\n').filter(Boolean);
  } catch {
    return [];
  }
  const out = [];
  for (const sha of shas) {
    try {
      out.push(JSON.parse(git(['show', `${sha}:${file}`])));
    } catch {}
  }
  return out;
}

// By hand: node scripts/series.mjs -> adds the steps of data/ticks.json to data/series.json (also the first fill).
// node scripts/series.mjs --replay -> rebuilds data/series.json from every committed version of data/ticks.json plus
// the current one (git history; run it on an up-to-date full clone, then commit data/series.json): use it when the file
// is first committed more than about 9 days after it was made, or after the warning "had no count rows left" (the
// days in between then hold one shared step per app; the replay gives their exact days). Its first fill (no
// data/series.json yet) is a replay too. A replay refuses to run on a shallow clone (it would lose the older days).
// (Started through a symlinked path too: both sides are compared as real paths.)
const isMain = () => {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (process.argv[1] && isMain()) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const FILE = path.join(ROOT, 'data/series.json');
  const ticks = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/ticks.json'), 'utf8'));
  const apps = fs.existsSync(path.join(ROOT, APPS)) ? readApps(ROOT) : null;
  const keepIds = apps ? new Set(Object.keys(apps)) : null;
  const away = awayMap(apps);
  if (process.argv.includes('--replay') || !fs.existsSync(FILE)) {
    if (isShallow(ROOT)) {
      console.error('data/series.json not rebuilt: this is a shallow clone (only the latest git commits), so most versions of data/ticks.json are missing and the older days would be lost. Get the whole history first (git fetch --unshallow), then run node scripts/series.mjs --replay again.');
      process.exit(1);
    }
    const versions = gitVersions(ROOT, 'data/ticks.json');
    const series = replaySeries([...versions, ticks], { keepIds, away });
    fs.writeFileSync(FILE, serialize(series));
    const n = Object.keys(series.apps).length;
    console.log(`data/series.json rebuilt from ${versions.length} committed versions of data/ticks.json and the current one: ${n} apps.`);
  } else {
    const r = updateSeriesFile(FILE, ticks, { keepIds, away });
    if (!r) process.exit(1);
    const n = Object.keys(readSeries(FILE).apps).length;
    console.log(`data/series.json: ${r.added} apps with new steps, ${r.dropped} dropped, ${n} apps in all.`);
  }
}
