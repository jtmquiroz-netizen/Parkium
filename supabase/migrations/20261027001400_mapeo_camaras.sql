-- ============================================================
-- Parkium · mapeo de cámaras desde el panel
-- Cada recinto tiene las cámaras que tiene (no siempre apuntan a las plazas), así que la
-- configuración vive aquí y no en el computador del detector:
--  · camaras_fotos: una foto actual de lo que ve cada cámara. La sube el detector con el
--    token de la cámara, o el admin desde el panel (si el detector todavía no está instalado).
--  · camara_plazas: el polígono de cada plaza sobre esa foto, unido a la plaza real del plano.
--    Coordenadas normalizadas (0 a 1), para que no dependan de la resolución de la cámara.
--  · config_camara(token): el detector descarga sus plazas al encender y cada minuto.
-- ============================================================

create table if not exists public.camaras_fotos (
  camara_id  text primary key references public.camaras(id) on delete cascade,
  imagen     text not null,                        -- JPEG en base64 (sin el prefijo data:)
  ancho      integer not null check (ancho between 64 and 4096),
  alto       integer not null check (alto between 64 and 4096),
  origen     text not null default 'panel' check (origen in ('detector', 'panel')),
  tomada_en  timestamptz not null default now()
);

create table if not exists public.camara_plazas (
  camara_id      text not null references public.camaras(id) on delete cascade,
  plaza_id       text not null references public.plazas(id) on delete cascade,
  poligono       jsonb not null,                   -- [[x, y], ...] normalizado 0..1 sobre la foto
  actualizado_en timestamptz not null default now(),
  primary key (camara_id, plaza_id)
);
create index if not exists camara_plazas_plaza_idx on public.camara_plazas (plaza_id);

alter table public.camaras_fotos enable row level security;
alter table public.camara_plazas enable row level security;
drop policy if exists "fotos de cámara: admin del recinto" on public.camaras_fotos;
create policy "fotos de cámara: admin del recinto" on public.camaras_fotos for select to authenticated
  using (exists (select 1 from public.camaras k where k.id = camara_id and public.es_admin_centro(k.centro_id)));
drop policy if exists "mapeo de cámara: admin del recinto" on public.camara_plazas;
create policy "mapeo de cámara: admin del recinto" on public.camara_plazas for select to authenticated
  using (exists (select 1 from public.camaras k where k.id = camara_id and public.es_admin_centro(k.centro_id)));
grant select on public.camaras_fotos, public.camara_plazas to authenticated;

-- Un polígono válido: de 3 a 12 puntos [x, y] dentro de la foto (con un pequeño margen)
create or replace function public.poligono_valido(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 3 and 12
     and not exists (
       select 1 from jsonb_array_elements(p) pt
       where jsonb_typeof(pt) <> 'array' or jsonb_array_length(pt) <> 2
          or jsonb_typeof(pt->0) <> 'number' or jsonb_typeof(pt->1) <> 'number'
          or (pt->>0)::numeric not between -0.05 and 1.05
          or (pt->>1)::numeric not between -0.05 and 1.05)
$$;

-- Guarda todo el mapeo de una cámara (reemplaza el anterior). p_zonas: [{"plaza_id": "...", "poligono": [[x,y],...]}]
create or replace function public.guardar_mapeo_camara(p_camara_id text, p_zonas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras; v_z jsonb; n integer := 0;
begin
  select * into v_cam from public.camaras where id = p_camara_id;
  if not found then raise exception 'Esa cámara no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_cam.centro_id);
  if jsonb_typeof(coalesce(p_zonas, '[]'::jsonb)) <> 'array' then
    raise exception 'El mapeo debe ser una lista.' using errcode = '22023';
  end if;
  for v_z in select * from jsonb_array_elements(coalesce(p_zonas, '[]'::jsonb)) loop
    if not exists (select 1 from public.plazas p where p.id = v_z->>'plaza_id' and p.centro_id = v_cam.centro_id) then
      raise exception 'La plaza % no es de este recinto.', coalesce(v_z->>'plaza_id', '?') using errcode = 'P0001';
    end if;
    if not public.poligono_valido(v_z->'poligono') then
      raise exception 'La zona de la plaza % no es válida: marca de 3 a 12 puntos sobre la foto.', v_z->>'plaza_id' using errcode = '22023';
    end if;
  end loop;
  delete from public.camara_plazas where camara_id = p_camara_id;
  insert into public.camara_plazas (camara_id, plaza_id, poligono)
  select p_camara_id, z->>'plaza_id', z->'poligono' from jsonb_array_elements(coalesce(p_zonas, '[]'::jsonb)) z;
  get diagnostics n = row_count;
  -- La lista de plazas que cubre la cámara (la que se ve en el panel) sale del mapeo
  update public.camaras k set plazas = coalesce((
    select array_agg(p.codigo order by p.codigo) from public.camara_plazas m join public.plazas p on p.id = m.plaza_id
    where m.camara_id = p_camara_id), '{}')
  where k.id = p_camara_id;
  return n;
end $$;

-- Foto subida por el admin desde el panel
create or replace function public.guardar_foto_camara(p_camara_id text, p_imagen text, p_ancho integer, p_alto integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_centro text;
begin
  select centro_id into v_centro from public.camaras where id = p_camara_id;
  if v_centro is null then raise exception 'Esa cámara no existe.' using errcode = 'P0002'; end if;
  perform public.exigir_admin(v_centro);
  if length(coalesce(p_imagen, '')) not between 100 and 1500000 then
    raise exception 'La foto debe pesar menos de 1 MB.' using errcode = '22023';
  end if;
  insert into public.camaras_fotos (camara_id, imagen, ancho, alto, origen, tomada_en)
  values (p_camara_id, p_imagen, p_ancho, p_alto, 'panel', now())
  on conflict (camara_id) do update set imagen = excluded.imagen, ancho = excluded.ancho, alto = excluded.alto,
                                        origen = excluded.origen, tomada_en = excluded.tomada_en;
end $$;

-- La cámara que corresponde a un token (activa); error si no es válido
create or replace function public.camara_por_token(token_camara text)
returns public.camaras language plpgsql stable security definer set search_path = public, extensions as $$
declare v_cam public.camaras;
begin
  select * into v_cam from public.camaras
   where token_hash = encode(extensions.digest(coalesce(token_camara, ''), 'sha256'), 'hex') and activa;
  if not found then raise exception 'Token de cámara no válido.' using errcode = '28000'; end if;
  return v_cam;
end $$;
revoke execute on function public.camara_por_token(text) from public, anon, authenticated;

-- Foto subida por el detector (con el token de su cámara)
create or replace function public.foto_desde_camara(token_camara text, p_imagen text, p_ancho integer, p_alto integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras := public.camara_por_token(token_camara);
begin
  if length(coalesce(p_imagen, '')) not between 100 and 1500000 then
    raise exception 'La foto debe pesar menos de 1 MB.' using errcode = '22023';
  end if;
  insert into public.camaras_fotos (camara_id, imagen, ancho, alto, origen, tomada_en)
  values (v_cam.id, p_imagen, p_ancho, p_alto, 'detector', now())
  on conflict (camara_id) do update set imagen = excluded.imagen, ancho = excluded.ancho, alto = excluded.alto,
                                        origen = excluded.origen, tomada_en = excluded.tomada_en;
  update public.camaras set ultimo_latido = now() where id = v_cam.id;
  return jsonb_build_object('camara', v_cam.id);
end $$;

-- Lo que necesita el detector para trabajar: sus plazas con su polígono
create or replace function public.config_camara(token_camara text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cam public.camaras := public.camara_por_token(token_camara);
begin
  update public.camaras set ultimo_latido = now() where id = v_cam.id;
  return jsonb_build_object(
    'camara', jsonb_build_object('id', v_cam.id, 'nombre', v_cam.nombre, 'centro_id', v_cam.centro_id, 'nivel_id', v_cam.nivel_id),
    'actualizado', (select max(actualizado_en) from public.camara_plazas where camara_id = v_cam.id),
    'plazas', coalesce((
      select jsonb_agg(jsonb_build_object('plaza_id', p.id, 'codigo', p.codigo, 'nivel', n.nombre, 'poligono', m.poligono) order by n.orden, p.codigo)
      from public.camara_plazas m join public.plazas p on p.id = m.plaza_id join public.niveles n on n.id = p.nivel_id
      where m.camara_id = v_cam.id), '[]'::jsonb));
end $$;

grant execute on function public.guardar_mapeo_camara(text, jsonb) to authenticated;
grant execute on function public.guardar_foto_camara(text, text, integer, integer) to authenticated;
grant execute on function public.foto_desde_camara(text, text, integer, integer) to anon, authenticated;
grant execute on function public.config_camara(text) to anon, authenticated;
