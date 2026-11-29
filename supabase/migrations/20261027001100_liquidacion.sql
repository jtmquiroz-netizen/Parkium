-- ============================================================
-- Parkium · liquidación mensual del recinto
-- Lo que se cobró por Transbank en el mes, lo que se devolvió, la comisión de
-- Parkium y el neto que se transfiere al recinto, con detalle por día y por pago.
-- Criterio de caja: cada pago cuenta el día en que se cobró (hora de Chile);
-- un reembolso, el día en que se anuló. La comisión es la de comision_parkium()
-- sobre lo pagado por cada reserva no reembolsada, y cuenta el día de su primer pago.
-- No incluye la comisión que cobra Transbank al comercio.
-- ============================================================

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
    -- Todos los cobros del recinto que pasaron por Transbank (aprobados o después anulados)
    select p.*, x.plaza_id, pl.codigo as plaza, x.id as reserva
    from public.pagos p
    join public.reservas x on x.id = p.reserva_id
    left join public.plazas pl on pl.id = x.plaza_id
    where x.centro_id = p_centro_id and p.estado in ('aprobado', 'anulado')
  ),
  cobros as (
    select (creado_en at time zone 'America/Santiago')::date as dia, monto from pg
    where creado_en >= v_ini and creado_en < v_fin
  ),
  devol as (
    select (actualizado_en at time zone 'America/Santiago')::date as dia, monto from pg
    where estado = 'anulado' and actualizado_en >= v_ini and actualizado_en < v_fin
  ),
  tickets as (
    -- Una comisión por reserva con plata efectivamente cobrada (sin reembolso)
    select reserva_id, min(creado_en) as primero, sum(monto)::int as ticket
    from pg where estado = 'aprobado' group by reserva_id
  ),
  com as (
    select (primero at time zone 'America/Santiago')::date as dia, public.comision_parkium(ticket) as comision
    from tickets where primero >= v_ini and primero < v_fin
  ),
  dias as (
    select d::date as dia from generate_series(date_trunc('month', p_mes), date_trunc('month', p_mes) + interval '1 month' - interval '1 day', interval '1 day') d
  ),
  por_dia as (
    select d.dia,
           (select count(*) from cobros c where c.dia = d.dia) as pagos,
           coalesce((select sum(monto) from cobros c where c.dia = d.dia), 0) as cobrado,
           coalesce((select sum(monto) from devol v where v.dia = d.dia), 0) as reembolsos,
           coalesce((select sum(comision) from com m where m.dia = d.dia), 0) as comision
    from dias d
  )
  select jsonb_build_object(
    'centro_id', p_centro_id,
    'centro', (select nombre from public.centros where id = p_centro_id),
    'mes', to_char(p_mes, 'YYYY-MM'),
    'desde', v_ini, 'hasta', v_fin,
    'en_curso', now() < v_fin,
    'pagos', (select count(*) from cobros),
    'cobrado', (select coalesce(sum(cobrado), 0) from por_dia),
    'cobrado_adelantos', coalesce((select sum(monto) from pg where tipo = 'adelanto' and creado_en >= v_ini and creado_en < v_fin), 0),
    'cobrado_saldos', coalesce((select sum(monto) from pg where tipo = 'saldo' and creado_en >= v_ini and creado_en < v_fin), 0),
    'reembolsos', (select coalesce(sum(reembolsos), 0) from por_dia),
    'comision', (select coalesce(sum(comision), 0) from por_dia),
    'reservas_cobradas', (select count(*) from com),
    'neto', (select coalesce(sum(cobrado - reembolsos - comision), 0) from por_dia),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object(
                  'dia', dia, 'pagos', pagos, 'cobrado', cobrado, 'reembolsos', reembolsos,
                  'comision', comision, 'neto', cobrado - reembolsos - comision) order by dia), '[]'::jsonb)
                from por_dia where pagos > 0 or reembolsos > 0 or comision > 0),
    -- Detalle para contabilidad, sin datos de las personas
    'detalle', (select coalesce(jsonb_agg(jsonb_build_object(
                  'fecha', creado_en, 'reserva', reserva, 'plaza', plaza, 'tipo', tipo, 'metodo', metodo,
                  'monto', monto, 'estado', estado, 'autorizacion', autorizacion,
                  'anulado_en', case when estado = 'anulado' then actualizado_en end) order by creado_en), '[]'::jsonb)
                from pg where (creado_en >= v_ini and creado_en < v_fin)
                   or (estado = 'anulado' and actualizado_en >= v_ini and actualizado_en < v_fin))
  ) into r;
  return r;
end $$;
revoke execute on function public.liquidacion_centro(text, date) from public, anon;
grant execute on function public.liquidacion_centro(text, date) to authenticated;
