// Bausteine für die Tests: eine schnurgerade Autobahn nach Norden und Stationen daneben.
import { pruefeEingaben } from '../../supabase/functions/_shared/planer/eingaben.js';
import { plane } from '../../supabase/functions/_shared/planer/planen.js';

const LAT0 = 48, LON0 = 10, KY = 110.57;
const kx = (lat) => 111.32 * Math.cos((lat * Math.PI) / 180);

/** Gerade Route nach Norden, ein Punkt je km. teile überschreibt Autobahn, Fähre oder Länder. */
export function gerade(km, teile = {}) {
  const punkte = Array.from({ length: km + 1 }, (_, i) => [LON0, LAT0 + i / KY]);
  return { punkte, km, autobahn: [[0, km]], faehre: [], laender: [[0, km, ['DE']]], ...teile };
}
/** Station bei km, rechts (+) oder links (−) der Strecke. bew: Farbe aus Bewertungen (zwei Stimmen), 'ja1' = Durchfahrt mit einer Stimme, oder null */
export function station(km, bew, mehr = {}) {
  const { rechts = 0.5, ...rest } = mehr;
  const lat = LAT0 + km / KY, lon = LON0 + rechts / kx(lat);
  const st = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 };
  if (bew === 'ja1') st.ja = 1; else if (bew) st[bew] = 2;
  return {
    key: `DE-${lat.toFixed(4)}_${lon.toFixed(4)}`, cc: 'DE', lat, lon, op: 'Testbetreiber', name: 'km ' + km, addr: 'Testweg 1, 12345 Ort', extra: '',
    kw: 300, n: 4, ccs: true, truck: false, rest: false, h24: true, hours: '', mw: 0.5, city: 'Ort', price: null, adac: null, motion: null,
    enbwm: null, padhoc: null, src: '', zusatz: null, st: bew ? st : null, afir: null, opInfo: null, pkwOk: null, ...rest,
  };
}
export const eingaben = (mehr = {}) => pruefeEingaben({
  start: { lat: 48, lon: 10 }, ziel: { lat: 52, lon: 10 }, kapazitaetKwh: 75, verbrauch: { wert: 35, einheit: 'kwh100' }, ...mehr,
});
export const META = { dienstQuelle: '© openrouteservice by HeiGIT | Data from OpenStreetMap', landSrc: {}, stand: { DE: '2026-12-08' }, laenderMitDaten: ['DE'] };
export const planen = (route, stationen, mehr = {}, meta = {}) => plane({ eingaben: eingaben(mehr), route, stationen, meta: { ...META, ...meta } });
export const namen = (plan) => plan.stopps.map((s) => s.station.name);
export const typen = (liste) => liste.map((h) => h.typ);
