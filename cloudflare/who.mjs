// Which company can stand behind an app's ads when nobody at Google has its developer's names (read.mjs, state try). What the app shows to everybody names
// more companies. These are names to try, nothing more: only an advertiser whose ads lead to the app is its company.
//
//   leadsOf(env, v, names) -> [{ n: a name, by: where it stands (below), at: [ad networks] }], the surest first, MOST at most:
//     seen   its ads lead to the app: that showed while it was looked into for another one (read.mjs, table tried)
//     snap   it pays for this app's ads in Snapchat's open library
//     kin    its ads lead to another app of the same developer account (the companies that were read already, company.mjs)
//     web    its ads lead to an app of a twin, see below (these companies too)
//     own    the developer's name without what companies have in common, "Example" of "Example Games LLC": its sister companies have it too
//     page   the app's privacy page or website names it
//     site   it has the same website, in an ad network's public list of its sellers
//     file   it holds an account that the app-ads.txt of the app's website, privacy page or e-mail address names as the developer's own, or has the same
//            website as the holder of such a one. Developers put accounts of ad partners there too: first come those that several networks have
//     word   only a word: the app's own name, a word of its package name or of its website's address
//     twin   it has another developer account on Google Play, whose apps have the same website, privacy page or e-mail address as this one's: many companies
//            have several accounts. Looked for among the apps that the panel follows
//
// The lists of sellers (sellers.json) and app-ads.txt are files made for machines (IAB Tech Lab). Nothing here needs a key.
import { APP, MAKER, accountCall, detailsCall, listOf, makerOf } from '../scripts/play.mjs';
import { bare, core, nameKey, onOwn, playOf, sameName, sellerOf, siteOf, snapBy, text, textOf } from './ads.mjs';

export const MOST = 10;
// f of each, a few at a time: Cloudflare opens 6 connections at once, and the time of one that waits runs too
async function few(L, f, n = 5) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, L.length) }, async () => {
    for (let k; (k = i++) < L.length; ) out[k] = await f(L[k]);
  }));
  return out;
}

// ---- Names

// Words that companies have in common, and words for what apps are, which do not tell who made them
const COMMON = new Set('app apps game games gaming studio studios lab labs mobile digital software soft tech technology technologies media entertainment interactive publishing publisher publishers group global international holding holdings solution solutions service services network networks online team the and investment trading development developer developers dev consulting infotech systems ventures enterprise enterprises'.split(' '));
const WHAT = new Set('android google free super smart simple easy fast quick daily best pro plus max mini all one new hd ai chat bot art tap 3d gallery album albums folder file files document documents pdf widget widgets theme themes emoji sticker stickers font fonts notes note reminder tracker diary timer flashlight compass vpn photo photos picture image video videos player music audio editor camera calendar alarm clock weather browser launcher keyboard wallpaper wallpapers scanner reader translate translator drama short shorts reels story stories movie block blocks color colour coloring sort merge arrow arrows puzzle puzzles tools utility health fitness learn learning social message messages messenger phone contacts dialer caller manager cleaner battery security vault locker status saver downloader recorder voice radio books quiz trivia words cards solitaire chess racing simulator shooter craft farm play match bubble jewel candy tiles jigsaw paint drawing sand water home life love live magic master world'.split(' '));
const wordsOf = (s) => core(s).split(' ').filter((w) => w && !COMMON.has(w));
// A name's own words (one that has none stays as it is)
export const stem = (s) => wordsOf(s).join(' ') || core(s);
// (with a legal form, or a word that only companies have)
const isFirm = (s) => core(s) !== bare(s) || bare(s).split(' ').some((w) => COMMON.has(w));
// The same company, or one that can be its sister: "Example Games Limited", "Example Technology Inc." and "CONG TY CO PHAN EXAMPLE". A person's name has no sisters
export function near(a, b) {
  if (sameName(a, b)) return true;
  const [x, y] = [wordsOf(a), wordsOf(b)].sort((p, q) => p.length - q.length);
  return x.join('').length >= 5 && x.some((w) => !WHAT.has(w)) && (x.every((w) => y.includes(w)) || x.join('') === y.join('')) && (isFirm(a) || isFirm(b));
}
// Ad partners and what apps are made with: such files and pages name them, and none of them is the company behind an app
const OTHERS = /^(appvestor|acevector|snapdeal|app ?broda|monetize ?more|clever ?ads|clickio|ezoic|publift|snigel|venatus|playwire|adapex|ad ?pushup|any ?mind|geniee|greedy ?game|optad360|setupad|kueez|azerion|ogury|pub ?galaxy|teads|truvid|yieldmo|yeahmobi|xapads|adsparc|a4g|ads for games|ad ?pumb|premium ?ads|bidmatic|mobupps|vidverto|themediagrid|ad ?in ?mo|pubnative|google|firebase|admob|meta platforms|facebook|instagram|whatsapp|applovin|unity technologies|unity software|iron ?source|vungle|liftoff|mintegral|mobvista|in ?mobi|pangle|bytedance|tik ?tok|chart ?boost|tapjoy|digital turbine|fyber|moloco|bigo ads|smaato|pubmatic|criteo|taboola|outbrain|start ?app|mopub|apps ?flyer|kochava|branch metrics|amplitude|mixpanel|flurry|yahoo|verizon|twitter|x corp|pinterest|linkedin|one ?signal|functional software|revenue ?cat|stripe|paypal|amazon|microsoft|huawei|xiaomi|samsung|tencent|alibaba|aliyun|umeng|baidu|yandex|cloudflare|automattic|termly|terms ?feed|iubenda|open ?ai|anthropic|hub ?spot|zendesk|intercom|cookiebot|one ?trust|godaddy|hostinger|vercel|squarespace|github)\b|^(adjust|alphabet|apple|snap|singular|segment|sentry|oppo|vivo|wix|verve|bigo)$/;
// (not a legal form alone, a number or an address)
const usable = (n) => (bare(n).match(/\p{L}/gu) || []).length >= 4 && core(`x ${n}`) !== 'x' && !/\d{4}|[@{}<>]|https?:/.test(n) && !OTHERS.test(core(n));
const once = (L) => L.filter((n, i) => L.findIndex((m) => sameName(m, n)) === i);
const isForm = (x) => core(x.n) !== bare(x.n);

// The companies that a page names: with their legal form, or as the one who made the app or has the copyright. -> [names], the one that it names most first
const UP = "[\\p{Lu}\\p{N}][\\p{L}\\p{M}\\p{N}&'’.-]*"; // (a word with a capital letter)
const LEGAL = "(?:Private Limited|PRIVATE LIMITED|Pvt\\.? ?Ltd|Pte\\.? ?Ltd|PTE\\.? ?LTD|Pty\\.? ?Ltd|Company Limited|COMPANY LIMITED|C[oO]\\.?,? ?L(?:td|TD)|Limited|LIMITED|Ltd|LTD|L\\.L\\.C|LLC|LLP|Inc|INC|Incorporated|Corp|CORP|Corporation|GmbH|S\\.A\\.S|SAS|S\\.A|S\\.L|S\\.R\\.L|SRL|B\\.V|BV|Oy|ApS|PLC|FZCO|FZE|FZ-?LLC|DMCC|JSC|Joint Stock Company|JOINT STOCK COMPANY|Sdn\\.? Bhd|SDN\\.? BHD|s\\.r\\.o|d\\.o\\.o|A\\.Ş|Anonim Şirketi|Limited Şirketi|[Ss]p\\. z o\\.o)";
const SAYS = [
  new RegExp(`((?:${UP},? (?:& )?){1,6}?${LEGAL})(?![\\p{L}\\p{N}])`, 'gu'),
  new RegExp(`(?:(?:[Cc]reated|[Dd]eveloped|[Oo]perated|[Oo]wned|[Pp]ublished|[Pp]rovided|[Bb]uilt|[Rr]un|[Mm]ade) by|©|\\([cC]\\)|[Cc]opyright|Company[^.]{0,120}? refers to)(?: ?\\d{4}(?: ?[-–] ?\\d{4})?)?,? (${UP}(?: ${UP}){0,4})`, 'gu'),
];
// (what stands before a name in a sentence, and sentences in capital letters)
const FIRST = /^(?:the|this|our|by|at|of|and|or|we|us|you|copyright|company|developer|publisher|owner|contact|from|to|in|with|for|about|e-?mail|address|name|data|controller|legal|entity|operator|provider|all|rights|reserved|privacy|policy|terms|app|application|welcome|if|when|as|is|\d{4})(?:[\s,:.]+|$)/i;
// (and what follows one: "© Example Studio Back to top")
const LAST = /\s+(?:back|home|all|privacy|terms|contact|about|menu|top|policy|policies|cookies?|rights|reserved|designed|powered|follow|download|learn|read|last|effective|updated|version|support|faqs?|blog|login|sign|skip|get|made|the|this|and|or|by|in|is|with|for|to|of|on|at|from|we|our|you|your|it|its|e-?mail|copyright|welcome)$/i;
const PROSE = /\b(shall|be|is|are|was|were|will|not|no|may|any|such|liabilit\w*|warrant\w*|includ\w*|extent|applicable|damages|purposes?|without|under|unless|your|their|its|that|which)\b/;
const SIGN = { amp: '&', quot: '"', apos: "'", nbsp: ' ', copy: '©', ndash: '-', mdash: '-', rsquo: "'" };
export function companiesIn(page, title = '') {
  const s = String(page ?? '')
    .slice(0, 4e5)
    .replace(/<(script|style|noscript)\b[^]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d{1,6})|([a-z]+));/gi, (_, n, w) => (n ? String.fromCodePoint(Math.min(+n, 0x10ffff)) : SIGN[w.toLowerCase()] || ' '))
    .replace(/\s+/g, ' ');
  const its = bare(title);
  const L = [];
  for (const [i, re] of SAYS.entries()) {
    for (const m of s.matchAll(re)) {
      // (a sentence that ends before its name, or after it)
      let n = text(m[1], 100).split(/(?<=[\p{Ll}\p{Lu}]{4})\.\s/u).at(i ? 0 : -1).replace(/[\s,.;:-]+$/, '');
      for (let was = ''; was !== n; ) {
        was = n;
        n = n.replace(FIRST, '');
        if (i) n = n.replace(LAST, '');
        if (its && bare(n).startsWith(`${its} `)) n = n.slice(title.length).trim();
      }
      // (only a legal form is left, or a word that begins a sentence; the app itself is no company)
      if (wordsOf(n).join('').length < (i ? 4 : 2) || !usable(n) || PROSE.test(bare(n)) || (i && (LAST.test(` ${n}`) || bare(n) === its || wordsOf(n).every((w) => WHAT.has(w))))) continue;
      const x = L.find((y) => sameName(y.n, n));
      if (x) x.k++;
      else L.push({ n, k: 1, i });
    }
  }
  return L.sort((a, b) => a.i - b.i || b.k - a.k).map((x) => x.n);
}

// ---- Websites

// Where everybody can have a website under the same last part (x.vercel.app); x.co.uk and x.com.vn: see rootOf()
const HOSTS = new Set('vercel.app netlify.app github.io gitlab.io web.app firebaseapp.com pages.dev workers.dev blogspot.com wordpress.com wixsite.com weebly.com notion.site carrd.co webflow.io framer.website framer.app framer.ai godaddysites.com myshopify.com chatgpt.site lovable.app replit.app herokuapp.com onrender.com azurewebsites.net amazonaws.com cloudfront.net strikingly.com square.site altervista.org 000webhostapp.com infinityfreeapp.com glitch.me surge.sh hatenablog.com tistory.com jimdosite.com yolasite.com site123.me tilda.ws tiiny.site base44.app gamma.site bubbleapps.io my.id web.id biz.id eu.org io.vn id.vn pro.vn biz.vn info.vn name.vn ai.vn zzz.com.ua dothome.co.kr jimdofree.com deed.page super.site bitbucket.io appspot.com b-cdn.net r2.dev duckdns.org dyndns.org free.nf ct.ws zendesk.com'.split(' '));
// (all of the address tells whose it is: name.s3.region.amazonaws.com)
const WHOLE = /\.(amazonaws\.com|run\.app|myqcloud\.com|aliyuncs\.com|digitaloceanspaces\.com|core\.windows\.net)$/;
export function rootOf(host) {
  const p = String(host ?? '').toLowerCase().split('.').filter(Boolean);
  const end = (n) => p.slice(-n).join('.');
  if (WHOLE.test(p.join('.'))) return p.join('.');
  return end(HOSTS.has(end(3)) ? 4 : HOSTS.has(end(2)) || /^(co|com|net|org|ac|or|ne|go)\.[a-z]{2}$/.test(end(2)) ? 3 : 2);
}
const SAME = 8; // (so many can have the same website and still be one company)
// Services that have the pages or files of many: their address tells nothing about whose these are
const SERVICE = /^s3[.-][a-z0-9.-]*amazonaws\.com$|(^|\.)((app-?)?ads-?txt\.[a-z]+|jk-txt\.com|cas-apps\.com|privacypolicycenter\.com|privacyforapps\.in|flycricket\.io|backblazeb2\.com|githubusercontent\.com|githack\.com|jsdelivr\.net|googleapis\.com|telegra\.ph|goo\.gl|bit\.ly)$/;
const MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|yandex|ya|qq|foxmail|163|126|sina|rediffmail|zoho|zohomail|naver|hanmail|daum|tutanota|duck|hey|fastmail)\.[a-z]{2,4}(\.[a-z]{2})?$/;
// The app's own ones: of its website, its privacy page and its e-mail addresses
export const hostsOf = (p) => [...new Set([siteOf(p?.web), siteOf(p?.pp), ...(p?.mh || []).filter((h) => !MAIL.test(h))].map((h) => h.replace(/^(www|m)\./, '')))].filter((h) => h.includes('.') && onOwn(h));
// (that tell who it is)
export const sitesOf = (p) => [...new Set(hostsOf(p).filter((h) => !SERVICE.test(h)).map(rootOf))];

// ---- Other developer accounts on Google Play

// Who makes the apps that the panel follows (its own public list, scripts/country.mjs), and the other apps of the accounts accs: [{ id, acc, n: the legal name, w: [its
// websites] }]. Asked for when it is needed, 100 apps in a request, and nothing of it is kept
const FOLLOWED = 'https://raw.githubusercontent.com/jaydeepbhanderi/appstorehelsy-tracker/main/data/dev-country.json';
export async function makersOf(ask, accs) {
  const ids = new Set();
  // (what does not come is left out; after that nothing more is asked for)
  let off = false;
  const or = async (what, f) => {
    try {
      return off ? [] : await f();
    } catch (e) {
      // (Google Play asks for a rest: all of it later)
      if (e.code === 'busy') throw e;
      off = what !== 'list';
      console.error(`who: ${what}: ${e.message}`);
      return [];
    }
  };
  const put = (L) => L.forEach((id) => APP.test(id) && ids.add(id));
  put(await or('list', async () => {
    const r = await fetch(FOLLOWED, { signal: AbortSignal.timeout(12e3) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Object.keys((await r.json()).a);
  }));
  for (const a of accs) put(await or('account', () => listOf(ask, accountCall(a), 'us', 60)));
  const L = [...ids];
  const parts = Array.from({ length: Math.ceil(L.length / 100) }, (_, i) => L.slice(i * 100, i * 100 + 100));
  const one = async (part) => {
    const got = await ask('Ws7gDc', '/store/apps/details', 'us', part.map((id) => detailsCall(id, MAKER)));
    return part.map((id, i) => ({ id, ...makerOf(got.get(i + 1)) })).filter((x) => x.acc);
  };
  return (await few(parts, (part) => or('apps', () => one(part)))).flat().map((x) => ({ id: x.id, acc: x.acc, n: x.legal || x.dev, w: sitesOf(x) }));
}
// The accounts that have a website of this app, or of another app of its account: { L: [their names, companies first], ids: [their apps], its: [the apps of its own account] }
export function twinsOf(p, R) {
  const its = R.filter((x) => x.acc === p.acc);
  const on = new Map([...sitesOf(p), ...its.flatMap((x) => x.w)].map((d) => [d, new Set()]));
  const others = R.filter((x) => x.acc !== p.acc && x.w.some((d) => on.has(d)));
  for (const x of others) for (const d of x.w) on.get(d)?.add(x.acc);
  // (one that many have is the website of a service)
  const T = others.filter((x) => x.w.some((d) => on.get(d)?.size <= SAME));
  return { L: once(T.map((x) => x.n)).sort((a, b) => isFirm(b) - isFirm(a)), ids: T.map((x) => x.id), its: its.map((x) => x.id) };
}

// ---- Accounts at ad networks

// The accounts that an app-ads.txt names as the developer's own, at the networks where developers have one themselves: [[network, id], …]
const NET = { 'google.com': 'google', 'unity.com': 'unity', 'unity3d.com': 'unity', 'pangleglobal.com': 'pangle', 'mintegral.com': 'mintegral', 'vungle.com': 'vungle', 'inmobi.com': 'inmobi', 'applovin.com': 'applovin', 'ironsrc.com': 'ironsource' };
export function directOf(s) {
  const out = new Map();
  for (const l of String(s ?? '').split(/[\r\n]+/)) {
    const [, d, id] = /^\s*([a-z0-9.-]+)\s*,\s*([\w-]{1,64})\s*,\s*direct\b/i.exec(l) || [];
    const at = d && Object.hasOwn(NET, d.toLowerCase()) ? NET[d.toLowerCase()] : '';
    const key = at === 'google' ? /^(?:ca-app-)?pub-(\d{16})$/i.exec(id)?.[1] : id?.toLowerCase();
    if (at && key) out.set(`${at} ${key}`, [at, key]);
  }
  return [...out.values()];
}
// The public lists of these networks' sellers (Google's is too long for that: sellerOf() in ads.mjs looks into it for one account)
const LISTS = {
  unity: 'https://unity.com/sellers.json',
  pangle: 'https://www.pangleglobal.com/sellers.json',
  mintegral: 'https://www.mintegral.com/sellers.json',
  vungle: 'https://vungle.com/sellers.json',
  inmobi: 'https://www.inmobi.com/sellers.json',
  applovin: 'https://applovin.com/sellers.json',
  ironsource: 'https://www.ironsrc.com/sellers.json',
};
const LONG = 24e6;
// -> [[id, name, website], …] of one of them; [] = it does not answer. Read piece by piece, so that only this stays in memory. Cloudflare keeps the file for a day
async function sellersOf(url) {
  const L = [];
  const put = (o) => {
    try {
      const x = JSON.parse(o);
      if (typeof x.name === 'string' && x.seller_id != null) L.push([String(x.seller_id).toLowerCase(), text(x.name, 100), (typeof x.domain === 'string' ? x.domain : '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].slice(0, 100)]);
    } catch {}
  };
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; app-ads.txt reader)', accept: 'application/json' }, signal: AbortSignal.timeout(12e3), cf: { cacheTtl: 86400, cacheEverything: true } });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const from = r.body.getReader();
    const d = new TextDecoder();
    let [s, n] = ['', 0];
    for (let x; n < LONG && !(x = await from.read()).done; n += x.value.length) {
      s += d.decode(x.value, { stream: true });
      const end = s.lastIndexOf('}') + 1;
      for (const [o] of s.slice(0, end).matchAll(/\{[^{}]*\}/g)) put(o);
      s = s.slice(end);
    }
    from.cancel().catch(() => {});
  } catch (e) {
    console.error(`who: ${url}: ${e.message}`);
  }
  return L;
}

// Accounts put together to the companies behind them, by name and website. acc: [{ at: network, n: name, d: website, k: 1 = an account that the files name, 0 = only
// the same website }] -> [{ L: [names, the surest first], at: [networks where the files name it] }], the surest first
export function groupsOf(acc) {
  let G = [];
  acc.forEach((x, i) => {
    const keys = [`n ${nameKey(x.n) || bare(x.n)}`, ...(x.d ? [`d ${x.d}`, `n ${x.d.split('.')[0].replace(/-/g, '')}`] : [])];
    const is = G.filter((g) => keys.some((k) => g.keys.has(k)));
    G = G.filter((g) => !is.includes(g));
    G.push({ keys: new Set([...keys, ...is.flatMap((g) => [...g.keys])]), L: [...is.flatMap((g) => g.L), x], i: Math.min(i, ...is.map((g) => g.i)) });
  });
  const good = (x) => 4 * x.k + 2 * (x.k && x.at === 'google') + isForm(x);
  return G.map((g) => ({ i: g.i, at: [...new Set(g.L.filter((x) => x.k).map((x) => x.at))], L: once(g.L.sort((x, y) => good(y) - good(x)).map((x) => x.n)) }))
    .sort((x, y) => y.at.length - x.at.length || y.at.includes('google') - x.at.includes('google') || x.i - y.i)
    .map(({ at, L }) => ({ at, L }));
}

// ---- Words

// (its title without what follows it)
const partsOf = (p) => text(p?.t, 100).split(/\s[-–—|:]\s|[:|™®]/).map((x) => x.trim()).filter(Boolean);
const titleOf = (p) => partsOf(p)[0] || '';
function wordsIn(id, p, names) {
  const flat = (s) => bare(s).replace(/ /g, '');
  const dev = names.map(flat).filter((x) => x.length >= 5);
  const has = [...dev, flat(p.t)].filter((x) => x.length >= 5);
  const tells = (w) => flat(w).length >= 5 && !COMMON.has(flat(w)) && !WHAT.has(flat(w)) && !has.some((h) => h.includes(flat(w)) || flat(w).includes(h));
  // ("com.example.photos": the second one, mostly)
  const pkg = id.split('.').slice(0, -1).find((w, i) => (i || w.length > 4) && !['apps', 'games', 'mobile', 'studio'].includes(w));
  const title = titleOf(p);
  const own = bare(title).split(' ').filter((w) => !COMMON.has(w) && !WHAT.has(w)).join('').length >= 5;
  // (the part of the title that is one word of the package name: "Example Reels" of "Short Drama: Example Reels", com.short.drama.examplereels)
  const its = partsOf(p).filter((x) => (x.includes(' ') || !(COMMON.has(flat(x)) || WHAT.has(flat(x)))) && flat(x).length >= 6 && id.toLowerCase().split(/[._]/).some((w) => w.includes(flat(x))) && !dev.some((h) => h.includes(flat(x)))).slice(0, 1);
  return [...its, ...[pkg, ...sitesOf(p).map((d) => d.split('.')[0].replace(/-/g, ' '))].filter((w) => w && tells(w)), ...(own ? [title] : [])];
}

// ---- All of it. v: { id, p, w, s } as ads.mjs keeps it, names: those that were searched for already; seen(ads): the ads that Snapchat has of it, when it had
// none under the developer's own names; R: see makersOf()
export async function leadsOf(env, { id, p, w, s }, names, seen = () => {}, R = []) {
  if (!p) return [];
  const hosts = hostsOf(p);
  const mine = new Set(sitesOf(p));
  const get = (url) => textOf(url).catch(() => '');
  // Whose ads, as far as they were read, lead to one of these apps, or to one of this account
  const whose = async (ids, acc = '') =>
    (await env.DB.prepare("SELECT DISTINCT json_extract(o.v, '$.n') AS n FROM coads c JOIN cos o ON o.id = c.co WHERE c.co LIKE 'AR%' AND (c.app IN (SELECT value FROM json_each(?1)) OR c.app IN (SELECT id FROM apps WHERE json_extract(v, '$.acc') = nullif(?2, ''))) LIMIT 3").bind(JSON.stringify(ids), acc).all()).results.map((x) => x.n);
  const twin = twinsOf(p, R);
  const [kin, by] = [await whose(twin.its, p.acc), twin.ids.length ? await whose(twin.ids) : []];
  const its = (await env.DB.prepare("SELECT json_extract(t.v, '$.n') AS n FROM tried t WHERE EXISTS (SELECT 1 FROM json_each(t.v, '$.apps') WHERE value = ?) ORDER BY t.at DESC LIMIT 3").bind(id).all()).results.map((x) => x.n);
  const at = [...new Set(hosts.flatMap((h) => (SERVICE.test(h) ? [h] : [h, rootOf(h)])))].slice(0, 6);
  const web = [...new Set([p.pp, p.web])].filter(Boolean);
  const got = await few([...at.map((h) => async () => (await get(`https://${h}/app-ads.txt`)) || get(`https://www.${h}/app-ads.txt`)), ...web.map((u) => () => get(u))], (f) => f());
  const [files, pages] = [got.slice(0, at.length), got.slice(at.length)];
  const S = Object.fromEntries((await few(Object.entries(LISTS), async ([k, url]) => [k, await sellersOf(url)])));
  // The accounts that its files name, with their holders. (Google's: 100 were looked up with the website's file, see accountsOf() in ads.mjs)
  const known = new Map((w?.L || []).map((x) => [x.pub, x]));
  let more = 40;
  const D = [...new Map(files.flatMap(directOf).map((x) => [x.join(' '), x])).values()].slice(0, 400);
  const acc = (
    await few(D, async ([net, k]) => {
      if (net === 'google') {
        const x = known.get(k) || (more-- > 0 ? await sellerOf(k).catch(() => null) : null);
        return x?.name && { at: net, n: x.name, d: x.dom || '', k: 1 };
      }
      const x = S[net].find(([y]) => y === k);
      return x && { at: net, n: x[1], d: x[2], k: 1 };
    })
  )
    .filter((x) => x && usable(x.n))
    .map((x) => ({ ...x, d: x.d && onOwn(x.d) ? rootOf(x.d) : '' }));
  // Who else has the same website as the app, or as the holder of such an account. (One that many have tells nothing)
  const same = new Map([...mine, ...acc.map((x) => x.d)].filter(Boolean).map((d) => [d, []]));
  for (const [net, L] of Object.entries(S)) for (const [, n, host] of L) if (host) same.get(rootOf(host))?.push({ at: net, n, d: rootOf(host), k: 0 });
  const others = (d) => (new Set(same.get(d).map((x) => nameKey(x.n) || bare(x.n))).size > SAME ? [] : same.get(d).filter((x) => usable(x.n)));
  const site = [...acc.filter((x) => mine.has(x.d)), ...[...mine].flatMap(others)].sort((x, y) => isForm(y) - isForm(x));
  const G = groupsOf([...acc.filter((x) => !mine.has(x.d)), ...[...same.keys()].filter((d) => !mine.has(d)).flatMap(others)]).filter((g) => g.at.length);

  const out = [];
  const add = (by, L, nets = [], max = 3) => {
    for (const n of once(L.map((x) => text(x, 100)))) {
      // (searched for already; the developer's name without its other words is a new question)
      const x = out.find((y) => sameName(y.n, n));
      const had = [...names, ...out.filter((y) => y !== x).map((y) => y.n)].some((y) => bare(y) === stem(n)) || (by !== 'own' && names.some((y) => sameName(y, n)));
      if (max < 1 || had || !usable(n)) continue;
      max--;
      if (!x) out.push({ n, by, at: nets });
      // (a list writes it as the company does: "Example Fun" of examplefun.com)
      else if (x.by === 'word' && by === 'file') Object.assign(x, { n, by, at: nets });
      else if (!x.at.length) x.at = nets;
    }
  };
  add('seen', its);
  add('snap', (s?.ads || []).map((x) => x.by));
  add('kin', kin);
  add('web', by);
  add('own', [p.legal, p.dev].filter((n) => n && isFirm(n)).map(stem));
  add('page', pages.flatMap((x) => companiesIn(x, titleOf(p))));
  add('site', site.map((x) => x.n), [...new Set(site.map((x) => x.at))]);
  const [many, one] = [G.filter((g) => g.at.length > 1), G.filter((g) => g.at.length === 1)];
  for (const g of many) add('file', g.L, g.at, 3);
  add('word', wordsIn(id, p, names), [], 2);
  add('twin', twin.L, [], 4);
  for (const g of one) add('file', g.L, g.at, 1);
  for (const g of G) add('file', g.L.slice(1), g.at, 2);
  const L = out.slice(0, MOST);
  // Snapchat's library tells for which apps somebody paid: who paid for this one there comes first
  const paid = await snapBy(id, L.filter((x) => x.by !== 'snap').map((x) => x.n));
  if (paid.length) await seen(paid);
  for (const x of L) if (x.by !== 'seen' && paid.some((y) => sameName(y.by, x.n))) x.by = 'snap';
  const sure = (x) => ['snap', 'seen'].indexOf(x.by);
  return L.sort((x, y) => sure(y) - sure(x));
}

// For the line (read.mjs): of the first apps of one developer. play() -> Google Play's ask, see ads() in ads.mjs; null = without Google Play, which does not answer
export async function leads(env, ids, names, now, play) {
  const ask = play && (await play());
  const V = [];
  for (const id of ids.slice(0, 2)) {
    const v = JSON.parse((await env.DB.prepare('SELECT v FROM ads WHERE id = ?').bind(id).first('v')) || '{}');
    // (kept from before this program asked for them)
    if (!v.p?.mh && ask) v.p = (await playOf(ask, id, now)) || v.p;
    if (v.p) V.push({ ...v, id });
  }
  const R = ask && V.length ? await makersOf(ask, [...new Set(V.map((v) => v.p.acc).filter(Boolean))]) : [];
  const out = [];
  for (const v of V) {
    const seen = (ads) => env.DB.prepare("UPDATE ads SET v = json_set(v, '$.s', json(?1)) WHERE id = ?2").bind(JSON.stringify({ at: now, ads: ads.slice(0, 100) }), v.id).run();
    for (const x of await leadsOf(env, v, [...names, ...out.map((y) => y.n)], seen, R)) out.push(x);
  }
  return out.slice(0, MOST + 4);
}
