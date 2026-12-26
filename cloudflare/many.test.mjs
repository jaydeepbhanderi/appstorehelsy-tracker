// The page "Ads" (many.mjs), what it gathers of a company (company.mjs), and the reader of Google's previews (preview.mjs), on the made-up tool of testing.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MANY, googleOf } from './ads.mjs';
import { copy, gOf, gather } from './company.mjs';
import { linesOf, list, one, press, renew } from './many.mjs';
import { filesOf, isPreview, kindOf, previewOf } from './preview.mjs';
import { step } from './read.mjs';
import { HOUR, ID, MIN, empty, fields, file, link, need, sec, some, still, world } from './testing.mjs';

console.error = () => {};
const DAY = 24 * HOUR;

// ---- What was typed
test('typed lines: links, IDs and names, each one once', () => {
  const see = (s) => linesOf(s).map((x) => x.app || (x.acc && `#${x.acc}`) || (x.name && `"${x.name}"`) || '?');
  assert.deepEqual(see('https://play.google.com/store/apps/details?id=com.a.one&hl=en_IN\n  com.b.two \n\nRiver Works\nmarket://details?id=com.c.three'), ['com.a.one', 'com.b.two', '"River Works"', 'com.c.three']);
  // several in one line, with commas or blanks; the same one twice
  assert.deepEqual(see('com.a.one, com.b.two;com.c.three com.a.one\ncom.a.one'), ['com.a.one', 'com.b.two', 'com.c.three']);
  assert.deepEqual(see('https://play.google.com/store/apps/details?hl=en&id=com.a.one and https://play.google.com/store/apps/details?id=com.b.two'), ['com.a.one', 'com.b.two']);
  // the page of an app in this panel, and those of developers
  assert.deepEqual(see('https://panel.example/#gallery/app/com.a.one\nhttps://play.google.com/store/apps/dev?id=1234567890123456789&hl=en\nhttps://play.google.com/store/apps/developer?id=River+Works%2C+Inc.'), ['com.a.one', '#1234567890123456789', '"River Works, Inc."']);
  // (a name with a comma, one that looks like an ID, one in another script)
  assert.deepEqual(see('River Works, Inc.\nBooking.com\nגלריה בע"מ'), ['"River Works, Inc."', 'Booking.com', '"גלריה בע"מ"']);
  assert.deepEqual(see('https://example.com/page\n!!\nx\n\u202e'), ['?', '?', '?']);
  assert.deepEqual([linesOf('').length, linesOf(null).length, linesOf('x'.repeat(9e4))[0].name.length], [0, 0, 100]);
  assert.deepEqual(linesOf('com.a.one\nhttps://play.google.com/store/apps/details?id=com.b.two').map((x) => x.link), [undefined, 1]);
});

// ---- The line
// Google Play as many.mjs asks it: apps { id: [title, developer, legal name] }, accounts { number: its first app }
const play = (apps = {}, accounts = {}) => {
  const G = {
    asked: [],
    behind: async (L) => (G.asked.push(...L), new Map(L.filter((id) => apps[id]).map((id) => [id, { t: apps[id][0], ic: `ic-${id}`, dc: 'hk', dev: apps[id][1], legal: apps[id][2] || '' }]))),
    first: async (L) => new Map(L.filter((a) => accounts[a]).map((a) => [a, accounts[a]])),
    fill: async (L) => new Map(L.filter((id) => apps[id]).map((id) => [id, { t: apps[id][0] }])),
    later: async (L) => (G.later_ = L).length > 0,
    wait: (p) => (G.rest = p),
    row: (id, a) => ({ id, t: a.t }),
  };
  return G;
};
const APPS = { [ID]: ['Example Sand', 'Example Studio', 'Example Sand Limited'], 'com.example.two': ['Two', 'Example Studio', 'Example Sand Ltd'], 'com.new.one': ['New', 'New Maker', ''], 'com.acme.one': ['One', 'Acme Apps', ''], 'com.acme.two': ['Two of Acme', 'Other account', 'ACME WORKS LTD'] };
const SAND = [['AR0000009', 'EXAMPLE SAND LTD.', 'HK', 60]];
const LIB = { lib: { 'Example Sand Limited': SAND, 'EXAMPLE SAND LTD.': SAND }, ads: { AR0000009: some(60, (i) => ['app', 'two', 'other'][i % 3]) }, own: 1 };
const what = (said) => said.map((x) => x[1]);
const add = (w, G, s) => press(w.env, G, { add: s }, w.t);

test('many apps and companies at once: every company once, those of the tool are copied, and nothing else goes there', need, async () => {
  const w = world(LIB);
  const before = w.all();
  const G = play(APPS, { 77: 'com.new.one' });
  const said = await add(w, G, `${ID}\ncom.example.two\nEXAMPLE SAND LTD\nhttps://play.google.com/store/apps/dev?id=77\nhttps://play.google.com/store/apps/dev?id=78\ncom.acme.one\ncom.acme.two\nAcme\nAcme Waits Inc\ncom.nobody.has.this\nBooking.com\n??\nhttps://play.google.com/store/apps/details?id=com.two\nCompany`);
  assert.deepEqual(said, [
    [ID, 'new', 'Example Sand'],
    ['com.example.two', 'line', 'Two'],
    ['EXAMPLE SAND LTD', 'line', 'EXAMPLE SAND LTD'],
    ['https://play.google.com/store/apps/dev?id=77', 'new', 'New Maker'],
    ['https://play.google.com/store/apps/dev?id=78', 'none', ''],
    ['com.acme.one', 'panel', 'One'],
    ['com.acme.two', 'panel', 'Two of Acme'],
    ['Acme', 'panel', 'Acme'],
    // (an advertiser that waits for the owner's yes in the tool does not tell the company)
    ['Acme Waits Inc', 'new', 'Acme Waits Inc'],
    ['com.nobody.has.this', 'none', ''],
    ['Booking.com', 'new', 'Booking.com'],
    ['??', 'what', ''],
    ['https://play.google.com/store/apps/details?id=com.two', 'none', ''],
    ['Company', 'new', 'Company'],
  ]);
  assert.deepEqual(w.all(), before);
  assert.deepEqual(w.own.q('SELECT id, st FROM reads ORDER BY at, id'), [{ id: ID, st: 'wait' }, { id: 'k1', st: 'copy' }, { id: 'com.new.one', st: 'wait' }, { id: 'n:acme waits inc', st: 'wait' }, { id: 'n:booking.com', st: 'wait' }, { id: 'n:company', st: 'wait' }]);
  assert.deepEqual(w.own.q('SELECT app, rd FROM wants ORDER BY app').map((x) => [x.app, x.rd]), [['com.acme.one', 'k1'], ['com.acme.two', 'k1'], [ID, ID], ['com.example.two', ID], ['com.new.one', 'com.new.one']]);
  // the company of the tool's list is copied first, and has nothing to wait for
  let L = await list(w.env, G, w.t, 'x');
  assert.deepEqual([L.line.map((x) => [x.id, x.st, x.t, x.n, x.na]), L.co, L.all], [[['k1', 'copy', 'Acme', 'Acme', 2], [ID, 'wait', 'Example Sand', 'Example Sand Limited', 2], ['com.new.one', 'wait', 'New Maker', 'New Maker', 1], ['n:acme waits inc', 'wait', 'Acme Waits Inc', 'Acme Waits Inc', 0], ['n:booking.com', 'wait', 'Booking.com', 'Booking.com', 0], ['n:company', 'wait', 'Company', 'Company', 0]], [], null]);
  await step(w.env, w.t);
  L = await list(w.env, G, w.t);
  assert.deepEqual([L.line.length, L.co.map((x) => [x.id, x.n, x.k, x.ads, x.apps])], [5, [['k1', 'Acme', 1, 2, 1]]]);
  // then the others one after the other; the page counts what is there so far
  w.steps = 9;
  await w.go(3);
  L = await list(w.env, G, w.t);
  assert.deepEqual(L.co.map((x) => [x.id, x.n, x.c, x.ads, x.apps, x.cw]), [['AR0000009', 'EXAMPLE SAND LTD.', 'hk', 60, 3, 30], ['k1', 'Acme', 'in', 2, 1, undefined]]);
  assert.ok(!L.line.some((x) => x.id === ID));
  assert.deepEqual([L.co[0].st.length, L.co[0].top, L.a, L.miss, G.later_], [4, [['com.example.other', 20, 20], [ID, 20, 20], ['com.example.two', 20, 20]], {}, 1, ['com.example.other', ID, 'com.example.two', 'com.acme.one']]);
  for (let i = 0; i < 90 && (await step(w.env, w.t)); i++) await w.go(1);
  L = await list(w.env, G, w.t, `${L.v}`);
  assert.deepEqual([L.line, L.all, L.no.map((x) => [x.id, x.out, x.t, x.na])], [[], 0, [['n:company', 'none', 'Company', 0], ['n:booking.com', 'none', 'Booking.com', 0], ['n:acme waits inc', 'known', 'Acme Waits Inc', 0], ['com.new.one', 'none', 'New Maker', 1]]]);
  assert.deepEqual([w.all(), w.entry()], [before, []]);
});

test('the same company once more: today its ads are there, "Read again" asks Google again', need, async () => {
  const w = world(LIB);
  const G = play(APPS);
  w.steps = 9;
  await add(w, G, ID);
  assert.deepEqual(what(await add(w, G, 'Example Sand Limited')), ['line']);
  // (its ads are there, and its countries still come: nothing is read twice)
  assert.ok(await w.go(60, 'land'));
  const again = (id) => press(w.env, G, { again: id }, w.t).then(() => '', (e) => e.code);
  assert.deepEqual([what(await add(w, G, 'Example Sand Limited')), await again('AR0000009'), w.count('list')], [['here'], 'soon', 1]);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual(what(await add(w, G, `com.example.two\nExample Sand Limited\n${ID}`)), ['here', 'here', 'here']);
  assert.deepEqual([await step(w.env, w.t), w.count('list')], [null, 1]);
  const at = () => w.own.q("SELECT at, json_extract(v, '$.once') AS once, json_extract(v, '$.ask') AS ask FROM cos")[0];
  const old = at();
  w.t += HOUR;
  assert.equal(await again('AR0000009'), '');
  // (its old ads stay until the new ones are there; its advertiser is known: no other name is tried)
  const L = await list(w.env, G, w.t);
  assert.deepEqual([L.line.map((x) => [x.id, x.st, x.na]), L.co.length, L.co[0].once], [[[ID, 'wait', 2]], 1, old.once]);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.count('discover'), w.count('list'), at().once > old.once + HOUR, JSON.parse(at().ask)], [2, 2, true, [ID, 'com.example.two']]);
  // the next day it is read again when it is asked for
  w.t += DAY;
  assert.deepEqual(what(await add(w, G, 'Example Sand Limited')), ['new']);
  assert.equal(await again('AR0000008'), 'none');
});

test('a company of the tool: copied again when it is opened hours later; its ads as the tool has them', need, async () => {
  const w = world(LIB);
  const G = play(APPS);
  await add(w, G, 'com.acme.one');
  await step(w.env, w.t);
  const see = async (m) => { w.t += m * MIN; const x = await one(w.env, G, 'k1', '', w.t); return [x.at, x.v.ads, x.g.n, x.apps]; };
  const first = await see(5);
  assert.deepEqual([first[1], first[2], first[3]], [2, 2, [[1, 0, { id: 'com.acme.one', t: 'One' }]]]);
  w.tool.run("INSERT INTO creatives VALUES ('CR0100002', 'AR0000001', 'x', NULL, 5, 6, 'pending', NULL, 0)");
  assert.deepEqual((await see(5)).slice(0, 2), [first[0], 2]);
  // (nobody waits for it: what is there shows, the new copy is there for the next look)
  assert.deepEqual((await see(6 * 60)).slice(0, 2), [first[0], 2]);
  await G.rest;
  assert.deepEqual((await see(1)).slice(1, 3), [3, 3]);
  // "Read again" does the same at once
  w.tool.run("DELETE FROM creatives WHERE cr_id = 'CR0100002'");
  await press(w.env, G, { again: 'k1' }, w.t);
  await step(w.env, w.t);
  assert.equal((await see(0))[1], 2);
  // (the company is not there any more: what was copied stays)
  w.tool.run('DELETE FROM companies');
  assert.equal((await see(7 * 60))[1], 2);
  await G.rest;
  assert.equal((await see(1))[1], 2);
});

test('a company of the tool with very many ads: all of them count, for each of its apps too; an app shows all of its ads, as its own page does', need, async () => {
  const w = world(LIB);
  const G = play(APPS);
  const { tool } = w;
  tool.run("DELETE FROM creatives; DELETE FROM creative_packages; DELETE FROM creative_assets; DELETE FROM creative_regions");
  tool.run("INSERT INTO advertisers (ar_id, company_id, legal_name, region, approved, last_scan_at) VALUES ('AR0000007', 1, 'Not looked at yet', 'US', 0, 5), ('AR0000006', NULL, 'Somebody else', 'US', 0, 5)");
  // 4,000 ads, the newest first: 3,200 of the one app, then 800 of the other one; and 5 of others for that one
  tool.run(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4005) INSERT INTO creatives SELECT printf('CR%07d', i), CASE WHEN i > 4003 THEN 'AR0000006' WHEN i > 4000 THEN 'AR0000007' ELSE 'AR0000001' END, 'x', NULL, ${sec(w.t)} - i * 600, ${sec(w.t)} - i * 60, 'done', 5, 0 FROM n`);
  tool.run("INSERT INTO creative_packages SELECT cr_id, CASE WHEN cr_id > 'CR0003200' THEN 'com.acme.two' ELSE 'com.acme.one' END FROM creatives");
  tool.run("INSERT INTO creative_assets SELECT cr_id, 0, 'Line', NULL, NULL, printf('video%06d', substr(cr_id, 3) % 700), NULL, '', NULL, 1 FROM creatives");
  const all = async (id, app = '') => (await one(w.env, G, id, app, w.t)).g;
  const said = async () => { const x = await one(w.env, G, 'k1', '', w.t); return [x.v.ads, x.g.n, x.g.k.v, x.v.apps, x.apps.map(([n, r, a]) => [a.id, n]), x.v.top.map(([a, n]) => [a, n])]; };
  await add(w, G, 'com.acme.one');
  await step(w.env, w.t);
  const now = [4000, 4000, 700, 2, [['com.acme.one', 3200], ['com.acme.two', 800]], [['com.acme.one', 3200], ['com.acme.two', 800]]];
  assert.deepEqual(await said(), now);
  // its older app: every ad for it, with who pays for them; and the page of the app itself says the same from now on
  w.own.run('INSERT INTO ads VALUES (?, 1, 1, 1, ?, ?, ?)', 'com.acme.two', '', '', JSON.stringify({ id: 'com.acme.two', at: 1, g: { n: 3, once: 7 }, p: { t: 'Two' } }));
  const g = await all('k1', 'com.acme.two');
  assert.deepEqual([g.n, g.adv.map((x) => [x.id, x.k, x.co])], [805, [['AR0000001', 800, 'Acme'], ['AR0000007', 3, undefined], ['AR0000006', 2, undefined]]]);
  const kept = JSON.parse(w.own.q("SELECT v FROM ads WHERE id = 'com.acme.two'")[0].v);
  assert.deepEqual([kept.g, kept.p.t, 'ks' in g], [g, 'Two', false]);
  await assert.rejects(all('k1', 'com.other.app'), { code: 'none' });
  // copied by an earlier version, with its newest 3,000 only: copied anew when it is opened, and by the timer
  const old = () => w.own.run("UPDATE cos SET v = json_set(json_remove(v, '$.all'), '$.ads', 3000)");
  old();
  assert.deepEqual(await said(), now);
  old();
  assert.deepEqual([await renew(w.env, w.t), await renew(w.env, w.t)], [1, 0]);
  assert.deepEqual(await said(), now);
  // the tables gave no answer when an earlier version of the timer was at it (all: 0): once more
  w.own.run("UPDATE cos SET v = json_set(v, '$.all', 0, '$.ads', 3000)");
  assert.deepEqual([await renew(w.env, w.t), (await said())[0], w.own.q("SELECT v FROM cos")[0].v.includes('why')], [1, 4000, false]);
  // they give none now: what is there stays, and the timer does not ask for it all the time. When the owner opens it, it is tried at once
  const why = () => JSON.parse(w.own.q('SELECT v FROM cos')[0].v).why;
  old();
  tool.o.fail = (q) => q.includes('json_group_array') || q.includes('yt_id');
  assert.deepEqual([await renew(w.env, w.t), await renew(w.env, w.t), (await said())[0], why()], [1, 0, 3000, 'D1_ERROR: made to fail']);
  tool.o.fail = null;
  assert.deepEqual([(await said())[0], why()], [4000, undefined]);
  // the tool does not know it any more: it stays
  old();
  tool.run('DELETE FROM companies');
  assert.deepEqual([await renew(w.env, w.t), await renew(w.env, w.t), (await said())[0], why()], [1, 0, 3000, 'no ads']);
});

test('more ads than the tables can answer for in one go: counted in parts, the lists are of the newest ones; the timer does it, no answer waits for it', need, async () => {
  const w = world(LIB);
  const G = play(APPS);
  const { tool } = w;
  tool.run('DELETE FROM creatives; DELETE FROM creative_packages; DELETE FROM creative_assets; DELETE FROM creative_regions');
  tool.run("INSERT INTO advertisers (ar_id, company_id, legal_name, region, approved, last_scan_at) VALUES ('AR0000007', 1, 'Acme Two', 'US', 1, 5), ('AR0000006', NULL, 'Somebody else', 'US', 0, 5)");
  // 45,000 ads, the newest first, of two advertisers in turn: 40,000 of the one app, then 5,000 of the other one; and 50 of others for the first one, the oldest.
  // Each video is that of 90 ads one after the other; the first ad has no first day
  const n = 2 * MANY + 5000;
  tool.run(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n + 50}) INSERT INTO creatives SELECT printf('CR%07d', i), CASE WHEN i > ${n} THEN 'AR0000006' WHEN i % 3 = 0 THEN 'AR0000007' ELSE 'AR0000001' END, 'x', NULL, CASE WHEN i > 1 THEN ${sec(w.t)} - i * 600 END, ${sec(w.t)} - i * 60, 'done', 5, 0 FROM n`);
  tool.run(`INSERT INTO creative_packages SELECT cr_id, CASE WHEN cr_id > printf('CR%07d', ${n}) THEN 'com.acme.one' WHEN cr_id > printf('CR%07d', ${2 * MANY}) THEN 'com.acme.two' ELSE 'com.acme.one' END FROM creatives`);
  tool.run("INSERT INTO creative_assets SELECT cr_id, 0, 'Line', NULL, NULL, printf('video%06d', (substr(cr_id, 3) - 1) / 90), NULL, '', NULL, 1 FROM creatives");
  tool.run("INSERT INTO creative_regions SELECT cr_id, 2356 + (cr_id > printf('CR%07d', 30000)) * 484, NULL, NULL FROM creatives");
  await add(w, G, 'com.acme.one');
  // the page asks: it is left to the timer, which tells how many there are
  await step(w.env, w.t);
  assert.deepEqual([(await list(w.env, G, w.t)).line.map((x) => x.st), w.own.q('SELECT * FROM cos')], [['copy'], []]);
  const most = [];
  const { batch } = tool;
  tool.batch = (L) => (most.push(L.length), batch(L));
  await step(w.env, (w.t += MIN), w.hooks);
  assert.ok(Math.max(...most) <= 3, `${most}`);
  const x = await one(w.env, G, 'k1', '', w.t);
  const newest = Math.ceil(MANY / 90);
  assert.deepEqual([x.v.ads, x.g.n, x.g.nw, x.g.k.v, x.apps.map(([k, r, a]) => [a.id, k]), x.v.apps, x.g.cc, x.v.cc], [n, n, MANY, newest, [['com.acme.one', 2 * MANY], ['com.acme.two', 5000]], 2, [['in', MANY]], 1]);
  assert.deepEqual(x.g.adv.map((a) => [a.n, a.k]), [['Acme Works Limited', n - n / 3], ['Acme Two', n / 3]]);
  // (the same as in one go)
  const all = tool.q(`SELECT COUNT(*) AS n, MIN(first_shown) AS f, MAX(last_shown) AS z, SUM(first_shown >= ${sec(w.t) - 30 * 86400}) AS m, SUM(last_shown >= CASE ar_id WHEN 'AR0000001' THEN ${sec(w.t) - 3600} ELSE ${sec(w.t) - 864000} END - 259200) AS r FROM creatives WHERE ar_id <> 'AR0000006'`)[0];
  const { f, z, m, r } = x.g;
  assert.deepEqual({ n: x.g.n, f, z, m }, { n: all.n, f: all.f, z: all.z, m: all.m });
  assert.deepEqual([x.g.mo.reduce((a, y) => a + y[1], 0), x.g.mo.map((y) => y[0]).join() === [...x.g.mo].map((y) => y[0]).sort().join(), x.g.v[0].n, x.v.adv.map((a) => a.r).reduce((a, b) => a + b, 0)], [n - 1, true, 90, r]);
  // its app: with the ads of others, on its own page as well
  const { g } = await one(w.env, G, 'k1', 'com.acme.one', w.t);
  const own = await googleOf(w.env, 'com.acme.one', w.t);
  assert.deepEqual([g.n, g.nw, g.k.v, g.adv.map((a) => a.k), g.co, own.n], [2 * MANY + 50, MANY, newest, [26667, 13333, 50], ['Acme'], g.n]);
  // hours later: what is there shows, and the timer copies it
  tool.run("DELETE FROM creatives WHERE cr_id = 'CR0044000'");
  const ads = async (h) => (await one(w.env, G, 'k1', '', (w.t += h * HOUR))).v.ads;
  assert.equal(await ads(7), n);
  await G.rest;
  assert.deepEqual([await ads(0), await renew(w.env, w.t), await ads(0), await renew(w.env, w.t)], [n, 1, n - 1, 0]);
});

test('a typed name that no advertiser has: the owner chooses one of those that Google shows, or removes it', need, async () => {
  const w = world({ own: 1, lib: { 'Sand Makers': [['AR0000009', 'Sand Making Trading', 'HK', 60], ['AR0000008', 'Other Sands', 'US', 900]], 'Sand Making Trading': [['AR0000009', 'Sand Making Trading', 'HK', 60]] }, ads: LIB.ads });
  const before = w.all();
  const G = play(APPS);
  w.steps = 9;
  await add(w, G, 'Sand Makers\nNobody');
  const id = 'n:sand makers';
  assert.ok(await w.go(30, 'done', 'n:nobody'));
  assert.ok(await w.go(30, 'done', id));
  let L = await list(w.env, G, w.t);
  assert.deepEqual(L.no.map((x) => [x.id, x.out, x.ch?.map((c) => [c.id, c.n, c.c, c.m])]), [['n:nobody', 'none', undefined], [id, 'pick', [['AR0000008', 'Other Sands', 'us', 900], ['AR0000009', 'Sand Making Trading', 'hk', 60]]]]);
  const bad = async (x) => press(w.env, G, x, w.t).then(() => '', (e) => e.code);
  assert.deepEqual([await bad({ pick: [id, 'AR0000001'] }), await bad({ pick: [id] }), await bad({ pick: ['n:nobody', 'AR0000009'] })], ['none', 'id', 'none']);
  await press(w.env, G, { pick: [id, 'AR0000009'] }, (w.t += MIN));
  assert.ok(await w.go(60, 'done', id));
  L = await list(w.env, G, w.t);
  assert.deepEqual([L.co.map((x) => [x.id, x.n, x.ads]), L.no.map((x) => x.id)], [[['AR0000009', 'Sand Making Trading', 60]], ['n:nobody']]);
  await press(w.env, G, { drop: 'n:nobody' }, w.t);
  assert.deepEqual((await list(w.env, G, w.t)).no, []);
  assert.deepEqual(w.all(), before);
});

test('removed or stopped while it is read', need, async () => {
  const w = world({ ...LIB, lib: { ...LIB.lib, Second: [['AR0000010', 'Second', 'IN', 10]] }, ads: { ...LIB.ads, AR0000010: some(10, () => 'second') } });
  const before = w.all();
  const G = play(APPS);
  w.busy = true;
  w.steps = 9;
  await add(w, G, `${ID}\nSecond\nThird`);
  await press(w.env, G, { stop: 'n:third' }, w.t);
  assert.deepEqual((await list(w.env, G, w.t)).line.map((x) => x.id), [ID, 'n:second']);
  // (its countries still come: it does not come back with them)
  assert.ok(await w.go(30, 'land'));
  await press(w.env, G, { drop: 'AR0000009' }, w.t);
  w.busy = false;
  for (let i = 0; i < 60 && w.entry().length; i++) await w.go(1);
  const L = await list(w.env, G, w.t);
  assert.deepEqual([L.co.map((x) => x.id), L.no, L.line], [['AR0000010'], [], []]);
  assert.deepEqual(w.all(), before);
  // asked for again: it is read again
  assert.deepEqual(what(await add(w, G, ID)), ['new']);
  // stopped with a few ads: these stay
  w.steps = 1;
  assert.ok(await w.go(9, 'open'));
  await press(w.env, G, { stop: ID }, w.t);
  assert.ok(await w.go(9, 'done'));
  assert.deepEqual((await list(w.env, G, w.t)).co.map((x) => [x.id, x.sn > 0]), [['AR0000009', true], ['AR0000010', true]]);
});

test("an app whose developer no advertiser has the name of: which other company is looked into, and at the end what came of each one", need, async () => {
  const w = world({ own: 1, lib: { ...LIB.lib, 'First Try Ltd': [['AR0000061', 'First Try Ltd', 'IN', 20]], 'Second Try Ltd': [['AR0000062', 'Second Try Ltd', 'IN', 20]] }, ads: { ...LIB.ads, AR0000061: some(20, () => 'other'), AR0000062: some(20, () => 'other') }, leads: [{ n: 'First Try Ltd', by: 'file', at: ['unity'] }, { n: 'Second Try Ltd', by: 'word', at: [] }] });
  const G = play({ ...APPS, 'com.nobody.app': ['Nobody App', 'Nobody Dev', 'Nobody At Google'] });
  w.steps = 9;
  await add(w, G, 'com.nobody.app');
  assert.ok(await w.go(20, 'try', 'com.nobody.app'));
  const see = async () => (await list(w.env, G, w.t)).line.map((x) => [x.id, x.st, x.t, x.n, x.try, x.quiet]);
  assert.deepEqual(await see(), [['com.nobody.app', 'try', 'Nobody App', 'First Try Ltd', [1, 2], 0]]);
  // (nobody knows yet which ones there are)
  w.own.run("UPDATE reads SET v = json_remove(v, '$.T', '$.ti')");
  assert.deepEqual(await see(), [['com.nobody.app', 'try', 'Nobody App', '', [0, 0], 0]]);
  await w.go(1);
  // the others of the line come before it, and only of these it is known when their ads are here
  await add(w, G, 'Slow Company');
  let L = await list(w.env, G, w.t);
  assert.deepEqual([L.line.map((x) => x.id), L.all === L.line[0].sec, L.line[1].sec > L.line[0].sec], [['n:slow company', 'com.nobody.app'], true, true]);
  assert.ok(await w.go(60, 'done', 'com.nobody.app'));
  L = await list(w.env, G, w.t);
  const x = L.no.find((y) => y.id === 'com.nobody.app');
  assert.deepEqual([x.out, x.names, x.T.map((y) => [y.n, y.by, y.at, y.r, y.k])], ['none', ['Nobody At Google', 'Nobody Dev'], [['First Try Ltd', 'file', ['unity'], 'ads', 20], ['Second Try Ltd', 'word', [], 'ads', 20]]]);
  // (how long that took says nothing of the others)
  assert.equal(L.per, 110);
});

test('how long it takes: by the last ones; unknown while the helper does not read', need, async () => {
  const w = world(LIB);
  const G = play(APPS);
  const sees = async () => { const L = await list(w.env, G, w.t); return [L.hp.s, L.per, L.line.map((x) => x.sec), L.all]; };
  await add(w, G, 'One\nTwo\nThree');
  assert.deepEqual(await sees(), ['none', 110, [null, null, null], null]);
  w.tool.run("INSERT INTO settings VALUES ('assist_seen_at', ?)", String(sec(w.t)));
  assert.deepEqual(await sees(), ['on', 110, [160, 270, 380], 380]);
  // three that were read: 60, 70 and 200 s until the list was there, 10 s for its ads
  for (const [i, s] of [60, 70, 200].entries()) w.own.run("INSERT INTO reads VALUES (?, ?, 0, 'done', ?)", `n:old${i}`, w.t - HOUR, JSON.stringify({ out: 'ok', s: sec(w.t) - 9000, hd: w.t - 9e6 + s * 1000, z: w.t - 9e6 + s * 1000 + 10e3 }));
  assert.deepEqual(await sees(), ['on', 70, [80, 150, 220], 220]);
  // one is searched for since 30 s
  await step(w.env, w.t);
  w.t += 30e3;
  assert.deepEqual(await sees(), ['on', 70, [50, 120, 190], 190]);
  // its ads are opened: 40 of 100 in 20 s
  w.own.run("UPDATE reads SET st = 'open', v = json_set(v, '$.o', 100, '$.n', 110, '$.u', 60, '$.k', 3, '$.hd', ?) WHERE st = 'find'", w.t - 20e3);
  const L = await list(w.env, G, w.t);
  assert.deepEqual(L.line.map((x) => [x.st, x.sec, x.n, x.a, x.o, x.u, x.k]), [['open', 30, 'One', 110, 100, 60, 3], ['wait', 80, 'Two', 0, 0, 0, 0], ['wait', 150, 'Three', 0, 0, 0, 0]]);
});

test('every ad of a company gathered at once says the same for an app as the questions for that app alone', need, async () => {
  const w = world();
  const { tool } = w;
  tool.run("UPDATE advertisers SET last_scan_at = ? WHERE company_id = 1", sec(w.t) - 3600);
  for (let i = 0; i < 90; i++) {
    const cr = `CR02${String(i).padStart(5, '0')}`;
    const video = i % 3 === 0, picture = i % 3 === 1;
    tool.run('INSERT INTO creatives VALUES (?, ?, ?, NULL, ?, ?, ?, 5, 0)', cr, i % 7 ? 'AR0000001' : 'AR0000002', 'x', sec(w.t) - 86400 * (i % 40) - 86400, sec(w.t) - 86400 * (i % 9), 'done');
    if (i % 5) tool.run('INSERT INTO creative_packages VALUES (?, ?)', cr, i % 2 ? 'com.acme.one' : 'com.acme.two');
    tool.run('INSERT INTO creative_assets VALUES (?, 0, ?, ?, NULL, ?, ?, ?, ?, 1)', cr, `Line ${i % 4}`, i % 6 ? `Text ${i % 5}` : null, video ? `video${String(i % 8).padStart(6, '0')}` : null, picture ? `https://tpc.googlesyndication.com/simgad/${10000 + (i % 10)}` : null, video ? ['youtube_home', 'discover', 'shorts'][i % 4] || '' : '', i % 2 ? 'Install' : null);
    for (const c of [2356, 2840, 2076].slice(0, i % 4)) tool.run('INSERT INTO creative_regions VALUES (?, ?, NULL, NULL)', cr, c);
  }
  const W = await gather(w.env, '(SELECT ar_id FROM advertisers WHERE company_id = ?1)', [1], w.t);
  assert.deepEqual([...W.p.keys()].sort(), ['com.acme.one', 'com.acme.two']);
  for (const app of W.p.keys()) {
    const { ks, co, by, ...g } = await googleOf(w.env, app, w.t);
    const mine = gOf(W, app);
    assert.ok(g.n > 20 && g.v.length > 2 && g.i.length > 2 && g.cc.length > 1);
    for (const k of Object.keys(mine).filter((x) => !['in', 'co'].includes(x))) assert.deepEqual(mine[k], g[k], `${app}: ${k}`);
  }
  // the company as a whole; without an advertiser of its own there is nothing, and no such company is something else
  assert.equal(await copy(w.env, 1, w.t), 79);
  const its = JSON.parse(w.own.q("SELECT v FROM coads WHERE co = 'k1' AND app = ''")[0].v);
  const both = gOf(await gather(w.env, '(SELECT ar_id FROM advertisers WHERE company_id = ?1 AND approved = 1)', [1], w.t), '');
  assert.deepEqual([its.in, its.co], [1, ['Acme']]);
  for (const k of Object.keys(both).filter((x) => !['in', 'co', 'ks'].includes(x))) assert.deepEqual(its[k], both[k], `the company: ${k}`);
  const [c] = w.own.q('SELECT v FROM cos').map((x) => JSON.parse(x.v));
  assert.deepEqual([c.n, c.k, c.ads, c.apps, c.st.length, c.adv.map((a) => [a.id, a.k])], ['Acme', 1, 79, 2, 4, [['AR0000001', 79]]]);
  tool.run("INSERT INTO companies VALUES (5, 'Empty', 5, 7)");
  assert.deepEqual([await copy(w.env, 5, w.t), await copy(w.env, 6, w.t)], [0, null]);
});

// ---- Google's previews
test("a preview of an app's ad: which app, its texts, its video or picture", () => {
  const a = { layout: 'youtube_home', appId: 'com.example.sand', headline: "Pour & win, it's <fun>", description: 'Sand\ngame', callToActionInstall: 'Install', video_videoId: 'abcDEF_-123' };
  assert.deepEqual(previewOf(fields(a)), { pkgs: ['com.example.sand'], a: { headline: "Pour & win, it's <fun>", description: 'Sand game', ytId: 'abcDEF_-123', image: '', layout: 'youtube_home', cta: 'Install' } });
  // the app by its link only; a picture; a still in place of the video's id; the app's own icons are none of the ad's pictures
  const link_ = 'https://play.google.com/store/apps/details?id=com.example.two&hl=en';
  const { appId, video_videoId, ...b } = a;
  assert.deepEqual(previewOf(fields({ ...b, landscapeImage: 'https://tpc.googlesyndication.com/simgad/123456789', appIconStandard: 'https://tpc.googlesyndication.com/simgad/555555' }, link_))?.a.image, 'https://tpc.googlesyndication.com/simgad/123456789');
  assert.deepEqual(previewOf(fields({ ...b, thumb: 'https://i.ytimg.com/vi/abcDEF_-123/hqdefault.jpg' }, link_)), { pkgs: ['com.example.two'], a: { ...previewOf(fields(a)).a, ytId: 'abcDEF_-123' } });
  // of a website: read, but for no app. Without its place, or without any address: not known
  assert.deepEqual(previewOf(fields(b, 'https://shop.example/')).pkgs, []);
  assert.deepEqual([previewOf(fields(b)), previewOf(fields({ appId }))], [null, null]);
});
test('a preview with a finished page: its texts by the marks of the template, the app by its link', () => {
  const to = encodeURIComponent('https://play.google.com/store/apps/details?id=com.example.sand&referrer=x');
  const page = (parts) => `<div><a data-asoch-targets="ad0,ochImage" href="https://www.googleadservices.com/x?adurl=${to}"><img src="https://tpc.googlesyndication.com/simgad/987654321"></a>${parts}</div>`;
  const p = (k, s) => `<a class="x" data-asoch-targets="ad0,och${k}" href="#"><span>${s}</span></a>`;
  assert.deepEqual(previewOf(file(page(p('Title', 'Sand &amp; Water') + p('Body', 'Pour it') + p('Button', 'Open')))), { pkgs: ['com.example.sand'], a: { headline: 'Sand & Water', description: 'Pour it', ytId: '', image: 'https://tpc.googlesyndication.com/simgad/987654321', layout: '', cta: 'Open' } });
  // (a title alone is the app's name)
  assert.equal(previewOf(file(page(p('Title', 'Sand'))))?.a.headline, '');
  // a video ad; one that leads nowhere on Google Play is not known here
  assert.deepEqual(previewOf(file(`<video poster="https://i.ytimg.com/vi/abcDEF_-123/sddefault.jpg"></video><a href="https://www.googleadservices.com/x?adurl=${to}">x</a>`)), { pkgs: ['com.example.sand'], a: { headline: '', description: '', ytId: 'abcDEF_-123', image: '', layout: '', cta: '' } });
  assert.equal(previewOf(file('<a href="https://shop.example/">Shop</a>')), null);
});
test('a preview that is only a still, one that Google cannot show any more, and what is no preview at all', () => {
  assert.deepEqual([previewOf(still('abcDEF_-123')).pkgs, previewOf(still('abcDEF_-123')).a.ytId], [[], 'abcDEF_-123']);
  assert.deepEqual([previewOf(empty).pkgs, previewOf(empty).a.ytId], [[], '']);
  for (const s of ['', 'alert(1)', null, undefined, '<html></html>', "previewservice.insertPreviewHtmlContent('"]) assert.equal(previewOf(s), null);
  assert.deepEqual(kindOf(file('<b>x</b>', [46, 12, 1])).k, '46/12/1 -');
  assert.match(kindOf(file('<b>x</b>')).s, /^previewservice/);
  // only links of Google's form are opened
  assert.ok(isPreview(link('CR1')));
  for (const u of ['http://displayads-formats.googleusercontent.com/ads/preview/content.js?a', 'https://displayads-formats.googleusercontent.com.evil.example/ads/preview/content.js?a', 'https://evil.example/', '', null, 5]) assert.ok(!isPreview(u));
});
test('several previews: six at a time, and an end when this run of the program may ask no more', async () => {
  const real = globalThis.fetch;
  let [now, most, n] = [0, 0, 0];
  globalThis.fetch = async (u) => {
    n++;
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 2));
    now--;
    if (u === 'full') throw new Error('Too many subrequests by single Worker invocation.');
    if (u === 'gone') throw new Error('The operation was aborted due to timeout');
    return new Response(u, { status: u === 'no' ? 404 : 200 });
  };
  try {
    const a = await filesOf(['a', 'no', 'gone', ...Array(20).fill('b')], (s) => s.length);
    assert.deepEqual([a.stop, a.L.slice(0, 4), a.L.length, most], [0, [{ status: 200, x: 1 }, { status: 404, x: null }, { status: 0, x: null }, { status: 200, x: 1 }], 23, 6]);
    n = 0;
    const b = await filesOf(['full', ...Array(50).fill('b')], (s) => s);
    assert.deepEqual([b.stop, b.L[0], b.L.at(-1), n < 20], [1, null, null, true]);
    // (no time left: nothing is asked for)
    assert.deepEqual(await filesOf(['a'], (s) => s, -1), { L: [null], stop: 0 });
  } finally {
    globalThis.fetch = real;
  }
});
