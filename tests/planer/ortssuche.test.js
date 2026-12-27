// Ortssuche aus app.js mit dem echten Ortsverzeichnis: auch Dörfer ohne Ladesäule müssen zu finden sein.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lies = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = lies('app.js');
const norm = new Function('return ' + /const norm = ([\s\S]*?);\n/.exec(app)[1].replace(/\s+\/\/ DK:.*/, ''))();
const woerter = /  const woerter = .*\n/.exec(app)[0], quelle = /  function findPlaces\(nv\) \{[\s\S]*?\n  \}\n/.exec(app)[0];
const sucheIn = (liste) => new Function('places', 'norm', woerter + quelle + 'return (t) => findPlaces(norm(t));')(liste, norm);
const orte = JSON.parse(lies('data/DE/orte.json')).map((p) => [...p, 'DE']);
const suche = sucheIn(orte);
const nah = (p, la, lo) => Math.hypot((p[2] - la) * 111, (p[3] - lo) * 65) < 3;

test('Kleine Orte ohne Ladesäule stehen ganz oben', () => {
  for (const [text, la, lo] of [['Dranske', 54.631, 13.23], ['dransk', 54.631, 13.23], ['Raßnitz', 51.391, 12.094], ['Rassnitz', 51.391, 12.094]]) {
    assert.ok(suche(text)[0] && nah(suche(text)[0], la, lo), text);
  }
});

test('Große Städte bleiben vorn', () => {
  for (const [text, name] of [['Berlin', 'Berlin'], ['Ham', 'Hamburg'], ['Münch', 'München'], ['muenchen', 'München'], ['Frankfurt', 'Frankfurt am Main'], ['Halle', 'Halle (Saale)'], ['halle saale', 'Halle (Saale)'], ['Freiburg', 'Freiburg im Breisgau']]) {
    assert.equal(suche(text)[0][0], name, text);
  }
});

test('Kurze Dorfnamen gehen nicht hinter größeren Städten unter', () => {
  assert.ok(suche('Berg').slice(0, 6).some((p) => p[0] === 'Berg'));
});

test('Mehrfache Namen: der Landkreis unterscheidet sie und lässt sich mittippen', () => {
  const n = suche('Neuendorf Rügen');
  assert.ok(n.length && n[0][0] === 'Neuendorf' && /Rügen/.test(n[0][1]));
  const beschriftet = suche('Bergen').filter((p) => p[0] === 'Bergen').map((p) => p[1]);
  assert.equal(new Set(beschriftet).size, beschriftet.length);
});

test('Kein Name steht zweimal mit derselben Beschriftung da', () => {
  const zahl = new Map();
  for (const p of orte) zahl.set(p[0] + ' · ' + p[1], (zahl.get(p[0] + ' · ' + p[1]) || 0) + 1);
  assert.deepEqual([...zahl].filter(([, n]) => n > 1).map(([k]) => k), []);
});

test('Verzeichnis ist vollständig: Register und GeoNames', () => {
  assert.ok(orte.length > 70000, String(orte.length));
  assert.deepEqual(orte.filter((p) => !(p[0] && p[2] > 47 && p[2] < 55.2 && p[3] > 5.7 && p[3] < 15.2)), []);
});
