// The room the panel takes on Bunny Storage (scripts/usage.mjs): a stub of Bunny Storage in memory (folder lists as Bunny
// gives them, GET and PUT of a file), no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bunnyStore } from './bunny.mjs';
import { countFiles, dayOf, daysOf, partOf, saveUsage } from './usage.mjs';

const HOST = 'sg.storage.bunnycdn.com';
// files: { 'h/a.json': bytes or text }. fail: addresses (as in the calls) whose request answers HTTP 500, always or so many times.
function bunny(files, { fail = {}, rows = {} } = {}) {
  const store = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'number' ? 'x'.repeat(v) : v]));
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.host, HOST);
    assert.equal(init.redirect, 'error');
    const p = decodeURIComponent(u.pathname).slice('/zone/'.length);
    calls.push(`${init.method} ${p}`);
    if (init.headers.AccessKey !== 'pw') return new Response('', { status: 401 });
    if (fail[p] > 0 && fail[p]--) return new Response('busy', { status: 500 });
    if (init.method === 'PUT') return store.set(p, String(init.body)), new Response('{}', { status: 201 });
    if (p && !p.endsWith('/')) return store.has(p) ? new Response(store.get(p)) : new Response('no', { status: 404 });
    const out = [];
    const dirs = new Set();
    for (const [k, v] of store) {
      if (!k.startsWith(p)) continue;
      const rest = k.slice(p.length);
      if (rest.includes('/')) dirs.add(rest.split('/')[0]);
      else out.push({ ObjectName: rest, IsDirectory: false, Length: v.length });
    }
    for (const d of dirs) out.push({ ObjectName: d, IsDirectory: true, Length: 0 });
    if (!out.length && p) return new Response('no', { status: 404 });
    return new Response(JSON.stringify([...out, ...(rows[p] || [])]));
  };
  return { store, calls, at: (password = 'pw') => bunnyStore({ host: HOST, zone: 'zone', password, fetch, retryMs: 1 }) };
}
const FILES = {
  'index.html': 10, 'app.js': 300, 'status.json': 5, 'topics.json': 20,
  't/gallery.json': 1000, 't/alarm.json': 500, 'h/a.b.json': 7, 'h/c.d.json': 8, 'l/a.b.json': 90, 'icons/a b.webp': 40,
  'm/index.json': 100, 'm/ww-a.json': 200, 'm/c/a-tools.json': 30, 'm/h/00.json': 60, 'm/r/ff.json': 6, 'm/state.json.gz': 5000, 'm/bak/0.json.gz': 4000, 'm/bak/6.json.gz': 4500,
  'other/deep/er/x.bin': 3,
};
const USAGE = { usdPerGbMonth: 0.01, traffic: { from: '2026-12-01', to: '2026-12-23', bytes: 67704075, usd: 0.00164615 } };
const T = Date.parse('2026-12-23T09:00:00Z');

test('usage: every folder is asked once, folders in folders too, and the parts add up to the whole', async () => {
  const B = bunny(FILES);
  const c = await countFiles(B.at());
  assert.deepEqual(c.k, { p: [338, 5], t: [1500, 2], h: [15, 2], l: [90, 1], icons: [40, 1], m: [396, 5], mb: [13500, 3] });
  assert.equal(c.b, Object.values(FILES).reduce((a, b) => a + b));
  assert.equal(c.n, Object.keys(FILES).length);
  assert.deepEqual([c.b, c.n], Object.values(c.k).reduce(([b, n], x) => [b + x[0], n + x[1]], [0, 0]));
  const dirs = ['', 't/', 'h/', 'l/', 'icons/', 'm/', 'm/c/', 'm/h/', 'm/r/', 'm/bak/', 'other/', 'other/deep/', 'other/deep/er/'];
  assert.equal(c.folders, dirs.length);
  assert.deepEqual([...B.calls].sort(), dirs.map((d) => `GET ${d}`).sort());
});

test('usage: which part a file belongs to', () => {
  assert.deepEqual(['app.js', 'u.json', 't/x.json', 'icons/m.webp', 'm/in-a.json', 'm/h/01.json', 'm/bak/3.json.gz', 'm/state.json.gz', 'm/statex.json', 'mm/a', 'constructor/a', 't'].map(partOf), ['p', 'p', 't', 'icons', 'm', 'm', 'mb', 'mb', 'm', 'p', 'p', 'p']);
});

test('usage: u.json holds the sums, a row for the day, the price and the traffic, and is the only file written', async () => {
  const B = bunny(FILES);
  const log = [];
  const u = await saveUsage({ store: B.at(), usage: USAGE, now: T, log: (s) => log.push(s) });
  assert.deepEqual(B.calls.filter((c) => !c.startsWith('GET ')), ['PUT u.json']);
  const saved = JSON.parse(B.store.get('u.json'));
  assert.deepEqual(saved, { at: T, b: 15879, n: 19, k: u.k, d: [['2026-12-23', 15879, 19]], gb: 0.01, tr: { from: '2026-12-01', to: '2026-12-23', b: 67704075, usd: 0.00164615 } });
  // later the same day: the day's row is replaced; the next day (India's): a new one
  B.store.set('t/gallery.json', 'x'.repeat(3000));
  await saveUsage({ store: B.at(), usage: USAGE, now: T + 6 * 36e5, log: (s) => log.push(s) });
  const two = JSON.parse(B.store.get('u.json'));
  const own = B.store.get('u.json').length;
  assert.equal(two.d.length, 1);
  assert.equal(two.d[0][1], two.b);
  assert.ok(two.b > 17879 && two.b < 17879 + own + 200, 'with the old u.json itself');
  await saveUsage({ store: B.at(), usage: null, now: T + 10 * 36e5, log: (s) => log.push(s) });
  const next = JSON.parse(B.store.get('u.json'));
  assert.deepEqual(next.d.map((r) => r[0]), ['2026-12-23', '2026-12-24']);
  assert.deepEqual(next.d[0], two.d[0]);
  assert.ok(!('gb' in next) && !('tr' in next), 'no settings: no price, no traffic');
  assert.deepEqual(log, []);
});

test('usage: the day changes at midnight in India', () => {
  assert.equal(dayOf(Date.parse('2026-12-23T18:29:59Z')), '2026-12-23');
  assert.equal(dayOf(Date.parse('2026-12-23T18:30:00Z')), '2026-12-24');
});

test('usage: 400 days are kept; rows that cannot be right are left out', () => {
  const day = (i) => new Date(Date.parse('2025-01-01') + i * 864e5).toISOString().slice(0, 10);
  const d = Array.from({ length: 500 }, (_, i) => [day(i), i, i]);
  const out = daysOf({ d }, [day(500), 9, 9]);
  assert.equal(out.length, 400);
  assert.deepEqual(out[0], [day(101), 101, 101]);
  assert.deepEqual(out.at(-1), [day(500), 9, 9]);
  const row = ['2026-12-23', 5, 1];
  assert.deepEqual(daysOf({ d: [['2026-12-20', 1, 1, 'more'], ['2026-12-23', 2, 2], ['2026-12-30', 3, 3], ['x', 1, 1], ['2026-12-21', null, 1], ['2026-12-21', 1], null, 7] }, row), [['2026-12-20', 1, 1], row]);
  for (const old of [null, undefined, {}, { d: 'x' }, [], 5]) assert.deepEqual(daysOf(old, row), [row]);
});

test('usage: a list that fails is asked again; when it keeps failing nothing is written and the old file stays', async () => {
  const once = bunny(FILES, { fail: { 'h/': 2 } });
  assert.equal((await countFiles(once.at())).n, 19);
  assert.equal(once.calls.filter((c) => c === 'GET h/').length, 3);
  for (const p of ['', 'm/bak/', 'u.json']) {
    const B = bunny({ ...FILES, 'u.json': '{"b":1,"d":[["2026-12-22",1,1]]}' }, { fail: { [p]: 99 } });
    await assert.rejects(saveUsage({ store: B.at(), usage: USAGE, now: T, log: () => {} }), /HTTP 500/, p);
    assert.equal(B.store.get('u.json'), '{"b":1,"d":[["2026-12-22",1,1]]}');
    assert.ok(!B.calls.some((c) => c.startsWith('PUT')));
  }
});

test('usage: no files at all, a damaged old file, a wrong password, odd names', async () => {
  const none = bunny({});
  await assert.rejects(saveUsage({ store: none.at(), usage: USAGE, now: T }), /no files/);
  assert.equal(none.store.size, 0);
  const log = [];
  const bad = bunny({ ...FILES, 'u.json': '{"d":[["2026-12-2' });
  assert.equal((await saveUsage({ store: bad.at(), usage: USAGE, now: T, log: (s) => log.push(s) })).d.length, 1);
  assert.match(log.join(), /damaged/);
  const locked = bunny(FILES);
  await assert.rejects(countFiles(locked.at('wrong')), /refused the password/);
  assert.equal(locked.calls.length, 1, 'never asked again with a wrong password');
  // a name is never a way to another folder, and never an endless walk
  const odd = bunny(FILES, { rows: { 'h/': [{ ObjectName: '..', IsDirectory: true }, { ObjectName: '.', IsDirectory: true }, { ObjectName: 'a/b', IsDirectory: true }, { ObjectName: '', Length: 5 }, { ObjectName: 7 }, null, { ObjectName: 'n.json', Length: 'x' }] } });
  const c = await countFiles(odd.at());
  assert.deepEqual([c.folders, c.k.h], [13, [15, 3]]);
  const loop = { list: async () => [{ name: 'a', dir: true, bytes: 0 }, { name: 'b', dir: true, bytes: 0 }] };
  await assert.rejects(countFiles(loop), /more than 300 folders/);
});

test('usage: the script itself never fails a run', () => {
  const run = (env) => execFileSync(process.execPath, [fileURLToPath(new URL('usage.mjs', import.meta.url))], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  assert.match(run({}), /not set up yet/);
});
