-- ============================================================
-- Parkium · Mapeo de estacionamientos (27 oct 2026)
--  · Plazas en ángulo (estacionamiento en diagonal, como en los malls).
--  · Imagen de fondo por nivel (foto o plano del recinto) para calcar en el editor.
--  · Contorno y entradas del recinto en el mapa de la ciudad (la ruta lleva a la entrada).
-- ============================================================

alter table public.plazas add column if not exists angulo numeric(5,1) not null default 0
  check (angulo between -75 and 75);   -- 0 = perpendicular al pasillo; 30/45/60 = en diagonal

alter table public.niveles add column if not exists fondo jsonb;   -- {url, opacidad, x, y, ancho}

alter table public.centros
  add column if not exists contorno jsonb,                          -- [[lat,lng], ...] del estacionamiento
  add column if not exists entradas jsonb not null default '[]';    -- [{nombre, lat, lng, tipo: vehicular|peatonal}]

-- guardar_nivel: además guarda el ángulo de cada plaza y el fondo del nivel
create or replace function public.guardar_nivel(p_centro_id text, p_nivel jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v_id text := p_nivel->>'id'; v_dueno text; v_ids text[];
begin
  perform public.exigir_admin(p_centro_id);
  if coalesce(v_id, '') = '' then raise exception 'Falta el id del nivel.' using errcode = '22023'; end if;
  select centro_id into v_dueno from public.niveles where id = v_id;
  if found and v_dueno <> p_centro_id then raise exception 'Ese nivel es de otro recinto.' using errcode = '42501'; end if;

  insert into public.niveles (id, centro_id, nombre, orden, ancho, alto, elementos, fondo)
  values (v_id, p_centro_id, p_nivel->>'nombre', coalesce((p_nivel->>'orden')::int, 1),
          (p_nivel->>'ancho')::numeric, (p_nivel->>'alto')::numeric, coalesce(p_nivel->'elementos', '[]'::jsonb),
          nullif(p_nivel->'fondo', 'null'::jsonb))
  on conflict (id) do update
     set nombre = excluded.nombre, orden = excluded.orden, ancho = excluded.ancho,
         alto = excluded.alto, elementos = excluded.elementos, fondo = excluded.fondo;

  select coalesce(array_agg(x->>'id'), '{}') into v_ids from jsonb_array_elements(coalesce(p_nivel->'plazas', '[]'::jsonb)) x;
  if exists (select 1 from public.plazas p join public.reservas r on r.plaza_id = p.id
              where p.nivel_id = v_id and not (p.id = any (v_ids))
                and r.estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'No puedes quitar una plaza que tiene una reserva en curso.' using errcode = 'P0001';
  end if;
  delete from public.plazas where nivel_id = v_id and not (id = any (v_ids));

  insert into public.plazas (id, nivel_id, centro_id, codigo, tipo, x, y, w, h, abre, angulo)
  select x.id, v_id, p_centro_id, x.codigo, coalesce(x.tipo, 'normal'), x.x, x.y, coalesce(x.w, 2.5), coalesce(x.h, 5),
         coalesce(x.abre, 's'), coalesce(x.ang, 0)
    from jsonb_to_recordset(coalesce(p_nivel->'plazas', '[]'::jsonb))
         as x(id text, codigo text, tipo text, x numeric, y numeric, w numeric, h numeric, abre text, ang numeric)
  on conflict (id) do update
     set nivel_id = excluded.nivel_id, codigo = excluded.codigo, tipo = excluded.tipo,
         x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, abre = excluded.abre, angulo = excluded.angulo
   where plazas.centro_id = p_centro_id;
end $$;

-- guardar_centro: además el contorno y las entradas del mapa
create or replace function public.guardar_centro(p_centro_id text, p_datos jsonb)
returns public.centros language plpgsql security definer set search_path = public
as $$
declare v_c public.centros;
begin
  perform public.exigir_admin(p_centro_id);
  if p_datos ? 'entradas' and jsonb_typeof(p_datos->'entradas') <> 'array' then
    raise exception 'Las entradas deben ser una lista.' using errcode = '22023';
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
    entradas        = coalesce(p_datos->'entradas', entradas)
  where id = p_centro_id
  returning * into v_c;
  return v_c;
end $$;

-- Imágenes de fondo de los planos: lectura pública, escritura solo del admin de ese recinto
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('planos', 'planos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "planos: subir admin" on storage.objects;
create policy "planos: subir admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'planos' and public.es_admin_centro((storage.foldername(name))[1]));
drop policy if exists "planos: ver admin" on storage.objects;
create policy "planos: ver admin" on storage.objects for select to authenticated
  using (bucket_id = 'planos' and public.es_admin_centro((storage.foldername(name))[1]));
drop policy if exists "planos: borrar admin" on storage.objects;
create policy "planos: borrar admin" on storage.objects for delete to authenticated
  using (bucket_id = 'planos' and public.es_admin_centro((storage.foldername(name))[1]));
