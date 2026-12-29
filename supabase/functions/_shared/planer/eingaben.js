// Eingaben prüfen und mit den Standardwerten auffüllen.
import { kwh100AusMiJeKwh } from './einheiten.js';
import { ANBIETER_KENNUNGEN } from './regeln.js';

export const MAX_RANG = 5; // Plätze in der Rangliste der Anbieter

export class EingabeFehler extends Error {
  constructor(feld, text) { super(text); this.name = 'EingabeFehler'; this.feld = feld; }
}

const istZahl = (x) => typeof x === 'number' && Number.isFinite(x);

function zahl(wert, feld, min, max) {
  if (!istZahl(wert) || wert < min || wert > max) throw new EingabeFehler(feld, `„${feld}“ muss zwischen ${min} und ${max} liegen.`);
  return wert;
}
function auswahl(wert, feld, erlaubt) {
  if (!erlaubt.includes(wert)) throw new EingabeFehler(feld, `„${feld}“ muss einer dieser Werte sein: ${erlaubt.join(', ')}.`);
  return wert;
}
function ja(wert, feld, standard) {
  if (wert === undefined) return standard;
  if (typeof wert !== 'boolean') throw new EingabeFehler(feld, `„${feld}“ muss true oder false sein.`);
  return wert;
}
function ort(o, feld) {
  if (!o || typeof o !== 'object') throw new EingabeFehler(feld, `„${feld}“ fehlt.`);
  return { lat: zahl(o.lat, feld + '.lat', -90, 90), lon: zahl(o.lon, feld + '.lon', -180, 180) };
}

function rangliste(liste) {
  if (liste === undefined) return [];
  if (!Array.isArray(liste) || liste.length > MAX_RANG || new Set(liste).size !== liste.length) {
    throw new EingabeFehler('anbieterRang', `„anbieterRang“ muss eine Liste mit höchstens ${MAX_RANG} verschiedenen Anbietern sein.`);
  }
  return liste.map((x) => auswahl(x, 'anbieterRang', ANBIETER_KENNUNGEN));
}

export function pruefeEingaben(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new EingabeFehler('eingaben', 'Die Eingaben fehlen.');
  const v = e.verbrauch || {};
  auswahl(v.einheit, 'verbrauch.einheit', ['kwh100', 'mikwh']);
  const kwh100 = v.einheit === 'mikwh' ? kwh100AusMiJeKwh(zahl(v.wert, 'verbrauch.wert', 0.3, 7)) : zahl(v.wert, 'verbrauch.wert', 9, 200);

  const ladenBisStopp = {};
  const lb = e.ladenBisStopp === undefined ? {} : e.ladenBisStopp;
  if (!lb || typeof lb !== 'object' || Array.isArray(lb) || Object.keys(lb).length > 50) throw new EingabeFehler('ladenBisStopp', '„ladenBisStopp“ ist ungültig.');
  Object.keys(lb).forEach((k) => {
    if (!/^[A-Z]{2}-[-0-9.]+_[-0-9.]+$/.test(k)) throw new EingabeFehler('ladenBisStopp', '„ladenBisStopp“ enthält keine gültige Station.');
    ladenBisStopp[k] = auswahl(lb[k], 'ladenBisStopp', [80, 90, 100]);
  });

  const t = e.tarife || {};
  return {
    start: ort(e.start, 'start'),
    ziel: ort(e.ziel, 'ziel'),
    startSoc: zahl(e.startSoc === undefined ? 100 : e.startSoc, 'startSoc', 1, 100),
    kapazitaetKwh: zahl(e.kapazitaetKwh, 'kapazitaetKwh', 10, 300),
    kwh100,
    ankunftSoc: auswahl(e.ankunftSoc === undefined ? 10 : e.ankunftSoc, 'ankunftSoc', [10, 15, 20]),
    ladenBis: 80,
    ladenBisStopp,
    maxAbstandKm: auswahl(e.maxAbstandKm === undefined ? 3 : e.maxAbstandKm, 'maxAbstandKm', [1, 3, 5, 10]),
    minKw: zahl(e.minKw === undefined ? 100 : e.minKw, 'minKw', 50, 1000),
    maxPreis: e.maxPreis == null ? null : zahl(e.maxPreis, 'maxPreis', 0, 5),
    preisUnbekanntAus: ja(e.preisUnbekanntAus, 'preisUnbekanntAus', false),
    rangierenOk: ja(e.rangierenOk, 'rangierenOk', false),
    anbieterRang: rangliste(e.anbieterRang), // bevorzugte Anbieter, wichtigster zuerst
    // Tarife wie die Schalter auf der Karte (Standard dort: ADAC an, die anderen aus)
    tarife: { adac: ja(t.adac, 'tarife.adac', true), motion: ja(t.motion, 'tarife.motion', false), enbwm: ja(t.enbwm, 'tarife.enbwm', false) },
  };
}
