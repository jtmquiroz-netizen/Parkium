-- ============================================================
-- Parkium · conteo de entradas y salidas (paso 4 del mapeo de cámaras)
-- Para niveles sin cámaras sobre las plazas: una cámara en la entrada o la rampa cuenta
-- los autos que cruzan una línea virtual. No se sabe QUÉ plaza está libre, pero sí CUÁNTAS.
--  · camaras.tipo: 'plazas' (mira plazas) o 'acceso' (cuenta entradas y salidas de su nivel)
--  · camaras.linea / dentro: la línea sobre la foto (0..1) y un punto del lado del nivel
--  · niveles.conteo_ocupados: autos dentro según el conteo (null = el nivel no se mide por conteo)
--  · un nivel medido por conteo no acepta reservas de plaza puntual
-- ============================================================

alter table public.camaras
  add column if not exists tipo text not null default 'plazas' check (tipo in ('plazas', 'acceso')),
  add column if not exists linea jsonb,
  add column if not exists dentro jsonb,
  add column if not exists linea_en timestamptz;
alter table public.niveles
  add column if not exists conteo_ocupados integer check (conteo_ocupados >= 0),
  add column if not exists conteo_en timestamptz;
grant select (tipo, linea, dentro) on public.camaras to authenticated;

create table if not exists public.eventos_conteo (
  id         bigint generated always as identity primary key,
  centro_id  text not null references public.centros(id) on delete cascade,
  nivel_id   text not null references public.niveles(id) on delete cascade,
  camara_id  text references public.camaras(id) on delete set null,
  entradas   integer not null default 0,
  salidas    integer not null default 0,
  ocupados   integer not null,
  origen     text not null default 'camara' check (origen in ('camara', 'manual')),
  creado_en  timestamptz not null default now()
);
create index if not exists eventos_conteo_nivel_idx on public.eventos_conteo (nivel_id, creado_en desc);
alter table public.eventos_conteo enable row level security;
drop policy if exists "conteo: admin del recinto" on public.eventos_conteo;
create policy "conteo: admin del recinto" on public.eventos_conteo for select to authenticated using (public.es_admin_centro(centro_id));
grant select on public.eventos_conteo to authenticated;

-- Un nivel se mide por conteo mientras tenga una cámara de acceso activa
create or replace function public.sincronizar_conteo(p_nivel text)
returns void language sql security definer set search_path = public as $$
  update public.niveles n set
    conteo_ocupados = case when exists (select 1 from public.camaras k where k.nivel_id = n.id and k.tipo = 'acceso' and k.activa)
                           then coalesce(n.conteo_ocupados, 0) end,
    conteo_en = case when exists (select 1 from public.camaras k where k.nivel_id = n.id and k.tipo = 'acceso' and k.activa)
                     then coalesce(n.conteo_en, now()) end
  where n.id = p_nivel
$$;
create or replace function public.camaras_sincronizar_conteo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.nivel_id is not null then perform public.sincronizar_conteo(old.nivel_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and new.nivel_id is not null then perform public.sincronizar_conteo(new.nivel_id); end if;
  return null;
end $$;
drop trigger if exists camaras_conteo on public.camaras;
create trigger camaras_conteo after insert or update of tipo, activa, nivel_id or delete on public.camaras
  for each row execute function public.camaras_sincronizar_conteo();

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
  if coalesce(p_camara->>'tipo', 'plazas') not in ('plazas', 'acceso') then
    raise exception 'Tipo de cámara no válido.' using errcode = '22023';
  end if;
  if p_camara->>'tipo' = 'acceso' and v_nivel is null then
    raise exception 'Una cámara de acceso cuenta un nivel: elige cuál.' using errcode = 'P0001';
  end if;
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
  insert into public.camaras (id, centro_id, nivel_id, nombre, activa, plazas, ubicacion, descripcion, tipo)
  values (v_id, p_centro_id, v_nivel, trim(p_camara->>'nombre'), coalesce((p_camara->>'activa')::boolean, true),
          v_plazas, p_camara->'ubicacion', coalesce(p_camara->>'descripcion', ''), coalesce(p_camara->>'tipo', 'plazas'))
  on conflict (id) do update set
    nivel_id = excluded.nivel_id, nombre = excluded.nombre, activa = excluded.activa,
    plazas = excluded.plazas, ubicacion = excluded.ubicacion, descripcion = excluded.descripcion, tipo = excluded.tipo
  returning * into v_fila;
  v_fila.token_hash := null;   -- nunca sale de la base
  return v_fila;
end $$;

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
  if exists (select 1 from public.niveles where id = v_p.nivel_id and conteo_ocupados is not null) then
    raise exception 'Ese nivel se mide contando autos en su entrada: no se reservan plazas puntuales. Elige otro nivel.' using errcode = 'P0001';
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

create or replace function public.config_camara(token_camara text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras := public.camara_por_token(token_camara);
begin
  update public.camaras set ultimo_latido = now() where id = v_cam.id;
  return jsonb_build_object(
    'camara', jsonb_build_object('id', v_cam.id, 'nombre', v_cam.nombre, 'centro_id', v_cam.centro_id, 'nivel_id', v_cam.nivel_id,
                               'tipo', v_cam.tipo, 'linea', v_cam.linea, 'dentro', v_cam.dentro),
    'actualizado', greatest((select max(actualizado_en) from public.camara_plazas where camara_id = v_cam.id), v_cam.linea_en),
    'plazas', coalesce((
      select jsonb_agg(jsonb_build_object('plaza_id', p.id, 'codigo', p.codigo, 'nivel', n.nombre, 'poligono', m.poligono) order by n.orden, p.codigo)
      from public.camara_plazas m join public.plazas p on p.id = m.plaza_id join public.niveles n on n.id = p.nivel_id
      where m.camara_id = v_cam.id), '[]'::jsonb));
end $$;

-- La línea de conteo de una cámara de acceso (la marca el admin sobre la foto)
create or replace function public.guardar_linea_camara(p_camara_id text, p_linea jsonb, p_dentro jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras;
begin
  select * into v_cam from public.camaras where id = p_camara_id;
  if not found then raise exception 'Esa cámara no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_cam.centro_id);
  if v_cam.tipo <> 'acceso' then raise exception 'Solo una cámara de acceso tiene línea de conteo.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_linea) <> 'array' or jsonb_array_length(p_linea) <> 2
     or not public.poligono_valido(p_linea || jsonb_build_array(p_dentro)) then
    raise exception 'Marca la línea con 2 puntos y toca el lado del nivel.' using errcode = '22023';
  end if;
  update public.camaras set linea = p_linea, dentro = p_dentro, linea_en = now() where id = p_camara_id;
end $$;

-- El detector informa cuántos autos entraron y salieron (con el token de su cámara de acceso)
create or replace function public.reportar_conteo(token_camara text, entradas integer, salidas integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras := public.camara_por_token(token_camara); v_total integer; v_ocup integer;
begin
  if v_cam.tipo <> 'acceso' then raise exception 'Esta cámara no es de acceso.' using errcode = 'P0001'; end if;
  if coalesce(entradas, 0) < 0 or coalesce(salidas, 0) < 0 or coalesce(entradas, 0) + coalesce(salidas, 0) > 200 then
    raise exception 'Conteo no válido.' using errcode = '22023';
  end if;
  update public.camaras set ultimo_latido = now() where id = v_cam.id;
  if coalesce(entradas, 0) = 0 and coalesce(salidas, 0) = 0 then
    return jsonb_build_object('camara', v_cam.id);              -- solo latido
  end if;
  select count(*) into v_total from public.plazas where nivel_id = v_cam.nivel_id;
  -- Nunca menos de 0 ni más que las plazas del nivel (los errores de conteo no se acumulan sin límite)
  update public.niveles set conteo_ocupados = least(v_total, greatest(0, coalesce(conteo_ocupados, 0) + entradas - salidas)), conteo_en = now()
   where id = v_cam.nivel_id returning conteo_ocupados into v_ocup;
  insert into public.eventos_conteo (centro_id, nivel_id, camara_id, entradas, salidas, ocupados)
  values (v_cam.centro_id, v_cam.nivel_id, v_cam.id, entradas, salidas, v_ocup);
  return jsonb_build_object('camara', v_cam.id, 'nivel', v_cam.nivel_id, 'ocupados', v_ocup, 'total', v_total);
end $$;

-- Corrección manual del conteo (p. ej. al abrir, cuando el nivel está vacío)
create or replace function public.ajustar_conteo(p_nivel_id text, p_ocupados integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_centro text; v_total integer;
begin
  select centro_id into v_centro from public.niveles where id = p_nivel_id and conteo_ocupados is not null;
  if v_centro is null then raise exception 'Ese nivel no se mide por conteo.' using errcode = 'P0001'; end if;
  perform public.exigir_admin(v_centro);
  select count(*) into v_total from public.plazas where nivel_id = p_nivel_id;
  if p_ocupados is null or p_ocupados < 0 or p_ocupados > v_total then
    raise exception 'El conteo debe estar entre 0 y % (las plazas del nivel).', v_total using errcode = '22023';
  end if;
  update public.niveles set conteo_ocupados = p_ocupados, conteo_en = now() where id = p_nivel_id;
  insert into public.eventos_conteo (centro_id, nivel_id, ocupados, origen) values (v_centro, p_nivel_id, p_ocupados, 'manual');
end $$;

grant execute on function public.guardar_linea_camara(text, jsonb, jsonb) to authenticated;
grant execute on function public.ajustar_conteo(text, integer) to authenticated;
grant execute on function public.reportar_conteo(text, integer, integer) to anon, authenticated;
revoke execute on function public.sincronizar_conteo(text) from public, anon, authenticated;
