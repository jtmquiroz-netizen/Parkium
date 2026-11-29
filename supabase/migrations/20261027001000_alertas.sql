-- ============================================================
-- Parkium · alertas operativas para el recinto
--  · cámara sin señal: una cámara activa que lleva más de N minutos sin latido
--  · ocupación alta: el recinto pasa del umbral (por defecto 90 %)
--  · estadía larga: un auto lleva más de N horas en la misma plaza (posible abandono)
-- Cada minuto revisar_alertas() abre las que aparecen y cierra solas las que ya no se cumplen.
-- Los umbrales los define cada recinto en el panel (centros.alertas_config).
-- ============================================================

alter table public.centros
  add column if not exists alertas_config jsonb not null
    default '{"ocupacion": 90, "sin_senal_min": 10, "horas_max": 8}'::jsonb;

create table if not exists public.alertas (
  id             bigint generated always as identity primary key,
  centro_id      text not null references public.centros(id) on delete cascade,
  tipo           text not null check (tipo in ('camara', 'ocupacion', 'estadia')),
  clave          text not null,            -- qué la provoca: 'camara:<id>', 'ocupacion', 'estadia:<plaza>'
  nivel          text not null default 'aviso' check (nivel in ('aviso', 'urgente')),
  mensaje        text not null,
  creada_en      timestamptz not null default now(),
  actualizada_en timestamptz not null default now(),
  revisada_en    timestamptz,
  revisada_por   uuid references public.perfiles(id) on delete set null,
  resuelta_en    timestamptz
);
-- Una sola alerta abierta por motivo
create unique index if not exists alertas_abierta_unica on public.alertas (centro_id, clave) where resuelta_en is null;
create index if not exists alertas_centro_idx on public.alertas (centro_id, creada_en desc);

alter table public.alertas enable row level security;
drop policy if exists "alertas: admin del recinto" on public.alertas;
create policy "alertas: admin del recinto" on public.alertas
  for select to authenticated using (public.es_admin_centro(centro_id));
grant select on public.alertas to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'alertas') then
    alter publication supabase_realtime add table public.alertas;
  end if;
end $$;

-- Lo que hoy está mal en cada recinto conectado (una fila por motivo)
create or replace function public.condiciones_alerta()
returns table (centro_id text, tipo text, clave text, nivel text, mensaje text)
language sql stable security definer set search_path = public as $$
  with cfg as (
    select c.id,
           coalesce((c.alertas_config->>'ocupacion')::int, 90)     as ocupacion,
           coalesce((c.alertas_config->>'sin_senal_min')::int, 10) as sin_senal_min,
           coalesce((c.alertas_config->>'horas_max')::int, 8)      as horas_max
    from public.centros c where c.activo and c.conectado
  )
  -- Cámaras sin señal (o que nunca se conectaron)
  select k.centro_id, 'camara', 'camara:' || k.id, 'urgente',
         case when k.ultimo_latido is null then 'La cámara «' || k.nombre || '» nunca se ha conectado'
              else 'La cámara «' || k.nombre || '» no envía señal desde las '
                   || to_char(k.ultimo_latido at time zone 'America/Santiago', 'HH24:MI') end
  from public.camaras k join cfg on cfg.id = k.centro_id
  where k.activa and coalesce(k.ultimo_latido, k.creada_en) < now() - make_interval(mins => cfg.sin_senal_min)
  union all
  -- Ocupación sobre el umbral (ocupadas + reservadas)
  select o.centro_id, 'ocupacion', 'ocupacion', case when o.pct >= 100 then 'urgente' else 'aviso' end,
         case when o.pct >= 100 then 'Estacionamiento lleno: no quedan plazas libres'
              else 'Ocupación al ' || o.pct || ' % (' || o.libres || ' plazas libres)' end
  from (
    select p.centro_id, cfg.ocupacion as umbral,
           floor(100.0 * count(*) filter (where p.estado_sensor = 'ocupada' or p.reservada_hasta > now()) / count(*))::int as pct,
           count(*) filter (where p.estado_sensor = 'libre' and (p.reservada_hasta is null or p.reservada_hasta <= now())) as libres
    from public.plazas p join cfg on cfg.id = p.centro_id
    group by p.centro_id, cfg.ocupacion
  ) o
  where o.pct >= o.umbral
  union all
  -- Autos que llevan demasiado tiempo en la misma plaza
  select p.centro_id, 'estadia', 'estadia:' || p.id, 'aviso',
         'Un auto lleva ' || floor(extract(epoch from now() - p.actualizado_en) / 3600)::int
         || ' h en la plaza ' || p.codigo || ' (nivel ' || n.nombre || ')'
  from public.plazas p join cfg on cfg.id = p.centro_id join public.niveles n on n.id = p.nivel_id
  where p.estado_sensor = 'ocupada' and p.actualizado_en < now() - make_interval(hours => cfg.horas_max)
$$;

-- Abre, actualiza y cierra las alertas. La corre pg_cron cada minuto.
create or replace function public.revisar_alertas()
returns void language plpgsql security definer set search_path = public as $$
begin
  create temp table if not exists _cond on commit drop as select * from public.condiciones_alerta() limit 0;
  truncate _cond;
  insert into _cond select * from public.condiciones_alerta();

  insert into public.alertas (centro_id, tipo, clave, nivel, mensaje)
  select centro_id, tipo, clave, nivel, mensaje from _cond
  on conflict (centro_id, clave) where resuelta_en is null do update
    set mensaje = excluded.mensaje, nivel = excluded.nivel, actualizada_en = now(),
        -- Si empeora (de aviso a urgente), vuelve a pedir atención
        revisada_en = case when alertas.nivel = 'aviso' and excluded.nivel = 'urgente' then null else alertas.revisada_en end
    where alertas.mensaje is distinct from excluded.mensaje or alertas.nivel is distinct from excluded.nivel;

  update public.alertas a set resuelta_en = now(), actualizada_en = now()
  where a.resuelta_en is null
    and not exists (select 1 from _cond c where c.centro_id = a.centro_id and c.clave = a.clave);
end $$;
revoke execute on function public.revisar_alertas() from public, anon, authenticated;
revoke execute on function public.condiciones_alerta() from public, anon, authenticated;

select cron.unschedule('parkium-alertas') where exists (select 1 from cron.job where jobname = 'parkium-alertas');
select cron.schedule('parkium-alertas', '* * * * *', $$select public.revisar_alertas()$$);

-- El admin marca una alerta como revisada (sigue abierta hasta que se resuelva sola)
create or replace function public.marcar_alerta_revisada(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_centro text;
begin
  select centro_id into v_centro from public.alertas where id = p_id;
  if v_centro is null then raise exception 'La alerta no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_centro);
  update public.alertas set revisada_en = now(), revisada_por = auth.uid(), actualizada_en = now() where id = p_id;
end $$;
grant execute on function public.marcar_alerta_revisada(bigint) to authenticated;

-- guardar_centro ahora también acepta los umbrales de las alertas
create or replace function public.guardar_centro(p_centro_id text, p_datos jsonb)
returns public.centros language plpgsql security definer set search_path = public
as $$
declare v_c public.centros; v_cfg jsonb;
begin
  perform public.exigir_admin(p_centro_id);
  if p_datos ? 'entradas' and jsonb_typeof(p_datos->'entradas') <> 'array' then
    raise exception 'Las entradas deben ser una lista.' using errcode = '22023';
  end if;
  if p_datos ? 'alertas_config' then
    v_cfg := p_datos->'alertas_config';
    if coalesce((v_cfg->>'ocupacion')::int, 90) not between 50 and 100
       or coalesce((v_cfg->>'sin_senal_min')::int, 10) not between 2 and 1440
       or coalesce((v_cfg->>'horas_max')::int, 8) not between 1 and 72 then
      raise exception 'Umbrales fuera de rango: ocupación 50–100 %%, sin señal 2–1440 min, estadía 1–72 h.' using errcode = '22023';
    end if;
    v_cfg := jsonb_build_object(
      'ocupacion', coalesce((v_cfg->>'ocupacion')::int, 90),
      'sin_senal_min', coalesce((v_cfg->>'sin_senal_min')::int, 10),
      'horas_max', coalesce((v_cfg->>'horas_max')::int, 8));
  end if;
  update public.centros set
    tarifa_min      = coalesce((p_datos->>'tarifa_min')::int, tarifa_min),
    adelanto        = coalesce((p_datos->>'adelanto')::int, adelanto),
    apertura        = coalesce(p_datos->>'apertura', apertura),
    cierre          = coalesce(p_datos->>'cierre', cierre),
    reservable      = coalesce((p_datos->>'reservable')::boolean, reservable),
    techado         = coalesce((p_datos->>'techado')::boolean, techado),
    direccion       = coalesce(p_datos->>'direccion', direccion),
    minutos_llegada = coalesce((select array_agg(v::int) from jsonb_array_elements_text(p_datos->'minutos_llegada') v), minutos_llegada),
    contorno        = case when p_datos ? 'contorno' then nullif(p_datos->'contorno', 'null'::jsonb) else contorno end,
    entradas        = coalesce(p_datos->'entradas', entradas),
    alertas_config  = coalesce(v_cfg, alertas_config)
  where id = p_centro_id
  returning * into v_c;
  -- Con los umbrales nuevos, revisa de inmediato
  if v_cfg is not null then perform public.revisar_alertas(); end if;
  return v_c;
end $$;
