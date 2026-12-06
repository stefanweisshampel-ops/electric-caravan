"""Baut die Ladesäulendaten für Spanien (Gespann-Lader) aus dem Nationalen Zugangspunkt (NAP) der DGT.

Quelle:  Puntos de recarga eléctrica para vehículos – DGT, Daten des Energieministeriums MITECO (MITERD),
         DATEX II v3 (EnergyInfrastructureTablePublication), täglich aktualisiert, Lizenz CC BY:
         https://nap.dgt.es/dataset/puntos-de-recarga-electrica-para-vehiculos
         Datei: https://nap.dgt.es/datex2/v3/miterd/EnergyInfrastructureTablePublication/electrolineras.xml
Nur Festland und Balearen (Kanaren, Ceuta und Melilla liegen außerhalb des Kartenausschnitts Europa).
Orte:    data/ES/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_es.py <electrolineras.xml>
Ausgabe: ../data/ES/sites.json (Spalte 14 = Quelle 'dgt')
"""
import re, sys
import xml.etree.ElementTree as ET
from registerlib import clean, cluster, motorway, write, merge_hours, TRUCK_RE

MIN_KW = 50
NS = {
    'egi': 'http://datex2.eu/schema/3/energyInfrastructure', 'fac': 'http://datex2.eu/schema/3/facilities',
    'com': 'http://datex2.eu/schema/3/common', 'loc': 'http://datex2.eu/schema/3/locationReferencing',
    'locx': 'http://datex2.eu/schema/3/locationExtension',
}
T = lambda p, t: '{%s}%s' % (NS[p], t)
DIAS = {'lunes': 1, 'martes': 2, 'miercoles': 3, 'miércoles': 3, 'jueves': 4, 'viernes': 5, 'sabado': 6, 'sábado': 6, 'domingo': 7}
REST_RE = re.compile(r'[áa]rea de servicio|[áa]rea de descanso|autopista|autov[íi]a', re.I)
CARD = {'creditCard', 'debitCard', 'pinpad'}


def text(el, path):
    x = el.find(path, NS)
    return clean(x.text) if x is not None and x.text else ''


def opname(x):
    x = clean(x)
    x = re.sub(r'[,.]?\s*\b(S\.?\s?A\.?\s?U\.?|S\.?\s?L\.?\s?U\.?|S\.?\s?L\.?\s?L\.?|S\.?\s?R\.?\s?L\.?|S\.?\s?A\.?|S\.?\s?L\.?|S\.?\s?C\.?|S\.?\s?COOP\.?)\s*$', '', x, flags=re.I)
    x = x.strip(' ,.')
    if x.isupper() and len(x) > 4:
        x = ' '.join(w.lower() if w in ('DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'Y') else w if len(w) <= 3 else w.capitalize() for w in x.split())
    x = re.sub(r'\b(DE|DEL|Y)\b', lambda m: m.group(1).lower(), x)
    return x or 'unbekannter Betreiber'


def hours_of(label):
    iv = []
    for dia, a, b in re.findall(r'([A-Za-zÁÉÍÓÚáéíóú]+)\s*\((\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\)', label or ''):
        d = DIAS.get(dia.lower())
        if not d:
            continue
        ha, ma = map(int, a.split(':'))
        hb, mb = map(int, b.split(':'))
        iv.append((d, ha * 60 + ma, hb * 60 + mb))
    if not iv:
        return True, ''          # ohne Angabe: wie in DE/NL als rund um die Uhr behandeln
    return merge_hours(iv)


src = sys.argv[1]
STAND, cand, n_sites = '', [], 0
for ev, el in ET.iterparse(src, events=('end',)):
    if el.tag == T('com', 'publicationTime') and not STAND:
        STAND = (el.text or '')[:10]
    if el.tag != T('egi', 'energyInfrastructureSite'):
        continue
    n_sites += 1
    try:
        lat = float(text(el, 'fac:locationReference/loc:coordinatesForDisplay/loc:latitude'))
        lon = float(text(el, 'fac:locationReference/loc:coordinatesForDisplay/loc:longitude'))
    except ValueError:
        el.clear(); continue
    if not (35.95 < lat < 44.0 and -9.6 < lon < 4.5):
        el.clear(); continue
    kw, n, stds, pay = 0.0, 0, set(), set()
    for st in el.findall('egi:energyInfrastructureStation', NS):
        pay |= {x.text for x in st.findall('egi:authenticationAndIdentificationMethods', NS)}
        for rp in st.findall('egi:refillPoint', NS):
            best = 0.0
            for c in rp.findall('egi:connector', NS):
                if text(c, 'egi:chargingMode') != 'mode4DC':
                    continue
                try:
                    p = float(text(c, 'egi:maxPowerAtSocket') or 0) / 1000
                except ValueError:
                    p = 0
                if p >= MIN_KW:
                    best = max(best, p)
                    stds.add(text(c, 'egi:connectorType'))
            if best:
                n += 1
                kw = max(kw, best)
    if not n:
        el.clear(); continue
    name = text(el, 'fac:name/com:values/com:value')
    op = opname(text(el, 'fac:operator/fac:name/com:values/com:value'))
    lines = {}
    for al in el.findall('fac:locationReference/loc:_locationReferenceExtension/loc:facilityLocation/locx:address/locx:addressLine', NS):
        v = text(al, 'locx:text/com:values/com:value')
        if ':' in v:
            k, val = v.split(':', 1)
            lines[k.strip().lower()] = clean(val)
    pc = text(el, 'fac:locationReference/loc:_locationReferenceExtension/loc:facilityLocation/locx:address/locx:postcode')
    if pc.isdigit():
        pc = pc.zfill(5)
    street = lines.get('dirección') or lines.get('direccion') or ''
    city = lines.get('municipio', '')
    if re.fullmatch(r'[\w.*-]*[_*][\w.*-]*', name) or re.fullmatch(r'[A-Z]{0,4}\d[\w-]*', name):
        name = ''                       # interne Kennungen wie „US_281_Lucena_II“ oder „ES*IBE*E123“
    if name and (name.lower() == op.lower() or name.lower() == street.lower()):
        name = ''
    h24, hours = hours_of(text(el, 'fac:operatingHours/fac:label'))
    txt = op + ' | ' + name
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': ', '.join(x for x in (street, (pc + ' ' + city).strip()) if x),
        'kw': kw, 'n': n, 'ccs': any(s != 'chademo' for s in stds),  # DC mit „Typ 2“ gemeldet = Meldefehler, gemeint ist CCS 'cha': 'chademo' in stds, 'mcs': False,
        'term': bool(pay & CARD), 'h24': h24, 'hours': hours,
        'truck': bool(TRUCK_RE.search(txt)), 'rest': bool(REST_RE.search(txt)), 'price': None, 'since': '',
    })
    el.clear()

print('DGT: Standorte', n_sites, '· DC ab', MIN_KW, 'kW (Festland/Balearen):', len(cand), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'ESP')
write('ES', sites, STAND, 'dgt', 'CC BY, DGT / MITECO (Punto de Acceso Nacional)')
