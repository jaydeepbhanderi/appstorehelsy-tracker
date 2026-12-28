// Which apps open a screen of their own when a phone call ends ("after call", scripts/aftercall.mjs says how that is known): the
// apps of the topics and of the Market, for the mark next to their icons. A job of its own (.github/workflows/aftercall.yml)
// after every run of the topics; no AI, and nothing is committed: its memory and the page's file are on Bunny Storage (ac/).
//
// A run
//   1. asks Google Play for the texts and the permissions of the apps that are due, two requests for 50 apps. Due are: apps never
//      read; the topics' main apps once a day; their small ones (topics.mjs isMain) and the Market's when they have an update (the
//      daily check reads the date), and each one every 10 to 17 days, because a text can change without an update; an app with a
//      mark at least every 3 days. The first time about 55,000 apps (2,200 requests), later about 8,000 a day.
//   2. reads the words on the screenshots of the apps that could have the screen (worthReading), when their pictures are new or
//      changed: with tesseract, a free program, on GitHub's machine. The first time about 20,000 pictures, later some hundred a
//      day. A run ends after MINUTES, the next one goes on.
//   3. writes the page's file, after each part.
// So a mark follows the latest version within a day: an update without the feature takes it away, one with it brings it.
//
//   ac/marks.json     { v: 1, at: ms of this check, n: apps read, a: { <appId>: { y: 1 = in the latest version, 0 = still named or
//                     there before, but not in the latest version, why: of a 0 (judge in aftercall.mjs), v: version, u: its date,
//                     q: the sentence that names it, w: the words of it, s: [numbers of the screenshots that show it], k: [the
//                     first two of them], ov: 1 = it may open over other apps, on: date of the update that brought it, off: that
//                     took it away (both only when seen here) } } }: only the apps with y
//   ac/state.json.gz  { v: 1, r: RULES, day: of the copy ac/bak.json.gz, mv: the Market check that was worked off, a: { <appId>:
//                     entry }, todo: { <appId>: [pictures to read] } }
//     entry: { c: day of the latest look, cc: the country it is asked in (left out: us), u: update date, p: 1 = sees calls + 2 =
//              over other apps (left out: not known), v: version, t: [sentence, words of it, sure], o: 1 = "What's new" says that
//              it was removed, h: the pictures that were read (hash), s: [[number, picture], …] those that show it, pu: the
//              update date before (while pictures are to be read), y, why, b: date of the update that brought the permission,
//              off, f: 1 = the latest look at the same version did not find it any more: a second look decides, r: 1 = marked by
//              older rules, and its pictures are still to be read by those of now, own: 1 = an app with calls of its own
//              (ownCalls; both only while pictures are to be read) }
// Texts and words of pictures are untrusted: they are only compared with fixed patterns; the page escapes what it shows.
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { judge, named, ownCalls, permsCall, permsOf, shown, tookOut, worthReading } from './aftercall.mjs';
import { APPS, readApps } from './apps.mjs';
import { bunnyStore } from './bunny.mjs';
import { followed } from './country.mjs';
import { APP, DAY, FIELDS, LISTING, detailsCall, detailsOf, listingOf, playPost } from './play.mjs';

const PER = 50; // apps in a request (Google's permission call takes no more)
const LOOK = 10; // the Market's apps are looked at again after 10 to 17 days
const MARKED = 3; // those with a mark after 3
const FORGET = 60; // days an app in no list any more is kept
const KEEP_GONE = 90; // days a "not any more" stays when nothing names it any more
const PICS = 12; // pictures of an app that are read
const MINUTES = 75; // of a run
// Raise RULES after a change of the rules in aftercall.mjs: then every app is read again, its pictures too. When the new rules only
// find less than those before, leave ALL as it is: then only the apps with a mark are read again (a minute instead of an hour).
const RULES = 3;
const ALL = 2;
const PIC = /^[A-Za-z0-9_-][A-Za-z0-9_\-/]{0,400}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;

export const newState = () => ({ v: 1, r: RULES, day: null, mv: null, a: {}, todo: {} });
export const today = (t) => Math.floor(t / DAY);
const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const hash = (l) => crypto.createHash('sha1').update(l.join(' ')).digest('base64url').slice(0, 10);
const spread = (id) => crypto.createHash('sha1').update(id).digest()[0] % 8;

// ---- What is due

// Map id -> { cc: the country it is asked in, u: the update date that is known, n: installs, top: 1 = a main app of a topic }.
// apps: the topics' apps (apps.mjs), looks: the data/once files, market: the Market's state (null: not now)
export function wanted(apps, looks, market, state) {
  const out = new Map();
  for (const [id, cc] of followed(apps, looks)) {
    const a = apps?.[id];
    if (APP.test(id)) out.set(id, a?.s ? { cc, u: Number.isFinite(a.upd) ? new Date(a.upd).toISOString().slice(0, 10) : undefined, n: a.inst0 || 0 } : { cc, top: 1 });
  }
  for (const [id, a] of Object.entries(market?.apps || {})) if (APP.test(id) && !out.has(id)) out.set(id, { cc: /^[a-z]{2}$/.test(a.cc || '') ? a.cc : 'us', u: DATE.test(a.upd || '') ? a.upd : undefined, n: a.n || 0 });
  // (an app with a mark that is in no list any more: Search and the developers' pages still show it)
  for (const [id, e] of Object.entries(state?.a || {})) if (e.y != null && !out.has(id)) out.set(id, { cc: e.cc || 'us', n: 0 });
  return out;
}
export function dueApps(state, want, day) {
  const L = [];
  for (const [id, w] of want) {
    const e = state.a[id];
    const ago = e ? day - e.c : Infinity;
    if (ago < 1) continue;
    if (!e || w.top || e.f || (w.u && w.u !== e.u) || ago >= (e.y != null ? MARKED : LOOK + spread(id))) L.push([id, w, !w.top, e ? 1 : 0, -(w.n || 0)]);
  }
  return L.sort((a, b) => a[2] - b[2] || a[3] - b[3] || a[4] - b[4]).map(([id, w]) => [id, w.cc]);
}

// ---- One app

// An app just read into what is known of it. x: { u, v, perm: permsOf(), t: named(), out: tookOut(), sh: [picture, …], own: ownCalls() }
// -> { e: its new entry, read: [pictures] to read (null: none) }
export function take(was, x, day) {
  const sh = x.sh.filter((k) => PIC.test(k)).slice(0, PICS);
  const date = DATE.test(x.u || '') ? x.u : '';
  const e = { c: day, u: date || was?.u || '' };
  // (no list of permissions: the one read last counts)
  const p = x.perm ? x.perm.phone + 2 * x.perm.over : was?.p;
  if (p != null) e.p = p;
  if (x.t) e.t = [x.t.q, x.t.w, x.t.sure];
  if (x.out) e.o = 1;
  // the permission came with this update (known only when an earlier version was read here)
  if (p & 1) {
    if (was?.p != null && !(was.p & 1)) e.b = date || dateOf(day);
    else if (was?.b) e.b = was.b;
  }
  let read = null;
  if (worthReading({ phone: p & 1, over: p & 2, t: x.t }) || was?.s?.length) {
    const h = hash(sh);
    if (was?.h === h || !sh.length) Object.assign(e, { h, s: sh.length ? was?.s || [] : [] });
    else {
      // (until they are read: the pictures known to show it that are still there)
      read = sh;
      e.s = (was?.s || []).filter(([, k]) => sh.includes(k)).map(([, k]) => [sh.indexOf(k) + 1, k]);
      if (was) e.pu = was.pu ?? was.u;
      if (x.own) e.own = 1;
    }
  }
  if (x.t || e.s?.length || was?.y != null || read) e.v = String(x.v || '').slice(0, 40);
  if (read && was?.r) e.r = 1;
  settle(e, was, day, !!read);
  // The same version cannot lose it: this answer may be an old one, or one of two listings on trial. A second look decides.
  if (was?.y === 1 && e.y === 0 && was.u === e.u && was.v === e.v && !was.f) return { e: { ...was, c: day, f: 1 }, read: null };
  return { e, read };
}
// Has it the screen? wait: its pictures are still to be read. was.r: marked by older rules; when those of now find nothing, it was a
// mistake: it is not shown as one that had the screen before.
export function settle(e, was, day, wait = false) {
  const { y, why } = judge({ phone: e.p == null ? null : e.p & 1, t: e.t && { sure: e.t[2] }, out: e.o, s: wait && !e.s?.length ? null : e.s || [] }, was?.r && !wait ? null : was?.y ?? null);
  for (const k of ['y', 'why', 'off']) delete e[k];
  if (y == null) return e;
  if (y === 1) return Object.assign(e, { y });
  const before = was?.pu ?? was?.u ?? '';
  const off = was?.y === 1 ? (e.u > before ? e.u : dateOf(day)) : was?.off;
  // Named nowhere any more: it is shown for a while after an update took it away, not at all when nobody saw it here.
  if (!e.t && !e.s?.length && !e.o && (!off || day - Date.parse(off) / DAY > KEEP_GONE)) return e;
  return Object.assign(e, { y, why, ...(off ? { off } : {}) });
}
// Its pictures are read. hits: [[number, picture], …] those that show it
export function pictures(was, keys, hits, day) {
  const { pu, r, own, ...e } = { ...was, h: hash(keys), s: hits };
  return settle(e, was, day);
}

// ---- Google Play

// Texts and permissions of apps into the state. list: [[id, country], …]. Three requests at a time.
// -> { asked, got, left: not asked, stop: why it ended before the end (null: it did not) }
export async function askApps(list, { post, state, day, minutes = MINUTES, lanes = 3, gapMs = 250, log = console.log, save = async () => {}, saveMs = 5 * 60e3 }) {
  const jobs = [];
  const by = new Map();
  // (in the order of the list, so the topics' apps come first)
  for (const [id, cc] of list) {
    const l = by.get(cc) || by.set(cc, []).get(cc);
    l.push(id);
    if (l.length === PER) {
      jobs.push([cc, l]);
      by.delete(cc);
    }
  }
  for (const [cc, l] of by) jobs.push([cc, l]);
  const st = { asked: 0, got: 0, left: 0, stop: null };
  const end = Date.now() + minutes * 60e3;
  let bad = 0;
  let next = 0;
  let saved = Date.now();
  const ask = async (cc, l) => {
    for (let t = 1; ; t++) {
      try {
        const [texts, perms] = await Promise.all([post('Ws7gDc', '/store/apps/details', cc, l.map((id) => detailsCall(id, [...FIELDS, ...LISTING]))), post('xdSrCf', '/store/apps/details', cc, l.map((id) => permsCall(id)[2]))]);
        if (!texts.size || !perms.size) throw new Error('empty answer');
        return [texts, perms];
      } catch (e) {
        if (e.status === 429 || e.status === 503) st.stop = 'Google Play asked to slow down';
        if (st.stop || t >= 3) throw e;
        await new Promise((ok) => setTimeout(ok, 2000 * t));
      }
    }
  };
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < jobs.length && !st.stop) {
        if (Date.now() > end) {
          st.stop = `${minutes} minutes are over`;
          break;
        }
        const [cc, l] = jobs[next++];
        let got;
        try {
          got = await ask(cc, l);
        } catch (e) {
          log(`::warning::Texts and permissions of ${l.length} apps (${cc}): ${String(e.message).slice(0, 120)}`);
          if (++bad >= 5) st.stop ||= 'too many failed requests';
          continue;
        }
        l.forEach((id, i) => {
          const d = got[0].get(i + 1);
          const a = detailsOf(d);
          const was = state.a[id];
          st.asked++;
          // not on Google Play in this country (or not any more): it stays as it was
          if (!a) {
            state.a[id] = { ...(was || { u: '' }), c: day, ...(cc === 'us' ? {} : { cc }) };
            return;
          }
          const L = listingOf(d);
          const t = named({ t: a.t, s: L.s, d: L.d, g: a.g, gm: a.gm });
          const r = take(was, { u: a.upd, v: L.ver, perm: permsOf(got[1].get(i + 1)), t, out: tookOut(L.nw), sh: L.sh.map(([k]) => k), own: ownCalls(a) }, day);
          state.a[id] = cc === 'us' ? r.e : { ...r.e, cc };
          if (r.read) state.todo[id] = r.read;
          else delete state.todo[id];
          st.got++;
        });
        if (Date.now() - saved > saveMs) {
          saved = Date.now();
          await save();
        }
        await new Promise((ok) => setTimeout(ok, gapMs));
      }
    }),
  );
  st.left = list.length - st.asked;
  return st;
}

// ---- The words on pictures

const IMG = 'https://play-lh.googleusercontent.com/';
// A picture of Google Play: its bytes, '' = it is not there, null = it could not be loaded now.
export async function picture(key, { http = globalThis.fetch, waitMs = 1000 } = {}) {
  for (let t = 1; ; t++) {
    try {
      const res = await http(`${IMG}${key}=h1000-rj`, { signal: AbortSignal.timeout(30000), redirect: 'error' });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status >= 400 && res.status < 500 && res.status !== 429) return '';
    } catch {}
    if (t >= 3) return null;
    await new Promise((ok) => setTimeout(ok, waitMs * t));
  }
}
// Reads a picture with tesseract (sparse text, English). The program gets nothing of this job's settings (no password).
export const reader = () => (bytes) =>
  new Promise((ok) => {
    const p = spawn('tesseract', ['-', '-', '--psm', '11', '-l', 'eng'], { env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [];
    const timer = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.stdout.on('data', (b) => out.push(b));
    p.stdin.on('error', () => {});
    p.on('error', () => (clearTimeout(timer), ok(null)));
    p.on('close', () => (clearTimeout(timer), ok(Buffer.concat(out).toString('utf8').replace(/\s+/g, ' ').trim())));
    p.stdin.end(bytes);
  });
// Is tesseract there? On GitHub's machine it is installed when it is needed (about 20 seconds).
export function haveReader(log = console.log) {
  const there = () => spawnSync('tesseract', ['--version'], { stdio: 'ignore' }).status === 0;
  if (there()) return true;
  if (process.env.GITHUB_ACTIONS === 'true') {
    const env = { PATH: process.env.PATH, DEBIAN_FRONTEND: 'noninteractive' };
    for (const a of [['update', '-qq'], ['install', '-y', '-qq', '--no-install-recommends', 'tesseract-ocr', 'tesseract-ocr-eng']]) spawnSync('sudo', ['apt-get', ...a], { env, stdio: ['ignore', 'ignore', 'inherit'], timeout: 240e3 });
    if (there()) return true;
  }
  log('::warning::tesseract is not there: no screenshots are read now, the next run tries again.');
  return false;
}
// The pictures of state.todo, the topics' apps first (top: only theirs), then by installs. -> { apps, pics, left, stop }
export async function readPictures({ state, want, day, top = false, load = picture, read = reader(), minutes = MINUTES, lanes = (os.availableParallelism?.() || 2) + 2, save = async () => {}, saveMs = 5 * 60e3 }) {
  const order = (id) => (want.get(id)?.top ? Infinity : want.get(id)?.n || 0);
  const ids = Object.keys(state.todo).filter((id) => !top || want.get(id)?.top).sort((a, b) => (order(b) > order(a)) - (order(b) < order(a)));
  const st = { apps: 0, pics: 0, left: 0, stop: null };
  const end = Date.now() + minutes * 60e3;
  let next = 0;
  let saved = Date.now();
  let failed = 0;
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < ids.length && !st.stop) {
        if (Date.now() > end) {
          st.stop = `${minutes} minutes are over`;
          break;
        }
        const id = ids[next++];
        const keys = state.todo[id];
        const hits = [];
        let all = true;
        for (const [i, k] of keys.entries()) {
          if (keys.indexOf(k) < i) continue; // (the same picture again, e.g. for tablets)
          const b = await load(k);
          const words = b ? await read(b) : b;
          if (words == null) {
            all = false;
            break;
          }
          st.pics++;
          if (words && shown(words, !!state.a[id]?.own)) hits.push([i + 1, k]);
        }
        // (a picture could not be loaded or read: the next run tries again)
        if (!all) {
          if (++failed >= 20) st.stop ||= 'the pictures could not be read';
          continue;
        }
        failed = 0;
        state.a[id] = pictures(state.a[id], keys, hits, day);
        delete state.todo[id];
        st.apps++;
        if (Date.now() - saved > saveMs) {
          saved = Date.now();
          await save();
        }
      }
    }),
  );
  st.left = Object.keys(state.todo).length;
  return st;
}

// ---- The page's file and the memory

export function marksOf(state, at) {
  const a = {};
  for (const id of Object.keys(state.a).sort()) {
    const e = state.a[id];
    if (e.y == null) continue;
    a[id] = {
      y: e.y,
      ...(e.why ? { why: e.why } : {}),
      v: e.v || '',
      u: e.u || '',
      ...(e.t ? { q: e.t[0], w: e.t[1] } : {}),
      ...(e.s?.length ? { s: e.s.map(([n]) => n), k: e.s.slice(0, 2).map(([, k]) => k) } : {}),
      ...(e.p & 2 ? { ov: 1 } : {}),
      ...(e.y && e.b ? { on: e.b } : {}),
      ...(e.off ? { off: e.off } : {}),
    };
  }
  return { v: 1, at, n: Object.keys(state.a).length, a };
}
// Apps that are in no list any more leave the memory.
export function forget(state, want, day) {
  for (const [id, e] of Object.entries(state.a))
    if (!want.has(id) && e.y == null && day - e.c > FORGET) {
      delete state.a[id];
      delete state.todo[id];
    }
}
const pack = (s) => zlib.gzipSync(JSON.stringify(s), { level: 9 });
export function unpack(buf) {
  const s = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
  if (s?.v !== 1 || !s.a || !s.todo) throw new Error('not an after-call state file');
  return s;
}
// The memory, or its copy; null = none yet. A store that cannot be read is an error: a new memory never replaces one that is there.
export async function load(store, log = console.log) {
  let there = false;
  for (const f of ['ac/state.json.gz', 'ac/bak.json.gz']) {
    const buf = await store.get(f);
    if (!buf) continue;
    there = true;
    try {
      return unpack(buf);
    } catch (e) {
      log(`::warning::${f} could not be read (${e.message}).`);
    }
  }
  if (there) log('::warning::The after-call memory is damaged: everything is read again.');
  return null;
}
export async function saveAll(store, state, at) {
  const day = today(at);
  await store.put('ac/marks.json', JSON.stringify(marksOf(state, at)));
  const copy = state.day !== day;
  state.day = day;
  const buf = pack(state);
  await store.put('ac/state.json.gz', buf, 'application/gzip');
  if (copy) await store.put('ac/bak.json.gz', buf, 'application/gzip');
  return buf.length;
}

// ---- A run. store: { get(name), put(name, body, type) } on the whole Bunny zone; market(): the Market's state (null: none)
// (picture, read, minutes, ask, reading: for tests)
export async function run({ store, apps, looks, market, post, picture: getPic = picture, read, now = Date.now, log = console.log, ...o }) {
  const t0 = now();
  const day = today(t0);
  const minutes = () => Math.max(1, (o.minutes || MINUTES) - (now() - t0) / 60e3);
  const state = (await load(store, log)) || newState();
  if (state.r !== RULES) {
    const all = !(state.r >= ALL);
    log(`The rules changed: every app${all ? '' : ' with a mark'} is read again.`);
    for (const e of Object.values(state.a)) if (all || e.y != null) Object.assign(e, { c: 0, h: undefined, ...(e.y === 1 ? { r: 1 } : {}) });
    Object.assign(state, { r: RULES, ...(all ? { mv: null } : {}) });
  }
  const before = new Map(Object.entries(state.a).map(([id, e]) => [id, e.y ?? null]));
  const save = () => saveAll(store, state, now());
  const seconds = (t) => `${Math.round((now() - t) / 1000)} s`;
  let changed = false;
  let want;
  const askAll = async (what) => {
    const t = now();
    const L = dueApps(state, want, day);
    if (!L.length) return true;
    const r = await askApps(L, { post, state, day, log, save, minutes: minutes(), ...o.ask });
    log(`${what}: ${r.asked} apps asked, ${r.got} read, ${seconds(t)}${r.left ? `, ${r.left} left` : ''}${r.stop ? ` (${r.stop})` : ''}`);
    changed = true;
    await save();
    // (cut short: the next run goes on with the rest)
    return !r.stop && !r.left;
  };
  let words = read;
  const readAll = async (top) => {
    if (!Object.keys(state.todo).some((id) => !top || want.get(id)?.top)) return;
    if (words === undefined) words = haveReader(log) ? reader() : null;
    if (!words) return;
    const t = now();
    const r = await readPictures({ state, want, day, top, load: getPic, read: words, save, minutes: minutes(), ...o.reading });
    log(`Screenshots: ${r.pics} pictures of ${r.apps} apps read, ${seconds(t)}${!top && r.left ? `, ${r.left} apps left` : ''}${r.stop ? ` (${r.stop})` : ''}`);
    changed = true;
    await save();
  };
  // 1. the topics' apps, on the page at once
  want = wanted(apps, looks, null, state);
  const ok = await askAll('Topics');
  await readAll(true);
  // 2. the Market's, when its daily check brought new data
  if (ok) {
    let mv = null;
    try {
      const ix = JSON.parse(String((await store.get('m/index.json')) || 'null'));
      mv = ix ? `${ix.at}|${ix.cat ?? ''}` : null;
      const m = mv && mv !== state.mv ? await market() : null;
      if (m) {
        want = wanted(apps, looks, m, state);
        if (await askAll('Market')) state.mv = mv;
        forget(state, want, day);
      }
    } catch (e) {
      log(`::warning::The Market's data could not be read: ${e.message}`);
    }
  }
  // 3. the pictures still to be read
  await readAll(false);
  if (changed) await save();
  if (!changed) log('Nothing is due.');
  const all = Object.entries(state.a);
  const news = all.filter(([id, e]) => (e.y ?? null) !== (before.get(id) ?? null));
  log(`After call: ${all.filter(([, e]) => e.y === 1).length} apps have it, ${all.filter(([, e]) => e.y === 0).length} not in their latest version any more, of ${all.length} read.`);
  for (const [y, what] of [[1, 'Now with it'], [0, 'Not any more'], [null, 'No mark any more']]) {
    const l = news.filter(([, e]) => (e.y ?? null) === y).map(([id]) => id);
    if (l.length) log(`${what} (${l.length}): ${l.slice(0, 400).join(' ')}`);
  }
  return state;
}

const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  // node scripts/aftercall-job.mjs [--local <folder>]   --local: everything in a folder instead of Bunny (tests); the Market's
  // files are looked for there too (m/index.json, m/state.json.gz)
  const { loadState } = await import('./market.mjs');
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const json = (f) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    } catch {
      return null;
    }
  };
  const cfg = json('config.json');
  const args = process.argv.slice(2);
  const local = args.includes('--local') ? path.resolve(args[args.indexOf('--local') + 1] || '') : null;
  const store = local
    ? {
        get: async (f) => (fs.existsSync(path.join(local, f)) ? fs.readFileSync(path.join(local, f)) : null),
        put: async (f, body) => {
          fs.mkdirSync(path.dirname(path.join(local, f)), { recursive: true });
          fs.writeFileSync(path.join(local, f), body);
        },
      }
    : bunnyStore({ host: cfg?.bunny?.storageHost, zone: cfg?.bunny?.storageZone, password: process.env.BUNNY_STORAGE_PASSWORD });
  const dir = path.join(ROOT, 'data/once');
  const looks = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => json(`data/once/${f}`)) : [];
  if (!fs.existsSync(path.join(ROOT, APPS))) throw new Error(`${APPS} is not there`);
  const apps = readApps(ROOT);
  await run({ store, apps, looks, market: () => loadState({ get: (f) => store.get(`m/${f}`) }), post: playPost() });
}
