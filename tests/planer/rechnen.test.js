import test from 'node:test';
import assert from 'node:assert/strict';
import { etappeKm, kwh100AusMiJeKwh, miJeKwhAusKwh100 } from '../../supabase/functions/_shared/planer/einheiten.js';
import { EingabeFehler } from '../../supabase/functions/_shared/planer/eingaben.js';
import { eingaben } from './hilfe.js';

const nahe = (a, b, tol = 0.1) => assert.ok(Math.abs(a - b) <= tol, `${a} statt ${b}`);

test('Etappen mit 75 kWh und 35 kWh/100 km', () => {
  nahe(etappeKm(75, 35, 100, 10), 192.9);
  nahe(etappeKm(75, 35, 80, 10), 150, 1e-9);
  nahe(etappeKm(75, 35, 60, 10), 107.1);
  assert.equal(etappeKm(75, 35, 10, 15), 0);
});

test('Umrechnung kWh/100 km und mi/kWh', () => {
  nahe(miJeKwhAusKwh100(35), 1.7754, 1e-4);
  nahe(kwh100AusMiJeKwh(1.7754), 35, 1e-3);
  nahe(kwh100AusMiJeKwh(miJeKwhAusKwh100(28.4)), 28.4, 1e-9);
  nahe(eingaben({ verbrauch: { wert: 2, einheit: 'mikwh' } }).kwh100, 31.07, 1e-9);
});

test('Standardwerte der Eingaben', () => {
  const e = eingaben();
  assert.deepEqual([e.startSoc, e.ankunftSoc, e.ladenBis, e.maxAbstandKm, e.minKw, e.maxPreis, e.rangierenOk], [100, 10, 80, 3, 100, null, false]);
  assert.deepEqual(e.tarife, { adac: true, motion: false, enbwm: false });
});

test('Falsche Eingaben werden abgelehnt', () => {
  [{ ankunftSoc: 12 }, { maxAbstandKm: 4 }, { startSoc: 0 }, { startSoc: '80' }, { kapazitaetKwh: NaN }, { verbrauch: { wert: 35 } },
    { start: { lat: 95, lon: 10 } }, { ziel: null }, { ladenBisStopp: { 'DE-48.0000_10.0000': 95 } }, { ladenBisStopp: { x: 90 } }, { rangierenOk: 'ja' }]
    .forEach((x) => assert.throws(() => eingaben(x), EingabeFehler, JSON.stringify(x)));
});
