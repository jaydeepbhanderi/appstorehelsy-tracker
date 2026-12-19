// Long-term daily installs of every followed app (data/series.json), from Google's own count updates.
//
// data/ticks.json keeps the counts seen in the last 10 days only (scripts/ticks.mjs). Every Google update step found
// there is added here for good, as installs per UTC day, by the daily run (collect.mjs) and every quick pass
// (quick.mjs), whichever sees it first. Reading the same counts again (a re-run, the next pass) adds nothing twice.
// The page's daily installs chart per app (site/h/<appId>.json, scripts/build.mjs hFileOf) comes from it.
//
// data/series.json: { v: 1, apps: { appId: { d0, v, a, s, c } } }, one app per line, ids sorted (small git deltas)
//   d0  UTC date of v[0] ("YYYY-MM-DD")
//   v   installs Google added per UTC day from d0 on, one entry per day, up to the latest day with a value;
//       null = no Google update counted for that day
//   a   (only when not empty) indices into v of days that hold an average: a step that covered k >= 2 days (Google
//       did not update the app's count for a while, or the tracker could not check it) is spread evenly over them
//   s   ms: when tracking of the app started (its first count in data/ticks.json)
//   c   cursor [r, u, k, m]: r = first-seen time of the newest count row already added (later rows are new);
//       u = estimated time of the latest Google update added (null: none since tracking started); k = the days that
//       update was spread over; m = highest count added so far (a count Google lowers adds nothing, and the way
//       back up is not counted twice; a lowering that lasts: growth from the lower count is counted, see recordApp)
//
// Rules (as ticks.mjs dailyOf):
// - A step's installs go to the UTC day of its estimated update time (ticks.mjs changeAt: the middle of the gap
//   between the two checks, at most 12 hours before the check that saw the new count).
// - A change within MERGE (8 hours) of an update's first change is part of that update (same days).
// - A step that covers k = wholeDays(time since the app's previous update) >= 2 days is spread evenly over the k days
//   ending on its day (the last days get the odd installs), and those days are listed in "a".
// - The first step after tracking started counts as one day (or over the whole days since tracking started, if
//   more: as dailyOf "first").
// - An app that was not on Google Play for a while (data/apps.json "away", scripts/gone.mjs) had no installs then: the
//   first step seen after it came back counts its days from the last check that still found it missing, not from its
//   update before it went missing (those days stay null; the page marks them from the h file's "away").
// - Count rows the cursor points to that are gone from data/ticks.json (an app that left its topics and came back, or
//   a series file older than data/ticks.json's 10 days): the growth since the last count added is one step spread
//   evenly over the whole days since the app's update before (as above, from its return to Google Play when later)
//   up to the day its oldest row kept was first seen. A count lower than the last one added starts again from it.
// Apps: a series is kept while its app is in data/apps.json (followed, stale or removed from Google Play). After an
// app leaves data/apps.json (left its topics, forgotten) its series stays until its last value is KEEP_LEFT_DAYS old,
// so an app that comes back soon goes on with its chart, then it is dropped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { awayEnd, awayOf } from './gone.mjs';
import { changeAt, DAY, MERGE, wholeDays } from './ticks.mjs';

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
    rec.d0 = dateOf(d);
    d0 = d;
  }
  const i = d - d0;
  while (rec.v.length <= i) rec.v.push(null);
  rec.v[i] = (rec.v[i] ?? 0) + x;
  if (avg && !rec.a?.includes(i)) rec.a = [...(rec.a || []), i].sort((p, q) => p - q);
}
// `add` installs spread evenly over the `k` days ending on day `d`.
function spread(rec, d, k, add) {
  const base = Math.floor(add / k);
  const rem = add - base * k;
  for (let j = 0; j < k; j++) put(rec, d - k + 1 + j, base + (j >= k - rem ? 1 : 0), k >= 2);
}

// Adds the new Google update steps of one app (its data/ticks.json rows) to the series. Returns true when it added any.
// away: the app's times off Google Play ([[from, to], ...] ms, data/apps.json "away"; null: never).
export function recordApp(series, id, rows, away = null) {
  if (!rows?.length) return false;
  const old = series.apps[id];
  const copy = () => (old ? { ...old, v: [...old.v], ...(old.a ? { a: [...old.a] } : {}) } : { d0: null, v: [], s: rows[0][0] });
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
      c = [rows[0][0], t, k, rows[0][1]];
    } else c = [rows[0][0], old.c[1], old.c[2], old.c[3]];
  } else c = [rows[0][0], null, 0, rows[0][1]]; // a new app, or its count is lower than before it was away: from its first row on
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row[0] <= c[0]) continue; // added before
    const t = Math.round(changeAt(rows[i - 1], row));
    rec ||= copy();
    if (c[1] != null && t - c[1] <= MERGE) {
      // a later part of the latest update: the same days
      const add = Math.max(0, row[1] - c[3]);
      if (add) spread(rec, dayOf(c[1]), c[2], add);
      c = [row[0], c[1], c[2], Math.max(c[3], row[1])];
    } else {
      // A new update. Growth from a count Google lowered in an earlier update (the count before this row is below the
      // highest one, this row is higher than it) is counted from the lower count, which becomes the new mark: the
      // lowering lasts. A count that only goes back up to exactly the highest one is a flip back (adds 0).
      const prev = rows[i - 1][1];
      const low = prev < c[3] && row[1] > prev && row[1] !== c[3];
      const add = low ? row[1] - prev : Math.max(0, row[1] - c[3]);
      // k whole days since the previous update (the first one: since tracking started), or since the app came back to
      // Google Play when that is later (it had no installs while it was away)
      const k = wholeDays(t - Math.max(c[1] ?? c[0], awayEnd(away, row[0]) ?? -Infinity));
      spread(rec, dayOf(t), k, add);
      c = [row[0], t, k, low ? row[1] : Math.max(c[3], row[1])];
    }
  }
  if (!rec) return false;
  rec.c = c;
  series.apps[id] = { d0: rec.d0, v: rec.v, ...(rec.a?.length ? { a: rec.a } : {}), s: rec.s, c: rec.c };
  return true;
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
    return `${JSON.stringify(id)}:${JSON.stringify({ d0: r.d0, v: r.v, ...(r.a?.length ? { a: r.a } : {}), s: r.s, c: r.c })}`;
  };
  return `{"v":1,"apps":{${ids.length ? `\n${ids.map(line).join(',\n')}\n` : ''}}}\n`;
}

// Reads data/series.json (missing: a new one). A damaged file throws: it is never overwritten (it can be repaired).
export function readSeries(file) {
  if (!fs.existsSync(file)) return newSeries();
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s?.v !== 1 || !s.apps || typeof s.apps !== 'object') throw new Error('not a v1 series file');
  for (const [id, r] of Object.entries(s.apps)) {
    if (typeof r?.d0 !== 'string' || !Array.isArray(r.v) || !Array.isArray(r.c)) throw new Error(`bad entry ${id}`);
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

// One app's page file site/h/<appId>.json (the page's daily installs chart): { id, d0, v, a?, since, upd, away? }.
// since = when tracking of the app started (ms), upd = Google's latest count update (ms). null: no value yet.
// away = [[first UTC day, last UTC day], ...] ("YYYY-MM-DD") of the times the app was not on Google Play (data/apps.json
// "away": from its first to its last check that found it missing); left out when never.
export function hFileOf(id, rec, away = null) {
  if (!rec?.v?.length || rec.d0 == null) return null;
  const aw = awayOf({ away }).map(([f, t]) => [dateOf(dayOf(f)), dateOf(dayOf(t))]);
  return { id, d0: rec.d0, v: rec.v, ...(rec.a?.length ? { a: rec.a } : {}), since: rec.s ?? null, upd: rec.c?.[1] ?? null, ...(aw.length ? { away: aw } : {}) };
}

// { appId: away list } of data/apps.json (apps that were off Google Play for a while).
export const awayMap = (apps) => Object.fromEntries(Object.entries(apps || {}).map(([id, a]) => [id, awayOf(a)]).filter(([, x]) => x.length));

// The series rebuilt from versions of data/ticks.json, oldest first (each holds only its last 10 days of counts, so
// every committed version is needed for the days before): the same steps the collector would have recorded at the time,
// for the apps in keepIds (data/apps.json; null: all).
export function replaySeries(versions, { keepIds = null, away = {} } = {}) {
  const series = newSeries();
  for (const t of versions) if (t?.apps && typeof t.apps === 'object') recordAll(series, t, { away });
  if (keepIds) for (const id of Object.keys(series.apps)) if (!keepIds.has(id)) delete series.apps[id];
  return series;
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
// data/series.json yet) is a replay too.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const FILE = path.join(ROOT, 'data/series.json');
  const ticks = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/ticks.json'), 'utf8'));
  const appsFile = path.join(ROOT, 'data/apps.json');
  const apps = fs.existsSync(appsFile) ? JSON.parse(fs.readFileSync(appsFile, 'utf8')) : null;
  const keepIds = apps ? new Set(Object.keys(apps)) : null;
  const away = awayMap(apps);
  if (process.argv.includes('--replay') || !fs.existsSync(FILE)) {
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
