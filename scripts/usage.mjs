// How much room the panel takes on Bunny Storage, for the owner's "Storage & cost" (site/index.html). Adds up Bunny's own
// file lists, one request per folder (about 10), and keeps the sums with one row per day in u.json there. daily.yml runs it
// after every upload. It writes nothing else, and it never fails or changes a run: when a list or the old u.json cannot be
// read, the old file stays as it is, and the log says so.
//
//   u.json: { at: ms of the count, b: bytes, n: files, k: { part: [bytes, files], ... }, d: [[day, bytes, files], ...] oldest
//             first, gb: Bunny's price (USD per GB a month), tr: the traffic { from, to, b: bytes, usd } }
//   parts:  t the topics' lists, h daily installs history, l store listings, icons, m the Market's lists and numbers, mb the
//           Market's memory with its daily copies (7 at most), p the page itself and all other files. Days are India's.
// Price and traffic are settings (config.json bunny.usage). Bunny tells the traffic only to the account's own key, which is
// never kept here: it is a number read by hand, with its dates.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bunnyStore } from './bunny.mjs';

const KEEP = 400; // days
const FOLDERS = 300; // more than that cannot be right
const PARTS = new Set(['t', 'h', 'l', 'icons', 'm']);
export const partOf = (file) => {
  if (file === 'm/state.json.gz' || file.startsWith('m/bak/')) return 'mb';
  const dir = file.includes('/') ? file.split('/')[0] : '';
  return PARTS.has(dir) ? dir : 'p';
};
export const dayOf = (t) => new Date(t + 5.5 * 36e5).toISOString().slice(0, 10);

// Every file of the zone, folder by folder: { b, n, k, folders }. A list that cannot be read is an error, never "no files".
export async function countFiles(store) {
  const sum = { b: 0, n: 0, k: {}, folders: 0 };
  for (let level = ['']; level.length; ) {
    const next = [];
    sum.folders += level.length;
    if (sum.folders > FOLDERS) throw new Error(`more than ${FOLDERS} folders`);
    for (let i = 0; i < level.length; i += 4) {
      const dirs = level.slice(i, i + 4);
      const lists = await Promise.all(dirs.map((dir) => store.list(dir)));
      lists.forEach((rows, j) => {
        for (const r of rows) {
          const file = dirs[j] + r.name;
          if (r.dir) {
            next.push(`${file}/`);
            continue;
          }
          const part = (sum.k[partOf(file)] ||= [0, 0]);
          part[0] += r.bytes;
          part[1]++;
          sum.b += r.bytes;
          sum.n++;
        }
      });
    }
    level = next;
  }
  // the page has just been uploaded there
  if (!sum.n) throw new Error('Bunny lists no files');
  return sum;
}

// The days of the old file and today's row, which replaces an earlier one of the same day.
export const daysOf = (old, row) =>
  [...(Array.isArray(old?.d) ? old.d : []).filter((r) => Array.isArray(r) && /^\d{4}-\d\d-\d\d$/.test(r[0]) && r[0] < row[0] && Number.isFinite(r[1]) && Number.isFinite(r[2])).map((r) => r.slice(0, 3)), row].slice(-KEEP);

export async function saveUsage({ store, usage, now = Date.now(), log = console.log }) {
  // first of all: without the old days nothing is written
  const before = await store.get('u.json');
  let old = null;
  try {
    old = before && JSON.parse(String(before));
  } catch {
    log('::warning::u.json on Bunny is damaged: its days start again.');
  }
  const { folders, ...sum } = await countFiles(store);
  const tr = usage?.traffic;
  const u = {
    at: now,
    ...sum,
    d: daysOf(old, [dayOf(now), sum.b, sum.n]),
    ...(usage?.usdPerGbMonth > 0 ? { gb: usage.usdPerGbMonth } : {}),
    ...(tr ? { tr: { from: tr.from, to: tr.to, b: tr.bytes, usd: tr.usd } } : {}),
  };
  await store.put('u.json', JSON.stringify(u));
  return { ...u, folders };
}

const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const { storageHost: host, storageZone: zone, usage } = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).bunny || {};
    const password = process.env.BUNNY_STORAGE_PASSWORD || '';
    if (!password || !host || !zone) console.log('Bunny is not set up yet (password or config.json bunny settings missing): its storage is not counted.');
    else {
      const t0 = Date.now();
      const u = await saveUsage({ store: bunnyStore({ host, zone, password, timeoutMs: 30000 }), usage });
      const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
      console.log(`Bunny Storage: ${mb(u.b)} (${u.b} bytes) in ${u.n} files and ${u.folders} folders, counted in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${u.d.length} days kept: ${Object.entries(u.k).sort((a, b) => b[1][0] - a[1][0]).map(([k, [b, n]]) => `${k} ${mb(b)} (${n})`).join(', ')}`);
    }
  } catch (e) {
    console.log(`::warning::The room on Bunny Storage was not counted this time (${e.message}): the page keeps the last count.`);
  }
}
