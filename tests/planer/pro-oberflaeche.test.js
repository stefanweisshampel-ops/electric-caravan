// Reine Funktionen aus pro.js (Block <rein>) und die Sichtbarkeit von Pro: nur mit der Kennung der App.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pruefeEingaben } from '../../supabase/functions/_shared/planer/eingaben.js';
import { Strecke } from '../../supabase/functions/_shared/planer/strecke.js';
import { gerade, station, planen } from './hilfe.js';

const lies = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pro = lies('pro.js'), app = lies('app.js');
const rein = /\/\/ <rein>.*\n([\s\S]*?)\/\/ <\/rein>/.exec(pro)[1];
const { zahl, alsAnfrage, ansicht, gesperrt } = new Function(rein + '\nreturn { zahl, alsAnfrage, ansicht, gesperrt };')();

const FORM = { start: { name: 'A', lat: 48, lon: 10 }, ziel: { name: 'B', lat: 50, lon: 10 }, startSoc: '90', akku: '77,5', verbrauch: '35', einheit: 'kwh100', ankunftSoc: 15, maxAbstandKm: 5 };
const FILTER = { minKw: 150, maxPreis: 0.62, preisUnbekanntAus: true, rangierenOk: true, tarife: { adac: false, motion: true, enbwm: false } };

test('Zahlen mit Komma und Punkt, Unsinn und zu große Werte nicht', () => {
  assert.equal(zahl(' 1,8 ', 0.3, 7), 1.8);
  assert.equal(zahl('77.5', 10, 300), 77.5);
  ['', null, 'abc', '1.000,5', '-5', '301', '1e2'].forEach((x) => assert.equal(zahl(x, 10, 300), null, String(x)));
});

test('Formular und Kartenfilter ergeben eine Anfrage, die der Server annimmt', () => {
  const { anfrage } = alsAnfrage(FORM, FILTER), e = pruefeEingaben(anfrage);
  assert.equal(e.kapazitaetKwh, 77.5);
  assert.equal(e.startSoc, 90);
  assert.equal(e.ankunftSoc, 15);
  assert.equal(e.maxAbstandKm, 5);
  assert.equal(e.minKw, 150);
  assert.equal(e.maxPreis, 0.62);
  assert.equal(e.preisUnbekanntAus, true);
  assert.equal(e.rangierenOk, true);
  assert.deepEqual(e.tarife, FILTER.tarife);
  assert.ok(!JSON.stringify(anfrage).includes('name')); // Ortsnamen verlassen das Gerät nicht
  assert.ok(pruefeEingaben(alsAnfrage({ ...FORM, einheit: 'mikwh', verbrauch: '1,8' }, FILTER).anfrage).kwh100 > 34);
});

test('Fehlende oder unpassende Angaben werden benannt', () => {
  const faelle = { start: { start: null }, ziel: { ziel: null }, startSoc: { startSoc: '0' }, akku: { akku: '' }, verbrauch: { einheit: 'mikwh', verbrauch: '35' } };
  Object.entries(faelle).forEach(([feld, x]) => assert.equal(alsAnfrage({ ...FORM, ...x }, FILTER).fehlt, feld));
});

test('Angebot antippen: Stopps davor bleiben, die danach und das Ziel kommen aus dem Angebot', () => {
  const st = (k) => ({ station: { key: k }, ladenBis: 80 });
  const plan = { ziel: { ankunftSoc: 20 }, luecke: null, mehrLaden: null, stopps: [st('a'), { ...st('b'), angebote: [{ ladenBis: 90, folgestopps: [st('x')], ziel: { ankunftSoc: 33 } }] }, st('c'), st('d')] };
  const a = ansicht(plan, { stopp: 1, ladenBis: 90 });
  assert.deepEqual(a.stopps.map((s) => s.station.key), ['a', 'b', 'x']);
  assert.equal(a.stopps[1].ladenBis, 90);
  assert.equal(a.ziel.ankunftSoc, 33);
  assert.equal(plan.stopps[1].ladenBis, 80); // der Plan selbst bleibt unverändert
  assert.deepEqual(ansicht(plan, null).stopps.length, 4);
  assert.deepEqual(ansicht(plan, { stopp: 1, ladenBis: 100 }).stopps.length, 4); // Angebot gibt es nicht
});

test('Lücke bleibt sichtbar, bis mehr Laden sie wirklich schließt', () => {
  const plan = { ziel: null, luecke: { fehlendeKm: 12 }, stopps: [{ station: { key: 'a' }, angebote: [] }], mehrLaden: { stopps: [{ station: { key: 'a' }, ladenBis: 90 }], ziel: { ankunftSoc: 11 } } };
  assert.ok(ansicht(plan, null).luecke);
  assert.equal(ansicht(plan, 'mehr').luecke, null);
  assert.equal(ansicht({ ...plan, mehrLaden: null }, 'mehr').luecke.fehlendeKm, 12);
});

test('Gespeicherter Plan: inzwischen schwarze Stationen werden überall gefunden', () => {
  const plan = { stopps: [{ station: { key: 'a' }, alternativen: [{ key: 'b' }], angebote: [{ folgestopps: [{ station: { key: 'c' } }] }] }], mehrLaden: { stopps: [{ station: { key: 'd' } }] } };
  assert.deepEqual([...gesperrt(plan, (k) => (k === 'a' ? 'ja' : 'ungeeignet'))].sort(), ['b', 'c', 'd']);
});

test('Linie für die Karte: ausgedünnt, höchstens 60 m neben der Route, Anfang und Ende bleiben', () => {
  assert.equal(planen(gerade(270), [station(150, 'ja')]).route.linie.length, 2); // Gerade
  const punkte = Array.from({ length: 4000 }, (_, i) => [10 + Math.sin(i / 200) * 0.3, 48 + i / 1000]);
  const s = new Strecke({ punkte, km: 600, autobahn: [], faehre: [], laender: [] }), linie = s.linie();
  assert.ok(linie.length > 10 && linie.length < 800, String(linie.length));
  assert.deepEqual(linie[0], [10, 48]);
  const duenn = new Strecke({ punkte: linie, km: 600, autobahn: [], faehre: [], laender: [] });
  punkte.forEach(([lon, lat]) => assert.ok(duenn.naechste(lat, lon, 0.06), lon + ',' + lat));
});

test('Im Browser unsichtbar: app.js lädt pro.js nur mit der Kennung der App', () => {
  const muster = new RegExp(/if \(\/(.+)\/\.test\(navigator\.userAgent\)\) startPro\(\);/.exec(app)[1]);
  assert.ok(muster.test('Mozilla/5.0 (Linux; Android 17; Pixel 9) Chrome/143 Mobile Safari/537.36 GespannLaderApp/3.0 GespannLaderPro/1'));
  assert.ok(!muster.test('Mozilla/5.0 (Linux; Android 17; Pixel 9) Chrome/143 Mobile Safari/537.36 GespannLaderApp/3.0'));
  assert.equal(app.split('startPro()').length, 3); // Funktion und genau ein Aufruf
  ['index.html', 'en/index.html'].forEach((p) => assert.ok(!/pro\.(js|css)|Route planen|Plan a route/.test(lies(p)), p));
});
