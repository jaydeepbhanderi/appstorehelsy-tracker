// For the tests of read.mjs, many.mjs, company.mjs and preview.mjs, without Cloudflare and without the internet: tables in memory (node:sqlite) in place
// of D1, a made-up ad library with made-up preview files, and a made-up tool that does what waits in its queue, once a minute.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { step, view } from './read.mjs';

export const { DatabaseSync } = (await import('node:sqlite').catch(() => ({}))) ?? {};
export const need = { skip: !DatabaseSync };
export const MIN = 60e3;
export const HOUR = 60 * MIN;
export const NOW = Date.UTC(2026, 11, 25, 12);
export const ID = 'com.example.sand';
export const sec = (t) => Math.floor(t / 1000);

export const MINE = /SEARCH_TABLES = """([^]*?)"""/.exec(fs.readFileSync(new URL('deploy.py', import.meta.url), 'utf8'))[1]; // the real ones
// (only what the programs need of them)
export const TOOL = `CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT UNIQUE, created_at INTEGER, orphans_at INTEGER);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE legal_names (company_id INTEGER, name TEXT, created_at INTEGER, UNIQUE (company_id, name));
CREATE TABLE accounts (company_id INTEGER, name TEXT, approved INTEGER, found_via TEXT, dev_legal TEXT);
CREATE TABLE apps (company_id INTEGER, pkg TEXT, account_name TEXT, title TEXT, first_seen INTEGER, last_checked INTEGER, UNIQUE (company_id, pkg));
CREATE TABLE advertisers (ar_id TEXT PRIMARY KEY, company_id INTEGER, legal_name TEXT, region TEXT, ads_max INTEGER, approved INTEGER DEFAULT 0, baseline_done INTEGER DEFAULT 0, last_scan_at INTEGER, scan_from INTEGER, probe_at INTEGER, probe_hits INTEGER);
CREATE TABLE jobs (id INTEGER PRIMARY KEY, company_id INTEGER, kind TEXT, payload TEXT, priority INTEGER, state TEXT DEFAULT 'queued', created_at INTEGER, updated_at INTEGER, run_after INTEGER);
CREATE TABLE scan_state (ar_id TEXT PRIMARY KEY, pages INTEGER, token TEXT, finished_at INTEGER);
CREATE TABLE creatives (cr_id TEXT PRIMARY KEY, ar_id TEXT, preview_url TEXT, image_url TEXT, first_shown INTEGER, last_shown INTEGER, state TEXT, vars_at INTEGER, vars_try INTEGER DEFAULT 0);
CREATE TABLE creative_packages (cr_id TEXT, pkg TEXT, PRIMARY KEY (cr_id, pkg));
CREATE TABLE creative_assets (cr_id TEXT, vidx INTEGER, headline TEXT, description TEXT, display_url TEXT, yt_id TEXT, image_url TEXT, layout TEXT, cta TEXT, fetched_at INTEGER NOT NULL, PRIMARY KEY (cr_id, vidx));
CREATE TABLE creative_regions (cr_id TEXT, region INTEGER, first_shown INTEGER, last_shown INTEGER, PRIMARY KEY (cr_id, region));
CREATE TABLE creative_variations (cr_id TEXT, vidx INTEGER);
CREATE TABLE ad_state (company_id INTEGER, pkg TEXT);
CREATE TABLE advertiser_claims (company_id INTEGER, ar_id TEXT);
CREATE TABLE alerts (company_id INTEGER, title TEXT);`;
const ALL = [...TOOL.matchAll(/CREATE TABLE (\w+)/g)].map((x) => x[1]).filter((t) => t !== 'settings');

export function d1(tables) {
  const db = new DatabaseSync(':memory:');
  db.exec(tables);
  const o = { fail: null };
  const st = (sql, args = []) => {
    const go = () => {
      if (o.fail?.(sql)) throw new Error('D1_ERROR: made to fail');
      // (D1 wants as many values as the statement has places)
      assert.equal(args.length, Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((x) => +x[1]), (sql.match(/\?(?!\d)/g) || []).length), sql);
      const s = db.prepare(sql);
      return s.columns().length ? s.all(...args).map((x) => ({ ...x })) : (s.run(...args), []);
    };
    return { bind: (...a) => st(sql, a), go, first: async (c) => { const r = go()[0]; return r ? (c ? r[c] : r) : null; }, all: async () => ({ results: go() }), run: async () => (go(), {}) };
  };
  return {
    prepare: (sql) => st(sql),
    // (all of it, or nothing)
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = list.map((x) => ({ results: x.go() }));
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    q: (sql, ...a) => db.prepare(sql).all(...a).map((x) => ({ ...x })),
    run: (sql, ...a) => db.prepare(sql).run(...a),
    o,
  };
}

// ---- Google's preview files: only what preview.mjs looks at
export const link = (cr) => `https://displayads-formats.googleusercontent.com/ads/preview/content.js?client=example&creativeId=${cr}`;
const js = (s) => String(s).replace(/[\\'"<>&=]/g, (c) => `\\x${c.charCodeAt(0).toString(16)}`); // (as a text inside a script)
const tail = (n = [46, 10, 19], why = '') => `previewservice.invokeResponseCallback('fletchCallback1', {"previewMetadata":[${n ? `{"creativeType":${n[0]},"seedType":${n[1]},"variationType":${n[2]},"width":1,"height":1}` : ''}],"conditionNames":[${why}]}, false);})();`;
export const file = (html, n) => `(function(){/* the same program in every file */previewservice.insertPreviewHtmlContent('fletch-render-1', 'fletch-render-1_preview', '${js(html)}', 1, 1, null, true);${tail(n)}`;
export const fields = (F, to = '') => file(`<script>var x = {destination_url: '${js(to)}',google_template_data: {'adData': [{${Object.entries(F).map(([k, v]) => `'${k}': '${js(v)}'`).join(',')}}]}};</script>`);
export const still = (id) => `(function(){previewservice.insertPreviewImageContent('a', 'b', 'https://i.ytimg.com/vi/${id}/hqdefault.jpg', 480, 360);${tail([84, 16, 18])}`;
export const empty = `(function(){${tail(null, '"UNABLE_TO_RENDER_PREVIEW","ASSETS_DO_NOT_MATCH_REQUEST"')}`;

// n ads, the newest first: for the app, for another one (other, two, …), for none (site), or a picture that does not tell
export const some = (n, f = (i) => (i % 2 ? 'other' : 'app')) => Array.from({ length: n }, (_, i) => f(i));
// lib: { searched name: [[advertiser, its name, country, ads]] }, ads: { advertiser: [kinds, see some()] }, own: 1 = this program can open the ads itself
export function world({ lib = {}, ads = {}, own: mine = 0, p = { t: 'Example Sand', dev: 'Example Studio', legal: 'Example Sand Limited' }, w: seller = null } = {}) {
  const w = { t: NOW, awake: true, did: [], asked: [], tool: d1(TOOL), own: d1(MINE) };
  const { tool, own } = w;
  w.env = { DB: own, COMPANIES: tool };
  // the owner's list: one company with an app, its ads, and an advertiser that waits for a yes
  tool.run("INSERT INTO companies VALUES (1, 'Acme', 5, 7)");
  tool.run("INSERT INTO advertisers (ar_id, company_id, legal_name, region, approved, baseline_done) VALUES ('AR0000001', 1, 'Acme Works Limited', 'IN', 1, 1), ('AR0000002', 1, 'Acme Waits Inc', 'US', 0, 0), ('AR0000003', 1, 'Acme Left Out GmbH', 'DE', -1, 0)");
  tool.run("INSERT INTO accounts VALUES (1, 'Acme Apps', 1, 'manual', 'Acme Works Limited')");
  tool.run("INSERT INTO apps VALUES (1, 'com.acme.one', 'Acme Apps', 'One', 5, 5)");
  tool.run("INSERT INTO creatives VALUES ('CR0100000', 'AR0000001', 'x', NULL, 5, 6, 'pending', NULL, 0), ('CR0100001', 'AR0000001', NULL, 'x', 5, 6, 'image', NULL, 0)");
  tool.run("INSERT INTO creative_packages VALUES ('CR0100000', 'com.acme.one')");
  tool.run("INSERT INTO jobs VALUES (1, 1, 'list', '{\"arId\":\"AR0000001\"}', 5, 'queued', 5, 5, 9999999999)");
  w.open = (id, o = {}) => own.run("INSERT INTO ads VALUES (?, ?, ?, ?, '', '', ?)", id, w.t, w.t, w.t, JSON.stringify({ id, at: w.t, g: { in: 0, co: [], n: 0, adv: [] }, p, w: seller, ...o }));
  w.open(ID);
  const kind = (cr) => ads[`AR${cr.slice(2, 9)}`][+cr.slice(9)];
  const pkg = (cr) => (kind(cr).endsWith('app') ? ID : `com.example.${kind(cr)}`);
  const its = { headline: 'Pour the sand', description: 'Win', cta: 'INSTALL' };
  const opens = (cr) => {
    if (kind(cr) !== 'site') tool.run('INSERT OR IGNORE INTO creative_packages VALUES (?, ?)', cr, pkg(cr));
    tool.run('INSERT OR IGNORE INTO creative_assets VALUES (?, 0, ?, ?, NULL, NULL, NULL, NULL, ?, ?)', cr, its.headline, its.description, its.cta, sec(w.t));
  };
  // Google's answer for a preview (fails: the status of some instead)
  w.fetch = async (u) => {
    const cr = u.split('creativeId=')[1];
    w.asked.push(cr);
    const no = w.fails?.(cr);
    if (no === 'full') throw new Error('Too many subrequests.');
    if (no) return new Response('no', { status: no });
    const k = kind(cr);
    return new Response(k === 'site' ? file('<a href="https://shop.example/">Shop</a>', [1, 2, 3]) : fields({ layout: 'youtube_home', appId: pkg(cr), headline: its.headline, description: its.description, callToActionInstall: its.cta, video_videoId: `v${cr.slice(-10)}` }), { status: 200 });
  };
  globalThis.fetch = w.fetch;
  // one minute of the tool, or of its helper in the browser, which can be closed (awake), or has lists of the owner's own companies to read (busy:
  // then it does not come to the countries); deaf: Google does not answer for these ads; most: so many jobs in a minute; yes: it reads only the lists of
  // advertisers that the owner confirmed
  w.work = () => {
    if (w.awake) tool.run("INSERT INTO settings VALUES ('assist_seen_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", String(sec(w.t)));
    const no = w.yes ? tool.q('SELECT ar_id AS id FROM advertisers WHERE approved <> 1').map((x) => x.id) : [];
    const jobs = tool.q("SELECT * FROM jobs WHERE state = 'queued' AND run_after <= ? ORDER BY priority, id", sec(w.t)).filter((j) => j.kind !== 'list' || !no.includes(JSON.parse(j.payload).arId));
    for (const j of jobs.slice(0, w.most)) {
      const x = JSON.parse(j.payload);
      if (!w.awake && j.kind !== 'orphan') continue;
      w.did.push(`${j.kind} ${x.name || x.arId || x.pkg || ''}`.trim());
      let more = false;
      if (j.kind === 'discover') for (const [ar, n, c, max] of lib[x.name] || []) tool.run('INSERT OR IGNORE INTO advertisers (ar_id, company_id, legal_name, region, ads_max) VALUES (?, ?, ?, ?, ?)', ar, j.company_id, n, c, max);
      if (j.kind === 'list') {
        const at = tool.q('SELECT pages FROM scan_state WHERE ar_id = ?', x.arId)[0]?.pages || 0;
        const L = ads[x.arId] || [];
        L.slice(at * 100, at * 100 + 100).forEach((k, i) => {
          const cr = `CR${x.arId.slice(2)}${String(at * 100 + i).padStart(5, '0')}`;
          const pic = k.startsWith('picture');
          tool.run('INSERT INTO creatives VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)', cr, x.arId, pic ? null : mine ? link(cr) : 'x', pic ? 'x' : null, sec(NOW) - 864000, sec(NOW) - (at * 100 + i) * 60, pic ? 'image' : 'pending');
        });
        more = L.length > at * 100 + 100;
        // (token: where the tool goes on)
        tool.run('INSERT INTO scan_state VALUES (?1, 1, ?2, ?3) ON CONFLICT (ar_id) DO UPDATE SET pages = pages + 1, token = ?2, finished_at = ?3', x.arId, more ? 'next' : null, more ? null : sec(w.t));
      }
      if (j.kind === 'orphan') {
        const L = tool.q("SELECT c.cr_id AS cr FROM creatives c JOIN advertisers a USING (ar_id) WHERE a.company_id = ? AND c.state = 'done' AND c.preview_url IS NOT NULL AND c.cr_id NOT IN (SELECT cr_id FROM creative_packages) AND c.cr_id NOT IN (SELECT cr_id FROM creative_assets) LIMIT 51", j.company_id);
        for (const { cr } of L.slice(0, 50)) opens(cr);
        more = L.length > 50;
      }
      tool.run("UPDATE jobs SET state = ? WHERE id = ? AND state = 'queued'", more ? 'queued' : 'done', j.id);
    }
    // the countries of a few ads, and what is behind a picture; the owner's own ones last
    if (w.awake && !w.busy)
      for (const { cr, u } of tool.q('SELECT cr_id AS cr, preview_url AS u FROM creatives WHERE vars_at IS NULL AND vars_try < 0 ORDER BY vars_try LIMIT 8')) {
        w.did.push(`lookup ${cr}`);
        if (w.deaf?.(cr)) {
          tool.run('UPDATE creatives SET vars_try = vars_try + 1 WHERE cr_id = ?', cr);
          continue;
        }
        tool.run('UPDATE creatives SET vars_at = ? WHERE cr_id = ?', sec(w.t), cr);
        tool.run('INSERT INTO creative_regions VALUES (?, 2356, NULL, NULL), (?, 2840, NULL, NULL)', cr, cr);
        if (!u && kind(cr) !== 'picture') tool.run("UPDATE creatives SET preview_url = ?, state = 'pending' WHERE cr_id = ?", mine ? link(cr) : 'x', cr);
      }
    // it looks into a few ads of each advertiser that nobody confirmed (looks: how many of them in a minute)
    for (const { id } of tool.q('SELECT ar_id AS id FROM advertisers WHERE approved = 0 AND company_id > 1 AND probe_at IS NULL LIMIT ?', w.looks ?? 99)) if (w.awake) tool.run('UPDATE advertisers SET probe_at = ?, probe_hits = ? WHERE ar_id = ?', sec(w.t), (ads[id] || []).slice(0, 40).filter((k) => k === 'app').length, id);
  };
  // m minutes (a little more: a step takes some real ms), some steps in each: true = it came to the state
  w.steps = 1;
  w.go = async (m, until, id = ID) => {
    for (let i = 0; i < m; i++) {
      w.t += MIN + 50;
      w.work();
      for (let k = 0; k < w.steps; k++) {
        await step(w.env, w.t + k * 2000);
        if (until && (await w.see(id)).st === until) return true;
      }
    }
    return false;
  };
  w.see = (id = ID) => view(w.env, id, w.t);
  w.g = (id = ID) => JSON.parse(own.q('SELECT v FROM ads WHERE id = ?', id)[0].v).g;
  // all that the tool's tables hold
  w.all = () => Object.fromEntries(ALL.map((t) => [t, tool.q(`SELECT * FROM ${t}`)]));
  w.entry = () => tool.q('SELECT name FROM companies WHERE id > 1').map((x) => x.name);
  w.count = (kind) => w.did.filter((x) => x.startsWith(kind)).length;
  return w;
}
