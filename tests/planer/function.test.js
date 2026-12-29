// Der ganze Ablauf der Edge Function ohne Netz: alle Gegenstellen sind nachgebaut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { macheHandler } from '../../supabase/functions/route-planen/handler.js';
import { gerade, station } from './hilfe.js';

const U = { supabaseUrl: 'https://db.test', oeffentlicherSchluessel: 'sb_publishable_x', geheimerSchluessel: 'sb_secret_x', orsSchluessel: 'ors-geheim', datenBasis: 'https://web.test/' };
const g = gerade(270);
const s = station(150, null), schwarz = station(170, null);
const zeile = (x) => [x.lat, x.lon, 0, x.name, x.addr, '', 300, 4, 17, '', '', 0.5, []];
const DATEIEN = {
  'data/countries.json': [{ code: 'DE', file: 'data/DE/sites.json' }, { code: 'FR', file: 'data/FR/sites.json', src: 'irve' }],
  'data/DE/sites.json': { stand: '2026-12-08', ops: ['Test'], sites: [zeile(s), zeile(schwarz)] },
  'data/DE/removed.json': { sites: [] }, 'data/DE/lkw-ausnahmen.json': { sites: [] }, 'data/DE/betreiber-angaben.json': { sites: [] },
  'data/DE/zusatz.json': { ops: [], sites: [] }, 'data/DE/afir.json': { src: [], s: {} },
  'data/bewertungs-korrekturen.json': { sites: [] },
};
const ORS = { features: [{ geometry: { coordinates: g.punkte }, properties: { summary: { distance: 270000 }, extras: { waycategory: { values: [[0, 270, 1]] }, waytype: { values: [[0, 270, 1]] }, countryinfo: { values: [[0, 270, 74]] } } } }] };
const leer = { n_ja: 0, n_rangieren: 0, n_eng: 0, n_nein: 0, n_ungeeignet: 0 };
const STATS = [{ site_key: s.key, lat: s.lat, lon: s.lon, ...leer, n_ja: 2 }]
  .concat(Array.from({ length: 1200 }, (_, i) => ({ site_key: 'BE-1.0000_' + i + '.0000', lat: 1, lon: i, ...leer, n_ja: 1 })))
  .concat([{ site_key: schwarz.key, lat: schwarz.lat, lon: schwarz.lon, ...leer, n_ungeeignet: 1 }]); // erst auf der zweiten Seite

function aufbau({ konto = 200, freigabe = 'ok', stats = STATS, zuViel = 0, zwischenSeiten = null, einzeln = null, dateien = DATEIEN, seite = 1000 } = {}) {
  const rufe = [];
  const fetch = async (url, init = {}) => {
    rufe.push({ url, init });
    if (url === 'https://db.test/auth/v1/user') return Response.json({ id: 'konto-1' }, { status: konto });
    if (url.includes('/rpc/site_stats')) {
      const nach = new URL(url).searchParams.get('site_key');
      if (nach && zwischenSeiten) stats = zwischenSeiten(stats);
      const rest = [...stats].sort((a, b) => (a.site_key < b.site_key ? -1 : 1)).filter((x) => !nach || x.site_key > nach.replace('gt.', ''));
      return Response.json(rest.slice(0, seite), { headers: zuViel === null ? {} : { 'content-range': `0-x/${rest.length + zuViel}` } });
    }
    if (url.includes('/rpc/site_ratings')) return einzeln ? Response.json(einzeln) : new Response('', { status: 500 });
    if (url.includes('/rpc/routen_freigabe')) return freigabe ? Response.json(freigabe) : new Response('', { status: 404 });
    if (url.startsWith('https://api.heigit.org/')) return Response.json(ORS);
    const d = dateien[url.replace('https://web.test/', '')];
    return d ? Response.json(d) : new Response('', { status: 404 });
  };
  const handler = macheHandler({ umgebung: U, fetch });
  const frage = (koerper = {}, kopf = { authorization: 'Bearer abc' }) => handler(new Request('https://db.test/functions/v1/route-planen', {
    method: 'POST', headers: { ...kopf, origin: 'https://gespann-lader.de' },
    body: JSON.stringify({ start: { lat: 48, lon: 10 }, ziel: { lat: 50, lon: 10 }, kapazitaetKwh: 75, verbrauch: { wert: 35, einheit: 'kwh100' }, ...koerper }),
  }));
  return { frage, handler, ors: () => rufe.filter((r) => r.url.includes('heigit')).length, rufe };
}

test('Plan von Anfang bis Ende: ein Routenaufruf, Schwarz auch von der zweiten Seite erkannt', async () => {
  const a = aufbau(), r = await a.frage(), p = await r.json();
  assert.equal(r.status, 200);
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.stopps.map((x) => x.station.key), [s.key]);
  assert.ok(!JSON.stringify(p).includes(schwarz.key));
  assert.equal(a.ors(), 1);
  assert.ok(!a.rufe.some((x) => x.url.includes('/FR/'))); // nur Länder entlang der Route
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://gespann-lader.de');
  assert.ok(!JSON.stringify(p).includes('geheim'));
});

test('Korrektur schlägt ältere Bewertungen, neuere zählen wieder, ohne Einzelbewertungen kein Plan', async () => {
  const x = { lat: s.lat, lon: s.lon, betreiber: 'test', status: 'eng', ab: '2026-12-29' };
  const dateien = { ...DATEIEN, 'data/bewertungs-korrekturen.json': { sites: [x] } };
  const mit = (last_at) => STATS.map((z) => (z.site_key === s.key ? { ...z, last_at } : z));
  const alt = aufbau({ dateien, stats: mit('2026-11-22T10:00:00+00:00') }), a = (await (await alt.frage()).json()).stopps[0].station;
  assert.deepEqual([a.status, a.statusQuelle, a.vonNutzernBewertet], ['eng', 'geprueft', false]);
  assert.ok(!alt.rufe.some((r) => r.url.includes('site_ratings'))); // keine neueren Bewertungen: kein zusätzlicher Abruf
  const einzeln = [{ status: 'ja', updated_at: '2026-12-30T08:00:00+00:00' }, { status: 'nein', updated_at: '2026-11-22T10:00:00+00:00' }];
  const b = (await (await aufbau({ dateien, einzeln, stats: mit('2026-12-30T08:00:00+00:00') }).frage()).json()).stopps[0].station;
  assert.deepEqual([b.status, b.statusQuelle, b.hinweise.some((h) => h.typ === 'einzeln')], ['ja', 'nutzer', true]);
  assert.equal((await aufbau({ dateien, stats: mit('2026-12-30T08:00:00+00:00') }).frage()).status, 503);
});

test('Stationsdaten werden gemerkt, Bewertungen immer frisch geholt', async () => {
  const a = aufbau();
  await a.frage(); await a.frage();
  assert.equal(a.rufe.filter((x) => x.url.endsWith('data/DE/sites.json')).length, 1);
  assert.equal(a.rufe.filter((x) => x.url.includes('site_stats')).length, 4);
});

test('Ohne vollständige Bewertungen kein Plan und kein Routenaufruf', async () => {
  for (const zuViel of [5, null]) { // Datenbank meldet mehr Zeilen, als sie liefert, oder gar keine Zahl
    const a = aufbau({ zuViel });
    assert.equal((await a.frage()).status, 503);
    assert.equal(a.ors(), 0);
  }
});

test('Wird beim Laden eine Bewertung gelöscht, bleibt Schwarz trotzdem erkannt', async () => {
  // Genau die Zeile, die als Nächstes kommt, ist schwarz; davor verschwindet eine schon gelesene
  const sortiert = [...STATS].sort((a, b) => (a.site_key < b.site_key ? -1 : 1)), seite = sortiert.findIndex((x) => x.site_key === schwarz.key);
  const a = aufbau({ seite, zwischenSeiten: (alt) => alt.filter((x) => x !== sortiert[0]) });
  const r = await a.frage(), text = await r.text();
  assert.equal(r.status, 200);
  assert.ok(a.rufe.filter((x) => x.url.includes('site_stats')).length > 1);
  assert.ok(!text.includes(schwarz.key));
});

test('Anmeldung, Eingaben und Limit werden vor dem Routenaufruf geprüft', async () => {
  const faelle = [
    [aufbau(), {}, {}, 401, 'anmelden'],
    [aufbau({ konto: 401 }), {}, undefined, 401, 'anmelden'],
    [aufbau(), { ankunftSoc: 5 }, undefined, 400, 'eingabe'],
    [aufbau({ freigabe: 'konto' }), {}, undefined, 429, 'limit-konto'],
    [aufbau({ freigabe: 'gesamt' }), {}, undefined, 429, 'limit-gesamt'],
    [aufbau({ freigabe: null }), {}, undefined, 503, 'nicht-erreichbar'], // Zähler fehlt: keine Abfrage
  ];
  for (const [a, koerper, kopf, http, code] of faelle) {
    const r = await a.frage(koerper, kopf);
    assert.equal(r.status, http);
    assert.equal((await r.json()).fehler.code, code);
    assert.equal(a.ors(), 0);
  }
});

test('Fehlt eine Datendatei, gibt es keinen halben Plan', async () => {
  const { 'data/DE/betreiber-angaben.json': _, ...rest } = DATEIEN;
  assert.equal((await aufbau({ dateien: rest }).frage()).status, 503);
});

test('Fremde Herkunft bekommt keine Freigabe, GET wird abgelehnt', async () => {
  const { handler } = aufbau();
  const o = await handler(new Request('https://db.test/x', { method: 'OPTIONS', headers: { origin: 'https://boese.example' } }));
  assert.equal(o.headers.get('access-control-allow-origin'), null);
  assert.equal((await handler(new Request('https://db.test/x'))).status, 405);
});
