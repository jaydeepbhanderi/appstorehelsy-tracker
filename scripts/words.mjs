// Words that a person types (topic requests and "Edit topic", scripts/requests.mjs) as patterns for the topic rules
// (scripts/topics.mjs). Every word is escaped: a typed word is never regex syntax. Pure functions, no imports.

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
