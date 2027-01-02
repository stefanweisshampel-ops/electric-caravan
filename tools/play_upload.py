"""Lädt eine AAB in den geschlossenen Test „Alpha“ bei Google Play und reicht sie zur Überprüfung ein.

Aufruf:  python3 tools/play_upload.py <app-release.aab> <Version>
Umgebung: PLAY_KEY = Schlüssel des Dienstkontos (JSON, GitHub-Secret PLAY_SERVICE_ACCOUNT_JSON),
          PLAY_NOTES = Versionshinweise auf Deutsch (höchstens 500 Zeichen)

Wird von .github/workflows/android.yml benutzt. Einrichtung: android/PLAY-UPLOAD.md.
Der Track steht fest auf „alpha“: In die Produktion geht es bewusst nur von Hand in der Play Console.
Alle Änderungen laufen in einem „Edit“ und werden erst mit dem letzten Schritt wirksam. Schlägt vorher etwas fehl,
bleibt bei Google Play alles, wie es war.
"""
import json, os, sys

PAKET = 'de.gespannlader.app'
# „internal“ (interner Test) nur für den Build mit Android Auto, sonst immer „alpha“. Etwas anderes ist nicht erlaubt.
TRACK = 'internal' if os.environ.get('PLAY_TRACK') == 'internal' else 'alpha'
API = 'https://androidpublisher.googleapis.com'
APP = f'/androidpublisher/v3/applications/{PAKET}/edits'
MAX_NOTES = 500


class PlayFehler(Exception):
    pass


def ruf(session, methode, pfad, schritt, **kw):
    r = session.request(methode, API + pfad, timeout=300, **kw)
    if r.status_code >= 400:
        try:
            text = r.json()['error']['message']
        except (ValueError, KeyError, TypeError):
            text = 'keine lesbare Fehlermeldung'
        raise PlayFehler(f'{schritt}: HTTP {r.status_code}, {text}')
    return r.json() if r.content else {}


def hochladen(session, aab, version, notes):
    edit = ruf(session, 'POST', APP, 'Bearbeitung öffnen', json={})['id']
    try:
        with open(aab, 'rb') as f:
            code = ruf(session, 'POST', f'/upload{APP}/{edit}/bundles', 'AAB hochladen', params={'uploadType': 'media'},
                       headers={'Content-Type': 'application/octet-stream'}, data=f)['versionCode']
        ruf(session, 'PUT', f'{APP}/{edit}/tracks/{TRACK}', 'Release anlegen', json={'track': TRACK, 'releases': [{
            'name': f'{code} ({version})', 'versionCodes': [str(code)], 'status': 'completed',
            'releaseNotes': [{'language': 'de-DE', 'text': notes}]}]})
        # Läuft noch eine Überprüfung, lieber abbrechen: Google würde sie sonst zurückziehen und von vorn beginnen.
        ruf(session, 'POST', f'{APP}/{edit}:commit', 'Einreichen', params={'changesInReviewBehavior': 'ERROR_IF_IN_REVIEW'})
    except Exception:
        try:
            ruf(session, 'DELETE', f'{APP}/{edit}', 'Bearbeitung verwerfen')
        except Exception:  # verfällt sonst von selbst; der eigentliche Fehler ist wichtiger
            pass
        raise
    return code


def main(aab, version):
    notes = os.environ.get('PLAY_NOTES', '').strip()
    if not notes or len(notes) > MAX_NOTES:
        raise PlayFehler(f'Versionshinweise fehlen oder sind länger als {MAX_NOTES} Zeichen ({len(notes)})')
    try:
        key = json.loads(os.environ.get('PLAY_KEY') or '')
    except ValueError:  # Inhalt nie ausgeben
        raise PlayFehler('Secret PLAY_SERVICE_ACCOUNT_JSON fehlt oder ist kein gültiges JSON') from None
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2 import service_account
    cred = service_account.Credentials.from_service_account_info(
        key, scopes=['https://www.googleapis.com/auth/androidpublisher'])
    code = hochladen(AuthorizedSession(cred), aab, version, notes)
    ziel = 'im internen Test' if TRACK == 'internal' else 'im geschlossenen Test „Alpha“ und ist zur Überprüfung eingereicht'
    print(f'Version {version} (Versionscode {code}) liegt {ziel}.')


if __name__ == '__main__':
    try:
        main(sys.argv[1], sys.argv[2])
    except PlayFehler as e:
        sys.exit(f'Google Play: {" ".join(str(e).split())}')
