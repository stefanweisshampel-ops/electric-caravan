-- =====================================================================
-- Umstellung einer bestehenden Datenbank: pro Konto nur eine Bewertung je Standort,
-- auch bei abweichender Schreibweise von site_key. Gleiche Regeln wie in schema.sql.
--
-- Es wird keine Bewertung gelöscht oder geändert. Passt eine vorhandene nicht zu den
-- Regeln, bricht Schritt 2 mit einer Fehlermeldung ab und alles bleibt, wie es war.
--
-- Anleitung:
-- 1. supabase.com → Projekt öffnen → links „SQL Editor“ → „New query“.
-- 2. Nur SCHRITT 1 einfügen → „Run“. Erwartet: keine Zeilen („No rows returned“).
--    Kommen Zeilen: hier aufhören, nichts löschen und die Zeilen erst ansehen.
-- 3. Neue Abfrage: SCHRITT 2 einfügen (von begin bis commit) → „Run“. Erwartet: „Success“.
--    Warnt Supabase vor „destructive operations“: Gemeint ist „drop constraint if exists“,
--    das nur diese neuen Regeln selbst ersetzt. Bestätigen.
-- 4. Neue Abfrage: SCHRITT 3 einfügen → „Run“. Erwartet: 3 Zeilen.
-- 5. Auf gespann-lader.de eine eigene Bewertung ändern und speichern: muss wie bisher gehen.
-- =====================================================================

-- ---------- SCHRITT 1: nur nachsehen, ändert nichts ---------------------
with r as (
  select id, user_id, site_key, lat, lon, status, updated_at,
         site_key ~ '^[A-Z]{2}--?(0|[1-9][0-9]?)\.[0-9]{4}_-?(0|[1-9][0-9]{0,2})\.[0-9]{4}$' as format_ok,
         regexp_replace(substr(site_key, 4), '-(0\.0000)(_|$)', '\1\2', 'g') as ort
  from public.ratings
), p as (
  select r.*,
         case when format_ok
              then abs(split_part(substr(site_key, 4), '_', 1)::double precision - lat) <= 0.005
               and abs(split_part(substr(site_key, 4), '_', 2)::double precision - lon) <= 0.005
         end as ort_ok,
         count(*) over (partition by user_id, ort) as anzahl
  from r
)
select id, site_key, lat, lon, status, updated_at,
       case when not format_ok then 'andere Schreibweise'
            when not ort_ok then 'lat/lon passen nicht zum Schlüssel'
            else 'mehrfach vom selben Konto' end as problem
from p
where not format_ok or not ort_ok or anzahl > 1
order by site_key;

-- ---------- SCHRITT 2: Regeln einschalten -------------------------------
begin;

alter table public.ratings drop constraint if exists ratings_site_key_format;
alter table public.ratings add constraint ratings_site_key_format
  check (site_key ~ '^[A-Z]{2}--?(0|[1-9][0-9]?)\.[0-9]{4}_-?(0|[1-9][0-9]{0,2})\.[0-9]{4}$');

alter table public.ratings drop constraint if exists ratings_site_key_ort;
alter table public.ratings add constraint ratings_site_key_ort
  check (abs(split_part(substr(site_key, 4), '_', 1)::double precision - lat) <= 0.005
     and abs(split_part(substr(site_key, 4), '_', 2)::double precision - lon) <= 0.005);

create unique index if not exists ratings_konto_ort_idx on public.ratings
  (user_id, regexp_replace(substr(site_key, 4), '-(0\.0000)(_|$)', '\1\2', 'g'));

commit;

-- ---------- SCHRITT 3: Kontrolle ----------------------------------------
select conname as regel from pg_constraint
where conrelid = 'public.ratings'::regclass and conname in ('ratings_site_key_format', 'ratings_site_key_ort')
union all
select indexname from pg_indexes where schemaname = 'public' and indexname = 'ratings_konto_ort_idx';

-- Rückgängig machen (nur bei Problemen, die Bewertungen bleiben):
--   alter table public.ratings drop constraint ratings_site_key_format, drop constraint ratings_site_key_ort;
--   drop index public.ratings_konto_ort_idx;
