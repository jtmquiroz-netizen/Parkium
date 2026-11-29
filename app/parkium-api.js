/* ============================================================
   PARKIUM · parkium-api.js
   Capa de datos: autenticación, recintos, plazas, reservas y tiempo real.
   Usa el objeto global  ParkiumAPI  desde la app.

   La misma API funciona sobre dos motores (ver js/store.js):
   · Supabase: si js/config.js tiene URL y llave del ambiente
     (local en localhost, producción en GitHub Pages). Motor en
     js/store-supabase.js; las reglas corren en el servidor.
   · Demo: recintos del Maule con plano exacto por nivel, cámaras
     simuladas, cuentas y reservas guardadas en este navegador.
     Es el respaldo automático si Supabase no responde.
   Necesita js/config.js, js/seed.js, js/store.js, js/store-supabase.js
   y js/pagos.js cargados antes.
   ============================================================ */

// true si config.js trae URL y llave; el motor real se decide al iniciar
const USAR_SUPABASE = PARKIUM_CONFIG.MODO === "supabase";

/* ============================================================
   API sobre el motor (misma interfaz en demo y en Supabase)
   ============================================================ */
function crearApi() {
  const m = () => Parkium.db;
  const listo = Parkium.iniciar();
  const aRecinto = (c) => ({ ...c, comuna: c.ciudad, tarifa_hora: c.tarifa_min * 60, activo: true });

  return {
    // "demo" o "supabase" según el motor que quedó funcionando
    get modo() { return Parkium.db ? Parkium.db.modo : (USAR_SUPABASE ? "supabase" : "demo"); },
    listo,
    // Compatibilidad con el código original: removeChannel(canal) apaga la suscripción
    db: { removeChannel(canal) { if (typeof canal === "function") canal(); } },

    /* ---------------- AUTENTICACIÓN ---------------- */
    async registrar(email, password, nombre, extra = {}) { await listo; return m().registrar({ nombre, email, pass: password, ...extra }); },
    async login(email, password) { await listo; return m().entrar(email, password); },
    async logout() { await listo; return m().salir(); },
    async usuarioActual() { await listo; return m().sesion(); },
    async miPerfil() {
      await listo;
      const s = m().sesion();
      if (!s) throw new Error("No hay sesión iniciada.");
      return { ...s, telefono: s.telefono || "", patente: s.patente || "", vehiculo: s.vehiculo || "Auto", preferencias: s.preferencias || {} };
    },
    async actualizarPerfil(datos) { await listo; return m().actualizarPerfil(datos); },
    async subirFoto(archivo) { await listo; return m().subirFoto(archivo); },
    async recuperarClave(email) { await listo; return m().recuperarClave(email); },
    async cambiarClave(nueva) { await listo; return m().cambiarClave(nueva); },
    async estadoLimites() { await listo; return m().estadoLimites(); },
    async misDatos() { await listo; return m().misDatos(); },
    async aceptarPrivacidad(v) { await listo; return m().aceptarPrivacidad(v); },
    async eliminarCuenta() { await listo; return m().eliminarCuenta(); },
    async guardarPreferencias(p) { await listo; return m().guardarPreferencias(p); },

    /* ---------------- CENTROS Y PLAZAS ---------------- */
    async getCentros() { await listo; return (await m().centros()).map(aRecinto); },
    async getPlazas(centroId) {
      await listo;
      const c = m().centro(centroId);
      return c.niveles.flatMap((n) => n.plazas.map((p) => ({
        id: p.id, codigo: p.codigo, tipo: p.tipo, nivel_id: n.id, nivel: n.nombre, centro_id: centroId, estado: m().estadoPlaza(p.id),
      })));
    },
    async getResumen(centroId) { await listo; return this.resumenAhora(centroId); },
    // Versión inmediata (sin esperar) para pintar en vivo
    resumenAhora(centroId) {
      const r = m().resumen(centroId);
      return { ...r, disponibles: r.libre, pct_ocupacion: r.total ? Math.round(((r.ocupada + r.reservada) / r.total) * 100) : 0 };
    },
    estadoPlaza(plazaId) { return m().estadoPlaza(plazaId); },
    ultimaLectura(plazaId) { return m().sensorDesde(plazaId); },

    /* ---------------- RESERVAS ---------------- */
    async crearReserva(plazaId, centroId, vehiculoId = null, minutosParaLlegar = 15) {
      await listo;
      return m().crearReserva({ centroId, plazaId, minutos: minutosParaLlegar });
    },
    async confirmarPago(reservaId, pago) { await listo; return m().confirmarPago(reservaId, pago); },
    async misReservas() { await listo; return m().misReservas(); },
    async marcarLlegada(reservaId) { await listo; return m().marcarLlegada(reservaId); },
    async finalizarReserva(reservaId) { await listo; return m().finalizarReserva(reservaId); },
    async cancelarReserva(reservaId) { await listo; return m().cancelarReserva(reservaId); },

    /* ---------------- MEDIOS DE PAGO (Oneclick) ---------------- */
    async tarjetas() { await listo; return m().tarjetas(); },
    async guardarTarjeta(t) { await listo; return m().guardarTarjeta(t); },
    async quitarTarjeta(id) { await listo; return m().quitarTarjeta(id); },

    /* ---------------- TIEMPO REAL ---------------- */
    // Ejecuta onCambio(idsPlazas) cada vez que cambia una plaza o reserva del centro.
    suscribirDisponibilidad(centroId, onCambio) {
      let off = null, vivo = true;
      listo.then(() => { if (vivo) off = m().on("plazas", (cid, ids) => { if (!cid || cid === centroId) onCambio(ids); }); });
      return () => { vivo = false; off && off(); };
    },
    // Cambios de cualquier recinto: onCambio(centroId, idsPlazas)
    suscribirTodo(onCambio) {
      let off = null;
      listo.then(() => { off = m().on("plazas", onCambio); });
      return () => off && off();
    },
    alCambiarReservas(fn) { listo.then(() => m().on("reservas", fn)); },
    reiniciarDemo() { m().reiniciarDemo(); },
  };
}

const ParkiumAPI = crearApi();
