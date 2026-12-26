// The line of companies whose Google ads are read for the owner (read.mjs), and the button "Get its Google ads", on the made-up tool of testing.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleOf } from './ads.mjs';
import { TEMP } from './logins.mjs';
import * as line from './read.mjs';
import { HOUR, ID, MIN, NOW, need, sec, some, world } from './testing.mjs';

const { add, helper, step, timer, view } = line;
// (as the Worker does it: the click, then a step)
const start = async (env, id, now) => { await line.start(env, id, now); return step(env, now); };
const stop = async (env, id, now) => { await line.stop(env, id); return step(env, now); };
const logs = [];
console.error = (...a) => logs.push(a.join(' '));
const ONE = { lib: { 'Example Sand Limited': [['AR0000008', 'Example Sandwich Inc', 'US', 900], ['AR0000009', 'EXAMPLE SAND LTD.', 'HK', 60]] }, ads: { AR0000009: some(60) } };
const code = (p) => p.then(() => 'none thrown', (e) => e.code);
const reads = (w) => Object.fromEntries(w.own.q('SELECT id, st FROM reads ORDER BY at, id').map((x) => [x.id, x.st]));
const on = async (w, m, f) => { for (let i = 0; i < m; i++) { if (await f()) return true; await w.go(1); } return false; };

test("the whole way: the company's ads are read once, and nothing of it stays in the tool", need, async () => {
  for (const own of [1, 0]) {
    const w = world({ ...ONE, own });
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
    assert.deepEqual([y.adv, y.n, y.o], [[{ id: 'AR0000009', n: 'EXAMPLE SAND LTD.', c: 'hk', m: 60 }], 60, 60]);
    assert.deepEqual(w.tool.q('SELECT ar_id AS id FROM advertisers WHERE company_id > 1'), [{ id: 'AR0000009' }]);
    // the first ads of the app show before the others are opened
    if (!own) await w.go(1);
    assert.deepEqual([w.g().part, w.g().in, w.g().n > 0 && w.g().n < 30], [1, 0, true]);
    // all of them, then the countries of its newest ones
    assert.ok(await w.go(3, 'land'));
    assert.deepEqual([w.g().n, w.g().sn, w.g().part, w.g().cw], [30, 60, undefined, 15]);
    assert.ok(await w.go(15, 'tidy'));
    const g = w.g();
    assert.deepEqual([g.n, g.sn, g.su, g.sp, g.in, g.co, g.part, g.cut, g.cw, g.ccn], [30, 60, 0, 0, 0, [], undefined, undefined, undefined, 15]);
    assert.deepEqual(g.adv.map((a) => [a.id, a.n, a.co, a.k]), [['AR0000009', 'EXAMPLE SAND LTD.', undefined, 30]]);
    assert.deepEqual([g.ms.map((m) => m.slice(0, 2)), g.v.length], [[['Pour the sand', 30], ['Win', 30]], own ? 30 : 0]);
    assert.ok(g.once > NOW);
    assert.ok(await w.go(6, 'done'));
    assert.equal((await w.see()).out, 'ok');
    assert.deepEqual(w.all(), before);
    assert.deepEqual(w.g(), g);
    // the company as a whole stays here, for the page "Ads"
    const [co] = w.own.q('SELECT id, v FROM cos').map((c) => ({ id: c.id, ...JSON.parse(c.v) }));
    assert.deepEqual([co.id, co.n, co.c, co.ads, co.r, co.apps, co.top, co.cc, co.ask, co.rd, co.sn, co.cw], ['AR0000009', 'EXAMPLE SAND LTD.', 'hk', 60, 60, 2, [['com.example.other', 30, 30], [ID, 30, 30]], 2, [ID], ID, 60, undefined]);
    assert.deepEqual(w.own.q('SELECT app FROM coads ORDER BY app').map((c) => c.app), ['', 'com.example.other', ID]);
    // over: no step more
    assert.equal(await step(w.env, w.t + HOUR), null);
    // the tool's own next steps for a new company did not run, and it opened only what this program did not
    assert.deepEqual([...new Set(w.did.map((s) => s.split(' ')[0]))], ['discover', 'list', ...(own ? [] : ['orphan']), 'lookup']);
    assert.equal(w.asked.length, own ? 60 : 0);
  }
});

test('a large company: its newest 200 ads come first, then up to 1,000; of several advertisers 100, then 500 of each one, or 1,000 together', need, async () => {
  const lib = { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 3000]] };
  const w = world({ lib, own: 1, ads: { AR0000009: some(3000, (i) => (i % 10 ? 'other' : 'app')) } });
  const before = w.all();
  await start(w.env, ID, w.t);
  w.steps = 20;
  assert.ok(await w.go(9, 'land'));
  assert.deepEqual([w.g().n, w.g().sn, w.g().cut, w.g().part, w.count('list')], [20, 200, 1, undefined, 2]);
  assert.ok(await w.go(90, 'done'));
  const g = w.g();
  assert.deepEqual([g.n, g.sn, g.cut, w.count('list'), w.asked.length], [100, 1000, 1, 10, 1000]);
  assert.deepEqual(w.all(), before);
  const two = world({ lib: { 'Example Sand Limited': [...lib['Example Sand Limited'], ['AR0000010', 'Example Sand Ltd', 'CY', 150]] }, ads: { AR0000009: some(3000), AR0000010: some(150) } });
  await start(two.env, ID, two.t);
  assert.ok(await two.go(9, 'land'));
  assert.deepEqual(two.g().adv.map((a) => [a.id, a.k]), [['AR0000009', 50], ['AR0000010', 50]]);
  assert.ok(await two.go(90, 'done'));
  // (the small one has only 150: the large one gets what it leaves of the 1,000)
  assert.deepEqual([two.g().sn, two.g().adv.map((a) => [a.id, a.k])], [950, [['AR0000009', 400], ['AR0000010', 75]]]);
  const big = world({ lib: { 'Example Sand Limited': [...lib['Example Sand Limited'], ['AR0000010', 'Example Sand Ltd', 'CY', 3000]] }, ads: { AR0000009: some(3000), AR0000010: some(3000) } });
  await start(big.env, ID, big.t);
  assert.ok(await big.go(120, 'done'));
  assert.deepEqual([big.g().sn, big.g().adv.map((a) => [a.id, a.k])], [1000, [['AR0000009', 250], ['AR0000010', 250]]]);
});

test('an app with a few of the many ads of its company: they come with the older ones, and the countries of all of them', need, async () => {
  // (as it was for a real game: none among the newest 105, a few with every 100 more)
  const lib = { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 3000], ['AR0000010', 'Example Sand Ltd', 'HK', 3], ['AR0000011', 'EXAMPLE SAND LTD', 'HK', 2]] };
  const ads = { AR0000009: some(3000, (i) => (i > 99 && i % 50 === 7 ? 'app' : 'other')), AR0000010: some(3, () => 'other'), AR0000011: some(2, () => 'other') };
  for (const own of [1, 0]) {
    const w = world({ lib, ads, own });
    const before = w.all();
    await start(w.env, ID, w.t);
    w.steps = 20;
    assert.ok(await w.go(40, 'land'));
    assert.deepEqual([w.g().n, w.g().sn, w.g().cut, (await w.see()).out], [0, 105, 1, 'zero']);
    assert.ok(await w.go(200, 'done'));
    const g = w.g();
    assert.deepEqual([g.n, g.sn, g.cut, g.ccn, g.cw], [14, 805, 1, 14, undefined]);
    // (no ad twice, and of an app with many ads only 15)
    assert.equal(w.count('lookup'), 14);
    assert.deepEqual(w.all(), before);
  }
  const many = world({ lib, own: 1, ads: { ...ads, AR0000009: some(3000, (i) => (i > 99 && i % 10 === 7 ? 'app' : 'other')) } });
  await start(many.env, ID, many.t);
  assert.ok(await many.go(200, 'done'));
  assert.deepEqual([many.g().n, many.g().ccn, many.count('lookup')], [70, 15, 15]);
});

test("the tool has lists of its own to read: the older ads of a company come before them; when many want theirs, only those of an app that has few ads so far", need, async () => {
  const lib = { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 3000]] };
  const mine = (w) => w.tool.q("SELECT priority AS p FROM jobs WHERE company_id > 1 AND kind = 'list' AND state = 'queued'").map((x) => x.p);
  const left = (w) => w.tool.q("SELECT COUNT(*) AS n FROM jobs WHERE company_id = 1 AND state = 'queued'")[0].n;
  for (const [few, others] of [[1, 0], [0, 0], [1, 3], [0, 3]]) {
    const w = world({ lib, own: 1, ads: { AR0000009: some(3000, (i) => (few ? (i > 199 && i % 10 === 7 ? 'app' : 'other') : i % 2 ? 'other' : 'app')) } });
    for (let i = 0; i < 90; i++) w.tool.run("INSERT INTO jobs VALUES (?, 1, 'list', ?, 2, 'queued', 5, 5, 0)", 100 + i, JSON.stringify({ arId: `AR5${i}` }));
    // (their turn is far away)
    for (let i = 0; i < others; i++) w.own.run("INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, ?, 'land', ?)", `com.later.n${i}`, w.t + 1 + i, w.t + 1e12, JSON.stringify({ q: 1, p: w.t, z: w.t, adv: [], names: ['Later'] }));
    Object.assign(w, { most: 1, steps: 20 });
    await start(w.env, ID, w.t);
    assert.ok(await w.go(20, 'land'));
    assert.deepEqual([(await w.see()).old, (await w.see()).n], [1, 200]);
    await w.go(3);
    if (!few && others) {
      // (they wait for all of the tool's own lists)
      const n = left(w);
      assert.deepEqual([mine(w), w.g().n, w.g().sn], [[3], 100, 200]);
      await w.go(10);
      assert.deepEqual([left(w), w.g().n, w.g().sn], [n - 10, 100, 200]);
    } else {
      await w.go(2);
      // (when many want theirs, 15 for the app are enough: the rest of them comes later)
      if (others) assert.ok(w.g().n >= 15 && w.g().n < 40 && w.g().sn < 600 && left(w) < 90 && mine(w)[0] === 3, JSON.stringify([w.g().n, w.g().sn, left(w), mine(w)]));
      else assert.ok(w.g().sn >= 600 && w.g().sn < 1000 && left(w) === 90 && mine(w)[0] === 1, JSON.stringify([w.g().sn, left(w), mine(w)]));
    }
    assert.ok(await w.go(200, 'done'));
    assert.deepEqual([w.g().n, w.g().sn, w.g().ccn, w.entry(), (await w.see()).old], [few ? 80 : 500, 1000, 15, [], 0]);
  }
});

test('this program ends right after it told the tool that the newest ads are enough: the older ones come all the same', need, async () => {
  const w = world({ own: 1, lib: { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 260]] }, ads: { AR0000009: some(260) } });
  // (what it knew of that is not written down)
  let [told, lost] = [0, 0];
  w.tool.o.fail = (sql) => (told += /^UPDATE advertisers SET baseline_done = 1/.test(sql)) < 0;
  w.own.o.fail = (sql) => told === 1 && !lost && /^UPDATE reads SET st = /.test(sql) && !!++lost;
  await start(w.env, ID, w.t);
  assert.ok(await w.go(30, 'land'));
  assert.deepEqual([told, lost, w.g().n, w.g().sn, w.g().cut], [1, 1, 100, 200, 1]);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.g().n, w.g().sn, w.g().cut, w.entry()], [130, 260, undefined, []]);
});

test('this program ends right after it put the ads of another company away: what came of it is known', need, async () => {
  const w = world({ own: 1, leads: [{ n: 'Small Maker Ltd', by: 'site', at: [] }], lib: { 'Small Maker Ltd': [['AR0000031', 'Small Maker Ltd', 'IN', 30]] }, ads: { AR0000031: some(30, () => 'two') } });
  let [gone, lost] = [0, 0];
  w.tool.o.fail = (sql) => (gone += /^DELETE FROM creatives /.test(sql)) < 0;
  w.own.o.fail = (sql) => w.own.q('SELECT * FROM tried').length === 1 && !lost && /^UPDATE reads SET st = /.test(sql) && !!++lost;
  await start(w.env, ID, w.t);
  assert.ok(await w.go(40, 'done'));
  assert.deepEqual([lost, gone > 0, told(await w.see()), JSON.parse(w.own.q('SELECT v FROM tried')[0].v).apps], [1, true, [['Small Maker Ltd', 'ads', 30]], ['com.example.two']]);
});

test('its ads of an earlier reading stay when the newest ads of its company have none of it', need, async () => {
  const lib = { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 3000]] };
  for (const [last, n, sn] of [[2999, 10, 605], [1500, 10, 605], [900, 0, 900]]) {
    const w = world({ lib, own: 1, ads: { AR0000009: some(last === 900 ? 900 : 3000, () => 'other') } });
    const had = { once: NOW - 24 * HOUR, up: NOW - 24 * HOUR, in: 0, co: [], n: 10, r: 10, sn: 605, su: 0, sp: 0, cut: 1, adv: [{ id: 'AR0000009', n: 'Example Sand Limited', c: 'hk', k: 10 }] };
    w.own.run("UPDATE ads SET v = json_set(v, '$.g', json(?)) WHERE id = ?", JSON.stringify(had), ID);
    await start(w.env, ID, w.t);
    w.steps = 20;
    assert.ok(await w.go(200, 'done'));
    // (all of its ads were read, and none is for the app: that is said)
    assert.deepEqual([w.g().n, w.g().sn, (await w.see()).out], [n, sn, n ? 'ok' : 'zero']);
    if (n) assert.deepEqual(w.g(), had);
  }
});

test('its older ads wait while other companies are in the line', need, async () => {
  const w = world({ own: 1, lib: { 'Example Sand Limited': [['AR0000009', 'Example Sand Limited', 'HK', 700]], 'Second Maker': [['AR0000010', 'Second Maker', 'IN', 20]], 'Third Maker': [['AR0000011', 'Third Maker', 'IN', 20]] }, ads: { AR0000009: some(700), AR0000010: some(20, () => 'two'), AR0000011: some(20, () => 'three') } });
  await start(w.env, ID, w.t);
  await add(w.env, [{ id: 'com.example.two', names: ['Second Maker'] }, { id: '', names: ['Third Maker'] }], w.t + 1);
  w.steps = 20;
  // the next one begins when Google has said all of the one before it
  await w.go(3);
  assert.deepEqual(reads(w), { [ID]: 'land', 'com.example.two': 'find', 'n:third maker': 'wait' });
  await w.go(4);
  assert.deepEqual(w.did.filter((x) => x.startsWith('list')), ['list AR0000009', 'list AR0000009', 'list AR0000010', 'list AR0000011']);
  assert.deepEqual([w.g().n, w.g().cut], [100, 1]);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.g().n, w.g().sn, w.g().cut, w.count('list AR0000009')], [350, 700, undefined, 7]);
  assert.ok(await on(w, 20, () => !w.entry().length));
  // (a typed name brings a company without an app that was asked for)
  assert.deepEqual(w.own.q("SELECT id, json_extract(v, '$.ads') AS n, json_extract(v, '$.ask') AS ask, json_extract(v, '$.rd') AS rd FROM cos ORDER BY id"), [{ id: 'AR0000009', n: 700, ask: `["${ID}"]`, rd: ID }, { id: 'AR0000010', n: 20, ask: '["com.example.two"]', rd: 'com.example.two' }, { id: 'AR0000011', n: 20, ask: '[]', rd: 'n:third maker' }]);
});

test('ads that this program cannot open are left to the tool, and a few files of each kind are kept to learn from', need, async () => {
  const w = world({ lib: ONE.lib, own: 1, ads: { AR0000009: some(60, (i) => ['app', 'other', 'site'][i % 3]) } });
  const before = w.all();
  await start(w.env, ID, w.t);
  w.steps = 20;
  // (some are not there any more, one does not answer the first time)
  const once = new Set();
  w.fails = (cr) => (+cr.slice(-5) < 3 ? 404 : +cr.slice(-5) === 3 && !once.has(cr) && once.add(cr) ? 500 : 0);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.g().n, w.g().sn, w.g().su], [20, 60, 0]);
  assert.deepEqual([w.count('orphan') > 0, w.asked.length], [true, 61]);
  assert.deepEqual(w.own.q('SELECT k, COUNT(*) AS n, MAX(length(v)) < 1000 AS small FROM raws GROUP BY k'), [{ k: '1/2/3 -', n: 3, small: 1 }]);
  assert.deepEqual(w.all(), before);
});

test('Google gives no previews, or this run of the program may ask no more: the tool goes on, and it is tried again later', need, async () => {
  for (const [no, most] of [[429, 80], [503, 80], ['full', 60]]) {
    const w = world({ lib: ONE.lib, own: 1, ads: { AR0000009: some(200) } });
    const before = w.all();
    await start(w.env, ID, w.t);
    w.fails = () => no;
    assert.ok(await w.go(60, 'done'), String(no));
    assert.deepEqual([w.g().n, w.g().sn, w.count('orphan') > 1], [100, 200, true], String(no));
    assert.ok(w.asked.length <= most, `${no}: ${w.asked.length}`);
    assert.deepEqual(w.all(), before);
  }
});

test('the names behind the app one after the other; nobody has them: that is said, and nothing is kept', need, async () => {
  const w = world({ lib: { 'Example Studio': [['AR0000008', 'Exemplary Studios', 'US', 9]] }, ads: { AR0000008: some(9, () => 'other') }, w: { name: 'Example Sand Ltd' } });
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  // (the AdMob account's name is the first one in other words)
  assert.deepEqual(w.did, ['discover Example Sand Limited', 'discover Example Studio']);
  assert.deepEqual([(await w.see()).out, w.g().once, w.own.q('SELECT id FROM cos')], ['none', undefined, []]);
  assert.deepEqual(w.all(), before);
  // an app that nobody opened yet: its developer's page can tell one more name, asked for only then
  const x = world({ lib: { 'Known Elsewhere': [['AR0000009', 'Known Elsewhere', 'HK', 20]] }, ads: { AR0000009: some(20, () => 'new') } });
  await add(x.env, [{ id: 'com.example.new', names: ['Nobody Knows'] }], x.t);
  const asked = [];
  const names = async (id) => (asked.push(id), ['Nobody knows', 'Known Elsewhere']);
  for (let i = 0; i < 30 && x.entry().length + !i; i++) {
    await step(x.env, x.t, { names });
    x.work();
    x.t += MIN;
  }
  assert.deepEqual([asked, x.did.filter((y) => /^disc|^list/.test(y)), (await x.see('com.example.new')).out], [['com.example.new'], ['discover Nobody Knows', 'discover Known Elsewhere', 'list AR0000009'], 'ok']);
});

test('an advertiser with another name: found by its ad for the app', need, async () => {
  const w = world({ lib: { 'Example Studio': [['AR0000007', 'Other Words Trading', 'SG', 40], ['AR0000008', 'Exemplary Studios', 'US', 9]] }, ads: { AR0000007: some(40), AR0000008: some(9, () => 'other') } });
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().adv.map((a) => a.n)], ['ok', 20, ['Other Words Trading']]);
});

test('many advertisers with other names: each one is looked into, however long the helper is closed meanwhile', need, async () => {
  const many = Array.from({ length: 24 }, (_, i) => [`AR00001${String(i).padStart(2, '0')}`, `Other Words ${i + 1}`, 'SG', 40]);
  const lib = { 'Example Studio': many };
  const none = Object.fromEntries(many.map(([id]) => [id, some(9, () => 'other')]));
  for (const [ads, out] of [[{ ...none, AR0000123: some(40) }, 'ok'], [none, 'none']]) {
    const w = world({ lib, ads });
    const before = w.all();
    // one look in three minutes
    const go = async (m, until) => { for (let i = 0; i < m; i++) { w.looks = i % 3 ? 0 : 1; if (await w.go(1, until)) return true; } return false; };
    await start(w.env, ID, w.t);
    assert.equal(await go(20, 'tidy'), false);
    const seen = () => w.tool.q('SELECT COUNT(*) AS n FROM advertisers WHERE company_id > 1 AND probe_at > 0')[0].n;
    const n = seen();
    assert.ok(n > 3 && n < 10, `${n}`);
    // its tab is closed for some hours, then it goes on where it was
    w.awake = false;
    assert.equal(await go(300, 'tidy'), false);
    assert.equal(seen(), n);
    w.awake = true;
    assert.ok(await go(120, 'done'));
    assert.deepEqual([(await w.see()).out, w.g().n], [out, out === 'ok' ? 20 : 0]);
    assert.deepEqual(w.all(), before);
  }
  // the tab stays closed: two days, as with a list. Or it is open, but nothing comes any more: some minutes
  for (const [awake, least, out] of [[false, 47 * 60, 'late'], [true, 16, 'none']]) {
    const w = world({ lib, ads: none });
    w.looks = 1;
    await start(w.env, ID, w.t);
    await w.go(4);
    w.looks = 0;
    w.awake = awake;
    assert.equal(await w.go(least, 'tidy'), false);
    assert.ok(await w.go(100, 'done'));
    assert.equal((await w.see()).out, out);
  }
});

test('none of its ads is for the app, or it has none', need, async () => {
  for (const L of [some(30, () => 'other'), []]) {
    const w = world({ lib: ONE.lib, ads: { AR0000009: L } });
    await start(w.env, ID, w.t);
    assert.ok(await w.go(60, 'done'));
    const g = w.g();
    assert.deepEqual([(await w.see()).out, g.n, g.sn, g.once > 0, g.adv], ['zero', 0, L.length, true, [{ id: 'AR0000009', n: 'EXAMPLE SAND LTD.', c: 'hk', k: 0 }]]);
    // (the ads of its other apps are there all the same)
    assert.equal(w.own.q('SELECT id FROM cos').length, L.length ? 1 : 0);
  }
});

test('pictures that do not tell their app: Google is asked about the newest ones when the app has few ads', need, async () => {
  for (const own of [0, 1]) {
    const w = world({ lib: ONE.lib, own, ads: { AR0000009: some(40, (i) => (i % 2 ? 'picture' : 'picture app')) } });
    await start(w.env, ID, w.t);
    assert.ok(await w.go(60, 'done'));
    const g = w.g();
    assert.deepEqual([g.n, g.sn, g.sp], [8, 8, 32]);
    const many = world({ lib: ONE.lib, own, ads: { AR0000009: some(60, (i) => (i < 20 ? 'picture app' : 'app')) } });
    await start(many.env, ID, many.t);
    assert.ok(await many.go(60, 'done'));
    assert.deepEqual([many.g().n, many.g().sp], [40, 20]);
  }
});

test('the tool has such an advertiser already: nothing is made there, and what it has of the company is copied', need, async () => {
  for (const [legal, ok] of [['ACME WORKS LTD', 1], ['Acme Waits, Inc.', 0], ['Acme Left Out', -1]]) {
    const w = world({ p: { t: 'x', dev: 'Some Dev', legal } });
    const before = w.all();
    await start(w.env, ID, w.t);
    const x = await w.see();
    assert.deepEqual([x.st, x.out, x.co, x.ok, x.adv.length], ['done', 'known', 'Acme', ok, 1]);
    assert.deepEqual(w.all(), before);
    assert.deepEqual(w.own.q("SELECT id, json_extract(v, '$.n') AS n, json_extract(v, '$.k') AS k, json_extract(v, '$.ads') AS ads FROM cos"), ok === 1 ? [{ id: 'k1', n: 'Acme', k: 1, ads: 2 }] : []);
  }
});

const st = async (w, id = ID) => (await w.see(id)).st;

test('the tool has much to do: the ads show as finished, and the countries come in their time', need, async () => {
  const two = 'com.example.two';
  const w = world({ lib: { ...ONE.lib, 'Second Maker Limited': [['AR0000010', 'Second Maker Limited', 'IN', 20]] }, ads: { ...ONE.ads, AR0000010: some(20, (i) => (i % 2 ? 'other' : 'two')) } });
  const before = w.all();
  w.open(two, { p: { t: 'Two', dev: 'Maker of two', legal: 'Second Maker Limited' } });
  w.busy = true;
  await start(w.env, ID, w.t);
  await start(w.env, two, w.t + 1);
  assert.deepEqual([await st(w), await st(w, two), (await w.see(two)).first], ['find', 'wait', 'Example Sand']);
  assert.ok(await w.go(30, 'land'));
  const g = w.g();
  assert.deepEqual([g.n, g.sn, g.part, g.cw, g.iw, g.cc, g.ccn], [30, 60, undefined, 15, undefined, [], 0]);
  const x = await w.see();
  assert.deepEqual([x.out, x.a, x.l, x.w], ['ok', 30, 0, 15]);
  // the next one has its own entry beside it, and comes to the same point
  assert.equal(w.entry().length, 2);
  assert.ok(await w.go(30, 'land', two));
  assert.deepEqual([await st(w), await st(w, two), w.entry().length], ['land', 'land', 2]);
  // nothing else is done for them in the meantime: hours without any work of the tool
  w.did = [];
  await w.go(5 * 60);
  assert.deepEqual([w.did, w.g()], [[], g]);
  assert.deepEqual(w.tool.q('SELECT approved AS ok FROM advertisers WHERE company_id > 1'), [{ ok: -1 }, { ok: -1 }]);
  // a few of them, then all
  w.busy = false;
  await w.go(1);
  w.busy = true;
  await w.go(12);
  assert.deepEqual([w.g().cw, w.g().ccn, w.g().cc.map((c) => c[0]), w.g().once], [7, 8, ['in', 'us'], g.once]);
  assert.ok(w.g().up > g.up);
  w.busy = false;
  assert.ok(await on(w, 60, async () => (await st(w)) === 'done' && (await st(w, two)) === 'done'));
  assert.deepEqual([w.g().n, w.g().cw, w.g().ccn, w.g().once, (await w.see()).out], [30, undefined, 15, g.once, 'ok']);
  const h = w.g(two);
  assert.deepEqual([(await w.see(two)).out, h.adv.map((a) => a.id), h.n, h.sn, h.cw, h.ccn], ['ok', ['AR0000010'], 10, 20, undefined, 10]);
  assert.deepEqual(w.all(), before);
  assert.equal(await step(w.env, w.t + HOUR), null);
});

test('the countries do not come for two days: it ends without them', need, async () => {
  const w = world(ONE);
  const before = w.all();
  w.busy = true;
  await start(w.env, ID, w.t);
  assert.ok(await w.go(30, 'land'));
  await w.go(12);
  // (a step every five minutes at most)
  const { t } = w.own.q('SELECT t FROM reads')[0];
  assert.deepEqual(await step(w.env, t - 1), { files: 0, next: t });
  const x = await step(w.env, t);
  assert.ok(x.files === 0 && x.next >= t + 5 * MIN && x.next < t + 5.1 * MIN);
  assert.equal(await w.go(47 * 60, 'tidy'), false);
  assert.ok(await w.go(90, 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().cw, w.g().ccn], ['ok', 30, undefined, 0]);
  assert.deepEqual(w.all(), before);
});

test('a question that Google does not answer: three times, not for ever', need, async () => {
  const w = world(ONE);
  const before = w.all();
  w.deaf = (cr) => +cr.slice(-2) < 4; // (of these the app's: two)
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([w.g().n, w.g().ccn, w.g().cw], [30, 13, undefined]);
  const n = {};
  for (const x of w.did.filter((x) => x.startsWith('lookup'))) n[x] = (n[x] || 0) + 1;
  assert.deepEqual(Object.values(n).sort(), [...Array(13).fill(1), 3, 3]);
  assert.deepEqual(w.all(), before);
});

// ads of one company for three apps, and some for another one
const TWO = 'com.example.two';
const TRI = 'com.example.three';
const mix = (o = {}) => world({ lib: { ...ONE.lib, 'EXAMPLE SAND LTD': ONE.lib['Example Sand Limited'] }, ads: { AR0000009: some(80, (i) => ['app', 'two', 'three', 'other'][i % 4]) }, ...o });
const SAME = { p: { t: 'Second app', dev: 'Maker of two', legal: 'EXAMPLE SAND LTD' } };
// somebody opens the page of another app (as ads.mjs reads it)
const opens = async (w, id) => w.open(id, { ...SAME, g: await googleOf(w.env, id, w.t) });

test('another app of the same company: it goes on with the ads that are there, and the countries of both come', need, async () => {
  for (const when of ['wait', 'open', 'land', 'hours later', 'the next day']) {
    const w = mix();
    const before = w.all();
    if (when !== 'the next day') w.open(TWO, SAME);
    w.busy = when !== 'the next day';
    await start(w.env, ID, w.t);
    if (when === 'the next day') assert.ok(await w.go(30, 'done'));
    else if (when !== 'wait') assert.ok(await w.go(30, when === 'open' ? 'open' : 'land'), when);
    if (when === 'hours later') await w.go(5 * 60);
    if (when === 'the next day') w.t += 20 * HOUR, w.open(TWO, SAME);
    const lists = w.count('list');
    await start(w.env, TWO, (w.t += MIN));
    if (when === 'the next day') {
      // it was read less than a day ago: its ads are here, and Google is not asked again
      assert.deepEqual([(await w.see(TWO)).st, (await w.see(TWO)).out, w.g(TWO).n, w.g(TWO).once, w.entry()], ['done', 'ok', 20, w.g().once, []]);
      assert.equal(await step(w.env, w.t), null);
      continue;
    }
    // (its list is not read again, and there is one entry)
    assert.deepEqual([w.own.q('SELECT id FROM reads'), await st(w, TWO)], [[{ id: ID }], await st(w)], when);
    assert.ok(await on(w, 40, async () => (await st(w, TWO)) === 'land' && w.g(TWO).cw === 15), when);
    assert.deepEqual([w.count('list') - lists <= +(when === 'wait'), w.entry().length], [true, 1], when);
    const x = await w.see(TWO);
    assert.deepEqual([x.out, x.a, x.w, x.adv.map((q) => q.id)], ['ok', 20, 15, ['AR0000009']], when);
    // (as old as the list is)
    assert.deepEqual([w.g().n, w.g().cw, w.g(TWO).n, w.g(TWO).sn, w.g(TWO).part, w.g(TWO).once], [20, 15, 20, 80, undefined, w.g().once], when);
    w.busy = false;
    assert.ok(await w.go(40, 'done'), when);
    for (const g of [w.g(), w.g(TWO)]) assert.deepEqual([g.n, g.ccn, g.cw], [20, 15, undefined], when);
    assert.deepEqual([w.count('lookup'), w.all()], [30, before], when);
  }
});

test('two apps of a company, however it ends', need, async () => {
  for (const how of ['stopped', 'late', 'another name', 'taken away']) {
    const w = mix();
    const before = w.all();
    w.open(TWO, SAME);
    w.busy = true;
    await start(w.env, ID, w.t);
    assert.ok(await w.go(30, 'land'));
    await start(w.env, TWO, (w.t += MIN));
    assert.ok(await on(w, 40, () => w.g(TWO).n === 20), how);
    // (its ads are here: there is nothing to stop)
    if (how === 'stopped') await stop(w.env, TWO, (w.t += MIN));
    assert.equal(await st(w), 'land');
    if (how === 'another name') w.tool.run("UPDATE companies SET name = 'Sand people' WHERE id > 1");
    if (how === 'taken away') gone(w);
    if (how !== 'late') w.busy = false;
    assert.ok(await w.go(how === 'late' ? 50 * 60 : 60, 'done'), how);
    const name = how === 'another name';
    assert.deepEqual([(await w.see()).out, (await w.see(TWO)).out], name ? ['kept', 'kept'] : ['ok', 'ok'], how);
    for (const g of [w.g(), w.g(TWO)]) assert.deepEqual([g.n, g.cw, g.part, g.in], [20, undefined, undefined, +name], how);
    if (name) assert.deepEqual(w.entry(), ['Sand people']);
    else assert.deepEqual(w.all(), before, how);
  }
});
// (the owner deletes the entry in the tool)
function gone(w) {
  for (const t of ['creative_packages', 'creative_assets', 'creative_regions']) w.tool.run(`DELETE FROM ${t} WHERE cr_id LIKE 'CR0000009%'`);
  for (const t of ['creatives', 'scan_state']) w.tool.run(`DELETE FROM ${t} WHERE ar_id = 'AR0000009'`);
  for (const t of ['advertisers', 'apps', 'legal_names', 'jobs']) w.tool.run(`DELETE FROM ${t} WHERE company_id > 1`);
  w.tool.run('DELETE FROM companies WHERE id > 1');
}

test('steps at the same moment (the timer and the page): one of them works on a company', need, async () => {
  for (let k = 0; k < 30; k++) {
    const w = world({ ...ONE, own: 1 });
    const before = w.all();
    await start(w.env, ID, w.t);
    for (let i = 0; i < 60 && (await st(w)) !== 'done'; i++) {
      w.t += MIN;
      w.work();
      // (the timer's step, and k moments later the page's)
      const one = step(w.env, w.t);
      for (let j = 0; j < k; j++) await null;
      await Promise.all([one, step(w.env, w.t)]);
    }
    assert.deepEqual([await st(w), w.asked.length, w.count('list'), w.g().n, w.g().ccn], ['done', 60, 1, 30, 15], String(k));
    assert.deepEqual(w.all(), before, String(k));
  }
});

test('the other apps of the company that somebody opened, before or while it is read: they get their ads too', need, async () => {
  for (const busy of [true, false])
    for (const m of [-1, 2, 3, 9]) {
      const what = `${busy ? 'much to do' : 'nothing else to do'}, ${m} min`;
      const w = mix({ ads: { AR0000009: some(200, (i) => ['app', 'two', 'three', 'other'][i % 4]) } });
      const before = w.all();
      w.busy = busy;
      if (m < 0) await opens(w, TWO); // (days ago: there was nothing)
      // (of a company of the owner's list, and one that is read there every day: these stay as they are)
      w.open('com.example.other', { p: { t: 'x', dev: 'y', legal: 'Acme Works Limited' }, g: { in: 0, n: 0, co: ['Acme'], by: 'legal' } });
      await start(w.env, ID, w.t);
      if (m > 0) await w.go(m), await opens(w, TWO);
      if (busy) {
        assert.ok(await w.go(30, 'land'), what);
        await opens(w, TRI);
        assert.equal(w.g(TRI).part, 1);
        w.own.run("UPDATE reads SET t = 0, v = json_remove(v, '$.sv')"); // (at the next change)
        await w.go(1);
        assert.deepEqual([await st(w), w.g(TRI).n, w.g(TRI).sn, w.g(TRI).part, w.g(TRI).once], ['land', 50, 200, undefined, w.g().once], what);
        w.busy = false;
      }
      assert.ok(await w.go(60, 'done'), what);
      assert.deepEqual([w.g(TWO).n, w.g(TWO).sn, w.g(TWO).part, w.g(TWO).cw, w.g(TWO).in], [50, 200, undefined, undefined, 0], what);
      assert.deepEqual([w.g().n, w.g().ccn, w.g('com.example.other')], [50, 15, { in: 0, n: 0, co: ['Acme'], by: 'legal' }], what);
      assert.deepEqual(w.all(), before, what);
      // (an app that nobody opened gets nothing)
      if (!busy) assert.deepEqual(w.own.q('SELECT id FROM ads WHERE id = ?', TRI), []);
    }
});

test('pictures: what is behind them comes hours later, with the ads that they are', need, async () => {
  const w = world({ lib: ONE.lib, own: 1, ads: { AR0000009: some(40, (i) => (i % 2 ? 'picture' : 'picture app')) } });
  const before = w.all();
  w.busy = true;
  await start(w.env, ID, w.t);
  assert.ok(await w.go(60, 'land'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().sp, w.g().iw, w.g().cw], ['zero', 0, 40, 15, undefined]);
  await w.go(3 * 60);
  assert.equal(await st(w), 'land');
  w.busy = false;
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().sn, w.g().sp, w.g().ccn, w.g().iw, w.g().part], ['ok', 8, 8, 32, 8, undefined, undefined]);
  assert.deepEqual(w.all(), before);
});

test('the owner takes the entry away in the tool: what was read until then stays', need, async () => {
  for (const [at, out, n] of [['find', 'stop', undefined], ['open', 'ok', 1], ['land', 'ok', 30], ['tidy', 'ok', 30]]) {
    const w = world(ONE);
    const before = w.all();
    w.busy = at !== 'tidy';
    await start(w.env, ID, w.t);
    if (at !== 'find') assert.ok(await w.go(40, at), at);
    if (at === 'open') await w.go(1);
    gone(w);
    const g = w.g();
    assert.ok(await w.go(6, 'done'), at);
    assert.equal((await w.see()).out, out, at);
    assert.deepEqual([w.g().part, w.g().cw], [undefined, undefined], at);
    if (n) assert.ok(w.g().n >= n && w.g().n === g.n, at);
    else assert.equal(w.g().once, undefined);
    assert.deepEqual(w.all(), before, at);
  }
});

test('"Refresh now" while the countries come: an older copy that it writes back does not stay', need, async () => {
  const w = world(ONE);
  w.busy = true;
  await start(w.env, ID, w.t);
  assert.ok(await w.go(30, 'land'));
  w.busy = false;
  assert.ok(await w.go(30, 'tidy'));
  assert.equal(w.g().ccn, 15);
  const old = JSON.parse(w.own.q('SELECT v FROM ads WHERE id = ?', ID)[0].v);
  w.own.run('UPDATE ads SET v = ? WHERE id = ?', JSON.stringify({ ...old, g: { in: 0, co: [], n: 0, adv: [] } }), ID);
  assert.ok(await w.go(9, 'done'));
  assert.deepEqual([w.g().n, w.g().ccn, w.g().cw, w.g().once], [30, 15, undefined, old.g.once]);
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
  const co = () => w.own.q("SELECT json_extract(v, '$.sn') AS sn FROM cos")[0]?.sn;
  assert.deepEqual([(await again(0)).out, w.g().once, co()], ['stop', undefined, undefined]);
  const x = await again(1, 'open');
  const g = w.g();
  assert.deepEqual([x.out, g.n > 0, g.n < 100, g.sn + g.su, co()], ['ok', true, true, 200, g.sn]);
  await start(w.env, ID, (w.t += HOUR));
  assert.ok(await w.go(60, 'done'));
  const whole = w.g();
  assert.deepEqual([whole.n, whole.su, whole.cut, co()], [150, 0, undefined, 300]);
  assert.equal((await again(1, 'open')).out, 'stop');
  assert.deepEqual([w.g(), co()], [whole, 300]);
  await stop(w.env, ID, w.t); // (over: nothing to stop)
  assert.equal(await st(w), 'done');
});

test('at most 50 wait, and 100 a day; an app without a name behind it, or of the list, has no such button', need, async () => {
  const w = world(ONE);
  const app = (i, o = {}) => w.open(`com.example.n${i}`, { p: { t: `App ${i}`, dev: `Maker ${i}` }, ...o });
  await start(w.env, ID, w.t);
  for (let i = 0; i < 51; i++) app(i);
  for (let i = 0; i < 50; i++) await start(w.env, `com.example.n${i}`, w.t + 1 + i);
  const x = await w.see('com.example.n1');
  assert.deepEqual([x.st, x.first, w.entry().length], ['wait', 'Example Sand', 1]);
  assert.equal(await code(start(w.env, 'com.example.n50', w.t)), 'many');
  await stop(w.env, 'com.example.n1', w.t);
  assert.deepEqual([(await w.see('com.example.n1')).out, await st(w, 'com.example.n1'), await st(w, 'com.example.n50')], ['stop', 'done', '']);
  assert.equal(await code(start(w.env, 'com.example.n50', w.t + 99)), 'none thrown');
  w.own.run('DELETE FROM reads');
  w.own.run('DELETE FROM wants');
  for (let i = 0; i < 100; i++) w.own.run("INSERT INTO reads VALUES (?, ?, 0, 'done', '{}')", `com.old.n${i}`, w.t - HOUR);
  assert.equal(await code(start(w.env, 'com.example.n5', w.t)), 'many');
  assert.equal(await code(start(w.env, 'com.example.n5', w.t + 24 * HOUR)), 'none thrown');
  w.open('com.no.name', { p: null });
  w.open('com.of.list', { g: { in: 1, n: 0 } });
  for (const id of ['com.no.name', 'com.of.list', 'com.never.opened']) assert.equal(await code(start(w.env, id, w.t)), 'none', id);
  assert.equal(await code(start({ DB: w.own }, ID, w.t)), 'none');
  assert.deepEqual([await step({ DB: w.own }, w.t), await w.see('com.no.name')], [null, { id: 'com.no.name', st: '' }]);
});

test('rows from before the page "Ads" (without wants, names and place in the line as they were) go on', need, async () => {
  const w = world({ ...ONE, own: 1 });
  const before = w.all();
  w.open(TWO, { p: { t: 'Two', dev: 'Maker of two' } });
  w.own.run("INSERT INTO reads VALUES (?, ?, 0, 'wait', ?), (?, ?, 0, 'wait', ?)", ID, w.t, JSON.stringify({ t: 'Example Sand', names: ['Example Sand Limited', 'Example Studio'], p: w.t }), TWO, w.t + 1, JSON.stringify({ t: 'Two', names: ['Maker of two'], p: w.t }));
  await step(w.env, w.t);
  assert.equal(await st(w), 'find');
  // (one that was searched for already)
  w.own.run('DELETE FROM wants');
  assert.ok(await on(w, 60, async () => (await st(w)) === 'done' && (await st(w, TWO)) === 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().ccn, (await w.see(TWO)).out], ['ok', 30, 15, 'none']);
  assert.deepEqual(w.all(), before);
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
    return h && [h.s, h.t && Math.round((w.t - h.t) / MIN), h.r && Math.round((h.r - w.t) / MIN), h.u];
  };
  const run = JSON.stringify({ at: 1, st: 'run', hv: 9 });
  const rest = (m, more) => JSON.stringify({ all: { until: sec(w.t) + m * 60 }, ...more });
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
  // (the extension opens Google for its older ads, but not for countries alone)
  for (const [hw, s] of [[1, 'hang'], [0, 'ready']]) {
    w.own.run("UPDATE reads SET st = 'land', v = json_set(v, '$.p', ?, '$.hw', ?)", w.t - 7 * MIN, hw);
    assert.equal((await see({ ...quiet, ext_seen_at: at(0) }))[0], s);
  }
  w.own.run("UPDATE reads SET st = 'done'");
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
  for (const at of ['list', 'open', 'land', 'tidy']) {
    const w = world({ lib: ONE.lib, ads: { AR0000009: some(300) } });
    w.busy = at === 'land';
    await start(w.env, ID, w.t);
    assert.ok(await w.go(60, at));
    w.tool.run('UPDATE companies SET name = ? WHERE id > 1', 'Sand people');
    assert.ok(await w.go(60, 'done'));
    const x = await w.see();
    assert.deepEqual([x.out, x.co, w.entry()], ['kept', 'Sand people', ['Sand people']], at);
    assert.deepEqual(w.tool.q('SELECT approved AS ok FROM advertisers WHERE company_id > 1'), [{ ok: 1 }]);
    await w.go(9);
    assert.equal(w.tool.q('SELECT COUNT(*) AS n FROM creatives WHERE ar_id = ?', 'AR0000009')[0].n, 300, at);
    // (its steps do not wait for much later any more)
    assert.deepEqual(w.tool.q("SELECT kind FROM jobs WHERE company_id > 1 AND state = 'queued' AND run_after > ?", sec(w.t)), []);
    assert.deepEqual([w.g().once, w.g().cw], [undefined, undefined]);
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

test('the timer goes on while there is something to do, for less than five minutes; else it does nothing', need, async () => {
  const w = world({ lib: ONE.lib, own: 1, ads: { AR0000009: some(900) } });
  let slept = [];
  let next = w.t + MIN;
  const o = { clock: () => w.t, sleep: async (ms) => { slept.push(ms); for (w.t += ms; w.t >= next; next += MIN) w.work(); } };
  await timer(w.env, o);
  assert.deepEqual(slept, []);
  await start(w.env, ID, w.t);
  // (the page can be closed: the timer alone brings it to its end)
  for (let i = 0; i < 12; i++) {
    slept = [];
    const t = w.t, n = w.asked.length;
    await timer(w.env, o);
    assert.ok(w.t - t < 5 * MIN && slept.every((ms) => ms >= 1000 && ms < MIN), `${w.t - t}`);
    // (this program opens so many in a run; the tool goes on beside it)
    assert.ok(w.asked.length - n <= 640, `${w.asked.length - n}`);
    w.t = t + 5 * MIN;
  }
  assert.deepEqual([(await w.see()).out, w.g().n, w.g().sn, w.entry()], ['ok', 450, 900, []]);
  assert.ok(w.asked.length > 600);
});

test('a run of the timer that may ask no more leaves it at that, and the next one goes on', need, async () => {
  const w = world({ lib: ONE.lib, own: 1, ads: { AR0000009: some(200) } });
  let [next, n, slept] = [w.t + MIN, 0, 0];
  const o = { clock: () => w.t, sleep: async (ms) => { slept++; for (w.t += ms; w.t >= next; next += MIN) w.work(); } };
  await start(w.env, ID, w.t);
  // (50 questions a run; the ones that are asked at the same time come to nothing too)
  w.fails = () => (++n > 50 ? 'full' : 0);
  const did = [];
  for (let i = 0; i < 12 && (await w.see()).st !== 'done'; i++) {
    const t = w.t;
    n = slept = 0;
    await timer(w.env, o);
    did.push([n, slept]);
    w.t = t + 5 * MIN;
  }
  assert.ok(did.every(([x, y]) => x <= 56 && y < 50), JSON.stringify(did));
  assert.deepEqual([w.g().n, w.g().sn, w.entry()], [100, 200, []]);
});

// ---- Nobody has its developer's names: other companies that can be behind the app (state try)
const all = (k) => () => k;
const OTHERS = {
  leads: [
    { n: 'Acme Works Limited', by: 'site', at: ['unity'] }, // (of the owner's list)
    { n: 'First Fun Limited', by: 'file', at: ['google', 'unity'] },
    { n: 'Nobody Knows Investment Inc', by: 'file', at: ['google'] },
    { n: 'Right One Games Ltd', by: 'file', at: ['unity'] },
    { n: 'Never Asked LLC', by: 'word', at: [] },
  ],
  lib: {
    'Example Studio': [['AR0000008', 'Example Studios Unlimited', 'US', 20]],
    'First Fun Limited': [['AR0000012', 'First Fun Media Inc', 'US', 900], ['AR0000013', 'Funny First', 'US', 10], ['AR0000011', 'FIRST FUN LTD', 'VN', 700], ['AR0000014', 'First Fun LLC', 'US', 0]],
    'Right One Games Ltd': [['AR0000022', 'Wrong One', 'US', 5], ['AR0000021', 'RIGHT ONE TECHNOLOGY CO., LTD', 'VN', 250]],
  },
  ads: { AR0000008: some(20, all('two')), AR0000011: some(700, all('other')), AR0000012: some(900, all('two')), AR0000021: some(250, (i) => (i % 5 ? 'two' : 'app')) },
};
const told = (x) => x.T?.map((y) => [y.n, y.r, y.k]);

test("nobody has its developer's names: the other companies that can be behind the app are looked into, and the one with its ads is it", need, async () => {
  for (const own of [1, 0]) {
    const w = world({ ...OTHERS, own });
    const before = w.all();
    w.steps = 20;
    await start(w.env, ID, w.t);
    assert.ok(await w.go(9, 'try'));
    // (their names are asked for once, with those that were searched for)
    assert.ok(await on(w, 5, async () => (await w.see()).T));
    assert.deepEqual(w.lead, [[ID], ['Example Sand Limited', 'Example Studio']]);
    let x = await w.see();
    assert.deepEqual([x.st, x.ti, x.n, x.adv, told(x)[0], x.T[1]], ['try', 1, 0, [], ['Acme Works Limited', 'list', 0], { n: 'First Fun Limited', by: 'file', at: ['google', 'unity'], r: '', k: 0, m: 0 }]);
    // nothing of it belongs to the app until one of them has an ad for it
    assert.ok(await on(w, own ? 9 : 25, async () => (x = await w.see()).ti > 1));
    assert.deepEqual([w.g().n, w.g().once, w.g().adv, w.own.q('SELECT * FROM cos')], [0, undefined, [], []]);
    // (300 ads of the likely one, 100 of its sister company; the one without ads, and the one of another name, not at all)
    assert.deepEqual([w.did.filter((s) => s.startsWith('list')).sort(), told(x)[1], x.T[1].m], [['list AR0000011', 'list AR0000011', 'list AR0000011', 'list AR0000012'], ['First Fun Limited', 'ads', 400], 1600]);
    assert.ok(await w.go(20, 'land'));
    x = await w.see();
    // (one that Google does not have: once more with its own words)
    assert.deepEqual([w.count('discover Nobody Knows Investment Inc'), w.count('discover nobody knows'), told(x)], [1, 1, [['Acme Works Limited', 'list', 0], ['First Fun Limited', 'ads', 400], ['Nobody Knows Investment Inc', 'none', 0], ['Right One Games Ltd', 'hit', 0], ['Never Asked LLC', '', 0]]]);
    assert.deepEqual([x.adv, w.g().n, w.g().sn], [[{ id: 'AR0000021', n: 'RIGHT ONE TECHNOLOGY CO., LTD', c: 'vn', m: 250 }], 40, 200]);
    assert.ok(await w.go(30, 'done'));
    assert.deepEqual([(await w.see()).out, w.g().n, w.g().sn, w.g().cut, w.g().adv.map((a) => [a.id, a.k])], ['ok', 50, 250, undefined, [['AR0000021', 50]]]);
    assert.deepEqual(w.all(), before);
    assert.deepEqual(w.count('discover Never'), 0);
    // the company is known by the developer's names from now on
    const [co] = w.own.q('SELECT id, v FROM cos').map((c) => ({ id: c.id, ...JSON.parse(c.v) }));
    assert.deepEqual([co.id, co.names], ['AR0000021', ['RIGHT ONE TECHNOLOGY CO., LTD', 'Example Sand Limited', 'Example Studio']]);
    // once more: that company at once
    w.did.length = 0;
    await start(w.env, ID, (w.t += 2 * 24 * HOUR));
    assert.deepEqual((await w.see()).names, ['RIGHT ONE TECHNOLOGY CO., LTD', 'Example Sand Limited', 'Example Studio']);
  }
});

test('the other company has several advertisers: when the ads of one lead to the app, the others of that name are read as well', need, async () => {
  const lib = { 'Right One Games Ltd': [['AR0000021', 'RIGHT ONE GAMES LIMITED', 'HK', 250], ['AR0000022', 'Right One Games Ltd', 'VN', 60], ['AR0000023', 'Right One Games Co., Ltd', 'HK', 30], ['AR0000024', 'Somebody Right', 'HK', 80]] };
  const ads = { AR0000021: some(250, (i) => (i % 10 ? 'two' : 'app')), AR0000022: some(60, (i) => (i % 2 ? 'two' : 'app')), AR0000023: some(30, all('two')) };
  for (const most of [1, 6]) {
    const w = Object.assign(world({ leads: [{ n: 'Right One Games Ltd', by: 'file', at: ['unity'] }], lib, ads, own: 1 }), { most, steps: 20 });
    const before = w.all();
    await start(w.env, ID, w.t);
    // (its page: the ads of all of them are there at the first look, or soon after)
    assert.ok(await w.go(60, 'land'));
    assert.ok(w.g().n >= 40, `${w.g().n}`);
    assert.ok(await w.go(200, 'done'));
    assert.deepEqual([(await w.see()).out, told(await w.see()).map((x) => x.slice(0, 2)), w.g().n, w.g().adv.map((a) => [a.id, a.k])], ['ok', [['Right One Games Ltd', 'hit']], 55, [['AR0000022', 30], ['AR0000021', 25]]]);
    assert.deepEqual([JSON.parse(w.own.q("SELECT v FROM cos WHERE id LIKE 'AR%'")[0].v).adv.map((a) => a.id).sort(), w.all()], [['AR0000021', 'AR0000022', 'AR0000023'], before]);
  }
});

test('none of the other companies has an ad for the app: that is said of each one, and nothing is kept', need, async () => {
  const w = world({
    own: 1,
    leads: [{ n: 'Small Maker Ltd', by: 'site', at: ['unity'] }, { n: 'Only Pictures Ltd', by: 'file', at: ['unity'] }, { n: 'Example', by: 'own', at: [] }, { n: 'Stopped Long Ago Ltd', by: 'word', at: [] }, { n: 'Both Kinds Ltd', by: 'word', at: [] }],
    lib: { 'Small Maker Ltd': [['AR0000031', 'Small Maker Ltd', 'IN', 30]], 'Only Pictures Ltd': [['AR0000032', 'Only Pictures Ltd', 'IN', 9]], 'Stopped Long Ago Ltd': [['AR0000033', 'Stopped Long Ago Ltd', 'IN', null]], 'Both Kinds Ltd': [['AR0000034', 'Both Kinds Ltd', 'IN', 3], ['AR0000035', 'BOTH KINDS LIMITED', 'US', 12]] },
    ads: { AR0000031: some(30, all('site')), AR0000032: some(9, all('picture')), AR0000033: [], AR0000034: some(3, all('two')), AR0000035: some(12, (i) => (i % 3 ? 'picture' : 'two')) },
  });
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.ok(await w.go(40, 'done'));
  const x = await w.see();
  assert.deepEqual([x.out, x.adv, x.n, x.a, x.T.map((y) => [y.n, y.r, y.k, y.m])], ['none', [], 0, 0, [['Small Maker Ltd', 'ads', 30, 30], ['Only Pictures Ltd', 'only', 9, 9], ['Example', 'none', 0, 0], ['Stopped Long Ago Ltd', 'ads', 0, 0], ['Both Kinds Ltd', 'ads', 7, 15]]]);
  // (how many are pictures that do not tell for what they are, and the advertisers: for a look at Google with one's own eyes)
  assert.deepEqual(x.T.map((y) => [y.s, y.a?.map((z) => z.join(' '))]), [[undefined, ['AR0000031 Small Maker Ltd']], [undefined, ['AR0000032 Only Pictures Ltd']], [undefined, undefined], [undefined, ['AR0000033 Stopped Long Ago Ltd']], [8, ['AR0000035 BOTH KINDS LIMITED', 'AR0000034 Both Kinds Ltd']]]);
  assert.deepEqual([w.g().n, w.g().once, w.own.q('SELECT * FROM cos'), w.own.q('SELECT * FROM coads')], [0, undefined, [], []]);
  assert.deepEqual(w.all(), before);
  // (no countries of their ads)
  assert.equal(w.count('lookup'), 0);
});

test('the tool knows the company, but the owner did not confirm it there: its ads are not read, and that is said', need, async () => {
  const leads = ['Acme Left Out Ltd', 'Acme Waits', 'Acme Works Limited'].map((n) => ({ n, by: 'twin', at: [] }));
  const w = world({ own: 1, leads });
  const before = w.all();
  await start(w.env, ID, w.t);
  assert.ok(await w.go(20, 'done'));
  const x = await w.see();
  assert.deepEqual([x.out, x.T.map((y) => [y.n, y.r, y.co, y.a])], ['none', [['Acme Left Out Ltd', 'left', 'Acme', [['AR0000003', 'Acme Left Out GmbH']]], ['Acme Waits', 'left', 'Acme', [['AR0000002', 'Acme Waits Inc']]], ['Acme Works Limited', 'list', undefined, undefined]]]);
  assert.deepEqual([w.count('discover Acme'), w.all(), w.own.q('SELECT * FROM tried')], [0, before, []]);
});

test('while other companies are looked into for an app: the next company of the line comes first, and none is asked for at the same time', need, async () => {
  const TWO = 'com.example.two';
  const w = world({ ...OTHERS, own: 1, lib: { ...OTHERS.lib, 'First Fun Media Inc': [['AR0000012', 'First Fun Media Inc', 'US', 900]] } });
  w.open(TWO, { p: { t: 'Two', dev: 'First Fun Media', legal: 'First Fun Media Inc' } });
  w.steps = 10;
  await start(w.env, ID, w.t);
  assert.ok(await on(w, 15, async () => w.count('list AR0000012')));
  // its company is the one that is looked into just now, for the other app: it waits until that is over, and has all of it then
  await start(w.env, TWO, w.t);
  assert.deepEqual(reads(w), { [ID]: 'try', [TWO]: 'wait' });
  assert.deepEqual([(await w.see(TWO)).first, (await w.see()).first], ['Example Sand', '']);
  assert.ok(await w.go(9, 'open', TWO));
  let x = await w.see();
  assert.deepEqual([x.st, x.ti, told(x)[1]], ['try', 2, ['First Fun Limited', 'ads', 400]]);
  assert.equal(w.count('discover Nobody'), 0);
  // (it only waits: that is no sign of a helper that is closed)
  w.t += 5 * MIN;
  x = await w.see();
  assert.deepEqual([x.first, x.quiet], ['', 0]);
  assert.ok(await w.go(30, 'land', TWO));
  assert.deepEqual([w.g(TWO).n > 100, w.g(TWO).adv[0].id], [true, 'AR0000012']);
  assert.ok(await w.go(60, 'done'));
  assert.deepEqual([(await w.see()).out, w.g().n], ['ok', 50]);
});

test('the company was read these days, for another app, or it is read just now: it is not asked for again', need, async () => {
  const TWO = 'com.example.two';
  const w = world({ ...OTHERS, own: 1, lib: { ...OTHERS.lib, 'First Fun Limited': [['AR0000011', 'FIRST FUN LTD', 'VN', 90]] }, ads: { ...OTHERS.ads, AR0000011: some(90, all('two')) } });
  w.open(TWO, { p: { t: 'Two', dev: 'First', legal: 'First Fun Limited' } });
  await start(w.env, TWO, w.t);
  assert.ok(await w.go(9, 'land', TWO));
  await start(w.env, ID, w.t);
  assert.ok(await on(w, 20, async () => (await w.see()).ti > 1));
  assert.deepEqual([told(await w.see())[1], w.count('discover First Fun Limited')], [['First Fun Limited', 'here', 90], 1]);
});

test('its ads came meanwhile, with those of another company: no other one is looked into any more', need, async () => {
  const w = world({ ...OTHERS, own: 1 });
  const before = w.all();
  w.steps = 20;
  await start(w.env, ID, w.t);
  assert.ok(await on(w, 9, async () => (await w.see()).ti === 1));
  w.own.run("INSERT INTO cos (id, at, v) VALUES ('AR0000077', 1, '{}')");
  w.own.run("INSERT INTO coads (co, app, at, v) VALUES ('AR0000077', ?, 1, '{\"n\":3}')", ID);
  assert.ok(await w.go(15, 'done'));
  assert.deepEqual([w.count('discover Nobody'), w.own.q("SELECT json_extract(v, '$.out') AS o FROM reads")], [0, [{ o: 'ok' }]]);
  assert.deepEqual(w.all(), before);
});

test('what came of a company when Google did not give all of it', need, async () => {
  const see = async (kinds, r, k) => {
    const w = world({ own: 1, leads: [{ n: 'Both Of Them Ltd', by: 'site', at: [] }], lib: { 'Both Of Them Ltd': [['AR0000051', 'Both Of Them Ltd', 'IN', 9], ['AR0000052', 'Both Of Them Inc', 'US', 5]] }, ads: { AR0000051: kinds, AR0000052: some(5) } });
    const { work } = w;
    w.work = () => {
      w.tool.run("UPDATE jobs SET state = 'failed' WHERE kind = 'list' AND payload LIKE '%AR0000052%'");
      work();
    };
    await start(w.env, ID, w.t);
    assert.ok(await w.go(30, 'done'));
    assert.deepEqual(told(await w.see()), [['Both Of Them Ltd', r, k]]);
  };
  await see(some(9, all('two')), 'ads', 9);
  await see(some(9, all('picture')), 'only', 9);
  await see([], 'fail', 0);
});

test('the names of other companies: only the timer has the time for them; when Google Play does not answer they come later', need, async () => {
  const w = world({ ...OTHERS, own: 1 });
  const { hooks } = w;
  w.hooks = {};
  await start(w.env, ID, w.t);
  assert.ok(await w.go(9, 'try'));
  await w.go(5);
  assert.deepEqual([(await w.see()).st, (await w.see()).T], ['try', undefined]);
  // (it is not in the way of the others)
  w.hooks = { leads: async () => { throw new Error('busy'); } };
  await w.go(5);
  assert.deepEqual([(await w.see()).T, (await w.see()).er, w.entry().length], [undefined, 1, 1]);
  w.hooks = hooks;
  assert.ok(await on(w, 5, async () => (await w.see()).T?.length === 5));
  assert.equal((await w.see()).er, 0);
  // never: those that can be found without it, or none
  for (const some of [[{ n: 'Nobody Knows Investment Inc', by: 'file', at: ['google'] }], null]) {
    const u = world({ own: 1 });
    u.hooks = { leads: async (ids, names, now, last) => { if (last && some) return some; throw new Error('busy'); } };
    await start(u.env, ID, u.t);
    assert.ok(await u.go(40, 'done'));
    assert.deepEqual([(await u.see()).out, told(await u.see())], ['none', some ? [['Nobody Knows Investment Inc', 'none', 0]] : []]);
  }
  // the program is ended each time while it gathers them (nothing comes back, nothing is thrown): it goes on without them after three times
  const z = world({ own: 1 });
  const lt = () => z.own.q("SELECT json_extract(v, '$.lt') AS n FROM reads")[0].n;
  await start(z.env, ID, z.t);
  z.hooks = {};
  assert.ok(await z.go(9, 'try'));
  for (const n of [1, 2, 3]) {
    let noted = 0;
    await new Promise((r) => {
      step(z.env, (z.t += MIN), { leads: () => new Promise(() => r((noted = lt()))) });
    });
    assert.deepEqual([noted, (await z.see()).T], [n, undefined]);
  }
  z.hooks = { leads: async () => assert.fail('three times are enough') };
  assert.ok(await z.go(9, 'done'));
  assert.deepEqual([(await z.see()).out, (await z.see()).T], ['none', []]);
});

test('stopped, or the helper is closed for two days, while other companies are looked into: nothing of these is kept', need, async () => {
  for (const how of ['stop', 'late']) {
    const w = world({ ...OTHERS, own: 1 });
    const before = w.all();
    await start(w.env, ID, w.t);
    assert.ok(await on(w, 20, async () => (await w.see()).n > 0));
    assert.ok(w.tool.q('SELECT COUNT(*) AS n FROM creatives WHERE ar_id > ?', 'AR0000009')[0].n > 0);
    if (how === 'stop') await stop(w.env, ID, w.t);
    else {
      w.awake = false;
      w.tool.run("INSERT INTO jobs (company_id, kind, payload, priority, state, created_at, updated_at, run_after) SELECT id, 'list', '{\"arId\":\"AR0000011\"}', 1, 'queued', 5, 5, 0 FROM companies WHERE id > 1");
      for (let i = 0; i < 60 && (await w.see()).st === 'try'; i++) await w.go(1, null, (w.t += HOUR));
    }
    assert.ok(await w.go(10, 'done'));
    assert.deepEqual([(await w.see()).out, (await w.see()).n, w.g().n, w.g().once, w.own.q('SELECT * FROM cos')], [how, 0, 0, undefined, []]);
    assert.deepEqual(w.all(), before);
  }
});

test('apps that ended without an advertiser before: the timer looks into other companies for them, one after the other, and only while nothing waits', need, async () => {
  const w = world({ ...OTHERS, own: 1 });
  let next = w.t + MIN;
  const run = () => timer(w.env, { ...w.hooks, clock: () => w.t, sleep: async (ms) => { for (w.t += ms; w.t >= next; next += MIN) w.work(); } });
  const old = (id, v, at = w.t - 24 * HOUR, st = 'done') => w.own.run('INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, 0, ?, ?)', id, at, st, JSON.stringify({ t: 'Old', names: ['Example Sand Limited', 'Example Studio'], out: 'none', p: at, ch: [], ...v }));
  old(ID, {});
  old('com.example.hidden', { hid: 1 });
  old('com.example.tried', { T: [], rv: 3 });
  old('com.example.ok', { out: 'ok' });
  old('com.example.long', {}, w.t - 31 * 24 * HOUR);
  old('n:a name', { names: ['A Name'] });
  const next2 = 'com.example.later';
  w.open(next2);
  old(next2, { names: ['Later Limited'] }, w.t - 26 * HOUR);
  // (a program without other companies to look into leaves them)
  await timer(w.env, { clock: () => w.t, sleep: async () => {} });
  assert.equal((await w.see()).st, 'done');
  await run();
  assert.deepEqual([(await w.see()).st !== 'done', (await w.see(next2)).st], [true, 'done']);
  for (let i = 0; i < 40 && (await w.see()).st !== 'land'; i++) await run();
  assert.deepEqual([w.g().n > 0, w.g().adv.map((a) => a.n)], [true, ['RIGHT ONE TECHNOLOGY CO., LTD']]);
  // (its countries come beside the next one)
  for (let i = 0; i < 40 && (await w.see(next2)).T?.length !== 5; i++) await run();
  assert.equal((await w.see(next2)).T.length, 5);
  for (let i = 0; i < 60; i++) await run();
  assert.deepEqual(reads(w), { 'com.example.long': 'done', 'com.example.hidden': 'done', 'com.example.tried': 'done', 'com.example.ok': 'done', 'n:a name': 'done', [ID]: 'done', [next2]: 'done' });
  assert.deepEqual(w.entry(), []);
});

test('the names are found in a better way than when an app ended: it gets another try by itself, and Google is asked for the new ones only', need, async () => {
  const L = [
    { n: 'Small Maker Ltd', by: 'word', at: [] },
    { n: 'Nobody Knows Investment Inc', by: 'file', at: ['google'] },
    { n: 'Did Not Answer Ltd', by: 'file', at: ['google'] },
    { n: 'First Fun Limited', by: 'site', at: ['unity'] },
    { n: 'Acme Works Limited', by: 'word', at: [] },
    { n: 'Right One Games Ltd', by: 'twin', at: [] },
  ];
  const a = [['AR0000099', 'Small Maker Ltd']];
  const did = [{ ...L[0], r: 'ads', k: 100, m: 900, a }, { ...L[1], r: 'none' }, { ...L[2], r: 'fail' }, { ...L[3], by: 'word', r: 'ads', k: 100, m: 700, a }, { ...L[4], r: 'here', k: 5 }];
  for (const [e, asked] of [[1, ['Did Not Answer Ltd', 'First Fun Limited', 'Right One Games Ltd']], [8, ['Small Maker Ltd', 'Nobody Knows Investment Inc', 'Did Not Answer Ltd', 'First Fun Limited', 'Right One Games Ltd']]]) {
    const w = world({ ...OTHERS, leads: L, own: 1 });
    w.own.run("INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, 0, 'done', ?)", ID, w.t - e * 24 * HOUR, JSON.stringify({ t: 'Old', names: ['Example Sand Limited', 'Example Studio'], out: 'none', T: did }));
    let next = w.t + MIN;
    const run = () => timer(w.env, { ...w.hooks, clock: () => w.t, sleep: async (ms) => { for (w.t += ms; w.t >= next; next += MIN) w.work(); } });
    for (let i = 0; i < 40 && (await w.see()).out !== 'ok'; i++) await run();
    // (those with an answer keep it; one that did not answer, or is surer now, is asked for again)
    assert.deepEqual([L.map((x) => x.n).filter((n) => w.count(`discover ${n}`)), w.g().adv.map((a) => a.n)], [asked, ['RIGHT ONE TECHNOLOGY CO., LTD']], `${e} days`);
    const T = told(await w.see());
    assert.deepEqual([T[1], T[4], T[5]], [['Nobody Knows Investment Inc', 'none', 0], ['Acme Works Limited', 'list', 0], ['Right One Games Ltd', 'hit', 0]]);
    if (e < 7) assert.deepEqual([T[0], (await w.see()).T[0].a], [['Small Maker Ltd', 'ads', 100], a]);
    assert.equal(w.own.q("SELECT json_type(v, '$.T0') AS T0 FROM reads")[0].T0, null);
  }
  // (kept from before this program knew where its ads are at Google: once more, so that the owner can look at them)
  const w = world({ ...OTHERS, leads: L.slice(0, 1), own: 1 });
  w.own.run("INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, 0, 'done', ?)", ID, w.t - HOUR, JSON.stringify({ t: 'Old', names: ['Example Sand Limited'], out: 'none', rv: 2, T: [{ ...did[0], a: undefined }] }));
  let next = w.t + MIN;
  for (let i = 0; i < 40 && !(i > 2 && reads(w)[ID] === 'done'); i++) await timer(w.env, { ...w.hooks, clock: () => w.t, sleep: async (ms) => { for (w.t += ms; w.t >= next; next += MIN) w.work(); } });
  assert.deepEqual([told(await w.see()), w.count('discover Small Maker Ltd')], [[['Small Maker Ltd', 'none', 0]], 1]);
});

test('what came of another company is known for the next apps: it is not asked for again for a week, and an app that its ads lead to gets it by itself', need, async () => {
  const [THREE, FIVE, SIX, SEVEN] = ['three', 'five', 'six', 'seven'].map((x) => `com.example.${x}`);
  const maker = { n: 'Small Maker Ltd', by: 'word', at: [] };
  const nobody = { n: 'Nobody Knows Investment Inc', by: 'file', at: ['google'] };
  const w = world({ own: 1, lib: { 'Small Maker Ltd': [['AR0000031', 'Small Maker Ltd', 'IN', 250]] }, ads: { AR0000031: some(250, (i) => (i % 5 ? 'two' : 'three')) } });
  const L = { [ID]: [maker, nobody], [FIVE]: [nobody, maker], [SIX]: [{ ...maker, by: 'site' }], [SEVEN]: [maker], [THREE]: [{ ...maker, by: 'seen' }] };
  w.hooks = { leads: async (ids) => L[ids[0]] };
  const app = (id) => w.open(id, { p: { t: id, dev: `The ${id.split('.')[2]} maker`, legal: '' } });
  const tried = () => w.own.q('SELECT k, at, v FROM tried ORDER BY k').map((x) => [x.k, x.at, JSON.parse(x.v)]);
  // an app that ended with none of them, the day before
  app(THREE);
  w.own.run("INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, 0, 'done', ?)", THREE, w.t - 24 * HOUR, JSON.stringify({ t: 'Three', names: ['The three maker'], out: 'none', T: [{ ...nobody, r: 'none' }], e: w.t - 23 * HOUR }));
  await start(w.env, ID, w.t);
  assert.ok(await w.go(30, 'done'));
  assert.deepEqual([(await w.see()).out, told(await w.see())], ['none', [['Small Maker Ltd', 'ads', 100], ['Nobody Knows Investment Inc', 'none', 0]]]);
  assert.deepEqual(tried().map(([k, at, v]) => [k, at <= w.t && at > w.t - 30 * MIN, { ...v, apps: v.apps.sort() }]), [
    ['nobodyknowsinvestment', true, { n: 'Nobody Knows Investment Inc', r: 'none', k: 0, m: 0, d: 0, apps: [] }],
    ['smallmaker', true, { n: 'Small Maker Ltd', r: 'ads', k: 100, m: 250, a: [['AR0000031', 'Small Maker Ltd']], d: 0, apps: [THREE, 'com.example.two'] }],
  ]);
  // the next app: both are known, nobody is asked
  const asked = () => [w.count('discover Small'), w.count('discover Nobody'), w.count('list')];
  const was = asked();
  app(FIVE);
  await start(w.env, FIVE, w.t);
  assert.ok(await w.go(30, 'done', FIVE));
  assert.deepEqual([(await w.see(FIVE)).out, told(await w.see(FIVE)), asked()], ['none', [['Nobody Knows Investment Inc', 'none', 0], ['Small Maker Ltd', 'ads', 100]], was]);
  // one that it is surely behind: more of its ads are read than before
  app(SIX);
  await start(w.env, SIX, w.t);
  assert.ok(await w.go(30, 'done', SIX));
  assert.deepEqual([told(await w.see(SIX)), asked()], [[['Small Maker Ltd', 'ads', 250]], [was[0] + 1, was[1], was[2] + 3]]);
  assert.deepEqual([tried().length, tried()[1][2].d, tried()[1][2].k], [2, 1, 250]);
  // the app of the day before: the timer takes it up by itself, and it gets the ads
  let next = w.t + MIN;
  const run = () => timer(w.env, { ...w.hooks, clock: () => w.t, sleep: async (ms) => { for (w.t += ms; w.t >= next; next += MIN) w.work(); } });
  for (let i = 0; i < 40 && ((await w.see(THREE)).out !== 'ok' || reads(w)[THREE] !== 'done'); i++) await run();
  assert.deepEqual([(await w.see(THREE)).out, told(await w.see(THREE)), w.g(THREE).n, w.g(THREE).adv.map((a) => a.n)], ['ok', [['Small Maker Ltd', 'hit', 0]], 50, ['Small Maker Ltd']]);
  // (its ads are read now: they are here for all others; the ones that ended with none stay as they are)
  for (let i = 0; i < 10; i++) await run();
  assert.deepEqual([reads(w), w.entry()], [{ [THREE]: 'done', [ID]: 'done', [FIVE]: 'done', [SIX]: 'done' }, []]);
  // a week later it is asked for again
  w.own.run('DELETE FROM cos');
  w.t += 7 * 24 * HOUR;
  app(SEVEN);
  const then = asked();
  await start(w.env, SEVEN, w.t);
  assert.ok(await w.go(30, 'done', SEVEN));
  assert.deepEqual([told(await w.see(SEVEN)), asked()[0]], [[['Small Maker Ltd', 'ads', 100]], then[0] + 1]);
});

test('other companies are looked into for 30 apps a day at most; the first ones come before the lists of the tool itself', need, async () => {
  for (const [n, out] of [[9, 1], [10, 3], [30, null]]) {
    const w = world({ ...OTHERS, own: 1 });
    for (let i = 0; i < n; i++) w.own.run("INSERT INTO reads (id, at, t, st, v) VALUES (?, ?, 0, 'done', '{\"T\":[],\"out\":\"none\"}')", `com.example.x${i}`, w.t - HOUR);
    await start(w.env, ID, w.t);
    if (out) {
      const first = () => w.tool.q("SELECT DISTINCT priority AS p FROM jobs WHERE kind = 'list' AND company_id > 1").map((x) => x.p);
      assert.ok(await on(w, 20, () => first().length));
      assert.deepEqual(first(), [out]);
    } else {
      assert.ok(await w.go(20, 'done'));
      assert.deepEqual([(await w.see()).out, (await w.see()).T], ['none', undefined]);
      // (the timer does not begin it anew before there is room)
      await timer(w.env, { ...w.hooks, clock: () => w.t, sleep: async () => {} });
      assert.equal((await w.see()).st, 'done');
    }
  }
});
