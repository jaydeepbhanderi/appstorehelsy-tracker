// Topics: which Google Play apps belong to a topic (gallery, calendar, PDF reader, ...).
// Each topic is one file, topics/<id>.json:
//   find    where to look for apps (search terms, local-language terms, chart categories, rank term)
//   rules   what counts as the topic (title words, exclude groups, Play description check, allow/block lists)
//   follow  which apps are followed (new apps of any size; older apps from minInstallsOld installs)
// Pure functions only (no network): scripts/topics.test.mjs checks the rules on hand-labelled apps.
//
// How one app is judged (a Play title is usually "<name> - <feature list>"):
//  * IDENTITY = the title parts up to and including the first part with a topic word, e.g. "Gallery" in
//    "Gallery - Album, Photo Vault", but "Sponge Gallery Cleaner" in "Sponge - Gallery Cleaner".
//    A first part with a soft name word ("Acrobat Reader", "Planner Pro") is the identity on its own when the
//    title has a topic word somewhere.
//  * TAGLINE = the rest. A tagline word never decides alone: when the tagline names something else (vault, editor,
//    scanner, ...), the start of the Play description decides (topic words against that group's words).
//    Such apps are "hybrids" and get a flag (also-vault, ...); rules.hybrids "drop" drops the vault ones.
//  * A word of an exclude group in the identity, or a hard title word anywhere, drops the app.
//  * A title with no topic word ("Google Photos") is kept only when Google ranks it near the top of the topic's
//    core searches (ctx.coreRank) and the description does not say otherwise.
//  * A clean title is still dropped by a very one-sided description (a vault disguised as "Gallery").
// Optional (video-player): rules.all = patterns the whole title must match, all of them ("player"); rules.soft = a title
// without a topic word but with a soft word ("MX Player") is kept when its genre is one of soft.genres, its title
// names nothing of soft.not (IPTV, music, ...) and its description names the topic (soft.yes) at least soft.min times
// and more often than other things (soft.other); a chart or search row (no description yet) is kept, so its app page
// is fetched and judged. A topic file's "first" (not a rule: changing it judges nothing again) sets the order in the
// topic's list (isFirst): first the apps whose title names nothing of first.not and whose category is one of first.genres
// (none: any), and every app whose title names first.is ("caller id"); the others come after them.
// rules.apart (short-drama, requested topics): a title is also read with the words of a joined name apart ("FreeDrama" =
// "Free Drama", "DashReels"). Not for gallery and calendar: "MyAlbum" is a photo sharing app, no "My Album".
// Other categories (rules.genres): an app of a category that is not in the list is dropped, unless its title is clear:
// rules.clear = { is, for, not }: title words that are enough in every category (none: the topic's own title words; for: the
// typed words that `is` was made for, any other typed word is enough too) and title words that keep such an app out
// ("drama" yes, "drama maker" no).
// rules.about = what an app says about itself: { yes, chars, far, title, not, veto, first, genres, word, named }. An app
// without a topic word in its title ("GoodTV", "Getcontact"), or of a category where its title is not clear, is kept when its
// short description or the first `chars` (200) characters of its description say what the topic is (yes; far: as many
// characters for an app of the topic's own categories). Then too its title needs one of about.title (none: any title) and
// names nothing of about.not, its category is one of about.genres (none: any), and neither text has a word of about.veto.
//   about.first: words of a wider kind of app ("movies", "live TV"): where every text that names either names them before the
//   topic ("Discover movies, series, and short dramas"), the topic is one thing among many there and the app stays out;
//   about.word: all of this only while that word is a typed one;
//   about.named = { not, chars, games }: an app of another category whose title names the topic and something else, so that it
//   is not clear ("Short Drama & Video Player", a tool), is kept when its title names nothing of named.not and the short
//   description or the first `chars` (600) characters say what the topic is; games: also one of a game category, in a topic
//   without games, by its short description only.
// A chart or search row (no description yet) passes when its title does, without a topic word only when it comes from one of
// the topic's own lists (ctx.own): then its page is read and judged.
// words = { must, exclude }: the title words that the admin typed (a topic request, or "Edit topic" in the panel; kept apart
// from the hand-made rules, so a typed word can be taken out again): a title with one of `must` has a topic word, like one
// of rules.is; a title with one of `exclude` is dropped, also an app whose description is mostly about them. A topic needs
// rules.is or words.must.
//   rules.like = { "<typed word>": pattern }: what counts like that word while it is in `must` ("drama": short series, ...);
//   rules.both: the title needs a word of rules.is and a typed word (video-player: "video" and "player");
//   rules.clear true (a requested topic): the typed words are enough in every category, unless the title names something
//   that only borrows the word there (ELSEWHERE: ringtones, wallpapers, wishes, ...; not when the words are about it).
// Games: every topic leaves out Google Play's games, unless its rules say "games": true (arrow): such a topic takes
// games only, of any game category. rules.byId (arrow) = { id, min }: a title without a topic word ("Amaze GO!") is kept
// when the app's id names the topic (com.oakever.arrows) and its description does too, at least min times (default 2)
// and more often than an exclude group's words; a chart or search row (no description yet) is kept, so its page is read.
// Play descriptions are untrusted text: they are only counted with these patterns, never saved in data/ or shown
// on the page, and a verdict's "why" never quotes them (scripts/fixtures keeps the first 400 characters of the
// hand-labelled apps as test data only).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SPLIT, clean, nameSplitFor, wordsRx } from './words.mjs';

export { SPLIT, SPLIT_PARTS } from './words.mjs';
const RX = (s, f = 'i') => (s ? new RegExp(s, f) : null);
// (every hyphen as "-", also the one that keeps "mini-dramas" on one line)
const norm = (s) => String(s ?? '').normalize('NFC').replace(/[\u2010\u2011]/g, '-');
export const stripHtml = (s) =>
  norm(s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ');
const count = (rx, s) => (rx ? (s.match(new RegExp(rx.source, 'gi')) || []).length : 0);
// "FreeDrama" -> "Free Drama", "HDVideo" -> "HD Video"
export const apart = (s) => s.replace(/([\p{Ll}\d]|\p{Lu}(?=\p{Lu}))(\p{Lu}\p{Ll})/gu, '$1 $2');
// a title word (a topic with rules.apart: also inside a joined name) -> the match, else null
const find = (rx, s, T) => s.match(rx) || (T.apart ? apart(s).match(rx) : null);

// "track" of a topic: "daily" (also when missing) = in the daily crawling (collect.mjs, quick.mjs, discovery);
// "once" = looked at only on request (scripts/request.mjs, scripts/look.mjs; data in data/once/<id>.json): the daily
// and quick runs never search, chart, read app pages or count installs for it.
export const trackOf = (t) => (t?.track === 'once' ? 'once' : 'daily');
export const isDaily = (t) => trackOf(t) === 'daily';

// Switched-on topics (on: true) of the daily crawling, in page order. { once: true } also returns switched-on one-time
// ("track": "once") topics (the page build); { all: true } returns every topic file (dry runs).
export function loadTopics(root, { all = false, once = false } = {}) {
  const dir = path.join(root, 'topics');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (t.id !== f.replace(/\.json$/, '')) throw new Error(`topics/${f}: "id" must be "${f.replace(/\.json$/, '')}"`);
    if (!t.rules || !(t.rules.is || t.words?.must?.length)) throw new Error(`topics/${f}: rules.is (or words.must) is missing`);
    if (all || (t.on && (once || isDaily(t)))) out.push(t);
  }
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.id.localeCompare(b.id));
}

// Follow settings of a topic: config.json "defaults" overridden by the topic's own "follow".
export const followOf = (topic, cfg) => ({ ...(cfg?.defaults || {}), ...(topic?.follow || {}) });

// Apps that come preinstalled on many phones (the page's "pre" flag): Google's install count of such an app also grows
// with new phones, not only with people who chose it on Google Play (Google Photos: 5.0-5.3 million a day, Dec 2026).
// An app is preinstalled when it is in a topic file's "preinstalled" list (any topic) or config.json geo.preinstalled,
// or its id starts with one of config.json counts.preinstalledPrefixes (the phone makers' system apps) and it is not in
// counts.notPreinstalled (phone makers' apps people download from Google Play: Xiaomi Home, Nothing X, ...). Google's
// own apps count only by those lists (Google Photos, Calendar, Messages are; Authenticator, Tasks, PhotoScan are not).
// Returns (appId) => true / false.
export function preinstalledTest(cfg, topics = []) {
  const ids = new Set([...(cfg?.geo?.preinstalled || []), ...topics.flatMap((t) => (Array.isArray(t?.preinstalled) ? t.preinstalled : []))]);
  const not = new Set((cfg?.counts?.notPreinstalled || []).filter((x) => typeof x === 'string'));
  const any = (cfg?.counts?.preinstalledPrefixes || []).filter((p) => typeof p === 'string' && p);
  return (id) => typeof id === 'string' && (ids.has(id) || (!not.has(id) && any.some((p) => id.startsWith(p))));
}

// Fingerprints of a topic's settings (data/topics-state.json): h = rules and the follow sizes (verdicts depend on
// them), f = find (where the tracker looks). A change is noticed by the next run (scripts/discover.mjs syncTopics).
const hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 12);
export function topicKeys(topic, cfg) {
  const F = followOf(topic, cfg);
  const W = topic.words?.must?.length || topic.words?.exclude?.length ? [topic.words.must || [], topic.words.exclude || []] : null;
  return { h: hash([topic.rules, F.newDays ?? 30, F.minInstallsOld || 0, ...(W ? [W] : [])]), f: hash(topic.find) };
}

// Data of the gallery-only tracker (data/ignored.json, apps without "topics") must be moved first: the collector
// would otherwise drop every app and its history. Returns the problem, or null.
export function oldData(root, apps) {
  if (fs.existsSync(path.join(root, 'data/ignored.json'))) return 'data/ignored.json is still there';
  const rows = Object.values(apps || {});
  if (rows.length && !rows.some((a) => a?.topics)) return 'no app in data/apps.json has "topics"';
  return null;
}

// Words of apps in other categories that only borrow a topic's word ("Love Messages Wallpaper", "Alarm Ringtones"):
// rules.clear true. A typed word that is about one of them takes it out of the list (topicWords below).
const ELSEWHERE = [
  'wallpaper', 'ringtone', 'sticker', 'quote', 'wish', 'greeting', 'shayari', 'status', 'prank', 'fake', 'simulat', 'joke', 'funny',
  'guide', 'tips', 'tricks', 'keyboard', 'theme', 'launcher', 'icon pack', 'coloring', 'colouring', 'horoscope', 'bible', 'prayer',
];

// The typed words of a topic (its "words") as patterns: { must, exclude, like: patterns of rules.like for typed words }.
function topicWords(topic) {
  const ws = (l) => (Array.isArray(l) ? l.map(clean).filter(Boolean) : []);
  const must = ws(topic.words?.must);
  const exclude = ws(topic.words?.exclude);
  const like = Object.fromEntries(Object.entries(topic.rules.like || {}).map(([k, v]) => [clean(k).toLowerCase(), v]));
  return { must, exclude, like: must.map((w) => like[w.toLowerCase()]).filter(Boolean) };
}

// rules.about, compiled (see the top)
const aboutOf = (a) => ({
  yes: RX(a.yes),
  not: RX(a.not),
  first: RX(a.first),
  title: RX(a.title),
  veto: RX(a.veto),
  genres: a.genres ? new Set(a.genres) : null,
  chars: a.chars ?? 200,
  far: a.far ?? a.chars ?? 200,
  named: a.named ? { not: RX(a.named.not), chars: a.named.chars ?? 600, games: a.named.games === true } : null,
});

export function compile(topic) {
  const r = topic.rules;
  const hybrids = r.hybrids === 'drop' ? 'drop' : 'keep';
  const W = topicWords(topic);
  const typed = [W.must.length ? wordsRx(W.must) : '', ...W.like].filter(Boolean).join('|');
  const is = (r.both ? [r.is] : [r.is, typed]).filter(Boolean).join('|');
  const no = W.exclude.length ? wordsRx(W.exclude) : '';
  const lower = W.must.map((w) => w.toLowerCase());
  const elsewhere = ELSEWHERE.filter((x) => !lower.some((w) => w.includes(x) || x.includes(w)));
  return {
    id: topic.id,
    games: r.games === undefined ? false : r.games, // null: apps and games (scripts/requests.mjs mostlyGames)
    apart: r.apart === true,
    genres: r.genres ? new Set(r.genres) : null,
    split: RX(r.nameSplit || (W.must.length && nameSplitFor(lower)) || SPLIT, 'gi'),
    is: RX(is),
    isName: RX(r.isName),
    isSoft: RX(r.isSoft),
    not: [
      ...Object.entries(r.not || {}).map(([g, v]) => ({ g, name: RX(v.name), title: RX(v.title), lead: RX(v.lead) })),
      ...(no ? [{ g: 'excluded', name: null, title: RX(no), lead: RX(no) }] : []),
    ],
    yes: RX(r.lead?.yes || is),
    leadChars: r.lead?.chars || 400,
    vetoMin: r.lead?.vetoMin ?? 4,
    vetoRatio: r.lead?.vetoRatio ?? 2,
    margin: r.lead?.margin ?? 0,
    brandDescriptor: Boolean(r.brandDescriptor),
    softRank: r.softRescue?.maxRank ?? 10,
    // "drop": apps whose tagline names one of these groups (a gallery with a vault feature) are dropped
    hybrids,
    hybridGroups: new Set(r.hybridGroups || ['vault']),
    allow: new Set(r.allow || []),
    block: new Set(r.block || []),
    all: [...(r.all || []), ...(r.both && typed ? [typed] : [])].map((x) => RX(x)),
    soft: r.soft
      ? { title: RX(r.soft.title), genres: r.soft.genres ? new Set(r.soft.genres) : null, not: RX(r.soft.not), yes: RX(r.soft.yes), other: RX(r.soft.other), min: r.soft.min ?? 2 }
      : null,
    byId: r.byId?.id ? { id: RX(r.byId.id), min: r.byId.min ?? 2 } : null,
    clear: r.clear
      ? {
          is: RX(r.clear.is ? [r.clear.is, wordsRx(W.must.filter((w) => !(r.clear.for || []).includes(w.toLowerCase())))].filter(Boolean).join('|') : is),
          not: RX(r.clear === true ? elsewhere.map((w) => `\\b${w}`).join('|') : r.clear.not),
        }
      : null,
    // about.word: only while the admin's title words have it
    about: r.about?.yes && (!r.about.word || lower.includes(r.about.word)) ? aboutOf(r.about) : null,
    first: topic.first ? { is: RX(topic.first.is), not: RX(topic.first.not), genres: topic.first.genres ? new Set(topic.first.genres) : null } : null,
  };
}

// Google Play's game categories: name -> chart category id. A chart or search row carries only the name, an app page also the
// id. "Sports" is an app category too: a row can't tell them apart, the app page does.
export const GAMES = {
  Action: 'GAME_ACTION',
  Adventure: 'GAME_ADVENTURE',
  Arcade: 'GAME_ARCADE',
  Board: 'GAME_BOARD',
  Card: 'GAME_CARD',
  Casino: 'GAME_CASINO',
  Casual: 'GAME_CASUAL',
  Educational: 'GAME_EDUCATIONAL',
  Music: 'GAME_MUSIC',
  Puzzle: 'GAME_PUZZLE',
  Racing: 'GAME_RACING',
  'Role Playing': 'GAME_ROLE_PLAYING',
  Simulation: 'GAME_SIMULATION',
  Sports: 'GAME_SPORTS',
  Strategy: 'GAME_STRATEGY',
  Trivia: 'GAME_TRIVIA',
  Word: 'GAME_WORD',
};
// true = a game, false = an app, null = not known (a row without a category).
export const isGame = (app) => (app?.genreId ? String(app.genreId).startsWith('GAME') : app?.genre ? Object.hasOwn(GAMES, app.genre) : null);

// Order in the topic's list (topic file "first", see the top): true = one of the topic's main apps (always, for a topic
// without "first"), false = an app that only has the topic as an extra ("Video Downloader & Player").
export function isFirst(T, title, genre = null) {
  const F = T.first;
  const t = norm(title);
  return !F || !!F.is?.test(t) || (!F.not?.test(t) && (!F.genres || !genre || F.genres.has(genre)));
}

// app: { appId, title, genre, genreId, summary, description } (Play app page), or an apps.json row ({ t, genre }).
// ctx.coreRank: best position of the app in the topic's core searches (any country), or null.
// ctx.member: the app is already in the topic. A title without a topic word then stays up to twice the
// softRescue.maxRank, so an app around rank 10 does not leave and come back with every small move.
// ctx.own: the row comes from one of the topic's own lists (its searches, similar apps of its apps), for rules.about.
// Returns { keep, why, fl, cls } (+ hard: true for a block-list drop, which removes a followed app at once; + none: true when
// the name only says nothing of the topic, and nothing that the topic leaves out: the app can have another name in another
// country, discover.mjs namesElsewhere).
export function classify(app, T, ctx = {}) {
  const out = (keep, cls, why, fl = [], extra) => ({ keep, cls, why, fl, ...extra });
  const id = app.appId ?? app.id;
  if (T.block.has(id)) return out(false, 'DROP-other', 'blocked by id', [], { hard: true });
  if (T.allow.has(id)) return out(true, 'KEEP', 'allowed by id');
  // (a row names only the category: "Sports" can be an app too)
  const game = isGame(app);
  const title = norm(app.title ?? app.t).trim();
  if (T.games ? game === false : T.games === false && game && (app.genreId || app.genre !== 'Sports')) {
    return (T.games === false && namedVerdict(app, title, T, out)) || out(false, 'DROP-other', T.games ? 'not a game' : 'game');
  }
  // 1. hard words anywhere in the title (calculator vault, app lock, wallpaper, period tracker, ...)
  for (const n of T.not) if (n.title && find(n.title, title, T)) return out(false, `DROP-${n.g}`, `title: "${find(n.title, title, T)[0]}"`);
  // another category: only a clear title, or an app that says it in its description (rules.clear, rules.about; a title that
  // names the topic: about.named where the topic has it)
  if (T.genres && app.genre && !T.genres.has(app.genre) && !(T.clear && find(T.clear.is, title, T) && !(T.clear.not && find(T.clear.not, title, T)))) {
    const named = T.about?.named && find(T.is, title, T);
    return (named ? namedVerdict(app, title, T, out) : aboutVerdict(app, title, T, ctx, out)) || out(false, 'DROP-other', `genre ${app.genre}`, [], find(T.is, title, T) ? {} : { none: true });
  }
  for (const a of T.all) if (!a.test(title)) return out(false, 'DROP-other', `title without "${a.source}"`, [], { none: true });
  const segs = title.split(T.split).map((s) => (s || '').trim()).filter(Boolean);
  let idx = segs.findIndex((s) => find(T.is, s, T));
  if (idx > 0 && T.isName && T.isName.test(segs[0])) idx = 0;
  // brandDescriptor (pdf): a one-word brand with the topic word glued in ("PDFelement", "iLovePDF", "UPDF") says
  // nothing about what the app does, so the next part ("PDF Editor & Scan") is part of the identity.
  if (T.brandDescriptor && idx >= 0 && idx + 1 < segs.length && !/\s/.test(segs[idx])) idx++;
  const identity = idx >= 0 ? segs.slice(0, idx + 1).join(' ') : title;
  const tagline = idx >= 0 ? segs.slice(idx + 1).join(' ') : '';
  // 2. the identity names something else ("Gallery Vault", "Photo Lock App", "Sponge Gallery Cleaner", "WPS Office PDF")
  for (const n of T.not) {
    if (n.name && n.name.test(identity)) return out(false, `DROP-${n.g}`, `identity "${identity}": "${identity.match(n.name)[0]}"`);
  }
  // 3. start of the Play description: topic words against each exclude group
  const lead = `${stripHtml(app.summary)} ${stripHtml(app.description ?? app.desc).slice(0, T.leadChars)}`;
  const hasLead = lead.trim().length > 20;
  const yes = count(T.yes, lead);
  const score = Object.fromEntries(T.not.map((n) => [n.g, count(n.lead, lead)]));
  const [topG, topS] = Object.entries(score).sort((a, b) => b[1] - a[1])[0] || ['', 0];
  const oneSided = hasLead && topS >= T.vetoMin && topS >= T.vetoRatio * Math.max(1, yes);
  if (idx < 0 && T.soft && T.soft.title.test(title)) return softVerdict(app, title, lead, hasLead, T.soft, out);
  if (idx < 0 && T.byId?.id.test(String(id ?? ''))) {
    if (!hasLead) return out(true, 'KEEP', 'the app id names the topic (description not checked)', ['unchecked', 'by-id']);
    const n = count(T.is, `${stripHtml(app.summary)} ${stripHtml(app.description ?? app.desc)}`);
    if (oneSided) return out(false, `DROP-${topG}`, `no topic word; description is about ${topG} (${topS} vs ${yes})`);
    if (n < T.byId.min) return out(false, 'DROP-other', `no topic word; only the app id names the topic (${n} in the description)`, [], { none: true });
    return out(true, 'KEEP', `no topic word, but the app id and the description name the topic (${n})`, ['by-id']);
  }
  if (idx < 0) {
    const told = aboutVerdict(app, title, T, ctx, out);
    if (told) return told;
    if (!T.isSoft || !T.isSoft.test(title)) return out(false, 'DROP-other', 'no topic word in the title', [], { none: true });
    const r = ctx.coreRank;
    if (r == null || r > (ctx.member ? 2 * T.softRank : T.softRank)) return out(false, 'DROP-other', `no topic word; core search rank ${r ?? '-'}`, [], { none: true });
    if (hasLead && topS > yes) return out(false, `DROP-${topG}`, `no topic word; description is about ${topG} (${topS} vs ${yes})`);
    return out(true, 'KEEP', `no topic word, but core search rank ${r}`, ['by-rank']);
  }
  const tagHits = T.not.filter((n) => n.name && n.name.test(tagline)).map((n) => n.g);
  if (!tagHits.length) {
    if (oneSided) return out(false, `DROP-${topG}`, `description is about ${topG} (${topS} vs ${yes})`);
    return out(true, 'KEEP', `identity "${identity}"`, hasLead ? [] : ['unchecked']);
  }
  const also = tagHits.map((g) => `also-${g}`);
  // Hybrids switched off: a topic app whose tagline names a vault (or another listed group) is dropped.
  const hyb = T.hybrids === 'drop' ? tagHits.find((g) => T.hybridGroups.has(g)) : null;
  if (!hasLead) {
    if (hyb) return out(false, `DROP-${hyb}`, `identity "${identity}"; tagline mentions ${hyb} (hybrids are switched off)`);
    return out(true, 'KEEP', `identity "${identity}"; tagline mentions ${tagHits} (description not checked)`, ['unchecked', ...also]);
  }
  const s = Math.max(...tagHits.map((g) => score[g]));
  if (yes - s >= T.margin && !oneSided) {
    if (hyb) return out(false, `DROP-${hyb}`, `identity "${identity}"; tagline mentions ${hyb} (hybrids are switched off)`);
    return out(true, 'KEEP', `identity "${identity}"; tagline mentions ${tagHits}; description leads with the topic (${yes} vs ${s})`, also);
  }
  const g = oneSided ? topG : tagHits.find((x) => score[x] === s);
  return out(false, `DROP-${g}`, `tagline mentions ${tagHits}; description leads with ${g} (${Math.max(s, topS)} vs ${yes})`);
}

// What the app says about itself first: [short description, the first `chars` characters of the description]; null for a row
// whose page is not there.
function opening(app, chars) {
  const texts = [stripHtml(app.summary), stripHtml(app.description ?? app.desc)];
  return texts.join('\n').trim().length > 20 ? [texts[0], texts[1].slice(0, chars)] : null;
}

// rules.about (see the top): -> a "keep" verdict (a "drop" one by about.first), else null.
function aboutVerdict(app, title, T, ctx, out) {
  const A = T.about;
  if (!A || (A.genres && app.genre && !A.genres.has(app.genre)) || (A.title && !find(A.title, title, T)) || (A.not && find(A.not, title, T))) return null;
  const texts = opening(app, T.genres?.has(app.genre) ? A.far : A.chars);
  if (!texts) return ctx.own ? out(true, 'KEEP', 'no topic word (description not checked)', ['unchecked', 'by-text']) : null;
  if (!texts.some((s) => A.yes.test(s)) || (A.veto && texts.some((s) => A.veto.test(s)))) return null;
  const at = (rx, s) => s.match(rx)?.index ?? Infinity;
  const other = A.first && texts.every((s) => (!A.yes.test(s) && !A.first.test(s)) || at(A.first, s) < at(A.yes, s));
  if (other) return out(false, 'DROP-other', 'no topic word; the first lines of the description name other things before the topic');
  if (find(T.is, title, T)) return out(true, 'KEEP', NAMED, ['by-text', 'named']);
  return out(true, 'KEEP', 'no topic word, but the first lines of the description name the topic', ['by-text']);
}

// rules.about.named (see the top): -> a "keep" verdict, else null.
const NAMED = 'the title names the topic and something else; the first lines of the description name the topic too';
function namedVerdict(app, title, T, out) {
  const N = T.about?.named;
  const game = isGame(app) === true;
  if (!N || !find(T.is, title, T) || (N.not && find(N.not, title, T))) return null;
  if (game && (!N.games || T.not.some((n) => n.title && find(n.title, title, T)))) return null;
  const texts = opening(app, game ? 0 : N.chars);
  if (!texts) return out(true, 'KEEP', 'the title names the topic and something else (description not checked)', ['unchecked', 'by-text', 'named']);
  if (!texts.some((s) => T.about.yes.test(s)) || (T.about.veto && texts.some((s) => T.about.veto.test(s)))) return null;
  return out(true, 'KEEP', NAMED, ['by-text', 'named']);
}

// rules.soft (see the top): a title with a soft word only.
function softVerdict(app, title, lead, hasLead, S, out) {
  if (S.genres && app.genre && !S.genres.has(app.genre)) return out(false, 'DROP-other', `no topic word; genre ${app.genre}`);
  if (S.not && S.not.test(title)) return out(false, 'DROP-other', `no topic word; title: "${title.match(S.not)[0]}"`);
  if (!hasLead) return out(true, 'KEEP', 'soft title word (description not checked)', ['unchecked']);
  const y = count(S.yes, lead);
  const o = count(S.other, lead);
  if (y >= S.min && y > o) return out(true, 'KEEP', `soft title word; description is about the topic (${y} vs ${o})`);
  return out(false, 'DROP-other', `soft title word; description is about something else (${y} vs ${o})`);
}

// An app of a topic judged again without its page, by its title, category and size (the page's build, after the topic was
// changed; the next daily run reads the pages). fl: its flags; one that is in the topic by its description, its id or a core
// search rank only leaves for a title word that leaves apps out. follow: also the sizes (null: not checked).
export function stays({ id, t, genre, rel, inst, fl = [] }, T, follow = null, now = Date.now()) {
  if (follow && !followOk({ rel, inst }, follow, now)) return false;
  if (!T.allow.has(id) && !T.block.has(id) && fl.some((f) => f === 'by-text' || f === 'by-rank' || f === 'by-id')) {
    const title = norm(t).trim();
    return !T.not.some((n) => n.title && find(n.title, title, T));
  }
  return classify({ appId: id, title: t, genre }, T, { member: true }).keep;
}

// Cheap first check of a chart or search row (title and genre only, no app page): false = surely not this topic,
// so its app page is not fetched. A title with only soft words ("Photos") passes only with ctx.coreRank in the
// top softRescue.maxRank; ctx.appId lets allow/block lists decide.
export function prefilter(title, genre, T, ctx = {}) {
  return classify({ appId: ctx.appId, title, genre }, T, ctx).keep;
}

// Sticky membership, one step per DAILY verdict (quick passes only add apps, they never count drops; a daily re-run
// within 12 hours counts no drop either, unless the topic's rules changed: dailyStep):
//   prev = the app's current topics[id] entry (or undefined), v = classify() result.
// An app joins on one "keep"; it leaves only after `leaveAfterDrops` drop verdicts in a row (a block-list entry
// removes it at once). Returns the new entry, or null when the app is not (or no longer) in the topic.
// add = fields for an app that joins now: { fd: time found (ms), via: [...how it was found], base: true/false }
export function memberStep(prev, v, { leaveAfterDrops = 3, now = Date.now(), add = {} } = {}) {
  if (v.keep) {
    return { why: v.why, fl: v.fl || [], fd: prev?.fd ?? add.fd ?? now, via: prev?.via ?? add.via ?? [], base: prev?.base ?? add.base ?? false, drops: 0 };
  }
  if (!prev || v.hard) return null;
  const drops = (prev.drops || 0) + 1;
  return drops >= leaveAfterDrops ? null : { ...prev, drops };
}

// The step of one daily run (scripts/collect.mjs). rerun: it replaces the data of the same day and counts no drop.
// changed: the topic's rules changed after the latest daily data, so an app that they leave out goes at once, also in a rerun.
export function dailyStep(prev, v, { rerun = false, changed = false, leaveAfterDrops = 3, ...o } = {}) {
  if (rerun && !changed && prev && !v.keep && !v.hard) return prev;
  return memberStep(prev, v, { ...o, leaveAfterDrops: changed ? 1 : leaveAfterDrops });
}

// Released within the topic's newDays (rel = YYYY-MM-DD or ms). Apps without a release date count as old.
export function isNewRel(rel, follow, now = Date.now()) {
  const relT = typeof rel === 'number' ? rel : Date.parse(rel || '');
  return !Number.isNaN(relT) && now - relT <= (follow?.newDays ?? 30) * 864e5;
}

// Follow rule of a topic: new apps (released within newDays) of any size; older apps from minInstallsOld installs.
// It is checked at every daily run, so a small new app leaves the topic once it is older than newDays.
// rel = release date (YYYY-MM-DD or ms), inst = total installs.
export function followOk({ rel, inst }, follow, now = Date.now()) {
  return isNewRel(rel, follow, now) || (inst || 0) >= (follow.minInstallsOld || 0);
}

// Main apps: at least 100,000 installs, or released in the last 60 days with at least 1,000. The others ("small", "s": 1, in
// data/apps-small.json) are found, judged, counted and shown like them, but there are many thousands of them: the tracker keeps
// no store-listing history and no review languages for them (the page shows the live store listing).
export const MAIN_MIN = 100000;
export const MAIN_NEW = { days: 60, min: 1000 };
export const isMain = ({ rel, inst }, now = Date.now()) => (inst || 0) >= MAIN_MIN || ((inst || 0) >= MAIN_NEW.min && isNewRel(rel, { newDays: MAIN_NEW.days }, now));
