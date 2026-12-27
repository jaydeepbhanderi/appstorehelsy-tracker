#!/usr/bin/env python3
"""Puts one of the panel's Cloudflare programs into the account. Safe to run again.

  CF_EMAIL=... CF_KEY=... python3 -I cloudflare/deploy.py logins
  CF_EMAIL=... CF_KEY=... python3 -I cloudflare/deploy.py search

logins  the owner's "Logins" and "Activity" lists, the topic requests and the companies' names (cloudflare/logins.mjs), at
        /logins* of the panel
search  the panel's Search and the account pages (cloudflare/search.mjs), the apps' marketing sources (cloudflare/ads.mjs) and the
        Google ads of whole companies (cloudflare/read.mjs, many.mjs, company.mjs, preview.mjs, who.mjs), at /search* of the panel

For both, needed the first time only (later without them, what is there stays):
OWNER=<email>  who sees the lists and has the button
COMPANIES_DB=<name of a D1 database>  the tables of the owner's own tool with the list of companies and their ads: only read,
        except for what the button puts there for a short time and takes away again. May be missing.
COMPANIES_URL=<https address of that tool>  for the link to it, next to the state of its helper. May be missing.

Only for search, and only when it is new:
HELPER=<folder of the tool's extension for Chrome, with its manifest.json>  it goes into the program's own database (never into the
        repository, never onto the CDN): signed-in people load it down on the page that tells how it is installed.

It reads the program's files from the folder above its own. Makes, when they are not there: the program's tables (a D1
database with the program's name), the program (a Worker), its timer and its address; for logins also a key that can only
read the login record (kept as the program's secret, never shown). The programs have no address of their own (workers.dev
off): only the panel's, behind its login. Changes nothing else; prints names, never keys.
To take a program away: delete its Worker and its D1 database; for logins also the API token "PlayStoreSPY Logins list: read
login record".
"""
import base64
import io
import json
import os
import subprocess
import sys
import zipfile

HOST = 'appstore.helsyreports.com'
ZONE = 'helsyreports.com'
KEY_NAME = 'PlayStoreSPY Logins list: read login record'
TABLES = """CREATE TABLE IF NOT EXISTS logins (id TEXT PRIMARY KEY, t INTEGER NOT NULL, email TEXT NOT NULL, kind INTEGER NOT NULL, country TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS logins_t ON logins (t);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER);
CREATE TABLE IF NOT EXISTS used (day TEXT NOT NULL, email TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, clicks INTEGER NOT NULL, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL, PRIMARY KEY (day, email, type)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS opened (day TEXT NOT NULL, email TEXT NOT NULL, type TEXT NOT NULL, app TEXT NOT NULL, title TEXT NOT NULL, n INTEGER NOT NULL, t1 INTEGER NOT NULL, PRIMARY KEY (day, email, type, app)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS asks (id TEXT PRIMARY KEY, t INTEGER NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL, st INTEGER NOT NULL, t1 INTEGER NOT NULL, topic TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS asks_email ON asks (email, t);
CREATE TABLE IF NOT EXISTS kept (k TEXT PRIMARY KEY, t INTEGER NOT NULL, v TEXT NOT NULL);"""
SEARCH_TABLES = """CREATE TABLE IF NOT EXISTS lists (k TEXT PRIMARY KEY, t INTEGER NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS lists_t ON lists (t);
CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, seen INTEGER NOT NULL, due INTEGER NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS apps_due ON apps (due, seen);
CREATE INDEX IF NOT EXISTS apps_acc ON apps (json_extract(v, '$.acc'));
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ads (id TEXT PRIMARY KEY, seen INTEGER NOT NULL, due INTEGER NOT NULL, t INTEGER NOT NULL, site TEXT NOT NULL, co TEXT NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ads_due ON ads (due);
CREATE INDEX IF NOT EXISTS ads_t ON ads (t);
CREATE INDEX IF NOT EXISTS ads_site ON ads (site);
CREATE TABLE IF NOT EXISTS reads (id TEXT PRIMARY KEY, at INTEGER NOT NULL, t INTEGER NOT NULL, st TEXT NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS wants (app TEXT PRIMARY KEY, at INTEGER NOT NULL, rd TEXT NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS wants_rd ON wants (rd);
CREATE TABLE IF NOT EXISTS cos (id TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cos_at ON cos (at);
CREATE TABLE IF NOT EXISTS coads (co TEXT NOT NULL, app TEXT NOT NULL, at INTEGER NOT NULL, v TEXT NOT NULL, PRIMARY KEY (co, app));
CREATE INDEX IF NOT EXISTS coads_app ON coads (app, at);
CREATE TABLE IF NOT EXISTS raws (id TEXT PRIMARY KEY, at INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS raws_k ON raws (k);
CREATE TABLE IF NOT EXISTS tried (k TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL) WITHOUT ROWID;"""
# files: the first one is the program, the others are the modules it uses (their names in the account: the same paths)
PROGRAMS = {
    'logins': {'files': ['cloudflare/logins.mjs'], 'tables': TABLES, 'cron': '11,41 * * * *', 'path': '/logins*'},
    'search': {'files': ['cloudflare/search.mjs', 'cloudflare/ads.mjs', 'cloudflare/read.mjs', 'cloudflare/many.mjs', 'cloudflare/company.mjs', 'cloudflare/direct.mjs', 'cloudflare/preview.mjs', 'cloudflare/who.mjs', 'cloudflare/logins.mjs', 'scripts/play.mjs'], 'tables': SEARCH_TABLES, 'cron': '*/5 * * * *', 'path': '/search*'},
}


def cf(method, path, body=None, form=None, missing_ok=False):
    """One Cloudflare API call with curl. The account key goes through a pipe and the body through stdin, never on the command line."""
    r, w = os.pipe()
    os.write(w, ('header = "X-Auth-Email: %s"\nheader = "X-Auth-Key: %s"\n' % (os.environ['CF_EMAIL'], os.environ['CF_KEY'])).encode())
    os.close(w)
    cmd = ['curl', '-sS', '--max-time', '60', '-X', method, '-K', '/dev/fd/%d' % r]
    data = None
    if form:
        b = 'form-' + os.urandom(12).hex()
        data = b''
        for field, (filename, kind, content) in form.items():
            data += ('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\nContent-Type: %s\r\n\r\n' % (b, field, filename, kind)).encode() + content + b'\r\n'
        data += ('--%s--\r\n' % b).encode()
        cmd += ['-H', 'content-type: multipart/form-data; boundary=' + b, '--data-binary', '@-']
    elif body is not None:
        data = json.dumps(body).encode()
        cmd += ['-H', 'content-type: application/json', '--data-binary', '@-']
    out = subprocess.run(cmd + ['https://api.cloudflare.com/client/v4' + path], input=data or b'', stdout=subprocess.PIPE, pass_fds=(r,)).stdout
    os.close(r)
    j = json.loads(out or b'{}')
    if not j.get('success'):
        if missing_ok:
            return None
        sys.exit('%s %s: %s' % (method, path.split('?')[0].split('/')[-1], [(e.get('code'), e.get('message')) for e in j.get('errors') or []]))
    return j.get('result')


def packed(folder):
    """The extension in this folder: { v: its version, t: its name in Chrome, d: the folder's name, n: bytes of the zip, z: the zip, base64 }.
    Its files stand in the zip without a folder: unpacked on a Mac and on Windows alike they are then in one with the zip's name."""
    names = sorted(n for n in os.listdir(folder) if not n.startswith('.'))
    if 'manifest.json' not in names or not all(os.path.isfile(os.path.join(folder, n)) for n in names):
        sys.exit('HELPER: not the folder of an extension: nothing done')
    with open(os.path.join(folder, 'manifest.json'), encoding='utf-8') as f:
        m = json.load(f)
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in names:
            z.write(os.path.join(folder, n), n)
    if len(b.getvalue()) > 1000000:
        sys.exit('HELPER: larger than 1 MB: nothing done')
    return {'v': m['version'], 't': m['name'], 'd': os.path.basename(os.path.abspath(folder)), 'n': len(b.getvalue()), 'z': base64.b64encode(b.getvalue()).decode()}


which = sys.argv[1] if len(sys.argv) > 1 else ''
if which not in PROGRAMS:
    sys.exit('which program? python3 -I cloudflare/deploy.py ' + '|'.join(PROGRAMS))
P = PROGRAMS[which]
NAME = 'playstorespy-' + which
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
files = []
for name in P['files']:
    with open(os.path.join(ROOT, name), 'rb') as f:
        files.append((name, f.read()))
helper = packed(os.environ['HELPER']) if which == 'search' and os.environ.get('HELPER') else None

zone = cf('GET', '/zones?name=' + ZONE)[0]
acc = '/accounts/' + zone['account']['id']
app = [a for a in cf('GET', acc + '/access/apps?per_page=200') if a.get('domain') == HOST]
if len(app) != 1:
    sys.exit('the panel is not behind its login: nothing done')
team = cf('GET', acc + '/access/organizations')['auth_domain']

db = [d for d in cf('GET', acc + '/d1/database?name=' + NAME) if d['name'] == NAME]
db = db[0] if db else cf('POST', acc + '/d1/database', {'name': NAME, 'primary_location_hint': 'apac'})
for sql in P['tables'].split('\n'):
    cf('POST', acc + '/d1/database/' + db['uuid'] + '/query', {'sql': sql})
print('tables: ' + NAME)
if helper:
    cf('POST', acc + '/d1/database/' + db['uuid'] + '/query', {'sql': "INSERT INTO meta (k, v) VALUES ('helper', ?1) ON CONFLICT (k) DO UPDATE SET v = excluded.v", 'params': [json.dumps(helper)]})
    print('helper: %s %s, %d bytes' % (helper['t'], helper['v'], helper['n']))

bindings = [
    {'type': 'd1', 'name': 'DB', 'id': db['uuid']},
    {'type': 'plain_text', 'name': 'TEAM', 'text': team},
    {'type': 'plain_text', 'name': 'AUD', 'text': app[0]['aud']},
    {'type': 'plain_text', 'name': 'HOST', 'text': HOST},
]
script = acc + '/workers/scripts/' + NAME
had = {b.get('name'): b for b in (cf('GET', script + '/settings', missing_ok=True) or {}).get('bindings') or []}
owner = os.environ.get('OWNER') or had.get('OWNER', {}).get('text')
if not owner:
    sys.exit('OWNER is needed the first time: the program stays as it was')
bindings.append({'type': 'plain_text', 'name': 'OWNER', 'text': owner})
tool = os.environ.get('COMPANIES_DB')
if tool:
    ids = [d['uuid'] for d in cf('GET', acc + '/d1/database?name=' + tool) if d['name'] == tool]
    if not ids:
        sys.exit('no D1 database with the name of COMPANIES_DB: the program stays as it was')
else:
    ids = [b.get('id') or b.get('database_id') for n, b in had.items() if n == 'COMPANIES']
bindings += [{'type': 'd1', 'name': 'COMPANIES', 'id': i} for i in ids]
address = os.environ.get('COMPANIES_URL') or had.get('TOOL', {}).get('text')
if address and which == 'search':
    bindings.append({'type': 'plain_text', 'name': 'TOOL', 'text': address})
print('list of companies: ' + ('yes' if ids else 'none'))
if which == 'logins':
    bindings.append({'type': 'plain_text', 'name': 'ACCOUNT', 'text': zone['account']['id']})
    if not any(s.get('name') == 'TOKEN' for s in cf('GET', script + '/secrets', missing_ok=True) or []):
        group = [g['id'] for g in cf('GET', '/user/tokens/permission_groups') if g['name'] == 'Access: Audit Logs Read']
        key = cf('POST', '/user/tokens', {'name': KEY_NAME, 'policies': [{'effect': 'allow', 'resources': {'com.cloudflare.api.account.' + zone['account']['id']: '*'}, 'permission_groups': [{'id': group[0]}]}]})
        bindings.append({'type': 'secret_text', 'name': 'TOKEN', 'text': key['value']})
        print('key made: ' + KEY_NAME)
# (only what the programs write themselves is logged: no addresses, so no searched words)
meta = {'main_module': files[0][0], 'compatibility_date': '2026-08-01', 'bindings': bindings, 'keep_bindings': ['secret_text'], 'observability': {'enabled': True, 'logs': {'enabled': True, 'invocation_logs': False}}}
form = {'metadata': ('metadata.json', 'application/json', json.dumps(meta).encode())}
form.update({name: (name, 'application/javascript+module', code) for name, code in files})
cf('PUT', script, form=form)
cf('POST', script + '/subdomain', {'enabled': False, 'previews_enabled': False})
cf('PUT', script + '/schedules', [{'cron': P['cron']}])
print('program: ' + NAME + ', its timer: ' + P['cron'])
routes = '/zones/' + zone['id'] + '/workers/routes'
if not any(x['pattern'] == HOST + P['path'] for x in cf('GET', routes)):
    cf('POST', routes, {'pattern': HOST + P['path'], 'script': NAME})
print('address: ' + HOST + P['path'])
