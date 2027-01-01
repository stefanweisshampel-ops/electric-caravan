-- =====================================================================
-- Verbrauch spenden: freiwillige Angaben zum Verbrauch mit Anhänger
-- Ausgeführt am 01.01.2027 in Supabase (Migration verbrauch_spenden). Die Oberfläche ist noch ausgeschaltet (docs/verbrauch-spenden.md).
--
-- Gespeichert wird mit Konto, damit man eigene Spenden sehen und löschen kann. Der Zeitpunkt steht nur als Monat in der
-- Spende. Start, Ziel und Route gibt es hier nicht. Geschrieben wird nur über die Funktion verbrauch_spenden.
-- Lässt sich gefahrlos mehrfach ausführen.
-- =====================================================================
begin;

create table if not exists public.verbrauchsspenden (
  id                uuid not null,  -- vergibt die App: Dieselbe Spende noch einmal geschickt (kein Netz) zählt nur einmal
  user_id           uuid not null references auth.users (id) on delete cascade,
  monat             date not null check (extract(day from monat) = 1),
  einwilligung      text not null check (einwilligung ~ '^[0-9]{4}-[0-9]{2}[a-z]?-(de|en)$'),  -- Fassung des Einwilligungstexts
  -- Pflicht
  auto              text not null check (char_length(auto) between 2 and 60),
  klasse            text not null check (klasse in ('offen', 'koffer-flach', 'koffer-hoch', 'pferd', 'boot-klein', 'boot-gross',
                                                    'falt', 'wohnwagen-klein', 'wohnwagen-gross', 'sonstiges')),
  klasse_text       text check (char_length(klasse_text) between 2 and 60),
  front_schraeg     boolean,
  verbrauch_mit     numeric(4,1) not null check (verbrauch_mit between 10 and 80),    -- kWh/100 km
  verbrauch_ohne    numeric(4,1) not null check (verbrauch_ohne between 10 and 80),
  tempo             smallint not null check (tempo in (80, 90, 100)),
  gelaende          text not null check (gelaende in ('flach', 'huegelig', 'bergig')),
  strecke_km        integer not null check (strecke_km between 50 and 5000),
  -- Freiwillig
  anhaenger         text check (char_length(anhaenger) between 1 and 60),
  verbrauch_geplant numeric(4,1) check (verbrauch_geplant between 9 and 200),
  akku_kwh          numeric(4,1) check (akku_kwh between 10 and 300),
  gewicht_kg        integer check (gewicht_kg between 50 and 5000),
  hoehe_m           numeric(3,2) check (hoehe_m between 0.3 and 4),
  wind              text check (wind in ('wenig', 'gegenwind', 'rueckenwind', 'seitenwind')),
  temperatur        smallint check (temperatur between -30 and 50),
  zielland          text check (zielland ~ '^[A-Z]{2}$'),
  primary key (user_id, id),
  constraint verbrauchsspenden_sonstiges check ((klasse = 'sonstiges') = (klasse_text is not null)),
  constraint verbrauchsspenden_koffer check ((klasse in ('koffer-flach', 'koffer-hoch')) = (front_schraeg is not null))
);

-- Zähler für das Tageslimit. Nötig, weil die Spende selbst nur den Monat kennt. Ältere Tage werden bei der nächsten
-- Spende gelöscht, egal von wem. Wer löscht und neu spendet, umgeht das Limit damit nicht.
create table if not exists public.verbrauchsspenden_zaehler (
  user_id  uuid not null references auth.users (id) on delete cascade,
  tag      date not null,
  anzahl   smallint not null default 1,
  primary key (user_id, tag)
);

-- Zugriffsregeln: Jede Person sieht und löscht nur ihre eigenen Spenden. Direkt anlegen oder ändern kann niemand.
alter table public.verbrauchsspenden enable row level security;
alter table public.verbrauchsspenden_zaehler enable row level security;  -- keine Regel = kein Zugriff
drop policy if exists "eigene lesen" on public.verbrauchsspenden;
create policy "eigene lesen" on public.verbrauchsspenden
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "eigene löschen" on public.verbrauchsspenden;
create policy "eigene löschen" on public.verbrauchsspenden
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.verbrauchsspenden, public.verbrauchsspenden_zaehler from anon, authenticated;
grant select, delete on public.verbrauchsspenden to authenticated;

-- Antwort: 'ok' (gespeichert) oder 'limit' (heute schon 10 Spenden). Unzulässige Werte lehnen die Regeln der Tabelle ab.
create or replace function public.verbrauch_spenden(
  p_id uuid, p_einwilligung text, p_auto text, p_klasse text, p_verbrauch_mit numeric, p_verbrauch_ohne numeric,
  p_tempo integer, p_gelaende text, p_strecke_km integer,
  p_klasse_text text default null, p_front_schraeg boolean default null, p_anhaenger text default null,
  p_verbrauch_geplant numeric default null, p_akku_kwh numeric default null, p_gewicht_kg integer default null,
  p_hoehe_m numeric default null, p_wind text default null, p_temperatur integer default null, p_zielland text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_konto uuid := auth.uid();
  v_heute date := (now() at time zone 'Europe/Berlin')::date;
begin
  if v_konto is null then raise exception 'Nicht angemeldet' using errcode = '42501'; end if;
  -- Noch einmal geschickt (Antwort verloren): zählt nicht neu, inzwischen Korrigiertes wird unten übernommen
  if not exists (select 1 from public.verbrauchsspenden where id = p_id and user_id = v_konto) then
    delete from public.verbrauchsspenden_zaehler where tag < v_heute;
    insert into public.verbrauchsspenden_zaehler as z (user_id, tag) values (v_konto, v_heute)
      on conflict (user_id, tag) do update set anzahl = z.anzahl + 1 where z.anzahl < 10;
    if not found then return 'limit'; end if;
  end if;

  insert into public.verbrauchsspenden (id, user_id, monat, einwilligung, auto, klasse, klasse_text, front_schraeg,
    verbrauch_mit, verbrauch_ohne, tempo, gelaende, strecke_km, anhaenger, verbrauch_geplant, akku_kwh, gewicht_kg,
    hoehe_m, wind, temperatur, zielland)
  values (p_id, v_konto, pg_catalog.date_trunc('month', v_heute::timestamp)::date, p_einwilligung, btrim(p_auto), p_klasse,
    btrim(p_klasse_text), p_front_schraeg, p_verbrauch_mit, p_verbrauch_ohne, p_tempo, p_gelaende, p_strecke_km,
    btrim(p_anhaenger), p_verbrauch_geplant, p_akku_kwh, p_gewicht_kg, p_hoehe_m, p_wind, p_temperatur, p_zielland)
  on conflict (user_id, id) do update set
    einwilligung = excluded.einwilligung, auto = excluded.auto, klasse = excluded.klasse,
    klasse_text = excluded.klasse_text, front_schraeg = excluded.front_schraeg,
    verbrauch_mit = excluded.verbrauch_mit, verbrauch_ohne = excluded.verbrauch_ohne, tempo = excluded.tempo,
    gelaende = excluded.gelaende, strecke_km = excluded.strecke_km, anhaenger = excluded.anhaenger,
    verbrauch_geplant = excluded.verbrauch_geplant, akku_kwh = excluded.akku_kwh,
    gewicht_kg = excluded.gewicht_kg, hoehe_m = excluded.hoehe_m, wind = excluded.wind,
    temperatur = excluded.temperatur, zielland = excluded.zielland;
  return 'ok';
end $$;

revoke all on function public.verbrauch_spenden from public, anon;
grant execute on function public.verbrauch_spenden to authenticated;

commit;

-- Rückgängig machen (löscht alle Spenden!):
--   drop function public.verbrauch_spenden;
--   drop table public.verbrauchsspenden, public.verbrauchsspenden_zaehler;
