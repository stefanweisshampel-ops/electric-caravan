import test from 'node:test';
import assert from 'node:assert/strict';
import { gerade, station, planen, namen, typen } from './hilfe.js';

test('Ziel ohne Stopp erreichbar', () => {
  const p = planen(gerade(190), [station(120, 'ja')]);
  assert.equal(p.status, 'ok');
  assert.equal(p.stopps.length, 0);
  assert.equal(p.ziel.etappeKm, 190);
  assert.ok(p.ziel.ankunftSoc >= 10 && p.ziel.ankunftSoc < 12);
});

test('Ankunft nie unter dem gewünschten Ladestand', () => {
  for (const ankunftSoc of [10, 15, 20]) {
    const st = Array.from({ length: 70 }, (_, i) => station(10 + i * 10, 'ja'));
    const p = planen(gerade(700), st, { ankunftSoc });
    assert.equal(p.status, 'ok');
    [...p.stopps, p.ziel].forEach((s) => assert.ok(s.ankunftSoc >= ankunftSoc - 0.05, `${s.ankunftSoc} < ${ankunftSoc}`));
  }
});

test('Priorität: Durchfahrt vor Rangieren vor eng vor Abkoppeln vor unbewertet, auch wenn sie früher kommt', () => {
  const alle = [station(125, 'ja'), station(135, 'rangieren'), station(145, 'eng'), station(155, 'nein'), station(165, null)];
  const reihe = ['ja', 'rangieren', 'eng', 'nein', 'unbewertet'];
  for (let i = 0; i < alle.length; i++) {
    const p = planen(gerade(270), alle.slice(i));
    assert.equal(p.stopps[0].station.status, reihe[i]);
    assert.deepEqual(p.stopps[0].alternativen.map((a) => a.status), reihe.slice(i + 1, i + 3));
  }
});

test('Bei gleicher Farbe gewinnt die spätere Station', () => {
  assert.deepEqual(namen(planen(gerade(270), [station(130, 'ja'), station(170, 'ja'), station(150, 'ja')])), ['km 170']);
});

test('Suchfenster: vor 60 % der Etappe nur, wenn im Fenster nichts ist', () => {
  // 60 % von 193 km sind rund 116 km
  assert.deepEqual(namen(planen(gerade(240), [station(100, 'ja'), station(150, 'nein')])), ['km 150']);
  assert.deepEqual(namen(planen(gerade(240), [station(100, 'ja'), station(150, null)])), ['km 150']);
  assert.deepEqual(namen(planen(gerade(240), [station(100, 'ja')])), ['km 100']);
});

test('Gelb, Rot und Unbewertet tragen einen Hinweis', () => {
  const h = (f) => typen(planen(gerade(270), [station(150, f)]).stopps[0].station.hinweise);
  assert.deepEqual(h('ja'), []);
  assert.deepEqual(h('eng'), ['eng']);
  assert.deepEqual(h('nein'), ['abkoppeln']);
  assert.deepEqual(h(null), ['unbewertet']);
});

test('Schwarz kommt nirgends vor, auch nicht als Alternative oder statt einer Lücke', () => {
  const schwarz = station(150, 'ungeeignet', { opInfo: { hinweis: 'x' }, afir: { tag: 0.3, trailer: true, src: null } });
  const mit = planen(gerade(270), [schwarz, station(140, 'nein')]);
  assert.ok(!JSON.stringify(mit).includes(schwarz.key));
  const allein = planen(gerade(270), [schwarz]);
  assert.equal(allein.status, 'luecke');
  assert.ok(!JSON.stringify(allein).includes(schwarz.key));
});

test('Gleichstand der Bewertungen zählt vorsichtig: ja und ungeeignet ergibt Schwarz', () => {
  const s = station(150, 'ja');
  s.st.ungeeignet = 2;
  assert.equal(planen(gerade(270), [s]).status, 'luecke');
});

test('Unbewerteter Ersatz in der gewünschten Reihenfolge', () => {
  const lkw = { truck: true, pkwOk: { hinweis: 'x' } };
  const st = [station(125, null, { ...lkw, op: 'Lkw-Park' }), station(130, null, { op: 'Fastned Deutschland GmbH & Co. KG' }),
    station(135, null, { op: 'EnBW mobility+ AG und Co.KG' }), station(140, null, { op: 'Electra Germany GmbH' }),
    station(145, null, { op: 'IONITY GmbH' }), station(150, null, { op: 'Stadtwerke' })];
  const reihe = [];
  for (let i = 0; i < st.length; i++) reihe.push(planen(gerade(270), st.slice(i)).stopps[0].station);
  assert.deepEqual(reihe.map((s) => s.km), [125, 130, 135, 140, 145, 150]);
  // Lkw-Park mit Pkw-Freigabe: Türkis wie auf der Karte, aber als nicht bewertet erkennbar
  assert.equal(reihe[0].status, 'rangieren');
  assert.equal(reihe[0].vonNutzernBewertet, false);
  assert.deepEqual(typen(reihe[0].hinweise), ['abgeleitet']);
  reihe.slice(1).forEach((s) => assert.equal(s.status, 'unbewertet'));
});

test('Reine Lkw-Parks, Stationen ohne CCS, zu schwache und zu weit entfernte bleiben draußen', () => {
  const raus = [station(150, 'ja', { truck: true }), station(150, 'ja', { ccs: false }), station(150, 'ja', { kw: 50 }), station(150, 'ja', { rechts: 3.5 })];
  raus.forEach((s) => assert.equal(planen(gerade(270), [s]).status, 'luecke'));
  assert.equal(planen(gerade(270), [raus[3]], { maxAbstandKm: 5 }).status, 'ok');
  assert.equal(planen(gerade(270), [raus[2]], { minKw: 50 }).status, 'ok');
});

test('Preisgrenze: Grün immer, Türkis nur mit „Ich rangiere sicher“, andere nie darüber', () => {
  const teuer = (f) => [station(150, f, { padhoc: 0.79 })];
  const ok = (f, mehr) => planen(gerade(270), teuer(f), { maxPreis: 0.6, ...mehr }).status === 'ok';
  assert.deepEqual([ok('ja'), ok('rangieren'), ok('rangieren', { rangierenOk: true }), ok('eng'), ok('nein'), ok(null)], [true, false, true, false, false, false]);
  const ohnePreis = [station(150, 'eng')];
  assert.equal(planen(gerade(270), ohnePreis, { maxPreis: 0.6 }).status, 'ok');
  assert.equal(planen(gerade(270), ohnePreis, { maxPreis: 0.6, preisUnbekanntAus: true }).status, 'luecke');
});

test('Umweg zählt beim Verbrauch mit', () => {
  const p = planen(gerade(290), [station(150, 'ja', { rechts: 2 })]);
  // 2 km Luftlinie × 1,3 = 2,6 km je Weg
  assert.equal(p.stopps[0].umwegKm, 5.2);
  assert.equal(p.stopps[0].etappeKm, 152.6);
  assert.equal(p.ziel.etappeKm, 142.6);
  // Ohne Umweg läge die Station bei 192 km noch in der Reichweite von 192,9 km, mit Umweg nicht
  assert.equal(planen(gerade(270), [station(192, 'ja', { rechts: 0.03 })]).status, 'ok');
  assert.equal(planen(gerade(270), [station(192, 'ja', { rechts: 2 })]).status, 'luecke');
});

test('Ein Stopp, der keinen anderen erspart, entfällt', () => {
  // Grün bei 120 reicht bis 270, das Ziel ist bei 325: Rot bei 180 ist ohnehin nötig und genügt allein.
  const p = planen(gerade(325), [station(120, 'ja'), station(180, 'nein')]);
  assert.deepEqual(namen(p), ['km 180']);
  assert.deepEqual(p.stopps[0].alternativen.map((a) => a.name), ['km 120']);
});

test('Viele Stationen auf langer Strecke bleiben schnell planbar, auch mit Lücke am Ende', () => {
  const farben = ['ja', 'rangieren', 'eng', 'nein', null];
  const st = Array.from({ length: 2000 }, (_, i) => station(5 + i * 0.6, farben[(i * 7) % 5], { rechts: 0.3 + (i % 5) / 2 }));
  assert.equal(planen(gerade(1300), st).status, 'ok');
  assert.equal(planen(gerade(1600), st).status, 'luecke');
});

test('Lücke wird gemeldet, ohne Ziel vorzutäuschen', () => {
  const p = planen(gerade(600), [station(150, 'ja'), station(420, 'ja')]);
  assert.equal(p.status, 'luecke');
  assert.equal(p.ziel, null);
  assert.deepEqual(namen(p), ['km 150']);
  assert.equal(p.luecke.vonKm, 150);
  assert.equal(p.luecke.naechsteStationKm, 420);
  assert.ok(p.luecke.fehlendeKm > 100 && p.luecke.reichweiteBisKm < 300);
  assert.equal(p.mehrLaden, null);
});

test('Zu wenig Ladung beim Losfahren ist eine Lücke ab km 0', () => {
  const p = planen(gerade(200), [station(100, 'ja')], { startSoc: 10 });
  assert.equal(p.status, 'luecke');
  assert.equal(p.luecke.vonKm, 0);
  assert.equal(p.luecke.reichweiteBisKm, 0);
});

test('Angebot 90 %: schließt eine Lücke, Folgestopps neu gerechnet', () => {
  // 80 % reichen 150 km, 90 % rund 171 km
  const p = planen(gerade(450), [station(150, 'ja'), station(315, 'ja')]);
  assert.equal(p.status, 'luecke');
  const [a] = p.stopps[0].angebote;
  assert.equal(a.ladenBis, 90);
  assert.deepEqual(a.vorteile, ['schliesst-luecke']);
  assert.deepEqual(a.folgestopps.map((s) => s.station.km), [315]);
  assert.ok(a.folgestopps[0].ankunftSoc >= 10 && a.ziel.ankunftSoc >= 10);
  assert.equal(p.stopps[0].angebote.length, 1);
});

test('Angebot 100 %: spart einen Stopp', () => {
  const p = planen(gerade(335), [station(150, 'ja'), station(290, 'ja')]);
  assert.equal(p.status, 'ok');
  assert.equal(p.stopps.length, 2);
  const a = p.stopps[0].angebote;
  assert.deepEqual(a.map((x) => [x.ladenBis, x.vorteile, x.folgestopps.length]), [[100, ['spart-stopp'], 0]]);
});

test('Angebot 90 %: macht eine besser bewertete Station erreichbar', () => {
  const p = planen(gerade(430), [station(150, 'ja'), station(290, 'nein'), station(312, 'ja')]);
  const [a] = p.stopps[0].angebote;
  assert.equal(p.stopps[1].station.status, 'nein');
  assert.equal(a.ladenBis, 90);
  assert.deepEqual(a.vorteile, ['bessere-station']);
  assert.equal(a.folgestopps[0].station.status, 'ja');
});

test('Kein Angebot, wenn mehr Laden nichts bringt', () => {
  const p = planen(gerade(400), [station(150, 'ja'), station(290, 'ja')]);
  assert.deepEqual(p.stopps.map((s) => s.angebote), [[], []]);
});

test('Mehrere Lücken: mehr Laden an mehreren Stopps, je Stopp nur so viel wie nötig', () => {
  const p = planen(gerade(620), [station(150, 'ja'), station(315, 'ja'), station(480, 'ja')]);
  assert.equal(p.status, 'luecke');
  assert.deepEqual(p.mehrLaden.stopps.map((s) => [s.station.km, s.ladenBis]), [[150, 90], [315, 90], [480, 80]]);
  assert.ok(p.mehrLaden.ziel.ankunftSoc >= 10);
});

test('Gewählter Ladestand je Stopp wird übernommen', () => {
  const s = station(150, 'ja');
  const p = planen(gerade(335), [s, station(290, 'ja')], { ladenBisStopp: { [s.key]: 100 } });
  assert.deepEqual(p.stopps.map((x) => x.ladenBis), [100]);
  assert.equal(p.status, 'ok');
});

test('Fähre zählt nicht zum Verbrauch', () => {
  const p = planen(gerade(240, { faehre: [[100, 160]] }), []);
  assert.equal(p.status, 'ok');
  assert.equal(p.route.faehreKm, 60);
  assert.equal(p.ziel.etappeKm, 180);
  assert.ok(typen(p.hinweise).includes('faehre'));
});

test('Österreich: keine Stationen, aber „keine Daten“ mit Abschnitt', () => {
  const at = station(150, 'ja', { cc: 'AT' });
  const p = planen(gerade(270, { laender: [[0, 140, ['DE']], [140, 270, ['AT']]] }), [at]);
  assert.equal(p.status, 'luecke');
  assert.ok(!JSON.stringify(p).includes(at.key));
  const h = p.hinweise.find((x) => x.typ === 'keine-daten');
  assert.equal(h.land, 'AT');
  assert.deepEqual(h.abschnitte, [{ vonKm: 140, bisKm: 270 }]);
});

test('Ausgabe: Quellen vorhanden, keine Fahrzeiten', () => {
  const p = planen(gerade(270), [station(150, 'ja', { afir: { tag: 0.5, trailer: false, src: { label: 'EnBW', lic: 'CC BY 4.0, EnBW AG' } } })]);
  assert.equal(p.quellen[0], '© openrouteservice by HeiGIT | Data from OpenStreetMap');
  assert.ok(p.quellen.some((q) => q.includes('CC BY-SA 4.0')));
  assert.ok(p.quellen.some((q) => q.includes('Bundesnetzagentur') && q.includes('08.12.2026')));
  assert.ok(p.quellen.some((q) => q.includes('EnBW AG')));
  assert.ok(!/dauer|fahrzeit|duration|minuten/i.test(JSON.stringify(p)));
});

test('Knappe Reichweite: ein Stopp mit wenig Gewinn, der bis zum Ziel reicht, ist keine Lücke', () => {
  const p = planen(gerade(183), [station(44, 'ja', { rechts: 0.1 })], { kapazitaetKwh: 50, verbrauch: { wert: 25, einheit: 'kwh100' } });
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.stopps.map((s) => [s.station.name, s.ladenBis]), [['km 44', 80]]);
  assert.ok(p.ziel.ankunftSoc >= 10);
});

test('Belege zu Betreiberangabe und Pkw-Freigabe stehen an der Station und in den Quellen', () => {
  const p = planen(gerade(270), [station(150, null, { opInfo: { hinweis: 'x', quelle: 'Pressemitteilung Test', url: 'https://example.org/a', stand: 'intern' } })]);
  assert.deepEqual(p.stopps[0].station.belege, [{ text: 'Pressemitteilung Test', url: 'https://example.org/a' }]);
  assert.ok(p.quellen.includes('Betreiberangabe: Pressemitteilung Test'));
  assert.ok(!JSON.stringify(p).includes('intern'));
});

const op = (km, bew, betreiber) => station(km, bew, { op: betreiber });
const alt = (stationen) => planen(gerade(270), stationen).stopps[0].alternativen.map((a) => a.name);

test('Anbieter: Stopp und Alternativen zusammen höchstens zweimal derselbe, auch bei anderer Schreibweise', () => {
  const tesla = [op(170, 'ja', 'Tesla'), op(165, 'ja', 'Tesla Germany GmbH'), op(160, 'ja', 'TESLA France')];
  assert.deepEqual(alt([...tesla, op(130, 'nein', 'Aral pulse')]), ['km 165', 'km 130']);
  // Gilt auch, wenn der Stopp selbst ein anderer Anbieter ist
  assert.deepEqual(alt([op(175, 'ja', 'Aral pulse'), ...tesla, op(130, 'nein', 'Shell Recharge')]), ['km 170', 'km 165']);
  assert.deepEqual(alt([op(175, 'ja', 'EnBW'), op(170, 'ja', 'EnBW ODR AG'), op(165, 'ja', 'EnBW'), op(130, 'nein', 'Tesla')]), ['km 170', 'km 130']);
});

test('Anbieter: Gibt es keinen anderen, bleibt es bei zwei Alternativen desselben', () => {
  assert.deepEqual(alt([op(170, 'ja', 'Tesla'), op(165, 'ja', 'Tesla'), op(160, 'ja', 'Tesla'), op(155, null, 'Tesla')]), ['km 165', 'km 160']);
});

test('Zwei bewertete Alternativen: eine dritte, unbewertete kommt dazu und lässt sich übernehmen wie die anderen', () => {
  const drei = [op(170, 'ja', 'A'), op(165, 'ja', 'B'), op(160, 'eng', 'C')];
  const p = planen(gerade(270), [...drei, op(150, null, 'D'), op(155, null, 'E')]);
  assert.deepEqual(p.stopps[0].alternativen.map((a) => [a.name, a.status]), [['km 165', 'ja'], ['km 160', 'eng'], ['km 155', 'unbewertet']]);
  assert.deepEqual(p.stopps[0].alternativen[2].folge, []);
});

test('Keine dritte Alternative, wenn eine der beiden schon unbewertet ist, zu früh kommt oder einen Stopp mehr kostet', () => {
  assert.deepEqual(alt([op(170, 'ja', 'A'), op(165, 'ja', 'B'), op(160, null, 'C'), op(155, null, 'D')]), ['km 165', 'km 160']);
  // 60 % der Etappe sind rund 116 km
  assert.deepEqual(alt([op(170, 'ja', 'A'), op(165, 'ja', 'B'), op(160, 'eng', 'C'), op(100, null, 'D')]), ['km 165', 'km 160']);
  // Von km 120 aus reichen 154 km nicht bis zum Ziel bei 325, von den anderen schon
  const p = planen(gerade(325), [op(190, 'ja', 'A'), op(185, 'ja', 'B'), op(180, 'eng', 'C'), op(120, null, 'D')]);
  assert.deepEqual(p.stopps[0].alternativen.map((a) => a.name), ['km 185', 'km 180']);
});

test('Die dritte Alternative ist nie die dritte desselben Anbieters', () => {
  const st = [op(170, 'ja', 'Tesla'), op(165, 'ja', 'Tesla'), op(160, 'eng', 'C'), op(155, null, 'Tesla')];
  assert.deepEqual(alt(st), ['km 165', 'km 160']);
  assert.deepEqual(alt([...st, op(150, null, 'D')]), ['km 165', 'km 160', 'km 150']);
});
