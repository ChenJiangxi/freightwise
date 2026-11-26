"""Publish only independently verified optimization bounds to the website."""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path


def publish(bounds, verification, simulations, output, csv_output=None):
    raw = bounds.read_bytes()
    proof = json.loads(raw)
    check = json.loads(verification.read_text())
    plans = json.loads(simulations.read_text())
    assert check['passed'] and check['boundsSha256']==hashlib.sha256(raw).hexdigest()
    assert {r['dt'] for r in proof['runs']}==set(range(20,181,20))
    runs = []
    for bound in proof['runs']:
        dt = bound['dt']
        base = next(r for r in plans['runs'] if r['policy']=='baseline' and r['dt']==dt)
        feasible = next(r for r in plans['runs'] if r['policy']=='offline' and r['dt']==dt)
        online = next(r for r in plans['runs'] if r['policy']=='adaptive' and r['dt']==dt)
        groups = []
        for g in bound['groups']:
            bg = next(x for x in base['groups'] if (x['dest'],x['cargo'])==(g['dest'],g['cargo']))
            fg = next(x for x in feasible['groups'] if (x['dest'],x['cargo'])==(g['dest'],g['cargo']))
            assert g['lowerBound']<=fg['cost']<=bg['cost']
            groups.append(dict(dest=g['dest'],cargo=g['cargo'],costLowerBound=g['lowerBound'],
                               baselineCost=bg['cost'],offlineCost=fg['cost'],
                               unlocatedCost=fg['cost']-g['lowerBound']))
        runs.append(dict(dt=dt,costLowerBound=bound['lowerBound'],baselineCost=base['cost'],
                         offlineCost=feasible['cost'],onlineCost=online['cost'],
                         savingsUpperRate=1-bound['lowerBound']/base['cost'],
                         offlineSavingsRate=feasible['savingsRate'],onlineSavingsRate=online['savingsRate'],
                         unlocatedCost=feasible['cost']-bound['lowerBound'],groups=groups))
    result = dict(meta=dict(method='离线时间窗与多站路径对偶下界',generatedAt=proof['generatedAt'],
                           verifiedAt=check['verifiedAt'],sourceStart=plans['meta']['sourceStart'],
                           sourceEnd=plans['meta']['sourceEnd'],inputRows=proof['inputRows'],boxes=proof['boxes'],
                           certified=True,groups=sum(r['groups'] for r in check['runs']),
                           walks=sum(r['walks'] for r in check['runs']),boundsSha256=check['boundsSha256'],
                           codeSha256=proof['codeSha256'],verifierSha256=check['verifierSha256'],
                           oldFractionalLowerBound=plans['meta']['fractionalLowerBound'],
                           relaxations=['提前知道全月到货','同类统一使用最大车容量，放宽首发67限制',
                                        '使用必要时间窗约束，未逐车同时匹配各园区到货',
                                        '允许连续车次组合；整数效应仅通过必需车次数保留']),
                  meanSavingsUpperRate=sum(r['savingsUpperRate'] for r in runs)/9,runs=runs)
    output.write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')))
    with gzip.GzipFile(filename=str(output.with_name('optimization-bound-certificates.json.gz')),
                       mode='wb',mtime=0) as file:
        file.write(json.dumps(dict(bounds=proof,verification=check),ensure_ascii=False,separators=(',',':')).encode())
    if csv_output:
        with csv_output.open('w',newline='',encoding='utf-8-sig') as file:
            fields=['dt','baselineCost','onlineCost','offlineCost','costLowerBound',
                    'onlineSavingsRate','offlineSavingsRate','savingsUpperRate','unlocatedCost']
            writer=csv.DictWriter(file,fields,extrasaction='ignore');writer.writeheader();writer.writerows(runs)
    print(json.dumps(dict(verifiedGroups=result['meta']['groups'],exhaustiveWalks=result['meta']['walks'],
                          meanUpperRate=result['meanSavingsUpperRate']),ensure_ascii=False))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--bounds',type=Path,required=True)
    p.add_argument('--verification',type=Path,required=True)
    p.add_argument('--simulations',type=Path,default=Path('data/simulations.json'))
    p.add_argument('--out',type=Path,default=Path('data/optimization-bounds.json'))
    p.add_argument('--csv',type=Path)
    a=p.parse_args()
    publish(a.bounds,a.verification,a.simulations,a.out,a.csv)
