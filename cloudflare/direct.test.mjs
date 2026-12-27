// node --test cloudflare/direct.test.mjs: the trial whether Google's ad library answers this server. Google is made up here: nothing leaves this computer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MOST, NAMES, PLAN, ask, trial } from './direct.mjs';
import worker from './search.mjs';
import { HOUR, MIN, MINE, NOW, d1, need } from './testing.mjs';

const json = (x) => new Response(JSON.stringify(x));
const sorry = () => new Response('', { status: 302, headers: { location: 'https://www.google.com/sorry/index?continue=x' } });
const GOOGLE = {
  SearchSuggestions: (q) => json({ 1: [{ 2: { 1: 'example.com' } }, { 1: { 1: q[1], 2: 'AR0100', 3: 'IN' } }] }),
  SearchCreatives: (q) => json(q[4] ? { 1: [{ 1: q[3][1], 2: 'CR0300' }] } : { 1: [{ 1: q[3][1], 2: 'CR0200' }, { 1: q[3][1], 2: 'CR0201' }], 2: 'page2' }),
  GetCreativeById: () => json({ 1: { 17: [{ 1: 2356 }, { 1: 2840 }, { 1: 2076 }] } }),
};
// answer(n, what, question) can give another answer to the n-th question
function world(answer = () => null) {
  const asked = [];
  const w = { t: NOW, asked, env: { DB: d1(MINE) }, slept: 0 };
  globalThis.fetch = async (url, o) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://adstransparency.google.com');
    assert.deepEqual([o.method, o.redirect], ['POST', 'manual']);
    const what = u.pathname.split('/').pop();
    const q = JSON.parse(new URLSearchParams(o.body).get('f.req'));
    asked.push([w.t, what, q]);
    w.t += 400;
    const r = answer(asked.length, what, q);
    if (r instanceof Error) throw r;
    return r || GOOGLE[what](q);
  };
  w.run = () => trial(w.env, { clock: () => w.t, sleep: async (ms) => { w.t += ms; } });
  // (the timer: every five minutes)
  w.go = async (runs) => {
    let S;
    for (let i = 0; i < runs; i++) {
      const from = NOW + Math.ceil((w.t - NOW) / (5 * MIN)) * 5 * MIN;
      w.t = Math.max(w.t, from);
      S = await w.run();
      w.t = Math.max(w.t, from + 1);
    }
    return S;
  };
  w.kept = async () => JSON.parse(await w.env.DB.prepare("SELECT v FROM meta WHERE k = 'direct'").first('v'));
  return w;
}

test('one question: what counts as an answer, as a no and as a problem', async () => {
  const say = async (r) => {
    globalThis.fetch = async () => { if (r instanceof Error) throw r; return r; };
    const { o, s } = await ask('name', 'Example Games');
    return [o, s];
  };
  assert.deepEqual(await say(json({ 1: [] })), ['ok', 200]);
  assert.deepEqual(await say(json({})), ['ok', 200]);
  assert.deepEqual(await say(sorry()), ['no', 302]);
  assert.deepEqual(await say(new Response('', { status: 429 })), ['no', 429]);
  assert.deepEqual(await say(new Response('', { status: 403 })), ['no', 403]);
  assert.deepEqual(await say(new Response('<html>Our systems have detected unusual traffic')), ['no', 200]);
  assert.deepEqual(await say(new Response('unusual traffic', { status: 400 })), ['no', 400]);
  assert.deepEqual(await say(new Response('bad request', { status: 400 })), ['odd', 400]);
  assert.deepEqual(await say(new Response('7')), ['odd', 200]);
  assert.deepEqual(await say(new Response('', { status: 503 })), ['soft', 503]);
  assert.deepEqual(await say(new Error('no connection')), ['soft', 0]);
});

test('Google answers: two hours, slowly more, never more than the helper asks', need, async () => {
  const w = world();
  const S = await w.go(PLAN.length);
  assert.deepEqual([S.e, S.n, S.ok, S.no, S.w], ['yes', 201, 201, [], '']);
  assert.deepEqual(await w.kept(), S);
  assert.equal(w.asked.length, MOST);
  // a name, the ads of its advertiser, the next page of them, the countries of an ad, then the next name
  assert.deepEqual(w.asked.slice(0, 5).map((x) => x[1]), ['SearchSuggestions', 'SearchCreatives', 'SearchCreatives', 'GetCreativeById', 'SearchSuggestions']);
  assert.deepEqual(w.asked.slice(0, 5).map((x) => x[2]), [
    { 1: NAMES[0], 2: 20, 3: 20, 5: { 1: 1 } },
    { 2: 100, 3: { 1: 'AR0100' }, 7: { 1: 1, 2: 0 } },
    { 2: 100, 3: { 1: 'AR0100' }, 4: 'page2', 7: { 1: 1, 2: 0 } },
    { 1: 'AR0100', 2: 'CR0300', 5: { 1: 1, 2: 1 } },
    { 1: NAMES[1], 2: 20, 3: 20, 5: { 1: 1 } },
  ]);
  assert.deepEqual(S.L.slice(0, 4).map((x) => x.slice(1, 4).concat(x[5])), [['name', 'ok', 200, 2], ['ads', 'ok', 200, 2], ['ads', 'ok', 200, 1], ['ad', 'ok', 200, 3]]);
  // (every name of the list)
  assert.equal(new Set(w.asked.filter((x) => x[2][3] === 20).map((x) => x[2][1])).size, NAMES.length);
  // the pace: at most 6 in a minute, 160 in an hour
  const T = w.asked.map((x) => x[0]);
  const most = (ms) => Math.max(...T.map((t) => T.filter((y) => y >= t && y < t + ms).length));
  assert.ok(most(MIN) <= 6 && most(HOUR) <= 160, `${most(MIN)} ${most(HOUR)}`);
  // it is over: nothing more is asked
  await w.go(5);
  assert.equal(w.asked.length, 201);
});

test('Google says no: an hour of rest, then one more try, and no third one', need, async () => {
  const w = world((n) => (n >= 5 ? sorry() : null));
  let S = await w.go(3);
  assert.deepEqual([S.e, S.n, S.ok, S.no.length, S.s, S.w], ['', 5, 4, 1, 0, 'https://www.google.com/sorry/index']);
  assert.equal(S.r, S.no[0] + HOUR);
  const [n, t] = [w.asked.length, w.asked.at(-1)[0]];
  S = await w.go(11);
  assert.equal(w.asked.length, n); // (it rests)
  S = await w.go(4);
  assert.deepEqual([S.e, w.asked.length], ['no', n + 1]);
  assert.ok(w.asked.at(-1)[0] - t >= HOUR);
  await w.go(30);
  assert.equal(w.asked.length, n + 1);
});

test('A no that was only for a moment: it starts again from one question, with no more questions in all', need, async () => {
  const w = world((n) => (n === 60 ? sorry() : null));
  const S = await w.go(PLAN.length * 2);
  assert.deepEqual([S.e, S.no.length, S.n, S.ok, w.asked.length], ['yes', 1, 201, 200, 201]);
  // (the runs after the rest: 1, 2, 3 … questions again)
  const T = w.asked.slice(60).map((x) => Math.floor((x[0] - NOW) / (5 * MIN)));
  assert.deepEqual([...new Set(T)].slice(0, 5).map((t) => T.filter((y) => y === t).length), [1, 2, 3, 4, 5]);
});

test('Five problems in a row end it, with what Google said', need, async () => {
  const w = world(() => new Response('INVALID <b>', { status: 400 }));
  const S = await w.go(6);
  assert.deepEqual([S.e, S.n, S.ok, S.w], ['odd', 5, 0, 'INVALID <b>']);
  const v = world(() => new Error('no connection'));
  assert.deepEqual([(await v.go(6)).e, v.asked.length], ['soft', 5]);
  // (four and then an answer: it goes on)
  const u = world((n) => (n < 5 ? new Response('', { status: 503 }) : null));
  assert.equal((await u.go(PLAN.length)).e, 'yes');
  // (only the second pages are not understood: the next company, to the end)
  const x = world((n, what, q) => (q[4] ? new Response('old page', { status: 400 }) : null));
  const X = await x.go(PLAN.length);
  assert.deepEqual([X.e, X.n, X.w], ['yes', 201, 'old page']);
  assert.ok(X.ok > 130);
});

test('Runs that are cut off count too, and after six hours it is over', need, async () => {
  const w = world();
  const run = () => trial(w.env, { clock: () => w.t, sleep: async () => { throw new Error('cut off'); } }).catch((e) => e.message);
  for (let i = 0; i < 3; i++) [w.t] = [NOW + i * 5 * MIN, await run()];
  assert.deepEqual([(await w.kept()).s, w.asked.length], [3, 3]);
  w.t = NOW + 6 * HOUR + MIN;
  assert.equal((await w.run()).e, 'late');
  await w.go(3);
  assert.equal(w.asked.length, 3);
});

test('The timer of the program starts it, only where the reading of ads is set up', need, async () => {
  const env = { TEAM: 'team.example', AUD: 'panel-app', HOST: 'panel.example', DB: d1(MINE) };
  const asked = [];
  globalThis.fetch = async (url) => {
    const { hostname } = new URL(url);
    asked.push(hostname);
    return hostname === 'adstransparency.google.com' ? sorry() : new Response('no', { status: 404 });
  };
  const [log, error] = [console.log, console.error];
  console.log = console.error = () => {};
  try {
    const timer = async () => {
      const later = [];
      await worker.scheduled({}, env, { waitUntil: (p) => later.push(p) });
      await Promise.all(later);
    };
    await timer();
    assert.ok(!asked.includes('adstransparency.google.com'));
    env.TOOL = 'https://tool.example/';
    await timer();
    await timer(); // (it rests)
  } finally {
    Object.assign(console, { log, error });
  }
  assert.equal(asked.filter((h) => h === 'adstransparency.google.com').length, 1);
  const S = JSON.parse(await env.DB.prepare("SELECT v FROM meta WHERE k = 'direct'").first('v'));
  assert.deepEqual([S.n, S.ok, S.no.length, S.e, S.w], [1, 0, 1, '', 'https://www.google.com/sorry/index']);
});
