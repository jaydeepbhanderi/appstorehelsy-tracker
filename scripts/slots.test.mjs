// Rotating searches spread over the day's runs (scripts/slots.mjs, discover.mjs searchJobs/listJobs/discover) and the
// schedule in .github/workflows/daily.yml. No network: a stub Google Play client. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { QUICK_GATE, SETTLE_MS, byCountry, discover, isFixedSearch, isoDate, listEndOf, listJobs, looking, makeGate, markSeen, searchJobs, searchKey, searchYear, settleMs, slotOf, topicStarts } from './discover.mjs';
import { QUICK_PASSES } from './requests.mjs';
import { QUICK_MAX_GROUPS, RERUN_HOURS, SLOTS_FILE, TURN0, backupSkip, catchUpGroups, isRerun, pickGroups, runGroups, searchSlots, slotCfg, slotLooks, slotParts, slotSince, slotTimes, slotsAfter, slotsText, turnOf } from './slots.mjs';
import { loadTopics } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
// fixed copies of the first 3 topics (scripts/fixtures/topics/): the live topics/ change from the page
const TOPICS = loadTopics(path.join(ROOT, 'scripts/fixtures'));
const byId = Object.fromEntries(TOPICS.map((t) => [t.id, t]));
const H = 3600e3;
const DAY = 24 * H;
const MIN = 60e3;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const GCFG = { ...cfg, discovery: { ...cfg.discovery, searchRotateDays: 1, searchGroups: 8 } };
const SC = slotCfg(GCFG);
const sug = (n, w = 'gallery') => Array.from({ length: n }, (_, i) => [`${w} sug${i}`, i % 3 ? 'us' : 'in', 'en']);

// ---- A schedule of runs, chosen like the real runs (slotTimes, pickGroups, slotsAfter as in searchSlots)
// The day's 8 runs (.github/workflows/daily.yml): the full run at 22:17, quick passes at 01:17 ... 19:17.
// delay(t, mode) and drop(t, mode) change a run; runs wait for the one before (the workflow's queue: full run 35 min,
// quick 15).
const HOURS = [1, 4, 7, 10, 13, 16, 19, 22];
function schedule(days, { t0 = T0, delay = () => 0, drop = () => false } = {}) {
  const runs = [];
  let free = 0;
  for (let d = 0; d < days; d++) {
    for (const h of HOURS) {
      const nominal = t0 + d * DAY + h * H + 17 * MIN;
      const mode = h === 22 ? 'daily' : 'quick';
      if (drop(nominal, mode)) continue;
      const at = Math.max(nominal + delay(nominal, mode), free);
      free = at + (mode === 'daily' ? 35 : 15) * MIN;
      runs.push({ at, mode, nominal });
    }
  }
  return runs;
}
// Plays runs (runGroups and slotsAfter, as searchSlots does; catchUp false: without the full run's catch-up); r.cut =
// groups the run did not finish (time cap, "too many requests"), r.fail: it finished none; jobsAt(time, groups) = the
// rotating searches of the run (searchJobs). Returns
// { runs (with picked, done), gTimes: full searches of each group, keyTimes: Map searchKey -> times searched, state }.
function play(runs, { sc = SC, state = null, jobsAt = null, catchUp = true } = {}) {
  const gTimes = Array.from({ length: sc.groups }, () => []);
  const keyTimes = new Map();
  const out = [];
  for (const r of runs) {
    const { last, since, picked: all } = runGroups(state, sc, r.at, r.mode);
    const picked = catchUp ? all : all.filter((g) => last[g] < turnOf(g, sc, r.at)); // catchUp false: pickGroups alone
    const done = r.fail ? [] : picked.filter((g) => !(r.cut || []).includes(g));
    for (const g of done) gTimes[g].push(r.at);
    if (jobsAt) for (const j of jobsAt(r.at, picked)) if (done.includes(j.grp)) keyTimes.set(searchKey(j), [...(keyTimes.get(searchKey(j)) || []), r.at]);
    state = slotsAfter(state, sc, last, { now: r.at, mode: r.mode, picked, done, since });
    out.push({ ...r, picked, done });
  }
  return { runs: out, gTimes, keyTimes, state };
}
const gaps = (ts) => ts.slice(1).map((t, i) => t - ts[i]);
const maxGap = (lists) => Math.max(...lists.flatMap(gaps));
const minGap = (lists) => Math.min(...lists.flatMap(gaps));
function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

test('settings: searchGroups spreads the rotating searches over the runs; without it the older day rotation', () => {
  assert.equal(slotCfg({}), null);
  assert.equal(slotCfg({ discovery: { searchRotateDays: 3 } }), null); // the older settings: as before
  assert.equal(slotCfg({ discovery: { searchRotateDays: 1, searchGroups: 1 } }), null);
  assert.deepEqual(slotCfg({ discovery: { searchRotateDays: 1, searchGroups: 8 } }), { groups: 8, periodMs: DAY, slotMs: 3 * H });
  assert.deepEqual(slotCfg({ discovery: { searchGroups: 8 } }), { groups: 8, periodMs: DAY, slotMs: 3 * H });
  assert.deepEqual(slotCfg({ discovery: { searchRotateDays: 3, searchGroups: 24 } }), { groups: 24, periodMs: 3 * DAY, slotMs: 3 * H });
  // config.json: every rotating search every day, in 8 groups (one per run); a new topic settles a day and 6 hours
  assert.deepEqual(slotCfg(cfg), { groups: 8, periodMs: DAY, slotMs: 3 * H });
  assert.equal(settleMs(cfg), SETTLE_MS);
  assert.equal(SETTLE_MS, 30 * H);
});

test('group choice: fixed turns; a fresh record gives every run its own group from the first day', () => {
  // group g's turn begins at 01:00 UTC + 3 g hours, a quarter hour before its run
  assert.equal(TURN0, H);
  assert.deepEqual(Array.from({ length: 8 }, (_, g) => (turnOf(g, SC, T0 + DAY + 23 * H) - T0 - DAY) / H), [1, 4, 7, 10, 13, 16, 19, 22]);
  assert.equal(turnOf(0, SC, T0 + DAY + H), T0 + DAY + H); // a turn begins at its start
  assert.equal(turnOf(0, SC, T0 + DAY + H - 1), T0 + H);
  // a fresh record at midnight: every group as searched when its latest turn began, group 7 (22:00) a day before
  const last = slotTimes(null, SC, T0);
  assert.deepEqual(last.map((t) => (T0 - t) / H), [23, 20, 17, 14, 11, 8, 5, 26]);
  assert.deepEqual(pickGroups(last, SC, T0), [7]);
  // a record of another version, size or a broken one starts the same way
  assert.deepEqual(slotTimes({ v: 1, groups: 6, last: [1, 2, 3, 4, 5, 6] }, SC, T0), last);
  assert.deepEqual(slotTimes({ v: 9, groups: 8, last: Array(8).fill(T0) }, SC, T0), last);
  assert.deepEqual(slotTimes('junk', SC, T0), last);
  const { runs, gTimes } = play(schedule(1));
  assert.deepEqual(runs.map((r) => r.picked), [[0], [1], [2], [3], [4], [5], [6], [7]]);
  assert.ok(gTimes.every((t) => t.length === 1));
});

test('group choice: a normal day of 8 runs searches each group once, 24 hours apart', () => {
  const { runs, gTimes, state } = play(schedule(5));
  assert.ok(runs.every((r) => r.picked.length === 1 && r.done.length === 1));
  assert.ok(gTimes.every((t) => t.length === 5));
  assert.equal(maxGap(gTimes), DAY);
  assert.equal(minGap(gTimes), DAY);
  // the full run takes its group like a quick pass
  assert.ok(runs.filter((r) => r.mode === 'daily').every((r) => r.picked.length === 1));
  // the record: one time per group, the last 24 runs
  assert.equal(state.last.length, 8);
  assert.equal(state.runs.length, 24);
  assert.deepEqual(state.runs.at(-1).slice(1, 4), ['daily', runs.at(-1).picked, runs.at(-1).picked]);
});

test('group choice: late runs (GitHub starts them up to 3 hours late) still search every group about daily', () => {
  for (const seed of [1, 7, 42]) {
    const r = rng(seed);
    const { gTimes } = play(schedule(14, { delay: () => r() * 3 * H }));
    // at most its day and the 3 hours (and a few minutes) its run was late (the worst of 500 fortnights: 27.3 h)
    assert.ok(maxGap(gTimes) <= 27.5 * H, `seed ${seed}: ${maxGap(gTimes) / H} h`);
    assert.ok(minGap(gTimes) >= 20.5 * H, `seed ${seed}: ${minGap(gTimes) / H} h`);
    assert.ok(gTimes.every((t) => t.length >= 13), `seed ${seed}: ${gTimes.map((t) => t.length)}`); // 14 days, 14 runs late
  }
  // one run 2 hours late takes its own group (the next turn has not begun at 12:17), the next run its own
  const late = play(schedule(3, { delay: (t) => (t === T0 + DAY + 10 * H + 17 * MIN ? 2 * H : 0) }));
  const i = late.runs.findIndex((x) => x.at === T0 + DAY + 12 * H + 17 * MIN);
  assert.deepEqual([late.runs[i].picked, late.runs[i + 1].picked], [[3], [4]]);
  assert.equal(maxGap(late.gTimes), 26 * H);
  // one 3 hours late starts after the next turn began: it takes both groups, the run queued after it none
  const later = play(schedule(3, { delay: (t) => (t === T0 + DAY + 10 * H + 17 * MIN ? 3 * H : 0) }));
  const j = later.runs.findIndex((x) => x.at === T0 + DAY + 13 * H + 17 * MIN);
  assert.deepEqual([later.runs[j].picked, later.runs[j + 1].picked], [[3, 4], []]);
  assert.equal(later.runs[j + 1].at, later.runs[j].at + 15 * MIN);
  // the next day both are back at their own runs
  assert.deepEqual(later.runs.filter((x) => x.at > T0 + 2 * DAY).map((x) => x.picked), [[0], [1], [2], [3], [4], [5], [6], [7]]);
});

test('group choice: dropped runs; the next run takes the groups that waited (a quick pass at most 2, the full run all)', () => {
  // one dropped run: its group goes with the next run's, 27 hours after its last search
  const one = play(schedule(4, { drop: (t) => t === T0 + DAY + 13 * H + 17 * MIN }));
  const next = one.runs.find((x) => x.at === T0 + DAY + 16 * H + 17 * MIN);
  assert.equal(next.picked.length, 2);
  assert.equal(maxGap(one.gTimes), 27 * H);
  // three dropped in a row (9 hours): 4 groups wait; a quick pass takes 2, the rest go with the next runs
  const three = play(schedule(4, { drop: (t) => t > T0 + DAY + 3 * H && t < T0 + DAY + 12 * H }));
  const after = three.runs.filter((x) => x.at > T0 + DAY + 12 * H).slice(0, 4);
  assert.deepEqual(after.map((x) => x.picked.length), [2, 2, 2, 1]);
  assert.ok(maxGap(three.gTimes) <= 24 * H + 9 * H + 6 * H);
  // the full run takes every group that is due, and group 2: searched 15 hours before by the last pass that ran, and no
  // pass since searched a group (catch-up: the passes of its next turn may be dropped too)
  const full = play(schedule(3, { drop: (t, m) => m === 'quick' && t > T0 + DAY + 9 * H && t < T0 + DAY + 22 * H }));
  assert.deepEqual(full.runs.find((x) => x.at === T0 + DAY + 22 * H + 17 * MIN).picked, [3, 4, 5, 6, 7, 2]); // longest unsearched first
  // the next day every group is back at its own run
  assert.deepEqual(three.runs.filter((x) => x.at > T0 + 2 * DAY).slice(0, 8).map((x) => x.picked), [[0], [1], [2], [3], [4], [5], [6], [7]]);
  // one run in five dropped at random, two weeks: a group waits at most its day and 6 hours for each run of the
  // longest row of dropped runs (3 hours away, 3 more until the backlog is gone; the worst of 2000 fortnights)
  for (const seed of [3, 5, 8, 1975]) {
    const r = rng(seed);
    const { runs, gTimes } = play(schedule(14, { drop: () => r() < 0.2 }));
    const row = Math.max(...gaps(runs.map((x) => x.nominal))) / (3 * H) - 1;
    assert.ok(row >= 1, `seed ${seed}`);
    assert.ok(minGap(gTimes) >= 12 * H); // never again within half a day
    assert.ok(maxGap(gTimes) <= 24 * H + row * 6 * H, `seed ${seed}: ${maxGap(gTimes) / H} h, ${row} in a row`);
  }
});

test('group choice: two runs close together never search the same group', () => {
  const runs = schedule(3);
  // a run 10 minutes after the 13:17 pass of day 2 has no group (13:17 searched its own, the next turn begins at
  // 16:00); the 16:17 pass takes its own
  const k = runs.findIndex((x) => x.at === T0 + DAY + 13 * H + 17 * MIN);
  runs.splice(k + 1, 0, { at: runs[k].at + 10 * MIN, mode: 'quick' });
  const { runs: out, gTimes } = play(runs);
  assert.deepEqual(out.slice(k, k + 3).map((x) => x.picked), [[4], [], [5]]);
  assert.equal(minGap(gTimes), DAY);
  // a burst of runs by hand, full runs too, 10 minutes apart: nothing more
  const burst = schedule(2);
  const b = burst.findIndex((x) => x.at === T0 + DAY + 4 * H + 17 * MIN);
  for (let i = 1; i <= 6; i++) burst.splice(b + i, 0, { at: burst[b].at + i * 10 * MIN, mode: i % 2 ? 'quick' : 'daily' });
  const p = play(burst);
  assert.deepEqual(p.runs.slice(b, b + 7).map((x) => x.picked.length), [1, 0, 0, 0, 0, 0, 0]);
  // a group searched late, just before its next turn, is not searched again when that turn begins: it waits until
  // half a day after that search (the next run then)
  const last = Array.from({ length: 8 }, (_, g) => turnOf(g, SC, T0 + DAY + 9 * H) + MIN); // done for their turns
  last[3] = T0 + DAY + 9 * H + 59 * MIN; // group 3 (turn 10:00) searched at 09:59 for the turn of the day before
  assert.deepEqual(pickGroups(last, SC, T0 + DAY + 10 * H + 17 * MIN), []);
  assert.ok(!pickGroups(last, SC, T0 + DAY + 21 * H + 58 * MIN).includes(3));
  assert.ok(pickGroups(last, SC, T0 + DAY + 22 * H + 17 * MIN).includes(3));
});

test('group choice: a group cut short (time cap, "too many requests") goes first next run, which asks only the rest', () => {
  const runs = schedule(3);
  const k = runs.findIndex((x) => x.at === T0 + DAY + 7 * H + 17 * MIN);
  const cutRun = play(runs.slice(0, k + 1)).runs[k];
  runs[k] = { ...runs[k], cut: cutRun.picked };
  const { runs: out, gTimes } = play(runs);
  assert.deepEqual(out[k].done, []);
  assert.deepEqual(out[k + 1].picked, [cutRun.picked[0], (cutRun.picked[0] + 1) % 8]);
  assert.ok(maxGap(gTimes) <= 27 * H);
  // the pass's own searches: the groups' searches, oldest group first; not done while one of them was not asked
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-slots-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data/suggest.json'), JSON.stringify({ v: 1, topics: { gallery: { terms: sug(40) } } }));
  const old = { v: 1, groups: 8, last: [T0 - 30 * H, T0 - 27 * H, ...Array.from({ length: 6 }, (_, i) => T0 - (20 - 3 * i) * H)], runs: [] };
  fs.writeFileSync(path.join(dir, SLOTS_FILE), JSON.stringify(old));
  const plan = searchSlots(dir, GCFG, T0, 'quick');
  assert.deepEqual(plan.picked, [0, 1]);
  const jobs = plan.quickJobs([byId.gallery]);
  assert.ok(jobs.length > 10 && jobs.every((j) => [0, 1].includes(j.grp) && !isFixedSearch(j)));
  assert.equal(jobs.findIndex((j) => j.grp === 1), jobs.filter((j) => j.grp === 0).length); // group 0 first
  for (const j of jobs.slice(0, -1)) plan.tried(j);
  plan.tried(jobs.at(-1), Object.assign(new Error('Too Many Requests'), { status: 429 })); // does not count
  assert.deepEqual(plan.save(), { groups: [0, 1], done: [0], searches: jobs.length, asked: jobs.length - 1 });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, SLOTS_FILE), 'utf8'));
  assert.deepEqual(saved.last.slice(0, 2), [T0, old.last[1]]);
  assert.deepEqual(saved.runs, [[T0, 'quick', [0, 1], [0], jobs.length, jobs.length - 1]]);
  // group 1's searches that were asked are kept (part); the next pass takes group 1 first and asks only the rest
  const g1 = jobs.filter((j) => j.grp === 1);
  assert.deepEqual(saved.part, { 1: [[T0, g1.slice(0, -1).map(searchKey)]] });
  const next = searchSlots(dir, GCFG, T0 + 3 * H, 'quick');
  assert.equal(next.picked[0], 1);
  const nj = next.quickJobs([byId.gallery]);
  assert.deepEqual(nj.filter((j) => j.grp === 1).map(searchKey), [searchKey(g1.at(-1))]);
  for (const j of nj) next.tried(j);
  assert.ok(next.save().done.includes(1));
  const after = JSON.parse(fs.readFileSync(path.join(dir, SLOTS_FILE), 'utf8'));
  assert.equal(after.last[1], T0 + 3 * H);
  assert.equal(after.part, undefined);
  // a broken part, or one of another number of groups, is left out
  assert.equal(slotParts({ ...saved, part: { 99: [[T0, ['x|us|en']]], 2: [['x', ['x|us|en']]], 3: [[T0]], 4: { at: T0, keys: ['x|us|en'] }, 5: [7] } }, SC, T0 + H).size, 0);
  assert.equal(slotParts({ ...saved, groups: 6 }, SC, T0 + H).size, 0);
  assert.equal(slotParts(saved, SC, T0 + H).get(1).size, g1.length - 1);
  // asked more than half a day before, they are asked again
  fs.writeFileSync(path.join(dir, SLOTS_FILE), JSON.stringify(saved));
  const again = searchSlots(dir, GCFG, T0 + 13 * H, 'quick');
  assert.equal(again.picked[0], 1);
  assert.equal(again.quickJobs([byId.gallery]).filter((j) => j.grp === 1).length, g1.length);
});

test('group choice: a group cut short pass after pass keeps each pass\'s searches half a day from that pass', () => {
  // Google cuts every pass after a few rotating searches: a big group needs more than half a day of passes. A search
  // asked 4 hours ago is not asked again because the first cut was 13 hours ago; the searches of that first pass are.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-slots-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data/suggest.json'), JSON.stringify({ v: 1, topics: { gallery: { terms: sug(40) } } }));
  const old = { v: 1, groups: 8, last: [T0 - 30 * H, T0 - 27 * H, ...Array.from({ length: 6 }, (_, i) => T0 - (20 - 3 * i) * H)], runs: [] };
  fs.writeFileSync(path.join(dir, SLOTS_FILE), JSON.stringify(old));
  const busy = Object.assign(new Error('Too Many Requests'), { status: 429 });
  // one pass: group 0 first; asks n of its searches, then "too many requests"
  const pass = (at, n) => {
    const plan = searchSlots(dir, GCFG, at, 'quick');
    assert.equal(plan.picked[0], 0);
    const g0 = plan.quickJobs([byId.gallery]).filter((j) => j.grp === 0);
    g0.slice(0, n).forEach((j) => plan.tried(j));
    g0.slice(n).forEach((j) => plan.tried(j, busy));
    return { keys: g0.map(searchKey), res: plan.save() };
  };
  const a = pass(T0, 2);
  const all = a.keys;
  assert.ok(all.length > 5);
  const b = pass(T0 + 9 * H, 2);
  assert.deepEqual(b.keys, all.slice(2)); // the first pass's searches are not asked again
  const rec = JSON.parse(fs.readFileSync(path.join(dir, SLOTS_FILE), 'utf8'));
  assert.deepEqual(rec.part[0], [[T0, all.slice(0, 2)], [T0 + 9 * H, all.slice(2, 4)]]);
  // 13 hours after the first pass: its searches are asked again, not those of the pass 4 hours ago
  const c = pass(T0 + 13 * H, Infinity);
  assert.deepEqual(c.keys, [...all.slice(0, 2), ...all.slice(4)]);
  assert.ok(c.res.done.includes(0));
  const fin = JSON.parse(fs.readFileSync(path.join(dir, SLOTS_FILE), 'utf8'));
  assert.equal(fin.last[0], T0 + 13 * H);
  assert.equal(fin.part?.[0], undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('group choice: a topic switched on mid-day has every rotating search searched within a day', () => {
  const g = byId.gallery;
  const cal = byId.calendar;
  const added = T0 + DAY + 14 * H; // its first daily run (the push of the topic request) is at 14:05
  const jobsAt = (t, pick) => [g, ...(t >= added ? [cal] : [])].flatMap((tp) => searchJobs(tp, GCFG, { sug: sug(30, tp.id), year: 2027, groups: 8, pick, fixed: false }));
  const runs = schedule(4);
  runs.splice(runs.findIndex((x) => x.at > added), 0, { at: added + 5 * MIN, mode: 'daily' });
  runs.sort((a, b) => a.at - b.at);
  const { keyTimes, gTimes } = play(runs, { jobsAt });
  const calKeys = searchJobs(cal, GCFG, { sug: sug(30, 'calendar'), year: 2027, groups: 8, fixed: false }).map(searchKey);
  assert.ok(calKeys.length > 100);
  for (const k of calKeys) {
    const first = keyTimes.get(k)?.find((t) => t >= added);
    assert.ok(first != null && first - added <= DAY, `${k} first searched ${first == null ? 'never' : `${(first - added) / H} h`} after the topic came`);
  }
  // the other groups keep their turns (the topic's searches just join the groups)
  assert.ok(maxGap(gTimes) <= 24 * H);
  // its first full look takes about a day: it settles for 30 hours
  assert.ok(settleMs(GCFG) >= DAY + 6 * H);
});

test('group choice: changed suggestions keep the other searches in their groups; new ones are searched within a day', () => {
  const g = byId.gallery;
  const A = sug(60);
  const B = [...A.slice(10), ...sug(80).slice(60)]; // a weekly refresh: 10 dropped, 20 new
  const grpOf = (list) => new Map(searchJobs(g, GCFG, { sug: list, year: 2027, groups: 8, fixed: false }).map((j) => [searchKey(j), j.grp]));
  const a = grpOf(A);
  const b = grpOf(B);
  let both = 0;
  for (const [k, grp] of b) if (a.has(k)) assert.equal(a.get(k), grp, k), both++;
  assert.ok(both > 50);
  // the list changes at the full run of day 2; every search of the new list is searched within a day of it
  const change = T0 + DAY + 22 * H;
  const jobsAt = (t, pick) => searchJobs(g, GCFG, { sug: t >= change ? B : A, year: 2027, groups: 8, pick, fixed: false });
  const { keyTimes } = play(schedule(4), { jobsAt });
  for (const k of b.keys()) {
    const first = keyTimes.get(k)?.find((t) => t >= change);
    assert.ok(first != null && first - change <= DAY, k);
  }
  // the groups stay about the same size (a hash of term, country, language)
  const sizes = Array(8).fill(0);
  for (const t of TOPICS) for (const j of searchJobs(t, GCFG, { sug: sug(100, t.id), year: 2027, groups: 8, fixed: false })) sizes[j.grp]++;
  const mean = sizes.reduce((s, x) => s + x, 0) / 8;
  assert.ok(sizes.every((x) => x > mean * 0.7 && x < mean * 1.3), sizes.join(' '));
});

test('searchJobs: the older settings as before; searchGroups keeps the fixed searches and splits the rest', () => {
  const t = byId.gallery;
  const s = sug(40);
  const key = (j) => `${searchKey(j)}|${j.core}|${j.rank}|${j.kind}`;
  const all = searchJobs(t, cfg, { sug: s, rotate: 1, year: 2027 });
  // old settings: rotate 1 = everything, rotate 3 = the fixed ones and a third of the rest (scripts/discover.test.mjs)
  assert.deepEqual(searchJobs(t, { ...cfg, discovery: { searchRotateDays: 3 } }, { sug: s, rotate: 1, year: 2027 }).map(key), all.map(key));
  const fixed = all.filter(isFixedSearch);
  assert.ok(fixed.some((j) => j.rank) && fixed.some((j) => j.core) && fixed.some((j) => j.kind === 'local'));
  // groups: the same fixed searches (rank and core searches unchanged, in the same order), and each other search in
  // exactly one group
  const groups = Array.from({ length: 8 }, (_, g) => searchJobs(t, cfg, { sug: s, year: 2027, groups: 8, pick: [g] }));
  for (const jobs of groups) assert.deepEqual(jobs.filter(isFixedSearch).map(key), fixed.map(key));
  const rot = groups.map((jobs, g) => jobs.filter((j) => !isFixedSearch(j)).map((j) => (assert.equal(j.grp, g), key(j))));
  assert.equal(new Set(rot.flat()).size, rot.flat().length);
  assert.deepEqual(new Set(rot.flat()), new Set(all.filter((j) => !isFixedSearch(j)).map(key)));
  assert.ok(rot.every((r) => r.length > 0));
  // no pick: every group; fixed: false (a quick pass) leaves the fixed ones out; pick []: only the fixed ones
  assert.equal(searchJobs(t, cfg, { sug: s, year: 2027, groups: 8 }).length, all.length);
  assert.ok(searchJobs(t, cfg, { sug: s, year: 2027, groups: 8, fixed: false }).every((j) => !isFixedSearch(j) && j.grp === (j.kind === 'wide' ? cfg.countries.wide.indexOf(j.cc) % 8 : slotOf(j, 8))));
  assert.deepEqual(searchJobs(t, cfg, { sug: s, year: 2027, groups: 8, pick: [] }).map(key), fixed.map(key));
  // the plan of a run with the older settings gives exactly the older call (rotate, day); nothing is saved
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-slots-'));
  const old = { ...cfg, discovery: { ...cfg.discovery, searchRotateDays: 3, searchGroups: undefined } };
  const p = searchSlots(dir, old, T0, 'daily');
  assert.deepEqual(p.opts, { rotate: 3, day: Math.floor(T0 / DAY) });
  assert.deepEqual(searchJobs(t, old, { sug: s, year: 2027, ...p.opts }).map(key), searchJobs(t, old, { sug: s, year: 2027, rotate: 3, day: Math.floor(T0 / DAY) }).map(key));
  assert.deepEqual(searchSlots(dir, old, T0, 'quick').quickJobs(TOPICS), []);
  assert.equal(p.save(), null);
  assert.ok(!fs.existsSync(path.join(dir, SLOTS_FILE)));
  // the full run's plan (fresh record at midnight): the fixed searches and group 7 (its turn began at 22:00)
  const d = searchSlots(dir, GCFG, T0, 'daily');
  assert.deepEqual(d.opts, { groups: 8, pick: [7] });
  const jobs = d.add(searchJobs(t, GCFG, { sug: s, year: searchYear(T0), ...d.opts }));
  for (const j of jobs) d.tried(j);
  assert.deepEqual(d.save().done, [7]);
});

test('listJobs: the rotating searches come last, keep their group, and a quick search is asked once', () => {
  const quick = listJobs(TOPICS, cfg);
  const extra = searchJobs(byId.gallery, cfg, { sug: sug(20), year: 2027, groups: 8, pick: [0, 1, 2, 3, 4, 5, 6, 7], fixed: false });
  const dup = { term: 'photo viewer', cc: 'us', lang: 'en', grp: 5 }; // also a quick term of gallery (us)
  assert.ok(quick.some((j) => j.kind === 'search' && j.term === 'photo viewer' && j.cc === 'us'));
  const jobs = listJobs(TOPICS, cfg, { extra: [...extra, dup] });
  assert.deepEqual(jobs.slice(0, quick.length), quick);
  const rest = jobs.slice(quick.length);
  assert.ok(rest.every((j) => j.kind === 'search' && Number.isInteger(j.grp)));
  assert.equal(rest.length, extra.filter((j) => !quick.some((q) => q.kind === 'search' && searchKey(q) === searchKey(j))).length);
  assert.ok(!rest.some((j) => j.term === 'photo viewer' && j.cc === 'us'));
});

test('discover: the rotating searches after the other lists, judged like quick searches; tried searches reported', async () => {
  const c = { ...cfg, countries: { ...cfg.countries, newChart: ['in'], movers: ['in'], quickSearch: ['us'] } };
  const row = (appId, title, genre = 'Photography') => ({ appId, title, genre, installs: '1,000+', dev: 'Dev', lang: 'en' });
  const page = (title) => ({ title, genre: 'Photography', genreId: 'PHOTOGRAPHY', summary: 'Browse, view and organize all your photos and videos in albums', description: 'A fast gallery to view albums, folders and memories by date.', released: new Date(Date.now() - 5 * DAY).toDateString().slice(4), maxInstalls: 900, installs: '500+', developer: 'D', developerId: 'D', updated: Date.now(), score: 4, ratings: 3, icon: null });
  const extra = [
    { term: 'gallery sug1', cc: 'us', lang: 'en', grp: 2 },
    { term: 'gallery', cc: 'us', lang: 'en', grp: 2 }, // a quick search too: asked once
    { term: 'gallery sug2', cc: 'in', lang: 'en', grp: 2 },
  ];
  const asked = [];
  const client = (fail = () => false) => ({
    chart: async (coll, cat, cc) => (asked.push(`${coll}|${cat}|${cc}`), []),
    search: async (term, cc) => {
      asked.push(`search|${term}|${cc}`);
      if (fail(term)) throw Object.assign(new Error('Too Many Requests'), { status: 429 });
      return term === 'gallery sug2' ? [row('g.rot', 'Rot Gallery - Photo Album')] : [];
    },
    app: async (id) => (asked.push(`app|${id}`), page('Rot Gallery - Photo Album')),
    similar: async () => [],
    developer: async () => [],
    devName: (s) => s,
  });
  const apps = {};
  const r = await discover({ cfg: c, topics: TOPICS, apps, seen: { v: 1, apps: {} }, extra, client: client(), gate: makeGate({ gapMs: 0 }), now: Date.now() });
  const searches = asked.filter((x) => x.startsWith('search|'));
  assert.deepEqual(searches.slice(-2), ['search|gallery sug1|us', 'search|gallery sug2|in']);
  assert.equal(searches.filter((x) => x === 'search|gallery|us').length, 1);
  assert.ok(asked.lastIndexOf('search|gallery sug1|us') > asked.findLastIndex((x) => x.startsWith('topselling_new_free') || x.startsWith('movers_shakers')));
  assert.deepEqual(apps['g.rot'].topics.gallery.via, ['search', 'in', 'gallery sug2', 1]);
  assert.deepEqual(r.disc.lists.rot, { req: 2, ok: 2, fail: 0, rows: 1 });
  for (const j of extra) assert.ok(r.tried.has(searchKey(j)), searchKey(j));
  // "too many requests" on a rotating search stops the gate: that search and the ones after it were not asked
  asked.length = 0;
  const r2 = await discover({ cfg: c, topics: TOPICS, apps: {}, seen: { v: 1, apps: {} }, extra, client: client((t) => t === 'gallery sug1'), gate: makeGate({ gapMs: 0 }), now: Date.now() });
  assert.equal(r2.disc.stop, 'HTTP 429');
  assert.ok(r2.tried.has('gallery|us|en') && !r2.tried.has('gallery sug1|us|en') && !r2.tried.has('gallery sug2|in|en'));
});

test('quick gate: two requests at a time, 0.7 s after each, one 1-minute pause, then it stops; quick.mjs uses it', async () => {
  assert.deepEqual({ ...QUICK_GATE }, { n: 2, gapMs: 700, pauses: 1, pauseMs: 60000, many: 240 });
  assert.equal(cfg.discovery.quickMaxMinutes, 24);
  // the names as searches: every further country has its pace, the first one 1; a bit of "tc" for each country
  const { titles, titlePace } = cfg.countries;
  assert.deepEqual([Object.keys(titlePace).sort(), titlePace[titles[0]]], [[...titles].sort(), 1]);
  assert.ok(titles.length <= 30 && Object.values(titlePace).every((n) => n >= 1));
  const src = fs.readFileSync(path.join(ROOT, 'scripts/quick.mjs'), 'utf8');
  assert.match(src, /gate: batchGate\(QUICK_GATE\)/);
  assert.match(src, /extra: \[\.\.\.all, \.\.\.slots\.quickJobs\(started\), \.\.\.titles\]/);
  assert.match(src, /searchSlots\(ROOT, cfg, now, 'quick'\)/);
  // the same gate with a short pause and gap: the first 429 waits, the second stops
  const g = makeGate({ ...QUICK_GATE, gapMs: 1, pauseMs: 30 });
  const busy = () => Promise.reject(Object.assign(new Error('Too Many Requests'), { status: 429 }));
  let n = 0;
  const t0 = Date.now();
  assert.equal(await g.ask(async () => (++n === 1 ? busy() : 'ok')), 'ok');
  assert.ok(Date.now() - t0 >= 25 && g.paused === 1 && g.lim === 1);
  await assert.rejects(g.ask(busy));
  assert.equal(g.stop, 'HTTP 429');
});

test('catch-up: when the quick passes cannot search their groups, the full run takes those that would wait two days', () => {
  // from day 1 on Google stops every quick pass before its rotating searches; the full run of day 1 starts 170 minutes
  // late (01:07), after group 0's turn began, so it searches group 0 just after that turn
  const lateFull = T0 + DAY + 22 * H + 17 * MIN;
  const runs = () => schedule(5, { delay: (t) => (t === lateFull ? 170 * MIN : 0) }).map((r) => ({ ...r, fail: r.mode === 'quick' && r.at > T0 + DAY }));
  const { runs: out, gTimes } = play(runs());
  const late = out.find((x) => x.nominal === lateFull);
  assert.ok(late.at > T0 + 2 * DAY + H && late.picked.includes(0));
  // the next full run, 21 hours later, takes group 0 too: no quick pass searched a group since
  assert.deepEqual(out.find((x) => x.nominal === lateFull + DAY).picked, [0, 1, 2, 3, 4, 5, 6, 7]);
  // from the late run on, every group is searched by every full run: at most a day apart, never within half a day
  const after = gTimes.map((ts) => ts.filter((x) => x >= late.at));
  assert.ok(maxGap(after) <= DAY, `${maxGap(after) / H} h`);
  assert.ok(minGap(gTimes) >= 12 * H);
  // without the catch-up (pickGroups alone) group 0 would wait for the full run after next: 45 hours
  const old = play(runs(), { catchUp: false });
  assert.ok(maxGap(old.gTimes.map((ts) => ts.filter((x) => x >= late.at))) > 45 * H);
  // one failed pass, caught up by the next one: the full run takes only its own group
  const one = schedule(3).map((r) => ({ ...r, fail: r.at === T0 + DAY + 13 * H + 17 * MIN }));
  const p1 = play(one);
  assert.deepEqual(p1.runs.find((x) => x.at === T0 + DAY + 16 * H + 17 * MIN).picked, [4, 5]);
  assert.deepEqual(p1.runs.find((x) => x.at === T0 + DAY + 22 * H + 17 * MIN).picked, [7]);
  // a new record's times are guesses (before since): the full run takes its own group only
  assert.deepEqual(runGroups(null, SC, T0 + 22 * H + 17 * MIN, 'daily').picked, [7]);
  const g0 = slotTimes(null, SC, T0 + 22 * H + 17 * MIN);
  assert.deepEqual(catchUpGroups(g0, [], SC, T0 + 22 * H + 17 * MIN, T0 + 22 * H + 17 * MIN), []);
  // a quick pass never takes catch-up groups
  assert.deepEqual(runGroups(old.state, SC, old.state.runs.at(-1)[0] + 3 * H, 'quick').picked.length <= QUICK_MAX_GROUPS, true);
});

test('settle: a topic settles until every group was searched in full after it began and after the group record began', () => {
  // gallery's first daily run (baseAt) was on 18 Dec 16:35 under the older 3-day rotation; the first run with
  // searchGroups (a new record: since) on 19 Dec 16:17. With 30 hours alone it would stop settling on 19 Dec 22:35,
  // before the new groups had their first full search: older apps found then would look "found today".
  const baseAt = Date.parse('2026-12-18T16:35:00Z');
  const st = { gallery: { start: baseAt, baseAt } };
  const live = Date.parse('2026-12-19T16:17:00Z');
  const looksOf = (state, now) => ({ since: slotSince(state, SC, now), last: slotTimes(state, SC, now) });
  const settles = (state, now) => topicStarts(st, {}, TOPICS, now, SETTLE_MS, looksOf(state, now)).settle.has('gallery');
  let state = null;
  const at = [];
  for (const r of schedule(3, { t0: Date.parse('2026-12-19T00:00:00Z') }).filter((x) => x.at >= live)) {
    at.push([r.at, settles(state, r.at)]);
    const { last, since, picked } = runGroups(state, SC, r.at, r.mode);
    state = slotsAfter(state, SC, last, { now: r.at, mode: r.mode, picked, done: picked, since });
  }
  assert.equal(state.since, live);
  assert.match(slotsText(state), new RegExp(`\n "since": ${live},\n`));
  // every run settles it until the 13:17 pass of 20 Dec searched the last group (4) after `live`; none after
  const end = Date.parse('2026-12-20T13:17:00Z');
  for (const [t, s] of at) assert.equal(s, t <= end, new Date(t).toISOString());
  // a topic switched on later (its first daily run 20 Dec 14:05): 30 hours, its groups were all searched by then
  const st2 = { calendar: { start: 1, baseAt: Date.parse('2026-12-20T14:05:00Z') } };
  const cal = (now) => topicStarts(st2, {}, TOPICS, now, SETTLE_MS, looksOf(state, now)).settle.has('calendar');
  assert.ok(cal(st2.calendar.baseAt + 30 * H - 1) && !cal(st2.calendar.baseAt + 30 * H));
  // ... but while a group was not searched in full after it began (Google stopped the runs), it goes on settling, at
  // most 2 days longer
  const stuck = { since: live, last: [...state.last.slice(0, 7), live - DAY] };
  assert.ok(looking(stuck, baseAt, live + 30 * H));
  assert.ok(looking(stuck, baseAt, live + 30 * H + 2 * DAY - 1));
  assert.ok(!looking(stuck, baseAt, live + 30 * H + 2 * DAY));
  // a change of its rules or search terms (changedAt) starts its look anew
  assert.ok(looking({ since: live, last: state.last }, Math.max(...state.last) + 1, Math.max(...state.last) + 2));
  // without searchGroups: 30 hours (or searchRotateDays longer), as before; no record is read
  assert.ok(topicStarts(st, {}, TOPICS, baseAt + 30 * H - 1, SETTLE_MS, null).settle.has('gallery'));
  assert.ok(!topicStarts(st, {}, TOPICS, baseAt + 30 * H, SETTLE_MS, null).settle.has('gallery'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-slots-'));
  assert.equal(slotLooks(dir, { discovery: { searchRotateDays: 3 } }, live), null);
  // slotLooks reads the record: none yet = a new one (since = now, only guesses); then what the runs saved
  assert.deepEqual(slotLooks(dir, GCFG, live), looksOf(null, live));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, SLOTS_FILE), slotsText(state));
  assert.deepEqual(slotLooks(dir, GCFG, end + DAY), { since: live, last: state.last });
  // a record from before "since" (none deployed): 0, so its real times count
  assert.equal(slotSince({ v: 1, groups: 8, last: state.last }, SC, end), 0);
  // collect.mjs and quick.mjs give topicStarts the record
  for (const f of ['collect.mjs', 'quick.mjs']) assert.match(fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8'), /topicStarts\(state, apps, TOPICS, now, settleMs\(cfg\), slotLooks\(ROOT, cfg, now\)\)/, f);
});

test('quick pass: a followed app seen only in its rotating searches gets a fresh lastSeen (markSeen)', async () => {
  const c = { ...cfg, countries: { ...cfg.countries, newChart: ['in'], movers: ['in'], quickSearch: ['us'] } };
  const now = Date.parse('2026-12-20T10:17:00Z');
  // a small followed gallery app (under 100 installs a day) that only the rotating search "gallery assistant" (us) shows
  const apps = { 'g.small': { t: 'Small Gallery - Photo Album', genre: 'Photography', lastSeen: '2026-11-05', firstSeen: '2026-10-01', topics: { gallery: { fd: 1, via: ['base'], base: true, drops: 0 } } } };
  const extra = [{ term: 'gallery assistant', cc: 'us', lang: 'en', grp: 3 }];
  const row = { appId: 'g.small', title: 'Small Gallery - Photo Album', genre: 'Photography', installs: '1,000+', dev: 'D', lang: 'en' };
  const client = {
    chart: async () => [],
    search: async (term, cc) => (term === 'gallery assistant' && cc === 'us' ? [row] : []),
    app: async () => assert.fail('a followed app is no candidate'),
    similar: async () => [],
    developer: async () => [],
    devName: (x) => x,
  };
  const r = await discover({ cfg: c, topics: TOPICS, apps, seen: { v: 1, apps: {} }, extra, client, gate: makeGate({ gapMs: 0 }), now });
  assert.ok(r.passIds.has('g.small'));
  assert.equal(markSeen(apps, r.passIds, now), 1);
  assert.equal(apps['g.small'].lastSeen, '2026-12-20');
  assert.equal(isoDate(now), '2026-12-20');
  // once a day; apps not in data/apps.json are left alone
  assert.equal(markSeen(apps, r.passIds, now + H), 0);
  assert.equal(markSeen(apps, ['not.followed'], now), 0);
  assert.deepEqual(Object.keys(apps), ['g.small']);
  // quick.mjs does it after its discovery (data/apps.json is written whenever discovery ran)
  const src = fs.readFileSync(path.join(ROOT, 'scripts/quick.mjs'), 'utf8');
  assert.match(src, /markSeen\(apps, r\.passIds, now\);/);
  assert.match(src, /if \(disc \|\| appsChanged\) writeApps\(ROOT, apps\);/);
});

// Runs fn on Node's mock clock (setTimeout and Date), 10 ms a tick: minutes of pacing take a fraction of a second.
async function mockClock(t, at, fn) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: at });
  let done = false;
  const p = fn().finally(() => (done = true));
  try {
    while (!done) {
      await new Promise((r) => setImmediate(r));
      t.mock.timers.tick(10);
    }
    return await p;
  } finally {
    t.mock.timers.reset();
  }
}

test('discover: a quick pass\'s lists use the time its candidates do not need, at least 60% of it (listEndOf)', async (t) => {
  const dl = T0 + 10 * MIN;
  assert.equal(listEndOf({ t0: T0, deadline: dl }), dl - MIN); // no candidates: a minute for new finds' similar apps
  assert.equal(listEndOf({ t0: T0, deadline: dl, cands: 100, gap: 600 }), dl - MIN - 130e3); // 1.3 s a page
  assert.equal(listEndOf({ t0: T0, deadline: dl, cands: 100, gap: 1200 }), T0 + 6 * MIN); // slower after a pause
  assert.equal(listEndOf({ t0: T0, deadline: dl, cands: 1000 }), T0 + 6 * MIN); // never before 60%
  // gate.each asks a function for its end before each item
  const g = makeGate({ n: 1, gapMs: 0 });
  let end = Infinity;
  let n = 0;
  assert.equal(await g.each([1, 2, 3, 4], async () => (++n === 2 ? (end = 0) : 0), () => end), false);
  assert.equal(n, 2);
  // On the mock clock: the quick gate with one request at a time and one search in each, 10 minutes, a 0.37 s answer; the
  // fixed lists of the 3 topics, then 600 rotating searches (more than fit). busyAt: list requests that answer "too many
  // requests"; candEvery: every n-th rotating search brings a new candidate (an older app under minInstallsOld: judged, not
  // added).
  // (charts of 12 and 6 countries: here each stands for a request, really ten of them share one)
  const few = { ...cfg, countries: { ...cfg.countries, newChart: cfg.countries.newChart.slice(0, 12), movers: cfg.countries.movers.slice(0, 6) } };
  const pass = (busyAt = [], candEvery = 0) => {
    const asked = [];
    let k = 0;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const list = async (rows) => {
      const i = ++k;
      asked.push(Date.now() - T0);
      await wait(370);
      if (busyAt.includes(i)) throw Object.assign(new Error('Too Many Requests'), { status: 429 });
      return rows;
    };
    const old = new Date(T0 - 900 * DAY).toDateString().slice(4);
    const client = {
      chart: () => list([]),
      search: (term) => {
        const i = Number(term.match(/^gallery z(\d+)$/)?.[1] ?? -1);
        return list(candEvery && i >= 0 && i % candEvery === 0 ? [{ appId: `zz.c${i}`, title: `Zed ${i} Gallery - Photo Album`, genre: 'Photography', installs: '1,000+', dev: 'D', lang: 'en' }] : []);
      },
      app: async (id) => (await wait(300), { title: `${id} Gallery - Photo Album`, genre: 'Photography', genreId: 'PHOTOGRAPHY', summary: 'Browse and view your photos in albums', description: 'A gallery to view albums.', released: old, maxInstalls: 900, installs: '500+', developer: 'D', developerId: 'D', updated: T0, score: 4, ratings: 3, icon: null }),
      similar: async () => [],
      developer: async () => [],
      devName: (x) => x,
    };
    const extra = Array.from({ length: 600 }, (_, i) => ({ term: `gallery z${i}`, cc: 'us', lang: 'en', grp: i % 8 }));
    return mockClock(t, T0, async () => ({ asked, r: await discover({ cfg: few, topics: TOPICS, apps: {}, seen: { v: 1, apps: {} }, extra, client, gate: makeGate({ ...QUICK_GATE, n: 1 }), now: T0, deadline: T0 + 10 * MIN }) }));
  };
  const fixed = listJobs(TOPICS, few).length;
  assert.ok(fixed > 150 && fixed < 300, String(fixed));
  // no candidates: list requests until a minute before the deadline (60% stopped them at 6 minutes before)
  const a = await pass();
  assert.equal(a.r.disc.cut, 'lists');
  assert.ok(a.asked.at(-1) > 8.5 * MIN && a.asked.at(-1) <= 9 * MIN, `${a.asked.at(-1) / MIN} min`);
  assert.ok(a.r.disc.lists.rot.req > 200, JSON.stringify(a.r.disc.lists.rot));
  // one "too many requests" at the 230th list request: a minute's pause, slower for a while, then on to 9 minutes
  const b = await pass([230]);
  assert.equal(b.r.disc.stop, null);
  assert.ok(b.asked.at(-1) > 8.5 * MIN, `${b.asked.at(-1) / MIN} min`);
  assert.ok(b.r.disc.lists.rot.req > 120, JSON.stringify(b.r.disc.lists.rot));
  // many candidates: the lists stop earlier and every candidate's page is still asked before the deadline
  const c = await pass([], 2);
  assert.ok(c.r.disc.cands > 50, String(c.r.disc.cands));
  assert.equal(c.r.disc.pages, c.r.disc.cands);
  assert.equal(c.r.disc.cut, 'lists');
  assert.ok(c.asked.at(-1) < a.asked.at(-1) - c.r.disc.cands * 1000, `${c.asked.at(-1) / MIN} min`);
  assert.ok(c.r.disc.ms <= 10 * MIN, `${c.r.disc.ms / MIN} min`);
});

test('full run: every topic\'s fixed searches first, then the rotating groups, oldest first (a stop cuts rotating ones)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-slots-'));
  fs.mkdirSync(path.join(dir, 'data'));
  const S = Object.fromEntries(TOPICS.map((t) => [t.id, { terms: sug(40, t.id) }]));
  fs.writeFileSync(path.join(dir, 'data/suggest.json'), JSON.stringify({ v: 1, topics: S }));
  // a catch-up day: every group due, group 5 waited longest, then 2, 4, ...
  const now = T0 + 22 * H + 17 * MIN;
  const last = [40, 30, 50, 35, 45, 60, 33, 31].map((h) => now - h * H);
  fs.writeFileSync(path.join(dir, SLOTS_FILE), JSON.stringify({ v: 1, groups: 8, since: 1, last, runs: [] }));
  const plan = searchSlots(dir, GCFG, now, 'daily');
  assert.deepEqual(plan.picked, [5, 2, 4, 0, 3, 6, 7, 1]);
  const o = (t) => ({ sug: S[t.id].terms, year: searchYear(now), maxSug: 100 });
  const topicJobs = TOPICS.map((t) => [t, plan.add(searchJobs(t, GCFG, { ...o(t), ...plan.opts }))]);
  const id = ([tid, j]) => `${tid}|${searchKey(j)}`;
  const all = topicJobs.flatMap(([t, jobs]) => jobs.map((j) => [t.id, j]));
  const flat = plan.order(topicJobs).flatMap(([t, jobs]) => jobs.map((j) => [t.id, j]));
  // the same searches, each once
  assert.equal(flat.length, all.length);
  assert.deepEqual(new Set(flat.map(id)), new Set(all.map(id)));
  // first the fixed ones, topic by topic in searchJobs order (the rank and core searches and their positions as before)
  const F = all.filter(([, j]) => isFixedSearch(j)).length;
  assert.deepEqual(flat.slice(0, F).map(id), TOPICS.flatMap((t) => searchJobs(t, GCFG, { ...o(t), groups: 8, pick: [] }).map((j) => id([t.id, j]))));
  // then the groups, longest unsearched first, topic by topic within a group
  const rot = flat.slice(F);
  assert.deepEqual([...new Set(rot.map(([, j]) => j.grp))], plan.picked);
  for (const g of plan.picked) {
    const ids = rot.filter(([, j]) => j.grp === g).map(([tid]) => tid);
    assert.deepEqual(ids, [...ids].sort((x, y) => TOPICS.findIndex((t) => t.id === x) - TOPICS.findIndex((t) => t.id === y)));
  }
  // Google stops the run right after the fixed searches: no topic loses a rank or core search (topic by topic, the
  // later topics would lose theirs)
  const lost = (list) => list.slice(F).filter(([, j]) => isFixedSearch(j)).length;
  assert.equal(lost(flat), 0);
  assert.ok(lost(all) > 20, String(lost(all)));
  // the older settings: topic by topic, as given
  const old = { ...cfg, discovery: { ...cfg.discovery, searchRotateDays: 3, searchGroups: undefined } };
  assert.equal(searchSlots(dir, old, now, 'daily').order(topicJobs), topicJobs);
  // collect.mjs asks its searches in this order
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/collect.mjs'), 'utf8'), /const queue = byCountry\(slots\.order\(topicJobs\)\.flatMap\(/);
  // (byCountry puts those of a country together: still every search once, the fixed ones first, then group after group)
  const asked = byCountry(flat, { of: (x) => x[1] });
  assert.equal(asked.length, flat.length);
  assert.deepEqual(new Set(asked.map(id)), new Set(flat.map(id)));
  assert.equal(lost(asked), 0);
  assert.deepEqual(asked.slice(F).map(([, j]) => j.grp).filter((g, i, l) => g !== l[i - 1]), plan.picked);
});

// ---- .github/workflows/daily.yml (read as text: no YAML library)
const YML = fs.readFileSync(path.join(ROOT, '.github/workflows/daily.yml'), 'utf8');
// A GitHub expression of contexts, string literals, ==, !=, &&, || and ! -> its value for one event (raw: as is, e.g. a
// string; else as a boolean). always() is true (no run here is cancelled).
function ghExpr(expr, ctx, raw = false) {
  const e = expr.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1').trim();
  const js = e
    .replace(/github\.event\.schedule/g, 'ctx.schedule')
    .replace(/github\.event_name/g, 'ctx.event_name')
    .replace(/\binputs\.pass\b/g, 'ctx.pass')
    .replace(/steps\.collect\.outputs\.collected/g, 'ctx.collected')
    .replace(/steps\.collect\.outcome/g, 'ctx.outcome')
    .replace(/steps\.collect\.conclusion/g, 'ctx.conclusion')
    .replace(/steps\.drop\.outcome/g, 'ctx.drop')
    .replace(/steps\.build\.outcome/g, 'ctx.build')
    .replace(/\balways\(\)/g, 'true')
    .replace(/==/g, '===')
    .replace(/!=/g, '!==');
  assert.match(js.replace(/'[^']*'/g, "''"), /^[\sctx.a-z_|&!=()'']+$/, `unexpected expression: ${expr}`);
  const v = new Function('ctx', `return (${js});`)(ctx);
  return raw ? v : Boolean(v);
}
const step = (name) => {
  const i = YML.indexOf(`- name: ${name}`);
  assert.ok(i > 0, name);
  return YML.slice(i, YML.indexOf('\n      - ', i + 1));
};
const line = (text, key) => text.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm'))?.[1];

test('daily.yml: every cron maps to the right run (full run, backup, quick pass), push and by hand collect', () => {
  const crons = [...YML.matchAll(/^\s*- cron: '([^']+)'/gm)].map((m) => m[1]);
  // one time in each line: GitHub looks for a line's next time only when its late run has started, so a line with six
  // times gave 2 or 3 runs a day
  const QUICK = [1, 7, 10, 13, 16, 19].map((h) => `17 ${h} * * *`);
  assert.deepEqual(crons, ['17 22 * * *', '17 4 * * *', ...QUICK]);
  const collect = step("Collect today's data from Google Play");
  // every run starts with the collect step; scripts/collect.mjs decides by BACKUP_HOURS (slots.mjs backupSkip)
  assert.equal(line(collect, 'if'), undefined);
  assert.equal(line(collect, 'BACKUP_RUN'), undefined);
  assert.equal(line(collect, 'run'), 'node scripts/collect.mjs');
  const backup = line(collect, 'BACKUP_HOURS');
  const events = [
    ...crons.map((c) => ({ event_name: 'schedule', schedule: c })),
    { event_name: 'schedule', schedule: '17 10,16 * * *' }, // a cron of an older version of the file: like a quick pass
    { event_name: 'push' },
    { event_name: 'workflow_dispatch' },
    { event_name: 'workflow_dispatch', pass: 'full' },
  ];
  // a quick pass asked for by a topic request ("Edit topic") or by hand: like the scheduled quick passes
  assert.equal(ghExpr(backup, { event_name: 'workflow_dispatch', pass: 'quick' }, true), '24');
  assert.match(YML, /\n  workflow_dispatch:\n    inputs:\n      pass:\n[^\n]+\n        type: choice\n        options: \[full, quick\]\n        default: full\n/);
  const got = events.map((ev) => [ev.schedule || ev.event_name, ghExpr(backup, ev, true)]);
  assert.deepEqual(got, [
    ['17 22 * * *', '2'], // the full run: unless a pass took over (or a run by hand) in the last 2 hours
    ['17 4 * * *', '12'], // quick pass + backup of the full run (collects only without daily data in 12 hours)
    ...QUICK.map((c) => [c, '24']), // quick passes; the full run only without daily data in 24 hours
    ['17 10,16 * * *', '24'],
    ['push', 'none'], // collect.mjs: its own push rule
    ['workflow_dispatch', 'none'], // always collects
    ['workflow_dispatch', 'none'],
  ]);
  // the 22:17 and 04:17 runs count their hours back from their own time, also when GitHub starts them late
  const backupAt = line(collect, 'BACKUP_AT');
  assert.deepEqual(events.map((ev) => [ev.schedule || ev.event_name, ghExpr(backupAt, ev, true)]), [
    ['17 22 * * *', '22:17'],
    ['17 4 * * *', '04:17'],
    ...QUICK.map((c) => [c, '']),
    ['17 10,16 * * *', ''],
    ['push', ''],
    ['workflow_dispatch', ''],
    ['workflow_dispatch', ''],
  ]);
  // the 22:17 run also collects while a topic waits for its first daily run (FULL_RUN; GitHub sets "true" or "false")
  const fullRun = line(collect, 'FULL_RUN');
  assert.deepEqual(events.map((ev) => [ev.schedule || ev.event_name, ghExpr(fullRun, ev, true)]), [
    ['17 22 * * *', true],
    ['17 4 * * *', false],
    ...QUICK.map((c) => [c, false]),
    ['17 10,16 * * *', false],
    ['push', false],
    ['workflow_dispatch', false],
    ['workflow_dispatch', false],
  ]);
  const src = fs.readFileSync(path.join(ROOT, 'scripts/collect.mjs'), 'utf8');
  assert.match(src, /const wait = backupSkip\(process\.env, hist\.snaps, now, firstRun\.length\);\n  if \(wait\) \{\n[^\n]*\n    process\.exit\(0\);/);
  assert.ok(src.indexOf('first: firstRun') < src.indexOf('const wait = backupSkip('));
  assert.ok(!/BACKUP_RUN|BACKUP_HOURS|BACKUP_AT|FULL_RUN/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'collect.mjs reads them only through backupSkip');
  // right after the rule lets it collect, before its first request, collect.mjs tells the workflow it tried
  const tried = src.indexOf('`tried=true\\nago=${ago}\\n`');
  assert.ok(tried > src.indexOf('const wait = backupSkip(') && tried < src.indexOf('= batchClient();'));
  // the lists' order: the apps' titles as searches come last, in the time that the others left (only this run reads the
  // other countries' charts, the similar apps and the developer accounts)
  const order = ['`Searches: ', '= topCharts(TOPICS, cfg)', '= wideCharts(TOPICS, cfg)', '`Similar apps of ', 'titleJobs(apps, TOPICS', '// ---- 5. '].map((x) => src.indexOf(x));
  assert.ok(order[0] > 0);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // the snapshot slot: a collect within RERUN_HOURS of the latest snapshot replaces it (slots.mjs isRerun)
  assert.match(src, /\nconst rerun = isRerun\(hist\.snaps, now\);\nif \(!rerun\) \{\n  hist\.snaps\.push\(now\);/);
  // every 3 hours at :17: the full run and 7 quick passes a day (requests.mjs QUICK_PASSES), one rotating search
  // group each (config.json discovery.searchGroups)
  const hours = crons.map((c) => Number(c.split(' ')[1])).sort((a, b) => a - b);
  assert.deepEqual(hours, [1, 4, 7, 10, 13, 16, 19, 22]);
  assert.ok(crons.every((c) => c.startsWith('17 ') && c.endsWith(' * * *')));
  assert.equal(hours.length, QUICK_PASSES + 1);
  assert.equal(hours.length, cfg.discovery.searchGroups * cfg.discovery.searchRotateDays);
  // each run 17 minutes after the turn of its own group began (scripts/slots.mjs TURN0: 01:00 UTC, then every 3 hours)
  const sc = slotCfg(cfg);
  hours.forEach((h, g) => assert.equal(turnOf(g, sc, h * H + 17 * MIN), h * H));
  // the quick pass runs after every collect step (it collected, it did not, or it failed); after a run that collected
  // it skips discovery
  const quick = step('Quick pass (new apps, install counts)');
  assert.equal(ghExpr(line(quick, 'AFTER_COLLECT'), { collected: 'true' }), true);
  assert.equal(ghExpr(line(quick, 'AFTER_COLLECT'), { collected: undefined }), false);
  assert.equal(ghExpr(line(quick, 'QUICK_SKIP'), { event_name: 'schedule', collected: undefined }), false);
  // no comment or condition still names an old cron
  assert.ok(!/10,16|every 6 hours/.test(YML));
});

test('backupSkip: a scheduled run collects only without daily data in BACKUP_HOURS hours; no rule without it', () => {
  const now = Date.UTC(2026, 11, 20, 7, 20);
  const ago = (h) => now - h * H;
  // no rule: a push (its own rule in collect.mjs), a run by hand, a run outside the workflow
  for (const env of [{}, { BACKUP_HOURS: 'none' }, { BACKUP_HOURS: '' }, { BACKUP_HOURS: '0' }, { BACKUP_RUN: 'false' }]) {
    assert.equal(backupSkip(env, [ago(1)], now), null, JSON.stringify(env));
  }
  // with the rule: within the hours it does not collect (the latest snapshot counts), from then on it does
  assert.deepEqual(backupSkip({ BACKUP_HOURS: '24' }, [ago(40), ago(23.5)], now), { hours: 24, ago: 23.5 });
  assert.equal(backupSkip({ BACKUP_HOURS: '24' }, [ago(23.5), ago(24)], now), null);
  assert.equal(backupSkip({ BACKUP_HOURS: '24' }, [ago(30)], now), null);
  assert.deepEqual(backupSkip({ BACKUP_HOURS: '12' }, [ago(11.9)], now), { hours: 12, ago: 11.9 });
  assert.equal(backupSkip({ BACKUP_HOURS: '12' }, [ago(12)], now), null);
  // no daily data yet: it collects
  assert.equal(backupSkip({ BACKUP_HOURS: '24' }, [], now), null);
  assert.equal(backupSkip({ BACKUP_HOURS: '24' }, undefined, now), null);
  // the 04:17 run of an older workflow (BACKUP_RUN=true): 12 hours; BACKUP_HOURS wins when both are set
  assert.deepEqual(backupSkip({ BACKUP_RUN: 'true' }, [ago(5)], now), { hours: 12, ago: 5 });
  assert.equal(backupSkip({ BACKUP_RUN: 'true' }, [ago(13)], now), null);
  assert.deepEqual(backupSkip({ BACKUP_HOURS: '24', BACKUP_RUN: 'true' }, [ago(13)], now), { hours: 24, ago: 13 });
  // BACKUP_AT (the 22:17 run): the hours count back from the latest 22:17 UTC, not from the run's start
  const U = (d, h, m = 0, sec = 0) => Date.UTC(2026, 11, d, h, m, sec);
  const full = { BACKUP_HOURS: '2', BACKUP_AT: '22:17' };
  const skipAt = (snaps, at) => backupSkip(full, snaps, at) !== null;
  // on time: data saved after 20:17 stops it, earlier data does not
  assert.equal(skipAt([U(20, 22, 20)], U(21, 22, 20)), false);
  assert.equal(skipAt([U(21, 19, 20)], U(21, 22, 20)), false);
  assert.equal(skipAt([U(21, 20, 10)], U(21, 22, 20)), false);
  assert.equal(skipAt([U(21, 20, 25)], U(21, 22, 20)), true);
  // held back: 3 h 10 min after a 19:17 pass that took over at 22:28; 5.5 h after an 01:17 takeover; 13 h
  assert.equal(skipAt([U(20, 22, 20), U(21, 22, 28)], U(22, 1, 28)), true);
  assert.equal(skipAt([U(20, 22, 20), U(22, 1, 21)], U(22, 3, 47)), true);
  assert.equal(skipAt([U(20, 22, 20), U(22, 1, 21)], U(22, 11, 20)), true);
  // held back without a takeover: it collects
  assert.equal(skipAt([U(20, 22, 20)], U(22, 1, 16)), false);
  assert.equal(skipAt([U(20, 22, 20)], U(22, 4, 30)), false);
  // a clock a little fast (22:16:30): still on time, not 24 hours late
  assert.equal(skipAt([U(20, 22, 20)], U(21, 22, 16, 30)), false);
  assert.equal(skipAt([U(21, 21, 0)], U(21, 22, 16, 30)), true);
  // the hours it reports: 2 + how late it is
  assert.ok(Math.abs(backupSkip(full, [U(21, 22, 28)], U(22, 1, 28)).hours - (2 + 3 + 11 / 60)) < 1e-9);
  // a malformed BACKUP_AT is ignored
  assert.equal(backupSkip({ BACKUP_HOURS: '2', BACKUP_AT: '25:00' }, [U(21, 22, 28)], U(22, 1, 28)), null);
  // BACKUP_AT "04:17" (the backup): it collects only without daily data since 16:17 the evening before, however late
  // GitHub starts it
  const back = { BACKUP_HOURS: '12', BACKUP_AT: '04:17' };
  const skipBack = (snaps, t) => backupSkip(back, snaps, t) !== null;
  assert.equal(skipBack([U(21, 22, 20)], U(22, 4, 20)), true); // after the full run
  assert.equal(skipBack([U(21, 22, 18, 30)], U(22, 10, 20, 30)), true); // held back 6 hours: still that night's data
  assert.equal(skipBack([U(21, 16, 25)], U(22, 4, 20)), true);
  assert.equal(skipBack([U(21, 16, 10)], U(22, 4, 20)), false);
  assert.equal(skipBack([U(20, 22, 20)], U(22, 4, 20)), false); // the full run saved nothing (30 hours)
  assert.equal(skipBack([U(20, 22, 20)], U(22, 10, 20)), false); // ... and GitHub held this run back 6 hours (36)
  // FULL_RUN "true" (the 22:17 run): it also collects while a topic waits for its first daily run (waiting: how many;
  // switched to daily from the page since the last collect, whose answer says the next daily run); every other run
  // keeps its rule
  const fullRun = { ...full, FULL_RUN: 'true' };
  assert.equal(backupSkip(fullRun, [U(21, 20, 40)], U(21, 22, 20), 1), null);
  assert.equal(backupSkip(fullRun, [U(21, 20, 40)], U(21, 22, 20), 2), null);
  assert.notEqual(backupSkip(fullRun, [U(21, 20, 40)], U(21, 22, 20), 0), null);
  assert.notEqual(backupSkip(fullRun, [U(21, 20, 40)], U(21, 22, 20)), null);
  assert.notEqual(backupSkip({ ...full, FULL_RUN: 'false' }, [U(21, 20, 40)], U(21, 22, 20), 1), null);
  assert.notEqual(backupSkip({ BACKUP_HOURS: '24', FULL_RUN: 'false' }, [U(21, 20, 40)], U(22, 1, 20), 2), null);
  assert.notEqual(backupSkip({ ...back, FULL_RUN: 'false' }, [U(21, 22, 20)], U(22, 4, 20), 1), null);
  // no rule (a push, a run by hand) or no data yet: it collects anyway
  assert.equal(backupSkip({ BACKUP_HOURS: 'none', FULL_RUN: 'false' }, [U(21, 22, 20)], U(21, 23, 0), 1), null);
  assert.equal(backupSkip(fullRun, [], U(21, 22, 20), 1), null);
});

test('isRerun: a collect within RERUN_HOURS (12) of the latest snapshot replaces it; later, or with none, it adds one', () => {
  assert.equal(RERUN_HOURS, 12);
  const t = Date.UTC(2026, 11, 21, 10, 0);
  assert.equal(isRerun([t], t + 12 * H), true);
  assert.equal(isRerun([t], t + 12 * H + 1000), false);
  assert.equal(isRerun([t - 30 * H, t], t + 3 * H), true);
  assert.equal(isRerun([t], t + 25 * H), false);
  assert.equal(isRerun([], t), false);
});

test('daily.yml + backupSkip + isRerun: who collects, and the snapshots it leaves, on normal and bad days', () => {
  const collect = step("Collect today's data from Google Play");
  const envOf = (cron) => {
    const ev = { event_name: 'schedule', schedule: cron };
    // GitHub writes a boolean into env as "true" or "false"
    const env = { BACKUP_HOURS: ghExpr(line(collect, 'BACKUP_HOURS'), ev, true), BACKUP_AT: ghExpr(line(collect, 'BACKUP_AT'), ev, true) };
    return { ...env, FULL_RUN: String(ghExpr(line(collect, 'FULL_RUN'), ev, true)) };
  };
  const FULL = '17 22 * * *';
  const BACK = '17 4 * * *';
  const QUICK = '17 13 * * *'; // (any of the six)
  const at = (d, h, m = 20) => Date.UTC(2026, 11, d, h, m);
  const collects = (cron, t, snaps, waiting = 0) => !backupSkip(envOf(cron), snaps, t, waiting);
  // runs one after the other ([cron, start]): the snapshots after them (a collect within 12 hours replaces the latest);
  // daily: when a topic was switched to daily (it waits for its first run, the next collect)
  const play = (snaps, runs, { daily = null } = {}) => {
    const out = [...snaps];
    let started = false;
    for (const [cron, t] of [...runs].sort((a, b) => a[1] - b[1])) {
      const waiting = daily != null && t > daily && !started ? 1 : 0;
      if (!collects(cron, t, out, waiting)) continue;
      if (daily != null && t > daily) started = true;
      if (isRerun(out, t)) out[out.length - 1] = t;
      else out.push(t);
    }
    return out;
  };
  const day = (d, skip = [], late = {}) =>
    [[QUICK, 1], [BACK, 4], [QUICK, 7], [QUICK, 10], [QUICK, 13], [QUICK, 16], [QUICK, 19], [FULL, 22]]
      .filter(([, h]) => !skip.includes(h))
      .map(([c, h]) => [c, at(d, h) + (late[h] || 0)])
      .sort((a, b) => a[1] - b[1]);
  const s0 = [at(19, 22)];
  // a normal day: only the full run collects, 24 hours after the last one
  assert.deepEqual(play(s0, day(20)), [at(19, 22), at(20, 22)]);
  for (const h of [1, 7, 10, 13, 16, 19]) assert.equal(collects(QUICK, at(20, h), s0), false, `${h}:17`);
  // GitHub dropped the 22:17 run: the 01:17 pass takes over (27 hours), the next full run collects 21 hours later
  assert.deepEqual(play(s0, [...day(20, [22]), ...day(21)]), [at(19, 22), at(21, 1), at(21, 22)]);
  // ... and the 01:17 pass too: the 04:17 backup; all three: the 07:17 pass (the full run 15 hours later)
  assert.deepEqual(play(s0, [...day(20, [22]), ...day(21, [1])]), [at(19, 22), at(21, 4), at(21, 22)]);
  assert.deepEqual(play(s0, [...day(20, [22]), ...day(21, [1, 4])]), [at(19, 22), at(21, 7), at(21, 22)]);
  // a run by hand at 17:20: the full run replaces it (the snapshots stay at 22:17); at 21:00: the full run skips, and
  // the next night's is at 22:17 again
  assert.deepEqual(play([...s0, at(20, 17)], [...day(20).filter(([, t]) => t > at(20, 17)), ...day(21)]), [at(19, 22), at(20, 22), at(21, 22)]);
  assert.deepEqual(play([...s0, at(20, 21, 0)], [...day(20).filter(([, t]) => t > at(20, 21, 0)), ...day(21)]), [at(19, 22), at(20, 21, 0), at(21, 22)]);
  // an evening that GitHub held back 3 h 10 min: the 19:17 pass takes over at 22:30 (24 hours); the full run queued
  // behind it, at 01:30, does not crawl again; the next night is back at 22:17
  const late = { 19: 3 * H + 10 * MIN, 22: 3 * H + 10 * MIN };
  assert.deepEqual(play(s0, [...day(20, [], late), ...day(21)]), [at(19, 22), at(20, 22, 30), at(21, 22)]);
  // a full run held back 5.5 hours, behind an on-time 01:17 pass that took over: it does not crawl again
  const held = [...day(20, [22]), [QUICK, at(21, 1)], [FULL, at(21, 3, 47)], ...day(21, [1])];
  assert.deepEqual(play(s0, held), [at(19, 22), at(21, 1), at(21, 22)]);
  // a takeover at 19:20 (the full run and every pass since dropped): the full run 3 hours later replaces it
  const t19 = [...day(20, [22]), ...day(21, [1, 4, 7, 10, 13, 16])];
  assert.equal(collects(QUICK, at(21, 19), s0), true);
  assert.deepEqual(play(s0, t19), [at(19, 22), at(21, 22)]);
  // the 04:17 run held back 6 hours after an on-time full run: it counts from 04:17, so it does not crawl again
  const back6 = { 4: 6 * H + 2 * MIN };
  assert.equal(collects(BACK, at(20, 4) + back6[4], s0), false);
  assert.deepEqual(play(s0, [...day(20, [], back6), ...day(21)]), [at(19, 22), at(20, 22), at(21, 22)]);
  // a topic switched to daily from the page at 21:30, after a run by hand at 20:40: the 22:17 run still collects (the
  // answer promises the next daily run) and replaces the 20:40 snapshot; without it the 22:17 run skips
  const hand = [...s0, at(20, 20, 40)];
  const after = [...day(20).filter(([, t]) => t > at(20, 20, 40)), ...day(21)];
  assert.deepEqual(play(hand, after, { daily: at(20, 21, 30) }), [at(19, 22), at(20, 22), at(21, 22)]);
  assert.deepEqual(play(hand, after), [at(19, 22), at(20, 20, 40), at(21, 22)]);
  // switched to daily after the 22:17 run: the quick passes leave it to the next 22:17 run
  const s1 = [at(19, 22), at(20, 22)];
  for (const h of [1, 7, 10, 13, 16, 19]) assert.equal(collects(QUICK, at(21, h), s1, 1), false, `${h}:17`);
  assert.equal(collects(BACK, at(21, 4), s1, 1), false);
  assert.deepEqual(play(s0, [...day(20), ...day(21)], { daily: at(20, 23, 0) }), [at(19, 22), at(20, 22), at(21, 22)]);
  // snapshots are never closer than 12 hours, whatever the order
  const lists = [play(s0, [...day(20, [22]), ...day(21)]), play(s0, [...day(20, [], late), ...day(21)]), play(s0, held), play(s0, t19)];
  lists.push(play(s0, [...day(20, [], back6), ...day(21)]), play(hand, after, { daily: at(20, 21, 30) }));
  for (const list of lists) {
    for (let i = 1; i < list.length; i++) assert.ok(list[i] - list[i - 1] > RERUN_HOURS * H, new Date(list[i]).toISOString());
  }
});

test('daily.yml: a failed collect does not stop the run: its files are put back, the rest runs, the last step reports it', () => {
  const collect = step("Collect today's data from Google Play");
  assert.equal(line(collect, 'continue-on-error'), 'true');
  const drop = step('Drop a failed collect');
  assert.equal(line(drop, 'id'), 'drop');
  assert.match(drop, /git restore --source=HEAD --worktree -- data site\/icons\n\s*git clean -fdq -- data site\/icons\n/);
  // collect, drop, then the quick pass: in this order
  const at = (name) => YML.indexOf(`- name: ${name}`);
  assert.ok(at("Collect today's data from Google Play") < at('Drop a failed collect'));
  assert.ok(at('Drop a failed collect') < at('Quick pass (new apps, install counts)'));
  // with continue-on-error a failed step's outcome is "failure" and its conclusion "success"; a step after a failed
  // setup step is skipped, one of a cancelled run cancelled
  const cases = {
    collected: { outcome: 'success', conclusion: 'success', drop: 'skipped' },
    failed: { outcome: 'failure', conclusion: 'success', drop: 'success' },
    failedDropFailed: { outcome: 'failure', conclusion: 'success', drop: 'failure' },
    setupFailed: { outcome: 'skipped', conclusion: 'skipped', drop: 'skipped' },
    cancelled: { outcome: 'cancelled', conclusion: 'cancelled', drop: 'skipped' },
  };
  const runs = (text) => Object.fromEntries(Object.entries(cases).map(([k, c]) => [k, ghExpr(line(text, 'if'), c)]));
  assert.deepEqual(runs(drop), { collected: false, failed: true, failedDropFailed: true, setupFailed: false, cancelled: false });
  for (const name of ['Quick pass (new apps, install counts)', 'Latest topics', 'Build page data', 'Save history to the repository']) {
    assert.deepEqual(runs(step(name)), { collected: true, failed: true, failedDropFailed: false, setupFailed: false, cancelled: false }, name);
  }
  assert.ok(!/steps\.collect\.outcome == 'skipped'/.test(YML));
  // the save step: "Daily data" only after a collect that saved (its output), else "Quick pass"
  assert.match(step('Save history to the repository'), /if \[ "\$\{\{ steps\.collect\.outputs\.collected \}\}" = "true" \]; then msg="Daily data/);
  // the last step reports a failed collect: failed, or only a warning for a quick pass that took over
  const mark = YML.slice(YML.indexOf('- name: Mark the run failed when the collect failed'));
  assert.ok(!mark.slice(1).includes('\n      - name:'), 'the last step');
  assert.deepEqual(runs(mark), { collected: false, failed: true, failedDropFailed: true, setupFailed: false, cancelled: false });
  // red for the full run, its 04:17 backup, a code push and a run by hand; a quick pass that took over and failed
  // only warns (a long stop by Google would otherwise make 6 more failed runs, and emails, a day)
  const takeover = line(mark, 'TAKEOVER');
  const evs = [['17 22 * * *', false], ['17 4 * * *', false], ['17 1 * * *', true], ['17 19 * * *', true], ['push', false], ['workflow_dispatch', false]];
  for (const [ev, want] of evs) assert.equal(ghExpr(takeover, ev.includes(' ') ? { event_name: 'schedule', schedule: ev } : { event_name: ev }), want, ev);
  // its script, run as GitHub runs it (bash -e -o pipefail), with what collect.mjs reported: a pass that took over
  // (tried) only warns, except for 6 hours from 36 hours after the latest daily data, and again every 24 hours (a
  // long stop shows every day); a collect that failed before it tried, and every other run, is marked failed
  assert.equal(line(mark, 'TRIED'), '${{ steps.collect.outputs.tried }}');
  assert.equal(line(mark, 'AGO'), '${{ steps.collect.outputs.ago }}');
  const script = mark.slice(mark.indexOf('run: |\n') + 7).split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mark-step-'));
  try {
    fs.writeFileSync(path.join(tmp, 'step.sh'), script);
    const mk = (TAKEOVER, TRIED, AGO) => {
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', path.join(tmp, 'step.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, TAKEOVER, TRIED, AGO } });
      const kind = /^::warning::/m.test(r.stdout) ? 'warning' : /^::error::/m.test(r.stdout) ? 'error' : 'none';
      return `${r.status} ${kind}`;
    };
    assert.equal(mk('false', 'true', '24'), '1 error'); // 22:17, 04:17, a push, a run by hand
    assert.equal(mk('false', '', ''), '1 error');
    assert.equal(mk('true', 'true', '27'), '0 warning'); // a pass that took over
    assert.equal(mk('true', 'true', '35'), '0 warning');
    assert.equal(mk('true', 'true', '36'), '1 error'); // the daily data is 36 hours old: red, once or twice
    assert.equal(mk('true', 'true', '41'), '1 error');
    assert.equal(mk('true', 'true', '42'), '0 warning');
    assert.equal(mk('true', 'true', '59'), '0 warning');
    assert.equal(mk('true', 'true', '60'), '1 error'); // a day later: red again
    assert.equal(mk('true', 'true', '65'), '1 error');
    assert.equal(mk('true', 'true', '66'), '0 warning');
    assert.equal(mk('true', 'true', '84'), '1 error');
    assert.equal(mk('true', 'true', '995'), '0 warning'); // 40 days on: 996 to 1001 red
    assert.equal(mk('true', 'true', '996'), '1 error');
    assert.equal(mk('true', 'true', '1001'), '1 error');
    assert.equal(mk('true', 'true', '1002'), '0 warning');
    assert.equal(mk('true', 'true', '0'), '0 warning');
    assert.equal(mk('true', 'true', '-1'), '0 warning'); // no daily data yet
    // not a plain number of hours (collect.mjs writes none such): as none
    for (const bad of ['x; exit 0', '', '036', '1-2', '-', '--', '-36', '9999999', '40 ', ' 40', '4\n0']) assert.equal(mk('true', 'true', bad), '0 warning', JSON.stringify(bad));
    assert.equal(mk('true', '', ''), '1 error'); // failed before it tried (a broken file or code)
    assert.equal(mk('true', '', '40'), '1 error');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // collect.mjs writes "collected=true" last, after every file it saves; everything it writes is under data/ and
  // site/icons (what the drop step puts back)
  const src = fs.readFileSync(path.join(ROOT, 'scripts/collect.mjs'), 'utf8');
  const out = src.indexOf("fs.appendFileSync(process.env.GITHUB_OUTPUT, 'collected=true\\n')");
  assert.ok(out > 0 && out > src.lastIndexOf('fs.writeFileSync(') && out > src.lastIndexOf('fs.renameSync('));
  assert.ok(!/\S/.test(src.slice(out).split('\n').slice(1).join('\n')), 'nothing after it');
  for (const [, f] of src.matchAll(/\bP\('([^']+)'\)/g)) assert.ok(/^(data\/|site\/icons$|config\.json$)/.test(f), f);
});

// scripts/collect.mjs in a temporary copy of the repo (its scripts, config.json, the given fixture topics, no apps),
// with the network blocked (any request throws); its latest daily data saved hoursAgo hours ago (and some a day before
// that); state: its data/topics-state.json (without one every topic waits for its first run). until: a run that gets
// past the rule goes on to its requests, so it is stopped once what it wrote to GITHUB_OUTPUT matches this. Returns the
// run (status null when stopped), what it wrote to GITHUB_OUTPUT and whether it changed any file.
async function collectRun(topics, hoursAgo, extraEnv, { state = null, until = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collect-run-'));
  try {
    for (const d of ['scripts', 'topics', 'data', 'gh']) fs.mkdirSync(path.join(dir, d));
    for (const f of fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => x.endsWith('.mjs') && !x.includes('.test.'))) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f));
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
    for (const [t, change] of Object.entries(topics)) {
      const topic = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/topics', `${t}.json`), 'utf8'));
      fs.writeFileSync(path.join(dir, 'topics', `${t}.json`), JSON.stringify({ ...topic, ...change }));
    }
    fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(dir, 'config.json'));
    fs.writeFileSync(path.join(dir, 'data/apps.json'), '{}');
    fs.writeFileSync(path.join(dir, 'data/history.json'), JSON.stringify({ snaps: [Date.now() - (hoursAgo + 25) * H, Date.now() - hoursAgo * H], apps: {} }));
    if (state) fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify(state));
    const outFile = path.join(dir, 'gh/output');
    fs.writeFileSync(outFile, '');
    const tree = () => {
      const all = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.name === 'node_modules' || p === outFile) continue;
          if (e.isDirectory()) walk(p);
          else all.push([path.relative(dir, p), fs.readFileSync(p, 'utf8')]);
        }
      };
      walk(dir);
      return all.sort();
    };
    const before = tree();
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|BACKUP_|FULL_RUN$)/.test(k)));
    const noNet = `data:text/javascript,${encodeURIComponent(
      "import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls'; import dns from 'node:dns'; import { syncBuiltinESMExports } from 'node:module';" +
        "const no = () => { throw new Error('no network in this test'); };" +
        'http.request = http.get = https.request = https.get = net.connect = net.createConnection = tls.connect = dns.lookup = no; syncBuiltinESMExports();'
    )}`;
    const child = spawn(process.execPath, ['--import', noNet, path.join(dir, 'scripts/collect.mjs')], { env: { ...env, ...extraEnv, GITHUB_OUTPUT: outFile, GITHUB_EVENT_NAME: 'schedule' } });
    const r = { status: null, stdout: '', stderr: '' };
    child.stdout.on('data', (d) => (r.stdout += d));
    child.stderr.on('data', (d) => (r.stderr += d));
    let ended = false;
    const closed = new Promise((res) => child.on('close', (code) => res((ended = true, code))));
    let stopped = false;
    for (const end = Date.now() + 30000; !ended; await new Promise((res) => setTimeout(res, 50))) {
      if ((until && until.test(fs.readFileSync(outFile, 'utf8'))) || Date.now() > end) {
        stopped = true;
        child.kill('SIGKILL');
        break;
      }
    }
    const code = await closed;
    if (!stopped) r.status = code;
    return { r, stopped, output: fs.readFileSync(outFile, 'utf8'), unchanged: JSON.stringify(tree()) === JSON.stringify(before) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('collect.mjs: a run with daily data saved within BACKUP_HOURS stops at once and writes nothing', async () => {
  for (const [extra, hours] of [[{ BACKUP_HOURS: '24' }, 24], [{ BACKUP_HOURS: '12' }, 12], [{ BACKUP_RUN: 'true' }, 12]]) {
    const { r, output, unchanged } = await collectRun({ gallery: {}, calendar: {} }, 5, extra);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, new RegExp(`Daily data was saved 5\\.0 hours ago \\(less than ${hours}\\), so collection is skipped\\.`));
    assert.equal(output, '');
    assert.ok(unchanged);
  }
  // the 22:17 run's rule: 2 hours
  const { r, output, unchanged } = await collectRun({ gallery: {} }, 1, { BACKUP_HOURS: '2' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Daily data was saved 1\.0 hours ago \(less than 2\), so collection is skipped\./);
  assert.ok(output === '' && unchanged);
});

test('collect.mjs: a run that collects first tells the workflow it tried and how old the daily data is; the 22:17 run also collects for a topic\'s first run', async () => {
  // gallery tracked daily for 40 days; a topic not in data/topics-state.json waits for its first daily run
  const state = { gallery: { start: Date.now() - 40 * DAY, baseAt: Date.now() - 40 * DAY } };
  const stop = /ago=-?\d+\n/;
  // a quick pass that takes over (no daily data for 30.5 hours): whole hours, before its first request
  {
    const { r, stopped, output } = await collectRun({ gallery: {} }, 30.5, { BACKUP_HOURS: '24', FULL_RUN: 'false' }, { state, until: stop });
    assert.ok(stopped, r.stderr + r.stdout);
    assert.equal(output, 'tried=true\nago=30\n');
  }
  // the 22:17 run (its time 10 minutes ago here), half an hour after a run that collected: it skips ...
  const hhmm = new Date(Date.now() - 10 * MIN).toISOString().slice(11, 16);
  const full = { BACKUP_HOURS: '2', BACKUP_AT: hhmm, FULL_RUN: 'true' };
  {
    const { r, output, unchanged } = await collectRun({ gallery: {} }, 0.5, full, { state });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Daily data was saved 0\.5 hours ago \(less than 2\.2\), so collection is skipped\./);
    assert.ok(output === '' && unchanged);
  }
  // ... unless a topic waits for its first daily run (calendar, switched to daily from the page since then)
  {
    const { r, stopped, output } = await collectRun({ gallery: {}, calendar: {} }, 0.5, full, { state, until: stop });
    assert.ok(stopped, r.stderr + r.stdout);
    assert.equal(output, 'tried=true\nago=0\n');
  }
  // the quick passes and the 04:17 run leave such a topic to the 22:17 run
  for (const hours of ['24', '12']) {
    const { r, output, unchanged } = await collectRun({ gallery: {}, calendar: {} }, 5, { BACKUP_HOURS: hours, FULL_RUN: 'false' }, { state });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, new RegExp(`Daily data was saved 5\\.0 hours ago \\(less than ${hours}\\), so collection is skipped\\.`));
    assert.ok(output === '' && unchanged);
  }
});

test('collect.mjs: with no topic tracked daily there is nothing to collect, and that is no failure', async () => {
  // every topic one-time (or switched off): the run goes on with its quick pass (and is not marked failed)
  for (const extra of [{ BACKUP_HOURS: 'none' }, { BACKUP_HOURS: '24' }, {}]) {
    const { r, output, unchanged } = await collectRun({ gallery: { track: 'once' }, calendar: { on: false } }, 30, extra);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /::notice::No topic is tracked daily/);
    assert.ok(output === '' && unchanged);
  }
});

test('daily.yml: the time caps end every run well inside the job and step limits, also after "too many requests"', () => {
  const job = Number(YML.match(/^ {4}timeout-minutes: (\d+)$/m)[1]);
  const quickStep = Number(line(step('Quick pass (new apps, install counts)'), 'timeout-minutes'));
  assert.equal(job, 130);
  const D = cfg.discovery;
  assert.deepEqual([D.listMaxMinutes, D.pageMaxMinutes, cfg.counts.slowEveryHours], [40, 56, 9]);
  // full run: no app page starts after pageMaxMinutes; one in flight may wait out the longest page pause (3 min) and
  // two 30 s tries; reviews take geo.reviews.maxMinutes; then about 2 minutes of setup and 5 of build, save, upload
  const full = D.pageMaxMinutes + 3 + 1 + cfg.geo.reviews.maxMinutes + 1 + 2 + 5;
  assert.ok(full <= job - 15, `${full} min`);
  // the lists end before the pages: no list request starts after listMaxMinutes (the charts and similar apps may run
  // later only by their own floors, 8 and 3 minutes, when the searches before them ran long), and a gate's pauses take
  // at most 1 + 2 + 3 + 4 minutes
  assert.ok(D.listMaxMinutes + 4 + 3 < D.pageMaxMinutes);
  // the extreme (older than this change): every list gate waits out its 4 pauses right at its end, so the searches
  // end at listMaxMinutes - 8 + 10, the charts 8 + 10 and the similar apps 3 + 10 minutes after that: past
  // pageMaxMinutes, no app page is read and the run stops without saving, still inside the job limit
  assert.ok(2 + D.listMaxMinutes - 8 + 10 + 8 + 10 + 3 + 10 + 1 + 5 <= job, 'list gates at their worst');
  // quick pass: discovery stops after quickMaxMinutes (+ a pause of a minute and a request in flight), the counts
  // get 8 more minutes (+ a pause and a request in flight), then the series file
  const q = D.quickMaxMinutes + 2 + 8 + 2 + 1;
  assert.ok(q <= quickStep - 5, `${q} min`);
  assert.ok(2 + q + 5 <= job - 30);
  // a collect that failed (the run goes on with a whole quick pass): late, after the app pages (no reviews then), or
  // at the list gates' worst
  assert.ok(2 + D.pageMaxMinutes + 3 + 1 + 1 + q + 5 <= job - 15, 'failed after the app pages, then a quick pass');
  assert.ok(2 + D.listMaxMinutes - 8 + 10 + 8 + 10 + 3 + 10 + 1 + q + 5 <= job - 10, 'list gates at their worst, then a quick pass');
});

test('texts: the small apps\' counts, the quick pass\'s time limit and removals are described as the code does them', () => {
  const page = fs.readFileSync(path.join(ROOT, 'site/index.html'), 'utf8');
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  // small apps: the full run and then every counts.slowEveryHours (9: the passes of 07:17 and 16:17), 3 times a day
  assert.equal(cfg.counts.slowEveryHours, 9);
  assert.match(page, /apps with fewer than 200 installs a day three times a day/);
  assert.match(readme, /aankdo divas ma tran vaar levay chhe \(moto run ma, ane pachhi dar 9 kalake/);
  assert.ok(!/twice a day/.test(page) && !/divas ma be vaar/.test(readme));
  // the quick pass's stop reason gives its real limit (10 minutes from its start, more after a long discovery)
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/quick.mjs'), 'utf8'), /st\.stop = `time limit \(\$\{Math\.round\(\(stopAt - now\) \/ 60e3\)\} min\)`/);
  // a daily topic's app is removed after 3 daily runs (gone.mjs missStep, 12 hours apart), not 3 of the day's 8 checks
  assert.match(page, /"Removed" after 3 daily runs in a row \(at least 12 hours apart\) without it in any country/);
  assert.ok(!/3 checks in a row without it/.test(page));
  // the full run's measured time (requests.mjs: 35 minutes on 19 Dec 2026), not the older 20-25
  assert.ok(!/~20–25 minute/.test(readme));
});
