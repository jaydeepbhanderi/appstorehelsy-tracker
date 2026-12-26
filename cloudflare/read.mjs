// The Google ads of companies that are not in the owner's list: from the button "Get its Google ads" on the page of an app's marketing sources (ads.mjs),
// and from the page "Ads" (many.mjs) for many apps and companies at once. Only the owner has them. They wait in a line. A company is read once, for
// all its apps. The owner's own tool (COMPANIES, see ads.mjs) asks Google, in its own way and at its own pace: for that it gets an entry for a short
// time, named "TEMP – <company>", which goes away again when the ads are read. So the company does not become one of the list, and nothing of it is
// followed. The ads that the tool has listed are opened here, most of them (preview.mjs); what this program does not know is left to the tool.
//
//   POST /search/read              { id: <app id> } starts it, { id, stop: 1 } ends it: both answer as the next one
//   GET /search/read.json?id=<app id>   how far it is: { id, st: the state below ('' = never asked for), at: ms of the click, out: how it
//                                  ended, … see view(), hp: the tool's helper, see helper() }; the page asks for it every few seconds, and
//                                  that takes it a step further
//
// The tables: wants { app, at: ms when it was asked for, rd: its row in reads, v: JSON { t: title, ic: icon, c: country, names: [behind it] } } and
// reads { id: the first app that was asked for, or n:<name>, at: ms of the click, t: ms before which it is left alone, st, v: JSON }.
// st, one after the other:
//   wait   others are before it in the line
//   find   Google's ad library is searched for the names of the company
//   try    no advertiser there has one of them. Other companies that can be behind the app (who.mjs) are looked into, one after the other: the newest ads of each
//          one (TRY). The one with an ad for the app is it. Only while no other company waits: that one comes first
//   list   the list of that advertiser's ads is read, the newest first (PAGES)
//   open   the ads are opened: which app each one is for, its texts, video or picture. Meanwhile the next company of the line begins
//   land   its ads show (tables cos and coads, see company.mjs), but some still come: its older ads (up to ALL, only while no other company waits), the
//          countries of the ads of the apps that were asked for (up to LOOK of each), and what is behind a picture. The tool asks Google for these last,
//          after its own lists of the day, so it can take hours: LATE at most
//   tidy   it is over, the entry goes away: first what waits in the tool's queue, REST later the rest
//   copy   a company of the tool's own list: its ads are there already
//   done   over. v.out: ok, zero (it has no ads), none (no such advertiser, and none of the others is it), pick (v.ch: advertisers with a similar name: the owner chooses one),
//          known (the tool has the advertiser already: v.co, v.ok), stop (by the owner), late (the tool's helper read nothing for two days), fail
//          (Google did not answer), kept (the owner gave the entry another name: it stays, v.co)
//
// Every statement for the tool's tables reaches only this entry (by its name and time) and what hangs on it, never anything else there.
import { AR, MANY, NAMES, bare as plain, fail, googleAds, googleOf, nameKey, rowsOf, sameName, text } from './ads.mjs';
import { advOf, copy, countOf, gOf, gather, idOf, save } from './company.mjs';
import { TEMP } from './logins.mjs';
import { filesOf, isPreview, kindOf, previewOf } from './preview.mjs';
import { near, stem } from './who.mjs';
import { DAY } from '../scripts/play.mjs';

const MIN = 60e3;
const LOCK = MIN; // a step has ended by then
const PAGES = [2, 1]; // 100 ads each: of one advertiser, and of each one when there are several
const [ALL, EACH] = [10, 5]; // the same with its older ads: of all of them together, and of each one at least (what small ones leave goes to a large one)
const OPEN = 40; // ads opened here in a step
const RUN = 600; // the same in a run of the timer (it may ask others 1,000 times)
const LOOK = 15; // ads of an app whose countries are asked for (a question to Google for each; of several apps of a company twice as many together)
const TRIES = 3; // of a question that Google does not answer
const QUIET = 6 * MIN; // nothing new for so long: what is still missing does not come
const REST = 4 * MIN; // what was on its way for the entry has come back by then
const LATE = 2 * DAY;
const SLOW = 5 * MIN; // between two steps in the state land, while nothing new comes
const SOON = 10e3; // between two others, while something is on its way
const TAB = 6 * MIN; // the helper's tab is closed (one with nothing to do asks every 5 minutes)
const WAIT = 50; // companies in the line at most
const PER_DAY = 100;
const BUSY = 3; // whose ads are opened at the same time
const TRY = [3, 1]; // pages of a company that can be behind an app: of its largest advertiser when much speaks for it, and of the others
const [SAME, TRIED, SOME] = [4, 30, 10]; // its advertisers at most; apps a day whose company is looked for like this, and how many of them before the tool's own lists
const ODD = 1000; // ads left to the tool
// The tool's own next steps for a company (its apps and accounts on Google Play, the state of its ads): not for this one. They stand in its queue
// for much later, so it does not add them by itself, and go away with the entry.
const PARK = ['resolve', 'playcheck', 'appcheck', 'campaign'];

const sec = (ms) => Math.floor(ms / 1000);
const json = JSON.stringify;
// The names behind an app: { legal, dev } of Google Play, and the holder of its AdMob account
export const namesOf = (p, w) => [p?.legal, w?.name, p?.dev].map((x) => text(x, 100)).filter((n, i, L) => n.length > 1 && L.findIndex((x) => sameName(x, n)) === i);
const addNames = (v, L) => {
  for (const n of L) if (v.names.length < 8 && !v.names.some((x) => sameName(x, n))) v.names.push(n);
};

// ---- The tool's tables. ?1, ?2 = the entry's name and time (s)
const MY = '(SELECT id FROM companies WHERE name = ?1 AND created_at = ?2)';
const THEIR = `(SELECT ar_id FROM advertisers WHERE company_id = ${MY})`; // its advertisers
const CR = `(SELECT cr_id FROM creatives WHERE ar_id IN ${THEIR})`; // their ads
const BLANK = 'NOT EXISTS (SELECT 1 FROM creative_assets a WHERE a.cr_id = c.cr_id AND a.vidx = 0)'; // an ad c without its texts and pictures
const ASKED = 'ifnull(c.vars_at, 0) > 1 OR c.vars_try < 0'; // one whose countries Google was asked for (see countries())
const CLOSED = `c.preview_url IS NOT NULL AND NOT EXISTS (SELECT 1 FROM creative_packages p WHERE p.cr_id = c.cr_id) AND ${BLANK}`; // one that was not opened yet
const tool = async (env, v, list) => (await env.COMPANIES.batch(list.map(([sql, ...a]) => env.COMPANIES.prepare(sql).bind(v.m, v.s, ...a)))).map((x) => x.results);
const SEEN = "SELECT (SELECT value FROM settings WHERE key = 'assist_seen_at') AS t FROM companies WHERE name = ?1 AND created_at = ?2"; // t: s when its helper's tab was heard of last
// Something for the tool to do for this entry (when it does not wait there already)
const job = (now, kind, what, first, after = 0) => [
  `INSERT INTO jobs (company_id, kind, payload, priority, created_at, updated_at, run_after) SELECT id, ?4, ?5, ?6, ?3, ?3, ?7 FROM companies WHERE name = ?1 AND created_at = ?2 AND NOT EXISTS (SELECT 1 FROM jobs WHERE company_id = companies.id AND kind = ?4 AND payload = ?5 AND state IN ('queued', 'running'))`,
  sec(now), kind, json(what), first, after,
];
const LIST = (id) => ({ arId: id, mode: 'baseline' });
const search = (now, name) => [[`INSERT OR IGNORE INTO legal_names (company_id, name, created_at) SELECT id, ?4, ?3 FROM companies WHERE name = ?1 AND created_at = ?2`, sec(now), name], job(now, 'discover', { name }, 1)];
// The entry's advertisers go, with all that hangs on them. but: [those that stay]
const away = (but = []) => {
  const its = `(SELECT ar_id FROM advertisers WHERE company_id = ${MY} AND ar_id NOT IN (SELECT value FROM json_each(?3)))`;
  return [...['packages', 'assets', 'regions', 'variations'].map((t) => `DELETE FROM creative_${t} WHERE cr_id IN (SELECT cr_id FROM creatives WHERE ar_id IN ${its})`), ...['creatives', 'scan_state', 'advertisers'].map((t) => `DELETE FROM ${t} WHERE ar_id IN ${its}`)].map((sql) => [sql, json(but)]);
};
// (its apps there: by them the tool tells the right advertiser)
const APPS = (Q) => ["INSERT OR IGNORE INTO apps (company_id, pkg, title, first_seen, last_checked) SELECT o.id, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), ?2, ?2 FROM companies o, json_each(?3) AS j WHERE o.name = ?1 AND o.created_at = ?2", json(Q.map((x) => [x.id, x.t || x.id]))];

// ---- What was read, into this program's tables
// The same for all of its g's: once: ms when, up: ms when it was written, sn: how many ads were opened, su: could be but were not, sp: pictures without
// a link, cut: 1 = it has older ads too, part: 1 = it is still being read, and what still comes: cw: ads whose countries do, iw: pictures that Google is
// still asked about
const about = (v, now, more = {}) => ({ once: v.on || v.z || now, up: now, sn: v.o - v.u, su: v.u, sp: v.n - v.o, in: 0, co: [], ...(v.q ? { cut: 1 } : {}), ...more });
// last: it is over, or (state land) nearly; early: it ended too soon: then not in place of more ads that were read before. -> true = it stands there now
async function keep(S, last, early = false) {
  const { env, id, v, now, Q } = S;
  const W = await gather(env, THEIR, [v.m, v.s], now);
  const whole = last && !early && v.q !== 1;
  const land = S.st === 'land';
  const more = (app) => {
    const w = land ? (app ? v.A?.[app]?.[1] : v.w) : 0;
    return about(v, now, { ...(last ? {} : { part: 1 }), ...(w ? { cw: w } : {}), ...(land && v.i ? { iw: v.i } : {}) });
  };
  // The page of every app of this company that somebody opened here, today or earlier: until the ads are all here, only when it had fewer; one that nobody
  // asked for also only when it is none of the owner's list
  const asked = new Set(Q.map((x) => x.id));
  const old = (await env.DB.prepare("SELECT id, ifnull(json_extract(v, '$.g.n'), 0) AS n, json_extract(v, '$.g.part') AS part, ifnull(json_extract(v, '$.g.in'), 0) + ifnull(json_array_length(v, '$.g.co'), 0) AS own FROM ads WHERE id IN (SELECT value FROM json_each(?))").bind(json([...asked, ...W.p.keys()])).all()).results;
  const put = [];
  for (const x of old) {
    if (!asked.has(x.id) && x.own) continue;
    const g = { ...gOf(W, x.id), ...more(x.id) };
    if (!(x.part || whole || (last ? x.n <= g.n : x.n < 1))) continue;
    // (it had ads when more of them were read, or others: none among the newest ones does not tell that it has none)
    if (x.n && !g.n && v.q) continue;
    if (!g.adv.length) g.adv = (v.adv || []).map((y) => ({ id: y.id, n: y.n, c: y.c, k: 0 }));
    put.push(env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2").bind(json(g), x.id));
  }
  if (put.length) await env.DB.batch(put);
  if (last) v.g = now;
  if (!last || !W.c.length) return false;
  // the company itself (hid: the owner took it off the page meanwhile)
  if (v.hid) return true;
  const adv = countOf(W, v.adv.map((x) => advOf(x.id, x.n, x.c)));
  v.ci ||= await idOf(env, v.adv);
  const { in: _, co: __, ...say } = more('');
  const names = [];
  for (const n of [...adv.map((x) => x.n), ...v.names]) if (!names.some((x) => sameName(x, n))) names.push(n);
  return save(env, v.ci, W, { n: adv[0].n || v.names[0], c: adv.find((x) => x.c)?.c || '', adv, names, ask: [...asked].slice(0, 100), rd: id, ...say }, more, whole);
}

// ---- The steps. S: { env, id, st, v, now, Q: [the apps that were asked for: { id, t, ic, c, names }], own: this program may open ads now, names: (app) -> more names
// behind it, leads: ([apps], [names]) -> companies that can be behind them (who.mjs), free: no other company waits, calm: and Google is asked for none, many: many companies have older ads to come, gap: ms until the next step }

// It is over. What waits for the entry in the tool's queue goes at once, and nothing new comes in.
async function over(S, out) {
  const { env, v, now } = S;
  v.out = out;
  // (one that was only looked into, state try)
  if (v.T && !v.adv) Object.assign(clear(v), { hold: 0 });
  // (stopped or late: with the ads that were found until then)
  if (v.adv && v.n && v.o > v.u) {
    if (await keep(S, true, out !== 'ok')) v.out = 'ok';
  } else if (v.adv && (out === 'ok' || out === 'zero')) await keep(S, true);
  v.e = now;
  if (!v.m) return 'done';
  await tool(env, v, [
    [`DELETE FROM jobs WHERE company_id = ${MY} AND state = 'queued' AND kind NOT IN ('${PARK.join("', '")}')`],
    [`UPDATE creatives SET state = 'done' WHERE state = 'pending' AND ar_id IN ${THEIR}`],
    [`UPDATE creatives SET vars_at = 1 WHERE vars_at IS NULL AND ar_id IN ${THEIR}`],
    // (those that a search found and that are not its own are free again: for another company, or when the owner chooses one of them)
    [v.adv ? `UPDATE advertisers SET approved = -1 WHERE company_id = ${MY}` : `DELETE FROM advertisers WHERE company_id = ${MY} AND NOT EXISTS (SELECT 1 FROM creatives c WHERE c.ar_id = advertisers.ar_id)`],
    ['UPDATE companies SET orphans_at = ?3 WHERE name = ?1 AND created_at = ?2', sec(now)],
  ]);
  return 'tidy';
}
// These advertisers are the company's: the tool reads the lists of their ads. The others that the search found go.
async function take(S, found) {
  const { env, v, now } = S;
  v.adv = found.sort((x, y) => (y.m || 0) - (x.m || 0)).slice(0, 5).map((x) => advOf(x.id, x.n, x.c, x.m));
  const ids = json(v.adv.map((x) => x.id));
  await tool(env, v, [
    [`UPDATE advertisers SET approved = 1 WHERE company_id = ${MY} AND ar_id IN (SELECT value FROM json_each(?3))`, ids],
    [`DELETE FROM advertisers WHERE company_id = ${MY} AND ar_id NOT IN (SELECT value FROM json_each(?3))`, ids],
    [`DELETE FROM jobs WHERE company_id = ${MY} AND kind IN ('discover', 'probe')`],
    [`DELETE FROM scan_state WHERE ar_id IN ${THEIR}`],
    ...v.adv.map((x) => job(now, 'list', LIST(x.id), 1)),
  ]);
  return 'list';
}
// How far the ads are: v.n listed, v.o of them can be opened, v.u not opened yet, v.a of an app, v.k: how many apps, v.w / v.i ads and pictures that Google is still
// asked about, v.tr: how often it did not answer, v.A: { app that was asked for: [its ads, those whose countries are asked for, those whose countries are known, all that
// Google was ever asked about] }.
async function look(S) {
  const { env, v, now, Q } = S;
  const got = await tool(env, v, [
    // (the tool has two ways to open an ad; in the one for those whose app it did not find it takes its texts and pictures too, and more at a time)
    [`UPDATE creatives SET state = 'done' WHERE state = 'pending' AND preview_url IS NOT NULL AND ar_id IN ${THEIR}`],
    // it asks Google about no ad that was not chosen for it (from -50 on; each try that brought nothing counts one up)
    [`UPDATE creatives SET vars_at = 1 WHERE vars_at IS NULL AND vars_try >= ${TRIES - 50} AND ar_id IN ${THEIR}`],
    [`SELECT COUNT(*) AS n, ifnull(SUM(c.preview_url IS NOT NULL), 0) AS o, ifnull(SUM(${CLOSED}), 0) AS u, ifnull(SUM(c.preview_url IS NOT NULL AND c.vars_at IS NULL), 0) AS w, ifnull(SUM(c.preview_url IS NULL AND c.vars_at IS NULL), 0) AS i, ifnull(SUM(CASE WHEN c.vars_at IS NULL THEN c.vars_try + 50 END), 0) AS tr FROM creatives c WHERE c.ar_id IN ${THEIR}`],
    [`SELECT COUNT(DISTINCT cr_id) AS a, COUNT(DISTINCT pkg) AS k FROM creative_packages WHERE cr_id IN ${CR}`],
    [`SELECT p.pkg AS p, COUNT(*) AS a, SUM(c.vars_at IS NULL) AS w, SUM(ifnull(c.vars_at, 0) > 1) AS l, SUM(${ASKED}) AS t, SUM(c.preview_url IS NOT NULL AND ${BLANK}) AS x FROM creatives c JOIN creative_packages p ON p.cr_id = c.cr_id WHERE c.ar_id IN ${THEIR} AND p.pkg IN (SELECT value FROM json_each(?3)) GROUP BY p.pkg`, json(Q.map((x) => x.id))],
    [`SELECT kind, state, json_extract(payload, '$.arId') AS ar FROM jobs WHERE company_id = ${MY} AND state IN ('queued', 'running', 'failed')`],
    [`SELECT ar_id AS id, pages, token IS NOT NULL AND finished_at IS NULL AS more FROM scan_state WHERE ar_id IN ${THEIR}`],
    [`SELECT c.cr_id AS cr, c.preview_url AS u FROM creatives c WHERE c.ar_id IN ${THEIR} AND c.preview_url IS NOT NULL AND ${BLANK} AND c.cr_id NOT IN (SELECT value FROM json_each(?3)) ORDER BY c.last_shown DESC, c.cr_id LIMIT ${OPEN}`, json(v.odd || [])],
  ]);
  const [ads, apps, its, jobs, scans, next] = got.slice(2);
  Object.assign(v, ads[0], apps[0]);
  v.A = Object.fromEntries(its.map((x) => [x.p, [x.a, x.w, x.l, x.t]]));
  const on = (kind, ar) => jobs.some((j) => j.kind === kind && (j.state === 'queued' || j.state === 'running') && (!ar || j.ar === ar));
  const pages = Object.fromEntries(scans.map((s) => [s.id, s.pages]));
  const was = v.x;
  v.x = [v.n, v.u, v.a, v.w, v.i, ...its.flatMap((x) => [x.l, x.x]), ...Object.values(pages)].join();
  if (v.x !== was) v.p = now;
  // (its extension opens Google for a list, but not for countries alone: see helper())
  v.hw = on('list') ? 1 : 0;
  return { on, pages, more: Object.fromEntries(scans.map((s) => [s.id, s.more])), next, bare: its.filter((x) => x.x).map((x) => x.p), failed: jobs.filter((j) => j.kind === 'list' && j.state === 'failed').length, run: jobs.some((j) => j.state === 'running') };
}
// Enough of these advertisers' lists: the tool stops there. (Its place in the list stays, for the older ones)
async function enough(S, L) {
  const { env, v, now } = S;
  v.q = 1;
  await tool(env, v, L.flatMap((x) => [
    [`DELETE FROM jobs WHERE company_id = ${MY} AND kind = 'list' AND json_extract(payload, '$.arId') = ?3`, x.id],
    [`UPDATE advertisers SET baseline_done = 1, last_scan_at = ?3, scan_from = ?3 WHERE ar_id = ?4 AND company_id = ${MY}`, sec(now), x.id],
  ]));
}
// The next ads are opened here. true = some were
async function open(S, s) {
  const { env, v, now } = S;
  if (!S.own || v.np > now || v.ot > 2) return false;
  const L = s.next.filter((x) => isPreview(x.u));
  // (a link of another form)
  if (L.length < s.next.length) v.odd = [...(v.odd || []), ...s.next.filter((x) => !L.includes(x)).map((x) => x.cr)].slice(-ODD);
  if (!L.length) return false;
  // (noted before: a program that does not come back from here leaves the ads to the tool after three times)
  await env.DB.prepare("UPDATE reads SET v = json_set(v, '$.ot', ?1) WHERE id = ?2").bind((v.ot || 0) + 1, S.id).run();
  let some = 3; // (of the kinds that are not known here: a few are kept, to learn them from)
  const { L: F, stop } = await filesOf(L.map((x) => x.u), (file) => previewOf(file) || { raw: some-- > 0 && kindOf(file) });
  v.ot = 0;
  const [got, odd, raw] = [[], [], []];
  let bad = 0;
  F.forEach((f, i) => {
    if (!f) return;
    S.files++;
    const { cr } = L[i];
    if (f.status !== 200) return f.status === 400 || f.status === 404 ? odd.push(cr) : bad++;
    if (f.x.pkgs) return got.push([cr, f.x.pkgs, ...['headline', 'description', 'ytId', 'image', 'layout', 'cta'].map((k) => f.x.a[k] || null)]);
    odd.push(cr);
    if (f.x.raw) raw.push([cr, f.x.raw]);
  });
  if (got.length) {
    const J = json(got);
    const own = `json_extract(j.value, '$[0]') IN ${CR}`;
    await tool(env, v, [
      [`INSERT OR IGNORE INTO creative_packages (cr_id, pkg) SELECT json_extract(j.value, '$[0]'), p.value FROM json_each(?3) AS j, json_each(j.value, '$[1]') AS p WHERE ${own}`, J],
      [`INSERT INTO creative_assets (cr_id, vidx, headline, description, yt_id, image_url, layout, cta, fetched_at) SELECT json_extract(j.value, '$[0]'), 0, ${[2, 3, 4, 5, 6, 7].map((k) => `json_extract(j.value, '$[${k}]')`).join(', ')}, ?4 FROM json_each(?3) AS j WHERE ${own} ON CONFLICT (cr_id, vidx) DO NOTHING`, J, sec(now)],
    ]);
  }
  for (const [cr, { k, s: file }] of raw)
    await env.DB.prepare('INSERT OR IGNORE INTO raws (id, at, k, v) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM raws WHERE k = ?3) < 3 AND (SELECT COUNT(*) FROM raws) < 60').bind(cr, now, k, file).run().catch((e) => console.error(`read: raw: ${e.message}`));
  v.odd = [...(v.odd || []), ...odd].slice(-ODD);
  v.os = (v.os || 0) + got.length;
  // (for the page, until the next look)
  v.u = Math.max(0, v.u - got.length);
  // (this run of the program may ask no more: the next one goes on, see timer())
  if (stop) [S.own, S.files] = [false, S.files + RUN];
  // Google wants a rest, or does not answer: the tool goes on alone for a while
  else if (bad > 2 && bad > got.length) v.np = now + 10 * MIN;
  S.gap = 1000;
  return true;
}
// What this program cannot open is left to the tool. An ad that does not open is tried in three rounds. true = something is still to be opened
async function leave(S, s) {
  const { env, v, now } = S;
  if (!v.u) return false;
  const mine = v.ot > 2 || v.np > now ? 0 : s.next.length; // (this program opens these)
  if (s.on('orphan') || (mine && v.u <= mine)) return v.j <= 3 || mine > 0;
  v.j = v.h === v.u ? v.j + 1 : 1;
  v.h = v.u;
  if (v.j <= 3) await tool(env, v, [job(now, 'orphan', {}, 3)]);
  return v.j <= 3 || mine > 0;
}
// Ads that were opened in the tool's other way, without their texts and pictures: these come now. true = there are some
async function bare(S, s) {
  if (!s.bare.length || s.next.length || s.on('assets') || (S.v.y = (S.v.y || 0) + 1) > 3) return false;
  await tool(S.env, S.v, s.bare.slice(0, 10).map((pkg) => job(S.now, 'assets', { pkg }, 1)));
  return true;
}
// Its older ads, while no other company waits. true = there are some to come
async function older(S, s) {
  const { env, v, now, Q } = S;
  if (v.q !== 1) return false;
  const on = v.adv.filter((x) => s.on('list', x.id));
  // (or its list has not begun yet)
  const more = s.failed > 1 ? [] : v.adv.filter((x) => s.more[x.id] || !s.pages[x.id]);
  const few = more.filter((x) => (s.pages[x.id] || 0) < EACH);
  const left = few.length ? few : Object.values(s.pages).reduce((a, b) => a + b, 0) < ALL ? more : [];
  const end = S.free ? on.filter((x) => s.more[x.id] && !left.includes(x)) : on;
  if (end.length) await tool(env, v, end.map((x) => [`DELETE FROM jobs WHERE company_id = ${MY} AND kind = 'list' AND json_extract(payload, '$.arId') = ?3`, x.id]));
  if (left.length && S.free) {
    // They come before the tool's own lists of the day: a few minutes for one company. When many want theirs, only those of an app that has few ads so far do
    const first = v.fw || !S.many ? 1 : 3;
    await tool(env, v, [on.length > end.length ? [`UPDATE jobs SET priority = ?3 WHERE company_id = ${MY} AND kind = 'list' AND state = 'queued' AND priority <> ?3`, first] : job(now, 'list', LIST(left[0].id), first)]);
  }
  if (!left.length) v.q = v.adv.some((x) => s.more[x.id]) || s.failed ? 2 : 0;
  return left.length > 0;
}
// The countries of the newest ads of the apps that were asked for, or of the company's newest ones. Some ads of an app come later, with the company's older
// ones: then it goes on, until LOOK. true = Google is asked now
async function countries(S) {
  const { env, v, Q } = S;
  // (v.ca: { app: how many ads it had when Google was asked }; a list of the apps in rows from before)
  if (!v.ca || Array.isArray(v.ca)) v.ca = Object.fromEntries((v.ca || []).map((x) => [x, 0]));
  const n = Math.max(2, Math.min(LOOK, Math.floor((2 * LOOK) / Q.length)));
  const L = Q.length ? Q.map((x) => x.id).filter((x) => v.A[x]?.[0] > (v.ca[x] || 0) && v.A[x][3] < n) : '' in v.ca ? [] : [''];
  if (!L.length || !(v.o - v.u)) return false;
  for (const x of L) v.ca[x] = v.A[x]?.[0] || 1;
  // (those that it was asked about before count too)
  const newest = L[0]
    ? `SELECT cr FROM (SELECT c.cr_id AS cr, ROW_NUMBER() OVER (PARTITION BY p.pkg ORDER BY (${ASKED}) DESC, c.last_shown DESC, c.cr_id) AS q FROM creatives c JOIN creative_packages p ON p.cr_id = c.cr_id WHERE p.pkg IN (SELECT value FROM json_each(?3)) AND c.ar_id IN ${THEIR} AND c.preview_url IS NOT NULL) WHERE q <= ?4`
    : `SELECT c.cr_id FROM creatives c WHERE json_valid(?3) AND c.ar_id IN ${THEIR} AND c.preview_url IS NOT NULL ORDER BY c.last_shown DESC, c.cr_id LIMIT ?4`;
  await tool(env, v, [[`UPDATE creatives SET vars_at = NULL, vars_try = -50 WHERE vars_at = 1 AND vars_try >= 0 AND cr_id IN (${newest})`, json(L), n]]);
  return true;
}

// ---- Other companies that can be behind an app (state try)

// What was found of one goes out of v again
const clear = (v) => {
  for (const k of ['n', 'o', 'u', 'a', 'k', 'w', 'i', 'tr', 'x', 'odd', 'os', 'ot', 'j', 'h', 'hw', 'H']) delete v[k];
  return Object.assign(v, { A: {} });
};
// The surest names: more of their ads are read
const likely = (x) => x.at?.length > 1 || ['seen', 'snap', 'kin', 'web', 'page', 'site', 'twin'].includes(x.by);
// How the names are found (who.mjs) or looked into got better: apps that ended with none of them before get another try, see missed(). (2: other developer accounts,
// 3: those that the tool knows, but whose ads it does not read)
const RULES = 3;
// What came of one, for the next apps: table tried { k: its name, as companies are told apart, at: ms, v: JSON: { n: name, r, k, m, s, a: as in v.T, d: 1 = it was one of
// the surest, apps: [those that its ads lead to] } }
const came = ({ r, k, m, s, a, co }) => ({ r, k: k || 0, m: m || 0, ...(s ? { s } : {}), ...(a?.length ? { a: a.filter((y) => AR.test(y[0])) } : {}), ...(co ? { co } : {}) });
const note = (env, x, now, apps = []) => env.DB.prepare('INSERT INTO tried (k, at, v) VALUES (?1, ?2, ?3) ON CONFLICT (k) DO UPDATE SET at = excluded.at, v = excluded.v').bind(nameKey(x.n) || plain(x.n), now, json({ n: x.n, ...came(x), d: +likely(x), apps })).run();
const noted = async (env, n, since) => JSON.parse((await env.DB.prepare('SELECT v FROM tried WHERE k = ? AND at > ?').bind(nameKey(n) || plain(n), since).first('v')) || 'null');
// What is known of a company without asking Google. null = nothing, undefined = its ads are read just now: later
async function heard({ env, id, now, Q }, x) {
  const n = x.n;
  const own = (a) => sameName(a, n);
  const c = (await env.DB.prepare("SELECT id, json_extract(v, '$.n') AS n, json_extract(v, '$.names') AS names, json_extract(v, '$.ads') AS k FROM cos WHERE at > ?").bind(now - 7 * DAY).all()).results.find((x) => JSON.parse(x.names || '[]').some(own));
  if (c) return came({ r: 'here', k: c.k, a: [[c.id, c.n]] });
  if (await sameAs(env, id, own)) return undefined;
  // (the tool reads the ads of those that the owner confirmed there. The others keep their place in its table: no search brings them for this entry)
  const A = (await env.COMPANIES.prepare(NAMES[2]).all()).results.filter((y) => own(y.l));
  if (A.length) return A.some((y) => y.k && y.ok === 1) ? { r: 'list' } : came({ r: 'left', a: A.slice(0, SAME).map((y) => [y.id, y.l]), co: text(A[0].co, 60) });
  const t = await noted(env, n, now - 7 * DAY);
  return t && t.d >= +likely(x) && !Q.some((y) => t.apps.includes(y.id)) ? came(t) : null;
}
// The search for the name x.n. -> '' = not yet, or its advertisers' ads are read next (v.hold = 2); else what came of it
async function sought(S, x) {
  const { env, v, now, Q } = S;
  const [[last], A, [busy]] = await tool(env, v, [
    [`SELECT state FROM jobs WHERE company_id = ${MY} AND kind = 'discover' ORDER BY id DESC LIMIT 1`],
    [`SELECT ar_id AS id, legal_name AS n, region AS c, ads_max AS m FROM advertisers WHERE company_id = ${MY}`],
    [`SELECT COUNT(*) AS n FROM jobs WHERE company_id = ${MY} AND kind IN ('discover', 'probe') AND state = 'running'`],
  ]);
  if (last?.state === 'queued' || (busy.n && now - v.p < 5 * REST)) return '';
  const there = (y) => (y.c || '').toLowerCase() === Q[0]?.c;
  const L = A.filter((y) => y.m !== 0 && near(x.n, y.n)).sort((a, b) => sameName(b.n, x.n) - sameName(a.n, x.n) || there(b) - there(a) || (b.m || 0) - (a.m || 0)).slice(0, SAME);
  // (Google can have it under a name in another language: once more with its own word alone)
  const word = !L.length && !x.w && last?.state !== 'failed' && stem(x.n) !== plain(x.n) ? stem(x.n) : '';
  await tool(env, v, [
    // (this program reads their ads itself, more of them at a time than the tool's look into a few)
    [`DELETE FROM jobs WHERE company_id = ${MY} AND kind IN ('discover', 'probe') AND state = 'queued'`],
    ...away(L.map((y) => y.id)),
    [`UPDATE advertisers SET approved = -1 WHERE company_id = ${MY}`],
    ...L.map((y) => job(now, 'list', LIST(y.id), v.tf)),
    ...(word ? [job(now, 'discover', { name: word }, 1)] : []),
  ]);
  if (!L.length && !word) {
    if (last?.state === 'failed') return 'fail';
    await note(env, { ...x, r: 'none' }, now);
    return 'none';
  }
  v.p = now;
  if (word) x.w = 1;
  else Object.assign(v, { hold: 2, H: L.map((y) => advOf(y.id, y.n, y.c, y.m)) });
  return '';
}
// The newest ads of its advertisers. -> '' = not yet, 'hit' = one of them is for the app, else what came of it
async function into(S, x) {
  const { env, v, now, Q } = S;
  const s = await look(S);
  const wait = s.run && now - v.p < 5 * REST; // (what is on its way for it comes back first)
  const hit = Q.some((y) => v.A[y.id]?.[0]);
  const on = v.H.filter((y) => s.on('list', y.id));
  const full = on.filter((y) => (s.pages[y.id] || 0) >= TRY[+(hit || !likely(x) || y.id !== v.H[0].id)]);
  // (its other advertisers can have ads for the app too: a page of each one first, as long as they come)
  if (hit && !wait && ((on.length === full.length && !s.next.length) || now - v.p >= 5 * MIN)) {
    const got = (await tool(env, v, [[`SELECT DISTINCT c.ar_id AS id FROM creatives c JOIN creative_packages p ON p.cr_id = c.cr_id WHERE c.ar_id IN ${THEIR} AND p.pkg IN (SELECT value FROM json_each(?3))`, json(Q.map((y) => y.id))]]))[0].map((y) => y.id);
    const its = v.H.filter((y) => got.includes(y.id));
    v.adv = [...its, ...v.H.filter((y) => !its.includes(y) && its.some((z) => sameName(z.n, y.n)))];
    const ids = v.adv.map((y) => y.id);
    await tool(env, v, [
      [`DELETE FROM jobs WHERE company_id = ${MY} AND kind = 'list'`],
      ...away(ids),
      // (their lists go on where they are, or begin)
      ...v.adv.filter((y) => s.more[y.id] || !s.pages[y.id]).map((y) => job(now, 'list', LIST(y.id), 1)),
    ]);
    x.r = 'hit';
    delete v.H;
    Object.assign(v, { hold: 0, p: now });
    return 'hit';
  }
  if (full.length) await tool(env, v, full.map((y) => [`DELETE FROM jobs WHERE company_id = ${MY} AND kind = 'list' AND state = 'queued' AND json_extract(payload, '$.arId') = ?3`, y.id]));
  if (await open(S, s)) return '';
  const not = v.ot > 2 || v.np > now;
  if (s.next.length && !not) {
    // (this run of the program may open no more, or these had links of another form)
    S.gap = S.own ? 1000 : MIN;
    return '';
  }
  // (the tool opens what this program does not know. When that is only a few of them, it is not waited for long)
  const left = v.u > 0 && (await leave(S, s)) && now - v.p < (not || v.u > v.o / 10 ? 2 * QUIET : 2 * MIN);
  if (hit || on.length > full.length || wait || left) return '';
  // none of them is for the app. (No ads any more: this program ended right after it had put them away)
  const had = v.n ? null : await noted(env, x.n, now - 10 * MIN);
  if (had) {
    Object.assign(x, came(had));
    clear(v);
    return had.r;
  }
  const r = v.o > v.u ? 'ads' : v.o ? 'fail' : v.n ? 'only' : s.failed ? 'fail' : 'ads';
  Object.assign(x, came({ k: v.o ? v.o - v.u : v.n, m: v.H.reduce((a, y) => a + (y.m || 0), 0), s: v.o ? v.n - v.o : 0, a: v.H.map((y) => [y.id, y.n]) }));
  if (r !== 'fail') await note(env, { ...x, r }, now, (await tool(env, v, [[`SELECT DISTINCT pkg AS p FROM creative_packages WHERE cr_id IN ${CR} LIMIT 1000`]]))[0].map((y) => y.p));
  await tool(env, v, [[`DELETE FROM jobs WHERE company_id = ${MY} AND state = 'queued' AND kind IN ('list', 'orphan')`], ...away()]);
  clear(v);
  return r;
}

const STEPS = {
  async wait(S) {
    const { env, id, v, now, Q } = S;
    addNames(v, Q.flatMap((x) => x.names || []));
    const own = (a) => v.names.some((n) => sameName(n, a));
    // the tool has an advertiser with one of these names: it reads its ads itself, or the owner left it out
    const had = v.ids ? null : (await env.COMPANIES.prepare(NAMES[2]).all()).results.filter((x) => own(x.l)).sort((x, y) => y.ok - x.ok)[0];
    if (had) {
      // (one with very many ads: the timer has the time for it. The same in the next step)
      if (had.ok === 1 && had.k && (await copy(env, had.k, now, { ask: Q.map((x) => x.id), rd: id }, S.leads ? Infinity : MANY)) === -1) return 'wait';
      Object.assign(v, { out: 'known', co: text(had.co, 60), ok: had.ok, adv: [advOf(had.id, had.l, had.c)] });
      return 'done';
    }
    // it is read already, for another of its apps: this one goes on there
    const o = await sameAs(env, id, own);
    if (o) return o.st === 'tidy' ? 'wait' : join(S, o);
    Object.assign(v, { m: `${TEMP} – ${v.names[0].replace(/[<>&"'`]+/g, ' ')}`, s: sec(now), k: 0, p: now });
    return 'find';
  },
  async copy(S) {
    const { env, id, v, now, Q } = S;
    const n = await copy(env, v.k, now, { ask: Q.map((x) => x.id), rd: id }, S.leads ? Infinity : MANY);
    if (n === -1) return 'copy';
    v.out = n ? 'ok' : n === 0 ? 'zero' : 'none';
    return 'done';
  },
  async find(S) {
    const { env, id, v, now, Q } = S;
    if (!v.c) {
      // (kept before it is made: should this program stop in between, the next step goes on here)
      const got = await tool(env, v, [
        ['INSERT OR IGNORE INTO companies (name, created_at) VALUES (?1, ?2)'],
        ...(Q.length ? [APPS(Q)] : []),
        ...PARK.map((k) => job(now, k, {}, 9, v.s + 30 * 86400)),
        ...search(now, v.names[0]),
        ['SELECT id FROM companies WHERE name = ?1 AND created_at = ?2'],
      ]);
      v.c = got.at(-1)[0]?.id;
      if (!v.c) v.m = `${v.m} (${v.s})`; // (the name is taken)
      return 'find';
    }
    addNames(v, Q.flatMap((x) => x.names || []));
    const [[last], A, [tab]] = await tool(env, v, [
      [`SELECT state FROM jobs WHERE company_id = ${MY} AND kind = 'discover' ORDER BY id DESC LIMIT 1`],
      [`SELECT ar_id AS id, legal_name AS n, region AS c, ads_max AS m, approved AS ok, probe_at AS p, probe_hits AS h FROM advertisers WHERE company_id = ${MY}`],
      [SEEN],
      ...(Q.length ? [APPS(Q)] : []),
    ]);
    const chosen = A.filter((x) => v.ids?.includes(x.id));
    const found = chosen.length ? chosen : A.filter((x) => x.ok === 1 || v.names.some((n) => sameName(n, x.n)));
    if (found.length) return take(S, found);
    if (last?.state === 'queued' || last?.state === 'running') return now - v.p > LATE ? over(S, 'late') : 'find';
    // (an app that nobody opened yet: its developer's website can tell one more name)
    if (v.k + 1 >= v.names.length && !v.rn && S.names && Q[0]) {
      v.rn = 1;
      addNames(v, await S.names(Q[0].id, now).catch(() => []));
    }
    if (v.k + 1 < v.names.length) {
      v.k++;
      v.p = now;
      await tool(env, v, search(now, v.names[v.k]));
      return 'find';
    }
    // one of the other companies of the line has this advertiser
    const o = await sameAs(env, id, (a) => v.names.some((n) => sameName(n, a)));
    if (o && o.st !== 'tidy') {
      await over(S, 'none');
      S.st = 'find';
      return join(S, o);
    }
    // No advertiser has one of these names. The tool looks into a few ads of each one that the search found: the one with an ad for this app is it.
    const hit = Q.length ? A.filter((x) => x.h > 0) : [];
    if (hit.length) return take(S, hit);
    // (a typed name: the owner says which one it is)
    v.ch = A.sort((x, y) => (y.m || 0) - (x.m || 0)).slice(0, 8).map((x) => advOf(x.id, x.n, x.c, x.m));
    if (!Q.length) return over(S, last?.state === 'failed' && !A.length ? 'fail' : A.length ? 'pick' : 'none');
    // (one after the other, in its helper's tab: while that is closed nothing comes, so this time does not count)
    v.p = Math.max(v.p, ...A.map((x) => (x.p || 0) * 1000));
    if (!v.f || now - (+tab?.t || 0) * 1000 > TAB) v.f = now;
    if (A.some((x) => !x.p)) {
      if (now - v.p > LATE) return over(S, 'late');
      if (now - Math.max(v.f, v.p) < 3 * QUIET) return 'find';
    }
    if (last?.state === 'failed') return over(S, 'fail');
    // Nobody there has its developer's names. (The advertisers that the search found are free again)
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM reads WHERE at > ? AND json_type(v, '$.T') IS NOT NULL").bind(now - DAY).first('n');
    if (n >= TRIED) return over(S, 'none');
    await tool(env, v, [[`DELETE FROM jobs WHERE company_id = ${MY} AND kind IN ('discover', 'probe') AND state = 'queued'`], ...away()]);
    Object.assign(v, { tf: n < SOME ? 1 : 3, hw: 0, p: now });
    return 'try';
  },
  // v.T: [{ n: a name, by, at: see who.mjs, r: what came of it: 'none' (no such advertiser), 'ads' (k of its m ads were read, none is for the app; s more are pictures that
  // do not tell for what), 'only' (k such pictures, and nothing else), 'here' (its k ads were read these days, for another app), 'list' (it is in the owner's list, with
  // none for the app), 'left' (the tool knows it, but the owner did not confirm it there, under the company co: its ads are not read), 'fail' (Google did not answer), 'hit',
  // a: its advertisers at Google: [[id, name]] }], v.ti: which one it is at, v.hold: 1 = it is searched for, 2 = the ads of its advertisers (v.H) are read
  async try(S) {
    const { env, v, now, Q } = S;
    if (!v.T) {
      // (this takes a while: the timer does it. When Google Play does not answer: later, for some minutes)
      if (!S.leads) return 'try';
      const said = (n) => env.DB.prepare("UPDATE reads SET v = json_set(v, '$.lt', ?1) WHERE id = ?2").bind(n, S.id).run();
      let L = [];
      // (noted before: a program that does not come back from here goes on without them after three times)
      if ((v.lt || 0) < 3) {
        await said((v.lt || 0) + 1);
        L = await S.leads(Q.map((x) => x.id), v.names, now).catch(async (e) => {
          // (without what Google Play has)
          if ((v.er || 0) >= 20) return S.leads(Q.map((x) => x.id), v.names, now, true).catch(() => []);
          await said(v.lt || 0);
          throw e;
        });
      }
      const T = L.map(({ n, by, at }) => ({ n: text(n, 100), by, at }));
      // (the app gets another try: Google was asked for some of them these days)
      for (const x of T) {
        const was = x.by !== 'seen' && v.T0?.find((y) => y.n === x.n && (y.r === 'none' || (y.a && ['ads', 'only'].includes(y.r))) && likely(y) >= likely(x));
        if (was) Object.assign(x, came(was));
      }
      Object.assign(v, { T, ti: 0, lt: 0, rv: RULES, p: now });
      delete v.T0;
    }
    for (let x; (x = v.T[v.ti]); v.ti++) {
      if (x.r) continue;
      if (!v.hold) {
        // (its ads came meanwhile, with those of another company)
        if (await env.DB.prepare("SELECT 1 AS n FROM ads WHERE id IN (SELECT value FROM json_each(?1)) AND json_extract(v, '$.g.n') > 0 UNION ALL SELECT 1 FROM coads WHERE app IN (SELECT value FROM json_each(?1)) AND co LIKE 'AR%' LIMIT 1").bind(json(Q.map((y) => y.id))).first()) return over(S, 'ok');
        // (one at a time asks Google for a company: the others of the line come first)
        const had = S.calm ? await heard(S, x) : undefined;
        if (had === undefined) {
          S.gap = 2 * SOON;
          return 'try';
        }
        if (had) {
          Object.assign(x, had);
          continue;
        }
        await tool(env, v, [job(now, 'discover', { name: x.n }, 1)]);
        Object.assign(v, { hold: 1, hw: 1, p: now });
        return 'try';
      }
      const r = v.hold === 1 ? await sought(S, x) : await into(S, x);
      if (r === 'hit') return 'list';
      if (!r) return now - v.p > LATE ? over(S, 'late') : 'try';
      x.r = r;
      Object.assign(v, { hold: 0, hw: 0, p: now });
    }
    return over(S, 'none');
  },
  async list(S) {
    const { env, v, now } = S;
    const s = await look(S);
    const on = v.adv.filter((x) => s.on('list', x.id));
    const full = on.filter((x) => (s.pages[x.id] || 0) >= PAGES[+(v.adv.length > 1)]);
    if (full.length) await enough(S, full);
    // (its place in the list tells it too: this program can end right after enough())
    else if (!on.length && !s.failed && v.adv.some((x) => s.more[x.id])) v.q = 1;
    const more = on.length > full.length;
    await open(S, s);
    if (more && now - v.p < LATE) return 'list';
    if (!v.n) return over(S, more ? 'late' : s.failed ? 'fail' : 'zero');
    v.p = v.hd = now;
    return 'open';
  },
  async open(S) {
    const { env, v, now } = S;
    const s = await look(S);
    // its first ads show on the page of the app while the others are still opened
    if (v.a && v.a !== v.b && now - (v.d || 0) > MIN) {
      await keep(S, false);
      [v.b, v.d] = [v.a, now];
    }
    if (await open(S, s)) return 'open';
    const quiet = now - v.p;
    if ((await leave(S, s)) && quiet < 10 * QUIET) return 'open';
    if ((await bare(S, s)) || (s.on('assets') && quiet < QUIET)) return 'open';
    if (v.o && v.u > v.o / 2) return over(S, 'fail');
    v.z = now;
    v.y = 0;
    // (the tool lists nothing for it by itself)
    await tool(env, v, [[`UPDATE advertisers SET approved = -1 WHERE company_id = ${MY}`]]);
    return 'land';
  },
  async land(S) {
    const { env, v, now, Q } = S;
    const { tr } = v;
    let s = await look(S);
    v.fw = +Q.some((x) => (v.A[x.id]?.[0] || 0) < LOOK); // (an app that was asked for has few ads so far)
    let ask = false;
    if (!v.r && v.n > v.o && (Q.length ? Q.some((x) => (v.A[x.id]?.[0] || 0) < LOOK) : v.a < LOOK)) {
      // few of them are for the app, and there are pictures without a link: Google is asked for what is behind the newest ones
      v.r = now;
      await tool(env, v, [[`UPDATE creatives SET vars_at = NULL, vars_try = -50, state = CASE state WHEN 'pending' THEN 'nopreview' ELSE state END WHERE cr_id IN (SELECT cr_id FROM creatives WHERE preview_url IS NULL AND ifnull(vars_at, 1) = 1 AND ar_id IN ${THEIR} ORDER BY last_shown DESC, cr_id LIMIT ${LOOK})`]]);
      ask = true;
    }
    if ((await countries(S)) || ask) {
      s = await look(S);
      S.gap = SOON;
    }
    // (the tool is at it)
    else if (v.p === now || v.tr > tr) S.gap = MIN;
    const more = await older(S, s);
    if (more && S.free) S.gap = SOON;
    // (all of them are here: the ones that were listed last are opened when the others of the line are done)
    const mine = S.free || s.next.length <= LOOK ? await open(S, s) : s.next.length > 0;
    const left = (!mine && (await leave(S, s))) || (await bare(S, s)) || s.on('assets') || mine;
    const asked = Q.map((x) => x.id).join();
    if ((!more && !left && !v.w && !v.i && S.gap >= MIN) || now - v.z > LATE) return over(S, 'ok');
    // something new came, or another app of this company was asked for
    if (!v.sv || v.sa !== asked || (v.p > v.sv && (now - v.sv > MIN || !mine))) {
      await keep(S, true, false);
      Object.assign(v, { sv: now, sa: asked });
    }
    return 'land';
  },
  async tidy(S) {
    const { env, v, now, Q } = S;
    if (!v.e) return over(S, v.out);
    if (now - v.e < REST) return 'tidy';
    const [[r]] = await tool(env, v, [[`SELECT COUNT(*) AS n FROM jobs WHERE company_id = ${MY} AND state = 'running'`]]);
    if (r.n && now - v.e < 5 * REST) return 'tidy';
    // (a "Refresh now" of these minutes can have written over them, or somebody opened another app of the company)
    if (v.g) {
      const x = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ads WHERE (id IN (SELECT value FROM json_each(?1)) AND ifnull(json_extract(v, '$.g.up'), 0) < ?2 AND ifnull(json_extract(v, '$.g.n'), 0) = 0) OR ${PART}?3)))`).bind(json(Q.map((y) => y.id)), v.g, idsOf(v)).first('n');
      if (x) await keep(S, true, v.out !== 'ok');
    }
    await whole(env, v);
    await tool(env, v, [
      ...['packages', 'assets', 'regions', 'variations'].map((t) => [`DELETE FROM creative_${t} WHERE cr_id IN ${CR}`]),
      ...['creatives', 'scan_state'].map((t) => [`DELETE FROM ${t} WHERE ar_id IN ${THEIR}`]),
      ...['ad_state', 'advertiser_claims', 'alerts', 'accounts', 'apps', 'legal_names', 'advertisers', 'jobs'].map((t) => [`DELETE FROM ${t} WHERE company_id = ${MY}`]),
      ['DELETE FROM companies WHERE name = ?1 AND created_at = ?2'],
    ]);
    await kept(S);
    return 'done';
  },
};
// Pages of apps that were opened while their company was read
const PART = "(json_extract(v, '$.g.part') = 1 AND json_extract(v, '$.g.adv[0].id') IN (SELECT value FROM json_each(";
const idsOf = (v) => json((v.adv || []).map((x) => x.id));
// (nothing of this company is read any more: what is there is all of it)
const whole = (env, v) => env.DB.prepare(`UPDATE ads SET v = json_remove(v, '$.g.part') WHERE ${PART}?)))`).bind(idsOf(v)).run();

// Another row of the line whose company has one of these names
async function sameAs(env, id, own) {
  const L = (await env.DB.prepare("SELECT id, st, v FROM reads WHERE id <> ? AND st IN ('list', 'open', 'land', 'tidy') ORDER BY at").bind(id).all()).results.map((x) => ({ ...x, v: JSON.parse(x.v) }));
  return L.find((x) => [x.v.names[0], ...(x.v.adv || []).map((a) => a.n)].some(own));
}
// (its ads are here already: the new app's countries are asked for at once)
const SOONER = "UPDATE reads SET t = 0, v = json_remove(v, '$.hid') WHERE id = ? AND st = 'land'";
// The apps that this row was asked for go to that one, and this row goes
async function join(S, o) {
  const { env, id, Q, now } = S;
  await env.DB.batch([
    // (an app without a row of its own: from before the table wants)
    ...Q.map((x) => want(env, x, o.id, now)),
    env.DB.prepare(SOONER).bind(o.id),
    env.DB.prepare("DELETE FROM reads WHERE id = ? AND st IN ('wait', 'find')").bind(id),
  ]);
  return 'gone';
}

// The owner gave the entry another name: it is a company of the list now. Nothing of it goes, and the tool goes on with it. Or took it away there: what
// was read until then stays.
async function kept(S) {
  const { env, v, now, Q } = S;
  if (!v.c) return false;
  const co = await env.COMPANIES.prepare('SELECT name FROM companies WHERE id = ?1 AND created_at = ?2').bind(v.c, v.s).first('name');
  if (co === v.m) return false;
  const ids = json(Q.map((x) => x.id));
  await whole(env, v);
  await env.DB.prepare("UPDATE ads SET v = json_remove(v, '$.g.cw', '$.g.iw', '$.g.part') WHERE id IN (SELECT value FROM json_each(?))").bind(ids).run();
  if (!co) {
    v.out ||= v.a ? 'ok' : 'stop';
    return true;
  }
  const its = 'ar_id IN (SELECT ar_id FROM advertisers WHERE company_id = ?1)';
  const run = (sql, ...a) => env.COMPANIES.prepare(sql).bind(v.c, ...a);
  await env.COMPANIES.batch([
    run(`DELETE FROM jobs WHERE company_id = ?1 AND kind IN ('${PARK.join("', '")}') AND run_after = ?2`, v.s + 30 * 86400),
    run('UPDATE advertisers SET approved = 1 WHERE company_id = ?1 AND approved = -1 AND ar_id IN (SELECT value FROM json_each(?2))', json((v.adv || []).map((x) => x.id))),
    run(`UPDATE creatives SET vars_at = NULL WHERE vars_at = 1 AND ${its}`),
    run('UPDATE companies SET orphans_at = NULL WHERE id = ?1'),
    // (its older ads were not listed yet: the tool goes on where it was)
    run(`INSERT INTO jobs (company_id, kind, payload, priority, created_at, updated_at, run_after) SELECT ?1, 'list', json_object('arId', ar_id, 'mode', 'baseline'), 5, ?2, ?2, 0 FROM scan_state s WHERE s.finished_at IS NULL AND s.token IS NOT NULL AND s.${its} AND NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'list' AND state IN ('queued', 'running') AND json_extract(payload, '$.arId') = s.ar_id)`, sec(now)),
  ]);
  for (const x of Q.slice(0, 20)) {
    const g = await googleOf(env, x.id, now);
    delete g.ks;
    await env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2").bind(json(g), x.id).run();
  }
  Object.assign(v, { out: 'kept', co: text(co, 60) });
  return true;
}

// One step of the line. null = nothing is in it; else { next: ms when there is something to do again, files: ads opened in this step }. Many can ask for it (the
// page every few seconds, the timer): one at a time works on a company.
export async function step(env, now = Date.now(), { own = true, names = null, leads = null } = {}) {
  if (!env.COMPANIES) return null;
  const L = (await env.DB.prepare("SELECT id, st, t, json_extract(v, '$.q') = 1 OR json_extract(v, '$.u') > 0 AS more, ifnull(json_extract(v, '$.fw'), 0) AS few, ifnull(json_extract(v, '$.hold'), 0) AS hold, json_type(v, '$.T') IS NULL AS raw FROM reads WHERE st <> 'done' ORDER BY at, id").all()).results;
  if (!L.length) return null;
  const is = (...k) => L.filter((x) => k.includes(x.st));
  const [busy, wait, rest] = [is('find', 'list', 'open'), is('wait'), is('land', 'tidy')];
  // (one app at a time has other companies looked into; one of them has begun: it comes first. Their names: only when the timer asks)
  const others = is('try').filter((x) => leads || !x.raw).sort((x, y) => !!y.hold - !!x.hold).slice(0, 1);
  // The next company begins when Google has said all of the one before it: its ads are opened meanwhile
  const asks = (x) => x.st === 'find' || x.st === 'list';
  const next = busy.some(asks) || others[0]?.hold || busy.length >= BUSY ? [] : wait.slice(0, 1);
  const all = [...is('copy'), ...busy, ...next, ...others, ...rest];
  const late = (x) => x.t + (rest.includes(x) || (x.st === 'try' && !x.hold) ? 2 * MIN : 0);
  const r = all.filter((x) => x.t <= now).sort((x, y) => late(x) - late(y))[0];
  const then = (files = 0) => ({ files, next: Math.min(...all.map((x) => x.t)) });
  if (!r) return then();
  // (a company with very many ads takes the timer a few minutes)
  const x = await env.DB.prepare('UPDATE reads SET t = ?1 + ?4 WHERE id = ?2 AND st = ?3 AND t <= ?1 RETURNING v').bind(now, r.id, r.st, r.st === 'copy' ? 5 * LOCK : LOCK).first();
  if (!x) return { files: 0, next: now + 1000 };
  const t0 = Date.now();
  // (one company at a time gets its older ads, and only while nobody waits: first the one of an app that has few ads so far)
  const old = is('land').filter((y) => y.more).sort((x, y) => y.few - x.few);
  const free = !busy.length && !wait.length && r.id === old[0]?.id;
  const calm = !wait.some((y) => y.id !== r.id) && !busy.some((y) => y.id !== r.id && asks(y));
  const S = { env, id: r.id, v: JSON.parse(x.v), now, own, names, leads, free, calm, many: old.length > 3, files: 0, Q: await asked(env, r.id) };
  let { st } = r;
  try {
    for (let i = 0; i < 4 && st !== 'done'; i++) {
      const was = (S.st = st);
      S.gap = st === 'land' ? SLOW : st === 'tidy' ? MIN : SOON;
      st = (await kept(S)) ? 'done' : await STEPS[was](S);
      if (st === 'gone') break;
      S.v.er = 0;
      delete S.v.why;
      const on = st !== was && st !== 'done';
      r.t = now + (Date.now() - t0) + (on ? LOCK : st === was ? S.gap : 0);
      // (stopped by the owner in the meantime: that stands)
      const ok = await env.DB.prepare('UPDATE reads SET st = ?1, v = ?2, t = ?3 WHERE id = ?4 AND st = ?5 RETURNING id').bind(st, json(S.v), r.t, r.id, was).first();
      if (!ok || !on) break;
      if (i === 3) await env.DB.prepare('UPDATE reads SET t = ?1 WHERE id = ?2').bind((r.t = now), r.id).run();
    }
  } catch (e) {
    console.error(`read: ${st}: ${e.message}`);
    // (all ads of a company are a lot to ask for: when that fails, it is tried less and less often)
    r.t = now + Math.min(20e3 * 2 ** (['wait', 'copy'].includes(st) ? S.v.er || 0 : 0), 10 * MIN);
    await env.DB.prepare("UPDATE reads SET t = ?1, v = json_set(v, '$.er', ifnull(json_extract(v, '$.er'), 0) + 1, '$.why', ?3) WHERE id = ?2").bind(r.t, r.id, String(e.message).slice(0, 200)).run();
  }
  // (it made room for the next one, or is something else now)
  return st === r.st ? then(S.files) : { files: S.files, next: now };
}

// The apps that a row was asked for (one from before the table wants: its id)
const asked = async (env, id) => {
  const L = (await env.DB.prepare('SELECT app, v FROM wants WHERE rd = ? ORDER BY at, app').bind(id).all()).results.map((x) => ({ ...JSON.parse(x.v), id: x.app }));
  return L.length || id.startsWith('n:') || /^k\d+$/.test(id) ? L : [{ id }];
};
export const want = (env, { id, t = '', ic = '', c = '', names = [] }, rd, now) => env.DB.prepare('INSERT INTO wants (app, at, rd, v) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (app) DO UPDATE SET at = excluded.at, rd = excluded.rd, v = excluded.v').bind(id, now, rd, json({ t, ic, c, names }));

// For the page of an app: names: [the names behind it], k: which of them is searched for, adv: [its advertisers: { id, n: name, c: country }], n, o, u, i (see look()), a, l, w: its
// own ads, those whose countries are known / asked for, quiet: ms since something new came, first: the company that is read before this one, er: 1 = the
// tool does not answer; T, ti: the other companies that were looked into, and which one now: see STEPS.try
export async function view(env, id, now = Date.now()) {
  // (a company of the tool's own list was only copied)
  const r = await env.DB.prepare("SELECT id, at, st, v FROM reads WHERE id = ?1 OR id = (SELECT rd FROM wants WHERE app = ?1 AND rd NOT GLOB 'k[0-9]*') ORDER BY id = ?1, at DESC LIMIT 1").bind(id).first();
  if (!r) return { id, st: '' };
  const v = JSON.parse(r.v);
  const idle = r.st === 'try' && !v.hold;
  const first = r.st === 'wait'
    ? await env.DB.prepare("SELECT json_extract(v, '$.t') AS t FROM reads WHERE st IN ('find', 'list', 'open') OR (st = 'try' AND json_extract(v, '$.hold') > 0) OR (st = 'wait' AND at < ?) ORDER BY st = 'wait', at LIMIT 1").bind(r.at).first('t')
    : idle
      ? await env.DB.prepare("SELECT json_extract(v, '$.t') AS t FROM reads WHERE st IN ('find', 'list', 'wait') OR (st = 'try' AND id <> ?1 AND (at < ?2 OR json_extract(v, '$.hold') > 0)) ORDER BY st = 'wait', at LIMIT 1").bind(r.id, r.at).first('t')
      : '';
  // (an app that was asked for when its company had been read already)
  const late = v.A && !v.A[id] && ['land', 'done'].includes(r.st) ? await env.DB.prepare("SELECT json_extract(v, '$.g.n') AS n FROM ads WHERE id = ?").bind(id).first('n') : 0;
  const [a, w, l] = v.A ? v.A[id] || [late || 0, 0, 0] : [v.a || 0, v.w || 0, v.l || 0];
  const out = v.out === 'ok' && !a ? 'zero' : v.out || '';
  return { id, st: r.st, at: r.at, names: v.names || [], k: v.k || 0, adv: v.adv || [], ...Object.fromEntries(['n', 'o', 'u', 'i'].map((k) => [k, v[k] || 0])), a, l, w, old: +(r.st === 'land' && v.q === 1), out: r.st === 'land' ? (a ? 'ok' : 'zero') : out, co: v.co || '', ok: v.ok ?? 0, quiet: idle ? 0 : Math.max(0, now - (v.p || r.at)), first: first || '', er: v.er > 2 ? 1 : 0, ...(v.T ? { T: toldOf(v), ti: v.ti || 0 } : {}) };
}
export const toldOf = (v) => (v.T || []).map((x) => ({ n: x.n, by: x.by, at: x.at || [], ...came({ ...x, r: x.r || '' }) }));

// The tool's helper: only the owner's own Chrome reads at Google. An extension there keeps a Google tab open, and the tool's script in that tab does the
// reading. For the page: { s: its state, t: ms the tab was last heard, r: ms until which Google wants a rest, u: the tool's address }, null = not known. s:
//   on     the tab was heard in the last minutes
//   rest   Google wants a rest: it goes on by itself after that
//   ready  the extension is there and its tab is quiet: nothing waits for it
//   hang   the same, but something waits: the tab hangs
//   off    paused in the extension; key, set, net, upd: what else the extension says of itself (its key has ended, not set up, no connection, too old)
//   away   nothing is heard: Chrome is closed, or its computer sleeps; none: nothing was ever heard
// Of the tool's settings it reads these four values, nothing else.
const SAYS = ['off', 'key', 'set', 'net', 'upd'];
const EXT = 3 * MIN; // (the extension: twice a minute)
export async function helper(env, now = Date.now()) {
  if (!env.COMPANIES) return null;
  try {
    const h = await env.COMPANIES.prepare(
      `SELECT (SELECT value FROM settings WHERE key = 'ext_seen_at') AS x, (SELECT json_extract(value, '$.st') FROM settings WHERE key = 'ext_state' AND json_valid(value)) AS st, (SELECT value FROM settings WHERE key = 'assist_seen_at') AS t, (SELECT json_extract(value, '$.all.until') FROM settings WHERE key = 'atc_state' AND json_valid(value)) AS r`,
    ).first();
    const [x, t, r] = [h.x, h.t, h.r].map((v) => (+v > 0 ? +v * 1000 : 0));
    let s = 'away';
    // (a short wait between two readings is no rest)
    if (r > now + (now - t < TAB ? 10 * MIN : 0)) s = 'rest';
    else if (now - t < TAB) s = 'on';
    else if (now - x < EXT) {
      s = SAYS.includes(h.st) ? h.st : 'ready';
      if (s === 'ready' && (await env.DB.prepare("SELECT 1 AS n FROM reads WHERE (st IN ('find', 'list') OR (st IN ('open', 'land', 'try') AND ifnull(json_extract(v, '$.hw'), 1) = 1)) AND json_extract(v, '$.p') < ? LIMIT 1").bind(now - TAB).first())) s = 'hang';
    } else if (!x && !t) s = 'none';
    return { s, t: Math.max(t, s === 'away' ? x : 0), r: s === 'rest' ? r : 0, u: /^https:\/\/[a-z0-9.-]+\/$/i.test(env.TOOL || '') ? env.TOOL : '' };
  } catch (e) {
    console.error(`helper: ${e.message}`);
    return null;
  }
}

// Apps and companies for the line. L: [{ id: app ('' = only a name was typed), t: title, ic, c, names: [the first one is the surest], as: what it is called in the line, ids: [its
// advertisers, when they are known], rd: the row it had }], again: also when it was read today. -> for each: [what became of it, the row or company]: new, line (its company is in the line already),
// soon (that company's ads are here, only its reading is not over: the countries come), here (its company was read in the last day), many (enough for now)
export async function add(env, L, now = Date.now(), again = false) {
  const [rows, had, co, day] = (
    await env.DB.batch([
      env.DB.prepare("SELECT id, st, v FROM reads WHERE st NOT IN ('done', 'copy')"),
      env.DB.prepare("SELECT w.app, w.rd, w.v FROM wants w JOIN reads r ON r.id = w.rd WHERE r.st <> 'done'"),
      env.DB.prepare("SELECT id, json_extract(v, '$.names') AS names, json_extract(v, '$.rd') AS rd FROM cos WHERE id LIKE 'AR%' AND at > ? ORDER BY at DESC").bind(now - DAY),
      env.DB.prepare("SELECT COUNT(*) AS n FROM reads WHERE at > ? AND st <> 'copy' AND id NOT GLOB 'k[0-9]*'").bind(now - DAY),
    ])
  ).map((x) => x.results);
  const R = rows.map((x) => {
    const v = JSON.parse(x.v);
    return { id: x.id, st: x.st, ok: x.st === 'land' || (x.st === 'tidy' && v.out === 'ok'), names: [v.names?.[0], ...(v.adv || []).map((a) => a.n), ...had.filter((w) => w.rd === x.id).map((w) => JSON.parse(w.v).names?.[0])].filter(Boolean) };
  });
  const app = new Map(had.map((w) => [w.app, w.rd]));
  const out = [];
  const put = [];
  let [line, n] = [R.filter((x) => x.st === 'wait').length, day[0].n];
  for (const [i, { id, ...x }] of L.entries()) {
    const is = (names) => names.some((a) => sameName(a, x.names[0]));
    const r = (id && R.find((y) => y.id === app.get(id) || y.id === id)) || R.find((y) => is(y.names));
    if (r) {
      put.push(...(id ? [want(env, { id, ...x }, r.id, now + i)] : []), env.DB.prepare(SOONER).bind(r.id));
      out.push([r.ok || (again && r.st === 'tidy') ? 'soon' : 'line', r.id]);
      continue;
    }
    const c = again ? null : co.find((y) => is(JSON.parse(y.names || '[]')));
    if (c) {
      if (id && c.rd) put.push(want(env, { id, ...x }, c.rd, now + i));
      out.push(['here', c.id]);
      continue;
    }
    if (line >= WAIT || n >= PER_DAY) {
      out.push(['many', '']);
      continue;
    }
    const rd = x.rd || id || `n:${x.names[0].toLowerCase().slice(0, 100)}`;
    put.push(
      env.DB.prepare("INSERT INTO reads (id, at, t, st, v) VALUES (?1, ?2, 0, 'wait', ?3) ON CONFLICT (id) DO UPDATE SET at = excluded.at, t = 0, st = 'wait', v = excluded.v WHERE reads.st = 'done'").bind(rd, now + i, json({ t: x.as || x.t || x.names[0], names: x.names, p: now, ...(x.ids ? { ids: x.ids } : {}) })),
      ...(id ? [want(env, { id, ...x }, rd, now + i)] : []),
    );
    R.push({ id: rd, st: 'wait', names: [x.names[0]] });
    if (id) app.set(id, rd);
    [line, n] = [line + 1, n + 1];
    out.push(['new', rd]);
  }
  if (put.length) await env.DB.batch(put);
  return out;
}

// The button on the page of an app. (Its company was read a short time ago, for another app: its ads are here already.) After it, and after stop: step()
export async function start(env, id, now = Date.now()) {
  if (!env.COMPANIES) throw fail('none');
  const { p, w, g } = JSON.parse((await env.DB.prepare('SELECT v FROM ads WHERE id = ?').bind(id).first('v')) || '{}');
  const names = namesOf(p, w);
  // (an app of the tool's own list needs no button)
  if (!names.length || g?.in) throw fail('none');
  // (its company has another name than its developer, and was found before)
  const its = g?.once ? (g.adv || []).filter((x) => x.k) : [];
  const ids = its.length && !its.some((x) => names.some((n) => sameName(n, x.n))) ? its.map((x) => x.id) : null;
  const [[r, co]] = await add(env, [{ id, t: text(p?.t, 120) || id, ic: p?.ic || '', c: p?.dc || '', names: ids ? [its[0].n, ...names] : names, ...(ids ? { ids } : {}) }], now, !!g?.once);
  if (r === 'many') throw fail('many');
  if (r === 'here') await give(env, id, co, now);
}
async function give(env, app, co, now) {
  const [had, c] = (await env.DB.batch([env.DB.prepare('SELECT v FROM coads WHERE co = ? AND app = ?').bind(co, app), env.DB.prepare('SELECT v FROM cos WHERE id = ?').bind(co)])).map((x) => x.results[0] && JSON.parse(x.results[0].v));
  if (!c) return;
  const g = had || { ...googleAds(rowsOf({ v: new Map(), a: new Map(), r: new Map() }, [], 0), now), ...Object.fromEntries(['once', 'up', 'sn', 'su', 'sp', 'cut'].filter((k) => c[k] != null).map((k) => [k, c[k]])), adv: c.adv.map((x) => ({ id: x.id, n: x.n, c: x.c, k: 0 })) };
  delete g.ks;
  await env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2").bind(json(g), app).run();
}
// id: an app, or a row of the line
export async function stop(env, id) {
  const at = 'id = (SELECT id FROM reads WHERE id = ?1 OR id = (SELECT rd FROM wants WHERE app = ?1) ORDER BY id = ?1 LIMIT 1)';
  await env.DB.batch([
    env.DB.prepare(`UPDATE reads SET st = 'done', v = json_set(v, '$.out', 'stop') WHERE ${at} AND st IN ('wait', 'copy')`).bind(id),
    env.DB.prepare(`UPDATE reads SET st = 'tidy', t = 0, v = json_set(v, '$.out', 'stop') WHERE ${at} AND st IN ('find', 'try', 'list', 'open')`).bind(id),
  ]);
}
// Apps that ended without an advertiser before this program looked into other companies the way it does now (RULES), or before it saw an ad for them among those of such
// a company: once more by itself, one after the other, while nothing else is in the line. (T0: what came of the companies in the last days)
const missed = (env, now) =>
  env.DB.prepare(`UPDATE reads SET at = ?1, t = 0, st = 'wait', v = json_object('t', json_extract(v, '$.t'), 'names', json(json_extract(v, '$.names')), 'p', ?1, 'T0', json(CASE WHEN ifnull(json_extract(v, '$.e'), at) > ?1 - ${7 * DAY} THEN ifnull(json_extract(v, '$.T'), '[]') ELSE '[]' END)) WHERE id = (SELECT id FROM reads WHERE st = 'done' AND json_extract(v, '$.out') = 'none' AND (ifnull(json_extract(v, '$.rv'), 0) < ${RULES} OR EXISTS (SELECT 1 FROM tried t, json_each(t.v, '$.apps') j WHERE t.at > ifnull(json_extract(reads.v, '$.e'), 0) AND (j.value = reads.id OR j.value IN (SELECT app FROM wants WHERE rd = reads.id)))) AND json_extract(v, '$.hid') IS NULL AND at > ?1 - ${30 * DAY} AND id NOT LIKE 'n:%' ORDER BY at DESC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM reads WHERE st IN ('wait', 'find', 'try', 'list', 'open')) AND (SELECT COUNT(*) FROM reads WHERE at > ?1 - ${DAY} AND json_type(v, '$.T') IS NOT NULL) < ${TRIED}`)
    .bind(now)
    .run();
// The timer: the page can be closed. Steps until shortly before it comes again.
export async function timer(env, { clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), names = null, leads = null } = {}) {
  const end = clock() + 285e3;
  if (leads && env.COMPANIES) await missed(env, clock());
  for (let files = 0; ; ) {
    const x = await step(env, clock(), { own: files < RUN, names, leads });
    if (!x) return;
    files += x.files;
    const ms = Math.min(Math.max(x.next - clock(), 1000), MIN - 2000);
    if (clock() + ms > end) return;
    await sleep(ms);
  }
}
