// Quick count check (every few hours, .github/workflows/daily.yml): asks Google Play for the exact install count of
// every followed app and keeps the changes in data/ticks.json (see scripts/ticks.mjs). Nothing else is changed.
// Google updates each app's count about once a day at its own time; checking every few hours shows when, so daily
// installs come from Google's real updates and appear the same day for a newly tracked app.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addCheck, newTicks, observe, prune } from './ticks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TICKS_FILE = path.join(ROOT, 'data/ticks.json');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const apps = readJson(path.join(ROOT, 'data/apps.json'), {});
const now = Date.now();
let ticks;
try {
  ticks = readJson(TICKS_FILE, null) || newTicks();
  if (!ticks.apps || typeof ticks.apps !== 'object') throw new Error('no "apps" in it');
} catch (e) {
  // Never overwrite a file that could not be read: someone can still repair it.
  console.log(`::warning::data/ticks.json could not be read (${e.message}); quick check skipped.`);
  process.exit(0);
}

// The daily run (or another quick check) has just looked at every count: nothing new to learn (QUICK_FORCE=1: check anyway).
if (now - (ticks.checks?.at(-1) || 0) < 50 * 60e3 && process.env.QUICK_FORCE !== '1') {
  console.log('Counts were checked less than an hour ago: quick check skipped.');
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statusOf = (e) => e?.status || e?.response?.statusCode;
const isNotFound = (e) => statusOf(e) === 404 || /\b404\b|not found/i.test(String(e?.message || e));
const busy = (e) => [429, 503].includes(statusOf(e)) || /\b(429|503)\b|too many/i.test(String(e?.message || e));
// got (inside google-play-scraper) has no default timeout, and it retries a timed-out request twice by itself:
// one try per request here (the loop below tries again once), 30 seconds at most.
const requestOptions = { timeout: { request: 30000 }, retry: { limit: 0 } };
// Billed GitHub minutes: start no new app after 10 minutes, and stop after 6 failures in a row (Google not answering).
const stopAt = now + 10 * 60e3;
let failRow = 0;

const ids = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale);
const st = { apps: ids.length, ok: 0, fail: 0, stop: null };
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

// Counts seen are kept even when the check stopped early; only a check of (almost) every app counts as a check.
if (st.ok >= ids.length * 0.9) addCheck(ticks, now);
if (!st.ok) {
  console.log('::warning::Quick count check: Google Play answered for no app. Nothing saved.');
  process.exit(0);
}
if (st.stop) console.log(`::warning::Quick count check stopped early (${st.stop}); ${st.ok} of ${ids.length} apps checked.`);
prune(ticks, now, new Set(Object.keys(apps)));
fs.writeFileSync(TICKS_FILE, JSON.stringify(ticks));
