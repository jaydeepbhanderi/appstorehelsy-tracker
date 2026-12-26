// All Google ads of a company at once: out of the tables of the owner's tool (COMPANIES, see ads.mjs; only read here) into this program's own, for each
// of its apps and for all of them together. For the companies that are read for the owner (read.mjs: save), and for those of the tool's own list that the
// owner opens on the page "Ads" (many.mjs: copy). The tables:
//
//   cos   { id: the company: its first advertiser (AR…), or k<number> when it is one of the tool's list, at: ms when its ads were read, v: JSON: { n:
//         name, c: country, k: its number in the tool's list, adv: [{ id, n, c, k: ads, r: running }], ads, r, apps: how many have ads, f, z: first and
//         last day shown (s), cc: countries known, st: [stills for its card: 'y<YouTube video>' or 'i<picture>'], top: [[app, ads, running], …], names:
//         [all names it is known by], ask: [the apps it was read for], rd: its row in the table reads, sn, su, sp, cut, once: as in g (ads.mjs), all: 1 =
//         one of the tool's list, with every ad it has there (else the timer copies it anew: see renew() in many.mjs; why: what came in between when it did) } }
//   coads { co: the company, app: '' = all of its ads, at, v: JSON: g as in ads.mjs, of its newest ads (MOST). For an app of one of the tool's list only { n:
//         ads, r: running }: its ads are asked for when the owner opens them, see one() in many.mjs }
import { companyAds, googleAds, rowsOf, sameName, text } from './ads.mjs';
import { TEMP } from './logins.mjs';

export const MOST = 3000;
const CARD = 12; // apps on a company's card at most
const sec = (ms) => Math.floor(ms / 1000);
export const advOf = (id, n, c, m) => ({ id, n: text(n, 120), c: /^[A-Z]{2}$/i.test(c || '') ? c.toLowerCase() : '', ...(m > 0 ? { m } : {}) });

// All ads of some advertisers of the tool, the newest ones. who: a statement that gives their ids, args: its values. -> { c: [ads], p: Map app -> [its
// ads], v, a, r: see rowsOf() in ads.mjs, t: ms }
export async function gather(env, who, args, now, max = MOST) {
  const C = `(SELECT cr_id FROM creatives WHERE ar_id IN ${who} ORDER BY last_shown DESC, cr_id LIMIT ${max})`;
  const run = (sql, ...more) => env.COMPANIES.prepare(sql).bind(...args, ...more);
  const [v, c, a, p, r] = (
    await env.COMPANIES.batch([
      run(`SELECT v.ar_id AS id, v.legal_name AS n, v.region AS c, v.company_id AS k, v.approved AS ok, v.last_scan_at AS t, o.name AS co, ifnull(o.name LIKE '${TEMP}%', 0) AS tmp FROM advertisers v LEFT JOIN companies o ON o.id = v.company_id WHERE v.ar_id IN ${who}`),
      // (o: 1 = running, as in ads.mjs)
      run(`SELECT c.cr_id AS cr, c.ar_id AS ar, c.first_shown AS f, c.last_shown AS z, ifnull(c.last_shown >= max(ifnull(v.last_scan_at, 0), ?${args.length + 1} - 864000) - 259200, 0) AS o FROM creatives c LEFT JOIN advertisers v ON v.ar_id = c.ar_id WHERE c.cr_id IN ${C} ORDER BY c.last_shown DESC, c.cr_id`, sec(now)),
      run(`SELECT cr_id AS cr, layout AS l, headline AS h, description AS d, cta AS b, yt_id AS y, image_url AS i FROM creative_assets WHERE cr_id IN ${C}`),
      run(`SELECT cr_id AS cr, pkg AS p FROM creative_packages WHERE cr_id IN ${C}`),
      run(`SELECT cr_id AS cr, group_concat(region) AS c FROM creative_regions WHERE cr_id IN ${C} GROUP BY cr_id`),
    ])
  ).map((x) => x.results);
  const by = new Map(c.map((x) => [x.cr, x]));
  const all = (rows, key, of) => {
    const M = new Map();
    for (const x of rows) (M.get(x[key]) || M.set(x[key], []).get(x[key])).push(of(x));
    return M;
  };
  return {
    t: now,
    c,
    v: new Map(v.map((x) => [x.id, x])),
    a: all(a, 'cr', (x) => x),
    p: all(p, 'p', (x) => by.get(x.cr)),
    r: new Map(r.map((x) => [x.cr, String(x.c).split(',').map(Number)])),
  };
}
// g (ads.mjs) of one of its apps, or of all its ads
export function gOf(W, app) {
  const { ks, part, ...g } = googleAds(rowsOf(W, app ? W.p.get(app) || [] : W.c, sec(W.t)), W.t);
  return g;
}

// Its advertisers with their ads (k) and those that run (r)
export function countOf(W, adv) {
  const M = new Map(adv.map((x) => [x.id, { ...x, k: 0, r: 0 }]));
  for (const m of W.c) {
    const x = M.get(m.ar);
    if (x) [x.k, x.r] = [x.k + 1, x.r + (m.o ? 1 : 0)];
  }
  return [...M.values()];
}
// Its summary for the page's card. apps: [[app, ads, running]], of: Map video -> app
function cardOf(g, apps, of) {
  // (the videos that most ads have, of different apps first)
  const seen = new Set();
  const V = g.v.map((x) => [seen.has(of.get(x.y)) ? 1 : (seen.add(of.get(x.y)), 0), x.y]).sort((x, y) => x[0] - y[0]).map(([, y]) => `y${y}`);
  const I = g.i.map((x) => `i${x.i}`);
  const st = [...V.slice(0, Math.max(3, 4 - I.length)), ...I].slice(0, 4);
  return {
    ads: g.n,
    r: g.r,
    apps: apps.length,
    f: g.f,
    z: g.z,
    cc: g.cc.length,
    st,
    top: apps.slice(0, CARD),
  };
}
// Into the tables cos and coads, instead of what was there of it before. rows: [[app, its v], …], '' first
async function write(env, id, at, v, rows) {
  const put = env.DB.prepare("INSERT INTO coads (co, app, at, v) SELECT ?1, json_extract(value, '$[0]'), ?2, json_extract(value, '$[1]') FROM json_each(?3) WHERE true ON CONFLICT (co, app) DO UPDATE SET at = excluded.at, v = excluded.v");
  const L = [];
  let [part, size] = [[], 0];
  for (const [app, x] of rows) {
    const s = JSON.stringify(x());
    // (a value can have 2 MB)
    if (part.length && size + s.length > 6e5) {
      L.push(put.bind(id, at, JSON.stringify(part)));
      [part, size] = [[], 0];
    }
    part.push([app, s]);
    size += s.length;
  }
  L.push(put.bind(id, at, JSON.stringify(part)));
  await env.DB.batch([
    ...L,
    env.DB.prepare('INSERT INTO cos (id, at, v) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET at = excluded.at, v = excluded.v').bind(id, at, JSON.stringify(v)),
    env.DB.prepare('DELETE FROM coads WHERE co = ?1 AND at < ?2').bind(id, at),
  ]);
}
// The company into the tables cos and coads, instead of what was read of it before. x: what else its v has; more(app) -> what else a g has. -> false = it was
// left as it was (whole: false = not all of its ads were opened: then not in place of more that were opened before)
export async function save(env, id, W, x, more = () => ({}), whole = true) {
  const apps = [...W.p].filter(([, L]) => L.length).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  const g = { ...gOf(W, ''), ...more('') };
  if (!whole) {
    const had = await env.DB.prepare("SELECT json_extract(v, '$.sn') AS n FROM cos WHERE id = ?").bind(id).first('n');
    if (had > x.sn) return false;
  }
  const of = new Map();
  for (const [app, L] of W.p) for (const m of L) for (const a of W.a.get(m.cr) || []) if (a.y && !of.has(a.y)) of.set(a.y, app);
  const v = { ...cardOf(g, apps.map(([app, L]) => [app, L.length, L.filter((m) => m.o).length]), of), ...x };
  await write(env, id, W.t, v, [['', () => g], ...apps.map(([app]) => [app, () => ({ ...gOf(W, app), ...more(app) })])]);
  return true;
}
// The company of these advertisers in the table cos (one of them is enough), else the id for a new one
export async function idOf(env, adv) {
  const had = await env.DB.prepare("SELECT id FROM cos WHERE id LIKE 'AR%' AND EXISTS (SELECT 1 FROM json_each(cos.v, '$.adv') AS a WHERE json_extract(a.value, '$.id') IN (SELECT value FROM json_each(?))) ORDER BY at DESC LIMIT 1").bind(JSON.stringify(adv.map((x) => x.id))).first('id');
  return had || adv[0].id;
}
// A company of the tool's list: all ads of the advertisers that the owner confirmed for it. -> how many, null = there is no such company, -1 = it has more
// than most: left as it is
export async function copy(env, k, now, x = {}, most = Infinity) {
  const co = await env.COMPANIES.prepare(`SELECT name FROM companies WHERE id = ?1 AND name NOT LIKE '${TEMP}%'`).bind(k).first('name');
  if (!co) return null;
  const n = text(co, 60);
  const got = await companyAds(env, k, n, now, most);
  if (!got) return -1;
  const { g, apps, of } = got;
  if (!g.n) return 0;
  const adv = g.adv.map((y) => ({ ...advOf(y.id, y.n, y.c), k: y.k, r: y.r }));
  const names = [n, ...adv.map((y) => y.n)].filter((a, i, l) => l.findIndex((b) => sameName(a, b)) === i).slice(0, 12);
  const v = { ...cardOf(g, apps.map((y) => [y.p, y.n, y.r]), of), ...x, n, c: adv.find((y) => y.c)?.c || '', k, adv, names, all: 1 };
  await write(env, `k${k}`, now, v, [['', () => g], ...apps.map((y) => [y.p, () => ({ n: y.n, r: y.r })])]);
  return g.n;
}
