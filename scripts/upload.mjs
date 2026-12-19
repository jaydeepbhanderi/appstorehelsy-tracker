// Uploads the page (site/) to Bunny Storage.
// Needs: GitHub secret BUNNY_STORAGE_PASSWORD (the storage zone password, never the account API key)
//        config.json -> bunny.storageHost (for example sg.storage.bunnycdn.com) and bunny.storageZone.
// Only changed files are sent: Bunny's file list of each folder (one request per folder) gives every file's SHA-256
// checksum, and a local file with the same checksum is skipped (icons: by name, an app's icon file never changes).
// So the daily installs history files (site/h, one small file per app, ~1,000-5,000) cost one list request, and only
// the files whose content changed (new days) are uploaded, 8 at a time. When a list cannot be read, every file of
// that folder is uploaded (as before). status.json is always uploaded, last.
// History files of apps that are no longer in a daily topic are deleted on Bunny: only files that are not in the local
// site/h, unchanged for over a day, at most 500 per run, and only when the local site/h has at least half as many
// files as Bunny (a build that wrote no history files never empties the folder).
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

// o: { root, storageHost, storageZone, password, fetch, log, run, now, concurrency, deleteMax }
// Returns { uploaded: { icons, h, data }, skipped, deleted, failed: { icons, h } }.
export async function uploadSite(o) {
  const { root, storageHost, storageZone, password, run = 'local', concurrency = 8, deleteMax = 500 } = o;
  const http = o.fetch || globalThis.fetch;
  const log = o.log || console.log;
  const now = o.now ?? Date.now();
  const site = path.join(root, 'site');
  const base = `https://${storageHost}/${encodeURIComponent(storageZone)}/`;
  const st = { uploaded: { icons: 0, h: 0, data: 0 }, skipped: 0, deleted: 0, failed: { icons: 0, h: 0 }, lists: {} };

  async function put(rel, body) {
    for (let i = 1; ; i++) {
      let problem;
      try {
        const res = await http(base + enc(rel), {
          method: 'PUT',
          headers: { AccessKey: password, 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream' },
          body,
          signal: AbortSignal.timeout(60000),
        });
        if (res.ok) return;
        if (res.status === 401) throw Object.assign(new Error('Bunny refused the password (401). Check the BUNNY_STORAGE_PASSWORD secret and the storageZone name.'), { fatal: true });
        problem = `HTTP ${res.status}`;
      } catch (e) {
        if (e.fatal) throw e;
        problem = e.message;
      }
      if (i >= 3) throw new Error(`${rel}: ${problem}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  // Files of one Bunny folder: Map name -> { sum (sha-256, lower case, '' when Bunny gave none), at (ms) }; null when
  // the list could not be read (then every file of the folder is uploaded, and nothing is deleted there).
  async function list(dir) {
    try {
      const res = await http(base + dir, { headers: { AccessKey: password, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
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
  const [rootL, tL, hL, iconL] = await Promise.all(['', 't/', 'h/', 'icons/'].map(list));
  for (const [k, m] of Object.entries({ root: rootL, t: tL, h: hL, icons: iconL })) st.lists[k] = m ? m.size : null;
  // changed = not on Bunny with this exact content
  const changed = (m, name, buf) => !(m && m.get(name)?.sum === sha256(buf));

  // ---- Icons missing on Bunny (a failed icon is only a warning: it is tried again next time)
  const icons = files('icons').filter((f) => !iconL?.has(f));
  await pool(icons, 5, async (f) => {
    try {
      await put(`icons/${f}`, fs.readFileSync(path.join(site, 'icons', f)));
      st.uploaded.icons++;
    } catch (e) {
      if (e.fatal) throw e;
      st.failed.icons++;
      log(`::warning::Icon not uploaded: ${e.message}`);
    }
  });

  // ---- Daily installs history of each app (site/h): only changed files (a failed one is tried again next time)
  const hLocal = files('h', '.json');
  const hTodo = [];
  for (const f of hLocal) {
    const buf = fs.readFileSync(path.join(site, 'h', f));
    if (changed(hL, f, buf)) hTodo.push([f, buf]);
    else st.skipped++;
  }
  await pool(hTodo, concurrency, async ([f, buf]) => {
    try {
      await put(`h/${f}`, buf);
      st.uploaded.h++;
    } catch (e) {
      if (e.fatal) throw e;
      st.failed.h++;
      if (st.failed.h <= 5) log(`::warning::History file not uploaded: ${e.message}`);
    }
  });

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
  if (fs.existsSync(path.join(site, 'data.json'))) await putIf(rootL, 'data.json', 'data.json', fs.readFileSync(path.join(site, 'data.json')));
  await putIf(rootL, 'topics.json', 'topics.json', fs.readFileSync(path.join(site, 'topics.json')));
  // The CDN keeps index.html in its cache for a long time (no purge without the account key). So the page is uploaded
  // as app.js under a new address each time it changes (app.js?v=<hash>), and index.html is a small shell that never
  // changes: it reads status.json (never cached) and loads that app.js. site/index.html stays the whole page (local use).
  const { shell, app } = splitPage(fs.readFileSync(path.join(site, 'index.html'), 'utf8'));
  const appHash = sha256(app).slice(0, 12);
  await putIf(rootL, 'app.js', 'app.js', Buffer.from(app));
  await putIf(rootL, 'index.html', 'index.html', Buffer.from(shell));

  // ---- History files of apps no longer in a daily topic (see the top)
  if (hL) {
    const local = new Set(hLocal);
    const old = [...hL].filter(([f, x]) => f.endsWith('.json') && !local.has(f) && Number.isFinite(x.at) && now - x.at > DAY).map(([f]) => f);
    if (old.length && local.size < hL.size / 2) {
      log(`::warning::${old.length} history files on Bunny are not in site/h, but site/h has only ${local.size} files (Bunny ${hL.size}): none deleted.`);
    } else {
      await pool(old.slice(0, deleteMax), concurrency, async (f) => {
        try {
          const res = await http(base + enc(`h/${f}`), { method: 'DELETE', headers: { AccessKey: password }, signal: AbortSignal.timeout(60000) });
          if (res.ok || res.status === 404) st.deleted++;
        } catch {}
      });
    }
  }

  // Small status file: when and by which run the page was last uploaded (handy for checking the daily job), which
  // app.js the shell loads, and what this upload sent.
  const status = { uploadedAt: new Date(o.now ?? Date.now()).toISOString(), run, icons: st.uploaded.icons, app: appHash, sent: st.uploaded.h + st.uploaded.data, same: st.skipped, del: st.deleted };
  fs.writeFileSync(path.join(site, 'status.json'), JSON.stringify(status));
  await put('status.json', fs.readFileSync(path.join(site, 'status.json')));
  st.topicFiles = topicFiles.length;
  st.hFiles = hLocal.length;
  return st;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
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
    `Uploaded to Bunny in ${Math.round((Date.now() - t0) / 1000)} s: ${st.uploaded.icons} new icons, ${st.uploaded.h} of ${st.hFiles} history files, ` +
      `${st.uploaded.data} data and page files (${st.topicFiles} topic files), ${st.skipped} unchanged files skipped, ${st.deleted} old history files deleted` +
      (st.failed.icons || st.failed.h ? `, failed: ${st.failed.icons} icons, ${st.failed.h} history files` : '') +
      (lists.length ? ` (could not list ${lists.join(', ')} on Bunny: uploaded all their files)` : '') +
      (cfg.bunny.siteUrl ? ` -> ${cfg.bunny.siteUrl}` : '')
  );
}
