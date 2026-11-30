"""Waiting-budget allocation: Lagrangian seed + feasible one/two-lane exchanges.

Every alternative is replayed on the SAME staging-time cohort and flushed to
completion. This explicitly avoids selecting different boxes by departure date.
These business scenarios relax some per-lane deadlines and are NOT same-delta
competition savings. The optional MIP is a reference check, not the heuristic.
"""
import argparse
from bisect import bisect_left
from collections import Counter
from datetime import datetime, timezone
import csv
import hashlib
import json
from pathlib import Path
import time

import numpy as np

from .engine import Dataset, stamp
from .reference import simulate_line

LEVELS = (40,60,100)
LEVEL_SETS = {'tiers-40-60-100':LEVELS,'tiers-40-80-120':(40,80,120),
              'levels-20-120':(20,40,60,80,100,120)}
ALL_LEVELS = tuple(sorted({x for levels in LEVEL_SETS.values() for x in levels}))


def percentile(histogram, fraction=.95):
    target = sum(histogram.values())*fraction
    count = 0
    for minute,q in sorted(histogram.items()):
        count += q
        if count >= target:return minute
    return None


def cohort(dataset, first, last, levels=ALL_LEVELS):
    groups = []
    for (o,d,c),events in sorted(dataset.lanes.items()):
        times = [r[0] for r in events]
        rows = events[bisect_left(times,first):bisect_left(times,last)]
        if not rows:continue
        box_count = int(sum(row[1] for row in rows))
        by_level = {}
        for delta in sorted(set((*levels,60))):
            trips = simulate_line(rows,dataset.capacity(o,c),delta)
            histogram = Counter()
            for departure,loads in trips:
                assert 0<sum(q for _,_,q in loads)<=dataset.capacity(o,c)
                for rid,_,q in loads:
                    delay=int(departure-dataset.records[rid][0])
                    assert 0<=delay<=delta and int(q)==q and q>0
                    histogram[delay] += int(q)
            assert sum(histogram.values())==box_count
            by_level[str(delta)] = dict(cost=int(len(trips)*dataset.cost[o,d]),trips=len(trips),
                wait=sum(k*v for k,v in histogram.items()),histogram=dict(histogram),allocationAuditPassed=True)
        groups.append(dict(origin=o,dest=d,cargo=c,boxes=box_count,alternatives=by_level))
    return dict(first=stamp(first),lastExclusive=stamp(last),groups=groups,
                inputRows=int(((dataset.frame.m>=first)&(dataset.frame.m<last)).sum()))


def arrays(groups, levels):
    costs=np.array([[g['alternatives'][str(t)]['cost'] for t in levels] for g in groups],dtype=np.int64)
    waits=np.array([[g['alternatives'][str(t)]['wait'] for t in levels] for g in groups],dtype=np.int64)
    return costs,waits


def evaluate(groups, assignment):
    cost=wait=boxes=trips=0;hist=Counter()
    for g,delta in zip(groups,assignment):
        a=g['alternatives'][str(int(delta))]
        cost+=a['cost'];wait+=a['wait'];boxes+=g['boxes'];trips+=a['trips']
        hist.update({int(k):v for k,v in a['histogram'].items()})
    return dict(cost=int(cost),boxMinutes=int(wait),boxes=int(boxes),trips=int(trips),
                meanWait=wait/boxes,p95Wait=percentile(hist),maxWait=max(hist))


def lagrangian_seed(costs, waits, budget):
    ids=np.arange(len(costs))
    best=np.argmin(waits,axis=1)
    assert int(waits[ids,best].sum())<=budget
    def cost(x):return int(costs[ids,x].sum())
    def waiting(x):return int(waits[ids,x].sum())
    low,high=0.,1.
    while waiting(np.argmin(costs+high*waits,axis=1))>budget:high*=2
    lower_bound=-float('inf')
    for _ in range(80):
        price=(low+high)/2
        candidate=np.argmin(costs+price*waits,axis=1)
        lower_bound=max(lower_bound,float(np.min(costs+price*waits,axis=1).sum()-price*budget))
        if waiting(candidate)<=budget:
            if (cost(candidate),waiting(candidate))<(cost(best),waiting(best)):best=candidate.copy()
            high=price
        else:low=price
    return best,dict(price=high,costLowerBound=lower_bound)


def improve(costs, waits, budget, seed):
    """Best improvement in one-group and two-distinct-group neighborhoods."""
    x=seed.copy();ids=np.arange(len(x));trace=[]
    for iteration in range(5000):
        cost=int(costs[ids,x].sum());waiting=int(waits[ids,x].sum());slack=budget-waiting
        assert slack>=0
        moves=[(i,j,int(costs[i,j]-costs[i,x[i]]),int(waits[i,j]-waits[i,x[i]]))
               for i in ids for j in range(costs.shape[1]) if j!=x[i]]
        best=None
        for i,j,dc,dw in moves:
            if dw<=slack and (dc<0 or (dc==0 and dw<0)):
                entry=(dc,dw,((int(i),j),))
                if best is None or entry<best:best=entry
        m=np.array(moves,dtype=np.int64)
        dc=m[:,2,None]+m[None,:,2];dw=m[:,3,None]+m[None,:,3]
        valid=(m[:,0,None]!=m[None,:,0])&(dw<=slack)&((dc<0)|((dc==0)&(dw<0)))
        if np.any(valid):
            best_cost=int(np.min(dc[valid]));ix=np.argwhere(valid&(dc==best_cost))
            a,b=min(map(tuple,ix),key=lambda p:(int(dw[p]),p))
            entry=(best_cost,int(dw[a,b]),tuple(sorted(((int(m[a,0]),int(m[a,1])),(int(m[b,0]),int(m[b,1]))))))
            if best is None or entry<best:best=entry
        if best is None:return x,trace,True
        for i,j in best[2]:x[i]=j
        trace.append(dict(iteration=iteration+1,costChange=best[0],waitChange=best[1],
                          changedGroups=[i for i,j in best[2]],cost=cost+best[0],boxMinutes=waiting+best[1]))
    return x,trace,False


def solve(groups, levels=LEVELS, exact=False):
    start=time.monotonic();costs,waits=arrays(groups,levels)
    budget=int(sum(g['alternatives']['60']['wait'] for g in groups))
    seed,dual=lagrangian_seed(costs,waits,budget)
    x,trace,local_optimal=improve(costs,waits,budget,seed)
    result=dict(levels=list(levels),budgetBoxMinutes=budget,baseline=evaluate(groups,[60]*len(groups)),
                lagrangian=evaluate(groups,[levels[i] for i in seed]),
                heuristic=evaluate(groups,[levels[i] for i in x]),
                assignment=[levels[i] for i in x],seedAssignment=[levels[i] for i in seed],
                moves=trace,locallyOptimal12=local_optimal,relaxation=dual)
    if exact:
        from scipy.optimize import Bounds,LinearConstraint,milp
        from scipy.sparse import csr_matrix,vstack
        n,k=costs.shape
        choice=csr_matrix((np.ones(n*k),(np.repeat(np.arange(n),k),np.arange(n*k))),shape=(n,n*k))
        matrix=vstack([choice,csr_matrix(waits.reshape(1,-1)/1000)])
        solved=milp(costs.ravel().astype(float),integrality=np.ones(n*k),bounds=Bounds(0,1),
                    constraints=LinearConstraint(matrix,np.r_[np.ones(n),-np.inf],np.r_[np.ones(n),budget/1000]),
                    options=dict(time_limit=30,mip_rel_gap=1e-9))
        check=dict(status=int(solved.status),message=solved.message,dualBound=float(solved.mip_dual_bound),
                   gap=float(solved.mip_gap))
        if solved.x is not None:
            chosen=np.rint(solved.x).astype(int).reshape(n,k)
            assert np.all(chosen.sum(axis=1)==1)
            exact_wait=int((chosen*waits).sum());assert exact_wait<=budget
            check.update(cost=int((chosen*costs).sum()),boxMinutes=exact_wait)
        result['integerReference']=check
    result['seconds']=time.monotonic()-start
    assert result['heuristic']['cost']<=result['lagrangian']['cost']
    assert result['heuristic']['boxMinutes']<=budget
    return result


def validation(train,test,levels=LEVELS):
    fitted=solve(train['groups'],levels)
    by_key={(g['origin'],g['dest'],g['cargo']):v for g,v in zip(train['groups'],fitted['assignment'])}
    seed_by_key={(g['origin'],g['dest'],g['cargo']):v for g,v in zip(train['groups'],fitted['seedAssignment'])}
    assignment=[by_key.get((g['origin'],g['dest'],g['cargo']),60) for g in test['groups']]
    seed_assignment=[seed_by_key.get((g['origin'],g['dest'],g['cargo']),60) for g in test['groups']]
    base=evaluate(test['groups'],[60]*len(assignment));actual=evaluate(test['groups'],assignment)
    return dict(train=[train['first'],train['lastExclusive']],test=[test['first'],test['lastExclusive']],
                baseline=base,heuristic=actual,lagrangian=evaluate(test['groups'],seed_assignment),
                savings=base['cost']-actual['cost'],savingsRate=1-actual['cost']/base['cost'],
                meanWaitChange=actual['meanWait']-base['meanWait'],
                testWaitBudgetSatisfied=actual['boxMinutes']<=base['boxMinutes'],
                unseenGroups=sum((g['origin'],g['dest'],g['cargo']) not in by_key for g in test['groups']),
                assignment=assignment,trainFit=fitted)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--test',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--exact',action='store_true')
    args=parser.parse_args();args.out.mkdir(parents=True,exist_ok=True)
    ds=Dataset(args.test);start=ds.start//1440*1440;end=ds.end+1
    cache=args.out/'window-cohorts.json'
    fingerprints={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
        [*sorted((args.test/'transfer_detail').glob('transfer_detail_*.csv')),args.test/'route.xlsx',args.test/'full_load.xlsx']}
    saved=json.loads(cache.read_text()) if cache.exists() else None
    if saved and saved.get('cohortVersion')==3 and saved['inputHashes']==fingerprints:
        cohorts=saved['cohorts']
    else:
        periods={'full':(start,end),'train21':(start,start+21*1440),'test10':(start+21*1440,end)}
        periods.update({f'week{i+1}':(start+i*7*1440,start+(i+1)*7*1440) for i in range(4)})
        cohorts={}
        for name,(first,last) in periods.items():
            cohorts[name]=cohort(ds,first,last);print('Built staging cohort',name,cohorts[name]['inputRows'],flush=True)
        cache.write_text(json.dumps(dict(cohortVersion=3,inputHashes=fingerprints,cohorts=cohorts),ensure_ascii=False,separators=(',',':')))
    variants={}
    for key,levels in LEVEL_SETS.items():
        variants[key]=dict(full=solve(cohorts['full']['groups'],levels,exact=args.exact),
                           holdout=validation(cohorts['train21'],cohorts['test10'],levels),
                           weekly=[validation(cohorts[f'week{i}'],cohorts[f'week{i+1}'],levels) for i in range(1,4)])
    full=variants['tiers-40-60-100']['full']
    holdout=variants['tiers-40-60-100']['holdout']
    weekly=variants['tiers-40-60-100']['weekly']
    result=dict(meta=dict(generatedAt=datetime.now(timezone.utc).isoformat(),inputRows=len(ds.frame),
                        boxes=int(ds.expected.sum()),inputHashes=fingerprints,cohortBasis='staging_time; complete tail settlement',
                        codeSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                        scope='relaxed per-lane deadlines; excluded from same-delta competition savings'),
                full=full,holdout=holdout,weekly=weekly,groups=cohorts['full']['groups'],variants=variants)
    (args.out/'window-search.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    with (args.out/'line-strategies.csv').open('w',newline='',encoding='utf-8-sig') as file:
        writer=csv.writer(file);writer.writerow(['origin','destination','cargo','chosen_minutes','validation_boxes','baseline_cost','scenario_cost','mean_wait','validation_status','scope'])
        key=lambda g:(g['origin'],g['dest'],g['cargo'])
        trained={key(g):t for g,t in zip(cohorts['train21']['groups'],holdout['trainFit']['assignment'])}
        tested={key(g):g for g in cohorts['test10']['groups']}
        for o,d,c in sorted(set(trained)|set(tested)):
            t=trained.get((o,d,c),60);g=tested.get((o,d,c));a=g['alternatives'][str(t)] if g else None
            writer.writerow([o,d,c,t,g['boxes'] if g else 0,g['alternatives']['60']['cost'] if g else 0,
                             a['cost'] if a else 0,a['wait']/g['boxes'] if g else '',
                             'verified_on_holdout' if g else 'no_holdout_demand','trained_first_21_days_tested_remaining_staging_cohort'])
    print('Full baseline/seed/local:',full['baseline']['cost'],full['lagrangian']['cost'],full['heuristic']['cost'],flush=True)
    print('Holdout savings:',holdout['savings'],'rate',holdout['savingsRate'],'waiting change',holdout['meanWaitChange'],flush=True)


if __name__=='__main__':main()
