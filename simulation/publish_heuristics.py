"""Build branch-only business snapshots from completed, verified experiments."""
import argparse
from datetime import datetime,timedelta,timezone
import hashlib
import json
from pathlib import Path
import re


def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as file:
        for block in iter(lambda:file.read(1024*1024),b''):h.update(block)
    return h.hexdigest()


def legacy_validation(row):
    def dates(pair):
        return [pair[0][:10],(datetime.fromisoformat(pair[1])-timedelta(days=1)).date().isoformat()]
    return dict(train=dates(row['train']),test=dates(row['test']),cohortTrain=row['train'],cohortTest=row['test'],
                baselineCost=row['baseline']['cost'],cost=row['heuristic']['cost'],savings=row['savings'],savingsRate=row['savingsRate'],
                baselineMeanWait=row['baseline']['meanWait'],meanWait=row['heuristic']['meanWait'],
                p95Wait=row['heuristic']['p95Wait'],maxWait=row['heuristic']['maxWait'],
                testWaitBudgetSatisfied=row['testWaitBudgetSatisfied'])


def publish(work,output):
    original=json.loads((output/'simulations.json').read_text())
    run_path=work/'full/heuristic-runs.json'
    runs=json.loads(run_path.read_text())
    window=json.loads((work/'window-search.json').read_text())
    cohorts=json.loads((work/'window-cohorts.json').read_text())
    development=json.loads((work/'development/heuristic-runs.json').read_text())
    assert window['meta']['inputHashes']==runs['meta']['inputHashes']==original['meta']['inputHashes']
    for name,value in runs['meta']['codeHashes'].items():assert digest(Path(__file__).parent/name)==value
    assert window['meta']['codeSha256']==digest(Path(__file__).with_name('window_search.py'))
    assert all(a['allocationAuditPassed'] for c in cohorts['cohorts'].values() for g in c['groups'] for a in g['alternatives'].values())
    validation={}
    for policy in ('rollout','rollout_blind'):
        records=json.loads((work/'full'/policy/'validation.json').read_text())
        assert len(records)==9 and {r['delta_t'] for r in records}==set(range(20,181,20))
        for record in records:
            run=next(r for r in runs['runs'] if r['policy']==policy and r['dt']==record['delta_t'])
            assert record['passed'] and record['total_cost']==run['cost']
            assert record['allocationSha256']==run['allocation']['sha256']
            run['verification']['official']=True
        validation[policy]=records
    log=(work/'truncation.log').read_text()
    match=re.search(r'比较文件数 (\d+)；比较车次数：完整运行 (\d+)、截断运行 (\d+)；差异车次数 (\d+)',log)
    assert match and int(match[1])==9 and int(match[2])==int(match[3])>0 and int(match[4])==0
    for r in runs['runs']:
        if r['policy']=='baseline':
            ref=next(x for x in original['runs'] if x['dt']==r['dt'] and x['policy']=='baseline')
            assert r['cost']==ref['cost'] and r['boxes']==ref['boxes'] and r['trips']==ref['trips']
    legacy=json.loads((output/'lane-windows.json').read_text())
    group_lookup={(g['o'],g['d'],g['cargo']):g for g in legacy['groups']}
    for group in window['groups']:
        old=group_lookup[group['origin'],group['dest'],group['cargo']]
        assert old['boxes']==group['boxes']
        for dt,a in group['alternatives'].items():
            i=legacy['meta']['dts'].index(int(dt))
            assert old['cost'][i]==a['cost'] and old['wait'][i]==a['wait'] and old['trips'][i]==a['trips']
    for key,variant in window['variants'].items():
        full=variant['full'];old=legacy['policies'][key]
        legacy['policies'][key]={**old,'price':full['relaxation']['price'],'cost':full['heuristic']['cost'],
            'meanWait':full['heuristic']['meanWait'],'savings':full['baseline']['cost']-full['heuristic']['cost'],
            'savingsRate':1-full['heuristic']['cost']/full['baseline']['cost'],
            'holdout':legacy_validation(variant['holdout']),'weekly':[legacy_validation(r) for r in variant['weekly']],
            'integerReference':full.get('integerReference'),'heuristicSearch':dict(moves=len(full['moves']),locallyOptimal12=full['locallyOptimal12'])}
    legacy['meta'].update(generatedAt=window['meta']['generatedAt'],cohortBasis=window['meta']['cohortBasis'],
        method='先按等待价格初始化，再做一组/两组换档局部搜索；各步不超训练等待预算。按入月台时间划分并完整结清同批货物。',
        validationVersion='staging_cohort_v1',heuristicCodeSha256=window['meta']['codeSha256'])
    (output/'lane-windows.json').write_text(json.dumps(legacy,ensure_ascii=False,separators=(',',':')))
    compact_groups=[]
    for group,delta in zip(window['groups'],window['full']['assignment']):
        alt=group['alternatives'][str(delta)];base=group['alternatives']['60']
        compact_groups.append(dict(origin=group['origin'],dest=group['dest'],cargo=group['cargo'],boxes=group['boxes'],
                                   delta=delta,cost=alt['cost'],baselineCost=base['cost'],savings=base['cost']-alt['cost'],
                                   meanWait=alt['wait']/group['boxes'],tripChange=alt['trips']-base['trips']))
    strategy=[]
    key=lambda g:(g['origin'],g['dest'],g['cargo'])
    trained={key(g):t for g,t in zip(cohorts['cohorts']['train21']['groups'],window['holdout']['trainFit']['assignment'])}
    tested={key(g):g for g in cohorts['cohorts']['test10']['groups']}
    for o,d,c in sorted(set(trained)|set(tested)):
        delta=trained.get((o,d,c),60);group=tested.get((o,d,c));alt=group['alternatives'][str(delta)] if group else None
        strategy.append(dict(origin=o,dest=d,cargo=c,delta=delta,boxes=group['boxes'] if group else 0,
                             baselineCost=group['alternatives']['60']['cost'] if group else 0,cost=alt['cost'] if alt else 0,
                             meanWait=alt['wait']/group['boxes'] if group else None,maxAllowedWait=delta,
                             validationStatus='verified_on_holdout' if group else 'no_holdout_demand'))
    window_view={k:window[k] for k in ('meta','full','holdout','weekly')}
    window_view.update(groups=compact_groups,strategyRows=strategy)
    mean=sum(r['savingsRate'] for r in runs['runs'] if r['policy']=='rollout')/9
    record=dict(meta=dict(generatedAt=datetime.now(timezone.utc).isoformat(),branch='feat/heuristic-business-optimization',
                         productionDeployed=False,inputRows=runs['meta']['inputRows'],boxes=runs['meta']['boxes'],
                         inputHashes=runs['meta']['inputHashes'],codeHashes=runs['meta']['codeHashes'],
                         windowCodeSha256=window['meta']['codeSha256'],sourceStart=original['meta']['sourceStart'],sourceEnd=original['meta']['sourceEnd'],
                         internalWindowAllocationAudit=True),windows=window_view,runs=runs['runs'],
                comparisons=dict(rolloutMeanSavingsRate=mean,adaptiveMeanSavingsRate=original['comparisons']['adaptive']['meanSavingsRate'],
                                 replaceDefault=False,reason='New heuristic did not beat existing adaptive mean across nine deltas.'),
                validation=validation,truncation=dict(passed=True,cut='2026-08-25 12:00',marginMinutes=0,comparedTrips=int(match[2]),log=log),
                development=development,complete=True,
                sources=[dict(title='Multiple-choice knapsack — Pisinger',url='https://www.sciencedirect.com/science/article/pii/037722179500015I'),
                         dict(title='Savings heuristic — Clarke & Wright',url='https://doi.org/10.1287/opre.12.4.568'),
                         dict(title='Rollout for stochastic vehicle routing — Goodson et al.',url='https://doi.org/10.1287/opre.1120.1127'),
                         dict(title='Adaptive large neighborhood search — Ropke & Pisinger',url='https://doi.org/10.1287/trsc.1050.0135')])
    (output/'heuristics.json').write_text(json.dumps(record,ensure_ascii=False,separators=(',',':')))
    (output/'heuristic-line-strategies.csv').write_bytes((work/'line-strategies.csv').read_bytes().replace(b'\r\n',b'\n'))
    print('Published branch snapshot: 18 official checks, 9 zero-margin truncation checks, 3 staging-cohort window searches.')


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--work',type=Path,required=True);p.add_argument('--out',type=Path,default=Path('data'))
    a=p.parse_args();publish(a.work,a.out)
