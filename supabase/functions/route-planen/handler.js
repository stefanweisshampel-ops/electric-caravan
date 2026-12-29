// Ablauf der Edge Function „route-planen“: Anmeldung, Eingaben, Limit, Route, Daten, Plan.
// Alle Zugriffe nach außen laufen über das übergebene fetch, damit sich der Ablauf ohne Netz testen lässt.
import { pruefeEingaben, EingabeFehler } from '../_shared/planer/eingaben.js';
import { openrouteservice, RoutenFehler } from '../_shared/planer/routendienst.js';
import { baueStationen, neuereStimmen } from '../_shared/planer/stationen.js';
import { plane } from '../_shared/planer/planen.js';

const ERLAUBTE_HERKUNFT = ['https://gespann-lader.de', 'http://localhost:8000'];
const DATEN_MERKEN_MS = 10 * 60 * 1000;
const MAX_ANFRAGE_ZEICHEN = 20000;

class Abbruch extends Error {
  constructor(http, code, text) { super(code); Object.assign(this, { http, code, text }); }
}
const NICHT_ERREICHBAR = () => new Abbruch(503, 'nicht-erreichbar', 'Die Planung ist gerade nicht erreichbar. Bitte versuche es später noch einmal.');

const ROUTEN_TEXT = {
  'keine-route': [422, 'Zwischen Start und Ziel wurde keine Straßenverbindung gefunden.'],
  limit: [429, 'Gerade planen sehr viele. Bitte versuche es in einer Minute noch einmal.'],
};

/** umgebung: { supabaseUrl, oeffentlicherSchluessel, geheimerSchluessel, orsSchluessel, datenBasis } */
export function macheHandler({ umgebung: u, fetch, jetzt = Date.now }) {
  const gemerkt = new Map();
  const dienst = openrouteservice({ schluessel: u.orsSchluessel, fetch });
  const holeSicher = async (url, init = {}) => {
    try { return await fetch(url, { ...init, signal: AbortSignal.timeout(15000) }); } catch { throw NICHT_ERREICHBAR(); }
  };

  // Datendateien der Website, im Arbeitsspeicher zwischengehalten. Österreich ist nicht dabei (E-Control: nur live).
  function datei(pfad) {
    const alt = gemerkt.get(pfad);
    if (alt && jetzt() - alt.zeit < DATEN_MERKEN_MS) return alt.inhalt;
    const inhalt = holeSicher(u.datenBasis + pfad).then((r) => {
      if (!r.ok) throw NICHT_ERREICHBAR();
      return r.json();
    });
    inhalt.catch(() => gemerkt.delete(pfad));
    gemerkt.set(pfad, { zeit: jetzt(), inhalt });
    return inhalt;
  }

  async function konto(req) {
    const auth = req.headers.get('authorization') || '';
    const nein = () => new Abbruch(401, 'anmelden', 'Bitte melde dich an, um eine Route zu planen.');
    if (!/^Bearer \S+$/.test(auth)) throw nein();
    const r = await holeSicher(u.supabaseUrl + '/auth/v1/user', { headers: { apikey: u.oeffentlicherSchluessel, Authorization: auth } });
    if (r.status === 401 || r.status === 403) throw nein();
    if (!r.ok) throw NICHT_ERREICHBAR();
    const nutzer = await r.json();
    if (!nutzer || !nutzer.id) throw nein();
    return nutzer.id;
  }

  // Die Schnittstelle liefert lange Listen nur stückweise. Jede Seite beginnt nach dem letzten gelesenen Schlüssel, nicht bei
  // einer Zeilennummer: Sonst rutscht eine Zeile durch, wenn währenddessen eine Bewertung gelöscht wird, und eine schwarze
  // Station erschiene als unbewertet. Fertig ist es erst, wenn eine Seite alles enthält, was laut Datenbank noch übrig ist.
  async function bewertungen() {
    const alle = [];
    for (let seite = 0; seite < 100; seite++) {
      const ab = alle.length ? '&site_key=gt.' + encodeURIComponent(alle[alle.length - 1].site_key) : '';
      const r = await holeSicher(`${u.supabaseUrl}/rest/v1/rpc/site_stats?order=site_key&limit=1000${ab}`, {
        headers: { apikey: u.oeffentlicherSchluessel, Prefer: 'count=exact' },
      });
      if (!r.ok) throw NICHT_ERREICHBAR();
      const zeilen = await r.json(), uebrig = Number((r.headers.get('content-range') || '').split('/')[1] || NaN);
      if (!Array.isArray(zeilen) || !Number.isInteger(uebrig)) throw NICHT_ERREICHBAR();
      alle.push(...zeilen);
      if (zeilen.length >= uebrig) return alle;
      if (!zeilen.length) break;
    }
    throw NICHT_ERREICHBAR();
  }

  // Einzelne Bewertungen eines Standorts, nur für korrigierte Standorte mit neueren Bewertungen
  async function einzelne(schluessel) {
    const r = await holeSicher(`${u.supabaseUrl}/rest/v1/rpc/site_ratings?p_site_key=${encodeURIComponent(schluessel)}`, { headers: { apikey: u.oeffentlicherSchluessel } });
    const zeilen = r.ok ? await r.json() : null;
    if (!Array.isArray(zeilen)) throw NICHT_ERREICHBAR();
    return zeilen;
  }

  // Ohne funktionierenden Zähler gibt es keine Abfrage beim Routendienst (supabase/routen-limit.sql)
  async function freigabe(kontoId) {
    const k = u.geheimerSchluessel;
    const r = await holeSicher(u.supabaseUrl + '/rest/v1/rpc/routen_freigabe', {
      method: 'POST',
      headers: { apikey: k, 'Content-Type': 'application/json', ...(k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }) },
      body: JSON.stringify({ p_konto: kontoId }),
    });
    const antwort = r.ok ? await r.json() : null;
    if (antwort === 'ok') return;
    if (antwort === 'konto') throw new Abbruch(429, 'limit-konto', 'Du hast heute schon viele Routen geplant. Morgen geht es weiter.');
    if (antwort === 'gesamt') throw new Abbruch(429, 'limit-gesamt', 'Gerade planen sehr viele. Bitte versuche es später noch einmal.');
    throw NICHT_ERREICHBAR();
  }

  async function planung(req) {
    if (!u.supabaseUrl || !u.oeffentlicherSchluessel || !u.geheimerSchluessel || !u.orsSchluessel) throw NICHT_ERREICHBAR();
    const kontoId = await konto(req);
    const text = await req.text();
    let roh = null;
    if (text.length <= MAX_ANFRAGE_ZEICHEN) { try { roh = JSON.parse(text); } catch { /* wird unten gemeldet */ } }
    const eingaben = pruefeEingaben(roh);

    // Limit zuerst: Wer es erreicht hat, löst keine großen Datenbankabfragen mehr aus. Der Routendienst kommt trotzdem
    // erst danach dran, wenn alles andere da ist: Sein Kontingent teilen sich alle.
    await freigabe(kontoId);
    const [laender, stats, korrekturen] = await Promise.all([datei('data/countries.json'), bewertungen(), datei('data/bewertungs-korrekturen.json')]);
    await neuereStimmen(stats, korrekturen, einzelne);
    const route = await dienst.route(eingaben.start, eingaben.ziel);

    const codes = new Set(route.laender.flatMap(([, , cc]) => cc));
    const noetig = laender.filter((l) => l.code !== 'AT' && codes.has(l.code));
    const de = codes.has('DE');
    const nurDE = (pfad) => (de ? datei('data/DE/' + pfad) : null);
    const [sites, entfernt, lkwAusnahmen, betreiberAngaben, zusatz, afir] = await Promise.all([
      Promise.all(noetig.map((l) => datei(l.file))),
      nurDE('removed.json'), nurDE('lkw-ausnahmen.json'), nurDE('betreiber-angaben.json'), nurDE('zusatz.json'), nurDE('afir.json'),
    ]);
    const proLand = (wert) => Object.fromEntries(noetig.map((l, i) => [l.code, wert(l, sites[i])]));
    const stationen = baueStationen({ laender: proLand((l, d) => d), entfernt, lkwAusnahmen, betreiberAngaben, zusatz, afir, korrekturen }, stats);
    return plane({
      eingaben, route, stationen,
      meta: {
        dienstQuelle: dienst.quelle, laenderMitDaten: noetig.map((l) => l.code),
        landSrc: proLand((l) => l.src), stand: proLand((l, d) => d.stand || l.stand),
      },
    });
  }

  return async function handler(req) {
    const herkunft = req.headers.get('origin');
    const kopf = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (ERLAUBTE_HERKUNFT.includes(herkunft)) kopf['Access-Control-Allow-Origin'] = herkunft;
    const antwort = (http, inhalt) => new Response(JSON.stringify(inhalt), { status: http, headers: kopf });
    const fehler = (http, code, text, feld) => antwort(http, { fehler: { code, text, ...(feld ? { feld } : {}) } });
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...kopf, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST' } });
    }
    if (req.method !== 'POST') return fehler(405, 'methode', 'Nur POST ist möglich.');
    try {
      return antwort(200, await planung(req));
    } catch (e) {
      if (e instanceof EingabeFehler) return fehler(400, 'eingabe', e.message, e.feld);
      if (e instanceof Abbruch) return fehler(e.http, e.code, e.text);
      if (e instanceof RoutenFehler) {
        console.error('route-planen: Routendienst', e.code); // nie Start, Ziel oder Konto protokollieren
        const [http, text] = ROUTEN_TEXT[e.code] || [503, NICHT_ERREICHBAR().text];
        return fehler(http, 'route-' + e.code, text);
      }
      console.error('route-planen: unerwarteter Fehler', e && e.name);
      return fehler(500, 'intern', 'Bei der Planung ist etwas schiefgegangen.');
    }
  };
}
