#!/usr/bin/env python3
"""Ladesäulenregister der Bundesnetzagentur (CSV) -> lad.json.gz für build_de.py

Bisher kam lad.json.gz aus der Aufbereitung https://github.com/ratopi/ladesaeule (gh-pages).
Die wurde zeitweise wochenlang nicht aktualisiert; dieses Skript liest das Register deshalb direkt
bei der Bundesnetzagentur und schreibt dasselbe JSON-Format (Zuordnung wie ratopi/ladesaeule,
src/lsl_mapping.erl und src/lsl_opening_hours.erl, MIT-Lizenz).

Aufruf:
  python3 tools/bnetza_register.py tools/lad.json.gz              # aktuelle CSV suchen und laden
  python3 tools/bnetza_register.py tools/lad.json.gz datei.csv    # vorhandene CSV umwandeln

Lizenz der Daten: CC BY 4.0, Bundesnetzagentur.
"""
import csv, datetime, gzip, io, json, re, sys, urllib.request

PAGE = 'https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/E-Mobilitaet/start.html'
BASE = 'https://data.bundesnetzagentur.de/Bundesnetzagentur/DE/Fachthemen/ElektrizitaetundGas/E-Mobilitaet/'
UA = {'User-Agent': 'gespann-lader-register-import'}

STATUS = {'In Betrieb': 'operational', 'In Planung': 'planned', 'Außer Betrieb': 'broken',
          'Stillgelegt': 'disused', 'Im Bau': 'construction'}
DEVICE = {'Normalladeeinrichtung': 'normal', 'Schnellladeeinrichtung': 'rapid'}
PAYMENT = {'Onlinezahlungsverfahren': 'app', 'RFID-Karte': 'rfid', 'Kreditkarte (NFC)': 'contactless:credit_cards',
           'Kreditkarte (Lesegerät)': 'credit_cards', 'Debitkarte (NFC)': 'contactless:debit_cards',
           'Debitkarte (Lesegerät)': 'debit_cards', 'Plug & Charge': 'plug_and_charge', 'Bargeld': 'cash',
           'Kostenlos': 'free', 'Sonstige': 'other'}
PARKING = {'keine beschränkung': 'yes', 'nur für kunden/besucher': 'customers'}
DAYS = {'Montag': 'Mo', 'Dienstag': 'Tu', 'Mittwoch': 'We', 'Donnerstag': 'Th', 'Freitag': 'Fr', 'Samstag': 'Sa', 'Sonntag': 'Su'}


def find_url():
    """Link auf die aktuelle Register-CSV von der Seite der Bundesnetzagentur."""
    try:
        page = urllib.request.urlopen(urllib.request.Request(PAGE, headers=UA), timeout=60).read().decode('utf-8', 'replace')
        links = re.findall(r'[^"\'\s>]*Ladesaeulenregister_BNetzA_(\d{4}-\d{2}-\d{2})\.csv', page)
        if links:
            return BASE + 'Ladesaeulenregister_BNetzA_%s.csv' % max(links)
        print('Kein CSV-Link auf der Seite gefunden, suche nach Datum')
    except Exception as e:
        print('Seite der Bundesnetzagentur nicht abrufbar:', e)
    # Rückfall: die letzten 60 Tage rückwärts durchprobieren (die Datei heißt nach ihrem Stand)
    day = datetime.date.today()
    for i in range(60):
        url = BASE + 'Ladesaeulenregister_BNetzA_%s.csv' % (day - datetime.timedelta(days=i)).isoformat()
        try:
            urllib.request.urlopen(urllib.request.Request(url, headers=UA, method='HEAD'), timeout=30)
            return url
        except Exception:
            pass
    raise SystemExit('Keine Register-CSV gefunden')


def clean(v):
    return re.sub(' |\n$', '', v)


def to_float(v):
    return float(v.replace(',', '.')) if ',' in v else int(v)


def to_date(v):
    m = re.fullmatch(r'(\d\d)\.(\d\d)\.(\d{4})', v)
    return f'{m[3]}-{m[2]}-{m[1]}' if m else v


def opening_hours(hours, weekdays, times):
    if hours == '247':
        return '24/7'
    if hours in ('', 'Keine Angabe') or not weekdays or not times:
        return None
    split = lambda s: [x.strip() for x in s.split('; ') if x.strip()]
    days, slots = split(weekdays), split(times)
    if len(days) != len(slots) or not days:
        return None
    norm = lambda t: '00:00-24:00' if t == '00:00-23:59' else (t[:-6] + '-24:00' if t.endswith('-23:59') else t)
    groups = []  # aufeinanderfolgende Einträge mit gleicher Zeit zusammenfassen (wie lsl_opening_hours)
    for d, t in zip((DAYS.get(d, d) for d in days), map(norm, slots)):
        if groups and groups[-1][2] == t:
            groups[-1][1] = d
        else:
            groups.append([d, d, t])
    return '; '.join((a if a == b else a + '-' + b) + ' ' + t for a, b, t in groups)


def convert_row(r):
    """Eine CSV-Zeile (dict Spalte -> Wert) im Format von ratopi/ladesaeule; leere Felder entfallen."""
    def put(d, key, col, conv=lambda x: x):
        v = r.get(col) or ''
        if v != '':
            d[key] = conv(clean(v))
    s = {}
    put(s, 'id', 'Ladeeinrichtungs-ID')
    put(s, 'operator', 'Betreiber')
    put(s, 'display_name', 'Anzeigename (Karte)')
    put(s, 'status', 'Status', lambda v: STATUS.get(v, v))
    put(s, 'device_type', 'Art der Ladeeinrichtung', lambda v: DEVICE.get(v, v))
    put(s, 'location_name', 'Standortbezeichnung')
    addr = {}
    for k, c in (('street', 'Straße'), ('house_number', 'Hausnummer'), ('address_extra', 'Adresszusatz'),
                 ('postcode', 'Postleitzahl'), ('city', 'Ort'), ('state', 'Bundesland'), ('district', 'Kreis/kreisfreie Stadt')):
        put(addr, k, c)
    if addr:
        s['addr'] = addr
    geo = {}
    put(geo, 'lat', 'Breitengrad', to_float)
    put(geo, 'lon', 'Längengrad', to_float)
    if geo:
        s['geo'] = geo
    ch = {}
    put(ch, 'rated_power_kw', 'Nennleistung Ladeeinrichtung [kW]', to_float)
    put(ch, 'commissioning_date', 'Inbetriebnahmedatum', to_date)
    points = []
    for n in range(1, 7):
        p = {}
        put(p, 'plugs', f'Steckertypen{n}', lambda v: v.split('; '))
        put(p, 'power', f'Nennleistung Stecker{n}', lambda v: v.split('; '))
        put(p, 'evse_id', f'EVSE-ID{n}', lambda v: v.split('; '))
        put(p, 'pkey', f'Public Key{n}')
        if p:
            points.append(p)
    if points:
        ch['points'] = points
    if ch:
        s['charging'] = ch
    acc = {}
    put(acc, 'parking', 'Informationen zum Parkraum', lambda v: PARKING.get(v.lower(), v))
    put(acc, 'payment', 'Bezahlsysteme', lambda v: [PAYMENT.get(x.strip(), x.strip()) for x in v.split(';') if x.strip()])
    oh = opening_hours(r.get('Öffnungszeiten') or '', r.get('Öffnungszeiten: Wochentage') or '', r.get('Öffnungszeiten: Tageszeiten') or '')
    if oh:
        acc['opening_hours'] = oh
    if acc:
        s['access'] = acc
    return s


def convert(text):
    rows = csv.reader(io.StringIO(text), delimiter=';')
    header = None
    out = []
    for line in rows:
        if header is None:
            if line and line[0].strip().lstrip('﻿') == 'Ladeeinrichtungs-ID':
                header = [h.strip() for h in line]
            continue
        if not line or not line[0].strip():
            continue
        out.append(convert_row(dict(zip(header, line))))
    if header is None:
        raise SystemExit('Kopfzeile „Ladeeinrichtungs-ID“ nicht gefunden')
    return out


def main():
    out_p = sys.argv[1] if len(sys.argv) > 1 else 'lad.json.gz'
    if len(sys.argv) > 2:
        src = sys.argv[2]
        data = open(src, 'rb').read()
        last_mod = ''
    else:
        src = find_url()
        print('Lade', src)
        with urllib.request.urlopen(urllib.request.Request(src, headers=UA), timeout=600) as resp:
            data = resp.read()
            last_mod = resp.headers.get('Last-Modified', '')
    # Die Bundesnetzagentur liefert mal UTF-8 (mit BOM), mal Windows-1252
    try:
        text = data.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = data.decode('cp1252', 'replace')
    rows = convert(text)
    # meta.source endet wie bei ratopi auf _JJJJ-MM-TT.csv: build_de.py liest daraus den Registerstand
    meta = {'source': src, 'download_time': datetime.datetime.now().replace(microsecond=0).isoformat(),
            'source_last_modified': last_mod, 'converter': 'tools/bnetza_register.py'}
    with gzip.open(out_p, 'wt', encoding='utf-8') as f:
        json.dump({'meta': meta, 'data': rows}, f, ensure_ascii=False, separators=(',', ':'))
    print('Ladeeinrichtungen', len(rows), '·', 'in Betrieb', sum(r.get('status') == 'operational' for r in rows), '·', out_p)


if __name__ == '__main__':
    main()
