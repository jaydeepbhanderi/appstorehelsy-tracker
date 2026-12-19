// Apps Google Play no longer shows (scripts/gone.mjs): a miss only for "not found" in every country, sure after 3
// daily runs in a row (at least 12 hours apart), found again = normal; removed apps are checked again every run for 30
// days, then weekly, and forgotten after defaults.forgetRemovedAfterDays. Run: npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { AWAY_KEEP, DAY, MISS_RUNS, awayEnd, awayOf, foundStep, goneOf, missOpen, missStep, quickMiss, removedDue, removedForget, tooManyMissing } from './gone.mjs';
import { busy, isNotFound } from './discover.mjs';

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 1, 6); // a daily run at 06:00 UTC
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fields = (a) => ({ removed: a.removed, miss: a.miss, missAt: a.missAt, missT: a.missT, removedAt: a.removedAt });

test('gone: missing in 3 daily runs in a row = removed for sure; found again = normal', () => {
  assert.equal(MISS_RUNS, 3);
  const a = { t: 'Some app', inst: 5000 };
  assert.equal(goneOf(a), null);
  // run 1: missing -> shown as "not found" (not sure yet) from this first miss on
  assert.equal(missStep(a, T0, day(T0)), null);
  assert.deepEqual(goneOf(a), { at: T0, sure: false });
  // a re-run of the same day counts once
  assert.equal(missStep(a, T0 + 2 * H, day(T0)), null);
  assert.equal(a.miss, 1);
  assert.equal(missStep(a, T0 + DAY, day(T0 + DAY)), null);
  assert.equal(a.miss, 2);
  assert.deepEqual(goneOf(a), { at: T0, sure: false });
  // run 3: sure; the time shown stays the first miss
  assert.equal(missStep(a, T0 + 2 * DAY, day(T0 + 2 * DAY)), 'removed');
  assert.deepEqual(goneOf(a), { at: T0, sure: true });
  assert.equal(a.removedAt, '2026-12-03');
  // still missing later: no second "removed"
  assert.equal(missStep(a, T0 + 3 * DAY, day(T0 + 3 * DAY)), null);
  assert.equal(a.removedAt, '2026-12-03');
  // found again: everything cleared
  assert.equal(foundStep(a), true);
  assert.equal(goneOf(a), null);
  assert.deepEqual(fields(a), { removed: false, miss: 0, missAt: undefined, missT: undefined, removedAt: undefined });
  assert.equal(foundStep(a), false); // nothing to clear: apps.json is not rewritten for it
  // a found run in between starts the count again
  missStep(a, T0 + 5 * DAY, day(T0 + 5 * DAY));
  missStep(a, T0 + 6 * DAY, day(T0 + 6 * DAY));
  foundStep(a);
  missStep(a, T0 + 7 * DAY, day(T0 + 7 * DAY));
  assert.equal(a.miss, 1);
  assert.equal(a.removed, false);
  assert.deepEqual(goneOf(a), { at: T0 + 7 * DAY, sure: false });
});

test('gone: a quick pass only notes the first miss time, never "sure"', () => {
  const a = {};
  assert.equal(quickMiss(a, T0), true);
  assert.equal(quickMiss(a, T0 + 6 * H), false);
  assert.deepEqual(goneOf(a), { at: T0, sure: false });
  assert.equal(a.miss, undefined);
  for (let i = 1; i <= 10; i++) quickMiss(a, T0 + i * 6 * H);
  assert.equal(a.removed, undefined);
  // the next daily run counts its own miss (the first of 3); the time shown stays the quick pass's
  missStep(a, T0 + 12 * H, day(T0 + 12 * H));
  assert.equal(a.miss, 1);
  assert.equal(a.missAt, T0);
});

test('gone: found again, the time it was missing is kept in "away" (first to latest miss, quick passes too)', () => {
  const a = {};
  quickMiss(a, T0 - 6 * H);
  missStep(a, T0, day(T0));
  quickMiss(a, T0 + 6 * H);
  assert.equal(a.missLast, T0 + 6 * H);
  missStep(a, T0 + DAY, day(T0 + DAY));
  missStep(a, T0 + DAY + 2 * H, day(T0 + DAY)); // a re-run: not a new run, but the latest miss
  assert.equal(a.miss, 2);
  assert.equal(a.missLast, T0 + DAY + 2 * H);
  assert.equal(foundStep(a), true);
  assert.deepEqual(a.away, [[T0 - 6 * H, T0 + DAY + 2 * H]]);
  assert.equal(a.missLast, undefined);
  assert.equal(awayEnd(a.away), T0 + DAY + 2 * H);
  // a second time away is added; only the latest AWAY_KEEP are kept
  quickMiss(a, T0 + 3 * DAY);
  foundStep(a);
  assert.deepEqual(a.away, [[T0 - 6 * H, T0 + DAY + 2 * H], [T0 + 3 * DAY, T0 + 3 * DAY]]);
  assert.equal(awayEnd(a.away), T0 + 3 * DAY);
  assert.equal(awayEnd(a.away, T0 + 2 * DAY), T0 + DAY + 2 * H); // the latest one that ended before that time
  assert.equal(awayEnd(a.away, T0), null);
  assert.equal(awayEnd(null), null);
  for (let i = 0; i < 30; i++) {
    quickMiss(a, T0 + (10 + i) * DAY);
    foundStep(a);
  }
  assert.equal(a.away.length, AWAY_KEEP);
  assert.equal(awayEnd(a.away), T0 + 39 * DAY);
  // old removed records without missAt: from the removal day
  const o = { removed: true, removedAt: '2026-11-20', miss: 3 };
  foundStep(o);
  assert.deepEqual(o.away, [[Date.parse('2026-11-20'), Date.parse('2026-11-20')]]);
  assert.deepEqual(awayOf({ away: [[1, 2], [3], 'x', [5, 4], [6, 7]] }), [[1, 2], [6, 7]]);
});

test('gone: a miss is open (every daily run checks the app, also when it would turn stale) until removed or found', () => {
  const a = {};
  assert.equal(missOpen(a), false);
  assert.equal(missOpen(null), false);
  // a quick pass finds it missing: open (the next daily runs settle it)
  quickMiss(a, T0 - 6 * H);
  assert.equal(missOpen(a), true);
  missStep(a, T0, day(T0));
  missStep(a, T0 + DAY, day(T0 + DAY));
  assert.equal(missOpen(a), true);
  // the third daily run: removed (checked as removed apps are from now on, removedDue)
  assert.equal(missStep(a, T0 + 2 * DAY, day(T0 + 2 * DAY)), 'removed');
  assert.equal(missOpen(a), false);
  // found again: settled
  const b = {};
  missStep(b, T0, day(T0));
  assert.equal(missOpen(b), true);
  foundStep(b);
  assert.equal(missOpen(b), false);
});

test('gone: old records (removed before missAt existed) and the shown time', () => {
  assert.deepEqual(goneOf({ removed: true, removedAt: '2026-11-20' }), { at: Date.parse('2026-11-20'), sure: true });
  assert.deepEqual(goneOf({ removed: true, lastSeen: '2026-11-18' }), { at: Date.parse('2026-11-18'), sure: true });
  assert.deepEqual(goneOf({ removed: true }), { at: null, sure: true });
  assert.equal(goneOf({ removed: false, miss: 0 }), null);
  assert.equal(goneOf(null), null);
});

test('gone: removed apps are checked every run for 30 days, then once a week', () => {
  const D = { removedCheckDays: 30, removedCheckEveryDays: 7 };
  const at = (d) => Date.parse('2026-12-01') + d * DAY + 6 * H;
  const a = { removed: true, removedAt: '2026-12-01', missAt: at(-2), missT: at(0), miss: 3 };
  assert.equal(removedDue(a, at(1), D), true);
  assert.equal(removedDue(a, at(29), D), true);
  a.missT = at(29); // checked (still missing) on day 29
  assert.equal(removedDue(a, at(31), D), false);
  assert.equal(removedDue(a, at(35), D), false);
  assert.equal(removedDue(a, at(35) + 12 * H, D), true); // 6.5 days: a scheduled run that starts late still counts
  assert.equal(removedDue(a, at(36), D), true);
  // a record without missT: from its removal day
  assert.equal(removedDue({ removed: true, removedAt: '2026-10-01' }, at(0), D), true);
  // other settings
  assert.equal(removedDue(a, at(31), { removedCheckDays: 60, removedCheckEveryDays: 7 }), true);
});

test('gone: forgotten defaults.forgetRemovedAfterDays after the removal, never while only missing', () => {
  const at = (d) => Date.parse('2026-12-01') + d * DAY;
  const a = { removed: true, removedAt: '2026-12-01', missAt: at(-2) };
  assert.equal(removedForget(a, at(364), {}), false);
  assert.equal(removedForget(a, at(366), {}), true); // default 365
  assert.equal(removedForget(a, at(31), { forgetRemovedAfterDays: 30 }), true);
  assert.equal(removedForget(a, at(29), { forgetRemovedAfterDays: 30 }), false);
  assert.equal(removedForget({ missAt: at(0) }, at(1000), {}), false);
  assert.equal(removedForget({ removed: true, lastSeen: '2025-01-01' }, at(0), {}), true);
  assert.equal(removedForget({ removed: true }, at(0), {}), false); // no time at all: kept
});

test('gone: "not found" for very many apps at once counts no misses', () => {
  assert.equal(tooManyMissing(1, 0), false);
  assert.equal(tooManyMissing(20, 0), false);
  assert.equal(tooManyMissing(21, 50), true);
  assert.equal(tooManyMissing(100, 1000), false);
  assert.equal(tooManyMissing(300, 1000), true);
});

// What counts as a miss (collect.mjs and quick.mjs use isNotFound): only Google Play's "not found" for the app's page,
// as google-play-scraper reports it. "Too many requests", "busy", timeouts and network errors never count.
test('gone: only "not found" is a miss, never 429, 503, timeouts or network errors', () => {
  const err = (message, status) => Object.assign(new Error(message), status ? { status } : {});
  assert.equal(isNotFound(err('App not found (404)', 404)), true);
  for (const e of [
    err('Error requesting Google Play:Response code 429 (Too Many Requests)', 429),
    err('Error requesting Google Play:Response code 503 (Service Unavailable)', 503),
    err("Error requesting Google Play:Timeout awaiting 'request' for 30000ms"),
    err('Error requesting Google Play:getaddrinfo ENOTFOUND play.google.com'),
    err('Error requesting Google Play:Response code 500 (Internal Server Error)', 500),
    err('socket hang up'),
  ])
    assert.equal(isNotFound(e), false, e.message);
  assert.equal(busy(err('Error requesting Google Play:Response code 429 (Too Many Requests)', 429)), true);
});
