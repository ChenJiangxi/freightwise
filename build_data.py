"""Prepare the static dashboard from the official F2 kit and the two-route replay."""
import argparse
import bisect
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import pandas as pd


def summarize(frame):
    return [
        len(frame), int(frame.cost.sum()), int(frame['tail'].sum()), int(frame.tail_cost.sum()),
        int(frame.low.sum()), int(frame.low_cost.sum()), int(frame.low_catch.sum()),
        int(frame.near.sum()), int(frame.near_catch.sum()), int(frame.boxes.sum()),
        round(float(frame.ratio.mean()), 6),
    ]


def offline_pairs(tails, costs, minutes):
    # Preserve both original manifests. Each trip's earliest box sets the deadline.
    by_route = defaultdict(list)
    by_destination = defaultdict(set)
    for row in tails.itertuples():
        by_route[row.o, row.d, row.c].append(row)
        by_destination[row.d, row.c].add(row.o)
    dep = {key: [r.dep for r in rows] for key, rows in by_route.items()}
    candidates = []
    for (a, d, c), rows in by_route.items():
        for b in by_destination[d, c]:
            if (a, b) not in minutes or a == b or costs[a, b] >= costs[a, d]:
                continue
            leg = minutes[a, b]
            extra = leg + minutes[b, d] - minutes[a, d]
            other = (b, d, c)
            for r in rows:
                lower = r.latest + leg
                upper = r.dep - extra + leg
                if lower > upper:
                    continue
                start = bisect.bisect_left(dep[other], lower)
                stop = bisect.bisect_right(dep[other], upper + 60)
                for s in by_route[other][start:stop]:
                    if s.latest <= upper and r.boxes + s.boxes <= r.cap:
                        candidates.append((int(costs[a, d] - costs[a, b]), r.Index, s.Index, a, b, d, c))
    used = set()
    value = Counter()
    counts = Counter()
    for gain, i, j, a, b, d, c in sorted(candidates, reverse=True):
        if i in used or j in used:
            continue
        used.update((i, j))
        key = (a, b, d, c)
        value[key] += gain
        counts[key] += 1
    return dict(pairs=len(used)//2, savings=sum(value.values()),
                lanes=[[*k, counts[k], v] for k, v in value.most_common()])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('kit', type=Path)
    parser.add_argument('replay', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.kit / 'tools'))
    import f2common as common
    from simulate_no_pool import simulate_line
    data = args.kit / 'data'
    minutes, costs = common.load_routes(data)
    capacity = common.load_capacity(data)
    staged = common.load_transfer(data).sort_values(['m', 'file', 'line'])
    groups = []
    for (origin, destination, cls), g in staged.groupby(['origin_park_id', 'dest_park_id', 'cls']):
        rows = list(zip(g.m, g.box_qty, g.file, g.line))
        groups.append((int(origin), int(destination), cls, rows, g.m.to_numpy(),
                       np.r_[0, np.cumsum(g.box_qty.to_numpy())], {(f, n): t for t, _, f, n in rows}))
    baseline = pd.read_csv(next((args.kit / 'reference').glob('baseline_*.csv'))).set_index('delta_t')
    out = dict(deltas={}, classes=['repl', 'non', 'rbc'])
    for dt in range(20, 181, 20):
        all_trips = []
        for o, d, cls, rows, times, cumulative, release in groups:
            cap = capacity(o, cls)
            for dep_min, load in simulate_line(rows, cap, dt):
                boxes = sum(x for _, _, x in load)
                extra = cumulative[times.searchsorted(dep_min + 20, 'right')] - cumulative[times.searchsorted(dep_min, 'right')]
                latest = max(release[f, n] for f, n, _ in load) if dt == 60 else 0
                all_trips.append((o, d, cls, dep_min, boxes, cap, int(costs[o, d]), latest, int(extra)))
        v = pd.DataFrame(all_trips, columns='o d c dep boxes cap cost latest extra'.split())
        v['ratio'] = v.boxes / v.cap
        v['tail'] = v.boxes < v.cap
        v['low'] = v.ratio < .5
        v['near'] = v['tail'] & (v.ratio >= .8)
        v['tail_cost'] = v['tail'] * v.cost
        v['low_cost'] = v.low * v.cost
        reached = v.boxes + v.extra >= v.cap
        v['low_catch'] = v.low & reached
        v['near_catch'] = v.near & reached
        v['period'] = (v.dep % 1440) // 240
        totals = summarize(v)
        assert totals[0] == baseline.loc[dt, 'trips'] and totals[1] == baseline.loc[dt, 'total_cost']
        assert totals[2] == baseline.loc[dt, 'tail_trips'] and round(totals[-1], 4) == baseline.loc[dt, 'avg_load_rate']
        tails = v[v['tail']]
        bands = pd.cut(tails.ratio, [0,.25,.5,.8,1], right=False, labels=False)
        out['deltas'][dt] = dict(total=totals, bands=[int((bands == i).sum()) for i in range(4)],
            lanes=[[int(o),int(d),cls,*summarize(g),
                    [int(x) for x in g.groupby('period').low_cost.sum().reindex(range(6),fill_value=0)]]
                   for (o,d,cls),g in v.groupby(['o','d','c'])])
        if dt == 60:
            out['offline'] = offline_pairs(tails, costs, minutes)
        print(f'{dt} min · {totals[0]} trips', flush=True)
    alloc = pd.read_csv(args.replay/'alloc_pool_dt060.csv')
    trips = alloc.drop_duplicates('trip_id')
    pair_mask = trips.route == '25>24>1'
    replay_cost = sum(sum(costs[a,b] for a,b in zip(stops,stops[1:])) for stops in
                      (list(map(int, route.split('>'))) for route in trips.route))
    examples = alloc[(alloc.route == '25>24>1') & alloc.depart_times.str.startswith('25@2026-08-01 10:27')]
    assert len(examples.trip_id.unique()) == 1
    detail = pd.concat([pd.read_csv(f).assign(file=f.name,line=lambda x: x.index+2)
                        for f in (args.replay/'data/transfer_detail').glob('transfer_detail_*.csv')])
    example = examples.merge(detail,on=['file','line'])
    by_origin = example.groupby('origin_park_id').agg(boxes=('boxes','sum'),first=('staging_time','min'))
    out['replay'] = dict(trips=len(trips), cost=int(replay_cost), pools=int(pair_mask.sum()),
        first={int(o):[int(r.boxes),r['first'][-5:]] for o,r in by_origin.iterrows()},
        depart=str(examples.iloc[0].depart_times), price=[int(costs[a,b]) for a,b in [(25,1),(24,1),(25,24)]])
    args.out.write_text('window.DIAG_DATA='+json.dumps(out,ensure_ascii=False,separators=(',',':'))+';',encoding='utf8')


if __name__ == '__main__':
    main()
