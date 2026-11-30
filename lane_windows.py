"""LEGACY departure-date diagnostic; not a same-cargo holdout validation.

Use simulation.window_search and simulation.publish_heuristics for the current
staging-cohort experiments. The default legacy output cannot replace that snapshot.

Per-lane waiting limits: how much direct-shipping cost changes when each lane × cargo
group gets its own ΔT instead of one network-wide value.

Direct shipping treats every lane × cargo group independently, so the cost and the
box-weighted waiting time of any per-group assignment are sums of the per-group results
already stored in diag_daily (one full-month “全部直发” run per ΔT, 9 levels).

For a price λ (yuan per box-minute of waiting) each group picks the allowed ΔT that
minimises cost + λ × waiting. Sweeping λ traces the best cost for every average wait;
the headline compares policies at the same network average wait as uniform ΔT = 60.

Per-group limits above the uniform ΔT relax the timing constraint for those lanes, so
these results are reported separately from same-ΔT savings.

    python lane_windows.py --db data/center.sqlite3 --out data/lane-windows-legacy.json

Standard library only.
"""
import argparse
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import sqlite3

BASE_DT = 60
TIER_SETS = {
    'tiers-40-60-100': {'name': '三档 40 / 60 / 100 分钟', 'levels': [40, 60, 100]},
    'tiers-40-80-120': {'name': '三档 40 / 80 / 120 分钟', 'levels': [40, 80, 120]},
    'levels-20-120': {'name': '每组在 20–120 分钟六档中任选', 'levels': [20, 40, 60, 80, 100, 120]},
}
RECOMMENDED = 'tiers-40-60-100'


def load(db, first=None, last=None):
    """Per-group totals for departures between first and last (inclusive dates)."""
    where, args = [], []
    if first:
        where.append('day>=?')
        args.append(first)
    if last:
        where.append('day<=?')
        args.append(last)
    sql = ('SELECT dt,o,d,cargo,SUM(cost),SUM(trips),SUM(boxes),SUM(wait_box_minutes) FROM diag_daily'
           + (' WHERE ' + ' AND '.join(where) if where else '') + ' GROUP BY dt,o,d,cargo')
    groups = defaultdict(lambda: {'cost': {}, 'trips': {}, 'wait': {}, 'boxes': 0})
    for dt, o, d, cargo, cost, trips, boxes, wait in db.execute(sql, args):
        g = groups[(o, d, cargo)]
        g['cost'][dt], g['trips'][dt], g['wait'][dt] = cost, trips, wait
        if dt == BASE_DT:
            g['boxes'] = boxes
    return groups


def choose(groups, price, levels):
    """Each group's ΔT minimising cost + price × box-minutes (ties → shorter limit)."""
    return {key: min(levels, key=lambda t: (g['cost'].get(t, 0) + price * g['wait'].get(t, 0), t))
            for key, g in groups.items()}


def evaluate(groups, assignment):
    cost = sum(g['cost'].get(assignment[k], 0) for k, g in groups.items())
    wait = sum(g['wait'].get(assignment[k], 0) for k, g in groups.items())
    boxes = sum(g['boxes'] for g in groups.values())
    return {'cost': cost, 'meanWait': wait / boxes if boxes else None, 'boxes': boxes}


def uniform(groups, dt):
    return evaluate(groups, {k: dt for k in groups})


def price_for_wait(groups, target, levels):
    """Smallest price whose assignment keeps the mean wait at or below target."""
    low, high = 0.0, 10.0
    for _ in range(60):
        mid = (low + high) / 2
        if evaluate(groups, choose(groups, mid, levels))['meanWait'] > target:
            low = mid
        else:
            high = mid
    return high


def matched_policy(groups, levels):
    """Assignment with the same mean wait as uniform ΔT = 60 on the same departures."""
    base = uniform(groups, BASE_DT)
    price = price_for_wait(groups, base['meanWait'], levels)
    assignment = choose(groups, price, levels)
    return price, assignment, base, evaluate(groups, assignment)


def holdout(db, levels, train, test):
    """Choose limits on the training departures, then score them on the test departures."""
    train_groups, test_groups = load(db, *train), load(db, *test)
    price, assignment, _, _ = matched_policy(train_groups, levels)
    for key in test_groups:
        assignment.setdefault(key, BASE_DT)  # groups unseen in training keep the current limit
    base = uniform(test_groups, BASE_DT)
    result = evaluate(test_groups, assignment)
    return {
        'train': list(train), 'test': list(test), 'price': price,
        'baselineCost': base['cost'], 'cost': result['cost'],
        'savings': base['cost'] - result['cost'],
        'savingsRate': (base['cost'] - result['cost']) / base['cost'] if base['cost'] else None,
        'baselineMeanWait': base['meanWait'], 'meanWait': result['meanWait'],
    }


def percentile(hist, q):
    total = sum(boxes for _, boxes in hist)
    running = 0
    for minutes, boxes in hist:
        running += boxes
        if running >= q * total:
            return minutes
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--db', type=Path, default=Path('data/center.sqlite3'))
    parser.add_argument('--out', type=Path, default=Path('data/lane-windows-legacy.json'))
    args = parser.parse_args()
    db = sqlite3.connect(args.db.resolve().as_uri() + '?mode=ro', uri=True)

    days = [row[0] for row in db.execute('SELECT DISTINCT day FROM diag_daily ORDER BY day')]
    dts = [row[0] for row in db.execute('SELECT DISTINCT dt FROM diag_daily ORDER BY dt')]
    first, last = date.fromisoformat(days[0]), date.fromisoformat(days[-1])
    split = (first + timedelta(days=20)).isoformat()
    weeks = [((first + timedelta(days=7 * i)).isoformat(), (first + timedelta(days=7 * i + 6)).isoformat())
             for i in range(4) if first + timedelta(days=7 * i + 6) <= last]

    groups = load(db)
    uniform_rows = []
    for dt in dts:
        hist = db.execute('SELECT wait_minutes,SUM(boxes) FROM diag_wait WHERE dt=? GROUP BY wait_minutes ORDER BY wait_minutes', (dt,)).fetchall()
        row = uniform(groups, dt)
        uniform_rows.append({'dt': dt, 'cost': row['cost'], 'meanWait': row['meanWait'], 'p95Wait': percentile(hist, 0.95),
                             'trips': sum(g['trips'].get(dt, 0) for g in groups.values())})

    policies = {}
    for key, spec in TIER_SETS.items():
        levels = spec['levels']
        price, assignment, base, result = matched_policy(groups, levels)
        policies[key] = {
            **spec,
            'price': price,
            'cost': result['cost'],
            'meanWait': result['meanWait'],
            'savings': base['cost'] - result['cost'],
            'savingsRate': (base['cost'] - result['cost']) / base['cost'],
            'holdout': holdout(db, levels, (days[0], split), ((first + timedelta(days=21)).isoformat(), days[-1])),
            'weekly': [holdout(db, levels, a, b) for a, b in zip(weeks, weeks[1:])],
        }

    sources = json.loads(db.execute("SELECT body FROM payload WHERE name='sources'").fetchone()[0])
    digest = hashlib.sha256(args.db.read_bytes()).hexdigest()
    snapshot = {
        'meta': {
            'generatedAt': datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
            'database': args.db.name, 'databaseSha256': digest, 'analysisGeneratedAt': sources.get('generatedAt'),
            'sourceStart': sources.get('sourceStart'), 'sourceEnd': sources.get('sourceEnd'),
            'departuresStart': days[0], 'departuresEnd': days[-1],
            'baseDt': BASE_DT, 'dts': dts, 'recommended': RECOMMENDED,
            'method': '每组按“运费 + 价格 × 箱·分钟等待”最小选档；价格取使全网平均等待等于统一 60 分钟的值。',
        },
        'uniform': uniform_rows,
        'policies': policies,
        'groups': [
            {'o': o, 'd': d, 'cargo': cargo, 'boxes': g['boxes'],
             'cost': [g['cost'].get(dt, 0) for dt in dts],
             'trips': [g['trips'].get(dt, 0) for dt in dts],
             'wait': [g['wait'].get(dt, 0) for dt in dts]}
            for (o, d, cargo), g in sorted(groups.items())
        ],
    }
    args.out.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')))
    rec = policies[RECOMMENDED]
    print(f"{args.out}: {rec['name']} saves {rec['savings']:,} ({rec['savingsRate']:.2%}) at mean wait "
          f"{rec['meanWait']:.2f}; holdout {rec['holdout']['savingsRate']:.2%}")


if __name__ == '__main__':
    main()
