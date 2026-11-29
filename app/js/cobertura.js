/* ============================================================
   PARKIUM · cobertura.js
   ¿Qué plazas ve cada cámara, y qué tan bien? Con el mapeo de las cámaras
   (polígonos de 0 a 1 sobre su foto) se califica cada plaza del plano y se
   agrupan las que nadie ve bien, para sugerir dónde poner cámaras.
   Lo usa el panel (Cámaras → Cobertura).
   ============================================================ */
(function (raiz) {
  // Una plaza se ve bien si en la foto (≈1280×720) mide al menos ~60×60 px; regular desde ~33×33 px.
  // Más chica, el detector la confunde o la pierde. (Proporción del área de la foto.)
  const AREA_BUENA = 0.004, AREA_REGULAR = 0.0012;
  const JUNTAR_M = 6;          // plazas a menos de esta distancia (centros, en metros) forman una misma zona
  const LARGO_POR_CAMARA = 30; // metros de fila que una cámara cubre bien en altura

  const area = (pol) => Math.abs(pol.reduce((s, p, i) => { const q = pol[(i + 1) % pol.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const calidad = (pol) => { const a = area(pol); return a >= AREA_BUENA ? "buena" : a >= AREA_REGULAR ? "regular" : "mala"; };
  const ORDEN = { buena: 3, regular: 2, mala: 1 };

  /**
   * calcular(niveles, mapeos, camaras)
   *   niveles: [{id, nombre, plazas: [{id, codigo, x, y, w, h}]}]
   *   mapeos:  [{camara_id, plaza_id, poligono}]   (solo de cámaras activas)
   *   camaras: [{id, nombre}]
   * → { plazas: {id: {nivel, camaras: [{id, nombre, calidad}], nivelCobertura}}, niveles: [{id, nombre, total, buena, regular, mala, sin, zonas: [...]}] }
   *   nivelCobertura: "doble" (2+ cámaras, al menos una buena) | "buena" | "regular" | "mala" | "sin"
   *                   | "conteo" (el nivel se mide contando autos en su acceso: se sabe cuántas, no cuáles)
   */
  function calcular(niveles, mapeos, camaras) {
    const nombreCam = Object.fromEntries((camaras || []).map((c) => [c.id, c.nombre]));
    const porPlaza = {};
    (mapeos || []).forEach((m) => {
      (porPlaza[m.plaza_id] = porPlaza[m.plaza_id] || []).push({ id: m.camara_id, nombre: nombreCam[m.camara_id] || m.camara_id, calidad: calidad(m.poligono) });
    });
    const plazas = {}, resumen = [];
    niveles.forEach((nv) => {
      const r = { id: nv.id, nombre: nv.nombre, total: nv.plazas.length, doble: 0, buena: 0, regular: 0, mala: 0, sin: 0, conteo: 0, zonas: [] };
      nv.plazas.forEach((p) => {
        const cams = (porPlaza[p.id] || []).sort((a, b) => ORDEN[b.calidad] - ORDEN[a.calidad]);
        const mejor = cams[0] ? cams[0].calidad : "sin";
        let nivel = cams.length >= 2 && mejor === "buena" ? "doble" : mejor;
        // Nivel medido por conteo en su acceso: se sabe cuántas libres hay aunque no se vea la plaza
        if (nv.conteo_ocupados != null && ["sin", "mala"].includes(nivel)) nivel = "conteo";
        plazas[p.id] = { nivel: nv.id, camaras: cams, cobertura: nivel };
        r[nivel]++;
      });
      // Zonas sin cobertura útil (sin cámara o solo vistas "mal"), para sugerir cámaras
      const faltan = nv.plazas.filter((p) => ["sin", "mala"].includes(plazas[p.id].cobertura));
      r.zonas = agrupar(faltan).map((grupo) => describirZona(grupo));
      resumen.push(r);
    });
    return { plazas, niveles: resumen };
  }

  // ¿Dos plazas pueden quedar bajo la misma cámara? Vecinas en la misma fila (mismo lado), o
  // enfrentadas a través de un pasillo (una abre hacia la otra). Dos filas espalda con espalda
  // no se juntan: una cámara entre ellas solo vería los parachoques traseros.
  const CRUZA_PASILLO_M = 9;
  function juntables(a, b) {
    const ca = [a.x + a.w / 2, a.y + a.h / 2], cb = [b.x + b.w / 2, b.y + b.h / 2];
    const mismaFila = (a.abre || "s") === (b.abre || "s");
    if (mismaFila) return Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) <= JUNTAR_M;
    // Enfrentadas: la de arriba abre hacia abajo ("s") y la de abajo hacia arriba ("n"), con el pasillo entre medio
    const [arriba, abajo] = a.y <= b.y ? [a, b] : [b, a];
    if (arriba.abre === "s" && abajo.abre === "n") {
      const pasillo = abajo.y - (arriba.y + arriba.h);
      return pasillo >= 0 && pasillo <= CRUZA_PASILLO_M && Math.abs(ca[0] - cb[0]) <= JUNTAR_M;
    }
    const [izq, der] = a.x <= b.x ? [a, b] : [b, a];
    if (izq.abre === "e" && der.abre === "o") {
      const pasillo = der.x - (izq.x + izq.w);
      return pasillo >= 0 && pasillo <= CRUZA_PASILLO_M && Math.abs(ca[1] - cb[1]) <= JUNTAR_M;
    }
    return false;
  }

  function agrupar(lista) {
    const padre = lista.map((_, i) => i);
    const raizDe = (i) => (padre[i] === i ? i : (padre[i] = raizDe(padre[i])));
    for (let i = 0; i < lista.length; i++)
      for (let j = i + 1; j < lista.length; j++)
        if (juntables(lista[i], lista[j])) padre[raizDe(i)] = raizDe(j);
    const grupos = {};
    lista.forEach((p, i) => (grupos[raizDe(i)] = grupos[raizDe(i)] || []).push(p));
    return Object.values(grupos).sort((a, b) => b.length - a.length);
  }

  // Resumen de una zona: qué filas, cuántas plazas, dónde y cuántas cámaras harían falta
  function describirZona(grupo) {
    const x1 = Math.min(...grupo.map((p) => p.x)), x2 = Math.max(...grupo.map((p) => p.x + p.w));
    const y1 = Math.min(...grupo.map((p) => p.y)), y2 = Math.max(...grupo.map((p) => p.y + p.h));
    const filas = [...new Set(grupo.map((p) => (p.codigo.match(/^[A-Za-z]+/) || [""])[0].toUpperCase()))].filter(Boolean).sort();
    const horizontal = x2 - x1 >= y2 - y1, largo = horizontal ? x2 - x1 : y2 - y1;
    const n = Math.max(1, Math.ceil(largo / LARGO_POR_CAMARA));
    // La cámara va en el pasillo: entre las dos filas si son enfrentadas, o frente a la fila si es una sola
    const lados = [...new Set(grupo.map((p) => p.abre || "s"))];
    let linea = horizontal ? (y1 + y2) / 2 : (x1 + x2) / 2;
    if (lados.length === 1) linea = { s: y2 + 3, n: y1 - 3, e: x2 + 3, o: x1 - 3 }[lados[0]];
    const posiciones = Array.from({ length: n }, (_, i) => {
      const t = (i + 0.5) / n;
      return horizontal ? [x1 + (x2 - x1) * t, linea] : [linea, y1 + (y2 - y1) * t];
    });
    const codigos = grupo.map((p) => p.codigo).sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    return { plazas: grupo.map((p) => p.id), cantidad: grupo.length, filas, desde: codigos[0], hasta: codigos[codigos.length - 1],
             caja: [x1, y1, x2, y2], camarasSugeridas: n, posiciones };
  }

  const api = { calcular, calidad, area, AREA_BUENA, AREA_REGULAR };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.Cobertura = api;
})(typeof window !== "undefined" ? window : globalThis);
