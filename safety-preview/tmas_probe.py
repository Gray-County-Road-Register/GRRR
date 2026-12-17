"""Diagnostic only: 2025 FHWA TMAS station inventory, never a count or a rate."""
import csv
import datetime
import hashlib
import io
import json
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

CATALOG = 'https://highways.dot.gov/policy/policy-information/data-programs/tmas'
URL = 'https://highways.dot.gov/sites/fhwa.dot.gov/files/policy/policyinformation/tables/2025/2025_station_data.zip'
LIMIT = 16 * 1024 * 1024
# Outward rounded envelope of Census TIGERweb State_County/MapServer/1,
# GEOID=20069, outSR=4326. Envelope matches are for manual review only.
FIELDS = {
    'state': ('state', 'statecode', 'statefips', 'statefipscode', 'fipsstatecode'),
    'station': ('stationid', 'stationidentification', 'stationidentificationnumber'),
    'county': ('county', 'countycode', 'countyfips', 'countyfipscode', 'fipscountycode'),
    'year': ('yr', 'year', 'yearofdata', 'datayear'),
    'latitude': ('latitude', 'lat'), 'longitude': ('longitude', 'lon', 'long'),
    'direction': ('directionoftravel', 'direction', 'dir'),
    'lane': ('laneoftravel', 'lane', 'ln'),
    'established': ('yearstationestablished', 'yearestablished', 'yr1'),
    'discontinued': ('yearstationdiscontinued', 'yeardiscontinued', 'yeardisc'),
    'type': ('typeofstation', 'stationtype', 'type', 'typeofcount'),
}


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def parse(data, report):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        members = [m for m in z.infolist() if not m.is_dir()]
        report['members'] = [{'file': m.filename[:150], 'bytes': m.file_size}
                             for m in members[:12]]
        require(0 < len(members) <= 12, 'Unexpected number of files')
        tables = [m for m in members if m.filename.lower().endswith(('.txt','.csv','.dat','.sta'))]
        require(len(tables) == 1, 'Expected one station table')
        m = tables[0]
        require(0 < m.file_size <= LIMIT*4, 'Unexpected expanded size')
        raw = z.read(m)
    report['tableSHA256'] = hashlib.sha256(raw).hexdigest()
    f = io.TextIOWrapper(io.BytesIO(raw), encoding='utf-8-sig', errors='replace', newline='')
    header = f.readline(8192)
    require(0 < len(header) < 8192, 'Invalid header length')
    delim = max(('|', ',', '\t'), key=header.count)
    names = next(csv.reader([header], delimiter=delim))
    report['columns'] = [x[:80] for x in names[:80]]
    columns = [re.sub('[^a-z0-9]', '', v.lower()) for v in names]
    keys = {}
    for key, options in FIELDS.items():
        found = [i for i, c in enumerate(columns) if c in options]
        require(len(found) <= 1, 'Ambiguous ' + key)
        if found:
            keys[key] = found[0]
    report['mapped'] = {k: names[i] for k,i in keys.items()}
    require({'state','station','year','county','latitude','longitude'} <= keys.keys(),
            'Missing station identification, county, coordinates or year')
    scanned = ks = uncertain = 0
    ids, matches = set(), []
    for row in csv.reader(f, delimiter=delim, strict=True):
        if not row:
            continue
        scanned += 1
        require(scanned <= 400000 and len(row) == len(names), 'Unexpected table shape')
        state = row[keys['state']].strip()
        require(re.fullmatch('[0-9]{1,2}', state), 'Invalid state code')
        if state != '20':
            continue
        ks += 1
        item = {k:row[i].strip() for k,i in keys.items()}
        require(all(len(v)<=80 and '\ufffd' not in v for v in item.values()), 'Invalid field')
        if ks == 1:
            report['firstKansasStation'] = item.copy()
        require(item['station'] and item['year'] in ('25','2025'), 'Invalid Kansas station ID or year')
        ids.add(item['station'])
        county = item['county']
        known = bool(re.fullmatch(r'(?:20)?[0-9]{1,3}', county) and
                     len(county) in (1,2,3,5) and 1 <= int(county[-3:]) <= 209)
        gray = county in ('69','069','20069')
        try:
            x, y = float(item['longitude']), float(item['latitude'])
            # Some US inventories encode integer microdegrees and west positive.
            if 36_000_000 <= y <= 41_000_000 and 94_000_000 <= abs(x) <= 103_000_000:
                x, y = x/1e6, y/1e6
            x = -abs(x)
            valid = -103 <= x <= -94 and 36 <= y <= 41
        except ValueError:
            valid = False
        envelope = valid and -100.666 <= x <= -100.214 and 37.474 <= y <= 38.003
        if not known or not valid or gray != envelope:
            uncertain += 1
        if gray or envelope:
            matches.append(dict(item, countyMatch=gray, envelopeMatch=envelope))
            require(len(matches) <= 500, 'Too many local candidates')
    require(ks > 0, 'No Kansas station evidence')
    report.update(scanned=scanned, kansasRecords=ks, kansasStations=len(ids),
                  unresolvedKansasRows=uncertain, candidates=matches,
                  countyStationIds=sorted({r['station'] for r in matches if r['countyMatch']}),
                  status=('review-candidates' if matches else
                          'incomplete' if uncertain else 'no-gray-match-in-2025-inventory'))


def main(directory):
    report = dict(source=URL, catalog=CATALOG, year=2025, countyFips='20069', diagnosticOnly=True,
                  status='unavailable', checkedUTC=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  warning='State-supplied inventory. Preserve original coordinates. Envelope check assumes Kansas west longitude and decimal or integer microdegrees. No station uptime, monthly volumes, or road exposure inferred.')
    try:
        req = urllib.request.Request(URL, headers={'User-Agent':'GRRR-public-road-research/1.0'})
        with urllib.request.urlopen(req,timeout=30) as response:
            require(response.status==200 and response.url in (URL,URL.replace('highways.dot.gov','highways.fhwa.dot.gov')), 'Unexpected response')
            data = response.read(LIMIT+1)
            require(0 < len(data) <= LIMIT, 'Unexpected ZIP size')
            report.update(finalURL=response.url, bytes=len(data),
                          sha256=hashlib.sha256(data).hexdigest(),
                          lastModified=response.headers.get('Last-Modified'))
        parse(data, report)
    except Exception as exc:
        report.update(status='unavailable', reason=(type(exc).__name__+': '+str(exc))[:220])
    (directory/'tmas.json').write_text(json.dumps(report, sort_keys=True, indent=2)+'\n', encoding='utf8')
    print('2025 TMAS station diagnostic', report['status'], report.get('reason',''))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
