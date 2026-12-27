// The panel's Search and account pages: a Cloudflare Worker on the panel's own address (/search*), behind the panel's
// login (Cloudflare Access, checked here again: signedIn in logins.mjs). It asks Google Play while the person waits (one or
// two seconds), keeps every answer 24 hours in tables of its own (D1) and counts the installs of the apps it found once a
// day, so that from the next day on they have exact daily numbers. No AI, no GitHub, no key of any kind.
//
//   GET /search/q.json?q=<words>[&cc=in]   the apps Google Play finds for these words, worldwide (WORLD: the first 250 of
//                         each of four big countries together) or in one country: { q, cc, at: ms when Google was asked, ccs:
//                         [countries asked], apps: [row(), with p: its places "us3 in1"], sug: [searches Google suggests],
//                         old: 1 = Google does not answer now, this is an older list, no: [countries that did not answer] }
//   GET /search/dev.json?id=<account>      all apps of a developer's account: { id, name, at, since: first day of the record
//                         below for this account, apps: [row()], gone: [row() of its apps that left Google Play, the latest
//                         first], old }
//   GET /search/dev.json?app=<app id>      the same for the account an app belongs to
//   GET /search/app.json?id=<app id>       one app: { at, app: row(), h: { since, d0, v: [installs added per day], q: [[index,
//                         days]] steps shared over several days }, ls: its store listing (listingOf in play.mjs; of an app that
//                         left Google Play the last one read, with at: ms when; null: none was read) }
//   GET /search/ads.json?id=<app id>[&new=1]   where and how the app is advertised (ads.mjs): read when somebody opens it, for
//                         that app alone; new = read again now
//   POST /search/read, GET /search/read.json   the button "Get its Google ads" and how far it is (read.mjs)
//   POST /search/many, GET /search/many.json   the page "Ads", the Google ads of many apps and companies (many.mjs). Only the owner takes a company off it
//   GET /search/helper.json   the extension for Chrome that reads those ads at Google (read.mjs helper()), for the page that tells how it is installed: { v: its version,
//                         t: its name in Chrome, d: its folder, n: bytes of the next one }
//   GET /search/helper.zip    the extension itself. It is the owner's own and not in this repository: deploy.py puts it into the table meta
//   All of this is for everybody who is signed in.
//   Errors: { error: a word of ERR }, with its status.
//
// Nothing here says who searched for what: the lists are kept under their words alone, and the program's log has no words.
//
// The timer (every 5 minutes) counts the followed apps once a night (from 00:30 UTC, 06:00 in India: Google has added the
// installs of the day for 9 apps in 10 by then; the others are asked for again every LATE hours until 12:00), up to PER_RUN
// a run, and removes old lists. Its last results are in the table meta.
//
// The record of removed apps. Google Play has no list of them, so the panel keeps its own: no app the program ever saw is
// forgotten. One that Google Play does not show any more (gone) is looked for again the next nights: missing in GONE checks in
// a row, the last time in all COUNTRIES, it counts as removed. It can come back: looked for once a week (after three months
// once a month). An app no list has shown for FOLLOW days is counted once a month only. To know all apps of the developers that
// matter here, the timer reads the accounts of all apps in the panel's topics (TOPICS) by itself, each one once a week.
//
// Set when it is deployed (deploy.py): TEAM, AUD, HOST, OWNER (see logins.mjs), COMPANIES (ads.mjs) and TOOL (read.mjs), which may be missing, and DB, the
// tables:
//   lists { k: "q|<cc|ww>|<words>", "d|<account>" or "i|<app id>", t: ms when Google was asked, v: JSON }
//   apps  { id, seen: ms when a list last had it, due: ms of its next count, v: JSON, details + history (play.mjs addCount) +
//         acc: its account, cc: the country that showed it, and when Google Play does not show it: gone: ms of the first check
//         without it, miss: checks in a row without it (one a day), mt: ms of the latest of them }
//   meta  { k, v: JSON }; k = helper: { v, t, d, n: see helper.json above, z: the zip, base64 }
//   ads   (ads.mjs) { id, seen: ms when somebody last opened it, due: ms when it is read again, t: ms when it was read, site:
//         its developer's website, co: JSON, the names of its companies (only when they are sure), v: JSON, the answer }
//   reads, wants, raws, tried (read.mjs), cos, coads (company.mjs)
import { ads, again } from './ads.mjs';
import { trial as direct } from './direct.mjs';
import { sent, signedIn } from './logins.mjs';
import * as many from './many.mjs';
import { helper, namesOf, start, step, stop, timer, view } from './read.mjs';
import { leads } from './who.mjs';
import { ADDRESS, APP, DAY, FIELDS, LISTING, accountCall, accountOf, addCount, behindOf, dateOf, dayOf, detailsCall, detailsOf, devCountryOf, historyOf, isLate, lateCount, listOf, listingOf, nameCall, numbersOf, playPost, searchCall, suggestOf, trimDays, updating } from '../scripts/play.mjs';

const HOUR = 36e5;
const FRESH = DAY; // a list is asked for again after 24 hours
const KEEP = 3 * DAY; // an older one stays this long, for when Google Play does not answer
const KEEP_APP = 60 * DAY; // the same for an app's page and an account
const FOLLOW = 60; // days an app is counted every night after a list last had it
const GONE = 3; // checks in a row without an app, a day apart: removed
const HISTORY = 365; // days of an app's daily installs kept
const MAX_APPS = 400000; // more: those no list has shown for the longest time are forgotten (never the removed ones)
const MAX_COS = 500; // companies on the page "Ads", the latest ones
const TOPICS = 'https://raw.githubusercontent.com/jaydeepbhanderi/appstorehelsy-tracker/main/data/apps.json';
const READ = 8; // accounts of them a run
const PER_RUN = 1000;
const PER_HOUR = 400; // new lists an hour at most, all people together
const PAUSE = 5 * 60e3; // after Google asked to slow down
const WORLD = ['us', 'in', 'br', 'id'];
// the panel's countries (config.json "countries", CN on the page)
export const COUNTRIES = ['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg', 'pk', 'bd', 'ng', 'sa', 'ru', 'fr', 'it', 'es', 'th', 'kr'];
const ERR = { words: 400, id: 400, country: 400, login: 403, other: 403, owner: 403, none: 404, path: 404, method: 405, soon: 409, many: 429, google: 502, busy: 503 };

const HEAD = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' };
const answer = (o, status = 200) => (o instanceof Response ? o : new Response(JSON.stringify(o), { status, headers: { ...HEAD, 'content-type': 'application/json; charset=utf-8' } }));
const fail = (code, why) => Object.assign(new Error(why || code), { code });
const at = (o, p) => p.reduce((x, k) => x?.[k], o);

// The words of a search as they are asked and kept: small letters, single spaces, no control or direction marks.
export const wordsOf = (s) => {
  const q = [...String(s ?? '').normalize('NFC').replace(/[\s\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').trim().toLowerCase()].slice(0, 80).join('').trim();
  return /[\p{L}\p{N}]/u.test(q) ? q : '';
};
// The night's counts: from 00:30 to 12:00 UTC (a day's count: dayOf in play.mjs). An app's next one: the next night, or in
// LATE hours when Google has not added its installs of the day yet.
const NIGHT = HOUR / 2;
const LATE = 3 * HOUR;
const night = (t) => t % DAY >= NIGHT && t % DAY < DAY / 2;
export const dueAfter = (t) => Math.floor((t - NIGHT) / DAY) * DAY + DAY + NIGHT;
// (seen: when a list last had it; the longer waits: the record of removed apps, above)
const dueOf = (a, now, seen = now) => {
  if (a.miss >= GONE) return now + (now - a.gone < 90 * DAY ? 7 : 30) * DAY;
  if (!a.miss && now - seen > FOLLOW * DAY) return now + 30 * DAY;
  return !a.miss && night(now) && night(now + LATE) && isLate(a) ? now + LATE : dueAfter(now);
};

// ---- Google Play. One try more when a request fails; when Google asks to slow down, nothing is asked for some minutes.
function google(env, now) {
  const post = playPost({ timeoutMs: 12e3 });
  const slow = (e) => [429, 503].includes(e?.status);
  const st = { n: 0 };
  const ask = async (...a) => {
    for (let i = 0; ; i++) {
      st.n++;
      try {
        return await post(...a);
      } catch (e) {
        if (slow(e)) {
          await meta(env, 'busy', now + PAUSE).run();
          throw fail('busy', e.message);
        }
        if (i) throw fail('google', e.message);
      }
    }
  };
  return { ask, st };
}
const meta = (env, k, v) => env.DB.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, JSON.stringify(v));
// May Google Play be asked now?
async function free(env, now) {
  const [busy, n] = await env.DB.batch([env.DB.prepare("SELECT v FROM meta WHERE k = 'busy'"), env.DB.prepare('SELECT COUNT(*) AS n FROM lists WHERE t > ?').bind(now - HOUR)]);
  if (+busy.results[0]?.v > now) throw fail('busy');
  if (n.results[0].n >= PER_HOUR) throw fail('many');
}
// (for ads.mjs)
async function mayAsk(env, now) {
  await free(env, now);
  return google(env, now).ask;
}
// Details of apps: Map id -> { ...detailsOf(), acc: its account, dc: the country that account is from ('' = Google gives none;
// play.mjs countryOf: nothing else of its address is kept), cc: the country that showed the app }. want: [[id, [countries to
// ask, the first one that shows it counts]], ...]
async function details(ask, want, fields = FIELDS, each = null) {
  const out = new Map();
  let todo = want;
  for (let round = 0; round < 3 && todo.length; round++) {
    const by = {};
    for (const [id, ccs] of todo) if (ccs[round]) (by[ccs[round]] ||= []).push(id);
    const jobs = Object.entries(by).flatMap(([cc, l]) => Array.from({ length: Math.ceil(l.length / 100) }, (_, i) => [cc, l.slice(i * 100, i * 100 + 100)]));
    await Promise.all(
      jobs.map(async ([cc, l]) => {
        const got = await ask('Ws7gDc', '/store/apps/details', cc, l.map((id) => detailsCall(id, [...fields, ADDRESS])));
        // (an answer about no app at all is trouble at Google, not the news that all of them are gone)
        if (!got.size) throw fail('google', 'empty answer');
        l.forEach((id, i) => {
          const d = got.get(i + 1);
          const x = d && detailsOf(d);
          if (!x) return;
          out.set(id, { ...x, acc: accountOf(d), dc: devCountryOf(d), cc });
          each?.(id, d);
        });
      }),
    );
    todo = todo.filter(([id]) => !out.has(id));
  }
  return out;
}
// The countries an app is asked for in: the one that showed it, then the big ones.
const asks = (a) => [...new Set([a?.cc || 'us', ...WORLD])].slice(0, 3);
// The same for the apps those three do not show, in all the panel's countries (4 at a time).
async function anywhere(ask, ids) {
  const out = new Map();
  for (let i = 0; i < COUNTRIES.length && ids.length; i += 4) {
    for (const m of await Promise.all(COUNTRIES.slice(i, i + 4).map((c) => details(ask, ids.map((id) => [id, [c]]))))) for (const [id, x] of m) if (!out.has(id)) out.set(id, x);
    ids = ids.filter((id) => !out.has(id));
  }
  return out;
}

// ---- The tables
const parsed = (r) => new Map(r.results.map((x) => [x.id, JSON.parse(x.v)]));
const readApps = async (env, ids) => parsed(await env.DB.prepare('SELECT id, v FROM apps WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all());
// All apps known of an account, those there now and those that left Google Play.
const ofAccount = async (env, id) => parsed(await env.DB.prepare("SELECT id, v FROM apps WHERE json_extract(v, '$.acc') = ? ORDER BY seen DESC, id").bind(id).all());
// rows: [[id, seen, due, app], ...], 200 in a statement (a value can have 2 MB)
function putApps(env, rows) {
  const add = env.DB.prepare(
    "INSERT INTO apps (id, seen, due, v) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?) WHERE true ON CONFLICT (id) DO UPDATE SET seen = max(seen, excluded.seen), due = excluded.due, v = excluded.v",
  );
  return Array.from({ length: Math.ceil(rows.length / 200) }, (_, i) => add.bind(JSON.stringify(rows.slice(i * 200, i * 200 + 200).map(([id, seen, due, a]) => [id, seen, due, JSON.stringify(a)]))));
}
const putList = (env, k, t, v) => env.DB.prepare('INSERT INTO lists (k, t, v) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET t = excluded.t, v = excluded.v').bind(k, t, JSON.stringify(v));

// New details of an app into what is known of it. While Google updates the counts (12:00-18:00 UTC) only an app's first
// count is taken: others would have a part of the day. A count of the evening is made again by the night's (ct: ms of the
// latest count); after that one only a late app's count changes the day.
export function countApp(a, { n, ...x }, now) {
  // (an answer without the address says nothing new about the account's country)
  const dc = x.dc || a.dc;
  Object.assign(a, x);
  if (dc) a.dc = dc;
  for (const k of ['miss', 'gone', 'mt']) delete a[k];
  if (n == null) return a;
  a.m = n;
  const day = dayOf(now);
  if (a.l === day && night(a.ct)) return (isLate(a) && lateCount(a, day, n)) || a;
  if (a.l == null || !updating(now)) {
    addCount(a, day, n);
    trimDays(a, HISTORY);
    a.ct = now;
  }
  return a;
}
// A known app that Google Play did not show now -> the app with it (one check a day counts).
const missed = (a, now) => (now - (a.mt ?? 0) < 20 * HOUR ? a : { ...a, miss: (a.miss || 0) + 1, gone: a.gone ?? now, mt: now });
// An app for the page: dc = the country of its developer's Play Console account ('' = Google Play gives none, left out = not
// read yet), n = total installs, d / e / w / gr = its daily numbers (numbersOf in play.mjs; e: 1 = estimate), ro: 0 =
// doubtful release date, f: 1 = in-app purchases, 2 = ads, gone: { at: ms of the first check without it, sure: 1 = removed },
// then the numbers are its last ones.
export function row(id, a, today) {
  const x = numbersOf(a, a.gone ? a.l ?? today : today);
  return {
    id,
    t: a.t,
    dev: a.dev,
    ...(a.acc ? { acc: a.acc } : {}),
    ...(a.dc != null ? { dc: a.dc } : {}),
    g: a.g,
    ...(a.gm ? { gm: 1 } : {}),
    ic: a.ic,
    n: a.m ?? a.n ?? null,
    ...(x.d != null ? { d: x.d } : {}),
    ...(x.e ? { e: 1 } : {}),
    ...(x.w != null ? { w: x.w } : {}),
    ...(x.gr != null ? { gr: x.gr } : {}),
    ...(a.rel ? { rel: a.rel } : {}),
    ...(a.rel && !x.ro ? { ro: 0 } : {}),
    ...(a.upd ? { upd: a.upd } : {}),
    ...(a.s ? { s: a.s, r: a.r } : {}),
    ...(a.f ? { f: a.f } : {}),
    ...(a.gone ? { gone: { at: a.gone, ...(a.miss >= GONE ? { sure: 1 } : {}) } } : {}),
  };
}

// A list: the kept one while it is fresh, else asked from Google Play and kept; an older one when that does not work.
// make(ask, the older one: { t, v }) -> { v: what is kept, found: Map id -> the details of its apps (they are saved, and
// followed from now on), lost: [[id, app], ...] known apps that Google Play does not show }.
// -> { t: ms when Google was asked, v, apps: Map id -> app when it was asked just now, old: 1 = an older list }
async function listed(env, ctx, k, now, make) {
  const had = await env.DB.prepare('SELECT t, v FROM lists WHERE k = ?').bind(k).first();
  const kept = (old) => ({ t: had.t, v: JSON.parse(had.v), ...(old ? { old: 1 } : {}) });
  if (had && now - had.t < FRESH) return kept();
  const t = Date.now();
  const { ask, st } = google(env, now);
  try {
    await free(env, now);
    const { v, found, lost = [] } = await make(ask, had && { t: had.t, v: JSON.parse(had.v) });
    const rows = await counted(env, found, now);
    for (const [id, x] of lost) {
      const a = missed(x, now);
      rows.push([id, 0, dueOf(a, now), a]);
    }
    const save = env.DB.batch([putList(env, k, now, v), ...putApps(env, rows), meta(env, 'live', { t: now, ms: Date.now() - t, asked: st.n, apps: rows.length })]);
    // (the answer does not wait for the tables)
    ctx.waitUntil(save.catch((e) => console.error(`search: not saved: ${e.message}`)));
    return { t: now, v, apps: new Map(rows.map(([id, , , a]) => [id, a])) };
  } catch (e) {
    if (e.code !== 'none') console.error(`search: ${e.code || 'error'}: ${e.message} (${st.n} requests, ${Date.now() - t} ms)`);
    if (had && e.code !== 'none') return kept(true);
    throw e;
  }
}
// Details just read into the table's apps -> rows for putApps
async function counted(env, found, now) {
  const apps = await readApps(env, [...found.keys()]);
  return [...found].map(([id, x]) => {
    const a = countApp(apps.get(id) || {}, x, now);
    return [id, now, dueOf(a, now), a];
  });
}
// Shown again: these apps stay followed (one that was counted once a month: from the next night on).
const seen = (env, ids, now) =>
  env.DB.prepare("UPDATE apps SET due = CASE WHEN seen < ? AND json_extract(v, '$.miss') IS NULL THEN min(due, ?) ELSE due END, seen = ? WHERE id IN (SELECT value FROM json_each(?)) AND seen < ?").bind(now - FOLLOW * DAY, dueAfter(now), now, JSON.stringify(ids), now - 12 * HOUR);
// The apps of a list from the table, with their latest counts.
async function known(env, ctx, ids, L, now) {
  if (L.apps) return L.apps;
  ctx.waitUntil(seen(env, ids, now).run().catch(() => {}));
  return readApps(env, ids);
}

// ---- The answers
async function search(env, ctx, q, cc, now) {
  const ccs = cc ? [cc] : WORLD;
  const L = await listed(env, ctx, `q|${cc || 'ww'}|${q}`, now, async (ask) => {
    let err;
    const [sug, ...got] = await Promise.all([
      suggestOf(ask, q, ccs[0]).catch(() => []),
      ...ccs.map((c) =>
        listOf(ask, searchCall(q), c).catch((e) => {
          err = e;
          return null;
        }),
      ),
    ]);
    if (got.every((l) => !l)) throw err;
    const p = new Map(); // app -> its places, [[country, place], ...]
    got.forEach((l, i) => l?.forEach((id, j) => (p.get(id) || p.set(id, []).get(id)).push([ccs[i], j + 1])));
    const found = await details(ask, [...p].map(([id, l]) => [id, [...new Set([ccs[0], ...l.map(([c]) => c)])]]));
    const no = ccs.filter((_, i) => !got[i]);
    return { found, v: { a: [...p].filter(([id]) => found.has(id)).map(([id, l]) => [id, l.map(([c, n]) => c + n).join(' ')]), s: sug.map(wordsOf).filter((x) => x && x !== q), ...(no.length ? { no } : {}) } };
  });
  const apps = await known(env, ctx, L.v.a.map(([id]) => id), L, now);
  const today = dayOf(now);
  return { q, cc: cc || '', at: L.t, ccs, ...(L.old ? { old: 1 } : {}), ...(L.v.no ? { no: L.v.no } : {}), sug: L.v.s, apps: L.v.a.filter(([id]) => apps.has(id)).map(([id, p]) => ({ ...row(id, apps.get(id), today), p })) };
}

async function account(env, ctx, id, now) {
  const before = await ofAccount(env, id);
  const L = await listed(env, ctx, `d|${id}`, now, async (ask) => {
    // Google shows an account's list in two ways, by its number and by its name, and in each country only the apps offered
    // there: together they are (nearly) all of them.
    const ccs = WORLD.slice(0, 3);
    const lists = async (call) => (await Promise.all(ccs.map(async (c) => (await listOf(ask, call, c)).map((x) => [x, c])))).flat();
    const where = (l) => {
      const p = new Map();
      for (const [x, c] of l) (p.get(x) || p.set(x, []).get(x)).push(c);
      return p;
    };
    const one = await details(ask, [...where(await lists(accountCall(id)))]);
    for (const [x, d] of one) if (d.acc !== id) one.delete(x);
    const names = [...(one.size ? one : before).values()].map((d) => d.dev);
    if (!names.length) throw fail('none');
    const name = [...new Set(names)].sort((x, y) => names.filter((n) => n === y).length - names.filter((n) => n === x).length)[0];
    const more = where((await lists(nameCall(name))).filter(([x]) => !one.has(x)));
    // (another account can have the same name)
    for (const [x, d] of await details(ask, [...more])) if (d.acc === id) one.set(x, d);
    // Its apps known from before that are in none of these lists: asked for one by one. Google Play shows them (a list has not
    // always all apps), or they belong to another account now, or they are gone.
    const rest = [...before].filter(([x]) => !one.has(x));
    const found = new Map([...one, ...(await details(ask, rest.map(([x, a]) => [x, asks(a)])))]);
    return { found, lost: rest.filter(([x]) => !found.has(x)), v: { n: name, a: [...found].filter(([, d]) => d.acc === id).map(([x]) => x) } };
  });
  if (!L.apps) ctx.waitUntil(seen(env, L.v.a, now).run().catch(() => {}));
  const own = [...new Map([...before, ...(L.apps || [])])].filter(([, a]) => a.acc === id);
  const today = dayOf(now);
  const place = new Map(L.v.a.map((x, i) => [x, i]));
  // (a count belongs to the day before it, see dayOf: the record began a day later than its first day)
  const days = own.map(([, a]) => (a.d0 ?? a.d) + 1).filter(Number.isFinite);
  return {
    id,
    name: L.v.n,
    at: L.t,
    since: dateOf(Math.min(...days, Math.floor(now / DAY))),
    ...(L.old ? { old: 1 } : {}),
    apps: own.filter(([, a]) => !a.gone).sort((x, y) => (place.get(x[0]) ?? 1e9) - (place.get(y[0]) ?? 1e9)).map(([x, a]) => row(x, a, today)),
    gone: own.filter(([, a]) => a.gone).sort((x, y) => y[1].gone - x[1].gone).map(([x, a]) => row(x, a, today)),
  };
}

// One app with its store listing. An app no list had yet is looked for in the big countries, and followed from now on.
async function one(env, ctx, id, now) {
  const had = (await readApps(env, [id])).get(id);
  const L = await listed(env, ctx, `i|${id}`, now, async (ask, old) => {
    let ls = null;
    const found = await details(ask, [[id, asks(had)]], [...FIELDS, ...LISTING], (_, d) => (ls = listingOf(d)));
    if (found.size) return { found, v: ls };
    if (!had) throw fail('none');
    // not on Google Play any more: what is known of it stays
    return { found, lost: [[id, had]], v: old?.v ? { ...old.v, at: old.v.at ?? old.t } : null };
  });
  const a = (await known(env, ctx, [id], L, now)).get(id);
  if (!a) throw fail('none');
  return { at: L.t, ...(L.old ? { old: 1 } : {}), app: row(id, a, dayOf(now)), h: historyOf(a), ls: L.v };
}
// The account of an app.
async function accountById(env, id, now) {
  const had = (await readApps(env, [id])).get(id);
  if (had?.acc) return had.acc;
  await free(env, now);
  const { ask } = google(env, now);
  const x = (await details(ask, [[id, asks()]])).get(id);
  if (!x?.acc) throw fail('none');
  return x.acc;
}

// ---- The line of companies whose Google ads are read (read.mjs), and the page "Ads" (many.mjs)

// The names behind an app that nobody opened yet
const named = (env, ctx) => async (id, now) => {
  const v = await ads(env, ctx, id, now, () => mayAsk(env, now));
  return namesOf(v.p, v.w);
};
// The timer has the time for it: the names of other companies that can be behind an app, see who.mjs
const hooks = (env, ctx) => ({ names: named(env, ctx), leads: (ids, names, now, last) => leads(env, ids, names, now, last ? null : () => mayAsk(env, now)) });
// A step of the line can take 15 seconds: the answer waits for it a moment only, the rest is done after it.
async function soon(env, ctx, now) {
  const p = step(env, now, { names: named(env, ctx) }).catch((e) => console.error(`read: ${e.message}`));
  ctx.waitUntil(p);
  await Promise.race([p, new Promise((r) => setTimeout(r, 1500))]);
}
// What many.mjs needs of this program
const forMany = (env, ctx, now) => ({
  async behind(ids) {
    const legal = new Map();
    const found = await details(await mayAsk(env, now), ids.map((id) => [id, asks()]), FIELDS, (id, d) => legal.set(id, behindOf(d).legal));
    ctx.waitUntil(counted(env, found, now).then((rows) => env.DB.batch(putApps(env, rows))).catch((e) => console.error(`many: not saved: ${e.message}`)));
    return new Map([...found].map(([id, { t, ic, dc, dev }]) => [id, { t, ic, dc, dev, legal: legal.get(id) }]));
  },
  async first(accs) {
    const ask = await mayAsk(env, now);
    const L = accs.map(async (acc) => {
      let id = [...(await ofAccount(env, acc))].find(([, a]) => !a.gone)?.[0];
      for (const cc of id ? [] : WORLD.slice(0, 3)) if ((id = (await listOf(ask, accountCall(acc), cc))[0])) break;
      return [acc, id];
    });
    return new Map((await Promise.all(L)).filter(([, id]) => id));
  },
  fill: (ids) => fill(env, ids, now),
  async later(ids) {
    const L = await unknown(env, ids, now);
    if (L.length) ctx.waitUntil(fill(env, L, now));
    return L.length > 0;
  },
  wait: (p) => ctx.waitUntil(p),
  row: (id, a) => row(id, a, dayOf(now)),
});
// Apps of ads that Google Play does not have (removed, or never there in the big countries) are not asked for again for a week: { app: ms }
const nope = async (env, now) => Object.fromEntries(Object.entries(JSON.parse((await env.DB.prepare("SELECT v FROM meta WHERE k = 'nope'").first('v')) || '{}')).filter(([, t]) => now - t < 7 * DAY));
const unknown = async (env, ids, now) => {
  const no = await nope(env, now);
  return ids.filter((id) => APP.test(id) && !no[id]);
};
// Apps from the table; those that are not in it yet from Google Play (200 at most), and they are followed from now on
async function fill(env, ids, now) {
  const had = await readApps(env, ids);
  try {
    const L = (await unknown(env, ids.filter((id) => !had.has(id)), now)).slice(0, 200);
    if (!L.length) return had;
    const rows = await counted(env, await details(await mayAsk(env, now), L.map((id) => [id, asks()])), now);
    for (const [id, , , a] of rows) had.set(id, a);
    const no = [...Object.entries(await nope(env, now)), ...L.filter((id) => !had.has(id)).map((id) => [id, now])].slice(-3000);
    await env.DB.batch([...putApps(env, rows), meta(env, 'nope', Object.fromEntries(no))]);
  } catch (e) {
    console.error(`many: ${e.message}`);
  }
  return had;
}
async function theAds(env, ctx, what, press, x, p, now, owner) {
  if (what === 'read') {
    const id = press ? x?.id : p('id');
    if (typeof id !== 'string' || !APP.test(id)) throw fail('id');
    if (press) await (x.stop ? stop : start)(env, id, now);
    await soon(env, ctx, now);
    return { ...(await view(env, id, now)), hp: await helper(env, now) };
  }
  const G = forMany(env, ctx, now);
  if (!press && p('co')) return many.one(env, G, p('co'), p('app'), now);
  // (what was read is gone then, for everybody)
  if (press && x?.drop && !owner) throw fail('owner');
  const said = press && (await many.press(env, G, x, now));
  await soon(env, ctx, now);
  return { ...(await many.list(env, G, now, p('v'))), ...(said ? { said } : {}) };
}

// The helper: what it is, or (file) the zip itself
async function theHelper(env, file) {
  const x = JSON.parse((await env.DB.prepare(`SELECT ${file ? 'v' : "json_remove(v, '$.z') AS v"} FROM meta WHERE k = 'helper'`).first('v')) || 'null');
  if (!x) throw fail('none');
  if (!file) return x;
  return new Response(Uint8Array.from(atob(x.z), (c) => c.charCodeAt(0)), { headers: { ...HEAD, 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${String(x.d).replace(/[^\w-]/g, '')}.zip"` } });
}

async function get(request, env, ctx, now) {
  const u = new URL(request.url);
  const press = /^\/search\/(read|many)$/.exec(u.pathname)?.[1];
  const file = u.pathname === '/search/helper.zip';
  const what = press || (file ? 'helper' : /^\/search\/(q|dev|app|ads|read|many|helper)\.json$/.exec(u.pathname)?.[1]);
  if (!what) throw fail('path');
  if (request.method !== (press ? 'POST' : 'GET')) throw fail('method');
  // (another site could make a signed-in browser ask here)
  const from = request.headers.get('sec-fetch-site');
  if (from && from !== 'same-origin') throw fail('other');
  const email = await signedIn(request, env, now);
  if (!email) throw fail('login');
  const p = (k) => u.searchParams.get(k) || '';
  if (what === 'read' || what === 'many') {
    if (press && request.headers.get('origin') !== `https://${env.HOST}`) throw fail('other');
    return theAds(env, ctx, what, press, press && (await sent(request)), p, now, email === String(env.OWNER || '').trim().toLowerCase());
  }
  if (what === 'helper') return theHelper(env, file);
  if (what === 'q') {
    const q = wordsOf(p('q'));
    if (!q) throw fail('words');
    if (p('cc') && !COUNTRIES.includes(p('cc'))) throw fail('country');
    return search(env, ctx, q, p('cc'), now);
  }
  if (what !== 'dev' || p('app')) {
    const id = what === 'dev' ? p('app') : p('id');
    if (!APP.test(id)) throw fail('id');
    if (what === 'ads') return ads(env, ctx, id, now, () => mayAsk(env, now), p('new') === '1');
    return what === 'app' ? one(env, ctx, id, now) : account(env, ctx, await accountById(env, id, now), now);
  }
  if (!/^\d{1,24}$/.test(p('id'))) throw fail('id');
  return account(env, ctx, p('id'), now);
}

// ---- The timer
export async function count(env, now) {
  if (!night(now)) return { skip: 1 };
  const busy = await env.DB.prepare("SELECT v FROM meta WHERE k = 'busy'").first('v');
  if (+busy > now) return { busy: 1 };
  const r = await env.DB.prepare('SELECT id, seen, v FROM apps WHERE due <= ? ORDER BY due, seen DESC LIMIT ?').bind(now, PER_RUN).all();
  if (!r.results.length) return { n: 0 };
  const { ask, st } = google(env, now);
  const L = r.results.map((x) => [x.id, JSON.parse(x.v), x.seen]);
  const out = { n: L.length, got: 0, gone: 0 };
  // 500 apps at a time (5 requests), each part saved on its own
  for (let i = 0; i < L.length; i += 500) {
    const part = L.slice(i, i + 500);
    let found;
    try {
      found = await details(ask, part.map(([id, a]) => [id, asks(a)]));
      // about to count as removed: looked for everywhere first
      const last = part.filter(([id, a]) => !found.has(id) && a.miss === GONE - 1).map(([id]) => id);
      for (const [id, x] of await anywhere(ask, last)) found.set(id, x);
      const there = part.filter(([, a]) => !a.miss);
      if (there.length > 20 && there.filter(([id]) => found.has(id)).length < there.length / 2) throw new Error(`only ${found.size} of ${part.length} apps`);
    } catch (e) {
      out.err = e.message;
      break;
    }
    const rows = part.map(([id, a, t]) => {
      const b = found.has(id) ? countApp(a, found.get(id), now) : missed(a, now);
      if (b.miss === GONE && a.miss !== GONE) out.gone++;
      return [id, 0, dueOf(b, now, t), b];
    });
    out.got += found.size;
    await env.DB.batch(putApps(env, rows));
  }
  return { ...out, asked: st.n };
}
async function clean(env, now) {
  const lasting = "json_extract(apps.v, '$.gone') IS NOT NULL";
  await env.DB.batch([
    env.DB.prepare("DELETE FROM lists WHERE t < ? AND k LIKE 'q|%'").bind(now - KEEP),
    // (the last listing of a removed app stays)
    env.DB.prepare(`DELETE FROM lists WHERE t < ? AND NOT EXISTS (SELECT 1 FROM apps WHERE apps.id = substr(lists.k, 3) AND ${lasting})`).bind(now - KEEP_APP),
    env.DB.prepare(`DELETE FROM apps WHERE id IN (SELECT id FROM apps WHERE NOT (${lasting}) ORDER BY seen LIMIT max(0, (SELECT COUNT(*) FROM apps) - ?))`).bind(MAX_APPS),
    env.DB.prepare("DELETE FROM reads WHERE st = 'done' AND at < ?").bind(now - KEEP_APP),
    env.DB.prepare('DELETE FROM wants WHERE rd NOT IN (SELECT id FROM reads)'),
    env.DB.prepare('DELETE FROM raws WHERE at < ?').bind(now - KEEP_APP),
    env.DB.prepare('DELETE FROM tried WHERE at < ?').bind(now - KEEP_APP),
    env.DB.prepare('DELETE FROM cos WHERE id NOT IN (SELECT id FROM cos ORDER BY at DESC, id LIMIT ?)').bind(MAX_COS),
    env.DB.prepare('DELETE FROM coads WHERE co NOT IN (SELECT id FROM cos)'),
  ]);
}
// The apps of the panel's topics, read once a day: followed like the apps of a search. Their accounts go to the table meta.
async function topics(env, now) {
  const last = JSON.parse((await env.DB.prepare("SELECT v FROM meta WHERE k = 'topics'").first('v')) || 'null');
  if (last && now - last.t < (last.err ? HOUR : DAY)) return;
  const res = { t: now };
  try {
    const r = await fetch(TOPICS, { signal: AbortSignal.timeout(20e3) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const ids = Object.entries(await r.json()).filter(([id, a]) => APP.test(id) && !a?.missAt).map(([id]) => id);
    const list = JSON.stringify(ids);
    const had = new Set((await env.DB.prepare('SELECT id FROM apps WHERE id IN (SELECT value FROM json_each(?))').bind(list).all()).results.map((x) => x.id));
    const { ask } = google(env, now);
    const rows = await counted(env, await details(ask, ids.filter((id) => !had.has(id)).map((id) => [id, asks()])), now);
    await env.DB.batch([...putApps(env, rows), seen(env, ids, now)]);
    const accs = (await env.DB.prepare("SELECT DISTINCT json_extract(v, '$.acc') AS acc FROM apps WHERE id IN (SELECT value FROM json_each(?))").bind(list).all()).results.map((x) => x.acc).filter(Boolean);
    await meta(env, 'accounts', accs).run();
    Object.assign(res, { apps: ids.length, added: rows.length, accounts: accs.length });
  } catch (e) {
    res.err = e.message;
  }
  await meta(env, 'topics', res).run();
}
// Those of these accounts that were not read for a week, READ of them (any: one that fails does not hold up the others).
async function accounts(env, now) {
  const r = await env.DB.prepare("SELECT j.value AS id FROM json_each((SELECT v FROM meta WHERE k = 'accounts')) AS j LEFT JOIN lists ON lists.k = 'd|' || j.value WHERE lists.t IS NULL OR lists.t < ? ORDER BY lists.t IS NOT NULL, random() LIMIT ?")
    .bind(now - 7 * DAY, READ)
    .all();
  if (!r.results.length) return;
  const res = { t: now, n: 0 };
  const later = [];
  for (const { id } of r.results) {
    try {
      await account(env, { waitUntil: (p) => later.push(p) }, id, now);
      res.n++;
    } catch (e) {
      res.err = `${e.code || ''} ${e.message}`.trim();
      if (['busy', 'many'].includes(e.code)) break;
    }
  }
  await Promise.all(later);
  await meta(env, 'read', res).run();
}
// Once a day a small search of its own: the table meta tells whether Google Play answers this program.
async function trial(env, now) {
  const last = JSON.parse((await env.DB.prepare("SELECT v FROM meta WHERE k = 'trial'").first('v')) || 'null');
  if (last && now - last.t < DAY) return;
  const t = Date.now();
  const res = { t: now };
  try {
    const { ask } = google(env, now);
    const ids = await listOf(ask, searchCall('gallery'), 'in');
    const d = await details(ask, ids.slice(0, 100).map((id) => [id, ['in']]));
    Object.assign(res, { apps: ids.length, details: d.size, installs: [...d.values()].filter((x) => x.n > 0).length });
  } catch (e) {
    res.err = `${e.code || ''} ${e.message}`.trim();
  }
  await meta(env, 'trial', { ...res, ms: Date.now() - t }).run();
}

export default {
  async fetch(request, env, ctx) {
    try {
      return answer(await get(request, env, ctx, Date.now()));
    } catch (e) {
      if (!ERR[e.code]) console.error(`search: ${e.stack}`);
      return answer({ error: ERR[e.code] ? e.code : 'google' }, ERR[e.code] || 500);
    }
  },
  async scheduled(event, env, ctx, now = Date.now()) {
    // (beside the others: it waits between its steps)
    ctx.waitUntil(timer(env, hooks(env, ctx)).catch((e) => console.error(`read: ${e.message}`)));
    // (does Google's ad library answer this server? two hours, then it is over: direct.mjs)
    if (env.TOOL) ctx.waitUntil(direct(env).catch((e) => console.error(`direct: ${e.message}`)));
    await trial(env, now);
    const r = await count(env, now);
    if (r.n || r.err) await meta(env, 'count', { t: now, ...r }).run();
    if (r.err) throw new Error(`counting: ${r.err}`);
    if (r.busy) return;
    if (new Date(now).getUTCMinutes() < 5) await clean(env, now);
    await topics(env, now);
    await accounts(env, now);
    if (env.COMPANIES) await many.renew(env, now).catch((e) => console.error(`many: ${e.message}`));
    const n = await again(env, now, () => mayAsk(env, now));
    if (n) await meta(env, 'ads', { t: now, n }).run();
  },
};
