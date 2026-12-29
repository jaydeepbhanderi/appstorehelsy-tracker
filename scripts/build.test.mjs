// scripts/build.mjs on a small made-up data set (with real counts of 18-19 Dec 2026), in a temporary copy of the repo
// (its scripts, config.json and the fixture topics): the card's daily number (site/t/<topic>.json d1, df, da) is the
// average of the last 3 bars of the app's chart (site/h/<appId>.json), and site/topics.json "hFiles" (read by upload.mjs); the store
// listing files (site/l/<appId>.json, from data/listings.json made here with scripts/listing.mjs) and "lFiles".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newStore, readListings, recordSnap, serializeListings } from './listing.mjs';
import { H_FILES, shardOf } from './series.mjs';
import { topicKeys } from './topics.mjs';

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
  // its only update so far (+900) is far under its average since release (about 18,000 a day): the small part of a day
  'x.part': [[U(18, 5, 27), 19400000, U(18, 11, 58)], [U(19, 1, 51), 19400900, NOW]],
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
const hName = (id) => `${shardOf(id, H_FILES)}.json`; // the file of site/h that holds this app's history
const hOf = (dir, id) => {
  const f = path.join(dir, 'site/h', hName(id));
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8'))[id] : undefined;
};
const hList = (dir) => (fs.existsSync(path.join(dir, 'site/h')) ? fs.readdirSync(path.join(dir, 'site/h')).sort() : []);

test('build: the card shows the average of the last 3 bars of the chart (d1), "first" only for the first measurement, 0 after 2.5 days without an update', () => {
  const dir = mkRoot();
  try {
    const { card, topics } = build(dir);
    const h = (id) => hOf(dir, id);
    // x.json (for the page's Search): the same daily numbers, with the topic; none for an app without one
    const x = readJ(dir, 'site/x.json');
    const gal = readJ(dir, 'site/t/gallery.json').apps;
    assert.ok(x.t.includes('gallery') && gal.filter((a) => a.d1 != null).length > 2);
    for (const a of gal) assert.deepEqual(x.a[a.id]?.[0], a.d1 == null || a.gone ? undefined : a.d1, a.id);
    // two updates 14 hours apart (one a day): the average of the two days, not their sum as one "first" day (6,971)
    const ai = card('com.ai.gallery.android');
    assert.deepEqual(h('com.ai.gallery.android').v, [2248, 4723]);
    assert.deepEqual([ai.d1, ai.dn, ai.df, ai.da], [3486, 2, undefined, h('com.ai.gallery.android').upd]);
    // two updates on one UTC day, then the next day's
    const gv = card('photo.album.galleryvault.photogallery');
    assert.deepEqual(h('photo.album.galleryvault.photogallery').v, [236, 227]);
    assert.deepEqual([gv.d1, gv.dn, gv.df, gv.da], [232, 2, undefined, h('photo.album.galleryvault.photogallery').upd]);
    // the first step shared over 2 days: the first measurement (df)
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
    assert.equal(h('x.none'), undefined);
    // the small part of a day only: no number and no chart yet, the average since release (est) until there is a day
    const p = card('x.part');
    assert.deepEqual([p.d1, p.dn, p.df, p.da, p.spark, p.est > 10000], [null, undefined, undefined, U(18, 18, 54) + 30000, [], true]);
    assert.equal(h('x.part'), undefined);
    // the line of the list: the days of the chart
    assert.deepEqual(ai.spark, [2248, 4723]);
    // hFiles: the site/h files of this build
    assert.equal(topics.hFiles, 4);
    assert.deepEqual(hList(dir), ['com.ai.gallery.android', 'photo.album.galleryvault.photogallery', 'x.first', 'x.stall'].map(hName).sort());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: small apps (data/apps-small.json) are shown like the others, with their history', () => {
  const dir = mkRoot();
  try {
    const before = build(dir);
    const apps = readJ(dir, 'data/apps.json');
    const far = 'https://play-lh.googleusercontent.com/abc=w96-rw';
    const small = { 'x.first': { ...apps['x.first'], icon: far, s: 1 }, 'x.stall': { ...apps['x.stall'], icon: null, s: 1 } };
    delete apps['x.first'];
    delete apps['x.stall'];
    fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
    fs.writeFileSync(path.join(dir, 'data/apps-small.json'), JSON.stringify(small));
    const own = ['x.first', 'x.stall'].map((id) => hOf(dir, id));
    const { card, out } = build(dir);
    assert.deepEqual(card('x.first'), { ...before.card('x.first'), icon: far, s: 1 });
    assert.equal('s' in card('com.ai.gallery.android'), false);
    assert.deepEqual([own[0].v, own[1].v], [[1500, 1500], [1000]]);
    assert.deepEqual(['x.first', 'x.stall'].map((id) => hOf(dir, id)), own);
    assert.match(out, /site\/h: 4 apps with daily history in 4 files \(0 written, 0 removed\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: an app that nobody has installed yet (Google Play shows "0+", so no count) is shown with 0 once its release date is known', () => {
  const dir = mkRoot();
  try {
    const before = build(dir);
    const apps = readJ(dir, 'data/apps.json');
    const m = { gallery: { fd: U(19, 9), via: ['newchart', 'us', 'PHOTOGRAPHY', 7], base: false } };
    const row = (o) => ({ t: 'New Gallery', dev: 'D', inst0: null, inst0At: U(19, 9), topics: m, ranks: {}, sr: {}, s: 1, ...o });
    fs.writeFileSync(path.join(dir, 'data/apps-small.json'), JSON.stringify({ 'z.new': row({ rel: '2026-12-17' }), 'z.old': row({ rel: '2026-01-10' }), 'z.doubt': row({ rel: '2026-12-17', upd: U(1, 0) }), 'z.nodate': row({ rel: null }), 'z.gone': row({ rel: '2026-12-17', missAt: U(19, 8) }) }));
    const { card, topics } = build(dir);
    const of = (id) => (({ inst, d1, est, age, relOk, da, h, spark, s }) => ({ inst, d1, est, age, relOk, da, h, spark, s }))(card(id));
    assert.deepEqual(of('z.new'), { inst: 0, d1: null, est: 0, age: 2, relOk: true, da: null, h: 0, spark: [], s: 1 });
    assert.deepEqual([of('z.old').inst, of('z.old').est, of('z.old').relOk], [0, 0, true]);
    assert.deepEqual([of('z.doubt').inst, of('z.doubt').est, of('z.doubt').relOk], [0, null, false]);
    // no release date: not out yet (or not known); not found on Google Play: nothing to show
    assert.deepEqual([card('z.nodate'), card('z.gone')], [undefined, undefined]);
    const [was, now] = [before, { topics }].map((x) => x.topics.topics.find((t) => t.id === 'gallery'));
    assert.deepEqual([now.n - was.n, now.new30 - was.new30, now.today - was.today], [3, 1, 3]);
    // its first count: as every other app
    const ticks = readJ(dir, 'data/ticks.json');
    ticks.apps['z.new'] = [[NOW - 60e3, 12, NOW]];
    fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify(ticks));
    const small = readJ(dir, 'data/apps-small.json');
    small['z.new'].inst0 = 12;
    fs.writeFileSync(path.join(dir, 'data/apps-small.json'), JSON.stringify(small));
    assert.deepEqual([build(dir).card('z.new')].map((a) => [a.inst, a.d1, a.est]), [[12, null, 6]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: topics.json has the details of every topic for "Edit topic"; a topic changed since the last daily run is judged again at once', () => {
  const dir = mkRoot();
  try {
    const cfg = readJ(dir, 'config.json');
    const file = path.join(dir, 'topics/players.json');
    const topic = { id: 'players', on: true, label: 'Players', order: 9, words: { must: ['player'], exclude: ['music'] }, rules: { genres: ['Tools'] }, find: { seedTerms: ['video player'], chartCategories: [] }, follow: { minInstallsOld: 1000 } };
    fs.writeFileSync(file, JSON.stringify(topic));
    const names = { 'x.first': ['HD Player', 53000], 'x.stall': ['Music Player', 2000], 'x.none': ['Radio Box', 7000], 'x.part': ['Media Box', 19400900] };
    const apps = readJ(dir, 'data/apps.json');
    for (const [id, [t]] of Object.entries(names)) Object.assign(apps[id], { t, genre: 'Tools', topics: { players: { fd: U(18, 0), via: ['base'], base: true, fl: id === 'x.part' ? ['by-text'] : [] } } });
    fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
    const state = (s) => fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ players: { start: U(18, 0), ...s } }));
    const shown = () => (build(dir), readJ(dir, 'site/t/players.json').apps.map((a) => a.id).sort());
    // as the last daily run saw it: nobody is judged here
    state({ h: topicKeys(topic, cfg).h });
    assert.deepEqual(shown(), ['x.first', 'x.none', 'x.part', 'x.stall']);
    const entry = readJ(dir, 'site/topics.json').topics.find((x) => x.id === 'players');
    assert.deepEqual(entry.edit, { name: 'Players', search: ['video player'], must: ['player'], exclude: ['music'], min: 1000 });
    assert.match(entry.about, /player/);
    assert.equal(readJ(dir, 'site/t/players.json').topic.about, entry.about);
    // other rules than the last daily run's: without the word, or with a word that leaves out: gone (its description named the
    // topic: only a word that leaves out counts)
    state({ h: 'older' });
    assert.deepEqual(shown(), ['x.first', 'x.part']);
    // a quick pass has seen the change already
    state({ h: topicKeys(topic, cfg).h, changedAt: NOW });
    assert.deepEqual(shown(), ['x.first', 'x.part']);
    state({ h: topicKeys(topic, cfg).h, changedAt: SNAP - 1000 });
    assert.equal(shown().length, 4);
    // larger apps only
    fs.writeFileSync(file, JSON.stringify({ ...topic, words: { must: ['player', 'box'], exclude: [] }, follow: { minInstallsOld: 10000 } }));
    assert.deepEqual(shown(), ['x.first', 'x.part']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("build: the country of each app's developer (dc): '' when Google Play gives none, left out while it is not read; no file or a damaged one changes nothing else", () => {
  const dir = mkRoot();
  try {
    const dc = () => ['com.ai.gallery.android', 'x.first', 'x.stall'].map((id) => build(dir).card(id).dc);
    const file = path.join(dir, 'data/dev-country.json');
    assert.deepEqual(dc(), [undefined, undefined, undefined]);
    fs.writeFileSync(file, JSON.stringify({ v: 1, day: '2026-12-19', a: { 'com.ai.gallery.android': 'in', 'x.first': '' } }));
    assert.deepEqual(dc(), ['in', '', undefined]);
    for (const bad of ['{"v":1,', '{"a":"in"}', 'null']) {
      fs.writeFileSync(file, bad);
      assert.deepEqual(dc(), [undefined, undefined, undefined]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: a topic file with "first": the extras are marked (x: 1) for the page, in a daily topic and in a one-time look; a look is judged by the rules of today', () => {
  const dir = mkRoot();
  try {
    const edit = (f, fn) => {
      const p = path.join(dir, f);
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      fn(d);
      fs.writeFileSync(p, JSON.stringify(d));
    };
    edit('topics/gallery.json', (t) => { t.first = { label: 'Also a gallery', not: 'galleryvault' }; });
    fs.writeFileSync(path.join(dir, 'topics/players.json'), JSON.stringify({
      id: 'players', on: true, track: 'once', label: 'Players', order: 9,
      rules: { is: 'video', all: ['player'] }, first: { label: 'Also a video player', not: 'download', genres: ['Tools'] }, find: { coreTerms: ['video player'], chartCategories: [] },
    }));
    fs.mkdirSync(path.join(dir, 'data/once'), { recursive: true });
    const app = (t) => ({ t, dev: 'D', genre: 'Tools', rel: '2024-01-01', upd: SNAP, ratings: 0, fd: SNAP, via: [], base: true, fl: [], ranks: {}, pr: {}, sr: {}, c: [[SNAP, 1000]], sp: [], spAt: null });
    fs.writeFileSync(path.join(dir, 'data/once/players.json'), JSON.stringify({
      v: 1, id: 'players', looks: 1, lookAt: SNAP, prevLookAt: null, first: SNAP, from: 'look', stat: {},
      apps: { 'p.one': app('HD Video Player'), 'p.two': app('Video Downloader & Player'), 'p.three': app('Music Player'), 'p.four': { ...app('Video Player Box'), genre: 'Shopping' } },
    }));
    const { topics } = build(dir);
    const gal = readJ(dir, 'site/t/gallery.json');
    assert.equal(gal.topic.also, 'Also a gallery');
    assert.deepEqual(gal.apps.filter((a) => a.x).map((a) => a.id), ['photo.album.galleryvault.photogallery']);
    const pl = readJ(dir, 'site/t/players.json');
    assert.equal(pl.topic.also, 'Also a video player');
    // (the music player was found under older rules: the page leaves it out)
    assert.deepEqual(pl.apps.map((a) => [a.id, a.x]).sort(), [['p.four', 1], ['p.one', undefined], ['p.two', 1]]);
    assert.equal(topics.topics.find((t) => t.id === 'players').n, 3);
    // a topic without "first" has neither
    const cal = readJ(dir, 'site/t/calendar.json');
    assert.equal('also' in cal.topic, false);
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
    assert.match(b.out, /site\/h: 3 apps with daily history in 3 files \(0 written, 3 removed\)/);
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

// Store listings of the made-up apps (listingOf form). Listing days are UTC days; the build's "today" is the day of
// the latest check (19 Dec).
const TODAY = '2026-12-19';
const YDAY = '2026-12-18';
const L = (o = {}) => ({ lid: '0', loc: 'en-US', mt: null, t: 'Gallery', s: 'Photos and videos', dh: '0123456789', dn: 900, ic: 'icon-main', fg: 'fg-main', vd: null, sh: [['shot-1', 1080, 1920], ['shot-2', 1080, 1920]], ...o });
function writeListings(dir, fill, store = newStore()) {
  fill(store);
  fs.writeFileSync(path.join(dir, 'data/listings.json'), serializeListings(store));
}
const lList = (dir) => (fs.existsSync(path.join(dir, 'site/l')) ? fs.readdirSync(path.join(dir, 'site/l')).sort() : []);

test('build: site/l files for the apps of daily topics with a store listing, written only when changed, others removed; lFiles counts them', () => {
  const dir = mkRoot();
  try {
    // before the first daily run with store listings: no data/listings.json, no site/l, lFiles null
    const b0 = build(dir);
    assert.match(b0.out, /::warning::Store listing files \(site\/l\) not updated: no data\/listings\.json yet/);
    assert.equal(b0.topics.lFiles, null);
    assert.ok(!fs.existsSync(path.join(dir, 'site/l')));
    writeListings(dir, (s) => {
      // swept yesterday: the main listing without a country and in the US (today's daily page), a custom listing in India
      const id = 'com.ai.gallery.android';
      recordSnap(s, id, 'zz', L(), YDAY);
      recordSnap(s, id, 'us', L(), TODAY);
      recordSnap(s, id, 'in', L({ lid: '4851230987', t: 'Gallery India', ic: 'icon-in' }), YDAY);
      s.apps[id].sw = YDAY;
      // only today's daily page so far
      recordSnap(s, 'x.first', 'us', L({ t: 'First' }), TODAY);
      // in the store but not in a daily topic: no file
      recordSnap(s, 'not.followed', 'us', L(), TODAY);
    });
    const b1 = build(dir);
    assert.match(b1.out, /site\/l: 2 apps with a store listing \(2 written, 0 removed\)/);
    assert.equal(b1.topics.lFiles, 2);
    assert.deepEqual(lList(dir), ['com.ai.gallery.android.json', 'x.first.json']);
    const f = readJ(dir, 'site/l/com.ai.gallery.android.json');
    assert.deepEqual([f.id, f.d], ['com.ai.gallery.android', TODAY]);
    assert.deepEqual(f.C.map((r) => [r.c, r.k]), [['zz', 'M'], ['us', 'M'], ['in', 'A']]);
    assert.deepEqual(f.C.find((r) => r.c === 'in').f, ['t', 'ic']);
    assert.match(f.S[0], /^Custom store listing in 1 of 2 checked countries: India\./);
    assert.ok(f.next > YDAY); // the next sweep (21 days for a slow app, 7 for a fast one)
    const x = readJ(dir, 'site/l/x.first.json');
    assert.equal(x.next, null); // never swept
    assert.ok(x.S.length >= 1 && x.S.every((t) => typeof t === 'string'));
    // the same data: no file rewritten
    const t0 = fs.statSync(path.join(dir, 'site/l/x.first.json')).mtimeMs;
    assert.match(build(dir).out, /site\/l: 2 apps with a store listing \(0 written, 0 removed\)/);
    assert.equal(fs.statSync(path.join(dir, 'site/l/x.first.json')).mtimeMs, t0);
    // a new title in the US: only that app's file
    writeListings(dir, (s) => recordSnap(s, 'x.first', 'us', L({ t: 'First Pro' }), TODAY), readListings(path.join(dir, 'data/listings.json')));
    assert.match(build(dir).out, /site\/l: 2 apps with a store listing \(1 written, 0 removed\)/);
    assert.deepEqual(readJ(dir, 'site/l/x.first.json').H.map((h) => h.f), [['t']]);
    // an app no longer in a daily topic loses its file, a stray file goes too; an id that is not a package name never
    // becomes a path: a card of a daily topic with counts and a store listing, but no file (build.mjs skips it)
    fs.writeFileSync(path.join(dir, 'site/l/gone.app.json'), '{}');
    fs.writeFileSync(path.join(dir, 'site/l/notes.txt'), 'x');
    const apps = readJ(dir, 'data/apps.json');
    delete apps['x.first'].topics;
    apps['../x.stall'] = { ...apps['x.stall'] };
    fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
    for (const f of ['data/ticks.json', 'data/history.json']) {
      const j = readJ(dir, f);
      j.apps['../x.stall'] = j.apps['x.stall'];
      fs.writeFileSync(path.join(dir, f), JSON.stringify(j));
    }
    const st = readListings(path.join(dir, 'data/listings.json'));
    st.apps['../x.stall'] = structuredClone(st.apps['com.ai.gallery.android']);
    fs.writeFileSync(path.join(dir, 'data/listings.json'), serializeListings(st));
    const b3 = build(dir);
    assert.ok(b3.card('../x.stall'));
    assert.match(b3.out, /site\/l: 1 apps with a store listing \(0 written, 3 removed\)/);
    assert.equal(b3.topics.lFiles, 1);
    assert.deepEqual(lList(dir), ['com.ai.gallery.android.json']);
    assert.ok(!fs.existsSync(path.join(dir, 'site/x.stall.json')));
    assert.ok(!fs.existsSync(path.join(dir, 'x.stall.json')));
    assert.ok([...lList(dir), ...hList(dir)].every((f) => /^[A-Za-z0-9_.]+\.json$/.test(f)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: an app gone from Google Play keeps its last store listing, with no next check and no "follow" promise', () => {
  const dir = mkRoot();
  try {
    const apps = readJ(dir, 'data/apps.json');
    for (const id of ['x.first', 'x.stall']) Object.assign(apps[id], { removed: true, missAt: U(17, 5), devId: id === 'x.stall' ? '7111' : 'D' });
    fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify(apps));
    writeListings(dir, (s) => {
      // swept long ago; never swept (its daily page only)
      for (const cc of ['zz', 'us', 'in']) recordSnap(s, 'x.stall', cc, L(), '2026-11-20');
      s.apps['x.stall'].sw = '2026-11-20';
      recordSnap(s, 'x.first', 'us', L({ t: 'First' }), '2026-12-16');
      // still on Google Play: next check as usual
      recordSnap(s, 'com.ai.gallery.android', 'us', L(), '2026-11-20');
      s.apps['com.ai.gallery.android'].sw = '2026-11-20';
    });
    const b = build(dir);
    assert.ok(b.card('x.stall').gone && b.card('x.first').gone);
    // x.json lists them for the page of their developer's account: its number when it is known, the last known numbers
    const g = readJ(dir, 'site/x.json').g.sort((p, q) => p.id.localeCompare(q.id));
    assert.deepEqual(
      g.map((x) => [x.id, x.dev, x.acc, x.n, x.gone, readJ(dir, 'site/x.json').t[x.k]]),
      [
        ['x.first', 'D', undefined, 53000, { at: U(17, 5), sure: 1 }, 'gallery'],
        ['x.stall', 'D', '7111', 2000, { at: U(17, 5), sure: 1 }, 'gallery'],
      ],
    );
    assert.equal(g[0].d, b.card('x.first').ld ?? undefined);
    assert.equal(readJ(dir, 'site/l/x.stall.json').next, null);
    const first = readJ(dir, 'site/l/x.first.json');
    assert.equal(first.next, null);
    assert.ok(!first.S.some((t) => /follow|so far|not finished/.test(t)), first.S.join(' | '));
    assert.equal(readJ(dir, 'site/l/com.ai.gallery.android.json').next, TODAY);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('build: a damaged data/listings.json leaves site/l as it is (lFiles null: upload.mjs then deletes nothing in l/)', () => {
  const dir = mkRoot();
  try {
    writeListings(dir, (s) => recordSnap(s, 'x.first', 'us', L(), TODAY));
    assert.equal(build(dir).topics.lFiles, 1);
    fs.writeFileSync(path.join(dir, 'data/listings.json'), '{"v":1,"apps":{"x.first":[]}}\n');
    const d = build(dir);
    assert.match(d.out, /::warning::Store listing files \(site\/l\) not updated: data\/listings\.json could not be read/);
    assert.equal(d.topics.lFiles, null);
    assert.deepEqual(lList(dir), ['x.first.json']);
    // the rest of the build as usual
    assert.equal(d.topics.hFiles, 4);
    assert.equal(d.card('com.ai.gallery.android').d1, 3486);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
