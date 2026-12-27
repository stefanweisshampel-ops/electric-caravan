// Echte, einmal gespeicherte Route von openrouteservice (tools/route_aufzeichnen.py) mit den echten Stationsdaten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ausOrs } from '../../supabase/functions/_shared/planer/routendienst.js';
import { baueStationen } from '../../supabase/functions/_shared/planer/stationen.js';
import { Strecke } from '../../supabase/functions/_shared/planer/strecke.js';
import { fahrtrichtung } from '../../supabase/functions/_shared/planer/fahrtrichtung.js';
import { planen } from './hilfe.js';

const url = (p) => new URL(p, import.meta.url);
const json = (p) => JSON.parse(readFileSync(url(p), 'utf8'));
const DATEI = './daten/hamburg-wuerzburg.json';
const lade = () => {
  const de = (f) => json('../../data/DE/' + f);
  return {
    route: ausOrs(json(DATEI)),
    stationen: baueStationen({
      laender: { DE: de('sites.json') }, entfernt: de('removed.json'), lkwAusnahmen: de('lkw-ausnahmen.json'),
      betreiberAngaben: de('betreiber-angaben.json'), zusatz: de('zusatz.json'), afir: de('afir.json'),
    }, []),
  };
};

test('Hamburg–Würzburg: Länge, Autobahn und Plan', () => {
  const { route, stationen } = lade();
  assert.ok(route.km > 450 && route.km < 600);
  const p = planen(route, stationen);
  assert.equal(p.status, 'ok');
  assert.ok(p.stopps.length >= 2 && p.stopps.length <= 5);
  [...p.stopps, p.ziel].forEach((s) => assert.ok(s.ankunftSoc >= 9.9));
});

test('Hamburg–Würzburg: Die Fahrt geht nach Süden, „West“ ist die eigene Seite, „Ost“ die Gegenseite', () => {
  const { route, stationen } = lade(), strecke = new Strecke(route), anzahl = { eigene: 0, gegen: 0 };
  stationen.forEach((s) => {
    const st = strecke.naechste(s.lat, s.lon, 1), seite = st && fahrtrichtung(s, st, strecke);
    if (seite !== 'eigene' && seite !== 'gegen') return;
    anzahl[seite]++;
    const text = [s.name, s.extra, s.addr].join(' ');
    assert.ok(!new RegExp('\\b' + (seite === 'eigene' ? 'Ost' : 'West') + '\\b').test(text), seite + ': ' + text);
  });
  assert.ok(anzahl.eigene >= 5 && anzahl.gegen >= 5, JSON.stringify(anzahl));
});

test('Hamburg–Würzburg: normale Stationen links der Autobahn bleiben planbar', () => {
  const { route, stationen } = lade(), strecke = new Strecke(route);
  const links = stationen.filter((s) => /^(Behringer Straße 63, 29646|Dr\.-Reimer-Straße 2, 34323|Kokenhorststr)/.test(s.addr));
  assert.ok(links.length > 0);
  links.forEach((s) => assert.equal(fahrtrichtung(s, strecke.naechste(s.lat, s.lon, 3), strecke), 'beide', s.addr));
});
