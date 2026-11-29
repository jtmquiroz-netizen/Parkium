/* ============================================================
   PARKIUM · guia.js
   Guía dentro del estacionamiento: el camino por los pasillos desde
   la entrada (o el ascensor) hasta una plaza, y las indicaciones
   paso a paso ("avanza 24 m", "gira a la derecha", "sube por la rampa").
   Usa el mismo plano en metros que dibuja plano-oscuro.js.
   ============================================================ */
window.GuiaParkium = (function () {
  const CELDA = 0.5;   // resolución de la grilla (m)

  // Zonas por donde se puede circular: pasillos, entrada, salida y rampas
  // (las rampas y los núcleos se ensanchan un poco para unirlos al pasillo)
  function zonas(nv, peaton) {
    const z = [];
    nv.elementos.forEach((e) => {
      if (["pasillo", "entrada", "salida"].includes(e.tipo)) z.push(e);
      if (e.tipo === "rampa") z.push({ x: e.x - 1, y: e.y, w: e.w + 2, h: e.h });
      if (peaton && (e.tipo === "ascensor" || e.tipo === "escalera")) z.push({ x: e.x - 1, y: e.y - 1, w: e.w + 2, h: e.h + 2 });
    });
    return z;
  }

  function grilla(nv, peaton) {
    const cols = Math.ceil(nv.ancho / CELDA) + 1, filas = Math.ceil(nv.alto / CELDA) + 1;
    const libre = new Uint8Array(cols * filas);
    zonas(nv, peaton).forEach((r) => {
      for (let i = Math.max(0, Math.floor(r.x / CELDA)); i <= Math.min(cols - 1, Math.floor((r.x + r.w) / CELDA)); i++)
        for (let j = Math.max(0, Math.floor(r.y / CELDA)); j <= Math.min(filas - 1, Math.floor((r.y + r.h) / CELDA)); j++)
          libre[j * cols + i] = 1;
    });
    return { cols, filas, libre };
  }

  // Celda transitable más cercana a un punto (búsqueda en anillos)
  function celdaCercana(g, x, y) {
    const ci = Math.round(x / CELDA), cj = Math.round(y / CELDA);
    for (let r = 0; r < 60; r++)
      for (let di = -r; di <= r; di++)
        for (let dj = -r; dj <= r; dj++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di, j = cj + dj;
          if (i >= 0 && j >= 0 && i < g.cols && j < g.filas && g.libre[j * g.cols + i]) return [i, j];
        }
    return null;
  }

  // A* en 4 direcciones; devuelve los puntos (m) del camino ya simplificado (solo las esquinas)
  function camino(nv, desde, hasta, peaton) {
    const g = grilla(nv, peaton);
    const a = celdaCercana(g, desde[0], desde[1]), b = celdaCercana(g, hasta[0], hasta[1]);
    if (!a || !b) return [desde, hasta];
    const key = (i, j) => j * g.cols + i, h = (i, j) => Math.abs(i - b[0]) + Math.abs(j - b[1]);
    const costo = new Map([[key(...a), 0]]), previo = new Map(), abiertos = [[h(...a), a[0], a[1]]];
    let llegado = false;
    while (abiertos.length) {
      let m = 0; for (let k = 1; k < abiertos.length; k++) if (abiertos[k][0] < abiertos[m][0]) m = k;
      const [, i, j] = abiertos.splice(m, 1)[0];
      if (i === b[0] && j === b[1]) { llegado = true; break; }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= g.cols || nj >= g.filas || !g.libre[key(ni, nj)]) continue;
        // Pequeño castigo por girar: prefiere caminos rectos (como maneja la gente)
        const p = previo.get(key(i, j)), giro = p !== undefined && (p % g.cols - i !== -di || Math.floor(p / g.cols) - j !== -dj) ? 0.6 : 0;
        const c = costo.get(key(i, j)) + 1 + giro;
        if (c < (costo.get(key(ni, nj)) ?? Infinity)) {
          costo.set(key(ni, nj), c); previo.set(key(ni, nj), key(i, j));
          abiertos.push([c + h(ni, nj), ni, nj]);
        }
      }
    }
    if (!llegado) return [desde, hasta];
    const celdas = [];
    for (let k = key(...b); k !== undefined; k = previo.get(k)) celdas.unshift([(k % g.cols) * CELDA, Math.floor(k / g.cols) * CELDA]);
    // Deja solo las esquinas
    const pts = [celdas[0]];
    for (let n = 1; n < celdas.length - 1; n++) {
      const [x0, y0] = pts[pts.length - 1], [x1, y1] = celdas[n], [x2, y2] = celdas[n + 1];
      if ((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1) !== 0) pts.push(celdas[n]);
    }
    pts.push(celdas[celdas.length - 1]);
    return pts;
  }

  const centro = (e) => [e.x + e.w / 2, e.y + e.h / 2];
  // Punto del pasillo frente a la plaza (por donde se abre)
  const frente = (p) => [p.x + p.w / 2, p.abre === "n" ? p.y - 1.5 : p.y + p.h + 1.5];
  const largo = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  // Convierte el camino en indicaciones. y crece hacia abajo: producto cruz > 0 = a la derecha
  function indicaciones(pts, plaza, inicio) {
    const pasos = [inicio];
    let i = 0;
    while (i < pts.length - 1) {
      const d = Math.round(largo(pts[i], pts[i + 1]));
      if (i === 0) { if (d >= 2) pasos.push(`Avanza ${d} m por el pasillo`); }
      else {
        const [ax, ay] = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]], [bx, by] = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
        const lado = ax * by - ay * bx > 0 ? "derecha" : "izquierda";
        pasos.push(d >= 2 ? `Gira a la ${lado} y avanza ${d} m` : `Gira a la ${lado}`);
      }
      i++;
    }
    if (plaza) {
      const n = pts.length, [px, py] = pts[n - 1], [qx, qy] = n > 1 ? pts[n - 2] : [px - 1, py];
      const [cx, cy] = centro(plaza), cruz = (px - qx) * (cy - py) - (py - qy) * (cx - px);
      pasos.push(`Tu plaza ${plaza.codigo} queda a la ${cruz > 0 ? "derecha" : "izquierda"}`);
    }
    return pasos;
  }

  /**
   * paraPlaza(centro, plazaId, { peaton }) → { tramos: [{ nivelId, puntos }], pasos: [texto], nivel, plaza }
   *  · en auto (por defecto): desde la entrada del recinto; si la plaza está en otro nivel, pasa por la rampa
   *  · peaton: desde el ascensor o la escalera del nivel de la plaza ("¿dónde dejé mi auto?")
   */
  function paraPlaza(c, plazaId, o = {}) {
    const niveles = [...c.niveles].sort((a, b) => a.orden - b.orden);
    const nv = niveles.find((n) => n.plazas.some((p) => p.id === plazaId)); if (!nv) return null;
    const plaza = nv.plazas.find((p) => p.id === plazaId), meta = frente(plaza);
    if (o.peaton) {
      const acceso = nv.elementos.find((e) => e.tipo === "ascensor") || nv.elementos.find((e) => e.tipo === "escalera") || nv.elementos.find((e) => e.tipo === "entrada");
      const desde = acceso ? centro(acceso) : [0, nv.alto / 2];
      const pts = camino(nv, desde, meta, true);
      const inicio = acceso ? `Sal del ${acceso.tipo === "ascensor" ? "ascensor" : acceso.tipo === "escalera" ? "la escalera" : "acceso"} en el nivel ${nv.nombre}` : `Ve al nivel ${nv.nombre}`;
      return { tramos: [{ nivelId: nv.id, puntos: pts }], pasos: indicaciones(pts, plaza, inicio), nivel: nv, plaza };
    }
    const baseN = niveles.find((n) => n.elementos.some((e) => e.tipo === "entrada")) || niveles[0];
    const entrada = baseN.elementos.find((e) => e.tipo === "entrada");
    const inicio = entrada ? centro(entrada) : [0, baseN.alto / 2];
    if (baseN.id === nv.id) {
      const pts = camino(nv, inicio, meta);
      return { tramos: [{ nivelId: nv.id, puntos: pts }], pasos: indicaciones(pts, plaza, `Entra por ${entrada && entrada.label ? entrada.label.toLowerCase() : "la entrada"}`), nivel: nv, plaza };
    }
    // Otro nivel: hasta la rampa en el de entrada, y desde la rampa en el de la plaza
    const rampaBase = baseN.elementos.find((e) => e.tipo === "rampa"), rampaDest = nv.elementos.find((e) => e.tipo === "rampa");
    const pts1 = camino(baseN, inicio, rampaBase ? centro(rampaBase) : [baseN.ancho, baseN.alto / 2]);
    const pts2 = camino(nv, rampaDest ? centro(rampaDest) : [nv.ancho, nv.alto / 2], meta);
    const pasos1 = indicaciones(pts1, null, "Entra al estacionamiento");
    const sube = nv.orden > baseN.orden ? "Sube" : "Baja";
    const pasos2 = indicaciones(pts2, plaza, `${sube} por la rampa hasta el nivel ${nv.nombre}`);
    return { tramos: [{ nivelId: baseN.id, puntos: pts1 }, { nivelId: nv.id, puntos: pts2 }], pasos: [...pasos1, ...pasos2], nivel: nv, plaza };
  }

  return { paraPlaza, camino };
})();
