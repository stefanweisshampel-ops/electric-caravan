"""Baut die Ladesäulendaten für Großbritannien (Gespann-Lader) aus den offenen Betreiberdaten.

Quelle:  Public Charge Point Regulations 2023 (PCPR), reg. 10: Jeder Betreiber öffentlicher Ladepunkte muss seit
         24.11.2024 Standorte und Tarife als OCPI 2.2.1 kostenlos veröffentlichen, Lizenz Open Government Licence v3.0.
         Ein zentrales Verzeichnis gibt es nicht (das National Chargepoint Registry wurde am 28.11.2024 abgeschaltet),
         also wird jeder Betreiber einzeln abgefragt. Übersicht der Feeds:
         github.com/osholt/tailendcharlie (docs/ev-charging-open-data-feeds.md),
         github.com/JamieNathaniel97/ev-charging-prices (feeds/registry.toml).
         Feeds ohne Schlüssel: ChargePlace Scotland, Evolt, PoGo, GeniePoint, Monta.
         Feeds mit Schlüssel über Eco-Movement (open-chargepoints.com, ein Token je Betreiber, Umgebungsvariable
         KEY_<ID>, z. B. KEY_BPPULSE): BP Pulse, Shell Recharge, IONITY, Allego, Blink, EVYVE, Source EV, ChargePoint.
         Fehlt der Schlüssel, wird der Betreiber übersprungen. Grenze laut Eco-Movement: 30 Abrufe je Stunde und Endpunkt.
         Nicht aufgenommen, weil dort nur langsam (AC) geladen wird: char.gy (Laternen-Lader), Urban Fox (Straßenrand),
         ubitricity. Arnold Clark (Fuuse) ist ohne bekannten Pfad. GRIDSERVE, Fastned, Osprey folgen später.
Rückfall: Alle übrigen Betreiber (u. a. Tesla, InstaVolt, GRIDSERVE) kommen aus OpenStreetMap (data/GB/osm.json,
         monatlich vom Europa-Workflow). Ein OSM-Standort fällt nur weg, wenn ein Feed-Standort desselben Betreibers
         in der Nähe liegt: An britischen Raststätten stehen oft mehrere Betreiber nebeneinander.
Preise:  Ad-hoc-Energiepreis aus den OCPI-Tarifen (GBP ohne MwSt.), 20 % MwSt. aufgeschlagen, in EUR umgerechnet mit dem
         EZB-Referenzkurs (beim Abruf in rate.txt gespeichert, sonst Umgebungsvariable EUR_GBP).
Orte:    data/GB/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_gb.py --fetch <Verzeichnis>
         python3 build_gb.py <Verzeichnis>
Ausgabe: ../data/GB/sites.json (Spalte 14 = Quelle 'pcpr' bzw. 'osm')
"""
import collections, gzip, json, os, re, sys, time, urllib.parse, urllib.request
from registerlib import clean, cluster, merge_hours, motorway, osm_fallback, write, TRUCK_RE

UA = 'gespann-lader.de/1.0 (info@gespann-lader.de)'
MIN_KW = 50
VAT = 20.0
SMART = 'https://info.smartcharging.uk/public_feed/locations/'
ECO = 'https://open-chargepoints.com/api/ocpi/cpo/2.2.1/'
# id: (Name, Standorte-URL, Tarife-URL, Seitenart, Seitengröße, Pause zwischen Abrufen in s, Schlüssel-Variable)
FEEDS = {
    'cps': ('ChargePlace Scotland', SMART + '2463', SMART + '2463/tariffs', 'offset', 500, 1.0, ''),
    'evolt': ('Evolt', SMART + '3666', SMART + '3666/tariffs', 'offset', 500, 1.0, ''),
    'pogo': ('PoGo Charge', SMART + '4009', SMART + '4009/tariffs', 'offset', 500, 1.0, ''),
    'geniepoint': ('GeniePoint', 'https://opendata.geniepoint.co.uk/locations', 'https://opendata.geniepoint.co.uk/tariffs', 'none', 0, 1.0, ''),
    'monta': ('Monta', 'https://public-api.monta.com/api/v1/open-data/locations', '', 'cursor', 500, 1.0, ''),
}
for _id, _name in (('bppulse', 'BP Pulse'), ('shell', 'Shell Recharge'), ('ionity', 'IONITY'), ('allego', 'Allego'),
                   ('blink', 'Blink'), ('evyve', 'EVYVE'), ('sourceev', 'Source EV'), ('chargepoint', 'ChargePoint')):
    # Schrägstrich am Ende: ohne ihn antwortet Eco-Movement mit einer Umleitung (307)
    FEEDS[_id] = (_name, ECO + 'locations/', ECO + 'tariffs/', 'link', 1000, 5.0, 'KEY_' + _id.upper())
PLATFORMS = {'monta', 'chargepoint'}   # Plattformen mit vielen Betreibern: kein vollständiges Netz eines Betreibers
MAX_PAGES = 400
# Feeds, die GitHub-Server zeitweise sperren (GeniePoint: HTTP 403): Der letzte erfolgreiche Abruf liegt in
# tools/cache/gb und springt ein, damit die Standortzahl nicht von Woche zu Woche schwankt.
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache', 'gb')
CACHED = {'geniepoint'}
CACHE_MAX_DAYS = 90
REST_RE = re.compile(r'\bservices\b|service area|motorway|\bm\d{1,2}\b.*junction|\bj\d{1,2}\b', re.I)
PAY_CAPS = {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE', 'CONTACTLESS_CARD_SUPPORT'}


# ---------------------------------------------------------------- Abruf

def get(url, key=''):
    """JSON und Kopfzeilen einer Seite; key = Token für Eco-Movement (Authorization: Token …)."""
    h = {'User-Agent': UA, 'Accept': 'application/json', 'Accept-Encoding': 'gzip'}
    if key:
        h['Authorization'] = 'Token ' + key
    req = urllib.request.Request(url, headers=h)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                b = r.read()
                hdr = r.headers
            return json.loads(gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b), hdr
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            wait = int(e.headers.get('Retry-After') or 0) or 30 * (attempt + 1)
            if wait > 900:
                raise           # Stundenkontingent verbraucht: nicht den ganzen Lauf aufhalten
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError):
            if attempt == 3:
                raise
            time.sleep(30 * (attempt + 1))


def items(d):
    if isinstance(d, list):
        return d
    x = d.get('data')
    if isinstance(x, dict):
        x = x.get('locations') or x.get('tariffs') or x.get('items')
    return x if isinstance(x, list) else []


def fetch_all(url, paging, size, pause, key=''):
    out, page, after, nxt = [], 0, None, None
    while page < MAX_PAGES:
        if page:
            time.sleep(pause)
        if paging == 'offset':
            u = url + ('&' if '?' in url else '?') + 'offset=%d&limit=%d' % (len(out), size)
        elif paging == 'cursor':
            u = url + '?per_page=%d' % size + ('&after=%s' % after if after else '')
        elif paging == 'link':
            u = nxt or url + '?offset=0&limit=%d' % size
        else:
            u = url
        d, hdr = get(u, key)
        got = items(d)
        out += got
        page += 1
        if paging == 'none' or not got:
            break
        if paging == 'offset':
            total = ((d.get('meta') or {}).get('total') if isinstance(d, dict) else None)
            if len(got) < size or (total is not None and len(out) >= int(total)):
                break
        if paging == 'cursor':
            pg = ((d.get('meta') or {}).get('pagination') or {})
            if not pg.get('has_more') or not pg.get('after'):
                break
            after = pg['after']
        if paging == 'link':
            m = re.search(r'<([^>]+)>\s*;\s*rel="?next"?', hdr.get('Link') or '')
            if not m:
                break
            nxt = urllib.parse.urljoin(u, m.group(1))
    if page >= MAX_PAGES:
        print('::warning::%s: mehr als %d Seiten, Rest nicht geladen' % (url, MAX_PAGES))
    return out


def ecb_eur_gbp():
    import xml.etree.ElementTree as ET
    req = urllib.request.Request('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', headers={'User-Agent': UA})
    root = ET.fromstring(urllib.request.urlopen(req, timeout=60).read())
    for e in root.iter():
        if e.get('currency') == 'GBP':
            return float(e.get('rate'))
    raise ValueError('GBP fehlt im EZB-Kurs')


def cache_path(fid, kind):
    return os.path.join(CACHE, '%s.%s.json.gz' % (fid, kind))


def cache_put(fid, kind, data):
    os.makedirs(CACHE, exist_ok=True)
    with gzip.open(cache_path(fid, kind), 'wt', encoding='utf-8') as f:
        json.dump({'stand': time.strftime('%Y-%m-%d'), 'data': data}, f, separators=(',', ':'))


def cache_get(fid, kind, name):
    """Letzter erfolgreicher Abruf (tools/cache/gb), wenn der Betreiber die GitHub-Server gerade sperrt."""
    p = cache_path(fid, kind)
    if fid not in CACHED or not os.path.exists(p):
        return None
    with gzip.open(p, 'rt', encoding='utf-8') as f:
        c = json.load(f)
    age = (time.time() - time.mktime(time.strptime(c['stand'], '%Y-%m-%d'))) / 86400
    if age > CACHE_MAX_DAYS:
        print('::warning::%s: gespeicherter Stand vom %s ist älter als %d Tage, wird nicht mehr benutzt' % (name, c['stand'], CACHE_MAX_DAYS))
        return None
    print('::warning::%s: %s aus dem gespeicherten Stand vom %s' % (name, 'Standorte' if kind == 'loc' else 'Tarife', c['stand']))
    return c['data']


def load_feed(fid, name, url, paging, size, pause, kind, key=''):
    try:
        data = fetch_all(url, paging, size, pause, key)
    except Exception as e:  # ein ausgefallener Betreiber soll die übrigen nicht aufhalten
        print('::warning::%s: %s nicht geladen (%s)' % (name, 'Standorte' if kind == 'loc' else 'Tarife', e))
        return cache_get(fid, kind, name)
    if fid in CACHED and data:
        cache_put(fid, kind, data)
    return data


def fetch(d):
    os.makedirs(d, exist_ok=True)
    ok = 0
    for fid, (name, loc_url, tar_url, paging, size, pause, key_env) in FEEDS.items():
        key = os.environ.get(key_env, '').strip() if key_env else ''
        if key_env and not key:
            print('%s: kein Schlüssel (%s), übersprungen' % (name, key_env))
            continue
        locs = load_feed(fid, name, loc_url, paging, size, pause, 'loc', key)
        if not locs:
            continue
        json.dump(locs, open(os.path.join(d, fid + '.loc.json'), 'w', encoding='utf-8'))
        print(name, 'Standorte', len(locs))
        ok += 1
        if tar_url:
            tars = load_feed(fid, name, tar_url, paging, size, pause, 'tar', key)
            if tars:
                json.dump(tars, open(os.path.join(d, fid + '.tar.json'), 'w', encoding='utf-8'))
                print(name, 'Tarife', len(tars))
    try:
        rate = ecb_eur_gbp()  # erst abrufen: bei einem Fehler keine leere rate.txt hinterlassen
        open(os.path.join(d, 'rate.txt'), 'w').write(str(rate))
    except Exception as e:
        print('::warning::EZB-Kurs nicht geladen (%s), Ersatzwert wird benutzt' % e)
    if not ok:
        sys.exit('Kein Feed geladen')


if len(sys.argv) > 2 and sys.argv[1] == '--fetch':
    fetch(sys.argv[2])
    sys.exit(0)


# ---------------------------------------------------------------- Auswertung

D = sys.argv[1]
try:
    EUR_GBP = float(open(os.path.join(D, 'rate.txt')).read())
except (OSError, ValueError):
    EUR_GBP = float(os.environ.get('EUR_GBP') or 0.85)


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def tariff_prices(tars):
    """Tarif-ID → Ad-hoc-Energiepreis in EUR/kWh inkl. MwSt. (ohne Zeit-/Mengenstaffeln)."""
    out = {}
    for t in tars:
        tid = t.get('id')
        if tid is None or (t.get('currency') or 'GBP').upper() != 'GBP':
            continue
        if t.get('type') not in (None, 'AD_HOC_PAYMENT', 'REGULAR'):
            continue
        best = None
        for el in t.get('elements') or []:
            r = el.get('restrictions') or {}
            if any(k in r for k in ('start_time', 'end_time', 'day_of_week', 'min_kwh', 'max_kwh', 'min_duration',
                                    'max_duration', 'min_current', 'min_power', 'reservation')):
                continue
            for pc in el.get('price_components') or []:
                if pc.get('type') != 'ENERGY':
                    continue
                p = num(pc.get('price'))
                if p is None:
                    continue
                vat = num(pc.get('vat'))
                p = p * (1 + (VAT if vat is None else vat) / 100)
                best = p if best is None else min(best, p)
            if best is not None:
                break
        if best is not None:
            eur = best / EUR_GBP
            if 0.15 <= eur <= 2.0:
                out[str(tid)] = round(eur, 2)
    return out


def party(o):
    return clean((o or {}).get('name'))


# Schreibweisen eines Betreibers (Feeds und OSM) → Schlüssel und einheitlicher Name auf der Karte
ALIAS = [(re.compile(r'genie', re.I), 'geniepoint', 'GeniePoint'),
         (re.compile(r'chargeplace|\bcps\b', re.I), 'cps', 'ChargePlace Scotland'),
         (re.compile(r'e\.?\s?volt|swarco', re.I), 'evolt', 'Evolt'),
         (re.compile(r'\bpogo', re.I), 'pogo', 'PoGo Charge'),
         (re.compile(r'\bbp\b|bp ?pulse|^pulse$|chargemaster|polar', re.I), 'bppulse', 'BP Pulse'),
         (re.compile(r'shell', re.I), 'shell', 'Shell Recharge'),
         (re.compile(r'ionity', re.I), 'ionity', 'IONITY'),
         (re.compile(r'allego', re.I), 'allego', 'Allego'),
         (re.compile(r'blink|electric ?blue|\beb charging', re.I), 'blink', 'Blink'),
         (re.compile(r'evyve', re.I), 'evyve', 'EVYVE'),
         (re.compile(r'source ?ev', re.I), 'sourceev', 'Source EV')]


def opkey(op):
    for rx, k, _ in ALIAS:
        if rx.search(op or ''):
            return k
    return re.sub(r'[^a-z0-9]', '', (op or '').lower())


def canon(op):
    for rx, _, name in ALIAS:
        if rx.search(op or ''):
            return name
    return op


def operator(loc, feed_name):
    """Betreibername; Plattformen (Monta, ChargePoint) nennen sich oft selbst – dann den eigentlichen Betreiber nehmen."""
    names = [party(loc.get(k)) for k in ('operator', 'sub_operator', 'owner')]
    names = [n for n in names if n and not re.search(r'\bmonta\b|smart ?charging|redacted|^chargepoint', n, re.I)]
    op = names[0] if names else feed_name
    op = re.sub(r'\s+(ltd\.?|limited|plc|aps|gmbh|uk)$', '', op, flags=re.I)
    return canon(op)


cand, stats = [], collections.Counter()
for fid, (fname, *_rest) in FEEDS.items():
    p = os.path.join(D, fid + '.loc.json')
    if not os.path.exists(p):
        print('fehlt:', fname)
        continue
    locs = json.load(open(p, encoding='utf-8'))
    tp = os.path.join(D, fid + '.tar.json')
    tar = tariff_prices(json.load(open(tp, encoding='utf-8'))) if os.path.exists(tp) else {}
    n_dc = 0
    for loc in locs:
        if loc.get('publish') is False:
            continue
        # OCPI: 'country' = Land des Standorts (alpha-3), 'country_code' = Land des Betreibers (Monta: DK)
        if (loc.get('country') or 'GBR').upper() not in ('GBR', 'GB'):
            continue
        co = loc.get('coordinates') or {}
        lat, lon = num(co.get('latitude')), num(co.get('longitude'))
        if lat is None or lon is None or not (49.8 < lat < 61 and -8.7 < lon < 2):
            continue
        kw, n, ccs, cha, term, prices = 0.0, 0, False, False, False, []
        for e in loc.get('evses') or []:
            if e.get('status') == 'REMOVED':
                continue
            ekw, ecc, ech = 0.0, False, False
            for c in e.get('connectors') or []:
                if not str(c.get('power_type') or '').startswith('DC'):
                    continue
                p = num(c.get('max_electric_power'))
                if not p:
                    v, a = num(c.get('max_voltage')), num(c.get('max_amperage'))
                    p = v * a if v and a else 0
                k = p / 1000 if p > 2000 else p
                ekw = max(ekw, k)
                std = str(c.get('standard') or '')
                ecc |= 'COMBO' in std
                ech |= 'CHADEMO' in std
                for tid in c.get('tariff_ids') or []:
                    if str(tid) in tar:
                        prices.append(tar[str(tid)])
            if ekw >= MIN_KW:
                n += 1
                kw = max(kw, ekw)
                ccs |= ecc
                cha |= ech
                term |= bool(set(e.get('capabilities') or []) & PAY_CAPS)
        if not n:
            continue
        op = operator(loc, fname)
        name = re.sub(r'\s+\d{1,2}-[A-Z]$', '', clean(loc.get('name')))   # Monta: „Waterside Inn 01-A“ = Säule 01-A
        if re.search(r'restricted access|private|staff only|residents only', op + ' ' + name, re.I):
            continue
        n_dc += 1
        if name.lower() in (op.lower(), clean(loc.get('address')).lower()) or re.fullmatch(r'(charger|evse|cp)?\s*[\d\s_#-]*', name, re.I):
            name = ''
        ot = loc.get('opening_times') or {}
        h24, hours = True, ''
        if ot.get('twentyfourseven') is False:
            iv = []
            for rh in ot.get('regular_hours') or []:
                try:
                    b = [int(x) for x in rh['period_begin'].split(':')]
                    en = [int(x) for x in rh['period_end'].split(':')]
                    iv.append((int(rh['weekday']), b[0] * 60 + b[1], en[0] * 60 + en[1]))
                except (KeyError, TypeError, ValueError):
                    pass
            if iv:
                h24, hours = merge_hours(iv)
        street, pc, city = clean(loc.get('address')), clean(loc.get('postal_code')), clean(loc.get('city'))
        text = op + ' | ' + name
        cand.append({
            'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': ', '.join(x for x in (street, (pc + ' ' + city).strip()) if x),
            'kw': kw, 'n': n, 'ccs': ccs or not cha, 'cha': cha, 'mcs': False, 'term': term, 'h24': h24, 'hours': hours,
            'truck': bool(TRUCK_RE.search(text)) or kw >= 600, 'rest': bool(REST_RE.search(text + ' ' + street)),
            'price': min(prices) if prices else None, 'since': '', 'src': 'pcpr', 'feed': fid,
        })
    stats[fname] = n_dc
    print('%s: Standorte %d, davon DC ab %d kW %d, Tarife mit Preis %d' % (fname, len(locs), MIN_KW, n_dc, len(tar)))

if not cand:
    sys.exit('Keine Standorte aus den Feeds')
STAND = time.strftime('%Y-%m-%d')  # Tag des Abrufs (die Feeds sind Livedaten)
print('EUR/GBP', EUR_GBP, '· Feed-Kandidaten', len(cand), dict(stats))

# Betreiber mit eigenem Feed (z. B. EVYVE) nicht zusätzlich über eine Plattform (Monta) zählen
OWN = {opkey(FEEDS[f][0]) for f in FEEDS if f not in PLATFORMS and stats.get(FEEDS[f][0])}
n0 = len(cand)
cand = [c for c in cand if not (c['feed'] in PLATFORMS and opkey(c['op']) in OWN)]
if len(cand) < n0:
    print('Plattform-Einträge von Betreibern mit eigenem Feed entfernt:', n0 - len(cand))
sites = cluster(cand)
motorway(sites, 'GBR')


# ---------------------------------------------------------------- OSM-Rückfall nur je Betreiber

def same_op(osm_op, site):
    """OSM-Standort durch den Feed-Standort ersetzt? Nur bei gleichem Betreiber; OSM ohne Betreiber nur ganz nah."""
    a, b = opkey(osm_op), opkey(site['op'])
    if not a or osm_op == 'unbekannter Betreiber':
        return 'near'
    return a == b or (len(a) >= 4 and len(b) >= 4 and (a in b or b in a))


# Betreiber mit eigenem Feed müssen dort alle öffentlichen Ladepunkte melden: Ihre OSM-Standorte ohne Gegenstück im Feed
# sind meist abgebaut (GeniePoint hat z. B. viele Standorte aufgegeben) und fallen ganz weg.
FULL = OWN
extra = [e for e in osm_fallback('GB', sites, match=same_op) if opkey(e['op']) not in FULL]
for e in extra:
    e['op'] = canon(e['op'])   # „bp pulse“, „BP“, „Pulse“ … auf der Karte als ein Betreiber
print('OSM-Ergänzung ohne Betreiber mit eigenem Feed:', len(extra))
write('GB', sites + extra, STAND, 'pcpr',
      'Offene Betreiberdaten nach den Public Charge Point Regulations 2023, Open Government Licence v3.0 '
      '(Contains public sector information licensed under the Open Government Licence v3.0); '
      'übrige Standorte: ODbL 1.0, © OpenStreetMap-Mitwirkende',
      extra={'eur_gbp': EUR_GBP, 'feeds': sorted(k for k, v in stats.items() if v)}, fallback=False)
