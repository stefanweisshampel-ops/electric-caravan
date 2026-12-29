// data/bewertungs-korrekturen.json: gültige Einträge, die den richtigen Standort treffen und die Farbe wie gewünscht setzen
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baueStationen, neuereStimmen } from '../../supabase/functions/_shared/planer/stationen.js';
import { effStatus, statusQuelle, inoffiziell, nurEinmalGruen } from '../../supabase/functions/_shared/planer/regeln.js';

const json = (pfad) => JSON.parse(readFileSync(new URL('../../' + pfad, import.meta.url), 'utf8'));
const korrekturen = json('data/bewertungs-korrekturen.json');
const zeile = (x, last_at) => ({ site_key: x.key, lat: x.lat, lon: x.lon, n_ja: 1, n_rangieren: 0, n_eng: 0, n_nein: 0, n_ungeeignet: 0, last_at });
const laender = Object.fromEntries([...new Set(korrekturen.sites.map((x) => x.key.slice(0, 2)))].map((cc) => [cc, json(`data/${cc}/sites.json`)]));
const baue = (stats) => new Map(baueStationen({ laender, korrekturen }, stats).map((s) => [s.key, s]));

test('Jeder Eintrag ist vollständig', () => {
  const datum = /^\d{4}-\d{2}-\d{2}$/;
  korrekturen.sites.forEach((x) => {
    assert.ok(x.betreiber && x.betreiber === x.betreiber.toLowerCase() && x.grund && x.grund_en && x.quelle && /^https:/.test(x.url) && datum.test(x.geprueft), x.name);
    if (x.status) assert.ok(['rangieren', 'eng', 'nein', 'ungeeignet'].includes(x.status) && datum.test(x.ab), x.name);
    else assert.equal(x.inoffiziell, true, x.name);
  });
});

test('Jeder Eintrag trifft genau einen Standort; ältere Bewertungen zählen dort nicht mehr', () => {
  const s = [...baue(korrekturen.sites.map((x) => zeile(x, '2026-11-22T10:00:00+00:00'))).values()];
  korrekturen.sites.forEach((x) => {
    const treffer = s.filter((y) => y.korr === x);
    assert.equal(treffer.length, 1, x.name);
    assert.equal(treffer[0].key, x.key);
    assert.equal(effStatus(treffer[0]), x.status || 'ja', x.name);
    assert.equal(statusQuelle(treffer[0]), x.status ? 'geprueft' : 'nutzer', x.name);
    assert.equal(inoffiziell(treffer[0]), !!x.inoffiziell, x.name);
  });
});

test('Bewertungen ab dem Stichtag zählen wieder, ältere daneben nicht', async () => {
  const x = korrekturen.sites.find((y) => y.status), stats = [zeile(x, x.ab + 'T00:00:00+00:00')];
  await neuereStimmen(stats, korrekturen, async () => [{ status: 'ja', updated_at: x.ab + 'T00:00:00+00:00' }, { status: 'nein', updated_at: '2026-01-01T00:00:00+00:00' }]);
  const s = [...baue(stats).values()].find((y) => y.korr === x);
  assert.deepEqual([effStatus(s), statusQuelle(s), nurEinmalGruen(s)], ['ja', 'nutzer', true]);
});
