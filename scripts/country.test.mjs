// The country of a developer's Play Console account: read from the address Google Play shows (scripts/play.mjs countryOf) and
// kept for the topics' apps (scripts/country.mjs). All addresses here are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADDRESS, PRIVACY, countryOf, detailsCall, devCountryOf, pagesOf } from './play.mjs';
import { countries, followed, weekly } from './country.mjs';

test('an address: its country by the last line, in the ways Google writes it', () => {
  const is = {
    'India': 'in',
    '12 Example Road\nSurat, Gujarat 395000\nIndia': 'in',
    'Example 1\nLondon\nEC1A 1AA\nUnited Kingdom': 'gb',
    '1 rue Exemple\n75001 Paris\nFrance': 'fr',
    'Example St 1\nBerlin 10115\nGermany': 'de',
    'Example 1\nBelgrade\nSerbia': 'rs',
    '1 Example Way\nSan Jose, CA 95000\nUnited States': 'us',
    '1 EXAMPLE ROAD\n#01-01\nSingapore 068896': 'sg',
    'Example Rd. 1\nTaipei City\nTaiwan 110': 'tw',
    // the postcode after the country
    'ул. Примерная 1\nМосква\nRussia\n101000': 'ru',
    'Example St 1\nKyiv\nUkraine\n01001': 'ua',
    'Example Rd 1\nShenzhen, Guangdong Province\nChina\n518000': 'cn',
    // the country first
    '中国 广东省深圳市 例子路1号\n518000': 'cn',
    '대한민국 서울특별시 예시로 1\n01234': 'kr',
    'Example 1\nIstanbul\nTürkiye': 'tr',
    'Example 1\nIstanbul\nTurkey': 'tr',
    'Example 1\nHong Kong': 'hk',
    'Example 1\nCentral\nHong Kong SAR China': 'hk',
    "Abidjan\nCôte d’Ivoire": 'ci',
    'Example 1\nYangon\nMyanmar (Burma)': 'mm',
    'Example 1\nPrague\nCzechia': 'cz',
    'Seoul\nSouth Korea': 'kr',
    'Example 1\nHanoi\nVietnam\n': 'vn',
  };
  for (const [address, cc] of Object.entries(is)) assert.equal(countryOf(address), cc, address);
});
test('an address without a clear country gives none: never a guess', () => {
  for (const x of ['', null, undefined, '\n \n', 'Example Road 1', '12 India Street\nBoston', 'Georgia Avenue 5\nAtlanta, GA 30301']) assert.equal(countryOf(x), '', String(x));
  // codes that are not in use do not win over the ones that are (UK, FX, SU, YU, TP, ZR)
  assert.deepEqual(['United Kingdom', 'France', 'Russia', 'Serbia', 'Timor-Leste', 'Congo - Kinshasa'].map(countryOf), ['gb', 'fr', 'ru', 'rs', 'tl', 'cd']);
});
const answer = (home, gap = true) => {
  const f = [['https://dev.example'], ['mail@dev.example'], null, null, ['Legal Name', ['mail@dev.example'], [home], null]];
  const d = [];
  if (gap) d[3] = { [ADDRESS]: f };
  else d[ADDRESS - 1] = f;
  return [null, [null, null, d]];
};
test("a details answer: the address's field at its place or in the object at the end", () => {
  assert.equal(devCountryOf(answer('India')), 'in');
  assert.equal(devCountryOf(answer('India', false)), 'in');
  for (const d of [null, [], [null, [null, null, []]], [null, [null, null, [{ [ADDRESS]: [] }]]]]) assert.equal(devCountryOf(d), '');
  assert.deepEqual(JSON.parse(detailsCall('x.y', [ADDRESS])), [null, null, [[70]], null, null, [['x.y', 7]]]);
});

test("a details answer: the privacy page, and only what stands behind the @ of the developer's addresses", () => {
  const see = (pp, mail, legal) => pagesOf([null, [null, null, [null, { [PRIVACY]: [[null, null, null, null, null, [null, null, pp]]], [ADDRESS]: [['https://dev.example'], mail && [mail], null, null, ['Legal Name', legal && [legal], ['India'], null]] }]]]);
  assert.deepEqual(see('https://dev.example/privacy', 'some.body@Mail.Dev.example', 'office@legal.example '), { pp: 'https://dev.example/privacy', mh: ['mail.dev.example', 'legal.example'] });
  assert.deepEqual(see('http://a.example', 'x@dev.example', 'y@dev.example'), { pp: 'http://a.example', mh: ['dev.example'] });
  assert.deepEqual(see('javascript:alert(1)', 'no address', 'a@b'), { pp: '', mh: [] });
  for (const d of [null, [], [null, [null, null, []]], [null, [null, null, [{ [ADDRESS]: 5, [PRIVACY]: [[]] }]]]]) assert.deepEqual(pagesOf(d), { pp: '', mh: [] });
});

// Google Play of our own: apps { id: { home, only: [countries] } }
function play(apps) {
  const w = { apps, asked: [], fail: [] };
  w.post = async (rpc, page, cc, calls) => {
    assert.deepEqual([rpc, page], ['Ws7gDc', '/store/apps/details']);
    w.asked.push([cc, calls.length]);
    const bad = w.fail.shift();
    if (bad) throw Object.assign(new Error(`HTTP ${bad}`), { status: bad });
    return new Map(calls.map((c, i) => {
      const a = w.apps[JSON.parse(c)[5][0][0]];
      return [i + 1, a && (!a.only || a.only.includes(cc)) ? answer(a.home) : null];
    }));
  };
  return w;
}
const run = (w, old, want, day) => countries(old, want, { post: w.post, day, gapMs: 0 });

test('the apps: of the daily topics and of the looks, each with the country its page was read in', () => {
  const m = followed({ 'a.b': { cc: 'in' }, 'c.d': {}, '../x': { cc: 'us' }, 'e.f': { cc: 'xyz' } }, [{ apps: { 'a.b': { cc: 'br' }, 'g.h': { cc: 'jp' } } }, null]);
  assert.deepEqual([...m], [['a.b', 'in'], ['c.d', 'us'], ['e.f', 'us'], ['g.h', 'jp']]);
});
test('all apps once a day, 100 at a time, then only new ones; not in the US: asked for in its own country', async () => {
  const apps = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`a.n${i}`, { home: i % 2 ? 'India' : 'Vietnam' }]));
  apps['only.id'] = { home: 'Example 1\nSingapore 068896', only: ['id'] };
  apps['no.home'] = { home: '' };
  const w = play(apps);
  const want = new Map([...Object.keys(apps).map((id) => [id, id === 'only.id' ? 'id' : 'us']), ['not.there', 'br']]);
  const r = await run(w, null, want, '2026-12-23');
  assert.deepEqual(w.asked, [['us', 100], ['us', 100], ['us', 33], ['id', 1], ['br', 1]]);
  assert.deepEqual([r.data.day, r.data.a['a.n0'], r.data.a['a.n1'], r.data.a['only.id'], r.data.a['no.home'], r.data.a['not.there'], r.left, r.stop], ['2026-12-23', 'vn', 'in', 'sg', '', '', 2, null]); // '' = asked, none given
  assert.deepEqual(Object.keys(r.data.a), Object.keys(r.data.a).sort());
  // the same day: only those without a country (and new ones); an app that is not followed any more is dropped
  w.asked.length = 0;
  apps['no.home'].home = 'Example 1\nLagos\nNigeria';
  want.delete('a.n0');
  want.set('new.app', 'us');
  apps['new.app'] = { home: 'Example 1\nTokyo\nJapan' };
  const s = await run(w, r.data, want, '2026-12-23');
  assert.deepEqual(w.asked, [['us', 3], ['br', 1]]);
  assert.deepEqual([s.data.a['new.app'], s.data.a['no.home'], s.data.a['not.there'], 'a.n0' in s.data.a, s.data.a['a.n1'], s.found], ['jp', 'ng', '', false, 'in', 2]);
  // the next day all again: an account that moved shows its new country, one without an answer keeps the old one
  apps['a.n1'].home = 'Dubai\nUnited Arab Emirates';
  delete apps['a.n3'];
  const t = await run(w, s.data, want, '2026-12-24');
  assert.deepEqual([t.data.day, t.data.a['a.n1'], t.data.a['a.n3']], ['2026-12-24', 'ae', 'in']);
});
test('small apps: those without a country at once, all others of them once a week; a run that takes too long keeps what it has', async () => {
  const ids = Array.from({ length: 70 }, (_, i) => `s.n${i}`);
  const w = play(Object.fromEntries([...ids, 'big.app'].map((id) => [id, { home: 'India' }])));
  const want = new Map([...ids, 'big.app'].map((id) => [id, 'us']));
  const rare = new Set(ids);
  const go = (old, day, o = {}) => countries(old, want, { post: w.post, day, gapMs: 0, rare, ...o });
  let r = await go(null, '2026-12-23');
  assert.deepEqual([w.asked, r.left], [[['us', 71]], 0]);
  // seven days: every small app once, the others every day
  const n = [];
  for (let d = 24; d < 31; d++) {
    w.asked.length = 0;
    r = await go(r.data, `2026-12-${d}`);
    n.push(w.asked.reduce((s, [, k]) => s + k, 0) - 1);
  }
  assert.equal(n.reduce((a, b) => a + b), 70);
  assert.ok(Math.max(...n) < 25, String(n));
  for (const id of ids) assert.equal(Array.from({ length: 7 }, (_, i) => weekly(id, `2026-12-${24 + i}`)).filter(Boolean).length, 1, id);
  // its time is over: nothing more is asked, the day is not done, what is known stays
  w.asked.length = 0;
  const s = await go(r.data, '2026-12-31', { maxMs: -1 });
  assert.deepEqual([w.asked.length, s.stop, s.data.day, s.data.a['s.n1']], [0, 'its time is over', '2026-12-30', 'in']);
});
test('Google does not answer: what is known stays, and the next run asks again', async () => {
  const w = play({ 'a.b': { home: 'India' }, 'c.d': { home: 'India' } });
  const want = new Map([['a.b', 'us'], ['c.d', 'us']]);
  const old = { v: 1, day: '2026-12-22', a: { 'a.b': 'us' } };
  w.fail = [429];
  const r = await run(w, old, want, '2026-12-23');
  assert.deepEqual([r.data, r.stop, w.asked.length], [{ v: 1, day: '2026-12-22', a: { 'a.b': 'us' } }, 'HTTP 429', 1]);
  // one failure: tried once more
  w.fail = [500];
  assert.deepEqual((await run(w, r.data, want, '2026-12-23')).data, { v: 1, day: '2026-12-23', a: { 'a.b': 'in', 'c.d': 'in' } });
  // a damaged file is no file
  assert.deepEqual((await run(w, { v: 9, a: 'x' }, want, '2026-12-23')).data.a, { 'a.b': 'in', 'c.d': 'in' });
});
