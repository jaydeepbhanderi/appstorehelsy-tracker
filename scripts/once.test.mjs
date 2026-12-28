// One-time topics: looks (scripts/look.mjs, scripts/once.mjs), the request actions (scripts/request.mjs), the page
// build of a look (scripts/build.mjs) and the daily runs' topic filter. A stub Google Play client, no network.
// Run: npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listJobs, searchJobs } from './discover.mjs';
import { LookError, runLook } from './look.mjs';
import { entriesOf, freezeDaily, mergeLook, obsOfRows, rowsOf } from './once.mjs';
import { requestOf, runRequest } from './request.mjs';
import { editOf, makeTopic, parseFields, parseIssue, topicText } from './requests.mjs';
import { dailyOf } from './ticks.mjs';
import { isDaily, loadTopics, trackOf } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The tests use fixed copies of the first 3 topics (scripts/fixtures/topics/): the live topics/ change from the page.
const TROOT = path.join(ROOT, 'scripts/fixtures');
const realCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
// fewer countries: fewer stub requests. A private repository with a budget above its 2,000 free minutes: the 3 daily
// topics with a quick pass every 3 hours need about 2,300 a month (requests.mjs minutesOf).
const cfg = { ...realCfg, publicRepo: false, minutesBudget: 4000, countries: { search: ['us', 'in'], charts: ['us', 'in', 'br'], newChart: ['in'], movers: ['us'], quickSearch: ['us'] } };
const DAY = 864e5;
const NOW = Date.now();
const relStr = (days) => new Date(NOW - days * DAY).toDateString().slice(4);
const FAST = { listGapMs: 0, pageGapMs: 0, pauseMs: 20, maxMinutes: 5 };

// ---- Stub Google Play
const PAGES = {
  'com.fm.alpha': { title: 'File Manager - Explorer', genre: 'Tools', maxInstalls: 5_000_000, rel: 2000 },
  'com.fm.beta': { title: 'File Explorer Pro', genre: 'Tools', maxInstalls: 2_000_000, rel: 1500 },
  'com.fm.new': { title: 'Files Go Lite: File Manager', genre: 'Tools', maxInstalls: 3_000, rel: 5 },
  'com.fm.oldsmall': { title: 'Tiny File Manager', genre: 'Tools', maxInstalls: 5_000, rel: 900 },
  'com.fm.vault': { title: 'File Vault - Hide Photos', genre: 'Tools', maxInstalls: 1_000_000, rel: 700 },
  'com.fm.org': { title: 'Smart File Organizer', genre: 'Productivity', maxInstalls: 500_000, rel: 800 },
  'com.fm.twin': { title: 'My File Browser', genre: 'Tools', maxInstalls: 40_000, rel: 400 }, // only a title search finds it
  'com.fm.game': { title: 'File Manager Tycoon', genre: 'Simulation', genreId: 'GAME_SIMULATION', maxInstalls: 900_000, rel: 300 },
  'com.cal.x': { title: 'Calendar 2027', genre: 'Productivity', maxInstalls: 9_000_000, rel: 3000 },
};
const page = (id, o = {}) => {
  const p = PAGES[id];
  return {
    title: p.title,
    genre: p.genre,
    genreId: p.genreId || p.genre.toUpperCase(),
    summary: 'Manage files and folders on your phone',
    description: 'Browse, copy, move and share your files and folders. Storage cleaner and file transfer.',
    released: relStr(p.rel),
    maxInstalls: o.counts?.[id] ?? p.maxInstalls,
    installs: '1,000+',
    developer: `Dev ${id.split('.')[1]}`,
    developerId: `Dev+${id.split('.')[1]}`,
    updated: NOW - 3 * DAY,
    score: 4.31,
    ratings: 1200,
    icon: null,
    offersIAP: id === 'com.fm.alpha',
    adSupported: true,
  };
};
const row = (appId, lang = 'en') => ({ appId, title: PAGES[appId].title, genre: PAGES[appId].genre, installs: '1,000,000+', dev: 'Dev', lang });
function stub({ counts = {}, failSearch = 0, failPages = false, newIds = ['com.fm.new'] } = {}) {
  const log = { search: [], chart: [], app: 0, suggest: 0 };
  const search = {
    'file manager': ['com.fm.alpha', 'com.fm.vault', 'com.fm.oldsmall', 'com.fm.new', 'com.fm.game', 'com.cal.x'],
    'file explorer': ['com.fm.beta', 'com.fm.alpha'],
    'file manager pro': ['com.fm.org'],
  };
  return {
    log,
    async search(term, cc, lang) {
      log.search.push(`${term}|${cc}`);
      if (failSearch && log.search.length <= failSearch) throw Object.assign(new Error('HTTP 429'), { status: 429 });
      return (search[term] || []).map((id) => row(id, lang));
    },
    async chart(coll, cat, cc) {
      log.chart.push(`${coll}|${cat}|${cc}`);
      if (coll === 'topselling_free' && cat === 'TOOLS') return ['com.fm.beta', 'com.fm.alpha'].map((id) => row(id));
      if (coll === 'topselling_new_free') return newIds.map((id) => row(id));
      return [];
    },
    async app(id) {
      log.app++;
      if (failPages) throw Object.assign(new Error('HTTP 500'), { status: 500 });
      if (!PAGES[id]) throw Object.assign(new Error('App not found (404)'), { status: 404 });
      return page(id, { counts });
    },
    async suggest(term) {
      log.suggest++;
      return [`${term} pro`, `${term} vault`];
    },
    devName: (x) => x,
  };
}

// ---- A repository copy in a temp folder (topics, config, data; scripts for the build)
function mkRoot({ topics = ['gallery', 'calendar', 'pdf-reader'], scripts = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-'));
  fs.mkdirSync(path.join(dir, 'topics'));
  fs.mkdirSync(path.join(dir, 'data'));
  for (const t of topics) fs.copyFileSync(path.join(TROOT, 'topics', `${t}.json`), path.join(dir, 'topics', `${t}.json`));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
  if (scripts) {
    fs.mkdirSync(path.join(dir, 'scripts'));
    for (const f of fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => x.endsWith('.mjs') && !x.includes('.test.'))) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f));
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  }
  return dir;
}
const readJ = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
// (min: older apps from 100,000 installs; without it apps of any size join)
const addReq = (o = {}) => parseFields({ action: 'add', name: 'File manager', search: 'file manager; file explorer', must: 'file', exclude: 'vault; hide', min: '100000', track: 'once', ...o }).req;
const build = (dir) => {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/build.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return { topics: readJ(dir, 'site/topics.json'), t: (id) => readJ(dir, `site/t/${id}.json`) };
};

// ---- The daily runs never see one-time topics

test('loadTopics: one-time topics are left out of the daily crawling', () => {
  const dir = mkRoot();
  const { topic } = makeTopic(addReq(), { id: 'file-manager', order: 4, rows: [row('com.fm.alpha')] });
  fs.writeFileSync(path.join(dir, 'topics/file-manager.json'), JSON.stringify(topic));
  assert.deepEqual(loadTopics(dir).map((t) => t.id), ['gallery', 'calendar', 'pdf-reader']);
  assert.deepEqual(loadTopics(dir, { once: true }).map((t) => t.id), ['gallery', 'calendar', 'pdf-reader', 'file-manager']);
  assert.deepEqual(loadTopics(dir, { all: true }).map((t) => t.id), ['gallery', 'calendar', 'pdf-reader', 'file-manager']);
  assert.equal(trackOf(topic), 'once');
  assert.equal(trackOf({}), 'daily');
  assert.equal(isDaily({ track: 'daily' }), true);
  // what collect.mjs / quick.mjs / discover.mjs would ask Google Play for: nothing of the one-time topic
  const daily = loadTopics(dir);
  const terms = new Set(daily.flatMap((t) => searchJobs(t, cfg, { rotate: 1 }).map((j) => j.term)));
  for (const j of listJobs(daily, cfg)) if (j.term) terms.add(j.term);
  assert.ok(!terms.has('file manager') && !terms.has('file explorer'));
  // daily again: it is in
  fs.writeFileSync(path.join(dir, 'topics/file-manager.json'), JSON.stringify({ ...topic, track: 'daily' }));
  assert.ok(loadTopics(dir).some((t) => t.id === 'file-manager'));
  // the 3 existing topics are explicitly daily
  for (const id of ['gallery', 'calendar', 'pdf-reader']) assert.equal(readJ(TROOT, `topics/${id}.json`).track, 'daily');
  // every live topic file says how it is tracked
  for (const f of fs.readdirSync(path.join(ROOT, 'topics'))) assert.ok(['daily', 'once'].includes(readJ(ROOT, `topics/${f}`).track), f);
});

test('the daily scripts load their topics through loadTopics without { once: true }', () => {
  for (const f of ['collect.mjs', 'quick.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
    assert.match(src, /const TOPICS = loadTopics\(ROOT\);/, f);
  }
});

// ---- Looks

test('runLook: searches, charts, pages; members, ranks, search ranks, first finds', async () => {
  const { topic } = makeTopic(addReq(), { id: 'file-manager', order: 4, rows: [row('com.fm.alpha'), row('com.fm.org')], suggestions: ['file manager pro'] });
  const client = stub();
  const { data, stat } = await runLook({ topic, cfg, client, now: NOW, titlesCap: 0, ...FAST });
  assert.deepEqual(Object.keys(data.apps).sort(), ['com.fm.alpha', 'com.fm.beta', 'com.fm.new', 'com.fm.org']);
  // vault/hide titles, a game, an old app under 100,000 installs, a calendar: out
  assert.equal(data.looks, 1);
  assert.equal(data.lookAt, NOW);
  assert.equal(data.prevLookAt, null);
  const a = data.apps['com.fm.alpha'];
  assert.deepEqual(a.ranks, { us: { c: 'TOOLS', p: 2 }, in: { c: 'TOOLS', p: 2 }, br: { c: 'TOOLS', p: 2 } });
  assert.deepEqual(a.sr, { us: 1, in: 1, br: 1 }); // rank term "file manager" in search + chart countries
  assert.equal(a.fd, NOW);
  assert.equal(a.base, true); // first look
  assert.equal(a.iap, true);
  assert.equal(a.c.length, 1);
  assert.deepEqual(data.apps['com.fm.new'].via, ['search', 'us', 'file manager', 4]);
  assert.equal(stat.lists.search.ok, client.log.search.length);
  // the topic's own searches only, in the config's countries
  assert.ok(client.log.search.every((s) => /^(file manager|file explorer|file manager pro)\|(us|in|br)$/.test(s)), client.log.search.join(' '));
  assert.ok(client.log.chart.some((c) => c.startsWith('topselling_new_free|')));
});

test('runLook: older apps of any size without a limit; the titles of the apps found are searches too', async () => {
  const { topic } = makeTopic(addReq({ min: undefined }), { id: 'file-manager', order: 4, rows: [row('com.fm.alpha')] });
  assert.equal(topic.follow.minInstallsOld, 0);
  const base = stub();
  const client = {
    ...base,
    async search(term, cc, lang) {
      if (term !== 'File Explorer Pro') return base.search(term, cc, lang);
      base.log.search.push(`${term}|${cc}`);
      return [row('com.fm.twin', lang), row('com.fm.vault', lang)];
    },
  };
  const { data, stat } = await runLook({ topic, cfg, client, now: NOW, ...FAST });
  // the small old one is in; the one that only the title "File Explorer Pro" brings too; the vault stays out
  assert.deepEqual(Object.keys(data.apps).sort(), ['com.fm.alpha', 'com.fm.beta', 'com.fm.new', 'com.fm.oldsmall', 'com.fm.twin']);
  assert.deepEqual(data.apps['com.fm.twin'].via, ['similar', 'com.fm.beta']);
  // each title once, in the country its page was read in; new apps and big ones first, then the title of the app they brought
  const titles = base.log.search.filter((s) => /[A-Z]/.test(s));
  assert.deepEqual(titles, ['Files Go Lite: File Manager|us', 'File Manager - Explorer|us', 'File Explorer Pro|us', 'Tiny File Manager|us', 'My File Browser|us']);
  assert.deepEqual([stat.lists.title.req, stat.lists.title.ok, stat.lists.title.rows], [5, 5, 2]);
  // at most titlesCap titles in all
  base.log.search.length = 0;
  await runLook({ topic, cfg, client, now: NOW, titlesCap: 3, ...FAST });
  assert.deepEqual(base.log.search.filter((s) => /[A-Z]/.test(s)), titles.slice(0, 3));
  // then the same names in more countries (config countries.titles), 600 at a time, and the name of what they bring; a name that
  // is one of the topic's searches there is not asked again
  base.log.search.length = 0;
  PAGES['com.fm.far'] = { title: 'Far File Manager', genre: 'Tools', maxInstalls: 700_000, rel: 400 };
  const wide = {
    ...client,
    async search(term, cc, lang) {
      if (cc !== 'jp' || term !== 'My File Browser') return client.search(term, cc, lang);
      base.log.search.push(`${term}|${cc}`);
      return [row('com.fm.far', lang)];
    },
  };
  const more = (await runLook({ topic, cfg: { ...cfg, countries: { ...cfg.countries, titles: ['in', 'jp'] } }, client: wide, now: NOW, ...FAST })).data;
  delete PAGES['com.fm.far'];
  assert.deepEqual(more.apps['com.fm.far'].via, ['similar', 'com.fm.twin', 'jp']);
  const all = base.log.search.filter((s) => /[A-Z]/.test(s));
  assert.deepEqual(all.slice(0, 5), titles);
  assert.deepEqual(all.slice(5, 15).sort(), titles.flatMap((t) => ['in', 'jp'].map((c) => t.replace('us', c))).sort());
  assert.deepEqual(all.slice(15), ['Far File Manager|us', 'Far File Manager|in', 'Far File Manager|jp']);
  // an app without a release date on its US page: the date of another country (config countries.dates)
  const away = { ...client, async app(id, cc) { const p = await base.app(id, cc); return id === 'com.fm.new' && cc !== 'id' ? { ...p, released: null } : p; } };
  const dated = async (dates) => (await runLook({ topic, cfg: { ...cfg, countries: { ...cfg.countries, dates } }, client: away, now: NOW, ...FAST })).data.apps['com.fm.new'];
  assert.equal((await dated(['in', 'id'])).rel, new Date(Date.parse(relStr(PAGES['com.fm.new'].rel))).toISOString().slice(0, 10));
  assert.equal((await dated(['in'])).rel, null); // no date there either: it joins without one
  // the icons stay at Google's own address
  const icons = { ...client, async app(id, cc) { return { ...(await base.app(id, cc)), icon: 'https://play-lh.googleusercontent.com/abc' }; } };
  const far = (await runLook({ topic, cfg, client: icons, now: NOW, ...FAST })).data.apps;
  for (const a of Object.values(far)) assert.equal(a.icon, 'https://play-lh.googleusercontent.com/abc=w96-rw');
});

test('runLook: blocked before any data -> LookError, nothing returned', async () => {
  const { topic } = makeTopic(addReq(), { id: 'file-manager', rows: [row('com.fm.alpha')] });
  await assert.rejects(runLook({ topic, cfg, client: stub({ failSearch: 1000 }), now: NOW, ...FAST }), LookError);
  await assert.rejects(runLook({ topic, cfg, client: stub({ failPages: true }), now: NOW, ...FAST }), /app pages failed/);
});

test('two looks: installs a day only from a count update between them; spark; rank moves; new finds', async () => {
  const { topic } = makeTopic(addReq(), { id: 'file-manager', rows: [row('com.fm.alpha')] });
  const t1 = NOW - 2 * DAY;
  const { data: d1 } = await runLook({ topic, cfg, client: stub({ newIds: [] }), now: t1, ...FAST });
  const e1 = Object.fromEntries(entriesOf(d1).map((x) => [x.e.id, x.e]));
  assert.equal(e1['com.fm.alpha'].d1, null); // one look: no daily number
  assert.equal(e1['com.fm.alpha'].est, Math.round(5_000_000 / e1['com.fm.alpha'].age)); // total / days since release
  assert.ok(e1['com.fm.beta']);
  // looks are read at "now" by the stub clock: put the first look's counts at t1
  for (const r of Object.values(d1.apps)) r.c = r.c.map(([, v]) => [t1, v]);
  const counts = { 'com.fm.alpha': 5_004_000, 'com.fm.new': 3_500 };
  const { data: d2 } = await runLook({ topic, cfg, client: stub({ counts, newIds: ['com.fm.new'] }), now: NOW, prev: d1, ...FAST });
  assert.equal(d2.looks, 2);
  assert.equal(d2.prevLookAt, t1);
  const E = Object.fromEntries(entriesOf(d2).map((x) => [x.e.id, x.e]));
  // alpha: +4,000 over 2 days
  assert.equal(E['com.fm.alpha'].d1, 2000);
  assert.equal(E['com.fm.alpha'].df, undefined);
  assert.ok(Math.abs(E['com.fm.alpha'].da - (NOW - DAY / 2)) < 60e3); // Google's update: at most 12 hours before the look
  assert.deepEqual(E['com.fm.alpha'].spark, [2000]);
  assert.equal(E['com.fm.alpha'].d7, null);
  assert.equal(E['com.fm.alpha'].d30, null);
  assert.equal(E['com.fm.alpha'].g7, null);
  // beta: no change in 2 days says nothing yet (Google may not have updated it): no number, the estimate instead
  assert.equal(E['com.fm.beta'].d1, null);
  assert.equal(E['com.fm.beta'].est, Math.round(2_000_000 / E['com.fm.beta'].age));
  // the new app: found by the second look (new release, not base), +500
  assert.equal(E['com.fm.new'].d1, 250);
  assert.equal(d2.apps['com.fm.new'].base, true); // it was in the first look's searches too
  assert.deepEqual(E['com.fm.alpha'].mv, { us: [2, 2], in: [2, 2], br: [2, 2] });
  // only the last 2 looks' counts are kept
  const { data: d3 } = await runLook({ topic, cfg, client: stub({ counts: { 'com.fm.alpha': 5_010_000 } }), now: NOW + DAY, prev: d2, ...FAST });
  assert.equal(d3.apps['com.fm.alpha'].c.length, 2);
  assert.equal(d3.apps['com.fm.alpha'].c[0][1], 5_004_000);
  assert.equal(d3.looks, 3);
});

test('mergeLook: an app first found by a later look is "found" only when it is new', () => {
  const at0 = NOW - DAY;
  const prev = mergeLook(null, { at: at0, apps: { a: { t: 'A', rel: '2020-01-01', inst: 10, readAt: at0 } }, stat: {} }, { id: 'x' });
  const rec = (rel) => ({ t: 'N', rel, inst: 5, readAt: NOW });
  const d = mergeLook(prev, { at: NOW, apps: { a: { t: 'A', rel: '2020-01-01', inst: 12, readAt: NOW }, n: rec(new Date(NOW - 3 * DAY).toISOString().slice(0, 10)), o: rec('2019-05-05') }, stat: {} }, { id: 'x' });
  assert.equal(d.apps.a.base, true);
  assert.equal(d.apps.a.fd, at0);
  assert.equal(d.apps.n.base, false);
  assert.equal(d.apps.n.fd, NOW);
  assert.equal(d.apps.o.base, true);
  // judged out now: left out; not read now: kept; not found on Google Play now: kept, marked gone (not sure)
  const d2 = mergeLook(d, { at: NOW + DAY, apps: {}, dropped: ['n'], gone: ['o'], stat: {} }, { id: 'x' });
  assert.deepEqual(Object.keys(d2.apps).sort(), ['a', 'o']);
  assert.deepEqual(d2.apps.o.gone, { at: NOW + DAY, sure: false });
  assert.equal(d2.apps.a.gone, undefined);
});

test('looks: an app a refresh no longer finds stays with its last numbers, marked gone; found again it is normal', () => {
  const t0 = NOW - 2 * DAY;
  const app = (inst, readAt, o = {}) => ({ t: 'Gone Gallery', dev: 'Dev', rel: '2024-01-01', upd: t0 - DAY, score: 4.1, ratings: 900, inst, readAt, ...o });
  const look1 = { at: t0, apps: { g: app(10000, t0), k: app(500, t0, { t: 'Kept' }) }, ranks: { g: { us: { c: 'PHOTOGRAPHY', p: 7 } } }, sr: { g: { us: 3 } }, stat: {} };
  const d1 = mergeLook(null, look1, { id: 'x' });
  const look2 = { at: t0 + DAY, apps: { g: app(12000, t0 + DAY), k: app(520, t0 + DAY, { t: 'Kept' }) }, ranks: { g: { us: { c: 'PHOTOGRAPHY', p: 5 } } }, sr: { g: { us: 2 } }, stat: {} };
  const d2 = mergeLook(d1, look2, { id: 'x' });
  // third look: g's page is not found in any country tried
  const at3 = t0 + 2 * DAY;
  const d3 = mergeLook(d2, { at: at3, apps: { k: app(540, at3, { t: 'Kept' }) }, gone: ['g'], ranks: {}, sr: {}, stat: {} }, { id: 'x', follow: { forgetRemovedAfterDays: 365 } });
  assert.deepEqual(d3.apps.g.gone, { at: at3, sure: false });
  assert.deepEqual(d3.apps.g.c, d2.apps.g.c); // its last counts
  const e = entriesOf(d3).find((x) => x.e.id === 'g').e;
  assert.deepEqual(e.gone, { at: at3, sure: false });
  assert.equal(e.d1, null);
  assert.equal(e.da, null);
  assert.deepEqual(e.ranks, {});
  assert.deepEqual(e.mv, {});
  assert.equal(e.inst, 12000);
  assert.equal(e.score, 4.1);
  assert.equal(e.est, null); // it had a daily number at its last count: no rough estimate
  assert.equal(entriesOf(d3).find((x) => x.e.id === 'g').sr.us, 2); // its last search rank
  assert.equal(entriesOf(d3).find((x) => x.e.id === 'k').e.gone, undefined);
  // the next look does not read it (time limit): still gone since the same time
  const d4 = mergeLook(d3, { at: at3 + DAY, apps: {}, stat: {} }, { id: 'x' });
  assert.deepEqual(d4.apps.g.gone, { at: at3, sure: false });
  // still missing a year later: forgotten
  const late = at3 + 366 * DAY;
  assert.equal(mergeLook(d4, { at: late, apps: {}, gone: ['g'], stat: {} }, { id: 'x', follow: { forgetRemovedAfterDays: 365 } }).apps.g, undefined);
  // found again: a normal member, no gone
  const back = mergeLook(d4, { at: at3 + 2 * DAY, apps: { g: app(13000, at3 + 2 * DAY) }, stat: {} }, { id: 'x' });
  assert.equal(back.apps.g.gone, undefined);
  assert.equal(entriesOf(back).find((x) => x.e.id === 'g').e.gone, undefined);
});

test('looks: 3 looks in a row, 12 hours or more apart, that miss an app -> removed (sure), as the daily runs', () => {
  const HR = 36e5;
  const t0 = NOW - 10 * DAY;
  const app = (inst, readAt) => ({ t: 'Gone Gallery', dev: 'Dev', rel: '2024-01-01', inst, readAt });
  const look = (at, apps, gone) => ({ at, apps, ...(gone ? { gone } : {}), ranks: {}, sr: {}, stat: {} });
  let d = mergeLook(null, look(t0, { g: app(1000, t0), k: app(50, t0) }), { id: 'x' });
  d = mergeLook(d, look(t0 + DAY, { g: app(1200, t0 + DAY), k: app(60, t0 + DAY) }), { id: 'x' });
  const miss = (dd, at) => mergeLook(dd, look(at, { k: app(70, at) }, ['g']), { id: 'x' });
  const at1 = t0 + 2 * DAY;
  const m1 = miss(d, at1);
  assert.deepEqual(m1.apps.g.gone, { at: at1, sure: false });
  assert.equal(m1.apps.g.miss, 1);
  // a look 2 hours later counts once; a look that did not read its page changes nothing
  const m1b = miss(m1, at1 + 2 * HR);
  assert.equal(m1b.apps.g.miss, 1);
  const m1c = mergeLook(m1b, look(at1 + DAY, { k: app(70, at1 + DAY) }), { id: 'x' });
  assert.equal(m1c.apps.g.miss, 1);
  const m2 = miss(m1c, at1 + 2 * DAY);
  assert.deepEqual(m2.apps.g.gone, { at: at1, sure: false });
  const m3 = miss(m2, at1 + 2 * DAY + 12 * HR);
  assert.deepEqual(m3.apps.g.gone, { at: at1, sure: true });
  assert.deepEqual(entriesOf(m3).find((x) => x.e.id === 'g').e.gone, { at: at1, sure: true });
  assert.deepEqual(m3.apps.g.c, d.apps.g.c); // its last counts
  // found again: a normal member, the misses forgotten
  const back = mergeLook(m3, look(at1 + 3 * DAY, { g: app(1300, at1 + 3 * DAY), k: app(80, at1 + 3 * DAY) }), { id: 'x' });
  assert.equal(back.apps.g.gone, undefined);
  assert.equal(back.apps.g.miss, undefined);
  assert.equal(back.apps.g.missT, undefined);
  // a look file saved before looks counted misses (gone, no miss): that look counts as the first
  const old = { ...m1, apps: { ...m1.apps, g: { ...m1.apps.g } } };
  delete old.apps.g.miss;
  delete old.apps.g.missT;
  const o2 = miss(old, at1 + DAY);
  assert.deepEqual([o2.apps.g.miss, o2.apps.g.gone.sure], [2, false]);
  assert.deepEqual([miss(o2, at1 + 2 * DAY).apps.g.miss, miss(o2, at1 + 2 * DAY).apps.g.gone.sure], [3, true]);
});

test('runLook: Google answers "not found" for very many app pages at once -> no app counts as missing', async () => {
  const { topic } = makeTopic(addReq(), { id: 'file-manager', rows: [row('com.fm.alpha')] });
  const base = stub();
  // 60 earlier members Google still shows, and some it answers "not found" for
  const client = { ...base, async app(id, cc) { return id.startsWith('com.ok.') ? { ...page('com.fm.alpha'), title: `File Manager ${id.slice(7)}` } : base.app(id, cc); } };
  const mem = (id) => [id, { t: 'File Manager', genre: 'Tools', rel: '2022-01-01', c: [[NOW - DAY, 1_000_000]] }];
  const prevOf = (lost) => ({ v: 1, id: 'file-manager', looks: 1, lookAt: NOW - DAY, apps: Object.fromEntries([...Array.from({ length: 60 }, (_, i) => mem(`com.ok.${i}`)), ...Array.from({ length: lost }, (_, i) => mem(`com.lost.${i}`))]) });
  // 40 of 100 earlier members "not found": an outage or a changed page, not 40 removals
  const many = await runLook({ topic, cfg, prev: prevOf(40), client, now: NOW, ...FAST });
  assert.equal(many.stat.missSkipped, 40);
  assert.equal(many.stat.gone, 0);
  assert.ok(Object.keys(many.data.apps).filter((id) => id.startsWith('com.lost.')).length === 40);
  assert.ok(Object.values(many.data.apps).every((a) => !a.gone));
  // 3 of 63: those 3 are missing
  const few = await runLook({ topic, cfg, prev: prevOf(3), client, now: NOW, ...FAST });
  assert.equal(few.stat.missSkipped, undefined);
  assert.equal(few.stat.gone, 3);
  assert.deepEqual(few.data.apps['com.lost.0'].gone, { at: NOW, sure: false });
});

test('looks: an app that nobody has installed yet counts 0, without a release date it is left out; the next look gives its installs a day', () => {
  const L = (at, inst, o = {}) => ({ at, apps: Object.fromEntries(Object.entries(inst).map(([id, n]) => [id, { t: id, rel: '2026-12-10', inst: n, readAt: at, via: ['search', 'us', 'x', 1], why: 'w', fl: [], ...o[id] }])) });
  const one = mergeLook(null, L(NOW - 2 * DAY, { zero: 0, nodate: 0, none: null, some: 9 }, { nodate: { rel: null } }), { id: 'x' });
  assert.deepEqual(Object.keys(one.apps), ['zero', 'some']);
  const e = (d) => entriesOf(d).find((x) => x.e.id === 'zero').e;
  assert.deepEqual([e(one).inst, e(one).d1, e(one).est], [0, null, 0]);
  const two = mergeLook(one, L(NOW, { zero: 300, some: 9 }), { id: 'x' });
  assert.deepEqual([e(two).inst, e(two).d1], [300, 150]);
  // "Stop daily": the same for a daily topic's apps
  const row = (o) => ({ t: 'Z', topics: { x: { fd: NOW - DAY, via: [] } }, ...o });
  const f = freezeDaily('x', { apps: { zero: row({ rel: '2026-12-10' }), nodate: row({ rel: null }) }, hist: { snaps: [], apps: {} }, ticks: { apps: {} }, at: NOW });
  assert.deepEqual(Object.entries(f.apps).map(([id, r]) => [id, r.c]), [['zero', [[NOW, 0]]]]);
});

test('freezeDaily: a daily topic view kept as its look gives the same daily numbers', () => {
  const at = NOW;
  const apps = {
    a: { t: 'A', rel: '2024-01-01', upd: NOW - DAY, ratings: 10, topics: { calendar: { fd: NOW - 9 * DAY, via: ['top', 'us', 'TOOLS', 3], base: false, fl: [] } }, ranks: { us: { c: 'PRODUCTIVITY', p: 3 } }, sr: { calendar: { us: 2 } } },
    b: { t: 'B', topics: { gallery: { fd: 1 } } },
    s: { t: 'S', stale: true, topics: { calendar: { fd: 1 } } },
  };
  const ticks = { apps: { a: [[NOW - 3 * DAY, 1000, NOW - 2.2 * DAY], [NOW - 1.5 * DAY, 3000, NOW - 0.6 * DAY], [NOW - 0.2 * DAY, 5000, NOW - 0.1 * DAY]] } };
  const hist = { snaps: [NOW - 2 * DAY, NOW - DAY], apps: { a: [1000, 3000] } };
  const f = freezeDaily('calendar', { apps, hist, ticks, at });
  assert.deepEqual(Object.keys(f.apps), ['a']);
  assert.equal(f.from, 'daily');
  assert.deepEqual(rowsOf(f.apps.a.c), ticks.apps.a);
  assert.deepEqual(obsOfRows(ticks.apps.a).length, 6);
  const e = entriesOf(f)[0].e;
  assert.equal(e.d1, dailyOf(ticks.apps.a, at, true).d1);
  assert.deepEqual(e.spark, [2000]);
  assert.deepEqual(entriesOf(f)[0].sr, { us: 2 });
  assert.equal(e.inst, 5000);
});

// ---- Requests

test('request "add" (once): topic file + look; duplicates refused', async () => {
  const dir = mkRoot();
  const client = stub();
  const r = await runRequest(addReq(), { root: dir, cfg, client, now: NOW, issue: 7, look: FAST });
  assert.equal(r.result, 'done', r.answer);
  assert.equal(r.topic, 'file-manager');
  assert.deepEqual(r.files, ['topics/file-manager.json', 'data/once/file-manager.json']);
  assert.equal(r.close, 'completed');
  assert.match(r.answer, /one-time topic/);
  assert.match(r.answer, /#file-manager/);
  const t = readJ(dir, 'topics/file-manager.json');
  assert.equal(t.track, 'once');
  assert.equal(t.made.issue, 7);
  assert.equal(t.order, 4);
  assert.equal(readJ(dir, 'data/once/file-manager.json').looks, 1);
  const again = await runRequest(addReq(), { root: dir, cfg, client, now: NOW, look: FAST });
  assert.equal(again.result, 'refused');
  assert.match(again.answer, /already exists/);
  const sameName = await runRequest(addReq({ name: 'FILE MANAGER', topic: 'other-id' }), { root: dir, cfg, client, now: NOW, look: FAST });
  assert.equal(sameName.result, 'refused');
  const gallery = await runRequest(addReq({ name: 'Gallery', search: 'gallery' }), { root: dir, cfg, client, now: NOW, look: FAST });
  assert.equal(gallery.result, 'refused');
});

test('request "add": no app with the must words -> refused; Google blocked -> failed, nothing left', async () => {
  const dir = mkRoot();
  const none = await runRequest(addReq({ must: 'zzzz' }), { root: dir, cfg, client: stub(), now: NOW, look: FAST });
  assert.equal(none.result, 'refused');
  assert.match(none.answer, /found no app/);
  assert.ok(!fs.existsSync(path.join(dir, 'topics/file-manager.json')));
  const blocked = await runRequest(addReq(), { root: dir, cfg, client: stub({ failSearch: 1000 }), now: NOW, look: FAST });
  assert.equal(blocked.result, 'failed');
  assert.deepEqual(blocked.files, []);
  assert.ok(!fs.existsSync(path.join(dir, 'topics/file-manager.json')));
  // the probes answered, the look was blocked: a one-time topic leaves nothing
  const late = await runRequest(addReq(), { root: dir, cfg, client: stub({ failPages: true }), now: NOW, look: FAST });
  assert.equal(late.result, 'failed');
  assert.ok(!fs.existsSync(path.join(dir, 'topics/file-manager.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'data/once/file-manager.json')));
  // a daily topic is still saved for the daily run
  const daily = await runRequest(addReq({ track: 'daily' }), { root: dir, cfg, client: stub({ failPages: true }), now: NOW, look: FAST });
  assert.equal(daily.result, 'done');
  assert.deepEqual(daily.files, ['topics/file-manager.json']);
  assert.equal(readJ(dir, 'topics/file-manager.json').track, 'daily');
});

test('requests "refresh", "daily-on", "daily-off", "remove"', async () => {
  const dir = mkRoot();
  await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW - DAY, look: FAST });
  // refresh: a second look
  const r1 = await runRequest({ action: 'refresh', topic: 'file-manager' }, { root: dir, cfg, client: stub({ counts: { 'com.fm.alpha': 5_001_000 } }), now: NOW, look: FAST });
  assert.equal(r1.result, 'done', r1.answer);
  assert.deepEqual(r1.files, ['data/once/file-manager.json']);
  assert.equal(readJ(dir, 'data/once/file-manager.json').looks, 2);
  assert.match(r1.answer, /New since the previous look/);
  // refresh of a daily topic: refused once its daily runs have begun
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ gallery: { start: NOW - DAY } }));
  assert.equal((await runRequest({ action: 'refresh', topic: 'gallery' }, { root: dir, cfg, client: stub(), look: FAST })).result, 'refused');
  // unknown topic
  assert.equal((await runRequest({ action: 'remove', topic: 'nope' }, { root: dir, cfg, client: stub() })).result, 'refused');
  // daily-on: track daily, file layout kept, look kept
  const before = fs.readFileSync(path.join(dir, 'topics/file-manager.json'), 'utf8');
  const on = await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg, client: stub() });
  assert.equal(on.result, 'done');
  assert.deepEqual(on.files, ['topics/file-manager.json']);
  assert.match(on.answer, /GitHub minutes \(estimate\): this topic about \d+ a day/);
  const after = fs.readFileSync(path.join(dir, 'topics/file-manager.json'), 'utf8');
  assert.equal(after, before.replace('"track": "once"', '"track": "daily"'));
  assert.ok(fs.existsSync(path.join(dir, 'data/once/file-manager.json')));
  assert.equal((await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg, client: stub() })).result, 'refused');
  // daily-off of calendar: its daily view is frozen as its look, the hand-written file keeps its layout
  fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify({ a: { t: 'Calendar A', rel: '2024-01-01', topics: { calendar: { fd: NOW - DAY, via: ['base'], base: true } }, ranks: {}, sr: {} } }));
  fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify({ v: 1, checks: [NOW], apps: { a: [[NOW - DAY, 100, NOW]] } }));
  fs.writeFileSync(path.join(dir, 'data/history.json'), JSON.stringify({ snaps: [NOW], apps: { a: [100] } }));
  const cal0 = fs.readFileSync(path.join(dir, 'topics/calendar.json'), 'utf8');
  const off = await runRequest({ action: 'daily-off', topic: 'calendar' }, { root: dir, cfg, client: stub() });
  assert.equal(off.result, 'done', off.answer);
  assert.deepEqual(off.files, ['topics/calendar.json', 'data/once/calendar.json']);
  assert.equal(fs.readFileSync(path.join(dir, 'topics/calendar.json'), 'utf8'), cal0.replace('"track": "daily"', '"track": "once"'));
  assert.deepEqual(Object.keys(readJ(dir, 'data/once/calendar.json').apps), ['a']);
  assert.equal(readJ(dir, 'data/apps.json').a.topics.calendar.fd, NOW - DAY); // history kept
  // remove
  const rm = await runRequest({ action: 'remove', topic: 'file-manager' }, { root: dir, cfg, client: stub() });
  assert.equal(rm.result, 'done');
  assert.deepEqual(rm.files, ['topics/file-manager.json', 'data/once/file-manager.json']);
  assert.ok(!fs.existsSync(path.join(dir, 'topics/file-manager.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'data/once/file-manager.json')));
});

test('a topic of games: "arrow game" finds the arrow games; a daily topic without its first daily run can be looked at again', async () => {
  const dir = mkRoot();
  const G = {
    'com.ecf.arrows': ['Arrows – Puzzle Escape', 'Puzzle', 'GAME_PUZZLE', 120_000_000, 500],
    'com.new.arrow': ['Arrow Out 3D', 'Casual', 'GAME_CASUAL', 40, 3],
    'com.oak.arrows': ['Amaze GO!', 'Puzzle', 'GAME_PUZZLE', 90_000_000, 300],
    'com.arrow.launcher': ['Arrow Launcher', 'Personalization', 'PERSONALIZATION', 9_000_000, 900],
    'com.small.arrow': ['Arrow Maze', 'Puzzle', 'GAME_PUZZLE', 900, 200],
  };
  const rowOf = (id) => ({ appId: id, title: G[id][0], genre: G[id][1], installs: null, dev: 'Dev', lang: 'en' });
  const asked = [];
  const client = (ids) => ({
    ...stub(),
    async search(term, cc) {
      asked.push(`${term}|${cc}`);
      return ids.map(rowOf);
    },
    async chart(coll, cat, cc) {
      asked.push(`${coll}|${cat}|${cc}`);
      return coll === 'topselling_free' && cat === 'GAME_PUZZLE' ? [rowOf('com.ecf.arrows')] : [];
    },
    async app(id) {
      const [title, genre, genreId, maxInstalls, days] = G[id];
      return { title, genre, genreId, summary: 'Tap the arrows away', description: 'Every arrow has one way out: a logic puzzle.', released: relStr(days), maxInstalls, installs: '1+', developer: 'Dev', developerId: 'Dev', updated: NOW - DAY, score: 4.5, ratings: 10, icon: null };
    },
    suggest: async (term) => [`${term} escape`, `${term} vpn`],
  });
  const req = parseFields({ action: 'add', name: 'arrow', search: 'arrow game', track: 'daily' }).req;
  const r = await runRequest(req, { root: dir, cfg, client: client(Object.keys(G)), now: NOW, look: FAST });
  assert.equal(r.result, 'done', r.answer);
  assert.match(r.answer, /games only, with "arrow" in their name \(or in their app id and description\)/);
  const t = readJ(dir, 'topics/arrow.json');
  assert.deepEqual([t.rules.games, t.made.must, t.find.seedTerms], [true, ['arrow'], ['arrow game', 'arrow', 'arrow escape', 'arrow vpn', 'arrow game escape', 'arrow game vpn']]);
  const look = readJ(dir, 'data/once/arrow.json');
  // (games of any size)
  assert.deepEqual(Object.keys(look.apps).sort(), ['com.ecf.arrows', 'com.new.arrow', 'com.oak.arrows', 'com.small.arrow']);
  assert.deepEqual(look.apps['com.ecf.arrows'].ranks.in, { c: 'GAME_PUZZLE', p: 1 });
  assert.ok(asked.includes('topselling_new_free|GAME|in') && !asked.includes('topselling_new_free|APPLICATION|in'));
  // looked at again while it waits for its first daily run; not any more after it
  const again = await runRequest({ action: 'refresh', topic: 'arrow' }, { root: dir, cfg, client: client(['com.ecf.arrows']), now: NOW + DAY, look: FAST });
  assert.equal(again.result, 'done', again.answer);
  assert.equal(readJ(dir, 'data/once/arrow.json').looks, 2);
  assert.equal(readJ(dir, 'topics/arrow.json').track, 'daily');
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ arrow: { start: NOW } }));
  const late = await runRequest({ action: 'refresh', topic: 'arrow' }, { root: dir, cfg, client: client([]), now: NOW + DAY, look: FAST });
  assert.match(late.answer, /tracked daily/);
  // no game fits: the answer says what was left out
  const none = await runRequest(parseFields({ action: 'add', name: 'maze game', search: 'maze game', min: '100,000', track: 'daily' }).req, { root: dir, cfg, client: client(['com.small.arrow']), now: NOW, look: FAST });
  assert.match(none.answer, /apps released more than 30 days ago need at least 100,000 installs, and apps that are not games or apps whose Play description/);
});

test('request "add": a look that keeps no app -> once refused (nothing saved); daily kept without an empty look', async () => {
  const dir = mkRoot();
  // the probes find "Tiny File Manager" (a title match), but it is 900 days old with 5,000 installs: the follow rule
  // (older apps from 100,000 installs) leaves it out
  const req = (track) => addReq({ name: 'Tiny files', search: 'file manager', must: 'tiny', exclude: '', track });
  const once = await runRequest(req('once'), { root: dir, cfg, client: stub(), now: NOW, look: FAST });
  assert.equal(once.result, 'refused', once.answer);
  assert.deepEqual(once.files, []);
  assert.match(once.answer, /none of them is in the topic/);
  assert.ok(!fs.existsSync(path.join(dir, 'topics/tiny-files.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'data/once/tiny-files.json')));
  const daily = await runRequest(req('daily'), { root: dir, cfg, client: stub(), now: NOW, look: FAST });
  assert.equal(daily.result, 'done', daily.answer);
  assert.deepEqual(daily.files, ['topics/tiny-files.json']);
  assert.match(daily.answer, /found no app yet/);
  assert.ok(!fs.existsSync(path.join(dir, 'data/once/tiny-files.json')));
});

test('request "edit": a one-time topic gets a new look with its new details; the same details, a used name and words no app fits are refused', async () => {
  const dir = mkRoot();
  await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW - DAY, look: FAST });
  const file = path.join(dir, 'topics/file-manager.json');
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text, topicText(JSON.parse(text)));
  const edit = (o, client = stub()) => runRequest(parseFields({ action: 'edit', topic: 'file-manager', ...o }).req, { root: dir, cfg, client, now: NOW, look: FAST });
  // the same details (also in capitals): nothing changes
  const was = editOf(JSON.parse(text));
  const again = await edit({ name: was.name, search: was.search.join('; ').toUpperCase(), must: was.must.join('; '), exclude: was.exclude.join('; '), min: String(was.min) });
  assert.equal(again.result, 'refused', again.answer);
  assert.match(again.answer, /already has these details/);
  assert.equal((await edit({ name: 'gallery' })).result, 'refused');
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  // older apps of any size, "beta" out: the topic file and its look change
  const r = await edit({ exclude: 'vault; hide; explorer pro', min: '0' });
  assert.equal(r.result, 'done', r.answer);
  assert.deepEqual([r.files, r.pass, r.close], [['topics/file-manager.json', 'data/once/file-manager.json'], false, 'completed']);
  assert.match(r.answer, /^\*\*Done: "File manager" was changed\.\*\*\n\n- Left out: apps with "vault", "hide", "explorer pro" in their name\.\n- Apps released more than 30 days ago: of any size\.\n- Apps in the topic: \*\*4\*\*/);
  const t = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([t.words.exclude, t.follow.minInstallsOld, t.made.edited, t.made.at], [['vault', 'hide', 'explorer pro'], 0, NOW, NOW - DAY]);
  const look = readJ(dir, 'data/once/file-manager.json');
  assert.deepEqual([look.looks, Object.keys(look.apps).sort()], [2, ['com.fm.alpha', 'com.fm.new', 'com.fm.oldsmall', 'com.fm.org']]);
  // only the name: no new look
  const c = stub();
  const name = await edit({ name: 'Files' }, c);
  assert.deepEqual([name.result, name.files, name.pass, c.log.app], ['done', ['topics/file-manager.json'], false, 0]);
  assert.match(name.answer, /- Name: "Files" \(it was "File manager"\)\./);
  // words no app has: nothing is changed
  const t0 = fs.readFileSync(file, 'utf8');
  const l0 = fs.readFileSync(path.join(dir, 'data/once/file-manager.json'), 'utf8');
  const none = await edit({ must: 'zzzz' });
  assert.equal(none.result, 'refused', none.answer);
  assert.match(none.answer, /no app that fits the new details/);
  // Google stops the look: the details are saved, the last look stays
  const late = await edit({ must: 'file; folder' }, stub({ failSearch: 1000 }));
  assert.equal(late.result, 'done', late.answer);
  assert.deepEqual(late.files, ['topics/file-manager.json']);
  assert.match(late.answer, /the page keeps the last look\. Please press "Refresh"/);
  assert.equal(fs.readFileSync(path.join(dir, 'data/once/file-manager.json'), 'utf8'), l0);
  assert.deepEqual(readJ(dir, 'topics/file-manager.json').words.must, ['file', 'folder']);
  assert.notEqual(fs.readFileSync(file, 'utf8'), t0);
  // no such topic
  assert.match((await runRequest({ action: 'edit', topic: 'nope', name: 'x' }, { root: dir, cfg, client: stub() })).answer, /there is no topic/);
});

test('request "edit": a daily topic that runs only changes its file, and asks for a quick pass (pass); one that waits for its first run gets a look', async () => {
  const dir = mkRoot();
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ calendar: { start: NOW - 9 * DAY } }));
  const c = stub();
  const edit = (o, client = c) => runRequest(parseFields({ action: 'edit', topic: 'calendar', ...o }).req, { root: dir, cfg, client, now: NOW, look: FAST });
  const before = readJ(dir, 'topics/calendar.json');
  const r = await edit({ exclude: 'lunar', min: '1,000' });
  assert.equal(r.result, 'done', r.answer);
  assert.deepEqual([r.files, r.pass, c.log.app, c.log.search.length], [['topics/calendar.json'], true, 0, 0]);
  assert.match(r.answer, /- Apps released more than 30 days ago: from 1,000 installs\.\n- Apps that no longer fit leave the list now\. A check that looks for the new ones starts now too/);
  const after = readJ(dir, 'topics/calendar.json');
  // the hand-made parts stay
  assert.deepEqual([after.rules, after.find, after.first, after.track], [before.rules, before.find, before.first, before.track]);
  assert.deepEqual([after.words, after.follow.minInstallsOld], [{ must: [], exclude: ['lunar'] }, 1000]);
  const name = await edit({ name: 'Calendars' });
  assert.deepEqual([name.result, name.pass, readJ(dir, 'topics/calendar.json').label], ['done', false, 'Calendars']);
  // not begun yet: a look, as for a one-time topic, and no quick pass
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ calendar: { start: NOW - 9 * DAY, off: NOW - DAY } }));
  const look = await edit({ exclude: '' }, { ...stub(), async search() { return [row('com.cal.x')]; } });
  assert.deepEqual([look.result, look.files, look.pass], ['done', ['topics/calendar.json', 'data/once/calendar.json'], false], look.answer);
  assert.match(look.answer, /Daily tracking starts with the next daily run/);
});

test('"Stop daily" while the page still shows the look (no daily run since "Track daily"): the look is kept whole', async () => {
  const dir = mkRoot();
  await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW - DAY, look: FAST });
  const look0 = fs.readFileSync(path.join(dir, 'data/once/file-manager.json'), 'utf8');
  const n0 = Object.keys(JSON.parse(look0).apps).length;
  assert.ok(n0 > 1);
  assert.equal((await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg, client: stub() })).result, 'done');
  // one app of the topic is also visited for another daily topic (not stale): a freeze would keep only that one
  fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify({ 'com.fm.alpha': { t: 'File Manager - Explorer', rel: '2020-01-01', topics: { 'file-manager': { fd: NOW - DAY, via: ['base'], base: true }, gallery: { fd: NOW - DAY, via: ['base'], base: true } }, ranks: {}, sr: {} } }));
  fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify({ v: 1, checks: [NOW], apps: { 'com.fm.alpha': [[NOW - DAY, 100, NOW]] } }));
  fs.writeFileSync(path.join(dir, 'data/history.json'), JSON.stringify({ snaps: [NOW], apps: { 'com.fm.alpha': [100] } }));
  for (const state of [{}, { 'file-manager': { start: NOW - 9 * DAY, off: NOW - DAY } }]) {
    fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify(state));
    const off = await runRequest({ action: 'daily-off', topic: 'file-manager' }, { root: dir, cfg, client: stub() });
    assert.equal(off.result, 'done', off.answer);
    assert.deepEqual(off.files, ['topics/file-manager.json']);
    assert.match(off.answer, new RegExp(`keeps its last look \\(${n0} apps\\)`));
    assert.equal(fs.readFileSync(path.join(dir, 'data/once/file-manager.json'), 'utf8'), look0);
    assert.equal(readJ(dir, 'topics/file-manager.json').track, 'once');
    assert.equal((await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg, client: stub() })).result, 'done');
  }
  // tracked daily since then (state started, not off): its daily view is frozen as usual
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ 'file-manager': { start: NOW - 9 * DAY } }));
  const off = await runRequest({ action: 'daily-off', topic: 'file-manager' }, { root: dir, cfg, client: stub() });
  assert.deepEqual(off.files, ['topics/file-manager.json', 'data/once/file-manager.json']);
  assert.deepEqual(Object.keys(readJ(dir, 'data/once/file-manager.json').apps), ['com.fm.alpha']);
});

test('daily tracking within the GitHub minutes budget: "Track daily" and a daily add are refused above it', async () => {
  const dir = mkRoot();
  await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW, look: FAST });
  const tight = { ...cfg, minutesBudget: 100 };
  const on = await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg: tight, client: stub() });
  assert.equal(on.result, 'refused', on.answer);
  assert.match(on.answer, /GitHub minutes a month \(estimate/);
  assert.match(on.answer, /Stop daily tracking of another topic first/);
  assert.equal(readJ(dir, 'topics/file-manager.json').track, 'once');
  const client = stub();
  const add = await runRequest(addReq({ name: 'File browser', search: 'file explorer', must: 'explorer', track: 'daily' }), { root: dir, cfg: tight, client, now: NOW, look: FAST });
  assert.equal(add.result, 'refused', add.answer);
  assert.ok(!fs.existsSync(path.join(dir, 'topics/file-browser.json')));
  assert.equal(client.log.app, 0); // no look was made
  // within the budget: done, with the estimate
  const ok = await runRequest({ action: 'daily-on', topic: 'file-manager' }, { root: dir, cfg, client: stub() });
  assert.equal(ok.result, 'done', ok.answer);
  assert.match(ok.answer, /of the 2,000 free minutes a month/);
});

test('the last topic and the last daily topic stay', async () => {
  const dir = mkRoot({ topics: ['gallery'] });
  for (const action of ['remove', 'daily-off']) {
    const r = await runRequest({ action, topic: 'gallery' }, { root: dir, cfg, client: stub() });
    assert.equal(r.result, 'refused', action);
    assert.match(r.answer, /only topic/);
  }
  await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW, look: FAST });
  assert.equal((await runRequest({ action: 'remove', topic: 'gallery' }, { root: dir, cfg, client: stub() })).result, 'refused');
  assert.equal((await runRequest({ action: 'remove', topic: 'file-manager' }, { root: dir, cfg, client: stub() })).result, 'done');
});

test('requestOf: the issue event (owner only) and the dispatch inputs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-ev-'));
  const ev = (association) => {
    const f = path.join(dir, `${association}.json`);
    fs.writeFileSync(f, JSON.stringify({ issue: { number: 3, title: '[tracker] Refresh: File manager', body: '```tracker\naction: refresh\ntopic: file-manager\n```', author_association: association } }));
    return { GITHUB_EVENT_NAME: 'issues', GITHUB_EVENT_PATH: f };
  };
  assert.deepEqual(requestOf(ev('OWNER')), { ok: true, req: { action: 'refresh', topic: 'file-manager' }, issue: 3, ref: null });
  assert.equal(requestOf(ev('COLLABORATOR')).ok, true);
  assert.equal(requestOf(ev('NONE')).ok, false);
  assert.equal(requestOf(ev('CONTRIBUTOR')).ok, false);
  const d = requestOf({ GITHUB_EVENT_NAME: 'workflow_dispatch', REQ_ACTION: 'add', REQ_NAME: 'File manager', REQ_SEARCH: 'file manager', REQ_TRACK: 'daily' });
  assert.equal(d.ok, true);
  assert.equal(d.req.track, 'daily');
  assert.equal(d.issue, null);
  // an empty field of GitHub's form is not given: "edit" keeps that detail
  const e = requestOf({ GITHUB_EVENT_NAME: 'workflow_dispatch', REQ_ACTION: 'edit', REQ_TOPIC: 'file-manager', REQ_NAME: '', REQ_SEARCH: '', REQ_MUST: '', REQ_EXCLUDE: 'vault', REQ_MIN: '', REQ_TRACK: 'once' });
  assert.deepEqual(e, { ok: true, req: { action: 'edit', topic: 'file-manager', exclude: ['vault'] }, issue: null });
  assert.equal(parseIssue('[tracker] Refresh: x', '').ok, false);
});

test('request.mjs on the command line: answer file and outputs, nothing else', () => {
  const dir = mkRoot({ scripts: true });
  const out = path.join(dir, 'out.txt');
  const ans = path.join(dir, 'answer.md');
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/request.mjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'workflow_dispatch', REQ_ACTION: 'remove', REQ_TOPIC: 'gallery', GITHUB_OUTPUT: out, ANSWER_FILE: ans },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(ans, 'utf8'), '**Done: "Gallery" was removed.**\n\n- Its apps leave the daily runs from the next daily run.\n');
  assert.equal(fs.readFileSync(out, 'utf8'), 'result=done\ntopic=gallery\nfiles=topics/gallery.json\nclose=completed\npass=false\n');
  const r2 = spawnSync(process.execPath, [path.join(dir, 'scripts/request.mjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'workflow_dispatch', REQ_ACTION: 'add', REQ_NAME: '`x`', REQ_SEARCH: 'a', GITHUB_OUTPUT: out, ANSWER_FILE: ans },
  });
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(fs.readFileSync(out, 'utf8'), /result=refused\ntopic=\nfiles=\nclose=not planned\npass=false\n$/);
  // the result for the page (requests.json), next to the answer
  const log = readJ(dir, 'tracker-request.json');
  assert.equal(log.result, 'refused');
  assert.match(log.why, /^The topic name has characters that are not allowed/);
  // an issue with the page's mark: the mark goes with the result, also when the request is refused
  const ev = path.join(dir, 'ev.json');
  const body = 'Request for the Play Tracker.\r\n\r\n```tracker\r\naction: refresh\r\ntopic: nope\r\nref: k3x9q2abc\r\n```';
  fs.writeFileSync(ev, JSON.stringify({ issue: { number: 31, title: '[tracker] Refresh: Nope', body, author_association: 'OWNER' } }));
  const r3 = spawnSync(process.execPath, [path.join(dir, 'scripts/request.mjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'issues', GITHUB_EVENT_PATH: ev, GITHUB_OUTPUT: out, ANSWER_FILE: ans, REQ_LOG_FILE: path.join(dir, 'log3.json') },
  });
  assert.equal(r3.status, 0, r3.stderr);
  const l3 = readJ(dir, 'log3.json');
  assert.deepEqual({ ...l3, at: 0 }, { ref: 'k3x9q2abc', issue: 31, a: 'refresh', id: 'nope', result: 'refused', why: 'there is no topic "nope".', at: 0 });
  fs.writeFileSync(ev, JSON.stringify({ issue: { number: 32, title: '[tracker] Refresh: Nope', body: body.replace('action: refresh', 'action: dance'), author_association: 'OWNER' } }));
  spawnSync(process.execPath, [path.join(dir, 'scripts/request.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'issues', GITHUB_EVENT_PATH: ev, GITHUB_OUTPUT: out, ANSWER_FILE: ans, REQ_LOG_FILE: path.join(dir, 'log3.json') } });
  assert.equal(readJ(dir, 'log3.json').ref, 'k3x9q2abc');
  assert.equal(readJ(dir, 'log3.json').issue, 32);
});

// ---- Page build of a look

test('build: a one-time topic from its look (same per-app fields), topics.json fields, daily topics unchanged', async () => {
  // this test's own "now": the second look reads its pages at the real time, and its d1 is per 24 hours of real span
  const NOW = Date.now();
  const dir = mkRoot({ scripts: true });
  const add = await runRequest(addReq(), { root: dir, cfg, client: stub(), now: NOW - DAY, look: FAST });
  assert.equal(add.result, 'done', add.answer);
  const once = readJ(dir, 'data/once/file-manager.json');
  // (the first searches found only Tools apps; "Smart File Organizer", Productivity, has a title word: rules.clear)
  assert.deepEqual(Object.keys(once.apps).sort(), ['com.fm.alpha', 'com.fm.beta', 'com.fm.new', 'com.fm.org']);
  for (const r of Object.values(once.apps)) r.c = r.c.map(([, v]) => [NOW - DAY, v]);
  fs.writeFileSync(path.join(dir, 'data/once/file-manager.json'), JSON.stringify(once));
  let b = build(dir);
  const ix = b.topics.topics.find((x) => x.id === 'file-manager');
  assert.deepEqual(
    { track: ix.track, looks: ix.looks, lookAt: ix.lookAt, prevLookAt: ix.prevLookAt, n: ix.n },
    { track: 'once', looks: 1, lookAt: NOW - DAY, prevLookAt: null, n: 4 }
  );
  assert.equal(b.topics.repo, cfg.repo);
  for (const x of b.topics.topics.filter((t) => t.id !== 'file-manager')) assert.equal(x.track, 'daily');
  let f = b.t('file-manager');
  assert.equal(f.track, 'once');
  assert.equal(f.looks, 1);
  assert.equal(f.lookAt, NOW - DAY);
  assert.ok(f.apps.every((a) => a.d1 === null && a.d7 === null && a.d30 === null && a.g7 === null));
  const keys = ['id', 't', 'dev', 'genre', 'icon', 'rel', 'age', 'relOk', 'h', 'fs', 'inst', 'd1', 'da', 'd7', 'd30', 'g7', 'est', 'cv', 'spark', 'ranks', 'mv', 'score', 'ratings', 'upd', 'ud', 'iap', 'ads', 'sr', 'fd', 'via', 'base', 'fl'];
  const alpha = f.apps.find((a) => a.id === 'com.fm.alpha');
  for (const k of keys) assert.ok(k in alpha, `field ${k}`);
  assert.ok(Array.isArray(alpha.g) && /^[hml]$/.test(alpha.g[0]), 'country estimate from the chart ranks');
  const fresh = f.apps.find((a) => a.id === 'com.fm.new');
  assert.equal(fresh.est, Math.round(3000 / Math.max(1, fresh.age)));
  // a second look: d1 between the looks
  const r = await runRequest({ action: 'refresh', topic: 'file-manager' }, { root: dir, cfg, client: stub({ counts: { 'com.fm.alpha': 5_003_000 } }), now: NOW, look: FAST });
  assert.equal(r.result, 'done');
  b = build(dir);
  f = b.t('file-manager');
  assert.equal(f.looks, 2);
  assert.equal(f.prevLookAt, NOW - DAY);
  const a2 = f.apps.find((a) => a.id === 'com.fm.alpha');
  assert.equal(a2.d1, 3000); // +3,000 in one day
  assert.deepEqual(a2.spark, [3000]);
  // a preinstalled app ("preinstalled" in the topic file): "pre" in the look's rows too, like in the daily topics
  fs.writeFileSync(path.join(dir, 'topics/file-manager.json'), JSON.stringify({ ...readJ(dir, 'topics/file-manager.json'), preinstalled: ['com.fm.beta'] }, null, 2));
  f = build(dir).t('file-manager');
  assert.equal(f.apps.find((a) => a.id === 'com.fm.beta').pre, true);
  assert.ok(!('pre' in f.apps.find((a) => a.id === 'com.fm.alpha')));
  // a daily topic before its first daily run shows its look, with its track
  fs.writeFileSync(path.join(dir, 'topics/file-manager.json'), fs.readFileSync(path.join(dir, 'topics/file-manager.json'), 'utf8').replace('"track": "once"', '"track": "daily"'));
  b = build(dir);
  assert.equal(b.t('file-manager').track, 'daily');
  assert.equal(b.t('file-manager').looks, 2);
  assert.equal(b.topics.topics.find((x) => x.id === 'file-manager').lookAt, NOW);
  assert.equal(b.t('file-manager').apps.length, 4);
  // once it started (data/topics-state.json), its daily data is shown (none here)
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ 'file-manager': { start: NOW } }));
  b = build(dir);
  assert.equal(b.t('file-manager').apps.length, 0);
  assert.equal(b.t('file-manager').lookAt, undefined);
});

test('build: "Track daily" again after "Stop daily" shows the frozen look until the next daily run', async () => {
  const dir = mkRoot({ scripts: true });
  const at = NOW - 2 * DAY;
  fs.writeFileSync(path.join(dir, 'data/apps.json'), JSON.stringify({ a: { t: 'Calendar A', dev: 'D', rel: '2024-01-01', topics: { calendar: { fd: at, via: ['base'], base: true } }, ranks: {}, sr: {} } }));
  fs.writeFileSync(path.join(dir, 'data/ticks.json'), JSON.stringify({ v: 1, checks: [at], apps: { a: [[at - DAY, 100, at]] } }));
  fs.writeFileSync(path.join(dir, 'data/history.json'), JSON.stringify({ snaps: [at], apps: { a: [100] } }));
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ calendar: { start: at - 5 * DAY } }));
  assert.equal((await runRequest({ action: 'daily-off', topic: 'calendar' }, { root: dir, cfg, client: stub(), now: at })).result, 'done');
  // a daily run then finds calendar off (collect.mjs marks it, its memberships stay in data/apps.json)
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ calendar: { start: at - 5 * DAY, off: NOW - DAY } }));
  assert.equal((await runRequest({ action: 'daily-on', topic: 'calendar' }, { root: dir, cfg, client: stub() })).result, 'done');
  let b = build(dir);
  const ix = b.topics.topics.find((x) => x.id === 'calendar');
  assert.deepEqual({ track: ix.track, lookAt: ix.lookAt, n: ix.n }, { track: 'daily', lookAt: at, n: 1 });
  assert.equal(b.t('calendar').from, 'daily');
  // the next daily run starts it again (state without "off"): the daily view
  fs.writeFileSync(path.join(dir, 'data/topics-state.json'), JSON.stringify({ calendar: { start: NOW } }));
  b = build(dir);
  assert.equal(b.t('calendar').lookAt, undefined);
  assert.equal(b.t('calendar').apps.length, 1);
});
