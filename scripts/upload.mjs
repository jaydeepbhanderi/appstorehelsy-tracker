// Uploads the page (site/) to Bunny Storage.
// Needs: GitHub secret BUNNY_STORAGE_PASSWORD (the storage zone password, never the account API key)
//        config.json -> bunny.storageHost (for example sg.storage.bunnycdn.com) and bunny.storageZone.
// Only changed files are sent: Bunny's file list of each folder (one request per folder) gives every file's SHA-256
// checksum, and a local file with the same checksum is skipped (icons and flags: by name, such a file never
// changes).
// So the daily installs history (site/h, 512 shared files) and the store listings (site/l, one small file per main app,
// ~5,000) cost one list request per folder, and only the files whose content changed (new days, a listing change) are
// uploaded, 24 at a time (Bunny takes 50 at once for a storage zone; two jobs can upload together). When a list
// cannot be read, every file of that folder is uploaded (as before).
// status.json is always uploaded, last.
// Files of those two folders that are not needed any more are deleted on Bunny: only files that are not in the local
// folder, named like an app's file, unchanged for over a day, at most 500 per run (h/ and l/ together), and only when
// the build vouches for the folder: site/topics.json "hFiles" for site/h, "lFiles" for site/l (the number of files
// scripts/build.mjs left there, null when that step failed) is above 0 and the same as the files there now. So a build
// that wrote no such files, or an older one, never empties the folder.
// No request follows a redirect (the password goes only to Bunny's storage host): a redirect counts as a failed
// request (a list: that folder is uploaded in full and nothing is deleted there; a file: tried again, as an error).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitPage } from './shell.mjs';

const DAY = 864e5;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const enc = (rel) => rel.split('/').map(encodeURIComponent).join('/');
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// Bunny's LastChanged has no time zone ("2026-12-19T06:51:04.123"): it is UTC.
const timeOf = (s) => (typeof s === 'string' ? Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : NaN);

// o: { root, storageHost, storageZone, password, fetch, log, run, now, concurrency, deleteMax, retryMs }
// Returns { uploaded: { icons, h, l, data }, skipped, deleted, failed: { icons, h, l }, lists, topicFiles, hFiles, lFiles }.
export async function uploadSite(o) {
  const { root, storageHost, storageZone, password, run = 'local', concurrency = 24, deleteMax = 500, retryMs = 2000 } = o;
  const http = o.fetch || globalThis.fetch;
  const log = o.log || console.log;
  const now = o.now ?? Date.now();
  const site = path.join(root, 'site');
  const base = `https://${storageHost}/${encodeURIComponent(storageZone)}/`;
  const st = { uploaded: { icons: 0, h: 0, l: 0, data: 0 }, skipped: 0, deleted: 0, failed: { icons: 0, h: 0, l: 0 }, lists: {} };

  async function put(rel, body) {
    for (let i = 1; ; i++) {
      let problem;
      try {
        const res = await http(base + enc(rel), {
          method: 'PUT',
          headers: { AccessKey: password, 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream' },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(60000),
        });
        if (res.ok) return;
        if (res.status === 401) throw Object.assign(new Error('Bunny refused the password (401). Check the BUNNY_STORAGE_PASSWORD secret and the storageZone name.'), { fatal: true });
        problem = `HTTP ${res.status}`;
      } catch (e) {
        if (e.fatal) throw e;
        problem = e.cause?.message ? `${e.message} (${e.cause.message})` : e.message;
      }
      if (i >= 3) throw new Error(`${rel}: ${problem}`);
      await new Promise((r) => setTimeout(r, retryMs * i));
    }
  }
  // Files of one Bunny folder: Map name -> { sum (sha-256, lower case, '' when Bunny gave none), at (ms) }; null when
  // the list could not be read (then every file of the folder is uploaded, and nothing is deleted there).
  async function list(dir) {
    try {
      const res = await http(base + dir, { headers: { AccessKey: password, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(60000) });
      if (res.status === 401) throw Object.assign(new Error('Bunny refused the password (401). Check the BUNNY_STORAGE_PASSWORD secret and the storageZone name.'), { fatal: true });
      if (res.status === 404) return new Map(); // folder not made yet
      if (!res.ok) return null;
      const rows = await res.json();
      if (!Array.isArray(rows)) return null;
      const m = new Map();
      for (const f of rows) if (f && !f.IsDirectory && f.ObjectName) m.set(f.ObjectName, { sum: String(f.Checksum || '').toLowerCase(), at: timeOf(f.LastChanged) });
      return m;
    } catch (e) {
      if (e.fatal) throw e;
      return null;
    }
  }
  async function pool(items, n, fn) {
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) await fn(items[next++]);
      }),
    );
  }
  const files = (dir, ext) => (fs.existsSync(path.join(site, dir)) ? fs.readdirSync(path.join(site, dir)).filter((f) => !ext || f.endsWith(ext)).sort() : []);
  const [rootL, tL, hL, lL, iconL, flagL] = await Promise.all(['', 't/', 'h/', 'l/', 'icons/', 'flags/'].map(list));
  for (const [k, m] of Object.entries({ root: rootL, t: tL, h: hL, l: lL, icons: iconL, flags: flagL })) st.lists[k] = m ? m.size : null;
  // changed = not on Bunny with this exact content
  const changed = (m, name, buf) => !(m && m.get(name)?.sum === sha256(buf));

  // ---- Pictures missing on Bunny, the apps' icons and the countries' flags (a failed one is only a warning: it is tried again
  // next time)
  const pics = [...files('icons').filter((f) => !iconL?.has(f)).map((f) => `icons/${f}`), ...files('flags', '.webp').filter((f) => !flagL?.has(f)).map((f) => `flags/${f}`)];
  await pool(pics, concurrency, async (f) => {
    try {
      await put(f, fs.readFileSync(path.join(site, f)));
      st.uploaded.icons++;
    } catch (e) {
      if (e.fatal) throw e;
      st.failed.icons++;
      log(`::warning::Icon not uploaded: ${e.message}`);
    }
  });

  // ---- Per-app files of folder dir (h: daily installs history, l: store listing), Bunny's list m: only changed files
  // (a failed one is only a warning: it is tried again next time). Returns the local file names.
  async function sendApps(dir, m, what) {
    const local = files(dir, '.json');
    const todo = [];
    for (const f of local) {
      const buf = fs.readFileSync(path.join(site, dir, f));
      if (changed(m, f, buf)) todo.push([f, buf]);
      else st.skipped++;
    }
    await pool(todo, concurrency, async ([f, buf]) => {
      try {
        await put(`${dir}/${f}`, buf);
        st.uploaded[dir]++;
      } catch (e) {
        if (e.fatal) throw e;
        st.failed[dir]++;
        if (st.failed[dir] <= 5) log(`::warning::${what} file not uploaded: ${e.message}`);
      }
    });
    return local;
  }
  const hLocal = await sendApps('h', hL, 'History');
  const lLocal = await sendApps('l', lL, 'Listing');

  // ---- Data: one file per topic (t/<id>.json), data.json (for pages still cached with the old address), then the
  // topic list. The page asks for all of them with ?v=<status.json uploadedAt>, and status.json is uploaded last, so a
  // page never mixes old and new files. These must succeed.
  const putIf = async (m, name, rel, buf) => {
    if (!changed(m, name, buf)) {
      st.skipped++;
      return;
    }
    await put(rel, buf);
    st.uploaded.data++;
  };
  const topicFiles = files('t', '.json');
  for (const f of topicFiles) await putIf(tL, f, `t/${f}`, fs.readFileSync(path.join(site, 't', f)));
  // (data.json; x.json: the daily numbers for the page's Search)
  for (const f of ['data.json', 'x.json']) if (fs.existsSync(path.join(site, f))) await putIf(rootL, f, f, fs.readFileSync(path.join(site, f)));
  const topicsBuf = fs.readFileSync(path.join(site, 'topics.json'));
  await putIf(rootL, 'topics.json', 'topics.json', topicsBuf);
  // The CDN keeps index.html in its cache for a long time (no purge without the account key). So the page is uploaded
  // as app.js under a new address each time it changes (app.js?v=<hash>), and index.html is a small shell that never
  // changes: it reads status.json (never cached) and loads that app.js. site/index.html stays the whole page (local use).
  const { shell, app } = splitPage(fs.readFileSync(path.join(site, 'index.html'), 'utf8'));
  const appHash = sha256(app).slice(0, 12);
  await putIf(rootL, 'app.js', 'app.js', Buffer.from(app));
  await putIf(rootL, 'index.html', 'index.html', Buffer.from(shell));

  // ---- Per-app files of apps no longer in a daily topic (see the top): h/ vouched for by hFiles, l/ by lFiles
  const built = (() => {
    try {
      return JSON.parse(String(topicsBuf));
    } catch {
      return {};
    }
  })();
  let deleteLeft = deleteMax;
  async function dropOld(dir, m, localFiles, key, what) {
    if (!m) return;
    const local = new Set(localFiles);
    // only names build.mjs writes (an app id + .json: never a path), and only inside dir/
    const old = [...m].filter(([f, x]) => /^[A-Za-z0-9_.]+\.json$/.test(f) && !local.has(f) && Number.isFinite(x.at) && now - x.at > DAY).map(([f]) => f);
    const count = built?.[key];
    const dirPath = new URL(`${base}${dir}/`).pathname;
    if (old.length && !(typeof count === 'number' && count > 0 && count === localFiles.length)) {
      log(`::warning::${old.length} ${what} files on Bunny are not in site/${dir}, but site/topics.json does not vouch for site/${dir} (${key} ${JSON.stringify(count ?? null)}, site/${dir} has ${localFiles.length} files): none deleted.`);
      return;
    }
    const batch = old.slice(0, Math.max(0, deleteLeft));
    deleteLeft -= batch.length;
    await pool(batch, concurrency, async (f) => {
      const url = base + enc(`${dir}/${f}`);
      if (!new URL(url).pathname.startsWith(dirPath)) return;
      try {
        const res = await http(url, { method: 'DELETE', headers: { AccessKey: password }, redirect: 'error', signal: AbortSignal.timeout(60000) });
        if (res.ok || res.status === 404) st.deleted++;
      } catch {}
    });
  }
  await dropOld('h', hL, hLocal, 'hFiles', 'history');
  await dropOld('l', lL, lLocal, 'lFiles', 'listing');

  // Small status file: when and by which run the page was last uploaded (handy for checking the daily job), which
  // app.js the shell loads, and what this upload sent.
  const status = { uploadedAt: new Date(o.now ?? Date.now()).toISOString(), run, icons: st.uploaded.icons, app: appHash, sent: st.uploaded.h + st.uploaded.l + st.uploaded.data, same: st.skipped, del: st.deleted };
  fs.writeFileSync(path.join(site, 'status.json'), JSON.stringify(status));
  await put('status.json', fs.readFileSync(path.join(site, 'status.json')));
  st.topicFiles = topicFiles.length;
  st.hFiles = hLocal.length;
  st.lFiles = lLocal.length;
  return st;
}

// Run by node (not imported): real paths on both sides, so a path through a symlinked folder works too.
const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const password = process.env.BUNNY_STORAGE_PASSWORD || '';
  const { storageHost = '', storageZone = '' } = cfg.bunny || {};
  if (!password || !storageHost || !storageZone) {
    console.log('Bunny is not set up yet (password or config.json bunny settings missing): skipping upload.');
    process.exit(0);
  }
  // Only ever send the password to Bunny's own storage servers.
  if (!/^([a-z]{2,4}\.)?storage\.bunnycdn\.com$/.test(storageHost)) {
    console.error(`config.json bunny.storageHost "${storageHost}" is not a Bunny storage host. Nothing uploaded.`);
    process.exit(1);
  }
  const t0 = Date.now();
  const st = await uploadSite({ root: ROOT, storageHost, storageZone, password, run: process.env.GITHUB_RUN_ID || 'local' });
  const lists = Object.entries(st.lists).filter(([, n]) => n == null).map(([k]) => k);
  console.log(
    `Uploaded to Bunny in ${Math.round((Date.now() - t0) / 1000)} s: ${st.uploaded.icons} new icons and flags, ${st.uploaded.h} of ${st.hFiles} history files, ` +
      `${st.uploaded.l} of ${st.lFiles} listing files, ${st.uploaded.data} data and page files (${st.topicFiles} topic files), ${st.skipped} unchanged files skipped, ` +
      `${st.deleted} old history and listing files deleted` +
      (st.failed.icons || st.failed.h || st.failed.l ? `, failed: ${st.failed.icons} icons, ${st.failed.h} history files, ${st.failed.l} listing files` : '') +
      (lists.length ? ` (could not list ${lists.join(', ')} on Bunny: uploaded all their files)` : '') +
      (cfg.bunny.siteUrl ? ` -> ${cfg.bunny.siteUrl}` : '')
  );
}
