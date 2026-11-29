/* ============================================================
   PARKIUM · plano-oscuro.js
   Dibuja el mapa de espacios de un nivel (estilo de la app: asfalto,
   pasillos con línea amarilla, autos estacionados y plazas «P»).
   Lo usan la app del conductor y el panel del recinto.
   Las medidas del nivel están en metros (js/seed.js).
   ============================================================ */
window.PlanoOscuro = (function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const TIPO = { discapacidad: 'accesible', electrico: 'carga eléctrica', familiar: 'familiar' };

  /**
   * svg(nivel, o) → texto SVG
   * o: estadoDe(id) · anchoPx · pxMin · mia (id de tu plaza) · filtro · nombre
   *    accion(plaza, estado) → atributos de la zona de toque ('' = sin toque)
   */
  function svg(nv, o) {
  const PAD = 1.4, W = nv.ancho + PAD * 2, H = nv.alto + PAD * 2;
  const k = Math.max((o.anchoPx || 300) / W, o.pxMin || 0);
  const mia = o.mia;
  const f = (o.filtro || '').toLowerCase().replace('-', '');
  let s = `<svg viewBox="${-PAD} ${-PAD} ${W} ${H}" width="${Math.round(W * k)}" height="${Math.round(H * k)}" xmlns="http://www.w3.org/2000/svg" style="display:block" role="group" aria-label="Mapa de espacios ${esc(o.nombre || '')} nivel ${esc(nv.nombre)}">`;
  s += `<defs><pattern id="rayas" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".25" height="1.2" fill="#2a3b58"/></pattern><linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1b1b1b"/><stop offset="100%" stop-color="#202020"/></linearGradient><linearGradient id="laneGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2b2b2b"/><stop offset="100%" stop-color="#252525"/></linearGradient><linearGradient id="carBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#484848"/><stop offset="100%" stop-color="#333"/></linearGradient><filter id="glowG" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".15" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><pattern id="rampaPat" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".6" height="1.2" fill="#e8b800" opacity=".18"/></pattern></defs>`;
  s += `<rect x="${-PAD}" y="${-PAD}" width="${W}" height="${H}" fill="url(#bgGrad)"/>`;

  // Imagen de fondo (foto o plano del recinto) para calcar: solo en el editor del panel
  if (o.fondo && nv.fondo && nv.fondo.url) {
    const fd = nv.fondo, an = +fd.ancho || nv.ancho;
    s += `<image href="${esc(fd.url)}" x="${+fd.x || 0}" y="${+fd.y || 0}" width="${an}" height="${an * 4}" preserveAspectRatio="xMinYMin meet" opacity="${fd.opacidad ?? .45}" pointer-events="none"/>`;
  }
  // Bloques sin estacionamiento (locales, jardineras, muros): dan la forma real del edificio
  nv.elementos.filter(e => e.tipo === 'bloque').forEach(e => {
    s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#0d1526" stroke="#2a3b58" stroke-width=".12"/>`;
    s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="url(#rayas)" opacity=".5"/>`;
    if (e.label && e.w >= 3) s += `<text x="${e.x + e.w / 2}" y="${e.y + e.h / 2}" text-anchor="middle" dominant-baseline="middle" fill="#5570a0" font-size="${Math.min(1.1, e.h / 3)}" font-weight="700" font-family="sans-serif">${esc(e.label)}</text>`;
  });
  // Pasillos, rampas, núcleos y columnas
  nv.elementos.forEach(e => {
    if (e.tipo === 'pasillo') {
      s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="url(#laneGrad)"/>`;
      if (e.w >= e.h) {
        const cy = e.y + e.h / 2;
        for (let x = e.x + 1; x < e.x + e.w - 1.5; x += 2.4) s += `<rect x="${x}" y="${cy - .1}" width="1.3" height=".2" fill="#e8b800" rx=".1" opacity=".65"/>`;
        const flecha = e.sentido === 'oeste' ? '◀' : '▶';
        for (let x = e.x + 8; x < e.x + e.w - 4; x += 16) s += `<text x="${x}" y="${cy + 1.35}" text-anchor="middle" fill="#e8b800" font-size="1.2" opacity=".45" font-family="sans-serif">${flecha}</text>`;
      } else {
        const cx = e.x + e.w / 2;
        for (let y = e.y + 1; y < e.y + e.h - 1.5; y += 2.4) s += `<rect x="${cx - .1}" y="${y}" width=".2" height="1.3" fill="#e8b800" rx=".1" opacity=".65"/>`;
      }
    } else if (e.tipo === 'rampa') {
      s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#262626" stroke="#354f72" stroke-width=".12"/><rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="url(#rampaPat)"/>`;
      s += `<text x="${e.x + e.w / 2}" y="${e.y + e.h / 2}" transform="rotate(-90 ${e.x + e.w / 2} ${e.y + e.h / 2})" text-anchor="middle" dominant-baseline="middle" fill="#8aa0c0" font-size=".95" font-weight="700" letter-spacing=".15" font-family="sans-serif">${esc((e.label || 'Rampa').toUpperCase())}</text>`;
    } else if (e.tipo === 'ascensor' || e.tipo === 'escalera') {
      s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#162035" stroke="#354f72" stroke-width=".12" rx=".3"/>`;
      s += `<text x="${e.x + e.w / 2}" y="${e.y + e.h / 2 - .2}" text-anchor="middle" dominant-baseline="middle" font-size="1.5">${e.tipo === 'ascensor' ? '🛗' : '🪜'}</text>`;
      if (e.w >= 4) s += `<text x="${e.x + e.w / 2}" y="${e.y + e.h - .5}" text-anchor="middle" fill="#5570a0" font-size=".6" font-weight="700" font-family="sans-serif">${e.tipo === 'ascensor' ? 'ASCENSOR' : 'ESCALERA'}</text>`;
    } else if (e.tipo === 'columna') {
      s += `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#3a3a3a"/>`;
    }
  });
  // Muro perimetral con la entrada y la salida abiertas
  s += `<rect x="0" y="0" width="${nv.ancho}" height="${nv.alto}" fill="none" stroke="#354f72" stroke-width=".35"/>`;
  nv.elementos.filter(e => e.tipo === 'entrada' || e.tipo === 'salida').forEach(e => {
    s += `<rect x="-.4" y="${e.y + .3}" width="1" height="${e.h - .6}" fill="url(#laneGrad)"/>`;
    const ent = e.tipo === 'entrada';
    s += `<text x="${e.x + e.w + .6}" y="${e.y + (ent ? 1.4 : e.h - .6)}" fill="${ent ? '#00c97a' : '#8aa0c0'}" font-size=".85" font-weight="800" letter-spacing=".2" font-family="sans-serif">${ent ? '➜ ENTRADA' : 'SALIDA ⬅'}</text>`;
  });

  // Plazas
  nv.plazas.forEach(p => {
    const estado = o.estadoDe(p.id);
    const clic = o.accion ? o.accion(p, estado) : '';
    const coincide = !f || p.codigo.toLowerCase().includes(f);
    const x = p.x, y = p.y, w = p.w, h = p.h;
    const esMia = p.id === mia;
    // Plaza en diagonal: se gira sobre su centro (estacionamiento en ángulo, como en los malls)
    const giro = p.ang ? ` transform="rotate(${p.ang} ${x + w / 2} ${y + h / 2})"` : '';
    s += `<g class="lot-spot" data-id="${p.id}" opacity="${coincide ? 1 : .22}"${giro}>`;
    // líneas de demarcación (abiertas hacia el pasillo)
    const ab = p.abre;
    s += `<path d="${ab === 'n' ? `M${x} ${y} L${x} ${y + h} L${x + w} ${y + h} L${x + w} ${y}` : `M${x} ${y + h} L${x} ${y} L${x + w} ${y} L${x + w} ${y + h}`}" fill="none" stroke="#fff" stroke-width=".08" opacity=".25"/>`;
    const cx = x + w / 2, cy = y + h / 2;
    const icono = p.tipo === 'discapacidad' ? '♿' : p.tipo === 'electrico' ? '⚡' : p.tipo === 'familiar' ? '👶' : '';
    if (estado === 'libre') {
      s += `<rect x="${x + .12}" y="${y + .12}" width="${w - .24}" height="${h - .24}" fill="#00c97a0e" stroke="#00c97a" stroke-width=".12" rx=".2" filter="url(#glowG)"/>`;
      if (icono) s += `<text x="${cx}" y="${cy - .3}" text-anchor="middle" dominant-baseline="middle" font-size="1.1" opacity=".75" pointer-events="none">${icono}</text>`;
      else s += `<text x="${cx}" y="${cy - .1}" text-anchor="middle" dominant-baseline="middle" fill="#00c97a" font-size="1.15" font-weight="900" font-family="sans-serif" pointer-events="none">P</text>`;
      s += `<text x="${cx}" y="${y + h - .6}" text-anchor="middle" fill="#00c97a" font-size=".56" font-weight="700" font-family="sans-serif" opacity=".85" pointer-events="none">${p.codigo}</text>`;
    } else if (estado === 'reservada') {
      const col = esMia ? '#ff8a20' : '#4a9eff';
      s += `<rect x="${x + .12}" y="${y + .12}" width="${w - .24}" height="${h - .24}" fill="${col}14" stroke="${col}" stroke-width=".14" rx=".2"/>`;
      s += `<text x="${cx}" y="${cy - .1}" text-anchor="middle" dominant-baseline="middle" fill="${col}" font-size="1.15" font-weight="900" font-family="sans-serif">${esMia ? '★' : 'R'}</text>`;
      s += `<text x="${cx}" y="${y + h - .6}" text-anchor="middle" fill="${col}" font-size=".56" font-weight="700" font-family="sans-serif" opacity=".85">${esMia ? 'TU PLAZA' : p.codigo}</text>`;
    } else {
      // Auto estacionado (dibujo original, escalado a metros); la trompa mira al muro
      const m = .22, bx = x + m, by = y + m, bw = w - m * 2, bh = h - m * 2, faceUp = ab !== 'n';
      s += `<rect x="${x + .05}" y="${y + .05}" width="${w - .1}" height="${h - .1}" fill="#212121" rx=".2"${esMia ? ' stroke="#ff8a20" stroke-width=".14"' : ''}/>`;
      s += `<rect x="${bx + .08}" y="${by + .15}" width="${bw}" height="${bh}" fill="#000" rx=".4" opacity=".35"/>`;
      s += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="url(#carBody)" rx=".4"/>`;
      const hoodH = bh * .22, hoodY = faceUp ? by : by + bh - hoodH;
      s += `<rect x="${bx + .15}" y="${hoodY}" width="${bw - .3}" height="${hoodH}" fill="#555" rx=".22"/>`;
      const wsH = bh * .2, wsY = faceUp ? by + hoodH : by + bh - hoodH - wsH;
      s += `<rect x="${bx + .22}" y="${wsY}" width="${bw - .44}" height="${wsH}" fill="#1e3a54" rx=".15" opacity=".9"/>`;
      const roofY = faceUp ? wsY + wsH : by + hoodH + wsH, roofH = bh - hoodH - wsH * 2;
      s += `<rect x="${bx + .15}" y="${roofY}" width="${bw - .3}" height="${Math.max(roofH, .3)}" fill="#4a4a4a" rx=".15"/>`;
      const rws = faceUp ? by + bh - hoodH - wsH : by + hoodH;
      s += `<rect x="${bx + .22}" y="${rws}" width="${bw - .44}" height="${wsH * .8}" fill="#1a2e3e" rx=".15" opacity=".8"/>`;
      const wr = .22;
      [[bx + wr, by + wr * 1.6], [bx + bw - wr, by + wr * 1.6], [bx + wr, by + bh - wr * 1.6], [bx + bw - wr, by + bh - wr * 1.6]]
        .forEach(([wx, wy]) => { s += `<circle cx="${wx}" cy="${wy}" r="${wr}" fill="#111"/>`; });
      s += `<text x="${cx}" y="${faceUp ? y + h - .35 : y + .75}" text-anchor="middle" fill="#8a8a8a" font-size=".5" font-weight="700" font-family="sans-serif">${p.codigo}</text>`;
    }
    // Zona de toque (detalle en la app, corrección manual en el panel)
    if (clic) s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent" style="cursor:pointer" ${clic}/>`;
    s += `</g>`;
  });
  // Camino de la guía: línea con trazo que avanza, punto de partida y meta
  if (o.ruta && o.ruta.length > 1) {
    const d = o.ruta.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    const [ix, iy] = o.ruta[0], [fx, fy] = o.ruta[o.ruta.length - 1];
    s += `<g class="pk-ruta" pointer-events="none">`;
    s += `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    s += `<path d="${d}" fill="none" stroke="#3ba7ff" stroke-width=".9" stroke-linecap="round" stroke-linejoin="round"/>`;
    s += `<path class="pk-ruta-flujo" d="${d}" fill="none" stroke="#fff" stroke-width=".35" stroke-linecap="round" stroke-dasharray=".8 2.2"/>`;
    s += `<circle cx="${ix}" cy="${iy}" r="1.1" fill="#3ba7ff" stroke="#fff" stroke-width=".3"/>`;
    s += `<circle cx="${fx}" cy="${fy}" r="1.1" fill="#ff8a20" stroke="#fff" stroke-width=".3"/>`;
    s += `</g>`;
  }
  s += `</svg>`;
  return s;
  }

  return { svg, TIPO };
})();
