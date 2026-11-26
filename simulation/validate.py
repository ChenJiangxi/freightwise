"""Run the unmodified supplied validator, caching input exactly as its CLI does."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--test',type=Path,required=True)
    parser.add_argument('--tools',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--follow',action='store_true')
    args=parser.parse_args()
    sys.path.insert(0,str(args.tools.resolve()))
    from check_allocation import check
    from f2common import load_capacity,load_routes,load_transfer
    table=load_transfer(args.test)
    std,cost=load_routes(args.test)
    cap=load_capacity(args.test)
    reports=[]
    for dt in range(20,181,20):
        ready=args.out/f'result_dt{dt:03d}.json'
        deadline=time.monotonic()+600
        while not ready.exists() and args.follow and time.monotonic()<deadline:time.sleep(2)
        if not ready.is_file():raise FileNotFoundError(ready)
        path=args.out/f'alloc_pool_dt{dt:03d}.csv'
        result=check(args.test,path,table,std,cost,cap)
        summary=json.loads(ready.read_text())
        assert result['passed'] and result['total_cost']==summary['cost'] and result['trips']==summary['trips']
        result['validatorSha256']=hashlib.sha256((args.tools/'check_allocation.py').read_bytes()).hexdigest()
        result['allocationSha256']=summary['allocation']['sha256']
        reports.append(result)
        (args.out/'validation.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2))
        print(f'Validated {args.out.name} {dt}: {result["total_cost"]:,.0f}',flush=True)


if __name__=='__main__':
    main()
