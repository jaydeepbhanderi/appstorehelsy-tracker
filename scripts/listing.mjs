// Store listings: what each followed app's Google Play page shows, country by country (data/listings.json), and the
// site/l/<appId>.json files of the details page with a conclusion written by rules (no AI).
// - Daily (no extra request): the app pages the tracker already fetches (collect.mjs, quick.mjs) go through
//   pageWithListing, which keeps the raw HTML; listingOf reads the listing from it and recordSnap stores it under the
//   country that answered (hl=en).
// - Sweep (extra requests, rotating, sweep()): per due app gl=zz&hl=gsw (the main listing in its default language:
//   Google never machine-translates gsw), gl=zz&hl=en when that default is not en-US, then hl=en in each listing
//   country. The details token says which listing a country gets: listing id "0" = the main listing, any other id = a
//   custom store listing (the same id in several countries = one custom listing for all of them). Google answers
//   gl=zz (no country) with the page of the country the request comes from: from GitHub's machines the US page. When
//   that is not the main listing (a custom listing for the US, or no US page), hl=gsw in a country that showed the
//   main listing gives its default language.
// - Icons: a new icon URL is sometimes the same picture uploaded again; iconCheck compares small PNGs pixel by pixel.
// Only country-targeted custom listings can be seen from outside (not ads, search keywords, special links, lapsed
// users or A/B tests): the conclusion is always about the checked countries only.
// Play text (titles, short descriptions) is untrusted: stored and shown as plain text only (the page escapes it),
// never followed. The full description is never stored: only a hash and its length.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { busy, isNotFound, makeGate, statusOf } from './discover.mjs';

export const DAY = 864e5;
export const IMG_HOST = 'https://play-lh.googleusercontent.com/';
// config.json "listing" (any key missing: this value)
export const LISTING_DEFAULTS = Object.freeze({
  countries: Object.freeze(['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg']),
  maxCountries: 16,
  everyDays: 7,
  slowEveryDays: 21,
  fastMinDaily: 1000,
  perRun: 1000,
  maxMinutes: 8,
  quickPerRun: 200,
  quickMaxMinutes: 2,
  gapMs: 350,
  historyKeep: 60,
  iconChecks: 30,
});
const MAX_SHOTS = 60; // screenshots kept per variant
const HIST_VARIANTS = 10; // the newest history entries whose variants are kept
const PAGE_HISTORY = 30; // rows of the page's change list
const MAX_TRIES = 3; // icon pixel checks that could not compare
const TOKEN_MAX = 4096; // details token (base64) is about 240 characters
const PB_MAX_FIELDS = 200;
const ID_RE = /^[A-Za-z0-9_.]{1,200}$/;
const CC_RE = /^[a-z]{2}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOC_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9_\-/]{0,400}$/;
const LID_RE = /^\d{1,20}$/;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const okId = (id) => typeof id === 'string' && ID_RE.test(id);
const okCc = (cc) => cc === 'zz' || (typeof cc === 'string' && CC_RE.test(cc));
const okDay = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(d));
const okLoc = (s) => typeof s === 'string' && s.length <= 24 && LOC_RE.test(s);
const okPath = (p) => typeof p === 'string' && PATH_RE.test(p);
const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
// a[k1][k2]... through arrays only (a string is never indexed by accident)
const at = (x, ...path) => {
  for (const k of path) {
    if (!Array.isArray(x)) return undefined;
    x = x[k];
  }
  return x;
};
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

// The listing block of the config (or the whole config.json), every key checked, defaults for the rest.
export function listingCfg(cfg) {
  const c = isObj(cfg?.listing) ? cfg.listing : isObj(cfg) ? cfg : {};
  const out = { ...LISTING_DEFAULTS };
  for (const [k, v] of Object.entries(LISTING_DEFAULTS)) {
    if (k === 'countries') {
      if (Array.isArray(c.countries)) out.countries = [...new Set(c.countries.filter((x) => typeof x === 'string' && CC_RE.test(x)))];
    } else if (Number.isFinite(c[k]) && c[k] >= 0) out[k] = c[k];
    else out[k] = v;
  }
  return out;
}

// ---------- Reading a details page

// Parsed data of one AF_initDataCallback block (the regexes of google-play-scraper's scriptData.parse; the last
// block with that key wins, as there) or null.
export function dsOf(html, key) {
  if (typeof html !== 'string' || typeof key !== 'string') return null;
  let out = null;
  for (const m of html.match(/>AF_initDataCallback[\s\S]*?<\/script/g) || []) {
    if (m.match(/(ds:.*?)'/)?.[1] !== key) continue;
    const v = m.match(/data:([\s\S]*?), sideChannel: {}}\);<\//);
    if (!v) continue;
    try {
      out = JSON.parse(v[1]);
    } catch {}
  }
  return out;
}

// Protocol buffer reading for the details token: the [field, value] pairs of one message, null when malformed.
function pbVarint(b, p) {
  let x = 0n;
  for (let i = 0; i < 10; i++) {
    if (p >= b.length) return null;
    const c = b[p++];
    x |= BigInt(c & 127) << BigInt(7 * i);
    if (c < 128) return [x, p];
  }
  return null;
}
function pbFields(b) {
  if (!Buffer.isBuffer(b)) return null;
  const out = [];
  let p = 0;
  while (p < b.length) {
    if (out.length >= PB_MAX_FIELDS) return null;
    const k = pbVarint(b, p);
    if (!k) return null;
    p = k[1];
    const f = Number(k[0] >> 3n);
    const wt = Number(k[0] & 7n);
    if (f < 1) return null;
    if (wt === 0) {
      const v = pbVarint(b, p);
      if (!v) return null;
      out.push([f, v[0]]);
      p = v[1];
    } else if (wt === 2) {
      const l = pbVarint(b, p);
      if (!l || l[0] > BigInt(b.length - l[1])) return null;
      p = l[1];
      out.push([f, b.subarray(p, p + Number(l[0]))]);
      p += Number(l[0]);
    } else if (wt === 1 || wt === 5) {
      const n = wt === 1 ? 8 : 4;
      if (p + n > b.length) return null;
      out.push([f, b.subarray(p, p + n)]);
      p += n;
    } else return null; // groups and unknown wire types
  }
  return out;
}
const pbGet = (b, f) => pbFields(b)?.find((x) => x[0] === f)?.[1];

// Details token ds:5[1][2][91][0][0] (base64 protocol buffer): field 2 -> 16 -> 1 = listing id ("0" = the main
// listing), field 16 -> 2 -> 1 = the locale served. Takes a[91] (or the token itself); never throws.
export function tokenOf(a91) {
  const none = { lid: null, loc: null };
  try {
    const t = typeof a91 === 'string' ? a91 : at(a91, 0, 0);
    if (typeof t !== 'string' || !t || t.length > TOKEN_MAX || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(t)) return none;
    const f16 = pbGet(pbGet(Buffer.from(t, 'base64'), 2), 16);
    const fs16 = pbFields(f16);
    if (!fs16) return none;
    // a missing field 1 is its default: 0, the main listing
    const id = fs16.find((x) => x[0] === 1)?.[1];
    const lid = id === undefined ? '0' : typeof id === 'bigint' ? String(id) : null;
    const name = pbGet(fs16.find((x) => x[0] === 2)?.[1], 1);
    const loc = Buffer.isBuffer(name) ? name.toString('latin1') : null;
    return { lid, loc: okLoc(loc) ? loc : null };
  } catch {
    return none;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '\ufffd';
  });
}
// at most n characters (whole code points)
const cut = (s, n) => {
  const a = Array.from(s);
  return a.length > n ? a.slice(0, n).join('') : s;
};
// One line of plain text: control and bidi-override characters removed, white space collapsed; null when empty.
function plain(s, max) {
  if (typeof s !== 'string') return null;
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? cut(t, max) : null;
}
// Short description: HTML-escaped text (tags dropped before the entities are decoded: a "<" in the text is &lt;).
const shortOf = (s) => (typeof s === 'string' ? plain(decodeEntities(s.replace(/<[^>]{0,200}>/g, ' ')), 300) : null);
// The description as text: tags stripped, <br> a line break, entities decoded.
const descText = (html) => decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''));
// Length of the description as text (<br> one character).
const descLen = (html) => Array.from(descText(html)).length;
// Hash of the description's text, white space collapsed: a change of markup only (<br> or <br/>, &quot; or ") on
// Google's side is no "description" change.
const descHash = (html) => sha1(descText(html).replace(/\s+/g, ' ').trim()).slice(0, 10);
// Image URL -> store path (without the host), or null when it is not a plain play-lh path.
export function pathOf(url) {
  if (typeof url !== 'string' || !url.startsWith(IMG_HOST)) return null;
  const p = url.slice(IMG_HOST.length);
  return okPath(p) ? p : null;
}
// Promo video URL (embed, watch or youtu.be form) -> its 11-character YouTube id, or null.
function videoOf(u) {
  if (typeof u !== 'string' || u.length > 500) return null;
  let url;
  try {
    url = new URL(u);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^(?:www|m)\./, '');
  let id = null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.pathname.match(/^\/(?:embed|shorts|v)\/([^/]+)/)?.[1] || (url.pathname === '/watch' ? url.searchParams.get('v') : null);
  } else if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
const okSize = (x) => Number.isInteger(x) && x > 0 && x <= 20000;
// Screenshots: [path, width, height] (the page gives [height, width]); a bad size is kept as 0, 0 (unknown).
function shotsOf(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const x of list) {
    if (out.length >= MAX_SHOTS) break;
    const p = pathOf(at(x, 3, 2));
    if (!p) continue;
    const h = at(x, 2, 0);
    const w = at(x, 2, 1);
    out.push(okSize(w) && okSize(h) ? [p, w, h] : [p, 0, 0]);
  }
  return out;
}

// Listing of a details page (parsed ds:5) or null:
// { lid, loc, mt, t, s, dh, dn, ic, fg, vd, sh } (field notes in DESIGN: listing id and served locale from the token;
// mt = default language of a page Google machine-translated, else null).
export function listingOf(ds5) {
  const a = at(ds5, 1, 2);
  if (!Array.isArray(a)) return null;
  const t = plain(at(a, 0, 0), 200);
  if (!t) return null; // every details page has a title
  const { lid, loc } = tokenOf(a[91]);
  const desc = at(a, 72, 0, 1);
  let mt = null;
  if (Array.isArray(a[12])) {
    const name = at(a, 12, 1);
    mt = langCodeOf(name) || plain(name, 40) || 'und';
  }
  return {
    lid,
    loc,
    mt,
    t,
    s: shortOf(at(a, 73, 0, 1)),
    dh: typeof desc === 'string' ? descHash(desc) : null,
    dn: typeof desc === 'string' ? descLen(desc) : null,
    ic: pathOf(at(a, 95, 0, 3, 2)),
    fg: pathOf(at(a, 96, 0, 3, 2)),
    vd: videoOf(at(a, 100, 0, 0, 3, 2)),
    sh: shotsOf(at(a, 78, 0)),
  };
}

// gplay.app() with the raw page kept: { d: the library's result, unchanged, L: listingOf(the page) or null }.
// The caller's requestOptions are copied, never changed; their own afterResponse hooks still run (first). Errors of
// gplay.app are thrown as they are; a listing that cannot be read never fails the call.
export async function pageWithListing(gplay, { requestOptions, ...opts } = {}) {
  let body = null;
  const keep = (res) => {
    try {
      if (typeof res?.body === 'string') body = res.body;
    } catch {}
    return res;
  };
  const ro = { ...(isObj(requestOptions) ? requestOptions : {}) };
  const before = ro.hooks?.afterResponse;
  ro.hooks = { ...(isObj(ro.hooks) ? ro.hooks : {}), afterResponse: [...(Array.isArray(before) ? before : typeof before === 'function' ? [before] : []), keep] };
  const d = await gplay.app({ ...opts, requestOptions: ro });
  let L = null;
  try {
    if (body) L = listingOf(dsOf(body, 'ds:5'));
  } catch {
    L = null;
  }
  return { d, L };
}

// ---------- Language and country names

// Play's listing locales (Play Console "Manage translations").
export const PLAY_LOCALES = Object.freeze(
  ('af am ar hy-AM az-AZ eu-ES be bn-BD bg my-MM ca zh-HK zh-CN zh-TW hr cs-CZ da-DK nl-NL en-AU en-CA en-IN en-SG en-ZA ' +
    'en-GB en-US et fil fi-FI fr-CA fr-FR gl-ES ka-GE de-DE el-GR gu iw-IL hi-IN hu-HU is-IS id it-IT ja-JP kn-IN kk km-KH ' +
    'ko-KR ky-KG lo-LA lv lt mk-MK ms ms-MY ml-IN mr-IN mn-MN ne-NP no-NO fa fa-AE fa-AF fa-IR pl-PL pt-BR pt-PT pa ro rm ' +
    'ru-RU sr si-LK sk sl es-419 es-ES es-US sw sv-SE ta-IN te-IN th tr-TR uk ur vi zu').split(' '),
);
const LANG_NAMES = new Intl.DisplayNames('en', { type: 'language', languageDisplay: 'standard', fallback: 'none' });
const REGION_NAMES = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const nameKey = (s) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

// English name of a language code ("ja-JP" -> "Japanese (Japan)") or null.
export function langName(code) {
  if (!okLoc(code)) return null;
  try {
    return LANG_NAMES.of(code) || null;
  } catch {
    return null;
  }
}
// English name -> Play locale ("Japanese (Japan)" -> "ja-JP"); the base language as a fallback ("Bangla" or
// "Bangla (India)" -> "bn"); null when unknown.
const CODE_OF = new Map();
for (const c of PLAY_LOCALES) {
  const n = langName(c);
  if (n && !CODE_OF.has(nameKey(n))) CODE_OF.set(nameKey(n), c);
}
for (const c of PLAY_LOCALES) {
  const b = c.split('-')[0];
  const n = langName(b);
  if (n && !CODE_OF.has(nameKey(n))) CODE_OF.set(nameKey(n), b);
}
export function langCodeOf(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) return null;
  const k = nameKey(name);
  return CODE_OF.get(k) || CODE_OF.get(k.replace(/\s*\(.*$/, '')) || null;
}
// A stored language (a code, or the name Google gave when it had no code) as text.
const langText = (x) => langName(x) || (typeof x === 'string' && x ? x : 'another language');

// English country name; "zz" (no country): the page asked without a country (from GitHub's machines, the US page).
export function countryName(cc) {
  if (cc === 'zz') return 'no country';
  if (typeof cc !== 'string' || !CC_RE.test(cc)) return String(cc);
  try {
    return REGION_NAMES.of(cc.toUpperCase()) || cc.toUpperCase();
  } catch {
    return cc.toUpperCase();
  }
}
// "the United States shows ..." (a sentence subject)
const THE = new Set(['us', 'gb', 'ae', 'ph', 'nl', 'do', 'bs', 'gm', 'va', 'mv', 'sc', 'km', 'mh', 'sb', 'cf', 'cd']);
const subjectName = (cc) => (THE.has(cc) ? `the ${countryName(cc)}` : countryName(cc));
const upFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Store (data/listings.json)

// Store: { v: 1, apps: { appId: entry }, same: { "pathA|pathB": 1 same picture | 0 different | [tries, day?] } }
// entry: { sw: last full sweep day, nx: the day that sweep planned the next one, sf: first day a sweep could not
//   finish (an ordinary error), n: the number of the entry's last read (every read of a page takes the next one, so
//   reads of one day keep their order), m: { v, s, q } the main listing as the reads in their order saw it (track), dl:
//   { loc, d, q, t?, s?, c? } default language (t, s: its title and short description, when not en-US; c: the day
//   they last changed), c: { cc: { d, q, lid, v, since } | { d, q, na: 1 } } (q: the read number), v: { vid: variant },
//   h: [change...] newest last }
// variant: { t, s, dh, dn, ic, fg, vd, sh, loc, mt }; change: { d: first day seen, q: the read number that saw it
//   first, c: first country, o?: [the other countries], f: [fields], a: old vid, b: new vid, l: new lid }
export const newStore = () => ({ v: 1, apps: {}, same: {} });
const VKEYS = ['t', 's', 'dh', 'dn', 'ic', 'fg', 'vd', 'sh', 'loc', 'mt'];
// fields in the order of importance (wording, history and page)
export const FIELDS = Object.freeze(['t', 'ic', 'sh', 's', 'fg', 'vd', 'd', 'loc', 'lid']);
const keepOf = (n) => (Number.isFinite(n) && n >= 0 ? Math.floor(n) : LISTING_DEFAULTS.historyKeep);

// The stored form of a snapshot: every field checked again (recordSnap may be given any object).
function variantOf(L) {
  const str = (x, n) => (typeof x === 'string' ? plain(x, n) : null);
  const dim = (x) => (Number.isInteger(x) && x >= 0 && x <= 20000 ? x : 0);
  const shots = Array.isArray(L.sh) ? L.sh.filter((x) => Array.isArray(x) && okPath(x[0])).slice(0, MAX_SHOTS) : [];
  return {
    t: str(L.t, 200),
    s: str(L.s, 300),
    dh: typeof L.dh === 'string' && /^[0-9a-f]{10}$/.test(L.dh) ? L.dh : null,
    dn: Number.isInteger(L.dn) && L.dn >= 0 ? L.dn : null,
    ic: okPath(L.ic) ? L.ic : null,
    fg: okPath(L.fg) ? L.fg : null,
    vd: typeof L.vd === 'string' && /^[A-Za-z0-9_-]{11}$/.test(L.vd) ? L.vd : null,
    sh: shots.map((x) => [x[0], dim(x[1]), dim(x[2])]),
    loc: okLoc(L.loc) ? L.loc : null,
    mt: str(L.mt, 40),
  };
}
// Variant id: 8 hex of sha1 over the content (the same content in two countries is one variant).
export const vidOf = (v) => sha1(JSON.stringify(VKEYS.map((k) => v[k] ?? null))).slice(0, 8);

function entryOf(store, id) {
  store.apps ||= {};
  return (store.apps[id] ||= { c: {}, v: {}, h: [] });
}
const shotPaths = (v) => (Array.isArray(v?.sh) ? v.sh.map((x) => x?.[0]) : []);
const samePaths = (a, b) => {
  const x = shotPaths(a);
  const y = shotPaths(b);
  return x.length === y.length && x.every((p, i) => p === y[i]);
};
// Content fields where two variants differ, in FIELDS order (screenshots by their paths and order).
function diffFields(a, b) {
  const f = [];
  if (a.t !== b.t) f.push('t');
  if (a.ic !== b.ic) f.push('ic');
  if (!samePaths(a, b)) f.push('sh');
  if (a.s !== b.s) f.push('s');
  if (a.fg !== b.fg) f.push('fg');
  if (a.vd !== b.vd) f.push('vd');
  if (a.dh !== b.dh) f.push('d');
  // a language not known on one side (a details token that could not be read) is no difference
  if (a.loc != null && b.loc != null && (a.loc !== b.loc || a.mt !== b.mt)) f.push('loc');
  return f;
}
const icChange = (h) => Array.isArray(h?.f) && h.f.includes('ic');
// No change between two snapshots (diffFields f): no field, or only Google's machine translation of the short
// description moved (both machine-translated), unless `real` (the sweep saw the default language's own text change).
const quietOf = (f, a, b, real) => !f.length || (!real && f.length === 1 && f[0] === 's' && Boolean(a.mt) && Boolean(b.mt));
// A row of the main listing: listing id "0", or zz when its listing id could not be read (taken as the main listing:
// the US page then, from GitHub's machines; listing ids have always been readable so far).
const mainLid = (cc, lid) => lid === '0' || (cc === 'zz' && lid == null);
// The read number of a row or record (0: none, as in a store written by hand).
const qOf = (x) => (Number.isSafeInteger(x?.q) && x.q > 0 ? x.q : 0);
// The entry's next read number.
const nextQ = (e) => (e.n = (Number.isSafeInteger(e.n) && e.n > 0 ? e.n : 0) + 1);
// The main listing tracker (track) when it is whole, else null.
const trackerOf = (e) => (isObj(e?.m) && typeof e.m.v === 'string' && isObj(e.v?.[e.m.v]) && okDay(e.m.s) ? e.m : null);
// Variants `a` and `b` of an entry show the same listing (the same, or only quietly different: quietOf).
const sameShown = (e, a, b) => {
  if (a === b) return true;
  const x = e.v?.[a];
  const y = e.v?.[b];
  return isObj(x) && isObj(y) && quietOf(diffFields(x, y), x, y, false);
};
// Variant `vid` shows the tracked main snapshot t.
const showsTracked = (e, t, vid) => sameShown(e, vid, t.v);
// History capped; variants kept: those of the countries and of the main listing tracker, of the newest HIST_VARIANTS
// history entries and of every icon change (its two icons stay known, so the pixel check's verdict on them still
// counts).
function tidyEntry(e, keep) {
  const n = keepOf(keep);
  if (e.h.length > n) e.h.splice(0, e.h.length - n);
  const used = new Set();
  for (const x of Object.values(e.c)) if (x?.v) used.add(x.v);
  if (isObj(e.m) && typeof e.m.v === 'string') used.add(e.m.v);
  e.h.forEach((h, i) => {
    if (i < e.h.length - HIST_VARIANTS && !icChange(h)) return;
    if (h.a) used.add(h.a);
    if (h.b) used.add(h.b);
  });
  for (const k of Object.keys(e.v)) if (!used.has(k)) delete e.v[k];
}

// The countries of a change record: the first one that saw it (c), then the others (o).
const countriesOf = (h) => [h.c, ...(Array.isArray(h.o) ? h.o : [])];

// One snapshot (listingOf) of app `id` in country `cc` (hl=en; "zz" = no country) seen on `day`. Returns the new change
// records: none on the first sighting, nor when only Google's machine translation of the short description moved
// (both snapshots machine-translated), unless `real` (the sweep saw the default language's own text change). The same
// change seen by the sweep (sweep: true) in another country (the same old and new variant and new listing id as the
// newest such record, which does not name that country yet and is not older than that country's own snapshot: else
// the change came again) joins that record (o, its fields merged), so historyKeep counts changes, not countries (a
// change the sweep saw before the daily page did has two records). A change seen outside the sweep (the daily and
// count pages) always makes its own record, so it makes the app due again (changeDue). Every read takes the entry's
// next read number (q, on the row and on a new record): reads of one day keep their order (changeDue, track). Only
// hl=en listings are kept (another hl: nothing recorded).
export function recordSnap(store, id, cc, L, day, { hl = 'en', keep = LISTING_DEFAULTS.historyKeep, real = false, sweep = false } = {}) {
  if (hl !== 'en' || !isObj(store) || !okId(id) || !okCc(cc) || !isObj(L) || !okDay(day)) return [];
  const e = entryOf(store, id);
  const v = variantOf(L);
  const vid = vidOf(v);
  let lid = typeof L.lid === 'string' && LID_RE.test(L.lid) ? L.lid : null;
  const prev = e.c[cc];
  const old = prev && !prev.na && prev.v ? e.v[prev.v] : null;
  // a snapshot the entry has not seen before (a language not read, or only a new machine translation, is no difference)
  const fresh = !Object.values(e.v).some((x) => isObj(x) && quietOf(diffFields(x, v), x, v, real));
  e.v[vid] ||= v;
  const q = nextQ(e);
  const out = [];
  if (!old) e.c[cc] = { d: day, q, lid, v: vid, since: day };
  else {
    // a token that could not be read this time keeps the listing id known for the same content
    if (lid === null && prev.v === vid) lid = prev.lid ?? null;
    const f = prev.v === vid ? [] : diffFields(old, v);
    if (prev.lid != null && lid != null && prev.lid !== lid) f.push('lid');
    if (quietOf(f, old, v, real)) e.c[cc] = { d: day, q, lid, v: vid, since: prev.since || day };
    else {
      // only the sweep joins: a page outside it may come after the sweep saw the change elsewhere, and changeDue reads
      // a record's first day and read number only. A record older than this country's own snapshot is an earlier time
      // the same change came (the listing went back since).
      const older = (h) => okDay(prev.since) && okDay(h.d) && h.d < prev.since;
      const same = sweep ? e.h.findLast((h) => isObj(h) && h.a === prev.v && h.b === vid && (h.l ?? null) === lid && !older(h)) : null;
      if (same && Array.isArray(same.f) && !countriesOf(same).includes(cc)) {
        same.o = [...(Array.isArray(same.o) ? same.o : []), cc];
        same.f = FIELDS.filter((x) => same.f.includes(x) || f.includes(x));
      } else {
        const rec = { d: day, q, c: cc, f, a: prev.v, b: vid, l: lid };
        e.h.push(rec);
        out.push(rec);
      }
      e.c[cc] = { d: day, q, lid, v: vid, since: day };
    }
  }
  track(e, cc, prev, vid, day, { real, fresh });
  tidyEntry(e, keep);
  return out;
}

// The main listing as the reads saw it, in their order: e.m = { v: its snapshot, s: the first day it showed it, q: the
// read number that saw it come }. Only reads of main rows (mainLid) move it. One that shows the tracked snapshot, or
// one that differs from it only quietly (quietOf: no visible field, or a new machine translation), keeps s (and takes
// that snapshot; s becomes that day when the sweep sees the default language's own text change from what the row
// showed). The main listing changed (s: that day) when the read's country showed the tracked snapshot at a read since
// it came (q: an earlier read of the same content may be an earlier time it was the main listing, seen late) and now
// shows another, or when the read shows a snapshot the entry has never seen (fresh: no country can be behind with it).
// Any other read is a country behind the others (Google reaches countries at different times, within hours), new to the
// sweep or back from a custom listing, and changes nothing while another main row read that day or the day before shows
// the tracked snapshot; with none (older reads, or the countries left the sweep or turned custom) the tracker starts
// again from this read (s: that day, as what came before is unknown). A country back on the tracked snapshot from
// another one whose listing id could not be read starts it again at that read (the main listing may have left). The
// first main read starts it.
function track(e, cc, prev, vid, day, { real = false, fresh = false } = {}) {
  const x = e.c[cc];
  if (!mainLid(cc, x.lid ?? null)) return;
  const t = trackerOf(e);
  const q = qOf(x);
  if (!t) {
    e.m = { v: vid, s: day, q };
    return;
  }
  const a = e.v[t.v];
  const b = e.v[vid];
  if (vid === t.v || quietOf(diffFields(a, b), a, b, real)) {
    t.v = vid;
    const was = isObj(prev) && !prev.na && typeof prev.v === 'string' ? prev.v : null;
    // back from another snapshot whose listing id could not be read: the main listing may have left and come back (a
    // later day is still true, an earlier one may not be)
    const unread = cc !== 'zz' && was && prev.lid == null && !showsTracked(e, t, was);
    // the default language's own text changed (real) since this row showed a snapshot taken for the tracked one (only
    // Google's machine translation differed, so an earlier read took the new one quietly): it came no later than today
    const moved = real && was && showsTracked(e, t, was) && diffFields(e.v[was], b).length > 0;
    if (unread || moved) {
      if (day > t.s) t.s = day;
      if (q > qOf(t)) t.q = q;
    }
    return;
  }
  const was = isObj(prev) && !prev.na && typeof prev.v === 'string' && mainLid(cc, prev.lid ?? null) && qOf(prev) >= qOf(t) ? prev.v : null;
  const recent = addDays(day, -1);
  const others = () =>
    Object.entries(e.c).some(([k, y]) => k !== cc && isObj(y) && !y.na && typeof y.v === 'string' && okDay(y.d) && y.d >= recent && mainLid(k, y.lid ?? null) && showsTracked(e, t, y.v));
  if ((was && showsTracked(e, t, was)) || fresh || !others()) e.m = { v: vid, s: day, q };
}

// HTTP 404 for app `id` in country `cc`: not available there. Returns true when that is new.
export function recordNa(store, id, cc, day, { keep } = {}) {
  if (!isObj(store) || !okId(id) || !okCc(cc) || !okDay(day)) return false;
  const e = entryOf(store, id);
  const was = e.c[cc];
  e.c[cc] = { d: day, q: nextQ(e), na: 1 };
  tidyEntry(e, keep);
  return !was?.na;
}

// The gl=zz&hl=gsw snapshot: the main listing in its default language (the served locale). Returns true when the
// default language (or its title / short description) changed. Not the main listing, or no locale: nothing. dl.c: the
// day its title or short description last changed in the same language (the sweep then takes a new machine translation
// of the English page's short description as that change: sweep, recordSnap real).
export function recordDefault(store, id, L, day) {
  if (!isObj(store) || !okId(id) || !isObj(L) || !okDay(day)) return false;
  if (L.lid != null && L.lid !== '0') return false;
  // never expected for gsw: a machine-translated page names its source language, the default
  const loc = L.mt ? (okLoc(L.mt) && L.mt !== 'und' ? L.mt : null) : L.loc;
  if (!okLoc(loc)) return false;
  const e = entryOf(store, id);
  const dl = { loc, d: day, q: nextQ(e) };
  if (loc !== 'en-US' && !L.mt) {
    if (L.t) dl.t = L.t;
    if (L.s) dl.s = L.s;
  }
  const was = e.dl;
  const text = Boolean(was) && ((was.t ?? null) !== (dl.t ?? null) || (was.s ?? null) !== (dl.s ?? null));
  if (was?.loc === dl.loc && (text || okDay(was.c))) dl.c = text ? day : was.c;
  e.dl = dl;
  return !was || was.loc !== dl.loc || text;
}

// Missing file: a new store. Unreadable or not a v1 store: null (the caller then skips every listing update and never
// writes the file, so it can be repaired).
export function readListings(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e?.code === 'ENOENT' ? newStore() : null;
  }
  try {
    const s = JSON.parse(text);
    if (s?.v !== 1 || !isObj(s.apps) || (s.same !== undefined && !isObj(s.same))) return null;
    for (const e of Object.values(s.apps)) {
      if (!isObj(e)) return null;
      e.c ??= {};
      e.v ??= {};
      e.h ??= [];
      if (!isObj(e.c) || !isObj(e.v) || !Array.isArray(e.h)) return null;
      if (Object.values(e.c).some((x) => !isObj(x)) || Object.values(e.v).some((x) => !isObj(x)) || e.h.some((x) => !isObj(x))) return null;
    }
    s.same ??= {};
    return s;
  } catch {
    return null;
  }
}

// Fixed key order (the file is committed by every run: the same store always gives the same text).
const pick = (o, keys) => {
  const out = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
};
const sortedMap = (o, fn) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, fn(o[k])]));
function canonEntry(e) {
  const out = {};
  if (e.sw) out.sw = e.sw;
  if (okDay(e.nx)) out.nx = e.nx;
  if (okDay(e.sf)) out.sf = e.sf;
  if (qOf({ q: e.n })) out.n = e.n;
  if (isObj(e.m) && typeof e.m.v === 'string' && okDay(e.m.s)) out.m = qOf(e.m) ? { v: e.m.v, s: e.m.s, q: e.m.q } : { v: e.m.v, s: e.m.s };
  if (e.dl) out.dl = pick(e.dl, ['loc', 'd', 'q', 't', 's', 'c']);
  else if (okDay(e.dk)) out.dk = e.dk;
  const withQ = (x, r) => (qOf(x) ? { d: r.d, q: x.q, ...r } : r);
  out.c = sortedMap(e.c || {}, (x) => withQ(x, x.na ? { d: x.d, na: 1 } : { d: x.d, lid: x.lid ?? null, v: x.v ?? null, since: x.since ?? x.d }));
  out.v = sortedMap(e.v || {}, (v) => Object.fromEntries(VKEYS.map((k) => [k, v[k] ?? (k === 'sh' ? [] : null)])));
  out.h = (e.h || []).map((h) => {
    const r = withQ(h, { d: h.d, c: h.c, f: h.f || [], a: h.a ?? null, b: h.b ?? null, l: h.l ?? null });
    if (Array.isArray(h.o) && h.o.length) r.o = h.o;
    return r;
  });
  return out;
}
// Stable text: one app per line, ids sorted, then one icon pair per line.
export function serializeListings(store) {
  const apps = store?.apps || {};
  const same = store?.same || {};
  const ids = Object.keys(apps).sort();
  const pairs = Object.keys(same).sort();
  const appLines = ids.map((id) => `${JSON.stringify(id)}:${JSON.stringify(canonEntry(apps[id]))}`);
  const pairLines = pairs.map((k) => `${JSON.stringify(k)}:${JSON.stringify(same[k])}`);
  const block = (lines) => (lines.length ? `\n${lines.join(',\n')}\n` : '');
  return `{"v":1,"apps":{${block(appLines)}},"same":{${block(pairLines)}}}\n`;
}
// Writes the store's text (serializeListings) to `file` through a temporary file next to it and a rename: a run
// stopped while writing leaves the old file whole, never half of the new one.
export function writeListings(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// Order of countries: "zz" first, then the config countries, then the rest (alphabetical).
function countryOrder(codes, countries) {
  const rank = new Map(countries.map((cc, i) => [cc, i]));
  const r = (cc) => (cc === 'zz' ? -1 : rank.has(cc) ? rank.get(cc) : countries.length);
  return [...codes].sort((a, b) => r(a) - r(b) || (a < b ? -1 : a > b ? 1 : 0));
}
// The main listing's row: of the main rows (mainLid), the latest read of those showing the tracked main snapshot (track;
// a quiet variant of it counts: a country behind the others never wins); with none (no tracker), the newest snapshot:
// on the same day zz, then the config countries. mainVid: its variant.
function mainRow(e, countries = LISTING_DEFAULTS.countries) {
  const rows = [];
  for (const cc of countryOrder(Object.keys(e.c || {}), countries)) {
    const x = e.c[cc];
    if (isObj(x) && !x.na && typeof x.v === 'string' && isObj(e.v?.[x.v]) && mainLid(cc, x.lid ?? null)) rows.push(x);
  }
  const t = trackerOf(e);
  let best = null;
  if (t) for (const x of rows) if (showsTracked(e, t, x.v) && (!best || qOf(x) > qOf(best))) best = x;
  if (best) return best;
  for (const x of rows) if (!best || x.d > best.d) best = x;
  return best;
}
const mainVid = (e, countries) => mainRow(e, countries)?.v ?? null;
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// Icon pairs worth a pixel check: the main listing's icon against each country's, and old -> new of every icon change
// in the history.
function iconPairs(e) {
  const out = new Set();
  const m = mainVid(e);
  const mi = m ? e.v[m]?.ic : null;
  for (const x of Object.values(e.c || {})) {
    const ic = x?.v ? e.v[x.v]?.ic : null;
    if (mi && ic && ic !== mi) out.add(pairKey(mi, ic));
  }
  for (const h of (e.h || []).filter(icChange)) {
    const a = e.v[h.a]?.ic;
    const b = e.v[h.b]?.ic;
    if (a && b && a !== b) out.add(pairKey(a, b));
  }
  return out;
}

// Drops apps not in keepIds (Set or array; null keeps all), caps every history, prunes unused variants and icon
// pairs. Returns the number of apps dropped.
export function pruneListings(store, keepIds, { keep = LISTING_DEFAULTS.historyKeep } = {}) {
  if (!isObj(store)) return 0;
  const ids = keepIds instanceof Set ? keepIds : Array.isArray(keepIds) ? new Set(keepIds) : null;
  let dropped = 0;
  for (const id of Object.keys(store.apps || {})) {
    if (ids && !ids.has(id)) {
      delete store.apps[id];
      dropped++;
    } else tidyEntry(store.apps[id], keep);
  }
  const used = new Set();
  for (const e of Object.values(store.apps || {})) for (const k of iconPairs(e)) used.add(k);
  store.same ||= {};
  for (const k of Object.keys(store.same)) if (!used.has(k)) delete store.same[k];
  return dropped;
}

// ---------- Sweep (extra requests)

const momOf = (momentum, id) => {
  const m = typeof momentum === 'function' ? momentum(id) : momentum instanceof Map ? momentum.get(id) : momentum?.[id];
  return Number.isFinite(m) ? m : 0;
};
const everyOf = (m, C) => (m >= C.fastMinDaily ? C.everyDays : C.slowEveryDays);
// The day of an app's next sweep as its last sweep planned it (nx, from that sweep's momentum), else (an entry from
// before nx) from its momentum now. The page shows this day: the latest the app is checked again.
const nextSweep = (e, m, C) => (okDay(e.nx) ? e.nx : addDays(e.sw, everyOf(m, C)));
// The day an app is due: the planned day, or earlier when its momentum now asks for a shorter interval (an app that
// grew past fastMinDaily installs a day after its sweep, or that this run's momentum puts above it).
const dueDay = (e, m, C) => {
  const planned = nextSweep(e, m, C);
  const now = addDays(e.sw, everyOf(m, C));
  return now < planned ? now : planned;
};

// The day a listing change makes the app due again, or null: pages asked before it may still show the older listing.
// Seen on a later day than the last full sweep: that day. Seen on the sweep's own day after a country was asked that
// day and still showed the old snapshot (an earlier read number: the daily or count page after the sweep, or a sweep
// finished in a later pass after the change came), or, for a main listing change, after a main row was asked that day
// that shows another snapshot than the new one (one the main listing left: two changes in a day) or, seen in a
// country, after the default language's page was asked that day: the next day (the pages asked that day are not asked
// again the same day: sweepPlan). A sweep that ends on a later day asked every page again: nothing more.
const changeDue = (e, sw) => {
  const rows = Object.entries(isObj(e?.c) ? e.c : {}).filter(([, x]) => isObj(x) && !x.na && x.d === sw && typeof x.v === 'string');
  const dq = isObj(e?.dl) && e.dl.d === sw ? qOf(e.dl) : 0;
  let due = null;
  for (const h of Array.isArray(e?.h) ? e.h : []) {
    if (!isObj(h) || !okDay(h.d)) continue;
    const q = qOf(h);
    const main = mainLid(h.c, h.l ?? null);
    const stale = ([cc, x]) => sameShown(e, x.v, h.a) || (main && mainLid(cc, x.lid ?? null) && !sameShown(e, x.v, h.b));
    const behind = () => rows.some(([cc, x]) => qOf(x) < q && stale([cc, x])) || (dq > 0 && dq < q && h.c !== 'zz' && main);
    const d = h.d > sw ? h.d : h.d === sw && q > 0 && behind() ? addDays(sw, 1) : null;
    if (d && (!due || d < due)) due = d;
  }
  return due;
};

// Apps due for a sweep, in order: those with a listing change seen after their last sweep (changeDue; bigger momentum
// first), then never swept (bigger momentum first), then the most overdue. Due again after everyDays (momentum >=
// fastMinDaily installs a day) or slowEveryDays: on the day the last sweep planned, or sooner when the momentum now
// asks for everyDays. momentum: { id: n }, a Map or a function.
export function sweepDue(store, ids, { momentum, cfg, today } = {}) {
  if (!okDay(today)) return [];
  const C = listingCfg(cfg);
  const due = [];
  for (const id of new Set(ids || [])) {
    if (!okId(id)) continue;
    const m = momOf(momentum, id);
    const e = store?.apps?.[id];
    const sw = e?.sw;
    if (!okDay(sw)) {
      due.push({ id, m, rank: 1, over: 0 });
      continue;
    }
    const cd = changeDue(e, sw);
    if (cd && cd <= today) {
      due.push({ id, m, rank: 0, over: 0 });
      continue;
    }
    const over = daysBetween(dueDay(e, m, C), today);
    if (over >= 0) due.push({ id, m, rank: 2, over });
  }
  due.sort((a, b) => a.rank - b.rank || (a.rank < 2 ? b.m - a.m : b.over - a.over || b.m - a.m) || (a.id < b.id ? -1 : 1));
  return due.map((x) => x.id);
}

// Listing countries of an app: the config countries, then its chart countries (best position first), at most
// maxCountries.
export function listingCountries(app, cfg) {
  const C = listingCfg(cfg);
  const pos = (r) => (Number.isFinite(r) ? r : Number.isFinite(r?.p) ? r.p : Infinity);
  const chart = Object.entries(isObj(app?.ranks) ? app.ranks : {})
    .filter(([cc]) => CC_RE.test(cc))
    .sort((a, b) => pos(a[1]) - pos(b[1]) || (a[0] < b[0] ? -1 : 1))
    .map(([cc]) => cc);
  return [...new Set([...C.countries, ...chart])].slice(0, C.maxCountries);
}

// Requests of one app's sweep, in order: [{ cc, hl, cond? }]. gl=zz&hl=gsw first (skipped when asked today, or when
// the page without a country was "not available" or not the main listing today: the gsw page is the same gl=zz page,
// and recordDefault takes only the main listing); zz/en is conditional (cond: only when the gsw answer was not exactly
// en-US); then hl=en per listing country. Countries fetched today (a listing, or "not available") are skipped.
export function sweepPlan(store, id, app, cfg, today) {
  const e = store?.apps?.[id];
  const doneToday = (cc) => {
    const x = e?.c?.[cc];
    return Boolean(isObj(x) && x.d === today);
  };
  const zz = e?.c?.zz;
  const plan = [];
  if (e?.dl?.d !== today && !(doneToday('zz') && (zz.na || (zz.lid != null && zz.lid !== '0')))) plan.push({ cc: 'zz', hl: 'gsw' });
  if (!doneToday('zz')) plan.push({ cc: 'zz', hl: 'en', cond: true });
  for (const cc of listingCountries(app, cfg)) if (!doneToday(cc)) plan.push({ cc, hl: 'en' });
  return plan;
}

// "Not found" for most of a sweep's answers (more than 70%, and more than 30): Google failing or its pages changed, not apps
// gone from those countries (as gone.mjs tooManyMissing for the app pages; an app missing in most of the checked
// countries is rare). listed: answers with a listing.
const tooManyNa = (na, listed) => na > Math.max(30, 0.7 * (na + listed));

// The sweep: first the apps that need lateStep's page (one page each: swept in full on an earlier run, not due, default
// language never read and not asked yet in this sweep), then the due apps (sweepDue); `workers` apps at a time (2; many with
// the gate of scripts/batch.mjs, which puts their pages into common requests), the pages of one app one after another
// (gapMs apart, cfg.gapMs when not given; each lateStep page too), every page through gate.ask (default: its own gate that
// stops at the first 429/503); after a due app's planned pages, one more (dlStep) when its page without a
// country showed no main listing (a custom listing, or "not found"). fetchPage(appId, cc, hl) resolves to { L } or
// throws like gplay.app (status 404, 429, 503...). A 404 is saved as "not available" after the sweep (never dlStep's or
// lateStep's: they only read the default language), unless most answers were 404 (tooManyNa: the sweep stops, and they
// count as failed pages). Another error, or a page with no listing that can be read, keeps that country's old data and
// the app stays due (sf: the first day of it). sw is set when every planned request answered, or when the sweep could
// not finish on an earlier day too and this run got answers for the app (a page that always fails costs one more day,
// not every run); then countries that are no longer listing countries (and were not fetched today) are dropped, and nx
// is the day of the next sweep. Nothing new starts (not even a try again after an error) after a stop, maxReq requests
// or the deadline (ms). Never throws. Returns { due, apps (swept in full), req, ok, fail, na, dropped (of na, not
// saved: most answers were "not found"), changed (new history entries), stop, zz (planned pages without a country that
// answered: a listing, or "not found"), zzMain (of them, with listing id "0"), late (lateStep pages asked) }.
export async function sweep(store, o = {}) {
  const st = { due: 0, apps: 0, req: 0, ok: 0, fail: 0, na: 0, dropped: 0, changed: 0, stop: null, zz: 0, zzMain: 0, late: 0 };
  try {
    const { ids = [], apps = {}, momentum, cfg, today, fetchPage, log = () => {}, sleep = wait, workers = 2 } = o;
    const maxReq = Number.isFinite(o.maxReq) ? o.maxReq : Infinity;
    const deadline = Number.isFinite(o.deadline) ? o.deadline : Infinity;
    if (!isObj(store) || typeof fetchPage !== 'function' || !okDay(today)) {
      st.stop = 'error: bad arguments';
      return st;
    }
    const C = listingCfg(cfg);
    const gapMs = Number.isFinite(o.gapMs) ? o.gapMs : C.gapMs;
    const gate = o.gate || makeGate({ n: 2, gapMs: C.gapMs, pauses: 0 });
    const keep = C.historyKeep;
    const due = sweepDue(store, ids, { momentum, cfg: C, today });
    st.due = due.length;
    const nas = new Map(); // app -> countries that answered "not found" (saved after the sweep)
    const ends = []; // apps whose planned requests all ran: [id, complete, answered]
    let listed = 0; // answers with a listing
    let burst = false; // tooManyNa stopped the sweep: its "not found" pages stay unsaved (answers on their way too)
    // true when nothing more may start (and why, in st.stop)
    const cut = () => {
      if (st.stop) return true;
      if (gate.stop) st.stop = gate.stop;
      else if (tooManyNa(st.na, listed)) {
        burst = true;
        st.stop = `"not found" for ${st.na} of ${st.na + listed} pages`;
      }
      else if (st.req >= maxReq) st.stop = `request limit (${maxReq})`;
      else if (Date.now() > deadline) st.stop = 'time limit';
      return Boolean(st.stop);
    };
    // After an app's planned pages: the main listing's default language when the page without a country did not give it
    // (zzOff: its gsw answer in this run was a custom listing or "not found"; or its row of today is). Google answers
    // gl=zz with the page of the country the request comes from (from GitHub's machines the US page), so an app with a
    // custom listing for that country, or no page there, never shows its main listing without a country. hl=gsw in the
    // first listing country that showed the main listing today (listing id "0") gives it: gsw is never
    // machine-translated, so the page is the main listing in its default language. null: not needed, or no such
    // country.
    const dlStep = (id, zzOff) => {
      const e = store.apps[id];
      if (!isObj(e) || !isObj(e.c) || e.dl?.d === today) return null;
      const z = e.c.zz;
      if (!zzOff && !(isObj(z) && z.d === today && (z.na || (z.lid != null && z.lid !== '0')))) return null;
      const cc = listingCountries(apps?.[id], C).find((c) => {
        const x = e.c[c];
        return isObj(x) && x.d === today && !x.na && x.lid === '0';
      });
      return cc ? { cc, hl: 'gsw', dl: true } : null;
    };
    // An app swept in full on an earlier run that is not due, whose default language was never read (its gsw page
    // failed or named no language, no country showed the main listing that day, or the sweep ran before dlStep
    // existed): one gsw page, once per sweep (dk: the sweep day it was asked for), without a country when that page
    // showed the main listing, else in the first listing country that showed it (on any day: recordDefault still takes
    // the main listing only). null: not needed, or no such page.
    const lateStep = (id) => {
      const e = store.apps[id];
      if (!isObj(e) || !isObj(e.c) || e.dl || !okDay(e.sw) || e.dk === e.sw) return null;
      const z = e.c.zz;
      if (isObj(z) && !z.na && mainLid('zz', z.lid ?? null)) return { cc: 'zz', hl: 'gsw', dl: true, late: true };
      const cc = listingCountries(apps?.[id], C).find((c) => {
        const x = e.c[c];
        return isObj(x) && !x.na && x.lid === '0';
      });
      return cc ? { cc, hl: 'gsw', dl: true, late: true } : null;
    };
    // late: only lateStep's page (the app is not due), and the app is not marked swept
    const one = async (id, late = false) => {
      const plan = late ? [] : sweepPlan(store, id, apps?.[id], C, today);
      let complete = true;
      let answered = 0; // pages of this app that answered in this run (a listing, or "not available")
      let needEn = true; // zz/en, unless the gsw answer was the en-US main listing
      let zzOff = false; // the gsw page without a country gave no main listing (a custom listing, or "not found")
      let first = true;
      let dlAsked = false; // dlStep was asked (once, after the plan)
      for (let i = 0; ; i++) {
        let step = plan[i];
        if (!step) {
          if (dlAsked) break;
          dlAsked = true;
          step = late ? lateStep(id) : dlStep(id, zzOff);
          if (!step) break;
        }
        if (step.cond && !needEn) continue;
        if (cut()) return;
        if (!first && gapMs) await sleep(gapMs);
        first = false;
        if (cut()) return;
        if (step.late) {
          store.apps[id].dk = store.apps[id].sw;
          st.late++;
        }
        let res;
        let tries = 0;
        st.req++;
        try {
          // gate.ask tries again once on an ordinary error: every try is a request, and none starts after a stop or
          // goes past the limits
          res = await gate.ask(() => {
            if (tries++) {
              if (cut()) throw new Error('no second try: the sweep stopped'); // a message no 404/429 test matches
              st.req++;
            }
            return fetchPage(id, step.cc, step.hl);
          });
        } catch (e) {
          // dlStep and lateStep only read the default language (best effort): a page that fails, "not found" too,
          // never makes its country "not available" (its row stays) and never keeps the app due; the language stays
          // unknown until lateStep's try in a later run, or the next sweep. A stop (this page's 429/503, or another
          // page's while this one was on its way) ends the app's pages as at any page, and lateStep's try is not used.
          if (step.dl) {
            st.fail++;
            if (busy(e) || (gate.stop && !isNotFound(e))) {
              if (step.late) delete store.apps[id].dk;
              st.stop ||= gate.stop || `HTTP ${statusOf(e) || '429/503'}`;
              return;
            }
            continue;
          }
          if (isNotFound(e) && !busy(e)) {
            st.na++;
            if (step.cc === 'zz') st.zz++;
            answered++;
            nas.set(id, [...(nas.get(id) || []), step.cc]);
            if (step.hl === 'gsw') {
              needEn = false; // no page without a country: zz/en says the same
              zzOff = true;
            }
            continue;
          }
          if (busy(e) || gate.stop) {
            st.fail++;
            st.stop ||= gate.stop || `HTTP ${statusOf(e) || '429/503'}`;
            return;
          }
          st.fail++;
          complete = false;
          continue;
        }
        st.ok++;
        const L = isObj(res?.L) ? res.L : null;
        // a page whose listing cannot be read: as a failed page (its country keeps its old row; dlStep: as above)
        if (!L) {
          if (!step.dl) complete = false;
          continue;
        }
        listed++;
        answered++;
        // dlStep: only the default language (recordDefault takes the main listing only); no country row from it
        if (step.dl) {
          recordDefault(store, id, L, today);
          continue;
        }
        if (step.cc === 'zz') st.zz++;
        if (step.cc === 'zz' && L.lid === '0') st.zzMain++;
        if (step.hl === 'gsw') {
          recordDefault(store, id, L, today);
          // a custom listing without a country (as recordDefault, which then takes nothing): dlStep after the plan
          if (L.lid != null && L.lid !== '0') zzOff = true;
          // an en-US default: the hl=en page would be the same listing
          if (!L.mt && L.loc === 'en-US' && L.lid === '0') {
            st.changed += recordSnap(store, id, 'zz', L, today, { keep, sweep: true }).length;
            needEn = false;
          }
        } else {
          // the default language's own title or short description changed after the zz row was last checked: on a
          // main listing that has no English version, the new machine translation of its short description is that
          // change (recordDefault dl.c). The default language is the main listing's: not for a custom listing.
          const was = store.apps[id];
          const custom = typeof L.lid === 'string' && LID_RE.test(L.lid) && L.lid !== '0';
          const real =
            step.cc === 'zz' && !custom && okDay(was?.dl?.c) && !(was.c?.zz && !was.c.zz.na && was.c.zz.d >= was.dl.c);
          st.changed += recordSnap(store, id, step.cc, L, today, { keep, real, sweep: true }).length;
        }
      }
      // a lateStep page was asked: this worker's next app waits the gap too (the lateStep apps come one after another)
      if (late) {
        if (!first && gapMs) await sleep(gapMs);
      } else ends.push([id, complete, answered]);
    };
    const mark = (id, complete, answered) => {
      if (!complete) {
        const was = store.apps[id];
        // a page that keeps failing costs one more day, not every run: on a later day than the first incomplete one
        // the app is swept anyway, when this run got answers (the failed countries keep their old rows). A run with no
        // answer at all for the app (the network, or every page of it failing) marks nothing and writes no empty entry.
        if (!answered) {
          if (isObj(was) && !okDay(was.sf)) was.sf = today;
          return;
        }
        if (!(okDay(was?.sf) && was.sf < today)) {
          entryOf(store, id).sf = today;
          return;
        }
      }
      const e = entryOf(store, id);
      delete e.sf;
      // countries no longer checked (out of the charts, or out of the config) go: the page shows what one sweep saw
      const checked = new Set(['zz', ...listingCountries(apps?.[id], C)]);
      for (const cc of Object.keys(e.c)) if (!checked.has(cc) && e.c[cc]?.d !== today) delete e.c[cc];
      tidyEntry(e, keep);
      e.sw = today;
      e.nx = addDays(today, everyOf(momOf(momentum, id), C));
      st.apps++;
    };
    // first the apps that are not due and need lateStep's page (one page each), then the due apps
    const dueSet = new Set(due);
    const queue = [...new Set(ids || [])].filter((id) => okId(id) && !dueSet.has(id) && lateStep(id)).map((id) => [id, true]);
    for (const id of due) queue.push([id, false]);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(Math.max(1, workers), queue.length) }, async () => {
        while (next < queue.length && !cut()) {
          const [id, late] = queue[next++];
          try {
            await one(id, late);
          } catch (e) {
            st.stop ||= `error: ${String(e?.message || e).slice(0, 120)}`;
            log(`Listing sweep: ${st.stop}`);
          }
        }
      }),
    );
    // "not found" is saved now, unless most answers were "not found" (now, or when the sweep stopped for it): then
    // those pages count as failed
    const drop = burst || tooManyNa(st.na, listed);
    if (drop) {
      st.stop ||= `"not found" for ${st.na} of ${st.na + listed} pages`;
      st.dropped = st.na;
    }
    const ended = new Map(ends.map(([id, complete, answered]) => [id, { complete, answered }]));
    for (const id of new Set([...nas.keys(), ...ended.keys()])) {
      try {
        const n = drop ? nas.get(id)?.length || 0 : 0;
        if (!drop) for (const cc of nas.get(id) || []) recordNa(store, id, cc, today, { keep });
        const x = ended.get(id);
        if (x) mark(id, x.complete && !n, x.answered - n);
      } catch (e) {
        st.stop ||= `error: ${String(e?.message || e).slice(0, 120)}`;
        log(`Listing sweep: ${st.stop}`);
      }
    }
  } catch (e) {
    st.stop ||= `error: ${String(e?.message || e).slice(0, 120)}`;
  }
  return st;
}

// ---------- Icon pixel check

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_MAX_SIDE = 1024;
// Pixels of an 8-bit, non-interlaced PNG (gray, RGB, palette, gray + alpha, RGBA): { w, h, rgba } or null for
// anything else (never throws).
export function pngPixels(buf) {
  try {
    if (!(buf instanceof Uint8Array)) return null;
    const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    if (b.length < 45 || !b.subarray(0, 8).equals(PNG_SIG)) return null;
    let p = 8;
    let w = 0;
    let h = 0;
    let ct = -1;
    let plte = null;
    let trns = null;
    const idat = [];
    while (p + 12 <= b.length) {
      const len = b.readUInt32BE(p);
      const type = b.toString('latin1', p + 4, p + 8);
      if (len > b.length - p - 12) return null;
      const data = b.subarray(p + 8, p + 8 + len);
      if (p === 8 && type !== 'IHDR') return null;
      if (type === 'IHDR') {
        if (len !== 13) return null;
        w = data.readUInt32BE(0);
        h = data.readUInt32BE(4);
        ct = data[9];
        // bit depth 8, compression 0, filter method 0, not interlaced
        if (data[8] !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return null;
        if (!w || !h || w > PNG_MAX_SIDE || h > PNG_MAX_SIDE) return null;
      } else if (type === 'PLTE') plte = data;
      else if (type === 'tRNS') trns = data;
      else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      p += 12 + len;
    }
    const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
    if (!ch || !idat.length || (ct === 3 && (!plte || plte.length % 3))) return null;
    const stride = w * ch;
    const need = h * (stride + 1);
    const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: need + 4096 });
    if (raw.length < need) return null;
    const px = Buffer.alloc(h * stride);
    for (let y = 0; y < h; y++) {
      const ft = raw[y * (stride + 1)];
      if (ft > 4) return null;
      const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      const cur = px.subarray(y * stride, (y + 1) * stride);
      const prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? cur[x - ch] : 0;
        const up = prev ? prev[x] : 0;
        const c = prev && x >= ch ? prev[x - ch] : 0;
        let v = line[x];
        if (ft === 1) v += a;
        else if (ft === 2) v += up;
        else if (ft === 3) v += (a + up) >> 1;
        else if (ft === 4) {
          const q = a + up - c;
          const pa = Math.abs(q - a);
          const pb = Math.abs(q - up);
          const pc = Math.abs(q - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
        }
        cur[x] = v & 255;
      }
    }
    const rgba = Buffer.alloc(w * h * 4);
    const key = (o) => (trns && trns.length >= o + 2 ? (trns[o] << 8) | trns[o + 1] : -1);
    for (let i = 0; i < w * h; i++) {
      let r;
      let g;
      let bl;
      let al = 255;
      if (ct === 0) {
        r = g = bl = px[i];
        if (px[i] === key(0)) al = 0;
      } else if (ct === 2) {
        [r, g, bl] = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
        if (r === key(0) && g === key(2) && bl === key(4)) al = 0;
      } else if (ct === 3) {
        const k = px[i];
        if (k * 3 + 2 >= plte.length) return null;
        [r, g, bl] = [plte[k * 3], plte[k * 3 + 1], plte[k * 3 + 2]];
        if (trns && k < trns.length) al = trns[k];
      } else if (ct === 4) {
        r = g = bl = px[i * 2];
        al = px[i * 2 + 1];
      } else [r, g, bl, al] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]];
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = bl;
      rgba[i * 4 + 3] = al;
    }
    return { w, h, rgba };
  } catch {
    return null;
  }
}

// Same picture? Same size and a mean RGBA difference under 3/255 (colors weighted by their alpha, so invisible
// pixels do not count). null when either picture is missing (could not be compared).
export function samePicture(a, b) {
  if (!a?.rgba || !b?.rgba) return null;
  if (a.w !== b.w || a.h !== b.h || a.rgba.length !== b.rgba.length || a.rgba.length !== a.w * a.h * 4) return false;
  let sum = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const x = a.rgba[i + 3];
    const y = b.rgba[i + 3];
    for (let k = 0; k < 3; k++) sum += Math.abs(a.rgba[i + k] * x - b.rgba[i + k] * y) / 255;
    sum += Math.abs(x - y);
  }
  return sum / a.rgba.length < 3;
}

// Default image fetch of iconCheck: only https://play-lh.googleusercontent.com/<path>=s64-rp, 10 s, at most 256 KB,
// PNG only ("-rp": Google renders it as PNG; plain =s64 gives an icon uploaded as JPEG as JPEG). Resolves to the
// bytes; throws on anything else.
export async function fetchIcon(path, { timeoutMs = 10e3, cap = 256 * 1024 } = {}) {
  if (!okPath(path)) throw new Error('bad image path');
  const res = await fetch(`${IMG_HOST}${path}=s64-rp`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  const stop = async (why) => {
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(why);
  };
  if (!res.ok) return stop(`HTTP ${res.status}`);
  if (!/^image\/png\b/i.test(res.headers.get('content-type') || '')) return stop('not a PNG');
  if (Number(res.headers.get('content-length')) > cap) return stop('too big');
  const parts = [];
  let n = 0;
  for await (const chunk of res.body) {
    n += chunk.length;
    if (n > cap) throw new Error('too big');
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}

// Pixel checks of icon pairs not decided yet (store.same: 1 same, 0 different, [tries, day] could not compare; after
// MAX_TRIES tries, on different days when `today` is given, a pair stays unknown, shown as different). At most `max`
// pairs a run; none started after `until` (ms; a pair not started costs no try). Never throws.
// Returns { pairs, same, diff, fail }.
export async function iconCheck(store, { max = LISTING_DEFAULTS.iconChecks, until = Infinity, today = null, fetchImg = fetchIcon, log = () => {} } = {}) {
  const st = { pairs: 0, same: 0, diff: 0, fail: 0 };
  try {
    store.same ||= {};
    const day = okDay(today) ? today : null;
    const todo = new Set();
    for (const id of Object.keys(store.apps || {}).sort()) {
      for (const k of iconPairs(store.apps[id])) {
        const r = store.same[k];
        if (r === 0 || r === 1 || (Array.isArray(r) && (r[0] >= MAX_TRIES || (day && r[1] === day)))) continue;
        todo.add(k);
      }
    }
    const got = new Map(); // path -> pixels (or null), one download per path and run
    const pixels = async (p) => {
      if (!got.has(p)) {
        let px = null;
        try {
          px = pngPixels(await fetchImg(p));
        } catch {}
        got.set(p, px);
      }
      return got.get(p);
    };
    for (const k of [...todo].slice(0, Math.max(0, max))) {
      if (Date.now() > until) break;
      const [a, b] = k.split('|');
      const same = samePicture(await pixels(a), await pixels(b));
      st.pairs++;
      if (same === null) {
        const r = store.same[k];
        const n = (Array.isArray(r) && Number.isInteger(r[0]) ? r[0] : 0) + 1;
        store.same[k] = day ? [n, day] : [n];
        st.fail++;
      } else {
        store.same[k] = same ? 1 : 0;
        if (same) st.same++;
        else st.diff++;
      }
    }
  } catch (e) {
    log(`Icon check: ${String(e?.message || e).slice(0, 120)}`);
  }
  return st;
}

// ---------- The page file (site/l/<appId>.json) and its conclusion

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMon = (d) => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}`;
const dayMonYear = (d) => `${dayMon(d)} ${d.slice(0, 4)}`;
const byLid = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
const letterOf = (i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26) + 1) : '');
const listText = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
// country names, at most `max` ("A, B and 3 more")
function namesText(ccs, max = 5, name = countryName) {
  const n = ccs.map((cc) => name(cc));
  return n.length > max ? `${n.slice(0, max - 1).join(', ')} and ${n.length - max + 1} more` : listText(n);
}
const quote = (t) => {
  const s = String(t ?? '').replace(/"/g, "'");
  const c = cut(s, 50);
  return `"${c}${c.length < s.length ? '…' : ''}"`;
};
const WORD = { t: 'title', s: 'short description', d: 'description', ic: 'icon', fg: 'feature graphic', vd: 'video', sh: 'screenshots', loc: 'language', lid: 'listing' };

// The site/l file of one app (null when there is nothing to show):
// { id, d, main, dl, dlt, dls, V, C, H, S, next } (DESIGN section 5). momentum (installs a day: a number, or the
// sweepDue forms) picks the sweep interval for `next` when the entry has no nx. gone: the app is no longer on Google
// Play (no more sweeps: no `next`, and no "follow" promise).
export function pageFile(entry, { id, today, cfg, store, momentum, gone = false } = {}) {
  if (!okId(id) || !isObj(entry) || !isObj(entry.c) || !isObj(entry.v)) return null;
  const C = listingCfg(cfg);
  const same = isObj(store?.same) ? store.same : {};
  // the page without a country only when it shows the main listing: Google answers it with the page of the country the
  // request comes from (from GitHub's machines the US page), so its custom listing or "not found" is that country's,
  // which the country's own row shows
  const shown = (cc) => cc !== 'zz' || (!entry.c.zz.na && mainLid('zz', entry.c.zz.lid ?? null));
  const codes = countryOrder(Object.keys(entry.c).filter((cc) => okCc(cc) && isObj(entry.c[cc]) && okDay(entry.c[cc].d) && shown(cc)), C.countries);
  if (!codes.length) return null;
  const V = entry.v;
  const mr = mainRow(entry, C.countries);
  const mainV = mr?.v ?? null;
  const main = mainV ? V[mainV] : null;
  const sinceOf = (x) => (okDay(x.since) ? x.since : x.d);
  // fields that differ from the main listing; an icon the pixel check found to be the same picture does not count
  const sameIcon = (a, b) => Boolean(a && b && a !== b && same[pairKey(a, b)] === 1);
  const diffMain = (v) => diffFields(v, main).filter((f) => f !== 'ic' || !sameIcon(v.ic, main.ic));
  // letters of custom listings: in the order of the country rows (the first country showing one gets A), then the
  // listing ids seen only in the history (by listing id)
  const now = codes.map((cc) => entry.c[cc]).filter((x) => !x.na && x.lid && x.lid !== '0' && V[x.v]);
  const lids = [...new Set(now.map((x) => x.lid))];
  const old = [...new Set((entry.h || []).map((h) => h.l).filter((l) => typeof l === 'string' && l !== '0' && !lids.includes(l)))].sort(byLid);
  const letters = new Map([...lids, ...old].map((l, i) => [l, letterOf(i)]));
  // a listing id that could not be read, on content with no visible difference from the main listing: the main listing
  const kindOf = (lid, vid) => {
    if (lid === '0') return 'M';
    if (lid && letters.has(lid)) return letters.get(lid);
    if (vid && vid === mainV) return 'M';
    return lid == null && main && vid && V[vid] && !diffMain(V[vid]).length ? 'M' : '?';
  };
  // the main listing's snapshot is seen since the day the reads in their order saw it come (the tracker, track: a
  // country behind the others, or one that missed the listing leave and come back, does not move it); without the
  // tracker, since the Main row saw it; with a tracker no main row shows any more (its country answered "not found"
  // or turned custom), not before the tracker's day (the main listing left that snapshot since: a later day is true)
  const t = trackerOf(entry);
  const tracked = Boolean(mr && t && showsTracked(entry, t, mainV));
  const mainSince = !mr ? null : tracked ? t.s : t && t.s > sinceOf(mr) ? t.s : sinceOf(mr);
  const rows = codes.map((cc) => {
    const x = entry.c[cc];
    const own = x.v && V[x.v] ? x.v : null;
    if (x.na) return { c: cc, d: x.d, na: 1 };
    if (!own) return null; // a damaged entry: nothing to show for this country
    const k = kindOf(x.lid ?? null, own);
    // one main listing: every country with listing id "0" (and Main, no country) shows its newest snapshot; Main and
    // the rows shown with it (m) are seen since mainSince, a main row showing it itself since the later of mainSince
    // and the day it saw it (a country that missed the listing leave and come back keeps an older day), any other row
    // since the day it saw its snapshot; each row keeps its own check day
    const m = mainV && own !== mainV && (x.lid === '0' || (cc === 'zz' && k === 'M'));
    const v = m ? mainV : own;
    let since = sinceOf(x);
    if (mainSince && (m || (cc === 'zz' && k === 'M'))) since = mainSince;
    else if (t && own === mainV && mainLid(cc, x.lid ?? null) && since < mainSince) since = mainSince;
    return { c: cc, d: x.d, lid: x.lid ?? null, v, since, k, f: k === 'M' ? [] : main ? diffMain(V[v]) : null };
  }).filter(Boolean);
  if (!rows.length) return null;
  const H = historyRows(entry, { kindOf, sameIcon, codes, mainV });
  const used = new Set(rows.map((r) => r.v).filter(Boolean));
  for (const r of H) {
    if (r.a) used.add(r.a);
    if (r.b) used.add(r.b);
  }
  const outV = {};
  for (const vid of [...used].sort()) {
    const v = V[vid];
    outV[vid] = { t: v.t ?? null, s: v.s ?? null, dn: v.dn ?? null, ic: v.ic ?? null, fg: v.fg ?? null, vd: v.vd ?? null, sh: Array.isArray(v.sh) ? v.sh : [], loc: v.loc ?? null, mt: v.mt ?? null };
  }
  const dlLoc = okLoc(entry.dl?.loc) ? entry.dl.loc : main?.mt && okLoc(main.mt) && main.mt !== 'und' ? main.mt : null;
  const fromGsw = dlLoc && dlLoc === entry.dl?.loc;
  const sw = okDay(entry.sw) ? entry.sw : null;
  const day = okDay(today) ? today : codes.map((cc) => entry.c[cc].d).sort().at(-1);
  let next = null;
  if (sw && !gone) {
    // a change seen since the last sweep makes the app due again (changeDue); else the day the last sweep planned
    // (sweepDue)
    const n = changeDue(entry, sw) ?? nextSweep(entry, typeof momentum === 'number' ? momentum : momOf(momentum, id), C);
    next = n < day ? day : n;
  }
  const file = {
    id,
    d: codes.map((cc) => entry.c[cc].d).sort().at(-1),
    main: mainV,
    dl: dlLoc,
    dlt: fromGsw ? (entry.dl.t ?? null) : null,
    dls: fromGsw ? (entry.dl.s ?? null) : null,
    V: outV,
    C: rows,
    H,
    S: [],
    next,
  };
  file.S = conclusion(file, { today: day, swept: Boolean(sw) || Boolean(gone) });
  return file;
}

// A history record as the page reads it, or null: its variants (null when gone), the fields that changed (an icon the
// pixel check found to be the same picture is no change; none: no visible change) and the kind of its new listing
// (kindOf; a record from before listing ids: the main listing when it ends on the main snapshot).
function changeOf(h, V, { kindOf, sameIcon, mainV }) {
  if (!isObj(h) || !okDay(h.d) || !okCc(h.c) || !Array.isArray(h.f)) return null;
  const a = h.a && V[h.a] ? V[h.a] : null;
  const b = h.b && V[h.b] ? V[h.b] : null;
  const f = FIELDS.filter((x) => h.f.includes(x) && (x !== 'ic' || !a || !b || !sameIcon(a.ic, b.ic)));
  if (!f.length) return null;
  return { a, b, f, k: h.l !== undefined ? kindOf(h.l, h.b) : kindOf(h.b === mainV ? '0' : null, h.b) };
}

// The page's change list: history merged across countries (the same change seen in several countries, on the same or
// different days, is one row at its first date), newest first, at most PAGE_HISTORY rows.
function historyRows(entry, { kindOf, sameIcon, codes, mainV }) {
  const V = entry.v;
  const rank = new Map(codes.map((cc, i) => [cc, i]));
  const rows = [];
  const last = new Map(); // merge key -> its newest row
  for (const h of entry.h || []) {
    const x = changeOf(h, V, { kindOf, sameIcon, mainV });
    if (!x) continue;
    const { a, b, f, k } = x;
    // the page without a country only when its row is shown (else it is another country's page: the US from GitHub,
    // whose own row tells the same change)
    const cs = [...new Set(countriesOf(h).filter((c) => okCc(c) && (c !== 'zz' || rank.has('zz'))))];
    if (!cs.length) continue;
    const key = `${h.a}>${h.b}>${k}`;
    const r = last.get(key);
    // another record of the same change (its countries not in that row yet: else the change came again)
    if (r && !cs.some((c) => r.cs.includes(c))) {
      r.cs.push(...cs);
      if (h.d < r.d) r.d = h.d;
      r.f = FIELDS.filter((x) => r.f.includes(x) || f.includes(x));
      continue;
    }
    const row = { d: h.d, cs, k, f, a: a ? h.a : null, b: b ? h.b : null, n: [a ? shotPaths(a).length : null, b ? shotPaths(b).length : null] };
    last.set(key, row);
    rows.push(row);
  }
  for (const r of rows) r.cs.sort((x, y) => (rank.get(x) ?? 99) - (rank.get(y) ?? 99) || (x < y ? -1 : 1));
  // newest first; on the same day the later record first
  return rows
    .map((r, i) => [r, i])
    .sort((x, y) => (x[0].d < y[0].d ? 1 : x[0].d > y[0].d ? -1 : y[1] - x[1]))
    .slice(0, PAGE_HISTORY)
    .map((x) => x[0]);
}

// Screenshots of a custom listing against the main listing's: [count text, shared text] or a whole phrase.
function shotsText(v, m) {
  const mine = shotPaths(v);
  const theirs = new Set(shotPaths(m));
  const shared = mine.filter((p) => theirs.has(p)).length;
  if (!mine.length) return { all: 'no screenshots' };
  if (shared === mine.length && mine.length === theirs.size) return { all: 'the same screenshots in another order' };
  return { n: `${mine.length} screenshot${mine.length === 1 ? '' : 's'}`, shared: `${shared ? `${shared} shared` : 'none shared'} with the main listing` };
}
// What a custom listing changes against the main listing, as one phrase per field.
function fieldPhrase(f, v, m) {
  if (f === 't') return `new title ${quote(v.t)} (main ${quote(m.t)})`;
  if (f === 'ic') return 'new icon';
  if (f === 'sh') {
    const x = shotsText(v, m);
    return x.all || `${x.n} (${x.shared})`;
  }
  if (f === 's') return 'new short description';
  if (f === 'fg') return v.fg ? (m.fg ? 'new feature graphic' : 'a feature graphic (the main listing has none)') : 'no feature graphic';
  if (f === 'vd') return v.vd ? (m.vd ? 'new video' : 'a video (the main listing has none)') : 'no video';
  if (f === 'd') return 'different description';
  if (f === 'loc') return `in ${langText(v.loc)}`;
  return WORD[f] || f;
}
function onlyPhrase(f, v, m) {
  if (f === 't') return `only the title differs (${quote(v.t)}, main ${quote(m.t)})`;
  if (f === 'sh') {
    const x = shotsText(v, m);
    return `only the screenshots differ (${x.all || `${x.n}, ${x.shared}`})`;
  }
  if (f === 'loc') return `only the language differs (${langText(v.loc)})`;
  if (f === 'fg' || f === 'vd') return `only the ${WORD[f]} differs (${fieldPhrase(f, v, m)})`;
  return `only the ${WORD[f]} differs`;
}

// Conclusion of a page file (pageFile without S): plain English sentences, the most important first, always about
// the checked countries only.
export function conclusion(file, { today, swept = false } = {}) {
  const S = [];
  const V = file?.V || {};
  const rows = (file?.C || []).filter((r) => r.c !== 'zz');
  const avail = rows.filter((r) => !r.na && r.v && V[r.v]);
  const na = rows.filter((r) => r.na);
  const custom = avail.filter((r) => r.k !== 'M');
  const main = file?.main && V[file.main] ? V[file.main] : null;
  const zzMain = (file?.C || []).some((r) => r.c === 'zz' && r.k === 'M');
  const N = avail.length;
  // how many custom listings some rows show: one per letter, each '?' row on its own (as the page's status chip counts)
  const listings = (rs) => new Set(rs.map((r, i) => (r.k === '?' ? `?${i}` : r.k))).size;

  // 1. Which countries get a custom listing (of those where the app is available, when it is not in all)
  const sub = na.length ? ' where the app is available' : '';
  if (!swept && N === 1 && !na.length) {
    const r = avail[0];
    S.push(`Only the ${countryName(r.c)} listing is checked so far (daily); the other countries follow within a few days.`);
    if (r.k === 'M') S.push(`${upFirst(subjectName(r.c))} shows the main listing.`);
  } else if (!N) {
    if (na.length) S.push(`Not available in the ${na.length === 1 ? 'checked country' : `${na.length} checked countries`}.`);
    else if (zzMain) S.push('Only the main listing (seen without a country) is checked so far.');
  } else if (!custom.length) {
    S.push(N === 1 ? `No custom listing in the checked country${sub} (${countryName(avail[0].c)}): it shows the main listing.` : `No custom listing in the ${N} checked countries${sub}: all show the main listing.`);
  } else if (custom.length === N) {
    const where = N === 1 ? `${upFirst(subjectName(avail[0].c))}, the only checked country${sub}, shows a custom listing` : `Every checked country${sub} shows a custom listing`;
    S.push(zzMain ? `${where}; the main listing appears only without a country.` : `${where}.`);
  } else {
    const c = custom.length;
    const rest = N - c === 1 ? 'The other one shows' : `The other ${N - c} show`;
    S.push(`Custom store listing${listings(custom) === 1 ? '' : 's'} in ${c} of ${N} checked countries${sub}: ${namesText(custom.map((r) => r.c), 6)}. ${rest} the main listing.`);
  }
  if (!swept && N && (N > 1 || na.length)) S.push('The first check of all countries is not finished yet; more follow within a few days.');

  // 2. Each custom listing (a group: the countries sharing one listing id); listings with the same content are told
  // together (a cluster), the biggest first
  const rank = new Map((file?.C || []).map((r, i) => [r.c, i]));
  const inOrder = (cs) => [...cs].sort((a, b) => rank.get(a) - rank.get(b));
  const groups = [];
  for (const r of custom) {
    const g = r.k !== '?' ? groups.find((x) => x.k === r.k) : null;
    if (g) g.cs.push(r.c);
    else groups.push({ k: r.k, cs: [r.c], vid: r.v, v: V[r.v], f: r.f });
  }
  const clusters = [];
  for (const g of groups) {
    const c = g.k !== '?' ? clusters.find((x) => x.vid === g.vid && x.k !== '?') : null;
    if (c) {
      c.n++;
      c.cs = inOrder([...c.cs, ...g.cs]);
    } else clusters.push({ ...g, n: 1, cs: [...g.cs] });
  }
  clusters.sort((a, b) => b.cs.length - a.cs.length);
  const label = (c) => {
    if (c.k === '?') return `${countryName(c.cs[0])} (a different listing; its listing id could not be read)`;
    if (c.n > 1) return `${namesText(c.cs, 4)} have ${c.n} custom listings with the same content`;
    return c.cs.length === 1 ? countryName(c.cs[0]) : `${namesText(c.cs, 4)} share one custom listing`;
  };
  // a non-English language is told once, in the language sentence below
  const listed = (c) => c.f.filter((f) => f !== 'loc' || !c.v.loc || /^en\b/.test(c.v.loc));
  const plainOnes = clusters.filter((c) => main && Array.isArray(c.f) && !c.f.length);
  const shown = clusters.filter((c) => !plainOnes.includes(c));
  for (const c of shown.slice(0, 6)) {
    // no main listing to compare with: only who shows which listing (the reason is told once, below)
    if (!main || !Array.isArray(c.f)) S.push(`${c.cs.length === 1 && c.k !== '?' ? `${upFirst(subjectName(c.cs[0]))} shows a custom listing` : label(c)}.`);
    else if (c.f.length === 1) S.push(`${label(c)}: ${onlyPhrase(c.f[0], c.v, main)}.`);
    else S.push(`${label(c)}: ${listed(c).map((f) => fieldPhrase(f, c.v, main)).join(', ')}.`);
  }
  if (shown.length > 6) {
    const more = shown.slice(6).reduce((s, c) => s + c.n, 0);
    S.push(main ? `${more} more custom listing${more === 1 ? ' differs' : 's differ'} too (see All countries).` : `${more} more custom listing${more === 1 ? '' : 's'} (see All countries).`);
  }
  // no current row shows the main listing (the page without a country is the US page from GitHub, see dlStep)
  if (!main && shown.length) S.push('No checked country shows the main listing: nothing to compare with.');
  if (plainOnes.length) {
    const cs = inOrder(plainOnes.flatMap((c) => c.cs));
    const n = plainOnes.reduce((s, c) => s + c.n, 0);
    if (cs.length === 1) S.push(`${countryName(cs[0])}: a custom listing with no visible difference from the main listing.`);
    else if (n === 1) S.push(`${namesText(cs, 4)} share one custom listing with no visible difference from the main listing.`);
    else S.push(`${namesText(cs, 4)} have custom listings with no visible difference from the main listing.`);
  }

  // 3. What the custom listings change most
  const counted = groups.filter((g) => main && Array.isArray(g.f));
  if (counted.length >= 3) {
    const n = counted.length;
    const all = FIELDS.map((f) => [f, counted.filter((g) => g.f.includes(f)).length])
      .filter((x) => x[1] > 0)
      .sort((a, b) => b[1] - a[1]);
    // the three most changed, and every field as often changed as the third
    const top = all.filter((x) => x[1] >= (all[2]?.[1] ?? 0));
    if (top.length) S.push(`Changed most in its custom listings: ${top.map(([f, k]) => `${WORD[f]} (${k} of ${n})`).join(', ')}.`);
  }

  // 4. Languages
  if (file?.dl) {
    const name = langText(file.dl);
    if (main?.mt) S.push(`Main listing default language: ${name}; it has no English version, so English users get Google's translation.`);
    else if (!/^en\b/.test(file.dl) && main && /^en\b/.test(main.loc || '')) S.push(`Main listing default language: ${name}; it also has an English version.`);
    else S.push(`Main listing default language: ${name}.`);
  } else if (N && file?.next) {
    // after a full check (and more to come: not a gone app): not read yet (lateStep asks in a later run, else the next
    // full check), or no checked country shows the main listing
    S.push(main ? 'Main listing default language: not read yet.' : 'Main listing default language: not known.');
  }
  const foreign = custom.filter((r) => V[r.v].loc && !/^en\b/.test(V[r.v].loc));
  if (foreign.length) {
    // one part per language, its countries in row order
    const byLoc = new Map();
    for (const r of foreign) byLoc.set(V[r.v].loc, [...(byLoc.get(V[r.v].loc) || []), r.c]);
    const langs = [...byLoc];
    const more = langs.length - 4;
    const parts = langs.slice(0, 4).map(([loc, cs]) => `${langText(loc)} in ${namesText(cs, 4, subjectName)}`);
    S.push(`Custom listing${listings(foreign) === 1 ? '' : 's'} not in English: ${parts.join('; ')}${more > 0 ? `; and ${more} more language${more === 1 ? '' : 's'}` : ''}.`);
  }

  // 5. Changes over time
  const H = file?.H || [];
  if (okDay(today)) {
    const recent = H.filter((r) => daysBetween(r.d, today) <= 30);
    if (recent.length) {
      const what = (r) => {
        const fs = r.f.filter((f) => f !== 'lid').map((f) => WORD[f]);
        const words = fs.length > 4 ? `${fs.slice(0, 3).join(', ')} and ${fs.length - 3} more` : listText(fs);
        if (!r.f.includes('lid')) return words;
        const sw = r.k === 'M' ? 'back to the main listing' : 'switch to a custom listing';
        return words ? `${sw}: ${words}` : sw;
      };
      // a change of the main listing itself, or of the countries that switched listing
      const where = (r) => (r.k === 'M' && !r.f.includes('lid') ? 'main listing' : namesText(r.cs, 3));
      // the day a change was first seen (a sweep may find it days after it was made)
      S.push(`Changes seen in the last 30 days: ${recent.slice(0, 4).map((r) => `${what(r)} (seen ${dayMon(r.d)}, ${where(r)})`).join(', ')}${recent.length > 4 ? ` and ${recent.length - 4} more` : ''}.`);
    } else {
      const since = H.length ? H[0].d : (file?.C || []).map((r) => r.since).filter(okDay).sort()[0];
      if (since && since < today) S.push(`No listing change seen since ${dayMonYear(since)}.`);
    }
  }

  // 6. Where the app cannot be seen
  if (na.length && N) S.push(na.length === 1 ? `Not available in ${subjectName(na[0].c)}.` : `Not available in ${na.length} checked countries: ${namesText(na.map((r) => r.c), 6)}.`);
  return S;
}
