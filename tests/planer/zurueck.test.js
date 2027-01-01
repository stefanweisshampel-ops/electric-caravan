// Zurück-Taste der Android-App (Block <zurueck> in app.js): ein Druck schließt das Oberste, erst danach schließt die App.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../../app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const block = /\/\/ <zurueck>\n([\s\S]*?)\/\/ <\/zurueck>/.exec(app)[1];

/** Nachbau von app.js drumherum: Verlauf wie im Browser (zurück ist verzögert), Fenster, Stationsansicht, Liste, Planer */
function seite(kennung = 'Chrome GespannLaderApp/3.0') {
  const eintraege = [{ state: null, hash: '' }], horcher = {}, wartend = [], angewendet = [], angelegt = { beimZurueck: 0 };
  let stelle = 0, zurueckLaeuft = false, beobachter = () => {};
  const location = { get hash() { return eintraege[stelle].hash; } };
  const history = {
    get state() { return eintraege[stelle].state; },
    pushState: (state) => { if (zurueckLaeuft) angelegt.beimZurueck++; eintraege.splice(stelle + 1, eintraege.length, { state, hash: location.hash }); stelle++; },
    replaceState: (state, _, url) => { eintraege[stelle] = { state, hash: url.startsWith('#') ? url : '' }; },
    go: (n) => wartend.push(() => {
      if (stelle + n < 0) return;
      const vorher = location.hash;
      stelle += n;
      const nachher = location.hash;
      horcher.popstate();
      if (nachher !== vorher) horcher.hashchange();
    }),
  };
  const navigation = { get currentEntry() { return { index: stelle }; }, entries: () => eintraege.map(() => ({ sameDocument: true })) };
  const fenster = () => { const k = new Set(); return { classList: { contains: (x) => k.has(x), add: (x) => k.add(x), remove: (x) => k.delete(x) } }; };
  const el = { '#dmodal': fenster(), '#imodal': fenster(), '#fmodal': fenster(), '#sheethead': {} };
  const s = { detail: null, nearPick: null, route: null, planer: null, spendeOffen: false };
  const zuEingaben = () => { s.planer = 'form'; }, zuMachen = () => { s.planer = null; };
  const pro = { ebenen: () => (s.planer === 'plan' || s.planer === 'rang' ? [zuEingaben, zuMachen] : s.planer ? [zuMachen] : []) };
  const sugg = { style: { display: 'none' } };
  const umgebung = {
    window: { navigation, addEventListener: (art, f) => { horcher[art] = f; } }, navigator: { userAgent: kennung }, history, sugg, q: { blur: () => {} },
    $: (x) => el[x], MutationObserver: function (f) { beobachter = f; this.observe = () => {}; }, pro, spende: { ebenen: () => (s.spendeOffen ? [() => { s.spendeOffen = false; }] : []) },
    closeDetail: () => { s.detail = null; }, renderList: () => {}, endRoute: () => { s.route = null; }, applyHash: () => angewendet.push(location.hash),
    setHash: (h) => history.replaceState(history.state, '', h ? '#' + h : '/'),
  };
  // detail, nearPick und route sind in app.js Variablen: hier als Zugriff auf s
  new Function('umgebung', 's', 'with (umgebung) with (s) {\n' + block + '\n}')(umgebung, s);
  const ruhe = () => { while (wartend.length) { wartend.shift()(); beobachter(); } };
  return {
    s, el, sugg, angewendet, angelegt,
    /** Etwas in der Seite ändert sich (Antippen), danach meldet sich der MutationObserver */
    tue(f) { f(); beobachter(); ruhe(); },
    /** Zurück-Taste. false = die App würde sich schließen (kein Eintrag mehr dahinter) */
    zurueck() { if (!stelle) return false; zurueckLaeuft = true; history.go(-1); ruhe(); zurueckLaeuft = false; return true; },
    link(hash) { eintraege.splice(stelle + 1, eintraege.length, { state: null, hash }); stelle++; horcher.popstate?.(); horcher.hashchange(); beobachter(); ruhe(); },
    tiefe: () => stelle,
  };
}

test('Stationsansicht: ein Zurück führt zur Liste, erst das nächste schließt die App', () => {
  const a = seite();
  assert.equal(a.zurueck(), false);
  a.tue(() => { a.s.detail = {}; });
  assert.equal(a.zurueck(), true);
  assert.equal(a.s.detail, null);
  assert.equal(a.zurueck(), false);
});

test('Planer: Station → Plan → Eingaben → Karte, ein Schritt je Druck', () => {
  const a = seite();
  a.tue(() => { a.s.planer = 'form'; });
  a.tue(() => { a.s.planer = 'plan'; });
  a.tue(() => { a.s.detail = {}; });
  assert.equal(a.tiefe(), 3); // je Ebene ein Eintrag, angelegt beim Öffnen
  a.zurueck();
  assert.deepEqual([a.s.detail, a.s.planer], [null, 'plan']);
  a.zurueck();
  assert.equal(a.s.planer, 'form');
  a.zurueck();
  assert.equal(a.s.planer, null);
  assert.equal(a.zurueck(), false);
  assert.equal(a.angelegt.beimZurueck, 0); // solche Einträge überspringt die WebView, dann schlösse sich die App
});

test('Verbrauch spenden, aus dem Plan geöffnet: Zurück führt wieder zum Plan', () => {
  const a = seite();
  a.tue(() => { a.s.planer = 'form'; });
  a.tue(() => { a.s.planer = 'plan'; });
  a.tue(() => { a.s.spendeOffen = true; });
  a.zurueck();
  assert.deepEqual([a.s.spendeOffen, a.s.planer], [false, 'plan']);
  a.zurueck();
  assert.equal(a.s.planer, 'form');
});

test('Bevorzugte Anbieter: Zurück schließt zuerst die Liste, dann das Formular', () => {
  const a = seite();
  a.tue(() => { a.s.planer = 'form'; });
  a.tue(() => { a.s.planer = 'rang'; });
  a.zurueck();
  assert.equal(a.s.planer, 'form');
  a.zurueck();
  assert.equal(a.s.planer, null);
  assert.equal(a.zurueck(), false);
});

test('Fenster, Suchvorschläge, „Welcher Lader?“ und Autobahn: von oben nach unten', () => {
  const a = seite();
  a.tue(() => { a.s.route = { a: 'A9' }; });
  a.tue(() => { a.s.detail = {}; });
  a.tue(() => { a.sugg.style.display = 'block'; });
  a.tue(() => a.el['#imodal'].classList.add('open'));
  a.zurueck();
  assert.ok(!a.el['#imodal'].classList.contains('open') && a.sugg.style.display === 'block');
  a.zurueck();
  assert.equal(a.sugg.style.display, 'none');
  a.zurueck();
  assert.ok(!a.s.detail && a.s.route);
  a.zurueck();
  assert.equal(a.s.route, null);
  a.tue(() => { a.s.nearPick = []; });
  a.zurueck();
  assert.equal(a.s.nearPick, null);
  assert.equal(a.zurueck(), false);
});

test('Rückfrage zur Durchfahrt: Zurück schließt nur das Fenster, die Station bleibt offen', () => {
  const a = seite();
  a.tue(() => { a.s.detail = {}; });
  a.tue(() => a.el['#dmodal'].classList.add('open'));
  a.zurueck();
  assert.ok(!a.el['#dmodal'].classList.contains('open') && a.s.detail);
  a.zurueck();
  assert.equal(a.s.detail, null);
});

test('Mit dem Knopf auf der Seite geschlossen: kein leerer Druck auf Zurück', () => {
  const a = seite();
  a.tue(() => { a.s.detail = {}; });
  a.tue(() => { a.s.detail = null; });
  assert.equal(a.zurueck(), false);
});

test('Link mit #… (Kurzbefehl, geteilte Station): einmal zurück, nichts wird erneut geöffnet', () => {
  const a = seite();
  a.tue(() => { a.s.detail = {}; });
  a.link('#info');
  assert.deepEqual(a.angewendet, ['#info']);
  a.tue(() => a.el['#imodal'].classList.add('open'));
  a.zurueck();
  assert.ok(!a.el['#imodal'].classList.contains('open') && a.s.detail);
  a.zurueck();
  assert.equal(a.s.detail, null);
  assert.equal(a.zurueck(), false);
  assert.deepEqual(a.angewendet, ['#info']);
});

test('Im Browser bleibt alles wie bisher: kein zusätzlicher Eintrag, Links mit #… gehen weiter', () => {
  const a = seite('Mozilla/5.0 Chrome/143 Mobile Safari/537.36');
  a.tue(() => { a.s.detail = {}; });
  assert.equal(a.tiefe(), 0);
  a.link('#A9');
  assert.deepEqual(a.angewendet, ['#A9']);
});
