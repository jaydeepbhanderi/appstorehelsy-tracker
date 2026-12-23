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
// post(id, page, cc, calls): one request with one or several calls, as Google Play's own web page makes them.
export const playPost =
  ({ timeoutMs = 60000, fetch: http = globalThis.fetch } = {}) =>
  async (id, page, cc, calls) => {
    const res = await http(RPC(id, page, cc), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'f.req=' + encodeURIComponent(JSON.stringify([calls.map((c, i) => [id, c, null, String(i + 1)])])),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return answersOf(await res.text(), id);
  };

// ---- Details of an app (one request can ask for 100 apps)

const at = (o, p) => p.reduce((x, k) => x?.[k], o);
// Google leaves empty fields out: those after the gap are in one object at the end, by number.
const F = { title: 1, released: 11, installs: 14, iap: 20, ads: 49, rating: 52, developer: 69, genre: 80, icon: 96, updated: 146 };
// what the app's own page shows besides (listingOf)
const LF = { rated: 10, text: 73, short: 74, shots: 79, banner: 97, video: 101, version: 141 };
export const FIELDS = Object.values(F);
export const LISTING = Object.values(LF);
export const detailsCall = (id, fields = FIELDS) => JSON.stringify([null, null, [fields], null, null, [[id, 7]]]);
function field(a, n) {
  const last = a.at(-1);
  const rest = last && typeof last === 'object' && !Array.isArray(last) ? last : null;
  const v = a[n - 1];
  return v != null && v !== rest ? v : rest?.[n] ?? null;
}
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
// Text of a piece of Google's HTML: <br> and paragraphs are new lines, everything else of it is left out.
export const plain = (html) =>
  String(html ?? '')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e) => {
      if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
// The store listing of a details answer asked with LISTING too: { s: short description, d: description, sh: [[screenshot,
// width, height], ...], fg: feature graphic, vd: YouTube id, ver: version, age: content rating }.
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
const nextCall = (token) => ['qnKhOb', '/store/apps', JSON.stringify([[null, [[10, [10, 100]], true, null, PART], null, token]])];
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

const EST_DAYS = 60;
export const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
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
