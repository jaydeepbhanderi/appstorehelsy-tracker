// Quick pass (every 3 hours, .github/workflows/daily.yml; also after the daily run, where it finds nothing to do).
// 1. Discovery (scripts/discover.mjs): new apps of every topic from Google Play's new-apps and movers charts, quick
//    searches and the pass's share of the rotating searches (scripts/slots.mjs: every search term once a day, spread
//    over the day's runs), added to data/apps.json at once (at most discovery.quickMaxMinutes). Topics that have not
//    had their first daily run yet (data/topics-state.json) wait for it.
// 2. Exact install count of the followed apps, kept in data/ticks.json (see scripts/ticks.mjs). Google updates each
//    app's count about once a day at its own time; checking every few hours shows when, so daily installs come from
//    Google's real updates and appear the same day for a newly found app. Tiered (config.json "counts", ticks.mjs
//    countDue): older apps with few daily installs are counted every 9 hours (counts.slowEveryHours), all others at
//    every pass. Google's update steps also go to data/series.json for good (scripts/series.mjs; the daily run does
//    the same).
// Nothing else is changed; the daily run (scripts/collect.mjs) judges every followed app again. A code push runs no
// quick pass (QUICK_SKIP, set by the workflow) unless the push also collected.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUICK_GATE, busy, discover, isNotFound, makeGate, markSeen, settleMs, syncTopics, topicStarts } from './discover.mjs';
import { searchSlots, slotLooks } from './slots.mjs';
import { foundStep, quickMiss, tooManyMissing } from './gone.mjs';
import { awayMap, updateSeriesFile } from './series.mjs';
import { addCheck, countDue, googleActive, newTicks, observe, prune } from './ticks.mjs';
import { loadTopics, oldData } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (f) => path.join(ROOT, f);
const TICKS_FILE = P('data/ticks.json');
const SERIES_FILE = P('data/series.json');
const RUN_FILE = P('data/last-run.json');
const STATE_FILE = P('data/topics-state.json');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
if (process.env.QUICK_SKIP === 'true') {
  console.log('Code push: no quick pass (the next scheduled pass does it).');
  process.exit(0);
}
const cfg = readJson(P('config.json'));
// Daily topics only ("track": "once" topics are never in the quick passes).
const TOPICS = loadTopics(ROOT);
const ON = new Set(TOPICS.map((t) => t.id));
const apps = readJson(P('data/apps.json'), {});
{
  const why = oldData(ROOT, apps);
  if (why) {
    console.error(`Old data format (${why}): run node scripts/migrate-topics.mjs first. Nothing done.`);
    process.exit(1);
  }
}
const seen = readJson(P('data/seen.json'), { v: 1, apps: {} });
seen.apps ||= {};
const now = Date.now();
const force = process.env.QUICK_FORCE === '1';
const run = readJson(RUN_FILE, null);
let ticks;
try {
  ticks = readJson(TICKS_FILE, null) || newTicks();
  if (!ticks.apps || typeof ticks.apps !== 'object') throw new Error('no "apps" in it');
} catch (e) {
  // Never overwrite a file that could not be read: someone can still repair it.
  console.log(`::warning::data/ticks.json could not be read (${e.message}); counts skipped.`);
  ticks = null;
}

// ---- 1. Discovery (skipped when the daily run or another quick pass did it in the last hour; QUICK_FORCE=1: anyway)
let disc = null;
let obs = [];
// Changed rules or search terms of a topic (scripts/discover.mjs syncTopics): its old verdicts are forgotten and
// older apps that join in the next day are baseline.
const state = readJson(STATE_FILE, {});
const state0 = JSON.stringify(state);
const changed = syncTopics(state, seen, TOPICS, cfg, now);
if (changed.length) console.log(`Rules or search terms changed: ${changed.join(', ')} (older apps that join now are baseline).`);
const { start, settle } = topicStarts(state, apps, TOPICS, now, settleMs(cfg), slotLooks(ROOT, cfg, now));
const started = TOPICS.filter((t) => start[t.id]);
if (started.length < TOPICS.length) console.log(`Waiting for their first daily run: ${TOPICS.filter((t) => !start[t.id]).map((t) => t.id).join(', ')}`);
// Right after the daily run in the same job (AFTER_COLLECT=true from the workflow) discovery is skipped: that run
// just looked at the same lists.
const afterCollect = process.env.AFTER_COLLECT === 'true';
let slots = null; // this pass's rotating search groups (scripts/slots.mjs)
if (afterCollect && !force) console.log('Right after the daily run: discovery skipped.');
else if (started.length && (force || now - (run?.disc?.at || 0) >= 50 * 60e3)) {
  slots = searchSlots(ROOT, cfg, now, 'quick');
  const r = await discover({
    cfg,
    topics: started,
    apps,
    seen,
    coreRank: readJson(P('data/core-rank.json'), {}),
    settle,
    iconDir: P('site/icons'),
    now,
    mode: 'quick',
    // the rotating searches whose turn it is, after the other lists (candidates judged like the quick searches')
    extra: slots.quickJobs(started),
    // one request at a time, 0.6 s apart: Google Play says "too many requests" quickly to the shared GitHub machines
    // (one 429 pauses a minute, a second one stops discovery until the next pass; the time cap cuts the end)
    gate: makeGate(QUICK_GATE),
    // one at a time needs a longer window: the lists (new-apps charts first, then movers, then searches) get at least
    // 60% of it, more when they found few candidates (discover.mjs listEndOf)
    deadline: now + (cfg.discovery?.quickMaxMinutes ?? 10) * 60e3,
    log: (s) => console.log(s),
  });
  disc = r.disc;
  obs = r.obs;
  // followed apps seen in the pass's lists: lastSeen today, as in the full run (some show up only in a pass's
  // rotating searches; collect.mjs keep() and the forget rule read it)
  markSeen(apps, r.passIds, now);
  slots.triedAll(r.tried);
  console.log(`Discovery: ${JSON.stringify(disc)}`);
  if (disc.warn) console.log(`::warning::${disc.warn}`);
} else if (started.length) console.log('Discovery ran less than an hour ago: skipped.');

// ---- 2. Counts (skipped when every count was checked in the last hour)
// got (inside google-play-scraper) has no default timeout, and it retries a timed-out request twice by itself:
// one try per request here (the loop below tries again once), 30 seconds at most.
const requestOptions = { timeout: { request: 30000 }, retry: { limit: 0 } };
let st = null;
let appsChanged = false; // missing / found again (scripts/gone.mjs)
if (ticks && !force && now - (ticks.checks?.at(-1) || 0) < 50 * 60e3) {
  console.log('Counts were checked less than an hour ago: count check skipped.');
} else if (ticks) {
  // Billed GitHub minutes: start no new app 10 minutes after this script started (at least 8 minutes for the counts),
  // and stop after 6 failures in a row (Google not answering).
  const stopAt = Math.max(now + 10 * 60e3, Date.now() + 8 * 60e3);
  let failRow = 0;
  const followed = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale && Object.keys(apps[id].topics || {}).some((t) => ON.has(t)));
  // first counts of the apps discovery just added (their pages were read a moment ago)
  for (const [id, t, v] of obs) observe(ticks, id, t, v);
  const fresh = new Set(obs.map((x) => x[0]));
  const { due, later } = countDue(followed, apps, ticks, Date.now(), cfg.counts, googleActive(ticks, Date.now()));
  const ids = due.filter((id) => !fresh.has(id));
  st = { at: now, apps: followed.length, due: due.length, later: later.length, ok: due.length - ids.length, fail: 0, stop: null };
  // 2 pages at a time; "too many requests" pauses a minute once, then one at a time, slower; a second one stops.
  const gate = makeGate({ n: 2, gapMs: 300, pauses: 1 });
  // Apps "not found" in the app's own country, the US and India: [[appId, time]] (scripts/gone.mjs: only missAt, the
  // daily run decides whether an app is removed)
  const missing = [];
  await gate.each(
    ids,
    async (id) => {
      try {
        let d = null;
        let err = null;
        for (const c of [...new Set([apps[id].cc || 'us', 'us', 'in'])]) {
          try {
            d = await gate.ask(() => gplay.app({ appId: id, lang: 'en', country: c, requestOptions }));
            break;
          } catch (e) {
            err = e;
            if (!isNotFound(e)) break;
          }
        }
        if (!d) throw err;
        if (Number.isFinite(d.maxInstalls) && d.maxInstalls > 0) {
          observe(ticks, id, Date.now(), d.maxInstalls);
          st.ok++;
        } else st.fail++;
        if (foundStep(apps[id])) appsChanged = true;
        failRow = 0;
      } catch (e) {
        st.fail++;
        if (gate.stop) st.stop ||= gate.stop; // Google is limiting us: ask nothing more
        else if (isNotFound(e)) missing.push([id, Date.now()]);
        else if (!busy(e) && ++failRow >= 6) st.stop = gate.stop = '6 failures in a row';
      }
    },
    stopAt,
  );
  if (missing.length) {
    st.missing = missing.length;
    if (tooManyMissing(missing.length, st.ok)) console.log(`::warning::Quick count check: "not found" for ${missing.length} apps; not counted as missing.`);
    else for (const [id, t] of missing) if (quickMiss(apps[id], t)) appsChanged = true;
  }
  // the limit, counted from the pass's start: 10 minutes, or more after a long discovery (8 minutes after it)
  if (!st.stop && st.ok + st.fail < due.length && Date.now() > stopAt) st.stop = `time limit (${Math.round((stopAt - now) / 60e3)} min)`;
  st.pauses = gate.paused;
  console.log(JSON.stringify(st));
  // Counts seen are kept even when the check stopped early; only a check of (almost) every due app counts as a
  // check (the others were counted at most slowEveryHours ago).
  if (st.ok >= due.length * 0.9) addCheck(ticks, now);
  if (!st.ok) console.log('::warning::Quick count check: Google Play answered for no app. No counts saved.');
  else {
    if (st.stop) console.log(`::warning::Quick count check stopped early (${st.stop}); ${st.ok} of ${due.length} due apps checked.`);
    // Google's update steps are kept for good in data/series.json (scripts/series.mjs), before old rows are pruned.
    const sr = updateSeriesFile(SERIES_FILE, ticks, { keepIds: new Set(Object.keys(apps)), now, away: awayMap(apps) });
    if (sr) st.series = sr.added;
    prune(ticks, now, new Set(Object.keys(apps)));
    fs.writeFileSync(TICKS_FILE, JSON.stringify(ticks));
  }
}

// ---- 3. Save what discovery found (apps, verdicts) and apps found missing or back, the topics' keys and the pass's
// stats (data/last-run.json)
if (disc || appsChanged) fs.writeFileSync(P('data/apps.json'), JSON.stringify(apps));
if (disc || changed.length) fs.writeFileSync(P('data/seen.json'), JSON.stringify(seen));
if (JSON.stringify(state) !== state0) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
// the rotating search groups searched in full (data/search-slots.json; nothing without discovery.searchGroups)
const slotRun = slots?.save();
if (slotRun) disc.slots = slotRun;
if (disc || st) {
  const out = readJson(RUN_FILE, null) || {};
  if (disc) out.disc = disc;
  if (st) out.quick = st;
  fs.writeFileSync(RUN_FILE, JSON.stringify(out, null, 2));
}
