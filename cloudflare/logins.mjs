// The panel's "Logins" list: a Cloudflare Worker on the panel's own address (/logins*), behind the panel's login
// (Cloudflare Access). Cloudflare keeps its login record for 24 hours only (Free plan): this program copies the panel's
// logins into a table of its own (D1) twice an hour, and shows them to the owner, nobody else.
//
//   GET /logins.json?me   { owner: true | false }: does the signed-in person see the list (the page's "Logins" button)?
//   GET /logins.json      the owner: { at: ms of the last copy, old: 1 when copying did not work just now, since: ms of
//                         the first login kept, n: logins kept, rows: [[ms, email, kind, country], ...] newest first
//                         (at most ROWS), by: [[email, ms of the last login, logins], ...] }; others: 403.
//                         kind: 1 = login, 0 = refused, 2 = logged out.
//
// Set when it is deployed (deploy.py), never written in this public repository: TEAM (the login's address), AUD (the
// Access application), OWNER (email), ACCOUNT and HOST; TOKEN, a secret that can read the login record and nothing else;
// DB, the table.
const ROWS = 1000;
const API = 'https://api.cloudflare.com/client/v4';

const answer = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' },
  });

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

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname !== '/logins.json') return answer({ error: 'not found' }, 404);
    if (request.method !== 'GET') return answer({ error: 'GET only' }, 405);
    const email = await signedIn(request, env);
    const owner = !!email && email === String(env.OWNER).trim().toLowerCase();
    if (u.searchParams.has('me')) return answer({ owner });
    if (!owner) return answer({ error: 'only the owner sees this list' }, 403);
    return answer(await list(env));
  },
  async scheduled(event, env) {
    console.log(`logins: ${await copyLogins(env)} in Cloudflare's record`);
  },
};
