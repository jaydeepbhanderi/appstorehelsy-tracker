import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCheck, changeAt, countDue, dailyOf, DAY, foundAfter, googleActive, lastCheck, newTicks, observe, prune, seedLook, stepDays, updatesOf, wholeDays } from './ticks.mjs';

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

test("seedLook: the counts of a topic's look stand before the first daily run's own", () => {
  const t = newTicks();
  const now = T0 + 100 * H;
  // the look of an hour ago saw the count before Google's update: the first daily run already knows the step
  seedLook(t, 'a', [[now - 1 * H, 1000]], now);
  observe(t, 'a', now, 1600);
  assert.deepEqual(t.apps.a, [[now - 1 * H, 1000, now - 1 * H], [now, 1600, now]]);
  assert.equal(dailyOf(t.apps.a, now).d1, 600);
  // looks older than 3 days say nothing about today, and counts the tracker has are never touched
  seedLook(t, 'b', [[now - 80 * H, 10], [now - 2 * H, 30], [now - 9 * H, 20]], now);
  assert.deepEqual(t.apps.b, [[now - 9 * H, 20, now - 9 * H], [now - 2 * H, 30, now - 2 * H]]);
  seedLook(t, 'a', [[now + 1, 5]], now);
  assert.equal(t.apps.a.length, 2);
  seedLook(t, 'c', undefined, now);
  assert.equal(t.apps.c, undefined);
});

test('updatesOf: change time is the middle of the gap; steps within 8 hours are one update', () => {
  const U = updatesOf(rowsOf([[0, 100], [2, 200], [6, 210], [26, 500]]));
  assert.equal(U.length, 2);
  assert.deepEqual(U[0], { t: T0 + 1 * H, from: 100, to: 210 }); // +100 then +10 four hours later: one update
  assert.deepEqual(U[1], { t: T0 + 16 * H, from: 210, to: 500 });
});

test('a new count that Google takes back at once is no update until it comes again: the daily number stays, the app is checked at every pass', () => {
  // +5,000 a day; at 45 h one check sees the new count, 12 minutes later another of Google's servers says the old one
  const day1 = [[0, 100000], [21, 100000], [24, 105000], [42, 105000]];
  const flip = [...day1, [45, 110000], [45.2, 105000]];
  const U = updatesOf(rowsOf(flip));
  assert.deepEqual(U, updatesOf(rowsOf(day1)));
  assert.deepEqual(dailyOf(rowsOf(flip), T0 + 45.2 * H), { d1: 5000, at: U[0].t, first: true });
  // (as a slow app, with 0 a day, it would wait 9 hours for its next check)
  assert.deepEqual(countDue(['x'], {}, { v: 1, checks: [], apps: { x: rowsOf(flip) } }, T0 + 46 * H), { due: ['x'], later: [] });
  // the count comes again: now it is the day's update
  const back = updatesOf(rowsOf([...flip, [48, 110000]]));
  assert.deepEqual(back.slice(1), [{ t: T0 + 46.6 * H, from: 105000, to: 110000 }]);
  assert.equal(dailyOf(rowsOf([...flip, [48, 110000]]), T0 + 48 * H).d1, 5000);
  // an app that has no other update yet: not known (null), not 0
  assert.equal(dailyOf(rowsOf([[0, 1000], [3, 1500], [3.2, 1000]]), T0 + 4 * H), null);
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

test('dailyOf: two updates a day apart -> the installs of the later update, as one day', () => {
  const rows = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2300], [32, 2300]]);
  const r = dailyOf(rows, T0 + 32 * H);
  assert.equal(r.d1, 1200);
  assert.equal(r.first, false);
  // 30 hours between the estimated update times is still one day of Google's (about daily) updates: whole days, so
  // the step is not scaled down to 24 hours
  const rows2 = rowsOf([[0, 100], [4, 1100], [30, 1100], [34, 2350]]);
  assert.equal(dailyOf(rows2, T0 + 34 * H).d1, 1250);
});

test('dailyOf: consecutive daily updates with noisy estimated times -> exactly the step', () => {
  // Google adds exactly 1000 a day, a day apart; the checks come at uneven times (GitHub starts runs late and drops
  // some), so the estimated update times (middle of the gap between checks) are 28.5, 19 and 23 hours apart.
  // Dividing by those hours would give 842, 1263 and 1043 a day.
  const checks = [0, 6, 9, 24, 30, 42, 48, 54, 56, 60, 66, 90, 96];
  const real = [7.5, 31.5, 55.5, 79.5]; // Google's real updates (hours after T0)
  const count = (h) => 50000 + 1000 * real.filter((u) => u <= h).length;
  let n2 = 0;
  for (let n = 2; n <= checks.length; n++) {
    const seen = checks.slice(0, n);
    const rows = rowsOf(seen.map((h) => [h, count(h)]));
    const r = dailyOf(rows, T0 + seen.at(-1) * H);
    if (!r) continue;
    assert.equal(r.d1, 1000, `checks up to ${seen.at(-1)} h`);
    if (!r.first) n2++;
  }
  assert.equal(n2, 8);
  assert.deepEqual(updatesOf(rowsOf(checks.map((h) => [h, count(h)]))).map((u) => (u.t - T0) / H), [7.5, 36, 55, 78]);
  // very uneven gaps: an update estimated 8.5 hours after the previous one, then one 28.5 hours after that
  const uneven = rowsOf([[0, 100], [2, 1100], [17, 2100], [20, 2100], [50, 3100], [52, 3100]]);
  const U = updatesOf(uneven);
  assert.deepEqual(U.map((u) => (u.t - T0) / H), [1, 9.5, 38]);
  assert.equal(dailyOf(uneven, T0 + 52 * H).d1, 1000); // 28.5 h apart -> 1 day (not 1000 / 1.19 = 842)
  assert.equal(dailyOf(rowsOf([[0, 100], [2, 1100], [17, 2100], [18, 2100]]), T0 + 18 * H).first, true); // 8.5 h: not a day
});

test('dailyOf: no update for a day (2-day gap) -> half the step per day', () => {
  // updates seen at ~1 h and ~49 h: Google skipped the app for a day, so the +2000 is two days of installs
  const rows = rowsOf([[0, 100], [2, 1100], [24, 1100], [28, 1100], [48, 1100], [50, 3100], [54, 3100]]);
  const r = dailyOf(rows, T0 + 54 * H);
  assert.equal(r.first, false);
  assert.equal(r.d1, 1000);
  // 40 hours apart also rounds to 2 days, 35 hours to 1
  assert.equal(dailyOf(rowsOf([[0, 100], [2, 1100], [40, 1100], [42, 3100]]), T0 + 42 * H).d1, 1000);
  assert.equal(dailyOf(rowsOf([[0, 100], [2, 1100], [35, 1100], [37, 3100]]), T0 + 37 * H).d1, 2000);
});

test('dailyOf: an update in two steps after a previous daily update is one day, measured whole', () => {
  // daily update at ~1 h, then the next day +3224 at ~25 h and +62 three hours later (merged): 3286 for the day
  const rows = rowsOf([[0, 496145], [2, 499431], [24, 499431], [26, 502655], [30, 502717], [34, 502717]]);
  const U = updatesOf(rows);
  assert.equal(U.length, 2);
  const r = dailyOf(rows, T0 + 34 * H);
  assert.deepEqual(r, { d1: 3286, at: T0 + 25 * H, first: false });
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

test('dailyOf: tracking started days before the first update -> spread over those whole days', () => {
  const rows = rowsOf([[0, 100], [24, 100], [48, 100], [60, 400]]);
  const r = dailyOf(rows, T0 + 60 * H);
  assert.equal(r.first, true);
  assert.equal(r.d1, 150); // update at ~54 h: 2 whole days since tracking started
});

test('dailyOf: no update for 2.5 days -> 0 while Google updates other apps, null while it pauses', () => {
  const rows = rowsOf([[0, 100], [4, 150], [70, 150]]);
  assert.equal(dailyOf(rows, T0 + 70 * H, true).d1, 0);
  assert.equal(dailyOf(rows, T0 + 70 * H, false), null);
  const never = rowsOf([[0, 7], [70, 7]]);
  assert.equal(dailyOf(never, T0 + 70 * H, true).d1, 0);
});

test('dailyOf: back on Google Play after a time away -> null until its count changes, then from its return', () => {
  // +1000 a day while on Google Play; away (page not found) from 30 h to 120 h (last miss): no installs then
  const rows = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2100], [29, 2100]]);
  const away = [[T0 + 30 * H, T0 + 120 * H]];
  // found again at 126 h with the same count: no number yet (the old rule said 0: no update for 2.5 days)
  rows.at(-1)[2] = T0 + 126 * H;
  assert.equal(dailyOf(rows, T0 + 126 * H, true).d1, 0);
  assert.equal(dailyOf(rows, T0 + 126 * H, true, away), null);
  // Google's first update after the return (+1000 at ~130 h): one day of installs, not 1000 / 4 days
  const r2 = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2100], [29, 2100], [126, 2100], [132, 3100]]);
  assert.equal(dailyOf(r2, T0 + 132 * H, true).d1, 250);
  assert.equal(dailyOf(r2, T0 + 132 * H, true, away).d1, 1000);
  // back for more than 2.5 days without a count change: 0 (while Google updates other apps)
  const r3 = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2100], [29, 2100], [126, 2100], [184, 2100]]);
  assert.equal(dailyOf(r3, T0 + 184 * H, true, away).d1, 0);
  assert.equal(dailyOf(r3, T0 + 184 * H, false, away), null);
  // missing in one check only (a few hours): its update that day is a normal day of installs
  const r4 = rowsOf([[0, 100], [4, 1100], [24, 1100], [34, 2100]]);
  assert.equal(dailyOf(r4, T0 + 34 * H, true, [[T0 + 30 * H, T0 + 30 * H]]).d1, 1000);
  // an older time away changes nothing once the app has had updates since
  assert.equal(dailyOf(r4, T0 + 34 * H, true, [[T0 - 90 * H, T0 - 80 * H]]).d1, 1000);
});

test('changeAt/updatesOf: an app back on Google Play between two checks: its change is dated after its last miss', () => {
  // seen at 29 h (1,100), not found from 30 h to 120 h (4 days), found again at 126 h with 5,100 (Google updated its
  // count meanwhile)
  const rows = rowsOf([[0, 100], [4, 1100], [29, 1100], [126, 5100]]);
  const away = [[T0 + 30 * H, T0 + 120 * H]];
  // without the time away: 12 hours before the check that saw it (114 h, when a check found it missing)
  assert.equal(changeAt(rows[1], rows[2]), T0 + 114 * H);
  // with it: the middle of the gap from its last miss to that check
  assert.equal(changeAt(rows[1], rows[2], away), T0 + 123 * H);
  assert.deepEqual(updatesOf(rows, away).map((u) => [(u.t - T0) / H, u.from, u.to]), [[2, 100, 1100], [123, 1100, 5100]]);
  // the card: its days from its return, at that time
  assert.deepEqual(dailyOf(rows, T0 + 126 * H, true, away), { d1: 4000, at: T0 + 123 * H, first: false });
  // a time away that ended before the row's last check, or after the next check: as before
  assert.equal(changeAt(rows[1], rows[2], [[T0 + 10 * H, T0 + 20 * H]]), T0 + 114 * H);
  assert.equal(changeAt(rows[1], rows[2], [[T0 + 30 * H, T0 + 130 * H]]), T0 + 114 * H);
  // found 12 hours or more after its last miss (22 Dec 09:27 -> 23 Dec 11:27, a later UTC day): not 22 Dec 23:27 (the
  // rule of 12 hours before the find), but from 00:00 UTC of 23 Dec on (every check of 22 Dec may have missed it)
  assert.equal(changeAt(rows[1], rows[2], [[T0 + 30 * H, T0 + 100 * H]]), Date.UTC(2026, 11, 23));
});

test('changeAt/dailyOf: found again on a later UTC day than its last miss (a run skipped): the change from 00:00 UTC of the next day', () => {
  const U = (d, h, m = 30) => Date.UTC(2026, 11, d, h, m);
  // +1,000 on 18 Dec; missing from 20 Dec 05:30 to 23 Dec 17:30 (the 23:30 run skipped), found 24 Dec 05:30 with
  // +1,000: the middle of 17:30..05:30 is 23 Dec 23:30, a day all its checks missed it
  const rows = [[U(18, 5), 1000, U(18, 11)], [U(18, 17), 2000, U(19, 23)], [U(24, 5), 3000, U(24, 5)]];
  const away = [[U(20, 5), U(23, 17)]];
  assert.equal(changeAt(rows[1], rows[2], away), Date.UTC(2026, 11, 24));
  assert.deepEqual(dailyOf(rows, U(24, 5), true, away), { d1: 1000, at: Date.UTC(2026, 11, 24), first: false });
  // the run not skipped (last miss 23:30): the middle of 23:30..05:30, as before
  assert.equal(changeAt(rows[1], rows[2], [[U(20, 5), U(23, 23)]]), U(24, 2));
  // missing at 01:00 and found at 05:30 the same day: the middle of that gap (that day it was found)
  assert.equal(changeAt(rows[1], rows[2], [[U(20, 5), U(24, 1, 0)]]), U(24, 3, 15));
});

test('stepDays/foundAfter: a step after a return counts its days from the last miss, never back to that day when the app was found on a later day', () => {
  const U = (d, h, m = 30) => Date.UTC(2026, 11, d, h, m);
  // seen until 19 Dec 23:30, its last miss at 20 Dec 05:30, then every check failed until 22 Dec 05:30 (found again
  // with a new count): the change at 21 Dec 17:30 is 36 hours after the miss (2 whole days), but 20 Dec gets nothing
  const rows = [[U(18, 17), 2000, U(19, 23)], [U(22, 5), 4000, U(22, 5)]];
  const away = [[U(20, 5), U(20, 5)]];
  assert.equal(foundAfter(rows, U(20, 5)), U(22, 5));
  const t = changeAt(rows[0], rows[1], away);
  assert.equal(t, U(21, 17));
  assert.equal(stepDays(t, U(19, 14), U(20, 5)), 2); // (found again not known: as before)
  assert.equal(stepDays(t, U(19, 14), U(20, 5), U(22, 5)), 1);
  assert.deepEqual(dailyOf(rows, U(22, 5), true, away), { d1: 2000, at: U(21, 17), first: true });
  // later steps, or found again the same day as the miss: whole days as before
  assert.equal(stepDays(U(22, 17), U(21, 17), U(20, 5), U(22, 5)), 1);
  assert.equal(stepDays(U(21, 17), U(19, 14), U(20, 5), U(20, 11)), 2);
  // 20 Dec 05:30 -> 24 Dec 17:30 is 4.5 days (5 whole days would reach back to 20 Dec): 21-24 Dec
  assert.equal(stepDays(U(24, 17), U(19, 14), U(20, 5), U(22, 5)), 4);
  assert.equal(stepDays(U(21, 17), U(19, 14)), 2);
  // foundAfter: only when the rows show it (the row before was last seen before the miss)
  assert.equal(foundAfter(rows, U(19, 1)), null); // inside a row: found again at some check up to its last one
  assert.equal(foundAfter(rows, U(17, 1)), null);
  assert.equal(foundAfter(rows, U(23, 1)), null);
  assert.equal(foundAfter(rows, null), null);
});

test('dailyOf: the 0 of "no update for 2.5 days" is marked stall (the card keeps it; any other number comes from the chart, build.mjs)', () => {
  assert.deepEqual(dailyOf(rowsOf([[0, 100], [4, 150], [70, 150]]), T0 + 70 * H, true), { d1: 0, at: T0 + 2 * H, first: false, stall: true });
  assert.deepEqual(dailyOf(rowsOf([[0, 7], [70, 7]]), T0 + 70 * H, true), { d1: 0, at: null, first: false, stall: true });
  // back on Google Play for over 2.5 days without a count change
  const r3 = rowsOf([[0, 100], [4, 1100], [24, 1100], [28, 2100], [29, 2100], [126, 2100], [184, 2100]]);
  assert.deepEqual(dailyOf(r3, T0 + 184 * H, true, [[T0 + 30 * H, T0 + 120 * H]]), { d1: 0, at: T0 + 26 * H, first: false, stall: true });
  // a count Google lowered: 0 as well, but a measured one
  assert.deepEqual(dailyOf(rowsOf([[0, 1000], [4, 900], [8, 900]]), T0 + 8 * H), { d1: 0, at: T0 + 2 * H, first: true });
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

test('wholeDays: at least 1, rounded', () => {
  assert.equal(wholeDays(0), 1);
  assert.equal(wholeDays(15 * H), 1);
  assert.equal(wholeDays(35.9 * H), 1);
  assert.equal(wholeDays(36 * H), 2);
  assert.equal(wholeDays(47 * H), 2);
  assert.equal(wholeDays(84 * H), 4);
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
