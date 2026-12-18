// Uploads the page (site/) to Bunny Storage.
// Needs: GitHub secret BUNNY_STORAGE_PASSWORD (the storage zone password, never the account API key)
//        config.json -> bunny.storageHost (for example sg.storage.bunnycdn.com) and bunny.storageZone.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitPage } from './shell.mjs';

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

const base = `https://${storageHost}/${encodeURIComponent(storageZone)}/`;
const enc = (rel) => rel.split('/').map(encodeURIComponent).join('/');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };

async function put(rel, content) {
  const body = content ?? fs.readFileSync(path.join(ROOT, 'site', rel));
  for (let i = 1; ; i++) {
    let problem;
    try {
      const res = await fetch(base + enc(rel), {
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

// Icons already on Bunny are skipped.
const have = new Set();
try {
  const res = await fetch(base + 'icons/', { headers: { AccessKey: password, Accept: 'application/json' } });
  if (res.ok) for (const f of await res.json()) if (!f.IsDirectory) have.add(f.ObjectName);
} catch {}

const iconDir = path.join(ROOT, 'site/icons');
const icons = fs.existsSync(iconDir) ? fs.readdirSync(iconDir).filter((f) => !have.has(f)) : [];
// A failed icon is only a warning (it is tried again tomorrow); the data files and index.html must succeed.
let next = 0;
let iconFails = 0;
await Promise.all(
  Array.from({ length: 5 }, async () => {
    while (next < icons.length) {
      const f = icons[next++];
      try {
        await put(`icons/${f}`);
      } catch (e) {
        if (e.fatal) throw e;
        iconFails++;
        console.log(`::warning::Icon not uploaded: ${e.message}`);
      }
    }
  })
);
// Data: one file per topic (t/<id>.json), data.json (for pages still cached with the old address), then the topic
// list. The page asks for all of them with ?v=<status.json uploadedAt>, and status.json is uploaded last, so a page
// never mixes old and new files.
const tDir = path.join(ROOT, 'site/t');
const topicFiles = fs.existsSync(tDir) ? fs.readdirSync(tDir).filter((f) => f.endsWith('.json')) : [];
for (const f of topicFiles) await put(`t/${f}`);
if (fs.existsSync(path.join(ROOT, 'site/data.json'))) await put('data.json');
await put('topics.json');
// The CDN keeps index.html in its cache for a long time (no purge without the account key). So the page is uploaded
// as app.js under a new address each time it changes (app.js?v=<hash>), and index.html is a small shell that never
// changes: it reads status.json (never cached) and loads that app.js. site/index.html stays the whole page (local use).
const { shell, app } = splitPage(fs.readFileSync(path.join(ROOT, 'site/index.html'), 'utf8'));
const appHash = crypto.createHash('sha256').update(app).digest('hex').slice(0, 12);
await put('app.js', app);
await put('index.html', shell);
// Small status file: when and by which run the page was last uploaded (handy for checking the daily job), and which
// app.js the shell loads.
fs.writeFileSync(
  path.join(ROOT, 'site/status.json'),
  JSON.stringify({ uploadedAt: new Date().toISOString(), run: process.env.GITHUB_RUN_ID || 'local', icons: icons.length - iconFails, app: appHash })
);
await put('status.json');
console.log(
  `Uploaded to Bunny: ${icons.length - iconFails} new icons, ${topicFiles.length} topic files, topics.json, data.json, index.html` +
    (cfg.bunny.siteUrl ? ` -> ${cfg.bunny.siteUrl}` : '')
);

