-- ============================================================
-- PARKIUM · 03_permisos.sql
-- Quién puede ver y cambiar qué (RLS), perfil automático al
-- registrarse y tiempo real.
--   · Público (sin cuenta): solo lee recintos, planos y disponibilidad.
--   · Conductor: ve y gestiona solo lo suyo (perfil, vehículos,
--     reservas, pagos y tarjetas). Las reservas se crean y cambian
--     solo con las funciones de 04_funciones (reglas en el servidor).
--   · Administrador: ve las reservas, pagos, cámaras y eventos solo
--     de los recintos que tiene en centro_administradores.
-- ============================================================

-- ¿La persona conectada administra este recinto?
create or replace function public.es_admin_centro(p_centro text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.centro_administradores
    where centro_id = p_centro and perfil_id = auth.uid()
  );
$$;

-- ---------- Privilegios base ----------
-- Supabase da todo a anon y authenticated por defecto: se quita y se
-- entrega solo lo necesario.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;

grant select on public.centros, public.niveles, public.plazas, public.v_plazas_estado to anon, authenticated;

grant select on public.perfiles to authenticated;
grant update (nombre, telefono, patente, vehiculo) on public.perfiles to authenticated;   -- nunca el rol
grant select on public.centro_administradores to authenticated;
grant select, insert, update, delete on public.vehiculos to authenticated;
grant select on public.reservas to authenticated;
grant select on public.pagos to authenticated;
grant select (id, centro_id, nivel_id, nombre, activa, ultimo_latido, creada_en) on public.camaras to authenticated;  -- sin token_hash
grant select on public.eventos_ocupacion to authenticated;
-- Tarjetas: se ven sin el tbk_user (solo lo usa el servidor)
grant select (id, perfil_id, marca, tipo, ultimos4, inscrita_en) on public.metodos_pago to authenticated;
grant delete on public.metodos_pago to authenticated;
-- oneclick_inscripciones: sin acceso (solo el servidor)

-- La vista calcula el estado con todas las reservas (es "definer"),
-- pero solo expone disponibilidad: nunca quién reservó.
alter view public.v_plazas_estado set (security_invoker = false);

-- ---------- RLS ----------
alter table public.centros                enable row level security;
alter table public.niveles                enable row level security;
alter table public.plazas                 enable row level security;
alter table public.camaras                enable row level security;
alter table public.eventos_ocupacion      enable row level security;
alter table public.perfiles               enable row level security;
alter table public.centro_administradores enable row level security;
alter table public.vehiculos              enable row level security;
alter table public.reservas               enable row level security;
alter table public.pagos                  enable row level security;
alter table public.metodos_pago           enable row level security;
alter table public.oneclick_inscripciones enable row level security;

-- Público: disponibilidad
create policy "centros: lectura pública" on public.centros
  for select to anon, authenticated using (activo or public.es_admin_centro(id));
create policy "niveles: lectura pública" on public.niveles
  for select to anon, authenticated using (true);
create policy "plazas: lectura pública" on public.plazas
  for select to anon, authenticated using (true);

-- Administración del recinto
create policy "camaras: admin del recinto" on public.camaras
  for select to authenticated using (public.es_admin_centro(centro_id));
create policy "eventos: admin del recinto" on public.eventos_ocupacion
  for select to authenticated using (public.es_admin_centro(centro_id));
create policy "admins: ver mis recintos" on public.centro_administradores
  for select to authenticated using (perfil_id = auth.uid());

-- Perfil: el propio; el admin ve nombre y correo de quien reservó en su recinto
create policy "perfiles: el mío" on public.perfiles
  for select to authenticated using (id = auth.uid());
create policy "perfiles: admin ve a quien reservó" on public.perfiles
  for select to authenticated using (exists (
    select 1 from public.reservas r where r.perfil_id = perfiles.id and public.es_admin_centro(r.centro_id)));
create policy "perfiles: editar el mío" on public.perfiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy "vehiculos: los míos" on public.vehiculos
  for all to authenticated using (perfil_id = auth.uid()) with check (perfil_id = auth.uid());

-- Reservas y pagos: solo lectura (se crean y cambian con las funciones)
create policy "reservas: las mías" on public.reservas
  for select to authenticated using (perfil_id = auth.uid());
create policy "reservas: admin del recinto" on public.reservas
  for select to authenticated using (public.es_admin_centro(centro_id));
create policy "pagos: los míos" on public.pagos
  for select to authenticated using (perfil_id = auth.uid());
create policy "pagos: admin del recinto" on public.pagos
  for select to authenticated using (exists (
    select 1 from public.reservas r where r.id = pagos.reserva_id and public.es_admin_centro(r.centro_id)));

create policy "tarjetas: las mías" on public.metodos_pago
  for select to authenticated using (perfil_id = auth.uid());
create policy "tarjetas: borrar las mías" on public.metodos_pago
  for delete to authenticated using (perfil_id = auth.uid());

-- ---------- Perfil automático al registrarse ----------
create or replace function public.crear_perfil_nuevo_usuario()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.perfiles (id, nombre, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'nombre', ''), coalesce(new.email, ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function public.crear_perfil_nuevo_usuario();

-- ---------- Tiempo real ----------
-- plazas (estado del sensor y reservada_hasta) avisa a todos;
-- reservas avisa a su dueño y al admin del recinto (respeta RLS).
do $$
declare t text;
begin
  foreach t in array array['plazas', 'reservas', 'centros', 'niveles', 'eventos_ocupacion'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
