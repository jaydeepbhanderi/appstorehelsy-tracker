// Small Bunny Storage client for scripts/market.mjs and scripts/usage.mjs: get(path), put(path, body) and list(folder).
// The password goes only to Bunny's own storage servers: the host is checked, and no request follows a redirect.
const HOST = /^([a-z]{2,4}\.)?storage\.bunnycdn\.com$/;
const enc = (rel) => rel.split('/').map(encodeURIComponent).join('/');

export function bunnyStore({ host, zone, password, fetch: http = globalThis.fetch, retryMs = 2000, tries = 3, timeoutMs = 120000 }) {
  if (!HOST.test(host || '')) throw new Error(`config.json bunny.storageHost "${host}" is not a Bunny storage host`);
  if (!zone || !password) throw new Error('Bunny storage zone or password missing');
  const base = `https://${host}/${encodeURIComponent(zone)}/`;
  async function ask(rel, init, ok) {
    for (let i = 1; ; i++) {
      let problem;
      try {
        const res = await http(base + enc(rel), { ...init, headers: { AccessKey: password, ...init.headers }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 401) throw Object.assign(new Error('Bunny refused the password (401). Check the BUNNY_STORAGE_PASSWORD secret and the storageZone name.'), { fatal: true });
        const out = await ok(res);
        if (out !== undefined) return out;
        problem = `HTTP ${res.status}`;
      } catch (e) {
        if (e.fatal) throw e;
        problem = e.cause?.message ? `${e.message} (${e.cause.message})` : e.message;
      }
      if (i >= tries) throw new Error(`${rel}: ${problem}`);
      await new Promise((r) => setTimeout(r, retryMs * i));
    }
  }
  return {
    // The file's bytes, or null when Bunny has no such file (404). Any other problem is an error, never "no file".
    get: (rel) => ask(rel, { method: 'GET' }, async (res) => (res.ok ? Buffer.from(await res.arrayBuffer()) : res.status === 404 ? null : undefined)),
    put: (rel, body, type = 'application/json') => ask(rel, { method: 'PUT', body, headers: { 'Content-Type': type } }, async (res) => (res.ok ? true : undefined)),
    // What is in a folder ('' = the whole zone's top, else 'h/'): [{ name, dir: is it a folder, bytes }]; one that is not there: [].
    list: (dir) =>
      ask(dir, { method: 'GET', headers: { Accept: 'application/json' } }, async (res) => {
        if (res.status === 404) return [];
        if (!res.ok) return undefined;
        const rows = await res.json();
        if (!Array.isArray(rows)) throw new Error('not a list');
        return rows.filter((r) => typeof r?.ObjectName === 'string' && !/^\.{0,2}$|\//.test(r.ObjectName)).map((r) => ({ name: r.ObjectName, dir: r.IsDirectory === true, bytes: Number(r.Length) || 0 }));
      }),
  };
}
