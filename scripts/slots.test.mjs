// Rotating searches spread over the day's runs (scripts/slots.mjs, discover.mjs searchJobs/listJobs/discover) and the
// schedule in .github/workflows/daily.yml. No network: a stub Google Play client. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { QUICK_GATE, SETTLE_MS, discover, isFixedSearch, isoDate, listEndOf, listJobs, looking, makeGate, markSeen, searchJobs, searchKey, searchYear, settleMs, slotOf, topicStarts } from './discover.mjs';
import { QUICK_PASSES } from './requests.mjs';
import { QUICK_MAX_GROUPS, SLOTS_FILE, TURN0, catchUpGroups, pickGroups, runGroups, searchSlots, slotCfg, slotLooks, slotParts, slotSince, slotTimes, slotsAfter, slotsText, turnOf } from './slots.mjs';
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
  assert.ok(searchJobs(t, cfg, { sug: s, year: 2027, groups: 8, fixed: false }).every((j) => !isFixedSearch(j) && j.grp === slotOf(j, 8)));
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

test('quick gate: one request at a time, 0.6 s apart, one 1-minute pause, then it stops; quick.mjs uses it', async () => {
  assert.deepEqual({ ...QUICK_GATE }, { n: 1, gapMs: 600, pauses: 1, pauseMs: 60000 });
  assert.equal(cfg.discovery.quickMaxMinutes, 10);
  const src = fs.readFileSync(path.join(ROOT, 'scripts/quick.mjs'), 'utf8');
  assert.match(src, /gate: makeGate\(QUICK_GATE\)/);
  assert.match(src, /extra: slots\.quickJobs\(started\)/);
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
  assert.match(src, /if \(disc \|\| appsChanged\) fs\.writeFileSync\(P\('data\/apps\.json'\)/);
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
  // On the mock clock: the quick gate, 10 minutes, a 0.37 s answer; the fixed lists of the 3 topics, then 600
  // rotating searches (more than fit). busyAt: list requests that answer "too many requests"; candEvery: every n-th
  // rotating search brings a new candidate (an older app under minInstallsOld: judged, not added).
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
    return mockClock(t, T0, async () => ({ asked, r: await discover({ cfg, topics: TOPICS, apps: {}, seen: { v: 1, apps: {} }, extra, client, gate: makeGate(QUICK_GATE), now: T0, deadline: T0 + 10 * MIN }) }));
  };
  const fixed = listJobs(TOPICS, cfg).length;
  assert.ok(fixed > 150 && fixed < 300, String(fixed));
  // no candidates: list requests until a minute before the deadline (60% stopped them at 6 minutes before)
  const a = await pass();
  assert.equal(a.r.disc.cut, 'lists');
  assert.ok(a.asked.at(-1) > 8.5 * MIN && a.asked.at(-1) <= 9 * MIN, `${a.asked.at(-1) / MIN} min`);
  assert.ok(a.r.disc.lists.rot.req > 250, JSON.stringify(a.r.disc.lists.rot));
  // one "too many requests" at the 230th list request: a minute's pause, slower for a while, then on to 9 minutes
  const b = await pass([230]);
  assert.equal(b.r.disc.stop, null);
  assert.ok(b.asked.at(-1) > 8.5 * MIN, `${b.asked.at(-1) / MIN} min`);
  assert.ok(b.r.disc.lists.rot.req > 150, JSON.stringify(b.r.disc.lists.rot));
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
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/collect.mjs'), 'utf8'), /for \(const \[t, jobs\] of slots\.order\(topicJobs\)\) \{/);
});

// ---- .github/workflows/daily.yml (read as text: no YAML library)
const YML = fs.readFileSync(path.join(ROOT, '.github/workflows/daily.yml'), 'utf8');
// A GitHub expression of contexts, string literals, ==, !=, &&, || and ! -> its value for one event.
function ghExpr(expr, ctx) {
  const e = expr.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1').trim();
  const js = e
    .replace(/github\.event\.schedule/g, 'ctx.schedule')
    .replace(/github\.event_name/g, 'ctx.event_name')
    .replace(/steps\.collect\.outputs\.collected/g, 'ctx.collected')
    .replace(/==/g, '===')
    .replace(/!=/g, '!==');
  assert.match(js.replace(/'[^']*'/g, "''"), /^[\sctx.a-z_|&!=()'']+$/, `unexpected expression: ${expr}`);
  return Boolean(new Function('ctx', `return (${js});`)(ctx));
}
const step = (name) => {
  const i = YML.indexOf(`- name: ${name}`);
  assert.ok(i > 0, name);
  return YML.slice(i, YML.indexOf('\n      - ', i + 1));
};
const line = (text, key) => text.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm'))?.[1];

test('daily.yml: every cron maps to the right run (full run, backup, quick pass), push and by hand collect', () => {
  const crons = [...YML.matchAll(/^\s*- cron: '([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(crons, ['17 22 * * *', '17 4 * * *', '17 1,7,10,13,16,19 * * *']);
  const collect = step("Collect today's data from Google Play");
  const ifCollect = line(collect, 'if');
  const backup = line(collect, 'BACKUP_RUN');
  const events = [
    ...crons.map((c) => ({ event_name: 'schedule', schedule: c })),
    { event_name: 'push' },
    { event_name: 'workflow_dispatch' },
  ];
  const got = events.map((ev) => [ev.schedule || ev.event_name, ghExpr(ifCollect, ev), ghExpr(backup, ev)]);
  assert.deepEqual(got, [
    ['17 22 * * *', true, false], // the full run
    ['17 4 * * *', true, true], // quick pass + backup of the full run (collects only without daily data in 12 hours)
    ['17 1,7,10,13,16,19 * * *', false, false], // quick passes only
    ['push', true, false],
    ['workflow_dispatch', true, false],
  ]);
  // every 3 hours at :17: the full run and 7 quick passes a day (requests.mjs QUICK_PASSES), one rotating search
  // group each (config.json discovery.searchGroups)
  const hours = crons.flatMap((c) => c.split(' ')[1].split(',').map(Number)).sort((a, b) => a - b);
  assert.deepEqual(hours, [1, 4, 7, 10, 13, 16, 19, 22]);
  assert.ok(crons.every((c) => c.startsWith('17 ') && c.endsWith(' * * *')));
  assert.equal(hours.length, QUICK_PASSES + 1);
  assert.equal(hours.length, cfg.discovery.searchGroups * cfg.discovery.searchRotateDays);
  // each run 17 minutes after the turn of its own group began (scripts/slots.mjs TURN0: 01:00 UTC, then every 3 hours)
  const sc = slotCfg(cfg);
  hours.forEach((h, g) => assert.equal(turnOf(g, sc, h * H + 17 * MIN), h * H));
  // the quick pass runs after every collect step (skipped or not); after a run that collected it skips discovery
  const quick = step('Quick pass (new apps, install counts)');
  assert.match(line(quick, 'if'), /steps\.collect\.outcome == 'skipped'/);
  assert.equal(ghExpr(line(quick, 'AFTER_COLLECT'), { collected: 'true' }), true);
  assert.equal(ghExpr(line(quick, 'QUICK_SKIP'), { event_name: 'schedule', collected: undefined }), false);
  // no comment or condition still names an old cron
  assert.ok(!/10,16|every 6 hours/.test(YML));
});

test('daily.yml: the time caps end every run well inside the job and step limits, also after "too many requests"', () => {
  const job = Number(YML.match(/^ {4}timeout-minutes: (\d+)$/m)[1]);
  const quickStep = Number(line(step('Quick pass (new apps, install counts)'), 'timeout-minutes'));
  assert.equal(job, 90);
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
