// Rotating searches spread over the day's runs (config.json discovery.searchGroups; scripts/discover.mjs searchJobs).
// The searches that only find candidates (seed terms that are neither core nor the rank term, modifiers, Google's
// suggestions: about 460 for 3 topics) are split into discovery.searchGroups fixed groups (discover.mjs slotOf, a hash
// of term, country and language). Every run, the full run (scripts/collect.mjs, with its core, rank-term and local
// searches) and each quick pass (scripts/quick.mjs, at the end of its discovery list), searches the groups whose turn
// it is: each group once in searchRotateDays days (1: every day). With 8 groups and 8 runs a day (22:17 and every 3
// hours, .github/workflows/daily.yml) a run normally searches one group, and every search term is searched every day.
//
// Choice (pickGroups). Every group has a turn once a period, at a fixed time: group g's turn begins TURN0 + g slots
// into the period (slot = period / groups; with 8 groups a day group 0 at 01:00 UTC, group 1 at 04:00, ... group 7 at
// 22:00, a quarter hour before the runs of .github/workflows/daily.yml at :17). A run searches every group not searched
// in full since its latest turn began, longest unsearched first, but no group searched in full within half a period
// (12 hours), so two runs close together never search the same group. A quick pass takes at most QUICK_MAX_GROUPS
// (after dropped runs the rest wait for the next runs); the full run takes them all. A run that starts after the next
// turn began also takes that group, and the run after it has none; groups searched together after dropped runs are
// back at their own runs the next day, as the turns stay put. A new record (or one made for another number of groups)
// counts each group as searched at its latest turn's start, except the group whose turn began last (it is due now):
// from the first day every run takes its own group.
// Catch-up (catchUpGroups): the full run (also a quick pass that collects, see backupSkip: the 04:17 backup or a pass
// that takes over; a push or a run by hand) also takes a group that is not due but was searched in full at least half a
// period ago when no quick pass since then searched a group in full (Google stopped them, or GitHub dropped them). Such
// a group would next wait for a quick pass at its next turn, and when the passes keep failing, for the full run after
// next (two days); the full run may pause for Google, so it searches it now. On a normal day the quick passes search
// their groups, and nothing more is taken.
// The full run asks every topic's fixed searches first, then its rotating groups, oldest first (plan.order), so a
// stop or the time cap cuts rotating searches, not a later topic's rank and core searches.
//
// data/search-slots.json (written by every run that searched, committed with the other data):
//   { v: 1, groups: 8, since: ms the record began, last: [ms of each group's latest full search], part: { "<group>":
//     [[run start ms, [searchKey, ...]], ...] } (only while a group is cut short: the searches each run asked of it),
//     runs: [[run start ms, "daily"|"quick", [groups picked], [groups searched in full], searches planned, searches
//     asked], ... the last 24 runs] }
// since: a new record is a new grouping, so a topic's first full look under it needs every group searched in full
// after since (slotLooks; discover.mjs topicStarts keeps the topic settling until then: older apps that its searches
// reach for the first time are not "found today"). The times of a new record (see above) are guesses, all before
// since, and never count as searches.
// A group counts as searched in full when every one of its searches was asked (an answer, or an error other than
// "too many requests"). A group cut short by the time cap, or by a stop after "too many requests", keeps its old time,
// so the next run takes it first; the searches it did ask (part: each kept for half a period from the run that asked
// it) are not asked again: that run asks the others. The time saved is the run's start. When Google keeps cutting the
// quick passes, a group can need more than half a period of them: its searches asked longer ago than that are asked
// again (the full run, which gets more searches through, then finishes it).
//
// Without discovery.searchGroups (or below 2) nothing here applies: the older rotation, in the full run only (one of
// searchRotateDays groups a day, discover.mjs rotGroup), and no file is written.
import fs from 'node:fs';
import path from 'node:path';
import { DAY, busy, searchJobs, searchKey, searchYear } from './discover.mjs';

export const SLOTS_V = 1;
export const SLOTS_FILE = 'data/search-slots.json';
export const QUICK_MAX_GROUPS = 2;
const RUN_LOG = 24;
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

// { groups, periodMs, slotMs } from config.json discovery, or null (the older rotation).
export function slotCfg(cfg) {
  const D = cfg?.discovery || {};
  const groups = Math.floor(Number(D.searchGroups) || 0);
  if (groups < 2) return null;
  const days = Number(D.searchRotateDays);
  const periodMs = (days > 0 ? days : 1) * DAY;
  return { groups, periodMs, slotMs: periodMs / groups };
}

// Group g's turns begin TURN0 + g slots into every period (periods counted from 1970-01-01 UTC): 01:00 UTC, then
// every 3 hours with 8 groups a day, a quarter hour before the runs (daily.yml crons at :17 past 01, 04, ... 22).
export const TURN0 = 3600e3;
// Start of group g's latest turn at or before now (ms).
export function turnOf(g, sc, now) {
  const x = (now - TURN0 - g * sc.slotMs) % sc.periodMs;
  return now - (x < 0 ? x + sc.periodMs : x);
}

// A record made for these settings (one of another version or number of groups, or a broken one, starts anew).
const valid = (state, sc) => state?.v === SLOTS_V && state.groups === sc.groups && Array.isArray(state.last) && state.last.length === sc.groups;

// Time of each group's latest full search (ms). A record that is missing, broken or made for another number of groups
// starts as if each group was searched when its latest turn began, the group whose turn began last a period before
// (it is due now, the others at their next turns).
export function slotTimes(state, sc, now) {
  const ok = valid(state, sc);
  return Array.from({ length: sc.groups }, (_, g) => {
    const t = ok ? state.last[g] : null;
    if (Number.isFinite(t)) return t;
    const turn = turnOf(g, sc, now);
    return now - turn < sc.slotMs ? turn - sc.periodMs : turn;
  });
}

// When the record began (since): a new record begins now; a record written before there was such a field: 0.
export function slotSince(state, sc, now) {
  if (!valid(state, sc)) return now;
  return Number.isFinite(state.since) ? state.since : 0;
}

// Groups this run searches (see the top): those not searched in full since their latest turn began nor within half a
// period, longest unsearched first, at most max.
export function pickGroups(last, sc, now, max = Infinity) {
  const due = last.map((_, g) => g).filter((g) => last[g] < turnOf(g, sc, now) && now - last[g] >= sc.periodMs / 2);
  return due.sort((a, b) => last[a] - last[b] || a - b).slice(0, Math.max(0, max));
}

// The full run's catch-up (see the top): groups not due, searched in full (since the record began: since) at least half
// a period ago, when no quick pass in the record's run log since that search searched a group in full.
export function catchUpGroups(last, runs, sc, now, since = 0) {
  const ok = (Array.isArray(runs) ? runs : []).filter((r) => Array.isArray(r) && r[1] === 'quick' && Array.isArray(r[3]) && r[3].length > 0);
  return last
    .map((_, g) => g)
    .filter((g) => {
      const t = last[g];
      if (!(t >= since) || now - t < sc.periodMs / 2 || t < turnOf(g, sc, now)) return false; // a guess, recent, or due
      return !ok.some((r) => r[0] > t && r[0] < now);
    });
}

// The groups a run takes, longest unsearched first: { last, since, picked }. A quick pass: the due ones, at most
// QUICK_MAX_GROUPS; the full run: all due ones and the catch-up ones.
export function runGroups(state, sc, now, mode = 'daily') {
  const last = slotTimes(state, sc, now);
  const since = slotSince(state, sc, now);
  if (mode === 'quick') return { last, since, picked: pickGroups(last, sc, now, QUICK_MAX_GROUPS) };
  const more = catchUpGroups(last, valid(state, sc) ? state.runs : [], sc, now, since);
  return { last, since, picked: [...pickGroups(last, sc, now), ...more].sort((a, b) => last[a] - last[b] || a - b) };
}

// Searches already asked of groups cut short, each less than half a period ago (record "part"): Map group -> Map
// searchKey -> start of the run that asked it (ms).
export function slotParts(state, sc, now) {
  const ok = state?.v === SLOTS_V && state.groups === sc.groups && state.part && typeof state.part === 'object';
  const out = new Map();
  for (const [g, runs] of Object.entries(ok ? state.part : {})) {
    const n = Number(g);
    if (!Number.isInteger(n) || n < 0 || n >= sc.groups || !Array.isArray(runs)) continue;
    const keys = new Map();
    for (const [at, ks] of runs.filter(Array.isArray)) {
      const fresh = Number.isFinite(at) && at <= now && now - at < sc.periodMs / 2;
      if (fresh && Array.isArray(ks)) for (const k of ks) if (!(keys.get(String(k)) >= at)) keys.set(String(k), at);
    }
    if (keys.size) out.set(n, keys);
  }
  return out;
}

// A part (Map searchKey -> ms) as the record keeps it: [[ms, [searchKey, ...]], ...], oldest first.
const partRuns = (keys) => {
  const by = new Map();
  for (const [k, at] of keys) by.set(at, [...(by.get(at) || []), k]);
  return [...by].sort((a, b) => a[0] - b[0]);
};

// The record after a run: the groups searched in full get the run's start time; part: the searches asked of the groups
// cut short ({ group: [[ms, [searchKey, ...]], ...] }); the run goes into the log; since: when the record began
// (slotSince).
export function slotsAfter(state, sc, last, { now, mode, picked, done, planned = 0, asked = 0, part = null, since = slotSince(state, sc, now) }) {
  const runs = state?.v === SLOTS_V && Array.isArray(state.runs) ? state.runs : [];
  const s = { v: SLOTS_V, groups: sc.groups };
  if (since) s.since = since;
  s.last = last.map((t, g) => (done.includes(g) ? now : t));
  if (part && Object.keys(part).length) s.part = part;
  s.runs = [...runs, [now, mode, picked, done, planned, asked]].slice(-RUN_LOG);
  return s;
}

// One line per run in the log, so the file stays short and readable in git.
export const slotsText = (s) =>
  `{\n "v": ${s.v},\n "groups": ${s.groups},\n${s.since ? ` "since": ${s.since},\n` : ''} "last": ${JSON.stringify(s.last)},\n${s.part ? ` "part": ${JSON.stringify(s.part)},\n` : ''} "runs": [${s.runs.map((r) => `\n  ${JSON.stringify(r)}`).join(',')}\n ]\n}\n`;

// For discover.mjs topicStarts (a topic settles until its first full look is done): { since, last } of the record as a
// run starting now sees it; null without discovery.searchGroups.
export function slotLooks(root, cfg, now) {
  const sc = slotCfg(cfg);
  if (!sc) return null;
  const state = readJson(path.join(root, SLOTS_FILE));
  return { since: slotSince(state, sc, now), last: slotTimes(state, sc, now) };
}

// The search plan of one run. root: the repository; mode: 'daily' (scripts/collect.mjs) or 'quick' (scripts/quick.mjs).
//   opts: options for searchJobs (this run's groups; without searchGroups the older day rotation, as before);
//   add(jobs): notes the run's rotating searches and returns jobs without those a run cut short asked already;
//   order([[topic, jobs], ...]): the full run's searches in the order to ask, as [topic, jobs] parts: every topic's
//   fixed searches, then the rotating groups, oldest first (topic by topic within a group); without searchGroups as
//   given (topic by topic, as before);
//   tried(job, error): the search was asked (an error of "too many requests" or a stop does not count);
//   triedAll(keys): the same for discover()'s tried set; quickJobs(topics): the quick pass's rotating searches (not
//   the fixed ones), oldest group first, noted; save(): writes data/search-slots.json and returns this run's line
//   for data/last-run.json (null without searchGroups: then nothing is written).
export function searchSlots(root, cfg, now, mode = 'daily') {
  const sc = slotCfg(cfg);
  if (!sc) {
    const opts = { rotate: cfg?.discovery?.searchRotateDays ?? 1, day: Math.floor(now / DAY) };
    return { on: false, picked: [], opts, add: (jobs) => jobs, order: (topicJobs) => topicJobs, tried() {}, triedAll() {}, quickJobs: () => [], save: () => null };
  }
  const file = path.join(root, SLOTS_FILE);
  const state = readJson(file);
  const { last, since, picked } = runGroups(state, sc, now, mode);
  const parts = slotParts(state, sc, now);
  const planned = new Map(picked.map((g) => [g, new Set()]));
  const asked = new Set();
  const plan = {
    on: true,
    picked,
    opts: { groups: sc.groups, pick: picked },
    add(jobs) {
      return jobs.filter((j) => {
        if (j.grp == null || !planned.has(j.grp)) return true;
        const k = searchKey(j);
        if (parts.get(j.grp)?.has(k)) return false; // asked by a run cut short a moment ago
        planned.get(j.grp).add(k);
        return true;
      });
    },
    order(topicJobs) {
      const part = (f) => topicJobs.map(([t, jobs]) => [t, jobs.filter(f)]);
      const rest = (j) => j.grp != null && !picked.includes(j.grp);
      return [...part((j) => j.grp == null), ...picked.flatMap((g) => part((j) => j.grp === g)), ...part(rest)].filter(([, jobs]) => jobs.length);
    },
    tried(j, err) {
      if (!err || !busy(err)) asked.add(searchKey(j));
    },
    triedAll(keys) {
      for (const k of keys || []) asked.add(k);
    },
    quickJobs(topics) {
      const sug = readJson(path.join(root, 'data/suggest.json'))?.topics || {};
      const year = searchYear(now);
      const order = new Map(picked.map((g, i) => [g, i]));
      const jobs = topics.flatMap((t) =>
        searchJobs(t, cfg, { sug: sug[t.id]?.terms || [], year, maxSug: t.find?.suggestMax ?? cfg.discovery?.suggestMax ?? 100, groups: sc.groups, pick: picked, fixed: false }),
      );
      // stable sort: a pass cut short has searched the group that waited longest
      return plan.add(jobs.map((j, i) => [j, i]).sort((a, b) => order.get(a[0].grp) - order.get(b[0].grp) || a[1] - b[1]).map((x) => x[0]));
    },
    save() {
      const keys = (g) => [...planned.get(g)];
      const done = picked.filter((g) => keys(g).every((k) => asked.has(k)));
      const n = picked.reduce((s, g) => s + planned.get(g).size, 0);
      const a = picked.reduce((s, g) => s + keys(g).filter((k) => asked.has(k)).length, 0);
      // the searches asked of the groups cut short (now, and by the runs before within half a period), and the other
      // recent ones, each with the time of the run that asked it
      const part = {};
      for (const [g, p] of parts) if (!planned.has(g)) part[g] = partRuns(p);
      for (const g of picked) {
        if (done.includes(g)) continue;
        const p = new Map(parts.get(g));
        for (const k of keys(g)) if (asked.has(k)) p.set(k, now);
        if (p.size) part[g] = partRuns(p);
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, slotsText(slotsAfter(state, sc, last, { now, mode, picked, done, planned: n, asked: a, part, since })));
      return { groups: picked, done, searches: n, asked: a };
    },
  };
  return plan;
}

// The backup rule of scripts/collect.mjs. Every scheduled run starts with scripts/collect.mjs, with BACKUP_HOURS set by
// .github/workflows/daily.yml, and collects (it is the full run) only when no daily data was saved in the last
// BACKUP_HOURS hours. The quick passes: 12 for 04:17, the backup of the 22:17 full run, and 24 for the others, so they
// take over when GitHub skipped or held back the full run (GitHub has started scheduled runs 3 to 6 hours late and
// skipped some). The 22:17 run: 2. BACKUP_AT (the 22:17 and 04:17 runs: their time): the hours count back from the
// latest BACKUP_AT UTC, not from the run's start, which GitHub may hold back for hours. So the 22:17 run does not crawl
// again after a pass that took over (or a run that collected by hand or on a code push) after 20:17, also when both
// were held back (an earlier one it replaces, within RERUN_HOURS, which brings the snapshots back to about 22:17), and
// the 04:17 run not after a full run since 16:17 the evening before. The 22:17 run (FULL_RUN "true") also collects
// while a topic waits for its first daily run (waiting: how many; collect.mjs firstRun), as it did before this rule: a
// topic switched to daily from the page starts with the next daily run, about 03:47 India time, as its answer says. A
// code push (its own rule in collect.mjs) and a run by hand set "none": no such rule. BACKUP_RUN=true (the 04:17 run of
// an older version of the workflow): 12. Returns { hours, ago } (ago: hours since the latest snapshot) when this run
// does not collect, else null.
export function backupSkip(env, snaps, now, waiting = 0) {
  let hours = Number(env?.BACKUP_HOURS) || (env?.BACKUP_RUN === 'true' ? 12 : 0);
  if (!(hours > 0) || !snaps?.length) return null;
  if (waiting > 0 && env?.FULL_RUN === 'true') return null;
  // hours since the latest BACKUP_AT (UTC), from -1 (a clock a little fast) to 23
  const at = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(env?.BACKUP_AT || '');
  if (at) hours += ((((now - (Number(at[1]) * 60 + Number(at[2])) * 60e3 + 3600e3) % DAY) + DAY) % DAY - 3600e3) / 3600e3;
  const ago = (now - snaps.at(-1)) / 3600e3;
  return ago < hours ? { hours, ago } : null;
}

// A collect within RERUN_HOURS of the latest snapshot replaces it instead of adding one (scripts/collect.mjs), so two
// snapshots are never closer than that: a re-run (a code push, a run by hand, the 22:17 run after a pass that took
// over in the afternoon).
export const RERUN_HOURS = 12;
export const isRerun = (snaps, now) => snaps.length > 0 && now - snaps.at(-1) <= RERUN_HOURS * 3600e3;
