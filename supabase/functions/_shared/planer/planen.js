// Ladestopps entlang einer Route planen. Reine Rechnung: kein Netz, kein Speicher, keine Uhrzeit.
import { etappeKm } from './einheiten.js';
import { Strecke } from './strecke.js';
import { fahrtrichtung } from './fahrtrichtung.js';
import { erlaubt, effStatus, statusOf, statusQuelle, bestPrice, rang, anbieter, adhocKleiner, nurEinmalGruen, korrAktiv, inoffiziell, RANG_UNBEWERTET, STATUS_TEXT } from './regeln.js';
import { belege, quellen } from './quellen.js';

export const FENSTER_AB = 0.6;     // Suchfenster: 60–100 % der Etappe
export const UMWEG_FAKTOR = 1.3;   // Straße statt Luftlinie zur Station, je Hin- und Rückweg
const MIN_GEWINN_KM = 5;           // Stopps, die weniger Reichweite bringen, kommen zuletzt (außer das Ziel ist damit erreichbar)
const STUFEN = [90, 100];
const MAX_ALTERNATIVEN = 2;   // dazu eine unbewertete, wenn beide schon eine Farbe haben
const MAX_JE_ANBIETER = 2;    // Stopp und Alternativen zusammen, solange andere Anbieter erreichbar sind

const OHNE_PLATZ = 99, RANG_ABKOPPELN = 3;
const NUR_AUF_WUNSCH = ['tesla']; // mit Rangliste gemieden, wenn sie nicht darin stehen

const r1 = (x) => Math.round(x * 10) / 10, r5 = (x) => Math.round(x * 1e5) / 1e5; // r5: Rechenwerte, erst die Anzeige rundet

/** Stationen der Strecke zuordnen; die der Gegenfahrbahn und anderer Autobahnen fallen weg */
function kandidaten(stationen, strecke, e) {
  const kand = [];
  stationen.forEach((s) => {
    if (!erlaubt(s, e)) return;
    const st = strecke.naechste(s.lat, s.lon, e.maxAbstandKm);
    if (!st) return;
    const richtung = fahrtrichtung(s, st, strecke);
    if (richtung === 'gegen' || richtung === 'fremd') return;
    const r = rang(s), platz = e.anbieterRang.indexOf(anbieter(s)), einzeln = nurEinmalGruen(s);
    const meiden = e.anbieterRang.length > 0 && platz < 0 && NUR_AUF_WUNSCH.includes(anbieter(s));
    kand.push({
      s, km: st.km, v: st.v, abstand: st.abstandKm, u: st.abstandKm * UMWEG_FAKTOR, rang: r, richtung, unklar: richtung === 'unklar',
      note: Math.min(r, RANG_UNBEWERTET + 1),      // Bewertung ohne die Reihenfolge ERSATZ
      platz: platz < 0 ? OHNE_PLATZ : platz,       // Platz in der Rangliste, 0 = wichtigster Anbieter
      einzeln, weicht: einzeln && platz < 0 && !meiden, // Durchfahrt nur einmal gemeldet; weicht bevorzugten Anbietern
      meiden,                                      // nur, wenn es sonst einen Stopp mehr, eine Lücke oder Abkoppeln gäbe
    });
  });
  return kand.sort((a, b) => a.v - b.v || (a.s.key < b.s.key ? -1 : 1)).map((k, i) => Object.assign(k, { i }));
}

/**
 * Ein bevorzugter Anbieter geht vor eine nur einmal gemeldete Durchfahrt, wenn es bei ihm nach den Bewertungen ohne Abkoppeln geht
 * und nicht nur bei ihm die Fahrtrichtung unklar ist.
 */
const verdraengt = (p, k, platz = p.platz) => platz < OHNE_PLATZ && k.weicht && p.rang < RANG_ABKOPPELN && p.unklar <= k.unklar;

/**
 * Ist die Lösung a höchstens so aufwendig und mindestens so gut wie b? Kein Stopp mehr, keine Lücke, die Bewertungen der Reihe
 * nach (schlechteste zuerst) nirgends schlechter, nicht öfter abkoppeln oder „Fahrtrichtung prüfen“. Eine nur einmal gemeldete
 * Durchfahrt zählt dabei wie „wenig los“, gemiedene Anbieter am schlechtesten, damit andere sie ersetzen können.
 */
function nichtSchlechter(a, b) {
  if (!a.ok && (b.ok || a.bis < b.bis)) return false;
  const noten = (l) => l.kette.map((k) => (k.meiden ? RANG_UNBEWERTET + 2 : k.weicht ? RANG_ABKOPPELN - 1 : k.note)).sort((x, y) => y - x);
  const unklare = (l) => l.kette.filter((k) => k.unklar).length, abkoppeln = (l) => l.kette.filter((k) => k.rang === RANG_ABKOPPELN).length;
  const nb = noten(b);
  return a.kette.length <= b.kette.length && unklare(a) <= unklare(b) && abkoppeln(a) <= abkoppeln(b) && noten(a).every((n, i) => n <= nb[i]);
}

class Loeser {
  /**
   * standard: Ladestand in %, bis zu dem an jedem Stopp ohne eigene Vorgabe geladen wird. ohne: Löser ohne Rangliste der
   * Anbieter. Ist er angegeben, gilt die Rangliste, aber an jeder Stelle nur, soweit die Lösung nicht schlechter wird als seine.
   */
  constructor(kand, zielV, e, standard, ohne = null) {
    Object.assign(this, { kand, zielV, e, standard, ohne, merke: new Map() });
  }
  stufe(k) { return this.e.ladenBisStopp[k.s.key] || this.standard; }
  weite(soc) { return etappeKm(this.e.kapazitaetKwh, this.e.kwh100, soc, this.e.ankunftSoc); }

  /** So weit kommt man, wenn man an k lädt */
  bis(k) { return k.v - k.u + this.weite(this.stufe(k)); }
  /** Vorrang nach Lage: bewertet im Fenster → unbewertet im Fenster → bewertet davor → unbewertet davor; kaum Gewinn zuletzt */
  zone(ab, soc, k) {
    const lohnt = this.bis(k) >= ab.v - ab.u + this.weite(soc) + MIN_GEWINN_KM || this.bis(k) >= this.zielV;
    return (lohnt ? 0 : 4) + (this.imFenster(ab, soc, k) ? 0 : 2) + (k.rang >= RANG_UNBEWERTET ? 1 : 0);
  }

  /** Liegt k im Suchfenster, also nicht zu früh in der Etappe? */
  imFenster(ab, soc, k) { return k.v - ab.v + ab.u + k.u >= FENSTER_AB * this.weite(soc); }

  /**
   * Erreichbare Stationen ab einer Stelle, beste zuerst. ab: { v, u, i } (i = Index der Station, -1 = Start)
   * platz: Platz einer Station in der Rangliste, nur mit Rangliste
   */
  auswahl(ab, soc, platz = (k) => k.platz) {
    const grenze = ab.v - ab.u + this.weite(soc);
    // Bei gleicher Bewertung geht eine sichere Fahrtrichtung vor, dann die Rangliste, dann die Reichweite.
    const liste = this.kand
      .filter((k) => k.v > ab.v && k.v + k.u <= grenze && this.bis(k) > grenze)
      .map((k) => ({ k, zone: this.zone(ab, soc, k) }))
      .sort((a, b) => (this.ohne && a.k.meiden - b.k.meiden) || a.zone - b.zone || (this.ohne && (a.k.note - b.k.note || a.k.unklar - b.k.unklar || platz(a.k) - platz(b.k))) || a.k.rang - b.k.rang || a.k.unklar - b.k.unklar || (b.k.v - 2 * b.k.u) - (a.k.v - 2 * a.k.u) || (a.k.s.key < b.k.s.key ? -1 : 1));
    // Bevorzugte Anbieter im selben Teil der Etappe vor die erste nur einmal gemeldete Durchfahrt ziehen
    const i = this.ohne ? liste.findIndex((x) => x.k.weicht) : -1;
    if (i >= 0) {
      const vor = liste.slice(i + 1).filter((x) => x.zone >> 1 === liste[i].zone >> 1 && verdraengt(x.k, liste[i].k, platz(x.k)));
      return [...liste.slice(0, i), ...vor, ...liste.slice(i).filter((x) => !vor.includes(x))].map((x) => x.k);
    }
    return liste.map((x) => x.k);
  }

  /** Beste Kette von Stopps bis zum Ziel; ohne Lösung die am weitesten reichende */
  ab(ab, soc) {
    const grenze = ab.v - ab.u + this.weite(soc);
    if (this.zielV <= grenze) return { ok: true, kette: [], bis: this.zielV };
    const sonst = this.ohne && this.ohne.ab(ab, soc);
    let weiteste = { ok: false, kette: [], bis: grenze };
    const liste = this.auswahl(ab, soc), direkt = new Set(liste);
    for (const k of liste) {
      const rest = this.abStation(k);
      // Ist der übernächste Stopp auch ohne k erreichbar, bringt k nur einen zusätzlichen Halt: weglassen
      const kette = direkt.has(rest.kette[0]) ? rest.kette : [k, ...rest.kette];
      if (sonst) {
        const mit = { ok: rest.ok, kette, bis: rest.bis };
        if (nichtSchlechter(mit, sonst)) return mit;
        continue;
      }
      if (rest.ok) return { ok: true, kette, bis: rest.bis };
      if (rest.bis > weiteste.bis) weiteste = { ok: false, kette, bis: rest.bis };
    }
    return sonst || weiteste;
  }
  abStation(k) {
    if (!this.merke.has(k.i)) this.merke.set(k.i, this.ab(k, this.stufe(k)));
    return this.merke.get(k.i);
  }
}

const START = { v: 0, u: 0, i: -1 };

/**
 * Kleine Anbieter mit günstigem Preis ohne Vertrag nach vorn: Bei gleicher Bewertung und Fahrtrichtung rückt der günstigste vor
 * alle, die mit den Tarifen des Nutzers teurer sind oder deren Preis unbekannt ist. Nur einer je Gruppe, damit daneben Platz für
 * die Rangliste bleibt. darf(a): kostet keinen zusätzlichen Stopp.
 */
function guenstigeVor(liste, gruppe, tarife, darf) {
  const aus = [...liste], bester = new Map();
  liste.forEach((a) => {
    const p = adhocKleiner(a.s), g = gruppe(a);
    if (p != null && (!bester.has(g) || p < bester.get(g).p) && darf(a)) bester.set(g, { a, p });
  });
  bester.forEach(({ a, p }, g) => {
    const von = aus.indexOf(a);
    const nach = aus.findIndex((x) => { const q = bestPrice(x.s, tarife); return gruppe(x) === g && (q == null || q > p + 1e-9); });
    if (nach >= 0 && nach < von) { aus.splice(von, 1); aus.splice(nach, 0, a); }
  });
  return aus;
}

/**
 * Alternativen zum Stopp aus andere (beste zuerst). Höchstens MAX_JE_ANBIETER vom selben Anbieter, den Stopp mitgezählt;
 * gibt es keinen anderen, wird trotzdem aufgefüllt. Haben beide eine Farbe, kommt eine dritte, unbewertete dazu, damit
 * sie jemand bewerten kann – nur wenn gutLiegend(a) und nie über die Grenze je Anbieter.
 */
function alternativen(stopp, andere, gutLiegend) {
  const anzahl = new Map([[anbieter(stopp.s), 1]]), wahl = [];
  const frei = (a) => (anzahl.get(anbieter(a.s)) || 0) < MAX_JE_ANBIETER;
  const nimm = (a) => { wahl.push(a); anzahl.set(anbieter(a.s), (anzahl.get(anbieter(a.s)) || 0) + 1); };
  andere.forEach((a) => { if (wahl.length < MAX_ALTERNATIVEN && frei(a)) nimm(a); });
  andere.forEach((a) => { if (wahl.length < MAX_ALTERNATIVEN && !wahl.includes(a)) nimm(a); });
  wahl.sort((a, b) => andere.indexOf(a) - andere.indexOf(b));
  if (wahl.length === MAX_ALTERNATIVEN && wahl.every((a) => a.rang < RANG_UNBEWERTET)) {
    const neu = andere.filter((a) => a.rang >= RANG_UNBEWERTET && frei(a) && gutLiegend(a)).sort((a, b) => a.unklar - b.unklar)[0];
    if (neu) nimm(neu);
  }
  return wahl;
}

/** Besser bewertet? Unter unbewerteten zählt die Reihenfolge ERSATZ, aber nie gegen die Rangliste des Nutzers */
const besser = (a, b) => !a.meiden && !verdraengt(b, a) && (a.note < b.note || (a.note === b.note && a.platz <= b.platz && a.rang < b.rang));

/** Was bringt mehr Laden an diesem Stopp? Liste der Vorteile gegenüber der Kette ohne die Änderung */
function vorteile(neu, alt) {
  const v = [];
  if (neu.ok && !alt.ok) v.push('schliesst-luecke');
  if (neu.ok && alt.ok) {
    if (neu.kette.length < alt.kette.length) v.push('spart-stopp');
    if (neu.kette.length && neu.kette.length <= alt.kette.length && besser(neu.kette[0], alt.kette[0])) v.push('bessere-station');
  }
  return v;
}

function stationsHinweise(k) {
  const h = [], status = effStatus(k.s), quelle = statusQuelle(k.s);
  if (!status) h.push({ typ: 'unbewertet', text: 'Unbewertet: Noch niemand hat gemeldet, ob es hier mit Anhänger geht.' });
  if (k.einzeln) h.push({ typ: 'einzeln', text: 'Durchfahrt bisher nur von einer Person gemeldet.' });
  if (inoffiziell(k.s)) h.push({ typ: 'inoffiziell', text: 'Durchfahrt nicht offiziell: von Nutzern gemeldet, vom Betreiber nicht bestätigt.' });
  if (status === 'eng') h.push({ typ: 'eng', text: 'Ohne Abkoppeln nur, wenn wenig los ist.' });
  if (status === 'nein') h.push({ typ: 'abkoppeln', text: 'Hier musst du den Anhänger abkoppeln.' });
  if (quelle === 'betreiber') h.push({ typ: 'laut-betreiber', text: 'Durchfahrt laut Betreiber, nicht von Nutzern bewertet.' });
  if (quelle === 'abgeleitet') h.push({ typ: 'abgeleitet', text: 'Lkw-Ladepark mit Freigabe für Pkw, nicht von Nutzern bewertet.' });
  if (k.unklar) h.push({ typ: 'fahrtrichtung', text: 'Fahrtrichtung prüfen: Die Station liegt vielleicht an der Gegenfahrbahn.' });
  if (!k.s.h24 && k.s.hours) h.push({ typ: 'oeffnungszeiten', text: 'Nicht rund um die Uhr geöffnet: ' + k.s.hours });
  return h;
}

function stationsAusgabe(k, e) {
  const s = k.s, status = effStatus(s);
  return {
    key: s.key, land: s.cc, lat: s.lat, lon: s.lon, name: s.name || s.op, betreiber: s.op, anbieter: anbieter(s), adresse: s.addr, ort: s.city,
    kw: s.kw, ladepunkte: s.n,
    status: status || 'unbewertet', statusText: status ? STATUS_TEXT[status] : 'Unbewertet',
    statusQuelle: statusQuelle(s), vonNutzernBewertet: !!statusOf(s) && !korrAktiv(s),
    preisAb: bestPrice(s, e.tarife),
    verbrauchKm: r5(k.v), zufahrtKm: r5(k.u), // zum Nachrechnen der Ladestände, wenn eine Alternative übernommen wird
    km: r1(k.km), abstandRouteKm: r1(k.abstand), abstandAutobahnKm: s.mw == null ? null : s.mw,
    fahrtrichtung: k.richtung, // 'beide' (Autohof, Gewerbegebiet), 'eigene' (Raststätte auf der eigenen Seite) oder 'unklar'
    hinweise: stationsHinweise(k),
    belege: belege(s), // Quellen zu Betreiberangabe und Pkw-Freigabe, wie in der Detailansicht der Karte
  };
}

/**
 * eingaben: Ergebnis von pruefeEingaben(). route: siehe routendienst.js. stationen: Ergebnis von baueStationen().
 * meta: { dienstQuelle, landSrc, stand, laenderMitDaten }
 */
export function plane({ eingaben: e, route, stationen, meta }) {
  const strecke = new Strecke(route);
  const kand = kandidaten(stationen, strecke, e);
  const zielV = strecke.verbrauchKm;
  const voll = etappeKm(e.kapazitaetKwh, e.kwh100, 100, 0);
  const macheLoeser = (standard) => new Loeser(kand, zielV, e, standard, e.anbieterRang.length ? new Loeser(kand, zielV, e, standard) : null);
  const loeser = macheLoeser(e.ladenBis);
  const plan = loeser.ab(START, e.startSoc);
  const benutzt = new Set();
  const zeige = (k) => { benutzt.add(k.s); return stationsAusgabe(k, e); };

  /** Kette in Stopps mit Etappe und Ladestand umrechnen */
  const alsStopps = (kette, ab, soc, stufe) => {
    let von = ab, s = soc;
    return kette.map((k) => {
      const etappe = k.v - von.v + von.u + k.u;
      const stopp = {
        station: zeige(k), etappeKm: r1(etappe), umwegKm: r1(2 * k.u),
        ankunftSoc: r1(s - (etappe / voll) * 100), ladenBis: stufe(k),
      };
      von = k; s = stufe(k);
      return stopp;
    });
  };
  const amZiel = (kette, ab, soc, stufe) => {
    const k = kette.length ? kette[kette.length - 1] : ab, s = kette.length ? stufe(k) : soc;
    const etappe = zielV - k.v + k.u;
    return { etappeKm: r1(etappe), ankunftSoc: r1(s - (etappe / voll) * 100) };
  };
  const stufe = (k) => loeser.stufe(k);

  /** Wo es nicht weitergeht: letzter = letzte erreichte Stelle */
  const lueckeNach = (letzter, soc) => {
    const grenze = letzter.v - letzter.u + loeser.weite(soc);
    const naechster = kand.find((k) => k.v > letzter.v && k.v + k.u > grenze);
    const zielNaeher = !naechster || zielV <= naechster.v + naechster.u;
    const kmBeiV = (v) => { // Reichweite endet nie auf der Fähre, daher genügt die erste passende Stelle
      const i = strecke.v.findIndex((x) => x >= v);
      return i <= 0 ? (i === 0 ? 0 : strecke.laengeKm) : strecke.km[i] - (strecke.v[i] - v);
    };
    return {
      vonKm: r1(letzter === START ? 0 : letzter.km), reichweiteBisKm: r1(kmBeiV(Math.max(0, grenze))),
      naechsteStationKm: zielNaeher ? null : r1(naechster.km),
      fehlendeKm: r1((zielNaeher ? zielV : naechster.v + naechster.u) - grenze),
      text: 'Lücke: Mit diesen Einstellungen ist ab hier keine passende Station erreichbar. Das ist keine fahrbare Planung.',
    };
  };

  const stopps = alsStopps(plan.kette, START, e.startSoc, stufe);
  const folgen = new Set(); // Stationen aus den Alternativen und ihren Folgen

  // Alternativen an jeder Stelle, an der ein Stopp stehen kann. Schlüssel: Stopp davor | Ladestand dort | Stopp.
  // Jede Alternative hat eine Folge, deren Stopps wieder Alternativen brauchen: Die Reihen werden der Reihe nach abgearbeitet.
  const auswege = new Map(), reihen = [];
  /** kette[j] nach ab (Ladestand soc). l: Löser der Kette, loesung: ihr Ergebnis { ok, bis } */
  const auswegeAn = (l, ab, soc, kette, j, loesung) => {
    const k = kette[j], schluessel = (ab === START ? '' : ab.s.key) + '|' + soc + '|' + k.s.key;
    if (auswege.has(schluessel)) return auswege.get(schluessel);
    // Alternativen: nächstbeste Stationen, mit denen es danach auch weitergeht (Auswahl siehe alternativen())
    // Rangliste und günstiger Preis ziehen eine Station nur vor, wenn sie keinen zusätzlichen Stopp kostet (bei einer Lücke:
    // wenn man damit genauso weit kommt)
    const ohneMehr = (a) => (loesung.ok ? l.abStation(a).ok && l.abStation(a).kette.length <= kette.length - j - 1 : l.abStation(a).bis >= loesung.bis);
    let andere = l.auswahl(ab, soc, (a) => (a.platz < OHNE_PLATZ && ohneMehr(a) ? a.platz : OHNE_PLATZ)).filter((a) => a !== k && !a.meiden && (!loesung.ok || l.abStation(a).ok));
    andere = guenstigeVor(andere, (a) => l.zone(ab, soc, a) + '|' + a.note + '|' + a.unklar, e.tarife, ohneMehr);
    // Ist die Fahrtrichtung des Stopps unklar, zuerst eine Station nennen, die sicher erreichbar ist
    if (k.unklar) andere.sort((a, b) => a.unklar - b.unklar);
    const gutLiegend = (a) => l.imFenster(ab, soc, a) && ohneMehr(a);
    // folge: So geht es weiter, wenn man sie übernimmt. Ohne Lösung mit der Lücke, die dann bleibt.
    const liste = alternativen(k, andere, gutLiegend).map((a) => {
      const rest = l.abStation(a), letzter = rest.kette[rest.kette.length - 1] || a;
      [a, ...rest.kette].forEach((x) => folgen.add(x));
      reihen.push({ l, ab: a, soc: l.stufe(a), kette: rest.kette, stufeVon: (x) => l.stufe(x), loesung: rest });
      return {
        a, ladenBis: l.stufe(a), folge: rest.kette.map((x) => ({ key: x.s.key, ladenBis: l.stufe(x) })),
        luecke: rest.ok ? null : lueckeNach(letzter, l.stufe(letzter)),
      };
    });
    auswege.set(schluessel, liste);
    return liste;
  };

  let angebotSchliesst = false;
  plan.kette.forEach((k, n) => {
    const ab = n ? plan.kette[n - 1] : START, soc = n ? stufe(ab) : e.startSoc;
    stopps[n].alternativen = auswegeAn(loeser, ab, soc, plan.kette, n, plan)
      .map(({ a, ladenBis, folge, luecke }) => Object.assign(zeige(a), { ladenBis, folge, luecke }));

    // Angebote: hier bis 90 oder 100 % laden, wenn es etwas bringt. Folgestopps werden neu gerechnet.
    let alt = { ok: plan.ok, kette: plan.kette.slice(n + 1) };
    stopps[n].angebote = [];
    STUFEN.filter((L) => L > stufe(k)).forEach((L) => {
      const neu = loeser.ab(k, L), v = vorteile(neu, alt);
      if (!v.length) return;
      if (v.includes('schliesst-luecke')) angebotSchliesst = true;
      reihen.push({ l: loeser, ab: k, soc: L, kette: neu.kette, stufeVon: stufe, loesung: neu });
      stopps[n].angebote.push({
        ladenBis: L, vorteile: v,
        folgestopps: alsStopps(neu.kette, k, L, stufe), ziel: amZiel(neu.kette, k, L, stufe),
      });
      alt = neu; // 100 % nur zusätzlich anbieten, wenn es noch mehr bringt als 90 %
    });
  });

  let luecke = null, mehrLaden = null;
  if (!plan.ok) {
    const letzter = plan.kette.length ? plan.kette[plan.kette.length - 1] : START;
    const soc = plan.kette.length ? stufe(letzter) : e.startSoc;
    luecke = lueckeNach(letzter, soc);
    // Reicht mehr Laden an einem Stopp nicht, dann an mehreren, je Stopp nur so viel wie nötig
    for (const L of angebotSchliesst ? [] : STUFEN) {
      const l = macheLoeser(L), p = l.ab(START, e.startSoc);
      if (!p.ok) continue;
      const noetig = new Map(p.kette.map((k, n) => {
        const danach = p.kette[n + 1], bedarf = danach ? danach.v - k.v + k.u + danach.u : zielV - k.v + k.u;
        return [k, [stufe(k), ...STUFEN].find((x) => x >= stufe(k) && l.weite(x) >= bedarf)];
      }));
      const st = (k) => noetig.get(k);
      reihen.push({ l, ab: START, soc: e.startSoc, kette: p.kette, stufeVon: st, loesung: p });
      mehrLaden = { stopps: alsStopps(p.kette, START, e.startSoc, st), ziel: amZiel(p.kette, START, e.startSoc, st) };
      break;
    }
  }

  // Auch die neuen Reihen, die dabei dazukommen
  for (let i = 0; i < reihen.length; i++) {
    const { l, ab, soc, kette, stufeVon, loesung } = reihen[i];
    kette.forEach((k, j) => auswegeAn(l, j ? kette[j - 1] : ab, j ? stufeVon(kette[j - 1]) : soc, kette, j, loesung));
  }

  const genannt = new Set(stopps.flatMap((s) => [s.station.key, ...s.alternativen.map((a) => a.key)]));
  const weitere = [...folgen].filter((k) => !genannt.has(k.s.key)).map(zeige);

  const hinweise = [];
  const abschnitte = new Map();
  route.laender.forEach(([a, b, cc]) => {
    if (cc.some((c) => c !== 'AT' && meta.laenderMitDaten.includes(c))) return;
    const land = cc.includes('AT') ? 'AT' : cc[0] || null;
    if (!abschnitte.has(land)) abschnitte.set(land, []);
    abschnitte.get(land).push({ vonKm: r1(strecke.km[a]), bisKm: r1(strecke.km[b]) });
  });
  abschnitte.forEach((liste, land) => hinweise.push({
    typ: 'keine-daten', land, abschnitte: liste,
    text: land === 'AT' ? 'Österreich: keine Daten für die Planung. Stationen dort zeigt nur die Karte.' : 'Auf einem Teil der Route liegen keine Stationsdaten vor.',
  }));
  const faehreKm = strecke.laengeKm - strecke.verbrauchKm;
  if (faehreKm > 0.5) hinweise.push({ typ: 'faehre', text: 'Die Route enthält eine Fähre oder einen Autozug. Diese Kilometer zählen nicht zum Verbrauch.' });
  hinweise.push({ typ: 'pkw-route', text: 'Route für Pkw ohne Anhänger: Verbote, Höhen, Breiten und Gewichte für Gespanne sind nicht berücksichtigt.' });
  hinweise.push({ typ: 'verbrauch', text: 'Gerechnet mit gleichbleibendem Verbrauch, ohne Steigung, Wind und Kälte.' });

  return {
    status: plan.ok ? 'ok' : 'luecke',
    route: { km: r1(strecke.laengeKm), faehreKm: r1(faehreKm), linie: strecke.linie() }, // linie: [[lon, lat], …] für die Karte
    stopps,
    ziel: plan.ok ? amZiel(plan.kette, START, e.startSoc, stufe) : null,
    luecke, mehrLaden, hinweise,
    weitere, // Stationen aus alternativen und auswege, die sonst nirgends stehen
    // Für Stopps ohne eigene Liste: „Stopp davor|Ladestand dort|Stopp“ → Alternativen, Stationen über ihren Schlüssel
    auswege: Object.fromEntries([...auswege].filter(([, liste]) => liste.length)
      .map(([s, liste]) => [s, liste.map(({ a, ladenBis, folge, luecke }) => ({ key: a.s.key, ladenBis, folge, luecke }))])),
    rechnung: { vollKm: r5(voll), zielVerbrauchKm: r5(zielV), startSoc: e.startSoc, ankunftSoc: e.ankunftSoc },
    quellen: quellen(meta.dienstQuelle, [...benutzt], meta.landSrc, meta.stand),
  };
}
