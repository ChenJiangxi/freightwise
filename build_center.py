"""Build the analysis database from the F2 August kit and its checked baseline export."""
import argparse
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from coordinates import read_coordinates
from build_diagnostics import populate_diagnostics


def layout(routes, ids):
    # Classical MDS on symmetric travel times; fill missing links by shortest paths.
    idx = {v: k for k, v in enumerate(ids)}
    n = len(ids)
    directed = np.full((n, n), np.inf)
    np.fill_diagonal(directed, 0)
    for r in routes.itertuples():
        if r.origin_park_id in idx and r.dest_park_id in idx:
            directed[idx[r.origin_park_id], idx[r.dest_park_id]] = r.std_minutes
    for k in range(n):
        directed = np.minimum(directed, directed[:, k, None] + directed[k, None, :])
    if not np.isfinite(directed).all():
        raise ValueError('Travel-time layout requires a connected active network.')
    dist = (directed + directed.T) / 2
    center = np.eye(n) - np.ones((n, n)) / n
    vals, vecs = np.linalg.eigh(-0.5 * center @ (dist**2) @ center)
    points = vecs[:, -2:] * np.sqrt(np.maximum(vals[-2:], 0))
    points = points[:, ::-1]
    points = (points - points.min(axis=0)) / np.ptp(points,axis=0) * [670, 294] + [63, 56]
    # Separate nearby labels while retaining the global orientation.
    for _ in range(110):
        for i in range(n):
            for j in range(i):
                diff = points[i] - points[j]
                length = np.linalg.norm(diff)
                if length < 58:
                    v = diff / max(length, .001) * (58-length) * .28
                    points[i] += v
                    points[j] -= v
        points = np.clip(points, [39, 46], [765, 367])
    return points


def build(args, db):
    kit = args.kit.resolve()
    sys.path.insert(0, str(kit/'tools'))
    import f2common as f
    base = kit/'data'
    raw_js = args.analysis.read_text()
    assert raw_js.startswith('window.DIAG_DATA=') and raw_js.rstrip().endswith(';')
    analysis = json.loads(raw_js.strip()[len('window.DIAG_DATA='):-1])
    transfers = f.load_transfer(base)
    transfers['day'] = transfers.staging_time.str.slice(0,10)
    transfers['hour'] = transfers.staging_time.str.slice(11,13).astype(int)
    routes = pd.read_excel(base/'route.xlsx')
    ids = sorted(set(transfers.origin_park_id) | set(transfers.dest_park_id))
    raw_counts = transfers.groupby(['origin_park_id','dest_park_id','cls']).box_qty.sum().to_dict()
    official = pd.read_csv(next((kit/'reference').glob('baseline_*.csv'))).set_index('delta_t')
    assert set(analysis['deltas']) == {str(v) for v in range(20,181,20)}
    for dt, r in analysis['deltas'].items():
        t=r['total']; ref=official.loc[int(dt)]
        assert (t[0],t[1],t[2],round(t[10],4)) == (ref.trips,ref.total_cost,ref.tail_trips,ref.avg_load_rate)
        assert {tuple(l[:3]):l[12] for l in r['lanes']} == raw_counts
    db.executescript("""
        CREATE TABLE payload (name TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE parks(id INTEGER PRIMARY KEY, x REAL, y REAL, lon REAL, lat REAL);
        CREATE TABLE routes(o INTEGER, d INTEGER, minutes INTEGER, price INTEGER, PRIMARY KEY(o,d));
        CREATE TABLE traffic(o INTEGER, d INTEGER, cargo TEXT, day TEXT, hour INTEGER, boxes INTEGER, n INTEGER, PRIMARY KEY(o,d,cargo,day,hour));
        CREATE TABLE lanes(dt INTEGER, o INTEGER, d INTEGER, cargo TEXT, trips INTEGER, cost INTEGER, tails INTEGER, tail_cost INTEGER, low INTEGER, low_cost INTEGER, boxes INTEGER, PRIMARY KEY(dt,o,d,cargo));
        CREATE TABLE samples(o INTEGER, d INTEGER, cargo TEXT, file TEXT, line INTEGER, time TEXT, boxes INTEGER, PRIMARY KEY(file,line));
        CREATE INDEX samples_lane ON samples(o,d,cargo);
    """)
    def save(name, obj):
        db.execute('INSERT INTO payload VALUES(?,?)',(name,json.dumps(obj,separators=(',',':'),ensure_ascii=False)))
    save('analysis',analysis)
    coords = read_coordinates(args.coords, ids) if args.coords else {}
    pts=layout(routes, ids)
    db.executemany('INSERT INTO parks VALUES(?,?,?,?,?)',[(int(i),round(float(pt[0]),2),round(float(pt[1]),2),*coords.get(i,(None,None))) for i,pt in zip(ids,pts)])
    db.executemany('INSERT INTO routes VALUES(?,?,?,?)',((int(r.origin_park_id),int(r.dest_park_id),int(r.std_minutes),int(r.trip_cost)) for r in routes.itertuples()))
    traffic=transfers.groupby(['origin_park_id','dest_park_id','cls','day','hour']).box_qty.agg(['sum','size']).reset_index()
    db.executemany('INSERT INTO traffic VALUES(?,?,?,?,?,?,?)',traffic.itertuples(index=False,name=None))
    db.executemany('INSERT INTO lanes VALUES(?,?,?,?,?,?,?,?,?,?,?)',((int(dt),*l[:9],l[12]) for dt,r in analysis['deltas'].items() for l in r['lanes']))
    examples=transfers.sort_values(['file','line']).groupby(['origin_park_id','dest_park_id','cls']).head(4)
    db.executemany('INSERT INTO samples VALUES(?,?,?,?,?,?,?)',examples[['origin_park_id','dest_park_id','cls','file','line','staging_time','box_qty']].itertuples(index=False,name=None))
    transferfiles=sorted((base/'transfer_detail').glob('transfer_detail_*.csv'))
    upstreamfiles=sorted((base/'upstream_detail').glob('upstream_detail_*.csv'))
    records=transfers.groupby('file').size().to_dict()
    upstream_qty=0
    for path in upstreamfiles:
        u=pd.read_csv(path,usecols=['box_qty'])
        records[path.name]=len(u);upstream_qty+=int(u.box_qty.sum())
    listed=transferfiles+upstreamfiles+[base/'route.xlsx',base/'full_load.xlsx',next((kit/'reference').glob('baseline_*.csv'))]
    manifest=[dict(file=p.name,path=str(p.relative_to(kit)),sha256=hashlib.sha256(p.read_bytes()).hexdigest(),
                   bytes=p.stat().st_size,rows=int(records[p.name]) if p.name in records else None) for p in listed]
    save('sources',dict(files=manifest,rows=len(transfers),upstreamRows=sum(int(records[p.name]) for p in upstreamfiles),
                        boxes=int(transfers.box_qty.sum()),upstreamBoxes=upstream_qty,parks=len(ids),parameters=len(routes),
                        lanes=len(set((o,d) for o,d,c in raw_counts)),start=transfers.day.min(),end=transfers.day.max(),
                        geography=bool(coords),coordinateFile=args.coords.name if args.coords else None))
    assert db.execute('SELECT SUM(boxes), SUM(n) FROM traffic').fetchone()==(int(transfers.box_qty.sum()),len(transfers))
    metadata=populate_diagnostics(db,transfers,*f.load_routes(base),f.load_capacity(base),official)
    source=json.loads(db.execute("SELECT body FROM payload WHERE name='sources'").fetchone()[0])
    source.update(metadata)
    db.execute("UPDATE payload SET body=? WHERE name='sources'",(json.dumps(source,ensure_ascii=False,separators=(',',':')),))
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--kit',type=Path,required=True)
    ap.add_argument('--analysis',type=Path,required=True,help='build_data.py output')
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--coords',type=Path,help='Optional WGS84 CSV: park_id,longitude,latitude')
    args=ap.parse_args()
    args.out.parent.mkdir(parents=True,exist_ok=True)
    fd, temp=tempfile.mkstemp(prefix='center-',suffix='.sqlite3',dir=args.out.parent);os.close(fd)
    conn=sqlite3.connect(temp)
    try:
        with conn: build(args,conn)
    finally:
        conn.close()
    os.replace(temp,args.out)
    print(f'{args.out}: {args.out.stat().st_size:,} bytes')
