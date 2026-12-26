// The page "Ads" (the owner alone): the Google ads of many apps and companies at once. What is typed or picked there goes into the line of read.mjs, every
// company once; one that is in the owner's own tool already is copied from there. What was read stands in the tables cos and coads (company.mjs).
//
//   POST /search/many   { add: lines, each the link or ID of an app, the link of a developer's page, or a company's name }, or one of { again: a company or
//                       row, stop: a row, drop: a company or row, pick: [a row, the advertiser that the owner chose for it] }. Answers like the next one, with
//                       said: [[the line, what became of it, its name], …]: new, line, here, many: see add() in read.mjs; panel: the company is one of the tool's
//                       list; none: not on Google Play; what: not understood. 409 soon: again, while its last reading is not over
//   GET /search/many.json[?v=<v of the last answer>]   { v, hp: see helper() in read.mjs, line: [the companies in the line, see lineOf()], no: [those that
//                       brought nothing], per: s that a company takes in the line, all: s until the last one is here (null = not known), co: [those that are ready: { id, at, … see
//                       cos in company.mjs }] and a: { app: [title, icon] } (both only when v is another one than asked with), miss: 1 = some titles still come }
//   GET /search/many.json?co=<company>   { id, at, v: as in cos, g: all of its ads, apps: [[ads, running, the app as in search.mjs row()], …] }
//   GET /search/many.json?co=<company>&app=<app>   { g: its ads for this app. Of a company of the tool's list: all ads of the app, whoever pays for them, as on the
//                       app's own page (g.adv: x.co = the company) }
//
// G: what it needs of search.mjs: behind([apps]) -> Map app -> { t, ic, dc, dev, legal }, first([accounts]) -> Map account -> its first app, fill([apps]) -> Map app -> as in
// the table apps, later([apps]) -> true = these come after the answer, wait(promise): goes on after the answer, row(id, app)
import { MANY, allOf, fail, listed, text } from './ads.mjs';
import { copy } from './company.mjs';
import { add, helper, namesOf, stop, toldOf, want } from './read.mjs';
import { APP, DAY } from '../scripts/play.mjs';

const LINES = 50; // at a time
const OLD = 6 * 36e5; // a company of the tool's list is copied again when it is opened
const ENDED = 30 * DAY; // so long one that brought nothing is shown
const [H, O] = [110e3, 50e3]; // ms that a company needs: until its list is read (the tool's helper), and until its ads are opened, when no other one tells yet
const json = JSON.stringify;

// ---- What was typed. -> [{ q: the line, app, link: 1 = by a link, acc: account, name }]; none of the three = not understood
export function linesOf(s) {
  const out = [];
  const put = (x) => {
    const k = (y) => y.app || y.acc || (y.name || y.q).toLowerCase();
    if (!out.some((y) => k(y) === k(x))) out.push(x);
  };
  for (const l of String(s ?? '').slice(0, 5e4).split(/[\r\n]+/)) {
    const q = text(l, 400);
    if (!q) continue;
    const links = [...q.matchAll(/(?:play\.google\.[a-z.]+\/\S*?|market:\/\/details)\?(?:[^\s?]*?&)?id=([A-Za-z]\w*(?:\.\w+)+)/g), ...q.matchAll(/#[\w-]+\/app\/([A-Za-z]\w*(?:\.\w+)+)/g)].map((m) => m[1]);
    const words = q.split(/[\s,;]+/).filter(Boolean);
    const dev = /play\.google\.[a-z.]+\/store\/apps\/dev(eloper)?\/?\?(?:[^\s?]*?&)?id=([^\s&#]+)/.exec(q);
    if (links.length) for (const app of links) put({ q: links.length > 1 ? app : q, ...(APP.test(app) ? { app, link: 1 } : {}) });
    else if (dev) {
      let n = dev[2];
      try {
        n = decodeURIComponent(n.replace(/\+/g, ' '));
      } catch {}
      put({ q, ...(/^\d{1,24}$/.test(n) ? { acc: n } : { name: text(n, 100) }) });
    } else if (words.every((w) => APP.test(w))) for (const app of words) put({ q: app, app });
    else put({ q, ...(/:\/\//.test(q) || (q.match(/\p{L}|\p{N}/gu) || []).length < 2 ? {} : { name: q.slice(0, 100) }) });
  }
  return out;
}

async function typed(env, s, now, G) {
  const L = linesOf(s);
  const said = L.map((x, i) => [x.q, i >= LINES ? 'many' : x.app || x.acc || x.name ? '' : 'what', x.name || '']);
  const each = (f) => L.forEach((x, i) => said[i][1] || f(x, i));
  // (of a developer's account the first app stands for all)
  const accs = [];
  each((x) => x.acc && accs.push(x.acc));
  const F = accs.length ? await G.first(accs) : new Map();
  each((x, i) => {
    if (x.acc && !Object.assign(x, { app: F.get(x.acc), link: 1 }).app) said[i][1] = 'none';
  });
  const ids = [];
  each((x) => x.app && ids.push(x.app));
  const P = ids.length ? await G.behind([...new Set(ids)]) : new Map();
  each((x, i) => {
    if (!x.app || P.has(x.app)) return;
    // ("Booking.com" is a company's name)
    if (!x.link && x.app.split('.').length === 2) [x.name, x.app] = [x.app, ''];
    else said[i][1] = 'none';
  });
  const W = new Map((await env.DB.prepare("SELECT id, json_extract(v, '$.w.name') AS n FROM ads WHERE id IN (SELECT value FROM json_each(?))").bind(json(ids)).all()).results.map((x) => [x.id, x.n]));
  const K = await listed(env, L.map((x) => (x.app ? { id: x.app, ...P.get(x.app) } : { name: x.name || '-' })));
  const [todo, own] = [[], new Map()];
  each((x, i) => {
    const p = P.get(x.app);
    said[i][2] = (x.acc && p?.dev) || p?.t || x.name;
    const a = { id: x.app || '', t: p?.t || x.name, as: said[i][2], ic: p?.ic || '', c: p?.dc || '', names: p ? namesOf(p, { name: W.get(x.app) }) : [x.name] };
    if (K[i]) {
      said[i][1] = 'panel';
      (own.get(K[i].k) || own.set(K[i].k, { co: K[i].co, apps: [] }).get(K[i].k)).apps.push(a);
    } else if (a.names.length) todo.push([i, a]);
    else said[i][1] = 'none';
  });
  if (own.size) await env.DB.batch([...own].flatMap(([k, x]) => [again(env, k, x.co, now), ...x.apps.filter((a) => a.id).map((a) => want(env, a, `k${k}`, now))]));
  const R = await add(env, todo.map(([, a]) => a), now);
  todo.forEach(([i], j) => (said[i][1] = R[j][0] === 'soon' ? 'here' : R[j][0]));
  return said;
}
// A company of the tool's list
const again = (env, k, co, now) => env.DB.prepare("INSERT INTO reads (id, at, t, st, v) VALUES (?1, ?2, 0, 'copy', ?3) ON CONFLICT (id) DO UPDATE SET at = excluded.at, t = 0, st = 'copy', v = excluded.v WHERE reads.st = 'done'").bind(`k${k}`, now, json({ t: co, names: [co], k, p: now }));

// A company that is ready, or one that brought nothing, is read once more. adv: the advertiser that the owner chose for it
async function reread(env, id, now, adv) {
  const c = adv ? null : await env.DB.prepare('SELECT v FROM cos WHERE id = ?').bind(id).first('v');
  const x = c && JSON.parse(c);
  if (x?.k) return again(env, x.k, x.n, now).run();
  const rd = x ? x.rd : id;
  const [r, w] = (await env.DB.batch([env.DB.prepare('SELECT v FROM reads WHERE id = ?').bind(rd || ''), env.DB.prepare('SELECT app, v FROM wants WHERE rd = ? ORDER BY at, app LIMIT 1').bind(rd || '')])).map((y) => y.results[0]);
  const v = r ? JSON.parse(r.v) : {};
  const a = w ? { ...JSON.parse(w.v), id: w.app } : { id: APP.test(rd || '') ? rd : '' };
  const one = adv && v.ch?.find((y) => y.id === adv);
  const names = one ? [one.n, ...(v.names || []).filter((n) => n !== one.n)] : x?.names || v.names || [];
  if (!names.length || (adv && !one)) throw fail('none');
  const ids = one ? [one.id] : x ? x.adv.map((y) => y.id) : v.ids;
  const [[res]] = await add(env, [{ ...a, t: v.t || a.t || names[0], names, ...(rd ? { rd } : {}), ...(ids ? { ids } : {}) }], now, true);
  if (['many', 'soon'].includes(res)) throw fail(res);
}
const drop = (env, id) =>
  env.DB.batch([
    env.DB.prepare("UPDATE reads SET v = json_set(v, '$.hid', 1) WHERE (id = ?1 AND st IN ('done', 'tidy')) OR (json_extract(v, '$.ci') = ?1 AND st IN ('land', 'tidy'))").bind(id),
    env.DB.prepare('DELETE FROM coads WHERE co = ?').bind(id),
    env.DB.prepare('DELETE FROM cos WHERE id = ?').bind(id),
  ]);

// ---- The answers

const mid = (L, or) => (L.length ? L.sort((a, b) => a - b)[L.length >> 1] : or);
const OUT = "json_extract(v, '$.out')";
// A company in the line: { id, st, at, t: what was typed, n: its advertiser, or the name that is searched for, c: country, app: [[id, title, icon], …] at most 3 of those that were asked
// for, na: how many, a: ads listed so far, o: of them can be opened, u: not opened yet, k: apps with ads so far, sec: until its ads are here (null = not known), quiet: ms since something
// new came, er: 1 = the tool does not answer; try: [which one, of how many] when nobody has its developer's names and other companies are looked into (n: that one), see STEPS.try in read.mjs }
function lineOf(x, apps, sec, now) {
  const { v } = x;
  const on = ['list', 'open'].includes(x.st);
  const other = x.st === 'try' && [v.T ? Math.min((v.ti || 0) + 1, v.T.length) : 0, v.T?.length || 0];
  return { id: x.id, st: x.st, at: x.at, t: v.t || '', ...(other ? { try: other } : {}), n: v.adv?.[0]?.n || (other ? v.T?.[v.ti || 0]?.n || '' : v.names?.[x.st === 'find' ? v.k || 0 : 0]) || '', c: v.adv?.[0]?.c || apps[0]?.c || '', app: apps.slice(0, 3).map((a) => [a.id, a.t, a.ic]), na: apps.length, a: (on && v.n) || 0, o: (on && v.o) || 0, u: (on && v.u) || 0, k: (on && v.k) || 0, sec, quiet: other && !v.hold ? 0 : Math.max(0, now - (v.p || x.at)), er: v.er > 2 ? 1 : 0 };
}
export async function list(env, G, now, had = '') {
  const hp = await helper(env, now);
  const [rows, W, last, [sum]] = (
    await env.DB.batch([
      env.DB.prepare(`SELECT id, at, st, v FROM reads WHERE st NOT IN ('done', 'land', 'tidy') OR (st <> 'land' AND at > ? AND ${OUT} IN ('none', 'zero', 'pick', 'late', 'fail', 'known') AND json_extract(v, '$.hid') IS NULL) ORDER BY at, id`).bind(now - ENDED),
      env.DB.prepare(`SELECT w.app AS id, w.rd, w.v FROM wants w JOIN reads r ON r.id = w.rd WHERE r.st NOT IN ('done', 'land', 'tidy') OR ${OUT.replace('(v', '(r.v')} <> 'ok' ORDER BY w.at, w.app`),
      env.DB.prepare("SELECT json_extract(v, '$.s') * 1000 AS s, json_extract(v, '$.hd') AS h, json_extract(v, '$.z') AS z FROM reads WHERE json_extract(v, '$.hd') > 0 AND json_type(v, '$.T') IS NULL ORDER BY at DESC LIMIT 10"),
      env.DB.prepare('SELECT COUNT(*) AS n, MAX(at) AS t FROM cos'),
    ])
  ).map((x) => x.results);
  const by = new Map();
  for (const x of W) (by.get(x.rd) || by.set(x.rd, []).get(x.rd)).push({ ...JSON.parse(x.v), id: x.id });
  const all = rows.map((x) => ({ ...x, v: JSON.parse(x.v) }));
  // How long it takes, by the last ones
  const h = mid(last.map((x) => x.h - x.s).filter((ms) => ms > 15e3 && ms < 12e5), H);
  const o = mid(last.map((x) => x.z - x.h).filter((ms) => ms > 0 && ms < 12e5), O);
  const reads = hp?.s === 'on';
  const ORDER = ['copy', 'open', 'list', 'find', 'wait', 'try'];
  const L = all.filter((x) => !['done', 'tidy'].includes(x.st)).sort((x, y) => ORDER.indexOf(x.st) - ORDER.indexOf(y.st) || x.at - y.at);
  let t = 0;
  const line = L.map((x) => {
    const { v } = x;
    let ms = null;
    if (x.st === 'copy') ms = 5e3;
    else if (x.st === 'open') ms = v.o > v.u && v.hd ? Math.min(6e5, Math.max(1e4, ((now - v.hd) * v.u) / (v.o - v.u))) : o;
    else if (reads) {
      // (each of the other companies takes as long as one of the line)
      t += x.st === 'wait' ? h : x.st === 'try' ? h * Math.max(1, v.T ? v.T.length - (v.ti || 0) : 6) : Math.max(2e4, h - (now - v.s * 1000));
      ms = t + o;
    }
    return lineOf(x, by.get(x.id) || [], ms === null ? null : Math.round(ms / 1000), now);
  });
  const no = all
    .filter((x) => ['done', 'tidy'].includes(x.st) && !(x.v.out === 'known' && x.v.ok === 1))
    .sort((x, y) => y.at - x.at)
    .slice(0, 50)
    .map(({ id, at, v }) => ({ id, at, t: v.t || '', names: v.names || [], out: v.out, co: v.co || '', ok: v.ok ?? 0, app: (by.get(id) || []).slice(0, 3).map((a) => [a.id, a.t, a.ic]), na: by.get(id)?.length || 0, ...(v.out === 'pick' ? { ch: v.ch || [] } : {}), ...(v.T ? { T: toldOf(v) } : {}) }));
  const v = `${sum.n}-${sum.t || 0}`;
  // (all: when the ads of all are here. Where the company itself is still looked for nobody knows that)
  const sure = line.filter((x) => !x.try);
  const res = { v, hp, line, no, per: Math.round(h / 1000), all: sure.some((x) => x.sec === null) ? null : Math.max(0, ...sure.map((x) => x.sec)) };
  if (had === v) return res;
  const co = (await env.DB.prepare("SELECT id, at, json_remove(v, '$.adv', '$.names', '$.ask', '$.rd') AS v FROM cos ORDER BY at DESC LIMIT 500").all()).results.map(({ id, at, v: x }) => ({ id, at, ...JSON.parse(x) }));
  for (const x of co) x.top = (x.top || []).slice(0, 5);
  const ids = [...new Set(co.flatMap((x) => x.top.map(([id]) => id)))];
  const A = new Map((await env.DB.prepare("SELECT id, json_extract(v, '$.t') AS t, json_extract(v, '$.ic') AS ic FROM apps WHERE id IN (SELECT value FROM json_each(?))").bind(json(ids)).all()).results.map((x) => [x.id, [x.t, x.ic]]));
  // (the others are asked from Google Play after this answer, 100 at a time)
  const miss = ids.filter((id) => !A.has(id)).slice(0, 100);
  return { ...res, co, a: Object.fromEntries(A), ...(miss.length && (await G.later(miss)) ? { miss: 1 } : {}) };
}
// Companies of the tool's list that have to be copied anew: those with so many ads that no answer can wait for them, and those that an earlier version
// copied, with their newest 3,000 ads only. A few in a run of the timer. (all: 0 or none = to be copied; why: the timer was at it, and what came in between)
export async function renew(env, now) {
  const L = (await env.DB.prepare("SELECT id FROM cos WHERE id LIKE 'k%' AND ifnull(json_extract(v, '$.all'), 0) = 0 AND json_extract(v, '$.why') IS NULL ORDER BY at DESC LIMIT 3").all()).results;
  for (const { id } of L) {
    const said = (why) => env.DB.prepare("UPDATE cos SET v = json_set(v, '$.why', ?1) WHERE id = ?2 AND ifnull(json_extract(v, '$.why'), '') <> ?1 RETURNING v").bind(why, id).first('v');
    const v = await said('not finished');
    // (another run of the timer is at it)
    if (!v) continue;
    const { k, ask, rd } = JSON.parse(v);
    try {
      if (!(await copy(env, k, now, { ask, rd }))) await said('no ads');
    } catch (e) {
      console.error(`many: ${e.message}`);
      await said(String(e.message).slice(0, 200));
    }
  }
  return L.length;
}
export async function one(env, G, id, app, now) {
  const its = () => env.DB.prepare('SELECT at, v FROM cos WHERE id = ?').bind(id).first();
  let c = await its();
  if (!c) throw fail('none');
  const get = (a) => env.DB.prepare('SELECT v FROM coads WHERE co = ? AND app = ?').bind(id, a).first('v');
  if (app) {
    const g = await get(app);
    if (!g) throw fail('none');
    return { g: id[0] === 'k' ? await allOf(env, app, now) : JSON.parse(g) };
  }
  const { k, ask, rd, all } = JSON.parse(c.v);
  if (k && (!all || now - c.at > OLD)) {
    // (one with very many ads: the timer has the time for it)
    const later = (n) => n === -1 && env.DB.prepare("UPDATE cos SET v = json_remove(v, '$.all', '$.why') WHERE id = ?").bind(id).run();
    const again = copy(env, k, now, { ask, rd }, MANY).then(later).catch((e) => console.error(`many: ${e.message}`));
    // (a large company takes some seconds: meanwhile the page shows what is there)
    if (all) G.wait(again);
    else {
      await again;
      c = await its();
    }
  }
  const L = (await env.DB.prepare("SELECT app AS id, json_extract(v, '$.n') AS n, json_extract(v, '$.r') AS r FROM coads WHERE co = ? AND app <> '' ORDER BY n DESC, app LIMIT 400").bind(id).all()).results;
  const A = await G.fill(L.map((x) => x.id));
  return { id, at: c.at, v: JSON.parse(c.v), g: JSON.parse(await get('')), apps: L.map((x) => [x.n, x.r, A.has(x.id) ? G.row(x.id, A.get(x.id)) : { id: x.id }]) };
}

const ROW = /^(?:AR\d{5,30}|k\d{1,12}|n:.{1,100}|[A-Za-z]\w*(?:\.\w+)+)$/u;
// -> said (see above), when something was typed. After it: step() in read.mjs
export async function press(env, G, x, now) {
  const id = (k) => {
    if (typeof k !== 'string' || !ROW.test(k)) throw fail('id');
    return k;
  };
  if (typeof x?.add === 'string') return typed(env, x.add, now, G);
  if (x?.again) await reread(env, id(x.again), now);
  else if (Array.isArray(x?.pick)) await reread(env, id(x.pick[0]), now, id(x.pick[1]));
  else if (x?.drop) await drop(env, id(x.drop));
  else if (x?.stop) await stop(env, id(x.stop));
  else throw fail('id');
}
