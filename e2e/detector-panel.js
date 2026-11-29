// Prueba manual del detector manejado desde el panel (necesita el detector encendido:
// app/detector/Iniciar detector.bat, y el servidor de la app en http://localhost:5173).
//   node e2e/detector-panel.js "<link de la cámara>" [segundos]
// Entra al panel en modo demo (Plaza Maule), conecta el detector, pega el link en la Cámara N1,
// toca «▶ En vivo», espera y guarda capturas en test-results/detector-panel-*.png
const { chromium } = require("@playwright/test");

(async () => {
  const fuente = process.argv[2] || "https://www.youtube.com/watch?v=RzbrBOXhNsw";
  const seg = +(process.argv[3] || 25);
  const nav = await chromium.launch({ channel: "msedge" });
  const p = await nav.newPage({ viewport: { width: 1400, height: 1000 } });
  p.on("pageerror", (e) => console.log("ERROR en la página:", e.message));
  await p.goto("http://localhost:5173/panel.html?modo=demo");
  await p.selectOption("#selRecinto", "plaza-maule");
  await p.click("text=Entrar al panel");
  await p.click("[data-vista=camaras]");
  await p.click("#btnDet");
  await p.waitForFunction(() => document.querySelector("#detTitulo").textContent.includes("conectado"), null, { timeout: 15000 });
  console.log("Detector:", await p.textContent("#detSub"));
  // Link de la cámara en «Editar»
  await p.click("[data-cam-editar=\"plaza-maule-n1-cam1\"]");
  await p.fill("#mcFuente", fuente);
  await p.click("#mcGuardar");
  await p.waitForTimeout(600);
  await p.click("[data-cam-vivo=\"plaza-maule-n1-cam1\"]");
  await p.waitForTimeout(800); console.log("Aviso:", await p.textContent("#toast"));
  await p.waitForSelector("#detVivo:not([hidden])", { timeout: 15000 });
  for (let t = 0; t < seg; t += 5) {
    await p.waitForTimeout(5000);
    console.log(`${t + 5}s ·`, await p.textContent("#dvInfo"), (await p.textContent("#dvError")) || "");
  }
  await p.locator(".card", { has: p.locator("#detVivo") }).screenshot({ path: "test-results/detector-panel-vivo.png" });
  // Foto del detector para mapear
  await p.click("[data-cam-mapear=\"plaza-maule-n1-cam1\"]");
  await p.click("#mmFotoDet");
  await p.waitForTimeout(1500);
  console.log("Mapeo:", (await p.textContent("#mmError")) || "foto tomada");
  await p.screenshot({ path: "test-results/detector-panel-mapeo.png" });
  await nav.close();
})().catch((e) => { console.error(e); process.exit(1); });
