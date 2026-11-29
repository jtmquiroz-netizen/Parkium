/* Pruebas de js/homografia.js (proyección del plano sobre la foto de una cámara) */
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../js/homografia.js");

const cerca = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test("los 4 puntos marcados caen exactamente donde se marcaron", () => {
  const plano = [[0, 0], [10, 0], [10, 5], [0, 5]];
  const foto = [[0.3, 0.4], [0.6, 0.38], [0.75, 0.7], [0.15, 0.72]];      // trapecio: perspectiva
  const M = H.calcular(plano, foto);
  plano.forEach((p, i) => { const q = H.aplicar(M, p); cerca(q[0], foto[i][0]); cerca(q[1], foto[i][1]); });
});

test("respeta la perspectiva: lo lejano se ve más chico y las rectas siguen rectas", () => {
  // Una fila de 4 plazas iguales vista en perspectiva (el fondo más angosto)
  const M = H.calcular([[0, 0], [10, 0], [10, 5], [0, 5]], [[0.35, 0.3], [0.65, 0.3], [0.8, 0.8], [0.2, 0.8]]);
  const ancho = (y) => H.aplicar(M, [10, y])[0] - H.aplicar(M, [0, y])[0];
  assert.ok(ancho(0) < ancho(5), "el fondo debería verse más angosto");
  // El punto medio en el plano NO es el punto medio en la foto (está más cerca del fondo)
  const medio = H.aplicar(M, [5, 2.5]);
  assert.ok(medio[1] < 0.55, "el centro del plano debería verse más arriba que el centro de la foto");
  // Tres puntos alineados en el plano siguen alineados en la foto
  const [a, b, c] = [[0, 1], [5, 3], [10, 5]].map((p) => H.aplicar(M, p));
  cerca((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), 0, 1e-9);
});

test("tres puntos alineados no forman una proyección", () => {
  assert.equal(H.calcular([[0, 0], [1, 0], [2, 0], [0, 1]], [[0, 0], [1, 0], [2, 0], [0, 1]]), null);
});

test("proyecta las plazas del plano y descarta las que quedan fuera de la foto", () => {
  // La foto ve solo la parte x 0..10 del plano
  const M = H.calcular([[0, 0], [10, 0], [10, 5], [0, 5]], [[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]]);
  const plazas = [
    { id: "a", codigo: "A1", x: 0, y: 0, w: 2.5, h: 5 },
    { id: "b", codigo: "A2", x: 2.5, y: 0, w: 2.5, h: 5, ang: 30 },         // en diagonal
    { id: "c", codigo: "A9", x: 30, y: 0, w: 2.5, h: 5 },                    // fuera de la foto
  ];
  const out = H.proyectarPlazas(M, plazas);
  assert.deepEqual(out.map((z) => z.codigo), ["A1", "A2"]);
  cerca(out[0].poligono[0][0], 0.1, 1e-4); cerca(out[0].poligono[2][1], 0.8, 1e-4);
  // La plaza girada mantiene su área (un giro no la agranda)
  const sinGiro = H.area(H.esquinasPlaza({ x: 0, y: 0, w: 2.5, h: 5 })), conGiro = H.area(H.esquinasPlaza(plazas[1]));
  cerca(sinGiro, conGiro, 1e-9);
});
