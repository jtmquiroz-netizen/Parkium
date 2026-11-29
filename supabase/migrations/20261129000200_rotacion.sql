-- Parkium · rotación en las analíticas del recinto (la promete el plan de negocios).
-- Rotación = autos que usaron cada plaza por día: llegadas de autos que vio la cámara
-- (eventos «ocupada» del detector o la cámara) ÷ plazas del recinto ÷ días del período.
create or replace function public.analitica_centro(p_centro_id text, p_desde timestamptz, p_hasta timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  b jsonb := public.analitica_centro_base(p_centro_id, p_desde, p_hasta);   -- revisa que sea admin
  v_cargo integer;
  v_llegadas integer;
  v_plazas integer;
  v_dias numeric := greatest(1, ceil(extract(epoch from (least(p_hasta, now()) - p_desde)) / 86400));
begin
  select coalesce(sum(cargo_recinto), 0) into v_cargo from public.reservas
  where centro_id = p_centro_id and creada_en >= p_desde and creada_en < p_hasta
    and pagada_en is not null and not reembolso;
  select count(*) into v_llegadas from public.eventos_ocupacion
  where centro_id = p_centro_id and estado = 'ocupada' and origen in ('camara', 'detector')
    and creado_en >= p_desde and creado_en < p_hasta;
  select count(*) into v_plazas from public.plazas where centro_id = p_centro_id;
  return b || jsonb_build_object(
    'cargo_parkium', v_cargo,
    'ganancia_recinto', coalesce((b->>'cobrado_estadias')::integer, 0) - v_cargo,
    'llegadas_camara', v_llegadas,
    'rotacion', case when v_plazas > 0 and v_llegadas > 0 then round(v_llegadas / v_plazas::numeric / v_dias, 2) end);
end $$;
revoke execute on function public.analitica_centro(text, timestamptz, timestamptz) from public, anon;
grant execute on function public.analitica_centro(text, timestamptz, timestamptz) to authenticated;
