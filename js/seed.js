/* ============================================================
   PARKIUM · seed.js
   Recintos de demostración (Región del Maule) con el plano de cada
   nivel en metros. Todos los niveles de un recinto comparten
   la misma planta (ancho × alto) para dibujarse a la misma escala.
   ============================================================ */
(function () {
  const PLAZA_W = 2.5, PLAZA_H = 5, PASILLO = 6, M = 1.5, NUCLEO = 13;

  // Genera un nivel típico: filas de plazas enfrentadas a pasillos,
  // con núcleo de circulación (pasillo vertical + rampa) a la derecha.
  function nivel(centroId, o) {
    const id = `${centroId}-${o.nombre.toLowerCase()}`;
    const filas = o.filas || 4;                 // 2 o 4 filas
    const alto = filas === 4 ? M * 2 + PLAZA_H * 4 + PASILLO * 2 : M * 2 + PLAZA_H * 2 + PASILLO;
    const conNucleo = o.rampa || o.ascensor;
    const xFin = o.ancho - (conNucleo ? NUCLEO + 0.5 : M);
    // Superficie con dos pasillos: al fondo hay una calzada que los une (si no, media playa quedaría sin salida)
    const conector = !conNucleo && filas === 4;
    const ancho = o.ancho + (conector ? PASILLO : 0);
    const n = Math.floor((xFin - M) / PLAZA_W);
    const plazas = [], elementos = [];

    const p1 = M + PLAZA_H;                     // pasillo 1 (y)
    const filasY = filas === 4
      ? [{ l: "A", y: M, abre: "s" }, { l: "B", y: p1 + PASILLO, abre: "n" },
         { l: "C", y: p1 + PASILLO + PLAZA_H, abre: "s" }, { l: "D", y: p1 + PASILLO * 2 + PLAZA_H * 2, abre: "n" }]
      : [{ l: "A", y: M, abre: "s" }, { l: "B", y: p1 + PASILLO, abre: "n" }];
    const pasillos = filas === 4 ? [p1, p1 + PASILLO + PLAZA_H * 2] : [p1];

    filasY.forEach((f, fi) => {
      for (let i = 0; i < n; i++) {
        const num = i + 1;
        let tipo = "normal";
        const desdeDer = n - 1 - i;
        if (fi === 0 && desdeDer < (o.discapacidad ?? 2)) tipo = "discapacidad";
        if (fi === filasY.length - 1 && desdeDer < (o.electrico ?? 0)) tipo = "electrico";
        if (fi === 1 && o.familiar && desdeDer < o.familiar) tipo = "familiar";
        plazas.push({
          id: `${id}-${f.l}${num}`, codigo: `${f.l}${num}`, tipo,
          x: M + i * PLAZA_W, y: f.y, w: PLAZA_W, h: PLAZA_H, abre: f.abre,
        });
      }
    });

    pasillos.forEach((y, i) => elementos.push({
      id: `${id}-pas${i + 1}`, tipo: "pasillo", x: 0, y, w: conNucleo ? ancho - NUCLEO : ancho, h: PASILLO,
      sentido: i % 2 === 0 ? "este" : "oeste",
    }));
    if (conector) elementos.push({
      id: `${id}-vert`, tipo: "pasillo", x: o.ancho, y: pasillos[0], w: PASILLO, h: pasillos[1] + PASILLO - pasillos[0], sentido: "sur",
    });

    if (filas === 4) {
      // Columnas estructurales en la línea de respaldo B/C, cada 3 plazas
      for (let x = M + PLAZA_W * 3; x < xFin - 1; x += PLAZA_W * 3)
        elementos.push({ id: `${id}-col${Math.round(x)}`, tipo: "columna", x: x - 0.3, y: p1 + PASILLO + PLAZA_H - 0.3, w: 0.6, h: 0.6 });
    }

    if (conNucleo) {
      const nx = ancho - NUCLEO;
      const yTop = pasillos[0], yBot = pasillos[pasillos.length - 1] + PASILLO;
      elementos.push({ id: `${id}-vert`, tipo: "pasillo", x: nx, y: yTop, w: PASILLO, h: yBot - yTop, sentido: "sur" });
      if (o.ascensor) {
        elementos.push({ id: `${id}-asc`, tipo: "ascensor", x: nx, y: M, w: 3, h: PLAZA_H - 0.5, label: "Ascensor" });
        elementos.push({ id: `${id}-esc`, tipo: "escalera", x: nx + 3.2, y: M, w: 2.8, h: PLAZA_H - 0.5, label: "Escalera" });
      }
      if (o.rampa) elementos.push({
        id: `${id}-rampa`, tipo: "rampa", x: nx + PASILLO + 0.5, y: yTop, w: NUCLEO - PASILLO - 1.5, h: yBot - yTop,
        label: o.rampa,
      });
      if (o.ascensor && filas === 4) {
        elementos.push({ id: `${id}-asc2`, tipo: "escalera", x: nx, y: yBot + 0.5, w: PASILLO, h: alto - yBot - 1, label: "Escalera" });
      }
    }

    if (o.entrada) {
      elementos.push({ id: `${id}-ent`, tipo: "entrada", x: 0, y: pasillos[0], w: M, h: PASILLO, label: "Entrada" });
      elementos.push({ id: `${id}-sal`, tipo: "salida", x: 0, y: pasillos[pasillos.length - 1], w: M, h: PASILLO, label: "Salida" });
    }

    return { id, centro_id: centroId, nombre: o.nombre, orden: o.orden, ancho, alto, elementos, plazas };
  }

  const C = (o) => ({
    reservable: true, minutos_llegada: [15, 20, 30], apertura: "10:00", cierre: "21:00",
    techado: false, conectado: true, fuente: "", cargo_servicio: 0, cargo_reserva: 100, mantencion_mensual: 150000, ...o,
  });
  // Recinto real que todavía NO tiene cámaras de Parkium: solo nombre, dirección y ubicación
  // verificadas (OpenStreetMap). Sin plano ni cupos inventados: aparece como "Próximamente".
  const P = (o) => C({ conectado: false, reservable: false, tarifa_min: 0, adelanto: 0, niveles: () => [], ...o });

  const centros = [
    C({ id: "utalca", nombre: "Universidad de Talca", alias: "Campus Talca", tipo: "campus",
        ciudad: "Talca", region: "Maule", direccion: "Av. Lircay s/n", lat: -35.40577, lng: -71.63460, fuente: "OpenStreetMap (27 oct 2026)",
        tarifa_min: 0, adelanto: 500, apertura: "07:00", cierre: "22:00", piloto: true,
        niveles: (id) => [nivel(id, { nombre: "Central", orden: 1, ancho: 66, filas: 4, entrada: true, discapacidad: 3 })] }),
    C({ id: "plaza-maule", nombre: "Mall Plaza Maule", tipo: "mall", ciudad: "Talca", region: "Maule",
        direccion: "Av. Circunvalación 30 Oriente 1055", lat: -35.43288, lng: -71.62971, tarifa_min: 15, adelanto: 1000, fuente: "OpenStreetMap (27 oct 2026)",
        cierre: "22:00", techado: true,
        niveles: (id) => [
          nivel(id, { nombre: "N1", orden: 1, ancho: 70, filas: 4, entrada: true, rampa: "Rampa a N2", ascensor: true, electrico: 3 }),
          nivel(id, { nombre: "N2", orden: 2, ancho: 70, filas: 4, rampa: "Rampa N1 · N3", ascensor: true, familiar: 4 }),
          nivel(id, { nombre: "N3", orden: 3, ancho: 70, filas: 4, rampa: "Rampa a N2", ascensor: true }),
        ] }),
    C({ id: "portal-centro", nombre: "Portal Centro Talca", tipo: "mall", ciudad: "Talca", region: "Maule",
        direccion: "1 Sur 1537", lat: -35.42747, lng: -71.65467, tarifa_min: 10, adelanto: 1000, cierre: "20:00", fuente: "OpenStreetMap (27 oct 2026)",
        niveles: (id) => [nivel(id, { nombre: "Superficie", orden: 1, ancho: 44, filas: 2, entrada: true })] }),
    C({ id: "mall-curico", nombre: "Mall Curicó", tipo: "mall", ciudad: "Curicó", region: "Maule",
        direccion: "Av. Bernardo O'Higgins 201", lat: -34.99081, lng: -71.24416, tarifa_min: 12, adelanto: 1000, fuente: "OpenStreetMap (27 oct 2026)",
        techado: true,
        niveles: (id) => [
          nivel(id, { nombre: "N1", orden: 1, ancho: 58, filas: 4, entrada: true, rampa: "Rampa a N2", ascensor: true, electrico: 2 }),
          nivel(id, { nombre: "N2", orden: 2, ancho: 58, filas: 4, rampa: "Rampa a N1", ascensor: true }),
        ] }),
    C({ id: "lider-curico", nombre: "Líder Curicó", tipo: "retail", ciudad: "Curicó", region: "Maule",
        direccion: "Carmen 1090", lat: -34.97776, lng: -71.23896, tarifa_min: 0, adelanto: 500, apertura: "08:30", cierre: "22:00", fuente: "OpenStreetMap (27 oct 2026)",
        niveles: (id) => [nivel(id, { nombre: "Superficie", orden: 1, ancho: 60, filas: 4, entrada: true, familiar: 0 })] }),
    C({ id: "sodimac-curico", nombre: "Sodimac Curicó", tipo: "retail", ciudad: "Curicó", region: "Maule",
        direccion: "Av. Carlos Condell 1192", lat: -34.97676, lng: -71.22116, tarifa_min: 0, adelanto: 500, apertura: "09:00", cierre: "21:00", fuente: "OpenStreetMap (27 oct 2026)",
        niveles: (id) => [nivel(id, { nombre: "Superficie", orden: 1, ancho: 48, filas: 4, entrada: true })] }),
    C({ id: "plaza-linares", nombre: "Plaza Linares", tipo: "mall", ciudad: "Linares", region: "Maule",
        direccion: "Valentín Letelier 678", lat: -35.8462, lng: -71.5966, tarifa_min: 8, adelanto: 1000,
        cierre: "20:30",
        niveles: (id) => [nivel(id, { nombre: "Superficie", orden: 1, ancho: 50, filas: 2, entrada: true })] }),

    // ---------- Próximamente: recintos reales sin cámaras de Parkium todavía ----------
    // Horario solo cuando OpenStreetMap lo trae; si no, el habitual del rubro (a confirmar con el recinto).
    P({ id: "jumbo-talca", nombre: "Jumbo Talca", tipo: "retail", ciudad: "Talca", region: "Maule",
        direccion: "Sector El Arenal (junto a Easy, El Arenal 411)", lat: -35.42965, lng: -71.67133, apertura: "09:00", cierre: "22:00", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "go-florida-talca", nombre: "Mall Go Florida (Sodimac · Tottus)", tipo: "mall", ciudad: "Talca", region: "Maule",
        direccion: "Av. Colín 0635", lat: -35.44356, lng: -71.68761, apertura: "08:30", cierre: "20:30", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "paseo-las-rastras", nombre: "Paseo Las Rastras", tipo: "mall", ciudad: "Talca", region: "Maule",
        direccion: "Sector Las Rastras", lat: -35.43200, lng: -71.60856, fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "hospital-regional-talca", nombre: "Hospital Regional de Talca", tipo: "otro", ciudad: "Talca", region: "Maule",
        direccion: "1 Norte 1990", lat: -35.42660, lng: -71.64638, apertura: "00:00", cierre: "23:59", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "ucm-talca", nombre: "Universidad Católica del Maule", alias: "Campus San Miguel", tipo: "campus", ciudad: "Talca", region: "Maule",
        direccion: "Av. San Miguel (campus San Miguel)", lat: -35.43428, lng: -71.61900, apertura: "07:30", cierre: "22:00", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "mall-valle-curico", nombre: "Mall Valle Curicó", tipo: "mall", ciudad: "Curicó", region: "Maule",
        direccion: "Manuel Montt 455", lat: -34.98223, lng: -71.24117, apertura: "10:00", cierre: "20:00", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "tottus-curico", nombre: "Tottus Curicó", tipo: "retail", ciudad: "Curicó", region: "Maule",
        direccion: "Carmen 1220", lat: -34.97620, lng: -71.23924, apertura: "08:30", cierre: "22:00", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "hospital-curico", nombre: "Hospital San Juan de Dios de Curicó", tipo: "otro", ciudad: "Curicó", region: "Maule",
        direccion: "Archipiélago Juan Fernández 1890", lat: -34.97916, lng: -71.21252, apertura: "00:00", cierre: "23:59", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "sodimac-linares", nombre: "Sodimac Linares", tipo: "retail", ciudad: "Linares", region: "Maule",
        direccion: "Av. Aníbal León Bustos 0376", lat: -35.84467, lng: -71.60930, apertura: "09:00", cierre: "21:00", fuente: "OpenStreetMap (27 oct 2026)" }),
    P({ id: "lider-linares", nombre: "Líder Linares", tipo: "retail", ciudad: "Linares", region: "Maule",
        direccion: "Av. Aníbal León Bustos 0221", lat: -35.84332, lng: -71.60623, apertura: "08:30", cierre: "22:00", fuente: "OpenStreetMap (27 oct 2026)" }),
  ];

  window.PARKIUM_SEED = {
    generarNivel: nivel,
    centros: () => centros.map((c) => ({ ...c, niveles: c.niveles(c.id) })),
    camaras: (centro) => centro.niveles.map((nv, i) => ({
      id: `${nv.id}-cam${i + 1}`, centro_id: centro.id, nivel_id: nv.id,
      nombre: `Cámara ${nv.nombre} · ${nv.plazas.length} plazas`, activa: true,
    })),
  };
})();
