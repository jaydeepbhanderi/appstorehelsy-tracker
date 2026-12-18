import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCheck, countDue, dailyOf, DAY, googleActive, lastCheck, newTicks, observe, prune, updatesOf } from './ticks.mjs';

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 18, 5, 27);
// Counts seen at hours after T0: [[hour, count], ...] -> rows
function rowsOf(seen) {
  const t = newTicks();
  for (const [h, v] of seen) observe(t, 'x', T0 + h * H, v);
  return t.apps.x;
}

test('observe keeps one row per count value, with first and last time seen', () => {
  const t = newTicks();
  observe(t, 'a', 1000, 50);
  observe(t, 'a', 2000, 50);
  observe(t, 'a', 3000, 60);
  observe(t, 'a', 2500, 99); // older than the last check: ignored
  observe(t, 'a', 4000, null); // no count: ignored
  observe(t, 'a', 5000, 0); // Google answered without a count: ignored
  assert.deepEqual(t.apps.a, [
    [1000, 50, 2000],
    [3000, 60, 3000],
  ]);
});

test('updatesOf: change time is the middle of the gap; steps within 8 hours are one update', () => {
  const U = updatesOf(rowsOf([[0, 100], [2, 200], [6, 210], [26, 500]]));
  assert.equal(U.length, 2);
  assert.deepEqual(U[0], { t: T0 + 1 * H, from: 100, to: 210 }); // +100 then +10 four hours later: one update
  assert.deepEqual(U[1], { t: T0 + 16 * H, from: 210, to: 500 });
});

test('dailyOf: no update seen yet -> null (not 0)', () => {
  const rows = rowsOf([[0, 1000], [4, 1000], [8, 1000]]);
  assert.equal(dailyOf(rows, T0 + 8 * H), null);
});

test('dailyOf: the first update counts as one day of installs (not scaled by the hours between checks)', () => {
  // Daily snapshot at 0 h, Google updates at ~1 h, quick check at 4 h: +3000 is a day of installs, not 3000 x 6.
  const rows = rowsOf([[0, 50000], [4, 53000], [8, 53000]]);
  assert.deepEqual(dailyOf(rows, T0 + 8 * H), { d1: 3000, at: T0 + 2 * H, first: true });
});

test('dailyOf: two updates a day apart -> installs between them per 24 hours', () => {
  const rows = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2300], [32, 2300]]);
  const r = dailyOf(rows, T0 + 32 * H);
  assert.equal(r.d1, 1200);
  assert.equal(r.first, false);
  // 30 hours between the updates -> scaled to 24 hours
  const rows2 = rowsOf([[0, 100], [4, 1100], [30, 1100], [34, 2350]]);
  assert.equal(dailyOf(rows2, T0 + 34 * H).d1, 1000);
});

test('dailyOf: an update in two steps is measured whole', () => {
  // +3224 then +62 three hours later (seen on Google Play): one update of 3286
  const rows = rowsOf([[0, 499431], [2, 502655], [6, 502717], [10, 502717]]);
  assert.equal(dailyOf(rows, T0 + 10 * H).d1, 3286);
});

test('dailyOf: a short gap between daily checks no longer doubles or zeroes the number', () => {
  // Morning check 07:27, Google updates at 06:00 each day, evening check 22:17 (15 h later): the snapshot
  // difference would be 0. With quick checks the update is seen when it happens.
  const rows = rowsOf([[0, 5000], [2, 5000], [2.5, 6000], [14.8, 6000], [18.8, 6000], [22.8, 6000], [26.8, 7100]]);
  const r = dailyOf(rows, T0 + 26.8 * H);
  assert.equal(r.first, false);
  // Update times are known to within the 4 hours between checks: within 10% of the real 1100 a day.
  assert.ok(Math.abs(r.d1 - 1100) <= 110, String(r.d1));
});

test('dailyOf: tracking started days before the first update -> spread over those days', () => {
  const rows = rowsOf([[0, 100], [24, 100], [48, 100], [60, 400]]);
  const r = dailyOf(rows, T0 + 60 * H);
  assert.equal(r.first, true);
  assert.equal(r.d1, Math.round(300 / (54 / 24)));
});

test('dailyOf: no update for 2.5 days -> 0 while Google updates other apps, null while it pauses', () => {
  const rows = rowsOf([[0, 100], [4, 150], [70, 150]]);
  assert.equal(dailyOf(rows, T0 + 70 * H, true).d1, 0);
  assert.equal(dailyOf(rows, T0 + 70 * H, false), null);
  const never = rowsOf([[0, 7], [70, 7]]);
  assert.equal(dailyOf(never, T0 + 70 * H, true).d1, 0);
});

test('dailyOf: not seen by a check for over a day (removed, failed) -> null', () => {
  const rows = rowsOf([[0, 100], [4, 200]]);
  assert.equal(dailyOf(rows, T0 + 30 * H), null);
});

test('dailyOf: a count that Google lowered gives 0, not a negative number', () => {
  const rows = rowsOf([[0, 1000], [4, 900], [8, 900]]);
  assert.equal(dailyOf(rows, T0 + 8 * H).d1, 0);
});

test('dailyOf: an app Google updates twice a day is measured over the last 18+ hours', () => {
  const rows = rowsOf([[0, 0 + 1], [2, 501], [12, 501], [14, 1001], [24, 1001], [26, 1501]]);
  // updates at 1 h, 13 h, 25 h: the one before the latest that is >= 18 h earlier is at 1 h -> 1000 per 24 h
  assert.equal(dailyOf(rows, T0 + 26 * H).d1, 1000);
});

test('prune keeps recent rows and the last row before the cut; drops apps no longer followed', () => {
  const t = newTicks();
  for (let d = 0; d < 60; d++) observe(t, 'a', T0 + d * DAY, 100 + d);
  observe(t, 'gone', T0, 5);
  prune(t, T0 + 59 * DAY, new Set(['a']));
  assert.equal(t.apps.gone, undefined);
  assert.equal(t.apps.a[0][0], T0 + 48 * DAY); // the row before the cut (day 49) stays as the next change's "before"
  assert.equal(t.apps.a.at(-1)[1], 159);
  const one = newTicks();
  observe(one, 'b', T0, 1);
  observe(one, 'b', T0 + DAY, 2);
  prune(one, T0 + 100 * DAY);
  assert.equal(one.apps.b.length, 2);
});

test('googleActive: Google updating now and a day ago; a pause gives "no number", not 0', () => {
  const t = newTicks();
  // 30 apps, each updated by Google once a day at 06:00 for 5 days, checked every 4 hours
  for (let i = 0; i < 30; i++) for (let h = 0; h <= 5 * 24; h += 4) observe(t, 'a' + i, T0 + h * H, 100 + 50 * Math.floor((h + 1) / 24));
  assert.equal(googleActive(t, T0 + 4.5 * DAY), true);
  // Google stops updating after day 5: by day 7 no app has had an update for 1.5 days
  assert.equal(googleActive(t, T0 + 7 * DAY), false);
  assert.equal(googleActive(t, T0 + 13 * DAY), false); // still false when nothing updated for a week
  // Google resumes on day 14 for 20 of 30 apps: the day of the resume is still "not active" (no false zeros)
  for (let i = 0; i < 20; i++) observe(t, 'a' + i, T0 + 14 * DAY, 999);
  assert.equal(googleActive(t, T0 + 14.2 * DAY), false);
  // fewer than 20 apps: assume Google is updating
  assert.equal(googleActive(newTicks(), T0), true);
});

test('dailyOf: after days without checks, the update is dated near the first check that saw it', () => {
  // 1000 a day; Google updates at about 1 h each day; no checks from 2 h to 60 h (two updates missed)
  const rows = rowsOf([[0, 1000], [2, 2000], [60, 4000], [64, 4000]]);
  const r = dailyOf(rows, T0 + 64 * H);
  assert.ok(Math.abs(r.d1 - 1000) <= 100, String(r.d1)); // the middle of the gap would give about 1600
});

test('dailyOf: a single update is marked first (it can be the tail of an update that began before tracking)', () => {
  const rows = rowsOf([[0, 502655], [3, 502717], [8, 502717]]);
  assert.deepEqual(dailyOf(rows, T0 + 8 * H), { d1: 62, at: T0 + 1.5 * H, first: true });
});

test('addCheck and lastCheck', () => {
  const t = newTicks();
  addCheck(t, 5);
  addCheck(t, 9);
  assert.equal(lastCheck(t, 7), 9);
  assert.equal(lastCheck(t, 11), 11);
  assert.equal(lastCheck(null, 3), 3);
});

test('countDue: big or growing apps at every check, small apps about once a day', () => {
  const counts = { slowBelowDaily: 200, slowEveryHours: 20, fastMinInstalls: 100000 };
  const now = T0 + 48 * H;
  const t = newTicks();
  // two updates a day apart; last seen `last` hours before now
  const app = (id, perDay, last, base = 1000) => {
    for (const [h, v] of [[0, base], [2, base + perDay], [26, base + 2 * perDay], [48 - last, base + 2 * perDay]]) observe(t, id, T0 + h * H, v);
  };
  app('slow4', 50, 4); // counted at the last check (4 h ago): waits
  app('slow19', 50, 19); // 19 h ago: due (GitHub starts late; 18.5 h is enough)
  app('slow24', 50, 24); // a day ago: due
  app('busy', 5000, 4); // many daily installs: every check
  app('young', 50, 4); // released 10 days ago, few installs a day: also once a day
  const apps = {
    slow4: { rel: '2024-01-01' },
    slow19: { rel: '2024-01-01' },
    slow24: { rel: '2024-01-01' },
    busy: { rel: '2024-01-01' },
    young: { rel: new Date(now - 10 * DAY).toISOString().slice(0, 10) },
    fresh: { rel: '2024-01-01' }, // no count yet (just found)
  };
  const { due, later } = countDue(Object.keys(apps), apps, t, now, counts);
  assert.deepEqual(later.sort(), ['slow4', 'young']);
  assert.deepEqual(due.sort(), ['busy', 'fresh', 'slow19', 'slow24']);
  // daily installs unknown (no update seen yet): every check when big, once a day when small
  const t2 = newTicks();
  observe(t2, 'flat', now - 4 * H, 500);
  observe(t2, 'bigflat', now - 4 * H, 5e6);
  const r = countDue(['flat', 'bigflat'], { flat: {}, bigflat: {} }, t2, now, counts);
  assert.deepEqual(r.due, ['bigflat']);
  assert.deepEqual(r.later, ['flat']);
});
