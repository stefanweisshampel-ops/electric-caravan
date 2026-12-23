"""Entschärft fremde Texte (Betreiber, Orte, Fehlermeldungen) für Commit-Nachrichten, Issues und Workflow-Logs.

Ohne das könnte ein Stationsname im Log Befehle an GitHub Actions auslösen („::…“, „##[…“), in einer Commit-Nachricht
Workflows überspringen („[skip ci]“), Issues schließen („fixes #1“) oder Leute anschreiben („@name“).

  text(s)   ein einzelner fremder Text, z. B. ein Name im Bericht
  zeile(s)  eine ganze Ausgabezeile
Als Filter hinter einem Skript (mit „set -o pipefail“):  python3 build_xy.py 2>&1 | python3 sauber.py
"""
import re, sys, unicodedata

WARN = '::warning::'  # der einzige Befehl, den unsere Skripte selbst ausgeben


def _druckbar(s):
    # Umbrüche und Tabs werden Leerzeichen, Steuer- und unsichtbare Zeichen fallen weg
    s = re.sub(r'[\s\u2028\u2029]', ' ', str(s))
    return ''.join(c for c in s if unicodedata.category(c)[0] != 'C')


def _links(s):
    s = re.sub(r'://(?=\S)', ':// ', s)
    return re.sub(r'(?i)\bwww\.(?=\S)', 'www ', s)


def text(s, n=80):
    s = _druckbar(s).translate(str.maketrans({'[': '(', ']': ')', '<': '‹', '>': '›', '`': "'", '@': '(at)',
                                              '#': '', '*': '', '~': '', '|': '/', '\\': '/'}))
    s = re.sub(r'(?i)\bGH-(?=\d)', 'GH ', _links(s).replace('::', ': :'))
    s = ' '.join(s.split())
    return s if len(s) <= n else s[:n - 1] + '…'


def zeile(s, n=2000):
    s = _druckbar(s).rstrip()
    vorn = ''
    if s.startswith(WARN):
        vorn, s = WARN, s[len(WARN):]
    s = s.replace('##[', '# # [').replace('<', '‹').replace('@', '(at)').replace('](', '] (')
    s = _links(s)
    if not vorn:
        s = re.sub(r'^(\s*):(?=:)', r'\1: ', s)
    return vorn + s[:n]


if __name__ == '__main__':
    sys.stdin.reconfigure(encoding='utf-8', errors='replace')
    sys.stdout.reconfigure(encoding='utf-8')
    for z in sys.stdin:
        print(zeile(z), flush=True)
