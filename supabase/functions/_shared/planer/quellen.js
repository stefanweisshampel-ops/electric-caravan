// Quellenangaben für die Ausgabe. Texte wie im Infobereich der Karte (REG in app.js), hier als reiner Text.
const OSM = '© OpenStreetMap-Mitwirkende, ODbL';
export const LAND_QUELLE = {
  DE: 'Ladesäulenregister der Bundesnetzagentur (CC BY 4.0)',
  NL: 'NDW (CC0)',
  DK: OSM,
};
export const SRC_QUELLE = {
  osm: OSM,
  eipa: 'Register EIPA, Urząd Dozoru Technicznego (Polen)',
  mpo: 'Ministerstvo průmyslu a obchodu (MPO), Tschechien',
  dgt: 'Nationaler Zugangspunkt Spanien (DGT, Daten des Energieministeriums MITECO)',
  irve: 'Base nationale IRVE, Nationaler Zugangspunkt Frankreich (transport.data.gouv.fr, Licence Ouverte 2.0)',
  bfe: 'Bundesamt für Energie BFE, ich-tanke-strom.ch',
  lakd: 'Nationaler Zugangspunkt Litauen (Via Lietuva/LAKD)',
  nobil: 'NOBIL, Norsk elbilforening/Enova und Energimyndigheten (CC BY 4.0)',
  ecomovement: 'Nationaler Zugangspunkt Belgien (transportdata.be), über Eco-Movement',
  fintraffic: 'Nationaler Zugangspunkt Finnland (Fintraffic/Digitraffic, CC BY 4.0)',
  myfah: 'Register M.Y.F.A.H., griechisches Verkehrsministerium (data.gov.gr, CC BY 4.0)',
  tii: 'Transport Infrastructure Ireland (TII), Data Exchange Platform (CC BY 4.0)',
  ocm: 'Open Charge Map (openchargemap.org, CC BY 4.0)',
  pcpr: 'Betreiberdaten nach den Public Charge Point Regulations 2023 (Open Government Licence v3.0)',
};
export const LIZENZ_ROUTE = 'Routenergebnisse: CC BY-SA 4.0';

/** Belege zu einer Station: woher die Durchfahrt laut Betreiber oder die Pkw-Freigabe am Lkw-Ladepark stammt */
export function belege(s) {
  const liste = [];
  [s.opInfo, s.pkwOk].forEach((x) => {
    if (x && x.quelle && !liste.some((b) => b.text === x.quelle)) liste.push({ text: x.quelle, url: x.url || null });
  });
  return liste;
}

/** stationen: alle ausgegebenen Stationen. landSrc: { FR: 'irve', … } und stand: { DE: '2026-12-08', … } */
export function quellen(dienstQuelle, stationen, landSrc = {}, stand = {}) {
  const liste = [dienstQuelle, LIZENZ_ROUTE];
  const dazu = (t) => { if (t && !liste.includes(t)) liste.push(t); };
  stationen.forEach((s) => {
    const datum = stand[s.cc] ? ', Stand ' + stand[s.cc].split('-').reverse().join('.') : '';
    if (s.zusatz) dazu('Einzelne Ladeparks: Angaben der Betreiber');
    else if (SRC_QUELLE[s.src]) dazu(SRC_QUELLE[s.src] + datum);
    else {
      const t = LAND_QUELLE[s.cc] || SRC_QUELLE[landSrc[s.cc]];
      if (!t) throw new Error('Quellenangabe fehlt: ' + s.cc);
      dazu(t + datum);
    }
    if (s.afir && s.afir.src) dazu(`Preise und Angaben von ${s.afir.src.label} (${s.afir.src.lic})`);
    belege(s).forEach((b) => dazu('Betreiberangabe: ' + b.text));
  });
  if (stationen.length) dazu('Bewertungen: Nutzer von Gespann-Lader');
  return liste;
}
