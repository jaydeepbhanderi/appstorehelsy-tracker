// One look at a topic, on request (scripts/request.mjs): what the daily run does for a topic, once.
// 1. The topic's searches (seed terms in countries.search, its rank term in every chart country for the search ranks,
//    local-language and modifier terms), about 250 apps each; many searches and apps go in one request (scripts/batch.mjs).
// 2. The Top Free charts of its chart categories in countries.charts (country ranks), then Google Play's new-apps and
//    movers charts (brand-new and rising apps; scripts/discover.mjs listJobs).
// 3. Title check (topics.mjs prefilter) of every row, then the app page of the candidates and of the apps the last
//    look found (at most pagesCap: the last look's apps biggest first, then new-apps-chart finds, then the biggest
//    other finds; at least 100 places for new finds), judged with topics.mjs classify and the topic's follow rule.
// 4. The names of the apps found as searches (at most titlesCap, new and big apps first), and the pages of what they bring;
//    then the names of the apps that this brought, and so on; then the biggest names in more countries (config countries.titles).
// 5. scripts/once.mjs mergeLook -> the topic's data/once file.
// Pacing as the daily run (makeGate): "too many requests" pauses (1, 2 minutes) and slows down, then stops. A look
// that Google blocked before it had usable data throws a LookError (nothing is written). Time limit: maxMinutes.
import { batchClient } from './batch.mjs';
import { bucketNum, busy, byCountry, failRun, farIcon, firstDate, isNotFound, isoDate, listJobs, makeGate, noteName, pageElsewhere, prepTopics, releaseDates, searchJobs, searchYear, statusOf, titleAsked, titleJobs, titleVia, topCharts, viaCountry } from './discover.mjs';
import { tooManyMissing } from './gone.mjs';
import { mergeLook } from './once.mjs';
import { classify, followOk, isDaily, prefilter } from './topics.mjs';

export class LookError extends Error {}
const MORE = 600; // names asked in more countries before the names of what they brought

// o: { topic (topic file), cfg, prev (data/once file or null), client and gate (batch.mjs batchClient; a client without a gate
//      is asked through makeGate), now, maxMinutes = 20, pagesCap = 12000, titlesCap (a one-time topic 4000, a daily one 2000: its passes go on), log,
//      listGapMs = 700, pageGapMs = 700, pauseMs = 60000 (tests: shorter) }.
// Returns { data (new data/once file), stat }.
export async function runLook(o) {
  const { topic, cfg, prev = null, maxMinutes = 20, pagesCap = 12000, titlesCap = isDaily(o.topic) ? 2000 : 4000, listGapMs = 700, pageGapMs = 700, pauseMs = 60e3 } = o;
  const log = o.log || (() => {});
  const { client, gate: gateOf } = o.client ? { client: o.client, gate: o.gate || makeGate } : batchClient();
  const now = o.now ?? Date.now();
  const t0 = Date.now();
  const M = 60e3;
  const end = t0 + maxMinutes * M;
  // lists get the first half of the time (searches leave the charts at least a quarter), app pages until 2 minutes
  // before the end (the titles as searches start only in the first 70%)
  const listUntil = t0 + 0.5 * maxMinutes * M;
  const searchUntil = t0 + 0.3 * maxMinutes * M;
  const pagesUntil = end - Math.min(2, 0.1 * maxMinutes) * M;
  const titlesUntil = t0 + 0.7 * maxMinutes * M;
  const tp = prepTopics([topic], cfg)[0];
  const C = cfg.countries || {};
  const RANK_TOP = cfg.rankTop || 30;
  const stat = { at: now, lists: {}, pages: 0, pageFail: 0, cands: 0, capped: 0, members: 0, dropped: 0, gone: 0, stop: null, cut: null };
  const L = (k) => (stat.lists[k] ||= { req: 0, ok: 0, fail: 0, rows: 0 });
  const rowsAll = []; // [row, via, from a search of the topic]
  const searchRank = {}; // appId -> { cc: position in the rank-term search (top rankTop) }
  const coreRank = {}; // appId -> best position in the core searches
  const chartRank = {}; // appId -> { cc: { c, p } } best Top Free position per country

  // ---- 1. Searches
  const sGate = gateOf({ n: 1, gapMs: listGapMs, pauses: 2, pauseMs });
  // (not those in all the other countries, kind wide: few of a look's searches share a request there)
  const sJobs = byCountry(searchJobs(topic, cfg, { sug: [], year: searchYear(now), rotate: 1 }).filter((j) => j.kind !== 'wide'));
  await sGate.each(
    sJobs,
    async (j) => {
      const s = L('search');
      s.req++;
      let rows;
      try {
        rows = await sGate.ask(() => client.search(j.term, j.cc, j.lang));
      } catch {
        s.fail++;
        return;
      }
      s.ok++;
      s.rows += rows.length;
      rows.forEach((r, i) => {
        if (j.rank && i < RANK_TOP) (searchRank[r.appId] ||= {})[j.cc] = i + 1;
        if (j.core && !(coreRank[r.appId] <= i + 1)) coreRank[r.appId] = i + 1;
        rowsAll.push([r, ['search', j.cc, j.term, i + 1], true]);
      });
    },
    searchUntil,
  );
  log(`Searches: ${L('search').ok} of ${sJobs.length} answered${sGate.stop ? ` (stopped: ${sGate.stop})` : ''}.`);
  if (!L('search').ok || !L('search').rows) {
    throw new LookError(`Google Play did not answer the searches${sGate.stop ? ` (${sGate.stop}, "too many requests")` : ''}`);
  }
  if (L('search').ok < sJobs.length) stat.cut = sGate.stop ? null : 'searches';
  stat.stop = sGate.stop;

  // ---- 2. Top Free charts (country ranks), then new-apps and movers charts
  const topJobs = topCharts([topic], cfg);
  const cJobs = [...topJobs, ...listJobs([topic], cfg, { charts: true, searches: false })];
  const cGate = gateOf({ n: 1, gapMs: listGapMs, pauses: 2, pauseMs });
  const chartFail = [];
  const tried = new Set();
  await cGate.each(
    cJobs,
    async (j) => {
      tried.add(j);
      const s = L(j.kind);
      s.req++;
      let list;
      try {
        list = await cGate.ask(() => client.chart(j.coll, j.cat, j.cc, cfg.chartNum || 200));
      } catch {
        s.fail++;
        if (j.kind === 'top') chartFail.push(`${j.cc}|${j.cat}`);
        return;
      }
      s.ok++;
      s.rows += list.length;
      list.forEach((x, i) => {
        rowsAll.push([x, [j.kind, j.cc, j.cat, i + 1], j.own.length > 0]);
        if (j.kind !== 'top') return;
        const cr = (chartRank[x.appId] ||= {});
        if (!cr[j.cc] || cr[j.cc].p > i + 1) cr[j.cc] = { c: j.cat, p: i + 1 };
      });
    },
    Math.max(listUntil, Date.now() + 0.2 * maxMinutes * M),
  );
  // charts never asked (time limit or stop): like failed ones, so an app does not look like it left the chart
  for (const j of topJobs) if (!tried.has(j)) chartFail.push(`${j.cc}|${j.cat}`);
  if (tried.size < cJobs.length) stat.cut ||= cGate.stop ? null : 'charts';
  stat.stop ||= cGate.stop;
  log(`Charts: ${cJobs.length} asked, ${['top', 'newchart', 'movers'].map((k) => `${k} ${stat.lists[k]?.ok ?? 0}/${stat.lists[k]?.req ?? 0}`).join(', ')}${cGate.stop ? ` (stopped: ${cGate.stop})` : ''}.`);

  // ---- 3. Candidates (title check), then app pages
  const cands = new Map(); // appId -> { row, via, nc: seen in a new-apps chart, names: discover.mjs noteName }
  const passes = new Map(); // app, category, title -> does its title pass
  const note = (r, via, own) => {
    if (!r?.appId) return;
    const c = cands.get(r.appId);
    if (c) {
      if (via[0] === 'newchart') c.nc = true;
      noteName(c, r, via);
      return;
    }
    // genre names of a non-English page are translated: the app page (English) checks the genre. The topic's own searches: also
    // apps whose title says nothing, for a topic with rules.about (discover.mjs rowTopics)
    const genre = (r.lang || 'en') === 'en' ? r.genre : null;
    const mine = Boolean(own && r.genre);
    const key = `${r.appId}|${genre || ''}|${mine}|${r.title}`;
    if (!passes.has(key)) passes.set(key, prefilter(r.title, genre, tp.T, { appId: r.appId, coreRank: coreRank[r.appId], own: mine }));
    if (!passes.get(key)) return;
    cands.set(r.appId, { row: r, via, nc: via[0] === 'newchart', todo: new Set([tp.id]) });
    noteName(cands.get(r.appId), r, via);
  };
  for (const [r, via, own] of rowsAll) note(r, via, own);
  rowsAll.length = 0;
  const old = prev?.apps || {};
  const lastCount = (id) => old[id]?.c?.at(-1)?.[1] || 0;
  const memIds = Object.keys(old).sort((a, b) => lastCount(b) - lastCount(a) || (a < b ? -1 : 1));
  const newIds = [...cands.keys()]
    .filter((id) => !old[id])
    .sort((a, b) => cands.get(b).nc - cands.get(a).nc || bucketNum(cands.get(b).row.installs) - bucketNum(cands.get(a).row.installs));
  const newSlots = Math.min(newIds.length, Math.max(100, pagesCap - memIds.length));
  const ids = [...memIds.slice(0, Math.max(0, pagesCap - newSlots)), ...newIds.slice(0, newSlots)];
  stat.cands = cands.size;
  stat.capped = memIds.length + newIds.length - ids.length;

  const pGate = gateOf({ n: 2, gapMs: pageGapMs, pauses: 2, pauseMs });
  const members = {};
  const dropped = [];
  const gone = [];
  let pageStop = null;
  // (one failed request can stand for 100 apps: discover.mjs failRun counts it once)
  const busyRun = failRun();
  const pageRun = failRun();
  const visited = new Set();
  // One app's page: its record in this look, when it fits the topic
  const takePage = (id, d, cc) => {
    const was = old[id];
    const via = cands.get(id)?.via || was?.via || [];
    const rel = firstDate(isoDate(d.released), was?.rel);
    const v = classify({ ...d, appId: id }, tp.T, { coreRank: coreRank[id], member: Boolean(was) });
    if (!v.keep || !followOk({ rel, inst: d.maxInstalls }, tp.follow, now)) {
      dropped.push(id);
      return;
    }
    members[id] = {
      t: d.title,
      dev: d.developer ?? null,
      devId: d.developerId ?? null,
      genre: d.genre || '',
      rel,
      upd: d.updated || null,
      score: d.score ? +d.score.toFixed(2) : null,
      ratings: d.ratings || 0,
      cc,
      // true = the page says so, false = not stated (as the daily run)
      ...(typeof d.offersIAP === 'boolean' ? { iap: Boolean(d.offersIAP) } : {}),
      ...(typeof d.adSupported === 'boolean' ? { ads: Boolean(d.adSupported) } : {}),
      inst: Number.isFinite(d.maxInstalls) ? d.maxInstalls : null,
      readAt: Date.now(),
      via,
      why: v.why,
      fl: v.fl || [],
      icon: farIcon(d.icon) || old[id]?.icon || null,
    };
  };
  const dateCcs = C.dates || [];
  const readPages = async (list) => {
    const undated = []; // fits the topic, but its page shows no release date: asked for in other countries (discover.mjs releaseDates)
    await pGate.each(
      list,
      async (id) => {
        if (pageStop) return;
        visited.add(id);
        const c = cands.get(id);
        const was = old[id];
        const via = c?.via || was?.via || [];
        const tries = [...new Set([was?.cc, 'us', viaCountry(via), ...Object.keys(chartRank[id] || {}), ...Object.keys(searchRank[id] || {}), 'in'].filter(Boolean))].slice(0, 5);
        let d = null;
        let cc = null;
        let err = null;
        for (const x of tries) {
          try {
            d = await pGate.ask(() => client.app(id, x));
            cc = x;
            break;
          } catch (e) {
            err = e;
            if (!isNotFound(e)) break;
          }
        }
        if (!d) {
          stat.pageFail++;
          if (pGate.stop) pageStop ||= pGate.stop;
          else if (busy(err)) {
            if (busyRun.fail(err) >= 5) pageStop ||= `HTTP ${statusOf(err) || '429/503'}`;
          } else if (isNotFound(err)) {
            if (was) gone.push(id);
          } else if (pageRun.fail(err) >= 20) pageStop ||= '20 requests for app pages in a row failed';
          return;
        }
        pageRun.ok();
        stat.pages++;
        const fits = (x) => classify({ ...x, appId: id }, tp.T, { coreRank: coreRank[id], member: Boolean(was) }).keep;
        const other = was || fits(d) ? null : await pageElsewhere(c, id, d, cc, { topics: [tp], ask: (x) => pGate.ask(() => client.app(id, x)), fits });
        if (other) [d, cc] = other;
        if (!isoDate(d.released) && !was?.rel && dateCcs.length && fits(d)) undated.push([id, d, cc]);
        else takePage(id, d, cc);
      },
      pagesUntil,
    );
    if (!undated.length) return;
    const also = (id) => viaCountry(cands.get(id)?.via || old[id]?.via);
    const dates = await releaseDates(undated.map((x) => x[0]), { client, gate: pGate, countries: dateCcs, also, until: pagesUntil });
    for (const [id, d, cc] of undated) {
      try {
        takePage(id, { ...d, released: dates.get(id).rel }, cc);
      } catch {} // (one odd page never stops a look: pGate.each does the same)
    }
  };
  await readPages(ids);
  if (visited.size < ids.length) stat.cut ||= pageStop || pGate.stop ? null : 'app pages';

  // ---- 4. The names of the apps found as searches: Google Play answers with the apps most like each. Then the names of the
  // apps that came in this way, until no more come; then the same names in more countries, the biggest first (discover.mjs
  // titleJobs), MORE at a time, and the names of what those bring.
  const asked = new Set(sJobs.map((j) => `${j.term.toLowerCase()}|${j.cc}|${j.lang}`));
  const tGate = gateOf({ n: 1, gapMs: listGapMs, pauses: 1, pauseMs });
  const marks = {}; // app -> the marks of its name's searches (also of one that was a search already, or that failed)
  let titled = 0;
  while (titled < titlesCap && !pageStop && !pGate.stop && !tGate.stop && Date.now() < titlesUntil) {
    const mine = Object.fromEntries(Object.entries(members).map(([id, m]) => [id, { t: m.t, rel: m.rel, cc: m.cc, topics: { [topic.id]: {} }, ...marks[id] }]));
    const due = titleJobs(mine, [topic], now, { max: titlesCap - titled, inst: (id) => members[id].inst || 0, more: C.titles, pace: C.titlePace });
    if (!due.length) break;
    const first = due.filter((j) => j.nth == null);
    const tJobs = byCountry(
      (first.length ? first : due.slice(0, MORE)).filter((j) => {
        const k = `${j.term.toLowerCase()}|${j.cc}|${j.lang}`;
        marks[j.of] ||= {};
        titleAsked(marks, j, now);
        return !asked.has(k) && asked.add(k);
      }),
    );
    if (!tJobs.length) continue;
    titled += tJobs.length;
    const had = new Set(cands.keys()), ok0 = L('title').ok;
    await tGate.each(
      tJobs,
      async (j) => {
        const s = L('title');
        s.req++;
        let rows;
        try {
          rows = await tGate.ask(() => client.search(j.term, j.cc, j.lang));
        } catch {
          s.fail++;
          return;
        }
        s.ok++;
        s.rows += rows.length;
        for (const r of rows) note(r, titleVia(j), true);
      },
      titlesUntil,
    );
    const more = [...cands.keys()].filter((id) => !had.has(id) && !old[id] && !visited.has(id)).slice(0, Math.max(0, pagesCap - ids.length));
    stat.cands = cands.size;
    const n0 = Object.keys(members).length;
    await readPages(more);
    ids.push(...more);
    log(`Titles as searches: ${L('title').ok - ok0} of ${tJobs.length} answered, ${more.length} more candidates, ${Object.keys(members).length - n0} more in the topic.`);
    stat.titleReq = tGate.req;
  }
  stat.stop ||= pageStop || pGate.stop;
  stat.dropped = dropped.length;
  // Google answered "not found" for very many apps at once (an outage, a changed page): no app counts as missing in
  // this look (as the daily runs, scripts/gone.mjs tooManyMissing)
  if (gone.length && tooManyMissing(gone.length, stat.pages)) {
    stat.missSkipped = gone.length;
    log(`"Not found" for ${gone.length} app pages (${stat.pages} answered): not counted as missing in this look.`);
    gone.length = 0;
  }
  stat.gone = gone.length;
  log(`App pages: ${stat.pages} read, ${stat.pageFail} failed, ${Object.keys(members).length} in the topic${pageStop ? ` (stopped: ${pageStop})` : ''}.`);
  if (ids.length && (!stat.pages || stat.pageFail > stat.pages)) {
    throw new LookError(`most app pages failed${pageStop || pGate.stop ? ` (${pageStop || pGate.stop})` : ''}`);
  }

  // ---- 5. The merge: ranks of this look's members and of the last look's apps (those this look did not read keep their record, with
  // this look's ranks)
  const keepRank = (src) => Object.fromEntries(Object.keys({ ...members, ...old }).filter((id) => src[id]).map((id) => [id, src[id]]));
  const look = { at: now, apps: members, dropped, gone, ranks: keepRank(chartRank), sr: keepRank(searchRank), chartFail, stat };
  const data = mergeLook(prev, look, { id: topic.id, follow: tp.follow });
  stat.members = Object.keys(data.apps).length;
  stat.req = sGate.req + cGate.req + pGate.req + (stat.titleReq || 0);
  stat.ms = Date.now() - t0;
  return { data, stat };
}
