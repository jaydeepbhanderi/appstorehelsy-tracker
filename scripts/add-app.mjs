// Adds apps that the user asked for from the dashboard.
// The page's "+ Add app" button opens a GitHub issue titled "Add app: <Play Store app ids>" in this (private) repository.
// .github/workflows/add-app.yml then runs:
//
//   node scripts/add-app.mjs process <issues.json> <replies.json>
//     Reads the open issues (GitHub API list), keeps the "Add app" ones opened by the repository owner or a collaborator,
//     adds every Play Store app id in them to config.json "watchlist" (the daily job then follows it every day, whatever
//     its title), fetches each app's details once so it shows on the page right away, and writes:
//       site/adds.json  - the latest results; the page waits for these after you send a request
//       <replies.json>  - the answer to post on each issue
//   node scripts/add-app.mjs reply <replies.json>
//     Posts each answer and closes the issue. With env SAVE_FAILED=true it only says the save failed and leaves the issue
//     open, so the next run (a new request or the daily retry) tries again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newTicks, observe } from './ticks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG_FILE = path.join(ROOT, 'config.json');
const APPS_FILE = path.join(ROOT, 'data/apps.json');
const IGN_FILE = path.join(ROOT, 'data/ignored.json');
const ADDS_FILE = path.join(ROOT, 'site/adds.json');
const TICKS_FILE = path.join(ROOT, 'data/ticks.json');
const ICON_DIR = path.join(ROOT, 'site/icons');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);

// Android package names: two or more parts, each starting with a letter (com.example.gallery).
const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const MAX_IDS = 20;
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export const isAddIssue = (i) => !i.pull_request && /^\s*add app\b/i.test(i.title || '');

// App ids from Play Store links (…details?id=com.x.y, also when the link is URL-encoded inside a share link),
// from the title after "Add app:", and from body lines that hold only an app id.
export function idsFrom(title = '', body = '') {
  const ids = new Set();
  for (const text of [title, body]) {
    // Decode %XX (share links hide "?id=" as "%3Fid%3D"); a stray "%" in the text does not stop it.
    const t = String(text || '').replace(/%([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
    // Stops before a trailing "." (a link at the end of a sentence).
    for (const m of t.matchAll(/\bid=([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+)/g)) ids.add(m[1]);
  }
  for (const raw of String(title || '').replace(/^\s*add app\s*:?/i, '').split(/[\s,;+]+/)) {
    const tok = raw.replace(/[.,;:!?)\]]+$/, '');
    if (PKG.test(tok)) ids.add(tok);
  }
  for (const line of String(body || '').split(/\r?\n/)) {
    const s = line.trim().replace(/^[-*•]\s*/, '').replace(/^`|`$/g, '');
    if (PKG.test(s)) ids.add(s);
  }
  return [...ids].filter((id) => id.length <= 200).slice(0, MAX_IDS);
}

const isNotFound = (e) => e?.status === 404 || /\b404\b|not found/i.test(String(e?.message || e));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Inline code for an issue comment (no backticks inside, no @mentions).
const code = (s) => '`' + String(s).replace(/[`\r\n]/g, '') + '`';
const plain = (s) => String(s || '').replace(/[`*_[\]<>@#|\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

async function processIssues(issuesFile, repliesFile) {
  const issues = readJson(issuesFile, []).filter(isAddIssue);
  const requests = [];
  const replies = [];
  for (const i of issues) {
    if (!TRUSTED.has(i.author_association)) {
      console.log(`Issue #${i.number}: opened by ${i.user?.login} (${i.author_association}), not the owner: skipped.`);
      continue;
    }
    requests.push({ number: i.number, ids: idsFrom(i.title, i.body) });
  }
  const out = process.env.GITHUB_OUTPUT;
  if (!requests.length) {
    console.log('No open "Add app" requests.');
    if (out) fs.appendFileSync(out, 'count=0\n');
    fs.writeFileSync(repliesFile, '[]');
    return;
  }

  const { default: gplay } = await import('google-play-scraper');
  const cfg = readJson(CFG_FILE, {});
  const apps = readJson(APPS_FILE, {});
  const ignored = readJson(IGN_FILE, {});
  const adds = readJson(ADDS_FILE, { items: [] });
  // The first count also starts the app's count history, so its daily installs come with Google's next update.
  // (A damaged ticks.json is left as it is: adding apps still works.)
  let ticks = null;
  try {
    ticks = readJson(TICKS_FILE, null) || newTicks();
    if (!ticks.apps || typeof ticks.apps !== 'object') throw new Error('no "apps" in it');
  } catch (e) {
    console.log(`::warning::data/ticks.json could not be read (${e.message}); first counts not recorded.`);
    ticks = null;
  }
  const watch = new Set(cfg.watchlist || []);
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  // Every tracked country (a 404 answer is quick), so an app sold only in e.g. Japan is still found.
  const countries = [...new Set(['us', 'in', ...(cfg.searchCountries || []), ...(cfg.chartCountries || [])])];
  const isoDate = (s) => {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
  };

  // One lookup per app id, even when several issues name it.
  const result = new Map(); // id -> { st, t }
  async function addOne(id) {
    if (result.has(id)) return result.get(id);
    let r;
    if (watch.has(id) && apps[id] && !apps[id].removed) {
      r = { st: 'already', t: apps[id].t };
    } else {
      let d = null;
      let cc = null;
      let err = null;
      for (const c of [apps[id]?.cc, ...countries].filter((x, k, arr) => x && arr.indexOf(x) === k)) {
        try {
          d = await gplay.app({ appId: id, lang: 'en', country: c });
          cc = c;
          break;
        } catch (e) {
          err = e;
          if (!isNotFound(e)) {
            await sleep(2000);
            try {
              d = await gplay.app({ appId: id, lang: 'en', country: c });
              cc = c;
              break;
            } catch (e2) {
              err = e2;
              if (!isNotFound(e2)) break; // Google is not answering: stop and let the daily job try
            }
          }
        }
        await sleep(300);
      }
      if (d) {
        const prev = apps[id];
        const st = prev && !prev.removed ? (watch.has(id) ? 'already' : 'pinned') : 'added';
        const a = (apps[id] = {
          ...(prev || {}),
          t: d.title,
          dev: d.developer,
          devId: d.developerId,
          genre: d.genre,
          rel: isoDate(d.released) || prev?.rel || null,
          upd: d.updated || prev?.upd || null,
          score: d.score ? +d.score.toFixed(2) : null,
          ratings: d.ratings || 0,
          firstSeen: prev?.firstSeen || today,
          lastSeen: today,
          cc,
          removed: false,
          miss: 0,
          stale: false,
          ranks: prev?.ranks || {},
          sr: prev?.sr || {},
          // First install count, shown until the daily job has its own snapshot of this app.
          inst0: d.maxInstalls || null,
          inst0At: now,
        });
        if (ticks) observe(ticks, id, Date.now(), d.maxInstalls);
        delete a.removedAt;
        fs.mkdirSync(ICON_DIR, { recursive: true });
        const iconFile = path.join(ICON_DIR, `${id}.webp`);
        if (!fs.existsSync(iconFile) && d.icon) {
          try {
            const res = await fetch(`${d.icon}=w96-rw`, { signal: AbortSignal.timeout(30000) });
            if (res.ok) fs.writeFileSync(iconFile, Buffer.from(await res.arrayBuffer()));
          } catch {}
        }
        a.icon = fs.existsSync(iconFile) ? `icons/${id}.webp` : null;
        r = { st, t: d.title };
      } else if (err && isNotFound(err)) {
        r = { st: 'notfound' };
      } else {
        // Google did not answer now. Keep the request: the daily job looks the app up tomorrow.
        r = { st: 'queued', t: apps[id]?.t };
        console.log(`${id}: no answer from Google Play (${err?.message || err}); added to the watchlist for the daily job.`);
      }
      if (r.st !== 'notfound') {
        watch.add(id);
        delete ignored[id];
      }
    }
    result.set(id, r);
    return r;
  }

  for (const req of requests) {
    const lines = [];
    let anyOk = false;
    for (const id of req.ids) {
      const r = await addOne(id);
      const name = r.t ? `**${plain(r.t)}** (${code(id)})` : code(id);
      if (r.st === 'added') lines.push(`✅ ${name} added. It shows in "My apps" on the dashboard. Its real daily installs appear within about a day, after Google's next update of its install count.`);
      if (r.st === 'pinned') lines.push(`✅ ${name} was already tracked. It is now in "My apps" and is checked every day.`);
      if (r.st === 'already') lines.push(`ℹ️ ${name} is already in "My apps".`);
      if (r.st === 'queued') lines.push(`⏳ ${name}: Google Play did not answer just now. It is on the list and will be checked in the next daily check.`);
      if (r.st === 'notfound') lines.push(`❌ ${code(id)} was not found on Google Play. Is the link right? (The app may have been removed.)`);
      if (r.st !== 'notfound') anyOk = true;
      adds.items.push({ id, n: req.number, st: r.st, t: r.t || null, at: now });
    }
    if (!req.ids.length) lines.push('❌ No Play Store link or app id found in this request. Send it again with "+ Add app" on the dashboard.');
    replies.push({ number: req.number, body: `${lines.join('\n')}\n\n_Automatic reply from the tracker._`, reason: anyOk ? 'completed' : 'not_planned' });
  }

  cfg.watchlist = [...watch];
  fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2) + '\n');
  fs.writeFileSync(APPS_FILE, JSON.stringify(apps));
  fs.writeFileSync(IGN_FILE, JSON.stringify(ignored));
  if (ticks) fs.writeFileSync(TICKS_FILE, JSON.stringify(ticks));
  adds.at = now;
  adds.items = adds.items.slice(-50);
  fs.writeFileSync(ADDS_FILE, JSON.stringify(adds));
  fs.writeFileSync(repliesFile, JSON.stringify(replies, null, 2));
  console.log(JSON.stringify([...result].map(([id, r]) => ({ id, ...r }))));
  if (out) fs.appendFileSync(out, `count=${requests.length}\n`);
}

async function reply(repliesFile) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GH_TOKEN are needed to answer the issues.');
  const failed = process.env.SAVE_FAILED === 'true';
  const api = async (method, url, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${url}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${await res.text()}`);
  };
  let problems = 0;
  for (const r of readJson(repliesFile, [])) {
    try {
      if (failed) {
        await api('POST', `issues/${r.number}/comments`, { body: '⚠️ Saving failed while adding the app. Nothing to do: it is tried again automatically by 8:17 AM India time. In a hurry? Close this issue, then reopen it.' });
      } else {
        await api('POST', `issues/${r.number}/comments`, { body: r.body });
        await api('PATCH', `issues/${r.number}`, { state: 'closed', state_reason: r.reason });
      }
    } catch (e) {
      problems++;
      console.log(`::warning::Issue #${r.number}: ${e.message}`);
    }
  }
  if (problems) process.exitCode = 1;
}

const [mode, a1, a2] = process.argv.slice(2);
if (mode === 'process') await processIssues(a1, a2);
else if (mode === 'reply') await reply(a1);
else if (mode) {
  console.error('Usage: node scripts/add-app.mjs process <issues.json> <replies.json> | reply <replies.json>');
  process.exit(2);
}
