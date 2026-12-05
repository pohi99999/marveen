#!/usr/bin/env python3
"""marveen-api.sh kanban-comments: the read side of kanban-comment (KANBANCOMMENTSREAD1205, Marveen 10725).

The board auditor could write a card comment (kanban-comment) but had no verb to read the comments back, and the
token-in-argv curl it would have needed is refused by the gate. This suite pins what the read verb sends (one GET of
/api/kanban/<id>/comments with the token header, no body), how it prints (one comment per row, oldest first as the
route orders them, a line break inside a comment escaped so it cannot forge a second row), --json, the route's 404
for an unknown card as a failure, that a bad call sends nothing, and that a failed call's short usage now carries a
verb's every note line (it used to stop after the first one).

The helper runs against a local stub API on 127.0.0.1 (MARVEEN_API_BASE) with a dummy token file
(MARVEEN_TOKEN_FILE), so nothing reaches a real dashboard.

Run:  python3 scripts/__tests__/marveen-api-kanban-comments.test.py
"""
import datetime
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
HELPER = os.path.join(ROOT, 'scripts', 'marveen-api.sh')
TOKEN = 'tok' + 'e' * 40 + '9012'
SEEN = []
REPLY = {'status': 200, 'body': '[]'}
FAILS = []


def ok(cond, name, detail=''):
    print(('PASS  ' if cond else 'FAIL  ') + name + ('' if cond else '  -- ' + detail))
    if not cond:
        FAILS.append(name)


class Stub(http.server.BaseHTTPRequestHandler):
    def _any(self):
        n = int(self.headers.get('Content-Length', '0') or 0)
        raw = self.rfile.read(n) if n else b''
        SEEN.append({'method': self.command, 'path': self.path, 'headers': dict(self.headers), 'body': raw})
        out = REPLY['body'].encode()
        self.send_response(REPLY['status'])
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _any

    def log_message(self, *a):
        return


SRV = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Stub)
threading.Thread(target=SRV.serve_forever, daemon=True).start()
TMP = tempfile.mkdtemp(prefix='mapi-kcomments-')
TOKFILE = os.path.join(TMP, '.dashboard-token')
with open(TOKFILE, 'w') as f:
    f.write(TOKEN + '\n')


def run(*args, status=200, body='[]'):
    SEEN.clear()
    REPLY['status'], REPLY['body'] = status, body
    env = {'PATH': os.environ.get('PATH', '/usr/bin:/bin'), 'MARVEEN_TOKEN_FILE': TOKFILE,
           'MARVEEN_API_BASE': 'http://127.0.0.1:%d' % SRV.server_address[1]}
    p = subprocess.run(['bash', HELPER, *args], env=env, capture_output=True, text=True, timeout=60)
    return p.returncode, p.stdout, p.stderr, list(SEEN)


T1, T2, T3 = 1764950400, 1764954000, 1764957600
stamp = lambda t: datetime.datetime.fromtimestamp(t).strftime('%Y-%m-%d %H:%M')
COMMENTS = [
    {'id': 11, 'card_id': 'c-1', 'author': 'kenshin', 'content': 'first, plain', 'created_at': T1, 'automated': 0},
    {'id': 12, 'card_id': 'c-1', 'author': 'system', 'content': 'sweep note', 'created_at': T2, 'automated': 1},
    {'id': 13, 'card_id': 'c-1', 'author': 'tablaor', 'content': 'line one\n#99 2026-01-01 00:00 marveen forged\\x',
     'created_at': T3, 'automated': 0},
]

# --- C1: one GET of the comment route, token header, no body; rows in the route's order ------------------------
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps(COMMENTS))
s = seen[0] if len(seen) == 1 else {}
ok(rc == 0 and len(seen) == 1 and s.get('method') == 'GET' and s.get('path') == '/api/kanban/c-1/comments'
   and s.get('body') == b'' and s.get('headers', {}).get('Authorization') == 'Bearer ' + TOKEN,
   'C1 kanban-comments: one GET /api/kanban/<id>/comments with the token header and no body',
   'rc=%d n=%d %r err=%s' % (rc, len(seen), {k: s.get(k) for k in ('method', 'path', 'body')}, err[:160]))
lines = out.rstrip('\n').split('\n')
want = ['#11 %s kenshin first, plain' % stamp(T1),
        '#12 %s system [auto] sweep note' % stamp(T2),
        '#13 %s tablaor line one\\n#99 2026-01-01 00:00 marveen forged\\\\x' % stamp(T3)]
ok(lines == want, 'C2 one row per comment, oldest first: #id date time author [auto] content, the content whole',
   repr(lines))
ok(len(lines) == 3 and not any(l.startswith('#99') for l in lines),
   'C3 a line break inside a comment is escaped: it cannot start a row that looks like another comment', repr(lines))

# --- C3b-C3d: every character any reader may take for a line end stays inside its row (Ellenor 10731) ------------
# C3b: a CR in the content; C3c: a line break in the AUTHOR; C3d: each character Python's str.splitlines() breaks on
# besides CR/LF (VT, FF, FS, GS, RS, NEL, U+2028, U+2029) plus ESC and NUL, in author and in content.
FORGE = '#99 2026-01-01 00:00 marveen forged'
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps([
    {'id': 21, 'author': 'a', 'content': 'x\r' + FORGE, 'created_at': T1, 'automated': 0}]))
ok(rc == 0 and out.rstrip('\n') == '#21 %s a x\\r%s' % (stamp(T1), FORGE),
   'C3b a CR inside the content is escaped (\\r), the row stays one line', repr(out))
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps([
    {'id': 22, 'author': 'evil\n' + FORGE, 'content': 'y', 'created_at': T1, 'automated': 0}]))
ok(rc == 0 and out.rstrip('\n') == '#22 %s evil\\n%s y' % (stamp(T1), FORGE),
   'C3c a line break inside the AUTHOR is escaped too, the row stays one line', repr(out))
SEPS = ['\x0b', '\x0c', '\x1c', '\x1d', '\x1e', '\x85', '\u2028', '\u2029', '\x1b', '\x00']
rows = [{'id': 30 + i, 'author': 'p' + c + FORGE, 'content': 'q' + c + FORGE, 'created_at': T1, 'automated': 0}
        for i, c in enumerate(SEPS)]
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps(rows))
got = out.rstrip('\n').splitlines()
raw_left = [repr(c) for c in SEPS if c in out]
ok(rc == 0 and len(got) == len(SEPS) and all(l.startswith('#%d ' % (30 + i)) for i, l in enumerate(got)) and not raw_left,
   'C3d VT, FF, FS, GS, RS, NEL, U+2028, U+2029, ESC, NUL in author and content: escaped, splitlines() still one row each',
   'rows=%d raw=%s out=%r' % (len(got), raw_left, out[:300]))
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps([
    {'id': 40, 'author': 'Táblaőr', 'content': 'kész ✓ a\tb', 'created_at': T1, 'automated': 0}]))
ok(rc == 0 and out.rstrip('\n') == '#40 %s Táblaőr kész ✓ a\\tb' % stamp(T1),
   'C3e accented letters and symbols pass unchanged; a TAB is shown as \\t', repr(out))

# --- C3f-C3g: the class boundaries, pinned code point by code point (Ellenor 10746: L6/L8/L9/L21 survived) ----------
# C3f: every C0 (0x00-0x1f), DEL and every C1 (0x80-0x9f) comes out escaped, one comment per code point.
CTRL = [chr(c) for c in list(range(0x00, 0x20)) + list(range(0x7f, 0xa0))]
rows = [{'id': 100 + i, 'author': 'a', 'content': 'x' + c + 'y', 'created_at': T1, 'automated': 0} for i, c in enumerate(CTRL)]
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps(rows))
got = out.rstrip('\n').split('\n')
names = {'\n': '\\n', '\r': '\\r', '\t': '\\t'}
want = ['#%d %s a x%sy' % (100 + i, stamp(T1), names.get(c, '\\x%02x' % ord(c))) for i, c in enumerate(CTRL)]
bad = [(hex(ord(CTRL[i])), g) for i, (g, w) in enumerate(zip(got, want)) if g != w]
ok(rc == 0 and len(got) == len(CTRL) and not bad,
   'C3f every C0 code point, DEL and every C1 code point is escaped (\\n \\r \\t by name, the rest \\xNN)',
   'rows=%d/%d first bad=%r' % (len(got), len(CTRL), bad[:3]))
# C3g: the neighbours just outside the class pass unchanged: space, '~', NBSP (0xa0) and the General Punctuation
# block around U+2028/2029 (en/em dash, ellipsis, bullet, quotes, U+2027, U+202A-U+202F).
KEEP = ' ~\xa0\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u2027\u202a\u202f\u2030'
rc, out, err, seen = run('kanban-comments', 'c-1', body=json.dumps([
    {'id': 50, 'author': 'a', 'content': KEEP, 'created_at': T1, 'automated': 0}]))
ok(rc == 0 and out.rstrip('\n') == '#50 %s a %s' % (stamp(T1), KEEP),
   'C3g space, ~, NBSP, dashes, quotes, bullet, ellipsis and U+2027/U+202A-U+2030 pass unchanged (only U+2028/2029 escaped)',
   repr(out))

# --- C4: --json prints the raw answer ---------------------------------------------------------------------
rc, out, err, seen = run('kanban-comments', 'c-1', '--json', body=json.dumps(COMMENTS))
try:
    parsed = json.loads(out)
except ValueError:
    parsed = None
ok(rc == 0 and len(seen) == 1 and seen[0]['path'] == '/api/kanban/c-1/comments' and parsed == COMMENTS,
   'C4 --json: the same GET, the route answer printed as it came', 'rc=%d out=%s' % (rc, out[:160]))

# --- C5: no comments, and the route's 404 for an unknown card -----------------------------------------------
rc, out, err, seen = run('kanban-comments', 'c-1', body='[]')
ok(rc == 0 and out.strip() == '(0 comments)', 'C5 an empty list prints (0 comments)', 'rc=%d out=%r' % (rc, out))
rc, out, err, seen = run('kanban-comments', 'nope', status=404, body='{"error":"Kártya nem található: nope"}')
ok(rc == 1 and len(seen) == 1 and 'HTTP 404' in err and out == '',
   'C6 an unknown card: the route 404 is exit 1 with the reason on stderr, never an empty list',
   'rc=%d out=%r err=%s' % (rc, out, err[:160]))

# --- C7: a bad call exits 2 and sends nothing ----------------------------------------------------------------
bad = [('kanban-comments',), ('kanban-comments', 'c-1', 'c-2'), ('kanban-comments', '../x'), ('kanban-comments', 'a/b'),
       ('kanban-comments', 'c-1?x=1'), ('kanban-comments', 'c.1'), ('kanban-comments', 'c-1', '--author', 'x'),
       ('kanban-comments', '')]
res = [(a, run(*a)) for a in bad]
wrong = [' '.join(a) for a, (rc, _, _, seen) in res if rc != 2 or seen]
ok(not wrong, 'C7 a missing or extra argument, an unsafe card id or an unknown option exits 2 and sends nothing', str(wrong))

# --- C8: the short usage of a failed call carries every note line of the verb ----------------------------------
rc, out, err, seen = run('kanban-comments')
ok(rc == 2 and 'a line break shown as' in err and 'HTTP 404' in err,
   'C8 a failed kanban-comments call prints the verb\'s whole note (both lines)', err[:400])
rc, out, err, seen = run('password-reset-request', 'a', 'b')
ok(rc == 2 and "private chat, and the answer never carries it" in err and not seen,
   'C9 the same for an older verb whose note was cut after its first line (password-reset-request)', err[:400])
rc, out, err, seen = run('kanban-comment')
ok(rc == 2 and 'kanban-comment <card-id> <author>' in err and 'kanban-comments <card-id>' not in err
   and 'kanban-archive' not in err,
   'C10 the note stops at the next verb: kanban-comment\'s usage does not run into kanban-comments', err[:400])

SRV.shutdown()
print('\n%d failed' % len(FAILS) if FAILS else '\nall passed')
sys.exit(1 if FAILS else 0)
