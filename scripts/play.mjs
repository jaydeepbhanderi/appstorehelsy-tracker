// Google Play's own data calls and the counting of installs. Used by the Market's daily job (scripts/market.mjs, in Node) and
// by the panel's Search (cloudflare/search.mjs, a Cloudflare Worker): so nothing here may need Node or a file.
export const DAY = 864e5;
// The day a count belongs to: the UTC date 12 hours before it (Google updates the counts mostly between 12:00 and 17:00 UTC).
export const dayOf = (t) => Math.floor((t - DAY / 2) / DAY);
export const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
// 12:00-18:00 UTC: Google is updating the counts, some apps have the day's update already and others not.
export const updating = (t) => {
  const h = new Date(t).getUTCHours();
  return h >= 12 && h < 18;
};

// ---- Requests

const RPC = (id, page, cc, hl = 'en') => `https://play.google.com/_/PlayStoreUi/data/batchexecute?rpcids=${id}&source-path=${encodeURIComponent(page)}&hl=${hl}&gl=${cc}&authuser=0&rt=c`;
// Answers of a request with several calls: Map call number -> its data (null: Google has nothing for it; codes, a Map: call
// number -> why, 5 = not found).
export function answersOf(text, id, codes = null) {
  const out = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('[[')) continue;
    let rows;
    try {
      rows = JSON.parse(line);
    } catch {
      continue;
    }
    for (const x of rows) {
      if (x?.[0] !== 'wrb.fr' || x[1] !== id) continue;
      out.set(Number(x[6]), x[2] ? JSON.parse(x[2]) : null);
      if (codes && !x[2]) codes.set(Number(x[6]), x[5]?.[0] ?? null);
    }
  }
  return out;
}
// post(id, page, cc, calls, { hl: language, codes: a Map for answersOf }): one request with one or several calls, as Google
// Play's own web page makes them.
export const playPost =
  ({ timeoutMs = 60000, fetch: http = globalThis.fetch } = {}) =>
  async (id, page, cc, calls, { hl = 'en', codes = null } = {}) => {
    const res = await http(RPC(id, page, cc, hl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'f.req=' + encodeURIComponent(JSON.stringify([calls.map((c, i) => [id, c, null, String(i + 1)])])),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return answersOf(await res.text(), id, codes);
  };

// ---- Details of an app (one request can ask for 100 apps)

const at = (o, p) => p.reduce((x, k) => x?.[k], o);
// Google leaves empty fields out: those after the gap are in one object at the end, by number.
const F = { title: 1, released: 11, installs: 14, iap: 20, ads: 49, rating: 52, developer: 69, genre: 80, icon: 96, updated: 146 };
// what the app's own page shows besides (listingOf)
const LF = { rated: 10, text: 73, short: 74, shots: 79, banner: 97, video: 101, version: 141, news: 145 };
export const FIELDS = Object.values(F);
export const LISTING = Object.values(LF);
// Google gives "What's new" only to a call with this mark (without it such a call has no answer at all).
const NEWS = [...Array(22).fill(null), [1]];
export const detailsCall = (id, fields = FIELDS) => JSON.stringify([null, null, [fields], fields.includes(LF.news) ? [NEWS] : null, null, [[id, 7]]]);
function field(a, n) {
  const last = a.at(-1);
  const rest = last && typeof last === 'object' && !Array.isArray(last) ? last : null;
  const v = a[n - 1];
  return v != null && v !== rest ? v : rest?.[n] ?? null;
}
export { field as fieldOf };
const str = (s, max = 200) => (typeof s === 'string' ? s.slice(0, max) : '');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const IMG = 'https://play-lh.googleusercontent.com/';
const pic = (s) => (str(s, 500).startsWith(IMG) ? str(s, 500).slice(IMG.length) : '');
export function detailsOf(d) {
  const a = d?.[1]?.[2];
  if (!Array.isArray(a)) return null;
  const get = (k) => field(a, F[k]);
  const n = num(get('installs')?.[2]);
  const t = str(get('title')?.[0]);
  if (!t) return null;
  const genre = get('genre')?.[0]?.[0];
  const sec = (x) => (num(x) ? new Date(x * 1000).toISOString().slice(0, 10) : null);
  const s = num(get('rating')?.[0]?.[1]);
  return {
    t,
    n,
    dev: str(get('developer')?.[0]),
    g: str(genre?.[0], 60),
    c: str(genre?.[2], 40),
    gm: /^GAME/.test(genre?.[2] || '') ? 1 : 0,
    ic: pic(get('icon')?.[0]?.[3]?.[2]),
    rel: sec(get('released')?.[1]?.[0]),
    upd: sec(get('updated')?.[0]?.[1]?.[0]),
    s: s ? Math.round(s * 10) / 10 : null,
    r: num(get('rating')?.[2]?.[1]) || 0,
    f: (get('iap') ? 1 : 0) + (get('ads') ? 2 : 0),
  };
}
// The number of the developer's account ('' = none): every account has one, also those whose page is by name.
export const accountOf = (d) => {
  const a = d?.[1]?.[2];
  const id = Array.isArray(a) ? field(a, F.developer)?.[2] : null;
  return /^\d{1,24}$/.test(String(id ?? '')) ? String(id) : '';
};
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// Text of a piece of Google's HTML: <br> is a new line, everything else of it is left out.
export const textOf = (html) =>
  String(html ?? '')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e) => {
      if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
// The same without empty lines at its ends and with one at most between paragraphs.
export const plain = (html) => textOf(html).replace(/\n{3,}/g, '\n\n').trim();
// The store listing of a details answer asked with LISTING too: { s: short description, d: description, sh: [[screenshot,
// width, height], ...], fg: feature graphic, vd: YouTube id, ver: version, nw: what is new in it, by its developer ('' =
// nothing written), age: content rating }.
export function listingOf(d) {
  const a = d?.[1]?.[2];
  if (!Array.isArray(a)) return null;
  const get = (k) => field(a, LF[k]);
  const video = (JSON.stringify(get('video') ?? null).match(/"(?:https:\/\/(?:www\.)?youtube\.com\/(?:embed\/|watch\?v=))?([\w-]{11})[?"&]/) || [])[1];
  return {
    s: plain(at(get('short'), [0, 1])).slice(0, 300),
    d: plain(at(get('text'), [0, 1])).slice(0, 9000),
    sh: (Array.isArray(at(get('shots'), [0])) ? at(get('shots'), [0]) : [])
      .map((x) => [pic(x?.[3]?.[2]), num(x?.[2]?.[1]) || 0, num(x?.[2]?.[0]) || 0])
      .filter(([p]) => p)
      .slice(0, 40),
    fg: pic(at(get('banner'), [0, 3, 2])),
    vd: video || '',
    ver: str(at(get('version'), [0, 0, 0]), 40),
    nw: plain(at(get('news'), [1, 1])).slice(0, 3000),
    age: str(at(get('rated'), [0]), 60),
  };
}

// ---- Searches and accounts. A list comes in pieces: the first 50 apps, then up to 100 with a token (Google ends a search
// at about 250 apps in one country).

// what is asked about each app of a list (the ids are enough, the details come from the calls above)
const PART = [96, 27, 4, 8, 57, 30, 110, 79, 11, 16, 49, 1, 3, 9, 12, 104, 55, 56, 51, 10, 34, 77];
const ACCOUNT = [108, 72, 100, 27, 177, 183, 222, 8, 57, 169, 11, 184, 16, 1, 139, 152, 194, 165, 68, 163, 211, 9, 71, 176, 195, 12, 64, 151, 320, 150, 148, 113, 104, 55, 56, 145, 32, 34, 10, 122];
const SHORT = [1, 3, 9, 12];
export const APP = /^(?=.{3,150}$)[A-Za-z]\w*(\.\w+)+$/;
const TOKEN = /^[\w-]{60,}$/;
// [request id, page, call] of a list's first piece
export const searchCall = (q) => ['lGYRle', '/store/search', JSON.stringify([[[], [[10, [10, 50]], true, null, SHORT], [q], 4, [null, 1], null, null, [1], [1]], [1]])];
export const accountCall = (id) => ['MRTdke', '/store/apps/dev', JSON.stringify([null, null, [null, [[1, [50]], null, null, ACCOUNT], null, [id, 8]], null, [1]])];
export const nameCall = (name) => ['IRWBmd', '/store/apps/developer', JSON.stringify([[null, [[10, [10, 50]], true, null, PART], [`pub:${name}`], 4], [1]])];
export const nextCall = (token) => ['qnKhOb', '/store/apps', JSON.stringify([[null, [[10, [10, 100]], true, null, PART], null, token]])];
// The apps of a piece in Google's order. An app's id is always written ["com.example.app", 7].
function idsOf(d) {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) {
      if (x.length === 2 && x[1] === 7 && typeof x[0] === 'string') out.push(x[0]);
      else for (const y of x) walk(y);
    } else if (x && typeof x === 'object') for (const y of Object.values(x)) walk(y);
  };
  walk(d);
  return [...new Set(out)].filter((id) => APP.test(id));
}
const tokenOf = (...l) => l.find((x) => typeof x === 'string' && TOKEN.test(x)) || null;
export { tokenOf as tokenIn };
// The list of a first call (searchCall, accountCall, nameCall) in one country: up to max appIds. ask = playPost(), or a gate.
export async function listOf(ask, [rpc, page, call], cc, max = 300) {
  const d = (await ask(rpc, page, cc, [call])).get(1);
  let ids = [];
  let token = null;
  for (const s of at(d, [0, 1]) || []) {
    // 22 = a list of apps (searches, accounts by name), 21 = a row of apps (accounts by number)
    const rows = at(s, [22, 0]) || at(s, [21, 0]);
    if (!Array.isArray(rows) || !rows.length) continue;
    // (an app without a plain id at its place: looked for in its part)
    ids.push(...rows.map((x) => [at(x, [0, 0, 0]), at(x, [0, 0])].find((y) => typeof y === 'string' && APP.test(y)) || idsOf(x)[0]));
    token ||= tokenOf(at(s, [22, 1, 3, 1]), at(s, [21, 1, 3, 1]));
  }
  ids = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < 6 && token && ids.length < max; i++) {
    const [r2, p2, c2] = nextCall(token);
    const m = (await ask(r2, p2, cc, [c2])).get(1);
    const g = at(m, [0, 0]) || at(m, [0, 6]);
    const more = (Array.isArray(g?.[0]) ? g[0] : []).map((x) => at(x, [12, 0])).filter((x) => typeof x === 'string' && APP.test(x));
    const had = ids.length;
    ids = [...new Set([...ids, ...more])];
    token = ids.length > had ? tokenOf(at(g, [7, 1])) : null;
  }
  return ids.slice(0, max);
}
// The searches Google Play suggests while these words are typed.
export async function suggestOf(ask, q, cc) {
  const d = (await ask('IJ4APc', '/store/search', cc, [JSON.stringify([[null, [q], [10], [2, 1], 4]])])).get(1);
  return (at(d, [0, 0]) || []).map((x) => str(x?.[0], 80)).filter(Boolean);
}

// ---- Counting the installs. An app's history: { d: day of the first count, i: [installs added on day d+1, d+2, ...], l: day
// of the latest count, n: that count, hi / lo / p: see addCount, q: [[index in i, days], ...] steps shared over several days }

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

// ---- Whole days. Google adds an app's installs of a day to its count about once a day, but not always at the same hour
// (mostly 12:00-17:00 UTC, for some apps and on some days up to 15 hours later), and often in two parts: nearly all of it
// and, hours before or after that, a small rest (0.1-10%). Measured on 18-23 Dec 2026: of the numbers taken from one day
// alone 1 in 15 was the small rest only (Gallery Go: 43,566 instead of 1,006,881) and 1 in 12 held two days.

const mean = (x) => x.reduce((s, n) => s + n, 0) / x.length;
const median = (x) => {
  const s = [...x].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// A day under this share of the app's usual day holds only a part of its installs.
const LITTLE = 0.3;
// n installs over k days, whole numbers (the last days get the odd ones).
const spread = (n, k) => Array.from({ length: k }, (_, z) => Math.floor(n / k) + (z >= k - (n % k) ? 1 : 0));

// The days as the page shows them. v: installs of each day (null: no update from Google that day), steps: [[index, days],
// ...] steps shared over several days already, off: indexes of days that stay as they are (the app was not on Google Play).
// - A day with a small part (or none) and one with two days' installs, next to each other or with usual days between them:
//   those days share their installs evenly.
// - The latest day with a small part: Google has not added its installs yet. It is left out, its few installs go to the day
//   before. (Two small days in a row are a real fall: they stay.) The same when a step over several days turns out to hold
//   a day less than the time it took.
// - The first day with a small part (counting began between the two parts): left out.
// -> { v, from: days left out at the start, steps: [[index, days], ...] of the days that share a step, old ones and new }.
export function evenDays(v, steps = [], off = []) {
  const x = v.map((n) => (Number.isFinite(n) ? n : null));
  let q = (steps || []).map(([i, k]) => [i, k]);
  const out = new Set(off);
  const at = (i) => x[i] ?? 0;
  const usual = (from, to) => {
    const y = x.slice(Math.max(0, from), Math.max(0, to)).filter((n) => n != null);
    return y.length ? median(y) : 0;
  };
  const shares = (i) => q.some(([a, k]) => i >= a && i < a + k);
  const small = (i, m) => at(i) < (shares(i) ? 0.75 : LITTLE) * m;
  for (let i = 0; x.length > 2 && i + 1 < x.length; i++) {
    const m = usual(i - 4, i + 5);
    const low = small(i, m);
    if (!m || out.has(i) || !(low || at(i) > 1.3 * m)) continue;
    for (let j = i + 1; j < Math.min(x.length, i + 7) && !out.has(j); j++) {
      if (low ? at(j) > (shares(i) ? 1.3 : 1.5) * m : small(j, m) && at(i) > (shares(j) ? 1.3 : 1.5) * m) {
        // (with all days of the steps it touches)
        let [a, b] = [i, j];
        for (const [s, k] of q) if (s <= b && s + k > a) [a, b] = [Math.min(a, s), Math.max(b, s + k - 1)];
        const k = b - a + 1;
        const sum = x.slice(a, b + 1).reduce((s, y) => s + (y ?? 0), 0);
        if (sum / k > 0.6 * m && sum / k < 1.5 * m) {
          x.splice(a, k, ...spread(sum, k));
          q = [...q.filter(([s, n]) => s + n <= a || s > b), [a, k]].sort((p, r) => p[0] - r[0]);
          i = b;
          break;
        }
      }
      if (at(j) < 0.6 * m || at(j) > 1.5 * m) break;
    }
  }
  // the latest step over k days: does it hold k - 1 days' installs?
  const last = q.find(([a, k]) => a + k === x.length);
  if (last?.[0] > 0) {
    const [a, k] = last;
    const m = usual(a - 5, a);
    const n = x.slice(a).reduce((s, y) => s + (y ?? 0), 0);
    if (m && n / m < k - 0.55 && n / m > k - 1.5) {
      x.splice(a, k, ...spread(n, k - 1));
      q = [...q.filter((y) => y !== last), ...(k > 2 ? [[a, k - 1]] : [])];
    }
  }
  // the latest day
  const e = x.length - 1;
  let p = e - 1;
  while (p >= 0 && x[p] == null) p--;
  const m = p >= 0 ? usual(p - 4, p + 1) : 0;
  if (p >= 0 && !shares(e) && at(e) < LITTLE * m && at(p) >= LITTLE * m) {
    x[p] += at(e);
    x.length = p + 1;
  }
  // the first day
  let from = 0;
  if (x.length > 2 && x[0] != null && !shares(0) && x[0] < LITTLE * usual(1, 6)) {
    from = 1;
    while (x[from] == null) from++;
  }
  return { v: x.slice(from), from, steps: q.map(([a, k]) => [a - from, k]).filter(([a, k]) => a >= 0 && a + k <= x.length - from).sort((a, b) => a[0] - b[0]) };
}
// Installs a day now, from evenDays: { v: the average of the last 3 days that have a number, n: how many they are } (null:
// none). Only two days counted, the first with a small part: the second holds one day or two, so something in between.
export function rateOf({ v, from }) {
  const y = v.filter((n) => n != null).slice(-3);
  if (!y.length) return null;
  if (y.length === 2 && !from && y[0] < LITTLE * y[1]) return { v: (y[0] + y[1]) / 1.5, n: 2 };
  return { v: mean(y), n: y.length };
}
// Installs a day on average since release. age: days on Google Play (not known or doubtful: taken as 2000).
const average = (installs, age) => (installs || 0) / Math.max(1, age ?? 2000);
// Is n installs far too little for a day of this app, by that average?
export const farUnder = (n, installs, age) => n < 0.1 * average(installs, age);

const EST_DAYS = 60;
// Days since release (null: not known), and whether the date can be trusted: not after the latest update, and not a young app
// with very many ratings (as in build.mjs).
function ageOf(a, today) {
  const age = a.rel ? Math.max(0, today - Math.floor(Date.parse(a.rel) / DAY)) : null;
  const upd = a.upd ? Math.floor(Date.parse(a.upd) / DAY) : null;
  return { age, ro: age != null && !(upd != null && today - upd > age + 1) && !((a.r || 0) > 100000 && age < 60) };
}
// Does the app's latest day hold only a small part of its installs (Google has not added the rest yet)? Against its usual
// day before, in its first days also against its average since release. -> { part, first: it has no other day, n: installs a
// day of the latest day, usual: what was to be expected }
export function partOf(a) {
  if (!a.i?.length || !a.p) return { part: false, first: false, n: null, usual: 0 };
  const k = a.l - a.p[0];
  const n = mean(a.i.slice(-k));
  const before = evenDays(a.i.slice(0, -k), (a.q || []).filter(([i]) => i < a.i.length - k)).v.filter((x) => x != null).slice(-5);
  const { age, ro } = ageOf(a, a.l);
  const usual = before.length ? median(before) : 0;
  const part = (before.length > 0 && n < LITTLE * usual) || (before.length < 3 && farUnder(n, a.n, ro ? age : null));
  return { part, first: !before.length, n, usual: before.length < 3 ? Math.max(usual, average(a.n, ro ? age : null)) : usual };
}
// Later the same day such an app is asked for again (when it is about 50 installs a day or more).
export function isLate(a) {
  const { part, usual } = partOf(a);
  return part && usual >= 50;
}
// Its new count on that day -> the app with it, or null: it is taken only when the day's installs have come (several times
// what the day had). An app whose installs really fell keeps its count: a later one has a part of the next day already.
export function lateCount(a, day, n) {
  const b = structuredClone(a);
  addCount(b, day, n);
  return partOf(b).n >= 4 * Math.max(1, partOf(a).n) ? b : null;
}
// Numbers of an app for the page (today = the latest check's day): d = installs a day (e: 1 = estimate), w = 7-day
// average, gr = that average against the 7 days before.
export function numbersOf(a, today) {
  const { age, ro } = ageOf(a, today);
  const { part, first } = partOf(a);
  // (a first day that can be a small part only: no number yet)
  const days = a.l != null && today - a.l <= 2 && !(part && first) ? evenDays(a.i, a.q) : null;
  const i = days?.v || [];
  let d = null;
  let e;
  // the first days: 0 may only mean that Google has not updated the count since the first check
  if (i.length && (i.length >= 3 || i.some((x) => x > 0))) d = Math.round(rateOf(days).v);
  else if (ro && age <= EST_DAYS && a.n != null) {
    d = Math.round(a.n / Math.max(1, age));
    e = 1;
  }
  const w = i.length >= 7 ? Math.round(mean(i.slice(-7))) : null;
  const before = i.length >= 14 ? mean(i.slice(-14, -7)) : 0;
  return { d, e, w, gr: w != null && before >= 10 ? Math.round((w / before - 1) * 100) / 100 : null, age, ro };
}
// Its daily installs for the page's chart: { since: day of the first count, d0: day of v[0], v, q: [[index, days], ...] days
// that share a step }.
export function historyOf(a) {
  const since = dateOf(a.d0 ?? a.d);
  const { part, first } = partOf(a);
  if (!a.i?.length || (part && first)) return { since };
  const { v, from, steps } = evenDays(a.i, a.q);
  return { since, d0: dateOf(a.d + 1 + from), v, ...(steps.length ? { q: steps } : {}) };
}

// ---- The country of the developer's Play Console account. Google Play shows the account's address to everybody ("App
// support" on the app's page): asked for as field 70, and only its country is ever used, nothing else of it is kept.

export const ADDRESS = 70;
export const PRIVACY = 100; // the app's privacy page
let names = null; // country name in lower case -> two-letter code
function nameMap() {
  names = new Map();
  const put = (n, c) => names.set(n.normalize('NFC').toLowerCase(), c);
  const kinds = ['long', 'short'].map((style) => new Intl.DisplayNames('en', { type: 'region', style, fallback: 'none' }));
  for (let i = 0; i < 676; i++) {
    const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
    // (old and other codes of a country, UK, SU and FX, have its name too: only the code in use counts; and what is no country:
    // the EU, the UN, a few islands of another country)
    if (Intl.getCanonicalLocales(`und-${c}`)[0] !== `und-${c}` || /^(AC|CQ|EA|EU|EZ|QO|TA|UN|XA|XB|ZZ)$/.test(c)) continue;
    for (const k of kinds) if (k.of(c)) put(k.of(c), c.toLowerCase());
  }
  // names Google writes in another way
  const more = { Turkey: 'tr', Palestine: 'ps', Macau: 'mo', Macao: 'mo', 'Hong Kong': 'hk', Myanmar: 'mm', Polska: 'pl', 'Ivory Coast': 'ci', Swaziland: 'sz', Macedonia: 'mk', 'Czech Republic': 'cz' };
  for (const [n, c] of Object.entries(more)) put(n, c);
}
// All names with their codes (Map), for the check that each has a flag picture (scripts/page.test.mjs).
export function countryNames() {
  if (!names) nameMap();
  return names;
}
// The two-letter code of an address's country ('' = not clear: never a guess). Google writes the country as the last line.
export function countryOf(address) {
  const lines = String(address ?? '')
    .normalize('NFC')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
  if (!lines.length) return '';
  if (!names) nameMap();
  const last = lines.at(-1);
  const byName = names.get(last.toLowerCase());
  if (byName) return byName;
  if (/^Singapore \d{6}$/.test(last)) return 'sg';
  if (/(^|, )Taiwan \d{3,6}$/.test(last)) return 'tw';
  // Russia, Ukraine, China: the postcode comes after the country
  const before = names.get((lines.at(-2) || '').toLowerCase());
  if (before && /\d/.test(last)) return before;
  // China and South Korea in their own way: the country comes first
  if (/^中国/.test(lines[0])) return 'cn';
  if (/^대한민국/.test(lines[0])) return 'kr';
  return '';
}
// Of a details answer asked with ADDRESS too.
export const devCountryOf = (d) => {
  const a = d?.[1]?.[2];
  return Array.isArray(a) ? countryOf(field(a, ADDRESS)?.[4]?.[2]?.[0]) : '';
};
// Of the same answer, for the marketing sources of one app (cloudflare/ads.mjs): the legal name behind the developer's account and
// the developer's website, both as Google Play shows them on the app's page. Nothing in this repository keeps them.
export const behindOf = (d) => {
  const a = d?.[1]?.[2];
  const f = Array.isArray(a) ? field(a, ADDRESS) : null;
  const web = str(at(f, [0, 5, 2]), 300);
  return { legal: str(at(f, [4, 0]), 120).trim(), web: /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(web) ? web : '' };
};
// The same, asked with PRIVACY too: { pp: its privacy page, mh: what stands behind the @ of the developer's e-mail addresses (nothing else of them) }
export const pagesOf = (d) => {
  const a = d?.[1]?.[2];
  if (!Array.isArray(a)) return { pp: '', mh: [] };
  const pp = str(at(field(a, PRIVACY), [0, 5, 2]), 300);
  const f = field(a, ADDRESS);
  const mh = [at(f, [1, 0]), at(f, [4, 1, 0])].map((x) => /@([a-z0-9-]+(?:\.[a-z0-9-]+)+)\s*$/i.exec(str(x, 200))?.[1].toLowerCase()).filter(Boolean);
  return { pp: /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(pp) ? pp : '', mh: [...new Set(mh)] };
};
// Only that, for many apps at once: the fields to ask for, and of such an answer { acc, dev, legal, web, pp, mh }
export const MAKER = [F.title, F.developer, ADDRESS, PRIVACY];
export const makerOf = (d) => ({ acc: accountOf(d), dev: detailsOf(d)?.dev || '', ...behindOf(d), ...pagesOf(d) });

// ---- "Events & offers" that an app shows on its page now (one request can ask for 10 apps)

export const eventsCall = (id) => JSON.stringify([[null, [[3, [10]], null, null, [184]], [id, 7]]]);
// -> [{ id, t: title, w: when, in Google's words ("Ends in 6 days"), ic: picture }]
export function eventsOf(d) {
  const out = new Map();
  const walk = (x, deep) => {
    if (!x || typeof x !== 'object' || deep > 10) return;
    const id = /\/eventdetails\/(\d{1,24})/.exec(typeof at(x, [7, 4, 2]) === 'string' ? x[7][4][2] : '')?.[1];
    if (!id) for (const y of Object.values(x)) walk(y, deep + 1);
    else if (!out.has(id)) out.set(id, { id, t: plain(at(x, [2, 1])).slice(0, 200), w: plain(typeof x[6] === 'string' ? x[6] : '').slice(0, 80), ic: pic(at(x, [4, 3, 2])) });
  };
  walk(d, 0);
  return [...out.values()].filter((x) => x.t).slice(0, 20);
}
