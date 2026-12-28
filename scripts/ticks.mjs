// Worldwide daily installs from Google's own count updates.
//
// Google Play updates each app's exact install count in jumps, each app at its own time of day. In our checks of
// 18 Dec 2026 (05:27 to 11:30 UTC) 23 of 276 counts changed from 05:27 to 07:27, 25 from 07:27 to 11:23 and only 2 in
// both (a big step, then a small one about 3 hours later). Working assumption: about one update per app per day.
// Two counts taken 15 hours apart can therefore hold a full day of installs, or none at all. So every count the
// tracker sees is kept here (the daily run, the quick checks every few hours and their new finds), and daily installs
// are the installs Google added between its two latest updates of the app, per day (whole days: see wholeDays).
// Checked on 19 Dec 2026 (real data): of the apps watched for 19+ hours, 96-100% (10K+ installs) changed exactly once,
// no count ever went down, the same number in every country; update times cluster 12-17 UTC (some 06-11 UTC).
// Seen on 18-23 Dec 2026: an app's day often comes in two parts, nearly all of it and, hours before or after, a small rest
// (0.1-10%). Google Photos: 18,648 on 18 Dec was only such a rest, its days are 5.0-5.3 million. More than MERGE hours
// apart the two parts are two updates here; the page puts them together (scripts/play.mjs evenDays).
// Every Google update step is also kept for good, as installs per day, in data/series.json (scripts/series.mjs).
//
// data/ticks.json: { v: 1, checks: [time, ...], apps: { appId: [[firstSeen, count, lastSeen], ...] } }
//   one row per count value: the first and the last check that saw it (ms). checks = times of full count checks.

import { awayEnd } from './gone.mjs';

export const DAY = 864e5;
// Changes this close together are one Google update (an update can land in two steps).
export const MERGE = 8 * 3600e3;
// Rows older than this are dropped (the last one before the cut is kept as the "before" of the next change).
// Daily installs need only the last few days; a short history keeps the file (committed about 8 times a day) small.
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

// An app without a count here yet, but with counts from its topic's looks (data/once "c": [[time, count], ...], at most 3
// days old): they stand before its first count here, so its first daily number comes a day sooner.
export function seedLook(ticks, id, counts, now) {
  if (ticks.apps[id]?.length) return;
  const c = (counts || []).filter(([t]) => now - t <= 3 * DAY && t <= now);
  for (const [t, v] of c.sort((x, y) => x[0] - y[0])) observe(ticks, id, t, v);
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
// joins that update; one that brings the count back to where the update started takes it away: not all of Google's servers
// have a new count at the same time, and it comes again at one of the next checks (28 Dec 2026: 60 of 3,600 apps within an
// hour of many checks). away (data/apps.json "away", scripts/gone.mjs): see changeAt.
// Estimated time of the change from count row `a` to the next row `b` (the rule above). An app that came back to Google
// Play between the two checks (a time away ended after `a` was last seen) had no installs while it was away: its change
// is dated after the last check that still found it missing (the middle of the gap from that check to `b`, or later by
// the rule above), and when `b` came on a later UTC day than that check, from 00:00 UTC of the next day on (that day's
// checks may all have missed it; the page marks it away), so never on a day every check missed it (scripts/series.mjs
// uses the same time, and stepDays for its days).
export function changeAt(a, b, away = null) {
  const t = Math.max((a[2] + b[0]) / 2, b[0] - DAY / 2);
  const back = awayEnd(away, b[0]);
  if (back == null || back < a[2]) return t;
  const next = (Math.floor(back / DAY) + 1) * DAY;
  return Math.max(t, (back + b[0]) / 2, b[0] >= next ? next : -Infinity);
}
export function updatesOf(rows, away = null) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const t = changeAt(rows[i - 1], rows[i], away);
    const prev = out.at(-1);
    if (!prev || t - prev.t > MERGE) out.push({ t, from: rows[i - 1][1], to: rows[i][1] });
    else if (rows[i][1] === prev.from) out.pop();
    else prev.to = rows[i][1];
  }
  return out;
}

// Whole days between two times, at least 1. Google updates a count about once a day, and an update time is only
// known as the middle of the gap between two checks (hours off): two updates 15 hours apart are one day's update,
// not 1.6 days of installs (dividing by the hours between them would add up to 60% noise).
export const wholeDays = (ms) => Math.max(1, Math.round(ms / DAY));

// The first check that found an app again after its last miss `back`, when its count rows show it (they keep only the
// first and the last check of each count): the first row first seen after it, if the row before was last seen before.
export function foundAfter(rows, back) {
  if (back == null || !rows?.length) return null;
  const j = rows.findIndex((r) => r[0] > back);
  return j > 0 && rows[j - 1][2] <= back ? rows[j][0] : null;
}
// Whole days of a step at time t: since `from` (the app's update before it, or the start of its tracking), or since its
// return to Google Play when that is later (back: its last miss; it had no installs while it was away). Found again on
// a later UTC day than that miss (`found`, foundAfter): the days never reach back to the day of the miss (as changeAt).
export function stepDays(t, from, back = null, found = null) {
  if (back == null || back < from) return wholeDays(t - from);
  const k = wholeDays(t - back);
  const d = Math.floor(back / DAY);
  return found != null && Math.floor(found / DAY) > d ? Math.max(1, Math.min(k, Math.floor(t / DAY) - d)) : k;
}

// Daily installs of one app at `now` (time of the latest check), or null when not known yet.
//   { d1, at, first }: d1 = installs per day; at = time of Google's latest update of the app;
//   first = true when only one update has been seen, so its installs are taken as one day; stall: true (only then) =
//   the 0 of "no update for 2.5 days" below. (The page's card takes its number from the app's daily installs history
//   instead, scripts/build.mjs: the same as the chart; this decides when there is no number and the stall's 0.)
// - Two updates (at least 18 hours apart): installs added from the earlier to the later one / the whole number of days
//   between them (wholeDays; 30 at most).
// - One update: the installs it added, as one day (or over the whole days since tracking started, if more than one).
// - No update for 2.5 days although Google is updating other apps (`active`): 0.
// - Not seen by a check in the last day (removed from Play, or checks failed): null.
// - Back on Google Play after a time away (`away`: [[from, to], ...], data/apps.json, scripts/gone.mjs): it had no
//   installs while it was away, so the days count from `to` (the last check that still found it missing) when that is
//   later (stepDays), and its first change after it came back is dated after `to` (changeAt); no count change seen
//   since it came back: null (0 after 2.5 days back without one).
export function dailyOf(rows, now, active = true, away = null) {
  if (!rows?.length || now - rows.at(-1)[2] > DAY) return null;
  const U = updatesOf(rows, away);
  const L = U.at(-1);
  const back = awayEnd(away);
  const stall = () => ({ d1: 0, at: L ? Math.round(L.t) : null, first: false, stall: true });
  if (back != null && rows.at(-1)[0] <= back) return active && now - back > 2.5 * DAY ? stall() : null;
  if (now - (L ? L.t : rows[0][0]) > 2.5 * DAY) return active ? stall() : null;
  if (!L) return null; // Google has not updated this app's count since tracking started
  let P = null;
  for (let i = U.length - 2; i >= 0; i--) {
    if (L.t - U[i].t >= 0.75 * DAY) {
      P = U[i];
      break;
    }
  }
  const [t0, v0] = P ? [P.t, P.to] : [rows[0][0], rows[0][1]];
  const k = stepDays(L.t, t0, back, foundAfter(rows, back));
  const days = P ? Math.min(30, k) : k;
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
// slowEveryHours ago or more (90 minutes earlier is fine: GitHub starts scheduled jobs late): with 9 hours (config.json)
// they are checked three times a day, by the daily run at 22:17 (which reads every followed app's page) and the quick
// passes of 07:17 and 16:17, and dailyOf still works from it (Google updates a count about once a day). Checks at most
// 9 hours apart date an update within 4.5 hours, so two updates a day apart are dated 15 to 33 hours apart: one day
// each (wholeDays). With 12 hours, an update at 09:55 one day and at 10:40 the next were dated 36 hours apart, 2 days.
// Returns { due, later } (app ids).
export function countDue(ids, apps, ticks, now, counts = {}, active = true) {
  const below = counts.slowBelowDaily ?? 200;
  const big = counts.fastMinInstalls ?? 100000;
  const every = (counts.slowEveryHours ?? 9) * 3600e3 - 90 * 60e3;
  const due = [];
  const later = [];
  for (const id of ids) {
    const rows = ticks?.apps?.[id];
    if (!rows?.length) {
      due.push(id);
      continue;
    }
    const d = dailyOf(rows, now, active, apps?.[id]?.away);
    const slow = d ? d.d1 < below : rows.at(-1)[1] < big;
    if (slow && now - rows.at(-1)[2] < every) later.push(id);
    else due.push(id);
  }
  return { due, later };
}
