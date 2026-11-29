-- ============================================================
-- PARKIUM · 04_funciones.sql
-- Reglas del negocio en el servidor (RPC). La app nunca escribe
-- directo en reservas ni en plazas: llama a estas funciones.
--   crear_reserva, cancelar_reserva, finalizar_reserva  (conductor)
--   reportar_ocupacion                                 (cámaras, con token)
--   marcar_plaza_manual, guardar_nivel, borrar_nivel,
--   guardar_centro, nuevo_token_camara                 (administrador)
--   confirmar_pago_reserva, anular_confirmacion         (solo servidor: Transbank)
--   expirar_reservas                                   (pg_cron, cada minuto)
-- ============================================================

-- ---------- Utilidades ----------
-- 'A-05' → 'A5' (mismo formato que el plano); otros códigos en mayúsculas.
create or replace function public.normalizar_codigo(p text)
returns text language plpgsql immutable
as $$
declare m text[];
begin
  m := regexp_match(coalesce(p, ''), '^\s*([A-Za-z]+)\s*-?\s*0*(\d+)\s*$');
  if m is null then return upper(trim(coalesce(p, ''))); end if;
  return upper(m[1]) || (m[2]::int)::text;
end $$;

-- Mantiene plazas.reservada_hasta al día con las reservas vigentes.
-- Así el tiempo real de "plazas" avisa a todos los conductores.
create or replace function public.sincronizar_reservada_hasta()
returns trigger language plpgsql security definer set search_path = public
as $$
declare pid text;
begin
  foreach pid in array array_remove(array[
    case when tg_op <> 'INSERT' then old.plaza_id end,
    case when tg_op <> 'DELETE' then new.plaza_id end], null)
  loop
    update public.plazas p
       set reservada_hasta = x.hasta
      from (select max(expira_en) as hasta from public.reservas
             where plaza_id = pid and estado in ('pendiente_pago', 'confirmada')) x
     where p.id = pid and p.reservada_hasta is distinct from x.hasta;
  end loop;
  return null;
end $$;

drop trigger if exists reservas_sincronizar_plaza on public.reservas;
create trigger reservas_sincronizar_plaza
  after insert or delete or update of estado, expira_en, plaza_id on public.reservas
  for each row execute function public.sincronizar_reservada_hasta();

-- Cambia el estado del sensor de una plaza, deja el evento y, si llega
-- un auto a una plaza con reserva confirmada (y vigente), la reserva
-- pasa a "activa": el tiempo empieza a correr solo.
create or replace function public.aplicar_sensor(p_plaza text, p_estado text, p_origen text, p_camara text default null)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_centro text;
begin
  update public.plazas
     set estado_sensor = p_estado, actualizado_en = now()
   where id = p_plaza and estado_sensor <> p_estado
  returning centro_id into v_centro;
  if not found then return false; end if;

  insert into public.eventos_ocupacion (plaza_id, centro_id, estado, origen, camara_id)
  values (p_plaza, v_centro, p_estado, p_origen, p_camara);

  if p_estado = 'ocupada' then
    update public.reservas
       set estado = 'activa', llegada = now()
     where plaza_id = p_plaza and estado = 'confirmada' and expira_en > now();
  end if;
  return true;
end $$;

-- ---------- Vencimiento (pg_cron) ----------
-- pendiente_pago sin pagar a tiempo → cancelada
-- confirmada sin llegar a tiempo    → expirada (el adelanto no se devuelve)
create or replace function public.expirar_reservas()
returns integer language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  with x as (
    update public.reservas
       set estado = case when estado = 'pendiente_pago' then 'cancelada' else 'expirada' end,
           cancelada_en = now()
     where estado in ('pendiente_pago', 'confirmada') and expira_en <= now()
    returning 1)
  select count(*) into n from x;
  return n;
end $$;

-- ---------- Conductor ----------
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
                               minutos_llegada, adelanto, tarifa_min, expira_en)
  values (v_uid, v_c.id, v_p.id, v_c.nombre, v_p.codigo, v_nivel, 'pendiente_pago',
          p_minutos, v_c.adelanto, v_c.tarifa_min, now() + interval '10 minutes')   -- 10 min para pagar
  returning * into v_r;
  return v_r;
exception when unique_violation then
  get stacked diagnostics v_restriccion = constraint_name;
  if v_restriccion = 'reservas_una_en_curso_por_persona' then
    raise exception 'Ya tienes una reserva en curso. Termínala o cancélala antes de hacer otra.' using errcode = 'P0001';
  end if;
  raise exception 'Esa plaza se acaba de reservar. Elige otra.' using errcode = 'P0001';
end $$;

-- Cancelar: sin costo (con reembolso del adelanto) durante los primeros
-- 2 minutos después de pagar. La anulación en Transbank la hace la
-- función transbank/reembolsar al ver reembolso = true.
create or replace function public.cancelar_reserva(p_reserva_id text)
returns public.reservas language plpgsql security definer set search_path = public
as $$
declare v_r public.reservas;
begin
  select * into v_r from public.reservas where id = p_reserva_id and perfil_id = auth.uid() for update;
  if not found then raise exception 'Reserva no encontrada.' using errcode = 'P0002'; end if;
  if v_r.estado not in ('pendiente_pago', 'confirmada') then
    raise exception 'Esta reserva ya no se puede cancelar.' using errcode = 'P0001';
  end if;
  update public.reservas
     set reembolso = (estado = 'confirmada' and pagada_en is not null and now() - pagada_en < interval '2 minutes'),
         estado = 'cancelada', cancelada_en = now()
   where id = p_reserva_id
  returning * into v_r;
  return v_r;
end $$;

-- Terminar y salir: cobro por minuto desde la llegada, menos el adelanto.
create or replace function public.finalizar_reserva(p_reserva_id text)
returns public.reservas language plpgsql security definer set search_path = public
as $$
declare v_r public.reservas; v_min integer;
begin
  select * into v_r from public.reservas where id = p_reserva_id and perfil_id = auth.uid() for update;
  if not found then raise exception 'Reserva no encontrada.' using errcode = 'P0002'; end if;
  if v_r.estado <> 'activa' then raise exception 'La reserva no está en curso.' using errcode = 'P0001'; end if;
  v_min := greatest(1, ceil(extract(epoch from (now() - v_r.llegada)) / 60)::int);
  update public.reservas
     set minutos = v_min, total = v_min * tarifa_min, saldo = greatest(0, v_min * tarifa_min - adelanto),
         estado = 'finalizada', salida = now()
   where id = p_reserva_id
  returning * into v_r;
  -- La plaza se libera cuando la cámara deja de ver el auto (no aquí).
  return v_r;
end $$;

-- ---------- Cámaras ----------
-- El detector envía el token de su cámara y los cambios:
--   [{"plaza":"A4","estado":"ocupada"}, {"plaza":"mall-curico-n1-A5","estado":"libre"}]
-- Una cámara solo puede cambiar plazas de su recinto (y de su nivel, si tiene).
create or replace function public.reportar_ocupacion(token_camara text, cambios jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_cam public.camaras;
  c jsonb;
  v_cod text; v_est text; v_nivel text; v_pid text;
  n_ok integer := 0; n_no integer := 0;
begin
  select * into v_cam from public.camaras
   where token_hash = encode(extensions.digest(coalesce(token_camara, ''), 'sha256'), 'hex') and activa;
  if not found then raise exception 'Token de cámara no válido.' using errcode = '28000'; end if;
  update public.camaras set ultimo_latido = now() where id = v_cam.id;

  for c in select * from jsonb_array_elements(coalesce(cambios, '[]'::jsonb)) loop
    v_cod := coalesce(c->>'plaza', c->>'plaza_id', '');
    v_est := case when c->>'estado' in ('ocupada', 'ocupado') then 'ocupada' else 'libre' end;
    if v_cod like v_cam.centro_id || '-%' then
      v_pid := v_cod;
    else
      v_nivel := coalesce(v_cam.nivel_id, v_cam.centro_id || '-' || lower(coalesce(c->>'nivel', '')));
      v_pid := v_nivel || '-' || public.normalizar_codigo(v_cod);
    end if;
    if exists (select 1 from public.plazas where id = v_pid and centro_id = v_cam.centro_id
                 and (v_cam.nivel_id is null or nivel_id = v_cam.nivel_id))
       and public.aplicar_sensor(v_pid, v_est, 'detector', v_cam.id) then
      n_ok := n_ok + 1;
    else
      n_no := n_no + 1;   -- sin cambio, o plaza que no es de esta cámara
    end if;
  end loop;
  return jsonb_build_object('camara', v_cam.id, 'aplicados', n_ok, 'sin_cambio', n_no);
end $$;

-- ---------- Administrador del recinto ----------
create or replace function public.exigir_admin(p_centro text)
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.es_admin_centro(p_centro) then
    raise exception 'Solo la administración de este recinto puede hacer este cambio.' using errcode = '42501';
  end if;
end $$;

-- Corrección manual (por si la cámara se equivoca o mientras se calibra)
create or replace function public.marcar_plaza_manual(p_plaza_id text, p_estado text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_centro text;
begin
  select centro_id into v_centro from public.plazas where id = p_plaza_id;
  if not found then raise exception 'Esa plaza no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_centro);
  if p_estado not in ('libre', 'ocupada') then raise exception 'Estado no válido.' using errcode = '22023'; end if;
  return public.aplicar_sensor(p_plaza_id, p_estado, 'manual');
end $$;

-- Guarda un nivel completo del editor del plano:
--   {"id","nombre","orden","ancho","alto","elementos":[...],"plazas":[{"id","codigo","tipo","x","y","w","h","abre"}]}
create or replace function public.guardar_nivel(p_centro_id text, p_nivel jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v_id text := p_nivel->>'id'; v_dueno text; v_ids text[];
begin
  perform public.exigir_admin(p_centro_id);
  if coalesce(v_id, '') = '' then raise exception 'Falta el id del nivel.' using errcode = '22023'; end if;
  select centro_id into v_dueno from public.niveles where id = v_id;
  if found and v_dueno <> p_centro_id then raise exception 'Ese nivel es de otro recinto.' using errcode = '42501'; end if;

  insert into public.niveles (id, centro_id, nombre, orden, ancho, alto, elementos)
  values (v_id, p_centro_id, p_nivel->>'nombre', coalesce((p_nivel->>'orden')::int, 1),
          (p_nivel->>'ancho')::numeric, (p_nivel->>'alto')::numeric, coalesce(p_nivel->'elementos', '[]'::jsonb))
  on conflict (id) do update
     set nombre = excluded.nombre, orden = excluded.orden, ancho = excluded.ancho,
         alto = excluded.alto, elementos = excluded.elementos;

  select coalesce(array_agg(x->>'id'), '{}') into v_ids from jsonb_array_elements(coalesce(p_nivel->'plazas', '[]'::jsonb)) x;
  if exists (select 1 from public.plazas p join public.reservas r on r.plaza_id = p.id
              where p.nivel_id = v_id and not (p.id = any (v_ids))
                and r.estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'No puedes quitar una plaza que tiene una reserva en curso.' using errcode = 'P0001';
  end if;
  delete from public.plazas where nivel_id = v_id and not (id = any (v_ids));

  insert into public.plazas (id, nivel_id, centro_id, codigo, tipo, x, y, w, h, abre)
  select x.id, v_id, p_centro_id, x.codigo, coalesce(x.tipo, 'normal'), x.x, x.y, coalesce(x.w, 2.5), coalesce(x.h, 5), coalesce(x.abre, 's')
    from jsonb_to_recordset(coalesce(p_nivel->'plazas', '[]'::jsonb))
         as x(id text, codigo text, tipo text, x numeric, y numeric, w numeric, h numeric, abre text)
  on conflict (id) do update
     set nivel_id = excluded.nivel_id, codigo = excluded.codigo, tipo = excluded.tipo,
         x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, abre = excluded.abre
   where plazas.centro_id = p_centro_id;
end $$;

create or replace function public.borrar_nivel(p_nivel_id text)
returns void language plpgsql security definer set search_path = public
as $$
declare v_centro text;
begin
  select centro_id into v_centro from public.niveles where id = p_nivel_id;
  if not found then return; end if;
  perform public.exigir_admin(v_centro);
  if exists (select 1 from public.reservas r join public.plazas p on p.id = r.plaza_id
              where p.nivel_id = p_nivel_id and r.estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'Este nivel tiene reservas en curso.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.niveles where centro_id = v_centro) <= 1 then
    raise exception 'El recinto debe tener al menos un nivel.' using errcode = 'P0001';
  end if;
  delete from public.niveles where id = p_nivel_id;
end $$;

-- Ajustes del recinto (solo estos campos)
create or replace function public.guardar_centro(p_centro_id text, p_datos jsonb)
returns public.centros language plpgsql security definer set search_path = public
as $$
declare v_c public.centros;
begin
  perform public.exigir_admin(p_centro_id);
  update public.centros set
    tarifa_min      = coalesce((p_datos->>'tarifa_min')::int, tarifa_min),
    adelanto        = coalesce((p_datos->>'adelanto')::int, adelanto),
    apertura        = coalesce(p_datos->>'apertura', apertura),
    cierre          = coalesce(p_datos->>'cierre', cierre),
    reservable      = coalesce((p_datos->>'reservable')::boolean, reservable),
    techado         = coalesce((p_datos->>'techado')::boolean, techado),
    direccion       = coalesce(p_datos->>'direccion', direccion),
    minutos_llegada = coalesce((select array_agg(v::int) from jsonb_array_elements_text(p_datos->'minutos_llegada') v), minutos_llegada)
  where id = p_centro_id
  returning * into v_c;
  return v_c;
end $$;

-- Entrega un token nuevo para una cámara (se muestra una sola vez; se
-- guarda solo su hash). Lo usa el admin del recinto o el editor SQL.
create or replace function public.nuevo_token_camara(p_camara_id text)
returns text language plpgsql security definer set search_path = public, extensions
as $$
declare v_centro text; v_token text;
begin
  select centro_id into v_centro from public.camaras where id = p_camara_id;
  if not found then raise exception 'Esa cámara no existe.' using errcode = 'P0002'; end if;
  if auth.uid() is not null then perform public.exigir_admin(v_centro); end if;
  v_token := 'pkc_' || encode(extensions.gen_random_bytes(24), 'hex');
  update public.camaras set token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex') where id = p_camara_id;
  return v_token;
end $$;

-- Da permisos de administrador de un recinto a una cuenta ya registrada.
-- Solo desde el editor SQL / Studio (no se puede llamar desde la app).
create or replace function public.hacer_admin(p_email text, p_centro_id text)
returns text language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  select id into v_id from public.perfiles where lower(email) = lower(p_email);
  if not found then raise exception 'No hay una cuenta con el correo %. Regístrate primero en la app.', p_email; end if;
  insert into public.centro_administradores (centro_id, perfil_id) values (p_centro_id, v_id) on conflict do nothing;
  update public.perfiles set rol = 'admin' where id = v_id;
  return 'Listo: ' || p_email || ' administra ' || p_centro_id;
end $$;

-- ---------- Solo servidor (función transbank, con service_role) ----------
create or replace function public.confirmar_pago_reserva(p_reserva_id text, p_pago jsonb)
returns public.reservas language plpgsql security definer set search_path = public
as $$
declare v_r public.reservas;
begin
  update public.reservas
     set estado = 'confirmada', pagada_en = now(), pago = p_pago,
         expira_en = now() + make_interval(mins => minutos_llegada)   -- desde ahora corre el tiempo para llegar
   where id = p_reserva_id and estado = 'pendiente_pago' and expira_en > now()
  returning * into v_r;
  if not found then raise exception 'La reserva ya no está esperando pago.' using errcode = 'P0001'; end if;
  return v_r;
end $$;

-- ---------- Quién puede llamar a qué ----------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.es_admin_centro(text)                    to anon, authenticated;
grant execute on function public.normalizar_codigo(text)                  to anon, authenticated;
grant execute on function public.expirar_reservas()                       to anon, authenticated;
grant execute on function public.reportar_ocupacion(text, jsonb)          to anon, authenticated;
grant execute on function public.crear_reserva(text, integer)             to authenticated;
grant execute on function public.cancelar_reserva(text)                   to authenticated;
grant execute on function public.finalizar_reserva(text)                  to authenticated;
grant execute on function public.marcar_plaza_manual(text, text)          to authenticated;
grant execute on function public.guardar_nivel(text, jsonb)               to authenticated;
grant execute on function public.borrar_nivel(text)                       to authenticated;
grant execute on function public.guardar_centro(text, jsonb)              to authenticated;
grant execute on function public.nuevo_token_camara(text)                 to authenticated;
-- confirmar_pago_reserva, hacer_admin, aplicar_sensor y exigir_admin: solo
-- service_role / postgres (servidor y editor SQL).
grant execute on all functions in schema public to service_role;

-- ---------- pg_cron: vencer reservas cada minuto ----------
create extension if not exists pg_cron;
select cron.schedule('parkium-expirar-reservas', '* * * * *', $$select public.expirar_reservas()$$);
