"""Select each upcoming week's rule using only the completed prior input week."""
from .engine import Dataset, Recorder, baseline_trips, run_online, stamp

WEEK=7*24*60


def make_calibration(dataset,dt):
    schedule=[dict(minute=dataset.start,activeAt=stamp(dataset.start),margin=None,
                   trainingStart=None,trainingEnd=None,costs={},selection='warmup_direct')]
    for current in range(dataset.start+WEEK,dataset.end+1,WEEK):
        observed=dataset.frame[(dataset.frame.m>=current-WEEK)&(dataset.frame.m<current)]
        if observed.empty:
            schedule.append(dict(minute=current,activeAt=stamp(current),margin=None,
                                 trainingStart=stamp(current-WEEK),trainingEnd=stamp(current-1),
                                 costs={},selection='no_history_direct'))
            continue
        past=Dataset(dataset.directory,observed)
        direct=Recorder(past,dt,'baseline')
        for trip in baseline_trips(past,dt):direct.emit(trip)
        direct_cost=direct.finish()['cost']
        options=[(direct_cost,0,None)]
        costs={'direct':direct_cost}
        for margin in (0.0,0.10,0.20):
            metric=run_online(past,dt,'guarded',Recorder(past,dt,'guarded'),margin)
            costs[str(margin)]=metric['cost']
            options.append((metric['cost'],1,margin))
        chosen=min(options)
        schedule.append(dict(minute=current,activeAt=stamp(current),margin=chosen[2],
                             trainingStart=stamp(current-WEEK),trainingEnd=stamp(current-1),
                             costs=costs,selection='direct' if chosen[2] is None else 'guarded'))
    return schedule
