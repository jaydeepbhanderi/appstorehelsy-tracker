// Quick pass (every 4 hours, .github/workflows/daily.yml; also after the daily run, where it finds nothing to do).
// 1. Discovery (scripts/discover.mjs): new apps of every topic from Google Play's new-apps and movers charts and
//    quick searches, added to data/apps.json at once (at most discovery.quickMaxMinutes). Topics that have not had
//    their first daily run yet (data/topics-state.json) wait for it.
// 2. Exact install count of the followed apps, kept in data/ticks.json (see scripts/ticks.mjs). Google updates each
//    app's count about once a day at its own time; checking every few hours shows when, so daily installs come from
//    Google's real updates and appear the same day for a newly found app. Tiered (config.json "counts", ticks.mjs
//    countDue): older apps with few daily installs are counted every 8 hours, all others at every pass.
// Nothing else is changed; the daily run (scripts/collect.mjs) judges every followed app again. A code push runs no
// quick pass (QUICK_SKIP, set by the workflow) unless the push also collected.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover, syncTopics, topicStarts } from './discover.mjs';
import { addCheck, countDue, googleActive, newTicks, observe, prune } from './ticks.mjs';
import { loadTopics, oldData } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (f) => path.join(ROOT, f);
const TICKS_FILE = P('data/ticks.json');
const RUN_FILE = P('data/last-run.json');
const STATE_FILE = P('data/topics-state.json');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
if (process.env.QUICK_SKIP === 'true') {
  console.log('Code push: no quick pass (the next scheduled pass does it).');
  process.exit(0);
}
const cfg = readJson(P('config.json'));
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
const { start, settle } = topicStarts(state, apps, TOPICS, now);
const started = TOPICS.filter((t) => start[t.id]);
if (started.length < TOPICS.length) console.log(`Waiting for their first daily run: ${TOPICS.filter((t) => !start[t.id]).map((t) => t.id).join(', ')}`);
if (started.length && (force || now - (run?.disc?.at || 0) >= 50 * 60e3)) {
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
    log: (s) => console.log(s),
  });
  disc = r.disc;
  obs = r.obs;
  console.log(`Discovery: ${JSON.stringify(disc)}`);
  if (disc.warn) console.log(`::warning::${disc.warn}`);
} else if (started.length) console.log('Discovery ran less than an hour ago: skipped.');

// ---- 2. Counts (skipped when every count was checked in the last hour)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statusOf = (e) => e?.status || e?.response?.statusCode;
const isNotFound = (e) => statusOf(e) === 404 || /\b404\b|not found/i.test(String(e?.message || e));
const busy = (e) => [429, 503].includes(statusOf(e)) || /\b(429|503)\b|too many/i.test(String(e?.message || e));
// got (inside google-play-scraper) has no default timeout, and it retries a timed-out request twice by itself:
// one try per request here (the loop below tries again once), 30 seconds at most.
const requestOptions = { timeout: { request: 30000 }, retry: { limit: 0 } };
let st = null;
if (ticks && !force && now - (ticks.checks?.at(-1) || 0) < 50 * 60e3) {
  console.log('Counts were checked less than an hour ago: count check skipped.');
} else if (ticks) {
  // Billed GitHub minutes: start no new app 10 minutes after this script started, and stop after 6 failures in a
  // row (Google not answering).
  const stopAt = now + 10 * 60e3;
  let failRow = 0;
  const followed = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale && Object.keys(apps[id].topics || {}).some((t) => ON.has(t)));
  // first counts of the apps discovery just added (their pages were read a moment ago)
  for (const [id, t, v] of obs) observe(ticks, id, t, v);
  const fresh = new Set(obs.map((x) => x[0]));
  const { due, later } = countDue(followed, apps, ticks, Date.now(), cfg.counts, googleActive(ticks, Date.now()));
  const ids = due.filter((id) => !fresh.has(id));
  st = { at: now, apps: followed.length, due: due.length, later: later.length, ok: due.length - ids.length, fail: 0, stop: null };
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < ids.length && !st.stop) {
        if (Date.now() > stopAt) {
          st.stop = 'time limit (10 min)';
          break;
        }
        const id = ids[next++];
        for (let i = 1; i <= 2; i++) {
          try {
            const d = await gplay.app({ appId: id, lang: 'en', country: apps[id].cc || 'us', requestOptions });
            if (Number.isFinite(d.maxInstalls) && d.maxInstalls > 0) {
              observe(ticks, id, Date.now(), d.maxInstalls);
              st.ok++;
            } else st.fail++;
            failRow = 0;
            break;
          } catch (e) {
            if (busy(e)) st.stop = `HTTP ${statusOf(e) || '429/503'}`; // Google is limiting us: ask nothing more
            if (busy(e) || isNotFound(e) || i === 2) {
              st.fail++;
              if (!isNotFound(e) && ++failRow >= 6 && !st.stop) st.stop = '6 failures in a row';
              break;
            }
            await sleep(2000);
          }
        }
        await sleep(250);
      }
    }),
  );
  console.log(JSON.stringify(st));
  // Counts seen are kept even when the check stopped early; only a check of (almost) every due app counts as a
  // check (the others were counted at most slowEveryHours ago).
  if (st.ok >= due.length * 0.9) addCheck(ticks, now);
  if (!st.ok) console.log('::warning::Quick count check: Google Play answered for no app. No counts saved.');
  else {
    if (st.stop) console.log(`::warning::Quick count check stopped early (${st.stop}); ${st.ok} of ${due.length} due apps checked.`);
    prune(ticks, now, new Set(Object.keys(apps)));
    fs.writeFileSync(TICKS_FILE, JSON.stringify(ticks));
  }
}

// ---- 3. Save what discovery found (apps, verdicts), the topics' keys and the pass's stats (data/last-run.json)
if (disc) fs.writeFileSync(P('data/apps.json'), JSON.stringify(apps));
if (disc || changed.length) fs.writeFileSync(P('data/seen.json'), JSON.stringify(seen));
if (JSON.stringify(state) !== state0) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
if (disc || st) {
  const out = readJson(RUN_FILE, null) || {};
  if (disc) out.disc = disc;
  if (st) out.quick = st;
  fs.writeFileSync(RUN_FILE, JSON.stringify(out, null, 2));
}
