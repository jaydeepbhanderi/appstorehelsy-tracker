// Topic requests from the page (pure parts; scripts/request.mjs runs them, .github/workflows/topic.yml starts it).
// The page is public and holds no secret: a request is a prefilled GitHub issue that the owner submits while logged in
// to GitHub. Issue title "[tracker] <Action>: <Topic name>", body: one line for the owner, then a code block with the
// info string "tracker" holding "key: value" lines:
//   action:  add | edit | refresh | daily-on | daily-off | remove
//   topic:   topic id (required except for add; for add the page proposes one and slug() may correct it)
//   name:    display name (add, edit; 2-40 characters)
//   search:  Google Play search terms, separated by ; or , (add: 1-8 terms of 2-40 characters; edit: up to 30)
//   must:    words an app's title must contain (one of them; optional; at most 10)
//   exclude: words that leave an app out (optional; at most 15)
//   min:     installs that an app released more than 30 days ago needs (add, edit; default 0: apps of any size)
//   track:   once | daily (add; default once)
//   ref:     the page's own mark of the request (6-20 letters a-z and digits, optional): the tracker writes it with the
//            result into requests.json on Bunny, so the page can tell which of its waiting requests was not done
// edit: a key that is missing stays as it is; an empty "must" or "exclude" takes those words away.
// Unknown keys are ignored. Every value is untrusted text: control characters are stripped, only letters, marks,
// digits, spaces and a few punctuation marks are accepted, and rules are built only from escaped words (no regex syntax
// from the request, so no ReDoS).
import crypto from 'node:crypto';
import { isFixedSearch, searchJobs } from './discover.mjs';
import { listingCfg } from './listing.mjs';
import { GAMES, compile, isDaily, isGame, prefilter } from './topics.mjs';
import { clean, wordsRx } from './words.mjs';

export { clean, escRx, nameSplitFor, wordRx, wordsRx } from './words.mjs';

export const ACTIONS = { add: 'New topic', edit: 'Edit topic', refresh: 'Refresh', 'daily-on': 'Track daily', 'daily-off': 'Stop daily', remove: 'Remove' };
const BY_TITLE = Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [v.toLowerCase(), k]));
export const LIMITS = { body: 6000, title: 200, name: [2, 40], word: [2, 40], search: [1, 8], terms: 30, must: 10, exclude: 15, topics: 30, min: 1e9 };
const KEYS = ['action', 'topic', 'name', 'search', 'must', 'exclude', 'min', 'track', 'ref'];
const REF = /^[a-z0-9]{6,20}$/;
// Characters a name, search term or word may have.
const OK_TEXT = /^[\p{L}\p{M}\p{N} &'’.+\-/:!?()]+$/u;
const len = (s) => [...s].length;
export const TOPIC_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const bad = (why) => ({ ok: false, why });

// Issue title + body -> { ok, req } or { ok: false, why } (why: plain English for the answer on the issue).
export function parseIssue(title, body) {
  const t = clean(title);
  if (len(t) > LIMITS.title) return bad('The issue title is too long.');
  const m = /^\[tracker\]\s*([a-z ]+?)\s*:\s*(.*)$/i.exec(t);
  const titleAction = m ? BY_TITLE[m[1].toLowerCase()] : null;
  if (!titleAction) return bad(`The issue title must start with "[tracker] <action>:", the action being one of ${Object.values(ACTIONS).map((a) => `"${a}"`).join(', ')}.`);
  const b = String(body ?? '');
  if (b.length > LIMITS.body) return bad('The request is too long.');
  const blocks = [...b.matchAll(/(^|\n)[ \t]*```[ \t]*tracker[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g)];
  if (!blocks.length) return bad('The request block (```tracker ... ```) is missing from the issue.');
  if (blocks.length > 1) return bad('The issue has more than one request block.');
  const fields = {};
  for (const line of blocks[0][2].split(/\r?\n/)) {
    const kv = /^\s*([A-Za-z-]+)\s*:(.*)$/.exec(line);
    if (!kv) continue;
    const k = kv[1].toLowerCase();
    if (!KEYS.includes(k)) continue;
    if (k in fields) return bad(`"${k}" appears twice in the request.`);
    fields[k] = kv[2];
  }
  const r = parseFields(fields);
  if (r.ok && r.req.action !== titleAction) return bad(`The title says "${ACTIONS[titleAction]}" but the request says "${r.req.action}".`);
  return r;
}

// The page's mark of a request ("ref: ..." in its block), also from a request that is refused; null without one.
export function refOf(body) {
  const b = String(body ?? '').slice(0, LIMITS.body);
  const m = /(^|\n)[ \t]*```[ \t]*tracker[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/.exec(b);
  const v = m && /^[ \t]*ref[ \t]*:[ \t]*([a-z0-9]{6,20})[ \t]*\r?$/im.exec(m[2]);
  return v ? v[1].toLowerCase() : null;
}

const list = (s) =>
  String(s ?? '')
    .split(/[;,\n]/)
    .map(clean)
    .filter(Boolean);
function words(raw, label, max, min = 0) {
  const out = [];
  const have = new Set();
  for (const w of list(raw)) {
    if (len(w) < LIMITS.word[0] || len(w) > LIMITS.word[1]) return { why: `Each ${label} must be ${LIMITS.word[0]}-${LIMITS.word[1]} characters ("${short(w)}").` };
    if (!OK_TEXT.test(w)) return { why: `${cap(label)} "${short(w)}" has characters that are not allowed (use letters, numbers, spaces and & ' . + - / : ! ? ( )).` };
    const k = w.toLowerCase();
    if (!have.has(k)) {
      have.add(k);
      out.push(w);
    }
  }
  if (out.length > max) return { why: `At most ${max} ${label}s.` };
  if (out.length < min) return { why: `Give at least ${min} ${label}.` };
  return { list: out };
}
const short = (s) => (len(s) > 40 ? [...s].slice(0, 37).join('') + '...' : s).replace(/[^\p{L}\p{M}\p{N} &'’.+\-/:!?()]/gu, '?');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// One field of a topic's details -> { v } or { why }.
const FIELD = {
  name(raw) {
    const name = clean(raw);
    if (len(name) < LIMITS.name[0] || len(name) > LIMITS.name[1]) return { why: `The topic name must be ${LIMITS.name[0]}-${LIMITS.name[1]} characters.` };
    if (!OK_TEXT.test(name)) return { why: "The topic name has characters that are not allowed (use letters, numbers, spaces and & ' . + - / : ! ? ( ))." };
    return { v: name };
  },
  search: (raw, max = LIMITS.search[1]) => listOf(words(raw, 'search term', max, LIMITS.search[0])),
  must: (raw) => listOf(words(raw, 'must word', LIMITS.must)),
  exclude: (raw) => listOf(words(raw, 'exclude word', LIMITS.exclude)),
  min(raw) {
    const s = clean(raw).replace(/[ ,.]/g, '') || '0';
    return /^\d{1,10}$/.test(s) && Number(s) <= LIMITS.min ? { v: Number(s) } : { why: 'The smallest number of installs must be a number (0: apps of any size).' };
  },
};
const listOf = (r) => (r.why ? r : { v: r.list });

// Fields (from the issue block or the workflow_dispatch inputs) -> { ok, req: { action, topic, name, search, must,
// exclude, min, track } } or { ok: false, why }. edit: only the fields that were given.
export function parseFields(f = {}) {
  const action = clean(f.action).toLowerCase();
  if (!Object.hasOwn(ACTIONS, action)) return bad(`Unknown action "${short(clean(f.action))}". Use one of: ${Object.keys(ACTIONS).join(', ')}.`);
  const topic = clean(f.topic).toLowerCase();
  // ref: optional; a broken one is left out (it only links the result to the page's waiting request)
  const ref = REF.test(clean(f.ref).toLowerCase()) ? { ref: clean(f.ref).toLowerCase() } : {};
  if (action !== 'add') {
    if (!topic) return bad('The request names no topic.');
    if (!TOPIC_ID.test(topic)) return bad(`"${short(topic)}" is not a topic id.`);
    if (action !== 'edit') return { ok: true, req: { action, topic, ...ref } };
    const req = { action, topic };
    for (const k of Object.keys(FIELD)) {
      if (f[k] === undefined) continue;
      const r = k === 'search' ? FIELD.search(f.search, LIMITS.terms) : FIELD[k](f[k]);
      if (r.why) return bad(r.why);
      req[k] = r.v;
    }
    if (Object.keys(req).length < 3) return bad('The request changes nothing.');
    return { ok: true, req: { ...req, ...ref } };
  }
  const v = {};
  for (const k of Object.keys(FIELD)) {
    const r = FIELD[k](f[k]);
    if (r.why) return bad(r.why);
    v[k] = r.v;
  }
  const track = clean(f.track).toLowerCase() || 'once';
  if (!['once', 'daily'].includes(track)) return bad('"track" must be "once" or "daily".');
  if (topic && !/^[a-z0-9-]{1,60}$/.test(topic)) return bad(`"${short(topic)}" is not a topic id.`);
  return { ok: true, req: { action, topic: topic || null, ...v, track, ...ref } };
}

// Topic id from a name: lowercase a-z, 0-9 and "-", at most 30 characters. Names without Latin letters get
// "topic-" + a short hash. Ids the page uses as links (#top, #new, #market, ...) get "-topic".
const RESERVED = new Set(['top', 'new', 'mine', 'hot', 'stable', 'app', 'all', 'once', 'daily', 'market', 'search', 'ads']);
export function slug(s) {
  const base = String(s ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
  if (base.length < 2) return `topic-${crypto.createHash('sha1').update(clean(s)).digest('hex').slice(0, 6)}`;
  return RESERVED.has(base) ? `${base}-topic` : base;
}

// ---- Rules from words (scripts/words.mjs: escaped, the request's words are never regex syntax)

// Generic words that say nothing about a topic (left out when the must words come from the search terms).
const STOP = new Set(
  'app apps free best new pro for android the and of a an to in on with my your top online offline simple lite hd fast easy smart mobile phone plus premium tool tools download latest update official 2024 2025 2026 2027 2028'.split(' ')
);
// Must words when the request gave none: the words that most search terms share ("file manager; file explorer" ->
// file); when every term is different, the terms themselves ("pdf reader; document viewer"). Shared words that always
// stand together in the terms make one phrase ("speed test; internet speed test" -> "speed test", not "speed" or "test"
// alone: "Hearing Test" is no speed test app); a shared word that also stands on its own in a term stays one word
// ("pdf reader; pdf viewer; document reader" -> pdf, reader).
const TOK = /[\p{L}\p{M}\p{N}+]+/gu;
const tokensOf = (s) => [...s.matchAll(TOK)].map((m) => ({ w: m[0], i: m.index, e: m.index + m[0].length }));
const wordOk = (w) => len(w) >= 2 && !STOP.has(w) && !/^\d+$/.test(w);
export function mustFrom(terms) {
  const count = new Map();
  for (const t of terms) for (const w of new Set(tokensOf(clean(t).toLowerCase()).map((x) => x.w).filter(wordOk))) count.set(w, (count.get(w) || 0) + 1);
  const max = Math.max(0, ...count.values());
  if (max < 2) return terms.map((t) => clean(t).toLowerCase()).slice(0, LIMITS.must);
  const top = [...count].filter(([, n]) => n === max).map(([w]) => w);
  if (top.length < 2) return top;
  const tied = new Set(top);
  const alone = new Set();
  const phrases = [];
  for (const t of terms) {
    const s = clean(t).toLowerCase();
    let run = [];
    const flush = () => {
      // a run of tied words (small words like "to" may sit between them), joined by a space, "-" or " & "
      while (run.length && !tied.has(run[0].w)) run.shift();
      while (run.length && !tied.has(run.at(-1).w)) run.pop();
      const ws = run.filter((x) => tied.has(x.w));
      if (ws.length >= 2) phrases.push({ p: run.map((x, i) => (i ? (x.amp ? ' & ' : ' ') : '') + x.w).join(''), ws: ws.map((x) => x.w) });
      else ws.forEach((x) => alone.add(x.w));
      run = [];
    };
    for (const x of tokensOf(s)) {
      if (!tied.has(x.w) && !STOP.has(x.w)) {
        flush();
        continue;
      }
      const gap = run.length ? s.slice(run.at(-1).e, x.i) : '';
      if (run.length && !/^(?:[ -]?| & )$/.test(gap)) flush();
      run.push({ ...x, amp: run.length > 0 && gap === ' & ' });
    }
    flush();
  }
  const out = [...top.filter((w) => alone.has(w)), ...new Set(phrases.filter((x) => !x.ws.some((w) => alone.has(w))).map((x) => x.p))];
  return out.slice(0, LIMITS.must);
}

// Topics of games. "arrow game" is what people type, but the games are called "Arrows" or "Arrow Puzzle", and Google Play's
// category already says that they are games: the word "game" is taken out of the title words (gameBase), and the topic
// then takes games only (rules.games). It is a topic of games when most apps of the first searches with the other words in
// their name are games (mostlyGames): "arrow game" is, "game booster" is not (it stays as typed).
const GAME_WORD = /^(?:games?|gaming)$/;
export const hasGameWord = (w) => clean(w).toLowerCase().split(' ').some((x) => GAME_WORD.test(x));
// "arrow game" -> "arrow", "games for kids" -> "kids"; a phrase of nothing else ("free games") stays as it is.
export function gameBase(w) {
  const t = clean(w).toLowerCase();
  if (!hasGameWord(t)) return t;
  const left = t.split(' ').filter((x) => !GAME_WORD.test(x));
  while (left.length && STOP.has(left[0])) left.shift();
  while (left.length && STOP.has(left.at(-1))) left.pop();
  const b = left.join(' ');
  return len(b) >= LIMITS.word[0] ? b : t;
}
// rows: search rows; part: rulesOf() of the words without "game"; asked: "game" was typed. "Sports" is the name of an app
// and of a game category: it counts as games only when games were asked for.
export function mostlyGames(rows, part, asked = false) {
  const T = compile({ id: 'x', words: part.words, rules: { ...part.rules, games: null, genres: null } });
  const seen = new Set();
  let g = 0;
  let a = 0;
  let s = 0;
  for (const r of rows) {
    if (!r?.appId || seen.has(r.appId) || (r.lang || 'en') !== 'en' || !r.genre) continue;
    seen.add(r.appId);
    if (!prefilter(r.title, r.genre, T, { appId: r.appId })) continue;
    if (r.genre === 'Sports') s++;
    else if (isGame({ genre: r.genre })) g++;
    else a++;
  }
  return asked ? g + s > 0 && g + s >= a : g > a + s;
}
// rules.byId for title words of Latin letters and digits: the app's id has them ("com.oakever.arrows", "water.sort"), and
// its description names them twice or more. null for other words.
export function idRuleOf(ws) {
  const ok = ws.map((w) => clean(w).toLowerCase()).filter((w) => /^[a-z][a-z0-9]*(?: [a-z0-9]+)*$/.test(w) && w.length >= 4);
  return ok.length ? { id: `(?:^|[^a-z])(?:${ok.map((w) => w.split(' ').join('[^a-z0-9]?')).join('|')})`, min: 2 } : null;
}

// Google Play genre names -> chart category ids (Top Free charts).
export const CATS = {
  'Art & Design': 'ART_AND_DESIGN',
  'Auto & Vehicles': 'AUTO_AND_VEHICLES',
  Beauty: 'BEAUTY',
  'Books & Reference': 'BOOKS_AND_REFERENCE',
  Business: 'BUSINESS',
  Comics: 'COMICS',
  Communication: 'COMMUNICATION',
  Dating: 'DATING',
  Education: 'EDUCATION',
  Entertainment: 'ENTERTAINMENT',
  Events: 'EVENTS',
  Finance: 'FINANCE',
  'Food & Drink': 'FOOD_AND_DRINK',
  'Health & Fitness': 'HEALTH_AND_FITNESS',
  'House & Home': 'HOUSE_AND_HOME',
  'Libraries & Demo': 'LIBRARIES_AND_DEMO',
  Lifestyle: 'LIFESTYLE',
  'Maps & Navigation': 'MAPS_AND_NAVIGATION',
  Medical: 'MEDICAL',
  'Music & Audio': 'MUSIC_AND_AUDIO',
  'News & Magazines': 'NEWS_AND_MAGAZINES',
  Parenting: 'PARENTING',
  Personalization: 'PERSONALIZATION',
  Photography: 'PHOTOGRAPHY',
  Productivity: 'PRODUCTIVITY',
  Shopping: 'SHOPPING',
  Social: 'SOCIAL',
  Sports: 'SPORTS',
  Tools: 'TOOLS',
  'Travel & Local': 'TRAVEL_AND_LOCAL',
  'Video Players & Editors': 'VIDEO_PLAYERS',
  Weather: 'WEATHER',
};

// Words and rules of a requested topic (no genre check yet), to spread into the topic. The words stay as typed
// (scripts/topics.mjs "words"): a title with a must word, also inside a joined name ("MyVault"), has a topic word; one
// with an exclude word is left out, also an app whose description is mostly about them.
export function rulesOf({ must, exclude, games = false, byId = null }) {
  return {
    words: { must, exclude },
    rules: { ...(games ? { games: true } : {}), genres: null, apart: true, ...(byId ? { byId } : {}), lead: { chars: 400, vetoMin: 4, vetoRatio: 2 }, not: {}, allow: [], block: [] },
  };
}

// Genres of the apps that the first searches return and that pass the title check (search rows of English pages); games only
// for a topic of games, else no games. part: rulesOf().
// Returns { genres: [...] for rules.genres, cats: [...] chart categories (at most 3), n: matching apps }.
export function pickGenres(rows, part) {
  const T = compile({ id: 'x', words: part.words, rules: { ...part.rules, genres: null } });
  const by = new Map();
  const seen = new Set();
  for (const r of rows) {
    if (!r?.appId || seen.has(r.appId) || (r.lang || 'en') !== 'en' || !r.genre) continue;
    seen.add(r.appId);
    if (!part.rules.games && r.genre !== 'Sports' && isGame({ genre: r.genre })) continue;
    if (!prefilter(r.title, r.genre, T, { appId: r.appId })) continue;
    by.set(r.genre, (by.get(r.genre) || 0) + 1);
  }
  const n = [...by.values()].reduce((s, x) => s + x, 0);
  const sorted = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  // a genre with at least 2 apps (or 5% of them) counts; small samples keep every genre
  const genres = sorted.filter(([, c], i) => i === 0 || n < 8 || c >= Math.max(2, 0.05 * n)).map(([g]) => g).slice(0, 8);
  // chart categories: genres with at least 15% of the apps (at least the biggest one), at most 3
  const ids = part.rules.games ? GAMES : CATS;
  const cats = sorted
    .filter(([g, c], i) => Object.hasOwn(ids, g) && (i === 0 || c >= 0.15 * n))
    .map(([g]) => ids[g])
    .slice(0, 3);
  return { genres, cats, n };
}

// Play suggestions worth searching too: they contain a must word, no exclude word, and are new. At most `max`.
export function pickSuggest(sugg, { search, must, exclude }, max = 4) {
  const yes = new RegExp(wordsRx(must), 'i');
  const no = exclude.length ? new RegExp(wordsRx(exclude), 'i') : null;
  const have = new Set(search.map((s) => s.toLowerCase()));
  const out = [];
  for (const raw of sugg || []) {
    const s = clean(raw);
    const k = s.toLowerCase();
    if (len(s) < LIMITS.word[0] || len(s) > LIMITS.word[1] || !OK_TEXT.test(s) || have.has(k)) continue;
    if (!yes.test(s) || no?.test(s)) continue;
    have.add(k);
    out.push(k);
    if (out.length >= max) break;
  }
  return out;
}

// The title words of a request and whether its topic is one of games (see mostlyGames): { must, games }. For games the
// words from the search terms lose a last "s" ("arrows" finds "Arrow Puzzle" too: a word is looked for at its start).
const stem = (w) => (/^[a-z0-9 ]*[a-z0-9]{3}[^s]s$/.test(w) ? w.slice(0, -1) : w);
export function wordsOf(req, rows) {
  const typed = req.must.length ? req.must : mustFrom(req.search);
  const base = [...new Set(req.must.length ? req.must.map(gameBase) : mustFrom(req.search.map((s) => stem(gameBase(s)))))];
  const asked = [req.name, ...req.search, ...req.must].some((w) => hasGameWord(w ?? ''));
  const games = mostlyGames(rows, rulesOf({ must: base, exclude: req.exclude }), asked);
  return { must: games ? base : typed, games };
}

// topics/<id>.json of a requested topic. req: parseFields().req; o: { id, order, rows (search rows for the genres),
// suggestions, issue, now }. Returns { topic, n (apps the first searches found with a must word) }.
export function makeTopic(req, { id, order = 99, rows = [], suggestions = [], issue = null, now = Date.now() }) {
  const { must, games } = wordsOf(req, rows);
  const exclude = req.exclude;
  // games whose name has none of the words, but whose app id and description do (not when the owner gave the title words)
  const byId = games && !req.must.length ? idRuleOf(must) : null;
  const part = rulesOf({ must, exclude, games, byId });
  const g = pickGenres(rows, part);
  // a topic of games has many names for the same game: more of Google's suggestions, also for the words without "game"
  const terms = [...new Set([...req.search.map((s) => s.toLowerCase()), ...(games ? req.search.map(gameBase) : [])])].slice(0, LIMITS.search[1]);
  const sugg = pickSuggest(suggestions, { search: terms, must, exclude }, games ? 8 : 4);
  // the genres are where most of these apps are (their charts are read too); a title with the words is enough in every
  // category, unless it only borrows the word there (topics.mjs rules.clear true). Games: the words decide.
  const genres = g.genres.length && !games ? g.genres : null;
  const rules = { ...part.rules, genres, ...(genres ? { clear: true } : {}) };
  if (!genres) delete rules.genres;
  const topic = {
    id,
    label: req.name,
    on: true,
    track: req.track,
    order,
    find: {
      seedTerms: [...terms, ...sugg],
      suggestFrom: terms.slice(0, 2),
      ...(games && gameBase(terms[0]) !== terms[0] ? { suggestWord: gameBase(terms[0]) } : {}),
      modifiers: false,
      local: [],
      rankTerm: terms[0],
      coreTerms: terms.slice(0, 2),
      quickTerms: terms.slice(0, 3),
      chartCategories: g.cats.length ? g.cats : [games ? 'GAME' : 'TOOLS'],
    },
    words: part.words,
    rules,
    follow: { newDays: 30, minInstallsOld: req.min ?? 0, risingMinDaily: 2000 },
    preinstalled: [],
    made: { by: 'request', issue: issue ?? null, at: now, search: req.search, must, exclude },
  };
  return { topic, n: g.n };
}

// ---- "Edit topic": the details of a topic that the admin sees and changes in the panel (Manage)

// The details as the form shows them (topics.json "edit"): name, search terms, title words, words that leave an app out and
// the installs an older app needs. own: the topic has hand-made title words besides (rules.is), so the typed ones may be
// empty; both: its titles need one of the typed words and a hand-made one; text: apps that say it in their description come in
// too (rules.about); local: how many searches in other languages.
export function editOf(topic) {
  const f = topic.find || {};
  return {
    name: String(topic.label ?? topic.id),
    search: f.seedTerms || [],
    must: topic.words?.must || [],
    exclude: topic.words?.exclude || [],
    min: topic.follow?.minInstallsOld || 0,
    ...(topic.rules?.is ? { own: 1 } : {}),
    ...(topic.rules?.both ? { both: 1 } : {}),
    ...(byText(topic) ? { text: 1 } : {}),
    ...(f.local?.length ? { local: f.local.length } : {}),
    ...(topic.made?.edited ? { at: topic.made.edited } : {}),
  };
}

const lc = (s) => clean(s).toLowerCase();
const byText = ({ rules, words }) => Boolean(rules?.about?.yes && (!rules.about.word || (words?.must || []).map(lc).includes(rules.about.word)));
const same = (a, b) => JSON.stringify((a || []).map(lc)) === JSON.stringify((b || []).map(lc));
// A topic with the request's changes (parseFields of "edit"): { topic, changed: [the details that changed: name, search,
// must, exclude, min] }. Hand-made parts (rules, searches in other languages, chart categories) stay. The terms with a
// job of their own (rank, core and quick searches, suggestions) stay when they are still in the list or were never part of
// it; the first terms take the place of the others. No title words at all: they come from the search terms, as for a new
// topic.
export function editTopic(topic, req, now = Date.now()) {
  const t = structuredClone(topic);
  const was = editOf(topic);
  const changed = [];
  if (req.name !== undefined && req.name !== was.name) {
    t.label = req.name;
    changed.push('name');
  }
  if (req.search && !same(req.search, was.search)) {
    const seeds = [...new Set(req.search.map(lc))];
    const f = t.find;
    const now_ = new Set(seeds);
    const before = new Set(was.search.map(lc));
    const stays = (w) => now_.has(lc(w)) || !before.has(lc(w));
    const some = (l, n) => {
      const k = (l || []).filter(stays);
      return k.length ? k : seeds.slice(0, n);
    };
    const rank = f.rankTerm && stays(f.rankTerm) ? f.rankTerm : seeds[0];
    Object.assign(f, { seedTerms: seeds, suggestFrom: some(f.suggestFrom, 2), rankTerm: rank, coreTerms: some(f.coreTerms, 2), quickTerms: some(f.quickTerms, 3) });
    if (f.suggestWord && rank !== topic.find.rankTerm) f.suggestWord = gameBase(rank);
    changed.push('search');
  }
  let must = req.must ?? was.must;
  if (!must.length && (!topic.rules?.is || topic.rules.both)) must = mustFrom(t.find.seedTerms);
  if (t.rules.games) must = [...new Set(must.map(gameBase))];
  const exclude = req.exclude ?? was.exclude;
  if (!same(must, was.must)) changed.push('must');
  if (!same(exclude, was.exclude)) changed.push('exclude');
  if (changed.includes('must') || changed.includes('exclude')) t.words = { must, exclude };
  if (req.min !== undefined && req.min !== was.min) {
    t.follow = { ...t.follow, minInstallsOld: req.min };
    changed.push('min');
  }
  if (changed.length) t.made = { ...t.made, edited: now };
  return { topic: t, changed };
}

// What a topic holds, in plain words (the page's "about" text): the hand-written text of the topic file, or its words; then
// the words that leave an app out and the size of its older apps, always as they are now.
export function aboutOf(topic) {
  const what = topic.rules?.games ? 'Games' : 'Apps';
  const q = (ws) => ws.map((w) => `"${w}"`).join(', ');
  const { must, exclude, min, text } = editOf(topic);
  const n = topic.follow?.newDays ?? 30;
  return [
    topic.about || `${what} with ${q(must)} in their name${topic.rules?.byId ? ', or in their app id and description' : ''}${text ? ', and apps whose description says it in its first lines' : ''}.`,
    exclude.length ? `Not included: ${what.toLowerCase()} with ${q(exclude)} in their name.` : '',
    min ? `${what} older than ${n} days only from ${min.toLocaleString('en-US')} installs.` : `${what} of any size.`,
  ].filter(Boolean).join(' ');
}

// The text of a topic file: JSON with a list of words or searches on one line, a long one on several.
export function topicText(topic, { one = 170, wrap = 152 } = {}) {
  const flat = (x) => !x || typeof x !== 'object';
  const inline = (x) => (Array.isArray(x) ? `[${x.map(inline).join(', ')}]` : JSON.stringify(x));
  const show = (x, pad) => {
    const in_ = `${pad}  `;
    if (flat(x)) return JSON.stringify(x);
    if (!Array.isArray(x)) {
      const l = Object.entries(x).filter(([, y]) => y !== undefined).map(([k, y]) => `${in_}${JSON.stringify(k)}: ${show(y, in_)}`);
      return l.length ? `{\n${l.join(',\n')}\n${pad}}` : '{}';
    }
    if (!x.every((y) => flat(y) || (Array.isArray(y) && y.every(flat)))) return `[\n${x.map((y) => in_ + show(y, in_)).join(',\n')}\n${pad}]`;
    if (inline(x).length <= one) return inline(x);
    const lines = [''];
    for (const y of x.map(inline)) {
      const l = lines.at(-1);
      if (l && l.length + y.length + 2 > wrap) lines.push(y);
      else lines[lines.length - 1] = l ? `${l}, ${y}` : y;
    }
    return `[\n${lines.map((l) => in_ + l).join(',\n')}\n${pad}]`;
  };
  return `${show(topic, '')}\n`;
}

// "track" set in a topic file's text, keeping its layout (hand-written topic files); null when that is not safe.
export function setTrackText(text, track) {
  let out;
  if (/"track"\s*:\s*"[a-z]*"/.test(text)) out = text.replace(/"track"\s*:\s*"[a-z]*"/, `"track": "${track}"`);
  else out = text.replace(/("on"\s*:\s*(?:true|false)\s*,)/, `$1\n  "track": "${track}",`);
  try {
    const a = JSON.parse(text);
    const b = JSON.parse(out);
    if (b.track !== track) return null;
    delete a.track;
    delete b.track;
    return JSON.stringify(a) === JSON.stringify(b) ? out : null;
  } catch {
    return null;
  }
}

// Markdown-safe text for the answer on the issue (names and terms are already limited to safe characters).
export const md = (s) => String(s ?? '').replace(/[\\`*_[\]<>|~@#{}$]/g, '\\$&');

// Runs a day (.github/workflows/daily.yml): the full run at 22:17 and a quick pass every 3 hours from 01:17 (each is
// also the full run's backup: 04:17 after 12 hours without daily data, the others after 24).
export const QUICK_PASSES = 7;

// Rough extra GitHub minutes a day of one more daily topic: its searches (its own and the rotating ones once in searchRotateDays
// days, the quick and local ones in every quick pass too), the titles of its apps as searches (once in titleEveryDays days),
// the Top free, new-apps and movers charts of chart categories no other daily topic has, its app pages (candidates and members
// once a day; counts in the quick passes: apps with few daily installs, about three of four, in 2 of the 7, the others in all),
// and the store listing pages of its main apps (about a third; each app's page without a country and in each listing country,
// once in listing.everyDays to slowEveryDays days, on average in their middle).
// Seconds for each (many go in one request, scripts/batch.mjs): measured in the first full run of that kind, 28 Dec 2026 (8
// topics, 2,140 searches to their end in 14 minutes, 1,200 titles in 4, 19,942 app pages in 5, 20,000 listing pages in 7).
const SEC = { search: 0.4, title: 0.2, chart: 0.15, page: 0.015, listing: 0.02 };
export function dailyMinutes(topic, cfg, { members = 300, otherCats = [] } = {}) {
  const f = topic.find || {};
  const C = cfg.countries || {};
  const D = cfg.discovery || {};
  const sugMax = f.suggestMax ?? D.suggestMax ?? 100;
  const fake = Array.from({ length: sugMax }, (_, i) => [`suggestion ${i}`, 'us', 'en']);
  const all = searchJobs(topic, cfg, { sug: fake, rotate: 1, maxSug: sugMax });
  const fixed = all.filter(isFixedSearch).length;
  const searches = fixed + (all.length - fixed) / Math.max(1, D.searchRotateDays ?? 1) + QUICK_PASSES * ((f.quickTerms || []).length * (C.quickSearch || ['us']).length + (f.local || []).length);
  const newCats = (f.chartCategories || []).filter((c) => !otherCats.includes(c)).length;
  // Top free, new-apps and movers charts; the full run asks all three once in all the countries (discover.mjs wideCharts)
  const every = new Set([...(C.charts || []), ...(C.newChart || []), ...(C.movers || []), ...(C.wide || [])]).size;
  const charts = newCats * (3 * every + QUICK_PASSES * ((C.newChart || []).length + (C.movers || []).length));
  const L = listingCfg(cfg);
  const listing = ((members / 3) * (Math.min(L.countries.length, L.maxCountries) + 1)) / Math.max(1, (L.everyDays + L.slowEveryDays) / 2);
  const pages = members * (1.2 + 0.25 * QUICK_PASSES + 0.75 * 2);
  const sec = searches * SEC.search + (members / (D.titleEveryDays ?? 30)) * SEC.title + charts * SEC.chart + pages * SEC.page + listing * SEC.listing;
  return Math.max(1, Math.round(sec / 60));
}

// GitHub minutes of the daily crawling (rough; a private repository has 2,000 free minutes a month): every daily
// topic's dailyMinutes (a chart category it shares with a topic before it is counted once), plus JOB_MINUTES: about 2 minutes
// for each of the day's 8 jobs (start, install, build, save, upload) and the full run's 4 minutes of reviews. One-time topics:
// what "Track daily" would add. Topic requests come on top (a look: a few minutes each). members(t): the topic's app count
// (null: 300).
// Returns { per: { id: minutes a day }, day, month (30 days), budget (config.json minutesBudget), free }.
// A public repository (config.json "publicRepo": true) has free, unlimited minutes: free and budget are then null
// (no limit) unless config.json sets "minutesBudget".
export const FREE_MINUTES = 2000;
export const JOB_MINUTES = 2 * (QUICK_PASSES + 1) + 4;
export function minutesOf(topics, cfg, members = () => null) {
  const daily = topics.filter((t) => t.on && isDaily(t)).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.id.localeCompare(b.id));
  const cats = [];
  const per = {};
  let day = JOB_MINUTES;
  for (const t of daily) {
    per[t.id] = dailyMinutes(t, cfg, { members: members(t) ?? 300, otherCats: cats });
    day += per[t.id];
    cats.push(...(t.find?.chartCategories || []));
  }
  for (const t of topics) if (!(t.id in per)) per[t.id] = dailyMinutes(t, cfg, { members: members(t) ?? 300, otherCats: cats });
  const free = cfg.publicRepo ? null : FREE_MINUTES;
  return { per, day, month: day * 30, budget: cfg.minutesBudget ?? free, free };
}
