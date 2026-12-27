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
  assert.equal(pruefe(rast('Test Services, Junction 12', 0.1, { cc: 'GB' })), 'beide');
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
  assert.equal(pruefe(rast('Autohof Testberg', -0.15)), 'beide');
  assert.equal(pruefe(station(150, 'ja', { rechts: -0.8 })), 'beide');
  assert.equal(pruefe(station(150, 'ja', { rechts: -0.1, addr: 'Testberg, 12345 Ort' })), 'unklar'); // direkt an der Autobahn, falsche Seite, kein Hinweis
});

test('Autohöfe und Gewerbegebiete auf der falschen Seite: immer von beiden Seiten erreichbar', () => {
  const links = (addr, mehr = {}) => pruefe(station(150, 'ja', { rechts: -0.1, name: '', addr, city: addr.split(' ').pop(), ...mehr }));
  [
    'Behringer Straße 63, 29646 Bispingen', 'Otto-Hahn-Straße 1 - 5, 34253 Lohfelden', 'Hermann-Scheer-Str., 34266 Niestetal',
    'Am Hülserhof, 40472 Düsseldorf', 'Im Heidegrund Süd 3, 06721 Osterfeld', 'Gewerbegebiet Ost, 12345 Ort',
  ].forEach((a) => assert.equal(links(a), 'beide', a));
  assert.equal(links('Testberg, 12345 Ort', { name: 'Euro Rastpark Testberg' }), 'beide');
  assert.equal(links('Testberg, 12345 Ort', { extra: 'BAB 6 - AS Heilbronn' }), 'beide'); // Anschlussstelle
  assert.equal(links('Stockäcker 4, 36275 Kirchheim', { name: 'ALDI Nord' }), 'beide');
  assert.equal(links('Wilhelm-Fay-Str. 27, 65936 Frankfurt', { name: 'Porsche Frankfurt West' }), 'beide');
  [['FR', '28 Av. des Auréats'], ['NL', '2 Olympiastraat, 4462 GG Goes'], ['NO', '1, Bogstadveien, 0350 Oslo'], ['ES', 'Calle Río Ebro, 1, 03348 Granja']]
    .forEach(([cc, a]) => assert.equal(links(a, { cc }), 'beide', a));
});

test('Gewerbegebiet auf der falschen Seite wird als Stopp geplant', () => {
  const p = planen(gerade(270), [station(150, 'ja', { rechts: -0.1, name: '', addr: 'Industriestr., 12345 Ort' })]);
  assert.equal(p.status, 'ok');
  assert.equal(p.stopps[0].station.fahrtrichtung, 'beide');
});

test('Adresse, die doch zur Raststätte gehört, bleibt unklar', () => {
  const links = (addr, mehr = {}) => pruefe(station(150, 'ja', { rechts: -0.1, name: '', addr, city: addr.split(' ').pop(), ...mehr }));
  assert.equal(links('Autobahn A7, 36148 Uttrichshausen'), 'unklar');
  assert.equal(links('An der A 7, 36148 Uttrichshausen'), 'unklar');
  assert.equal(links('Apothekerholz 3, 24623 Großenaspe', { name: 'Brokenlande Ost' }), 'unklar');
  assert.equal(links('Restoroute 3, 1470 Lully', { cc: 'CH' }), 'unklar');
  assert.equal(links('Rijksweg A59, 4793 RZ Fijnaart', { cc: 'NL' }), 'unklar');
  assert.equal(links('Brzezimierz 15, 55-216 Brzezimierz', { cc: 'PL' }), 'unklar');
  assert.equal(links('M1 Southbound Jct 38, WF4 4LQ Wakefield', { cc: 'GB', rechts: 0.1 }), 'gegen');
});

test('Ort mit Himmelsrichtung ohne Straße zählt als Raststätte', () => {
  assert.equal(pruefe(station(150, 'ja', { rechts: -0.1, name: '', addr: 'Großenmoor West, 36151 Burghaun' })), 'gegen');
  assert.equal(pruefe(station(150, 'ja', { rechts: 0.1, name: '', addr: 'Großenmoor Ost, 36151 Burghaun' })), 'eigene');
  assert.equal(pruefe(station(150, 'ja', { rechts: 0.1, name: '', addr: 'Großenmoor West, 36151 Burghaun' })), 'unklar');
});

test('Raststätte an einer anderen Straße: weit weg fremd, sonst unklar', () => {
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 2)), 'fremd');
  assert.equal(pruefe(rast('Raststätte Testberg Ost', 1)), 'unklar');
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
  const fremd = rast('Raststätte Fernab Ost', 2);
  assert.deepEqual(planen(gerade(270), [fremd, station(140, 'nein')]).stopps[0].alternativen, []);
  const p = planen(gerade(270), [gegen, unklar, station(140, 'nein')]);
  assert.equal(p.stopps[0].station.name, 'km 140');
  assert.deepEqual(p.stopps[0].alternativen.map((a) => a.name), ['Raststätte Zweifel West']);
  assert.ok(p.stopps[0].alternativen[0].hinweise.some((h) => h.typ === 'fahrtrichtung'));
});
