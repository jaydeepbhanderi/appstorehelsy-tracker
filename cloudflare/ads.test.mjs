// Marketing sources (ads.mjs) without Cloudflare and without the internet: a made-up Google Play, Snapchat library, list of sellers and
// developer's website, made-up tables of the owner's tool, and tables in memory (node:sqlite) in place of D1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { SQL, ads, again, bare, core, googleAds, langOf, nameKey, onOwn, pubsOf, sellerOf, snapAd, snapBy } from './ads.mjs';
import { TEMP } from './logins.mjs';
import worker from './search.mjs';
import { DAY, playPost } from '../scripts/play.mjs';

const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
const need = { skip: !DatabaseSync };
const HOUR = 36e5;
const S = 1000;
const NOW = Date.UTC(2026, 11, 25, 12);
const ID = 'com.example.photos';
const logs = [];
console.error = (...a) => logs.push(a.join(' '));

// ---- Tables
const MINE = /SEARCH_TABLES = """([^]*?)"""/.exec(fs.readFileSync(new URL('deploy.py', import.meta.url), 'utf8'))[1]; // the real ones
function d1(tables) {
  const db = new DatabaseSync(':memory:');
  db.exec(tables);
  const st = (sql, args = []) => ({
    bind: (...a) => st(sql, a),
    first: async (c) => { const r = db.prepare(sql).get(...args); return r ? (c ? r[c] : r) : null; },
    all: async () => (/^(SELECT|WITH)/.test(sql) ? { results: db.prepare(sql).all(...args) } : (db.prepare(sql).run(...args), { results: [] })),
    run: async () => (db.prepare(sql).run(...args), {}),
  });
  return { prepare: (sql) => st(sql), batch: async (list) => { const out = []; for (const x of list) out.push(await x.all()); return out; }, db, q: (sql, ...a) => db.prepare(sql).all(...a).map((x) => ({ ...x })) };
}
// The owner's tool: only what is read of it.
function tool() {
  const t = d1(`CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE apps (company_id INTEGER, pkg TEXT, account_name TEXT, title TEXT, from_ads INTEGER, PRIMARY KEY (company_id, pkg));
CREATE TABLE accounts (company_id INTEGER, name TEXT, approved INTEGER, found_via TEXT, dev_legal TEXT, PRIMARY KEY (company_id, name));
CREATE TABLE legal_names (company_id INTEGER, name TEXT);
CREATE TABLE advertisers (ar_id TEXT PRIMARY KEY, company_id INTEGER, legal_name TEXT, region TEXT, ads_min INTEGER, ads_max INTEGER, approved INTEGER, last_scan_at INTEGER);
CREATE TABLE creatives (cr_id TEXT PRIMARY KEY, ar_id TEXT, preview_url TEXT, first_shown INTEGER, last_shown INTEGER, state TEXT, image_url TEXT);
CREATE TABLE creative_packages (cr_id TEXT, pkg TEXT, PRIMARY KEY (cr_id, pkg));
CREATE TABLE creative_assets (cr_id TEXT, vidx INTEGER, headline TEXT, description TEXT, display_url TEXT, yt_id TEXT, image_url TEXT, layout TEXT, cta TEXT, PRIMARY KEY (cr_id, vidx));
CREATE TABLE creative_regions (cr_id TEXT, region INTEGER, first_shown INTEGER, last_shown INTEGER, PRIMARY KEY (cr_id, region));`);
  const run = (sql, ...a) => t.db.prepare(sql).run(...a);
  run("INSERT INTO companies VALUES (1, 'Example'), (2, 'Other')");
  run("INSERT INTO accounts VALUES (1, 'Example Apps', 1, 'manual', 'EXAMPLE INFOTECH LLP'), (2, 'Other Apps', 1, 'manual', 'Other Limited'), (2, 'Some Studio', 0, 'ads', 'Some Studio')");
  run("INSERT INTO legal_names VALUES (2, 'Other Trading Pvt. Ltd.')");
  const sec = Math.floor(NOW / S);
  run("INSERT INTO advertisers VALUES ('AR0000011', 1, 'EXAMPLE INFOTECH LLP', 'IN', 5, 10, 1, ?), ('AR0000022', NULL, 'Agency GmbH', 'DE', 1, 2, -1, ?), ('AR0000033', 2, 'Other Limited', 'HK', 50, 90, 1, ?), ('AR0000044', NULL, 'Lonely Studio Inc.', 'US', 3, 4, 0, NULL)", sec - 3600, sec - 40 * 86400, sec);
  // f, z: days ago of its first and last day
  t.ad = (pkg, cr, ar, f, z, assets, regions = []) => {
    run('INSERT INTO creatives VALUES (?, ?, NULL, ?, ?, ?, NULL)', cr, ar, sec - f * 86400, sec - z * 86400, 'done');
    run('INSERT INTO creative_packages VALUES (?, ?)', cr, pkg);
    assets.forEach((a, i) => run('INSERT INTO creative_assets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', cr, i, a.h ?? null, a.d ?? null, null, a.y ?? null, a.i ?? null, a.l ?? null, a.c ?? null));
    regions.forEach((r) => run('INSERT INTO creative_regions VALUES (?, ?, NULL, 20261224)', cr, r));
  };
  t.app = (pkg, company, account) => run('INSERT INTO apps VALUES (?, ?, ?, ?, 0)', company, pkg, account, pkg);
  return t;
}
const sim = (n, q = '') => `https://tpc.googlesyndication.com/simgad/${n}${q}`;
const ICON = 'https://lh3.googleusercontent.com/icon';
function photos(t, pkg = ID) {
  t.app(pkg, 1, 'Example Apps');
  t.ad(pkg, 'CR0000001', 'AR0000011', 400, 0.5, [{ y: 'aaaaaaaaaaa' }, { y: 'bbbbbbbbbbb' }, { l: 'uac_youtube_video_v2', d: 'All your photos in one place', c: 'INSTALL', i: ICON }], [2356, 2840]);
  t.ad(pkg, 'CR0000002', 'AR0000011', 10, 1, [{ y: 'aaaaaaaaaaa' }, { l: 'discover', d: 'All your photos in one place', c: 'INSTALL', i: ICON }], [2356]);
  t.ad(pkg, 'CR0000003', 'AR0000011', 200, 100, [{ l: 'youtube_home', h: 'Organiza tus fotos', d: 'La mejor galería para ti', c: 'INSTALAR', i: sim('123456', '?sqp=x&rs=y') }]);
  t.ad(pkg, 'CR0000004', 'AR0000011', 5, 0, [{ i: sim('123456') }, { h: 'Photos !@~!@~Best app\\', d: 'Get it now, it\\\'s free', c: null }]);
  t.ad(pkg, 'CR0000005', 'AR0000022', 90, 41, [{ h: 'Photos !@~!@~Best app\\', d: 'Get it now, it\\\'s free' }], [2999]);
  t.ad(pkg, 'CR0000006', 'AR0000011', 60, 50, []);
}

// ---- The internet of the tests. play: { id: { t, dev, legal, web, ev: [titles] } }, snap: [[name of the advertiser, app, id, views, on]],
// sites: { host: text of its app-ads.txt }, sellers: the list, down: [hosts that do not answer]
const sellers = (() => {
  // 9,000 accounts, evenly spread; every 100th keeps its name private
  const L = Array.from({ length: 9000 }, (_, i) => {
    const id = String(1000000000000000 + i * 999999999999 + ((i * 7919) % 1000));
    return i % 100 === 99 ? { seller_id: `pub-${id}`, is_confidential: 1, seller_type: 'PUBLISHER' } : { seller_id: `pub-${id}`, seller_type: 'PUBLISHER', name: `Seller ${i} Ltd`, domain: `seller${i}.example` };
  });
  return { L, s: Buffer.from(JSON.stringify({ contact_email: 'x@example.com', version: '1.0', sellers: L })) };
})();
const pubAt = (i) => sellers.L[i].seller_id.slice(4);
const PUB = pubAt(4321);
function net(o = {}) {
  const w = { play: {}, snap: [], sites: {}, down: [], asked: [], ...o };
  const app = (id) => {
    const a = w.play[id];
    if (!a) return null;
    const rest = { 52: [[null, 4], null, [null, 10]], 69: [a.dev, [], '77'], 70: [[null, null, null, null, null, [null, null, a.web]], [], null, null, [a.legal, [], ['1 Street\nIndia']]], 80: [[['Tools', null, 'TOOLS']]], 96: [[null, null, null, [null, null, 'https://play-lh.googleusercontent.com/ic']]] };
    const d = [];
    d[0] = [a.t];
    d[13] = [null, null, 1000];
    d[60] = rest;
    return [null, [null, null, d]];
  };
  w.fetch = async (url, o = {}) => {
    const u = new URL(url);
    w.asked.push(u.hostname + (u.hostname === 'play.google.com' ? ' ' + u.searchParams.get('rpcids') : ''));
    if (w.down.includes(u.hostname)) return new Response('no', { status: 500 });
    if (u.hostname === 'play.google.com') {
      const calls = JSON.parse(new URLSearchParams(o.body).get('f.req'))[0];
      return new Response(")]}'\n\n" + JSON.stringify(calls.map(([r, c, , n]) => { const x = r === 'Ws7gDc' ? app(JSON.parse(c)[5][0][0]) : null; return ['wrb.fr', r, x ? JSON.stringify(x) : null, null, null, null, n]; })) + '\n');
    }
    if (u.hostname === 'adsapi.snapchat.com') {
      const q = JSON.parse(o.body).paying_advertiser_name.toLowerCase();
      const L = w.snap.filter(([by]) => by.toLowerCase().includes(q));
      const from = +(u.searchParams.get('cursor') || 0);
      const next = from + 10 < L.length ? `https://adsapi.snapchat.com/v1/ads_library/ads/search?cursor=${from + 10}` : undefined;
      return Response.json({ paging: { next_link: next }, ad_previews: L.slice(from, from + 10).map(([by, a, id, n, on]) => ({ ad_preview: { id, paying_advertiser_name: by, name: 'AD_1', status: on ? 'ACTIVE' : 'PAUSED', headline: 'Play now', call_to_action: 'INSTALL NOW', top_snap_media_type: 'VIDEO', top_snap_media_download_link: 'https://cf-st.sc-cdn.net/d/abcdefghijk', start_date: '2026-06-01T00:00:00Z', impressions_total: n, impressions_map: { de: n - 1, el: 1 }, app_install_preview: { android_app_url: a } } })) });
    }
    if (u.href === 'https://storage.googleapis.com/adx-rtb-dictionaries/sellers.json') {
      const [, a, z] = /^bytes=(\d+)-(\d+)$/.exec(o.headers.range).map(Number);
      const long = sellers.s.length;
      if (a >= long) return new Response('', { status: 416, headers: { 'content-range': `bytes */${long}` } });
      return new Response(sellers.s.subarray(a, z + 1), { status: 206, headers: { 'content-range': `bytes ${a}-${Math.min(z, long - 1)}/${long}` } });
    }
    assert.equal(u.pathname, '/app-ads.txt', `asked for ${url}`);
    return w.sites[u.hostname] == null ? new Response('no', { status: 404 }) : new Response(w.sites[u.hostname]);
  };
  globalThis.fetch = w.fetch;
  return w;
}
function setup(o) {
  const w = net(o);
  const env = { DB: d1(MINE), COMPANIES: tool() };
  const post = playPost({ timeoutMs: 1000 });
  let busy = false;
  const play = async () => {
    if (busy) throw new Error('busy');
    return post;
  };
  const open = async (id, now, more) => {
    const later = [];
    const v = await ads(env, { waitUntil: (p) => later.push(p) }, id, now, play, more);
    await Promise.all(later);
    return v;
  };
  return { w, env, open, timer: (now) => again(env, now, play), kept: () => env.DB.q('SELECT id, seen, due, t, site, co FROM ads ORDER BY id'), stop: (x) => (busy = x) };
}
const code = async (p) => p.then(() => 'none thrown', (e) => e.code);
const ONE = { [ID]: { t: 'Photos – Gallery', dev: 'Example Apps', legal: 'EXAMPLE INFOTECH LLP', web: 'https://www.example.org/app' } };

test('the language of a text', () => {
  for (const [s, l, button] of [
    ['Get all your photos in one place', 'en'], ['Organiza tus fotos en un álbum', 'es'], ['Organize suas fotos com o melhor aplicativo', 'pt'], ['Gardez vos souvenirs avec la meilleure galerie', 'fr'],
    ['Die beste Galerie für deine Fotos', 'de'], ['La tua galleria di foto', 'it'], ['Galeri foto terbaik untuk anda', 'id'], ['Galeri terbaik untuk foto anda', 'ms', 'PASANG'], ['En iyi galeri uygulaması ve ücretsiz', 'tr'],
    ['अपनी सभी तस्वीरें', 'hi'], ['写真をまとめて整理', 'ja'], ['整理所有照片', 'zh'], ['ספר תמונות', 'he'], ['معرض الصور', 'ar'], ['گالری عکس', 'fa'], ['Галерея фото', 'ru'], ['Галерея ваших світлин і відео', 'uk'], ['คลังภาพของฉัน', 'th'],
    ['Bilder', '', ''], ['Fotos', 'de', 'INSTALLIEREN'], ['', ''], ['123 !!', ''],
  ]) assert.equal(langOf(s, button), l, s);
});

test('companies: the same name with and without its legal form; a short one tells nothing', () => {
  for (const s of ['Example Infotech Pvt. Ltd.', 'EXAMPLE INFOTECH LLP', 'example infotech private limited', 'Éxample-Infotech, Inc', 'EXAMPLE INFOTECH PTE.LTD.', 'Example Infotech S.R.L.', 'Example Infotech Co.,Ltd']) assert.equal(nameKey(s), 'exampleinfotech', s);
  assert.notEqual(nameKey('Example Infotech LLP'), nameKey('Example Tech LLP'));
  for (const s of ['ABC Ltd', '', null, undefined]) assert.equal(nameKey(s), '');
});

test('names as the public lists write them: other letters, marks, legal forms of other countries', () => {
  for (const [s, k] of [
    ['CÔNG TY TNHH VÍ DỤ PHẦN MỀM', 'vi du phan mem'],
    ['ĐẠI VÍ DỤ JOINT STOCK COMPANY', 'dai vi du'],
    ['Örnek Yazılım Anonim Şirketi', 'ornek yazilim'],
    ['ÖRNEK BİLİŞİM LİMİTED ŞİRKETİ', 'ornek bilisim'],
    ['Przyk&lstrok;adowa Sp&oacute;łka Sp. z o.o.', 'przyk lstrok adowa spolka'],
    ['Example &amp; Sons Pty Ltd', 'example sons'],
    ['Example Holding GmbH &amp; Co. KG', 'example holding'],
    ['PT. Contoh Aplikasi', 'contoh aplikasi'],
    ['Example Sdn. Bhd.', 'example'],
  ]) assert.equal(core(s), k, s);
  assert.deepEqual([core('LTD'), bare("Example's  A.B.C. Works"), core(null)], ['ltd', 'examples abc works', '']);
  assert.deepEqual(['dev.example', 'play.google.com', 'my.github.io', 'www.facebook.com', 'www.termsfeed.com', 'x.com', 'max.com'].map(onOwn), [true, false, false, false, false, false, true]);
});

test('app-ads.txt: only the own accounts of the developer at Google', () => {
  assert.deepEqual(pubsOf('# mine\r\ngoogle.com, pub-1111111111111111, DIRECT, f08c47fec0942fa0\nGoogle.com,ca-app-pub-2222222222222222 , direct\ngoogle.com, pub-3333333333333333, RESELLER, f08c47fec0942fa0\nother.com, pub-4444444444444444, DIRECT\n#google.com, pub-5555555555555555, DIRECT'), ['1111111111111111', '2222222222222222']);
  assert.deepEqual(pubsOf('<!doctype html>'), []);
});

test('the list of sellers: one account is found with a few small pieces of it', async () => {
  const w = net();
  const at = (i) => sellers.L[i].seller_id.slice(4);
  for (const i of [0, 1, 57, 4321, 8000, 8998]) {
    w.asked.length = 0;
    assert.deepEqual(await sellerOf(at(i)), { name: `Seller ${i} Ltd`, dom: `seller${i}.example` }, String(i));
    assert.ok(w.asked.length <= 5, `${i}: ${w.asked.length} pieces`);
  }
  assert.deepEqual(await sellerOf(at(99)), { conf: 1 });
  // not in it: between two others, before the first one, after the last one
  for (const p of [String(+at(4321) + 1), '0000000000000001', '9999999999999999']) {
    w.asked.length = 0;
    assert.deepEqual(await sellerOf(p), {}, p);
    assert.ok(w.asked.length <= 8, p);
  }
});

test('Google ads of an app: what the tables of the tool say', need, () => {
  const t = tool();
  photos(t);
  const of = (id) => googleAds(Object.fromEntries(Object.keys(SQL).map((k) => [k, t.q(SQL[k], ...(k === 'app' ? [id] : [id, NOW / S]))])), NOW);
  const g = of(ID);
  assert.deepEqual([g.in, g.co, g.n, g.r, g.m, g.k], [1, ['Example'], 6, 3, 2, { v: 2, i: 1, t: 1 }]);
  // running = shown in the 3 days before the tool last looked at its advertiser (not looked at for 40 days: not running)
  assert.deepEqual(g.adv.map((a) => [a.id, a.n, a.c, a.co, a.k, a.r]), [['AR0000011', 'EXAMPLE INFOTECH LLP', 'in', 'Example', 5, 3], ['AR0000022', 'Agency GmbH', 'de', undefined, 1, 0]]);
  assert.deepEqual(g.mo, [['2025-11', 1], ['2026-06', 1], ['2026-09', 1], ['2026-10', 1], ['2026-12', 2]]);
  // a video with the ads it is in, the last one of them, and the text shown with it
  assert.deepEqual(g.v.map((v) => [v.y, v.n, v.r, v.x, v.d, v.c]), [['aaaaaaaaaaa', 2, 2, 'AR0000011/creative/CR0000001', 'All your photos in one place', 'INSTALL'], ['bbbbbbbbbbb', 1, 1, 'AR0000011/creative/CR0000001', 'All your photos in one place', 'INSTALL']]);
  // the same picture in two sizes is one; the app's icon is none
  assert.deepEqual(g.i.map((x) => [x.i, x.n, x.h, x.c]), [['123456', 2, 'Organiza tus fotos', 'INSTALAR']]);
  // texts without the signs of the code they came in
  assert.deepEqual(g.t.map((x) => [x.h, x.d, x.n, x.l]), [['Photos – Best app', "Get it now, it's free", 2, 'en']]);
  assert.deepEqual(Object.fromEntries(g.pl), { text: 2, video: 2, discover: 1, home: 1, picture: 1 });
  assert.deepEqual(g.lg, [['en', 4], ['es', 1]]);
  assert.deepEqual([g.cc, g.ccn], [[['in', 2], ['us', 1]], 3]);
  const no = of('no.such.app');
  assert.deepEqual([no.in, no.n, no.adv, no.v, no.i, no.t, no.f, no.cc], [0, 0, [], [], [], [], null, []]);
});

test('an app nobody opened is never read; the first click reads it, later ones have it at once', need, async () => {
  const { w, env, open, timer, kept } = setup({ play: ONE, sites: { 'www.example.org': `google.com, pub-${PUB}, DIRECT, f08c47fec0942fa0` } });
  photos(env.COMPANIES);
  assert.equal(await timer(NOW), 0);
  assert.deepEqual([w.asked, kept()], [[], []]);
  const v = await open(ID, NOW);
  assert.deepEqual([v.id, v.at, v.no, v.g.n, v.g.by, v.g.ks], [ID, NOW, [], 6, undefined, undefined]);
  assert.deepEqual([v.p.t, v.p.n, v.p.dev, v.p.legal, v.p.web, v.p.dc], ['Photos – Gallery', 1000, 'Example Apps', 'EXAMPLE INFOTECH LLP', 'https://www.example.org/app', 'in']);
  assert.deepEqual([v.w.pub, v.w.name, v.w.dom, v.w.k, v.w.L.length], [PUB, 'Seller 4321 Ltd', 'seller4321.example', 'only', 1]);
  assert.deepEqual([v.s.ads, v.e.l], [[], []]);
  assert.deepEqual(kept(), [{ id: ID, seen: NOW, due: NOW + DAY, t: NOW, site: 'example.org', co: '["Example"]' }]);
  // again within the day: nothing is asked; "Refresh now" not in the first 10 minutes
  w.asked.length = 0;
  assert.deepEqual(await open(ID, NOW + 5 * HOUR), v);
  assert.equal(kept()[0].seen, NOW + 5 * HOUR);
  assert.deepEqual(await open(ID, NOW + 5 * 60e3, true), v);
  assert.deepEqual(w.asked, []);
  const b = await open(ID, NOW + 6 * HOUR, true);
  assert.equal(b.at, NOW + 6 * HOUR);
  // (the AdMob account of a month ago is still the same: not asked for again)
  assert.ok(w.asked.includes('play.google.com Ws7gDc') && !w.asked.includes('www.example.org') && !w.asked.includes('storage.googleapis.com'));
});

test('the timer reads an opened app again every day, and stops 60 days after the last click', need, async () => {
  const { w, env, open, timer, kept } = setup({ play: ONE });
  photos(env.COMPANIES);
  await open(ID, NOW);
  assert.equal(await timer(NOW + DAY - 1), 0);
  assert.equal(await timer(NOW + DAY), 1);
  assert.deepEqual([kept()[0].seen, kept()[0].t], [NOW, NOW + DAY]); // (the timer is not a click)
  let n = 0;
  for (let d = 2; d < 90; d++) n += await timer(NOW + d * DAY);
  assert.equal(n, 59);
  w.asked.length = 0;
  assert.equal(await timer(NOW + 200 * DAY), 0);
  assert.deepEqual(w.asked, []);
  // the next click reads it, and the timer goes on
  assert.equal((await open(ID, NOW + 200 * DAY)).at, NOW + 200 * DAY);
  assert.equal(await timer(NOW + 201 * DAY), 1);
});

test('a part that does not answer: the older one stands in, and it is asked for again in 3 hours', need, async () => {
  const { w, env, open, timer, kept, stop } = setup({ play: ONE, snap: [['Example Infotech LLP', ID, 's1', 500, 1]] });
  photos(env.COMPANIES);
  await open(ID, NOW);
  w.down = ['adsapi.snapchat.com', 'play.google.com'];
  assert.equal(await timer(NOW + DAY), 1);
  const v = await open(ID, NOW + DAY + 1);
  assert.deepEqual([[...v.no].sort(), v.p.t, v.p.at, v.s.ads.length, v.g.n], [['e', 'p', 's'], 'Photos – Gallery', NOW, 1, 6]);
  assert.equal(kept()[0].due, NOW + DAY + 3 * HOUR);
  // Google Play may not be asked now: an app of the tool's list opens all the same, another one says so
  stop(true);
  w.down = [];
  env.COMPANIES.app('com.example.second', 1, 'Example Apps');
  const b = await open('com.example.second', NOW);
  assert.deepEqual([b.no.sort(), b.p, b.g.co], [['e', 'p'], null, ['Example']]);
  assert.equal(await code(open('com.example.third', NOW)), 'busy');
  stop(false);
  assert.equal(await code(open('com.example.third', NOW)), 'none');
  w.down = ['play.google.com'];
  assert.equal(await code(open('com.example.third', NOW)), 'google');
  assert.equal(kept().length, 2);
});

test('an app that is not in the list: its company by the names behind it, or by its website', need, async () => {
  const other = (o) => ({ t: 'Notes', dev: 'New Account', legal: 'Somebody Else', web: '', ...o });
  const file = (o, host) => other({ web: `https://${host}/notes`, ...o });
  const { env, open, timer, kept } = setup({
    play: {
      'app.dev': other({ dev: 'Other Apps', legal: 'Other Limited' }),
      'app.namesake': other({ dev: 'Other Apps' }),
      'app.legal': file({ legal: 'OTHER TRADING PRIVATE LIMITED' }, 'www.notes.example.net'),
      'app.seller': file({}, 'seller.example.net'),
      'app.person': file({ legal: 'Some PERSON' }, 'person.example.net'),
      'app.site': file({ dev: 'Third Account' }, 'more.example.net'),
      'app.site2': file({ dev: 'Fourth Account' }, 'person.example.net'),
      'app.shared': file({}, 'shared.example.net'),
      'app.lonely': other({ legal: 'Lonely Studio' }),
      'app.left': other({ dev: 'Some Studio' }),
      'app.none': other({}),
    },
    // (one owner has two of these websites; one names no real owner; the shared one has no such file)
    sites: { 'notes.example.net': `OWNERDOMAIN=One-owner.example\ngoogle.com, pub-${PUB}, DIRECT`, 'more.example.net': `ownerdomain = www.one-owner.example\ngoogle.com, pub-${pubAt(99)}, DIRECT`, 'seller.example.net': `google.com, pub-${pubAt(77)}, DIRECT`, 'person.example.net': `OWNERDOMAIN=yourdomain.com\ngoogle.com, pub-${pubAt(99)}, DIRECT` },
  });
  env.COMPANIES.db.exec("INSERT INTO accounts VALUES (2, 'Person Apps', 1, 'manual', 'Some Person'); INSERT INTO legal_names VALUES (1, 'SELLER 77 LTD')");
  const g = async (id, now = NOW) => { const x = (await open(id, now)).g; return [x.by, x.co, x.adv.map((a) => [a.id, a.k])]; };
  const OTHER = [['Other'], [['AR0000033', 0]]];
  // sure: its account's name (not when another legal name stands behind it), the legal name (with another legal form), who holds its AdMob account
  assert.deepEqual(await g('app.dev'), ['dev', ...OTHER]);
  assert.deepEqual(await g('app.namesake'), [undefined, [], []]);
  assert.deepEqual(await g('app.site'), [undefined, [], []]); // (no other app of this website is known yet)
  assert.deepEqual(await g('app.legal'), ['legal', ...OTHER]);
  assert.deepEqual(await g('app.seller'), ['seller', ['Example'], [['AR0000011', 0]]]);
  // probable: a person's name, which others can have too
  assert.deepEqual(await g('app.person'), ['name', ...OTHER]);
  // an advertiser with exactly this name, but of no company
  assert.deepEqual(await g('app.lonely'), [undefined, [], [['AR0000044', 0]]]);
  // (an account that only an ad led to is not confirmed)
  assert.deepEqual(await g('app.left'), [undefined, [], []]);
  assert.deepEqual(await g('app.none'), [undefined, [], []]);
  assert.deepEqual(await g('app.shared'), [undefined, [], []]);
  // probable: the website of another app, once that one was opened and its company is sure
  assert.deepEqual(await g('app.site', NOW + DAY), ['site', ...OTHER]);
  assert.deepEqual(await g('app.site2'), [undefined, [], []]);
  assert.deepEqual(kept().filter((x) => x.site || x.co).map((x) => [x.id, x.site, x.co]), [
    ['app.dev', '', '["Other"]'], ['app.legal', 'one-owner.example', '["Other"]'], ['app.person', 'person.example.net', ''],
    ['app.seller', 'seller.example.net', '["Example"]'], ['app.site', 'one-owner.example', ''], ['app.site2', 'person.example.net', ''],
  ]);
  // an app that left the list is no proof of itself
  env.COMPANIES.db.exec("DELETE FROM legal_names WHERE name LIKE 'Other%'");
  assert.deepEqual(await g('app.legal', NOW + 2 * DAY), [undefined, [], []]);
  assert.deepEqual(await g('app.site', NOW + 2 * DAY), [undefined, [], []]);
  assert.equal(await timer(NOW + 2 * DAY), 4);
});

test("read once for the owner (read.mjs): no company of the list; it stays until the tool itself has the app's ads", need, async () => {
  const { env, open, timer } = setup({ play: { [ID]: { ...ONE[ID], legal: 'Newcomer Games Limited', web: '' }, 'com.new.other': { t: 'Other', dev: 'Newcomer Games', legal: 'NEWCOMER GAMES LTD', web: '' } } });
  const t = env.COMPANIES;
  const run = (sql, ...a) => t.db.prepare(sql).run(...a);
  // the entry that it makes there, with an ad of the app
  run(`INSERT INTO companies VALUES (9, '${TEMP} – Newcomer Games Limited')`);
  run("INSERT INTO legal_names VALUES (9, 'Newcomer Games Limited')");
  run("INSERT INTO advertisers VALUES ('AR0000099', 9, 'Newcomer Games Limited', 'HK', 5, 9, 1, NULL)");
  run("INSERT INTO apps VALUES (9, ?, NULL, 'Photos', 0)", ID);
  t.ad(ID, 'CR0000099', 'AR0000099', 10, 0, [{ y: 'ccccccccccc' }], [2356]);
  const v = await open(ID, NOW);
  assert.deepEqual([v.g.in, v.g.co, v.g.n, v.g.once, v.g.part, v.g.by, v.g.adv], [0, [], 1, NOW, 1, undefined, [{ id: 'AR0000099', n: 'Newcomer Games Limited', c: 'hk', k: 1, r: 1, f: v.g.f, z: v.g.z }]]);
  // another app of this company: the entry tells no company, for its ads were not looked for
  const o = await open('com.new.other', NOW);
  assert.deepEqual([o.g.in, o.g.co, o.g.n, o.g.once, o.g.by, o.g.adv], [0, [], 0, undefined, undefined, []]);
  // read.mjs has ended: the entry is gone there, and the ads stay here, on every later day
  const g = { ...v.g, sn: 60, su: 0, sp: 0 };
  delete g.part;
  env.DB.db.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?)) WHERE id = ?").run(JSON.stringify(g), ID);
  for (const x of ['companies WHERE id = 9', 'legal_names WHERE company_id = 9', 'advertisers WHERE company_id = 9', 'apps WHERE company_id = 9', "creatives WHERE ar_id = 'AR0000099'", "creative_packages WHERE cr_id = 'CR0000099'", "creative_assets WHERE cr_id = 'CR0000099'", "creative_regions WHERE cr_id = 'CR0000099'"]) run(`DELETE FROM ${x}`);
  assert.equal(await timer(NOW + DAY), 2);
  const b = await open(ID, NOW + DAY);
  assert.deepEqual([b.at, b.g], [NOW + DAY, g]);
  // the owner adds the company to the list: its own numbers from then on
  run("INSERT INTO companies VALUES (5, 'Newcomer')");
  run("INSERT INTO advertisers VALUES ('AR0000099', 5, 'Newcomer Games Limited', 'HK', 5, 9, 1, ?)", NOW / S);
  t.ad(ID, 'CR0000098', 'AR0000099', 10, 0, [{ y: 'ccccccccccc' }], [2356]);
  const c = await open(ID, NOW + DAY + HOUR, true);
  assert.deepEqual([c.g.in, c.g.co, c.g.n, c.g.once, c.g.sn, c.g.adv[0].co], [1, ['Newcomer'], 1, undefined, undefined, 'Newcomer']);
});

test("app-ads.txt with several accounts: which one is the developer's is told by its holder, never by its place", need, async () => {
  const file = (...L) => L.map((i) => `google.com, pub-${pubAt(i)}, DIRECT, f08c47fec0942fa0`).join('\n');
  const app = (host, o) => ({ t: 'Notes', dev: 'New Account', legal: 'Somebody Else', web: `https://www.${host}/notes`, ...o });
  const { env, open, kept } = setup({
    play: {
      'app.name': app('name.example', { legal: 'SELLER 57 PRIVATE LIMITED' }),
      'app.site': app('games.seller58.example'),
      'app.owner': app('owner.example'),
      'app.many': app('many.example'),
      'app.list': app('list.example'),
      'app.two': app('two.example'),
      'app.long': app('long.example', { legal: 'SELLER 1095 LLP' }),
    },
    sites: {
      'name.example': file(4321, 57, 99),
      'games.seller58.example': file(4321, 58),
      'owner.example': 'OWNERDOMAIN=seller59.example\n' + file(4321, 59),
      'many.example': file(4321, 99, 60),
      'list.example': file(4321, 700),
      'two.example': file(700, 800),
      'long.example': file(...Array.from({ length: 107 }, (_, i) => 1001 + i)),
    },
  });
  const run = (sql) => env.COMPANIES.db.exec(sql);
  run("INSERT INTO companies VALUES (3, 'Third'), (4, 'Fourth')");
  run("INSERT INTO legal_names VALUES (3, 'Seller 700 LLP'), (4, 'Seller 800 LLP')");
  run("INSERT INTO advertisers VALUES ('AR0000055', 3, 'SELLER 700 LLP', 'IN', 1, 2, 1, NULL), ('AR0000066', NULL, 'Seller 4321 Ltd', 'DK', 1, 2, 0, NULL)");
  const of = async (id) => { const { g, w } = await open(id, NOW); return [w.k, w.name, w.L.length, g.by, g.co, g.adv.map((x) => x.id)]; };
  assert.deepEqual(await of('app.name'), ['name', 'Seller 57 Ltd', 3, undefined, [], []]);
  assert.deepEqual(await of('app.site'), ['site', 'Seller 58 Ltd', 2, undefined, [], []]);
  assert.deepEqual(await of('app.owner'), ['site', 'Seller 59 Ltd', 2, undefined, [], []]);
  // not clear: nobody is named as the one who earns, and nobody's ads are shown as its own; all of them are there to see
  assert.deepEqual(await of('app.many'), [undefined, undefined, 3, undefined, [], []]);
  const { w } = await open('app.many', NOW);
  assert.deepEqual([w.pub, w.L.map((x) => x.name || x.conf)], ['', ['Seller 4321 Ltd', 1, 'Seller 60 Ltd']]);
  // one of them has the name of a company in the list; of two companies: neither
  assert.deepEqual(await of('app.list'), ['list', 'Seller 700 Ltd', 2, 'file', ['Third'], ['AR0000055']]);
  assert.deepEqual(await of('app.two'), [undefined, undefined, 2, undefined, [], []]);
  // a long file: the first 100 are looked up, and it is said how many there are
  const long = await open('app.long', NOW);
  assert.deepEqual([long.w.k, long.w.name, long.w.L.length, long.w.n, w.n], ['name', 'Seller 1095 Ltd', 100, 107, undefined]);
  assert.deepEqual((await open('app.long', NOW + DAY)).w, long.w);
  assert.deepEqual(kept().map((x) => [x.id, x.site, x.co]), [['app.list', 'list.example', ''], ['app.long', 'long.example', ''], ['app.many', 'many.example', ''], ['app.name', 'name.example', ''], ['app.owner', 'seller59.example', ''], ['app.site', 'games.seller58.example', ''], ['app.two', 'two.example', '']]);
});

test('Snapchat: only the ads of exactly this app, from all pages of its company', need, async () => {
  const more = Array.from({ length: 24 }, (_, i) => ['Example Infotech LLP', i % 3 ? 'com.example.other' : ID, `s${i}`, 100 + i, 1]);
  const { w, env, open } = setup({ play: ONE, snap: [...more, ['Somebody', ID, 'x1', 9999, 1], ['Photos Studio', ID, 'x2', 50, 0]] });
  photos(env.COMPANIES);
  const L = (await open(ID, NOW)).s.ads;
  // (found by the company's names and by the app's own name; the most seen first)
  assert.deepEqual(L.map((x) => x.id), ['s21', 's18', 's15', 's12', 's9', 's6', 's3', 's0', 'x2']);
  assert.deepEqual([L[0].k, L[0].u, L[0].a, L[0].n, L[0].cc, L[0].on, L[8].on], ['v', 'https://cf-st.sc-cdn.net/d/abcdefghijk', '2026-06-01', 121, [['de', 120], ['gr', 1]], 1, 0]);
  // the library does not show one any more (over a year old): it stays, as ended
  w.snap = w.snap.filter((x) => x[2] !== 's21');
  const M = (await open(ID, NOW + DAY)).s.ads;
  assert.deepEqual(M.filter((x) => x.id === 's21').map((x) => x.on), [0]);
  // an app without ads there is looked for once a week
  w.play['app.none'] = { t: 'Notes', dev: 'New Account', legal: 'Somebody Else', web: '' };
  await open('app.none', NOW);
  w.asked.length = 0;
  await open('app.none', NOW + 2 * DAY);
  assert.ok(!w.asked.includes('adsapi.snapchat.com'));
  await open('app.none', NOW + 9 * DAY);
  assert.ok(w.asked.includes('adsapi.snapchat.com'));
});

test('Snapchat, for other companies that can be behind an app: only ads of exactly this app, two names at a time; one that does not answer stops nothing', async () => {
  const w = net({ snap: [['Payer Example Ltd', ID, 'a1', 5, 1], ['PAYER EXAMPLE LTD', ID, 'a2', 50, 0], ['Payer Example Ltd', 'com.example.other', 'a3', 9, 1], ['Second Payer Inc.', ID, 'b1', 7, 1]] });
  let [now, most] = [0, 0];
  globalThis.fetch = async (u, o) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
    return JSON.parse(o.body).paying_advertiser_name.startsWith('broken') ? new Response('no', { status: 500 }) : w.fetch(u, o);
  };
  const L = await snapBy(ID, ['Payer Example Ltd', 'payer example', 'Broken Example LLC', 'Second Payer Inc.', 'Nobody Example', 'ABC']);
  assert.deepEqual(L.map((x) => [x.id, x.by]), [['a2', 'PAYER EXAMPLE LTD'], ['b1', 'Second Payer Inc.'], ['a1', 'Payer Example Ltd']]);
  // (the same name in another spelling, and one that is too short, are not asked for)
  assert.deepEqual([w.asked.length, most], [3, 2]);
  assert.deepEqual(await snapBy(ID, []), []);
});

test('Snapchat: an ad with nothing in it, or with links to other places, does no harm', () => {
  const x = snapAd({ id: 'a', status: 'ACTIVE', top_snap_media_download_link: 'https://evil.example/x.mp4', impressions_map: { DE: 5, 'x"': 3, de: 'x' }, languages: ['en', '<b>'], start_date: 'soon' });
  assert.deepEqual([x.u, x.cc, x.l, x.a, x.n, x.h, x.age, x.os], ['', [], ['en'], '', 0, '', 0, []]);
});

test('without the tool: everything else is there', need, async () => {
  const { env, open } = setup({ play: ONE });
  delete env.COMPANIES;
  const v = await open(ID, NOW);
  assert.deepEqual([v.g, v.no, v.p.dev], [null, [], 'Example Apps']);
});

test('the address: only for signed-in people, only an app ID, not more than 150 new ones an hour', need, async () => {
  const { w, env, open } = setup({ play: ONE });
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const p = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'https://team.example', aud: ['panel-app'], email: 'friend@example.com', nbf: NOW / 1000 - 60, exp: NOW / 1000 + 9e5 })}`;
  const token = `${p}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, Buffer.from(p))).toString('base64url')}`;
  globalThis.fetch = async (u, o) => (String(u) === 'https://team.example/cdn-cgi/access/certs' ? Response.json({ keys: [jwk] }) : w.fetch(u, o));
  Object.assign(env, { TEAM: 'team.example', AUD: 'panel-app', HOST: 'panel.example' });
  const real = Date.now;
  Date.now = () => NOW;
  try {
    const get = async (path, headers = { 'cf-access-jwt-assertion': token, 'sec-fetch-site': 'same-origin' }) => {
      const later = [];
      const r = await worker.fetch(new Request('https://panel.example' + path, { headers }), env, { waitUntil: (x) => later.push(x) });
      await Promise.all(later);
      return [r.status, await r.json()];
    };
    assert.deepEqual(await get(`/search/ads.json?id=${ID}`, {}), [403, { error: 'login' }]);
    assert.deepEqual(await get(`/search/ads.json?id=${ID}`, { 'cf-access-jwt-assertion': token, 'sec-fetch-site': 'cross-site' }), [403, { error: 'other' }]);
    for (const id of ['', 'x', "a.b'; --", '../x']) assert.deepEqual(await get(`/search/ads.json?id=${encodeURIComponent(id)}`), [400, { error: 'id' }], id);
    assert.deepEqual(await get('/search/ads.json?id=no.such.app'), [404, { error: 'none' }]);
    const [s, v] = await get(`/search/ads.json?id=${ID}`);
    assert.deepEqual([s, v.id, v.g.co, v.p.t], [200, ID, ['Example'], 'Photos – Gallery']);
    // (nothing about who opened it is kept)
    assert.deepEqual(Object.keys(env.DB.q('SELECT * FROM ads')[0]), ['id', 'seen', 'due', 't', 'site', 'co', 'v']);
    for (let i = 0; i < 150; i++) env.DB.db.prepare("INSERT INTO ads VALUES (?, 0, 0, ?, '', '', '{}')").run(`x.y${i}`, NOW - 60e3);
    w.play['app.new'] = ONE[ID];
    assert.deepEqual(await get('/search/ads.json?id=app.new'), [429, { error: 'many' }]);
    // what is there still opens
    assert.equal((await get(`/search/ads.json?id=${ID}`))[0], 200);
    assert.equal(await code(open('app.new', NOW + 2 * HOUR)), 'none thrown');
  } finally {
    Date.now = real;
  }
});
