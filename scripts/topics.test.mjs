// Topic rules (scripts/topics.mjs, topics/*.json) against hand-labelled apps (scripts/fixtures/topic-labels.json)
// and named cases. A rule edit that changes the verdict of a labelled app makes this test fail, so the lists
// cannot change by accident. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { apart, classify, compile, dailyStep, followOf, followOk, isFirst, isGame, isMain, isNewRel, loadTopics, memberStep, oldData, prefilter, preinstalledTest, stays, topicKeys } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The tests use fixed copies of the first 3 topics (scripts/fixtures/topics/): the live topics/ change from the page.
const TROOT = path.join(ROOT, 'scripts/fixtures');
const TOPICS = Object.fromEntries(loadTopics(TROOT, { all: true }).map((t) => [t.id, t]));
const T = Object.fromEntries(Object.entries(TOPICS).map(([id, t]) => [id, compile(t)]));
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/topic-labels.json'), 'utf8'));
const rowsOf = (tid) =>
  FIX.topics[tid].map(([id, title, genre, genreId, summary, description, coreRank, keep, label]) => ({ app: { appId: id, title, genre, genreId, summary, description }, coreRank, keep: Boolean(keep), label }));
const judge = (tid, Tc = T[tid]) => rowsOf(tid).map((r) => ({ ...r, v: classify(r.app, Tc, { coreRank: r.coreRank }) }));
const byId = (rows, id) => rows.find((r) => r.app.appId === id);

// Labelled apps the rules still get wrong (accepted for now; the owner can use allow/block lists).
// A new mismatch fails the test; a fixed one is only reported.
const KNOWN = {
  gallery: {
    'com.ai.gallery.android': 'label vault; description is a near tie, kept as a hybrid with the "+ vault" tag',
    'jp.scn.android': 'label gallery; "Share" in the name drops it (sharing apps are out)',
    'com.synology.projectkailash': 'label cloud library; no gallery word and not in the core-search top 10',
  },
  calendar: {
    'me.twentyfour.www': 'label calendar + to-do; description leads with tasks (4 vs 3)',
  },
  'pdf-reader': {
    'com.kmo.pdf.editor': 'label PDF editor; name "PDF Pro" says nothing and the description leads with reading',
    'com.all.documentreader.pdfeditor.officeapp.wordreader.pdfreader.wordreader.excelviewer': 'label document reader; in Personalization and "Editor" in the name',
  },
};

for (const tid of Object.keys(FIX.topics)) {
  test(`${tid}: verdicts match the hand labels`, () => {
    const rows = judge(tid);
    const wrong = rows.filter((r) => r.v.keep !== r.keep);
    const unknown = wrong.filter((r) => !KNOWN[tid]?.[r.app.appId]);
    const fixed = Object.keys(KNOWN[tid] || {}).filter((id) => !wrong.some((r) => r.app.appId === id));
    if (fixed.length) console.log(`# ${tid}: now right (remove from KNOWN): ${fixed.join(', ')}`);
    assert.deepEqual(
      unknown.map((r) => `${r.keep ? 'WRONG DROP' : 'WRONG KEEP'} ${r.app.appId} "${r.app.title}" (${r.label}) - ${r.v.why}`),
      [],
    );
    const tp = rows.filter((r) => r.keep && r.v.keep).length;
    const precision = tp / rows.filter((r) => r.v.keep).length;
    const recall = tp / rows.filter((r) => r.keep).length;
    console.log(`# ${tid}: ${rows.length} labelled apps, precision ${(precision * 100).toFixed(1)}%, recall ${(recall * 100).toFixed(1)}%`);
    assert.ok(precision >= 0.97 && recall >= 0.97);
  });
}

test('gallery: vault apps out, real galleries in', () => {
  const rows = judge('gallery');
  for (const id of [
    'com.calculator.hideu', // HideU: Calculator Lock
    'com.kii.safe', // Private Photo Vault - Keepsafe
    'com.getkeepsafe.morpheus', // Keepsafe Calculator Vault
    'com.calculator.lock.hide.photo.video', // Calculator Lock - Photo Vault
    'com.thinkyeah.galleryvault', // Gallery Vault (visky)
    'com.morrison.gallerylocklite', // Gallery Lock
    'ukzzang.android.gallerylocklite', // Safe Gallery (Gallery Lock)
    'us.mitene', // FamilyAlbum (shared family albums are out)
  ]) {
    const r = byId(rows, id);
    assert.ok(r, `${id} is in the fixture`);
    assert.equal(r.v.keep, false, `${id} "${r.app.title}" must be dropped: ${r.v.why}`);
  }
  for (const id of ['com.google.android.apps.photos', 'com.google.android.apps.photosgo', 'com.simplemobiletools.gallery', 'com.simplemobiletools.gallery.pro', 'com.coloros.gallery3d']) {
    const r = byId(rows, id);
    assert.ok(r, `${id} is in the fixture`);
    assert.equal(r.v.keep, true, `${id} "${r.app.title}" must be kept: ${r.v.why}`);
  }
  // Google Photos has no gallery word: kept only for its top place in the "gallery" searches
  const gp = byId(rows, 'com.google.android.apps.photos');
  assert.deepEqual(gp.v.fl, ['by-rank']);
  assert.equal(classify(gp.app, T.gallery, { coreRank: 25 }).keep, false);
  // Multi Gallery (added by hand before; now found by the rules alone)
  assert.equal(classify({ appId: 'com.multigallery.app', title: 'Multi Gallery - Photo & Album', genre: 'Productivity' }, T.gallery).keep, true);
});

test('gallery: hybrids switch ("hybrids": "keep" | "drop")', () => {
  assert.equal(TOPICS.gallery.rules.hybrids, 'keep');
  const keepRows = judge('gallery');
  const hybrids = keepRows.filter((r) => r.v.keep && r.v.fl.includes('also-vault'));
  assert.ok(hybrids.length >= 20, `${hybrids.length} hybrids`);
  const galleryit = byId(keepRows, 'gallery.photogallery.pictures.vault.album'); // Galleryit - Photo Vault, Album
  assert.equal(galleryit.v.keep, true);
  assert.ok(galleryit.v.fl.includes('also-vault'));

  const off = compile({ ...TOPICS.gallery, rules: { ...TOPICS.gallery.rules, hybrids: 'drop' } });
  const dropRows = judge('gallery', off);
  for (const h of hybrids) assert.equal(byId(dropRows, h.app.appId).v.keep, false, h.app.title);
  // everything else stays as it was
  for (const r of dropRows) if (!hybrids.some((h) => h.app.appId === r.app.appId)) assert.equal(r.v.keep, byId(keepRows, r.app.appId).v.keep, r.app.title);
  assert.equal(classify({ title: 'Gallery - Photo Album', genre: 'Photography' }, off).keep, true);
  assert.equal(classify({ title: 'Gallery: Photo Album & Vault', genre: 'Photography' }, off).keep, false);
});

test('calendar: local-language titles, special calendars, word boundaries', () => {
  const keep = [
    'Calendar Ortodox 2027', // "to ?-?do" used to match inside "Ortodox"
    'Lịch Vạn Niên – Lịch Âm',
    'Lịch Vạn Niên - Âm Lịch',
    'Âm Lịch',
    'Tết Đến Nơi Rồi - Lịch Âm',
    'Sổ Lịch - Âm Lịch & Lịch Ta',
    'Lich Van Nien 2027',
    'Takvim 2027 - Dini Günler',
    'التقويم الهجري',
    'Telugu Calendar 2027: పంచాంగం',
    'Hindi Calendar 2027 Panchang',
    'Hijri Calendar Pro',
    'Riturno: Shift Work Calendar',
    'Kalender Jawa & Weton Offline',
    'Google Calendar',
  ];
  for (const title of keep) assert.equal(classify({ title, genre: 'Productivity' }, T.calendar).keep, true, title);
  const drop = [
    'Du lịch Việt Nam', // travel, not a calendar
    'Lịch sử Việt Nam', // history
    'Penly 2 - Notes & Planner',
    'Agenda 2027: Goals & Planner', // planner without a calendar word (owner decision 3)
    'Schedule Planner',
    'Todoist: To Do List & Calendar',
    'Period Calendar - Cycle Tracker',
    'Birthday Calendar & Events',
    'Untilday - Calendar Countdown',
    'Ramadan Calendar 2027 - Iftar',
    'Advent Calendar Christmas 2026',
    'Photo Calendar Maker',
  ];
  for (const title of drop) assert.equal(classify({ title, genre: 'Productivity' }, T.calendar).keep, false, title);
  // the to-do group needs whole words: "Ortodox" is not "todo", a real "Todo" in the tagline is
  const v = classify({ title: 'Ortodox Calendar: Todo', genre: 'Productivity' }, T.calendar);
  assert.equal(v.keep, true);
  assert.deepEqual(v.fl, ['unchecked', 'also-todo']);
});

test('pdf-reader: readers in, editors / scanners / converters / ebook readers out', () => {
  for (const title of ['PDF Reader', 'PDF Viewer: Read PDF Offline', 'Adobe Acrobat Reader: Edit PDF', 'All Document Reader - PDF, Word', 'PDF Reader: Merge & Split PDF', 'PDF Reader: Editor Launcher']) {
    assert.equal(classify({ title, genre: 'Productivity' }, T['pdf-reader']).keep, true, title);
  }
  for (const title of ['PDF Editor: Edit, Read & Sign', 'PDF Scanner - Reader & Editor', 'Image to PDF', 'PDF Converter Free', 'PDF Compressor: Size in KB', 'Folio Mio: EPUB & PDF Reader', 'Sign PDF: Fill & Sign Form', 'Text to Speech: Read Aloud PDF']) {
    assert.equal(classify({ title, genre: 'Productivity' }, T['pdf-reader']).keep, false, title);
  }
});

// Wrong keeps seen in the first live runs (2026-12-18).
test('live finds: words that only look like the topic', () => {
  for (const title of ['Galeripay - Pulsa dan PPOB', 'PSD, CDR Viewer & Album Tool', 'フォトブック・写真アルバムの【しまうまブック】アルバム作成', 'Albumbook - Photo Album Book', 'アルバス ずっと残る家族のアルバム', 'Gallery Rearrange - Date Fixer']) {
    assert.equal(classify({ title, genre: 'Tools' }, T.gallery).keep, false, title);
  }
  for (const title of ['Fotoğraf Galerisi', 'Galerie Photo', 'Galeria de Fotos', 'Galerim - Fotoğraf']) {
    assert.equal(classify({ title, genre: 'Photography' }, T.gallery).keep, true, title);
  }
  for (const title of ['E2PDF SMS Call Backup Restore', 'iLovePDF - PDF エディター & スキャン', 'Lumin: Editar, Partilhar PDF', 'ZIP File Extractor - PDF, DOC', 'FO Maps: Offline GeoPDF & GPS', 'FBReader PDF plugin', 'Pdf Kitap Oku', 'PDF to MP3: Audio Reader', 'OfficeSuite Pro + PDF', 'PDF Downloader: Pdf Downloader']) {
    assert.equal(classify({ title, genre: 'Productivity' }, T['pdf-reader']).keep, false, title);
  }
  for (const title of ['Email Blue Mail - Calendar', 'Titan Email: Contacts,Calendar', 'mobile-calendar: Hotel PMS', 'FGTS | Saque e Calendário 2026']) {
    assert.equal(classify({ title, genre: 'Productivity' }, T.calendar).keep, false, title);
  }
  for (const title of ['Proton Calendar: Secure Events', 'Lịch Vạn Niên 2027 - Lịch Âm', 'Family Shared Calendar: FamCal']) {
    assert.equal(classify({ title, genre: 'Productivity' }, T.calendar).keep, true, title);
  }
});

test('classify: genre, games, allow and block lists, untrusted description only counted', () => {
  const g = T.gallery;
  assert.equal(classify({ title: 'Gallery', genre: 'Puzzle', genreId: 'GAME_PUZZLE' }, g).why, 'game');
  assert.equal(classify({ title: 'Gallery', genre: 'Shopping' }, g).keep, false);
  assert.equal(classify({ title: 'Gallery' }, g).keep, true); // no genre known (chart or search row)
  const lists = compile({ ...TOPICS.gallery, rules: { ...TOPICS.gallery.rules, allow: ['x.allowed'], block: ['x.blocked'] } });
  assert.equal(classify({ appId: 'x.allowed', title: 'Calculator Vault' }, lists).keep, true);
  const b = classify({ appId: 'x.blocked', title: 'Gallery' }, lists);
  assert.equal(b.keep, false);
  assert.equal(b.hard, true);
  // a clean name with a one-sided description is dropped; the reason never quotes the description
  const disguised = { title: 'Gallery', genre: 'Photography', summary: 'Hide photos in a secret vault', description: 'Vault with PIN lock, hidden albums, fake calculator, intruder selfie, password and fingerprint lock.' };
  const v = classify(disguised, g);
  assert.equal(v.keep, false);
  assert.match(v.why, /^description is about vault \(\d+ vs \d+\)$/);
  assert.equal(classify({ ...disguised, summary: '', description: '' }, g).keep, true);
});

test('prefilter: title words, soft words only with a core-search rank', () => {
  assert.equal(prefilter('Lumi Gallery', 'Photography', T.gallery), true);
  assert.equal(prefilter('Calculator Lock - Gallery Lock', 'Tools', T.gallery), false);
  assert.equal(prefilter('Gallery Vault - Hide Photos', 'Tools', T.gallery), false);
  assert.equal(prefilter('Google Photos', 'Photography', T.gallery), false);
  assert.equal(prefilter('Google Photos', 'Photography', T.gallery, { coreRank: 2 }), true);
  assert.equal(prefilter('Google Photos', 'Photography', T.gallery, { coreRank: 30 }), false);
  assert.equal(prefilter('Gallery', 'Racing', T.gallery), false);
  assert.equal(prefilter('Gallery', undefined, T.gallery), true);
  assert.equal(prefilter('Lịch Âm 2027', 'Lifestyle', T.calendar), true);
  assert.equal(prefilter('PDF Reader', 'Productivity', T.calendar), false);
});

test('classify: an app kept by its core-search rank stays in up to twice softRescue.maxRank (no flip-flop)', () => {
  const app = { appId: 'io.ente.photos', title: 'Ente Photos', genre: 'Photography', summary: 'Your photos, safe and private', description: 'Store and view all your photos and videos in albums.' };
  assert.equal(classify(app, T.gallery, { coreRank: 9 }).keep, true);
  assert.equal(classify(app, T.gallery, { coreRank: 12 }).keep, false); // not a member: needs the top 10
  assert.equal(classify(app, T.gallery, { coreRank: 12, member: true }).keep, true);
  assert.equal(classify(app, T.gallery, { coreRank: 21, member: true }).keep, false);
  assert.equal(classify(app, T.gallery, { coreRank: null, member: true }).keep, false);
  assert.equal(prefilter('Ente Photos', 'Photography', T.gallery, { coreRank: 12 }), false);
});

// Optional parts of a topic file (video-player): rules.all (a word every title must have), rules.soft (a title with only
// a soft word, judged by its genre, title and description) and "first" (the order in the list; not a rule).
test('rules.all, rules.soft and "first": video players, also without "video" in the name; extras after them', () => {
  const extra = 'music|\\bmp3|audio|download|iptv';
  const topic = {
    id: 'video-player',
    rules: {
      genres: ['Video Players & Editors', 'Music & Audio'],
      is: 'video|(?<!\\bmp3 )\\bmedia player\\b',
      all: ['player'],
      soft: { title: 'player', genres: ['Video Players & Editors'], not: extra, yes: 'video|movies?|subtitles?', other: 'iptv|channels?|\\bshows?\\b', min: 2 },
      allow: ['org.videolan.vlc'],
    },
    first: { label: 'Also with a video player', not: extra },
  };
  const V = compile(topic);
  const VPE = 'Video Players & Editors';
  const keep = (title, genre = VPE, description = '', appId = 'a.b') => classify({ appId, title, genre, description }, V).keep;
  // the topic word and "player" in the title, wherever they are
  for (const t of ['HD Video Player All Format', 'Video Downloader & Player', 'KMPlayer - All Video Player', 'Media Player']) assert.equal(keep(t), true, t);
  assert.equal(keep('Music Player - Video Player', 'Music & Audio'), true);
  for (const t of ['Video Downloader', 'Video Editor & Maker']) assert.equal(keep(t), false, `${t} (no player)`);
  for (const t of ['Offline MP3 Music Player', 'Music Player', 'Mp3 Media Player']) assert.equal(keep(t, 'Music & Audio'), false, `${t} (no video player)`);
  // a soft word only: the right genre, a clean title and a description about the topic
  const about = 'Play every movie and video format. Subtitles are loaded with the video.';
  assert.equal(keep('MX Player', VPE, about), true);
  assert.equal(keep('MX Player', 'Music & Audio', about), false);
  assert.equal(keep('M4 IPTV Player', VPE, about), false);
  assert.equal(keep('RT Player', VPE, 'Watch live TV channels, shows and video clips.'), false);
  assert.equal(keep('Box Player', VPE, 'A player for your files. One video.'), false); // named once: under soft.min
  // a chart or search row has no description yet: kept, so its app page is fetched and judged
  assert.deepEqual(classify({ title: 'MX Player', genre: VPE }, V).fl, ['unchecked']);
  assert.equal(prefilter('MX Player', VPE, V), true);
  assert.equal(prefilter('Offline MP3 Music Player', 'Music & Audio', V), false);
  assert.equal(keep('VLC for Android', VPE, '', 'org.videolan.vlc'), true);
  // the order in the list
  for (const t of ['MX Player', 'HD Video Player All Format', 'VLC for Android']) assert.equal(isFirst(V, t), true, t);
  for (const t of ['Video Downloader & Player', 'Music Player - Video Player', 'V Player: IPTV & 4K Video']) assert.equal(isFirst(V, t), false, t);
  // first.genres: the main apps' categories (one without a category counts as main); first.is: title words of a main app always
  const W = compile({ ...topic, first: { is: '\\bplayer pro\\b', not: extra, genres: [VPE] } });
  for (const [t, g] of [['MX Player', VPE], ['MX Player', ''], ['MX Player'], ['MX Player Pro', 'Tools'], ['Video Downloader & Player Pro', VPE]]) assert.equal(isFirst(W, t, g), true, `${t} ${g}`);
  for (const [t, g] of [['MX Player', 'Tools'], ['Video Downloader & Player', VPE]]) assert.equal(isFirst(W, t, g), false, `${t} ${g}`);
  // a topic without "first" has no extras, and "first" is not part of the rules' fingerprint (nothing is judged again)
  assert.equal(isFirst(T.gallery, 'Video Downloader & Player'), true);
  const { first, ...plain } = topic;
  assert.ok(first);
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  assert.deepEqual(topicKeys(topic, cfg), topicKeys(plain, cfg));
});

test('rules.games: games only, of any game category; rules.byId: arrow puzzles with another name', () => {
  const T = compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'topics/arrow.json'), 'utf8')));
  const puzzle = { genre: 'Puzzle', genreId: 'GAME_PUZZLE' };
  const v = (title, o = {}) => classify({ appId: 'com.x.y', title, ...puzzle, ...o }, T);
  const said = { summary: 'Tap the arrows to clear the board.', description: 'Every arrow flies off in its direction. A relaxing logic puzzle to train your brain.' };
  for (const t of ['Arrows – Puzzle Escape', 'Arrow Puzzle: Tap Puzzle Games', 'ArrowOut: Grid Puzzle', 'Cash Arrows', 'Arrow Maze : Tower Guard', 'Quebra-cabeça de Setas']) assert.equal(v(t, said).keep, true, t);
  for (const [genre, genreId] of [['Casual', 'GAME_CASUAL'], ['Casino', 'GAME_CASINO'], ['Sports', 'GAME_SPORTS']]) assert.equal(v('Arrow Rush', { genre, genreId }).keep, true, genre);
  // an app is no game, also when its category has a game's name; a list row of that category waits for the app's page
  assert.equal(v('Arrows', { genre: 'Sports', genreId: 'SPORTS' }).why, 'not a game');
  assert.equal(v('Arrow Launcher', { genre: 'Tools', genreId: 'TOOLS' }).keep, false);
  assert.equal(prefilter('Arrows', 'Sports', T, { appId: 'com.x.y' }), true);
  assert.equal(prefilter('Arrow Launcher', 'Tools', T, { appId: 'com.x.y' }), false);
  // bow and arrow games, by their name or by their description; "Sparrow" is no arrow
  for (const t of ['Love Archer: Cupids Arrow', 'Merge Archers: Bow and Arrow', 'Arrow War', 'Arrow Quest: Idle defense RPG', 'Hunter: Master of Arrows', 'Sparrow Mahjong']) assert.equal(v(t, said).keep, false, t);
  assert.equal(v('Arrow Legend', { summary: 'Shoot enemies with your bow', description: 'An archer defends the castle. Shoot arrows at the enemies, upgrade your bow.' }).cls, 'DROP-archery');
  // another name: the app id says arrow, and the description does too (a list row without it is kept until its page is read)
  const go = { appId: 'com.oakever.arrows', title: 'Amaze GO!™', ...puzzle };
  assert.deepEqual(classify(go, T).fl, ['unchecked', 'by-id']);
  assert.deepEqual(classify({ ...go, ...said }, T).fl, ['by-id']);
  assert.equal(classify({ ...go, summary: 'Match the colours', description: 'Swipe the arrow and match tiles, build a garden and decorate it.' }, T).keep, false);
  assert.equal(classify({ ...go, appId: 'com.goodday.sparrow', ...said }, T).keep, false, 'an id with "sparrow"');
  assert.equal(prefilter('Amaze GO!™', 'Puzzle', T, { appId: 'com.oakever.arrows' }), true);
  assert.equal(prefilter('Amaze GO!™', 'Puzzle', T, { appId: 'com.oakever.maze' }), false);
  // every other topic goes on leaving games out
  const G = compile({ id: 'g', rules: { is: '\\barrow' } });
  assert.equal(classify({ title: 'Arrow Puzzle', ...puzzle }, G).why, 'game');
  assert.equal(isGame({ genre: 'Role Playing' }), true);
  assert.equal(isGame({ genre: 'Music & Audio' }), false);
  assert.equal(isGame({}), null);
});

test('memberStep: joins on one keep, leaves after 3 drops in a row, at once when blocked', () => {
  const keep = { keep: true, why: 'identity "Gallery"', fl: [] };
  const drop = { keep: false, why: 'title: "Calculat"', fl: [] };
  const now = 1797600000000;
  const m1 = memberStep(undefined, keep, { now, add: { via: ['newchart', 'in', 'PRODUCTIVITY', 172] } });
  assert.deepEqual(m1, { why: keep.why, fl: [], fd: now, via: ['newchart', 'in', 'PRODUCTIVITY', 172], base: false, drops: 0 });
  assert.equal(memberStep(undefined, drop), null);
  const m2 = memberStep(m1, drop, { leaveAfterDrops: 3 });
  assert.equal(m2.drops, 1);
  assert.equal(m2.fd, now);
  const m3 = memberStep(m2, drop, { leaveAfterDrops: 3 });
  assert.equal(m3.drops, 2);
  assert.equal(memberStep(m3, drop, { leaveAfterDrops: 3 }), null);
  const back = memberStep(m3, keep, { now: now + 864e5 });
  assert.equal(back.drops, 0);
  assert.equal(back.fd, now); // found time and "via" stay
  assert.deepEqual(back.via, m1.via);
  assert.equal(memberStep(m1, { ...drop, hard: true }), null);
});

test('dailyStep: a run that replaces the same day counts no drop; after a change of the rules an app goes at once in any run', () => {
  const m = { why: 'identity "Gallery"', fl: [], fd: 1797600000000, via: [], base: false, drops: 0 };
  const [keep, drop, blocked] = [{ keep: true, why: 'identity "Gallery"', fl: [] }, { keep: false, why: 'title: "VPN"' }, { keep: false, hard: true, why: 'block' }];
  const step = (prev, v, o) => dailyStep(prev, v, { leaveAfterDrops: 3, now: m.fd + 864e5, ...o });
  assert.deepEqual([step(m, drop)?.drops, step(m, drop, { rerun: true })?.drops, step({ ...m, drops: 2 }, drop)], [1, 0, null]);
  assert.deepEqual([step(m, drop, { changed: true }), step(m, drop, { rerun: true, changed: true })], [null, null]);
  // a blocked app goes in any run; an app that fits stays; one that joins joins
  assert.deepEqual([step(m, blocked, { rerun: true }), step({ ...m, drops: 2 }, keep, { rerun: true }).drops, step(m, keep, { rerun: true, changed: true }).fd], [null, 0, m.fd]);
  assert.deepEqual([step(undefined, drop, { rerun: true }), step(undefined, keep, { rerun: true }).drops], [null, 0]);
});

test('followOk: new apps of any size, older apps from minInstallsOld', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const now = Date.parse('2026-12-18T12:00:00Z');
  const cal = followOf(TOPICS.calendar, cfg);
  assert.equal(cal.newDays, 30);
  assert.equal(cal.minInstallsOld, 100000);
  assert.equal(cal.leaveAfterDrops, 3); // from config.json "defaults"
  assert.equal(followOk({ rel: '2026-12-10', inst: 5 }, cal, now), true);
  assert.equal(followOk({ rel: '2026-10-01', inst: 50000 }, cal, now), false);
  assert.equal(followOk({ rel: '2026-10-01', inst: 100000 }, cal, now), true);
  assert.equal(followOk({ rel: null, inst: 500 }, cal, now), false);
  assert.equal(followOk({ rel: '2019-01-01', inst: 10 }, followOf(TOPICS.gallery, cfg), now), true); // gallery: all sizes
  assert.equal(isNewRel('2026-12-10', cal, now), true);
  assert.equal(isNewRel(Date.parse('2026-11-01'), cal, now), false);
  assert.equal(isNewRel(null, cal, now), false);
});

// A made-up topic with typed words, as "New topic" and "Edit topic" write it (words), besides hand-made rules.
const typed = (words, rules = {}) => compile({ id: 'x', words, rules: { genres: ['Entertainment'], ...rules } });
const title = (T, t, genre = 'Entertainment', o = {}) => classify({ appId: 'a.b', title: t, genre, ...o }, T, o.ctx).keep;

test('words: the typed title words bring an app in or leave it out, also beside hand-made rules', () => {
  const T1 = typed({ must: ['drama', 'mini show'], exclude: ['maker'] });
  assert.deepEqual(['Drama Box', 'Best DRAMAS', 'Mini Show TV', 'Sofa TV', 'Drama Maker', 'Melodrama Hub'].map((t) => title(T1, t)), [true, true, true, false, false, false]);
  // besides a hand-made pattern: either is enough; with "both" a title needs one of each
  const is = { is: '\\bplayer', genres: null };
  assert.deepEqual(['Video Box', 'HD Player', 'Sofa'].map((t) => title(typed({ must: ['video'] }, is), t)), [true, true, false]);
  assert.deepEqual(['Video Box', 'HD Player', 'HD Player: Video'].map((t) => title(typed({ must: ['video'] }, { ...is, both: true }), t)), [false, false, true]);
  // rules.like counts only while its word is typed
  const like = { like: { drama: '\\bshort series' } };
  assert.deepEqual([title(typed({ must: ['drama'] }, like), 'Short Series TV'), title(typed({ must: ['reels'] }, like), 'Short Series TV')], [true, false]);
  // an app whose description is mostly about a word that leaves out
  assert.equal(title(T1, 'Drama Box', 'Entertainment', { description: 'A drama maker. The best maker for makers: video maker, photo maker and more.' }), false);
});

test('rules.apart: a joined name is read word by word, only where a topic wants it', () => {
  assert.deepEqual(['FreeDrama', 'DashReels TV', 'HDVideo', 'DRAMA', 'drama tv'].map(apart), ['Free Drama', 'Dash Reels TV', 'HD Video', 'DRAMA', 'drama tv']);
  const w = { must: ['drama'], exclude: ['maker'] };
  assert.deepEqual([title(typed(w), 'FreeDrama'), title(typed(w, { apart: true }), 'FreeDrama'), title(typed(w, { apart: true }), 'DramaMaker')], [false, true, false]);
});

test('rules.clear: a clear title is enough in every other category, unless it only borrows the word', () => {
  const T0 = typed({ must: ['drama'] });
  const T1 = typed({ must: ['drama'] }, { clear: true });
  const all = ['Drama Box', 'Drama Wallpapers', 'Drama Ringtone', 'Sofa TV'];
  assert.deepEqual(all.map((t) => title(T0, t, 'Tools')), [false, false, false, false]);
  assert.deepEqual(all.map((t) => title(T1, t, 'Tools')), [true, false, false, false]);
  assert.deepEqual(all.map((t) => title(T1, t)), [true, true, true, false]); // (in the topic's own category as before)
  // a topic that is about such a word keeps it
  assert.equal(title(typed({ must: ['ringtone'] }, { clear: true }), 'Best Ringtone', 'Tools'), true);
  // hand-made: { is, for, not }; a typed word that `is` was not made for is enough too
  const T2 = typed({ must: ['drama', 'episodes'] }, { clear: { is: '\\bshort drama', for: ['drama'], not: '\\bchat' } });
  assert.deepEqual(['Drama Box', 'Short Drama Box', 'Daily Episodes', 'Short Drama Chat'].map((t) => title(T2, t, 'Tools')), [false, true, true, false]);
});

test('rules.about: an app without a topic word, by the first lines of its description; a row without one only from the topic\'s own lists', () => {
  const about = { yes: '\\bshort dramas?', not: '\\bnovel', genres: ['Entertainment', 'Tools'], chars: 60 };
  const T1 = typed({ must: ['drama'] }, { about });
  const at = (t, d, genre = 'Entertainment', ctx = {}) => classify({ appId: 'a.b', title: t, genre, description: d }, T1, ctx);
  const text = 'Watch short dramas every day, new ones each week.';
  assert.deepEqual([at('GoodTV', text).keep, at('GoodTV', text).fl], [true, ['by-text']]);
  assert.equal(at('GoodTV', text, 'Tools').keep, true); // (another category of the list)
  assert.deepEqual([at('GoodTV', text, 'Finance').keep, at('Novel TV', text).keep, at('GoodTV', `${'Watch films and series. '.repeat(4)}${text}`).keep], [false, false, false]);
  assert.deepEqual([at('GoodTV', '').keep, at('GoodTV', '', 'Entertainment', { own: true }).keep, at('GoodTV', '', 'Entertainment', { own: true }).fl], [false, true, ['unchecked', 'by-text']]);
  // about.word: only while that word is a typed one
  const W = (must) => typed({ must }, { about: { ...about, word: 'drama' } });
  assert.deepEqual([W(['drama']), W(['reels'])].map((T2) => title(T2, 'GoodTV', 'Entertainment', { description: text })), [true, false]);
  // about.first: a film service that has them too stays out; one that names the topic first in one of the two texts does not
  const T3 = typed({ must: ['drama'] }, { about: { ...about, chars: 200, first: '\\bmovies?\\b' } });
  const film = (summary, description) => title(T3, 'GoodTV', 'Entertainment', { summary, description });
  assert.deepEqual([film('Watch movies & short dramas', ''), film('All movies', 'Movies, series and short dramas.'), film('All movies', 'Good movies.')], [false, false, false]);
  assert.deepEqual([film('Short dramas and movies', 'Movies and short dramas.'), film('Shows & movies', text), film('', text), film('Fun', text)], [true, true, true, true]);
});

test('rules.about: title, not, veto, far: a weaker title word is needed, and words that keep an app out', () => {
  const about = { yes: '\\bcaller id\\b', title: 'phone|contact', not: '\\bbackup', veto: '\\boffice phone', genres: ['Social', 'Tools'], chars: 40, far: 80 };
  const T1 = compile({ id: 'x', words: { must: ['call'] }, rules: { genres: ['Social'], about } });
  const is = (l, genre = 'Tools') => l.map(([t, description]) => title(T1, t, genre, { description }));
  const text = 'A dialer with caller id for everybody.';
  assert.deepEqual(is([['My Contacts', text], ['My Friends', text], ['Contacts Backup', text], ['Phone Plus', 'Caller id for your office phone.'], ['Phone Plus', 'A dialer for everybody.']]), [true, false, false, false, false]);
  // far: as many characters in the topic's own categories
  const late = `${'Fast and simple. '.repeat(3)}${text}`;
  assert.deepEqual([is([['My Contacts', late]]), is([['My Contacts', late]], 'Social')], [[false], [true]]);
  // a row whose page is not there: only from the topic's own lists, and only with such a title
  const row = (t) => classify({ appId: 'a.b', title: t, genre: 'Tools' }, T1, { own: true });
  assert.deepEqual(['My Contacts', 'My Friends', 'Contacts Backup'].map((t) => row(t).keep), [true, false, false]);
  // the flags tell a title without a topic word from one with it (the page says why the app is there)
  assert.deepEqual(['My Contacts', 'Phone Call'].map((t) => classify({ appId: 'a.b', title: t, genre: 'Tools', description: text }, T1, {}).fl), [['by-text'], ['by-text', 'named']]);
});

test('rules.about.named: a title with the topic and something else, in another category, needs a description that names the topic', () => {
  const rules = { genres: ['Entertainment'], clear: { is: '\\bshort drama', not: '\\bplayer' }, about: { yes: '\\bshort dramas?', not: '\\bplayer', veto: '\\bno dramas', named: { not: '\\bmusic', chars: 60, games: true } }, not: { other: { title: '\\bmaker' } } };
  const at = (Tx, t, genre, o = {}) => classify({ appId: 'a.b', title: t, genre, ...o }, Tx, {});
  const T1 = compile({ id: 'x', words: { must: ['drama'] }, rules });
  const d = { description: 'Short dramas and a player for your videos.' };
  const v = at(T1, 'Short Drama & Player', 'Tools', d);
  assert.deepEqual([v.keep, v.fl], [true, ['by-text', 'named']]);
  assert.deepEqual(at(T1, 'Short Drama & Player', 'Tools').fl, ['unchecked', 'by-text', 'named']); // (a row: its page is read)
  const no = [['Short Drama & Player', { description: 'A player for your videos.' }], ['Short Drama Music Player', d], ['Short Drama Maker & Player', d], ['Sofa Player', d], ['Short Drama & Player', { description: `${'A player for videos. '.repeat(4)}Short dramas too.` }], ['Short Drama & Player', { description: 'Short dramas? No dramas here.' }]];
  assert.deepEqual(no.map(([t, o]) => at(T1, t, 'Tools', o).keep), Array(6).fill(false));
  // a game category: by the short description only, and only where the topic wants it
  const g = (Tx, summary) => at(Tx, 'Drama Night', 'Puzzle', { genreId: 'GAME_PUZZLE', summary, ...d }).keep;
  const T2 = compile({ id: 'x', words: { must: ['drama'] }, rules: { ...rules, about: { ...rules.about, named: { chars: 60 } } } });
  assert.deepEqual([g(T1, 'Watch short dramas'), g(T1, 'A puzzle a day'), g(T2, 'Watch short dramas')], [true, false, false]);
});

// A live topic file with the title words that were typed for it (the admin can change them in the panel); null: it is gone.
const live = (id, must) => {
  const f = path.join(ROOT, `topics/${id}.json`);
  return fs.existsSync(f) ? compile({ ...JSON.parse(fs.readFileSync(f, 'utf8')), words: { must } }) : null;
};

test('topics/*.json: an app that says the topic\'s job comes in, whatever its name; its neighbours stay out', () => {
  // [category, title, what it says about itself]
  const CASES = {
    alarm: {
      must: ['alarm clock', 'stopwatch'],
      in: [
        ['Tools', 'Clock', 'The Clock app has alarms, world clock, stopwatch and timer.'],
        ['Lifestyle', 'Sleep Well: Smart alarm', 'A sleep tracker with a smart alarm.'],
        ['Productivity', 'WakeBox', 'The alarm clock for heavy sleepers.'],
        ['Health & Fitness', 'Zen Timer', 'Timer, stopwatch and alarm clock in one.'],
        ['Tools', '時計', 'シンプルなアラームとタイマー。毎朝使えます。よく聞こえる音です。'],
        ['Productivity', 'Fajr WakeUp Alarm', 'A loud alarm clock for heavy sleepers who get up early.'],
        ['Lifestyle', 'Nap Alarm', 'A quiet alarm that wakes you through your earphones.'],
        ['Tools', 'Alarm & Reminder', 'Wake up at once: loud alarms with a short quiz.'],
        ['Health & Fitness', 'Sleep Sounds & Alarm', 'White noise, and a soft alarm to wake you.'],
        ['Tools', 'Cronómetro', 'A simple stopwatch.'],
      ],
      out: [
        ['Productivity', 'Reminder with Alarm', 'An alarm clock for your tasks.'],
        ['Tools', 'Work Clock', 'Clock in and out; an alarm rings when the shift ends.'],
        ['Tools', 'Boat Alarm', 'An alarm that rings when the boat moves.'],
        ['Tools', 'Clock Wallpapers', 'A clock on your screen, with an alarm clock.'],
        ['Tools', 'Battery Full Alarm', 'An alarm clock for your battery.'],
        ['Tools', 'Motion Alarm', 'An alarm app against intruders.'],
        ['Productivity', 'Shift Clock', 'Clock in and out. Employees also get an alarm clock.'],
        ['Tools', 'Boxing Timer', 'Rounds, stopwatch and pauses.'],
        ['Business', 'Clock', 'An alarm clock for your team.'],
        ['Tools', 'Sofa', 'An alarm clock with a sofa.'],
        ['Lifestyle', 'Casa Alarmas', 'Your home or business alarm: the Casa Alarms app turns it on and off.'],
        ['Lifestyle', 'Namaz Alarm Times', 'Prayer times with a real alarm clock.'],
      ],
    },
    'phone-call-and-caller-id': {
      must: ['call'],
      in: [
        ['Communication', 'Getcontact', 'Caller ID, spam call and SMS blocker.'],
        ['Tools', 'Phone by Google', 'Phone calls with spam protection, caller ID and more.'],
        ['Communication', 'Contacts', 'Your contacts and a phone dialer in one app.'],
        ['Tools', 'Should I Answer?', 'Blocks unwanted calls and tells you who is calling.'],
        ['Tools', 'Number Locator - Caller Search', 'Caller ID: find out who called you.'],
        ['Tools', 'كاشف الارقام', 'The number detector shows the names saved for a number.'],
        ['Communication', 'دليل الجوال', 'تطبيق لمعرفة هوية المتصل بسرعة'],
        ['Tools', 'شماره یاب', 'مزاحم یاب آنلاین با اسم'],
      ],
      out: [
        ['Communication', 'Contacts Backup', 'Dialer and caller ID with a copy of your contacts.'],
        ['Tools', 'دليل المدينة', 'A city guide with shops and cafes.'],
        ['Communication', 'Zip Phone', 'A VoIP dialer for every network.'],
        ['Communication', 'Second Phone Number', 'A second line with caller ID.'],
        ['Business', 'Phone Desk', 'Caller ID and call recording for your office phone.'],
        ['Tools', 'SMS Blocker', 'Blocks spam calls and messages.'],
        ['Tools', 'Find my phone by clap', 'Finds your phone. With caller ID.'],
        ['Tools', 'Phone Cleaner', 'Cleans your phone, with a call recorder.'],
        ['Tools', 'Contacts', 'All your contacts, sorted.'],
        ['Tools', 'Clone My Phone', 'Moves your data to a new phone. Caller ID.'],
        ['Tools', 'أكواد الهاتف', 'Copy a code of your network or open it in the dialer.'],
      ],
    },
    message: {
      must: ['messages', 'message', 'sms'],
      in: [
        ['Communication', 'QKSMS', 'A beautiful text messaging app.'],
        ['Communication', '＋メッセージ（プラスメッセージ）', 'Send photos with just a phone number.'],
      ],
      out: [
        ['Communication', 'BulkSMS', 'The SMS app for thousands of people.'],
        ['Communication', 'VerifySMS', 'An SMS app for verification codes.'],
        ['Communication', 'TempSMS', 'An SMS app with temporary numbers.'],
        ['Communication', 'メッセージカード', 'Cards for birthdays and weddings.'],
      ],
    },
    calendar: {
      must: [],
      in: [
        ['Lifestyle', 'Mahalaxmi Dindarshika 2026', 'The Marathi almanac.'],
        ['Books & Reference', 'KALNIRNAY 2026', 'Festivals, tithi and muhurat for the whole year.'],
        ['Productivity', 'Shift Planner', 'A shift calendar for nurses and night workers.'],
        ['Tools', 'Holidays 2027', 'A calendar with the public holidays of every country.'],
        ['Education', 'Kalender Bali 2027', 'All holy days of the year.'],
      ],
      out: [
        ['Lifestyle', 'Kalnirnay Rashi Bhavishya', 'Your horoscope for every day.'],
        ['Productivity', 'Family Organizer', 'A shared calendar and lists for the whole family.'],
        ['Business', 'Shift Pay', 'A shift calendar that counts your pay.'],
        ['Productivity', 'Shift Plus', 'A shift calendar and timesheets.'],
        ['Productivity', 'Duty List', 'A list of duties, synced with your calendar.'],
        ['Tools', 'Local News', 'A calendar of your town.'],
      ],
    },
    'short-drama': {
      must: ['shorts', 'drama', 'reels', 'daily episodes'],
      in: [
        ['Tools', 'Short Drama & Video Player', 'Watch short dramas and play your own videos.'],
        ['Books & Reference', 'ReelStory: Short Drama & Novel', 'Short dramas and stories, new every day.'],
        ['Entertainment', 'HappyShort', 'Watch short dramas, one minute an episode.'],
        ['Video Players & Editors', 'TopShows', 'Original vertical series for your phone.'],
        ['Entertainment', 'Scroll Dramas', 'Dramas that you scroll through.'],
        ['Entertainment', 'HoneyShow', 'Bite-sized dramas, big emotions.'],
      ],
      out: [
        ['Video Players & Editors', 'AI Short Drama Maker', 'Makes short dramas out of your text.'],
        ['Tools', 'AdSkip', 'Skips the ads of short drama apps.'],
        ['Entertainment', 'MovieHub', 'Movies, web series and short dramas.'],
        ['Entertainment', 'ToonBox: Webtoons', 'Comics and short dramas.'],
        ['Music & Audio', 'Drama Ringtones', 'The songs of your short dramas.'],
        ['Casino', 'Reel Slots', 'Spin the reels.'],
        ['Lifestyle', 'Sofa Home', 'Works with the 100, the 200 and the Mini series robots.'],
        ['Productivity', 'QR Booster', 'A QR code scanner and a short drama hub.'],
        ['Entertainment', 'ShowInfo', 'Information and helpful guides related to short dramas.'],
        ['Entertainment', 'Storia', 'AI chat with your heroes: every scene is like a short drama.'],
      ],
    },
    'video-player': {
      must: ['player'],
      in: [
        ['Tools', 'DG Player Plus', 'A video player for all formats.'],
        ['Entertainment', 'Rich Format Player', 'Plays all your videos in HD, without a connection.'],
        ['Video Players & Editors', 'Reproductor de Video', 'Todos los formatos, sin conexión.'],
      ],
      out: [
        ['Tools', 'Smart Player', 'A video player for your M3U playlists.'],
        ['Entertainment', 'IPTV Player', 'A video player for TV channels.'],
        ['Tools', 'MP3 Player', 'A player for music and videos: also a video player.'],
        ['Tools', 'Star Player', 'A video player for e-learning.'],
        ['Tools', 'Slideshow Player', 'Your photos as a video, with a video player.'],
        ['Tools', 'Swift Player', 'Songs and videos: a music and video player.'],
      ],
    },
  };
  for (const [id, c] of Object.entries(CASES)) {
    const Tx = live(id, c.must);
    if (!Tx) continue;
    const wrong = (l, keep) => l.map(([genre, t, summary]) => [t, classify({ appId: 'a.b', title: t, genre, summary, description: 'The rest of the text says nothing about it.', ...(genre === 'Casino' ? { genreId: 'GAME_CASINO' } : {}) }, Tx, {})]).filter(([, v]) => v.keep !== keep).map(([t, v]) => `${t}: ${v.why}`);
    assert.deepEqual({ in: wrong(c.in, true), out: wrong(c.out, false) }, { in: [], out: [] }, id);
  }
});

test('topics/short-drama.json, gallery.json: names that only borrow the word stay out', () => {
  const is = (T, genre, l) => l.map((t) => classify({ appId: 'a.b', title: t, genre, summary: 'An app of its kind.', description: 'Text that says nothing about it.' }, T, {}).keep);
  const D = live('short-drama', ['shorts', 'drama', 'reels', 'daily episodes']);
  if (D) {
    assert.deepEqual(is(D, 'Entertainment', ['NoDramaVPN', 'DRAMA LIVE | دراما لايف', 'Mobile Pemkab Indrama', 'Indramayu TV', 'ReelMotion Video Studio', 'KDrama Quotes', 'K-drama Quiz', 'HydraMate: Smart Video Loader']), Array(8).fill(false));
    // other languages' words for a drama series, in the names of apps; elsewhere they are names of places and events
    assert.deepEqual(is(D, 'Entertainment', ['Meu Dorama', 'Nonton Drakor Sub ID', 'Drachin Baru', 'Дорамы онлайн']), Array(4).fill(true));
    assert.deepEqual(is(D, 'Lifestyle', ['Dorama Club', 'Doramas Familias', 'Drakor (Automation)']), Array(3).fill(false));
    assert.deepEqual(is(D, 'Entertainment', ['InDrama - Short Drama', 'MelodramaTV', 'DramaStudio: Reel Short Drama', 'Asian Drama & Football', 'Drama Live: Short Series']), Array(5).fill(true));
  }
  const G = live('gallery', []);
  if (G) {
    assert.deepEqual(is(G, 'Photography', ['Figurinhas - Álbum da Copa', 'Album Mundial 2026', 'Album Tracker: Sticker & Card', 'AI Album Cover Generator']), Array(4).fill(false));
    assert.deepEqual(is(G, 'Photography', ['Album - Images & Videos', 'Gallery: Photo Album', 'Gallery']), Array(3).fill(true));
  }
});

test('classify: "none" marks a name that says nothing of the topic, never one that names what the topic leaves out', () => {
  const T = Object.fromEntries(loadTopics(ROOT).map((t) => [t.id, compile(t)]));
  const none = (t, title, genre, over = {}) => classify({ appId: 'x.y', title, genre, summary: 'Moments that stay', description: 'Moments that stay with you.', ...over }, T[t]).none === true;
  // no topic word in the title (also in a category the topic does not take, or when only the app's id names the topic)
  assert.ok(none('short-drama', 'StoryBox - Deep Emotions', 'Entertainment'));
  assert.ok(none('phone-call-and-caller-id', 'Omena - Live video chat', 'Social'));
  assert.ok(none('gallery', 'Moments', 'Tools'));
  assert.ok(none('gallery', 'Moments', 'Photography', { appId: 'x.gallery' }));
  assert.ok(none('arrow', 'Amazing Out', 'Puzzle'));
  // the title names the topic together with something else, a kept app, a blocked id
  assert.ok(!none('gallery', 'Gallery Vault: Hide Photos', 'Photography'));
  assert.ok(!none('short-drama', 'Short Drama Maker', 'Entertainment'));
  assert.ok(!none('calendar', 'Birthday Calendar', 'Productivity'));
  assert.ok(!none('gallery', 'Gallery', 'Photography'));
  assert.ok(!none('short-drama', 'NoDramaVPN', 'Tools', { appId: 'com.nodramavpn.android' }));
});

test('topics/calendar.json: to-do lists, notes and habits with a calendar in the name come in, after the calendars', () => {
  const C = live('calendar', []);
  if (!C) return;
  const is = (l) => l.map((t) => classify({ appId: 'a.b', title: t, genre: 'Productivity', summary: 'Tasks, notes, habits and routines, all in one to-do list.', description: 'Tasks and notes.' }, C, {}).keep);
  assert.deepEqual(is(['Plan It: To Do List & Calendar', 'Calendar Notes', 'Habit Calendar', 'Lockscreen Calendar', 'SHIFTAR: Shift Calendar']), Array(5).fill(true));
  assert.deepEqual(is(['Plan It: To Do List', 'Habit Tracker', 'Iftar Calendar', 'Period Calendar & Notes', 'Kalender Kehamilan', 'Birthday Calendar']), Array(6).fill(false));
  assert.deepEqual(['Plan It: To Do List & Calendar', 'Habit Calendar', 'Notes Calendar', 'Calendar Notes', 'Calendar: Tasks & Events', 'Ortodox Calendar'].map((t) => isFirst(C, t)), [false, false, false, true, true, true]);
});

test('topics/phone-call-and-caller-id.json, topics/message.json: apps that only borrow the word come after the others or stay out', () => {
  const P = live('phone-call-and-caller-id', ['call']);
  const M = live('message', ['messages', 'message', 'sms']);
  const first = (T, l) => l.map(([t, g = 'Communication']) => isFirst(T, t, g));
  if (P) {
    const main = [['Phone Dialer'], ['Caller ID & Spam Blocker', 'Entertainment'], ['Call Recorder', 'Lifestyle'], ['Call Blocker', 'Business'], ['Full Screen Video Caller ID'], ['Call + Text Unlimited', 'Social'], ['WiFi Calling'], ['Best Caller: Caller ID & Chat']];
    const extra = [['Omena - Live Video Call', 'Social'], ['Omena: Video Calls & Chat'], ['Fake Video Call Prank'], ['Santa Claus Call'], ['Fake Caller ID'], ['ZenDesk Call', 'Business'], ['Conference Call CRM']];
    assert.deepEqual([first(P, main), first(P, extra)], [main.map(() => true), extra.map(() => false)]);
    // other meanings of "caller" and "calling", in every category
    const keep = (t, genre) => classify({ appId: 'a.b', title: t, genre, summary: 'A caller for every game.', description: '' }, P, {}).keep;
    for (const [t, g] of [['Bingo Caller: 75 & 90 Ball', 'Entertainment'], ['Bingo Caller', 'Communication'], ['Darts Scorer & Caller', 'Sports'], ['Jesus Calling Devotional', 'Books & Reference'], ['TaxiCaller Driver', 'Maps & Navigation'], ['Roll Call', 'Business']]) assert.equal(keep(t, g), false, t);
    for (const [t, g] of [['Caller ID & Block', 'Entertainment'], ['Phone Dialer: Contacts & Calls', 'Communication']]) assert.equal(keep(t, g), true, t);
  }
  if (M) {
    const main = [['Messages'], ['Messages: SMS Texting App', 'Finance'], ['SMS Messenger'], ['Recover Deleted Messages', 'Tools'], ['Color SMS: Custom Messenger', 'Productivity'], ['Secure SMS Messages']];
    const extra = [['Pink SMS Theme', 'Personalization'], ['SMS Keyboard Background', 'Tools'], ['Good Morning Messages & Wishes'], ['Friendship SMS Text Message'], ['School SMS', 'Education'], ['Message Library', 'Books & Reference']];
    assert.deepEqual([first(M, main), first(M, extra)], [main.map(() => true), extra.map(() => false)]);
  }
});

test('stays: an app judged again without its page, after the topic was changed', () => {
  const now = Date.UTC(2026, 11, 28);
  const T1 = typed({ must: ['drama'], exclude: ['maker'] });
  const a = { id: 'a.b', t: 'Drama Box', genre: 'Entertainment', rel: '2025-01-01', inst: 5000 };
  assert.deepEqual([stays(a, T1), stays({ ...a, t: 'Drama Maker' }, T1), stays({ ...a, t: 'Sofa' }, T1), stays({ ...a, genre: 'Tools' }, T1)], [true, false, false, false]);
  // the size of older apps; a new one of any size
  const F = { newDays: 30, minInstallsOld: 10000 };
  assert.deepEqual([stays(a, T1, F, now), stays({ ...a, inst: 10000 }, T1, F, now), stays({ ...a, rel: '2026-12-20', inst: 0 }, T1, F, now)], [false, true, true]);
  // in the topic by its description, its id or a search rank: its title says nothing, so only a word that leaves out counts
  for (const f of ['by-text', 'by-id', 'by-rank']) assert.deepEqual([stays({ ...a, t: 'Sofa', fl: [f] }, T1), stays({ ...a, t: 'Sofa Maker', fl: [f] }, T1)], [true, false], f);
  const T2 = typed({ must: ['drama'] }, { block: ['a.b'], allow: ['c.d'] });
  assert.deepEqual([stays({ ...a, fl: ['by-text'] }, T2), stays({ ...a, id: 'c.d', t: 'Sofa' }, T2)], [false, true]);
});

test('isMain: 100,000 installs, or released in the last 60 days with 1,000; the others are small apps', () => {
  const now = Date.UTC(2026, 11, 28);
  const is = [['2026-11-10', 1000], ['2026-11-10', 999], ['2026-10-01', 99999], ['2020-01-01', 100000], [null, 5000], [null, 200000]].map(([rel, inst]) => isMain({ rel, inst }, now));
  assert.deepEqual(is, [true, false, false, true, false, true]);
});

test('topicKeys: rules and search terms are fingerprinted separately; oldData spots the old tracker data', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const g = TOPICS.gallery;
  const k = topicKeys(g, cfg);
  assert.deepEqual(topicKeys(JSON.parse(JSON.stringify(g)), cfg), k);
  const r2 = topicKeys({ ...g, rules: { ...g.rules, allow: ['com.myalbum.appv4'] } }, cfg);
  assert.ok(r2.h !== k.h && r2.f === k.f);
  const f2 = topicKeys({ ...g, find: { ...g.find, quickTerms: [...g.find.quickTerms, 'album app'] } }, cfg);
  assert.ok(f2.h === k.h && f2.f !== k.f);
  assert.notEqual(topicKeys({ ...g, follow: { ...g.follow, minInstallsOld: 1000 } }, cfg).h, k.h);
  assert.deepEqual(topicKeys(g, { ...cfg, defaults: { ...cfg.defaults, risingMinDaily: 500 } }), k); // page settings do not count
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pt-old-'));
  try {
    assert.equal(oldData(tmp, {}), null);
    assert.equal(oldData(tmp, { a: { t: 'x', topics: { gallery: {} } } }), null);
    assert.match(oldData(tmp, { a: { t: 'x' }, b: { t: 'y' } }), /topics/);
    fs.mkdirSync(path.join(tmp, 'data'));
    fs.writeFileSync(path.join(tmp, 'data/ignored.json'), '{}');
    assert.match(oldData(tmp, { a: { t: 'x', topics: { gallery: {} } } }), /ignored\.json/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('topic files: order, ids, owner settings', () => {
  assert.deepEqual(loadTopics(TROOT).map((t) => t.id), ['gallery', 'calendar', 'pdf-reader']);
  assert.deepEqual(loadTopics(TROOT).map((t) => t.label), ['Gallery', 'Calendar', 'PDF reader']);
  // the live topic files (added and removed from the page) all load
  assert.ok(loadTopics(ROOT, { all: true }).length >= 1);
  for (const t of Object.values(TOPICS)) {
    assert.ok(t.about && t.find.rankTerm && t.find.coreTerms.length && t.find.quickTerms.length && t.find.chartCategories.length, t.id);
    assert.ok(t.find.coreTerms.every((x) => typeof x === 'string'), t.id);
    assert.equal(t.follow.newDays, 30, t.id);
    for (const [term, country, lang] of t.find.local) assert.ok(term && /^[a-z]{2}$/.test(country) && /^[a-z]{2}$/.test(lang), `${t.id} ${term}`);
  }
  assert.equal(TOPICS.gallery.follow.minInstallsOld, 0);
  // seeds that mostly bring vault apps are gone
  for (const s of ['gallery vault', 'gallery lock', 'hide photos']) assert.ok(!TOPICS.gallery.find.seedTerms.includes(s), s);
  // the gallery "sharing" exclude group is on (shared family albums are out)
  assert.ok(TOPICS.gallery.rules.not.sharing);
});

// Preinstalled apps ("pre" on the page, scripts/build.mjs): the topics' "preinstalled" lists (Google's apps only by
// those lists), then the phone makers' package prefixes of config.json counts.preinstalledPrefixes, less the phone
// makers' apps people download (counts.notPreinstalled).
test('preinstalled: topic lists, phone maker prefixes less the downloaded ones; Google apps only by the lists', () => {
  const cfg = { geo: { preinstalled: ['x.y'] }, counts: { preinstalledPrefixes: ['com.samsung.', 'com.coloros.', 'com.xiaomi.', ''], notPreinstalled: ['com.xiaomi.smarthome', 'com.coloros.gallery3d', 7] } };
  const pre = preinstalledTest(cfg, [{ preinstalled: ['com.nothing.gallery', 'com.coloros.gallery3d'] }, { preinstalled: 'not a list' }, null]);
  assert.equal(pre('x.y'), true);
  assert.equal(pre('com.nothing.gallery'), true);
  assert.equal(pre('com.samsung.android.calendar'), true);
  assert.equal(pre('com.xiaomi.gallery'), true);
  // a download with a phone maker's prefix: not preinstalled; a topic list says otherwise: the list wins
  assert.equal(pre('com.xiaomi.smarthome'), false);
  assert.equal(pre('com.coloros.gallery3d'), true);
  // Google's apps: only when a list has them
  assert.equal(pre('com.google.android.apps.photos'), false);
  assert.equal(pre('com.googleandroid.gallery'), false);
  assert.equal(pre('com.samsungx.gallery'), false);
  assert.equal(pre('com.amazon.clouddrive.photos'), false);
  assert.equal(pre(undefined), false);
  assert.equal(preinstalledTest({}, [])('com.samsung.android.calendar'), false);
  // the real settings, the test topics and the live message topic: the phone makers' system apps and the Google apps
  // the topics list, not other apps and not Google's or the phone makers' Play Store downloads
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'topics/message.json'), 'utf8'));
  const real = preinstalledTest(JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')), [...Object.values(TOPICS), live]);
  for (const id of ['com.sec.android.gallery3d', 'com.miui.gallery', 'com.oplus.calendar', 'com.vivo.gallery', 'com.huawei.photos', 'com.transsion.calendar', 'com.motorola.gallery', 'com.oneplus.gallery', 'com.google.android.apps.photos', 'com.google.android.apps.photosgo', 'com.google.android.calendar', 'com.google.android.apps.messaging'])
    assert.equal(real(id), true, id);
  for (const id of ['com.simplemobiletools.gallery.pro', 'com.amazon.clouddrive.photos', 'com.samsungsoft.x', 'com.google.android.apps.photos.clone', 'com.google.android.apps.authenticator2', 'com.google.android.apps.tasks', 'com.google.android.apps.chromecast.app', 'com.google.android.apps.classroom', 'com.google.android.apps.photos.scanner', 'com.nothing.smartcenter', 'com.xiaomi.smarthome', 'com.xiaomi.wearable'])
    assert.equal(real(id), false, id);
});
