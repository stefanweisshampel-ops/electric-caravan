// Routendienste hinter einer gemeinsamen Schnittstelle, damit der Anbieter austauschbar bleibt (Ausweich: Geoapify).
//
// Ein Routendienst ist ein Objekt { name, quelle, route(start, ziel) }. route() liefert genau einen Vorschlag:
//   { punkte: [[lon, lat], …],         Linie auf der tatsächlichen Fahrbahn
//     km,                              Länge der Route
//     autobahn: [[von, bis], …],       Abschnitte (Index in punkte) auf Autobahnen
//     faehre:   [[von, bis], …],       Abschnitte auf Fähre oder Autozug
//     laender:  [[von, bis, ['DE']]] } Länderkürzel je Abschnitt, [] = Land ohne eigene Daten
// Fahrzeiten werden bewusst nicht weitergegeben.

export const ORS_BASIS = 'https://api.heigit.org/openrouteservice';

export class RoutenFehler extends Error {
  /** code: 'keine-route' | 'limit' | 'zugang' | 'nicht-erreichbar' | 'antwort' */
  constructor(code) { super('Routendienst: ' + code); this.name = 'RoutenFehler'; this.code = code; }
}

// Länder-IDs von openrouteservice (docs/technical-details/country-list), soweit es dafür Stationsdaten gibt, plus Österreich
const ORS_LAND = {
  11: ['AT'], 17: ['BE'], 30: ['BG'], 49: ['HR'], 52: ['CZ'], 53: ['DK'], 63: ['EE'], 69: ['FI'], 70: ['FR'], 74: ['DE'],
  75: ['DE', 'BE'], 78: ['GR'], 88: ['HU'], 94: ['IE'], 97: ['IT'], 110: ['LV'], 116: ['LT'], 117: ['LU'], 141: ['NL', 'BE'],
  148: ['NO'], 159: ['PL'], 160: ['PT'], 162: ['RO'], 179: ['SK'], 180: ['SI'], 187: ['ES'], 192: ['SE'], 193: ['CH'],
  200: ['NL'], 213: ['GB'],
  2: ['AL'], 23: ['BA'], 106: ['XK'], 118: ['MK'], 132: ['ME'], 175: ['RS'],
};

/** Antwort von openrouteservice (GeoJSON) in die gemeinsame Form bringen */
export function ausOrs(antwort) {
  const f = antwort && antwort.features && antwort.features[0];
  const punkte = f && f.geometry && f.geometry.coordinates;
  const x = (f && f.properties && f.properties.extras) || {};
  const m = f && f.properties && f.properties.summary && f.properties.summary.distance;
  const art = x.waytype || x.waytypes, klasse = x.waycategory, land = x.countryinfo;
  // Ohne diese Angaben ließen sich Gegenfahrbahn, Fähren und Österreich nicht erkennen: dann lieber kein Plan
  if (!Array.isArray(punkte) || punkte.length < 2 || !(m > 0) || !art || !klasse || !land) throw new RoutenFehler('antwort');
  const autobahn = klasse.values.filter((w) => w[2] & 1).map((w) => [w[0], w[1]]);
  const faehre = art.values.filter((w) => w[2] === 9).concat(klasse.values.filter((w) => w[2] & 8)).map((w) => [w[0], w[1]]);
  return {
    punkte: punkte.map((p) => [p[0], p[1]]),
    km: m / 1000, autobahn, faehre,
    laender: land.values.map((w) => [w[0], w[1], ORS_LAND[w[2]] || []]),
  };
}

export function openrouteservice({ schluessel, fetch, basis = ORS_BASIS, timeoutMs = 20000 }) {
  return {
    name: 'openrouteservice',
    quelle: '© openrouteservice by HeiGIT | Data from OpenStreetMap',
    async route(start, ziel) {
      let r;
      try {
        r = await fetch(basis + '/v2/directions/driving-car/geojson', {
          method: 'POST',
          headers: { Authorization: schluessel, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            coordinates: [[start.lon, start.lat], [ziel.lon, ziel.lat]],
            extra_info: ['waycategory', 'waytype', 'countryinfo'],
            instructions: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch { throw new RoutenFehler('nicht-erreichbar'); }
      if (r.status === 429) throw new RoutenFehler('limit');
      if (r.status === 401 || r.status === 403) throw new RoutenFehler('zugang'); // falscher Schlüssel oder Tageskontingent
      if (r.status === 400 || r.status === 404) throw new RoutenFehler('keine-route');
      if (!r.ok) throw new RoutenFehler('nicht-erreichbar');
      let antwort;
      try { antwort = await r.json(); } catch { throw new RoutenFehler('antwort'); }
      return ausOrs(antwort);
    },
  };
}
