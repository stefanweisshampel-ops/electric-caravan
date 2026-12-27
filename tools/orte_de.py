"""Ortsverzeichnis Deutschland für die Suche: Orte aus dem Ladesäulenregister, ergänzt um GeoNames (CC BY 4.0).

Das Register kennt nur Orte mit Ladesäule. Dörfer wie Dranske oder Raßnitz fehlen dort.
build_de.py ruft ergaenze() bei jedem Lauf auf und braucht dafür nur geonames-de.tsv, kein Netz.

geonames-de.tsv neu erzeugen (nur bei Bedarf), Eingabe DE.txt aus https://download.geonames.org/export/dump/DE.zip:
    python3 tools/orte_de.py DE.txt
Spalten: Name, Bundesland, Landkreis (nur wenn der Name im Bundesland mehrfach vorkommt), Breite, Länge, Gewicht
"""
import collections, math, os, re, sys

TSV = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'geonames-de.tsv')
LAND = {'01': 'BW', '02': 'BY', '03': 'HB', '04': 'HH', '05': 'HE', '06': 'NI', '07': 'NW', '08': 'RP', '09': 'SL', '10': 'SH',
        '11': 'BB', '12': 'MV', '13': 'SN', '14': 'ST', '15': 'TH', '16': 'BE'}
# Orte und Ortsteile; nicht dabei: Einzelhöfe (PPLL, PPLF), Wüstungen und zerstörte Orte (PPLQ, PPLH, PPLW)
MIN_ZEILEN = 70000  # geonames-de.tsv hat rund 77.000 Orte
ARTEN = {'PPL', 'PPLC', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLA5', 'PPLX', 'PPLS'}


def km(a, b, c, d):
    return math.hypot((a - c) * 110.57, (b - d) * 111.32 * math.cos(math.radians(a)))


def schluessel(name):  # „Halle (Saale)“ = „Halle“, „Schwedt /Oder“ = „Schwedt/Oder“, „Giessen“ = „Gießen“
    s = re.sub(r'\(.*?\)|^(universitäts- und )?hansestadt ', ' ', name.casefold())
    return ' '.join(re.findall(r'\w+', s))


def richtung(von, ort):  # „7 km nördlich von“ – von: der größere Ort, ort: der beschriftete
    dy, dx = (ort[2] - von[2]) * 110.57, (ort[3] - von[3]) * 111.32 * math.cos(math.radians(von[2]))
    wohin = ('nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich')
    return f'{max(1, round(math.hypot(dy, dx)))} km {wohin[round(math.degrees(math.atan2(dx, dy)) / 45) % 8]} von'


def kompakt(quelle):
    kreise, orte = {}, collections.defaultdict(list)
    zeilen = [z.rstrip('\n').split('\t') for z in open(quelle, encoding='utf-8')]
    for f in zeilen:
        if f[7] == 'ADM3': kreise[f[12]] = re.sub(r'^(Landkreis|Kreisfreie Stadt|Kreis) ', '', f[1])
    for f in zeilen:
        if f[6] != 'P' or f[7] not in ARTEN or f[10] not in LAND: continue
        pop = int(f[14] or 0)
        w = max(1, round(math.sqrt(pop) / 5))
        if f[7] in ('PPLC', 'PPLA'): w = max(w, 60)
        if not f[7].startswith('PPLA') and f[7] != 'PPLC': w = min(w, 20)  # Stadtteile hinter eigenständigen Städten
        orte[(f[1], LAND[f[10]])].append([w, round(float(f[4]), 3), round(float(f[5]), 3), kreise.get(f[12], '')])
    out = []
    for (name, land), alle in orte.items():
        bleibt = []
        for o in sorted(alle, reverse=True):  # derselbe Ort steht manchmal doppelt drin
            if all(km(o[1], o[2], b[1], b[2]) > 3 for b in bleibt): bleibt.append(o)
        out += [(name, land, k if len(bleibt) > 1 else '', la, lo, w) for w, la, lo, k in bleibt]
    out.sort(key=lambda o: (-o[5], o[0], o[1], o[3]))
    with open(TSV, 'w', encoding='utf-8', newline='\n') as f:
        for o in out: f.write('\t'.join(map(str, o)) + '\n')
    return len(out)


def ergaenze(register):
    """register: [[Name, Bundesland, Breite, Länge, Gewicht], ...] → dieselben Orte plus alle aus GeoNames, die fehlen."""
    ZUSATZ = re.compile(r' (am|an|im|in|a|i|ob|bei|vor|auf) ')
    neu, da = [], collections.defaultdict(list)
    for p in register: da[p[1]].append((schluessel(p[0]), p))
    genau = collections.defaultdict(list)
    for land, l in da.items():
        for s, p in l: genau[(s, land)].append(p)
    # Langformen („Freiburg im Breisgau“ im Register, „Freiburg“ in GeoNames): Eintrag unter dem ersten Wort
    lang = collections.defaultdict(list)
    for land, l in da.items():
        for s, p in l: lang[(s.split(' ')[0], land)].append((s, p))
    zeilen = open(TSV, encoding='utf-8').readlines()
    # Bricht den Register-Lauf ab, bevor er ein Verzeichnis ohne die Dörfer veröffentlicht
    if len(zeilen) < MIN_ZEILEN: raise ValueError(f'{TSV} unvollständig: {len(zeilen)} statt mindestens {MIN_ZEILEN} Orte')
    for z in zeilen:
        name, land, kreis, la, lo, w = z.rstrip('\n').split('\t')
        la, lo, w = float(la), float(lo), int(w)
        s = schluessel(name)
        if not s: continue
        schon = [p for p in genau.get((s, land), ()) if km(la, lo, p[2], p[3]) <= 10]
        if schon:  # steht im Register: Größe und, bei mehrfachen Namen, den Landkreis übernehmen
            for p in schon:
                p[4] = max(p[4], w)
                if kreis and p[1] == land and kreis != name: p[1] = land + ' · ' + kreis
            continue
        if w >= 14 and any(km(la, lo, p[2], p[3]) <= 10 and (t.startswith(s + ' ') or s.startswith(t) and ZUSATZ.match(s[len(t):]))
                           for t, p in lang.get((s.split(' ')[0], land), ())): continue
        neu.append([name, land + (' · ' + kreis if kreis else ''), la, lo, w])
    # Steht unter demselben Namen noch dieselbe Beschriftung, den nächsten größeren Ort dazuschreiben
    gleich = collections.Counter((p[0], p[1]) for p in register + neu)
    gross = collections.defaultdict(list)
    for p in register + neu:
        if p[4] >= 10: gross[(int(p[2] * 4), int(p[3] * 4))].append(p)
    bezug = []
    for p, text in [(p, p[1]) for p in neu if gleich[(p[0], p[1])] > 1]:
        y, x = int(p[2] * 4), int(p[3] * 4)
        nah = [g for dy in (-1, 0, 1) for dx in (-1, 0, 1) for g in gross[(y + dy, x + dx)] if g[0] != p[0]]
        if nah:
            g = min(nah, key=lambda g: km(p[2], p[3], g[2], g[3]))
            p[1] = text + ' · bei ' + g[0]
            bezug.append((p, text, g))
    # Zwei gleichnamige Dörfer beim selben größeren Ort: Entfernung und Richtung, notfalls die Koordinaten
    gleich = collections.Counter((p[0], p[1]) for p in register + neu)
    for p, text, g in [b for b in bezug if gleich[(b[0][0], b[0][1])] > 1]:
        p[1] = f'{text} · {richtung(g, p)} {g[0]}'
    gleich = collections.Counter((p[0], p[1]) for p in register + neu)
    for p in [p for p in neu if gleich[(p[0], p[1])] > 1]:
        p[1] += f' · {p[2]:.3f}/{p[3]:.3f}'
    return sorted(register + neu, key=lambda p: -p[4])


if __name__ == '__main__':
    print(kompakt(sys.argv[1]), 'Orte in', TSV)
