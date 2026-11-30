"""Reproducible heuristic experiments; predictions and rejected variants stay visible."""
import argparse
from datetime import datetime,timezone
import hashlib
import json
from pathlib import Path
import time

from .engine import Dataset,Recorder,baseline_trips,run_online
from .rollout import run_rollout


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--test',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--alloc',action='store_true')
    parser.add_argument('--development',action='store_true')
    parser.add_argument('--deltas',type=int,nargs='+',default=list(range(20,181,20)))
    args=parser.parse_args();args.out.mkdir(parents=True,exist_ok=True)
    ds=Dataset(args.test)
    if args.development:ds=Dataset(args.test,ds.frame[ds.frame.m<ds.start+7*1440])
    result=dict(meta=dict(generatedAt=datetime.now(timezone.utc).isoformat(),inputRows=len(ds.frame),boxes=int(ds.expected.sum()),
                         selection='First 7 days development; fixed configuration; first 7 days of submitted replay use direct dispatch.',
                         information='causal trailing-rate forecast; hindsight truths used only after replay for forecast scoring',
                         codeHashes={name:hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest()
                                     for name in ('rollout.py','engine.py','common.py','reference.py')},
                         inputHashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
                                      [*sorted((args.test/'transfer_detail').glob('transfer_detail_*.csv')),args.test/'route.xlsx',args.test/'full_load.xlsx']}),runs=[])
    for delta in args.deltas:
        started=time.monotonic();rec=Recorder(ds,delta,'baseline')
        for trip in baseline_trips(ds,delta):rec.emit(trip)
        base=rec.finish();result['runs'].append(base)
        if args.development:
            specs=[('unguarded_mean',dict(risk_rule='mean',protect_full=False,fractional_gate=False)),
                   ('worst_only',dict(risk_rule='worst',protect_full=False,fractional_gate=False)),
                   ('full_protection',dict(risk_rule='mean',protect_full=True,fractional_gate=False)),
                   ('worst_and_full',dict(risk_rule='worst',protect_full=True,fractional_gate=False)),
                   ('guarded_mean',dict(risk_rule='mean')),('guarded_worst',dict(risk_rule='worst'))]
            for name,options in specs:
                rec=Recorder(ds,delta,'rollout');r=run_rollout(ds,delta,rec,warmup_minutes=60,**options)
                r['variant']=name;r['savings']=base['cost']-r['cost'];result['runs'].append(r)
                print(delta,name,r['cost'],r['savings'],flush=True)
        else:
            for policy in ('rollout','rollout_blind'):
                rec=Recorder(ds,delta,policy,args.out/policy if args.alloc else None)
                r=run_rollout(ds,delta,rec,use_forecast=policy=='rollout')
                r['savings']=base['cost']-r['cost'];r['savingsRate']=r['savings']/base['cost'];result['runs'].append(r)
                print(delta,policy,r['cost'],'savings',r['savings'],'pools',r['pools'],flush=True)
        (args.out/'heuristic-runs.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print('Completed',delta,'seconds',round(time.monotonic()-started,2),flush=True)


if __name__=='__main__':main()
