// Apps Google Play no longer shows: their page is "not found" (HTTP 404) in every country the tracker tries.
// Google gives no reason: it can be a suspension by Google, an app its developer unpublished, or a region block, so the
// page says "Removed from Google Play" and that the tracker cannot tell which.
// Fields in data/apps.json (pure parts here; collect.mjs and quick.mjs do the requests):
//   missAt   ms: the first check that found the app missing in every country (cleared when it is found again)
//   missLast ms: the latest check (daily run or quick pass) that found it missing (cleared when it is found again)
//   miss     runs in a row (at least 12 hours apart, so a re-run counts once) whose app page check found it missing
//   missT    ms: the latest run that counted in `miss`
//   removed  true after MISS_RUNS runs in a row ("sure"), removedAt = that day (YYYY-MM-DD)
//   away     [[from, to], ...] the times the app was not on Google Play (from = missAt, to = missLast), added when it is
//            found again (the latest AWAY_KEEP). Its first Google update after a return holds no installs of the days
//            it was away: scripts/series.mjs and ticks.mjs dailyOf count that step's days from `to` on, and the page's
//            chart marks those days (site/h/<appId>.json "away").
// Only "not found" counts: "too many requests" (429), "busy" (503), timeouts and other errors never do. A quick pass
// (quick.mjs) that finds an app missing may set missAt, never `miss` or `removed`.
// Removed apps stay in data/apps.json with their last numbers (the page shows them as removed, scripts/build.mjs) for
// defaults.forgetRemovedAfterDays (365). They are checked again by every daily run for defaults.removedCheckDays (30)
// days, then once every defaults.removedCheckEveryDays (7) days, so an app that comes back is noticed.
export const DAY = 864e5;
export const MISS_RUNS = 3;
export const RUN_GAP = 12 * 3600e3;
export const AWAY_KEEP = 20;

const removedTime = (a) => {
  const t = Date.parse(a.removedAt || '');
  return Number.isNaN(t) ? (a.missAt ?? null) : t;
};

// The page's "gone" field of an app (null for an app Google Play still shows): { at, sure }.
export function goneOf(a) {
  if (!a) return null;
  if (a.removed) {
    const at = a.missAt ?? removedTime(a) ?? (Date.parse(a.lastSeen || a.firstSeen || '') || null);
    return { at, sure: true };
  }
  if (Number.isFinite(a.missAt)) return { at: a.missAt, sure: false };
  return null;
}

// A daily run's app page check found the app missing in every country. Returns 'removed' when this makes it sure.
export function missStep(a, now, today) {
  if (!Number.isFinite(a.missAt)) a.missAt = now;
  if (!(a.missLast >= now)) a.missLast = now;
  if (Number.isFinite(a.missT) && now - a.missT < RUN_GAP) return null; // the same run again (a re-run, a push)
  a.missT = now;
  a.miss = (a.miss || 0) + 1;
  if (a.miss >= MISS_RUNS && !a.removed) {
    a.removed = true;
    a.removedAt = today;
    return 'removed';
  }
  return null;
}

// A quick pass found the app missing (in the countries it tried): the first and the latest miss time only. Returns true
// when the first miss time is new (the page shows the app as "not found" from now on).
export function quickMiss(a, now) {
  if (!(a.missLast >= now)) a.missLast = now;
  if (Number.isFinite(a.missAt)) return false;
  a.missAt = now;
  return true;
}

// The app page answered: the app is back (or was never gone). Returns true when something changed. The time it was
// missing goes to `away` (from its first to its latest miss).
export function foundStep(a) {
  const had = a.removed || a.missAt != null || a.miss || a.missT != null || a.removedAt != null || a.missLast != null;
  if (!had) return false;
  const from = Number.isFinite(a.missAt) ? a.missAt : removedTime(a);
  const to = [a.missLast, a.missT, from].find(Number.isFinite);
  if (Number.isFinite(from)) a.away = [...awayOf(a), [from, Math.max(from, to)]].slice(-AWAY_KEEP);
  a.removed = false;
  a.miss = 0;
  delete a.missAt;
  delete a.missLast;
  delete a.missT;
  delete a.removedAt;
  return true;
}

// The app's `away` list, checked: [[from, to], ...] (ms, from <= to).
export const awayOf = (a) => (Array.isArray(a?.away) ? a.away.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[0] <= x[1]) : []);
// End of the latest time away that ended before time t (the last check that still found the app missing), or null.
export function awayEnd(away, t = Infinity) {
  let b = null;
  for (const x of Array.isArray(away) ? away : []) if (Array.isArray(x) && Number.isFinite(x[1]) && x[1] < t && !(b >= x[1])) b = x[1];
  return b;
}

// Is the app missing, and that not settled yet (not confirmed as removed, not cleared by a find)? Then every daily run
// checks it (scripts/collect.mjs keep), also when it would turn stale (not seen in a list for long, barely growing),
// so 3 misses in a row confirm the removal or a find clears it: the page's "checking" is true.
export const missOpen = (a) => !a?.removed && a?.missAt != null;

// Is a removed app checked again in this daily run? Every run for removedCheckDays days after its removal, then once
// every removedCheckEveryDays days (12 hours early is fine: GitHub starts scheduled runs late).
export function removedDue(a, now, defaults = {}) {
  const t0 = removedTime(a) ?? now;
  if (now - t0 < (defaults.removedCheckDays ?? 30) * DAY) return true;
  const last = Number.isFinite(a.missT) ? a.missT : t0;
  return now - last >= (defaults.removedCheckEveryDays ?? 7) * DAY - RUN_GAP;
}

// Is a removed app forgotten now (with its history)? defaults.forgetRemovedAfterDays (365) after its removal.
export function removedForget(a, now, defaults = {}) {
  if (!a.removed) return false;
  const t0 = removedTime(a) ?? Date.parse(a.lastSeen || a.firstSeen || '');
  return Number.isFinite(t0) && now - t0 > (defaults.forgetRemovedAfterDays ?? 365) * DAY;
}

// Google answered "not found" for too many apps at once (an outage, a changed page): such a run counts no misses.
export const tooManyMissing = (missing, checked) => missing > Math.max(20, 0.2 * (missing + checked));
