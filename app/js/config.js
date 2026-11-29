/* ============================================================
   PARKIUM · config.js
   Elige el ambiente según dónde se abre la página:
     · localhost / 127.0.0.1 → PRUEBAS: Supabase local (`supabase start`).
     · cualquier otro lugar  → PRODUCCIÓN: el proyecto Supabase en la nube.
   Si el ambiente no tiene URL y llave, o Supabase no responde, la app
   usa el modo demo (todo simulado en este navegador).

   Para forzar el modo demo (por ejemplo, al presentar): abre la página
   con  ?modo=demo  (queda guardado). Para volver:  ?modo=auto
   ============================================================ */
(function () {
  const AMBIENTES = {
    // Llave anon de la base local (pública por diseño; la entrega `supabase status`). Sale del
    // secreto propio de supabase/config.toml: si ese secreto cambia, actualízala aquí.
    pruebas: {
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_ANON: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.9nEHeGnUz6ZU2AnDcrFW7I4ocWXpTKrNisy1_JkTRfc",
    },
    // Al crear el proyecto "parkium" en supabase.com, pega aquí su URL y
    // su llave anon (Project Settings → API). Nunca la llave service_role.
    produccion: {
      SUPABASE_URL: "",
      SUPABASE_ANON: "",
    },
  };

  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const ambiente = local ? "pruebas" : "produccion";

  let forzado = null;
  try {
    const q = new URLSearchParams(location.search).get("modo");
    if (q === "demo") localStorage.setItem("pk.modoForzado", '"demo"');
    if (q === "auto") localStorage.removeItem("pk.modoForzado");
    forzado = JSON.parse(localStorage.getItem("pk.modoForzado") || "null");
  } catch {}

  const a = AMBIENTES[ambiente];
  const conSupabase = !!(a.SUPABASE_URL && a.SUPABASE_ANON) && forzado !== "demo";

  window.PARKIUM_CONFIG = {
    AMBIENTE: ambiente,
    FORZADO_DEMO: forzado === "demo",
    // Sin proyecto en la nube, la página publicada busca el servidor encendido en el computador
    // del equipo (servidor.json, lo escribe «Iniciar servidor Parkium.bat»). Si no está, demo.
    BUSCAR_SERVIDOR: !local && !(a.SUPABASE_URL && a.SUPABASE_ANON) && forzado !== "demo",
    // "supabase" si hay URL y llave; si falla al conectar, store.js usa "demo"
    MODO: conSupabase ? "supabase" : "demo",
    SUPABASE_URL: conSupabase ? a.SUPABASE_URL : "",
    SUPABASE_ANON: conSupabase ? a.SUPABASE_ANON : "",
    // Pagos: en modo Supabase siempre los confirma el servidor (función
    // transbank, ambiente de integración). En modo demo son simulados.
    PAGOS: conSupabase ? "transbank" : "simulado",
    // Rutas reales por calles: servidor OSRM público de demostración.
    OSRM_URL: "https://router.project-osrm.org/route/v1/driving/",
  };
})();
