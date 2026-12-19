// scripts/build.mjs on a small made-up data set (with real counts of 18-19 Dec 2026), in a temporary copy of the repo
// (its scripts, config.json and the fixture topics): the card's daily number (site/t/<topic>.json d1, df, da) is the
// latest bar of the app's chart (site/h/<appId>.json), and site/topics.json "hFiles" (read by upload.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.UTC(2026, 11, 19, 10, 5, 1); // the latest check (a quick pass)
const SNAP = Date.UTC(2026, 11, 19, 7, 5); // the daily run's snapshot
const U = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);
const rows = {
  // Google updated it at ~14:24 on 18 Dec (+2,248) and ~04:29 on 19 Dec (+4,723)
  'com.ai.gallery.android': [[1797571627210, 26945818, 1797595092437], [1797612646951, 26948066, 1797644436978], [1797664701546, 26952789, NOW]],
  // two updates on 18 Dec (+225, +11), +227 on 19 Dec
  'photo.album.galleryvault.photogallery': [[1797571627210, 11787492, 1797571627210], [1797578847395, 11787717, 1797612664282], [1797644498544, 11787728, 1797664718001], [1797674700749, 11787955, NOW]],
  // tracked since 16 Dec, its first update on 18 Dec (+3,000 over 2 days: the first measurement)
  'x.first': [[U(16, 5), 50000, U(18, 5)], [U(18, 11), 53000, NOW]],
  // no update since 15 Dec although Google updates the others: 0
  'x.stall': [[U(15, 5), 1000, U(15, 11)], [U(15, 17), 2000, NOW]],
  // no update since tracking started: no number
  'x.none': [[U(18, 5, 27), 7000, NOW]],
};

function mkRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-'));
  for (const d of ['scripts', 'topics', 'data']) fs.mkdirSync(path.join(dir, d));
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => x.endsWith('.mjs') && !x.includes('.test.'))) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  for (const t of ['gallery', 'calendar', 'pdf-reader']) fs.copyFileSync(path.join(ROOT, 'scripts/fixtures/topics', `${t}.json`), path.join(dir, 'topics', `${t}.json`));
  fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(dir, 'config.json'));
  const apps = Object.fromEntries(Object.keys(rows).map((id) => [id, { t: id, dev: 'D', rel: '2024-01-01', topics: { gallery: { fd: U(18, 0), via: ['base'], base: true } }, ranks: {}, sr: {} }]));
  fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
  fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify({ v: 1, checks: [U(18, 11, 58), U(19, 1, 51), SNAP, NOW], apps: rows }));
  fs.writeFileSync(path.join(dir, 'data/history.json'), JSON.stringify({ snaps: [SNAP], apps: Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, [r.at(-1)[1]]])) }));
  return dir;
}
const readJ = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
function build(dir) {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/build.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const gal = readJ(dir, 'site/t/gallery.json');
  return { out: r.stdout, topics: readJ(dir, 'site/topics.json'), card: (id) => gal.apps.find((a) => a.id === id) };
}
const hList = (dir) => (fs.existsSync(path.join(dir, 'site/h')) ? fs.readdirSync(path.join(dir, 'site/h')).sort() : []);

test('build: the card shows the latest bar of the chart (d1), "first" only for the first measurement, 0 after 2.5 days without an update', () => {
  const dir = mkRoot();
  try {
    const { card, topics } = build(dir);
    const h = (id) => readJ(dir, `site/h/${id}.json`);
    // two updates 14 hours apart (one a day): the latest day, not their sum as one "first" day (6,971)
    const ai = card('com.ai.gallery.android');
    assert.deepEqual(h('com.ai.gallery.android').v, [2248, 4723]);
    assert.deepEqual([ai.d1, ai.df, ai.da], [4723, undefined, h('com.ai.gallery.android').upd]);
    // two updates on one UTC day, then the next day's: the next day's bar (227, not 238 since the first update)
    const gv = card('photo.album.galleryvault.photogallery');
    assert.deepEqual(h('photo.album.galleryvault.photogallery').v, [236, 227]);
    assert.deepEqual([gv.d1, gv.df, gv.da], [227, undefined, h('photo.album.galleryvault.photogallery').upd]);
    // the first step shared over 2 days: the first measurement (df), the latest of its days
    const f = card('x.first');
    assert.deepEqual(h('x.first').v, [1500, 1500]);
    assert.deepEqual(h('x.first').r, [[0, 2]]);
    assert.deepEqual([f.d1, f.df], [1500, 1]);
    // no update for 2.5 days: 0 (the chart's last bar is the old update's day)
    const s = card('x.stall');
    assert.deepEqual(h('x.stall').v, [1000]);
    assert.deepEqual([s.d1, s.df, s.da], [0, undefined, U(15, 14)]);
    // no update yet: no number, no chart
    const n = card('x.none');
    assert.deepEqual([n.d1, n.df, n.da], [null, undefined, null]);
    assert.ok(!fs.existsSync(path.join(dir, 'site/h/x.none.json')));
    // every card with a number from an update: the latest bar of its chart
    for (const id of ['com.ai.gallery.android', 'photo.album.galleryvault.photogallery', 'x.first']) assert.equal(card(id).d1, h(id).v.findLast(Number.isFinite), id);
    // hFiles: the site/h files of this build
    assert.equal(topics.hFiles, 4);
    assert.deepEqual(hList(dir), ['com.ai.gallery.android.json', 'photo.album.galleryvault.photogallery.json', 'x.first.json', 'x.stall.json']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: hFiles counts the site/h files left after the cleanup; a damaged data/series.json: null (site/h left as it is), cards from the count updates', () => {
  const dir = mkRoot();
  try {
    assert.equal(build(dir).topics.hFiles, 4);
    // a file of an app no longer in a daily topic is removed, a stray file too
    fs.writeFileSync(path.join(dir, 'site/h/gone.app.json'), '{}');
    fs.writeFileSync(path.join(dir, 'site/h/notes.txt'), 'x');
    const apps = readJ(dir, 'data/apps.json');
    delete apps['x.stall'].topics;
    fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
    const b = build(dir);
    assert.match(b.out, /site\/h: 3 apps with daily history \(0 written, 3 removed\)/);
    assert.equal(b.topics.hFiles, 3);
    assert.equal(hList(dir).length, 3);
    // damaged: no history step (upload.mjs then deletes nothing), the cards fall back to ticks.mjs dailyOf
    fs.writeFileSync(path.join(dir, 'data/series.json'), '{"v":1,"apps":{"x":{"d0":5}}}\n');
    const d = build(dir);
    assert.match(d.out, /::warning::Daily installs history files \(site\/h\) not updated: bad entry x/);
    assert.equal(d.topics.hFiles, null);
    assert.equal(hList(dir).length, 3);
    const ai = d.card('com.ai.gallery.android');
    assert.deepEqual([ai.d1, ai.df], [6971, 1]);
    assert.equal(d.card('photo.album.galleryvault.photogallery').d1, 238);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
