// Bevorzugte Anbieter (anbieterRang) und günstige kleine Anbieter als Alternative
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anbieter, ANBIETER_KENNUNGEN } from '../../supabase/functions/_shared/planer/regeln.js';
import { EingabeFehler, MAX_RANG } from '../../supabase/functions/_shared/planer/eingaben.js';
import { gerade, station, planen, namen, eingaben } from './hilfe.js';

const pro = readFileSync(new URL('../../pro.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rein = /\/\/ <rein>.*\n([\s\S]*?)\/\/ <\/rein>/.exec(pro)[1];
const app = new Function(rein + '\nreturn { ANBIETER, MAX_RANG, rangSauber, rangVerschiebe, rangText, alsAnfrage };')();

const op = (km, bew, betreiber, mehr = {}) => station(km, bew, { op: betreiber, ...mehr });
const stopps = (km, st, ...rang) => namen(planen(gerade(km), st, { anbieterRang: rang }));
const alt = (st, mehr = {}, km = 270) => planen(gerade(km), st, mehr).stopps[0].alternativen.map((a) => a.name);
const UNKLAR = { name: 'Raststätte Zweifel West', rechts: 0.1 };

test('App und Server kennen dieselben Anbieter und gleich viele Plätze', () => {
  assert.deepEqual(app.ANBIETER.map((a) => a[0]).sort(), [...ANBIETER_KENNUNGEN].sort());
  app.ANBIETER.forEach(([id, name]) => assert.equal(anbieter({ op: name }), id, name));
  assert.equal(app.MAX_RANG, MAX_RANG);
});

test('Mehrere Namen derselben Marke ergeben dieselbe Kennung', () => {
  const faelle = { tesla: ['Tesla', 'Tesla Germany GmbH', 'TESLA France'], aral: ['Aral Pulse', 'BP Pulse'], enbw: ['EnBW mobility+ AG und Co.KG', 'EnBW ODR AG'], eon: ['E.ON Drive Public', 'Eon'] };
  Object.entries(faelle).forEach(([id, liste]) => liste.forEach((n) => assert.equal(anbieter({ op: n }), id, n)));
  assert.equal(anbieter({ op: ' Stadtwerke X ' }), 'stadtwerke x');
  assert.equal(anbieter({ op: '', key: 'DE-1_2' }), 'DE-1_2');
  assert.deepEqual(stopps(270, [op(150, 'ja', 'Tesla Germany GmbH'), op(170, 'ja', 'EnBW')], 'tesla'), ['km 150']);
});

test('Ungültige Ranglisten werden abgelehnt, fehlende ist leer', () => {
  assert.deepEqual(eingaben().anbieterRang, []);
  assert.deepEqual(eingaben({ anbieterRang: ['fastned', 'enbw'] }).anbieterRang, ['fastned', 'enbw']);
  [null, 'fastned', { 0: 'fastned' }, ['Fastned'], ['unbekannt'], [0], [null], [['enbw']], ['enbw', 'enbw'], ANBIETER_KENNUNGEN.slice(0, 6)]
    .forEach((x) => assert.throws(() => eingaben({ anbieterRang: x }), (e) => e instanceof EingabeFehler && e.feld === 'anbieterRang', JSON.stringify(x)));
});

test('Gleiche Bewertung: der höhere Platz gewinnt, ohne Liste die spätere Station', () => {
  const st = [op(140, 'ja', 'Fastned'), op(155, 'ja', 'EnBW'), op(170, 'ja', 'Aral pulse')];
  assert.deepEqual(stopps(270, st), ['km 170']);
  assert.deepEqual(stopps(270, st, 'enbw', 'fastned'), ['km 155']);
  assert.deepEqual(stopps(270, st, 'fastned', 'enbw'), ['km 140']);
  assert.deepEqual(stopps(270, st, 'lidl'), ['km 170']);
  assert.deepEqual(planen(gerade(270), st, { anbieterRang: [] }), planen(gerade(270), st));
});

test('Bessere Bewertung und sichere Fahrtrichtung gehen vor, Schwarz kommt nie', () => {
  assert.deepEqual(stopps(270, [op(170, 'rangieren', 'Fastned'), op(150, 'ja', 'EnBW')], 'fastned'), ['km 150']);
  assert.deepEqual(stopps(270, [op(170, null, 'Fastned'), op(150, 'nein', 'EnBW')], 'fastned'), ['km 150']);
  assert.deepEqual(stopps(270, [op(170, 'ja', 'Fastned', UNKLAR), op(150, 'ja', 'EnBW')], 'fastned'), ['km 150']);
  assert.ok(!JSON.stringify(planen(gerade(270), [op(170, 'ungeeignet', 'Fastned'), op(150, 'nein', 'EnBW')], { anbieterRang: ['fastned'] })).includes('km 170'));
});

test('Kein zusätzlicher Stopp und keine Lücke wegen der Liste; andere Stopps nutzen sie trotzdem', () => {
  // Von km 120 aus reicht es nicht bis zum Ziel bei 325, von 185 schon
  assert.deepEqual(stopps(325, [op(120, 'ja', 'Fastned'), op(185, 'ja', 'EnBW'), op(260, 'ja', 'EnBW')], 'fastned'), ['km 185']);
  const luecke = planen(gerade(325), [op(120, 'ja', 'Fastned'), op(185, 'ja', 'EnBW')], { anbieterRang: ['fastned'] });
  assert.deepEqual([luecke.status, namen(luecke)], ['ok', ['km 185']]);
  // Erster Stopp muss EnBW bleiben, am zweiten gilt die Liste
  const st = [op(120, 'ja', 'Fastned'), op(185, 'ja', 'EnBW'), op(310, 'ja', 'Fastned'), op(330, 'ja', 'EnBW')];
  assert.deepEqual(stopps(450, st), ['km 185', 'km 330']);
  assert.deepEqual(stopps(450, st, 'fastned'), ['km 185', 'km 310']);
});

test('Unbewertet: Lkw-Parks mit Pkw-Freigabe, dann die Liste, dann die feste Reihenfolge', () => {
  const st = [op(170, null, 'Fastned'), op(165, null, 'EnBW'), op(150, null, 'Lidl')];
  assert.deepEqual(stopps(270, st), ['km 170']);
  assert.deepEqual(stopps(270, st, 'lidl'), ['km 150']);
  assert.deepEqual(stopps(270, st, 'enbw', 'lidl'), ['km 165']);
  assert.deepEqual(stopps(270, [...st, op(140, null, 'Milence', { truck: true, pkwOk: {} })], 'lidl'), ['km 140']);
  assert.deepEqual(stopps(270, [op(170, null, 'Lidl', UNKLAR), op(150, null, 'EnBW')], 'lidl'), ['km 150']);
});

test('Preis, Leistung und Entfernung gelten auch für bevorzugte Anbieter', () => {
  const enbw = op(170, 'eng', 'EnBW', { padhoc: 0.4 }), st = (mehr) => [enbw, op(150, 'eng', 'Fastned', { padhoc: 0.5, ...mehr })];
  const p = (mehr, e) => namen(planen(gerade(270), st(mehr), { anbieterRang: ['fastned'], ...e }));
  assert.deepEqual(p({}, {}), ['km 150']);
  assert.deepEqual(p({}, { maxPreis: 0.45 }), ['km 170']);
  assert.deepEqual(p({ kw: 150 }, { minKw: 200 }), ['km 170']);
  assert.deepEqual(p({ rechts: 2 }, { maxAbstandKm: 1 }), ['km 170']);
});

test('Alternativen: bevorzugte zuerst, höchstens zwei je Anbieter, kein zusätzlicher Stopp', () => {
  const st = [op(175, 'ja', 'EnBW'), op(170, 'ja', 'Shell'), op(165, 'ja', 'Aral pulse'), op(150, 'ja', 'Fastned'), op(145, 'ja', 'Fastned'), op(140, 'ja', 'Fastned')];
  assert.deepEqual(alt(st), ['km 170', 'km 165']);
  assert.deepEqual(alt(st, { anbieterRang: ['fastned', 'shell'] }), ['km 145', 'km 170']); // Stopp ist schon Fastned
  assert.deepEqual(alt(st, { anbieterRang: ['enbw', 'fastned'] }), ['km 150', 'km 145']);
  // Fastned bei 120 hieße ein Stopp mehr
  assert.deepEqual(alt([op(190, 'ja', 'EnBW'), op(186, 'ja', 'Shell'), op(182, 'ja', 'Lidl'), op(120, 'ja', 'Fastned'), op(280, 'ja', 'EnBW')], { anbieterRang: ['enbw', 'fastned'] }, 325), ['km 186', 'km 182']);
});

const PREIS = (adhoc) => ({ price: { k: 'x', adhoc: [adhoc, adhoc] } });
test('Günstiger kleiner Anbieter rückt als Alternative vor teurere und solche ohne Preis, der Stopp bleibt', () => {
  const st = (klein, mehr = {}) => [op(175, 'ja', 'EnBW', PREIS(0.79)), op(170, 'ja', 'Shell', PREIS(0.79)), op(165, 'ja', 'Tesla'), op(150, 'ja', 'Stadtwerke X', { ...klein, ...mehr })];
  assert.deepEqual(alt(st({})), ['km 170', 'km 165']); // kein Preis bekannt
  assert.deepEqual(alt(st({ padhoc: 0.49 })), ['km 150', 'km 170']);
  assert.deepEqual(alt(st({ padhoc: 0.85 })), ['km 170', 'km 150']); // teurer als Shell, aber vor Tesla ohne Preis
  assert.equal(planen(gerade(270), st({ padhoc: 0.2 })).stopps[0].station.name, 'km 175');
  // Große Anbieter bekommen den Vorzug nicht
  assert.deepEqual(alt([...st({}), op(155, 'ja', 'Lidl', { padhoc: 0.3 })]), ['km 170', 'km 165']);
});

test('Günstig heißt: gegen die Preise mit den Tarifen des Nutzers', () => {
  const st = [op(175, 'ja', 'Shell'), op(170, 'ja', 'Aral pulse', { ...PREIS(0.79), adac: 0.57 }), op(165, 'ja', 'IONITY', { ...PREIS(0.75), motion: 0.49 }), op(160, 'ja', 'EnBW', { ...PREIS(0.79), enbwm: 0.46 }),
    op(150, 'ja', 'Stadtwerke X', { padhoc: 0.52 })];
  const mit = (adac, motion, enbwm) => alt(st, { tarife: { adac, motion, enbwm } });
  assert.deepEqual(mit(true, true, true), ['km 150', 'km 170']);
  const billig = [st[0], { ...st[1], adac: 0.5 }, st[2], st[4]];
  assert.deepEqual(alt(billig, { tarife: { adac: true } }), ['km 170', 'km 150']);
  assert.deepEqual(alt(billig, { tarife: { adac: false } }), ['km 150', 'km 170']);
  const nurIonity = [st[0], st[2], st[4]];
  assert.deepEqual(alt([...nurIonity, op(140, 'ja', 'EnBW')], { tarife: { motion: true } }), ['km 165', 'km 150']);
  assert.deepEqual(alt([...nurIonity, op(140, 'ja', 'EnBW')], { tarife: { motion: false } }), ['km 150', 'km 165']);
  assert.deepEqual(alt([st[0], st[3], st[4]], { tarife: { enbwm: true } }), ['km 160', 'km 150']);
  assert.deepEqual(alt([st[0], st[3], st[4]], { tarife: { enbwm: false } }), ['km 150', 'km 160']);
});

test('Günstiger Preis schlägt keine bessere Bewertung, kostet keinen Stopp und lässt Platz für die Rangliste', () => {
  const gross = [op(175, 'ja', 'EnBW'), op(170, 'ja', 'Shell'), op(165, 'ja', 'Tesla')], x = (km, bew, mehr) => op(km, bew, 'Stadtwerke X', { padhoc: 0.3, ...mehr });
  assert.deepEqual(alt([...gross, x(172, 'rangieren')]), ['km 170', 'km 165']);
  assert.deepEqual(alt([...gross, x(172, 'ja', UNKLAR)]), ['km 170', 'km 165']);
  assert.deepEqual(alt([op(190, 'ja', 'EnBW'), op(186, 'ja', 'Shell'), op(182, 'ja', 'Lidl'), x(120, 'ja'), op(280, 'ja', 'EnBW')], {}, 325), ['km 186', 'km 182']);
  const st = [...gross, x(150, 'ja'), op(145, 'ja', 'Stadtwerke Y', { padhoc: 0.35 }), op(140, 'ja', 'Lidl')];
  assert.deepEqual(alt(st, { anbieterRang: ['enbw', 'lidl'] }), ['km 150', 'km 140']);
});

test('Zufällige Strecken: Mit Rangliste nie mehr Stopps, keine Lücke mehr, nie schlechter bewertet oder öfter unklar', () => {
  let x = 7, genutzt = 0;
  const z = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648, w = (l) => l[Math.floor(z() * l.length)];
  const NOTE = { ja: 0, rangieren: 1, eng: 2, nein: 3, unbewertet: 5 };
  for (let t = 0; t < 400; t++) {
    const km = 200 + Math.floor(z() * 700), nach = new Map();
    for (let i = 0; i < km / 15; i++) {
      const s = op(Math.round(z() * km), w(['ja', 'ja', 'rangieren', 'eng', 'nein', null, null]), w(['Shell', 'Fastned', 'EnBW', 'Lidl', 'Stadtwerke X']), { ...(z() < 0.15 ? UNKLAR : {}), padhoc: z() < 0.4 ? w([0.39, 0.59]) : null });
      nach.set(s.key, s);
    }
    const st = [...nach.values()], rang = w([['fastned'], ['shell', 'lidl'], ['lidl', 'enbw', 'fastned']]);
    const ohne = planen(gerade(km), st), mit = planen(gerade(km), st, { anbieterRang: rang });
    const noten = (p) => p.stopps.map((s) => NOTE[s.station.status]).sort((a, b) => b - a), unklar = (p) => p.stopps.filter((s) => s.station.fahrtrichtung === 'unklar').length;
    assert.ok(mit.status === 'ok' || ohne.status !== 'ok', 'Lücke ' + t);
    assert.ok(mit.stopps.length <= ohne.stopps.length, 'Stopps ' + t);
    assert.ok(noten(mit).every((n, i) => n <= noten(ohne)[i]), 'Bewertung ' + t);
    assert.ok(unklar(mit) <= unklar(ohne), 'Fahrtrichtung ' + t);
    if (JSON.stringify(namen(mit)) !== JSON.stringify(namen(ohne))) genutzt++;
  }
  assert.ok(genutzt > 40, 'Die Liste ändert zu selten etwas: ' + genutzt);
});

test('Liste in der App: bereinigen, verschieben, kurz anzeigen, mitschicken', () => {
  assert.deepEqual(app.rangSauber(['enbw', 'alt', 'enbw', 5, 'tesla']), ['enbw', 'tesla']);
  [null, undefined, 'enbw', {}].forEach((x) => assert.deepEqual(app.rangSauber(x), []));
  assert.equal(app.rangSauber(ANBIETER_KENNUNGEN).length, 5);
  assert.deepEqual(app.rangVerschiebe(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(app.rangVerschiebe(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(app.rangVerschiebe(['a', 'b'], 0, 5), ['a', 'b']);
  assert.equal(app.rangText(['fastned', 'enbw', 'tesla', 'lidl']), '1. Fastned · 2. EnBW · 3. Tesla +1');
  const f = { start: { lat: 48, lon: 10 }, ziel: { lat: 50, lon: 10 }, startSoc: '90', akku: '77', verbrauch: '35', einheit: 'kwh100', ankunftSoc: 10, maxAbstandKm: 3 };
  assert.deepEqual(app.alsAnfrage({ ...f, anbieterRang: ['enbw'] }, {}).anfrage.anbieterRang, ['enbw']);
  assert.ok(!('anbieterRang' in app.alsAnfrage({ ...f, anbieterRang: [] }, {}).anfrage));
});

test('Durchfahrt mit zwei Stimmen geht vor eine mit einer Stimme und vor die Rangliste', () => {
  const st = [op(170, 'ja1', 'Shell'), op(150, 'ja', 'EnBW')];
  assert.deepEqual(stopps(270, st), ['km 150']);
  assert.deepEqual(stopps(270, st, 'shell'), ['km 150']);
  assert.deepEqual(stopps(270, [op(170, 'eng', 'Shell'), op(150, 'ja1', 'EnBW')]), ['km 150']); // eine Stimme bleibt vor Gelb
  assert.deepEqual(stopps(270, [op(170, 'ja1', 'Shell'), op(150, 'ja1', 'EnBW', { opInfo: { hinweis: '' } })]), ['km 150']); // Betreiber bestätigt
});

test('Bevorzugter Anbieter geht vor eine Durchfahrt mit einer Stimme, wenn er ohne Abkoppeln bewertet und die Richtung nicht unklar ist', () => {
  const st = (bew, mehr) => [op(170, 'ja1', 'Shell'), op(165, 'eng', 'Lidl'), op(150, bew, 'EnBW', mehr)];
  ['ja1', 'rangieren', 'eng'].forEach((bew) => assert.deepEqual(stopps(270, st(bew), 'enbw'), ['km 150'], String(bew)));
  [null, 'nein'].forEach((bew) => assert.deepEqual(stopps(270, st(bew), 'enbw'), ['km 170'], String(bew)));
  assert.deepEqual(stopps(270, st('eng', UNKLAR), 'enbw'), ['km 170']);
  assert.deepEqual(stopps(270, st('eng')), ['km 170']); // ohne Liste
  assert.deepEqual(stopps(325, [op(185, 'ja1', 'Shell'), op(120, 'eng', 'EnBW'), op(260, 'ja', 'Shell')], 'enbw'), ['km 185']); // kein Stopp mehr
});

test('Tesla: ohne Liste wie jeder andere, mit Liste nur auf Wunsch, mit einer Stimme genügt der Wunsch', () => {
  const st = [op(170, 'eng', 'Lidl'), op(150, 'ja1', 'Tesla'), op(145, null, 'EnBW')];
  assert.deepEqual(stopps(270, st), ['km 150']);
  assert.deepEqual(stopps(270, st, 'enbw'), ['km 170']);
  assert.deepEqual(stopps(270, [op(150, 'ja', 'Tesla'), op(145, null, 'Lidl')], 'enbw'), ['km 145']); // auch mit zwei Stimmen
  // Bleibt, wenn es sonst Abkoppeln, eine Lücke oder einen Stopp mehr hieße
  assert.deepEqual(stopps(270, [op(150, 'ja1', 'Tesla'), op(145, 'nein', 'Lidl')], 'enbw'), ['km 150']);
  assert.deepEqual(stopps(270, [op(150, 'ja1', 'Tesla')], 'enbw'), ['km 150']);
  assert.deepEqual(stopps(325, [op(185, 'ja1', 'Tesla'), op(120, 'eng', 'EnBW'), op(260, 'ja', 'EnBW')], 'enbw'), ['km 185']);
  // Nie als Alternative, außer auf Wunsch
  const nah = [op(170, 'ja', 'EnBW'), op(165, 'ja', 'Tesla'), op(160, 'eng', 'Lidl')];
  assert.deepEqual(alt(nah, { anbieterRang: ['enbw'] }), ['km 160']);
  assert.deepEqual(alt(nah, { anbieterRang: ['enbw', 'tesla'] }), ['km 165', 'km 160']);
  assert.deepEqual(stopps(270, st, 'tesla', 'enbw'), ['km 150']);
  const hinweis = (bew) => planen(gerade(270), [op(150, bew, 'Tesla')]).stopps[0].station.hinweise.some((h) => h.typ === 'einzeln');
  assert.deepEqual([hinweis('ja1'), hinweis('ja')], [true, false]);
});

test('Zufällige Strecken mit einzelnen Stimmen: Liste kostet nie Stopps, Lücken oder zusätzliches Abkoppeln', () => {
  let x = 11;
  const z = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648, w = (l) => l[Math.floor(z() * l.length)];
  for (let t = 0; t < 400; t++) {
    const km = 200 + Math.floor(z() * 700), nach = new Map();
    for (let i = 0; i < km / 15; i++) { const s = op(Math.round(z() * km), w(['ja', 'ja1', 'ja1', 'rangieren', 'eng', 'nein', null, null]), w(['Tesla', 'Fastned', 'EnBW', 'Lidl', 'Stadtwerke X'])); nach.set(s.key, s); }
    const st = [...nach.values()], ohne = planen(gerade(km), st), mit = planen(gerade(km), st, { anbieterRang: w([['fastned'], ['lidl', 'enbw']]) });
    const rot = (p) => p.stopps.filter((s) => s.station.status === 'nein').length;
    assert.ok(mit.status === 'ok' || ohne.status !== 'ok', 'Lücke ' + t);
    assert.ok(!mit.stopps.some((s) => s.alternativen.some((a) => a.anbieter === 'tesla')), 'Alternative ' + t);
    assert.ok(mit.stopps.length <= ohne.stopps.length && rot(mit) <= rot(ohne), 'Stopps ' + t);
  }
});
