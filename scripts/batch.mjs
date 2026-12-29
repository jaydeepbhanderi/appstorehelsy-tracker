// Google Play asked many things in one request: the calls its own web page makes (scripts/play.mjs), up to 100 apps, 20
// searches or 40 developers' accounts of one country and language at once. The topics' runs (scripts/collect.mjs, quick.mjs,
// request.mjs) ask this way since 28 Dec 2026. Before, they read one web page per app and per search: a search page holds only
// its first 16 to 30 apps, and Google Play said "too many requests" after some hundred pages, so most searches of a day were
// never made and very many apps of the topics stayed unknown.
//
// batchClient() -> { client, gate }
//   client: the same calls as discover.mjs playClient(), for one search, app, account ... each:
//     search(term, cc, lang)  all apps Google Play gives for it (about 250), in its order: { appId, title, genre, installs,
//                             dev, lang }; category, installs and developer are known of the first 50 only
//     chart(coll, cat, cc)    a chart
//     app(id, cc, lang)       an app's page: the fields of google-play-scraper that the tracker uses, and L = its store
//                             listing (scripts/listing.mjs listingOf). Not shown in that country: an error with status 404
//     similar(id), developer(devId), suggest(term, cc, lang), devName(devId)
//   gate(options): paces the requests of one part of a run. It has what discover.mjs makeGate() gives (ask, each, stop, req,
//     fail, paused, gap), so a run reads the same with either: `await gate.each(jobs, async (j) => { ... await gate.ask(() =>
//     client.search(...)) ... }, until)`. each() starts very many items at once; what they ask at the same moment waits in a
//     line per kind, country and language and goes out together, `n` requests at a time, `gapMs` apart. "Too many requests"
//     pauses and slows down the whole gate, as in makeGate.
import { chartTemplate, makeGate, playRow } from './discover.mjs';
import { listingOf } from './listing.mjs';
import { accountCall, detailsCall, fieldOf, nameCall, nextCall, playPost, searchCall, textOf, tokenIn } from './play.mjs';

const at = (o, ...p) => p.reduce((x, k) => x?.[k], o);
const list = (x) => (Array.isArray(x) ? x : []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- What is asked, and what an answer holds

// of an app's page: title, translation, released, installs, in-app purchases, ads, rating, developer, description, short
// description, screenshots, category, listing token, icon, banner, video, updated
const PAGE = [1, 13, 11, 14, 20, 49, 52, 69, 73, 74, 79, 80, 92, 96, 97, 101, 146];
// those that listing.mjs listingOf reads, at their places of the web page's data
const SHOWN = [1, 13, 73, 74, 79, 92, 96, 97, 101];
export function pageOf(x, appId) {
  const a = at(x, 1, 2);
  if (!Array.isArray(a)) return null;
  const f = (n) => fieldOf(a, n);
  const title = at(f(1), 0);
  if (typeof title !== 'string' || !title) return null;
  const b = [];
  for (const n of SHOWN) b[n - 1] = f(n) ?? undefined;
  const upd = at(f(146), 0, 1, 0);
  const inst = at(f(14), 2);
  return {
    appId,
    title,
    developer: at(f(69), 0),
    developerId: String(at(f(69), 1, 4, 2) || '').split('id=')[1],
    genre: at(f(80), 0, 0, 0),
    genreId: at(f(80), 0, 0, 2),
    released: at(f(11), 0),
    updated: Number.isFinite(upd) ? upd * 1000 : undefined,
    score: at(f(52), 0, 1),
    ratings: at(f(52), 2, 1),
    offersIAP: Boolean(at(f(20), 0)),
    adSupported: Boolean(f(49)),
    icon: at(f(96), 0, 3, 2),
    maxInstalls: Number.isFinite(inst) ? inst : undefined,
    installs: at(f(14), 0),
    summary: at(f(74), 0, 1),
    // the text the page shows: Google's translation into the page's language, else the listing's own
    description: textOf(at(f(13), 0, 0, 1) || at(f(73), 0, 1)),
    L: listingOf([null, [null, null, b]]),
  };
}

const rowsIn = (l, lang) => list(l).map(playRow).filter((r) => typeof r.appId === 'string' && r.appId).map((r) => ({ ...r, lang }));
// The first piece of a search or of an account -> { rows, token of the next piece }
export function firstPiece(d, lang) {
  for (const s of list(at(d, 0, 1))) {
    // 22 = a list (searches, accounts by name; its rows hold the app in a list of their own), 21 = a row (accounts by number)
    const many = list(at(s, 22, 0));
    const rows = many.length ? many.map((x) => (Array.isArray(at(x, 0, 0)) ? x[0] : x)) : list(at(s, 21, 0));
    if (rows.length) return { rows: rowsIn(rows, lang), token: tokenIn(at(s, 22, 1, 3, 1), at(s, 21, 1, 3, 1)) };
  }
  return { rows: [], token: null };
}
// A later piece: only id and title of each app
export function nextPiece(d, lang) {
  const g = at(d, 0, 0) || at(d, 0, 6);
  const rows = list(at(g, 0)).map((x) => ({ appId: at(x, 12, 0), title: x?.[2], genre: null, installs: null, dev: null, lang }));
  return { rows: rows.filter((r) => typeof r.appId === 'string' && r.appId && typeof r.title === 'string'), token: tokenIn(at(g, 7, 1)) };
}
// "Similar apps" of an app's page (not the row "More by" its developer)
const similarCall = (id, n) => JSON.stringify([[null, [id, 7], null, [[3, [n]], null, null, [1, 8]]], [1]]);
export function similarIn(d) {
  const all = list(at(d, 1, 1)).filter((c) => list(at(c, 21, 0)).length);
  const own = all.filter((c) => !/^\/store\/apps\/dev/.test(at(c, 21, 1, 2, 4, 2) || ''));
  return own.flatMap((c) => rowsIn(at(c, 21, 0), 'en'));
}

export const devName = (v) => {
  const s = String(v);
  if (/^\d+$/.test(s)) return s;
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
};

// ---- The client

// [request, page, most calls in one request]
const KINDS = {
  app: ['Ws7gDc', '/store/apps/details', 100],
  search: ['lGYRle', '/store/search', 20],
  more: ['qnKhOb', '/store/apps', 20],
  similar: ['ag2B9c', '/store/apps/details', 10],
  account: ['MRTdke', '/store/apps/dev', 40],
  name: ['IRWBmd', '/store/apps/developer', 40],
  chart: ['vyAe2', '/store/apps', 10],
  suggest: ['IJ4APc', '/store/search', 40],
};
const PIECES = 3; // of a search after its first 50 apps, 100 each

export function batchClient({ timeoutMs = 60000, fetch: http, waitMs = 30, similar = 50 } = {}) {
  const post = playPost({ timeoutMs, ...(http ? { fetch: http } : {}) });
  let now = null; // the gate whose ask() runs at this moment: the client's calls go into its lines
  let chartCall = null;
  // one call into the lines of the gate that asks (g: a call's later pieces go into the same gate's)
  const put = (g, kind, cc, hl, call) => {
    if (!g) throw new Error('batchClient: ask through a gate (gate.ask)');
    return new Promise((ok, no) => g.put({ kind, cc, hl, call, ok, no, tries: 0 }));
  };
  const client = {
    async search(term, cc, lang = 'en') {
      const g = now;
      let { rows, token } = firstPiece(await put(g, 'search', cc, lang, searchCall(term)[2]), lang);
      const have = new Set(rows.map((r) => r.appId));
      for (let i = 0; i < PIECES && token && !g.over(); i++) {
        let p;
        try {
          p = nextPiece(await put(g, 'more', cc, lang, nextCall(token)[2]), lang);
        } catch {
          break; // the apps found so far are an answer
        }
        const more = p.rows.filter((r) => !have.has(r.appId) && have.add(r.appId));
        rows = rows.concat(more);
        token = more.length ? p.token : null;
      }
      return rows;
    },
    async chart(coll, cat, cc, num = 200) {
      const g = now;
      chartCall ??= (() => {
        const t = chartTemplate();
        if (!t) throw new Error('chart call not found in google-play-scraper');
        return JSON.parse(decodeURIComponent(t.replace(/^f\.req=/, '').split('&')[0]))[0][0][1];
      })();
      const d = await put(g, 'chart', cc, 'en', chartCall.replace('${num}', num).replace('${collection}', coll).replace('${category}', cat));
      return rowsIn(list(at(d, 0, 1, 0, 28, 0)).map((x) => x?.[0]), 'en');
    },
    async app(id, cc, lang = 'en') {
      const d = pageOf(await put(now, 'app', cc, lang, detailsCall(id, PAGE)), id);
      if (!d) throw new Error('app page not readable');
      return d;
    },
    async similar(id, cc = 'us') {
      return similarIn(await put(now, 'similar', cc, 'en', similarCall(id, similar)));
    },
    // all its apps in a country's store (50 in the first piece); an account without an app there is "not found"
    async developer(devId, cc = 'us') {
      const g = now;
      const name = devName(devId);
      const byId = /^\d+$/.test(name);
      let { rows, token } = firstPiece(await put(g, byId ? 'account' : 'name', cc, 'en', (byId ? accountCall : nameCall)(name)[2]), 'en');
      for (let i = 0; i < PIECES && token && !g.over(); i++) {
        const p = await put(g, 'more', cc, 'en', nextCall(token)[2]).then((d) => nextPiece(d, 'en'), () => null);
        if (!p?.rows.length) break;
        rows = rows.concat(p.rows);
        token = p.token;
      }
      return [...new Map(rows.map((r) => [r.appId, r])).values()];
    },
    async suggest(term, cc, lang = 'en') {
      const d = await put(now, 'suggest', cc, lang, JSON.stringify([[null, [term], [10], [2, 1], 4]]));
      return list(at(d, 0, 0)).map((x) => x?.[0]).filter((x) => typeof x === 'string' && x);
    },
    devName,
  };

  // many: how many items each() works on at a time (they only wait for their answers)
  function gate({ n = 1, gapMs = 700, pauses = 2, pauseMs = 60e3, maxGapMs = 4000, many = 500 } = {}) {
    const inner = makeGate({ n, gapMs, pauses, pauseMs, maxGapMs });
    const lines = new Map(); // kind|country|language -> calls that wait
    let senders = 0;
    let end = Infinity; // the time limit of each()
    const next = () => {
      // the line whose first call waits longest
      let best = null;
      for (const [k, l] of lines) if (!best || l[0].no0 < lines.get(best)[0].no0) best = k;
      const l = lines.get(best);
      const calls = l.splice(0, KINDS[l[0].kind][2]);
      if (!l.length) lines.delete(best);
      return calls;
    };
    let count = 0;
    async function send() {
      await sleep(waitMs); // what is asked at the same moment comes together
      while (lines.size) {
        const calls = next();
        const [{ kind, cc, hl }] = calls;
        const [rpc, page] = KINDS[kind];
        try {
          const codes = new Map();
          const got = await inner.ask(async () => {
            codes.clear();
            const m = await post(rpc, page, cc, calls.map((c) => c.call), { hl, codes });
            if (!m.size) throw new Error('empty answer');
            return m;
          });
          calls.forEach((c, i) => {
            const d = got.get(i + 1);
            const code = codes.get(i + 1);
            if (d != null) c.ok(d);
            // 5 = not found (an app that is not on Google Play, or not in this country)
            else if (code === 5) c.no(Object.assign(new Error('not found'), { status: 404 }));
            // no answer for this one alone: once more, with others
            else if (c.tries++) c.no(new Error(`no answer${code == null ? '' : ` (${code})`}`));
            else g.put(c);
          });
        } catch (e) {
          for (const c of calls) c.no(e);
        }
        await sleep(inner.gap);
        if (inner.stop) {
          for (const l of lines.values()) for (const c of l) c.no(new Error(`stopped (${inner.stop})`));
          lines.clear();
        }
      }
      senders--;
    }
    const g = {
      put(c) {
        if (inner.stop) return c.no(new Error(`stopped (${inner.stop})`));
        c.no0 = ++count;
        const k = `${c.kind}|${c.cc}|${c.hl}`;
        if (!lines.has(k)) lines.set(k, []);
        lines.get(k).push(c);
        if (senders < n) {
          senders++;
          send();
        }
      },
      async ask(fn) {
        if (inner.stop) throw new Error(`stopped (${inner.stop})`);
        now = g;
        try {
          return fn();
        } finally {
          now = null;
        }
      },
      // as makeGate's each, without a gap between the items (the requests have it)
      async each(items, fn, until = Infinity) {
        let i = 0;
        let cut = false;
        end = until;
        await Promise.all(
          Array.from({ length: Math.min(many, items.length) }, async () => {
            while (i < items.length) {
              if (inner.stop || g.over()) {
                cut = true;
                break;
              }
              const k = i++;
              try {
                await fn(items[k], k);
              } catch {}
            }
          }),
        );
        return !cut;
      },
      // after the time limit no further pieces of a search are asked for
      over: () => Date.now() > (typeof end === 'function' ? end() : end),
      // about the time that one app's page takes (discover.mjs listEndOf)
      per: (gapMs + 1500) / 50,
    };
    for (const k of ['stop', 'req', 'fail', 'paused', 'gap']) Object.defineProperty(g, k, { get: () => inner[k], set: (v) => (inner[k] = v), enumerable: true });
    return g;
  }
  return { client, gate };
}
