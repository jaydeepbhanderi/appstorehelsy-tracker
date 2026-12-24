// After call: an app that opens a screen of its own when a phone call ends (details of the call, shortcuts into the app, and ads;
// developers also call it "caller end" or "call end" screen). How such an app is recognised. Used by the daily job
// (scripts/aftercall-job.mjs) and by the panel's Search (cloudflare/search.mjs, a Cloudflare Worker): nothing here may need Node
// or a file.
//
// Google Play has no field for it. An app has it when both are true:
//   1. Its latest version can do it: Google Play lists the permission "read phone status and identity". Without that no app can
//      see that a call ended. The list belongs to the latest version, so an update that takes the feature out shows here at once
//      (many descriptions go on naming it for months).
//   2. It says so: its description names it (named), or the words on one of its screenshots do (shown).
// An app that says it nowhere is not found: the permission alone means nothing (6 of 7 apps with it never name such a screen, and
// their reviews do not speak of one).
// Tried on 24 Dec 2026 on all 2,064 apps of the topics and 53,207 of the Market, every hit read by hand.

// ---- What the latest version may do
export const permsCall = (id) => ['xdSrCf', '/store/apps/details', JSON.stringify([[null, [id, 7], []]])];
// -> { phone: can it see that a call ended, over: can it open over other apps }, null: Google gave no list (an app without any
// permission, or no answer)
export function permsOf(d) {
  if (!Array.isArray(d)) return null;
  const s = JSON.stringify(d);
  return { phone: s.includes('"read phone status and identity"') ? 1 : 0, over: s.includes('"draw over other apps"') ? 1 : 0 };
}

// ---- Its description
const S = '[^\\S\\n]'; // a space, never the end of a line
const D = '(?:[\\-\\u2010-\\u2015_/]|[^\\S\\n]){0,3}';
const THING =
  '(?:screens?|features?|menus?|options?|actions?|info(?:rmation)?|details?|windows?|pop[ -]?ups?|cards?|pages?|widgets?|shortcuts?|tools?|summar(?:y|ies)|overviews?|reminders?|checks?|notifications?|overlays?|views?|panels?|access|assistant|experience|notes?|reports?|functions?|functionality|utilities|alerts?|previews?|quick|smart|integration|support)';
const OF = '(?:(?:a|an|the|your|every|each|any|all|this|incoming|outgoing|phone|important|voice|recent|last|completed|supported|regular)[^\\S\\n]+){0,3}';
// its name: "after-call", "after call screen", "aftercall", "call end screen", "post-call actions"
const NAME = new RegExp(
  [
    `\\bafter[\\-\\u2010-\\u2015]calls?\\b`,
    `\\bafter${D}(?:phone${D})?calls?${D}${THING}\\b`,
    `\\baftercalls?\\b`,
    `\\bcall(?:er)?${D}end(?:ing)?${D}(?:screens?|features?|menus?|info(?:rmation)?|windows?|pop-?${S}?ups?|cards?|pages?|widgets?|summary)\\b`,
    `\\bend(?:-|${S})of(?:-|${S})call${D}${THING}\\b`,
    `\\bpost${D}call${D}(?:message${D}|quick${D}|smart${D}|action${D})?${THING}\\b`,
  ].join('|'),
  'giu',
);
// the same as the heading of a part of the text: "📞 After Call"
const HEAD = /(?<=^|\n)[^\p{L}\n]{0,8}(?:(?:Smart|Instant|Quick|Exclusive|New|SMART|INSTANT|QUICK)\s+)?(?:After|AFTER)[\s-](?:Call|CALL|Calls|CALLS)\b/gu;
// in other words: "a screen after every call" (but not "Return to the lock screen when the call ends")
const PLACE = new RegExp(
  `\\b(?:screen|pop-?${S}?up|window|card|menu|overlay)s?${S}+(?:(?:right|immediately|instantly|directly|appears?|opens?|shown|displayed|pops? up)${S}+){0,2}(?:after|when|once)${S}+${OF}calls?\\b`,
  'giu',
);
// only a sentence of something that happens after calls
const SAID = new RegExp(
  [
    `\\bafter${S}+${OF}(?:phone${S}+)?calls?\\b(?!${S}+(?:of|cent(?:re|er))\\b)`,
    `\\b(?:once|when|whenever|as soon as|the moment)${S}+${OF}calls?${S}+(?:ends?|is over|finish\\p{L}*|has ended|gets? over)\\b`,
    `\\bafter${S}+(?:you${S}+)?(?:hang\\p{L}*${S}+up|(?:end|finish|complet)\\p{L}*${S}+${OF}calls?)\\b`,
  ].join('|'),
  'giu',
);
// right before the words: it says that there is none (but not "Never miss a mail with the after call overview", "without opening
// the app"; and one that can be turned off is there)
const NONE = /\b(?:no(?!\s+(?:more|need|matter)\b)|not|without(?!\s+\p{L}+ing\b)|zero|free (?:of|from)|(?:never|don['’]?t|doesn['’]?t|won['’]?t)(?!\s+(?:miss|forget|lose|worry|need)\b)|remov\p{L}*)\b[^.!?,;:\n]{0,30}$/iu;
// something else happens after the call: a service stops, music goes on, people rate each other
const ELSE =
  /\b(?:stops?|stopped|stopping|clos(?:e|es|ed|ing)|terminat\p{L}*|hid(?:e|es|den)|disappears?|returns?|returning|resum\p{L}*|continu\p{L}*|restart\p{L}*|rejoin\p{L}*|play(?:s|back|ing)?|billing|billed|charged?|rat(?:e|ing|ings)|reviews?|advertisement|ringtones?|gifts?|feedback|recap|transcri\p{L}*|minutes|conversation|chat|stickers?|prescription|corrections?)\b/iu;
// kinds of apps with calls of their own (video chat, a doctor, a bank): there such a sentence is about those
const OWN =
  /^(?:Social|Dating|Education|Medical|Business|Finance|Entertainment|Sports|Events|Parenting|Food & Drink|Shopping|Comics|Beauty|Auto & Vehicles|House & Home|News & Magazines|Books & Reference|Art & Design|Travel & Local|Libraries & Demo|Lifestyle)$/;
export const ownCalls = ({ g = '', gm = 0 }) => !!gm || OWN.test(g);
const FAKE = /\b(?:prank|fake)/iu; // calls that are none
const END = /[\n.!?•✔✓]/u;

// The sentence around a place of the text: [from, to, its last sign included].
function around(text, i, n) {
  let a = i;
  let b = i + n;
  while (a > 0 && i - a < 400 && !END.test(text[a - 1])) a--;
  while (b < text.length && b - i < 400 && !END.test(text[b])) b++;
  return [a, /[.!?]/.test(text[b] || '') ? b + 1 : b];
}
// What is shown of it: the sentence without its bullet, a heading with the sentence below it, at most 200 signs.
function quote(text, i, w) {
  let [a, b] = around(text, i, w.length);
  let s = text.slice(a, b);
  if (s.trim().length < 45) {
    const next = /^[\s:•✔✓\-–—*]*([^\n]{12,})/u.exec(text.slice(b));
    if (next) {
      const [, y] = around(next[1], 0, 1);
      s = `${s.replace(/[\s:–—-]+$/u, '')}${/[.!?]$/.test(s.trim()) ? ' ' : ': '}${next[1].slice(0, y).replace(/^[^\p{L}\p{N}“"'(]+/u, '')}`;
    }
  }
  s = s.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}“"'(]+/u, '').trim();
  const mark = w.replace(/\s+/g, ' ').trim();
  const k = s.indexOf(mark);
  const g = [...s];
  if (g.length <= 200) return { q: s, w: mark };
  // (never cut inside the words that are marked)
  const from = k + mark.length > 180 ? Math.max(0, s.lastIndexOf(' ', Math.max(0, k - 60)) + 1) : 0;
  const part = [...s.slice(from)].slice(0, 197).join('');
  const end = from + part.length >= s.length ? part : part.slice(0, Math.max(k - from + mark.length, part.lastIndexOf(' ')));
  return { q: `${from ? '…' : ''}${end}${from + end.length < s.length ? '…' : ''}`, w: mark };
}
// Does the store listing name it? -> null, or { q: the sentence, w: the words of it that say so, sure: 1 = by its name, 0 = only a
// sentence of something after calls }. x: { t: title, s: short description, d: description, g: category, gm: 1 for a game }
export function named({ t = '', s = '', d = '', g = '', gm = 0 }) {
  if (FAKE.test(t)) return null;
  const own = ownCalls({ g, gm });
  const text = `${s}\n${d}`;
  const hits = [];
  for (const [rx, sure] of [[NAME, 1], [HEAD, 1], [PLACE, 1], [SAID, 0]])
    for (const m of text.matchAll(rx)) {
      const w = m[0].replace(/^[^\p{L}]+/u, '');
      const i = m.index + m[0].length - w.length;
      const [a, b] = around(text, i, w.length);
      const line = text.slice(a, b);
      if (NONE.test(text.slice(a, i)) || FAKE.test(line)) continue;
      if ((!sure || rx === PLACE) && (own || ELSE.test(line))) continue;
      hits.push({ i, w, sure, n: line.trim().length });
    }
  if (!hits.length) return null;
  // the one to show: its name before a mere sentence, a whole sentence before a heading
  const by = hits.filter((h) => h.sure);
  const L = by.length ? by : hits;
  const best = L.find((h) => h.n >= 45) || L[0];
  return { ...quote(text, best.i, best.w), sure: by.length ? 1 : 0 };
}
// "What's new" of the latest version says that it was taken out.
const OUT = /\b(?:remov\w+|delet\w+|discontinu\w+|no longer|without|disabled|eliminat\w+|dropp?ed|stopp?ed|got rid of)\b[^.\n]{0,40}?(?:after\W{0,2}call|call\W{0,2}end|post\W{0,2}call)|(?:after\W{0,2}call|call\W{0,2}end|post\W{0,2}call)[^.\n]{0,40}?\b(?:remov\w+|delet\w+|discontinu\w+|no longer|disabled|eliminat\w+)\b/i;
export const tookOut = (news) => OUT.test(String(news ?? ''));

// ---- Its screenshots
// The words a program read from a picture (with its mistakes). The name of the screen …
const PNAME = /\bafter\W{0,3}(?:phone\W{1,3})?calls?\b|\baftercall|\bpost\W{0,2}call\b|\bcaller\W{0,3}end\b|\bcall\W{0,3}end\W{1,3}(?:screens?|actions?|features?|menus?|options?|info)\b/gi;
// … or a sentence of it ("Quick actions after every call") …
const PSAID = /\bafter\W{0,3}(?:the|every|each|your|a)\W{1,3}calls?\b/gi;
// … or the screen itself: one call that is over, with its length, or with what such a screen offers next.
const OVER = /\bcall\W{0,3}end(?:ed)?\b|\bcall\W{1,3}(?:is\W{1,2})?over\b/gi;
const WHO = /(private|unknown)\W{0,3}number/i;
const CALL = /(?:incoming|outgoing|missed|completed)\W{0,3}call\b/i; // (one: "Missed Calls" is a call list or a statistic)
const LENGTH = /duration/i;
const NUMBER = /\+?\d[\d\s()X*.-]{7,}/i;
const GOING = /\b(?:mute|speaker|keypad|hold)\b/i; // a call that still goes on
const BLOCK = /block this number\W{0,2}\?/i;
const SUMMARY = /\bcall\W{1,3}summary\b/i; // (alone it can be the notes of a call)
const NEXT = /\b(?:send|schedule)\W{0,3}(?:a\W)?messages?\b|\bquick\W{1,3}(?:repl(?:y|ies)|actions?|messages?)\b/i;
const LOG = /\b(?:incoming|outgoing|missed)\W{1,4}\p{L}{3,9}\W{1,3}\d{1,2}:\d\d\W{0,2}[ap]m\W{1,4}\d{1,2}:\d\d/iu; // "Outgoing Today, 9:29 AM - 0:15"
// is it there, and nothing right beside it says that something else happens after the call ("Call ended. How was your conversation?")
const beside = (words, rx) => [...words.matchAll(rx)].some((m) => !ELSE.test(words.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60)));
// own: the app has calls of its own (ownCalls). "After every call, see your mistakes" is said of those: there only the name of the
// screen counts, or a call of a number that is not known, with its length.
export function shown(words, own = false) {
  const has = (rx) => rx.test(words);
  const who = WHO.exec(words)?.[1].toLowerCase();
  if (who && has(LENGTH)) return true;
  if (own) return beside(words, PNAME);
  if (words.search(PNAME) >= 0 || beside(words, PSAID) || has(LOG)) return true;
  if ((who || has(LENGTH) || has(NUMBER) || has(NEXT)) && beside(words, OVER)) return true;
  // (a bare call screen says no more than a name, the kind of the call and its length)
  if (has(CALL) && has(LENGTH) && !has(GOING) && (has(NUMBER) || (words.match(/\p{L}{3,}/gu) || []).length >= 12)) return true;
  if (has(BLOCK) && (who || has(CALL) || has(SUMMARY))) return true;
  return has(SUMMARY) ? has(NEXT) || has(CALL) : who === 'private' && has(NEXT);
}
// Are its pictures worth reading? Only an app that could have the screen, or one whose text names it.
export const worthReading = ({ phone, over, t }) => !!t || !!(phone && over);

// ---- Together
// Has the latest version the screen? x: { phone: can it see calls (null: not known), t: named(), out: tookOut(), s: [[number,
// picture], …] the screenshots that show it (null: not read yet) }, was: what it was before (1, 0 or null).
// -> { y: 1 = yes, 0 = it was there or is still named, but the latest version does not have it, null = nothing known of one,
//      why: of a 0: 'p' = it cannot see calls, 'n' = "What's new" says it was removed, 't' = nothing names it any more }
export function judge({ phone, t, out, s }, was = null) {
  if (out) return { y: 0, why: 'n' };
  if (phone == null) return { y: null };
  const says = !!t || !!s?.length;
  if (phone) {
    if (says) return { y: 1 };
    if (was !== 1) return { y: was, ...(was === 0 ? { why: 't' } : {}) };
    // (pictures not read yet: it stays as it was)
    return s ? { y: 0, why: 't' } : { y: 1 };
  }
  // (a mere sentence in an app that cannot see calls is about something else)
  return t?.sure || s?.length || was != null ? { y: 0, why: 'p' } : { y: null };
}
