"""Competition entry point: causal dispatch, nine allocations and forecast audit files."""
import argparse
import csv
import json
from pathlib import Path
from simulation.calibration import make_calibration
from simulation.engine import Dataset, Recorder, baseline_trips, run_online
from simulation.rollout import run_rollout


def baseline(dataset,dt):
    recorder=Recorder(dataset,dt,'baseline')
    for trip in baseline_trips(dataset,dt):recorder.emit(trip)
    return recorder.finish()


def run(test,out,policy,deltas,margin,workers=9,sample_scale=0.80):
    if policy=='neural_or_v13':
        from simulation.neural_or import run_v13_policy
        run_v13_policy(test,out,deltas=deltas,workers=workers,sample_scale=sample_scale,policy_name=policy)
        return
    if policy=='neural_or_v11':
        from simulation.neural_or import run_v11_policy
        run_v11_policy(test,out,deltas=deltas,workers=workers,sample_scale=sample_scale,policy_name=policy)
        return
    dataset=Dataset(test)
    out=Path(out);out.mkdir(parents=True,exist_ok=True)
    results=[]
    for dt in deltas:
        direct=baseline(dataset,dt)
        if dt==0:
            candidate={**direct,'policy':policy}
        elif policy in ('rollout','rollout_blind'):
            candidate=run_rollout(dataset,dt,Recorder(dataset,dt,policy,out),
                                  use_forecast=policy=='rollout',margin=margin)
        else:
            calibration=make_calibration(dataset,dt) if policy=='adaptive' else None
            candidate=run_online(dataset,dt,policy,Recorder(dataset,dt,policy,out),margin,calibration)
        results.extend((direct,candidate))
        print(f'dt={dt} baseline={direct["cost"]:,} {policy}={candidate["cost"]:,}',flush=True)
    with (out/'summary.csv').open('w',newline='',encoding='utf-8') as file:
        writer=csv.DictWriter(file,fieldnames=['delta_t','scheme','total_cost','trips','avg_load_rate','tail_trips','wmape'])
        writer.writeheader()
        for r in results:
            writer.writerow(dict(delta_t=r['dt'],scheme='no_pool' if r['policy']=='baseline' else 'pool',
                                 total_cost=r['cost'],trips=r['trips'],avg_load_rate=r['avgLoad'],
                                 tail_trips=r['tails'],wmape=r.get('forecast',{}).get('wmape','')))
    (out/'run_results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--test',required=True,type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--history',type=Path,default=None,help='Optional historical data directory for F2 CLI compatibility (neural_or_v13 is strictly zero-history online).')
    parser.add_argument('--policy',choices=['current','buffered','guarded','adaptive','rollout','rollout_blind','neural_or_v11','neural_or_v13'],default='neural_or_v13')
    parser.add_argument('--margin',type=float,help='Fixed buffer for guarded/buffered/rollout variants; default 0.10. Adaptive selects its buffer from past weeks.')
    parser.add_argument('--deltas',type=int,nargs='+',default=list(range(0,181,20)))
    parser.add_argument('--workers',type=int,default=9,help='Parallel worker processes for neural_or_v13 / neural_or_v11 (default 9).')
    parser.add_argument('--sample-scale',type=float,default=0.80,help='Counterfactual rollout density scale for neural_or_v13 / neural_or_v11 (default 0.80).')
    args=parser.parse_args()
    if any(v not in range(0,181,20) for v in args.deltas):parser.error('deltas must be 0,20,...,180')
    if args.margin is not None and args.policy not in ('guarded','buffered','rollout','rollout_blind'):
        parser.error('--margin applies to guarded, buffered or rollout variants; adaptive and neural_or policies calibrate from prior data')
    margin=.10 if args.margin is None else args.margin
    if not 0<=margin<1:parser.error('margin must be in [0,1)')
    run(args.test,args.out,args.policy,args.deltas,margin,workers=args.workers,sample_scale=args.sample_scale)
