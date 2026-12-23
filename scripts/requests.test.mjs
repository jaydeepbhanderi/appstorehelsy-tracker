// Topic requests from the page (scripts/requests.mjs): issue parsing, validation, ids, rules from words, topic files.
// Run: npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QUICK_PASSES,
  clean,
  dailyMinutes,
  gameBase,
  idRuleOf,
  makeTopic,
  md,
  minutesOf,
  mustFrom,
  nameSplitFor,
  parseFields,
  parseIssue,
  pickGenres,
  pickSuggest,
  rulesOf,
  setTrackText,
  slug,
  wordRx,
  wordsRx,
} from './requests.mjs';
import { classify, compile, prefilter } from './topics.mjs';

const block = (lines, info = 'tracker') => `Request for PlayStoreSPY. Submit this issue as it is; PlayStoreSPY answers here when it is done.\n\n\`\`\`${info}\n${lines.join('\n')}\n\`\`\`\n`;
const addLines = (o = {}) => {
  const f = { action: 'add', topic: 'file-manager', name: 'File manager', search: 'file manager; file explorer', must: 'file', exclude: 'vault; hide', track: 'once', ...o };
  return Object.entries(f).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`);
};

test('parseIssue: a valid "New topic" request', () => {
  const r = parseIssue('[tracker] New topic: File manager', block(addLines()));
  assert.equal(r.ok, true, r.why);
  assert.deepEqual(r.req, { action: 'add', topic: 'file-manager', name: 'File manager', search: ['file manager', 'file explorer'], must: ['file'], exclude: ['vault', 'hide'], track: 'once' });
});

test('parseIssue: the other actions, CRLF line ends, unknown keys and extra text are fine', () => {
  for (const [title, action] of [['Refresh', 'refresh'], ['Track daily', 'daily-on'], ['Stop daily', 'daily-off'], ['Remove', 'remove']]) {
    const body = block([`action: ${action}`, 'topic: file-manager', 'color: blue', 'not a key line']).replace(/\n/g, '\r\n');
    const r = parseIssue(`[tracker] ${title}: File manager`, `Some words first.\r\n${body}\r\nThanks`);
    assert.equal(r.ok, true, r.why);
    assert.deepEqual(r.req, { action, topic: 'file-manager' });
  }
  // commas work as separators too, duplicates (any case) are dropped, track defaults to once
  const r = parseIssue('[tracker] New topic: Notes', block(addLines({ name: 'Notes', search: 'notes, notepad, Notes', must: null, exclude: null, track: null, topic: null })));
  assert.equal(r.ok, true, r.why);
  assert.deepEqual(r.req.search, ['notes', 'notepad']);
  assert.deepEqual(r.req.must, []);
  assert.equal(r.req.track, 'once');
  assert.equal(r.req.topic, null);
});

test('parseIssue: every invalid case is refused with a reason', () => {
  const cases = {
    'no [tracker] title': ['New topic: File manager', block(addLines())],
    'unknown title action': ['[tracker] Delete: File manager', block(addLines())],
    'no block': ['[tracker] New topic: File manager', 'action: add\nname: File manager'],
    'other info string': ['[tracker] New topic: File manager', block(addLines(), 'json')],
    'two blocks': ['[tracker] New topic: File manager', block(addLines()) + block(addLines())],
    'title and block disagree': ['[tracker] Remove: File manager', block(addLines())],
    'key twice (newline injection)': ['[tracker] New topic: File manager', block([...addLines(), 'action: remove'])],
    'unknown action': ['[tracker] New topic: x', block(['action: delete', 'topic: gallery'])],
    'no topic': ['[tracker] Refresh: x', block(['action: refresh'])],
    'bad topic id': ['[tracker] Refresh: x', block(['action: refresh', 'topic: ../../etc'])],
    'topic id with spaces': ['[tracker] Refresh: x', block(['action: refresh', 'topic: file manager'])],
    'name too short': ['[tracker] New topic: x', block(addLines({ name: 'x' }))],
    'name too long': ['[tracker] New topic: x', block(addLines({ name: 'n'.repeat(41) }))],
    'no search term': ['[tracker] New topic: x', block(addLines({ search: ' ; , ' }))],
    'nine search terms': ['[tracker] New topic: x', block(addLines({ search: Array.from({ length: 9 }, (_, i) => `term ${i}`).join('; ') }))],
    'search term too long': ['[tracker] New topic: x', block(addLines({ search: 't'.repeat(41) }))],
    'search term too short': ['[tracker] New topic: x', block(addLines({ search: 'file manager; x' }))],
    'eleven must words': ['[tracker] New topic: x', block(addLines({ must: Array.from({ length: 11 }, (_, i) => `word${i}`).join(';') }))],
    'sixteen exclude words': ['[tracker] New topic: x', block(addLines({ exclude: Array.from({ length: 16 }, (_, i) => `word${i}`).join(';') }))],
    'bad track': ['[tracker] New topic: x', block(addLines({ track: 'weekly' }))],
    'backticks in the name': ['[tracker] New topic: x', block(addLines({ name: 'File `rm -rf /`' }))],
    'workflow expression': ['[tracker] New topic: x', block(addLines({ search: '${{ secrets.BUNNY_STORAGE_PASSWORD }}' }))],
    'shell substitution': ['[tracker] New topic: x', block(addLines({ must: '$(curl evil)' }))],
    'mention': ['[tracker] New topic: x', block(addLines({ name: 'Files @someone' }))],
    'html': ['[tracker] New topic: x', block(addLines({ exclude: '<img src=x>' }))],
    'regex syntax': ['[tracker] New topic: x', block(addLines({ must: '.*' }))],
    'very long body': ['[tracker] New topic: x', block(addLines({ exclude: 'a'.repeat(7000) }))],
    'very long title': ['[tracker] New topic: ' + 'x'.repeat(300), block(addLines())],
  };
  for (const [what, [title, body]] of Object.entries(cases)) {
    const r = parseIssue(title, body);
    assert.equal(r.ok, false, `${what}: should be refused`);
    assert.ok(typeof r.why === 'string' && r.why.length > 5, what);
    assert.doesNotMatch(r.why, /[`$]\{|\n/, `${what}: the reason must not echo unsafe text`);
  }
});

test('control characters are stripped; letters of any script are fine', () => {
  assert.equal(clean('File\u0000 \u0007manager\u202e\u200b'), 'File manager');
  const r = parseFields({ action: 'add', name: 'ફાઇલ મેનેજર', search: 'ફાઇલ મેનેજર; file manager', must: 'ફાઇલ', track: 'once' });
  assert.equal(r.ok, true, r.why);
  assert.equal(r.req.name, 'ફાઇલ મેનેજર');
  // tabs and other controls inside a value become one space
  const r2 = parseFields({ action: 'add', name: 'File\tmanager', search: 'file\u0001manager' });
  assert.equal(r2.req.name, 'File manager');
  assert.deepEqual(r2.req.search, ['file manager']);
});

test('workflow_dispatch inputs use the same validation', () => {
  assert.equal(parseFields({ action: 'refresh', topic: 'file-manager' }).ok, true);
  assert.equal(parseFields({ action: 'add', name: 'Files', search: '' }).ok, false);
  assert.equal(parseFields({ action: '', topic: 'x' }).ok, false);
  assert.equal(parseFields({ action: 'add', name: 'Files', search: 'files', topic: 'Bad Id!' }).ok, false);
});

test('slug: topic ids', () => {
  assert.equal(slug('File manager'), 'file-manager');
  assert.equal(slug('  PDF  reader!! '), 'pdf-reader');
  assert.equal(slug('Calendário & Agenda'), 'calendario-and-agenda');
  assert.equal(slug('Photo/Video editor 2027'), 'photo-video-editor-2027');
  assert.equal(slug('A very long topic name that goes on and on'), 'a-very-long-topic-name-that-go');
  assert.ok(slug('A very long topic name that goes on and on').length <= 30);
  assert.match(slug('ફાઇલ મેનેજર'), /^topic-[0-9a-f]{6}$/);
  assert.equal(slug('ફાઇલ મેનેજર'), slug('ફાઇલ મેનેજર'));
  assert.notEqual(slug('ફાઇલ'), slug('મેનેજર'));
  assert.equal(slug('New'), 'new-topic'); // the page uses #new as a link
  assert.equal(slug('x'), slug('x')); // too short: hash
  assert.match(slug('x'), /^topic-/);
  assert.match(slug('-- a --'), /^topic-/);
});

test('rules from words: escaped, word starts, phrases with or without space', () => {
  assert.equal(wordRx('file'), '\\bfile');
  assert.equal(wordRx('File Manager'), '\\bfile[ -]?manager');
  assert.equal(wordRx('c++'), '\\bc\\+\\+');
  assert.equal(wordRx('a.b (x)?'), '\\ba\\.b[ -]?\\(x\\)\\?');
  assert.equal(wordRx('ફાઇલ'), 'ફાઇલ'); // no \b before a non-Latin letter (it would never match)
  const rx = new RegExp(wordsRx(['file manager', 'c++']), 'i');
  for (const t of ['File Manager', 'FileManager', 'file-manager pro', 'C++ Editor']) assert.match(t, rx);
  for (const t of ['Profile manager', 'Filemanage', 'c+ editor']) assert.doesNotMatch(t, rx);
  // every allowed punctuation mark is literal
  for (const w of ["kid's", 'q&a', 'a/b', 'x:y', 'hey!', 'what?', '(beta)', 'v1.2', 'e-mail']) {
    const r = new RegExp(wordRx(w), 'i');
    assert.match(w, r, w);
    assert.doesNotMatch(w.replace(/[^\p{L}\p{N}]/gu, '#'), r, `${w}: punctuation must be literal`);
  }
  // linear patterns: a long hostile title is checked at once
  const T = compile({ id: 'x', rules: rulesOf({ must: ['a a a a a a a a'], exclude: ['b b b'] }) });
  const t0 = Date.now();
  prefilter('a '.repeat(5000) + '!', null, T);
  assert.ok(Date.now() - t0 < 200);
});

test('mustFrom: the words most search terms share, else the terms', () => {
  assert.deepEqual(mustFrom(['file manager', 'file explorer']), ['file']);
  assert.deepEqual(mustFrom(['pdf reader', 'pdf viewer', 'document reader']), ['pdf', 'reader']);
  assert.deepEqual(mustFrom(['notes', 'notepad']), ['notes', 'notepad']);
  assert.deepEqual(mustFrom(['best calendar app 2027', 'calendar']), ['calendar']);
  assert.deepEqual(mustFrom(['photo editor']), ['photo editor']);
  // shared words that always stand together: one phrase, not each word on its own
  assert.deepEqual(mustFrom(['speed test', 'internet speed test']), ['speed test']);
  assert.deepEqual(mustFrom(['speed-test', 'Internet Speed Test']), ['speed test']);
  assert.deepEqual(mustFrom(['pdf to word', 'pdf to word converter']), ['pdf to word']);
  assert.deepEqual(mustFrom(['photo & video', 'photo & video maker']), ['photo & video']);
  assert.deepEqual(mustFrom(['c++ ide', 'c++ editor']), ['c++']);
});

test('generated rules through the topic engine: phrases and words with separators match whole titles', () => {
  const T = (search, must = '') => {
    const req = parseFields({ action: 'add', name: 'Test topic', search, must, track: 'once' }).req;
    return compile(makeTopic(req, { id: 't' }).topic);
  };
  const keep = (t, titles, yes) => titles.forEach((x) => assert.equal(prefilter(x, 'Tools', t), yes, x));
  // "speed test" as a phrase: other tests and other speeds stay out
  const speed = T('speed test; internet speed test');
  keep(speed, ['Speed Test - Internet Speed Meter', 'Speedtest by Ookla', 'WiFi Speed-Test'], true);
  keep(speed, ['Hearing Test', 'Dead Pixel Test', 'Typing Speed - Keyboard', 'Speed Camera Radar'], false);
  // must words with the separators the engine cuts titles at: never cut apart
  keep(T('c++ ide; c++ editor', 'c++'), ['C++ IDE', 'C++ Editor', 'Learn C++ Programming'], true);
  keep(T('c++ ide; c++ editor', 'c++'), ['C Compiler', 'Calendar'], false);
  const two = T('c++ ide; java ide', 'c++; java');
  keep(two, ['C++ IDE', 'Java IDE'], true);
  keep(T('black and white camera'), ['Black and White Camera', 'Black and White Camera - B&W Filters'], true);
  keep(T('black and white camera'), ['Black Camera', 'White Camera'], false);
  keep(T('photo & video editor'), ['Photo & Video Editor - Maker', 'InShot Photo & Video Editor'], true);
  keep(T('photo & video editor'), ['Photo Editor'], false);
  keep(T('notes (offline)'), ['Notes (offline)'], true);
  keep(T('notes', 'to: do; a/b'), ['To: Do list', 'A/B test'], true);
  // the usual split stays for plain words (a hand-written topic's behaviour)
  assert.equal(nameSplitFor(['file', 'file manager']), null);
  assert.equal(compile(makeTopic(parseFields({ action: 'add', name: 'File manager', search: 'file manager; file explorer', track: 'once' }).req, { id: 'f' }).topic).split.source, compile({ id: 'x', rules: { is: 'x' } }).split.source);
  assert.equal(nameSplitFor(['c++']).includes('\\+'), false);
  assert.equal(new RegExp(nameSplitFor(['(a):/b & c and d+e - f']), 'gi').test('x - y'), false);
});

const sRow = (appId, title, genre, installs = '1,000,000+') => ({ appId, title, genre, installs, dev: 'Dev', lang: 'en' });

test('pickGenres: genres and chart categories of the apps with a must word', () => {
  const rules = rulesOf({ must: ['file'], exclude: ['vault'] });
  const rows = [
    sRow('a', 'File Manager', 'Tools'),
    sRow('b', 'File Explorer', 'Tools'),
    sRow('c', 'Files by Google', 'Tools'),
    sRow('d', 'File Commander', 'Productivity'),
    sRow('e', 'Smart File Organizer', 'Productivity'),
    sRow('f', 'File Vault', 'Tools'), // excluded
    sRow('g', 'Calculator', 'Tools'), // no must word
    sRow('h', 'File Transfer', 'Communication'), // one app: still a genre (small sample)
    sRow('a', 'File Manager', 'Tools'), // twice
    { ...sRow('i', 'Datei Manager', 'Werkzeuge'), lang: 'de' }, // not an English row
  ];
  const g = pickGenres(rows, rules);
  assert.equal(g.n, 6);
  assert.deepEqual(g.genres, ['Tools', 'Productivity', 'Communication']);
  assert.deepEqual(g.cats, ['TOOLS', 'PRODUCTIVITY', 'COMMUNICATION']);
  const many = [...Array(20)].map((_, i) => sRow(`t${i}`, `File ${i}`, 'Tools')).concat([sRow('x1', 'File X', 'Education')]);
  const g2 = pickGenres(many, rules);
  assert.deepEqual(g2.genres, ['Tools']); // 1 of 21: not a genre of the topic
  assert.deepEqual(g2.cats, ['TOOLS']);
});

test('topics of games: "arrow game" looks for "arrow" and takes games only; "game booster" stays an app topic', () => {
  for (const [w, b] of [['arrow game', 'arrow'], ['Arrow Games', 'arrow'], ['games for kids', 'kids'], ['bus simulator game', 'bus simulator'], ['arrow puzzle', 'arrow puzzle'], ['free games', 'free games'], ['game', 'game']]) assert.equal(gameBase(w), b, w);
  const row = (appId, title, genre) => ({ appId, title, genre, lang: 'en' });
  const arrows = [row('com.a', 'Arrows – Puzzle Escape', 'Puzzle'), row('com.b', 'Arrow Puzzle', 'Puzzle'), row('com.c', 'Arrow Rush', 'Casual'), row('com.d', 'Tiny Archers', 'Action'), row('com.e', 'Arrow Launcher', 'Tools')];
  const add = (o) => parseFields({ action: 'add', name: 'arrow', search: 'arrow game', track: 'daily', ...o }).req;
  // what the owner typed on 23 Dec 2026: no game has "arrow game" in its name
  const { topic, n } = makeTopic(add(), { id: 'arrow', rows: arrows, suggestions: ['arrow puzzle', 'arrows', 'arrow out', 'arrow bank', 'archery'], now: 1 });
  assert.equal(n, 3);
  assert.equal(topic.rules.games, true);
  assert.equal(topic.rules.is, '\\barrow');
  assert.equal('genres' in topic.rules, false);
  assert.deepEqual(topic.made.must, ['arrow']);
  assert.deepEqual(topic.find.chartCategories, ['GAME_PUZZLE', 'GAME_CASUAL']);
  assert.deepEqual(topic.find.seedTerms, ['arrow game', 'arrow', 'arrow puzzle', 'arrows', 'arrow out', 'arrow bank']);
  assert.deepEqual([topic.find.rankTerm, topic.find.suggestWord], ['arrow game', 'arrow']);
  assert.match(topic.about, /^Games with "arrow" in their name, or in their app id and description /);
  const T = compile(topic);
  const said = { summary: 'Tap the arrows', description: 'Clear every arrow off the board.' };
  assert.equal(classify({ appId: 'com.a', title: 'Arrows – Puzzle Escape', genre: 'Puzzle', genreId: 'GAME_PUZZLE', ...said }, T).keep, true);
  assert.equal(classify({ appId: 'com.oakever.arrows', title: 'Amaze GO!', genre: 'Puzzle', genreId: 'GAME_PUZZLE', ...said }, T).keep, true);
  assert.equal(classify({ appId: 'com.e', title: 'Arrow Launcher', genre: 'Tools', genreId: 'TOOLS' }, T).keep, false);
  // "arrows" finds "Arrow Puzzle" too; the title words the owner gives are taken as they are, and then decide alone
  assert.equal(makeTopic(add({ search: 'arrows' }), { id: 'x', rows: arrows }).topic.rules.is, '\\barrow');
  const own = makeTopic(add({ must: 'arrow puzzle game' }), { id: 'x', rows: arrows }).topic;
  assert.deepEqual([own.made.must, own.rules.games, 'byId' in own.rules], [['arrow puzzle'], true, false]);
  // apps with "game" in what they are called
  const boost = [row('com.g', 'Game Booster 4x Faster', 'Tools'), row('com.h', 'Game Booster: Launcher', 'Tools'), row('com.i', 'Speed Booster', 'Tools'), row('com.j', 'Booster Car Race', 'Racing')];
  const b = makeTopic(add({ name: 'Game booster', search: 'game booster' }), { id: 'x', rows: boost });
  assert.deepEqual([b.topic.made.must, 'games' in b.topic.rules, b.topic.rules.genres, b.topic.find.chartCategories, b.n], [['game booster'], false, ['Tools'], ['TOOLS'], 2]);
  // an app topic counts no game among its apps; "Sports" can be both: games only when they were asked for
  const cric = [row('com.k', 'Cricket Live Score', 'Sports'), row('com.l', 'Cricket League', 'Sports'), row('com.m', 'Cricket Quiz', 'Trivia')];
  assert.equal(makeTopic(add({ name: 'Cricket', search: 'cricket' }), { id: 'x', rows: cric }).topic.rules.games, undefined);
  assert.equal(makeTopic(add({ name: 'Cricket', search: 'cricket' }), { id: 'x', rows: cric }).n, 2);
  const cg = makeTopic(add({ name: 'Cricket games', search: 'cricket' }), { id: 'x', rows: cric }).topic;
  assert.deepEqual([cg.rules.games, cg.find.chartCategories], [true, ['GAME_SPORTS', 'GAME_TRIVIA']]);
  // app ids: words of Latin letters and digits, of 4 letters or more
  assert.equal(new RegExp(idRuleOf(['water sort']).id).test('com.gma.water.sort.puzzle'), true);
  assert.equal(new RegExp(idRuleOf(['water sort']).id).test('com.gma.watersort'), true);
  assert.equal(new RegExp(idRuleOf(['arrow']).id).test('com.goodday.sparrow'), false);
  assert.equal(idRuleOf(['c++', 'car', 'ફાઇલ']), null);
});

test('pickSuggest: suggestions with a must word, no exclude word, new', () => {
  const out = pickSuggest(['file manager pro', 'file manager', 'file vault', 'cleaner', 'file explorer for tv', 'x'], { search: ['file manager'], must: ['file'], exclude: ['vault'] });
  assert.deepEqual(out, ['file manager pro', 'file explorer for tv']);
  assert.deepEqual(pickSuggest(['file `x`'], { search: [], must: ['file'], exclude: [] }), []);
});

test('makeTopic: a topic file the engine accepts', () => {
  const req = parseFields({ action: 'add', name: 'File manager', search: 'file manager; file explorer', must: 'file', exclude: 'vault; hide', track: 'once' }).req;
  const rows = [sRow('a', 'File Manager', 'Tools'), sRow('b', 'File Explorer', 'Tools'), sRow('d', 'File Commander', 'Productivity'), sRow('e', 'Files Go', 'Tools'), sRow('f2', 'File Organizer', 'Productivity')];
  const { topic, n } = makeTopic(req, { id: 'file-manager', order: 4, rows, suggestions: ['file manager pro', 'file vault'], issue: 12, now: 1000 });
  assert.equal(n, 5);
  assert.equal(topic.id, 'file-manager');
  assert.equal(topic.label, 'File manager');
  assert.equal(topic.on, true);
  assert.equal(topic.track, 'once');
  assert.deepEqual(topic.made, { by: 'request', issue: 12, at: 1000, search: ['file manager', 'file explorer'], must: ['file'], exclude: ['vault', 'hide'] });
  assert.deepEqual(topic.find.seedTerms, ['file manager', 'file explorer', 'file manager pro']);
  assert.equal(topic.find.rankTerm, 'file manager');
  assert.deepEqual(topic.find.chartCategories, ['TOOLS', 'PRODUCTIVITY']);
  assert.deepEqual(topic.rules.genres, ['Tools', 'Productivity']);
  assert.equal(topic.rules.is, '\\bfile');
  assert.equal(topic.rules.not.other.title, '\\bvault|\\bhide');
  assert.deepEqual(topic.rules.allow, []);
  assert.deepEqual(topic.rules.block, []);
  assert.equal(topic.follow.minInstallsOld, 100000);
  const T = compile(topic);
  const page = (title, genre = 'Tools') => ({ appId: 'z', title, genre, genreId: genre.toUpperCase(), summary: 'Manage your files and folders', description: 'Browse files, folders, storage.' });
  assert.equal(classify(page('File Manager - Explorer'), T).keep, true);
  assert.equal(classify(page('File Manager: Hide Photos'), T).keep, false);
  assert.equal(classify(page('Photo Vault - File Locker'), T).keep, false);
  assert.equal(classify(page('File Manager', 'Puzzle'), T).keep, false);
  assert.equal(classify({ ...page('File Manager'), genreId: 'GAME_PUZZLE' }, T).keep, false);
  // a description mostly about the excluded words
  assert.equal(classify({ ...page('File Manager'), summary: 'Hide photos in a vault', description: 'Vault to hide. Hide videos, hide apps, secret vault.' }, T).keep, false);
});

test('makeTopic: request words are never regex syntax', () => {
  const req = parseFields({ action: 'add', name: 'C++ (beta)', search: 'c++ ide; c++ editor', must: 'c++', exclude: 'a.b; (x)', track: 'daily' }).req;
  const { topic } = makeTopic(req, { id: 'c-beta', rows: [sRow('a', 'C++ IDE', 'Education')] });
  for (const rx of [topic.rules.is, topic.rules.not.other.title, topic.find.termExclude]) {
    assert.doesNotThrow(() => new RegExp(rx, 'i'));
    assert.doesNotThrow(() => new RegExp(rx, 'giu'));
  }
  assert.equal(topic.rules.is, '\\bc\\+\\+');
  assert.equal(topic.rules.not.other.title, '\\ba\\.b|\\(x\\)');
  assert.equal(topic.track, 'daily');
  assert.equal(compile(topic).is.test('C++ Editor'), true);
  assert.equal(compile(topic).is.test('Cxx Editor'), false);
});

test('setTrackText: keeps a hand-written topic file as it is', () => {
  const text = '{\n  "id": "x",\n  "label": "X",\n  "on": true,\n  "order": 1,\n  "rules": { "is": "x", "genres": ["Tools", "Productivity"] }\n}\n';
  const a = setTrackText(text, 'once');
  assert.equal(a, '{\n  "id": "x",\n  "label": "X",\n  "on": true,\n  "track": "once",\n  "order": 1,\n  "rules": { "is": "x", "genres": ["Tools", "Productivity"] }\n}\n');
  assert.equal(setTrackText(a, 'daily'), a.replace('"track": "once"', '"track": "daily"'));
  assert.equal(setTrackText('{"id":"x"}', 'once'), null); // no "on" line: the caller writes the JSON itself
});

test('md: answer text cannot mention people or break the markdown', () => {
  assert.equal(md('a @b `c` <d> [e](f) #1'), 'a \\@b \\`c\\` \\<d\\> \\[e\\](f) \\#1');
});

test('minutesOf: daily topics add up, shared chart categories count once, one-time topics give what they would add', () => {
  const cc = (n) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)));
  const cfg = { countries: { search: ['us', 'in'], charts: cc(22), newChart: cc(12), movers: cc(6), quickSearch: ['us'] }, discovery: {} };
  const t = (id, cats, o = {}) => ({ id, on: true, order: o.order ?? 1, track: o.track, find: { seedTerms: [id], suggestFrom: [], quickTerms: [id], chartCategories: cats, local: [], modifiers: false, suggestMax: 0 } });
  const a = t('a', ['TOOLS']);
  const b = t('b', ['TOOLS'], { order: 2 });
  const c = t('c', ['TOOLS'], { order: 3, track: 'once' });
  const p = minutesOf([a, b, c], { ...cfg, minutesBudget: 1500 }, () => 100);
  assert.ok(p.per.a > p.per.b, 'b shares the TOOLS charts of a');
  assert.equal(p.per.c, p.per.b); // what "Track daily" would add
  assert.equal(p.day, QUICK_PASSES + 1 + p.per.a + p.per.b); // + about a minute for each of the day's 8 jobs
  assert.equal(p.month, 30 * p.day);
  assert.equal(p.budget, 1500);
  assert.equal(p.free, 2000);
  assert.equal(minutesOf([a], cfg).budget, 2000);
  // public repository: free, unlimited minutes (no budget unless config.json sets one)
  assert.equal(minutesOf([a], { ...cfg, publicRepo: true }).free, null);
  assert.equal(minutesOf([a], { ...cfg, publicRepo: true }).budget, null);
  assert.equal(minutesOf([a], { ...cfg, publicRepo: true, minutesBudget: 9000 }).budget, 9000);
});

test('dailyMinutes: 7 quick passes a day; rotating searches daily with searchGroups, else 1 in searchRotateDays', () => {
  assert.equal(QUICK_PASSES, 7);
  const cfg = { countries: { search: ['us', 'in'], charts: ['us', 'in'], newChart: ['us'], movers: ['us'], quickSearch: ['us'] }, discovery: { suggestMax: 100 } };
  const t = { id: 'x', on: true, find: { seedTerms: ['x one', 'x two'], rankTerm: 'x', coreTerms: ['x'], quickTerms: ['x'], modifiers: true, local: [], chartCategories: ['TOOLS'], suggestFrom: ['x'] } };
  const D = (d, members = 0) => dailyMinutes(t, { ...cfg, discovery: { ...cfg.discovery, ...d } }, { members });
  // every rotating search every day (about 130 here): more than one of three groups a day
  const groups = D({ searchRotateDays: 1, searchGroups: 8 });
  assert.ok(groups > D({ searchRotateDays: 3 }));
  // the same searches as all in the full run, but 7 of 8 groups in the quick passes, which ask faster
  assert.ok(groups < D({ searchRotateDays: 1 }));
  // the counts of 7 quick passes: about 75% of 1,000 apps each, 0.55 s a page (and the full run's pages), and the
  // store listing pages: 12 countries and the page without a country, once in 7 to 21 days (14 on average), 0.45 s
  const listing = (1000 * 13 * 0.45) / 14;
  const pages = (1000 * 1.1 * 0.36 + 7 * 1000 * 0.75 * 0.55 + listing) / 60;
  assert.ok(Math.abs(D({ searchRotateDays: 1, searchGroups: 8 }, 1000) - groups - pages) <= 1);
  // config.json "listing": no listing countries and rare sweeps leave about the full run and quick pass minutes
  const L = (o) => dailyMinutes(t, { ...cfg, listing: o }, { members: 1000 });
  assert.ok(Math.abs(L({}) - L({ countries: [], everyDays: 1000, slowEveryDays: 1000 }) - listing / 60) <= 1);
  assert.ok(L({ maxCountries: 4 }) < L({}));
});

test('requests.json for the page (scripts/reqlog.mjs): final result per request, newest first', async () => {
  const { addEntry, finalEntry, MAX } = await import('./reqlog.mjs');
  const e = { ref: 'abc123', issue: 5, a: 'refresh', id: 'x', result: 'done', why: 'Done.', at: 1 };
  assert.equal(finalEntry(e, { save: 'success', upload: 'success' }).result, 'done');
  assert.equal(finalEntry(e, { save: 'failure', upload: 'skipped' }).result, 'failed');
  assert.equal(finalEntry(e, { save: 'success', upload: 'failure' }).result, 'saved');
  assert.equal(finalEntry({ ...e, result: 'refused', why: 'No.' }, { save: 'skipped', upload: 'skipped' }).why, 'No.');
  // the request step wrote nothing: an entry from the issue, with the page's mark
  const ev = { issue: { number: 9, body: '```tracker\naction: refresh\ntopic: x\nref: q1w2e3r4\n```' } };
  const f = finalEntry(null, { event: ev, at: 7 });
  assert.deepEqual([f.ref, f.issue, f.result, f.at], ['q1w2e3r4', 9, 'failed', 7]);
  let doc = addEntry(null, e);
  doc = addEntry(doc, { ...e, issue: 6, ref: 'zzz999' });
  assert.deepEqual(doc.list.map((x) => x.issue), [6, 5]);
  doc = addEntry(doc, { ...e, result: 'refused' }); // the same issue again: replaced
  assert.deepEqual(doc.list.map((x) => [x.issue, x.result]), [[5, 'refused'], [6, 'done']]);
  for (let i = 0; i < 40; i++) doc = addEntry(doc, { ...e, issue: 100 + i, ref: null });
  assert.equal(doc.list.length, MAX);
  assert.equal(addEntry({ list: 'bad' }, e).list.length, 1);
});
