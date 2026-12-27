// alleBewertungen() aus app.js: lädt alle Seiten, meldet Unvollständiges als Fehler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../../app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const quelle = /\n  (async function alleBewertungen\([\s\S]*?\n  \})\n/.exec(app)[1];
const alleBewertungen = new Function('return ' + quelle)();

const zeilen = (n) => Array.from({ length: n }, (_, i) => ({ site_key: 'DE-' + String(i).padStart(5, '0') }));
/** Nachbau der Datenbank: liefert höchstens max Zeilen je Abfrage. nachSeite ändert den Bestand zwischen den Seiten. */
function datenbank(bestand, { max = 1000, zuViel = 0, fehlerAbSeite = 99, nachSeite = (x) => x } = {}) {
  const db = { seiten: 0 };
  db.rpc = () => {
    let nach = '';
    const q = {
      gt: (feld, wert) => { nach = wert; return q; },
      order: () => q,
      limit: async (n) => {
        if (++db.seiten >= fehlerAbSeite) return { data: null, error: { message: 'x' }, count: null };
        const rest = bestand.filter((z) => z.site_key > nach);
        bestand = nachSeite(bestand);
        return { data: rest.slice(0, Math.min(n, max)), error: null, count: rest.length + zuViel };
      },
    };
    return q;
  };
  return db;
}

test('Mehr als 1.000 Bewertungen: alle kommen an', async () => {
  for (const n of [0, 881, 1000, 1001, 2500]) {
    const { data, error } = await alleBewertungen(datenbank(zeilen(n)));
    assert.equal(error, null);
    assert.deepEqual(data, zeilen(n));
  }
});

test('Kleinere Grenze der Datenbank als erwartet: trotzdem alle', async () => {
  assert.equal((await alleBewertungen(datenbank(zeilen(1200), { max: 500 }))).data.length, 1200);
});

test('Löschung zwischen zwei Seiten: keine andere Bewertung geht verloren', async () => {
  const { data } = await alleBewertungen(datenbank(zeilen(1500), { nachSeite: (b) => b.slice(1) }));
  assert.ok(data.some((z) => z.site_key === 'DE-01000'));
  assert.equal(data.length, 1500);
});

test('Unvollständig oder Fehler auf einer späteren Seite: Fehler statt halber Liste', async () => {
  for (const wie of [{ zuViel: 3 }, { fehlerAbSeite: 2 }]) {
    const { data, error } = await alleBewertungen(datenbank(zeilen(1500), wie));
    assert.equal(data, null);
    assert.ok(error);
  }
});
