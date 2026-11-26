"""Import a complete set of operator-supplied WGS84 park coordinates into a built database."""
import argparse
import csv
import json
import sqlite3
from pathlib import Path


def read_coordinates(path, active):
    result = {}
    with path.open(encoding='utf-8-sig',newline='') as f:
        reader=csv.DictReader(f)
        if not {'park_id','longitude','latitude'} <= set(reader.fieldnames or ()):
            raise ValueError('Required columns: park_id,longitude,latitude')
        for row in reader:
            park=int(row['park_id'])
            lon,lat=float(row['longitude']),float(row['latitude'])
            if park in result or not (-180<=lon<=180 and -85<=lat<=85):
                raise ValueError(f'Invalid or duplicate coordinate for park {park}')
            result[park]=(lon,lat)
    missing=set(active)-set(result)
    if missing: raise ValueError(f'Missing active parks: {sorted(missing)}')
    return result



def local_basemap(path):
    source=json.loads(path.read_text(encoding='utf-8-sig'))
    if source.get('type')!='FeatureCollection':
        raise ValueError('Basemap must be a GeoJSON FeatureCollection.')
    depths={'LineString':1,'MultiLineString':2,'Polygon':2,'MultiPolygon':3}
    def positions(value,depth):
        if depth:
            return [positions(part,depth-1) for part in value]
        lon,lat=map(float,value[:2])
        if not (-180<=lon<=180 and -85<=lat<=85):
            raise ValueError('Basemap coordinates must use WGS84 longitude and latitude.')
        return [lon,lat]
    geometry=[]
    for feature in source['features']:
        g=feature.get('geometry') or {}
        if g.get('type') in depths:
            geometry.append({'type':g['type'],'coordinates':positions(g['coordinates'],depths[g['type']])})
    if not geometry: raise ValueError('No polygon or line features in basemap.')
    return geometry

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('csv',type=Path)
    p.add_argument('--db',type=Path,default=Path(__file__).resolve().parent/'data/center.sqlite3')
    p.add_argument('--basemap',type=Path,help='Optional local WGS84 GeoJSON boundary/road layer')
    args=p.parse_args()
    db=sqlite3.connect(args.db.resolve().as_uri()+'?mode=rw',uri=True)
    try:
        with db:
            active=[row[0] for row in db.execute('SELECT id FROM parks')]
            coords=read_coordinates(args.csv,active)
            db.executemany('UPDATE parks SET lon=?,lat=? WHERE id=?',[(*coords[i],i) for i in active])
            meta=json.loads(db.execute("SELECT body FROM payload WHERE name='sources'").fetchone()[0])
            meta.update(geography=True,coordinateFile=args.csv.name)
            if args.basemap:
                db.execute('INSERT OR REPLACE INTO payload VALUES(?,?)',('basemap',json.dumps(local_basemap(args.basemap),separators=(',',':'))))
                meta['basemapFile']=args.basemap.name
            db.execute("UPDATE payload SET body=? WHERE name='sources'",(json.dumps(meta,ensure_ascii=False),))
    finally: db.close()
    print(f'Imported coordinates for {len(active)} active parks.')
