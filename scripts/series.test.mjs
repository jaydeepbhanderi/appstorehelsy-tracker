// Long-term daily installs (scripts/series.mjs, data/series.json) from Google's count updates in data/ticks.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { awayMap, dateOf, dayNum, hFileOf, KEEP_LEFT_DAYS, newSeries, readSeries, recordAll, recordApp, replaySeries, serialize, updateSeriesFile } from './series.mjs';
import { dailyOf, DAY, newTicks, observe, prune } from './ticks.mjs';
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
  assert.deepEqual(rec(s), { d0: '2026-12-18', v: [1000, 1200, 900], s: at(5), c: [at(65), at(62), 1, 3200] });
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
  // the h file lists the averaged days the same way
  assert.deepEqual(hFileOf('x', rec(s)).a, [1, 2, 3, 4, 5]);
  // a day without an update between two one-day steps stays null (no data), not 0
  const gap = ticksOf([[11, 100], [17, 1100], [23, 1100], [36, 1100], [42, 2100]]); // 14:00 day 0, 15:00 day 1 (26 h)
  const g = newSeries();
  recordAll(g, gap);
  assert.deepEqual(rec(g).v, [1000, 1000]);
  assert.equal(rec(g).a, undefined);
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
  assert.deepEqual(rec(s).c, [at(24 * 35 + 5), at(24 * 35 + 5), 6, 50000]);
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
  assert.deepEqual(rec(s2).c.slice(2), [1, 950]);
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
  // every value is a whole number >= 0; every step of every app is in the series exactly once
  for (const [id, r] of Object.entries(s.apps)) {
    assert.ok(r.v.every((x) => x === null || (Number.isInteger(x) && x >= 0)), id);
    const rows = ticks.apps[id];
    const total = r.v.reduce((a, x) => a + (x || 0), 0);
    assert.equal(total, Math.max(...rows.map((x) => x[1])) - rows[0][1], id);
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
  // apps not in data/apps.json are left out
  assert.deepEqual(Object.keys(replaySeries(versions, { keepIds: new Set(['x']) }).apps), ['x']);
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
