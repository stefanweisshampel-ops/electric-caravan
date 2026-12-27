// Raststätten der Gegenfahrbahn erkennen.
// Signal 1: Die berechnete Route folgt der eigenen Fahrbahn, die eigene Raststätte liegt also rechts davon
//           (Großbritannien und Irland: links).
// Signal 2: Der Name. „Ost“ liegt östlich der Autobahn, dort fährt man nach Norden; „Nord“ bei der Fahrt nach Westen.
// Koordinaten und Namen sind einzeln nicht verlässlich genug (siehe docs/gespann-lader-pro.md). Widersprechen sie sich,
// ist das Ergebnis „unklar“, und die Station wird nie als Stopp geplant.

const LINKSVERKEHR = new Set(['GB', 'IE']);
// Nur von der Autobahn aus erreichbar
const RAST = /raststätte|rastanlage|rastplatz|raststation|autobahntankstelle|tank ?(&|und) ?rast|\bT ?& ?R\b|\bBAB\b|\bBAB ?\d|fahrt\w*richtung|\baire d|verzorgingsplaats|\bvzp\b|rustplaats|area di servizio|[áa]rea de (servicio|descanso)|\bmop\b|motorvejsstation|rasteplads|rasteplass|rastställe|service area/i;
const RAST_GB = /\bservices\b/i;
// Aus beiden Richtungen erreichbar
const BEIDE = /autohof|\bjunction\b|\bj\d{1,2}[ab]?\b|beide[rn]? (fahrt)?richtungen/i;
const NAHE_KM = 0.2;      // so nah an der Fahrbahn kann es auch ohne Hinweis im Text eine Raststätte sein
const MITTE_KM = 0.02;    // näher dran sagt die Seite nichts aus (Koordinate liegt auf der Fahrbahn)
const RAST_MAX_KM = 0.6;  // weiter weg gehört die Raststätte wohl zu einer anderen Autobahn
const FREMD_KM = 1.5;     // noch weiter weg ganz sicher
// Straße mit Hausnummer: normale Station im Ort oder Gewerbegebiet. Nur für Deutschland an den Daten geprüft.
const HAUSNUMMER = /\s\d+\s?[a-z]?(\s?[-–/+]\s?\d+\s?[a-z]?)?$/i;
const STRASSENNUMMER = /(^|\s)(a|bab)\s?\d+$|^autobahn\s\d/i;

// Seite der Autobahn, nach der die Raststätte heißt (Grad)
const SEITE = {
  nord: 0, nordost: 45, ost: 90, südost: 135, süd: 180, südwest: 225, west: 270, nordwest: 315,
  north: 0, east: 90, south: 180, noord: 0, oost: 90, zuid: 180, est: 90, sud: 180, ouest: 270,
};
// Fahrtrichtung, für die sie da ist (Grad)
const FAHRT = { northbound: 0, eastbound: 90, southbound: 180, westbound: 270 };
const winkel = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** Was der Name über die Straßenseite sagt: 'eigene', 'gegen', 'widerspruch' oder null. kurs = Fahrtrichtung in Grad */
export function seiteAusName(s, kurs) {
  // Straße, aber nicht der Ort („Frankfurt Ost“); „Richtung Ost“ meint die Fahrtrichtung, nicht die Seite
  const text = [s.name, s.extra, (s.addr || '').split(', ')[0]].join(' ').toLowerCase().replace(/richtung\s+[\wäöüß]+/g, ' ');
  const eigeneSeite = kurs + (LINKSVERKEHR.has(s.cc) ? -90 : 90);
  const treffer = new Set();
  (text.match(/[a-zäöüß]+/g) || []).forEach((w) => {
    const d = Object.hasOwn(SEITE, w) ? winkel(SEITE[w], eigeneSeite) : Object.hasOwn(FAHRT, w) ? winkel(FAHRT[w], kurs) : null;
    if (d !== null) treffer.add(d <= 65 ? 'eigene' : d >= 115 ? 'gegen' : 'quer');
  });
  if (treffer.size > 1) return 'widerspruch';
  const [t] = treffer;
  return !t || t === 'quer' ? null : t;
}

function hatHausnummer(s) {
  const strasse = (s.addr || '').split(', ')[0].trim();
  return s.cc === 'DE' && HAUSNUMMER.test(strasse) && !STRASSENNUMMER.test(strasse);
}

/**
 * Ergebnis: 'frei' (aus beiden Richtungen erreichbar), 'eigene', 'gegen', 'fremd' (an einer anderen Autobahn) oder 'unklar'.
 * stelle: Ergebnis von strecke.naechste()
 */
export function fahrtrichtung(s, stelle, strecke) {
  const text = [s.name, s.extra, s.addr].join(' ');
  if (BEIDE.test(text)) return 'frei';
  const eigene = LINKSVERKEHR.has(s.cc) ? 'links' : 'rechts';
  const lage = stelle.abstandKm < MITTE_KM ? null : stelle.seite === eigene ? 'eigene' : 'gegen';
  if (!RAST.test(text) && !(LINKSVERKEHR.has(s.cc) && RAST_GB.test(text))) {
    // Kein Hinweis im Text: nur verdächtig, wenn sie direkt an der Autobahn liegt
    if (!stelle.autobahn || stelle.abstandKm > NAHE_KM) return 'frei';
    const seite = seiteAusName(s, strecke.kurs(stelle.km, 3)), hausnummer = hatHausnummer(s);
    if (hausnummer && !seite) return 'frei';
    // „Uttrichshausen West“ ohne Straße ist eine Raststätte: weiter wie mit Hinweis. Sonst zählt nur die Lage.
    if (hausnummer || !seite) return lage === 'eigene' ? 'frei' : 'unklar';
  }
  if (stelle.abstandKm > FREMD_KM) return 'fremd';
  if (!stelle.autobahn || stelle.abstandKm > RAST_MAX_KM) return 'unklar';
  const name = seiteAusName(s, strecke.kurs(stelle.km, 3));
  if (name === 'widerspruch') return 'unklar';
  if (!lage) return name === 'gegen' ? 'gegen' : 'unklar';
  return !name || name === lage ? lage : 'unklar';
}
