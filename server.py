"""Serve the F2 dashboard and its read-only SQLite analysis API (Python 3.10+)."""
import argparse
import gzip
import json
import mimetypes
import os
import re
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from diagnostics import diagnose, evidence

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
CARGO = {'all','non','repl','rbc'}


def query(db, sql, params=()):
    return [dict(row) for row in db.execute(sql, params)]


def handle_api(db, path, params):
    if path=='/api/bounds':
        return json.loads((ROOT/'data/optimization-bounds.json').read_text())
    if path=='/api/bounds/certificate':
        with gzip.open(ROOT/'data/optimization-bound-certificates.json.gz','rt',encoding='utf-8') as file:
            return json.load(file)
    if path=='/api/replay/index':
        return json.loads((ROOT/'data/replay/index.json').read_text())
    if path=='/api/replay':
        meta=json.loads((ROOT/'data/replay/index.json').read_text())
        dt=int(params.get('dt',['60'])[0])
        day=params.get('day',['2026-08-17'])[0]
        if dt not in meta['deltas'] or day not in meta['dates']:raise ValueError('回放日期或档位超出范围')
        with gzip.open(ROOT/'data/replay'/f'{dt:03d}-{day}.json.gz','rt',encoding='utf-8') as file:
            return json.load(file)
    if path in ('/api/simulations','/api/structure'):
        snapshot=ROOT/('data/simulations.json' if path=='/api/simulations' else 'data/flow-analysis.json')
        if not snapshot.is_file():raise KeyError('仿真结果尚未生成')
        return json.loads(snapshot.read_text())
    if path in ('/api/analysis','/api/sources'):
        return json.loads(db.execute('SELECT body FROM payload WHERE name=?',(path.rsplit('/',1)[1],)).fetchone()[0])
    if path=='/api/basemap':
        row=db.execute("SELECT body FROM payload WHERE name='basemap'").fetchone()
        return json.loads(row[0]) if row else []
    if path=='/api/health':
        return {'status':'ok','database':db.execute('SELECT COUNT(*) FROM parks').fetchone()[0]}
    try:
        dt = int(params.get('dt',['60'])[0])
    except ValueError:
        raise ValueError('等待档位须为 20 至 180 的 20 分钟倍数')
    cargo = params.get('cargo',['all'])[0]
    if dt not in range(20,181,20) or cargo not in CARGO:
        raise ValueError('无效的等待档位或货类')
    if path=='/api/diagnosis':
        return diagnose(db,params,dt,cargo)
    if path=='/api/evidence':
        return evidence(db,params,cargo)
    clause = '' if cargo=='all' else ' AND cargo=?'
    cargo_params = [] if cargo=='all' else [cargo]
    if path=='/api/network':
        links=query(db,"""SELECT l.o,l.d,r.minutes,r.price,SUM(trips) trips,SUM(cost) cost,
                         SUM(tails) tails,SUM(low_cost) low_cost,SUM(boxes) boxes
                         FROM lanes l JOIN routes r ON r.o=l.o AND r.d=l.d
                         WHERE dt=?"""+clause+" GROUP BY l.o,l.d ORDER BY cost DESC,l.o,l.d",[dt,*cargo_params])
        return {'dt':dt,'cargo':cargo,'nodes':query(db,'SELECT * FROM parks ORDER BY id'),'links':links}
    match=re.fullmatch(r'/api/route/(\d+)/(\d+)',path)
    if match:
        o,d=map(int,match.groups())
        par=query(db,'SELECT * FROM routes WHERE o=? AND d=?',(o,d))
        if not par: raise KeyError('线路未收录')
        basic=query(db,'SELECT cargo,trips,cost,tails,low,low_cost,boxes FROM lanes WHERE dt=? AND o=? AND d=?'+clause+' ORDER BY boxes DESC',[dt,o,d,*cargo_params])
        dailies=query(db,'SELECT day,SUM(boxes) boxes,SUM(n) records FROM traffic WHERE o=? AND d=?'+clause+' GROUP BY day ORDER BY day',[o,d,*cargo_params])
        hourly=query(db,'SELECT hour,SUM(boxes) boxes FROM traffic WHERE o=? AND d=?'+clause+' GROUP BY hour ORDER BY hour',[o,d,*cargo_params])
        samples=query(db,'SELECT file,line,time,cargo,boxes FROM samples WHERE o=? AND d=?'+clause+' ORDER BY file,line LIMIT 4',[o,d,*cargo_params])
        return dict(parameters=par[0],components=basic,daily=dailies,hourly=hourly,samples=samples)
    raise KeyError('接口不存在')


class Handler(BaseHTTPRequestHandler):
    def send_body(self,status,body,content_type,head):
        self.send_response(status)
        self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(body)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-cache')
        self.end_headers()
        if not head: self.wfile.write(body)

    def serve(self,head=False):
        url=urlsplit(self.path)
        def reply(status, obj):
            self.send_body(status,json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode(),'application/json; charset=utf-8',head)
        if url.path.startswith('/api/'):
            try:
                db=sqlite3.connect(self.server.database.as_uri()+'?mode=ro',uri=True)
                db.row_factory=sqlite3.Row
                try: obj=handle_api(db,url.path,parse_qs(url.query))
                finally: db.close()
            except ValueError as e: return reply(400,{'error':str(e)})
            except KeyError as e: return reply(404,{'error':str(e.args[0])})
            except sqlite3.Error: return reply(500,{'error':'读取分析数据库失败'})
            return reply(200,obj)
        name=url.path.lstrip('/') or 'index.html'
        if '/' in name or name not in self.server.assets:
            return reply(404,{'error':'文件不存在'})
        self.send_body(200,(WEB/name).read_bytes(),(mimetypes.guess_type(name)[0] or 'application/octet-stream')+'; charset=utf-8',head)

    def do_HEAD(self): self.serve(True)
    def do_GET(self): self.serve()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--host',default=os.environ.get('HOST','127.0.0.1'))
    parser.add_argument('--port',type=int,default=int(os.environ.get('PORT','8000')))
    parser.add_argument('--db',type=Path,default=ROOT/'data/center.sqlite3')
    args=parser.parse_args()
    if not args.db.is_file(): parser.error(f'找不到数据库 {args.db}')
    server=ThreadingHTTPServer((args.host,args.port), Handler)
    server.database=args.db.resolve()
    server.assets={p.name for p in WEB.iterdir() if p.is_file()}
    print(f'Listening at http://{args.host}:{server.server_address[1]}',flush=True)
    server.serve_forever()
