// After call (scripts/aftercall.mjs: how an app with such a screen is recognised; scripts/aftercall-job.mjs: the daily job) with
// made-up apps, answers of Google Play and stores: no network, no tesseract.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { judge, named, ownCalls, permsCall, permsOf, shown, tookOut, worthReading } from './aftercall.mjs';
import { askApps, dueApps, forget, load, marksOf, newState, picture, pictures, readPictures, reader, run, saveAll, take, today, unpack, wanted } from './aftercall-job.mjs';
import { DAY } from './play.mjs';

const say = (d, o = {}) => named({ t: 'My app', g: 'Tools', d, ...o });

// ---- The rules

test('named: the screen by its names, in the short text or the description; the sentence and its words are given', () => {
  const yes = {
    'After Call Screen: Access your messages right after a call.': 'After Call Screen',
    'See who called with our after-call feature and act at once.': 'after-call',
    'The aftercall menu opens your photos in one tap, every time.': 'aftercall menu',
    'Enjoy a smart Call End Screen with quick replies and notes.': 'Call End Screen',
    'Caller end screen with shortcuts to your calendar and tasks.': 'Caller end screen',
    'Quick post-call actions let you set a reminder or a note.': 'post-call actions',
    'Shows an end of call summary with your next events of the day.': 'end of call summary',
    'A small window after every call shows your alarms of the day.': 'window after every call',
  };
  for (const [d, w] of Object.entries(yes)) assert.deepEqual([say(d)?.w, say(d)?.sure, say(d)?.q], [w, 1, d], d);
  assert.equal(say('', { s: 'Gallery with after call screen' }).w, 'after call screen');
  // the heading of a part of the text, with the sentence below it
  assert.deepEqual(say('Many themes.\n📞 After Call\nSee your notes when you need them most.\nFree.'), { q: 'After Call: See your notes when you need them most.', w: 'After Call', sure: 1 });
  // a whole sentence is shown before a heading, also when it stands further down
  assert.equal(say('★ After Call Screen\nThe after call screen shows your events of today and tomorrow.').q, 'The after call screen shows your events of today and tomorrow.');
  assert.equal(say('Post-call menu\n\nMore\nOur after-call screen opens your gallery as soon as you hang up the phone.').q, 'Our after-call screen opens your gallery as soon as you hang up the phone.');
});

test('named: only a sentence of something after calls counts less, and not at all in apps with calls of their own', () => {
  const d = 'Your calendar appears right after every call, so nothing is forgotten.';
  assert.deepEqual(say(d), { q: d, w: 'after every call', sure: 0 });
  assert.equal(say('Take a note when the call ends without opening the app.').sure, 0);
  assert.equal(say('Block a number as soon as you hang up on someone.'), null);
  assert.equal(say('Block a number immediately after hanging up the phone.').w, 'after hanging up');
  for (const o of [{ g: 'Social' }, { g: 'Medical' }, { g: 'Casual', gm: 1 }]) assert.equal(say(d, o), null, JSON.stringify(o));
  // its name counts there too
  assert.equal(say('With after call screen.', { g: 'Social' }).sure, 1);
});

test('named: what only looks like it is nothing', () => {
  for (const d of [
    'Return to the lock screen when the call ends.',
    'Music resumes after the call.',
    'Recording stops after the call.',
    'You can rate your doctor after each call.',
    'Fans of After Call of Duty tournaments meet here.',
    'Our after call center hours are from 9 to 5.',
    'There is no after-call screen in this app.',
    'We never show an after call screen with ads.',
    'Free of annoying after call screens.',
    'It works without any after-call screen.',
    'Look after\ncall screen themes', // two lines
    'Call us after 5 pm.',
    'A calendar for everyone.',
    '',
  ])
    assert.equal(say(d), null, d);
  assert.equal(say('Prank your friends with a fake after call screen.'), null);
  assert.equal(say('Funny after call screen.', { t: 'Prank Call' }), null);
  // one that can be turned off is there; "never miss" is no "never", "without opening the app" no "without"
  for (const d of ['You can turn off the after call screen.', 'Never miss a message with the after call overview.', "Don't forget anything with the after call screen.", 'Reply without opening the app from the after call menu.', 'All free of charge, even the after call screen.', 'No more missed events: after call screen.'])
    assert.equal(say(d)?.sure, 1, d);
});

test('named: at most 200 signs are kept, with the words that name it in them', () => {
  const far = `${'Many good things come with this app and all of them are free of charge, '.repeat(4)}even an after call screen with your notes and more.`;
  const near = `The after call screen gives you ${'many good things that come with this app, '.repeat(6)}all free.`;
  for (const d of [far, near]) {
    const { q, w } = say(d);
    assert.ok([...q].length <= 200 && q.includes(w), q);
  }
  assert.match(say(far).q, /^….*after call screen/);
  assert.match(say(near).q, /^The after call screen .*…$/);
});

test("tookOut: \"What's new\" says that it was removed (not that something of it was fixed)", () => {
  for (const s of ['Removed the After-Call feature', 'After call screen removed.', '- UI fixes\n- Post-call screen has been removed', 'No longer shows a call end screen']) assert.equal(tookOut(s), true, s);
  for (const s of ['Added after call screen', 'Fixed a crash in the after call screen', 'Removed ads. Bug fixes.', 'After call\nRemoved old themes', '', null, undefined]) assert.equal(tookOut(s), false, String(s));
});

test('shown: the words read from a screenshot: the name of the screen, or one call that is over, with its length or what to do next', () => {
  for (const w of ['AFTER CALL SCREEN 10:41', 'Smart Features After Every Call', 'POST CALL FEATURE', 'Smart Call End Screen', 'Call Ended Unknown Number 00:12', 'Call is over. Send a message', 'Private Number e Duration: 02:00 Themes', 'Unknown number 0:32 Duration']) assert.equal(shown(w), true, w);
  for (const w of ['Incoming call John Smith', 'Duration 3:20 of the video', 'After party Call us', 'Private vault', 'Call Ended 00:12', '']) assert.equal(shown(w), false, w);
  // (real ones, with the mistakes of the reading)
  for (const w of [
    'Caller ID John Smith +1555-123-4567 Duration: 02:05 Incoming call 12 Mar 18:45 ak od = he a 4 WY wS',
    '= 11:02 Missed call Duration: 00:04 Send Message Send Message to anyone with easy! View Message View Unread Message by just one tap! Good morning! Today, the sun rises at 6:56 AM',
    'Call Summary 1143 all> = Amelia Jones nc ning call @ Just now (10:26 AM) A > Q © Block this number? inbox Julia Hunt 1 mi Hey, | am waiting for you outside.',
    'Call Summary 9:41 as e@ Jordan Miller Mobile, 629 o Q Choose a quick action Send a quick reply oO l nkno youll get back soon Schedule a message',
    'Private Number 12:00 L Send Messages Te 1 1 t ges schedule Messa: Mis e SS WS',
    'Smart Call Timer Automatically end calls with a custom timer e 9:30 Outgoing Call © x Outgoing Thu, 9:29 AM - 0:15, os HH QUICK TIMERS 15min 30 min',
  ]) assert.equal(shown(w), true, w);
  // statistics, a call list, a call that goes on, a message app's list, the notes of a call
  for (const w of [
    'Get Call Statistics Insights Call Statistics Ue @ Incoming © Cutgoing Missed Calls Unanswered Cal Duration &G 03320 Gj 0203 & _ incoming Calls + — & utgcing ca Z',
    'John Miller Mobile +1415 555 018 6 Recent Call 24 Outgoing Calls 14 Incoming 10 Total Duration 4h 32m',
    'om e a Noah Call outgoing call Duration 10:20 ,',
    'Incoming call John Smith +1 555 123 4567 Duration 00:12 Mute Keypad Speaker',
    'Track Recent Call History 9:41 Recent All Missed Fiona Mehta Incoming Call + 04:10 AM Quinn Dai Missed Call Yesterday +1 (202) 555-0171',
    'Block Unwanted Messages Blocked Contacts Unknown Number Yesterday Calls from blocked sender only. Send message',
    'Call summary Get the call summary and recording',
    'Block this number? Yes No',
    // (a call of the app itself is over)
    'Call ended Q Thanks for talking You talked for 1:55. Your feedback helps make the next conversation better. 2] How was your conversation? 0/1000 Duration',
    'Rate your partner after every call and earn coins',
  ]) assert.equal(shown(w), false, w);
  // in an app with calls of its own a sentence is about those: only the name of the screen counts there, or the call of a private number
  for (const w of [
    "Know where you're lacking After every call, see your mistakes Do great > Doing great",
    'You said this. Say it like this. After each call, every sentence of yours said better, and why.',
    'Call Ended Unknown Number 00:12',
    'Client John Smith +1555-123-4567 Duration: 02:05 Incoming call 12 Mar 18:45',
    'After call feedback How was the doctor?',
  ]) assert.equal(shown(w, true), false, w);
  for (const w of ['After Call Screen Instant actions Smart caller ID', 'AFTER CALL FEATURES Private Number 2 Completed Call', 'BT After-Call Menu', 'Private Number Duration: 00:10']) assert.equal(shown(w, true), true, w);
  assert.deepEqual([{ g: 'Education' }, { g: 'Business' }, { g: 'Action', gm: 1 }, { g: 'Tools' }, { g: 'Communication' }, {}].map(ownCalls), [true, true, true, false, false, false]);
  // read are only the pictures of apps that could have it, or whose text names it
  assert.deepEqual([{ phone: 1, over: 2 }, { phone: 1, over: 0 }, { phone: 0, over: 2 }, { t: {} }, {}].map(worthReading), [true, false, false, true, false]);
});

// Google's list of the latest version's permissions
const perm = (phone, over) => [phone ? [['Phone', [null, 2], [[null, 'read phone status and identity']], ['x']]] : [['Wi-Fi', [null, 2], [[null, 'view Wi-Fi connections']], ['y']]], [], [[null, over ? 'draw over other apps' : 'full network access']]];

test('permsOf: may the latest version see that a call ended, may it open over other apps; no list = not known', () => {
  assert.deepEqual([perm(1, 1), perm(1, 0), perm(0, 1), perm(0, 0), [], null, undefined].map(permsOf), [{ phone: 1, over: 1 }, { phone: 1, over: 0 }, { phone: 0, over: 1 }, { phone: 0, over: 0 }, { phone: 0, over: 0 }, null, null]);
  assert.deepEqual(permsCall('a.b'), ['xdSrCf', '/store/apps/details', '[[null,["a.b",7],[]]]']);
});

test('judge: named or shown, and the latest version can do it; what was there and is not any more says why', () => {
  const t = { sure: 1 };
  const T = [
    [{ phone: 1, t, s: [] }, null, { y: 1 }],
    [{ phone: 1, s: [[2, 'k']] }, null, { y: 1 }],
    [{ phone: 1, t: { sure: 0 }, s: [] }, null, { y: 1 }],
    [{ phone: 1, s: [] }, null, { y: null }], // the permission alone means nothing
    [{ phone: 0, t, s: [] }, null, { y: 0, why: 'p' }], // the text still names it
    [{ phone: 0, t: { sure: 0 }, s: [] }, null, { y: null }], // a mere sentence is about something else then
    [{ phone: 0, s: [] }, null, { y: null }],
    [{ phone: 0, s: [] }, 1, { y: 0, why: 'p' }],
    [{ phone: 1, s: [] }, 1, { y: 0, why: 't' }],
    [{ phone: 1, s: null }, 1, { y: 1 }], // its new pictures are not read yet
    [{ phone: 1, s: [] }, 0, { y: 0, why: 't' }],
    [{ phone: 1, t, out: 1, s: [] }, 1, { y: 0, why: 'n' }],
    [{ phone: null, t, s: [] }, 1, { y: null }], // (take() goes on with the permissions read last)
  ];
  for (const [x, was, want] of T) assert.deepEqual(judge(x, was), want, JSON.stringify([x, was]));
});

// ---- The job, app by app

const T0 = Date.UTC(2026, 11, 24, 8);
const D0 = today(T0);
const TXT = { q: 'With after call screen.', w: 'after call screen', sure: 1 };
const on = { phone: 1, over: 1 };
const off = { phone: 0, over: 1 };
const app = (o) => ({ u: '2026-12-01', v: '1.0', perm: on, t: TXT, out: false, sh: [], ...o });

test('take: an update without the feature takes the mark away at once, with the date of that update; one with it brings it back', () => {
  let e = take(undefined, app(), D0).e;
  assert.deepEqual([e.y, e.v, e.u, e.off, e.b], [1, '1.0', '2026-12-01', undefined, undefined]); // (since when is not known: it was there at the first look)
  e = take(e, app({ u: '2026-12-20', v: '1.1', perm: off }), D0 + 1).e;
  assert.deepEqual([e.y, e.why, e.off, e.v], [0, 'p', '2026-12-20', '1.1']);
  // it stays "not any more", with that date, while the text goes on naming it
  e = take(e, app({ u: '2026-12-22', v: '1.2', perm: off }), D0 + 3).e;
  assert.deepEqual([e.y, e.off], [0, '2026-12-20']);
  e = take(e, app({ u: '2026-12-30', v: '1.3' }), D0 + 7).e;
  assert.deepEqual([e.y, e.why, e.off, e.b], [1, undefined, undefined, '2026-12-30']);
  assert.deepEqual(marksOf({ a: { 'a.b': e } }, T0).a['a.b'], { y: 1, v: '1.3', u: '2026-12-30', q: TXT.q, w: TXT.w, ov: 1, on: '2026-12-30' });
  // What's new says that it was removed
  assert.deepEqual([take(e, app({ u: '2026-12-31', v: '1.4', out: true }), D0 + 8).e].map((x) => [x.y, x.why, x.off]), [[0, 'n', '2026-12-31']]);
});

test('take: the same version loses its mark only when a second look says so too', () => {
  const a = take(undefined, app(), D0).e;
  const b = take(a, app({ perm: off }), D0 + 1).e;
  assert.deepEqual([b.y, b.f, b.c], [1, 1, D0 + 1]);
  // the next day it is there again: as if nothing had been
  const c = take(b, app(), D0 + 2).e;
  assert.deepEqual([c.y, c.f, c.b], [1, undefined, undefined]);
  // or it is still not there: gone, since that day
  const d = take(b, app({ perm: off }), D0 + 2).e;
  assert.deepEqual([d.y, d.why, d.f, d.off], [0, 'p', undefined, '2026-12-26']);
  // looked at again the next day, whatever list it is in
  const st = { ...newState(), a: { x: b } };
  assert.deepEqual(dueApps(st, new Map([['x', { cc: 'us', n: 5, u: a.u }]]), D0 + 2), [['x', 'us']]);
});

test('take: no list of permissions, or no text any more', () => {
  const a = take(undefined, app(), D0).e;
  assert.deepEqual([take(a, app({ perm: null, u: '2026-12-21', v: '2' }), D0 + 1).e].map((e) => [e.y, e.p]), [[1, 3]]); // the one read last counts
  assert.equal(take(undefined, app({ perm: null }), D0).e.y, undefined);
  // the update's text does not name it any more: gone, although the app may still see calls
  const b = take(a, app({ t: null, u: '2026-12-21', v: '2' }), D0 + 1).e;
  assert.deepEqual([b.y, b.why, b.off], [0, 't', '2026-12-21']);
  // shown for a while (90 days), then nothing is left of it
  const c = (n) => take(b, app({ t: null, u: '2026-12-21', v: '2' }), D0 + n).e.y;
  assert.deepEqual([c(30), c(80), c(100)], [0, 0, undefined]);
  // an app that never had it and never named it: no mark, no version kept
  const n = take(undefined, app({ t: null }), D0).e;
  assert.deepEqual([n.y, n.v], [undefined, undefined]);
  // one that names it, but whose version could not do it at the first look: not in the latest version, since when is not known
  assert.deepEqual([take(undefined, app({ perm: off }), D0).e].map((e) => [e.y, e.why, e.off]), [[0, 'p', undefined]]);
});

test('take, pictures: the mark of an app that only shows it waits for its pictures, and stays until new ones are read', () => {
  const first = take(undefined, app({ t: null, sh: ['k1', 'k2', 'bad key!', 'k3'] }), D0);
  assert.deepEqual([first.read, first.e.y], [['k1', 'k2', 'k3'], undefined]);
  const a = pictures(first.e, first.read, [[2, 'k2']], D0);
  assert.deepEqual([a.y, a.s, marksOf({ a: { x: a } }, T0).a.x.s, marksOf({ a: { x: a } }, T0).a.x.k], [1, [[2, 'k2']], [2], ['k2']]);
  // the same pictures the next day: nothing to read
  assert.deepEqual([take(a, app({ t: null, sh: ['k1', 'k2', 'k3'] }), D0 + 1)].map((r) => [r.read, r.e.y]), [[null, 1]]);
  // other pictures with the one that shows it: it goes on, under its new number
  const b = take(a, app({ t: null, u: '2026-12-20', v: '2', sh: ['k9', 'k8', 'k2'] }), D0 + 1);
  assert.deepEqual([b.read.length, b.e.y, b.e.s], [3, 1, [[3, 'k2']]]);
  // only new ones: it stays until they are read ...
  const c = take(a, app({ t: null, u: '2026-12-20', v: '2', sh: ['n1', 'n2'] }), D0 + 1);
  assert.deepEqual([c.read, c.e.y], [['n1', 'n2'], 1]);
  // ... another look before that changes nothing of it ...
  const c2 = take(c.e, app({ t: null, u: '2026-12-20', v: '2', sh: ['n1', 'n2'] }), D0 + 2);
  assert.deepEqual([c2.read, c2.e.y], [['n1', 'n2'], 1]);
  // ... then they decide; "off" is the date of the update that brought them
  assert.deepEqual([pictures(c2.e, c2.read, [], D0 + 2)].map((e) => [e.y, e.why, e.off, 'pu' in e]), [[0, 't', '2026-12-20', false]]);
  assert.deepEqual([pictures(c2.e, c2.read, [[1, 'n1']], D0 + 2)].map((e) => [e.y, e.off]), [[1, undefined]]);
  // an app that cannot open over others and names nothing: its pictures are not read
  assert.equal(take(undefined, app({ t: null, perm: { phone: 1, over: 0 }, sh: ['k1'] }), D0).read, null);
  // at most 12 pictures
  assert.equal(take(undefined, app({ t: null, sh: Array.from({ length: 30 }, (_, i) => `p${i}`) }), D0).read.length, 12);
});

test("due: the topics' apps once a day and first, the Market's after an update or every 10 to 17 days, those with a mark every 3", () => {
  const st = { ...newState(), a: { t1: { c: D0 - 1, u: 'x' }, t2: { c: D0, u: 'x' }, m1: { c: D0 - 5, u: '2026-12-01' }, m2: { c: D0 - 5, u: '2026-12-01' }, m3: { c: D0 - 17, u: '2026-12-01' }, m4: { c: D0 - 9, u: '2026-12-01' }, k1: { c: D0 - 3, u: '2026-12-01', y: 1 }, k2: { c: D0 - 2, u: '2026-12-01', y: 0 } } };
  const want = new Map([
    ['m1', { cc: 'us', u: '2026-12-20', n: 10 }], // an update
    ['m2', { cc: 'us', u: '2026-12-01', n: 99 }],
    ['m3', { cc: 'in', u: '2026-12-01', n: 5 }], // long ago
    ['m4', { cc: 'us', u: '2026-12-01', n: 5 }],
    ['new', { cc: 'us', u: '2026-12-01', n: 1 }], // never read: before the others
    ['k1', { cc: 'us', n: 0 }],
    ['k2', { cc: 'us', n: 0 }],
    ['t1', { cc: 'br', top: 1 }],
    ['t2', { cc: 'us', top: 1 }], // read today
  ]);
  assert.deepEqual(dueApps(st, want, D0), [['t1', 'br'], ['new', 'us'], ['m1', 'us'], ['m3', 'in'], ['k1', 'us']]);
  assert.deepEqual(dueApps(st, want, D0).length, 5);
});

test('wanted: the apps of the topics, of the Market (with the country and the update date it knows), and those with a mark', () => {
  const st = { ...newState(), a: { 'old.app': { c: 1, u: '', y: 1, cc: 'in' }, 'none.app': { c: 1, u: '' } } };
  const w = wanted({ 'top.app': { cc: 'us' } }, [{ apps: { 'once.app': { cc: 'vn' } } }, null], { apps: { 'top.app': { n: 5, cc: 'in' }, 'mar.app': { n: 7, upd: '2026-12-02', cc: 'br' }, 'bad id': {}, 'x.y': { upd: '<b>', cc: 'zzz' } } }, st);
  const got = Object.fromEntries(w);
  assert.deepEqual([got['top.app'], got['once.app']], [{ cc: 'us', top: 1 }, { cc: 'vn', top: 1 }]);
  assert.deepEqual([got['mar.app'], got['x.y'], got['old.app'], got['none.app'], got['bad id']], [{ cc: 'br', u: '2026-12-02', n: 7 }, { cc: 'us', u: undefined, n: 0 }, { cc: 'in', n: 0 }, undefined, undefined]);
  // a small app of a topic: as the Market's apps (asked again after an update, or now and then), not every day
  const small = { 'sm.one': { cc: 'in', s: 1, upd: Date.UTC(2026, 11, 3, 5), inst0: 900 }, 'sm.two': { s: 1 } };
  const g2 = Object.fromEntries(wanted(small, [], { apps: { 'sm.one': { n: 7, cc: 'br' } } }, newState()));
  assert.deepEqual([g2['sm.one'], g2['sm.two']], [{ cc: 'in', u: '2026-12-03', n: 900 }, { cc: 'us', u: undefined, n: 0 }]);
  // an app in no list any more leaves the memory after 60 days, one with a mark stays
  const s2 = { ...newState(), a: { 'a.a': { c: D0 - 61 }, 'b.b': { c: D0 - 59 }, 'c.c': { c: D0 - 200, y: 0 }, 'd.d': { c: D0 - 200 } }, todo: { 'a.a': ['k'] } };
  forget(s2, new Map([['d.d', {}]]), D0);
  assert.deepEqual([Object.keys(s2.a), s2.todo], [['b.b', 'c.c', 'd.d'], {}]);
});

// ---- A whole run, day by day

// Google's answers, made from { t, s, d, g, gm, n, upd, v, nw, sh, phone, over } (null: not on Google Play)
const PIC = 'https://play-lh.googleusercontent.com/';
const answer = (a) =>
  a && [null, [null, null, [{ 1: [a.t || 'App'], 14: [null, null, a.n || 1000], 69: ['Dev'], 80: [[[a.g || 'Tools', null, a.gm ? 'GAME_X' : 'TOOLS']]], 146: [[null, [Date.parse(a.upd || '2026-12-01') / 1000]]], 73: [[null, a.d || '']], 74: [[null, a.s || '']], 79: [[(a.sh || []).map((k) => [null, null, [1920, 1080], [null, null, PIC + k]])]].map((x) => x[0]), 141: [[[a.v || '1.0']]], 145: [null, [null, a.nw || '']] }]]];
const google = (P, st) => async (rpc, page, cc, calls) => {
  st.asked.push([rpc, cc, calls.length]);
  if (st.fail) throw Object.assign(new Error('slow down'), { status: st.fail });
  return new Map(calls.map((c, i) => {
    const j = JSON.parse(c);
    const a = P[rpc === 'Ws7gDc' ? j[5][0][0] : j[0][1][0]];
    return [i + 1, rpc === 'Ws7gDc' ? answer(a) : a ? perm(a.phone, a.over) : null];
  }));
};
const memory = (o = {}) => {
  const files = new Map(Object.entries(o));
  return { files, get: async (f) => files.get(f) ?? null, put: async (f, b) => void files.set(f, Buffer.from(b)), marks: () => JSON.parse(String(files.get('ac/marks.json'))) };
};
const APPS = { 'top.named': { cc: 'us' }, 'top.plain': { cc: 'us' } };
const world = () => ({
  'top.named': { d: 'With after call screen.', phone: 1, over: 1, v: '1.0' },
  'top.plain': { d: 'A gallery.', phone: 0, over: 0 },
  'mar.shown': { d: 'A dialer.', phone: 1, over: 1, sh: ['p1', 'p2'] },
  'mar.old': { d: 'With after call screen.', phone: 0, over: 0 },
  'mar.many': { d: 'Weather.', phone: 1, over: 0 },
});
const market = (P) => ({ apps: Object.fromEntries(Object.entries(P).filter(([id]) => id.startsWith('mar.')).map(([id, a]) => [id, { n: a.n || 10, upd: a.upd || '2026-12-01', cc: 'us' }])) });
const start = (P, S, st, o = {}) => run({ store: S, apps: APPS, looks: [], market: async () => (st.market = (st.market || 0) + 1, market(P)), post: google(P, st), now: () => o.at || T0, log: (x) => st.log.push(x), ask: { gapMs: 0 }, picture: async (k) => Buffer.from(k), read: async (b) => (st.read.push(String(b)), String(b) === 'p2' ? 'Private number Duration: 01:00' : 'nice'), ...o });
const fresh = () => ({ asked: [], log: [], read: [] });

test('run: topics first, then the Market when its check is new; the marks and the memory are written; nothing due = nothing asked', async () => {
  const P = world();
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1, cat: 2 }) });
  const st = fresh();
  await start(P, S, st);
  assert.deepEqual(Object.fromEntries(Object.entries(S.marks().a).map(([id, m]) => [id, m.y])), { 'top.named': 1, 'mar.shown': 1, 'mar.old': 0 });
  assert.deepEqual([S.marks().v, S.marks().at, S.marks().n, S.marks().a['mar.shown'].s, S.marks().a['mar.shown'].k], [1, T0, 5, [2], ['p2']]);
  assert.deepEqual([...S.files.keys()].sort(), ['ac/bak.json.gz', 'ac/marks.json', 'ac/state.json.gz', 'm/index.json']);
  assert.deepEqual(st.asked, [['Ws7gDc', 'us', 2], ['xdSrCf', 'us', 2], ['Ws7gDc', 'us', 3], ['xdSrCf', 'us', 3]]);
  // the next run of the same day, no new check of the Market: nothing is asked, read or written
  const again = fresh();
  const before = S.files.get('ac/marks.json');
  await start(P, S, again, { at: T0 + 3 * 36e5 });
  assert.deepEqual([again.asked, again.read, again.market, S.files.get('ac/marks.json') === before], [[], [], undefined, true]);
  assert.match(again.log.join('\n'), /Nothing is due\./);
  // the next day an update takes the feature out of one app and brings it into another
  Object.assign(P['top.named'], { phone: 0, upd: '2026-12-24', v: '1.1' });
  Object.assign(P['mar.many'], { d: 'Weather after every call.\nAfter call screen with the weather of the day.', upd: '2026-12-24', v: '3' });
  S.files.set('m/index.json', JSON.stringify({ at: 5, cat: 6 }));
  const next = fresh();
  await start(P, S, next, { at: T0 + DAY });
  const m = S.marks().a;
  assert.deepEqual([m['top.named'].y, m['top.named'].why, m['top.named'].off, m['mar.many'].y], [0, 'p', '2026-12-24', 1]);
  assert.deepEqual(next.asked.filter((x) => x[0] === 'Ws7gDc'), [['Ws7gDc', 'us', 2], ['Ws7gDc', 'us', 1]]); // of the Market only the app with an update
  assert.match(next.log.join('\n'), /Now with it \(1\): mar\.many[\s\S]*Not any more \(1\): top\.named/);
});

test('run: Google asks to slow down: what was read is kept and written, the next run goes on', async () => {
  const P = world();
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  await start(P, S, { ...fresh(), fail: 429 });
  assert.deepEqual([S.marks().n, S.marks().a], [0, {}]);
  assert.equal(unpack(S.files.get('ac/state.json.gz')).mv, null); // (the Market's check is still to do)
  await start(P, S, fresh(), { at: T0 + 36e5 });
  assert.equal(Object.keys(S.marks().a).length, 3);
  // an app that Google does not show (any more) keeps its mark
  P['top.named'] = null;
  await start(P, S, fresh(), { at: T0 + DAY });
  assert.equal(S.marks().a['top.named'].y, 1);
});

test('run: without the program that reads pictures the texts alone count; pictures that fail are tried again by the next run', async () => {
  const P = world();
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  await start(P, S, fresh(), { read: null });
  assert.deepEqual(Object.keys(S.marks().a), ['mar.old', 'top.named']);
  assert.deepEqual(unpack(S.files.get('ac/state.json.gz')).todo, { 'mar.shown': ['p1', 'p2'] });
  await start(P, S, fresh(), { at: T0 + 36e5, picture: async () => null });
  assert.equal(S.marks().a['mar.shown'], undefined);
  const st = fresh();
  await start(P, S, st, { at: T0 + 2 * 36e5 });
  assert.deepEqual([S.marks().a['mar.shown'].y, st.read, st.asked], [1, ['p1', 'p2'], []]);
  assert.deepEqual(unpack(S.files.get('ac/state.json.gz')).todo, {});
});

test('run: a damaged memory is replaced by its copy; one that cannot be read now stops the run and is left as it is', async () => {
  const P = world();
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  await start(P, S, fresh());
  S.files.set('ac/state.json.gz', Buffer.from('broken'));
  const st = fresh();
  await start(P, S, st, { at: T0 + 36e5 });
  // (the copy is from the first save of the day, before the Market was read: only that is asked for again)
  assert.deepEqual([st.asked, st.log.some((x) => /could not be read/.test(x)), Object.keys(S.marks().a).length], [[['Ws7gDc', 'us', 3], ['xdSrCf', 'us', 3]], true, 3]);
  const bad = { ...S, get: async () => { throw new Error('storage 500'); }, put: async () => assert.fail('nothing may be written') };
  await assert.rejects(start(P, bad, fresh()), /storage 500/);
  assert.equal(await load(memory()), null);
  // the marks of the page are only those with an answer; nothing of the whole texts is kept
  const s = JSON.stringify(unpack(S.files.get('ac/state.json.gz')));
  assert.ok(!s.includes('A dialer.') && !s.includes('Weather.'));
});

test('run: changed rules read every app and picture again, and no mark is lost meanwhile', async () => {
  const P = world();
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  const s = await start(P, S, fresh());
  await saveAll(S, { ...s, r: 0 }, T0);
  const st = fresh();
  await start(P, S, st, { at: T0 + 36e5, read: null });
  assert.equal(st.asked.reduce((n, x) => n + (x[0] === 'Ws7gDc' ? x[2] : 0), 0), 5);
  assert.equal(S.marks().a['mar.shown'].y, 1); // (its pictures are still to be read again)
  assert.ok(unpack(S.files.get('ac/state.json.gz')).todo['mar.shown']);
  await start(P, S, fresh(), { at: T0 + 2 * 36e5 });
  assert.deepEqual([S.marks().a['mar.shown'].y, S.marks().a['mar.shown'].s], [1, [2]]);
});

test('run: rules that only find less: just the apps with a mark are read again; and the kind of an app counts for its pictures', async () => {
  const every = { d: 'Speak better.', phone: 1, over: 1, sh: ['w1', 'w2'] };
  const P = { ...world(), 'mar.learn': { ...every, g: 'Education' }, 'mar.game': { ...every, g: 'Word', gm: 1 }, 'mar.tool': every };
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  const read = async (b) => ({ w2: 'After every call, see what to do', p2: 'Private number Duration: 01:00' })[String(b)] || 'nice';
  const s = await start(P, S, fresh(), { read });
  assert.deepEqual(['mar.learn', 'mar.game', 'mar.tool'].map((id) => S.marks().a[id]?.s), [undefined, undefined, [2]]);
  // (what the state keeps of it: nothing more once the pictures are read)
  assert.deepEqual(Object.values(s.a).filter((e) => 'own' in e || 'r' in e || 'pu' in e), []);
  // one that the rules before marked by the same picture
  Object.assign(s.a['mar.learn'], { y: 1, s: [[2, 'w2']] });
  await saveAll(S, { ...s, r: s.r - 1 }, T0);
  const st = fresh();
  await start(P, S, st, { at: T0 + 36e5, read: async (b) => (st.read.push(String(b)), read(b)) });
  assert.deepEqual([st.asked.filter((x) => x[0] === 'Ws7gDc').map((x) => x[2]), st.market, st.read.sort()], [[5], undefined, ['p1', 'p2', 'w1', 'w1', 'w2', 'w2']]);
  assert.match(st.log.join('\n'), /every app with a mark is read again/);
  assert.deepEqual(Object.entries(S.marks().a).map(([id, x]) => [id, x.y]), [['mar.old', 0], ['mar.shown', 1], ['mar.tool', 1], ['top.named', 1]]);
  // and the next run has nothing to do
  const after = fresh();
  await start(P, S, after, { at: T0 + 2 * 36e5, read });
  assert.deepEqual(after.asked, []);
});

test('run: a mark that only the older rules gave goes away without a word: the app never had the screen', async () => {
  const P = { ...world(), 'mar.stats': { d: 'A dialer.', phone: 1, over: 1, sh: ['q1', 'q3'] }, 'mar.bare': { d: 'Weather.', phone: 0, over: 0 } };
  const S = memory({ 'm/index.json': JSON.stringify({ at: 1 }) });
  const s = await start(P, S, fresh());
  assert.deepEqual([S.marks().a['mar.stats'], S.marks().a['mar.bare']], [undefined, undefined]);
  Object.assign(s.a['mar.stats'], { y: 1, s: [[2, 'q3']] });
  Object.assign(s.a['mar.bare'], { y: 1 });
  await saveAll(S, { ...s, r: 1 }, T0);
  // (its pictures are still to be read: it stays)
  await start(P, S, fresh(), { at: T0 + 36e5, read: null });
  assert.deepEqual([S.marks().a['mar.stats'].y, S.marks().a['mar.bare']], [1, undefined]);
  await start(P, S, fresh(), { at: T0 + 2 * 36e5 });
  const e = unpack(S.files.get('ac/state.json.gz')).a['mar.stats'];
  assert.deepEqual([S.marks().a['mar.stats'], e.y, e.r, e.off], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([S.marks().a['top.named'].y, S.marks().a['mar.old'].y, S.marks().a['mar.shown'].y], [1, 0, 1]);
});

test('askApps: 50 apps in a request, by country, the first of the list first; it stops when its minutes are over', async () => {
  const P = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`a.a${i}`, { d: 'x' }]));
  const st = fresh();
  const state = newState();
  const r = await askApps(Object.keys(P).map((id, i) => [id, i % 10 ? 'us' : 'in']), { post: google(P, st), state, day: D0, gapMs: 0, log: () => {} });
  assert.deepEqual([r.asked, r.got, r.left, r.stop], [130, 130, 0, null]);
  assert.deepEqual(st.asked.filter((x) => x[0] === 'xdSrCf').map((x) => x.slice(1)), [['us', 50], ['us', 50], ['in', 13], ['us', 17]]);
  assert.deepEqual([state.a['a.a0'].cc, state.a['a.a1'].cc], ['in', undefined]);
  const late = await askApps([['a.a1', 'us']], { post: google(P, st), state, day: D0, minutes: -1, gapMs: 0, log: () => {} });
  assert.deepEqual([late.asked, late.left, late.stop], [0, 1, '-1 minutes are over']);
});

test('pictures: loaded from Google Play only; one that is not there counts as without words, one that fails is tried again', async () => {
  const seen = [];
  const http = (status) => async (url, init) => (seen.push([url, init.redirect]), { ok: status === 200, status, arrayBuffer: async () => new Uint8Array([1, 2]).buffer });
  assert.deepEqual([...(await picture('abc', { http: http(200) }))], [1, 2]);
  assert.equal(await picture('abc', { http: http(404) }), '');
  assert.equal(await picture('abc', { http: http(503), waitMs: 1 }), null);
  assert.equal(await picture('abc', { http: async () => { throw new Error('x'); }, waitMs: 1 }), null);
  assert.deepEqual([seen[0], seen.length], [[`${PIC}abc=h1000-rj`, 'error'], 5]);
  // the topics' first, then by installs
  const order = [];
  const st = { ...newState(), a: { a: {}, b: {}, c: {} }, todo: { a: ['a1'], b: ['b1', 'b2'], c: ['c1'] } };
  const r = await readPictures({ state: st, want: new Map([['a', { n: 5 }], ['b', { n: 9 }], ['c', { top: 1 }]]), day: D0, load: async (k) => (order.push(k), k === 'b2' ? '' : Buffer.from(k)), read: async () => 'words', lanes: 1 });
  assert.deepEqual([order, r.apps, r.pics, r.left], [['c1', 'b1', 'b2', 'a1'], 3, 4, 0]);
  // the same picture twice (for phones and for tablets): read once, its first number
  const two = { ...newState(), a: { a: { c: D0, u: '', p: 3 } }, todo: { a: ['x1', 'x2', 'x1', 'x2'] } };
  await readPictures({ state: two, want: new Map(), day: D0, load: async (k) => Buffer.from(k), read: async (b) => (String(b) === 'x2' ? 'After call' : 'nice') });
  assert.deepEqual([two.a.a.y, two.a.a.s], [1, [[2, 'x2']]]);
});

test('the program that reads pictures never gets the storage password', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-'));
  fs.writeFileSync(path.join(dir, 'tesseract'), '#!/bin/sh\ncat > /dev/null\nenv\n', { mode: 0o755 });
  const old = process.env.PATH;
  process.env.BUNNY_STORAGE_PASSWORD = 'not-a-real-one';
  process.env.PATH = `${dir}:${old}`;
  try {
    const words = await reader()(Buffer.from('x'));
    assert.match(words, /OMP_THREAD_LIMIT=1/);
    assert.ok(!words.includes('not-a-real-one') && !words.includes('BUNNY'));
  } finally {
    process.env.PATH = old;
    delete process.env.BUNNY_STORAGE_PASSWORD;
    fs.rmSync(dir, { recursive: true });
  }
});

test('the workflow: after every run of the topics and of a request, on main only, reading rights only, one at a time', () => {
  const yml = fs.readFileSync(new URL('../.github/workflows/aftercall.yml', import.meta.url), 'utf8');
  const names = ['daily.yml', 'topic.yml'].map((f) => /^name: (.+)$/m.exec(fs.readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8'))[1]);
  assert.ok(yml.includes(`workflows: [${names.map((n) => `'${n}'`).join(', ')}]`));
  assert.match(yml, /permissions:\n {2}contents: read\n/);
  assert.match(yml, /concurrency:\n {2}group: aftercall\n {2}cancel-in-progress: false\n/);
  assert.match(yml, /if: github\.ref == 'refs\/heads\/main' && /);
  assert.ok(!/contents: write|GITHUB_TOKEN|github\.event\.issue/.test(yml));
});
