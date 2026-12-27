import test from 'node:test';
import assert from 'node:assert/strict';
import { Strecke } from '../../supabase/functions/_shared/planer/strecke.js';
import { fahrtrichtung, seiteAusName } from '../../supabase/functions/_shared/planer/fahrtrichtung.js';
import { gerade, station, planen } from './hilfe.js';

const strecke = new Strecke(gerade(270));
const pruefe = (s, str = strecke) => fahrtrichtung(s, str.naechste(s.lat, s.lon, 3), str);
const rast = (name, rechts, mehr = {}) => station(150, 'ja', { name, rechts, ...mehr });

test('Fahrt nach Norden: Ost ist die eigene Seite, West die Gegenseite', () => {
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 0.1)), 'eigene');
  assert.equal(pruefe(rast('Raststätte Testberg West', -0.1)), 'gegen');
});

test('Fahrt nach Süden: umgekehrt', () => {
  const r = gerade(270);
  r.punkte.reverse();
  const sued = new Strecke(r);
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 0.1), sued), 'gegen');
  assert.equal(pruefe(rast('Raststätte Testberg West', -0.1), sued), 'eigene');
});

test('Linksverkehr in Großbritannien: eigene Seite links', () => {
  assert.equal(pruefe(rast('Test Services Northbound', -0.1, { cc: 'GB' })), 'eigene');
  assert.equal(pruefe(rast('Test Services Southbound', 0.1, { cc: 'GB' })), 'gegen');
  assert.equal(pruefe(rast('Test Services, Junction 12', 0.1, { cc: 'GB' })), 'frei');
});

test('Name und Lage widersprechen sich: unklar', () => {
  assert.equal(pruefe(rast('Raststätte Testberg West', 0.1)), 'unklar');
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 0.1, { extra: 'Rastanlage Testberg West' })), 'unklar');
});

test('Ohne Himmelsrichtung entscheidet die Lage', () => {
  assert.equal(pruefe(rast('Rastplatz Testblick', 0.1)), 'eigene');
  assert.equal(pruefe(rast('Rastplatz Testblick', -0.1)), 'gegen');
  assert.equal(pruefe(rast('Rastplatz Testblick', 0.005)), 'unklar');
});

test('Autohöfe und Stationen abseits sind aus beiden Richtungen erreichbar', () => {
  assert.equal(pruefe(rast('Autohof Testberg', -0.15)), 'frei');
  assert.equal(pruefe(station(150, 'ja', { rechts: -0.8 })), 'frei');
  assert.equal(pruefe(station(150, 'ja', { rechts: -0.1 })), 'unklar'); // direkt an der Autobahn, falsche Seite, kein Hinweis
});

test('Raststätte an einer anderen Straße ist unklar', () => {
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 2)), 'unklar');
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 0.1), new Strecke(gerade(270, { autobahn: [] }))), 'unklar');
});

test('Name: quer zur Fahrt sagt nichts, Ort und „Richtung …“ zählen nicht', () => {
  assert.equal(seiteAusName({ name: 'Raststätte Nord', cc: 'DE' }, 0), null);
  assert.equal(seiteAusName({ name: 'Raststätte', addr: 'Allee 1, 60314 Frankfurt Ost', cc: 'DE' }, 0), null);
  assert.equal(seiteAusName({ name: 'Raststätte Süd, A4 Richtung Ost', cc: 'DE' }, 90), 'eigene');
  assert.equal(seiteAusName({ name: 'Raststätte Nord', cc: 'DE' }, 270), 'eigene');
  assert.equal(seiteAusName({ name: 'Raststätte Nord', cc: 'DE' }, 300), 'eigene');
});

test('Im Plan: Gegenseite nie, unklar nur als Alternative mit Hinweis', () => {
  const gegen = rast('Raststätte Testberg West', -0.1), unklar = station(160, 'ja', { name: 'Raststätte Zweifel West', rechts: 0.1 });
  assert.equal(planen(gerade(270), [gegen]).status, 'luecke');
  assert.equal(planen(gerade(270), [unklar]).status, 'luecke');
  const p = planen(gerade(270), [gegen, unklar, station(140, 'nein')]);
  assert.equal(p.stopps[0].station.name, 'km 140');
  assert.deepEqual(p.stopps[0].alternativen.map((a) => a.name), ['Raststätte Zweifel West']);
  assert.ok(p.stopps[0].alternativen[0].hinweise.some((h) => h.typ === 'fahrtrichtung'));
});
