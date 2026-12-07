"""Baut die Ladesäulendaten für Belgien (Gespann-Lader) aus dem Nationalen Zugangspunkt (transportdata.be).

Quelle:  „Public charging infrastructure static dataset selected CPOs (DATEX II)“ auf transportdata.be,
         bereitgestellt von Eco-Movement: https://nap-be.eco-movement.com/datex2/v1/locations
         (DATEX II v3 JSON, AFIR-Profil, täglich erneuert, seitenweise je 1000 Standorte).
         Freier Zugang nach AFIR Art. 20; der Token (Secret ECOMOVEMENT_TOKEN) dient nur der Begrenzung der Abrufe:
         /locations höchstens 30 Abrufe je Stunde, je IP 1 Abruf alle 10 Sekunden.
         Enthalten sind nur die Betreiber, die über Eco-Movement melden (u. a. ENGIE Vianeo, Eneco, Sparki, IONITY);
         fehlende Standorte ergänzt OpenStreetMap (data/BE/osm.json, registerlib.osm_fallback).
Preise:  Ad-hoc-Tarif (ratePolicy adHoc) €/kWh, MwSt. (21 %) aufgeschlagen, Auswertung wie bei den deutschen
         AFIR-Daten (afir_import.eval_prices: Tagespreis um 14 Uhr).
Orte:    data/BE/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_be.py --fetch <Verzeichnis>   (Token in der Umgebungsvariable ECOMOVEMENT_TOKEN)
         python3 build_be.py <Verzeichnis>
Ausgabe: ../data/BE/sites.json (Spalte 14 = Quelle 'ecomovement')
"""
import glob, gzip, json, os, re, sys, time, datetime, urllib.request
from registerlib import clean, cluster, motorway, write, TRUCK_RE
from afir_import import eval_prices, rate_prices, val, walk

API = 'https://nap-be.eco-movement.com/datex2/v1/locations'
MIN_KW = 50
MAX_PAGES = 25                  # Grenze 30 Abrufe je Stunde
REST_RE = re.compile(r'\baire de\b|rustplaats|autosnelweg|autoroute|service area', re.I)
CARD = {'creditCard', 'debitCard', 'pinpad', 'nfc'}


def fetch(d):
    tok = os.environ.get('ECOMOVEMENT_TOKEN', '')
    if not tok:
        sys.exit('ECOMOVEMENT_TOKEN fehlt')
    os.makedirs(d, exist_ok=True)
    url, page = API, 0
    while url and page < MAX_PAGES:
        if page:
            time.sleep(12)          # je IP höchstens 1 Abruf alle 10 Sekunden
        req = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + tok, 'Accept': 'application/json',
                                                   'Accept-Encoding': 'gzip',
                                                   'User-Agent': 'gespann-lader.de/1.0 (info@gespann-lader.de)'})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    b = r.read()
                    link = r.headers.get('Link') or ''
                break
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == 2:
                    raise
                time.sleep(int(e.headers.get('Retry-After') or 60))
        if b[:2] == b'\x1f\x8b':
            b = gzip.decompress(b)
        n = len(json.loads(b)['aegiEnergyInfrastructureTablePublication']['energyInfrastructureTable'][0]
                .get('energyInfrastructureSite') or [])
        open(os.path.join(d, 'page%02d.json' % page), 'wb').write(b)
        print('Seite', page, n, 'Standorte')
        m = re.search(r'<([^>]+)>\s*;\s*rel="?next"?', link)
        url = m.group(1) if m and n else None
        page += 1
    if url:
        print('::warning::Mehr als', MAX_PAGES, 'Seiten – Rest nicht geladen')


def txt(o):
    v = (o or {}).get('values') or []
    return clean(v[0].get('value')) if v else ''


def org(o):
    return txt(((o or {}).get('afacAnOrganisation') or {}).get('name'))


def coords(site):
    for holder in (site.get('entrance') or []) + [site.get('locationReference') or {}]:
        for k in ('locAreaLocation', 'locPointLocation'):
            c = (holder.get(k) or {}).get('coordinatesForDisplay')
            if c and c.get('latitude') is not None:
                return float(c['latitude']), float(c['longitude']), holder[k]
    return None


def nice(x):
    """GROSSSCHRIFT („SINT-DENIJS“, „HOOGSTRAAT 24 C“) in normale Schreibweise."""
    if x.isupper() and len(x) > 3:
        return re.sub(r"[A-ZÀ-Þ]+", lambda m: m.group(0).capitalize() if len(m.group(0)) > 1 else m.group(0), x)
    return x


if len(sys.argv) > 2 and sys.argv[1] == '--fetch':
    fetch(sys.argv[2])
    sys.exit(0)

D = sys.argv[1]
SITES, STAND = [], ''
for f in sorted(glob.glob(os.path.join(D, 'page*.json'))):
    pub = json.load(open(f, encoding='utf-8'))['aegiEnergyInfrastructureTablePublication']
    STAND = STAND or (pub.get('publicationTime') or '')[:10]
    for t in pub.get('energyInfrastructureTable') or []:
        SITES += t.get('energyInfrastructureSite') or []

cand, seen = [], set()
for s in SITES:
    if s.get('idG') in seen:
        continue
    seen.add(s.get('idG'))
    c = coords(s)
    if not c:
        continue
    lat, lon, loc = c
    if not (49.45 < lat < 51.55 and 2.5 < lon < 6.45):
        continue
    kw, n, ccs, cha, term, prices = 0.0, 0, False, False, False, []
    for st in s.get('energyInfrastructureStation') or []:
        pay = {val(x) for x in st.get('authenticationAndIdentificationMethods') or []}
        for rp in st.get('refillPoint') or []:
            cp = rp.get('aegiElectricChargingPoint') or {}
            if val(cp.get('currentType')) != 'dc':
                continue
            pw = [float(x) for x in cp.get('availableChargingPower') or [] if x]
            pw += [float(x.get('maxPowerAtSocket') or 0) for x in cp.get('connector') or []]
            p = max(pw) if pw else 0
            p = p / 1000 if p > 1000 else p
            if p < MIN_KW:
                continue
            n += 1
            kw = max(kw, p)
            types = {val(x.get('connectorType')) for x in cp.get('connector') or []}
            ccs |= any('COMBO' in (t or '') for t in types)
            cha |= 'chademo' in types
            term |= bool(pay & CARD)
            for x in walk(cp.get('energyProduct') or []):
                for r in x.get('energyRate') or [] if isinstance(x.get('energyRate'), list) else []:
                    ev = eval_prices(rate_prices(r) or [])
                    if ev and 0.20 <= ev['tag'] <= 2.0:
                        prices.append(round(ev['tag'], 2))
    if not n:
        continue
    op = org(s.get('operator')) or org(s.get('energyDistributor')) or org(s.get('owner')) or 'unbekannter Betreiber'
    a = ((loc.get('locLocationExtensionG') or {}).get('FacilityLocation') or {}).get('address') or {}
    street = ' '.join(txt(l.get('text')) for l in sorted(a.get('addressLine') or [], key=lambda l: l.get('order') or 0))
    street, city, pc = nice(clean(street)), nice(txt(a.get('city'))), clean(a.get('postcode'))
    if re.fullmatch(r'0\d{4}', pc):
        pc = pc[1:]                 # „04020“ → „4020“ (belgische PLZ sind vierstellig)
    addr = ', '.join(x for x in (street, (pc + ' ' + city).strip()) if x)
    # Name: Marke ohne Betreiber-Vorsatz („Eneco eMobility …“, „ENGIE Vianeo - …“); Adressen und Ortsnamen weglassen
    name = txt(s.get('brand')) or txt(s.get('name'))
    for _ in range(3):              # „IONITY GmbH IONITY Bilzen“ → „Bilzen“
        name = re.sub(r'^(GmbH|NV|BV|SA|SRL|BVBA)\b\s*', '', name.strip(' -–,'))
        for pre in (op + ' eMobility', op):
            if name.lower().startswith(pre.lower()):
                name = name[len(pre):].strip(' -–,')
                break
    name = re.sub(r'^[A-Z]{2}\d{3,}\s*-\s*', '', name)    # Shell-Kennungen wie „BE9137 - …“
    name = re.sub(r'\s+BE$', '', name.strip(' -–,'))
    low = name.lower()
    if (not name or low in (city.lower(), op.lower(), 'private', 'public', 'publique') or re.fullmatch(r'[\d\s_-]+', name) or (street and street.split(' ')[0].lower() in low)
            or (pc and pc in name) or re.search(r'\b(belgi[eë]|belgique)\b', low)
            or re.fullmatch(r'[\w\s\'-]+\s*,\s*[^,]*\d+\w?', name)):
        name = ''
    nm = op + ' | ' + name
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addr, 'kw': kw, 'n': n,
        'ccs': ccs or not cha, 'cha': cha, 'mcs': False, 'term': term, 'h24': True, 'hours': '',
        'truck': bool(TRUCK_RE.search(nm)), 'rest': bool(REST_RE.search(nm)),
        'price': min(prices) if prices else None, 'since': '',
    })

print('Eco-Movement (NAP Belgien): Standorte', len(seen), '· DC ab', MIN_KW, 'kW:', len(cand), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'BEL')
write('BE', sites, STAND, 'ecomovement', 'Nationaler Zugangspunkt Belgien (transportdata.be), Daten über Eco-Movement, AFIR Art. 20')
