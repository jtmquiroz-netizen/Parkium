// Prueba manual: mapea plazas desde el panel sobre la foto del detector y mira cómo las ocupa.
// Necesita el detector encendido (app/detector/Iniciar detector.bat) y la app en http://localhost:5173.
//   node e2e/detector-mapear.js "<link>" plazas.json [segundos]
// plazas.json: {"A1": [[x, y] ×4], ...} con x e y de 0 a 1 sobre la foto (esquinas en orden).
const { chromium } = require("@playwright/test");
const fs = require("fs");

(async () => {
  const [fuente, archivo, s] = process.argv.slice(2);
  const plazas = JSON.parse(fs.readFileSync(archivo, "utf8"));
  const seg = +(s || 40), cam = "plaza-maule-n1-cam1";
  const nav = await chromium.launch({ channel: "msedge" });
  const p = await nav.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => console.log("ERROR en la página:", e.message));
  await p.goto("http://localhost:5173/panel.html?modo=demo");
  await p.selectOption("#selRecinto", "plaza-maule");
  await p.click("text=Entrar al panel");
  await p.click("[data-vista=camaras]");
  await p.click("#btnDet");
  await p.waitForFunction(() => document.querySelector("#detTitulo").textContent.includes("conectado"), null, { timeout: 15000 });
  await p.click(`[data-cam-editar="${cam}"]`); await p.fill("#mcFuente", fuente); await p.click("#mcGuardar"); await p.waitForTimeout(600);
  await p.click(`[data-cam-vivo="${cam}"]`);
  await p.waitForFunction(() => /en vivo|reproduciendo/.test(document.querySelector("#dvInfo").textContent), null, { timeout: 60000 });
  // Mapear sobre una foto actual del detector
  await p.click(`[data-cam-mapear="${cam}"]`);
  await p.click("#mmFotoDet"); await p.waitForTimeout(1500);
  const caja = await p.locator("#mmFoto svg").boundingBox();
  for (const [cod, pts] of Object.entries(plazas)) {
    await p.click(`#mmPlazas [data-pid="plaza-maule-n1-${cod}"]`);
    for (const [x, y] of pts) await p.mouse.click(caja.x + x * caja.width, caja.y + y * caja.height);
  }
  console.log("Mapeo:", await p.textContent("#mmCuenta"));
  await p.screenshot({ path: "test-results/detector-mapeo-plazas.png" });
  await p.click("#mmGuardar"); await p.waitForTimeout(800);
  console.log("Aviso:", await p.textContent("#toast"));
  for (let t = 0; t < seg; t += 5) {
    await p.waitForTimeout(5000);
    console.log(`${t + 5}s ·`, await p.textContent("#dvInfo"), (await p.textContent("#dvError")) || "");
  }
  await p.locator(".card", { has: p.locator("#detVivo") }).screenshot({ path: "test-results/detector-mapeo-vivo.png" });
  await nav.close();
})().catch((e) => { console.error(e); process.exit(1); });
