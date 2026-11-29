-- ============================================================
-- Parkium · Panel del recinto (27 oct 2026)
--  · Cámaras: el admin las crea, edita, activa/desactiva y elimina; define qué plazas
--    cubre cada una y dónde está en el plano.
--  · Historial de ocupación: una foto de cada recinto cada 10 minutos (pg_cron).
--  · Analíticas: ingresos, ganancia neta, reservas, no-show, ocupación por hora...
-- ============================================================

-- ---------- cámaras ----------
alter table public.camaras
  add column if not exists plazas      text[] not null default '{}',   -- códigos de plaza que cubre ({} = todo su nivel)
  add column if not exists ubicacion   jsonb,                           -- {x, y, angulo} en metros del plano del nivel
  add column if not exists descripcion text   not null default '';

grant select (plazas, ubicacion, descripcion) on public.camaras to authenticated;

-- Crea o edita una cámara del recinto (solo su admin)
create or replace function public.guardar_camara(p_centro_id text, p_camara jsonb)
returns public.camaras
language plpgsql security definer set search_path = public as $$
declare
  v_id text := nullif(p_camara->>'id', '');
  v_nivel text := nullif(p_camara->>'nivel_id', '');
  v_plazas text[];
  v_fila public.camaras;
begin
  perform public.exigir_admin(p_centro_id);
  if coalesce(trim(p_camara->>'nombre'), '') = '' then raise exception 'Ponle un nombre a la cámara.' using errcode = 'P0001'; end if;
  if v_nivel is not null and not exists (select 1 from public.niveles where id = v_nivel and centro_id = p_centro_id) then
    raise exception 'Ese nivel no es de este recinto.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct upper(x)), '{}') into v_plazas
    from jsonb_array_elements_text(coalesce(p_camara->'plazas', '[]'::jsonb)) x;
  -- Las plazas tienen que existir en el nivel elegido
  if v_nivel is not null and exists (select 1 from unnest(v_plazas) c
       where not exists (select 1 from public.plazas p where p.nivel_id = v_nivel and p.codigo = c)) then
    raise exception 'Hay plazas que no están en ese nivel: revisa los códigos.' using errcode = 'P0001';
  end if;
  if v_id is not null and exists (select 1 from public.camaras where id = v_id and centro_id <> p_centro_id) then
    raise exception 'Esa cámara es de otro recinto.' using errcode = '42501';
  end if;
  if v_id is null then
    v_id := p_centro_id || '-cam-' || substr(md5(gen_random_uuid()::text), 1, 6);
  end if;
  insert into public.camaras (id, centro_id, nivel_id, nombre, activa, plazas, ubicacion, descripcion)
  values (v_id, p_centro_id, v_nivel, trim(p_camara->>'nombre'), coalesce((p_camara->>'activa')::boolean, true),
          v_plazas, p_camara->'ubicacion', coalesce(p_camara->>'descripcion', ''))
  on conflict (id) do update set
    nivel_id = excluded.nivel_id, nombre = excluded.nombre, activa = excluded.activa,
    plazas = excluded.plazas, ubicacion = excluded.ubicacion, descripcion = excluded.descripcion
  returning * into v_fila;
  v_fila.token_hash := null;   -- nunca sale de la base
  return v_fila;
end $$;

create or replace function public.borrar_camara(p_camara_id text)
returns void language plpgsql security definer set search_path = public as $$
declare v_centro text;
begin
  select centro_id into v_centro from public.camaras where id = p_camara_id;
  if not found then raise exception 'Esa cámara no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_centro);
  delete from public.camaras where id = p_camara_id;
end $$;

-- Una cámara desactivada no puede informar (su token deja de servir hasta reactivarla)
create or replace function public.camara_activa_o_error()
returns trigger language plpgsql as $$
begin
  if new.activa = false then new.ultimo_latido := null; end if;
  return new;
end $$;
drop trigger if exists camara_activa on public.camaras;
create trigger camara_activa before update of activa on public.camaras
  for each row execute function public.camara_activa_o_error();

-- ---------- historial de ocupación ----------
create table if not exists public.ocupacion_historial (
  centro_id  text not null references public.centros(id) on delete cascade,
  momento    timestamptz not null,
  total      integer not null,
  ocupadas   integer not null,
  reservadas integer not null,
  primary key (centro_id, momento)
);
alter table public.ocupacion_historial enable row level security;
drop policy if exists "historial: admin del recinto" on public.ocupacion_historial;
create policy "historial: admin del recinto" on public.ocupacion_historial
  for select to authenticated using (public.es_admin_centro(centro_id));
grant select on public.ocupacion_historial to authenticated;

create or replace function public.guardar_foto_ocupacion()
returns void language sql security definer set search_path = public as $$
  insert into public.ocupacion_historial (centro_id, momento, total, ocupadas, reservadas)
  select p.centro_id, date_trunc('minute', now()), count(*),
         count(*) filter (where p.estado_sensor = 'ocupada'),
         count(*) filter (where p.estado_sensor <> 'ocupada' and p.reservada_hasta > now())
  from public.plazas p join public.centros c on c.id = p.centro_id and c.activo
  group by p.centro_id
  on conflict do nothing
$$;
select cron.unschedule('parkium-foto-ocupacion') where exists (select 1 from cron.job where jobname = 'parkium-foto-ocupacion');
select cron.schedule('parkium-foto-ocupacion', '*/10 * * * *', $$select public.guardar_foto_ocupacion()$$);

-- ---------- analíticas del recinto ----------
-- Comisión de Parkium según el modelo de negocio del informe: 2 % del ticket, con piso de $110 por reserva pagada.
create or replace function public.comision_parkium(p_ticket integer)
returns integer language sql immutable as $$ select greatest(round(coalesce(p_ticket, 0) * 0.02)::int, 110) $$;

create or replace function public.analitica_centro(p_centro_id text, p_desde timestamptz, p_hasta timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.exigir_admin(p_centro_id);
  with res as (
    select * from public.reservas where centro_id = p_centro_id and creada_en >= p_desde and creada_en < p_hasta
  ),
  pag as (
    select p.*, date_trunc('day', p.creado_en at time zone 'America/Santiago') as dia
    from public.pagos p join public.reservas x on x.id = p.reserva_id
    where x.centro_id = p_centro_id and p.estado = 'aprobado' and p.creado_en >= p_desde and p.creado_en < p_hasta
  ),
  pagadas as (select * from res where pagada_en is not null and not reembolso),
  hist as (
    select extract(hour from momento at time zone 'America/Santiago')::int as hora,
           avg(100.0 * (ocupadas + reservadas) / nullif(total, 0)) as pct,
           max(100.0 * (ocupadas + reservadas) / nullif(total, 0)) as pico
    from public.ocupacion_historial
    where centro_id = p_centro_id and momento >= p_desde and momento < p_hasta
    group by 1
  )
  select jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'ingresos', coalesce((select sum(monto) from pag), 0),
    'ingresos_adelantos', coalesce((select sum(monto) from pag where tipo = 'adelanto'), 0),
    'ingresos_saldos', coalesce((select sum(monto) from pag where tipo = 'saldo'), 0),
    -- Lo que cobra el recinto por estacionamiento (minutos × tarifa, o el adelanto si fue menos)
    'cobrado_estadias', coalesce((select sum(greatest(coalesce(total, 0), adelanto)) from pagadas where estado = 'finalizada'), 0)
                       + coalesce((select sum(adelanto) from pagadas where estado = 'expirada'), 0),
    'comision_parkium', coalesce((select sum(public.comision_parkium(greatest(coalesce(total, 0), adelanto))) from pagadas), 0),
    'reservas', (select count(*) from res),
    'reservas_pagadas', (select count(*) from pagadas),
    'por_estado', coalesce((select jsonb_object_agg(estado, n) from (select estado, count(*) n from res group by estado) e), '{}'),
    'no_show', (select count(*) from res where estado = 'expirada' and pagada_en is not null),
    'canceladas_reembolso', (select count(*) from res where reembolso),
    'minutos_promedio', coalesce((select round(avg(minutos)) from res where estado = 'finalizada'), 0),
    'ticket_promedio', coalesce((select round(avg(greatest(coalesce(total, 0), adelanto))) from pagadas where estado = 'finalizada'), 0),
    'llegada_promedio_min', coalesce((select round(avg(extract(epoch from (llegada - pagada_en)) / 60)) from res where llegada is not null and pagada_en is not null), 0),
    'ocupacion_promedio', coalesce((select round(avg(100.0 * (ocupadas + reservadas) / nullif(total, 0))) from public.ocupacion_historial
                                     where centro_id = p_centro_id and momento >= p_desde and momento < p_hasta), 0),
    'ocupacion_pico', coalesce((select round(max(pico)) from hist), 0),
    'por_hora', coalesce((select jsonb_agg(jsonb_build_object('hora', hora, 'pct', round(pct), 'pico', round(pico)) order by hora) from hist), '[]'),
    'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'), 'ingresos', d.ingresos, 'reservas', coalesce(n.n, 0)) order by d.dia)
                         from (select dia, sum(monto) ingresos from pag group by dia) d
                         left join (select date_trunc('day', creada_en at time zone 'America/Santiago') dia, count(*) n from res group by 1) n on n.dia = d.dia), '[]'),
    'reservas_por_hora', coalesce((select jsonb_agg(jsonb_build_object('hora', h, 'n', n) order by h)
                         from (select extract(hour from creada_en at time zone 'America/Santiago')::int h, count(*) n from res group by 1) x), '[]'),
    'top_plazas', coalesce((select jsonb_agg(jsonb_build_object('codigo', codigo, 'nivel', nivel, 'n', n) order by n desc)
                         from (select codigo, nivel, count(*) n from res group by codigo, nivel order by count(*) desc limit 5) t), '[]')
  ) into r;
  return r;
end $$;

revoke all on function public.guardar_camara(text, jsonb), public.borrar_camara(text),
  public.analitica_centro(text, timestamptz, timestamptz), public.guardar_foto_ocupacion() from public, anon;
grant execute on function public.guardar_camara(text, jsonb), public.borrar_camara(text),
  public.analitica_centro(text, timestamptz, timestamptz) to authenticated;
