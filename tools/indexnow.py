"""Meldet geänderte Seiten per IndexNow an Bing & Co. (Google nutzt IndexNow nicht).

Aufruf im Workflow nach dem Speichern: python3 tools/indexnow.py
Gemeldet werden alle URLs aus sitemap.xml, deren lastmod heute ist.
Der Schlüssel liegt öffentlich als /<schlüssel>.txt im Wurzelverzeichnis, so verlangt es IndexNow.

Wichtig: Gemeldet wird nur, wenn die Schlüsseldatei schon live abrufbar ist. Der erste Schlüssel wurde
im selben Lauf gemeldet, in dem er committet wurde – bevor GitHub Pages ihn veröffentlicht hatte. Bing
fand die Datei nicht, verwarf den Schlüssel und antwortete danach immer mit 403. Ein neuer Schlüssel
(neue Datei, KEY unten) ist der einzige Weg, das zu beheben.
"""
import datetime, json, os, re, urllib.error, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
HOST = 'gespann-lader.de'
KEY = 'e073da99801af19bc8b9a109dadbd51e'


def main():
    sm = open(os.path.join(ROOT, 'sitemap.xml'), encoding='utf-8').read()
    today = datetime.date.today().isoformat()
    urls = [u for u, lm in re.findall(r'<loc>(\S+?)</loc><lastmod>([\d-]+)</lastmod>', sm) if lm == today]
    if not urls:
        print('Keine geänderten Seiten.')
        return
    key_url = f'https://{HOST}/{KEY}.txt'
    try:
        with urllib.request.urlopen(key_url, timeout=30) as r:
            live = r.read().decode('utf-8', 'replace').strip()
    except Exception as e:
        live = None
        print('IndexNow: Schlüsseldatei nicht abrufbar:', e)
    if live != KEY:  # sonst verwirft Bing den Schlüssel dauerhaft (403)
        print(f'IndexNow übersprungen: {key_url} ist nicht live (oder falscher Inhalt), diesmal keine Meldung.')
        return
    body = json.dumps({'host': HOST, 'key': KEY, 'keyLocation': key_url, 'urlList': urls[:10000]}).encode()
    req = urllib.request.Request('https://api.indexnow.org/indexnow', data=body,
                                 headers={'Content-Type': 'application/json; charset=utf-8'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print(f'IndexNow: {len(urls)} URLs gemeldet, Antwort {r.status}')
    except urllib.error.HTTPError as e:  # nur ein Hinweis, kein Grund für einen roten Workflow
        print(f'IndexNow fehlgeschlagen: HTTP {e.code} {e.reason}', e.read()[:500].decode('utf-8', 'replace'))
    except Exception as e:
        print('IndexNow fehlgeschlagen:', e)


if __name__ == '__main__':
    main()
