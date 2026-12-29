// The page (site/index.html): the details page's daily installs chart (history files, a failed load, its notes) and
// the "found" counts. The page's own code runs in a sandbox (node:vm, declarations taken from its script): no browser,
// no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { shardOf } from './market.mjs';
import { countryNames } from './play.mjs';
import { aboutOf, editOf, parseIssue } from './requests.mjs';

process.env.TZ = 'Asia/Kolkata'; // a viewer in India: the chart's days and notes are UTC

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const lines = /<body>[\s\S]*<script>([\s\S]*)<\/script>\s*<\/body>/.exec(html)[1].split('\n');
// One top-level declaration of the page's script (its lines start at column 0): a one-line const/let, or a function up
// to its closing line.
function decl(name) {
  const i = lines.findIndex((l) => l.startsWith(`const ${name}=`) || l.startsWith(`let ${name}=`) || new RegExp(`^(async )?function ${name}\\(`).test(l));
  assert.ok(i >= 0, `${name} not in the page`);
  return /^(async )?function .*\{$/.test(lines[i]) ? lines.slice(i, lines.indexOf('}', i) + 1).join('\n') : lines[i];
}
// The chart's whole part of the script: from the history cache to the end of dayMount.
const from = lines.findIndex((l) => l.startsWith('const HC='));
const chart = lines.slice(from, lines.indexOf('}', lines.findIndex((l) => l.startsWith('function dayMount('))) + 1).join('\n');

const sec = { clientWidth: 900, innerHTML: '', querySelector: () => null, contains: () => false };
const ctx = vm.createContext({ __el: (id) => (id === 'dsec' ? sec : null), getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }), document: { activeElement: null }, CSS: { escape: String }, fetch: null });
vm.runInContext(
  [
    "let V='v1',D={chk:0,gen:0,rules:{stableMinAgeDays:30}},A=[],RT={t:'gallery',s:'',app:''},ONCE=false,FROZEN=false,TI={topics:[]},prevSeen=null,chartW=0,MI=null;",
    'const $=id=>__el(id);',
    ...['own', 'mShard', 'esc', 'fmt', 'trim', 'sh', 'lc', 'MON', 'p2', 'uT', 'plural', 'DAY', 'ls', 'trk', 'tinfo', 'waitDaily', 'PRE_TXT', 'preChip', 'MTH', 'noChg', 'ask', 'loginOver', 'getJson', 'found', 'steady', 'badges'].map(decl),
    chart,
  ].join('\n'),
  ctx
);
const P = (code) => vm.runInContext(code, ctx);
const settle = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const DAY = 864e5;

test('page: shared steps of a history file come from "r"; older files are guessed with the shape of series.mjs spread()', () => {
  const hParse = P('hParse');
  const runs = (j) => Object.fromEntries(hParse({ id: 'x', d0: '2026-12-01', ...j }, 'x').run);
  // two 2-day steps in a row, of 100 and 101 installs: 50 50 | 50 51
  const v = [7, 50, 50, 50, 51, 9];
  assert.deepEqual(runs({ v, a: [1, 2, 3, 4], r: [[1, 2], [3, 2]] }), { 1: 2, 2: 2, 3: 2, 4: 2 });
  // without r the values cannot tell them apart...
  assert.deepEqual(runs({ v, a: [1, 2, 3, 4] }), { 1: 4, 2: 4, 3: 4, 4: 4 });
  // ...but shares more than 1 apart, or going down, are never one step (a share of 3000 then of 3005: two steps)
  assert.deepEqual(runs({ v: [3000, 3000, 3005, 3005, 51, 50], a: [0, 1, 2, 3, 4, 5] }), { 0: 2, 1: 2, 2: 2, 3: 2, 4: 1, 5: 1 });
  // the first measurement over 3 days, then a 2-day step at the same level: r gives the first measurement's length
  assert.equal(hParse({ id: 'x', d0: '2026-12-01', v: [40, 40, 41, 41, 41], a: [0, 1, 2, 3, 4], r: [[0, 3], [3, 2]] }, 'x').run.get(0), 3);
  // entries of r that cannot be right are left out (those days: the guess)
  assert.deepEqual(runs({ v: [10, 10, 10], a: [0, 1, 2], r: [[0, 1], [-1, 2], [2, 5], ['0', 2], [0.5, 2], null, 'x', [1]] }), { 0: 3, 1: 3, 2: 3 });
  // r for some steps only: the guess for the others, never into a step of r
  assert.deepEqual(runs({ v: [20, 20, 20, 20, 20], a: [0, 1, 2, 3, 4], r: [[2, 3]] }), { 0: 2, 1: 2, 2: 3, 3: 3, 4: 3 });
});

test('page: the first measurement and the step lengths shown in the numbers table follow "r"', () => {
  P("HRG='30';D={chk:Date.UTC(2026,11,6,12),gen:0,rules:{stableMinAgeDays:30}}");
  const h = P('hParse')({ id: 'x', d0: '2026-12-01', v: [40, 40, 41, 41, 41, 300], a: [0, 1, 2, 3, 4], r: [[0, 3], [3, 2]], since: Date.UTC(2026, 10, 28), upd: Date.UTC(2026, 11, 6, 6) }, 'x');
  const rows = text(P('hPart')({ id: 'x', gone: null }, h, 900, false).h.split('<tbody>')[1]);
  assert.match(rows, /^Sun 6 Dec 2026 300 Sat 5 Dec 2026 41 average of 2 days Fri 4 Dec 2026 41 average of 2 days Thu /);
  assert.match(rows, /Thu 3 Dec 2026 41 average of 3 days first measurement \(may hold more than one day\) Wed 2 Dec 2026 40 average of 3 days first measurement \(may hold more than one day\) Tue 1 Dec 2026 40 average of 3 days first measurement/);
});

test('page: a history file that fails to load is said so and tried again when the app is opened again, never by itself', async () => {
  const id = 'ok.app';
  const good = JSON.stringify({ [id]: { id, d0: '2026-12-01', v: [5, 6, 7], since: Date.UTC(2026, 11, 1), upd: Date.UTC(2026, 11, 3, 6) } });
  const calls = [];
  let answer;
  ctx.fetch = async (url) => {
    calls.push(String(url));
    return calls.length > 20 ? new Promise(() => {}) : answer(); // (a page that loads again by itself stops here)
  };
  P(`RT={t:'gallery',s:'',app:'${id}'};A=[{id:'${id}',spark:[],gone:null}];D={chk:Date.UTC(2026,11,3,12),gen:0,rules:{stableMinAgeDays:30}};V='v1'`);
  const failing = { 'HTTP 500': () => new Response('busy', { status: 500 }), offline: () => Promise.reject(new TypeError('Failed to fetch')), 'not JSON': () => new Response('<html>', { status: 200 }) };
  for (const [what, fail] of Object.entries(failing)) {
    P('HC.clear()');
    calls.length = 0;
    answer = fail;
    P('dayMount()');
    await settle();
    assert.equal(calls.length, 1, what);
    assert.match(text(sec.innerHTML), /Could not load the daily history\. Open the app again or reload the page to try again\./, what);
    assert.doesNotMatch(sec.innerHTML, /not available/, what);
    // drawn again (another width or range): not loaded again
    P('dayMount()');
    await settle();
    assert.equal(calls.length, 1, what);
    // opened again: loaded again, and drawn
    answer = () => new Response(good, { status: 200 });
    P(`hRetry('${id}');dayMount()`);
    await settle();
    assert.equal(calls.length, 2, what);
    assert.match(sec.innerHTML, /id="hc"/, what);
    P(`hRetry('${id}');dayMount()`);
    await settle();
    assert.equal(calls.length, 2, what);
  }
  // no file (404), or one the page cannot use: "not available yet", kept (no new request when opened again)
  const none = { 404: () => new Response('not found', { status: 404 }), 'another app': () => new Response(JSON.stringify({ [id]: { id: 'other.app', d0: '2026-12-01', v: [1] } }), { status: 200 }) };
  for (const [what, ans] of Object.entries(none)) {
    P('HC.clear()');
    calls.length = 0;
    answer = ans;
    P('dayMount()');
    await settle();
    assert.equal(text(sec.innerHTML).split('. ').at(-1), 'Daily history is not available for this app yet; the chart fills in after a few days of data.', what);
    P(`hRetry('${id}');dayMount()`);
    await settle();
    assert.equal(calls.length, 1, what);
  }
  // the file holds many apps; this one is not in it: "not available yet"
  const shared = `h/${shardOf(id, 512)}.json?v=v1`;
  for (const [list, want] of [[{ 'other.app': { d0: '2026-12-01', v: [1] }, ...JSON.parse(good) }, /id="hc"/], [{ 'other.app': { d0: '2026-12-01', v: [1] } }, /not available for this app yet/]]) {
    P(`HC.clear();A=[{id:'${id}',spark:[],gone:null}]`);
    calls.length = 0;
    answer = () => new Response(JSON.stringify(list), { status: 200 });
    P('dayMount()');
    await settle();
    assert.deepEqual(calls, [shared]);
    assert.match(sec.innerHTML, want);
  }
  // a lasting failure: one request each time the app is opened
  P('HC.clear()');
  calls.length = 0;
  answer = () => new Response('busy', { status: 503 });
  for (let i = 0; i < 3; i++) {
    P(`hRetry('${id}');dayMount()`);
    await settle(30);
  }
  assert.equal(calls.length, 3);
});

test('page: apps no longer on Google Play are never told the chart fills in; the stall note and the card give its time in UTC', () => {
  const sparkPart = P('sparkPart');
  const hPart = P('hPart');
  const hParse = P('hParse');
  const removed = { id: 'g', spark: [], gone: { at: 1, sure: true } };
  P("ONCE=false;FROZEN=false;HRG='30'");
  assert.equal(text(sparkPart(removed, 900, true).h), 'Daily history is not available for this app.');
  assert.equal(text(sparkPart({ ...removed, gone: null }, 900, true).h), 'Daily history is not available for this app yet; the chart fills in after a few days of data.');
  assert.equal(text(sparkPart(removed, 900, 'err').h), 'Could not load the daily history. Open the app again or reload the page to try again.');
  // a one-time topic: one look before it went missing
  P('ONCE=true');
  assert.equal(text(sparkPart(removed, 900).h), 'Too few looks for a chart before it went missing.');
  P('ONCE=false');
  // a removed app with 5 days of history
  const end = Date.UTC(2026, 11, 17);
  P(`D={chk:${end + 2 * DAY},gen:0,rules:{stableMinAgeDays:30}}`);
  const h5 = hParse({ id: 'g', d0: '2026-12-13', v: [40, 43, 45, 41, 44], since: end - 4.5 * DAY, upd: end + 6 * 36e5 }, 'g');
  const n5 = text(hPart(removed, h5, 900, false).h.split('<details')[0]);
  assert.match(n5, /5 days of data before it went missing\./);
  assert.doesNotMatch(n5, /fill/);
  // a live app whose count has not changed for 4.6 days, last at 20:00 UTC on 14 Dec (01:30 on 15 Dec in India)
  const upd = Date.UTC(2026, 11, 14, 20);
  P(`D={chk:${upd + 4.6 * DAY},gen:0,rules:{stableMinAgeDays:30}}`);
  const hs = hParse({ id: 's', d0: '2026-11-01', v: Array.from({ length: 44 }, (_, i) => 2000 + i), since: Date.UTC(2026, 10, 1), upd }, 's');
  const out = text(hPart({ id: 's', gone: null }, hs, 900, false).h);
  assert.match(out, /No count update from Google since 14 Dec, 20:00 UTC: the days after it have no bars\./);
  assert.match(out, /Tue 15 Dec 2026 No count update from Google Mon 14 Dec 2026 2,043/);
  // the card above the chart (and the list's tooltip) give the same time, also in UTC
  assert.equal(P('noChg')({ stall: true, da: upd }), "No change in Google's install count since 14 Dec, 20:00 UTC.");
  assert.equal(P('noChg')({ stall: false, da: null }), "No change in Google's install count for over 2 days.");
});

test('page: apps gone from Google Play are not "found" and get no "New since your last visit" badge (as topics.json)', () => {
  const found = P('found');
  const badges = P('badges');
  const istDay = P('istDay');
  const t = Date.UTC(2026, 11, 19, 6);
  const live = { id: 'a', fd: t, base: false, gone: null };
  const gone = { ...live, id: 'b', gone: { at: t + 36e5, sure: false } };
  for (const k of ['today', '7d']) {
    assert.equal(found(live, k, istDay(t)), true, k);
    assert.equal(found(gone, k, istDay(t)), false, k);
  }
  P(`prevSeen=${t - DAY}`);
  assert.match(badges(live, {}), /New since your last visit/);
  assert.equal(badges(gone, {}), '');
});

// ---- Store listing (site/l/<appId>.json): its part of the script in a sandbox of its own, with a stand-in for the
// section element.
const lsec = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };
const lctx = vm.createContext({ __el: (id) => (id === 'lsec' ? lsec : null), document: { activeElement: null }, CSS: { escape: String }, fetch: null });
const lFrom = lines.findIndex((l) => l.startsWith('const LC='));
vm.runInContext(
  [
    "let V='v1',A=[],RT={t:'gallery',s:'',app:''},cur='',ONCE=false,TI={topics:[]},now=0;const xLst=()=>{now++};",
    'const $=id=>__el(id);',
    ...['esc', 'fmt', 'flag', 'own', 'CN', 'MON', 'ask', 'loginOver', 'getJson', 'cty', 'trk', 'tinfo', 'waitDaily'].map(decl),
    lines.slice(lFrom, lines.indexOf('}', lines.findIndex((l) => l.startsWith('function lstMount('))) + 1).join('\n'),
  ].join('\n'),
  lctx
);
const L = (code) => vm.runInContext(code, lctx);
// Values made in the sandbox, as plain values of this side (for deepEqual), and a section's text with its characters.
const J = (x) => JSON.parse(JSON.stringify(x));
const ltext = (h) => text(h).replace(/&#(\d+);/g, (_, c) => String.fromCharCode(+c));
const VA = '0000000a';
const VB = '0000000b';
// A listing file as scripts/listing.mjs writes it (made-up texts): main listing, a custom listing A in the US with a
// promo video, India on the main listing, not available in Vietnam, one change.
const lfile = () => ({
  id: 'x.app', d: '2026-12-20', main: VA, dl: 'en-US', dlt: null, dls: null, next: '2026-12-27',
  V: {
    [VA]: { t: 'Main title', s: 'Main short', dn: 1200, ic: 'icA', fg: 'fgA', vd: null, sh: [['pA1', 1080, 1920], ['pA2', 1080, 1920]], loc: 'en-US', mt: null },
    [VB]: { t: 'US title', s: 'US short', dn: 1300, ic: 'icB', fg: 'fgB', vd: 'dQw4w9WgXcQ', sh: [['pB/1_x-y', 1080, 1920]], loc: 'en-US', mt: null },
  },
  C: [
    { c: 'zz', d: '2026-12-20', lid: '0', v: VA, since: '2026-12-20', k: 'M', f: [] },
    { c: 'us', d: '2026-12-20', lid: '4835811561981824533', v: VB, since: '2026-12-18', k: 'A', f: ['t', 'ic', 'sh', 'vd'] },
    { c: 'in', d: '2026-12-20', lid: '0', v: VA, since: '2026-12-20', k: 'M', f: [] },
    { c: 'vn', d: '2026-12-20', na: 1 },
  ],
  H: [{ d: '2026-12-18', cs: ['us'], k: 'A', f: ['t', 'ic', 'lid'], a: VA, b: VB, n: [2, 1] }],
  S: ['Custom store listings in 1 of 2 checked countries: United States. The other 1 show the main listing.'],
});
const app = { id: 'x.app', gone: null };
const lSec = (j, o = {}) => L('lstSec')(app, { ver: 'v1', l: L('lParse')(j, 'x.app'), err: false }, o);

test('page: a store listing file is checked field by field; what does not pass is left out', () => {
  const lParse = L('lParse');
  assert.equal(lParse(lfile(), 'other.app'), null); // another app's file
  for (const bad of [null, [], 'x', { ...lfile(), C: [] }, { ...lfile(), C: 'x' }]) assert.equal(lParse(bad, 'x.app'), null);
  const j = lfile();
  j.V.XYZ12345 = j.V[VA]; // not a variant id
  j.V['0000000c'] = { t: 'x'.repeat(500), s: 7, dn: '12', ic: 'https://evil.example/x', fg: '../up', vd: 'javascript:', sh: [['ok/p_1-2', '1080', 1920], ['bad path', 1, 1], ['q', 0, 5], ['r', 3e4, 10], 'x', ['s', 1080, 1920]], loc: 'en US', mt: '<b>' };
  j.V['0000000d'] = { t: '', dn: -1, sh: 'x', mt: 'und' };
  j.V['0000000e'] = { t: 'T', dn: 1.5, sh: [], mt: 'Hindi', vd: 'dQw4w9WgXcQx' };
  j.C.push({ c: 'US', v: VA }, { c: 'usa', v: VA }, { c: 'us', v: VA, k: 'M' }, { c: '__proto__', v: VA }, { c: 'gb', v: 'XYZ12345' }, { c: 'de', v: 'ffffffff' }, 'x', null);
  j.C.push({ c: 'jp', v: '0000000c', lid: 123, k: 'a', f: ['t', 'x', 'ic', '__proto__'], since: 'yesterday', d: '2026-13-01' }, { c: 'kr', v: '0000000d', k: '<b>', f: 'all' });
  j.H.push({ d: '20 Dec', cs: ['us'], f: ['t'] }, { d: '2026-12-10', cs: ['US', 'zz', 'zz'], k: 'M', f: ['ic', 'y'], a: 'ffffffff', b: VB, n: ['1', 2000] }, { d: '2026-12-09', cs: ['in'], f: [] });
  j.S = [1, '', '  ', 'ok', 'y'.repeat(700)];
  Object.assign(j, { dl: 'en US', dlt: 5, next: 'soon' });
  const l = J(lParse(j, 'x.app'));
  assert.deepEqual(Object.keys(l.V).sort(), [VA, VB, '0000000c', '0000000d', '0000000e']);
  assert.deepEqual(l.V['0000000c'], { t: 'x'.repeat(200), s: null, dn: null, ic: null, fg: null, vd: null, sh: [['ok/p_1-2', 0, 0], ['q', 0, 0], ['r', 0, 0], ['s', 1080, 1920]], loc: null, mt: null });
  assert.deepEqual([l.V['0000000d'].t, l.V['0000000d'].dn, l.V['0000000d'].sh, l.V['0000000d'].mt], ['', null, [], 'und']);
  assert.deepEqual([l.V['0000000e'].dn, l.V['0000000e'].mt, l.V['0000000e'].vd], [null, 'Hindi', null]);
  // countries: two small letters or zz, once each, and only rows of a known variant (or not available)
  assert.deepEqual(l.C.map((r) => r.c), ['zz', 'us', 'in', 'vn', 'jp', 'kr']);
  assert.deepEqual(l.C[3], { c: 'vn', d: '2026-12-20', na: 1 });
  assert.deepEqual(l.C[4], { c: 'jp', d: null, lid: null, v: '0000000c', since: null, k: '?', f: ['t', 'ic'] });
  assert.deepEqual([l.C[5].k, l.C[5].f], ['?', null]);
  // changes: a real day, checked countries (once each), known fields, variants of the file, counts 0 to 1000
  assert.deepEqual(l.H, [lfile().H[0], { d: '2026-12-10', cs: ['zz'], k: 'M', f: ['ic'], a: null, b: VB, n: [null, null] }]);
  assert.deepEqual(l.S, ['ok', 'y'.repeat(600)]);
  assert.deepEqual([l.d, l.main, l.dl, l.dlt, l.dls, l.next], ['2026-12-20', VA, null, null, null, null]);
});

test('page: listing texts are escaped; pictures come only from Google Play\'s image host, the video is a YouTube link (never a frame)', () => {
  const j = lfile();
  j.V[VA].t = '<img src=x onerror=alert(1)>';
  j.V[VA].s = '"quoted" & <b>bold</b>';
  j.S = ['United States: new title "<script>x</script>"', 'A sentence without a lead'];
  L("LST={id:'x.app',c:'',g:''};cur=''");
  const h = lSec(j);
  assert.doesNotMatch(h, /<img src=x|<script|<b>bold/);
  assert.match(h, /&#60;img src=x onerror=alert\(1\)&#62;/);
  assert.match(h, /&#34;quoted&#34; &#38; &#60;b&#62;bold&#60;\/b&#62;/);
  assert.match(h, /<li><b>United States:<\/b> new title &#34;&#60;script&#62;x&#60;\/script&#62;&#34;<\/li><li>A sentence without a lead<\/li>/);
  const imgs = (x) => [...x.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  const check = (x) => {
    for (const tag of x.match(/<[a-z][^>]*>/g)) assert.doesNotMatch(tag, /\son[a-z]+=/i, tag); // no inline handlers
    for (const i of imgs(x)) {
      assert.match(i, /^<img src="https:\/\/play-lh\.googleusercontent\.com\/[A-Za-z0-9_\-/]+=(s128|w640|h400|s64)-rw" alt="[^"]*" width="\d+" height="\d+" loading="lazy" decoding="async" referrerpolicy="no-referrer">$/, i);
    }
    assert.doesNotMatch(x, /<iframe|<script|<object|<embed/);
  };
  check(h);
  // a screenshot is a button that says its name, so its picture has none of its own
  assert.deepEqual(imgs(h).map((i) => /alt="([^"]*)"/.exec(i)[1]), ['App icon', 'Feature graphic', '', '', 'Icon before', 'Icon after']);
  assert.deepEqual([...h.matchAll(/<button type="button" class="lsb" data-ls="(\d+)" aria-label="([^"]+)"><img [^>]*alt=""/g)].map((m) => m[1] + ' ' + m[2]), ['0 Screenshot 1: open it big', '1 Screenshot 2: open it big']);
  assert.match(h, /<button type="button" class="lfg" aria-label="Feature graphic: open it big"><img /);
  assert.match(h, /src="https:\/\/play-lh\.googleusercontent\.com\/icA=s128-rw" alt="App icon" width="64" height="64"/);
  assert.match(h, /src="https:\/\/play-lh\.googleusercontent\.com\/fgA=w640-rw" alt="Feature graphic" width="1024" height="500"/);
  assert.match(h, /src="https:\/\/play-lh\.googleusercontent\.com\/pA1=h400-rw" alt="" width="1080" height="1920"/);
  assert.doesNotMatch(h, /youtube/);
  // the US listing: its promo video is a link (a click plays it in the panel, a new tab opens YouTube)
  L("LST.c='us'");
  const us = lSec(j, { hist: true });
  check(us);
  assert.match(us, /<a class="lfg" href="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ" target="_blank" rel="noopener noreferrer" aria-label="Play the promo video"><img src="https:\/\/play-lh\.googleusercontent\.com\/fgB=w640-rw"/);
  assert.match(us, /src="https:\/\/play-lh\.googleusercontent\.com\/pB\/1_x-y=h400-rw"/);
  // the change list: icon before and after
  assert.match(us, /icA=s64-rw" alt="Icon before"[^]*icB=s64-rw" alt="Icon after"/);
  // a screenshot of unknown size gets the usual phone size (the strip keeps its width while pictures load)
  j.V[VA].sh = [['pA1', 0, 0]];
  L("LST.c=''");
  assert.match(lSec(j), /pA1=h400-rw" alt="" width="1080" height="1920"/);
});

test('page: the listing card says what kind of listing it is, its language and what differs from the main listing', () => {
  const j = lfile();
  L("LST={id:'x.app',c:'',g:''};cur=''");
  const card = (c) => {
    L(`LST.c='${c}'`);
    return ltext(lSec(j).split('<div class="lcd">')[1].split('<div class="lmd">')[0]);
  };
  assert.equal(card(''), 'Main title Main short Main listing English (United States) seen since 20 Dec description: 1,200 characters What Google Play shows in every country without a listing of its own. Feature graphic');
  assert.equal(card('in'), 'Main title Main short Main listing English (United States) seen since 20 Dec description: 1,200 characters Same as the main listing Feature graphic');
  assert.equal(card('us'), 'US title US short Custom listing A English (United States) seen since 18 Dec description: 1,300 characters Differs from main: Title Icon Screenshots Video Feature graphic · promo video');
  j.C[1].f = [];
  assert.match(card('us'), /No visible difference from the main listing\./);
  j.C[1].f = null;
  assert.match(card('us'), /No checked country shows the main listing: nothing to compare with\./);
  // All countries says the same for that row
  L("LST.c='us'");
  assert.match(ltext(lSec(j)), /Custom A English \(United States\) No main listing to compare/);
  // Google's translation of a main listing in another language, with its own title and short description
  L("LST.c=''");
  Object.assign(j, { dl: 'ja-JP', dlt: 'Nihon title', dls: 'Nihon short' });
  j.V[VA].mt = 'ja-JP';
  const ja = lSec(j);
  assert.match(ltext(ja), /Main listing Google's translation from Japanese \(Japan\) seen since/);
  // Google translated the short description, not the title: the title is in the default language
  assert.match(ja, /<p class="lt1" lang="ja-JP" dir="auto">Main title<\/p><p class="ls1" lang="en-US" dir="auto">Main short<\/p>/);
  assert.match(ja, /<p class="lor"><span class="mut">In Japanese \(Japan\):<\/span> <span lang="ja-JP" dir="auto"><b>Nihon title<\/b> · Nihon short<\/span><\/p>/);
  assert.match(ltext(ja), /^Store listing Custom listing in 1 of 2 countries Checked 20 Dec · next full check 27 Dec · default language Japanese \(Japan\) /);
  j.V[VA].mt = 'und';
  assert.match(ltext(lSec(j)), /Google's translation from an unknown language/);
  assert.match(lSec(j), /<p class="lt1" lang="und" dir="auto">/);
  // a source language Google named without a code: not known (never marked as English)
  j.V[VA].mt = 'Hindi';
  assert.match(lSec(j), /<p class="lt1" lang="" dir="auto">Main title<\/p><p class="ls1" lang="en-US" dir="auto">/);
  // a removed app: its last known listing, no next check
  const gone = text(L('lstSec')({ id: 'x.app', gone: { at: 1 } }, { ver: 'v1', l: L('lParse')(lfile(), 'x.app'), err: false }, {}));
  assert.match(gone, /^Store listing Custom listing in 1 of 2 countries Last known listing · Checked 20 Dec · default language English \(United States\) /);
  assert.doesNotMatch(gone, /next full check/);
  // the countries' check days: from the oldest to the newest; the change list is dated by the day first seen
  const old = lfile();
  old.C[2].d = '2026-12-13';
  const two = ltext(lSec(old));
  assert.match(two, /^Store listing Custom listing in 1 of 2 countries Checked 13 Dec – 20 Dec · next full check 27 Dec /);
  assert.match(two, /Listing changes \(1, by the day first seen\)/);
});

test('page: a screenshot\'s focus ring is drawn inside it (the sides of the strip fade out when it scrolls)', () => {
  assert.match(html, /\.lsb:focus-visible\{outline-offset:-3px\}/);
  assert.match(html, /\.lsh\.fl\{-webkit-mask-image:/);
});

test('page: screenshot groups (Phone, Large screen, Watch) from the one list Google Play gives', () => {
  const lGroups = L('lGroups');
  const g = (sh) => lGroups(sh).map((x) => x.k + x.s.length).join(' ');
  const n = (k, w, h) => Array.from({ length: k }, (_, i) => [`p${w}x${h}_${i}`, w, h]);
  assert.equal(g([]), '');
  assert.equal(g(n(5, 1080, 1920)), 'p5');
  // up to 8 (not counting square ones at the end) are all phone screenshots, whatever their shape
  assert.equal(g([...n(3, 1080, 1920), ...n(4, 1920, 1080)]), 'p7');
  // a wide first picture (a banner), 7 phone ones, then 16 large-screen ones in two shapes
  assert.equal(g([...n(1, 1280, 1024), ...n(7, 1080, 1920), ...n(1, 1440, 1036), ...n(7, 1080, 1490), ...n(1, 1440, 1036), ...n(7, 1080, 1490)]), 'p8 l16');
  // square ones at the end: Watch
  assert.equal(g([...n(5, 1080, 1920), ...n(4, 384, 384)]), 'p5 w4');
  assert.equal(g([...n(8, 1080, 2340), ...n(12, 2560, 1600), ...n(3, 450, 450)]), 'p8 l12 w3');
  // the shape changes after the 3rd: phone ends there
  assert.equal(g([...n(3, 1080, 1920), ...n(10, 1920, 1200)]), 'p3 l10');
  // all of one shape: 8 phone, the rest large screen (at most 8 a device type)
  assert.equal(g(n(21, 1080, 1920)), 'p8 l13');
  // sizes not known: never a new group by shape
  assert.equal(g([...n(9, 0, 0)]), 'p8 l1');
  // only square ones: all phone
  assert.equal(g(n(3, 512, 512)), 'p3');
});

test('page: the listing status chip and which country is shown first', () => {
  const lStat = (x) => J(L('lStat')(x));
  const lSel = L('lSel');
  const l = L('lParse')(lfile(), 'x.app');
  assert.deepEqual(lStat(l), ['cu', 'Custom listing in 1 of 2 countries']);
  const j = lfile();
  // one custom listing in two countries: one listing
  j.C.push({ c: 'br', v: VB, k: 'A', f: [] });
  assert.deepEqual(lStat(L('lParse')(j, 'x.app')), ['cu', 'Custom listing in 2 of 3 countries']);
  j.C.push({ c: 'mx', v: VB, k: 'B', f: [] });
  assert.deepEqual(lStat(L('lParse')(j, 'x.app')), ['cu', 'Custom listings in 3 of 4 countries']);
  // listings whose id could not be read count one each
  assert.deepEqual(lStat(L('lParse')({ ...lfile(), C: [...lfile().C, { c: 'br', v: VB, k: '?', f: [] }, { c: 'mx', v: VB, k: '?', f: [] }] }, 'x.app')), ['cu', 'Custom listings in 3 of 4 countries']);
  j.C = lfile().C.filter((r) => r.c !== 'us');
  assert.deepEqual(lStat(L('lParse')(j, 'x.app')), ['ok', 'Same listing in 1 country']);
  // before the first check of every country: the US only (daily); "Main listing only so far" before any country
  assert.deepEqual(lStat(L('lParse')({ ...lfile(), next: null, C: lfile().C.slice(0, 2) }, 'x.app')), ['wt', 'US only so far']);
  // an app gone from Google Play: no more checks, so not "so far"
  assert.deepEqual(J(L('lStat')(L('lParse')({ ...lfile(), next: null, C: lfile().C.slice(0, 2) }, 'x.app'), { gone: { at: 1 } })), ['cu', 'Custom listing in 1 of 1 country']);
  assert.deepEqual(lStat(L('lParse')({ ...lfile(), C: lfile().C.slice(0, 1) }, 'x.app')), ['wt', 'Main listing only so far']);
  assert.deepEqual(lStat(L('lParse')({ ...lfile(), C: [lfile().C[0], lfile().C[3]] }, 'x.app')), ['na', 'Not available in the checked countries']);
  // shown first: the chosen chip, else the list's chosen country when checked, else Main, else the first country that
  // shows the main listing, else the US
  const sel = (c, cty, ll = l) => {
    L(`LST={id:'x.app',c:'${c}',g:''};cur='${cty}'`);
    return lSel(ll)?.c;
  };
  assert.equal(sel('', ''), 'zz');
  assert.equal(sel('', 'us'), 'us');
  assert.equal(sel('', 'vn'), 'zz'); // not available there
  assert.equal(sel('', 'jp'), 'zz'); // not checked
  assert.equal(sel('in', 'us'), 'in');
  assert.equal(sel('vn', ''), 'zz');
  // no Main (the page without a country is the US page, so the page file leaves it out when it is not the main
  // listing): the first country that shows the main listing
  const noMain = L('lParse')({ ...lfile(), C: lfile().C.slice(1) }, 'x.app');
  assert.equal(sel('', '', noMain), 'in');
  assert.equal(sel('', 'us', noMain), 'us');
  // no country shows the main listing: the US
  const allCustom = lfile();
  allCustom.C = allCustom.C.slice(1).map((r) => (r.c === 'in' ? { ...r, lid: '77', v: VB, k: 'B', f: null } : r));
  allCustom.main = null;
  assert.equal(sel('', '', L('lParse')(allCustom, 'x.app')), 'us');
  // the US even when it is not the first row
  allCustom.C = [allCustom.C[1], allCustom.C[0], allCustom.C[2]];
  assert.deepEqual(allCustom.C.map((r) => r.c), ['in', 'us', 'vn']);
  assert.equal(sel('', '', L('lParse')(allCustom, 'x.app')), 'us');
  assert.equal(sel('', '', L('lParse')({ ...lfile(), C: lfile().C.slice(2) }, 'x.app')), 'in');
  assert.equal(sel('', '', L('lParse')({ ...lfile(), C: lfile().C.slice(3) }, 'x.app')), undefined);
  assert.match(text(L('lstSec')(app, { ver: 'v1', l: L('lParse')({ ...lfile(), C: lfile().C.slice(3) }, 'x.app'), err: false }, {})), /Not available in the checked countries\. All countries/);
  L("LST={id:'x.app',c:'',g:''};cur=''");
});

test('page: the store listing loads once per data version (one-time topics too); no file, or a small app = as Google Play shows it now; other failures = said so and tried again when the app is opened again', async () => {
  const id = 'x.app';
  const calls = [];
  let answer;
  lctx.fetch = async (url) => {
    calls.push(String(url));
    return calls.length > 20 ? new Promise(() => {}) : answer();
  };
  const good = () => new Response(JSON.stringify(lfile()), { status: 200 });
  L(`RT={t:'short-drama',s:'',app:'${id}'};A=[{id:'${id}',gone:null}];V='v1';ONCE=true;LC.clear();LST={id:'',c:'',g:''};cur=''`);
  answer = good;
  L('lstMount()');
  assert.equal(text(lsec.innerHTML), 'Store listing Loading the store listing…');
  await settle();
  assert.deepEqual(calls, ['l/x.app.json?v=v1']);
  assert.match(text(lsec.innerHTML), /^Store listing Custom listing in 1 of 2 countries /);
  // drawn again (a country chosen): not loaded again; the country stays chosen when the whole page is drawn again
  L("LST.c='us';lstMount()");
  L('lstMount()');
  await settle();
  assert.equal(calls.length, 1);
  assert.match(lsec.innerHTML, /data-lc="us" aria-pressed="true"/);
  // open details and keyboard focus stay as they were
  const focused = [];
  lsec.querySelector = (q) => (q === '#l-all' ? { open: true } : q === 'button[data-lc="us"]' ? { focus: (o) => focused.push(o) } : null);
  lsec.contains = () => true;
  lctx.document.activeElement = { dataset: { lc: 'us' } };
  L('lstMount()');
  assert.match(lsec.innerHTML, /<details class="tv" id="l-all" open>/);
  assert.deepEqual(JSON.parse(JSON.stringify(focused)), [{ preventScroll: true }]);
  Object.assign(lsec, { querySelector: () => null, contains: () => false });
  lctx.document.activeElement = null;
  // the open state the whole page had before it was drawn again
  L('lstMount({all:false,hist:true})');
  assert.match(lsec.innerHTML, /<details class="tv" id="l-hist" open>/);
  assert.doesNotMatch(lsec.innerHTML, /id="l-all" open/);
  // newer data: loaded again with its version; the listing already shown stays until the new one arrives
  L("V='v2';lstMount()");
  assert.match(text(lsec.innerHTML), /Custom listing in 1 of 2 countries/);
  await settle();
  assert.deepEqual(calls.slice(1), ['l/x.app.json?v=v2']);
  // a failure with a listing already shown (newer data that cannot be loaded): the listing stays
  answer = () => new Response('busy', { status: 503 });
  L("V='v3';lstMount()");
  await settle();
  assert.match(text(lsec.innerHTML), /Custom listing in 1 of 2 countries/);
  const failing = { 'HTTP 500': () => new Response('busy', { status: 500 }), offline: () => Promise.reject(new TypeError('Failed to fetch')), 'not JSON': () => new Response('<html>', { status: 200 }) };
  for (const [what, fail] of Object.entries(failing)) {
    L('LC.clear()');
    calls.length = 0;
    answer = fail;
    L('lstMount()');
    await settle();
    assert.equal(calls.length, 1, what);
    assert.equal(text(lsec.innerHTML), 'Store listing Could not load the store listing. Open the app again or reload the page to try again.', what);
    L('lstMount()');
    await settle();
    assert.equal(calls.length, 1, what);
    // opened again: loaded again
    answer = good;
    L(`lRetry('${id}');lstMount()`);
    await settle();
    assert.equal(calls.length, 2, what);
    assert.match(text(lsec.innerHTML), /Custom listing in 1 of 2 countries/, what);
  }
  // no file (404), another app's file, one without countries: the listing as Google Play shows it now (xLst), no new request of the file
  const none = { 404: () => new Response('not found', { status: 404 }), 'another app': () => new Response(JSON.stringify({ ...lfile(), id: 'other.app' }), { status: 200 }), 'no country': () => new Response(JSON.stringify({ ...lfile(), C: [] }), { status: 200 }) };
  for (const [what, ans] of Object.entries(none)) {
    L('LC.clear();now=0');
    calls.length = 0;
    answer = ans;
    L('lstMount()');
    assert.equal(L('now'), 0, what);
    await settle();
    assert.deepEqual([calls.length, L('now')], [1, 1], what);
    L(`lRetry('${id}');lstMount()`);
    await settle();
    assert.deepEqual([calls.length, L('now')], [1, 2], what);
  }
  // newer data: its file is looked for again
  L("V='v4';lstMount()");
  await settle();
  assert.deepEqual([calls.length, L('now')], [2, 3]);
  // a small app has none: nothing is asked for
  L(`LC.clear();now=0;A=[{id:'${id}',gone:null,small:true}];lstMount()`);
  await settle();
  assert.deepEqual([calls.length, L('now')], [2, 1]);
  L('TI={topics:[]}');
  // another app's page: its own country and group
  L(`A.push({id:'y.app',gone:null});RT.app='y.app';LST.c='us';LST.g='l';LC.clear()`);
  answer = good;
  L('lstMount()');
  assert.deepEqual(J(L('[LST.id,LST.c,LST.g]')), ['y.app', '', '']);
  await settle();
  L("ONCE=false;RT.app=''");
});

test('page: when the file replaces the loading text above the reader, what they read stays in place (with or without the browser\'s scroll anchoring)', async () => {
  const id = 'x.app';
  const next = { top: 300 };
  const top = { sec: 100 };
  const scrolls = [];
  // how far what follows the section moves when the file is drawn: 500 without scroll anchoring, or with it when the
  // top of the window is inside the loading text (the anchor that is replaced); 0 where the browser kept the place
  let moved = 500;
  // the section with its loading text: 83 px high
  Object.assign(lsec, { dataset: {}, nextElementSibling: { getBoundingClientRect: () => ({ top: next.top }) }, getBoundingClientRect: () => ({ top: top.sec, bottom: top.sec + 83, height: 83 }) });
  Object.assign(lctx, { scrollBy: (x, y) => scrolls.push([x, y]) });
  // a browser with scroll anchoring (Chrome, Edge, Firefox): the page still keeps the place where anchoring cannot
  lctx.CSS.supports = (p, v) => p === 'overflow-anchor' && v === 'auto';
  let answer = () => new Response(JSON.stringify(lfile()), { status: 200 });
  lctx.fetch = async () => answer();
  try {
    const open = async () => {
      L(`RT={t:'gallery',s:'',app:'${id}'};A=[{id:'${id}',gone:null}];V='v1';LC.clear();LST={id:'',c:'',g:''};cur=''`);
      L('lstMount()'); // the loading text
      assert.equal(lsec.dataset.ld, '1');
      next.top = 300;
      // the file arrives: the section grows by 500 px above what the reader looks at
      const draw = lsec.innerHTML;
      Object.defineProperty(lsec, 'innerHTML', { configurable: true, get: () => draw, set: (h) => { next.top = 300 + moved; Object.defineProperty(lsec, 'innerHTML', { configurable: true, writable: true, value: h }); } });
      await settle();
    };
    top.sec = -200;
    await open();
    assert.deepEqual(scrolls, [[0, 500]]);
    assert.equal(lsec.dataset.ld, '');
    // a redraw of a shown listing (a chip): no compensation
    L("LST.c='us';lstMount()");
    assert.equal(scrolls.length, 1);
    // most of the loading text above the window (its last 23 px in view): put back too
    scrolls.length = 0;
    top.sec = -60;
    await open();
    assert.deepEqual(scrolls, [[0, 500]]);
    // the section's top in view, or its heading (cut by a pixel or 40): the reader sees the listing appear there; or a
    // browser whose scroll anchoring kept the place (a pixel of rounding too): nothing
    scrolls.length = 0;
    for (const t of [40, -1, -40]) {
      top.sec = t;
      await open();
    }
    top.sec = -200;
    for (const m of [0, 1, -1]) {
      moved = m;
      await open();
    }
    assert.deepEqual(scrolls, []);
    // anchoring that moved the other way (what follows went up): put back too
    moved = -120;
    await open();
    assert.deepEqual(scrolls, [[0, -120]]);
  } finally {
    for (const k of ['dataset', 'nextElementSibling', 'getBoundingClientRect']) delete lsec[k];
    Object.defineProperty(lsec, 'innerHTML', { configurable: true, writable: true, value: '' });
    delete lctx.CSS.supports;
    L("RT.app=''");
  }
});

test('page: a picture that fails above the window is left out without moving what the reader sees', () => {
  const next = { top: 300 };
  const scrolls = [];
  Object.assign(lsec, { nextElementSibling: { getBoundingClientRect: () => ({ top: next.top }) } });
  Object.assign(lctx, { scrollBy: (x, y) => scrolls.push([x, y]) });
  // a picture (or the box it is in) at `top`; removing it moves what follows by `moved`
  const el = (top, moved, extra = {}) => {
    const x = { top, removed: false, getBoundingClientRect: () => ({ top }), remove: () => { x.removed = true; next.top += moved; }, closest: () => null, ...extra };
    return x;
  };
  try {
    const lImgErr = L('lImgErr');
    // a screenshot above the window: what follows went up 200 px, put back
    const shot = el(-500, -200);
    lImgErr(shot);
    assert.ok(shot.removed);
    assert.deepEqual(scrolls, [[0, -200]]);
    // the same in view (the reader sees it go), or above the window where the browser's scroll anchoring kept the place
    scrolls.length = 0;
    lImgErr(el(50, -200));
    lImgErr(el(-500, 0));
    lImgErr(el(-500, 1));
    assert.deepEqual(scrolls, []);
    // a feature graphic without a video: its whole box goes (275 px), put back
    const box = el(-400, -275);
    const fg = { tagName: 'DIV', closest: () => box };
    const img = el(-380, 0, { closest: (s) => (s === '.lfg' ? fg : null) });
    lImgErr(img);
    assert.ok(box.removed);
    assert.deepEqual(scrolls, [[0, -275]]);
    // a video's feature graphic keeps its link, marked as having no picture, with the video caption
    scrolls.length = 0;
    const cap = { textContent: 'x' };
    const fig = { querySelector: (s) => (s === 'figcaption' ? cap : null) };
    const cls = new Set();
    const link = { tagName: 'A', closest: () => fig, classList: { add: (c) => cls.add(c) } };
    const vimg = el(-380, -100, { closest: (s) => (s === '.lfg' ? link : null) });
    lImgErr(vimg);
    assert.ok(vimg.removed);
    assert.deepEqual([[...cls], cap.textContent], [['noimg'], L('LVC')]);
    assert.deepEqual(scrolls, [[0, -100]]);
    // no section on the page any more (another page was opened): nothing to keep in place
    scrolls.length = 0;
    delete lsec.nextElementSibling;
    lImgErr(el(-500, -200));
    assert.deepEqual(scrolls, []);
  } finally {
    delete lsec.nextElementSibling;
  }
});

test('page: the country chip of a page without a country that is not available says so plainly', () => {
  const j = lfile();
  j.C[0] = { c: 'zz', d: '2026-12-20', na: 1 };
  const h = L('lChips')(L('lParse')(j, 'x.app'), 'us');
  assert.match(h, /data-lc="zz" aria-pressed="false" title="Not available without a country" disabled>/);
  assert.match(h, /data-lc="vn" aria-pressed="false" title="Not available in Vietnam" disabled>/);
  assert.doesNotMatch(h, /in No country/);
});

test('page: when the login has ended (401) the page is loaded again, at most once in 10 minutes, never over an open form', async () => {
  const el = { dlg: { open: false }, main: { innerHTML: 'the list' } };
  const kept = new Map();
  let now = 1e12;
  let loads = 0;
  let status = 401;
  const asked = [];
  const c = vm.createContext({
    $: (id) => el[id],
    Date: { now: () => now },
    sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    location: { reload: () => loads++ },
    fetch: async (url, o) => {
      asked.push([url, o.headers['X-Requested-With'], o.cache]);
      return new Response('{}', { status });
    },
  });
  vm.runInContext(['ask', 'loginOver', 'getJson'].map(decl).join('\n'), c);
  const ask = (u, o) => vm.runInContext('ask', c)(u, o);
  status = 200;
  assert.equal((await ask('status.json', { cache: 'no-store' })).status, 200);
  assert.deepEqual([asked, loads], [[['status.json', 'XMLHttpRequest', 'no-store']], 0]);
  status = 401;
  el.dlg.open = true; // "New topic" is being filled in
  await ask('status.json');
  assert.deepEqual([loads, el.main.innerHTML], [0, 'the list']);
  el.dlg.open = false;
  await assert.rejects(vm.runInContext('getJson', c)('topics.json', 'v'), (e) => e.status === 401);
  assert.equal(loads, 1);
  now += 60e3; // still 401 after it: no second load, a link instead
  await ask('status.json');
  assert.equal(loads, 1);
  assert.match(el.main.innerHTML, /Your login has ended\. <a href="\.\/">Log in again<\/a>/);
  now += 86400e3; // the next day's end
  await ask('status.json');
  assert.equal(loads, 2);
});

// ---- Search, an account's removed apps, "What's new"
const X = vm.createContext({ el: {}, URL });
vm.runInContext(
  [
    "const CN={in:'India',us:'United States'},TOP={gallery:{id:'gallery'}},FILES={},ANS=new Map();let MI={sh:512,rs:256},RT={t:'search',app:''},ONCE=false;",
    'const $=id=>el[id]||null,tinfo=id=>TOP[id]||null,xA=x=>x,mFile=n=>FILES[n]||null,xGet=u=>ANS.get(u)||null,lPut=(sec,h)=>{sec.innerHTML=h},plural=(n,w)=>n+" "+w+(n===1?"":"s");',
    "const XN={t:['gallery','switched-off'],g:[]};",
    ...['esc', 'own', 'MON', 'DAY', 'dstr', 'ageU', 'ageL', 'agoL', 'LRE', 'isO', 'nPut', 'mShard', 'xGone', 'XID', 'xDec', 'xWords', 'xParse', 'xAddr', 'xOne', 'xLeft'].map(decl),
  ].join('\n'),
  X
);
const x = (code) => vm.runInContext(code, X);
const same = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

test('page: the addresses of Search: a search, an account, its new and its removed apps, one app', () => {
  const p = (s) => JSON.parse(JSON.stringify(x('xParse')(s)));
  for (const s of ['ww/gallery', 'in/pdf%20reader', 'in/pdf%20reader/new', 'dev/5215882305932009284', 'dev/5215882305932009284/removed', 'by/com.camerasideas.instashot', 'by/com.camerasideas.instashot/removed', 'dev/123/new']) assert.equal(x('xAddr')(p(s)), s);
  assert.deepEqual(p('dev/123/removed'), { k: 'dev', q: '', cc: '', id: '123', nw: false, rm: true });
  // a search has no removed apps; what is no address is the start page
  assert.equal(x('xAddr')(p('ww/gallery/removed')), 'ww/gallery');
  for (const s of ['', 'dev/abc', 'by/..', 'zz/gallery', 'ww/%', 'ww/', 'removed']) assert.equal(x('xAddr')(p(s)), '', s);
});

test('page: the removed apps of an account: the program\'s, the Market\'s and the topics\', each one once, none that is there now', () => {
  const app = (id, at, sure, o = {}) => ({ id, t: id, dev: 'Dev One', acc: '77', n: 10, ...o, gone: { at, ...(sure ? { sure: 1 } : {}) } });
  const acc = '77';
  // (the Market's file of the account: the name scripts/market.mjs gives it)
  X.r = { [acc]: [app('a.both', 100, true, { d: 5 }), app('b.market', 300, true), app('c.there', 300, true)], 88: [app('z.other', 1, true)] };
  X.g = [
    app('d.topic', 400, false, { acc: undefined, k: 0 }), // no account number: by the developer's name
    app('e.same.name', 400, false, { acc: '99', k: 0 }), // the same name, another account
    app('f.off', 400, false, { k: 1 }), // a topic that is not there any more
    app('b.market', 200, false, { k: 0 }),
  ];
  // (one that left before its account was read: by the developer's name)
  X.n = { '=Dév "One" 工': [app('g.by.name', 500, true, { acc: undefined })], '=Dev Two': [app('z.two', 1, true)] };
  x(`FILES['r/${shardOf(acc, 256)}']=r;FILES['r/${shardOf('=Dév "One" 工', 256)}']=n;XN.g=g`);
  X.j = { id: acc, name: 'Dev One', apps: [{ id: 'c.there' }], gone: [app('a.both', 150, false), app('<b>', 1, true), { id: 'x.without' }, null] };
  same(
    x('xLeft(j)').map((a) => [a.id, a.gone, a.d ?? null, a.href]),
    [
      ['a.both', { at: 100, sure: true }, 5, ''],
      ['b.market', { at: 200, sure: true }, null, '#market/app/b.market'],
      ['d.topic', { at: 400, sure: false }, null, '#gallery/app/d.topic'],
    ]
  );
  same(x(`xLeft({...j,name:'Dév "One" 工'})`).map((a) => [a.id, a.href]).slice(2), [['g.by.name', '#market/app/g.by.name']]);
  // without the Market's files, and without any answer of the program
  same(x('MI=null,xLeft(j)').map((a) => a.id), ['a.both', 'd.topic', 'b.market']);
  same(x("MI={sh:512,rs:256},xLeft({id:'77'})").map((a) => a.id), ['a.both', 'b.market', 'c.there']);
  same(x("xLeft({id:'5',name:'Nobody'})"), []);
});

test('page: "What\'s new": the text of the last update as text only, its date and version; nothing written; no answer: hidden', () => {
  X.el.nsec = { hidden: false, innerHTML: '' };
  const put = (c) => {
    X.c = c;
    x("RT.app='a.b';ANS.clear();if(c)ANS.set(xOne('a.b'),c);nPut()");
    return [X.el.nsec.hidden, text(X.el.nsec.innerHTML)];
  };
  const day = new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10);
  const ls = { ver: '2.1 <i>', nw: '• Faster\n<img src=x onerror=1>' };
  assert.deepEqual(put(null), [false, 'What\'s new Loading…']);
  assert.match(put({ j: { app: { upd: day }, ls } })[1], /^What's new Last update \d+ [A-Z][a-z]{2} \d{4} · 6 days ago · version 2\.1 &#60;i&#62; • Faster &#60;img src=x onerror=1&#62;$/);
  assert.doesNotMatch(X.el.nsec.innerHTML, /<img|<i>/);
  assert.match(X.el.nsec.innerHTML, /Faster\n&#60;img/, 'its lines stay');
  assert.match(put({ j: { app: { upd: day, gone: { at: 1 } }, ls } })[1], /^What's new Its last update /);
  assert.match(put({ j: { app: { upd: 'soon' }, ls: { nw: ' ' } } })[1], /^What's new The developer wrote nothing about this update\.$/);
  // an older answer without it, an app the program does not know, trouble
  for (const c of [{ j: { app: {}, ls: { ver: '1' } } }, { j: { app: {}, ls: null } }, { err: 'none' }, { err: 'google' }]) assert.equal(put(c)[0], true);
});

// ---- New apps of a topic: the real draw() in a sandbox; tiles, notes and the parts above the list are stand-ins.
test('page: New apps open with the apps released in the last 30 days, and every number on their buttons is the list it opens', () => {
  const now = Date.now();
  const el = new Proxy({}, { get: (o, id) => (o[id] ||= { value: '', innerHTML: '', hidden: false }) });
  const ctx = vm.createContext({ __el: (id) => el[id], setTimeout: () => {}, document: { querySelectorAll: () => [], title: '' }, OUT: {} });
  const sorts = lines.findIndex((l) => l.startsWith('const SORTS='));
  vm.runInContext(
    [
      "let RT={t:'gallery',s:'new',app:''},cur='',A=[],sort='d',fnd='',exo=false,ONCE=false,FROZEN=false,FRESH=false,DLAB='',EC,VW='grid',AGEC=true,limit=84;",
      "let D={topic:{id:'gallery',label:'Gallery'},rules:{newDays:30,risingMaxAgeDays:60,risingMinDaily:2000,stableMinAgeDays:180},chk:1,gen:1,snaps:9};",
      'const $=id=>__el(id),usee=()=>{},aiBtn=()=>{},topicRow=()=>{},notice=()=>{},onceBar=()=>"",cEst=()=>null,xTry=()=>"",cbar=()=>"",cap=x=>`<p class="lead">${x}</p>`;',
      'const ctabs=b=>{OUT.tabs=b.map(a=>a.id)},coSel=b=>{OUT.sel=b.map(a=>a.id)},acSel=b=>{OUT.ac=b.map(a=>a.id)},qPut=(n,w)=>{OUT.q=[n,w]},qBar=(n,all,w)=>{OUT.bar=[n,all,w];return ""},grid=(L,o)=>{OUT.list=L.map(a=>a.id);OUT.empty=o.empty;return ""};',
      // (PAGE: with it AGE0, what the filter opens with; DAY: with it istDay)
      ...['PAGE', 'GXSEL', 'esc', 'own', 'fmt', 'trim', 'sh', 'lc', 'DAY', 'plural', 'flag', 'CN', 'CNA', 'cname', 'cin', 'cty', 'view', 'sub', 'vC', 'inC', 'found', 'filtered', 'CO', 'coI', 'coN', 'coAsk', 'coFind', 'coBar', 'hotList', 'dayOk', 'defSort', 'EST_DAYS', 'PRE_TXT', 'CAT', 'CATL', 'catL', 'trk', 'tinfo', 'extras', 'ck', 'oldG', 'tools', 'draw', 'xAges', 'AC', 'ACP', 'acX', 'ACF', 'acIn', 'acW', 'acNo'].map(decl),
      lines.slice(sorts, lines.findIndex((l, i) => i >= sorts && l.endsWith('};')) + 1).join('\n'),
      'let ageF=AGE0;',
    ].join('\n'),
    ctx
  );
  const x = (code) => vm.runInContext(code, ctx);
  const app = (id, day, age, fd, o = {}) => ({ id, t: 'App ' + id, dev: 'Dev', inst: 1e4, day, sd: day, d1: day, real: true, age, relOk: true, isNew: age <= 30, fd: fd == null ? now - 60 * DAY : now - fd * DAY, base: fd == null, ranks: {}, sr: {}, via: [], gone: null, ...o });
  ctx.LIST = [
    app('old.found.today', 900, 400, 0), app('old.found.3d', 800, 400, 3), app('old.start', 700, 400, null),
    app('new.start', 600, 20, null), app('new.today', 500, 5, 0, { ranks: { in: { c: 'x', p: 3 } } }), app('new.gone', 400, 29, null, { gone: { at: now, sure: false } }),
    app('doubt.yday', 300, 2, 1, { relOk: false, isNew: false }), app('no.date', 200, null, 2, { relOk: false, isNew: false }),
  ];
  const run = (set = '') => {
    x(`A=LIST;${set};draw()`);
    const h = el.main.innerHTML;
    return { list: J(x('OUT.list')), tabs: J(x('OUT.tabs')), sel: J(x('OUT.sel')), on: [...h.matchAll(/data-g="(\d*)" aria-pressed="true"/g)].map((m) => m[1]), n: [...h.matchAll(/data-f="(\w+)"[^>]*>[^<]*<b>(\d+)<\/b>/g)].map((m) => [m[1], +m[2]]), lead: /<p class="lead">([\s\S]*?)<\/p>/.exec(h)[1], empty: x('OUT.empty') };
  };
  const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
  let r = run();
  assert.deepEqual([r.on, r.list, r.n], [['30'], ['new.start', 'new.today', 'new.gone'], [['today', 1], ['yday', 0], ['7d', 1]]]);
  same(r.tabs, r.list);
  assert.equal(r.lead, 'Gallery apps released in the last 30 days, most daily installs first.');
  same(r.sel, r.list);
  r = run("cur='in'");
  assert.deepEqual([r.list, r.sel, r.tabs.length], [['new.today'], ['new.today'], 3]); // (the tabs count every country, not the open one)
  // found today, of any release date: 2, one of them new
  r = run("cur='';fnd='today'");
  assert.deepEqual([r.list, r.tabs, r.lead], [['new.today'], ['new.today'], 'Gallery apps the tracker found today (India time), released in the last 30 days (1 of 2), most daily installs first.']);
  // nothing: the way to the ones that "Any" has
  r = run("fnd='yday'");
  assert.deepEqual([r.list, r.empty], [[], 'No gallery apps found yesterday were released in the last 30 days. <button type="button" class="btn lnk" data-g="">Any release date (1)</button>']);
  r = run("fnd='';__el('q').value='FOUND <b>'");
  assert.equal(r.empty, 'No app matches "FOUND &#60;b&#62;".');
  r = run("__el('q').value='old.found'");
  assert.match(r.empty, /^No app released in the last 30 days matches "old\.found"\. <button [^>]*data-g="">Any release date \(2\)<\/button>$/);
  // (the company button offers what the list has without the filter's words; the filter says how many those are)
  assert.deepEqual([r.list, r.sel, J(x('OUT.q')), J(x('OUT.bar'))], [[], ['new.start', 'new.today', 'new.gone'], [3, 'apps'], [0, 3, 'apps']]);
  run("__el('q').value='new.'");
  assert.deepEqual([J(x('OUT.q')), J(x('OUT.bar'))], [[3, 'apps'], [3, 3, 'apps']]);
  // Any: the new ones and those found in the last 7 days
  r = run("__el('q').value='';ageF=''");
  assert.deepEqual([r.on, r.list, r.n], [[''], ['old.found.today', 'old.found.3d', 'new.start', 'new.today', 'new.gone', 'doubt.yday', 'no.date'], [['today', 2], ['yday', 1], ['7d', 5]]]);
  same(r.tabs, r.list);
  assert.equal(r.lead, 'Gallery apps released in the last 30 days, and gallery apps the tracker found in the last 7 days, most daily installs first.');
  r = run("ageF='7';fnd='7d'");
  assert.deepEqual([r.on, r.list], [['7'], ['new.today']]);
  // only the apps with after call: the list, the country tabs and the numbers on the buttons follow; the after-call and the company
  // button go on offering the whole section, the numbers on top the whole topic
  ctx.M = { 'new.today': { y: 1 }, 'old.found.today': { y: 1 }, 'new.start': { y: 0 } };
  r = run("ageF='30';fnd='';AC=M;ACF='y'");
  assert.deepEqual([r.list, r.tabs, r.n, r.sel, J(x('OUT.ac'))], [['new.today'], ['new.today'], [['today', 1], ['yday', 0], ['7d', 1]], ['new.start', 'new.today', 'new.gone'], ['new.start', 'new.today', 'new.gone']]);
  assert.match(text(el.kpi.innerHTML), /8 apps tracked .* 2 with after call /);
  assert.deepEqual([run("ACF='n'").list, run("ACF='r'").list], [['new.start', 'new.gone'], ['new.start']]);
  // none in the list: said so, with the way back to all apps
  r = run("ACF='y';cur='br'");
  assert.deepEqual([r.list, r.empty.includes('No app with after call here. <button type="button" class="btn lnk" data-acf="">All apps</button>')], [[], true]);
  assert.equal(run("cur='';__el('q').value='start'").empty, 'No app with after call matches "start".');
  assert.match(run("__el('q').value='old.found'").empty, /^No app with after call released in the last 30 days matches "old\.found"\. <button [^>]*data-g="">Any release date \(1\)<\/button>$/);
  run("ACF='';AC=null;__el('q').value=''");
  // the filter is set only to that default, by its buttons and by Back; Search has the same default
  const js = lines.join('\n');
  assert.deepEqual([...new Set(js.match(/\bageF=(?!=)[\w.]*/g))].sort(), ['ageF=AGE0', 'ageF=g.dataset.g']);
  assert.match(x('ageF=AGE0;xAges()'), /data-g="30" aria-pressed="true">≤ 30 /);
  // apps that only have the topic as an extra: their number in the caption is a button that shows only them, or all again
  const lead = (set) => text(run(set).lead);
  assert.equal(lead("D.topic.also='Also with a gallery';LIST[4].x=1;LIST[5].x=1;ageF=AGE0;exo=false"), 'Gallery apps released in the last 30 days, most daily installs first. Gallery apps first, then 2 that only have it as an extra .');
  assert.match(el.main.innerHTML, /<button type="button" class="un" data-exo>2 that only have it as an extra<\/button>\./);
  assert.equal(lead('exo=true'), 'Gallery apps released in the last 30 days, most daily installs first. Shown now: only the 2 that have it as an extra. Show all 3');
  assert.match(lead('exo=false;LIST[5].x=0'), /Gallery apps first, then 1 that only has it as an extra \.$/);
  // (a list of extras alone, or without any, has no such button)
  assert.doesNotMatch(run("__el('q').value='new.today'").lead + run("__el('q').value='new.start'").lead, /data-exo/);
});

test('page: a list of a topic with extras: the main apps first, or only the extras under their line', () => {
  const ctx = vm.createContext({});
  vm.runInContext(
    ["let exo=false,limit=3,VW='grid',D={topic:{also:'Also <b>'}};const PAGE=3,tile=a=>`<li>${a.id}</li>`,table=(l,o)=>JSON.stringify([l.map(a=>a.id),o.at]);", ...['esc', 'fmt', 'extras', 'grid'].map(decl)].join('\n'),
    ctx
  );
  ctx.L = [{ id: 'x1', x: 1 }, { id: 'm1' }, { id: 'x2', x: 1 }, { id: 'm2' }];
  const x = (code) => vm.runInContext(code, ctx);
  const line = '<li class="also"><h3>Also &#60;b&#62; <b>2</b></h3></li>';
  assert.equal(x('grid(L)'), `<ul class="grid" aria-label="Apps"><li>m1</li><li>m2</li>${line}<li>x1</li></ul><button type="button" class="more" id="more">Show more (1 left)</button>`);
  assert.equal(x('exo=true;grid(L)'), `<ul class="grid" aria-label="Apps">${line}<li>x1</li><li>x2</li></ul>`);
  assert.equal(x("VW='list';grid(L)"), '[["x1","x2"],0]');
  assert.equal(x('exo=false;limit=9;grid(L)'), '[["m1","m2","x1","x2"],2]');
  // nothing here has it only as an extra (the filter's words): the list as always
  assert.equal(x('exo=true;grid(L.filter(a=>!a.x))'), '[["m1","m2"],-1]');
  assert.equal(x('D.topic.also=null;grid(L)'), '[["x1","m1","x2","m2"],-1]');
});

// ---- Storage & cost (scripts/usage.mjs writes u.json), in the owner's login only.
const S = vm.createContext({ ANSWER: null });
vm.runInContext(
  [
    ...['esc', 'fmt', 'trim', 'p2', 'MON', 'DAY', 'pct', 'dstr', 'when', 'dHead', 'stat', 'CU', 'CDP', 'bsz', 'usd', 'cdnLoad', 'cdnHtml'].map(decl),
    "const XI='x',ask=async u=>{ANSWER.url=u;if(ANSWER.fail)throw Error('no network');return{ok:ANSWER.status===200,status:ANSWER.status,json:async()=>JSON.parse(ANSWER.body)}};let DV=null,n=0;const dRender=()=>n++;",
  ].join('\n'),
  S
);
const cdn = (u) => {
  S.U = u;
  return vm.runInContext('CU=U;cdnHtml()', S);
};
const U = (o) => ({
  at: Date.parse('2026-12-23T09:00:00Z'), b: 113179091, n: 6506, gb: 0.01,
  k: { m: [60000000, 1200], mb: [40000000, 8], icons: [12145272, 1978], t: [1000000, 6], h: [33819, 1518] },
  d: [['2026-12-23', 113179091, 6506]],
  tr: { from: '2026-12-01', to: '2026-12-23', b: 67704075, usd: 0.00164615 },
  ...o,
});

// ---- The first two days of a daily topic: the real setData() and draw() in a sandbox (tiles and the parts above the list are stand-ins).
test("page: a topic's first two days, and an app's first two days in it: without a daily number yet it shows its estimate, as in a look; after them only the young ones do", () => {
  const el = new Proxy({}, { get: (o, id) => (o[id] ||= { value: '', innerHTML: '', textContent: '', hidden: false }) });
  const ctx = vm.createContext({ __el: (id) => el[id], setTimeout: () => {}, document: { querySelectorAll: () => [], title: '' }, OUT: {} });
  const sorts = lines.findIndex((l) => l.startsWith('const SORTS='));
  vm.runInContext(
    [
      "let RT={t:'t1',s:'',app:''},TI={topics:[{id:'t1',label:'Arrow'}]},D=null,cur='',allC=[],lastCt='',A=[],sort='d',fnd='',ONCE=false,FROZEN=false,FRESH=false,DLAB='',EC,VW='grid',AGEC=true,limit=84;",
      'const $=id=>__el(id),ls={get:()=>""},usee=()=>{},aiBtn=()=>{},topicRow=()=>{},notice=()=>{},onceBar=()=>"",cEst=()=>null,xTry=()=>"",cbar=()=>"",cap=x=>`<p class="lead">${x}</p>`,ctabs=()=>{},coSel=()=>{},acSel=()=>{},qPut=()=>{},qBar=()=>"";',
      'const grid=(L,o)=>{OUT.list=L.map(a=>[a.id,dayV(a),a.life]);OUT.tip=L.map(a=>dayT(a));OUT.card=L.map(a=>dayC(a));return ""};',
      ...['PAGE', 'GXSEL', 'esc', 'own', 'fmt', 'trim', 'sh', 'lc', 'DAY', 'MON', 'p2', 'uT', 'when', 'lk', 'dday', 'dstr', 'plural', 'flag', 'CN', 'CNA', 'cname', 'cin', 'cty', 'view', 'sub', 'vC', 'inC', 'cKeys', 'gLines', 'found', 'filtered', 'CO', 'coI', 'coN', 'coAsk', 'coFind', 'coBar', 'hotList', 'dayOk', 'defSort', 'EST_DAYS', 'DEF_RULES', 'PRE_TXT', 'CAT', 'CATL', 'catL', 'trk', 'tinfo', 'extras', 'ck', 'oldG', 'tools', 'draw', 'isLook', 'fresh', 'lateIn', 'setData', 'MTH', 'dnT', 'noChg', 'lastV', 'lastW', 'ZERO', 'dayT', 'LIFEN', 'daNote', 'dayC', 'dayV', 'lateBase', 'foundBits', 'aiApps', 'DCO', 'AC', 'ACP', 'acX', 'ACF', 'acIn', 'acW', 'acNo'].map(decl),
      lines.slice(sorts, lines.findIndex((l, i) => i >= sorts && l.endsWith('};')) + 1).join('\n'),
      'let ageF=AGE0;',
    ].join('\n'),
    ctx
  );
  const now = Date.now(), dday = (t) => vm.runInContext(`dday(${t})`, ctx);
  const app = (id, o) => ({ id, t: 'App ' + id, dev: 'Dev', inst: 1e6, relOk: true, base: 1, fd: now - DAY, ...o });
  const apps = [
    app('old.big', { inst: 1e8, age: 500, est: 2e5 }), app('old.real', { inst: 9e7, age: 400, d1: 5e4, df: 1, da: now }), app('young', { age: 20, est: 5e4 + 1 }),
    app('old.doubt', { inst: 5e7, age: 300, est: 9e5, relOk: false }), app('old.gone', { inst: 5e7, age: 300, est: 7e4, gone: { at: now, sure: false } }),
  ];
  // days: since it was switched on
  const run = (days, o = {}) => {
    ctx.F = { track: 'daily', topic: { id: 't1', label: 'Arrow', start: now - days * DAY }, chk: now, gen: now, snaps: 1, rules: {}, apps: apps.map((a) => ({ ...a, fd: now - days * DAY })), ...o };
    vm.runInContext("setData(F,'t1');sort=defSort();draw()", ctx);
    const h = el.main.innerHTML;
    return { ...J(vm.runInContext('({...OUT,sort,lab:DLAB,ai:aiApps(F).map(a=>[a.id,a.d])})', ctx)), lead: /<p class="lead">([\s\S]*?)<\/p>/.exec(h)[1], text: text(h) };
  };
  let r = run(0.1);
  // by installs a day, real and estimated together; an older app's estimate is marked (life), a doubtful date gives none
  assert.deepEqual(r.list, [['old.big', '~200K', true], ['old.gone', '~70K', false], ['young', '~50K', false], ['old.real', '50K', false], ['old.doubt', '—', false]]);
  assert.deepEqual([r.sort, r.lab, r.lead], ['d', 'Daily (est.)', 'All arrow apps, by installs a day, estimates included.']);
  assert.match(r.text, /Worldwide daily installs are filling in: .+ 1 of 4 apps have a real number so far, most of the rest by tomorrow\. The others show an estimate until then/);
  assert.match(r.tip[0], /^Average since its release, not today's installs: total installs ÷ 500 days\. Its real number comes with Google's next update/);
  assert.match(r.card[0], /^Average since its release/);
  assert.match(r.tip[2], /^Estimate: total installs ÷ days since release/);
  assert.deepEqual(r.ai, [['old.big', 2e5], ['old.real', 5e4], ['young', 50001], ['old.doubt', 0]]);
  // no real number at all yet: still by installs a day
  r = run(0.1, { apps: apps.filter((a) => a.d1 == null) });
  assert.deepEqual([r.sort, r.list[0]], ['d', ['old.big', '~200K', true]]);
  // the second day: no more "by tomorrow"; from the third day on only young apps have an estimate
  assert.match(run(1.5).text, /1 of 4 apps have a real number so far\. The others/);
  r = run(2.1);
  assert.deepEqual(r.list, [['old.gone', '—', false], ['young', '~50K', false], ['old.real', '50K', false], ['old.big', '—', false], ['old.doubt', '—', false]].sort((x, y) => r.list.findIndex((z) => z[0] === x[0]) - r.list.findIndex((z) => z[0] === y[0])));
  assert.deepEqual(r.list.filter((x) => x[1] !== '—').map((x) => x[0]), ['young', 'old.real']);
  assert.doesNotMatch(r.text, /filling in/);
  assert.deepEqual(r.ai, [['old.big', 0], ['old.real', 5e4], ['young', 50001], ['old.doubt', 0]]);
  // most have a real number: the normal words
  r = run(0.5, { apps: Array.from({ length: 5 }, (_, i) => app('a' + i, { age: 400, d1: 1e4 - i, da: now })) });
  assert.deepEqual([r.lab, r.lead], ['Daily', 'All arrow apps, by daily new installs.']);
  // a topic that has run for a month, and older apps join it: the same for them alone, in their first two days there
  const long = Array.from({ length: 9 }, (_, i) => app('a' + i, { age: 400, d1: 1e4 - i, da: now, fd: now - 30 * DAY }));
  const wait = [app('quiet', { inst: 9e8, age: 900, est: 1e6, fd: now - 30 * DAY }), app('in.old', { inst: 5e8, age: 900, est: 6e5, fd: now - DAY / 4 }), app('in.doubt', { inst: 4e8, age: 900, est: 5e5, relOk: false, fd: now - DAY / 4 }), app('in.before', { inst: 3e8, age: 900, est: 4e5, fd: now - 2.1 * DAY })];
  r = run(30, { apps: [...long, ...wait] });
  assert.deepEqual([r.list[0], r.list[1]], [['in.old', '~600K', true], ['a0', '10K', false]]);
  assert.deepEqual(r.list.slice(-3), [['quiet', '—', false], ['in.doubt', '—', false], ['in.before', '—', false]]);
  assert.match(r.tip[0], /^Average since its release, not today's installs: total installs ÷ 900 days\. Its real number comes with Google's next update/);
  assert.deepEqual(r.ai.slice(-4), [['quiet', 0], ['in.old', 6e5], ['in.doubt', 0], ['in.before', 0]]);
  // since when an app is in the list: from the start, or an older app that was reached later
  const since = (id) => J(vm.runInContext(`(({ h, d, tip }) => [h, d, tip])(foundBits(A.find((a) => a.id === '${id}')))`, ctx));
  assert.deepEqual(since('a0'), ['In the list since the start', dday(now - 30 * DAY), `In the list since the topic started (${dday(now - 30 * DAY)})`]);
  assert.deepEqual(since('in.old'), ['In the list since', dday(now - DAY / 4), `In the list since ${dday(now - DAY / 4)}: an older app that the tracker's search had not reached before`]);
  // few of them: the normal words of the order; the note counts who waits (one without a trustworthy date too)
  assert.deepEqual([r.lab, r.lead], ['Daily', 'All arrow apps, by daily new installs.']);
  assert.match(r.text, /2 apps joined this topic in the last two days\. Their real daily installs come with Google's next update of each app's count, most of them by tomorrow\. Until then an older app shows a grey "avg"/);
  assert.doesNotMatch(r.text, /filling in/);
  // many of them: the order names the estimates
  r = run(30, { apps: [...long.slice(0, 2), ...Array.from({ length: 3 }, (_, i) => app('in' + i, { age: 900, est: 100 + i, fd: now - 1.5 * DAY }))] });
  assert.deepEqual([r.lab, r.lead], ['Daily (est.)', 'All arrow apps, by installs a day, estimates included.']);
  assert.match(r.text, /3 apps joined this topic in the last two days\. Their real daily installs come with Google's next update of each app's count\. Until then/);
  // the big ones have theirs, or nobody joined lately: no note
  assert.doesNotMatch(run(30, { apps: [...long, app('in.small', { inst: 5e4, age: 900, est: 55, fd: now - DAY / 4 })] }).text, /filling in|joined this topic/);
  r = run(30, { apps: [...long.slice(0, 2), wait[0], wait[3]] });
  assert.doesNotMatch(r.text, /filling in|joined this topic/);
  assert.deepEqual([r.lab, r.list.at(-1)[1]], ['Daily', '—']);
  // apps that nobody has installed yet: 0, last in the list (the newest release first), no estimate, and not among those that wait
  const zero = [app('z.old', { inst: 0, age: 900, est: 0, rel: '2024-07-01', fd: now - DAY / 4 }), app('z.new', { inst: 0, age: 2, est: 0, rel: '2026-12-20', fd: now - DAY / 4 })];
  r = run(30, { apps: [...long, app('few', { inst: 3, age: 20, est: 0 }), ...zero] });
  assert.deepEqual(r.list.slice(-3), [['few', '~0', false], ['z.new', '0', false], ['z.old', '0', false]]);
  assert.deepEqual([r.tip.at(-1), r.card.at(-1)], Array(2).fill('No installs yet: Google Play shows 0 for this app.'));
  assert.deepEqual([r.lab, r.lead], ['Daily', 'All arrow apps, by daily new installs.']);
  assert.doesNotMatch(r.text, /filling in|joined this topic/);
  assert.deepEqual(r.ai.slice(-2), [['z.old', 0], ['z.new', 0]]);
  assert.match(run(30, { apps: [...long, ...wait, ...zero] }).text, /2 apps joined this topic in the last two days\./);
  assert.match(run(0.1, { apps: [...apps, ...zero] }).text, /1 of 4 apps have a real number so far/);
});

test('page: "Why in this topic": a name without the topic\'s word, one with it in another category, by the search, by the id', () => {
  const x = vm.createContext({});
  vm.runInContext(
    [
      "let D={topic:{label:'Short drama'},rankTerm:'short drama',rules:{risingMaxAgeDays:180,risingMinDaily:2000}};const steady=()=>false,TAGL={vault:'vault'};",
      ...['own', 'esc', 'lc', 'fmt', 'trim', 'sh', 'alsoOf', 'whyList'].map(decl),
    ].join('\n'),
    x
  );
  const why = (...fl) => {
    x.a = { genre: 'Tools & <b>', fl };
    return text(vm.runInContext('whyList(a)', x));
  };
  assert.equal(why('by-text'), 'Its name has no short drama word, but the first lines of its Play Store description do, so the tracker counts it as a short drama app.');
  assert.equal(why('by-text', 'named'), 'Its name and the first lines of its Play Store description have a short drama word, so the tracker counts it as a short drama app, although Google Play lists it under Tools &#38; &#60;b&#62;.');
  assert.equal(why('unchecked', 'by-text', 'named'), 'Its name has a short drama word, so the tracker counts it as a short drama app, although Google Play lists it under Tools &#38; &#60;b&#62; (its Play Store description was not checked).');
  assert.match(why('unchecked', 'by-text'), /^Its name has no short drama word, but it is among the first apps of a Play Store search/);
  assert.match(why('by-rank'), /near the top of the Play Store search for &#34;short drama&#34;, so/);
  assert.match(why(), /^It passed the short drama rules/);
  vm.runInContext("D.topic.label='alarm'", x);
  assert.match(why('by-text'), /^Its name has no alarm word, .* counts it as an alarm app\.$/);
});

test('page: Storage & cost: sizes and small amounts of money are said plainly', () => {
  const s = (code) => vm.runInContext(code, S);
  assert.deepEqual([113179091, 1.04e9, 25.3e9, 1156281, 10020000, 185595, 999499, 999500, 812, 0].map((b) => s(`bsz(${b})`).replace('\u00a0', ' ')), ['113 MB', '1.04 GB', '25.3 GB', '1.16 MB', '10 MB', '186 KB', '999 KB', '1 MB', '812 bytes', '0 bytes']);
  assert.deepEqual([0.00113179, 0.00164615, 0.000004, 0, 0.0094, 0.0095, 0.05, 1, 12.345].map((v) => s(`usd(${v})`)), ['$0.001', '$0.002', '$0.000004', '$0', '$0.009', '$0.01', '$0.05', '$1', '$12.35']);
});

test('page: Storage & cost: what is used, what it costs, its parts, and the traffic as a number of its days', () => {
  const h = cdn(U()), t = text(h);
  assert.match(t, /Storage used 113 MB 6,506 files/);
  assert.match(t, /Storage cost \$0\.001 a month Less than 1 cent: 0\.113 GB × \$0\.01/);
  assert.match(t, /Traffic cost \$0\.002 1–23 Dec 2026: 67\.7 MB What/);
  assert.match(t, /67\.7 MB is what Bunny counted for this panel \(1–23 Dec 2026\); this number does not update by itself/);
  assert.match(t, /Traffic is billed apart from storage, by the GB\./);
  // (not "of all files": Cloudflare keeps no copies of the JSON files)
  assert.match(t, /Cloudflare keeps copies of the app icons and of the page's code, so Bunny has less to send\./);
  assert.match(t, /100 GB would cost \$1 a month/);
  assert.match(t, /not the bill of your whole Bunny account/);
  // the parts, biggest first, the widest bar full
  assert.deepEqual([...h.matchAll(/<li title="([^"]*)"><span>([^<]*)<\/span><i style="width:([\d.]+)%"><\/i><b>([^<]*)<\/b>/g)].map((m) => m.slice(1).map((v) => v.replace('\u00a0', ' '))), [
    ['1,200 files, 53% of the storage', 'Market: lists and numbers', '100.0', '60 MB'],
    ['8 files, 35% of the storage', 'Market: saved data and daily copies', '66.7', '40 MB'],
    ['1,978 files, 11% of the storage', 'App icons', '20.2', '12.1 MB'],
    ['6 files, 1% of the storage', 'Topics', '1.7', '1 MB'],
    ['1,518 files, <1% of the storage'.replace('<', '&#60;'), 'Daily installs history', '0.1', '33.8 KB'],
  ]);
  assert.match(t, /Day by day Counted since 23 Dec 2026\. From the second day on/);
  // bigger amounts, another year, no price or traffic known
  assert.match(text(cdn(U({ b: 250e9 }))), /Storage used 250 GB .* Storage cost \$2\.50 a month 250 GB × \$0\.01/);
  assert.match(text(cdn(U({ tr: { from: '2026-12-20', to: '2027-01-05', b: 1e9, usd: 0.03 } }))), /Traffic cost \$0\.03 20 Dec 2026–5 Jan 2027: 1 GB What the storage/);
  const less = text(cdn(U({ gb: undefined, tr: undefined })));
  assert.doesNotMatch(less, /\$|Traffic/);
  assert.match(less, /Storage used 113 MB/);
});

test('page: Storage & cost day by day: the change, a gap for a day without a count, at most 30 columns', () => {
  const day = (i) => new Date(Date.parse('2026-12-23') - i * 864e5).toISOString().slice(0, 10);
  const two = cdn(U({ d: [[day(1), 110e6, 6400], [day(0), 113179091, 6506]] }));
  assert.match(text(two), /Day by day \+3\.18 MB since 22 Dec 22 Dec 23 Dec Numbers Day Storage Change Files 23 Dec 113 MB \+3\.18 MB 6,506 22 Dec 110 MB — 6,400/);
  assert.equal(two.match(/<span data-d=/g).length, 2);
  const many = cdn(U({ d: Array.from({ length: 50 }, (_, i) => [day(49 - i), 50e6 + i * 1e6, 6000 + i]).filter((r) => r[0] !== day(4)) }));
  assert.match(text(many), /\+1 MB since 22 Dec · \+29 MB since 24 Nov/);
  assert.equal(many.match(/<span data-d=/g).length, 30);
  assert.match(many, /data-d="19 Dec" data-v="Not counted" data-o=""><\/span>/);
  assert.match(many, /data-d="23 Dec" data-v="99\u00a0MB" data-o="6,049 files"><i style="height:100\.0%">/);
  // the day 30 days ago is not counted: from the first one after it
  assert.match(text(cdn(U({ d: [[day(40), 1e6, 1], [day(20), 100e6, 5], [day(1), 113179000, 6], [day(0), 113179091, 6]] }))), /\+91 bytes since 22 Dec · \+13\.2 MB since 3 Dec/);
  // not counted for more than 30 days: only since the count before
  assert.match(text(cdn(U({ d: [[day(40), 1e8, 5], [day(0), 1e8, 6]] }))), /Day by day no change since 13 Nov 24 Nov 23 Dec Numbers .* 23 Dec 100 MB no change 6 13 Nov 100 MB — 5/);
  assert.match(text(cdn(U({ d: [[day(1), 120e6, 7], [day(0), 113179091, 6]] }))), /−6\.82 MB since 22 Dec/);
});

test('page: Storage & cost: loading, never counted, trouble, and data that cannot be right', async () => {
  assert.match(text(cdn(null)), /Loading…/);
  const load = async (a) => {
    S.ANSWER = a;
    await vm.runInContext("DV={k:'cdn'};n=0;cdnLoad()", S);
    return [vm.runInContext('typeof CU===\'string\'?CU:CU&&CU.n', S), text(vm.runInContext('cdnHtml()', S)), vm.runInContext('n', S)];
  };
  const none = await load({ status: 404, body: '' });
  assert.deepEqual([none[0], none[2]], ['none', 1]);
  assert.match(none[1], /Not counted yet/);
  for (const a of [{ status: 500, body: '' }, { fail: 1 }, { status: 200, body: '<html>' }, { status: 200, body: '{"at":1,"b":"x","n":2,"k":{}}' }, { status: 200, body: 'null' }]) {
    const [cu, t] = await load(a);
    assert.equal(cu, 'err');
    assert.match(t, /Could not load the numbers/);
  }
  assert.equal((await load({ status: 200, body: JSON.stringify(U()) }))[0], 6506);
  assert.match(S.ANSWER.url, /^u\.json\?t=\d+$/);
  // nothing of the file is ever read as HTML, and wrong rows are left out
  const X = '<img src=x onerror=1>';
  const bad = cdn(U({ gb: X, k: { m: [5e6, 3], [X]: [9e9, 1], t: [X, X], constructor: [1, 1], h: null }, d: [[X, 1, 1], [`2026-12-22${X}`, 5e6, 2], ['2026-12-23', X, 1], null, ['2026-12-23', 6e6, 3]], tr: { from: X, to: X, b: X, usd: X } }));
  assert.doesNotMatch(bad, /<img|onerror/);
  assert.equal(bad.match(/<li title=/g).length, 1);
  assert.match(text(bad), /\+1 MB since 22 Dec/);
});

// ---- The country of a developer's Play Console account (dc), and the AI analysis of a topic by these countries.
const C = vm.createContext({});
vm.runInContext(
  [
    "let RT={t:'gallery',s:'',app:''},D={topic:{id:'gallery',label:'Gallery'}},TI={topics:[]};const EST_DAYS=60,XI='',icon=a=>'<i class=\"ic\"></i>',cache=new Map(),ICO={rocket_launch:'M1',trophy:'M2',group:'M3'},Q={value:''},$=()=>Q;",
    ...['esc', 'own', 'fmt', 'trim', 'sh', 'DAY', 'CN', 'DCN', 'DNR', 'ccN', 'DCO', 'fgI', 'dcCard', 'CO', 'coI', 'coN', 'COV', 'coOne', 'coChip', 'coLine', 'coAsk', 'coFind', 'coBar', 'AI', 'isLook', 'fresh', 'lateIn', 'aiApps', 'aiSum', 'aPct', 'cF', 'oN', 'aiO', 'aiL', 'aiNotes', 'coNotes', 'aiLead', 'aiRow', 'aiSeg', 'aiF', 'aiZ', 'aiI', 'aiOne', 'aiAll', 'MON', 'p2', 'when', 'dstr', 'isO', 'LRE', 'IMG', 'LIA', 'AC', 'ACP', 'acX', 'ACF', 'acIn', 'acW', 'acNo', 'ACTX', 'acMark', 'acBdg', 'acSec', 'acZ', 'acPer', 'acOne', 'acAll'].map(decl),
    lines.slice(lines.findIndex((l) => l.startsWith('const AIC=')), lines.findIndex((l) => l.startsWith('rocket:ICO.rocket_launch')) + 1).join('\n'),
  ].join('\n'),
  C
);
const c = (code) => vm.runInContext(code, C);

test("page: the card of a developer's Play Console account: its country and flag; none: Not available, never a guess", () => {
  const card = (dc, more) => c(`dcCard(${JSON.stringify(dc)}${more ? ',' + JSON.stringify(more) : ''})`);
  assert.equal(text(card('sg')), "Play Console account Singapore The country of the developer's address on Google Play");
  assert.match(card('sg'), /<img class="fg" src="flags\/sg\.webp" alt=""/);
  assert.equal(text(card('sg', '38 of 411')), 'Play Console account Singapore 38 of 411');
  assert.equal(text(card('')), '– Play Console account Not available Google Play shows no address of this developer');
  assert.equal(text(card(null)), 'Play Console account Loading… &nbsp;');
  // what is no country code is never put into the page
  for (const x of ['"><img src=x onerror=1>', 'SG', 'usa', '1a', '../']) assert.equal(text(card(x)), text(card('')), x);
});

test('page: every country that an address can give has a name and a flag picture', () => {
  const codes = [...new Set(countryNames().values())];
  assert.ok(codes.length > 240, String(codes.length));
  const none = codes.filter((x) => !fs.existsSync(new URL(`../site/flags/${x}.webp`, import.meta.url)));
  assert.deepEqual(none, []);
  assert.deepEqual(codes.filter((x) => c(`ccN(${JSON.stringify(x)})`) === x.toUpperCase()), []);
  assert.deepEqual(['us', 'gb', 'hk', 'mm', 'tr', 'cd'].map((x) => c(`ccN('${x}')`)), ['United States', 'United Kingdom', 'Hong Kong', 'Myanmar', 'Turkey', 'DR Congo']);
});

const one = (id, dc, d1, o = {}) => ({ id, t: 'App ' + id, dev: 'Dev ' + id, icon: '', dc, inst: d1 * 100, d1, relOk: true, age: 400, ...o });
const TOPIC = {
  topic: { id: 'gallery', label: 'Gallery' },
  apps: [
    one('g.photos', 'us', 7000, { pre: true, dev: 'Google' }), one('g.tiny', 'us', 100, { dev: 'Google' }), one('b.one', 'sg', 1100), one('b.two', 'sg', 900), one('b.three', 'sg', 400),
    ...Array.from({ length: 8 }, (_, i) => one('i.n' + i, 'in', 25)),
    one('n.one', 'vn', 200, { age: 3 }), one('n.two', 'vn', 60, { age: 30 }), one('n.three', 'in', 20, { age: 0 }), one('n.four', 'in', 10, { age: 12 }), one('n.doubt', 'in', 5, { age: 1, relOk: false }),
    one('n.est', 'vn', null, { d1: undefined, est: 40, age: 10 }), one('no.count', 'in', null, { d1: undefined, est: 70, age: 300 }), one('no.home', '', 65), one('gone.one', 'us', 9e6, { gone: { at: 1 } }),
  ],
};

test('page: the analysis counts what is on Google Play: apps, developers and installs of each country', () => {
  C.T = TOPIC;
  // (removed apps are not counted; an app without a count yet: its estimate while it is new, else 0)
  const S = J(c('aiSum(aiApps(T))'));
  assert.deepEqual([S.N, S.V], [21, 10100]);
  assert.deepEqual(S.rows.map((r) => [r.c, r.a, r.s, r.v, +r.p.toFixed(4)]), [['us', 2, 1, 7100, 0.703], ['sg', 3, 3, 2400, 0.2376], ['vn', 3, 3, 300, 0.0297], ['in', 12, 12, 235, 0.0233], ['', 1, 1, 65, 0.0064]]);
  assert.deepEqual(S.rows[1].top.map((a) => a.id), ['b.one', 'b.two', 'b.three']);
  assert.equal(S.rows.reduce((s, r) => s + r.v, 0), S.V);
  // total installs instead; only new apps (30 days or younger, a doubtful date is not new); without preinstalled ones
  assert.equal(J(c("aiSum(aiApps(T),'n')")).V, 1006000);
  const pick = (set) => J(c(`Object.assign(AI,{w:'all',np:0,m:'d'},${set}),aiSum(aiL(aiApps(T)))`));
  const nw = pick("{w:'new'}");
  assert.deepEqual([nw.N, nw.V, nw.rows.map((r) => [r.c, r.a, r.v])], [5, 330, [['vn', 3, 300], ['in', 2, 30]]]);
  assert.deepEqual(pick('{np:1}').rows.map((r) => [r.c, r.v])[0], ['sg', 2400]);
  c("Object.assign(AI,{w:'all',np:0,m:'d'})");
  assert.deepEqual(['1', '.9951', '.31', '.0951', '.0899', '.01', '.0049', '.0005', '.0001', '0'].map((x) => c(`aPct(${x})`)), ['100%', '100%', '31%', '9.5%', '9%', '1%', '0.5%', '0.1%', '<0.1%', '0%']);
});

test('page: what stands out in a topic: each sentence is a number of the topic, at most five; nothing counted: nothing said', () => {
  const notes = (t, set = '{}') => { C.T = t; return J(c(`Object.assign(AI,{w:'all',np:0,m:'d'},${set}),aiNotes(aiApps(T),'Gallery')`)).map((n) => [n[2], text(n[3])]); };
  const N = notes(TOPIC);
  assert.deepEqual(N.map((n) => n[0]), ['Without preinstalled apps: Singapore leads', 'India has the most apps', 'Singapore gets the most per app', 'New apps: Vietnam leads', 'Some room for new apps']);
  assert.match(N[0][1], /^App g\.photos comes with new phones\. Without it Singapore has 77% of the daily installs, with 3 apps\.$/);
  assert.match(N[1][1], /^12 of 21 apps \(57%\), but 2\.3% of the daily installs: about 20 a day per app\.$/);
  assert.match(N[2][1], /^About 800 a day for each of its 3 apps; the average here is 481\.$/);
  assert.match(N[3][1], /^91% of the installs of new apps \(30 days or younger\) with 3 of 5 new apps\.$/);
  assert.match(N[4][1], /^New apps get 3\.3% of all daily installs here\. The best one: App n\.one \( Vietnam \), 200 a day, 3 days after its release\.$/);
  // chosen "without preinstalled": not said again
  assert.doesNotMatch(notes(TOPIC, '{np:1}').map((n) => n[0]).join(), /preinstalled/);
  assert.deepEqual(notes({ ...TOPIC, apps: [] }), []);
  assert.deepEqual(notes({ ...TOPIC, apps: TOPIC.apps.map((a) => ({ ...a, dc: undefined })) }), []);
  assert.deepEqual(notes({ ...TOPIC, apps: [one('a', 'in', 0), one('b', 'us', 0)] }), []);
  c("Object.assign(AI,{w:'all',np:0,m:'d'})");
});

test("page: the analysis writes every name as text; a topic's and all topics' tables give the counted numbers", () => {
  const X = '"><img src=x onerror=1>';
  const evil = { topic: { id: 'gallery', label: X }, apps: [one('x.' + 1, 'sg', 900, { t: X, dev: X, dc: 'sg' }), one('x.2', X, 300, { t: X, dev: X }), ...Array.from({ length: 6 }, (_, i) => one('x.n' + i, 'in', 10 + i, { age: 5, t: X }))] };
  Object.assign(C, { E: evil, T: TOPIC });
  c("D=E;TI={topics:[{id:'gallery',label:'Gallery'},{id:'x',label:E.topic.label},{id:'later',label:'Not loaded'}]};cache.set('gallery',T);cache.set('x',E);AI.open='sg'");
  const page1 = c('aiOne().join("")');
  assert.doesNotMatch(page1, /<img src=x|onerror=1>/);
  assert.doesNotMatch(c('aiAll().join(\"\")'), /<img src=x|onerror=1>/);
  assert.match(text(page1), /Singapore leads/);
  c("D=T;AI.open=''");
  assert.match(text(c('aiOne()[0]')), /^United States leads Gallery 70% of all daily installs with 2 of 21 apps\. Most of it is one app: App g\.photos \(7K a day\)\.$/);
  // countries down, topics across (only the ones that are here): the share, and the number of apps
  c("TI={topics:[{id:'gallery',label:'Gallery'}]}");
  const all = c('aiAll()[1]');
  const row = (n) => text((all.split('<tr>').find((r) => r.includes(`<span>${n}</span>`)) || '').split('</tr>')[0]);
  assert.deepEqual(['United States', 'Singapore', 'India'].map(row), ['United States 70% 2', 'Singapore 24% 3', 'India 2.3% 12']);
  assert.match(text(c('aiAll()[0]')), /^United States leads 1 of your 1 topics By daily installs\. India has the most apps: 12 of 21\.$/);
});

// ---- Companies (made-up ones): the list that the panel's program gives, { c: names, a: developer -> place(s), p: app -> place(s) }.
const LIST = { c: ['Acme', 'Bold & Co', 'Zebra <b>'], a: { 'Dev b.one': 0, 'Dev b.two': 0, 'Dev i.n0': 1, 'Dev i.n1': [1, 2], 'Dev n.one': 2, constructor: 0 }, p: { 'b.three': 1, 'i.n1': [2, 0] } };
const withList = (l, f) => { C.LL = l; c('CO=LL;Q.value="";RT={t:"gallery",s:"",app:""}'); try { return f(); } finally { c("CO=null;Q.value='';aiBy('c');Object.assign(AI,{v:'one',w:'all',m:'d',np:0,open:null,more:0});AIN.c=0;AIN.o=1"); } };

test("page: an app's company: by its developer's name, or by the app itself; two companies: both; no list: nothing of it", () => {
  const names = (id, dev) => J(c(`coN(${JSON.stringify({ id, dev })})`));
  assert.deepEqual(names('b.one', 'Dev b.one'), []);
  assert.equal(c("coChip({id:'b.one',dev:'Dev b.one'})+coLine({id:'b.one',dev:'Dev b.one'})+coBar('apps')"), '');
  withList(LIST, () => {
    assert.deepEqual(names('b.one', 'Dev b.one'), ['Acme']);
    // (the app itself comes before its developer's name)
    assert.deepEqual(names('i.n1', 'Dev i.n1'), ['Zebra <b>', 'Acme']);
    assert.deepEqual(names('x.new', 'Dev i.n1'), ['Bold & Co', 'Zebra <b>']);
    assert.deepEqual([names('b.three', 'Nobody'), names('x.y', 'Nobody'), names('toString', 'hasOwnProperty'), names('x', undefined)], [['Bold & Co'], [], [], []]);
    // on a card: the first name and how many more; the names as text; the one that the search box asks for comes first
    const chip = (id) => c(`coChip({id:'${id}',dev:'Dev ${id}'})`);
    assert.equal(text(chip('b.one')), 'Company Acme');
    assert.equal(text(chip('i.n1')), 'Company Zebra &#60;b&#62; +1');
    assert.match(chip('i.n1'), /title="Companies: Zebra &#60;b&#62;, Acme"/);
    c("Q.value=' Company: ACME '");
    assert.equal(text(chip('i.n1')), 'Company Acme +1');
    // on an app's page: a line for each, with what more() adds
    const line = c("coLine({id:'i.n1',dev:''},i=>'['+i+']')");
    assert.deepEqual(line.split('</p>').slice(0, -1).map(text), ['Company Zebra &#60;b&#62; [2]', 'Company Acme [0]']);
    assert.doesNotMatch(line + chip('i.n1'), /<b><b>|Zebra <b>/);
  });
});

test('page: the filter finds a company by its name; "company: NAME" = exactly its apps, with the way back to all', () => {
  const L = TOPIC.apps.map((a) => ({ ...a }));
  C.L = L;
  const find = (q) => J(c(`Q.value=${JSON.stringify(q)};L.filter(coFind(Q.value.trim().toLowerCase())).map(a=>a.id)`));
  // without a list the words mean nothing special
  assert.deepEqual([find('dev b.'), find('company: acme')], [['b.one', 'b.two', 'b.three'], []]);
  withList(LIST, () => {
    assert.deepEqual(find('acme'), ['b.one', 'b.two', 'i.n1']);
    assert.deepEqual(find('dev b.'), ['b.one', 'b.two', 'b.three']);
    assert.deepEqual(find('company: Acme'), ['b.one', 'b.two', 'i.n1']);
    assert.deepEqual(find('company:bold & co'), ['b.three', 'i.n0']);
    // a part of a name while it is typed; nothing after it: the apps of all of them
    assert.deepEqual(find('company: ze'), ['i.n1', 'n.one']);
    assert.deepEqual(find('company:'), ['b.one', 'b.two', 'b.three', 'i.n0', 'i.n1', 'n.one']);
    assert.deepEqual(find('company: nobody'), []);
    const bar = (q) => c(`Q.value=${JSON.stringify(q)};coBar('apps')`);
    assert.equal(text(bar('company: zebra <b>')), 'Only apps of Company Zebra &#60;b&#62; Show all apps');
    assert.equal(text(bar('company:')), 'Only apps of the companies in the list Show all apps');
    assert.deepEqual([bar('acme'), bar('company: ze'), bar('')], ['', '', '']);
  });
  // a name that is also the beginning of another one: only its own apps
  withList({ c: ['Bold', 'Bold Labs'], a: { 'Dev b.one': 0, 'Dev b.two': 1 }, p: {} }, () => assert.deepEqual([find('company: bold'), find('bold')], [['b.one'], ['b.one', 'b.two']]));
});

// ---- The main search on every page, the country button and the filter of the open list.
const bar = (o = {}) => {
  const el = new Proxy({}, { get: (t, id) => (t[id] ||= { value: '', placeholder: '', innerHTML: '', textContent: '', hidden: false, cls: {}, at: {}, contains: () => false, classList: { toggle: (c, on) => { t[id].cls[c] = on; } }, setAttribute: (k, v) => { t[id].at[k] = v; }, querySelector: () => null }) });
  const c = vm.createContext({ __el: (id) => el[id], document: { activeElement: null }, CSS: { escape: String }, matchMedia: () => ({ matches: !!o.phone }) });
  vm.runInContext(["let XCC='',lastCt='',D={rankTerm:'gallery',geo:{}};", 'const $=id=>__el(id);', ...['esc', 'own', 'fmt', 'lc', 'XID', 'xDec', 'xWords', 'xParse', 'xAddr', 'xFind', 'xTry', 'CO', 'coI', 'coAsk', 'DCO', 'fgI', 'GLB', 'CN', 'CNA', 'cname', 'cin', 'cty', 'cbar', 'ctB', 'ctPut', 'ctShow', 'PHN', 'QN', 'qPut', 'qBar'].map(decl)].join('\n'), c);
  return { el, x: (code) => vm.runInContext(code, c) };
};
// what stands on the button after a list was put in (the chosen one is found in the list's own text)
const chosen = (el) => { const b = /<button [^>]*data-c="([^"]*)" aria-pressed="true"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/.exec(el.ctabs.innerHTML); return { dataset: { c: b[1] }, querySelector: () => ({ textContent: b[2].replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n)) }) }; };

test('page: the main search stands in the header, outside of every section; the countries stand only in the list of their button', () => {
  const head = /<header>([\s\S]*?)<\/header>/.exec(html)[1];
  const hd = head.slice(head.indexOf('<div class="w hd"'), head.indexOf('<div class="w', head.indexOf('<div class="w hd"') + 5));
  assert.equal((html.match(/id="sf"/g) || []).length, 1);
  assert.match(hd, /<form id="sf" role="search"><input id="sk" [^>]*placeholder="Search all of Google Play"[\s\S]*?Live<\/span><button [^>]*id="sgo">Search<\/button><\/form>/);
  // nothing of a section's styles hides it (body.mk, body.sx, body.ga)
  assert.doesNotMatch(html.slice(0, html.indexOf('</style>')), /body[^{}]*#sf[^{}]*\{[^}]*display:none/);
  assert.match(html, /<div class="cty" id="cty"><button [^>]*id="ctyb"[^>]*aria-expanded="false" aria-controls="ctyp"><\/button><div class="ctyp" id="ctyp" hidden><div class="ctabs" id="ctabs" /);
});

test('page: the country button shows the chosen country; its list has a flag for each, and says what the numbers are', () => {
  const { el, x } = bar();
  const put = (code) => { el.ctabs.querySelector = (q) => (q === 'small' ? (/<small>/.test(el.ctabs.innerHTML) ? {} : null) : chosen(el)); x(code); };
  put("ctPut(ctB('','','All countries',1333)+ctB('in','',cname('in'),73))");
  assert.match(el.ctabs.innerHTML, /^<button type="button" data-c="" aria-pressed="true" title="All countries"><i class="glb"><svg[\s\S]*?<\/i><span>All countries<\/span><small>1,333<\/small><\/button><button type="button" data-c="in" aria-pressed="false" title="India"><img class="fg" src="flags\/in\.webp" loading="lazy" alt=""[^>]*><span>India<\/span><small>73<\/small><\/button>$/);
  assert.match(el.ctyb.innerHTML, /^<i class="glb"><svg[\s\S]*?<\/i><span>All countries<\/span><svg class="cv"/);
  assert.deepEqual([el.ctyb.cls.on, el.ctyb.at['aria-label']], [false, 'Country: All countries']);
  assert.match(el.ctyn.textContent, /^Number = apps of this list that are in the charts or the search of Google Play there, or were found there by the tracker\.$/);
  // a country: its flag and name on the button; without numbers (Market, Search) no line about them
  put("ctPut(ctB('','in','Worldwide')+ctB('in','in',cname('in')))");
  assert.match(el.ctyb.innerHTML, /^<img class="fg" src="flags\/in\.webp" alt=""[^>]*><span>India<\/span>/);
  assert.deepEqual([el.ctyb.cls.on, el.ctyb.at['aria-label'], el.ctyn.textContent], [true, 'Country: India', '']);
  // the same list again: nothing is written
  el.ctyb.innerHTML = 'as it was';
  put("ctPut(ctB('','in','Worldwide')+ctB('in','in',cname('in')))");
  assert.equal(el.ctyb.innerHTML, 'as it was');
  put("ctPut(ctB('x','x','<img src=x>&\"'))");
  assert.doesNotMatch(el.ctabs.innerHTML + el.ctyb.innerHTML, /<img src=x>/);
  // open and closed, also for screen readers
  x('ctShow(true)');
  assert.deepEqual([el.ctyp.hidden, el.ctyb.at['aria-expanded']], [false, 'true']);
  x('ctShow(false)');
  assert.deepEqual([el.ctyp.hidden, el.ctyb.at['aria-expanded']], [true, 'false']);
});

test('page: the line of a chosen country says in small print what its apps and numbers are', () => {
  const { x } = bar();
  assert.equal(text(x("cbar('in')").replace(/<img[^>]*>/, '')), 'India : apps ranked in India (top charts or "gallery" search) or found there by the tracker. Installs and /day = Google\'s exact worldwide numbers; "est." = our estimate for India, not Google data.');
  assert.match(x("cbar('in')"), /^<p class="ctn"><img class="fg"/);
  // (a topic without estimates per country does not speak of them)
  assert.doesNotMatch(x("D={rankTerm:'<b>'};cbar('in')"), /est\.|"<b>"/);
});

test('page: the filter says how many apps it looks in, and while words stand in it that it looks only there, with the way to all of Google Play', () => {
  const { el, x } = bar();
  const box = (n, w) => { x(`qPut(${n},'${w}')`); return el.q.placeholder; };
  assert.deepEqual([box(333, 'apps'), box(1234, 'games'), box(1, 'apps'), box(0, 'apps')], ['Filter these 333 apps', 'Filter these 1,234 games', 'Filter this list', 'Filter this list']);
  assert.equal((({ el: e, x: y }) => (y("qPut(333,'apps')"), e.q.placeholder))(bar({ phone: true })), 'Filter 333 apps');
  const line = (q, n, all, w = 'apps') => { el.q.value = q; return x(`qBar(${n},${all},'${w}')`); };
  const link = (h) => /<a href="([^"]*)">([^<]*)<\/a>/.exec(h)?.slice(1);
  let h = line(' vault ', 40, 333);
  assert.equal(text(h), '40 of these 333 apps match vault . The filter looks only in this list. Search all of Google Play for "vault" ›');
  assert.deepEqual(link(h), ['#search/ww/vault', 'Search all of Google Play for "vault" ›']);
  assert.match(text(line('x', 1, 1200, 'games')), /^1 of these 1,200 games matches x \./);
  assert.match(text(line('x', 1, 1)), /^1 of this 1 app matches x \./);
  // no words, nothing found (the list says so itself), a company's own line: none
  x("CO={c:['Acme'],a:{},p:{}}");
  assert.deepEqual([line('', 333, 333), line('  ', 333, 333), line('zz', 0, 333), line('company: Acme', 4, 333)], ['', '', '', '']);
  // a country that was open in Search before does not come along; a Play Store link or an app ID opens that app
  x("XCC='in'");
  assert.equal(link(line('photo lock', 3, 9))[0], '#search/ww/photo%20lock');
  assert.equal(link(line('https://play.google.com/store/apps/details?id=com.example.one&hl=en', 1, 9))[0], '#search/app/com.example.one');
  el.q.value = 'com.example.one';
  assert.equal(link(x('xTry()'))[0], '#search/app/com.example.one');
  // (the main search stays in the country that is open)
  assert.equal(x("xFind('photo lock')"), 'in/photo%20lock');
  h = line('<img src=x>"', 2, 9);
  assert.doesNotMatch(h, /<img/);
  assert.equal(link(line('???', 2, 9)), undefined);
});

test("page: the company button offers the companies of the open list, each with its number of apps; none there: no button", () => {
  const sel = { value: '', innerHTML: '', set: 0 };
  const cls = new Set();
  const box = { hidden: true, innerHTML: '', classList: { toggle: (k, on) => (on ? cls.add(k) : cls.delete(k)) }, get firstChild() { return this.innerHTML ? {} : null; }, lastChild: sel };
  const x = vm.createContext({ Q: { value: '' }, box, L: TOPIC.apps, LL: LIST });
  vm.runInContext(["const $=id=>id==='cs'?box:Q;", ...['esc', 'fmt', 'own', 'CO', 'coI', 'coN', 'COV', 'coAsk', 'COH', 'coSel'].map(decl)].join('\n'), x);
  const run = (q, l = 'L') => { vm.runInContext(`Q.value=${JSON.stringify(q)};coSel(${l})`, x); return [box.hidden, cls.has('on'), [...sel.innerHTML.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((m) => m[1] + ':' + m[2]), sel.value]; };
  assert.deepEqual(run(''), [true, false, [], '']); // no list of companies
  vm.runInContext('CO=LL', x);
  const all = [':All apps', '*:Any company (6)', '0:Acme (3)', '1:Bold &#38; Co (2)', '2:Zebra &#60;b&#62; (2)'];
  assert.deepEqual(run(''), [false, false, all, '']);
  assert.deepEqual([run('App'), run('company:'), run(' Company: ACME'), run('company: ac')].map((r) => [r[1], r[3]]), [[false, ''], [true, '*'], [true, '0'], [true, '-1']]);
  // the chosen company has nothing in this list: it stays among the choices, and the button in sight
  assert.deepEqual(run('company: zebra <b>', 'L.slice(2,4)'), [false, true, [':All apps', '*:Any company (2)', '0:Acme (2)', '2:Zebra &#60;b&#62; (0)'], '2']);
  assert.deepEqual(run('company: zebra <b>', '[]').slice(0, 2), [false, true]);
  assert.equal(run('', '[]')[0], true);
});

test('page: the analysis by company: apps, accounts and installs of each; an app of two counts for both, the rest is one last row', () => {
  withList(LIST, () => {
    C.T = TOPIC;
    const S = J(c("aiSum(aiApps(T),'d','o')"));
    assert.deepEqual([S.N, S.V], [21, 10100]);
    assert.deepEqual(S.rows.map((r) => [r.c, r.a, r.s, r.v]), [['0', 3, 3, 2025], ['1', 2, 2, 425], ['2', 2, 2, 225], ['', 15, 14, 7450]]);
    // what is shown: the companies together count each app once (6 apps, 2650 a day); preinstalled apps are left out from the start
    c("D=T;aiBy('o')");
    const [head, body] = J(c('aiOne()'));
    assert.equal(text(head), 'A Acme: the top company in Gallery 65% of all daily installs (without preinstalled apps) with 3 of 20 apps on 3 accounts. All 3 companies here together: 85% with 6 apps.');
    const rows = body.slice(body.indexOf('<ol'), body.indexOf('</ol>')).split('</li>').slice(0, -1);
    assert.deepEqual(rows.map(text), ['A Acme 65% 3', 'B Bold &#38; Co 14% 2', 'Z Zebra &#60;b&#62; 7.3% 2', '– Other developers 15% 14']);
    assert.match(body, /data-anp checked>/);
    // an open company: its accounts, its apps, and the way to its list
    c("AI.open='0'");
    const open = c('aiOne()[1]');
    assert.match(text(open), /3 Play Console accounts: Dev b\.one, Dev b\.two, Dev i\.n1 · 2K installs a day App b\.one 1\.1K\/day App b\.two 900\/day App i\.n1 25\/day Show its apps in the list/);
    assert.match(open, /data-aq="Acme"/);
    // the countries keep their own numbers and their own choice
    c("aiBy('c');AI.open=null");
    assert.match(text(c('aiOne()[0]')), /^United States leads Gallery 70% of all daily installs with 2 of 21 apps\./);
    c("aiBy('o');AIN.o=0;aiBy('o')");
    assert.match(text(c('aiOne()[0]')), /^A Acme: the top company in Gallery 20% of all daily installs with 3 of 21 apps on 3 accounts\./);
    // all topics: a row for all of them, then each company; framed = the topic's top company
    c("aiBy('o');AIN.o=1;aiBy('o');TI={topics:[{id:'gallery',label:'Gallery'}]};cache.set('gallery',T)");
    const all = J(c('aiAll()'));
    assert.equal(text(all[0]), 'A Acme: the top company in 1 of 1 topics By daily installs, without preinstalled apps. Acme has the most apps: 3 . All 3 companies together have 6 of 20.');
    const tr = all[1].slice(all[1].indexOf('<tbody>'), all[1].indexOf('</tbody>')).split('</tr>').slice(0, -1);
    assert.deepEqual(tr.map(text), ['All companies 85% 6', 'A Acme 65% 3', 'B Bold &#38; Co 14% 2', 'Z Zebra &#60;b&#62; 7.3% 2']);
    assert.deepEqual(tr.map((x) => / w"/.test(x)), [false, true, false, false]);
    // no company here: said so, and no empty table
    c('CO={c:["Acme"],a:{},p:{}}');
    assert.match(text(c('aiOne().join("")')), /^No company in Gallery None of the 20 apps belongs to a company of the list\..*No apps here with these choices\./);
    assert.match(text(c('aiAll()[0]')), /^All topics None of these apps belongs to a company of the list\.$/);
  });
});

test('page: what stands out among the companies: each sentence is a number of the topic, every name is text', () => {
  const notes = (l, t = TOPIC) => withList(l, () => { C.T = t; return J(c("aiBy('o');coNotes(aiApps(T))")).map((n) => [n[2], text(n[3])]); });
  const N = notes(LIST);
  assert.deepEqual(N, [
    ['Acme uses the most accounts', 'Its 3 apps here are on 3 Play Console accounts: Dev b.one, Dev b.two and Dev i.n1.'],
    ['Acme gets the most per app', 'About 675 a day for each of its 3 apps; the average of the companies is 442.'],
    ['1 new app in the last 30 days', 'App n.one (Zebra &#60;b&#62;), 200 a day.'],
    ['The biggest developer outside the list', 'Google : 100 a day (3.2%) with App g.tiny . It belongs to no company of the list.'],
  ]);
  // a company with many apps and few installs, and one with few apps and many installs
  const many = { ...LIST, a: { ...LIST.a, ...Object.fromEntries([2, 3, 4, 5, 6, 7].map((i) => ['Dev i.n' + i, 1])) } };
  const M = notes(many);
  assert.deepEqual(M.map((n) => n[0]), ['Bold & Co uses the most accounts', 'Bold & Co has the most apps', 'Acme gets the most per app', '1 new app in the last 30 days', 'The biggest developer outside the list']);
  assert.match(M[1][1], /^8 of the 12 apps of companies, with 19% of the daily installs: about 72 a day per app\.$/);
  // new apps: of one company most of all, or of several alike
  const nw = (a) => notes({ ...LIST, a }).find((n) => /new app/.test(n[0]));
  assert.deepEqual(nw({ 'Dev n.one': 2, 'Dev n.two': 2, 'Dev n.three': 0 }), ['Zebra <b> brings out the most new apps', '2 of the 3 new apps of companies (30 days or younger). The best one: App n.one (Zebra &#60;b&#62;), 200 a day.']);
  assert.deepEqual(nw({ 'Dev n.two': 2, 'Dev n.three': [0, 1] }), ['2 new apps in the last 30 days', 'Released by 3 companies. The best one: App n.two (Zebra &#60;b&#62;), 60 a day.']);
  // nothing in the list, nothing counted: nothing said
  assert.deepEqual([notes({ c: ['Acme'], a: {}, p: {} }), notes(LIST, { ...TOPIC, apps: [one('b.one', 'sg', 0)] })], [[], []]);
  const X = '"><img src=x onerror=1>';
  const evil = { topic: { id: 'gallery', label: X }, apps: [one('x.1', 'sg', 900, { t: X, dev: X, age: 5 }), one('x.2', 'in', 300, { t: X, dev: X + 2 }), one('x.3', 'in', 200, { t: X, dev: X + 3, age: 3 }), one('x.4', 'in', 5000, { t: X, dev: X + 4 })] };
  withList({ c: [X, 'B' + X], a: { [X]: 0, [X + 2]: [0, 1], [X + 3]: 1 }, p: {} }, () => {
    C.E = evil;
    c("D=E;TI={topics:[{id:'gallery',label:E.topic.label}]};cache.set('gallery',E);aiBy('o');AI.open='0'");
    const h = c("aiOne().join('')+aiAll().join('')+coChip(E.apps[1])+coLine(E.apps[1])+(Q.value='company: '+CO.c[0],coBar('apps'))");
    assert.ok(h.length > 3000);
    assert.doesNotMatch(h, /<img src=x|onerror=1>/);
    c('D=T');
  });
});

test("page: the list of companies: only one of the right shape is taken; one of over an hour ago is asked for again; the page is drawn again only for something new", async () => {
  const el = { value: '' };
  let now = 1e12, answer = '', status = 200;
  const asked = [], drawn = [];
  const x = vm.createContext({ $: () => el, Date: { now: () => now }, ask: async (u, o) => { asked.push([u, o?.cache || '']); if (status === 'down') throw new Error('net'); return new Response(answer, { status }); }, TI: { topics: [{ id: 'gallery' }] }, xAgain: () => drawn.push('list'), aiDraw: (k) => drawn.push(k) });
  vm.runInContext(['isO', 'CO', 'coLoad'].map(decl).join('\n'), x);
  const load = async (o) => { asked.length = drawn.length = 0; await vm.runInContext('coLoad', x)(o); await settle(); return [asked.map((a) => a[1]), drawn.length, J(vm.runInContext('CO&&CO.c', x))]; };
  const list = (o = {}) => JSON.stringify({ at: now, c: ['Acme'], a: { 'Acme Studio': 0 }, p: {}, ...o });
  // no such tool (404), no answer, not a list, or one that cannot be right: as if there were none
  for (const [st, a] of [[404, 'not found'], ['down', ''], [200, '<html>'], [200, '{}'], [200, 'null'], [200, list({ c: [] })], [200, list({ c: [1] })], [200, list({ c: [''] })], [200, list({ a: { X: 1 } })], [200, list({ a: { X: [0, -1] } })], [200, list({ p: { X: '0' } })], [200, list({ p: null })], [200, list({ a: [0] })]]) {
    [status, answer] = [st, a];
    assert.deepEqual(await load(), [[''], 0, null], String(a));
  }
  status = 200;
  answer = list();
  assert.deepEqual(await load(), [[''], 1 + 1, ['Acme']]);
  assert.equal(asked[0][0], 'logins/companies.json');
  // the same list, made again later: nothing is drawn; a new name: drawn
  now += 60e3;
  answer = list();
  assert.deepEqual(await load({ cache: 'no-cache' }), [['no-cache'], 0, ['Acme']]);
  answer = list({ c: ['Acme Group'] });
  assert.deepEqual(await load({ cache: 'no-cache' }), [['no-cache'], 2, ['Acme Group']]);
  // the browser's copy is of over an hour ago: shown, and asked for again (once)
  now += 36e5 + 1;
  answer = JSON.stringify({ at: 1, c: ['Old'], a: {}, p: {} });
  assert.deepEqual(await load(), [['', 'no-cache'], 2, ['Old']]);
  // the answer fails later: the list stays
  status = 502;
  assert.deepEqual(await load({ cache: 'no-cache' }), [['no-cache'], 0, ['Old']]);
});

// ---- After call: ac/marks.json (scripts/aftercall-job.mjs), { <appId>: { y, why, v, u, q, w, s, k, ov, on, off } }.
const MARKS = {
  'b.one': { y: 1, v: '1.4', u: '2026-12-20', q: 'Smart after call screen: see your photos & notes.', w: 'after call screen', ov: 1, on: '2026-12-20' },
  'b.two': { y: 1, v: '', u: '', s: [3, 5], k: ['abc_-1/x', 'bad key"'] },
  'i.n0': { y: 0, why: 'p', v: '2.0', u: '2026-12-01', q: 'With after call screen.', w: 'after call screen' },
  'i.n1': { y: 0, why: 't', v: '3', u: '2026-12-10', off: '2026-12-10' },
  'gone.one': { y: 1, v: '1', u: '2026-01-01', q: 'After call.', w: 'After call' },
  constructor: { y: 1 },
};
const withMarks = (m, f) => { C.MM = m; c('AC=MM;RT={t:"gallery",s:"",app:""}'); try { return f(); } finally { c("AC=null;ACAT=0;ACF='';aiBy('c');Object.assign(AI,{v:'one',w:'all',m:'d',np:0,open:null,more:0})"); } };

test('page: the after-call mark: only for apps whose latest version has it, in the grid, the table and on the app page; no list: nothing of it', () => {
  const all = (id) => c(`acMark({id:'${id}'})+acBdg({id:'${id}'})+acSec({id:'${id}'})`);
  assert.equal(all('b.one'), '');
  withMarks(MARKS, () => {
    const mark = c("acMark({id:'b.one'})");
    assert.equal(text(mark), 'After call');
    assert.match(mark, /class="cem" title="After call: it opens a screen of its own when a phone call ends \(version 1\.4\)"/);
    assert.match(c("acMark({id:'b.two'})"), /when a phone call ends"/);
    assert.equal(text(c("acBdg({id:'b.one'})")), 'After call');
    for (const id of ['i.n0', 'i.n1', 'x.unknown', 'toString']) assert.equal(c(`acMark({id:'${id}'})+acBdg({id:'${id}'})`), '', id);
    // the filter: with, without (the ones that had it before are without it), not in the latest version any more
    const fit = (k) => J(c(`ACF='${k}';['b.one','b.two','i.n0','x'].filter(i=>acIn({id:i}))`));
    assert.deepEqual([fit('y'), fit('n'), fit('r'), fit('')], [['b.one', 'b.two'], ['i.n0', 'x'], ['i.n0'], ['b.one', 'b.two', 'i.n0', 'x']]);
  });
});

test('page: after call on an app page: how it is known, or why the latest version has it no more; every text of a listing as text', () => {
  const sec = (id) => c(`acSec({id:'${id}'})`);
  withMarks(MARKS, () => {
    assert.equal(sec('x.unknown'), '');
    assert.equal(text(sec('b.one')), 'After call Yes, in the latest version version 1.4 · updated 20 Dec 2026 The description names it “Smart after call screen : see your photos &#38; notes.” The latest version can do it Version 1.4 has permission to see when a phone call ends, and to open over other apps. It opens a screen of its own when a phone call ends. It came with the update of 20 Dec 2026. Checked again with every update of the app.');
    // only its screenshots show it, no version known; a picture's address that cannot be right is left out
    const two = sec('b.two');
    assert.equal(text(two), 'After call Yes, in the latest version The description does not name it Only its screenshots show it. Screenshots 3 and 5 show it The words were read from the picture. The latest version can do it The latest version has permission to see when a phone call ends. It opens a screen of its own when a phone call ends. Checked again with every update of the app.');
    assert.deepEqual([...two.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]), ['https://play-lh.googleusercontent.com/abc_-1/x=h440-rw']);
    assert.match(text(sec('i.n0')), /^After call Not in the latest version version 2\.0 · updated 1 Dec 2026 The description still names it “With after call screen \.” The latest version cannot do it Version 2\.0 has no permission to see phone calls, so the screen cannot open\. The mark on its icon comes back when an update brings it back\.$/);
    assert.match(text(sec('i.n1')), /Nothing names it any more The description and the screenshots of version 3 do not show it\. It went away with the update of 10 Dec 2026\. The mark/);
  });
  // a state the page does not know (a later file): nothing
  withMarks({ a: { y: 2, q: 'After call' }, b: { q: 'After call' } }, () => assert.equal(sec('a') + sec('b') + c("acMark({id:'a'})+acBdg({id:'a'})"), ''));
  withMarks({ a: { y: 0, why: 'n', v: '4', u: '2026-12-11', off: '2026-12-11' } }, () => assert.match(text(sec('a')), /The latest version removed it The developer says so in "What's new" of version 4\. It went away/));
  const X = '"><img src=x onerror=1>';
  withMarks({ a: { y: 1, v: X, u: X, q: X + ' after call ' + X, w: X, s: [X, 2], k: [X, 'x"onerror=1'], on: X, off: X }, b: { y: 0, why: X, v: X, u: X, q: 5, w: {}, s: X, k: X, off: X }, c: X, d: null }, () => {
    const h = ['a', 'b', 'c', 'd'].map((i) => c(`acSec({id:'${i}'})+acMark({id:'${i}'})`)).join('');
    assert.ok(h.length > 1500);
    assert.doesNotMatch(h, /<img src=x|onerror=1>|"onerror/);
  });
});

test('page: the after-call button: the number of apps with it in the open list, its choices, and no button where there is none', () => {
  const cls = new Set(), sel = { value: '' };
  const box = { hidden: true, innerHTML: '', classList: { toggle: (k, on) => (on ? cls.add(k) : cls.delete(k)) }, lastChild: sel };
  const x = vm.createContext({ box, L: TOPIC.apps, MM: MARKS });
  vm.runInContext(['const $=()=>box;', ...['esc', 'fmt', 'own', 'AC', 'ACP', 'acX', 'ACF', 'acIn', 'acSel'].map(decl)].join('\n'), x);
  const run = (k, l = 'L') => { vm.runInContext(`ACF='${k}';acSel(${l})`, x); return [box.hidden, cls.has('on'), text(box.innerHTML.replace(/<select[\s\S]*/, '')), [...box.innerHTML.matchAll(/<option value="(\w*)">([^<]*)</g)].map((m) => m[1] + ':' + m[2]), sel.value]; };
  assert.equal(run('')[0], true); // no marks (yet)
  vm.runInContext('AC=MM', x);
  const opts = [':All apps (22)', 'y:With after call (3)', 'n:Without after call (19)', 'r:Not in the latest version (2)'];
  assert.deepEqual(run(''), [false, false, 'After call 3', opts, '']);
  assert.deepEqual([run('y'), run('n'), run('r')], [[false, true, 'After call 3', opts, 'y'], [false, true, 'Without after call 19', opts, 'n'], [false, true, 'After call: gone 2', opts, 'r']]);
  // a list without any: no button; but while the filter is on it stays, so that it can be taken off
  assert.equal(run('', 'L.slice(-3,-1)')[0], true);
  assert.deepEqual(run('y', 'L.slice(-3,-1)').slice(0, 3), [false, true, 'After call 0']);
});

test('page: the analysis by after call: the apps with it against the others, and all topics; removed apps are not counted', () => {
  C.T = { ...TOPIC, apps: TOPIC.apps.map((a) => (a.id === 'b.one' ? { ...a, score: 4.6, ratings: 900, ads: true } : a.id === 'b.two' ? { ...a, score: 4.4, ratings: 60, age: 3 } : a.id === 'n.one' ? { ...a, score: 3, ratings: 10 } : a)) };
  withMarks(MARKS, () => {
    c("D=T;A=T.apps;aiBy('a')");
    const [head, body] = J(c('acOne()'));
    assert.equal(text(head), '2 of 20 apps in Gallery have after call They get 65% of all daily installs (without preinstalled apps).');
    assert.match(text(body), /Share of apps 10% Share of installs 65% With after call Without Apps 2 18 Installs a day per app 1K 61 Average rating 4\.5 ★ — Apps that show ads 50% 0% New apps \(30 days or younger\) 1 5 Apps with after call App b\.one Dev b\.one 1\.1K\/day App b\.two Dev b\.two 900\/day Show all 3 in the list Not in the latest version any more App i\.n\d Dev i\.n\d (since 10 Dec 2026|update of 1 Dec 2026) App i\.n\d/);
    assert.match(body, /data-acf="y"/);
    // only new apps, total installs
    c("AI.w='new';AI.m='n'");
    assert.match(text(c('acOne()[0]')), /^1 of 6 apps in Gallery have after call They get \d+% of all total installs/);
    c("AI.w='all';AI.m='d';TI={topics:[{id:'gallery',label:'Gallery'},{id:'x',label:'Other <b>'},{id:'later',label:'Not loaded'}]};cache.set('gallery',T);cache.set('x',{topic:{id:'x'},apps:[]});ACAT=Date.now()");
    const all = J(c('acAll()'));
    assert.equal(text(all[0]), '2 of 20 apps have after call Most in Gallery : 65% of its daily installs.');
    assert.match(text(all[1]), /Topic Apps Of its apps Of its installs Gallery 2 10% 65% Other &#60;b&#62; 0 0% 0% After call = the app opens a screen of its own when a phone call ends\. .+; checked \d+ \w+, \d\d:\d\d\. An app that names it nowhere is not found\./);
    c("cache.delete('x')");
  });
  // none in the topic: said so, no empty table
  withMarks({}, () => {
    c("D=T;A=T.apps;aiBy('a')");
    const h = J(c('acOne()'));
    assert.match(text(h[0]), /^No app with after call in Gallery No description or screenshot names it\.$/);
    assert.doesNotMatch(h[1], /<table/);
  });
});

test('page: the after-call marks: taken only in their right shape, asked for again in time, drawn again only when something is new', async () => {
  let now = 1e12, answer = '', status = 200;
  const asked = [], drawn = [];
  const x = vm.createContext({ Date: { now: () => now }, ask: async (u) => { asked.push(u); if (status === 'down') throw new Error('net'); return new Response(answer, { status }); }, TI: { topics: [{ id: 'gallery' }] }, xAgain: () => drawn.push('list'), aiDraw: () => drawn.push('ai') });
  vm.runInContext(['isO', 'AC', 'acLoad'].map(decl).join('\n'), x);
  const load = async () => { asked.length = drawn.length = 0; await vm.runInContext('acLoad()', x); return [drawn.length, J(vm.runInContext('AC&&Object.keys(AC)', x))]; };
  for (const [st, a] of [[404, 'x'], ['down', ''], [200, '<html>'], [200, 'null'], [200, '{"v":2,"a":{}}'], [200, '{"v":1}'], [200, '{"v":1,"a":[1]}']]) {
    [status, answer] = [st, a];
    assert.deepEqual(await load(), [0, null], String(a));
  }
  assert.deepEqual(asked, ['ac/marks.json?t=1666666']);
  [status, answer] = [200, JSON.stringify({ v: 1, at: 5, a: { 'a.b': { y: 1 } } })];
  assert.deepEqual(await load(), [2, ['a.b']]);
  assert.deepEqual(await load(), [0, ['a.b']]); // the same again
  now += 36e5;
  answer = JSON.stringify({ v: 1, at: 6, a: { 'a.b': { y: 0 }, 'c.d': { y: 1 } } });
  assert.deepEqual([await load(), asked], [[2, ['a.b', 'c.d']], ['ac/marks.json?t=1666672']]);
  status = 502;
  assert.deepEqual(await load(), [0, ['a.b', 'c.d']]); // a failure later: the marks stay
});

// ---- Topic requests: the other people of the panel ask the owner for a new topic (cloudflare/logins.mjs keeps them).
const q = vm.createContext({ body: new Set(), kept: new Map(), localStorage: null });
q.document = { body: { classList: { contains: (x) => q.body.has(x) } } };
q.localStorage = { getItem: (k) => q.kept.get(k) ?? null, setItem: (k, v) => q.kept.set(k, v) };
vm.runInContext(
  [
    "let RT={t:'gallery',s:'',app:''},TI={topics:[]},QAL=false,QE='',AQ=null,AF={name:'',note:''};",
    ...['esc', 'MON', 'p2', 'when', 'plural', 'DAY', 'ls', 'store', 'XI', 'OKI', 'dHead', 'clean', 'cpl', 'OKT', 'OKS', 'isOwn', 'askK', 'askN', 'askT', 'askSt', 'askW', 'ASKC', 'askChip', 'askList', 'RQI', 'listed', 'askNotes', 'askSeen', 'askHtml', 'askMine', 'askCheck', 'rqHtml'].map(decl),
    lines.slice(lines.findIndex((l) => l.startsWith('const chMsg=')), lines.indexOf('};', lines.findIndex((l) => l.startsWith('const chMsg='))) + 1).join('\n'),
  ].join('\n'),
  q
);
const Q = (code) => vm.runInContext(code, q);
// a request: [id, asked, email, name, note, 0 waits | 1 being added | 2 not added, answered, topic]
const wish = (id, name, st = 0, o = {}) => [id, o.t ?? Date.now() - 36e5, o.by ?? '', name, o.note ?? '', st, o.t1 ?? (st ? Date.now() - 6e4 : 0), o.topic ?? ''];
const asked = (rows, owner = false) => { q.rows = rows; q.body = new Set([owner ? 'own' : 'mem']); q.kept = new Map(); Q("AQ=rows;QAL=false;QE='';RT={t:'gallery',s:'',app:''};TI={topics:[{id:'gallery',label:'Gallery'},{id:'video-player',label:'video player'}]}"); };

test('page: a request of a topic: waits, is being added, is in the panel (also under a like name), or was not added', () => {
  const at = (r) => { q.r = r; return [Q('askSt(r)'), text(Q('askChip(r)')), Q('askW(r)')]; };
  asked([]);
  assert.deepEqual(at(wish('a', 'PDF reader')), ['wait', 'Waiting', true]);
  assert.deepEqual(at(wish('a', 'PDF reader', 1, { topic: 'pdf-reader' })), ['on', 'Being added', false]);
  assert.deepEqual(at(wish('a', 'PDF reader', 2)), ['no', 'Not added', false]);
  // there by the topic's id (the owner gave it another name), by its name, or by one that is written a little differently
  for (const r of [wish('a', 'Movies', 1, { topic: 'video-player' }), wish('a', 'GALLERY'), wish('a', 'Video Players app'), wish('a', 'video-player', 2)]) assert.deepEqual(at(r), ['in', 'Added', false], r[3]);
  assert.deepEqual([at(wish('a', 'Galleria'))[0], at(wish('a', 'app'))[0], at(wish('a', 'Player'))[0]], ['wait', 'wait', 'wait']);
  // not there after 3 hours: the owner has to look again; the person who asked still reads "Being added"
  const late = wish('a', 'PDF reader', 1, { t1: Date.now() - 4 * 36e5, topic: 'pdf-reader' });
  assert.deepEqual(at(late), ['on', 'Being added', false]);
  asked([], true);
  assert.deepEqual(at(late), ['late', 'Not in the panel yet', true]);
});

test('page: what can be asked for: a name as the tracker takes it, not what is there or waits already', () => {
  asked([wish('a', 'PDF reader'), wish('b', 'Compass', 2)]);
  const m = (name) => { q.name = name; return Q('AF.name=name,askCheck()'); };
  for (const x of ['', ' x ', 'n'.repeat(41)]) assert.equal(m(x), 'Use 2–40 characters.');
  assert.match(m('a, b'), /not allowed/);
  assert.match(m('<b>x</b>'), /not allowed/);
  assert.equal(m('?!'), 'Use at least one letter or number.');
  assert.equal(m('video  players'), 'This topic is in the panel already: “video player”.');
  assert.equal(m('pdf Readers'), 'You asked for this one already. It is waiting for the admin.');
  for (const x of ['Compass', 'QR & barcode scanner', 'કેલેન્ડર', 'n'.repeat(40)]) assert.equal(m(x), '', x);
});

test('page: the owner is told what waits; the others get the answers, once', () => {
  const notes = () => J(Q('askNotes()')).map(text);
  asked([wish('a', 'PDF reader', 0, { by: 'friend@example.com', t: new Date(2026, 11, 23, 9, 5).getTime() })], true);
  assert.deepEqual(notes(), ['Topic request: PDF reader friend@example.com · 23 Dec, 09:05 See the request']);
  asked(['A1', 'B2', 'C3', 'D4', 'E5'].map((n) => wish(n, n, 0, { by: 'x@example.com' })), true);
  assert.deepEqual(notes(), ['5 topic requests A1, B2, C3 and 2 more See the requests']);
  asked([wish('a', 'PDF reader', 1, { topic: 'pdf-reader' }), wish('b', 'Compass', 2), wish('c', 'Gallery')], true);
  assert.deepEqual(notes(), []);
  // the others: nothing while it waits or is being added
  asked([wish('a', 'PDF reader'), wish('b', 'Compass', 1)]);
  assert.deepEqual(notes(), []);
  asked([wish('a', 'Video player', 1, { topic: 'video-player' }), wish('b', 'Compass', 2), wish('c', 'Old one', 2, { t: Date.now() - 40 * DAY, t1: Date.now() - 15 * DAY })]);
  assert.deepEqual(notes(), ['The topic you asked for is here: video player . Open it', 'Compass : the admin did not add this topic for now.']);
  // closed, or its topic opened: not shown again; a new answer is
  Q("askSeen('b no')");
  Q("RT.t='video-player'");
  assert.deepEqual(notes(), []);
  Q("RT.t='gallery'");
  assert.deepEqual(notes(), []);
  Q("TI.topics.push({id:'compass',label:'Compass'})");
  assert.deepEqual(notes(), ['The topic you asked for is here: Compass . Open it']);
});

test("page: the requests' dialogs write every name, note and email as text", () => {
  const X = '"><img src=x onerror=1>';
  asked([wish(X, X, 0, { by: X, note: X }), wish('b' + X, X, 2, { by: X, note: X }), wish('c', X, 1, { by: X, note: X })], true);
  const own = Q('rqHtml()');
  assert.match(text(own), /Topic requests Waiting for you \(1\) .+ Add topic .+ Not now .+ Answered .+ Not added .+ Undo .+ Being added .+ Undo/);
  asked([wish(X, X, 0, { note: X }), wish('v', 'Video player', 2)]);
  Q(`AF={name:'${X}',note:'</textarea>${X}'}`);
  const mine = Q("askHtml({k:'ask'})"), sent = Q(`askHtml({k:'ask',sent:'${X}'})`);
  for (const h of [own, Q('askNotes().join("")'), mine, sent]) assert.doesNotMatch(h, /<img|"">|<\/textarea>"/);
  assert.match(text(mine), /Request a topic .+ Send request Your requests .+ Waiting Sent .+ Video player Added Sent .+ Open video player$/);
  assert.doesNotMatch(sent, /<form/);
  // the owner's empty list, and one that could not be loaded
  asked([], true);
  assert.match(text(Q('rqHtml()')), /No requests yet/);
  Q("AQ='err'");
  assert.match(text(Q('rqHtml()')), /Could not load/);
  assert.match(text(Q('askMine()')), /could not be loaded/);
  Q('AQ=null');
  assert.match(text(Q('rqHtml()')), /Loading/);
  assert.equal(Q('askMine()'), '');
});

// ---- Edit topic (Manage): the form, what is sent, and that the tracker (scripts/requests.mjs) reads it.
const many = (name, end = '};') => { const i = lines.findIndex((l) => l.startsWith(`const ${name}=`)); assert.ok(i >= 0, name); return lines.slice(i, lines.indexOf(end, i) + 1).join('\n'); };
const kept = new Map();
const els = {};
const E = vm.createContext({ crypto: globalThis.crypto, __el: (id) => (els[id] ||= { textContent: '', attr: {}, focused: 0, setAttribute(k, v) { this.attr[k] = v; }, focus() { this.focused++; } }), localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } });
vm.runInContext(
  [
    "let TI={repo:'someone/repo',topics:[]},RQ=[],DV=null,ET=null,etTried=false,NT=null,QON=false,sent=[];const $=id=>__el(id),dOpen=v=>{DV=v},send=(a,f)=>{sent.push([a,f])},minTxt=()=>'',when=()=>'now',logHtml=null,ghList=()=>'x',askList=()=>[],MIN=()=>null,nDaily=()=>1;",
    ...['esc', 'fmt', 'own', 'isO', 'MON', 'p2', 'lk', 'hm', 'plural', 'DAY', 'ls', 'store', 'trk', 'tinfo', 'XI', 'OKI', 'dHead', 'clean', 'cpl', 'OKT', 'OKS', 'words', 'repo', 'ACT', 'PW', 'DW', 'FENCE', 'newRef', 'reqText', 'PK', 'pendAll', 'pendAdd', 'pendDone', 'waitBtns', 'badN', 'MINS', 'minFld', 'noRepo', 'NT0', 'ntHtml', 'etL', 'etOpen', 'ETF', 'etHtml', 'etCheck', 'etShow', 'etGo', 'manHtml', 'actInfo', 'actHtml', 'doneHtml'].map(decl),
    many('chMsg'),
    many('badL'),
  ].join('\n'),
  E
);
const EX = (code, o) => { E.o = o; return vm.runInContext(code, E); };
const DRAMA = { id: 'short-drama', label: 'Short drama', track: 'daily', n: 3, edit: { name: 'Short drama', search: ['short drama', 'drama shorts'], must: ['drama', 'reels'], exclude: [], min: 0, local: 16 } };
const topicList = (...l) => { kept.clear(); EX("TI={repo:'someone/repo',topics:o};RQ=[];sent=[];DV=null", l); };
const field = (h, k) => { const m = new RegExp(`<(?:textarea|input)[^>]* id="et-${k}"[^>]*?(?: value="([^"]*)">|>([^<]*)</textarea>)`).exec(h); return m && (m[1] ?? m[2]); };

test('page: Edit topic: the form holds the details as the tracker has them, and says what is built in', () => {
  topicList(DRAMA, { id: 'gallery', label: 'Gallery', edit: { ...DRAMA.edit, name: 'Gallery', must: [], own: 1, local: 1 } }, { id: 'video-player', label: 'video player', track: 'once', edit: { ...DRAMA.edit, name: 'video player', must: ['player'], own: 1, both: 1, local: 0, min: 50000, exclude: ['music', 'x<b'] } });
  const h = (id) => EX(`etOpen('${id}'),etHtml(DV)`);
  const a = h('short-drama');
  assert.deepEqual(J(EX('DV')), { k: 'edit', id: 'short-drama' });
  assert.deepEqual(['name', 'search', 'must', 'exclude'].map((k) => field(a, k)), ['Short drama', 'short drama, drama shorts', 'drama, reels', '']);
  assert.match(a, /<option value="0" selected>Any size<\/option><option value="1000">From 1,000 installs<\/option>/);
  assert.match(text(a), /^Edit Short drama .*Search words .*\(1–30\)\. 16 searches in other languages are built in and stay\. .*must have one of these words, separated by commas\. Leave empty to use the search words\..*about half an hour\. The numbers of the other apps stay\. Back Continue on GitHub ↗$/);
  const g = h('gallery'), v = h('video-player');
  assert.match(text(g), /One search in another language is built in and stays\. .*Title must contain optional The title words of this topic are built in and stay\. Apps with one of the words here in their name come in as well/);
  assert.match(text(v), /must have one of these words, separated by commas\. The other title rules of this topic are built in and stay\..*a new look: about 5–15 minutes/);
  assert.doesNotMatch(text(v), /other languages|another language/);
  // apps come in by their description too: said where it is so
  assert.doesNotMatch(text(a + g + v), /whose description/);
  topicList({ ...DRAMA, edit: { ...DRAMA.edit, text: 1 } });
  assert.match(text(h('short-drama')), /Leave empty to use the search words\. Apps whose description says it in its first lines come in too\. /);
  assert.match(v, /<option value="10000">From 10,000 installs<\/option><option value="50000" selected>From 50,000 installs<\/option><option value="100000">/);
  assert.equal(field(v, 'exclude'), 'music, x&#60;b');
  // not in the panel any more
  assert.match(text(EX("TI.topics=[],etHtml({k:'edit',id:'gallery'})")), /^Topic not found/);
});

test('page: Edit topic: only what changed is sent, in the form that the tracker reads', () => {
  topicList(DRAMA, { id: 'gallery', label: 'Gallery', track: 'daily', edit: { ...DRAMA.edit, name: 'Gallery' } });
  const ch = (o) => { EX("etOpen('short-drama')"); return J(EX('Object.assign(ET,o),etCheck()', o)); };
  assert.deepEqual(ch({}), { e: {}, ch: {} });
  // the same words written another way: no change
  assert.deepEqual(ch({ search: ' Short  drama ;drama shorts,', must: 'Drama, reels, drama' }), { e: {}, ch: {} });
  EX("etOpen('short-drama');etGo()");
  assert.equal(els['et-e'].textContent, 'Nothing is changed yet.');
  assert.deepEqual(J(EX('sent')), []);
  const all = ch({ name: 'Short dramas', search: 'short drama, mini series; dramabox', must: '', exclude: 'maker, video editor', min: '100000' });
  assert.deepEqual(all, { e: {}, ch: { name: 'Short dramas', search: ['short drama', 'mini series', 'dramabox'], must: [], exclude: ['maker', 'video editor'], min: 100000 } });
  EX('etGo()');
  assert.equal(els['et-e'].textContent, '');
  assert.deepEqual(J(EX('sent')), [['edit', { topic: 'short-drama', name: 'Short drama', ch: all.ch }]]);
  const { title, body } = EX("reqText('edit',{...sent[0][1],ref:'abc123'})");
  assert.equal(title, '[tracker] Edit topic: Short drama');
  const r = parseIssue(title, body);
  assert.equal(r.ok, true, r.why);
  assert.deepEqual(r.req, { action: 'edit', topic: 'short-drama', ...all.ch, ref: 'abc123' });
  // one detail alone
  const one = EX("reqText('edit',{topic:'short-drama',name:'Short drama',ch:o})", ch({ min: '1000' }).ch);
  assert.deepEqual(parseIssue(one.title, one.body).req, { action: 'edit', topic: 'short-drama', min: 1000 });
  // a new topic can have the smallest size too
  const add = EX("reqText('add',{topic:'x-y',name:'X y',search:['x y'],must:[],exclude:[],min:1000,track:'daily'})");
  assert.equal(parseIssue(add.title, add.body).req.min, 1000);
});

test('page: Edit topic: what the tracker would refuse is said before', () => {
  topicList(DRAMA, { id: 'gallery', label: 'Gallery', track: 'daily' });
  const er = (o) => { EX("etOpen('short-drama')"); return J(EX('Object.assign(ET,o),etCheck().e', o)); };
  assert.deepEqual(er({ name: 'GALLERY', search: ' , ' }), { name: 'There is already a topic with this name.', search: 'Add at least one search word.' });
  assert.deepEqual(er({ name: 'SHORT DRAMA' }), {}); // (its own name in another form)
  assert.deepEqual(er({ search: Array.from({ length: 31 }, (_, i) => `w${i}`).join(',') }), { search: 'Use at most 30 search words (you have 31).' });
  assert.deepEqual(er({ search: Array.from({ length: 30 }, (_, i) => `w${i}`).join(',') }), {});
  assert.deepEqual(Object.keys(er({ must: 'a', exclude: 'x*y' })), ['must', 'exclude']);
  EX("etOpen('short-drama');ET.must='a';etGo()");
  assert.deepEqual([els['et-must'].focused, els['et-must'].attr['aria-invalid'], els['et-name'].attr['aria-invalid'], J(EX('sent')).length], [1, 'true', 'false', 0]);
  assert.match(els['et-must-e'].textContent, /each one needs 2–40 characters/);
});

test('page: Edit topic: a waiting edit is done when the topic has a newer edit; "Send again" opens the form with what was typed', () => {
  topicList({ ...DRAMA, edit: { ...DRAMA.edit, at: 50 } });
  const p = { a: 'edit', id: 'short-drama', name: 'Short drama', at: Date.now() - 6e4, ea: 50, ref: 'abc123', ch: { must: ['mini'], min: 1000 } };
  assert.equal(EX('pendDone(o)', p), false);
  assert.equal(EX('TI.topics[0].edit.at=60,pendDone(o)', p), true);
  assert.equal(EX('TI.topics=[],pendDone(o)', p), 'gone');
  // refused: with the tracker's reason
  topicList(DRAMA);
  assert.deepEqual(J(EX("RQ=[{ref:'abc123',result:'refused',why:'no',issue:4}],[pendDone(o),o.res,o.why]", { ...p })), [true, 'refused', 'no']);
  EX('RQ=[];pendAdd(o)', p);
  EX("etOpen('short-drama',pendAll()[0])");
  assert.deepEqual(J(EX('ET')), { id: 'short-drama', name: 'Short drama', search: 'short drama, drama shorts', must: 'mini', exclude: '', min: '1000' });
  assert.match(text(EX('etHtml(DV)')), /You already asked for this change at/);
  // in Manage: being changed, with "Send again" in place of the buttons
  const m = text(EX('manHtml()'));
  assert.match(m, /Short drama Daily .*being changed \(requested .*\) · waiting for the tracker Send again : Edit topic Short drama Forget the request for Short drama/);
  assert.doesNotMatch(m, /Edit · Short drama|Stop daily/);
});

test('page: Manage: "Edit" for every topic, also the only daily one, which has no other button', () => {
  topicList(DRAMA, { id: 'gallery', label: 'Gallery', track: 'once', lookAt: 1, edit: { ...DRAMA.edit, name: 'Gallery' } });
  const li = EX('manHtml()').split('<li>').slice(1).map(text);
  assert.match(li[0], /your only daily topic \(keep at least one\) Edit · Short drama$/);
  assert.match(li[1], /Edit · Gallery Refresh now · Gallery Track daily .* Remove · Gallery/);
  // (a page newer than the data: no details yet, no button)
  topicList({ ...DRAMA, edit: undefined });
  assert.doesNotMatch(EX('manHtml()'), /data-dact="edit"/);
  // the details in topics.json are those of the topic files
  const T = JSON.parse(fs.readFileSync(new URL('../topics/short-drama.json', import.meta.url), 'utf8'));
  topicList({ id: T.id, label: T.label, track: 'daily', edit: editOf(T), about: aboutOf(T) });
  EX(`etOpen('${T.id}')`);
  assert.deepEqual(J(EX('etCheck()')), { e: {}, ch: {} });
});

// ---- Marketing sources of an app (#…/app/<appId>/ads): its whole part of the script. The answers are made up (their shape: cloudflare/ads.mjs).
const timers = [];
const M = vm.createContext({ document: { body: { classList: { contains: () => false } } }, IntersectionObserver: class { observe() {} }, URL, clearTimeout() {}, setTimeout: (f, ms) => timers.push([f, ms]) });
vm.runInContext(
  [
    "let RT={t:'gallery',s:'',app:'a.b',x:'/ads'},A=[],MI=null,XC=new Map(),XR=new Map(),innerWidth=1360;const ICO={schedule:'M1',group:'M2'},$=()=>null,icon=()=>'<i></i>',dayV=a=>String(a.day),mDayV=dayV,acMark=()=>'',XI='';let OWN=false,ask=null,askSend=null,HS=[],HI=0;const isOwn=()=>OWN,ls={get:()=>null,set(){}};",
    ...['own', 'esc', 'fmt', 'trim', 'sh', 'pct', 'isO', 'MON', 'p2', 'dstr', 'when', 'DAY', 'CN', 'DCN', 'DNR', 'ccN', 'DCO', 'fgI', 'LIA', 'IMG', 'LRE', 'mIcon', 'xOne', 'appAt'].map(decl),
    lines.slice(lines.findIndex((l) => l.startsWith('// ---- Marketing sources of one app')), lines.findIndex((l) => l.startsWith('// ---- App details page'))).join('\n'),
  ].join('\n'),
  M
);
const m = (code, o) => { M.o = o; return vm.runInContext(code, M); };
const at = Date.UTC(2026, 11, 25, 12);
const ago = (d) => at / 1e3 - d * 86400;
// Google ads: n of them, r running, m new in 30 days, the first one f days ago, the last one shown z days ago
const goog = (o = {}) => ({ at, in: 1, co: ['Example'], n: 40, r: 30, m: 5, f: ago(400), z: ago(0), k: { v: 2, i: 1, t: 1 }, adv: [{ id: 'AR0000011', n: 'EXAMPLE INFOTECH LLP', c: 'in', co: 'Example', k: 40, r: 30, f: ago(400), z: ago(0) }], mo: [['2025-11', 35], ['2026-12', 5]], v: [{ y: 'abcdefghijk', n: 9, r: 0, f: ago(300), z: ago(50), x: 'AR0000011/creative/CR0000001' }, { y: 'ABCDEFGHIJK', n: 7, r: 7, f: ago(90), z: ago(0), x: '', d: 'All photos', c: 'INSTALL' }], i: [{ i: '1234567890', n: 3, r: 1, f: ago(20), z: ago(0), x: '', h: 'Photos' }], t: [{ n: 2, r: 0, f: ago(200), z: ago(100), x: '', h: 'Gallery', d: 'Free', l: 'en' }], pl: [['video', 20], ['some_new_place', 4], ['text', 2]], lg: [['en', 30], ['es', 2], ['-', 1]], ms: [['All photos', 7], ['Gallery', 2]], cc: [['in', 12], ['de', 3], ['us', 2], ['fr', 1]], ccn: 20, ...o });
const snap = (id, n, o = {}) => ({ id, by: 'Example UG', nm: 'ad ' + id, on: 1, h: 'Play now', c: 'PLAY', l: ['en'], k: 'v', u: `https://cf-st.sc-cdn.net/d/${id}xxxxxxxx`, a: '2026-10-01', z: '', n, cc: [['de', n]], age: 18, os: ['iOS 15'], ...o });
const answer = (o = {}) => ({ id: 'a.b', at, g: null, p: { at, t: 'Photos: gallery', dev: 'Some Dev', ic: '', acc: '1', dc: 'in', legal: 'Some Person', web: 'https://www.example.com/x' }, w: { at, web: '', pub: '' }, s: { at, ads: [] }, e: { at, l: [] }, no: [], ...o });

test("page: Marketing sources: an app's own address, in all three sections", () => {
  assert.deepEqual(['a.b/ads', 'a.b', 'a.b/adsx', '/ads', ''].map((s) => [...m('appAt(o)', s)].join(' ')), ['a.b /ads', 'a.b ', 'a.b/adsx ', '/ads ', ' ']);
  assert.match(m('adBtn()'), /<a class="msb" href="#gallery\/app\/a\.b\/ads">/);
});

test('page: Marketing sources: what is said of its strategy follows from its numbers alone', () => {
  const say = (g, s = []) => { const p = m('adPlan(o)', answer({ g: g && goog(g), s: { at, ads: s } })); return [p.st?.[0], p.lead]; };
  assert.deepEqual(say({}), ['Pushing now', '30 Google ads running now, and 5 new ones in the last 30 days: it is pushing.']);
  assert.deepEqual(say({ m: 0 }), ['Keeps going', '30 Google ads running now, but none is new in the last 30 days: it lives on the ads it has.']);
  assert.deepEqual(say({ m: 0, r: 3 }), ['Slowing down', 'Only 3 of its 40 Google ads still run, and none is new in the last 30 days: it is slowing down.']);
  assert.deepEqual(say({ m: 0, r: 1 })[1], 'Only 1 of its 40 Google ads still runs, and none is new in the last 30 days: it is slowing down.');
  assert.deepEqual(say({ m: 0, r: 0, z: ago(60) }), ['Stopped', 'None of its 40 Google ads has been shown since 26 Oct 2026: it has stopped advertising there.']);
  assert.deepEqual(say({ f: ago(10), m: 40 }), ['Just started', 'It started on 15 Dec 2026: 40 Google ads so far, 30 running now.']);
  assert.deepEqual(say(null, [snap('a', 300), snap('b', 100)]), ['Active', '2 video ads on Snapchat in Germany, all still running after 86 days.']);
  assert.match(say(null, [snap('a', 300), snap('b', 100), snap('c', 0, { on: 0, k: 'i' })])[1], /^3 ads on Snapchat in Germany, 2 still running after 86 days\. One of them brings 75% of all views\.$/);
  assert.match(say({ m: 0 }, [snap('a', 300)])[1], /it lives on the ads it has\. Also 1 video ad on Snapchat in Germany, still running after 86 days\.$/);
  assert.deepEqual(say(null), [undefined, '']);
  // six facts; its most used ad is one that still runs, if there is any
  const p = m('adPlan(o)', answer({ g: goog() }));
  assert.deepEqual([...p.F].map((f) => [f[1], text(f[2])]), [
    ['Channels', 'Google 30 of 40 ads running'], ['Places', 'Videos on YouTube and in apps 20 · Google Search and Play 2'], ['Countries', '4 countries · most ads in India, Germany, United States'],
    ['Message', '“All photos” in 7 ads · English + 1 language'], ['Material', '2 videos · 1 picture · 1 text'], ['Pace', 'First ad 20 Nov 2025 · 5 new in 30 days'],
  ]);
  assert.equal(p.best.y, 'ABCDEFGHIJK');
});

test('page: Marketing sources: who pays, and how the company was found when it is not in the list', () => {
  const who = (o) => text(m("adBehind(adWho(o,{t:'Photos: gallery',dev:'Some Dev'}))", answer(o))).replace(/ [.,:]/g, (x) => x[1]);
  assert.match(who({ g: goog() }), /^Who is behind it Its Google ads are paid by EXAMPLE INFOTECH LLP, while the app is on the Play Console account of Some Person\. Company Example From the competitor panel Advertiser at Google EXAMPLE INFOTECH LLP ↗ 40 ads for this app, 30 running · India Play Console account Some Dev Some Person · India Website example\.com ↗$/);
  // the same company in other words: not said twice
  assert.match(who({ g: goog(), p: { ...answer().p, legal: 'Example Infotech' } }), /paid by EXAMPLE INFOTECH LLP\. Company/);
  assert.match(who({ g: goog({ n: 0, in: 0, by: 'legal', adv: [{ id: 'AR0000011', n: 'EXAMPLE INFOTECH LLP', c: 'in', k: 0 }] }) }), /It belongs to Example: the same legal name\. .+ All its ads · India/);
  assert.match(who({ g: goog({ n: 0, in: 0, by: 'name', adv: [] }) }), /It probably belongs to Example: a person with the same name stands behind one of its accounts\./);
  assert.match(who({ g: goog({ n: 0, in: 0, by: 'site', adv: [] }) }), /It probably belongs to Example: the same website as another app of this company\./);
  assert.match(who({ g: goog({ n: 0, in: 0, by: 'file', adv: [] }) }), /It probably belongs to Example: an AdMob account in its app-ads.txt has a name of this company\./);
  assert.match(who({ w: { at, web: '', pub: '1234567890123456', name: 'Example Media Ltd' } }), /The ads inside the app are sold through the AdMob account of Example Media Ltd, while the app is on the Play Console account of Some Person\. .+ AdMob account \(ad income\) Example Media Ltd pub-1234567890123456/);
  // several accounts in its app-ads.txt: ad partners stand apart; nobody is named as the one who earns when it is not clear
  const L = [{ pub: '1234567890123456', name: 'Example Media Ltd' }, { pub: '2234567890123456', name: 'Partner ApS' }, { pub: '3234567890123456', conf: 1 }];
  assert.match(who({ w: { at, web: '', ...L[0], L } }), /AdMob account of Example Media Ltd, .+ More AdMob accounts 2 in its app-ads\.txt Partner ApS, and 1 without a public name Its own or of ad partners: the file does not tell/);
  assert.match(who({ w: { at, web: '', pub: '', L } }), /^Who is behind it Company behind the app: Some Person\. .+ AdMob accounts 3 in its app-ads\.txt Example Media Ltd, Partner ApS, and 1 without a public name Its own/);
  assert.doesNotMatch(who({ w: { at, web: '', pub: '', L: L.slice(2) } }), /AdMob accounts/); // (nothing to read there)
  assert.match(who({ w: { at, web: '', ...L[0], L, n: 1203 } }), /More AdMob accounts 1,202 in its app-ads\.txt Partner ApS, and 1 without a public name; 1,200 more not looked up Its own/);
  assert.match(who({ w: { at, web: '', pub: '', L: [], own: 'owner.example' } }), /Website example\.com ↗ Its owner's website: owner\.example$/);
  assert.match(who({ w: { at, web: '', pub: '', L: [], own: 'example.com' } }), /Website example\.com ↗$/);
  assert.match(who({ w: { at, web: '', pub: '1234567890123456', conf: 1 } }), /Company behind the app: Some Person\. .+ Keeps its name private pub-/);
  assert.equal(m("adBehind(adWho(o,{t:'',dev:''}))", answer({ p: null, w: null })), '');
});

test('page: Marketing sources: the places: numbers where they are known, a link already searched where only the company itself shows them', () => {
  const W = (o) => m("adWhere(o,adWho(o,{t:'Photos: gallery',dev:'Some Dev'}))", answer(o)), card = (o, i) => text(W(o).split('<li class="msc').slice(1)[i].replace(/^[^>]*>/, ''));
  assert.equal(card({ g: goog() }, 0), 'G Google Ads Active YouTube, Search, Play, websites 30 ads running now 40 ads since 20 Nov 2025 · 4 countries');
  assert.match(card({ g: goog({ r: 0, z: ago(60) }) }, 0), /Stopped .+ 40 ads, none running 20 Nov 2025 – 26 Oct 2026/);
  assert.match(card({ g: goog({ n: 0, r: 0 }) }, 0), /None .+ No ads No Google ad of its company leads to this app\. All its company's ads ↗$/);
  assert.match(card({ g: goog({ n: 0, r: 0, in: 0, co: [], adv: [] }) }, 0), /Open to see .+ Its company is not in the competitor panel\. Google shows its ads by name: Copy “Some Person” and open ↗$/);
  // a company that is only probable: no word on whether it has ads or not
  assert.match(card({ g: goog({ n: 0, r: 0, in: 0, by: 'site', adv: [{ id: 'AR0000011', n: 'EXAMPLE INFOTECH LLP', c: 'in', k: 0 }] }) }, 0), /Open to see .+ Its company is probably Example\. Its ads at Google: EXAMPLE INFOTECH LLP ↗$/);
  assert.match(card({ s: { at, ads: [snap('a', 1500), snap('b', 100, { on: 0 })] } }, 3), /Active .+ 2 ads 1\.6K views · Germany$/);
  assert.match(card({}, 3), /None .+ Looked in its public ad library$/);
  assert.match(card({ s: null, e: null }, 3), /Not read yet/);
  assert.match(card({ e: { at, l: [{ id: '1', t: 'Winter', w: 'Ends in 6 days', ic: '' }] } }, 4), /Active .+ 1 event now Ends in 6 days$/);
  // every link of another website: a new tab, that does not learn from where
  const L = [...W({ g: goog() }).matchAll(/<a [^>]*>/g)].map((x) => x[0]);
  assert.ok(L.length >= 4 && L.every((a) => a.endsWith('target="_blank" rel="noopener noreferrer">')));
  assert.ok(L.some((a) => a.includes('https://www.facebook.com/ads/library/?active_status=active&#38;ad_type=all&#38;country=ALL&#38;media_type=all&#38;search_type=keyword_exact_phrase&#38;q=%22Photos%22')));
  assert.ok(L.some((a) => a.includes('https://library.tiktok.com/ads?region=all&#38;query_type=2') && a.includes('adv_name=EXAMPLE%20INFOTECH%20LLP')));
  assert.match(html, /<meta name="referrer" content="same-origin">/);
});

test('page: Marketing sources: the ad material by kind, most used first; only what runs; the longest running; the newest', () => {
  const J1 = answer({ g: goog(), s: { at, ads: [snap('a', 300)] } });
  const see = (o) => { m('Object.assign(ADF,o)', o); const h = m('adMat(o)', J1); return [...h.matchAll(/data-ad="([^"]+)"/g)].map((x) => x[1]).map((k) => m(`(([k,i])=>{const x=ADL[k][i];return x.y||x.i||x.h})('${k}'.split(':'))`)); };
  const all = { id: 'a.b', k: '', on: false, s: 'n', n: 0 };
  assert.deepEqual(see(all), ['abcdefghijk', 'ABCDEFGHIJK', '1234567890', 'Gallery', 'Play now']);
  assert.deepEqual(see({ ...all, k: 'v' }), ['abcdefghijk', 'ABCDEFGHIJK']);
  assert.deepEqual(see({ ...all, k: 'v', s: 'f' }), ['ABCDEFGHIJK', 'abcdefghijk']);
  assert.deepEqual(see({ ...all, k: 'v', s: 'l' }), ['ABCDEFGHIJK', 'abcdefghijk']); // (one that runs is before one that stopped)
  assert.deepEqual(see({ ...all, on: true }), ['ABCDEFGHIJK', '1234567890', 'Play now']);
  assert.match(text(m('adMat(o)', J1)), /Ad material 5 All Videos 2 Pictures 1 Texts 1 Snapchat 1 ● Running now 3 Most used Longest running Newest/);
  // another app: its filters start anew
  assert.equal(m('adMat(o),ADF.on', { ...J1, id: 'c.d' }), false);
  assert.equal(m('adMat(o)', answer({ g: goog({ n: 0, r: 0, k: { v: 0, i: 0, t: 0 }, v: [], i: [], t: [] }) })), '');
});

test("page: Marketing sources: a YouTube video plays in the panel, after a click on it alone; YouTube learns the site and no page of it", () => {
  const v = { k: 'v', y: 'abcdefghi_-', n: 2, r: 1 };
  // the still first: a button, and nothing of YouTube's player
  const still = m('adBig(o,false)', v);
  assert.match(still, /^<button type="button" class="avp" data-avd="p" aria-label="Play this video"><span class="mam"/);
  assert.match(still, /<span class="pl">/);
  assert.doesNotMatch(still, /<iframe|youtube/);
  const play = m('adBig(o,true)', v);
  assert.match(play, /^<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/abcdefghi_-\?autoplay=1&#38;playsinline=1&#38;rel=0" [^<>]* allow="autoplay; [^"]*fullscreen[^"]*" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"><\/iframe>$/);
  // the link to copy; a listing's promo video has the same player and link
  assert.equal(m('adYu(o)', v), 'https://www.youtube.com/watch?v=abcdefghi_-');
  assert.deepEqual([m('adBig(o,true)', { k: 'p', y: v.y }), m('adYu(o)', { k: 'p', y: v.y })], [play, m('adYu(o)', v)]);
  // pictures, texts and Snapchat's videos have neither
  for (const x of [{ k: 'i', i: '1', n: 1 }, { k: 't', h: 'H', d: 'D', n: 1 }, { ...snap('a', 1), k: 's', m: 'v' }]) {
    assert.equal(m('adYu(o)', x), '');
    for (const p of [false, true]) assert.doesNotMatch(m(`adBig(o,${p})`, x), /iframe|youtube|data-avd="p"/);
  }
  // whatever stands as a video's id stays inside the address
  const odd = { k: 'v', y: '"><script>x</script>&autoplay=0#/../', n: 1 };
  assert.match(m('adBig(o,true)', odd), /^<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/[\w%.!~*'()-]+\?autoplay=1&#38;playsinline=1&#38;rel=0" [^<>]*><\/iframe>$/);
  assert.match(m('adYu(o)', odd), /^https:\/\/www\.youtube\.com\/watch\?v=[\w%.!~*'()-]+$/);
});

// The button (cloudflare/read.mjs): g: the Google ads of the app, j: how far it is, c: what the page remembers of its last question
const none = goog({ n: 0, r: 0, in: 0, co: [], adv: [], f: null, z: null });
const far = (st, o = {}) => ({ id: 'a.b', st, at, names: ['Example Media Ltd', 'Some Dev'], k: 0, adv: [], n: 0, o: 0, u: 0, a: 0, l: 0, w: 0, i: 0, out: '', co: '', ok: 0, quiet: 0, first: '', er: 0, ...o });
const box = (g, j, { c = {}, ...o } = {}) => m("(()=>{RDC.clear();if(o.c)RDC.set('a.b',o.c);return rdBox(o.J,adWho(o.J,{t:'Photos: gallery',dev:'Some Dev'}))})()", { c: j === undefined ? null : { j, t: 1, ...c }, J: answer({ g, p: { ...answer().p, legal: 'Example Media Ltd' }, ...o }) });
const says = (...a) => text(box(...a));
const presses = (h) => [...h.matchAll(/<button [^>]*data-rd="(\w+)"[^>]*>([^<]+)</g)].map((x) => x[1] + ': ' + x[2]);

test("page: Marketing sources: the button for an app whose company is not in the competitor panel, for everybody who is signed in", () => {
  assert.match(says(none, far('')), /^No Google ads here yet: “Example Media Ltd” is not in the competitor panel\. Read once by the Google ads helper, which has to be on\. The company does not become a competitor\. Get its Google ads$/);
  for (const own of [true, false, false]) { m('OWN=o', own); assert.deepEqual(presses(box(none, far(''))), ['go: Get its Google ads']); }
  // (the same before the program was asked)
  assert.equal(box(none), box(none, far('')));
  // not for an app of the list, one whose company is in it, or one without any name behind it
  assert.equal(box(goog(), far('')), '');
  assert.equal(box(goog({ n: 0, in: 0, by: 'legal' }), far('')), '');
  assert.equal(box(none, far(''), { p: null, w: null }), '');
  assert.equal(box(null, far('')), '');
  // step by step
  const adv = [{ id: 'AR0000011', n: 'EXAMPLE MEDIA LTD', c: 'in' }];
  const steps = (h) => [...h.matchAll(/<li(?: class="(\w+)")?><i style="--p:(\d+)%"><\/i><b>([^<]*)<\/b><span>([^<]*)<\/span>/g)].map((x) => [x[1] || '', ...x.slice(2)]);
  assert.match(says(none, far('wait', { first: 'Sand and Co' })), /^Waiting: the ads for “Sand and Co” are read first\. It starts by itself\. .+ Cancel$/);
  // (nobody is before it: the last reading of the same company is still being cleared away)
  assert.match(says(none, far('wait')), /^Waiting: it starts in a few minutes\. You can leave this page\. Cancel$/);
  const find = box(none, far('find', { k: 1 }));
  assert.match(text(find), /^Getting the Google ads of “Example Media Ltd” This takes a few minutes\. .+ You can leave this page\. Stop /);
  assert.deepEqual(steps(find), [['', '40', 'Advertiser', 'Searching “Some Dev”'], ['no', '4', 'List of its ads', ''], ['no', '0', 'Opening the ads', '']]);
  assert.deepEqual(steps(box(none, far('list', { adv: [...adv, ...adv], n: 1200, o: 1000, u: 800 }))), [['ok', '100', 'Advertiser', 'EXAMPLE MEDIA LTD, India + 1'], ['', '100', 'List of its ads', '1,200 so far'], ['no', '20', 'Opening the ads', '200 of 1,000']]);
  const open = box(none, far('open', { adv, n: 700, o: 700, u: 300, a: 12, l: 3, w: 9 }));
  assert.match(text(open), /^Getting the Google ads of “EXAMPLE MEDIA LTD” 12 ads for this app so far\. /);
  assert.deepEqual(steps(open).slice(1), [['ok', '100', 'List of its ads', '700'], ['', '57', 'Opening the ads', '400 of 700']]);
  assert.deepEqual(steps(box(none, far('open', { adv, n: 9, o: 5, u: 0, i: 4 }))).slice(2), [['ok', '100', 'Opening the ads', '5 of 5']]);
  for (const st of ['find', 'list', 'open']) assert.deepEqual(presses(box(none, far(st))), ['stop: Stop']);
  // nothing came for a while: what can be done
  assert.match(says(none, far('list', { quiet: 9 * 6e4 })), /^Getting the Google ads of “Example Media Ltd” Nothing new for 9 minutes: the competitor panel's helper is not reading at Google now\. .+ goes on by itself\. If it is stopped, start it at the top right of that panel\. Stop/);
  assert.match(says(none, far('find', { quiet: 119 * 6e4 })), /Nothing new for 119 minutes: /);
  assert.match(says(none, far('find', { quiet: 9.2 * 36e5 })), /Nothing new for 9 hours: /);
  assert.doesNotMatch(says(none, far('open', { quiet: 9 * 6e4 })), /Nothing new/);
  assert.match(says(none, far('open', { quiet: 16 * 6e4 })), /Nothing new for 16 minutes\. It goes on by itself\./);
  assert.match(says(none, far('open', { er: 1 })), /The competitor panel does not answer\. It is tried again by itself\./);
  // a click that is on its way: not twice
  assert.match(box(none, far(''), { c: { w: 'go' } }), /data-rd="go" aria-disabled="true"/);
  // the question itself fails: said after a click, or when it lasts
  assert.doesNotMatch(says(none, null, { c: { err: 'net', f: 1 } }), /Could not/);
  assert.match(says(none, null, { c: { err: 'net', f: 1, k: true } }), /Could not reach the program\. .+ Get its Google ads$/);
  assert.match(says(none, far('open'), { c: { err: 'google', f: 3 } }), /Could not reach the competitor panel\. Please try again in a minute\. Stop/);
  assert.match(says(none, null, { c: { err: 'many', f: 1, k: true } }), /50 companies wait already, or 100 were read today, for everybody together\./);
});

test("page: Marketing sources: the competitor panel's helper: its state, and what to do", () => {
  const t = Date.UTC(2026, 11, 25, 8, 5);
  const day = m('when(o)', t);
  const u = 'https://tool.example/';
  const hp = (s, o = {}) => ({ s, t, r: 0, u: '', ...o });
  const row = (h) => m('hpRow(o)', h);
  const color = (h) => /^<div class="hp ?(\w*)">/.exec(row(h))[1];
  assert.equal(text(row(hp('on'))), 'Google ads helper: on');
  assert.match(text(row(hp('ready'))), /^Google ads helper: ready It opens Google by itself /);
  assert.equal(text(row(hp('rest', { r: t + 9 * 36e5 }))).split(' Google asks')[0], 'Google ads helper: resting until ' + m('when(o)', t + 9 * 36e5));
  assert.match(text(row(hp('hang'))), new RegExp(`^Google ads helper: stuck since ${day} On the computer it is installed on, quit Chrome completely and open it again: `));
  assert.match(text(row(hp('away'))), new RegExp(`^Google ads helper: off since ${day} Open Chrome on the computer `));
  assert.match(text(row(hp('away', { t: 0 }))), /^Google ads helper: off Open Chrome /);
  assert.match(text(row(hp('off'))), /^Google ads helper: paused .+ “Resume”\. How to install it$/);
  assert.match(text(row(hp('upd'))), /^Google ads helper: needs a reload /);
  assert.match(text(row(hp('net'))), /^Google ads helper: no connection /);
  assert.match(text(row(hp('key'))), /^Google ads helper: not connected any more .+ “Reconnect Chrome helper”\. How to install it$/);
  assert.equal(row(hp('none')), row(hp('set')));
  assert.deepEqual(['on', 'ready', 'rest', 'net', 'hang', 'off', 'upd', 'key', 'set', 'away'].map((s) => color(hp(s))), ['', '', 'am', 'am', 'bad', 'bad', 'bad', 'bad', 'bad', 'bad']);
  // the way to that panel, where it helps
  for (const s of ['key', 'set', 'none', 'away']) assert.match(row(hp(s, { u })), /<p><a class="btn" href="https:\/\/tool\.example\/" target="_blank" rel="noopener noreferrer">Open competitor panel ↗<\/a><a class="btn lnk" href="#ads\/helper">How to install it<\/a><\/p>/);
  for (const h of [hp('on', { u }), hp('hang', { u }), hp('rest', { u }), hp('away'), hp('away', { u: 'javascript:alert(1)//' }), hp('away', { u: 'https://tool.example/"onclick="x' })]) assert.doesNotMatch(row(h).replace('<a class="btn lnk" href="#ads/helper">', ''), /<a |javascript|onclick/);
  // how it is installed: where something has to be done, and not on the page that tells it
  assert.deepEqual(['on', 'ready', 'rest', 'net', 'hang', 'off', 'upd', 'key', 'set', 'away'].filter((s) => /#ads\/helper/.test(row(hp(s)))), ['hang', 'off', 'upd', 'key', 'set', 'away']);
  assert.doesNotMatch(m('hpRow(o,false)', hp('set', { u })), /#ads\/helper/);
  // not known
  for (const h of [null, undefined, {}, { s: 'constructor' }, hp('what')]) assert.equal(row(h), '');
  // in the button's box, whatever it says; and alone for an app of that panel's own list
  for (const st of ['', 'wait', 'find', 'open', 'done']) assert.match(says(none, far(st, { hp: hp('hang') })), /Google ads helper: stuck since .+ \(Closing only its tab is not enough\.\) How to install it$/, st);
  assert.match(box(goog(), far('', { hp: hp('on') })), /^<div class="rdb"><div class="hp"><div><b>Google ads helper: on<\/b><\/div><\/div><\/div>$/);
  assert.equal(box(goog(), far('')), '');
  // nothing came for a while: the row says why
  const late = (s, st = 'find') => says(none, far(st, { quiet: 9 * 6e4, hp: hp(s) }));
  assert.match(late('hang'), /Nothing new for 9 minutes: see the helper below\. Stop .+ Google ads helper: stuck since /);
  assert.match(late('rest'), /Nothing new for 9 minutes: see the helper below\. Stop /);
  assert.match(late('on'), /Nothing new for 9 minutes\. It goes on by itself\. Stop .+ Google ads helper: on$/);
  assert.match(says(none, far('done', { out: 'late', hp: hp('away') })), /^Nothing came for two days, so it ended\. Try again Google ads helper: off since /);
});

test('page: Marketing sources: what the button brought, and how it ended without anything', () => {
  const adv = [{ id: 'AR0000011', n: 'EXAMPLE MEDIA LTD', c: 'in', k: 30 }];
  const once = (o = {}) => goog({ in: 0, co: [], adv, n: 30, once: at, sn: 60, su: 0, sp: 0, ...o });
  const first = (g, j = far('done', { out: 'ok' })) => says(g, j).split('. Not refreshed')[0].split('. The temporary')[0];
  assert.equal(first(once()), "Google's ads were read once, on 25 Dec 2026: 30 of the 60 ads of “EXAMPLE MEDIA LTD” are for this app");
  assert.equal(first(once({ n: 1, sn: 1000, cut: 1 })), "Google's ads were read once, on 25 Dec 2026: 1 of the newest 1,000 ads of “EXAMPLE MEDIA LTD” is for this app");
  assert.match(first(once({ n: 0, adv: [...adv, ...adv, ...adv] })), /: none of the 60 ads of “EXAMPLE MEDIA LTD” and 2 more advertisers of this name is for this app$/);
  assert.match(first(once({ sn: 40, su: 660, sp: 1 })), /: 30 of the 40 ads of .+ are for this app \(660 ads were not opened, and 1 picture ad does not tell which app\)$/);
  assert.match(first(once({ n: 0, sn: 0, sp: 5 })), /: none of the ads of “EXAMPLE MEDIA LTD” is known to be for this app \(5 picture ads do not tell which app\)$/);
  assert.match(first(once({ n: 0, sn: 0 })), /: “EXAMPLE MEDIA LTD” has no ads there$/);
  // (it was another app of this company that was asked for)
  assert.match(first(once({ sn: undefined })), /: 30 ads for this app$/);
  assert.deepEqual(presses(box(once(), far('done', { out: 'ok' }))), ['go: Read again']);
  assert.deepEqual(presses(box(once(), far(''))), ['go: Read again']);
  // while it is cleared away: no button
  assert.match(says(once(), far('tidy', { out: 'ok' })), /The temporary entry in the competitor panel goes away by itself in a few minutes\.$/);
  // what comes hours later: the ads are there, no button, and what is missing
  const land = (o, g = once()) => says(g, far('land', { out: 'ok', adv, a: 30, ...o })).split(' are for this app. ')[1];
  assert.equal(land({ w: 15 }), 'Still being read: the countries of 15 ads. The competitor panel does this last, after its own companies, so it can take some hours. It comes here by itself. The temporary entry in that panel goes away by itself after that.');
  assert.match(land({ w: 1, l: 14, i: 3 }), /^Still being read: the countries of 1 ad, and what is behind 3 picture ads\. The /);
  assert.match(land({ i: 1 }), /^Still being read: what is behind 1 picture ad\. The /);
  assert.match(land({ l: 15 }), /^Still being read: the last ads\. The /);
  assert.match(land({ old: 1, n: 1205 }), /^Still being read: older ads of its company \(1,205 so far\)\. This takes some minutes, or longer while other companies wait\. It comes here by itself\. The temporary entry in the competitor panel goes away by itself after that\.$/);
  assert.match(land({ old: 1, n: 305, w: 6 }), /^Still being read: older ads of its company \(305 so far\), and the countries of 6 ads\. The older ads take some minutes; the rest comes last, after the competitor panel's own companies, so it can take some hours\. It /);
  assert.deepEqual(presses(box(once(), far('land', { out: 'ok', w: 15 }))), []);
  assert.match(says(once(), far('land', { out: 'ok', w: 15, hp: { s: 'on', t: at, r: 0, u: '' } })), /goes away by itself after that\. Google ads helper: on$/);
  const cty = (g) => [m('adPlan(o)', answer({ g })).F.find((f) => f[1] === 'Countries')[2], text(m('adMore(o)', g)).match(/Google tells the countries .*?\./)?.[0].trim()].map((x) => x && text(x));
  assert.deepEqual(cty(once({ cc: [], ccn: 0, cw: 15 })), ['Still being read', undefined]);
  assert.deepEqual(cty(once({ cc: [], ccn: 0 })), ['—', undefined]);
  assert.deepEqual(cty(once({ cc: [['in', 4], ['us', 1]], ccn: 4, cw: 11 })), ['2 countries so far · most ads in India, United States', 'Google tells the countries ad by ad: counted in 4 of its 30 ads so far, more are still being read.']);
  assert.deepEqual(cty(once({ cc: [['in', 4], ['us', 1]], ccn: 15 })), ['2 countries · most ads in India, United States', 'Google tells the countries ad by ad: counted in 15 of its 30 ads (only the newest ones are looked up).']);
  // what the numbers are: how many of its ads were shown in a country, said above them
  const more = (g) => text(m('adMore(o)', g)).match(/Countries where its ads were shown.*/)?.[0];
  assert.match(more(goog({ cc: [['in', 1200], ['us', 1]], ccn: 40 })), /^Countries where its ads were shown How many of its Google ads were shown in each country, now or earlier\. One ad can run in many countries\. These are not installs or views \. India 1,200 ads United States 1 ad /);
  assert.doesNotMatch(more(goog({ ccn: 40 })), /Google tells the countries/);
  assert.match(more(goog({ ccn: 12 })), /Google tells the countries ad by ad: counted in 12 of its 40 ads\. /);
  const card = (g) => text(m('adWhere(o,adWho(o,{t:\'\',dev:\'\'}))', answer({ g })).split('<li class="msc')[1]);
  assert.match(card(once({ cc: [['in', 4], ['us', 1]], ccn: 4, cw: 11 })), / · 2 countries so far$/);
  assert.match(card(once({ cc: [['in', 4], ['us', 1]], ccn: 15 })), / · 2 countries$/);
  assert.match(card(once({ n: 0, r: 0, iw: 3 })), /None so far: 3 picture ads still have to be looked up\. /);
  assert.match(card(once({ n: 0, r: 0, iw: 1 })), /None so far: 1 picture ad still has to be looked up\. /);
  assert.match(card(once({ n: 0, r: 0 })), /No Google ad of its company leads to this app\. /);
  // an app whose ads come with those of another one of its company, which is read right now
  const also = box(once({ part: 1, sn: undefined }), far(''));
  assert.equal(text(also), 'Its Google ads are being read now, with those of another app of its company. More of them come in the next minutes. Get its Google ads');
  assert.deepEqual(presses(also), ['go: Get its Google ads']);
  // its company is in the competitor panel by now: the same line, without the button
  assert.equal(says(once({ by: 'legal', co: ['Example'] }), undefined), "Google's ads were read once, on 25 Dec 2026: 30 of the 60 ads of “EXAMPLE MEDIA LTD” are for this app. Not refreshed by itself.");
  assert.equal(says(once({ by: 'legal', co: ['Example'], part: 1 }), undefined), 'Its Google ads are being read right now: more of them come in the next minutes.');
  // how it ended without anything
  const end = (out, o) => says(none, far('done', { out, ...o }));
  assert.equal(end('none'), "Google's ad library has no advertiser named “Example Media Ltd” or “Some Dev”. Its ads may run under the name of another company. Try again");
  assert.match(end('known', { adv, co: 'Example', ok: 1 }), /^“EXAMPLE MEDIA LTD” is in the competitor panel already, under “Example”\. Its ads are read there every day, and none of them is for this app so far\.$/);
  assert.match(end('known', { adv, co: 'Example' }), /It is not approved there yet: once it is, its ads show here\. Or look at them at Google ↗ ?\.$/);
  assert.match(end('known', { adv, co: 'Example', ok: -1 }), /It is left out there: once it is taken back there, its ads show here\. Or look at them at Google ↗ ?\.$/);
  assert.equal(end('stop'), 'Stopped before an ad for this app was found. Get its Google ads');
  assert.match(end('late'), /^Nothing came for two days, so it ended\. .+ Try again$/);
  assert.equal(end('fail'), "Google's ad library did not answer. Try again");
  // ("Read again" that brought nothing new: the older ads stay, and why)
  assert.match(says(once(), far('done', { out: 'none' })), /are for this app\. .+ Google's ad library has no advertiser named .+ Read again$/);
  assert.match(says(once(), far('done', { out: 'stop', a: 3 })), /The last reading was stopped early, so the older one stays\. Read again$/);
  // days later what ran then is not said to run now
  const old = once({ once: Date.now() - 9 * 864e5 }), day = m('adD(o)', old.once / 1e3);
  assert.equal(m('adNow(o)', once({ once: Date.now() - 36e5 })), 'now');
  assert.equal(m('adNow(o)', old), 'on ' + day);
  assert.equal(m('adNow(o)', goog()), 'now');
  const page = m("(()=>{ADO=adNow(o.g);const h=[adWhere(o,adWho(o,{t:'',dev:''})).split('<li class=\"msc')[1],adMat(o)].join(' ');ADO='now';return h})()", answer({ g: old }));
  assert.match(text(page), new RegExp(`30 ads running on ${day} .+ Running on ${day} 2 `));
  assert.doesNotMatch(text(page), /running now/i);
});

test('page: Marketing sources: the other companies that were looked into, what came of each one, and their ads at Google', () => {
  const x = (n, by, r, o = {}) => ({ n, by, at: [], r, k: 0, m: 0, ...o });
  const T = [
    x('First Fun Ltd', 'file', 'ads', { at: ['google', 'unity', 'else'], k: 13, m: 123, s: 87, a: [['AR0000021', 'FIRST FUN LIMITED'], ['AR0000022', 'First <b>Fun</b>']] }),
    x('Large Example Inc', 'site', 'ads', { at: ['pangle'], k: 1, m: 1, s: 1 }),
    x('No Ads GmbH', 'word', 'ads'),
    x('Pictures Ltd', 'page', 'only', { k: 1, m: 1 }),
    x('Read Before Ltd', 'web', 'here', { k: 805 }),
    x('Own List Ltd', 'kin', 'list'),
    x('Twin Example Person', 'twin', 'left', { a: [['AR0000023', 'Twin Example Person']], co: 'Exa<b>mple' }),
    x('nobody', 'own', 'none'),
  ];
  const see = (L) => text(m('rdList(o)', L)).replace(/ ,/g, ',');
  assert.equal(see(T.slice(0, 1)), "First Fun Ltd Ad account in its app-ads.txt: AdMob, Unity None of its newest 13 ads is for this app, and 87 more are pictures that do not tell which app At Google: FIRST FUN LIMITED ↗, First &#60;b&#62;Fun&#60;/b&#62; ↗");
  assert.deepEqual(m('rdList(o)', T.slice(0, 1)).match(/href="[^"]+"/g), ['href="https://adstransparency.google.com/advertiser/AR0000021?region=anywhere"', 'href="https://adstransparency.google.com/advertiser/AR0000022?region=anywhere"']);
  assert.deepEqual(T.slice(1).map((y) => see([y])), [
    'Large Example Inc Has the same website, at Pangle Its ad is not for this app, and 1 more is a picture that does not tell which app',
    'No Ads GmbH From its package name, title or website Has no ads at Google',
    'Pictures Ltd Named on its website or privacy page 1 picture ad that does not tell which app',
    'Read Before Ltd Advertises an app that has the same website None of its 805 ads is for this app',
    'Own List Ltd Advertises another app of this developer In the competitor panel, without an ad for this app',
    'Twin Example Person Has another developer account with the same website Not approved in the competitor panel, under “Exa&#60;b&#62;mple”: its ads are not read At Google: Twin Example Person ↗',
    "nobody Its developer's name, shorter No such advertiser at Google",
  ]);
  // (nobody of exactly this name)
  assert.equal(see([x('LUMEN EXAMPLE SOFTWARE LTD', 'file', 'ads', { k: 13, m: 123, a: [['AR0000025', 'Lumen A/S'], ['AR0000026', 'Lumen Lighting']] })]), 'LUMEN EXAMPLE SOFTWARE LTD Ad account in its app-ads.txt None of their newest 13 ads is for this app Similar names at Google: Lumen A/S ↗, Lumen Lighting ↗');
  assert.deepEqual(['Lumen Pvt. Ltd', 'LUMEN PRIVATE LIMITED', 'Lumen Limited'].map((n) => m('rdLike(o)', { n: 'Lumen Private Limited', a: [['AR0000025', n]] })), [false, false, true]);
  const end = (L, tot) => text(m(`RDO.none({names:['Example Dev'],T:o},${tot})`, L));
  assert.equal(end(T.slice(0, 2)), "Google's ad library has no advertiser named “Example Dev”, and no ad for this app was found at the 2 other companies that can be behind it. Either it has no Google ads, or they run under a name that it shows nowhere.");
  assert.equal(end(T.slice(0, 1), 40), "Google's ad library has no advertiser named “Example Dev”, and no ad for this app was found at the one other company that can be behind it. With only 40 installs so far it probably has no ads yet.");
  assert.match(end(T), /at the 8 other companies that can be behind it\. The ads of “Twin Example Person” were not read, because it is not approved in the competitor panel, where it is under “Exa&#60;b&#62;mple”: look at them at Google ↗ ?\.$/);
  assert.match(end([x('Two Of Them', 'twin', 'left', { a: [['AR0000023', 'TWO OF THEM'], ['AR0000024', 'Two Of Them']] })]), /at the one other company that can be behind it\. The ads of “Two Of Them” were not read, because it is not approved in the competitor panel: look at them at Google: TWO OF THEM ↗ ?, Two Of Them ↗ ?\.$/);
  assert.match(end([]), /, and nothing that the app shows names another company\. Either /);
});

test('page: Marketing sources: the button asks its program: one question at a time, a click is never lost, the new ads are loaded', async () => {
  const L = [];
  const q = [];
  M.reply = (what) => new Promise((r) => L.push([what, (j, status = 200) => r({ ok: status === 200, status, json: async () => j })]));
  M.loads = q;
  m("RDC.clear();ask=(u)=>reply(u);askSend=(u,x)=>reply(u+' '+JSON.stringify(x));adLoad=(id)=>loads.push(id)");
  timers.length = 0;
  const wait = () => new Promise((r) => setImmediate(r));
  m("rdAsk('a.b')");
  assert.deepEqual(L.map((x) => x[0]), ['search/read.json?id=a.b']);
  // (a click while the first answer is on its way: sent right after it)
  m("rdAsk('a.b','go')");
  assert.equal(L.length, 1);
  L.shift()[1](far(''));
  await wait();
  assert.deepEqual(L.map((x) => x[0]), ['search/read {"id":"a.b"}']);
  L.shift()[1](far('find'));
  await wait();
  assert.deepEqual([timers.length, timers[0][1], q.length], [1, 12000, 0]);
  // it asks again by itself; the first ads are loaded, then not more often than every 90 seconds
  const next = async (j, status) => { timers.at(-1)[0](); L.shift()[1](j, status); await wait(); };
  await next(far('open', { a: 4 }));
  await next(far('open', { a: 9 }));
  assert.deepEqual([...q], ['a.b']);
  // an answer that fails: later again; the last answer stays
  await next({ error: 'google' }, 500);
  assert.deepEqual([timers.at(-1)[1], m("RDC.get('a.b').j.a"), m("RDC.get('a.b').err")], [30000, 9, 'google']);
  // (nothing new for a while: less often)
  await next(far('open', { a: 9, quiet: 11 * 6e4 }));
  assert.equal(timers.at(-1)[1], 30000);
  // (its ads are there, the countries come one by one: once a minute is enough, and each new one is loaded)
  await next(far('land', { a: 30, w: 15, out: 'ok' }));
  assert.deepEqual([q.length, timers.at(-1)[1]], [2, 60000]);
  await next(far('land', { a: 30, w: 15, out: 'ok', quiet: 3 * 36e5 }));
  assert.deepEqual([q.length, timers.at(-1)[1]], [2, 60000]);
  await next(far('land', { a: 30, w: 9, l: 6, out: 'ok' }));
  assert.equal(q.length, 3);
  q.pop();
  await next(far('tidy', { a: 30, w: 9, l: 6, out: 'ok' }));
  assert.deepEqual([q.length, timers.at(-1)[1]], [3, 30000]);
  q.pop();
  const n = timers.length;
  await next(far('done', { a: 30, w: 9, l: 6, out: 'ok' }));
  assert.deepEqual([q.length, timers.length], [3, n]); // over: no question more
  m("rdAsk('a.b','stop')");
  assert.equal(L.shift()[0], 'search/read {"id":"a.b","stop":1}');
  // the helper is not on: the open page asks whether it is back, and only that page, and no more when it is
  m("RDC.clear();RT={x:1,app:'a.b'};rdAsk('a.b')");
  L.shift()[1](far('', { hp: { s: 'away', t: 1, r: 0, u: '' } }));
  await wait();
  assert.equal(timers.at(-1)[1], 30000);
  await next(far('', { hp: { s: 'away', t: 1, r: 0, u: '' } }));
  assert.equal(timers.at(-1)[1], 30000);
  const k = timers.length;
  await next(far('', { hp: { s: 'on', t: 1, r: 0, u: '' } }));
  assert.equal(timers.length, k);
  m("RT={app:'a.b'};rdAsk('a.b')");
  L.shift()[1](far('', { hp: { s: 'away', t: 1, r: 0, u: '' } }));
  await wait();
  assert.equal(timers.length, k);
  m('RDC.clear();ask=askSend=null');
});

// ---- The page "Ads" (#ads; its answers: cloudflare/many.mjs). It uses the parts of the Marketing sources above.
vm.runInContext("const xA=y=>({...y,id:String(y.id||''),t:String(y.t||y.id||''),day:y.d??null,gone:y.gone||null}),XS={d:(x,y)=>(y.day??-1)-(x.day??-1)},plural=(n,s)=>`${n} ${s}${n===1?'':'s'}`,adSec_=0;", M);
const inLine = (st, o = {}) => ({ id: 'AR0000022', st, at, t: 'com.b.two', n: 'Second Example Inc.', c: 'us', app: [['com.b.two', 'Two Tiles', '']], na: 1, a: 0, o: 0, u: 0, k: 0, sec: null, quiet: 0, er: 0, ...o });
const comp = (o = {}) => ({ id: 'AR0000011', at: Date.now() - 6e4, n: 'Example Media Ltd', c: 'hk', ads: 860, r: 765, apps: 7, f: ago(200), z: ago(0), cc: 12, cw: 0, once: Date.now() - 6e4, st: ['yabcdefghijk', 'i1234567890'], top: [['a.b', 500, 400], ['c.d', 360, 365]], ...o });
const ended = (out, o = {}) => ({ id: 'com.x.y', at, t: 'com.x.y', names: ['Nobody Works'], out, co: '', ok: 0, app: [['com.x.y', 'X and Y', '']], na: 1, ...o });
const listOf = (o = {}) => ({ v: '1-1', hp: { s: 'on', t: Date.now() - 12e3, r: 0, u: '' }, line: [], no: [], per: 60, all: null, co: [], a: {}, miss: 0, ...o });
// (own: the admin is signed in, who alone can take a company off the page)
const ads = (o, say = null, own = true) => m("(()=>{OWN=o.own;RT={t:'ads',s:'',app:'',x:''};Object.assign(GXL,{j:o.j,w:'',x:null,q:[],err:'',f:0,bad:'',txt:'',say:o.say});const h=gxList();OWN=false;return h})()", { j: listOf(o), say, own });

test('page: Ads: the line says how far each company is and how long it takes, and what to do when the helper is not on', () => {
  const row = (x, o = {}) => text(ads({ line: [x], all: 100, ...o }).split('<ul class="gxl">')[1].split('</ul>')[0]);
  assert.equal(row(inLine('find', { sec: 100 })), 'T Second Example Inc. Two Tiles and its other apps Searching Google for “Second Example Inc.” about 2 min Stop');
  assert.equal(row(inLine('list', { sec: 70, a: 1200, k: 3 })), 'T Second Example Inc. Two Tiles and its other apps Reading the list of its ads: 1,200 so far about 2 min 1,200 ads · 3 apps Stop');
  assert.equal(row(inLine('open', { sec: 20, a: 1, o: 200, u: 60, k: 1 })), 'T Second Example Inc. Two Tiles and its other apps Opening its ads: 140 of 200 about 1 min 1 ad · 1 app Stop');
  assert.equal(row(inLine('wait', { id: 'n:river works', n: '', t: 'River Works', app: [], na: 0, c: '' })), 'R River Works All its apps Next Remove');
  // one that is copied from the competitor panel takes seconds: nothing to stop
  assert.match(row(inLine('copy', { id: 'k7' })), /Taking its ads from the competitor panel$/);
  assert.match(row(inLine('find', { app: [['a.a', 'One', ''], ['a.b', 'Two', ''], ['a.c', 'Three', '']], na: 9 })), /One, Two, Three \+ 6 and its other apps/);
  const bars = (x) => [...ads({ line: [x] }).matchAll(/<i(?: class="(\w+)")? style="--p:(\d+)%">/g)].map((y) => (y[1] || '') + y[2]);
  assert.deepEqual([bars(inLine('wait')), bars(inLine('list', { a: 100 })), bars(inLine('open', { o: 200, u: 50 }))], [['0', '0', '0'], ['ok100', '50', '0'], ['ok100', 'ok100', '75']]);
  // the first one that waits is the next one
  assert.deepEqual([...ads({ line: [inLine('open'), inLine('wait', { id: 'a.x' }), inLine('wait', { id: 'a.y' })] }).matchAll(/<small>(Next|Waiting)<\/small>/g)].map((x) => x[1]), ['Next', 'Waiting']);
  // how long all of them take; without the helper nobody knows, and it is said what to do
  const foot = (o, k = 1) => text(ads({ line: Array.from({ length: k }, (_, i) => inLine('wait', { id: 'a.' + i })), ...o }).split('<p class="gxf">')[1].split('</p>')[0]);
  assert.match(foot({ all: 50 }), /^Its ads are here in about 1 minute , their countries a little later\. You can close this page/);
  assert.match(foot({ all: 415 }, 3), /^The ads of all 3 are here in about 7 minutes , /);
  assert.match(foot({ all: 7300 }, 3), /^The ads of all 3 are here in about 2 hours , /);
  for (const s of ['away', 'hang', 'off', 'key']) assert.match(foot({ hp: { s, t: 0, r: 0, u: '' } }), /^They go on by themselves when the helper is back: nothing is lost\.$/, s);
  assert.match(foot({ hp: { s: 'rest', t: 0, r: at, u: '' } }), /when Google's rest is over/);
  assert.match(foot({ hp: null }), /^The competitor panel does not answer right now\./);
  // nothing new for a while, although the helper is on
  assert.match(row(inLine('list', { quiet: 9 * 6e4 })), /Nothing new for 9 minutes\. It goes on by itself\./);
  assert.doesNotMatch(row(inLine('list', { quiet: 9 * 6e4 }), { hp: { s: 'away', t: 0, r: 0, u: '' } }), /Nothing new/);
  assert.match(row(inLine('list', { er: 1 })), /The competitor panel does not answer\. It is asked again by itself\./);
  // the helper: one line when it is well, else its box with what to do
  const top = (h) => text(ads({ hp: h }).split('<form')[0]);
  assert.equal(top({ s: 'on', t: Date.now() - 12e3, r: 0, u: '' }), 'Google ads of many apps Google ads helper: on last heard 12 s ago How to install the helper');
  assert.match(top({ s: 'away', t: at, r: 0, u: '' }), /^Google ads of many apps How to install the helper Google ads helper: off since .+ Open Chrome on the computer /);
});

test('page: Ads: what became of the lines that were typed; those that did not work stay in the box', async () => {
  const say = (L) => text(ads({}, L).split('<div class="gxy" role="status">')[1].split('</div>')[0]);
  assert.equal(say([['a', 'new', 'A'], ['b', 'new', 'B'], ['c', 'line', 'C'], ['d', 'here', 'D'], ['e', 'here', 'E'], ['f', 'panel', 'F'], ['com.no.no', 'none', ''], ['!!', 'what', ''], ['z', 'many', '']]),
    '2 companies added to the line · 1 in line already, with its company · 2 read in the last 24 hours: they are below under “Ready” · 1 from the competitor panel, without waiting. com.no.no is not on Google Play. !! is no app link, app ID or company name. z did not fit any more: 50 at a time, and 100 companies a day, for everybody together.');
  assert.equal(say([]), '');
  // one question at a time; the list is asked for with what the page has of it; titles that were missing are asked for again
  const L = [];
  const asked = () => L.map((x) => x[0]);
  const wait = () => new Promise((r) => setImmediate(r));
  M.reply = (what) => new Promise((r) => L.push([what, (j, status = 200) => r({ ok: status === 200, status, json: async () => j })]));
  M.draws = 0;
  m("RT={t:'ads',s:'',app:'',x:''};GXC.clear();Object.assign(GXL,{j:null,w:'',x:null,q:[],err:'',f:0,bad:'',m:0,t:0,txt:'later line',say:null});ask=(u)=>reply(u);askSend=(u,x)=>reply(u+' '+JSON.stringify(x));gxDraw=()=>draws++;selBar=()=>{}");
  timers.length = 0;
  m('gxAsk()');
  m("gxAsk({add:'com.a.a\\nnope'})");
  m("gxAsk({stop:'com.x.y'})");
  assert.deepEqual(asked(), ['search/many.json']);
  L.shift()[1](listOf({ co: [comp()], a: { 'a.b': ['A', ''] }, line: [inLine('wait')] }));
  await wait();
  assert.deepEqual(asked(), ['search/many?v=1-1 {"add":"com.a.a\\nnope"}']);
  L.shift()[1](listOf({ co: undefined, a: undefined, line: [inLine('wait')], said: [['com.a.a', 'new', 'A'], ['nope', 'none', '']] }));
  await wait();
  assert.deepEqual([m('GXL.txt'), m('GXL.j.co.length'), m("GXL.j.a['a.b'][0]"), asked()[0]], ['nope\nlater line', 1, 'A', 'search/many?v=1-1 {"stop":"com.x.y"}']);
  // a click that fails: why, and the list stays
  L.shift()[1]({ error: 'none' }, 404);
  await wait();
  assert.deepEqual([m('GXL.bad'), m('GXL.err'), m('GXL.j.line.length'), timers.at(-1)[1]], ['none', '', 1, 5000]);
  // lines that did not get through are in the box again
  m("GXL.txt='';gxAsk({add:'com.a.a\\nTwo'})");
  L.shift()[1]({ error: 'many' }, 429);
  await wait();
  assert.deepEqual([m('GXL.txt'), m('GXL.bad')], ['com.a.a\nTwo', 'many']);
  const next = async (j, status) => { timers.at(-1)[0](); const q = L.shift(); q[1](j, status); await wait(); return q[0]; };
  M.document.hidden = false;
  assert.equal(await next(listOf({ co: [comp()], miss: 1 })), 'search/many.json?v=1-1');
  assert.equal(timers.at(-1)[1], 5000);
  assert.equal(await next(listOf({ co: [comp()], a: { 'a.b': ['A', ''] } })), 'search/many.json'); // (the titles that were missing)
  assert.equal(timers.at(-1)[1], 60000);
  // it does not answer: later and later; nobody is signed in any more: no question more
  await next({}, 500);
  await next({}, 500);
  assert.deepEqual([m('GXL.err'), m('GXL.f'), timers.at(-1)[1], m('GXL.j.co.length')], ['off', 2, 20000, 1]);
  const n = timers.length;
  await next({}, 401);
  assert.deepEqual([m('GXL.err'), timers.length], ['login', n]);
  // a company that was read once more is fetched again when it is the open one
  m("Object.assign(GXL,{err:'',f:0});RT={t:'ads',s:'AR0000011',app:'',x:''};GXC.set('AR0000011',{j:{at:5,v:{},g:{}},w:0,err:'',G:new Map(),app:'',by:'n',all:false});gxAsk()");
  L.shift()[1](listOf({ v: '2-2', co: [comp()] }));
  await wait();
  assert.deepEqual(asked(), ['search/many.json?co=AR0000011']);
  L.shift()[1]({ at: 9, id: 'AR0000011', v: {}, g: goog(), apps: [] });
  await wait();
  assert.equal(m("GXC.get('AR0000011').j.at"), 9);
  // taken away: back at the list
  m("RT={t:'ads',s:'AR0000011',app:'',x:''};globalThis.location={hash:''};gxAsk({drop:'AR0000011'})");
  L.shift()[1](listOf({ v: '3-3' }));
  await wait();
  assert.deepEqual([m('location.hash'), m("GXC.has('AR0000011')"), m('GXL.j.co.length')], ['ads', false, 0]);
  m('ask=askSend=null;GXL.j=null');
});

test('page: Ads: the companies that are here, and those that brought nothing', () => {
  const card = (o) => text(ads({ co: [comp(o)], a: { 'a.b': ['One', ''], 'c.d': ['Two', ''] } }).split('<ul class="gxc">')[1].split('</ul>')[0]);
  assert.match(card(), /^Example Media Ltd Running O T \+5 more ads 860 apps with ads 7 countries with ads 12 Read (?:today|yesterday), \d\d:\d\d All its ads ›$/);
  assert.match(card({ r: 0 }), /^Example Media Ltd Not running /);
  // read once, days ago: nobody knows whether they run now
  assert.match(card({ once: Date.now() - 9 * 864e5 }), /^Example Media Ltd Ran on \d+ \w{3} O T /);
  assert.match(card({ once: undefined, k: 7 }), /Running .+ From the competitor panel /);
  assert.match(card({ cc: 0, cw: 40 }), /countries so far – Read/);
  assert.match(card({ ads: 1, apps: 1, top: [['c.d', 1, 1]], cc: 0 }), /T ad 1 app with ads 1 countries with ads – /);
  assert.match(card({ cc: 1 }), /country with ads 1 /);
  const order = (by) => { m('GXS=o', by); const L = [...ads({ co: [comp({ id: 'AR0000001', at: 3, ads: 5, apps: 9 }), comp({ id: 'AR0000002', at: 2, ads: 9, apps: 1 }), comp({ id: 'k3', at: 1, ads: 7, apps: 9 })] }).matchAll(/<li data-k="([^"]+)"><div class="tp">/g)].map((x) => x[1]); m("GXS='at'"); return L; };
  assert.deepEqual([order('at'), order('n'), order('a')], [['AR0000001', 'AR0000002', 'k3'], ['AR0000002', 'k3', 'AR0000001'], ['k3', 'AR0000001', 'AR0000002']]);
  assert.match(ads({ co: Array.from({ length: 30 }, (_, i) => comp({ id: 'AR10000' + i })) }), /data-gxm>Show more \(6 left\)</);
  assert.match(text(ads({})), /No company here yet\. Paste the links of the apps above, or open a list in Topics, Market or Search and press “Select apps”\./);
  // why without ads, and what can be done
  const no = (x) => { const h = ads({ no: [x] }).split('<ul class="gxw">')[1].split('</ul>')[0]; return [text(h), [...h.matchAll(/data-gx="(\w+)"/g)].map((y) => y[1]).join()]; };
  assert.deepEqual(no(ended('zero', { na: 3 })), ['X X and Y + 2 apps “Nobody Works” is an advertiser at Google, but has no ads there. Try again Remove', 'again,drop']);
  assert.match(no(ended('none'))[0], /Google's ad library has no advertiser named “Nobody Works”\./);
  assert.match(no(ended('late'))[0], /Nothing came for two days, so it ended\./);
  const [t, b] = no(ended('pick', { ch: [{ id: 'AR0000055', n: 'Nobody Works Inc.', c: 'us', m: 40 }, { id: 'AR0000056', n: 'Nobody Works II', c: '', m: 0 }] }));
  assert.deepEqual([t, b], ['X X and Y Google has no advertiser named exactly “Nobody Works”. Is it one of these? Nobody Works Inc. about 40 ads Nobody Works II Try again Remove', 'pick,pick,again,drop']);
  assert.equal(no(ended('known', { co: 'Acme', ok: 0 }))[1], 'drop');
  assert.match(text(ads({ no: [ended('constructor')] })), /It ended without ads\./);
});

test('page: Ads: for everybody who is signed in: what only the admin can do is not offered', () => {
  // (the tab "Ads" and "Select apps" are hidden from nobody)
  assert.doesNotMatch(html, /body[^{},]*\.own[^{}]*(?:data-m=a|gxsel)/);
  const o = { co: [comp()], no: [ended('zero'), ended('known', { id: 'com.x.z', co: 'Acme', ok: 1 })], line: [inLine('find')] };
  const does = (own) => [...ads(o, null, own).matchAll(/data-gx="(\w+)"/g)].map((x) => x[1]).join();
  assert.deepEqual([does(true), does(false)], ['stop,again,drop,drop', 'stop,again']);
  for (const own of [true, false]) assert.match(text(ads(o, null, own)), /^Google ads of many apps Google ads helper: on .+ Get their ads App links, app IDs or company names, .+ In line .+ Ready .+ Without ads /);
});

// How the helper is installed (#ads/helper): c: what is known of it and its download (GXH), h: its state
const guide = (c = {}, h = { s: 'on', t: at, r: 0, u: 'https://tool.example/' }, l = {}) => m("(()=>{RT={t:'ads',s:'helper',app:'',x:''};Object.assign(GXH,{j:null,w:0,at:Date.now(),err:'',z:'',c:0},o.c);Object.assign(GXL,{j:o.j,w:'',err:'',t:Date.now()},o.l);const h=hiPage();GXL.j=null;RT={t:'gallery',s:'',app:'a.b',x:'/ads'};return h})()", { c, l, j: listOf({ hp: h }) });
const HI = { v: '1.2.3', t: 'Sample Helper', d: 'sample-helper', n: 15393 };

test('page: Ads: how the helper is installed: the steps, its download, and whether one is on already', () => {
  const t = text(guide({ j: HI }));
  assert.match(t, /^← Ads Install the Google ads helper The helper is an extension for Chrome, .+ Google ads helper: on A computer has it already, .+ Download it Download the helper Version 1\.2\.3, 15 KB Unpack the file Mac: double-click “sample-helper\.zip” ?\. /);
  assert.deepEqual([...guide({ j: HI }).matchAll(/<li><h3>([^<]+)</g)].map((x) => x[1]), ['Download it', 'Unpack the file', "Open Chrome's page for extensions", 'Turn on “Developer mode”', 'Click “Load unpacked”', 'Connect it to the competitor panel', 'Check it']);
  assert.match(t, /Is “Sample Helper” in the list already\? .+ Choose the folder “sample-helper” ?, then “Select” .+ Ask the admin: without this step the helper cannot start\. Open competitor panel ↗ Check it /);
  // one that is not on: what to do, without a way to this page itself
  const off = guide({ j: HI }, { s: 'away', t: 0, r: 0, u: 'https://tool.example/' });
  assert.match(text(off), /Google ads helper: off Open Chrome on the computer .+ Open competitor panel ↗ Download it /);
  assert.doesNotMatch(off, /How to install|A computer has it already/);
  assert.match(text(guide({ j: HI }, null)), /it is not known whether a helper is on\. Download it /);
  assert.match(text(guide({ j: HI }, null, { j: null })), /Asking whether a helper is on… Download it /);
  assert.doesNotMatch(guide({ j: HI }, null), /Open competitor panel/);
  // the download: on its way, there, or why not
  const say = (c) => /<button [^>]*data-gx="zip"[^>]*>[^]*?<\/p>/.exec(guide(c))[0];
  assert.match(say({ j: HI, z: 'w' }), /aria-disabled="true">Downloading…</);
  assert.equal(text(say({ j: HI, z: 'ok' })), 'Download the helper “sample-helper.zip” is in your Downloads folder.');
  assert.equal(text(say({ err: 'none' })), 'Download the helper The file is not here yet. Please ask the admin of this panel.');
  assert.equal(text(say({ j: HI, z: 'none' })), 'Download the helper The file is not here yet. Please ask the admin of this panel.');
  assert.equal(text(say({ j: HI, z: 'login' })), 'Download the helper Your login has ended. Log in again');
  assert.equal(text(say({ j: HI, z: 'constructor' })), 'Download the helper The program did not answer. Please try again in a minute.');
  // what the program says of it is text, and a file name of plain letters
  const X = '"><img src=x onerror=1>';
  const odd = guide({ j: { v: X, t: X, d: '../' + X, n: X }, z: 'ok' }, { s: 'away', t: 1, r: 0, u: 'https://x/' + X });
  assert.doesNotMatch(odd, /<img|\.\.\//);
  assert.match(text(odd), /“imgsrcxonerror1\.zip” is in your Downloads folder/);
});

test("page: Ads: the installation page asks for the helper's version once, and again a while after an error; the zip is saved under its own name", async () => {
  const L = [];
  const wait = () => new Promise((r) => setImmediate(r));
  M.reply = (what) => new Promise((r) => L.push([what, r]));
  const js = (j, status = 200) => ({ ok: status === 200, status, json: async () => j, blob: async () => 'the zip' });
  const saved = [];
  const D = M.document;
  M.document = { ...D, createElement: () => ({ click() { saved.push([this.href, this.download]); } }) };
  const U = M.URL;
  M.URL = { createObjectURL: (b) => 'blob:' + b, revokeObjectURL() {} };
  m("RT={t:'ads',s:'helper',app:'',x:''};ask=(u)=>reply(u);gxDraw=()=>hiPage();selBar=()=>{};Object.assign(GXH,{j:null,w:0,at:0,err:'',z:'',c:0});Object.assign(GXL,{j:null,w:'',err:'',t:Date.now()});hiPage();hiPage()");
  assert.deepEqual(L.map((x) => x[0]), ['search/helper.json']);
  L.shift()[1](js({ error: 'off' }, 500));
  await wait();
  assert.deepEqual([L.length, m('GXH.err')], [0, 'off']);
  m('GXH.at=Date.now()-31e3;hiPage()');
  L.shift()[1](js(HI));
  await wait();
  assert.deepEqual([L.length, m('GXH.err'), m('GXH.j.v')], [0, '', '1.2.3']);
  // (the state of the helper, when what the page has of it is older)
  m('GXL.t=Date.now()-6e3;hiPage();hiPage()');
  assert.deepEqual(L.map((x) => x[0]), ['search/many.json']);
  timers.length = 0;
  L.shift()[1](js(listOf()));
  await wait();
  assert.equal(timers.at(-1)[1], 10000);
  m('hiGet();hiGet()');
  assert.deepEqual([L.map((x) => x[0]).join(), m('GXH.z')], ['search/helper.zip', 'w']);
  L.shift()[1](js(null));
  await wait();
  assert.deepEqual([saved.join(), m('GXH.z')], ['blob:the zip,sample-helper.zip', 'ok']);
  m('hiGet()');
  L.shift()[1](js({ error: 'none' }, 404));
  await wait();
  assert.deepEqual([saved.length, m('GXH.z')], [1, 'none']);
  M.document = D;
  M.URL = U;
  m("RT={t:'gallery',s:'',app:'a.b',x:'/ads'};ask=null;GXL.j=null");
});

test('page: Ads: one company: its numbers, its apps, and only the ads of the app that is picked', () => {
  const v = { ...comp(), adv: [{ id: 'AR0000011', n: 'Example Media Ltd', c: 'hk', k: 800, r: 700 }, { id: 'AR0000012', n: 'Example Media Ltd', c: 'hk', k: 60, r: 65 }], su: 4, sp: 1 };
  const one = (o = {}, { G = [], ...c } = {}, x = '', own = true) => m("(()=>{OWN=o.own;RT={t:'ads',s:'AR0000011',app:'',x:''};Object.assign(GXL,{j:o.L,bad:'',arm:o.x});GXC.clear();GXC.set('AR0000011',{j:o.j,w:0,err:'',G:new Map(o.G),app:'',by:'n',all:false,...o.c});const h=gxCo('AR0000011'),J=gxJ();ADO='now';return[h,J&&J.g.n]})()",
    { L: listOf(), j: { id: 'AR0000011', at: v.at, v: { ...v, ...o }, g: goog({ n: 860 }), apps: [[500, 400, { id: 'a.b', t: 'One', d: 10 }], [360, 365, { id: 'c.d', t: 'Two', d: 900 }], [3, 0, { id: 'gone.app' }]] }, c, G, x, own });
  const [h, n] = one();
  const t = text(h);
  assert.equal(n, 860);
  assert.match(t, /^← Ads Example Media Ltd Running Read again Open at Google ↗ Remove Read today, \d\d:\d\d: all its 860 ads; 4 of them could not be opened; 1 picture ad does not tell which app\. Its 2 advertisers at Google: /);
  assert.match(t, /ads 860 running now 765 apps with ads 7 countries with ads 12 first ad 8 Jun 2026 Its apps 7 with ads Most ads Installs a day O One 500 ads · 10\/day T Two 360 ads · 900\/day g gone\.app 3 ads Click an app to see only its ads below\. Ad material /);
  assert.match(t, /Its strategy in short /);
  assert.match(h, /href="https:\/\/adstransparency\.google\.com\/advertiser\/AR0000011\?region=anywhere"/);
  // by installs a day
  assert.deepEqual([...one({}, { by: 'd' })[0].matchAll(/data-gxa="([^"]+)"/g)].map((x) => x[1]), ['c.d', 'a.b', 'gone.app']);
  // one app: its own ads, when they are here
  const [h2, n2] = one({}, { app: 'c.d', G: [['c.d', { g: goog({ n: 360 }) }]] });
  assert.equal(n2, 360);
  assert.match(text(h2), /Below: only the ads of Two \. Open the app › Its marketing sources › Show the ads of all its apps Ad material /);
  assert.match(h2, /data-gxa="c\.d" aria-pressed="true"/);
  assert.match(text(one({}, { app: 'c.d', G: [['c.d', null]] })[0]), /Show the ads of all its apps Loading its ads… /);
  assert.match(text(one({}, { app: 'c.d', G: [['c.d', { err: 'google' }]] })[0]), /Show the ads of all its apps Google Play did not answer\. Try again /);
  // cut, still coming, from the competitor panel; the second click of Remove
  assert.match(text(one({ cut: 1, su: 0, sp: 0, cw: 9 })[0]), /: its newest 860 ads, it has more\. The countries of 9 more ads come by themselves\. /);
  assert.match(text(one({ k: 7, once: undefined })[0]), /Copy again Open at Google ↗ Remove From the competitor panel, where its ads are read every day\. Copied here today, /);
  assert.match(text(one({}, {}, 'AR0000011')[0]), /Really remove\?/);
  // anybody else can read it again, and not take it away for everybody
  for (const x of ['', 'AR0000011']) assert.match(text(one({}, {}, x, false)[0]), /^← Ads Example Media Ltd Running Read again Open at Google ↗ Read today, /);
  m("OWN=false;GXL.j=null;GXL.arm='';GXC.clear();RT={t:'gallery',s:'',app:'a.b',x:'/ads'}");
});

test('page: Ads: addresses, times, and every name of a company, app or advertiser written as text', () => {
  assert.deepEqual(['AR1234567', 'k7', 'k', 'AR12', 'n:river', 'AR1234567/x', '<b>', 'K7'].map((s) => m('gxId(o)', s)), ['AR1234567', 'k7', '', '', '', '', '', '']);
  assert.deepEqual([1, 59, 61, 5000, 5400, 90000].map((s) => m('gxMin(o)', s)), ['about 1 min', 'about 1 min', 'about 2 min', 'about 84 min', 'about 2 hours', 'about 25 hours']);
  const now = new Date();
  const noon = (d) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - d, 12, 5).getTime();
  assert.deepEqual([m('gxWhen(o)', noon(0)), m('gxWhen(o)', noon(1)), m('gxWhen(o)', noon(2))], ['today, 12:05', 'yesterday, 12:05', m('when(o)', noon(2))]);
  const X = '"><img src=x onerror=1>';
  const page = [
    ads({ line: [inLine('find', { n: X, t: X, app: [['a.b', X, X]] }), inLine('wait', { id: X, n: X, c: X })], no: [ended('pick', { id: X, names: [X], app: [['a.b', X, '']], ch: [{ id: X, n: X, c: X, m: 1 }] }), ended('known', { co: X })], co: [comp({ id: X, n: X, c: X, st: ['y' + X, 'i' + X], top: [[X, 1, 1]] })], a: { [X]: [X, X] }, hp: { s: 'away', t: 1, r: 0, u: 'https://x/' + X } }, [[X, 'none', X], [X, 'new', X]]),
    m("(()=>{OWN=true;RT={t:'ads',s:'AR0000011',app:'',x:''};GXL.j=null;GXC.clear();GXC.set('AR0000011',{j:o,w:0,err:'',G:new Map(),app:'',by:'n',all:false});const h=gxCo('AR0000011');GXC.clear();OWN=false;RT={t:'gallery',s:'',app:'a.b',x:'/ads'};return h})()", { id: 'AR0000011', at, v: { ...comp(), n: X, c: X, adv: [{ id: 'AR0000011', n: X, c: X, k: 1 }, { id: X, n: X, k: 1 }, { id: 'AR0000012', n: X, k: 2 }] }, g: goog(), apps: [[1, 1, { id: X, t: X, ic: X }]] }),
  ].join('');
  assert.ok(page.includes(m('esc(o)', X)));
  assert.doesNotMatch(page, /<img src=x|<img [^>"]*onerror/);
  // (no attribute but the page's own ones: a name cannot close its quotes)
  for (const tag of page.match(/<[a-z][^>]*>/g)) assert.doesNotMatch(tag.replace(/"[^"]*"/g, ''), /onerror|img src=x/, tag);
});

test('page: Marketing sources: every name, text and address of an ad is written as text', () => {
  const X = '"><img src=x onerror=1>';
  const dirty = (v) => (typeof v === 'string' ? v + X : Array.isArray(v) ? v.map(dirty) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, y]) => [k, dirty(y)])) : v);
  const J1 = { ...dirty(answer({ g: goog(), w: { at, web: '', pub: '1', name: 'N', dom: 'd' }, s: { at, ads: [snap('a', 300)] }, e: { at, l: [{ id: '1', t: 'T', w: 'W', ic: 'x' }] } })), id: 'a.b' };
  J1.g.mo = goog().mo;
  const h = m("(()=>{const W=adWho(o,{t:o.p.t,dev:o.p.dev}),p=adPlan(o);return adWhere(o,W)+adBehind(W)+adMat(o)+adMore(o.g)+p.F.map(f=>f[2]).join('')+['v','i','t','s'].map(k=>adBig(adAll(o)[k][0],false)+adBig(adAll(o)[k][0],true)).join('')})()", J1);
  assert.ok(h.length > 9000);
  assert.doesNotMatch(h, /<img src=x|"onerror| onerror=1>|"">/);
  // (what is no country has no flag, and no name of its own)
  assert.doesNotMatch(h, /flags\/[^"]*[^a-z./"]/);
  // the button: the names behind the app, the advertiser's, the company's and the app's before it
  const adv = [{ id: 'AR0000011', n: 'N' + X, c: X }, { id: 'AR0000012', n: X, c: 'in' }];
  const bad = { names: [X, 'b' + X], adv, first: X, co: X };
  const L = ['wait', 'find', 'list', 'open', 'land', 'tidy'].map((st) => box(none, far(st, bad))).concat(['none', 'known', 'stop', 'late', 'fail', X].map((out) => box(none, far('done', { ...bad, out }))));
  L.push(box(goog({ in: 0, co: [], adv, once: at, sn: 3, su: 1, sp: 1 }), far('done', bad)));
  L.push(box(none, far(''), { p: { ...answer().p, legal: X } }), box(none, null, { c: { err: X, k: true } }));
  assert.ok(L.every((x) => x.length > 99), L.map((x) => x.length).join());
  assert.doesNotMatch(L.join(), /<img src=x|"onerror| onerror=1>|"">/);
});
