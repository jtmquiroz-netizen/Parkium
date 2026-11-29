-- ============================================================
-- Parkium · Recintos reales (27 oct 2026)
--  · conectado: el recinto ya tiene cámaras de Parkium. Los que no, aparecen en la app
--    como "Próximamente" (sin cupos ni reservas): no se inventa su disponibilidad.
--  · fuente: de dónde salen la dirección y la ubicación (p. ej. OpenStreetMap).
-- ============================================================
alter table public.centros
  add column if not exists conectado boolean not null default true,
  add column if not exists fuente    text    not null default '';

-- Un recinto sin cámaras no acepta reservas
create or replace function public.centros_sin_camaras_no_reservan()
returns trigger language plpgsql as $$
begin
  if not new.conectado then new.reservable := false; end if;
  return new;
end $$;
drop trigger if exists centros_conectado on public.centros;
create trigger centros_conectado before insert or update of conectado, reservable on public.centros
  for each row execute function public.centros_sin_camaras_no_reservan();
