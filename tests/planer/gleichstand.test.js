// Farben, Preise und Filter des Planers müssen genau zu app.js passen. Der Test führt die Originalfunktionen aus app.js
// mit den echten Stationsdaten aus und vergleicht jede Station. Schlägt er an, wurde nur eine der beiden Fassungen geändert.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baueStationen } from '../../supabase/functions/_shared/planer/stationen.js';
import { effStatus, statusOf, bestPrice, erlaubt } from '../../supabase/functions/_shared/planer/regeln.js';
import { LAND_QUELLE, SRC_QUELLE } from '../../supabase/functions/_shared/planer/quellen.js';
import { eingaben } from './hilfe.js';

const lies = (pfad) => readFileSync(new URL('../../' + pfad, import.meta.url), 'utf8');
const json = (pfad) => JSON.parse(lies(pfad));
const app = lies('app.js');

/** Funktion oder Konstante aus app.js als Text: Block bis zur schließenden Klammer, sonst bis zum Strichpunkt am Zeilenende */
function ausApp(name) {
  const m = new RegExp(`^  (?:function ${name}\\(|const ${name} ?=).*$`, 'm').exec(app);
  assert.ok(m, `${name} fehlt in app.js: Regeln in _shared/planer prüfen und diesen Test anpassen`);
  if (/\{\s*(\/\/.*)?$/.test(m[0])) return app.slice(m.index, app.indexOf('\n  }', m.index) + 4);
  if (/[;}]\s*(\/\/.*)?$/.test(m[0])) return m[0];
  return m[0] + app.slice(m.index + m[0].length).split(/(?<=;)\s*(?:\/\/.*)?\n/, 1)[0];
}
const TEILE = ['norm', 'KX', 'dist', 'keyOf', 'cellOf', 'decodeCountry', 'applyPkwOk', 'isTruckOnly', 'goodKey', 'applyAfir', 'nearestSite', 'siteFor',
  'nRatings', 'korrigiert', 'stimmen', 'applyKorrekturen', 'statusOf', 'opTrailer', 'truckPkw', 'applyOpInfo', 'effStatus', 'isGood', 'applyStats', 'bestPrice', 'passes'];
const original = new Function(`
  let sites = [], places = [], placesIn = new Set(), axes = {}, STAND = {}, PSTAND = '', AFIR_STAND = '', RANG_OK = false, route = null;
  let ratedSites = new Set(), lastStats = null, F = {};
  const grid = new Map(), siteByKey = new Map(), AS = new Set(), hidden = () => new Set(['ungeeignet']), atPlaceholder = () => {}, refreshAll = () => {};
  ${TEILE.map(ausApp).join('\n')}
  return { sites, decodeCountry, applyPkwOk, applyOpInfo, applyAfir, applyKorrekturen, applyStats, effStatus, statusOf, bestPrice, passes, dist, stelle: (f, r) => { F = f; RANG_OK = r; } };
`)();

const FARBEN = ['ja', 'rangieren', 'eng', 'nein', 'ungeeignet'];
const daten = {
  laender: { DE: json('data/DE/sites.json'), NL: json('data/NL/sites.json'), BE: json('data/BE/sites.json') },
  entfernt: json('data/DE/removed.json'), lkwAusnahmen: json('data/DE/lkw-ausnahmen.json'),
  betreiberAngaben: json('data/DE/betreiber-angaben.json'), zusatz: json('data/DE/zusatz.json'), afir: json('data/DE/afir.json'),
  korrekturen: json('data/bewertungs-korrekturen.json'),
};
// Erfundene Bewertungen: jede 7. Station, alle Farben und Gleichstände, manche unter einem leicht verschobenen Schlüssel
const bewertungen = daten.laender.DE.sites.filter((_, i) => i % 7 === 0).map((r, i) => {
  const lat = r[0] + (i % 5 === 0 ? 0.0004 : 0), z = { site_key: `DE-${lat.toFixed(4)}_${r[1].toFixed(4)}`, lat, lon: r[1] };
  FARBEN.forEach((f, k) => { z['n_' + f] = (i >> k) & 1; });
  return z;
});
// Korrigierte Standorte mit alten Bewertungen, jeder zweite auch mit einer neuen
daten.korrekturen.sites.forEach((x, i) => {
  const z = { site_key: x.key, lat: x.lat, lon: x.lon, n_ja: 2, n_rangieren: 0, n_eng: 0, n_nein: 0, n_ungeeignet: 0 };
  if (i % 2) z.neu = { ja: 0, rangieren: 1, eng: 0, nein: 0, ungeeignet: 0 };
  bewertungen.push(z);
});
const neu = baueStationen(daten, bewertungen);

// wie boot() in app.js
const entfernt = new Set(daten.entfernt.sites.map((x) => x.key));
Object.entries(daten.laender).forEach(([cc, d]) => original.decodeCountry(cc, d, entfernt));
const z = json('data/DE/zusatz.json'), de = original.sites.filter((s) => s.cc === 'DE');
z.sites = z.sites.filter((r) => !((z.meta || [])[r[2]] || {}).betreiber?.some((b) => de.some((s) => original.dist(r[0], r[1], s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(b))));
original.decodeCountry('DE', { places: [], ...z }, entfernt);
original.sites.forEach((x) => { if (x.zusatz && x.zusatz.hinweis && !x.opInfo) x.opInfo = { hinweis: x.zusatz.hinweis }; });
original.applyPkwOk(daten.lkwAusnahmen);
original.applyOpInfo(daten.betreiberAngaben);
original.applyAfir(daten.afir);
original.applyKorrekturen(daten.korrekturen);
original.applyStats(bewertungen);

test('Gleiche Stationen, gleiche Farben wie app.js', () => {
  assert.equal(neu.length, original.sites.length);
  assert.ok(neu.length > 10000);
  neu.forEach((s, i) => {
    const o = original.sites[i];
    assert.equal(s.key, o.key);
    assert.equal(statusOf(s), original.statusOf(o), s.key);
    assert.equal(effStatus(s), original.effStatus(o), s.key);
  });
  FARBEN.forEach((f) => assert.ok(neu.some((s) => effStatus(s) === f), f + ' kommt vor'));
});

test('Gleiche Preise und gleicher Filter wie app.js', () => {
  for (const tarife of [{ adac: true, motion: false, enbwm: false }, { adac: false, motion: true, enbwm: true }]) {
    for (const maxPreis of [null, 0.5, 0.62]) for (const rangierenOk of [false, true]) for (const preisUnbekanntAus of [false, true]) {
      const e = eingaben({ tarife, maxPreis, rangierenOk, preisUnbekanntAus });
      original.stelle({ ...tarife, minKw: e.minKw, maxPrice: maxPreis, hideUnknown: preisUnbekanntAus, hideTruck: true }, rangierenOk);
      neu.forEach((s, i) => {
        const o = original.sites[i];
        assert.equal(bestPrice(s, tarife), original.bestPrice(o), s.key);
        assert.equal(erlaubt(s, e), s.ccs && original.passes(o), s.key); // der Planer verlangt zusätzlich CCS
      });
    }
  }
});

test('Ohne Bewertungen werden keine Stationen gebaut', () => {
  assert.throws(() => baueStationen(daten, null));
  assert.throws(() => baueStationen(daten, undefined));
});

test('Jedes Land hat eine Quellenangabe', () => {
  json('data/countries.json').forEach((l) => assert.ok(LAND_QUELLE[l.code] || SRC_QUELLE[l.src], l.code));
});

test('Griechenland, Balkan und Irland: jede Quelle einer Station ist dem Planer bekannt', () => {
  for (const cc of ['GR', 'RO', 'BG', 'HR', 'SI', 'RS', 'BA', 'ME', 'MK', 'AL', 'XK', 'IE']) {
    new Set(json('data/' + cc + '/sites.json').sites.map((r) => r[14])).forEach((q) => assert.ok(SRC_QUELLE[q], cc + ': ' + q));
  }
});
