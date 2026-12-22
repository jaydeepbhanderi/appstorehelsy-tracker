// Market (the page's "Market" section): what Google Play installs most, for apps and for games, worldwide and in 22
// countries. Three lists each: Trending (most daily installs), Top Free and Top New Release (Google Play's own charts).
// A job of its own (.github/workflows/market.yml), once every 24 hours; the topics' runs, data and files are not touched,
// and nothing is committed: its memory (m/state.json.gz) and page files (m/) are on Bunny Storage.
//
// One check a day, about 150 requests, 2-3 minutes:
//   1. Charts: one request per country gives its 6 charts (Top free, Top new free and Movers & shakers; apps and games;
//      200 places each, Google's maximum).
//   2. Details: one request gives 100 apps (exact install count, title, developer, icon, dates, rating). Asked for every
//      app of today's charts, and for the apps of the last followDays days' charts, so their daily numbers go on.
// Google updates each app's install count about once a day, mostly between 12:00 and 17:00 UTC. The check runs after that
// (00:37 UTC = 06:07 in India), so the installs between two checks are one day's installs. A check's day is the UTC date
// 12 hours before it.
//
// Daily number of an app (page: "/day"): the average of its last 3 days (fewer at the start): an app whose count Google
// updates close to the check's time has 0 one day and double the next. Before its second check: none, or for a new app
// (released in the last 60 days) installs ÷ days since release ("~", estimate).
// In a country: worldwide daily number × the country's share, estimated from the app's chart places in the 22 countries
// (Top free, else Top new free, else Movers; scripts/geo.mjs chartPart, the topics' country sizes and curve). Google
// gives no numbers per country.
//
// State (gzipped JSON, days up to keepDays): { v, days: [[day, ms of the check, apps asked, apps counted], …], lists: { cc: { d: day, af, an,
//   am, gf, gn, gm: [appId, …] } }, apps: { appId: { t, dev, g, gm: 1 for a game, ic, rel, upd, s, r, f, cc, in: last
//   day in a chart, d: day of the first count, i: [installs added on day d+1, d+2, …], l: day of the latest count, n:
//   that count, hi / lo / p: see addCount, q: [[index in i, days], …] steps shared over several days } }, top: { d, by, L:
//   { key: [appId, …] } } the page's lists of the latest day, prev: the same of the day before (for ▲ ▼) }.
// Day = days since 1970 (UTC). A copy per weekday is kept (m/bak/), used when the state is damaged.
// Titles and developer names are untrusted text: saved as they are, the page escapes them.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { bunnyStore } from './bunny.mjs';
import { busy, makeGate, statusOf } from './discover.mjs';
import { chartPart } from './geo.mjs';

export const DAY = 864e5;
export const LISTS = [
  ['af', 'topselling_free', 'APPLICATION'],
  ['an', 'topselling_new_free', 'APPLICATION'],
  ['am', 'movers_shakers', 'APPLICATION'],
  ['gf', 'topselling_free', 'GAME'],
  ['gn', 'topselling_new_free', 'GAME'],
  ['gm', 'movers_shakers', 'GAME'],
];
export const marketCfg = (cfg) => ({
  countries: cfg.market?.countries || cfg.countries.charts,
  show: cfg.market?.show ?? 200, // places of each list on the page
  perRequest: cfg.market?.perRequest ?? 100,
  gapMs: cfg.market?.gapMs ?? 800,
  followDays: cfg.market?.followDays ?? 14,
  keepDays: cfg.market?.keepDays ?? 365,
  maxApps: cfg.market?.maxApps ?? 25000,
  maxMinutes: cfg.market?.maxMinutes ?? 15,
  shards: 256, // the page has the same number (mShard)
});
const EST_DAYS = 60;
// The day a check belongs to: the UTC date 12 hours before it.
export const dayOf = (t) => Math.floor((t - DAY / 2) / DAY);
export const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

// ---- Google Play

const RPC = (id, page, cc) => `https://play.google.com/_/PlayStoreUi/data/batchexecute?rpcids=${id}&source-path=${encodeURIComponent(page)}&hl=en&gl=${cc}&authuser=0&rt=c`;
// Answers of a request with several calls: Map call number -> its data (null: Google has nothing for it).
export function answersOf(text, id) {
  const out = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('[[')) continue;
    let rows;
    try {
      rows = JSON.parse(line);
    } catch {
      continue;
    }
    for (const x of rows) if (x?.[0] === 'wrb.fr' && x[1] === id) out.set(Number(x[6]), x[2] ? JSON.parse(x[2]) : null);
  }
  return out;
}
// The chart call of google-play-scraper (lib/list.js), so its tokens stay the library's own.
function chartCall() {
  const dir = path.dirname(fileURLToPath(import.meta.resolve('google-play-scraper')));
  const body = fs.readFileSync(path.join(dir, 'lib/list.js'), 'utf8').match(/const body = `([^`]+)`/)?.[1];
  if (!body) throw new Error('chart call not found in google-play-scraper');
  return JSON.parse(decodeURIComponent(body.replace(/^f\.req=/, '').split('&')[0]))[0][0][1];
}
export const chartIds = (d) => (d?.[0]?.[1]?.[0]?.[28]?.[0] || []).map((x) => x?.[0]?.[0]?.[0]).filter((x) => typeof x === 'string' && x);

// Details of one app. Google leaves empty fields out: those after the gap are in one object at the end, by number.
const F = { title: 1, released: 11, installs: 14, iap: 20, ads: 49, rating: 52, developer: 69, genre: 80, icon: 96, updated: 146 };
function field(a, n) {
  const last = a.at(-1);
  const rest = last && typeof last === 'object' && !Array.isArray(last) ? last : null;
  const v = a[n - 1];
  return v != null && v !== rest ? v : rest?.[n] ?? null;
}
const str = (s, max = 200) => (typeof s === 'string' ? s.slice(0, max) : '');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
export function detailsOf(d) {
  const a = d?.[1]?.[2];
  if (!Array.isArray(a)) return null;
  const get = (k) => field(a, F[k]);
  const n = num(get('installs')?.[2]);
  const t = str(get('title')?.[0]);
  if (!t) return null;
  const genre = get('genre')?.[0]?.[0];
  const icon = str(get('icon')?.[0]?.[3]?.[2], 500);
  const sec = (x) => (num(x) ? new Date(x * 1000).toISOString().slice(0, 10) : null);
  const s = num(get('rating')?.[0]?.[1]);
  return {
    t,
    n,
    dev: str(get('developer')?.[0]),
    g: str(genre?.[0], 60),
    gm: /^GAME/.test(genre?.[2] || '') ? 1 : 0,
    ic: icon.startsWith('https://play-lh.googleusercontent.com/') ? icon.slice(38) : '',
    rel: sec(get('released')?.[1]?.[0]),
    upd: sec(get('updated')?.[0]?.[1]?.[0]),
    s: s ? Math.round(s * 10) / 10 : null,
    r: num(get('rating')?.[2]?.[1]) || 0,
    f: (get('iap') ? 1 : 0) + (get('ads') ? 2 : 0),
  };
}

export function marketNet({ timeoutMs = 60000, fetch: http = globalThis.fetch } = {}) {
  let call = null;
  async function post(id, page, cc, calls) {
    const res = await http(RPC(id, page, cc), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'f.req=' + encodeURIComponent(JSON.stringify([calls.map((c, i) => [id, c, null, String(i + 1)])])),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return answersOf(await res.text(), id);
  }
  return {
    // { af: [appId, …], … } of one country; a chart Google did not answer is left out
    async charts(cc) {
      call ??= chartCall();
      const got = await post('vyAe2', '/store/apps', cc, LISTS.map(([, coll, cat]) => call.replace('${num}', '200').replace('${collection}', coll).replace('${category}', cat)));
      return Object.fromEntries(LISTS.map(([k], i) => [k, chartIds(got.get(i + 1))]).filter(([, ids]) => ids.length));
    },
    // Map appId -> details, or null when Google Play does not show the app in this country
    async details(ids, cc) {
      const got = await post('Ws7gDc', '/store/apps/details', cc, ids.map((id) => JSON.stringify([null, null, [Object.values(F)], null, null, [[id, 7]]])));
      if (!got.size) throw new Error('empty answer');
      return new Map(ids.map((id, i) => [id, detailsOf(got.get(i + 1))]));
    },
  };
}

// ---- The daily check

export const newState = () => ({ v: 1, days: [], lists: {}, apps: {}, top: null, prev: null });

// 12:00-18:00 UTC: Google is updating the counts, some apps have the day's update already and others not.
const updating = (t) => {
  const h = new Date(t).getUTCHours();
  return h >= 12 && h < 18;
};
// Is the day's check done (counted at least 90% of the apps it asked for; not while Google was updating the counts, as a
// check by hand can: the next run then counts the day again)?
export const doneDay = (state, day) => state.days.some(([d, t, asked, got]) => d === day && got >= 0.9 * asked && !updating(t));

// Is a check due now? The first one always. Else once per day, and not while Google updates the counts (a code push then
// would count half of the apps before their update of the day): the next scheduled run does it.
export const due = (state, now) => !state.days.length || (!doneDay(state, dayOf(now)) && !updating(now));

// A new count of an app on a day: the installs since its previous count, shared over the days between.
// Google sometimes lowers a count for a while: installs count only above the highest count so far (hi, kept while the
// count is below it), so its way back up is not taken for new installs. After LOW checks in a row below it, the lower
// count is the new start. (p = [day, count, hi, checks below hi] before the latest day, for a second check of that day)
const LOW = 3;
export function addCount(a, day, n) {
  if (a.l == null) {
    Object.assign(a, { d: day, i: [], l: day, n, p: null, q: [] });
    return;
  }
  if (day < a.l) return;
  if (day === a.l) {
    // counted again on the same day: that day's step is made again from the count before it
    if (!a.p) {
      a.n = n;
      return;
    }
    a.i.length = Math.max(0, a.p[0] - a.d);
    a.q = a.q.filter(([i]) => i < a.i.length);
  } else a.p = [a.l, a.n, a.hi ?? a.n, a.lo ?? 0];
  const [pl, , hi, lo] = a.p;
  const k = day - pl;
  const step = Math.max(0, n - hi);
  if (k > 1) a.q.push([a.i.length, k]);
  const each = Math.floor(step / k);
  for (let x = 1; x <= k; x++) a.i.push(each + (x > k - (step - each * k) ? 1 : 0));
  a.l = day;
  a.n = n;
  if (n < hi && lo + 1 < LOW) Object.assign(a, { hi, lo: lo + 1 });
  else {
    delete a.hi;
    delete a.lo;
  }
}
// Only the last keep days stay (d0 = the day of the first count, once days were left out).
export function trimDays(a, keep) {
  const cut = a.i.length - keep;
  if (cut <= 0) return;
  a.i.splice(0, cut);
  a.d0 ??= a.d;
  a.d += cut;
  a.q = a.q.filter(([i]) => i >= cut).map(([i, k]) => [i - cut, k]);
}

// { net, gate, state, cfg: marketCfg(), now, log } -> { day, asked, got, failed: [countries] }; changes state.
// Throws (state unchanged) when Google answers for fewer than half of the countries, or counts fewer than half of the
// apps.
export async function checkMarket({ net, gate, state, cfg, now = Date.now(), log = console.log }) {
  const day = dayOf(now);
  const end = Date.now() + cfg.maxMinutes * 60e3;
  const over = () => gate.stop || Date.now() > end;
  const why = () => (gate.stop ? ` (${gate.stop})` : Date.now() > end ? ` (stopped after ${cfg.maxMinutes} minutes)` : '');
  // one request at a time, gapMs apart; one that fails (a cut connection, a server error) is tried once more
  let next = 0;
  const ask = async (fn) => {
    try {
      return await once(fn);
    } catch (e) {
      if (over()) throw e;
      return once(fn);
    }
  };
  const once = async (fn) => {
    const wait = next - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await gate.ask(fn);
    } finally {
      next = Date.now() + cfg.gapMs;
    }
  };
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
    .filter((id) => !where.has(id) && day - (state.apps[id].in ?? 0) <= cfg.followDays)
    .sort((a, b) => state.apps[b].in - state.apps[a].in || state.apps[b].n - state.apps[a].n)
    .slice(0, Math.max(0, cfg.maxApps - where.size));
  const all = [...where.keys(), ...follow];
  // Each app is asked in the country that showed it last time (first the US), then in up to 2 of the countries whose
  // charts it is in.
  const found = new Map();
  let todo = all.map((id) => [id, [...new Set([state.apps[id]?.cc || 'us', 'us', ...(where.get(id) || [])])].slice(0, 3)]);
  for (let round = 0; round < 3 && todo.length && !over(); round++) {
    const by = {};
    for (const [id, ccs] of todo) if (ccs[round]) (by[ccs[round]] ||= []).push(id);
    const jobs = Object.entries(by).flatMap(([cc, ids]) => Array.from({ length: Math.ceil(ids.length / cfg.perRequest) }, (_, i) => [cc, ids.slice(i * cfg.perRequest, (i + 1) * cfg.perRequest)]));
    for (const [cc, ids] of jobs) {
      if (over()) break;
      try {
        for (const [id, x] of await ask(() => net.details(ids, cc))) if (x) found.set(id, { ...x, cc });
      } catch (e) {
        log(`::warning::Details of ${ids.length} apps (${cc}): ${e.message}`);
      }
    }
    todo = todo.filter(([id]) => !found.has(id));
  }
  const counted = [...found.values()].filter((x) => x.n != null).length;
  if (counted < all.length / 2) throw Object.assign(new Error(`install counts of only ${counted} of ${all.length} apps${why()}`), { status: gate.stop ? 429 : undefined });

  // 3. save. A day checked again after it was done (by hand) keeps its counts: a later count has part of the next day's
  // installs already.
  const kept = doneDay(state, day);
  for (const cc of ok) state.lists[cc] = { d: day, ...lists[cc] };
  for (const [id, { n, ...x }] of found) {
    const a = (state.apps[id] ||= {});
    Object.assign(a, x);
    if (n != null && !(kept && a.l === day)) {
      addCount(a, day, n);
      trimDays(a, cfg.keepDays);
    }
  }
  for (const id of where.keys()) if (state.apps[id]) state.apps[id].in = day;
  // apps that left every chart followDays ago, or that Google Play never showed, are forgotten
  for (const [id, a] of Object.entries(state.apps)) if (a.l == null || day - (a.in ?? 0) > cfg.followDays) delete state.apps[id];
  state.days = [...state.days.filter(([d]) => d !== day), [day, now, all.length, counted]].sort((a, b) => a[0] - b[0]).slice(-cfg.keepDays);
  return { day, asked: all.length, got: counted, failed };
}

// ---- The page's files

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
// Numbers of an app for the page (today = the latest check's day): d = installs a day (e: 1 = estimate), w = 7-day
// average, gr = that average against the 7 days before.
export function numbersOf(a, today) {
  let i = a.l != null && today - a.l <= 2 ? a.i : [];
  // the first days: when an app was counted first shortly after Google's update of that day, its first value is 0
  if (i.length < 4 && i[0] === 0 && i.some((x) => x > 0)) i = i.slice(1);
  const age = a.rel ? Math.max(0, today - Math.floor(Date.parse(a.rel) / DAY)) : null;
  const upd = a.upd ? Math.floor(Date.parse(a.upd) / DAY) : null;
  // a release date after the latest update, or a young app with very many ratings: not to be trusted (as in build.mjs)
  const ro = age != null && !(upd != null && today - upd > age + 1) && !((a.r || 0) > 100000 && age < 60);
  let d = null;
  let e;
  // the first days: 0 may only mean that Google has not updated the count since the first check
  if (i.length && (i.length >= 3 || i.some((x) => x > 0))) d = Math.round(mean(i.slice(-3)));
  else if (ro && age <= EST_DAYS && a.n != null) {
    d = Math.round(a.n / Math.max(1, age));
    e = 1;
  }
  const w = i.length >= 7 ? Math.round(mean(i.slice(-7))) : null;
  const before = i.length >= 14 ? mean(i.slice(-14, -7)) : 0;
  return { d, e, w, gr: w != null && before >= 10 ? Math.round((w / before - 1) * 100) / 100 : null, age, ro };
}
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
// Shard of an app's details file (the page computes the same: mShard).
export function shardOf(id, n = 256) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % n).toString(16).padStart(2, '0');
}

// state -> { files: Map(name -> object) }; state.top / state.prev keep the lists of the latest day and the day before.
// geo = config.json "geo" (country sizes M, curve b).
export function buildMarket(state, cfg, geo, { version = String(Date.now()) } = {}) {
  const latest = state.days.at(-1);
  if (!latest) throw new Error('no check yet');
  const [today, at] = latest;
  const G = geo;
  const P = geo.params;
  const lists = Object.fromEntries(cfg.countries.filter((cc) => state.lists[cc]).map((cc) => [cc, state.lists[cc]]));
  const ccs = Object.keys(lists);
  const N = new Map(Object.entries(state.apps).map(([id, a]) => [id, numbersOf(a, today)]));
  const ready = [...N.values()].filter((x) => x.d != null && !x.e).length >= 0.3 * N.size; // daily numbers are in
  const files = new Map();
  const keys = {}; // list key -> [appId, …]
  const shard = new Map();
  const count = {};
  for (const k of ['a', 'g']) {
    const R = { f: ranksOf(lists, `${k}f`), n: ranksOf(lists, `${k}n`), m: ranksOf(lists, `${k}m`) };
    const ids = Object.keys(state.apps).filter((id) => (state.apps[id].gm ? 'g' : 'a') === k || R.f.has(id));
    count[k] = ids.length;
    // chart strength over all countries, and each country's share of an app's installs
    const strong = (r) => Object.entries(r || {}).reduce((s, [cc, p]) => s + (G.M[cc] || 0) * p ** -P.b, 0);
    const shares = new Map();
    const shareOf = (id) => {
      if (!shares.has(id)) {
        // from its Top free places; an app in no Top free chart: from its Top new free or Movers places
        const pos = R.f.get(id) || R.n.get(id) || R.m.get(id) || {};
        const { w } = chartPart([{ pos, fail: cfg.countries.filter((cc) => !lists[cc]) }], G, P);
        const all = Object.values(w).reduce((s, x) => s + x, 0);
        shares.set(id, Object.fromEntries(Object.entries(w).map(([c, x]) => [c, x / all])));
      }
      return shares.get(id);
    };
    const by = (f) => (x, y) => f(y) - f(x) || (state.apps[y].n || 0) - (state.apps[x].n || 0);
    const inst = (id) => N.get(id)?.d ?? -1;
    const known = (list) => (list || []).filter((id) => state.apps[id]);
    const L = {
      ww: {
        trend: ready ? ids.filter((id) => inst(id) >= 0).sort(by(inst)) : ids.filter((id) => R.f.has(id)).sort(by((id) => strong(R.f.get(id)))),
        free: [...R.f.keys()].filter((id) => state.apps[id]).sort(by((id) => strong(R.f.get(id)))),
        new: [...R.n.keys()].filter((id) => state.apps[id]).sort(by((id) => strong(R.n.get(id)))),
      },
    };
    for (const cc of ccs) {
      const l = lists[cc];
      const pool = [...new Set([...known(l[`${k}f`]), ...known(l[`${k}n`]), ...known(l[`${k}m`])])];
      const here = (id) => (inst(id) < 0 ? -1 : inst(id) * (shareOf(id)[cc] || 0));
      L[cc] = { trend: ready ? pool.filter((id) => inst(id) >= 0).sort(by(here)) : known(l[`${k}f`]), free: known(l[`${k}f`]), new: known(l[`${k}n`]) };
    }
    const app = (id, cc) => {
      const a = state.apps[id];
      const x = N.get(id);
      const bp = cc && Math.round((shareOf(id)[cc] || 0) * 1e4);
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
        ...(bp ? { c: bp } : {}),
        ...(R.f.has(id) ? { rk: ranksStr(R.f.get(id), 4) + (cc && R.f.get(id)[cc] && !ranksStr(R.f.get(id), 4).split(' ').includes(cc + R.f.get(id)[cc]) ? ` ${cc}${R.f.get(id)[cc]}` : '') } : {}),
        ...(cc && R.n.get(id)?.[cc] ? { nk: R.n.get(id)[cc] } : {}),
      };
    };
    for (const [r, l] of Object.entries(L)) {
      const at0 = new Map();
      const apps = [];
      const out = { r, k };
      for (const [name, full] of Object.entries(l)) {
        const list = full.slice(0, cfg.show);
        keys[`${r}-${k}-${name}`] = list;
        out[name] = {
          i: list.map((id) => {
            if (!at0.has(id)) {
              at0.set(id, apps.length);
              apps.push(app(id, r === 'ww' ? '' : r));
            }
            return at0.get(id);
          }),
        };
      }
      if (r !== 'ww' && lists[r].d !== today) out.old = dateOf(lists[r].d); // this country's charts failed today
      files.set(`${r}-${k}.json`, { ...out, apps });
    }
    // details files
    for (const id of ids) {
      if ((state.apps[id].gm ? 'g' : 'a') !== k) continue;
      const a = state.apps[id];
      const { rk, c, nk, ...x } = app(id, '');
      const sh = R.f.has(id) || R.n.has(id) || R.m.has(id) ? Object.entries(shareOf(id)).filter(([c2]) => G.M[c2]).map(([c2, s]) => [c2, Math.round(s * 1e4)]).filter(([, s]) => s > 0).sort((p, q) => q[1] - p[1]) : [];
      const s = shardOf(id, cfg.shards);
      (shard.get(s) || shard.set(s, {}).get(s))[id] = {
        ...x,
        k,
        ...(R.f.has(id) ? { F: ranksStr(R.f.get(id)) } : {}),
        ...(R.n.has(id) ? { N: ranksStr(R.n.get(id)) } : {}),
        ...(R.m.has(id) ? { M: ranksStr(R.m.get(id)) } : {}),
        ...(sh.length ? { S: sh.map(([c2, s2]) => c2 + s2).join(' ') } : {}),
        since: dateOf(a.d0 ?? a.d),
        ...(a.i.length ? { d0: dateOf(a.d + 1), v: a.i, ...(a.q.length ? { q: a.q } : {}) } : {}),
      };
    }
  }
  // ▲ ▼ against the lists of the day before; for Trending only when both are in the same order (by: daily installs, or
  // the charts before there are daily installs)
  const order = ready ? 'daily' : 'charts';
  if (state.top && state.top.d < today) state.prev = state.top;
  state.top = { d: today, by: order, L: keys };
  const prev = state.prev && state.prev.d < today ? state.prev.L : null;
  for (const [name, f] of files) {
    const base = name.slice(0, -5);
    for (const l of ['trend', 'free', 'new']) {
      const old = prev?.[`${base}-${l}`];
      if (!old?.length || !f[l] || (l === 'trend' && (state.prev.by || 'charts') !== order)) continue;
      const pos = new Map(old.map((id, i) => [id, i]));
      f[l].m = keys[`${base}-${l}`].map((id, i) => (pos.has(id) ? pos.get(id) - i : null));
    }
  }
  for (const [s, o] of shard) files.set(`h/${s}.json`, o);
  files.set('index.json', {
    v: version,
    at,
    d: dateOf(today),
    days: state.days.length,
    by: order,
    cs: ccs.sort((a, b) => (G.M[b] || 0) - (G.M[a] || 0)),
    n: count,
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
export async function saveAll(store, state, files, { concurrency = 8 } = {}) {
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
  //   no option: the day's check, unless it is already done; then the page's files, when they are new or MARKET_BUILD is
  //   "true" (a code push). --force checks again. --local: state and page files in a folder instead of Bunny (tests).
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
  // the time of the check the page shows (null: no Market on the page yet)
  let shown = null;
  try {
    shown = JSON.parse(String((await store.get('index.json')) || 'null'))?.at ?? null;
  } catch {}
  const saved = await loadState(store);
  if (!saved && shown && !force) {
    console.log('::error::The page has a Market, but its saved data (m/state.json.gz and m/bak/) is gone from Bunny Storage. To start again from nothing: Actions, PlayStoreSPY market, Run workflow, with "force".');
    process.exit(1);
  }
  const state = saved || newState();
  const day = dayOf(t0);
  let checked = false;
  if (force || due(state, t0)) {
    const gate = makeGate({ n: 1, gapMs: M.gapMs, pauses: 2, pauseMs: 60e3 });
    try {
      const r = await checkMarket({ net: marketNet(), gate, state, cfg: M, now: t0 });
      checked = true;
      console.log(`Market check of ${dateOf(r.day)}: ${r.got} of ${r.asked} apps counted, ${gate.req} requests in ${Math.round((Date.now() - t0) / 1000)} s${r.failed.length ? `, no charts from ${r.failed.join(' ')}` : ''}${gate.paused ? `, ${gate.paused} pauses` : ''}.`);
    } catch (e) {
      console.log(`::error::Market not updated: ${e.message}${busy(e) || statusOf(e) === 429 ? ' (Google Play asked to slow down)' : ''}. The page keeps the numbers of the last check; the next run tries again.`);
      process.exit(1);
    }
  } else console.log(`${doneDay(state, day) ? `The check of ${dateOf(day)} is done` : 'No check now (12:00-18:00 UTC: Google is updating the counts)'}; latest check ${new Date(state.days.at(-1)[1]).toISOString()}. Google Play is not asked.`);
  // the page's files: after a check, after a code push, or when the last upload did not get through
  if (!checked && process.env.MARKET_BUILD !== 'true' && shown === state.days.at(-1)[1]) {
    console.log('The page has these numbers already: nothing to do.');
    process.exit(0);
  }
  const { files } = buildMarket(state, M, cfg.geo, { version: String(t0) });
  // a copy in site/m (not in git), for the workflow's artifact and for local use
  fs.rmSync(siteM, { recursive: true, force: true });
  for (const [f, o] of files) {
    fs.mkdirSync(path.dirname(path.join(siteM, f)), { recursive: true });
    fs.writeFileSync(path.join(siteM, f), JSON.stringify(o));
  }
  const up = await saveAll(store, state, files);
  const ix = files.get('index.json');
  console.log(`Saved ${up.files} page files and the state (${(up.stateBytes / 1e6).toFixed(1)} MB, ${Object.keys(state.apps).length} apps, ${ix.days} daily checks; Trending by ${ix.by === 'daily' ? 'daily installs' : 'chart places until the second check'}) in ${Math.round((Date.now() - t0) / 1000)} s.`);
}
