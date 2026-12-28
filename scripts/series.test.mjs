// Long-term daily installs (scripts/series.mjs, data/series.json) from Google's count updates in data/ticks.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { awayMap, dateOf, dayNum, H_FILES, hFileOf, isShallow, KEEP_LEFT_DAYS, dailyNow, dayNow, newSeries, readSeries, recordAll, recordApp, replaySeries, serialize, shardOf, shownDays, updateSeriesFile } from './series.mjs';
import { addCheck, countDue, dailyOf, DAY, newTicks, observe, prune } from './ticks.mjs';
import { foundStep, missStep, quickMiss, removedDue } from './gone.mjs';

const H = 3600e3;
// 18 Dec 2026 00:00 UTC; times below are hours after it
const D0 = Date.UTC(2026, 11, 18);
const at = (h) => D0 + h * H;
// ticks of one app 'x' from [[hour, count], ...]
function ticksOf(seen, t = newTicks()) {
  for (const [h, v] of seen) observe(t, 'x', at(h), v);
  return t;
}
const rec = (s) => s.apps.x;
const day = (n) => dateOf(dayNum('2026-12-18') + n);

test('series: daily updates -> one value per UTC day, the day of the estimated update time', () => {
  // checks every 6 hours from 05:00 UTC; Google updates at ~13:00 UTC each day: +1000, +1200, +900
  const t = ticksOf([[5, 100], [11, 100], [17, 1100], [23, 1100], [29, 1100], [35, 1100], [41, 2300], [47, 2300], [53, 2300], [59, 2300], [65, 3200], [71, 3200]]);
  const s = newSeries();
  assert.equal(recordApp(s, 'x', t.apps.x), true);
  assert.deepEqual(rec(s), { d0: '2026-12-18', v: [1000, 1200, 900], s: at(5), c: [at(65), at(62), 1, 3200, 900] });
  assert.deepEqual(hFileOf('x', rec(s)), { id: 'x', d0: '2026-12-18', v: [1000, 1200, 900], since: at(5), upd: at(62) });
  // the last value is the same as the page's d1 (ticks.mjs dailyOf)
  assert.equal(dailyOf(t.apps.x, at(71)).d1, 900);
});

test('series: reading the same counts again (re-run, next pass) adds nothing; new counts are appended', () => {
  const t = ticksOf([[5, 100], [11, 100], [17, 1100], [23, 1100]]);
  const s = newSeries();
  recordAll(s, t);
  const once = serialize(s);
  assert.deepEqual(recordAll(s, t), { added: 0, dropped: 0 });
  // a later check that sees the same count only moves its last-seen time
  observe(t, 'x', at(29), 1100);
  assert.equal(recordApp(s, 'x', t.apps.x), false);
  assert.equal(serialize(s), once);
  // the next day's update is appended
  observe(t, 'x', at(41), 2100);
  assert.equal(recordApp(s, 'x', t.apps.x), true);
  assert.deepEqual(rec(s).v, [1000, 1000]);
  // recorded step by step after every check, or once at the end (the backfill): the same series
  const all = [[5, 100], [11, 100], [17, 1100], [23, 1100], [29, 1100], [41, 2100], [47, 2100], [89, 4100], [95, 4600], [101, 4600]];
  const step = newSeries();
  const tk = newTicks();
  for (const x of all) {
    ticksOf([x], tk);
    recordAll(step, tk);
  }
  const back = newSeries();
  recordAll(back, ticksOf(all));
  assert.equal(serialize(step), serialize(back));
});

test('series: a step that covers 2 or 3 days is spread evenly over them and listed in "a"', () => {
  // updates seen at ~13:00 on day 0, then day 2 (Google skipped day 1: +2000), then day 5 (+3001 over 3 days)
  const t = ticksOf([[11, 100], [17, 1100], [59, 1100], [65, 3100], [131, 3100], [137, 6101], [140, 6101]]);
  const s = newSeries();
  recordAll(s, t);
  assert.deepEqual(rec(s).v, [1000, 1000, 1000, 1000, 1000, 1001]);
  assert.deepEqual(rec(s).a, [1, 2, 3, 4, 5]);
  assert.equal(rec(s).d0, '2026-12-18');
  assert.deepEqual(rec(s).c.slice(1, 3), [at(134), 3]);
  // "r": where each shared step starts and how long it is (the two steps hold the same share: the values alone cannot
  // tell them apart)
  assert.deepEqual(rec(s).r, [[1, 2], [3, 3]]);
  // the h file lists the averaged days and the steps the same way
  assert.deepEqual(hFileOf('x', rec(s)).a, [1, 2, 3, 4, 5]);
  assert.deepEqual(hFileOf('x', rec(s)).r, [[1, 2], [3, 3]]);
  // a day without an update between two one-day steps stays null (no data), not 0
  const gap = ticksOf([[11, 100], [17, 1100], [23, 1100], [36, 1100], [42, 2100]]); // 14:00 day 0, 15:00 day 1 (26 h)
  const g = newSeries();
  recordAll(g, gap);
  assert.deepEqual(rec(g).v, [1000, 1000]);
  assert.equal(rec(g).a, undefined);
  assert.equal(rec(g).r, undefined);
  assert.equal('r' in hFileOf('x', rec(g)), false);
});

test('series: the first step counts as one day (or the whole days since tracking started)', () => {
  // tracking starts 05:00, Google updates by 17:00: one day
  const s = newSeries();
  recordAll(s, ticksOf([[5, 50000], [11, 50000], [17, 53000], [23, 53000]]));
  assert.deepEqual(rec(s).v, [3000]);
  assert.equal(rec(s).a, undefined);
  // tracking starts at 05:00 on day 0, no change for 2 days, then +3000 at ~13:00 on day 2: two whole days
  const s2 = newSeries();
  recordAll(s2, ticksOf([[5, 50000], [29, 50000], [53, 50000], [59, 50000], [65, 53000]]));
  assert.deepEqual(rec(s2).v, [1500, 1500]);
  assert.equal(rec(s2).d0, day(1));
  assert.deepEqual(rec(s2).a, [0, 1]);
  assert.deepEqual(rec(s2).r, [[0, 2]]);
  // as the page's d1 for the same first update
  assert.equal(dailyOf(ticksOf([[5, 50000], [29, 50000], [53, 50000], [59, 50000], [65, 53000]]).apps.x, at(65)).d1, 1500);
});

test('series: an update in two steps is one update, also when its second step comes in a later run', () => {
  // day 0: +1000; day 2 (2-day step): +3224 at ~13:00, then +62 three hours later, seen by the next pass
  const t = ticksOf([[11, 100], [17, 1100], [59, 1100], [65, 4324]]);
  const s = newSeries();
  recordAll(s, t);
  assert.deepEqual(rec(s).v, [1000, 1612, 1612]);
  observe(t, 'x', at(71), 4386);
  recordAll(s, t);
  assert.deepEqual(rec(s).v, [1000, 1643, 1643]); // 3286 over the same two days
  assert.deepEqual(rec(s).a, [1, 2]);
  assert.deepEqual(rec(s).r, [[1, 2]]); // one step (its second part has the same days)
  assert.equal(rec(s).c[1], at(62)); // the update keeps its first step's time
  // the same counts seen in one go give the same series
  const once = newSeries();
  recordAll(once, ticksOf([[11, 100], [17, 1100], [59, 1100], [65, 4324], [71, 4386]]));
  assert.equal(serialize(once), serialize(s));
});

test('series: a count Google lowers adds nothing, and the way back up is not counted twice', () => {
  const s = newSeries();
  recordAll(s, ticksOf([[11, 1000], [17, 2000], [41, 1900], [65, 2000], [89, 2500]]));
  // day 0 +1000; day 1 lowered (an update with 0); day 2 back to 2000 (0); day 3 +500
  assert.deepEqual(rec(s).v, [1000, 0, 0, 500]);
  assert.equal(rec(s).c[3], 2500);
});

test('series: a lowering that lasts: growth is counted from the lower count, as the daily number (card) does', () => {
  // +5,000 a day (Google updates at ~13:00); on day 3 Google lowers the count by 20,000 for good
  const seen = [[5, 100000]];
  let n = 100000;
  for (let d = 0; d < 10; d++) {
    n += 5000 - (d === 3 ? 20000 : 0);
    seen.push([24 * d + 17, n], [24 * d + 23, n]);
  }
  const t = ticksOf(seen);
  const s = newSeries();
  recordAll(s, t);
  assert.deepEqual(rec(s).v, [5000, 5000, 5000, 0, 5000, 5000, 5000, 5000, 5000, 5000]);
  assert.equal(rec(s).a, undefined);
  // the card on each day (dailyOf at that day's last check) says the same
  for (let d = 0; d < 10; d++) {
    const tk = newTicks();
    for (const [h, v] of seen.filter(([h]) => h <= 24 * d + 23)) observe(tk, 'x', at(h), v);
    assert.equal(dailyOf(tk.apps.x, at(24 * d + 23)).d1, rec(s).v[d], `day ${d}`);
  }
  // a lowering that is undone (the count goes back up to exactly the highest one), also when the lower count was seen
  // at two checks 12 hours apart: the way back up is not counted
  const f = newSeries();
  recordAll(f, ticksOf([[11, 1000], [17, 2000], [41, 1900], [53, 1900], [65, 2000], [89, 2500]]));
  assert.deepEqual(rec(f).v, [1000, 0, 0, 500]);
  // a lowering and new growth in one update (two steps within 8 hours) count as that update's change, like the card
  const m = newSeries();
  const mt = ticksOf([[11, 1000], [17, 2000], [35, 2000], [41, 1900], [44, 2300], [47, 2300]]);
  recordAll(m, mt);
  assert.deepEqual(rec(m).v, [1000, 300]);
  assert.equal(dailyOf(mt.apps.x, at(47)).d1, 300);
});

test('series: an app back on Google Play after days away gets no installs on the days it was away', () => {
  // +1,000 a day (Google updates at ~13:00); not on Google Play from day 2 to day 6 (no installs, no count); checks at
  // 05, 11 and 17 (quick passes) and 23 (daily run) UTC, as collect.mjs and quick.mjs run them
  const off = (t) => t >= at(48) && t < at(168);
  const t = newTicks();
  const s = newSeries();
  const a = {};
  let n = 100000;
  const cards = {};
  for (let d = 0; d < 10; d++) {
    for (const h of [5, 11, 17, 23]) {
      const now = at(24 * d + h);
      if (h === 17 && !off(at(24 * d + 13))) n += 1000;
      if (off(now)) {
        if (h === 23) missStep(a, now, dateOf(Math.floor(now / DAY)));
        else quickMiss(a, now);
      } else {
        observe(t, 'x', now, n);
        foundStep(a);
      }
      recordAll(s, t, { away: awayMap({ x: a }) });
      prune(t, now);
      if (d >= 7) cards[`${d}/${h}`] = dailyOf(t.apps.x, now, true, a.away)?.d1 ?? null;
    }
  }
  assert.deepEqual(rec(s).v, [1000, 1000, null, null, null, null, null, 1000, 1000, 1000]);
  assert.equal(rec(s).a, undefined);
  assert.deepEqual(a.away, [[at(53), at(167)]]); // first miss (quick pass, day 2 05:00) to the last one (day 6 23:00)
  // the morning it is back, before Google's first update: no number (not 0); then a day of installs
  assert.equal(cards['7/5'], null);
  assert.equal(cards['7/11'], null);
  assert.equal(cards['7/23'], 1000);
  assert.equal(cards['9/23'], 1000);
  // the page's history file marks the days it was away
  assert.deepEqual(hFileOf('x', rec(s), a.away).away, [['2026-12-20', '2026-12-24']]);
  assert.equal(hFileOf('x', rec(s)).away, undefined);
  // without the away record (the old rule) its first step was spread over all the days since its last update
  const old = newSeries();
  recordAll(old, t);
  const o = newSeries();
  const t2 = newTicks();
  for (const [f, v, l] of t.apps.x) {
    observe(t2, 'x', f, v);
    observe(t2, 'x', l, v);
  }
  recordAll(o, t2);
  assert.notDeepEqual(rec(o).v.slice(2, 7), [null, null, null, null, null]);
});

test('series: a removed app checked again weekly that comes back: its step goes to the days since its last miss', () => {
  // missing from day 2 to day 61 (removed after 3 daily runs, checked every daily run for 30 days, then weekly); back
  // on day 62, seen again by the weekly check of day 68
  const D = { removedCheckDays: 30, removedCheckEveryDays: 7 };
  const off = (t) => t >= at(48) && t < at(24 * 62);
  const t = newTicks();
  const s = newSeries();
  const a = {};
  let n = 100000;
  let back = null;
  const cards = [];
  for (let d = 0; d < 75; d++) {
    for (const h of [5, 11, 17, 23]) {
      const now = at(24 * d + h);
      if (h === 17 && !off(at(24 * d + 13))) n += 1000;
      const daily = h === 23;
      // removed apps are not in the quick passes; daily runs check them while removedDue
      if (!a.removed || (daily && removedDue(a, now, D))) {
        if (off(now)) {
          if (daily) missStep(a, now, dateOf(Math.floor(now / DAY)));
        } else {
          if (a.missAt != null && back == null) back = now;
          observe(t, 'x', now, n);
          foundStep(a);
        }
      }
      recordAll(s, t, { away: awayMap({ x: a }) });
      prune(t, now);
      if (back != null && daily && cards.length < 3) cards.push(dailyOf(t.apps.x, now, true, a.away)?.d1 ?? null);
    }
  }
  assert.equal(back, at(24 * 68 + 23));
  const r = rec(s);
  const i0 = dayNum(dateOf(Math.floor(at(24 * 62) / DAY))) - dayNum(r.d0);
  // nothing on the days it was away; the week from its return to the check that found it: 1,000 a day (averaged)
  assert.ok(r.v.slice(2, i0).every((x) => x === null));
  assert.deepEqual(r.v.slice(i0, i0 + 7), [1000, 1000, 1000, 1000, 1000, 1000, 1000]);
  assert.deepEqual(r.a, [i0, i0 + 1, i0 + 2, i0 + 3, i0 + 4, i0 + 5, i0 + 6]);
  assert.deepEqual(cards, [1000, 1000, 1000]);
});

test('series: older count rows dropped from data/ticks.json (10 days) change nothing; an app whose rows were all dropped (it left and came back) shares its growth in between evenly over those days', () => {
  const t = newTicks();
  const s = newSeries();
  for (let d = 0; d < 30; d++) {
    observe(t, 'x', at(24 * d + 11), 1000 + 100 * d);
    observe(t, 'x', at(24 * d + 17), 1100 + 100 * d);
    recordAll(s, t);
    prune(t, at(24 * d + 17));
  }
  assert.equal(t.apps.x.length < 30, true);
  assert.equal(rec(s).v.length, 30);
  assert.ok(rec(s).v.every((x) => x === 100));
  // the app left data/apps.json (its ticks were dropped) and comes back 6 days later with 46,000 more installs: the
  // step is shared over the whole days from its last update (day 29, ~14:00) to the first check that saw its new count
  // (day 35, 05:00), as lighter (averaged) days; Google's count is exact, the days are not
  delete t.apps.x;
  assert.equal(rec(s).c[3], 4000);
  observe(t, 'x', at(24 * 35 + 5), 50000);
  assert.equal(recordApp(s, 'x', t.apps.x), true);
  assert.deepEqual(rec(s).v.slice(29), [100, 7666, 7666, 7667, 7667, 7667, 7667]);
  assert.deepEqual(rec(s).c, [at(24 * 35 + 5), at(24 * 35 + 5), 6, 50000, 46000]);
  assert.deepEqual(rec(s).r, [[30, 6]]);
  // the same rows again add nothing
  assert.equal(recordApp(s, 'x', t.apps.x), false);
  // its next update (a day later) is a day of its own
  observe(t, 'x', at(24 * 36 + 17), 50100);
  recordAll(s, t);
  const r = rec(s);
  assert.equal(r.v.length, 37);
  assert.deepEqual(r.v.slice(29), [100, 7666, 7666, 7667, 7667, 7667, 7667, 100]);
  assert.deepEqual(r.a, [30, 31, 32, 33, 34, 35]);
  assert.equal(r.v.reduce((x, y) => x + (y ?? 0), 0), 50100 - 1000); // every install since tracking began, once
  assert.equal(r.s, at(11)); // tracking start stays the first one
  // a count lower than its last one (Google lowered it while the app was away): starts again from it
  const s2 = newSeries();
  recordAll(s2, ticksOf([[11, 1000], [17, 1100], [35, 1200]]));
  const t2 = ticksOf([[24 * 20 + 5, 900], [24 * 20 + 17, 950]]);
  recordAll(s2, t2);
  assert.deepEqual(rec(s2).v.slice(0, 2), [100, 100]);
  assert.deepEqual(rec(s2).v.slice(2), [...Array(18).fill(null), 50]);
  assert.deepEqual(rec(s2).c.slice(2), [1, 950, 50]);
  // the same count as its last one: no step; its next update counts its days from its update before
  const s3 = newSeries();
  recordAll(s3, ticksOf([[11, 1000], [17, 1100]]));
  recordAll(s3, ticksOf([[24 * 3 + 5, 1100], [24 * 3 + 17, 1400]]));
  assert.deepEqual(rec(s3).v, [100, 100, 100, 100]);
  assert.deepEqual(rec(s3).a, [1, 2, 3]);
});

test('series: apps that left data/apps.json are kept until their last value is 90 days old', () => {
  const s = newSeries();
  recordAll(s, ticksOf([[11, 100], [17, 1100]]));
  s.apps.y = { ...rec(s) };
  const last = at(17);
  assert.deepEqual(recordAll(s, newTicks(), { keepIds: new Set(['y']), now: last + (KEEP_LEFT_DAYS - 1) * DAY }), { added: 0, dropped: 0 });
  assert.ok(s.apps.x);
  assert.deepEqual(recordAll(s, newTicks(), { keepIds: new Set(['y']), now: last + (KEEP_LEFT_DAYS + 1) * DAY }), { added: 0, dropped: 1 });
  assert.equal(s.apps.x, undefined);
  assert.ok(s.apps.y); // still in data/apps.json: never dropped
});

test('series: UTC day boundaries', () => {
  // estimated update at 23:30 UTC on day 0 and at 00:30 UTC on day 2 (25 hours later: one day)
  const s = newSeries();
  recordAll(s, ticksOf([[22, 100], [23, 100], [24, 1100], [48, 1100], [49, 2100]]));
  assert.deepEqual(rec(s).v, [1000, null, 1000]);
  assert.equal(rec(s).d0, '2026-12-18');
});

test('series file: stable text (one app per line, ids sorted), read back, damaged files are not overwritten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-'));
  try {
    const file = path.join(dir, 'series.json');
    const t = newTicks();
    for (const id of ['b.app', 'a.app', 'c.app']) {
      observe(t, id, at(11), 100);
      observe(t, id, at(17), 1100 + id.charCodeAt(0));
    }
    assert.deepEqual(updateSeriesFile(file, t), { added: 3, dropped: 0 });
    const text = fs.readFileSync(file, 'utf8');
    assert.deepEqual(text.split('\n').map((l) => l.slice(0, 9)), ['{"v":1,"a', '"a.app":{', '"b.app":{', '"c.app":{', '}}', '']);
    assert.deepEqual(readSeries(file), JSON.parse(text));
    const mtime = fs.statSync(file).mtimeMs;
    assert.deepEqual(updateSeriesFile(file, t), { added: 0, dropped: 0 });
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    assert.equal(fs.statSync(file).mtimeMs, mtime); // not rewritten
    // damaged: a warning, the file stays as it is
    fs.writeFileSync(file, '{"v":1,"apps":{"a.app":{"d0":');
    const logs = [];
    assert.equal(updateSeriesFile(file, t, { log: (x) => logs.push(x) }), null);
    assert.match(logs[0], /::warning::.*series\.json not updated/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"v":1,"apps":{"a.app":{"d0":');
    assert.throws(() => readSeries(file));
    // a missing file is a new series
    assert.deepEqual(readSeries(path.join(dir, 'none.json')), newSeries());
    assert.equal(serialize(newSeries()), '{"v":1,"apps":{}}\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('series: backfill of the real data/ticks.json (18-19 Dec 2026), twice gives the same file', () => {
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const f = path.join(ROOT, 'data/ticks.json');
  if (!fs.existsSync(f)) return;
  const ticks = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = newSeries();
  recordAll(s, ticks);
  const text = serialize(s);
  recordAll(s, ticks);
  assert.equal(serialize(s), text);
  // every value is a whole number >= 0; every step of every app is in the series exactly once (a count that went down
  // meanwhile, for a while or for good: never less than the growth to the newest count, never more than all its steps up)
  for (const [id, r] of Object.entries(s.apps)) {
    assert.ok(r.v.every((x) => x === null || (Number.isInteger(x) && x >= 0)), id);
    const counts = ticks.apps[id].map((x) => x[1]);
    const total = r.v.reduce((a, x) => a + (x || 0), 0);
    const ups = counts.slice(1).map((x, i) => Math.max(0, x - counts[i]));
    const all = ups.reduce((a, x) => a + x, 0);
    if (counts.every((x, i) => !i || x > counts[i - 1])) assert.equal(total, all, id);
    else assert.ok(total >= counts.at(-1) - counts[0] && total <= all, `${id}: ${total} of ${all}`);
  }
  const p = s.apps['com.google.android.apps.photos'];
  if (p && ticks.apps['com.google.android.apps.photos'].length === 2) assert.deepEqual(p.v, [18648]);
});

test('series: replay of every committed version of data/ticks.json = the store the collector keeps; a late first fill loses days', () => {
  // 30 days of daily updates (+100 at ~13:00), checked 4 times a day; data/ticks.json is committed after every check
  // and keeps its last 10 days only
  const t = newTicks();
  const live = newSeries();
  const versions = [];
  for (let d = 0; d < 30; d++) {
    for (const h of [5, 11, 17, 23]) {
      observe(t, 'x', at(24 * d + h), 1000 + 100 * d + (h >= 17 ? 100 : 0));
      observe(t, 'y', at(24 * d + h), 5000 + 7 * d);
      recordAll(live, t);
      prune(t, at(24 * d + h));
      versions.push(JSON.parse(JSON.stringify(t)));
    }
  }
  assert.equal(serialize(replaySeries(versions, { keepIds: new Set(['x', 'y']) })), serialize(live));
  // an app no longer in data/apps.json (y) keeps its series until its last value is KEEP_LEFT_DAYS old, as in the
  // collector's runs (it can come back to its topic and go on with its chart)
  assert.deepEqual(Object.keys(replaySeries(versions, { keepIds: new Set(['x']) }).apps), ['x', 'y']);
  assert.deepEqual(Object.keys(replaySeries(versions, { keepIds: new Set(['x']), now: at(24 * 29 + 23) + (KEEP_LEFT_DAYS + 1) * DAY }).apps), ['x']);
  // only the latest version (a first fill made long after the counts began): the first 20 days are missing
  const late = replaySeries([versions.at(-1)]);
  assert.ok(late.apps.x.v.length < 12);
  // and an older file then committed (its count rows are no longer in data/ticks.json): the growth in between is one
  // shared step per app (no installs lost; the exact days come back with --replay), with a warning
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-'));
  try {
    const file = path.join(dir, 'series.json');
    const ids = Array.from({ length: 6 }, (_, i) => `a${i}`);
    const t0 = newTicks();
    for (const id of ids) for (const h of [5, 17, 29]) observe(t0, id, at(h), 1000 + h);
    updateSeriesFile(file, t0);
    const later = newTicks();
    for (const id of ids) for (const h of [24 * 20 + 5, 24 * 20 + 17]) observe(later, id, at(h), 3000 + h);
    const logs = [];
    const r = updateSeriesFile(file, later, { log: (x) => logs.push(x) });
    assert.equal(r.restarted, 6);
    assert.match(logs.join('\n'), /::warning::series\.json: 6 of 6 apps had no count rows left after the file's last ones .*shared evenly.*--replay/);
    const a0 = readSeries(file).apps.a0;
    assert.equal(a0.v.reduce((x, y) => x + (y ?? 0), 0), 3000 + 24 * 20 + 17 - 1005); // every install once
    assert.ok(a0.a.length >= 18); // the 19 days in between are shared (lighter) days
    // a normal pass: no warning
    const logs2 = [];
    observe(later, 'a0', at(24 * 21 + 17), 9999);
    assert.equal(updateSeriesFile(file, later, { log: (x) => logs2.push(x) }).restarted, undefined);
    assert.deepEqual(logs2, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


// Checks as collect.mjs and quick.mjs run them: quick passes at 04:20, 10:20 and 16:20 UTC (they leave out apps
// removed from Google Play), the daily run at 22:20 (it checks removed apps too). Google updates the app's count at
// 14:00 UTC every day (+1,000), also while its page is "not found" (off(t)).
const M20 = 20 * 60e3;
// (skip: checks that did not run, e.g. a skipped or failed run)
function awayRun(days, off, skip = () => false) {
  const t = newTicks();
  const s = newSeries();
  const a = {};
  const cards = {};
  for (let d = 0; d < days; d++) {
    for (const h of [4, 10, 16, 22]) {
      const now = at(24 * d + h) + M20;
      if (skip(now)) continue;
      const daily = h === 22;
      if (!a.removed || daily) {
        if (off(now)) {
          if (daily) missStep(a, now, dateOf(Math.floor(now / DAY)));
          else quickMiss(a, now);
        } else {
          observe(t, 'x', now, 100000 + 1000 * Math.floor((now - at(14)) / DAY + 1));
          foundStep(a);
        }
      }
      recordAll(s, t, { away: awayMap({ x: a }) });
      prune(t, now);
      cards[`${d}/${h}`] = { card: dailyOf(t.apps.x, now, true, a.away), c: rec(s) ? [...rec(s).c] : null };
    }
  }
  return { s, a, cards };
}

test('series: an app back on Google Play with a changed count: the change is dated after its last miss, never on a day every check missed it', () => {
  // missing from day 2 04:20 to day 3 04:20 (Google updated its count on day 2 meanwhile), found again by the quick
  // pass of day 3 10:20, before 12:00 UTC (the estimate of 12 hours before that check fell on day 2)
  const { s, a, cards } = awayRun(6, (t) => t >= at(48 + 4) && t < at(72 + 10));
  assert.deepEqual(a.away, [[at(52) + M20, at(76) + M20]]);
  // day 2: no value (the page hatches it); day 3: its return (the day-2 update) and its own update at 14:00 (6 hours
  // later: the same update)
  assert.deepEqual(rec(s).v, [1000, 1000, null, 2000, 1000, 1000]);
  assert.equal(rec(s).a, undefined);
  assert.deepEqual(hFileOf('x', rec(s), a.away).away, [['2026-12-20', '2026-12-21']]);
  // the card at its return: Google's update time after the last miss (between it and the find), the same as the series
  const back = cards['3/10'];
  assert.equal(back.c[1], at(72 + 7) + M20);
  assert.deepEqual([back.card.d1, back.card.at], [1000, back.c[1]]);
  const eve = cards['3/22'];
  assert.deepEqual([eve.card.d1, eve.card.at], [2000, eve.c[1]]);
  assert.equal(cards['5/22'].card.d1, 1000);
});

test('series: an app found again on a later UTC day than its last miss: its change is dated from the next day on, never on the day of that miss', () => {
  // missing from day 2 04:20 to day 4 16:20, the daily run of day 4 (22:20) skipped, found again at day 5 04:20 with
  // +3,000: the middle of 16:20..04:20 (day 4 22:20) is on a day every check missed it
  const run = awayRun(7, (t) => t >= at(48 + 4) && t < at(120 + 4), (t) => t === at(96 + 22) + M20);
  assert.deepEqual(run.a.away, [[at(52) + M20, at(112) + M20]]);
  assert.deepEqual(hFileOf('x', rec(run.s), run.a.away).away, [['2026-12-20', '2026-12-22']]);
  // day 4: no value (the page hatches it); day 5: the return (dated 00:00 UTC) and its own update at 14:00
  assert.deepEqual(rec(run.s).v, [1000, 1000, null, null, null, 4000, 1000]);
  const ret = run.cards['5/4'];
  assert.deepEqual([ret.c[1], ret.card.at, ret.card.d1], [at(120), at(120), 3000]);
  // its last miss at day 2 04:20, then every check failed until day 4 04:20 (found with +2,000): the step (day 3
  // 16:20, 36 hours after the miss) covers day 3 only, not day 2 as well (a 2-day step would put half on day 2)
  const out = awayRun(6, (t) => t >= at(48 + 4) && t < at(96 + 4), (t) => t > at(52) + M20 && t < at(96 + 4));
  assert.deepEqual(out.a.away, [[at(52) + M20, at(52) + M20]]);
  assert.deepEqual(rec(out.s).v, [1000, 1000, null, 2000, 1000, 1000]);
  assert.equal(rec(out.s).a, undefined);
  assert.deepEqual([out.cards['4/4'].c[1], out.cards['4/4'].card.d1], [at(88) + M20, 2000]);
  // missing in the morning, found again the same day: the change on that day (it was on Google Play then)
  const same = awayRun(5, (t) => t >= at(48 + 4) && t < at(48 + 10), (t) => t === at(48 + 10) + M20 || t === at(48 + 16) + M20);
  assert.deepEqual(rec(same.s).v, [1000, 1000, 1000, 1000, 1000]);
});

test('series: an app away for 4 days (removed after 3 daily runs) that comes back with a changed count: nothing on those days, the step on the day it came back', () => {
  // missing from day 2 04:20 on (removed by the daily run of day 4, then only the daily runs check it), back on Google
  // Play on day 6 before 04:00: the daily run of day 6 finds it with +5,000 (Google's updates of days 2 to 6)
  const { s, a, cards } = awayRun(8, (t) => t >= at(48 + 4) && t < at(144 + 4));
  assert.deepEqual(a.away, [[at(52) + M20, at(142) + M20]]);
  assert.equal(a.removed, false);
  assert.deepEqual(hFileOf('x', rec(s), a.away).away, [['2026-12-20', '2026-12-23']]);
  assert.deepEqual(rec(s).v, [1000, 1000, null, null, null, null, 5000, 1000]);
  assert.equal(rec(s).a, undefined);
  const ret = cards['6/22'];
  assert.ok(ret.c[1] > a.away[0][1]);
  assert.deepEqual([ret.card.d1, ret.card.at], [5000, ret.c[1]]);
  const next = cards['7/22'];
  assert.deepEqual([next.card.d1, next.card.at], [1000, next.c[1]]);
});

test('series: a count Google lowers within 8 hours of a raise is taken back from that update, never counted twice', () => {
  // 1,000 -> 2,000 (14:00), 1,950 three hours later (the same update: its change is +950, as updatesOf), then +100
  // on the next two days
  const seen = [[11, 1000], [17, 2000], [20, 1950], [35, 1950], [41, 2050], [65, 2150]];
  const s = newSeries();
  recordAll(s, ticksOf(seen));
  assert.deepEqual(rec(s).v, [950, 100, 100]);
  assert.equal(rec(s).v.reduce((x, y) => x + y, 0), 2150 - 1000); // Google's own growth, once
  // check by check (the collector's runs) gives the same series
  const step = newSeries();
  const tk = newTicks();
  for (const x of seen) {
    ticksOf([x], tk);
    recordAll(step, tk);
    if (x[0] === 20) assert.deepEqual(rec(step).c.slice(3), [1950, 950]); // the lower count is the new mark
  }
  assert.equal(serialize(step), serialize(s));
  // the card of day 0 says the same
  assert.equal(dailyOf(ticksOf(seen.slice(0, 3)).apps.x, at(23)).d1, 950);
  // an update shared over 2 days: the take-back is shared too
  const two = newSeries();
  recordAll(two, ticksOf([[11, 1000], [17, 2000], [59, 2000], [65, 4000], [68, 3900]]));
  assert.deepEqual(rec(two).v, [1000, 950, 950]);
  assert.deepEqual(rec(two).r, [[1, 2]]);
  // lower than where the update started: it takes back only what that update added (the day before keeps its 1,000)
  const below = newSeries();
  recordAll(below, ticksOf([[11, 1000], [17, 2000], [35, 2000], [41, 2500], [44, 1800], [47, 1800], [71, 1900]]));
  assert.deepEqual(rec(below).v, [1000, 0, 100]);
  // ...and when it comes back within the same update (2,000 -> 2,100, 1,950, 2,100 again): the update added 100 (as
  // updatesOf), not 150 from the dip; the mark stays at the count the update started from
  const dip = [[11, 1000], [17, 2000], [35, 2000], [37, 2100], [40, 1950], [43, 2100], [65, 2200]];
  const ds = newSeries();
  recordAll(ds, ticksOf(dip));
  assert.deepEqual(rec(ds).v, [1000, 100, 100]);
  const dstep = newSeries();
  const dtk = newTicks();
  for (const x of dip) {
    ticksOf([x], dtk);
    recordAll(dstep, dtk);
    if (x[0] === 40) assert.deepEqual(rec(dstep).c.slice(3), [2000, 0]);
    if (x[0] === 43) assert.deepEqual([rec(dstep).v.at(-1), dailyOf(dtk.apps.x, at(43)).d1], [100, 100]);
  }
  assert.equal(serialize(dstep), serialize(ds));
  // a cursor of a file written before "g" (4 numbers): a lower part takes back what the update's days hold
  const oldFile = { v: 1, apps: { x: { d0: '2026-12-18', v: [1000], s: at(11), c: [at(17), at(14), 1, 2000] } } };
  recordApp(oldFile, 'x', ticksOf([[17, 2000], [20, 1950], [35, 1950]]).apps.x);
  assert.deepEqual(oldFile.apps.x.v, [950]);
  assert.deepEqual(oldFile.apps.x.c, [at(20), at(14), 1, 1950]);
  recordApp(oldFile, 'x', ticksOf([[17, 2000], [20, 1950], [35, 1950], [41, 2050]]).apps.x);
  assert.deepEqual(oldFile.apps.x.v, [950, 100]);
  assert.deepEqual(oldFile.apps.x.c, [at(41), at(38), 1, 2050, 100]);
});

test('series: "r" lists each shared step (start, days); it moves with v, goes to the h file, and older files without it still work', () => {
  // two shared steps next to each other with almost the same share (100 over 2 days, 101 over the next 2 days): the
  // values alone would look like one 4-day step
  const s = newSeries();
  recordAll(s, ticksOf([[11, 1000], [17, 2000], [59, 2000], [65, 2100], [107, 2100], [113, 2201]]));
  assert.deepEqual(rec(s).v, [1000, 50, 50, 50, 51]);
  assert.deepEqual(rec(s).a, [1, 2, 3, 4]);
  assert.deepEqual(rec(s).r, [[1, 2], [3, 2]]);
  const h = hFileOf('x', rec(s));
  assert.deepEqual(h.r, [[1, 2], [3, 2]]);
  assert.deepEqual(Object.keys(h), ['id', 'd0', 'v', 'a', 'r', 'since', 'upd']);
  // in the file: read back the same
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-'));
  try {
    const file = path.join(dir, 'series.json');
    fs.writeFileSync(file, serialize(s));
    assert.match(fs.readFileSync(file, 'utf8'), /"a":\[1,2,3,4\],"r":\[\[1,2\],\[3,2\]\],"s":/);
    assert.deepEqual(readSeries(file), JSON.parse(JSON.stringify(s)));
    // a damaged "r": the file is not used (updateSeriesFile then leaves it as it is)
    for (const bad of ['[[1]]', '[[1,1]]', '[[-1,2]]', '"x"']) {
      fs.writeFileSync(file, serialize(s).replace('"r":[[1,2],[3,2]]', `"r":${bad}`));
      assert.throws(() => readSeries(file), /bad entry x/, bad);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // a step before d0 (d0 moves earlier): "a" and "r" move with v
  const m = { v: 1, apps: { x: { d0: day(2), v: [500, 500], a: [0, 1], r: [[0, 2]], s: at(5), c: [at(4), null, 0, 1000] } } };
  recordApp(m, 'x', ticksOf([[4, 1000], [5, 1000], [53, 3000]]).apps.x);
  assert.equal(m.apps.x.d0, day(0));
  assert.deepEqual(m.apps.x.v, [1000, 1000, 500, 500]);
  assert.deepEqual(m.apps.x.a, [0, 1, 2, 3]);
  assert.deepEqual(m.apps.x.r, [[0, 2], [2, 2]]);
  // a record of a file written before "r": no "r" for its old steps; new shared steps get one
  const o = { v: 1, apps: { x: { d0: '2026-12-18', v: [1000, 500, 500], a: [1, 2], s: at(11), c: [at(65), at(62), 2, 3000] } } };
  assert.equal('r' in hFileOf('x', o.apps.x), false);
  recordApp(o, 'x', ticksOf([[65, 3000], [113, 3000], [119, 5000]]).apps.x);
  assert.deepEqual(o.apps.x.v, [1000, 500, 500, 1000, 1000]);
  assert.deepEqual(o.apps.x.r, [[3, 2]]);
});

test('series: a new count that Google takes back at once: its day waits for the count to come again, it is no day with 0 installs', () => {
  // real counts of 26-28 Dec 2026 (hours after 18 Dec): on the 28th one check saw the new count, 16 minutes later the old one
  const days = [[206, 1591778], [212, 1591778], [215, 1593085], [236, 1593085], [239, 1594054], [261.5, 1594054]];
  const seen = [...days, [263.7, 1595244], [263.9, 1594054]];
  const s = newSeries();
  recordAll(s, ticksOf(days));
  const [card, chart] = [dayNow(rec(s)), shownDays(rec(s))];
  assert.deepEqual(chart.v, [1307, 969]);
  const tk = newTicks();
  const step = newSeries();
  for (const x of seen) {
    ticksOf([x], tk);
    recordAll(step, tk);
  }
  // the file keeps the day, the page does not show it
  assert.deepEqual(rec(step).v, [1307, 969, 0]);
  assert.deepEqual([dayNow(rec(step)), shownDays(rec(step)).v, hFileOf('x', rec(step)).v], [card, chart.v, chart.v]);
  // three hours later the count is back: the day has its installs
  recordAll(step, ticksOf([[266.9, 1595244]], tk));
  assert.deepEqual([rec(step).v, shownDays(rec(step)).v], [[1307, 969, 1190], [1307, 969, 1190]]);
  // the first update of all, taken back: no number yet, and the first step after it is still the first
  const f = newSeries();
  recordAll(f, ticksOf([[5, 1000], [8, 1500], [8.2, 1000]]));
  assert.deepEqual([dayNow(rec(f)), shownDays(rec(f)), hFileOf('x', rec(f))], [null, null, null]);
  const g = newSeries();
  recordAll(g, ticksOf([[5, 1000], [8, 1500], [29, 1500], [32, 2100], [32.2, 1500]]));
  assert.deepEqual([rec(g).v, dayNow(rec(g))], [[500, 0], { v: 500, n: 1, first: true }]);
  // an update over two days, taken back: both days wait, the days before stay
  const two = newSeries();
  recordAll(two, ticksOf([[5, 1000], [8, 1500], [56, 1500], [59, 2500], [59.2, 1500]]));
  assert.deepEqual([rec(two).v, rec(two).r, shownDays(rec(two)).v, shownDays(rec(two)).r], [[500, 0, 0], [[1, 2]], [500], []]);
  // a day that has other installs keeps them
  const half = newSeries();
  recordAll(half, ticksOf([[5, 1000], [8, 1500], [17, 1500], [20, 1800], [20.2, 1500]]));
  assert.deepEqual([rec(half).v, shownDays(rec(half)).v], [[500], [500]]);
});

test('series: the card shows the average of the last 3 bars of the chart (dayNow); "first" only while there is but the first step', () => {
  // com.ai.gallery.android, real counts of 18-19 Dec 2026: Google updated it at ~14:24 (+2,248) and ~04:29 (+4,723),
  // 14 hours apart: one day each. The old card (dailyOf) summed both as one first day.
  const ai = [[1797571627210, 26945818, 1797595092437], [1797612646951, 26948066, 1797644436978], [1797664701546, 26952789, 1797674681184]];
  const s = newSeries();
  recordApp(s, 'ai', ai);
  assert.equal(s.apps.ai.d0, '2026-12-18');
  assert.deepEqual(s.apps.ai.v, [2248, 4723]);
  assert.deepEqual(dayNow(s.apps.ai), { v: 3486, n: 2, first: false });
  assert.deepEqual(dailyOf(ai, ai.at(-1)[2]), { d1: 6971, at: s.apps.ai.c[1], first: true });
  // photo.album.galleryvault.photogallery: two updates on 18 Dec (06:27 +225, 21:16 +11: one UTC day, 236), then +227
  // on 19 Dec; at 05:00 on 19 Dec its only bar was the first day (first), by 10:05 its second
  const gv = [[1797571627210, 11787492, 1797571627210], [1797578847395, 11787717, 1797612664282], [1797644498544, 11787728, 1797664718001], [1797674700749, 11787955, 1797674700749]];
  const early = newSeries();
  recordApp(early, 'gv', [...gv.slice(0, 2), [gv[2][0], gv[2][1], Date.UTC(2026, 11, 19, 1, 51)]]);
  assert.deepEqual(early.apps.gv.v, [236]);
  assert.deepEqual(dayNow(early.apps.gv), { v: 236, n: 1, first: true });
  const g = newSeries();
  recordApp(g, 'gv', gv);
  assert.deepEqual(g.apps.gv.v, [236, 227]);
  assert.deepEqual(dayNow(g.apps.gv), { v: 232, n: 2, first: false });
  assert.equal(dailyOf(gv, gv.at(-1)[2]).d1, 238); // the old card: from 18 Dec 06:27 on
  // a first step shared over 2 days: both days are the first measurement
  const f = newSeries();
  const first = [[5, 50000], [29, 50000], [53, 50000], [59, 50000], [65, 53000]];
  recordAll(f, ticksOf(first));
  assert.deepEqual(rec(f).r, [[0, 2]]);
  assert.deepEqual(dayNow(rec(f)), { v: 1500, n: 2, first: true });
  recordAll(f, ticksOf([...first, [89, 54000]]));
  assert.deepEqual(dayNow(rec(f)), { v: 1333, n: 3, first: false });
  // the latest days with a value, also when others have none
  assert.deepEqual(dayNow({ d0: day(0), v: [5, null, 7, null] }), { v: 6, n: 2, first: false });
  for (const none of [null, { v: [] }, { d0: day(0), v: [null] }]) assert.deepEqual([dayNow(none), shownDays(none), hFileOf('x', none)], [null, null, null]);
});

test("series: the page shows whole days: Google's second, small step of a day is no day of its own; the file keeps the steps as they came", () => {
  // com.google.android.apps.photosgo, real days of 18-23 Dec 2026: counting began between the two parts of a day, and on
  // 23 Dec only the small part had come
  const go = { d0: '2026-12-18', v: [2714, 966467, 1005572, 1036578, 963315, 43566], s: at(5), c: [at(131), at(130), 1, 5e9, 43566] };
  assert.deepEqual(shownDays(go), { d0: '2026-12-19', v: [966467, 1005572, 1036578, 1006881], a: [], r: [], from: 1 });
  assert.deepEqual(dayNow(go), { v: 1016344, n: 3, first: false });
  assert.deepEqual(hFileOf('x', go), { id: 'x', d0: '2026-12-19', v: [966467, 1005572, 1036578, 1006881], nf: 0, since: at(5), upd: at(130) });
  // an empty day and the double one after it: shared, as the steps that came over several days ("a" of older files stays)
  assert.deepEqual(shownDays({ d0: day(0), v: [50, 50, 110, 90, null, 204, 96], a: [0, 1] }), { d0: day(0), v: [50, 50, 110, 90, 102, 102, 96], a: [0, 1, 4, 5], r: [[4, 2]], from: 0 });
  // days off Google Play have no installs: never filled from the days around them
  const away = [[at(48) + 1, at(95)]];
  const gap = { d0: day(0), v: [100, 100, null, null, 210, 100] };
  assert.deepEqual([shownDays(gap, away).v, shownDays(gap, away).r], [[100, 100, null, null, 210, 100], []]);
  // a topic that is no longer followed: the same number from its counts alone
  const rows = ticksOf([[5, 1e6], [14, 1000100], [38, 1001100], [62, 1002100], [86, 1003100], [100, 1003140]]).apps.x;
  assert.deepEqual([dailyOf(rows, at(100)).d1, dailyNow(rows, at(100)).d1, dailyNow(rows, at(100)).first], [40, 1013, false]);
  assert.deepEqual([dailyNow(rows, at(200)), dailyNow(rows.slice(0, 1), at(6))], [null, null]);
});

test('series: a small app at the real cadence (daily.yml runs, config.json counts) gets one day per update, also when its update time moves across a check', () => {
  // Small apps are counted by the full run and by a quick pass every counts.slowEveryHours (ticks.mjs countDue). With
  // 12 hours (checks at 22:17 and 10:17) an update at 09:55 one day and at 10:40 the next were dated 36 hours apart:
  // 2 days, so one day showed 150 and the next 50.
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const counts = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).counts;
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/daily.yml'), 'utf8');
  const hours = [...yml.matchAll(/^\s*- cron: '17 ([\d,]+) \* \* \*'/gm)].flatMap((m) => m[1].split(',').map(Number)).sort((a, b) => a - b);
  assert.deepEqual(hours, [1, 4, 7, 10, 13, 16, 19, 22]);
  // +100 at each of Google's updates (one a day): 14:00 UTC, then near 10:00 (09:55, 10:40, 09:50, 10:45), then 14:00
  const ups = [[0, 14], [1, 14], [2, 9.92], [3, 10.67], [4, 9.83], [5, 10.75], [6, 14]].map(([d, h]) => at(24 * d + h));
  const count = (t) => 5000 + 100 * ups.filter((u) => u <= t).length;
  const t = newTicks();
  const s = newSeries();
  for (let d = 0; d < 7; d++) {
    for (const h of hours) {
      const now = at(24 * d + h) + 17 * 60e3;
      // the full run (22:17) reads every followed app's page; a quick pass counts it when it is due
      if (h !== 22 && !countDue(['x'], {}, t, now, counts).due.length) continue;
      observe(t, 'x', now, count(now));
      recordAll(s, t);
      prune(t, now);
      if (h === 22) assert.deepEqual(dayNow(rec(s)), { v: 100, n: Math.min(3, d + 1), first: d === 0 }, `card on day ${d}`);
    }
  }
  assert.deepEqual(rec(s).v, [100, 100, 100, 100, 100, 100, 100]);
  assert.equal(rec(s).r, undefined);
});

test('series: replay drops a series as the collector did, version by version (an app that left over 90 days ago and came back starts again)', () => {
  // y: +100 a day, leaves data/apps.json after day 4 (its count rows leave data/ticks.json), back on day 100
  const t = newTicks();
  const live = newSeries();
  const versions = [];
  for (let d = 0; d < 103; d++) {
    const now = at(24 * d + 17);
    const inApps = d < 5 || d >= 100;
    observe(t, 'x', now, 5000 + 10 * d);
    if (inApps) observe(t, 'y', now, 1000 + 100 * d);
    addCheck(t, now);
    const keep = new Set(['x', ...(inApps ? ['y'] : [])]);
    recordAll(live, t, { keepIds: keep, now });
    prune(t, now, keep);
    versions.push(JSON.parse(JSON.stringify(t)));
  }
  assert.equal(KEEP_LEFT_DAYS, 90);
  assert.equal(live.apps.y.d0, day(101)); // dropped on day 95, a new series since its return
  assert.equal(serialize(replaySeries(versions, { keepIds: new Set(['x', 'y']) })), serialize(live));
});

// node scripts/series.mjs by hand, in a temporary copy (its scripts and data files only)
const HERE = path.dirname(fileURLToPath(import.meta.url));
function cliRoot(ticks, apps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-cli-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, 'data'));
  for (const f of ['series.mjs', 'apps.mjs', 'gone.mjs', 'play.mjs', 'ticks.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(dir, 'scripts', f));
  fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify(ticks));
  fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
  return dir;
}
const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const hasGit = spawnSync('git', ['--version']).status === 0;

test('shardOf: the shared page file of an app (the page has the same formula)', () => {
  assert.equal(H_FILES, 512);
  // spread evenly: no file with many more apps than the others
  const n = {};
  for (let i = 0; i < 12800; i++) n[shardOf(`com.dev${i % 97}.app${i}`, H_FILES)] = (n[shardOf(`com.dev${i % 97}.app${i}`, H_FILES)] || 0) + 1;
  const all = Object.values(n);
  assert.ok(all.length === H_FILES && Math.max(...all) < 60 && Math.min(...all) > 5, `${all.length} files, ${Math.min(...all)} to ${Math.max(...all)}`);
  assert.ok(Object.keys(n).every((f) => /^[0-9a-f]{2,3}$/.test(f)));
});

test('series.mjs by hand: a small app keeps its days (data/apps-small.json)', () => {
  const dir = cliRoot(ticksOf([[11, 100], [17, 1100]]), {});
  try {
    fs.writeFileSync(path.join(dir, 'data/apps-small.json'), JSON.stringify({ x: { topics: {}, s: 1 } }));
    fs.writeFileSync(path.join(dir, 'data/series.json'), serialize(newSeries()));
    const r = node(path.join(dir, 'scripts/series.mjs'));
    assert.match(r.stdout, /1 apps with new steps, 0 dropped, 1 apps in all\./, r.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('series.mjs by hand: started through a symlinked path it runs too', () => {
  const dir = cliRoot(ticksOf([[11, 100], [17, 1100]]), { x: { topics: {} } });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'series-link-'));
  try {
    fs.writeFileSync(path.join(dir, 'data/series.json'), serialize(newSeries()));
    fs.symlinkSync(dir, path.join(base, 'repo'));
    const r = node(path.join(base, 'repo/scripts/series.mjs'));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /data\/series\.json: 1 apps with new steps, 0 dropped, 1 apps in all\./);
    assert.deepEqual(readSeries(path.join(dir, 'data/series.json')).apps.x.v, [1000]);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('series.mjs --replay: refuses a shallow clone (its older days would be lost), file untouched; a full clone is rebuilt', { skip: !hasGit && 'no git' }, () => {
  const dir = cliRoot(ticksOf([[11, 100], [17, 1100]]), { x: { topics: {} } });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'series-git-'));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git(dir, 'init', '-q');
    fs.writeFileSync(path.join(dir, 'data/series.json'), serialize(newSeries()));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'one');
    fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify(ticksOf([[11, 100], [17, 1100], [41, 2100]])));
    git(dir, 'commit', '-q', '-am', 'two');
    const shallow = path.join(base, 'shallow');
    git(base, 'clone', '-q', '--depth', '1', `file://${dir}`, shallow);
    assert.equal(isShallow(shallow), true);
    assert.equal(isShallow(dir), false);
    const before = fs.readFileSync(path.join(shallow, 'data/series.json'), 'utf8');
    const r = node(path.join(shallow, 'scripts/series.mjs'), '--replay');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not rebuilt: this is a shallow clone.*git fetch --unshallow/);
    assert.equal(r.stdout, '');
    assert.equal(fs.readFileSync(path.join(shallow, 'data/series.json'), 'utf8'), before);
    // the whole history: rebuilt from both versions (the day of each step)
    const full = node(path.join(dir, 'scripts/series.mjs'), '--replay');
    assert.equal(full.status, 0, full.stderr);
    assert.match(full.stdout, /rebuilt from 2 committed versions of data\/ticks\.json and the current one: 1 apps\./);
    assert.deepEqual(readSeries(path.join(dir, 'data/series.json')).apps.x.v, [1000, 1000]);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
