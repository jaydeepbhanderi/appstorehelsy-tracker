// Runs one topic request from the page (.github/workflows/topic.yml; parsing and rules: scripts/requests.mjs).
//   node scripts/request.mjs
// Reads the request from the GitHub issue (GITHUB_EVENT_NAME=issues, GITHUB_EVENT_PATH) or from the workflow_dispatch
// inputs (REQ_ACTION, REQ_TOPIC, REQ_NAME, REQ_SEARCH, REQ_MUST, REQ_EXCLUDE, REQ_MIN, REQ_TRACK, set by the workflow from
// its inputs; an empty one is not given). Only the repository owner, members and collaborators can make requests.
// Actions (a topic request only ever changes topics/<id>.json and data/once/<id>.json):
//   add        validate, make topics/<id>.json from the inputs (genres and chart categories from the first searches),
//              then a one-time look now (scripts/look.mjs) -> data/once/<id>.json. "daily": the topic is also in the
//              next daily run; the page shows the look until then.
//   edit       other details of a topic (requests.mjs editTopic): its name, search terms, the words a title must have or that
//              leave an app out, the installs an older app needs; only the given ones change. A one-time topic, or a daily one
//              that still waits for its first daily run, gets a new look with them now; for the others the workflow starts a
//              quick pass (GITHUB_OUTPUT pass=true), which asks all of the topic's searches, and the page's build judges the
//              topic's apps by the new words at once. No app fits: nothing is changed.
//   refresh    a new look of a one-time topic (the last 2 looks' counts give its installs a day), or of a daily topic that
//              still waits for its first daily run (its first look found nothing, or its rules were changed since)
//   daily-on   "track": "daily" (the next daily run starts it; its look stays the page's view until then)
//   daily-off  "track": "once"; the topic's current daily view is saved as its look (data/once/<id>.json), so it stays
//              on the page, frozen. Its apps keep their history in data/apps.json (tracking can resume).
//   remove     deletes topics/<id>.json and data/once/<id>.json (the next daily run drops its apps, as for any removed
//              topic). The last topic, or the last daily topic, cannot be removed.
// Writes the answer for the issue (markdown) to ANSWER_FILE (default: $RUNNER_TEMP/tracker-answer.md), the result for
// the page to REQ_LOG_FILE (default: tracker-request.json next to the answer; scripts/reqlog.mjs adds it to requests.json on
// Bunny) and to GITHUB_OUTPUT: result (done | refused | failed), topic, files (paths to commit, space separated), close
// (completed | not planned), pass (true: a quick pass should look for the topic's apps now). Exit code 0 whenever an answer
// was written; the workflow commits, builds, uploads and answers. It never runs git, never uploads and never calls GitHub
// itself.
// Test flags: LOOK_MAX_MINUTES (default 20), LOOK_PAGES (default 6000).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readApps } from './apps.mjs';
import { batchClient } from './batch.mjs';
import { makeGate } from './discover.mjs';
import { LookError, runLook } from './look.mjs';
import { freezeDaily, lookSummary } from './once.mjs';
import { LIMITS, editOf, editTopic, gameBase, makeTopic, md, minutesOf, parseFields, parseIssue, refOf, setTrackText, slug, topicText, wordsOf } from './requests.mjs';
import { compile, isDaily, loadTopics } from './topics.mjs';
import { lastCheck } from './ticks.mjs';

const ROOT0 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];

// The request of this run: { ok, req, issue } or { ok: false, why }.
export function requestOf(env) {
  if (env.GITHUB_EVENT_NAME === 'issues') {
    let ev;
    try {
      ev = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {
      return { ok: false, why: 'The issue could not be read.' };
    }
    const is = ev.issue || {};
    if (!TRUSTED.includes(is.author_association)) return { ok: false, why: 'Only the owner of the repository can make tracker requests.', issue: is.number ?? null };
    return { ...parseIssue(is.title, is.body), issue: Number.isInteger(is.number) ? is.number : null, ref: refOf(is.body) };
  }
  // (a field left empty on GitHub's form is not given: "edit" keeps that detail)
  const v = (x) => x || undefined;
  return {
    ...parseFields({ action: env.REQ_ACTION, topic: env.REQ_TOPIC, name: v(env.REQ_NAME), search: v(env.REQ_SEARCH), must: v(env.REQ_MUST), exclude: v(env.REQ_EXCLUDE), min: v(env.REQ_MIN), track: env.REQ_TRACK }),
    issue: null,
  };
}

// Runs one parsed request against the repository at ctx.root. ctx: { root, cfg, client (and its gate; default: batch.mjs
// batchClient), now, issue, log, look: extra runLook options }. Returns { result, topic, files, close, answer, pass }.
export async function runRequest(req, ctx) {
  const root = ctx.root;
  const cfg = ctx.cfg || readJson(path.join(root, 'config.json'));
  const log = ctx.log || (() => {});
  const now = ctx.now ?? Date.now();
  const { client, gate: gateOf } = ctx.client ? { client: ctx.client, gate: ctx.gate || makeGate } : batchClient();
  const site = cfg.bunny?.siteUrl || '';
  const link = (id) => (site ? `${site}#${id}` : `#${id}`);
  const topicPath = (id) => path.join(root, 'topics', `${id}.json`);
  const oncePath = (id) => path.join(root, 'data/once', `${id}.json`);
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const all = loadTopics(root, { all: true });
  const daily = all.filter((t) => t.on && isDaily(t));
  const done = (topic, answer, files) => ({ result: 'done', topic, files, close: 'completed', answer });
  const refused = (topic, why) => ({ result: 'refused', topic, files: [], close: 'not planned', answer: `**Not done:** ${why}` });
  const failed = (topic, why) => ({ result: 'failed', topic, files: [], close: 'not planned', answer: `**Not done:** ${why}` });
  const lookOpts = { cfg, client, gate: gateOf, now, log, ...(ctx.look || {}) };
  const write = (p, text) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  const writeJson = (p, v) => write(p, JSON.stringify(v));
  // GitHub minutes of the daily runs (rough, requests.mjs minutesOf). App counts: the topic's memberships in
  // data/apps.json and data/apps-small.json, else its look's apps, else 300.
  let counts = null;
  const membersOf = (t) => {
    if (!counts) {
      counts = {};
      for (const a of Object.values(readApps(root))) for (const k of Object.keys(a?.topics || {})) counts[k] = (counts[k] || 0) + 1;
    }
    return counts[t.id] || Object.keys(readJson(oncePath(t.id), null)?.apps || {}).length || null;
  };
  // the daily runs' minutes with topic t tracked daily (t replaces its old file)
  const planWith = (t, members) => minutesOf([...all.filter((x) => x.id !== t.id), { ...t, on: true, track: 'daily' }], cfg, (x) => (x.id === t.id && members ? members : membersOf(x)));
  const overBudget = (p, t) =>
    `tracking "${md(t.label)}" daily would bring the daily runs to about ${fmt(p.month)} GitHub minutes a month (estimate; this topic about ${fmt(p.per[t.id])} a day), more than the ${fmt(p.budget)} the tracker may use${p.budget === p.free ? ' (the free minutes of the plan)' : ' (config.json "minutesBudget")'}. Stop daily tracking of another topic first (Manage), or keep "${md(t.label)}" as a one-time topic.`;
  const minutesLine = (p, id) =>
    `- GitHub minutes (estimate): this topic about ${fmt(p.per[id])} a day (about ${fmt(p.per[id] * 30)} a month); all daily tracking together about ${fmt(p.month)}${p.free == null ? ' a month (free: the repository is public)' : ` of the ${fmt(p.free)} free minutes a month`}. Requests from the page, like this one, come on top.`;
  const lookLines = (data, topic) => {
    const s = lookSummary(data, { newDays: topic.follow?.newDays ?? 30 });
    const st = data.stat || {};
    const lines = [
      `- Apps in the topic: **${fmt(s.n)}** (${fmt(s.new30)} released in the last 30 days, ${fmt(s.ranked)} in a Top Free chart)`,
    ];
    if (data.looks > 1) lines.push(`- New since the previous look: ${fmt(s.found)}; apps with installs a day from the two looks: ${fmt(s.withDaily)}`);
    if (s.gone) lines.push(`- Not found on Google Play: ${fmt(s.gone)} (their page was not found in any country tried; the page keeps them with their last numbers, marked "not found", and "removed" after 3 looks in a row without them)`);
    const mins = Math.max(1, Math.round(st.ms / 6e4));
    if (st.ms) lines.push(`- The look took ${mins} ${mins === 1 ? 'minute' : 'minutes'} (${fmt(st.req)} Google Play requests${st.cut ? `; cut short by the time limit at the ${st.cut}` : ''}${st.stop ? `; Google Play asked to slow down (${md(st.stop)})` : ''}).`);
    return lines;
  };

  const id0 = req.topic;
  const T = id0 ? all.find((t) => t.id === id0) : null;
  if (req.action !== 'add' && !T) return refused(id0, `there is no topic "${md(id0)}".`);
  const label = T ? md(T.label) : '';

  if (req.action === 'add') {
    if (all.length >= LIMITS.topics) return refused(null, `there are already ${all.length} topics. Remove one first.`);
    const id = slug(req.topic || req.name);
    const same = all.find((t) => t.id === id || String(t.label).toLowerCase() === req.name.toLowerCase());
    if (same) return refused(same.id, `a topic named "${md(same.label)}" already exists (${link(same.id)}).`);
    // 1. The first searches: are they games or apps (requests.mjs wordsOf), which genres the apps with the must words have
    // (rules.genres, chart categories), and a few of Google's suggestions as extra search terms (for a topic of games also
    // those for its words without "game": "arrow" gives "arrow puzzle", "arrows", "arrow out").
    const gate = gateOf({ n: 1, gapMs: ctx.look?.listGapMs ?? 700, pauses: 2, pauseMs: ctx.look?.pauseMs ?? 60e3 });
    const probes = [[req.search[0], 'us'], [req.search[0], 'in'], ...(req.search[1] ? [[req.search[1], 'us']] : [])];
    const rows = [];
    let answered = 0;
    for (const [term, cc] of probes) {
      try {
        rows.push(...(await gate.ask(() => client.search(term, cc, 'en'))));
        answered++;
      } catch {}
    }
    if (!answered) return failed(id, `Google Play did not answer the first search${gate.stop ? ` (${md(gate.stop)}: too many requests)` : ''}. Nothing was changed. Please try again in a few hours.`);
    const sugg = [];
    for (const term of new Set([...(wordsOf(req, rows).games ? [gameBase(req.search[0])] : []), req.search[0].toLowerCase()])) {
      try {
        sugg.push(...(await gate.ask(() => client.suggest(term, 'us', 'en'))));
      } catch {}
    }
    const order = Math.max(0, ...all.map((t) => (Number.isFinite(t.order) ? t.order : 0))) + 1;
    const { topic, n } = makeTopic(req, { id, order, rows, suggestions: sugg, issue: ctx.issue, now });
    if (!n) {
      const words = (topic.made.must || []).map((w) => `"${md(w)}"`).join(', ');
      return refused(id, `the Google Play search for "${md(req.search[0])}" found no app with ${words} in its name. Try other search terms or "must" words.`);
    }
    compile(topic); // throws on a broken rule (never expected: the rules are escaped words)
    // daily: within the GitHub minutes (checked before the look, with the usual 300 apps; nothing is written)
    if (topic.track === 'daily') {
      const p = planWith(topic, null);
      if (p.budget != null && p.month > p.budget) return refused(id, overBudget(p, topic));
    }
    write(topicPath(id), topicText(topic));
    log(`topics/${id}.json written: ${JSON.stringify(topic.find)}`);
    const files = [rel(topicPath(id))];
    // 2. The one-time look
    let data;
    try {
      ({ data } = await runLook({ ...lookOpts, topic, prev: null }));
    } catch (e) {
      if (!(e instanceof LookError)) throw e;
      if (topic.track === 'once') {
        fs.rmSync(topicPath(id), { force: true });
        return failed(id, `Google Play stopped the look: ${md(e.message)}. Nothing was saved. Please try again in a few hours.`);
      }
      return done(
        id,
        [`**Done: "${md(topic.label)}" was added and will be tracked daily.**`, '', `- The first look now was stopped by Google Play (${md(e.message)}), so the page shows the topic from the next daily run (about 03:47 India time).`, `- Open: ${link(id)}`].join('\n'),
        files
      );
    }
    const kept = Object.keys(data.apps || {}).length;
    const mustW = (topic.made.must || []).map((w) => `"${md(w)}"`).join(', ');
    const noneWhy = `the first searches found ${fmt(n)} ${n === 1 ? 'app' : 'apps'} with ${mustW} in the name, but none of them is in the topic after its checks: ${topic.follow.minInstallsOld ? `apps released more than ${topic.follow.newDays} days ago need at least ${fmt(topic.follow.minInstallsOld)} installs, and ` : ''}${topic.rules.games ? 'apps that are not games' : 'games'} or apps whose Play description is about something else are left out.`;
    if (!kept && topic.track === 'once') {
      // an empty one-time topic would only be an empty tab: nothing is saved
      fs.rmSync(topicPath(id), { force: true });
      return refused(id, `${noneWhy} Nothing was saved. Try other search terms or "must" words.`);
    }
    if (!kept) {
      // daily: the topic stays (the daily runs search more terms every day); no empty look
      return done(
        id,
        [
          `**Done: "${md(topic.label)}" was added and will be tracked daily, but its first look found no app yet.**`,
          '',
          `- ${cap(noneWhy)}`,
          `- The daily runs keep looking (from the next one, about 03:47 India time): ${topic.follow.minInstallsOld ? 'new apps of any size' : 'apps that fit'} join. If nothing shows up, change its words in Manage (Edit).`,
          `- Open: ${link(id)}`,
        ].join('\n'),
        files
      );
    }
    writeJson(oncePath(id), data);
    files.push(rel(oncePath(id)));
    const lines = [
      topic.track === 'daily' ? `**Done: "${md(topic.label)}" was added and will be tracked daily.**` : `**Done: "${md(topic.label)}" was added as a one-time topic.**`,
      '',
      ...lookLines(data, topic),
      `- Search terms: ${topic.find.seedTerms.map((s) => `"${md(s)}"`).join(', ')}; ${topic.rules.games ? 'games only, with' : 'apps must have'} ${(topic.made.must || []).map((w) => `"${md(w)}"`).join(', ')} in their name${topic.rules.byId ? ' (or in their app id and description)' : ''}${topic.made.exclude?.length ? `; left out: ${topic.made.exclude.map((w) => `"${md(w)}"`).join(', ')}` : ''}.`,
      topic.track === 'daily'
        ? `- Daily tracking starts with the next daily run (about 03:47 India time); until then the page shows this look.\n${minutesLine(planWith(topic, kept), id)}`
        : '- Not tracked daily. "Refresh" on the page makes a new look; "Track daily" adds it to the daily runs.',
      `- Open: ${link(id)} (the page shows it in a minute or two)`,
    ];
    return done(id, lines.join('\n'), files);
  }

  const id = T.id;
  // a daily topic whose daily runs have begun; without one (also since it was resumed with "Track daily") the page shows its look
  const state = readJson(path.join(root, 'data/topics-state.json'), {})?.[id];
  const runs = isDaily(T) && Boolean(state?.start && !state.off);
  if (req.action === 'edit') {
    const twin = req.name !== undefined && all.find((t) => t.id !== id && String(t.label).toLowerCase() === req.name.toLowerCase());
    if (twin) return refused(id, `a topic named "${md(twin.label)}" already exists (${link(twin.id)}).`);
    const old = readJson(topicPath(id));
    const { topic, changed } = editTopic(old, req, now);
    if (!changed.length) return refused(id, `"${label}" already has these details. Nothing was changed.`);
    compile(topic); // throws on a broken rule (never expected: the words are escaped)
    const is = editOf(topic);
    const q = (ws) => ws.map((w) => `"${md(w)}"`).join(', ');
    const what = topic.rules.games ? 'games' : 'apps';
    const said = {
      name: `- Name: "${md(is.name)}" (it was "${label}").`,
      search: `- Google Play searches: ${q(is.search)}.`,
      must: is.must.length ? `- A title must have one of these words: ${q(is.must)}${is.own && !is.both ? ', or one of the words built into the topic' : ''}.` : '- Title words: only the ones built into the topic.',
      exclude: is.exclude.length ? `- Left out: ${what} with ${q(is.exclude)} in their name.` : `- No typed word leaves ${what} out any more.`,
      min: `- ${cap(what)} released more than ${topic.follow?.newDays ?? 30} days ago: ${is.min ? `from ${fmt(is.min)} installs` : 'of any size'}.`,
    };
    const files = [rel(topicPath(id))];
    const asks = changed.some((k) => k !== 'name');
    const lines = [];
    if (asks && !runs) {
      // its look is what the page shows: a new one with the new details
      let data = null;
      try {
        ({ data } = await runLook({ ...lookOpts, topic, prev: readJson(oncePath(id), null) }));
      } catch (e) {
        if (!(e instanceof LookError)) throw e;
        lines.push(`- The new look was stopped by Google Play (${md(e.message)}): the page keeps the last look. Please press "Refresh" in a few hours.`);
      }
      if (data && !Object.keys(data.apps || {}).length) return refused(id, `Google Play shows no app that fits the new details, so nothing was changed. Try other search words, or other words a title must have.`);
      if (data) {
        writeJson(oncePath(id), data);
        files.push(rel(oncePath(id)));
        lines.push(...lookLines(data, topic));
      }
      if (isDaily(T)) lines.push('- Daily tracking starts with the next daily run (about 03:47 India time).');
    } else if (asks) lines.push(`- ${cap(what)} that no longer fit leave the list now. A check that looks for the new ones starts now too and takes about half an hour; then the page shows them.`);
    write(topicPath(id), topicText(topic));
    log(`topics/${id}.json changed: ${changed.join(', ')}`);
    return { ...done(id, [`**Done: "${md(is.name)}" was changed.**`, '', ...changed.map((k) => said[k]), ...lines, `- Open: ${link(id)}`].join('\n'), files), pass: asks && runs };
  }
  if (req.action === 'refresh') {
    if (isDaily(T) && (!T.on || runs)) return refused(id, `"${label}" is tracked daily: its numbers update by themselves every day.`);
    const prev = readJson(oncePath(id), null);
    let data;
    try {
      ({ data } = await runLook({ ...lookOpts, topic: T, prev }));
    } catch (e) {
      if (!(e instanceof LookError)) throw e;
      return failed(id, `Google Play stopped the look: ${md(e.message)}. The previous look is kept. Please try again in a few hours.`);
    }
    writeJson(oncePath(id), data);
    return done(id, [`**Done: "${label}" was looked at again.**`, '', ...lookLines(data, T), `- Open: ${link(id)} (the page shows it in a minute or two)`].join('\n'), [rel(oncePath(id))]);
  }

  const setTrack = (track) => {
    const text = fs.readFileSync(topicPath(id), 'utf8');
    const out = setTrackText(text, track) ?? topicText({ ...JSON.parse(text), track });
    fs.writeFileSync(topicPath(id), out);
  };
  if (req.action === 'daily-on') {
    if (isDaily(T)) return refused(id, `"${label}" is already tracked daily.`);
    const p = planWith(T, null);
    if (p.budget != null && p.month > p.budget) return refused(id, overBudget(p, T));
    setTrack('daily');
    return done(
      id,
      [
        `**Done: "${label}" will be tracked daily.**`,
        '',
        `- Daily tracking starts with the next daily run (about 03:47 India time); until then the page shows its last look.`,
        minutesLine(p, id),
        `- Open: ${link(id)}`,
      ].join('\n'),
      [rel(topicPath(id))]
    );
  }
  if (req.action === 'daily-off') {
    if (!isDaily(T)) return refused(id, `"${label}" is not tracked daily.`);
    if (T.on && daily.length <= 1) return refused(id, `"${label}" is the only topic tracked daily. Keep at least one daily topic.`);
    const root2 = (f) => path.join(root, f);
    // The page still shows the topic's look (no daily run since it was added or resumed with "Track daily": data/
    // topics-state.json has no start, or "off"): that look stays as it is. Its apps' daily view would be partial
    // (apps of a paused topic are not visited, so they are stale and left out of a freeze).
    if (!runs && fs.existsSync(oncePath(id))) {
      setTrack('once');
      return done(
        id,
        [
          `**Done: "${label}" is no longer tracked daily.**`,
          '',
          `- It had no new daily data yet, so the page keeps its last look (${fmt(Object.keys(readJson(oncePath(id), {}).apps || {}).length)} apps). "Refresh" makes a new look; "Track daily" starts daily tracking again.`,
          `- Open: ${link(id)}`,
        ].join('\n'),
        [rel(topicPath(id))]
      );
    }
    const apps = readApps(root);
    const hist = readJson(root2('data/history.json'), { snaps: [], apps: {} });
    const ticks = readJson(root2('data/ticks.json'), null);
    const frozen = freezeDaily(id, { apps, hist, ticks, at: lastCheck(ticks, hist.snaps.at(-1)) || now });
    const files = [rel(topicPath(id))];
    const n = Object.keys(frozen.apps).length;
    if (n) {
      writeJson(oncePath(id), frozen);
      files.push(rel(oncePath(id)));
    }
    setTrack('once');
    return done(
      id,
      [
        `**Done: "${label}" is no longer tracked daily.**`,
        '',
        n ? `- The page keeps its ${fmt(n)} apps as they are now (frozen). "Refresh" makes a new look; "Track daily" starts daily tracking again.` : '- "Refresh" on the page makes a new look; "Track daily" starts daily tracking again.',
        "- Its apps' history is kept, so daily tracking can resume where it stopped.",
        `- Open: ${link(id)}`,
      ].join('\n'),
      files
    );
  }
  if (req.action === 'remove') {
    if (all.length <= 1) return refused(id, `"${label}" is the only topic.`);
    if (isDaily(T) && T.on && daily.length <= 1) return refused(id, `"${label}" is the only topic tracked daily. Keep at least one daily topic.`);
    const files = [rel(topicPath(id))];
    fs.rmSync(topicPath(id), { force: true });
    if (fs.existsSync(oncePath(id))) {
      fs.rmSync(oncePath(id), { force: true });
      files.push(rel(oncePath(id)));
    }
    return done(id, [`**Done: "${label}" was removed.**`, '', isDaily(T) ? '- Its apps leave the daily runs from the next daily run.' : '- Its look was deleted.'].join('\n'), files);
  }
  return refused(id, `unknown action.`);
}

// The result for the page (requests.json, scripts/reqlog.mjs): { ref, issue, a, id, result, why, at }. why = the
// answer's first line as plain text (names and terms are limited to safe characters; the page escapes it anyway).
export function logEntry(p, r, at = Date.now()) {
  const plain = (s) =>
    String(s ?? '')
      .split('\n')[0]
      .replace(/^\*\*Not done:\*\*\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/\\(.)/g, '$1')
      .trim();
  const why = plain(r.answer);
  return {
    ref: p?.ref || p?.req?.ref || null,
    issue: p?.issue ?? null,
    a: p?.req?.action || null,
    id: r.topic || p?.req?.topic || null,
    result: r.result,
    why: why.length > 400 ? why.slice(0, 397) + '...' : why,
    at,
  };
}

// ---- Command line (the workflow)

async function main() {
  const env = process.env;
  const answerFile = env.ANSWER_FILE || path.join(env.RUNNER_TEMP || ROOT0, 'tracker-answer.md');
  const logFile = env.REQ_LOG_FILE || path.join(path.dirname(answerFile), 'tracker-request.json');
  let p = null;
  const output = (k, v) => {
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${k}=${String(v ?? '').replace(/[\r\n]/g, ' ')}\n`);
  };
  const finish = (r) => {
    fs.writeFileSync(answerFile, r.answer + '\n');
    output('result', r.result);
    output('topic', r.topic || '');
    output('files', (r.files || []).join(' '));
    output('close', r.close);
    output('pass', r.pass ? 'true' : 'false');
    console.log(`${r.result}: ${r.answer}`);
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, r.answer + '\n');
    fs.writeFileSync(logFile, JSON.stringify(logEntry(p, r)));
  };
  p = requestOf(env);
  if (!p.ok) return finish({ result: 'refused', topic: null, files: [], close: 'not planned', answer: `**Not done:** ${p.why}` });
  console.log(`Request: ${JSON.stringify(p.req)}${p.issue != null ? ` (issue #${p.issue})` : ''}`);
  const look = {};
  if (env.LOOK_MAX_MINUTES) look.maxMinutes = Number(env.LOOK_MAX_MINUTES);
  if (env.LOOK_PAGES) look.pagesCap = Number(env.LOOK_PAGES);
  const r = await runRequest(p.req, { root: ROOT0, issue: p.issue, log: (s) => console.log(s), look });
  finish(r);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e?.stack || e);
    process.exit(1);
  });
}

