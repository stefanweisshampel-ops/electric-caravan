// Echte, einmal gespeicherte Route von openrouteservice (tools/route_aufzeichnen.py) mit den echten Stationsdaten.
// Solange es die Datei nicht gibt, werden diese Tests übersprungen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ausOrs } from '../../supabase/functions/_shared/planer/routendienst.js';
import { baueStationen } from '../../supabase/functions/_shared/planer/stationen.js';
import { Strecke } from '../../supabase/functions/_shared/planer/strecke.js';
import { fahrtrichtung } from '../../supabase/functions/_shared/planer/fahrtrichtung.js';
import { effStatus } from '../../supabase/functions/_shared/planer/regeln.js';
import { planen } from './hilfe.js';

const url = (p) => new URL(p, import.meta.url);
const json = (p) => JSON.parse(readFileSync(url(p), 'utf8'));
const DATEI = './daten/hamburg-wuerzburg.json';
const skip = existsSync(url(DATEI)) ? false : 'Beispielroute noch nicht aufgezeichnet';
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

test('Hamburg–Würzburg: Länge, Autobahn und Plan', { skip }, () => {
  const { route, stationen } = lade();
  assert.ok(route.km > 450 && route.km < 600);
  const p = planen(route, stationen);
  assert.equal(p.status, 'ok');
  assert.ok(p.stopps.length >= 2 && p.stopps.length <= 5);
  [...p.stopps, p.ziel].forEach((s) => assert.ok(s.ankunftSoc >= 9.9));
});

test('Hamburg–Würzburg: nie beide Seiten einer Raststätte als eigene Seite', { skip }, () => {
  const { route, stationen } = lade(), strecke = new Strecke(route), eigene = new Map();
  stationen.forEach((s) => {
    const st = strecke.naechste(s.lat, s.lon, 1);
    if (!st || effStatus(s) === 'ungeeignet' || fahrtrichtung(s, st, strecke) !== 'eigene') return;
    const m = /([A-ZÄÖÜ][\wäöüß-]+) (Nord|Süd|Ost|West)\b/.exec([s.name, s.extra, s.addr].join(' '));
    if (!m) return;
    if (!eigene.has(m[1])) eigene.set(m[1], new Set());
    eigene.get(m[1]).add(m[2]);
  });
  assert.ok(eigene.size > 0);
  eigene.forEach((seiten, name) => assert.equal(seiten.size, 1, name + ': ' + [...seiten]));
});
