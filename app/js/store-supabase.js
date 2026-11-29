/* ============================================================
   PARKIUM · store-supabase.js
   Motor Supabase con EXACTAMENTE la misma interfaz que el motor demo
   de store.js, para que la app, el panel y la pantalla no cambien.

   Cómo funciona:
   · Al iniciar carga en memoria los recintos, sus niveles y plazas
     (con el estado del sensor). Así centro(), estadoPlaza() y
     resumen() siguen siendo inmediatos, igual que en la demo.
   · El tiempo real de Supabase mantiene esa copia al día y emite los
     mismos eventos: "plazas", "reservas", "centros", "sesion", "detector".
   · Las reglas (reservar, cancelar, terminar, plano, ajustes) corren
     en el servidor con las funciones de supabase/migrations/…_funciones.sql.
   · Los pagos los confirma solo el servidor (función transbank).
   Si algo falla al conectar, store.js vuelve al modo demo.
   ============================================================ */
(function () {
  // supabase-js 2.45.4 guardado en la app (antes se descargaba de jsdelivr en cada visita)
  const SUPABASE_JS = "vendor/supabase/supabase.min.js";
  const VIGENTES = ["pendiente_pago", "confirmada"];
  const ms = (t) => (t ? Date.parse(t) : null);

  function Emisor() {
    const h = {};
    return {
      on(ev, fn) { (h[ev] = h[ev] || []).push(fn); return () => { h[ev] = h[ev].filter((f) => f !== fn); }; },
      emit(ev, ...a) { (h[ev] || []).forEach((f) => { try { f(...a); } catch (e) { console.error(e); } }); },
    };
  }

  function cargarLibreria() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    return new Promise((ok, mal) => {
      const s = document.createElement("script");
      s.src = SUPABASE_JS; s.onload = ok; s.onerror = () => mal(new Error("No se pudo cargar supabase-js"));
      document.head.appendChild(s);
    });
  }

  const conTiempo = (p, seg, msg) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error(msg)), seg * 1000))]);

  // Los errores de las funciones del servidor ya vienen en español
  function revisar({ data, error }) {
    if (error) {
      const m = error.message || "";
      if (/Failed to fetch|NetworkError|network/i.test(m)) throw new Error("Sin conexión con el servidor. Intenta de nuevo.");
      throw new Error(m || "No se pudo completar la operación.");
    }
    return data;
  }

  // Fila de la base → mismo formato de reserva que el modo demo
  function aReserva(r, email) {
    return {
      id: r.id, centro_id: r.centro_id, centro_nombre: r.centro_nombre, plaza_id: r.plaza_id,
      codigo: r.codigo, nivel: r.nivel, usuario: email || (r.perfiles && r.perfiles.email) || "",
      estado: r.estado, minutos_llegada: r.minutos_llegada, adelanto: r.adelanto, cargo_servicio: r.cargo_servicio || 0, cargo_recinto: r.cargo_recinto || 0, tarifa_min: r.tarifa_min,
      creada: ms(r.creada_en), expira: ms(r.expira_en), pagada: ms(r.pagada_en), pago: r.pago || undefined,
      llegada: ms(r.llegada), salida: ms(r.salida), cancelada: ms(r.cancelada_en),
      minutos: r.minutos, total: r.total, saldo: r.saldo, reembolso: r.reembolso,
    };
  }

  // Revisión rápida: si el servidor está apagado, el modo demo parte al tiro
  async function responde(CFG) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
    try {
      const r = await fetch(CFG.SUPABASE_URL + "/rest/v1/centros?select=id&limit=1", { headers: { apikey: CFG.SUPABASE_ANON }, signal: ctl.signal });
      if (!r.ok) throw new Error("Supabase respondió " + r.status);
    } catch (e) { throw new Error(e.name === "AbortError" ? "Supabase no responde" : e.message); }
    finally { clearTimeout(t); }
  }

  async function crear(CFG) {
    await responde(CFG);
    await conTiempo(cargarLibreria(), 8, "No se pudo cargar supabase-js");
    // Vuelta desde el correo de "recuperar contraseña": el enlace trae type=recovery (supabase-js lo borra al leerlo)
    const esRecuperacion = /type=recovery/.test(location.hash + location.search);
    let recuperacionPendiente = esRecuperacion;
    const db = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: "pk.supabase.auth" },
    });
    const bus = Emisor();

    let centros = [];
    const plazaIdx = {};      // plazaId → { centroId, sensor, t, reservadaHasta }
    let perfil = null;        // sesión en el formato del modo demo
    const eventosCache = {};  // centroId → [eventos]
    const camarasCache = {};  // centroId → { lista, t }
    const releerEventos = {}; // centroId → temporizador

    /* ---------- carga de recintos ---------- */
    async function cargarCentros() {
      const filas = revisar(await db.from("centros")
        .select("*, niveles(id, centro_id, nombre, orden, ancho, alto, elementos, fondo, conteo_ocupados, conteo_en, plazas(id, codigo, tipo, x, y, w, h, abre, angulo, estado_sensor, actualizado_en, reservada_hasta))")
        .order("nombre"));
      centros = filas.map((c) => {
        const niveles = (c.niveles || []).sort((a, b) => a.orden - b.orden).map((n) => {
          const plazas = (n.plazas || []).sort((a, b) => a.y - b.y || a.x - b.x).map((p) => {
            plazaIdx[p.id] = { centroId: c.id, sensor: p.estado_sensor, t: ms(p.actualizado_en), reservadaHasta: ms(p.reservada_hasta) };
            return { id: p.id, codigo: p.codigo, tipo: p.tipo, x: +p.x, y: +p.y, w: +p.w, h: +p.h, abre: p.abre, ang: +p.angulo || 0 };
          });
          return { id: n.id, centro_id: c.id, nombre: n.nombre, orden: n.orden, ancho: +n.ancho, alto: +n.alto, elementos: n.elementos || [], fondo: n.fondo || null,
                   conteo_ocupados: n.conteo_ocupados ?? null, conteo_en: ms(n.conteo_en), plazas };
        });
        const { niveles: _n, creado_en: _c, activo: _a, ...resto } = c;
        return { ...resto, conectado: c.conectado !== false, niveles };
      });
      return centros;
    }

    // Prueba de conexión: si falla aquí, store.js usa el modo demo
    await conTiempo(cargarCentros(), 6, "Supabase no responde");

    const centro = (id) => centros.find((c) => c.id === id);
    function estadoPlaza(plazaId) {
      const p = plazaIdx[plazaId];
      if (!p) return "libre";
      if (p.sensor === "ocupada") return "ocupada";
      if (p.reservadaHasta && p.reservadaHasta > Date.now()) return "reservada";
      return "libre";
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

    /* ---------- sesión ---------- */
    async function cargarPerfil(user) {
      if (!user) { perfil = null; return null; }
      // Los datos personales propios (RUT, documento...) solo se leen con mi_perfil(): ni el admin del recinto los ve
      const p = (revisar(await db.rpc("mi_perfil")) || [])[0] || {};
      const adm = revisar(await db.from("centro_administradores").select("centro_id").eq("perfil_id", user.id)) || [];
      perfil = {
        id: user.id, nombre: p.nombre || (user.user_metadata || {}).nombre || "", email: p.email || user.email,
        telefono: p.telefono || "", patente: p.patente || "", vehiculo: p.vehiculo || "Auto",
        rut: p.rut || "", num_documento: p.num_documento || "", fecha_nacimiento: p.fecha_nacimiento || "",
        comuna: p.comuna || "", vehiculo_marca: p.vehiculo_marca || "", vehiculo_modelo: p.vehiculo_modelo || "",
        vehiculo_color: p.vehiculo_color || "", foto_url: p.foto_url || "", preferencias: p.preferencias || {},
        completo: !!(p.rut && p.num_documento),
        consentimiento_en: p.consentimiento_en || null, consentimiento_version: p.consentimiento_version || "",
        rol: adm.length ? "admin" : (p.rol || "conductor"), centros: adm.map((a) => a.centro_id),
      };
      return perfil;
    }
    const { data: ses } = await db.auth.getSession();
    if (ses && ses.session) { try { await cargarPerfil(ses.session.user); } catch (e) { console.warn(e.message); } }
    db.auth.onAuthStateChange((evento, session) => {
      if (evento === "INITIAL_SESSION" && esRecuperacion) recuperacionPendiente = true;
      // Vuelta desde el correo de "recuperar contraseña": la app pide la clave nueva
      // (se recuerda: puede llegar antes de que la app empiece a escuchar)
      if (evento === "PASSWORD_RECOVERY") { recuperacionPendiente = true; setTimeout(() => bus.emit("recuperar"), 0); }
      // No llamar a Supabase dentro del callback (recomendación de supabase-js)
      setTimeout(async () => {
        const uid = session && session.user && session.user.id;
        if (!uid && perfil) { perfil = null; bus.emit("sesion"); }
        else if (uid && (!perfil || perfil.id !== uid)) { try { await cargarPerfil(session.user); } catch {} bus.emit("sesion"); bus.emit("reservas"); }
      }, 0);
    });
    const pub = () => perfil && (({ id: _i, ...r }) => r)(perfil);
    let colaPrefs = Promise.resolve();   // escrituras de preferencias, de a una

    /* ---------- tiempo real ---------- */
    let recarga = null;
    const recargarCentros = () => {
      clearTimeout(recarga);
      recarga = setTimeout(async () => { try { await cargarCentros(); bus.emit("centros"); bus.emit("plazas"); } catch (e) { console.warn(e.message); } }, 400);
    };
    // El canal se puede rehacer: tras un corte, un canal "unido" puede no recibir nada.
    // "foco": recintos de los que se reciben cambios en vivo (null = todos). Así cada teléfono
    // recibe solo lo que está mirando, y no cada plaza de cada recinto del país.
    let canal = null, foco = null, cambioDeFoco = false;
    function abrirCanal() {
      const c = db.channel("parkium-vivo-" + Date.now());
      canal = c;
      const de = (tabla, evento, col = "centro_id") => ({ event: evento, schema: "public", table: tabla, ...(foco ? { filter: `${col}=in.(${foco.join(",")})` } : {}) });
      c
        .on("postgres_changes", de("plazas", "UPDATE"), ({ new: p }) => {
          const x = plazaIdx[p.id];
          if (!x) return recargarCentros();
          x.sensor = p.estado_sensor; x.t = ms(p.actualizado_en); x.reservadaHasta = ms(p.reservada_hasta);
          bus.emit("plazas", p.centro_id, [p.id]);
          // El panel muestra la actividad del recinto: se relee al cambiar una plaza
          if (eventosCache[p.centro_id] && esAdmin(p.centro_id)) {
            clearTimeout(releerEventos[p.centro_id]);
            releerEventos[p.centro_id] = setTimeout(() => cargarEventos(p.centro_id).catch(() => {}), 500);
          }
        })
        .on("postgres_changes", de("plazas", "INSERT"), recargarCentros)
        .on("postgres_changes", de("plazas", "DELETE"), recargarCentros)
        .on("postgres_changes", de("niveles", "*"), recargarCentros)
        .on("postgres_changes", de("centros", "*", "id"), recargarCentros)
        // Reservas: sin filtro de recinto; la base (RLS) solo manda las propias o las del recinto que administras
        .on("postgres_changes", { event: "*", schema: "public", table: "reservas" }, () => bus.emit("reservas"))
        // Alertas operativas: la base (RLS) solo las manda al admin de ese recinto
        .on("postgres_changes", { event: "*", schema: "public", table: "alertas" }, ({ new: a, old: o }) => bus.emit("alertas", (a && a.centro_id) || (o && o.centro_id)))
        .on("postgres_changes", de("eventos_ocupacion", "INSERT"), ({ new: e }) => {
          const l = eventosCache[e.centro_id];
          if (l) { l.push(aEvento(e)); if (l.length > 300) l.shift(); }
        })
        .subscribe((estado) => {
          if (c !== canal) return;          // avisos tardíos de un canal ya reemplazado
          if (estado === "SUBSCRIBED") {
            // Si se cortó, los cambios de ese rato no llegaron: se vuelve a leer todo.
            // Al cambiar de foco también se relee (los recintos nuevos no venían en vivo), sin avisar corte.
            if (cambioDeFoco) { cambioDeFoco = false; resincronizar(true); }
            else if (conexion.estado !== "conectando") resincronizar();
            else marcarConexion("en_vivo");
          } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(estado)) {
            marcarConexion(navigator.onLine === false ? "sin_red" : "reconectando");
          }
        });
    }
    abrirCanal();

    /* ---------- conexión: el "En vivo" tiene que ser verdad ---------- */
    // en_vivo: canal abierto y datos al día · reconectando: el canal se cortó ·
    // sin_red: el teléfono no tiene internet. "sincronizado" = última lectura completa.
    const conexion = { estado: "conectando", sincronizado: Date.now() };
    function marcarConexion(estado) {
      // Sin red no se dice "en vivo", aunque el socket todavía no se haya enterado del corte
      if (estado === "en_vivo" && navigator.onLine === false) estado = "sin_red";
      if (conexion.estado === estado) return;
      conexion.estado = estado;
      bus.emit("conexion", { ...conexion });
    }
    let resincronizando = null;
    function resincronizar(silencioso) {
      if (resincronizando) return resincronizando;
      if (!silencioso) marcarConexion(navigator.onLine === false ? "sin_red" : "reconectando");
      resincronizando = cargarCentros()
        .then(() => {
          conexion.sincronizado = Date.now();
          // Datos frescos, pero solo es "en vivo" si el canal volvió (supabase-js lo reintenta solo;
          // al volver dispara SUBSCRIBED y se pasa por aquí de nuevo)
          const vivo = canal.state === "joined" && db.realtime.isConnected();
          conexion.estado = "";            // fuerza el aviso aunque no cambie el estado
          marcarConexion(vivo ? "en_vivo" : (navigator.onLine === false ? "sin_red" : "reconectando"));
          bus.emit("centros"); bus.emit("plazas"); bus.emit("reservas");
        })
        .catch((e) => { console.warn("No se pudo actualizar:", e.message); marcarConexion(navigator.onLine === false ? "sin_red" : "reconectando"); })
        .finally(() => { resincronizando = null; });
      return resincronizando;
    }
    let ocultoDesde = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { ocultoDesde = Date.now(); return; }
      // Al volver a la app (teléfono bloqueado, otra app…) los datos pueden estar viejos
      if (ocultoDesde && Date.now() - ocultoDesde > 10000) resincronizar();
    });
    window.addEventListener("offline", () => marcarConexion("sin_red"));
    window.addEventListener("online", () => resincronizar());
    // La app avisa qué recintos está mirando (ciudad, recinto elegido, el de la reserva)
    function enfocar(ids) {
      const nuevo = ids && ids.length ? [...new Set(ids.filter(Boolean))].sort() : null;
      if (String(nuevo) === String(foco)) return;
      foco = nuevo;
      cambioDeFoco = true;
      const viejo = canal; abrirCanal(); db.removeChannel(viejo);
    }
    let canalCaido = false;
    // Vigilante: el canal puede seguir diciendo "joined" con el socket cerrado, así que se
    // revisa la conexión real. Si se cayó, se avisa y se reconecta; al volver, se relee todo.
    setInterval(() => {
      const socketOk = db.realtime.isConnected();
      if (!socketOk && conexion.estado === "en_vivo") {
        marcarConexion(navigator.onLine === false ? "sin_red" : "reconectando");
        canalCaido = true;
        db.realtime.connect();
      } else if (socketOk && conexion.estado !== "en_vivo" && conexion.estado !== "conectando") {
        if (canalCaido) {                 // canal nuevo: al quedar SUBSCRIBED relee todo
          canalCaido = false;
          const viejo = canal; abrirCanal(); db.removeChannel(viejo);
        } else resincronizar();
      }
    }, 5000);
    // Respaldo: si el canal sigue caído, se reintenta la lectura cada 20 s
    setInterval(() => {
      if (conexion.estado !== "reconectando" && conexion.estado !== "sin_red") return;
      if (!db.realtime.isConnected()) db.realtime.connect();
      resincronizar();
    }, 20000);
    // Las reservas vencen por hora: repinta cuando corresponde
    setInterval(() => {
      const ahora = Date.now(), vencidas = {};
      Object.entries(plazaIdx).forEach(([id, p]) => {
        if (p.reservadaHasta && p.reservadaHasta <= ahora && p.reservadaHasta > ahora - 5000) (vencidas[p.centroId] = vencidas[p.centroId] || []).push(id);
      });
      Object.entries(vencidas).forEach(([cid, ids]) => bus.emit("plazas", cid, ids));
      if (Object.keys(vencidas).length) bus.emit("reservas");
    }, 4000);

    /* ---------- administración: eventos y cámaras ---------- */
    const aEvento = (e) => ({ id: e.id, plaza_id: e.plaza_id, centro_id: e.centro_id, estado: e.estado, origen: e.origen, t: ms(e.creado_en) });
    async function cargarEventos(centroId) {
      const filas = revisar(await db.from("eventos_ocupacion").select("*").eq("centro_id", centroId).order("creado_en", { ascending: false }).limit(60));
      eventosCache[centroId] = filas.reverse().map(aEvento);
      bus.emit("plazas", centroId, []);
    }
    async function cargarCamaras(centroId) {
      camarasCache[centroId] = camarasCache[centroId] || { lista: [], t: 0 };
      camarasCache[centroId].t = Date.now();
      const filas = revisar(await db.from("camaras").select("id, centro_id, nivel_id, nombre, activa, ultimo_latido, plazas, ubicacion, descripcion, tipo, linea, dentro").eq("centro_id", centroId).order("creada_en"));
      camarasCache[centroId].lista = filas;
    }
    const esAdmin = (centroId) => perfil && perfil.centros.includes(centroId);

    // Puente local del detector: en modo Supabase solo se usa para ver su
    // estado; los cambios los envía el propio puente a la base con el token
    // de la cámara (PARKIUM_TOKEN_CAMARA).
    let fuente = null;
    const det = { conectado: false, url: null, ultimo: null, centro: null, nivel: null, zonas: 0, error: null };
    function conectarDetector(url) {
      desconectarDetector(true);
      det.url = url; det.error = null;
      try { fuente = new EventSource(url.replace(/\/$/, "") + "/eventos"); } catch (e) { det.error = e.message; bus.emit("detector", det); return; }
      fuente.onopen = () => { det.conectado = true; bus.emit("detector", det); };
      fuente.onerror = () => { det.conectado = false; det.error = "No hay respuesta del puente en " + url; bus.emit("detector", det); };
      fuente.onmessage = (m) => {
        let d; try { d = JSON.parse(m.data); } catch { return; }
        det.ultimo = Date.now(); det.centro = d.centro_id || det.centro; det.nivel = d.nivel || det.nivel;
        if (typeof d.zonas === "number") det.zonas = d.zonas;
        bus.emit("detector", det);
      };
    }
    function desconectarDetector(silencioso) {
      if (fuente) { fuente.close(); fuente = null; }
      det.conectado = false;
      if (!silencioso) bus.emit("detector", det);
    }

    function consultaMisReservas() {
      return db.from("reservas").select("*").eq("perfil_id", perfil.id);
    }

    return {
      modo: "supabase",
      cliente: db,
      on: bus.on,
      conexion: () => ({ ...conexion }),
      actualizar: () => resincronizar(),
      enfocar,
      foco: () => foco && [...foco],
      async centros() { return centros; },
      centro,
      estadoPlaza,
      resumen,
      ocupacionObjetivo: () => 0,
      sensorDesde(plazaId) { return plazaIdx[plazaId] && plazaIdx[plazaId].t; },
      async token() { const { data } = await db.auth.getSession(); return (data.session && data.session.access_token) || CFG.SUPABASE_ANON; },

      /* cuentas */
      sesion: pub,
      async registrar({ nombre, email, pass, rut = "", num_documento = "", telefono = "", privacidad_version = "" }) {
        email = email.trim().toLowerCase();
        // RUT, documento y la versión de la política aceptada viajan con el registro (la base los guarda en el perfil)
        const { data, error } = await db.auth.signUp({ email, password: pass, options: { data: { nombre: nombre.trim(), rut, num_documento, telefono, privacidad_version } } });
        if (error) {
          if (/registered|already/i.test(error.message)) throw new Error("Ese correo ya tiene una cuenta. Inicia sesión.");
          if (/password/i.test(error.message)) throw new Error("La contraseña debe tener al menos 6 caracteres.");
          throw new Error(error.message);
        }
        if (!data.session) throw new Error("Te enviamos un correo para confirmar tu cuenta. Confírmala y luego inicia sesión.");
        await cargarPerfil(data.user);
        bus.emit("sesion");
        // El RUT no se guardó porque ya lo usa otra cuenta: se avisa en vez de seguir sin él
        if (rut && !perfil.rut) throw new Error("Ese RUT ya está registrado en otra cuenta. Revísalo en tu perfil.");
        return pub();
      },
      async entrar(email, pass) {
        const { data, error } = await db.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: pass });
        if (error) throw new Error(/confirm/i.test(error.message) ? "Confirma tu correo antes de entrar." : "Correo o contraseña incorrectos.");
        await cargarPerfil(data.user); bus.emit("sesion");
        return pub();
      },
      async entrarAdminDemo() { throw new Error("Entra con tu cuenta de administrador."); },
      async salir() { await db.auth.signOut(); perfil = null; bus.emit("sesion"); },
      async actualizarPerfil(datos) {
        if (!perfil) throw new Error("Inicia sesión");
        const permitidos = {};
        ["nombre", "telefono", "patente", "vehiculo", "rut", "num_documento", "fecha_nacimiento", "comuna",
         "vehiculo_marca", "vehiculo_modelo", "vehiculo_color"].forEach((k) => { if (datos[k] !== undefined) permitidos[k] = datos[k]; });
        ["fecha_nacimiento", "rut", "num_documento"].forEach((k) => { if (permitidos[k] === "") permitidos[k] = null; });
        const { error } = await db.from("perfiles").update(permitidos).eq("id", perfil.id);
        if (error) {
          if (/perfiles_rut_unico|duplicate/i.test(error.message)) throw new Error("Ese RUT ya está registrado en otra cuenta.");
          if (/rut_valido/i.test(error.message)) throw new Error("El RUT no es válido. Revisa el dígito verificador.");
          if (/documento_valido/i.test(error.message)) throw new Error("El número de documento debe tener 9 o 10 caracteres (está en tu cédula).");
          if (/nacimiento_valido/i.test(error.message)) throw new Error("Revisa la fecha de nacimiento (debes tener al menos 16 años).");
          throw new Error(error.message);
        }
        await cargarPerfil({ id: perfil.id, email: perfil.email }); bus.emit("sesion");
      },
      // Foto de perfil: se sube a Supabase Storage (carpeta del usuario) y la URL queda en el perfil
      async subirFoto(archivo) {
        if (!perfil) throw new Error("Inicia sesión");
        const ext = (archivo.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        const ruta = `${perfil.id}/foto-${Date.now()}.${ext}`;
        const { error } = await db.storage.from("avatares").upload(ruta, archivo, { contentType: archivo.type });   // nombre único: no hace falta reemplazar
        if (error) throw new Error(/size|large/i.test(error.message) ? "La foto debe pesar menos de 2 MB." : error.message);
        const url = db.storage.from("avatares").getPublicUrl(ruta).data.publicUrl;
        revisar(await db.from("perfiles").update({ foto_url: url }).eq("id", perfil.id));
        perfil.foto_url = url; bus.emit("sesion");
        return url;
      },
      // ---------- cuenta: contraseña, límites, mis datos y eliminar ----------
      // La app pregunta al arrancar si viene del correo de recuperación (una sola vez)
      recuperacionPendiente() { const v = recuperacionPendiente; recuperacionPendiente = false; return v; },
      async recuperarClave(email) {
        const volver = location.origin + location.pathname;
        const { error } = await db.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: volver });
        if (error && !/rate|seconds/i.test(error.message)) throw new Error(error.message);
        if (error) throw new Error("Ya te enviamos un correo hace poco. Espera un minuto antes de pedir otro.");
      },
      async cambiarClave(nueva) {
        const { error } = await db.auth.updateUser({ password: nueva });
        if (error) throw new Error(/should be different|same/i.test(error.message) ? "La contraseña nueva tiene que ser distinta de la actual." : /least|short/i.test(error.message) ? "La contraseña debe tener al menos 6 caracteres." : error.message);
      },
      async estadoLimites() { return perfil ? revisar(await db.rpc("mi_estado_reservas")) : null; },
      async misDatos() { return revisar(await db.rpc("mis_datos")); },
      async aceptarPrivacidad(version) {
        if (!perfil) return;
        revisar(await db.from("perfiles").update({ consentimiento_en: new Date().toISOString(), consentimiento_version: version }).eq("id", perfil.id));
        await cargarPerfil({ id: perfil.id, email: perfil.email });
      },
      // Derecho de supresión: borra la foto, luego la cuenta (la base deja reservas y pagos anónimos)
      async eliminarCuenta() {
        if (!perfil) throw new Error("Inicia sesión");
        const { data: fotos } = await db.storage.from("avatares").list(perfil.id);
        if (fotos && fotos.length) await db.storage.from("avatares").remove(fotos.map((f) => `${perfil.id}/${f.name}`));
        revisar(await db.rpc("eliminar_mi_cuenta"));
        await db.auth.signOut().catch(() => {});
        perfil = null; bus.emit("sesion");
      },
      // Preferencias (notificaciones, ciudad, recinto, idioma): en la base, te siguen a cualquier dispositivo
      async guardarPreferencias(cambios) {
        if (!perfil) return;
        // Se actualiza en memoria ANTES de escribir, y las escrituras van en fila (una a la vez,
        // siempre con el estado más reciente): dos cambios seguidos (ciudad y recinto) no se pisan
        perfil.preferencias = { ...(perfil.preferencias || {}), ...cambios };
        const id = perfil.id;
        colaPrefs = colaPrefs.catch(() => {}).then(async () => {
          revisar(await db.from("perfiles").update({ preferencias: perfil && perfil.id === id ? perfil.preferencias : cambios }).eq("id", id));
        });
        return colaPrefs;
      },

      /* tarjetas Oneclick (las inscribe el servidor con Transbank) */
      async tarjetas() {
        if (!perfil) return [];
        const filas = revisar(await db.from("metodos_pago").select("id, marca, tipo, ultimos4, inscrita_en").order("inscrita_en"));
        return filas.map((t) => ({ id: t.id, marca: t.marca, tipo: t.tipo, ultimos4: t.ultimos4, inscrita: ms(t.inscrita_en) }));
      },
      async guardarTarjeta() { throw new Error("Las tarjetas se inscriben con Oneclick de Transbank."); },
      async quitarTarjeta(id) { revisar(await db.from("metodos_pago").delete().eq("id", id)); },

      /* reservas */
      async misReservas() {
        if (!perfil) return [];
        const filas = revisar(await consultaMisReservas().order("creada_en", { ascending: false }).limit(50));
        return filas.map((r) => aReserva(r, perfil.email));
      },
      async reservasCentro(centroId) {
        if (!esAdmin(centroId)) return [];
        const filas = revisar(await db.from("reservas").select("*, perfiles(email)").eq("centro_id", centroId).order("creada_en", { ascending: false }).limit(200));
        return filas.map((r) => aReserva(r));
      },
      async crearReserva({ plazaId, minutos }) {
        if (!perfil) throw new Error("Necesitas una cuenta para reservar.");
        const r = revisar(await db.rpc("crear_reserva", { p_plaza_id: plazaId, p_minutos: minutos }));
        bus.emit("reservas");
        return aReserva(r, perfil.email);
      },
      // El pago lo confirma el servidor (transbank). Aquí solo se verifica.
      async confirmarPago(id) {
        const r = revisar(await db.from("reservas").select("*").eq("id", id).maybeSingle());
        if (!r) throw new Error("Reserva no encontrada");
        if (r.estado !== "confirmada" && r.estado !== "activa") throw new Error("El pago todavía no se confirma. Revisa tus reservas en un momento.");
        bus.emit("reservas");
        return aReserva(r, perfil && perfil.email);
      },
      async cancelarReserva(id) {
        const r = revisar(await db.rpc("cancelar_reserva", { p_reserva_id: id }));
        if (r.reembolso && window.PagosParkium && PagosParkium.reembolsar) {
          try { await PagosParkium.reembolsar(r); }
          catch (e) { console.warn("Reembolso pendiente:", e.message); }
        }
        bus.emit("reservas");
        return aReserva(r, perfil && perfil.email);
      },
      async marcarLlegada() { throw new Error("La llegada la detecta la cámara del recinto."); },
      async finalizarReserva(id) {
        const r = revisar(await db.rpc("finalizar_reserva", { p_reserva_id: id }));
        bus.emit("reservas");
        return aReserva(r, perfil && perfil.email);
      },

      /* administración del recinto */
      eventos(centroId, n = 40) {
        if (!centroId || !esAdmin(centroId)) return [];
        if (!eventosCache[centroId]) { eventosCache[centroId] = []; cargarEventos(centroId).catch((e) => console.warn(e.message)); }
        return eventosCache[centroId].slice(-n).reverse();
      },
      camaras(centroId) {
        if (!esAdmin(centroId)) return [];
        const c = camarasCache[centroId];
        if (!c || Date.now() - c.t > 5000) cargarCamaras(centroId).catch((e) => console.warn(e.message));
        return ((c && c.lista) || []).map((cam) => {
          const latido = ms(cam.ultimo_latido);
          return { ...cam, latido, fuente: latido && Date.now() - latido < 30000 ? "detector" : "detenida" };
        });
      },
      // Cámaras: el admin las crea, edita y elimina; el token se muestra una sola vez
      async guardarCamara(centroId, cam) {
        const fila = revisar(await db.rpc("guardar_camara", { p_centro_id: centroId, p_camara: cam }));
        await cargarCamaras(centroId); bus.emit("camaras", centroId);
        return fila;
      },
      async borrarCamara(centroId, camaraId) {
        revisar(await db.rpc("borrar_camara", { p_camara_id: camaraId }));
        await cargarCamaras(centroId); bus.emit("camaras", centroId);
      },
      // Foto o plano de fondo de un nivel (Storage "planos", carpeta del recinto; solo su admin)
      async subirFondo(centroId, nivelId, archivo) {
        const ext = (archivo.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        const ruta = `${centroId}/${nivelId}-${Date.now()}.${ext}`;
        const { error } = await db.storage.from("planos").upload(ruta, archivo, { contentType: archivo.type });
        if (error) throw new Error(/size|large/i.test(error.message) ? "La imagen debe pesar menos de 5 MB." : error.message);
        return db.storage.from("planos").getPublicUrl(ruta).data.publicUrl;
      },
      // Mapeo de cámaras: foto actual de la cámara y polígono de cada plaza sobre ella (coordenadas 0..1)
      async fotoCamara(camaraId) {
        const { data, error } = await db.from("camaras_fotos").select("imagen, ancho, alto, origen, tomada_en").eq("camara_id", camaraId).maybeSingle();
        if (error) throw new Error(error.message);
        return data ? { url: "data:image/jpeg;base64," + data.imagen, ancho: data.ancho, alto: data.alto, origen: data.origen, tomada: ms(data.tomada_en) } : null;
      },
      async guardarFotoCamara(camaraId, foto) {
        revisar(await db.rpc("guardar_foto_camara", { p_camara_id: camaraId, p_imagen: foto.imagen, p_ancho: foto.ancho, p_alto: foto.alto }));
      },
      async mapeoCamara(camaraId) {
        return revisar(await db.from("camara_plazas").select("plaza_id, poligono").eq("camara_id", camaraId));
      },
      // Mapeo de todas las cámaras activas del recinto (para el mapa de cobertura)
      async mapeosCentro(centroId) {
        const filas = revisar(await db.from("camara_plazas").select("camara_id, plaza_id, poligono, camaras!inner(centro_id, activa)")
          .eq("camaras.centro_id", centroId).eq("camaras.activa", true));
        return filas.map(({ camara_id, plaza_id, poligono }) => ({ camara_id, plaza_id, poligono }));
      },
      // Cámara de acceso: su línea de conteo y la corrección manual del conteo del nivel
      async guardarLineaCamara(centroId, camaraId, linea, dentro) {
        revisar(await db.rpc("guardar_linea_camara", { p_camara_id: camaraId, p_linea: linea, p_dentro: dentro }));
        await cargarCamaras(centroId); bus.emit("camaras", centroId);
      },
      async ajustarConteo(centroId, nivelId, ocupados) {
        revisar(await db.rpc("ajustar_conteo", { p_nivel_id: nivelId, p_ocupados: ocupados }));
        await cargarCentros(); bus.emit("centros"); bus.emit("plazas", centroId, []);
      },
      async guardarMapeoCamara(centroId, camaraId, zonas) {
        const n = revisar(await db.rpc("guardar_mapeo_camara", { p_camara_id: camaraId, p_zonas: zonas }));
        await cargarCamaras(centroId); bus.emit("camaras", centroId);
        return n;
      },
      async tokenCamara(camaraId) { return revisar(await db.rpc("nuevo_token_camara", { p_camara_id: camaraId })); },
      async recargarCamaras(centroId) { await cargarCamaras(centroId); },
      // Alertas operativas del recinto: las abiertas y las cerradas en las últimas 24 h
      async alertas(centroId) {
        if (!esAdmin(centroId)) return [];
        const desde = new Date(Date.now() - 24 * 3600e3).toISOString();
        const filas = revisar(await db.from("alertas").select("*").eq("centro_id", centroId)
          .or(`resuelta_en.is.null,resuelta_en.gte.${desde}`).order("creada_en", { ascending: false }).limit(200));
        return filas.map((a) => ({ id: a.id, tipo: a.tipo, clave: a.clave, nivel: a.nivel, mensaje: a.mensaje,
          creada: ms(a.creada_en), revisada: ms(a.revisada_en), resuelta: ms(a.resuelta_en) }));
      },
      async marcarAlertaRevisada(centroId, id) {
        revisar(await db.rpc("marcar_alerta_revisada", { p_id: id }));
        bus.emit("alertas", centroId);
      },
      // Liquidación mensual (mes = "2026-10"): cobrado para el recinto, reembolsos, neto y servicio Parkium aparte
      async liquidacion(centroId, mes) {
        return revisar(await db.rpc("liquidacion_centro", { p_centro_id: centroId, p_mes: mes + "-01" }));
      },
      // Analíticas del recinto (la base exige ser su admin)
      async analitica(centroId, desde, hasta) {
        return revisar(await db.rpc("analitica_centro", { p_centro_id: centroId, p_desde: new Date(desde).toISOString(), p_hasta: new Date(hasta).toISOString() }));
      },
      conectarDetector, desconectarDetector,
      detector() {
        // También cuenta como conectado si alguna cámara reportó hace poco
        const cams = Object.values(camarasCache).flatMap((c) => c.lista);
        const viva = cams.filter((c) => c.ultimo_latido && Date.now() - ms(c.ultimo_latido) < 30000)
          .sort((a, b) => ms(b.ultimo_latido) - ms(a.ultimo_latido))[0];
        if (!det.conectado && viva) {
          const nv = centro(viva.centro_id) && centro(viva.centro_id).niveles.find((n) => n.id === viva.nivel_id);
          return { ...det, conectado: true, activo: !!fuente, centro: viva.centro_id, nivel: nv ? nv.nombre : null, ultimo: ms(viva.ultimo_latido) };
        }
        return { ...det, activo: !!fuente };
      },
      reportarCamara() { throw new Error("En modo Supabase las cámaras reportan con su token (reportar_ocupacion)."); },
      async cambiarManual(plazaId, estado) {
        try { revisar(await db.rpc("marcar_plaza_manual", { p_plaza_id: plazaId, p_estado: estado })); }
        catch (e) { alert(e.message); }
      },
      simulacion() { return false; },   // en la base real no hay simulador
      async guardarNivel(centroId, nivel) {
        revisar(await db.rpc("guardar_nivel", { p_centro_id: centroId, p_nivel: nivel }));
        await cargarCentros(); bus.emit("centros");
      },
      async borrarNivel(centroId, nivelId) {
        revisar(await db.rpc("borrar_nivel", { p_nivel_id: nivelId }));
        await cargarCentros(); bus.emit("centros");
      },
      async guardarCentro(centroId, datos) {
        revisar(await db.rpc("guardar_centro", { p_centro_id: centroId, p_datos: datos }));
        await cargarCentros(); bus.emit("centros");
      },
      reiniciarDemo() { location.reload(); },
    };
  }

  window.ParkiumSupabase = { crear };
})();
