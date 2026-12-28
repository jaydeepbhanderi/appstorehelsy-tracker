// The followed apps in two files: data/apps.json, the main ones, and data/apps-small.json, the small ones ("s": 1: older and
// with few installs, topics.mjs isMain; a topic has thousands of them). The runs read and write them as one object; what only
// needs the main apps reads data/apps.json alone (the panel's Search program, the daily look for "after call" screens).
import fs from 'node:fs';
import path from 'node:path';

export const APPS = 'data/apps.json';
export const SMALL = 'data/apps-small.json';
const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});

export const readSmall = (root) => read(path.join(root, SMALL));
export const readApps = (root) => {
  const main = read(path.join(root, APPS));
  const small = readSmall(root);
  for (const id in small) if (!Object.hasOwn(main, id)) main[id] = small[id];
  return main;
};
export function writeApps(root, apps) {
  const main = {};
  const small = {};
  for (const id in apps) (apps[id].s ? small : main)[id] = apps[id];
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  // the small ones first: a run stopped in between leaves an app in both files, never in none
  const file = path.join(root, SMALL);
  if (Object.keys(small).length || fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(small));
  fs.writeFileSync(path.join(root, APPS), JSON.stringify(main));
}
