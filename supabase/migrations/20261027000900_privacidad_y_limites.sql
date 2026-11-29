-- ============================================================
-- Parkium · Privacidad, eliminar cuenta y límites contra el abuso (27 oct 2026)
--  · Consentimiento de la política de privacidad (Ley 21.719 de datos personales).
--  · Descargar mis datos y eliminar mi cuenta. Las reservas y los pagos se conservan
--    ANÓNIMOS (registro contable), sin datos de la persona.
--  · Límites: 6 reservas por día, pausa tras dejar 3 sin pagar en una hora, y bloqueo
--    de 7 días tras 3 no-show (pagó y no llegó) en 30 días.
-- ============================================================

-- ---------- reservas y pagos sobreviven anónimos al borrar la cuenta ----------
alter table public.reservas alter column perfil_id drop not null;
alter table public.reservas drop constraint if exists reservas_perfil_id_fkey;
alter table public.reservas add constraint reservas_perfil_id_fkey
  foreign key (perfil_id) references public.perfiles(id) on delete set null;
alter table public.pagos alter column perfil_id drop not null;
alter table public.pagos drop constraint if exists pagos_perfil_id_fkey;
alter table public.pagos add constraint pagos_perfil_id_fkey
  foreign key (perfil_id) references public.perfiles(id) on delete set null;

-- ---------- consentimiento ----------
alter table public.perfiles
  add column if not exists consentimiento_en      timestamptz,
  add column if not exists consentimiento_version text;
grant update (consentimiento_en, consentimiento_version) on public.perfiles to authenticated;

create or replace function public.crear_perfil_nuevo_usuario()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_rut text := case when public.rut_valido(m->>'rut') then m->>'rut' end;
  v_doc text := nullif(upper(regexp_replace(coalesce(m->>'num_documento', ''), '[^0-9A-Za-z]', '', 'g')), '');
  v_cons text := nullif(m->>'privacidad_version', '');
begin
  if v_doc !~ '^[A-Z0-9]{9,10}$' then v_doc := null; end if;
  if v_rut is not null and exists (select 1 from public.perfiles where rut = public.rut_normalizado(v_rut)) then v_rut := null; end if;
  insert into public.perfiles (id, nombre, email, rut, num_documento, telefono, consentimiento_en, consentimiento_version)
  values (new.id, coalesce(m->>'nombre', ''), coalesce(new.email, ''), v_rut, v_doc, coalesce(m->>'telefono', ''),
          case when v_cons is not null then now() end, v_cons)
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------- límites contra el abuso ----------
create or replace function public.estado_limites(p_perfil uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_hoy int; v_sin_pagar int; v_ns int; v_ultimo_ns timestamptz; v_hasta timestamptz; v_motivo text;
  v_inicio_dia timestamptz := date_trunc('day', now() at time zone 'America/Santiago') at time zone 'America/Santiago';
begin
  select count(*) into v_hoy from public.reservas where perfil_id = p_perfil and creada_en >= v_inicio_dia;
  select count(*) into v_sin_pagar from public.reservas
    where perfil_id = p_perfil and estado = 'cancelada' and pagada_en is null and creada_en > now() - interval '1 hour';
  select count(*), max(expira_en) into v_ns, v_ultimo_ns from public.reservas
    where perfil_id = p_perfil and estado = 'expirada' and pagada_en is not null and expira_en > now() - interval '30 days';
  if v_ns >= 3 and v_ultimo_ns + interval '7 days' > now() then
    v_hasta := v_ultimo_ns + interval '7 days';
    v_motivo := 'No llegaste a 3 reservas pagadas en los últimos 30 días.';
  elsif v_sin_pagar >= 3 then
    v_hasta := (select max(creada_en) from public.reservas where perfil_id = p_perfil and estado = 'cancelada' and pagada_en is null) + interval '1 hour';
    v_motivo := 'Dejaste 3 reservas sin pagar en la última hora.';
  elsif v_hoy >= 6 then
    v_hasta := v_inicio_dia + interval '1 day';
    v_motivo := 'Llegaste al máximo de 6 reservas por día.';
  end if;
  return jsonb_build_object('reservas_hoy', v_hoy, 'max_dia', 6, 'sin_pagar_hora', v_sin_pagar,
                            'no_show_30d', v_ns, 'bloqueado_hasta', v_hasta, 'motivo', v_motivo);
end $$;

create or replace function public.mi_estado_reservas()
returns jsonb language sql stable security definer set search_path = public as $$
  select public.estado_limites(auth.uid())
$$;

create or replace function public.reservas_limites()
returns trigger language plpgsql security definer set search_path = public as $$
declare e jsonb := public.estado_limites(new.perfil_id);
begin
  if (e->>'bloqueado_hasta') is not null then
    raise exception '% Puedes volver a reservar el %.', e->>'motivo',
      to_char((e->>'bloqueado_hasta')::timestamptz at time zone 'America/Santiago', 'DD-MM "a las" HH24:MI')
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists reservas_limites on public.reservas;
create trigger reservas_limites before insert on public.reservas
  for each row execute function public.reservas_limites();

-- ---------- derecho de acceso: descargar mis datos ----------
create or replace function public.mis_datos()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'generado_en', now(),
    'perfil', (select to_jsonb(p) - 'id' from public.perfiles p where p.id = auth.uid()),
    'reservas', coalesce((select jsonb_agg(to_jsonb(r) - 'perfil_id' order by r.creada_en) from public.reservas r where r.perfil_id = auth.uid()), '[]'),
    'pagos', coalesce((select jsonb_agg(jsonb_build_object('reserva', x.reserva_id, 'tipo', x.tipo, 'metodo', x.metodo, 'monto', x.monto,
                         'estado', x.estado, 'fecha', x.creado_en, 'tarjeta', x.ultimos4) order by x.creado_en)
                       from public.pagos x where x.perfil_id = auth.uid()), '[]'),
    'tarjetas', coalesce((select jsonb_agg(jsonb_build_object('marca', t.marca, 'ultimos4', t.ultimos4, 'inscrita_en', t.inscrita_en))
                       from public.metodos_pago t where t.perfil_id = auth.uid()), '[]'),
    'recintos_que_administra', coalesce((select jsonb_agg(centro_id) from public.centro_administradores where perfil_id = auth.uid()), '[]')
  )
$$;

-- ---------- derecho de supresión: eliminar mi cuenta ----------
create or replace function public.eliminar_mi_cuenta()
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Inicia sesión.' using errcode = '28000'; end if;
  if exists (select 1 from public.reservas where perfil_id = v_uid and estado in ('pendiente_pago', 'confirmada', 'activa')) then
    raise exception 'Tienes una reserva en curso. Termínala o cancélala antes de eliminar tu cuenta.' using errcode = 'P0001';
  end if;
  -- Borra la cuenta: el perfil, tarjetas, vehículos y permisos se van con ella (cascade);
  -- las reservas y los pagos quedan sin dueño (registro contable anónimo).
  delete from auth.users where id = v_uid;
end $$;

revoke all on function public.estado_limites(uuid), public.mi_estado_reservas(), public.mis_datos(), public.eliminar_mi_cuenta() from public, anon;
grant execute on function public.mi_estado_reservas(), public.mis_datos(), public.eliminar_mi_cuenta() to authenticated;
