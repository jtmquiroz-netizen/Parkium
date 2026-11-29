/* ============================================================
   PARKIUM · generar-seed.js
   Genera supabase/seed.sql a partir de app/js/seed.js, para que la
   base de datos tenga exactamente los mismos recintos y planos que
   el modo demo. Uso (desde la carpeta Parkium FEP):
       node supabase/generar-seed.js
   ============================================================ */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const raiz = path.join(__dirname, "..");
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(raiz, "app/js/seed.js"), "utf8"), ctx);
const SEED = ctx.window.PARKIUM_SEED;

const txt = (v) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);
const num = (v) => (v === null || v === undefined ? "null" : String(Math.round(v * 100) / 100));
const bool = (v) => (v ? "true" : "false");
const json = (v) => `${txt(JSON.stringify(v))}::jsonb`;

const out = [];
out.push(`-- ============================================================
-- PARKIUM · seed.sql (equivale a 02_seed.sql)
-- GENERADO por supabase/generar-seed.js a partir de app/js/seed.js.
-- No lo edites a mano: cambia seed.js y vuelve a generarlo.
-- Recintos del Maule con el plano de cada nivel en metros.
-- ============================================================
`);

let nPlazas = 0;
for (const c of SEED.centros()) {
  out.push(`-- ---------- ${c.nombre} ----------`);
  out.push(`insert into public.centros (id, nombre, alias, tipo, ciudad, region, direccion, lat, lng, tarifa_min, adelanto, apertura, cierre, techado, reservable, minutos_llegada, piloto, conectado, fuente) values
  (${[txt(c.id), txt(c.nombre), txt(c.alias || null), txt(c.tipo), txt(c.ciudad), txt(c.region), txt(c.direccion || ""),
      c.lat, c.lng, c.tarifa_min, c.adelanto, txt(c.apertura), txt(c.cierre), bool(c.techado), bool(c.reservable),
      `'{${c.minutos_llegada.join(",")}}'`, bool(c.piloto), bool(c.conectado !== false), txt(c.fuente || "")].join(", ")})
  on conflict (id) do update set nombre = excluded.nombre, alias = excluded.alias, direccion = excluded.direccion, lat = excluded.lat, lng = excluded.lng,
    apertura = excluded.apertura, cierre = excluded.cierre, conectado = excluded.conectado, fuente = excluded.fuente;`);

  for (const n of c.niveles) {
    out.push(`insert into public.niveles (id, centro_id, nombre, orden, ancho, alto, elementos) values
  (${[txt(n.id), txt(c.id), txt(n.nombre), n.orden, num(n.ancho), num(n.alto), json(n.elementos)].join(", ")});`);
    const filas = n.plazas.map((p) =>
      `  (${[txt(p.id), txt(n.id), txt(c.id), txt(p.codigo), txt(p.tipo), num(p.x), num(p.y), num(p.w), num(p.h), txt(p.abre)].join(", ")})`);
    nPlazas += filas.length;
    out.push(`insert into public.plazas (id, nivel_id, centro_id, codigo, tipo, x, y, w, h, abre) values\n${filas.join(",\n")};`);
  }

  // Una cámara por nivel, igual que en la demo. Sin token: se asigna
  // después con  select public.nuevo_token_camara('<id>');
  for (const cam of SEED.camaras(c)) {
    out.push(`insert into public.camaras (id, centro_id, nivel_id, nombre) values (${[txt(cam.id), txt(cam.centro_id), txt(cam.nivel_id), txt(cam.nombre)].join(", ")});`);
  }
  out.push("");
}

const destino = path.join(__dirname, "seed.sql");
fs.writeFileSync(destino, out.join("\n"));
console.log(`seed.sql generado: ${SEED.centros().length} recintos, ${nPlazas} plazas → ${destino}`);
