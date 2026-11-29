// Prueba manual: panel con la base local (Supabase) → «▶ En vivo» genera el token de la cámara,
// el detector lo recibe y escribe en la base. Necesita `npx supabase start`, el detector
// (servicio.py con PARKIUM_SUPABASE_URL/ANON, p. ej. con «Iniciar servidor Parkium.bat») y la app en :5173.
// Usa la cuenta de administrador de UTalca de supabase/cuentas-prueba.local.txt (no se imprime).
//   node e2e/detector-base.js [link]
const { chromium } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const linea = fs.readFileSync(path.resolve(__dirname, "../supabase/cuentas-prueba.local.txt"), "utf8")
  .split(/\r?\n/).find((l) => l.startsWith("admin utalca"));
const [email, clave] = linea.split(":").slice(1).join(":").split("/").map((s) => s.trim());
const link = process.argv[2] || "https://www.youtube.com/watch?v=RzbrBOXhNsw";
const CAM = "utalca-central-cam1";

(async () => {
  const nav = await chromium.launch({ channel: "msedge" });
  const p = await nav.newPage({ viewport: { width: 1400, height: 950 } });
  p.on("pageerror", (e) => console.log("ERROR en la página:", e.message));
  await p.goto("http://localhost:5173/panel.html?modo=auto");
  await p.fill("#accEmail", email); await p.fill("#accPass", clave); await p.click("#btnEntrar");
  await p.waitForSelector("[data-vista=camaras]", { state: "visible", timeout: 20000 });
  console.log("Modo:", await p.evaluate(() => window.Parkium.db.modo));
  await p.click("[data-vista=camaras]");
  if (!(await p.evaluate(() => window.Parkium.db.detector().conectado))) { await p.click("#btnDet"); }
  await p.waitForFunction(() => document.querySelector("#detTitulo").textContent.includes("conectado"), null, { timeout: 15000 });
  await p.click(`[data-cam-editar="${CAM}"]`); await p.fill("#mcFuente", link); await p.click("#mcGuardar"); await p.waitForTimeout(1500);
  await p.click(`[data-cam-vivo="${CAM}"]`);
  await p.waitForTimeout(25000);
  console.log("Panel:", await p.textContent("#dvInfo"), (await p.textContent("#dvError")) || "");
  await nav.close();
})().catch((e) => { console.error(e); process.exit(1); });
