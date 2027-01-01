/* Gespann-Lader Pro – Ladestopps entlang einer Route planen (Oberfläche)
 * Wird von app.js nur in der App mit eigener Kennung geladen (startPro). Gerechnet wird in der Edge Function „route-planen“,
 * hier wird nur gefragt und gezeigt. Konzept: docs/gespann-lader-pro.md
 */
(function () {
  'use strict';
  const G = window.GL_PRO;
  if (!G) return;
  const { L, esc, toast, store, norm, fmtKm, fmtEur, DEC, COLORS, STATUS_TXT, dotHtml } = G;
  const $ = (s) => document.querySelector(s);

  // <rein> Reine Funktionen ohne Seite und ohne Netz (Tests: tests/planer/pro-oberflaeche.test.js)
  /** Zahl aus einem Eingabefeld, Komma oder Punkt; null = keine Zahl oder außerhalb der Grenzen */
  function zahl(text, min, max) {
    const t = String(text == null ? '' : text).trim().replace(',', '.');
    const x = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
    return x >= min && x <= max ? x : null;
  }
  const GRENZEN = { startSoc: [1, 100], kapazitaetKwh: [10, 300], kwh100: [9, 200], mikwh: [0.3, 7] };
  /** Formular in die Anfrage umwandeln: { anfrage } oder { fehlt: Feldname } */
  function alsAnfrage(f, filter) {
    if (!f.start) return { fehlt: 'start' };
    if (!f.ziel) return { fehlt: 'ziel' };
    const startSoc = zahl(f.startSoc, ...GRENZEN.startSoc), kapazitaetKwh = zahl(f.akku, ...GRENZEN.kapazitaetKwh), wert = zahl(f.verbrauch, ...GRENZEN[f.einheit]);
    if (startSoc == null) return { fehlt: 'startSoc' };
    if (kapazitaetKwh == null) return { fehlt: 'akku' };
    if (wert == null) return { fehlt: 'verbrauch' };
    const punkt = (o) => ({ lat: o.lat, lon: o.lon });
    return { anfrage: Object.assign({ start: punkt(f.start), ziel: punkt(f.ziel), startSoc, kapazitaetKwh, verbrauch: { wert, einheit: f.einheit }, ankunftSoc: f.ankunftSoc, maxAbstandKm: f.maxAbstandKm },
      f.anbieterRang && f.anbieterRang.length ? { anbieterRang: f.anbieterRang } : {}, filter) };
  }
  // Bevorzugte Anbieter: feste Kennungen wie MARKEN in regeln.js (Test: tests/planer/anbieter-rang.test.js), nach Namen sortiert
  const ANBIETER = [['aldi', 'ALDI'], ['allego', 'Allego'], ['aral', 'Aral pulse / bp pulse'], ['circle-k', 'Circle K'], ['eon', 'E.ON'], ['electra', 'Electra'],
    ['enbw', 'EnBW'], ['ewe-go', 'EWE Go'], ['fastned', 'Fastned'], ['greenway', 'GreenWay'], ['ionity', 'IONITY'], ['kaufland', 'Kaufland'], ['lidl', 'Lidl'],
    ['mer', 'Mer'], ['shell', 'Shell'], ['tesla', 'Tesla'], ['totalenergies', 'TotalEnergies'], ['vattenfall', 'Vattenfall']];
  const MAX_RANG = 5;
  const anbieterName = (id) => (ANBIETER.find((a) => a[0] === id) || [id, id])[1];
  /** Gespeicherte Liste bereinigen: nur bekannte Kennungen, keine doppelt, höchstens MAX_RANG */
  const rangSauber = (liste) => (Array.isArray(liste) ? liste : []).filter((id, i, a) => ANBIETER.some((x) => x[0] === id) && a.indexOf(id) === i).slice(0, MAX_RANG);
  /** Neue Liste, in der der Anbieter von Platz von auf Platz nach steht */
  function rangVerschiebe(liste, von, nach) {
    const neu = [...liste];
    if (!(von in neu) || !(nach in neu)) return neu;
    neu.splice(nach, 0, neu.splice(von, 1)[0]);
    return neu;
  }
  /** Kurzfassung für den Knopf: die ersten drei Namen */
  const rangText = (liste) => liste.slice(0, 3).map((id, i) => (i + 1) + '. ' + anbieterName(id)).join(' · ') + (liste.length > 3 ? ' +' + (liste.length - 3) : '');
  /** Was gerade gilt: der Plan selbst, ein angetipptes Angebot (wahl = { stopp, ladenBis }) oder „an mehreren Stopps mehr laden“ (wahl = 'mehr') */
  function ansicht(plan, wahl) {
    const a = gewaehlt(plan, wahl);
    return Object.assign({}, a, { stopps: mitAuswegen(plan, a.stopps) });
  }
  function gewaehlt(plan, wahl) {
    if (wahl === 'mehr' && plan.mehrLaden) return { stopps: plan.mehrLaden.stopps, ziel: plan.mehrLaden.ziel, luecke: null };
    const s = wahl && plan.stopps[wahl.stopp], a = s && (s.angebote || []).find((x) => x.ladenBis === wahl.ladenBis);
    if (!a) return { stopps: plan.stopps, ziel: plan.ziel, luecke: plan.luecke };
    const davor = plan.stopps.slice(0, wahl.stopp);
    return { stopps: davor.concat(Object.assign({}, s, { ladenBis: a.ladenBis, gewaehlt: true }), a.folgestopps), ziel: a.ziel, luecke: null };
  }
  /**
   * Stopps ohne eigene Alternativen (nach „90 % laden“ oder „Übernehmen“) bekommen die passenden aus plan.auswege.
   * Pläne von früher kennen das nicht.
   */
  function mitAuswegen(plan, stopps) {
    if (!plan.auswege || !plan.rechnung) return stopps;
    let davor = '', soc = plan.rechnung.startSoc, kenne = null;
    return stopps.map((s) => {
      const liste = plan.auswege[davor + '|' + soc + '|' + s.station.key];
      davor = s.station.key; soc = s.ladenBis;
      if (!liste || (s.alternativen && s.alternativen.length)) return s;
      kenne = kenne || bekannte(plan);
      return Object.assign({}, s, { alternativen: liste.filter((x) => kenne.has(x.key)).map((x) => Object.assign({}, kenne.get(x.key), x)) });
    });
  }
  /**
   * Nach mehrmaligem Tauschen stehen Stopps in Folgen, die der Server nicht durchgerechnet hat. Als Ersatz alle Alternativen,
   * die er kennt: zuerst die zu dieser Station, dann die übrigen, nächstgelegene zuerst. Ob sie aufgehen, rechnet tausche() nach.
   */
  function ersatz(plan, station) {
    const eigene = [], andere = [], m = new Set([station.key]);
    Object.entries(plan.auswege || {}).forEach(([k, liste]) => (k.endsWith('|' + station.key) ? eigene : andere).push(...liste));
    if (!eigene.length && !andere.length) return [];
    const kenne = bekannte(plan), weit = (x) => Math.abs(kenne.get(x.key).km - station.km);
    const da = (x) => kenne.has(x.key) && !m.has(x.key) && !!m.add(x.key);
    const zuerst = eigene.filter(da);
    return zuerst.concat(andere.filter(da).sort((a, b) => weit(a) - weit(b))).map((x) => Object.assign({}, kenne.get(x.key), x));
  }
  /**
   * Was am Stopp i angeboten wird: [Station, Plan nach dem Übernehmen], nur was aufgeht und nicht gesperrt ist (weg).
   * Bleibt nichts oder nur der Anbieter des Stopps, kommt Ersatz dazu. Pläne ohne Rechenwerte: nur zeigen.
   */
  function angebotene(plan, wahl, i, weg = new Set()) {
    const s = ansicht(plan, wahl).stopps[i];
    const pruefe = (a) => {
      const p = weg.has(a.key) ? null : tausche(plan, wahl, i, a.key);
      const geht = p ? !p.stopps.some((x, j) => j > i && weg.has(x.station.key)) : !plan.rechnung && !weg.has(a.key);
      return geht ? [a, p] : null;
    };
    const anders = ([a]) => a.anbieter !== s.station.anbieter;
    let aus = (s.alternativen || []).map(pruefe).filter(Boolean);
    if (!aus.some(anders)) {
      const da = new Set((s.alternativen || []).map((a) => a.key));
      for (const a of ersatz(plan, s.station)) {
        const x = da.has(a.key) ? null : pruefe(a);
        if (!x || (!anders(x) && aus.length >= 2)) continue;
        aus.push(x);
        if (anders(x)) break;
      }
      // Gibt es jetzt einen anderen Anbieter, bleibt höchstens eine Alternative vom selben wie der Stopp
      let gleiche = 0;
      if (aus.some(anders)) aus = aus.filter((x) => anders(x) || !gleiche++);
    }
    return aus;
  }
  /** Alle Stationen, die der Plan irgendwo nennt: Schlüssel → Station */
  function bekannte(plan) {
    const m = new Map(), nimm = (liste) => (liste || []).forEach((s) => {
      m.set(s.station.key, s.station);
      (s.alternativen || []).forEach((a) => { if (!m.has(a.key)) m.set(a.key, a); });
      (s.angebote || []).forEach((a) => nimm(a.folgestopps));
    });
    nimm(plan.stopps); nimm(plan.mehrLaden && plan.mehrLaden.stopps);
    (plan.weitere || []).forEach((s) => m.set(s.key, s));
    return m;
  }
  /** Ladestände einer Stoppliste nachrechnen, wie planen.js. null = eine Etappe ist zu lang; ziel null = Ziel nicht erreichbar */
  function rechne(r, stopps) {
    const rund = (x) => Math.round(x * 10) / 10, reicht = (soc) => soc >= r.ankunftSoc - 0.05;
    let v = 0, u = 0, soc = r.startSoc;
    const aus = [];
    for (const s of stopps) {
      const st = s.station, etappe = st.verbrauchKm - v + u + st.zufahrtKm, an = soc - (etappe / r.vollKm) * 100;
      if (!(st.verbrauchKm > v) || !reicht(an)) return null;
      aus.push(Object.assign({}, s, { etappeKm: rund(etappe), umwegKm: rund(2 * st.zufahrtKm), ankunftSoc: rund(an) }));
      v = st.verbrauchKm; u = st.zufahrtKm; soc = s.ladenBis;
    }
    const etappe = r.zielVerbrauchKm - v + u, an = soc - (etappe / r.vollKm) * 100;
    return { stopps: aus, ziel: reicht(an) ? { etappeKm: rund(etappe), ankunftSoc: rund(an) } : null };
  }
  /**
   * Alternative übernehmen: neuer Plan, in dem Stopp i durch die Station key ersetzt ist. Vom Rest bleibt so viel wie
   * möglich; wo der Akku nicht reicht, springt die Folge vom Server ein, ohne zusätzliche Halte. null = geht hier nicht. Der alte Stopp wird selbst zur Alternative.
   */
  function tausche(plan, wahl, i, key) {
    const r = plan.rechnung, jetzt = ansicht(plan, wahl), alt = jetzt.stopps[i], passt = (a) => a.key === key;
    const neu = alt && ((alt.alternativen || []).find(passt) || ersatz(plan, alt.station).find(passt));
    if (!r || !neu || jetzt.stopps.some((s) => s.station.key === key)) return null;
    const { folge, luecke, ladenBis, ...station } = neu;
    const kurz = (s) => ({ key: s.station.key, ladenBis: s.ladenBis });
    const ohneAngebot = (s) => Object.assign({}, s, { angebote: [], gewaehlt: false });
    const danach = jetzt.stopps.slice(i + 1), davor = jetzt.stopps.slice(0, i).map(ohneAngebot);
    const zurueck = Object.assign({}, alt.station, { ladenBis: alt.ladenBis, folge: danach.map(kurz), luecke: jetzt.luecke });
    const eintrag = (bis) => ({ station, ladenBis: bis, angebote: [], alternativen: [zurueck].concat((alt.alternativen || []).filter((a) => a.key !== key)) });
    const kenne = bekannte(plan);
    if (folge.some((x) => !kenne.has(x.key))) return null;
    const rest = folge.map((x) => {
      const da = jetzt.stopps.find((s) => s.station.key === x.key && s.ladenBis === x.ladenBis);
      return da ? ohneAngebot(da) : { station: kenne.get(x.key), ladenBis: x.ladenBis, angebote: [], alternativen: [] };
    });
    let l = null, neuer = null;
    // Zuerst alles behalten, dann immer weniger: die ersten j Stopps aus der Folge, danach die bisherigen ab Stelle m
    const hoechstens = Math.max(rest.length, danach.length);
    for (let m = 0; m <= danach.length && !neuer && !jetzt.luecke; m++) {
      for (let j = 0; j <= rest.length && j + danach.length - m <= hoechstens && !neuer; j++) {
        const x = rechne(r, davor.concat(eintrag(alt.ladenBis), rest.slice(0, j), danach.slice(m)));
        if (x && x.ziel) neuer = x;
      }
    }
    if (!neuer) {
      neuer = rechne(r, davor.concat(eintrag(ladenBis), rest));
      if (!neuer || (!neuer.ziel && !luecke)) return null;
      if (!neuer.ziel) l = luecke;
    }
    // Alle bekannten Stationen mitnehmen, damit sich jeder Tausch wieder zurücknehmen lässt
    return Object.assign({}, plan, { status: l ? 'luecke' : 'ok', stopps: neuer.stopps, ziel: neuer.ziel, luecke: l, mehrLaden: null, weitere: [...kenne.values()] });
  }
  // Hinweise, die allein an der Bewertung hängen, Texte wie stationsHinweise in planen.js
  const STATUS_HINWEIS = {
    unbewertet: 'Unbewertet: Noch niemand hat gemeldet, ob es hier mit Anhänger geht.', einzeln: 'Durchfahrt bisher nur von einer Person gemeldet.',
    inoffiziell: 'Durchfahrt nicht offiziell: von Nutzern gemeldet, vom Betreiber nicht bestätigt.', eng: 'Ohne Abkoppeln nur, wenn wenig los ist.',
    abkoppeln: 'Hier musst du den Anhänger abkoppeln.', 'laut-betreiber': 'Durchfahrt laut Betreiber, nicht von Nutzern bewertet.',
    abgeleitet: 'Lkw-Ladepark mit Freigabe für Pkw, nicht von Nutzern bewertet.',
  };
  /** Station aus einem gespeicherten Plan mit der Bewertung von jetzt ({ status, quelle, einzeln, inoffiziell }). jetzt = null: Stand des Plans. */
  function aktuell(station, jetzt) {
    if (!jetzt) return station;
    const { status, quelle, einzeln, inoffiziell } = jetzt;
    const typen = [status === 'unbewertet' && 'unbewertet', einzeln && 'einzeln', inoffiziell && 'inoffiziell', status === 'eng' && 'eng', status === 'nein' && 'abkoppeln',
      quelle === 'betreiber' && 'laut-betreiber', quelle === 'abgeleitet' && 'abgeleitet'].filter(Boolean);
    return Object.assign({}, station, { status, statusQuelle: quelle,
      hinweise: typen.map((typ) => ({ typ, text: STATUS_HINWEIS[typ] })).concat((station.hinweise || []).filter((h) => !STATUS_HINWEIS[h.typ])) });
  }
  /** Stationen, die in einem gespeicherten Plan stehen und inzwischen als ungeeignet bewertet sind (Schlüssel) */
  function gesperrt(plan, statusVon) {
    const alle = new Set();
    const nimm = (liste) => (liste || []).forEach((s) => {
      alle.add(s.station.key);
      (s.alternativen || []).forEach((a) => alle.add(a.key));
      (s.angebote || []).forEach((a) => nimm(a.folgestopps));
    });
    nimm(plan.stopps); nimm(plan.mehrLaden && plan.mehrLaden.stopps);
    (plan.weitere || []).forEach((s) => alle.add(s.key));
    return new Set([...alle].filter((k) => statusVon(k) === 'ungeeignet'));
  }
  /**
   * Ganze Route für Google Maps: Start, Ladestopps, Ziel. Maps nimmt je Link höchstens 9 Zwischenziele, längere Routen
   * werden geteilt. Jeder Teil beginnt am Ende des vorigen. von/bis: 0 = Start, 1 … n = Stopps, n + 1 = Ziel.
   */
  function routenLinks(linie, stopps) {
    if (!linie || linie.length < 2) return [];
    const pos = (lat, lon) => encodeURIComponent(lat.toFixed(5) + ',' + lon.toFixed(5)), a = linie[0], b = linie[linie.length - 1];
    const punkte = [pos(a[1], a[0])].concat(stopps.map((s) => pos(s.station.lat, s.station.lon)), pos(b[1], b[0])), teile = [];
    for (let von = 0; von < punkte.length - 1; von += 10) {
      const bis = Math.min(von + 10, punkte.length - 1), zwischen = punkte.slice(von + 1, bis);
      teile.push({ von, bis, url: 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + punkte[von] +
        '&destination=' + punkte[bis] + (zwischen.length ? '&waypoints=' + zwischen.join('%7C') : '') });
    }
    return teile;
  }
  // </rein>

  // ---------- Zustand ----------
  const FORM = 'gl-pro-form', PLAN = 'gl-pro-plan', OFFLINE = 'gl-pro-offline';
  const f = Object.assign({ startSoc: '100', akku: '', verbrauch: '', einheit: 'kwh100', ankunftSoc: 10, maxAbstandKm: 3 }, store(FORM) || {}, { start: null, ziel: null });
  f.anbieterRang = rangSauber(f.anbieterRang);
  const text = { start: '', ziel: '' };   // Text in den Ortsfeldern, auch wenn noch nichts gewählt ist
  let letzter = store(PLAN);              // { zeit, start, ziel, startSoc, anbieterRang, plan, vorschlag }, nur auf diesem Gerät; vorschlag = Plan vor dem ersten Tausch
  if (!letzter || !letzter.plan || !Array.isArray(letzter.plan.stopps) || !letzter.plan.route) letzter = null;
  let seite = null;                       // null (zu) | 'form' | 'rang' (Bevorzugte Anbieter) | 'plan'
  let wahl = (letzter && letzter.wahl) || null, karteFehlt = false, laeuft = null, fehler = null, loginNoetig = false, marken = [], scroll = 0;
  // Orte nicht merken: Start und Ziel stehen nur im letzten Plan, den man löschen kann
  const merkeForm = () => store(FORM, { startSoc: f.startSoc, akku: f.akku, verbrauch: f.verbrauch, einheit: f.einheit, ankunftSoc: f.ankunftSoc, maxAbstandKm: f.maxAbstandKm, anbieterRang: f.anbieterRang });

  // ---------- Texte ----------
  const VORTEIL = {
    'schliesst-luecke': L('schließt die Lücke', 'closes the gap'),
    'spart-stopp': L('spart einen Stopp', 'saves a stop'),
    'bessere-station': L('nächster Stopp besser bewertet', 'better rated next stop'),
  };
  // Der Server antwortet auf Deutsch; auf Englisch nach Art des Hinweises übersetzen
  const HINWEIS_EN = {
    unbewertet: 'Not rated: nobody has reported yet whether this works with a trailer.', einzeln: 'Drive-through reported by only one person so far.',
    inoffiziell: 'Drive-through not official: reported by users, not confirmed by the operator.', eng: 'Without unhitching only when it’s quiet.',
    abkoppeln: 'You have to unhitch the trailer here.', 'laut-betreiber': 'Drive-through according to the operator, not rated by users.',
    abgeleitet: 'Truck charging park open to cars, not rated by users.', fahrtrichtung: 'Check the direction: the station may be on the opposite carriageway.',
    faehre: 'The route includes a ferry or car train. These kilometres don’t count towards consumption.',
    'pkw-route': 'Route for cars without a trailer: bans, heights, widths and weights for trailers are not considered.',
    verbrauch: 'Calculated with constant consumption, without gradients, wind or cold.',
  };
  function hinweisText(h) {
    if (L(1, 0)) return h.text;
    if (h.typ === 'oeffnungszeiten') return 'Not open around the clock: ' + h.text.split(': ').slice(1).join(': ');
    if (h.typ === 'keine-daten') return h.land === 'AT' ? 'Austria: no data for planning. Stations there are only shown on the map.' : 'There is no station data for part of the route.';
    return HINWEIS_EN[h.typ] || h.text;
  }
  const quelleText = (t) => L(t, t.replace(', Stand ', ', as of ').replace('Routenergebnisse:', 'Route results:').replace('Bewertungen: Nutzer von Gespann-Lader', 'Ratings: Gespann-Lader users')
    .replace(/^Betreiberangabe: /, 'Operator information: ').replace(/^Preise und Angaben von /, 'Prices and information from '));
  const FEHLER = {
    abgelaufen: L('Deine Anmeldung gilt nicht mehr. Bitte melde dich im Konto ab und wieder an.', 'Your sign-in is no longer valid. Please sign out in your account and sign in again.'),
    'limit-konto': L('Du hast in den letzten 24 Stunden schon 20 Routen geplant. Bitte versuche es später noch einmal.', 'You have already planned 20 routes in the last 24 hours. Please try again later.'),
    'limit-gesamt': L('Gerade planen sehr viele. Bitte versuche es später noch einmal.', 'Many people are planning right now. Please try again later.'),
    'route-limit': L('Gerade planen sehr viele. Bitte versuche es in einer Minute noch einmal.', 'Many people are planning right now. Please try again in a minute.'),
    'route-keine-route': L('Zwischen Start und Ziel wurde keine Straßenverbindung gefunden.', 'No road connection was found between start and destination.'),
    eingabe: L('Eine Angabe passt nicht. Bitte prüfe deine Eingaben.', 'One of the values doesn’t fit. Please check your input.'),
    netz: L('Die Planung ist nicht erreichbar. Prüfe dein Internet oder versuche es später noch einmal.', 'Route planning can’t be reached. Check your internet or try again later.'),
    'nicht-erreichbar': L('Die Planung ist gerade nicht erreichbar. Bitte versuche es später noch einmal.', 'Route planning is unavailable right now. Please try again later.'),
  };
  const FEHLT = {
    start: L('Wähle einen Startort aus der Liste.', 'Pick a starting point from the list.'),
    ziel: L('Wähle ein Ziel aus der Liste.', 'Pick a destination from the list.'),
    startSoc: L('Ladestand beim Losfahren: 1 bis 100 %.', 'Charge level at departure: 1 to 100 %.'),
    akku: L('Akku: 10 bis 300 kWh.', 'Battery: 10 to 300 kWh.'),
    verbrauch: L('Verbrauch mit Anhänger: 9 bis 200 kWh/100 km oder 0,3 bis 7 mi/kWh.', 'Consumption with trailer: 9 to 200 kWh/100 km or 0.3 to 7 mi/kWh.'),
  };
  const pct = (x) => Math.round(x) + ' %';
  const wann = (t) => { try { return new Date(t).toLocaleString(L('de-DE', 'en-GB'), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const titel = (p) => p.start + ' → ' + p.ziel;
  const farbe = (st) => COLORS[st === 'unbewertet' ? 'open' : st] || COLORS.open;

  // Drei nach unten schmaler werdende Streifen (Rangliste) und drei gleich lange (Griff zum Ziehen)
  const streifen = (d) => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="' + d + '"/></svg>';
  const RANG_BILD = streifen('M4 7h16M7 12h10M10 17h4'), GRIFF_BILD = streifen('M5 7h14M5 12h14M5 17h14');

  // ---------- Formular ----------
  const seg = (id, werte, wert) => '<div class="seg" id="' + id + '">' + werte.map(([v, t]) => '<button type="button" data-v="' + v + '"' + (String(v) === String(wert) ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + t + '</button>').join('') + '</div>';
  function filterText() {
    const x = G.filter(), t = [L('ab ', 'from ') + x.minKw + ' kW', x.maxPreis == null ? L('Preis egal', 'any price') : L('bis ', 'up to ') + fmtEur(x.maxPreis)];
    if (x.maxPreis != null && x.preisUnbekanntAus) t.push(L('nur mit bekanntem Preis', 'only with a known price'));
    if (x.tarife.adac) t.push('ADAC');
    if (x.tarife.motion) t.push(L('IONITY-Abo', 'IONITY subscription'));
    if (x.tarife.enbwm) t.push(L('EnBW-Abo', 'EnBW subscription'));
    if (x.rangierenOk) t.push(L('ich rangiere sicher', 'I manoeuvre confidently'));
    return t.join(' · ');
  }
  function formHtml() {
    const ortFeld = (id, name, ph) => '<div class="fgroup pro-ort"><label class="lbl" for="p' + id + '">' + name + '</label><div class="pro-zeile"><input class="txt" id="p' + id + '" type="search" autocomplete="off" enterkeyhint="done" placeholder="' + ph + '" value="' + esc(text[id]) + '">' +
      (id === 'start' ? '<button type="button" class="btn ghost" id="phier" aria-label="' + L('Mein Standort', 'My location') + '">📍</button>' : '') + '</div><div class="pro-sugg" id="p' + id + 'liste" hidden></div></div>';
    const wert = (id, name, einheit, v, ph) => '<div class="fgroup"><label class="lbl" for="p' + id + '">' + name + '</label><div class="pro-wert"><input class="txt" id="p' + id + '" inputmode="decimal" autocomplete="off" maxlength="6" placeholder="' + ph + '" value="' + esc(v) + '"><span>' + einheit + '</span></div></div>';
    return (G.spende && !laeuft ? G.spende.frage() : '') +
      (letzter ? '<button type="button" class="pro-letzter" id="pletzter"><b>' + L('Letzter Plan: ', 'Last plan: ') + esc(titel(letzter)) + '</b><span>' + esc(wann(letzter.zeit)) + L(' · öffnen', ' · open') + '</span></button>' : '') +
      ortFeld('start', L('Start', 'Start'), L('Ort oder Ladestation', 'Place or charging station')) +
      ortFeld('ziel', L('Ziel', 'Destination'), L('Ort oder Ladestation', 'Place or charging station')) +
      '<div class="pro-zwei">' + wert('startSoc', L('Ladestand beim Losfahren', 'Charge at departure'), '%', f.startSoc, '100') + wert('akku', L('Akku, nutzbar', 'Usable battery'), 'kWh', f.akku, L('z. B. 77', 'e.g. 77')) + '</div>' +
      '<div class="pro-zwei breit">' + wert('verbrauch', L('Verbrauch', 'Consumption'), '', f.verbrauch, f.einheit === 'kwh100' ? L('z. B. 35', 'e.g. 35') : L('z. B. 1,8', 'e.g. 1.8')) +
      '<div class="fgroup"><div class="lbl">' + L('mit Anhänger, in', 'with trailer, in') + '</div>' + seg('peinheit', [['kwh100', 'kWh/100&nbsp;km'], ['mikwh', 'mi/kWh']], f.einheit) + '</div></div>' +
      '<div class="fgroup"><div class="lbl">' + L('Mindestens übrig an jedem Stopp und am Ziel', 'Minimum left at each stop and at the destination') + '</div>' + seg('pankunft', [[10, '10 %'], [15, '15 %'], [20, '20 %']], f.ankunftSoc) + '</div>' +
      '<div class="fgroup"><div class="lbl">' + L('Ladestation höchstens so weit neben der Route', 'Charging station at most this far off the route') + '</div>' + seg('pabstand', [[1, '1 km'], [3, '3 km'], [5, '5 km'], [10, '10 km']], f.maxAbstandKm) + '</div>' +
      '<button type="button" class="pro-anbieter" id="panbieter">' + RANG_BILD + '<span><b>' + L('Bevorzugte Anbieter', 'Preferred providers') + '</b><span class="m">' + esc(f.anbieterRang.length ? rangText(f.anbieterRang) : L('Keine ausgewählt', 'None selected')) + '</span></span><span class="pfeil" aria-hidden="true">›</span></button>' +
      '<div class="pro-filter"><span><b>' + L('Aus deinen Kartenfiltern:', 'From your map filters:') + '</b> ' + esc(filterText()) + '</span><button type="button" class="btn link" id="pfilter">' + L('Ändern', 'Change') + '</button></div>' +
      (fehler ? '<div class="pro-fehler" role="alert">' + esc(fehler) + '</div>' : '') +
      (loginNoetig && !G.angemeldet() ? '<div class="pro-login"><b>' + L('Zum Planen bitte anmelden.', 'Please sign in to plan.') + '</b> ' + L('Ohne Passwort, du bekommst einen Code per E-Mail.', 'No password, you get a code by email.') + G.loginHtml('p', '') + '</div>' : '') +
      '<button type="button" class="btn pro-los" id="plos"' + (laeuft ? ' disabled' : '') + '>' + (laeuft ? L('Route wird geplant …', 'Planning route …') : L('Route planen', 'Plan route')) + '</button>' +
      '<div class="note">' + L('Zum Planen gehen Start und Ziel als Koordinaten an unseren Server und an openrouteservice (HeiGIT, Heidelberg). Dein Plan wird nur auf diesem Gerät gespeichert.',
        'For planning, start and destination are sent as coordinates to our server and to openrouteservice (HeiGIT, Heidelberg). Your plan is only stored on this device.') + '</div>';
  }

  // ---------- Bevorzugte Anbieter ----------
  function rangHtml() {
    const liste = f.anbieterRang, voll = liste.length >= MAX_RANG;
    const knopf = (tue, i, name, bild, aus) => '<button type="button" class="pro-rknopf" data-tue="' + tue + '" data-i="' + i + '" aria-label="' + esc(name) + '"' + (aus ? ' disabled' : '') + '>' + bild + '</button>';
    return (liste.length ? '<ol class="pro-rang">' + liste.map((id, i) => {
      const n = anbieterName(id);
      return '<li><span class="pro-griff" data-griff="' + i + '" aria-hidden="true">' + GRIFF_BILD + '</span><span class="pro-platz">' + (i + 1) + '</span><span class="t">' + esc(n) + '</span>' +
        knopf('hoch', i, L(n + ' nach oben', 'Move ' + n + ' up'), '↑', !i) + knopf('runter', i, L(n + ' nach unten', 'Move ' + n + ' down'), '↓', i === liste.length - 1) +
        knopf('weg', i, L(n + ' entfernen', 'Remove ' + n), '✕') + '</li>';
    }).join('') + '</ol>' : '<div class="pro-leer">' + L('Noch kein Anbieter ausgewählt.', 'No provider selected yet.') + '</div>') +
      '<div class="fgroup"><div class="lbl">' + (voll ? L('Alle ' + MAX_RANG + ' Plätze sind belegt', 'All ' + MAX_RANG + ' places are taken') : L('Hinzufügen', 'Add')) + '</div>' +
      '<div class="pro-dazu">' + ANBIETER.filter(([id]) => !liste.includes(id)).map(([id, n]) => '<button type="button" data-tue="dazu" data-id="' + id + '" aria-label="' + esc(L(n + ' hinzufügen', 'Add ' + n)) + '"' + (voll ? ' disabled' : '') + '>+ ' + esc(n) + '</button>').join('') + '</div></div>';
  }
  function setzeRang(liste, meldung) {
    f.anbieterRang = liste; merkeForm();
    $('#prangliste').innerHTML = rangHtml();
    $('#pransage').textContent = meldung();  // für Bedienungshilfen
  }
  const platzText = (id) => L(anbieterName(id) + ': Platz ' + (f.anbieterRang.indexOf(id) + 1), anbieterName(id) + ': place ' + (f.anbieterRang.indexOf(id) + 1));
  function verschiebe(von, nach) {
    const id = f.anbieterRang[von];
    setzeRang(rangVerschiebe(f.anbieterRang, von, nach), () => platzText(id));
  }
  function bindeRang() {
    const liste = $('#prangliste');
    liste.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tue]');
      if (!b) return;
      const { tue, id } = b.dataset, i = +b.dataset.i, alt = f.anbieterRang;
      if (tue === 'dazu' && alt.length < MAX_RANG && !alt.includes(id)) {
        setzeRang(rangSauber(alt.concat(id)), () => platzText(id));
        fokus('[data-tue="weg"][data-i="' + (f.anbieterRang.length - 1) + '"]');
      } else if (tue === 'weg') {
        setzeRang(alt.filter((_, j) => j !== i), () => L(anbieterName(alt[i]) + ' entfernt', anbieterName(alt[i]) + ' removed'));
        fokus('[data-tue="weg"][data-i="' + Math.min(i, alt.length - 2) + '"]', '[data-tue="dazu"]');
      } else if (tue === 'hoch' || tue === 'runter') {
        const nach = i + (tue === 'hoch' ? -1 : 1);
        verschiebe(i, nach);
        // Der Fokus bleibt am verschobenen Anbieter; am Ende der Liste auf dem anderen Pfeil
        fokus('[data-tue="' + tue + '"][data-i="' + nach + '"]:not(:disabled)', '[data-tue="' + (tue === 'hoch' ? 'runter' : 'hoch') + '"][data-i="' + nach + '"]');
      }
    });
    liste.addEventListener('pointerdown', ziehe);
    function fokus(...wahlen) { for (const w of wahlen) { const el = liste.querySelector(w); if (el) { el.focus({ preventScroll: true }); return; } } }
  }
  /** Ziehen, nur am Griff (touch-action:none, pro.css): Die Liste daneben scrollt weiter, der untere Bereich hat eigene Griffe */
  function ziehe(e) {
    const griff = e.target.closest('[data-griff]');
    if (!griff || (e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) return;
    e.preventDefault(); e.stopPropagation();
    const zeile = griff.closest('li'), zeilen = [...zeile.parentNode.children], von = +griff.dataset.griff, y0 = e.clientY;
    const hoch = zeilen.length > 1 ? zeilen[1].offsetTop - zeilen[0].offsetTop : 1;
    let nach = von;
    zeile.classList.add('zieht');
    const bewege = (x) => {
      if (x.pointerId !== e.pointerId) return;
      const dy = Math.max(-von * hoch, Math.min((zeilen.length - 1 - von) * hoch, x.clientY - y0));
      nach = Math.round(von + dy / hoch);
      zeile.style.transform = 'translateY(' + dy + 'px)';
      zeilen.forEach((z, j) => { if (j !== von) z.style.transform = j > von && j <= nach ? 'translateY(' + -hoch + 'px)' : j < von && j >= nach ? 'translateY(' + hoch + 'px)' : ''; });
    };
    const ende = (x) => {
      if (x.pointerId !== e.pointerId) return;
      ['pointermove', 'pointerup', 'pointercancel'].forEach((art, j) => griff.removeEventListener(art, j ? ende : bewege));
      if (!zeile.isConnected) return;  // inzwischen mit „Zurück“ geschlossen
      zeile.classList.remove('zieht');
      zeilen.forEach((z) => { z.style.transform = ''; });
      if (x.type === 'pointerup' && nach !== von) verschiebe(von, nach);
    };
    ['pointermove', 'pointerup', 'pointercancel'].forEach((art, j) => griff.addEventListener(art, j ? ende : bewege));
    try { griff.setPointerCapture(e.pointerId); } catch (err) { /* egal */ }
  }
  let formScroll = 0;
  function zeigeRang() { formScroll = $('#body').scrollTop; seite = 'rang'; G.setSheet('big'); zeichne(); $('#body').scrollTop = 0; }
  function rangZu() { seite = 'form'; zeichne(); $('#body').scrollTop = formScroll; const b = $('#panbieter'); if (b) b.focus({ preventScroll: true }); }

  function waehleOrt(id, o) { f[id] = o; text[id] = o.name; }
  // Österreichische Stationen nicht anbieten: E-Control-Daten dürfen weder gespeichert noch weitergegeben werden
  function treffer(v) {
    const nv = norm(v.trim());
    if (nv.length < 2) return [];
    const orte = G.findPlaces(nv).slice(0, 6).map((p) => ({ name: p[0], zusatz: p[1] || p[5], lat: p[2], lon: p[3] }));
    const stationen = nv.length < 3 ? [] : G.findStations(nv).filter((s) => s.cc !== 'AT').slice(0, Math.max(2, 6 - orte.length)).map((s) => ({ name: s.name || s.op, zusatz: (s.name ? s.op + ' · ' : '') + (s.city || s.cc), lat: s.lat, lon: s.lon, lader: true }));
    return orte.concat(stationen);
  }
  function zeigeTreffer(id) {
    const feld = $('#p' + id), liste = $('#p' + id + 'liste');
    if (!feld || !liste) return;
    const t = f[id] ? [] : treffer(feld.value);
    liste.hidden = !t.length && !(feld.value.trim().length >= 3 && !f[id]);
    liste.innerHTML = t.length ? t.map((o, i) => '<button type="button" data-i="' + i + '">' + (o.lader ? '⚡ ' : '') + esc(o.name) + '<span class="k">' + esc(o.zusatz) + '</span></button>').join('')
      : '<button type="button" disabled>' + L('Nichts gefunden', 'Nothing found') + '</button>';
    liste.querySelectorAll('button[data-i]').forEach((b) => b.addEventListener('click', () => { waehleOrt(id, t[+b.dataset.i]); feld.value = text[id]; liste.hidden = true; feld.blur(); }));
  }
  function bindeForm() {
    const on = (id, ev, fn) => { const el = $('#' + id); if (el) el.addEventListener(ev, fn); };
    ['start', 'ziel'].forEach((id) => {
      on('p' + id, 'focus', () => { G.lazyPlaces(); if (G.sheetSize() !== 'big') G.setSheet('big'); zeigeTreffer(id); });
      on('p' + id, 'input', (e) => { text[id] = e.target.value; f[id] = null; zeigeTreffer(id); });
      on('p' + id, 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = $('#p' + id + 'liste button[data-i]'); if (b && !f[id]) b.click(); else e.target.blur(); } });
    });
    [['pstartSoc', 'startSoc'], ['pakku', 'akku'], ['pverbrauch', 'verbrauch']].forEach(([id, k]) => on(id, 'input', (e) => { f[k] = e.target.value; merkeForm(); }));
    const waehle = (id, k, um) => on(id, 'click', (e) => { const b = e.target.closest('button'); if (!b) return; f[k] = um(b.dataset.v); merkeForm(); zeichne(); });
    waehle('peinheit', 'einheit', String); waehle('pankunft', 'ankunftSoc', Number); waehle('pabstand', 'maxAbstandKm', Number);
    on('pfilter', 'click', G.filterOeffnen);
    on('panbieter', 'click', zeigeRang);
    on('pletzter', 'click', () => zeigePlan());
    on('plos', 'click', plane);
    on('phier', 'click', () => {
      if (!navigator.geolocation) return;
      toast(L('Standort wird bestimmt …', 'Finding your location …'), 22000);
      G.getPos((p) => {
        toast(L('Standort übernommen', 'Location set'));
        waehleOrt('start', { name: L('Mein Standort', 'My location'), lat: Math.round(p.coords.latitude * 1e4) / 1e4, lon: Math.round(p.coords.longitude * 1e4) / 1e4 });
        zeichne();
      }, () => toast(L('Kein Standort. Erlaube ihn in den Android-Einstellungen oder gib den Ort ein.', 'No location. Allow it in the Android settings or enter the place.'), 6000));
    });
    if (loginNoetig && !G.angemeldet()) G.bindLogin('p');
  }

  // ---------- Anfrage ----------
  async function plane() {
    if (laeuft) return;
    const { anfrage, fehlt } = alsAnfrage(f, G.filter());
    if (fehlt) { toast(FEHLT[fehlt], 4500); const el = $('#p' + fehlt); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } return; }
    const mein = laeuft = {};
    const von = { start: f.start.name, ziel: f.ziel.name, startSoc: anfrage.startSoc, anbieterRang: anfrage.anbieterRang || [] };
    fehler = null; zeichne();
    let code = null, plan = null;
    try {
      const token = await G.zugang();
      if (!token) code = 'anmelden';
      else {
        const abbruch = new AbortController(), uhr = setTimeout(() => abbruch.abort(), 60000);
        try {
          const r = await fetch(G.CFG.supabaseUrl + '/functions/v1/route-planen', {
            method: 'POST', signal: abbruch.signal,
            headers: { 'Content-Type': 'application/json', apikey: G.CFG.supabaseAnonKey, Authorization: 'Bearer ' + token }, body: JSON.stringify(anfrage),
          });
          const a = await r.json().catch(() => null);
          if (r.ok && a && Array.isArray(a.stopps)) plan = a; else code = (a && a.fehler && a.fehler.code) || (r.status === 401 ? 'anmelden' : 'nicht-erreichbar');
        } finally { clearTimeout(uhr); }
      }
    } catch (e) { code = 'netz'; }
    if (laeuft !== mein) return;
    laeuft = null;
    if (plan) {
      letzter = Object.assign({ zeit: Date.now() }, von, { plan });
      wahl = null; merkePlan();
      if (G.spende && !plan.luecke) G.spende.geplant(anfrage);
      G.bewertungenNeu();  // der Server rechnet mit neueren Bewertungen als eine schon länger offene App
      const imForm = seite === 'form' && sichtbar(), imPlan = seite === 'plan';
      if (imForm || (imPlan && sichtbar())) zeigePlan();
      else if (imPlan) { gezeigt = null; zeigeKarte(false); }  // verdeckt: zeige() zeichnet beim Zurückkommen den neuen Plan
      if (!imForm) toast(L('Deine Route ist fertig geplant.', 'Your route plan is ready.'), 4000);
      return;
    }
    if (code === 'anmelden' && G.angemeldet()) fehler = FEHLER.abgelaufen;  // App hält sich für angemeldet, der Server nicht
    else if (code === 'anmelden') loginNoetig = true; else fehler = FEHLER[code] || FEHLER['nicht-erreichbar'];
    if (seite !== 'form' || !sichtbar()) return;  // inzwischen woanders: Die Meldung steht beim nächsten Öffnen im Formular
    zeichne();
    const ziel = $('.pro-login') || $('.pro-fehler');
    if (ziel) ziel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  /** Der Plan entstand mit einer anderen Rangliste als der jetzigen */
  const rangGeaendert = () => rangSauber(letzter.anbieterRang).join() !== f.anbieterRang.join();
  /** Auf Wunsch mit Start und Ziel des letzten Plans neu planen. Der alte bleibt, bis der neue da ist. */
  function neuPlanen() {
    if (laeuft) { toast(L('Es wird gerade schon geplant. Bitte einen Moment warten.', 'A plan is already being calculated. Please wait a moment.'), 4000); return; }
    const linie = letzter.plan.route.linie || [], ort = (name, [lon, lat]) => ({ name, lat, lon });
    zuEingaben();
    if (linie.length < 2) return;
    waehleOrt('start', ort(letzter.start, linie[0])); waehleOrt('ziel', ort(letzter.ziel, linie[linie.length - 1]));
    zeichne();
    plane();
  }

  // ---------- Bewertungen von jetzt ----------
  // Der Plan behält den Stand vom Planen. Gezeigt wird die Bewertung von jetzt; solange Land oder Bewertungen nicht
  // geladen sind, die zuletzt gesehene (letzter.bewertet), damit nach einem Neustart nichts zurückspringt.
  const bewertung = (key) => G.bewertung(key) || (letzter.bewertet || {})[key] || null;
  const heute = (station) => aktuell(station, bewertung(station.key));
  const geaendert = (station) => heute(station).status !== station.status;
  const ungeeignete = () => gesperrt(letzter.plan, (k) => (bewertung(k) || {}).status);
  function merkeBewertungen() {
    const alt = letzter.bewertet || {}, neu = {};
    bekannte(letzter.plan).forEach((s, key) => { const b = bewertung(key); if (b) neu[key] = b; });
    if (JSON.stringify(neu) === JSON.stringify(alt)) return;
    letzter.bewertet = neu;
    store(PLAN, letzter);
  }

  // Der Plan bleibt auf dem Gerät. Dazu eine kurze Liste für die Seite „Gerade keine Verbindung“ (sw.js).
  function merkePlan() {
    letzter.wahl = wahl;
    store(PLAN, letzter);
    merkeOffline(ungeeignete());
  }
  // Gesperrte Stopps bekommen auch offline kein „Navigieren“
  function merkeOffline(weg) {
    merkeBewertungen();
    const a = ansicht(letzter.plan, wahl);
    store(OFFLINE, { titel: titel(letzter), stand: wann(letzter.zeit), luecke: !!a.luecke, quellen: letzter.plan.quellen.map(quelleText),
      stopps: a.stopps.map((s) => ({ name: s.station.name, ort: s.station.ort || '', text: (weg.has(s.station.key) ? L('Inzwischen als ungeeignet gemeldet · ', 'Meanwhile reported as unsuitable · ') : geaendert(s.station) ? NEU_PLANEN + ' · ' : '') + 'km ' + Math.round(s.station.km) + ' · ' + status(heute(s.station)) + ' · ' + L('laden bis ', 'charge to ') + s.ladenBis + ' %' + (s.station.fahrtrichtung === 'unklar' ? ' · ' + L('Fahrtrichtung prüfen', 'check direction') : ''), nav: weg.has(s.station.key) ? '' : G.navUrl(s.station) })) });
  }
  function loeschePlan() {
    raeumeKarte();
    letzter = null; wahl = null;
    try { localStorage.removeItem(PLAN); localStorage.removeItem(OFFLINE); } catch (e) { /* egal */ }
    toast(L('Plan gelöscht', 'Plan deleted'));
    seite = 'form'; zeichne();
  }

  // ---------- Plan ----------
  const NEU_PLANEN = L('Bewertung geändert – neu planen?', 'Rating changed – plan again?');
  const status = (s) => (s.status === 'unbewertet' ? L('Noch nicht bewertet', 'Not rated yet') : STATUS_TXT[s.status] || s.statusText);
  const link = (b) => (/^https:\/\//.test(b.url || '') ? '<a href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(b.text) + '</a>' : esc(b.text));
  /** Kennzeichen für Anbieter aus der Rangliste, mit der dieser Plan gerechnet wurde */
  const bevorzugt = (s) => (rangSauber(letzter.anbieterRang).includes(s.anbieter) ? ' <span class="pro-bevorzugt">' + L('Bevorzugt', 'Preferred') + '</span>' : '');
  const knopf = (s) => '<a class="btn" target="_blank" rel="noopener" href="' + esc(G.navUrl(s)) + '">' + L('Navigieren', 'Navigate') + '</a>';
  function stationHtml(plan, weg) {
    const s = heute(plan), daten = [s.kw + ' kW', s.ladepunkte + L(' Ladepunkte', ' charging points'), s.preisAb == null ? L('Preis unbekannt', 'price unknown') : L('ab ', 'from ') + fmtEur(s.preisAb), s.abstandRouteKm < 0.1 ? L('direkt an der Route', 'right on the route') : fmtKm(s.abstandRouteKm) + L(' neben der Route', ' off the route')];
    return '<div class="pro-status">' + dotHtml(s.status === 'unbewertet' ? 'open' : s.status) + esc(status(s)) + '</div>' +
      '<div class="m">' + esc(daten.join(' · ')) + '</div>' +
      (weg.has(s.key) ? '<div class="pro-fehler">' + L('Inzwischen als ungeeignet für Gespanne gemeldet. Bitte neu planen.', 'Meanwhile reported as unsuitable for trailers. Please plan again.') + '</div>' : '') +
      s.hinweise.map((h) => '<div class="pro-hinweis' + (h.typ === 'fahrtrichtung' || h.typ === 'abkoppeln' ? ' stark' : '') + '">' + esc(hinweisText(h)) + '</div>').join('') +
      (s.belege.length ? '<div class="pro-quelle">' + L('Quelle: ', 'Source: ') + s.belege.map(link).join(', ') + '</div>' : '');
  }
  function stoppHtml(s, i, weg) {
    const st = s.station, jetzt = ansicht(letzter.plan, wahl).stopps, n = jetzt.length;
    const alt = angebotene(letzter.plan, wahl, i, weg);
    const folgen = (p) => (p.luecke ? L('Danach bleibt eine Lücke.', 'A gap remains after this.') : p.stopps.length === n ? (p.stopps.some((x, j) => j > i && !jetzt.some((y) => y.station.key === x.station.key)) ? L('Damit ändert sich auch ein späterer Stopp.', 'This also changes a later stop.') : '') : L('Damit ' + p.stopps.length + ' statt ' + n + ' Ladestopps.', 'This makes ' + p.stopps.length + ' instead of ' + n + ' charging stops.'));
    return '<li class="pro-stopp"><span class="pro-nr" style="background:' + farbe(heute(st).status) + '">' + (i + 1) + '</span><div>' +
      '<div class="t">' + esc(st.name) + '</div><div class="m">' + esc([st.name !== st.betreiber ? st.betreiber : '', st.ort].filter(Boolean).join(' · ')) + bevorzugt(st) + '</div>' +
      '<div class="pro-laden"><b>km ' + Math.round(st.km) + '</b> · ' + L('Ankunft mit ', 'arrive with ') + pct(s.ankunftSoc) + ' · <b>' + L('laden bis ', 'charge to ') + s.ladenBis + ' %</b></div>' +
      (geaendert(st) && !weg.has(st.key) ? '<div class="pro-hinweis stark">' + NEU_PLANEN + '</div>' : '') +
      stationHtml(st, weg) +
      '<div class="act">' + (weg.has(st.key) ? '' : knopf(st)) + '<button type="button" class="btn ghost" data-station="' + esc(st.key) + '">' + L('Station ansehen', 'View station') + '</button></div>' +
      (s.gewaehlt ? '<button type="button" class="pro-angebot an" data-zurueck>✓ ' + L('Hier bis ', 'Charging to ') + s.ladenBis + L(' % laden · zurück auf 80 %', ' % here · back to 80 %') + '</button>'
        : (s.angebote || []).map((a) => '<button type="button" class="pro-angebot" data-stopp="' + i + '" data-bis="' + a.ladenBis + '">' + L('Hier bis ', 'Charge to ') + a.ladenBis + L(' % laden: ', ' % here: ') + esc(a.vorteile.map((v) => VORTEIL[v] || v).join(', ')) + '</button>').join('')) +
      (alt.length ? '<details class="pro-alt"><summary>' + (alt.length === 1 ? L('1 Alternative', '1 alternative') : alt.length + L(' Alternativen', ' alternatives')) + '</summary>' +
        alt.map(([a, p]) => '<div class="pro-altst"><div class="t">' + esc(a.name) + ' <span class="m">km ' + Math.round(a.km) + '</span>' + bevorzugt(a) + '</div>' + stationHtml(a, weg) + (p && folgen(p) ? '<div class="pro-hinweis">' + folgen(p) + '</div>' : '') +
          '<div class="act">' + (p ? '<button type="button" class="btn" data-tausch="' + i + '" data-key="' + esc(a.key) + '">' + L('Übernehmen', 'Use this one') + '</button>' : '') + '<button type="button" class="btn ghost" data-station="' + esc(a.key) + '">' + L('Station ansehen', 'View station') + '</button></div></div>').join('') + '</details>' : '') +
      '</div></li>';
  }
  /** Knopf über der Liste. Nur für fahrbare Pläne: keine Lücke, keine inzwischen ungeeignete Station. */
  function routeHtml(p, a, weg) {
    if (!a.ziel || a.luecke || a.stopps.some((s) => weg.has(s.station.key))) return '';
    if (!a.stopps.every((s) => G.geladen(s.station.key))) return '<div class="note pro-routeinfo">' + L('Bewertungen der Stopps werden geprüft …', 'Checking the ratings of the stops …') + '</div>';
    const teile = routenLinks(p.route.linie, a.stopps), n = teile.length;
    if (!n) return '';
    return teile.map((t, i) => '<a class="btn pro-los pro-route" target="_blank" rel="noopener" href="' + esc(t.url) + '">' +
        (n === 1 ? L('Ganze Route navigieren', 'Navigate the whole route')
          : L('Route Teil ' + (i + 1) + ' von ' + n + ': bis ', 'Route part ' + (i + 1) + ' of ' + n + ': to ') + esc(t.bis > a.stopps.length ? letzter.ziel : L('Stopp ', 'stop ') + t.bis)) + '</a>').join('') +
      '<div class="note pro-routeinfo">' + L('Du wählst die Navi-App. Nimmt sie nur ein Ziel an, führt dich eine Benachrichtigung von Stopp zu Stopp. Die Straßen wählt die App selbst, sie können von der Linie hier abweichen.',
        'You choose the navigation app. If it takes only one destination, a notification leads you from stop to stop. The app picks the roads itself, which may differ from the line shown here.') + '</div>';
  }
  function lueckeHtml(l) {
    return '<div class="pro-fehler" role="alert"><b>' + L('Lücke: Das ist keine fahrbare Planung.', 'Gap: this is not a drivable plan.') + '</b><br>' +
      L('Du kommst bis etwa km ' + Math.round(l.reichweiteBisKm) + '. ', 'You can get to about km ' + Math.round(l.reichweiteBisKm) + '. ') +
      (l.naechsteStationKm == null ? L('Bis zum Ziel fehlen rund ', 'The destination is out of reach by about ') : L('Bis zur nächsten passenden Station (km ' + Math.round(l.naechsteStationKm) + ') fehlen rund ', 'The next suitable station (km ' + Math.round(l.naechsteStationKm) + ') is out of reach by about ')) +
      fmtKm(Math.max(1, l.fehlendeKm)) + '. ' + L('Mehr Abstand zur Route, weniger Leistung oder ein höherer Preis im Filter können helfen.', 'More distance from the route, less power or a higher price in the filter can help.') + '</div>';
  }
  function planHtml(weg) {
    const p = letzter.plan, a = ansicht(p, wahl), n = a.stopps.length;
    const kopf = [Math.round(p.route.km) + ' km', n === 1 ? L('1 Ladestopp', '1 charging stop') : n + L(' Ladestopps', ' charging stops')];
    if (a.ziel) kopf.push(L('am Ziel ', 'at the destination ') + pct(a.ziel.ankunftSoc));
    const keineDaten = p.hinweise.filter((h) => h.typ === 'keine-daten'), sonst = p.hinweise.filter((h) => h.typ !== 'keine-daten');
    return '<div class="pro-kopf">' + esc(kopf.join(' · ')) + '</div>' +
      (a.luecke ? lueckeHtml(a.luecke) : '') +
      (p.mehrLaden && wahl !== 'mehr' && a.luecke ? '<button type="button" class="pro-angebot" data-mehr>' + L('An mehreren Stopps mehr als 80 % laden: So geht es ohne Lücke', 'Charge to more than 80 % at several stops: this works without a gap') + '</button>' : '') +
      (wahl === 'mehr' ? '<button type="button" class="pro-angebot an" data-zurueck>✓ ' + L('An mehreren Stopps mehr laden · zurück auf 80 %', 'Charging more at several stops · back to 80 %') + '</button>' : '') +
      (letzter.vorschlag ? '<button type="button" class="pro-angebot an" data-vorschlag>✓ ' + L('Von dir geändert · zurück zum Vorschlag', 'Changed by you · back to the suggestion') + '</button>' : '') +
      (rangGeaendert() ? '<button type="button" class="pro-angebot" data-neuplanen>' + L('Bevorzugte Anbieter geändert – neu planen', 'Preferred providers changed – plan again') + '</button>' : '') +
      routeHtml(p, a, weg) +
      keineDaten.map((h) => '<div class="pro-hinweis stark">' + esc(hinweisText(h)) + ' (' + h.abschnitte.map((x) => 'km ' + Math.round(x.vonKm) + '–' + Math.round(x.bisKm)).join(', ') + ')</div>').join('') +
      '<ol class="pro-liste"><li class="pro-ende"><span class="pro-nr rand">A</span><div><div class="t">' + esc(letzter.start) + '</div><div class="m">' + L('Abfahrt mit ', 'departure with ') + pct(letzter.startSoc) + '</div></div></li>' +
      a.stopps.map((s, i) => stoppHtml(s, i, weg)).join('') +
      '<li class="pro-ende"><span class="pro-nr rand">B</span><div><div class="t">' + esc(letzter.ziel) + '</div><div class="m">' + (a.ziel ? 'km ' + Math.round(p.route.km) + L(' · Ankunft mit ', ' · arrive with ') + pct(a.ziel.ankunftSoc) : L('mit diesen Einstellungen nicht erreichbar', 'not reachable with these settings')) + '</div></div></li></ol>' +
      (G.spende && !a.luecke ? G.spende.hinweis() : '') +
      sonst.map((h) => '<div class="note">' + esc(hinweisText(h)) + '</div>').join('') +
      '<div class="note"><b>' + L('Quellen: ', 'Sources: ') + '</b>' + p.quellen.map((q) => esc(quelleText(q))).join(' · ') + '</div>' +
      '<div class="act"><span class="m">' + L('Geplant: ', 'Planned: ') + esc(wann(letzter.zeit)) + '</span><button type="button" class="btn link" id="ploesch">' + L('Plan löschen', 'Delete plan') + '</button></div>';
  }
  function bindePlan() {
    const body = $('#body'), alle = (s, fn) => body.querySelectorAll(s).forEach((b) => b.addEventListener('click', () => fn(b)));
    const setze = (w) => { wahl = w; merkePlan(); zeichne(); zeigeKarte(false); };
    alle('[data-station]', async (b) => {
      scroll = body.scrollTop; b.disabled = true;
      const da = await G.stationZeigen(b.dataset.station).catch(() => false);
      b.disabled = false;
      if (!da) toast(L('Die Station ist auf der Karte nicht mehr vorhanden.', 'The station is no longer on the map.'));
    });
    alle('[data-stopp]', (b) => setze({ stopp: +b.dataset.stopp, ladenBis: +b.dataset.bis }));
    alle('[data-tausch]', (b) => {
      const neu = tausche(letzter.plan, wahl, +b.dataset.tausch, b.dataset.key);
      if (!neu) return;
      const i = +b.dataset.tausch, name = neu.stopps[i].station.name;
      letzter = Object.assign({}, letzter, { plan: neu, vorschlag: letzter.vorschlag || letzter.plan });
      setze(null);
      // zur übernommenen Station springen: die Liste ist nach dem Neuzeichnen anders lang
      const da = body.querySelectorAll('.pro-stopp')[i];
      if (da) body.scrollTop += da.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      toast(name + L(' übernommen. Ladestände neu berechnet.', ' selected. Charge levels recalculated.'), 3500);
    });
    alle('[data-vorschlag]', () => { letzter = Object.assign({}, letzter, { plan: letzter.vorschlag, vorschlag: null }); setze(null); });
    alle('[data-mehr]', () => setze('mehr'));
    alle('[data-zurueck]', () => setze(null));
    alle('[data-neuplanen]', neuPlanen);
    alle('#ploesch', loeschePlan);
    alle('[data-sp]', () => { scroll = body.scrollTop; });  // app.js öffnet „Verbrauch spenden“ über dem Plan
  }
  function zeigePlan() { seite = 'plan'; fehler = null; scroll = $('#body').scrollTop = 0; G.setSheet('mid'); zeichne(); zeigeKarte(true); }

  // ---------- Karte ----------
  function raeumeKarte() {
    marken.forEach((m) => m.remove()); marken = [];
    const map = G.karte();
    if (map && map.getSource('pro')) map.getSource('pro').setData({ type: 'FeatureCollection', features: [] });
  }
  function zeigeKarte(hin) {
    raeumeKarte();
    const map = G.karte();
    karteFehlt = !map && seite === 'plan';  // Karte noch nicht fertig: zeige() holt das nach
    if (!map || seite !== 'plan') return;
    const p = letzter.plan, linie = p.route.linie || [];
    if (!map.getSource('pro')) {
      map.addSource('pro', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: '© openrouteservice by HeiGIT' });
      map.addLayer({ id: 'pro-linie', type: 'line', source: 'pro', paint: { 'line-color': '#1f4fa3', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 4, 10, 7], 'line-opacity': 0.7 }, layout: { 'line-cap': 'round', 'line-join': 'round' } }, 'sites-c');
    }
    if (linie.length > 1) map.getSource('pro').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: linie } });
    const marke = (lonlat, t, bg, name, key) => {
      const el = document.createElement(key ? 'button' : 'div');
      el.className = 'pro-marke pro-nr' + (key ? '' : ' rand'); el.textContent = t; el.setAttribute('aria-label', name);
      if (bg) el.style.background = bg;
      if (key) el.addEventListener('click', (e) => { e.stopPropagation(); scroll = $('#body').scrollTop; G.stationZeigen(key); });
      marken.push(new maplibregl.Marker({ element: el }).setLngLat(lonlat).addTo(map));
    };
    if (linie.length > 1) { marke(linie[0], 'A', '', letzter.start); marke(linie[linie.length - 1], 'B', '', letzter.ziel); }
    ansicht(p, wahl).stopps.forEach((s, i) => marke([s.station.lon, s.station.lat], String(i + 1), farbe(heute(s.station).status), s.station.name, s.station.key));
    if (hin && linie.length > 1) {
      const lon = linie.map((x) => x[0]), lat = linie.map((x) => x[1]);
      setTimeout(() => { if (seite === 'plan') G.fitBox([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]]); }, 260);  // erst wenn die Liste ihre Höhe hat
    }
  }

  // ---------- Rahmen ----------
  let gezeigt = null;
  const stand = () => {
    if (seite === 'plan') return 'plan|' + ansicht(letzter.plan, wahl).stopps.map((s) => +G.geladen(s.station.key)).join('') + '|' +
      [...bekannte(letzter.plan).values()].map((s) => { const a = heute(s); return a.status + ' ' + a.statusQuelle; }).join();
    if (seite === 'rang') return 'rang';
    return 'form|' + filterText() + '|' + (loginNoetig ? G.loginStand() : '');
  };
  function zeichne() {
    const head = $('#sheethead'), body = $('#body');
    gezeigt = stand();
    delete body.dataset.site;
    const vorher = body.querySelector('.pro') ? body.scrollTop : scroll;
    if (seite === 'plan') {
      head.innerHTML = '<button class="backbtn" id="pzurueck">‹ ' + L('Eingaben', 'Edit') + '</button><h2 class="pro-titel">' + esc(titel(letzter)) + '</h2><button class="backbtn" id="pzu" aria-label="' + L('Planung schließen', 'Close planning') + '">✕</button>';
      body.innerHTML = '<div class="pro">' + planHtml(ungeeignete()) + '</div>';
      bindePlan();
      pruefeStopps();
      $('#pzurueck').addEventListener('click', zuEingaben);
    } else if (seite === 'rang') {
      head.innerHTML = '<button class="backbtn" id="prangzu">‹ ' + L('Eingaben', 'Edit') + '</button><h2 class="pro-titel">' + L('Bevorzugte Anbieter', 'Preferred providers') + '</h2><button class="backbtn" id="pzu" aria-label="' + L('Planung schließen', 'Close planning') + '">✕</button>';
      body.innerHTML = '<div class="pro"><div class="note pro-rangtext">' + L('Zählt, wenn mehrere Stopps gleich gut geeignet sind.', 'Used when several stops are equally suitable.') + ' ' +
        L('Steht Tesla nicht in deiner Liste, wird es nur eingeplant, wenn es sonst nicht gut geht.', 'If Tesla is not on your list, it is only planned when there is no good way without it.') + '</div>' +
        '<div id="prangliste">' + rangHtml() + '</div><div class="pro-ansage" id="pransage" aria-live="polite"></div></div>';
      bindeRang();
      $('#prangzu').addEventListener('click', rangZu);
    } else {
      head.innerHTML = '<h2 class="pro-titel">' + L('Route planen', 'Plan a route') + '</h2><button class="backbtn" id="pzu" aria-label="' + L('Planung schließen', 'Close planning') + '">✕</button>';
      body.innerHTML = '<div class="pro">' + formHtml() + '</div>';
      bindeForm();
    }
    $('#pzu').addEventListener('click', zuMachen);
    body.scrollTop = vorher;
  }
  // Länder der Stopps und Alternativen laden, erst dann sind deren Bewertungen bekannt (app.js lädt sie sonst nur mit dem Kartenausschnitt)
  function pruefeStopps() {
    merkeOffline(ungeeignete());
    const fehlt = ansicht(letzter.plan, wahl).stopps.flatMap((s) => [s.station].concat(s.alternativen || [], ersatz(letzter.plan, s.station).slice(0, 6))).map((s) => s.key).filter((k) => !G.geladen(k));
    if (fehlt.length) G.laden(fehlt).then(() => { if (seite === 'plan' && sichtbar() && fehlt.every(G.geladen)) zeichne(); });
  }
  function schliesse() { if (seite) { if (G.spende) G.spende.frageZu(); seite = null; scroll = 0; raeumeKarte(); } }
  const sichtbar = () => !!$('#body .pro');
  function zuEingaben() { seite = 'form'; scroll = 0; raeumeKarte(); $('#body').scrollTop = 0; G.setSheet('big'); zeichne(); }
  function zuMachen() { schliesse(); G.setSheet('mid'); G.renderList(); }

  G.anmelden({
    offen: () => !!seite,
    zu: schliesse,
    /** „Zurück“ der App: vom Plan oder den Anbietern zu den Eingaben, von dort zu (oberste Ebene zuerst) */
    ebenen: () => (seite === 'plan' ? [zuEingaben, zuMachen] : seite === 'rang' ? [rangZu, zuMachen] : seite ? [zuMachen] : []),
    /** Statt der Liste zeigen. true = erledigt. Schon Gezeigtes bleibt stehen, damit beim Tippen nichts verloren geht. */
    zeige() {
      if (!seite) return false;
      if (!sichtbar() || gezeigt !== stand()) zeichne();
      if (karteFehlt && G.karte()) zeigeKarte(true);
      return true;
    },
    /** Anmeldung hat sich geändert */
    konto() {
      if (G.angemeldet()) loginNoetig = false;
      if (seite === 'form' && sichtbar() && gezeigt !== stand()) zeichne();
    },
    /** Bewertungen neu geladen, gespeichert oder gelöscht: Offline-Liste und Kartenmarker nachziehen */
    bewertungen() {
      if (!letzter) return;
      merkeOffline(ungeeignete());
      if (seite === 'plan') zeigeKarte(false);
    },
    /** Ortsverzeichnis nachgeladen: offene Trefferliste ergänzen */
    orte() {
      ['start', 'ziel'].forEach((id) => { if (document.activeElement && document.activeElement.id === 'p' + id) zeigeTreffer(id); });
    },
  });

  // Knopf neben der Suche
  const b = document.createElement('button');
  b.className = 'iconbtn'; b.id = 'pbtn'; b.type = 'button';
  b.setAttribute('aria-label', L('Route planen', 'Plan a route')); b.title = L('Route planen', 'Plan a route');
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5"/></svg>';
  b.addEventListener('click', () => {
    G.autobahnZu();
    if (seite) { G.renderList(); return; }
    G.lazyPlaces();  // Ortsverzeichnisse schon jetzt laden, damit die ersten Treffer vollständig sind
    seite = 'form'; G.setSheet('big'); G.renderList();
  });
  $('#fbtn').before(b);
  $('#q').placeholder = L('Ort oder „A9“', 'Place or “A9”');  // vier Knöpfe: Der lange Text passt nicht mehr
  if (letzter) merkeOffline(ungeeignete());  // die Bewertungen können schon vor diesem Skript da gewesen sein
})();
