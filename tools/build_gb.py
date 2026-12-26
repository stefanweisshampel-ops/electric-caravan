"""Baut die Ladesäulendaten für Großbritannien (Gespann-Lader) aus den offenen Betreiberdaten.

Quelle:  Public Charge Point Regulations 2023 (PCPR), reg. 10: Jeder Betreiber öffentlicher Ladepunkte muss seit
         24.11.2024 Standorte und Tarife als OCPI 2.2.1 kostenlos veröffentlichen, Lizenz Open Government Licence v3.0.
         Ein zentrales Verzeichnis gibt es nicht (das National Chargepoint Registry wurde am 28.11.2024 abgeschaltet),
         also wird jeder Betreiber einzeln abgefragt. Übersicht der Feeds:
         github.com/osholt/tailendcharlie (docs/ev-charging-open-data-feeds.md),
         github.com/JamieNathaniel97/ev-charging-prices (feeds/registry.toml).
         Feeds ohne Schlüssel: ChargePlace Scotland, Evolt, PoGo, GeniePoint, Monta.
         Feeds mit Zugangsdaten (GitHub-Secrets, siehe FEEDS): Osprey (OSPREY_USER, OSPREY_PASS), GRIDSERVE
         (GRIDSERVE_KEY, höchstens ein Abruf je 30 s) sowie über Eco-Movement
         (open-chargepoints.com, ein Token je Betreiber) BP Pulse (BPPULSE_TOKEN), Shell Recharge, IONITY, Allego, Blink,
         EVYVE, Source EV, ChargePoint (KEY_<ID>). Fehlt ein Secret, wird der Betreiber übersprungen.
         Grenze laut Eco-Movement: 30 Abrufe je Stunde und Endpunkt, höchstens 1000 Einträge je Seite.
         Nicht aufgenommen, weil dort nur langsam (AC) geladen wird: char.gy (Laternen-Lader), Urban Fox (Straßenrand),
         ubitricity. Arnold Clark (Fuuse) ist ohne bekannten Pfad. InstaVolt, Fastned folgen später:
         dafür genügt ein Eintrag in FEEDS (und die Secrets in .github/workflows/gb.yml).
Rückfall: Alle übrigen Betreiber (u. a. Tesla, InstaVolt) kommen aus OpenStreetMap (data/GB/osm.json,
         monatlich vom Europa-Workflow). Ein OSM-Standort fällt nur weg, wenn ein Feed-Standort desselben Betreibers
         in der Nähe liegt: An britischen Raststätten stehen oft mehrere Betreiber nebeneinander.
Preise:  Ad-hoc-Energiepreis aus den OCPI-Tarifen (GBP ohne MwSt.), 20 % MwSt. aufgeschlagen, in EUR umgerechnet mit dem
         EZB-Referenzkurs (beim Abruf in rate.txt gespeichert, sonst Umgebungsvariable EUR_GBP).
Orte:    data/GB/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_gb.py --fetch <Verzeichnis>
         python3 build_gb.py <Verzeichnis>
Ausgabe: ../data/GB/sites.json (Spalte 14 = Quelle 'pcpr' bzw. 'osm')
"""
import base64, collections, concurrent.futures, gzip, json, os, re, sys, time, urllib.parse, urllib.request
from registerlib import clean, cluster, merge_hours, motorway, osm_fallback, write, TRUCK_RE

UA = 'gespann-lader.de/1.0 (info@gespann-lader.de)'
MIN_KW = 50
VAT = 20.0
SMART = 'https://info.smartcharging.uk/public_feed/locations/'
ECO = 'https://open-chargepoints.com/api/ocpi/cpo/2.2.1/'
# Eine Quelle = ein Eintrag. Felder:
#   name     Betreibername auf der Karte
#   loc      URL der Standorte
#   tar      URL der Tarife; '' = keine; COMBINED = stehen in derselben Antwort wie die Standorte
#   auth     'none', 'basic' (secrets = Benutzer, Passwort), 'bearer' (secrets = Token) oder 'key' (secrets = Schlüssel)
#   header   Name der Kopfzeile bei auth 'key'
#   secrets  Namen der Umgebungsvariablen (GitHub-Secrets); fehlt eine, wird die Quelle übersprungen
#   paging   'none', 'offset' (offset/limit), 'link' (OCPI-Link-Header) oder 'cursor' (Monta)
#   size     Einträge je Seite;  pause = Sekunden zwischen zwei Abrufen (Seiten, Standorte und Tarife)
#   match    Regex für Schreibweisen des Betreibers (Feeds und OSM), damit OSM-Standorte nicht doppelt erscheinen
COMBINED = 'combined'


def feed(name, loc, tar='', auth='none', secrets=(), paging='none', size=0, pause=1.0, match='', header='Authorization'):
    assert len(secrets) == {'none': 0, 'basic': 2, 'bearer': 1, 'key': 1}[auth], name
    return {'name': name, 'loc': loc, 'tar': tar, 'auth': auth, 'secrets': secrets, 'paging': paging, 'size': size,
            'pause': pause, 'header': header, 'match': re.compile(match, re.I) if match else None}


def smart(name, no, match):
    return feed(name, SMART + no, SMART + no + '/tariffs', paging='offset', size=500, match=match)


def eco(name, secret, match=''):
    # Schrägstrich am Ende: ohne ihn antwortet Eco-Movement mit einer Umleitung (307)
    return feed(name, ECO + 'locations/', ECO + 'tariffs/', 'bearer', (secret,), 'link', 1000, 5.0, match)


FEEDS = {
    'geniepoint': feed('GeniePoint', 'https://opendata.geniepoint.co.uk/locations', 'https://opendata.geniepoint.co.uk/tariffs',
                       match=r'genie'),
    'cps': smart('ChargePlace Scotland', '2463', r'chargeplace|\bcps\b'),
    'evolt': smart('Evolt', '3666', r'e\.?\s?volt|swarco'),
    'pogo': smart('PoGo Charge', '4009', r'\bpogo'),
    'monta': feed('Monta', 'https://public-api.monta.com/api/v1/open-data/locations', paging='cursor', size=500),
    'osprey': feed('Osprey', 'https://apigw.ospreycharging.co.uk/portal/backend/opendata/ocpi221', COMBINED,
                   'basic', ('OSPREY_USER', 'OSPREY_PASS'), match=r'\bosprey'),
    'gridserve': feed('GRIDSERVE', 'https://api.gridserve.com/ocpi/v1/locations', 'https://api.gridserve.com/ocpi/v1/tariffs',
                      'key', ('GRIDSERVE_KEY',), pause=31.0, match=r'gridserve|electric highway|ecotricity',
                      header='ec-subscription-key'),
    'bppulse': eco('BP Pulse', 'BPPULSE_TOKEN', r'\bbp\b|bp ?pulse|^pulse$|chargemaster|polar'),
    'shell': eco('Shell Recharge', 'KEY_SHELL', r'shell'),
    'ionity': eco('IONITY', 'KEY_IONITY', r'ionity'),
    'allego': eco('Allego', 'KEY_ALLEGO', r'allego'),
    'blink': eco('Blink', 'KEY_BLINK', r'blink|electric ?blue|\beb charging'),
    'evyve': eco('EVYVE', 'KEY_EVYVE', r'evyve'),
    'sourceev': eco('Source EV', 'KEY_SOURCEEV', r'source ?ev'),
    'chargepoint': eco('ChargePoint', 'KEY_CHARGEPOINT'),
}
PLATFORMS = {'monta', 'chargepoint'}   # Plattformen mit vielen Betreibern: kein vollständiges Netz eines Betreibers
MAX_PAGES = 400
BUDGET = 480      # Sekunden je Abruf (Standorte bzw. Tarife eines Betreibers): Ein hängender Server hält nicht den Lauf auf
# Feeds, die GitHub-Server zeitweise sperren (GeniePoint: HTTP 403): Der letzte erfolgreiche Abruf liegt in
# tools/cache/gb und springt ein, damit die Standortzahl nicht von Woche zu Woche schwankt.
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache', 'gb')
CACHED = {'geniepoint'}
CACHE_MAX_DAYS = 90
REST_RE = re.compile(r'\bservices\b|service area|motorway|\bm\d{1,2}\b.*junction|\bj\d{1,2}\b', re.I)
PAY_CAPS = {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE', 'CONTACTLESS_CARD_SUPPORT'}


# ---------------------------------------------------------------- Abruf

def auth_header(f):
    """Kopfzeile (Name, Wert) mit den Zugangsdaten; () = ohne Anmeldung, None = Zugangsdaten fehlen."""
    v = [os.environ.get(n, '').strip() for n in f['secrets']]
    if not all(v):
        return None
    if f['auth'] == 'basic':
        return f['header'], 'Basic ' + base64.b64encode(':'.join(v).encode('utf-8')).decode('ascii')
    if f['auth'] == 'none':
        return ()
    return f['header'], 'Bearer ' + v[0] if f['auth'] == 'bearer' else v[0]


def host(url):
    return urllib.parse.urlsplit(url).netloc


def get(url, auth=(), end=None):
    """JSON und Kopfzeilen einer Seite; end = Zeitpunkt (time.monotonic), ab dem aufgegeben wird."""
    end = end or time.monotonic() + BUDGET
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json', 'Accept-Encoding': 'gzip'})
    if auth:
        req.add_unredirected_header(*auth)   # bei Umleitungen nicht an andere Server weitergeben
    for attempt in range(4):
        left = end - time.monotonic()
        if left <= 0:
            raise TimeoutError('Zeitgrenze von %d s erreicht' % BUDGET)
        try:
            with urllib.request.urlopen(req, timeout=min(120, left)) as r:
                parts = []
                while True:
                    b = r.read1(1 << 16)   # stückweise, damit die Zeitgrenze auch bei tröpfelnder Antwort greift
                    if not b:
                        break
                    parts.append(b)
                    if time.monotonic() > end:
                        raise TimeoutError('Zeitgrenze von %d s erreicht' % BUDGET)
                hdr = r.headers
            b = b''.join(parts)
            return json.loads(gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b), hdr
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            ra = e.headers.get('Retry-After') or ''
            why, wait = 'HTTP %d' % e.code, int(ra) if ra.isdigit() and int(ra) else 30 * (attempt + 1)
        except OSError as e:   # URLError, Zeitüberschreitung, abgebrochene Verbindung
            if attempt == 3:
                raise
            why, wait = str(e), 30 * (attempt + 1)
        if time.monotonic() + wait > end:
            raise TimeoutError('%s, nächster Versuch erst in %d s, Zeitgrenze %d s' % (why, wait, BUDGET))
        print('%s: %s, neuer Versuch in %d s' % (host(url), why, wait))
        time.sleep(wait)


def items(d, kind='loc'):
    """Liste der Standorte bzw. Tarife aus einer Antwort: reine Liste, OCPI-Hülle {"data": [...]} oder beides zusammen
    ({"locations": [...], "tariffs": [...]}, auch unterhalb von "data")."""
    if isinstance(d, list):
        return d
    if not isinstance(d, dict):
        return []
    low = {k.lower(): v for k, v in d.items()}
    for k in ('locations', 'items') if kind == 'loc' else ('tariffs', 'items'):
        if isinstance(low.get(k), (list, dict)):
            return items(low[k], kind)
    return items(low['data'], kind) if isinstance(low.get('data'), (list, dict)) else []


def fetch_all(url, paging, size, pause, auth=(), kind='loc'):
    out, page, after, nxt = [], 0, None, None
    t0 = time.monotonic()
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
        d, hdr = get(u, auth, t0 + BUDGET)
        got = items(d, kind)
        out += got
        page += 1
        if page % 10 == 0:
            print('%s: Seite %d, %d Einträge, %d s' % (host(url), page, len(out), time.monotonic() - t0))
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
            if urllib.parse.urlsplit(nxt)[:2] != urllib.parse.urlsplit(url)[:2]:
                raise ValueError('Folgeseite auf fremdem Server')   # Zugangsdaten nicht dorthin schicken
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


def load_feed(fid, f, kind, auth):
    what = 'Standorte' if kind == 'loc' else 'Tarife'
    try:
        data = fetch_all(f[kind], f['paging'], f['size'], f['pause'], auth, kind)
    except Exception as e:  # ein ausgefallener Betreiber soll die übrigen nicht aufhalten
        print('::warning::%s: %s nicht geladen (%s)' % (f['name'], what, e))
        return cache_get(fid, kind, f['name'])
    if not data:
        print('::warning::%s: Antwort ohne %s' % (f['name'], what))
    if fid in CACHED and data:
        cache_put(fid, kind, data)
    return data


def load_combined(f, auth):
    """Standorte und Tarife aus einer einzigen Antwort (Osprey)."""
    try:
        d, _ = get(f['loc'], auth)
    except Exception as e:
        print('::warning::%s: nicht geladen (%s)' % (f['name'], e))
        return [], []
    # Eine reine Liste enthielte nur Standorte, also keine Tarife
    locs, tars = items(d, 'loc'), items(d, 'tar') if isinstance(d, dict) and not isinstance(d.get('data'), list) else []
    if not locs or not tars:
        print('::warning::%s: Antwort mit %d Standorten und %d Tarifen, Felder: %s' % (
            f['name'], len(locs), len(tars), ', '.join(sorted(d)) if isinstance(d, dict) else type(d).__name__))
    return locs, tars


def fetch_feed(d, fid, f):
    name, auth = f['name'], auth_header(f)
    if auth is None:
        print('%s: Zugangsdaten fehlen (%s), übersprungen' % (name, ', '.join(f['secrets'])))
        return 0
    t0 = time.monotonic()
    if f['tar'] == COMBINED:
        locs, tars = load_combined(f, auth)
    else:
        locs = load_feed(fid, f, 'loc', auth)
        tars = None
        if locs and f['tar']:
            time.sleep(f['pause'])
            tars = load_feed(fid, f, 'tar', auth)
    if not locs:
        return 0
    json.dump(locs, open(os.path.join(d, fid + '.loc.json'), 'w', encoding='utf-8'))
    if tars:
        json.dump(tars, open(os.path.join(d, fid + '.tar.json'), 'w', encoding='utf-8'))
    print('%s: Standorte %d, Tarife %d, %d s' % (name, len(locs), len(tars or []), time.monotonic() - t0))
    return 1


def fetch(d):
    os.makedirs(d, exist_ok=True)
    sys.stdout.reconfigure(line_buffering=True)   # Protokoll auch bei einem Abbruch vollständig
    # Verschiedene Server gleichzeitig, Quellen auf demselben Server nacheinander
    groups = collections.defaultdict(list)
    for fid, f in FEEDS.items():
        groups[host(f['loc'])].append((fid, f))
    with concurrent.futures.ThreadPoolExecutor(len(groups)) as ex:
        ok = sum(ex.map(lambda g: sum(fetch_feed(d, fid, f) for fid, f in g), groups.values()))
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


def snake(x):
    """Feldnamen wie in OCPI: Osprey schreibt in den Tarifen priceComponents statt price_components."""
    if isinstance(x, dict):
        return {re.sub(r'(?<=[a-z])([A-Z])', r'_\1', k).lower(): snake(v) for k, v in x.items()}
    return [snake(v) for v in x] if isinstance(x, list) else x


def tariff_prices(tars):
    """Tarif-ID → (Energiepreis in EUR/kWh inkl. MwSt. ohne Zeit-/Mengenstaffeln, ausdrücklich Ad-hoc-Tarif?)."""
    out = {}
    for t in snake(tars):
        tid = t.get('id')
        if tid is None or (t.get('currency') or 'GBP').upper() != 'GBP':
            continue
        if t.get('type') not in (None, 'AD_HOC_PAYMENT', 'REGULAR'):
            continue
        best = None
        for el in t.get('elements') or []:
            r = el.get('restrictions') or {}
            if any(r.get(k) not in (None, '', []) for k in ('start_time', 'end_time', 'day_of_week', 'min_kwh', 'max_kwh', 'min_duration',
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
                out[str(tid)] = (round(eur, 2), t.get('type') == 'AD_HOC_PAYMENT')
    return out


def party(o):
    return clean((o or {}).get('name'))


# Schreibweisen eines Betreibers (Feeds und OSM) → Schlüssel und einheitlicher Name auf der Karte
ALIAS = [(f['match'], fid, f['name']) for fid, f in FEEDS.items() if f['match']]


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
for fid, f in FEEDS.items():
    fname = f['name']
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
                pr = [tar[str(tid)] for tid in c.get('tariff_ids') or [] if str(tid) in tar]
                # Nennt der Anschluss einen Ad-hoc-Tarif, zählt nur dieser und nicht der allgemeine (REGULAR)
                prices += [v for v, adhoc in pr if adhoc] or [v for v, _ in pr]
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
        name = re.sub(r'^(EH|HU|EF) - ', '', name)   # GRIDSERVE: interne Kürzel vor dem Namen
        # „Patrons“ (GRIDSERVE) = nur für Gäste, eigener Tarif
        if re.search(r'restricted access|private|staff only|residents only|\bpatrons\b', op + ' ' + name, re.I):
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
    pr = sorted(c['price'] for c in cand if c['feed'] == fid and c['price'] is not None)
    print('%s: Standorte %d, davon DC ab %d kW %d, Tarife mit Preis %d, Preise %s' % (
        fname, len(locs), MIN_KW, n_dc, len(tar),
        '%.2f–%.2f €, Mitte %.2f €' % (pr[0], pr[-1], pr[len(pr) // 2]) if pr else 'keine'))

if not cand:
    sys.exit('Keine Standorte aus den Feeds')
STAND = time.strftime('%Y-%m-%d')  # Tag des Abrufs (die Feeds sind Livedaten)
print('EUR/GBP', EUR_GBP, '· Feed-Kandidaten', len(cand), dict(stats))

# Betreiber mit eigenem Feed (z. B. EVYVE) nicht zusätzlich über eine Plattform (Monta) zählen
OWN = {fid for fid, f in FEEDS.items() if fid not in PLATFORMS and stats.get(f['name'])}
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
