// The page's list of finished requests: adds this run's result to requests.json on Bunny (.github/workflows/topic.yml,
// after the request and the upload). The page settles a request it is waiting for with it (by the request's "ref"):
// a request that was not done shows why at once, instead of a chip that waits for hours.
//   node scripts/reqlog.mjs
//   REQ_LOG_FILE        the result scripts/request.mjs wrote: { ref, issue, a, id, result, why, at }
//   STEP_SAVE           outcome of the save step: a "done" request that could not be saved is "failed"
//   STEP_UPLOAD         outcome of the upload step: saved but not uploaded is "saved" (the next tracker run shows it)
//   GITHUB_EVENT_PATH   the issue: its number and the page's ref when the request step wrote nothing (it crashed)
// requests.json = { v: 1, list: [entry, ...] }, newest first, the last 30. Needs BUNNY_STORAGE_PASSWORD (like
// scripts/upload.mjs, only to Bunny's storage hosts). Never fails the run: a problem is only a warning.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { refOf } from './requests.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAX = 30;
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

// The entry as the page sees it, from the request's own result and the later steps.
export function finalEntry(e0, { save = '', upload = '', event = null, at = Date.now() } = {}) {
  const is = event?.issue || {};
  let e = e0 && typeof e0 === 'object' ? { ...e0 } : null;
  if (!e) {
    e = { ref: refOf(is.body), issue: Number.isInteger(is.number) ? is.number : null, a: null, id: null, result: 'failed', why: 'Something went wrong, so nothing was changed. Please send the request again from the page in a little while.', at };
  } else if (e.result === 'done' && save !== 'success') {
    e = { ...e, result: 'failed', why: 'Something went wrong while saving, so nothing was changed. Please send the request again from the page in a little while.' };
  } else if (e.result === 'done' && upload !== 'success') {
    e = { ...e, result: 'saved', why: 'Saved, but the page could not be updated now. It updates with the next tracker run (within about 3 hours).' };
  }
  if (e.ref == null && is.body) e.ref = refOf(is.body);
  if (e.issue == null && Number.isInteger(is.number)) e.issue = is.number;
  e.at = Number.isFinite(e.at) ? e.at : at;
  return e;
}

// requests.json with entry e first (an older entry of the same issue is replaced), at most MAX entries.
export function addEntry(doc, e, max = MAX) {
  const list = Array.isArray(doc?.list) ? doc.list.filter((x) => x && typeof x === 'object') : [];
  const rest = list.filter((x) => !(e.issue != null && x.issue === e.issue) && !(e.ref && x.ref === e.ref));
  return { v: 1, list: [e, ...rest].slice(0, max) };
}

// Adds entry e to requests.json on Bunny (url: its storage address); returns the new file. A redirect is never
// followed (the password goes only to Bunny's storage host): it fails, as any other error.
export async function putLog(url, password, e, http = globalThis.fetch) {
  let doc = { v: 1, list: [] };
  const res = await http(url, { headers: { AccessKey: password }, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (res.ok) doc = await res.json().catch(() => doc);
  else if (res.status !== 404) throw new Error(`reading requests.json: HTTP ${res.status}`);
  const out = addEntry(doc, e);
  const put = await http(url, { method: 'PUT', headers: { AccessKey: password, 'Content-Type': 'application/json' }, body: JSON.stringify(out), redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!put.ok) throw new Error(`uploading requests.json: HTTP ${put.status}`);
  return out;
}

async function main() {
  const env = process.env;
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const password = env.BUNNY_STORAGE_PASSWORD || '';
  const { storageHost = '', storageZone = '' } = cfg.bunny || {};
  const e = finalEntry(env.REQ_LOG_FILE ? readJson(env.REQ_LOG_FILE) : null, { save: env.STEP_SAVE, upload: env.STEP_UPLOAD, event: env.GITHUB_EVENT_PATH ? readJson(env.GITHUB_EVENT_PATH) : null });
  console.log(`Request result for the page: ${JSON.stringify(e)}`);
  if (!password || !storageHost || !storageZone) return console.log('Bunny is not set up yet: requests.json not uploaded.');
  if (!/^([a-z]{2,4}\.)?storage\.bunnycdn\.com$/.test(storageHost)) return console.log(`::warning::config.json bunny.storageHost "${storageHost}" is not a Bunny storage host: requests.json not uploaded.`);
  const out = await putLog(`https://${storageHost}/${encodeURIComponent(storageZone)}/requests.json`, password, e);
  console.log(`requests.json uploaded (${out.list.length} entries).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => console.log(`::warning::The page could not be told how the request ended: ${err.message}${err.cause?.message ? ` (${err.cause.message})` : ''}`));
}
