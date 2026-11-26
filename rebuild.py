"""Reproduce the official two-route check, all summaries, then the website database."""
import argparse
from collections import defaultdict, deque
from functools import lru_cache
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import pandas as pd

ROOT=Path(__file__).resolve().parent


def make_replay(kit, replay):
    sys.path.insert(0,str(kit/'tools'))
    from f2common import ALLOC_COLS, BASE, load_capacity, load_routes, load_transfer
    subset=replay/'data'
    (subset/'transfer_detail').mkdir(parents=True)
    for p in sorted((kit/'data/transfer_detail').glob('transfer_detail_*.csv')):
        df=pd.read_csv(p)
        df[df.origin_park_id.isin([25,24]) & df.dest_park_id.eq(1)].to_csv(subset/'transfer_detail'/p.name,index=False)
    for name in ('route.xlsx','full_load.xlsx'): shutil.copyfile(kit/'data'/name,subset/name)
    staged=load_transfer(subset).sort_values(['m','file','line'])
    std,_=load_routes(subset); cap=load_capacity(subset)
    travel=std[25,24]
    wait=60+std[25,1]-travel-std[24,1]
    alloc=[]
    seq=0
    @lru_cache(None)
    def stamp(t): return (BASE+pd.Timedelta(minutes=t)).strftime('%Y-%m-%d %H:%M')
    for cargo,group in staged.groupby('cls'):
        arrivals=defaultdict(list)
        for row in group.itertuples():
            arrivals[row.m].append((row.origin_park_id,row.box_qty,row.file,row.line))
        queues={25:deque(),24:deque()}; totals={25:0,24:0}
        def dispatch(stops,t,amounts):
            nonlocal seq
            seq+=1
            dep='|'.join(f'{o}@{stamp(t if i==0 else t+travel)}' for i,o in enumerate(stops))
            route='>'.join(map(str,[*stops,1]))
            for o,qty in zip(stops,amounts):
                totals[o]-=qty
                while qty:
                    first=queues[o][0]; take=min(qty,first[1])
                    alloc.append((60,'pool',seq,route,dep,first[2],first[3],take))
                    qty-=take;first[1]-=take
                    if not first[1]:queues[o].popleft()
        for t in range(min(arrivals),max(arrivals)+61):
            for o,qty,file,line in arrivals.get(t,()):
                queues[o].append([t,qty,file,line]);totals[o]+=qty
            for o in (25,24):
                while totals[o]>=cap(o,cargo):dispatch([o],t,[cap(o,cargo)])
            if (queues[25] and queues[24] and t==queues[25][0][0]+wait
                    and t+travel<=queues[24][0][0]+60 and totals[25]+totals[24]<=cap(25,cargo)):
                dispatch([25,24],t,[totals[25],totals[24]])
            for o in (25,24):
                if queues[o] and t>=queues[o][0][0]+60:dispatch([o],t,[totals[o]])
    path=replay/'alloc_pool_dt060.csv'
    pd.DataFrame(alloc,columns=ALLOC_COLS).to_csv(path,index=False)
    subprocess.run([sys.executable,str(kit/'tools/check_allocation.py'),'--test',str(subset),'--alloc',str(path)],check=True)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--kit',type=Path,help='Use an already-extracted F2 kit')
    p.add_argument('--archive',type=Path,default=ROOT/'data/source/f2-source.zip')
    p.add_argument('--work',required=True,type=Path)
    p.add_argument('--out',type=Path,default=ROOT/'data/center.sqlite3')
    args=p.parse_args()
    args.work.mkdir(exist_ok=True,parents=True)
    job=Path(tempfile.mkdtemp(prefix='rebuild-',dir=args.work)).resolve()
    from extract_data import extract
    kit=args.kit.resolve() if args.kit else extract(args.archive,job/'input')
    replay=job/'two-routes'
    make_replay(kit,replay)
    analysis=job/'analysis.js'
    subprocess.run([sys.executable,str(ROOT/'build_data.py'),str(kit),str(replay),str(analysis)],check=True)
    subprocess.run([sys.executable,str(ROOT/'build_center.py'),'--kit',str(kit),'--analysis',str(analysis),'--out',str(args.out)],check=True)
    print('Reproducible intermediate files:',job)
