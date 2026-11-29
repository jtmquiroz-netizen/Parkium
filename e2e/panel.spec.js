// Panel del recinto (modo demo): lo que promete el plan de negocios.
const { test, expect } = require("@playwright/test");
const path = require("path");

test.use({ viewport: { width: 1400, height: 950 }, isMobile: false, hasTouch: false });

async function entrar(page) {
  await page.goto("/panel.html?modo=demo");
  await page.getByRole("button", { name: "Entrar al panel" }).click();
}

test("las analíticas muestran la rotación (autos por plaza al día)", async ({ page }) => {
  await entrar(page);
  await page.locator('[data-vista="analiticas"]').click();
  const kpis = page.locator("#anKpis");
  await expect(kpis).toContainText("Rotación");
  await expect(kpis).toContainText("Autos por plaza al día");
});

test("la foto para mapear una cámara no se guarda en ningún lado", async ({ page }) => {
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await entrar(page);
  await page.locator('[data-vista="camaras"]').click();
  await page.locator("[data-cam-mapear]").first().click();
  await expect(page.locator("#mmSub")).toContainText("no se guarda");
  // Sube una captura: sirve para marcar, pero no queda guardada
  await page.setInputFiles("#mmArchivo", path.join(__dirname, "../app/icons/icon-512.png"));
  await expect(page.locator("#mmFoto img, #mmFoto svg image").first()).toBeVisible();
  const conFoto = await page.evaluate(() => Object.keys(localStorage).filter((k) => /foto/i.test(k)));
  expect(conFoto).toEqual([]);
  // Al volver a abrir, la foto ya no está
  await page.locator("#mmCancelar").click();
  await page.locator("[data-cam-mapear]").first().click();
  await expect(page.locator("#mmSub")).toHaveText("La foto no se guarda: solo se usa mientras marcas las plazas");
  expect(errores).toEqual([]);
});
