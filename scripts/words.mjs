// Words that a person types (topic requests and "Edit topic", scripts/requests.mjs) as patterns for the topic rules
// (scripts/topics.mjs). Every word is escaped: a typed word is never regex syntax. And the language of an app's name
// (homesOf, for scripts/discover.mjs). Pure functions, no imports.

// C0/C1 controls, zero-width space, direction marks and overrides, line/paragraph separators, BOM (ZWJ/ZWNJ stay:
// some scripts need them)
const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
export const clean = (s) => String(s ?? '').normalize('NFC').replace(CTRL, ' ').replace(/\s+/g, ' ').trim();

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

// Where a title is cut into parts (" - ", ":", "/", "(", " & ", " and ", "+" before a letter, ...). Topics with typed
// words leave out the separators their own title words contain (nameSplitFor), so "C++" or "Black and White" stays one
// piece.
export const SPLIT_PARTS = ['\\s[-–—]', '[-–—]\\s', '[|:(),・/]', '\\s&\\s', '\\sand\\s', '\\+(?=\\S)'];
export const SPLIT = SPLIT_PARTS.join('|');

// The split for title words with a separator in them ("c++", "black and white", "photo & video", "notes (offline)"):
// the topic engine cuts titles into parts at these separators and looks for the words in each part, so the parts that a
// word contains are left out of its topic's split. null = the usual split (SPLIT).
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

// ---- The language of an app's name, and the countries where that language is spoken

// Language -> countries (Google Play's "gl"), the biggest first.
export const SPOKEN = {
  am: ['et'], ar: ['eg', 'sa', 'ae', 'iq', 'dz', 'ma', 'tn'], az: ['az'], bn: ['bd', 'in'], cs: ['cz', 'sk'], de: ['de', 'at', 'ch'], el: ['gr'],
  es: ['es', 'mx', 'ar', 'co', 'cl', 'pe', 'ec', 'bo', 've'], fr: ['fr', 'be', 'ca', 'ch', 'ma', 'dz', 'tn'], gu: ['in'], he: ['il'], hi: ['in', 'np'],
  hr: ['hr', 'rs'], hu: ['hu'], id: ['id', 'my'], it: ['it', 'ch'], ja: ['jp'], km: ['kh'], ko: ['kr'], mr: ['in'], my: ['mm'], nl: ['nl', 'be'], pl: ['pl'],
  pt: ['br', 'pt'], ro: ['ro'], ru: ['ru', 'kz', 'uz'], si: ['lk'], sv: ['se', 'no', 'dk', 'fi'], th: ['th'], tr: ['tr'], uk: ['ua'], ur: ['pk'], uz: ['uz'], vi: ['vn'],
  zh: ['tw', 'hk', 'sg'], 'zh-CN': ['sg', 'hk', 'tw'], 'zh-TW': ['tw', 'hk'],
};
// Letters that say the language: the first pattern that fits.
const SURE = [
  [/[\uac00-\ud7a3]/, 'ko'], [/[\u3040-\u30ff]/, 'ja'], [/[\u4e00-\u9fff]/, 'zh'], [/[\u0e00-\u0e7f]/, 'th'], [/[\u0590-\u05ff]/, 'he'], [/[\u0370-\u03ff]/, 'el'],
  [/[\u0679\u0688\u0691\u06d2\u06ba]/, 'ur'], [/[\u0600-\u06ff]/, 'ar'], [/[\u0456\u0457\u0454\u0491]/i, 'uk'], [/[\u0400-\u04ff]/, 'ru'],
  [/[\u0980-\u09ff]/, 'bn'], [/[\u0d80-\u0dff]/, 'si'], [/[\u0900-\u0d7f]/, 'hi'], [/[\u1000-\u109f]/, 'my'], [/[\u1780-\u17ff]/, 'km'], [/[\u1200-\u137f]/, 'am'],
  [/[đơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i, 'vi'], [/[ğĞıİ]/, 'tr'], [/[ąęłńśźż]/i, 'pl'], [/[őű]/i, 'hu'], [/[ěřůďťň]/i, 'cs'], [/[șță]/i, 'ro'],
  [/[şţ]/i, 'tr', 'ro'], [/ə/i, 'az'], [/[ñ¿¡]/i, 'es'], [/[ãõ]/i, 'pt'], [/[åøæ]/i, 'sv'], [/ß/, 'de'],
];
// Letters that several languages have: all patterns that fit, when no letter is sure.
const MAYBE = [[/[äöü]/i, 'de'], [/ç/i, 'pt', 'fr', 'tr'], [/[áíóú]/i, 'es', 'pt'], [/é/i, 'es', 'pt', 'fr'], [/[èêëàâîïûùœ]/i, 'fr'], [/[àèìòù]/i, 'it'], [/[čšž]/i, 'cs', 'hr']];

// The countries whose own language a name is written in: by its letters ("달력" in Korea) and by the topic's words in other
// languages (local: find.local, [word, country, language]: "Abfallkalender" has "kalender", Germany's word).
export function homesOf(name, local = []) {
  const s = String(name ?? '').normalize('NFC');
  const low = s.toLowerCase();
  const sure = SURE.find(([rx]) => rx.test(s));
  const langs = new Set(sure ? sure.slice(1) : MAYBE.filter(([rx]) => rx.test(s)).flatMap(([, ...l]) => l));
  const homes = new Set();
  for (const [word, cc, lang = 'en'] of local) {
    if (lang === 'en' || !low.includes(String(word).toLowerCase())) continue;
    homes.add(cc);
    langs.add(lang);
  }
  for (const l of langs) for (const cc of SPOKEN[l] || []) homes.add(cc);
  return homes;
}
