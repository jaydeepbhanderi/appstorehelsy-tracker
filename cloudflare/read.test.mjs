// The owner's button "Get its Google ads" (read.mjs) without Cloudflare and without the internet: tables in memory (node:sqlite) in place of
// D1, a made-up ad library, and a made-up tool that does what waits in its queue, once a minute.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { TEMP } from './logins.mjs';
import { helper, start, step, stop, timer, view } from './read.mjs';

const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
const need = { skip: !DatabaseSync };
const MIN = 60e3;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 25, 12);
const ID = 'com.example.sand';
const sec = (t) => Math.floor(t / 1000);
const logs = [];
console.error = (...a) => logs.push(a.join(' '));

const MINE = /SEARCH_TABLES = """([^]*?)"""/.exec(fs.readFileSync(new URL('deploy.py', import.meta.url), 'utf8'))[1]; // the real ones
// (only what the button needs of them)
const TOOL = `CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT UNIQUE, created_at INTEGER, orphans_at INTEGER);
CREATE TABLE legal_names (company_id INTEGER, name TEXT, created_at INTEGER, UNIQUE (company_id, name));
CREATE TABLE accounts (company_id INTEGER, name TEXT, approved INTEGER, found_via TEXT, dev_legal TEXT);
CREATE TABLE apps (company_id INTEGER, pkg TEXT, account_name TEXT, title TEXT, first_seen INTEGER, last_checked INTEGER, UNIQUE (company_id, pkg));
CREATE TABLE advertisers (ar_id TEXT PRIMARY KEY, company_id INTEGER, legal_name TEXT, region TEXT, ads_max INTEGER, approved INTEGER DEFAULT 0, baseline_done INTEGER DEFAULT 0, last_scan_at INTEGER, scan_from INTEGER, probe_at INTEGER, probe_hits INTEGER);
CREATE TABLE jobs (id INTEGER PRIMARY KEY, company_id INTEGER, kind TEXT, payload TEXT, priority INTEGER, state TEXT DEFAULT 'queued', created_at INTEGER, updated_at INTEGER, run_after INTEGER);
CREATE TABLE scan_state (ar_id TEXT PRIMARY KEY, pages INTEGER, token TEXT, finished_at INTEGER);
CREATE TABLE creatives (cr_id TEXT PRIMARY KEY, ar_id TEXT, preview_url TEXT, image_url TEXT, first_shown INTEGER, last_shown INTEGER, state TEXT, vars_at INTEGER, vars_try INTEGER DEFAULT 0);
CREATE TABLE creative_packages (cr_id TEXT, pkg TEXT, PRIMARY KEY (cr_id, pkg));
CREATE TABLE creative_assets (cr_id TEXT, vidx INTEGER, headline TEXT, description TEXT, display_url TEXT, yt_id TEXT, image_url TEXT, layout TEXT, cta TEXT, PRIMARY KEY (cr_id, vidx));
CREATE TABLE creative_regions (cr_id TEXT, region INTEGER, first_shown INTEGER, last_shown INTEGER, PRIMARY KEY (cr_id, region));
CREATE TABLE creative_variations (cr_id TEXT, vidx INTEGER);
CREATE TABLE ad_state (company_id INTEGER, pkg TEXT);
CREATE TABLE advertiser_claims (company_id INTEGER, ar_id TEXT);
CREATE TABLE alerts (company_id INTEGER, title TEXT);`;
const ALL = [...TOOL.matchAll(/CREATE TABLE (\w+)/g)].map((x) => x[1]);

function d1(tables) {
  const db = new DatabaseSync(':memory:');
  db.exec(tables);
  const o = { fail: null };
  const st = (sql, args = []) => {
    const go = () => {
      if (o.fail?.(sql)) throw new Error('D1_ERROR: made to fail');
      // (D1 wants as many values as the statement has places)
      assert.equal(args.length, Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((x) => +x[1]), (sql.match(/\?(?!\d)/g) || []).length), sql);
      const s = db.prepare(sql);
      return s.columns().length ? s.all(...args).map((x) => ({ ...x })) : (s.run(...args), []);
    };
    return { bind: (...a) => st(sql, a), go, first: async (c) => { const r = go()[0]; return r ? (c ? r[c] : r) : null; }, all: async () => ({ results: go() }), run: async () => (go(), {}) };
  };
  return {
    prepare: (sql) => st(sql),
    // (all of it, or nothing)
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = list.map((x) => ({ results: x.go() }));
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    q: (sql, ...a) => db.prepare(sql).all(...a).map((x) => ({ ...x })),
    run: (sql, ...a) => db.prepare(sql).run(...a),
    o,
  };
}

// n ads, the newest first: for the app, for another one, or a picture that does not tell
const some = (n, f = (i) => (i % 2 ? 'other' : 'app')) => Array.from({ length: n }, (_, i) => f(i));
// lib: { searched name: [[advertiser, its name, country, ads]] }, ads: { advertiser: [kinds, see some()] }
function world({ lib = {}, ads = {}, p = { t: 'Example Sand', dev: 'Example Studio', legal: 'Example Sand Limited' }, w: seller = null } = {}) {
  const w = { t: NOW, awake: true, did: [], tool: d1(TOOL), own: d1(MINE) };
  const { tool, own } = w;
  w.env = { DB: own, COMPANIES: tool };
  // the owner's list: one company with an app, its ads, and an advertiser that waits for a yes
  tool.run("INSERT INTO companies VALUES (1, 'Acme', 5, 7)");
  tool.run("INSERT INTO advertisers (ar_id, company_id, legal_name, region, approved, baseline_done) VALUES ('AR0000001', 1, 'Acme Works Limited', 'IN', 1, 1), ('AR0000002', 1, 'Acme Waits Inc', 'US', 0, 0), ('AR0000003', 1, 'Acme Left Out GmbH', 'DE', -1, 0)");
  tool.run("INSERT INTO apps VALUES (1, 'com.acme.one', 'Acme Apps', 'One', 5, 5)");
  tool.run("INSERT INTO creatives VALUES ('CR0100000', 'AR0000001', 'x', NULL, 5, 6, 'pending', NULL, 0), ('CR0100001', 'AR0000001', NULL, 'x', 5, 6, 'image', NULL, 0)");
  tool.run("INSERT INTO creative_packages VALUES ('CR0100000', 'com.acme.one')");
  tool.run("INSERT INTO jobs VALUES (1, 1, 'list', '{\"arId\":\"AR0000001\"}', 5, 'queued', 5, 5, 9999999999)");
  own.run("INSERT INTO ads VALUES (?, ?, ?, ?, '', '', ?)", ID, w.t, w.t, w.t, JSON.stringify({ id: ID, at: w.t, g: { in: 0, co: [], n: 0, adv: [] }, p, w: seller }));
  const kind = (cr) => ads[`AR${cr.slice(2, 9)}`][+cr.slice(9)];
  const open = (cr) => {
    tool.run('INSERT INTO creative_packages VALUES (?, ?)', cr, kind(cr).endsWith('app') ? ID : 'com.example.other');
    tool.run("INSERT INTO creative_assets VALUES (?, 0, 'Pour the sand', 'Win', NULL, NULL, NULL, NULL, 'INSTALL')", cr);
  };
  // one minute of the tool, or of its helper in the browser, which can be closed (awake)
  w.work = () => {
    for (const j of tool.q("SELECT * FROM jobs WHERE state = 'queued' AND run_after <= ? ORDER BY priority, id", sec(w.t))) {
      const x = JSON.parse(j.payload);
      if (!w.awake && j.kind !== 'orphan') continue;
      w.did.push(`${j.kind} ${x.name || x.arId || x.pkg || ''}`.trim());
      let more = false;
      if (j.kind === 'discover') for (const [ar, n, c, max] of lib[x.name] || []) tool.run('INSERT OR IGNORE INTO advertisers (ar_id, company_id, legal_name, region, ads_max) VALUES (?, ?, ?, ?, ?)', ar, j.company_id, n, c, max);
      if (j.kind === 'list') {
        const at = tool.q('SELECT pages FROM scan_state WHERE ar_id = ?', x.arId)[0]?.pages || 0;
        const L = ads[x.arId] || [];
        L.slice(at * 100, at * 100 + 100).forEach((k, i) => {
          const cr = `CR${x.arId.slice(2)}${String(at * 100 + i).padStart(5, '0')}`;
          tool.run('INSERT INTO creatives VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)', cr, x.arId, k.startsWith('picture') ? null : 'x', k.startsWith('picture') ? 'x' : null, sec(NOW) - 864000, sec(NOW) - (at * 100 + i) * 60, k.startsWith('picture') ? 'image' : 'pending');
        });
        tool.run('INSERT INTO scan_state VALUES (?1, 1, NULL, NULL) ON CONFLICT (ar_id) DO UPDATE SET pages = pages + 1', x.arId);
        more = L.length > at * 100 + 100;
      }
      if (j.kind === 'orphan') {
        const L = tool.q("SELECT c.cr_id AS cr FROM creatives c JOIN advertisers a USING (ar_id) WHERE a.company_id = ? AND c.state = 'done' AND c.preview_url IS NOT NULL AND c.cr_id NOT IN (SELECT cr_id FROM creative_packages) LIMIT 51", j.company_id);
        for (const { cr } of L.slice(0, 50)) open(cr);
        more = L.length > 50;
      }
      tool.run("UPDATE jobs SET state = ? WHERE id = ? AND state = 'queued'", more ? 'queued' : 'done', j.id);
    }
    // the countries of a few ads, and what is behind a picture; the owner's own ones last
    if (w.awake)
      for (const { cr, u } of tool.q('SELECT cr_id AS cr, preview_url AS u FROM creatives WHERE vars_at IS NULL AND vars_try < 0 LIMIT 8')) {
        tool.run('UPDATE creatives SET vars_at = ? WHERE cr_id = ?', sec(w.t), cr);
        tool.run('INSERT INTO creative_regions VALUES (?, 2356, NULL, NULL), (?, 2840, NULL, NULL)', cr, cr);
        if (!u && kind(cr) !== 'picture') tool.run("UPDATE creatives SET preview_url = 'x', state = 'pending' WHERE cr_id = ?", cr);
      }
    // it looks into a few ads of each advertiser that nobody confirmed
    for (const { id } of tool.q('SELECT ar_id AS id FROM advertisers WHERE approved = 0 AND company_id > 1 AND probe_at IS NULL')) if (w.awake) tool.run('UPDATE advertisers SET probe_at = ?, probe_hits = ? WHERE ar_id = ?', sec(w.t), (ads[id] || []).slice(0, 40).filter((k) => k === 'app').length, id);
  };
  // m minutes, a step in each: true = it came to the state
  w.go = async (m, until) => {
    for (let i = 0; i < m; i++) {
      w.t += MIN;
      w.work();
      await step(w.env, w.t);
      if ((await w.see()).st === until) return true;
    }
    return false;
  };
  w.see = () => view(w.env, ID, w.t);
  w.g = () => JSON.parse(own.q('SELECT v FROM ads WHERE id = ?', ID)[0].v).g;
  // all that the tool's tables hold
  w.all = () => Object.fromEntries(ALL.map((t) => [t, tool.q(`SELECT * FROM ${t}`)]));
  w.entry = () => tool.q('SELECT name FROM companies WHERE id > 1').map((x) => x.name);
  return w;
}
const ONE = { lib: { 'Example Sand Limited': [['AR0000008', 'Example Sandwich Inc', 'US', 900], ['AR0000009', 'EXAMPLE SAND LTD.', 'HK', 60]] }, ads: { AR0000009: some(60) } };
const code = (p) => p.then(() => 'none thrown', (e) => e.code);

test("the whole way: the company's ads are read once, and nothing of it stays in the tool", need, async () => {
  const w = world(ONE);
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.deepEqual(w.entry(), [`${TEMP} – Example Sand Limited`]);
  const x = await w.see();
  assert.deepEqual([x.st, x.at, x.names, x.k, x.adv, x.out], ['find', NOW, ['Example Sand Limited', 'Example Studio'], 0, [], '']);
  // a second click changes nothing
  await start(w.env, ID, w.t + 9000);
  assert.deepEqual([w.entry().length, (await w.see()).at], [1, NOW]);
  // the advertiser with its name is taken, the other one that the search found is not
  assert.ok(await w.go(5, 'open'));
  const y = await w.see();
  assert.deepEqual([y.adv, y.n, y.o], [[{ id: 'AR0000009', n: 'EXAMPLE SAND LTD.', c: 'hk' }], 60, 60]);
  assert.deepEqual(w.tool.q('SELECT ar_id AS id FROM advertisers WHERE company_id > 1'), [{ id: 'AR0000009' }]);
  // the first ads of the app show before the others are read
  await w.go(1);
  assert.deepEqual([w.g().part, w.g().in, w.g().n > 0 && w.g().n < 30], [1, 0, true]);
  assert.ok(await w.go(9, 'tidy'));
  const g = w.g();
  assert.deepEqual([g.n, g.sn, g.su, g.sp, g.in, g.co, g.part, g.cut, g.ccn], [30, 60, 0, 0, 0, [], undefined, undefined, 15]);
  assert.deepEqual(g.adv.map((a) => [a.id, a.n, a.co, a.k]), [['AR0000009', 'EXAMPLE SAND LTD.', undefined, 30]]);
  assert.ok(g.once > NOW);
  assert.ok(await w.go(6, 'done'));
  assert.equal((await w.see()).out, 'ok');
  assert.deepEqual(w.all(), before);
  assert.deepEqual(w.g(), g);
  // over: no step more
  assert.equal(await step(w.env, w.t + HOUR), false);
  // the tool's own next steps for a new company did not run
  assert.deepEqual([...new Set(w.did.map((s) => s.split(' ')[0]))], ['discover', 'list', 'orphan']);
});

test('a large company: only its newest 1,000 ads; of several advertisers 500 each', need, async () => {
  const lib = { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 3000]] };
  const w = world({ lib, ads: { AR0000009: some(3000, (i) => (i % 10 ? 'other' : 'app')) } });
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.ok(await w.go(90, 'done'));
  const g = w.g();
  assert.deepEqual([g.n, g.sn, g.cut, w.did.filter((s) => s.startsWith('list')).length], [100, 1000, 1, 10]);
  assert.deepEqual(w.all(), before);
  const two = world({ lib: { 'Example Sand Limited': [...lib['Example Sand Limited'], ['AR0000010', 'Example Sand Ltd', 'CY', 150]] }, ads: { AR0000009: some(3000), AR0000010: some(150) } });
  await start(two.env, ID, two.t);
  assert.ok(await two.go(90, 'done'));
  assert.deepEqual([two.g().sn, two.g().adv.map((a) => [a.id, a.k])], [650, [['AR0000009', 250], ['AR0000010', 75]]]);
});

test('the names behind the app one after the other; nobody has them: that is said, and nothing is kept', need, async () => {
  const w = world({ lib: { 'Example Studio': [['AR0000008', 'Exemplary Studios', 'US', 9]] }, ads: { AR0000008: some(9, () => 'other') }, w: { name: 'Example Sand Ltd' } });
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  // (the AdMob account's name is the first one in other words)
  assert.deepEqual(w.did, ['discover Example Sand Limited', 'discover Example Studio']);
  assert.deepEqual([(await w.see()).out, w.g().once], ['none', undefined]);
  assert.deepEqual(w.all(), before);
});

test('an advertiser with another name: found by its ad for the app', need, async () => {
  const w = world({ lib: { 'Example Studio': [['AR0000007', 'Other Words Trading', 'SG', 40], ['AR0000008', 'Exemplary Studios', 'US', 9]] }, ads: { AR0000007: some(40), AR0000008: some(9, () => 'other') } });
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().adv.map((a) => a.n)], ['ok', 20, ['Other Words Trading']]);
});

test('none of its ads is for the app, or it has none', need, async () => {
  for (const L of [some(30, () => 'other'), []]) {
    const w = world({ lib: ONE.lib, ads: { AR0000009: L } });
    await start(w.env, ID, w.t);
    assert.ok(await w.go(60, 'done'));
    const g = w.g();
    assert.deepEqual([(await w.see()).out, g.n, g.sn, g.once > 0, g.adv], ['zero', 0, L.length, true, [{ id: 'AR0000009', n: 'EXAMPLE SAND LTD.', c: 'hk', k: 0 }]]);
  }
});

test("pictures that do not tell their app: Google is asked about the newest ones when the app has few ads", need, async () => {
  const w = world({ lib: ONE.lib, ads: { AR0000009: some(40, (i) => (i % 2 ? 'picture' : 'picture app')) } });
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  const g = w.g();
  assert.deepEqual([g.n, g.sn, g.sp], [8, 8, 32]);
  const many = world({ lib: ONE.lib, ads: { AR0000009: some(60, (i) => (i < 20 ? 'picture app' : 'app')) } });
  await start(many.env, ID, many.t);
  assert.ok(await many.go(60, 'done'));
  assert.deepEqual([many.g().n, many.g().sp], [40, 20]);
});

test('the tool has such an advertiser already: nothing is made there', need, async () => {
  for (const [legal, ok] of [['ACME WORKS LTD', 1], ['Acme Waits, Inc.', 0], ['Acme Left Out', -1]]) {
    const w = world({ p: { t: 'x', dev: 'Some Dev', legal } });
    const before = w.all();
    await start(w.env, ID, w.t);
    const x = await w.see();
    assert.deepEqual([x.st, x.out, x.co, x.ok, x.adv.length], ['done', 'known', 'Acme', ok, 1]);
    assert.deepEqual(w.all(), before);
  }
});

test('stopped: with the ads that were found until then; never in place of more ads that were read before', need, async () => {
  const w = world({ lib: ONE.lib, ads: { AR0000009: some(300) } });
  const before = w.all();
  const again = async (m, until) => {
    await start(w.env, ID, (w.t += HOUR));
    if (until) assert.ok(await w.go(20, until));
    await w.go(m);
    await stop(w.env, ID, (w.t += 9000));
    const x = await w.see();
    assert.equal(x.st, 'tidy');
    // (nothing of it waits in the tool's queue any more)
    assert.deepEqual(w.tool.q("SELECT kind FROM jobs WHERE company_id > 1 AND state = 'queued' AND run_after < 9e9 AND kind IN ('discover', 'list', 'orphan', 'assets')"), []);
    assert.ok(await w.go(9, 'done'));
    assert.deepEqual(w.all(), before);
    return x;
  };
  assert.deepEqual([(await again(0)).out, w.g().once], ['stop', undefined]);
  const x = await again(1, 'open');
  const g = w.g();
  assert.deepEqual([x.out, g.n > 0, g.n < 150, g.sn + g.su], ['ok', true, true, 300]);
  await start(w.env, ID, (w.t += HOUR));
  assert.ok(await w.go(60, 'done'));
  const whole = w.g();
  assert.deepEqual([whole.n, whole.su], [150, 0]);
  assert.equal((await again(1, 'open')).out, 'stop');
  assert.deepEqual(w.g(), whole);
  await stop(w.env, ID, w.t); // (over: nothing to stop)
  assert.equal((await w.see()).st, 'done');
});

test('one app at a time; at most five wait, and 20 a day; an app without a name behind it, or of the list, has no such button', need, async () => {
  const w = world(ONE);
  const add = (id, o = {}) => w.own.run("INSERT INTO ads VALUES (?, 1, 1, 1, '', '', ?)", id, JSON.stringify({ id, g: { in: 0, n: 0 }, p: { t: `App ${id}`, dev: `Maker of ${id}` }, w: null, ...o }));
  await start(w.env, ID, w.t);
  for (let i = 0; i < 6; i++) add(`com.example.n${i}`);
  for (let i = 0; i < 5; i++) await start(w.env, `com.example.n${i}`, w.t + 1 + i);
  const x = await view(w.env, 'com.example.n1', w.t);
  assert.deepEqual([x.st, x.first, w.entry().length], ['wait', 'Example Sand', 1]);
  assert.equal(await code(start(w.env, 'com.example.n5', w.t)), 'many');
  await stop(w.env, 'com.example.n1', w.t);
  assert.deepEqual([(await view(w.env, 'com.example.n1', w.t)).out, (await view(w.env, 'com.example.n5', w.t)).st], ['stop', '']);
  // the next one begins when the first one is over
  assert.ok(await w.go(60, 'done'));
  await w.go(1);
  assert.deepEqual([(await view(w.env, 'com.example.n0', w.t)).st, w.entry()], ['find', [`${TEMP} – Maker of com.example.n0`]]);
  w.own.run("DELETE FROM reads");
  for (let i = 0; i < 20; i++) w.own.run("INSERT INTO reads VALUES (?, ?, 0, 'done', '{}')", `com.old.n${i}`, w.t - HOUR);
  assert.equal(await code(start(w.env, 'com.example.n5', w.t)), 'many');
  assert.equal(await code(start(w.env, 'com.example.n5', w.t + 24 * HOUR)), 'none thrown');
  add('com.no.name', { p: null });
  add('com.of.list', { g: { in: 1, n: 0 } });
  for (const id of ['com.no.name', 'com.of.list', 'com.never.opened']) assert.equal(await code(start(w.env, id, w.t)), 'none', id);
  assert.equal(await code(start({ DB: w.own }, ID, w.t)), 'none');
  assert.deepEqual([await step({ DB: w.own }, w.t), await view(w.env, 'com.no.name', w.t)], [false, { id: 'com.no.name', st: '' }]);
});

test("the tool's helper is closed: it waits for two days, then it ends", need, async () => {
  const w = world(ONE);
  const before = w.all();
  w.awake = false;
  await start(w.env, ID, w.t);
  assert.equal(await w.go(47 * 60, 'tidy'), false);
  assert.ok((await w.see()).quiet > 46 * HOUR);
  assert.ok(await w.go(2 * 60, 'done'));
  assert.equal((await w.see()).out, 'late');
  assert.deepEqual(w.all(), before);
  // open again within that time: it goes on
  const x = world(ONE);
  x.awake = false;
  await start(x.env, ID, x.t);
  await x.go(20 * 60);
  x.awake = true;
  assert.ok(await x.go(60, 'done'));
  assert.equal(x.g().n, 30);
});

test("the tool's helper: its state for the page, from four values of the tool and nothing else of its settings", need, async () => {
  const w = world(ONE);
  const { tool } = w;
  const at = (m) => String(sec(w.t) - m * 60);
  const set = (o) => {
    tool.run('DELETE FROM settings');
    for (const [k, v] of Object.entries(o)) tool.run('INSERT INTO settings VALUES (?, ?)', k, v);
  };
  const see = async (o, env = {}) => {
    set(o);
    const h = await helper({ ...w.env, ...env }, w.t);
    return h && [h.s, h.t && (w.t - h.t) / MIN, h.r && (h.r - w.t) / MIN, h.u];
  };
  const run = JSON.stringify({ at: 1, st: 'run', hv: 9 });
  const rest = (m, more) => JSON.stringify({ all: { until: sec(w.t) + m * 60 }, ...more });
  tool.run('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  assert.deepEqual(await see({}), ['none', 0, 0, '']);
  assert.deepEqual(await see({ ext_seen_at: at(0), ext_state: run, assist_seen_at: at(1), atc_state: rest(-60) }), ['on', 1, 0, '']);
  // (its tab alone is enough; a short wait between two readings is no rest)
  assert.deepEqual(await see({ assist_seen_at: at(5), atc_state: rest(3) }), ['on', 5, 0, '']);
  // Google wants a rest: whatever else is heard
  assert.deepEqual(await see({ ext_seen_at: at(0), ext_state: run, assist_seen_at: at(1), atc_state: rest(120) }), ['rest', 1, 120, '']);
  assert.deepEqual(await see({ assist_seen_at: at(300), atc_state: rest(3) }), ['rest', 300, 3, '']);
  // what the extension says of itself; a state that is not known is a good one
  for (const st of ['off', 'key', 'set', 'net', 'upd']) assert.deepEqual(await see({ ext_seen_at: at(1), ext_state: JSON.stringify({ st }), assist_seen_at: at(90) }), [st, 90, 0, '']);
  assert.deepEqual(await see({ ext_seen_at: at(1), ext_state: JSON.stringify({ st: 'later' }), assist_seen_at: at(90) }), ['ready', 90, 0, '']);
  assert.deepEqual(await see({ ext_seen_at: at(1), ext_state: 'no JSON', atc_state: 'no JSON' }), ['ready', 0, 0, '']);
  // nothing is heard: since when
  assert.deepEqual(await see({ ext_seen_at: at(4), ext_state: run, assist_seen_at: at(90) }), ['away', 4, 0, '']);
  assert.deepEqual(await see({ assist_seen_at: at(6) }), ['away', 6, 0, '']);
  // the extension is there but its tab is quiet: something waits for it, so the tab hangs
  const quiet = { ext_seen_at: at(0), ext_state: run, assist_seen_at: at(500) };
  assert.deepEqual(await see(quiet), ['ready', 500, 0, '']);
  w.awake = false;
  await start(w.env, ID, w.t);
  assert.deepEqual(await see(quiet), ['ready', 500, 0, '']);
  await w.go(5);
  assert.equal((await see({ ...quiet, ext_seen_at: at(0) }))[0], 'ready');
  await w.go(2);
  assert.deepEqual(await see({ ...quiet, ext_seen_at: at(0) }), ['hang', 507, 0, '']);
  assert.equal((await see({ ...quiet, ext_seen_at: at(0), assist_seen_at: at(2) }))[0], 'on');
  await stop(w.env, ID, w.t);
  assert.equal((await see({ ...quiet, ext_seen_at: at(0) }))[0], 'ready');
  // the tool's address, when it is one
  assert.equal((await see({}, { TOOL: 'https://tool.example/' }))[3], 'https://tool.example/');
  for (const TOOL of ['http://tool.example/', 'https://tool.example/?a=1', 'javascript:alert(1)//', 'https://a"b.example/']) assert.equal((await see({}, { TOOL }))[3], '');
  // only read, and only these: no other row of the settings has a place in the question
  const asked = [];
  const only = { ...tool, prepare: (sql) => (asked.push(sql), tool.prepare(sql)) };
  await helper({ ...w.env, COMPANIES: only }, w.t);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^SELECT /);
  assert.deepEqual([...asked[0].matchAll(/key = '(\w+)'/g)].map((x) => x[1]), ['ext_seen_at', 'ext_state', 'assist_seen_at', 'atc_state']);
  assert.equal(asked[0].match(/settings/g).length, 4);
  // no tool, or one that does not answer: not known
  assert.equal(await helper({ DB: w.own }, w.t), null);
  tool.run('DROP TABLE settings');
  assert.equal(await helper(w.env, w.t), null);
});

test('the owner gives the entry another name: it is a company of the list from now on, and nothing of it goes', need, async () => {
  for (const at of ['list', 'open', 'tidy']) {
    const w = world({ lib: ONE.lib, ads: { AR0000009: some(300) } });
    await start(w.env, ID, w.t);
    assert.ok(await w.go(60, at));
    w.tool.run('UPDATE companies SET name = ? WHERE id > 1', 'Sand people');
    assert.ok(await w.go(60, 'done'));
    const x = await w.see();
    assert.deepEqual([x.out, x.co, w.entry()], ['kept', 'Sand people', ['Sand people']], at);
    assert.deepEqual(w.tool.q('SELECT approved AS ok FROM advertisers WHERE company_id > 1'), [{ ok: 1 }]);
    assert.ok(w.tool.q('SELECT COUNT(*) AS n FROM creatives WHERE ar_id = ?', 'AR0000009')[0].n > 0);
    // (its steps do not wait for much later any more)
    assert.deepEqual(w.tool.q("SELECT kind FROM jobs WHERE company_id > 1 AND state = 'queued' AND run_after > ?", sec(w.t)), []);
    assert.equal(w.g().once, undefined);
  }
});

test('the tables do not answer once: the next step goes on, and the page is told when it lasts', need, async () => {
  const w = world(ONE);
  const before = w.all();
  await start(w.env, ID, w.t);
  w.tool.o.fail = () => true;
  await w.go(2);
  assert.equal((await w.see()).er, 0);
  await w.go(1);
  assert.equal((await w.see()).er, 1);
  assert.match(logs.at(-1), /^read: find: D1_ERROR/);
  w.tool.o.fail = null;
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.g().n, (await w.see()).er], [30, 0]);
  assert.deepEqual(w.all(), before);
});

test('the timer takes a step a minute while an app is read, five at most; else it does nothing', need, async () => {
  const w = world(ONE);
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); w.t += ms; w.work(); };
  await timer(w.env, () => w.t, sleep);
  assert.deepEqual(slept, []);
  await start(w.env, ID, w.t);
  w.t += MIN;
  await timer(w.env, () => w.t, sleep);
  assert.deepEqual(slept, [58000, 58000, 58000, 58000]);
  // (the page can be closed: the timer alone brings it to its end)
  for (let i = 0; i < 6; i++) {
    w.t += MIN;
    await timer(w.env, () => w.t, sleep);
  }
  assert.deepEqual([(await w.see()).out, w.g().n, w.entry()], ['ok', 30, []]);
});
