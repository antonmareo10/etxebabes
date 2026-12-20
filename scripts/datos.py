"""Descarga del Directorio abierto del Gobierno Vasco los centros sanitarios con coordenadas
y los guarda en data/centros.json. No necesita clave. Uso: python scripts/datos.py"""
import datetime
import json
import pathlib
import urllib.request

API = 'https://api.euskadi.eus/directory/entities'
TIPOS = {'OFFICE', 'HEALTH_CENTER', 'PCA', 'AMBULATORY', 'HOSPITAL'}


def bajar(lang):
    todo, i = [], 0
    while True:
        url = f'{API}?pageSize=500&fromItemAt={i}&lang={lang}'
        req = urllib.request.Request(url, headers={'Accept': 'application/json'})
        d = json.loads(urllib.request.urlopen(req, timeout=90).read().decode('utf-8'))
        items = d.get('pageItems') or []
        todo += items
        i += len(items)
        if not items or i >= d['totalItemsCount']:
            return todo


def nombre(x):
    return x['name'].split(' > ')[-1].strip()


def main():
    es = bajar('SPANISH')
    eu = {x['oid']: x for x in bajar('BASQUE')}
    centros = []
    for x in es:
        pos = (x.get('geoPosition') or {}).get('position2D')
        if (x.get('type') or {}).get('id') != 'HEALTH' or not pos:
            continue
        if (x.get('subType') or {}).get('id') not in TIPOS:
            continue
        y = eu.get(x['oid'], x)
        centros.append({
            'es': nombre(x), 'eu': nombre(y),
            'x': round(pos['x']), 'y': round(pos['y']),
            'a': x['geoPosition'].get('address', ''),
            'u_es': x['_links'].get('mainEntityOfPage', ''),
            'u_eu': y['_links'].get('mainEntityOfPage', ''),
        })
    centros.sort(key=lambda c: (c['es'], c['x']))
    salida = {'fecha': datetime.date.today().isoformat(), 'centros': centros}
    ruta = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'centros.json'
    ruta.write_text(json.dumps(salida, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(len(centros), 'centros en', ruta)


if __name__ == '__main__':
    main()
