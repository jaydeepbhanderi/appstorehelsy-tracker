// Marketing sources of one app: what the button of that name on an app's page opens (search.mjs answers it as GET
// /search/ads.json?id=<app id>). Read when somebody opens it, for that app alone, then kept in the table ads and read again
// once a day by the timer, for KEEP days after somebody last opened it. Only what the ad companies and Google Play show to
// everybody: no paid service, no key. The parts of an answer, each { at: ms when it was read, … }:
//
//   g  its Google ads, from the tables of the owner's own tool (COMPANIES, see logins.mjs; only read), which keeps what Google's
//      ad library shows of the advertisers of the companies in its list: { co: [companies], in: 1 = the app is in the list, by:
//      how the company was found when it is not (see byName), n: ads, r: running, m: new in 30 days, f, z: first and last day
//      shown (s), k: { v, i, t }: how many videos, pictures, texts, adv: [advertiser accounts], mo: [[month, new ads]], v:
//      [videos], i: [pictures], t: [texts], pl: [[place, ads]], lg: [[language, ads]], ms: [[line, ads]], cc: [[country, ads]],
//      ccn: ads whose countries are known }. null = there is no such tool. Of a company that is not in the list: read once for the
//      owner (read.mjs; an app that nobody asked for then takes it from the table coads, company.mjs), with once: ms when, part: 1 = it is still being read, and sn, su, sp, cut, up, cw, iw: see keep() there (missing when it was
//      another app of this company that the owner asked for)
//   p  the app as Google Play shows it: { t, dev, ic, acc, dc: country of the account, legal: legal name behind it, web: website, pp: its privacy page, mh:
//      [what stands behind the @ of the developer's e-mail addresses] }
//   w  who earns with its ads, from app-ads.txt on the developer's website (a file made for machines: IAB Tech Lab): { L: the AdMob
//      accounts that it names as the developer's own, each { pub: number, name, dom: its holder and website in Google's public list
//      of sellers, conf: 1 = the holder keeps the name private }, n: how many the file names, when that is more than were looked up,
//      own: the owner's website as the file names it }; ad partners stand in L too. The one that is the developer's, when it can be
//      told: pub, name, dom, conf, and k: how (see ownOf)
//   s  its Snapchat ads: { ads }, from Snapchat's open library (ads shown in the EU in the last 12 months), by the company's name;
//      only ads of exactly this app
//   e  { l: its "Events & offers" on Google Play now }
//   no: [parts that did not answer this time: an older one stands in for them, or null]
import { TEMP } from './logins.mjs';
import { ADDRESS, DAY, FIELDS, PRIVACY, accountOf, behindOf, detailsCall, detailsOf, devCountryOf, eventsCall, eventsOf, pagesOf } from '../scripts/play.mjs';

const HOUR = 36e5;
const KEEP = 60 * DAY;
const AGAIN = 10 * 60e3; // "Refresh now": at most every 10 minutes
const WEEK = 7 * DAY; // an app without ads in Snapchat's library, and a website that had no app-ads.txt
const MONTH = 30 * DAY; // app-ads.txt and the names of the AdMob accounts
const ACCOUNTS = 100; // of one app-ads.txt that are looked up (2 or 3 pieces of the list each: about 4 seconds, once a month)
const EACH = 4; // apps a run of the timer reads again
const PER_HOUR = 150; // readings an hour at most, all people together
const NEVER = 9e15;

export const text = (s, max) => String(typeof s === 'string' ? s : '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, max);
export const fail = (code, why) => Object.assign(new Error(why || code), { code });

// ---- Names of companies

// A company's name without its legal form, in small letters and digits only: "Example Infotech Pvt. Ltd." and "EXAMPLE INFOTECH LLP"
// are both exampleinfotech ('' = too short to tell companies apart).
const FORM = /\b((?:anonim|limited) sirketi|ltd sti|private|pvt|pte|pty|limited|ltd|ltda|llp|llc|lp|inc|incorporated|corp|corporation|company|co|gmbh|ug|haftungsbeschrankt|ag|kg|sa|sas|sarl|srl|spa|bv|nv|oy|ab|as|aps|jsc|joint stock|plc|pt|sdn|bhd|fze|fzco|fz|dmcc|sp z oo|spolka z ograniczona odpowiedzialnoscia|sro|kft|doo|ooo|cong ty|tnhh)\b/g;
// (letters that are no other letter with a mark, and those that some lists write as in a web page: "SP&Oacute;ŁKA")
const LIKE = { ı: 'i', ł: 'l', đ: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe' };
export const bare = (s) => text(s, 200).replace(/&([a-z])(?:acute|grave|uml|circ|tilde|cedil|slash|ring|caron);/gi, '$1').replace(/&amp;/g, '&').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\p{M}/gu, '').replace(/[ıłđøßæœ]/g, (c) => LIKE[c]).replace(/['’]/g, '').replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const core = (s) => bare(s).replace(FORM, ' ').replace(/ +/g, ' ').trim() || bare(s);
export const nameKey = (s) => {
  const k = core(s).replace(/ /g, '');
  return k.length >= 5 ? k : '';
};
// The same company by these names (a short one only when it is written the same)
export const sameName = (a, b) => (!!nameKey(a) && nameKey(a) === nameKey(b)) || (!!bare(a) && bare(a) === bare(b));

// ---- The language of an ad's text: by its letters, else by the small words that only some of these languages have, else by the word
// on its button. '' = not clear.
const LETTERS = Object.entries({ Arabic: 'ar', Devanagari: 'hi', Bengali: 'bn', Gujarati: 'gu', Gurmukhi: 'pa', Tamil: 'ta', Telugu: 'te', Kannada: 'kn', Malayalam: 'ml', Sinhala: 'si', Thai: 'th', Khmer: 'km', Myanmar: 'my', Lao: 'lo', Hangul: 'ko', Hiragana: 'ja', Katakana: 'ja', Han: 'zh', Cyrillic: 'ru', Greek: 'el', Hebrew: 'he', Georgian: 'ka', Armenian: 'hy', Ethiopic: 'am' })
  .map(([name, l]) => [new RegExp(`\\p{Script=${name}}`, 'gu'), l]);
const WORDS = {
  en: 'the and your you with for of to all get now free best from this is are it in on an new by without every any our more play make easy easily smart keep quickly organize view my photo photos picture pictures gallery search app apps game games puzzle puzzles level levels solve delete download hide private secure simple fast fun top',
  es: 'el los las una un para con tus tu del en mejor más sin fácil todas todos aplicación galería fotos álbum juego organiza recuerdos rápido y gratis',
  pt: 'o os as uma um para com suas seus seu sua do da dos das em melhor grátis mais sem fácil todas todos aplicativo galeria fotos álbum jogo organize você não e',
  fr: 'le la les des une un pour avec vos votre du et en meilleur meilleure gratuit gratuite plus sans facile toutes tous galerie jeu vous est dans mes',
  de: 'der die das und für mit deine deinen ihre ihr beste kostenlos mehr ohne einfach alle galerie fotos spiel sie ist zu ein eine meine',
  it: 'il lo gli le una un per con tue tuoi tuo di migliore gratis più senza facile tutte tutti applicazione galleria foto gioco è la mia',
  id: 'dan untuk dengan foto anda yang aplikasi terbaik gratis tanpa mudah semua kamu galeri lebih cepat kelola ini saya dalam',
  tr: 've için ile bir en ücretsiz tüm galeri fotoğraf uygulaması daha kolay oyun fotoğrafları albüm',
  vi: 'và của cho ảnh bạn ứng dụng miễn phí tất cả thư viện trò chơi',
  pl: 'dla najlepsza bez darmowa wszystkie zdjęć zdjęcia aplikacja gra twoje do na',
  nl: 'de het een en voor met je uw gratis zonder alle van spel meer',
  ro: 'și pentru cu tale cel mai fără toate fotografii aplicație galerie joc',
  cs: 'pro vaše nejlepší bez všechny fotky aplikace galerie hra',
  hu: 'az és egy legjobb ingyenes fotók galéria alkalmazás',
  sv: 'och för med din bästa utan alla foton spel',
  tl: 'ang mga sa ng para iyong',
};
const SAYS = new Map(); // word -> the languages that have it
for (const [l, s] of Object.entries(WORDS)) for (const w of s.split(' ')) (SAYS.get(w) || SAYS.set(w, []).get(w)).push(l);
const BUTTONS = { install: 'en', download: 'en', descargar: 'es', installer: 'fr', installieren: 'de', installa: 'it', instal: 'id', pasang: 'ms', yükle: 'tr', zainstaluj: 'pl', installeren: 'nl', installera: 'sv', 'cài đặt': 'vi' };
export function langOf(s, button = '') {
  const t = String(s ?? '').normalize('NFC');
  const all = (t.match(/\p{L}/gu) || []).length;
  if (!all) return '';
  const [n, l] = LETTERS.map(([re, x]) => [(t.match(re) || []).length, x]).sort((x, y) => y[0] - x[0])[0];
  if (n / all >= 0.3) {
    if (l === 'zh' && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) return 'ja';
    if (l === 'ar') return /[ٹڈڑےں]/.test(t) ? 'ur' : /[پچژگ]/.test(t) ? 'fa' : 'ar';
    return l === 'ru' && /[іїєґ]/i.test(t) ? 'uk' : l;
  }
  const sum = {};
  for (const w of new Set(t.toLowerCase().match(/\p{L}+/gu))) for (const x of SAYS.get(w) || []) sum[x] = (sum[x] || 0) + 1 / SAYS.get(w).length;
  const [a, b] = Object.entries(sum).sort((x, y) => y[1] - x[1]);
  const press = BUTTONS[String(button ?? '').trim().toLowerCase()] || '';
  if (a && a[1] >= 0.5 && a[1] > (b?.[1] || 0) * 1.2) return a[0] === 'id' && press === 'ms' ? 'ms' : a[0];
  return press;
}

// ---- g: its Google ads

// ISO 3166: a country's number and its two letters. Google writes a country as 2000 + its number.
const ISO =
  '004af008al010aq012dz016as020ad024ao028ag031az032ar036au040at044bs048bh050bd051am052bb056be060bm064bt068bo070ba072bw074bv076br084bz086io090sb092vg096bn100bg104mm108bi112by116kh120cm124ca132cv136ky140cf144lk148td152cl156cn158tw162cx166cc170co174km175yt178cg180cd184ck188cr191hr192cu196cy203cz204bj208dk212dm214do218ec222sv226gq231et232er233ee234fo238fk239gs242fj246fi248ax250fr254gf258pf260tf262dj266ga268ge270gm275ps276de288gh292gi296ki300gr304gl308gd312gp316gu320gt324gn328gy332ht334hm336va340hn344hk348hu352is356in360id364ir368iq372ie376il380it384ci388jm392jp398kz400jo404ke408kp410kr414kw417kg418la422lb426ls428lv430lr434ly438li440lt442lu446mo450mg454mw458my462mv466ml470mt474mq478mr480mu484mx492mc496mn498md499me500ms504ma508mz512om516na520nr524np528nl531cw533aw534sx535bq540nc548vu554nz558ni562ne566ng570nu574nf578no580mp581um583fm584mh585pw586pk591pa598pg600py604pe608ph612pn616pl620pt624gw626tl630pr634qa638re642ro643ru646rw652bl654sh659kn660ai662lc663mf666pm670vc674sm678st682sa686sn688rs690sc694sl702sg703sk704vn705si706so710za716zw724es728ss729sd732eh740sr744sj748sz752se756ch760sy762tj764th768tg772tk776to780tt784ae788tn792tr795tm796tc798tv800ug804ua807mk818eg826gb831gg832je833im834tz840us850vi854bf858uy860uz862ve876wf882ws887ye894zm983xk';
const CC = new Map(Array.from({ length: ISO.length / 5 }, (_, i) => [2000 + +ISO.slice(i * 5, i * 5 + 3), ISO.slice(i * 5 + 3, i * 5 + 5)]));

// ?1 = what they are the ads of, ?2 = now (s). from: the table creatives as c, and what it is joined with. Every ad with o: 1 = running: shown within the 3 days
// before the tool last looked at its advertiser (one that it has not looked at for 10 days: within the 3 days before that).
const adsOf = (from, which = '') => `WITH m AS (SELECT c.cr_id AS cr, c.ar_id AS ar, c.first_shown AS f, c.last_shown AS z, ifnull(c.last_shown >= max(ifnull(v.last_scan_at, 0), ?2 - 864000) - 259200, 0) AS o FROM ${from} LEFT JOIN advertisers v ON v.ar_id = c.ar_id${which})`;
// Of an app: every ad that leads to it. Of a company of the list: every ad of the advertisers that the owner confirmed for it. [all of them, where their IDs stand]
const CONFIRMED = 'ar_id IN (SELECT ar_id FROM advertisers WHERE company_id = ?1 AND approved = 1)';
const ITS = {
  app: [adsOf('creative_packages p JOIN creatives c ON c.cr_id = p.cr_id', ' WHERE p.pkg = ?1'), 'creative_packages WHERE pkg = ?1'],
  co: [adsOf('creatives c', ` WHERE c.${CONFIRMED}`), `creatives WHERE ${CONFIRMED}`],
};
const A = 'FROM m JOIN creative_assets a ON a.cr_id = m.cr';
const COUNTS = "COUNT(DISTINCT m.cr) AS n, COUNT(DISTINCT CASE WHEN m.o THEN m.cr END) AS r, MIN(m.f) AS f, MAX(m.z) AS z, MAX(printf('%012d', ifnull(m.z, 0)) || ' ' || m.ar || ' ' || m.cr) AS x"; // x: the ad that was shown last
// a picture's number at Google (the same picture comes in several sizes: with a "?" part). Other pictures are the app's own icon.
const SIM = "a.image_url LIKE 'https://tpc.googlesyndication.com/simgad/%'";
const PIC = `CASE WHEN ${SIM} THEN CASE WHEN instr(a.image_url, '?') THEN substr(a.image_url, 42, instr(a.image_url, '?') - 42) ELSE substr(a.image_url, 42) END ELSE '' END`;
// where it is shown: a video (in YouTube's videos and in other apps), YouTube Shorts, YouTube's start page, Google Discover, a picture (on
// websites and in other apps), a text ad (Google Search and Google Play), or Google's own name of another place
const PLACE = `CASE WHEN a.layout IN ('uac_youtube_video_v2', 'youtube_player_media_mobile', 'youtube_video') THEN 'video' WHEN a.layout = 'youtube_vertical_player_media_mobile' THEN 'shorts' WHEN a.layout = 'youtube_home' THEN 'home' WHEN a.layout <> '' THEN a.layout WHEN a.yt_id <> '' THEN 'video' WHEN ${SIM} THEN 'picture' WHEN a.headline <> '' THEN 'text' ELSE '' END`;
// (read.mjs gives a company an entry there for a short time: it is none of the list)
const ENTRY = `o.name LIKE '${TEMP}%'`;
// The companies of the list that an app is of (as the tool itself shows its apps: not those of accounts the owner left out, or did not confirm and
// that only an ad led to)
const OF = `SELECT p.pkg AS id, p.company_id AS k, o.name AS co FROM apps p JOIN companies o ON o.id = p.company_id LEFT JOIN accounts a ON a.company_id = p.company_id AND a.name = p.account_name WHERE NOT ${ENTRY} AND (a.name IS NULL OR a.approved = 1 OR (a.approved = 0 AND a.found_via <> 'ads')) AND p.pkg`;
const asks = (M) => ({
  sum: `${M} SELECT COUNT(*) AS n, SUM(o) AS r, SUM(f >= ?2 - 2592000) AS m, MIN(f) AS f, MAX(z) AS z, (SELECT COUNT(DISTINCT a.yt_id) ${A} WHERE a.yt_id <> '') AS kv, (SELECT COUNT(DISTINCT ${PIC}) ${A} WHERE ${SIM}) AS ki, (SELECT COUNT(*) FROM (SELECT 1 ${A} WHERE a.headline <> '' AND ifnull(a.layout, '') = '' AND NOT ifnull(${SIM}, 0) GROUP BY a.headline, a.description)) AS kt, (SELECT COUNT(*) FROM m AS q WHERE EXISTS (SELECT 1 FROM creative_regions r WHERE r.cr_id = q.cr)) AS ccn FROM m`,
  adv: `${M} SELECT m.ar AS id, v.legal_name AS n, v.region AS c, v.company_id AS k, v.approved AS ok, o.name AS co, ifnull(${ENTRY}, 0) AS tmp, MAX(v.last_scan_at) AS t, COUNT(*) AS ads, SUM(m.o) AS r, SUM(m.f >= ?2 - 2592000) AS m, MIN(m.f) AS f, MAX(m.z) AS z FROM m LEFT JOIN advertisers v ON v.ar_id = m.ar LEFT JOIN companies o ON o.id = v.company_id GROUP BY m.ar ORDER BY ads DESC, id`,
  mon: `${M} SELECT strftime('%Y-%m', f, 'unixepoch') AS m, COUNT(*) AS n FROM m WHERE f > 0 GROUP BY 1 ORDER BY 1 DESC`,
  vid: `${M} SELECT a.yt_id AS y, ${COUNTS} ${A} WHERE a.yt_id <> '' GROUP BY a.yt_id ORDER BY n DESC, z DESC, y LIMIT 150`,
  // the text shown with a video: the one that most of its ads have
  say: `${M} SELECT y, d, c FROM (SELECT a.yt_id AS y, b.description AS d, b.cta AS c, ROW_NUMBER() OVER (PARTITION BY a.yt_id ORDER BY COUNT(DISTINCT m.cr) DESC, b.description, b.cta) AS q ${A} JOIN creative_assets b ON b.cr_id = m.cr AND b.layout <> '' AND b.description <> '' WHERE a.yt_id <> '' GROUP BY a.yt_id, b.description, b.cta) WHERE q = 1`,
  pic: `${M} SELECT ${PIC} AS i, ${COUNTS} ${A} WHERE ${SIM} GROUP BY 1 ORDER BY n DESC, z DESC, i LIMIT 200`,
  txt: `${M} SELECT ifnull(a.layout, '') AS l, ifnull(a.headline, '') AS h, ifnull(a.description, '') AS d, ifnull(a.cta, '') AS b, ${PIC} AS i, ${COUNTS} ${A} WHERE a.headline <> '' OR a.description <> '' GROUP BY 1, 2, 3, 4, 5 ORDER BY n DESC, z DESC, h, d, b, l, i LIMIT 1500`,
  top: `${M} SELECT t, COUNT(DISTINCT cr) AS n FROM (SELECT m.cr AS cr, a.headline AS t ${A} WHERE a.headline <> '' UNION ALL SELECT m.cr, a.description ${A} WHERE a.description <> '') GROUP BY t ORDER BY n DESC, t LIMIT 12`,
  plc: `${M} SELECT ${PLACE} AS p, COUNT(DISTINCT m.cr) AS n ${A} GROUP BY 1 ORDER BY n DESC, p`,
  reg: `${M} SELECT r.region AS c, COUNT(DISTINCT r.cr_id) AS n FROM m JOIN creative_regions r ON r.cr_id = m.cr GROUP BY r.region ORDER BY n DESC, c LIMIT 260`,
});
// the same for a company, with each of its apps, and an app for each of its most used videos
const asksCo = (M) => ({
  ...asks(M),
  apps: `${M} SELECT p.pkg AS p, COUNT(*) AS n, SUM(m.o) AS r FROM m JOIN creative_packages p ON p.cr_id = m.cr GROUP BY p.pkg ORDER BY n DESC, p`,
  of: `${M} SELECT a.yt_id AS y, MIN(p.pkg) AS p ${A} JOIN creative_packages p ON p.cr_id = m.cr WHERE a.yt_id <> '' GROUP BY a.yt_id ORDER BY COUNT(DISTINCT m.cr) DESC, MAX(m.z) DESC, y LIMIT 60`,
});
export const SQL = { app: `${OF} = ?1`, ...asks(ITS.app[0]) };
const SQL_CO = asksCo(ITS.co[0]);
// More ads than that are too many for these in one go: the tool's tables answer nobody else meanwhile, and give up after half a minute. They are counted in
// parts then, and the lists (videos, pictures, texts, places, countries) are made of the newest ones
export const MANY = 20000;
const both = (f) => Object.fromEntries(Object.entries(ITS).map(([of, x]) => [of, f(...x)]));
const COUNT = both((all, ids) => `SELECT COUNT(*) AS n FROM ${ids}`);
const PART = both((all, ids) => asksCo(adsOf(`(SELECT cr_id FROM ${ids} LIMIT ${MANY} OFFSET ?3) i JOIN creatives c ON c.cr_id = i.cr_id`)));
const NEWEST = both((all) => `${all} SELECT json_group_array(cr) AS ids FROM (SELECT cr FROM m ORDER BY z DESC, cr LIMIT ${MANY})`);
const THESE = asksCo(adsOf('json_each(?1) i JOIN creatives c ON c.cr_id = i.value'));
export const AR = /^AR\d{5,30}$/;
const adOf = (x) => {
  const [, ar, cr] = String(x ?? '').split(' ');
  return AR.test(ar || '') && /^CR\d{5,30}$/.test(cr || '') ? `${ar}/creative/${cr}` : '';
};
// (the tool keeps some texts with the signs of the code they came in: "l\\'app", "Title!@~!@~Second title")
const line = (s, max) => text(String(s ?? '').replace(/(?:\s*!@~)+\s*/g, ' – ').replace(/\\+(?=\P{L}|$)/gu, ''), max);
// The answers of those statements -> g
export function googleAds(R, now) {
  const s = R.sum[0] || {};
  const count = (x) => ({ n: x.n, r: x.r || 0, f: x.f || null, z: x.z || null, x: adOf(x.x) });
  const adv = R.adv.filter((x) => AR.test(x.id || '')).slice(0, 30).map((x) => ({ id: x.id, n: text(x.n, 120), c: /^[A-Z]{2}$/i.test(x.c || '') ? x.c.toLowerCase() : '', ...(x.co && x.ok === 1 && !x.tmp ? { co: text(x.co, 60) } : {}), k: x.ads, r: x.r || 0, f: x.f || null, z: x.z || null }));
  // which text stands with a picture, and the ads that are nothing but text
  const with_ = new Map();
  const texts = [];
  const langs = {};
  for (const x of R.txt) {
    const [h, d, c] = [line(x.h, 200), line(x.d, 300), line(x.b, 40)];
    const l = langOf(`${h} ${d}`, c) || '-';
    langs[l] = (langs[l] || 0) + x.n;
    if (x.i) {
      if (!with_.has(x.i)) with_.set(x.i, { h, d, c });
    } else if (h && !x.l) texts.push({ ...count(x), h, d, l: l === '-' ? '' : l });
  }
  const say = new Map(R.say.map((x) => [x.y, { d: line(x.d, 300), c: line(x.c, 40) }]));
  const co = [...new Set((R.app.length ? R.app : R.adv.filter((x) => x.ok === 1 && !x.tmp)).map((x) => text(x.co, 60)).filter(Boolean))];
  const once = !R.app.length && R.adv.length > 0 && R.adv.every((x) => x.tmp);
  return {
    at: Math.max(0, ...R.adv.map((x) => x.t || 0)) * 1000 || now,
    ...(once ? { once: now, part: 1 } : {}),
    in: !once && (R.app.length || s.n) ? 1 : 0,
    co,
    ks: [...new Set(R.app.map((x) => x.k))],
    n: s.n || 0,
    r: s.r || 0,
    m: s.m || 0,
    f: s.f || null,
    z: s.z || null,
    k: { v: s.kv || 0, i: s.ki || 0, t: s.kt || 0 },
    adv,
    mo: R.mon.filter((x) => x.m).slice(0, 60).map((x) => [x.m, x.n]).reverse(),
    v: R.vid.filter((x) => /^[\w-]{11}$/.test(x.y)).map((x) => ({ y: x.y, ...count(x), ...say.get(x.y) })),
    i: R.pic.filter((x) => /^[\w-]{4,40}$/.test(x.i)).map((x) => ({ i: x.i, ...count(x), ...with_.get(x.i) })),
    t: texts.slice(0, 150),
    pl: R.plc.filter((x) => x.p).map((x) => [text(x.p, 40), x.n]),
    lg: Object.entries(langs).sort((x, y) => y[1] - x[1]),
    ms: R.top.map((x) => [line(x.t, 200), x.n]),
    cc: R.reg.filter((x) => CC.has(x.c)).map((x) => [CC.get(x.c), x.n]),
    ccn: s.ccn || 0,
    ...(R.nw ? { nw: R.nw } : {}),
  };
}
// The same answers as those statements give (but app), for some of the ads that are read already (company.mjs: a whole company at once, then for each
// of its apps). W: { v: Map advertiser -> { n, c, k, ok, t, co, tmp }, a: Map ad -> its assets [{ l, h, d, b, y, i }], r: Map ad -> [regions] },
// ads: [{ cr, ar, f, z, o }], now: s
const up = (x, y) => (x === y ? 0 : x == null || (y != null && x < y) ? -1 : 1);
const least = (x, y) => (x == null ? y : y == null ? x : Math.min(x, y));
const most = (x, y) => (x == null ? y : y == null ? x : Math.max(x, y));
const simOf = (u) => (/^https:\/\/tpc\.googlesyndication\.com\/simgad\//i.test(u || '') ? u.slice(41).split('?')[0] : null);
const placeOf = (a, i) => {
  if (['uac_youtube_video_v2', 'youtube_player_media_mobile', 'youtube_video'].includes(a.l)) return 'video';
  if (a.l === 'youtube_vertical_player_media_mobile') return 'shorts';
  if (a.l === 'youtube_home') return 'home';
  return a.l || (a.y ? 'video' : i !== null ? 'picture' : a.h ? 'text' : '');
};
export function rowsOf(W, ads, now) {
  const T = () => {
    const M = new Map();
    return {
      // (an ad counts once for a key)
      add(m, ...key) {
        const k = JSON.stringify(key);
        const x = M.get(k) || M.set(k, { key, s: new Set(), r: 0, f: null, z: null, x: '' }).get(k);
        if (x.s.has(m.cr)) return;
        x.s.add(m.cr);
        if (m.o) x.r++;
        x.f = least(x.f, m.f);
        x.z = most(x.z, m.z);
        const at = `${String(m.z || 0).padStart(12, '0')} ${m.ar} ${m.cr}`;
        if (at > x.x) x.x = at;
      },
      rows: (names, max, then = []) =>
        [...M.values()]
          .map((x) => ({ ...Object.fromEntries(names.map((n, i) => [n, x.key[i]])), n: x.s.size, r: x.r, f: x.f, z: x.z, x: x.x }))
          .sort((a, b) => b.n - a.n || (then.includes('z') ? (b.z ?? -1) - (a.z ?? -1) : 0) || then.filter((k) => k !== 'z').reduce((o, k) => o || up(a[k], b[k]), 0))
          .slice(0, max),
      size: () => M.size,
    };
  };
  const [adv, mon, vid, say, pic, txt, top, plc, reg, only] = Array.from({ length: 10 }, T);
  const sum = { n: ads.length, r: 0, m: 0, f: null, z: null, ccn: 0 };
  for (const m of ads) {
    if (m.o) sum.r++;
    if (m.f != null && m.f >= now - 2592000) sum.m++;
    sum.f = least(sum.f, m.f);
    sum.z = most(sum.z, m.z);
    adv.add(m, m.ar);
    if (m.f > 0) mon.add(m, new Date(m.f * 1000).toISOString().slice(0, 7));
    for (const c of W.r.get(m.cr) || []) reg.add(m, c);
    if (W.r.get(m.cr)?.length) sum.ccn++;
    const A = W.a.get(m.cr) || [];
    for (const a of A) {
      const i = simOf(a.i);
      if (a.y) {
        vid.add(m, a.y);
        for (const b of A) if (b.l && b.d) say.add(m, a.y, b.d, b.b ?? null);
      }
      if (i !== null) pic.add(m, i);
      if (a.h || a.d) txt.add(m, a.l || '', a.h || '', a.d || '', a.b || '', i ?? '');
      if (a.h && !a.l && i === null) only.add(m, a.h, a.d ?? null);
      if (a.h) top.add(m, a.h);
      if (a.d) top.add(m, a.d);
      plc.add(m, placeOf(a, i));
    }
  }
  const said = new Map();
  for (const x of say.rows(['y', 'd', 'c'], 1e9, ['d', 'c'])) if (!said.has(x.y)) said.set(x.y, x);
  return {
    app: [],
    sum: [{ ...sum, kv: vid.size(), ki: pic.size(), kt: only.size() }],
    adv: adv.rows(['id'], 30, ['id']).map(({ n, x, ...y }) => ({ ...y, ads: n, ...((v) => ({ n: v?.n ?? null, c: v?.c ?? null, k: v?.k ?? null, ok: v?.ok ?? null, co: v?.co ?? null, tmp: v?.tmp ?? 0, t: v?.t ?? null }))(W.v.get(y.id)) })),
    mon: mon.rows(['m'], 1e9).sort((a, b) => up(b.m, a.m)).slice(0, 60),
    vid: vid.rows(['y'], 150, ['z', 'y']),
    say: [...said.values()],
    pic: pic.rows(['i'], 200, ['z', 'i']),
    txt: txt.rows(['l', 'h', 'd', 'b', 'i'], 1500, ['z', 'h', 'd', 'b', 'l', 'i']),
    top: top.rows(['t'], 12, ['t']),
    plc: plc.rows(['p'], 1e9, ['p']),
    reg: reg.rows(['c'], 260, ['c']),
  };
}
// The rows of several parts of its ads as one: by = what they are told apart by, add = the numbers that are added up
function join(parts, by, add) {
  const M = new Map();
  for (const x of parts.flat()) {
    const y = M.get(x[by]);
    if (!y) M.set(x[by], { ...x });
    else {
      for (const k of add) y[k] = (y[k] || 0) + (x[k] || 0);
      if (x.f) y.f = Math.min(y.f || x.f, x.f);
      if (x.z) y.z = Math.max(y.z || 0, x.z);
    }
  }
  return [...M.values()];
}
// What the tool's tables say about the ads of an app or of a company (of: as in ITS, id: ?1), however many there are: the rows for googleAds(). most: null = there are more than that
async function rowsBy(env, of, id, now, most = Infinity) {
  const t = Math.floor(now / 1000);
  const R = {};
  const ask = async (Q, keys, ...x) => {
    const got = await env.COMPANIES.batch(keys.map((k) => env.COMPANIES.prepare(Q[k]).bind(...(k === 'app' ? [id] : x))));
    keys.forEach((k, i) => (R[k] = got[i].results));
  };
  const n = await env.COMPANIES.prepare(COUNT[of]).bind(id).first('n');
  if (n > most) return null;
  let [Q, x, keys, all] = [of === 'co' ? SQL_CO : SQL, id, Object.keys(of === 'co' ? SQL_CO : SQL), null];
  if (n > MANY) {
    const L = ['adv', 'mon', ...(of === 'co' ? ['apps'] : [])];
    const parts = L.map(() => []);
    for (let at = 0; at < n; at += MANY) {
      await ask(PART[of], L, id, t, at);
      L.forEach((k, i) => parts[i].push(R[k]));
    }
    const [adv, mon, apps] = parts;
    all = {
      adv: join(adv, 'id', ['ads', 'r', 'm']).sort((a, b) => b.ads - a.ads || (a.id < b.id ? -1 : 1)),
      mon: join(mon, 'm', ['n']).sort((a, b) => (a.m < b.m ? 1 : -1)),
      ...(apps ? { apps: join(apps, 'p', ['n', 'r']).sort((a, b) => b.n - a.n || (a.p < b.p ? -1 : 1)) } : {}),
      nw: MANY,
    };
    x = await env.COMPANIES.prepare(NEWEST[of]).bind(id, t).first('ids');
    [Q, keys] = [{ ...THESE, app: SQL.app }, keys.filter((k) => !L.includes(k))];
  }
  // (a few at a time: what the tool itself asks its tables comes in between)
  const few = n > MANY / 10 ? 2 : keys.length;
  for (let i = 0; i < keys.length; i += few) await ask(Q, keys.slice(i, i + few), x, t);
  if (!all) return R;
  // (what of all its ads is, instead of what of the newest ones is)
  const { ads, r, m, f, z } = join(all.adv.map((y) => ({ ...y, one: 1 })), 'one', ['ads', 'r', 'm'])[0] || {};
  return { ...R, ...all, sum: [{ ...R.sum[0], n: ads, r, m, f, z }] };
}
export async function googleOf(env, id, now) {
  return env.COMPANIES ? googleAds(await rowsBy(env, 'app', id, now), now) : null;
}
// Every ad of an app, whoever pays for it, for the page "Ads" (many.mjs). What is kept for the app's own page goes along, so that both say the same
export async function allOf(env, id, now) {
  const { ks, ...g } = await googleOf(env, id, now);
  if (!g.n) throw fail('none');
  if (!g.once) await env.DB.prepare("UPDATE ads SET v = json_set(v, '$.g', json(?1)) WHERE id = ?2").bind(JSON.stringify(g), id).run();
  return g;
}
// All ads of a company of the list. k: its number, co: its name. -> { g, apps: [{ p: app, n: ads, r: running }], of: Map video -> app }; null = it has more than most
export async function companyAds(env, k, co, now, most) {
  const R = await rowsBy(env, 'co', k, now, most);
  if (!R) return null;
  const { ks, ...g } = googleAds({ ...R, app: [{ k, co }] }, now);
  return { g, apps: R.apps, of: new Map(R.of.map((x) => [x.y, x.p])) };
}

// The app is not in the list, or has no ads there: its company by the names behind it. Sure: its account is one of the list (by: dev), or a
// firm of the company is the legal name (legal) or holds its own AdMob account (seller). Probable: the same for a person's name (name:
// others can have it too), the website of another app opened here (site: the many accounts of a company often have one), or one of
// several accounts in its app-ads.txt (file). And that company's advertiser accounts at Google, or one with exactly such a name.
// -> the number of the AdMob account that told it
const SURE = ['dev', 'legal', 'seller'];
const firm = (n) => core(n) !== bare(n); // (with a legal form)
export const NAMES = [
  `SELECT a.company_id AS k, o.name AS co, a.name AS n, a.dev_legal AS l FROM accounts a JOIN companies o ON o.id = a.company_id WHERE a.approved = 1 AND NOT ${ENTRY}`,
  `SELECT l.company_id AS k, o.name AS co, l.name AS l FROM legal_names l JOIN companies o ON o.id = l.company_id WHERE NOT ${ENTRY}`,
  `SELECT v.ar_id AS id, v.legal_name AS l, v.region AS c, v.company_id AS k, v.approved AS ok, o.name AS co, v.ads_max AS m FROM advertisers v LEFT JOIN companies o ON o.id = v.company_id WHERE o.name IS NULL OR NOT ${ENTRY}`,
];
const byDev = (accounts, p) => (p?.dev ? accounts.filter((x) => x.n === p.dev && (!nameKey(x.l) || !nameKey(p.legal) || nameKey(x.l) === nameKey(p.legal))) : []);
const byFirm = ([accounts, legal, adv], n) => (nameKey(n) ? [...accounts, ...legal, ...adv.filter((x) => x.ok === 1)].filter((x) => x.co && nameKey(x.l) === nameKey(n)) : []);
// For many apps and names at once (many.mjs): L: [{ id: an app, dev, legal }, or { name: what somebody typed }] -> for each { k: the number of its company in the list, co:
// its name } when that is sure, else null
export async function listed(env, L) {
  if (!env.COMPANIES) return L.map(() => null);
  const run = (sql, ...a) => env.COMPANIES.prepare(sql).bind(...a);
  const [apps, all, ...T] = (await env.COMPANIES.batch([run(`${OF} IN (SELECT value FROM json_each(?))`, JSON.stringify(L.map((x) => x.id || ''))), run(`SELECT o.id AS k, o.name AS co FROM companies o WHERE NOT ${ENTRY}`), ...NAMES.map((q) => run(q))])).map((x) => x.results);
  return L.map((p) => {
    const x = p.name
      ? all.find((y) => sameName(y.co, p.name)) || T[0].find((y) => sameName(y.n, p.name)) || byFirm(T, p.name)[0]
      : apps.find((y) => y.id === p.id) || byDev(T[0], p)[0] || (firm(p.legal) && byFirm(T, p.legal)[0]);
    return x ? { k: x.k, co: text(x.co, 60) } : null;
  });
}
async function byName(env, id, g, p, w) {
  const T = (await env.COMPANIES.batch(NAMES.map((q) => env.COMPANIES.prepare(q)))).map((x) => x.results);
  const [accounts, , adv] = T;
  const ks = new Set(g.ks);
  const take = (by, rows) => {
    if (ks.size || !rows.length) return;
    g.by = by;
    for (const x of rows) ks.add(x.k);
    g.co = [...new Set(rows.map((x) => text(x.co, 60)).filter(Boolean))];
  };
  const rows = (n) => byFirm(T, n);
  take('dev', byDev(accounts, p));
  if (firm(p?.legal)) take('legal', rows(p.legal));
  if (firm(w?.name)) take('seller', rows(w.name));
  take('name', [...rows(p?.legal), ...rows(w?.name)]);
  const site = siteKey(w);
  if (!ks.size && site) {
    const x = await env.DB.prepare("SELECT co FROM ads WHERE site = ? AND co <> '' AND id <> ? ORDER BY t DESC LIMIT 1").bind(site, id).first('co');
    if (x) take('site', JSON.parse(x).flatMap((co) => [...T[0], ...T[1], ...adv.filter((y) => y.ok === 1)].filter((y) => y.co === co).slice(0, 1)));
  }
  const keys = [p?.legal, w?.name];
  let pub = '';
  if (!ks.size && !w?.pub) {
    const F = (w?.L || []).map((x) => [x, rows(x.name)]).filter(([, y]) => y.length);
    if (new Set(F.flatMap(([, y]) => y.map((z) => z.k))).size === 1) {
      take('file', F[0][1]);
      pub = F[0][0].pub;
      keys.push(F[0][0].name);
    }
  }
  const K = new Set(keys.map(nameKey).filter(Boolean));
  const seen = new Set(g.adv.map((x) => x.id));
  g.adv.push(
    ...adv
      .filter((x) => AR.test(x.id || '') && !seen.has(x.id) && ((x.ok === 1 && ks.has(x.k)) || K.has(nameKey(x.l))))
      .sort((x, y) => (y.m || 0) - (x.m || 0))
      .slice(0, 12)
      .map((x) => ({ id: x.id, n: text(x.l, 120), c: /^[A-Z]{2}$/i.test(x.c || '') ? x.c.toLowerCase() : '', k: 0 })),
  );
  return pub;
}

// ---- p and e: Google Play

export async function playOf(ask, id, now) {
  const got = await ask('Ws7gDc', '/store/apps/details', 'us', [detailsCall(id, [...FIELDS, ADDRESS, PRIVACY])]);
  let d = got.get(1);
  // (not offered in the US)
  if (!detailsOf(d)) d = (await ask('Ws7gDc', '/store/apps/details', 'in', [detailsCall(id, [...FIELDS, ADDRESS, PRIVACY])])).get(1);
  const x = detailsOf(d);
  return x && { at: now, t: x.t, n: x.n, dev: x.dev, ic: x.ic, acc: accountOf(d), dc: devCountryOf(d), ...behindOf(d), ...pagesOf(d) };
}
async function eventsNow(ask, id, now) {
  return { at: now, l: eventsOf((await ask('ZittHe', '/store/apps/details', 'us', [eventsCall(id)])).get(1)) };
}

// ---- w: who earns with it

export async function textOf(url, max = 4e5, ms = 5000, more = {}) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; app-ads.txt reader)', accept: 'text/plain, */*;q=0.5' }, signal: AbortSignal.timeout(ms), ...more });
  if (!r.ok || !r.body) return '';
  const d = new TextDecoder();
  const from = r.body.getReader();
  let s = '';
  for (let x; s.length < max && !(x = await from.read()).done; ) s += d.decode(x.value, { stream: true });
  from.cancel().catch(() => {});
  return s;
}
// The accounts that an app-ads.txt names as the developer's own: "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0"
export const pubsOf = (s) => [...new Set(String(s).split(/[\r\n]+/).map((l) => /^\s*google\.com\s*,\s*(?:ca-app-)?pub-(\d{16})\s*,\s*direct\b/i.exec(l)?.[1]).filter(Boolean))];

// One account in Google's public list of sellers (over 100 MB, in the order of their numbers): only the pieces around its place are read.
const SELLERS = 'https://storage.googleapis.com/adx-rtb-dictionaries/sellers.json';
const PIECE = 160000;
export async function sellerOf(pub) {
  let [lo, hi] = [0, 107e6]; // its place is between them (hi: as long as the list was in December 2026; the first answer tells)
  let from = Math.max(0, Math.round((hi * +pub) / 1e16) - PIECE / 2);
  for (let i = 0; i < 8; i++) {
    const r = await fetch(SELLERS, { headers: { range: `bytes=${from}-${from + PIECE - 1}` }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const long = +/\/(\d+)$/.exec(r.headers.get('content-range') || '')?.[1];
    if (!i && long) hi = long;
    if (r.status === 416 && !i && long) {
      from = Math.max(0, long - PIECE);
      continue;
    }
    if (r.status !== 206) {
      r.body?.cancel().catch(() => {}); // (never the whole list)
      throw new Error(`list of sellers: HTTP ${r.status}`);
    }
    const s = await r.text();
    const at = s.indexOf(`"pub-${pub}"`);
    if (at >= 0) {
      const o = /^[^{}]*\}/.exec(s.slice(at));
      if (!o) {
        from += at - 200; // (cut off at the end of the piece)
        continue;
      }
      const x = JSON.parse(`{"seller_id": ${o[0]}`);
      return x.name ? { name: text(x.name, 120), dom: /^[a-z0-9.-]{3,100}$/i.test(x.domain || '') ? x.domain.toLowerCase() : '' } : { conf: 1 };
    }
    const L = [...s.matchAll(/"pub-(\d{16})"/g)];
    if (L.length < 2) return {};
    const [a, z] = [L[0], L.at(-1)];
    // (all numbers have 16 digits: compared as text)
    if (pub > a[1] && pub < z[1]) return {}; // it is not in the list
    if (pub < a[1]) hi = from + a.index;
    else lo = from + z.index;
    // the next place: as far as the numbers lie apart here, but between the two
    const next = from + a.index + ((+pub - +a[1]) * (z.index - a.index)) / (+z[1] - +a[1]) - PIECE / 2;
    const at2 = Math.round(Math.max(lo - 200, Math.min(next, hi - PIECE / 2), 0));
    if (at2 === from) return {}; // (before the first one, or after the last one)
    from = at2;
  }
  return {};
}
export const siteOf = (web) => {
  try {
    return new URL(web).hostname.toLowerCase();
  } catch {
    return '';
  }
};
// The website by which apps of one company are told ('' without an app-ads.txt there: it can be a page that many developers use)
const siteKey = (w) => (w?.L?.length ? w.own || siteOf(w.web).replace(/^(www|m)\./, '') : '');
// (not a page at Google, Facebook and the like, where many have theirs: a file there is not the developer's)
export const onOwn = (host) => !/(^|\.)(google|facebook|instagram|youtube|twitter|x|linkedin|github|play|t|telegram|notion|medium|apple|termsfeed|iubenda|termly|privacypolicies|freeprivacypolicy|privacypolicygenerator|dropbox)\.(com|me|so|io|net|info)$/.test(host);
async function accountsOf(web, old, now) {
  if (old?.L && old.web === web && now - old.at < (old.L.length ? MONTH : WEEK)) return old;
  const w = { at: now, web, L: [] };
  const host = siteOf(web);
  if (!host || !onOwn(host)) return w;
  const P = new Set();
  for (const s of await Promise.all([...new Set([host.replace(/^(www|m)\./, ''), host])].map((h) => textOf(`https://${h}/app-ads.txt`).catch(() => '')))) {
    const own = /^\s*ownerdomain\s*=\s*([a-z0-9.-]{3,100})/im.exec(s)?.[1];
    if (own && !/^(www\.)?(example|domain|yourdomain|yoursite|yourwebsite|website)\./i.test(own)) w.own ||= own.toLowerCase().replace(/^www\./, '');
    for (const pub of pubsOf(s)) P.add(pub);
  }
  w.L = await Promise.all([...P].slice(0, ACCOUNTS).map(async (pub) => ({ pub, ...(await sellerOf(pub)) })));
  if (P.size > ACCOUNTS) w.n = P.size;
  return w;
}
// Which of them is the developer's: the one that told the company (pub: a number, see byName), or whose holder has one of the names behind
// the app (k: name) or the same website (site), or the only one there is (only). Else it is not said: the others are mostly ad
// partners, whose accounts developers are asked to put there as their own.
function ownOf({ at, web, own, n, L = [] }, names, pub) {
  const w = { at, web, ...(own ? { own } : {}), ...(n ? { n } : {}), L };
  const K = new Set(names.map(nameKey).filter(Boolean));
  const S = [siteOf(web).replace(/^(www|m)\./, ''), own].filter(Boolean);
  const by = { list: (x) => x.pub === pub, name: (x) => K.has(nameKey(x.name)), site: (x) => x.dom && S.some((s) => s === x.dom || s.endsWith(`.${x.dom}`)), only: () => L.length === 1 };
  for (const [k, is] of Object.entries(by)) {
    const x = L.find(is);
    if (x) return { ...w, ...x, k };
  }
  return { ...w, pub: '' };
}

// ---- s: Snapchat

const SNAP = 'https://adsapi.snapchat.com/v1/ads_library/ads/search';
const EU = ['at', 'be', 'bg', 'cy', 'cz', 'de', 'dk', 'ee', 'es', 'fi', 'fr', 'hr', 'hu', 'ie', 'it', 'lt', 'lu', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'se', 'si', 'sk'];
const MEDIA = /^https:\/\/cf-st\.sc-cdn\.net\/\S{10,2000}$/;
const day = (s) => (/^\d{4}-\d\d-\d\d/.test(s || '') ? s.slice(0, 10) : '');
export function snapAd(x) {
  const t = x.targeting_v2 || {};
  const cc = Object.entries(x.impressions_map || {}).filter(([c, n]) => /^[a-z]{2}$/.test(c) && n > 0).map(([c, n]) => [c === 'el' ? 'gr' : c, n]).sort((a, b) => b[1] - a[1]);
  const ages = (t.demographics || []).map((y) => +y.min_age).filter((n) => n > 0);
  const os = [...new Set((t.devices || []).map((y) => [text(y.os_type, 20), text(String(y.os_version_min || ''), 10)].filter(Boolean).join(' ')).filter(Boolean))];
  const u = x.top_snap_media_download_link;
  return {
    id: text(x.id, 60),
    by: text(x.paying_advertiser_name, 120),
    nm: text(x.name, 160),
    on: x.status === 'ACTIVE' ? 1 : 0,
    h: text(x.headline, 200),
    c: text(x.call_to_action, 40),
    l: (Array.isArray(x.languages) ? x.languages : []).filter((l) => /^[a-z]{2,3}$/i.test(l)).slice(0, 5).map((l) => l.toLowerCase()),
    k: x.top_snap_media_type === 'VIDEO' ? 'v' : 'i',
    u: MEDIA.test(u || '') ? u : '',
    a: day(x.start_date),
    z: day(x.end_date),
    n: Number.isFinite(x.impressions_total) ? x.impressions_total : 0,
    cc,
    age: ages.length ? Math.min(...ages) : 0,
    os: os.slice(0, 3),
  };
}
// One page of the ads that somebody with this name paid for: those of the app go to L (id -> ad). -> the address of the next page ('' = that was all)
async function snapPage(id, n, url, L, ms = 8000) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paying_advertiser_name: n.slice(0, 60), countries: EU }), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`Snapchat: HTTP ${r.status}`);
  const j = await r.json();
  for (const { ad_preview: x } of j.ad_previews || []) if (x?.app_install_preview?.android_app_url === id && x.id) L.set(x.id, snapAd(x));
  return String(j.paging?.next_link || '').startsWith(SNAP) ? j.paging.next_link : '';
}
// Did one of these pay for ads of the app there? Two at a time (it refuses more). A name that it does not find soon is left out. -> [its ads]
export async function snapBy(id, names) {
  const L = new Map();
  const N = [...new Set(names.map(core))].filter((x) => x.length >= 4);
  const end = Date.now() + 10e3;
  const one = async () => {
    for (let n; Date.now() < end && (n = N.shift()); ) await snapPage(id, n, SNAP, L, 4000).catch((e) => console.error(`ads: ${n}: ${e.message}`));
  };
  await Promise.all([one(), one()]);
  return [...L.values()].sort((x, y) => y.n - x.n);
}
async function snapOf(id, names, title, old, now) {
  // (an app with ads there: every day; without: once a week)
  if (old && now - old.at < (old.ads.length ? DAY / 2 : WEEK)) return old;
  const L = new Map();
  const page = (n, url) => snapPage(id, n, url, L);
  // The first ads of its companies' names (at most 3) and of the app's own name; then the next ones of the companies (the app's name can be
  // a common word), all together 10 pages or 8 seconds.
  // (first who paid for its ads there before)
  const by = [...new Set([...(old?.ads || []).map((x) => x.by), ...names].map(core))].filter((n) => n.length >= 4).slice(0, 3);
  const own = core(title);
  const [t0, first] = [Date.now(), await Promise.all([...by, ...(own.length >= 4 && !by.includes(own) ? [own] : [])].map((n) => page(n, SNAP).then((next) => [n, next])))];
  let [left, cut] = [10, false];
  for (let [n, url] of first.slice(0, by.length)) {
    while (url && !cut) {
      if (!left-- || Date.now() - t0 > 8000) cut = true;
      else url = await page(n, url);
    }
  }
  // (ads it had before and that the library does not show any more: over a year old)
  if (!cut) for (const x of old?.ads || []) if (!L.has(x.id)) L.set(x.id, { ...x, on: 0 });
  return { at: now, ads: [...L.values()].sort((x, y) => y.n - x.n).slice(0, 100) };
}

// ---- All parts of an app. old: what is kept of it; ask: Google Play (search.mjs google().ask), null = not now
async function read(env, id, old, now, ask) {
  const no = [];
  const part = async (k, f) => {
    try {
      return await f();
    } catch (e) {
      no.push(k);
      console.error(`ads: ${k}: ${e.message}`);
      return old?.[k] ?? null;
    }
  };
  const google = async (f) => {
    if (!ask) throw fail('busy');
    return f();
  };
  let [g, p1, e] = await Promise.all([part('g', () => googleOf(env, id, now)), part('p', () => google(() => playOf(ask, id, now))), part('e', () => google(() => eventsNow(ask, id, now)))]);
  const p = p1 || old?.p || null; // (not on Google Play any more: as it was)
  // (what was read once for the owner, for this app or another one of its company, stays until the tool itself has ads of the app, or its company)
  let had = old?.g?.once ? old.g : null;
  if (!had && g && !g.n && !g.in) had = JSON.parse((await env.DB.prepare("SELECT v FROM coads WHERE app = ? AND co LIKE 'AR%' ORDER BY at DESC LIMIT 1").bind(id).first('v')) || 'null');
  if (had && g && (g.once || (had.n && !g.n))) g = had;
  if (!old && !p && !g?.in) throw fail(no.includes('p') ? (ask ? 'google' : 'busy') : 'none');
  const names = [...(g?.adv || []).filter((x) => x.k).sort((x, y) => y.r - x.r).slice(0, 2).map((x) => x.n), p?.legal, p?.dev].filter(Boolean);
  const [f, s] = await Promise.all([part('w', () => (p?.web ? accountsOf(p.web, old?.w, now) : null)), part('s', () => snapOf(id, names, String(p?.t || '').split(/ [-–—|] |[:™®]/)[0], old?.s, now))]);
  const own = (pub) => f && ownOf(f, [p?.legal, p?.dev, ...(g?.adv || []).map((x) => x.n), ...(g?.co || [])], pub);
  let w = own();
  if (g && !g.n && !g.once && !no.includes('g')) {
    const pub = await byName(env, id, g, p, w).catch((x) => console.error(`ads: names: ${x.message}`));
    if (!w?.pub) w = own(pub);
    if (had && !g.in && !g.co.length) g = had;
  }
  if (g) delete g.ks;
  return { id, at: now, g, p, w, s, e, no };
}
// (co: only what is sure, as it tells the company of other apps)
const put = (env, id, seen, now, v) =>
  env.DB.prepare('INSERT INTO ads (id, seen, due, t, site, co, v) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET seen = max(seen, excluded.seen), due = excluded.due, t = excluded.t, site = excluded.site, co = excluded.co, v = excluded.v').bind(
    id, seen, now + (v.no.length ? 3 * HOUR : DAY), now, siteKey(v.w), v.g?.co?.length && (!v.g.by || SURE.includes(v.g.by)) ? JSON.stringify(v.g.co) : '', JSON.stringify(v));

// The answer for the page. play() -> Google Play's ask, or an error when it may not be asked now; again: "Refresh now".
export async function ads(env, ctx, id, now, play, again) {
  const had = await env.DB.prepare('SELECT t, v FROM ads WHERE id = ?').bind(id).first();
  const old = had ? JSON.parse(had.v) : null;
  if (had && now - had.t < (again ? AGAIN : DAY)) {
    ctx.waitUntil(env.DB.prepare('UPDATE ads SET seen = ? WHERE id = ?').bind(now, id).run().catch(() => {}));
    return old;
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM ads WHERE t > ?').bind(now - HOUR).first('n');
  if (n >= PER_HOUR) {
    if (old) return old;
    throw fail('many');
  }
  const v = await read(env, id, old, now, await play().catch(() => null));
  ctx.waitUntil(put(env, id, now, now, v).run().catch((e) => console.error(`ads: not saved: ${e.message}`)));
  return v;
}
// The timer: the opened apps whose day is over, a few a run. One that nobody opened for KEEP days waits for the next click.
export async function again(env, now, play) {
  const r = await env.DB.prepare('SELECT id, seen, v FROM ads WHERE due <= ? ORDER BY due LIMIT ?').bind(now, EACH).all();
  if (!r.results.length) return 0;
  const ask = await play().catch(() => null);
  let n = 0;
  for (const x of r.results) {
    if (now - x.seen > KEEP) {
      await env.DB.prepare('UPDATE ads SET due = ? WHERE id = ?').bind(NEVER, x.id).run();
      continue;
    }
    try {
      await put(env, x.id, 0, now, await read(env, x.id, JSON.parse(x.v), now, ask)).run();
      n++;
    } catch (e) {
      console.error(`ads: ${e.message}`);
      await env.DB.prepare('UPDATE ads SET due = ? WHERE id = ?').bind(now + DAY, x.id).run();
    }
  }
  return n;
}
