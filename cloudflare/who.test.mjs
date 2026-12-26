// The names of other companies that can stand behind an app (who.mjs), with a made-up internet. No company, account or app here exists.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ID, NOW, need, world } from './testing.mjs';
import { MOST, companiesIn, directOf, groupsOf, hostsOf, leads, leadsOf, makersOf, near, rootOf, sitesOf, stem, twinsOf } from './who.mjs';

const logs = [];
console.error = (...a) => logs.push(a.join(' '));

test('names: the own words of a company, and which ones can be sister companies', () => {
  for (const [n, s] of [
    ['Example Fun Games LLC', 'example fun'],
    ['CÔNG TY CỔ PHẦN ĐẦU TƯ EXAMPLE', 'phan dau tu example'],
    ['Exämple Yazılım Anonim Şirketi', 'example yazilim'],
    ['Global Games Studio Ltd', 'global games studio'], // (none of its words is its own)
    ['Maria Example Person', 'maria example person'],
  ]) assert.equal(stem(n), s, n);
  const yes = [
    ['Example Fun Limited', 'EXAMPLE FUN LTD.'],
    ['Example Fun Limited', 'Example Fun Technology Investment JOINT STOCK COMPANY'],
    ['examplefun', 'Example Fun Games LLC'],
    ['CONG TY TNHH EXAMPLE FUN', 'Example Fun Media Inc'],
    ['Example Fun Games', 'Example Fun'],
  ];
  const no = [
    ['Example Fun Limited', 'Example Limited Partners Fund'],
    ['Maria Example Person', 'Maria Example Person Lopez'], // (two persons)
    ['Photo Gallery Ltd', 'Best Photo Gallery Video Inc'], // (words that many have)
    ['Fun Ltd', 'Fun Example Ltd'], // (too short to tell companies apart)
    ['Example Fun Limited', 'Another Example Ltd'],
  ];
  for (const [a, b] of yes) assert.ok(near(a, b) && near(b, a), `${a} | ${b}`);
  for (const [a, b] of no) assert.ok(!near(a, b) && !near(b, a), `${a} | ${b}`);
});

test('a page names companies: with their legal form, or as the one who made it; not the ad partners, sentences or the app itself', () => {
  const page = `<html><head><style>.a{content:"Styled Words Ltd"}</style><script>var x = "Scripted Words Ltd";</script></head><body>
    <h1>Privacy Policy</h1><p>This app is operated by <b>Example Fun</b> &amp; its partners. River Example Co., Ltd (&quot;we&quot;) built it. River Example Co., Ltd decides.</p>
    <p>THE SERVICE IS PROVIDED AS IS AND WITHOUT ANY WARRANTIES LIMITED BY LAW. We use Google LLC, Unity Technologies, AppLovin Corporation and Appvestor ApS.</p>
    <p>Contact: Maria &#38; Sons Example GmbH, Somewhere 1. Photos: Magic Album was made by Photos.</p><footer>© 2024-2026 Lake Example Studio. All rights reserved</footer></body></html>`;
  assert.deepEqual(companiesIn(page, 'Magic Album'), ['River Example Co., Ltd', 'Maria & Sons Example GmbH', 'Example Fun', 'Lake Example Studio']);
  // (what follows the name on the page is no part of it)
  assert.deepEqual(companiesIn('<footer>© 2026 Hill Studio <a>Back to top</a></footer>'), ['Hill Studio']);
  assert.deepEqual(companiesIn('Made by Sunny Fields Privacy Policy Terms of Use'), ['Sunny Fields']);
  assert.deepEqual(companiesIn('Copyright 2026 Back Home All'), []);
  for (const odd of ['', null, undefined, '<<<>>>', '&#99999999;', 'Limited', 'Our Company Limited', 'our Pvt. Ltd', '© 2026']) assert.deepEqual(companiesIn(odd), [], String(odd));
  // (a very long page takes no time)
  const t = Date.now();
  companiesIn('A Bb Cc Dd '.repeat(5e4) + '('.repeat(5e4));
  assert.ok(Date.now() - t < 3000);
});

test('websites: the part that belongs to one company; the pages where many have theirs are none', () => {
  for (const [h, r] of [['www.example.com', 'example.com'], ['apps.example.co.uk', 'example.co.uk'], ['my-app.vercel.app', 'my-app.vercel.app'], ['a.my-app.vercel.app', 'my-app.vercel.app'], ['example.com.vn', 'example.com.vn'], ['www.example.io.vn', 'example.io.vn'], ['a.example.dothome.co.kr', 'example.dothome.co.kr'], ['example.s3.eu-west-1.amazonaws.com', 'example.s3.eu-west-1.amazonaws.com'], ['', '']]) assert.equal(rootOf(h), r, h);
  assert.deepEqual(hostsOf({ web: 'https://www.example.com/x', pp: 'https://sites.google.com/view/example', mh: ['gmail.com', 'example.com', 'mail.example.org', 'yahoo.co.in'] }), ['example.com', 'mail.example.org']);
  assert.deepEqual([hostsOf(null), hostsOf({ web: 'no link', pp: '' })], [[], []]);
  // a service that keeps the pages or files of many: its file is the app's own one, but the address does not tell who that is
  const p = { web: 'https://h1.app-ads-txt.com/', pp: 'https://s3.eu-west-1.amazonaws.com/some/policy.html', mh: ['mail.example.org'] };
  assert.deepEqual([hostsOf(p), sitesOf(p)], [['h1.app-ads-txt.com', 's3.eu-west-1.amazonaws.com', 'mail.example.org'], ['example.org']]);
  assert.deepEqual(sitesOf({ web: 'https://my-ads-txt.example.com', pp: 'https://pages.flycricket.io/x', mh: ['gmail.com'] }), ['example.com']);
});

test("the accounts that an app-ads.txt names as the developer's own", () => {
  const s = `# comment, 1, DIRECT\r\ngoogle.com, pub-1111111111111111, DIRECT, f08c47fec0942fa0\nGOOGLE.com , ca-app-pub-2222222222222222,direct\ngoogle.com, pub-3333333333333333, RESELLER, f08c47fec0942fa0\nunity.com, 555, DIRECT\nunity3d.com, 555, DIRECT
mintegral.com, 777, DIRECT, 0aeed750c80d6423\nunknown.example, 1, DIRECT\nconstructor, 1, DIRECT\ngoogle.com, pub-12, DIRECT\nvungle.com, AbC123, DIRECT, c107d686becd2d77`;
  assert.deepEqual(directOf(s), [['google', '1111111111111111'], ['google', '2222222222222222'], ['unity', '555'], ['mintegral', '777'], ['vungle', 'abc123']]);
  assert.deepEqual([directOf(''), directOf(null), directOf('<html>not found</html>')], [[], [], []]);
});

test('accounts of one company belong together, by name or website; first the one that several networks have', () => {
  const G = groupsOf([
    { at: 'pangle', n: 'Lone Example', d: '', k: 1 },
    { at: 'unity', n: 'First Fun', d: 'firstfun.example', k: 1 },
    { at: 'google', n: 'Second Works Limited', d: 'other.example', k: 1 },
    { at: 'google', n: 'FIRST FUN LTD', d: 'works.example', k: 1 },
    { at: 'mintegral', n: 'Works Holding GmbH', d: 'works.example', k: 0 },
  ]);
  assert.deepEqual(G, [
    { at: ['unity', 'google'], L: ['FIRST FUN LTD', 'Works Holding GmbH'] },
    { at: ['google'], L: ['Second Works Limited'] },
    { at: ['pangle'], L: ['Lone Example'] },
  ]);
  assert.deepEqual(groupsOf([]), []);
});

test('other developer accounts with the same website, companies first; a website that many have is a service', () => {
  const x = (id, acc, n, ...w) => ({ id: `com.example.${id}`, acc, n, w });
  const p = { acc: '1', web: 'https://www.example.com/a', pp: '', mh: ['gmail.com'] };
  const R = [
    x('mine', '1', 'Maria Example Person', 'example.com', 'example.net'), // (another app of the account has one more website)
    x('two', '2', 'Peter Example Person', 'example.com'),
    x('three', '3', 'Hill Example Ltd', 'example.net', 'example.org'),
    x('four', '3', 'Hill Example Ltd', 'example.net'),
    x('five', '4', 'Lake Example GmbH', 'example.org'), // (only the website of a twin: that is no twin)
    x('six', '5', 'No Website Inc'),
  ];
  const ids = (...L) => L.map((k) => `com.example.${k}`);
  assert.deepEqual(twinsOf(p, R), { L: ['Hill Example Ltd', 'Peter Example Person'], ids: ids('two', 'three', 'four'), its: ids('mine') });
  assert.deepEqual([twinsOf(p, []), twinsOf({ acc: '1' }, R.slice(1)), twinsOf({ acc: '9', web: 'https://sites.google.com/view/x' }, R)], Array(3).fill({ L: [], ids: [], its: [] }));
  // eight others can be one company, nine are not
  const many = (n) => Array.from({ length: n }, (_, i) => x(`x${i}`, `${10 + i}`, `Number ${'abcdefghi'[i]} Ltd`, 'example.com'));
  assert.deepEqual([twinsOf(p, many(8)).L.length, twinsOf(p, many(9)), twinsOf(p, [...R, ...many(8)]).L], [8, { L: [], ids: [], its: [] }, ['Hill Example Ltd']]);
});

// A made-up Google Play: { app: { acc, legal, dev, web, pp, mail } }
function store(apps) {
  const w = { asked: [], fail: null };
  w.ask = async (rpc, page, cc, calls) => {
    w.asked.push([rpc, calls.length]);
    if (w.fail?.(rpc)) throw w.fail(rpc);
    if (rpc === 'MRTdke') {
      const s = [];
      s[21] = [Object.keys(apps).filter((id) => apps[id].acc === JSON.parse(calls[0])[2][3][0]).map((id) => [[id, 7]])];
      return new Map([[1, [[null, [null, s]]]]]);
    }
    return new Map(calls.map((c, i) => {
      const a = apps[JSON.parse(c)[5][0][0]];
      const link = (u) => u && [null, null, null, null, null, [null, null, u]];
      return [i + 1, a && [null, [null, null, [['An app'], { 69: [a.dev || '', [], a.acc], 70: [link(a.web), a.mail && [a.mail], null, null, [a.legal || '', [], ['1 Street\nIndia']]], 100: [link(a.pp)] }]]]];
    }));
  };
  return w;
}

test('who makes the apps that the panel follows, and the other apps of an account; what does not answer is left out', async () => {
  const list = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`com.example.n${i}`, { acc: `${100 + i}`, legal: `Number ${i}`, web: `https://n${i}.example` }]));
  const w = store({ ...list, 'com.example.other': { acc: '100', dev: 'By Its Name', pp: 'https://www.example.org/privacy', mail: 'x@mail.example.org' } });
  const followed = (r) => (globalThis.fetch = async (u) => (assert.match(String(u), /^https:\/\/raw\.githubusercontent\.com\/.*\/data\/dev-country\.json$/), r()));
  followed(() => Response.json({ v: 1, day: '2026-12-26', a: { ...Object.fromEntries(Object.keys(list).map((id) => [id, 'in'])), 'com.example.gone': '', 'no id': '' } }));
  const R = await makersOf(w.ask, ['100']);
  assert.deepEqual([R.length, R[0], R.at(-1)], [251, { id: 'com.example.n0', acc: '100', n: 'Number 0', w: ['n0.example'] }, { id: 'com.example.other', acc: '100', n: 'By Its Name', w: ['example.org'] }]);
  assert.deepEqual(w.asked, [['MRTdke', 1], ['Ws7gDc', 100], ['Ws7gDc', 100], ['Ws7gDc', 52]]);
  // the list does not come: the apps of the account
  logs.length = 0;
  followed(() => new Response('no', { status: 404 }));
  assert.deepEqual((await makersOf(w.ask, ['100'])).map((x) => x.id), ['com.example.n0', 'com.example.other']);
  assert.deepEqual(logs, ['who: list: HTTP 404']);
  // Google Play does not answer: nothing more is asked for. It wants a rest: all of it later
  w.asked.length = 0;
  w.fail = () => new Error('HTTP 500');
  assert.deepEqual([await makersOf(w.ask, ['100', '101']), w.asked.length], [[], 1]);
  w.fail = (rpc) => (rpc === 'Ws7gDc' ? Object.assign(new Error('HTTP 429'), { code: 'busy' }) : null);
  await assert.rejects(makersOf(w.ask, ['100']), /429/);
});

// ---- All of it. sites: { host: { path: text } }, lists: { host: [[id, name, website]] }, snap: { a payer: [apps] }
function net({ sites = {}, lists = {}, snap = {}, play = null, down = [] } = {}) {
  const asked = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    asked.push(u.hostname + u.pathname);
    if (down.includes(u.hostname)) throw new Error('down');
    if (u.hostname === 'adsapi.snapchat.com') {
      const q = JSON.parse(o.body).paying_advertiser_name;
      const L = Object.entries(snap).flatMap(([n, apps]) => (n.toLowerCase().includes(q) ? apps.map((a, i) => [n, a, i]) : []));
      return Response.json({ paging: {}, ad_previews: L.map(([n, a, i]) => ({ ad_preview: { id: `s${i}${a}`, paying_advertiser_name: n, status: 'ACTIVE', headline: 'Play now', type: 'VIDEO', impressions_total: 10, app_install_preview: { android_app_url: a } } })) });
    }
    if (u.pathname === '/sellers.json' && lists[u.hostname]) return Response.json({ version: '1.0', sellers: lists[u.hostname].map(([id, name, domain]) => ({ seller_id: id, seller_type: 'PUBLISHER', name, domain })) });
    const text = sites[u.hostname]?.[u.pathname];
    return text === undefined ? new Response('', { status: 404 }) : new Response(text);
  };
  return asked;
}
const [G1, G2, G3, G4] = ['1', '2', '3', '4'].map((x) => x.repeat(16));
const P = { t: 'Magic Album: Photos, Vault', dev: 'Maria', legal: 'Maria Example Person', web: 'https://magic-album.example/', pp: 'https://policy.example.net/privacy', mh: ['gmail.com', 'riverexample.com'], acc: '77' };
const WEB = {
  sites: {
    'magic-album.example': { '/': '<p>© 2026 Maria Example Person</p>', '/app-ads.txt': `google.com, pub-${G1}, DIRECT\ngoogle.com, pub-${G2}, DIRECT\nunity.com, 11, DIRECT\nunity.com, 12, DIRECT\npangleglobal.com, 21, DIRECT\nmintegral.com, 31, RESELLER` },
    'policy.example.net': { '/privacy': '<p>Lake Example Media Ltd controls your data.</p>' },
    'riverexample.com': { '/app-ads.txt': `google.com, pub-${G3}, DIRECT\nvungle.com, 41, DIRECT` },
  },
  lists: {
    'unity.com': [['11', 'First Fun Limited', 'firstfun.example'], ['12', 'Appvestor ApS', 'appvestor.example'], ['13', 'Hill Example Ltd', 'riverexample.com'], ['14', 'Nobody Asked Ltd', 'nobody.example']],
    'www.pangleglobal.com': [['21', 'Second Works', 'secondworks.example'], ['22', 'Fun Holding Example Ltd', 'www.firstfun.example']],
    'www.mintegral.com': [['31', 'Only A Reseller Ltd', 'reseller.example']],
    'vungle.com': [['41', 'River Example', '']],
  },
};
const W = { L: [{ pub: G1, name: 'FIRST FUN LTD', dom: 'firstfun.example' }, { pub: G2, name: '', conf: 1 }, { pub: G3, name: 'Third Example Works Inc.', dom: '' }] };
const NAMES = ['Maria Example Person', 'Maria'];
const said = (L) => L.map((x) => [x.n, x.by, x.at.join()]);

test('the names of other companies, the surest first', need, async () => {
  const w = world();
  const asked = net(WEB);
  const L = await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: W, s: null }, NAMES);
  assert.deepEqual(said(L), [
    ['Lake Example Media Ltd', 'page', ''],
    ['Hill Example Ltd', 'site', 'unity'], // (the website of the developer's e-mail address)
    ['FIRST FUN LTD', 'file', 'google,unity'],
    ['Fun Holding Example Ltd', 'file', 'google,unity'], // (the same website as that one)
    ['sunnyfield', 'word', ''], // (a word of its own tells as much as one account)
    ['River Example', 'file', 'vungle'], // (from riverexample.com too; as that list writes it)
    ['Third Example Works Inc.', 'file', 'google'],
    ['Second Works', 'file', 'pangle'],
  ]);
  // (no reseller, no ad partner, nobody whom the file does not name; the developer's own name was searched for already)
  assert.ok(!JSON.stringify(L).match(/Reseller|Appvestor|Nobody|Maria/));
  assert.ok(!asked.some((x) => /google\.com|gmail/.test(x)), asked.join());
  // nothing answers: nothing is found, and nothing breaks
  net({ down: ['magic-album.example', 'policy.example.net', 'riverexample.com', 'unity.com', 'www.pangleglobal.com', 'www.mintegral.com', 'vungle.com', 'www.inmobi.com', 'applovin.com', 'www.ironsrc.com', 'adsapi.snapchat.com'] });
  assert.deepEqual(said(await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: null, s: null }, NAMES)), [['riverexample', 'word', ''], ['sunnyfield', 'word', '']].sort((a, b) => b[0].localeCompare(a[0])));
  assert.deepEqual(await leadsOf(w.env, { id: ID, p: null }, NAMES), []);
});

test("who pays for the app's ads on Snapchat, and who advertises another app of the developer, come first", need, async () => {
  const w = world();
  net({ ...WEB, snap: { 'SECOND WORKS PTE. LTD.': ['com.sunnyfield.album', 'com.other.app'], 'First Fun Limited': ['com.other.app'] } });
  w.own.run("INSERT INTO apps (id, seen, due, v) VALUES ('com.sunnyfield.other', 1, 1, '{\"acc\":\"77\"}')");
  w.own.run("INSERT INTO cos (id, at, v) VALUES ('AR0000050', 1, '{\"n\":\"Kin Example Inc\"}'), ('k3', 1, '{\"n\":\"Of The List\"}')");
  w.own.run("INSERT INTO coads (co, app, at, v) VALUES ('AR0000050', 'com.sunnyfield.other', 1, '{}'), ('k3', 'com.sunnyfield.other', 1, '{}')");
  let ads = [];
  const L = await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: W, s: null }, NAMES, (x) => (ads = x));
  assert.deepEqual(said(L).slice(0, 3), [['Second Works', 'snap', 'pangle'], ['Kin Example Inc', 'kin', ''], ['Lake Example Media Ltd', 'page', '']]);
  assert.deepEqual(ads.map((x) => x.by), ['SECOND WORKS PTE. LTD.']);
  // known from the page of the app
  const again = await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: W, s: { ads: [{ by: 'Payer Example Ltd' }] } }, NAMES);
  assert.deepEqual(said(again)[0], ['Payer Example Ltd', 'snap', '']);
  // an ad for the app was seen while a company was looked into for another one: that company before all
  const put = (k, at, v) => w.own.run('INSERT INTO tried (k, at, v) VALUES (?, ?, ?)', k, at, JSON.stringify(v));
  put('seenexample', 5, { n: 'Seen Example Ltd', r: 'ads', apps: ['com.other.app', 'com.sunnyfield.album'] });
  put('secondworks', 6, { n: 'Second Works', r: 'ads', apps: ['com.sunnyfield.album'] });
  put('lakeexamplemedia', 7, { n: 'Lake Example Media Ltd', r: 'ads', apps: ['com.other.app', 'com.sunnyfield.albums'] });
  assert.deepEqual(said(await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: W, s: null }, NAMES)).slice(0, 4), [['Second Works', 'seen', 'pangle'], ['Seen Example Ltd', 'seen', ''], ['Kin Example Inc', 'kin', ''], ['Lake Example Media Ltd', 'page', '']]);
});

test('other developer accounts with the same website: their names, and who advertises their apps', need, async () => {
  const w = world();
  net(WEB);
  w.own.run("INSERT INTO cos (id, at, v) VALUES ('AR0000060', 1, '{\"n\":\"Their Maker Ltd\"}'), ('AR0000061', 1, '{\"n\":\"Its Own Maker Ltd\"}')");
  w.own.run("INSERT INTO coads (co, app, at, v) VALUES ('AR0000060', 'com.example.twin', 1, '{}'), ('AR0000061', 'com.example.sister', 1, '{}')");
  const x = (id, acc, n, ...d) => ({ id: `com.example.${id}`, acc, n, w: d });
  const R = [x('sister', '77', 'Maria Example Person', 'magic-album.example'), x('twin', '78', 'Peter Example Person', 'magic-album.example'), x('twin2', '79', 'Twin Example Ltd', 'riverexample.com'), x('twin3', '80', 'MARIA EXAMPLE PERSON', 'magic-album.example'), x('no', '81', 'Nobody Else Ltd', 'nobody.example')];
  const L = said(await leadsOf(w.env, { id: 'com.sunnyfield.album', p: P, w: W, s: null }, NAMES, undefined, R));
  // (after what the app itself names; a person with two accounts was searched for already)
  assert.deepEqual(L, [
    ['Its Own Maker Ltd', 'kin', ''],
    ['Their Maker Ltd', 'web', ''],
    ['Lake Example Media Ltd', 'page', ''],
    ['Hill Example Ltd', 'site', 'unity'],
    ['FIRST FUN LTD', 'file', 'google,unity'],
    ['Fun Holding Example Ltd', 'file', 'google,unity'],
    ['sunnyfield', 'word', ''],
    ['River Example', 'file', 'vungle'],
    ['Twin Example Ltd', 'twin', ''],
    ['Peter Example Person', 'twin', ''],
  ]);
});

test("a developer's name without the words that all companies have; at most ten names", need, async () => {
  const w = world();
  const L = Array.from({ length: 30 }, (_, i) => [`${100 + i}`, `Company ${'abcdefghijklmnopqrstuvwxyzabcd'[i]}${'mnopqrstuvwxyzabcdefghijklmnop'[i]}xample Ltd`, `c${i}.example`]);
  net({ sites: { 'example.org': { '/app-ads.txt': L.map(([id]) => `unity.com, ${id}, DIRECT`).join('\n') } }, lists: { 'unity.com': L } });
  const got = await leadsOf(w.env, { id: 'com.sunnyfield.album', p: { ...P, legal: 'Sunny Example Apps LLC', dev: 'Sunny Example Apps', web: 'https://example.org', pp: '', mh: [] }, w: null, s: null }, ['Sunny Example Apps LLC', 'Sunny Example Apps']);
  assert.equal(got.length, MOST);
  assert.deepEqual(said(got)[0], ['sunny example', 'own', '']);
  // (a website that many companies have tells nothing)
  net({ sites: { 'example.org': { '/app-ads.txt': '' } }, lists: { 'unity.com': L.map(([id, n]) => [id, n, 'example.org']) } });
  assert.deepEqual(said(await leadsOf(w.env, { id: 'com.sunnyfield.album', p: { ...P, web: 'https://example.org', pp: '', mh: [] }, w: null, s: null }, NAMES)), [['sunnyfield', 'word', '']]);
});

test("the app's own name: the part of its title that its package name has too, and it is not cut off by many accounts", need, async () => {
  const w = world();
  net({});
  const of = async (id, t, more = {}) => said(await leadsOf(w.env, { id, p: { ...P, web: '', pp: '', mh: [], t, ...more }, w: null, s: null }, NAMES)).map((x) => `${x[0]}, ${x[1]}`);
  assert.deepEqual(await of('com.drama.short.greenreels', 'Drama Short: Green Reels'), ['Green Reels, word']);
  assert.deepEqual(await of('com.wizzle.chat', 'Wizzle - Chat Now'), ['Wizzle, word']);
  // (general words alone, or a title that the package name does not have, are not asked for)
  assert.deepEqual(await of('com.abc.def', 'Photo Gallery: Album & Vault'), []);
  assert.deepEqual(await of('com.gallery.photos', 'Gallery'), []);
  assert.deepEqual(await of('com.maria.greenreels', 'Maria: Green Reels'), ['Green Reels, word']);
  // thirty accounts of one network each: its own name still comes before them
  const L = Array.from({ length: 30 }, (_, i) => [`${100 + i}`, `Company ${'abcdefghijklmnopqrstuvwxyzabcd'[i]}${'mnopqrstuvwxyzabcdefghijklmnop'[i]}xample Ltd`, `c${i}.example`]);
  net({ sites: { 'example.org': { '/app-ads.txt': L.map(([id]) => `unity.com, ${id}, DIRECT`).join('\n') } }, lists: { 'unity.com': L } });
  const got = await of('com.drama.short.greenreels', 'Drama Short: Green Reels', { web: 'https://example.org' });
  assert.deepEqual([got.length, got[0]], [MOST, 'Green Reels, word']);
});

test('for the line: what is kept of the app, and Google Play is asked for what was not kept before', need, async () => {
  const w = world();
  net({ ...WEB, snap: { 'Second Works': [ID] } });
  w.own.run('UPDATE ads SET v = ? WHERE id = ?', JSON.stringify({ id: ID, p: P, w: W, s: null }), ID);
  // (null: Google Play does not answer)
  const L = await leads(w.env, [ID], NAMES, NOW, null);
  assert.deepEqual(said(L)[0], ['Second Works', 'snap', 'pangle']);
  assert.ok(!L.some((x) => x.by === 'twin'));
  // (its ads there show on the page of the app)
  assert.deepEqual(JSON.parse(w.own.q('SELECT v FROM ads WHERE id = ?', ID)[0].v).s.ads.map((x) => x.by), ['Second Works']);
  // kept from before: asked once more. When Google Play asks for a rest, the line tries it later
  w.own.run('UPDATE ads SET v = ? WHERE id = ?', JSON.stringify({ id: ID, p: { ...P, mh: undefined }, w: W, s: null }), ID);
  await assert.rejects(leads(w.env, [ID], NAMES, NOW, async () => { throw new Error('busy'); }), /busy/);
  let n = 0;
  const ask = async () => (n++, new Map());
  assert.ok((await leads(w.env, [ID], NAMES, NOW, async () => ask)).length > 3);
  assert.ok(n > 0);
  // the other developer accounts: once for all apps of the developer, of which the first two count, each name once
  const TWO = 'com.example.second';
  const g = store({ [ID]: { acc: '77', web: P.web }, [TWO]: { acc: '77', web: 'https://second.example/' }, 'com.example.twin': { acc: '78', legal: 'Twin Example Ltd', web: 'http://second.example' } });
  w.open(TWO, { p: { ...P, web: 'https://second.example/' } });
  const { fetch: rest } = globalThis;
  globalThis.fetch = (u, o) => (String(u).endsWith('/dev-country.json') ? Response.json({ a: { 'com.example.twin': 'in' } }) : rest(u, o));
  const two = await leads(w.env, [ID, TWO, 'com.example.never.opened'], NAMES, NOW, async () => g.ask);
  assert.equal(new Set(two.map((x) => x.n)).size, two.length);
  assert.deepEqual([two.filter((x) => x.by === 'twin').map((x) => x.n), g.asked], [['Twin Example Ltd'], [['Ws7gDc', 1], ['MRTdke', 1], ['Ws7gDc', 3]]]);
});
