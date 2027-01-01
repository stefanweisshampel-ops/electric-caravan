// Verbrauch spenden (Block <spende-rein> und startSpende in app.js): Schalter, Nachfrage, Umrechnung, Pflichtfelder, Texte
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lies = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = lies('app.js'), sql = lies('supabase/verbrauch-spenden.sql'), doku = lies('docs/verbrauch-spenden.md');
const block = /\/\/ <spende-rein>[^\n]*\n([\s\S]*?)\/\/ <\/spende-rein>/.exec(app)[1];
const r = new Function(block + '\nreturn { spendeSichtbar, spendeTag, spendeFaellig, spendeKwh, spendeWechsel, spendePruefen, spendeGespann, spendeWeg, SPENDE_KLASSEN };')();

const APP = 'Mozilla/5.0 (Linux; Android 17; Pixel 9) Chrome/143 Mobile Safari/537.36 GespannLaderApp/3.0';
const plan = (datum) => ({ datum, verbrauch: 35, akku: 77 });
const voll = (mehr = {}) => ({ id: '00000000-0000-4000-8000-000000000001', einheit: 'kwh100', auto: ' Tesla  Model Y ', klasse: 'wohnwagen-gross', mit: '35,2', ohne: '19', tempo: '90', gelaende: 'flach', strecke: '320', ...mehr });

test('Schalter ist aus; sichtbar nur in der App, zum Testen nur mit Merker auf dem Gerät', () => {
  assert.match(app, /const SPENDE_AN = false;/);
  assert.equal(r.spendeSichtbar(false, APP, null), false);
  assert.equal(r.spendeSichtbar(false, APP, true), true);
  assert.equal(r.spendeSichtbar(true, APP, null), true);
  assert.equal(r.spendeSichtbar(true, 'Mozilla/5.0 Chrome/143', true), false);
});

test('Nachfrage bei der nächsten Planung, egal wann; am selben Tag noch nicht', () => {
  assert.equal(r.spendeFaellig(null, {}, '2027-01-02'), false);
  assert.equal(r.spendeFaellig(plan('2027-01-02'), {}, '2027-01-02'), false);
  assert.equal(r.spendeFaellig(plan('2027-01-01'), {}, '2027-01-02'), true);
  assert.equal(r.spendeFaellig(plan('2027-01-01'), {}, '2027-08-15'), true);
  assert.equal(r.spendeTag(new Date(2027, 0, 1, 23, 59).getTime()), '2027-01-01');
  assert.equal(r.spendeTag(new Date(2027, 0, 2, 0, 1).getTime()), '2027-01-02');
});

test('Je Planung nur einmal, nach zwei Absagen nie wieder', () => {
  assert.equal(r.spendeFaellig(plan('2027-01-01'), { gefragt: '2027-01-01' }, '2027-01-03'), false);
  assert.equal(r.spendeFaellig(plan('2027-01-05'), { gefragt: '2027-01-01', nein: 1 }, '2027-01-06'), true);
  assert.equal(r.spendeFaellig(plan('2027-01-05'), { gefragt: '2027-01-01', nein: 2 }, '2027-01-06'), false);
});

test('Gespeichert wird immer in kWh/100 km', () => {
  assert.equal(r.spendeKwh('35,24', 'kwh100', 10, 80), 35.2);
  assert.equal(r.spendeKwh('1.8', 'mikwh', 10, 80), 34.5);
  assert.equal(r.spendeKwh('9,9', 'kwh100', 10, 80), null);
  assert.equal(r.spendeKwh('81', 'kwh100', 10, 80), null);
  assert.equal(r.spendeKwh('1,8', 'kwh100', 10, 80), null);
  assert.equal(r.spendeKwh('abc', 'kwh100', 10, 80), null);
});

test('Einheit wechseln rechnet um, lässt aber in der falschen Einheit Getipptes stehen', () => {
  assert.equal(r.spendeWechsel('35', 'kwh100'), '1.78');
  assert.equal(r.spendeWechsel('1,8', 'mikwh'), '34.5');
  assert.equal(r.spendeWechsel('1,8', 'kwh100'), '1,8');
  assert.equal(r.spendeWechsel('', 'kwh100'), '');
});

test('Pflichtfelder', () => {
  const { daten } = r.spendePruefen(voll());
  assert.equal(daten.p_auto, 'Tesla Model Y');
  assert.deepEqual([daten.p_verbrauch_mit, daten.p_verbrauch_ohne, daten.p_tempo, daten.p_strecke_km], [35.2, 19, 90, 320]);
  for (const k of ['auto', 'klasse', 'mit', 'ohne', 'tempo', 'gelaende', 'strecke']) assert.equal(r.spendePruefen(voll({ [k]: undefined })).fehlt, k);
  assert.equal(r.spendePruefen(voll({ strecke: '49' })).fehlt, 'strecke');
  assert.equal(r.spendePruefen(voll({ klasse: 'sonstiges' })).fehlt, 'klasseText');
});

test('Häkchen zur Front nur bei Koffern, Freitext nur bei Sonstiges', () => {
  assert.equal(r.spendePruefen(voll({ klasse: 'koffer-hoch' })).daten.p_front_schraeg, false);
  assert.equal(r.spendePruefen(voll({ klasse: 'koffer-flach', front: true })).daten.p_front_schraeg, true);
  const d = r.spendePruefen(voll({ front: true, klasseText: 'Rest von vorhin' })).daten;
  assert.deepEqual([d.p_front_schraeg, d.p_klasse_text], [null, null]);
});

test('Freiwillige Felder: leer ist in Ordnung, Unsinn nicht', () => {
  const d = r.spendePruefen(voll({ temperatur: '−5', hoehe: '2,6', gewicht: '1400' })).daten;
  assert.deepEqual([d.p_temperatur, d.p_hoehe_m, d.p_gewicht_kg, d.p_akku_kwh, d.p_anhaenger, d.p_wind], [-5, 2.6, 1400, null, null, null]);
  assert.equal(r.spendePruefen(voll({ hoehe: '260' })).fehlt, 'hoehe');
});

test('Vorausfüllen: Auto und Anhänger bleiben, Angaben zur Fahrt nicht', () => {
  const fahrt = { anhaenger: 'Hobby Prestige 720', hoehe: '2,6', gewicht: '1400', geplant: '35', wind: 'gegenwind', temperatur: '5', zielland: 'DK', front: true, klasseText: 'Rest' };
  assert.deepEqual(r.spendeGespann(voll(fahrt)), { einheit: 'kwh100', auto: ' Tesla  Model Y ', klasse: 'wohnwagen-gross', ohne: '19', anhaenger: 'Hobby Prestige 720', hoehe: '2,6' });
  assert.equal(r.spendeGespann(voll({ klasse: 'koffer-hoch', front: true })).front, true);
  assert.equal(r.spendeGespann(voll({ klasse: 'sonstiges', klasseText: 'Verkaufsanhänger' })).klasseText, 'Verkaufsanhänger');
});

test('Vorlage und Entwurf sind weg, wenn die Anmeldung endet oder wechselt', () => {
  const weg = (...a) => { const w = r.spendeWeg(...a); return [w.gespann, w.entwurf]; };
  assert.deepEqual(weg(null, 'a', { konto: true }), [true, true]);     // Sitzung endet, auch ohne Abmeldeknopf
  assert.deepEqual(weg(null, 'a', null), [true, true]);
  assert.deepEqual(weg(null, null, { konto: true }), [true, true]);    // Sitzung endete, während die App zu war
  assert.deepEqual(weg(null, null, { konto: false }), [true, false]);  // noch nie angemeldet, holt gerade den Code
  assert.deepEqual(weg('a', null, { konto: false }), [false, false]);  // gerade angemeldet
  assert.deepEqual(weg('a', 'a', { konto: true }), [false, false]);
  assert.deepEqual(weg('b', 'a', { konto: true }), [true, true]);      // anderes Konto
});

test('App und Datenbank kennen dieselben Felder und Anhängerklassen; kein Ort dabei', () => {
  const felder = Object.keys(r.spendePruefen(voll()).daten).concat('p_einwilligung').sort();
  const kopf = /function public\.verbrauch_spenden\(([\s\S]*?)\) returns/.exec(sql)[1];
  assert.deepEqual(felder, kopf.match(/\bp_\w+/g).sort());
  for (const k of r.SPENDE_KLASSEN) assert.ok(sql.includes("'" + k + "'"), k);
  assert.ok(!felder.some((k) => /start|ziel$|route|lat|lon/.test(k)));
});

test('Texte wörtlich wie vorgegeben, die Fassung der Einwilligung steht in der Dokumentation', () => {
  for (const t of [
    'Ich bin einverstanden, dass Gespann-Lader meine Angaben auswertet und daraus Empfehlungen und Übersichten erstellt, auch mit Hilfe von KI-Diensten. Zusammengefasst und ohne Bezug zu meinem Namen oder Konto dürfen die Ergebnisse an Dritte weitergegeben werden, zum Beispiel an Navi-Apps, Automobil- und Anhängerhersteller. Eine solche Weitergabe kann auch gegen Entgelt erfolgen, etwa um zum Erhalt des Projekts beizutragen.',
    'Gespeichert mit deinem Konto, damit du deine Einträge löschen kannst. Start, Ziel und Route fragen wir nicht ab. Unter „Meine Spenden“ kannst du löschen und damit deine Einwilligung widerrufen. Was schon in Auswertungen oder bei Dritten ist, lässt sich nicht zurückholen.',
  ]) { assert.ok(app.includes(t)); assert.ok(doku.includes(t)); }
  for (const t of [
    'Magst du Gespann-Lader deine Verbrauchsdaten spenden?',
    'Im Moment hilft Gespann-Lader vor allem denen, die schon eine Weile mit E-Auto und Anhänger unterwegs sind. Du kannst sicher gut abschätzen, wie viel dein Gespann auf der nächsten Tour verbraucht. Bald kommen aber neue E-Gespann-Piloten dazu, für die der Sommerurlaub die erste Reise mit Anhänger ist.',
    'Wenn es Daten von echten Fahrten mit verschiedenen Anhängern gibt, kann die Routenplanung ihnen sagen, ob der angenommene Verbrauch realistisch ist. Aus den Fahrten mit meinem kleinen Tomplan TF 5SP kann ich niemandem raten, der mit einem Hobby Prestige 720 losfährt, gut 9 Meter lang.',
    'Alles bleibt wie versprochen ohne Tracking. Deshalb setze ich auf Freiwilligkeit und darauf, dass ich E-Motoristen immer als hilfsbereit erlebt habe. Wenn du deine Erfahrung teilst, freue ich mich riesig. Wenn nicht, nehme ich es dir nicht übel.',
    'Nach der Fahrt kannst du deinen echten Verbrauch spenden. Das hilft dem nächsten Gespann.',
    'Unterwegs gewesen? Wie viel hat dein Gespann wirklich gebraucht?',
    'Danke! Deine Fahrt hilft dem nächsten Gespann.',
  ]) assert.ok(app.includes(t), t);
  assert.ok(doku.includes('Fassung `' + /SPENDE_FASSUNG = '([^']+)'/.exec(app)[1] + '-de`'));
});
