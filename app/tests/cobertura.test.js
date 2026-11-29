/* Pruebas de js/cobertura.js (qué plazas ven las cámaras y dónde faltan) */
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/cobertura.js");

// Un nivel con dos filas enfrentadas por un pasillo de 6 m (A abre hacia abajo, B hacia arriba),
// una fila C espalda con espalda con B, y una fila D lejos
const fila = (letra, y, n, abre) => Array.from({ length: n }, (_, i) => ({ id: `n1-${letra}${i + 1}`, codigo: `${letra}${i + 1}`, x: 1.5 + i * 2.5, y, w: 2.5, h: 5, abre }));
const NIVEL = { id: "n1", nombre: "N1", plazas: [...fila("A", 1.5, 20, "s"), ...fila("B", 12.5, 20, "n"), ...fila("C", 17.5, 4, "s"), ...fila("D", 60, 4, "n")] };
const cuadro = (lado) => [[0.1, 0.1], [0.1 + lado, 0.1], [0.1 + lado, 0.1 + lado], [0.1, 0.1 + lado]];

test("califica cada plaza según cuántas cámaras la ven y qué tan grande se ve", () => {
  const mapeos = [
    { camara_id: "c1", plaza_id: "n1-A1", poligono: cuadro(0.1) },     // grande: buena
    { camara_id: "c2", plaza_id: "n1-A1", poligono: cuadro(0.09) },    // y la ve otra cámara: doble
    { camara_id: "c1", plaza_id: "n1-A2", poligono: cuadro(0.1) },
    { camara_id: "c1", plaza_id: "n1-A3", poligono: cuadro(0.045) },   // mediana: regular
    { camara_id: "c1", plaza_id: "n1-A4", poligono: cuadro(0.01) },    // chica (lejos): mala
  ];
  const r = C.calcular([NIVEL], mapeos, [{ id: "c1", nombre: "Cámara 1" }, { id: "c2", nombre: "Cámara 2" }]);
  assert.equal(r.plazas["n1-A1"].cobertura, "doble");
  assert.deepEqual(r.plazas["n1-A1"].camaras.map((c) => c.nombre), ["Cámara 1", "Cámara 2"]);
  assert.equal(r.plazas["n1-A2"].cobertura, "buena");
  assert.equal(r.plazas["n1-A3"].cobertura, "regular");
  assert.equal(r.plazas["n1-A4"].cobertura, "mala");
  assert.equal(r.plazas["n1-B1"].cobertura, "sin");
  const n = r.niveles[0];
  assert.equal(n.total, 48); assert.equal(n.doble + n.buena + n.regular + n.mala + n.sin, 48);
});

test("agrupa lo que falta por pasillo y sugiere cuántas cámaras y dónde", () => {
  const r = C.calcular([NIVEL], [], []);
  const zonas = r.niveles[0].zonas;
  assert.equal(zonas.reduce((s, z) => s + z.cantidad, 0), 48);
  // A y B se miran a través del pasillo: una sola zona, con las cámaras EN el pasillo (y entre 6,5 y 12,5)
  const zAB = zonas.find((z) => z.filas.includes("A"));
  assert.deepEqual(zAB.filas, ["A", "B"]); assert.equal(zAB.cantidad, 40);
  assert.equal(zAB.camarasSugeridas, 2);                                // 50 m de fila → 2 cámaras de ~30 m
  zAB.posiciones.forEach(([, y]) => assert.ok(y > 6.5 && y < 12.5, `cámara fuera del pasillo (y=${y})`));
  // C está espalda con espalda con B: no se junta con ella
  const zC = zonas.find((z) => z.filas.includes("C"));
  assert.deepEqual(zC.filas, ["C"]);
  assert.ok(zC.posiciones[0][1] > 22.5, "la cámara de C debería ir frente a la fila (hacia donde abre)");
  const zD = zonas.find((z) => z.filas.includes("D"));
  assert.equal(zD.cantidad, 4); assert.equal(zD.camarasSugeridas, 1);
});

test("una plaza bien vista no entra en las sugerencias; una mal vista sí", () => {
  const mapeos = NIVEL.plazas.filter((p) => p.codigo.startsWith("A")).map((p) => ({ camara_id: "c1", plaza_id: p.id, poligono: cuadro(0.1) }));
  mapeos.push({ camara_id: "c1", plaza_id: "n1-D1", poligono: cuadro(0.01) });   // D1 vista, pero mal
  const zonas = C.calcular([NIVEL], mapeos, [{ id: "c1", nombre: "C1" }]).niveles[0].zonas;
  assert.ok(!zonas.some((z) => z.filas.includes("A")), "sugirió cámara para una fila bien cubierta");
  assert.ok(zonas.find((z) => z.filas.includes("D")).plazas.includes("n1-D1"), "D1 se ve mal: debería contar como faltante");
});

test("un nivel medido por conteo no aparece como «sin cámara» ni pide cámaras", () => {
  const r = C.calcular([{ ...NIVEL, conteo_ocupados: 7 }], [], []);
  assert.equal(r.plazas["n1-A1"].cobertura, "conteo");
  assert.equal(r.niveles[0].conteo, 48); assert.equal(r.niveles[0].sin, 0);
  assert.equal(r.niveles[0].zonas.length, 0);
});
