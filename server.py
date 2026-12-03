"""Serve the Freightwise dashboard and its read-only SQLite analysis API (Python 3.10+)."""
import argparse
import gzip
import json
import mimetypes
import os
import re
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from diagnostics import diagnose, evidence

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DATA = ROOT / 'data'
CARGO = {'all', 'non', 'repl', 'rbc'}
GZIP_MIN_BYTES = 1024
COMPRESSIBLE = ('text/', 'application/json', 'application/javascript', 'image/svg+xml')


class Prepared:
    """An encoded response body. `body` may be None when only the gzip form is stored."""

    __slots__ = ('body', 'gz', 'etag')

    def __init__(self, body, gz=None, etag=None):
        self.body, self.gz, self.etag = body, gz, etag


_memo = {}
_memo_lock = threading.Lock()


def memo(key, version, build):
    with _memo_lock:
        hit = _memo.get(key)
    if hit and hit[0] == version:
        return hit[1]
    value = build()
    with _memo_lock:
        _memo[key] = (version, value)
    return value


def file_version(path):
    stat = path.stat()
    return f'{stat.st_mtime_ns:x}-{stat.st_size:x}'


def encode_json(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()


def prepare_json(obj, etag=None):
    body = encode_json(obj)
    return Prepared(body, gzip.compress(body, 6) if len(body) >= GZIP_MIN_BYTES else None, etag)


def json_snapshot(path, missing='文件不存在'):
    """Load a JSON snapshot once per file version and keep both encodings in memory."""
    if not path.is_file():
        raise KeyError(missing)
    version = file_version(path)
    return memo(path, version, lambda: prepare_json(json.loads(path.read_bytes()), version))


def gzip_snapshot(path):
    """Stream a stored .json.gz file without decompressing it for gzip-capable clients."""
    return Prepared(None, path.read_bytes(), file_version(path))


def db_payload(db, database, name):
    version = file_version(database)

    def build():
        row = db.execute('SELECT body FROM payload WHERE name=?', (name,)).fetchone()
        return prepare_json(json.loads(row[0]) if row else [], version)

    return memo(('payload', name), version, build)


def query(db, sql, params=()):
    return [dict(row) for row in db.execute(sql, params)]


def handle_api(db, database, path, params):
    if path == '/api/v13':
        return json_snapshot(DATA / 'v13-neural-or.json', '神经运筹 V13 快照尚未生成')
    if path == '/api/v11':
        return json_snapshot(DATA / 'v11-neural-or.json', '神经运筹 V11 快照尚未生成')
    if path == '/api/heuristics':
        return json_snapshot(DATA / 'heuristics.json', '启发式实验尚未完成')
    if path == '/api/bounds':
        return json_snapshot(DATA / 'optimization-bounds.json', '优化边界尚未生成')
    if path == '/api/bounds/certificate':
        return gzip_snapshot(DATA / 'optimization-bound-certificates.json.gz')
    if path == '/api/replay/index':
        return json_snapshot(DATA / 'replay/index.json', '回放数据尚未生成')
    if path == '/api/replay':
        meta = json.loads((DATA / 'replay/index.json').read_text())
        try:
            dt = int(params.get('dt', ['60'])[0])
        except ValueError:
            raise ValueError('回放日期或档位超出范围')
        day = params.get('day', ['2026-08-17'])[0]
        if dt not in meta['deltas'] or day not in meta['dates']:
            raise ValueError('回放日期或档位超出范围')
        return gzip_snapshot(DATA / 'replay' / f'{dt:03d}-{day}.json.gz')
    if path == '/api/simulations':
        return json_snapshot(DATA / 'simulations.json', '仿真结果尚未生成')
    if path == '/api/structure':
        return json_snapshot(DATA / 'flow-analysis.json', '仿真结果尚未生成')
    if path == '/api/windows':
        return json_snapshot(DATA / 'lane-windows.json', '按线路时限测算尚未生成，请运行 lane_windows.py')
    if path in ('/api/analysis', '/api/sources', '/api/basemap'):
        return db_payload(db, database, path.rsplit('/', 1)[1])
    if path == '/api/health':
        return {'status': 'ok', 'database': db.execute('SELECT COUNT(*) FROM parks').fetchone()[0]}
    try:
        dt = int(params.get('dt', ['60'])[0])
    except ValueError:
        raise ValueError('等待档位须为 20 至 180 的 20 分钟倍数')
    cargo = params.get('cargo', ['all'])[0]
    if dt not in range(20, 181, 20) or cargo not in CARGO:
        raise ValueError('无效的等待档位或货类')
    if path == '/api/diagnosis':
        return diagnose(db, params, dt, cargo)
    if path == '/api/evidence':
        return evidence(db, params, cargo)
    clause = '' if cargo == 'all' else ' AND cargo=?'
    cargo_params = [] if cargo == 'all' else [cargo]
    if path == '/api/network':
        links = query(db, """SELECT l.o,l.d,r.minutes,r.price,SUM(trips) trips,SUM(cost) cost,
                         SUM(tails) tails,SUM(low_cost) low_cost,SUM(boxes) boxes
                         FROM lanes l JOIN routes r ON r.o=l.o AND r.d=l.d
                         WHERE dt=?""" + clause + ' GROUP BY l.o,l.d ORDER BY cost DESC,l.o,l.d',
                      [dt, *cargo_params])
        return {'dt': dt, 'cargo': cargo, 'nodes': query(db, 'SELECT * FROM parks ORDER BY id'), 'links': links}
    match = re.fullmatch(r'/api/route/(\d+)/(\d+)', path)
    if match:
        o, d = map(int, match.groups())
        par = query(db, 'SELECT * FROM routes WHERE o=? AND d=?', (o, d))
        if not par:
            raise KeyError('线路未收录')
        basic = query(db, 'SELECT cargo,trips,cost,tails,low,low_cost,boxes FROM lanes WHERE dt=? AND o=? AND d=?'
                      + clause + ' ORDER BY boxes DESC', [dt, o, d, *cargo_params])
        dailies = query(db, 'SELECT day,SUM(boxes) boxes,SUM(n) records FROM traffic WHERE o=? AND d=?'
                        + clause + ' GROUP BY day ORDER BY day', [o, d, *cargo_params])
        hourly = query(db, 'SELECT hour,SUM(boxes) boxes FROM traffic WHERE o=? AND d=?'
                       + clause + ' GROUP BY hour ORDER BY hour', [o, d, *cargo_params])
        samples = query(db, 'SELECT file,line,time,cargo,boxes FROM samples WHERE o=? AND d=?'
                        + clause + ' ORDER BY file,line LIMIT 4', [o, d, *cargo_params])
        return dict(parameters=par[0], components=basic, daily=dailies, hourly=hourly, samples=samples)
    raise KeyError('接口不存在')


def static_assets():
    """Map URL paths to files under web/, skipping hidden files."""
    assets = {}
    for path in WEB.rglob('*'):
        relative = path.relative_to(WEB)
        if path.is_file() and not any(part.startswith('.') for part in relative.parts):
            assets['/' + relative.as_posix()] = path
    assets['/'] = WEB / 'index.html'
    return assets


def static_payload(path):
    version = file_version(path)

    def build():
        body = path.read_bytes()
        kind = content_type(path.name)
        compress = len(body) >= GZIP_MIN_BYTES and kind.startswith(COMPRESSIBLE)
        return Prepared(body, gzip.compress(body, 6) if compress else None, version)

    return memo(path, version, build)


def content_type(name):
    kind = mimetypes.guess_type(name)[0] or 'application/octet-stream'
    if name.endswith('.js'):
        kind = 'text/javascript'
    return kind + '; charset=utf-8' if kind.startswith(('text/', 'application/json')) else kind


class Handler(BaseHTTPRequestHandler):
    def accepts_gzip(self):
        for part in self.headers.get('Accept-Encoding', '').split(','):
            name, _, quality = part.strip().partition(';')
            if name.strip() == 'gzip':
                return quality.strip().replace(' ', '') not in ('q=0', 'q=0.0', 'q=0.00', 'q=0.000')
        return False

    def send_prepared(self, status, prepared, kind, head):
        use_gzip = prepared.gz is not None and self.accepts_gzip()
        etag = f'"{prepared.etag}{"-gz" if use_gzip else ""}"' if prepared.etag else None
        if etag and status == 200 and etag in self.headers.get('If-None-Match', ''):
            self.send_response(304)
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Vary', 'Accept-Encoding')
            self.end_headers()
            return
        body = prepared.gz if use_gzip else prepared.body
        if body is None:
            body = gzip.decompress(prepared.gz)
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Vary', 'Accept-Encoding')
        if use_gzip:
            self.send_header('Content-Encoding', 'gzip')
        if etag:
            self.send_header('ETag', etag)
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def reply_json(self, status, obj, head):
        prepared = obj if isinstance(obj, Prepared) else prepare_json(obj)
        self.send_prepared(status, prepared, 'application/json; charset=utf-8', head)

    def serve(self, head=False):
        url = urlsplit(self.path)
        if url.path.startswith('/api/'):
            try:
                db = sqlite3.connect(self.server.database.as_uri() + '?mode=ro', uri=True)
                db.row_factory = sqlite3.Row
                try:
                    obj = handle_api(db, self.server.database, url.path, parse_qs(url.query))
                finally:
                    db.close()
            except ValueError as e:
                return self.reply_json(400, {'error': str(e)}, head)
            except KeyError as e:
                return self.reply_json(404, {'error': str(e.args[0])}, head)
            except (sqlite3.Error, OSError):
                return self.reply_json(500, {'error': '读取分析数据失败'}, head)
            return self.reply_json(200, obj, head)
        path = self.server.assets.get(url.path)
        if path is None:
            return self.reply_json(404, {'error': '文件不存在'}, head)
        self.send_prepared(200, static_payload(path), content_type(path.name), head)

    def do_HEAD(self):
        self.serve(True)

    def do_GET(self):
        self.serve()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default=os.environ.get('HOST', '127.0.0.1'))
    parser.add_argument('--port', type=int, default=int(os.environ.get('PORT', '8000')))
    parser.add_argument('--db', type=Path, default=DATA / 'center.sqlite3')
    args = parser.parse_args()
    if not args.db.is_file():
        parser.error(f'找不到数据库 {args.db}')
    ThreadingHTTPServer.request_queue_size = 128
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.database = args.db.resolve()
    server.assets = static_assets()
    print(f'Listening at http://{args.host}:{server.server_address[1]}', flush=True)
    server.serve_forever()
