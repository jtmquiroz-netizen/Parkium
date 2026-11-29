// Prueba manual: dos cámaras encendidas a la vez en el detector, manejadas desde el panel.
// Necesita el detector encendido (app/detector/Iniciar detector.bat) y la app en http://localhost:5173.
//   node e2e/detector-multicamara.js
const { chromium } = require("@playwright/test");
const path = require("path");

const CAMARAS = {
  "plaza-maule-n1-cam1": "https://www.youtube.com/watch?v=RzbrBOXhNsw",                                   // mall en vivo
  "plaza-maule-n2-cam2": path.resolve(__dirname, "../app/detector/pruebas/video/estacionamiento.webm"),  // video grabado
};

(async () => {
  const nav = await chromium.launch({ channel: "msedge" });
  const p = await nav.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => console.log("ERROR en la página:", e.message));
  await p.goto("http://localhost:5173/panel.html?modo=demo");
  await p.selectOption("#selRecinto", "plaza-maule");
  await p.click("text=Entrar al panel");
  await p.click("[data-vista=camaras]");
  await p.click("#btnDet");
  await p.waitForFunction(() => document.querySelector("#detTitulo").textContent.includes("conectado"), null, { timeout: 15000 });
  for (const [cam, fuente] of Object.entries(CAMARAS)) {
    await p.click(`[data-cam-editar="${cam}"]`); await p.fill("#mcFuente", fuente); await p.click("#mcGuardar"); await p.waitForTimeout(600);
    await p.click(`[data-cam-vivo="${cam}"]`); await p.waitForTimeout(800);
  }
  await p.waitForTimeout(20000);
  const det = await p.evaluate(async () => (await fetch("http://127.0.0.1:8765/config")).json());
  for (const c of det.camaras) console.log(`${c.camara.nombre}: ${c.estado} · IA ${c.analisis_seg}/s · ${c.autos} vehículos · error: ${c.error || "–"}`);
  console.log("Botones:", await p.$$eval("[data-cam-vivo]", (b) => b.map((x) => x.textContent).join(" | ")));
  for (const cam of Object.keys(CAMARAS)) {
    await p.click(`[data-cam-vivo="${cam}"]`); await p.waitForTimeout(2500);
    console.log("Mostrando:", await p.textContent("#dvCam"), "·", await p.textContent("#dvInfo"));
    await p.locator("#detVivo").screenshot({ path: `test-results/multicamara-${cam}.png` });
  }
  await nav.close();
})().catch((e) => { console.error(e); process.exit(1); });
