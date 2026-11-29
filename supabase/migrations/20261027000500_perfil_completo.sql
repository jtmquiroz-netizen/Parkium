-- ============================================================
-- Parkium · Perfil completo (27 oct 2026)
--  · RUT y número de documento: obligatorios para reservar ("no es un juego reservar").
--  · Datos opcionales: fecha de nacimiento, comuna, marca/modelo/color del vehículo.
--  · Foto de perfil en Supabase Storage y preferencias en la base (antes, en el navegador).
--  · Privacidad: el admin del recinto ve nombre, correo y patente de quien reserva,
--    pero NO su RUT, documento, fecha de nacimiento ni teléfono.
-- ============================================================

-- ---------- RUT chileno ----------
-- Normaliza a "12345678-9" (sin puntos, K mayúscula)
create or replace function public.rut_normalizado(p text)
returns text language sql immutable as $$
  select case
    when p is null or regexp_replace(upper(p), '[^0-9K]', '', 'g') = '' then null
    else regexp_replace(regexp_replace(upper(p), '[^0-9K]', '', 'g'), '^(.*)(.)$', '\1-\2')
  end
$$;

-- Dígito verificador (módulo 11)
create or replace function public.rut_valido(p text)
returns boolean language plpgsql immutable as $$
declare
  r text := regexp_replace(upper(coalesce(p, '')), '[^0-9K]', '', 'g');
  cuerpo text; dv text; s int := 0; m int := 2; i int; resto int; esperado text;
begin
  if length(r) < 2 then return false; end if;
  cuerpo := left(r, length(r) - 1);
  dv := right(r, 1);
  if cuerpo !~ '^[0-9]{6,8}$' then return false; end if;
  for i in reverse length(cuerpo)..1 loop
    s := s + substr(cuerpo, i, 1)::int * m;
    m := case when m = 7 then 2 else m + 1 end;
  end loop;
  resto := 11 - (s % 11);
  esperado := case resto when 11 then '0' when 10 then 'K' else resto::text end;
  return dv = esperado;
end $$;

-- ---------- columnas nuevas ----------
alter table public.perfiles
  add column if not exists rut              text,
  add column if not exists num_documento    text,
  add column if not exists fecha_nacimiento date,
  add column if not exists comuna           text  not null default '',
  add column if not exists vehiculo_marca   text  not null default '',
  add column if not exists vehiculo_modelo  text  not null default '',
  add column if not exists vehiculo_color   text  not null default '',
  add column if not exists foto_url         text  not null default '',
  add column if not exists preferencias     jsonb not null default '{}'::jsonb,
  add column if not exists actualizado_en   timestamptz not null default now();

-- Antes de guardar: RUT, documento y patente quedan en un solo formato
create or replace function public.perfiles_normalizar()
returns trigger language plpgsql as $$
begin
  new.rut := public.rut_normalizado(new.rut);
  new.num_documento := nullif(upper(regexp_replace(coalesce(new.num_documento, ''), '[^0-9A-Za-z]', '', 'g')), '');
  new.patente := upper(regexp_replace(coalesce(new.patente, ''), '[^0-9A-Za-z]', '', 'g'));
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists perfiles_normalizar on public.perfiles;
create trigger perfiles_normalizar before insert or update on public.perfiles
  for each row execute function public.perfiles_normalizar();

alter table public.perfiles drop constraint if exists perfiles_rut_valido;
alter table public.perfiles add constraint perfiles_rut_valido check (rut is null or public.rut_valido(rut));
-- Número de documento (serie) de la cédula: 9 o 10 caracteres, por ejemplo 123456789 o A012345678
alter table public.perfiles drop constraint if exists perfiles_documento_valido;
alter table public.perfiles add constraint perfiles_documento_valido check (num_documento is null or num_documento ~ '^[A-Z0-9]{9,10}$');
alter table public.perfiles drop constraint if exists perfiles_nacimiento_valido;
alter table public.perfiles add constraint perfiles_nacimiento_valido
  check (fecha_nacimiento is null or (fecha_nacimiento > date '1900-01-01' and fecha_nacimiento <= current_date - interval '16 years'));
create unique index if not exists perfiles_rut_unico on public.perfiles (rut) where rut is not null;

-- ---------- permisos por columna ----------
-- Todos los autenticados (incluido el admin que ve quién reservó) solo leen columnas no sensibles.
-- Los datos personales propios se leen con mi_perfil().
revoke select on public.perfiles from authenticated;
grant select (id, nombre, email, patente, vehiculo, vehiculo_marca, vehiculo_modelo, vehiculo_color, foto_url, rol, creado_en)
  on public.perfiles to authenticated;
grant update (nombre, telefono, patente, vehiculo, rut, num_documento, fecha_nacimiento, comuna,
              vehiculo_marca, vehiculo_modelo, vehiculo_color, foto_url, preferencias)
  on public.perfiles to authenticated;

create or replace function public.mi_perfil()
returns setof public.perfiles
language sql stable security definer set search_path = public as $$
  select * from public.perfiles where id = auth.uid()
$$;
revoke all on function public.mi_perfil() from public, anon;
grant execute on function public.mi_perfil() to authenticated;

-- RUT y documento son obligatorios para reservar
create or replace function public.perfil_completo(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = p_id and rut is not null and num_documento is not null)
$$;
create or replace function public.reservas_exigir_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.perfil_completo(new.perfil_id) then
    raise exception 'Completa tu RUT y número de documento en tu perfil antes de reservar.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists reservas_exigir_perfil on public.reservas;
create trigger reservas_exigir_perfil before insert on public.reservas
  for each row execute function public.reservas_exigir_perfil();

-- ---------- cuenta nueva: el registro ya trae RUT y documento ----------
create or replace function public.crear_perfil_nuevo_usuario()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_rut text := case when public.rut_valido(m->>'rut') then m->>'rut' end;
  v_doc text := nullif(upper(regexp_replace(coalesce(m->>'num_documento', ''), '[^0-9A-Za-z]', '', 'g')), '');
begin
  if v_doc !~ '^[A-Z0-9]{9,10}$' then v_doc := null; end if;
  -- Un RUT ya usado por otra cuenta no se copia (el usuario lo corrige en su perfil)
  if v_rut is not null and exists (select 1 from public.perfiles where rut = public.rut_normalizado(v_rut)) then v_rut := null; end if;
  insert into public.perfiles (id, nombre, email, rut, num_documento, telefono)
  values (new.id, coalesce(m->>'nombre', ''), coalesce(new.email, ''), v_rut, v_doc, coalesce(m->>'telefono', ''))
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------- foto de perfil (Supabase Storage) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatares', 'avatares', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "avatares: ver las mías" on storage.objects;
create policy "avatares: ver las mías" on storage.objects for select to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "avatares: subir la mía" on storage.objects;
create policy "avatares: subir la mía" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "avatares: cambiar la mía" on storage.objects;
create policy "avatares: cambiar la mía" on storage.objects for update to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "avatares: borrar la mía" on storage.objects;
create policy "avatares: borrar la mía" on storage.objects for delete to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
