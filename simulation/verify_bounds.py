"""Independent exhaustive-walk verification of saved cost-bound certificates.

Unlike the optimizer, this verifier uses no label dominance, pricing DP or LP.
All reverse walks that can start at a loaded source are traversed explicitly.
"""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
from fractions import Fraction
import hashlib
import json
from pathlib import Path

from .common import load_transfer, load_routes, load_capacity
from .reference import simulate_line


def verify(test, bound_path, simulation_path, out):
    saved = json.loads(bound_path.read_text())
    plans = json.loads(simulation_path.read_text())
    frame = load_transfer(test)
    std,cost = load_routes(test)
    cap = load_capacity(test)
    assert saved['inputRows']==len(frame) and saved['boxes']==int(frame.box_qty.sum())
    for filename,digest in saved['sourceHashes'].items():
        assert hashlib.sha256((test/filename).read_bytes()).hexdigest()==digest
        assert plans['meta']['inputHashes'][Path(filename).name]==digest
    assert saved['codeSha256']==hashlib.sha256(Path(__file__).with_name('bounds.py').read_bytes()).hexdigest()
    lanes = {tuple(key):[(int(t),int(q),'row',i) for i,(t,q) in enumerate(part.groupby('m').box_qty.sum().items())]
             for key,part in frame.groupby(['origin_park_id','dest_park_id','cls'])}
    parks = sorted({x for edge in std for x in edge})
    # Independent shortest-time computation (Bellman-Ford, not Floyd-Warshall).
    shortest = {}
    for source in parks:
        distance = {x:10**9 for x in parks}; distance[source]=0
        for _ in range(len(parks)-1):
            previous = distance.copy()
            for (a,b),t in std.items():distance[b]=min(distance[b],previous[a]+t)
        shortest.update({(source,x):v for x,v in distance.items()})
    incoming = defaultdict(list)
    for (a,b),t in std.items():incoming[b].append((a,t,int(cost[a,b])))
    checks = []
    for run in saved['runs']:
        dt = run['dt']
        total = Fraction()
        walks = 0
        direct = next(r for r in plans['runs'] if r['policy']=='baseline' and r['dt']==dt)
        offline = next(r for r in plans['runs'] if r['policy']=='offline' and r['dt']==dt)
        for group in run['groups']:
            d,c = group['dest'],group['cargo']
            origins = [x['origin'] for x in group['certificate']]
            maximum = max(cap(o,c) for o in parks)
            assert maximum==group['capacity']
            coeff = {x['origin']:x for x in group['certificate']}
            scale = group['certificateScale']
            numerical = Fraction()
            for o in origins:
                rows = lanes[o,d,c]
                w = dt+std[o,d]-shortest[o,d]
                reference_count = len(simulate_line(rows,maximum,w))
                weights = coeff[o]
                assert all(isinstance(w,int) and w>=0 for w in
                           [weights['visitWeight'],weights['volumeWeight'],*weights.get('gapWeights',[])])
                assert weights['visits']==reference_count
                quantity = sum(q for _,q,_,_ in rows)
                assert weights['boxes']==quantity
                numerical += Fraction(weights['visitWeight']*reference_count,scale)
                numerical += Fraction(weights['volumeWeight']*quantity,scale*maximum)
                if 'gapWeights' in weights:
                    times = [t for t,_,_,_ in rows]
                    for k,z,a in zip(group['gapCaps'],weights['gapWeights'],weights['gapTotals']):
                        amount = k+sum(min(b-a,k) for a,b in zip(times,times[1:]))
                        assert amount==a
                        numerical += Fraction(a*z,scale)
            assert numerical==Fraction(group['numerator'],group['denominator'])
            assert abs(float(numerical)-group['lowerBound'])<1e-6
            total += numerical
            feasible = next(g for g in offline['groups'] if g['dest']==d and g['cargo']==c)
            assert numerical<=feasible['cost']
            # A loaded first source must obey suffix <= its direct time + dt.
            limits = {o:std[o,d]+dt for o in origins}
            extension = {b:max(limits[o]-shortest[o,b] for o in origins) for b in parks}
            temporal = 'gapCaps' in group
            stack = [(d,0,0,0,0,frozenset())]
            while stack:
                node,h,price,charge,bonus,seen = stack.pop()
                walks += 1
                assert charge+bonus<=price*scale, (dt,d,c,node,h,charge+bonus,price*scale)
                for a,t,edge_cost in incoming[node]:
                    remain = h+t
                    if remain>extension[a]:continue
                    new_charge,new_bonus,new_seen = charge,bonus,seen
                    if a in limits and remain<=limits[a]:
                        weight = coeff[a]
                        new_bonus = max(bonus,weight['volumeWeight'])
                        if temporal:
                            new_charge += weight['visitWeight'] + sum(
                                z*(limits[a]-remain+k) for z,k in zip(weight['gapWeights'],group['gapCaps']))
                        elif a not in seen:
                            new_charge += weight['visitWeight']
                        new_seen = seen|{a}
                    stack.append((a,remain,price+edge_cost,new_charge,new_bonus,new_seen))
        assert abs(float(total)-run['lowerBound'])<1e-6
        checks.append(dict(dt=dt,groups=len(run['groups']),walks=walks,sourceVisitCountsMatched=True,
                           allWalkInequalitiesPassed=True,lowerBound=float(total),baselineCost=direct['cost'],
                           feasibleOfflineCost=offline['cost'],savingsUpperRate=1-float(total)/direct['cost']))
        print(f'Verified dt={dt}: {walks:,} walks, {len(run["groups"])} group bounds, all source counts and integer certificates.',flush=True)
    report = dict(passed=True,verifiedAt=datetime.now(timezone.utc).isoformat(),
                  boundsSha256=hashlib.sha256(bound_path.read_bytes()).hexdigest(),
                  verifierSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),runs=checks)
    out.write_text(json.dumps(report,ensure_ascii=False,indent=2))


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--test',type=Path,required=True)
    parser.add_argument('--bounds',type=Path,required=True)
    parser.add_argument('--simulations',type=Path,default=Path('data/simulations.json'))
    parser.add_argument('--out',type=Path,required=True)
    args = parser.parse_args()
    verify(args.test,args.bounds,args.simulations,args.out)
