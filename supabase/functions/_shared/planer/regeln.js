// Farben, Preis und Filter. Gleiche Regeln wie auf der Karte (app.js): statusOf, effStatus, truckPkw, bestPrice, passes.
// tests/planer/gleichstand.test.js vergleicht beide Fassungen mit den echten Daten. Änderungen immer an beiden Stellen.

export const STATUS_TEXT = {
  ja: 'Durchfahrt möglich',
  rangieren: 'Ohne Abkoppeln, rangieren nötig',
  eng: 'Nur wenn wenig los',
  nein: 'Abkoppeln nötig',
};

const nRatings = (st) => st.ja + st.rangieren + st.eng + st.nein + st.ungeeignet;

// Geprüfte Korrekturen (data/bewertungs-korrekturen.json) schlagen alle Bewertungen vor ihrem Stichtag. Gibt es Bewertungen
// ab diesem Tag (s.stNeu), zählen nur noch diese.
const korrigiert = (s) => !!(s.korr && s.korr.status);
const stimmen = (s) => (korrigiert(s) ? s.stNeu : s.st);
export const korrAktiv = (s) => korrigiert(s) && !(s.stNeu && nRatings(s.stNeu));
/** Durchfahrt von Nutzern gemeldet, vom Betreiber nicht bestätigt */
export const inoffiziell = (s) => !!(s.korr && s.korr.inoffiziell) && statusOf(s) === 'ja';

/** Farbe aus Korrektur oder Bewertungen, bei Gleichstand die vorsichtigere. null = keine Bewertung. */
export function statusOf(s) {
  const st = stimmen(s);
  if (!st || !nRatings(st)) return korrigiert(s) ? s.korr.status : null;
  const m = Math.max(st.ja, st.rangieren, st.eng, st.nein, st.ungeeignet);
  return ['ungeeignet', 'nein', 'eng', 'rangieren', 'ja'].find((k) => st[k] === m);
}
export const opTrailer = (s) => !!(s.opInfo || (s.afir && s.afir.trailer));
export const truckPkw = (s) => !!(s.ccs && ((s.truck && s.pkwOk) || (s.zusatz && s.zusatz.lkwpark)));
export const isTruckOnly = (s) => s.truck && !s.pkwOk;
export const effStatus = (s) => statusOf(s) || (opTrailer(s) ? 'ja' : truckPkw(s) ? 'rangieren' : null);

/** Woher die Farbe kommt: geprüfte Korrektur, Nutzer, Betreiberangabe oder eigene Ableitung (Lkw-Park mit Pkw-Freigabe). */
export const statusQuelle = (s) => (korrAktiv(s) ? 'geprueft' : statusOf(s) ? 'nutzer' : opTrailer(s) ? 'betreiber' : truckPkw(s) ? 'abgeleitet' : null);

/** Durchfahrt, die nur eine einzige Person gemeldet hat und kein Betreiber bestätigt */
export const nurEinmalGruen = (s) => statusOf(s) === 'ja' && stimmen(s).ja === 1 && !opTrailer(s);

export function bestPrice(s, tarife) {
  if (s.padhoc != null) return s.padhoc;
  const p = s.price, c = [];
  if (s.afir && s.afir.tag != null) c.push(s.afir.tag); else if (p && p.adhoc) c.push(p.adhoc[0]);
  if (!p) return c.length ? c[0] : null;
  if (p.app) c.push(p.app[0]);
  if (tarife.adac && s.adac != null) c.push(s.adac);
  if (tarife.motion && s.motion != null) c.push(s.motion);
  if (tarife.enbwm && s.enbwm != null) c.push(s.enbwm);
  return c.length ? Math.min(...c) : null;
}

/** Darf die Station überhaupt in den Plan? Schwarz, Österreich, reine Lkw-Parks und Stationen ohne CCS nie. */
export function erlaubt(s, e) {
  const status = effStatus(s);
  if (status === 'ungeeignet' || s.cc === 'AT' || !s.ccs || isTruckOnly(s)) return false;
  if (s.kw < e.minKw) return false;
  if (e.maxPreis != null) {
    const preis = bestPrice(s, e.tarife);
    if (preis == null) return !e.preisUnbekanntAus;
    // Durchfahrt geht vor Preis: Grün immer, Türkis über der Grenze nur mit „Ich rangiere sicher“
    if (preis > e.maxPreis + 1e-9 && !(status === 'ja' || (e.rangierenOk && status === 'rangieren'))) return false;
  }
  return true;
}

const RANG = { ja: 0, rangieren: 1, eng: 2, nein: 3 };
export const RANG_UNBEWERTET = 4;
const lkwParkFuerPkw = (s) => !!((s.truck && s.pkwOk) || (s.zusatz && s.zusatz.lkwpark));
const ERSATZ = [/fastned/i, /enbw/i, /electra\b/i, /ionity/i];

// Derselbe Anbieter unter mehreren Namen („Tesla“, „Tesla Germany GmbH“, „TESLA France“ …). Nur für den Planer.
// Die Kennungen sind fest: Sie stehen in den Anfragen (anbieterRang) und auf den Geräten. Anzeigenamen: ANBIETER in pro.js,
// tests/planer/anbieter-rang.test.js vergleicht beide.
const MARKEN = Object.entries({
  tesla: /\btesla\b/i, ionity: /ionity/i, enbw: /enbw/i, aral: /^aral\b|^bp\b/i, shell: /^shell\b/i, eon: /\be\.?on\b/i, fastned: /fastned/i,
  totalenergies: /totalenergies/i, electra: /^electra\b/i, 'ewe-go': /^ewe go\b/i, lidl: /\blidl\b/i, kaufland: /\bkaufland\b/i,
  aldi: /^aldi\b/i, mer: /^mer\b/i, vattenfall: /vattenfall/i, 'circle-k': /circle k\b/i, allego: /^allego\b/i, greenway: /greenway/i,
});
export const ANBIETER_KENNUNGEN = MARKEN.map(([id]) => id);
const marke = (s) => (MARKEN.find(([, re]) => re.test((s.op || '').trim())) || [null])[0];
/** Kennung des Anbieters: Marke, sonst der Name. Ohne Namen zählt jede Station für sich. */
export const anbieter = (s) => marke(s) || (s.op || '').trim().toLowerCase() || s.key;

/** Preis ohne Vertrag bei Anbietern, die nicht zu den bekannten Marken gehören, sonst null (siehe guenstigeVor in planen.js) */
export function adhocKleiner(s) {
  if (marke(s)) return null;
  if (s.padhoc != null) return s.padhoc;
  if (s.afir && s.afir.tag != null) return s.afir.tag;
  return s.price && s.price.adhoc ? s.price.adhoc[0] : null;
}

/**
 * Reihenfolge bei der Auswahl, kleiner ist besser. Durchfahrt von nur einer Person steht hinter bestätigter,
 * aber vor allen anderen. Unbewertete ab 4: Lkw-Parks mit Pkw-Freigabe, Fastned, EnBW,
 * Electra, Ionity, übrige. (Lkw-Parks mit CCS sind nach den Kartenregeln schon Türkis und stehen damit weiter vorn.)
 */
export function rang(s) {
  const status = effStatus(s);
  if (status === 'ungeeignet') throw new Error('Schwarze Station in der Auswahl');
  if (nurEinmalGruen(s)) return RANG.ja + 0.5;
  if (status) return RANG[status];
  if (lkwParkFuerPkw(s)) return RANG_UNBEWERTET;
  const i = ERSATZ.findIndex((re) => re.test(s.op || ''));
  return RANG_UNBEWERTET + 1 + (i < 0 ? ERSATZ.length : i);
}
