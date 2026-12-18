// Worldwide daily installs from Google's own count updates.
//
// Google Play updates each app's exact install count in jumps, each app at its own time of day. In our checks of
// 18 Dec 2026 (05:27 to 11:30 UTC) 23 of 276 counts changed from 05:27 to 07:27, 25 from 07:27 to 11:23 and only 2 in
// both (a big step, then a small one about 3 hours later). Working assumption: about one update per app per day.
// Two counts taken 15 hours apart can therefore hold a full day of installs, or none at all. So every count the
// tracker sees is kept here (the daily run, the quick checks every few hours and their new finds), and daily installs
// are the installs Google added between its two latest updates of the app, per 24 hours.
//
// data/ticks.json: { v: 1, checks: [time, ...], apps: { appId: [[firstSeen, count, lastSeen], ...] } }
//   one row per count value: the first and the last check that saw it (ms). checks = times of full count checks.

export const DAY = 864e5;
// Changes this close together are one Google update (an update can land in two steps).
export const MERGE = 8 * 3600e3;
// Rows older than this are dropped (the last one before the cut is kept as the "before" of the next change).
// Daily installs need only the last few days; a short history keeps the file (committed ~6 times a day) small.
const KEEP_DAYS = 10;

export const newTicks = () => ({ v: 1, checks: [], apps: {} });

// One check of one app. Checks of an app must come in time order; an older one is ignored.
export function observe(ticks, id, t, inst) {
  if (!Number.isFinite(inst) || inst <= 0 || !Number.isFinite(t)) return;
  const rows = (ticks.apps[id] ||= []);
  const last = rows.at(-1);
  if (last && t < last[2]) return;
  if (last && last[1] === inst) last[2] = t;
  else rows.push([t, inst, t]);
}

// A check that looked at (almost) every app.
export function addCheck(ticks, t) {
  ticks.checks = [...(ticks.checks || []), t].slice(-200);
}

// Keeps only apps in `keepIds` and rows from the last KEEP_DAYS days.
export function prune(ticks, now, keepIds) {
  const cut = now - KEEP_DAYS * DAY;
  for (const id of Object.keys(ticks.apps)) {
    if (keepIds && !keepIds.has(id)) {
      delete ticks.apps[id];
      continue;
    }
    const rows = ticks.apps[id];
    while (rows.length > 2 && rows[1][2] < cut) rows.shift();
  }
  return ticks;
}

// Google's updates of one app: [{ t, from, to }]. t = middle of the gap between the last check that saw the old
// count and the first that saw the new one, but at most 12 hours before that first check (after days without checks
// the middle of the gap would be days away from the real update). A change within MERGE of an update's first change
// joins that update.
export function updatesOf(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const t = Math.max((rows[i - 1][2] + rows[i][0]) / 2, rows[i][0] - DAY / 2);
    const prev = out.at(-1);
    if (prev && t - prev.t <= MERGE) prev.to = rows[i][1];
    else out.push({ t, from: rows[i - 1][1], to: rows[i][1] });
  }
  return out;
}

// Daily installs of one app at `now` (time of the latest check), or null when not known yet.
//   { d1, at, first }: d1 = installs per 24 hours; at = time of Google's latest update of the app;
//   first = true when only one update has been seen, so its installs are taken as one day.
// - Two updates (at least 18 hours apart): installs added from the earlier to the later one / days between them.
// - One update: the installs it added, as one day (or over the days since tracking started, if more than one).
// - No update for 2.5 days although Google is updating other apps (`active`): 0.
// - Not seen by a check in the last day (removed from Play, or checks failed): null.
export function dailyOf(rows, now, active = true) {
  if (!rows?.length || now - rows.at(-1)[2] > DAY) return null;
  const U = updatesOf(rows);
  const L = U.at(-1);
  if (now - (L ? L.t : rows[0][0]) > 2.5 * DAY) return active ? { d1: 0, at: L ? Math.round(L.t) : null, first: false } : null;
  if (!L) return null; // Google has not updated this app's count since tracking started
  let P = null;
  for (let i = U.length - 2; i >= 0; i--) {
    if (L.t - U[i].t >= 0.75 * DAY) {
      P = U[i];
      break;
    }
  }
  const [t0, v0] = P ? [P.t, P.to] : [rows[0][0], rows[0][1]];
  const days = P ? Math.min(30, (L.t - t0) / DAY) : Math.max(1, (L.t - t0) / DAY);
  return { d1: Math.max(0, Math.round((L.to - v0) / days)), at: Math.round(L.t), first: !P };
}

// Is Google updating counts? Of the apps with an update in the 7 days before time t, at least half had one in the
// last 1.5 days before t; checked now and a day ago, so apps that Google has not reached yet after a pause are not
// shown as 0. While Google pauses its counts, apps show "no number" instead of 0. Fewer than 20 apps: assume yes.
export function googleActive(ticks, now) {
  const all = Object.values(ticks?.apps || {});
  if (all.length < 20) return true;
  const U = all.map((rows) => updatesOf(rows));
  const at = (t) => {
    let week = 0;
    let recent = 0;
    for (const u of U) {
      let L = null;
      for (const x of u) if (x.t <= t) L = x;
      if (!L || t - L.t > 7 * DAY) continue;
      week++;
      if (t - L.t <= 1.5 * DAY) recent++;
    }
    return week > 0 && recent >= week / 2;
  };
  return at(now) && at(now - DAY);
}

// Time of the latest check: the newest full check, or the daily snapshot if that is newer.
export const lastCheck = (ticks, snapT) => Math.max(snapT || 0, ticks?.checks?.at(-1) || 0);

// Tiered quick checks (config.json "counts"; saves GitHub minutes). Counted at every quick check: apps with
// slowBelowDaily or more daily installs, apps whose daily installs are not known yet but that have fastMinInstalls or
// more installs, and apps without a count yet. All others (small apps) only when their count was last seen
// slowEveryHours ago or more (90 minutes earlier is fine: GitHub starts scheduled jobs late): with 20 hours, the daily
// run (which reads every followed app's page) is in practice their one check a day, and dailyOf still works from it
// (Google updates a count about once a day). Returns { due, later } (app ids).
export function countDue(ids, apps, ticks, now, counts = {}, active = true) {
  const below = counts.slowBelowDaily ?? 200;
  const big = counts.fastMinInstalls ?? 100000;
  const every = (counts.slowEveryHours ?? 20) * 3600e3 - 90 * 60e3;
  const due = [];
  const later = [];
  for (const id of ids) {
    const rows = ticks?.apps?.[id];
    if (!rows?.length) {
      due.push(id);
      continue;
    }
    const d = dailyOf(rows, now, active);
    const slow = d ? d.d1 < below : rows.at(-1)[1] < big;
    if (slow && now - rows.at(-1)[2] < every) later.push(id);
    else due.push(id);
  }
  return { due, later };
}
