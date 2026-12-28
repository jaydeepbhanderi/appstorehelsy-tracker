// The country of each followed app's developer: where the Play Console account is from, by the address Google Play shows on the
// app's page (scripts/play.mjs countryOf). For the page's "Play Console account" card and its AI analysis; build.mjs puts it
// into the topics' files as "dc". Only the country is kept, never the address or anything else of it.
// data/dev-country.json: { v: 1, day: "2026-12-23", a: { "<appId>": "in", ... } }: day = the UTC day on which all apps were asked
// for. "" = asked, and Google Play gives no country (the page says "Not available"); an app that is not in it has not been read
// yet (the page says nothing).
// A run asks for all apps once a day (small apps, topics.mjs isMain, once a week, a seventh of them each day), else only for the
// ones without a country (new apps): 100 apps in one request, so a day costs about 50 requests. An app that is not on Google Play
// in the US is asked for again in the country its page was read in. An app that gives no answer keeps its country of before.
// A problem never holds up the run (daily.yml, topic.yml): after 3 minutes it keeps what it has, and the next run goes on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readApps } from './apps.mjs';
import { ADDRESS, detailsCall, devCountryOf, playPost } from './play.mjs';

const CODE = /^[a-z]{2}$/;
const APP = /^[A-Za-z0-9_.]{1,200}$/;

// The apps to ask for: Map id -> country its page was read in. apps: data/apps.json; looks: the data/once files.
export function followed(apps, looks = []) {
  const out = new Map();
  for (const [id, a] of [...Object.entries(apps || {}), ...looks.flatMap((l) => Object.entries(l?.apps || {}))])
    if (APP.test(id) && !out.has(id)) out.set(id, CODE.test(a?.cc || '') ? a.cc : 'us');
  return out;
}

// Is it a small app's day of the week (day: "2026-12-28")?
export const weekly = (id, day) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 7 === Math.round(Date.parse(day) / 864e5) % 7;
};

// old: what data/dev-country.json holds (null = none yet). post: play.mjs playPost(). rare: Set of the small apps (once a week).
// Returns { data, asked, found, left, stop }.
export async function countries(old, want, { post, day, gapMs = 350, size = 100, rare = new Set(), maxMs = 180e3, log = () => {} }) {
  const until = Date.now() + maxMs;
  const had = old?.v === 1 && old.a && typeof old.a === 'object' ? old.a : {};
  const a = {};
  for (const id of want.keys()) if (CODE.test(had[id] || '') || had[id] === '') a[id] = had[id];
  const all = old?.day !== day;
  const st = { asked: 0, found: 0, left: 0, stop: null };
  // one round: these apps in this country; returns the ones without an answer
  const round = async (ids, cc) => {
    const none = [];
    for (let i = 0; i < ids.length && !st.stop; i += size) {
      if (Date.now() > until) {
        st.stop = 'its time is over';
        break;
      }
      const part = ids.slice(i, i + size);
      let r = null;
      for (let t = 1; !r; t++) {
        try {
          r = await post('Ws7gDc', '/store/apps/details', cc, part.map((id) => detailsCall(id, [ADDRESS])));
        } catch (e) {
          if (t >= 2 || e.status === 429) {
            st.stop = String(e.message).slice(0, 120);
            break;
          }
        }
        await new Promise((ok) => setTimeout(ok, gapMs * t));
      }
      if (!r) break;
      st.asked += part.length;
      part.forEach((id, k) => {
        const c = devCountryOf(r.get(k + 1));
        if (c) {
          if (a[id] !== c) st.found++;
          a[id] = c;
        } else none.push(id);
      });
    }
    return none;
  };
  // (those without one first)
  const ids = [...want.keys()];
  const none = await round([...ids.filter((id) => !a[id]), ...(all ? ids.filter((id) => a[id] && (!rare.has(id) || weekly(id, day))) : [])], 'us');
  const byCc = new Map();
  for (const id of none) {
    const cc = want.get(id);
    if (cc !== 'us') byCc.set(cc, [...(byCc.get(cc) || []), id]);
  }
  for (const [cc, ids] of byCc) await round(ids, cc);
  if (!st.stop) for (const id of none) a[id] ||= '';
  st.left = [...want.keys()].filter((id) => !a[id]).length;
  if (st.stop) log(`::warning::Developers' countries: stopped (${st.stop}); the other apps are asked for in the next run.`);
  const sorted = Object.fromEntries(Object.keys(a).sort().map((id) => [id, a[id]]));
  return { data: { v: 1, day: st.stop ? old?.day ?? null : day, a: sorted }, ...st };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const P = (f) => path.join(ROOT, f);
  const read = (f) => {
    try {
      return JSON.parse(fs.readFileSync(P(f), 'utf8'));
    } catch {
      return null;
    }
  };
  const once = fs.existsSync(P('data/once')) ? fs.readdirSync(P('data/once')).filter((f) => f.endsWith('.json')).map((f) => read(`data/once/${f}`)) : [];
  const FILE = 'data/dev-country.json';
  const old = read(FILE);
  const apps = readApps(ROOT);
  const want = followed(apps, once);
  const rare = new Set(Object.keys(apps).filter((id) => apps[id].s));
  const { data, ...st } = await countries(old, want, { post: playPost(), day: new Date().toISOString().slice(0, 10), rare, log: console.log });
  if (JSON.stringify(data) !== JSON.stringify(old)) fs.writeFileSync(P(FILE), JSON.stringify(data, null, 0).replace(/,"/g, ',\n"') + '\n');
  console.log(`Developers' countries: ${want.size - st.left} of ${want.size} apps have one; asked for ${st.asked}, ${st.found} new or changed, ${st.left} without.`);
}
