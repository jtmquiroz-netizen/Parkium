-- ============================================================
-- Parkium · cargo por servicio que paga el conductor
-- Antes, Parkium descontaba al recinto una comisión del 2 % con un mínimo de $110
-- por reserva. En la práctica casi siempre se cobraba el mínimo, y en un recinto
-- gratuito (adelanto de $500) era el 22 % de lo que recibía.
-- Ahora el conductor paga los $110 aparte, junto con el adelanto («servicio Parkium»),
-- y el recinto recibe el 100 % de su adelanto y de su tarifa.
--  · centros.cargo_servicio: lo define Parkium (el admin del recinto no lo puede cambiar)
--  · reservas.cargo_servicio: queda fijo al crear la reserva (0 si el recinto no cobra adelanto)
--  · Transbank cobra adelanto + cargo; si se cancela a tiempo (ver 1300: 5 minutos) se devuelve todo
--  · si no llega, el adelanto queda para el recinto y el cargo para Parkium
-- ============================================================

alter table public.centros
  add column if not exists cargo_servicio integer not null default 110 check (cargo_servicio >= 0);
alter table public.reservas
  add column if not exists cargo_servicio integer not null default 0 check (cargo_servicio >= 0);

create or replace function public.crear_reserva(p_plaza_id text, p_minutos integer default 15)
returns public.reservas language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_p public.plazas;
  v_c public.centros;
  v_nivel text;
  v_r public.reservas;
  v_restriccion text;
begin
  if v_uid is null then
    raise exception 'Necesitas una cuenta para reservar.' using errcode = '28000';
  end if;
  perform public.expirar_reservas();

  -- Bloquea la plaza: si dos personas reservan a la vez, la segunda espera
  select * into v_p from public.plazas where id = p_plaza_id for update;
  if not found then raise exception 'Esa plaza no existe.' using errcode = 'P0002'; end if;
  select * into v_c from public.centros where id = v_p.centro_id;
  if not v_c.activo or not v_c.reservable then
    raise exception 'Este recinto no acepta reservas.' using errcode = 'P0001';
  end if;
  if not (p_minutos = any (v_c.minutos_llegada)) then
    raise exception 'Elige un tiempo de llegada válido (%).', array_to_string(v_c.minutos_llegada, ', ') using errcode = 'P0001';
  end if;
  if exists (select 1 from public.reservas where perfil_id = v_uid and estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'Ya tienes una reserva en curso. Termínala o cancélala antes de hacer otra.' using errcode = 'P0001';
  end if;
  if v_p.estado_sensor = 'ocupada' or exists (
       select 1 from public.reservas where plaza_id = p_plaza_id and estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'Esa plaza se acaba de ocupar. Elige otra.' using errcode = 'P0001';
  end if;
  select nombre into v_nivel from public.niveles where id = v_p.nivel_id;

  insert into public.reservas (perfil_id, centro_id, plaza_id, centro_nombre, codigo, nivel, estado,
                               minutos_llegada, adelanto, cargo_servicio, tarifa_min, expira_en)
  values (v_uid, v_c.id, v_p.id, v_c.nombre, v_p.codigo, v_nivel, 'pendiente_pago',
          p_minutos, v_c.adelanto, case when v_c.adelanto > 0 then v_c.cargo_servicio else 0 end, v_c.tarifa_min, now() + interval '10 minutes')   -- 10 min para pagar
  returning * into v_r;
  return v_r;
exception when unique_violation then
  get stacked diagnostics v_restriccion = constraint_name;
  if v_restriccion = 'reservas_una_en_curso_por_persona' then
    raise exception 'Ya tienes una reserva en curso. Termínala o cancélala antes de hacer otra.' using errcode = 'P0001';
  end if;
  raise exception 'Esa plaza se acaba de reservar. Elige otra.' using errcode = 'P0001';
end $$;

-- Analíticas: los ingresos del recinto ya no incluyen el cargo por servicio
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
    select p.tipo, p.creado_en, p.monto - (case when p.tipo = 'adelanto' then x.cargo_servicio else 0 end) as monto,
           date_trunc('day', p.creado_en at time zone 'America/Santiago') as dia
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
    -- Cargo por servicio: lo paga el conductor aparte, no se descuenta al recinto
    'cargo_servicio', coalesce((select sum(cargo_servicio) from pagadas), 0),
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

-- Liquidación: lo que se transfiere al recinto es lo cobrado (sin el cargo) menos los reembolsos.
-- El cargo por servicio aparece aparte, como ingreso de Parkium.
create or replace function public.liquidacion_centro(p_centro_id text, p_mes date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_ini timestamptz := (date_trunc('month', p_mes)::timestamp at time zone 'America/Santiago');
  v_fin timestamptz := ((date_trunc('month', p_mes) + interval '1 month')::timestamp at time zone 'America/Santiago');
  r jsonb;
begin
  perform public.exigir_admin(p_centro_id);
  with pg as (
    select p.creado_en, p.actualizado_en, p.tipo, p.metodo, p.monto, p.estado, p.autorizacion,
           case when p.tipo = 'adelanto' then x.cargo_servicio else 0 end as cargo,
           p.monto - case when p.tipo = 'adelanto' then x.cargo_servicio else 0 end as recinto,
           pl.codigo as plaza, x.id as reserva
    from public.pagos p
    join public.reservas x on x.id = p.reserva_id
    left join public.plazas pl on pl.id = x.plaza_id
    where x.centro_id = p_centro_id and p.estado in ('aprobado', 'anulado')
  ),
  cobros as (
    select (creado_en at time zone 'America/Santiago')::date as dia, tipo, monto, cargo, recinto from pg
    where creado_en >= v_ini and creado_en < v_fin
  ),
  devol as (
    select (actualizado_en at time zone 'America/Santiago')::date as dia, monto, cargo, recinto from pg
    where estado = 'anulado' and actualizado_en >= v_ini and actualizado_en < v_fin
  ),
  dias as (
    select d::date as dia from generate_series(date_trunc('month', p_mes), date_trunc('month', p_mes) + interval '1 month' - interval '1 day', interval '1 day') d
  ),
  por_dia as (
    select d.dia,
           (select count(*) from cobros c where c.dia = d.dia) as pagos,
           coalesce((select sum(recinto) from cobros c where c.dia = d.dia), 0) as cobrado,
           coalesce((select sum(recinto) from devol v where v.dia = d.dia), 0) as reembolsos,
           coalesce((select sum(cargo) from cobros c where c.dia = d.dia), 0)
             - coalesce((select sum(cargo) from devol v where v.dia = d.dia), 0) as cargo_servicio
    from dias d
  )
  select jsonb_build_object(
    'centro_id', p_centro_id,
    'centro', (select nombre from public.centros where id = p_centro_id),
    'mes', to_char(p_mes, 'YYYY-MM'),
    'desde', v_ini, 'hasta', v_fin,
    'en_curso', now() < v_fin,
    'pagos', (select count(*) from cobros),
    'cobrado_transbank', coalesce((select sum(monto) from cobros), 0),
    'cobrado', (select coalesce(sum(cobrado), 0) from por_dia),
    'cobrado_adelantos', coalesce((select sum(recinto) from cobros where tipo = 'adelanto'), 0),
    'cobrado_saldos', coalesce((select sum(recinto) from cobros where tipo = 'saldo'), 0),
    'reembolsos', (select coalesce(sum(reembolsos), 0) from por_dia),
    'reembolsos_total', coalesce((select sum(monto) from devol), 0),
    'cargo_servicio', (select coalesce(sum(cargo_servicio), 0) from por_dia),
    'reservas_cobradas', (select count(*) from cobros where tipo = 'adelanto'),
    'neto', (select coalesce(sum(cobrado - reembolsos), 0) from por_dia),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object(
                  'dia', dia, 'pagos', pagos, 'cobrado', cobrado, 'reembolsos', reembolsos,
                  'cargo_servicio', cargo_servicio, 'neto', cobrado - reembolsos) order by dia), '[]'::jsonb)
                from por_dia where pagos > 0 or reembolsos > 0),
    -- Detalle para contabilidad, sin datos de las personas
    'detalle', (select coalesce(jsonb_agg(jsonb_build_object(
                  'fecha', creado_en, 'reserva', reserva, 'plaza', plaza, 'tipo', tipo, 'metodo', metodo,
                  'monto', monto, 'cargo', cargo, 'recinto', recinto, 'estado', estado, 'autorizacion', autorizacion,
                  'anulado_en', case when estado = 'anulado' then actualizado_en end) order by creado_en), '[]'::jsonb)
                from pg where (creado_en >= v_ini and creado_en < v_fin)
                   or (estado = 'anulado' and actualizado_en >= v_ini and actualizado_en < v_fin))
  ) into r;
  return r;
end $$;

-- Ya no se usa: el recinto no paga comisión
drop function if exists public.comision_parkium(integer);
