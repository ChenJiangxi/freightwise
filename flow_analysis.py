"""Recalculate selected PDF diagnostics and a chronological upstream-signal experiment."""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

from simulation.engine import Dataset, baseline_trips
from simulation.common import load_upstream
from simulation.reference import simulate_line


def correlation(a,b):
    if len(a)<3 or np.std(a)<1e-10 or np.std(b)<1e-10:return None
    return float(np.corrcoef(a,b)[0,1])


def fit_predict(features,target,train,test,seasonal):
    mean=features[train].mean(axis=0)
    scale=features[train].std(axis=0)
    scale[scale<1e-10]=1
    x=(features-mean)/scale
    x=np.column_stack([np.ones(len(x)),x])
    regularizer=np.eye(x.shape[1])*10
    regularizer[0,0]=0
    coef=np.linalg.solve(x[train].T@x[train]+regularizer,x[train].T@target[train])
    return np.maximum(0,seasonal[test]+x[test]@coef)


def upstream_analysis(dataset,upstream):
    if upstream.empty:return dict(available=False)
    start=int(dataset.start//1440*1440)
    size=int((dataset.end-start+1)//15)
    cutoff=21*96
    if size<cutoff+96:
        return dict(available=False,reason='此实验需要至少 21 天训练和 1 天验证数据')
    arrivals=dataset.frame.groupby(['origin_park_id','cls',(dataset.frame.m-start)//15]).box_qty.sum()
    completed=upstream.groupby(['origin_park_id','cls',(upstream.m-start)//15]).box_qty.sum()
    groups=sorted(set((o,c) for o,d,c in dataset.lanes))
    aggregate={'baselineError':0.,'upstreamError':0.,'truth':0.,'calls':0}
    results=[]
    source_totals=upstream.groupby(['origin_park_id','cls']).box_qty.sum()
    for o,c in groups:
        a=np.zeros(size);u=np.zeros(size)
        for source,vector in [(arrivals,a),(completed,u)]:
            try:values=source.loc[o,c]
            except KeyError:continue
            for bucket,value in values.items():
                if 0<=bucket<size:vector[int(bucket)]=float(value)
        slot=np.arange(size)%96
        amean=a[:cutoff].reshape(-1,96).mean(axis=0)
        umean=u[:cutoff].reshape(-1,96).mean(axis=0)
        ar=a-amean[slot];ur=u-umean[slot]
        lags=[]
        for lag in range(9):
            score=correlation(ur[:cutoff-lag] if lag else ur[:cutoff],ar[lag:cutoff])
            raw=correlation(u[:cutoff-lag] if lag else u[:cutoff],a[lag:cutoff])
            lags.append(dict(minutes=lag*15,trainingResidual=score,trainingRaw=raw))
        eligible=[v for v in lags[1:] if v['trainingResidual'] is not None]
        best=max(eligible,key=lambda row:row['trainingResidual']) if eligible else None
        if best:
            shift=best['minutes']//15
            hold=correlation(ur[cutoff-shift:size-shift],ar[cutoff:size])
        else:hold=None
        times=np.arange(7,size-1)
        target_index=times+1
        def features(v):
            return np.column_stack([v[times],v[times-1],
                np.array([v[t-3:t+1].mean() for t in times]),
                np.array([v[t-7:t+1].mean() for t in times])])
        x=features(ar);extended=np.column_stack([x,features(ur)])
        seasonal=amean[target_index%96]
        residual=a[target_index]-seasonal
        train=target_index<cutoff
        test=target_index>=cutoff
        prediction=fit_predict(x,residual,train,test,seasonal)
        informed=fit_predict(extended,residual,train,test,seasonal)
        truth=a[target_index[test]]
        e0=float(np.abs(prediction-truth).sum());e1=float(np.abs(informed-truth).sum())
        amount=float(truth.sum())
        aggregate['baselineError']+=e0;aggregate['upstreamError']+=e1;aggregate['truth']+=amount;aggregate['calls']+=len(truth)
        held=target_index[test]
        sample_mask=held//96==(size-1)//96
        first_time=pd.Timestamp('2026-01-01')+pd.Timedelta(minutes=start)
        sample=[]
        for bucket,actual,base_pred,up_pred in zip(held[sample_mask],truth[sample_mask],prediction[sample_mask],informed[sample_mask]):
            issued=first_time+pd.Timedelta(minutes=int(bucket)*15-1)
            target_start=first_time+pd.Timedelta(minutes=int(bucket)*15)
            sample.append(dict(forecastTime=str(issued)[:16],targetStart=str(target_start)[:16],
                               targetEnd=str(target_start+pd.Timedelta(minutes=14))[:16],
                               actual=int(actual),baseline=round(float(base_pred),3),upstream=round(float(up_pred),3),
                               observedArrival=int(a[bucket-1]),observedUpstream=int(u[bucket-1])))
        results.append(dict(origin=int(o),cargo=c,validationBoxes=int(amount),calls=len(truth),sample=sample,
            baselineWmape=e0/amount if amount else None,upstreamWmape=e1/amount if amount else None,
            selectedLag=best['minutes'] if best else None,
            trainingResidual=best['trainingResidual'] if best else None,validationResidual=hold,
            sourceBoxes=int(source_totals.get((o,c),0)),stagingBoxes=int(a.sum()),lagProfile=lags))
    aggregate['baselineWmape']=aggregate['baselineError']/aggregate['truth']
    aggregate['upstreamWmape']=aggregate['upstreamError']/aggregate['truth']
    aggregate['relativeErrorReduction']=1-aggregate['upstreamError']/aggregate['baselineError']
    first=pd.Timestamp('2026-01-01')+pd.Timedelta(minutes=start)
    return dict(available=True,trainStart=str(first)[:10],trainedThrough=str(first+pd.Timedelta(days=21,minutes=-1))[:16],
        testStart=str(first+pd.Timedelta(days=21))[:10],testEnd=dataset.frame.staging_time.max()[:10],
        bucketMinutes=15,groups=results,aggregate=aggregate,method='ridge_residual_lags',
        ridgePenalty=10,features=['当前桶','前一桶','最近4桶均值','最近8桶均值'],
        note='时间桶结束后预测下一桶。日内均值和标准化仅由训练期估计；加入上游时保持模型、验证日期和目标一致。')


def summarize(frame):
    total=frame.cost.sum();quantity=frame.boxes.sum();n=len(frame)
    tail=frame[frame.boxes<frame.cap]
    return dict(trips=n,cost=round(float(total),2),boxes=int(quantity),
                unitCost=float(total/quantity),meanPrice=float(total/n),meanCapacity=float(frame.cap.mean()),
                meanLoad=float(frame.load.mean()),fleetLoad=float(quantity/frame.cap.sum()),
                tailTrips=len(tail),tailRate=len(tail)/n,tailCost=round(float(tail.cost.sum()),2),
                tailMeanLoad=float(tail.load.mean()) if len(tail) else 0,
                unusedCost=float((frame.cost*(1-frame.load)).sum()),
                expensiveCostShare=float(frame.loc[frame.cost>300,'cost'].sum()/total))


def run(args):
    ds=Dataset(args.test)
    trips=list(baseline_trips(ds,60))
    rows=[]
    for trip in trips:
        o=trip.origins[0];q=sum(n for _,n in trip.loads)
        rows.append((o,trip.dest,trip.cargo,trip.depart,q,ds.capacity(o,trip.cargo),ds.cost[o,trip.dest]))
    frame=pd.DataFrame(rows,columns='o d cargo minute boxes cap cost'.split())
    frame['load']=frame.boxes/frame.cap
    assert frame.boxes.sum()==ds.expected.sum()
    reference=next((args.test.parent/'reference').glob('baseline_*.csv'),None)
    if reference:
        original=pd.read_csv(reference).set_index('delta_t').loc[60]
        assert frame.cost.sum()==original.total_cost and len(frame)==original.trips
    classes={c:summarize(g) for c,g in frame.groupby('cargo')}
    lanes={(int(o),int(d),c):summarize(g) for (o,d,c),g in frame.groupby(['o','d','cargo'])}
    repl,non=classes['repl'],classes['non']
    factors=dict(price=non['meanPrice']/repl['meanPrice'],
                 capacity=repl['meanCapacity']/non['meanCapacity'],
                 utilization=repl['fleetLoad']/non['fleetLoad'])
    ratio=non['unitCost']/repl['unitCost']
    assert abs(np.prod(list(factors.values()))-ratio)<1e-10
    shared=sorted({(o,d) for o,d,c in lanes if c=='repl'}&{(o,d) for o,d,c in lanes if c=='non'})
    totals={c:dict(boxes=sum(lanes[o,d,c]['boxes'] for o,d in shared),
                   cost=sum(lanes[o,d,c]['cost'] for o,d in shared)) for c in ('repl','non')}
    weights=np.array([sum(lanes[o,d,c]['boxes'] for c in ('repl','non')) for o,d in shared],dtype=float)
    weights/=weights.sum()
    fixed={c:float(sum(w*lanes[o,d,c]['unitCost'] for w,(o,d) in zip(weights,shared))) for c in ('repl','non')}
    common=dict(routes=len(shared),actual=totals,pooledWeightUnitCost=fixed,
                actualRatio=(totals['non']['cost']/totals['non']['boxes'])/(totals['repl']['cost']/totals['repl']['boxes']),
                fixedWeightRatio=fixed['non']/fixed['repl'],
                coverage={c:totals[c]['boxes']/classes[c]['boxes'] for c in ('repl','non')})
    route_examples=[]
    for o,d in [(31,14),(67,24),(25,1),(24,1),(15,1),(24,3),(15,3)]:
        selected=frame[(frame.o==o)&(frame.d==d)]
        route_examples.append(dict(origin=o,dest=d,**summarize(selected)))
    corridor={o:lanes[o,5,'non'] for o in (24,25,15)}
    trials=[];small_lanes=[]
    for dt in range(20,181,20):
        totals_by_size={}
        per_lane={}
        for nominal in (600,720,300):
            cost=0.;count=0;unchanged=0.
            for (o,d,c),source in ds.lanes.items():
                if c!='non':continue
                cap=600 if o==67 else nominal
                n=len(simulate_line(source,cap,dt))
                price=ds.cost[o,d]
                cost+=n*price;count+=n
                if o==67:unchanged+=n*price
                per_lane[o,d,nominal]=(n,n*price)
            totals_by_size[nominal]=dict(cost=round(cost,2),trips=count,unchanged67Cost=round(unchanged,2))
        base,large,small=(totals_by_size[n] for n in (600,720,300))
        eligible_base=base['cost']-base['unchanged67Cost']
        eligible_small=small['cost']-small['unchanged67Cost']
        trials.append(dict(dt=dt,baseline=base,capacity720=large,capacity300=small,
            largeSavings=base['cost']-large['cost'],largeSavingsRate=1-large['cost']/base['cost'],
            smallBreakEvenFareRatio=eligible_base/eligible_small))
        if dt==60:
            for (o,d,c),source in ds.lanes.items():
                if c!='non' or o==67:continue
                n0,c0=per_lane[o,d,600];n1,_=per_lane[o,d,300]
                small_lanes.append(dict(origin=o,dest=d,baselineTrips=n0,smallTrips=n1,
                    directFare=ds.cost[o,d],breakEvenFare=round(c0/n1,2),breakEvenRatio=n0/n1,
                    baselineCost=c0,meanLoad=lanes[o,d,'non']['meanLoad']))
        print('Capacity sensitivity',dt,round(trials[-1]['largeSavingsRate']*100,3),flush=True)
    upstream=load_upstream(args.test)
    hour=[]
    for h in range(24):
        part=frame[(frame.minute%1440)//60==h]
        hour.append(dict(hour=h,trips=len(part),meanLoad=float(part.load.mean()),
            tailRate=float((part.boxes<part.cap).mean()),cost=float(part.cost.sum()),
            stagingBoxes=int(ds.frame.loc[(ds.frame.m%1440)//60==h,'box_qty'].sum()),
            upstreamBoxes=int(upstream.loc[(upstream.m%1440)//60==h,'box_qty'].sum())))
    report=dict(meta=dict(generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'),dt=60,
                         sourceStart=ds.frame.staging_time.min(),sourceEnd=ds.frame.staging_time.max(),
                         referenceTitle='基于随机优化的园区间动态集货与协同运输 · 修订稿',
                         referenceSha256=hashlib.sha256(args.pdf.read_bytes()).hexdigest() if args.pdf else None,
                         calculationSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                         referencePages='正文第 4–10、17 页（文件第 5–11、18 页）'),
                classes=classes,unitCostComparison=dict(ratio=ratio,factors=factors),sharedRoutes=common,
                baseline=summarize(frame),halfLoadBoundary=dict(strict=int((frame.load<.5).sum()),inclusive=int(((frame.load<=.5)&(frame.load<1)).sum())),
                representativeRoutes=route_examples,corridorTo5=corridor,
                capacityTrials=trials,smallVehicleQuotes=sorted(small_lanes,key=lambda x:x['baselineCost'],reverse=True),
                hourly=hour,upstream=upstream_analysis(ds,upstream),
                upstreamTotal=int(upstream.box_qty.sum()),stagingTotal=int(ds.expected.sum()))
    args.out.parent.mkdir(parents=True,exist_ok=True)
    temporary=args.out.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(report,ensure_ascii=False,separators=(',',':')))
    temporary.replace(args.out)
    print('Flow analysis',args.out,flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--test',required=True,type=Path)
    p.add_argument('--pdf',type=Path,help='Optional PDF retained only as a reference fingerprint')
    p.add_argument('--out',required=True,type=Path)
    run(p.parse_args())
