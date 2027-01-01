"""Baut die Ladesäulendaten für Irland (Gespann-Lader) aus der amtlichen Datenplattform DXP.

Quelle:  Data Exchange Platform (DXP) von Transport Infrastructure Ireland (TII), ohne Anmeldung, CC BY 4.0:
         https://www.zevi.ie/data-exchange-platform-dxp-api-service
         Standorte: https://dxp.tii.ie/ocpi/static   Tarife: https://dxp.tii.ie/ocpi/tariffs   (OCPI 2.2.1, je Betreiber)
         Den Status (dxp.tii.ie/ocpi/dynamic) brauchen wir nicht. Nordirland steht in den britischen Daten.
Preise:  Energiepreis €/kWh inkl. MwSt. Ist der Steuersatz am Tarif angegeben, zählt er. Fehlt er, ist es je Betreiber
         verschieden, ob der Preis netto oder brutto gemeldet ist: siehe MWST (Abgleich mit den veröffentlichten Preisen).
         Betreiber ohne Eintrag dort bekommen keinen Preis. Ebenfalls ohne Preis: Tarife mit Startgebühr (ePower, EZO) und
         solche, deren kWh-Preis nicht an allen Tagen rund um die Uhr gleich ist (Tesla). Standgebühren nach 45 Minuten oder später (ESB, IONITY,
         Weev) stehen nicht im Preis.
Leistung: EZO und InstaVolt melden sie nicht. Dann Spannung × Stromstärke, höchstens OHNE_ANGABE_MAX kW.
Orte:    data/IE/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).
OSM:     Standorte, die dort fehlen, kommen aus data/IE/osm.json dazu.

Aufruf:  python3 build_ie.py <static.json> <tariffs.json>
Ausgabe: ../data/IE/sites.json (Spalte 14 = Quelle 'tii')
"""
import collections, datetime, json, re, sys
from registerlib import clean, cluster, motorway, write, merge_hours

MIN_KW = 49                 # ESB und andere melden ihre 50-kW-Lader mit 49 oder 49,9 kW
OHNE_ANGABE_MAX = 400
UEBERZIEHEN_AB = 45 * 60    # Zeitpreise erst ab dieser Dauer sind Standgebühren
# Tarife ohne Steuersatz: aufzuschlagende MwSt. in %. 0 = Preis ist schon brutto. Geprüft am 2027-01-01 gegen die Preise auf
# esb.ie („inclusive of VAT at 9%“: 0,78 → 0,85) und irishevassociation.ie (Lidl 0,58 → 0,63; IONITY 0,74 → 0,81;
# Applegreen 0,72 → 0,78; Porsche 0,87). Circle K (0,63, am Terminal 0,73) passt zu keinem von beiden und fehlt deshalb.
MWST = {'IE-ESB': 9, 'IE-LDL': 9, 'IE-IOY': 9, 'IE-APG': 9, 'IE-911': 0}
NAMEN = {'IE-ESB': 'ESB ecars', 'IE-LDL': 'Lidl', 'IE-CKE': 'Circle K', 'IE-APG': 'Applegreen Electric', 'IE-IOY': 'IONITY',
         'IE-TSL': 'Tesla', 'IE-ICP': 'InstaVolt', 'IE-911': 'Porsche', 'IE-QPA': 'Q-Park', 'IE-BLK': 'Blink'}
# Eigener Betreiber am Anfang des Stationsnamens, teils doppelt („Circle K Circle K Artane“). Andere Marken bleiben stehen:
# „ESB ecars Circle K Service Station“ ist eine ESB-Säule an einer Tankstelle von Circle K.
VORNE = {k: re.compile(r'^(?:(?:%s)\s+)+(?=\S)' % v, re.I) for k, v in {
    'IE-ESB': r'ESB(?: ecars)?', 'IE-EPO': r'ePower(?: EV Charging)?', 'IE-CKE': 'Circle K', 'IE-APG': 'Applegreen Fast Charge',
    'IE-IOY': r'IONITY(?: GmbH)?', 'IE-911': 'Porsche Sales & Marketplace'}.items()}
EIRCODE = re.compile(r'\b(?:[AC-FHKNPRTV-Y]\d{2}|D6W)\s?[0-9AC-FHKNPRTV-Y]{4}\b,?\s*')
INTERN = re.compile(r'\s*\bIE\d{4}\b')   # EZO: Kennung im Adressfeld
STRASSE = re.compile(r'\b(road|rd|street|st|avenue|ave|lane|drive|quay|square|terrace|row|way|hill)\b\.?$', re.I)
REST_RE = re.compile(r'\bservices? area\b|\bmotorway\b|\b(?:north|south|east|west)bound\b|\bM\d{1,2} (?:plaza|services)\b', re.I)
TRUCK_RE = re.compile(r'(?<![a-z])trucks?\b|milence|\be-?hgv', re.I)
TAGE = {'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'}
PAY_CAPS = {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE', 'CONTACTLESS_CARD_SUPPORT', 'PED_TERMINAL'}


def load(p):
    d = json.load(open(p, encoding='utf-8')).get('cpo')
    if not d:
        raise SystemExit('Datei unvollständig: ' + p)
    return d


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def tage_ganz(el):
    """Wochentage, an denen das Tarifelement rund um die Uhr gilt (ESB und andere schreiben 00:00–23:59 dazu)"""
    e = {k: v for k, v in (el.get('restrictions') or {}).items() if v not in (None, '', [], 0)}
    if set(e) - {'start_time', 'end_time', 'day_of_week', 'min_duration', 'max_duration'} or e.get('start_time', '00:00') != '00:00' \
            or e.get('end_time', '23:59') not in ('23:59', '24:00', '00:00'):
        return set()
    return set(e.get('day_of_week') or TAGE)


def energiepreis(t, cpo, heute):
    """Energiepreis inkl. MwSt. oder None, wenn er nicht eindeutig ist"""
    if t.get('currency') != 'EUR' or t.get('min_price'):
        return None
    if (t.get('start_date_time') or '')[:10] > heute or (t.get('end_date_time') or '9')[:10] < heute:
        return None
    preise, tage = set(), set()
    for el in t.get('elements') or []:
        ab = num((el.get('restrictions') or {}).get('min_duration')) or 0
        for c in el.get('price_components') or []:
            p, satz = num(c.get('price')) or 0, num(c.get('vat'))
            if c.get('type') == 'ENERGY':
                satz = MWST.get(cpo) if satz is None else satz
                if satz is None:
                    return None
                preise.add(round(p * (1 + satz / 100), 2))
                tage |= tage_ganz(el)
            elif p > 0 and (c.get('type') == 'FLAT' or ab < UEBERZIEHEN_AB):
                return None
    return preise.pop() if len(preise) == 1 and tage >= TAGE and 0.20 <= min(preise) <= 2.0 else None


def leistung(c):
    p = num(c.get('max_electric_power'))
    if p:
        return p / 1000
    return min((num(c.get('max_voltage')) or 0) * (num(c.get('max_amperage')) or 0) / 1000, OHNE_ANGABE_MAX)


def text(l, cid):
    """(Name, Adresse ohne Ort, Ort) – ohne Betreiber, Postcode und Land"""
    ort = clean(l.get('city'))
    strasse = re.sub(r'\s*,[\s,]*', ', ', INTERN.sub('', EIRCODE.sub('', clean(l.get('address'))))).strip(' ,')
    strasse = re.sub(r'^(?:0|[0-9A-Z]{4}\+[0-9A-Z]{2,3}), *', '', strasse)   # Tesla: Hausnummer 0 oder Plus Code
    roh = clean(l.get('name'))
    name = re.sub(r',?\s*Ireland\b', '', (VORNE[cid].sub('', roh) if cid in VORNE else roh)).strip(' ,-')
    if roh.startswith('ESB '):      # „ESB ecars Lakepoint Retail Park, Delvin Rd, Mullingar, Westmeath“; Adressfeld oft abgeschnitten
        teile = [x for x in (x.strip() for x in name.split(',')) if x]
        if len(teile) > 1:
            teile.pop()                  # Grafschaft
        if len(teile) > 1 and teile[-1].lower() == ort.lower():
            teile.pop()
        name = teile.pop(0) if teile and not STRASSE.search(teile[0]) else ''
        strasse = ', '.join(teile)
    return name, strasse, ort


HEUTE = datetime.date.today().isoformat()
cpos = load(sys.argv[1])
tarife = {(c['idro_id'], t['id']): t for c in load(sys.argv[2]) for t in c.get('tariffs') or []}
preis = {k: energiepreis(t, k[0], HEUTE) for k, t in tarife.items()}

# Fehlen Tarife, verlören die Stationen still ihren Preis: dann lieber abbrechen und den alten Stand behalten
genannt = {(c['idro_id'], i) for c in cpos for l in c.get('locations') or [] for e in l.get('evses') or []
           for k in e.get('connectors') or [] for i in k.get('tariff_ids') or []}
fehlt = {k for k in genannt if not any(c.get('type') == 'ENERGY' for el in (tarife.get(k) or {}).get('elements') or []
                                       for c in el.get('price_components') or [])}
leer = {k[0] for k in genannt} - {k[0] for k in genannt - fehlt}
if not genannt or leer or len(fehlt) > 0.1 * len(genannt):
    raise SystemExit('Tarife unvollständig: %d von %d fehlen, ganz ohne: %s' % (len(fehlt), len(genannt), sorted(leer) or '–'))

cand, stat = [], collections.Counter()
for cpo in cpos:
    cid = cpo['idro_id']
    op = NAMEN.get(cid) or clean(cpo.get('trading_name')) or clean(cpo.get('legal_entity_name')) or 'unbekannter Betreiber'
    for l in cpo.get('locations') or []:
        co = l.get('coordinates') or {}
        lat, lon = num(co.get('latitude')), num(co.get('longitude'))
        if lat is None or lon is None or not (51.3 < lat < 55.5 and -10.8 < lon < -5.9):
            stat['ohne brauchbare Koordinaten'] += 1
            continue
        kw, n, ccs, cha, mcs, term, prices = 0.0, 0, False, False, False, False, []
        for e in l.get('evses') or []:
            if e.get('status') in ('REMOVED', 'PLANNED'):
                continue
            best = 0.0
            for c in e.get('connectors') or []:
                p = leistung(c)
                if c.get('power_type') != 'DC' or p < MIN_KW:
                    continue
                best = max(best, p, 50)
                st = str(c.get('standard') or '')
                ccs |= 'COMBO' in st
                cha |= 'CHADEMO' in st
                mcs |= 'MCS' in st
                ids = [(cid, i) for i in c.get('tariff_ids') or []]
                adhoc = [i for i in ids if (tarife.get(i) or {}).get('type') == 'AD_HOC_PAYMENT']
                offen = [i for i in ids if not (tarife.get(i) or {'type': '-'}).get('type')]   # ohne Art: gilt für alle
                prices += [preis[i] for i in adhoc or offen if preis.get(i) is not None]
            if best:
                n += 1
                kw = max(kw, best)
                term |= bool(PAY_CAPS & set(e.get('capabilities') or []))
        if not n:
            continue
        stat['mit Preis' if prices else 'ohne Preis', op] += 1
        name, strasse, ort = text(l, cid)
        if name.lower() in (op.lower(), ort.lower()):
            name = ''
        ot = l.get('opening_times') or {}
        if not ot or ot.get('twentyfourseven'):
            h24, hours = True, ''
        else:
            iv = []
            for rh in ot.get('regular_hours') or []:
                try:
                    hb, mb = map(int, rh['period_begin'].split(':')[:2])
                    he, me = map(int, rh['period_end'].split(':')[:2])
                    iv.append((int(rh['weekday']), hb * 60 + mb, he * 60 + me))
                except (KeyError, ValueError, AttributeError):
                    pass
            h24, hours = merge_hours(iv)
        alles = ' '.join((name, strasse))
        cand.append({
            'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': ', '.join(x for x in (strasse, '' if strasse.lower().split(', ')[-1] == ort.lower() else ort) if x), 'kw': kw, 'n': n,
            'ccs': ccs, 'cha': cha, 'mcs': mcs, 'term': term, 'h24': h24, 'hours': hours,
            'truck': mcs or bool(TRUCK_RE.search(op + ' ' + name)),
            'rest': bool(REST_RE.search(alles)),   # parking_type ALONG_MOTORWAY steht auch an Dorfstraßen, daher nicht verwendet
            'price': min(prices) if prices else None, 'since': '',
        })


def marke(op):
    o = op.lower()
    return 'ezo' if 'easygo' in o else next((m for m in ('ezo', 'esb', 'applegreen', 'epower', 'tesla', 'ionity', 'circle k', 'lidl', 'weev',
                                                         'instavolt', 'porsche') if m in o), o)


def gleicher(osm_op, s):
    """Ersetzt der Registerstandort den aus OSM? Andere Betreiber nur bis 80 m: dort wurde meist nur der Betreiber gewechselt."""
    a, b = marke(osm_op), marke(s['op'])
    return True if a == b or (a, b) == ('ezo', 'lidl') else 'near'   # EasyGo (heute EZO) betrieb die Säulen bei Lidl


print('DXP Irland: Betreiber', len(cpos), '· Standorte', sum(len(c.get('locations') or []) for c in cpos), '· DC ab 50 kW:', len(cand), '· Stand', HEUTE)
for k, v in sorted(stat.items(), key=str):
    print('  ', k if isinstance(k, str) else ' '.join(k), v)
sites = cluster(cand)
motorway(sites, 'IRL')
write('IE', sites, HEUTE, 'tii', 'CC BY 4.0, Transport Infrastructure Ireland (TII), Data Exchange Platform', match=gleicher)
