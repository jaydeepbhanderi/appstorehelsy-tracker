// The panel's Search and account pages: a Cloudflare Worker on the panel's own address (/search*), behind the panel's
// login (Cloudflare Access, checked here again: signedIn in logins.mjs). It asks Google Play while the person waits (one or
// two seconds), keeps every answer 24 hours in tables of its own (D1) and counts the installs of the apps it found once a
// day, so that from the next day on they have exact daily numbers. No AI, no GitHub, no key of any kind.
//
//   GET /search/q.json?q=<words>[&cc=in]   the apps Google Play finds for these words, worldwide (WORLD: the first 250 of
//                         each of four big countries together) or in one country: { q, cc, at: ms when Google was asked, ccs:
//                         [countries asked], apps: [row(), with p: its places "us3 in1"], sug: [searches Google suggests],
//                         old: 1 = Google does not answer now, this is an older list, no: [countries that did not answer] }
//   GET /search/dev.json?id=<account>      all apps of a developer's account: { id, name, at, apps: [row()], old }
//   GET /search/dev.json?app=<app id>      the same for the account an app belongs to
//   GET /search/app.json?id=<app id>       one app: { at, app: row(), h: { since, d0, v: [installs added per day], q: [[index,
//                         days]] steps shared over several days }, ls: its store listing (listingOf in play.mjs) }
//   Errors: { error: a word of ERR }, with its status.
//
// Nothing here says who searched for what: the lists are kept under their words alone, and the program's log has no words.
//
// The timer (every 5 minutes) counts the followed apps once a night (from 00:30 UTC, 06:00 in India: Google has added the
// installs of the day for 9 apps in 10 by then; the others are asked for again every LATE hours until 12:00), up to PER_RUN
// a run, and removes old lists and the apps nobody's search has shown for FOLLOW days. Its last results are in the table meta.
//
// Set when it is deployed (deploy.py): TEAM, AUD, HOST (see logins.mjs) and DB, the tables:
//   lists { k: "q|<cc|ww>|<words>", "d|<account>" or "a|<app id>", t: ms when Google was asked, v: JSON }
//   apps  { id, seen: ms when a list last had it, due: ms of its next count, v: JSON, details + history (play.mjs addCount) }
//   meta  { k, v: JSON }
import { signedIn } from './logins.mjs';
import { APP, DAY, FIELDS, LISTING, accountCall, accountOf, addCount, dayOf, detailsCall, detailsOf, historyOf, isLate, lateCount, listOf, listingOf, nameCall, numbersOf, playPost, searchCall, suggestOf, trimDays, updating } from '../scripts/play.mjs';

const HOUR = 36e5;
const FRESH = DAY; // a list is asked for again after 24 hours
const KEEP = 3 * DAY; // an older one stays this long, for when Google Play does not answer
const FOLLOW = 60; // days an app is counted after a list last had it
const HISTORY = 365; // days of an app's daily installs kept
const PER_RUN = 1000;
const PER_HOUR = 400; // new lists an hour at most, all people together
const PAUSE = 5 * 60e3; // after Google asked to slow down
const WORLD = ['us', 'in', 'br', 'id'];
// the panel's countries (config.json "countries", CN on the page)
export const COUNTRIES = ['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg', 'pk', 'bd', 'ng', 'sa', 'ru', 'fr', 'it', 'es', 'th', 'kr'];
const ERR = { words: 400, id: 400, country: 400, login: 403, other: 403, none: 404, path: 404, method: 405, many: 429, google: 502, busy: 503 };

const answer = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' },
  });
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
const dueOf = (a, now) => (night(now) && night(now + LATE) && isLate(a) ? now + LATE : dueAfter(now));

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
// Details of apps: Map id -> { ...detailsOf(), acc: its account, cc: the country that showed it }. want: [[id, [countries to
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
        const got = await ask('Ws7gDc', '/store/apps/details', cc, l.map((id) => detailsCall(id, fields)));
        l.forEach((id, i) => {
          const d = got.get(i + 1);
          const x = d && detailsOf(d);
          if (!x) return;
          out.set(id, { ...x, acc: accountOf(d), cc });
          each?.(id, d);
        });
      }),
    );
    todo = todo.filter(([id]) => !out.has(id));
  }
  return out;
}

// ---- The tables
async function readApps(env, ids) {
  const r = await env.DB.prepare('SELECT id, v FROM apps WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all();
  return new Map(r.results.map((x) => [x.id, JSON.parse(x.v)]));
}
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
  Object.assign(a, x);
  delete a.miss;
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
// An app for the page: n = total installs, d / e / w / gr = its daily numbers (numbersOf in play.mjs; e: 1 = estimate), ro: 0 =
// doubtful release date, f: 1 = in-app purchases, 2 = ads.
export function row(id, a, today) {
  const x = numbersOf(a, today);
  return {
    id,
    t: a.t,
    dev: a.dev,
    ...(a.acc ? { acc: a.acc } : {}),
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
  };
}

// A list: the kept one while it is fresh, else asked from Google Play and kept; an older one when that does not work.
// make(ask) -> { v: what is kept, found: Map id -> the details of its apps (they are saved, and followed from now on) }.
// -> { t: ms when Google was asked, v, apps: Map id -> app when it was asked just now, old: 1 = an older list }
async function listed(env, ctx, k, now, make) {
  const had = await env.DB.prepare('SELECT t, v FROM lists WHERE k = ?').bind(k).first();
  const kept = (old) => ({ t: had.t, v: JSON.parse(had.v), ...(old ? { old: 1 } : {}) });
  if (had && now - had.t < FRESH) return kept();
  const t = Date.now();
  const { ask, st } = google(env, now);
  try {
    await free(env, now);
    const { v, found } = await make(ask);
    const apps = await readApps(env, [...found.keys()]);
    const rows = [...found].map(([id, x]) => {
      const a = countApp(apps.get(id) || {}, x, now);
      return [id, now, dueOf(a, now), a];
    });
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
// The apps of a list from the table, with their latest counts. Shown again: they stay followed.
async function known(env, ctx, ids, L, now) {
  if (L.apps) return L.apps;
  ctx.waitUntil(
    env.DB.prepare('UPDATE apps SET seen = ? WHERE id IN (SELECT value FROM json_each(?)) AND seen < ?')
      .bind(now, JSON.stringify(ids), now - 12 * HOUR)
      .run()
      .catch(() => {}),
  );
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
    if (!one.size) throw fail('none');
    const names = [...one.values()].map((d) => d.dev);
    const name = [...new Set(names)].sort((x, y) => names.filter((n) => n === y).length - names.filter((n) => n === x).length)[0];
    const more = where((await lists(nameCall(name))).filter(([x]) => !one.has(x)));
    // (another account can have the same name)
    for (const [x, d] of await details(ask, [...more])) if (d.acc === id) one.set(x, d);
    return { found: one, v: { n: name, a: [...one.keys()] } };
  });
  const apps = await known(env, ctx, L.v.a, L, now);
  const today = dayOf(now);
  return { id, name: L.v.n, at: L.t, ...(L.old ? { old: 1 } : {}), apps: L.v.a.filter((x) => apps.has(x)).map((x) => row(x, apps.get(x), today)) };
}

// One app with its store listing. An app no list had yet is looked for in the big countries, and followed from now on.
async function one(env, ctx, id, now) {
  const had = (await readApps(env, [id])).get(id);
  const L = await listed(env, ctx, `a|${id}`, now, async (ask) => {
    let ls = null;
    const ccs = [...new Set([had?.cc || 'us', ...WORLD])].slice(0, 3);
    const found = await details(ask, [[id, ccs]], [...FIELDS, ...LISTING], (_, d) => (ls = listingOf(d)));
    if (!found.size) throw fail('none');
    return { found, v: ls };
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
  const x = (await details(ask, [[id, WORLD.slice(0, 3)]])).get(id);
  if (!x?.acc) throw fail('none');
  return x.acc;
}

async function get(request, env, ctx, now) {
  const u = new URL(request.url);
  const what = /^\/search\/(q|dev|app)\.json$/.exec(u.pathname)?.[1];
  if (!what) throw fail('path');
  if (request.method !== 'GET') throw fail('method');
  // (another site could make a signed-in browser ask here)
  const from = request.headers.get('sec-fetch-site');
  if (from && from !== 'same-origin') throw fail('other');
  if (!(await signedIn(request, env, now))) throw fail('login');
  const p = (k) => u.searchParams.get(k) || '';
  if (what === 'q') {
    const q = wordsOf(p('q'));
    if (!q) throw fail('words');
    if (p('cc') && !COUNTRIES.includes(p('cc'))) throw fail('country');
    return search(env, ctx, q, p('cc'), now);
  }
  if (what === 'app' || p('app')) {
    const id = what === 'app' ? p('id') : p('app');
    if (!APP.test(id)) throw fail('id');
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
  const r = await env.DB.prepare('SELECT id, v FROM apps WHERE due <= ? AND seen > ? ORDER BY due, seen DESC LIMIT ?').bind(now, now - FOLLOW * DAY, PER_RUN).all();
  if (!r.results.length) return { n: 0 };
  const { ask, st } = google(env, now);
  const apps = new Map(r.results.map((x) => [x.id, JSON.parse(x.v)]));
  const L = [...apps];
  const out = { n: L.length, got: 0 };
  // 500 apps at a time (5 requests), each part saved on its own
  for (let i = 0; i < L.length; i += 500) {
    const part = L.slice(i, i + 500);
    let found;
    try {
      found = await details(ask, part.map(([id, a]) => [id, [...new Set([a.cc || 'us', 'us', 'in'])]]));
    } catch (e) {
      out.err = e.message;
      break;
    }
    // Google Play does not show an app any more: tried a week long, then forgotten
    const gone = [];
    const rows = [];
    for (const [id, a] of part) {
      if (found.has(id)) {
        const b = countApp(a, found.get(id), now);
        rows.push([id, 0, dueOf(b, now), b]);
      } else if ((a.miss || 0) >= 6) gone.push(id);
      else rows.push([id, 0, dueAfter(now), { ...a, miss: (a.miss || 0) + 1 }]);
    }
    out.got += found.size;
    await env.DB.batch([...putApps(env, rows), ...(gone.length ? [env.DB.prepare('DELETE FROM apps WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(gone))] : [])]);
  }
  return { ...out, asked: st.n };
}
async function clean(env, now) {
  await env.DB.batch([env.DB.prepare('DELETE FROM lists WHERE t < ?').bind(now - KEEP), env.DB.prepare('DELETE FROM apps WHERE seen < ?').bind(now - FOLLOW * DAY)]);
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
    await trial(env, now);
    const r = await count(env, now);
    if (r.n || r.err) await meta(env, 'count', { t: now, ...r }).run();
    if (new Date(now).getUTCMinutes() < 5) await clean(env, now);
    if (r.err) throw new Error(`counting: ${r.err}`);
  },
};
