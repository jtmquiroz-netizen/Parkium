// Recorridos completos de la app del conductor.
// · Modo demo: no necesita la base (todo ocurre en el navegador), así que corre siempre.
// · Modo base local: solo si Supabase local está encendido (npx supabase start).
const { test, expect } = require("@playwright/test");

const clave = () => "Pk-" + Math.random().toString(36).slice(2, 12);

// Modo demo con la hora fija en 11:00, para que los recintos estén abiertos a cualquier hora
async function abrirDemo(page) {
  await page.addInitScript(() => {
    localStorage.setItem("pk.horaDemo", JSON.stringify({ hm: "11:00", desde: Date.now() }));
  });
  await page.goto("/?modo=demo");
}

// RUT al azar con dígito verificador correcto (módulo 11)
function rutAzar() {
  const cuerpo = String(10000000 + Math.floor(Math.random() * 14999999));
  let s = 0, m = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { s += +cuerpo[i] * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return cuerpo + (r === 11 ? "0" : r === 10 ? "K" : String(r));
}

async function registrar(page) {
  await page.getByRole("button", { name: "Registrarse" }).click();
  await page.locator("#reg-name").fill("Prueba E2E");
  await page.locator("#reg-email").fill(`e2e-${Date.now()}@prueba.parkium.local`);
  await page.locator("#reg-rut").fill(rutAzar());
  await page.locator("#reg-doc").fill(String(100000000 + Math.floor(Math.random() * 899999999)));
  await page.locator("#reg-acepto").check();
  const c = clave();
  await page.locator("#reg-pass").fill(c);
  await page.locator("#reg-pass2").fill(c);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.locator("#main-app")).toHaveClass(/active/);
}

test.describe("modo demo", () => {
  test("buscar, reservar, pagar, llegar y salir", async ({ page }) => {
    await abrirDemo(page);
    await registrar(page);

    // Buscar el recinto: los resultados quedan justo bajo el buscador
    await page.locator("#inicioSearch").fill("Curicó");
    await expect(page.locator("#mallsTitle")).toHaveText("Resultados para «Curicó»");
    const fila = page.locator('#mallsListInicio .mall-row[data-id="mall-curico"]');
    await expect(fila).toBeVisible();
    const buscador = await page.locator(".inicio-search").boundingBox();
    const lista = await page.locator(".inicio-mall-section").boundingBox();
    expect(lista.y).toBeLessThan(buscador.y + 200);

    // "Reservar" en la fila: salta directo al paso de la plaza
    await fila.locator(".mall-reservar").click();
    await expect(page.locator("#newResModal")).toHaveClass(/open/);
    await expect(page.locator("#step2")).toBeVisible();
    await expect(page.locator("#resPlazaBox")).toContainText("Plaza");
    await page.locator("#step2").getByRole("button", { name: /Siguiente/ }).click();

    // Paso 3: pagar el adelanto con Webpay (pasarela de prueba de la demo)
    await expect(page.locator("#step3")).toBeVisible();
    await expect(page.locator("#ccParking")).toHaveText("Mall Curicó");
    await page.getByRole("button", { name: /Pagar .* y reservar/ }).click();
    await page.locator("#btnAprobarWp").click();

    // La reserva queda confirmada, con su cuenta regresiva
    await expect(page.locator("#screen-reservas")).toHaveClass(/active/);
    await expect(page.locator("#screen-reservas")).toContainText("Mall Curicó");
    await expect(page.locator(".res-timer, .res-countdown").first()).toBeVisible();

    // La cámara detecta el auto: la reserva pasa a "en uso"
    await page.getByRole("button", { name: /Simular llegada/ }).click();
    await expect(page.getByRole("button", { name: /Terminar y salir/ })).toBeVisible();

    // Terminar: pasa al historial
    await page.getByRole("button", { name: /Terminar y salir/ }).click();
    await expect(page.locator("#screen-reservas")).toContainText(/Pagado \$/);
  });

  test("la cuenta fija de la demo entra en cualquier navegador y puede reservar", async ({ page }) => {
    await abrirDemo(page);
    await page.locator("#login-email").fill("demo.conductor@parkium.cl");
    await page.locator("#login-pass").fill("ParkiumDemo2026");
    await page.locator("#login-btn").click();
    await expect(page.locator("#main-app")).toHaveClass(/active/);
    // Primer ingreso en este navegador: acepta la política de privacidad
    await page.getByRole("button", { name: "Acepto", exact: true }).click();
    // Perfil completo: puede reservar sin que le pida RUT ni documento
    await page.locator("#inicioSearch").fill("Curicó");
    await page.locator('#mallsListInicio .mall-row[data-id="mall-curico"] .mall-reservar').click();
    await expect(page.locator("#step2")).toBeVisible();
  });

  test("barra de navegación inferior y ciudad coherente con el recinto", async ({ page }) => {
    await abrirDemo(page);
    await registrar(page);
    const barra = page.getByRole("navigation", { name: "Navegación principal" });
    await expect(barra).toBeVisible();
    await barra.getByRole("button", { name: "Reservas" }).click();
    await expect(page.locator("#screen-reservas")).toHaveClass(/active/);
    await expect(barra.getByRole("button", { name: "Reservas" })).toHaveAttribute("aria-current", "page");
    await barra.getByRole("button", { name: "Inicio" }).click();

    // Al elegir un recinto de otra ciudad, la ciudad de arriba cambia a la suya
    await page.locator("#inicioSearch").fill("Linares");
    await page.locator('#mallsListInicio .mall-row[data-id="plaza-linares"] .mall-row-name').click();
    await expect(page.locator("#locationText")).toHaveText("Linares, Chile");
  });

  test("plano con zoom", async ({ page }) => {
    await abrirDemo(page);
    await registrar(page);
    const plano = page.locator("#spotGrid svg");
    await plano.scrollIntoViewIfNeeded();
    const ancho = async () => (await plano.boundingBox()).width;
    const inicial = await ancho();
    await page.getByRole("button", { name: "Acercar" }).click();
    expect(await ancho()).toBeGreaterThan(inicial);
    await page.getByRole("button", { name: "Ver el nivel completo" }).click();
    const completo = await ancho();
    const visible = await page.locator("#spotGrid").evaluate((e) => e.clientWidth);
    expect(completo).toBeLessThanOrEqual(visible + 1);
  });

  test("guía dentro del estacionamiento: de la entrada a la plaza, pasando por la rampa", async ({ page }) => {
    await abrirDemo(page);
    await registrar(page);
    await page.evaluate(() => {
      const m = CHILE_MALLS.find((x) => x.id === "plaza-maule");
      abrirGuia(m.niveles.find((n) => n.nombre === "N2").plazas.find((p) => p.codigo === "B7").id);
    });
    const guia = page.locator("#guiaModal");
    await expect(guia).toHaveClass(/open/);
    await expect(guia.locator(".guia-tramo")).toHaveCount(2);
    await expect(guia.locator(".pk-ruta")).toHaveCount(2);
    await expect(guia).toContainText("Sube por la rampa hasta el nivel N2");
    await expect(guia.locator(".guia-meta")).toHaveText("Tu plaza B7 queda a la izquierda");
    // El plano cabe en la ventana (sin cortarse a la derecha)
    const plano = guia.locator(".guia-plano").first();
    expect(await plano.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  });

  test("teclado y lectores de pantalla", async ({ page }) => {
    await abrirDemo(page);
    await registrar(page);
    // El menú se abre con Enter (antes era un div que solo respondía al toque)
    const menu = page.getByRole("button", { name: "Abrir menú" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".sidebar")).toHaveClass(/open/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".sidebar")).not.toHaveClass(/open/);
    await expect(menu).toBeFocused();
    // Los modales se anuncian como ventanas y reciben el foco
    await page.getByRole("button", { name: "Notificaciones" }).first().click();
    const dialogo = page.getByRole("dialog", { name: /Notificaciones/ });
    await expect(dialogo).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement.closest("#notifModal"))).toBe(true);
  });
});

test.describe("perfil", () => {
  test("el registro pide un RUT válido y el perfil lo muestra", async ({ page }) => {
    await abrirDemo(page);
    await page.getByRole("button", { name: "Registrarse" }).click();
    await page.locator("#reg-name").fill("Rut Malo");
    await page.locator("#reg-email").fill(`rut-${Date.now()}@prueba.parkium.local`);
    await page.locator("#reg-rut").fill("123456789");           // dígito verificador incorrecto
    await expect(page.locator("#reg-rut")).toHaveValue("12.345.678-9");
    await page.locator("#reg-doc").fill("123456789");
    await page.locator("#reg-pass").fill("clave-123456");
    await page.locator("#reg-pass2").fill("clave-123456");
    // Sin aceptar la política de privacidad no se puede crear la cuenta
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page.locator("#main-app")).not.toHaveClass(/active/);
    await page.locator("#reg-acepto").check();
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page.locator("#reg-error")).toContainText("RUT no es válido");
    await page.locator("#reg-rut").fill("123456785");           // ahora sí
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page.locator("#main-app")).toHaveClass(/active/);
    await page.getByRole("navigation", { name: "Navegación principal" }).getByRole("button", { name: "Perfil" }).click();
    await expect(page.locator("#profileRut")).toHaveText("RUT 12.345.678-5");
    await expect(page.locator("#perfilIncompleto")).toBeHidden();
  });
});

test.describe("con la base local (Supabase)", () => {
  test.beforeEach(async ({ request }) => {
    const ok = await request.get("http://127.0.0.1:54321/rest/v1/", { timeout: 3000 }).then((r) => r.status() < 500).catch(() => false);
    test.skip(!ok, "Supabase local no está encendido (npx supabase start)");
  });

  test("sin internet avisa que los cupos pueden estar viejos, y al volver se actualiza", async ({ page, context }) => {
    await page.goto("/?modo=auto");
    await registrar(page);
    await expect.poll(() => page.evaluate(() => Parkium.db.modo)).toBe("supabase");
    await expect.poll(() => page.evaluate(() => Parkium.db.conexion().estado)).toBe("en_vivo");

    await context.setOffline(true);
    const aviso = page.locator("#conexionAviso");
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText("Sin conexión");
    await expect(page.locator("#liveTagLista")).toContainText("Sin actualizar");

    await context.setOffline(false);
    await expect(aviso).toBeHidden({ timeout: 20000 });
    await expect(page.locator("#toast")).toContainText("Conectado de nuevo");
  });

  test("solo recibe en vivo los recintos de la ciudad que mira", async ({ page }) => {
    await page.goto("/?modo=auto");
    await registrar(page);
    await page.evaluate(() => selectCity("Curicó"));
    await expect.poll(() => page.evaluate(() => Parkium.db.foco())).toEqual(["lider-curico", "mall-curico", "sodimac-curico"]);
    await page.evaluate(() => selectCity("Talca"));
    await expect.poll(() => page.evaluate(() => Parkium.db.foco())).toEqual(["plaza-maule", "portal-centro", "utalca"]);
  });
});
