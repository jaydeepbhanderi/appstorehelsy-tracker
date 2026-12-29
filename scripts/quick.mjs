// Quick pass (every 3 hours, .github/workflows/daily.yml; also after the daily run, where it finds nothing to do).
// 1. Discovery (scripts/discover.mjs): new apps of every topic from Google Play's new-apps and movers charts, quick
//    searches, the pass's share of the rotating searches (scripts/slots.mjs: every search term once a day, spread
//    over the day's runs) and of the topics' own titles as searches (discover.mjs titleJobs), added to data/apps.json at
//    once (at most discovery.quickMaxMinutes). A topic whose details were just changed gets all its searches at once. Topics
//    that have not had their first daily run yet (data/topics-state.json) wait for it. data/ask.json, when it is there: apps
//    handed over by their ids ({ appId: [country, topic id, ...] }), each looked at once for those topics, whatever its
//    title says, and then taken out of the file.
// 2. Exact install count of the followed apps, 100 in a request (scripts/batch.mjs), kept in data/ticks.json (see
//    scripts/ticks.mjs). Google updates each
//    app's count about once a day at its own time; checking every few hours shows when, so daily installs come from
//    Google's real updates and appear the same day for a newly found app. Tiered (config.json "counts", ticks.mjs
//    countDue): older apps with few daily installs are counted every 9 hours (counts.slowEveryHours), all others at
//    every pass. Google's update steps also go to data/series.json for good (scripts/series.mjs; the daily run does
//    the same).
// 3. Store listings (data/listings.json, scripts/listing.mjs) of the main apps (topics.mjs isMain): each count page also
//    records the listing it shows (no extra request); after the counts a small sweep of the due apps' country pages and the
//    icon pixel check. Not right after the daily run, which just did them.
// Nothing else is changed; the daily run (scripts/collect.mjs) judges every followed app again. A code push runs no
// quick pass (QUICK_SKIP, set by the workflow) unless the push also collected.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readApps, writeApps } from './apps.mjs';
import { batchClient } from './batch.mjs';
import { QUICK_GATE, busy, discover, failRun, isNotFound, markSeen, searchJobs, searchYear, settleMs, syncTopics, titleJobs, topicStarts } from './discover.mjs';
import { searchSlots, slotLooks } from './slots.mjs';
import { foundStep, quickMiss, tooManyMissing } from './gone.mjs';
import { awayMap, updateSeriesFile } from './series.mjs';
import { addCheck, countDue, dailyOf, googleActive, newTicks, observe, prune } from './ticks.mjs';
import { loadTopics, oldData } from './topics.mjs';
import { iconCheck, listingCfg, readListings, recordSnap, serializeListings, sweep, writeListings } from './listing.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (f) => path.join(ROOT, f);
const TICKS_FILE = P('data/ticks.json');
const SERIES_FILE = P('data/series.json');
const RUN_FILE = P('data/last-run.json');
const STATE_FILE = P('data/topics-state.json');
const LISTINGS_FILE = P('data/listings.json');
const ASK_FILE = P('data/ask.json');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
if (process.env.QUICK_SKIP === 'true') {
  console.log('Code push: no quick pass (the next scheduled pass does it).');
  process.exit(0);
}
const cfg = readJson(P('config.json'));
// Daily topics only ("track": "once" topics are never in the quick passes).
const TOPICS = loadTopics(ROOT);
const ON = new Set(TOPICS.map((t) => t.id));
const apps = readApps(ROOT);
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
const { client, gate: batchGate } = batchClient();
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

// ---- 1. Discovery (skipped when the daily run or another quick pass did it in the last hour and no topic was changed
// since; QUICK_FORCE=1: anyway)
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
else if (started.length && (force || changed.length || now - (run?.disc?.at || 0) >= 50 * 60e3)) {
  slots = searchSlots(ROOT, cfg, now, 'quick');
  // All searches of the topics whose rules or search terms have just changed (changed in Manage), then the rotating
  // searches whose turn it is, then the titles of the topics' own apps (candidates judged like the quick searches').
  const sug = readJson(P('data/suggest.json'), null)?.topics || {};
  const D = cfg.discovery || {};
  const all = started.filter((t) => changed.includes(t.id)).flatMap((t) => searchJobs(t, cfg, { sug: sug[t.id]?.terms || [], year: searchYear(now), maxSug: t.find?.suggestMax ?? D.suggestMax ?? 100 }));
  const titles = titleJobs(apps, started, now, { max: D.titlesQuick ?? 800, every: D.titleEveryDays ?? 30, inst: (id) => ticks?.apps?.[id]?.at(-1)?.[1] || apps[id].inst0 || 0, more: cfg.countries?.titles, pace: cfg.countries?.titlePace });
  const ask = readJson(ASK_FILE, {});
  const r = await discover({
    cfg,
    topics: started,
    apps,
    seen,
    ask,
    coreRank: readJson(P('data/core-rank.json'), {}),
    settle,
    now,
    mode: 'quick',
    extra: [...all, ...slots.quickJobs(started), ...titles],
    client,
    // two requests at a time, 0.7 s after each (one "too many requests" pauses a minute and goes on one at a time, a second
    // one stops discovery until the next pass; the time cap cuts the end)
    gate: batchGate(QUICK_GATE),
    // the lists (new-apps charts first, then movers, then searches, the apps' names last) get at least 60% of the time, more
    // when they found few candidates (discover.mjs listEndOf)
    deadline: now + (cfg.discovery?.quickMaxMinutes ?? 10) * 60e3,
    log: (s) => console.log(s),
  });
  disc = r.disc;
  obs = r.obs;
  // followed apps seen in the pass's lists: lastSeen today, as in the full run (some show up only in a pass's
  // rotating searches; collect.mjs keep() and the forget rule read it)
  markSeen(apps, r.passIds, now);
  slots.triedAll(r.tried);
  if (r.asked.size) {
    const left = Object.entries(ask).filter(([id]) => !r.asked.has(id));
    if (left.length) fs.writeFileSync(ASK_FILE, JSON.stringify(Object.fromEntries(left)));
    else fs.rmSync(ASK_FILE);
    console.log(`Apps handed over (data/ask.json): ${r.asked.size} looked at, ${left.length} left for the next pass.`);
  }
  console.log(`Discovery: ${JSON.stringify(disc)}`);
  if (disc.warn) console.log(`::warning::${disc.warn}`);
} else if (started.length) console.log('Discovery ran less than an hour ago: skipped.');

// ---- 2. Counts (skipped when every count was checked in the last hour)
let st = null;
// (whole minutes: the times of one request's apps are then the same, and the file stays small in git)
const minute = () => Math.floor(Date.now() / 60e3) * 60e3;
let appsChanged = false; // missing / found again (scripts/gone.mjs)
// Store listings (scripts/listing.mjs; config.json "listing"): only with listing.quickPerRun above 0 (0: the daily run alone
// does the listing work, and the big file changes once a day), when the counts run, but not right after the daily run (it just
// did the listing work). A damaged file: no listing work, and the file is never overwritten. ls: this
// pass's listing stats (data/last-run.json "listing").
const LC = listingCfg(cfg);
const today = new Date(now).toISOString().slice(0, 10);
let listings = null;
let ls = null;
let countsUntil = 0; // the counts' time limit (the sweep starts nothing after it)
const counted = new Set(); // apps whose page answered in this pass
// The store listing a count page shows, under the country that answered (hl=en). A problem here never costs the count.
function noteListing(id, cc, L) {
  if (!ls || apps[id].s) return;
  try {
    if (!L) ls.miss++;
    else {
      ls.snaps++;
      ls.changed += recordSnap(listings, id, cc, L, today, { keep: LC.historyKeep }).length;
    }
  } catch (e) {
    ls.error ||= String(e?.message || e).slice(0, 120);
  }
}
if (ticks && !force && now - (ticks.checks?.at(-1) || 0) < 50 * 60e3) {
  console.log('Counts were checked less than an hour ago: count check skipped.');
} else if (ticks) {
  // Start no new app 10 minutes after this script started (at least 8 minutes for the counts), and stop after 6 failed
  // requests in a row (Google not answering).
  const stopAt = Math.max(now + 10 * 60e3, Date.now() + 8 * 60e3);
  countsUntil = stopAt;
  if (!afterCollect && LC.quickPerRun > 0) {
    listings = readListings(LISTINGS_FILE);
    if (listings) ls = { snaps: 0, miss: 0, changed: 0 };
    else console.log('::warning::data/listings.json could not be read: store listings skipped in this pass (the file is kept as it is).');
  }
  const row = failRun();
  const followed = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale && Object.keys(apps[id].topics || {}).some((t) => ON.has(t)));
  // first counts of the apps discovery just added (their pages were read a moment ago)
  for (const [id, t, v] of obs) observe(ticks, id, t, v);
  const fresh = new Set(obs.map((x) => x[0]));
  const { due, later } = countDue(followed, apps, ticks, Date.now(), cfg.counts, googleActive(ticks, Date.now()));
  const ids = due.filter((id) => !fresh.has(id));
  st = { at: now, apps: followed.length, due: due.length, later: later.length, ok: due.length - ids.length, none: 0, fail: 0, stop: null };
  // 100 apps in a request, two requests at a time; "too many requests" pauses a minute once, then one at a time, slower; a
  // second one stops.
  const gate = batchGate({ n: 2, gapMs: 700, pauses: 1 });
  // Apps "not found" in the app's own country, the US and India: [[appId, time]] (scripts/gone.mjs: only missAt, the
  // daily run decides whether an app is removed)
  const missing = [];
  await gate.each(
    ids,
    async (id) => {
      try {
        let d = null;
        let cc = null;
        let err = null;
        for (const c of [...new Set([apps[id].cc || 'us', 'us', 'in'])]) {
          try {
            d = await gate.ask(() => client.app(id, c));
            cc = c;
            break;
          } catch (e) {
            err = e;
            if (!isNotFound(e)) break;
          }
        }
        if (!d) throw err;
        counted.add(id);
        noteListing(id, cc, d.L);
        if (Number.isFinite(d.maxInstalls) && d.maxInstalls > 0) {
          observe(ticks, id, minute(), d.maxInstalls);
          st.ok++;
        } else st.none++; // a new app without an install count yet: its page answered
        if (foundStep(apps[id])) appsChanged = true;
        row.ok();
      } catch (e) {
        st.fail++;
        if (gate.stop) st.stop ||= gate.stop; // Google is limiting us: ask nothing more
        else if (isNotFound(e)) missing.push([id, Date.now()]);
        else if (!busy(e) && row.fail(e) >= 6) st.stop = gate.stop = '6 failures in a row';
      }
    },
    stopAt,
  );
  if (missing.length) {
    st.missing = missing.length;
    if (tooManyMissing(missing.length, st.ok + st.none)) console.log(`::warning::Quick count check: "not found" for ${missing.length} apps; not counted as missing.`);
    else for (const [id, t] of missing) if (quickMiss(apps[id], t)) appsChanged = true;
  }
  // the limit, counted from the pass's start: 10 minutes, or more after a long discovery (8 minutes after it)
  if (!st.stop && st.ok + st.none + st.fail < due.length && Date.now() > stopAt) st.stop = `time limit (${Math.round((stopAt - now) / 60e3)} min)`;
  st.pauses = gate.paused;
  console.log(JSON.stringify(st));
  // Counts seen are kept even when the check stopped early; only a check of (almost) every due app counts as a
  // check (the others were counted at most slowEveryHours ago).
  if (st.ok + st.none >= due.length * 0.9) addCheck(ticks, now);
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

// ---- 3. Store listings: a small sweep of the apps counted in this pass (scripts/listing.mjs sweep, as in the daily run,
// scripts/collect.mjs step 7), only when the counts ran and Google stopped nothing (discovery's gate stops only on "too
// many requests"): at most listing.quickPerRun pages and listing.quickMaxMinutes minutes, and nothing new after the
// counts' time limit. Then the icon pixel check, with the same time at most (a slow image host never holds the pass
// back; an icon pair not started in time is tried again next time, at no cost to its tries).
if (ls && st && !st.stop && !disc?.stop) {
  try {
    const t0 = Date.now();
    const active = googleActive(ticks, t0);
    // installs a day from the counts (ticks.mjs dailyOf; 0 when not known yet): fast apps first, and swept more often
    const momentum = (id) => dailyOf(ticks.apps[id], t0, active, apps[id]?.away)?.d1 ?? 0;
    const log = (x) => console.log(x);
    const sw = (ls.sweep = await sweep(listings, {
      ids: [...counted].filter((id) => !apps[id].s),
      apps,
      momentum,
      cfg: LC,
      today,
      fetchPage: (appId, country, lang) => client.app(appId, country, lang),
      gate: batchGate({ n: 1, gapMs: 700, pauses: 0 }),
      workers: 300,
      gapMs: 0,
      maxReq: LC.quickPerRun,
      deadline: Math.min(t0 + LC.quickMaxMinutes * 60e3, countsUntil),
      log,
    }));
    sw.min = Math.round((Date.now() - t0) / 6e3) / 10;
    const iconsUntil = Date.now() + LC.quickMaxMinutes * 60e3;
    const ic = (ls.icons = await iconCheck(listings, { max: LC.iconChecks, until: iconsUntil, today, log }));
    console.log(
      `Store listings: ${ls.snaps} from the count pages (${ls.changed} changes); sweep: ${sw.apps} of ${sw.due} due apps${sw.late ? ` (+${sw.late} late default-language pages)` : ''}, ${sw.req} requests ` +
        `(${sw.na} not available, ${sw.fail} failed), ${sw.changed} changes${sw.stop ? ` (stopped: ${sw.stop})` : ''}; icon check: ${ic.pairs} pairs ` +
        `(${ic.same} same, ${ic.diff} different, ${ic.fail} unknown).`,
    );
    if (sw.dropped) console.log(`::warning::Store listing sweep: "not found" for ${sw.dropped} pages, most of its answers: not saved as "not available" (Google Play failing, or its pages changed).`);
  } catch (e) {
    ls.error ||= String(e?.message || e).slice(0, 120);
    console.log(`::warning::Store listing sweep not finished: ${ls.error}`);
  }
} else if (ls) console.log(`Store listing sweep skipped: ${st?.stop ? `the counts stopped (${st.stop})` : `discovery was stopped (${disc?.stop})`}.`);

// ---- 4. Save what discovery found (apps, verdicts) and apps found missing or back, the topics' keys, the store
// listings (only when their text changed) and the pass's stats (data/last-run.json)
if (disc || appsChanged) writeApps(ROOT, apps);
if (disc || changed.length) fs.writeFileSync(P('data/seen.json'), JSON.stringify(seen));
if (JSON.stringify(state) !== state0) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
// the rotating search groups searched in full (data/search-slots.json; nothing without discovery.searchGroups)
const slotRun = slots?.save();
if (slotRun) disc.slots = slotRun;
if (ls) {
  try {
    ls.apps = Object.keys(listings.apps).length;
    const text = serializeListings(listings);
    ls.wrote = false;
    if (!fs.existsSync(LISTINGS_FILE) || fs.readFileSync(LISTINGS_FILE, 'utf8') !== text) {
      writeListings(LISTINGS_FILE, text);
      ls.wrote = true;
    }
  } catch (e) {
    ls.error ||= String(e?.message || e).slice(0, 120);
    console.log(`::warning::data/listings.json not updated: ${ls.error}`);
  }
}
if (disc || st) {
  const out = readJson(RUN_FILE, null) || {};
  if (disc) out.disc = disc;
  if (st) out.quick = st;
  if (ls) out.listing = ls;
  fs.writeFileSync(RUN_FILE, JSON.stringify(out, null, 2));
}
