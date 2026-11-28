/* ============================================================
   PARKIUM · pagos.js
   Cobro del adelanto de la reserva con Transbank:
     · Webpay Plus: pago único con débito, crédito o prepago.
     · Oneclick Mall: el conductor inscribe su tarjeta una vez y
       luego reserva con un toque.
   Las llaves de Transbank NUNCA van en el navegador: el front llama
   a la Edge Function supabase/functions/transbank, que habla con
   Transbank. En modo "simulado" todo ocurre en este navegador.
   ============================================================ */
(function () {
  const CFG = window.PARKIUM_CONFIG;
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  // Pagos reales solo si el motor Supabase quedó funcionando (si cayó al
  // modo demo, todo vuelve a ser simulado).
  const real = () => CFG.PAGOS === "transbank" && CFG.SUPABASE_URL && window.Parkium && Parkium.db && Parkium.db.modo === "supabase";

  async function llamar(ruta, cuerpo) {
    const token = window.Parkium && Parkium.db && Parkium.db.token ? await Parkium.db.token() : CFG.SUPABASE_ANON;
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/transbank/${ruta}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: CFG.SUPABASE_ANON },
      body: JSON.stringify(cuerpo || {}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "No pudimos conectar con el medio de pago. Intenta de nuevo.");
    return j;
  }

  // Transbank recibe el token en un formulario POST hacia su URL
  function irA(url, campo, token) {
    const f = document.createElement("form");
    f.method = "POST"; f.action = url;
    const i = document.createElement("input");
    i.type = "hidden"; i.name = campo; i.value = token;
    f.appendChild(i); document.body.appendChild(f); f.submit();
  }

  window.PagosParkium = {
    get modo() { return real() ? "transbank" : "simulado"; },

    /** Webpay Plus. Real: redirige a Transbank. Simulado: la UI muestra la pasarela de prueba. */
    async webpay(reserva) {
      if (!real()) return { simulado: true };
      const r = await llamar("webpay/crear", { reserva_id: reserva.id, volver_a: location.origin + location.pathname });
      if (r.sin_cobro) return { ok: true, metodo: "sin_cobro", autorizacion: r.autorizacion };   // recinto sin adelanto
      irA(r.url, "token_ws", r.token);
      return { redirigido: true };
    },

    /** Oneclick: cobra el adelanto a una tarjeta ya inscrita. */
    async oneclick(reserva, tarjeta) {
      if (!real()) {
        await espera(1100);
        return { ok: true, metodo: "oneclick", autorizacion: String(100000 + Math.floor(Math.random() * 899999)), ultimos4: tarjeta.ultimos4, marca: tarjeta.marca };
      }
      const r = await llamar("oneclick/cobrar", { reserva_id: reserva.id, tarjeta_id: tarjeta.id });
      if (!r.ok) throw new Error(r.error || "La tarjeta fue rechazada. Prueba con otro medio de pago.");
      return { ok: true, metodo: "oneclick", autorizacion: r.autorizacion, ultimos4: tarjeta.ultimos4, marca: tarjeta.marca };
    },

    /** Inscripción Oneclick. Real: redirige a Transbank. Simulado: la UI elige una tarjeta de prueba. */
    async inscribir() {
      if (!real()) return { simulado: true };
      const { url_webpay, token } = await llamar("oneclick/inscribir", { volver_a: location.origin + location.pathname });
      irA(url_webpay, "TBK_TOKEN", token);
      return { redirigido: true };
    },

    async quitar(tarjeta) {
      if (real()) await llamar("oneclick/eliminar", { tarjeta_id: tarjeta.id });
    },

    /** Anula el pago (adelanto + servicio) cuando se cancela dentro de los primeros 5 minutos. */
    async reembolsar(reserva) {
      if (real()) return llamar("reembolsar", { reserva_id: reserva.id });
      return { ok: true, simulado: true };
    },

    /** Lee el resultado al volver de Transbank (?pago=ok&reserva=… o ?inscripcion=ok). */
    retorno() {
      const q = new URLSearchParams(location.search);
      const r = { pago: q.get("pago"), reserva: q.get("reserva"), inscripcion: q.get("inscripcion"), motivo: q.get("motivo") };
      if (r.pago || r.inscripcion) history.replaceState(null, "", location.pathname + (q.get("centro") ? "?centro=" + q.get("centro") : ""));
      return r;
    },

    // Tarjetas de prueba para el modo simulado (no se ingresan números reales)
    tarjetasPrueba: [
      { marca: "Visa", tipo: "Crédito", ultimos4: "6623" },
      { marca: "Mastercard", tipo: "Crédito", ultimos4: "8181" },
      { marca: "Redcompra", tipo: "Débito", ultimos4: "4005" },
    ],
  };
})();
