// Auditoría: recorre la app, el panel y la pantalla de entrada (demo y base local, celular y
// computador) y anota errores de consola, peticiones fallidas y elementos que se salen de la pantalla.
//   node e2e/auditoria.js            (con el servidor en http://localhost:5173)
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE || "http://localhost:5173";
const hallazgos = [];
const anotar = (donde, tipo, detalle) => hallazgos.push({ donde, tipo, detalle: String(detalle).slice(0, 220) });

async function vigilar(page, donde) {
  page.on("console", (m) => { if (m.type() === "error") anotar(donde(), "consola", m.text()); });
  page.on("pageerror", (e) => anotar(donde(), "excepción", e.message));
  page.on("requestfailed", (r) => { if (!/tile\.openstreetmap|router\.project-osrm|fonts\.g/.test(r.url())) anotar(donde(), "petición fallida", r.url() + " " + (r.failure() || {}).errorText); });
  page.on("response", (r) => { if (r.status() >= 400 && !/tile|osrm/.test(r.url())) anotar(donde(), "HTTP " + r.status(), r.url()); });
}

// Elementos visibles que se salen por la derecha (scroll horizontal en celular)
async function desbordes(page, donde) {
  const r = await page.evaluate(() => {
    const W = document.documentElement.clientWidth, malos = [];
    // Los carruseles (filtros, tarjetas de malls) se desplazan de lado a propósito
    const enCarrusel = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll") return true; } return false; };
    if (document.documentElement.scrollWidth > W + 1) malos.push(`la página tiene scroll horizontal (${document.documentElement.scrollWidth} > ${W})`);
    document.querySelectorAll("body *").forEach((el) => {
      const s = getComputedStyle(el); if (s.display === "none" || s.visibility === "hidden" || s.position === "fixed") return;
      const b = el.getBoundingClientRect();
      if (b.width && b.height && b.right > W + 2 && !el.closest("[style*='overflow'], .leaflet-container, svg, .plano, #spotGrid, .cob-plano, .guia-plano, .mapeo-foto, table, .an-grafico") && !enCarrusel(el)) {
        const id = el.id ? "#" + el.id : "." + [...el.classList].join(".");
        malos.push(`${el.tagName.toLowerCase()}${id} se sale ${Math.round(b.right - W)} px`);
      }
    });
    return [...new Set(malos)].slice(0, 6);
  });
  r.forEach((x) => anotar(donde, "desborde", x));
}

const clave = () => "Pk-" + Math.random().toString(36).slice(2, 12);
function rutAzar() {
  const c = String(10000000 + Math.floor(Math.random() * 14999999)); let s = 0, m = 2;
  for (let i = c.length - 1; i >= 0; i--) { s += +c[i] * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11); return c + (r === 11 ? "0" : r === 10 ? "K" : String(r));
}

async function app(browser, modo, perfil) {
  const ctx = await browser.newContext(perfil === "celular" ? { ...devices["Pixel 5"] } : { viewport: { width: 1366, height: 800 } });
  const page = await ctx.newPage(); let paso = "inicio";
  const donde = () => `app ${modo} ${perfil} · ${paso}`;
  await vigilar(page, donde);
  await page.addInitScript(() => localStorage.setItem("pk.horaDemo", JSON.stringify({ hm: "11:00", desde: Date.now() })));
  await page.goto(`${BASE}/?modo=${modo}`); await page.waitForTimeout(1500);
  await desbordes(page, donde());
  paso = "registro";
  await page.getByRole("button", { name: "Registrarse" }).click();
  await page.locator("#reg-name").fill("Auditoría Parkium");
  await page.locator("#reg-email").fill(`audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@prueba.parkium.local`);
  await page.locator("#reg-rut").fill(rutAzar());
  await page.locator("#reg-doc").fill(String(100000000 + Math.floor(Math.random() * 899999999)));
  await page.locator("#reg-acepto").check();
  const c = clave(); await page.locator("#reg-pass").fill(c); await page.locator("#reg-pass2").fill(c);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForTimeout(2500);
  if (!(await page.locator("#main-app.active").count())) { anotar(donde(), "flujo", "no entró después de registrarse"); await ctx.close(); return; }
  for (const [nombre, id] of [["Inicio", "inicio"], ["Mapa", "mapa"], ["Reservas", "reservas"], ["Perfil", "perfil"]]) {
    paso = nombre;
    const nav = page.getByRole("navigation", { name: "Navegación principal" });
    if (perfil === "celular" && await nav.count()) await nav.getByRole("button", { name: nombre }).click();
    else await page.evaluate((v) => navigateTo(v), id);
    await page.waitForTimeout(1200);
    await desbordes(page, donde());
  }
  paso = "reserva";
  await page.evaluate(() => navigateTo("inicio")); await page.waitForTimeout(600);
  const fila = page.locator('#mallsListInicio .mall-row .mall-reservar').first();
  if (await fila.count()) {
    await fila.click(); await page.waitForTimeout(1200);
    await desbordes(page, donde());
    const sig = page.locator("#step2").getByRole("button", { name: /Siguiente/ });
    if (await sig.isVisible().catch(() => false)) { await sig.click(); await page.waitForTimeout(800); await desbordes(page, donde() + " paso 3"); }
    await page.keyboard.press("Escape");
  }
  paso = "guía";
  await page.evaluate(() => { const m = CHILE_MALLS.find((x) => x.niveles && x.niveles.length > 1); if (m) abrirGuia(m.niveles[1].plazas[3].id); });
  await page.waitForTimeout(800); await desbordes(page, donde());
  await ctx.close();
}

async function panel(browser, perfil) {
  const ctx = await browser.newContext(perfil === "celular" ? { ...devices["Pixel 5"] } : { viewport: { width: 1366, height: 800 } });
  const page = await ctx.newPage(); let paso = "acceso";
  const donde = () => `panel demo ${perfil} · ${paso}`;
  await vigilar(page, donde);
  await page.goto(`${BASE}/panel.html?modo=demo`); await page.waitForTimeout(1500);
  await desbordes(page, donde());
  await page.getByRole("button", { name: "Entrar al panel" }).click(); await page.waitForTimeout(1500);
  for (const v of ["vivo", "alertas", "camaras", "reservas", "analiticas", "liquidacion", "plano", "ajustes"]) {
    paso = v;
    await page.evaluate((x) => ir(x), v); await page.waitForTimeout(1500);
    await desbordes(page, donde());
  }
  paso = "mapeo";
  await page.evaluate(() => { ir("camaras"); const k = db.camaras(recinto)[0]; abrirMapeo(k); }); await page.waitForTimeout(1200);
  await desbordes(page, donde());
  await ctx.close();
}

async function pantalla(browser) {
  for (const centro of ["utalca", "plaza-maule", "mall-curico"]) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    await vigilar(page, () => `pantalla ${centro}`);
    await page.goto(`${BASE}/pantalla.html?centro=${centro}`); await page.waitForTimeout(2500);
    await desbordes(page, `pantalla ${centro}`);
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  for (const modo of ["demo", "auto"]) for (const perfil of ["celular", "computador"]) {
    try { await app(browser, modo, perfil); } catch (e) { anotar(`app ${modo} ${perfil}`, "la auditoría falló", e.message); }
  }
  for (const perfil of ["computador", "celular"]) {
    try { await panel(browser, perfil); } catch (e) { anotar(`panel ${perfil}`, "la auditoría falló", e.message); }
  }
  await pantalla(browser);
  await browser.close();
  const unicos = [...new Map(hallazgos.map((h) => [h.tipo + h.detalle + h.donde.split(" · ")[0], h])).values()];
  console.log(`\n${unicos.length} hallazgos`);
  unicos.forEach((h) => console.log(`- [${h.tipo}] ${h.donde}: ${h.detalle}`));
})();
