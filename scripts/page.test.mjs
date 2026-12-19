// The page (site/index.html): the details page's daily installs chart (history files, a failed load, its notes) and
// the "found" counts. The page's own code runs in a sandbox (node:vm, declarations taken from its script): no browser,
// no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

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
    "let V='v1',D={chk:0,gen:0,rules:{stableMinAgeDays:30}},A=[],RT={t:'gallery',s:'',app:''},ONCE=false,FROZEN=false,TI={topics:[]},prevSeen=null,chartW=0;",
    'const $=id=>__el(id);',
    ...['esc', 'fmt', 'trim', 'sh', 'lc', 'MON', 'p2', 'uT', 'plural', 'DAY', 'ls', 'trk', 'tinfo', 'waitDaily', 'PRE_TXT', 'preChip', 'MTH', 'noChg', 'getJson', 'found', 'steady', 'badges'].map(decl),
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
  assert.match(rows, /^Sun 6 Dec 2026 300 Sat 5 Dec 2026 41 average of a 2-day step Fri 4 Dec 2026 41 average of a 2-day step Thu /);
  assert.match(rows, /Thu 3 Dec 2026 41 average of a 3-day step first measurement \(may hold more than one day\) Wed 2 Dec 2026 40 average of a 3-day step first measurement \(may hold more than one day\) Tue 1 Dec 2026 40 average of a 3-day step first measurement/);
});

test('page: a history file that fails to load is said so and tried again when the app is opened again, never by itself', async () => {
  const id = 'ok.app';
  const good = JSON.stringify({ id, d0: '2026-12-01', v: [5, 6, 7], since: Date.UTC(2026, 11, 1), upd: Date.UTC(2026, 11, 3, 6) });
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
  const none = { 404: () => new Response('not found', { status: 404 }), 'another app': () => new Response(JSON.stringify({ id: 'other.app', d0: '2026-12-01', v: [1] }), { status: 200 }) };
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
