// Verbrauch und Reichweite. Reine Rechnung, ohne Netz.
export const KM_JE_100_MEILEN_FAKTOR = 62.14; // mi/kWh = 62,14 / (kWh je 100 km), in beide Richtungen gleich

export const miJeKwhAusKwh100 = (kwh100) => KM_JE_100_MEILEN_FAKTOR / kwh100;
export const kwh100AusMiJeKwh = (miJeKwh) => KM_JE_100_MEILEN_FAKTOR / miJeKwh;

/** Etappe in km: nutzbare kWh × (Startstand − Ankunftsstand) / Verbrauch. Ladestände in Prozent. */
export function etappeKm(kapazitaetKwh, kwh100, vonSoc, bisSoc) {
  return Math.max(0, (kapazitaetKwh * (vonSoc - bisSoc)) / kwh100);
}
