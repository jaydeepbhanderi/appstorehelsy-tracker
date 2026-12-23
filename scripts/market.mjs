// Market (the page's "Market" section): what Google Play installs most, for apps and for games, worldwide and in 22
// countries. Three lists each: Trending (most daily installs), Top Free and Top New Release (Google Play's own charts).
// A job of its own (.github/workflows/market.yml), once every 24 hours; the topics' runs, data and files are not touched,
// and nothing is committed: its memory (m/state.json.gz) and page files (m/) are on Bunny Storage.
//
// One check a day, in two parts (each saved and published on its own):
//   All categories, about 150 requests, 3-4 minutes (checkMarket):
//     1. Charts: one request per country gives its 6 charts (Top free, Top new free and Movers & shakers; apps and games;
//        200 places each, Google's maximum).
//     2. Details: one request gives 100 apps (exact install count, title, developer, icon, dates, rating). Asked for
//        every app of today's charts, and for the apps of the last followDays days' charts, so their daily numbers go on.
//   Each category, about 550 requests, 10-15 minutes (checkCategories): Google's Top free and Top new free charts of its
//     52 categories (CATS; 100 places each) in the 22 countries, then the details of their apps that part one did not ask
//     for. An app stays followed catFollowDays days after it left the category charts. Cut short (Google asks to slow
//     down, time is up), it keeps what it has, and the day's next run goes on with the rest.
//   3. later the same day (until 12:00 UTC): the late apps once more. Google adds each app's installs of a day about once a
//     day, mostly between 12:00 and 17:00 UTC, but for about 1 app in 6 only after the day's check (Instagram on 23 Dec
//     2026: 44,221 at the check, 2,064,795 more two hours later). Such a day holds a small rest only (play.mjs partOf); when
//     the installs have come, the day gets them.
// An app that Google Play does not show in GONE checks in a row, the last time in none of the countries, was removed (Google
// Play itself has no list of them): it leaves the lists and stays known for good with its last numbers, for its own page and
// its developer's. It is looked for again once a week, after three months once a month.
// The check runs at 00:37 UTC (06:07 in India), so the installs between two checks are about one day's installs. A check's
// day is the UTC date 12 hours before it.
//
// Daily number of an app (page: "/day"): the average of its last 3 days (fewer at the start), as whole days (play.mjs
// evenDays: a day whose installs came late and the double day after it are evened out). Before its second check, or while
// its only day holds a small part: none, or for a new app (released in the last 60 days) installs ÷ days since release
// ("~", estimate).
// In a country: worldwide daily number × the country's share, estimated from the app's chart places in the 22 countries
// (Top free, else Top new free, else Movers; countryShares, with the topics' country sizes and curve). Google gives no
// numbers per country.
//
// State (gzipped JSON, days up to keepDays): { v, days: [[day, ms of the check, apps asked, apps counted], …], cdays: the
//   same of the categories, late: the same of the looks at the late apps (asked, whole now), lists: { cc: { d: day, af, an,
//   am, gf, gn, gm: [appId, …] } }, cats: { cc: { d: day, L: { <category>: [Top free, Top new free] } } }, apps: { appId:
//   { t, dev, acc: its developer's account, g, c: its category, gm: 1 for a game, ic, rel, upd, s, r, f, cc, in / ci: last
//   day in a chart / in a category's chart, d: day of the first count, i: [installs added on day d+1, d+2, …], l: day of the
//   latest count, n: that count, hi / lo / p: see addCount, q: [[index in i, days], …] steps shared over several days, x: only
//   when Google Play does not show it: [ms of the first check without it, checks in a row without it, day of the latest] } },
//   gone: the same of the removed apps, top: { d, by, L: { key: [appId, …] } } the page's lists of the latest day, prev: the
//   same of the day before (for ▲ ▼) }.
// Day = days since 1970 (UTC). A copy per weekday is kept (m/bak/), used when the state is damaged.
// Titles and developer names are untrusted text: saved as they are, the page escapes them.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { bunnyStore } from './bunny.mjs';
import { busy, makeGate, statusOf } from './discover.mjs';
import { DAY, accountOf, addCount, dateOf, dayOf, detailsCall, detailsOf, historyOf, isLate, lateCount, numbersOf, partOf, playPost, trimDays, updating } from './play.mjs';

export { DAY, addCount, answersOf, dateOf, dayOf, detailsOf, numbersOf, trimDays } from './play.mjs';
export const LISTS = [
  ['af', 'topselling_free', 'APPLICATION'],
  ['an', 'topselling_new_free', 'APPLICATION'],
  ['am', 'movers_shakers', 'APPLICATION'],
  ['gf', 'topselling_free', 'GAME'],
  ['gn', 'topselling_new_free', 'GAME'],
  ['gm', 'movers_shakers', 'GAME'],
];
// Google Play's categories: [its id, name]. The last ones are collections of Google's: their apps have a category of their
// own too (Kids is one chart with apps and games together).
export const CATS = {
  a: [
    ['ART_AND_DESIGN', 'Art & Design'],
    ['AUTO_AND_VEHICLES', 'Auto & Vehicles'],
    ['BEAUTY', 'Beauty'],
    ['BOOKS_AND_REFERENCE', 'Books & Reference'],
    ['BUSINESS', 'Business'],
    ['COMICS', 'Comics'],
    ['COMMUNICATION', 'Communication'],
    ['DATING', 'Dating'],
    ['EDUCATION', 'Education'],
    ['ENTERTAINMENT', 'Entertainment'],
    ['EVENTS', 'Events'],
    ['FINANCE', 'Finance'],
    ['FOOD_AND_DRINK', 'Food & Drink'],
    ['HEALTH_AND_FITNESS', 'Health & Fitness'],
    ['HOUSE_AND_HOME', 'House & Home'],
    ['LIBRARIES_AND_DEMO', 'Libraries & Demo'],
    ['LIFESTYLE', 'Lifestyle'],
    ['MAPS_AND_NAVIGATION', 'Maps & Navigation'],
    ['MEDICAL', 'Medical'],
    ['MUSIC_AND_AUDIO', 'Music & Audio'],
    ['NEWS_AND_MAGAZINES', 'News & Magazines'],
    ['PARENTING', 'Parenting'],
    ['PERSONALIZATION', 'Personalization'],
    ['PHOTOGRAPHY', 'Photography'],
    ['PRODUCTIVITY', 'Productivity'],
    ['SHOPPING', 'Shopping'],
    ['SOCIAL', 'Social'],
    ['SPORTS', 'Sports'],
    ['TOOLS', 'Tools'],
    ['TRAVEL_AND_LOCAL', 'Travel & Local'],
    ['VIDEO_PLAYERS', 'Video Players & Editors'],
    ['WEATHER', 'Weather'],
    ['FAMILY', 'Kids'],
    ['ANDROID_WEAR', 'Watch apps'],
    ['WATCH_FACE', 'Watch faces'],
  ],
  g: [
    ['GAME_ACTION', 'Action'],
    ['GAME_ADVENTURE', 'Adventure'],
    ['GAME_ARCADE', 'Arcade'],
    ['GAME_BOARD', 'Board'],
    ['GAME_CARD', 'Card'],
    ['GAME_CASINO', 'Casino'],
    ['GAME_CASUAL', 'Casual'],
    ['GAME_EDUCATIONAL', 'Educational'],
    ['GAME_MUSIC', 'Music'],
    ['GAME_PUZZLE', 'Puzzle'],
    ['GAME_RACING', 'Racing'],
    ['GAME_ROLE_PLAYING', 'Role Playing'],
    ['GAME_SIMULATION', 'Simulation'],
    ['GAME_SPORTS', 'Sports'],
    ['GAME_STRATEGY', 'Strategy'],
    ['GAME_TRIVIA', 'Trivia'],
    ['GAME_WORD', 'Word'],
    ['FAMILY', 'Kids'],
  ],
};
const CAT_IDS = [...new Set([...CATS.a, ...CATS.g].map(([id]) => id))];
export const marketCfg = (cfg) => ({
  countries: cfg.market?.countries || cfg.countries.charts,
  show: cfg.market?.show ?? 200, // places of each list on the page
  perRequest: cfg.market?.perRequest ?? 100,
  gapMs: cfg.market?.gapMs ?? 800,
  followDays: cfg.market?.followDays ?? 14,
  keepDays: cfg.market?.keepDays ?? 365,
  maxApps: cfg.market?.maxApps ?? 25000,
  maxMinutes: cfg.market?.maxMinutes ?? 15,
  // the categories' part
  catPlaces: cfg.market?.catPlaces ?? 100, // places of each category chart
  catsPerRequest: cfg.market?.catsPerRequest ?? 13, // 26 charts, about 14 MB of answer
  catFollowDays: cfg.market?.catFollowDays ?? 7,
  catMaxApps: cfg.market?.catMaxApps ?? 90000,
  catMinutes: cfg.market?.catMinutes ?? 45,
  // the late apps
  lateHours: cfg.market?.lateHours ?? 2.5, // hours after the latest check or look
  lateMaxApps: cfg.market?.lateMaxApps ?? 20000,
  lateMinutes: cfg.market?.lateMinutes ?? 15,
  shards: 512, // files of the apps' details (index.json tells the page how many: sh)
  goneShards: 256, // files of the removed apps by developer's account (rs)
  goneMax: cfg.market?.goneMax ?? 100000, // removed apps kept, the latest
});
const GONE = 3;

// ---- Google Play

// The chart call of google-play-scraper (lib/list.js), so its tokens stay the library's own.
function chartCall() {
  const dir = path.dirname(fileURLToPath(import.meta.resolve('google-play-scraper')));
  const body = fs.readFileSync(path.join(dir, 'lib/list.js'), 'utf8').match(/const body = `([^`]+)`/)?.[1];
  if (!body) throw new Error('chart call not found in google-play-scraper');
  return JSON.parse(decodeURIComponent(body.replace(/^f\.req=/, '').split('&')[0]))[0][0][1];
}
export const chartIds = (d) => (d?.[0]?.[1]?.[0]?.[28]?.[0] || []).map((x) => x?.[0]?.[0]?.[0]).filter((x) => typeof x === 'string' && x);

export function marketNet({ timeoutMs = 60000, fetch: http = globalThis.fetch } = {}) {
  let call = null;
  const post = playPost({ timeoutMs, fetch: http });
  return {
    // { af: [appId, …], … } of one country; a chart Google did not answer is left out
    async charts(cc) {
      call ??= chartCall();
      const got = await post('vyAe2', '/store/apps', cc, LISTS.map(([, coll, cat]) => call.replace('${num}', '200').replace('${collection}', coll).replace('${category}', cat)));
      return Object.fromEntries(LISTS.map(([k], i) => [k, chartIds(got.get(i + 1))]).filter(([, ids]) => ids.length));
    },
    // { <category>: [Top free, Top new free] } of one country: appIds ([] = an empty chart, null = Google did not answer it)
    async catCharts(cc, cats, places) {
      call ??= chartCall();
      const calls = cats.flatMap((cat) => ['topselling_free', 'topselling_new_free'].map((coll) => call.replace('${num}', String(places)).replace('${collection}', coll).replace('${category}', cat)));
      const got = await post('vyAe2', '/store/apps', cc, calls);
      const ids = (i) => (got.get(i + 1) ? chartIds(got.get(i + 1)) : null);
      return Object.fromEntries(cats.map((cat, i) => [cat, [ids(2 * i), ids(2 * i + 1)]]));
    },
    // Map appId -> details, or null when Google Play does not show the app in this country
    async details(ids, cc) {
      const got = await post('Ws7gDc', '/store/apps/details', cc, ids.map((id) => detailsCall(id)));
      if (!got.size) throw new Error('empty answer');
      return new Map(
        ids.map((id, i) => {
          const x = detailsOf(got.get(i + 1));
          const acc = x && accountOf(got.get(i + 1));
          return [id, acc ? { ...x, acc } : x];
        }),
      );
    },
  };
}

// ---- The daily check

export const newState = () => ({ v: 1, days: [], cdays: [], lists: {}, cats: {}, apps: {}, gone: {}, top: null, prev: null });

// Is the day's check done (counted at least 90% of the apps it asked for; not while Google was updating the counts, as a
// check by hand can: the next run then counts the day again)? part: 'days' = all categories, 'cdays' = each category.
export const doneDay = (state, day, part = 'days') => (state[part] || []).some(([d, t, asked, got]) => d === day && got >= 0.9 * asked && !updating(t));

// Is a check due now? The first one always. Else once per day, from 00:00 to 12:00 UTC: before that (a run after a code push
// or after the topics' runs) many apps do not have the installs of the day yet.
export const due = (state, now, part = 'days') => !state[part]?.length || (!doneDay(state, dayOf(now), part) && now % DAY < DAY / 2);

// The requests of a part: one at a time, gapMs apart; one that fails (a cut connection, a server error) is tried once
// more. over() = Google asked to slow down, or the part's time is up; why() says which.
function asker(gate, { gapMs }, minutes) {
  const end = Date.now() + minutes * 60e3;
  const over = () => !!gate.stop || Date.now() > end;
  const why = () => (gate.stop ? ` (${gate.stop})` : Date.now() > end ? ` (stopped after ${minutes} minutes)` : '');
  let next = 0;
  const once = async (fn) => {
    const wait = next - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await gate.ask(fn);
    } finally {
      next = Date.now() + gapMs;
    }
  };
  const ask = async (fn) => {
    try {
      return await once(fn);
    } catch (e) {
      if (over()) throw e;
      return once(fn);
    }
  };
  return { ask, over, why };
}
// Details of apps -> { found: Map appId -> details (cc: the country that showed it), none: [the apps Google Play did not show
// in any of the countries asked] }. Each app is asked in the country that showed it last time (first the US), then in up to 2
// of the countries whose charts it is in (inCharts(id)).
async function askDetails(ids, inCharts, { net, ask, over, state, cfg, log }) {
  const found = new Map();
  const unsure = new Set(); // a request about them failed or was not made
  let todo = ids.map((id) => [id, [...new Set([(state.apps[id] || state.gone?.[id])?.cc || 'us', 'us', ...(inCharts(id) || [])])].slice(0, 3)]);
  for (let round = 0; round < 3 && todo.length && !over(); round++) {
    const by = {};
    for (const [id, ccs] of todo) if (ccs[round]) (by[ccs[round]] ||= []).push(id);
    const jobs = Object.entries(by).flatMap(([cc, l]) => Array.from({ length: Math.ceil(l.length / cfg.perRequest) }, (_, i) => [cc, l.slice(i * cfg.perRequest, (i + 1) * cfg.perRequest)]));
    for (const [cc, l] of jobs) {
      if (over()) break;
      try {
        for (const [id, x] of await ask(() => net.details(l, cc))) if (x) found.set(id, { ...x, cc });
      } catch (e) {
        for (const id of l) unsure.add(id);
        log(`::warning::Details of ${l.length} apps (${cc}): ${e.message}`);
      }
    }
    todo = todo.filter(([id]) => !found.has(id));
  }
  return { found, none: over() ? [] : todo.map(([id]) => id).filter((id) => !unsure.has(id)) };
}
// Details and counts into the state. kept: the day is counted already, its counts stay.
function putDetails(state, found, day, cfg, kept = false) {
  for (const [id, { n, ...x }] of found) {
    // (a removed app that is back goes on with its old days)
    const a = (state.apps[id] ||= state.gone?.[id] || {});
    delete state.gone?.[id];
    delete a.x;
    Object.assign(a, x);
    if (n != null && !(kept && a.l === day)) {
      addCount(a, day, n);
      trimDays(a, cfg.keepDays);
    }
  }
}
// Apps Google Play did not show in a check (those of today's charts are there, whatever the answer).
function putMissing(state, none, day, now) {
  for (const id of none) {
    const a = state.apps[id];
    if (a?.l != null && a.x?.[2] !== day) a.x = [a.x?.[0] ?? now, (a.x?.[1] ?? 0) + 1, day];
  }
}
// Those missing in GONE checks: looked for in every country, then they are removed apps. Those removed before: looked for
// again now and then. Cut short: the next day does it.
async function removed({ net, ask, over, state, cfg, log }, day) {
  state.gone ||= {};
  const parts = (ids) => Array.from({ length: Math.ceil(ids.length / cfg.perRequest) }, (_, i) => ids.slice(i * cfg.perRequest, (i + 1) * cfg.perRequest));
  let left = Object.keys(state.apps).filter((id) => state.apps[id].x?.[1] >= GONE);
  const found = new Map();
  for (const cc of cfg.countries)
    for (const l of parts(left.filter((id) => !found.has(id)))) {
      if (over()) return 0;
      try {
        for (const [id, x] of await ask(() => net.details(l, cc))) if (x) found.set(id, { ...x, cc });
      } catch (e) {
        log(`::warning::Missing apps (${cc}): ${e.message}`);
        return 0;
      }
    }
  putDetails(state, found, day, cfg);
  left = left.filter((id) => !found.has(id));
  for (const id of left) {
    const a = state.apps[id];
    delete a.in;
    delete a.ci;
    trimDays(a, 90);
    state.gone[id] = a;
    delete state.apps[id];
  }
  const old = Object.keys(state.gone).filter((id) => day - state.gone[id].x[2] >= (day - dayOf(state.gone[id].x[0]) < 90 ? 7 : 30));
  const again = await askDetails(old, () => [], { net, ask, over, state, cfg, log });
  // (back, but in no chart: not followed)
  for (const id of again.found.keys()) delete state.gone[id];
  for (const id of again.none) state.gone[id].x[2] = day;
  const all = Object.entries(state.gone);
  if (all.length > cfg.goneMax) state.gone = Object.fromEntries(all.sort((a, b) => b[1].x[0] - a[1].x[0]).slice(0, cfg.goneMax));
  return left.length;
}
// Days since the app was last in a chart of all categories (in), or of its category (ci).
const since = (a, k, day) => day - (a?.[k] ?? -Infinity);
// Apps that left every chart followDays (a category's chart: catFollowDays) ago, or that Google Play never showed, are
// forgotten (not while they are missing: x).
function forget(state, day, cfg) {
  for (const [id, a] of Object.entries(state.apps)) if (a.l == null || (!a.x && since(a, 'in', day) > cfg.followDays && since(a, 'ci', day) > cfg.catFollowDays)) delete state.apps[id];
}
const addDay = (list, row, keep) => [...(list || []).filter(([d]) => d !== row[0]), row].sort((a, b) => a[0] - b[0]).slice(-keep);

// Part one: all categories. { net, gate, state, cfg: marketCfg(), now, log } -> { day, asked, got, failed: [countries] };
// changes state. Throws (state unchanged) when Google answers for fewer than half of the countries, or counts fewer than
// half of the apps.
export async function checkMarket({ net, gate, state, cfg, now = Date.now(), log = console.log }) {
  const day = dayOf(now);
  const { ask, over, why } = asker(gate, cfg, cfg.maxMinutes);
  // 1. charts
  const lists = {};
  const failed = [];
  for (const cc of cfg.countries) {
    try {
      const l = await ask(() => net.charts(cc));
      if (LISTS.every(([k]) => l[k]?.length)) lists[cc] = l;
      else {
        // a chart without an answer keeps its places of the check before
        const old = state.lists[cc] || {};
        lists[cc] = Object.fromEntries(LISTS.map(([k]) => [k, l[k]?.length ? l[k] : old[k] || []]));
        if (!l.af && !l.gf) throw new Error('no Top free charts');
      }
    } catch (e) {
      delete lists[cc];
      failed.push(cc);
      log(`::warning::Charts of ${cc}: ${e.message}`);
      if (over()) break;
    }
  }
  const ok = Object.keys(lists);
  if (ok.length < cfg.countries.length / 2) throw Object.assign(new Error(`charts of only ${ok.length} of ${cfg.countries.length} countries${why()}`), { status: gate.stop ? 429 : undefined });

  // 2. the apps to count: today's charts, then the apps of the last days' charts
  const where = new Map(); // appId -> countries whose charts show it today
  for (const cc of cfg.countries) for (const ids of Object.values(lists[cc] || {})) for (const id of ids) (where.get(id) || where.set(id, new Set()).get(id)).add(cc);
  const follow = Object.keys(state.apps)
    .filter((id) => !where.has(id) && since(state.apps[id], 'in', day) <= cfg.followDays)
    .sort((a, b) => state.apps[b].in - state.apps[a].in || state.apps[b].n - state.apps[a].n)
    .slice(0, Math.max(0, cfg.maxApps - where.size));
  const all = [...where.keys(), ...follow];
  const { found, none } = await askDetails(all, (id) => where.get(id), { net, ask, over, state, cfg, log });
  const counted = [...found.values()].filter((x) => x.n != null).length;
  if (counted < all.length / 2) throw Object.assign(new Error(`install counts of only ${counted} of ${all.length} apps${why()}`), { status: gate.stop ? 429 : undefined });

  // 3. save. A day checked again after it was done (by hand) keeps its counts: a later count has part of the next day's
  // installs already.
  const kept = doneDay(state, day);
  for (const cc of ok) state.lists[cc] = { d: day, ...lists[cc] };
  putDetails(state, found, day, cfg, kept);
  putMissing(state, none.filter((id) => !where.has(id)), day, now);
  for (const id of where.keys()) if (state.apps[id]) state.apps[id].in = day;
  forget(state, day, cfg);
  state.days = addDay(state.days, [day, now, all.length, counted], cfg.keepDays);
  return { day, asked: all.length, got: counted, failed };
}

// Part two: each category. The same arguments -> { day, asked, got, failed: [countries], why }; changes state. What was
// counted is kept when the part is cut short (why): the next check of the same day asks only for the rest. Throws (state
// unchanged) when Google answers for fewer than half of the countries.
export async function checkCategories({ net, gate, state, cfg, now = Date.now(), log = console.log }) {
  const day = dayOf(now);
  const { ask, over, why } = asker(gate, cfg, cfg.catMinutes);
  // 1. charts: a country's old ones stay when one of its requests fails
  const lists = {};
  const failed = [];
  for (const cc of cfg.countries) {
    try {
      const L = {};
      for (let i = 0; i < CAT_IDS.length; i += cfg.catsPerRequest) {
        const got = await ask(() => net.catCharts(cc, CAT_IDS.slice(i, i + cfg.catsPerRequest), cfg.catPlaces));
        if (!Object.values(got).some(([f]) => f?.length)) throw new Error('no Top free charts');
        // a chart without an answer keeps its places of the check before
        for (const [cat, l] of Object.entries(got)) L[cat] = l.map((ids, j) => ids ?? state.cats?.[cc]?.L[cat]?.[j] ?? []);
      }
      lists[cc] = { d: day, L };
    } catch (e) {
      failed.push(cc);
      log(`::warning::Category charts of ${cc}: ${e.message}`);
      if (over()) break;
    }
  }
  const ok = Object.keys(lists);
  if (ok.length < cfg.countries.length / 2) throw Object.assign(new Error(`category charts of only ${ok.length} of ${cfg.countries.length} countries${why()}`), { status: gate.stop ? 429 : undefined });

  // 2. the apps of today's charts, the best places first, then the apps of the last days' charts
  const where = new Map(); // appId -> { p: best place, in: countries whose charts show it today }
  for (const cc of ok)
    for (const l of Object.values(lists[cc].L))
      for (const ids of l)
        ids.forEach((id, i) => {
          const x = where.get(id) || where.set(id, { p: i, in: new Set() }).get(id);
          x.p = Math.min(x.p, i);
          x.in.add(cc);
        });
  // (and those missing that part one does not ask for)
  const follow = Object.keys(state.apps).filter((id) => !where.has(id) && (since(state.apps[id], 'ci', day) <= cfg.catFollowDays || state.apps[id].x));
  const all = [...[...where.keys()].sort((a, b) => where.get(a).p - where.get(b).p), ...follow].slice(0, cfg.catMaxApps);
  // not asked again: apps that part one counted, or an earlier run of this part, in this day's check
  const did = (part) => (state[part] || []).some(([d, t]) => d === day && !updating(t));
  const [one, two] = [did('days'), did('cdays')];
  const has = (a) => (a?.l === day && (two || (one && since(a, 'in', day) <= cfg.followDays))) || a?.x?.[2] === day;
  const { found, none } = await askDetails(all.filter((id) => !has(state.apps[id])), (id) => where.get(id)?.in, { net, ask, over, state, cfg, log });

  // 3. save
  state.cats = { ...state.cats, ...lists };
  putDetails(state, found, day, cfg);
  putMissing(state, none.filter((id) => !where.has(id)), day, now);
  for (const id of where.keys()) if (state.apps[id]) state.apps[id].ci = day;
  const gone = await removed({ net, ask, over, state, cfg, log }, day);
  forget(state, day, cfg);
  const got = all.filter((id) => state.apps[id]?.l === day).length;
  state.cdays = addDay(state.cdays, [day, now, all.length, got], cfg.keepDays);
  return { day, asked: all.length, got, failed, gone, why: why() };
}

// Part three: the late apps, those that should have the most installs first.
export const lateApps = (state, day) =>
  Object.entries(state.apps)
    .filter(([, a]) => a.l === day && isLate(a))
    .map(([id, a]) => [id, partOf(a).usual])
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
// Is it time to ask for them? The day's check is done, Google is not updating the counts, and the latest look (or check) is
// lateHours old.
export function lateDue(state, now, cfg) {
  const day = dayOf(now);
  if (now % DAY >= DAY / 2 || !doneDay(state, day) || !doneDay(state, day, 'cdays')) return false;
  return now - Math.max(...[state.days, state.cdays, state.late].map((x) => x?.at(-1)?.[1] ?? 0)) >= cfg.lateHours * 36e5;
}
// The same arguments -> { day, asked, got: apps whose installs of the day have come (lateCount), failed, why }; changes state.
export async function checkLate({ net, gate, state, cfg, now = Date.now(), log = console.log }) {
  const day = dayOf(now);
  const { ask, over, why } = asker(gate, cfg, cfg.lateMinutes);
  const late = lateApps(state, day).slice(0, cfg.lateMaxApps);
  const { found } = await askDetails(late, () => [], { net, ask, over, state, cfg, log });
  let got = 0;
  for (const [id, { n }] of found) {
    const a = n == null ? null : lateCount(state.apps[id], day, n);
    if (!a) continue;
    state.apps[id] = a;
    got++;
  }
  state.late = addDay(state.late, [day, now, late.length, got], cfg.keepDays);
  return { day, asked: late.length, got, failed: [], why: why() };
}

// ---- The page's files

const ranksOf = (lists, key) => {
  const out = new Map();
  for (const [cc, l] of Object.entries(lists)) (l[key] || []).forEach((id, i) => (out.get(id) || out.set(id, {}).get(id))[cc] ??= i + 1);
  return out;
};
const ranksStr = (o, max = Infinity) =>
  Object.entries(o || {})
    .sort((a, b) => a[1] - b[1])
    .slice(0, max)
    .map(([c, p]) => c + p)
    .join(' ');
// Shard of an app's details file, and of a developer's removed apps (the page computes the same: mShard).
export function shardOf(id, n = 256) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % n).toString(16).padStart(2, '0');
}

// The countries' shares of an app are made from its place among all apps of each country (Top free). Google shows only the
// first 200; below them the place comes from the app's place in its category's chart: both charts have the same order (97%
// of pairs), and place among all apps = place in the category x a factor of that country and category, the median of the
// apps in both (22 Dec 2026: the deepest quarter of them is predicted within a factor of 1.4). Few apps in both: drawn
// to the category's factor in the other countries.
const TOP = 200;
const median = (l) => {
  const s = [...l].sort((x, y) => x - y);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};
export function placeFactors(tops, cats) {
  // tops: { cc: Map appId -> place among all apps }, cats: { cc: { <category>: [appIds in chart order] } }
  const own = {}; // category -> { cc: [log factor, apps in both] }
  for (const [cc, l] of Object.entries(cats))
    for (const [cat, ids] of Object.entries(l)) {
      const logs = ids.map((id, i) => (tops[cc]?.has(id) ? Math.log(tops[cc].get(id) / (i + 1)) : null)).filter((x) => x != null);
      (own[cat] ||= {})[cc] = [median(logs), logs.length];
    }
  const usual = Object.fromEntries(Object.entries(own).map(([cat, o]) => [cat, median(Object.values(o).filter(([, n]) => n >= 3).map(([x]) => x)) ?? Math.log(1.5 * TOP)]));
  return (cc, cat) => {
    const [x, n] = own[cat]?.[cc] || [null, 0];
    const u = usual[cat] ?? Math.log(1.5 * TOP);
    return n ? Math.exp((x * n + 2 * u) / (n + 2)) : Math.max(TOP + 1, Math.exp(u)); // none: even its #1 is below the 200
  };
}

// In a country where an app is in no chart it is worth a part of the last place of its category's chart there, by the number
// of countries where it has a place. Measured on 22 Dec 2026 (52,718 apps): the charts cut in half; the lower half shows what
// the apps outside the upper half are worth. An app charted in one country only is worth little in the others.
const OUT_AT = [1, 2, 3, 4.5, 7, 10.5, 15, 20];
const OUT = { a: [0.035, 0.18, 0.25, 0.33, 0.43, 0.53, 0.61, 0.65], g: [0.08, 0.23, 0.28, 0.38, 0.46, 0.56, 0.62, 0.63] };
const outside = (k, n) => {
  const i = OUT_AT.findIndex((x) => n <= x);
  if (i <= 0) return OUT[k].at(i);
  return OUT[k][i - 1] + ((n - OUT_AT[i - 1]) / (OUT_AT[i] - OUT_AT[i - 1])) * (OUT[k][i] - OUT[k][i - 1]);
};
// An app's share of installs per country: country size x place^-b (sizes and curve: config.json "geo", as for the topics).
// pos: { cc: its place }, end: { cc: the last place of its chart there }. The countries not followed count with the average
// of those that speak their language (geo.groups). Checked on 160 apps with real daily installs (the topics' own counts):
// this sum over the countries is usually within a factor of 1.8 of the real worldwide number, with one scale for all apps.
export function countryShares({ pos, end = {} }, k, G) {
  const { b, rho } = G.params;
  const C = Object.keys(G.M);
  const n = C.filter((c) => pos[c]).length;
  const v = Object.fromEntries(C.map((c) => [c, !n ? 1 : pos[c] ? pos[c] ** -b : outside(k, n) * Math.max(TOP, end[c] || 0) ** -b]));
  let sum = C.reduce((s, c) => s + G.M[c] * v[c], 0);
  for (const [lang, m] of Object.entries(G.row)) {
    const same = (G.groups?.[lang] || [G.langCountry?.[lang]]).filter((c) => c in v);
    const l = same.length ? same : C;
    sum += (rho * m * l.reduce((s, c) => s + v[c], 0)) / l.length;
  }
  return Object.fromEntries(C.map((c) => [c, (G.M[c] * v[c]) / sum]));
}

const slugOf = (name) => name.toLowerCase().replace(/[^a-z]+/g, '-');
const COLLECTIONS = new Set(['FAMILY', 'ANDROID_WEAR', 'WATCH_FACE']);
const ID_OF = { a: new Map(CATS.a.map(([id, t]) => [t, id])), g: new Map(CATS.g.map(([id, t]) => [t, id])) };
const kindOf = (a) => (a.gm ? 'g' : 'a');
// An app's category (by its name for apps counted before the state had the id).
const catOf = (a) => a.c || ID_OF[kindOf(a)].get(a.g) || '';

// state -> { files: Map(name -> object) }; state.top / state.prev (ctop / cprev: the categories) keep the lists of the
// latest day and the day before. geo = config.json "geo" (country sizes M, curve b).
export function buildMarket(state, cfg, geo, { version = String(Date.now()) } = {}) {
  const latest = state.days.at(-1);
  if (!latest) throw new Error('no check yet');
  const [today, at] = latest;
  const G = geo;
  const lists = Object.fromEntries(cfg.countries.filter((cc) => state.lists[cc]).map((cc) => [cc, state.lists[cc]]));
  const ccs = Object.keys(lists);
  // the apps of the lists, and those missing or removed (only for their own pages and their developers')
  const all = Object.keys(state.apps).filter((id) => !state.apps[id].x);
  const lost = Object.entries({ ...state.gone, ...state.apps }).filter(([, a]) => a.x);
  const known = (list) => (list || []).filter((id) => state.apps[id] && !state.apps[id].x);
  const N = new Map([...all.map((id) => [id, numbersOf(state.apps[id], today)]), ...lost.map(([id, a]) => [id, numbersOf(a, a.l)])]);
  // daily numbers are in: for the apps of the charts of all categories, and for the other apps (a category's charts only)
  const daily = (ids) => ids.length > 0 && ids.filter((id) => N.get(id).d != null && !N.get(id).e).length >= 0.3 * ids.length;
  const ready = daily(all.filter((id) => state.apps[id].in != null));
  const others = all.filter((id) => state.apps[id].in == null);
  const cready = others.length ? daily(others) : ready;
  const inst = (id) => N.get(id)?.d ?? -1;
  const sumDaily = (ids) => ids.reduce((s, id) => s + (N.get(id).e ? 0 : Math.max(0, inst(id))), 0); // without estimates
  const by = (f) => (x, y) => f(y) - f(x) || (state.apps[y].n || 0) - (state.apps[x].n || 0);
  // chart strength over all countries
  const strong = (r) => Object.entries(r || {}).reduce((s, [cc, p]) => s + (G.M[cc] || 0) * p ** -G.params.b, 0);

  // ---- charts: places among all apps (R), and in the categories (C[kind]: one entry per category with a chart)
  const R = Object.fromEntries(['a', 'g'].map((k) => [k, { f: ranksOf(lists, `${k}f`), n: ranksOf(lists, `${k}n`), m: ranksOf(lists, `${k}m`) }]));
  const C = { a: [], g: [] };
  const catCc = cfg.countries.filter((cc) => state.cats?.[cc] && lists[cc]);
  for (const k of ['a', 'g'])
    for (const [cat, t] of CATS[k]) {
      // a collection can have both kinds: each kind gets its own
      const mine = (l) => (COLLECTIONS.has(cat) ? known(l).filter((id) => kindOf(state.apps[id]) === k) : known(l));
      const L = Object.fromEntries(catCc.map((cc) => [cc, { f: mine(state.cats[cc].L[cat]?.[0]), n: mine(state.cats[cc].L[cat]?.[1]) }]));
      if (Object.values(L).some((l) => l.f.length || l.n.length)) C[k].push({ k, cat, t, slug: slugOf(t), L, F: ranksOf(L, 'f'), N: ranksOf(L, 'n') });
    }
  const chartsOf = new Map(); // appId -> its category charts (its own category first)
  for (const c of [...C.a, ...C.g]) for (const id of new Set([...c.F.keys(), ...c.N.keys()])) (chartsOf.get(id) || chartsOf.set(id, []).get(id)).push(c);
  for (const [id, l] of chartsOf) if (l.length > 1) l.sort((x, y) => (y.cat === catOf(state.apps[id])) - (x.cat === catOf(state.apps[id])));

  // ---- each country's share of an app's installs
  const factor = Object.fromEntries(['a', 'g'].map((k) => [k, placeFactors(Object.fromEntries(ccs.map((cc) => [cc, new Map((lists[cc][`${k}f`] || []).map((id, i) => [id, i + 1]))])), Object.fromEntries(catCc.map((cc) => [cc, Object.fromEntries(C[k].map((c) => [c.cat, c.L[cc].f]))])))]));
  const shares = new Map();
  const shareOf = (id) => {
    if (shares.has(id)) return shares.get(id);
    const a = state.apps[id];
    const k = kindOf(a);
    const top = R[k].f.get(id) || R[k === 'a' ? 'g' : 'a'].f.get(id) || {};
    const mine = chartsOf.get(id) || [];
    const own = C[k].find((c) => c.cat === catOf(a));
    const pos = {};
    const end = {};
    for (const cc of ccs) {
      if (top[cc]) pos[cc] = top[cc];
      else for (const c of mine) if (c.F.get(id)?.[cc]) pos[cc] = Math.min(pos[cc] ?? Infinity, Math.max(TOP + 1, factor[c.k](cc, c.cat) * c.F.get(id)[cc]));
      if (own?.L[cc]?.f.length) end[cc] = factor[k](cc, own.cat) * own.L[cc].f.length;
    }
    // in no Top free chart: by its Top new free places, else Movers
    const by = Object.keys(pos).length ? { pos, end } : { pos: R[k].n.get(id) || mine.find((c) => c.N.has(id))?.N.get(id) || R[k].m.get(id) || {} };
    shares.set(id, countryShares(by, k, G));
    return shares.get(id);
  };
  const bp = (id, cc) => Math.round((shareOf(id)[cc] || 0) * 1e4);
  const here = (cc) => (id) => (inst(id) < 0 ? -1 : inst(id) * (shareOf(id)[cc] || 0));
  // an app's fields for the page
  const base = (id, a = state.apps[id]) => {
    const x = N.get(id);
    return {
      id,
      t: a.t,
      dev: a.dev,
      g: a.g,
      ic: a.ic,
      n: a.n,
      ...(x.d != null ? { d: x.d } : {}),
      ...(x.e ? { e: 1 } : {}),
      ...(x.w != null ? { w: x.w } : {}),
      ...(x.gr != null ? { gr: x.gr } : {}),
      ...(a.rel ? { rel: a.rel } : {}),
      ...(a.rel && !x.ro ? { ro: 0 } : {}),
      ...(a.upd ? { upd: a.upd } : {}),
      ...(a.s ? { s: a.s, r: a.r } : {}),
      ...(a.f ? { f: a.f } : {}),
    };
  };
  // the apps of a file, each once: at(id) = its place in apps
  const table = (make) => {
    const pos = new Map();
    const apps = [];
    return { apps, at: (id) => pos.get(id) ?? (pos.set(id, apps.length), apps.push(make(id)) - 1) };
  };

  const files = new Map();
  const keys = {}; // list key -> [appId, …]
  const count = {};
  // ---- all categories: one file per kind and country
  for (const k of ['a', 'g']) {
    const { f, n } = R[k];
    const ids = all.filter((id) => kindOf(state.apps[id]) === k || f.has(id));
    count[k] = ids.length;
    const L = {
      ww: {
        trend: ready ? ids.filter((id) => inst(id) >= 0).sort(by(inst)) : ids.filter((id) => f.has(id)).sort(by((id) => strong(f.get(id)))),
        free: known([...f.keys()]).sort(by((id) => strong(f.get(id)))),
        new: known([...n.keys()]).sort(by((id) => strong(n.get(id)))),
      },
    };
    for (const cc of ccs) {
      const l = lists[cc];
      const pool = [...new Set([...known(l[`${k}f`]), ...known(l[`${k}n`]), ...known(l[`${k}m`])])];
      L[cc] = { trend: ready ? pool.filter((id) => inst(id) >= 0).sort(by(here(cc))) : known(l[`${k}f`]), free: known(l[`${k}f`]), new: known(l[`${k}n`]) };
    }
    for (const [r, l] of Object.entries(L)) {
      const cc = r === 'ww' ? '' : r;
      const T = table((id) => {
        const p = f.get(id);
        const best = p ? ranksStr(p, 4) : '';
        return {
          ...base(id),
          ...(cc && bp(id, cc) ? { c: bp(id, cc) } : {}),
          ...(p ? { rk: best + (p[cc] && !best.split(' ').includes(cc + p[cc]) ? ` ${cc}${p[cc]}` : '') } : {}),
          ...(cc && n.get(id)?.[cc] ? { nk: n.get(id)[cc] } : {}),
        };
      });
      const out = { r, k };
      for (const [name, full] of Object.entries(l)) {
        keys[`${r}-${k}-${name}`] = full.slice(0, cfg.show);
        out[name] = { i: full.slice(0, cfg.show).map(T.at) };
      }
      if (cc && lists[cc].d !== today) out.old = dateOf(lists[cc].d); // this country's charts failed today
      files.set(`${r}-${k}.json`, { ...out, apps: T.apps });
    }
  }
  // ---- each category: one file with all its countries (the page takes the places from the lists)
  const ctop = {}; // <kind>-<category> -> { ids, L: { ww | cc: { trend | free | new: [index in ids] } } }
  const cats = { a: [], g: [] };
  const cday = state.cdays?.at(-1)?.[0];
  for (const c of [...C.a, ...C.g]) {
    const { k, cat, slug, F, N: W } = c;
    const pool = [...new Set([...F.keys(), ...W.keys(), ...(COLLECTIONS.has(cat) ? [] : all.filter((id) => kindOf(state.apps[id]) === k && catOf(state.apps[id]) === cat))])];
    const T = table((id) => {
      const { g, ...x } = base(id);
      return g === c.t ? x : { ...x, g };
    });
    const L = {};
    const put = (r, l) => {
      L[r] = {};
      for (const [name, full] of Object.entries(l)) {
        const ids = full.slice(0, cfg.show);
        L[r][name] = { i: ids.map(T.at), ...(r === 'ww' ? {} : { c: ids.map((id) => bp(id, r)) }) };
      }
      if (r !== 'ww' && state.cats[r].d !== cday) L[r].old = dateOf(state.cats[r].d);
    };
    const free = [...F.keys()].sort(by((id) => strong(F.get(id))));
    put('ww', { trend: cready ? pool.filter((id) => inst(id) >= 0).sort(by(inst)) : free, free, new: [...W.keys()].sort(by((id) => strong(W.get(id)))) });
    for (const cc of catCc) {
      const l = c.L[cc];
      const also = COLLECTIONS.has(cat) ? [] : ['f', 'n', 'm'].flatMap((x) => known(lists[cc][k + x])).filter((id) => catOf(state.apps[id]) === cat);
      put(cc, { trend: cready ? [...new Set([...l.f, ...l.n, ...also])].filter((id) => inst(id) >= 0).sort(by(here(cc))) : l.f, free: l.f, new: l.n });
    }
    ctop[`${k}-${slug}`] = { ids: T.apps.map((x) => x.id), L: Object.fromEntries(Object.entries(L).map(([r, o]) => [r, { trend: o.trend.i, free: o.free.i, new: o.new.i }])) };
    cats[k].push([slug, c.t, pool.length, sumDaily(pool)]);
    files.set(`c/${k}-${slug}.json`, { k, c: slug, L, apps: T.apps });
  }

  // ---- details files
  const shard = new Map();
  for (const id of all) {
    const a = state.apps[id];
    const k = kindOf(a);
    const { f, n, m } = R[k];
    const mine = chartsOf.get(id) || [];
    const sh = f.has(id) || n.has(id) || m.has(id) || mine.length ? Object.entries(shareOf(id)).filter(([c2]) => G.M[c2]).map(([c2, s]) => [c2, Math.round(s * 1e4)]).filter(([, s]) => s > 0).sort((p, q) => q[1] - p[1]) : [];
    const s = shardOf(id, cfg.shards);
    (shard.get(s) || shard.set(s, {}).get(s))[id] = {
      ...base(id),
      k,
      ...(f.has(id) ? { F: ranksStr(f.get(id)) } : {}),
      ...(n.has(id) ? { N: ranksStr(n.get(id)) } : {}),
      ...(m.has(id) ? { M: ranksStr(m.get(id)) } : {}),
      ...(mine.length ? { G: mine.map((c) => [c.k + '-' + c.slug, ranksStr(c.F.get(id)), ranksStr(c.N.get(id))]) } : {}),
      ...(sh.length ? { S: sh.map(([c2, s2]) => c2 + s2).join(' ') } : {}),
      ...(a.acc ? { acc: a.acc } : {}),
      ...historyOf(a),
    };
  }
  // ---- the missing and the removed apps: their details, and one file per part of the developers' accounts (an app that left
  // before its account's number was read is under "=<the developer's name>")
  const accs = Array.from({ length: cfg.goneShards }, () => ({}));
  for (const [id, a] of lost) {
    const x = { ...base(id, a), ...(a.acc ? { acc: a.acc } : {}), gone: { at: a.x[0], ...(state.gone?.[id] ? { sure: 1 } : {}) } };
    const s = shardOf(id, cfg.shards);
    (shard.get(s) || shard.set(s, {}).get(s))[id] = { ...x, k: kindOf(a), ...historyOf(a) };
    const k = a.acc || (a.dev ? '=' + a.dev : '');
    if (k) (accs[parseInt(shardOf(k, cfg.goneShards), 16)][k] ||= []).push(x);
  }
  accs.forEach((o, i) => files.set(`r/${i.toString(16).padStart(2, '0')}.json`, o));

  // ---- ▲ ▼ against the lists of the day before; for Trending only when both are in the same order (by: daily installs,
  // or the charts before there are daily installs)
  const order = ready ? 'daily' : 'charts';
  if (state.top && state.top.d < today) state.prev = state.top;
  state.top = { d: today, by: order, L: keys };
  const moves = (ids, old, name, was, now) => {
    if (!old?.length || (name === 'trend' && was !== now)) return null;
    const pos = new Map(old.map((id, i) => [id, i]));
    return ids.map((id, i) => (pos.has(id) ? pos.get(id) - i : null));
  };
  const prev = state.prev && state.prev.d < today ? state.prev : null;
  for (const [key, ids] of Object.entries(keys)) {
    const [r, k, name] = key.split('-');
    const m = moves(ids, prev?.L[key], name, prev?.by || 'charts', order);
    if (m) files.get(`${r}-${k}.json`)[name].m = m;
  }
  const corder = cready ? 'daily' : 'charts';
  if (cday != null) {
    if (state.ctop && state.ctop.d < cday) state.cprev = state.ctop;
    // (after part one of a new day the categories' lists are still the day before's: they stay as they were then)
    if (state.ctop?.d !== cday || today <= cday) state.ctop = { d: cday, by: corder, F: ctop };
    const old = state.cprev && state.cprev.d < cday ? state.cprev : null;
    for (const [key, { ids, L }] of Object.entries(ctop))
      for (const [r, o] of Object.entries(L))
        for (const [name, l] of Object.entries(o)) {
          const x = old?.F[key];
          const m = moves(l.map((i) => ids[i]), x?.L[r]?.[name]?.map((i) => x.ids[i]), name, old?.by, corder);
          if (m) files.get(`c/${key}.json`).L[r][name].m = m;
        }
  }
  for (const [s, o] of shard) files.set(`h/${s}.json`, o);
  // the daily installs of every app in one file, for the page's Search (without estimates): { <appId>: installs a day }
  files.set('x.json', Object.fromEntries(all.filter((id) => N.get(id).d != null && !N.get(id).e).sort().map((id) => [id, N.get(id).d])));
  files.set('index.json', {
    v: version,
    at,
    d: dateOf(today),
    days: state.days.length,
    by: order,
    cs: ccs.sort((x, y) => (G.M[y] || 0) - (G.M[x] || 0)),
    n: count,
    sh: cfg.shards,
    rs: cfg.goneShards,
    ...(state.late?.length ? { late: state.late.at(-1)[1] } : {}), // ms of the latest look at the late apps
    ...(cday != null ? { cat: state.cdays.at(-1)[1], cd: dateOf(cday), cdays: state.cdays.length, cby: corder, nd: Object.fromEntries(['a', 'g'].map((k) => [k, sumDaily(all.filter((id) => kindOf(state.apps[id]) === k))])), cats } : {}),
  });
  return { files };
}

// ---- Run

export const packState = (s) => zlib.gzipSync(JSON.stringify(s), { level: 9 });
export function unpackState(buf) {
  const s = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
  if (s?.v !== 1 || !Array.isArray(s.days) || !s.apps || !s.lists) throw new Error('not a Market state file');
  return s;
}
// store = { get(name), put(name, body, type) } on the m/ folder. The state, else its newest weekday copy; null = none
// saved yet (first run). A store that cannot be read is an error: a new state must never replace one that is there.
export async function loadState(store, log = console.log) {
  const all = [];
  for (const f of ['state.json.gz', ...Array.from({ length: 7 }, (_, i) => `bak/${i}.json.gz`)]) {
    const buf = await store.get(f);
    if (!buf) continue;
    try {
      const s = unpackState(buf);
      if (f === 'state.json.gz') return s;
      all.push(s);
    } catch (e) {
      log(`::warning::${f} could not be read (${e.message}): trying its copies.`);
      if (f !== 'state.json.gz') continue;
      all.push(null);
    }
  }
  const s = all.filter(Boolean).sort((a, b) => (b.days.at(-1)?.[1] || 0) - (a.days.at(-1)?.[1] || 0))[0];
  if (!s && all.length) throw new Error('the Market state and its copies are damaged');
  return s || null;
}
export async function saveAll(store, state, files, { concurrency = 16 } = {}) {
  const buf = packState(state);
  await store.put('state.json.gz', buf, 'application/gzip');
  await store.put(`bak/${(((state.days.at(-1)?.[0] ?? 0) % 7) + 7) % 7}.json.gz`, buf, 'application/gzip');
  const list = [...files].filter(([f]) => f !== 'index.json');
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < list.length) {
      const [f, o] = list[next++];
      await store.put(f, JSON.stringify(o));
    }
  }));
  // last: the page opens the lists by this file's version
  await store.put('index.json', JSON.stringify(files.get('index.json')));
  return { files: list.length + 1, stateBytes: buf.length };
}

const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  // node scripts/market.mjs [--force] [--local <folder>]
  //   no option: the day's check, each part unless it is already done; then the page's files, when they are new or
  //   MARKET_BUILD is "true" (a code push). --force checks again. --local: state and page files in a folder instead of
  //   Bunny (tests).
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const M = marketCfg(cfg);
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const local = args.includes('--local') ? path.resolve(args[args.indexOf('--local') + 1] || '') : null;
  const siteM = path.join(ROOT, 'site/m');
  const store = local
    ? {
        get: async (f) => (fs.existsSync(path.join(local, f)) ? fs.readFileSync(path.join(local, f)) : null),
        put: async (f, body) => {
          fs.mkdirSync(path.dirname(path.join(local, f)), { recursive: true });
          fs.writeFileSync(path.join(local, f), body);
        },
      }
    : (() => {
        const b = cfg.bunny || {};
        const s = bunnyStore({ host: b.storageHost, zone: b.storageZone, password: process.env.BUNNY_STORAGE_PASSWORD });
        return { get: (f) => s.get(`m/${f}`), put: (f, body, type) => s.put(`m/${f}`, body, type) };
      })();
  const t0 = Date.now();
  // what the page shows (null: no Market on the page yet)
  let shown = null;
  try {
    shown = JSON.parse(String((await store.get('index.json')) || 'null'));
  } catch {}
  const saved = await loadState(store);
  if (!saved && shown?.at && !force) {
    console.log('::error::The page has a Market, but its saved data (m/state.json.gz and m/bak/) is gone from Bunny Storage. To start again from nothing: Actions, PlayStoreSPY market, Run workflow, with "force".');
    process.exit(1);
  }
  const state = saved || newState();
  const day = dayOf(t0);
  const latest = (part) => state[part]?.at(-1)?.[1] ?? null; // ms of its latest check
  // the state and the page's files to the page (a copy in site/m, not in git: for the workflow's artifact, for local use)
  const publish = async () => {
    const t = Date.now();
    const { files } = buildMarket(state, M, cfg.geo, { version: String(t) });
    fs.rmSync(siteM, { recursive: true, force: true });
    for (const [f, o] of files) {
      fs.mkdirSync(path.dirname(path.join(siteM, f)), { recursive: true });
      fs.writeFileSync(path.join(siteM, f), JSON.stringify(o));
    }
    const up = await saveAll(store, state, files);
    const ix = files.get('index.json');
    console.log(`Saved ${up.files} page files and the state (${(up.stateBytes / 1e6).toFixed(1)} MB, ${Object.keys(state.apps).length} apps, ${ix.days} daily checks; Trending by ${ix.by === 'daily' ? 'daily installs' : 'chart places until the second check'}) in ${Math.round((Date.now() - t) / 1000)} s.`);
  };
  // One part of the day's check, when it is due: true = checked. It throws when nothing could be read.
  const run = async (part, name, check) => {
    if (part !== 'late' && !force && !due(state, t0, part)) {
      console.log(`${name}: ${doneDay(state, day, part) ? `the check of ${dateOf(day)} is done` : 'no check now (it is made between 00:00 and 12:00 UTC)'}; latest check ${new Date(latest(part)).toISOString()}. Google Play is not asked.`);
      return false;
    }
    const t = Date.now();
    const gate = makeGate({ n: 1, gapMs: M.gapMs, pauses: 2, pauseMs: 60e3 });
    try {
      const r = await check({ net: marketNet(), gate, state, cfg: M, now: t0 });
      console.log(`${name}, check of ${dateOf(r.day)}: ${r.got} of ${r.asked} apps counted, ${gate.req} requests in ${Math.round((Date.now() - t) / 1000)} s${r.gone ? `, ${r.gone} apps removed from Google Play` : ''}${r.failed.length ? `, no charts from ${r.failed.join(' ')}` : ''}${gate.paused ? `, ${gate.paused} pauses` : ''}.`);
      if (r.why) console.log(`::warning::${name}: cut short${r.why}. The next run goes on with the rest.`);
      return true;
    } catch (e) {
      console.log(`::error::${name}: not updated: ${e.message}${busy(e) || statusOf(e) === 429 ? ' (Google Play asked to slow down)' : ''}. The page keeps the numbers of the last check; the next run tries again.`);
      throw e;
    }
  };
  // All categories first, on the page at once; then each category; hours later the late apps. Without a check: the page's files are made again after a
  // code push (MARKET_BUILD), or when the last upload did not get through.
  let done = 0;
  try {
    if ((await run('days', 'All categories', checkMarket)) || process.env.MARKET_BUILD === 'true' || shown?.at !== latest('days') || (shown?.cat ?? null) !== latest('cdays') || (shown?.late ?? null) !== latest('late')) {
      await publish();
      done++;
    }
    if (await run('cdays', 'Each category', checkCategories)) {
      await publish();
      done++;
    }
    if (lateDue(state, Date.now(), M)) {
      await run('late', 'Late apps', checkLate);
      await publish();
      done++;
    }
    if (!done) console.log('The page has these numbers already: nothing to do.');
  } catch (e) {
    if (!/^(charts|install counts|category charts) of only/.test(e.message)) console.log(`::error::${e.stack}`);
    process.exit(1);
  }
}
