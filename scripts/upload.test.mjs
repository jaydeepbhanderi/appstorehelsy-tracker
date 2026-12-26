// Upload to Bunny (scripts/upload.mjs): only changed files are sent, status.json last, old history and store listing
// files deleted safely. A stub of Bunny Storage (in memory: PUT, DELETE, folder lists with SHA-256 checksums), no network; for
// redirects a local HTTP server (127.0.0.1 only). Also requests.json (scripts/reqlog.mjs putLog): no redirects.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { putLog } from './reqlog.mjs';
import { sha256, uploadSite } from './upload.mjs';

const DAY = 864e5;
const HOST = 'sg.storage.bunnycdn.com';
const ZONE = 'zone';

// Bunny Storage stub. clock(): the time stored files get (LastChanged). failList: folders whose list answers HTTP 500.
// failPut: files whose upload answers HTTP 500. extraRows: { folder: [list rows] } added to that folder's list (odd
// names).
function bunny({ failList = [], failPut = [], noChecksum = false, latencyMs = 0, extraRows = {} } = {}) {
  const store = new Map(); // "h/x.json" -> { body, at }
  const calls = { put: [], del: [], list: [] };
  let clock = Date.now();
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    assert.equal(u.host, HOST);
    const p = decodeURIComponent(u.pathname).slice(`/${ZONE}/`.length);
    if (init.headers?.AccessKey !== 'pw') return new Response('', { status: 401 });
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    if (init.method === 'PUT') {
      if (failPut.includes(p)) return new Response('busy', { status: 500 });
      store.set(p, { body: Buffer.from(init.body), at: clock });
      calls.put.push(p);
      return new Response('{"HttpCode":201}', { status: 201 });
    }
    if (init.method === 'DELETE') {
      calls.del.push(p);
      return new Response('', { status: store.delete(p) ? 200 : 404 });
    }
    calls.list.push(p);
    if (failList.includes(p)) return new Response('busy', { status: 500 });
    const rows = [];
    const dirs = new Set();
    for (const [k, v] of store) {
      if (!k.startsWith(p)) continue;
      const rest = k.slice(p.length);
      if (rest.includes('/')) dirs.add(rest.split('/')[0]);
      else rows.push({ ObjectName: rest, IsDirectory: false, Length: v.body.length, LastChanged: new Date(v.at).toISOString().slice(0, -1), Checksum: noChecksum ? null : sha256(v.body).toUpperCase() });
    }
    for (const d of dirs) rows.push({ ObjectName: d, IsDirectory: true, Length: 0, Checksum: null });
    rows.push(...(extraRows[p] || []));
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  return { fetch, store, calls, setClock: (t) => (clock = t) };
}

// A built site: index.html, topics.json, data.json, t/<topic>.json, h/<app>.json (n files), l/<app>.json (nl files),
// icons. built(): topics.json as scripts/build.mjs writes it after good history and store listing steps (hFiles, lFiles
// = the files it left in site/h, site/l; lFiles null without site/l, as before the first data/listings.json).
function site(n = 5, nl = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'));
  const S = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(root, 'site', f)), { recursive: true });
    fs.writeFileSync(path.join(root, 'site', f), s);
  };
  S('index.html', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><style>b{}</style></head><body><p>x</p><script>console.log(1)</script></body></html>');
  S('topics.json', '{"gen":1}');
  S('data.json', '{"apps":[]}');
  S('x.json', '{"t":["gallery"],"a":{}}');
  S('t/gallery.json', '{"apps":[1]}');
  S('icons/a.webp', 'RIFF');
  for (let i = 0; i < n; i++) S(`h/app${i}.json`, JSON.stringify({ id: `app${i}`, d0: '2026-12-18', v: [i] }));
  for (let i = 0; i < nl; i++) S(`l/app${i}.json`, JSON.stringify({ id: `app${i}`, d: '2026-12-18', S: [`listing ${i}`] }));
  const count = (dir) => (fs.existsSync(path.join(root, 'site', dir)) ? fs.readdirSync(path.join(root, 'site', dir)).filter((f) => f.endsWith('.json')).length : null);
  const built = () => S('topics.json', JSON.stringify({ gen: 1, hFiles: count('h'), lFiles: count('l') }));
  return { root, S, built, rm: (f) => fs.rmSync(path.join(root, 'site', f)) };
}
const hOn = (B) => [...B.store.keys()].filter((k) => k.startsWith('h/')).sort();
const lOn = (B) => [...B.store.keys()].filter((k) => k.startsWith('l/')).sort();
const opts = (root, B, o = {}) => ({ root, storageHost: HOST, storageZone: ZONE, password: 'pw', fetch: B.fetch, log: () => {}, ...o });

test('upload: the first upload sends everything, status.json last; then only changed files', async () => {
  const { root, S } = site(5);
  try {
    const B = bunny();
    const r1 = await uploadSite(opts(root, B));
    assert.equal(r1.uploaded.h, 5);
    assert.equal(r1.uploaded.icons, 1);
    assert.deepEqual(B.calls.put.slice(-6), ['data.json', 'x.json', 'topics.json', 'app.js', 'index.html', 'status.json']);
    assert.equal(B.calls.list.length, 6); // root, t/, h/, l/, icons/, flags/: one list request each
    // nothing changed: only status.json (the page's version stamp)
    B.calls.put.length = 0;
    const r2 = await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['status.json']);
    assert.equal(r2.skipped, 5 + 6);
    // one history file and the topic list changed
    B.calls.put.length = 0;
    S('h/app3.json', JSON.stringify({ id: 'app3', d0: '2026-12-18', v: [3, 7] }));
    S('topics.json', '{"gen":2}');
    await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['h/app3.json', 'topics.json', 'status.json']);
    assert.equal(B.store.get('h/app3.json').body.toString(), JSON.stringify({ id: 'app3', d0: '2026-12-18', v: [3, 7] }));
    const status = JSON.parse(fs.readFileSync(path.join(root, 'site/status.json'), 'utf8'));
    assert.equal(status.sent, 2);
    assert.equal(typeof status.app, 'string');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("upload: the countries' flags: only the pictures, once; one that fails is only a warning and is sent again next time", async () => {
  const { root, S } = site(1);
  try {
    for (const f of ['in.webp', 'sg.webp', 'us.webp', 'LICENSE']) S(`flags/${f}`, 'RIFF' + f);
    const failPut = ['flags/sg.webp'];
    const B = bunny({ failPut });
    const r = await uploadSite(opts(root, B, { retryMs: 1 }));
    assert.deepEqual([...B.store.keys()].filter((k) => k.startsWith('flags/')).sort(), ['flags/in.webp', 'flags/us.webp']);
    assert.deepEqual([r.failed.icons, B.store.has('status.json')], [1, true]);
    failPut.length = 0;
    B.calls.put.length = 0;
    await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['flags/sg.webp', 'status.json']);
    B.calls.put.length = 0;
    await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['status.json']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: history files of apps no longer shown are deleted only when older than a day, at most deleteMax a run', async () => {
  const { root, rm, built } = site(6);
  try {
    const B = bunny();
    const t0 = Date.now();
    B.setClock(t0);
    built();
    await uploadSite(opts(root, B, { now: t0 }));
    rm('h/app0.json');
    built();
    // the same day: kept (a parallel run may just have uploaded it)
    await uploadSite(opts(root, B, { now: t0 + 3600e3 }));
    assert.deepEqual(B.calls.del, []);
    // two days later: deleted
    await uploadSite(opts(root, B, { now: t0 + 2 * DAY }));
    assert.deepEqual(B.calls.del, ['h/app0.json']);
    assert.ok(!B.store.has('h/app0.json'));
    // a big topic stops (most history files leave site/h, the build vouches for the rest): cleaned up too, deleteMax a run
    for (let i = 1; i < 5; i++) rm(`h/app${i}.json`);
    built();
    B.calls.del.length = 0;
    const r1 = await uploadSite(opts(root, B, { now: t0 + 4 * DAY, deleteMax: 3 }));
    assert.equal(r1.deleted, 3);
    const r2 = await uploadSite(opts(root, B, { now: t0 + 4 * DAY, deleteMax: 3 }));
    assert.equal(r2.deleted, 1);
    assert.deepEqual(B.calls.del.sort(), ['h/app1.json', 'h/app2.json', 'h/app3.json', 'h/app4.json']);
    assert.deepEqual(hOn(B), ['h/app5.json']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'site/status.json'), 'utf8')).del, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: nothing is deleted unless site/topics.json vouches for site/h (hFiles = its file count, above 0)', async () => {
  const { root, S, rm, built } = site(4);
  try {
    const B = bunny();
    const t0 = Date.now();
    B.setClock(t0);
    built();
    await uploadSite(opts(root, B, { now: t0 }));
    rm('h/app0.json');
    rm('h/app1.json');
    // an older build (no hFiles), a failed history step (null), a count that is not site/h's, a damaged topics.json
    for (const ti of ['{"gen":1}', '{"gen":1,"hFiles":null}', '{"gen":1,"hFiles":3}', '{"gen":1,"hFiles":"2"}', '{"gen":1,"hFiles":4}', '{"gen":']) {
      S('topics.json', ti);
      const logs = [];
      const r = await uploadSite(opts(root, B, { now: t0 + 3 * DAY, log: (x) => logs.push(x) }));
      assert.equal(r.deleted, 0, ti);
      assert.match(logs.join('\n'), /2 history files on Bunny are not in site\/h, but site\/topics\.json does not vouch for site\/h.*none deleted/, ti);
    }
    // a build that left site/h empty (hFiles 0) never empties the folder either
    rm('h/app2.json');
    rm('h/app3.json');
    built();
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'site/topics.json'), 'utf8')).hFiles, 0);
    await uploadSite(opts(root, B, { now: t0 + 3 * DAY }));
    assert.deepEqual(B.calls.del, []);
    assert.equal(hOn(B).length, 4);
    // the build vouches for its 2 files: the other 2 go
    S('h/app2.json', JSON.stringify({ id: 'app2', d0: '2026-12-18', v: [2] }));
    S('h/app3.json', JSON.stringify({ id: 'app3', d0: '2026-12-18', v: [3] }));
    built();
    const r = await uploadSite(opts(root, B, { now: t0 + 3 * DAY }));
    assert.equal(r.deleted, 2);
    assert.deepEqual(hOn(B), ['h/app2.json', 'h/app3.json']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("upload: only names of app history files are deleted, and only in h/ (never a path out of it)", async () => {
  const { root, built } = site(2);
  try {
    const old = new Date(Date.now() - 3 * DAY).toISOString().slice(0, -1);
    const row = (ObjectName) => ({ ObjectName, IsDirectory: false, Length: 2, LastChanged: old, Checksum: 'AA' });
    const odd = ['../topics.json', 'x/../../data.json', '..', '.json', 'a b.json', 'x%2F..%2Fdata.json', 'gone.app_2.json'];
    const B = bunny({ extraRows: { 'h/': odd.map(row) } });
    built();
    const r = await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.del, ['h/gone.app_2.json']);
    assert.equal(r.deleted, 1);
    assert.ok(B.store.has('topics.json') && B.store.has('data.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: store listing files (site/l) like the history files: one list request, only changed files, a failed one only a warning', async () => {
  const { root, S } = site(2, 3);
  try {
    const B = bunny();
    const r1 = await uploadSite(opts(root, B));
    assert.equal(r1.uploaded.l, 3);
    assert.deepEqual(lOn(B), ['l/app0.json', 'l/app1.json', 'l/app2.json']);
    // before the topic list that names the apps, status.json still last
    assert.ok(B.calls.put.indexOf('l/app2.json') < B.calls.put.indexOf('topics.json'));
    assert.equal(B.calls.put.at(-1), 'status.json');
    // one listing file changed: only that one
    B.calls.put.length = 0;
    S('l/app1.json', JSON.stringify({ id: 'app1', d: '2026-12-19', S: ['a custom listing in India'] }));
    const r2 = await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['l/app1.json', 'status.json']);
    assert.equal(r2.uploaded.l, 1);
    assert.equal(r2.skipped, 2 + 2 + 6); // history, listing, data and page files
    assert.equal(r2.lFiles, 3);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'site/status.json'), 'utf8')).sent, 1);
    // its upload fails (3 tries): a warning, the rest goes on, and it is sent again next time
    S('l/app2.json', JSON.stringify({ id: 'app2', d: '2026-12-19', S: ['new title'] }));
    S('topics.json', '{"gen":3}');
    const F = bunny({ failPut: ['l/app2.json'] });
    for (const [k, v] of B.store) F.store.set(k, v);
    const logs = [];
    const r3 = await uploadSite(opts(root, F, { retryMs: 1, log: (x) => logs.push(x) }));
    assert.equal(r3.failed.l, 1);
    assert.match(logs.join('\n'), /::warning::Listing file not uploaded: l\/app2\.json: HTTP 500/);
    assert.ok(F.store.has('status.json') && F.store.get('topics.json').body.toString() === '{"gen":3}');
    const r4 = await uploadSite(opts(root, B));
    assert.equal(r4.uploaded.l, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: old store listing files are deleted only when site/topics.json vouches for site/l (lFiles), apart from h/; one deleteMax for both', async () => {
  const { root, S, rm, built } = site(3, 3);
  try {
    const B = bunny();
    const t0 = Date.now();
    B.setClock(t0);
    built();
    await uploadSite(opts(root, B, { now: t0 }));
    rm('l/app0.json');
    // the build vouches for site/h only (its store listing step failed: lFiles null), an older build (no lFiles), counts
    // that are not site/l's (3, and 0 while site/l has 2 files)
    for (const lf of [null, undefined, 3, 0]) {
      S('topics.json', JSON.stringify({ gen: 1, hFiles: 3, lFiles: lf }));
      const logs = [];
      const r = await uploadSite(opts(root, B, { now: t0 + 2 * DAY, log: (x) => logs.push(x) }));
      assert.equal(r.deleted, 0, String(lf));
      assert.match(logs.join('\n'), /1 listing files on Bunny are not in site\/l, but site\/topics\.json does not vouch for site\/l \(lFiles .*, site\/l has 2 files\): none deleted/, String(lf));
    }
    assert.deepEqual(B.calls.del, []);
    // vouched: the old file goes
    built();
    await uploadSite(opts(root, B, { now: t0 + 2 * DAY }));
    assert.deepEqual(B.calls.del, ['l/app0.json']);
    assert.deepEqual(lOn(B), ['l/app1.json', 'l/app2.json']);
    // h/ and l/ share the run's deleteMax (history files first)
    rm('h/app0.json');
    rm('h/app1.json');
    rm('l/app1.json');
    built();
    B.calls.del.length = 0;
    const r1 = await uploadSite(opts(root, B, { now: t0 + 4 * DAY, deleteMax: 2 }));
    assert.equal(r1.deleted, 2);
    assert.deepEqual(B.calls.del.sort(), ['h/app0.json', 'h/app1.json']);
    const r2 = await uploadSite(opts(root, B, { now: t0 + 4 * DAY, deleteMax: 2 }));
    assert.equal(r2.deleted, 1);
    assert.deepEqual(lOn(B), ['l/app2.json']);
    assert.deepEqual(hOn(B), ['h/app2.json']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: no site/l folder at all: old store listing files on Bunny stay (lFiles 0 or null), with a warning', async () => {
  const { root, S, built } = site(2);
  try {
    const B = bunny();
    const t0 = Date.now();
    B.setClock(t0);
    for (const f of ['l/app0.json', 'l/app1.json']) B.store.set(f, { body: Buffer.from('{}'), at: t0 });
    built();
    assert.ok(!fs.existsSync(path.join(root, 'site/l')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'site/topics.json'), 'utf8')).lFiles, null);
    for (const lf of [0, null]) {
      S('topics.json', JSON.stringify({ gen: 1, hFiles: 2, lFiles: lf }));
      const logs = [];
      const r = await uploadSite(opts(root, B, { now: t0 + 3 * DAY, log: (x) => logs.push(x) }));
      assert.equal(r.deleted, 0, String(lf));
      assert.equal(r.lFiles, 0);
      assert.ok(logs.includes(`::warning::2 listing files on Bunny are not in site/l, but site/topics.json does not vouch for site/l (lFiles ${lf}, site/l has 0 files): none deleted.`), logs.join('\n'));
    }
    assert.deepEqual(B.calls.del, []);
    assert.deepEqual(lOn(B), ['l/app0.json', 'l/app1.json']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: only names of app listing files are deleted, and only in l/ (never a path out of it)', async () => {
  const { root, built } = site(1, 1);
  try {
    const old = new Date(Date.now() - 3 * DAY).toISOString().slice(0, -1);
    const row = (ObjectName) => ({ ObjectName, IsDirectory: false, Length: 2, LastChanged: old, Checksum: 'AA' });
    const odd = ['../topics.json', '../h/app0.json', 'x/../../data.json', '..', '.json', 'a b.json', 'x%2F..%2Fdata.json', 'gone.app_2.json'];
    const B = bunny({ extraRows: { 'l/': odd.map(row) } });
    built();
    const r = await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.del, ['l/gone.app_2.json']);
    assert.equal(r.deleted, 1);
    assert.ok(B.store.has('topics.json') && B.store.has('h/app0.json') && B.store.has('l/app0.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: a folder list that fails uploads every file of it and deletes nothing; no checksum = upload', async () => {
  const { root, rm, built } = site(4);
  try {
    const B = bunny();
    await uploadSite(opts(root, B));
    rm('h/app0.json');
    built();
    const F = bunny({ failList: ['h/'] });
    for (const [k, v] of B.store) F.store.set(k, { ...v, at: 0 });
    const r = await uploadSite(opts(root, F, { now: Date.now() + 5 * DAY }));
    assert.equal(r.uploaded.h, 3);
    assert.deepEqual(F.calls.del, []);
    assert.equal(r.lists.h, null);
    // Bunny without checksums in its list: everything is sent again (as before this change), never skipped wrongly
    const N = bunny({ noChecksum: true });
    for (const [k, v] of B.store) N.store.set(k, v);
    const r2 = await uploadSite(opts(root, N));
    assert.equal(r2.uploaded.h, 3);
    assert.equal(r2.skipped, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: a wrong password stops at once', async () => {
  const { root } = site(1);
  try {
    await assert.rejects(uploadSite(opts(root, bunny(), { password: 'nope' })), /401/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: 2,000 history files cost one list request; a pass with 300 changed files sends only those', async () => {
  const { root, S } = site(2000);
  try {
    const B = bunny({ latencyMs: 1 });
    const t0 = Date.now();
    await uploadSite(opts(root, B));
    const first = Date.now() - t0;
    assert.equal(B.calls.put.filter((p) => p.startsWith('h/')).length, 2000);
    for (let i = 0; i < 300; i++) S(`h/app${i * 5}.json`, JSON.stringify({ id: `app${i * 5}`, d0: '2026-12-18', v: [i, 1] }));
    B.calls.put.length = 0;
    B.calls.list.length = 0;
    const t1 = Date.now();
    const r = await uploadSite(opts(root, B));
    assert.equal(r.uploaded.h, 300);
    assert.equal(B.calls.put.length, 301); // + status.json
    assert.equal(B.calls.list.length, 6);
    assert.ok(Date.now() - t1 < first, `${Date.now() - t1} ms vs ${first} ms`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Bunny over real HTTP on 127.0.0.1 that can answer with redirects to another local host (127.0.0.2; where that address
// is missing, 127.0.0.1 on another port). mode: { list, get, put, del } = the redirect status to answer with (0: none),
// or a function of the path. fetch: the real one, with the storage address changed to the local server.
async function redirectingBunny() {
  const listen = (handler, host) =>
    new Promise((ok, no) => {
      const srv = http.createServer(handler);
      srv.once('error', no);
      srv.listen(0, host, () => ok(srv));
    });
  const body = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  };
  const seen = []; // requests that reached the other host
  const onOther = async (req, res) => {
    await body(req);
    seen.push(`${req.method} ${req.url}${req.headers.accesskey ? ' with the password' : ''}`);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('[]');
  };
  let otherHost = '127.0.0.2';
  const other = await listen(onOther, otherHost).catch(() => listen(onOther, (otherHost = '127.0.0.1')));
  const away = `http://${otherHost}:${other.address().port}`;
  const store = new Map();
  const mode = { list: 0, get: 0, put: 0, del: 0 };
  const srv = await listen(async (req, res) => {
    const buf = await body(req);
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(`/${ZONE}/`.length);
    const folder = req.method === 'GET' && (p === '' || p.endsWith('/'));
    const m = { PUT: mode.put, DELETE: mode.del }[req.method] ?? (folder ? mode.list : mode.get);
    const r = typeof m === 'function' ? m(p) : m;
    if (r) return res.writeHead(r, { Location: away + req.url }).end();
    if (req.headers.accesskey !== 'pw') return res.writeHead(401).end();
    if (req.method === 'PUT') {
      store.set(p, { body: buf, at: Date.now() });
      return res.writeHead(201).end('{}');
    }
    if (req.method === 'DELETE') return res.writeHead(store.delete(p) ? 200 : 404).end();
    if (!folder) return store.has(p) ? res.writeHead(200).end(store.get(p).body) : res.writeHead(404).end();
    const rows = [];
    for (const [k, v] of store) if (k.startsWith(p) && !k.slice(p.length).includes('/')) rows.push({ ObjectName: k.slice(p.length), IsDirectory: false, LastChanged: new Date(v.at).toISOString().slice(0, -1), Checksum: sha256(v.body).toUpperCase() });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(rows));
  }, '127.0.0.1');
  const base = `http://127.0.0.1:${srv.address().port}`;
  const close = (s) => new Promise((r) => (s.closeAllConnections?.(), s.close(r)));
  return { store, mode, seen, base, fetch: (url, init) => globalThis.fetch(String(url).replace(`https://${HOST}`, base), init), close: () => Promise.all([close(srv), close(other)]) };
}

test('upload: no request follows a redirect, so the password never goes to another host (requests.json too)', async () => {
  const { root, S, built } = site(3);
  const R = await redirectingBunny();
  try {
    built();
    R.store.set('h/old.app.json', { body: Buffer.from('{}'), at: Date.now() - 3 * DAY });
    // the other host can be reached: a fetch that follows redirects gets there
    R.mode.list = 302;
    await fetch(`${R.base}/${ZONE}/h/`);
    assert.equal(R.seen.length, 1);
    R.seen.length = 0;
    const logs = [];
    const o = opts(root, R, { retryMs: 1, log: (x) => logs.push(x) });
    // every folder list answers 302: each folder is uploaded in full, nothing is deleted
    const r1 = await uploadSite(o);
    assert.deepEqual(r1.lists, { root: null, t: null, h: null, l: null, icons: null, flags: null });
    assert.equal(r1.uploaded.h, 3);
    assert.equal(r1.deleted, 0);
    // DELETE answers 307: nothing deleted (and not counted)
    R.mode.list = 0;
    R.mode.del = 307;
    const r2 = await uploadSite(o);
    assert.equal(r2.skipped, 3 + 6);
    assert.equal(r2.deleted, 0);
    assert.ok(R.store.has('h/old.app.json'));
    // the status.json PUT answers 303 (followed, it would be a GET of the other host): tried again, then the run fails
    R.mode.put = (p) => (p === 'status.json' ? 303 : 0);
    await assert.rejects(uploadSite(o), /status\.json: fetch failed \(unexpected redirect\)/);
    // a history file PUT answers 307: a warning (sent again next time); the rest goes on, the old file is deleted
    R.mode.del = 0;
    R.mode.put = (p) => (p.startsWith('h/') ? 307 : 0);
    S('h/app1.json', JSON.stringify({ id: 'app1', d0: '2026-12-18', v: [1, 2] }));
    logs.length = 0;
    const r4 = await uploadSite(o);
    assert.equal(r4.failed.h, 1);
    assert.match(logs.join('\n'), /History file not uploaded: h\/app1\.json: fetch failed \(unexpected redirect\)/);
    assert.equal(r4.deleted, 1);
    assert.ok(!R.store.has('h/old.app.json') && R.store.has('status.json'));
    // requests.json (scripts/reqlog.mjs): its read answers 302, then its upload 307; without redirects it is saved
    const url = `https://${HOST}/${ZONE}/requests.json`;
    const e = { ref: 'r1', issue: 5, a: 'add', id: 'x', result: 'done', why: '', at: 1 };
    R.mode.put = 0;
    R.mode.get = 302;
    await assert.rejects(putLog(url, 'pw', e, R.fetch), /fetch failed/);
    R.mode.get = 0;
    R.mode.put = 307;
    await assert.rejects(putLog(url, 'pw', e, R.fetch), /fetch failed/);
    assert.ok(!R.store.has('requests.json'));
    R.mode.put = 0;
    assert.deepEqual((await putLog(url, 'pw', e, R.fetch)).list, [e]);
    assert.deepEqual(JSON.parse(R.store.get('requests.json').body).list, [e]);
    assert.deepEqual(R.seen, []);
  } finally {
    await R.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: started through a symlinked folder, the script still runs (here: no password, so it only says so)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-link-'));
  const link = path.join(tmp, 'link');
  try {
    fs.symlinkSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), link, 'dir');
    const env = { ...process.env, BUNNY_STORAGE_PASSWORD: '' };
    for (const flags of [[], ['--preserve-symlinks-main']]) {
      const out = execFileSync(process.execPath, [...flags, path.join(link, 'scripts', 'upload.mjs')], { env, encoding: 'utf8' });
      assert.match(out, /Bunny is not set up yet/, flags.join(' ') || 'plain');
    }
  } finally {
    if (fs.existsSync(link)) fs.unlinkSync(link);
    fs.rmdirSync(tmp);
  }
});

// ---- The three jobs that upload the page (read as text: no YAML library), their upload steps run as GitHub runs them
const FLOWS = Object.fromEntries(['daily', 'topic', 'page'].map((n) => [n, fs.readFileSync(new URL(`../.github/workflows/${n}.yml`, import.meta.url), 'utf8')]));
const uploadStep = (name) => {
  const yml = FLOWS[name];
  const i = yml.indexOf('- name: Upload page to Bunny');
  const end = yml.indexOf('\n      - ', i + 1);
  const s = yml.slice(i, end < 0 ? undefined : end);
  return s.slice(s.indexOf('run: |\n') + 7).replace(/^ {10}/gm, '');
};

test('page.yml: a change of the page has a job of its own: on main, reading rights, not in the line of the data runs', () => {
  const { page, daily } = FLOWS;
  assert.match(page, /branches: \[main\]\n {4}paths:\n {6}- 'site\/index\.html'\n {6}- '\.github\/workflows\/page\.yml'\n/);
  assert.match(page, /permissions:\n {2}contents: read\n/);
  assert.match(page, /if: github\.ref == 'refs\/heads\/main'\n/);
  assert.notEqual(/group: (.+)/.exec(page)[1], /group: (.+)/.exec(daily)[1]);
  assert.ok(!/contents: write|github\.event|inputs\./.test(page));
  // a push of the page, or of a test, starts no data run (it could go on to collect for an hour)
  const paths = [...daily.slice(0, daily.indexOf('\npermissions:')).matchAll(/^ {6}- '([^']+)'$/gm)].map((m) => m[1]);
  assert.deepEqual(paths, ['scripts/**', '!scripts/*.test.mjs', 'topics/**', 'config.json', 'package.json', '.github/workflows/daily.yml']);
});

test('the upload steps: what main has last is uploaded last, and no run puts an older page back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-step-'));
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (cwd, files) => {
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
      fs.writeFileSync(path.join(cwd, f), text);
    }
  };
  try {
    // instead of node: notes each step with the page and the data it finds; during the first upload somebody pushes (next.sh)
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.writeFileSync(
      path.join(dir, 'bin', 'node'),
      '#!/bin/sh\necho "$(basename "$1" .mjs) $(cat site/index.html) $(cat data/x.json) $(cat topics/t.json)" >> "$LOG"\nif [ "$1" = scripts/upload.mjs ] && [ -f "$NEXT" ]; then mv "$NEXT" "$NEXT.done"; sh "$NEXT.done" >/dev/null 2>&1; fi\n',
      { mode: 0o755 },
    );
    let n = 0;
    // before: pushed after this run's checkout; during: pushed while it uploads -> what the step did
    const run = (flow, { before, during } = {}) => {
      const d = path.join(dir, String(n++));
      const [origin, mine, other, log, next] = ['origin.git', 'mine', 'other', 'log', 'next.sh'].map((f) => path.join(d, f));
      fs.mkdirSync(d);
      git(d, 'init', '-q', '--bare', origin);
      git(d, 'clone', '-q', origin, other);
      put(other, { 'site/index.html': 'page1', 'data/x.json': 'data1', 'topics/t.json': 'topic1', 'data/once/a.json': '1', 'site/icons/a.webp': 'a' });
      const push = (files) => {
        put(other, files);
        git(other, 'add', '-A');
        git(other, 'commit', '-q', '-m', 'x');
        git(other, 'push', '-q', 'origin', 'HEAD:main');
      };
      push({});
      git(d, 'clone', '-q', '-b', 'main', origin, mine);
      const rev = git(mine, 'rev-parse', 'HEAD');
      // (the run's own build, not in git)
      put(mine, { 'site/data.json': 'built' });
      if (before) push(before);
      if (during) {
        put(other, during);
        fs.writeFileSync(next, `cd '${other}' && git add -A && git -c user.name=t -c user.email=t@example.com commit -q -m y && git push -q origin HEAD:main\n`);
      }
      fs.writeFileSync(path.join(d, 'step.sh'), uploadStep(flow));
      const env = { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, HOME: d, LOG: log, NEXT: next, BUILT_WITH: rev };
      execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', path.join(d, 'step.sh')], { cwd: mine, env, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.equal(fs.readFileSync(path.join(mine, 'site/data.json'), 'utf8'), 'built');
      return fs.readFileSync(log, 'utf8').trim().split('\n');
    };
    const page = { 'site/index.html': 'page2' };
    for (const flow of ['daily', 'topic', 'page']) {
      assert.deepEqual(run(flow), ['upload page1 data1 topic1'], flow);
      // a page pushed before or during the upload: the last upload has it
      const [a, b] = [run(flow, { before: page }), run(flow, { during: page })];
      assert.deepEqual([a.at(-1), a.filter((l) => l.startsWith('upload')).length], ['upload page2 data1 topic1', 1], flow);
      assert.deepEqual(b.filter((l) => l.startsWith('upload')), ['upload page1 data1 topic1', 'upload page2 data1 topic1'], flow);
      // so has a topic that was requested meanwhile, and both together; the page is built again with it before that
      const c = run(flow, { before: page, during: { 'topics/t.json': 'topic2' } });
      assert.deepEqual(c.slice(-2), ['build page2 data1 topic2', 'upload page2 data1 topic2'], flow);
      // data that another run saved: a data run has its own; the other two build with it
      if (flow !== 'daily') assert.deepEqual(run(flow, { during: { 'data/x.json': 'data2' } }).slice(-2), ['build page1 data2 topic1', 'upload page1 data2 topic1'], flow);
    }
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
