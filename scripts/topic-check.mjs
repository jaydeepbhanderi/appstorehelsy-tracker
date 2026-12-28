// Dry run of one topic (developer tool, before a topic gets "on": true or after a rule change). Changes no file.
//   node scripts/topic-check.mjs <topic id> [--pages 200] [--json out.json]
// 1. Runs the topic's core and quick searches (countries.quickSearch) and its local-language terms: one request each.
// 2. Title check (topics.mjs prefilter) on every row, then the app page of the rows that pass (at most --pages, most
//    often found first) and of the apps already in the topic (data/apps.json, data/apps-small.json), judged with
//    topics.mjs classify and the topic's follow rule.
// 3. Prints what would be kept and dropped, with the reason and the biggest examples on each side.
// Many questions in one request (batch.mjs), with short pauses; stops when Google Play asks to slow down. Play descriptions
// are only read by topics.mjs (pattern counts): they are never printed or saved.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readApps } from './apps.mjs';
import { batchClient } from './batch.mjs';
import { isNotFound, isoDate } from './discover.mjs';
import { classify, compile, followOf, followOk, loadTopics, prefilter } from './topics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (f, d) => (fs.existsSync(path.join(ROOT, f)) ? JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) : d);
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const id = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const topic = loadTopics(ROOT, { all: true }).find((t) => t.id === id);
if (!topic) {
  console.error(`Usage: node scripts/topic-check.mjs <topic id> [--pages 200] [--json out.json]\nTopics: ${loadTopics(ROOT, { all: true }).map((t) => t.id).join(', ')}`);
  process.exit(1);
}
const cfg = readJson('config.json');
const apps = readApps(ROOT);
const T = compile(topic);
const F = followOf(topic, cfg);
const maxPages = Number(opt('--pages', 200));
const now = Date.now();
const { client, gate: makeGate } = batchClient();
const gate = makeGate({ n: 2, gapMs: 700 });
const sh = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n ?? '?'));

// 1. Searches
const f = topic.find || {};
const core = new Set((f.coreTerms || []).map((s) => s.toLowerCase()));
const jobs = [];
for (const term of new Set([...(f.coreTerms || []), ...(f.quickTerms || [])])) for (const cc of cfg.countries?.quickSearch || ['us']) jobs.push({ term, cc, lang: 'en' });
for (const [term, cc, lang] of f.local || []) jobs.push({ term, cc, lang: lang || 'en' });
const coreRank = {};
const rows = new Map(); // appId -> { row, hits, via }
let fail = 0;
await gate.each(jobs, async (j) => {
  let list;
  try {
    list = await gate.ask(() => client.search(j.term, j.cc, j.lang));
  } catch {
    fail++;
    return;
  }
  list.forEach((r, i) => {
    if (j.lang === 'en' && core.has(j.term.toLowerCase()) && !(coreRank[r.appId] <= i + 1)) coreRank[r.appId] = i + 1;
    const x = rows.get(r.appId) || { row: r, hits: 0, via: `"${j.term}" ${j.cc} #${i + 1}` };
    x.hits++;
    rows.set(r.appId, x);
  });
});
console.log(`${topic.label}: ${jobs.length - fail} of ${jobs.length} searches answered, ${rows.size} apps${gate.stop ? ` (stopped: ${gate.stop})` : ''}.`);

// 2. Title check, then app pages
const pass = [...rows.entries()]
  .filter(([appId, x]) => prefilter(x.row.title, x.row.lang === 'en' ? x.row.genre : null, T, { appId, coreRank: coreRank[appId] }))
  .sort((a, b) => b[1].hits - a[1].hits)
  .map(([appId]) => appId);
const members = Object.keys(apps).filter((a) => apps[a].topics?.[topic.id]);
const ids = [...new Set([...members, ...pass.slice(0, maxPages)])];
console.log(`Title check: ${pass.length} of ${rows.size} pass; app pages to read: ${ids.length} (${members.length} already in the topic).`);
const out = [];
await gate.each(ids, async (appId) => {
  let d = null;
  for (const cc of [...new Set([apps[appId]?.cc, 'us', 'in'].filter(Boolean))]) {
    try {
      d = await gate.ask(() => client.app(appId, cc));
      break;
    } catch (e) {
      if (!isNotFound(e)) break;
    }
  }
  if (!d) return;
  const v = classify({ ...d, appId }, T, { coreRank: coreRank[appId] });
  const big = followOk({ rel: isoDate(d.released), inst: d.maxInstalls }, F, now);
  out.push({ appId, title: d.title, genre: d.genre, inst: d.maxInstalls || 0, rel: isoDate(d.released), keep: v.keep && big, small: v.keep && !big, cls: v.cls, why: v.why, fl: v.fl, member: members.includes(appId), via: rows.get(appId)?.via || 'in the topic' });
});

// 3. Report
const by = (a, b) => b.inst - a.inst;
const keep = out.filter((x) => x.keep).sort(by);
const drop = out.filter((x) => !x.keep).sort(by);
const line = (x) => `  ${sh(x.inst).padStart(6)}  ${x.title}  [${x.appId}]  ${x.small ? `too small (older than ${F.newDays} days, under ${F.minInstallsOld} installs)` : x.why}${x.fl.length ? `  {${x.fl.join(', ')}}` : ''}${x.member ? '' : `  via ${x.via}`}`;
console.log(`\nKEEP ${keep.length}${keep.length ? ` (new apps ${keep.filter((x) => x.rel && now - Date.parse(x.rel) <= F.newDays * 864e5).length})` : ''}:`);
keep.forEach((x) => console.log(line(x)));
const groups = {};
for (const x of drop) (groups[x.small ? 'SMALL' : x.cls] ||= []).push(x);
console.log(`\nDROP ${drop.length}: ${Object.entries(groups).map(([g, l]) => `${g} ${l.length}`).join(', ')}`);
for (const [g, l] of Object.entries(groups)) {
  console.log(`-- ${g}`);
  l.slice(0, 25).forEach((x) => console.log(line(x)));
  if (l.length > 25) console.log(`  … ${l.length - 25} more`);
}
const left = drop.filter((x) => x.member);
if (left.length) console.log(`\nIn the topic now, but the rules say drop (they leave after ${cfg.defaults?.leaveAfterDrops ?? 3} daily drops): ${left.map((x) => x.title).join(' · ')}`);
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ topic: topic.id, at: now, keep, drop }, null, 1));
if (gate.stop) console.log(`\nGoogle Play asked to slow down (${gate.stop}): the list is incomplete.`);
