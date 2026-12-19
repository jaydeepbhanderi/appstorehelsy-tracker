// Upload to Bunny (scripts/upload.mjs): only changed files are sent, status.json last, old history files deleted
// safely. A stub of Bunny Storage (in memory: PUT, DELETE, folder lists with SHA-256 checksums), no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { sha256, uploadSite } from './upload.mjs';

const DAY = 864e5;
const HOST = 'sg.storage.bunnycdn.com';
const ZONE = 'zone';

// Bunny Storage stub. clock(): the time stored files get (LastChanged). failList: folders whose list answers HTTP 500.
function bunny({ failList = [], noChecksum = false, latencyMs = 0 } = {}) {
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
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  return { fetch, store, calls, setClock: (t) => (clock = t) };
}

// A built site: index.html, topics.json, data.json, t/<topic>.json, h/<app>.json (n files), icons
function site(n = 5) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'));
  const S = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(root, 'site', f)), { recursive: true });
    fs.writeFileSync(path.join(root, 'site', f), s);
  };
  S('index.html', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><style>b{}</style></head><body><p>x</p><script>console.log(1)</script></body></html>');
  S('topics.json', '{"gen":1}');
  S('data.json', '{"apps":[]}');
  S('t/gallery.json', '{"apps":[1]}');
  S('icons/a.webp', 'RIFF');
  for (let i = 0; i < n; i++) S(`h/app${i}.json`, JSON.stringify({ id: `app${i}`, d0: '2026-12-18', v: [i] }));
  return { root, S, rm: (f) => fs.rmSync(path.join(root, 'site', f)) };
}
const opts = (root, B, o = {}) => ({ root, storageHost: HOST, storageZone: ZONE, password: 'pw', fetch: B.fetch, log: () => {}, ...o });

test('upload: the first upload sends everything, status.json last; then only changed files', async () => {
  const { root, S } = site(5);
  try {
    const B = bunny();
    const r1 = await uploadSite(opts(root, B));
    assert.equal(r1.uploaded.h, 5);
    assert.equal(r1.uploaded.icons, 1);
    assert.deepEqual(B.calls.put.slice(-6), ['t/gallery.json', 'data.json', 'topics.json', 'app.js', 'index.html', 'status.json']);
    assert.equal(B.calls.list.length, 4); // root, t/, h/, icons/: one list request each
    // nothing changed: only status.json (the page's version stamp)
    B.calls.put.length = 0;
    const r2 = await uploadSite(opts(root, B));
    assert.deepEqual(B.calls.put, ['status.json']);
    assert.equal(r2.skipped, 5 + 5);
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

test('upload: history files of apps no longer shown are deleted only when older than a day, and never all at once', async () => {
  const { root, rm } = site(6);
  try {
    const B = bunny();
    const t0 = Date.now();
    B.setClock(t0);
    await uploadSite(opts(root, B, { now: t0 }));
    rm('h/app0.json');
    // the same day: kept (a parallel run may just have uploaded it)
    await uploadSite(opts(root, B, { now: t0 + 3600e3 }));
    assert.deepEqual(B.calls.del, []);
    // two days later: deleted
    await uploadSite(opts(root, B, { now: t0 + 2 * DAY }));
    assert.deepEqual(B.calls.del, ['h/app0.json']);
    assert.ok(!B.store.has('h/app0.json'));
    // a build that left site/h (almost) empty never empties the folder on Bunny
    for (let i = 1; i < 6; i++) rm(`h/app${i}.json`);
    const logs = [];
    await uploadSite(opts(root, B, { now: t0 + 4 * DAY, log: (x) => logs.push(x) }));
    assert.deepEqual(B.calls.del, ['h/app0.json']);
    assert.match(logs.join('\n'), /none deleted/);
    assert.equal([...B.store.keys()].filter((k) => k.startsWith('h/')).length, 5);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upload: a folder list that fails uploads every file of it and deletes nothing; no checksum = upload', async () => {
  const { root, rm } = site(4);
  try {
    const B = bunny();
    await uploadSite(opts(root, B));
    rm('h/app0.json');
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
    assert.equal(B.calls.list.length, 4);
    assert.ok(Date.now() - t1 < first, `${Date.now() - t1} ms vs ${first} ms`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
