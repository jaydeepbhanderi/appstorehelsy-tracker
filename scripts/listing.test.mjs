// Store listings (scripts/listing.mjs): page parsing, the details token, the store and its history, the sweep, the
// icon pixel check, the site/l page file and its conclusion. Every input is synthetic (ds:5-shaped arrays, tokens and
// PNGs built here).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { makeGate } from './discover.mjs';
import {
  conclusion,
  countryName,
  DAY,
  dsOf,
  FIELDS,
  fetchIcon,
  iconCheck,
  IMG_HOST,
  langCodeOf,
  langName,
  LISTING_DEFAULTS,
  listingCfg,
  listingCountries,
  listingOf,
  newStore,
  pageFile,
  pageWithListing,
  pairKey,
  pathOf,
  PLAY_LOCALES,
  pngPixels,
  pruneListings,
  readListings,
  recordDefault,
  recordNa,
  recordSnap,
  samePicture,
  serializeListings,
  sweep,
  sweepDue,
  sweepPlan,
  tokenOf,
  vidOf,
  writeListings,
} from './listing.mjs';

const D = '2026-12-20';
const day = (n) => new Date(Date.parse(D) + n * 864e5).toISOString().slice(0, 10);
// a row, record or default language without its read number (q)
const bare = (x) => {
  const { q, ...r } = x;
  return r;
};
// the main listing tracker without the read number that saw its snapshot come
const vs = (m) => (m ? { v: m.v, s: m.s } : m);

// ---- protocol buffer and token builders (the details token: field 2 -> 16 -> {1: listing id, 2: {1: locale}})
const varint = (n) => {
  let x = BigInt(n);
  const out = [];
  do {
    let b = Number(x & 127n);
    x >>= 7n;
    if (x) b |= 128;
    out.push(b);
  } while (x);
  return Buffer.from(out);
};
const fVar = (f, n) => Buffer.concat([varint((f << 3) | 0), varint(n)]);
const fBytes = (f, b) => Buffer.concat([varint((f << 3) | 2), varint(b.length), Buffer.from(b)]);
function token({ lid = '0', loc = 'en-US', omitLid = false } = {}) {
  const f16 = Buffer.concat([omitLid || lid == null ? Buffer.alloc(0) : fVar(1, lid), loc ? fBytes(2, fBytes(1, Buffer.from(loc))) : Buffer.alloc(0)]);
  // other fields around it, like the real token
  const f2 = Buffer.concat([fVar(1, 7), fBytes(3, Buffer.from('com.example')), fBytes(16, f16), Buffer.from([0x2d, 1, 2, 3, 4])]);
  return Buffer.concat([fBytes(1, Buffer.from('x')), fBytes(2, f2), fVar(5, 99)]).toString('base64');
}

// ---- ds:5-shaped page data: ds5[1][2] = a
const shot = (p, w, h) => [null, 2, [h, w], [null, null, IMG_HOST + p]];
function ds5({
  t = 'Gallery - Photo Album',
  s = 'Photos &amp; videos, safe',
  desc = 'Line one<br>Line &quot;two&quot; <b>bold</b>',
  ic = 'icon/main',
  fg = 'fg-main',
  shots = [['s1', 1080, 1920], ['s2', 1080, 1920], ['s3', 1080, 1920]],
  video = null,
  lid = '0',
  loc = 'en-US',
  mt = null,
  tok,
} = {}) {
  const a = [];
  a[0] = [t];
  a[12] = mt ? [[[null, 'Google translated text']], mt, 'English (United States)'] : null;
  a[72] = [[null, desc]];
  a[73] = [[null, s]];
  a[78] = [shots.map(([p, w, h]) => shot(p, w, h))];
  a[91] = [[tok ?? token({ lid, loc })], ['other']];
  a[95] = [[null, 2, [512, 512], [null, null, IMG_HOST + ic]], 2];
  a[96] = [[null, 2, [500, 1024], [null, null, IMG_HOST + fg]]];
  a[100] = video ? [[[null, null, 'vid', [null, null, video]]]] : null;
  return [null, [null, null, a]];
}
const block = (key, data) => `<script class="${key}" nonce="n">AF_initDataCallback({key: '${key}', hash: '12', data:${JSON.stringify(data)}, sideChannel: {}});</script>`;
const html = (d5, extra = '') => `<html><body>${block('ds:3', [1])}${block('ds:5', d5)}${extra}</body></html>`;
// a snapshot as listingOf gives it
const snap = (o = {}) => listingOf(ds5(o));

// ---- tiny PNG builder (any color type, filter types 0-4 by row)
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const CH = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function png(w, h, ct, px, { filters = [0], plte = null, trns = null, depth = 8, interlace = 0, idat = null } = {}) {
  const ch = CH[ct];
  const stride = w * ch;
  const rows = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const line = Buffer.alloc(stride);
    for (let x = 0; x < w; x++) px(x, y).forEach((v, k) => (line[x * ch + k] = v));
    const ft = filters[y % filters.length];
    const out = Buffer.alloc(stride + 1);
    out[0] = ft;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      const pred = ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : ft === 4 ? paeth(a, b, c) : 0;
      out[i + 1] = (line[i] - pred) & 255;
    }
    rows.push(out);
    prev = line;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = depth;
  ihdr[9] = ct;
  ihdr[12] = interlace;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    ...(plte ? [chunk('PLTE', plte)] : []),
    ...(trns ? [chunk('tRNS', trns)] : []),
    chunk('IDAT', idat ?? zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
// a 6 x 5 RGBA test picture
const pic = (x, y, d = 0) => [(x * 40 + d) & 255, (y * 50 + d) & 255, (x * y * 7) & 255, 255 - x * 10];

// ---- a fake gate like makeGate's ask (one retry on an ordinary error), without its waits
const fakeGate = () => {
  const g = { stop: null, req: 0 };
  g.ask = async (fn) => {
    for (let i = 1; ; i++) {
      if (g.stop) throw new Error(`stopped (${g.stop})`);
      g.req++;
      try {
        return await fn();
      } catch (e) {
        if ([429, 503].includes(e.status)) {
          g.stop ||= `HTTP ${e.status}`;
          throw e;
        }
        if (e.status === 404 || i >= 2) throw e;
      }
    }
  };
  return g;
};
const err = (status, message = `HTTP ${status}`) => Object.assign(new Error(status === 404 ? 'App not found (404)' : message), { status });
const noSleep = async () => {};

// ======================================================================================================== parsing

test('listingCfg: the listing block (or the whole config), bad values fall back to the defaults', () => {
  assert.deepEqual(listingCfg(undefined), { ...LISTING_DEFAULTS, countries: [...LISTING_DEFAULTS.countries] });
  const c = listingCfg({ countries: { search: ['us'] }, listing: { countries: ['us', 'XX', 'jp', 'us', 7], gapMs: 100, everyDays: -1, perRun: '9' } });
  assert.deepEqual(c.countries, ['us', 'jp']);
  assert.equal(c.gapMs, 100);
  assert.equal(c.everyDays, 7);
  assert.equal(c.perRun, 1000);
  // the whole config.json without a listing block: its countries object is not a country list
  assert.deepEqual(listingCfg({ countries: { search: ['us'] } }).countries, [...LISTING_DEFAULTS.countries]);
  assert.equal(listingCfg({ maxCountries: 3 }).maxCountries, 3);
  assert.equal(PLAY_LOCALES.length, 86);
  assert.equal(DAY, 864e5);
  assert.deepEqual(FIELDS, ['t', 'ic', 'sh', 's', 'fg', 'vd', 'd', 'loc', 'lid']);
});

test('dsOf: the data of one AF_initDataCallback block, like google-play-scraper reads it', () => {
  const page = html(ds5(), block('ds:6', { x: 1 }));
  assert.equal(dsOf(page, 'ds:5')[1][2][0][0], 'Gallery - Photo Album');
  assert.deepEqual(dsOf(page, 'ds:6'), { x: 1 });
  assert.equal(dsOf(page, 'ds:7'), null);
  assert.equal(dsOf('<html>no data</html>', 'ds:5'), null);
  assert.equal(dsOf(null, 'ds:5'), null);
  assert.equal(dsOf(page, null), null);
  // a block that is not JSON is skipped
  const bad = `<script>AF_initDataCallback({key: 'ds:5', hash: '1', data:[1,, sideChannel: {}});</script>`;
  assert.equal(dsOf(bad, 'ds:5'), null);
  // the last block with the key wins (the library keeps the last one too)
  assert.deepEqual(dsOf(html([1]) + block('ds:5', [2]), 'ds:5'), [2]);
});

test('tokenOf: listing id and served locale from the details token; never throws on bad tokens', () => {
  assert.deepEqual(tokenOf([[token({ lid: '0', loc: 'en-US' })]]), { lid: '0', loc: 'en-US' });
  assert.deepEqual(tokenOf([[token({ lid: '4834640419783661728', loc: 'pt-BR' })]]), { lid: '4834640419783661728', loc: 'pt-BR' });
  // the largest listing id (uint64) and a missing field 1 (its default 0: the main listing)
  assert.equal(tokenOf(token({ lid: '18446744073709551615' })).lid, '18446744073709551615');
  assert.deepEqual(tokenOf(token({ omitLid: true, loc: 'ja-JP' })), { lid: '0', loc: 'ja-JP' });
  // URL-safe base64 is read the same
  const t = token({ lid: '123456789', loc: 'es-419' });
  assert.deepEqual(tokenOf(t.replace(/\+/g, '-').replace(/\//g, '_')), { lid: '123456789', loc: 'es-419' });
  const none = { lid: null, loc: null };
  for (const bad of [undefined, null, 7, '', [], [[]], [[42]], 'not base64 !', '!!!!', 'A'.repeat(5000), Buffer.from('junk').toString('base64')]) assert.deepEqual(tokenOf(bad), none);
  // truncated messages, a varint that never ends, a length past the end, a group wire type
  const full = Buffer.from(token({ lid: '99', loc: 'en-US' }), 'base64');
  for (let n = 1; n < full.length - 5; n += 3) {
    const r = tokenOf(full.subarray(0, n).toString('base64'));
    assert.ok(r.lid === null || /^\d+$/.test(r.lid));
  }
  assert.deepEqual(tokenOf(Buffer.from([0x12, 0x05, 0x82, 0x01, 0xff, 0xff, 0xff]).toString('base64')), none);
  assert.deepEqual(tokenOf(Buffer.concat([varint((2 << 3) | 2), varint(1000), Buffer.alloc(3)]).toString('base64')), none);
  assert.deepEqual(tokenOf(Buffer.from([0x13, 0x01]).toString('base64')), none);
  assert.deepEqual(tokenOf(Buffer.from(Array(12).fill(0xff)).toString('base64')), none);
  // many fields (loop guard)
  const many = Buffer.concat([fBytes(2, Buffer.concat(Array.from({ length: 300 }, () => fVar(1, 1))))]);
  assert.deepEqual(tokenOf(many.toString('base64')), none);
  // field 16 with the wrong wire type, a listing id sent as bytes, a locale that is not a locale
  assert.deepEqual(tokenOf(fBytes(2, fVar(16, 5)).toString('base64')), none);
  assert.equal(tokenOf(fBytes(2, fBytes(16, fBytes(1, Buffer.from('12')))).toString('base64')).lid, null);
  assert.deepEqual(tokenOf(token({ lid: '5', loc: '<script>' })), { lid: '5', loc: null });
});

test('listingOf: every listing field from ds:5; text cleaned, paths checked, sizes as [path, width, height]', () => {
  const L = snap({ video: 'https://www.youtube.com/embed/voRdLIoTNac?ps=play&vq=large', lid: '42', loc: 'en-GB' });
  assert.deepEqual(Object.keys(L), ['lid', 'loc', 'mt', 't', 's', 'dh', 'dn', 'ic', 'fg', 'vd', 'sh']);
  assert.equal(L.lid, '42');
  assert.equal(L.loc, 'en-GB');
  assert.equal(L.mt, null);
  assert.equal(L.t, 'Gallery - Photo Album');
  assert.equal(L.s, 'Photos & videos, safe');
  assert.match(L.dh, /^[0-9a-f]{10}$/);
  // "Line one" + <br> + 'Line "two" bold': tags stripped, <br> one character, entities decoded
  assert.equal(L.dn, 'Line one'.length + 1 + 'Line "two" bold'.length);
  assert.equal(L.ic, 'icon/main');
  assert.equal(L.fg, 'fg-main');
  assert.equal(L.vd, 'voRdLIoTNac');
  assert.deepEqual(L.sh, [['s1', 1080, 1920], ['s2', 1080, 1920], ['s3', 1080, 1920]]);
  // other video URL forms; a bad id or host gives no video
  assert.equal(snap({ video: 'https://www.youtube.com/watch?v=6QROtvbIonI' }).vd, '6QROtvbIonI');
  assert.equal(snap({ video: 'https://youtu.be/6QROtvbIonI' }).vd, '6QROtvbIonI');
  for (const v of ['https://www.youtube.com/embed/short', 'https://evil.example/embed/voRdLIoTNac', 'http://www.youtube.com/embed/voRdLIoTNac', 'javascript:alert(1)']) assert.equal(snap({ video: v }).vd, null);
});

test('listingOf: missing fields, bad paths, absurd sizes, long texts and machine translation', () => {
  // the description hash is the original description (a[72]), never Google's translation (a[12])
  const mt = snap({ mt: 'Japanese (Japan)', loc: 'en-US' });
  const orig = snap();
  assert.equal(mt.mt, 'ja-JP');
  assert.equal(mt.dh, orig.dh);
  assert.equal(snap({ mt: 'Bangla (India)' }).mt, 'bn');
  assert.equal(snap({ mt: 'Klingon (Qo\u0007nos)' }).mt, 'Klingon (Qo nos)');
  const d = ds5();
  d[1][2][12] = [[[null, 'x']]];
  assert.equal(listingOf(d).mt, 'und');
  // bad paths: another host, characters outside [A-Za-z0-9_-/], a size suffix
  const bad = ds5({ ic: '../x', fg: 'ok/fg', shots: [['good', 1080, 1920], ['bad path', 1080, 1920], ['sz=w100', 1, 1], ['wide', 1920, 1080]] });
  bad[1][2][96][0][3][2] = 'https://example.com/fg';
  const B = listingOf(bad);
  assert.equal(B.ic, null);
  assert.equal(B.fg, null);
  assert.deepEqual(B.sh, [['good', 1080, 1920], ['wide', 1920, 1080]]);
  // absurd sizes: kept with 0 x 0 (unknown)
  const abs = ds5({ shots: [['a', 1e9, 5], ['b', -1, 100], ['c', 2.5, 10]] });
  abs[1][2][78][0].push([null, 2, ['1080', '1920'], [null, null, IMG_HOST + 'd']], [null, 2, null, [null, null, IMG_HOST + 'e']], 'junk', null);
  assert.deepEqual(listingOf(abs).sh, [['a', 0, 0], ['b', 0, 0], ['c', 0, 0], ['d', 0, 0], ['e', 0, 0]]);
  // at most 60 screenshots
  assert.equal(snap({ shots: Array.from({ length: 70 }, (_, i) => [`p${i}`, 100, 200]) }).sh.length, 60);
  // long and messy text: titles at most 200 characters, short descriptions 300, whitespace and control characters
  const long = snap({ t: `  ${'T'.repeat(250)}  `, s: `a\n\n b\u0000c ${'&lt;b&gt;'.repeat(100)}` });
  assert.equal(long.t.length, 200);
  assert.ok(long.s.startsWith('a b c <b><b>'));
  assert.equal(Array.from(long.s).length, 300);
  assert.equal(snap({ s: '<b>Bold</b> &#x1F600; &#65; &bogus; &#0;' }).s, 'Bold 😀 A &bogus; \ufffd');
  // missing parts: no short description, no description, no images; no title or no data at all is no listing
  const m = ds5();
  for (const k of [12, 72, 73, 78, 91, 95, 96, 100]) m[1][2][k] = undefined;
  assert.deepEqual(listingOf(m), { lid: null, loc: null, mt: null, t: 'Gallery - Photo Album', s: null, dh: null, dn: null, ic: null, fg: null, vd: null, sh: [] });
  const strings = ds5();
  strings[1][2][95] = 'https://play-lh.googleusercontent.com/x'; // a string is never indexed as an array
  assert.equal(listingOf(strings).ic, null);
  assert.equal(listingOf(ds5({ t: '   ' })), null);
  for (const x of [null, [], [null, [null, null, 'x']], { 1: { 2: [] } }]) assert.equal(listingOf(x), null);
  assert.equal(pathOf(`${IMG_HOST}a/b_c-D`), 'a/b_c-D');
  for (const u of [`${IMG_HOST}`, `${IMG_HOST}/x`, `${IMG_HOST}a.b`, 'https://play-lh.googleusercontent.com.evil/x', null]) assert.equal(pathOf(u), null);
});

test('pageWithListing: the library result unchanged plus the listing from the raw page; options never changed', async () => {
  const d = { title: 'Lib title', maxInstalls: 123 };
  let seen = null;
  let mine = 0;
  const gplay = {
    app: async (o) => {
      seen = o;
      let res = { statusCode: 200, body: html(ds5({ lid: '77' })) };
      for (const h of o.requestOptions.hooks.afterResponse) res = await h(res);
      return d;
    },
  };
  const requestOptions = { timeout: { request: 30000 }, retry: { limit: 0 }, hooks: { beforeRequest: [], afterResponse: [(r) => (mine++, r)] } };
  const before = JSON.stringify(requestOptions);
  const r = await pageWithListing(gplay, { appId: 'a.b', lang: 'en', country: 'us', requestOptions });
  assert.equal(r.d, d);
  assert.equal(r.L.lid, '77');
  assert.equal(r.L.t, 'Gallery - Photo Album');
  assert.equal(mine, 1);
  assert.equal(JSON.stringify(requestOptions), before);
  assert.equal(requestOptions.hooks.afterResponse.length, 1);
  assert.equal(seen.appId, 'a.b');
  assert.equal(seen.lang, 'en');
  assert.equal(seen.country, 'us');
  assert.notEqual(seen.requestOptions, requestOptions);
  assert.equal(seen.requestOptions.timeout, requestOptions.timeout);
  assert.deepEqual(seen.requestOptions.hooks.beforeRequest, []);
  assert.equal(seen.requestOptions.hooks.afterResponse.length, 2);
  // no requestOptions at all; a page without ds:5, a body that is not text: no listing, the result as it is
  const pages = [{ body: '<html>changed page</html>' }, { body: Buffer.from('x') }, {}, null];
  for (const res of pages) {
    const g = { app: async (o) => (o.requestOptions.hooks.afterResponse.forEach((h) => h(res)), d) };
    assert.deepEqual(await pageWithListing(g, { appId: 'a.b' }), { d, L: null });
  }
  // the library's errors are thrown as they are
  const e404 = err(404);
  await assert.rejects(pageWithListing({ app: async () => Promise.reject(e404) }, { appId: 'a.b' }), (e) => e === e404);
});

test('pageWithListing: concurrent calls sharing one requestOptions each read their own page', async () => {
  const requestOptions = { timeout: { request: 30000 }, hooks: { afterResponse: [] } };
  const ids = Array.from({ length: 12 }, (_, i) => `a.n${i}`);
  const gplay = {
    app: async (o) => {
      // answers in the reverse order of the calls
      await new Promise((r) => setTimeout(r, 2 * (12 - ids.indexOf(o.appId))));
      let res = { statusCode: 200, body: html(ds5({ t: `Title ${o.appId}` })) };
      for (const h of o.requestOptions.hooks.afterResponse) res = await h(res);
      return o.appId;
    },
  };
  const rs = await Promise.all(ids.map((appId) => pageWithListing(gplay, { appId, requestOptions })));
  assert.deepEqual(rs.map((r) => [r.d, r.L.t]), ids.map((id) => [id, `Title ${id}`]));
  assert.deepEqual(requestOptions.hooks.afterResponse, []);
});

test('langName / langCodeOf / countryName: English names, back to Play codes; "zz" is no country', () => {
  assert.equal(langName('ja-JP'), 'Japanese (Japan)');
  assert.equal(langName('bn-BD'), 'Bangla (Bangladesh)');
  assert.equal(langName('en-US'), 'English (United States)');
  assert.equal(langName('es-419'), 'Spanish (Latin America)');
  for (const x of [null, '', 'x', 'not a code', 'en_US', 42]) assert.equal(langName(x), null);
  assert.equal(langCodeOf('Japanese (Japan)'), 'ja-JP');
  assert.equal(langCodeOf('  english   (united kingdom) '), 'en-GB');
  assert.equal(langCodeOf('Bangla (Bangladesh)'), 'bn-BD');
  assert.equal(langCodeOf('Bangla'), 'bn');
  assert.equal(langCodeOf('Bangla (India)'), 'bn');
  assert.equal(langCodeOf('Hebrew (Israel)'), 'iw-IL');
  assert.equal(langCodeOf('Turkish (Turkey)'), 'tr');
  for (const x of ['Engels (Verenigde State van Amerika)', '', null, 'x'.repeat(100)]) assert.equal(langCodeOf(x), null);
  // every Play locale maps back to itself
  for (const c of PLAY_LOCALES) assert.equal(langCodeOf(langName(c)), c, c);
  assert.equal(countryName('us'), 'United States');
  assert.equal(countryName('gb'), 'United Kingdom');
  assert.equal(countryName('zz'), 'no country');
  assert.notEqual(countryName('zz'), 'Unknown Region');
  assert.equal(countryName('qq'), 'QQ');
});

// ======================================================================================================== store

test('recordSnap: first sighting, the same again, a change, a listing id change, a flip back', () => {
  const st = newStore();
  const id = 'com.x';
  const v1 = snap();
  assert.deepEqual(recordSnap(st, id, 'us', v1, day(0)), []);
  const e = st.apps[id];
  const vid1 = e.c.us.v;
  assert.deepEqual(e.c.us, { d: day(0), q: 1, lid: '0', v: vid1, since: day(0) });
  // the first read of the main listing starts its tracker
  assert.deepEqual(vs(e.m), { v: vid1, s: day(0) });
  assert.equal(vid1, vidOf(e.v[vid1]));
  assert.match(vid1, /^[0-9a-f]{8}$/);
  assert.deepEqual(Object.keys(e.v[vid1]), ['t', 's', 'dh', 'dn', 'ic', 'fg', 'vd', 'sh', 'loc', 'mt']);
  // the same content in another country is the same variant
  recordSnap(st, id, 'in', snap(), day(0));
  assert.equal(e.c.in.v, vid1);
  assert.equal(Object.keys(e.v).length, 1);
  // the same again: only the check date moves
  assert.deepEqual(recordSnap(st, id, 'us', snap(), day(1)), []);
  assert.deepEqual(e.c.us, { d: day(1), q: 3, lid: '0', v: vid1, since: day(0) });
  // a new icon and screenshots: one history entry
  const ch = recordSnap(st, id, 'us', snap({ ic: 'icon/new', shots: [['n1', 1080, 1920]] }), day(2));
  const vid2 = e.c.us.v;
  assert.deepEqual(ch, [{ d: day(2), q: 4, c: 'us', f: ['ic', 'sh'], a: vid1, b: vid2, l: '0' }]);
  assert.deepEqual(e.c.us, { d: day(2), q: 4, lid: '0', v: vid2, since: day(2) });
  assert.deepEqual(e.h, ch);
  assert.equal(e.c.us.since, day(2));
  // the US showed the tracked main listing and now shows another: the main listing changed
  assert.deepEqual(vs(e.m), { v: vid2, s: day(2) });
  // now a custom listing with the same content: only the listing id changed
  assert.deepEqual(recordSnap(st, id, 'us', snap({ ic: 'icon/new', shots: [['n1', 1080, 1920]], lid: '555' }), day(3))[0].f, ['lid']);
  // back to the old main listing: the old variant again (same id), history says so
  assert.deepEqual(vs(e.m), { v: vid2, s: day(2) });
  const back = recordSnap(st, id, 'us', snap(), day(4));
  assert.deepEqual(back, [{ d: day(4), c: 'us', f: ['ic', 'sh', 'lid'], a: vid2, b: vid1, l: '0' }].map((h) => ({ ...h, q: 6 })));
  // no main row shows the tracked snapshot any more (the US turned custom, India still shows the old one): the
  // tracker starts again from this read
  assert.deepEqual(vs(e.m), { v: vid1, s: day(4) });
  assert.equal(e.h.length, 3);
  assert.ok(e.v[vid1] && e.v[vid2]);
  // a token that could not be read: the known listing id stays for the same content; no listing id change claimed
  assert.deepEqual(recordSnap(st, id, 'us', { ...snap(), lid: null }, day(5)), []);
  assert.equal(e.c.us.lid, '0');
  assert.deepEqual(recordSnap(st, id, 'us', { ...snap({ t: 'New title' }), lid: null }, day(6))[0].f, ['t']);
  assert.equal(e.c.us.lid, null);
  // every field that can change, in the order of importance
  const all = recordSnap(st, id, 'us', snap({ t: 'B', ic: 'i2', shots: [], s: 'other', fg: 'f2', video: 'https://youtu.be/6QROtvbIonI', desc: 'other', loc: 'pt-BR', lid: '9' }), day(7));
  assert.deepEqual(all[0].f, ['t', 'ic', 'sh', 's', 'fg', 'vd', 'd', 'loc']);
});

test('recordSnap: machine translation of the short description alone is not a change; bad input records nothing', () => {
  const st = newStore();
  const id = 'jp.app';
  recordSnap(st, id, 'us', snap({ mt: 'Japanese (Japan)', s: 'Google words' }), day(0));
  const e = st.apps[id];
  // Google translated the short description again: updated silently
  assert.deepEqual(recordSnap(st, id, 'us', snap({ mt: 'Japanese (Japan)', s: 'Other Google words' }), day(1)), []);
  assert.equal(e.c.us.since, day(0));
  assert.equal(e.v[e.c.us.v].s, 'Other Google words');
  assert.equal(Object.keys(e.v).length, 1);
  // a translated short description and a new icon: a change (both fields)
  assert.deepEqual(recordSnap(st, id, 'us', snap({ mt: 'Japanese (Japan)', s: 'Third', ic: 'i9' }), day(2))[0].f, ['ic', 's']);
  // the developer added an English listing: no longer machine-translated, a language change
  assert.deepEqual(recordSnap(st, id, 'us', snap({ s: 'Own English', ic: 'i9' }), day(3))[0].f, ['s', 'loc']);
  // only hl=en listings; bad ids, countries, days and snapshots record nothing
  assert.deepEqual(recordSnap(st, id, 'de', snap(), day(4), { hl: 'de' }), []);
  assert.equal(st.apps[id].c.de, undefined);
  for (const [i, cc, L, d] of [['bad id!', 'us', snap(), D], [id, 'USA', snap(), D], [id, 'us', null, D], [id, 'us', snap(), '20.12.2026'], [id, 'us', [], D]]) assert.deepEqual(recordSnap(st, i, cc, L, d), []);
  assert.deepEqual(Object.keys(st.apps), [id]);
  // odd values in a snapshot are not stored as they are
  recordSnap(st, 'odd.app', 'us', { t: 'T\u0000', s: 5, dh: 'zz', dn: -3, ic: '../x', fg: 'ok', vd: 'x', sh: [['p', 1, 2], 'bad', ['bad path', 1, 1], ['q', 'w', 1e9]], loc: '<x>', mt: 'm'.repeat(80), lid: 'abc' }, D);
  const o = st.apps['odd.app'];
  assert.deepEqual(o.v[o.c.us.v], { t: 'T', s: null, dh: null, dn: null, ic: null, fg: 'ok', vd: null, sh: [['p', 1, 2], ['q', 0, 0]], loc: null, mt: 'm'.repeat(40) });
  assert.equal(o.c.us.lid, null);
});

test('recordSnap: history capped, variants kept for the countries and the newest 10 history entries', () => {
  const st = newStore();
  const id = 'com.busy';
  for (let i = 0; i < 25; i++) recordSnap(st, id, 'us', snap({ t: `Title ${i}` }), day(i), { keep: 12 });
  const e = st.apps[id];
  assert.equal(e.h.length, 12);
  assert.equal(e.h.at(-1).d, day(24));
  const keep = new Set([e.c.us.v, ...e.h.slice(-10).flatMap((h) => [h.a, h.b])]);
  assert.deepEqual(new Set(Object.keys(e.v)), keep);
  assert.equal(Object.keys(e.v).length, 11);
  // the default cap: 60 entries
  const s60 = newStore();
  for (let i = 0; i < 70; i++) recordSnap(s60, id, 'us', snap({ t: `Title ${i}` }), day(i));
  assert.equal(s60.apps[id].h.length, 60);
  assert.equal(LISTING_DEFAULTS.historyKeep, 60);
  // history kept 0: no entries at all
  const s0 = newStore();
  recordSnap(s0, id, 'us', snap(), day(0), { keep: 0 });
  recordSnap(s0, id, 'us', snap({ t: 'B' }), day(1), { keep: 0 });
  assert.equal(s0.apps[id].h.length, 0);
  assert.equal(Object.keys(s0.apps[id].v).length, 1);
});

test('recordNa and recordDefault: not available; the default language from the gl=zz&hl=gsw page', () => {
  const st = newStore();
  const id = 'com.y';
  recordSnap(st, id, 'vn', snap({ t: 'Only here' }), day(0));
  assert.equal(recordNa(st, id, 'vn', day(1)), true);
  assert.equal(recordNa(st, id, 'vn', day(2)), false);
  assert.deepEqual(st.apps[id].c.vn, { d: day(2), q: 3, na: 1 });
  // the variant only Vietnam used is kept only as the tracked main listing
  assert.deepEqual(Object.keys(st.apps[id].v), [st.apps[id].m.v]);
  assert.equal(recordNa(st, id, 'Vietnam', D), false);
  // available again later: a first sighting (no history)
  assert.deepEqual(recordSnap(st, id, 'vn', snap(), day(3)), []);
  // default language: en-US keeps no texts, another language keeps its title and short description
  assert.equal(recordDefault(st, id, snap({ lid: '0', loc: 'en-US' }), D), true);
  assert.deepEqual(st.apps[id].dl, { loc: 'en-US', d: D, q: 5 });
  assert.equal(recordDefault(st, id, snap({ lid: '0', loc: 'en-US' }), day(1)), false);
  assert.equal(recordDefault(st, id, snap({ lid: '0', loc: 'ja-JP', t: 'カレンダー', s: '予定' }), day(2)), true);
  assert.deepEqual(bare(st.apps[id].dl), { loc: 'ja-JP', d: day(2), t: 'カレンダー', s: '予定' });
  // not the main listing, no locale, bad input: nothing changes
  assert.equal(recordDefault(st, id, snap({ lid: '8', loc: 'de-DE' }), day(3)), false);
  assert.equal(recordDefault(st, id, snap({ loc: null }), day(3)), false);
  assert.equal(recordDefault(st, id, null, day(3)), false);
  assert.equal(st.apps[id].dl.loc, 'ja-JP');
  // a machine-translated gsw page (never seen): its source language is the default, its texts are not kept
  assert.equal(recordDefault(st, id, snap({ mt: 'Bangla (Bangladesh)', loc: 'gsw' }), day(4)), true);
  assert.deepEqual(bare(st.apps[id].dl), { loc: 'bn-BD', d: day(4) });
});

test('serializeListings / readListings / pruneListings: same store, same text; damaged files are not used', () => {
  const build = (order) => {
    const st = newStore();
    for (const [id, cc, o] of order) recordSnap(st, id, cc, snap(o), D);
    recordDefault(st, 'b.app', snap({ loc: 'ja-JP' }), D);
    st.apps['b.app'].sw = D;
    st.same[pairKey('z', 'a')] = 1;
    st.same[pairKey('m', 'n')] = [2];
    return st;
  };
  const rows = [['b.app', 'us', {}], ['a.app', 'jp', { t: 'J' }], ['a.app', 'us', {}], ['b.app', 'zz', { ic: 'other' }]];
  const one = serializeListings(build(rows));
  // the same reads of each app, the apps in the other order and the countries' keys the other way round: same text
  const st2 = build([...rows.filter((r) => r[0] === 'a.app'), ...rows.filter((r) => r[0] === 'b.app')]);
  for (const e of Object.values(st2.apps)) e.c = Object.fromEntries(Object.entries(e.c).reverse());
  assert.equal(serializeListings(st2), one);
  const lines = one.split('\n');
  assert.equal(lines[0], '{"v":1,"apps":{');
  assert.match(lines[1], /^"a\.app":\{"n":2,"m":\{"v":"[0-9a-f]{8}","s":"2026-12-20","q":2\},"c":\{"jp":\{"d":"2026-12-20","q":1,"lid":"0",/);
  assert.match(lines[2], /^"b\.app":\{"sw":"2026-12-20","n":3,"m":\{"v":"[0-9a-f]{8}","s":"2026-12-20","q":\d\},"dl":\{"loc":"ja-JP","d":"2026-12-20","q":3,"t":"Gallery - Photo Album","s":"Photos & videos, safe"\},"c":\{"us":/);
  assert.equal(lines[3], '},"same":{');
  assert.equal(lines[4], '"a|z":1,');
  assert.equal(lines[5], '"m|n":[2]');
  assert.equal(lines.at(-1), '');
  assert.deepEqual(JSON.parse(one).apps['a.app'].c.us.lid, '0');
  assert.equal(serializeListings(newStore()), '{"v":1,"apps":{},"same":{}}\n');
  // read back: the same text again
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-'));
  const file = path.join(dir, 'listings.json');
  assert.deepEqual(readListings(file), newStore());
  fs.writeFileSync(file, one);
  assert.equal(serializeListings(readListings(file)), one);
  for (const bad of ['{"v":1,"apps":', '[]', '{"v":2,"apps":{}}', '{"v":1,"apps":[]}', '{"v":1,"apps":{"x":5}}', '{"v":1,"apps":{"x":{"c":[]}}}', '{"v":1,"apps":{"x":{"c":{"us":1}}}}', '{"v":1,"apps":{},"same":[]}']) {
    fs.writeFileSync(file, bad);
    assert.equal(readListings(file), null, bad);
  }
  fs.writeFileSync(file, '{"v":1,"apps":{"x":{}}}');
  assert.deepEqual(readListings(file), { v: 1, apps: { x: { c: {}, v: {}, h: [] } }, same: {} });
  assert.equal(readListings(dir), null); // a directory: unreadable, not "missing"
  fs.rmSync(dir, { recursive: true });
  // prune: apps no longer followed go, icon pairs no longer in use go
  const st = build(rows);
  st.same[pairKey('icon/main', 'other')] = 0;
  assert.equal(pruneListings(st, new Set(['b.app', 'c.app'])), 1);
  assert.deepEqual(Object.keys(st.apps), ['b.app']);
  assert.deepEqual(st.same, { 'icon/main|other': 0 });
  assert.equal(pruneListings(st, ['b.app']), 0);
  assert.equal(pruneListings(st, null), 0);
  assert.equal(pruneListings(null, []), 0);
});

// ======================================================================================================== sweep

test('sweepDue: changed since the sweep first, then never swept (bigger momentum first), then the most overdue; fast and slow apps', () => {
  const st = newStore();
  const sw = (id, d) => ((st.apps[id] = { c: {}, v: {}, h: [], sw: d }), id);
  sw('fast.late', day(-10));
  sw('fast.due', day(-7));
  sw('fast.notyet', day(-6));
  sw('slow.late', day(-30));
  sw('slow.notyet', day(-20));
  const m = { 'new.big': 5000, 'new.small': 3, 'fast.late': 2000, 'fast.due': 1000, 'fast.notyet': 9999, 'slow.late': 10, 'slow.notyet': 999 };
  const ids = ['slow.notyet', 'new.small', 'fast.due', 'slow.late', 'fast.notyet', 'new.big', 'fast.late', 'bad id', 'new.small'];
  const due = sweepDue(st, ids, { momentum: m, cfg: { listing: {} }, today: D });
  assert.deepEqual(due, ['new.big', 'new.small', 'slow.late', 'fast.late', 'fast.due']);
  // momentum as a Map or a function; the intervals from the config
  assert.deepEqual(sweepDue(st, ids, { momentum: new Map(Object.entries(m)), today: D }), due);
  assert.deepEqual(sweepDue(st, ids, { momentum: (id) => m[id], cfg: { everyDays: 6, slowEveryDays: 20 }, today: D }), ['new.big', 'new.small', 'slow.late', 'fast.late', 'fast.due', 'fast.notyet', 'slow.notyet']);
  assert.deepEqual(sweepDue(st, ids, { today: 'bad' }), []);
  // a change seen after the last sweep (a daily page, a later day): due again, before the never swept apps; changes
  // of the sweep day itself (the sweep's own) do not count
  st.apps['slow.notyet'].h.push({ d: day(-19), c: 'us', f: ['t'], a: 'aaaaaaaa', b: 'bbbbbbbb', l: '0' });
  st.apps['fast.notyet'].h.push({ d: day(-6), c: 'in', f: ['ic'], a: 'aaaaaaaa', b: 'cccccccc', l: '0' });
  assert.deepEqual(sweepDue(st, ids, { momentum: m, today: D }), ['slow.notyet', 'new.big', 'new.small', 'slow.late', 'fast.late', 'fast.due']);
  // the day the last sweep planned (nx) counts even when the momentum fell since; an app that is fast now (it grew,
  // or this run's momentum puts it higher) is due after everyDays, not on its planned slow day
  const nx = newStore();
  nx.apps['was.fast'] = { c: {}, v: {}, h: [], sw: day(-8), nx: day(-1) };
  nx.apps['was.slow'] = { c: {}, v: {}, h: [], sw: day(-8), nx: day(13) };
  nx.apps['still.slow'] = { c: {}, v: {}, h: [], sw: day(-8), nx: day(13) };
  nx.apps['fast.soon'] = { c: {}, v: {}, h: [], sw: day(-6), nx: day(15) };
  const mom = { 'was.fast': 1, 'was.slow': 9999, 'still.slow': 999, 'fast.soon': 5000 };
  const ids2 = ['was.fast', 'was.slow', 'still.slow', 'fast.soon'];
  assert.deepEqual(sweepDue(nx, ids2, { momentum: mom, today: D }), ['was.slow', 'was.fast']);
  assert.deepEqual(sweepDue(nx, ids2, { momentum: mom, today: day(1) }), ['was.slow', 'was.fast', 'fast.soon']);
  // the page still shows the planned day: the latest the app is checked again
  nx.apps['was.slow'].c.us = { d: day(-8), lid: '0', v: 'vvvvvvvv', since: day(-8) };
  nx.apps['was.slow'].v.vvvvvvvv = { t: 'T', s: 'S', dh: 'x', dn: 1, ic: 'icon/a', fg: null, vd: null, sh: [], loc: 'en-US', mt: null };
  assert.equal(pageFile(nx.apps['was.slow'], { id: 'was.slow', today: D, momentum: 9999 }).next, day(13));
});

test('sweepPlan / listingCountries: zz/gsw, conditional zz/en, then the countries (config, then charts by position)', () => {
  const app = { ranks: { pk: { c: 'TOOLS', p: 40 }, bd: { c: 'TOOLS', p: 3 }, us: { c: 'TOOLS', p: 1 }, XX: { p: 1 }, ng: 12 } };
  const cfg = { listing: { countries: ['us', 'in', 'br'], maxCountries: 5 } };
  assert.deepEqual(listingCountries(app, cfg), ['us', 'in', 'br', 'bd', 'ng']);
  assert.deepEqual(listingCountries(null, cfg), ['us', 'in', 'br']);
  assert.equal(listingCountries({ ranks: { pk: { p: 1 } } }, {}).length, 13);
  const st = newStore();
  assert.deepEqual(sweepPlan(st, 'a.b', app, cfg, D), [
    { cc: 'zz', hl: 'gsw' },
    { cc: 'zz', hl: 'en', cond: true },
    { cc: 'us', hl: 'en' },
    { cc: 'in', hl: 'en' },
    { cc: 'br', hl: 'en' },
    { cc: 'bd', hl: 'en' },
    { cc: 'ng', hl: 'en' },
  ]);
  // the US was fetched today (the daily page), India yesterday, Brazil today but "not available" (not asked again the
  // same day)
  recordSnap(st, 'a.b', 'us', snap(), D);
  recordSnap(st, 'a.b', 'in', snap(), day(-1));
  recordNa(st, 'a.b', 'br', D);
  recordDefault(st, 'a.b', snap({ loc: 'ja-JP' }), D);
  assert.deepEqual(sweepPlan(st, 'a.b', app, cfg, D).map((x) => `${x.cc}/${x.hl}`), ['zz/en', 'in/en', 'bd/en', 'ng/en']);
  // no page without a country today (a 404): neither gl=zz page is asked again that day; on another day both are
  const na = newStore();
  recordNa(na, 'a.b', 'zz', D);
  assert.deepEqual(sweepPlan(na, 'a.b', app, cfg, D).map((x) => `${x.cc}/${x.hl}`), ['us/en', 'in/en', 'br/en', 'bd/en', 'ng/en']);
  assert.deepEqual(sweepPlan(na, 'a.b', app, cfg, day(1)).slice(0, 2), [{ cc: 'zz', hl: 'gsw' }, { cc: 'zz', hl: 'en', cond: true }]);
  // the page without a country showed another listing than the main one today: the gsw page (gl=zz too) would show it
  // again and records nothing, so it is not asked again that day; on another day it is
  const cu = newStore();
  recordSnap(cu, 'a.b', 'zz', snap({ lid: '42' }), D);
  assert.deepEqual(sweepPlan(cu, 'a.b', app, cfg, D).map((x) => `${x.cc}/${x.hl}`), ['us/en', 'in/en', 'br/en', 'bd/en', 'ng/en']);
  assert.equal(sweepPlan(cu, 'a.b', app, cfg, day(1))[0].hl, 'gsw');
  // the main listing there today but no default language recorded today (its gsw page failed): gsw is asked again
  const mn = newStore();
  recordSnap(mn, 'a.b', 'zz', snap(), D);
  assert.deepEqual(sweepPlan(mn, 'a.b', app, cfg, D)[0], { cc: 'zz', hl: 'gsw' });
  const nl = newStore();
  recordSnap(nl, 'a.b', 'zz', { ...snap(), lid: null }, D);
  assert.deepEqual(sweepPlan(nl, 'a.b', app, cfg, D)[0], { cc: 'zz', hl: 'gsw' });
});

// A fake Play: per "cc/hl" (or "appId cc/hl") a snapshot option object, null (no listing read), a status number
// (thrown), or a function; a missing page is a 404.
function fakePlay(pages, { delay = 0 } = {}) {
  const calls = [];
  const fetchPage = async (appId, cc, hl) => {
    calls.push(`${appId} ${cc}/${hl}`);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    // this app's page first, then the page every app gets
    const own = `${appId} ${cc}/${hl}`;
    const p = own in pages ? pages[own] : pages[`${cc}/${hl}`];
    if (typeof p === 'function') return p(appId, cc, hl);
    if (typeof p === 'number') throw err(p);
    if (p === undefined) throw err(404);
    return { L: p === null ? null : snap(p) };
  };
  return { fetchPage, calls };
}
const CFG = { listing: { countries: ['us', 'in', 'vn'], gapMs: 7 } };

test('sweep: one app, an en-US default (no zz/en request), a 404 country, the daily US page skipped', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'us', snap({ lid: '1234' }), D);
  const { fetchPage, calls } = fakePlay({ 'zz/gsw': { lid: '0', loc: 'en-US' }, 'in/en': { lid: '0' }, 'vn/en': 404 });
  const gaps = [];
  const r = await sweep(st, { ids: ['a.b'], apps: {}, momentum: {}, cfg: CFG, today: D, fetchPage, gate: fakeGate(), sleep: async (ms) => gaps.push(ms) });
  assert.deepEqual(calls, ['a.b zz/gsw', 'a.b in/en', 'a.b vn/en']);
  assert.deepEqual(r, { due: 1, apps: 1, req: 3, ok: 2, fail: 0, na: 1, dropped: 0, changed: 0, stop: null, zz: 1, zzMain: 1, late: 0 });
  assert.deepEqual(gaps, [7, 7]);
  const e = st.apps['a.b'];
  assert.equal(e.sw, D);
  // the next sweep: planned now, from today's momentum (0 installs a day: slowEveryDays)
  assert.equal(e.nx, day(21));
  assert.deepEqual(bare(e.dl), { loc: 'en-US', d: D });
  assert.deepEqual(Object.keys(e.c).sort(), ['in', 'us', 'vn', 'zz']);
  assert.equal(e.c.zz.lid, '0');
  assert.equal(e.c.zz.v, e.c.in.v);
  assert.deepEqual(bare(e.c.vn), { d: D, na: 1 });
  // swept today: not due again
  assert.deepEqual(sweepDue(st, ['a.b'], { today: D }), []);
});

test('sweep: countries no longer checked are dropped after a full sweep (kept when it is not complete)', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'kr', snap({ lid: '3', t: 'Korea' }), day(-30)); // was a chart country
  recordSnap(st, 'a.b', 'fr', snap(), D); // fetched today (not a listing country)
  const apps = { 'a.b': { ranks: { ng: { c: 'TOOLS', p: 4 } } } };
  const bad = fakePlay({ 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': 500, 'vn/en': {}, 'ng/en': {} });
  await sweep(st, { ids: ['a.b'], apps, cfg: CFG, today: D, fetchPage: bad.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.ok(st.apps['a.b'].c.kr);
  assert.equal(Object.keys(st.apps['a.b'].v).length, 2);
  const good = fakePlay({ 'in/en': {} });
  const r = await sweep(st, { ids: ['a.b'], apps, cfg: CFG, today: D, fetchPage: good.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual(good.calls, ['a.b in/en']);
  assert.equal(r.apps, 1);
  assert.deepEqual(Object.keys(st.apps['a.b'].c).sort(), ['fr', 'in', 'ng', 'us', 'vn', 'zz']);
  // the variant only Korea used is gone
  assert.equal(Object.keys(st.apps['a.b'].v).length, 1);
});

test('sweep: the zz/en rule (another default language, no locale, no page without a country)', async () => {
  const run = async (gsw) => {
    const st = newStore();
    const { fetchPage, calls } = fakePlay({ 'zz/gsw': gsw, 'zz/en': { lid: '0', loc: 'en-US', mt: 'Japanese (Japan)' }, 'us/en': {}, 'in/en': {}, 'vn/en': {} });
    const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage, gate: fakeGate(), sleep: noSleep });
    return { st, r, calls: calls.map((c) => c.split(' ')[1]) };
  };
  // ja-JP default: zz/en fetched as the English reference (machine-translated here)
  const ja = await run({ lid: '0', loc: 'ja-JP', t: '日本' });
  assert.deepEqual(ja.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en']);
  assert.equal(ja.st.apps['a.b'].dl.loc, 'ja-JP');
  assert.equal(ja.st.apps['a.b'].v[ja.st.apps['a.b'].c.zz.v].mt, 'ja-JP');
  assert.equal(ja.r.zzMain, 2);
  // en-GB default (an en-US translation would differ): zz/en too
  assert.deepEqual((await run({ lid: '0', loc: 'en-GB' })).calls.slice(0, 2), ['zz/gsw', 'zz/en']);
  // no listing read from the gsw page, or no locale: zz/en
  assert.deepEqual((await run(null)).calls.slice(0, 2), ['zz/gsw', 'zz/en']);
  const noLoc = await run({ lid: '0', loc: null });
  assert.deepEqual(noLoc.calls.slice(0, 2), ['zz/gsw', 'zz/en']);
  assert.equal(noLoc.st.apps['a.b'].dl, undefined);
  // gl=zz served a custom listing (never seen): not the main listing, zz/en asked
  assert.deepEqual((await run({ lid: '5', loc: 'en-US' })).calls.slice(0, 2), ['zz/gsw', 'zz/en']);
  // 404 without a country: zz/en would say the same, not asked; then gsw in the first country that showed the main
  // listing (dlStep; "not found" here: a failed page that keeps the US row and leaves the default language unknown)
  const gone = await run(404);
  assert.deepEqual(gone.calls, ['zz/gsw', 'us/en', 'in/en', 'vn/en', 'us/gsw']);
  assert.deepEqual(bare(gone.st.apps['a.b'].c.zz), { d: D, na: 1 });
  assert.equal(gone.st.apps['a.b'].c.us.lid, '0');
  assert.equal(gone.st.apps['a.b'].dl, undefined);
  assert.deepEqual([gone.r.apps, gone.r.na, gone.r.fail], [1, 1, 1]);
});

test('sweep: the default language from a country when the page without a country is not the main listing (dlStep)', async () => {
  // from GitHub's machines gl=zz is the US page: here the US has a custom listing (lid 7), India and Vietnam the main one
  const pages = {
    'zz/gsw': { lid: '7', loc: 'en-US', t: 'US own' },
    'zz/en': { lid: '7', t: 'US own' },
    'us/en': { lid: '7', t: 'US own' },
    'in/en': { mt: 'German (Germany)', s: 'Plan (translated)' },
    'vn/en': { mt: 'German (Germany)', s: 'Plan (translated)' },
    'in/gsw': { loc: 'de-DE', t: 'Kalender', s: 'Plan' },
  };
  const go = async (st, pg = pages, o = {}) => {
    const p = fakePlay(pg);
    const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep, ...o });
    return { r, calls: p.calls.map((c) => c.split(' ')[1]) };
  };
  const st = newStore();
  const a = await go(st);
  // the custom gsw answer is not taken; after the plan, gsw in India (the first listing country with listing id "0")
  assert.deepEqual(a.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en', 'in/gsw']);
  const e = st.apps['a.b'];
  assert.deepEqual(bare(e.dl), { loc: 'de-DE', d: D, t: 'Kalender', s: 'Plan' });
  assert.equal(e.dl.q, e.n); // the latest read
  assert.deepEqual([a.r.apps, a.r.req, a.r.ok, a.r.fail, a.r.na, a.r.zz, a.r.zzMain, a.r.stop], [1, 6, 6, 0, 0, 2, 0, null]);
  // no row or snapshot from the gsw page: India keeps its English (machine-translated) row
  assert.deepEqual(Object.keys(e.c).sort(), ['in', 'us', 'vn', 'zz']);
  assert.equal(e.v[e.c.in.v].mt, 'de-DE');
  assert.equal(Object.values(e.v).some((v) => v.t === 'Kalender'), false);
  assert.equal(e.sw, D);
  // the page file and its conclusion: the default language, and no "no country" row (it is the US page)
  const f = pageFile(e, { id: 'a.b', today: D, cfg: CFG, store: st });
  assert.equal(f.dl, 'de-DE');
  assert.deepEqual([f.dlt, f.dls], ['Kalender', 'Plan']);
  assert.deepEqual(f.C.map((r) => [r.c, r.k]), [['us', 'A'], ['in', 'M'], ['vn', 'M']]);
  assert.ok(f.S.includes("Main listing default language: German (Germany); it has no English version, so English users get Google's translation."), f.S.join(' | '));
  // asked again the same day: nothing (the default language is read today)
  assert.deepEqual((await go(st)).calls, []);

  // the page without a country is the main listing: no extra request
  const main = await go(newStore(), { ...pages, 'zz/gsw': { loc: 'en-US' }, 'us/en': {} });
  assert.deepEqual(main.calls, ['zz/gsw', 'us/en', 'in/en', 'vn/en']);
  // no checked country shows the main listing: nothing to ask, the default language stays unknown, the app is swept
  const st2 = newStore();
  const none = await go(st2, { ...pages, 'in/en': { lid: '7', t: 'US own' }, 'vn/en': { lid: '8' } });
  assert.deepEqual(none.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en']);
  assert.deepEqual([st2.apps['a.b'].dl, st2.apps['a.b'].sw], [undefined, D]);
  const f2 = pageFile(st2.apps['a.b'], { id: 'a.b', today: D, cfg: CFG, store: st2 });
  assert.ok(f2.S.includes('United States and India share one custom listing.'), f2.S.join(' | '));
  assert.ok(f2.S.includes('No checked country shows the main listing: nothing to compare with.'), f2.S.join(' | '));
  assert.equal(f2.S.at(-1), 'Main listing default language: not known.');
  // the gsw page of that country fails ("not found", an error, no listing read) or shows a custom listing by now:
  // the default language stays unknown, the country's row stays, and the app is swept all the same
  for (const ans of [404, 500, null, { lid: '9', loc: 'de-DE' }]) {
    const s3 = newStore();
    const x = await go(s3, { ...pages, 'in/gsw': ans });
    assert.equal(x.calls.at(-1), 'in/gsw');
    assert.deepEqual([s3.apps['a.b'].dl, s3.apps['a.b'].sw, s3.apps['a.b'].c.in.lid], [undefined, D, '0'], String(ans));
    assert.equal(x.r.na, 0);
    assert.equal(x.r.apps, 1);
  }
  // "too many requests" on it: the sweep stops, the app stays due
  const s4 = newStore();
  const busy4 = await go(s4, { ...pages, 'in/gsw': 429 });
  assert.equal(busy4.r.stop, 'HTTP 429');
  assert.equal(s4.apps['a.b'].sw, undefined);
  // the request limit right before it: the app stays due; the next run that day asks only the gsw page
  const s5 = newStore();
  const cut5 = await go(s5, pages, { maxReq: 5 });
  assert.deepEqual([cut5.calls.length, cut5.r.apps, cut5.r.stop, s5.apps['a.b'].sw], [5, 0, 'request limit (5)', undefined]);
  assert.deepEqual(sweepDue(s5, ['a.b'], { cfg: CFG, today: D }), ['a.b']);
  const more = await go(s5);
  assert.deepEqual(more.calls, ['in/gsw']);
  assert.deepEqual([s5.apps['a.b'].dl.loc, s5.apps['a.b'].sw], ['de-DE', D]);
  // a "not found" page without a country read in an earlier run that day: the same (its row is saved by then)
  const s6 = newStore();
  await go(s6, { ...pages, 'zz/gsw': 404, 'us/en': {} }, { maxReq: 1 });
  assert.deepEqual(bare(s6.apps['a.b'].c.zz), { d: D, na: 1 });
  const six = await go(s6, { ...pages, 'us/en': {} });
  assert.deepEqual(six.calls, ['us/en', 'in/en', 'vn/en', 'us/gsw']);
});

test('sweep: an app that is not due and whose default language was never read: one gsw page first, once per sweep (lateStep)', async () => {
  // swept in full yesterday, before dlStep (or its page failed): the page without a country (the US page from GitHub)
  // shows a custom listing (lid 7), India and Vietnam the main one; no default language
  const mk = (rows = {}) => {
    const st = newStore();
    const r = { zz: { lid: '7', t: 'US own' }, us: { lid: '7', t: 'US own' }, in: { mt: 'German (Germany)', s: 'Plan (translated)' }, vn: { mt: 'German (Germany)', s: 'Plan (translated)' }, ...rows };
    for (const [cc, x] of Object.entries(r)) {
      if (x === 'na') recordNa(st, 'a.b', cc, day(-1));
      else recordSnap(st, 'a.b', cc, snap(x), day(-1));
    }
    Object.assign(st.apps['a.b'], { sw: day(-1), nx: day(6) });
    return st;
  };
  const pages = { 'a.b in/gsw': { loc: 'de-DE', t: 'Kalender', s: 'Plan' } };
  const go = async (st, pg = pages, o = {}) => {
    const p = fakePlay(pg);
    const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep, ...o });
    return { r, calls: p.calls };
  };
  const st = mk();
  assert.deepEqual(sweepDue(st, ['a.b'], { cfg: CFG, today: D }), []);
  const rows = JSON.stringify(st.apps['a.b'].c);
  const a = await go(st);
  assert.deepEqual(a.calls, ['a.b in/gsw']);
  const e = st.apps['a.b'];
  assert.deepEqual(bare(e.dl), { loc: 'de-DE', d: D, t: 'Kalender', s: 'Plan' });
  assert.equal(e.dl.q, e.n);
  // not a sweep: no row from it, the app keeps its sweep days and does not count as swept
  assert.equal(JSON.stringify(e.c), rows);
  assert.deepEqual([e.sw, e.nx, e.dk], [day(-1), day(6), day(-1)]);
  assert.deepEqual([a.r.due, a.r.apps, a.r.req, a.r.ok, a.r.fail, a.r.na, a.r.late, a.r.zz, a.r.stop], [0, 0, 1, 1, 0, 0, 1, 0, null]);
  assert.equal(pageFile(e, { id: 'a.b', today: D, cfg: CFG, store: st }).dl, 'de-DE');
  // read: nothing more, that day or later; the stored text has no dk once the default language is known
  assert.deepEqual((await go(st)).calls, []);
  assert.deepEqual((await go(st, pages, { today: day(1) })).calls, []);
  assert.doesNotMatch(serializeListings(st), /"dk"/);

  // its page fails ("not found", an error, no listing read) or shows a custom listing by now: asked once for this
  // sweep (dk), not again until the next sweep; no row changes, "not found" is not saved
  for (const ans of [404, 500, null, { lid: '9', loc: 'de-DE' }]) {
    const s2 = mk();
    const x = await go(s2, { 'a.b in/gsw': ans });
    assert.deepEqual(x.calls, ans === 500 ? ['a.b in/gsw', 'a.b in/gsw'] : ['a.b in/gsw'], String(ans));
    const e2 = s2.apps['a.b'];
    assert.deepEqual([e2.dl, e2.dk, e2.sw, e2.c.in.lid, x.r.na, x.r.fail], [undefined, day(-1), day(-1), '0', 0, ans === 404 || ans === 500 ? 1 : 0], String(ans));
    assert.deepEqual((await go(s2, pages)).calls, [], String(ans));
    assert.deepEqual((await go(s2, pages, { today: day(1) })).calls, [], String(ans));
    // dk is kept in the stored text
    assert.match(serializeListings(s2), new RegExp(`"dk":"${day(-1)}"`));
    // a new sweep (a new sweep day): asked once more
    Object.assign(e2, { sw: D, nx: day(7) });
    assert.deepEqual((await go(s2, pages)).calls, ['a.b in/gsw'], String(ans));
    assert.equal(e2.dl.loc, 'de-DE');
  }

  // the page without a country showed the main listing (its gsw page failed): that page, without a country
  const s3 = mk({ zz: { t: 'Main' }, us: { t: 'Main' } });
  const z = await go(s3, { 'a.b zz/gsw': { loc: 'pt-BR', t: 'Principal', s: 'Fotos' } });
  assert.deepEqual(z.calls, ['a.b zz/gsw']);
  assert.deepEqual([s3.apps['a.b'].dl.loc, s3.apps['a.b'].dl.t, z.r.zz, z.r.late], ['pt-BR', 'Principal', 0, 1]);
  assert.equal(s3.apps['a.b'].c.zz.v, mk({ zz: { t: 'Main' } }).apps['a.b'].c.zz.v);
  // no page shows the main listing (custom in India, not available in Vietnam): nothing to ask
  assert.deepEqual((await go(mk({ in: { lid: '7', t: 'US own' }, vn: 'na' }))).calls, []);
  // never swept in full: due, so the sweep asks (dlStep after its pages), not lateStep
  const full = {
    ...pages,
    'a.b zz/gsw': { lid: '7', loc: 'en-US', t: 'US own' },
    'a.b zz/en': { lid: '7', t: 'US own' },
    'a.b us/en': { lid: '7', t: 'US own' },
    'a.b in/en': { mt: 'German (Germany)', s: 'Plan (translated)' },
    'a.b vn/en': { mt: 'German (Germany)', s: 'Plan (translated)' },
  };
  const s4 = mk();
  delete s4.apps['a.b'].sw;
  const x4 = await go(s4, full);
  assert.deepEqual(x4.calls, ['a.b zz/gsw', 'a.b zz/en', 'a.b us/en', 'a.b in/en', 'a.b vn/en', 'a.b in/gsw']);
  assert.deepEqual([x4.r.late, x4.r.apps, s4.apps['a.b'].dk, s4.apps['a.b'].dl.loc], [0, 1, undefined, 'de-DE']);
  // swept today and its dlStep page failed: one more try in a later run (lateStep), then none until the next sweep
  const s8 = newStore();
  const x8 = await go(s8, { ...full, 'a.b in/gsw': 500 });
  assert.deepEqual([x8.calls.at(-1), s8.apps['a.b'].sw, s8.apps['a.b'].dl], ['a.b in/gsw', D, undefined]);
  const y8 = await go(s8, { ...full, 'a.b in/gsw': 500 });
  assert.deepEqual([y8.calls, y8.r.late, s8.apps['a.b'].dk], [['a.b in/gsw', 'a.b in/gsw'], 1, D]);
  assert.deepEqual((await go(s8, full)).calls, []);
  assert.deepEqual((await go(s8, full, { today: day(1) })).calls, []);

  // first, before the due apps; the request limit and "too many requests" count it
  const due = { 'c.d zz/gsw': { loc: 'en-US' }, 'c.d us/en': {}, 'c.d in/en': {}, 'c.d vn/en': {} };
  const s5 = mk();
  const p5 = fakePlay({ ...pages, ...due });
  const r5 = await sweep(s5, { ids: ['c.d', 'a.b'], cfg: CFG, today: D, fetchPage: p5.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(p5.calls[0], 'a.b in/gsw');
  assert.deepEqual([r5.due, r5.apps, r5.late, s5.apps['a.b'].dl.loc, s5.apps['c.d'].sw], [1, 1, 1, 'de-DE', D]);
  const s6 = mk();
  const p6 = fakePlay({ ...pages, ...due });
  const r6 = await sweep(s6, { ids: ['c.d', 'a.b'], cfg: CFG, today: D, fetchPage: p6.fetchPage, gate: fakeGate(), sleep: noSleep, maxReq: 1 });
  assert.deepEqual([p6.calls, r6.stop, r6.apps, s6.apps['c.d']], [['a.b in/gsw'], 'request limit (1)', 0, undefined]);
  const s7 = mk();
  const p7 = fakePlay({ ...due, 'a.b in/gsw': 429 });
  const r7 = await sweep(s7, { ids: ['c.d', 'a.b'], cfg: CFG, today: D, fetchPage: p7.fetchPage, gate: fakeGate(), sleep: noSleep });
  // "too many requests" on it: the sweep stops, and its try is not used (the next run asks it again)
  assert.deepEqual([r7.stop, r7.apps, s7.apps['a.b'].dl, s7.apps['a.b'].dk, s7.apps['c.d']?.sw], ['HTTP 429', 0, undefined, undefined, undefined]);
  const again7 = fakePlay({ ...pages, ...due });
  const r7b = await sweep(s7, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: again7.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([again7.calls, r7b.late, s7.apps['a.b'].dl?.loc], [['a.b in/gsw'], 1, 'de-DE']);
});

test('sweep: the default-language pages in more cases (dlStep, lateStep): which country, which day, a stop on the way', async () => {
  const call = (p) => p.calls.map((c) => c.split(' ')[1]);
  const run = async (st, pages, o = {}) => {
    const p = fakePlay(pages);
    const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep, ...o });
    return { r, calls: call(p) };
  };
  const custom = { lid: '7', t: 'US own' };
  const mt = { mt: 'German (Germany)', s: 'Plan (translated)' };
  const base = { 'zz/gsw': { lid: '7', loc: 'en-US', t: 'US own' }, 'zz/en': custom, 'us/en': custom, 'in/en': mt, 'vn/en': mt, 'in/gsw': { loc: 'de-DE' }, 'vn/gsw': { loc: 'de-DE' } };
  // rows of an earlier sweep (a custom listing without a country and in the US, the main listing in India and Vietnam)
  const old = (d, sw, rows = {}) => {
    const st = newStore();
    for (const [cc, x] of Object.entries({ zz: custom, us: custom, in: mt, vn: mt, ...rows })) {
      if (x === 'na') recordNa(st, 'a.b', cc, d);
      else recordSnap(st, 'a.b', cc, snap(x), d);
    }
    Object.assign(st.apps['a.b'], { sw, nx: new Date(Date.parse(sw) + 21 * DAY).toISOString().slice(0, 10) });
    return st;
  };

  // a page failed this run (the app stays due) but the default language was read today: the next run that day asks
  // only the failed page
  const s1 = newStore();
  const a1 = await run(s1, { ...base, 'vn/en': 500 });
  assert.deepEqual(a1.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en', 'vn/en', 'in/gsw']);
  assert.deepEqual([s1.apps['a.b'].dl.loc, s1.apps['a.b'].sw, s1.apps['a.b'].sf], ['de-DE', undefined, D]);
  assert.deepEqual((await run(s1, base)).calls, ['vn/en']);
  assert.equal(s1.apps['a.b'].sw, D);

  // dlStep takes a country that showed the main listing today: India failed today (its old row shows it), Vietnam
  const s2 = old(day(-30), day(-30));
  const a2 = await run(s2, { ...base, 'in/en': 500, 'in/gsw': 500 });
  assert.deepEqual(a2.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'in/en', 'vn/en', 'vn/gsw']);
  assert.equal(s2.apps['a.b'].dl.loc, 'de-DE');

  // the gsw page without a country showed a custom listing and its English page failed: dlStep all the same
  const s3 = newStore();
  const a3 = await run(s3, { ...base, 'zz/en': 500 });
  assert.deepEqual(a3.calls, ['zz/gsw', 'zz/en', 'zz/en', 'us/en', 'in/en', 'vn/en', 'in/gsw']);
  assert.equal(s3.apps['a.b'].dl.loc, 'de-DE');
  // both pages without a country failed today (its row of 30 days ago is custom): no dlStep (not known today)
  const s4 = old(day(-30), day(-30));
  const a4 = await run(s4, { ...base, 'zz/gsw': 500, 'zz/en': 500 });
  assert.deepEqual(a4.calls, ['zz/gsw', 'zz/gsw', 'zz/en', 'zz/en', 'us/en', 'in/en', 'vn/en']);
  assert.equal(s4.apps['a.b'].dl, undefined);

  // the main listing only in a chart country (Bangladesh): dlStep and lateStep ask there
  const chart = { 'a.b': { ranks: { bd: { p: 3 } } } };
  const s5 = newStore();
  const a5 = await run(s5, { ...base, 'in/en': { lid: '8' }, 'vn/en': { lid: '9' }, 'bd/en': mt, 'bd/gsw': { loc: 'de-DE' } }, { apps: chart });
  assert.deepEqual(a5.calls, ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en', 'bd/en', 'bd/gsw']);
  assert.equal(s5.apps['a.b'].dl.loc, 'de-DE');
  const s6 = old(day(-1), day(-1), { in: { lid: '8' }, vn: { lid: '9' }, bd: mt });
  assert.deepEqual((await run(s6, { 'bd/gsw': { loc: 'de-DE' } }, { apps: chart })).calls, ['bd/gsw']);
  assert.equal(s6.apps['a.b'].dl.loc, 'de-DE');

  // lateStep: "not found" without a country (no US page): the first country that shows the main listing
  const s7 = old(day(-1), day(-1), { zz: 'na', us: 'na' });
  assert.deepEqual((await run(s7, base)).calls, ['in/gsw']);
  assert.equal(s7.apps['a.b'].dl.loc, 'de-DE');
  // an app due and without a default language: its sweep (with dlStep), no lateStep page besides
  const s8 = old(day(-30), day(-30));
  const a8 = await run(s8, base);
  assert.deepEqual([a8.calls, a8.r.late, a8.r.apps], [['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en', 'in/gsw'], 0, 1]);

  // a stop on the way: another app's "too many requests" lands while a default-language page is still asked
  const later = (ms, ans) => () => new Promise((res, rej) => setTimeout(() => (typeof ans === 'number' ? rej(err(ans)) : res({ L: snap(ans) })), ms));
  for (const [ans, used] of [[404, true], [500, false]]) {
    // lateStep: the page's "not found" is an answer (its try is used), never "not available"; another error: not used
    const s9 = old(day(-1), day(-1));
    s9.apps['b.b'] = structuredClone(s9.apps['a.b']);
    const p9 = fakePlay({ 'b.b in/gsw': later(10, 429), 'a.b in/gsw': later(40, ans) });
    const r9 = await sweep(s9, { ids: ['b.b', 'a.b'], cfg: CFG, today: D, fetchPage: p9.fetchPage, gate: fakeGate(), sleep: noSleep });
    assert.deepEqual([r9.stop, r9.na, r9.late, s9.apps['a.b'].c.in.lid, s9.apps['a.b'].c.in.d, s9.apps['a.b'].dk, s9.apps['b.b'].dk], ['HTTP 429', 0, 2, '0', day(-1), used ? day(-1) : undefined, undefined], String(ans));
    // the same when the page without a country showed the main listing (lateStep's page is zz/gsw): its row stays
    const s9z = old(day(-1), day(-1), { zz: mt });
    s9z.apps['b.b'] = structuredClone(s9z.apps['a.b']);
    const p9z = fakePlay({ 'b.b zz/gsw': later(10, 429), 'a.b zz/gsw': later(40, ans) });
    const r9z = await sweep(s9z, { ids: ['b.b', 'a.b'], cfg: CFG, today: D, fetchPage: p9z.fetchPage, gate: fakeGate(), sleep: noSleep });
    assert.deepEqual(p9z.calls, ['b.b zz/gsw', 'a.b zz/gsw'], String(ans));
    assert.deepEqual([r9z.stop, r9z.na, r9z.zz, s9z.apps['a.b'].c.zz.lid, s9z.apps['a.b'].c.zz.d, s9z.apps['a.b'].dk], ['HTTP 429', 0, 0, '0', day(-1), used ? day(-1) : undefined], String(ans));
    // dlStep of a due app: its country rows stay; "not found" (an answer): the app is swept; another error: it stays due
    const s10 = newStore();
    const p10 = fakePlay({ ...base, 'a.b in/gsw': later(40, ans), 'c.d zz/gsw': later(20, 429) });
    const r10 = await sweep(s10, { ids: ['a.b', 'c.d'], cfg: CFG, today: D, fetchPage: p10.fetchPage, gate: fakeGate(), sleep: noSleep });
    assert.ok(p10.calls.includes('a.b in/gsw'), String(ans));
    assert.deepEqual([r10.stop, r10.na, s10.apps['a.b'].c.in.lid, s10.apps['a.b'].dl, s10.apps['a.b'].sw], ['HTTP 429', 0, '0', undefined, used ? D : undefined], String(ans));
  }
});

test('sweep: the default language\'s own text change is about the main listing, not a custom listing without a country', async () => {
  // a Japanese main listing; the page without a country (the US page) shows a custom listing, machine-translated
  const mk = () => {
    const st = newStore();
    recordSnap(st, 'r.n', 'zz', snap({ lid: '7', mt: 'Japanese (Japan)', s: 'Own words, translated' }), day(-9));
    recordDefault(st, 'r.n', snap({ loc: 'ja-JP', t: 'A', s: 'a' }), day(-9));
    recordDefault(st, 'r.n', snap({ loc: 'ja-JP', t: 'A', s: 'b' }), day(-2)); // the main listing's own text changed
    assert.equal(st.apps['r.n'].dl.c, day(-2));
    st.apps['r.n'].sw = day(-30);
    return st;
  };
  const pages = {
    'zz/gsw': { lid: '7', loc: 'ja-JP' },
    'us/en': { lid: '7', mt: 'Japanese (Japan)', s: 'Own words, translated anew' },
    'in/en': { mt: 'Japanese (Japan)', s: 'b, translated' },
    'vn/en': { mt: 'Japanese (Japan)', s: 'b, translated' },
    'in/gsw': { loc: 'ja-JP', t: 'A', s: 'b' },
  };
  // the custom listing's new machine translation without a country: no change (the default language is the main one)
  const st = mk();
  const p = fakePlay({ ...pages, 'zz/en': { lid: '7', mt: 'Japanese (Japan)', s: 'Own words, translated anew' } });
  await sweep(st, { ids: ['r.n'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual(p.calls.map((c) => c.split(' ')[1]), ['zz/gsw', 'zz/en', 'us/en', 'in/en', 'vn/en', 'in/gsw']);
  const e = st.apps['r.n'];
  assert.deepEqual(e.h.filter((h) => h.c === 'zz'), []);
  assert.equal(e.c.zz.since, day(-9));
  // the same page without a country showing the main listing: its new machine translation is that change
  const st2 = mk();
  st2.apps['r.n'].c.zz.lid = '0';
  const p2 = fakePlay({ ...pages, 'zz/gsw': { loc: 'ja-JP', t: 'A', s: 'b' }, 'zz/en': { mt: 'Japanese (Japan)', s: 'Own words, translated anew' } });
  await sweep(st2, { ids: ['r.n'], cfg: CFG, today: D, fetchPage: p2.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual(st2.apps['r.n'].h.filter((h) => h.c === 'zz').map((h) => h.f), [['s']]);
});

test('sweep: "too many requests" mid-app stops everything; the app is not marked swept', async () => {
  const st = newStore();
  const pages = { 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'a.b in/en': 429, 'in/en': {}, 'vn/en': {} };
  const one = fakePlay(pages);
  const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: one.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual(one.calls, ['a.b zz/gsw', 'a.b us/en', 'a.b in/en']);
  assert.deepEqual(r, { due: 1, apps: 0, req: 3, ok: 2, fail: 1, na: 0, dropped: 0, changed: 0, stop: 'HTTP 429', zz: 1, zzMain: 1, late: 0 });
  // what was read before the stop is kept; the app stays due
  assert.equal(st.apps['a.b'].sw, undefined);
  assert.ok(st.apps['a.b'].c.us);
  assert.equal(st.apps['a.b'].c.in, undefined);
  assert.deepEqual(sweepDue(st, ['a.b'], { today: D }), ['a.b']);
  // two apps at a time: the other app stops too, the third never starts
  const two = fakePlay(pages);
  const r2 = await sweep(newStore(), { ids: ['a.b', 'c.d', 'e.f'], momentum: { 'a.b': 9, 'c.d': 5 }, cfg: CFG, today: D, fetchPage: two.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r2.stop, 'HTTP 429');
  assert.equal(r2.apps, 0);
  assert.ok(r2.fail >= 1);
  assert.ok(!two.calls.some((c) => c.endsWith('vn/en') || c.startsWith('e.f')));
  // the real gate (pauses 0): the first 503 stops it
  const st3 = newStore();
  const p3 = fakePlay({ 'zz/gsw': 503 });
  const r3 = await sweep(st3, { ids: ['a.b', 'c.d', 'e.f'], cfg: CFG, today: D, fetchPage: p3.fetchPage, gate: makeGate({ n: 2, gapMs: 0, pauses: 0 }), sleep: noSleep });
  assert.equal(r3.stop, 'HTTP 503');
  assert.ok(p3.calls.length <= 2);
  assert.deepEqual(Object.keys(st3.apps), []);
});

test('sweep: another error keeps the old data and the app due; retries count as requests', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'in', snap({ t: 'Old India' }), day(-9));
  let tries = 0;
  const { fetchPage, calls } = fakePlay({ 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': () => (tries++, Promise.reject(err(500))), 'vn/en': { t: 'Viet' } });
  const r = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(tries, 2);
  assert.equal(calls.length, 5);
  assert.deepEqual(r, { due: 1, apps: 0, req: 5, ok: 3, fail: 1, na: 0, dropped: 0, changed: 0, stop: null, zz: 1, zzMain: 1, late: 0 });
  const e = st.apps['a.b'];
  assert.equal(e.sw, undefined);
  assert.equal(e.sf, D); // the first day the sweep could not finish
  assert.equal(e.v[e.c.in.v].t, 'Old India');
  assert.equal(e.c.in.d, day(-9));
  assert.equal(e.v[e.c.vn.v].t, 'Viet');
  assert.deepEqual(sweepDue(st, ['a.b'], { today: D }), ['a.b']);
  // the next run the same day asks only what is missing, and then marks it swept
  const again = fakePlay({ 'in/en': { t: 'New India' } });
  const r2 = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: again.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual(again.calls, ['a.b in/en']);
  assert.equal(r2.apps, 1);
  assert.equal(r2.changed, 1);
  assert.equal(e.sw, D);
  assert.equal(e.sf, undefined);
  assert.deepEqual(e.h.map((h) => [h.c, h.f]), [['in', ['t']]]);
});

test('sweep: a page that keeps failing costs one more day, not every run: the next day the app is swept anyway', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'in', snap({ t: 'Old India' }), day(-9));
  const pages = { 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': 500, 'vn/en': {} };
  const r1 = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r1.apps, 0);
  const e = st.apps['a.b'];
  // a later run the same day: still the first day, still due
  await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([e.sw, e.sf], [undefined, D]);
  // the next day it fails again: swept (India keeps its old data), due again on the planned day
  const r3 = await sweep(st, { ids: ['a.b'], momentum: { 'a.b': 5000 }, cfg: CFG, today: day(1), fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r3.apps, 1);
  assert.deepEqual([e.sw, e.sf, e.nx], [day(1), undefined, day(8)]);
  assert.equal(e.v[e.c.in.v].t, 'Old India');
  assert.deepEqual(sweepDue(st, ['a.b'], { today: day(2) }), []);
  assert.ok(serializeListings(st).includes(`"sw":"${day(1)}","nx":"${day(8)}"`));
  // a stop (429/503, time or request limit) is not a failed page: no sf
  const st2 = newStore();
  await sweep(st2, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: fakePlay({ ...pages, 'in/en': 429 }).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(st2.apps['a.b'].sf, undefined);
});

test('sweep: a run with no answer at all for an app marks nothing (no forced sweep on a later day, no empty entry)', async () => {
  const down = { 'zz/gsw': 500, 'zz/en': 500, 'us/en': 500, 'in/en': 500, 'vn/en': 500 };
  const run = (st, today, pages) => sweep(st, { ids: ['a.b'], momentum: { 'a.b': 5000 }, cfg: CFG, today, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  // the daily US row only; every sweep page fails in a run before midnight (UTC) and again in a run after it
  const st = newStore();
  recordSnap(st, 'a.b', 'us', snap(), D);
  const e = st.apps['a.b'];
  const r1 = await run(st, D, down);
  assert.deepEqual([r1.apps, r1.fail, e.sw, e.sf], [0, 4, undefined, D]);
  const r2 = await run(st, day(1), down);
  assert.deepEqual([r2.apps, r2.fail, e.sw, e.sf, e.nx], [0, 5, undefined, D, undefined]);
  assert.deepEqual(sweepDue(st, ['a.b'], { today: day(1) }), ['a.b']);
  const f = pageFile(e, { id: 'a.b', today: day(1), cfg: CFG, store: st });
  assert.equal(f.next, null);
  assert.equal(f.S[0], 'Only the United States listing is checked so far (daily); the other countries follow within a few days.');
  // a later day with answers again (India still failing): swept, India has no row yet
  const pages = { 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': 500, 'vn/en': {} };
  const r3 = await run(st, day(2), pages);
  assert.deepEqual([r3.apps, e.sw, e.sf, e.nx], [1, day(2), undefined, day(9)]);
  assert.deepEqual(Object.keys(e.c).sort(), ['us', 'vn', 'zz']);
  // a never-seen app with no answer: no entry at all, on either day, and still due
  const st2 = newStore();
  await run(st2, D, down);
  await run(st2, day(1), down);
  assert.deepEqual(st2.apps, {});
  assert.deepEqual(sweepDue(st2, ['a.b'], { today: day(1) }), ['a.b']);
  // a page that answers without a readable listing is no answer either
  const st3 = newStore();
  recordSnap(st3, 'a.b', 'us', snap(), D);
  await run(st3, D, down);
  await run(st3, day(1), { ...down, 'vn/en': null });
  assert.deepEqual([st3.apps['a.b'].sw, st3.apps['a.b'].sf], [undefined, D]);
});

test('sweep: deadline and request cap start nothing more; 2 apps at a time, one request at a time per app', async () => {
  const pages = { 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': {}, 'vn/en': {} };
  // a deadline already past: nothing at all
  const p0 = fakePlay(pages);
  const r0 = await sweep(newStore(), { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p0.fetchPage, gate: fakeGate(), deadline: Date.now() - 1, sleep: noSleep });
  assert.equal(r0.stop, 'time limit');
  assert.deepEqual(p0.calls, []);
  // the deadline passes in the gap before the third request of an app (a fake clock: each gap is 600 ms)
  const realNow = Date.now;
  let clock = 1e12;
  Date.now = () => clock;
  try {
    const st1 = newStore();
    const p1 = fakePlay(pages);
    const r1 = await sweep(st1, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p1.fetchPage, gate: fakeGate(), deadline: clock + 1000, sleep: async () => void (clock += 600) });
    assert.equal(r1.stop, 'time limit');
    assert.deepEqual(p1.calls, ['a.b zz/gsw', 'a.b us/en']);
    assert.equal(r1.apps, 0);
    assert.equal(st1.apps['a.b'].sw, undefined);
    assert.ok(st1.apps['a.b'].c.us);
  } finally {
    Date.now = realNow;
  }
  // request cap: 5 requests over 2 apps
  const st = newStore();
  const p2 = fakePlay(pages);
  const r2 = await sweep(st, { ids: ['a.b', 'c.d', 'e.f'], cfg: CFG, today: D, fetchPage: p2.fetchPage, gate: fakeGate(), maxReq: 5, sleep: noSleep });
  assert.equal(r2.req, 5);
  assert.equal(p2.calls.length, 5);
  assert.equal(r2.stop, 'request limit (5)');
  assert.ok(!p2.calls.some((c) => c.startsWith('e.f')));
  assert.equal(r2.apps, 0);
  // concurrency: at most 2 requests in flight, never 2 of the same app
  const inFlight = new Map();
  let most = 0;
  let total = 0;
  const fetchPage = async (appId) => {
    total++;
    inFlight.set(appId, (inFlight.get(appId) || 0) + 1);
    assert.equal(inFlight.get(appId), 1);
    most = Math.max(most, [...inFlight.values()].reduce((s, x) => s + x, 0));
    await new Promise((r) => setTimeout(r, 2));
    inFlight.set(appId, inFlight.get(appId) - 1);
    return { L: snap({ loc: 'en-US' }) };
  };
  const r3 = await sweep(newStore(), { ids: ['a.b', 'c.d', 'e.f', 'g.h'], cfg: CFG, today: D, fetchPage, gate: makeGate({ n: 2, gapMs: 0, pauses: 0 }), sleep: noSleep });
  assert.equal(most, 2);
  assert.equal(total, 16);
  assert.equal(r3.apps, 4);
});

test('sweep: never throws (bad arguments, a broken gate, a fetchPage that throws oddly); history counted', async () => {
  assert.equal((await sweep(null, { fetchPage: async () => ({}), today: D })).stop, 'error: bad arguments');
  assert.equal((await sweep(newStore(), { today: D })).stop, 'error: bad arguments');
  assert.equal((await sweep(newStore(), { fetchPage: async () => ({}), today: 'x' })).stop, 'error: bad arguments');
  const broken = { stop: null, ask: () => { throw new TypeError('gate broke'); } };
  const r = await sweep(newStore(), { ids: ['a.b'], cfg: CFG, today: D, fetchPage: async () => ({}), gate: broken, sleep: noSleep });
  assert.equal(r.stop, null);
  // gsw failed, so the default language is unknown: zz/en is asked too
  assert.equal(r.fail, 5);
  const odd = await sweep(newStore(), { ids: ['a.b'], cfg: CFG, today: D, fetchPage: () => { throw 'a string'; }, gate: fakeGate(), sleep: noSleep });
  assert.equal(odd.apps, 0);
  assert.equal(odd.stop, null);
  // answers that are not listings: counted as answers, but as failed pages (no listing can be read): nothing recorded,
  // no entry, the app not marked swept
  const st = newStore();
  const junk = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: async () => 'junk', gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([junk.ok, junk.apps, junk.zz], [5, 0, 0]);
  assert.equal(st.apps['a.b'], undefined);
  // a change seen by the sweep counts in "changed"
  const st2 = newStore();
  recordSnap(st2, 'a.b', 'in', snap({ t: 'Before' }), day(-30));
  st2.apps['a.b'].sw = day(-30);
  const p = fakePlay({ 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': {}, 'vn/en': {} });
  const r2 = await sweep(st2, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r2.changed, 1);
  assert.equal(st2.apps['a.b'].sw, D);
});

test('sweep: a page whose listing cannot be read counts as failed: its country keeps its row, the app one more day', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'in', snap({ t: 'Old India' }), day(-9));
  const pages = { 'zz/gsw': { loc: 'en-US' }, 'us/en': {}, 'in/en': null, 'vn/en': {} };
  const r1 = await sweep(st, { ids: ['a.b'], cfg: CFG, today: D, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([r1.apps, r1.ok, r1.fail], [0, 4, 0]);
  const e = st.apps['a.b'];
  assert.deepEqual([e.sw, e.sf, e.v[e.c.in.v].t, e.c.in.d], [undefined, D, 'Old India', day(-9)]);
  // the next day the same: swept anyway, India keeps its old row
  const r2 = await sweep(st, { ids: ['a.b'], cfg: CFG, today: day(1), fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r2.apps, 1);
  assert.deepEqual([e.sw, e.sf, e.v[e.c.in.v].t, e.c.in.d], [day(1), undefined, 'Old India', day(-9)]);
});

test('sweep: a try again after an error never goes past the request limit or the deadline', async () => {
  const pages = (fail) => ({ 'zz/gsw': { loc: 'en-US', lid: '0' }, 'us/en': {}, 'in/en': fail, 'vn/en': {} });
  const run = (o, fail = () => Promise.reject(err(500))) => {
    const p = fakePlay(pages(fail));
    return sweep(newStore(), { ids: ['a.b'], cfg: CFG, today: D, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep, ...o }).then((r) => ({ r, calls: p.calls }));
  };
  // room for it: the failed page is asked twice
  const roomy = await run({ maxReq: 10 });
  assert.deepEqual([roomy.r.req, roomy.calls.length], [5, 5]);
  // its try again would be the 4th request of 3
  const full = await run({ maxReq: 3 });
  assert.deepEqual([full.r.req, full.calls.length, full.r.stop, full.r.fail], [3, 3, 'request limit (3)', 1]);
  // the deadline passed while the page failed
  const late = await run({ deadline: Date.now() + 40 }, () => new Promise((_, no) => setTimeout(() => no(err(500)), 80)));
  assert.deepEqual([late.r.req, late.calls.length, late.r.stop], [3, 3, 'time limit']);
});

test('sweep: no try again once the sweep stopped ("not found" for most pages while the page failed)', async () => {
  const cfg = { listing: { countries: ['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg'], gapMs: 0 } };
  let n404 = 0;
  const calls = [];
  const fetchPage = async (id, cc) => {
    calls.push(`${id} ${cc}`);
    if (id === 'bad.a') {
      if (cc === 'zz') return { L: snap({ t: 'T' }) };
      // its US page fails after the other apps' "not found" answers stopped the sweep: the gate would try again
      for (let i = 0; n404 < 31 && i < 5000; i++) await new Promise((r) => setTimeout(r, 1));
      throw err(500);
    }
    await new Promise((r) => setImmediate(r));
    n404++;
    throw err(404);
  };
  const ids = ['bad.a', 'na.0', 'na.1', 'na.2'];
  const r = await sweep(newStore(), { ids, momentum: { 'bad.a': 10, 'na.0': 9, 'na.1': 8, 'na.2': 7 }, cfg, today: D, fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(calls.filter((c) => c === 'bad.a us').length, 1);
  assert.deepEqual([r.stop, r.req, r.fail, r.dropped], ['"not found" for 31 of 32 pages', 33, 1, 31]);
});

test('sweep: "not found" for most answers (Google failing): none saved, the apps stay due, the sweep stops', async () => {
  const cfg = { listing: { countries: ['us', 'in', 'vn', 'br', 'id', 'de', 'gb', 'mx', 'tr'], gapMs: 0 } };
  const ids = Array.from({ length: 8 }, (_, i) => `app${i}.x`);
  const mk = () => {
    const st = newStore();
    // swept a month ago, a custom listing in India
    for (const id of ids) {
      recordSnap(st, id, 'in', snap({ t: 'India', lid: '5' }), day(-30));
      st.apps[id].sw = day(-30);
    }
    return st;
  };
  // every page "not found": 10 pages an app (gsw, then 9 countries; no zz/en after a gsw 404)
  const st = mk();
  const all = fakePlay({});
  const r = await sweep(st, { ids, cfg, today: D, fetchPage: all.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.equal(r.apps, 0);
  assert.ok(r.na > 30 && r.na <= 32, `stopped after the 31st: ${r.na}`);
  assert.deepEqual([r.dropped, r.req, all.calls.length], [r.na, r.na, r.na]);
  assert.equal(r.stop, '"not found" for 31 of 31 pages'); // the other app's page on its way still answered
  for (const id of ids) {
    const e = st.apps[id];
    assert.deepEqual([e.sw, e.c.in.lid, Object.keys(e.c)], [day(-30), '5', ['in']]);
  }
  assert.deepEqual(sweepDue(st, ids, { today: day(1) }).length, ids.length);
  // 30 of them, all the answers of 3 apps: saved (an app missing in every checked country can happen)
  const st3 = mk();
  const three = await sweep(st3, { ids: ids.slice(0, 3), cfg, today: D, fetchPage: fakePlay({}).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([three.apps, three.na, three.dropped, three.stop], [3, 30, 0, null]);
  assert.deepEqual(bare(st3.apps['app0.x'].c.in), { d: D, na: 1 });
  assert.equal(Object.values(st3.apps['app0.x'].c).filter((x) => x.na).length, 10);
  // among apps that answer, one missing everywhere but one country: saved, and that app swept
  const st4 = mk();
  const some = fakePlay({ 'zz/gsw': { loc: 'en-US', lid: '0' }, 'us/en': {}, 'in/en': {}, 'vn/en': {}, 'br/en': {}, 'id/en': {}, 'de/en': {}, 'gb/en': {}, 'mx/en': {}, 'tr/en': {}, ...Object.fromEntries(['zz/gsw', 'in/en', 'vn/en', 'br/en', 'id/en', 'de/en', 'gb/en', 'mx/en', 'tr/en'].map((k) => [`app0.x ${k}`, 404])) });
  const r4 = await sweep(st4, { ids, cfg, today: D, fetchPage: some.fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([r4.apps, r4.na, r4.dropped, r4.stop], [8, 9, 0, null]);
  const a0 = st4.apps['app0.x'];
  assert.deepEqual([a0.sw, bare(a0.c.in), a0.c.us.lid], [D, { d: D, na: 1 }, '0']);
});

test('sweep: a "not found" stop holds when a listing still on its way lands after it', async () => {
  const cfg = { listing: { countries: ['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg'], gapMs: 0 } };
  let n404 = 0;
  const fetchPage = async (id, cc, hl) => {
    if (id === 'ok.a') {
      // 14 listings (a de-DE default: zz/en too); Egypt's answers once the other apps' "not found" stopped the sweep
      if (cc === 'eg') for (let i = 0; n404 < 31 && i < 5000; i++) await new Promise((r) => setTimeout(r, 1));
      return { L: snap(hl === 'gsw' ? { loc: 'de-DE', t: 'Titel' } : { t: 'T' }) };
    }
    await new Promise((r) => setImmediate(r));
    n404++;
    throw err(404);
  };
  const st = newStore();
  const ids = ['ok.a', 'na.0', 'na.1', 'na.2'];
  const r = await sweep(st, { ids, momentum: { 'ok.a': 10, 'na.0': 9, 'na.1': 8, 'na.2': 7 }, cfg, today: D, fetchPage, gate: fakeGate(), sleep: noSleep });
  // 31 of 45 at the end would be under 70%: the stop still counts, none of them saved, only ok.a swept
  assert.deepEqual([r.stop, r.na, r.ok, r.dropped, r.apps], ['"not found" for 31 of 44 pages', 31, 14, 31, 1]);
  assert.equal(st.apps['ok.a'].sw, D);
  for (const id of ids.slice(1)) assert.equal(st.apps[id], undefined);
});

test('recordSnap: one history record per change, other countries join it (o); historyKeep counts changes', () => {
  const st = newStore();
  const id = 'com.many';
  const cs = ['us', 'in', 'br', 'id', 'de'];
  for (const cc of cs) recordSnap(st, id, cc, snap({ t: 'Old' }), day(0));
  recordSnap(st, id, 'mx', snap({ t: 'Old', lid: '77' }), day(0)); // a custom listing with the same content
  const e = st.apps[id];
  const vOld = e.c.us.v;
  // the new title seen by the US daily page, then by a sweep in the other countries the next day
  const first = recordSnap(st, id, 'us', snap({ t: 'New' }), day(1));
  const vNew = e.c.us.v;
  assert.deepEqual(first, [{ d: day(1), q: 7, c: 'us', f: ['t'], a: vOld, b: vNew, l: '0' }]);
  for (const cc of [...cs.slice(1), 'mx']) assert.deepEqual(recordSnap(st, id, cc, snap({ t: 'New' }), day(2), { sweep: true }), []);
  // one record: its first day and country, the others joined; Mexico's switch to the main listing adds its field
  assert.deepEqual(e.h, [{ d: day(1), q: 7, c: 'us', f: ['t', 'lid'], a: vOld, b: vNew, l: '0', o: ['in', 'br', 'id', 'de', 'mx'] }]);
  assert.equal(e.c.mx.since, day(2));
  assert.ok(serializeListings(st).includes(`"h":[{"d":"${day(1)}","q":7,"c":"us","f":["t","lid"],"a":"${vOld}","b":"${vNew}","l":"0","o":["in","br","id","de","mx"]}]`));
  // the same change again in a country already in it (back and forth): new records
  recordSnap(st, id, 'us', snap({ t: 'Old' }), day(3));
  recordSnap(st, id, 'us', snap({ t: 'New' }), day(4));
  assert.deepEqual(e.h.map((h) => [h.d, h.c, h.o ?? null]), [[day(1), 'us', ['in', 'br', 'id', 'de', 'mx']], [day(3), 'us', null], [day(4), 'us', null]]);
  // the page: one row per change, with every country that saw it
  const f = pageFile(e, { id, today: day(4), cfg: { listing: { countries: [...cs, 'mx'] } }, store: st });
  assert.deepEqual(f.H.map((r) => [r.d, r.cs]), [[day(4), ['us']], [day(3), ['us']], [day(1), ['us', 'in', 'br', 'id', 'de', 'mx']]]);
  // two records of one change on the page (the main listing seen with listing id 0 by the daily page and the sweep,
  // and without a country where it could not be read): one row at the first day, every country of both, in row order
  const s2 = newStore();
  const at = (t, cc) => (cc === 'zz' ? { ...snap({ t }), lid: null } : snap({ t }));
  for (const cc of ['zz', 'us', 'in']) recordSnap(s2, id, cc, at('A', cc), day(0));
  recordSnap(s2, id, 'zz', at('B', 'zz'), day(1), { sweep: true });
  recordSnap(s2, id, 'us', at('B', 'us'), day(2));
  recordSnap(s2, id, 'in', at('B', 'in'), day(2), { sweep: true });
  assert.deepEqual(s2.apps[id].h.map((h) => [h.c, h.o ?? null, h.l]), [['zz', null, null], ['us', ['in'], '0']]);
  const f2 = pageFile(s2.apps[id], { id, today: day(2), cfg: CFG, store: s2 });
  assert.deepEqual(f2.H.map((r) => [r.d, r.cs, r.k]), [[day(1), ['zz', 'us', 'in'], 'M']]);
  // historyKeep counts changes: 5 changes seen in 17 countries, 4 kept whole
  const s17 = newStore();
  const c17 = ['us', 'in', 'br', 'id', 'de', 'gb', 'mx', 'tr', 'vn', 'ph', 'jp', 'eg', 'fr', 'it', 'es', 'ca', 'zz'];
  for (let i = 0; i <= 5; i++) for (const cc of c17) recordSnap(s17, id, cc, snap({ t: `Title ${i}` }), day(i), { keep: 4, sweep: true });
  const h17 = s17.apps[id].h;
  assert.deepEqual(h17.map((h) => [h.d, 1 + (h.o?.length ?? 0)]), [2, 3, 4, 5].map((i) => [day(i), 17]));
  // and every one of them keeps its two variants (the newest 10 changes do)
  for (const h of h17) assert.ok(s17.apps[id].v[h.a] && s17.apps[id].v[h.b]);
});

test('a change seen after the app\'s sweep on its own day: shown at once as the main listing, swept again the next day', async () => {
  const st = newStore();
  const id = 'a.b';
  const pages = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  // the morning: the US daily page, then the sweep
  recordSnap(st, id, 'us', snap({ t: 'Old' }), D);
  assert.equal((await sweep(st, { ids: [id], cfg: CFG, today: D, fetchPage: fakePlay(pages('Old')).fetchPage, gate: fakeGate(), sleep: noSleep })).apps, 1);
  const e = st.apps[id];
  assert.equal(e.sw, D);
  // a later count page that day: a new title on the main listing, read after every page of the sweep
  const ch = recordSnap(st, id, 'us', snap({ t: 'New' }), D);
  assert.deepEqual(ch.map((h) => [h.d, h.q, h.c]), [[D, 6, 'us']]);
  assert.deepEqual(vs(e.m), { v: e.c.us.v, s: D });
  // the page: the new title is the main listing in every row (the sweep's rows of that day are older), and it says so
  const f = pageFile(e, { id, today: D, cfg: CFG, store: st });
  assert.equal(f.V[f.main].t, 'New');
  assert.deepEqual(f.C.map((r) => [r.c, f.V[r.v].t]), [['zz', 'New'], ['us', 'New'], ['in', 'New'], ['vn', 'New']]);
  assert.match(f.S.join(' '), /title \(seen 20 Dec, main listing\)/);
  assert.equal(f.next, day(1));
  // not due again today (the countries asked today are not asked again today); tomorrow, before the never swept
  assert.deepEqual(sweepDue(st, [id], { today: D }), []);
  assert.deepEqual(sweepDue(st, ['new.app', id], { today: day(1) }), [id, 'new.app']);
  // the next day's sweep: the other countries join the change's record; then nothing is due
  const p2 = fakePlay(pages('New'));
  assert.equal((await sweep(st, { ids: [id], cfg: CFG, today: day(1), fetchPage: p2.fetchPage, gate: fakeGate(), sleep: noSleep })).apps, 1);
  assert.deepEqual(e.h.map((h) => [h.d, h.c, h.o]), [[D, 'us', ['zz', 'in', 'vn']]]);
  assert.deepEqual([e.sw, sweepDue(st, [id], { today: day(2) })], [day(1), []]);
  const f2 = pageFile(e, { id, today: day(1), cfg: CFG, store: st });
  assert.equal(f2.next, day(22));
  // Main shows the new title seen since the day the US page saw it (not the sweep's day); each country its own day
  assert.deepEqual(f2.C.map((r) => [r.c, r.since]), [['zz', D], ['us', D], ['in', day(1)], ['vn', day(1)]]);
  // the next day the US daily page is the newest main row: the same days
  recordSnap(st, id, 'us', snap({ t: 'New' }), day(2));
  const f3 = pageFile(e, { id, today: day(2), cfg: CFG, store: st });
  assert.deepEqual(f3.C.map((r) => [r.c, r.d, r.since]), [['zz', day(1), D], ['us', day(2), D], ['in', day(1), day(1)], ['vn', day(1), day(1)]]);
});

test('a change seen before the app\'s sweep that day, or by its first page of the app that day: nothing due again', async () => {
  const id = 'a.b';
  const pages = (zz, us, inn = us, vn = us) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t: zz }, 'us/en': { t: us }, 'in/en': { t: inn }, 'vn/en': { t: vn } });
  const run = (st, p, today) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(p).fetchPage, gate: fakeGate(), sleep: noSleep });
  const mk = async () => {
    const st = newStore();
    await run(st, pages('Old', 'Old'), day(-21));
    return st;
  };
  // the daily page in the morning (the last sweep 3 weeks ago): due now; the sweep that day: the others join
  const st = await mk();
  assert.equal(recordSnap(st, id, 'us', snap({ t: 'New' }), D).length, 1);
  assert.deepEqual(sweepDue(st, [id], { today: D }), [id]);
  assert.equal((await run(st, pages('New', 'New'), D)).apps, 1);
  assert.deepEqual(st.apps[id].h.map((h) => [h.c, h.o]), [['us', ['zz', 'in', 'vn']]]);
  assert.deepEqual([sweepDue(st, [id], { today: D }), sweepDue(st, [id], { today: day(1) })], [[], []]);
  // the sweep's first page of the app that day sees it (no daily page that day): nothing due either
  const s2 = await mk();
  assert.equal((await run(s2, pages('New', 'New'), D)).apps, 1);
  assert.deepEqual(s2.apps[id].h.map((h) => [h.c, h.o]), [['zz', ['us', 'in', 'vn']]]);
  assert.deepEqual(sweepDue(s2, [id], { today: day(1) }), []);
  // the sweep sees it after it read other pages of the app that day (Google rolling it out, or the change came
  // during the sweep): those may be older, checked again the next day; the main listing is the new one
  const s3 = await mk();
  assert.equal((await run(s3, pages('Old', 'Old', 'New', 'New'), D)).apps, 1);
  assert.deepEqual(s3.apps[id].h.map((h) => [h.c, h.o]), [['in', ['vn']]]);
  assert.deepEqual(sweepDue(s3, [id], { today: day(1) }), [id]);
  const f = pageFile(s3.apps[id], { id, today: D, cfg: CFG, store: s3 });
  assert.deepEqual([f.V[f.main].t, f.next, f.C.map((r) => [r.c, f.V[r.v].t, r.since])], ['New', day(1), [['zz', 'New', D], ['us', 'New', D], ['in', 'New', D], ['vn', 'New', D]]]);
  // a country new to the app that shows an older main snapshot (Google reaches it later), read after the others that
  // day, does not move the main listing; one that shows a snapshot never seen before does (no country can be behind
  // with it)
  const s4 = newStore();
  await run(s4, pages('Older', 'Older'), day(-42));
  await run(s4, pages('Old', 'Old'), day(-21));
  await run(s4, pages('Old', 'Old'), D);
  recordSnap(s4, id, 'jp', snap({ t: 'Older' }), D, { sweep: true });
  const f4 = pageFile(s4.apps[id], { id, today: D, cfg: CFG, store: s4 });
  assert.deepEqual([f4.V[f4.main].t, s4.apps[id].m.s], ['Old', day(-21)]);
  recordSnap(s4, id, 'ph', snap({ t: 'Newest' }), D, { sweep: true });
  const f5 = pageFile(s4.apps[id], { id, today: D, cfg: CFG, store: s4 });
  assert.deepEqual([f5.V[f5.main].t, s4.apps[id].m.s], ['Newest', D]);
  // no page read that day or the day before shows the main snapshot: the older snapshot is the newer news (Google
  // reaches every country within hours): the main listing went back
  const s5 = newStore();
  await run(s5, pages('Older', 'Older'), day(-42));
  await run(s5, pages('Old', 'Old'), day(-21));
  recordSnap(s5, id, 'jp', snap({ t: 'Older' }), day(-19), { sweep: true });
  const f6 = pageFile(s5.apps[id], { id, today: day(-19), cfg: CFG, store: s5 });
  assert.deepEqual([f6.V[f6.main].t, s5.apps[id].m.s], ['Older', day(-19)]);
});

test('a change the sweep saw first in another country, then a daily or count page: its own record, the app due again', async () => {
  const id = 'a.b';
  const pages = (zz, us, inn, vn) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t: zz }, 'us/en': { t: us }, 'in/en': { t: inn }, 'vn/en': { t: vn } });
  const run = (st, p, today) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(p).fetchPage, gate: fakeGate(), sleep: noSleep });
  const mk = async () => {
    const st = newStore();
    await run(st, pages('Old', 'Old', 'Old', 'Old'), day(-21));
    // the day: the US daily page (Old), then the sweep: only India shows the new title yet (Google rolling it out)
    recordSnap(st, id, 'us', snap({ t: 'Old' }), D);
    assert.equal((await run(st, pages('Old', 'Old', 'New', 'Old'), D)).apps, 1);
    assert.deepEqual(st.apps[id].h.map((h) => [h.d, h.c]), [[D, 'in']]);
    // the US and zz were read before India showed it: checked again the next day
    assert.deepEqual(sweepDue(st, [id], { today: day(1) }), [id]);
    return st;
  };
  // a count page later that day: New in the US too; a record of its own (not a join to India's)
  const st = await mk();
  const e = st.apps[id];
  assert.deepEqual(recordSnap(st, id, 'us', snap({ t: 'New' }), D).map((h) => [h.d, h.c, h.o ?? null]), [[D, 'us', null]]);
  const f = pageFile(e, { id, today: D, cfg: CFG, store: st });
  assert.equal(f.V[f.main].t, 'New');
  assert.equal(f.next, day(1));
  assert.deepEqual(f.H.map((r) => [r.d, r.cs]), [[D, ['us', 'in']]]); // one change on the page
  assert.deepEqual(sweepDue(st, [id], { today: day(1) }), [id]);
  // the next day's sweep: the rest join the newest record of the change
  assert.equal((await run(st, pages('New', 'New', 'New', 'New'), day(1))).apps, 1);
  assert.deepEqual(e.h.map((h) => [h.c, h.o ?? null]), [['in', null], ['us', ['zz', 'vn']]]);
  assert.deepEqual(pageFile(e, { id, today: day(1), cfg: CFG, store: st }).H.map((r) => [r.d, r.cs]), [[D, ['zz', 'us', 'in', 'vn']]]);
  // a later day: the US daily page sees it 2 days after the sweep saw it in India: due that day
  const s2 = await mk();
  assert.deepEqual(recordSnap(s2, id, 'us', snap({ t: 'New' }), day(2)).map((h) => [h.d, h.c]), [[day(2), 'us']]);
  assert.deepEqual(sweepDue(s2, [id], { today: day(2) }), [id]);
  assert.equal(pageFile(s2.apps[id], { id, today: day(2), cfg: CFG, store: s2 }).next, day(2));
});

test('a sweep cut short after the page without a country, then a count page sees a change: swept again the next day', async () => {
  const id = 'a.b';
  const pages = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  const st = newStore();
  await sweep(st, { ids: [id], cfg: CFG, today: day(-21), fetchPage: fakePlay(pages('Old')).fetchPage, gate: fakeGate(), sleep: noSleep });
  // the day: the US daily page, then a sweep cut by the request limit after zz/gsw and in/en (both Old)
  recordSnap(st, id, 'us', snap({ t: 'Old' }), D);
  const cut = await sweep(st, { ids: [id], cfg: CFG, today: D, fetchPage: fakePlay(pages('Old')).fetchPage, gate: fakeGate(), sleep: noSleep, maxReq: 2 });
  assert.deepEqual([cut.apps, cut.stop, st.apps[id].sw], [0, 'request limit (2)', day(-21)]);
  // a count page later: the new title in the US, after that sweep read the page without a country
  assert.equal(recordSnap(st, id, 'us', snap({ t: 'New' }), D).length, 1);
  // the next pass that day: only Vietnam is left, and the sweep ends; the page shows the new title, checked again tomorrow
  const p2 = fakePlay(pages('New'));
  assert.equal((await sweep(st, { ids: [id], cfg: CFG, today: D, fetchPage: p2.fetchPage, gate: fakeGate(), sleep: noSleep })).apps, 1);
  assert.deepEqual(p2.calls, ['a.b vn/en']);
  const f = pageFile(st.apps[id], { id, today: D, cfg: CFG, store: st });
  assert.equal(f.V[f.main].t, 'New');
  assert.equal(f.next, day(1));
  assert.deepEqual(sweepDue(st, [id], { today: day(1) }), [id]);
});

test('a sweep that read other pages of the app but not the page without a country, then a count page sees a change', async () => {
  const id = 'a.b';
  const run = (st, pages, today, maxReq) => {
    const p = fakePlay(pages);
    return sweep(st, { ids: [id], cfg: CFG, today, fetchPage: p.fetchPage, gate: fakeGate(), sleep: noSleep, maxReq }).then((r) => [r, p.calls]);
  };
  // a German default: the gsw page answers in German, so the sweep asks zz/en too; India has a custom listing
  const de = (t, zzEn = { lid: '0', loc: 'en-US', t }) => ({ 'zz/gsw': { lid: '0', loc: 'de-DE', t: `${t} (de)` }, 'zz/en': zzEn, 'us/en': { t }, 'in/en': { lid: '77', t: 'India' }, 'vn/en': { t } });
  const st = newStore();
  await run(st, de('Old'), day(-21));
  recordSnap(st, id, 'us', snap({ t: 'Old' }), D);
  // zz/en fails (both tries) after the gsw page answered, India answers, then the request limit
  const [cut, calls] = await run(st, de('Old', 500), D, 4);
  assert.deepEqual([calls, cut.stop, st.apps[id].dl.d, st.apps[id].c.zz.d], [['a.b zz/gsw', 'a.b zz/en', 'a.b zz/en', 'a.b in/en'], 'request limit (4)', D, day(-21)]);
  assert.equal(recordSnap(st, id, 'us', snap({ t: 'New' }), D).length, 1);
  // the next pass that day asks only what is left and ends the sweep: checked again tomorrow (India was read before)
  const [r2, calls2] = await run(st, de('New'), D);
  assert.deepEqual([r2.apps, calls2, st.apps[id].sw], [1, ['a.b zz/en', 'a.b vn/en'], D]);
  assert.deepEqual(sweepDue(st, [id], { today: day(1) }), [id]);
  // an en-US default whose page without a country failed (both pages, both tries) while the countries answered
  const en = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  const s2 = newStore();
  await run(s2, en('Old'), day(-21));
  recordSnap(s2, id, 'us', snap({ t: 'Old' }), D);
  const [r3, calls3] = await run(s2, { ...en('Old'), 'zz/gsw': 500, 'zz/en': 500 }, D);
  assert.deepEqual([r3.apps, calls3], [0, ['a.b zz/gsw', 'a.b zz/gsw', 'a.b zz/en', 'a.b zz/en', 'a.b in/en', 'a.b vn/en']]);
  assert.equal(recordSnap(s2, id, 'us', snap({ t: 'New' }), D).length, 1);
  const [r4, calls4] = await run(s2, en('New'), D);
  assert.deepEqual([r4.apps, calls4, s2.apps[id].sw], [1, ['a.b zz/gsw'], D]);
  assert.deepEqual(sweepDue(s2, [id], { today: day(1) }), [id]);
  // a sweep cut after the default language's page alone (zz/en failed): that page (the German title) was read before
  // the change too
  const s4 = newStore();
  await run(s4, de('Old'), day(-21));
  const [cut4, calls4b] = await run(s4, de('Old', 500), D, 3);
  assert.deepEqual([calls4b, cut4.stop], [['a.b zz/gsw', 'a.b zz/en', 'a.b zz/en'], 'request limit (3)']);
  assert.equal(recordSnap(s4, id, 'us', snap({ t: 'New' }), D).length, 1);
  const [r5, calls5] = await run(s4, de('New'), D);
  assert.deepEqual([r5.apps, calls5, s4.apps[id].sw], [1, ['a.b zz/en', 'a.b in/en', 'a.b vn/en'], D]);
  assert.deepEqual(sweepDue(s4, [id], { today: day(1) }), [id]);
  // count pages before any page of the app was read that day (the same country earlier that day too): due at once,
  // and a sweep that day after them reads every page after the change: nothing more
  const s3 = newStore();
  await run(s3, en('Old'), day(-21));
  recordSnap(s3, id, 'us', snap({ t: 'Old' }), D);
  assert.equal(recordSnap(s3, id, 'us', snap({ t: 'New' }), D).length, 1);
  assert.deepEqual(sweepDue(s3, [id], { today: D }), [id]);
  assert.equal((await run(s3, en('New'), D))[0].apps, 1);
  assert.deepEqual(sweepDue(s3, [id], { today: day(1) }), []);
});

test('a change that comes again after the listing went back gets its own record (not the first time\'s), and its own page row', async () => {
  const id = 'a.b';
  const pages = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  const run = (st, t, today) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(pages(t)).fetchPage, gate: fakeGate(), sleep: noSleep });
  const st = newStore();
  await run(st, 'Gallery', day(-21));
  // Gallery -> Gallery Pro: the sweep sees it first (the US page that day still had the old title), the US page the next day
  recordSnap(st, id, 'us', snap({ t: 'Gallery' }), D);
  await run(st, 'Gallery Pro', D);
  recordSnap(st, id, 'us', snap({ t: 'Gallery Pro' }), day(1));
  await run(st, 'Gallery Pro', day(1));
  // back to Gallery: the US page first, then the sweep
  recordSnap(st, id, 'us', snap({ t: 'Gallery' }), day(5));
  await run(st, 'Gallery', day(5));
  // Gallery Pro again, at the next planned sweep: the sweep sees it first, the US page a day later
  recordSnap(st, id, 'us', snap({ t: 'Gallery' }), day(26));
  assert.equal((await run(st, 'Gallery Pro', day(26))).changed, 1);
  recordSnap(st, id, 'us', snap({ t: 'Gallery Pro' }), day(27));
  const e = st.apps[id];
  const t = (vid) => e.v[vid].t;
  assert.deepEqual(e.h.map((h) => [h.d, h.c, h.o ?? null, `${t(h.a)} > ${t(h.b)}`]), [
    [D, 'zz', ['in', 'vn'], 'Gallery > Gallery Pro'],
    [day(1), 'us', null, 'Gallery > Gallery Pro'],
    [day(5), 'us', ['zz', 'in', 'vn'], 'Gallery Pro > Gallery'],
    [day(26), 'zz', ['in', 'vn'], 'Gallery > Gallery Pro'],
    [day(27), 'us', null, 'Gallery > Gallery Pro'],
  ]);
  // three changes, three rows (each at the day it was first seen); Main seen since the change came again
  const f = pageFile(e, { id, today: day(27), cfg: CFG, store: st });
  const all = ['zz', 'us', 'in', 'vn'];
  assert.deepEqual(f.H.map((r) => [r.d, r.cs, `${f.V[r.a].t} > ${f.V[r.b].t}`]), [[day(26), all, 'Gallery > Gallery Pro'], [day(5), all, 'Gallery Pro > Gallery'], [D, all, 'Gallery > Gallery Pro']]);
  assert.equal(f.C[0].since, day(26));
  // a country Google reaches later (still the old title at a check after the change was first seen) joins that change
  const s2 = newStore();
  for (const cc of ['zz', 'us', 'vn']) recordSnap(s2, id, cc, snap({ t: 'Old' }), day(-21), { sweep: true });
  recordSnap(s2, id, 'us', snap({ t: 'New' }), D);
  recordSnap(s2, id, 'zz', snap({ t: 'New' }), D, { sweep: true });
  recordSnap(s2, id, 'vn', snap({ t: 'Old' }), day(1), { sweep: true });
  assert.deepEqual(recordSnap(s2, id, 'vn', snap({ t: 'New' }), day(3), { sweep: true }), []);
  assert.deepEqual(s2.apps[id].h.map((h) => [h.d, h.c, h.o]), [[D, 'us', ['zz', 'vn']]]);
});

test('pageFile: Main is never seen since a day before the main snapshot last came (machine translation, back and forth)', () => {
  const id = 'a.b';
  const zzSince = (st) => pageFile(st.apps[id], { id, today: day(1), cfg: CFG, store: st }).C.find((r) => r.c === 'zz').since;
  // a Japanese default: the developer's new short description is a real change on zz (sweep real), the countries
  // only see Google's new translation (no change for them: they keep their older day)
  const jp = (s) => snap({ loc: 'en-US', mt: 'Japanese (Japan)', s });
  const s1 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s1, id, cc, jp('Plan'), day(-14), { sweep: true });
  assert.equal(recordSnap(s1, id, 'zz', jp('New plan'), D, { sweep: true, real: true }).length, 1);
  for (const cc of ['us', 'in', 'vn']) assert.deepEqual(recordSnap(s1, id, cc, jp('New plan'), D, { sweep: true }), []);
  assert.deepEqual(['zz', 'us'].map((cc) => s1.apps[id].c[cc].since), [D, day(-14)]);
  assert.equal(zzSince(s1), D);
  // the US page read Google's new translation first (no change for it: the tracker took it, on its older day), then
  // the sweep saw the developer's own change on zz: every main row since that day
  const s6 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s6, id, cc, jp('Plan'), day(-14), { sweep: true });
  for (const d of [-6, -1]) assert.deepEqual(recordSnap(s6, id, 'us', jp('New plan'), day(d)), []);
  assert.equal(recordSnap(s6, id, 'zz', jp('New plan'), D, { sweep: true, real: true }).length, 1);
  for (const cc of ['us', 'in', 'vn']) assert.deepEqual(recordSnap(s6, id, cc, jp('New plan'), D, { sweep: true }), []);
  assert.deepEqual(pageFile(s6.apps[id], { id, today: day(1), cfg: CFG, store: s6 }).C.map((r) => [r.c, r.since]), ['zz', 'us', 'in', 'vn'].map((cc) => [cc, D]));
  // a new translation alone (no real change) keeps the older day
  const s7 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s7, id, cc, jp('Plan'), day(-14), { sweep: true });
  recordSnap(s7, id, 'us', jp('Planning'), day(-1));
  for (const cc of ['zz', 'us', 'in', 'vn']) assert.deepEqual(recordSnap(s7, id, cc, jp('Planning'), D, { sweep: true }), []);
  assert.equal(zzSince(s7), day(-14));
  // A -> B -> A, where Vietnam never showed B (it was not read while B was there): since the day A came back
  const s2 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s2, id, cc, snap({ t: 'A' }), day(-21), { sweep: true });
  recordSnap(s2, id, 'us', snap({ t: 'B' }), day(-9));
  for (const cc of ['zz', 'in']) recordSnap(s2, id, cc, snap({ t: 'B' }), day(-9), { sweep: true });
  recordSnap(s2, id, 'us', snap({ t: 'A' }), D);
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s2, id, cc, snap({ t: 'A' }), D, { sweep: true });
  assert.equal(s2.apps[id].c.vn.since, day(-21));
  assert.equal(zzSince(s2), D);
  // the US page alone saw a short A -> B -> A, long after the other countries' own A -> B -> A (the page's history
  // shows it in one row with that one): since the day the US page saw A again
  const s3 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s3, id, cc, snap({ t: 'A' }), day(-28), { sweep: true });
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s3, id, cc, snap({ t: 'B' }), day(-27), { sweep: true });
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s3, id, cc, snap({ t: 'A' }), day(-26), { sweep: true });
  recordSnap(s3, id, 'us', snap({ t: 'B' }), D);
  recordSnap(s3, id, 'us', snap({ t: 'A' }), day(1));
  assert.equal(zzSince(s3), day(1));
  // a country whose custom listing ended (it shows the main listing now): the main listing's day stays
  const s5 = newStore();
  for (const cc of ['zz', 'us', 'vn']) recordSnap(s5, id, cc, snap({ t: 'A' }), day(-20), { sweep: true });
  recordSnap(s5, id, 'in', snap({ t: 'India', lid: '5' }), day(-20), { sweep: true });
  assert.deepEqual(recordSnap(s5, id, 'in', snap({ t: 'A' }), D, { sweep: true }).map((h) => h.f), [['t', 'lid']]);
  assert.equal(zzSince(s5), day(-20));
  // a main snapshot no change led to (first seen on the first sweep): since the first day a main row saw it
  const s4 = newStore();
  recordSnap(s4, id, 'us', snap({ t: 'A' }), day(-90));
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s4, id, cc, snap({ t: 'A' }), D, { sweep: true });
  assert.equal(zzSince(s4), day(-90));
});

test('two changes of the main listing in a day: Main is the newest (a page without a country read late, a 404 fallback, a late country)', async () => {
  const id = 'a.b';
  const run = (st, p, today, maxReq) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(p).fetchPage, gate: fakeGate(), sleep: noSleep, maxReq });
  const main = (st, today = D) => {
    const f = pageFile(st.apps[id], { id, today, cfg: CFG, store: st });
    return [f.V[f.main].t, st.apps[id].m.s];
  };
  // a German default: a pass's sweep cut after the default language's page, a count page sees A > B, the next pass's
  // sweep reads zz (B), then a count page sees B > C: C is the main listing (the page without a country is older)
  const de = (t) => ({ 'zz/gsw': { lid: '0', loc: 'de-DE', t: `${t} (de)` }, 'zz/en': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  const s1 = newStore();
  await run(s1, de('A'), day(-21));
  recordSnap(s1, id, 'us', snap({ t: 'A' }), D);
  assert.equal((await run(s1, de('A'), D, 1)).stop, 'request limit (1)');
  recordSnap(s1, id, 'us', snap({ t: 'B' }), D);
  assert.equal((await run(s1, de('B'), D)).apps, 1);
  assert.equal(recordSnap(s1, id, 'us', snap({ t: 'C' }), D).length, 1);
  assert.deepEqual(main(s1), ['C', D]);
  // the US page "not found" (India answered the count page: A > B), the sweep (zz and Vietnam: B), then the US count
  // page sees C (A > C)
  const en = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  const s2 = newStore();
  await run(s2, en('A'), day(-21));
  recordSnap(s2, id, 'us', snap({ t: 'A' }), D);
  recordSnap(s2, id, 'in', snap({ t: 'B' }), D);
  await run(s2, en('B'), D);
  recordSnap(s2, id, 'us', snap({ t: 'C' }), D);
  assert.deepEqual(main(s2), ['C', D]);
  // India (which Google reaches late) shows yesterday's B at last on a count page, then the sweep reads zz and Vietnam:
  // today's C
  const pg = (zz, vn) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t: zz }, 'us/en': { t: zz }, 'in/en': { t: 'A' }, 'vn/en': { t: vn } });
  const s3 = newStore();
  await run(s3, pg('A', 'A'), day(-21));
  recordSnap(s3, id, 'us', snap({ t: 'B' }), day(-1));
  await run(s3, pg('B', 'B'), day(-1));
  assert.deepEqual(main(s3, day(-1)), ['B', day(-1)]);
  recordSnap(s3, id, 'us', snap({ t: 'B' }), D);
  recordSnap(s3, id, 'in', snap({ t: 'B' }), D);
  await run(s3, pg('C', 'C'), D);
  assert.deepEqual(main(s3), ['C', D]);
});

test('a sweep finished in a later pass after the main listing changed: Main is the new listing, swept again the next day', async () => {
  const id = 'a.b';
  // India has a custom listing (its daily page never shows the main listing)
  const pages = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t: 'India own', lid: '77' }, 'vn/en': { t } });
  const st = newStore();
  await sweep(st, { ids: [id], cfg: CFG, today: day(-21), fetchPage: fakePlay(pages('A')).fetchPage, gate: fakeGate(), sleep: noSleep });
  recordSnap(st, id, 'in', snap({ t: 'India own', lid: '77' }), D);
  const cut = await sweep(st, { ids: [id], cfg: CFG, today: D, fetchPage: fakePlay(pages('A')).fetchPage, gate: fakeGate(), sleep: noSleep, maxReq: 2 });
  assert.deepEqual([cut.apps, cut.stop], [0, 'request limit (2)']);
  // the main listing changes to B; the next pass: India's count page (no change), then the sweep ends with Vietnam
  recordSnap(st, id, 'in', snap({ t: 'India own', lid: '77' }), D);
  const p2 = fakePlay(pages('B'));
  assert.equal((await sweep(st, { ids: [id], cfg: CFG, today: D, fetchPage: p2.fetchPage, gate: fakeGate(), sleep: noSleep })).apps, 1);
  assert.deepEqual([p2.calls, st.apps[id].sw], [['a.b vn/en'], D]);
  const f = pageFile(st.apps[id], { id, today: D, cfg: CFG, store: st });
  assert.deepEqual([f.V[f.main].t, f.next], ['B', day(1)]);
  assert.deepEqual(sweepDue(st, [id], { today: day(1) }), [id]);
});

test('pageFile: Main seen since the day the main snapshot came back (the same day it left, a quiet change, an unread listing id)', async () => {
  const id = 'a.b';
  const run = (st, p, today, maxReq) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(p).fetchPage, gate: fakeGate(), sleep: noSleep, maxReq });
  const mainOf = (st, today) => {
    const f = pageFile(st.apps[id], { id, today, cfg: CFG, store: st });
    return [f.V[f.main].t, f.C.find((r) => r.c === 'zz').since];
  };
  // B came (the US page, then the sweep), left the same day (a count page after the sweep), came back the next day
  const s1 = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s1, id, cc, snap({ t: 'A' }), day(-28), { sweep: true });
  recordSnap(s1, id, 'us', snap({ t: 'B' }), D);
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s1, id, cc, snap({ t: 'B' }), D, { sweep: true });
  s1.apps[id].sw = D;
  recordSnap(s1, id, 'us', snap({ t: 'A' }), D);
  recordSnap(s1, id, 'us', snap({ t: 'B' }), day(1));
  assert.deepEqual(mainOf(s1, day(1)), ['B', day(1)]);
  // Old > New > Old seen by the US page alone (that day's sweep had no request left), then a change kept quiet (a
  // whitespace-only description edit, Google's new translation of the short description) or a page whose listing
  // id could not be read: still seen since the day Old came back
  const D1 = 'Line one<br>Line two';
  const D2 = 'Line one<br><br>Line two';
  const cases = [
    [(t, late) => ({ t, desc: late ? D2 : D1 }), (t, late) => ({ lid: '0', loc: 'en-US', t, desc: late ? D2 : D1 }), false],
    [(t, late) => ({ t, loc: 'en-US', mt: 'Japanese (Japan)', s: late ? 'Photos, translated anew' : 'Photos, translated' }), (t) => ({ lid: '0', loc: 'ja-JP', t, s: 'Photos (ja)' }), false],
    [(t) => ({ t }), (t) => ({ lid: '0', loc: 'en-US', t }), true],
  ];
  for (const [o, gsw, badToken] of cases) {
    const st = newStore();
    const pages = (t, late = false) => ({ 'zz/gsw': gsw(t, late), 'zz/en': o(t, late), 'us/en': o(t, late), 'in/en': o(t, late), 'vn/en': o(t, late) });
    await run(st, pages('Old'), day(-40));
    recordSnap(st, id, 'us', snap(o('New')), day(-26));
    assert.equal((await run(st, pages('New'), day(-26), 0)).apps, 0);
    recordSnap(st, id, 'us', snap({ ...o('Old'), ...(badToken ? { tok: '!!!' } : {}) }), day(-25));
    await run(st, pages('Old'), day(-25));
    assert.deepEqual(mainOf(st, day(-25)), ['Old', day(-25)]);
    recordSnap(st, id, 'us', snap(o('Old', !badToken)), day(-20));
    await run(st, pages('Old', !badToken), day(-4));
    recordSnap(st, id, 'us', snap(o('Old', !badToken)), D);
    assert.deepEqual(mainOf(st, D), ['Old', day(-25)]);
  }
  // the main snapshot left on a page whose listing id could not be read (a main change or a custom listing: not
  // known), and came back the next day: since that day; a custom listing read as one (its listing id) keeps the main
  // listing's day (the US row: since its custom listing ended)
  const en = (t) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t }, 'us/en': { t }, 'in/en': { t }, 'vn/en': { t } });
  for (const [left, since, us] of [[{ t: 'New', tok: '!!!' }, day(-5), day(-5)], [{ t: 'US own', lid: '77' }, day(-30), day(-5)]]) {
    const st = newStore();
    await run(st, en('Old'), day(-40));
    recordSnap(st, id, 'us', snap({ t: 'Main title' }), day(-30));
    await run(st, en('Main title'), day(-30));
    recordSnap(st, id, 'us', snap(left), day(-6));
    await run(st, en('Main title'), day(-6), 0);
    recordSnap(st, id, 'us', snap({ t: 'Main title' }), day(-5));
    await run(st, en('Main title'), day(-5));
    recordSnap(st, id, 'us', snap({ t: 'Main title' }), D);
    const f = pageFile(st.apps[id], { id, today: D, cfg: CFG, store: st });
    assert.deepEqual([f.V[f.main].t, f.C.map((r) => [r.c, r.since])], ['Main title', [['zz', since], ['us', us], ['in', since], ['vn', since]]]);
  }
  // the main listing left and came back the same day (India's page, the US page "not found", then the US page), and
  // India answered "not found" in the next day's sweep: no main row shows the tracked snapshot any more, Main is not
  // seen since before the day it came back
  const so = newStore();
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(so, id, cc, snap({ t: 'D' }), day(-19), { sweep: true });
  so.apps[id].sw = day(-19);
  recordSnap(so, id, 'us', snap({ t: 'D' }), D);
  assert.equal(recordSnap(so, id, 'in', snap({ t: 'A' }), D).length, 1);
  recordSnap(so, id, 'us', snap({ t: 'D' }), D);
  recordSnap(so, id, 'us', snap({ t: 'D' }), day(1));
  const pi = { 'zz/gsw': { lid: '0', loc: 'en-US', t: 'D' }, 'us/en': { t: 'D' }, 'in/en': 404, 'vn/en': { t: 'D' } };
  assert.equal((await run(so, pi, day(1))).apps, 1);
  const fo = pageFile(so.apps[id], { id, today: day(1), cfg: CFG, store: so });
  assert.deepEqual([fo.V[fo.main].t, fo.C.map((r) => [r.c, r.na ? 'na' : r.since])], ['D', [['zz', D], ['us', D], ['in', 'na'], ['vn', D]]]);
});

test('the main listing tracker and the read order: countries behind, custom listings, unread listing ids, damaged trackers', () => {
  const id = 'a.b';
  const all = ['zz', 'us', 'in', 'vn'];
  const page = (st, today = D) => pageFile(st.apps[id], { id, today, cfg: CFG, store: st });
  const vidOfT = (st, t) => Object.keys(st.apps[id].v).find((k) => st.apps[id].v[k].t === t);
  // the page without a country is the main listing also when its listing id could not be read
  const s1 = newStore();
  recordSnap(s1, id, 'zz', snap({ t: 'A', tok: '!!!' }), day(-5), { sweep: true });
  assert.deepEqual(vs(s1.apps[id].m), { v: vidOfT(s1, 'A'), s: day(-5) });
  assert.equal(page(s1).V[page(s1).main].t, 'A');
  // the page without a country, read first long after the others, behind them (an older snapshot, its listing id
  // not read), then showing the tracked snapshot: the main listing did not move
  const s2 = newStore();
  for (const cc of ['us', 'in', 'vn']) recordSnap(s2, id, cc, snap({ t: 'A' }), day(-30), { sweep: true });
  for (const cc of ['us', 'in', 'vn']) recordSnap(s2, id, cc, snap({ t: 'B' }), day(-10), { sweep: true });
  recordSnap(s2, id, 'us', snap({ t: 'B' }), day(-3));
  recordSnap(s2, id, 'zz', snap({ t: 'A', tok: '!!!' }), day(-3), { sweep: true });
  assert.deepEqual(vs(s2.apps[id].m), { v: vidOfT(s2, 'B'), s: day(-10) });
  recordSnap(s2, id, 'zz', snap({ t: 'B' }), day(-2), { sweep: true });
  assert.deepEqual(vs(s2.apps[id].m), { v: vidOfT(s2, 'B'), s: day(-10) });
  // a custom listing with the main listing's content, then the main listing again but an older snapshot (Google
  // reaching the country late): the main listing did not move
  const s3 = newStore();
  for (const cc of all) recordSnap(s3, id, cc, snap({ t: 'W' }), day(-30), { sweep: true });
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s3, id, cc, snap({ t: 'X' }), day(-10), { sweep: true });
  recordSnap(s3, id, 'us', snap({ t: 'X', lid: '77' }), day(-10), { sweep: true });
  recordSnap(s3, id, 'zz', snap({ t: 'X' }), day(-1), { sweep: true });
  recordSnap(s3, id, 'us', snap({ t: 'W' }), day(-1), { sweep: true });
  assert.deepEqual(vs(s3.apps[id].m), { v: vidOfT(s3, 'X'), s: day(-10) });
  assert.equal(page(s3).V[page(s3).main].t, 'X');
  // the tracked snapshot shown only by a custom listing now (no page without a country, the US custom): a main row
  // showing another snapshot starts the tracker again
  const s4 = newStore();
  for (const cc of ['zz', 'us']) recordSnap(s4, id, cc, snap({ t: 'W' }), day(-30), { sweep: true });
  recordSnap(s4, id, 'zz', snap({ t: 'X' }), day(-10), { sweep: true });
  recordSnap(s4, id, 'us', snap({ t: 'X', lid: '77' }), day(-10), { sweep: true });
  recordNa(s4, id, 'zz', day(-5));
  recordSnap(s4, id, 'us', snap({ t: 'X', lid: '77' }), day(-2), { sweep: true });
  recordSnap(s4, id, 'in', snap({ t: 'W' }), day(-2), { sweep: true });
  assert.deepEqual(vs(s4.apps[id].m), { v: vidOfT(s4, 'W'), s: day(-2) });
  // no main row shows the tracked snapshot (the page without a country "not found", the US custom): Main is the
  // newest main row, seen since no earlier than the tracker's day (the main listing showed B then)
  const s5 = newStore();
  for (const cc of ['zz', 'us', 'in']) recordSnap(s5, id, cc, snap({ t: 'A' }), day(-30), { sweep: true });
  for (const cc of ['zz', 'us']) recordSnap(s5, id, cc, snap({ t: 'B' }), day(-10), { sweep: true });
  recordSnap(s5, id, 'in', snap({ t: 'A' }), day(-10), { sweep: true });
  recordNa(s5, id, 'zz', day(-2));
  recordSnap(s5, id, 'us', snap({ t: 'US own', lid: '77' }), day(-2), { sweep: true });
  const f5 = page(s5);
  assert.deepEqual([f5.V[f5.main].t, f5.C.find((r) => r.c === 'in').since], ['A', day(-10)]);
  // Google's new machine translation of the short description, read by India after the US: Main shows the newest read
  const mt = (s) => snap({ loc: 'en-US', mt: 'Japanese (Japan)', s });
  const s6 = newStore();
  for (const cc of ['us', 'in']) recordSnap(s6, id, cc, mt('Photos, translated'), day(-10), { sweep: true });
  recordSnap(s6, id, 'in', mt('Photos, translated anew'), D);
  const f6 = page(s6);
  assert.deepEqual([f6.V[f6.main].s, s6.apps[id].m.s], ['Photos, translated anew', day(-10)]);
  // the same content as the main listing, seen by a country behind the others at an earlier time it was the main
  // listing (A > D > C > D, Vietnam a day behind): Vietnam moving on to C later is not the main listing leaving D
  const s8 = newStore();
  for (const cc of all) recordSnap(s8, id, cc, snap({ t: 'A' }), day(-9), { sweep: true });
  for (const cc of ['zz', 'us']) recordSnap(s8, id, cc, snap({ t: 'D' }), day(-6), { sweep: true });
  recordSnap(s8, id, 'vn', snap({ t: 'A' }), day(-6), { sweep: true });
  for (const cc of ['zz', 'us']) recordSnap(s8, id, cc, snap({ t: 'C' }), day(-5), { sweep: true });
  recordSnap(s8, id, 'vn', snap({ t: 'D' }), day(-5), { sweep: true });
  assert.deepEqual(vs(s8.apps[id].m), { v: vidOfT(s8, 'C'), s: day(-5) });
  for (const cc of ['zz', 'us']) recordSnap(s8, id, cc, snap({ t: 'D' }), day(-1), { sweep: true });
  assert.deepEqual(vs(s8.apps[id].m), { v: vidOfT(s8, 'D'), s: day(-1) });
  recordSnap(s8, id, 'vn', snap({ t: 'C' }), day(-1), { sweep: true });
  assert.deepEqual(vs(s8.apps[id].m), { v: vidOfT(s8, 'D'), s: day(-1) });
  // a country behind the others the next morning (the main listing read the evening before): no move
  const s9 = newStore();
  for (const cc of all) recordSnap(s9, id, cc, snap({ t: 'A' }), day(-9), { sweep: true });
  for (const cc of ['zz', 'us', 'vn']) recordSnap(s9, id, cc, snap({ t: 'B' }), day(-1), { sweep: true });
  recordSnap(s9, id, 'in', snap({ t: 'A' }), D);
  recordSnap(s9, id, 'jp', snap({ t: 'A' }), D, { sweep: true });
  assert.deepEqual(vs(s9.apps[id].m), { v: vidOfT(s9, 'B'), s: day(-1) });
  // back from a snapshot whose listing id could not be read: a country that showed the main snapshot only before
  // that, moving on to an older one, is behind (not the main listing leaving)
  const s10 = newStore();
  for (const cc of all) recordSnap(s10, id, cc, snap({ t: 'W' }), day(-20), { sweep: true });
  for (const cc of all) recordSnap(s10, id, cc, snap({ t: 'A' }), day(-10), { sweep: true });
  recordSnap(s10, id, 'us', snap({ t: 'X', tok: '!!!' }), day(-2));
  recordSnap(s10, id, 'us', snap({ t: 'A' }), day(-1));
  recordSnap(s10, id, 'zz', snap({ t: 'A' }), day(-1), { sweep: true });
  assert.deepEqual(vs(s10.apps[id].m), { v: vidOfT(s10, 'A'), s: day(-1) });
  recordSnap(s10, id, 'vn', snap({ t: 'W' }), day(-1), { sweep: true });
  assert.deepEqual(vs(s10.apps[id].m), { v: vidOfT(s10, 'A'), s: day(-1) });
  // the page without a country and Vietnam (left behind by a cut sweep) moved to an older snapshot while the US page
  // still showed the tracked one, then the other main rows went ("not found", a custom listing): Main is their
  // snapshot, seen since their own later day (not the tracker's)
  const s11 = newStore();
  for (const cc of all) recordSnap(s11, id, cc, snap({ t: 'O' }), day(-40), { sweep: true });
  for (const cc of all) recordSnap(s11, id, cc, snap({ t: 'A' }), day(-30), { sweep: true });
  recordSnap(s11, id, 'us', snap({ t: 'B' }), day(-20));
  recordSnap(s11, id, 'in', snap({ t: 'B' }), day(-20), { sweep: true });
  recordSnap(s11, id, 'us', snap({ t: 'B' }), day(-3));
  for (const cc of ['zz', 'vn']) recordSnap(s11, id, cc, snap({ t: 'O' }), day(-3), { sweep: true });
  assert.deepEqual(vs(s11.apps[id].m), { v: vidOfT(s11, 'B'), s: day(-20) });
  recordNa(s11, id, 'in', day(-2));
  recordSnap(s11, id, 'us', snap({ t: 'US own', lid: '77' }), day(-2), { sweep: true });
  const f11 = page(s11);
  assert.deepEqual([f11.V[f11.main].t, f11.C.filter((r) => r.k === 'M').map((r) => [r.c, r.since])], ['O', [['zz', day(-3)], ['vn', day(-3)]]]);
  // a tracker whose snapshot is gone (a damaged file): the next main read starts it again
  const s7 = newStore();
  recordSnap(s7, id, 'us', snap({ t: 'A' }), day(-10));
  s7.apps[id].m = { v: 'ffffffff', s: day(-20) };
  assert.doesNotThrow(() => recordSnap(s7, id, 'us', snap({ t: 'B' }), D));
  assert.deepEqual(vs(s7.apps[id].m), { v: vidOfT(s7, 'B'), s: D });
});

test('changeDue: only pages read before the change that still showed the old listing (or the default language page that day) count', async () => {
  const id = 'a.b';
  const run = (st, p, today) => sweep(st, { ids: [id], cfg: CFG, today, fetchPage: fakePlay(p).fetchPage, gate: fakeGate(), sleep: noSleep });
  const pages = (zz, us, inn, vn) => ({ 'zz/gsw': { lid: '0', loc: 'en-US', t: zz }, 'us/en': { t: us }, 'in/en': typeof inn === 'string' ? { t: inn } : inn, 'vn/en': { t: vn } });
  const india = { lid: '77', t: 'India own' };
  // India's daily page (a custom listing) before the sweep, which sees the change first: nothing due
  const s1 = newStore();
  await run(s1, pages('Old', 'Old', india, 'Old'), day(-21));
  recordSnap(s1, id, 'in', snap(india), D);
  assert.equal((await run(s1, pages('New', 'New', india, 'New'), D)).apps, 1);
  assert.deepEqual(s1.apps[id].h.map((h) => [h.c, h.o]), [['zz', ['us', 'vn']]]);
  assert.deepEqual(sweepDue(s1, [id], { today: day(1) }), []);
  // a country Google reaches later, read after the change was seen: nothing due either (the next planned sweep)
  const s2 = newStore();
  await run(s2, pages('Old', 'Old', 'Old', 'Old'), day(-21));
  assert.equal((await run(s2, pages('New', 'New', 'Old', 'New'), D)).apps, 1);
  assert.deepEqual(sweepDue(s2, [id], { today: day(1) }), []);
  // a change of India's custom listing seen by a count page after the sweep (the default language's page shows the
  // main listing): nothing due
  const s3 = newStore();
  await run(s3, pages('Old', 'Old', india, 'Old'), day(-21));
  await run(s3, pages('Old', 'Old', india, 'Old'), D);
  assert.equal(recordSnap(s3, id, 'in', snap({ lid: '77', t: 'India new' }), D).length, 1);
  assert.deepEqual(sweepDue(s3, [id], { today: day(1) }), []);
  // a sweep that did not read the default language's page that day: an older one does not count
  const s4 = newStore();
  recordDefault(s4, id, snap({ t: 'Old' }), day(-21));
  for (const cc of ['zz', 'us', 'in', 'vn']) recordSnap(s4, id, cc, snap({ t: 'Old' }), day(-21), { sweep: true });
  s4.apps[id].sw = day(-21);
  recordSnap(s4, id, 'us', snap({ t: 'New' }), D);
  for (const cc of ['zz', 'in', 'vn']) recordSnap(s4, id, cc, snap({ t: 'New' }), D, { sweep: true });
  s4.apps[id].sw = D;
  assert.deepEqual(sweepDue(s4, [id], { today: day(1) }), []);
  // two changes of the main listing in a day: India's page (the US page "not found") saw the first before a sweep that
  // had no request left, the US page saw the second, then the sweep skipped India (read that day): India still shows
  // the listing the main listing left, so the app is due the next day
  const s5 = newStore();
  recordSnap(s5, id, 'us', snap({ t: 'C' }), day(-21));
  await run(s5, pages('C', 'C', 'C', 'C'), day(-21));
  recordSnap(s5, id, 'us', snap({ t: 'C' }), D);
  assert.equal(recordSnap(s5, id, 'in', snap({ t: 'A' }), D).length, 1);
  assert.equal((await sweep(s5, { ids: [id], cfg: CFG, today: D, fetchPage: fakePlay(pages('A', 'A', 'A', 'A')).fetchPage, gate: fakeGate(), sleep: noSleep, maxReq: 0 })).apps, 0);
  assert.equal(recordSnap(s5, id, 'us', snap({ t: 'D' }), D).length, 1);
  assert.equal((await run(s5, pages('D', 'D', 'D', 'D'), D)).apps, 1);
  assert.deepEqual([s5.apps[id].sw, s5.apps[id].v[s5.apps[id].c.in.v].t], [D, 'A']);
  assert.deepEqual(sweepDue(s5, [id], { today: day(1) }), [id]);
});

// ======================================================================================================== icons

test('pngPixels: 8-bit PNGs of every color type and filter type; anything else is null', () => {
  const w = 6;
  const h = 5;
  const want = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(pic(x, y)).copy(want, (y * w + x) * 4);
  for (const filters of [[0], [1], [2], [3], [4], [0, 1, 2, 3, 4]]) {
    const p = pngPixels(png(w, h, 6, pic, { filters }));
    assert.equal(p.w, w);
    assert.equal(p.h, h);
    assert.deepEqual(Buffer.from(p.rgba), want, `filters ${filters}`);
  }
  const rgb = pngPixels(png(2, 2, 2, (x, y) => [x * 100, y * 100, 7], { filters: [4] }));
  assert.deepEqual([...rgb.rgba], [0, 0, 7, 255, 100, 0, 7, 255, 0, 100, 7, 255, 100, 100, 7, 255]);
  const gray = pngPixels(png(2, 1, 0, (x) => [x ? 200 : 10], { trns: Buffer.from([0, 10]) }));
  assert.deepEqual([...gray.rgba], [10, 10, 10, 0, 200, 200, 200, 255]);
  const ga = pngPixels(png(2, 1, 4, (x) => [50, x ? 0 : 255], { filters: [1] }));
  assert.deepEqual([...ga.rgba], [50, 50, 50, 255, 50, 50, 50, 0]);
  const pal = pngPixels(png(3, 1, 3, (x) => [x], { plte: Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]), trns: Buffer.from([128]) }));
  assert.deepEqual([...pal.rgba], [255, 0, 0, 128, 0, 255, 0, 255, 0, 0, 255, 255]);
  // not a PNG, cut short, 16-bit, interlaced, too big, a bad filter type, a palette index past the palette, no
  // palette, a chunk longer than the file, an IDAT that inflates to far more than the picture
  const ok = png(w, h, 6, pic);
  const raw = Buffer.from([9, 1, 2, 3, 4, 1, 2, 3, 4]); // filter type 9 does not exist
  const cases = [
    Buffer.from('GIF89a not a png at all, long enough to pass the length check'),
    ok.subarray(0, 40),
    png(2, 2, 6, () => [1, 2, 3, 4], { depth: 16 }),
    png(2, 2, 6, () => [1, 2, 3, 4], { interlace: 1 }),
    png(5000, 1, 0, () => [0], { idat: zlib.deflateSync(Buffer.alloc(10)) }),
    png(2, 1, 6, () => [1, 2, 3, 4], { idat: zlib.deflateSync(raw) }),
    png(2, 1, 3, () => [5], { plte: Buffer.from([1, 2, 3]) }),
    png(2, 1, 3, () => [0]),
    Buffer.concat([ok.subarray(0, 33), Buffer.from([0x7f, 0xff, 0xff, 0xff]), Buffer.from('IDAT'), Buffer.alloc(20)]),
    png(4, 4, 6, () => [0, 0, 0, 0], { idat: zlib.deflateSync(Buffer.alloc(1e6)) }),
    png(4, 4, 6, () => [0, 0, 0, 0], { idat: Buffer.from('not zlib') }),
  ];
  for (const [i, b] of cases.entries()) assert.equal(pngPixels(b), null, `case ${i}`);
  for (const x of [null, undefined, 'png', 42, {}]) assert.equal(pngPixels(x), null);
});

test('samePicture: same size and a mean difference under 3/255; invisible pixels do not count', () => {
  const a = pngPixels(png(6, 5, 6, pic));
  assert.equal(samePicture(a, pngPixels(png(6, 5, 6, pic, { filters: [3] }))), true);
  // the same picture saved again with tiny differences
  assert.equal(samePicture(a, pngPixels(png(6, 5, 6, (x, y) => pic(x, y, 1)))), true);
  assert.equal(samePicture(a, pngPixels(png(6, 5, 6, (x, y) => pic(x, y, 40)))), false);
  assert.equal(samePicture(a, pngPixels(png(5, 6, 6, pic))), false);
  // fully transparent pixels with other colors underneath: the same picture
  const clear = (seed) => pngPixels(png(4, 4, 6, (x, y) => (x < 2 ? [seed, 255 - seed, x * y, 0] : [10, 20, 30, 255])));
  assert.equal(samePicture(clear(0), clear(200)), true);
  assert.equal(samePicture(a, null), null);
  assert.equal(samePicture(null, null), null);
  assert.equal(samePicture({ w: 1, h: 1, rgba: Buffer.alloc(3) }, { w: 1, h: 1, rgba: Buffer.alloc(3) }), false);
});

test('iconCheck: pairs of differing icons checked once and cached; unknown ones tried 3 times; at most max a run', async () => {
  const st = newStore();
  const id = 'com.icons';
  recordSnap(st, id, 'zz', snap({ ic: 'main' }), day(0));
  recordSnap(st, id, 'us', snap({ ic: 'reup', lid: '11' }), day(0));
  recordSnap(st, id, 'jp', snap({ ic: 'other', lid: '12' }), day(0));
  recordSnap(st, id, 'in', snap({ ic: 'broken', lid: '13' }), day(0));
  recordSnap(st, id, 'br', snap({ ic: 'main' }), day(0));
  // history: the main listing's icon changed (old -> main)
  recordSnap(st, id, 'de', snap({ ic: 'old' }), day(-1));
  recordSnap(st, id, 'de', snap({ ic: 'main' }), day(0));
  const imgs = { main: png(6, 5, 6, pic), reup: png(6, 5, 6, pic, { filters: [4] }), other: png(6, 5, 6, (x, y) => pic(x, y, 90)), old: png(6, 5, 6, (x, y) => pic(x, y, 1)), broken: Buffer.from('<html>') };
  const asked = [];
  const fetchImg = async (p) => {
    asked.push(p);
    if (!imgs[p]) throw new Error('404');
    return imgs[p];
  };
  const r = await iconCheck(st, { max: 30, fetchImg });
  assert.deepEqual(r, { pairs: 4, same: 2, diff: 1, fail: 1 });
  assert.deepEqual(st.same, { 'main|reup': 1, 'main|other': 0, 'broken|main': [1], 'main|old': 1 });
  // one download per picture and run
  assert.equal(asked.filter((p) => p === 'main').length, 1);
  // next runs: only the unknown pair, at most 3 tries in all
  assert.deepEqual(await iconCheck(st, { fetchImg }), { pairs: 1, same: 0, diff: 0, fail: 1 });
  await iconCheck(st, { fetchImg });
  assert.deepEqual(st.same['broken|main'], [3]);
  assert.deepEqual(await iconCheck(st, { fetchImg }), { pairs: 0, same: 0, diff: 0, fail: 0 });
  // max pairs a run; never throws
  const st2 = newStore();
  for (let i = 0; i < 5; i++) {
    recordSnap(st2, `a${i}.b`, 'zz', snap({ ic: 'main' }), D);
    recordSnap(st2, `a${i}.b`, 'us', snap({ ic: `c${i}`, lid: '9' }), D);
  }
  assert.equal((await iconCheck(st2, { max: 2, fetchImg })).pairs, 2);
  assert.deepEqual(await iconCheck({ apps: null }, { fetchImg }), { pairs: 0, same: 0, diff: 0, fail: 0 });
  const logs = [];
  await iconCheck(null, { fetchImg, log: (m) => logs.push(m) });
  assert.equal(logs.length, 1);
});

test('fetchIcon: only play-lh.googleusercontent.com/<path>=s64-rp (rendered as PNG), PNG only, at most 256 KB', async () => {
  const real = globalThis.fetch;
  const seen = [];
  const reply = (body, type = 'image/png', status = 200, len = null) => ({
    ok: status === 200,
    status,
    headers: new Map([['content-type', type], ...(len ? [['content-length', String(len)]] : [])]),
    body: (async function* () {
      for (let i = 0; i < body.length; i += 1000) yield body.subarray(i, i + 1000);
    })(),
  });
  let next = reply(png(2, 2, 6, () => [1, 2, 3, 4]));
  globalThis.fetch = async (url, opts) => {
    seen.push([url, opts.redirect, Boolean(opts.signal)]);
    return next;
  };
  try {
    const b = await fetchIcon('abc/DEF_1-2');
    assert.ok(pngPixels(b));
    assert.deepEqual(seen, [['https://play-lh.googleusercontent.com/abc/DEF_1-2=s64-rp', 'error', true]]);
    for (const bad of ['../etc', 'a b', 'x=s0', '', null, 'https://evil.example/x']) await assert.rejects(fetchIcon(bad), /bad image path/);
    assert.equal(seen.length, 1);
    next = reply(Buffer.from('<html>'), 'text/html');
    await assert.rejects(fetchIcon('a'), /not a PNG/);
    next = reply(Buffer.alloc(10), 'image/png', 404);
    await assert.rejects(fetchIcon('a'), /HTTP 404/);
    next = reply(Buffer.alloc(10), 'image/png', 200, 300 * 1024);
    await assert.rejects(fetchIcon('a'), /too big/);
    next = reply(Buffer.alloc(300 * 1024));
    await assert.rejects(fetchIcon('a'), /too big/);
    // no body; an image host that does not answer in time (the timeout aborts the request)
    next = { ...reply(Buffer.alloc(0)), body: null };
    await assert.rejects(fetchIcon('a'));
    globalThis.fetch = (url, opts) => new Promise((_, no) => opts.signal.addEventListener('abort', () => no(opts.signal.reason)));
    const alive = setInterval(() => {}, 50); // the timeout's own timer does not keep the test running
    try {
      await assert.rejects(fetchIcon('a', { timeoutMs: 5 }), (e) => e?.name === 'TimeoutError');
    } finally {
      clearInterval(alive);
    }
  } finally {
    globalThis.fetch = real;
  }
});

// ======================================================================================================== page file

const PCFG = { listing: { countries: ['us', 'in', 'id', 'mx', 'vn'] } };
// one app's store: zz main listing plus per-country snapshot options (null = 404)
function appStore(countries, { zz = {}, sw = D, dl = { loc: 'en-US' }, id = 'com.app' } = {}) {
  const st = newStore();
  if (zz) recordSnap(st, id, 'zz', snap({ lid: '0', ...zz }), D);
  for (const [cc, o] of Object.entries(countries)) {
    if (o === null) recordNa(st, id, cc, D);
    else recordSnap(st, id, cc, snap(o), D);
  }
  if (dl) recordDefault(st, id, snap({ lid: '0', ...dl }), D);
  if (sw) st.apps[id].sw = sw;
  return { st, e: st.apps[id], id };
}
const fileOf = ({ st, e, id }, o = {}) => pageFile(e, { id, today: D, cfg: PCFG, store: st, ...o });

test('pageFile: the site/l file (main listing, letters in country order, fields that differ, country order, V)', () => {
  const s = appStore({
    vn: {},
    mx: { lid: '300', ic: 'icon/mx' },
    us: { lid: '900', t: 'Gallery - Vault', ic: 'icon/us', shots: [['u1', 1080, 1920], ['s1', 1080, 1920]] },
    in: { lid: '20', s: 'India words' },
    id: { lid: '20', s: 'India words' },
    kr: {},
  });
  s.st.same[pairKey('icon/main', 'icon/mx')] = 1; // the same picture uploaded again
  const f = fileOf(s, { momentum: 5000 });
  assert.deepEqual(Object.keys(f), ['id', 'd', 'main', 'dl', 'dlt', 'dls', 'V', 'C', 'H', 'S', 'next']);
  assert.equal(f.id, 'com.app');
  assert.equal(f.d, D);
  assert.equal(f.main, s.e.c.zz.v);
  assert.equal(f.dl, 'en-US');
  assert.equal(f.dlt, null);
  assert.equal(f.next, day(7));
  // letters in the order of the country rows: the first country showing a custom listing gets A
  assert.deepEqual(f.C.map((r) => [r.c, r.k, r.f]), [
    ['zz', 'M', []],
    ['us', 'A', ['t', 'ic', 'sh']],
    ['in', 'B', ['s']],
    ['id', 'B', ['s']],
    ['mx', 'C', []],
    ['vn', 'M', []],
    ['kr', 'M', []],
  ]);
  assert.deepEqual(f.C[1], { c: 'us', d: D, lid: '900', v: s.e.c.us.v, since: D, k: 'A', f: ['t', 'ic', 'sh'] });
  // V: the variants used, without the description hash
  assert.deepEqual(Object.keys(f.V).sort(), [...new Set(f.C.map((r) => r.v))].sort());
  assert.deepEqual(Object.keys(f.V[f.main]), ['t', 's', 'dn', 'ic', 'fg', 'vd', 'sh', 'loc', 'mt']);
  assert.ok(!JSON.stringify(f).includes(s.e.v[f.main].dh));
  // slow apps come back later; never before today
  assert.equal(fileOf(s, { momentum: 10 }).next, day(21));
  s.e.sw = day(-40);
  assert.equal(fileOf(s).next, D);
  // a change seen after the last sweep: asked again at the next run
  s.e.sw = day(-2);
  assert.equal(fileOf(s, { momentum: 5000 }).next, day(5));
  s.e.h.push({ d: day(-1), c: 'us', f: ['t'], a: s.e.c.us.v, b: s.e.c.us.v, l: '900' });
  assert.equal(fileOf(s, { momentum: 5000 }).next, D);
  s.e.h.pop();
  // the day the last sweep planned (nx), whatever the momentum is now
  s.e.nx = day(3);
  assert.equal(fileOf(s, { momentum: 10 }).next, day(3));
  // an app gone from Google Play: no next check
  assert.equal(fileOf(s, { gone: true }).next, null);
  delete s.e.nx;
  // nothing to show: bad id, no countries
  assert.equal(pageFile(s.e, { id: 'bad id', today: D }), null);
  assert.equal(pageFile({ c: {}, v: {}, h: [] }, { id: 'x.y', today: D }), null);
  assert.equal(pageFile(null, { id: 'x.y', today: D }), null);
});

test('conclusion: no custom listing; custom listings in some countries with differences; one identical to main', () => {
  const none = fileOf(appStore({ us: {}, in: {}, vn: {} }));
  assert.equal(none.S[0], 'No custom listing in the 3 checked countries: all show the main listing.');
  assert.equal(none.S[1], 'Main listing default language: English (United States).');
  assert.equal(none.S.length, 2);
  const some = fileOf(
    appStore({
      us: { lid: '900', t: 'Gallery - Vault', ic: 'icon/us', shots: [['u1', 1, 2], ['u2', 1, 2], ['u3', 1, 2], ['u4', 1, 2]], s: 'US words', fg: 'fg-us', desc: 'US' },
      in: { lid: '20', s: 'India words' },
      id: { lid: '20', s: 'India words' },
      mx: { lid: '300' },
      vn: null,
      kr: {},
    }),
  );
  assert.deepEqual(some.S, [
    'Custom store listings in 4 of 5 checked countries where the app is available: United States, India, Indonesia and Mexico. The other one shows the main listing.',
    'India and Indonesia share one custom listing: only the short description differs.',
    'United States: new title "Gallery - Vault" (main "Gallery - Photo Album"), new icon, 4 screenshots (none shared with the main listing), new short description, new feature graphic, different description.',
    'Mexico: a custom listing with no visible difference from the main listing.',
    // every field as often changed as the third is told (none left out by its place in the list)
    'Changed most in its custom listings: short description (2 of 3), title (1 of 3), icon (1 of 3), screenshots (1 of 3), feature graphic (1 of 3), description (1 of 3).',
    'Main listing default language: English (United States).',
    'Not available in Vietnam.',
  ]);
  // Spotify-like: custom listings in two countries, both identical to the main listing
  const same = fileOf(appStore({ us: {}, in: { lid: '7' }, mx: { lid: '8' } }));
  assert.equal(same.S[0], 'Custom store listings in 2 of 3 checked countries: India and Mexico. The other one shows the main listing.');
  assert.equal(same.S[1], 'India and Mexico have custom listings with no visible difference from the main listing.');
  // screenshots: some shared, the same in another order
  const shots = fileOf(appStore({ us: { lid: '5', shots: [['s3', 1080, 1920], ['s1', 1080, 1920], ['s2', 1080, 1920]] }, in: { lid: '6', shots: [['s1', 1080, 1920], ['x', 1, 1]] } }));
  assert.ok(shots.S.includes('United States: only the screenshots differ (the same screenshots in another order).'));
  assert.ok(shots.S.includes('India: only the screenshots differ (2 screenshots, 1 shared with the main listing).'));
});

test('conclusion: every country custom (WhatsApp-like); custom listings with the same content told together', () => {
  const wa = fileOf(appStore({ us: { lid: '1', t: 'WhatsApp' }, in: { lid: '2', t: 'WhatsApp' }, id: { lid: '2', t: 'WhatsApp' }, mx: { lid: '2', t: 'WhatsApp' } }, { zz: { t: 'WhatsApp Messenger' } }));
  assert.deepEqual(wa.S.slice(0, 2), [
    'Every checked country shows a custom listing; the main listing appears only without a country.',
    'United States, India, Indonesia and Mexico have 2 custom listings with the same content: only the title differs ("WhatsApp", main "WhatsApp Messenger").',
  ]);
  // many countries in one listing: names cut short
  const many = fileOf(appStore(Object.fromEntries(['us', 'in', 'id', 'mx', 'vn', 'br', 'de'].map((cc) => [cc, { lid: '2', ic: 'x' }]))));
  assert.equal(many.S[1], 'United States, India, Indonesia and 4 more share one custom listing: only the icon differs.');
  // without a main listing seen yet
  const nomain = fileOf(appStore({ us: { lid: '1' }, in: { lid: '1' } }, { zz: null, dl: null }));
  assert.deepEqual(nomain.S, [
    'Every checked country shows a custom listing.',
    'United States and India share one custom listing.',
    'No checked country shows the main listing: nothing to compare with.',
    'Main listing default language: not known.',
  ]);
  // many custom listings and no main listing: each told once, the reason once, the rest counted (nothing "differs")
  const eight = fileOf(appStore(Object.fromEntries(['us', 'in', 'id', 'mx', 'vn', 'br', 'de', 'gb'].map((cc, i) => [cc, { lid: String(i + 1), t: `T${i}` }])), { zz: null, dl: null }));
  assert.deepEqual(eight.S.slice(1), [
    'The United States shows a custom listing.',
    'India shows a custom listing.',
    'Indonesia shows a custom listing.',
    'Mexico shows a custom listing.',
    'Vietnam shows a custom listing.',
    'Brazil shows a custom listing.',
    '2 more custom listings (see All countries).',
    'No checked country shows the main listing: nothing to compare with.',
    'Main listing default language: not known.',
  ]);
  // the main listing seen but its default language not read yet (lateStep or the next full check reads it)
  assert.equal(fileOf(appStore({ us: {} }, { dl: null })).S.at(-1), 'Main listing default language: not read yet.');
  assert.equal(nomain.main, null);
  assert.equal(nomain.C[0].f, null);
});

test('conclusion: a non-English default with machine translation; listings in other languages', () => {
  const ja = fileOf(appStore({ us: { mt: 'Japanese (Japan)' }, in: { mt: 'Japanese (Japan)' }, mx: { lid: '4', loc: 'es-419', t: 'Calendario', s: 'Hola' }, id: { lid: '5', loc: 'en-GB', s: 'Colour' } }, { zz: { mt: 'Japanese (Japan)' }, dl: { loc: 'ja-JP', t: 'カレンダー', s: '予定' } }));
  assert.equal(ja.dl, 'ja-JP');
  assert.equal(ja.dlt, 'カレンダー');
  assert.equal(ja.dls, '予定');
  assert.deepEqual(ja.S, [
    'Custom store listings in 2 of 4 checked countries: Indonesia and Mexico. The other 2 show the main listing.',
    'Indonesia: new short description, in English (United Kingdom).',
    'Mexico: new title "Calendario" (main "Gallery - Photo Album"), new short description.',
    'Main listing default language: Japanese (Japan); it has no English version, so English users get Google\'s translation.',
    'Custom listing not in English: Spanish (Latin America) in Mexico.',
  ]);
  // before the sweep: the default language from the machine translation of the daily page alone
  const daily = fileOf(appStore({ us: { mt: 'Bangla (Bangladesh)' } }, { zz: null, dl: null, sw: null }));
  assert.equal(daily.dl, 'bn-BD');
  assert.equal(daily.dlt, null);
  assert.ok(daily.S.includes("Main listing default language: Bangla (Bangladesh); it has no English version, so English users get Google's translation."));
  // a non-English default with its own English version
  const en = fileOf(appStore({ us: {} }, { dl: { loc: 'de-DE' } }));
  assert.ok(en.S.includes('Main listing default language: German (Germany); it also has an English version.'));
});

test('conclusion: only the US checked so far; the first full check not finished', () => {
  const us = fileOf(appStore({ us: {} }, { zz: null, dl: null, sw: null }));
  assert.equal(us.next, null);
  assert.deepEqual(us.S, ['Only the United States listing is checked so far (daily); the other countries follow within a few days.', 'The United States shows the main listing.']);
  const usc = fileOf(appStore({ us: { lid: '77' } }, { zz: null, dl: null, sw: null }));
  assert.deepEqual(usc.S, [
    'Only the United States listing is checked so far (daily); the other countries follow within a few days.',
    'The United States shows a custom listing.',
    'No checked country shows the main listing: nothing to compare with.',
  ]);
  const part = fileOf(appStore({ us: {}, in: {} }, { sw: null }));
  assert.equal(part.S[1], 'The first check of all countries is not finished yet; more follow within a few days.');
  // only the main listing without a country so far; nothing available
  assert.deepEqual(fileOf(appStore({}, {})).S.slice(0, 1), ['Only the main listing (seen without a country) is checked so far.']);
  assert.deepEqual(fileOf(appStore({ us: null, vn: null }, { zz: null, dl: null })).S, ['Not available in the 2 checked countries.']);
  // the checked countries where the app is available: the first sentence never contradicts the last
  assert.deepEqual(fileOf(appStore({ us: null, in: {} })).S, [
    'No custom listing in the checked country where the app is available (India): it shows the main listing.',
    'Main listing default language: English (United States).',
    'Not available in the United States.',
  ]);
  assert.deepEqual(fileOf(appStore({ us: null, in: {}, vn: null })).S, [
    'No custom listing in the checked country where the app is available (India): it shows the main listing.',
    'Main listing default language: English (United States).',
    'Not available in 2 checked countries: United States and Vietnam.',
  ]);
  assert.deepEqual(fileOf(appStore({ us: null, in: { lid: '3' }, vn: {} })).S.slice(0, 1), [
    'Custom store listing in 1 of 2 checked countries where the app is available: India. The other one shows the main listing.',
  ]);
  assert.deepEqual(fileOf(appStore({ us: null, in: { lid: '3', t: 'X' } })).S.slice(0, 1), [
    'India, the only checked country where the app is available, shows a custom listing; the main listing appears only without a country.',
  ]);
  // a first sweep not finished that found the app missing somewhere: not "only India so far"
  assert.deepEqual(fileOf(appStore({ us: null, in: {} }, { sw: null })).S, [
    'No custom listing in the checked country where the app is available (India): it shows the main listing.',
    'The first check of all countries is not finished yet; more follow within a few days.',
    'Main listing default language: English (United States).',
    'Not available in the United States.',
  ]);
  // an app gone from Google Play: its last sweep stays the last, no "follow" promise
  const gone = fileOf(appStore({ us: {} }, { zz: null, dl: null, sw: null }), { gone: true });
  assert.equal(gone.next, null);
  assert.deepEqual(gone.S, ['No custom listing in the checked country (United States): it shows the main listing.']);
});

test('pageFile: the page without a country only when it shows the main listing (from GitHub it is the US page)', () => {
  // a custom listing without a country: the US row shows it; the letters start with the US
  const cust = appStore({ us: { lid: '7', t: 'US own' }, in: {} }, { zz: { lid: '7', t: 'US own' } });
  const f = fileOf(cust);
  assert.deepEqual(f.C.map((r) => [r.c, r.k]), [['us', 'A'], ['in', 'M']]);
  assert.equal(f.main, cust.e.c.in.v);
  // "not found" without a country: the US row says it
  const na = appStore({ us: null, in: {} }, { zz: null });
  recordNa(na.st, na.id, 'zz', D);
  assert.deepEqual(fileOf(na).C.map((r) => [r.c, r.na ?? r.k]), [['us', 1], ['in', 'M']]);
  // the main listing without a country: kept (the page's Main)
  assert.deepEqual(fileOf(appStore({ us: { lid: '7' }, in: {} })).C.map((r) => [r.c, r.k]), [['zz', 'M'], ['us', 'A'], ['in', 'M']]);
  // nothing but a custom listing without a country: no file
  assert.equal(fileOf(appStore({}, { zz: { lid: '7' } })), null);
  // the history names the page without a country only while its row is shown: else it is the US page, whose own row
  // tells the change (the same switch seen by the daily US page, then by the sweep without a country)
  const st = newStore();
  for (const cc of ['zz', 'us', 'in']) recordSnap(st, 'com.h', cc, snap({ t: 'Old' }), day(-5));
  recordSnap(st, 'com.h', 'us', snap({ lid: '7', t: 'US own' }), day(-2));
  recordSnap(st, 'com.h', 'zz', snap({ lid: '7', t: 'US own' }), D);
  st.apps['com.h'].sw = D;
  const hf = pageFile(st.apps['com.h'], { id: 'com.h', today: D, cfg: PCFG, store: st });
  assert.deepEqual(hf.C.map((r) => r.c), ['us', 'in']);
  assert.deepEqual(hf.H.map((r) => [r.d, r.cs, r.k]), [[day(-2), ['us'], 'A']]);
  assert.ok(hf.S.includes(`Changes seen in the last 30 days: switch to a custom listing: title (seen 18 Dec, United States).`), hf.S.join(' | '));
  // told once even when the sweep's record does not join the daily one (the US changed twice between sweeps)
  const st2 = newStore();
  for (const cc of ['zz', 'us', 'in']) recordSnap(st2, 'com.h', cc, snap({ t: 'Old' }), day(-9));
  recordSnap(st2, 'com.h', 'us', snap({ t: 'Mid' }), day(-6));
  recordSnap(st2, 'com.h', 'in', snap({ t: 'Mid' }), day(-6));
  recordSnap(st2, 'com.h', 'us', snap({ lid: '7', t: 'US own' }), day(-3));
  recordSnap(st2, 'com.h', 'zz', snap({ lid: '7', t: 'US own' }), D);
  st2.apps['com.h'].sw = D;
  const h2 = pageFile(st2.apps['com.h'], { id: 'com.h', today: D, cfg: PCFG, store: st2 });
  assert.deepEqual(h2.H.map((r) => [r.d, r.cs, r.k]), [[day(-3), ['us'], 'A'], [day(-6), ['us', 'in'], 'M']]);
  assert.ok(!h2.S.join(' ').includes('no country'), h2.S.join(' | '));
  // shown (the main listing without a country): its records keep it
  const st3 = newStore();
  for (const cc of ['zz', 'us']) recordSnap(st3, 'com.h', cc, snap({ t: 'Old' }), day(-5));
  for (const cc of ['zz', 'us']) recordSnap(st3, 'com.h', cc, snap({ t: 'New' }), day(-1));
  st3.apps['com.h'].sw = day(-1);
  assert.deepEqual(pageFile(st3.apps['com.h'], { id: 'com.h', today: D, cfg: PCFG, store: st3 }).H.map((r) => [r.d, r.cs, r.k]), [[day(-1), ['zz', 'us'], 'M']]);
});

test('pageFile history: merged across countries and days, newest first, pixel-same icons dropped, counts', () => {
  const st = newStore();
  const id = 'com.hist';
  const cfg = PCFG;
  // main listing seen in zz and in the US; a new icon and screenshots on 10 Dec in the US, 12 Dec without a country
  recordSnap(st, id, 'zz', snap(), day(-12));
  recordSnap(st, id, 'us', snap(), day(-12));
  recordSnap(st, id, 'in', snap({ lid: '5', t: 'India' }), day(-12));
  recordSnap(st, id, 'us', snap({ ic: 'icon/v2', shots: [['n1', 1, 2]] }), day(-10));
  recordSnap(st, id, 'zz', snap({ ic: 'icon/v2', shots: [['n1', 1, 2]] }), day(-8));
  // India's custom listing: an icon re-upload only (the same picture) then a new title
  recordSnap(st, id, 'in', snap({ lid: '5', t: 'India', ic: 'icon/in2' }), day(-5));
  recordSnap(st, id, 'in', snap({ lid: '5', t: 'India 2', ic: 'icon/in2' }), day(-2));
  st.same[pairKey('icon/main', 'icon/in2')] = 1;
  st.apps[id].sw = day(-2);
  const f = pageFile(st.apps[id], { id, today: D, cfg, store: st });
  assert.deepEqual(f.H.map((r) => [r.d, r.cs, r.k, r.f, r.n]), [
    [day(-2), ['in'], 'A', ['t'], [3, 3]],
    [day(-10), ['zz', 'us'], 'M', ['ic', 'sh'], [3, 1]],
  ]);
  assert.ok(f.H.every((r) => f.V[r.a] && f.V[r.b]));
  assert.ok(f.S.includes('Changes seen in the last 30 days: title (seen 18 Dec, India), icon and screenshots (seen 10 Dec, main listing).'));
  // a switch to a custom listing, and old changes only
  const sw = appStore({ us: {} });
  recordSnap(sw.st, sw.id, 'us', snap({ lid: '42', t: 'New' }), day(-1));
  assert.ok(fileOf(sw).S.includes('Changes seen in the last 30 days: switch to a custom listing: title (seen 19 Dec, United States).'));
  recordSnap(sw.st, sw.id, 'us', snap(), D);
  assert.ok(fileOf(sw).S.includes('Changes seen in the last 30 days: back to the main listing: title (seen 20 Dec, United States), switch to a custom listing: title (seen 19 Dec, United States).'));
  const old = newStore();
  recordSnap(old, id, 'us', snap(), day(-90));
  recordSnap(old, id, 'us', snap({ t: 'B' }), day(-60));
  recordSnap(old, id, 'us', snap({ t: 'B' }), D);
  assert.ok(pageFile(old.apps[id], { id, today: D, cfg, store: old }).S.includes('No listing change seen since 21 Oct 2026.'));
  const fresh = newStore();
  recordSnap(fresh, id, 'us', snap(), day(-3));
  recordSnap(fresh, id, 'us', snap(), D);
  assert.ok(pageFile(fresh.apps[id], { id, today: D, cfg, store: fresh }).S.includes('No listing change seen since 17 Dec 2026.'));
  // first day: nothing to say about changes yet
  assert.ok(!fileOf(appStore({ us: {} })).S.some((x) => x.startsWith('No listing change')));
  // at most 30 rows; variants of old rows are gone (a and b null), their counts unknown
  const long = newStore();
  for (let i = 0; i < 50; i++) recordSnap(long, id, 'us', snap({ t: `T${i}` }), day(i - 50));
  const lf = pageFile(long.apps[id], { id, today: D, cfg, store: long });
  assert.equal(lf.H.length, 30);
  assert.equal(lf.H[0].d, day(-1));
  assert.equal(lf.H.at(-1).a, null);
  assert.deepEqual(lf.H.at(-1).n, [null, null]);
  assert.ok(lf.H.slice(0, 10).every((r) => r.a && r.b));
});

test('pageFile: the same store always gives the same file; conclusion works on a file without S', () => {
  const s = appStore({ us: { lid: '9', t: 'X' }, in: {}, vn: null });
  const a = JSON.stringify(fileOf(s));
  const b = JSON.stringify(fileOf(appStore({ vn: null, in: {}, us: { lid: '9', t: 'X' } })));
  assert.equal(a, b);
  const f = fileOf(s);
  assert.deepEqual(conclusion({ ...f, S: undefined }, { today: D, swept: true }), f.S);
  assert.deepEqual(conclusion(null), []);
  assert.deepEqual(conclusion({}), []);
  // every sentence is plain text: no HTML, a Play title is only quoted
  const evil = fileOf(appStore({ us: { lid: '9', t: '<img src=x onerror=alert(1)> "quoted"' } }));
  const line = evil.S.find((x) => x.startsWith('United States'));
  assert.ok(line.includes(`"<img src=x onerror=alert(1)> 'quoted'"`));
});

// ======================================================================================================== more rules

test('listingOf: the description hash is over its text (markup only changed on Google\'s side is no change)', () => {
  const a = snap({ desc: 'Line one<br>Line &quot;two&quot; <b>bold</b>' });
  const b = snap({ desc: 'Line one<br/>Line "two" <b>bold</b>' });
  const c = snap({ desc: 'Line one<br>Line "two" bold ' });
  assert.equal(a.dh, b.dh);
  assert.equal(a.dh, c.dh);
  assert.notEqual(a.dh, snap({ desc: 'Line one<br>Line "three"' }).dh);
  // stored again later as the same variant: no "description" change
  const st = newStore();
  recordSnap(st, 'a.b', 'us', a, day(-1));
  assert.deepEqual(recordSnap(st, 'a.b', 'us', b, D), []);
});

test('recordSnap / pageFile: a language not known on one side is no difference', () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'us', snap(), day(-1));
  // the details token could not be read (no locale, no listing id): same content otherwise, no change recorded
  assert.deepEqual(recordSnap(st, 'a.b', 'us', { ...snap({ loc: null }), lid: null }, D), []);
  assert.equal(st.apps['a.b'].c.us.since, day(-1));
  // a custom listing whose language is not known: its differences leave the language out
  const s = appStore({ us: { lid: '4', loc: null, t: 'Other' } });
  const f = fileOf(s);
  assert.deepEqual(f.C.find((r) => r.c === 'us').f, ['t']);
  assert.ok(f.S.includes('United States: only the title differs ("Other", main "Gallery - Photo Album").'));
});

test('pageFile: letters follow the country rows; listing ids seen only in the history come next, by listing id', () => {
  const s = appStore({ us: {}, in: { lid: '900' }, mx: { lid: '20' } });
  const v = s.e.c.us.v;
  s.e.h.push({ d: day(-3), c: 'vn', f: ['lid'], a: v, b: v, l: '55' }, { d: day(-2), c: 'vn', f: ['lid'], a: v, b: v, l: '7' });
  const f = fileOf(s);
  assert.deepEqual(f.C.map((r) => [r.c, r.k]), [['zz', 'M'], ['us', 'M'], ['in', 'A'], ['mx', 'B']]);
  assert.deepEqual(f.H.map((r) => [r.d, r.k]), [[day(-2), 'C'], [day(-3), 'D']]);
});

test('pageFile: one main listing (every listing id 0 row shows the newest main snapshot); a listing id not read', () => {
  const st = newStore();
  const id = 'com.main';
  // the main listing changed its title: seen today without a country and in the US, India still shows the old one
  for (const cc of ['zz', 'us', 'in']) recordSnap(st, id, cc, snap(), day(-9));
  recordSnap(st, id, 'zz', snap({ t: 'New title' }), D);
  recordSnap(st, id, 'us', snap({ t: 'New title' }), D);
  // Mexico: the token could not be read, the content is still the old one (its own snapshot is kept)
  recordSnap(st, id, 'mx', { ...snap(), lid: null }, day(-9));
  st.apps[id].sw = day(-9);
  const f = pageFile(st.apps[id], { id, today: D, cfg: PCFG, store: st });
  const row = (cc) => f.C.find((r) => r.c === cc);
  assert.equal(f.V[f.main].t, 'New title');
  // India: the main listing as it is now, its own check day, seen since the main listing's day
  assert.deepEqual(row('in'), { c: 'in', d: day(-9), lid: '0', v: f.main, since: D, k: 'M', f: [] });
  assert.equal(row('mx').v, st.apps[id].c.mx.v);
  assert.equal(row('mx').k, '?');
  assert.deepEqual(row('mx').f, ['t']);
  // a listing id not read on content with no visible difference from the main listing: the main listing (not "?")
  const s2 = appStore({});
  recordSnap(s2.st, s2.id, 'us', { ...snap({ loc: null }), lid: null }, D);
  recordSnap(s2.st, s2.id, 'in', { ...snap({ ic: 'icon/re' }), lid: null }, D);
  s2.st.same[pairKey('icon/main', 'icon/re')] = 1;
  const f2 = fileOf(s2);
  assert.deepEqual(f2.C.map((r) => [r.c, r.k, r.f]), [['zz', 'M', []], ['us', 'M', []], ['in', 'M', []]]);
  assert.equal(f2.S[0], 'No custom listing in the 2 checked countries: all show the main listing.');
});

test('pageFile: an icon uploaded again (the same picture) never comes back as an icon change', async () => {
  const st = newStore();
  const id = 'com.reup';
  recordSnap(st, id, 'us', snap(), day(-40));
  recordSnap(st, id, 'us', snap({ ic: 'icon/re' }), day(-30));
  // more history after it than the newest entries whose variants are kept
  for (let i = 0; i < 14; i++) recordSnap(st, id, 'in', snap({ lid: '5', t: `India ${i}`, ic: 'icon/re' }), day(-28 + i));
  const imgs = { 'icon/main': png(6, 5, 6, pic), 'icon/re': png(6, 5, 6, pic, { filters: [2] }) };
  assert.deepEqual(await iconCheck(st, { fetchImg: async (p) => imgs[p] }), { pairs: 1, same: 1, diff: 0, fail: 0 });
  pruneListings(st, [id]);
  assert.equal(st.same[pairKey('icon/main', 'icon/re')], 1);
  const f = pageFile(st.apps[id], { id, today: D, cfg: PCFG, store: st });
  assert.ok(!f.H.some((r) => r.f.includes('ic')));
  assert.ok(f.H.every((r) => r.cs[0] === 'in'));
});

test('conclusion: languages told once per language, their countries together', () => {
  const o = (lid, loc) => ({ lid, loc, t: `T${lid}` });
  const f = fileOf(appStore({ us: {}, in: o('1', 'hi-IN'), id: o('2', 'id-ID'), mx: o('3', 'es-419'), vn: o('4', 'es-419') }));
  assert.ok(f.S.includes('Custom listings not in English: Hindi (India) in India; Indonesian (Indonesia) in Indonesia; Spanish (Latin America) in Mexico and Vietnam.'));
  const many = fileOf(appStore({ in: o('1', 'hi-IN'), id: o('2', 'id-ID'), mx: o('3', 'es-419'), vn: o('4', 'vi-VN'), de: o('5', 'de-DE'), jp: o('6', 'ja-JP'), br: o('7', 'es-419') }));
  assert.ok(many.S.includes('Custom listings not in English: Hindi (India) in India; Indonesian (Indonesia) in Indonesia; Spanish (Latin America) in Mexico and Brazil; Vietnamese (Vietnam) in Vietnam; and 2 more languages.'));
  assert.ok(!many.S.some((x) => /other languages/.test(x)));
  // one custom listing in two countries: told as one listing (as the page's status chip counts), two as two
  const one = fileOf(appStore({ us: {}, in: o('77', 'es-419'), id: o('77', 'es-419'), mx: {}, vn: {} }));
  assert.equal(one.S[0], 'Custom store listing in 2 of 5 checked countries: India and Indonesia. The other 3 show the main listing.');
  assert.ok(one.S.includes('Custom listing not in English: Spanish (Latin America) in India and Indonesia.'));
  const two = fileOf(appStore({ us: {}, in: o('77', 'es-419'), id: o('78', 'es-419'), mx: {}, vn: {} }));
  assert.equal(two.S[0], 'Custom store listings in 2 of 5 checked countries: India and Indonesia. The other 3 show the main listing.');
  assert.ok(two.S.includes('Custom listings not in English: Spanish (Latin America) in India and Indonesia.'));
});

test('sweep: a new default-language short description counts on a machine-translated main listing (also in a later pass)', async () => {
  const st = newStore();
  const id = 'jp.app';
  const zzEn = (s) => ({ lid: '0', loc: 'en-US', mt: 'Japanese (Japan)', s });
  // a fast app: swept every 7 days
  const run = async (today, pages) => sweep(st, { ids: [id], momentum: { [id]: 5000 }, cfg: CFG, today, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  const base = { 'us/en': zzEn('Plan'), 'in/en': zzEn('Plan'), 'vn/en': zzEn('Plan') };
  assert.equal((await run(day(-14), { ...base, 'zz/gsw': { lid: '0', loc: 'ja-JP', s: '予定' }, 'zz/en': zzEn('Plan') })).apps, 1);
  const e = st.apps[id];
  // Google's translation alone moved: no change
  const r0 = await run(day(-7), { ...base, 'zz/gsw': { lid: '0', loc: 'ja-JP', s: '予定' }, 'zz/en': zzEn('Planning') });
  assert.deepEqual([r0.apps, r0.changed], [1, 0]);
  // the developer's own short description changed; the English page could not be read in that pass
  const r1 = await run(D, { ...base, 'zz/gsw': { lid: '0', loc: 'ja-JP', s: '新しい予定' }, 'zz/en': 500 });
  assert.equal(r1.apps, 0);
  assert.equal(e.dl.c, D);
  // a later pass the same day: gsw is not asked again, the new translation is that change
  const r2 = await run(D, { ...base, 'zz/en': zzEn('New plan') });
  assert.equal(r2.changed, 1);
  assert.deepEqual(e.h.map((h) => [h.d, h.c, h.f]), [[D, 'zz', ['s']]]);
  // the next sweep: the same default text again, a new translation is no change
  const r3 = await run(day(7), { ...base, 'zz/gsw': { lid: '0', loc: 'ja-JP', s: '新しい予定' }, 'zz/en': zzEn('Newer plan') });
  assert.deepEqual([r3.apps, r3.changed], [1, 0]);
  assert.equal(e.dl.c, D);
  assert.ok(serializeListings(st).includes(`"c":"${D}"`));
});

test('sweep: pages without a country counted for the zz warning (a 404 too: no page without a country)', async () => {
  const pages = { 'zz/gsw': { lid: '0', loc: 'en-US' }, 'us/en': {}, 'in/en': {}, 'vn/en': {} };
  const ok = await sweep(newStore(), { ids: ['a.b', 'c.d'], cfg: CFG, today: D, fetchPage: fakePlay(pages).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([ok.zz, ok.zzMain], [2, 2]);
  const custom = await sweep(newStore(), { ids: ['a.b'], cfg: CFG, today: D, fetchPage: fakePlay({ ...pages, 'zz/gsw': { lid: '7' }, 'zz/en': { lid: '7' } }).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([custom.zz, custom.zzMain], [2, 0]);
  const none = await sweep(newStore(), { ids: ['a.b', 'c.d'], cfg: CFG, today: D, fetchPage: fakePlay({ ...pages, 'zz/gsw': 404 }).fetchPage, gate: fakeGate(), sleep: noSleep });
  assert.deepEqual([none.apps, none.zz, none.zzMain], [2, 2, 0]);
});

test('iconCheck: a pair not started before `until` costs no try; one try a day when `today` is given', async () => {
  const st = newStore();
  recordSnap(st, 'a.b', 'zz', snap({ ic: 'main' }), D);
  recordSnap(st, 'a.b', 'us', snap({ ic: 'broken', lid: '3' }), D);
  const fetchImg = async () => {
    throw new Error('timeout');
  };
  assert.deepEqual(await iconCheck(st, { fetchImg, until: Date.now() - 1 }), { pairs: 0, same: 0, diff: 0, fail: 0 });
  assert.deepEqual(st.same, {});
  await iconCheck(st, { fetchImg, today: D });
  assert.deepEqual(st.same, { 'broken|main': [1, D] });
  // the same day again: not tried
  assert.equal((await iconCheck(st, { fetchImg, today: D })).pairs, 0);
  await iconCheck(st, { fetchImg, today: day(1) });
  await iconCheck(st, { fetchImg, today: day(2) });
  assert.deepEqual(st.same['broken|main'], [3, day(2)]);
  assert.equal((await iconCheck(st, { fetchImg, today: day(3) })).pairs, 0);
  assert.ok(serializeListings(st).includes(`"broken|main":[3,"${day(2)}"]`));
});

test('writeListings: the whole text through a temporary file next to it, then a rename', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-w-'));
  try {
    const file = path.join(dir, 'listings.json');
    fs.writeFileSync(file, 'old');
    const text = serializeListings(newStore());
    writeListings(file, text);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    assert.deepEqual(fs.readdirSync(dir), ['listings.json']);
    // a write that fails leaves the old file whole
    fs.mkdirSync(path.join(dir, '.listings.json.tmp'));
    assert.throws(() => writeListings(file, 'new'));
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
