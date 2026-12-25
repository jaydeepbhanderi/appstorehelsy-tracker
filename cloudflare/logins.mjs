// The panel's "Logins" and "Activity" lists, and its topic requests: a Cloudflare Worker on the panel's own address
// (/logins*), behind the panel's login (Cloudflare Access). Cloudflare keeps its login record for 24 hours only (Free
// plan): this program copies the panel's logins into a table of its own (D1) twice an hour, and adds up what each person
// clicks and looks at in the panel, per day. It shows both to the owner, nobody else. It also keeps the new topics that
// the other people of the panel ask the owner for, and the owner's answers. And it tells the page which company an app
// belongs to, by the owner's own list of companies.
//
//   GET /logins.json?me   { owner: true | false, asks }: does the signed-in person see the list (the page's "Logins"
//                         button)? asks: for the owner the topic requests that wait or are being added (of the last 30
//                         days), for others how many they made.
//   GET /logins.json      the owner: { at: ms of the last copy, old: 1 when copying did not work just now, since: ms of
//                         the first login kept, n: logins kept, rows: [[ms, email, kind, country], ...] newest first
//                         (at most ROWS), by: [[email, ms of the last login, logins], ...] }; others: 403.
//                         kind: 1 = login, 0 = refused, 2 = logged out.
//   POST /logins/use      anyone signed in, from the panel's page, about every 20 seconds while it is used: what the page
//                         counted since the last time, { t: [[type, its name, clicks], ...], a: [[type, app id, app name,
//                         times opened], ...] }. type: what was on the screen, a topic ("gallery") or a Market category
//                         ("market/a" all apps, "market/g" all games, "market/a-photography"). Whose clicks they are comes
//                         from the login, never from the page; the day (India) and the time from this program's clock.
//   GET /logins/use.json  the owner: { today, since: the first day kept, me: the owner's email, logins: [[email, ms of the
//                         last login], ...], rows: [[day, email, type, its name, clicks, apps opened, ms of the first one
//                         that day, of the last], ...] }, the last VIEW days, newest first.
//   GET /logins/use.json?day=2026-12-31   the owner: { apps: [[email, type, app id, app name, times opened], ...] }
//   POST /logins/ask      anyone signed in, from the panel's page: a new topic is wanted, { name, note }. 409: the same one
//                         of this person waits already; 429: too many.
//   GET /logins/asks.json { rows: [[id, ms, email, name, note, 0 waits | 1 is being added | 2 not added, ms of the answer,
//                         topic id], ...] }. The owner: everybody's, waiting ones first. Others: their own only, without
//                         an email.
//   POST /logins/answer   the owner: { id, st: 0 | 1 | 2, topic: the id of the topic that is being added }
//   GET /logins/companies.json   anyone signed in: { at: ms of this copy, c: [the companies' names, A to Z], a: { developer's
//                         name on Google Play: its company }, p: { app id: its company } }. A company is its place in
//                         c, several are a list of places. p has only the apps that their developer's name does not
//                         tell. 404: the owner has no such list.
//
// Set when it is deployed (deploy.py), never written in this public repository: TEAM (the login's address), AUD (the
// Access application), OWNER (email), ACCOUNT and HOST; TOKEN, a secret that can read the login record and nothing else;
// DB, the tables; COMPANIES, the tables of the owner's own tool with the list of companies (when there is one).
const ROWS = 1000;
const VIEW = 90;
const KEEP = 366; // days of Activity and of topic requests kept
const ASK = { waiting: 10, day: 20, rows: 300 }; // topic requests: one person's that wait, one person's a day, rows in a list
const API = 'https://api.cloudflare.com/client/v4';

const HEAD = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' };
const answer = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });

// ---- Who asks. Access puts a signed token on every request it lets through. It is checked here too (signature, this
// application, time), so the list stays closed even if the program could be reached another way.
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));

// The email of the token, or null (why: a word for the program's log, never an email).
export async function signedIn(request, env, now = Date.now()) {
  const no = (why) => {
    console.log(`logins: no valid login (${why})`);
    return null;
  };
  const token = request.headers.get('cf-access-jwt-assertion') || /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('cookie') || '')?.[1];
  if (!token) return no('no token');
  try {
    const [h, p, s] = token.split('.');
    const head = json(h);
    const x = json(p);
    if (head.alg !== 'RS256') return no('algorithm');
    if (x.iss !== `https://${env.TEAM}` || ![x.aud].flat().includes(env.AUD)) return no('another application');
    if (!(x.exp * 1000 > now) || x.nbf * 1000 > now + 60e3) return no('time');
    const r = await fetch(`https://${env.TEAM}/cdn-cgi/access/certs`, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (!r.ok) return no(`keys ${r.status}`);
    const jwk = (await r.json()).keys.find((k) => k.kid === head.kid);
    if (!jwk) return no('unknown key');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(`${h}.${p}`)))) return no('signature');
    return typeof x.email === 'string' && x.email ? x.email.trim().toLowerCase() : no('no email');
  } catch (e) {
    return no(`unreadable: ${e.name}`);
  }
}

// ---- The copy. Every login has an id of its own (the ray id), so one that is there already is never added twice, and
// nothing is ever removed.
export async function copyLogins(env, now = Date.now()) {
  const r = await fetch(`${API}/accounts/${env.ACCOUNT}/access/logs/access_requests?limit=1000&direction=desc`, {
    headers: { authorization: `Bearer ${env.TOKEN}` },
    signal: AbortSignal.timeout(15e3),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.success || !Array.isArray(j.result)) throw new Error(`login record: HTTP ${r.status} ${(j?.errors || []).map((e) => e.code).join(' ')}`);
  const rows = j.result
    .filter((e) => String(e.app_domain || '').split('/')[0] === env.HOST && e.ray_id && Date.parse(e.created_at))
    .map((e) => [String(e.ray_id), Date.parse(e.created_at), String(e.user_email || '').trim().toLowerCase().slice(0, 200), e.action === 'logout' ? 2 : e.allowed ? 1 : 0, String(e.country || '').toLowerCase().slice(0, 2)]);
  const add = env.DB.prepare('INSERT OR IGNORE INTO logins (id, t, email, kind, country) VALUES (?, ?, ?, ?, ?)');
  await env.DB.batch([...rows.map((x) => add.bind(...x)), env.DB.prepare("INSERT INTO meta (k, v) VALUES ('at', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(now)]);
  return rows.length;
}

async function list(env) {
  const at = (await env.DB.prepare("SELECT v FROM meta WHERE k = 'at'").first('v')) ?? 0;
  let old = 0;
  // the logins of the last minutes too; when that does not work: what the last copy has
  if (Date.now() - at > 15e3) {
    try {
      await copyLogins(env);
    } catch (e) {
      old = 1;
      console.error(`logins: not copied now: ${e.message}`);
    }
  }
  const [rows, by, all, last] = await env.DB.batch([
    env.DB.prepare('SELECT t, email, kind, country FROM logins ORDER BY t DESC LIMIT ?').bind(ROWS),
    env.DB.prepare('SELECT email, MAX(t) AS t, COUNT(*) AS n FROM logins WHERE kind = 1 GROUP BY email ORDER BY t DESC'),
    env.DB.prepare('SELECT COUNT(*) AS n, MIN(t) AS t FROM logins'),
    env.DB.prepare("SELECT v FROM meta WHERE k = 'at'"),
  ]);
  return {
    at: last.results[0]?.v ?? 0,
    ...(old ? { old } : {}),
    since: all.results[0].t,
    n: all.results[0].n,
    rows: rows.results.map((x) => [x.t, x.email, x.kind, x.country]),
    by: by.results.map((x) => [x.email, x.t, x.n]),
  };
}

// ---- Activity. Only what the owner's list needs: how many clicks, on which type of apps, which apps were opened.
const DAY = 864e5;
const india = (t) => new Date(t + 5.5 * 36e5).toISOString().slice(0, 10);
const TYPE = /^(market\/[ag](-[a-z][a-z-]{1,60})?|[a-z0-9][a-z0-9-]{0,60})$/;
const APP = /^(?=.{3,150}$)[A-Za-z]\w*(\.\w+)+$/;
// Text of the page: one line, no control or direction marks, at most n characters. (The page that shows it escapes it.)
const text = (s, n) => (typeof s === 'string' ? [...s.replace(/[\s\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()].slice(0, n).join('') : '');
const num = (n, max) => (Number.isInteger(n) && n > 0 ? Math.min(n, max) : 0);
const is = (re, s) => typeof s === 'string' && re.test(s);

// What the page sent, or null. Only the panel's own page may send something here (see fetch).
export async function sent(request) {
  try {
    const s = +request.headers.get('content-length') > 3e4 ? '' : await request.text();
    return s.length <= 3e4 ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

export async function addUse(x, env, email, now = Date.now()) {
  if (!Array.isArray(x?.t) || !Array.isArray(x.a)) return answer({ error: 'not readable' }, 400);
  const day = india(now);
  const types = x.t.slice(0, 40).filter((r) => Array.isArray(r) && is(TYPE, r[0])).map(([type, name, n]) => [day, email, type, text(name, 60) || type, num(n, 2000), now, now]);
  const apps = x.a.slice(0, 60).filter((r) => Array.isArray(r) && is(TYPE, r[0]) && is(APP, r[1]) && num(r[3], 200)).map(([type, app, title, n]) => [day, email, type, app, text(title, 120) || app, num(n, 200), now]);
  if (!types.length && !apps.length) return answer({ ok: true });
  // a page that went wrong cannot fill the tables
  const had = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM used WHERE day = ? AND email = ?) + (SELECT COUNT(*) FROM opened WHERE day = ? AND email = ?) AS n').bind(day, email, day, email).first('n');
  if (had > 3000) return answer({ ok: true });
  const addType = env.DB.prepare('INSERT INTO used (day, email, type, name, clicks, t0, t1) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (day, email, type) DO UPDATE SET name = excluded.name, clicks = clicks + excluded.clicks, t1 = excluded.t1');
  const addApp = env.DB.prepare('INSERT INTO opened (day, email, type, app, title, n, t1) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (day, email, type, app) DO UPDATE SET title = excluded.title, n = n + excluded.n, t1 = excluded.t1');
  await env.DB.batch([...types.map((r) => addType.bind(...r)), ...apps.map((r) => addApp.bind(...r))]);
  return answer({ ok: true });
}

async function useList(env, me, now = Date.now()) {
  const from = india(now - (VIEW - 1) * DAY);
  const [rows, apps, first, seen] = await env.DB.batch([
    env.DB.prepare('SELECT day, email, type, name, clicks, t0, t1 FROM used WHERE day >= ? ORDER BY day DESC, email, clicks DESC, t1 DESC').bind(from),
    env.DB.prepare('SELECT day, email, type, SUM(n) AS n FROM opened WHERE day >= ? GROUP BY day, email, type').bind(from),
    env.DB.prepare('SELECT MIN(day) AS d FROM used'),
    env.DB.prepare('SELECT email, MAX(t) AS t FROM logins WHERE kind = 1 AND t >= ? GROUP BY email').bind(now - VIEW * DAY),
  ]);
  const n = new Map(apps.results.map((r) => [`${r.day} ${r.email} ${r.type}`, r.n]));
  return {
    today: india(now),
    since: first.results[0]?.d ?? null,
    me,
    logins: seen.results.map((r) => [r.email, r.t]),
    rows: rows.results.map((r) => [r.day, r.email, r.type, r.name, r.clicks, n.get(`${r.day} ${r.email} ${r.type}`) || 0, r.t0, r.t1]),
  };
}

async function dayApps(env, day) {
  const r = await env.DB.prepare('SELECT email, type, app, title, n FROM opened WHERE day = ? ORDER BY n DESC, t1 DESC').bind(day).all();
  return { apps: r.results.map((x) => [x.email, x.type, x.app, x.title, x.n]) };
}

// ---- Topic requests. A name as the tracker takes it for a topic (scripts/requests.mjs), and a note in the person's words.
const NAME = /^(?=.*[\p{L}\p{N}])[\p{L}\p{M}\p{N} &'’.+\-/:!?()]{2,40}$/u;
const TOPIC = /^[a-z0-9][a-z0-9-]{0,60}$/;

export async function addAsk(x, env, email, now = Date.now()) {
  const name = text(x?.name, 60).normalize('NFC');
  if (!NAME.test(name)) return answer({ error: 'not a name for a topic', why: 'name' }, 400);
  const { results: had } = await env.DB.prepare('SELECT t, name, st FROM asks WHERE email = ? AND (st = 0 OR t > ?)').bind(email, now - DAY).all();
  const waiting = had.filter((r) => r.st === 0);
  if (waiting.some((r) => r.name.toLowerCase() === name.toLowerCase())) return answer({ error: 'this one is waiting already', why: 'again' }, 409);
  if (waiting.length >= ASK.waiting || had.filter((r) => r.t > now - DAY).length >= ASK.day) return answer({ error: 'too many requests', why: 'many' }, 429);
  const id = crypto.randomUUID();
  await env.DB.batch([env.DB.prepare("INSERT INTO asks (id, t, email, name, note, st, t1, topic) VALUES (?, ?, ?, ?, ?, 0, 0, '')").bind(id, now, email, name, text(x.note, 300))]);
  return answer({ ok: true, id });
}

// For the owner everybody's, for others their own.
async function asks(env, email, owner) {
  const st = owner
    ? env.DB.prepare('SELECT * FROM asks ORDER BY st = 0 DESC, t DESC LIMIT ?').bind(ASK.rows)
    : env.DB.prepare('SELECT * FROM asks WHERE email = ? ORDER BY t DESC LIMIT ?').bind(email, ASK.rows);
  return { rows: (await st.all()).results.map((r) => [r.id, r.t, owner ? r.email : '', r.name, r.note, r.st, r.t1, r.topic]) };
}

const askCount = (env, email, owner) =>
  (owner ? env.DB.prepare('SELECT COUNT(*) AS n FROM asks WHERE st = 0 OR (st = 1 AND t1 > ?)').bind(Date.now() - 30 * DAY) : env.DB.prepare('SELECT COUNT(*) AS n FROM asks WHERE email = ?').bind(email)).first('n');

async function answerAsk(x, env, now = Date.now()) {
  if (typeof x?.id !== 'string' || ![0, 1, 2].includes(x.st)) return answer({ error: 'not readable' }, 400);
  if (!(await env.DB.prepare('SELECT id FROM asks WHERE id = ?').bind(x.id).first('id'))) return answer({ error: 'no such request' }, 404);
  await env.DB.batch([env.DB.prepare('UPDATE asks SET st = ?, t1 = ?, topic = ? WHERE id = ?').bind(x.st, x.st ? now : 0, x.st === 1 && is(TOPIC, x.topic) ? x.topic : '', x.id)]);
  return answer({ ok: true });
}

// ---- Companies. One company can have several accounts on Google Play. The owner keeps which ones in a tool of their own,
// another program of the same Cloudflare account. Of its tables only this is read, and nothing is ever written there: the
// companies' names, the accounts that the owner confirmed, and the apps noted for a company (without those of accounts
// that the owner left out, or did not confirm yet and that only an ad led to: as that tool shows them itself).
// The answer is kept here and made again when it is over an hour old (by the timer, or for the person who asks). When the
// tool does not answer, the last one stays.
const FRESH = 36e5;
// (the names of the entries that read.mjs gives a company there for a short time begin with this: none of the list)
export const TEMP = 'PlayStoreSPY (temporary)';
const COMPANY_SQL = [
  `SELECT id AS c, name AS n FROM companies WHERE name NOT LIKE '${TEMP}%'`,
  'SELECT company_id AS c, name AS k FROM accounts WHERE approved = 1',
  "SELECT p.company_id AS c, p.pkg AS k, p.account_name AS d FROM apps p LEFT JOIN accounts a ON a.company_id = p.company_id AND a.name = p.account_name WHERE a.name IS NULL OR a.approved = 1 OR (a.approved = 0 AND a.found_via <> 'ads')",
];

export function companyList(companies, accounts, apps, now) {
  const name = new Map(companies.map((x) => [x.c, text(x.n, 60)]).filter((x) => x[1]));
  const c = [...new Set(name.values())].sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base', numeric: true }) || (x < y ? -1 : 1));
  const place = new Map(c.map((n, i) => [n, i]));
  const by = (rows) => {
    const m = new Map();
    for (const { c: id, k } of rows) {
      if (typeof k !== 'string' || !k || !name.has(id)) continue;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(place.get(name.get(id)));
    }
    return new Map([...m].map(([k, s]) => [k, s.size > 1 ? [...s].sort((x, y) => x - y) : [...s][0]]));
  };
  const a = by(accounts);
  const dev = new Map(apps.map((x) => [x.k, x.d]));
  const p = [...by(apps)].filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(a.get(dev.get(k))));
  return { at: now, c, a: Object.fromEntries(a), p: Object.fromEntries(p) };
}

async function companies(env, now = Date.now()) {
  if (!env.COMPANIES) return answer({ error: 'no list of companies' }, 404);
  const had = await env.DB.prepare("SELECT t, v FROM kept WHERE k = 'companies'").first();
  let v = had?.v;
  if (!had || now - had.t > FRESH) {
    try {
      const got = await env.COMPANIES.batch(COMPANY_SQL.map((q) => env.COMPANIES.prepare(q)));
      v = JSON.stringify(companyList(...got.map((x) => x.results), now));
      await env.DB.batch([env.DB.prepare("INSERT INTO kept (k, t, v) VALUES ('companies', ?, ?) ON CONFLICT (k) DO UPDATE SET t = excluded.t, v = excluded.v").bind(now, v)]);
    } catch (e) {
      console.error(`logins: companies: ${e.message}`);
      if (!v) return answer({ error: 'the list of companies did not answer' }, 502);
    }
  }
  // (kept in the person's browser too: the names are there at once the next time, and the page asks again for a copy of over an hour ago)
  return new Response(v, { headers: { ...HEAD, 'cache-control': 'private, max-age=86400' } });
}

// ---- The addresses
const GET = ['/logins.json', '/logins/use.json', '/logins/asks.json', '/logins/companies.json'];
const POST = ['/logins/use', '/logins/ask', '/logins/answer'];

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const p = u.pathname;
    const add = POST.includes(p);
    if (!add && !GET.includes(p)) return answer({ error: 'not found' }, 404);
    if (request.method !== (add ? 'POST' : 'GET')) return answer({ error: `${add ? 'POST' : 'GET'} only` }, 405);
    const email = await signedIn(request, env);
    const owner = !!email && email === String(env.OWNER).trim().toLowerCase();
    if (add) {
      if (!email) return answer({ error: 'not signed in' }, 403);
      // only the panel's own page (another site could make a signed-in browser send something here)
      if (request.headers.get('origin') !== `https://${env.HOST}`) return answer({ error: 'not from the panel' }, 403);
      if (p === '/logins/answer' && !owner) return answer({ error: 'only the owner answers' }, 403);
      const x = await sent(request);
      return p === '/logins/use' ? addUse(x, env, email) : p === '/logins/ask' ? addAsk(x, env, email) : answerAsk(x, env);
    }
    if (p === '/logins.json' && u.searchParams.has('me')) {
      // (who the owner is must be answered also when the requests cannot be counted)
      const n = email ? await askCount(env, email, owner).catch((e) => console.error(`logins: topic requests: ${e.message}`)) : null;
      return answer({ owner, ...(Number.isInteger(n) ? { asks: n } : {}) });
    }
    if (p === '/logins/companies.json') return email ? companies(env) : answer({ error: 'not signed in' }, 403);
    if (p === '/logins/asks.json') return email ? answer(await asks(env, email, owner)) : answer({ error: 'not signed in' }, 403);
    if (!owner) return answer({ error: 'only the owner sees this list' }, 403);
    if (p === '/logins.json') return answer(await list(env));
    const day = u.searchParams.get('day');
    if (day == null) return answer(await useList(env, email));
    return /^\d{4}-\d\d-\d\d$/.test(day) ? answer(await dayApps(env, day)) : answer({ error: 'day: 2026-12-31' }, 400);
  },
  async scheduled(event, env, ctx, now = Date.now()) {
    const old = india(now - KEEP * DAY);
    await env.DB.batch([...['used', 'opened'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE day < ?`).bind(old)), env.DB.prepare('DELETE FROM asks WHERE t < ?').bind(now - KEEP * DAY)]);
    console.log(`logins: ${await copyLogins(env)} in Cloudflare's record`);
    // the list of companies too: nobody has to wait for the owner's tool, and a copy is there when it stops answering
    if (env.COMPANIES) console.log(`logins: list of companies ${(await companies(env, now)).status}`);
  },
};
