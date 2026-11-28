/* ============================================================
   PARKIUM · homografia.js
   Pasa puntos del plano (metros, visto desde arriba) a la foto de una cámara
   (perspectiva). Con 4 puntos iguales marcados en ambos lados se calcula la
   transformación del suelo, y con ella se dibujan solas todas las plazas
   del plano sobre la foto. Lo usa el panel (Cámaras → Mapear).
   ============================================================ */
(function (raiz) {
  // Resuelve A·x = b (8×8) por eliminación de Gauss con pivoteo parcial
  function resolver(A, b) {
    const n = b.length, M = A.map((fila, i) => [...fila, b[i]]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let f = c + 1; f < n; f++) if (Math.abs(M[f][c]) > Math.abs(M[piv][c])) piv = f;
      if (Math.abs(M[piv][c]) < 1e-12) return null;              // puntos alineados: no hay solución
      [M[c], M[piv]] = [M[piv], M[c]];
      for (let f = 0; f < n; f++) {
        if (f === c) continue;
        const k = M[f][c] / M[c][c];
        for (let j = c; j <= n; j++) M[f][j] -= k * M[c][j];
      }
    }
    return M.map((fila, i) => fila[n] / fila[i]);
  }

  /** calcular(origen, destino): 4 pares de puntos [x, y] → matriz 3×3, o null si 3 de ellos están alineados. */
  function calcular(origen, destino) {
    if (origen.length !== 4 || destino.length !== 4) throw new Error("Se necesitan 4 puntos en cada lado.");
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = origen[i], [u, v] = destino[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = resolver(A, b);
    return h ? [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]] : null;
  }

  /** aplicar(H, [x, y]) → [u, v]; null si el punto queda detrás de la cámara (fuera del "horizonte"). */
  function aplicar(H, [x, y]) {
    const w = H[2][0] * x + H[2][1] * y + H[2][2];
    if (w <= 1e-9) return null;
    return [(H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w];
  }

  /** Las 4 esquinas de una plaza del plano (en metros), con su giro si está en diagonal. */
  function esquinasPlaza(p) {
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2, a = (p.ang || 0) * Math.PI / 180;
    return [[p.x, p.y], [p.x + p.w, p.y], [p.x + p.w, p.y + p.h], [p.x, p.y + p.h]].map(([x, y]) => [
      cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
      cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
    ]);
  }

  const area = (pol) => Math.abs(pol.reduce((s, p, i) => { const q = pol[(i + 1) % pol.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

  /**
   * proyectarPlazas(H, plazas, {margen}) → [{plaza_id, codigo, poligono}] en coordenadas 0..1 de la foto.
   * Solo deja las que caen casi enteras dentro de la foto y no quedan deformadas (detrás de la
   * cámara, o tan lejos que miden menos de un punto).
   */
  function proyectarPlazas(H, plazas, o = {}) {
    const margen = o.margen ?? 0.03;
    const out = [];
    plazas.forEach((p) => {
      const pol = esquinasPlaza(p).map((q) => aplicar(H, q));
      if (pol.some((q) => !q)) return;
      const dentro = pol.filter(([u, v]) => u >= -margen && u <= 1 + margen && v >= -margen && v <= 1 + margen).length;
      if (dentro < 4 || area(pol) < 0.00002) return;
      out.push({ plaza_id: p.id, codigo: p.codigo, poligono: pol.map(([u, v]) => [Math.round(Math.min(1.04, Math.max(-0.04, u)) * 1e4) / 1e4, Math.round(Math.min(1.04, Math.max(-0.04, v)) * 1e4) / 1e4]) });
    });
    return out;
  }

  const api = { calcular, aplicar, esquinasPlaza, proyectarPlazas, area };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.Homografia = api;
})(typeof window !== "undefined" ? window : globalThis);
