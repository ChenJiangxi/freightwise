"""Queries for dated diagnostics. Dates select simulated departure events."""
from datetime import date
import json
from collections import defaultdict


def rows(db,sql,args=()):
    return [dict(row) for row in db.execute(sql,args)]


def metadata(db):
    return json.loads(db.execute("SELECT body FROM payload WHERE name='diagnostic_meta'").fetchone()[0])


def interval(params,meta):
    start=params.get('from',[meta['departuresStart']])[0]
    end=params.get('to',[meta['departuresEnd']])[0]
    try:
        if len(start)!=10 or len(end)!=10 or date.fromisoformat(start)>date.fromisoformat(end):
            raise ValueError()
    except ValueError:
        raise ValueError('起止日期须为 YYYY-MM-DD，结束日期不能早于开始日期')
    if start<meta['departuresStart'] or end>meta['departuresEnd']:
        raise ValueError('日期超出车次回放覆盖范围')
    return start,end


def percentile(hist,q):
    total=sum(r['boxes'] for r in hist)
    current=0
    for item in hist:
        current+=item['boxes']
        if total and current>=total*q:
            return item['wait_minutes']
    return None


def diagnose(db,params,dt,cargo):
    meta=metadata(db)
    start,end=interval(params,meta)
    extra='' if cargo=='all' else ' AND cargo=?'
    cargs=[] if cargo=='all' else [cargo]
    where='dt=? AND day BETWEEN ? AND ?'+extra
    args=[dt,start,end,*cargs]
    summary=rows(db,"""SELECT COALESCE(SUM(trips),0) trips,COALESCE(SUM(cost),0) cost,
        COALESCE(SUM(tails),0) tails,COALESCE(SUM(low),0) low,
        COALESCE(SUM(low_cost),0) low_cost,COALESCE(SUM(boxes),0) boxes,
        COALESCE(SUM(load_sum),0) load_sum,COALESCE(SUM(wait_box_minutes),0) wait_box_minutes
        FROM diag_daily WHERE """+where,args)[0]
    hist=rows(db,'SELECT wait_minutes,SUM(boxes) boxes FROM diag_wait WHERE '+where+' GROUP BY wait_minutes ORDER BY wait_minutes',args)
    summary['waitMean']=summary['wait_box_minutes']/summary['boxes'] if summary['boxes'] else None
    summary['waitP95']=percentile(hist,.95)
    summary['costPer1000']=summary['cost']*1000/summary['boxes'] if summary['boxes'] else None
    concentration=rows(db,"""SELECT o,d,cargo,SUM(trips) trips,SUM(cost) cost,SUM(low) low,SUM(low_cost) low_cost,
        SUM(boxes) boxes,COUNT(*) activeDays,SUM(CASE WHEN low*2>=trips THEN 1 ELSE 0 END) lowMajorityDays
        FROM diag_daily WHERE """+where+' GROUP BY o,d,cargo ORDER BY low_cost DESC,o,d,cargo',args)
    daily=rows(db,'SELECT day,SUM(trips) trips,SUM(cost) cost,SUM(tails) tails,SUM(low_cost) low_cost,SUM(boxes) boxes FROM diag_daily WHERE '+where+' GROUP BY day ORDER BY day',args)
    hourly=rows(db,'SELECT day,hour,SUM(trips) trips,SUM(cost) cost,SUM(tails) tails,SUM(low_cost) low_cost,SUM(boxes) boxes FROM diag_hours WHERE '+where+' GROUP BY day,hour ORDER BY day,hour',args)
    weeks=rows(db,"""SELECT CAST((julianday(day)-julianday(?))/7 AS INTEGER) week,
        MIN(day) first,MAX(day) last,SUM(cost) cost,SUM(low_cost) low_cost,SUM(trips) trips,SUM(low) low,SUM(boxes) boxes
        FROM diag_daily WHERE """+where+' GROUP BY week ORDER BY week',[meta['departuresStart'],*args])
    # Keep the nine-policy comparison on the same full input, including final clearing.
    curves=rows(db,'SELECT dt,SUM(cost) cost,SUM(trips) trips,SUM(boxes) boxes,SUM(wait_box_minutes) wait_box_minutes FROM diag_daily WHERE 1=1'+extra+' GROUP BY dt ORDER BY dt',cargs)
    for item in curves:
        whist=rows(db,'SELECT wait_minutes,SUM(boxes) boxes FROM diag_wait WHERE dt=?'+extra+' GROUP BY wait_minutes ORDER BY wait_minutes',[item['dt'],*cargs])
        item['waitMean']=item['wait_box_minutes']/item['boxes'] if item['boxes'] else None
        item['waitP95']=percentile(whist,.95)
    direct_where='depart>=? AND depart<?'+extra
    nextday=(date.fromisoformat(end).toordinal()+1)
    nextstamp=date.fromordinal(nextday).isoformat()
    direct_args=[start,nextstamp,*cargs]
    waiting=rows(db,"""SELECT CASE WHEN boxes*2<cap THEN 'low' ELSE 'near' END band,
        COUNT(*) total,SUM(follow20 IS NOT NULL) eligible,
        SUM(CASE WHEN follow20 IS NOT NULL AND boxes+follow20>=cap THEN 1 ELSE 0 END) filled,
        SUM(follow20 IS NULL) censored,
        AVG((strftime('%s',depart)-strftime('%s',last_arrival))/60.0) idleMean,
        SUM(CASE WHEN strftime('%s',depart)-strftime('%s',last_arrival)>=1200 THEN 1 ELSE 0 END) idle20
        FROM diag_trips WHERE boxes<cap AND (boxes*2<cap OR boxes*5>=cap*4) AND """+direct_where+' GROUP BY band',direct_args)
    origin=date.fromisoformat(meta['sourceStart'][:10])
    last=date.fromordinal(origin.toordinal()+27).isoformat()
    grouped=rows(db,'''SELECT o,d,cargo,CAST((julianday(day)-julianday(?))/7 AS INTEGER) week,
        SUM(boxes) boxes,SUM(cost) cost FROM diag_daily WHERE dt=? AND day BETWEEN ? AND ?'''+extra+
        ' GROUP BY o,d,cargo,week',[origin.isoformat(),dt,origin.isoformat(),last,*cargs])
    matched=defaultdict(dict)
    for item in grouped:
        matched[item['o'],item['d'],item['cargo']][item['week']]=item
    complete=[g for g in matched.values() if len(g)==4 and all(r['boxes']>0 for r in g.values())]
    reference=sum(g[0]['boxes'] for g in complete)
    first_boxes=sum(r['boxes'] for r in grouped if r['week']==0)
    standardized=[]
    if reference:
        for week in range(4):
            fixed=sum(g[0]['boxes']*g[week]['cost']/g[week]['boxes'] for g in complete)/reference*1000
            total_box=sum(r['boxes'] for r in grouped if r['week']==week)
            total_cost=sum(r['cost'] for r in grouped if r['week']==week)
            standardized.append(dict(week=week,fromDate=date.fromordinal(origin.toordinal()+week*7).isoformat(),
                                     toDate=date.fromordinal(origin.toordinal()+week*7+6).isoformat(),
                                     fixedCostPer1000=fixed,actualCostPer1000=total_cost*1000/total_box))
    stability=dict(start=origin.isoformat(),end=last,groups=len(complete),firstWeekCoverage=reference/first_boxes if first_boxes else 0,series=standardized)
    return dict(meta=meta,dt=dt,cargo=cargo,start=start,end=end,summary=summary,
                lanes=concentration,daily=daily,hourly=hourly,weeks=weeks,curves=curves,
                waiting60=waiting,stability=stability,top10Cost=sum(r['low_cost'] for r in concentration[:10]),
                lowCostTotal=summary['low_cost'])


def evidence(db,params,cargo):
    meta=metadata(db)
    start,end=interval(params,meta)
    clauses=['depart>=?','depart<?','boxes*2<cap']
    args=[start,date.fromordinal(date.fromisoformat(end).toordinal()+1).isoformat()]
    if cargo!='all':
        clauses.append('cargo=?');args.append(cargo)
    for key in ['o','d','hour']:
        if key in params:
            try:
                value=int(params[key][0])
            except ValueError:
                raise ValueError('园区与小时须为整数')
            if key=='hour':
                if not 0<=value<24: raise ValueError('小时须为 0 至 23')
                clauses.append('CAST(substr(depart,12,2) AS INTEGER)=?')
            else:
                clauses.append(key+'=?')
            args.append(value)
    try:
        page=int(params.get('page',['0'])[0])
    except ValueError:
        raise ValueError('页码须为整数')
    if not 0<=page<=10000: raise ValueError('页码超出范围')
    where=' AND '.join(clauses)
    count=db.execute('SELECT COUNT(*) FROM diag_trips WHERE '+where,args).fetchone()[0]
    events=rows(db,'SELECT * FROM diag_trips WHERE '+where+' ORDER BY depart,o,d,cargo,id LIMIT 20 OFFSET ?',[*args,page*20])
    return dict(dt=60,start=start,end=end,page=page,total=count,trips=events,meta=meta)
