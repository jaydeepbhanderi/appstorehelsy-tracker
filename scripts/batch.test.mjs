// Google Play asked many things in one request (scripts/batch.mjs): what goes together, what the answers give, errors, pauses.
// Google Play is a stand-in here; all apps are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batchClient, devName, firstPiece, nextPiece, pageOf } from './batch.mjs';

const FAST = { gapMs: 1, pauseMs: 5, maxGapMs: 4 };
const PIC = 'https://play-lh.googleusercontent.com/';
// an app's data as Google sends it: field n at place n - 1, those after the gap in one object at the end
const page = (o) => {
  const a = [];
  a[0] = [o.t];
  a[10] = [o.rel ?? 'Dec 1, 2025', [0]];
  a[12] = [[null, [null, o.d ?? '']]].map((x) => [x[1]]); // the translated description
  a[13] = [`${o.n}+`, o.n, o.n + 7, 'x'];
  a[69 - 1] = undefined;
  return [null, [null, null, [...a.map((x) => x ?? null).slice(0, 14), { 20: [o.iap ? '$1 per item' : null], 49: o.ads ? ['Contains ads'] : null, 52: [['4.3', 4.31], [], ['1K', 1000]], 69: ['Dev One', [null, null, null, null, [null, null, '/store/apps/dev?id=123']]], 73: [[null, o.raw ?? '']], 74: [[null, 'Short text']], 80: [[[o.g ?? 'Tools', null, 'TOOLS']]], 96: [[null, null, null, [null, null, `${PIC}ic`]]], 146: [[null, [1764547200]]] }]]];
};
const row = (id, t, g = 'Tools', inst = '1,000+', dev = 'Dev One') => {
  const r = [];
  r[0] = [id, 7];
  r[3] = t;
  r[5] = g;
  r[14] = dev;
  r[15] = inst;
  return [r];
};
const later = (id, t) => {
  const r = [];
  r[2] = t;
  r[12] = [id, 7];
  return r;
};
const search = (rows, token) => {
  const s = [];
  s[22] = [rows, [null, null, null, [null, token]]];
  return [[null, [null, s]]];
};
const more = (rows, token) => [[[rows, null, null, null, null, null, null, [null, token]]]];

// Google: answer(rpc, call, { cc, hl }) -> data, undefined (nothing for it, code 5) or a number (that code instead)
function google(answer) {
  const w = { asked: [], status: [] };
  w.fetch = async (url, o) => {
    const u = new URL(url);
    const rpc = u.searchParams.get('rpcids');
    const calls = JSON.parse(decodeURIComponent(o.body.slice('f.req='.length)))[0];
    w.asked.push({ rpc, cc: u.searchParams.get('gl'), hl: u.searchParams.get('hl'), n: calls.length });
    const bad = w.status.shift();
    if (bad) return { ok: false, status: bad, text: async () => '' };
    const out = calls.map(([id, call, , no]) => {
      const d = answer(id, JSON.parse(call), { cc: u.searchParams.get('gl') });
      return d === undefined || typeof d === 'number' ? ['wrb.fr', id, null, null, null, [d ?? 5], no] : ['wrb.fr', id, JSON.stringify(d), null, null, null, no];
    });
    // (in any order, in several pieces)
    return { ok: true, status: 200, text: async () => `)]}'\n\n12\n${out.reverse().map((x) => JSON.stringify([x])).join('\n34\n')}\n` };
  };
  return w;
}
const idOf = (call) => call[5][0][0];
const mark = (q, n) => `${q}_${n}_${'Q0p'.repeat(20)}`;

test('app pages: up to 100 in one request, one per country and language; an app that is not there is a 404', async () => {
  const w = google((rpc, call) => (idOf(call).startsWith('gone') ? undefined : page({ t: `App ${idOf(call)}`, n: 1000, g: 'Tools', iap: 1 })));
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate(FAST);
  const ids = [...Array.from({ length: 230 }, (_, i) => `a.n${i}`), 'gone.app'];
  const got = {};
  const err = {};
  const whole = await g.each([...ids.map((id) => [id, 'us']), ['b.one', 'in'], ['b.two', 'in']], async ([id, cc]) => {
    try {
      got[id] = await g.ask(() => client.app(id, cc));
    } catch (e) {
      err[id] = e;
    }
  });
  assert.equal(whole, true);
  assert.deepEqual(w.asked.map((x) => [x.rpc, x.cc, x.hl, x.n]).sort(), [['Ws7gDc', 'in', 'en', 2], ['Ws7gDc', 'us', 'en', 100], ['Ws7gDc', 'us', 'en', 100], ['Ws7gDc', 'us', 'en', 31]]);
  assert.equal(Object.keys(got).length, 232);
  assert.deepEqual([Object.keys(err), err['gone.app'].status, err['gone.app'].message], [['gone.app'], 404, 'not found']);
  assert.equal(g.req, 4);
  const { L, ...d } = got['a.n7'];
  assert.deepEqual(d, { appId: 'a.n7', title: 'App a.n7', developer: 'Dev One', developerId: '123', genre: 'Tools', genreId: 'TOOLS', released: 'Dec 1, 2025', updated: 1764547200000, score: 4.31, ratings: 1000, offersIAP: true, adSupported: false, icon: `${PIC}ic`, maxInstalls: 1007, installs: '1000+', summary: 'Short text', description: '' });
  assert.equal(typeof L, 'object');
  assert.deepEqual([pageOf(null, 'x'), pageOf([null, [null, null, [[null]]]], 'x')], [null, null]);
});

test('a search: its first 50 apps, then further pieces until there are no new ones; many searches in one request', async () => {
  const w = google((rpc, call) => {
    if (rpc === 'lGYRle') {
      const q = call[0][2][0];
      return search([row(`${q}.a`, `${q} one`), row(`${q}.b`, `${q} two`, 'Photography', '5,000,000+')], q === 'short' ? null : mark(q, 1));
    }
    const token = call[0][3];
    const [q, n] = String(token).split('_');
    // the same two again at the end: nothing new, so no further piece is asked for
    return n === '1' ? more([later(`${q}.b`, 'again'), later(`${q}.c`, `${q} three`)], mark(q, 2)) : more([later(`${q}.a`, 'again')], mark(q, 3));
  });
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate(FAST);
  const out = {};
  await g.each(['one', 'two', 'short'], async (q) => {
    out[q] = await g.ask(() => client.search(q, 'us', 'en'));
  });
  assert.deepEqual(out.one, [
    { appId: 'one.a', title: 'one one', genre: 'Tools', installs: '1,000+', dev: 'Dev One', lang: 'en' },
    { appId: 'one.b', title: 'one two', genre: 'Photography', installs: '5,000,000+', dev: 'Dev One', lang: 'en' },
    { appId: 'one.c', title: 'one three', genre: null, installs: null, dev: null, lang: 'en' },
  ]);
  assert.deepEqual([out.two.length, out.short.map((r) => r.appId)], [3, ['short.a', 'short.b']]);
  assert.deepEqual(w.asked.map((x) => [x.rpc, x.n]), [['lGYRle', 3], ['qnKhOb', 2], ['qnKhOb', 2]]);
  assert.deepEqual([firstPiece(null, 'en'), nextPiece(null, 'en')], [{ rows: [], token: null }, { rows: [], token: null }]);
});

test('no more pieces of a search after the time limit; what is not reached is told', async () => {
  const w = google((rpc, call) => (rpc === 'lGYRle' ? search([row(`${call[0][2][0]}.a`, 'x')], mark('t', 1)) : more([later('m.a', 'y')], mark('t', 2))));
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate(FAST);
  let left = 1; // the limit is over once the first search was asked
  const until = () => (left > 0 ? Infinity : 0);
  const seen = [];
  const whole = await g.each(['p', 'q'].concat(Array(600).fill('z')), async (q) => {
    const l = g.ask(() => client.search(q, 'us', 'en'));
    left = 0;
    seen.push((await l).length);
  }, until);
  assert.equal(whole, false);
  assert.ok(seen.length >= 1 && seen.every((n) => n === 1), 'only the first pieces');
  assert.equal(w.asked.some((x) => x.rpc === 'qnKhOb'), false);
});

test('"too many requests": a pause, slower, once more; after the pauses the rest is not asked', async () => {
  const w = google((rpc, call) => page({ t: `App ${idOf(call)}`, n: 5 }));
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate({ ...FAST, pauses: 1 });
  w.status = [429];
  assert.equal((await g.ask(() => client.app('a.a', 'us'))).title, 'App a.a');
  assert.deepEqual([g.paused, g.stop, w.asked.length], [1, null, 2]);
  w.status = [429, 429, 429];
  await assert.rejects(g.ask(() => client.app('b.b', 'us')));
  assert.match(String(g.stop), /429/);
  const n = w.asked.length;
  await assert.rejects(g.ask(() => client.app('c.c', 'us')), /stopped/);
  assert.equal(w.asked.length, n);
  assert.equal(await g.each(['d.d'], async () => {}), false);
});

test('one call without an answer is asked once more, then it fails alone', async () => {
  let n = 0;
  const w = google((rpc, call) => (idOf(call) === 'odd.app' && n++ < 1 ? 13 : idOf(call) === 'bad.app' ? 13 : page({ t: idOf(call), n: 5 })));
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate(FAST);
  const res = await Promise.allSettled(['ok.app', 'odd.app', 'bad.app'].map((id) => g.ask(() => client.app(id, 'us'))));
  assert.deepEqual(res.map((r) => r.value?.title ?? r.reason.message), ['ok.app', 'odd.app', 'no answer (13)']);
  assert.ok(res[2].reason.status === undefined, 'not a "not found"');
  // outside a gate nothing is asked
  await assert.rejects(client.app('x.x', 'us'), /ask through a gate/);
});

test("a developer's account, by number and by name, and suggestions", async () => {
  const w = google((rpc, call) => {
    if (rpc === 'MRTdke' || rpc === 'IRWBmd') return search([row('d.one', 'One')], mark('d', 1));
    if (rpc === 'qnKhOb') return more([later('d.one', 'One'), later('d.two', 'Two')], null);
    if (rpc === 'IJ4APc') return [[[['call blocker'], ['call recorder'], [7]]]];
    return undefined;
  });
  const { client, gate } = batchClient({ fetch: w.fetch, waitMs: 2 });
  const g = gate(FAST);
  const [a, b, s] = await Promise.all([g.ask(() => client.developer('6512345')), g.ask(() => client.developer('My+Studio%21')), g.ask(() => client.suggest('call', 'us'))]);
  assert.deepEqual([a.map((r) => r.appId), b.map((r) => r.appId), s], [['d.one', 'd.two'], ['d.one', 'd.two'], ['call blocker', 'call recorder']]);
  assert.deepEqual(w.asked.map((x) => x.rpc).sort(), ['IJ4APc', 'IRWBmd', 'MRTdke', 'qnKhOb'].sort());
  assert.deepEqual([devName('My+Studio%21'), devName('%E0%A4%A'), devName('12')], ['My Studio!', '%E0%A4%A', '12']);
  // in another country's store, with its further pieces
  w.asked.length = 0;
  await g.ask(() => client.developer('6512345', 'in'));
  assert.deepEqual(w.asked.map((x) => [x.rpc, x.cc]), [['MRTdke', 'in'], ['qnKhOb', 'in']]);
});
