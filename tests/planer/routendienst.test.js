import test from 'node:test';
import assert from 'node:assert/strict';
import { ausOrs, openrouteservice, RoutenFehler } from '../../supabase/functions/_shared/planer/routendienst.js';

const extras = {
  waycategory: { values: [[0, 1, 0], [1, 3, 1], [3, 4, 3], [4, 5, 8]] },
  waytype: { values: [[0, 4, 1], [4, 5, 9]] },
  countryinfo: { values: [[0, 2, 74], [2, 4, 11], [4, 5, 115]] },
};
const antwort = (mehr = {}) => ({ features: [{ geometry: { coordinates: [[10, 50, 1], [10, 51], [10, 52], [10, 53], [10, 54], [10, 55]] }, properties: { summary: { distance: 555000, duration: 9 }, extras, ...mehr } }] });

test('Antwort von openrouteservice wird in die gemeinsame Form gebracht', () => {
  const r = ausOrs(antwort());
  assert.equal(r.km, 555);
  assert.deepEqual(r.punkte[0], [10, 50]);
  assert.deepEqual(r.autobahn, [[1, 3], [3, 4]]); // 3 = Autobahn mit Maut
  assert.deepEqual(r.faehre[0], [4, 5]);
  assert.deepEqual(r.laender.map((x) => x[2]), [['DE'], ['AT'], []]);
  assert.ok(!JSON.stringify(r).includes('duration'));
});

test('Fehlen Zusatzangaben, gibt es lieber keinen Plan', () => {
  ['waycategory', 'waytype', 'countryinfo'].forEach((k) => assert.throws(() => ausOrs(antwort({ extras: { ...extras, [k]: undefined } })), RoutenFehler));
  assert.throws(() => ausOrs({}), RoutenFehler);
});

test('Genau ein Aufruf, Schlüssel nur im Kopf, nur Koordinaten im Inhalt', async () => {
  const rufe = [];
  const d = openrouteservice({ schluessel: 'geheim', fetch: async (url, init) => { rufe.push({ url, init }); return Response.json(antwort()); } });
  await d.route({ lat: 50, lon: 10 }, { lat: 55, lon: 10 });
  assert.equal(rufe.length, 1);
  assert.equal(rufe[0].url, 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson');
  assert.equal(rufe[0].init.headers.Authorization, 'geheim');
  assert.ok(!rufe[0].init.body.includes('geheim'));
  assert.deepEqual(JSON.parse(rufe[0].init.body).coordinates, [[10, 50], [10, 55]]);
});

test('Fehler des Dienstes werden übersetzt', async () => {
  for (const [http, code] of [[429, 'limit'], [403, 'zugang'], [401, 'zugang'], [404, 'keine-route'], [400, 'keine-route'], [500, 'nicht-erreichbar']]) {
    const d = openrouteservice({ schluessel: 'x', fetch: async () => new Response('{}', { status: http }) });
    await assert.rejects(d.route({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }), (e) => e.code === code);
  }
});
