// Quick discovery: finds new apps of every switched-on topic (topics/<id>.json) within hours, without "+ Add app".
// Runs at the start of every quick job (scripts/quick.mjs, every 3 hours). The daily run (scripts/collect.mjs) uses
// the same lists and candidate checks, and judges the candidates with its own app-page pass.
//
// 1. Lists (title, genre and install bucket come free in every row):
//    - Google Play's "Top new free" chart (apps released in about the last 30 days) for the union of the topics'
//      chart categories plus discovery.extraNewChartCategories, in countries.newChart;
//    - "Movers & shakers" for the topics' chart categories in countries.movers (both charts of all the other countries once a
//      day in the full run: wideCharts);
//    - each topic's find.quickTerms in countries.quickSearch, and its find.local terms in their own country/language;
//    - this pass's share of the rotating daily searches (discovery.searchGroups: scripts/slots.mjs picks the groups),
//      last, so the time cap cuts them first (the next run asks the rest of a group cut short).
//    The two charts are not part of google-play-scraper: they use the same call as gplay.list (vyAe2) with another
//    chart name. A chart that does not answer never fails the run: the "disc" block of data/last-run.json says so,
//    and a chart that comes back shorter never means an app was removed.
//    - titles of the topics' own apps as searches (titleJobs): each brings the apps most like it.
//    A search gives all apps that Google Play has for it, about 250 (scripts/batch.mjs; the search page only shows the first
//    16 to 30).
// 2. Every row goes through each topic's title check (scripts/topics.mjs prefilter). Skipped: apps already in the
//    topic, and apps judged "not in the topic" in data/seen.json whose title has not changed (kept seenKeepDays).
// 3. The app page of each candidate is fetched and judged (topics.mjs classify); the topic's follow rule decides
//    (new apps of any size, older apps from minInstallsOld installs). A new app goes into data/apps.json with its
//    first count (inst0, shown at once), and topics[id] = { why, fl, fd: found time, via, base, drops: 0 }.
// 4. Similar apps and the developer page of each newly added new app (discovery.graphPerNewApp), one level deep.
// Two requests at a time with pauses between (QUICK_GATE), many searches or apps in each; on HTTP 429/503 it waits a minute
// once, then stops; it stops after discovery.quickMaxMinutes.
// Play descriptions are untrusted text: only topics.mjs reads them (pattern counts); nothing here saves or shows them.
//
// via = how an app was found: ["newchart", country, category, position], ["movers", country, category, position],
//   ["search", country, term, position], ["top", country, category, position] (daily Top free charts),
//   ["similar", appId] and ["dev", developer] (both with a country behind when it was not the US store), ["daily"] (a followed
//   app's own page), ["base"] (before topics existed).
import gplay from 'google-play-scraper';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, compile, followOf, followOk, isMain, isNewRel, memberStep, prefilter, topicKeys } from './topics.mjs';
import { SPOKEN, homesOf, wordsRx } from './words.mjs';

export const DAY = 864e5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const statusOf = (e) => e?.status || e?.response?.statusCode;
export const isNotFound = (e) => statusOf(e) === 404 || /\b404\b|not found/i.test(String(e?.message || e));
export const busy = (e) => [429, 503].includes(statusOf(e)) || /\b(429|503)\b|too many/i.test(String(e?.message || e));
export const isoDate = (s) => {
  const t = typeof s === 'number' ? s : Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};
// "100,000+" -> 100000 (0 when unknown)
export const bucketNum = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
const normTitle = (s) => String(s || '').normalize('NFC').trim().toLowerCase();

// ---- Google Play requests (no retry here: makeGate().ask tries twice)

const CHART_URL =
  'https://play.google.com/_/PlayStoreUi/data/batchexecute?rpcids=vyAe2&source-path=%2Fstore%2Fapps&f.sid=-4178618388443751758' +
  '&bl=boq_playuiserver_20220612.08_p0&authuser=0&soc-app=121&soc-platform=1&soc-device=1&_reqid=82003&rt=c';
let chartBody = null;
// Request body of gplay.list (google-play-scraper 10.1.4, lib/list.js), read from the installed library so the
// tokens stay the library's own. null when the library changed: then every chart request fails (and is reported).
export function chartTemplate() {
  if (chartBody !== null) return chartBody;
  try {
    const dir = path.dirname(fileURLToPath(import.meta.resolve('google-play-scraper')));
    chartBody = fs.readFileSync(path.join(dir, 'lib/list.js'), 'utf8').match(/const body = `([^`]+)`/)?.[1] || '';
  } catch {
    chartBody = '';
  }
  return chartBody;
}

// One app row of a chart or search answer.
export function playRow(r) {
  return { appId: r?.[0]?.[0], title: r?.[3], genre: r?.[5] || null, installs: r?.[15] || null, dev: r?.[14] || null };
}
// Chart answer (vyAe2) -> rows in chart order.
export function rowsOfChart(text) {
  const input = JSON.parse(String(text).split('\n')[3]);
  const obj = JSON.parse(input?.[0]?.[2] ?? 'null');
  return (obj?.[0]?.[1]?.[0]?.[28]?.[0] || []).map((x) => playRow(x?.[0])).filter((x) => x.appId);
}
// Search page (first page, one request) -> rows in result order, read like google-play-scraper's search: the first
// section with apps, and an exact-match card (if any) in front.
export function rowsOfSearch(html) {
  let data = null;
  for (const m of String(html).match(/>AF_initDataCallback[\s\S]*?<\/script/g) || []) {
    if (m.match(/(ds:.*?)'/)?.[1] !== 'ds:4') continue;
    const v = m.match(/data:([\s\S]*?), sideChannel: {}}\);<\//);
    if (v) data = JSON.parse(v[1]);
    break;
  }
  const sections = data?.[0]?.[1] || [];
  const list = sections.map((s) => s?.[22]?.[0]).find((x) => Array.isArray(x) && x.length) || [];
  const out = list.map((a) => playRow(a?.[0]));
  for (const s of sections) {
    const ex = s?.[23]?.[16];
    if (!ex?.[3]?.[12]?.[0]?.[0]) continue;
    const id = ex[3][12][0][0];
    if (!out.some((x) => x.appId === id)) out.unshift({ appId: id, title: ex[2]?.[0]?.[0], genre: null, installs: null, dev: ex[2]?.[68]?.[0] || null });
    break;
  }
  return out.filter((x) => x.appId);
}

// Network client. Every call has a 30 s timeout. Rows carry the request language (titles and genres of a non-English
// page are in that language).
export function playClient({ timeoutMs = 30000 } = {}) {
  const requestOptions = { timeout: { request: timeoutMs }, retry: { limit: 0 } };
  const get = async (url, init = {}) => {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r.text();
  };
  const devName = (v) => {
    const s = String(v);
    if (/^\d+$/.test(s)) return s;
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s.replace(/\+/g, ' ');
    }
  };
  return {
    async chart(coll, cat, cc, num = 200) {
      const tpl = chartTemplate();
      if (!tpl) throw new Error('chart call not found in google-play-scraper');
      const body = tpl.replace('${num}', num).replace('${collection}', coll).replace('${category}', cat);
      const text = await get(`${CHART_URL}&hl=en&gl=${cc}`, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      });
      return rowsOfChart(text).map((x) => ({ ...x, lang: 'en' }));
    },
    async search(term, cc, lang = 'en') {
      const html = await get(`https://play.google.com/store/search?c=apps&q=${encodeURIComponent(term)}&hl=${lang}&gl=${cc}`);
      return rowsOfSearch(html).map((x) => ({ ...x, lang }));
    },
    app: (appId, cc) => gplay.app({ appId, lang: 'en', country: cc, requestOptions }),
    async similar(appId) {
      const list = await gplay.similar({ appId, lang: 'en', country: 'us', requestOptions });
      return list.map((x) => ({ appId: x.appId, title: x.title, genre: null, installs: null, dev: x.developer || null, lang: 'en' }));
    },
    async developer(devId, cc = 'us') {
      const list = await gplay.developer({ devId: devName(devId), lang: 'en', country: cc, num: 60, requestOptions });
      return list.map((x) => ({ appId: x.appId, title: x.title, genre: null, installs: null, dev: x.developer || null, lang: 'en' }));
    },
    suggest: (term, cc, lang = 'en') => gplay.suggest({ term, lang, country: cc, requestOptions }),
    devName,
  };
}

// Request pacing: at most n requests at a time, a gap after each. ask() tries a request twice (2 s apart).
// HTTP 429/503 ("too many requests"): every request of this gate waits (pauseMs, then 2 x pauseMs, 3 x ...), and the
// gate goes on slower: one request at a time, twice the gap (at most maxGapMs). Every 40 answers in a row bring the
// gap back down a step (and n requests at a time once it is back to gapMs). After `pauses` pauses it stops every
// later request of the gate (gate.stop says why). pauses 0: stops at once.
export function makeGate({ n = 3, gapMs = 300, pauses = 0, pauseMs = 60e3, maxGapMs = 2000 } = {}) {
  const g = { stop: null, req: 0, fail: 0, paused: 0, until: 0, pausedAt: 0, lim: n, gap: gapMs, active: 0, okRow: 0, nextAt: 0 };
  const stopped = () => new Error(`stopped (${g.stop})`);
  g.ask = async (fn) => {
    for (let i = 1; ; i++) {
      if (g.stop) throw stopped();
      // wait for a pause to end, and for a free slot (fewer slots after "too many requests"; while slowed down, the
      // gap is kept between any two requests of the gate, not only per worker)
      while (g.until > Date.now() || g.active >= g.lim || g.nextAt > Date.now()) {
        await sleep(Math.max(g.until, g.nextAt) > Date.now() ? Math.max(g.until, g.nextAt) - Date.now() : 50);
        if (g.stop) throw stopped();
      }
      g.active++;
      g.req++;
      const sent = Date.now();
      let err;
      try {
        const out = await fn();
        if (g.gap > gapMs && ++g.okRow >= 40) {
          g.okRow = 0;
          g.gap = Math.max(gapMs, Math.round(g.gap * 0.7));
          if (g.gap === gapMs) g.lim = n;
        }
        return out;
      } catch (e) {
        err = e;
        g.fail++;
        g.okRow = 0;
      } finally {
        g.active--;
        if (g.lim < n) g.nextAt = Date.now() + g.gap;
      }
      if (busy(err)) {
        // sent before the latest pause began (it was on its way): wait for that pause, try again
        if (sent < g.pausedAt && i < 3) continue;
        if (g.paused < pauses) {
          g.paused++;
          g.pausedAt = Date.now();
          g.until = g.pausedAt + pauseMs * g.paused;
          g.lim = 1;
          g.gap = Math.min(maxGapMs, Math.max(2 * g.gap, 500));
          continue;
        }
        g.stop ||= `HTTP ${statusOf(err) || '429/503'}`;
        throw err;
      }
      if (isNotFound(err) || i >= 2) throw err;
      await sleep(2000);
    }
  };
  // Runs fn over items; starts nothing after `until` (ms, or a function giving it, asked before each item) or after a
  // stop. Returns false when it was cut short.
  g.each = async (items, fn, until = Infinity) => {
    let next = 0;
    let cut = false;
    await Promise.all(
      Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) {
          if (g.stop || Date.now() > (typeof until === 'function' ? until() : until)) {
            cut = true;
            break;
          }
          const k = next++;
          try {
            await fn(items[k], k);
          } catch {}
          await sleep(g.gap);
        }
      }),
    );
    return !cut;
  };
  return g;
}
// The quick pass's discovery gate (scripts/quick.mjs, batch.mjs): two requests at a time, 0.7 s after each; one "too many
// requests" waits a minute and goes on slower, a second stops. many: enough to fill the requests (20 searches of a country), and
// not more, as those on their way are still finished after a time limit.
export const QUICK_GATE = Object.freeze({ n: 2, gapMs: 700, pauses: 1, pauseMs: 60e3, many: 240 });
// When discover() stops starting list requests (ms): when the candidates found so far need the rest of the time, their
// pages (per: ms for each, batch.mjs gives its own; else the gate's gap and 0.7 s: one request each) and a minute for the
// similar-apps lookups of the new finds, but never before 60% of the time. Few candidates: the lists (the rotating searches
// last) get most of it.
export const LIST_SHARE = 0.6;
export const listEndOf = ({ t0, deadline, cands = 0, gap = 600, per = gap + 700 }) => Math.max(t0 + (deadline - t0) * LIST_SHARE, deadline - 60e3 - cands * per);

// Failures in a row: a request for many apps at once gives them all the same error, which counts once. fail(e) -> how many.
export function failRun() {
  let row = 0;
  let last = null;
  return {
    ok() {
      row = 0;
      last = null;
    },
    fail(e) {
      if (e !== last) row++;
      last = e;
      return row;
    },
  };
}

// ---- Pure parts (scripts/discover.test.mjs)

// Chart categories of the topics (union, in topic order).
export const topicCats = (topics) => [...new Set(topics.flatMap((t) => t.find?.chartCategories || []))];

// The quick pass's list requests, most useful first (the time cap cuts the end). extra: more searches at the end
// (searchJobs rows: the pass's rotating searches, scripts/slots.mjs, each keeping its group (grp) and its topic; titleJobs:
// "of" = the app whose name it is, "nth" = which further country); one that is also a quick search is asked once, as the quick
// search. own: the topics whose list it is (topics.mjs rules.about): a search is its topic's, a chart is every such topic's. An
// app of a chart whose name says nothing ("HoneyTV", "PocketCapLite", "Vanta Surf") shows what it is only on its page: on 28 Dec
// 2026 the charts of 71 countries had 71 short drama apps like that which no search or similar-apps list had brought, 18 of
// them with 100,000 installs or more, among 20,494 pages read once (data/seen.json keeps the others).
const ofName = (j) => (j.of ? { of: j.of, ...(j.nth == null ? {} : { nth: j.nth }) } : {});
export const byAbout = (topics) => topics.filter((t) => t.rules?.about).map((t) => t.id);
export function listJobs(topics, cfg, { charts = true, searches = true, extra = [] } = {}) {
  const C = cfg.countries || {};
  const cats = topicCats(topics);
  const jobs = [];
  const readers = byAbout(topics);
  if (charts) {
    // besides the topics' own categories: the new-apps chart of all apps (extraNewChartCategories), and for topics of games
    // the one of all games
    const more = [...(topics.every((t) => t.rules?.games) ? [] : cfg.discovery?.extraNewChartCategories || []), ...(topics.some((t) => t.rules?.games) ? ['GAME'] : [])];
    const newCats = [...new Set([...cats, ...more])];
    for (const cc of C.newChart || []) for (const cat of newCats) jobs.push({ kind: 'newchart', coll: 'topselling_new_free', cat, cc, own: readers });
    for (const cc of C.movers || []) for (const cat of cats) jobs.push({ kind: 'movers', coll: 'movers_shakers', cat, cc, own: readers });
  }
  if (searches) {
    for (const t of topics) {
      const own = [t.id];
      for (const term of t.find?.quickTerms || []) for (const cc of C.quickSearch || ['us']) jobs.push({ kind: 'search', term, cc, lang: 'en', own });
      for (const [term, cc, lang] of t.find?.local || []) jobs.push({ kind: 'search', term, cc, lang: lang || 'en', own });
    }
  }
  for (const j of extra) jobs.push({ kind: 'search', term: j.term, cc: j.cc, lang: j.lang || 'en', grp: j.grp ?? null, own: j.own || [], ...ofName(j) });
  const have = new Map();
  for (const j of jobs) {
    const k = j.kind === 'search' ? `s|${j.term.toLowerCase()}|${j.cc}|${j.lang}` : `${j.coll}|${j.cat}|${j.cc}`;
    const first = have.get(k);
    if (!first) have.set(k, j);
    else if (j.own) have.set(k, { ...first, own: [...new Set([...first.own, ...j.own])], ...(first.of ? {} : ofName(j)) });
  }
  return [...have.values()];
}

// The full run's Top free charts (chart ranks) of the topics' chart categories, in countries.charts.
const topJobs = (topics, ccs) => ccs.flatMap((cc) => topicCats(topics).map((cat) => ({ kind: 'top', coll: 'topselling_free', cat, cc, own: byAbout(topics) })));
export const topCharts = (topics, cfg) => topJobs(topics, cfg.countries?.charts || []);

// The same three charts in all the other countries (countries.wide), once a day in the full run, only to find apps: an app that
// is new or rises in one country stands in that country's charts first. Without those that listJobs and topCharts ask already.
export function wideCharts(topics, cfg) {
  const C = cfg.countries || {};
  const ccs = [...new Set([...(C.charts || []), ...(C.newChart || []), ...(C.movers || []), ...(C.wide || [])])];
  const of = (c) => listJobs(topics, { ...cfg, countries: c }, { searches: false });
  const key = (j) => `${j.coll}|${j.cat}|${j.cc}`;
  const have = new Set([...of(C), ...topCharts(topics, cfg)].map(key));
  return [...of({ ...C, newChart: ccs, movers: ccs }), ...topJobs(topics, ccs)].filter((j) => !have.has(key(j)));
}

// Searches of one country and language go out together, 20 in a request (scripts/batch.mjs). Within each block of jobs (the
// most useful first: a time cap cuts the end) those of the same country and language stand together, so that the
// requests are full: 1,260 searches of four changed topics (52 countries and languages) took 770 requests and most of a quick
// pass, and take about 280 this way (28 Dec 2026). A rotating group's searches and the titles stay behind the searches that
// stood before them. of: the job of an item.
export function byCountry(items, { block = 2000, of = (x) => x } = {}) {
  const out = [];
  for (let i = 0; i < items.length; i += block) {
    const lines = new Map();
    for (const x of items.slice(i, i + block)) {
      const j = of(x);
      const k = `${j.of ? 'title' : j.grp ?? ''}|${j.coll || ''}|${j.cc}|${j.lang || ''}`;
      if (!lines.has(k)) lines.set(k, []);
      lines.get(k).push(x);
    }
    for (const l of lines.values()) out.push(...l);
  }
  return out;
}

// Names of the topics' own apps as searches [{ term, cc, lang, kind: "title", of: appId, own: its topics, nth }]: Google Play
// answers with the apps most like it, the best way to those that a topic's search terms do not reach (28 Dec 2026: the
// drama apps found went from 1,000 to 3,000). A name that several apps have (117 are called "Alarm Clock") is one search.
// Each name once in `every` days in its app's country (data/apps.json "ts": the day of that search, days since 1970), then
// once in each country of `more` (config.json countries.titles; nth: which one): every country's Google Play has its own order,
// and some big apps come in the answers of a few countries only (28 Dec 2026: two drama apps with 3 and 4 million installs
// came in Brazil, Indonesia and Mexico, not in the United States or India). "tc": the countries of `more` asked since the day
// "ts", one bit each (1 the first, 2 the second, 4 the third ...): a new country goes to the list's end.
// Order: the names never asked, new apps and the biggest first; then the names written in a further country's own language, there
// (words.mjs homesOf; 28 Dec 2026: 1,000 of them brought 103 new apps, Korean names in Korea 561); then the further countries, the
// biggest names first, each country at its own pace; then the names asked longest ago. The topics in turn. inst: appId -> installs.
// pace (config.json countries.titlePace): country -> a number, 1 the fastest: with 1 and 8, the first country is at its 80th name
// when the other one is at its 10th. 28 Dec 2026, new apps for 1,000 names: India 53, Brazil 23, Vietnam, Indonesia, Korea and
// Japan 13 to 17, the other countries 0 to 8 (of these some big ones, for the names of big apps).
export const dayNo = (t) => Math.floor(t / DAY);
const HOME = 0.01; // the pace of the names in a country's own language: before all others
export function titleJobs(apps, topics, now, { max = 1000, every = 30, inst = () => 0, more = [], pace = {} } = {}) {
  const day = dayNo(now);
  const by = new Map(topics.map((t) => [t.id, []]));
  const names = new Map();
  const local = new Map(topics.map((t) => [t.id, t.find?.local || []]));
  for (const [id, a] of Object.entries(apps)) {
    if (a.removed || a.missAt != null || a.stale) continue;
    const own = Object.keys(a.topics || {}).filter((t) => by.has(t));
    const term = String(a.t || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!own.length || term.length < 2) continue;
    const k = term.toLowerCase();
    let x = names.get(k);
    if (!x) names.set(k, (x = { n: -1, own: new Set(), isNew: false, ts: -1, tc: 0 }));
    const n = inst(id) || 0;
    const cc = a.cc || 'us';
    if (n > x.n) Object.assign(x, { n, term, id, cc }); // the name's biggest app
    if ((a.ts ?? -1) > x.ts) Object.assign(x, { ts: a.ts, at: id, atCc: cc }); // the app that the name was last asked for
    if (day - a.ts < every) x.tc |= a.tc || 0;
    for (const t of own) x.own.add(t);
    x.isNew ||= now - Date.parse(a.rel || '') <= 60 * DAY;
  }
  for (const x of names.values()) {
    x.own = [...x.own];
    by.get(x.own[0]).push(x);
  }
  const lines = [...by.values()].map((l) => {
    const jobs = [];
    l.sort((x, y) => y.n - x.n);
    l.forEach((x, i) => {
      const job = (cc, of, nth) => ({ term: x.term, cc, lang: 'en', kind: 'title', of, own: x.own, ...(nth == null ? {} : { nth }) });
      if (day - x.ts >= every) {
        jobs.push({ at: x.ts < 0 ? [0, x.isNew ? 0 : 1, i] : [2, x.ts, i], job: job(x.cc, x.id) });
        return;
      }
      const homes = more.length ? homesOf(x.term, x.own.flatMap((t) => local.get(t))) : null;
      more.forEach((cc, nth) => {
        if (cc !== x.atCc && !((x.tc >> nth) & 1)) jobs.push({ at: [1, (i + 1) * (homes.has(cc) ? HOME : (pace[cc] ?? 10)), nth], job: job(cc, x.at, nth) });
      });
    });
    return jobs.sort((p, q) => p.at[0] - q.at[0] || p.at[1] - q.at[1] || p.at[2] - q.at[2]);
  });
  const out = [];
  for (let i = 0; out.length < max && lines.some((l) => i < l.length); i++) for (const l of lines) if (i < l.length && out.length < max) out.push(l[i].job);
  return out;
}
// The mark of a name search that was answered (j: a job of titleJobs).
export function titleAsked(apps, j, now) {
  const a = apps[j.of];
  if (!a) return;
  if (j.nth != null) a.tc = (a.tc || 0) | (1 << j.nth);
  else {
    a.ts = dayNo(now);
    delete a.tc;
  }
}
// How a name search found an app: a further country's with that country (its app page may stand only there).
export const titleVia = (j) => ['similar', j.of, ...(j.nth == null ? [] : [j.cc])];

// ---- Daily searches (scripts/collect.mjs)

const lc = (s) => String(s || '').trim().toLowerCase();
// Search year: the coming year from October on ("calendar 2027" in December 2026).
export const searchYear = (now) => new Date(now + 92 * DAY).getUTCFullYear();
// Modifier searches of the discovery study (they find small new apps): "new gallery", "gallery 2027", ...
export const MODS = (k, year) => [
  `new ${k}`, `${k} ${year}`, `${k} app ${year}`, `${k} new app`, `simple ${k}`, `${k} lite`, `${k} ios style`,
  `${k} for android`, `${k} hd`, `${k} offline`, `best ${k}`, `${k} free`, `${k} fast`, `${k} pro`,
];

// One topic's daily searches: [{ term, cc, lang, kind, core, rank }]. kind: seed (seedTerms in countries.search; the
// rank term also in every chart country), local (find.local), mod (MODS of the rank term, us + in), sug (Google's
// suggestions, data/suggest.json), wide (find.quickTerms, and the find.local words of the languages spoken there, in
// countries.wide, all the other countries: an app that is big in one country, "Kalendar Malaysia", "Calendario Argentina",
// stands only in that country's answers). core: a coreTerms search (its top 10 can keep a
// title without a topic word); rank: the rank-term search shown as the topic's search rank.
// Core, rank-term and local searches ("fixed", isFixedSearch) are made by every full run. The others only find
// candidates ("rotating": seed terms that are neither core nor the rank term, modifiers, suggestions, wide ones):
// - groups > 1 (discovery.searchGroups): they are split into `groups` fixed groups (slotOf; the wide ones a country at a
//   time, as searches of one country share a request) that are spread over the day's runs, the full run and the quick passes
//   (scripts/slots.mjs picks each run's groups: pick = group numbers, null = all). Each rotating search returned carries its
//   group (grp); fixed: false leaves the fixed ones out.
// - else rotate > 1 (discovery.searchRotateDays alone, the older way): split into `rotate` fixed groups (rotGroup),
//   and a full run makes one group a day (day = days since 1970). rotate 1: all of them in every full run.
export const searchKey = (j) => `${lc(j.term)}|${j.cc}|${j.lang}`;
export const isFixedSearch = (j) => Boolean(j.core || j.rank || j.kind === 'local');
export const rotGroup = (j, rotate) => {
  let h = 0;
  for (const ch of `${lc(j.term)}|${j.cc}|${j.lang}`) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % rotate;
};
// Group of a rotating search (discovery.searchGroups): a hash of its term, country and language (FNV-1a, then mixed so
// that every bit counts), so a search keeps its group when other searches come and go (suggestions, topics).
export const slotOf = (j, groups) => {
  let h = 0x811c9dc5;
  for (const ch of searchKey(j)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) % groups;
};
export function searchJobs(topic, cfg, { sug = [], year = searchYear(Date.now()), maxSug = 100, rotate = 1, day = 0, groups = 0, pick = null, fixed = true } = {}) {
  const f = topic.find || {};
  const C = cfg.countries || {};
  const rankTerm = lc(f.rankTerm);
  const core = new Set((f.coreTerms || []).map(lc));
  const jobs = [];
  const own = [topic.id];
  for (const t of f.seedTerms || []) for (const cc of C.search || ['us']) jobs.push({ term: t, cc, lang: 'en', kind: 'seed' });
  if (rankTerm) for (const cc of new Set([...(C.search || []), ...(C.charts || [])])) jobs.push({ term: rankTerm, cc, lang: 'en', kind: 'seed' });
  for (const [t, cc, lang] of f.local || []) jobs.push({ term: t, cc, lang: lang || 'en', kind: 'local' });
  if (f.modifiers && rankTerm) for (const t of MODS(rankTerm, year)) for (const cc of ['us', 'in']) jobs.push({ term: t, cc, lang: 'en', kind: 'mod' });
  for (const [t, cc, lang] of sug.slice(0, maxSug)) jobs.push({ term: t, cc, lang: lang || 'en', kind: 'sug' });
  (C.wide || []).forEach((cc, turn) => {
    for (const t of f.quickTerms || []) jobs.push({ term: t, cc, lang: 'en', kind: 'wide', turn });
    for (const [t, , lang] of f.local || []) if (SPOKEN[lang]?.includes(cc)) jobs.push({ term: t, cc, lang, kind: 'wide', turn });
  });
  const have = new Set();
  const all = jobs
    .filter((j) => {
      const k = `${lc(j.term)}|${j.cc}|${j.lang}`;
      return !have.has(k) && have.add(k);
    })
    .map((j) => ({ ...j, own, core: j.kind !== 'wide' && j.lang === 'en' && core.has(lc(j.term)), rank: j.kind !== 'wide' && j.lang === 'en' && lc(j.term) === rankTerm }));
  if (groups > 1) {
    const want = pick == null ? null : new Set(pick);
    return all.flatMap((j) => {
      if (isFixedSearch(j)) return fixed ? [j] : [];
      const grp = j.kind === 'wide' ? j.turn % groups : slotOf(j, groups);
      return !want || want.has(grp) ? [{ ...j, grp }] : [];
    });
  }
  return all.filter((j) => rotate <= 1 || isFixedSearch(j) || rotGroup(j, rotate) === day % rotate);
}

// Requests that refresh a topic's Google suggestions (weekly): [[term, country, lang]].
export function suggestJobs(topic, cfg) {
  const f = topic.find || {};
  const jobs = [];
  for (const t of f.suggestFrom || []) for (const cc of cfg.countries?.quickSearch || ['us']) jobs.push([t, cc, 'en']);
  for (const [t, cc, lang] of f.local || []) jobs.push([t, cc, lang || 'en']);
  // (suggestWord: a topic of games asks for "arrow a", not "arrow game a")
  const word = lc(f.suggestWord || f.rankTerm);
  if (word) for (const ch of 'abcdefghijklmnopqrstuvwxyz') jobs.push([`${word} ${ch}`, 'us', 'en']);
  return jobs;
}

// Suggestions -> the topic's suggestion searches [[term, country, lang]]: new terms only (not a seed, local or
// modifier term), find.termExclude and the admin's "leave out" words out, in the order Google gave them, at most max.
// results: [[[term, country, lang], [suggestion, ...]], ...]
export function suggestPick(results, topic, { year = searchYear(Date.now()), max = 100 } = {}) {
  const f = topic.find || {};
  const ex = new RegExp([f.termExclude, wordsRx(topic.words?.exclude || [])].filter(Boolean).join('|') || '$^', 'i');
  const known = new Set([...(f.seedTerms || []), ...(f.local || []).map((x) => x[0]), ...(f.rankTerm ? MODS(lc(f.rankTerm), year) : [])].map(lc));
  const out = [];
  for (const [[, cc, lang], list] of results) {
    for (const s of list || []) {
      const k = lc(s);
      if (!k || known.has(k) || ex.test(s)) continue;
      known.add(k);
      out.push([s, cc, lang || 'en']);
    }
  }
  return out.slice(0, max);
}

// Country of a list row's via (newchart/movers/search/top, a name search in a further country), else null.
export const viaCountry = (via) => (['newchart', 'movers', 'search', 'top'].includes(via?.[0]) ? via[1] : (['similar', 'dev'].includes(via?.[0]) && via[2]) || null);

// The stores in which a developer account is asked for its other apps: the US one, and its own country's (dc: app -> the country of
// the developer's Play Console account, data/dev-country.json). A US account, one from China (no Google Play there) or one of an
// unknown country: the country where a list showed an app of it. ids: the account's apps. Measured 29 Dec 2026: of 23,500 accounts
// 243 show no app in the US store, and of 2,000 others 8 have apps of the topics in other stores that their US page does not show.
export function devStores(ids, apps, dc = {}) {
  const most = (list) => {
    const n = {};
    for (const c of list) if (c && c !== 'us' && c !== 'cn') n[c] = (n[c] || 0) + 1;
    return Object.keys(n).sort((x, y) => n[y] - n[x] || (x < y ? -1 : 1))[0];
  };
  const own = most(ids.map((id) => dc[id])) || most(ids.flatMap((id) => [apps[id]?.cc, ...Object.values(apps[id]?.topics || {}).map((m) => viaCountry(m.via))]));
  return own ? ['us', own] : ['us'];
}
// The "via" of an app that a developer's page showed: ["dev", account] or, in another store than the US one, ["dev", account, country].
export const devVia = (name, cc) => ['dev', name, ...(cc && cc !== 'us' ? [cc] : [])];

// Release dates of apps whose own page shows none. Google Play gives "Released on" only for the countries where the app was
// released: every tenth app found (28 Dec 2026: 3,100 of 28,300, most of them brought by another country's search) has none on
// its US page and so was never a "new app", and four in ten of those have one elsewhere. Asks the apps' pages in `countries`
// (config.json countries.dates; also[id]: more countries of one app, as where it was found), one country after the other: 100
// apps in a request. Returns a Map: app -> { rel: its earliest date or null, all: every country answered }. A row of data/apps.json
// that has a date in none of them keeps the day in "rd" (days since 1970) and is asked for again 14 days later (dateDue).
export async function releaseDates(ids, { client, gate, countries = [], also = () => null, until } = {}) {
  const out = new Map(ids.map((id) => [id, { rel: null, open: 0 }]));
  const lines = new Map(countries.map((cc) => [cc, []]));
  for (const id of out.keys()) {
    for (const cc of new Set([...countries, also(id)].filter(Boolean))) {
      if (!lines.has(cc)) lines.set(cc, []);
      lines.get(cc).push([id, cc]);
      out.get(id).open++;
    }
  }
  await gate.each(
    [...lines.values()].flat(),
    async ([id, cc]) => {
      const o = out.get(id);
      try {
        const rel = isoDate((await gate.ask(() => client.app(id, cc))).released);
        if (rel && (!o.rel || rel < o.rel)) o.rel = rel;
      } catch (e) {
        if (!isNotFound(e)) return; // no answer: asked again another day
      }
      o.open--;
    },
    until,
  );
  return new Map([...out].map(([id, o]) => [id, { rel: o.rel, all: !o.open }]));
}
export const dateDue = (a, now) => !a?.rel && dayNo(now) - (a?.rd || 0) >= 14;
// The earlier one of two dates (YYYY-MM-DD, null: not known): an app's own page may show a later date than another country's.
export const firstDate = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);

// Topic list for the candidate checks: [{ id, T: compiled rules, follow, base, settle }].
// base: the topic's first run (every app that joins is baseline); settle: the day after it, or after a change of its
// rules or search terms (an older app that joins is baseline; see joinFields).
export const prepTopics = (topics, cfg, base = new Set(), settle = new Set()) =>
  topics.map((t) => ({ id: t.id, T: compile(t), follow: followOf(t, cfg), base: base.has(t.id), settle: settle.has(t.id), find: t.find || {} }));

// Fields of an app that joins topic tp now ({ fd, via, base } for memberStep's add).
// left = the app's entry from when it last left this topic (data/seen.json "left"): it keeps its first find, so an
// app that leaves and comes back is not "found today" again. Otherwise found now; baseline on the topic's first run,
// and for an older app (released before the topic's newDays) while the topic settles, and always unless a chart brought it:
// such an app did not appear, the topic's searches (they go deep) or rules just reached it.
export function joinFields(tp, { rel, via = [], now = Date.now(), left = null } = {}) {
  if (left) return { fd: left[0] ?? now, via: Array.isArray(left[1]) ? left[1] : [], base: Boolean(left[2]) };
  const old = !isNewRel(rel, tp.follow, now) && (tp.settle || !['newchart', 'movers', 'top'].includes(via?.[0]));
  return { fd: now, via, base: Boolean(tp.base || old) };
}

// Was this app judged "not in topic tp" lately, under the same title? (Charts of some countries show a local title
// even in English; such titles are kept with the entry, so they do not count as a new name.) A "SMALL" verdict
// (older app below the topic's minInstallsOld) is judged again as soon as its install bucket reaches that size.
// Apps on the topic's allow list are judged again (unless "SMALL"). Verdicts made under older rules are deleted by
// syncTopics.
export function seenFresh(seen, row, tp, now, days = 45) {
  const e = seen?.apps?.[row.appId];
  const v = e?.[5]?.[tp.id];
  if (!v || !(now - Date.parse(e[4]) < days * DAY)) return false;
  if (v !== 'SMALL' && tp.T?.allow?.has(row.appId)) return false;
  const titles = [e[0], ...(e[6] || [])].map(normTitle);
  if ((row.lang || 'en') === 'en' && row.title && !titles.includes(normTitle(row.title))) return false;
  if (v === 'SMALL' && row.installs && bucketNum(row.installs) >= (tp.follow?.minInstallsOld || 0)) return false;
  return true;
}

// Topics of one list row. pass = topics whose title check it passes (cheap, title and genre only);
// todo = those still to be judged from its app page (not yet in the topic, not judged lately).
// ctx: { topics (prepTopics), apps, seen, coreRank: { topic: { appId: rank } }, now, seenDays }
// own: the topics whose own list the row is from (their searches, similar apps and developers of their apps): a topic with
// rules.about then reads the app's page also when the title says nothing. Only rows that say their category (the first 50 of
// a search): the far end of a search holds thousands of apps of every kind (29 Dec 2026, the main words' searches read to
// their end: 7 of 2,745 such apps belonged to a topic).
const TITLES = new WeakMap(); // ctx -> app, category, title -> the topics whose title check it passes
export function rowTopics(row, ctx, own = null) {
  const todo = [];
  if (!row?.appId) return { pass: [], todo };
  // genre names of a non-English page are translated: the app page (English) checks the genre later
  const genre = (row.lang || 'en') === 'en' ? row.genre : null;
  const mine = row.genre && own ? own : [];
  // the same app comes in hundreds of a run's lists: its title is checked once
  if (!TITLES.has(ctx)) TITLES.set(ctx, new Map());
  const memo = TITLES.get(ctx);
  const key = `${row.appId}|${genre || ''}|${mine.join()}|${row.title}`;
  let pass = memo.get(key);
  if (!pass) {
    pass = ctx.topics.filter((tp) => prefilter(row.title, genre, tp.T, { appId: row.appId, coreRank: ctx.coreRank?.[tp.id]?.[row.appId], own: mine.includes(tp.id) })).map((tp) => tp.id);
    memo.set(key, pass);
  }
  if (!pass.length) return { pass, todo };
  for (const tp of ctx.topics) {
    if (!pass.includes(tp.id) || ctx.apps?.[row.appId]?.topics?.[tp.id]) continue;
    if (!seenFresh(ctx.seen, row, tp, ctx.now, ctx.seenDays)) todo.push(tp.id);
  }
  return { pass, todo };
}

// Collects candidates: Map appId -> { row, via, todo: Set, names? (noteName) }. The first source that found an app is its via (an
// app that was only handed over by its id has none yet: discover()'s "ask").
export function noteRow(cands, row, via, ctx, own = null) {
  const { pass, todo } = rowTopics(row, ctx, own);
  if (!todo.length) return pass;
  let c = cands.get(row.appId);
  if (c) {
    for (const t of todo) c.todo.add(t);
    if (!c.via.length) Object.assign(c, { row, via });
  } else cands.set(row.appId, (c = { row, via, todo: new Set(todo) }));
  noteName(c, row, via);
  return pass;
}

// Some apps have another name in some countries (a store listing of their own there): "Deep Emotions" in the US can be "Mini
// Drama: Big Emotions" in Mexico. c.names = the names a candidate has in the lists of other countries than the US (English
// pages only): [[title, country], ...].
export function noteName(c, row, via) {
  const cc = viaCountry(via);
  if (!cc || cc === 'us' || !row.title || (row.lang || 'en') !== 'en' || c.names?.some(([t]) => t === row.title)) return;
  (c.names ||= []).push([row.title, cc]);
}
// The countries (at most 2) where the page of the candidate c is worth another look. d = its page in the country cc, which only
// says nothing of a topic the app was found for (classify: none; not when it names something the topic leaves out); there a
// list shows a name that does.
export function namesElsewhere(c, id, d, cc, topics) {
  const open = topics.filter((tp) => c?.todo?.has(tp.id) && classify({ ...d, appId: id }, tp.T).none);
  if (!open.length) return [];
  const names = (c.names || []).filter(([t]) => normTitle(t) !== normTitle(d.title) && open.some((tp) => prefilter(t, d.genre, tp.T, { appId: id })));
  return [...new Set([c.cc, ...names.map((x) => x[1])])].filter((x) => x && x !== cc).slice(0, 2);
}
// ... -> [its page there, that country] when it fits by it, else null. An app that joins so is followed with that country's page
// (its row's cc), so that it stays. Only for apps that are not followed yet. ask(country) reads the page, fits(page) judges it.
export async function pageElsewhere(c, id, d, cc, { topics, ask, fits }) {
  for (const x of namesElsewhere(c, id, d, cc, topics)) {
    let e;
    try {
      e = await ask(x);
    } catch {
      continue;
    }
    if (fits(e)) return [{ ...e, released: firstDate(isoDate(e.released), isoDate(d.released)) }, x];
  }
  return null;
}

// Judges one app page for the given topics. Returns joins { topic: member entry } and verdicts { topic: verdict }
// for data/seen.json (null for a topic it joined; "SMALL" for an older app below the topic's minInstallsOld).
export function judgePage(d, id, todo, ctx, { via = [], now = ctx.now } = {}) {
  const joins = {};
  const verdicts = {};
  const rel = isoDate(d.released);
  for (const tid of todo) {
    const tp = ctx.topics.find((x) => x.id === tid);
    if (!tp) continue;
    const v = classify({ ...d, appId: id }, tp.T, { coreRank: ctx.coreRank?.[tid]?.[id] });
    if (v.keep && followOk({ rel, inst: d.maxInstalls }, tp.follow, now)) {
      joins[tid] = memberStep(undefined, v, { now, add: joinFields(tp, { rel, via, now, left: leftOf(ctx.seen, id, tid) }) });
      verdicts[tid] = null;
    } else verdicts[tid] = v.keep ? 'SMALL' : v.cls;
  }
  return { joins, verdicts };
}

// data/seen.json entry: appId -> [title, released, genre, install bucket, day judged, { topic: verdict }, other titles?].
// Topics the app joined (verdict null) are taken out (also from "left"); an entry with no verdict left is deleted.
// c = the app as the lists showed it (noteRow: row, names): English-page titles different from the app page's are kept as
// "other titles" (at most 4).
export function seenPut(seen, id, d, verdicts, today, c = null) {
  for (const [t, v] of Object.entries(verdicts)) if (v === null) leftDel(seen, id, t);
  const old = seen.apps[id];
  const v = { ...(old?.[5] || {}), ...verdicts };
  for (const k of Object.keys(v)) if (v[k] == null) delete v[k];
  if (!Object.keys(v).length) {
    delete seen.apps[id];
    return;
  }
  const alt = new Set(old?.[6] || []);
  if (old?.[0] && normTitle(old[0]) !== normTitle(d.title)) alt.add(old[0]);
  for (const t of [(c?.row?.lang || 'en') === 'en' ? c?.row?.title : null, ...(c?.names || []).map((x) => x[0])]) if (t && normTitle(t) !== normTitle(d.title)) alt.add(t);
  const e = [d.title ?? null, isoDate(d.released), d.genre || null, d.installs || null, today, v];
  if (alt.size) e.push([...alt].slice(-4));
  seen.apps[id] = e;
}

// Apps that left a topic (data/seen.json "left"): appId -> { topic: [found time, via, base, day it left] }, kept
// LEFT_DAYS, so an app that comes back keeps its first find (joinFields).
export const LEFT_DAYS = 365;
export const leftOf = (seen, id, tid) => seen?.left?.[id]?.[tid] || null;
export function leftPut(seen, id, tid, m, today) {
  ((seen.left ||= {})[id] ||= {})[tid] = [m?.fd ?? null, Array.isArray(m?.via) ? m.via : [], Boolean(m?.base), today];
}
export function leftDel(seen, id, tid) {
  const L = seen?.left?.[id];
  if (!L?.[tid]) return;
  delete L[tid];
  if (!Object.keys(L).length) delete seen.left[id];
}
export function leftPrune(seen, now, days = LEFT_DAYS) {
  for (const [id, L] of Object.entries(seen.left || {})) {
    for (const [t, e] of Object.entries(L)) if (!(now - Date.parse(e?.[3]) <= days * DAY)) delete L[t];
    if (!Object.keys(L).length) delete seen.left[id];
  }
}

// An app's picture: Google's own address of it, 96 px, always the app's icon of today. (A file in site/icons only for an app
// that Google Play no longer shows: collect.mjs, saveIcon.)
export const farIcon = (url) => (/^https:\/\/play-lh\.googleusercontent\.com\/[\w\-/]+$/.test(url || '') ? `${url}=w96-rw` : null);

// data/apps.json row of a newly found app (from its app page); inst0 = first count, shown until a daily snapshot.
// s: 1 = a small app (topics.mjs isMain).
export function newAppRow(d, { cc, now, today, topics }) {
  return {
    t: d.title,
    dev: d.developer,
    devId: d.developerId,
    genre: d.genre,
    rel: isoDate(d.released),
    upd: d.updated || null,
    score: d.score ? +d.score.toFixed(2) : null,
    ratings: d.ratings || 0,
    firstSeen: today,
    lastSeen: today,
    cc,
    ranks: {},
    sr: {},
    removed: false,
    miss: 0,
    stale: false,
    icon: farIcon(d.icon),
    ...(isMain({ rel: isoDate(d.released), inst: d.maxInstalls }, now) ? {} : { s: 1 }),
    inst0: d.maxInstalls || null,
    inst0At: now,
    topics,
  };
}

// Apps seen in a quick pass's lists (discover's passIds) are seen today, as the full run does with its lists
// (collect.mjs: lastSeen; keep() stops looking at an app not seen for dropAfterUnseenDays that barely grows, and
// forgets it after forgetAfterUnseenDays). The rotating searches are spread over the day's runs, so some followed apps
// show up only in a quick pass. Sets lastSeen of the apps in data/apps.json among ids; returns how many changed.
export function markSeen(apps, ids, now) {
  const today = isoDate(now);
  let n = 0;
  for (const id of ids || []) {
    const a = apps?.[id];
    if (!a || a.lastSeen === today) continue;
    a.lastSeen = today;
    n++;
  }
  return n;
}

// Released within the newDays of one of the topics it joined (only such apps get similar/developer lookups).
export const isNewIn = (a, tids, topics, now) =>
  tids.some((tid) => {
    const f = topics.find((x) => x.id === tid)?.follow;
    const rel = Date.parse(a?.rel || '');
    return f && !Number.isNaN(rel) && now - rel <= (f.newDays ?? 30) * DAY;
  });

// When each topic was switched on: data/topics-state.json { topicId: { start: ms, baseAt: ms of its first daily run,
// h, f: topicKeys, changedAt: ms of the latest change of h or f, off: ms when it was found switched off } }
// (written by every daily run; syncTopics also by the quick pass).
// A topic missing there, or switched off since, has not had a daily run yet: that run is its baseline (its finds are
// not "found today"). This also holds for a topic whose apps are already in data/apps.json (gallery, moved to topics
// from the old tracker: its first daily run searches much wider and finds many older galleries); it started at its
// earliest "found" time. A topic settles for SETTLE_MS after its first daily run and after a change of its rules or
// search terms (see joinFields).
// Returns { start: { topicId: ms }, first: [topic ids whose next daily run is the baseline], settle: Set of topic ids }.
export const SETTLE_MS = 30 * 3600e3;
// A topic's first full look lasts until each of its rotating searches had its turn: searchRotateDays days (spread
// over the day's runs with discovery.searchGroups, every group within a day; one group a daily run without).
// SETTLE_MS is that day plus 6 hours for GitHub's late or dropped runs; with searchRotateDays > 1 a topic settles
// that much longer.
export const settleMs = (cfg) => SETTLE_MS + Math.max(0, (cfg?.discovery?.searchRotateDays ?? 1) - 1) * DAY;
// With discovery.searchGroups (looks = scripts/slots.mjs slotLooks: { since: when the group record began, last: each
// group's latest full search }) the first full look is over only when every group was searched in full after it began
// (and after the record began: its groups are new then): until then the topic goes on settling, at most 2 days
// longer than settleFor. GitHub's late or dropped runs and Google's "too many requests" can make that look longer
// than a day; a new record (the first run with searchGroups) gives every topic a full look under the new groups.
export const looking = (looks, from, now, settleFor = SETTLE_MS) => {
  if (!Array.isArray(looks?.last) || !looks.last.length) return false;
  const t = Math.max(from, looks.since || 0);
  return now < t + settleFor + 2 * DAY && looks.last.some((x) => !(x >= t));
};
export function topicStarts(state, apps, topics, now = Date.now(), settleFor = SETTLE_MS, looks = null) {
  const start = {};
  const first = [];
  const settle = new Set();
  for (const t of topics) {
    const s = state?.[t.id];
    if (s?.start && !s.off) {
      start[t.id] = s.start;
      const from = Math.max(s.baseAt ?? s.start, s.changedAt ?? 0);
      if (now < from + settleFor || looking(looks, from, now, settleFor)) settle.add(t.id);
      continue;
    }
    first.push(t.id);
    if (s?.off) continue; // switched on again: starts anew at this run
    let min = Infinity;
    for (const a of Object.values(apps)) {
      const fd = a.topics?.[t.id]?.fd;
      if (fd != null && fd < min) min = fd;
    }
    if (min < Infinity) start[t.id] = min;
  }
  return { start, first, settle };
}

// Notices changed rules or search terms of started topics (topicKeys against data/topics-state.json; changes state
// and seen in place). Changed rules: the topic's verdicts in data/seen.json are deleted, so apps judged under the old
// rules are judged again. Either change: changedAt = now (the topic settles). A state without keys yet only gets them.
// Returns the ids of the topics that changed.
export function syncTopics(state, seen, topics, cfg, now = Date.now()) {
  const changed = [];
  for (const t of topics) {
    const s = state?.[t.id];
    if (!s?.start || s.off) continue; // its next daily run is a baseline anyway (and saves the keys)
    const k = topicKeys(t, cfg);
    const rules = s.h != null && s.h !== k.h;
    if (rules) {
      for (const [id, e] of Object.entries(seen?.apps || {})) {
        if (!e?.[5]?.[t.id]) continue;
        delete e[5][t.id];
        if (!Object.keys(e[5]).length) delete seen.apps[id];
      }
    }
    if (rules || (s.f != null && s.f !== k.f)) {
      s.changedAt = now;
      changed.push(t.id);
    }
    s.h = k.h;
    s.f = k.f;
  }
  return changed;
}

// Saves an app's picture (url: farIcon) to site/icons, once; returns its page path or null.
export async function saveIcon(iconDir, id, url) {
  const file = path.join(iconDir, `${id}.webp`);
  if (!fs.existsSync(file) && url) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (res.ok) {
        fs.mkdirSync(iconDir, { recursive: true });
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      }
    } catch {}
  }
  return fs.existsSync(file) ? `icons/${id}.webp` : null;
}

// ---- The quick pass

// o: { cfg, topics (topic files, switched on and started), apps, seen (both changed in place), coreRank,
//      base: Set of topic ids whose finds are baseline, settle: Set of settling topic ids, charts = true, searches = true,
//      pages = true (false: return the candidates instead of judging them), graphOf: app ids whose similar and
//      developer pages to look at, extra: more searches after the lists (the pass's rotating searches, listJobs),
//      ask: { appId: [country, topic id, ...] } = apps whose pages to read and judge whatever their titles say (data/ask.json),
//      client, gate (both from batch.mjs batchClient, or playClient and makeGate), now, deadline, log }
// Returns { disc (stats for data/last-run.json), cands, passIds (apps seen in a list that passed a title check, or
// followed apps), added: [appIds], obs: [[appId, time, count]], tried: Set of the searches asked (searchKey; answered,
// or failed but not with "too many requests" or after a stop), asked: Set of the ids of "ask" that are dealt with }. An app
// whose title was searched gets the day in "ts".
export async function discover(o) {
  const t0 = Date.now();
  const now = o.now ?? t0;
  const today = isoDate(now);
  const D = o.cfg.discovery || {};
  const deadline = o.deadline ?? t0 + (D.quickMaxMinutes ?? 4) * 60e3;
  const client = o.client || playClient();
  const gate = o.gate || makeGate();
  const log = o.log || (() => {});
  const topics = prepTopics(o.topics, o.cfg, o.base, o.settle);
  const ctx = { topics, apps: o.apps, seen: o.seen, coreRank: o.coreRank || {}, now, seenDays: D.seenKeepDays ?? 45 };
  const L = (k) => (disc.lists[k] ||= { req: 0, ok: 0, fail: 0, rows: 0 });
  const disc = { v: 1, at: t0, mode: o.mode || 'quick', lists: {}, rows: 0, cands: 0, pages: 0, pageFail: 0, added: {}, found: [], stop: null, cut: null };
  const rowIds = new Set();
  const passIds = new Set(); // rows that passed a topic's title check (or are followed apps)
  const cands = new Map();
  const added = [];
  const obs = [];
  const tried = new Set();
  const done = new Set(); // apps whose page was asked for
  for (const [id, [cc, ...tids]] of Object.entries(o.ask || {})) {
    const todo = tids.filter((t) => topics.some((tp) => tp.id === t) && !o.apps[id]?.topics?.[t]);
    if (todo.length) cands.set(id, { row: { appId: id }, via: [], cc, todo: new Set(todo) });
  }
  const home = (id) => viaCountry(cands.get(id).via) || cands.get(id).cc || null; // the country where it was found
  // the lists leave the apps found so far the time for their pages and similar-apps lookups (listEndOf); without pages
  // (the full run judges them itself) they stop at 60% of the time, as before
  const listEnd = o.pages === false ? t0 + (deadline - t0) * LIST_SHARE : () => listEndOf({ t0, deadline, cands: cands.size, gap: gate.gap, per: gate.per });

  // 1. Lists (rotating searches counted apart: disc.lists.rot)
  const jobs = byCountry(listJobs(o.topics, o.cfg, { charts: o.charts !== false, searches: o.searches !== false, extra: o.extra || [] }));
  const listsDone = await gate.each(
    jobs,
    async (j) => {
      const s = L(j.nth != null ? 'title2' : j.of ? 'title' : j.grp != null ? 'rot' : j.kind);
      s.req++;
      let rows;
      try {
        rows = await gate.ask(() => (j.kind === 'search' ? client.search(j.term, j.cc, j.lang) : client.chart(j.coll, j.cat, j.cc)));
      } catch (e) {
        s.fail++;
        if (j.kind === 'search' && !busy(e)) tried.add(searchKey(j));
        return;
      }
      if (j.kind === 'search') tried.add(searchKey(j));
      if (j.of) titleAsked(o.apps, j, now);
      s.ok++;
      s.rows += rows.length;
      rows.forEach((r, i) => {
        rowIds.add(r.appId);
        const pass = noteRow(cands, r, j.of ? titleVia(j) : j.kind === 'search' ? ['search', j.cc, j.term, i + 1] : [j.kind, j.cc, j.cat, i + 1], ctx, j.own);
        if (pass.length || o.apps[r.appId]) passIds.add(r.appId);
      });
    },
    listEnd,
  );
  if (!listsDone) disc.cut ||= gate.stop ? null : 'lists';

  // Similar apps and developer page of the given apps (newly found new apps); their rows become candidates.
  const graphDone = new Set(); // apps, and "account|store"
  async function graph(ids) {
    const gj = [];
    const pages = new Map(); // "account|store" -> its job: several of the apps can be one developer's
    for (const id of ids) {
      if (graphDone.has(id) || !o.apps[id]) continue;
      graphDone.add(id);
      gj.push({ kind: 'similar', ids: [id] });
      const { devId } = o.apps[id];
      for (const cc of devId ? devStores([id], o.apps, o.dc) : []) {
        const key = `${devId}|${cc}`;
        if (pages.has(key)) pages.get(key).ids.push(id);
        if (graphDone.has(key)) continue;
        graphDone.add(key);
        pages.set(key, { kind: 'dev', ids: [id], devId, cc });
        gj.push(pages.get(key));
      }
    }
    const ok = await gate.each(
      gj,
      async (j) => {
        const s = L(j.kind);
        s.req++;
        let rows;
        try {
          rows = await gate.ask(() => (j.kind === 'similar' ? client.similar(j.ids[0]) : client.developer(j.devId, j.cc)));
        } catch {
          s.fail++;
          return;
        }
        s.ok++;
        s.rows += rows.length;
        const own = [...new Set(j.ids.flatMap((id) => Object.keys(o.apps[id]?.topics || {})))];
        for (const r of rows) {
          rowIds.add(r.appId);
          const pass = noteRow(cands, r, j.kind === 'similar' ? ['similar', j.ids[0]] : devVia(client.devName ? client.devName(j.devId) : String(j.devId), j.cc), ctx, own);
          if (pass.length || o.apps[r.appId]) passIds.add(r.appId);
        }
      },
      deadline,
    );
    if (!ok) disc.cut ||= gate.stop ? null : 'similar apps';
  }
  if (o.graphOf?.length) await graph(o.graphOf);

  if (o.pages === false) return finish();

  // 2. App pages of the candidates, judged per topic; 3. similar/developer pages of newly added new apps.
  const dateCcs = o.cfg.countries?.dates || [];
  let logged = 0;
  for (let round = 0; round < 2; round++) {
    const ids = [...cands.keys()].filter((id) => !done.has(id));
    const fresh = [];
    const undated = []; // [app, its page, country]: fits a topic, but the page shows no release date
    const judge = (id, d) => judgePage(d, id, [...cands.get(id).todo], ctx, { via: cands.get(id).via, now: Date.now() });
    const take = (id, d, cc, { joins, verdicts }) => {
      const c = cands.get(id);
      seenPut(o.seen, id, d, verdicts, today, c);
      const tids = Object.keys(joins);
      if (!tids.length) return;
      if (o.apps[id]) {
        Object.assign((o.apps[id].topics ||= {}), joins);
        o.apps[id].rel ||= isoDate(d.released);
      } else {
        o.apps[id] = newAppRow(d, { cc, now: Date.now(), today, topics: joins });
        if (Number.isFinite(d.maxInstalls) && d.maxInstalls > 0) obs.push([id, Date.now(), d.maxInstalls]);
      }
      added.push(id);
      for (const t of tids) {
        disc.added[t] = (disc.added[t] || 0) + 1;
        if (disc.found.length < 40) disc.found.push([id, t]);
        if (++logged <= 300) log(`found ${t}: ${id} "${d.title}" via ${c.via.join(' ')}`);
      }
      if (D.graphPerNewApp !== false && isNewIn(o.apps[id], tids, topics, now)) fresh.push(id);
    };
    const pagesDone = await gate.each(
      ids,
      async (id) => {
        done.add(id);
        const c = cands.get(id);
        // the US page first: its English listing is what the topic rules read best (a Turkish listing of a vault
        // app hides the vault words); then the country where the app was found
        const tries = [...new Set([o.apps[id]?.cc, 'us', home(id), 'in'].filter(Boolean))].slice(0, 3);
        let d = null;
        let cc = null;
        for (const x of tries) {
          try {
            d = await gate.ask(() => client.app(id, x));
            cc = x;
            break;
          } catch (e) {
            if (!isNotFound(e)) break;
          }
        }
        if (!d) {
          disc.pageFail++;
          return;
        }
        disc.pages++;
        if (!isoDate(d.released)) d.released = o.apps[id]?.rel || null;
        let v = judge(id, d);
        const fit = (x) => Object.keys(x.joins).length > 0 || Object.values(x.verdicts).includes('SMALL');
        const other = o.apps[id] || fit(v) ? null : await pageElsewhere(c, id, d, cc, { topics, ask: (x) => gate.ask(() => client.app(id, x)), fits: (p) => fit(judge(id, p)) });
        if (other) {
          [d, cc] = other;
          v = judge(id, d);
          disc.elsewhere = (disc.elsewhere || 0) + 1;
        }
        if (fit(v) && !d.released && dateCcs.length && dateDue(o.apps[id], now)) undated.push([id, d, cc]);
        else take(id, d, cc, v);
      },
      deadline,
    );
    if (!pagesDone) disc.cut ||= gate.stop ? null : 'app pages';
    if (undated.length) {
      const dates = await releaseDates(undated.map((x) => x[0]), { client, gate, countries: dateCcs, also: home, until: deadline });
      const n = (disc.dates ||= { asked: 0, found: 0 });
      for (const [id, page, cc] of undated) {
        const { rel, all } = dates.get(id);
        n.asked++;
        if (rel) n.found++;
        const d = { ...page, released: rel };
        try {
          take(id, d, cc, judge(id, d));
        } catch {} // (one odd page never stops a run: gate.each does the same)
        if (!rel && all && o.apps[id]) o.apps[id].rd = dayNo(now);
      }
    }
    if (!fresh.length || !pagesDone || round === 1) break;
    await graph(fresh);
  }
  if (logged > 300) log(`... ${logged - 300} more found`);
  return finish();

  function finish() {
    disc.ms = Date.now() - t0;
    disc.rows = rowIds.size;
    disc.cands = cands.size;
    disc.stop = gate.stop;
    disc.req = gate.req;
    const nc = disc.lists.newchart;
    // Health line for the page: the new-apps chart is the main source of brand-new apps.
    if (nc && nc.req && !nc.rows) disc.warn = 'new-app chart not answering; searches only';
    else if (gate.stop) disc.warn = `Google Play asked to slow down (${gate.stop}); discovery stopped early`;
    const asked = new Set(Object.keys(o.ask || {}).filter((id) => done.has(id) || !cands.has(id)));
    return { disc, cands, passIds, added, obs, tried, asked };
  }
}
