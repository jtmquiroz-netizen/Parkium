-- ============================================================
-- Parkium · cobro del modelo 2.1 (Plan de Negocios, noviembre 2026)
-- El conductor ya NO le paga a Parkium: solo paga el adelanto y el saldo, que son del recinto.
-- El recinto le paga a Parkium:
--   · instalación (pago único, se factura fuera de la app),
--   · mantención mensual (centros.mantencion_mensual, $150.000; se factura aparte),
--   · un cargo fijo por cada reserva pagada (centros.cargo_reserva, $100), que se descuenta
--     en la liquidación mensual. Si la reserva se reembolsa (cancelación en 5 min) no hay cargo.
-- reservas.cargo_servicio queda solo para las reservas antiguas (cobro de $110 al conductor);
-- las nuevas lo guardan en 0 y llevan el cargo del recinto en reservas.cargo_recinto.
-- ============================================================

alter table public.centros
  add column if not exists cargo_reserva integer not null default 100 check (cargo_reserva >= 0),
  add column if not exists mantencion_mensual integer not null default 150000 check (mantencion_mensual >= 0);
alter table public.centros alter column cargo_servicio set default 0;
update public.centros set cargo_servicio = 0 where cargo_servicio <> 0;

alter table public.reservas
  add column if not exists cargo_recinto integer not null default 0 check (cargo_recinto >= 0);

-- El cargo del recinto queda fijo al crear la reserva (0 si el recinto no cobra adelanto).
-- Se hace con un disparador para no tocar crear_reserva.
create or replace function public.fijar_cargo_recinto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select case when new.adelanto > 0 then c.cargo_reserva else 0 end into new.cargo_recinto
  from public.centros c where c.id = new.centro_id;
  new.cargo_servicio := 0;   -- el conductor no paga servicio Parkium
  return new;
end $$;
drop trigger if exists reservas_cargo_recinto on public.reservas;
create trigger reservas_cargo_recinto before insert on public.reservas
  for each row execute function public.fijar_cargo_recinto();

-- Analíticas: se agregan el cargo Parkium y la ganancia del recinto ya descontado
alter function public.analitica_centro(text, timestamptz, timestamptz) rename to analitica_centro_base;
revoke execute on function public.analitica_centro_base(text, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.analitica_centro(p_centro_id text, p_desde timestamptz, p_hasta timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  b jsonb := public.analitica_centro_base(p_centro_id, p_desde, p_hasta);   -- revisa que sea admin
  v_cargo integer;
begin
  select coalesce(sum(cargo_recinto), 0) into v_cargo from public.reservas
  where centro_id = p_centro_id and creada_en >= p_desde and creada_en < p_hasta
    and pagada_en is not null and not reembolso;
  return b || jsonb_build_object('cargo_parkium', v_cargo,
                                 'ganancia_recinto', coalesce((b->>'cobrado_estadias')::integer, 0) - v_cargo);
end $$;
revoke execute on function public.analitica_centro(text, timestamptz, timestamptz) from public, anon;
grant execute on function public.analitica_centro(text, timestamptz, timestamptz) to authenticated;

-- Liquidación: neto = cobrado − reembolsos − cargo por reserva pagada; la mantención va aparte
alter function public.liquidacion_centro(text, date) rename to liquidacion_centro_base;
revoke execute on function public.liquidacion_centro_base(text, date) from public, anon, authenticated;

create or replace function public.liquidacion_centro(p_centro_id text, p_mes date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  b jsonb := public.liquidacion_centro_base(p_centro_id, p_mes);   -- revisa que sea admin
  v_ini timestamptz := (date_trunc('month', p_mes)::timestamp at time zone 'America/Santiago');
  v_fin timestamptz := ((date_trunc('month', p_mes) + interval '1 month')::timestamp at time zone 'America/Santiago');
  v_c public.centros;
  v_cargos jsonb;
  v_total integer;
  v_por_dia jsonb;
  v_detalle jsonb;
begin
  select * into v_c from public.centros where id = p_centro_id;
  -- Cargo por día: se suma el día del cobro del adelanto y se resta el día en que se reembolsó
  with pg as (
    select p.creado_en, p.actualizado_en, p.estado, x.cargo_recinto as c
    from public.pagos p join public.reservas x on x.id = p.reserva_id
    where x.centro_id = p_centro_id and p.tipo = 'adelanto' and p.estado in ('aprobado', 'anulado')
  ),
  mov as (
    select (creado_en at time zone 'America/Santiago')::date as dia, c from pg where creado_en >= v_ini and creado_en < v_fin
    union all
    select (actualizado_en at time zone 'America/Santiago')::date, -c from pg
    where estado = 'anulado' and actualizado_en >= v_ini and actualizado_en < v_fin
  ),
  t as (select dia, sum(c)::integer as s from mov group by dia)
  select coalesce(jsonb_object_agg(dia::text, s), '{}'::jsonb), coalesce(sum(s), 0)::integer into v_cargos, v_total from t;

  select coalesce(jsonb_agg(d || jsonb_build_object(
           'cargo_parkium', coalesce((v_cargos->>(d->>'dia'))::integer, 0),
           'neto', (d->>'neto')::integer - coalesce((v_cargos->>(d->>'dia'))::integer, 0)) order by d->>'dia'), '[]'::jsonb)
  into v_por_dia from jsonb_array_elements(b->'por_dia') d;

  select coalesce(jsonb_agg(e || jsonb_build_object('parkium',
           case when e->>'tipo' = 'adelanto' then coalesce((select cargo_recinto from public.reservas where id = e->>'reserva'), 0) else 0 end)
         order by n), '[]'::jsonb)
  into v_detalle from jsonb_array_elements(b->'detalle') with ordinality as x(e, n);

  return b || jsonb_build_object(
    'cargo_parkium', v_total,
    'cargo_por_reserva', v_c.cargo_reserva,
    'mantencion', v_c.mantencion_mensual,
    'neto', (b->>'neto')::integer - v_total,
    'por_dia', v_por_dia,
    'detalle', v_detalle);
end $$;
revoke execute on function public.liquidacion_centro(text, date) from public, anon;
grant execute on function public.liquidacion_centro(text, date) to authenticated;
