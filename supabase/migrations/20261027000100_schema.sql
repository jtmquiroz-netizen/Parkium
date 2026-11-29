-- ============================================================
-- PARKIUM · 01_schema.sql
-- Tablas, vista de estado de plazas e índices.
-- Orden: 01_schema → seed.sql (02) → 03_permisos → 04_funciones
-- (con la CLI basta `supabase db reset`; a mano, pegar en ese orden).
--
-- Los identificadores de recintos, niveles y plazas son de texto
-- (por ejemplo 'mall-curico', 'mall-curico-n1', 'mall-curico-n1-A4'):
-- son los mismos que usan la app, el panel y el detector.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- Recintos ----------
create table public.centros (
  id              text primary key check (id ~ '^[a-z0-9-]+$'),
  nombre          text not null,
  alias           text,
  tipo            text not null default 'mall' check (tipo in ('mall', 'campus', 'retail', 'otro')),
  ciudad          text not null,
  region          text not null default 'Maule',
  direccion       text not null default '',
  lat             double precision not null,
  lng             double precision not null,
  tarifa_min      integer not null default 0 check (tarifa_min >= 0),     -- $ por minuto
  adelanto        integer not null default 1000 check (adelanto >= 0),    -- $ que se paga al reservar
  apertura        text not null default '10:00' check (apertura ~ '^\d{2}:\d{2}$'),
  cierre          text not null default '21:00' check (cierre ~ '^\d{2}:\d{2}$'),
  techado         boolean not null default false,
  reservable      boolean not null default true,
  minutos_llegada integer[] not null default '{15,20,30}',
  piloto          boolean not null default false,
  activo          boolean not null default true,
  creado_en       timestamptz not null default now()
);

-- ---------- Niveles (plano en metros) ----------
create table public.niveles (
  id         text primary key,
  centro_id  text not null references public.centros(id) on delete cascade,
  nombre     text not null,
  orden      integer not null default 1,
  ancho      numeric(7,2) not null check (ancho > 0),
  alto       numeric(7,2) not null check (alto > 0),
  elementos  jsonb not null default '[]'::jsonb check (jsonb_typeof(elementos) = 'array'),
  unique (centro_id, nombre)
);
create index niveles_centro_idx on public.niveles (centro_id, orden);

-- ---------- Plazas ----------
create table public.plazas (
  id              text primary key,
  nivel_id        text not null references public.niveles(id) on delete cascade,
  centro_id       text not null references public.centros(id) on delete cascade,
  codigo          text not null,
  tipo            text not null default 'normal'
                  check (tipo in ('normal', 'discapacidad', 'electrico', 'familiar', 'moto')),
  x               numeric(7,2) not null,
  y               numeric(7,2) not null,
  w               numeric(7,2) not null default 2.5,
  h               numeric(7,2) not null default 5,
  abre            text not null default 's' check (abre in ('n', 's', 'e', 'o')),
  estado_sensor   text not null default 'libre' check (estado_sensor in ('libre', 'ocupada')),
  actualizado_en  timestamptz not null default now(),
  -- Copia de la hora de vencimiento de la reserva vigente (la mantiene un
  -- trigger). Sirve para que el tiempo real avise a todos los conductores
  -- sin exponer de quién es la reserva.
  reservada_hasta timestamptz,
  -- Diferida: al renumerar una fila en el editor, los códigos se cruzan
  -- un momento (A1→A2 mientras A2→A3) y solo se revisa al final.
  constraint plazas_codigo_unico unique (nivel_id, codigo) deferrable initially deferred
);
create index plazas_centro_idx on public.plazas (centro_id);

-- ---------- Cámaras (ParkiumVision) ----------
create table public.camaras (
  id            text primary key,
  centro_id     text not null references public.centros(id) on delete cascade,
  nivel_id      text references public.niveles(id) on delete set null,   -- null = todo el recinto
  nombre        text not null,
  token_hash    text unique,            -- sha256 del token; el token nunca se guarda
  activa        boolean not null default true,
  ultimo_latido timestamptz,
  creada_en     timestamptz not null default now()
);

create table public.eventos_ocupacion (
  id         bigint generated always as identity primary key,
  plaza_id   text not null references public.plazas(id) on delete cascade,
  centro_id  text not null references public.centros(id) on delete cascade,
  estado     text not null check (estado in ('libre', 'ocupada')),
  origen     text not null default 'camara' check (origen in ('camara', 'detector', 'manual', 'app')),
  camara_id  text references public.camaras(id) on delete set null,
  creado_en  timestamptz not null default now()
);
create index eventos_centro_idx on public.eventos_ocupacion (centro_id, creado_en desc);

-- ---------- Personas ----------
create table public.perfiles (
  id        uuid primary key references auth.users(id) on delete cascade,
  nombre    text not null default '',
  email     text not null default '',
  telefono  text not null default '',
  patente   text not null default '',
  vehiculo  text not null default 'Auto',
  rol       text not null default 'conductor' check (rol in ('conductor', 'admin')),
  creado_en timestamptz not null default now()
);

create table public.centro_administradores (
  centro_id text not null references public.centros(id) on delete cascade,
  perfil_id uuid not null references public.perfiles(id) on delete cascade,
  creado_en timestamptz not null default now(),
  primary key (centro_id, perfil_id)
);
create index centro_admin_perfil_idx on public.centro_administradores (perfil_id);

create table public.vehiculos (
  id        uuid primary key default gen_random_uuid(),
  perfil_id uuid not null references public.perfiles(id) on delete cascade,
  patente   text not null,
  tipo      text not null default 'Auto',
  alias     text,
  creado_en timestamptz not null default now(),
  unique (perfil_id, patente)
);

-- ---------- Reservas ----------
create table public.reservas (
  id              text primary key default ('R' || upper(substr(md5(gen_random_uuid()::text), 1, 8))),
  perfil_id       uuid not null references public.perfiles(id) on delete cascade,
  centro_id       text not null references public.centros(id),
  plaza_id        text references public.plazas(id) on delete set null,
  vehiculo_id     uuid references public.vehiculos(id) on delete set null,
  -- Copias para el historial (el plano puede cambiar después)
  centro_nombre   text not null,
  codigo          text not null,
  nivel           text not null,
  estado          text not null default 'pendiente_pago'
                  check (estado in ('pendiente_pago', 'confirmada', 'activa', 'finalizada', 'cancelada', 'expirada')),
  minutos_llegada integer not null check (minutos_llegada between 5 and 60),
  adelanto        integer not null check (adelanto >= 0),
  tarifa_min      integer not null check (tarifa_min >= 0),
  creada_en       timestamptz not null default now(),
  expira_en       timestamptz not null,     -- pendiente_pago: 10 min para pagar; confirmada: tiempo para llegar
  pagada_en       timestamptz,
  pago            jsonb,                    -- resumen para la app: método, autorización, últimos 4
  llegada         timestamptz,
  salida          timestamptz,
  cancelada_en    timestamptz,
  minutos         integer,
  total           integer,
  saldo           integer,                  -- total - adelanto (lo que queda por pagar al salir)
  reembolso       boolean not null default false
);
create index reservas_perfil_idx on public.reservas (perfil_id, creada_en desc);
create index reservas_centro_idx on public.reservas (centro_id, creada_en desc);
create index reservas_vencimiento_idx on public.reservas (expira_en) where estado in ('pendiente_pago', 'confirmada');

-- Una plaza no puede tener dos reservas vigentes al mismo tiempo
create unique index reservas_una_vigente_por_plaza
  on public.reservas (plaza_id) where estado in ('pendiente_pago', 'confirmada', 'activa');
-- Un conductor no puede tener dos reservas en curso
create unique index reservas_una_en_curso_por_persona
  on public.reservas (perfil_id) where estado in ('pendiente_pago', 'confirmada', 'activa');

-- ---------- Pagos (Transbank) ----------
create table public.pagos (
  id            uuid primary key default gen_random_uuid(),
  reserva_id    text not null references public.reservas(id) on delete cascade,
  perfil_id     uuid not null references public.perfiles(id) on delete cascade,
  tipo          text not null default 'adelanto' check (tipo in ('adelanto', 'saldo')),
  metodo        text not null check (metodo in ('webpay', 'oneclick')),
  monto         integer not null check (monto >= 0),
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'rechazado', 'anulado')),
  buy_order     text not null unique,
  hijo_buy_order text,                     -- Oneclick Mall: orden del comercio hijo
  token         text unique,               -- Webpay Plus: token de la transacción
  autorizacion  text,
  ultimos4      text,
  volver_a      text,                      -- página de la app a la que se vuelve
  respuesta     jsonb,                     -- respuesta completa de Transbank
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index pagos_reserva_idx on public.pagos (reserva_id);

-- Tarjetas inscritas con Oneclick. Parkium nunca ve el número de tarjeta:
-- solo guarda el tbk_user que entrega Transbank (protegido, ver 03_permisos).
create table public.metodos_pago (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  marca       text not null default '',
  tipo        text not null default 'Crédito',
  ultimos4    text not null default '',
  tbk_user    text not null,
  tbk_username text not null,
  inscrita_en timestamptz not null default now()
);
create index metodos_pago_perfil_idx on public.metodos_pago (perfil_id);

-- Inscripciones Oneclick en curso (solo las usa el servidor)
create table public.oneclick_inscripciones (
  token      text primary key,
  perfil_id  uuid not null references public.perfiles(id) on delete cascade,
  username   text not null,
  volver_a   text,
  creada_en  timestamptz not null default now()
);

-- ---------- Vista: estado visible de cada plaza ----------
--   ocupada   → la cámara ve un vehículo
--   reservada → hay una reserva vigente (pendiente de pago o confirmada, sin vencer)
--   libre     → todo lo demás
create view public.v_plazas_estado as
select
  p.id, p.codigo, p.tipo, p.nivel_id, n.nombre as nivel, n.orden as nivel_orden, p.centro_id,
  p.estado_sensor, p.actualizado_en, r.expira_en as reservada_hasta,
  case
    when p.estado_sensor = 'ocupada' then 'ocupada'
    when r.id is not null then 'reservada'
    else 'libre'
  end as estado
from public.plazas p
join public.niveles n on n.id = p.nivel_id
left join public.reservas r
  on r.plaza_id = p.id
 and r.estado in ('pendiente_pago', 'confirmada')
 and r.expira_en > now();
