// Prueba manual: la página publicada (github.io) usando el servidor encendido en este computador,
// ANTES de publicar: el navegador de prueba recibe el código local y un servidor.json con los túneles.
//   node e2e/servidor-publicado.js [<url túnel base> <url túnel detector> <llave anon>]
//   (sin argumentos usa los del servidor.json publicado: el servidor tiene que estar encendido)
const { chromium } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

let [base, detector, anon] = process.argv.slice(2);
const APP = path.resolve(__dirname, "../app");
const PAGINA = "https://jtmquiroz-netizen.github.io/Parkium/";

(async () => {
  if (!base) {
    const s = await (await fetch(PAGINA + "servidor.json?t=" + Date.now())).json();
    if (!s.activo) throw new Error("El servidor no está encendido (servidor.json dice activo: false)");
    ({ SUPABASE_URL: base, DETECTOR_URL: detector, SUPABASE_ANON: anon } = s);
  }
  const nav = await chromium.launch({ channel: "msedge" });
  const ctx = await nav.newContext({ viewport: { width: 1400, height: 950 }, serviceWorkers: "block" });
  await ctx.route(PAGINA + "**", (route) => {
    const u = new URL(route.request().url());
    const rel = u.pathname.replace("/Parkium/", "") || "index.html";
    if (rel === "servidor.json")
      return route.fulfill({ json: { activo: true, SUPABASE_URL: base, SUPABASE_ANON: anon, DETECTOR_URL: detector } });
    const f = path.join(APP, rel);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ path: f });
    return route.continue();
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("ERROR en la página:", e.message));

  // App del conductor: debe usar la base del servidor (no la demo)
  await p.goto(PAGINA);
  await p.waitForTimeout(4000);
  console.log("App →", await p.evaluate(() => ({ modo: window.Parkium.db && window.Parkium.db.modo, url: window.PARKIUM_CONFIG.SUPABASE_URL })));

  // Panel: el detector del servidor se conecta solo por su túnel
  await p.goto(PAGINA + "panel.html");
  await p.waitForTimeout(4000);
  console.log("Panel →", await p.evaluate(() => ({ modo: window.Parkium.db && window.Parkium.db.modo, detector: document.querySelector("#detUrl").value,
                                                     estado: document.querySelector("#detTitulo").textContent })));
  const r = await p.evaluate(async (d) => (await fetch(d + "/config")).json(), detector);
  console.log("Detector por el túnel →", r.camaras.length, "cámaras,", r.base ? "con base" : "sin base");
  await p.screenshot({ path: "test-results/servidor-panel.png" });
  await nav.close();
})().catch((e) => { console.error(e); process.exit(1); });
