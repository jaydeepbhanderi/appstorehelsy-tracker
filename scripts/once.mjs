// One-time looks (pure parts). A "once" topic (topics/<id>.json "track": "once") is never in the daily crawling: it is
// looked at only on request (scripts/request.mjs, .github/workflows/topic.yml; the look itself: scripts/look.mjs).
// A new daily topic gets one look too, so its page has data before its first daily run.
// Its data, written only by topic requests (so they never edit the files the daily run commits):
//   data/once/<id>.json { v: 1, id, looks: number of looks, lookAt: ms of the latest look, prevLookAt: ms or null,
//     first: ms of the first look, from: 'look' | 'daily' (a daily topic's view frozen when it stopped daily),
//     stat: the latest look's numbers, chartFail: ["cc|CATEGORY", ...] charts that failed in the latest look,
//     apps: { appId: record } }
//   record: { t, dev, devId, genre, rel, upd (ms), score, ratings, cc, icon, iap?, ads?,
//     fd: the look that first found it (ms), via, base (found by the first look, or an older app), why, fl,
//     ranks: { cc: { c: category, p: position } }, pr: the previous look's ranks, sr: { cc: search position },
//     c: [[time, exact installs], ...] the last 2 looks' counts, sp: installs a day at each look with a new Google
//     count update (at most 30), spAt: time of that update, gone: { at, sure } when Google Play no longer showed the
//     app (its page "not found" in every country a look tried; kept with its last numbers, scripts/gone.mjs; sure after
//     MISS_RUNS looks in a row that read its page again and missed it, at least 12 hours apart: miss, missT) }
// scripts/build.mjs turns it into site/t/<id>.json with the same per-app fields as a daily topic (entriesOf).
import { goneOf, MISS_RUNS, RUN_GAP } from './gone.mjs';
import { dailyNow } from './series.mjs';
import { dailyOf, newTicks, observe } from './ticks.mjs';

export const DAY = 864e5;
const SPARK_MAX = 30;

// ---- History helpers (shared with scripts/build.mjs)

// [[snapshot time, total installs], ...] of one app from data/history.json
export function pointsOf(hist, id) {
  const arr = hist?.apps?.[id] || [];
  const out = [];
  arr.forEach((v, i) => {
    if (v != null && hist.snaps[i] != null) out.push([hist.snaps[i], v]);
  });
  return out;
}
// Installs per day for each step between snapshots that are 0.8 to 2 days apart (gaps are skipped). Google updates
// each count about once a day, so a shorter step can hold a full day of installs or none (e.g. 07:27 -> 22:17).
export function dailyRates(pts) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const span = (pts[i][0] - pts[i - 1][0]) / DAY;
    if (span >= 0.8 && span <= 2) out.push({ t: pts[i][0], v: Math.max(0, Math.round((pts[i][1] - pts[i - 1][1]) / span)) });
  }
  return out;
}
// Spread of the daily values (null under 7 values), as on daily topics.
export function cvOf(vals) {
  if (vals.length < 7) return null;
  const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((s, x) => s + (x - mean) ** 2, 0) / vals.length);
  return mean > 0 ? +(sd / mean).toFixed(2) : null;
}

// ---- Counts of the looks

// Observations [[t, count], ...] -> data/ticks.json rows of one app (scripts/ticks.mjs)
export function rowsOf(c) {
  const tk = newTicks();
  for (const [t, v] of [...(c || [])].sort((a, b) => a[0] - b[0])) observe(tk, 'x', t, v);
  return tk.apps.x || [];
}
// ticks rows -> observations that give the same rows back (first and last check of each count)
export function obsOfRows(rows) {
  const out = [];
  for (const [a, v, b] of rows || []) {
    out.push([a, v]);
    if (b !== a) out.push([b, v]);
  }
  return out;
}
// Installs a day between the last two looks: { d1, at, first } or null (as ticks.mjs dailyOf). Google updates an app's
// count about once a day, so looks less than a day apart hold one update or none: a change then counts as one day
// (first: true, "from a single update"); no change in under 2.5 days says nothing (null), in 2.5 days or more: 0.
// at = time of Google's update (between the looks, at most 12 hours before the later one), null for 0.
// c: [[time, count], ...] (the last two are used); now: the latest look (an app it did not read: null).
export function lookDaily(c, now) {
  const obs = [...(c || [])].sort((a, b) => a[0] - b[0]);
  if (obs.length < 2) return null;
  const [p, q] = obs.slice(-2);
  if (now - q[0] > DAY) return null;
  const days = (q[0] - p[0]) / DAY;
  if (!(days > 0)) return null;
  const add = q[1] - p[1];
  if (add === 0) return days >= 2.5 ? { d1: 0, at: null, first: false } : null;
  return { d1: Math.max(0, Math.round(add / Math.max(1, days))), at: Math.round(Math.max((p[0] + q[0]) / 2, q[0] - DAY / 2)), first: days < 1 };
}
// Daily installs of a look's record at the look time; a daily topic's frozen view (from: 'daily', counts of the daily
// runs) keeps the daily runs' rule (series.mjs dailyNow) until its first new look.
export const dailyOfRec = (rec, at, frozen = false) => (frozen ? dailyNow(rowsOf(rec.c), at) : lookDaily(rec.c, at));

// ---- One look merged into the topic's data

// look: { at: look time (ms), apps: { appId: { page fields, inst, readAt, via, why, fl } } (members judged now),
//   dropped: [appIds judged out of the topic now], gone: [appIds no longer on Google Play], ranks: { appId: { cc:
//   { c, p } } }, sr: { appId: { cc: p } }, chartFail: [...], stat }
// prev: the topic's data/once file or null. follow: the topic's follow settings (newDays, forgetRemovedAfterDays).
// Members of prev that this look did not judge (time or page limit) keep their record, with this look's ranks.
// Members of prev whose page was "not found" now (look.gone) stay with their last record and gone: { at: this look
// (or when an earlier look first missed it), sure }, until forgetRemovedAfterDays (365) after that. sure = the app was
// missing in MISS_RUNS (3) looks in a row that read its page (looks less than 12 hours apart count once; a look that did
// not read it changes nothing), as the daily runs confirm a removal (scripts/gone.mjs). Found again, they are normal
// members again.
export function mergeLook(prev, look, { id, follow = {} } = {}) {
  const first = !prev?.looks;
  const at = look.at;
  const apps = {};
  const failed = new Set(look.chartFail || []);
  const ranksOf = (appId, old) => {
    const r = { ...(look.ranks?.[appId] || {}) };
    // a chart that failed now says nothing: the app keeps its rank there from the previous look
    for (const [cc, x] of Object.entries(old?.ranks || {})) if (!r[cc] && failed.has(`${cc}|${x.c}`)) r[cc] = x;
    return r;
  };
  const newDays = follow.newDays ?? 30;
  for (const [appId, a] of Object.entries(look.apps || {})) {
    const old = prev?.apps?.[appId];
    const relT = Date.parse(a.rel || '');
    const isNew = !Number.isNaN(relT) && at - relT <= newDays * DAY;
    const rec = {
      t: a.t,
      dev: a.dev ?? null,
      devId: a.devId ?? null,
      genre: a.genre || '',
      rel: a.rel || old?.rel || null,
      upd: a.upd || old?.upd || null,
      score: a.score ?? null,
      ratings: a.ratings || 0,
      cc: a.cc || old?.cc || null,
      icon: a.icon ?? old?.icon ?? null,
      ...(typeof a.iap === 'boolean' ? { iap: a.iap } : {}),
      ...(typeof a.ads === 'boolean' ? { ads: a.ads } : {}),
      fd: old?.fd ?? at,
      via: old?.via ?? a.via ?? [],
      // found by the first look, or an older app a later look just reached: not "found since the last look"
      base: old ? Boolean(old.base) : first || !isNew,
      why: a.why || '',
      fl: a.fl || [],
      ranks: ranksOf(appId, old),
      pr: old?.ranks || {},
      sr: look.sr?.[appId] || {},
      // (0: nobody has installed it yet; one without a release date is not out yet)
      c: [...(old?.c || []).slice(-1), ...(a.inst > 0 || (a.inst === 0 && (a.rel || old?.rel)) ? [[a.readAt ?? at, a.inst]] : [])].slice(-2),
      sp: old?.sp || [],
      spAt: old?.spAt ?? null,
    };
    if (!rec.c.length) continue; // no count at all: nothing to show
    const td = dailyOfRec(rec, at);
    if (td && td.at != null && td.at !== rec.spAt) {
      rec.sp = [...rec.sp, td.d1].slice(-SPARK_MAX);
      rec.spAt = td.at;
    }
    apps[appId] = rec;
  }
  const dropped = new Set(look.dropped || []);
  const missing = new Set(look.gone || []);
  const forgetMs = (follow.forgetRemovedAfterDays ?? 365) * DAY;
  for (const [appId, old] of Object.entries(prev?.apps || {})) {
    if (apps[appId] || dropped.has(appId)) continue;
    if (missing.has(appId) || old.gone) {
      // not on Google Play (now or since an earlier look, not read again now): its last record, marked gone
      const g = Number.isFinite(old.gone?.at) ? old.gone : { at, sure: false };
      if (at - g.at > forgetMs) continue;
      let miss = Number.isFinite(old.miss) ? old.miss : old.gone ? 1 : 0;
      let missT = Number.isFinite(old.missT) ? old.missT : old.gone ? g.at : null;
      if (missing.has(appId) && !(missT != null && at - missT < RUN_GAP)) {
        miss++;
        missT = at;
      }
      apps[appId] = { ...old, gone: { at: g.at, sure: g.sure === true || miss >= MISS_RUNS }, miss, missT };
      continue;
    }
    apps[appId] = { ...old, ranks: ranksOf(appId, old), pr: old.ranks || {}, sr: look.sr?.[appId] || old.sr || {} };
  }
  return {
    v: 1,
    id: id ?? prev?.id,
    looks: (prev?.looks || 0) + 1,
    lookAt: at,
    prevLookAt: prev?.lookAt ?? null,
    first: prev?.first ?? at,
    from: 'look',
    stat: look.stat || null,
    chartFail: look.chartFail || [],
    apps,
  };
}

// ---- A daily topic's current view, frozen as its look (request "Stop daily")

// apps, hist, ticks: data/apps.json, data/history.json, data/ticks.json; at: time of the latest count check.
export function freezeDaily(id, { apps, hist, ticks, at }) {
  const out = {};
  for (const [appId, a] of Object.entries(apps || {})) {
    const m = a.topics?.[id];
    // apps Google Play no longer shows stay, marked gone (scripts/gone.mjs)
    const gone = goneOf(a);
    if (!m || (a.stale && !gone)) continue;
    const pts = pointsOf(hist, appId);
    let c = obsOfRows(ticks?.apps?.[appId]);
    if (!c.length && pts.length) c = [pts.at(-1)];
    if (!c.length && a.inst0) c = [[a.inst0At || at, a.inst0]];
    if (!c.length && !gone && a.rel) c = [[at, 0]]; // nobody has installed it yet (build.mjs shows it with 0)
    if (!c.length) continue;
    const td = dailyOf(rowsOf(c), at, true);
    out[appId] = {
      t: a.t,
      dev: a.dev ?? null,
      devId: a.devId ?? null,
      genre: a.genre || '',
      rel: a.rel || null,
      upd: a.upd || null,
      score: a.score ?? null,
      ratings: a.ratings || 0,
      cc: a.cc || null,
      icon: a.icon || null,
      ...(typeof a.iap === 'boolean' ? { iap: a.iap } : {}),
      ...(typeof a.ads === 'boolean' ? { ads: a.ads } : {}),
      fd: Number.isFinite(m.fd) ? m.fd : at,
      via: Array.isArray(m.via) ? m.via : [],
      base: Boolean(m.base),
      why: m.why || '',
      fl: Array.isArray(m.fl) ? m.fl : [],
      ranks: a.ranks || {},
      pr: {},
      sr: a.sr?.[id] || {},
      c,
      sp: dailyRates(pts).slice(-SPARK_MAX).map((r) => r.v),
      spAt: td?.at ?? null,
      ...(gone ? { gone } : {}),
    };
  }
  return { v: 1, id, looks: 1, lookAt: at, prevLookAt: null, first: at, from: 'daily', stat: { from: 'daily' }, chartFail: [], apps: out };
}

// ---- site/t/<id>.json rows of a look (same fields as a daily topic's rows)

// data: data/once file; o: { rankTop }. Returns [{ e: per-app numbers (as build.mjs), rec }].
export function entriesOf(data, { rankTop = 30 } = {}) {
  const at = data.lookAt;
  const rows = [];
  for (const [id, r] of Object.entries(data.apps || {})) {
    const c = [...(r.c || [])].sort((a, b) => a[0] - b[0]);
    if (!c.length) continue;
    const inst = c.at(-1)[1];
    const relT = r.rel ? Date.parse(r.rel) : NaN;
    const age = Number.isNaN(relT) ? null : Math.max(0, Math.floor((at - relT) / DAY));
    const updDays = r.upd ? Math.max(0, Math.floor((at - r.upd) / DAY)) : null;
    const relOk = age != null && !(updDays != null && updDays > age + 1) && !((r.ratings || 0) > 100000 && age < 60);
    // no longer on Google Play: its last known numbers, no daily number and no chart ranks
    const gone = r.gone && Number.isFinite(r.gone.at) ? { at: r.gone.at, sure: Boolean(r.gone.sure) } : null;
    // installs a day only from two looks with Google's count update between them (or the frozen daily counts)
    const td = c.length >= 2 ? dailyOfRec(r, gone ? c.at(-1)[0] : at, data.from === 'daily') : null;
    const d1 = td && !gone ? td.d1 : null;
    const spark = Array.isArray(r.sp) ? r.sp.slice(-SPARK_MAX) : [];
    const mv = {};
    // rank moves since the previous look, as the daily topics show them: only over half a day or more
    const span = data.prevLookAt != null ? (at - data.prevLookAt) / DAY : null;
    const days = span != null && span >= 0.5 ? Math.round(span) : null;
    if (days != null && !gone) for (const [cc, x] of Object.entries(r.ranks || {})) if (r.pr?.[cc] && r.pr[cc].c === x.c) mv[cc] = [r.pr[cc].p, days];
    const e = {
      id,
      t: r.t,
      dev: r.dev,
      genre: r.genre || '',
      icon: r.icon || null,
      rel: r.rel || null,
      age,
      relOk,
      h: c.length,
      fs: new Date(r.fd ?? at).toISOString().slice(0, 10),
      inst,
      d1,
      da: gone ? null : td?.at ?? null,
      df: !gone && td?.first ? 1 : undefined,
      d7: null,
      d30: null,
      g7: null,
      // (a gone app: as at its last count)
      est: (gone ? td?.d1 : d1) == null && relOk ? Math.round(inst / Math.max(1, age)) : null,
      cv: cvOf(spark),
      spark,
      ranks: gone ? {} : r.ranks || {},
      mv,
      score: r.score ?? null,
      ratings: r.ratings || 0,
      upd: updDays,
      ud: r.upd ? new Date(r.upd).toISOString().slice(0, 10) : null,
      ...(typeof r.iap === 'boolean' ? { iap: r.iap } : {}),
      ...(typeof r.ads === 'boolean' ? { ads: r.ads } : {}),
      ...(gone ? { gone } : {}),
    };
    rows.push({ e, rec: r, sr: Object.fromEntries(Object.entries(r.sr || {}).filter(([, p]) => p <= rankTop)) });
  }
  return rows;
}

// Small numbers of a look for the answer on the issue: { n, new30, found (since the previous look), ranked }.
export function lookSummary(data, { newDays = 30 } = {}) {
  const A = Object.values(data?.apps || {});
  const at = data?.lookAt ?? Date.now();
  const isNew = (a) => {
    const t = Date.parse(a.rel || '');
    return !Number.isNaN(t) && Math.floor(Math.max(0, at - t) / DAY) <= newDays; // whole days, as the page counts
  };
  const live = A.filter((a) => !a.gone);
  return {
    n: A.length,
    new30: live.filter(isNew).length,
    found: live.filter((a) => !a.base && a.fd === at).length,
    ranked: live.filter((a) => Object.keys(a.ranks || {}).length).length,
    withDaily: live.filter((a) => (a.c || []).length >= 2 && dailyOfRec(a, at)?.d1 != null).length,
    gone: A.length - live.length,
  };
}

// ---- Icons kept by the daily run (collect.mjs removes icons of apps it no longer follows)

export const iconIdsOf = (datas) => new Set(datas.flatMap((d) => Object.keys(d?.apps || {})));
