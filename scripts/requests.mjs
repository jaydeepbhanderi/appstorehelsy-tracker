// Topic requests from the page (pure parts; scripts/request.mjs runs them, .github/workflows/topic.yml starts it).
// The page is public and holds no secret: a request is a prefilled GitHub issue that the owner submits while logged in
// to GitHub. Issue title "[tracker] <Action>: <Topic name>", body: one line for the owner, then a code block with the
// info string "tracker" holding "key: value" lines:
//   action:  add | refresh | daily-on | daily-off | remove
//   topic:   topic id (required except for add; for add the page proposes one and slug() may correct it)
//   name:    display name (add; 2-40 characters)
//   search:  Google Play search terms, separated by ; or , (add; 1-8 terms of 2-40 characters)
//   must:    words an app's title must contain (one of them; optional; at most 10)
//   exclude: words that leave an app out (optional; at most 15)
//   track:   once | daily (add; default once)
//   ref:     the page's own mark of the request (6-20 letters a-z and digits, optional): the tracker writes it with the
//            result into requests.json on Bunny, so the page can tell which of its waiting requests was not done
// Unknown keys are ignored. Every value is untrusted text: control characters are stripped, only letters, marks,
// digits, spaces and a few punctuation marks are accepted, and rules are built only from escaped words (no regex syntax
// from the request, so no ReDoS).
import crypto from 'node:crypto';
import { isFixedSearch, searchJobs } from './discover.mjs';
import { listingCfg } from './listing.mjs';
import { GAMES, SPLIT_PARTS, compile, isDaily, isGame, prefilter } from './topics.mjs';

export const ACTIONS = { add: 'New topic', refresh: 'Refresh', 'daily-on': 'Track daily', 'daily-off': 'Stop daily', remove: 'Remove' };
const BY_TITLE = Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [v.toLowerCase(), k]));
export const LIMITS = { body: 6000, title: 200, name: [2, 40], word: [2, 40], search: [1, 8], must: 10, exclude: 15, topics: 30 };
const KEYS = ['action', 'topic', 'name', 'search', 'must', 'exclude', 'track', 'ref'];
const REF = /^[a-z0-9]{6,20}$/;
// C0/C1 controls, zero-width space, direction marks and overrides, line/paragraph separators, BOM (ZWJ/ZWNJ stay:
// some scripts need them)
const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
export const clean = (s) => String(s ?? '').normalize('NFC').replace(CTRL, ' ').replace(/\s+/g, ' ').trim();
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

// Fields (from the issue block or the workflow_dispatch inputs) -> { ok, req: { action, topic, name, search, must,
// exclude, track } } or { ok: false, why }.
export function parseFields(f = {}) {
  const action = clean(f.action).toLowerCase();
  if (!ACTIONS[action]) return bad(`Unknown action "${short(clean(f.action))}". Use one of: ${Object.keys(ACTIONS).join(', ')}.`);
  const topic = clean(f.topic).toLowerCase();
  // ref: optional; a broken one is left out (it only links the result to the page's waiting request)
  const ref = REF.test(clean(f.ref).toLowerCase()) ? { ref: clean(f.ref).toLowerCase() } : {};
  if (action !== 'add') {
    if (!topic) return bad('The request names no topic.');
    if (!TOPIC_ID.test(topic)) return bad(`"${short(topic)}" is not a topic id.`);
    return { ok: true, req: { action, topic, ...ref } };
  }
  const name = clean(f.name);
  if (len(name) < LIMITS.name[0] || len(name) > LIMITS.name[1]) return bad(`The topic name must be ${LIMITS.name[0]}-${LIMITS.name[1]} characters.`);
  if (!OK_TEXT.test(name)) return bad("The topic name has characters that are not allowed (use letters, numbers, spaces and & ' . + - / : ! ? ( )).");
  const s = words(f.search, 'search term', LIMITS.search[1], LIMITS.search[0]);
  if (s.why) return bad(s.why);
  const m = words(f.must, 'must word', LIMITS.must);
  if (m.why) return bad(m.why);
  const x = words(f.exclude, 'exclude word', LIMITS.exclude);
  if (x.why) return bad(x.why);
  const track = clean(f.track).toLowerCase() || 'once';
  if (!['once', 'daily'].includes(track)) return bad('"track" must be "once" or "daily".');
  if (topic && !/^[a-z0-9-]{1,60}$/.test(topic)) return bad(`"${short(topic)}" is not a topic id.`);
  return { ok: true, req: { action, topic: topic || null, name, search: s.list, must: m.list, exclude: x.list, track, ...ref } };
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

// ---- Rules from words (escaped: the request's words are never regex syntax)

export const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// One word or phrase -> pattern: case is ignored (the topic rules use the "i" flag), words of a phrase may be joined
// by a space, a "-" or nothing ("file manager" = "File-Manager" = "FileManager"); a word starting with a Latin letter or
// digit must start a word ("file" does not match "Profile").
export function wordRx(w) {
  const parts = clean(w).toLowerCase().split(' ').map(escRx);
  const body = parts.join('[ -]?');
  return /^[a-z0-9]/i.test(clean(w)) ? `\\b${body}` : body;
}
export const wordsRx = (ws) => ws.map(wordRx).join('|');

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
// rows: search rows; rules: rulesOf() of the words without "game"; asked: "game" was typed. "Sports" is the name of an app
// and of a game category: it counts as games only when games were asked for.
export function mostlyGames(rows, rules, asked = false) {
  const T = compile({ id: 'x', rules: { ...rules, games: false, genres: null } });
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

// rules.nameSplit for title words with a separator in them ("c++", "black and white", "photo & video", "notes
// (offline)"): the topic engine cuts titles into parts at these separators and looks for the words in each part, so
// the parts that a word contains are left out of its topic's split. null = the usual split (scripts/topics.mjs SPLIT).
export function nameSplitFor(ws) {
  const parts = [];
  for (const a of SPLIT_PARTS) {
    const cls = /^\[(.+)\]$/u.exec(a);
    if (cls) {
      const keep = [...cls[1]].filter((c) => !ws.some((w) => w.includes(c)));
      if (keep.length) parts.push(`[${keep.map((c) => (/[\\\]^-]/.test(c) ? '\\' + c : c)).join('')}]`);
      continue;
    }
    if (!ws.some((w) => new RegExp(a, 'iu').test(w))) parts.push(a);
  }
  if (parts.length === SPLIT_PARTS.length && parts.every((x, i) => x === SPLIT_PARTS[i])) return null;
  return parts.length ? parts.join('|') : '(?!)';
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

// Rules of a requested topic (no genre check yet): is = must words, not.other = exclude words (title anywhere, or a
// description that is mostly about them).
export function rulesOf({ must, exclude, games = false, byId = null }) {
  const is = wordsRx(must);
  const not = exclude.length ? { other: { title: wordsRx(exclude), lead: wordsRx(exclude) } } : {};
  const split = nameSplitFor(must.map((w) => clean(w).toLowerCase()));
  return { ...(games ? { games: true } : {}), genres: null, is, ...(byId ? { byId } : {}), ...(split ? { nameSplit: split } : {}), lead: { chars: 400, yes: is, vetoMin: 4, vetoRatio: 2 }, not, allow: [], block: [] };
}

// Genres of the apps that the first searches return and that pass the title check (search rows of English pages); games only
// for a topic of games, else no games.
// Returns { genres: [...] for rules.genres, cats: [...] chart categories (at most 3), n: matching apps }.
export function pickGenres(rows, rules) {
  const T = compile({ id: 'x', rules: { ...rules, genres: null } });
  const by = new Map();
  const seen = new Set();
  for (const r of rows) {
    if (!r?.appId || seen.has(r.appId) || (r.lang || 'en') !== 'en' || !r.genre) continue;
    seen.add(r.appId);
    if (!rules.games && r.genre !== 'Sports' && isGame({ genre: r.genre })) continue;
    if (!prefilter(r.title, r.genre, T, { appId: r.appId })) continue;
    by.set(r.genre, (by.get(r.genre) || 0) + 1);
  }
  const n = [...by.values()].reduce((s, x) => s + x, 0);
  const sorted = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  // a genre with at least 2 apps (or 5% of them) counts; small samples keep every genre
  const genres = sorted.filter(([, c], i) => i === 0 || n < 8 || c >= Math.max(2, 0.05 * n)).map(([g]) => g).slice(0, 8);
  // chart categories: genres with at least 15% of the apps (at least the biggest one), at most 3
  const ids = rules.games ? GAMES : CATS;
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
  const rules = rulesOf({ must, exclude, games, byId });
  const g = pickGenres(rows, rules);
  // a topic of games has many names for the same game: more of Google's suggestions, also for the words without "game"
  const terms = [...new Set([...req.search.map((s) => s.toLowerCase()), ...(games ? req.search.map(gameBase) : [])])].slice(0, LIMITS.search[1]);
  const sugg = pickSuggest(suggestions, { search: terms, must, exclude }, games ? 8 : 4);
  const q = (ws) => ws.map((w) => `"${w}"`).join(', ');
  const what = games ? 'Games' : 'Apps';
  const topic = {
    id,
    label: req.name,
    on: true,
    track: req.track,
    order,
    about:
      `${what} with ${q(must)} in their name${byId ? ', or in their app id and description' : ''} (Google Play search: ${terms.join(', ')}).` +
      (exclude.length ? ` Not included: ${what.toLowerCase()} with ${q(exclude)} in their name.` : '') +
      ` ${what} older than 30 days only from 100,000 installs.`,
    find: {
      seedTerms: [...terms, ...sugg],
      suggestFrom: terms.slice(0, 2),
      ...(games && gameBase(terms[0]) !== terms[0] ? { suggestWord: gameBase(terms[0]) } : {}),
      ...(exclude.length ? { termExclude: wordsRx(exclude) } : {}),
      modifiers: false,
      local: [],
      rankTerm: terms[0],
      coreTerms: terms.slice(0, 2),
      quickTerms: terms.slice(0, 3),
      chartCategories: g.cats.length ? g.cats : [games ? 'GAME' : 'TOOLS'],
      suggestMax: 30,
    },
    // a topic of games takes every game category: its words decide
    rules: { ...rules, genres: g.genres.length && !games ? g.genres : null },
    follow: { newDays: 30, minInstallsOld: 100000, risingMinDaily: 2000 },
    preinstalled: [],
    made: { by: 'request', issue: issue ?? null, at: now, search: req.search, must, exclude },
  };
  if (!topic.rules.genres) delete topic.rules.genres;
  return { topic, n: g.n };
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

// Rough extra GitHub minutes a day of one more daily topic: its part of the full run (its core, rank-term and local
// searches, its share of the rotating searches, the Top free charts of chart categories no other daily topic has, its
// app pages) and of the quick passes (the new-apps and movers charts of those categories, quick and local searches,
// the rest of its rotating searches, its install counts), and its store listing pages (scripts/listing.mjs: each app's
// page without a country and in each listing country, once in listing.everyDays to slowEveryDays days, on average in
// their middle). The rotating searches are made once in searchRotateDays days: with discovery.searchGroups spread
// over all the day's runs (scripts/slots.mjs), else in the full run.
// Speeds: the full run 1.6 s per list request (one at a time, 0.4 s apart, with the 429 pauses) and 0.36 s per app page
// (3 at a time), measured on the GitHub run of 19 Dec 2026 (3 topics, ~1,000 apps, 35 minutes); a quick pass about
// 1 s per list request (one at a time, 0.6 s apart) and 0.55 s per count (2 at a time, 0.3 s apart), counting about
// 75% of the apps (apps with few daily installs, about a third of them on 19 Dec 2026, only every
// counts.slowEveryHours, 9: 2 of the 7 passes); a store listing page about 0.45 s (2 at a time, listing.gapMs 0.35 s
// apart).
export function dailyMinutes(topic, cfg, { members = 300, otherCats = [] } = {}) {
  const f = topic.find || {};
  const C = cfg.countries || {};
  const D = cfg.discovery || {};
  const sugMax = f.suggestMax ?? D.suggestMax ?? 100;
  const fake = Array.from({ length: sugMax }, (_, i) => [`suggestion ${i}`, 'us', 'en']);
  const all = searchJobs(topic, cfg, { sug: fake, rotate: 1 });
  const fixed = all.filter(isFixedSearch).length;
  const rotating = (all.length - fixed) / Math.max(1, D.searchRotateDays ?? 1); // a day
  const quickRot = D.searchGroups >= 2 ? (rotating * QUICK_PASSES) / (QUICK_PASSES + 1) : 0;
  const newCats = (f.chartCategories || []).filter((c) => !otherCats.includes(c)).length;
  const discCharts = newCats * ((C.newChart || []).length + (C.movers || []).length);
  const full = fixed + rotating - quickRot + newCats * (C.charts || []).length + discCharts;
  const quick = QUICK_PASSES * ((f.quickTerms || []).length * (C.quickSearch || ['us']).length + (f.local || []).length + discCharts) + quickRot;
  const listSec = full * 1.6 + quick * 1;
  const pageSec = members * 1.1 * 0.36 + QUICK_PASSES * members * 0.75 * 0.55;
  const L = listingCfg(cfg);
  const listingSec = (members * (Math.min(L.countries.length, L.maxCountries) + 1) * 0.45) / Math.max(1, (L.everyDays + L.slowEveryDays) / 2);
  return Math.max(1, Math.round((listSec + pageSec + listingSec) / 60));
}

// GitHub minutes of the daily crawling (rough; a private repository has 2,000 free minutes a month): every daily
// topic's dailyMinutes (a chart category it shares with a topic before it is counted once), plus about 1 minute for
// each of the day's 8 jobs (start, install, build, upload). One-time topics: what "Track daily" would add. Topic
// requests come on top (a look: about 10-25 minutes each). members(t): the topic's app count (null: 300).
// Returns { per: { id: minutes a day }, day, month (30 days), budget (config.json minutesBudget), free }.
// A public repository (config.json "publicRepo": true) has free, unlimited minutes: free and budget are then null
// (no limit) unless config.json sets "minutesBudget".
export const FREE_MINUTES = 2000;
export function minutesOf(topics, cfg, members = () => null) {
  const daily = topics.filter((t) => t.on && isDaily(t)).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.id.localeCompare(b.id));
  const cats = [];
  const per = {};
  let day = QUICK_PASSES + 1;
  for (const t of daily) {
    per[t.id] = dailyMinutes(t, cfg, { members: members(t) ?? 300, otherCats: cats });
    day += per[t.id];
    cats.push(...(t.find?.chartCategories || []));
  }
  for (const t of topics) if (!(t.id in per)) per[t.id] = dailyMinutes(t, cfg, { members: members(t) ?? 300, otherCats: cats });
  const free = cfg.publicRepo ? null : FREE_MINUTES;
  return { per, day, month: day * 30, budget: cfg.minutesBudget ?? free, free };
}
