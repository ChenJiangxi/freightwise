"""Build minute-exact, compressed visual replays of validated baseline/adaptive plans."""
import argparse
import csv
import hashlib
from datetime import datetime, timezone
import gzip
import itertools
import json
from pathlib import Path

import numpy as np
import pandas as pd

from simulation.engine import Dataset, baseline_trips, stamp

CLASSES=['repl','rbc','non']


def changes(array):
    indices=np.argwhere(np.any(array!=0,axis=-1))
    return [[int(i),int(j),*map(lambda x:float(x) if isinstance(x,np.floating) else int(x),array[i,j])] for i,j in indices]


def write_json(path,obj):
    raw=json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()
    temp=path.with_suffix(path.suffix+'.tmp')
    temp.write_bytes(gzip.compress(raw,compresslevel=6,mtime=0))
    temp.replace(path)


def build(args):
    ds=Dataset(args.test)
    report=json.loads(args.results.read_text())
    parks=sorted(set(ds.frame.origin_park_id)|set(ds.frame.dest_park_id))
    park_index={int(p):i for i,p in enumerate(parks)}
    cargo_index={c:i for i,c in enumerate(CLASSES)}
    start=ds.start//1440*1440
    end=((ds.end+180+max(ds.std.values()))//1440+1)*1440
    count=end-start
    arrivals=np.zeros((count,len(parks),3),dtype=np.int64)
    for minute,qty,o,d,c,file,line in ds.records:
        arrivals[int(minute)-start,park_index[o],cargo_index[c]]+=int(qty)
    incoming=arrivals.sum(axis=1)
    incoming_sum=np.cumsum(incoming,axis=0)
    lookup={(r[5],int(r[6])):(int(r[0]),int(r[2]),r[4]) for r in ds.records}
    args.out.mkdir(parents=True,exist_ok=True)
    dates=[stamp(start+i*1440)[:10] for i in range(count//1440)]
    for dt in range(20,181,20):
        packed={}
        for policy in ('baseline','adaptive'):
            pickups=np.zeros_like(arrivals)
            stats=np.zeros((count,3,3),dtype=np.float64)
            vehicles=[]
            if policy=='baseline':
                for identity,trip in enumerate(baseline_trips(ds,dt),1):
                    o=trip.origins[0];ci=cargo_index[trip.cargo]
                    qty=sum(q for _,q in trip.loads)
                    first=min(ds.records[rid][0] for rid,_ in trip.loads)
                    depart=int(trip.depart);arrival=depart+ds.std[o,trip.dest]
                    vehicles.append([identity,o,-1,trip.dest,ci,depart,-1,arrival,qty,0,ds.capacity(o,trip.cargo),ds.cost[o,trip.dest],int(first),-1])
            else:
                path=args.runs/policy/f'alloc_pool_dt{dt:03d}.csv'
                digest=hashlib.sha256()
                with path.open('rb') as raw:
                    for block in iter(lambda:raw.read(1048576),b''):digest.update(block)
                expected_hash=next(r['allocation']['sha256'] for r in report['runs'] if r['dt']==dt and r['policy']==policy)
                assert digest.hexdigest()==expected_hash
                with path.open(newline='',encoding='utf-8') as file:
                    reader=csv.DictReader(file)
                    for identity,rows in itertools.groupby(reader,key=lambda row:row['trip_id']):
                        group=list(rows);row=group[0]
                        path_nodes=list(map(int,row['route'].split('>')))
                        dep_parts=[part.split('@',1) for part in row['depart_times'].split('|')]
                        departure=[int((pd.Timestamp(ts)-pd.Timestamp('2026-01-01')).total_seconds()//60) for _,ts in dep_parts]
                        loads={o:0 for o in path_nodes[:-1]}
                        earliest={o:10**12 for o in path_nodes[:-1]}
                        cargo=None
                        for item in group:
                            minute,o,cargo=lookup[item['file'],int(item['line'])]
                            loads[o]+=int(item['boxes']);earliest[o]=min(earliest[o],minute)
                        a=path_nodes[0];b=path_nodes[1] if len(path_nodes)==3 else -1;d=path_nodes[-1]
                        arrival=departure[-1]+ds.std[path_nodes[-2],d]
                        price=sum(ds.cost[x,y] for x,y in zip(path_nodes,path_nodes[1:]))
                        vehicles.append([int(identity.rsplit('-',1)[1]),a,b,d,cargo_index[cargo],departure[0],
                            departure[1] if b!=-1 else -1,arrival,loads[a],loads[b] if b!=-1 else 0,
                            ds.capacity(a,cargo),price,earliest[a],earliest[b] if b!=-1 else -1])
            by_day=[[] for _ in dates]
            for v in vehicles:
                identity,a,b,d,ci,dep,mid,arr,q0,q1,cap,price,first,other=v
                pickups[dep-start,park_index[a],ci]+=q0
                if b!=-1:pickups[mid-start,park_index[b],ci]+=q1
                stats[dep-start,ci,0]+=1
                stats[dep-start,ci,1]+=price
                stats[arr-start,ci,2]+=q0+q1
                for day in range(max(0,(dep-start)//1440),min(len(dates)-1,(arr-start)//1440)+1):
                    offset=start+day*1440
                    row=v.copy()
                    for ix in (5,7,12):row[ix]-=offset
                    if b!=-1:
                        row[6]-=offset;row[13]-=offset
                    by_day[day].append(row)
            stock_change=arrivals-pickups
            stock=np.cumsum(stock_change,axis=0)
            cumulative=np.cumsum(stats,axis=0)
            assert stock.min()>=0 and not stock[-1].any()
            assert int(cumulative[-1,:,2].sum())==int(ds.expected.sum())
            expected=next(r for r in report['runs'] if r['policy']==policy and r['dt']==dt)
            assert round(cumulative[-1,:,1].sum(),2)==expected['cost']
            assert int(cumulative[-1,:,0].sum())==expected['trips']
            days=[]
            for day in range(len(dates)):
                lo=day*1440;hi=lo+1440
                sparse=np.argwhere(stock_change[lo:hi]!=0)
                qevents=[[int(m),int(o),int(c),int(stock_change[lo+m,o,c])] for m,o,c in sparse]
                days.append(dict(initial=dict(stock=stock[lo-1].reshape(-1).tolist() if lo else [0]*(len(parks)*3),
                    totals=cumulative[lo-1].tolist() if lo else [[0,0,0] for _ in CLASSES]),
                    stock=qevents,stats=changes(stats[lo:hi]),trips=sorted(by_day[day],key=lambda v:v[5])))
            packed[policy]=days
        for day,date in enumerate(dates):
            lo=day*1440;hi=lo+1440
            sparse=np.argwhere(incoming[lo:hi]!=0)
            payload=dict(dt=dt,date=date,classes=CLASSES,parks=list(map(int,parks)),
                inputInitial=incoming_sum[lo-1].tolist() if lo else [0,0,0],
                inputEvents=[[int(m),int(c),int(incoming[lo+m,c])] for m,c in sparse],
                baseline=packed['baseline'][day],adaptive=packed['adaptive'][day])
            write_json(args.out/f'{dt:03d}-{date}.json.gz',payload)
        print(f'Visual replay {dt}: {len(dates)} days, cumulative costs and inventory conserved',flush=True)
    manifest=dict(generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'),
        allocationHashes={str(r['dt']):r['allocation']['sha256'] for r in report['runs'] if r['policy']=='adaptive'},deltas=list(range(20,181,20)),dates=dates,classes=CLASSES,parks=list(map(int,parks)),
        inputStart=stamp(ds.start),inputEnd=stamp(ds.end),boxes=int(ds.expected.sum()),
        policy='adaptive',schema=1,
        results={str(dt):{p:{k:r[k] for k in ('cost','trips','boxes','groups','parameters')} for p in ('baseline','adaptive') for r in report['runs'] if r['dt']==dt and r['policy']==p} for dt in range(20,181,20)},
        tripColumns=['id','origin','via','destination','cargo','depart','viaDepart','arrival','originBoxes','viaBoxes','capacity','cost','firstOriginArrival','firstViaArrival'],
        stockBasis='Physical staging inventory, including reserved boxes, after events at the selected minute.',
        positionBasis='Progress interpolated along a schematic route using standard leg travel times.')
    (args.out/'index.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':')))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--test',required=True,type=Path)
    p.add_argument('--runs',required=True,type=Path)
    p.add_argument('--results',type=Path,default=Path(__file__).resolve().parent/'data/simulations.json')
    p.add_argument('--out',type=Path,default=Path(__file__).resolve().parent/'data/replay')
    build(p.parse_args())
