// Daily collector, for every switched-on topic (topics/<id>.json; rules in scripts/topics.mjs).
// 1. Finds apps: Google Play's new-apps and movers charts (scripts/discover.mjs), each topic's searches (seed terms
//    in countries.search, its rank term in every chart country, local-language terms, "new / 2027 / lite ..."
//    modifier terms, Google's suggestions refreshed weekly in data/suggest.json), the titles of the topics' own apps as
//    searches (discover.mjs titleJobs, each once in discovery.titleEveryDays), the Top free charts of the topics'
//    categories in countries.charts (country ranks), all three charts of the other countries (discover.mjs wideCharts: only
//    to find apps), similar apps of each topic's leaders (every day) and of every other followed app (once in
//    discovery.similarEveryDays), and the other apps of the topics' developers (each account every third day, the leaders'
//    every day, in the US store and in the account's own country's). A search gives all apps that Google Play has for it,
//    about 250; many searches or apps go in one request (scripts/batch.mjs).
// 2. Judges every app page per topic (topics.mjs classify; the page never shows or saves the description). An app
//    joins a topic on one "keep" (follow rule: new apps of any size, older apps from minInstallsOld installs) and
//    leaves after defaults.leaveAfterDrops daily "drop" verdicts in a row (one per daily snapshot; at once after a change of
//    the topic's rules), or at once when it is older than newDays and under minInstallsOld installs. An app is followed while
//    it is in a topic: its page is read in every run.
//    Apps judged "not in the topic" go to data/seen.json and are not asked for again for discovery.seenKeepDays;
//    apps that leave a topic are remembered there ("left"), so if they come back they keep their first find.
// 3. Saves each followed app's exact total install count for today in data/history.json (and data/ticks.json; Google's
//    update steps for good, as installs per day, in data/series.json: scripts/series.mjs).
// 4. Saves app details, country chart ranks and per-topic search ranks (sr) in data/apps.json (small apps, topics.mjs
//    isMain, in data/apps-small.json: scripts/apps.mjs).
// 5. Fetches the review languages of some of the main apps (data/reviews.json, for the country andaaj).
// 6. Saves each main app's store listing (data/listings.json, scripts/listing.mjs): its page of step 2 shows it
//    (no extra request); then a sweep of the due apps' pages without a country and in each listing country (custom
//    store listings, default language) and the icon pixel check.
// The first run of a newly switched-on topic is its baseline (data/topics-state.json "start"): its apps are marked
// base, so the page does not show them all as "found today". For about a day after it, and after a change of the
// topic's rules or search terms, older apps that join are baseline too (discover.mjs joinFields).
// Daily installs are worked out later (scripts/build.mjs) from Google's count updates (data/ticks.json,
// scripts/ticks.mjs) and from the difference between days.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readApps, writeApps } from './apps.mjs';
import { batchClient } from './batch.mjs';
import {
  busy,
  byCountry,
  dateDue,
  dayNo,
  devStores,
  devVia,
  discover,
  failRun,
  farIcon,
  firstDate,
  isNewIn,
  isoDate,
  joinFields,
  leftOf,
  leftPrune,
  leftPut,
  noteRow,
  pageElsewhere,
  prepTopics,
  releaseDates,
  saveIcon,
  searchJobs,
  searchYear,
  seenPut,
  settleMs,
  slotOf,
  statusOf,
  suggestJobs,
  suggestPick,
  syncTopics,
  titleAsked,
  titleJobs,
  titleVia,
  topCharts,
  topicStarts,
  viaCountry,
  wideCharts,
} from './discover.mjs';
import { est30, r30, relMsOf, reviewsDue, rowDate } from './geo.mjs';
import { backupSkip, isRerun, searchSlots, slotLooks } from './slots.mjs';
import { addCheck, newTicks, observe, prune, seedLook } from './ticks.mjs';
import { iconIdsOf } from './once.mjs';
import { awayMap, updateSeriesFile } from './series.mjs';
import { foundStep, missStep, removedDue, removedForget, tooManyMissing } from './gone.mjs';
import { classify, dailyStep, followOk, isDaily, isMain, loadTopics, oldData, prefilter, topicKeys } from './topics.mjs';
import { iconCheck, listingCfg, pruneListings, readListings, recordSnap, serializeListings, sweep, writeListings } from './listing.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (f) => path.join(ROOT, f);
const HIST_FILE = P('data/history.json');
const RUN_FILE = P('data/last-run.json');
const REV_FILE = P('data/reviews.json');
const TICKS_FILE = P('data/ticks.json');
const SERIES_FILE = P('data/series.json');
const SEEN_FILE = P('data/seen.json');
const CORE_FILE = P('data/core-rank.json');
const SUG_FILE = P('data/suggest.json');
const STATE_FILE = P('data/topics-state.json');
const LISTINGS_FILE = P('data/listings.json');
const ICON_DIR = P('site/icons');

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const cfg = readJson(P('config.json'));
// Daily topics only: one-time topics ("track": "once", data in data/once/<id>.json) are never searched, charted or
// counted here, and their apps are not added to data/apps.json.
const TOPICS = loadTopics(ROOT);
// Not a failure: every topic is one-time (or switched off); the run goes on with its quick pass and the page.
if (!TOPICS.length) {
  console.log('::notice::No topic is tracked daily (topics/*.json "on": true, "track": "daily"): nothing to collect.');
  process.exit(0);
}
const ON = new Set(TOPICS.map((t) => t.id));
// One-time topics that were tracked daily before ("Stop daily"): apps only in them are not looked at any more, but they
// keep their data and history here (marked stale), so daily tracking can resume.
const PAUSED = new Set(loadTopics(ROOT, { once: true }).filter((t) => !isDaily(t)).map((t) => t.id));
const paused = (a) => Object.keys(a?.topics || {}).some((t) => PAUSED.has(t));
// Looks of the topics (data/once/<id>.json, written by topic requests): their apps keep their icons; a topic's look
// gives its apps their first find when the topic's daily tracking starts.
const ONCE_DIR = P('data/once');
const looks = fs.existsSync(ONCE_DIR)
  ? fs.readdirSync(ONCE_DIR).filter((f) => f.endsWith('.json')).map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(ONCE_DIR, f), 'utf8'));
      } catch {
        return null;
      }
    }).filter(Boolean)
  : [];
const lookOf = Object.fromEntries(looks.filter((d) => ON.has(d.id)).map((d) => [d.id, d.apps || {}]));
const lookLeft = (id, tid) => {
  const r = lookOf[tid]?.[id];
  return r && Number.isFinite(r.fd) ? [r.fd, Array.isArray(r.via) ? r.via : [], Boolean(r.base)] : null;
};
const apps = readApps(ROOT);
{
  const why = oldData(ROOT, apps);
  if (why) {
    console.error(`Old data format (${why}): run node scripts/migrate-topics.mjs first. Nothing collected.`);
    process.exit(1);
  }
}
const hist = readJson(HIST_FILE, { snaps: [], apps: {} });
// Recent chart positions: hist.ranks[appId]["country|CHART"] = { snapshotIndex: position }, kept for the last
// RANK_KEEP snapshots only (enough for a 7-day movement). The chart name is in the key, so a position is never
// compared with one from a different chart.
hist.ranks ||= {};
const RANK_KEEP = 12;
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
const DAY = 864e5;
// Apps judged "not in a topic": appId -> [title, released, genre, install bucket, day judged, { topic: verdict }]
const seen = readJson(SEEN_FILE, { v: 1, apps: {} });
seen.apps ||= {};
const SEEN_DAYS = cfg.discovery?.seenKeepDays ?? 45;
const coreRankPrev = readJson(CORE_FILE, {});
const state = readJson(STATE_FILE, {});
const LEAVE_AFTER = cfg.defaults?.leaveAfterDrops ?? 3;
// Store listings of the followed apps (scripts/listing.mjs; config.json "listing"). A damaged file: no listing work in
// this run, and the file is never overwritten (someone can still repair it).
const LC = listingCfg(cfg);
const listings = readListings(LISTINGS_FILE);
if (!listings) console.log('::warning::data/listings.json could not be read: store listings are not updated in this run (the file is kept as it is).');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isNotFound = (e) => e?.status === 404 || /\b404\b|not found/i.test(String(e?.message || e));
async function pool(items, n, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const k = next++;
        await fn(items[k], k);
      }
    })
  );
}
const inTopics = (a) => Object.keys(a?.topics || {}).filter((t) => ON.has(t));

// Bump when the collector starts saving different data: the next code push then collects again at once
// (instead of waiting for the daily run), so the page never shows old data under new labels.
const COLLECT_VERSION = 4;
const rankTerms = Object.fromEntries(TOPICS.map((t) => [t.id, String(t.find?.rankTerm || '').toLowerCase()]));
const defTopic = TOPICS.find((t) => t.id === cfg.defaultTopic) || TOPICS[0];
const stats = {
  v: COLLECT_VERSION,
  rankTerm: rankTerms[defTopic.id],
  rankTerms,
  date: today,
  at: now,
  terms: 0,
  search: 0,
  searchFail: 0,
  searchHits: 0,
  chart: 0,
  chartFail: 0,
  chartHits: 0,
  similar: 0,
  similarFail: 0,
  developers: 0,
  developersFail: 0,
  details: 0,
  detailsFail: 0,
  removed: 0,
  newApps: 0,
  newIcons: 0,
  topics: Object.fromEntries(TOPICS.map((t) => [t.id, { search: 0, searchFail: 0, searchHits: 0, members: 0, joined: 0, found: 0, left: 0 }])),
};
const prevRun = readJson(RUN_FILE, null);
stats.ci = Boolean(process.env.GITHUB_ACTIONS);
stats.event = process.env.GITHUB_EVENT_NAME || 'local';
// Store listings (step 6): listings recorded from today's app pages, followed apps' pages whose listing could not be
// read, changes seen (history entries); the sweep and the icon check add their own stats
const ls = (stats.listing = listings ? { snaps: 0, miss: 0, changed: 0 } : { skipped: 'data/listings.json could not be read' });

// Changed rules or search terms (data/topics-state.json keys): verdicts of the old rules are forgotten and the topic
// settles. Topics switched on since the last run (or switched off and on again) have no start yet: this run is
// their baseline.
const changedTopics = syncTopics(state, seen, TOPICS, cfg, now);
// Topics whose rules or search terms changed after the latest daily snapshot (also when a quick pass noticed it): all their
// searches are made now, and an app that the new rules leave out goes at once.
const changedNow = new Set(TOPICS.map((t) => t.id).filter((id) => state[id]?.changedAt > (hist.snaps.at(-1) ?? 0)));
const { start: starts, first: firstRun, settle } = topicStarts(state, apps, TOPICS, now, settleMs(cfg), slotLooks(ROOT, cfg, now));
// A code push should not add an off-schedule snapshot (daily installs need ~24h steps). It collects only when the
// latest data is not from the daily job, is more than 20 hours old, comes from an older collector, or a topic was
// switched on (its first run should not wait for the night).
if (stats.event === 'push' && prevRun?.ci && prevRun.v === COLLECT_VERSION && now - prevRun.at < 20 * 3600e3 && !firstRun.length) {
  console.log('Push run: the daily job already collected recent data, so collection is skipped.');
  process.exit(0);
}
// A scheduled run collects only when no daily data was saved in the last BACKUP_HOURS hours (set by the workflow: 2
// before 22:17 for the 22:17 run, 12 before 04:17 for 04:17, its backup, 24 for the other quick passes; the 22:17 run
// also when a topic waits for its first run; scripts/slots.mjs backupSkip). From here on this run collects: "tried"
// and the hours since the latest daily data tell the workflow's last step how to report a failure.
{
  const wait = backupSkip(process.env, hist.snaps, now, firstRun.length);
  if (wait) {
    console.log(`Daily data was saved ${wait.ago.toFixed(1)} hours ago (less than ${+wait.hours.toFixed(1)}), so collection is skipped.`);
    process.exit(0);
  }
  const ago = hist.snaps.length ? Math.floor((now - hist.snaps.at(-1)) / 3600e3) : -1;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `tried=true\nago=${ago}\n`);
}
if (firstRun.length) console.log(`First run of ${firstRun.join(', ')}: their apps are the baseline (not "found today").`);
if (changedTopics.length) console.log(`Rules or search terms changed: ${changedTopics.join(', ')} (older apps that join now are baseline).`);
const base = new Set(firstRun);
const topics = prepTopics(TOPICS, cfg, base, settle);
stats.base = firstRun;
stats.settle = [...settle];

// Apps whose topics were all switched off are no longer followed ("left" keeps when they were found). Apps of a topic
// that stopped daily tracking stay (stale, not looked at).
for (const id of Object.keys(apps)) {
  if (!inTopics(apps[id]).length && !paused(apps[id])) {
    console.log(`Not in any switched-on topic any more: ${id}`);
    for (const [t, m] of Object.entries(apps[id].topics || {})) leftPut(seen, id, t, m, today);
    delete apps[id];
    stats.offTopic = (stats.offTopic || 0) + 1;
  }
}

const { client, gate: batchGate } = batchClient();
// Google Play answers "too many requests" (HTTP 429) quickly to the shared GitHub machines: many searches, charts or apps go
// in one request (scripts/batch.mjs), and the list requests go one at a time, 0.7 s apart, like the Market's daily check
// (about 900 requests without trouble). A 429 pauses them (1, 2, 3, 4 minutes) and slows them down; after 4 pauses they stop.
// Time limits (minutes from the start), so the job (60+ minutes at most) always ends in time and saves what it has:
// no search starts after LIST_MIN - 8 (the charts, similar and developer pages keep 8 minutes), no list request after LIST_MIN
// (charts get at least 8 minutes, similar/developer pages 3; the apps' titles as searches come last, in the time left, at
// most discovery.titleMaxMinutes), no app page after PAGE_MIN; reviews then take 4 at most.
const LIST_MIN = cfg.discovery?.listMaxMinutes ?? 30;
const PAGE_MIN = cfg.discovery?.pageMaxMinutes ?? 44;
const listUntil = now + LIST_MIN * 60e3;
const searchUntil = listUntil - 8 * 60e3;
const pagesUntil = now + PAGE_MIN * 60e3;
const listGate = () => batchGate({ n: 1, gapMs: 700, pauses: 4, many: 300 });
const gate = listGate();
const log = (s) => console.log(s);
const searchRank = {}; // topic -> appId -> { country: position in the topic's rank-term search (top rankTop) }
const coreRank = {}; // topic -> appId -> best position in the topic's core searches
const chartRank = {}; // appId -> { country: { c: category, p: position } }
const seenToday = new Set(); // apps seen in a list today that passed a topic's title check (or are followed)
const cands = new Map(); // apps to judge from their page: appId -> { row, via, todo: Set of topics }
const candCtx = (cr) => ({ topics, apps, seen, coreRank: cr, now, seenDays: SEEN_DAYS });
const RANK_TOP = cfg.rankTop || 30;

// ---- 1. New-apps and movers charts (the quick pass's lists; candidates are judged with the others below)
// Own gate: "too many requests" from these two charts (not part of google-play-scraper) must not stop the searches
// and Top free charts below.
{
  const d = await discover({ cfg, topics: TOPICS, apps, seen, coreRank: coreRankPrev, base, settle, searches: false, pages: false, client, gate: batchGate({ n: 1, gapMs: 700, pauses: 2 }), deadline: now + 6 * 60e3, now, mode: 'daily', log });
  stats.disc = d.disc;
  console.log(`New-apps and movers charts: ${d.disc.req} requests, ${d.disc.rows} rows, ${d.cands.size} candidates${d.disc.stop ? ` (stopped: ${d.disc.stop})` : ''}.`);
  for (const id of d.passIds) seenToday.add(id);
  for (const [id, c] of d.cands) cands.set(id, c);
  if (d.disc.warn) console.log(`::warning::${d.disc.warn}`);
}

// ---- 2. Searches per topic: seed, local, modifier and suggestion terms (each gives about 250 apps)
const SUG_DAYS = cfg.discovery?.suggestRefreshDays ?? 7;
const SUG_MAX = cfg.discovery?.suggestMax ?? 100;
// a topic can keep fewer suggestion searches (find.suggestMax; requested topics: 30)
const sugMax = (t) => t.find?.suggestMax ?? SUG_MAX;
const year = searchYear(now);
const sug = readJson(SUG_FILE, { v: 1, topics: {} });
sug.topics ||= {};
for (const t of TOPICS) {
  const key = JSON.stringify([t.find?.suggestFrom, t.find?.local, t.find?.rankTerm, t.find?.termExclude, cfg.countries?.quickSearch, sugMax(t), year]);
  const old = sug.topics[t.id];
  if (old && old.key === key && now - old.at < SUG_DAYS * DAY) continue;
  const jobs = suggestJobs(t, cfg);
  const results = [];
  await gate.each(
    jobs,
    async (j) => {
      try {
        results.push([j, await gate.ask(() => client.suggest(j[0], j[1], j[2]))]);
      } catch {}
    },
    searchUntil,
  );
  // keep the old list when most requests failed
  if (results.length >= jobs.length / 2 || !old) {
    results.sort((x, y) => jobs.indexOf(x[0]) - jobs.indexOf(y[0]));
    sug.topics[t.id] = { at: now, key, terms: suggestPick(results, t, { year, max: sugMax(t) }) };
  }
  stats.suggest = (stats.suggest || 0) + jobs.length;
}
const searchRows = []; // [row, via, topic] (candidates are noted after all searches: soft titles need today's core rank)
// The rotating searches of this run: the groups whose turn it is (discovery.searchGroups, scripts/slots.mjs; the quick
// passes search the other groups), else one of searchRotateDays groups a day.
const slots = searchSlots(ROOT, cfg, now, 'daily');
const topicJobs = TOPICS.map((t) => {
  // (a topic that is new or whose details changed: all its searches, not only the groups whose turn it is)
  const opts = slots.on && (base.has(t.id) || changedNow.has(t.id)) ? { ...slots.opts, pick: null } : slots.opts;
  const jobs = slots.add(searchJobs(t, cfg, { sug: sug.topics[t.id]?.terms || [], year, maxSug: sugMax(t), ...opts }));
  const ts = stats.topics[t.id];
  ts.jobs = jobs.length;
  ts.terms = new Set(jobs.map((j) => j.term.toLowerCase())).size;
  stats.terms += ts.terms;
  searchRank[t.id] = {};
  coreRank[t.id] = {};
  return [t, jobs];
});
// With discovery.searchGroups every topic's core, rank-term and local searches first, then the rotating groups, oldest
// first (slots.order): a stop or the time cap then cuts rotating searches, not a later topic's ranks. Else topic by topic.
// All in one line, those of the same country together (discover.mjs byCountry), so that they go in one request.
const queue = byCountry(slots.order(topicJobs).flatMap(([t, jobs]) => jobs.map((j) => [t, j])), { of: (x) => x[1] });
await gate.each(queue, async ([t, j]) => {
  const ts = stats.topics[t.id];
  let rows;
  try {
    rows = await gate.ask(() => client.search(j.term, j.cc, j.lang));
  } catch (e) {
    slots.tried(j, e);
    stats.searchFail++;
    ts.searchFail++;
    return;
  }
  slots.tried(j);
  stats.search++;
  ts.search++;
  stats.searchHits += rows.length;
  ts.searchHits += rows.length;
  rows.forEach((r, i) => {
    if (j.rank && i < RANK_TOP) (searchRank[t.id][r.appId] ||= {})[j.cc] = i + 1;
    if (j.core && !(coreRank[t.id][r.appId] <= i + 1)) coreRank[t.id][r.appId] = i + 1;
    searchRows.push([r, ['search', j.cc, j.term, i + 1], j.own]);
  });
}, searchUntil);
// today's core ranks where the topic's core searches answered, else yesterday's
const coreNow = Object.fromEntries(TOPICS.map((t) => [t.id, Object.keys(coreRank[t.id] || {}).length ? coreRank[t.id] : coreRankPrev[t.id] || {}]));
const ctx = candCtx(coreNow);
for (const [r, via, own] of searchRows) {
  const pass = noteRow(cands, r, via, ctx, own);
  if (pass.length || apps[r.appId]) seenToday.add(r.appId);
}
searchRows.length = 0;
console.log(`Searches: ${stats.search} answered, ${stats.searchFail} failed, ${gate.paused} pauses${gate.stop ? ` (stopped: ${gate.stop})` : ''}.`);
// Topics are searched in page order, so the newest topics lose their searches first when the time limit (or Google)
// stops them (with discovery.searchGroups the rotating groups do, oldest group first): say so in the run's warnings
// (more daily topics need more search time).
{
  const cut = TOPICS.map((t) => [t.id, stats.topics[t.id]]).filter(([, ts]) => ts.search + ts.searchFail < ts.jobs);
  if (cut.length) {
    const why = gate.stop ? `Google Play stopped them (${gate.stop})` : `the search time limit (${LIST_MIN - 8} min) was reached`;
    console.log(`::warning::Not all searches were made, ${why}: ${cut.map(([id, ts]) => `${id} ${ts.search + ts.searchFail} of ${ts.jobs}`).join(', ')}. Fewer daily topics, or a higher discovery.listMaxMinutes, give them their time back.`);
    stats.searchCut = cut.map(([id]) => id);
  }
}
// ---- 3. Top free charts per country (country ranks; finds apps that search misses)
// Failed charts are remembered per snapshot, so a failed request is not read as "dropped out of the top 200".
const chartFailNow = [];
const chartJobs = topCharts(TOPICS, cfg);
// Own gate: when the searches were stopped by "too many requests", the charts still get their own try.
const chartGate = listGate();
const chartTried = new Set();
await chartGate.each(chartJobs, async ({ cc: c, cat, own }) => {
  chartTried.add(`${c}|${cat}`);
  let list;
  try {
    list = await chartGate.ask(() => client.chart('topselling_free', cat, c, cfg.chartNum || 200));
  } catch {
    stats.chartFail++;
    chartFailNow.push(`${c}|${cat}`);
    return;
  }
  stats.chart++;
  stats.chartHits += list.length;
  list.forEach((x, i) => {
    const pass = noteRow(cands, x, ['top', c, cat, i + 1], ctx, own);
    if (!(pass.length || apps[x.appId])) return;
    seenToday.add(x.appId);
    const cr = (chartRank[x.appId] ||= {});
    if (!cr[c] || cr[c].p > i + 1) cr[c] = { c: cat, p: i + 1 };
  });
}, Math.max(listUntil, Date.now() + 8 * 60e3));
// charts never asked (time limit, or the chart gate stopped): remembered like failed ones, so their apps do not look
// like they dropped out of the chart
for (const { cc: c, cat } of chartJobs) {
  if (chartTried.has(`${c}|${cat}`)) continue;
  chartFailNow.push(`${c}|${cat}`);
  stats.chartCut = (stats.chartCut || 0) + 1;
}
// Every search or every chart failed (Google is blocking us or changed its pages): stop now, before the long
// app-page pass. Nothing is saved.
{
  const early = [];
  if (stats.searchHits === 0) early.push('every search came back empty');
  if (stats.chart === 0 && stats.chartFail > 0) early.push('every chart request failed');
  if (early.length) {
    const why = chartGate.stop || gate.stop;
    stats.listStop = why;
    fs.writeFileSync(RUN_FILE, JSON.stringify({ ...stats, failed: early }, null, 2));
    console.error(`Data not saved: ${early.join(', ')}${why ? ` (stopped: ${why})` : ''}. Google Play may be blocking or has changed its pages.`);
    process.exit(1);
  }
}

// ---- 3b. The same charts of all the other countries, only to find apps (discover.mjs wideCharts): no chart ranks, and one
// that does not answer is not remembered.
{
  const jobs = wideCharts(TOPICS, cfg);
  const wideGate = batchGate({ n: 2, gapMs: 700, pauses: 1 });
  const W = (stats.wide = { jobs: jobs.length, ok: 0, fail: 0, rows: 0 });
  const before = cands.size;
  await wideGate.each(jobs, async (j) => {
    let list;
    try {
      list = await wideGate.ask(() => client.chart(j.coll, j.cat, j.cc, cfg.chartNum || 200));
    } catch {
      W.fail++;
      return;
    }
    W.ok++;
    W.rows += list.length;
    list.forEach((x, i) => {
      if (noteRow(cands, x, [j.kind, j.cc, j.cat, i + 1], ctx, j.own).length || apps[x.appId]) seenToday.add(x.appId);
    });
  }, Math.max(listUntil, Date.now() + 5 * 60e3));
  console.log(`Charts of the other countries: ${W.ok} of ${W.jobs} answered${wideGate.stop ? ` (stopped: ${wideGate.stop})` : ''}, ${W.rows} rows, ${cands.size - before} more candidates.`);
}

// ---- 4. "Similar apps" of the followed apps, and the other apps of the topics' developers (brand-new apps show up there)
// An app's latest exact count of the daily snapshots.
function lastInst(id) {
  const arr = hist.apps[id] || [];
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i];
  return apps[id]?.inst0 || 0;
}
function momentum(id) {
  const arr = hist.apps[id];
  if (!arr) return 0;
  const idx = [];
  for (let i = arr.length - 1; i >= 0 && idx.length < 2; i--) if (arr[i] != null) idx.push(i);
  if (idx.length === 2) {
    const dt = (hist.snaps[idx[0]] - hist.snaps[idx[1]]) / DAY;
    return dt > 0 ? (arr[idx[0]] - arr[idx[1]]) / dt : 0;
  }
  const a = apps[id];
  const rel = a?.rel ? Date.parse(a.rel) : NaN;
  return idx.length && !Number.isNaN(rel) ? arr[idx[0]] / Math.max(1, (now - rel) / DAY) : 0;
}
// similarFromTop / developersFromTop are totals, shared by the topics.
const leadersOf = (n) => {
  const out = new Set();
  const per = Math.ceil(n / TOPICS.length);
  for (const t of TOPICS) {
    Object.keys(apps)
      .filter((id) => !apps[id].removed && apps[id].missAt == null && apps[id].topics?.[t.id])
      .sort((a, b) => momentum(b) - momentum(a))
      .slice(0, per)
      .forEach((id) => out.add(id));
  }
  return [...out];
};
// The leaders' lists every day; every other followed app's once in discovery.similarEveryDays (a hash of its id says when): 2,000
// apps' lists showed 91 apps of the topics that no search, chart or developer account had brought (29 Dec 2026).
const similarOf = new Set(leadersOf(cfg.similarFromTop || 60));
const SIMILAR_DAYS = cfg.discovery?.similarEveryDays ?? 14;
if (SIMILAR_DAYS > 0) {
  const turn = dayNo(now) % SIMILAR_DAYS;
  for (const [id, a] of Object.entries(apps)) {
    if (!a.removed && a.missAt == null && inTopics(a).length && slotOf({ term: id, cc: '', lang: '' }, SIMILAR_DAYS) === turn) similarOf.add(id);
  }
}
const graphGate = batchGate({ n: 2, gapMs: 700, pauses: 3, many: 300 });
const graphUntil = Math.max(listUntil, Date.now() + 3 * 60e3);
const candsBefore = cands.size;
await graphGate.each([...similarOf], async (id) => {
  try {
    const rows = await graphGate.ask(() => client.similar(id));
    stats.similar++;
    for (const r of rows) if (noteRow(cands, r, ['similar', id], ctx, inTopics(apps[id])).length) seenToday.add(r.appId);
  } catch {
    stats.similarFail++;
  }
}, graphUntil);
// Developer accounts of all followed apps, each every third day (a hash of its name says which), the leaders' every day, in the
// US store and in their own country's (discover.mjs devStores): account -> { devId, own: the topics of its apps, ids: its apps }
const devs = new Map();
{
  const lead = new Set(leadersOf(cfg.developersFromTop || 80));
  for (const [id, a] of Object.entries(apps)) {
    const own = inTopics(a);
    if (!a.devId || a.removed || a.missAt != null || !own.length) continue;
    const name = client.devName(a.devId);
    const d = devs.get(name) || devs.set(name, { devId: a.devId, own: new Set(), ids: [], lead: false }).get(name);
    for (const t of own) d.own.add(t);
    d.ids.push(id);
    if (lead.has(id)) d.lead = true;
  }
  const turn = dayNo(now) % 3;
  for (const [name, d] of devs) if (!d.lead && slotOf({ term: name, cc: '', lang: '' }, 3) !== turn) devs.delete(name);
}
let DEV_CC = {};
try {
  DEV_CC = readJson(P('data/dev-country.json'), null)?.a || {};
} catch (e) {
  console.log(`::warning::data/dev-country.json cannot be read (${e.message.split('\n')[0]}): the developers' accounts are asked in the US store only.`);
}
// the leaders' first, then the US pages, then country by country (a request holds the accounts of one store)
const store = (cc) => (cc === 'us' ? '' : cc);
const devJobs = [...devs]
  .flatMap(([name, d]) => devStores(d.ids, apps, DEV_CC).map((cc) => ({ name, d, cc })))
  .sort((x, y) => y.d.lead - x.d.lead || (store(x.cc) < store(y.cc) ? -1 : store(x.cc) > store(y.cc) ? 1 : 0));
await graphGate.each(devJobs, async ({ name, d, cc }) => {
  try {
    const rows = await graphGate.ask(() => client.developer(d.devId, cc));
    stats.developers++;
    for (const r of rows) if (noteRow(cands, r, devVia(name, cc), ctx, [...d.own]).length) seenToday.add(r.appId);
  } catch {
    stats.developersFail++;
  }
}, graphUntil);
console.log(`Similar apps of ${stats.similar} of ${similarOf.size} apps, ${stats.developers} of ${devJobs.length} developer pages: ${cands.size - candsBefore} more candidates.`);
stats.listStop = gate.stop || chartGate.stop || graphGate.stop;
stats.listPauses = gate.paused + chartGate.paused + graphGate.paused;
if (Date.now() > listUntil) stats.listCut = `time limit (${LIST_MIN} min)`;

// ---- 4b. The titles of the topics' own apps as searches: each brings the apps most like it. Last, in the time that the
// lists above left: the quick passes search titles too, but only this run reads the other countries' charts, the similar
// apps and the developer accounts (29 Dec 2026: with the titles before them, 7,000 of 15,000 account pages were cut).
{
  const titleGate = listGate();
  const T = (stats.titles = { jobs: 0, ok: 0, fail: 0 });
  const before = cands.size;
  const jobs = byCountry(titleJobs(apps, TOPICS, now, { max: cfg.discovery?.titlesDaily ?? 1200, every: cfg.discovery?.titleEveryDays ?? 30, inst: lastInst, more: cfg.countries?.titles, pace: cfg.countries?.titlePace }));
  T.jobs = jobs.length;
  await titleGate.each(jobs, async (j) => {
    let rows;
    try {
      rows = await titleGate.ask(() => client.search(j.term, j.cc, j.lang));
    } catch {
      T.fail++;
      return;
    }
    T.ok++;
    titleAsked(apps, j, now);
    for (const r of rows) if (noteRow(cands, r, titleVia(j), ctx, j.own).length || apps[r.appId]) seenToday.add(r.appId);
  }, Math.min(listUntil, Date.now() + (cfg.discovery?.titleMaxMinutes ?? 12) * 60e3));
  T.cands = cands.size - before;
  if (titleGate.stop) T.stop = titleGate.stop;
  console.log(`Titles as searches: ${T.ok} of ${T.jobs} answered, ${T.cands} more candidates${T.stop ? ` (stopped: ${T.stop})` : ''}.`);
}
stats.listMin = Math.round((Date.now() - now) / 6e3) / 10;

// ---- 5. App page + exact install count of every followed app and every candidate
// Every followed app is checked daily (its own page is the accurate source). Apps removed from Google Play
// (scripts/gone.mjs) are checked again in every run for defaults.removedCheckDays (30) days, then once every
// defaults.removedCheckEveryDays (7) days. An app found missing is checked in every run until that is settled (removed after
// 3 runs, or found again).
const keep = (id) => {
  const a = apps[id];
  if (!a) return false;
  if (a.removed) return removedDue(a, now, cfg.defaults);
  return inTopics(a).length > 0; // (not: only in topics that stopped daily tracking)
};
const ids = [...new Set([...Object.keys(apps).filter(keep), ...cands.keys()])];
stats.candidates = cands.size;
// Apps this run looks at (also when their page fails today): the others are marked stale below.
const planned = new Set(ids);

// Snapshot slot: a re-run within 12 hours (slots.mjs RERUN_HOURS) replaces the latest snapshot instead of adding a new
// one. Such a re-run (a code push, a run by hand) counts no "drop" day: each daily snapshot counts once.
let slot = hist.snaps.length - 1;
const rerun = isRerun(hist.snaps, now);
if (!rerun) {
  hist.snaps.push(now);
  slot = hist.snaps.length - 1;
} else {
  hist.snaps[slot] = now;
}
for (const id in hist.apps) {
  while (hist.apps[id].length < hist.snaps.length) hist.apps[id].push(null);
  // A re-run gets a new time stamp, so old values in this slot must not keep it: clear them first.
  hist.apps[id][slot] = null;
}
for (const id in hist.ranks) {
  for (const k in hist.ranks[id]) {
    const m = hist.ranks[id][k];
    delete m[slot];
    for (const i in m) if (+i <= slot - RANK_KEEP) delete m[i];
    if (!Object.keys(m).length) delete hist.ranks[id][k];
  }
  if (!Object.keys(hist.ranks[id]).length) delete hist.ranks[id];
}
hist.chartFail ||= {};
if (chartFailNow.length) hist.chartFail[slot] = chartFailNow;
else delete hist.chartFail[slot];
for (const i in hist.chartFail) if (+i <= slot - RANK_KEEP) delete hist.chartFail[i];

fs.mkdirSync(ICON_DIR, { recursive: true });
// Every exact count seen today also goes to data/ticks.json (Google's count updates, scripts/ticks.mjs).
const tickObs = [];
// (whole minutes: the times of one request's apps are then the same, and the file stays small in git)
const minute = () => Math.floor(Date.now() / 60e3) * 60e3;
// Some apps exist only in some countries: try the country that worked last time, then others.
// Returns { d: the page (scripts/batch.mjs), c: the country that answered, L: the store listing it shows or null }.
async function details(id) {
  const sr = Object.values(searchRank).flatMap((m) => Object.keys(m[id] || {}));
  const tryCountries = [
    ...new Set([apps[id]?.cc, 'us', viaCountry(cands.get(id)?.via), ...Object.keys(chartRank[id] || {}), ...sr, 'in', ...(cfg.countries?.search || [])].filter(Boolean)),
  ].slice(0, 8);
  let lastErr;
  for (const c of tryCountries) {
    try {
      const d = await pageGate.ask(() => client.app(id, c));
      return { d, c, L: d.L };
    } catch (e) {
      lastErr = e;
      if (!isNotFound(e)) break;
    }
  }
  throw lastErr;
}

// App pages: 100 in a request, two requests at a time. "Too many requests" pauses them (1, 2, 3 minutes), then they go one at a
// time, slower; after 3 pauses no more app pages today.
const pageGate = batchGate({ n: 2, gapMs: 700, pauses: 3 });
const checked = new Set(); // apps whose page answered today
const joinedNew = []; // apps that joined a topic today and are new apps (their similar apps are looked at below)
// Google says "too many requests" 3 times (after the gate's own pauses), or 8 requests in a row fail: no more app pages today
// (the apps not asked for keep yesterday's data; the run is not saved when most pages failed).
let pageStop = null;
const busyRun = failRun();
const pageRun = failRun();
const visited = new Set(); // apps whose page was asked for (or skipped) today
// Followed apps whose page was "not found" in every country tried today: [[appId, time]] (counted after the pages)
const missingToday = [];
// The store listing a followed app's page shows, under the country that answered (hl=en). A problem here never costs
// the app its other data of today.
function noteListing(id, cc, L) {
  if (!listings) return;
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
let leftLog = 0;
// Apps whose page shows no release date: [app, its page, country, store listing]. After the pages they are asked for in the
// countries of countries.dates (discover.mjs releaseDates), all together, and then judged like the others.
const DATE_CCS = cfg.countries?.dates || [];
const undated = [];
async function checkApp(id) {
  visited.add(id);
  if (pageStop) {
    stats.detailsSkipped = (stats.detailsSkipped || 0) + 1;
    return;
  }
  let d, cc, L;
  try {
    ({ d, c: cc, L } = await details(id));
    pageRun.ok();
  } catch (e) {
    stats.detailsFail++;
    if (pageGate.stop) pageStop ||= pageGate.stop;
    else if (busy(e)) {
      if (busyRun.fail(e) >= 3) pageStop ||= `HTTP ${statusOf(e) || '429/503'}`;
    } else if (!isNotFound(e) && pageRun.fail(e) >= 8) pageStop ||= '8 requests for app pages in a row failed';
    // "Not found" in every country tried (details() goes on to the next country only after a "not found"): a miss.
    // Never "too many requests", "busy", timeouts or other errors. Called removed after 3 runs in a row.
    if (apps[id] && isNotFound(e)) missingToday.push([id, Date.now()]);
    return;
  }
  stats.details++;
  checked.add(id);
  const a = apps[id];
  // (a new app only when it fits a topic; one without a date in any of these countries is asked for again after 14 days)
  const fits = (x) => a || topics.some((tp) => classify({ ...x, appId: id }, tp.T, { coreRank: coreNow[tp.id]?.[id] }).keep);
  // (or it has a name that says it in another country)
  const other = fits(d) ? null : await pageElsewhere(cands.get(id), id, d, cc, { topics, ask: (x) => pageGate.ask(() => client.app(id, x)), fits });
  if (other) {
    [d, cc] = other;
    L = d.L;
    stats.elsewhere = (stats.elsewhere || 0) + 1;
  }
  if (!isoDate(d.released) && DATE_CCS.length && dateDue(a, now) && fits(d)) undated.push([id, d, cc, L]);
  else takePage(id, d, cc, L);
}
async function takeUndated() {
  const list = undated.splice(0);
  if (!list.length) return;
  const via = (id) => [cands.get(id), ...Object.values(apps[id]?.topics || {})].map((x) => viaCountry(x?.via)).find(Boolean);
  const t0 = Date.now();
  const dates = await releaseDates(list.map((x) => x[0]), { client, gate: pageGate, countries: DATE_CCS, also: via, until: pagesUntil });
  const n = (stats.dates ||= { asked: 0, found: 0, ms: 0 });
  for (const [id, d, cc, L] of list) {
    const { rel, all } = dates.get(id);
    n.asked++;
    if (rel) n.found++;
    try {
      takePage(id, { ...d, released: rel }, cc, L);
    } catch {} // (one odd page never stops the run: pageGate.each does the same)
    if (!rel && all && apps[id]) apps[id].rd = dayNo(now);
  }
  n.ms += Date.now() - t0;
}
// One app's page: its topics, its row in data/apps.json, its count.
function takePage(id, d, cc, L) {
  const prev = apps[id];
  const rel = firstDate(isoDate(d.released), prev?.rel);
  const via = cands.get(id)?.via || ['daily'];
  const todo = cands.get(id)?.todo;
  // Each switched-on topic judges the page (topics.mjs). A followed app leaves a topic only after LEAVE_AFTER
  // "drop" days in a row (at once after a change of its rules); switched-off topics keep their entry as it is.
  const member = Object.fromEntries(Object.entries(prev?.topics || {}).filter(([t]) => !ON.has(t)));
  const verdicts = {};
  const joined = [];
  for (const tp of topics) {
    const cr = coreNow[tp.id]?.[id];
    const was = prev?.topics?.[tp.id];
    const v = classify({ ...d, appId: id }, tp.T, { coreRank: cr, member: Boolean(was) });
    const add = joinFields(tp, { rel, via, now, left: leftOf(seen, id, tp.id) || lookLeft(id, tp.id) });
    let m = dailyStep(was, v, { rerun, changed: changedNow.has(tp.id), leaveAfterDrops: LEAVE_AFTER, now, add });
    // New apps of any size; older apps only from the topic's follow.minInstallsOld installs. Checked every day, so a
    // small new app leaves once it is older than newDays ("SMALL" lets it in again when its install bucket gets there).
    const small = m && !followOk({ rel, inst: d.maxInstalls }, tp.follow, now);
    if (small) m = null;
    if (m) {
      member[tp.id] = m;
      if (!was) {
        joined.push(tp.id);
        stats.topics[tp.id].joined++;
        if (!m.base && m.fd === now) stats.topics[tp.id].found++;
      }
    } else {
      if (was) {
        stats.topics[tp.id].left++;
        leftPut(seen, id, tp.id, was, today);
        if (++leftLog <= 300) console.log(`Left ${tp.id}: ${id} "${d.title}" (${small ? `older than ${tp.follow.newDays ?? 30} days, under ${tp.follow.minInstallsOld} installs` : v.why})`);
      }
      // remembered for the topics a list row can bring it back for (title check; the genre is checked on the page)
      if (small || todo?.has(tp.id) || prefilter(d.title, null, tp.T, { appId: id, coreRank: cr })) verdicts[tp.id] = small ? 'SMALL' : v.cls;
    }
    if (m) verdicts[tp.id] = null;
  }
  seenPut(seen, id, d, verdicts, today, cands.get(id));
  if (!Object.keys(member).some((t) => ON.has(t) || PAUSED.has(t))) {
    if (prev) {
      delete apps[id];
      stats.droppedNotInTopic = (stats.droppedNotInTopic || 0) + 1;
    }
    return;
  }
  if (!prev) stats.newApps++;
  const a = (apps[id] = {
    ...(prev || {}),
    t: d.title,
    dev: d.developer,
    devId: d.developerId,
    genre: d.genre,
    rel,
    upd: d.updated || prev?.upd || null,
    score: d.score ? +d.score.toFixed(2) : null,
    ratings: d.ratings || 0,
    firstSeen: prev?.firstSeen || today,
    cc,
    removed: false,
    miss: 0,
    stale: false,
    topics: member,
  });
  if (isMain({ rel: a.rel, inst: d.maxInstalls }, now)) {
    delete a.s;
    noteListing(id, cc, L);
  } else a.s = 1;
  if (a.rel) delete a.rd;
  // found again: no longer missing / removed
  if (prev?.removed) stats.back = (stats.back || 0) + 1;
  foundStep(a);
  // In-app purchases / ads from the app page. google-play-scraper gives false also when the page has no such note (or
  // Google moved it), so true = the page says so, false = not stated (the page shows only true).
  if (typeof d.offersIAP === 'boolean') a.iap = Boolean(d.offersIAP);
  if (typeof d.adSupported === 'boolean') a.ads = Boolean(d.adSupported);
  if (joined.length && isNewIn(a, joined, topics, now)) joinedNew.push(id);
  a.icon = farIcon(d.icon) || a.icon || null;
  if (d.maxInstalls) {
    const arr = (hist.apps[id] ||= []);
    while (arr.length < hist.snaps.length) arr.push(null);
    arr[slot] = d.maxInstalls;
    tickObs.push([id, minute(), d.maxInstalls]);
  }
}
// Apps never asked for: after a stop they count as skipped (the run is not saved when most pages failed); after the
// time limit they keep yesterday's data (they are not marked stale).
function notVisited(list) {
  const n = list.filter((id) => !visited.has(id)).length;
  if (!n) return;
  if (pageStop || pageGate.stop) stats.detailsSkipped = (stats.detailsSkipped || 0) + n;
  else stats.detailsTimeCut = (stats.detailsTimeCut || 0) + n;
}
await pageGate.each(ids, checkApp, pagesUntil);
await takeUndated();
notVisited(ids);

// ---- 5b. Similar apps and developer pages of the new apps that joined today (the quick pass does this for its own
// finds), then their candidates' pages.
if (joinedNew.length && cfg.discovery?.graphPerNewApp !== false) {
  const g = await discover({ cfg, topics: TOPICS, apps, seen, coreRank: coreNow, base, settle, charts: false, searches: false, graphOf: joinedNew, dc: DEV_CC, pages: false, client, gate: batchGate({ n: 1, gapMs: 700, pauses: 1 }), deadline: Math.min(Date.now() + 4 * 60e3, pagesUntil), now, mode: 'daily', log });
  const more = [...g.cands.keys()].filter((id) => !planned.has(id));
  for (const id of more) {
    if (!cands.has(id)) cands.set(id, g.cands.get(id));
    planned.add(id);
  }
  stats.graphNew = { apps: joinedNew.length, req: g.disc.req, cands: more.length, stop: g.disc.stop };
  await pageGate.each(more, checkApp, pagesUntil);
  await takeUndated();
  notVisited(more);
}

if (leftLog > 300) console.log(`... ${leftLog - 300} more left their topic.`);
stats.pageStop = pageStop || pageGate.stop;
stats.pagePauses = pageGate.paused;
stats.pageMin = Math.round((Date.now() - now) / 6e3) / 10;

// Apps Google Play no longer shows (scripts/gone.mjs): a miss for every followed app "not found" in every country,
// removed (sure) after 3 runs in a row. When Google answers "not found" for very many apps at once (an outage or a
// changed page), no miss is counted today.
if (missingToday.length) {
  stats.missing = missingToday.length;
  if (tooManyMissing(missingToday.length, checked.size)) {
    stats.missSkipped = true;
    console.log(`::warning::Google Play answered "not found" for ${missingToday.length} app pages (${checked.size} answered): not counted as missing today.`);
  } else {
    for (const [id, t] of missingToday) {
      if (apps[id] && missStep(apps[id], t, today) === 'removed') {
        stats.removed++;
        console.log(`Removed from Google Play (not found in every country, 3 runs in a row): ${id} "${apps[id].t}"`);
      }
    }
  }
}
// Its picture is kept in a file of ours: Google may take it off its address one day.
for (const id in apps) {
  const a = apps[id];
  if (!a.missAt || !/^https:/.test(a.icon || '')) continue;
  const file = await saveIcon(ICON_DIR, id, a.icon);
  if (!file) continue;
  a.icon = file;
  stats.newIcons++;
}

// Today's ranks for every app (also when its details call failed). Apps this run did not look at (only in topics that
// stopped daily tracking) are marked stale: the page and the quick counts leave them out. An app whose page failed today
// keeps its place and yesterday's data.
// Apps Google Play no longer shows keep their last known chart and search ranks (the page shows their last numbers;
// their country andaaj uses the chart ranks), but only real ranks of today go into the history.
for (const id in apps) {
  const a = apps[id];
  const gone = a.removed || a.missAt != null;
  for (const [c, r] of Object.entries(chartRank[id] || {})) ((hist.ranks[id] ||= {})[`${c}|${r.c}`] ||= {})[slot] = r.p;
  a.ranks = chartRank[id] || (gone ? a.ranks || {} : {});
  a.sr = Object.fromEntries(inTopics(a).map((t) => [t, searchRank[t]?.[id] || (gone ? a.sr?.[t] || {} : {})]));
  if (seenToday.has(id)) a.lastSeen = today;
  if (!a.removed) a.stale = !planned.has(id);
}
// Forgotten with their history: stale apps not seen in any list for defaults.forgetAfterUnseenDays, and apps removed
// from Google Play defaults.forgetRemovedAfterDays (365) ago ("left" in data/seen.json keeps when they were found;
// data/series.json keeps their daily installs a while longer, scripts/series.mjs).
const FORGET_DAYS = cfg.defaults?.forgetAfterUnseenDays ?? 120;
for (const id of Object.keys(apps)) {
  const a = apps[id];
  const gone = removedForget(a, now, cfg.defaults);
  const old = a.stale && !a.removed && !paused(a) && now - Date.parse(a.lastSeen || a.firstSeen) > FORGET_DAYS * DAY;
  if (!gone && !old) continue;
  for (const [t, m] of Object.entries(a.topics || {})) leftPut(seen, id, t, m, today);
  delete apps[id];
  stats.forgotten = (stats.forgotten || 0) + 1;
}
stats.seen = seenToday.size;
stats.followed = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale).length;
for (const t of TOPICS) stats.topics[t.id].members = Object.values(apps).filter((a) => !a.removed && a.topics?.[t.id]).length;

// Do not save anything when Google blocked us or the search/chart pages stopped working.
const problems = [];
if (stats.details === 0 || stats.detailsFail + (stats.detailsSkipped || 0) > stats.details) {
  problems.push(`most app pages failed${pageStop ? ` (stopped: ${pageStop})` : ''}`);
}
if (stats.searchHits === 0) problems.push('every search came back empty');
if (stats.chart === 0) problems.push('every chart request failed');

// ---- 6. Review languages (country andaaj, scripts/geo.mjs): one page of the newest reviews per language gives
// reviews per 30 days. A language mix changes slowly: each app is due about every 14 days (geo.reviews.everyDays),
// but the geo.reviews.maxMinutes cap (4 minutes, about 50 apps a day) makes it about every 3 weeks with ~1,000
// followed apps, and a newly followed app gets its first review data within about 3 weeks.
// This step never makes the run fail: on trouble it saves fewer apps, and the rest stay due for the next run.
const GEO = cfg.geo;
let revData = readJson(REV_FILE, null);
let revOld = false; // the language list changed: the old file is kept under another name
if (GEO) {
  if (!revData || JSON.stringify(revData.langs) !== JSON.stringify(GEO.langs)) {
    revOld = Boolean(revData);
    revData = { v: 1, langs: GEO.langs, apps: {} };
  }
}
if (GEO && !problems.length) {
  const R = GEO.reviews;
  const rs = (stats.reviews = { apps: 0, req: 0, fail: 0, stop: null });
  // A timeout counts as an ordinary error (one retry, then the app stays due).
  const reqOpts = { timeout: { request: 30000 } };
  try {
    const revCands = Object.keys(apps)
      .filter((id) => !apps[id].removed && !apps[id].stale && !apps[id].s && checked.has(id))
      .map((id) => ({ id, m: momentum(id) }));
    const due = reviewsDue(revCands, revData.apps, today, R, revCands.length);
    const t0 = Date.now();
    await pool(due, R.concurrency, async (id) => {
      if (rs.stop || Date.now() - t0 > R.maxMinutes * 60e3) return;
      // one fetch time per app, so every language gets the same 30-day (or app age) window
      const fetchedAt = Date.now();
      const relMs = relMsOf(apps[id], fetchedAt);
      const row = [rowDate(fetchedAt)];
      for (const [j, lang] of GEO.langs.entries()) {
        if (j) await sleep(R.gapMs);
        let page = null;
        for (let attempt = 1; attempt <= 2 && !page; attempt++) {
          if (rs.stop) return;
          rs.req++;
          try {
            const res = await gplay.reviews({ appId: id, lang, country: GEO.langCountry[lang], sort: gplay.sort.NEWEST, num: R.page, requestOptions: reqOpts });
            page = res.data || [];
          } catch (e) {
            rs.fail++;
            if (busy(e)) rs.stop = `HTTP ${statusOf(e) || '429/503'}`; // Google is limiting us: start nothing new
            if (busy(e) || isNotFound(e)) return;
            if (attempt === 2) return; // not saved today; the app stays due
            await sleep(2500);
          }
        }
        const times = page.map((x) => Date.parse(x.date)).filter((t) => !Number.isNaN(t));
        row.push(r30(est30({ n: page.length, times, fetchedAt }, relMs, R.page, R.lagHours * 3600e3)));
      }
      const rows = (revData.apps[id] ||= []);
      // a second fetch on the same day replaces that day's row
      if (rows.at(-1)?.[0] === row[0]) rows[rows.length - 1] = row;
      else rows.push(row);
      rs.apps++;
    });
  } catch (e) {
    rs.stop ||= `error: ${String(e?.message || e).slice(0, 120)}`;
  }
}

// ---- 7. Store listings, country by country (scripts/listing.mjs sweep): each due app's page without a country (from
// GitHub's machines Google gives the US page: the main listing unless the US has a custom one; hl=gsw for the default
// language, and in English) and in each listing country (config.json listing.countries, then its chart countries); when
// the page without a country shows no main listing, the default language from hl=gsw in a country that does (dlStep).
// Order: first one default-language page for each app not due whose default language was never read (lateStep), then
// apps with a listing change seen since their last sweep (bigger momentum first), then never swept apps (bigger
// momentum first), then the most overdue. Own gate: the pages of many apps go together, the first "too many requests" stops
// it. At most listing.perRun pages and listing.maxMinutes minutes; the apps not reached stay due. Then the icon pixel check (a
// new icon URL can be the same picture), within the same minutes. Only main apps whose page answered today, and not after
// Google stopped the app pages (step 5). This step never makes the run fail.
if (listings && !problems.length && stats.pageStop) console.log(`Store listing sweep skipped: the app pages were stopped (${stats.pageStop}).`);
else if (listings && !problems.length) {
  try {
    const due = [...checked].filter((id) => apps[id] && !apps[id].removed && !apps[id].stale && !apps[id].s);
    const t0 = Date.now();
    const sw = (ls.sweep = await sweep(listings, {
      ids: due,
      apps,
      momentum,
      cfg: LC,
      today,
      fetchPage: (appId, country, lang) => client.app(appId, country, lang),
      gate: batchGate({ n: 1, gapMs: 700, pauses: 0 }),
      workers: 300,
      gapMs: 0,
      maxReq: LC.perRun,
      deadline: t0 + LC.maxMinutes * 60e3,
      log,
    }));
    sw.min = Math.round((Date.now() - t0) / 6e3) / 10;
    // within the step's time (a slow image host never holds the day's data back; a pair not started in time is tried
    // again next time, at no cost to its tries)
    const ic = (ls.icons = await iconCheck(listings, { max: LC.iconChecks, until: t0 + LC.maxMinutes * 60e3, today, log }));
    console.log(
      `Store listings: ${ls.snaps} from today's app pages (${ls.changed} changes); sweep: ${sw.apps} of ${sw.due} due apps${sw.late ? ` (+${sw.late} late default-language pages)` : ''}, ${sw.req} requests ` +
        `(${sw.na} not available, ${sw.fail} failed), ${sw.changed} changes${sw.stop ? ` (stopped: ${sw.stop})` : ''}; icon check: ${ic.pairs} pairs ` +
        `(${ic.same} same, ${ic.diff} different, ${ic.fail} unknown).`,
    );
    // Google changed its pages: no listing can be read (scripts/listing.mjs listingOf), or gl=zz no longer gives the
    // main listing (listing id 0) for any app (it gives the US page: the main listing for most apps), so custom
    // listings cannot be told from it
    if (ls.miss > ls.snaps && ls.miss >= 20) console.log(`::warning::Store listing not readable on ${ls.miss} of ${ls.miss + ls.snaps} app pages: Google Play may have changed its pages.`);
    if (sw.zz >= 5 && !sw.zzMain) console.log(`::warning::Store listing sweep: none of ${sw.zz} pages without a country (gl=zz) showed the main listing (listing id 0): Google Play may have changed these pages.`);
    if (sw.dropped) console.log(`::warning::Store listing sweep: "not found" for ${sw.dropped} pages, most of its answers: not saved as "not available" (Google Play failing, or its pages changed).`);
  } catch (e) {
    ls.error ||= String(e?.message || e).slice(0, 120);
    console.log(`::warning::Store listing sweep not finished: ${ls.error}`);
  }
}

console.log(JSON.stringify({ ...stats, disc: undefined }));
console.log(`Discovery: ${JSON.stringify(stats.disc)}`);
if (problems.length) {
  fs.writeFileSync(RUN_FILE, JSON.stringify({ ...stats, failed: problems }, null, 2));
  console.error(`Data not saved: ${problems.join(', ')}. Google Play may be blocking or has changed its pages.`);
  process.exit(1);
}
// (not after a topic stopped or started daily tracking: then fewer apps are expected)
const sameTopics = Object.keys(prevRun?.topics || {}).sort().join() === Object.keys(stats.topics || {}).sort().join();
if (prevRun?.seen && sameTopics && stats.seen < prevRun.seen * 0.5) {
  console.log(`::warning::Found far fewer apps than last run (${stats.seen} vs ${prevRun.seen}). Google Play pages may have changed.`);
}

// History and icons are kept only for apps we follow (icons also for the apps of the topics' looks).
for (const id in hist.apps) if (!apps[id]) delete hist.apps[id];
for (const id in hist.ranks) if (!apps[id]) delete hist.ranks[id];
const lookIcons = iconIdsOf(looks);
for (const f of fs.readdirSync(ICON_DIR)) {
  const id = f.replace(/\.webp$/, '');
  if (!apps[id] && !lookIcons.has(id)) fs.unlinkSync(path.join(ICON_DIR, f));
}
writeApps(ROOT, apps);
fs.writeFileSync(HIST_FILE, JSON.stringify(hist));
for (const id in seen.apps) if (!(now - Date.parse(seen.apps[id][4]) <= SEEN_DAYS * DAY)) delete seen.apps[id];
leftPrune(seen, now);
fs.writeFileSync(SEEN_FILE, JSON.stringify(seen));
fs.writeFileSync(SUG_FILE, JSON.stringify(sug));
// The rotating search groups this run searched in full (data/search-slots.json; nothing without discovery.searchGroups)
const slotRun = slots.save();
if (slotRun) stats.slots = slotRun;
// Top 10 of each topic's core searches, for the quick passes (rule "no topic word, but core search rank").
const coreOut = { ...coreRankPrev };
for (const t of TOPICS) {
  if (!Object.keys(coreRank[t.id] || {}).length) continue; // the core searches failed: keep yesterday's
  coreOut[t.id] = Object.fromEntries(Object.entries(coreRank[t.id]).filter(([, r]) => r <= 10).sort((x, y) => x[1] - y[1]));
}
fs.writeFileSync(CORE_FILE, JSON.stringify(coreOut));
// When each topic started (start; its first daily run: baseAt), the keys of its rules and search terms and when they
// last changed. Switched-off topics keep their entry with "off": switched on again, their next run is a new baseline.
const stateOut = {};
for (const [id, st] of Object.entries(state)) if (!ON.has(id)) stateOut[id] = { ...st, off: st.off ?? now };
for (const t of TOPICS) {
  const k = topicKeys(t, cfg);
  stateOut[t.id] = base.has(t.id) ? { start: starts[t.id] ?? now, baseAt: now, ...k } : { ...state[t.id], start: starts[t.id] ?? now, ...k };
}
fs.writeFileSync(STATE_FILE, JSON.stringify(stateOut, null, 1));
// A damaged ticks.json must never stop the day's data from being saved (and is not overwritten, so it can be repaired).
try {
  const ticks = readJson(TICKS_FILE, null) || newTicks();
  if (!ticks.apps || typeof ticks.apps !== 'object') throw new Error('no "apps" in it');
  for (const id of new Set(tickObs.map((x) => x[0]))) seedLook(ticks, id, Object.values(lookOf).flatMap((L) => L[id]?.c || []), now);
  for (const [id, t, v] of tickObs.sort((x, y) => x[1] - y[1])) observe(ticks, id, t, v);
  addCheck(ticks, Date.now());
  // Google's update steps are kept for good in data/series.json (scripts/series.mjs), before old rows are pruned
  // (an app back on Google Play after a time away: its first step counts from its return, data/apps.json "away").
  const sr = updateSeriesFile(SERIES_FILE, ticks, { keepIds: new Set(Object.keys(apps)), now, away: awayMap(apps) });
  if (sr) stats.series = sr;
  fs.writeFileSync(TICKS_FILE, JSON.stringify(prune(ticks, now, new Set(Object.keys(apps)))));
} catch (e) {
  console.log(`::warning::data/ticks.json not updated: ${e.message}`);
}
if (GEO) {
  for (const id in revData.apps) if (!apps[id]) delete revData.apps[id];
  if (revOld) fs.renameSync(REV_FILE, path.join(ROOT, `data/reviews-${today}.json`)); // columns never shift
  fs.writeFileSync(REV_FILE, JSON.stringify(revData));
}
// Store listings of the followed main apps only (apps removed from Google Play stay while they are in data/apps.json).
// Written only when its text changed (every run commits data/). A problem here never stops the day's data from being
// saved.
if (listings) {
  try {
    ls.dropped = pruneListings(listings, new Set(Object.keys(apps).filter((id) => !apps[id].s)), { keep: LC.historyKeep });
    ls.apps = Object.keys(listings.apps).length;
    const text = serializeListings(listings);
    ls.wrote = false;
    // through a temporary file (data/.listings.json.tmp, not saved in git): a run stopped while writing leaves the old
    // file whole
    if (!fs.existsSync(LISTINGS_FILE) || fs.readFileSync(LISTINGS_FILE, 'utf8') !== text) {
      writeListings(LISTINGS_FILE, text);
      ls.wrote = true;
    }
  } catch (e) {
    ls.error ||= String(e?.message || e).slice(0, 120);
    console.log(`::warning::data/listings.json not updated: ${ls.error}`);
  }
}
fs.writeFileSync(RUN_FILE, JSON.stringify(stats, null, 2));
// The workflow names its commit "Daily data" only when this run really collected.
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'collected=true\n');
