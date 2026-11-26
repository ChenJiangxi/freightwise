"""Build dated departure evidence from the official FIFO direct-dispatch simulator."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json

import numpy as np
import pandas as pd


@lru_cache(maxsize=100000)
def timestamp(minute):
    return (datetime(2026, 1, 1) + timedelta(minutes=int(minute))).strftime('%Y-%m-%d %H:%M')


def populate_diagnostics(db, staged, minutes, costs, capacity, baseline):
    from simulate_no_pool import simulate_line
    db.executescript("""
        CREATE TABLE diag_daily(dt INTEGER,day TEXT,o INTEGER,d INTEGER,cargo TEXT,trips INTEGER,cost INTEGER,tails INTEGER,low INTEGER,low_cost INTEGER,boxes INTEGER,load_sum REAL,wait_box_minutes INTEGER);
        CREATE INDEX diag_daily_filter ON diag_daily(dt,day,cargo);
        CREATE TABLE diag_hours(dt INTEGER,day TEXT,hour INTEGER,cargo TEXT,trips INTEGER,cost INTEGER,tails INTEGER,low_cost INTEGER,boxes INTEGER);
        CREATE INDEX diag_hours_filter ON diag_hours(dt,day,cargo);
        CREATE TABLE diag_wait(dt INTEGER,day TEXT,cargo TEXT,wait_minutes INTEGER,boxes INTEGER);
        CREATE INDEX diag_wait_filter ON diag_wait(dt,day,cargo);
        CREATE TABLE diag_trips(id TEXT PRIMARY KEY,o INTEGER,d INTEGER,cargo TEXT,depart TEXT,first_arrival TEXT,last_arrival TEXT,arrival TEXT,boxes INTEGER,cap INTEGER,cost INTEGER,follow20 INTEGER,first_ref TEXT,last_ref TEXT);
        CREATE INDEX diag_trips_time ON diag_trips(depart,cargo,o,d);
    """)
    groups=[]
    staged=staged.sort_values(['m','file','line'],kind='mergesort')
    for (o,d,c),g in staged.groupby(['origin_park_id','dest_park_id','cls']):
        rows=list(zip(g.m,g.box_qty,g.file,g.line))
        groups.append((int(o),int(d),c,rows,g.m.to_numpy(),
                       np.r_[0,np.cumsum(g.box_qty.to_numpy())],{(f,l):m for m,_,f,l in rows}))
    observed_end=int(staged.m.max())
    boundary=[]
    for dt in range(20,181,20):
        trips=[]
        waiting=Counter()
        evidence=[]
        for o,d,c,rows,times,cumulative,release in groups:
            cap=capacity(o,c)
            for index,(depart,load) in enumerate(simulate_line(rows,cap,dt)):
                boxes=sum(x for _,_,x in load)
                stamp=timestamp(depart)
                day=stamp[:10]
                weighted=0
                for file,line,count in load:
                    wait=int(depart-release[file,line])
                    assert 0<=wait<=dt
                    weighted+=wait*count
                    waiting[day,c,wait]+=count
                trips.append((day,int(stamp[11:13]),o,d,c,1,int(costs[o,d]),int(boxes<cap),
                              int(boxes<cap/2),int(costs[o,d]) if boxes<cap/2 else 0,
                              int(boxes),boxes/cap,weighted))
                if dt==60:
                    first=load[0][:2];last=load[-1][:2]
                    future=None
                    if depart+20<=observed_end:
                        future=int(cumulative[times.searchsorted(depart+20,'right')]-cumulative[times.searchsorted(depart,'right')])
                    evidence.append((f'N060-{o}-{d}-{c}-{index}',o,d,c,stamp,timestamp(release[first]),
                                     timestamp(release[last]),timestamp(depart+minutes[o,d]),int(boxes),cap,
                                     int(costs[o,d]),future,f'{first[0]}:{first[1]}',f'{last[0]}:{last[1]}'))
        frame=pd.DataFrame(trips,columns='day hour o d cargo trips cost tails low low_cost boxes load_sum wait_box_minutes'.split())
        assert frame.cost.sum()==baseline.loc[dt,'total_cost']
        assert frame.trips.sum()==baseline.loc[dt,'trips']
        assert frame.boxes.sum()==staged.box_qty.sum()
        daily=frame.groupby(['day','o','d','cargo'])[['trips','cost','tails','low','low_cost','boxes','load_sum','wait_box_minutes']].sum().reset_index()
        db.executemany('INSERT INTO diag_daily VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',((dt,*row) for row in daily.itertuples(index=False,name=None)))
        hourly=frame.groupby(['day','hour','cargo'])[['trips','cost','tails','low_cost','boxes']].sum().reset_index()
        db.executemany('INSERT INTO diag_hours VALUES(?,?,?,?,?,?,?,?,?)',((dt,*row) for row in hourly.itertuples(index=False,name=None)))
        db.executemany('INSERT INTO diag_wait VALUES(?,?,?,?,?)',((dt,day,c,wait,int(boxes)) for (day,c,wait),boxes in waiting.items()))
        if evidence:
            db.executemany('INSERT INTO diag_trips VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',evidence)
        after=frame[frame.day>staged.day.max()]
        boundary.append(dict(dt=dt,trips=int(after.trips.sum()),boxes=int(after.boxes.sum()),cost=int(after.cost.sum())))
        print(f'Dated evidence ΔT={dt}: {len(frame):,} trips',flush=True)
    meta=dict(
        generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'),
        sourceStart=timestamp(int(staged.m.min())),sourceEnd=timestamp(observed_end),
        departuresStart=db.execute('SELECT MIN(day) FROM diag_daily').fetchone()[0],
        departuresEnd=db.execute('SELECT MAX(day) FROM diag_daily').fetchone()[0],
        inputTimezone='unspecified',boundary=boundary,
        evidenceDt=60,calendarBasis='departure',
        checks=['nine_baseline_costs','nine_trip_counts','box_conservation','wait_deadlines'])
    db.execute('INSERT INTO payload VALUES(?,?)',('diagnostic_meta',json.dumps(meta,ensure_ascii=False,separators=(',',':'))))
    assert db.execute('SELECT SUM(boxes) FROM diag_wait WHERE dt=60').fetchone()[0]==int(staged.box_qty.sum())
    assert db.execute('SELECT SUM(cost),COUNT(*) FROM diag_trips').fetchone()==(int(baseline.loc[60,'total_cost']),int(baseline.loc[60,'trips']))
    return meta
