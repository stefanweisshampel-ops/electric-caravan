// Reine Funktionen aus pro.js (Block <rein>), die Bewertungen in der Oberfläche und die Sichtbarkeit von Pro: nur mit der Kennung der App.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pruefeEingaben } from '../../supabase/functions/_shared/planer/eingaben.js';
import { Strecke } from '../../supabase/functions/_shared/planer/strecke.js';
import { gerade, station, planen } from './hilfe.js';

const lies = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pro = lies('pro.js'), app = lies('app.js');
const rein = /\/\/ <rein>.*\n([\s\S]*?)\/\/ <\/rein>/.exec(pro)[1];
const { zahl, alsAnfrage, ansicht, gesperrt, tausche, angebotene, rechne, routenLinks, aktuell } = new Function(rein + '\nreturn { zahl, alsAnfrage, ansicht, gesperrt, tausche, angebotene, rechne, routenLinks, aktuell };')();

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

const angeboten = (p, wahl, i) => angebotene(p, wahl, i).map(([a]) => a.name);

test('Nach „90 % laden“ haben auch die neu gerechneten Stopps Alternativen, die sich übernehmen lassen', () => {
  const p = planen(gerade(450), [station(140, 'ja'), station(150, 'ja'), station(305, 'eng'), station(315, 'ja')]);
  const wahl = { stopp: 0, ladenBis: 90 };
  assert.deepEqual(ansicht(p, wahl).stopps.map((s) => s.station.name), ['km 150', 'km 315']);
  assert.deepEqual(angeboten(p, wahl, 1), ['km 305']);
  assert.deepEqual(orte(tausche(p, wahl, 1, ansicht(p, wahl).stopps[1].alternativen[0].key)), ['km 150', 'km 305']);
  assert.equal(p.mehrLaden, null);
  assert.ok(!p.stopps[1] && !p.angebote); // der Plan selbst bleibt unverändert
  const alt = { ...p, auswege: undefined }; // Pläne von früher: wie bisher ohne Alternativen
  assert.deepEqual(angeboten(alt, wahl, 1), []);
});

test('„An mehreren Stopps mehr laden“: Stopps ohne eigene Alternativen bringen die Anzeige nicht zum Absturz', () => {
  const p = planen(gerade(620), [station(150, 'ja'), station(155, 'eng'), station(315, 'ja'), station(480, 'ja')]);
  assert.ok(p.luecke && p.mehrLaden);
  const stopps = ansicht(p, 'mehr').stopps;
  assert.ok(stopps.some((s) => !s.alternativen), 'der Fall aus der App: ein Folgestopp ohne Liste');
  stopps.forEach((s, i) => angebotene(p, 'mehr', i).forEach(([a, q]) => {
    assert.ok(q.ziel && q.stopps.every((x) => x.ankunftSoc >= 9.9), s.station.name + ' → ' + a.name);
  }));
});

test('Zufällig laden und tauschen: Jeder Stopp behält eine Alternative, bei Tesla auch eines anderen Anbieters', () => {
  let z = 11, stopps = 0, neue = 0;
  const wuerfel = () => (z = (z * 16807) % 2147483647) / 2147483647, farben = ['ja', 'rangieren', 'eng', 'nein', null];
  for (let r = 0; r < 60; r++) {
    const km = 300 + Math.round(wuerfel() * 800), st = [];
    for (let k = 20; k < km; k += 4 + Math.round(wuerfel() * 12)) st.push(station(k, farben[Math.floor(wuerfel() * 5)], { rechts: 0.3 + wuerfel() * 2, op: ['Tesla', 'Tesla Germany GmbH', 'A', 'B'][Math.floor(wuerfel() * 4)] }));
    let p = planen(gerade(km), st, { rangierenOk: true }), wahl = null;
    for (let n = 0; n < 8; n++) {
      const alle = ansicht(p, wahl).stopps.map((s, i) => {
        const liste = angebotene(p, wahl, i), ort = `Strecke ${r}, Schritt ${n}, ${s.station.name}`;
        assert.ok(liste.length, ort);
        if (/tesla/i.test(s.station.betreiber)) assert.ok(liste.some(([a]) => !/tesla/i.test(a.betreiber)), ort);
        stopps++;
        return liste;
      }).flat();
      alle.forEach(([, q]) => {
        assert.ok(q.ziel || q.luecke);
        assert.ok(q.stopps.every((s, j) => s.ankunftSoc >= 9.9 && (!j || s.station.km > q.stopps[j - 1].station.km)));
        assert.equal(new Set(q.stopps.map((s) => s.station.key)).size, q.stopps.length);
      });
      const angebote = p.stopps.flatMap((s, i) => (s.angebote || []).map((a) => ({ stopp: i, ladenBis: a.ladenBis }))).concat(p.mehrLaden ? ['mehr'] : []);
      if (!wahl && angebote.length && wuerfel() < 0.4) { wahl = angebote[Math.floor(wuerfel() * angebote.length)]; continue; }
      if (!alle.length) break;
      p = alle[Math.floor(wuerfel() * alle.length)][1]; wahl = null; neue++;
    }
  }
  assert.ok(stopps > 1000 && neue > 200, stopps + ' ' + neue);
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

test('Bewertung von jetzt: Status und Hinweise wie bei einem frisch gerechneten Plan, der gespeicherte bleibt', () => {
  const stationVon = (bew, mehr) => planen(gerade(290), [station(150, bew, mehr)]).stopps[0].station;
  const faelle = [[null, {}], ['ja1', {}], ['ja', {}], ['rangieren', {}], ['eng', {}], ['nein', {}],
    [null, { opInfo: { hinweis: '' } }], [null, { truck: true, pkwOk: {} }], [null, { h24: false, hours: 'Mo–Fr' }]];
  const alt = stationVon(null), kopie = JSON.stringify(alt);
  faelle.forEach(([bew, mehr]) => {
    const soll = stationVon(bew, mehr), ist = aktuell(stationVon(null, { h24: mehr.h24 !== false, hours: mehr.hours || '' }), { status: soll.status, quelle: soll.statusQuelle, einzeln: bew === 'ja1' });
    assert.equal(ist.status, soll.status);
    assert.deepEqual(ist.hinweise, soll.hinweise, bew + ' ' + JSON.stringify(mehr));
  });
  assert.equal(aktuell(alt, null), alt); // noch nichts geladen: Stand des Plans
  aktuell(alt, { status: 'ja', quelle: 'nutzer' });
  assert.equal(JSON.stringify(alt), kopie);
});

/** pro.js mit einem Ersatz für Seite, Karte und app.js ausführen. jetzt: Schlüssel → { status, quelle }, wie G.bewertung */
function oberflaeche(speicher, jetzt) {
  const elemente = new Map(), marken = [];
  let knopf = null, p = null;
  const element = () => {
    const horcher = {};
    return {
      innerHTML: '', style: {}, dataset: {}, scrollTop: 0, horcher, addEventListener: (art, f) => { horcher[art] = f; },
      querySelector: () => null, querySelectorAll: (s) => (s === '[data-neuplanen]' ? [hole(s)] : []), focus: () => {}, before: (el) => { knopf = el; }, setAttribute: () => {},
      remove() { marken.splice(marken.indexOf(this), 1); },
    };
  };
  const hole = (s) => elemente.get(s) || elemente.set(s, element()).get(s);
  const $ = (s) => (s === '#body .pro' ? (hole('#body').innerHTML.includes('class="pro"') ? {} : null) : hole(s));
  const store = (k, v) => (v === undefined ? (speicher[k] ? JSON.parse(speicher[k]) : null) : (speicher[k] = JSON.stringify(v)));
  const G = {
    L: (de) => de, esc: String, toast: () => {}, store, norm: String, fmtKm: (x) => x + ' km', fmtEur: (x) => x + ' €', DEC: String,
    COLORS: { ja: 'gruen', rangieren: 'tuerkis', eng: 'gelb', nein: 'rot', ungeeignet: 'schwarz', open: 'blau' },
    STATUS_TXT: { ja: 'Durchfahrt möglich', eng: 'Nur wenn wenig los', ungeeignet: 'Ungeeignet für Gespanne' }, dotHtml: () => '',
    navUrl: (s) => 'geo:' + s.lat, anmelden: (x) => { p = x; }, karte: () => ({ getSource: () => ({ setData: () => {} }) }),
    bewertung: (k) => jetzt[k] || null, geladen: () => true, laden: async () => {}, setSheet: () => {}, sheetSize: () => 'mid', fitBox: () => {},
    lazyPlaces: () => {}, autobahnZu: () => {}, renderList: () => p.zeige(), filter: () => FILTER, angemeldet: () => false, loginStand: () => 'aus',
    CFG: { supabaseUrl: 'https://test' }, zugang: async () => 'token', bewertungenNeu: () => {},
  };
  const maplibregl = { Marker: function ({ element: el }) { return { setLngLat() { return this; }, addTo() { marken.push(el); return el; } }; } };
  new Function('window', 'document', 'localStorage', 'maplibregl', pro)({ GL_PRO: G }, { querySelector: $, createElement: element }, { removeItem: (k) => delete speicher[k] }, maplibregl);
  return {
    bewertungen: () => p.bewertungen(), zeige: () => p.zeige(),
    oeffne() { knopf.horcher.click(); hole('#pletzter').horcher.click(); }, // Planer öffnen, letzten Plan antippen
    liste: () => hole('#body').innerHTML,
    verdecke: () => { hole('#body').innerHTML = 'Station'; }, // Detailansicht der Karte darüber
    /** Knopf im Formular oder Plan antippen; tue: Knopf in der Liste der Anbieter (data-tue …) */
    klick: (id) => hole(id).horcher.click(),
    tue: (dataset) => hole('#prangliste').horcher.click({ target: { closest: () => ({ dataset }) } }),
    oeffneForm: () => knopf.horcher.click(),
    ebenen: () => p.ebenen(),
    marken: () => marken.filter((m) => /^\d+$/.test(m.textContent)).map((m) => m.style.background),
    offline: () => JSON.parse(speicher['gl-pro-offline']).stopps[0].text,
  };
}

test('Nach Speichern, Löschen und Neustart zeigen Liste, Alternative, Marker und Offline-Liste die Bewertung von jetzt', () => {
  const plan = planen(gerade(290), [station(150, null), station(160, null)]);
  const stopp = plan.stopps[0].station, alt = plan.stopps[0].alternativen[0];
  const speicher = { 'gl-pro-plan': JSON.stringify({ zeit: Date.now(), start: 'A', ziel: 'B', startSoc: 100, plan }) };
  const nutzer = (status) => ({ status, quelle: 'nutzer' }), ohne = { status: 'unbewertet', quelle: null };
  const jetzt = { [stopp.key]: ohne, [alt.key]: ohne };
  const HINWEIS = 'Bewertung geändert – neu planen?';
  const zaehle = (text, was) => text.split(was).length - 1;

  const app = oberflaeche(speicher, jetzt);
  app.oeffne();
  assert.equal(zaehle(app.liste(), 'Noch nicht bewertet'), 2);
  assert.ok(!app.liste().includes(HINWEIS));

  // Speichern: app.js lädt neu und meldet es; die Liste wird beim Zurückkehren neu gezeichnet
  jetzt[stopp.key] = nutzer('ja'); jetzt[alt.key] = nutzer('eng');
  app.bewertungen();
  assert.deepEqual(app.marken(), ['gruen']);
  assert.match(app.offline(), /Bewertung geändert – neu planen\? · .*Durchfahrt möglich/);
  app.zeige();
  assert.ok(app.liste().includes('Durchfahrt möglich') && app.liste().includes('Nur wenn wenig los'));
  assert.ok(!app.liste().includes('Noch nicht bewertet') && !app.liste().includes('Unbewertet:'));
  assert.equal(zaehle(app.liste(), HINWEIS), 1); // nur am Stopp, nicht an der Alternative
  assert.deepEqual(JSON.parse(speicher['gl-pro-plan']).plan, JSON.parse(JSON.stringify(plan))); // Stopps und Plan bleiben

  // Neustart, Bewertungen noch nicht geladen: nichts springt auf den Stand des Plans zurück
  const neu = oberflaeche(speicher, {});
  neu.oeffne();
  assert.ok(neu.liste().includes('Durchfahrt möglich') && neu.liste().includes(HINWEIS));
  assert.deepEqual(neu.marken(), ['gruen']);
  assert.ok(neu.offline().includes('Durchfahrt möglich'));

  // Löschen: wieder wie beim Planen
  const spaeter = oberflaeche(speicher, jetzt);
  spaeter.oeffne();
  jetzt[stopp.key] = ohne; jetzt[alt.key] = ohne;
  spaeter.bewertungen(); spaeter.zeige();
  assert.equal(zaehle(spaeter.liste(), 'Noch nicht bewertet'), 2);
  assert.ok(!spaeter.liste().includes(HINWEIS) && !spaeter.offline().includes(HINWEIS));
  assert.deepEqual(spaeter.marken(), ['blau']);

  // Ungeeignet: gesperrt wie bisher
  jetzt[stopp.key] = nutzer('ungeeignet');
  spaeter.bewertungen(); spaeter.zeige();
  assert.ok(spaeter.liste().includes('Inzwischen als ungeeignet') && !spaeter.liste().includes('>Navigieren<') && !spaeter.liste().includes('pro-route'));
  assert.ok(!spaeter.liste().includes(HINWEIS));
  assert.match(spaeter.offline(), /^Inzwischen als ungeeignet gemeldet/);
});

test('Bevorzugte Anbieter: hinzufügen, sortieren, entfernen, speichern; Zurück schließt zuerst die Liste', () => {
  const speicher = {}, app = oberflaeche(speicher, {}), rang = () => JSON.parse(speicher['gl-pro-form']).anbieterRang;
  app.oeffneForm();
  assert.ok(app.liste().includes('Bevorzugte Anbieter') && app.liste().includes('Keine ausgewählt'));
  app.klick('#panbieter');
  assert.ok(app.liste().includes('Zählt, wenn mehrere Stopps gleich gut geeignet sind.'));
  assert.equal(app.ebenen().length, 2);
  ['fastned', 'enbw', 'tesla', 'lidl', 'aldi', 'shell', 'enbw'].forEach((id) => app.tue({ tue: 'dazu', id }));
  assert.deepEqual(rang(), ['fastned', 'enbw', 'tesla', 'lidl', 'aldi']); // höchstens fünf, keiner doppelt
  app.tue({ tue: 'hoch', i: '2' });
  assert.deepEqual(rang(), ['fastned', 'tesla', 'enbw', 'lidl', 'aldi']);
  app.tue({ tue: 'runter', i: '0' });
  assert.deepEqual(rang(), ['tesla', 'fastned', 'enbw', 'lidl', 'aldi']);
  app.tue({ tue: 'weg', i: '3' });
  assert.deepEqual(rang(), ['tesla', 'fastned', 'enbw', 'aldi']);
  app.ebenen()[0]();
  assert.ok(app.liste().includes('1. Tesla · 2. Fastned · 3. EnBW +1'));
  assert.equal(app.ebenen().length, 1);

  const neu = oberflaeche(speicher, {}); // Neustart
  neu.oeffneForm();
  assert.ok(neu.liste().includes('1. Tesla · 2. Fastned · 3. EnBW +1'));
});

test('Bevorzugte Anbieter geändert: Der Plan bleibt stehen, bietet „neu planen“ an und kennzeichnet nach seiner eigenen Liste', () => {
  const plan = planen(gerade(290), [station(150, 'ja', { op: 'Fastned' }), station(160, 'ja', { op: 'Tesla' })], { anbieterRang: ['fastned'] });
  assert.equal(plan.stopps[0].station.anbieter, 'fastned');
  const speichere = (jetzt, damals) => ({ 'gl-pro-form': JSON.stringify({ anbieterRang: jetzt }), 'gl-pro-plan': JSON.stringify({ zeit: 1, start: 'A', ziel: 'B', startSoc: 100, plan, ...damals }) });
  const zeige = (...x) => { const app = oberflaeche(speichere(...x), {}); app.oeffne(); return app.liste(); };
  const marken = (html) => html.split('pro-bevorzugt').length - 1;
  const gleich = zeige(['fastned'], { anbieterRang: ['fastned'] }), anders = zeige(['tesla', 'fastned'], { anbieterRang: ['fastned'] });
  assert.ok(!gleich.includes('data-neuplanen') && anders.includes('data-neuplanen'));
  assert.deepEqual([marken(gleich), marken(anders)], [1, 1]);
  assert.ok(anders.includes('km 150')); // derselbe Plan
  // Plan von früher ohne Liste
  assert.ok(!zeige([], {}).includes('data-neuplanen'));
  assert.equal(marken(zeige(['fastned'], {})), 0);
});

test('Wird eine Planung fertig, während der alte Plan offen oder verdeckt ist, steht danach der neue da', async () => {
  const plan = (km) => JSON.parse(JSON.stringify(planen(gerade(290), [station(km, 'ja')]))), echt = globalThis.fetch;
  try {
    for (const verdeckt of [false, true]) {
      const speicher = { 'gl-pro-form': JSON.stringify(FORM), 'gl-pro-plan': JSON.stringify({ zeit: 1, start: 'A', ziel: 'B', startSoc: 100, plan: plan(150) }) };
      let fertig;
      globalThis.fetch = () => new Promise((ja) => { fertig = () => ja({ ok: true, status: 200, json: async () => plan(160) }); });
      const app = oberflaeche(speicher, {});
      app.oeffne(); app.klick('[data-neuplanen]');
      await new Promise(setImmediate);
      app.klick('#pletzter');
      assert.ok(app.liste().includes('km 150') && !app.liste().includes('km 160'));
      if (verdeckt) app.verdecke();
      fertig();
      await new Promise(setImmediate);
      if (verdeckt) app.zeige();
      assert.ok(app.liste().includes('km 160') && !app.liste().includes('km 150'), 'verdeckt: ' + verdeckt);
    }
  } finally { globalThis.fetch = echt; }
});
