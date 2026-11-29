-- ============================================================
-- Parkium · DATOS SIMULADOS para probar las analíticas del panel (solo base LOCAL)
-- No es una migración: se corre a mano y se puede borrar cuando quieras.
--   Requisito: la cuenta simulacion@prueba.parkium.local (la crea supabase/README.md, paso "Analíticas").
--   Correr:   docker exec -i supabase_db_parkium psql -U postgres < supabase/datos-prueba-analiticas.sql
--   Borrar:   delete from reservas where perfil_id = (select id from perfiles where email = 'simulacion@prueba.parkium.local');
--             delete from ocupacion_historial where momento < now() - interval '1 hour';
-- Genera 30 días de ocupación (cada 30 min) y de reservas simuladas en UTalca y Mall Curicó.
-- ============================================================
-- Son datos históricos: sin triggers (límites contra abuso, perfil obligatorio, plazas reservadas)
set session_replication_role = replica;
do $$
declare
  v_perfil uuid := (select id from public.perfiles where email = 'simulacion@prueba.parkium.local');
  c record; p record; d int; h int; m int; n int; i int;
  v_total int; v_pct float; v_ini timestamptz; v_est text; v_min int; v_rid text;
begin
  if v_perfil is null then raise exception 'Falta la cuenta simulacion@prueba.parkium.local'; end if;
  for c in select id, nombre, tarifa_min, adelanto, cargo_servicio from public.centros where id in ('utalca', 'mall-curico') loop
    select count(*) into v_total from public.plazas where centro_id = c.id;
    -- Ocupación: curva por hora del día (más alta a mediodía y en la tarde), más los fines de semana
    for d in 1..30 loop
      for h in 8..21 loop
        for m in 0..1 loop
          v_ini := date_trunc('day', now() at time zone 'America/Santiago') at time zone 'America/Santiago'
                   - make_interval(days => d) + make_interval(hours => h, mins => m * 30);
          v_pct := 0.18 + 0.5 * exp(-power((h - 13.5) / 2.2, 2)) + 0.45 * exp(-power((h - 18.5) / 1.8, 2))
                   + case when extract(isodow from v_ini) >= 6 then 0.12 else 0 end + (random() - 0.5) * 0.12;
          v_pct := least(0.97, greatest(0.05, v_pct));
          insert into public.ocupacion_historial (centro_id, momento, total, ocupadas, reservadas)
          values (c.id, v_ini, v_total, round(v_total * v_pct * 0.92), round(v_total * v_pct * 0.08))
          on conflict do nothing;
        end loop;
      end loop;
      -- Reservas del día: más en fin de semana
      n := 6 + floor(random() * 10)::int + case when extract(isodow from now() - make_interval(days => d)) >= 6 then 6 else 0 end;
      for i in 1..n loop
        select * into p from public.plazas where centro_id = c.id order by random() limit 1;
        h := 10 + floor(random() * 10)::int;
        v_ini := date_trunc('day', now() at time zone 'America/Santiago') at time zone 'America/Santiago'
                 - make_interval(days => d) + make_interval(hours => h, mins => floor(random() * 60)::int);
        v_est := case when random() < 0.80 then 'finalizada' when random() < 0.6 then 'expirada' else 'cancelada' end;
        v_min := 25 + floor(random() * 150)::int;
        v_rid := 'S' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
        insert into public.reservas (id, perfil_id, centro_id, plaza_id, centro_nombre, codigo, nivel, estado, minutos_llegada,
                                     adelanto, cargo_servicio, tarifa_min, creada_en, expira_en, pagada_en, llegada, salida, cancelada_en, minutos, total, saldo, reembolso, pago)
        select v_rid, v_perfil, c.id, p.id, c.nombre, p.codigo, n2.nombre, v_est, 20, c.adelanto, c.cargo_servicio, c.tarifa_min,
               v_ini, v_ini + interval '30 min', v_ini + interval '1 min',
               case when v_est = 'finalizada' then v_ini + make_interval(mins => 8 + floor(random() * 14)::int) end,
               case when v_est = 'finalizada' then v_ini + make_interval(mins => 20 + v_min) end,
               case when v_est = 'cancelada' then v_ini + interval '2 min' end,
               case when v_est = 'finalizada' then v_min end,
               case when v_est = 'finalizada' then v_min * c.tarifa_min end,
               case when v_est = 'finalizada' then greatest(0, v_min * c.tarifa_min - c.adelanto) end,
               v_est = 'cancelada', '{"metodo":"webpay","simulado":true}'::jsonb
        from public.niveles n2 where n2.id = p.nivel_id;
        if v_est <> 'cancelada' or random() < 0.5 then
          insert into public.pagos (reserva_id, perfil_id, tipo, metodo, monto, estado, buy_order, creado_en)
          values (v_rid, v_perfil, 'adelanto', 'webpay', c.adelanto + c.cargo_servicio, case when v_est = 'cancelada' then 'anulado' else 'aprobado' end,
                  'SIM-' || v_rid, v_ini + interval '1 min');
        end if;
        if v_est = 'finalizada' and v_min * c.tarifa_min > c.adelanto then
          insert into public.pagos (reserva_id, perfil_id, tipo, metodo, monto, estado, buy_order, creado_en)
          values (v_rid, v_perfil, 'saldo', 'oneclick', v_min * c.tarifa_min - c.adelanto, 'aprobado', 'SIM-S-' || v_rid,
                  v_ini + make_interval(mins => 20 + v_min));
        end if;
      end loop;
    end loop;
  end loop;
end $$;
set session_replication_role = origin;
select centro_id, count(*) as fotos from public.ocupacion_historial group by 1;
