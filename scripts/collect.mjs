// Daily collector.
// 1. Finds gallery apps on Google Play (keyword search, top charts per country, "similar apps").
// 2. Saves each app's exact total install count for today in data/history.json.
// 3. Saves app details, country chart ranks and search ranks in data/apps.json.
// 4. Fetches the review languages of about 1/14 of the apps (data/reviews.json, for the country andaaj).
// Daily installs are worked out later (scripts/build.mjs) from Google's count updates (data/ticks.json,
// scripts/ticks.mjs) and from the difference between days.
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { est30, r30, relMsOf, reviewsDue, rowDate } from './geo.mjs';
import { addCheck, newTicks, observe, prune } from './ticks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const APPS_FILE = path.join(ROOT, 'data/apps.json');
const HIST_FILE = path.join(ROOT, 'data/history.json');
const RUN_FILE = path.join(ROOT, 'data/last-run.json');
const REV_FILE = path.join(ROOT, 'data/reviews.json');
const TICKS_FILE = path.join(ROOT, 'data/ticks.json');
const ICON_DIR = path.join(ROOT, 'site/icons');

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const apps = readJson(APPS_FILE, {});
const hist = readJson(HIST_FILE, { snaps: [], apps: {} });
// Recent chart positions: hist.ranks[appId]["country|CHART"] = { snapshotIndex: position }, kept for the last
// RANK_KEEP snapshots only (enough for a 7-day movement). The chart name is in the key, so a position is never
// compared with one from a different chart.
hist.ranks ||= {};
const RANK_KEEP = 12;
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
const titleMatch = new RegExp(cfg.titleMatch, 'i');
const galleryWord = new RegExp(cfg.galleryWord, 'i');
const titleExclude = new RegExp(cfg.titleExclude, 'i');
const termExclude = new RegExp(cfg.termExclude, 'i');
const IGN_FILE = path.join(ROOT, 'data/ignored.json');
const ignored = readJson(IGN_FILE, {}); // appId -> date it was judged "not a gallery app"
const watch = new Set(cfg.watchlist || []);
const DAY = 864e5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isNotFound = (e) => e?.status === 404 || /\b404\b|not found/i.test(String(e?.message || e));
async function retry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (isNotFound(e) || i >= tries) throw e;
      await sleep(3000 * i * i);
    }
  }
}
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
const isoDate = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

// Bump when the collector starts saving different data: the next code push then collects again at once
// (instead of waiting for the daily run), so the page never shows old data under new labels.
const COLLECT_VERSION = 2;
const stats = { v: COLLECT_VERSION, rankTerm: (cfg.rankTerm || 'gallery').toLowerCase(), date: today, at: now, terms: 0, search: 0, searchFail: 0, searchHits: 0, chart: 0, chartFail: 0, chartHits: 0, similar: 0, similarFail: 0, developers: 0, developersFail: 0, details: 0, detailsFail: 0, removed: 0, newApps: 0, newIcons: 0 };
const prevRun = readJson(RUN_FILE, null);
stats.ci = Boolean(process.env.GITHUB_ACTIONS);
stats.event = process.env.GITHUB_EVENT_NAME || 'local';

// A code push should not add an off-schedule snapshot (daily installs need ~24h steps).
// It collects only when the latest data is not from the daily job, or is more than 20 hours old.
if (stats.event === 'push' && prevRun?.ci && prevRun.v === COLLECT_VERSION && now - prevRun.at < 20 * 3600e3) {
  console.log('Push run: the daily job already collected recent data, so collection is skipped.');
  process.exit(0);
}
// The backup schedule (a few hours after the main one) collects only when the main run did not save data.
if (process.env.BACKUP_RUN === 'true' && prevRun?.ci && now - prevRun.at < 12 * 3600e3) {
  console.log('Backup run: today\'s data is already saved, so collection is skipped.');
  process.exit(0);
}
const seenToday = new Set();
// Search rank shown on the page: position in ONE search (config.rankTerm, "gallery") per country, top config.rankTop only.
// (Google returns about 30 results in most countries but 100 in Japan; a best-of-all-searches rank would also count
// rare searches that match one app's own name.) The other searches are only used to find apps.
const RANK_TERM = (cfg.rankTerm || 'gallery').toLowerCase();
const RANK_TOP = cfg.rankTop || 30;
const searchRank = {}; // appId -> { country: position in the RANK_TERM search }
const coreRank = {}; // appId -> best position in the core "gallery" searches
const chartRank = {}; // appId -> { country: { c: category, p: position } }

// ---- 1. Keywords: seed terms + Google's own search suggestions
const terms = new Map(cfg.seedTerms.map((t) => [t.toLowerCase(), cfg.searchCountries]));
// The rank search runs in every chart country, so each country has a search rank.
terms.set(RANK_TERM, [...new Set([...(terms.get(RANK_TERM) || []), ...cfg.searchCountries, ...cfg.chartCountries])]);
for (const s of cfg.suggestFrom) {
  try {
    const sug = await retry(() => gplay.suggest({ term: s, lang: 'en', country: 'us' }));
    for (const t of sug) if (!terms.has(t.toLowerCase()) && !termExclude.test(t)) terms.set(t.toLowerCase(), ['us', 'in']);
  } catch {}
}
stats.terms = terms.size;

// ---- 2. Keyword search in several countries
for (const [term, countries] of terms) {
  for (const c of countries) {
    try {
      const res = await retry(() => gplay.search({ term, num: 100, lang: 'en', country: c }));
      stats.search++;
      stats.searchHits += res.length;
      const core = cfg.coreTerms.includes(term);
      res.forEach((x, i) => {
        seenToday.add(x.appId);
        if (term === RANK_TERM && i < RANK_TOP) (searchRank[x.appId] ||= {})[c] = i + 1;
        if (core && (!coreRank[x.appId] || coreRank[x.appId] > i + 1)) coreRank[x.appId] = i + 1;
      });
    } catch {
      stats.searchFail++;
    }
    await sleep(400);
  }
}

// ---- 3. Top free charts per country (gives country ranks and finds apps that search misses)
// Failed charts are remembered per snapshot, so a failed request is not read as "dropped out of the top 200".
const chartFailNow = [];
for (const c of cfg.chartCountries) {
  for (const cat of cfg.chartCategories) {
    try {
      const list = await retry(() =>
        gplay.list({ collection: gplay.collection.TOP_FREE, category: gplay.category[cat], country: c, lang: 'en', num: cfg.chartNum })
      );
      stats.chart++;
      stats.chartHits += list.length;
      list.forEach((x, i) => {
        if (!(apps[x.appId] || seenToday.has(x.appId) || galleryWord.test(x.title || '') || titleMatch.test(x.title || ''))) return;
        seenToday.add(x.appId);
        const cr = (chartRank[x.appId] ||= {});
        if (!cr[c] || cr[c].p > i + 1) cr[c] = { c: cat, p: i + 1 };
      });
    } catch {
      stats.chartFail++;
      chartFailNow.push(`${c}|${cat}`);
    }
    await sleep(400);
  }
}

// ---- 4. "Similar apps" next to the leaders (finds brand-new apps Google shows beside them)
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
const leaders = Object.keys(apps)
  .filter((id) => !apps[id].removed)
  .sort((a, b) => momentum(b) - momentum(a))
  .slice(0, cfg.similarFromTop);
await pool(leaders, 3, async (id) => {
  try {
    const sim = await retry(() => gplay.similar({ appId: id, lang: 'en', country: 'us' }));
    stats.similar++;
    for (const x of sim) if (galleryWord.test(x.title || '') || titleMatch.test(x.title || '')) seenToday.add(x.appId);
  } catch {
    stats.similarFail++;
  }
  await sleep(300);
});

// ---- 4b. Other apps of gallery developers (gallery makers often launch new gallery apps)
// app() returns named developer ids URL-encoded ("InShot+Inc."); developer() wants the plain name.
const devName = (v) => {
  const s = String(v);
  if (/^\d+$/.test(s)) return s;
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
};
const devIds = [...new Set(
  Object.keys(apps)
    .filter((id) => !apps[id].removed && apps[id].devId)
    .sort((a, b) => momentum(b) - momentum(a))
    .slice(0, cfg.developersFromTop)
    .map((id) => devName(apps[id].devId))
)];
await pool(devIds, 3, async (devId) => {
  try {
    const list = await retry(() => gplay.developer({ devId, lang: 'en', country: 'us', num: 60 }));
    stats.developers++;
    for (const x of list) if (galleryWord.test(x.title || '') || titleMatch.test(x.title || '')) seenToday.add(x.appId);
  } catch {
    stats.developersFail++;
  }
  await sleep(300);
});

// ---- 4c. Apps you asked to follow by hand (config.json "watchlist")
for (const id of cfg.watchlist || []) seenToday.add(id);

// ---- 5. Details + exact install count for every app we follow
// Every followed app is checked daily (its own page is the accurate source), except apps that have not shown up
// in search/charts for a long time AND barely grow. Apps marked removed are re-checked for 30 days.
const keep = (id) => {
  const a = apps[id];
  if (!a) return false;
  if (a.removed) return now - Date.parse(a.removedAt || today) < 30 * DAY;
  const last = Date.parse(a.lastSeen || a.firstSeen);
  if (Number.isNaN(last) || now - last < cfg.dropAfterUnseenDays * DAY) return true;
  return momentum(id) >= cfg.dropBelowDaily;
};
// Apps judged "not gallery" are skipped for 30 days, then checked again.
const skip = (id) => !watch.has(id) && ignored[id] && now - Date.parse(ignored[id]) < 30 * DAY;
const ids = [...new Set([...seenToday, ...Object.keys(apps).filter(keep)])].filter((id) => !skip(id));
stats.skippedNotGallery = [...seenToday].filter(skip).length;

// Is this a gallery app? Wallpapers etc -> no. Title says gallery -> yes. Editors, cleaners, printing,
// call blockers -> no. Vault / album / hide-photos titles -> yes. Otherwise only if it is in a gallery-like
// Play category and ranks in the top results of the core "gallery" searches (e.g. Google Photos).
const hardExclude = new RegExp(cfg.hardExclude, 'i');
const photoWord = new RegExp(cfg.photoWord || 'photo|picture|pic|image|gallery|album', 'i');
function relevant(id, d) {
  if (watch.has(id)) return true;
  const t = d.title || '';
  if (hardExclude.test(t)) return false; // wallpapers, launchers, ...
  if (galleryWord.test(t)) return true;
  if (titleExclude.test(t)) return false; // editors, cleaners, printing, call blockers, ...
  // Vaults, albums, hide photos, ...: also needs a photo word in the title or Play description
  // ("CineVaultHD" video compressor or a game guide called "... Vault" are not gallery apps).
  if (titleMatch.test(t)) return photoWord.test(`${t} ${d.summary || ''} ${d.description || ''}`.slice(0, 4000));
  return cfg.allowedGenres.includes(d.genre) && coreRank[id] != null && coreRank[id] <= cfg.coreSearchTop;
}

// Snapshot slot: a re-run within 12 hours replaces the latest snapshot instead of adding a new one.
let slot = hist.snaps.length - 1;
if (slot < 0 || now - hist.snaps[slot] > 12 * 3600e3) {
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
// Some apps exist only in some countries: try the country that worked last time, then others.
async function details(id) {
  const tryCountries = [
    ...new Set([apps[id]?.cc, 'us', ...Object.keys(chartRank[id] || {}), ...Object.keys(searchRank[id] || {}), 'in', ...cfg.searchCountries].filter(Boolean)),
  ].slice(0, 8);
  let lastErr;
  for (const c of tryCountries) {
    try {
      return { d: await retry(() => gplay.app({ appId: id, lang: 'en', country: c })), c };
    } catch (e) {
      lastErr = e;
      if (!isNotFound(e)) break;
    }
  }
  throw lastErr;
}

await pool(ids, 3, async (id) => {
  let d, cc;
  try {
    ({ d, c: cc } = await details(id));
  } catch (e) {
    stats.detailsFail++;
    if (watch.has(id) && !apps[id] && isNotFound(e)) (stats.watchMissing ||= []).push(id);
    // Only call an app removed after 3 runs in a row where no country has it.
    if (apps[id] && isNotFound(e)) {
      apps[id].miss = (apps[id].miss || 0) + 1;
      if (apps[id].miss >= 3 && !apps[id].removed) {
        apps[id].removed = true;
        apps[id].removedAt = today;
        stats.removed++;
      }
    }
    return;
  }
  stats.details++;
  // Apps you added yourself (watchlist) are always kept.
  if (!watch.has(id) && (String(d.genreId || '').startsWith('GAME') || !relevant(id, d))) {
    ignored[id] = today;
    if (apps[id]) {
      delete apps[id];
      stats.droppedNotGallery = (stats.droppedNotGallery || 0) + 1;
    }
    return;
  }
  delete ignored[id];
  const prev = apps[id];
  if (!prev) stats.newApps++;
  const a = (apps[id] = {
    ...(prev || {}),
    t: d.title,
    dev: d.developer,
    devId: d.developerId,
    genre: d.genre,
    rel: isoDate(d.released) || prev?.rel || null,
    upd: d.updated || prev?.upd || null,
    score: d.score ? +d.score.toFixed(2) : null,
    ratings: d.ratings || 0,
    firstSeen: prev?.firstSeen || today,
    cc,
    removed: false,
    miss: 0,
    stale: false,
  });
  delete a.removedAt;
  const iconFile = path.join(ICON_DIR, `${id}.webp`);
  if (!fs.existsSync(iconFile) && d.icon) {
    try {
      const res = await fetch(`${d.icon}=w96-rw`);
      if (res.ok) {
        fs.writeFileSync(iconFile, Buffer.from(await res.arrayBuffer()));
        stats.newIcons++;
      }
    } catch {}
  }
  a.icon = fs.existsSync(iconFile) ? `icons/${id}.webp` : null;
  if (d.maxInstalls) {
    const arr = (hist.apps[id] ||= []);
    while (arr.length < hist.snaps.length) arr.push(null);
    arr[slot] = d.maxInstalls;
    tickObs.push([id, Date.now(), d.maxInstalls]);
  }
  await sleep(250);
});

// Today's ranks for every app (also when its details call failed); apps not checked today are marked stale.
const checked = new Set(ids);
for (const id in apps) {
  const a = apps[id];
  a.ranks = chartRank[id] || {};
  for (const [c, r] of Object.entries(a.ranks)) ((hist.ranks[id] ||= {})[`${c}|${r.c}`] ||= {})[slot] = r.p;
  a.sr = searchRank[id] || {};
  if (seenToday.has(id)) a.lastSeen = today;
  if (!a.removed) a.stale = !checked.has(id);
}
stats.seen = seenToday.size;
stats.followed = Object.keys(apps).filter((id) => !apps[id].removed && !apps[id].stale).length;

// Do not save anything when Google blocked us or the search/chart pages stopped working.
const problems = [];
if (stats.details === 0 || stats.detailsFail > stats.details) problems.push('most app pages failed');
if (stats.searchHits === 0) problems.push('every search came back empty');
if (stats.chart === 0) problems.push('every chart request failed');

// ---- 6. Review languages (country andaaj, scripts/geo.mjs): one page of the newest reviews per language gives
// reviews per 30 days. A language mix changes slowly, so each app is fetched about every 14 days, ~21 apps a day.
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
  const statusOf = (e) => e?.status || e?.response?.statusCode;
  const busy = (e) => [429, 503].includes(statusOf(e)) || /429|503|too many/i.test(String(e?.message || e));
  // got (inside google-play-scraper) has no default timeout: one unanswered request would hold back saving the
  // whole day's data. A timeout counts as an ordinary error (one retry, then the app stays due).
  const reqOpts = { timeout: { request: 30000 } };
  try {
    const cands = Object.keys(apps)
      .filter((id) => !apps[id].removed && !apps[id].stale && checked.has(id))
      .map((id) => ({ id, m: momentum(id) }));
    const due = reviewsDue(cands, revData.apps, today, R, stats.followed);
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

console.log(JSON.stringify(stats));
if (problems.length) {
  fs.writeFileSync(RUN_FILE, JSON.stringify({ ...stats, failed: problems }, null, 2));
  console.error(`Data not saved: ${problems.join(', ')}. Google Play may be blocking or has changed its pages.`);
  process.exit(1);
}
if (prevRun?.seen && stats.seen < prevRun.seen * 0.5) {
  console.log(`::warning::Found far fewer apps than last run (${stats.seen} vs ${prevRun.seen}). Google Play pages may have changed.`);
}

fs.mkdirSync(path.dirname(APPS_FILE), { recursive: true });
// History and icons are kept only for apps we follow.
for (const id in hist.apps) if (!apps[id]) delete hist.apps[id];
for (const id in hist.ranks) if (!apps[id]) delete hist.ranks[id];
for (const f of fs.readdirSync(ICON_DIR)) if (!apps[f.replace(/\.webp$/, '')]) fs.unlinkSync(path.join(ICON_DIR, f));
fs.writeFileSync(APPS_FILE, JSON.stringify(apps));
fs.writeFileSync(HIST_FILE, JSON.stringify(hist));
fs.writeFileSync(IGN_FILE, JSON.stringify(ignored));
// A damaged ticks.json must never stop the day's data from being saved (and is not overwritten, so it can be repaired).
try {
  const ticks = readJson(TICKS_FILE, null) || newTicks();
  if (!ticks.apps || typeof ticks.apps !== 'object') throw new Error('no "apps" in it');
  for (const [id, t, v] of tickObs.sort((x, y) => x[1] - y[1])) observe(ticks, id, t, v);
  addCheck(ticks, Date.now());
  fs.writeFileSync(TICKS_FILE, JSON.stringify(prune(ticks, now, new Set(Object.keys(apps)))));
} catch (e) {
  console.log(`::warning::data/ticks.json not updated: ${e.message}`);
}
if (GEO) {
  for (const id in revData.apps) if (!apps[id]) delete revData.apps[id];
  if (revOld) fs.renameSync(REV_FILE, path.join(ROOT, `data/reviews-${today}.json`)); // columns never shift
  fs.writeFileSync(REV_FILE, JSON.stringify(revData));
}
fs.writeFileSync(RUN_FILE, JSON.stringify(stats, null, 2));
