// "Get its Google ads": the button on the page of an app's marketing sources (ads.mjs) when its company is not in the owner's list of
// companies. Only the owner has it. The owner's own tool (COMPANIES, see ads.mjs) then reads that company's ads once, in its own way and at
// its own pace: for that it gets an entry for a short time, named "TEMP – <company>", which goes away again when the ads are read. So the
// company does not become one of the list, and nothing of it is followed. search.mjs answers it, for the owner alone:
//
//   POST /search/read              { id: <app id> } starts it, { id, stop: 1 } ends it: both answer as the next one
//   GET /search/read.json?id=<app id>   how far it is: { id, st: the state below ('' = never asked for), at: ms of the click, out: how it
//                                  ended, … see view(), hp: the tool's helper, see helper() }; the page asks for it every few seconds, and
//                                  that takes it a step further
//
// The table reads { id: the app, at: ms of the click, t: ms of the last step, st, v: JSON }. st, one after the other:
//   wait   another app is read first (one at a time)
//   find   Google's ad library is searched for the names behind the app
//   list   the list of that advertiser's ads is read, the newest first (PAGES)
//   open   the ads are opened: which app each one is for, its texts, video or picture; the countries of the app's newest ones (LOOK)
//   land   its ads show and the next app begins, but Google is still asked for the countries of some, or what is behind a picture: the tool does
//          that last, after its own lists of the day, so it can take hours. What comes is added, for LATE at most. Another app of this company
//          goes on with the same entry (its ads are there already); the last one takes it away
//   tidy   it is over, the entry goes away: first what waits in the tool's queue, REST later the rest
//   done   over. v.out: ok, zero (none of the ads is for this app), none (no such advertiser), known (the tool has the advertiser already:
//          v.co, v.ok), stop (by the owner), late (the tool's helper read nothing for two days), fail (Google did not answer), kept (the
//          owner gave the entry another name: it stays, v.co)
//
// Every statement for the tool's tables reaches only this entry (by its name and time) and what hangs on it, never anything else there.
import { NAMES, fail, googleOf, sameName, text } from './ads.mjs';
import { TEMP } from './logins.mjs';
import { DAY } from '../scripts/play.mjs';

const MIN = 60e3;
const LOCK = 8e3; // between two steps
const PAGES = [10, 5]; // 100 ads each: of one advertiser, and of each one when there are several
const LOOK = 15; // (a question to Google for each)
const TRIES = 3; // of a question that Google does not answer
const QUIET = 6 * MIN; // nothing new for so long: what is still missing does not come
const REST = 4 * MIN; // what was on its way for the entry has come back by then
const LATE = 2 * DAY;
const SLOW = 5 * MIN; // between two steps in the state land
const TAB = 6 * MIN; // the helper's tab is closed (one with nothing to do asks every 5 minutes)
const WAIT = 5; // apps that wait at most
const PER_DAY = 20;
// The tool's own next steps for a company (its apps and accounts on Google Play, the state of its ads): not for this one. They stand in its queue
// for much later, so it does not add them by itself, and go away with the entry.
const PARK = ['resolve', 'playcheck', 'appcheck', 'campaign'];

const sec = (ms) => Math.floor(ms / 1000);
const advOf = (id, n, c) => ({ id, n: text(n, 120), c: /^[A-Z]{2}$/i.test(c || '') ? c.toLowerCase() : '' });

// ---- The tool's tables. ?1, ?2 = the entry's name and time (s)
const MY = '(SELECT id FROM companies WHERE name = ?1 AND created_at = ?2)';
const THEIR = `(SELECT ar_id FROM advertisers WHERE company_id = ${MY})`; // its advertisers
const CR = `(SELECT cr_id FROM creatives WHERE ar_id IN ${THEIR})`; // their ads
const NEW = `(SELECT c.cr_id FROM creatives c JOIN creative_packages p ON p.cr_id = c.cr_id WHERE p.pkg = ?3 AND c.ar_id IN ${THEIR} AND c.preview_url IS NOT NULL ORDER BY c.last_shown DESC, c.cr_id LIMIT ${LOOK})`; // the newest ones of the app ?3
const CLOSED = 'c.preview_url IS NOT NULL AND NOT EXISTS (SELECT 1 FROM creative_packages p WHERE p.cr_id = c.cr_id) AND NOT EXISTS (SELECT 1 FROM creative_assets a WHERE a.cr_id = c.cr_id AND a.vidx = 0)'; // an ad c that was not opened yet
const tool = async (env, v, list) => (await env.COMPANIES.batch(list.map(([sql, ...a]) => env.COMPANIES.prepare(sql).bind(v.m, v.s, ...a)))).map((x) => x.results);
const SEEN = "SELECT (SELECT value FROM settings WHERE key = 'assist_seen_at') AS t FROM companies WHERE name = ?1 AND created_at = ?2"; // t: s when its helper's tab was heard of last
// Something for the tool to do for this entry (when it does not wait there already)
const job = (now, kind, what, first, after = 0) => [
  `INSERT INTO jobs (company_id, kind, payload, priority, created_at, updated_at, run_after) SELECT id, ?4, ?5, ?6, ?3, ?3, ?7 FROM companies WHERE name = ?1 AND created_at = ?2 AND NOT EXISTS (SELECT 1 FROM jobs WHERE company_id = companies.id AND kind = ?4 AND payload = ?5 AND state IN ('queued', 'running'))`,
  sec(now), kind, JSON.stringify(what), first, after,
];
const search = (now, name) => [[`INSERT OR IGNORE INTO legal_names (company_id, name, created_at) SELECT id, ?4, ?3 FROM companies WHERE name = ?1 AND created_at = ?2`, sec(now), name], job(now, 'discover', { name }, 1)];

// Its ads so far go into ads.mjs's table, with g.sn: how many were opened, g.su: could be but were not, g.sp: pictures without a link, g.cut: 1 = it
// has older ones too, g.up: ms when they were written. last: it is over (until then they show only when the app had none); early: it ended too soon
// (then not in place of more ads that were read before); more: what still comes, see still().
async function keep(env, id, v, now, last, early, more) {
  const g = await googleOf(env, id, now);
  delete g.ks;
  delete g.part;
  Object.assign(g, { once: v.on || v.z || now, up: now, sn: v.o - v.u, su: v.u, sp: v.n - v.o, in: 0, co: [] }, v.q ? { cut: 1 } : {}, last ? {} : { part: 1 }, more);
  if (!g.adv.length) g.adv = v.adv.map((x) => ({ id: x.id, n: x.n, c: x.c, k: 0 }));
  const put = env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2 AND (ifnull(json_extract(v, '$.g.n'), 0) < ?3 OR json_extract(v, '$.g.part') = 1) RETURNING id");
  const ok = await put.bind(JSON.stringify(g), id, last ? (early ? g.n + 1 : 1e9) : 1).first();
  if (last) v.g = ok ? now : 0;
  return !!ok;
}
// The other apps of this company that somebody opened here, today or earlier, and that had none of these ads, or only the first ones: theirs are among them.
// One app at a time (each is many questions to the tables); true = it was one, and there can be more
async function share(env, id, v, now) {
  if (!v.adv) return false;
  const [L] = await tool(env, v, [[`SELECT DISTINCT pkg FROM creative_packages WHERE cr_id IN ${CR}`]]);
  const none = "ifnull(json_extract(v, '$.g.n') + json_extract(v, '$.g.in') + json_array_length(v, '$.g.co'), 0) = 0"; // (nor a company of the owner's list)
  const x = await env.DB.prepare(`SELECT id FROM ads WHERE id <> ?1 AND id IN (SELECT value FROM json_each(?2)) AND (json_extract(v, '$.g.part') = 1 OR ${none}) ORDER BY id LIMIT 1`).bind(id, JSON.stringify(L.map((p) => p.pkg))).first('id');
  if (x) await keep(env, x, { ...v }, now, true);
  return !!x;
}
// In the state land: g.cw: its ads whose countries still come, g.iw: pictures that Google is still asked about
const still = (v) => ({ ...(v.w ? { cw: v.w } : {}), ...(v.i ? { iw: v.i } : {}) });
// It is over. What waits for the entry in the tool's queue goes at once, and nothing new comes in.
async function over(env, id, v, now, out) {
  v.out = out;
  if (out === 'zero') await keep(env, id, v, now, true);
  // (stopped or late: with the ads that were found until then)
  else if (v.a && (await keep(env, id, v, now, true, out !== 'ok'))) v.out = 'ok';
  v.e = now;
  // (another app goes on with the entry. In one statement: when both end at the same moment, one of them is the last)
  const on = "UPDATE reads SET st = 'done', v = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM reads AS o WHERE o.id <> ?1 AND o.st IN ('open', 'land') AND json_extract(o.v, '$.m') = ?3 AND json_extract(o.v, '$.s') = ?4) RETURNING id";
  if (v.m && (await env.DB.prepare(on).bind(id, JSON.stringify(v), v.m, v.s).first())) return 'done';
  if (v.m)
    await tool(env, v, [
      [`DELETE FROM jobs WHERE company_id = ${MY} AND state = 'queued' AND kind NOT IN ('${PARK.join("', '")}')`],
      [`UPDATE creatives SET state = 'done' WHERE state = 'pending' AND ar_id IN ${THEIR}`],
      [`UPDATE creatives SET vars_at = 1 WHERE vars_at IS NULL AND ar_id IN ${THEIR}`],
      [`UPDATE advertisers SET approved = -1 WHERE company_id = ${MY}`],
      ['UPDATE companies SET orphans_at = ?3 WHERE name = ?1 AND created_at = ?2', sec(now)],
    ]);
  return v.m ? 'tidy' : 'done';
}
// These advertisers are the company's: the tool reads the lists of their ads. The others that the search found go.
async function take(env, v, now, found) {
  v.adv = found.sort((x, y) => (y.m || 0) - (x.m || 0)).slice(0, 5).map((x) => advOf(x.id, x.n, x.c));
  const ids = JSON.stringify(v.adv.map((x) => x.id));
  await tool(env, v, [
    [`UPDATE advertisers SET approved = 1 WHERE company_id = ${MY} AND ar_id IN (SELECT value FROM json_each(?3))`, ids],
    [`DELETE FROM advertisers WHERE company_id = ${MY} AND ar_id NOT IN (SELECT value FROM json_each(?3))`, ids],
    [`DELETE FROM jobs WHERE company_id = ${MY} AND kind IN ('discover', 'probe')`],
    [`DELETE FROM scan_state WHERE ar_id IN ${THEIR}`],
    ...v.adv.map((x) => job(now, 'list', { arId: x.id, mode: 'baseline' }, 1)),
  ]);
  return 'list';
}
// How far the ads are: v.n listed, v.o of them can be opened, v.u not opened yet, v.a for the app, v.l / v.w its newest ones whose countries are known /
// asked for, v.i pictures without a link that Google is asked about. And the next ones are given to the tool.
async function look(env, id, v, now) {
  const got = await tool(env, v, [
    // (it has two ways to open an ad; in the one for those whose app it did not find it takes its texts and pictures too, and more at a time)
    [`UPDATE creatives SET state = 'done' WHERE state = 'pending' AND preview_url IS NOT NULL AND ar_id IN ${THEIR}`],
    // (each try that brought nothing counts one up from -50)
    [`UPDATE creatives SET vars_at = 1 WHERE vars_at IS NULL AND vars_try BETWEEN ${TRIES - 50} AND -1 AND ar_id IN ${THEIR}`],
    // it asks for the countries of the app's newest ads first, and not at all for the others
    [`UPDATE creatives SET vars_try = -50 WHERE vars_at IS NULL AND vars_try >= 0 AND cr_id IN ${NEW}`, id],
    [`UPDATE creatives AS c SET vars_at = 1 WHERE c.vars_at IS NULL AND c.vars_try >= 0 AND c.ar_id IN ${THEIR} AND NOT (${CLOSED})`],
    [`SELECT COUNT(*) AS n, ifnull(SUM(c.preview_url IS NOT NULL), 0) AS o, ifnull(SUM(${CLOSED}), 0) AS u, ifnull(SUM(c.preview_url IS NULL AND c.vars_at IS NULL), 0) AS i FROM creatives c WHERE c.ar_id IN ${THEIR}`],
    [`SELECT COUNT(*) AS a, ifnull(SUM(c.vars_at IS NULL), 0) AS w, ifnull(SUM(c.vars_at > 1), 0) AS l, ifnull(SUM(NOT EXISTS (SELECT 1 FROM creative_assets a WHERE a.cr_id = c.cr_id AND a.vidx = 0)), 0) AS x FROM creatives c WHERE c.ar_id IN ${THEIR} AND EXISTS (SELECT 1 FROM creative_packages p WHERE p.cr_id = c.cr_id AND p.pkg = ?3)`, id],
    [`SELECT kind, state, json_extract(payload, '$.arId') AS ar FROM jobs WHERE company_id = ${MY} AND state IN ('queued', 'running', 'failed')`],
    [`SELECT ar_id AS id, pages FROM scan_state WHERE ar_id IN ${THEIR}`],
  ]);
  const [ads, app, jobs, scans] = got.slice(4);
  const { x, ...a } = app[0];
  Object.assign(v, ads[0], a);
  const on = (kind, ar) => jobs.some((j) => j.kind === kind && (j.state === 'queued' || j.state === 'running') && (!ar || j.ar === ar));
  const pages = Object.fromEntries(scans.map((s) => [s.id, s.pages]));
  const was = v.x;
  v.x = [v.n, v.u, v.a, v.l, v.i, x, ...Object.values(pages)].join();
  if (v.x !== was) v.p = now;
  // (an ad that does not open is tried in three rounds)
  if (v.u && !on('orphan')) {
    v.j = v.h === v.u ? v.j + 1 : 1;
    v.h = v.u;
    if (v.j <= 3) await tool(env, v, [job(now, 'orphan', {}, 3)]);
  }
  // its first ads show while the others are still read
  if (!v.z && v.a && v.a !== v.b && now - (v.d || 0) > MIN) {
    await keep(env, id, v, now);
    [v.b, v.d] = [v.a, now];
  }
  return { on, pages, x, failed: jobs.some((j) => j.kind === 'list' && j.state === 'failed'), opened: !v.u || v.j > 3 };
}
// Ads that were opened in the tool's other way, without their texts and pictures: these come now. true = there are some
async function bare(env, id, v, now, s) {
  if (!s.x || s.on('assets') || (v.y = (v.y || 0) + 1) > 3) return false;
  await tool(env, v, [job(now, 'assets', { pkg: id }, 1)]);
  return true;
}

const STEPS = {
  async wait(env, id, v, now) {
    // the tool has an advertiser with one of these names: it reads its ads itself, or the owner left it out
    const had = (await env.COMPANIES.prepare(NAMES[2]).all()).results.filter((x) => v.names.some((n) => sameName(n, x.l))).sort((x, y) => y.ok - x.ok)[0];
    if (had) {
      Object.assign(v, { out: 'known', co: text(had.co, 60), ok: had.ok, adv: [advOf(had.id, had.l, had.c)] });
      return 'done';
    }
    // another app of this company is in the state land: this one goes on with its entry (its own ads were put aside there)
    const land = (await env.DB.prepare("SELECT v FROM reads WHERE st = 'land' ORDER BY at").all()).results.map((x) => JSON.parse(x.v));
    const o = land.find((x) => [...x.names, ...x.adv.map((a) => a.n)].some((a) => v.names.some((n) => sameName(n, a))));
    if (o) {
      Object.assign(v, { m: o.m, s: o.s, c: o.c, adv: o.adv, q: o.q, j: o.j, h: o.h, on: o.on || o.z, p: now });
      await tool(env, v, [[`UPDATE creatives SET vars_at = NULL, vars_try = -50 WHERE vars_at = 1 AND cr_id IN ${NEW}`, id]]);
      return 'open';
    }
    Object.assign(v, { m: `${TEMP} – ${v.names[0].replace(/[<>&"'`]+/g, ' ')}`, s: sec(now), k: 0, p: now });
    return 'find';
  },
  async find(env, id, v, now) {
    if (!v.c) {
      // (kept before it is made: should this program stop in between, the next step goes on here)
      const got = await tool(env, v, [
        ['INSERT OR IGNORE INTO companies (name, created_at) VALUES (?1, ?2)'],
        ['INSERT OR IGNORE INTO apps (company_id, pkg, title, first_seen, last_checked) SELECT id, ?3, ?4, ?2, ?2 FROM companies WHERE name = ?1 AND created_at = ?2', id, v.t],
        ...PARK.map((k) => job(now, k, {}, 9, v.s + 30 * 86400)),
        ...search(now, v.names[0]),
        ['SELECT id FROM companies WHERE name = ?1 AND created_at = ?2'],
      ]);
      v.c = got.at(-1)[0]?.id;
      if (!v.c) v.m = `${v.m} (${v.s})`; // (the name is taken)
      return 'find';
    }
    const [[last], A, [tab]] = await tool(env, v, [
      [`SELECT state FROM jobs WHERE company_id = ${MY} AND kind = 'discover' ORDER BY id DESC LIMIT 1`],
      [`SELECT ar_id AS id, legal_name AS n, region AS c, ads_max AS m, approved AS ok, probe_at AS p, probe_hits AS h FROM advertisers WHERE company_id = ${MY}`],
      [SEEN],
    ]);
    const found = A.filter((x) => x.ok === 1 || v.names.some((n) => sameName(n, x.n)));
    if (found.length) return take(env, v, now, found);
    if (last?.state === 'queued' || last?.state === 'running') return now - v.p > LATE ? over(env, id, v, now, 'late') : 'find';
    if (v.k + 1 < v.names.length) {
      v.k++;
      v.p = now;
      await tool(env, v, search(now, v.names[v.k]));
      return 'find';
    }
    // No advertiser has one of these names. The tool looks into a few ads of each one that the search found: the one with an ad for this app is it.
    const hit = A.filter((x) => x.h > 0);
    if (hit.length) return take(env, v, now, hit);
    // (one after the other, in its helper's tab: while that is closed nothing comes, so this time does not count)
    v.p = Math.max(v.p, ...A.map((x) => (x.p || 0) * 1000));
    if (!v.f || now - (+tab?.t || 0) * 1000 > TAB) v.f = now;
    if (A.some((x) => !x.p)) {
      if (now - v.p > LATE) return over(env, id, v, now, 'late');
      if (now - Math.max(v.f, v.p) < 3 * QUIET) return 'find';
    }
    return over(env, id, v, now, last?.state === 'failed' ? 'fail' : 'none');
  },
  async list(env, id, v, now) {
    const s = await look(env, id, v, now);
    const on = v.adv.filter((x) => s.on('list', x.id));
    const full = on.filter((x) => (s.pages[x.id] || 0) >= PAGES[+(v.adv.length > 1)]);
    if (full.length) {
      v.q = 1;
      await tool(env, v, full.flatMap((x) => [
        [`DELETE FROM jobs WHERE company_id = ${MY} AND kind = 'list' AND json_extract(payload, '$.arId') = ?3`, x.id],
        [`UPDATE scan_state SET finished_at = ?3, token = NULL WHERE ar_id = ?4 AND ar_id IN ${THEIR}`, sec(now), x.id],
        [`UPDATE advertisers SET baseline_done = 1, last_scan_at = ?3, scan_from = ?3 WHERE ar_id = ?4 AND company_id = ${MY}`, sec(now), x.id],
      ]));
    }
    if (on.length > full.length && now - v.p < LATE) return 'list';
    if (!v.n) return over(env, id, v, now, on.length > full.length ? 'late' : s.failed ? 'fail' : 'zero');
    v.p = now;
    return 'open';
  },
  async open(env, id, v, now) {
    const s = await look(env, id, v, now);
    if (s.opened && !v.r && v.a < LOOK && v.n > v.o) {
      // few of them are for the app, and there are pictures without a link: Google is asked for what is behind the newest ones
      v.r = v.p = now;
      await tool(env, v, [[`UPDATE creatives SET vars_at = NULL, vars_try = -50, state = CASE state WHEN 'pending' THEN 'nopreview' ELSE state END WHERE cr_id IN (SELECT cr_id FROM creatives WHERE preview_url IS NULL AND ifnull(vars_at, 1) = 1 AND ar_id IN ${THEIR} ORDER BY last_shown DESC, cr_id LIMIT ${LOOK})`]]);
      return 'open';
    }
    if (await bare(env, id, v, now, s)) return 'open';
    const quiet = now - v.p;
    if (s.opened ? quiet < QUIET && (v.w || v.i || s.on('assets')) : quiet < 10 * QUIET) return 'open';
    const out = v.a ? 'ok' : v.u > v.o / 2 ? 'fail' : 'zero';
    if (!s.opened || !(v.w || v.i) || out === 'fail') return over(env, id, v, now, out);
    Object.assign(v, { z: now, y: 0, out });
    await keep(env, id, v, now, true, false, still(v));
    // (the tool lists nothing for it again)
    await tool(env, v, [[`UPDATE advertisers SET approved = -1 WHERE company_id = ${MY}`]]);
    return 'land';
  },
  async land(env, id, v, now) {
    const s = await look(env, id, v, now);
    if (await bare(env, id, v, now, s)) return 'land';
    v.out = v.a ? 'ok' : 'zero';
    if ((!v.w && !v.i && s.opened && !s.on('assets')) || now - v.z > LATE) return over(env, id, v, now, v.out);
    if (v.p === now) await keep(env, id, v, now, true, false, still(v)); // (something new came)
    else await share(env, id, v, now);
    return 'land';
  },
  async tidy(env, id, v, now) {
    if (!v.e) return over(env, id, v, now, v.out);
    if (now - v.e < REST) return 'tidy';
    const [[r]] = await tool(env, v, [[`SELECT COUNT(*) AS n FROM jobs WHERE company_id = ${MY} AND state = 'running'`]]);
    if (r.n && now - v.e < 5 * REST) return 'tidy';
    // (a "Refresh now" of these minutes can have written over them)
    if (v.g && (await env.DB.prepare("SELECT json_extract(v, '$.g.up') AS t FROM ads WHERE id = ?").bind(id).first('t')) !== v.g) await keep(env, id, v, now, true);
    if (now - v.e < 5 * REST && (await share(env, id, v, now))) return 'tidy';
    await env.DB.prepare(WHOLE).run();
    await tool(env, v, [
      ...['packages', 'assets', 'regions', 'variations'].map((t) => [`DELETE FROM creative_${t} WHERE cr_id IN ${CR}`]),
      ...['creatives', 'scan_state'].map((t) => [`DELETE FROM ${t} WHERE ar_id IN ${THEIR}`]),
      ...['ad_state', 'advertiser_claims', 'alerts', 'accounts', 'apps', 'legal_names', 'advertisers', 'jobs'].map((t) => [`DELETE FROM ${t} WHERE company_id = ${MY}`]),
      ['DELETE FROM companies WHERE name = ?1 AND created_at = ?2'],
    ]);
    await kept(env, id, v, now);
    return 'done';
  },
};
// (nothing is read any more: what is there is all of it)
const WHOLE = "UPDATE ads SET v = json_remove(v, '$.g.part') WHERE json_extract(v, '$.g.part') = 1";
// The owner gave the entry another name: it is a company of the list now. Nothing of it goes, and the tool goes on with it. Or took it away there: what
// was read until then stays.
async function kept(env, id, v, now) {
  if (!v.c) return false;
  const co = await env.COMPANIES.prepare('SELECT name FROM companies WHERE id = ?1 AND created_at = ?2').bind(v.c, v.s).first('name');
  if (co === v.m) return false;
  await env.DB.batch([env.DB.prepare(WHOLE), env.DB.prepare("UPDATE ads SET v = json_remove(v, '$.g.cw', '$.g.iw') WHERE id = ?").bind(id)]);
  if (!co) {
    v.out ||= v.a ? 'ok' : 'stop';
    return true;
  }
  const its = 'ar_id IN (SELECT ar_id FROM advertisers WHERE company_id = ?1)';
  const run = (sql, ...a) => env.COMPANIES.prepare(sql).bind(v.c, ...a);
  await env.COMPANIES.batch([
    run(`DELETE FROM jobs WHERE company_id = ?1 AND kind IN ('${PARK.join("', '")}') AND run_after = ?2`, v.s + 30 * 86400),
    run('UPDATE advertisers SET approved = 1 WHERE company_id = ?1 AND approved = -1 AND ar_id IN (SELECT value FROM json_each(?2))', JSON.stringify((v.adv || []).map((x) => x.id))),
    run(`UPDATE creatives SET vars_at = NULL WHERE vars_at = 1 AND ${its}`),
    run('UPDATE companies SET orphans_at = NULL WHERE id = ?1'),
  ]);
  const g = await googleOf(env, id, now);
  delete g.ks;
  await env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2").bind(JSON.stringify(g), id).run();
  Object.assign(v, { out: 'kept', co: text(co, 60) });
  return true;
}

// One step of the app that is read, or of the next one that waits, or now and then of one in the state land; false = there is none. Many can ask for
// it (the page every few seconds, the timer): one at a time.
export async function step(env, now = Date.now()) {
  if (!env.COMPANIES) return false;
  const r = await env.DB.prepare("SELECT id, st FROM reads WHERE st <> 'done' AND (st <> 'land' OR t <= ?) ORDER BY st = 'land', st = 'wait', at LIMIT 1").bind(now - SLOW).first();
  if (!r) return false;
  const x = await env.DB.prepare('UPDATE reads SET t = ?1 WHERE id = ?2 AND st = ?3 AND t <= ?1 - ?4 RETURNING v').bind(now, r.id, r.st, LOCK).first();
  if (!x) return true;
  const v = JSON.parse(x.v);
  let { st } = r;
  try {
    for (let i = 0; i < 4 && st !== 'done'; i++) {
      const was = st;
      st = (await kept(env, r.id, v, now)) ? 'done' : await STEPS[was](env, r.id, v, now);
      v.er = 0;
      // (stopped by the owner in the meantime: that stands)
      const ok = await env.DB.prepare('UPDATE reads SET st = ?1, v = ?2 WHERE id = ?3 AND st = ?4 RETURNING id').bind(st, JSON.stringify(v), r.id, was).first();
      if (!ok || st === was || st === 'land') break;
    }
  } catch (e) {
    console.error(`read: ${st}: ${e.message}`);
    await env.DB.prepare("UPDATE reads SET v = json_set(v, '$.er', ifnull(json_extract(v, '$.er'), 0) + 1) WHERE id = ?").bind(r.id).run();
  }
  return true;
}

// For the page: names: [the names behind the app], k: which of them is searched for, adv: [its advertisers: { id, n: name, c: country }], n, o, u, a, l, w, i (see
// look), quiet: ms since something new came, first: the app that is read before this one, er: 1 = the tool does not answer
export async function view(env, id, now = Date.now()) {
  const r = await env.DB.prepare('SELECT at, st, v FROM reads WHERE id = ?').bind(id).first();
  if (!r) return { id, st: '' };
  const v = JSON.parse(r.v);
  const first = r.st === 'wait' ? await env.DB.prepare("SELECT json_extract(v, '$.t') AS t FROM reads WHERE st NOT IN ('done', 'wait', 'land') ORDER BY at LIMIT 1").first('t') : '';
  return { id, st: r.st, at: r.at, names: v.names, k: v.k || 0, adv: v.adv || [], ...Object.fromEntries(['n', 'o', 'u', 'a', 'l', 'w', 'i'].map((k) => [k, v[k] || 0])), out: v.out || '', co: v.co || '', ok: v.ok ?? 0, quiet: now - (v.p || r.at), first: first || '', er: v.er > 2 ? 1 : 0 };
}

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
      if (s === 'ready' && (await env.DB.prepare("SELECT 1 AS n FROM reads WHERE st IN ('find', 'list', 'open', 'land') AND json_extract(v, '$.p') < ? LIMIT 1").bind(now - TAB).first())) s = 'hang';
    } else if (!x && !t) s = 'none';
    return { s, t: Math.max(t, s === 'away' ? x : 0), r: s === 'rest' ? r : 0, u: /^https:\/\/[a-z0-9.-]+\/$/i.test(env.TOOL || '') ? env.TOOL : '' };
  } catch (e) {
    console.error(`helper: ${e.message}`);
    return null;
  }
}

export async function start(env, id, now = Date.now()) {
  if (!env.COMPANIES) throw fail('none');
  const { p, w, g } = JSON.parse((await env.DB.prepare('SELECT v FROM ads WHERE id = ?').bind(id).first('v')) || '{}');
  const names = [];
  for (const n of [p?.legal, w?.name, p?.dev].map((x) => text(x, 100))) if (n.length > 1 && !names.some((x) => sameName(x, n))) names.push(n);
  // (an app of the tool's own list needs no button)
  if (!names.length || g?.in) throw fail('none');
  const r = await env.DB.prepare("SELECT ifnull(SUM(st = 'wait'), 0) AS w, ifnull(SUM(at > ?1), 0) AS d FROM reads WHERE id <> ?2").bind(now - DAY, id).first();
  if (r.w >= WAIT || r.d >= PER_DAY) throw fail('many');
  await env.DB.prepare("INSERT INTO reads (id, at, t, st, v) VALUES (?1, ?2, 0, 'wait', ?3) ON CONFLICT (id) DO UPDATE SET at = excluded.at, t = 0, st = 'wait', v = excluded.v WHERE reads.st = 'done'").bind(id, now, JSON.stringify({ t: text(p?.t, 120) || id, names, p: now })).run();
  await step(env, now);
}
export async function stop(env, id, now = Date.now()) {
  await env.DB.batch([
    env.DB.prepare("UPDATE reads SET st = 'done', v = json_set(v, '$.out', 'stop') WHERE id = ? AND st = 'wait'").bind(id),
    env.DB.prepare("UPDATE reads SET st = 'tidy', t = 0, v = json_set(v, '$.out', 'stop') WHERE id = ? AND st IN ('find', 'list', 'open')").bind(id),
  ]);
  await step(env, now);
}
// The timer: a step a minute while an app is read (the page can be closed), until the timer comes again.
export async function timer(env, clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let i = 0; i < 5 && (await step(env, clock())); i++) if (i < 4) await sleep(MIN - 2000);
}
