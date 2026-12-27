// Raststätten der Gegenfahrbahn erkennen.
// Signal 1: Die berechnete Route folgt der eigenen Fahrbahn, die eigene Raststätte liegt also rechts davon
//           (Großbritannien und Irland: links).
// Signal 2: Der Name. „Ost“ liegt östlich der Autobahn, dort fährt man nach Norden; „Nord“ bei der Fahrt nach Westen.
// Koordinaten und Namen sind einzeln nicht verlässlich genug (siehe docs/gespann-lader-pro.md). Widersprechen sie sich,
// ist das Ergebnis „unklar“. Solche Stationen werden mitgeplant, aber immer mit „Fahrtrichtung prüfen“.

const LINKSVERKEHR = new Set(['GB', 'IE']);
// Nur von der Autobahn aus erreichbar
const RAST = /raststätte|rastanlage|rastplatz|raststation|autobahntankstelle|tank ?(&|und) ?rast|\bT ?& ?R\b|\bBAB\b|\bBAB ?\d|fahrt\w*richtung|\baire d|verzorgingsplaats|\bvzp\b|rustplaats|area di servizio|[áa]rea de (servicio|descanso)|\bmop\b|motorvejsstation|rasteplads|rasteplass|rastställe|service area/i;
const RAST_GB = /\bservices\b/i;
// Aus beiden Richtungen erreichbar: Autohöfe, Gewerbegebiete und alles, was an einer Anschlussstelle liegt
const BEIDE = /autohof|rastpark|truck ?stop|gewerbe(gebiet|park)|industrie(gebiet|park|terrein)|bedrijven(terrein|park)|industrial (estate|park)|retail park|zone (artisanale|industrielle|commerciale|d.activit)|pol[íi]gono|aire de covoiturage|anschlussstelle|\bjunction\b|\bjct\b|\bj\d{1,2}[ab]?\b|\bexit \d|\bsortie \d|\bsalida \d|beide[rn]? (fahrt)?richtungen/i;
const ANSCHLUSS = /\bAS ?(\d|[A-ZÄÖÜ][a-zäöüß])/; // „AS Heilbronn“; Großschreibung zählt
const NUR_EINE = /\b(north|south|east|west)bound\b/i; // „M1 Southbound Jct 38“ liegt zwischen zwei Anschlussstellen
const NAHE_KM = 0.2;      // so nah an der Fahrbahn kann es auch ohne Hinweis im Text eine Raststätte sein
const MITTE_KM = 0.02;    // näher dran sagt die Seite nichts aus (Koordinate liegt auf der Fahrbahn)
const RAST_MAX_KM = 0.6;  // weiter weg gehört die Raststätte wohl zu einer anderen Autobahn
const FREMD_KM = 1.5;     // noch weiter weg ganz sicher
// Straßenadresse: normale Station im Ort oder Gewerbegebiet
const NUMMER_VORN = /^\d+\s?(bis|ter|[a-z])?,?\s+/i;
const HAUSNUMMER = /[\s,]\d+\s?[a-z]?(\s?[-–/+]\s?\d+\s?[a-z]?)?$|[\s,]s[/.]n\.?$/i;
const PRAEPOSITION = /^(am|an|im|in|auf|zum|zur|unter|hinter|beim)\s/i;
const STRASSE = new RegExp([
  '(straße|strasse|str\\.?|weg|platz|allee|ring|damm|gasse|chaussee|straat|laan|plein|dijk|steenweg|gatan|vägen|väg|vej|gade|veien|vei|gate|tie|katu|utca|út)$',
  '\\s(road|rd|street|st|lane|ln|way|drive|avenue|ave)$',
  '^(rue|avenue|av\\.?|boulevard|bd|route|rte|chemin|chem\\.|place|allée|impasse|quai|promenade|chaussée|chau\\.|zac|zi|za|via|viale|corso|piazza|calle|cl|c/|avda\\.?|avenida|paseo|carretera|ctra\\.?|rua|estrada|ul\\.)\\s',
].join('|'), 'i');
// Spricht trotz Adresse für eine Raststätte: „Autobahn A7“, „Rijksweg A59“, „Restoroute 3“, „D1 - 89 km“
const AN_AUTOBAHN = /(^|[\s(])([am] ?\d{1,3}|ap-\d+|d\d{1,2} - .*km)(?=$|[\s,).])|^auto(bahn|route|strad[ae]|v[ií]a|pista)\b|rest\w*route|pihenő|počivališ|odmorišt/i;
const HIMMEL = '(nord|süd|ost|west|nordost|nordwest|südost|südwest|noord|zuid|oost|sud|est|ouest)';
const NAME_ENDET = new RegExp('(^|[\\s(-])' + HIMMEL + '\\)?$', 'i');
const STRASSE_NENNT = new RegExp('[\\s-]' + HIMMEL + '(\\s\\d+\\s?[a-z]?)?$', 'i');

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
  // Straße, aber nicht der Ort („Frankfurt Ost“); „Richtung Ost“ meint die Fahrtrichtung, „Aldi Nord“ den Laden
  const text = [s.name, s.extra, (s.addr || '').split(', ')[0]].join(' ').toLowerCase().replace(/(richtung|aldi)\s+[\wäöüß]+/g, ' ');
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

/** Teile der Adresse ohne den Ort am Ende */
function adressteile(s) {
  const teile = (s.addr || '').split(', ').map((x) => x.replace(/[\s,-]+$/, '').trim());
  return teile.length > 1 ? teile.slice(0, -1) : teile;
}
function hatStrasse(s) {
  const teile = adressteile(s);
  if (AN_AUTOBAHN.test(s.name || '') || teile.some((x) => AN_AUTOBAHN.test(x))) return false;
  // „Brzezimierz 15, 55-216 Brzezimierz“: Dorf mit Nummer, so heißen auch Rastplätze
  const dorf = (x) => !!s.city && x.replace(/\s\d+\s?\w?$/, '').toLowerCase() === s.city.toLowerCase();
  return teile.some((x) => PRAEPOSITION.test(x) || STRASSE.test(x.replace(NUMMER_VORN, '')) || (HAUSNUMMER.test(x) && !dorf(x)));
}
/** Heißt die Station trotz Straßenadresse wie eine Raststätte? „Brokenlande Ost“ ja, „Porsche Frankfurt West“ in Frankfurt nein */
function heisstNachSeite(s) {
  const strasse = adressteile(s)[0], name = (s.name || '').trim();
  if (STRASSE_NENNT.test(strasse) && !PRAEPOSITION.test(strasse)) return true;
  const davor = name.replace(NAME_ENDET, '').trim().toLowerCase();
  return NAME_ENDET.test(name) && !/aldi$/.test(davor) && !(s.city && davor.endsWith(s.city.toLowerCase().split(/ am | an | im /)[0]));
}

/**
 * Ergebnis: 'beide' (aus beiden Richtungen erreichbar), 'eigene', 'gegen', 'fremd' (an einer anderen Autobahn) oder 'unklar'.
 * stelle: Ergebnis von strecke.naechste()
 */
export function fahrtrichtung(s, stelle, strecke) {
  const text = [s.name, s.extra, s.addr].join(' ');
  if ((BEIDE.test(text) || ANSCHLUSS.test(text)) && !NUR_EINE.test(text)) return 'beide';
  const eigene = LINKSVERKEHR.has(s.cc) ? 'links' : 'rechts';
  const lage = stelle.abstandKm < MITTE_KM ? null : stelle.seite === eigene ? 'eigene' : 'gegen';
  // „Rasthof“ heißen auch Autohöfe mit normaler Adresse („Thörey - Rasthof“)
  const rasthof = /rasthof/i.test(text) && !hatStrasse(s);
  if (!RAST.test(text) && !rasthof && !(LINKSVERKEHR.has(s.cc) && RAST_GB.test(text))) {
    // Kein Hinweis im Text: nur verdächtig, wenn sie direkt an der Autobahn liegt
    if (!stelle.autobahn || stelle.abstandKm > NAHE_KM) return 'beide';
    const strasse = hatStrasse(s), seite = seiteAusName(s, strecke.kurs(stelle.km, 3));
    if (strasse && !heisstNachSeite(s)) return 'beide';
    // „Uttrichshausen West“ ohne Straße ist eine Raststätte: weiter wie mit Hinweis. Sonst zählt nur die Lage.
    if (strasse || !seite) return lage === 'eigene' ? 'beide' : 'unklar';
  }
  if (stelle.abstandKm > FREMD_KM) return 'fremd';
  if (!stelle.autobahn || stelle.abstandKm > RAST_MAX_KM) return 'unklar';
  const name = seiteAusName(s, strecke.kurs(stelle.km, 3));
  if (name === 'widerspruch') return 'unklar';
  if (!lage) return name === 'gegen' ? 'gegen' : 'unklar';
  return !name || name === lage ? lage : 'unklar';
}
