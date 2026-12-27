// Does Google's ad library answer this server? The owner wants its ads without any computer, phone or extension that has to be on. Then this program has
// to ask Google's ad library (adstransparency.google.com) itself. That library refuses many servers, so first there is a trial: a few questions in every
// run of the timer, for two hours, never more of them in an hour than the owner's own helper asks. Google's no is taken: after the first one it rests an
// hour, the second one ends the trial for good. Nothing here tries to get around it.
//
// It asks for the ads of big companies that everybody knows, and keeps only how many things came, nothing of the ads. Its state is in the table meta,
// k = direct:
//   { a: began at, s: runs so far, n: questions, ok: answered ones, no: [when Google refused], r: rest until, q: the next question, k: names asked for,
//     e: '' (it goes on), yes (Google answered to the end), no (it refused twice), soft, odd (five problems of another kind in a row), late,
//     w: what an answer that was none said, L: [[time, question, result, status, ms, things in the answer], …] }
const RPC = 'https://adstransparency.google.com/anji/_/rpc/';
const MIN = 60e3;
export const NAMES = ['Duolingo', 'Spotify', 'Canva', 'Adobe', 'Samsung', 'Microsoft', 'Airbnb', 'Booking.com', 'Uber', 'Netflix', 'Shopify', 'Grammarly', 'Dropbox', 'Zoom', 'Expedia', 'Nike', 'Adidas', 'IKEA', 'Lego', 'Sony', 'Philips', 'Bosch', 'Nestle', 'Unilever'];
const ASK = {
  // a company's name -> advertisers with a name like that
  name: (n) => ['SearchService/SearchSuggestions', { 1: n, 2: 20, 3: 20, 5: { 1: 1 } }],
  // an advertiser -> its ads of the whole world, the newest first, 100 at a time
  ads: (ar, next) => ['SearchService/SearchCreatives', { 2: 100, 3: { 1: ar }, 7: { 1: 1, 2: 0 }, ...(next && { 4: next }) }],
  // one ad -> its countries
  ad: (ar, cr) => ['LookupService/GetCreativeById', { 1: ar, 2: cr, 5: { 1: 1, 2: 1 } }],
};

// One question -> { o, s: status, ms, d: the answer }. o:
//   ok, no (Google refuses this server: it sends to another page, or a page comes instead of data), soft (no answer, or its server has a problem),
//   odd (it does not understand the question). With no and odd, d is what it said, or the page it sends to
export async function ask(what, ...x) {
  const [path, q] = ASK[what](...x);
  const t = Date.now();
  let s = 0;
  const end = (o, d) => ({ o, s, ms: Date.now() - t, d });
  try {
    const r = await fetch(`${RPC}${path}?authuser=`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'user-agent': 'Mozilla/5.0 (compatible; ad library reader)' },
      body: `f.req=${encodeURIComponent(JSON.stringify(q))}`,
      signal: AbortSignal.timeout(30e3),
    });
    s = r.status;
    if (s >= 500) return end('soft');
    if (s >= 300 && s < 400) return end('no', /^https?:\/\/[^?#]{1,100}/.exec(r.headers.get('location') || '')?.[0]);
    if (s === 403 || s === 429) return end('no');
    const text = await r.text();
    if (s !== 200) return end(/unusual traffic|captcha/i.test(text) ? 'no' : 'odd', text.slice(0, 200));
    try {
      const d = JSON.parse(text);
      return d && typeof d === 'object' ? end('ok', d) : end('odd', text.slice(0, 200));
    } catch {
      return end('no', text.slice(0, 200));
    }
  } catch {
    return end('soft');
  }
}

const list = (x) => (Array.isArray(x) ? x : []);
// What is asked after an answer, as a real reading does it: a company's name, the ads of its first advertiser, the next 100 of them, the countries of an ad
const NEXT = {
  name: (d) => {
    const ar = list(d[1]).map((x) => x?.[1]?.[2]).find((id) => /^AR\d+$/.test(id));
    return [list(d[1]).length, ar && ['ads', ar]];
  },
  ads: (d, ar, page) => {
    const cr = list(d[1]).map((x) => x?.[2]).find((id) => /^CR\d+$/.test(id));
    return [list(d[1]).length, !page && d[2] ? ['ads', ar, d[2]] : cr && ['ad', ar, cr]];
  },
  ad: (d) => [list(d[1]?.[17]).length, null],
};

// Questions in each run (every five minutes): 57 in the first hour, 144 in the second one
export const PLAN = [1, 2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 6, ...Array(12).fill(12)];
export const MOST = PLAN.reduce((a, b) => a + b); // 201 in all, also when it had to start again after a rest
const ROOM = 4 * MIN; // (the next run comes after five)
const REST = 60 * MIN;
const END = 6 * 60 * MIN; // (whatever happened: it is over then)

export async function trial(env, { clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const from = clock();
  const S = JSON.parse((await env.DB.prepare("SELECT v FROM meta WHERE k = 'direct'").first('v')) || 'null') || { a: from, s: 0, n: 0, ok: 0, no: [], r: 0, q: null, k: 0, e: '', w: '', L: [] };
  const keep = () => env.DB.prepare("INSERT INTO meta (k, v) VALUES ('direct', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(S)).run();
  if (S.e || from < S.r) return S;
  const many = PLAN[Math.min(S.s, PLAN.length - 1)];
  S.s++;
  if (from - S.a > END) S.e = 'late';
  // (kept before and after every question: a run that is cut off counts too)
  await keep();
  for (let i = 0; i < many && S.n < MOST && !S.e && from >= S.r && clock() - from < ROOM; i++) {
    if (i) await sleep(many > 6 ? 18e3 : 10e3);
    const q = S.q || ['name', NAMES[S.k++ % NAMES.length]];
    const x = await ask(...q);
    // (no answer: the same again; not understood: the next company)
    const [n, next] = x.o === 'ok' ? NEXT[q[0]](x.d, ...q.slice(1)) : [0, x.o === 'odd' ? null : q];
    S.n++;
    S.q = next || null;
    S.L.push([clock(), q[0], x.o, x.s, x.ms, n]);
    if (x.o === 'ok') S.ok++;
    else S.w = String(x.d || S.w);
    if (x.o === 'no') {
      S.no.push(clock());
      Object.assign(S, S.no.length > 1 ? { e: 'no' } : { r: clock() + REST, s: 0 });
    }
    const last = S.L.slice(-5);
    if (last.length === 5 && x.o !== 'ok' && last.every((y) => y[2] === x.o)) S.e = x.o;
    await keep();
  }
  if (!S.e && (S.s >= PLAN.length || S.n >= MOST)) {
    S.e = 'yes';
    await keep();
  }
  return S;
}
