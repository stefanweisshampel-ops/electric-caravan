"""Prüft und stabilisiert ein neues Ladesäulenregister vor dem Übernehmen.

Aufruf:  python3 tools/register_update.py <alt/sites.json> <neu/sites.json> <bericht.md>

1. Schlüssel halten: Der Standort-Schlüssel ergibt sich aus lat/lon. Verschiebt das
   Register einen Standort leicht (z. B. beim Ausbau um weitere Säulen), bekäme er
   einen neuen Schlüssel und verlöre seine Bewertungen. Deshalb übernimmt ein neuer
   Standort die Position eines verschwundenen alten Standorts desselben Betreibers
   im Umkreis von 150 m. Die neue Datei wird entsprechend überschrieben.
2. Plausibilität: Ändert sich die Zahl der Standorte um mehr als 10 % nach unten
   oder 25 % nach oben, wird nichts übernommen (Exit-Code 2).
3. Bewertete Standorte, die danach immer noch fehlen (wirklich aus dem Register
   gestrichen), werden im Bericht aufgeführt (Exit-Code 3, Daten werden trotzdem
   übernommen – der Workflow legt dann ein Issue an).

Exit-Codes: 0 = alles gut, 1 = nichts Neues, 2 = abgebrochen, 3 = übernommen mit Hinweisen.
Nur bei 0 und 3 ist die neue Datei geprüft. Bei 1 und 2 (auch bei einem Fehler in der Prüfung selbst) wird sie
durch die alte ersetzt, damit ein Workflow nie ungeprüfte Daten vorfindet.
"""
import json, math, os, shutil, sys, traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sauber import text, zeile  # Bericht landet in Commit-Nachricht, Issue und Log

PIN_KM = 0.15
CC = 'DE'  # wird aus der neuen Datei übernommen (Feld "country")
MAX_UP = float(os.environ.get('MAX_UP', '1.25'))  # OSM wächst schneller als das Register


def key(r):
    return '%s-%.4f_%.4f' % (CC, r[0], r[1])


def km(a, b):
    return math.hypot((a[0] - b[0]) * 110.57, (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0])))


def rated_keys():
    try:
        if os.environ.get('STATS_FILE'):  # zum Testen ohne Netz
            stats = json.load(open(os.environ['STATS_FILE'], encoding='utf-8'))
        else:
            import build_pages
            stats = build_pages.fetch_stats()
        return {s['site_key'] for s in stats if s.get('site_key')} or None
    except Exception as e:  # ohne Bewertungen weiter, aber im Bericht vermerken
        print(zeile(f'Bewertungen nicht abrufbar: {e}'))
        return None


def n_places(path, d):
    # Ortsverzeichnis steht in sites.json (places) oder, bei nachgeladenen Ländern, in orte.json daneben
    o = os.path.join(os.path.dirname(path), 'orte.json')
    return len(d.get('places') or []) or (len(json.load(open(o, encoding='utf-8'))) if os.path.exists(o) else 0)


def main(old_p, new_p, rep_p):
    if not os.path.exists(old_p):  # erster Lauf für ein Land
        if n_places(new_p, json.load(open(new_p, encoding='utf-8'))) < 20:
            open(rep_p, 'w', encoding='utf-8').write('**Abgebrochen:** Ortsverzeichnis fehlt (Feld "places").\n')
            return 2
        open(rep_p, 'w', encoding='utf-8').write('Erster Datenstand, nichts zu vergleichen.\n')
        return 0
    old = json.load(open(old_p, encoding='utf-8'))
    new = json.load(open(new_p, encoding='utf-8'))
    if n_places(new_p, new) < 20:  # jedes Land braucht ein Ortsverzeichnis für die Suche
        open(rep_p, 'w', encoding='utf-8').write('**Abgebrochen:** Ortsverzeichnis fehlt oder ist zu klein (Feld "places"). '
                                                 'Ortsnamen aus GeoNames einbinden wie in build_nl.py/build_osm.py.\n')
        return 2
    global CC
    CC = new.get('country', 'DE')
    rep = []
    if new.get('stand') == old.get('stand') and not os.environ.get('FORCE'):  # FORCE: Handstart übernimmt auch am selben Tag
        print('Registerstand unverändert:', text(new.get('stand')))
        return 1
    n_old, n_new = len(old['sites']), len(new['sites'])
    rep.append(f"Registerstand {text(old.get('stand'))} → {text(new.get('stand'))}, Standorte {n_old} → {n_new}.")
    # kleine Länder (Albanien: 7 Standorte): einzelne Standorte mehr oder weniger sind dort kein Warnzeichen
    if not n_new or (n_new < 0.9 * n_old and n_old - n_new > 3) or (n_new > MAX_UP * n_old and n_new - n_old > 15):
        rep.append('**Abgebrochen:** Die Zahl der Standorte ändert sich ungewöhnlich stark. '
                   'Bitte prüfen, ob die Quelle (ratopi/ladesaeule) vollständig ist.')
        open(rep_p, 'w', encoding='utf-8').write('\n\n'.join(rep) + '\n')
        return 2

    old_by_key = {key(r): r for r in old['sites']}
    new_keys = {key(r) for r in new['sites']}
    gone = [r for k, r in old_by_key.items() if k not in new_keys]
    pinned = 0
    for r in new['sites']:
        if key(r) in old_by_key:
            continue
        op = new['ops'][r[2]]
        best = None
        for g in gone:
            if old['ops'][g[2]] == op and km(r, g) < PIN_KM and (best is None or km(r, g) < km(r, best)):
                best = g
        if best is not None and key(best) not in new_keys:
            r[0], r[1] = best[0], best[1]
            new_keys.add(key(best))
            gone.remove(best)
            pinned += 1
    added = len([r for r in new['sites'] if key(r) not in old_by_key])
    rep.append(f'Neu: {added}, nicht mehr im Register: {len(gone)}, leicht verschoben (Schlüssel gehalten): {pinned}.')
    json.dump(new, open(new_p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

    rated = rated_keys()
    code = 0
    if rated is None:
        rep.append('Hinweis: Die Bewertungen konnten nicht abgerufen werden, verlorene Bewertungen wurden nicht geprüft.')
        code = 3
    else:
        lost = sorted(k for k in rated if k in old_by_key and k not in new_keys)
        if lost:
            code = 3
            rep.append(f'**{len(lost)} bewertete Standorte stehen nicht mehr im Register.** '
                       'Ihre Bewertungen bleiben in der Datenbank, werden aber nicht mehr angezeigt:')
            for k in lost:
                r = old_by_key[k]
                rep.append(f'- {text(old["ops"][r[2]])}, {text(r[4], 120)} (`{k}`)')
    open(rep_p, 'w', encoding='utf-8').write('\n\n'.join(rep) + '\n')
    print('\n'.join(rep))
    return code


def run(old_p, new_p, rep_p):
    try:
        code = main(old_p, new_p, rep_p)
    except Exception as e:  # sonst endet Python mit 1, und das hieße „nichts Neues“
        for z in traceback.format_exc().splitlines():  # die Meldung kann Text aus den Daten enthalten
            print(zeile(z), file=sys.stderr)
        with open(rep_p, 'w', encoding='utf-8') as f:
            f.write(f'**Abgebrochen:** Fehler bei der Prüfung ({type(e).__name__}), siehe Protokoll des Laufs.\n')
        code = 2
    if code in (1, 2) and os.path.exists(old_p):
        shutil.copyfile(old_p, new_p)
    return code


if __name__ == '__main__':
    sys.exit(run(*sys.argv[1:4]))
