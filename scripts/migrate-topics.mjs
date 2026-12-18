// One-time move from the gallery-only tracker to topics (topics/<id>.json, scripts/topics.mjs).
//   node scripts/migrate-topics.mjs --dry            prints the keep/drop list, changes nothing
//   node scripts/migrate-topics.mjs                  does the move
//   --cache <file>  keeps the fetched Play pages in a file outside the repo, so a second run asks Google again for nothing
// 1. Fetches the Play page (title, genre, summary, description) of every followed app and of every app in
//    data/ignored.json, and the gallery core searches (us, in), then judges each app with the gallery rules.
// 2. Kept apps get topics.gallery = { why, fl, fd: first seen, via: ["base"], base: true, drops: 0 }; their search
//    ranks move to sr.gallery. Their history, ticks and country andaaj stay as they are.
// 3. Dropped apps go to data/archive/<YYYY-MM>-gallery-dropped.json (their apps.json row and their history, ticks,
//    chart-rank, country andaaj and review rows) and are removed from the data files; their icons are deleted.
// 4. data/ignored.json is replaced by data/seen.json (apps judged "not in any topic", re-judged after some days);
//    data/core-rank.json gets the top 10 of the core searches; config.json loses "watchlist".
// Descriptions are only matched with the rule patterns; they are never written to the repository.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, compile, loadTopics } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const CACHE = args.includes('--cache') ? path.resolve(args[args.indexOf('--cache') + 1]) : null;
const P = (f) => path.join(ROOT, f);
const readJson = (f, d) => (fs.existsSync(P(f)) ? JSON.parse(fs.readFileSync(P(f), 'utf8')) : d);
const writeJson = (f, v) => fs.writeFileSync(P(f), JSON.stringify(v));

const apps = readJson('data/apps.json', {});
if (Object.values(apps).some((a) => a.topics)) {
  if (fs.existsSync(P('data/ignored.json'))) {
    // Mixed data (e.g. a merge that took some of the old tracker's files): the collector refuses to run on it.
    console.error(
      'data/apps.json already has topics, but data/ignored.json of the old tracker is still there. Take data/ from one ' +
        "side only: all of the old tracker's data files (then run this script), or delete data/ignored.json if every other file is migrated.",
    );
    process.exit(1);
  }
  console.log('data/apps.json already has topics: nothing to migrate.');
  process.exit(0);
}
const ignored = readJson('data/ignored.json', {});
const topic = loadTopics(ROOT, { all: true }).find((t) => t.id === 'gallery');
if (!topic) throw new Error('topics/gallery.json is missing');
const T = compile(topic);
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);

// ---- 1. Play pages and core searches (at most 3 requests at a time; stop when Google says "too many")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statusOf = (e) => e?.status || e?.response?.statusCode;
const isNotFound = (e) => statusOf(e) === 404 || /\b404\b|not found/i.test(String(e?.message || e));
const busy = (e) => [429, 503].includes(statusOf(e)) || /\b(429|503)\b|too many/i.test(String(e?.message || e));
const requestOptions = { timeout: { request: 30000 }, retry: { limit: 0 } };
const cache = CACHE && fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : { pages: {}, search: {} };
const saveCache = () => CACHE && fs.writeFileSync(CACHE, JSON.stringify(cache));
let stop = null;
async function ask(fn) {
  for (let i = 1; i <= 2; i++) {
    try {
      return await fn();
    } catch (e) {
      if (busy(e)) stop = `HTTP ${statusOf(e) || '429/503'}`;
      if (busy(e) || isNotFound(e) || i === 2) throw e;
      await sleep(2000);
    }
  }
}
async function page(id) {
  if (cache.pages[id]) return cache.pages[id];
  const countries = [...new Set([apps[id]?.cc, 'us', 'in'].filter(Boolean))];
  for (const c of countries) {
    if (stop) return null;
    try {
      const d = await ask(() => gplay.app({ appId: id, lang: 'en', country: c, requestOptions }));
      const rel = Date.parse(d.released);
      return (cache.pages[id] = {
        title: d.title, genre: d.genre, genreId: d.genreId, summary: d.summary || '', description: d.description || '',
        installs: d.installs || null, maxInstalls: d.maxInstalls || null, released: Number.isNaN(rel) ? null : new Date(rel).toISOString().slice(0, 10), cc: c,
      });
    } catch (e) {
      if (!isNotFound(e)) return null;
    }
  }
  return (cache.pages[id] = { notFound: true });
}
const ids = [...new Set([...Object.keys(apps), ...Object.keys(ignored)])];
let next = 0;
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (next < ids.length && !stop) {
      const id = ids[next++];
      const had = Boolean(cache.pages[id]);
      await page(id);
      if (!had) await sleep(300);
    }
  }),
);
for (const term of topic.find.coreTerms) {
  for (const c of ['us', 'in']) {
    const key = `${term}|${c}`;
    if (cache.search[key] || stop) continue;
    try {
      cache.search[key] = (await ask(() => gplay.search({ term, num: 30, lang: 'en', country: c, requestOptions }))).map((x) => x.appId);
    } catch {}
    await sleep(400);
  }
}
saveCache();
const missing = ids.filter((id) => !cache.pages[id]);
if (stop || missing.length > ids.length * 0.05) {
  console.error(`Google Play did not answer well (${stop || `${missing.length} pages missing`}): nothing changed. Run again later.`);
  process.exit(1);
}

// ---- 2. Judge every app. Core rank = best position in the core searches (us, in) or in the saved "gallery" ranks.
const coreRank = {};
const best = (id, r) => {
  if (coreRank[id] == null || coreRank[id] > r) coreRank[id] = r;
};
for (const list of Object.values(cache.search)) list.forEach((id, i) => best(id, i + 1));
for (const [id, a] of Object.entries(apps)) for (const r of Object.values(a.sr || {})) if (Number.isFinite(r)) best(id, r);
const hist = readJson('data/history.json', { snaps: [], apps: {} });
const lastCount = (id) => {
  const arr = hist.apps[id] || [];
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i];
  return cache.pages[id]?.maxInstalls || 0;
};
const verdicts = {};
for (const id of ids) {
  const d = cache.pages[id];
  const a = apps[id];
  const app = d && !d.notFound ? { appId: id, ...d } : { appId: id, title: a?.t || id, genre: a?.genre || null };
  verdicts[id] = classify(app, T, { coreRank: coreRank[id] });
  if (!d || d.notFound) verdicts[id].fl = [...new Set([...verdicts[id].fl, 'unchecked'])];
}
const followed = Object.keys(apps);
const kept = followed.filter((id) => verdicts[id].keep);
const dropped = followed.filter((id) => !verdicts[id].keep);
const byInst = (a, b) => lastCount(b) - lastCount(a);
const name = (id) => cache.pages[id]?.title || apps[id]?.t || id;
const fmt = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const cls = {};
for (const id of dropped) cls[verdicts[id].cls] = (cls[verdicts[id].cls] || 0) + 1;
console.log(`Followed apps: ${followed.length}. Keep ${kept.length}, drop ${dropped.length} ${JSON.stringify(cls)}.`);
console.log(`Kept with a vault feature (also-vault): ${kept.filter((id) => verdicts[id].fl.includes('also-vault')).length}; kept by search rank only: ${kept.filter((id) => verdicts[id].fl.includes('by-rank')).length}; judged without a Play page: ${followed.filter((id) => verdicts[id].fl.includes('unchecked')).length}`);
console.log('\nBiggest kept apps:');
for (const id of [...kept].sort(byInst).slice(0, 20)) console.log(`  ${fmt(lastCount(id)).padStart(6)}  ${name(id)} (${id}) - ${verdicts[id].why}${verdicts[id].fl.length ? ` [${verdicts[id].fl}]` : ''}`);
console.log('\nBiggest dropped apps:');
for (const id of [...dropped].sort(byInst).slice(0, 20)) console.log(`  ${fmt(lastCount(id)).padStart(6)}  ${name(id)} (${id}) - ${verdicts[id].cls}: ${verdicts[id].why}`);
const newKeeps = Object.keys(ignored).filter((id) => !apps[id] && verdicts[id].keep);
if (newKeeps.length) {
  console.log('\nApps in ignored.json that the new rules would keep (the next daily run judges them again when it sees them):');
  for (const id of newKeeps) console.log(`  ${name(id)} (${id}) - ${verdicts[id].why}`);
}
// Checks from the plan: these must be out / in.
const has = (rx) => kept.filter((id) => rx.test(name(id)));
const checks = [
  ['no HideU', has(/hideu/i).length === 0 && !kept.includes('com.calculator.hideu')],
  ['no Keepsafe', has(/keepsafe/i).length === 0],
  ['no Calculator Lock', has(/calculator/i).length === 0],
  ['no "Gallery Vault" (visky)', !kept.includes('com.thinkyeah.galleryvault') && has(/^gallery vault/i).length === 0],
  ['no "Gallery Lock"', has(/^gallery lock/i).length === 0],
  ['Google Photos kept', kept.includes('com.google.android.apps.photos')],
  ['Gallery by Google kept', kept.includes('com.google.android.apps.photosgo')],
  ['Simple Gallery kept', kept.some((id) => /^simple gallery/i.test(name(id)))],
  ['Multi Gallery kept', kept.includes('com.multigallery.app')],
];
console.log('\nChecks:');
for (const [what, ok] of checks) console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
if (DRY) {
  console.log('\nDry run: nothing changed.');
  process.exit(0);
}
if (checks.some(([, ok]) => !ok)) {
  console.error('A check failed: nothing changed.');
  process.exit(1);
}

// ---- 3. Archive the dropped apps, then remove them everywhere
const ticks = readJson('data/ticks.json', null);
const geoState = readJson('data/geo-state.json', null);
const geoCalib = readJson('data/geo-calib.json', null);
const reviews = readJson('data/reviews.json', null);
const archive = {
  at: now,
  about: 'Apps the gallery topic rules dropped when the tracker moved to topics (scripts/migrate-topics.mjs). Rows as they were in each data file; history columns match "snaps".',
  snaps: hist.snaps,
  geoKeys: geoState?.keys || null,
  apps: {},
};
const drop = new Set(dropped);
for (const id of dropped) {
  archive.apps[id] = {
    row: apps[id],
    verdict: { cls: verdicts[id].cls, why: verdicts[id].why },
    history: hist.apps[id] ?? null,
    ranks: hist.ranks?.[id] ?? null,
    ticks: ticks?.apps?.[id] ?? null,
    geo: geoState?.apps?.[id] ?? null,
    reviews: reviews?.apps?.[id] ?? null,
  };
  delete apps[id];
  delete hist.apps[id];
  if (hist.ranks) delete hist.ranks[id];
  if (ticks?.apps) delete ticks.apps[id];
  if (geoState?.apps) delete geoState.apps[id];
  if (geoCalib?.over) delete geoCalib.over[id];
  if (reviews?.apps) delete reviews.apps[id];
  const icon = P(`site/icons/${id}.webp`);
  if (fs.existsSync(icon)) fs.unlinkSync(icon);
}
fs.mkdirSync(P('data/archive'), { recursive: true });
writeJson(`data/archive/${today.slice(0, 7)}-gallery-dropped.json`, archive);

// ---- 4. Kept apps join the gallery topic (as the topic's starting list, so they do not count as "found today")
for (const id of kept) {
  const a = apps[id];
  const v = verdicts[id];
  const fd = Date.parse(a.firstSeen);
  a.topics = { gallery: { why: v.why, fl: v.fl, fd: Number.isNaN(fd) ? now : fd, via: ['base'], base: true, drops: 0 } };
  a.sr = { gallery: a.sr || {} };
}
writeJson('data/apps.json', apps);
writeJson('data/history.json', hist);
if (ticks) writeJson('data/ticks.json', ticks);
if (geoState) writeJson('data/geo-state.json', geoState);
if (geoCalib) writeJson('data/geo-calib.json', geoCalib);
if (reviews) writeJson('data/reviews.json', reviews);

// ---- 5. seen.json (apps judged and not followed: dropped now + ignored ones the rules still drop), core ranks
const seen = readJson('data/seen.json', { v: 1, apps: {} });
for (const id of ids) {
  if (apps[id] || verdicts[id].keep) continue;
  const d = cache.pages[id] || {};
  seen.apps[id] = [d.title || archive.apps[id]?.row?.t || '', d.released || archive.apps[id]?.row?.rel || null, d.genre || null, d.installs || null, today, { gallery: verdicts[id].cls }];
}
writeJson('data/seen.json', seen);
if (fs.existsSync(P('data/ignored.json'))) fs.unlinkSync(P('data/ignored.json'));
const cr = readJson('data/core-rank.json', {});
cr.gallery = Object.fromEntries(Object.entries(coreRank).filter(([id, r]) => r <= 10 && apps[id]).sort((x, y) => x[1] - y[1]));
writeJson('data/core-rank.json', cr);
const cfg = JSON.parse(fs.readFileSync(P('config.json'), 'utf8'));
if (cfg.watchlist) {
  delete cfg.watchlist;
  fs.writeFileSync(P('config.json'), `${JSON.stringify(cfg, null, 2)}\n`);
}
console.log(`\nDone: ${kept.length} apps in the gallery topic, ${dropped.length} archived in data/archive/${today.slice(0, 7)}-gallery-dropped.json, ${Object.keys(seen.apps).length} apps in data/seen.json.`);
