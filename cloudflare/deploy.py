#!/usr/bin/env python3
"""Puts cloudflare/logins.mjs (the panel's "Logins" and "Activity" lists) into the Cloudflare account. Safe to run again.

  CF_EMAIL=... CF_KEY=... OWNER=<email that sees the lists> python3 -I cloudflare/deploy.py cloudflare/logins.mjs

Makes, when they are not there: the tables (D1 "playstorespy-logins"), a key that can only read the login record (kept as
the program's secret, never shown), the program (Worker "playstorespy-logins"), its half-hourly timer, and its address
(/logins* of the panel). It has no address of its own (workers.dev off). Changes nothing else; prints names, never keys.
To take the lists away: delete the Worker, the D1 database and the API token "PlayStoreSPY Logins list: read login record".
"""
import json
import os
import subprocess
import sys

NAME = 'playstorespy-logins'
HOST = 'appstore.helsyreports.com'
ZONE = 'helsyreports.com'
KEY_NAME = 'PlayStoreSPY Logins list: read login record'
CRON = '11,41 * * * *'
TABLES = """CREATE TABLE IF NOT EXISTS logins (id TEXT PRIMARY KEY, t INTEGER NOT NULL, email TEXT NOT NULL, kind INTEGER NOT NULL, country TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS logins_t ON logins (t);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER);
CREATE TABLE IF NOT EXISTS used (day TEXT NOT NULL, email TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, clicks INTEGER NOT NULL, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL, PRIMARY KEY (day, email, type)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS opened (day TEXT NOT NULL, email TEXT NOT NULL, type TEXT NOT NULL, app TEXT NOT NULL, title TEXT NOT NULL, n INTEGER NOT NULL, t1 INTEGER NOT NULL, PRIMARY KEY (day, email, type, app)) WITHOUT ROWID;"""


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


zone = cf('GET', '/zones?name=' + ZONE)[0]
acc = '/accounts/' + zone['account']['id']
app = [a for a in cf('GET', acc + '/access/apps?per_page=200') if a.get('domain') == HOST]
if len(app) != 1:
    sys.exit('the panel is not behind its login: nothing done')
team = cf('GET', acc + '/access/organizations')['auth_domain']

db = [d for d in cf('GET', acc + '/d1/database?name=' + NAME) if d['name'] == NAME]
db = db[0] if db else cf('POST', acc + '/d1/database', {'name': NAME, 'primary_location_hint': 'apac'})
for sql in TABLES.split('\n'):
    cf('POST', acc + '/d1/database/' + db['uuid'] + '/query', {'sql': sql})
print('tables: ' + NAME)

bindings = [
    {'type': 'd1', 'name': 'DB', 'id': db['uuid']},
    {'type': 'plain_text', 'name': 'TEAM', 'text': team},
    {'type': 'plain_text', 'name': 'AUD', 'text': app[0]['aud']},
    {'type': 'plain_text', 'name': 'OWNER', 'text': os.environ['OWNER']},
    {'type': 'plain_text', 'name': 'ACCOUNT', 'text': zone['account']['id']},
    {'type': 'plain_text', 'name': 'HOST', 'text': HOST},
]
script = acc + '/workers/scripts/' + NAME
if not any(s.get('name') == 'TOKEN' for s in cf('GET', script + '/secrets', missing_ok=True) or []):
    group = [g['id'] for g in cf('GET', '/user/tokens/permission_groups') if g['name'] == 'Access: Audit Logs Read']
    key = cf('POST', '/user/tokens', {'name': KEY_NAME, 'policies': [{'effect': 'allow', 'resources': {'com.cloudflare.api.account.' + zone['account']['id']: '*'}, 'permission_groups': [{'id': group[0]}]}]})
    bindings.append({'type': 'secret_text', 'name': 'TOKEN', 'text': key['value']})
    print('key made: ' + KEY_NAME)
meta = {'main_module': 'logins.mjs', 'compatibility_date': '2026-08-01', 'bindings': bindings, 'keep_bindings': ['secret_text'], 'observability': {'enabled': True}}
with open(sys.argv[1], 'rb') as f:
    code = f.read()
cf('PUT', script, form={'metadata': ('metadata.json', 'application/json', json.dumps(meta).encode()), 'logins.mjs': ('logins.mjs', 'application/javascript+module', code)})
cf('POST', script + '/subdomain', {'enabled': False, 'previews_enabled': False})
cf('PUT', script + '/schedules', [{'cron': CRON}])
print('program: ' + NAME + ', every half hour (' + CRON + ')')
routes = '/zones/' + zone['id'] + '/workers/routes'
if not any(x['pattern'] == HOST + '/logins*' for x in cf('GET', routes)):
    cf('POST', routes, {'pattern': HOST + '/logins*', 'script': NAME})
print('address: ' + HOST + '/logins*')
