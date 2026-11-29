// Pruebas de punta a punta de Parkium (app del conductor en un navegador de verdad).
// Usa el Edge instalado en el computador (channel "msedge"): no hay que descargar navegadores.
// Correr:  npm run test:e2e
const { defineConfig, devices } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "e2e",
  timeout: 45000,
  expect: { timeout: 8000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5180",
    channel: "msedge",
    ...devices["Pixel 5"],          // tamaño y comportamiento de celular
    trace: "retain-on-failure",
  },
  // Servidor propio en otro puerto, para no chocar con el de desarrollo (5173)
  webServer: {
    command: "python -m http.server 5180 --directory app",
    url: "http://localhost:5180/index.html",
    reuseExistingServer: true,
    timeout: 20000,
  },
});
