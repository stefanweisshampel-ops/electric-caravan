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
const { zahl, alsAnfrage, ansicht, gesperrt, tausche, rechne, routenLinks } = new Function(rein + '\nreturn { zahl, alsAnfrage, ansicht, gesperrt, tausche, rechne, routenLinks };')();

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

const orte = (p) => p.stopps.map((s) => s.station.name);
test('Nachrechnen in der App ergibt dieselben Ladestände wie der Server', () => {
  const p = planen(gerade(500), [station(130, 'ja'), station(150, 'eng'), station(270, 'ja', { rechts: 2 }), station(400, 'ja')]);
  const n = rechne(p.rechnung, p.stopps);
  assert.ok(p.stopps.length >= 3);
  n.stopps.forEach((s, i) => { assert.ok(Math.abs(s.ankunftSoc - p.stopps[i].ankunftSoc) <= 0.1); assert.ok(Math.abs(s.etappeKm - p.stopps[i].etappeKm) <= 0.1); });
  assert.ok(Math.abs(n.ziel.ankunftSoc - p.ziel.ankunftSoc) <= 0.1);
});

test('Alternative übernehmen: nur dieser Stopp wechselt, Ladestände stimmen, zurück geht auch', () => {
  const p = planen(gerade(290), [station(150, 'ja'), station(160, 'eng')]);
  assert.deepEqual(orte(p), ['km 150']);
  const n = tausche(p, null, 0, p.stopps[0].alternativen[0].key);
  assert.deepEqual(orte(n), ['km 160']);
  assert.ok(n.stopps[0].ankunftSoc < p.stopps[0].ankunftSoc && n.ziel.ankunftSoc > p.ziel.ankunftSoc);
  assert.equal(n.luecke, null);
  assert.deepEqual(orte(p), ['km 150']); // der alte Plan bleibt unverändert
  const z = tausche(n, null, 0, n.stopps[0].alternativen[0].key);
  assert.deepEqual(orte(z), ['km 150']);
  assert.equal(z.ziel.ankunftSoc, p.ziel.ankunftSoc);
});

test('Reicht der Akku nach dem Tausch nicht bis zum nächsten Stopp, kommt die Folge vom Server', () => {
  const p = planen(gerade(420), [station(120, 'eng'), station(185, 'ja'), station(250, 'nein'), station(325, 'ja')]);
  const i = p.stopps.findIndex((s) => s.station.name === 'km 185'), a = p.stopps[i].alternativen.find((x) => x.name === 'km 120');
  assert.ok(a, JSON.stringify(orte(p)));
  const n = tausche(p, null, i, a.key);
  assert.equal(n.stopps[i].station.name, 'km 120');
  assert.ok(orte(n).includes('km 250'), orte(n).join());
  assert.ok(n.ziel && n.stopps.every((s) => s.ankunftSoc >= 9.9));
});

test('Nach dem Tausch bleibt vom übrigen Plan so viel wie möglich stehen', () => {
  const s = (key, km) => ({ key, verbrauchKm: km, zufahrtKm: 0 }), st = (key, km, alternativen = []) => ({ station: s(key, km), ladenBis: 80, alternativen });
  // Reichweite: 200 km ab Start, dann 154 km. Von b (138) reicht es nicht bis c (317), aber über x (264) wieder bis d (406).
  const plan = { rechnung: { vollKm: 220, zielVerbrauchKm: 508, startSoc: 100, ankunftSoc: 10 }, luecke: null, ziel: {}, weitere: [s('x', 264), s('y', 365)],
    stopps: [st('a', 176, [{ ...s('b', 138), ladenBis: 80, folge: [{ key: 'x', ladenBis: 80 }, { key: 'y', ladenBis: 80 }], luecke: null }]), st('c', 317), st('d', 406)] };
  assert.deepEqual(tausche(plan, null, 0, 'b').stopps.map((x) => x.station.key), ['b', 'x', 'd']);
});

test('Lücke bleibt nach dem Tausch gemeldet; alte Pläne ohne Rechenwerte bieten keinen Tausch an', () => {
  const p = planen(gerade(600), [station(150, 'ja'), station(160, 'eng')]);
  assert.ok(p.luecke);
  const a = p.stopps[0].alternativen[0], n = tausche(p, null, 0, a.key);
  assert.ok(n.luecke && !n.ziel && n.status === 'luecke');
  assert.deepEqual(orte(n), ['km 150', 'km 160']); // danach geht es noch so weit wie möglich
  assert.equal(tausche({ ...p, rechnung: undefined }, null, 0, a.key), null);
});

test('Zufällige Strecken: Jeder angebotene Tausch ergibt einen fahrbaren Plan, auch mehrere nacheinander', () => {
  let z = 7, getauscht = 0;
  const wuerfel = () => (z = (z * 16807) % 2147483647) / 2147483647, farben = ['ja', 'rangieren', 'eng', 'nein', null];
  for (let r = 0; r < 60; r++) {
    const km = 300 + Math.round(wuerfel() * 700), st = [];
    for (let k = 20; k < km; k += 8 + Math.round(wuerfel() * 40)) st.push(station(k, farben[Math.floor(wuerfel() * 5)], { rechts: 0.3 + wuerfel() * 2 }));
    let p = planen(gerade(km), st, { rangierenOk: true });
    for (let n = 0; n < 6 && p.stopps.length; n++) {
      const i = Math.floor(wuerfel() * p.stopps.length), alt = p.stopps[i].alternativen;
      for (const a of alt.filter(() => n === 0)) assert.ok(tausche(p, null, i, a.key), 'Vorschlag des Servers muss gehen');
      const neu = alt.length && tausche(p, null, i, alt[Math.floor(wuerfel() * alt.length)].key);
      if (!neu) continue;
      getauscht++;
      assert.ok(neu.ziel || neu.luecke);
      assert.ok(neu.stopps.every((s, j) => s.ankunftSoc >= 9.9 && (!j || s.station.km > neu.stopps[j - 1].station.km)));
      assert.equal(new Set(neu.stopps.map((s) => s.station.key)).size, neu.stopps.length);
      p = neu;
    }
  }
  assert.ok(getauscht > 100, String(getauscht));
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

test('Rechenwerte kommen ungerundet genug an: Eine knapp passende Alternative bleibt wählbar', () => {
  const route = gerade(4.496 * 2), plan = planen(route, [station(4.496, 'ja')], { kapazitaetKwh: 10.008, verbrauch: { wert: 200, einheit: 'kwh100' }, startSoc: 100, ankunftSoc: 10 });
  assert.ok(Math.abs(plan.rechnung.vollKm - 10.008 / 200 * 100) < 1e-4, String(plan.rechnung.vollKm));
  plan.stopps.forEach((s) => assert.ok(Math.abs(s.station.verbrauchKm - s.station.km) < 0.01));
});

test('Ganze Route für Google Maps: Start, alle Stopps in Reihenfolge, Ziel – je Link höchstens 9 Zwischenziele', () => {
  const linie = [[10, 48], [10.5, 49], [11, 50]], stopp = (i) => ({ station: { lat: 48 + i / 100, lon: 10 + i / 100 } });
  const lies = (t) => { const q = new URL(t.url).searchParams; return [q.get('origin'), ...(q.get('waypoints') ? q.get('waypoints').split('|') : []), q.get('destination')]; };
  const eins = routenLinks(linie, [stopp(1), stopp(2)]);
  assert.equal(eins.length, 1);
  assert.deepEqual(lies(eins[0]), ['48.00000,10.00000', '48.01000,10.01000', '48.02000,10.02000', '50.00000,11.00000']);
  assert.equal(new URL(routenLinks(linie, [])[0].url).searchParams.get('waypoints'), null);
  assert.equal(routenLinks([], [stopp(1)]).length, 0);
  for (let n = 0; n <= 25; n++) {
    const teile = routenLinks(linie, Array.from({ length: n }, (_, i) => stopp(i + 1))), punkte = teile.map(lies);
    assert.equal(teile.length, Math.max(1, Math.ceil((n + 1) / 10)), 'Stopps: ' + n);
    punkte.forEach((p) => assert.ok(p.length <= 11 && p.length >= 2));
    punkte.slice(1).forEach((p, i) => assert.equal(p[0], punkte[i][punkte[i].length - 1])); // Teil beginnt, wo der vorige endet
    assert.equal(punkte.reduce((s, p) => s + p.length - 1, 0), n + 1); // jede Etappe genau einmal
    teile.forEach((t) => assert.ok(t.url.length <= 2048));
  }
});
