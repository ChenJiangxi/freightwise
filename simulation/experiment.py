"""Run full-network scenario experiments and four independent weekly replays."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import time

import pandas as pd

from .calibration import make_calibration
from .engine import Dataset, Recorder, baseline_trips, run_online
from .offline import pair_baseline


def run_scenario(dataset,dt,out,reference,policies=('current','buffered','guarded','adaptive')):
    started=time.monotonic()
    direct=list(baseline_trips(dataset,dt))
    recorder=Recorder(dataset,dt,'baseline')
    for trip in direct:recorder.emit(trip)
    baseline=recorder.finish()
    if reference is not None:
        assert baseline['cost']==round(float(reference.loc[dt,'total_cost']),2)
        assert baseline['trips']==int(reference.loc[dt,'trips'])
        assert baseline['tails']==int(reference.loc[dt,'tail_trips'])
        assert round(baseline['avgLoad'],4)==reference.loc[dt,'avg_load_rate']
    result=[baseline]
    for policy in policies:
        calibration=make_calibration(dataset,dt) if policy=='adaptive' else None
        current=run_online(dataset,dt,policy,Recorder(dataset,dt,policy,out/policy if out else None),calibration=calibration)
        result.append(current)
    result.append(pair_baseline(dataset,dt,direct,Recorder(dataset,dt,'offline',out/'offline' if out else None)))
    print(f'ΔT={dt}: '+', '.join(f'{r["policy"]}={r["cost"]:,}' for r in result)+f' ({time.monotonic()-started:.1f}s)',flush=True)
    return result


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--test',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--reference',type=Path)
    args=parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    dataset=Dataset(args.test)
    reference=pd.read_csv(args.reference).set_index('delta_t') if args.reference else None
    result=[]
    for dt in range(20,181,20):
        result.extend(run_scenario(dataset,dt,args.out,reference))
        (args.out/'full_results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    weeks=[]
    first=pd.to_datetime(dataset.frame.staging_time.min()).normalize()
    for week in range(4):
        start=first+pd.Timedelta(days=7*week)
        end=start+pd.Timedelta(days=7)
        selected=dataset.frame[(dataset.frame.m>=int((start-pd.Timestamp('2026-01-01')).total_seconds()/60)) &
                               (dataset.frame.m<int((end-pd.Timestamp('2026-01-01')).total_seconds()/60))]
        data=Dataset(args.test,selected)
        metrics=run_scenario(data,60,None,None,policies=('current','buffered','guarded'))
        weeks.append(dict(start=str(start)[:10],end=str(end-pd.Timedelta(days=1))[:10],results=metrics))
    (args.out/'weeks.json').write_text(json.dumps(weeks,ensure_ascii=False,indent=2))
    root=Path(__file__).resolve().parent
    files={name:hashlib.sha256((root/name).read_bytes()).hexdigest() for name in ('engine.py','calibration.py','common.py','reference.py')}
    meta=dict(generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'),
              sourceStart=dataset.frame.staging_time.min(),sourceEnd=dataset.frame.staging_time.max(),
              inputRows=len(dataset.frame),boxes=int(dataset.expected.sum()),
              fractionalLowerBound=dataset.fractional_bound(),codeHashes=files,
              parameters=dict(historyMinutes=60,safetyMargin=.10,maxPickupStops=1),
              parameterSelection='10% 缓冲由 60 分钟档的探索性试算选定；逐周结果用于稳定性分析，仍需新月份独立验证。')
    (args.out/'experiment.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2))
    print('All scenarios and independent weeks completed.',flush=True)


if __name__=='__main__':
    main()
