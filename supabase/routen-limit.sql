-- =====================================================================
-- Abfragelimit für die Routenplanung (Edge Function „route-planen“)
-- NOCH NICHT AUSGEFÜHRT. Erst vor dem Veröffentlichen der Function im SQL-Editor von Supabase ausführen.
--
-- openrouteservice erlaubt im Standard-Plan 2.000 Routen am Tag und 40 pro Minute. Wir bleiben darunter:
-- 1.500 in 24 Stunden und 30 pro Minute insgesamt, 20 in 24 Stunden je Konto.
-- Gespeichert werden nur Konto und Zeitpunkt, nie Start oder Ziel. Nach 24 Stunden wird gelöscht
-- (bei der nächsten Planung, egal von wem).
-- Lässt sich gefahrlos mehrfach ausführen.
-- =====================================================================
begin;

create table if not exists public.routen_abrufe (
  id     bigint generated always as identity primary key,
  konto  uuid references auth.users (id) on delete set null,  -- Konto gelöscht: Der Abruf zählt ohne Kontobezug weiter
  zeit   timestamptz not null default now()
);
create index if not exists routen_abrufe_zeit_idx on public.routen_abrufe (zeit);

-- Niemand liest oder schreibt direkt, nur die Funktion unten.
alter table public.routen_abrufe enable row level security;
revoke all on public.routen_abrufe from anon, authenticated;

-- Antwort: 'ok' (gezählt), 'konto' (Limit des Kontos erreicht) oder 'gesamt' (Limit für alle erreicht)
create or replace function public.routen_freigabe(p_konto uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('routen_freigabe'));  -- gleichzeitige Anfragen nacheinander zählen
  delete from public.routen_abrufe where zeit < now() - interval '24 hours';
  if (select count(*) from public.routen_abrufe where konto = p_konto) >= 20 then return 'konto'; end if;
  if (select count(*) from public.routen_abrufe) >= 1500 then return 'gesamt'; end if;
  if (select count(*) from public.routen_abrufe where zeit > now() - interval '1 minute') >= 30 then return 'gesamt'; end if;
  insert into public.routen_abrufe (konto) values (p_konto);
  return 'ok';
end $$;

-- Nur die Edge Function (geheimer Schlüssel) darf zählen.
revoke all on function public.routen_freigabe(uuid) from public, anon, authenticated;
grant execute on function public.routen_freigabe(uuid) to service_role;

commit;

-- Rückgängig machen (löscht auch die Zählung der letzten 24 Stunden, das Limit beginnt danach wieder bei null;
-- ohne die Funktion plant die Edge Function keine Route mehr):
--   drop function public.routen_freigabe(uuid);
--   drop table public.routen_abrufe;
