"""Causal savings candidates ranked by the cost of completing the remaining work.

All loads are already on a platform at the decision minute. Future arrivals in
the lookahead are synthetic forecasts from the previous 60 minutes. They are
never assigned to real vehicles. See docs/heuristic-business.md for scope.
"""
from collections import defaultdict, deque
from itertools import permutations

from .engine import Trip, take


def direct_count(rows, capacity, delta):
    """Count FIFO direct batches, without constructing manifests."""
    count = used = 0
    deadline = -1
    for minute, quantity in rows:
        if not quantity:
            continue
        if used and minute > deadline:
            count += 1
            used = 0
        if not used:
            deadline = minute + delta
        loaded = min(capacity-used, quantity)
        used += loaded
        quantity -= loaded
        if used == capacity:
            count += 1
            used = 0
        if quantity:
            full, used = divmod(quantity, capacity)
            count += full
            if used:
                deadline = minute + delta
    return count + bool(used)


def remaining_rows(queue, removed):
    rows = []
    for minute, quantity, _ in queue:
        cut = min(removed, quantity)
        removed -= cut
        if quantity > cut:
            rows.append((minute, quantity-cut))
    assert removed == 0
    return rows


def patterns(dataset, dest, delta, max_origins):
    origins = sorted(o for o,d in dataset.std if d == dest)
    result = defaultdict(list)
    for size in range(2,max_origins+1):
        for route in permutations(origins,size):
            legs = list(zip(route,(*route[1:],dest)))
            if any(leg not in dataset.std for leg in legs):
                continue
            suffix = [0]*size
            total = 0
            for i in reversed(range(size)):
                total += dataset.std[legs[i]]
                suffix[i] = total
            if any(suffix[i] > dataset.std[o,dest]+delta for i,o in enumerate(route)):
                continue
            price = sum(dataset.cost[leg] for leg in legs)
            if price >= sum(dataset.cost[o,dest] for o in route):
                continue
            # For a faster indirect path we consider the ordinary direct due
            # minute. This is a heuristic restriction, not a bound on all routes.
            trigger = max(0,suffix[0]-dataset.std[route[0],dest])
            result[route[0],trigger].append((route,tuple(suffix),price))
    return origins,result


def loading_options(route, amounts, capacity):
    """Keep the anchor queue together, try both priorities at later pickups."""
    first = amounts[route[0]]
    if capacity-first < len(route)-1:
        return []
    result = set()
    for order in (route[1:],tuple(reversed(route[1:]))):
        loaded = {route[0]:first}
        left = capacity-first
        for i,o in enumerate(order):
            loaded[o] = min(amounts[o],left-(len(order)-i-1))
            left -= loaded[o]
        result.add(tuple(loaded[o] for o in route))
    return sorted(result)


def run_rollout(dataset, delta, recorder, use_forecast=True, max_origins=3, margin=.10,
                risk_rule='mean', protect_full=True, fractional_gate=True, warmup_minutes=7*1440):
    assert delta > 0 and max_origins in (2,3) and 0 <= margin < 1
    history_minutes, step = 60,15
    horizon = 2*delta
    scales = (.5,1.,1.5)
    recorder.parameters = dict(method='savings_with_direct_rollout',historyMinutes=history_minutes,
        forecastStep=step,horizonMinutes=horizon,scenarioMultipliers=scales,margin=margin,
        maxPickupOrigins=max_origins,useForecast=use_forecast,warmupMinutes=warmup_minutes,
        riskRule=risk_rule,protectNaturalFull=protect_full,fractionalGate=fractional_gate,
        information='only already-staged boxes reserved; trailing-rate synthetic future')
    for (dest,cargo),events in dataset.groups.items():
        origins,by_trigger = patterns(dataset,dest,delta,max_origins)
        queues = {o:deque() for o in origins}
        amounts = {o:0 for o in origins}
        histories = {o:deque() for o in origins}
        sums = {o:0 for o in origins}
        caps = {o:dataset.capacity(o,cargo) for o in origins}
        index = 0
        for minute in range(events[0][0],events[-1][0]+delta+1):
            changed = set()
            while index<len(events) and events[index][0]==minute:
                t,o,q,rid = events[index]
                queues[o].append([t,q,rid]); amounts[o] += q
                histories[o].append((t,q)); sums[o] += q
                changed.add(o); index += 1
            for o in sorted(changed):
                while amounts[o] >= caps[o]:
                    recorder.emit(Trip((o,),dest,cargo,minute,take(queues[o],caps[o]),'full'))
                    amounts[o] -= caps[o]
            forecasts,completion = {},{}

            def completion_cost(o, removed):
                key = o,removed
                if key in completion:
                    return completion[key]
                if o not in forecasts:
                    while histories[o] and histories[o][0][0] <= minute-history_minutes:
                        _,q = histories[o].popleft(); sums[o] -= q
                    rate = sums[o]/history_minutes if use_forecast else 0.
                    if use_forecast:
                        recorder.forecasts.append((o,dest,cargo,minute,horizon,rate*horizon))
                    scenarios = []
                    for scale in scales:
                        future,last = [],0
                        for h in range(step,horizon+step,step):
                            h = min(h,horizon)
                            cumulative = round(rate*h*scale)
                            if cumulative > last:
                                future.append((minute+h,cumulative-last))
                            last = cumulative
                        scenarios.append(future)
                    forecasts[o] = scenarios
                residual = remaining_rows(queues[o],removed)
                value = tuple(direct_count(residual+future,caps[o],delta)*dataset.cost[o,dest]
                              for future in forecasts[o])
                completion[key] = value
                return value

            candidates = []
            if minute >= dataset.start+warmup_minutes:
                for anchor in origins:
                    if not amounts[anchor]:
                        continue
                    slack = queues[anchor][0][0]+delta-minute
                    for route,suffix,price in by_trigger.get((anchor,slack),()):
                        recorder.gates['considered'] += 1
                        if any(not amounts[o] for o in route):
                            recorder.gates['no_stock'] += 1; continue
                        arrival = minute+suffix[0]
                        if any(arrival > queues[o][0][0]+delta+dataset.std[o,dest] for o in route):
                            recorder.gates['deadline'] += 1; continue
                        if protect_full and use_forecast:
                            natural_full=False
                            for o in route:
                                while histories[o] and histories[o][0][0] <= minute-history_minutes:
                                    _,q=histories[o].popleft();sums[o]-=q
                                due=max(0,queues[o][0][0]+delta-minute)
                                if due:
                                    recorder.forecasts.append((o,dest,cargo,minute,due,sums[o]/history_minutes*due))
                                if amounts[o]+sums[o]/history_minutes*due>=caps[o]:natural_full=True
                            if natural_full:
                                recorder.gates['protected_natural_full']+=1;continue
                        for quantities in loading_options(route,amounts,caps[anchor]):
                            before = [completion_cost(o,0) for o in route]
                            after = [completion_cost(o,q) for o,q in zip(route,quantities)]
                            if fractional_gate:
                                share=0.
                                for o,q in zip(route,quantities):
                                    due=max(0,queues[o][0][0]+delta-minute)
                                    prediction=sums[o]/history_minutes*due if use_forecast else 0.
                                    if use_forecast and due:
                                        recorder.forecasts.append((o,dest,cargo,minute,due,prediction))
                                    share+=dataset.cost[o,dest]*q/min(caps[o],amounts[o]+prediction)
                                if price>=share*(1-margin):
                                    recorder.gates['fractional_cost_rejected']+=1;continue
                            savings = tuple(sum(b[s]-a[s] for b,a in zip(before,after))-price for s in range(len(scales)))
                            expected = sum(savings)/len(scales)
                            if expected <= margin*price or (risk_rule=='worst' and min(savings)<0):
                                recorder.gates['future_cost_rejected'] += 1; continue
                            candidates.append((-expected,route,quantities,savings,price))
            used = set()
            for negative_gain,route,quantities,savings,price in sorted(candidates):
                if any(o in used for o in route):
                    recorder.gates['conflicting_selection'] += 1; continue
                loads = []
                for o,q in zip(route,quantities):
                    assert q <= amounts[o]
                    loads.extend(take(queues[o],q));amounts[o] -= q
                used.update(route)
                recorder.emit(Trip(route,dest,cargo,minute,loads,'forecast_completion_cost'))
                recorder.gates['partial_pickups'] += any(amounts[o] for o in route)
                recorder.gates['three_origin_trips'] += len(route)==3
                recorder.gates['predicted_saving_milli_yuan'] += round(-negative_gain*1000)
            for o in origins:
                if amounts[o] and minute >= queues[o][0][0]+delta:
                    recorder.emit(Trip((o,),dest,cargo,minute,take(queues[o],amounts[o]),'deadline'))
                    amounts[o] = 0
        assert not any(amounts.values())
    return recorder.finish()
