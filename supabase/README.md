# Parkium · base de datos y pagos (Supabase)

Esta carpeta tiene todo el "servidor" de Parkium:

| Archivo | Qué es |
|---|---|
| `config.toml` | Configuración de Supabase (local y producción). |
| `migrations/…_schema.sql` | **01** · Tablas, vista `v_plazas_estado` e índices (una plaza no puede tener dos reservas vigentes). |
| `seed.sql` | **02** · Los 7 recintos del Maule con su plano por nivel. Se **genera** desde `app/js/seed.js` con `npm run seed`; no se edita a mano. |
| `migrations/…_permisos.sql` | **03** · Quién ve qué (RLS), perfil automático al registrarse y tiempo real. |
| `migrations/…_funciones.sql` | **04** · Reglas en el servidor: reservar, cancelar, terminar, cámaras, plano, ajustes y vencimiento con pg_cron. |
| `functions/transbank/index.ts` | Cobro del adelanto con Webpay Plus y Oneclick (ambiente de integración de Transbank). |
| `functions/.env` | Variables de la función en **local** (no tiene secretos). |
| `tests/prueba-base.js` | Prueba automática de la base local (29 casos). |

> **Orden acordado:** primero todo se prueba en **local** (tu computador). Solo cuando la lista `PRUEBAS ANTES DE SUBIR.md` pasa completa se crea el proyecto en la nube y se sube. Nunca se prueba en producción.

---

## 1. Trabajo local (pruebas)

### Lo que necesitas (una sola vez)
- **Docker Desktop** instalado y **abierto** (la ballena debe estar quieta, en verde).
- La **CLI de Supabase**: ya viene en el proyecto (`node_modules`). Todos los comandos se escriben con `npx supabase …` desde la carpeta **Parkium FEP**.

### Encender la base local
```bash
npx supabase start
```
La primera vez descarga imágenes (varios minutos). Al terminar muestra las direcciones:
- **API:** http://127.0.0.1:54321 (la app la usa sola cuando la abres en `localhost`).
- **Studio** (para mirar las tablas): http://127.0.0.1:54323
- **Correos de prueba** (Mailpit): http://127.0.0.1:54324

### Crear la base desde cero (migraciones + recintos)
```bash
npx supabase db reset
```
Borra la base local y aplica `01 → 02 (seed) → 03 → 04`. Úsalo cada vez que cambien las migraciones o quieras partir limpio. **También borra las cuentas de prueba.**

### Probar que todo está bien
```bash
npm run test:base
```
Debe terminar con `29 pruebas pasaron, 0 fallaron.` (reservas, reserva doble, carrera simultánea, vencimiento, reembolso, cámaras, permisos del admin, etc.).

### La función de Transbank
Con `supabase start` la función ya queda corriendo en http://127.0.0.1:54321/functions/v1/transbank. Si quieres ver sus mensajes en vivo (o la cambiaste), en otra terminal:
```bash
npx supabase functions serve transbank
```
Usa el **ambiente de integración** de Transbank: nadie paga de verdad. En la página de Webpay de prueba se usan las tarjetas de prueba publicadas en transbankdevelopers.cl (por ejemplo, Visa de prueba; RUT y clave de prueba que indica esa página).

### Abrir la app contra la base local
```bash
python -m http.server 5173 --directory app
```
y abre **http://localhost:5173**. Como la página está en `localhost`, `app/js/config.js` usa la base local. Si la base está apagada, la app cae sola al **modo demo**.
- Para presentar en modo demo aunque tengas la base encendida: http://localhost:5173/?modo=demo (se recuerda; para volver: `?modo=auto`).

### Crear un administrador de prueba
1. Abre la app (http://localhost:5173) y **regístrate** con un correo de prueba, por ejemplo `admin.curico@prueba.parkium.local`.
2. Abre el Studio (http://127.0.0.1:54323) → **SQL Editor** y ejecuta:
   ```sql
   select public.hacer_admin('admin.curico@prueba.parkium.local', 'mall-curico');
   ```
3. Abre http://localhost:5173/panel.html y entra con ese correo. Solo verás Mall Curicó.

Los ids de los recintos son: `utalca`, `plaza-maule`, `portal-centro`, `mall-curico`, `lider-curico`, `sodimac-curico`, `plaza-linares`.

### Conectar el detector a la base local
1. En el SQL Editor pide un token para la cámara del nivel (se muestra **una sola vez**; se guarda solo su huella):
   ```sql
   select public.nuevo_token_camara('mall-curico-n1-cam1');
   ```
   (Las cámaras se llaman `<recinto>-<nivel>-cam<n>`; míralas en la tabla `camaras`.)
2. En la terminal donde corres el detector (PowerShell):
   ```powershell
   $env:PARKIUM_SUPABASE_URL = "http://127.0.0.1:54321"
   $env:PARKIUM_SUPABASE_ANON = "<ANON_KEY que muestra: npx supabase status>"
   $env:PARKIUM_TOKEN_CAMARA = "<el token del paso 1>"
   python app/detector/puente.py --centro mall-curico --nivel N1
   ```
   Debe decir `Envío a Supabase: activado` y luego `Conectado a Supabase`. Lo mismo sirve con `parkium.py` (usa el mismo puente).

### Apagar todo
```bash
npx supabase stop
```
Los datos se guardan para la próxima vez (salvo que hagas `db reset`).

---

## 2. Paso a producción (al final, cuando todo pasó en local)

1. Entra a https://supabase.com, crea el proyecto **`parkium`** (región São Paulo, la más cercana) y guarda la contraseña de la base en un lugar seguro.
2. Vincula esta carpeta con el proyecto (te pide iniciar sesión la primera vez):
   ```bash
   npx supabase login
   npx supabase link --project-ref <ref-del-proyecto>
   ```
   El `ref` es la parte `xxxx` de `https://xxxx.supabase.co`.
3. Sube la base **con los recintos** (solo la primera vez se incluye el seed):
   ```bash
   npx supabase db push --include-seed
   ```
4. Variables de la función (en producción **no** se usa `functions/.env`):
   ```bash
   npx supabase secrets set PARKIUM_ORIGENES=https://jtmquiroz-netizen.github.io
   ```
   Mientras se use el ambiente de **integración** de Transbank no hace falta nada más. Para cobrar de verdad, Transbank entrega códigos y llaves propias; se cargan así (nunca en archivos):
   ```bash
   npx supabase secrets set TBK_BASE_URL=https://webpay3g.transbank.cl TBK_WEBPAY_CODIGO=... TBK_WEBPAY_SECRETO=... TBK_ONECLICK_CODIGO=... TBK_ONECLICK_SECRETO=... TBK_ONECLICK_HIJO=...
   ```
5. Publica la función:
   ```bash
   npx supabase functions deploy transbank
   ```
6. En el panel de Supabase → **Authentication → URL Configuration**: pon `https://jtmquiroz-netizen.github.io/Parkium/` como Site URL.
7. En `app/js/config.js`, bloque `produccion`, pega la **URL** y la llave **anon** (Project Settings → API). **Nunca** la `service_role`.
8. Crea el administrador real como en local (registrarse en la app y `select public.hacer_admin(...)` en el SQL Editor del proyecto).
9. Recién entonces sube la app a GitHub Pages.

> ⚠️ **Plan gratis:** Supabase **pausa** el proyecto después de **7 días sin uso**. Antes de presentar, entra al panel de Supabase y, si está pausado, toca **Restore** (tarda unos minutos). Si no alcanzas, la app cae sola al modo demo.

---

## 3. Credenciales de Transbank (integración)

La función usa por defecto las credenciales **públicas** del ambiente de integración (base `https://webpay3gint.transbank.cl`, API REST v1.2):

| Producto | Código de comercio |
|---|---|
| Webpay Plus | 597055555532 |
| Oneclick Mall (padre) | 597055555541 |
| Oneclick Mall (hijos) | 597055555542 (cobra los adelantos) y 597055555543 (reservado) |

Todas usan la misma *API Key Secret* pública de integración (está en `functions/transbank/index.ts`). **Verifica estos valores en https://www.transbankdevelopers.cl** (sección "Cómo empezar → Ambientes y credenciales") antes de presentar: Transbank puede cambiarlos.

Rutas de la función: `webpay/crear`, `webpay/confirmar`, `oneclick/inscribir`, `oneclick/finalizar`, `oneclick/cobrar`, `oneclick/eliminar` y `reembolsar` (anula el pago completo al cancelar dentro de los primeros 5 minutos). **Solo el servidor confirma pagos**: la app nunca marca una reserva como pagada.

---

## 4. Reglas que cumple la base

- **Estado de una plaza:** ocupada si la cámara ve un auto; reservada si hay una reserva vigente; libre en otro caso (vista `v_plazas_estado`).
- **Reservar** (`crear_reserva`): con cuenta, en un recinto que acepte reservas, una plaza libre y una sola reserva en curso por persona. Hay 10 minutos para pagar. Si dos personas reservan la misma plaza a la vez, solo una gana (bloqueo de la fila + índice único).
- **Pagar:** el servidor confirma (`confirmar_pago_reserva`) y desde ahí corre el tiempo para llegar (15, 20 o 30 min).
- **Llegada:** la cámara (`reportar_ocupacion`, con el token de la cámara) ve un auto en la plaza reservada → la reserva pasa a **activa**.
- **Cancelar** (`cancelar_reserva`): con reembolso de todo lo pagado (adelanto + servicio) solo dentro de los primeros 5 minutos después de pagar.
- **Terminar** (`finalizar_reserva`): minutos desde la llegada × tarifa; el saldo es el total menos el adelanto.
- **Vencer** (`expirar_reservas`, cada minuto con pg_cron): sin pagar → cancelada; sin llegar → expirada (el adelanto no se devuelve).
- **Administrador:** solo de los recintos que tiene en `centro_administradores` (`guardar_nivel`, `borrar_nivel`, `guardar_centro`, `marcar_plaza_manual`, `nuevo_token_camara`).
- **Público:** solo lee recintos, planos y disponibilidad. Nunca ve quién reservó.
