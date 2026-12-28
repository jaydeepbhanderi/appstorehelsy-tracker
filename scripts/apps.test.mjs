// The topics' apps in two files (scripts/apps.mjs): the main ones in data/apps.json, the small ones in data/apps-small.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { APPS, SMALL, readApps, readSmall, writeApps } from './apps.mjs';

test('main and small apps: written apart, read as one; an app that grows changes its file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-'));
  const has = (f) => fs.existsSync(path.join(dir, f));
  const ids = (f) => Object.keys(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  try {
    assert.deepEqual([readApps(dir), readSmall(dir)], [{}, {}]);
    // no small apps: only the one file, as before
    writeApps(dir, { 'a.main': { t: 'A' } });
    assert.deepEqual([ids(APPS), has(SMALL)], [['a.main'], false]);
    const apps = { 'b.small': { t: 'B', s: 1 }, 'a.main': { t: 'A' }, 'c.small': { t: 'C', s: 1 } };
    writeApps(dir, apps);
    assert.deepEqual([ids(APPS), ids(SMALL)], [['a.main'], ['b.small', 'c.small']]);
    assert.deepEqual(readApps(dir), apps);
    // one grew, the other is not followed any more: the small file is written although nothing is left in it
    writeApps(dir, { 'a.main': { t: 'A' }, 'b.small': { t: 'B' } });
    assert.deepEqual([ids(APPS).sort(), ids(SMALL)], [['a.main', 'b.small'], []]);
    // a run that stopped between the two files: the main file counts
    fs.writeFileSync(path.join(dir, SMALL), JSON.stringify({ 'b.small': { t: 'old', s: 1 } }));
    assert.deepEqual(readApps(dir)['b.small'], { t: 'B' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
