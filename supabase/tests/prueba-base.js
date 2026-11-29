/* ============================================================
   PARKIUM · prueba de la base de datos (Supabase local)
   Prueba de verdad las reglas en el servidor: RLS, reservas,
   cámaras, vencimiento y administración.
   Requisitos: Docker corriendo y `supabase start` en Parkium FEP.
   Uso (desde Parkium FEP):  node supabase/tests/prueba-base.js
   Crea cuentas de prueba con correos @prueba.parkium.local; no toca
   las de nadie más. Para partir de cero: `supabase db reset`.
   ============================================================ */
const { execSync } = require("child_process");
const assert = require("assert/strict");

const st = JSON.parse(execSync("npx --no-install supabase status -o json", { cwd: __dirname + "/../..", stdio: ["ignore", "pipe", "ignore"] }).toString());
const API = st.API_URL, ANON = st.ANON_KEY, SERVICIO = st.SERVICE_ROLE_KEY;
const sufijo = Date.now().toString(36);

async function pedir(metodo, ruta, { token = ANON, cuerpo, llave = ANON, prefer } = {}) {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: { apikey: llave, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, ok: r.ok, d };
}
const rpc = (fn, args, token) => pedir("POST", `/rest/v1/rpc/${fn}`, { token, cuerpo: args });
const srv = (metodo, ruta, cuerpo) => pedir(metodo, ruta, { token: SERVICIO, llave: SERVICIO, cuerpo, prefer: "return=representation" });
const srvRpc = (fn, args) => pedir("POST", `/rest/v1/rpc/${fn}`, { token: SERVICIO, llave: SERVICIO, cuerpo: args });

// RUT de prueba con dígito verificador correcto (módulo 11)
function rutAzar() {
  const cuerpo = String(10000000 + Math.floor(Math.random() * 14999999));
  let s = 0, m = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { s += +cuerpo[i] * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return `${cuerpo}-${r === 11 ? "0" : r === 10 ? "K" : r}`;
}
const docAzar = () => String(100000000 + Math.floor(Math.random() * 899999999));

// Cuenta de prueba. Por defecto con RUT y documento (obligatorios para reservar).
async function cuenta(nombre, { sinRut = false } = {}) {
  const email = `${nombre}.${sufijo}@prueba.parkium.local`;
  const rut = sinRut ? "" : rutAzar(), num_documento = sinRut ? "" : docAzar();
  const r = await pedir("POST", "/auth/v1/signup", { cuerpo: { email, password: "clave-de-prueba-123", data: { nombre, rut, num_documento, privacidad_version: "2026-10-27" } } });
  assert.ok(r.ok, "registro " + JSON.stringify(r.d));
  return { email, token: r.d.access_token, id: r.d.user.id, rut };
}

let pasadas = 0, fallidas = 0;
async function prueba(nombre, fn) {
  try { await fn(); pasadas++; console.log("  ✓ " + nombre); }
  catch (e) { fallidas++; console.log("  ✗ " + nombre + "\n      " + e.message.split("\n").join("\n      ")); }
}

// Plaza libre (sensor libre y sin reserva) de un recinto
async function plazaLibre(centro, saltar = 0) {
  const r = await pedir("GET", `/rest/v1/v_plazas_estado?centro_id=eq.${centro}&estado=eq.libre&select=id,nivel_id,codigo&order=id&offset=${saltar}&limit=1`);
  return r.d[0];
}

(async () => {
  console.log("Parkium · prueba de la base local en " + API);
  const A = await cuenta("ana"), B = await cuenta("beto"), C = await cuenta("carla");
  // Carla administra Mall Curicó (como se hace desde el editor SQL)
  const adm = await srvRpc("hacer_admin", { p_email: C.email, p_centro_id: "mall-curico" });

  console.log("\nPúblico (sin cuenta)");
  await prueba("lee los 7 recintos con cámaras, los 10 «Próximamente» y las 728 plazas", async () => {
    const c = await pedir("GET", "/rest/v1/centros?select=id,conectado,reservable");
    assert.equal(c.d.filter((x) => x.conectado).length, 7);
    assert.equal(c.d.filter((x) => !x.conectado).length, 10);
    assert.ok(c.d.filter((x) => !x.conectado).every((x) => !x.reservable), "un recinto sin cámaras acepta reservas");
    const p = await pedir("GET", "/rest/v1/v_plazas_estado?select=id", { prefer: "count=exact" });
    assert.ok(p.ok); assert.ok(p.d.length >= 728, "plazas: " + p.d.length);
  });
  await prueba("no ve reservas, pagos ni perfiles", async () => {
    for (const t of ["reservas", "pagos", "perfiles", "metodos_pago"]) {
      const r = await pedir("GET", `/rest/v1/${t}?select=id`);
      assert.ok(!r.ok || r.d.length === 0, t + " visible para el público");
    }
  });
  await prueba("no puede cambiar plazas ni reservar", async () => {
    const u = await pedir("PATCH", "/rest/v1/plazas?id=eq.utalca-central-A1", { cuerpo: { estado_sensor: "ocupada" } });
    assert.ok(!u.ok, "pudo cambiar una plaza");
    const r = await rpc("crear_reserva", { p_plaza_id: "utalca-central-A1", p_minutos: 15 });
    assert.ok(!r.ok, "pudo reservar sin cuenta");
  });
  await prueba("no puede llamar funciones de servidor (confirmar pago, hacer admin)", async () => {
    assert.ok(!(await rpc("confirmar_pago_reserva", { p_reserva_id: "x", p_pago: {} })).ok);
    assert.ok(!(await rpc("hacer_admin", { p_email: "x", p_centro_id: "utalca" })).ok);
  });

  console.log("\nCuentas y perfiles");
  await prueba("el perfil se crea solo al registrarse", async () => {
    const r = await pedir("GET", "/rest/v1/perfiles?select=nombre,email,rol", { token: A.token });
    assert.equal(r.d.length, 1); assert.equal(r.d[0].nombre, "ana"); assert.equal(r.d[0].rol, "conductor");
  });
  await prueba("un conductor no puede hacerse admin cambiando su rol", async () => {
    const r = await pedir("PATCH", `/rest/v1/perfiles?id=eq.${A.id}`, { token: A.token, cuerpo: { rol: "admin" } });
    assert.ok(!r.ok, "pudo cambiar su rol");
    const ok = await pedir("PATCH", `/rest/v1/perfiles?id=eq.${A.id}`, { token: A.token, cuerpo: { patente: "ABCD12" } });
    assert.ok(ok.ok, "no pudo editar su patente: " + JSON.stringify(ok.d));
  });
  await prueba("hacer_admin desde el editor SQL", async () => { assert.ok(adm.ok, JSON.stringify(adm.d)); });

  console.log("\nReservas");
  const p1 = await plazaLibre("mall-curico");
  let r1;
  await prueba("Ana reserva una plaza libre (pendiente de pago, 10 min para pagar)", async () => {
    const r = await rpc("crear_reserva", { p_plaza_id: p1.id, p_minutos: 15 }, A.token);
    assert.ok(r.ok, JSON.stringify(r.d)); r1 = r.d;
    assert.equal(r1.estado, "pendiente_pago"); assert.equal(r1.adelanto, 1000);
    assert.equal(r1.cargo_servicio, 0, "el conductor no debe pagar servicio Parkium (modelo 2.1)");
    assert.equal(r1.cargo_recinto, 100, "la reserva no guarda el cargo por reserva del recinto");
    const v = await pedir("GET", `/rest/v1/v_plazas_estado?id=eq.${p1.id}&select=estado,reservada_hasta`);
    assert.equal(v.d[0].estado, "reservada");
  });
  await prueba("Beto no puede reservar la misma plaza (reserva doble)", async () => {
    const r = await rpc("crear_reserva", { p_plaza_id: p1.id, p_minutos: 15 }, B.token);
    assert.ok(!r.ok); assert.match(r.d.message, /ocupar|reservar/);
  });
  await prueba("Ana no puede tener dos reservas en curso", async () => {
    const otra = await plazaLibre("mall-curico", 3);
    const r = await rpc("crear_reserva", { p_plaza_id: otra.id, p_minutos: 15 }, A.token);
    assert.ok(!r.ok); assert.match(r.d.message, /reserva en curso/);
  });
  await prueba("Beto no ve ni cancela la reserva de Ana", async () => {
    const v = await pedir("GET", `/rest/v1/reservas?id=eq.${r1.id}&select=id`, { token: B.token });
    assert.equal(v.d.length, 0);
    const c = await rpc("cancelar_reserva", { p_reserva_id: r1.id }, B.token);
    assert.ok(!c.ok);
  });
  await prueba("Ana no puede confirmar su propio pago (solo el servidor)", async () => {
    const r = await rpc("confirmar_pago_reserva", { p_reserva_id: r1.id, p_pago: { metodo: "falso" } }, A.token);
    assert.ok(!r.ok);
  });
  await prueba("el servidor confirma el pago: corre el tiempo para llegar", async () => {
    const r = await srvRpc("confirmar_pago_reserva", { p_reserva_id: r1.id, p_pago: { metodo: "webpay", autorizacion: "1213" } });
    assert.ok(r.ok, JSON.stringify(r.d)); assert.equal(r.d.estado, "confirmada");
    const min = (Date.parse(r.d.expira_en) - Date.now()) / 60000;
    assert.ok(min > 14 && min <= 15.1, "expira en " + min);
  });
  await prueba("cancelar dentro de 5 min devuelve lo pagado", async () => {
    const r = await rpc("cancelar_reserva", { p_reserva_id: r1.id }, A.token);
    assert.ok(r.ok, JSON.stringify(r.d)); assert.equal(r.d.estado, "cancelada"); assert.equal(r.d.reembolso, true);
    const v = await pedir("GET", `/rest/v1/v_plazas_estado?id=eq.${p1.id}&select=estado`);
    assert.equal(v.d[0].estado, "libre");
  });
  await prueba("cancelar a los 4 min todavía devuelve; después de 5 min NO", async () => {
    const r = (await rpc("crear_reserva", { p_plaza_id: p1.id, p_minutos: 20 }, A.token)).d;
    await srvRpc("confirmar_pago_reserva", { p_reserva_id: r.id, p_pago: { metodo: "webpay" } });
    await srv("PATCH", `/rest/v1/reservas?id=eq.${r.id}`, { pagada_en: new Date(Date.now() - 4 * 60e3).toISOString() });
    const a4 = await rpc("cancelar_reserva", { p_reserva_id: r.id }, A.token);
    assert.ok(a4.ok, JSON.stringify(a4.d)); assert.equal(a4.d.reembolso, true, "a los 4 min no devolvió");
    const r2 = (await rpc("crear_reserva", { p_plaza_id: p1.id, p_minutos: 20 }, A.token)).d;
    await srvRpc("confirmar_pago_reserva", { p_reserva_id: r2.id, p_pago: { metodo: "webpay" } });
    await srv("PATCH", `/rest/v1/reservas?id=eq.${r2.id}`, { pagada_en: new Date(Date.now() - 6 * 60e3).toISOString() });
    const c = await rpc("cancelar_reserva", { p_reserva_id: r2.id }, A.token);
    assert.ok(c.ok, JSON.stringify(c.d)); assert.equal(c.d.reembolso, false);
  });
  await prueba("dos personas reservando la misma plaza al mismo tiempo: solo una gana", async () => {
    const p = await plazaLibre("plaza-maule", 5);
    const [x, y] = await Promise.all([
      rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, A.token),
      rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, B.token),
    ]);
    assert.equal([x, y].filter((r) => r.ok).length, 1, JSON.stringify([x.d, y.d]));
    for (const [r, u] of [[x, A], [y, B]]) if (r.ok) await rpc("cancelar_reserva", { p_reserva_id: r.d.id }, u.token);
  });
  await prueba("vencimiento: si no llega a tiempo, la reserva expira y la plaza se libera", async () => {
    const r = (await rpc("crear_reserva", { p_plaza_id: p1.id, p_minutos: 15 }, B.token)).d;
    await srvRpc("confirmar_pago_reserva", { p_reserva_id: r.id, p_pago: { metodo: "webpay" } });
    await srv("PATCH", `/rest/v1/reservas?id=eq.${r.id}`, { expira_en: new Date(Date.now() - 1000).toISOString() });
    const n = await rpc("expirar_reservas", {});
    assert.ok(n.ok && n.d >= 1, JSON.stringify(n.d));
    const v = await pedir("GET", `/rest/v1/reservas?id=eq.${r.id}&select=estado`, { token: B.token });
    assert.equal(v.d[0].estado, "expirada");
    const pl = await pedir("GET", `/rest/v1/plazas?id=eq.${p1.id}&select=reservada_hasta`);
    assert.equal(pl.d[0].reservada_hasta, null);
  });
  await prueba("pg_cron tiene programado el vencimiento cada minuto", async () => {
    // Se revisa con una consulta del servidor a cron.job
    const out = execSync(`docker exec supabase_db_parkium psql -U postgres -tAc "select schedule from cron.job where jobname='parkium-expirar-reservas'"`).toString().trim();
    assert.equal(out, "* * * * *");
  });

  console.log("\nCámaras y llegada");
  const tok = (await srvRpc("nuevo_token_camara", { p_camara_id: "mall-curico-n1-cam1" })).d;
  let r2;
  await prueba("token nuevo de cámara (solo se guarda su hash)", async () => {
    assert.match(tok, /^pkc_[0-9a-f]{48}$/);
    // Solo la cámara de esta prueba: otras pueden tener tokens de pruebas manuales
    const out = execSync(`docker exec supabase_db_parkium psql -U postgres -tAc "select count(*) from camaras where id = 'mall-curico-n1-cam1' and token_hash is not null and token_hash <> '${tok}'"`).toString().trim();
    assert.equal(out, "1");
  });
  await prueba("un token falso es rechazado", async () => {
    const r = await rpc("reportar_ocupacion", { token_camara: "pkc_falso", cambios: [{ plaza: "A1", estado: "ocupada" }] });
    assert.ok(!r.ok);
  });
  await prueba("la llegada detectada por la cámara pasa la reserva a activa", async () => {
    const p = await plazaLibre("mall-curico");
    assert.equal(p.nivel_id, "mall-curico-n1");
    r2 = (await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, A.token)).d;
    await srvRpc("confirmar_pago_reserva", { p_reserva_id: r2.id, p_pago: { metodo: "oneclick" } });
    // El detector manda el código con guion y ceros ('A-05' → 'A5')
    const cod = p.codigo.replace(/^([A-Z]+)(\d+)$/, (_, l, n) => `${l}-${n.padStart(2, "0")}`);
    const rep = await rpc("reportar_ocupacion", { token_camara: tok, cambios: [{ plaza: cod, estado: "ocupada" }] });
    assert.ok(rep.ok, JSON.stringify(rep.d)); assert.equal(rep.d.aplicados, 1);
    const v = await pedir("GET", `/rest/v1/reservas?id=eq.${r2.id}&select=estado,llegada`, { token: A.token });
    assert.equal(v.d[0].estado, "activa"); assert.ok(v.d[0].llegada);
  });
  await prueba("una cámara no cambia plazas de otro nivel ni de otro recinto", async () => {
    const rep = await rpc("reportar_ocupacion", { token_camara: tok, cambios: [
      { plaza: "mall-curico-n2-A1", estado: "ocupada" }, { plaza: "plaza-maule-n1-A1", estado: "ocupada" }] });
    assert.ok(rep.ok); assert.equal(rep.d.aplicados, 0);
  });
  await prueba("terminar: cobro por minuto menos el adelanto", async () => {
    await srv("PATCH", `/rest/v1/reservas?id=eq.${r2.id}`, { llegada: new Date(Date.now() - 125 * 60e3).toISOString() });
    const f = await rpc("finalizar_reserva", { p_reserva_id: r2.id }, A.token);
    assert.ok(f.ok, JSON.stringify(f.d));
    assert.equal(f.d.estado, "finalizada"); assert.equal(f.d.minutos, 126);
    assert.equal(f.d.total, 126 * 12); assert.equal(f.d.saldo, 126 * 12 - 1000);
  });

  console.log("\nAdministración del recinto");
  await prueba("Carla (admin de Mall Curicó) ve las reservas de su recinto y no las de otros", async () => {
    const r = await pedir("GET", "/rest/v1/reservas?select=centro_id", { token: C.token });
    assert.ok(r.d.length >= 1); assert.ok(r.d.every((x) => x.centro_id === "mall-curico"));
    const p = await pedir("GET", "/rest/v1/perfiles?select=email", { token: C.token });
    assert.ok(p.d.some((x) => x.email === A.email), "no ve el correo de quien reservó");
  });
  await prueba("Ana no ve las reservas de otros aunque sean del mismo recinto", async () => {
    const r = await pedir("GET", "/rest/v1/reservas?select=perfil_id", { token: A.token });
    assert.ok(r.d.every((x) => x.perfil_id === A.id));
  });
  await prueba("Carla cambia los ajustes de su recinto; no los de otro", async () => {
    const ok = await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { tarifa_min: 13, cierre: "22:00" } }, C.token);
    assert.ok(ok.ok, JSON.stringify(ok.d)); assert.equal(ok.d.tarifa_min, 13);
    const no = await rpc("guardar_centro", { p_centro_id: "plaza-maule", p_datos: { tarifa_min: 1 } }, C.token);
    assert.ok(!no.ok);
    const ana = await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { tarifa_min: 1 } }, A.token);
    assert.ok(!ana.ok);
    await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { tarifa_min: 12, cierre: "21:00" } }, C.token);
  });
  await prueba("Carla corrige una plaza a mano; Ana no puede", async () => {
    const p = await plazaLibre("mall-curico", 10);
    assert.ok((await rpc("marcar_plaza_manual", { p_plaza_id: p.id, p_estado: "ocupada" }, C.token)).ok);
    assert.ok(!(await rpc("marcar_plaza_manual", { p_plaza_id: p.id, p_estado: "libre" }, A.token)).ok);
    await rpc("marcar_plaza_manual", { p_plaza_id: p.id, p_estado: "libre" }, C.token);
    const ev = await pedir("GET", "/rest/v1/eventos_ocupacion?select=origen&origen=eq.manual", { token: C.token });
    assert.ok(ev.d.length >= 2);
  });
  await prueba("Carla guarda el plano (renumerar una fila no choca)", async () => {
    const n = (await pedir("GET", "/rest/v1/niveles?id=eq.mall-curico-n2&select=*,plazas(id,codigo,tipo,x,y,w,h,abre)")).d[0];
    const filaA = n.plazas.filter((p) => p.codigo.startsWith("A")).sort((a, b) => a.x - b.x);
    // Corre los códigos de la fila A en uno (A1→A2, A2→A3, …) y agrega un elemento
    filaA.forEach((p, i) => (p.codigo = "A" + (i + 2)));
    n.elementos.push({ id: "mall-curico-n2-prueba", tipo: "columna", x: 1, y: 1, w: 0.6, h: 0.6 });
    const r = await rpc("guardar_nivel", { p_centro_id: "mall-curico", p_nivel: n }, C.token);
    assert.ok(r.ok, JSON.stringify(r.d));
    const otra = await rpc("guardar_nivel", { p_centro_id: "plaza-maule", p_nivel: { ...n, id: "plaza-maule-n1" } }, C.token);
    assert.ok(!otra.ok, "pudo cambiar el plano de otro recinto");
    // Lo deja como estaba
    filaA.forEach((p, i) => (p.codigo = "A" + (i + 1)));
    n.elementos.pop();
    assert.ok((await rpc("guardar_nivel", { p_centro_id: "mall-curico", p_nivel: n }, C.token)).ok);
  });
  await prueba("las tarjetas no exponen el tbk_user", async () => {
    const r = await pedir("GET", "/rest/v1/metodos_pago?select=tbk_user", { token: A.token });
    assert.ok(!r.ok, "tbk_user visible");
  });

  console.log("\nCámaras y analíticas del panel");
  await prueba("el admin crea una cámara con sus plazas; no en otro recinto", async () => {
    const r = await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "Cámara prueba", nivel_id: "mall-curico-n1", plazas: ["A1", "a2"] } }, C.token);
    assert.ok(r.ok, JSON.stringify(r.d)); assert.deepEqual([...r.d.plazas].sort(), ["A1", "A2"]); assert.equal(r.d.token_hash, null);
    const mala = await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "Mala", nivel_id: "mall-curico-n1", plazas: ["Z99"] } }, C.token);
    assert.ok(!mala.ok, "aceptó una plaza que no existe");
    const otra = await rpc("guardar_camara", { p_centro_id: "plaza-maule", p_camara: { nombre: "Ajena" } }, C.token);
    assert.ok(!otra.ok, "creó una cámara en otro recinto");
    const conductor = await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "X" } }, A.token);
    assert.ok(!conductor.ok, "un conductor creó una cámara");
    assert.ok((await rpc("borrar_camara", { p_camara_id: r.d.id }, C.token)).ok);
  });
  await prueba("las analíticas solo las ve el admin de su recinto", async () => {
    const args = { p_centro_id: "mall-curico", p_desde: new Date(Date.now() - 7 * 864e5).toISOString(), p_hasta: new Date().toISOString() };
    const r = await rpc("analitica_centro", args, C.token);
    assert.ok(r.ok, JSON.stringify(r.d)); assert.ok(r.d.reservas >= 1); assert.ok("cargo_servicio" in r.d);
    // Rotación: llegadas vistas por las cámaras ÷ plazas ÷ días
    assert.ok(Number.isInteger(r.d.llegadas_camara) && "rotacion" in r.d, "faltan los datos de rotación");
    if (r.d.llegadas_camara > 0) assert.ok(r.d.rotacion > 0, "hay llegadas pero la rotación salió vacía");
    assert.ok(!(await rpc("analitica_centro", args, A.token)).ok, "un conductor vio las analíticas");
    assert.ok(!(await rpc("analitica_centro", { ...args, p_centro_id: "plaza-maule" }, C.token)).ok, "vio las de otro recinto");
  });

  console.log("\nPerfil y datos personales");
  await prueba("el registro guarda el RUT y el documento (solo los ve su dueño, con mi_perfil)", async () => {
    const r = await rpc("mi_perfil", {}, A.token);
    assert.ok(r.ok, JSON.stringify(r.d)); assert.equal(r.d[0].rut, A.rut); assert.match(r.d[0].num_documento, /^[0-9]{9}$/);
  });
  await prueba("el admin del recinto NO puede leer el RUT ni el documento de quien reservó", async () => {
    const r = await pedir("GET", "/rest/v1/perfiles?select=email,rut,num_documento", { token: C.token });
    assert.ok(!r.ok, "el admin vio datos personales: " + JSON.stringify(r.d));
    const ok = await pedir("GET", "/rest/v1/perfiles?select=email,patente", { token: C.token });
    assert.ok(ok.ok, "el admin no ve ni el correo ni la patente: " + JSON.stringify(ok.d));
  });
  await prueba("RUT con dígito verificador malo es rechazado", async () => {
    const r = await pedir("PATCH", `/rest/v1/perfiles?id=eq.${A.id}`, { token: A.token, cuerpo: { rut: "12.345.678-9" } });
    assert.ok(!r.ok, "aceptó un RUT inválido");
  });
  await prueba("un RUT no se puede repetir en dos cuentas", async () => {
    const r = await pedir("PATCH", `/rest/v1/perfiles?id=eq.${B.id}`, { token: B.token, cuerpo: { rut: A.rut } });
    assert.ok(!r.ok, "aceptó un RUT repetido");
  });
  await prueba("sin RUT ni documento no se puede reservar", async () => {
    const D = await cuenta("dani", { sinRut: true });
    const p = await plazaLibre("lider-curico");
    const r = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, D.token);
    assert.ok(!r.ok, "reservó sin RUT"); assert.match(JSON.stringify(r.d), /RUT/);
  });
  await prueba("la foto de perfil se sube solo a la carpeta propia", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const subir = (ruta) => fetch(`${API}/storage/v1/object/avatares/${ruta}`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${A.token}`, "Content-Type": "image/png" }, body: png });
    assert.ok((await subir(`${A.id}/foto.png`)).ok, "no pudo subir su foto");
    assert.ok(!(await subir(`${B.id}/foto.png`)).ok, "subió una foto en la carpeta de otro");
  });
  await prueba("las preferencias se guardan en la base", async () => {
    const r = await pedir("PATCH", `/rest/v1/perfiles?id=eq.${A.id}`, { token: A.token, cuerpo: { preferencias: { ciudad: "Curicó, Chile", notifs: { reservas: true } } } });
    assert.ok(r.ok, JSON.stringify(r.d));
    assert.equal((await rpc("mi_perfil", {}, A.token)).d[0].preferencias.ciudad, "Curicó, Chile");
  });

  console.log("\nPrivacidad, cuenta y límites contra el abuso");
  // Reserva histórica cargada por el servidor (para simular no-show o reservas pasadas)
  async function reservaPasada(quien, estado, diasAtras) {
    const p = await plazaLibre("lider-curico");
    const t = new Date(Date.now() - diasAtras * 864e5).toISOString();
    const r = await srv("POST", "/rest/v1/reservas", { perfil_id: quien.id, centro_id: "lider-curico", plaza_id: p.id, centro_nombre: "Líder Curicó",
      codigo: p.codigo, nivel: "Superficie", estado, minutos_llegada: 15, adelanto: 500, tarifa_min: 0, creada_en: t, expira_en: t, pagada_en: t });
    assert.ok(r.ok, JSON.stringify(r.d));
    return r.d[0];
  }
  await prueba("el registro guarda la aceptación de la política de privacidad", async () => {
    const r = await rpc("mi_perfil", {}, A.token);
    assert.equal(r.d[0].consentimiento_version, "2026-10-27"); assert.ok(r.d[0].consentimiento_en);
  });
  await prueba("descargar mis datos trae el perfil y las reservas propias, sin el id interno", async () => {
    const r = await rpc("mis_datos", {}, A.token);
    assert.ok(r.ok, JSON.stringify(r.d)); assert.equal(r.d.perfil.rut, A.rut); assert.ok(!("id" in r.d.perfil));
    assert.ok(Array.isArray(r.d.reservas) && r.d.reservas.length >= 1);
  });
  await prueba("3 reservas sin pagar en una hora: la cuarta se bloquea por 1 hora", async () => {
    const F = await cuenta("fede");
    for (let i = 0; i < 3; i++) {
      const p = await plazaLibre("lider-curico");
      const r = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, F.token);
      assert.ok(r.ok, JSON.stringify(r.d));
      assert.ok((await rpc("cancelar_reserva", { p_reserva_id: r.d.id }, F.token)).ok);
    }
    const p = await plazaLibre("lider-curico");
    const r = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, F.token);
    assert.ok(!r.ok, "pudo reservar"); assert.match(JSON.stringify(r.d), /sin pagar/);
    assert.match(String((await rpc("mi_estado_reservas", {}, F.token)).d.motivo), /sin pagar/);
  });
  await prueba("3 no-show en 30 días: no puede reservar por 7 días", async () => {
    const G = await cuenta("gabi");
    for (const d of [2, 5, 9]) await reservaPasada(G, "expirada", d);
    const p = await plazaLibre("lider-curico");
    const r = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, G.token);
    assert.ok(!r.ok, "pudo reservar"); assert.match(JSON.stringify(r.d), /No llegaste/);
    const e = (await rpc("mi_estado_reservas", {}, G.token)).d;
    assert.equal(e.no_show_30d, 3); assert.ok(e.bloqueado_hasta);
  });
  await prueba("no-show de hace más de 30 días ya no cuentan", async () => {
    const H = await cuenta("hugo");
    for (const d of [31, 40, 45]) await reservaPasada(H, "expirada", d);
    const p = await plazaLibre("lider-curico");
    const r = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, H.token);
    assert.ok(r.ok, JSON.stringify(r.d));
    await rpc("cancelar_reserva", { p_reserva_id: r.d.id }, H.token);
  });
  await prueba("eliminar la cuenta: no con una reserva en curso; después, sus reservas quedan anónimas", async () => {
    const J = await cuenta("juli");
    const vieja = await reservaPasada(J, "finalizada", 3);
    const p = await plazaLibre("lider-curico");
    const enCurso = await rpc("crear_reserva", { p_plaza_id: p.id, p_minutos: 15 }, J.token);
    assert.ok(enCurso.ok, JSON.stringify(enCurso.d));
    assert.ok(!(await rpc("eliminar_mi_cuenta", {}, J.token)).ok, "borró la cuenta con una reserva en curso");
    await rpc("cancelar_reserva", { p_reserva_id: enCurso.d.id }, J.token);
    const ok = await rpc("eliminar_mi_cuenta", {}, J.token);
    assert.ok(ok.ok, JSON.stringify(ok.d));
    const queda = await srv("GET", `/rest/v1/reservas?id=eq.${vieja.id}&select=id,perfil_id`);
    assert.equal(queda.d.length, 1, "se borró el registro contable"); assert.equal(queda.d[0].perfil_id, null);
    const perfil = await srv("GET", `/rest/v1/perfiles?id=eq.${J.id}&select=id`);
    assert.equal(perfil.d.length, 0, "el perfil sigue existiendo");
    const login = await pedir("POST", "/auth/v1/token?grant_type=password", { cuerpo: { email: J.email, password: "clave-de-prueba-123" } });
    assert.ok(!login.ok, "todavía puede entrar");
  });

  console.log("\nAlertas del recinto");
  await prueba("revisar_alertas abre alertas; Carla ve las de su recinto, Ana ninguna", async () => {
    // Una cámara de Mall Curicó sin señal hace 30 min
    await srv("PATCH", "/rest/v1/camaras?id=eq.mall-curico-n1-cam1", { ultimo_latido: new Date(Date.now() - 30 * 60e3).toISOString(), activa: true });
    execSync(`docker exec supabase_db_parkium psql -U postgres -tAc "select public.revisar_alertas()"`);
    const c = await pedir("GET", "/rest/v1/alertas?centro_id=eq.mall-curico&resuelta_en=is.null&select=id,tipo,clave,nivel", { token: C.token });
    assert.ok(c.ok, JSON.stringify(c.d));
    const cam = c.d.find((a) => a.clave === "camara:mall-curico-n1-cam1");
    assert.ok(cam, "no abrió la alerta de la cámara"); assert.equal(cam.nivel, "urgente");
    const otras = await pedir("GET", "/rest/v1/alertas?centro_id=neq.mall-curico&select=id", { token: C.token });
    assert.equal(otras.d.length, 0, "Carla ve alertas de otros recintos");
    const ana = await pedir("GET", "/rest/v1/alertas?select=id", { token: A.token });
    assert.equal(ana.d.length, 0, "Ana ve alertas");
    assert.ok(!(await rpc("revisar_alertas", {}, A.token)).ok, "un conductor puede correr revisar_alertas");
    assert.ok(!(await rpc("marcar_alerta_revisada", { p_id: cam.id }, A.token)).ok, "Ana marcó una alerta");
    const ok = await rpc("marcar_alerta_revisada", { p_id: cam.id }, C.token);
    assert.ok(ok.ok, JSON.stringify(ok.d));
    // Vuelve la señal: se cierra sola
    await srv("PATCH", "/rest/v1/camaras?id=eq.mall-curico-n1-cam1", { ultimo_latido: new Date().toISOString() });
    execSync(`docker exec supabase_db_parkium psql -U postgres -tAc "select public.revisar_alertas()"`);
    const fin = await pedir("GET", `/rest/v1/alertas?id=eq.${cam.id}&select=resuelta_en,revisada_en`, { token: C.token });
    assert.ok(fin.d[0].resuelta_en && fin.d[0].revisada_en);
  });
  await prueba("umbrales de alertas: el admin los cambia dentro del rango; fuera de rango se rechaza", async () => {
    const mal = await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { alertas_config: { ocupacion: 20 } } }, C.token);
    assert.ok(!mal.ok, "aceptó 20 %");
    const ok = await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { alertas_config: { ocupacion: 85, sin_senal_min: 5, horas_max: 6 } } }, C.token);
    assert.ok(ok.ok, JSON.stringify(ok.d)); assert.deepEqual(ok.d.alertas_config, { ocupacion: 85, sin_senal_min: 5, horas_max: 6 });
    await rpc("guardar_centro", { p_centro_id: "mall-curico", p_datos: { alertas_config: { ocupacion: 90, sin_senal_min: 10, horas_max: 8 } } }, C.token);
  });
  await prueba("pg_cron revisa las alertas cada minuto", async () => {
    const out = execSync(`docker exec supabase_db_parkium psql -U postgres -tAc "select schedule from cron.job where jobname='parkium-alertas'"`).toString().trim();
    assert.equal(out, "* * * * *");
  });

  console.log("\nMapeo de cámaras desde el panel");
  await prueba("el admin marca las plazas de la cámara; el detector las descarga con su token; la base no guarda fotos", async () => {
    const cam = (await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "Cámara mapeo", nivel_id: "mall-curico-n1" } }, C.token)).d;
    const foto = "/9j/" + "A".repeat(200);                 // base64 de prueba
    // La foto solo se usa en el panel: la base no tiene dónde guardarla
    assert.ok(!(await rpc("guardar_foto_camara", { p_camara_id: cam.id, p_imagen: foto, p_ancho: 1280, p_alto: 720 }, C.token)).ok, "la base todavía guarda fotos del admin");
    const zona = [[0.1, 0.5], [0.2, 0.5], [0.22, 0.9], [0.08, 0.9]];
    const ok = await rpc("guardar_mapeo_camara", { p_camara_id: cam.id, p_zonas: [
      { plaza_id: "mall-curico-n1-A1", poligono: zona }, { plaza_id: "mall-curico-n1-A2", poligono: zona }] }, C.token);
    assert.ok(ok.ok, JSON.stringify(ok.d)); assert.equal(ok.d, 2);
    const fila = (await srv("GET", `/rest/v1/camaras?id=eq.${cam.id}&select=plazas`)).d[0];
    assert.deepEqual(fila.plazas, ["A1", "A2"], "la lista de plazas de la cámara no salió del mapeo");
    // Validaciones
    assert.ok(!(await rpc("guardar_mapeo_camara", { p_camara_id: cam.id, p_zonas: [{ plaza_id: "plaza-maule-n1-A1", poligono: zona }] }, C.token)).ok, "aceptó una plaza de otro recinto");
    assert.ok(!(await rpc("guardar_mapeo_camara", { p_camara_id: cam.id, p_zonas: [{ plaza_id: "mall-curico-n1-A1", poligono: [[0, 0], [1, 1]] }] }, C.token)).ok, "aceptó un polígono de 2 puntos");
    assert.ok(!(await rpc("guardar_mapeo_camara", { p_camara_id: cam.id, p_zonas: [{ plaza_id: "mall-curico-n1-A1", poligono: [[0, 0], [3, 1], [1, 1]] }] }, C.token)).ok, "aceptó un punto fuera de la foto");
    assert.ok(!(await rpc("guardar_mapeo_camara", { p_camara_id: cam.id, p_zonas: [] }, A.token)).ok, "un conductor cambió el mapeo");
    // Solo el admin del recinto ve el mapeo
    assert.equal((await pedir("GET", `/rest/v1/camara_plazas?camara_id=eq.${cam.id}&select=plaza_id`, { token: C.token })).d.length, 2);
    assert.equal((await pedir("GET", `/rest/v1/camara_plazas?camara_id=eq.${cam.id}&select=plaza_id`, { token: A.token })).d.length, 0);
    // El detector, con el token de la cámara
    const token = (await rpc("nuevo_token_camara", { p_camara_id: cam.id }, C.token)).d;
    const cfg = await pedir("POST", "/rest/v1/rpc/config_camara", { cuerpo: { token_camara: token } });
    assert.ok(cfg.ok, JSON.stringify(cfg.d));
    assert.deepEqual(cfg.d.plazas.map((x) => x.plaza_id), ["mall-curico-n1-A1", "mall-curico-n1-A2"]);
    assert.deepEqual(cfg.d.plazas[0].poligono, zona);
    assert.ok(!(await pedir("POST", "/rest/v1/rpc/foto_desde_camara", { cuerpo: { token_camara: token, p_imagen: foto, p_ancho: 640, p_alto: 360 } })).ok, "el detector todavía puede subir fotos");
    assert.ok(!(await srv("GET", "/rest/v1/camaras_fotos?select=camara_id")).ok, "la tabla de fotos sigue existiendo");
    assert.ok(!(await pedir("POST", "/rest/v1/rpc/config_camara", { cuerpo: { token_camara: "pkc_falso" } })).ok, "aceptó un token falso");
    assert.ok((await rpc("borrar_camara", { p_camara_id: cam.id }, C.token)).ok);
  });

  console.log("\nConteo de entradas y salidas");
  await prueba("una cámara de acceso mide su nivel por conteo; ese nivel no acepta reservas de plaza", async () => {
    const nivel = "mall-curico-n2";
    await srv("DELETE", "/rest/v1/camaras?centro_id=eq.mall-curico&tipo=eq.acceso");   // restos de una corrida anterior
    const nv = async () => (await srv("GET", `/rest/v1/niveles?id=eq.${nivel}&select=conteo_ocupados`)).d[0].conteo_ocupados;
    assert.ok(!(await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "Acceso", tipo: "acceso" } }, C.token)).ok, "aceptó una cámara de acceso sin nivel");
    const inicio = new Date().toISOString();
    const cam = (await rpc("guardar_camara", { p_centro_id: "mall-curico", p_camara: { nombre: "Acceso N2", tipo: "acceso", nivel_id: nivel } }, C.token)).d;
    assert.equal(cam.tipo, "acceso");
    assert.equal(await nv(), 0, "el nivel no pasó a medirse por conteo");
    // No se reserva una plaza puntual de ese nivel
    const plazaN2 = (await pedir("GET", `/rest/v1/v_plazas_estado?nivel_id=eq.${nivel}&estado=eq.libre&select=id&limit=1`)).d[0];
    const res = await rpc("crear_reserva", { p_plaza_id: plazaN2.id, p_minutos: 15 }, B.token);
    assert.ok(!res.ok && /contando/.test(JSON.stringify(res.d)), "dejó reservar en un nivel medido por conteo: " + JSON.stringify(res.d));
    // Línea de conteo
    assert.ok(!(await rpc("guardar_linea_camara", { p_camara_id: cam.id, p_linea: [[0.5, 0.1]], p_dentro: [0.8, 0.5] }, C.token)).ok, "aceptó una línea de 1 punto");
    assert.ok((await rpc("guardar_linea_camara", { p_camara_id: cam.id, p_linea: [[0.5, 0.1], [0.5, 0.9]], p_dentro: [0.8, 0.5] }, C.token)).ok);
    // El detector, con el token de la cámara, informa entradas y salidas
    const token = (await rpc("nuevo_token_camara", { p_camara_id: cam.id }, C.token)).d;
    const cfg = (await pedir("POST", "/rest/v1/rpc/config_camara", { cuerpo: { token_camara: token } })).d;
    assert.equal(cfg.camara.tipo, "acceso"); assert.deepEqual(cfg.camara.linea, [[0.5, 0.1], [0.5, 0.9]]);
    const r1 = await pedir("POST", "/rest/v1/rpc/reportar_conteo", { cuerpo: { token_camara: token, entradas: 5, salidas: 2 } });
    assert.ok(r1.ok, JSON.stringify(r1.d)); assert.equal(r1.d.ocupados, 3);
    const r2 = await pedir("POST", "/rest/v1/rpc/reportar_conteo", { cuerpo: { token_camara: token, entradas: 0, salidas: 9 } });
    assert.equal(r2.d.ocupados, 0, "el conteo bajó de 0");
    // Corrección manual, solo del admin y dentro de las plazas del nivel
    assert.ok(!(await rpc("ajustar_conteo", { p_nivel_id: nivel, p_ocupados: 10 }, A.token)).ok, "un conductor ajustó el conteo");
    assert.ok(!(await rpc("ajustar_conteo", { p_nivel_id: nivel, p_ocupados: 9999 }, C.token)).ok, "aceptó más autos que plazas");
    assert.ok((await rpc("ajustar_conteo", { p_nivel_id: nivel, p_ocupados: 12 }, C.token)).ok);
    assert.equal(await nv(), 12);
    const hist = await pedir("GET", `/rest/v1/eventos_conteo?nivel_id=eq.${nivel}&creado_en=gte.${inicio}&select=origen,ocupados&order=id`, { token: C.token });
    assert.deepEqual(hist.d.map((e) => e.origen), ["camara", "camara", "manual"]);
    // Una cámara de plazas no puede informar conteo
    const otra = (await pedir("POST", "/rest/v1/rpc/reportar_conteo", { cuerpo: { token_camara: "pkc_falso", entradas: 1, salidas: 0 } }));
    assert.ok(!otra.ok);
    // Al quitar la cámara de acceso, el nivel vuelve a medirse por plaza y se puede reservar
    assert.ok((await rpc("borrar_camara", { p_camara_id: cam.id }, C.token)).ok);
    assert.equal(await nv(), null);
    const ok = await rpc("crear_reserva", { p_plaza_id: plazaN2.id, p_minutos: 15 }, B.token);
    assert.ok(ok.ok, JSON.stringify(ok.d));
    await rpc("cancelar_reserva", { p_reserva_id: ok.d.id }, B.token);
  });

  console.log("\nLiquidación mensual");
  await prueba("la liquidación cuadra (cobrado − reembolsos − cargo Parkium = neto) y solo la ve el admin", async () => {
    // Los pagos los crea la función de Transbank; aquí se agregan dos a mano (uno aprobado y uno reembolsado)
    const mes = new Date().toISOString().slice(0, 7) + "-01";
    const antes = (await rpc("liquidacion_centro", { p_centro_id: "mall-curico", p_mes: mes }, C.token)).d;
    const sinPago = (await srv("GET", "/rest/v1/reservas?centro_id=eq.mall-curico&perfil_id=not.is.null&select=id,perfil_id&order=creada_en.desc&limit=2")).d;
    const marca = Date.now();
    const ins = await srv("POST", "/rest/v1/pagos", [
      { reserva_id: sinPago[0].id, perfil_id: sinPago[0].perfil_id, tipo: "adelanto", metodo: "webpay", monto: 1000, estado: "aprobado", buy_order: "liq-a-" + marca },
      { reserva_id: sinPago[1].id, perfil_id: sinPago[1].perfil_id, tipo: "adelanto", metodo: "webpay", monto: 1000, estado: "anulado", buy_order: "liq-b-" + marca },
    ]);
    assert.ok(ins.ok, JSON.stringify(ins.d));
    const l = await rpc("liquidacion_centro", { p_centro_id: "mall-curico", p_mes: mes }, C.token);
    await srv("DELETE", `/rest/v1/pagos?buy_order=in.(liq-a-${marca},liq-b-${marca})`);
    assert.ok(l.ok, JSON.stringify(l.d));
    const d = l.d;
    // Modelo 2.1: cada pago es solo el adelanto ($1.000, del recinto); Parkium descuenta $100 por la
    // reserva pagada que no se reembolsó (la reembolsada suma y resta el mismo mes)
    assert.equal(d.cobrado_transbank - antes.cobrado_transbank, 2000);
    assert.equal(d.cobrado - antes.cobrado, 2000);
    assert.equal(d.reembolsos - antes.reembolsos, 1000);
    assert.equal(d.cargo_parkium - antes.cargo_parkium, 100);
    assert.equal(d.mantencion, 150000);
    assert.equal(d.neto, d.cobrado - d.reembolsos - d.cargo_parkium);
    assert.equal(d.cobrado, d.cobrado_adelantos + d.cobrado_saldos);
    assert.equal(d.por_dia.reduce((a, x) => a + x.neto, 0), d.neto);
    assert.ok(d.detalle.every((p) => !("perfil_id" in p) && !("buy_order" in p)), "el detalle expone datos internos");
    assert.ok(!(await rpc("liquidacion_centro", { p_centro_id: "plaza-maule", p_mes: mes }, C.token)).ok, "Carla ve otro recinto");
    assert.ok(!(await rpc("liquidacion_centro", { p_centro_id: "mall-curico", p_mes: mes }, A.token)).ok, "Ana ve la liquidación");
  });

  console.log(`\n${pasadas} pruebas pasaron, ${fallidas} fallaron.`);
  process.exit(fallidas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
