/* ============================================================
   PARKIUM · pruebas de las reglas de reserva del modo demo
   Corren con node, sin dependencias externas:
       node --test app/tests/        (o  npm test  desde Parkium FEP)
   Cargan js/config.js, js/seed.js y js/store.js en un navegador
   simulado, con un reloj que se puede adelantar a voluntad.
   ============================================================ */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const APP = path.join(__dirname, "..");
const leer = (f) => fs.readFileSync(path.join(APP, f), "utf8");
const MIN = 60e3;

// Crea un "navegador" nuevo con localStorage vacío y el reloj en `inicio`
async function nuevoMotor(inicio = Date.UTC(2026, 9, 27, 15, 0)) {
  const mem = {};
  const ctx = {
    console, URLSearchParams, TextEncoder, crypto: globalThis.crypto,
    location: { hostname: "parkium.github.io", search: "", reload() {} },
    localStorage: {
      getItem: (k) => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: (k) => { delete mem[k]; },
    },
    setInterval: () => 0, clearInterval() {}, setTimeout, clearTimeout,   // sin simulador de cámaras
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ctx.__reloj = inicio;
  vm.runInContext("Date.now = () => globalThis.__reloj;", ctx);
  // Todas las plazas parten libres (sin el llenado al azar según la hora)
  mem["pk.sensores"] = JSON.stringify({ inicial: { e: "libre", t: inicio } });
  for (const f of ["js/config.js", "js/seed.js", "js/store.js"]) vm.runInContext(leer(f), ctx, { filename: f });
  const db = await ctx.Parkium.iniciar();
  return {
    db,
    adelantar(minutos) { ctx.__reloj += minutos * MIN; },
    plaza(centroId, n = 0) { return db.centro(centroId).niveles[0].plazas[n].id; },
  };
}

test("usa el modo demo cuando no hay Supabase configurado", async () => {
  const { db } = await nuevoMotor();
  assert.equal(db.modo, "demo");
  // 7 recintos con cámaras + 10 recintos reales "Próximamente" (sin plano ni cupos)
  const cs = await db.centros();
  assert.equal(cs.filter((c) => c.conectado).length, 7);
  assert.equal(cs.filter((c) => !c.conectado).length, 10);
  assert.ok(cs.filter((c) => !c.conectado).every((c) => !c.reservable && c.niveles.length === 0), "un recinto sin cámaras tiene plano o acepta reservas");
});

test("hay que tener cuenta para reservar", async () => {
  const { db, plaza } = await nuevoMotor();
  await assert.rejects(db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 }), /cuenta/);
});

test("límite: 3 reservas sin pagar en una hora bloquean la cuarta (igual que la base)", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.registrar({ nombre: "Fede", email: "fede@prueba.cl", pass: "123456" });
  for (let i = 0; i < 3; i++) {
    const r = await db.crearReserva({ centroId: "lider-curico", plazaId: plaza("lider-curico"), minutos: 15 });
    await db.cancelarReserva(r.id);
  }
  await assert.rejects(db.crearReserva({ centroId: "lider-curico", plazaId: plaza("lider-curico"), minutos: 15 }), /sin pagar/);
  const lim = await db.estadoLimites();
  assert.equal(lim.sin_pagar_hora, 3); assert.ok(lim.bloqueado_hasta);
});

test("eliminar la cuenta deja las reservas anónimas y borra al usuario", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.registrar({ nombre: "Juli", email: "juli@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "lider-curico", plazaId: plaza("lider-curico"), minutos: 15 });
  await assert.rejects(db.eliminarCuenta(), /reserva en curso/);
  await db.cancelarReserva(r.id);
  await db.eliminarCuenta();
  assert.equal(db.sesion(), null);
  await assert.rejects(db.entrar("juli@prueba.cl", "123456"), /incorrect/i);
  assert.equal((await db.reservasCentro("lider-curico")).find((x) => x.id === r.id).usuario, "");
});

test("reserva doble: otra persona no puede reservar la misma plaza", async () => {
  const { db, plaza } = await nuevoMotor();
  const p = plaza("mall-curico");
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 15 });
  assert.equal(r.estado, "pendiente_pago");
  assert.equal(db.estadoPlaza(p), "reservada");
  await db.registrar({ nombre: "Beto", email: "beto@prueba.cl", pass: "123456" });
  await assert.rejects(db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 15 }), /ocupar/);
  // Pero sí puede reservar otra plaza
  const otra = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico", 1), minutos: 15 });
  assert.equal(otra.usuario, "beto@prueba.cl");
});

test("una persona no puede tener dos reservas en curso", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await assert.rejects(db.crearReserva({ centroId: "plaza-maule", plazaId: plaza("plaza-maule"), minutos: 15 }), /reserva en curso/);
});

test("no se puede reservar una plaza que la cámara ve ocupada", async () => {
  const { db, plaza } = await nuevoMotor();
  const p = plaza("mall-curico");
  db.reportarCamara([{ plazaId: p, estado: "ocupada" }]);
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  await assert.rejects(db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 15 }), /ocupar/);
});

test("vencimiento: sin pagar en 10 minutos, la reserva se cancela", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  const p = plaza("mall-curico");
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  await db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 15 });
  adelantar(9.9);
  assert.equal((await db.misReservas())[0].estado, "pendiente_pago");
  adelantar(0.2);
  assert.equal((await db.misReservas())[0].estado, "cancelada");
  assert.equal(db.estadoPlaza(p), "libre");
});

test("vencimiento: si no llega a tiempo, la reserva expira, libera la plaza y no devuelve el adelanto", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  const p = plaza("mall-curico");
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 20 });
  adelantar(3);   // el tiempo para llegar corre desde que paga
  await db.confirmarPago(r.id, { metodo: "webpay", autorizacion: "123456" });
  adelantar(19.9);
  assert.equal((await db.misReservas())[0].estado, "confirmada");
  assert.equal(db.estadoPlaza(p), "reservada");
  adelantar(0.2);
  const [v] = await db.misReservas();
  assert.equal(v.estado, "expirada");
  assert.ok(!v.reembolso);
  assert.equal(db.estadoPlaza(p), "libre");
  await assert.rejects(db.cancelarReserva(r.id), /ya no se puede cancelar/);
});

test("la llegada detectada por la cámara activa la reserva", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  const p = plaza("mall-curico");
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: p, minutos: 15 });
  await db.confirmarPago(r.id, { metodo: "oneclick", autorizacion: "1" });
  adelantar(7);
  db.reportarCamara([{ plazaId: p, estado: "ocupada" }]);
  const [a] = await db.misReservas();
  assert.equal(a.estado, "activa");
  assert.equal(a.llegada, r.creada + 7 * MIN);
  assert.equal(db.estadoPlaza(p), "ocupada");
});

test("cobro final: minutos desde la llegada × tarifa, menos el adelanto", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  const c = (await db.centros()).find((x) => x.id === "mall-curico");   // $12/min, adelanto $1.000
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: c.id, plazaId: plaza(c.id), minutos: 15 });
  await db.confirmarPago(r.id, { metodo: "webpay", autorizacion: "1" });
  await db.marcarLlegada(r.id);
  adelantar(125 + 10 / 60);                       // 125 min y 10 s → se cobran 126 min
  const f = await db.finalizarReserva(r.id);
  assert.equal(f.estado, "finalizada");
  assert.equal(f.minutos, 126);
  assert.equal(f.total, 126 * c.tarifa_min);      // $1.512
  assert.equal(f.saldo, 126 * c.tarifa_min - c.adelanto);   // $512 por pagar al salir
  assert.equal(db.estadoPlaza(r.plaza_id), "libre");
});

test("cobro final: si el consumo es menor que el adelanto, no queda saldo", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await db.confirmarPago(r.id, { metodo: "webpay", autorizacion: "1" });
  await db.marcarLlegada(r.id);
  adelantar(30);                                   // 30 × $12 = $360 < $1.000
  const f = await db.finalizarReserva(r.id);
  assert.equal(f.total, 360);
  assert.equal(f.saldo, 0);
});

test("reembolso: cancelar dentro de los primeros 5 minutos devuelve lo pagado", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await db.confirmarPago(r.id, { metodo: "webpay", autorizacion: "1" });
  adelantar(4.9);
  const c = await db.cancelarReserva(r.id);
  assert.equal(c.estado, "cancelada");
  assert.equal(c.reembolso, true);
  assert.equal(db.estadoPlaza(r.plaza_id), "libre");
});

test("reembolso: cancelar después de 5 minutos NO devuelve lo pagado", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await db.confirmarPago(r.id, { metodo: "webpay", autorizacion: "1" });
  adelantar(5.1);
  const c = await db.cancelarReserva(r.id);
  assert.equal(c.reembolso, false);
});

test("cancelar antes de pagar no genera reembolso (no hubo cobro)", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  const c = await db.cancelarReserva(r.id);
  assert.equal(c.reembolso, false);
});

test("una persona no puede cancelar ni terminar la reserva de otra", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  const r = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await db.registrar({ nombre: "Beto", email: "beto@prueba.cl", pass: "123456" });
  await assert.rejects(db.cancelarReserva(r.id), /no encontrada/);
  await assert.rejects(db.finalizarReserva(r.id), /no encontrada/);
});

test("el recinto que no acepta reservas las rechaza", async () => {
  const { db, plaza } = await nuevoMotor();
  await db.guardarCentro("lider-curico", { reservable: false });
  await db.registrar({ nombre: "Ana", email: "ana@prueba.cl", pass: "123456" });
  await assert.rejects(db.crearReserva({ centroId: "lider-curico", plazaId: plaza("lider-curico"), minutos: 15 }), /no acepta reservas/);
});

test("alertas en la demo: estadía larga y ocupación sobre el umbral; se pueden marcar revisadas", async () => {
  const { db, plaza, adelantar } = await nuevoMotor();
  const pid = plaza("mall-curico");
  db.cambiarManual(pid, "ocupada");
  adelantar(7 * 60);
  assert.ok(!(await db.alertas("mall-curico")).some((a) => a.tipo === "estadia"), "avisó antes de las 8 horas");
  adelantar(2 * 60);
  const est = (await db.alertas("mall-curico")).find((a) => a.tipo === "estadia");
  assert.ok(est, "no avisó del auto que lleva 9 horas");
  assert.match(est.mensaje, /9 h en la plaza/);
  await db.marcarAlertaRevisada("mall-curico", est.id);
  assert.ok((await db.alertas("mall-curico")).find((a) => a.id === est.id).revisada);
  // Umbral de ocupación: con 1 plaza ocupada no avisa al 90 %; con el umbral en 0 sí
  assert.ok(!(await db.alertas("mall-curico")).some((a) => a.tipo === "ocupacion"));
  await db.guardarCentro("mall-curico", { alertas_config: { ocupacion: 0, sin_senal_min: 10, horas_max: 8 } });
  assert.ok((await db.alertas("mall-curico")).some((a) => a.tipo === "ocupacion"));
  // Al salir el auto, la alerta de estadía desaparece
  db.cambiarManual(pid, "libre");
  assert.ok(!(await db.alertas("mall-curico")).some((a) => a.tipo === "estadia"));
});

// Guía dentro del estacionamiento: el camino solo pasa por pasillos, entradas y rampas
test("guía: llega a cualquier plaza de los 7 recintos sin atravesar otras plazas", async () => {
  const ctx = { console }; ctx.window = ctx; vm.createContext(ctx);
  for (const f of ["js/seed.js", "js/guia.js"]) vm.runInContext(leer(f), ctx, { filename: f });
  const dentro = (x, y, r, m = 1.01) => x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m;
  let revisadas = 0;
  for (const c of ctx.PARKIUM_SEED.centros().filter((c) => c.niveles.length)) {
    for (const nv of c.niveles) {
      for (const p of nv.plazas.filter((_, i) => i % 7 === 0)) {
        for (const peaton of [false, true]) {
          const g = ctx.GuiaParkium.paraPlaza(c, p.id, { peaton });
          assert.ok(g && g.tramos.length >= 1, `${c.id} ${p.codigo}: sin camino`);
          assert.match(g.pasos[g.pasos.length - 1], new RegExp(`Tu plaza ${p.codigo} queda a la (derecha|izquierda)`));
          if (!peaton && nv.orden > Math.min(...c.niveles.map((n) => n.orden))) assert.equal(g.tramos.length, 2, `${c.id} ${p.codigo}: no pasa por la rampa`);
          for (const t of g.tramos) {
            const n = c.niveles.find((x) => x.id === t.nivelId);
            const zonas = n.elementos.filter((e) => ["pasillo", "entrada", "salida", "rampa", "ascensor", "escalera"].includes(e.tipo));
            for (let k = 0; k < t.puntos.length - 1; k++) {
              const [x0, y0] = t.puntos[k], [x1, y1] = t.puntos[k + 1];
              for (let f = 0; f <= 1; f += 0.1) {
                const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f;
                assert.ok(zonas.some((r) => dentro(x, y, r)), `${c.id} ${n.nombre} ${p.codigo}: el camino sale del pasillo en (${x.toFixed(1)}, ${y.toFixed(1)})`);
              }
            }
          }
          revisadas++;
        }
      }
    }
  }
  assert.ok(revisadas > 100);
});

test("liquidación mensual en la demo (modelo 2.1): el conductor no paga servicio y Parkium descuenta $100 por reserva pagada", async () => {
  const inicio = new Date(2026, 9, 10, 12, 0).getTime();
  const { db, plaza, adelantar } = await nuevoMotor(inicio);
  await db.registrar({ nombre: "Lia", email: "lia@prueba.cl", pass: "123456" });
  // 1) Reserva pagada, usada 3 horas y terminada: adelanto + saldo
  const r1 = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico"), minutos: 15 });
  await db.confirmarPago(r1.id, { metodo: "webpay", autorizacion: "A1" });
  db.cambiarManual(r1.plaza_id, "ocupada");
  adelantar(180);
  const fin = await db.finalizarReserva(r1.id);
  assert.ok(fin.saldo > 0);
  assert.equal(r1.cargo_servicio, 0);      // el conductor no le paga a Parkium
  assert.equal(r1.cargo_recinto, 100);     // lo paga el recinto
  // 2) Reserva pagada y cancelada al minuto: se devuelve el adelanto y no hay cargo para el recinto
  const r2 = await db.crearReserva({ centroId: "mall-curico", plazaId: plaza("mall-curico", 5), minutos: 15 });
  await db.confirmarPago(r2.id, { metodo: "webpay", autorizacion: "A2" });
  adelantar(1);
  await db.cancelarReserva(r2.id);
  const l = await db.liquidacion("mall-curico", "2026-10");
  const ticket = r1.adelanto + fin.saldo;
  assert.equal(l.cobrado, ticket + r2.adelanto);
  assert.equal(l.cobrado_saldos, fin.saldo);
  assert.equal(l.reembolsos, r2.adelanto);
  assert.equal(l.reservas_cobradas, 2);
  assert.equal(l.cargo_servicio, 0);
  assert.equal(l.cobrado_transbank, ticket + r2.adelanto);   // solo adelantos y saldos
  assert.equal(l.cargo_parkium, 100);                         // la reembolsada no cuenta
  assert.equal(l.mantencion, 150000);
  assert.equal(l.neto, l.cobrado - l.reembolsos - l.cargo_parkium);
  assert.equal(l.por_dia.reduce((a, d) => a + d.neto, 0), l.neto);
  assert.equal(l.detalle.length, 3);
  assert.equal((await db.liquidacion("mall-curico", "2026-09")).cobrado, 0);
});
