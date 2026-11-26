"""Assemble verified, compact simulation results for the analysis website."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re

POLICIES={
    'baseline':dict(name='全部直发',information='官方对照',description='同线同类先到先装，满载即发；最早一箱到等待上限时发尾车。'),
    'current':dict(name='当前库存拼车',information='当前信息',description='在最晚可绕行时刻，用当前同类库存尝试两园区集货，按单次价差选择不冲突组合。'),
    'buffered':dict(name='同规则关闭预测',information='消融对照',description='沿用 10% 费用门槛与相同保护判断，将未来到货预测置为零。'),
    'guarded':dict(name='历史保护·固定10%',information='历史信息',description='按最近 60 分钟同线同类到货速率预测。保护预计会自然装满的队列，并要求拼车费用低于当前货物预测直发分摊费用的 90%。'),
    'adaptive':dict(name='滚动校准策略',information='此前一周校准',description='首七天全部直发；其后每七天只用此前七天的货物回放比较直发及 0%、10%、20% 缓冲，选择历史成本最低的规则用于后续期间。'),
    'offline':dict(name='事后合法配对',information='全月已知信息',description='保留直发车的原装箱清单，在容量与截止时间内按价差贪心选择互不重复的两车配对。用于探索可行机会。'),
}


def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as file:
        for block in iter(lambda:file.read(1024*1024),b''):h.update(block)
    return h.hexdigest()


def collect(args):
    full=args.work/'full'
    runs=json.loads((full/'full_results.json').read_text())
    weeks=json.loads((full/'weeks.json').read_text())
    meta=json.loads((full/'experiment.json').read_text())
    core=('engine.py','calibration.py','common.py','reference.py')
    meta['codeHashes']={name:meta['codeHashes'][name] for name in core}
    for name,value in meta['codeHashes'].items():
        assert digest(Path(__file__).resolve().parent/name)==value, f'Policy code changed: {name}'

    wanted={(dt,p) for dt in range(20,181,20) for p in POLICIES}
    assert {(r['dt'],r['policy']) for r in runs}==wanted and len(runs)==54
    validation={}
    for policy in POLICIES:
        if policy=='baseline':continue
        path=full/policy/'validation.json'
        records=json.loads(path.read_text()) if path.exists() else []
        validation[policy]=records
        for r in runs:
            if r['policy']!=policy:continue
            match=next((v for v in records if v['delta_t']==r['dt']),None)
            if match:
                assert match['passed'] and match['total_cost']==r['cost']
                assert match['allocationSha256']==r['allocation']['sha256']
                if args.verify_files:
                    assert digest(full/policy/r['allocation']['file'])==r['allocation']['sha256']
                r['verification']['official']=True
                r['verification']['validatorSha256']=match['validatorSha256']
    truncations={}
    for policy,filename in [('guarded','truncation.log'),('adaptive','adaptive-truncation.log')]:
        log=args.work/filename
        text=log.read_text() if log.exists() else ''
        matched=sorted(set(map(int,re.findall(r'alloc_pool_dt(\d{3})\.csv: 一致',text))))
        summary=re.search(r'比较文件数 (\d+)；比较车次数：完整运行 (\d+)、截断运行 (\d+)；差异车次数 (\d+)',text)
        passed=bool(summary and matched==list(range(20,181,20)) and int(summary[4])==0 and int(summary[2])>0)
        truncations[policy]=dict(passed=passed,cut='2026-08-25 12:00',marginMinutes=0,files=matched,
                                comparedTrips=int(summary[2]) if summary else 0,log=text)
    truncation=truncations['adaptive']
    comparisons={}
    for policy in POLICIES:
        rates=[]
        for r in runs:
            if r['policy']!=policy:continue
            base=next(x for x in runs if x['dt']==r['dt'] and x['policy']=='baseline')
            r['savings']=base['cost']-r['cost']
            r['savingsRate']=r['savings']/base['cost']
            rates.append(r['savingsRate'])
            lookup={(g['dest'],g['cargo']):g for g in base['groups']}
            for g in r['groups']:
                bg=lookup[g['dest'],g['cargo']]
                g['baselineCost']=bg['cost']
                g['savings']=bg['cost']-g['cost']
                g['savingsRate']=g['savings']/bg['cost']
        comparisons[policy]=dict(meanSavingsRate=sum(rates)/len(rates))
    complete=all(v['passed'] for v in truncations.values()) and all(
        {r['delta_t'] for r in records}==set(range(20,181,20)) and len(records)==9 and all(r['passed'] for r in records)
        for records in validation.values()) and all(r['verification']['official'] for r in runs if r['policy']!='baseline')
    input_files=[*sorted((args.test/'transfer_detail').glob('transfer_detail_*.csv')),
                 args.test/'route.xlsx',args.test/'full_load.xlsx']
    meta['inputHashes']={p.name:digest(p) for p in input_files}
    meta['assembledAt']=datetime.now(timezone.utc).isoformat(timespec='seconds')
    result=dict(meta=meta,policies=POLICIES,runs=runs,weeks=weeks,comparisons=comparisons,
                validation=validation,truncation=truncation,truncations=truncations,complete=complete)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    temporary=args.out.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')))
    temporary.replace(args.out)
    status=truncation['passed']
    print(f'{len(runs)} runs; official checks {sum(len(v) for v in validation.values())}/45; truncation={status}; complete={complete}')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--work',type=Path,required=True)
    p.add_argument('--test',type=Path,required=True)
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--verify-files',action='store_true')
    collect(p.parse_args())
