"""Construct physically feasible hindsight pairings of unchanged baseline manifests."""
from bisect import bisect_left, bisect_right
from collections import defaultdict
from .engine import Trip


def pair_baseline(dataset,dt,trips,recorder):
    tails=defaultdict(list)
    origins=defaultdict(set)
    facts={}
    for index,trip in enumerate(trips):
        o=trip.origins[0]
        cap=dataset.capacity(o,trip.cargo)
        amount=sum(q for _,q in trip.loads)
        if amount==cap:continue
        released=[dataset.records[r][0] for r,_ in trip.loads]
        assert min(released)+dt==trip.depart
        key=(o,trip.dest,trip.cargo)
        tails[key].append(index)
        origins[trip.dest,trip.cargo].add(o)
        facts[index]=(amount,cap,max(released))
    departures={key:[trips[i].depart for i in values] for key,values in tails.items()}
    candidates=[]
    for (a,d,c),indices in tails.items():
        for b in sorted(origins[d,c]):
            if a==b or (a,b) not in dataset.std:continue
            gain=dataset.cost[a,d]-dataset.cost[a,b]
            extra=dataset.std[a,b]+dataset.std[b,d]-dataset.std[a,d]
            if gain<=0 or extra>dt:continue
            leg=dataset.std[a,b]
            bkey=(b,d,c)
            for i in indices:
                amount,cap,lower=facts[i]
                upper=trips[i].depart-extra
                if lower>upper:continue
                start=bisect_left(departures[bkey],lower+leg)
                stop=bisect_right(departures[bkey],upper+leg+dt)
                for j in tails[bkey][start:stop]:
                    other,_,b_latest=facts[j]
                    if other+amount<=cap and b_latest<=upper+leg:
                        candidates.append((gain,i,j))
    used=set()
    selected=[]
    for gain,i,j in sorted(candidates,reverse=True):
        if i in used or j in used:continue
        used.update((i,j))
        a,b=trips[i],trips[j]
        depart=max(facts[i][2],facts[j][2]-dataset.std[a.origins[0],b.origins[0]])
        selected.append(Trip((a.origins[0],b.origins[0]),a.dest,a.cargo,depart,a.loads+b.loads,'hindsight_manifest_pair'))
    for index,trip in enumerate(trips):
        if index not in used:recorder.emit(trip)
    for trip in selected:recorder.emit(trip)
    recorder.gates['feasible_oriented_pairs']=len(candidates)
    recorder.gates['selected_disjoint_pairs']=len(selected)
    return recorder.finish()
