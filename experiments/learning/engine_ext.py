"""simulation/engine.py 的扩展副本（不修改主线文件）。

复制自 main 的 simulation/engine.py，带 `# [forecast]` 注释的行是新增的可选扩展：
  - policy='forecast' / 'oracle'：与 guarded 规则相同，只把预测换成可插拔 predictor；
  - policy='gate'：学习门控，gate(...) 给每个拼车候选打分，分数 > 0 才拼。
不用新 policy 时，current/buffered/guarded/adaptive 的成本和逐车明细与 main 完全一致
（回归检查见 README）。说明见 experiments/learning/README.md。
"""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import lru_cache
import csv
import hashlib
import json
import math
from pathlib import Path

import numpy as np

import sys as _sys
_sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # 仓库根目录，便于导入主线 simulation 包
from simulation.common import ALLOC_COLS, load_capacity, load_routes, load_transfer
from simulation.reference import simulate_line

PREDICTOR_POLICIES = ('forecast', 'oracle')  # [forecast]
GATE_POLICIES = ('gate',)  # [forecast] 学习门控：gate(...) 给每个候选打分，分数>0 才拼


@lru_cache(maxsize=200000)
def stamp(minute):
    return (datetime(2026,1,1)+timedelta(minutes=int(minute))).strftime('%Y-%m-%d %H:%M')


@dataclass
class Trip:
    origins: tuple
    dest: int
    cargo: str
    depart: int
    loads: list
    reason: str


class Dataset:
    def __init__(self, directory, frame=None):
        self.directory=Path(directory)
        self.frame=load_transfer(directory) if frame is None else frame.copy()
        self.frame=self.frame.sort_values(['m','file','line'],kind='mergesort').reset_index(drop=True)
        if self.frame.empty:
            raise ValueError('The simulation needs at least one input row.')
        self.std,self.cost=load_routes(directory)
        self.capacity=load_capacity(directory)
        self.records=list(self.frame[['m','box_qty','origin_park_id','dest_park_id','cls','file','line']].itertuples(index=False,name=None))
        self.expected=self.frame.box_qty.to_numpy(dtype=np.int64)
        self.start=int(self.frame.m.min())
        self.end=int(self.frame.m.max())
        self.groups={}
        self.lanes={}
        for (d,c),group in self.frame.groupby(['dest_park_id','cls']):
            self.groups[int(d),c]=[(int(r.m),int(r.origin_park_id),int(r.box_qty),int(r.Index)) for r in group.itertuples()]
        for (o,d,c),group in self.frame.groupby(['origin_park_id','dest_park_id','cls']):
            self.lanes[int(o),int(d),c]=[(int(r.m),int(r.box_qty),int(r.Index),0) for r in group.itertuples()]
        for o,d,c in self.lanes:
            if (o,d) not in self.std:
                raise ValueError(f'Missing direct route {o}>{d}')

    def future_boxes(self,o,d,c,t,horizon):
        """Evaluation only. This function is never called by a dispatch policy."""
        if t+horizon>self.end:
            return None
        if not hasattr(self,'_cumulative'):
            self._cumulative={}
            for key,rows in self.lanes.items():
                self._cumulative[key]=(np.array([r[0] for r in rows]),np.r_[0,np.cumsum([r[1] for r in rows])])
        times,cumulative=self._cumulative[o,d,c]
        return int(cumulative[times.searchsorted(t+horizon,'right')]-cumulative[times.searchsorted(t,'right')])

    def fractional_bound(self):
        parks=sorted({p for pair in self.cost for p in pair})
        dist={(a,b):self.cost.get((a,b),math.inf) for a in parks for b in parks}
        for a in parks:dist[a,a]=0
        for k in parks:
            for a in parks:
                for b in parks:
                    dist[a,b]=min(dist[a,b],dist[a,k]+dist[k,b])
        maximum={c:max(self.capacity(o,c) for o in parks) for c in self.frame.cls.unique()}
        return sum(sum(row[1] for row in rows)*dist[o,d]/maximum[c] for (o,d,c),rows in self.lanes.items())


def baseline_trips(dataset,dt):
    for (o,d,c),rows in dataset.lanes.items():
        cap=dataset.capacity(o,c)
        for depart,loaded in simulate_line(rows,cap,dt):
            loads=[(row_id,boxes) for row_id,_,boxes in loaded]
            reason='full' if sum(q for _,q in loads)==cap else 'deadline'
            yield Trip((o,),d,c,depart,loads,reason)


def take(queue,amount):
    result=[]
    while amount:
        row=queue[0]
        count=min(amount,row[1])
        result.append((row[2],count))
        row[1]-=count
        amount-=count
        if row[1]==0:queue.popleft()
    return result


class Recorder:
    def __init__(self,dataset,dt,policy,out=None):
        self.data=dataset
        self.dt=dt
        self.policy=policy
        self.out=Path(out) if out else None
        self.allocated=np.zeros(len(dataset.records),dtype=np.int64)
        self.totals=Counter()
        self.groups=defaultdict(Counter)
        self.delay=Counter()
        self.wait=Counter()
        self.examples={}
        self.gates=Counter()
        self.forecasts=[]
        self.parameters={}
        self.handle=None
        self.writer=None
        if self.out:
            self.out.mkdir(parents=True,exist_ok=True)
            self.handle=(self.out/f'alloc_pool_dt{dt:03d}.csv').open('w',newline='',encoding='utf-8')
            self.writer=csv.writer(self.handle)
            self.writer.writerow(ALLOC_COLS)

    def emit(self,trip):
        ds=self.data
        path=(*trip.origins,trip.dest)
        departures={trip.origins[0]:trip.depart}
        current=trip.depart
        for a,b in zip(path,path[1:]):
            if (a,b) not in ds.std:raise AssertionError('Invalid route')
            current+=ds.std[a,b]
            departures[b]=current
        arrival=current
        count=sum(q for _,q in trip.loads)
        cap=ds.capacity(trip.origins[0],trip.cargo)
        assert 0<count<=cap
        cost=sum(ds.cost[a,b] for a,b in zip(path,path[1:]))
        key=(trip.dest,trip.cargo)
        trip_id=f'{self.policy}-{self.dt:03d}-{self.totals["trips"]+1}'
        route='>'.join(map(str,path))
        times='|'.join(f'{o}@{stamp(departures[o])}' for o in trip.origins)
        sample=[]
        for rid,q in trip.loads:
            minute,_,o,d,c,file,line=ds.records[rid]
            assert isinstance(q,(int,np.integer)) and q>0
            assert c==trip.cargo and d==trip.dest and o in trip.origins
            assert minute<=departures[o]
            assert arrival<=minute+self.dt+ds.std[o,d]
            if self.policy in ('current','buffered','guarded','adaptive')+PREDICTOR_POLICIES+GATE_POLICIES:  # [forecast]
                assert minute<=trip.depart
            self.allocated[rid]+=q
            delay=arrival-minute-ds.std[o,d]
            wait=departures[o]-minute
            self.delay[int(delay)]+=q
            self.wait[int(wait)]+=q
            self.totals['delay_box_minutes']+=delay*q
            self.totals['wait_box_minutes']+=wait*q
            if self.writer:self.writer.writerow((self.dt,'pool',trip_id,route,times,file,line,q))
            if len(trip.origins)>1 and key not in self.examples:
                sample.append(dict(file=file,line=int(line),boxes=int(q),origin=int(o),staging=stamp(minute),pickup=stamp(departures[o])))
        for target in (self.totals,self.groups[key]):
            target['cost']+=cost
            target['trips']+=1
            target['boxes']+=count
            target['tails']+=count<cap
            target['pools']+=len(trip.origins)>1
            target['load_sum']+=count/cap
        if len(trip.origins)>1 and key not in self.examples:
            self.examples[key]=dict(tripId=trip_id,route=route,depart=stamp(trip.depart),departures=times,arrival=stamp(arrival),
                cargo=trip.cargo,boxes=count,capacity=cap,cost=cost,reason=trip.reason,manifest=sample)

    def finish(self):
        if self.handle:self.handle.close()
        assert np.array_equal(self.allocated,self.data.expected),'Allocation conservation failed'
        total=int(self.allocated.sum())
        def p95(hist):
            cumulative=0
            for minute,count in sorted(hist.items()):
                cumulative+=count
                if cumulative>=total*.95:return minute
            return None
        result=dict(dt=self.dt,policy=self.policy,cost=round(float(self.totals['cost']),2),trips=self.totals['trips'],
            pools=self.totals['pools'],tails=self.totals['tails'],boxes=total,
            avgLoad=self.totals['load_sum']/self.totals['trips'],
            meanDelay=self.totals['delay_box_minutes']/total,p95Delay=p95(self.delay),
            meanWait=self.totals['wait_box_minutes']/total,p95Wait=p95(self.wait),
            parameters=self.parameters,gates=dict(self.gates),groups=[dict(dest=d,cargo=c,**v) for (d,c),v in sorted(self.groups.items())],
            examples=list(self.examples.values()),verification=dict(internal=True,official=False))
        if self.forecasts:
            numerator=denominator=count=censored=0
            for f in self.forecasts:
                o,d,c,t,h,pred=f
                truth=self.data.future_boxes(o,d,c,t,h)
                if truth is None:censored+=1;continue
                numerator+=abs(pred-truth);denominator+=truth;count+=1
            result['forecast']=dict(calls=len(self.forecasts),evaluated=count,censored=censored,
                wmape=numerator/denominator if denominator else None,windowMinutes=60)
            if self.out:
                with (self.out/f'forecast_dt{self.dt:03d}.csv').open('w',newline='',encoding='utf-8') as file:
                    writer=csv.writer(file)
                    writer.writerow(['delta_t','forecast_time','route','goods_class','window_start','window_end','pred_boxes'])
                    for o,d,c,t,h,pred in self.forecasts:
                        writer.writerow([self.dt,stamp(t),f'{o}>{d}',c,stamp(t+1),stamp(t+h),round(pred,6)])
        if self.out:
            allocation=self.out/f'alloc_pool_dt{self.dt:03d}.csv'
            digest=hashlib.sha256()
            with allocation.open('rb') as file:
                for block in iter(lambda:file.read(1024*1024),b''):digest.update(block)
            result['allocation']=dict(file=allocation.name,bytes=allocation.stat().st_size,sha256=digest.hexdigest())
            (self.out/f'result_dt{self.dt:03d}.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        return result


class QueueView:  # [forecast] 门控函数看到的只读状态（只含已到达月台的货）
    def __init__(self,queues,amounts,caps):
        self.queues,self.amounts,self.caps=queues,amounts,caps


def run_online(dataset,dt,policy,recorder,margin=0.10,calibration=None,predictor=None,gate=None):
    """Only the event ingestion loop reads future rows; policy state contains observed rows.

    [forecast] policy 'forecast' / 'oracle' 与 'guarded' 规则相同，只把预测换成
    predictor(dest, cargo, t, [(origin, horizon), ...]) -> [boxes, ...]。
    'oracle' 用真实未来到货，仅作事后参照，不能提交。
    """
    assert policy in ('current','buffered','guarded','adaptive')+PREDICTOR_POLICIES+GATE_POLICIES  # [forecast]
    if policy in PREDICTOR_POLICIES and predictor is None:raise ValueError('predictor required')  # [forecast]
    if policy in GATE_POLICIES and gate is None:raise ValueError('gate required')  # [forecast]
    recorder.parameters=dict(historyMinutes=60,safetyMargin=margin if policy!='current' else None,stops=1)
    if policy=='adaptive':
        if not calibration:raise ValueError('Adaptive policy requires a past-only calibration schedule')
        recorder.parameters['safetyMargin']='past_week'
        recorder.parameters['calibration']=calibration
    for (dest,cargo),events in dataset.groups.items():
        origins=sorted(o for o,d in dataset.std if d==dest)
        queues={o:deque() for o in origins}
        amounts={o:0 for o in origins}
        histories={o:deque() for o in origins}
        rates={o:0 for o in origins}
        caps={o:dataset.capacity(o,cargo) for o in origins}
        partners={o:defaultdict(list) for o in origins}
        for a in origins:
            for b in origins:
                if a==b or (a,b) not in dataset.std:continue
                gain=dataset.cost[a,dest]-dataset.cost[a,b]
                extra=dataset.std[a,b]+dataset.std[b,dest]-dataset.std[a,dest]
                if gain>0 and extra<=dt:
                    partners[a][max(0,extra)].append((b,gain))
        index=0
        first=events[0][0]
        last=events[-1][0]
        calibration_index=0
        for t in range(first,last+dt+1):
            active_margin=margin
            if policy=='adaptive':
                while calibration_index+1<len(calibration) and calibration[calibration_index+1]['minute']<=t:
                    calibration_index+=1
                active_margin=calibration[calibration_index]['margin']
            changed=set()
            while index<len(events) and events[index][0]==t:
                minute,o,count,rid=events[index]
                queues[o].append([minute,count,rid])
                amounts[o]+=count
                histories[o].append((minute,count))
                rates[o]+=count
                changed.add(o)
                index+=1
            for o in sorted(changed):
                while amounts[o]>=caps[o]:
                    loads=take(queues[o],caps[o]);amounts[o]-=caps[o]
                    recorder.emit(Trip((o,),dest,cargo,t,loads,'full'))
            candidates=[]
            for a in origins:
                if active_margin is None or not amounts[a]:continue
                slack=queues[a][0][0]+dt-t
                for b,gain in partners[a].get(slack,()):
                    recorder.gates['considered']+=1
                    if not amounts[b]:recorder.gates['no_stock']+=1;continue
                    if t+dataset.std[a,b]>queues[b][0][0]+dt:
                        recorder.gates['pickup_too_late']+=1;continue
                    if amounts[a]+amounts[b]>caps[a]:
                        recorder.gates['over_capacity']+=1;continue
                    candidates.append((-gain,a,b))
            if policy in GATE_POLICIES:  # [forecast] 学习门控分支
                if candidates:
                    scores=gate(dest,cargo,t,[(a,b,-g) for g,a,b in candidates],QueueView(queues,amounts,caps))
                    for score,(g,a,b) in sorted(zip(scores,candidates),key=lambda x:-x[0]):
                        if score<=0:recorder.gates['gate_reject']+=1;continue
                        if not amounts[a] or not amounts[b]:
                            recorder.gates['conflicting_selection']+=1;continue
                        loads=take(queues[a],amounts[a])+take(queues[b],amounts[b])
                        amounts[a]=amounts[b]=0
                        recorder.emit(Trip((a,b),dest,cargo,t,loads,'learned_gate'))
                candidates=[]
            batch={}  # [forecast] 同一时刻、同一组的预测一次批量算出
            if candidates and policy in PREDICTOR_POLICIES:
                needed=sorted({o for _,a,b in candidates for o in (a,b)})
                horizons=[queues[o][0][0]+dt-t for o in needed]
                values=predictor(dest,cargo,t,list(zip(needed,horizons)))
                batch={o:(h,float(v)) for o,h,v in zip(needed,horizons,values)}
            for _,a,b in sorted(candidates):
                if not amounts[a] or not amounts[b]:
                    recorder.gates['conflicting_selection']+=1;continue
                if policy in ('buffered','guarded','adaptive')+PREDICTOR_POLICIES:  # [forecast]
                    protected=False
                    direct_share=0.0
                    for o in (a,b):
                        while histories[o] and histories[o][0][0]<=t-60:
                            _,q=histories[o].popleft();rates[o]-=q
                        horizon=queues[o][0][0]+dt-t
                        if policy in PREDICTOR_POLICIES:  # [forecast]
                            h0,prediction=batch[o]
                            assert h0==horizon
                            prediction=prediction if horizon>0 else 0.0
                        else:
                            prediction=rates[o]/min(60,t-dataset.start+1)*max(0,horizon) if policy in ('guarded','adaptive') else 0.0
                        if horizon>0 and policy in ('guarded','adaptive','forecast'):  # [forecast]
                            recorder.forecasts.append((o,dest,cargo,t,horizon,float(prediction)))
                        expected_load=min(caps[o],amounts[o]+prediction)
                        direct_share+=dataset.cost[o,dest]*amounts[o]/expected_load
                        if amounts[o]+prediction>=caps[o]:protected=True
                    if protected:
                        recorder.gates['predicted_full']+=1;continue
                    pooled_cost=dataset.cost[a,b]+dataset.cost[b,dest]
                    if pooled_cost>=direct_share*(1-active_margin):
                        recorder.gates['predicted_cost_risk']+=1;continue
                loads=take(queues[a],amounts[a])+take(queues[b],amounts[b])
                amounts[a]=amounts[b]=0
                recorder.emit(Trip((a,b),dest,cargo,t,loads,{'current':'current_stock','buffered':'margin_only','guarded':'historical_fill_protection','adaptive':'past_week_calibration','forecast':'lane_forecast','oracle':'oracle_future'}[policy]))
            for o in origins:
                if amounts[o] and t>=queues[o][0][0]+dt:
                    loads=take(queues[o],amounts[o]);amounts[o]=0
                    recorder.emit(Trip((o,),dest,cargo,t,loads,'deadline'))
        assert not any(amounts.values())
    return recorder.finish()
