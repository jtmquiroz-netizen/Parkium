/* ============================================================
   PARKIUM · store.js
   Capa de datos única para la app, la pantalla de entrada y el panel.
   Dos motores con la misma interfaz:
     · Demo: datos simulados en este navegador, sincronizados entre
       pestañas (BroadcastChannel) y con un simulador de cámaras.
     · Supabase: ver store-supabase.js.
   Estado visible de una plaza:
     ocupada   → la cámara ve un vehículo
     reservada → hay una reserva vigente y la cámara no ve vehículo
     libre     → todo lo demás
   ============================================================ */
(function () {
  const CFG = window.PARKIUM_CONFIG;

  /* ---------- utilidades ---------- */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem("pk." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("pk." + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem("pk." + k); } catch {} },
  };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const ahora = () => Date.now();
  const VIGENTES = ["pendiente_pago", "confirmada"];

  // Cámaras de un recinto en la demo: las editadas en el panel o, si no hay, una por nivel (seed)
  function camarasDe(c) {
    return LS.get("camaras." + c.id, null) || PARKIUM_SEED.camaras(c).map((cam) => ({ activa: true, plazas: [], descripcion: "", ubicacion: null, ...cam }));
  }

  function Emisor() {
    const h = {};
    return {
      on(ev, fn) { (h[ev] = h[ev] || []).push(fn); return () => { h[ev] = h[ev].filter((f) => f !== fn); }; },
      emit(ev, ...a) { (h[ev] || []).forEach((f) => { try { f(...a); } catch (e) { console.error(e); } }); },
    };
  }

  async function hash(txt) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /* ---------- curva de ocupación (simulación) ---------- */
  const CURVA = [[0, .08], [7, .1], [9, .35], [11, .55], [13, .88], [15, .66], [18, .92], [20, .7], [22, .3], [24, .08]];
  const CURVA_CAMPUS = [[0, .03], [7, .1], [9, .8], [12, .94], [15, .85], [18, .5], [21, .15], [24, .03]];
  // En modo demo se puede fijar la hora («hora de la demo») para presentar
  // a cualquier hora con los recintos abiertos y con movimiento.
  function ahoraDemo() {
    const h = (window.PARKIUM_CONFIG || {}).MODO === "demo" ? LS.get("horaDemo", null) : null;
    if (!h) return new Date();
    const [hh, mm] = h.hm.split(":").map(Number);
    const d = new Date(h.desde); d.setHours(hh, mm, 0, 0);
    return new Date(d.getTime() + (Date.now() - h.desde));
  }
  function ocupacionObjetivo(centro, fecha = ahoraDemo()) {
    const h = fecha.getHours() + fecha.getMinutes() / 60;
    const c = centro.tipo === "campus" ? CURVA_CAMPUS : CURVA;
    let v = c[0][1];
    for (let i = 0; i < c.length - 1; i++) {
      const [h0, v0] = c[i], [h1, v1] = c[i + 1];
      if (h >= h0 && h <= h1) { v = v0 + (v1 - v0) * ((h - h0) / (h1 - h0)); break; }
    }
    const factor = { "sodimac-curico": 1.12, "portal-centro": 1.06, "plaza-linares": .82 }[centro.id] || 1;
    return Math.min(.99, v * factor);
  }

  /* ============================================================
     MOTOR DEMO
     ============================================================ */
  function MotorDemo() {
    const bus = Emisor();
    const tabId = uid();
    const canal = "BroadcastChannel" in window ? new BroadcastChannel("parkium") : null;
    let centros = [], sensores = {}, reservas = [], eventos = [], latidos = {};

    function cargar() {
      centros = LS.get("centros", null) || PARKIUM_SEED.centros();
      sensores = LS.get("sensores", {});
      reservas = LS.get("reservas", []);
      eventos = LS.get("eventos", []);
      latidos = LS.get("latidos", {});
    }
    function guardar(qué, detalle) {
      if (qué.includes("centros")) LS.set("centros", centros);
      if (qué.includes("sensores")) LS.set("sensores", sensores);
      if (qué.includes("reservas")) LS.set("reservas", reservas);
      if (qué.includes("eventos")) LS.set("eventos", eventos.slice(-300));
      if (qué.includes("latidos")) LS.set("latidos", latidos);
      canal && canal.postMessage({ de: tabId, qué, detalle });
    }
    canal && (canal.onmessage = (m) => {
      if (m.data.de === tabId) return;
      cargar();
      const { qué, detalle } = m.data;
      if (qué.includes("centros")) bus.emit("centros");
      if (qué.includes("sensores") || qué.includes("reservas")) bus.emit("plazas", detalle && detalle.centroId, detalle && detalle.cambios);
      if (qué.includes("reservas")) bus.emit("reservas");
      if (qué.includes("sesion")) bus.emit("sesion");
    });

    cargar();
    // Primera vez: llenar los recintos según la hora del día
    if (!Object.keys(sensores).length) {
      centros.forEach((c) => {
        const obj = ocupacionObjetivo(c);
        c.niveles.forEach((n) => n.plazas.forEach((p) => {
          sensores[p.id] = { e: Math.random() < obj ? "ocupada" : "libre", t: ahora() - Math.random() * 3600e3 };
        }));
      });
      guardar(["sensores"]);
    }

    const centro = (id) => centros.find((c) => c.id === id);
    const reservaVigente = (plazaId) => reservas.find((r) => r.plaza_id === plazaId && VIGENTES.includes(r.estado) && r.expira > ahora());

    function estadoPlaza(plazaId) {
      const s = sensores[plazaId];
      if (s && s.e === "ocupada") return "ocupada";
      if (reservaVigente(plazaId)) return "reservada";
      return "libre";
    }

    function sincronizarConteo(c) {
      const conAcceso = new Set(camarasDe(c).filter((k) => k.tipo === "acceso" && k.activa !== false).map((k) => k.nivel_id));
      c.niveles.forEach((n) => {
        if (conAcceso.has(n.id)) { if (n.conteo_ocupados == null) { n.conteo_ocupados = 0; n.conteo_en = ahora(); } }
        else { n.conteo_ocupados = null; n.conteo_en = null; }
      });
      guardar(["centros"]); bus.emit("centros"); bus.emit("plazas", c.id, []);
    }

    function resumen(centroId) {
      const c = centro(centroId);
      const r = { total: 0, libre: 0, ocupada: 0, reservada: 0, niveles: {} };
      if (!c) return r;
      c.niveles.forEach((n) => {
        const rn = { total: 0, libre: 0, ocupada: 0, reservada: 0 };
        n.plazas.forEach((p) => { const e = estadoPlaza(p.id); rn.total++; rn[e]++; });
        // Nivel medido por conteo en su acceso: se sabe cuántos autos hay, no en qué plaza
        if (n.conteo_ocupados != null) {
          rn.ocupada = Math.min(rn.total, n.conteo_ocupados); rn.reservada = 0; rn.libre = rn.total - rn.ocupada; rn.conteo = true;
        }
        r.niveles[n.id] = rn;
        ["total", "libre", "ocupada", "reservada"].forEach((k) => (r[k] += rn[k]));
      });
      return r;
    }

    /* --- sensores (cámaras o simulador) --- */
    function setSensor(plazaId, e, origen = "camara") {
      const prev = sensores[plazaId] && sensores[plazaId].e;
      if (prev === e) return false;
      sensores[plazaId] = { e, t: ahora() };
      const c = centros.find((cc) => cc.niveles.some((n) => n.plazas.some((p) => p.id === plazaId)));
      eventos.push({ id: uid(), plaza_id: plazaId, centro_id: c && c.id, estado: e, origen, t: ahora() });
      // Llegada detectada por cámara: la reserva confirmada pasa a activa
      const r = e === "ocupada" && reservas.find((x) => x.plaza_id === plazaId && x.estado === "confirmada");
      if (r) { r.estado = "activa"; r.llegada = ahora(); }
      return c && c.id;
    }
    function aplicarCambios(cambios, origen) {
      const porCentro = {};
      cambios.forEach(({ plazaId, estado }) => {
        const cid = setSensor(plazaId, estado, origen);
        if (cid) (porCentro[cid] = porCentro[cid] || []).push(plazaId);
      });
      Object.entries(porCentro).forEach(([centroId, ids]) => {
        guardar(["sensores", "eventos", "reservas"], { centroId, cambios: ids });
        bus.emit("plazas", centroId, ids);
      });
      if (Object.keys(porCentro).length) bus.emit("reservas");
    }

    /* --- simulador de cámaras (una sola pestaña lo ejecuta) --- */
    let simTimer = null;
    function simActivo() { return LS.get("sim", true); }
    function tickSim() {
      const lider = LS.get("simLider", null);
      if (lider && lider.id !== tabId && ahora() - lider.t < 6000) return;
      LS.set("simLider", { id: tabId, t: ahora() });
      vencerReservas();
      if (!simActivo()) return;
      const cambios = [];
      const elegidos = centros.slice().sort(() => Math.random() - .5).slice(0, 2);
      elegidos.forEach((c) => {
        const todas = c.niveles.filter((n) => !nivelEsReal(n.id)).flatMap((n) => n.plazas);
        if (!todas.length) return;
        const occ = todas.filter((p) => sensores[p.id] && sensores[p.id].e === "ocupada").length / todas.length;
        const obj = ocupacionObjetivo(c) + (Math.random() - .5) * .06;
        const k = 1 + Math.floor(Math.random() * 2);
        for (let i = 0; i < k; i++) {
          if (occ < obj) {
            const libres = todas.filter((p) => estadoPlaza(p.id) === "libre");
            const p = libres[Math.floor(Math.random() * libres.length)];
            if (p) cambios.push({ plazaId: p.id, estado: "ocupada" });
          } else {
            const ocupadas = todas.filter((p) => sensores[p.id] && sensores[p.id].e === "ocupada"
              && !reservas.some((r) => r.plaza_id === p.id && r.estado === "activa"));
            const p = ocupadas[Math.floor(Math.random() * ocupadas.length)];
            if (p) cambios.push({ plazaId: p.id, estado: "libre" });
          }
        }
        c.niveles.forEach((n) => { if (!nivelEsReal(n.id)) latidos[n.id] = ahora(); });
      });
      if (cambios.length) aplicarCambios(cambios, "camara");
      LS.set("latidos", latidos);
    }
    // Límites contra el abuso (las mismas reglas que la base): 6 por día, pausa de 1 h tras
    // 3 sin pagar en una hora, y 7 días de bloqueo tras 3 no-show en 30 días
    function limitesDe(email) {
      const mias = reservas.filter((r) => r.usuario === email), t = ahora();
      const ini = new Date(t); ini.setHours(0, 0, 0, 0);
      const hoy = mias.filter((r) => r.creada >= ini.getTime()).length;
      const sinPagar = mias.filter((r) => r.estado === "cancelada" && !r.pagada && r.creada > t - 36e5);
      const ns = mias.filter((r) => r.estado === "expirada" && r.pagada && r.expira > t - 30 * 864e5);
      let hasta = null, motivo = null;
      const ultimoNs = Math.max(0, ...ns.map((r) => r.expira));
      if (ns.length >= 3 && ultimoNs + 7 * 864e5 > t) { hasta = ultimoNs + 7 * 864e5; motivo = "No llegaste a 3 reservas pagadas en los últimos 30 días."; }
      else if (sinPagar.length >= 3) { hasta = Math.max(...sinPagar.map((r) => r.creada)) + 36e5; motivo = "Dejaste 3 reservas sin pagar en la última hora."; }
      else if (hoy >= 6) { hasta = ini.getTime() + 864e5; motivo = "Llegaste al máximo de 6 reservas por día."; }
      return { reservas_hoy: hoy, max_dia: 6, sin_pagar_hora: sinPagar.length, no_show_30d: ns.length, bloqueado_hasta: hasta, motivo };
    }
    function vencerReservas() {
      let cambio = false;
      reservas.forEach((r) => {
        if (VIGENTES.includes(r.estado) && r.expira <= ahora()) {
          r.estado = r.estado === "pendiente_pago" ? "cancelada" : "expirada";
          cambio = true;
        }
      });
      if (cambio) { guardar(["reservas"]); bus.emit("reservas"); bus.emit("plazas"); }
    }
    simTimer = setInterval(tickSim, 2600);

    /* --- detector real (ParkiumVision) vía puente local --- */
    // detector/puente.py publica los cambios por Server-Sent Events.
    // Los niveles que cubre una cámara real dejan de simularse.
    let fuente = null;
    const det = { conectado: false, url: null, ultimo: null, centro: null, nivel: null, zonas: 0, error: null };
    const nivelesReales = {};   // nivelId → último latido del detector
    function idPlaza(centroId, nivel, codigo) {
      if (String(codigo).startsWith(centroId + "-")) return codigo;
      // 'A-05' → 'A5' (mismo formato que el plano)
      const m = /^\s*([A-Za-z]+)\s*-?\s*0*(\d+)\s*$/.exec(String(codigo));
      const cod = m ? m[1].toUpperCase() + parseInt(m[2], 10) : String(codigo).trim().toUpperCase();
      return `${centroId}-${String(nivel).toLowerCase()}-${cod}`;
    }
    function conectarDetector(url) {
      desconectarDetector(true);
      det.url = url; det.error = null;
      LS.set("detector", { activo: true, url });
      try { fuente = new EventSource(url.replace(/\/$/, "") + "/eventos"); }
      catch (e) { det.error = e.message; bus.emit("detector", det); return; }
      fuente.onopen = () => { det.conectado = true; det.error = null; bus.emit("detector", det); };
      fuente.onerror = () => { det.conectado = false; det.error = "No hay respuesta del puente en " + url; bus.emit("detector", det); };
      fuente.onmessage = (m) => {
        let d; try { d = JSON.parse(m.data); } catch { return; }
        if (!d.centro_id || !d.nivel) return;
        det.ultimo = Date.now(); det.centro = d.centro_id; det.nivel = d.nivel;
        if (typeof d.zonas === "number") det.zonas = d.zonas;
        const nivelId = `${d.centro_id}-${String(d.nivel).toLowerCase()}`;
        nivelesReales[nivelId] = Date.now(); latidos[nivelId] = Date.now();
        if (Array.isArray(d.cambios) && d.cambios.length) {
          const validos = d.cambios.map((c) => ({ plazaId: idPlaza(d.centro_id, d.nivel, c.plaza || c.plaza_id), estado: c.estado === "ocupada" || c.estado === "ocupado" ? "ocupada" : "libre" }))
            .filter((c) => sensores[c.plazaId] !== undefined);
          if (validos.length) aplicarCambios(validos, "detector");
        }
        bus.emit("detector", det);
      };
    }
    function desconectarDetector(silencioso) {
      if (fuente) { fuente.close(); fuente = null; }
      det.conectado = false;
      if (!silencioso) { LS.set("detector", { activo: false, url: det.url }); bus.emit("detector", det); }
    }
    const nivelEsReal = (nivelId) => nivelesReales[nivelId] && Date.now() - nivelesReales[nivelId] < 30000;
    const cfgDet = LS.get("detector", null);
    if (cfgDet && cfgDet.activo && cfgDet.url && "EventSource" in window) conectarDetector(cfgDet.url);

    /* --- sesión y cuentas (solo en este navegador) --- */
    // Cuenta de conductor fija para presentar la demo en cualquier navegador (los datos de
    // acceso están en «Cómo ingresar a Parkium»). Aquí solo va el hash de la contraseña.
    const CUENTA_DEMO = { nombre: "Conductor Demo", email: "demo.conductor@parkium.cl",
      hash: "708442b3d1a4f61181e8ce91e3be40a0bbf25f54ea3185c656b9f530d74d8d48",
      patente: "", vehiculo: "Auto", rol: "conductor", rut: "111111111", num_documento: "100000001", telefono: "",
      completo: true, preferencias: {}, consentimiento_version: "", consentimiento_en: null };
    const usuarios = () => {
      const us = LS.get("usuarios", []);
      return us.some((u) => u.email === CUENTA_DEMO.email) ? us : [...us, { ...CUENTA_DEMO }];
    };
    function sesion() { return LS.get("sesion", null); }
    function setSesion(u) {
      if (u) LS.set("sesion", u); else LS.del("sesion");
      canal && canal.postMessage({ de: tabId, qué: ["sesion"] });
      bus.emit("sesion");
    }

    function miReserva(id) {
      const s = sesion();
      const r = reservas.find((x) => x.id === id);
      if (!r || !s || r.usuario !== s.email) throw new Error("Reserva no encontrada");
      return r;
    }

    return {
      modo: "demo",
      on: bus.on,
      // En la demo todo ocurre en este navegador: siempre está al día
      conexion: () => ({ estado: "en_vivo", sincronizado: Date.now() }),
      async actualizar() {},
      enfocar() {},           // en la demo todo está en este navegador
      foco: () => null,
      async centros() { return centros; },
      centro,
      estadoPlaza,
      resumen,
      ocupacionObjetivo,
      sensorDesde(plazaId) { return sensores[plazaId] && sensores[plazaId].t; },

      /* cuentas */
      sesion,
      async registrar({ nombre, email, pass, rut = "", num_documento = "", telefono = "", privacidad_version = "" }) {
        email = email.trim().toLowerCase();
        const us = usuarios();
        if (us.some((u) => u.email === email)) throw new Error("Ese correo ya tiene una cuenta. Inicia sesión.");
        const u = { nombre: nombre.trim(), email, hash: await hash(email + ":" + pass), patente: "", vehiculo: "Auto", rol: "conductor",
                    rut, num_documento, telefono, completo: !!(rut && num_documento), preferencias: {},
                    consentimiento_version: privacidad_version, consentimiento_en: privacidad_version ? ahora() : null };
        LS.set("usuarios", [...us, u]);
        const { hash: _h, ...pub } = u;
        setSesion(pub);
        return pub;
      },
      async entrar(email, pass) {
        email = email.trim().toLowerCase();
        const u = usuarios().find((x) => x.email === email);
        if (!u || u.hash !== await hash(email + ":" + pass)) throw new Error("Correo o contraseña incorrectos.");
        const { hash: _h, ...pub } = u;
        setSesion(pub);
        return pub;
      },
      async entrarAdminDemo(centroId) {
        setSesion({ nombre: "Administración " + (centro(centroId) || {}).nombre, email: "admin@" + centroId + ".demo", rol: "admin", centros: [centroId] });
      },
      async salir() { setSesion(null); },
      async actualizarPerfil(datos) {
        const s = sesion(); if (!s) throw new Error("Inicia sesión");
        const nuevo = { ...s, ...datos };
        nuevo.completo = !!(nuevo.rut && nuevo.num_documento);
        const us = usuarios().map((u) => (u.email === s.email ? { ...u, ...datos, completo: nuevo.completo } : u));
        LS.set("usuarios", us);
        setSesion(nuevo);
      },
      async recuperarClave() { throw new Error("En el modo demo no se envían correos. Crea otra cuenta o entra con la que ya tienes."); },
      async cambiarClave(nueva) {
        const s = sesion(); if (!s) throw new Error("Inicia sesión");
        if (String(nueva).length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
        const h = await hash(s.email + ":" + nueva);
        LS.set("usuarios", usuarios().map((u) => (u.email === s.email ? { ...u, hash: h } : u)));
      },
      async estadoLimites() { const s = sesion(); vencerReservas(); return s ? limitesDe(s.email) : null; },
      async misDatos() {
        const s = sesion(); if (!s) throw new Error("Inicia sesión");
        return { generado_en: new Date().toISOString(), perfil: s, reservas: reservas.filter((r) => r.usuario === s.email), tarjetas: LS.get("tarjetas." + s.email, []), modo: "demo" };
      },
      async aceptarPrivacidad(version) { await this.actualizarPerfil({ consentimiento_version: version, consentimiento_en: ahora() }); },
      async eliminarCuenta() {
        const s = sesion(); if (!s) throw new Error("Inicia sesión");
        vencerReservas();
        if (reservas.some((r) => r.usuario === s.email && [...VIGENTES, "activa"].includes(r.estado)))
          throw new Error("Tienes una reserva en curso. Termínala o cancélala antes de eliminar tu cuenta.");
        reservas.forEach((r) => { if (r.usuario === s.email) r.usuario = ""; });   // historial anónimo
        guardar(["reservas"]);
        LS.set("usuarios", usuarios().filter((u) => u.email !== s.email));
        LS.del("tarjetas." + s.email);
        LS.del("sesion"); bus.emit("sesion");
      },
      // En la demo todo queda en este navegador (es una demostración, no hay base)
      async subirFoto(archivo) {
        const url = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(archivo); });
        await this.actualizarPerfil({ foto_url: url });
        return url;
      },
      async guardarPreferencias(cambios) {
        const s = sesion(); if (!s) return;
        await this.actualizarPerfil({ preferencias: { ...(s.preferencias || {}), ...cambios } });
      },

      /* medios de pago Oneclick (inscripción simulada) */
      async tarjetas() { const s = sesion(); return s ? LS.get("tarjetas." + s.email, []) : []; },
      async guardarTarjeta(t) {
        const s = sesion(); const k = "tarjetas." + s.email;
        LS.set(k, [...LS.get(k, []).filter((x) => x.id !== t.id), t]);
      },
      async quitarTarjeta(id) { const s = sesion(); const k = "tarjetas." + s.email; LS.set(k, LS.get(k, []).filter((x) => x.id !== id)); },

      /* reservas */
      async misReservas() {
        const s = sesion(); if (!s) return [];
        vencerReservas();
        return reservas.filter((r) => r.usuario === s.email).sort((a, b) => b.creada - a.creada);
      },
      async reservasCentro(centroId) { return reservas.filter((r) => r.centro_id === centroId).sort((a, b) => b.creada - a.creada); },
      async crearReserva({ centroId, plazaId, minutos }) {
        const s = sesion();
        if (!s) throw new Error("Necesitas una cuenta para reservar.");
        vencerReservas();
        const c = centro(centroId);
        if (!c || !c.reservable) throw new Error("Este recinto no acepta reservas.");
        if (reservas.some((r) => r.usuario === s.email && [...VIGENTES, "activa"].includes(r.estado) && (r.estado === "activa" || r.expira > ahora())))
          throw new Error("Ya tienes una reserva en curso. Termínala o cancélala antes de hacer otra.");
        const lim = limitesDe(s.email);
        if (lim.bloqueado_hasta) throw new Error(`${lim.motivo} Puedes volver a reservar el ${new Date(lim.bloqueado_hasta).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}.`);
        if (estadoPlaza(plazaId) !== "libre") throw new Error("Esa plaza se acaba de ocupar. Elige otra.");
        if (c.niveles.some((n) => n.conteo_ocupados != null && n.plazas.some((p) => p.id === plazaId)))
          throw new Error("Ese nivel se mide contando autos en su entrada: no se reservan plazas puntuales. Elige otro nivel.");
        const nv = c.niveles.find((n) => n.plazas.some((p) => p.id === plazaId));
        const p = nv.plazas.find((x) => x.id === plazaId);
        const r = {
          id: "R" + uid().toUpperCase().slice(0, 8), centro_id: c.id, centro_nombre: c.nombre, plaza_id: plazaId,
          codigo: p.codigo, nivel: nv.nombre, usuario: s.email, estado: "pendiente_pago", minutos_llegada: minutos,
          // Modelo 2.1: el conductor solo paga el adelanto (va al recinto); Parkium le cobra al recinto
          // un cargo fijo por cada reserva pagada (cargo_recinto), que se descuenta en la liquidación.
          adelanto: c.adelanto, cargo_servicio: 0, cargo_recinto: c.adelanto > 0 ? (c.cargo_reserva ?? 100) : 0,
          tarifa_min: c.tarifa_min, creada: ahora(), expira: ahora() + 10 * 60e3,
        };
        reservas.push(r);
        guardar(["reservas"], { centroId, cambios: [plazaId] });
        bus.emit("plazas", centroId, [plazaId]); bus.emit("reservas");
        return r;
      },
      async confirmarPago(id, pago) {
        const r = miReserva(id);
        if (r.estado !== "pendiente_pago") throw new Error("La reserva ya no está esperando pago.");
        r.estado = "confirmada"; r.pago = { ...pago, t: ahora() };
        r.pagada = ahora(); r.expira = ahora() + r.minutos_llegada * 60e3;
        guardar(["reservas"], { centroId: r.centro_id, cambios: [r.plaza_id] });
        bus.emit("reservas"); bus.emit("plazas", r.centro_id, [r.plaza_id]);
        return r;
      },
      async cancelarReserva(id) {
        const r = miReserva(id);
        if (![...VIGENTES].includes(r.estado)) throw new Error("Esta reserva ya no se puede cancelar.");
        r.reembolso = r.estado === "confirmada" && ahora() - r.pagada < 5 * 60e3;   // cancelación sin costo: 5 min
        r.estado = "cancelada"; r.cancelada = ahora();
        guardar(["reservas"], { centroId: r.centro_id, cambios: [r.plaza_id] });
        bus.emit("reservas"); bus.emit("plazas", r.centro_id, [r.plaza_id]);
        return r;
      },
      async marcarLlegada(id) {
        const r = miReserva(id);
        if (r.estado !== "confirmada") throw new Error("La reserva no está confirmada.");
        aplicarCambios([{ plazaId: r.plaza_id, estado: "ocupada" }], "camara");
        return r;
      },
      async finalizarReserva(id) {
        const r = miReserva(id);
        if (r.estado !== "activa") throw new Error("La reserva no está en curso.");
        const min = Math.max(1, Math.ceil((ahora() - r.llegada) / 60e3));
        r.minutos = min; r.total = min * r.tarifa_min; r.saldo = Math.max(0, r.total - r.adelanto);
        r.estado = "finalizada"; r.salida = ahora();
        aplicarCambios([{ plazaId: r.plaza_id, estado: "libre" }], "camara");
        guardar(["reservas"]); bus.emit("reservas");
        return r;
      },

      /* administración del recinto */
      eventos(centroId, n = 40) { return eventos.filter((e) => !centroId || e.centro_id === centroId).slice(-n).reverse(); },
      camaras(centroId) {
        const c = centro(centroId); if (!c) return [];
        return camarasDe(c).map((cam) => ({
          ...cam, latido: latidos[cam.nivel_id] || null,
          fuente: nivelEsReal(cam.nivel_id) ? "detector" : (simActivo() ? "simulada" : "detenida"),
        }));
      },
      // Cámaras editables (en la demo quedan en este navegador)
      async guardarCamara(centroId, cam) {
        const c = centro(centroId); if (!c) throw new Error("Recinto desconocido");
        if (!String(cam.nombre || "").trim()) throw new Error("Ponle un nombre a la cámara.");
        const lista = camarasDe(c);
        const id = cam.id || `${centroId}-cam-${uid().slice(0, 6)}`;
        const fila = { activa: true, plazas: [], descripcion: "", ubicacion: null, ...lista.find((x) => x.id === id), ...cam, id, centro_id: centroId,
                       plazas: [...new Set((cam.plazas || []).map((x) => String(x).toUpperCase()))] };
        if (fila.tipo === "acceso" && !fila.nivel_id) throw new Error("Una cámara de acceso cuenta un nivel: elige cuál.");
        LS.set("camaras." + centroId, [...lista.filter((x) => x.id !== id), fila]);
        sincronizarConteo(c);
        bus.emit("camaras", centroId);
        return fila;
      },
      async borrarCamara(centroId, camaraId) {
        const c = centro(centroId);
        LS.set("camaras." + centroId, camarasDe(c).filter((x) => x.id !== camaraId));
        sincronizarConteo(c);
        bus.emit("camaras", centroId);
      },
      async guardarLineaCamara(centroId, camaraId, linea, dentro) {
        const c = centro(centroId), lista = camarasDe(c), cam = lista.find((x) => x.id === camaraId);
        if (!cam || cam.tipo !== "acceso") throw new Error("Solo una cámara de acceso tiene línea de conteo.");
        if (!Array.isArray(linea) || linea.length !== 2 || !Array.isArray(dentro)) throw new Error("Marca la línea con 2 puntos y toca el lado del nivel.");
        Object.assign(cam, { linea, dentro }); LS.set("camaras." + centroId, lista);
        bus.emit("camaras", centroId);
      },
      async ajustarConteo(centroId, nivelId, ocupados) {
        const nv = (centro(centroId) || { niveles: [] }).niveles.find((n) => n.id === nivelId);
        if (!nv || nv.conteo_ocupados == null) throw new Error("Ese nivel no se mide por conteo.");
        if (!(ocupados >= 0 && ocupados <= nv.plazas.length)) throw new Error(`El conteo debe estar entre 0 y ${nv.plazas.length} (las plazas del nivel).`);
        nv.conteo_ocupados = Math.round(ocupados); nv.conteo_en = ahora();
        guardar(["centros"]); bus.emit("centros"); bus.emit("plazas", centroId, []);
      },
      // En la demo la imagen queda en este navegador (sin base)
      async subirFondo(centroId, nivelId, archivo) {
        if (archivo.size > 1.5 * 1024 * 1024) throw new Error("En la demo la imagen debe pesar menos de 1,5 MB.");
        return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(archivo); });
      },
      // Mapeo de cámaras (en la demo queda en este navegador)
      async fotoCamara(camaraId) { return LS.get("fotoCamara." + camaraId, null); },
      async guardarFotoCamara(camaraId, foto) {
        if (foto.imagen.length > 1500000) throw new Error("La foto debe pesar menos de 1 MB.");
        LS.set("fotoCamara." + camaraId, { url: "data:image/jpeg;base64," + foto.imagen, ancho: foto.ancho, alto: foto.alto, origen: "panel", tomada: ahora() });
      },
      async mapeoCamara(camaraId) { return LS.get("mapeoCamara." + camaraId, []); },
      async mapeosCentro(centroId) {
        const c = centro(centroId); if (!c) return [];
        return camarasDe(c).filter((k) => k.activa !== false)
          .flatMap((k) => LS.get("mapeoCamara." + k.id, []).map((z) => ({ camara_id: k.id, plaza_id: z.plaza_id, poligono: z.poligono })));
      },
      async guardarMapeoCamara(centroId, camaraId, zonas) {
        const c = centro(centroId); if (!c) throw new Error("Recinto desconocido");
        const codigos = {};
        c.niveles.forEach((n) => n.plazas.forEach((p) => (codigos[p.id] = p.codigo)));
        zonas.forEach((z) => {
          if (!codigos[z.plaza_id]) throw new Error(`La plaza ${z.plaza_id} no es de este recinto.`);
          if (!Array.isArray(z.poligono) || z.poligono.length < 3 || z.poligono.length > 12) throw new Error("Cada zona necesita de 3 a 12 puntos.");
        });
        LS.set("mapeoCamara." + camaraId, zonas);
        const lista = camarasDe(c), cam = lista.find((x) => x.id === camaraId);
        if (cam) { cam.plazas = zonas.map((z) => codigos[z.plaza_id]).sort(); LS.set("camaras." + centroId, lista); }
        bus.emit("camaras", centroId);
        return zonas.length;
      },
      async tokenCamara() { return "pkc_demo_" + uid() + uid(); },   // en la demo no hay base que lo valide
      async recargarCamaras() {},
      // Alertas: en la demo se calculan al momento con las mismas reglas que la base (revisar_alertas)
      async alertas(centroId) {
        const c = centro(centroId); if (!c) return [];
        const cfg = { ocupacion: 90, sin_senal_min: 10, horas_max: 8, ...(c.alertas_config || {}) };
        const revisadas = LS.get("alertasRevisadas." + centroId, {}), lista = [];
        const add = (tipo, clave, nivel, mensaje, desde) => lista.push({ id: clave, tipo, clave, nivel, mensaje, creada: desde || ahora(), revisada: revisadas[clave] || null, resuelta: null });
        camarasDe(c).filter((k) => k.activa !== false && !nivelEsReal(k.nivel_id) && !simActivo())
          .forEach((k) => add("camara", "camara:" + k.id, "urgente", `La cámara «${k.nombre}» no envía señal`, latidos[k.nivel_id]));
        const r = resumen(centroId), pct = r.total ? Math.floor(100 * (r.ocupada + r.reservada) / r.total) : 0;
        if (r.total && pct >= cfg.ocupacion)
          add("ocupacion", "ocupacion", pct >= 100 ? "urgente" : "aviso", pct >= 100 ? "Estacionamiento lleno: no quedan plazas libres" : `Ocupación al ${pct} % (${r.libre} plazas libres)`);
        c.niveles.forEach((n) => n.plazas.forEach((p) => {
          const s = sensores[p.id];
          if (s && s.e === "ocupada" && ahora() - s.t > cfg.horas_max * 3600e3)
            add("estadia", "estadia:" + p.id, "aviso", `Un auto lleva ${Math.floor((ahora() - s.t) / 3600e3)} h en la plaza ${p.codigo} (nivel ${n.nombre})`, s.t);
        }));
        return lista.sort((a, b) => b.creada - a.creada);
      },
      async marcarAlertaRevisada(centroId, id) {
        LS.set("alertasRevisadas." + centroId, { ...LS.get("alertasRevisadas." + centroId, {}), [id]: ahora() });
        bus.emit("alertas", centroId);
      },
      // Liquidación mensual con las mismas reglas que la base (liquidacion_centro), sobre los pagos de esta demo.
      // En la demo: el adelanto se cobra al pagar la reserva, el saldo al salir, y si se cancela en los
      // primeros 5 minutos se devuelve todo. Parkium descuenta su cargo por reserva pagada (modelo 2.1);
      // la mantención mensual se factura aparte.
      async liquidacion(centroId, mes) {
        const c = centro(centroId); if (!c) throw new Error("Recinto desconocido");
        const [a, m] = mes.split("-").map(Number), ini = new Date(a, m - 1, 1).getTime(), fin = new Date(a, m, 1).getTime();
        const enMes = (t) => t >= ini && t < fin, dia = (t) => { const f = new Date(t); return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`; };
        const pagos = [];
        reservas.filter((r) => r.centro_id === centroId && r.pagada && r.adelanto > 0).forEach((r) => {
          const pago = r.pago || {}, cargo = r.cargo_servicio || 0, parkium = r.cargo_recinto || 0;
          pagos.push({ fecha: r.pagada, reserva: r.id, plaza: r.codigo, tipo: "adelanto", metodo: pago.metodo || "webpay", monto: r.adelanto + cargo, cargo, recinto: r.adelanto, parkium,
                       estado: r.reembolso ? "anulado" : "aprobado", autorizacion: pago.autorizacion || null, anulado_en: r.reembolso ? (r.cancelada || r.pagada) : null });
          if (r.estado === "finalizada" && r.saldo > 0)
            pagos.push({ fecha: r.salida, reserva: r.id, plaza: r.codigo, tipo: "saldo", metodo: "oneclick", monto: r.saldo, cargo: 0, recinto: r.saldo, parkium: 0, estado: "aprobado", autorizacion: null, anulado_en: null });
        });
        const dias = {}, d = (k) => (dias[k] = dias[k] || { dia: k, pagos: 0, cobrado: 0, reembolsos: 0, cargo_servicio: 0, cargo_parkium: 0, neto: 0 });
        const delMes = pagos.filter((p) => enMes(p.fecha)), devueltos = pagos.filter((p) => p.anulado_en && enMes(p.anulado_en));
        delMes.forEach((p) => { const x = d(dia(p.fecha)); x.pagos++; x.cobrado += p.recinto; x.cargo_servicio += p.cargo; x.cargo_parkium += p.parkium; });
        devueltos.forEach((p) => { const x = d(dia(p.anulado_en)); x.reembolsos += p.recinto; x.cargo_servicio -= p.cargo; x.cargo_parkium -= p.parkium; });
        const porDia = Object.values(dias).sort((x, y) => x.dia.localeCompare(y.dia)).map((x) => ({ ...x, neto: x.cobrado - x.reembolsos - x.cargo_parkium }));
        const suma = (k) => porDia.reduce((s, x) => s + x[k], 0), sumaDe = (l, k) => l.reduce((s, p) => s + p[k], 0);
        return {
          centro_id: centroId, centro: c.nombre, mes, desde: ini, hasta: fin, en_curso: ahora() < fin,
          pagos: delMes.length, cobrado_transbank: sumaDe(delMes, "monto"), cobrado: suma("cobrado"),
          cobrado_adelantos: sumaDe(delMes.filter((p) => p.tipo === "adelanto"), "recinto"),
          cobrado_saldos: sumaDe(delMes.filter((p) => p.tipo === "saldo"), "recinto"),
          reembolsos: suma("reembolsos"), reembolsos_total: sumaDe(devueltos, "monto"), cargo_servicio: suma("cargo_servicio"),
          cargo_parkium: suma("cargo_parkium"), cargo_por_reserva: c.cargo_reserva ?? 100, mantencion: c.mantencion_mensual ?? 150000,
          reservas_cobradas: delMes.filter((p) => p.tipo === "adelanto").length, neto: suma("neto"),
          por_dia: porDia,
          detalle: pagos.filter((p) => enMes(p.fecha) || (p.anulado_en && enMes(p.anulado_en))).sort((x, y) => x.fecha - y.fecha)
            .map((p) => ({ ...p, fecha: new Date(p.fecha).toISOString(), anulado_en: p.anulado_en ? new Date(p.anulado_en).toISOString() : null })),
        };
      },
      // Analíticas: reservas de esta demo + ocupación simulada por hora (la misma curva del simulador)
      async analitica(centroId, desde, hasta) {
        const c = centro(centroId); if (!c) throw new Error("Recinto desconocido");
        const res = reservas.filter((r) => r.centro_id === centroId && r.creada >= desde && r.creada < hasta);
        const pagadas = res.filter((r) => r.pagada && !r.reembolso);
        const cobro = (r) => Math.max(r.total || 0, r.adelanto);
        const horas = Array.from({ length: 24 }, (_, h) => ({ hora: h, suma: 0, n: 0, pico: 0 }));
        const [ha, ma] = c.apertura.split(":").map(Number), [hc] = c.cierre.split(":").map(Number);
        for (let t = Math.max(desde, hasta - 31 * 864e5); t < hasta; t += 36e5) {
          const f = new Date(t), h = f.getHours();
          if (h < ha || h >= hc) continue;
          const pct = Math.round(ocupacionObjetivo(c, f) * 100);
          horas[h].suma += pct; horas[h].n++; horas[h].pico = Math.max(horas[h].pico, pct);
        }
        const porHora = horas.filter((x) => x.n).map((x) => ({ hora: x.hora, pct: Math.round(x.suma / x.n), pico: x.pico }));
        const dias = {};
        pagadas.forEach((r) => { const d = new Date(r.creada).toISOString().slice(0, 10); (dias[d] = dias[d] || { dia: d, ingresos: 0, reservas: 0 }); dias[d].ingresos += cobro(r); dias[d].reservas++; });
        const porEstado = {}; res.forEach((r) => (porEstado[r.estado] = (porEstado[r.estado] || 0) + 1));
        const top = {}; res.forEach((r) => { const k = r.codigo + "|" + r.nivel; top[k] = (top[k] || 0) + 1; });
        const fin = pagadas.filter((r) => r.estado === "finalizada");
        const prom = (l, f) => (l.length ? Math.round(l.reduce((a, x) => a + f(x), 0) / l.length) : 0);
        const ingresos = pagadas.reduce((a, r) => a + cobro(r), 0);
        return {
          desde, hasta, ingresos, ingresos_adelantos: pagadas.reduce((a, r) => a + r.adelanto, 0),
          ingresos_saldos: fin.reduce((a, r) => a + (r.saldo || 0), 0), cobrado_estadias: ingresos,
          cargo_servicio: pagadas.reduce((a, r) => a + (r.cargo_servicio || 0), 0),
          cargo_parkium: pagadas.reduce((a, r) => a + (r.cargo_recinto || 0), 0),
          ganancia_recinto: ingresos - pagadas.reduce((a, r) => a + (r.cargo_recinto || 0), 0),
          reservas: res.length, reservas_pagadas: pagadas.length, por_estado: porEstado,
          no_show: res.filter((r) => r.estado === "expirada" && r.pagada).length,
          canceladas_reembolso: res.filter((r) => r.reembolso).length,
          minutos_promedio: prom(fin, (r) => r.minutos || 0), ticket_promedio: prom(fin, cobro),
          llegada_promedio_min: prom(res.filter((r) => r.llegada && r.pagada), (r) => (r.llegada - r.pagada) / 6e4),
          ocupacion_promedio: prom(porHora, (x) => x.pct), ocupacion_pico: porHora.reduce((a, x) => Math.max(a, x.pico), 0),
          por_hora: porHora, por_dia: Object.values(dias).sort((a, b) => a.dia.localeCompare(b.dia)),
          reservas_por_hora: [], simulada: true,
          top_plazas: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ codigo: k.split("|")[0], nivel: k.split("|")[1], n })),
        };
      },
      conectarDetector, desconectarDetector,
      detector() { return { ...det, activo: !!fuente }; },
      reportarCamara(cambios) { aplicarCambios(cambios, "camara"); },
      cambiarManual(plazaId, estado) { aplicarCambios([{ plazaId, estado }], "manual"); },
      simulacion(activa) { if (activa === undefined) return simActivo(); LS.set("sim", !!activa); },
      async guardarNivel(centroId, nivel) {
        const c = centro(centroId);
        const i = c.niveles.findIndex((n) => n.id === nivel.id);
        if (i >= 0) c.niveles[i] = nivel; else c.niveles.push(nivel);
        c.niveles.sort((a, b) => a.orden - b.orden);
        nivel.plazas.forEach((p) => { if (!sensores[p.id]) sensores[p.id] = { e: "libre", t: ahora() }; });
        guardar(["centros", "sensores"]);
        bus.emit("centros");
      },
      async borrarNivel(centroId, nivelId) {
        const c = centro(centroId);
        c.niveles = c.niveles.filter((n) => n.id !== nivelId);
        guardar(["centros"]); bus.emit("centros");
      },
      async guardarCentro(centroId, datos) {
        Object.assign(centro(centroId), datos);
        guardar(["centros"]); bus.emit("centros");
      },
      reiniciarDemo() {
        ["centros", "sensores", "reservas", "eventos", "latidos", "simLider"].forEach(LS.del);
        location.reload();
      },
    };
  }

  /* ============================================================
     Fachada: elige el motor según la configuración
     ============================================================ */
  // Pantalla de "sin base": la usan la app, el panel y la pantalla de entrada
  function mostrarSinBase(detalle) {
    if (document.getElementById("pkSinBase")) return;
    const d = document.createElement("div");
    d.id = "pkSinBase"; d.setAttribute("role", "alertdialog"); d.setAttribute("aria-modal", "true");
    d.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px;background:#0a1120;color:#e8f0ff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
    d.innerHTML = `<div style="max-width:420px;text-align:center;display:flex;flex-direction:column;gap:14px">
      <div style="font-size:40px">📡</div>
      <h1 style="font-size:20px;margin:0">No hay conexión con la base de datos</h1>
      <p style="margin:0;color:#8aa0c0;font-size:14px;line-height:1.5">Parkium guarda tus datos en la base, no en este navegador, así que no sigue sin ella. Revisa tu internet y vuelve a intentar.${CFG.AMBIENTE === "pruebas" ? "<br><br>En el computador de pruebas: abre Docker Desktop y corre <b>npx supabase start</b>." : ""}</p>
      <button type="button" onclick="location.reload()" style="font:inherit;font-weight:700;padding:12px;border-radius:12px;border:none;background:linear-gradient(135deg,#00d4aa,#2b7de9);color:#fff;cursor:pointer">Reintentar</button>
      <button type="button" onclick="location.search='?modo=demo'" style="font:inherit;padding:11px;border-radius:12px;border:1px solid #1e2f4a;background:#162035;color:#c8d8f0;cursor:pointer">Entrar al modo demostración (datos simulados)</button>
      <small style="color:#5570a0">${String(detalle || "").replace(/[<>&]/g, "")}</small></div>`;
    (document.body || document.documentElement).appendChild(d);
  }

  // iniciar() se puede llamar varias veces: todas esperan al mismo motor.
  let motor = null, iniciando = null;
  function avisoDemo() {
    const mostrar = () => {
      if (document.getElementById("pkAvisoDemo")) return;
      const d = document.createElement("div");
      d.id = "pkAvisoDemo"; d.setAttribute("role", "status");
      d.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99998;max-width:min(92vw,440px);padding:10px 14px;border-radius:12px;background:#162035;border:1px solid #1e2f4a;color:#c8d8f0;font:13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 8px 24px #0006";
      d.textContent = "El servidor de Parkium está apagado: estás en el modo demostración (datos simulados).";
      document.body.appendChild(d);
      setTimeout(() => d.remove(), 7000);
    };
    if (document.body) mostrar(); else document.addEventListener("DOMContentLoaded", mostrar);
  }
  // ¿Está encendido el servidor del equipo? (servidor.json junto a la página, ver config.js)
  async function buscarServidor() {
    try {
      const r = await fetch("servidor.json?t=" + Date.now(), { cache: "no-store", signal: AbortSignal.timeout(4000) });
      const s = r.ok ? await r.json() : null;
      if (!s || !s.activo || !s.SUPABASE_URL || !s.SUPABASE_ANON) return;
      Object.assign(CFG, { MODO: "supabase", PAGOS: "transbank", SUPABASE_URL: s.SUPABASE_URL, SUPABASE_ANON: s.SUPABASE_ANON,
                           SERVIDOR: true, DETECTOR_URL: s.DETECTOR_URL || "" });
    } catch { /* sin servidor: queda la demo */ }
  }
  async function elegirMotor() {
    if (CFG.BUSCAR_SERVIDOR) await buscarServidor();
    if (CFG.MODO !== "demo" && CFG.SUPABASE_URL && window.ParkiumSupabase) {
      try { motor = await window.ParkiumSupabase.crear(CFG); }
      catch (e) {
        console.warn("Supabase no disponible:", e.message);
        if (CFG.SERVIDOR) {
          // El servidor del equipo quedó anunciado pero no responde (se apagó sin avisar):
          // la página sigue funcionando en demo, con un aviso, en vez de quedar bloqueada.
          avisoDemo();
        } else {
          // Con base configurada NO se pasa en silencio al modo demo: los datos quedarían en el
          // navegador y no en la base. Se avisa y el usuario elige reintentar o entrar a la demo.
          mostrarSinBase(e.message);
          throw new Error("Sin conexión con la base de datos");
        }
      }
    }
    if (!motor) {
      // Respaldo: todo simulado en este navegador (igual que siempre)
      CFG.MODO = "demo"; CFG.PAGOS = "simulado";
      motor = MotorDemo();
    }
    window.Parkium.db = motor;
    return motor;
  }
  window.Parkium = {
    iniciar() { return iniciando || (iniciando = elegirMotor()); },
    db: null,
    LS,
    ocupacionObjetivo,
    ahora: ahoraDemo,
  };
})();
