// What Google's own preview of an ad says (displayads-formats.googleusercontent.com, the file behind every ad of its ad library): which app the ad is
// for, its texts, its video or picture. The file is a script that would draw the ad. Here it is only text: nothing of it is run. It is used for the
// ads that the owner's tool lists for a company the owner asked for (read.mjs), and for no others.
//
// Two kinds are read: ads that Google draws from a list of fields ("adData": YouTube's start page, Shorts, Discover, the video ads of apps), and ads
// with a finished page that lead to Google Play (in other apps, on websites). Everything else is null, "not known here", never a guess: the tool
// opens these itself.
import { APP } from '../scripts/play.mjs';

const HOST = 'https://displayads-formats.googleusercontent.com/ads/preview/content.js?';
const MAX = 3e6; // characters (they have 60,000 to 500,000)
export const isPreview = (u) => typeof u === 'string' && u.startsWith(HOST) && u.length < 4000;

// Texts of a script: \x27, \u0027, \/ and so on, one level of them
const ESC = /\\(x[0-9a-f]{2}|u[0-9a-f]{4}|[^])/gi;
const plain = (s) => s.replace(ESC, (_, c) => (c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : /[nrtvfb0]/.test(c) ? ' ' : c));
const tidy = (s, max) => String(s ?? '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, max);
// An address inside other texts: written with %3A, &amp; and \x3d, some of it twice
function open(s) {
  for (let i = 0; i < 3; i++) s = plain(s);
  for (let i = 0; i < 2; i++) {
    s = s.replace(/&amp;/g, '&').replace(/%([0-9a-f]{2})/gi, (all, c) => {
      const n = parseInt(c, 16);
      return n > 31 && n < 127 ? String.fromCharCode(n) : all;
    });
  }
  return s;
}
const STORE = /play\.google\.com\/store\/apps\/details\/?\?(?:[^\s"'<>#]*?&)?id=([a-z][\w.]*)/i;
// The apps of Google Play that a piece of the file leads to
function appsIn(s) {
  const out = new Set();
  for (let i = s.indexOf('play.google.com'), n = 0; i >= 0 && n < 40; i = s.indexOf('play.google.com', i + 15), n++) {
    const id = STORE.exec(open(s.slice(i, i + 500)))?.[1];
    if (id && APP.test(id)) out.add(id);
  }
  return [...out];
}
const VIDEO = /\.ytimg\.com(?:\\*\/|%2F)vi(?:_webp)?(?:\\*\/|%2F)([\w-]{11})(?![\w-])/i;
const PICTURE = /https:\/\/tpc\.googlesyndication\.com\/simgad\/\d{5,25}/;

// Where the ad itself begins (before it stands the same long program in every file), -1 = there is none
const startOf = (s) => {
  const i = s.lastIndexOf('previewservice.insertPreview');
  return /^[\w.]+\('/.test(s.slice(i, i + 80)) ? i : -1;
};
// Google's templates mark the parts of an ad: <a data-asoch-targets="ad0,ochBody" …>
const part = (s, k) => tidy(new RegExp(`data-asoch-targets="ad0,och${k}"[^>]*>([^]{0,3000}?)</a>`).exec(s)?.[1].replace(/<[^>]*>/g, ' ').replace(/&(?:#(\d+)|(amp|lt|gt|quot|#x27|nbsp));/g, (_, n, w) => (n ? String.fromCodePoint(Math.min(+n, 0x10ffff)) : { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", nbsp: ' ' }[w])), 500);
// The text of the file -> { pkgs: [the apps on Google Play that it is for], a: { headline, description, ytId, image, layout, cta } }, null = not known
export function previewOf(file) {
  const all = String(file ?? '');
  const from = startOf(all);
  // (Google itself cannot show it any more)
  if (from < 0 && /"conditionNames": ?\[[^\]]*"UNABLE_TO_RENDER_PREVIEW"/.test(all.slice(-20000))) return { pkgs: [], a: { headline: '', description: '', ytId: '', image: '', layout: '', cta: '' } };
  if (from < 0 || all.length > MAX) return null;
  const s = all.slice(from);
  const at = s.indexOf('google_template_data');
  if (at > 0) return fieldsOf(plain(s.slice(at, at + 24000)), s.slice(Math.max(0, at - 4000), at));
  const pkgs = appsIn(s);
  const a = { headline: '', description: '', ytId: VIDEO.exec(s)?.[1] || '', image: '', layout: '', cta: '' };
  if (!a.ytId) a.image = PICTURE.exec(s)?.[0] || '';
  // (only a still of a video, without any link)
  if (/^previewservice\.insertPreviewImageContent\(/.test(s) && a.ytId && !pkgs.length) return { pkgs, a };
  if (!pkgs.length || pkgs.length > 3) return null;
  if (s.includes('data-asoch-targets')) {
    const h = plain(s);
    // (a title without a text is only the app's name)
    a.description = part(h, 'Body');
    if (a.description) a.headline = part(h, 'Title').slice(0, 300);
    a.cta = part(h, 'Button').slice(0, 60);
    return { pkgs, a };
  }
  return a.ytId || a.image ? { pkgs, a } : null;
}

// s: from "google_template_data: {'adData': [{'headline': '…', …}]}" on; before: what stands before it
function fieldsOf(s, before) {
  const start = /^google_template_data: ?\{ ?'adData': ?\[ ?\{/.exec(s);
  if (!start) return null;
  const F = new Map();
  const one = /\s*'((?:[^'\\]|\\[^])*)' ?: ?(?:'((?:[^'\\]|\\[^])*)'|[\w.-]+) ?(,|\})/y;
  one.lastIndex = start[0].length;
  for (let m; (m = one.exec(s)); ) {
    F.set(plain(m[1]), plain(m[2] ?? ''));
    if (m[3] === '}') break;
  }
  const f = (...keys) => keys.map((k) => F.get(k)).find((x) => x) || '';
  const layout = f('layout');
  if (!layout) return null;
  const id = f('appId');
  let pkgs = APP.test(id) ? [id] : [];
  if (!id) {
    const to = /destination_url: ?\\?'((?:[^'\\]|\\[^])*)'/.exec(plain(before))?.[1] ?? f('destination_url');
    if (!to) return null;
    pkgs = appsIn(to);
  }
  const values = [...F].filter(([k]) => !/logo|icon|screenshot|cover/i.test(k)).map(([, x]) => x);
  const video = f('video_videoId', 'video_id', 'videoId', 'youtube_video_id');
  const ytId = /^[\w-]{11}$/.test(video) ? video : values.map((x) => VIDEO.exec(x)?.[1]).find(Boolean) || '';
  return {
    pkgs,
    a: {
      headline: tidy(f('headline', 'description1'), 300),
      description: tidy(f('description', 'shortDescription', 'longHeadline'), 500),
      ytId,
      image: ytId ? '' : values.map((x) => PICTURE.exec(x)?.[0]).find(Boolean) || '',
      layout: tidy(layout, 60),
      cta: tidy(f('callToActionInstall', 'callToActionText', 'callToAction', 'call_to_action_1'), 60),
    },
  };
}

// A kind that is not known here: Google's numbers for it, its template, and the part of the file that tells (to learn it from, see raws in read.mjs)
export function kindOf(file) {
  const all = String(file ?? '');
  const n = /"creativeType":(\d+),"seedType":(\d+),"variationType":(\d+)/.exec(all.slice(-20000));
  const s = all.slice(Math.max(0, startOf(all)), MAX);
  return { k: `${n ? n.slice(1).join('/') : '-'} ${/data-2\\x3d\\x22([\w./-]{1,60})/.exec(s)?.[1] || '-'}`, s: s.slice(0, 5e5) };
}

// Several of them, a few at a time (a program here has 6 open connections at most), for ms at most. of(file) -> what is kept of each one. -> for each
// { status: 200 = there, 0 = no answer, x: what is kept }, or null = it was not asked for. stop: 1 = this run of the program may ask no more
export async function filesOf(urls, of, ms = 12e3, each = 6) {
  const out = new Array(urls.length).fill(null);
  const end = Date.now() + ms;
  let [next, stop] = [0, 0];
  await Promise.all(
    Array.from({ length: Math.min(each, urls.length) }, async () => {
      for (let i; !stop && Date.now() < end && (i = next++) < urls.length; ) {
        try {
          const r = await fetch(urls[i], { headers: { 'user-agent': 'Mozilla/5.0', accept: '*/*' }, signal: AbortSignal.timeout(8000) });
          if (!r.ok) r.body?.cancel().catch(() => {});
          out[i] = { status: r.status, x: r.ok ? of(await r.text()) : null };
        } catch (e) {
          if (/subrequest/i.test(e.message)) stop = 1;
          else out[i] = { status: 0, x: null };
        }
      }
    }),
  );
  return { L: out, stop };
}
