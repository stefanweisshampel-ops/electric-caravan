#!/usr/bin/env python3
"""Erzeugt statische, suchmaschinenfreundliche Seiten aus den Stationsdaten.

  /autobahn/                 Übersicht aller Autobahnen
  /autobahn/a9/              Schnelllader entlang der A9 mit Preisen und Gespann-Bewertungen
  /app/                      App-Seite mit dem Test bei Google Play (aus tools/app.html)
  /faq/                      Häufige Fragen (aus tools/faq.html)
  /route/daenemark/          Route nach Dänemark (Text aus tools/route-daenemark.html, Tabellen aus den Bewertungen)
  /en/…                      dieselben Seiten auf Englisch (Vorlagen tools/*.en.html); /en/ selbst ist die Karte,
                             erzeugt aus index.html
  /sitemap.xml               alle Seiten

Die Bewertungen holt das Skript über die öffentliche Abfrage site_stats aus Supabase
(Adresse und Schlüssel aus config.js). Alternativ: --stats datei.json
Aufruf aus dem Projektordner:  python3 tools/build_pages.py
"""
import datetime
import html
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SITE = 'https://gespann-lader.de'
MIN_KW = 100
STATUS = {'ja': 'Durchfahrt möglich', 'rangieren': 'Ohne Abkoppeln, rangieren nötig', 'eng': 'Nur wenn wenig los', 'nein': 'Abkoppeln nötig', 'ungeeignet': 'Ungeeignet für Gespanne'}
STATUS_EN = {'ja': 'Drive-through possible', 'rangieren': 'No unhitching, manoeuvring needed', 'eng': 'Only when quiet', 'nein': 'Unhitching needed', 'ungeeignet': 'Unsuitable for trailers'}
E = html.escape


def load_config():
    txt = open(os.path.join(ROOT, 'config.js'), encoding='utf-8').read()
    url = re.search(r"supabaseUrl:\s*'([^']*)'", txt)
    key = re.search(r"supabaseAnonKey:\s*'([^']*)'", txt)
    return (url.group(1) if url else ''), (key.group(1) if key else '')


def fetch_korrekturen():
    """Geprüfte Korrekturen, siehe _info in der Datei. Gleiche Regel wie statusOf in app.js."""
    try:
        return json.load(open(os.path.join(ROOT, 'data/bewertungs-korrekturen.json'), encoding='utf-8')).get('sites', [])
    except (OSError, ValueError):
        return []


KORR = fetch_korrekturen()


def abstand(x, r):
    return math.hypot((x['lat'] - r['lat']) * 110.57, (x['lon'] - r['lon']) * 111.32 * math.cos(math.radians(51)))


def neuere_stimmen(stats):
    """r['neu'] = Bewertungen ab dem Stichtag der Korrektur; site_stats nennt nur Summen (wie neuereStimmen in app.js)."""
    url, key = load_config()
    for x in KORR:
        for r in stats:
            if not x.get('status') or (r.get('last_at') or '') < x['ab'] or r.get('lat') is None or abstand(x, r) >= 0.15:
                continue
            req = urllib.request.Request(url.rstrip('/') + '/rest/v1/rpc/site_ratings', data=json.dumps({'p_site_key': r['site_key']}).encode(), method='POST',
                                         headers={'apikey': key, 'Content-Type': 'application/json'})
            try:
                with urllib.request.urlopen(req, timeout=30) as f:
                    neu = [z['status'] for z in json.load(f) if z['updated_at'] >= x['ab']]
            except Exception as e:  # dann bleibt es bei der Korrektur
                print('Hinweis: einzelne Bewertungen nicht abrufbar:', e, file=sys.stderr)
                continue
            r['neu'] = {k: neu.count(k) for k in ('ja', 'rangieren', 'eng', 'nein', 'ungeeignet')}
    return stats


def fetch_stats():
    url, key = load_config()
    if not url or not key:
        return []
    # Seitenweise, jede Seite ab dem letzten Schlüssel: Supabase kürzt lange Listen ohne Fehlermeldung (wie in app.js)
    alle = []
    try:
        for _ in range(100):
            ab = '&site_key=gt.' + urllib.parse.quote(alle[-1]['site_key']) if alle else ''
            req = urllib.request.Request(url.rstrip('/') + '/rest/v1/rpc/site_stats?order=site_key&limit=1000' + ab, data=b'{}', method='POST',
                                         headers={'apikey': key, 'Content-Type': 'application/json', 'Prefer': 'count=exact'})
            with urllib.request.urlopen(req, timeout=30) as r:
                zeilen, uebrig = json.load(r), int(r.headers['Content-Range'].split('/')[1])
            alle += zeilen
            if len(zeilen) >= uebrig:
                return neuere_stimmen(alle)
            if not zeilen:
                break
        raise ValueError('Liste unvollständig')
    except Exception as e:  # ohne Bewertungen weiterbauen
        print('Hinweis: Bewertungen nicht abrufbar:', e, file=sys.stderr)
        return []


def fmt_eur(v, lang='de'):
    if lang == 'en':
        return f'€{v:.2f}'
    return f'{v:.2f}'.replace('.', ',') + ' €'


def fmt_km(v, lang='de'):
    x = f'{v:.1f}' if v < 10 else str(round(v))
    return (x if lang == 'en' else x.replace('.', ',')) + ' km'


def load_sites():
    d = json.load(open(os.path.join(ROOT, 'data/DE/sites.json'), encoding='utf-8'))
    prices, op_price = d['prices'], d['opPrice']
    try:  # Ad-hoc-Preise direkt von den Betreibern (AFIR über die Mobilithek), falls vorhanden
        afir = json.load(open(os.path.join(ROOT, 'data/DE/afir.json'), encoding='utf-8')).get('s', {})
    except (OSError, ValueError):
        afir = {}
    try:  # laut Nutzermeldung abgebaute Standorte ausblenden
        removed = {x['key'] for x in json.load(open(os.path.join(ROOT, 'data/DE/removed.json'), encoding='utf-8')).get('sites', [])}
    except (OSError, ValueError):
        removed = set()
    try:  # Lkw-Ladeparks mit Freigabe für Pkw mit Anhänger, siehe _info in der Datei
        pkw_ok = json.load(open(os.path.join(ROOT, 'data/DE/lkw-ausnahmen.json'), encoding='utf-8')).get('sites', [])
    except (OSError, ValueError):
        pkw_ok = []

    def near(x, r):
        return math.hypot((x['lat'] - r[0]) * 110.57, (x['lon'] - r[1]) * 70.06) < 0.15

    try:  # Durchfahrt laut Betreiber, siehe _info in der Datei
        op_info = json.load(open(os.path.join(ROOT, 'data/DE/betreiber-angaben.json'), encoding='utf-8')).get('sites', [])
    except (OSError, ValueError):
        op_info = []

    sites = []
    for r in d['sites']:
        if 'DE-%.4f_%.4f' % (r[0], r[1]) in removed:
            continue
        fl = r[8]
        pi = op_price[r[2]]
        p = prices[pi] if pi >= 0 else None
        best = None
        key = 'DE-%.4f_%.4f' % (r[0], r[1])
        a = afir.get(key)
        c = []
        if a and a[0] is not None:
            c.append(a[0])
        elif p and p.get('adhoc'):
            c.append(p['adhoc'][0])
        if p and p.get('app'):
            c.append(p['app'][0])
        best = min(c) if c else None
        parts = r[4].split(', ')
        city = re.sub(r'^\d{4,5}\s*', '', parts[-1] if parts else '')
        sites.append({
            'lat': r[0], 'lon': r[1], 'op': d['ops'][r[2]], 'name': r[3], 'addr': r[4], 'kw': r[6], 'n': r[7],
            'truck': bool(fl & 32), 'rest': bool(fl & 64), 'term': bool(fl & 8), 'mw': r[11],
            'A': {a: pos for a, pos in (r[12] or [])}, 'best': best, 'city': city,
            'key': key, 'st': None,
            'optrailer': bool(a and a[5]) or any(near(x, r) and x['betreiber'] in d['ops'][r[2]].lower() for x in op_info)
                         or (bool(fl & 32) and any(near(x, r) and x.get('durchfahrt') for x in pkw_ok)),  # Lkw-Park, Betreiber bestätigt Durchfahrt
            'pkwok': bool(fl & 32) and any(near(x, r) for x in pkw_ok),
        })
    return d, sites


def attach_stats(sites, stats):
    grid = {}
    for s in sites:
        s['korr'] = s['neu'] = None
        grid.setdefault((round(s['lat'] / 0.01), round(s['lon'] / 0.01)), []).append(s)
    for x in KORR:  # nur der nächste passende Standort, höchstens 150 m entfernt
        best = min((s for s in sites if x['betreiber'] in s['op'].lower()), key=lambda s: abstand(x, s), default=None)
        if best and abstand(x, best) < 0.15:
            best['korr'] = x
    by_key = {s['key']: s for s in sites}
    kx = 111.32 * math.cos(math.radians(51))
    for r in stats:
        s = by_key.get(r.get('site_key'))
        if not s and r.get('lat') is not None:
            cy, cx = round(r['lat'] / 0.01), round(r['lon'] / 0.01)
            bd = 0.15
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    for t in grid.get((cy + dy, cx + dx), []):
                        dd = math.hypot((t['lat'] - r['lat']) * 110.57, (t['lon'] - r['lon']) * kx)
                        if dd < bd:
                            bd, s = dd, t
        if not s:
            continue
        # Alle Schlüssel eines Standorts zusammenzählen, wie applyStats in app.js: Nach einer Koordinatenkorrektur
        # liegen ältere Stimmen noch unter dem alten Schlüssel und zählen weiter.
        st = s['st'] or dict.fromkeys(('ja', 'rangieren', 'eng', 'nein', 'ungeeignet'), 0)
        for k in st:
            st[k] += int(r.get('n_' + k) or 0)
        s['st'] = st
        if r.get('neu'):
            s['neu'] = {k: (s['neu'] or {}).get(k, 0) + n for k, n in r['neu'].items()}


def korrigiert(s):
    return bool(s.get('korr') and s['korr'].get('status'))


def stimmen(s):
    """Bewertungen, nach denen sich die Farbe richtet: bei korrigierten Standorten nur die ab dem Stichtag."""
    return (s['neu'] if korrigiert(s) else s['st']) or {}


def inoffiziell(s):
    return bool(s.get('korr') and s['korr'].get('inoffiziell')) and status_of(s) == 'ja'


def status_of(s):
    st = stimmen(s)
    if not sum(st.values()):
        return s['korr']['status'] if korrigiert(s) else None
    m = max(st.values())
    for k in ('ungeeignet', 'nein', 'eng', 'rangieren', 'ja'):  # bei Gleichstand die vorsichtigere Einschätzung
        if st[k] == m:
            return k


def page(title, desc, path, body, crumbs=None, extra_ld=None, lang='de', alt=None):
    """alt: Pfad derselben Seite in der anderen Sprache (für hreflang und den Sprachlink)."""
    de = lang == 'de'
    ld = []
    if crumbs:
        ld.append({
            '@context': 'https://schema.org', '@type': 'BreadcrumbList',
            'itemListElement': [{'@type': 'ListItem', 'position': i + 1, 'name': n, 'item': SITE + u}
                                for i, (n, u) in enumerate(crumbs)]})
    ld += extra_ld or []
    ld = '\n'.join(ld_tag(x) for x in ld)
    hl = ''
    if alt:
        hl = '\n' + hreflang(path if de else alt, alt if de else path)
    p = P[lang]
    nav = [(p['karte'], p['home']), (p['autobahnen'], p['autobahn']), (p['betreiber_t'], p['betreiber']),
           (p['ratgeber_t'], p['ratgeber']), ('FAQ', p['faq']), ('App', p['app'])]
    top = nav + ([('Neu', '/neu/')] if de else [])
    links = ''.join(f'<a href="{u}">{n}</a>' for n, u in top)
    other = ''
    if alt:
        other = f'<a href="{alt}" hreflang="{"en" if de else "de"}" lang="{"en" if de else "de"}">{"English" if de else "Deutsch"}</a>'
        links += other
    foot = [f'<a href="{u}">{n}</a>' for n, u in (
        (p['karte'], p['home']), (p['f_autobahn'], p['autobahn']), (p['f_betreiber'], p['betreiber']),
        (p['f_ratgeber'], p['ratgeber']), (p['f_dk'], p['dk']), (p['f_faq'], p['faq']), ('App', p['app']))] + ([other] if other else [])
    legal = ('<a href="/impressum.html">Impressum</a> · <a href="/datenschutz.html">Datenschutz</a>' if de else
             '<a href="/impressum.html" hreflang="de">Legal notice (German)</a> · <a href="/datenschutz.html" hreflang="de">Privacy (German)</a>')
    return f'''<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{SITE}{path}">{hl}
<meta name="theme-color" content="#0f5f6e">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Gespann-Lader">
<meta property="og:locale" content="{'de_DE' if de else 'en_GB'}">
<meta property="og:url" content="{SITE}{path}">
<meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}">
<meta property="og:image" content="{SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/pages.css">
{ld}
</head>
<body>
<header class="top"><a class="brand" href="{p['home']}">Gespann-Lader</a><nav>{links}</nav></header>
<main>
{body}
</main>
<footer>
<p>{' · '.join(foot)}</p>
<p>{p['quelle']}</p>
<p>{legal}</p>
</footer>
</body>
</html>
'''


# Adressen und feste Texte je Sprache
P = {
    'de': {'home': '/', 'autobahn': '/autobahn/', 'betreiber': '/betreiber/', 'ratgeber': '/ratgeber/', 'faq': '/faq/', 'app': '/app/', 'dk': '/route/daenemark/',
           'start': 'Start', 'karte': 'Karte', 'autobahnen': 'Autobahnen', 'betreiber_t': 'Betreiber', 'ratgeber_t': 'Ratgeber',
           'f_autobahn': 'Schnelllader nach Autobahn', 'f_betreiber': 'Ladestationen nach Betreiber', 'f_ratgeber': 'Ratgeber: Laden mit Anhänger',
           'f_faq': 'Häufige Fragen', 'f_dk': 'Route Dänemark',
           'quelle': 'Stationsdaten: Ladesäulenregister der Bundesnetzagentur (CC BY 4.0). Bewertungen: Nutzerinnen und Nutzer von Gespann-Lader. '
                     'Preise: eigene Recherche, ohne Gewähr – verbindlich ist der Preis vor dem Ladestart.'},
    'en': {'home': '/en/', 'autobahn': '/en/motorway/', 'betreiber': '/en/operator/', 'ratgeber': '/en/guide/', 'faq': '/en/faq/', 'app': '/en/app/', 'dk': '/en/route/denmark/',
           'start': 'Home', 'karte': 'Map', 'autobahnen': 'Motorways', 'betreiber_t': 'Operators', 'ratgeber_t': 'Guide',
           'f_autobahn': 'Fast chargers by motorway', 'f_betreiber': 'Charging stations by operator', 'f_ratgeber': 'Guide: charging with a trailer',
           'f_faq': 'FAQ', 'f_dk': 'Route to Denmark',
           'quelle': 'Station data: charging register of the German Federal Network Agency (Bundesnetzagentur, CC BY 4.0). Ratings: users of Gespann-Lader. '
                     'Prices: own research, no guarantee – the price shown before charging starts is binding.'},
}
LANGS = ('de', 'en')


def ld_tag(x):
    # Kein "<" im <script>: Stationsnamen kommen aus fremden Daten, neben "</script>" stört auch "<!--<script>".
    # In JSON steht "<" nur in Texten, \u003c bedeutet dort dasselbe.
    return '<script type="application/ld+json">' + json.dumps(x, ensure_ascii=False).replace('<', '\\u003c') + '</script>'


def hreflang(de_path, en_path):
    return '\n'.join(f'<link rel="alternate" hreflang="{h}" href="{SITE}{u}">'
                     for h, u in (('de', de_path), ('en', en_path), ('x-default', de_path)))


def write(path, txt):
    d = os.path.join(ROOT, *path.strip('/').split('/'))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(txt)


# Betreiberseiten: (Pfad, Anzeigename, Suchtext im Betreibernamen, Überschrift, Name im Titel deutsch, englisch)
BETREIBER = [
    ('tesla', 'Tesla', 'tesla', 'Tesla Supercharger mit Anhänger', 'Tesla Supercharger', 'Tesla Superchargers'),
    ('ionity', 'IONITY', 'ionity', 'IONITY mit Anhänger oder Wohnwagen', 'IONITY', 'IONITY'),
    ('enbw', 'EnBW', 'enbw', 'EnBW-Schnelllader mit Anhänger', 'EnBW-Ladesäulen', 'EnBW chargers'),
    ('ewe-go', 'EWE Go', 'ewe go', 'EWE Go mit Anhänger', 'EWE Go', 'EWE Go'),
    ('aral-pulse', 'Aral pulse', 'aral pulse', 'Aral pulse mit Anhänger', 'Aral pulse', 'Aral pulse'),
    ('shell', 'Shell Recharge', 'shell', 'Shell Recharge mit Anhänger', 'Shell Recharge', 'Shell Recharge'),
    ('allego', 'Allego', 'allego', 'Allego mit Anhänger', 'Allego', 'Allego'),
    ('fastned', 'Fastned', 'fastned', 'Fastned mit Anhänger', 'Fastned', 'Fastned'),
    ('pfalzwerke', 'Pfalzwerke', 'pfalzwerke', 'Pfalzwerke-Schnelllader mit Anhänger', 'Pfalzwerke', 'Pfalzwerke'),
    ('vattenfall', 'Vattenfall', 'vattenfall', 'Vattenfall-Schnelllader mit Anhänger', 'Vattenfall', 'Vattenfall'),
    ('aldi', 'ALDI', 'aldi', 'Bei ALDI mit Anhänger laden', 'ALDI-Ladesäulen', 'ALDI chargers'),
    ('eon', 'E.ON Drive', 'e.on', 'E.ON-Schnelllader mit Anhänger', 'E.ON-Ladesäulen', 'E.ON chargers'),
    ('mer', 'Mer', 'mer germany', 'Mer-Schnelllader mit Anhänger', 'Mer-Ladesäulen', 'Mer chargers'),
    ('circle-k', 'Circle K', 'circle k', 'Circle K mit Anhänger', 'Circle K', 'Circle K'),
    ('electra', 'Electra', 'electra', 'Electra mit Anhänger', 'Electra', 'Electra'),
    ('jolt', 'Jolt', 'jolt', 'Jolt mit Anhänger', 'Jolt', 'Jolt'),
    ('totalenergies', 'TotalEnergies', 'totalenergies', 'TotalEnergies mit Anhänger', 'TotalEnergies', 'TotalEnergies'),
    ('comfort-charge', 'Comfort Charge', 'comfort charge', 'Comfort Charge mit Anhänger', 'Comfort Charge', 'Comfort Charge'),
    ('teag', 'TEAG Mobil', 'teag mobil', 'TEAG-Schnelllader mit Anhänger', 'TEAG-Ladesäulen', 'TEAG chargers'),
]
# Dieselben Betreiber im Ausland: Muster für den Betreibernamen (klein), die Schreibweisen unterscheiden sich je Land.
# Wer hier fehlt, ist (fast) nur in Deutschland vertreten.
AUSLAND = {
    'tesla': r'\btesla\b', 'ionity': r'\bionity\b', 'aral-pulse': r'\bbp\b', 'shell': r'\bshell\b', 'allego': r'\ballego\b',
    'fastned': r'\bfastned\b', 'vattenfall': r'\bvattenfall\b', 'eon': r'\be\.on\b', 'mer': r'^mer\b', 'circle-k': r'\bcircle k\b',
    'electra': r'\belectra\b', 'jolt': r'\bjolt\b', 'totalenergies': r'\btotal ?energies\b',
}
LAND_EN = {'BE': 'Belgium', 'BG': 'Bulgaria', 'CH': 'Switzerland', 'CZ': 'Czechia', 'DK': 'Denmark', 'EE': 'Estonia', 'ES': 'Spain', 'FI': 'Finland',
           'FR': 'France', 'GB': 'Great Britain', 'GR': 'Greece', 'HR': 'Croatia', 'HU': 'Hungary', 'IE': 'Ireland', 'IT': 'Italy', 'LT': 'Lithuania',
           'LU': 'Luxembourg', 'LV': 'Latvia', 'NL': 'Netherlands', 'NO': 'Norway', 'PL': 'Poland', 'PT': 'Portugal', 'RO': 'Romania', 'SE': 'Sweden',
           'SI': 'Slovenia', 'SK': 'Slovakia'}


def t(lang, de, en):
    return de if lang == 'de' else en


def a_num(a):
    return int(re.sub(r'\D', '', a) or 0)


def is_drive(s):
    """Durchfahrt laut Community oder, solange niemand bewertet hat, laut Betreiber (wie grün auf der Karte)."""
    st = status_of(s)
    return st == 'ja' or (st is None and bool(s.get('optrailer')))


def badge(s, lang):
    st = status_of(s)
    n = sum(stimmen(s).values())
    if st and korrigiert(s) and not n:
        return f'<span class="b {st}">{t(lang, STATUS, STATUS_EN)[st]}</span><small>{t(lang, "von uns geprüft", "checked by us")}</small>'
    if inoffiziell(s):
        return f'<span class="b ja">{t(lang, STATUS, STATUS_EN)[st]}</span><small>{t(lang, "nicht offiziell", "not official")}</small>'
    if st:
        return f'<span class="b {st}">{t(lang, STATUS, STATUS_EN)[st]}</span>' + (f'<small>{n} {t(lang, "Bewertungen", "ratings")}</small>' if n > 1 else '')
    if s.get('optrailer'):
        return f'<span class="b ja">{t(lang, "Durchfahrt laut Betreiber", "Drive-through according to operator")}</span>'
    if s['pkwok']:  # Lkw-Ladepark mit Pkw-Freigabe ohne Bewertung: lange Stellplätze, kein Abkoppeln, aber rangieren (wie app.js)
        return t(lang, '<span class="b rangieren">↩ Lange Stellplätze, rangieren nötig</span><small>Einschätzung, keine Betreiberangabe</small>',
                 '<span class="b rangieren">↩ Long bays, manoeuvring needed</span><small>our assessment, not from the operator</small>')
    return f'<span class="b open">{t(lang, "noch nicht bewertet", "not rated yet")}</span>'


def counts_text(cnt, n_r, lang):
    """„Gespannfahrer haben davon 5 bewertet: 3 mit Durchfahrt und 2 nur mit Abkoppeln.“ Stufen ohne Stationen fallen weg."""
    words = t(lang,
              {'ja': 'mit Durchfahrt', 'rangieren': 'ohne Abkoppeln, aber mit Rangieren', 'eng': 'nur wenn wenig los ist',
               'nein': 'nur mit Abkoppeln', 'ungeeignet': 'gar nicht für Gespanne'},
              {'ja': 'drive-through', 'rangieren': 'without unhitching but with manoeuvring', 'eng': 'only when quiet',
               'nein': 'only after unhitching', 'ungeeignet': 'unsuitable for trailers'})
    teile = [f'{cnt[k]} {w}' for k, w in words.items() if cnt[k]]
    if n_r == 1:
        w = next(w for k, w in words.items() if cnt[k])
        return t(lang, f'Gespannfahrer haben davon bisher einen bewertet: {w}.', f'So far, one of them has been rated by people towing a trailer: {w}.')
    und = t(lang, ' und ', ' and ')
    liste = ', '.join(teile[:-1]) + und + teile[-1] if len(teile) > 1 else teile[0]
    return t(lang, f'Gespannfahrer haben davon {n_r} bewertet: {liste}.', f'People towing a trailer have rated {n_r} of them: {liste}.')


def station_link(s, lang):
    """Öffnet die Karte genau an dieser Station."""
    return f'<a href="{P[lang]["home"]}#s={E(s["key"])}">{E(s["name"] or s["op"])}</a>'


def drive_box(lst, lang):
    good = [s for s in lst if is_drive(s)]
    if not good:
        return ''
    lb = t(lang, ', laut Betreiber', ', according to operator')
    ino = t(lang, ', nicht offiziell', ', not official')
    return (f'<div class="box"><b>{t(lang, "Mit Durchfahrt", "Drive-through")}:</b> '
            + ', '.join(f'{station_link(s, lang)} ({E(s["city"])}{ino if inoffiziell(s) else "" if status_of(s) else lb})' for s in good) + '</div>')


def item_list(name, lst, lang):
    """Strukturierte Daten: Stationen in der Reihenfolge der Tabelle, mit Ort und Link zur Karte."""
    return {'@context': 'https://schema.org', '@type': 'ItemList', 'name': name, 'numberOfItems': len(lst),
            'itemListElement': [{'@type': 'ListItem', 'position': i + 1, 'item': {
                '@type': 'Place', 'name': s['name'] or s['op'],
                'address': {'@type': 'PostalAddress', 'addressLocality': s['city'], 'addressCountry': s['key'][:2]},
                'url': f'{SITE}{P[lang]["home"]}#s={s["key"]}'}} for i, s in enumerate(lst)]}


def points(s, lang):
    return f'{s["n"]} ' + t(lang, 'Ladepunkt' + ('e' if s['n'] != 1 else ''), 'charging point' + ('s' if s['n'] != 1 else ''))


def load_ausland(stats):
    """Pkw-Schnelllader der Betreiber aus AUSLAND in allen Ländern außer Deutschland: {slug: [Standorte]}.
    Österreich fehlt: Die Daten der E-Control werden nur live abgefragt und nicht gespeichert."""
    out = {slug: [] for slug in AUSLAND}
    for c in json.load(open(os.path.join(ROOT, 'data/countries.json'), encoding='utf-8')):
        cc = c['code']
        datei = os.path.join(ROOT, 'data', cc, 'sites.json')
        if cc == 'DE' or not os.path.exists(datei):
            continue
        d = json.load(open(datei, encoding='utf-8'))
        slugs = [next((k for k, rx in AUSLAND.items() if re.search(rx, (o or '').lower())), None) for o in d['ops']]
        sites = [{'key': '%s-%.4f_%.4f' % (cc, r[0], r[1]), 'lat': r[0], 'lon': r[1], 'op': d['ops'][r[2]], 'name': re.sub(r'^IONITY GmbH (?=IONITY)', '', r[3] or ''), 'kw': r[6], 'n': r[7],
                  'st': None, 'pkwok': False, 'city': '', 'slug': slugs[r[2]], 'land': (c['name'], LAND_EN.get(cc, cc))}
                 for r in d['sites'] if r[6] >= MIN_KW and not r[8] & 32]
        # Mit allen Betreibern zuordnen, damit eine Bewertung nicht zum falschen Nachbarn wandert
        attach_stats(sites, [r for r in stats if str(r.get('site_key')).startswith(cc + '-')])
        sites = [s for s in sites if s['slug']]
        orte = None
        for s in sites:
            if status_of(s):  # nur die bewerteten stehen mit Ort in der Tabelle; die Daten haben nicht immer eine Adresse
                orte = orte or json.load(open(os.path.join(ROOT, 'data', cc, 'orte.json'), encoding='utf-8'))
                kx = 111.32 * math.cos(math.radians(s['lat']))
                s['city'] = min(orte, key=lambda o: math.hypot((o[2] - s['lat']) * 110.57, (o[3] - s['lon']) * kx))[0]
            out[s['slug']].append(s)
    return out


def rund(n, lang):
    """Auf Zehner gerundet: Die Auslandsdaten sind nicht vollständig, eine genaue Zahl täuschte das vor."""
    return zahl((n + 5) // 10 * 10, lang)


def zahl(n, lang):
    return f'{n:,}'.replace(',', t(lang, '.', ','))


def build_betreiber(car, stand, urls, ausland):
    ORDER = {'ja': 0, 'rangieren': 1, 'eng': 2, 'nein': 3, 'ungeeignet': 4, None: 5}
    overview = []
    for slug, name, needle, h1_de, label_de, label_en in BETREIBER:
        lst = [s for s in car if needle in s['op'].lower()]
        if len(lst) < 20:
            continue
        cnt = {k: sum(1 for s in lst if status_of(s) == k) for k in STATUS}
        n_r = sum(cnt.values())
        n_good = sum(1 for s in lst if is_drive(s))
        n_op = sum(1 for s in lst if is_drive(s) and not status_of(s))
        fern = ausland.get(slug, [])
        n_eu = len(lst) + len(fern) if fern else 0
        overview.append((slug, name, len(lst), n_good, n_r, n_op, n_eu))
        rated_x = sorted((s for s in fern if status_of(s)), key=lambda s: (s['land'][0], ORDER[status_of(s)], s['city']))
        rated = sorted((s for s in lst if status_of(s)), key=lambda s: (ORDER[status_of(s)], s['city']))
        near = sorted((s for s in lst if not status_of(s) and s['mw'] is not None and s['mw'] <= 1),
                      key=lambda s: (sorted(s['A'])[0] if s['A'] else 'Z', s['city']))
        prices = sorted(s['best'] for s in lst if s['best'] is not None)

        for lang in LANGS:
            p = P[lang]

            def table(xs):
                out = []
                for s in xs:
                    sub = E(s['city']) + (', ' + s['land'][lang == 'en'] if 'land' in s else '') + ((' · ' + ', '.join(sorted(s['A'], key=a_num))) if s.get('A') else '')
                    out.append(f'<tr><td>{station_link(s, lang)}<div class="sub">{sub}</div></td>'
                               f'<td class="num">{s["kw"]} kW<div class="sub">{points(s, lang)}</div></td>'
                               f'<td>{badge(s, lang)}</td></tr>')
                th = t(lang, ('Standort', 'Leistung', 'Mit Gespann'), ('Site', 'Power', 'With a trailer'))
                return ('<div class="tw"><table><thead><tr>' + ''.join(f'<th>{x}</th>' for x in th) + '</tr></thead><tbody>\n'
                        + '\n'.join(out) + '\n</tbody></table></div>')

            h1 = t(lang, f'{h1_de}: Wo ist Durchfahrt möglich?', f'{label_en} with a trailer or caravan: where can you drive through?')
            intro = t(lang, f'{name} betreibt in Deutschland {len(lst)} Schnellladestandorte ab {MIN_KW} kW. ',
                      f'{name} runs {len(lst)} fast-charging sites of {MIN_KW} kW or more in Germany. ')
            intro += counts_text(cnt, n_r, lang) if n_r else t(
                lang, 'Ob man dort mit Anhänger oder Wohnwagen ohne Abkoppeln laden kann, hat noch niemand bewertet.',
                'Nobody has rated yet whether you can charge there with a trailer or caravan without unhitching.')
            if n_eu:
                n_l = len({s['key'][:2] for s in fern}) + 1
                bp = slug == 'aral-pulse'
                intro += ' ' + t(lang, f'In Europa kennen wir {"zusammen mit der Schwestermarke bp pulse " if bp else ""}rund {rund(n_eu, lang)} Standorte in {n_l} Ländern.',
                                 f'Across Europe we know of around {rund(n_eu, lang)} sites in {n_l} countries{", including the sister brand bp pulse" if bp else ""}.')
            btn = t(lang, f'Alle {len(lst)} Standorte von {name} auf der Karte', f'All {len(lst)} {name} sites on the map')
            price = ''
            if prices:
                price = '<p>' + t(lang, f'Preis ohne Abo laut unseren Daten: ab {fmt_eur(prices[0])} pro kWh. Verbindlich ist der Preis vor dem Ladestart.',
                                  f'Price without a subscription according to our data: from {fmt_eur(prices[0], lang)} per kWh. The price shown before charging starts is binding.') + '</p>'
            table_r = f'<h2>{t(lang, "Bewertete Standorte", "Rated sites")} ({n_r})</h2>{table(rated)}' if rated else ''
            table_n = ('<h2>' + t(lang, 'Direkt an der Autobahn, noch nicht bewertet', 'Right by the motorway, not rated yet') + f' ({len(near)})</h2><p class="hint">'
                       + t(lang, 'Höchstens einen Kilometer von der Autobahn entfernt. Wer einen davon kennt: bitte auf der Karte bewerten.',
                           'At most one kilometre from the motorway. If you know one of them, please rate it on the map.')
                       + f'</p>{table(near)}') if near else ''
            table_x = ''
            if fern:
                table_x = f'\n<h2>{t(lang, "Bewertet im Ausland", "Rated outside Germany")} ({len(rated_x)})</h2>' + (
                    table(rated_x) if rated_x else '<p>' + t(lang, 'Im Ausland hat noch niemand einen Standort bewertet. Wer unterwegs einen kennt: bitte auf der Karte bewerten.',
                                                             'Nobody has rated a site outside Germany yet. If you know one, please rate it on the map.') + '</p>')
                table_x += '<p class="hint">' + auslands_hinweis(lang) + '</p>'
            hint = t(lang, f'Stationsdaten: Ladesäulenregister der Bundesnetzagentur, Stand {E(stand)}. Die Bewertungen werden täglich aktualisiert, ganz aktuell sind sie auf der Karte. '
                           f'Mehr zum Laden mit Gespann im <a href="{p["ratgeber"]}">Ratgeber</a>.',
                     f'Station data: charging register of the German Federal Network Agency, as of {E(stand)}. Ratings are updated daily; the map always has the latest. '
                     f'More about charging with a trailer in the <a href="{p["ratgeber"]}">guide</a>.')
            body = f'''<p class="crumbs"><a href="{p['home']}">{p['start']}</a> › <a href="{p['betreiber']}">{p['betreiber_t']}</a> › {E(name)}</p>
<h1>{E(h1)}</h1>
<p class="lead">{E(intro)}</p>
<p><a class="btn" href="{p['home']}#op={E(needle)}">{E(btn)}</a></p>
{drive_box(lst, lang)}
{price}
{table_r}
{table_n}{table_x}
<p class="hint">{hint}</p>'''
            title = t(lang, f'{label_de} mit Anhänger oder Wohnwagen – ohne Abkoppeln', f'{label_en} with a trailer or caravan – no unhitching')
            if n_good:
                desc = t(lang, f'{len(lst)} Ladestationen von {name}, {n_good} davon mit Durchfahrt für Gespanne: E-Auto mit Anhänger oder Wohnwagen laden, ohne abzukoppeln.',
                         f'{len(lst)} {name} fast-charging sites in Germany, {n_good} of them drive-through: charge your EV with a trailer or caravan without unhitching.')
            else:
                desc = t(lang, f'{len(lst)} Ladestationen von {name}: Wo passt das Gespann an die Ladesäule? Laden mit Anhänger oder Wohnwagen, ohne abzukoppeln.',
                         f'{len(lst)} {name} fast-charging sites in Germany: where does your car fit with a trailer or caravan attached? With ratings and map.')
            path, alt = f'{p["betreiber"]}{slug}/', f'{P[t(lang, "en", "de")]["betreiber"]}{slug}/'
            shown = rated + near + rated_x
            extra = [item_list(h1, shown, lang)] if shown else None
            write(path, page(title, desc, path, body, [(p['start'], p['home']), (p['betreiber_t'], p['betreiber']), (name, path)], extra, lang, alt))
        urls.append((P['de']['betreiber'] + slug + '/', P['en']['betreiber'] + slug + '/', '0.6'))

    for lang in LANGS:
        p = P[lang]
        body = f'''<p class="crumbs"><a href="{p['home']}">{p['start']}</a> › {p['betreiber_t']}</p>
<h1>{t(lang, 'Mit Anhänger oder Wohnwagen laden: Ladestationen nach Betreiber', 'Charging with a trailer or caravan: stations by operator')}</h1>
<p class="lead">{t(lang, 'An welcher Ladesäule von Tesla, IONITY, EnBW, Aral pulse und anderen Betreibern kann das Gespann beim Laden angehängt bleiben? Hier stehen für jeden großen Betreiber alle bisherigen Bewertungen von Gespannfahrern.',
                         'Which chargers of Tesla, IONITY, EnBW, Aral pulse and other operators in Germany work with the trailer still attached? Here you find all ratings so far for each large operator.')}</p>
{betreiber_links(overview, lang, True)}
<p class="hint">{t(lang, f'Stationsdaten: Ladesäulenregister der Bundesnetzagentur, Stand {E(stand)}. Gezählt sind Pkw-Schnelllader ab {MIN_KW} kW in Deutschland, auch bei den Bewertungen und der Durchfahrt.',
                   f'Station data: charging register of the German Federal Network Agency, as of {E(stand)}. Counted are fast chargers for cars from {MIN_KW} kW in Germany, for ratings and drive-through as well.')}</p>
<p class="hint">{t(lang, 'Mit „Europa“ ist die Zahl samt Deutschland gemeint.', '“Europe” includes Germany.')} {auslands_hinweis(lang)}</p>'''
        write(p['betreiber'], page(
            t(lang, 'Ladesäulen mit Anhänger nach Betreiber: Tesla, IONITY, EnBW', 'Charging with a trailer by operator: Tesla, IONITY, EnBW'),
            t(lang, 'E-Auto mit Anhänger oder Wohnwagen laden: Welche Ladestationen von Tesla, IONITY, EnBW und Aral pulse gehen mit Gespann, ohne abzukoppeln?',
              'Charging an EV with a trailer or caravan in Germany: which Tesla, IONITY, EnBW and Aral pulse stations work without unhitching?'),
            p['betreiber'], body, [(p['start'], p['home']), (p['betreiber_t'], p['betreiber'])], None, lang, P[t(lang, 'en', 'de')]['betreiber']))
    urls.append((P['de']['betreiber'], P['en']['betreiber'], '0.8'))
    return overview


def auslands_hinweis(lang):
    return t(lang, 'Die Zahlen und Listen für das Ausland sind nicht vollständig. Österreich fehlt ganz, weil wir die Daten der E-Control nicht speichern dürfen; '
                   'Stationen und Bewertungen dort zeigt nur die <a href="/">Karte</a>. Daten: amtliche Register der Länder und © OpenStreetMap-Mitwirkende (ODbL), '
                   '<a href="/#info">alle Quellen</a>.',
             'Figures and lists for other countries are incomplete. Austria is missing entirely because we may not store the E-Control data; '
             'stations and ratings there appear only on the <a href="/en/">map</a>. Data: national registers and © OpenStreetMap contributors (ODbL), '
             '<a href="/en/#info">all sources</a>.')


def betreiber_links(overview, lang, ausfuehrlich=False):
    """ausfuehrlich: auf der Betreiberübersicht auch Durchfahrt und Europa, im Ratgeber nur die Kurzform."""
    def zeile(n, g, r, n_op, n_eu):
        x = f'{zahl(n, lang)} {t(lang, "Schnelllader", "fast-charging sites")}'
        if r:
            x += f' · {r} {t(lang, "bewertet", "rated")}'
        if ausfuehrlich and g:
            x += f' · {g} {t(lang, "mit Durchfahrt", "drive-through")}'
            if n_op:
                x += t(lang, f', davon {n_op} laut Betreiber', f', {n_op} of them according to the operator')
        if ausfuehrlich and n_eu:
            x += f'<br>{t(lang, "Europa: rund", "Europe: around")} {rund(n_eu, lang)}'
        return x
    return '<ul class="alist">' + ''.join(
        f'<li><a href="{P[lang]["betreiber"]}{slug}/"><b>{E(name)}</b></a><span>{zeile(*z)}</span></li>' for slug, name, *z in overview) + '</ul>'


def template(name, lang):
    txt = open(os.path.join(ROOT, 'tools', name + t(lang, '', '.en') + '.html'), encoding='utf-8').read()
    return re.sub(r'^<!--.*?-->\s*', '', txt, flags=re.S)


def build_ratgeber(car, stand, betreiber, autobahnen):
    cnt = {k: sum(1 for s in car if status_of(s) == k) for k in STATUS}
    n_r = sum(cnt.values())
    pct = round(100 * cnt['ja'] / n_r) if n_r else 0
    top = sorted(sorted(autobahnen, key=lambda x: -x[1])[:15], key=lambda x: a_num(x[0]))
    for lang in LANGS:
        p = P[lang]
        vals = {'STAND': stand, 'N_FAST': f'{len(car):,}'.replace(',', t(lang, '.', ',')), 'N_RATED': str(n_r), 'N_JA': str(cnt['ja']),
                'N_RANG': str(cnt['rangieren']), 'N_ENG': str(cnt['eng']), 'N_NEIN': str(cnt['nein']), 'N_UNG': str(cnt['ungeeignet']),
                'P_JA': f'{pct} {t(lang, "Prozent", "percent")}', 'BETREIBER_LINKS': betreiber_links(betreiber, lang),
                'AUTOBAHN_LINKS': ' · '.join(f'<a href="{p["autobahn"]}{a[0].lower()}/">{a[0]}</a>' for a in top)}
        body = re.sub(r'\{\{(\w+)\}\}', lambda m: vals[m.group(1)], template('ratgeber', lang))
        faq = []
        for q, a in re.findall(r'<h3>(.*?)</h3>\s*<p>(.*?)</p>', body, re.S):
            faq.append({'@type': 'Question', 'name': re.sub('<[^>]+>', '', q),
                        'acceptedAnswer': {'@type': 'Answer', 'text': re.sub('<[^>]+>', '', a)}})
        extra = [{'@context': 'https://schema.org', '@type': 'Article',
                  'headline': t(lang, 'E-Auto mit Anhänger oder Wohnwagen laden – ohne Abkoppeln',
                                'Charging an electric car with a trailer or caravan – without unhitching'), 'inLanguage': lang,
                  'author': {'@type': 'Organization', 'name': 'Gespann-Lader', 'url': SITE + '/'},
                  'mainEntityOfPage': SITE + p['ratgeber']}]
        if faq:
            extra.append({'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': faq})
        write(p['ratgeber'], page(
            t(lang, 'E-Auto mit Anhänger oder Wohnwagen laden: Ladestationen mit Durchfahrt | Gespann-Lader', 'Charging an EV with a trailer or caravan: the guide'),
            t(lang, 'Wie lädt man ein Elektroauto mit Anhänger oder Wohnwagen, ohne abzukoppeln? Woran man Ladestationen mit Durchfahrt erkennt, '
                    'wie viel Reichweite der Anhänger kostet und was bei Lkw-Ladeparks gilt.',
              'How to charge an electric car with a trailer or caravan without unhitching: drive-through stations, range when towing and truck charging parks.'),
            p['ratgeber'], body, [(p['start'], p['home']), (p['ratgeber_t'], p['ratgeber'])], extra, lang, P[t(lang, 'en', 'de')]['ratgeber']))


def load_dk(stats):
    """Bewertete Stationen in Jütland (Daten aus OpenStreetMap, ohne Adresse – darum der nächste Ort aus orte.json)."""
    d = json.load(open(os.path.join(ROOT, 'data/DK/sites.json'), encoding='utf-8'))
    orte = json.load(open(os.path.join(ROOT, 'data/DK/orte.json'), encoding='utf-8'))
    sites = [{'key': 'DK-%.4f_%.4f' % (r[0], r[1]), 'lat': r[0], 'lon': r[1], 'op': d['ops'][r[2]], 'name': r[3], 'kw': r[6], 'n': r[7],
              'st': None, 'pkwok': False} for r in d['sites']]
    attach_stats(sites, stats)
    out = [s for s in sites if status_of(s) and s['lon'] < 10.6 and s['kw'] >= MIN_KW]
    for s in out:
        s['city'] = min(orte, key=lambda o: math.hypot((o[2] - s['lat']) * 110.57, (o[3] - s['lon']) * 62))[0]
    return sorted(out, key=lambda s: s['lat'])


def build_route_dk(car, stats, urls):
    a7 = sorted((s for s in car if 'A7' in s['A'] and s['lat'] > 53.55 and (status_of(s) or s['optrailer'])), key=lambda s: s['A']['A7'])
    dk = load_dk(stats)
    for lang in LANGS:
        p = P[lang]

        def table(xs):
            rows = '\n'.join(f'<tr><td>{station_link(s, lang)}<div class="sub">{E(s["city"])}</div></td>'
                             f'<td class="num">{s["kw"]} kW<div class="sub">{points(s, lang)}</div></td><td>{badge(s, lang)}</td></tr>' for s in xs)
            th = t(lang, ('Standort', 'Leistung', 'Mit Gespann'), ('Site', 'Power', 'With a trailer'))
            return ('<div class="tw"><table><thead><tr>' + ''.join(f'<th>{x}</th>' for x in th) + f'</tr></thead><tbody>\n{rows}\n</tbody></table></div>')

        def abschnitt(titel, xs):
            g = sum(1 for s in xs if is_drive(s))
            return (f'<h2>{titel}</h2>\n<p>' + t(lang, f'{len(xs)} bewertete Schnelllader ab {MIN_KW} kW, {g} davon mit Durchfahrt. Reihenfolge von Süd nach Nord.',
                                                 f'{len(xs)} rated fast-charging sites from {MIN_KW} kW, {g} of them drive-through. Listed from south to north.')
                    + f'</p>\n{drive_box(xs, lang)}\n{table(xs)}') if xs else ''

        tab = (abschnitt(t(lang, 'An der A7 von Hamburg bis zur Grenze', 'On the A7 from Hamburg to the border'), a7) + '\n'
               + abschnitt(t(lang, 'In Jütland', 'In Jutland'), dk))
        h1 = t(lang, 'Mit E-Auto und Anhänger nach Dänemark', 'To Denmark by electric car with a trailer')
        tab = tab.replace('unbekannter Betreiber', t(lang, 'unbekannter Betreiber', 'unknown operator'))
        write(p['dk'], page(
            t(lang, 'Mit E-Auto und Anhänger nach Dänemark – ohne Abkoppeln', 'To Denmark by EV with a trailer – no unhitching'),
            t(lang, 'Mit E-Auto und Anhänger oder Wohnwagen nach Dänemark: Ladestationen mit Durchfahrt an A7 und in Jütland, dazu ein Erfahrungsbericht.',
              'To Denmark by EV with a trailer or caravan: drive-through charging stations on the A7 and in Jutland, plus a trip report.'),
            p['dk'], template('route-daenemark', lang).replace('{{TABELLEN}}', tab),
            [(p['start'], p['home']), (p['f_dk'], p['dk'])], [item_list(h1, a7 + dk, lang)], lang, P[t(lang, 'en', 'de')]['dk']))
    urls.append((P['de']['dk'], P['en']['dk'], '0.7'))


def build_neu():  # nur auf Deutsch
    write('/neu/', page('Was ist neu? Versionsgeschichte | Gespann-Lader',
                        'Neuerungen auf Gespann-Lader, der Karte der Schnelllader für E-Autos mit Anhänger oder Wohnwagen.',
                        '/neu/', template('neu', 'de'), [('Start', '/'), ('Was ist neu?', '/neu/')]))


def faq_ld(body):
    """FAQPage aus dem sichtbaren HTML, damit der Text der strukturierten Daten immer der Seite entspricht."""
    def plain(h):
        h = re.sub(r'<ol>(.*?)</ol>', lambda m: re.sub(r'<li>', lambda _, n=iter(range(1, 100)): f'{next(n)}. ', m.group(1)), h, flags=re.S)
        h = h.replace('<li>', '- ')
        return re.sub(r'\n\s*', '\n', html.unescape(re.sub(r'<[^>]+>', '', h))).strip()

    faq = []
    for q, a in re.findall(r'<h3[^>]*>(.*?)</h3>(.*?)(?=<h[23]|<p><a class="btn"|</article>)', body, re.S):
        faq.append({'@type': 'Question', 'name': re.sub(r'^\d+\. ', '', plain(q)),
                    'acceptedAnswer': {'@type': 'Answer', 'text': plain(a)}})
    if not faq or len(faq) != body.count('<h3') or not all(x['acceptedAnswer']['text'] for x in faq):
        raise SystemExit('tools/faq.html oder faq.en.html: Frage ohne Antwort oder unerwarteter Aufbau')
    return {'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': faq}


def build_faq():
    n = set()
    for lang in LANGS:
        p, body = P[lang], template('faq', lang)
        n.add(body.count('<h3'))
        write(p['faq'], page(
            t(lang, 'FAQ: Laden mit E-Auto und Anhänger oder Wohnwagen | Gespann-Lader', 'FAQ: charging an EV with a trailer or caravan'),
            t(lang, 'Antworten für Gespanne mit E-Auto: Laden ohne Abkoppeln, Reichweite mit Wohnwagen, Routenplanung, Ausland, Campingplatz und App.',
              'Answers for towing with an electric car: charging without unhitching, range with a caravan, route planning, travelling abroad, campsites and the app.'),
            p['faq'], body, [(p['start'], p['home']), (p['f_faq'], p['faq'])], [faq_ld(body)], lang, P[t(lang, 'en', 'de')]['faq']))
    if len(n) > 1:
        print('Hinweis: faq.html und faq.en.html haben unterschiedlich viele Fragen – Übersetzung nachziehen.', file=sys.stderr)


def build_app():
    for lang in LANGS:
        p = P[lang]
        write(p['app'], page(
            t(lang, 'Gespann-Lader als App – Android und iPhone', 'Gespann-Lader as an app – Android and iPhone'),
            t(lang, 'Gespann-Lader als App: kostenlose Android-App zum Herunterladen oder als Web-App auf dem iPhone. '
                    'Mit „Ich bin an einem Lader“ in Sekunden bewerten.',
              'Gespann-Lader as an app: free Android app to download, or as a web app on the iPhone. Rate a charger for trailers in seconds.'),
            p['app'], template('app', lang), [(p['start'], p['home']), ('App', p['app'])], None, lang, P[t(lang, 'en', 'de')]['app']))


def build_start_en():
    """/en/: die Karte auf Englisch, aus index.html erzeugt. Die Texte stehen dort schon in data-en, data-en-ph und data-en-al."""
    s = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()

    def ersetze(alt, neu, regex=False):
        nonlocal s
        s, n = re.subn(alt if regex else re.escape(alt), lambda m: neu, s, flags=re.S)
        if n != 1:
            raise SystemExit(f'index.html hat sich geändert, build_start_en anpassen ({n} Treffer): {alt[:80]}')

    def inhalt(m):
        tag, vor, en, nach, innen = m.groups()
        if re.search(rf'<{tag}\b', innen):
            raise SystemExit(f'index.html: verschachteltes <{tag}> in einem Element mit data-en')
        return f'<{tag}{vor}{nach}>{html.unescape(en)}</{tag}>'

    s = re.sub(r'<(\w+)([^<>]*?)\s+data-en="([^"]*)"([^<>]*)>(.*?)</\1>', inhalt, s, flags=re.S)

    def attribute(m):
        tag = m.group(0)
        for quelle, ziel in (('data-en-ph', 'placeholder'), ('data-en-al', 'aria-label')):
            x = re.search(rf'\s+{quelle}="([^"]*)"', tag)
            if x:
                tag = tag.replace(x.group(0), '')
                tag = re.sub(rf'\s{ziel}="[^"]*"', lambda _: f' {ziel}="{x.group(1)}"', tag)
        return tag

    s = re.sub(r'<\w+[^<>]*\sdata-en-(?:ph|al)="[^<>]*>', attribute, s)
    if 'data-en' in s:
        raise SystemExit('index.html: data-en in /en/ nicht vollständig ersetzt')

    title = 'EV charging with a trailer or caravan – no unhitching'
    desc = 'Map of drive-through EV charging stations in Germany and Europe: charge with a trailer or caravan without unhitching. Rated by drivers, free, no ads.'
    ersetze('<html lang="de">', '<html lang="en">')
    ersetze(r'<title>[^<]*</title>', f'<title>{E(title)}</title>', True)
    ersetze(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{E(desc)}">', True)
    ersetze(f'<link rel="canonical" href="{SITE}/">', f'<link rel="canonical" href="{SITE}/en/">')
    ersetze('content="de_DE"', 'content="en_GB"')
    ersetze(f'<meta property="og:url" content="{SITE}/">', f'<meta property="og:url" content="{SITE}/en/">')
    ersetze(r'<meta property="og:title" content="[^"]*">', f'<meta property="og:title" content="{E(title)}">', True)
    ersetze(r'<meta property="og:description" content="[^"]*">', f'<meta property="og:description" content="{E(desc)}">', True)
    ersetze(r'<meta property="og:image:alt" content="[^"]*">', '<meta property="og:image:alt" content="Gespann-Lader: map of fast chargers with trailer ratings">', True)
    ersetze(r'<script type="application/ld\+json">.*?</script>', ld_tag({
        '@context': 'https://schema.org', '@type': 'WebApplication', 'name': 'Gespann-Lader', 'url': SITE + '/en/', 'description': desc,
        'applicationCategory': 'TravelApplication', 'operatingSystem': 'Web', 'inLanguage': ['de', 'en'], 'isAccessibleForFree': True,
        'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'EUR'}, 'image': SITE + '/og.png',
        'areaServed': {'@type': 'Place', 'name': 'Europe'}}), True)
    ersetze(r'<h1 class="sr">.*?</h1>', '<h1 class="sr">Gespann-Lader – drive-through charging stations for electric cars with a trailer or caravan</h1>', True)
    ersetze(r'<noscript>.*?</noscript>', '<noscript><div style="padding:20px;max-width:700px;font:16px/1.5 sans-serif"><p><b>Gespann-Lader</b> shows fast chargers where you can '
            'charge an electric car with a caravan or trailer without unhitching – rated by people towing trailers. The map needs JavaScript.</p>'
            '<p><a href="/en/motorway/">Fast chargers by German motorway</a> · <a href="/en/guide/">Guide: charging with a trailer</a> · '
            '<a href="/impressum.html">Legal notice</a></p></div></noscript>', True)
    ersetze('aria-label="Farben auf der Karte ein- und ausblenden"', 'aria-label="Show or hide colours on the map"')
    ersetze('aria-label="Autobahn-Ansicht beenden"', 'aria-label="Close motorway view"')
    ersetze('aria-label="Liste vergrößern oder verkleinern"', 'aria-label="Enlarge or shrink the list"')
    # Die Seite liegt eine Ebene tiefer: Dateien ab der Wurzel laden
    s = re.sub(r'(\s(?:href|src)=")(?![a-z]+:|/|#)', r'\1/', s)
    write('/en/', s.replace('<head>\n', '<head>\n<!-- Von tools/build_pages.py aus index.html erzeugt, nicht von Hand ändern. -->\n', 1))


def lastmod(url, _old={}, _changed=set()):
    """Änderungsdatum für die Sitemap: heute, wenn sich die Seite gegenüber dem letzten Commit geändert hat,
    sonst das bisherige Datum. So bleibt lastmod ehrlich und die Sitemap ändert sich nicht jeden Tag."""
    import subprocess
    if not _old:
        try:
            old = open(os.path.join(ROOT, 'sitemap.xml'), encoding='utf-8').read()
            _old.update(re.findall(r'<loc>' + re.escape(SITE) + r'(\S+?)</loc><lastmod>([\d-]+)</lastmod>', old))
        except OSError:
            pass
        _old.setdefault('_', '')
        try:  # ein Aufruf für alle Seiten: geänderte und neue Dateien
            out = subprocess.run(['git', 'status', '--porcelain', '-uall'], cwd=ROOT, capture_output=True, text=True, encoding='utf-8').stdout
            _changed.update(z[3:] for z in out.splitlines())
        except OSError:
            pass
    if url == '/':  # index.html ist beim Bauen schon committet; ob sie sich geändert hat, zeigt die daraus erzeugte /en/
        url = '/en/'
    changed = url.strip('/') + '/index.html' in _changed
    return datetime.date.today().isoformat() if changed or url not in _old else _old[url]


def build_sitemap(urls):
    """urls: (deutscher Pfad, englischer Pfad oder None, Priorität). Seiten mit noindex (Impressum, Datenschutz) gehören nicht hinein."""
    sm = ['<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    n = 0
    for de, en, prio in urls:
        alt = ''.join(f'<xhtml:link rel="alternate" hreflang="{h}" href="{SITE}{u}"/>'
                      for h, u in (('de', de), ('en', en), ('x-default', de))) if en else ''
        for u in (de, en):
            if u:
                sm.append(f'  <url><loc>{SITE}{u}</loc><lastmod>{lastmod(u)}</lastmod><priority>{prio}</priority>{alt}</url>')
                n += 1
    sm.append('</urlset>')
    with open(os.path.join(ROOT, 'sitemap.xml'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(sm) + '\n')
    return n


def build_autobahn(car, stand, pstand, axes, urls):
    by_a = {}
    for s in car:
        for a in s['A']:
            by_a.setdefault(a, []).append(s)
    overview = []
    for a in sorted(by_a, key=a_num):
        lst = sorted(by_a[a], key=lambda s: s['A'][a])
        p0 = lst[0]['A'][a]
        slug = a.lower()
        cnt = {k: sum(1 for s in lst if status_of(s) == k) for k in STATUS}
        n_r = sum(cnt.values())
        n_good = sum(1 for s in lst if is_drive(s))
        n_cheap = sum(1 for s in lst if s['best'] is not None and s['best'] <= 0.62)
        overview.append((a, len(lst), n_good, n_r))
        for lang in LANGS:
            p = P[lang]
            rows, prev = [], None
            for s in lst:
                km = s['A'][a] - p0
                gap = '' if prev is None else f'<span class="gap">+{round(s["A"][a] - prev)} km</span>'
                prev = s['A'][a]
                sub = (E(s['op']) + ' · ' if s['name'] else '') + E(s['city'])
                extra = []
                if s['mw'] is not None:
                    extra.append(fmt_km(s['mw'], lang) + t(lang, ' von der Autobahn', ' from the motorway'))
                if s['rest']:
                    extra.append(t(lang, 'Autohof/Rastanlage', 'Truck stop / service area'))
                if s['term']:
                    extra.append(t(lang, 'Kartenterminal', 'Card terminal'))
                if s['pkwok']:
                    extra.append(t(lang, 'Lkw-Ladepark, laut Betreiber auch für Pkw mit Anhänger', 'Truck charging park, also open to cars with trailers according to the operator'))
                rows.append(
                    f'<tr><td class="km">{round(km)}{gap}</td>'
                    f'<td>{station_link(s, lang)}<div class="sub">{sub}</div>'
                    + (f'<div class="sub">{E(" · ".join(extra))}</div>' if extra else '') +
                    f'</td><td class="num">{s["kw"]} kW<div class="sub">{points(s, lang)}</div></td>'
                    f'<td class="num">{(t(lang, "ab ", "from ") + fmt_eur(s["best"], lang)) if s["best"] is not None else "–"}</td>'
                    f'<td>{badge(s, lang)}</td></tr>')
            d1 = axis_label(axes.get(a, 'ns'), lang)
            eins = len(lst) == 1
            intro = t(lang, f'An der {a} {"liegt" if eins else "liegen"} {len(lst)} Schnelllader ab {MIN_KW} kW, höchstens drei Kilometer von der Autobahn entfernt. ',
                      f'There {"is 1 fast-charging site" if eins else f"are {len(lst)} fast-charging sites"} of {MIN_KW} kW or more within three kilometres of the {a} motorway in Germany. ')
            intro += counts_text(cnt, n_r, lang) if n_r else t(
                lang, 'Ob man dort mit Anhänger oder Wohnwagen ohne Abkoppeln laden kann, hat noch niemand bewertet.',
                'Nobody has rated yet whether you can charge there with a trailer or caravan without unhitching.')
            h1 = t(lang, f'{a}: Schnelllader für E-Autos mit Wohnwagen oder Anhänger', f'{a} motorway (Germany): fast chargers for cars with a caravan or trailer')
            hint1 = t(lang, f'Reihenfolge {d1}, Kilometer entlang der Autobahn gemessen. Ein Standort fehlt oder ist falsch bewertet? Tippe ihn auf der Karte an und trage ein, ob man mit Gespann durchfahren kann.',
                      f'Listed {d1}, kilometres measured along the motorway. Is a site rated wrongly? Tap it on the map and tell others whether you can drive through with a trailer.')
            hint2 = t(lang, f'{n_cheap} Standorte gehören zu Betreibern, die ohne Abo höchstens 0,62 € pro kWh verlangen. Lkw-Ladeparks sind nur aufgeführt, wenn der Betreiber sie ausdrücklich auch für Pkw mit Anhänger freigibt.',
                      f'{n_cheap} sites belong to operators charging at most €0.62 per kWh without a subscription. Truck charging parks are only listed if the operator explicitly opens them to cars with trailers.')
            hint3 = t(lang, f'Stationsdaten Stand {E(stand)}, Preise recherchiert am {E(pstand)}, Ad-hoc-Preise von EnBW, Tesla, EWE Go und Stadtwerken laut AFIR-Daten der Betreiber (Mobilithek). Die Bewertungen werden täglich aktualisiert, ganz aktuell sind sie auf der Karte.',
                      f'Station data as of {E(stand)}, prices researched on {E(pstand)}, ad hoc prices of EnBW, Tesla, EWE Go and municipal utilities from the operators’ AFIR data (Mobilithek). Ratings are updated daily; the map always has the latest.')
            dk_link = (t(lang, '<p>Weiter nach Dänemark? <a href="/route/daenemark/">Route mit bewerteten Ladestationen und Erfahrungsbericht</a></p>\n',
                         '<p>Continuing to Denmark? <a href="/en/route/denmark/">Route with rated charging stations and a trip report</a></p>\n') if a == 'A7' else '')
            th = t(lang, ('km', 'Standort', 'Leistung', 'Preis ohne Abo', 'Mit Gespann'), ('km', 'Site', 'Power', 'Price without subscription', 'With a trailer'))
            body = f'''<p class="crumbs"><a href="{p['home']}">{p['start']}</a> › <a href="{p['autobahn']}">{p['autobahnen']}</a> › {a}</p>
<h1>{h1}</h1>
<p class="lead">{E(intro)}</p>
<p><a class="btn" href="{p['home']}#{a}">{t(lang, f'{a} auf der Karte öffnen', f'Open the {a} on the map')}</a></p>
{drive_box(lst, lang)}
{dk_link}<p class="hint">{hint1}</p>
<div class="tw"><table>
<thead><tr>{''.join(f'<th>{x}</th>' for x in th)}</tr></thead>
<tbody>
{chr(10).join(rows)}
</tbody></table></div>
<p class="hint">{hint2}</p>
<p class="hint">{hint3}</p>'''
            title = t(lang, f'{a}: Schnelllader mit Anhänger oder Wohnwagen – ohne Abkoppeln', f'{a} Germany: fast chargers with a trailer or caravan')
            if n_good:
                desc = t(lang, f'{len(lst)} Schnelllader an der {a}, {n_good} davon mit Durchfahrt: E-Auto mit Anhänger oder Wohnwagen laden, ohne abzukoppeln. Mit Preisen und Karte.',
                         f'{len(lst)} fast-charging sites on the German {a}, {n_good} of them drive-through: charge with a trailer or caravan without unhitching. With prices and map.')
            else:
                desc = t(lang, f'{len(lst)} Schnelllader an der {a}: An welcher Ladesäule ist Durchfahrt mit Anhänger oder Wohnwagen möglich? Mit Preisen, Luftbild und Karte.',
                         f'{len(lst)} fast-charging site{"" if eins else "s"} on the German {a}: where can you drive through with a trailer or caravan? With prices, aerial view and map.')
            path = f'{p["autobahn"]}{slug}/'
            write(path, page(title, desc, path, body, [(p['start'], p['home']), (p['autobahnen'], p['autobahn']), (a, path)],
                             [item_list(h1, lst, lang)], lang, f'{P[t(lang, "en", "de")]["autobahn"]}{slug}/'))
        urls.append((f'{P["de"]["autobahn"]}{slug}/', f'{P["en"]["autobahn"]}{slug}/', '0.6'))

    total_rated = sum(1 for s in car if status_of(s))
    for lang in LANGS:
        p = P[lang]
        items = ''.join(
            f'<li><a href="{p["autobahn"]}{a.lower()}/"><b>{a}</b></a><span>{n} {t(lang, "Schnelllader", "fast-charging sites")}'
            + (f' · {g} {t(lang, "mit Durchfahrt", "drive-through")}' if g else '') + '</span></li>' for a, n, g, _ in overview)
        body = f'''<p class="crumbs"><a href="{p['home']}">{p['start']}</a> › {p['autobahnen']}</p>
<h1>{t(lang, 'Schnelllader für Gespanne an deutschen Autobahnen', 'Fast chargers for cars with trailers on German motorways')}</h1>
<p class="lead">{t(lang, f'Für jede Autobahn alle Pkw-Schnelllader ab {MIN_KW} kW in höchstens drei Kilometern Entfernung – mit Preisen ohne Abo und der Einschätzung anderer Gespannfahrer, ob man mit Anhänger oder Wohnwagen ohne Abkoppeln laden kann. Bisher sind {total_rated} Standorte bewertet.',
                         f'All fast chargers for cars from {MIN_KW} kW within three kilometres of each German motorway – with prices without a subscription and ratings by people towing trailers on whether you can charge without unhitching. So far {total_rated} sites have been rated.')}</p>
<ul class="alist">{items}</ul>
<p class="hint">{t(lang, f'Stationsdaten: Ladesäulenregister der Bundesnetzagentur, Stand {E(stand)}.', f'Station data: charging register of the German Federal Network Agency, as of {E(stand)}.')}</p>'''
        write(p['autobahn'], page(
            t(lang, 'Autobahn: Schnelllader mit Anhänger oder Wohnwagen', 'German motorways: fast chargers with a trailer or caravan'),
            t(lang, 'Ladestationen an allen deutschen Autobahnen für E-Auto mit Anhänger oder Wohnwagen: Wo ist Durchfahrt ohne Abkoppeln möglich? Mit Preisen ohne Abo.',
              'Charging stations along all German motorways for EVs towing a trailer or caravan: where can you charge without unhitching? With prices.'),
            p['autobahn'], body, [(p['start'], p['home']), (p['autobahnen'], p['autobahn'])], None, lang, P[t(lang, 'en', 'de')]['autobahn']))
    return overview, total_rated


def axis_label(o, lang):
    return t(lang, 'Süd → Nord', 'south → north') if o == 'ns' else t(lang, 'West → Ost', 'west → east')


def build():
    args = sys.argv[1:]
    if '--stats' in args:
        stats = json.load(open(args[args.index('--stats') + 1], encoding='utf-8'))
    else:
        stats = fetch_stats()
    d, sites = load_sites()
    attach_stats(sites, stats)
    stand = '.'.join(reversed(d['stand'].split('-')))
    car = [s for s in sites if (not s['truck'] or s['pkwok']) and s['kw'] >= MIN_KW]
    urls = [('/', '/en/', '1.0')] + [(P['de'][k], P['en'][k], prio) for k, prio in
                                     (('autobahn', '0.8'), ('ratgeber', '0.8'), ('faq', '0.8'), ('app', '0.6'))] + [('/neu/', None, '0.5')]
    autobahnen, total_rated = build_autobahn(car, stand, d.get('priceStand', ''), d.get('axes', {}), urls)
    betreiber = build_betreiber(car, stand, urls, load_ausland(stats))
    build_ratgeber(car, stand, betreiber, autobahnen)
    build_route_dk(car, stats, urls)
    build_faq()
    build_neu()
    build_app()
    build_start_en()
    n = build_sitemap(urls)
    print(f'{len(betreiber)} Betreiberseiten, {len(autobahnen)} Autobahn-Seiten (je Deutsch und Englisch), {n} URLs in der Sitemap, {total_rated} bewertete Standorte')


if __name__ == '__main__':
    build()
