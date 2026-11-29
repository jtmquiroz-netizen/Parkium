// ============================================================
// PARKIUM · función transbank (Supabase Edge Function, Deno)
// Cobra el adelanto de la reserva con Transbank (API REST v1.2). Desde el modelo 2.1 el conductor no paga
// servicio Parkium: reservas.cargo_servicio es 0 en las reservas nuevas (solo lo tienen las antiguas).
//
// Rutas (POST salvo las de vuelta, que aceptan GET o POST):
//   webpay/crear        { reserva_id, volver_a }   → { url, token }
//   webpay/confirmar    (vuelta desde Transbank: token_ws / TBK_TOKEN)
//   oneclick/inscribir  { volver_a }               → { url_webpay, token }
//   oneclick/finalizar  (vuelta desde Transbank: TBK_TOKEN)
//   oneclick/cobrar     { reserva_id, tarjeta_id } → { ok, autorizacion }
//   oneclick/eliminar   { tarjeta_id }             → { ok }
//   reembolsar          { reserva_id }             → { ok }  (anula el pago: adelanto y cargo)
//
// Solo este servidor confirma pagos: la app nunca marca una reserva
// como pagada. Las llaves se leen de variables de entorno; por defecto
// son las PÚBLICAS del ambiente de integración de Transbank
// (verificarlas en https://www.transbankdevelopers.cl/documentacion/como_empezar#codigos-de-comercio).
// En producción se reemplazan con `supabase secrets set ...`.
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;

// Llave secreta pública de integración (la misma para todos los comercios de prueba)
const SECRETO_INTEGRACION = "579B532A7440BB0C9079DED94D31EA1615BACEB56610332264630D42D0A36B1C";
const TBK = {
  base: env("TBK_BASE_URL", "https://webpay3gint.transbank.cl"),
  webpay: { codigo: env("TBK_WEBPAY_CODIGO", "597055555532"), secreto: env("TBK_WEBPAY_SECRETO", SECRETO_INTEGRACION) },
  oneclick: {
    codigo: env("TBK_ONECLICK_CODIGO", "597055555541"),
    secreto: env("TBK_ONECLICK_SECRETO", SECRETO_INTEGRACION),
    hijo: env("TBK_ONECLICK_HIJO", "597055555542"),      // comercio hijo que cobra los adelantos
    hijo2: env("TBK_ONECLICK_HIJO_2", "597055555543"),   // segundo hijo (reservado: cobro del saldo)
  },
};
// Páginas de la app a las que se permite volver (evita redirecciones abiertas)
const ORIGENES = env("PARKIUM_ORIGENES", "http://localhost:5173,http://127.0.0.1:5173,https://jtmquiroz-netizen.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);

// CORS: solo las páginas de Parkium (las mismas de ORIGENES) pueden llamar a la función desde
// el navegador. Antes respondía "*" (cualquier sitio). Las vueltas desde Transbank son
// navegaciones, no llamadas con fetch, así que no necesitan CORS.
const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Vary": "Origin",
};
function conCors(res: Response, origen: string | null): Response {
  if (!origen || !ORIGENES.includes(origen)) return res;
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", origen);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const redirigir = (url: string) => new Response(null, { status: 303, headers: { Location: url } });

class ErrorParkium extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

// ---------- Transbank ----------
async function tbk(comercio: { codigo: string; secreto: string }, metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(TBK.base + ruta, {
    method: metodo,
    headers: { "Tbk-Api-Key-Id": comercio.codigo, "Tbk-Api-Key-Secret": comercio.secreto, "Content-Type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos: any = {};
  try { datos = texto ? JSON.parse(texto) : {}; } catch { datos = { texto }; }
  if (!r.ok) {
    console.error("Transbank", metodo, ruta, r.status, texto);
    throw new ErrorParkium(datos.error_message || `Transbank respondió ${r.status}`, 502);
  }
  return datos;
}
const WEBPAY = "/rswebpaytransaction/api/webpay/v1.2/transactions";
const ONECLICK = "/rswebpaytransaction/api/oneclick/v1.2";

// ---------- Supabase ----------
function admin(): SupabaseClient {
  const llave = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!llave) throw new ErrorParkium("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor", 500);
  return createClient(env("SUPABASE_URL"), llave, { auth: { persistSession: false } });
}

async function usuario(req: Request, sb: SupabaseClient) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data, error } = jwt ? await sb.auth.getUser(jwt) : { data: { user: null }, error: null };
  if (error || !data.user) throw new ErrorParkium("Inicia sesión para pagar.", 401);
  return data.user;
}

// URL pública de esta función (Transbank devuelve al conductor aquí)
function urlFuncion(req: Request) {
  const fija = env("PARKIUM_FUNCIONES_URL");
  if (fija) return fija.replace(/\/$/, "") + "/transbank";
  const u = new URL(req.url);
  let host = req.headers.get("x-forwarded-host") || req.headers.get("host") || u.host;
  if (/^(127\.0\.0\.1|localhost)$/.test(host)) host += ":54321";   // Supabase local pierde el puerto
  const proto = req.headers.get("x-forwarded-proto") || (/^(127\.0\.0\.1|localhost)/.test(host) ? "http" : "https");
  return `${proto}://${host}/functions/v1/transbank`;
}

function validarVuelta(volver_a: unknown) {
  try {
    const u = new URL(String(volver_a));
    if (ORIGENES.includes(u.origin)) return u.origin + u.pathname;
  } catch { /* sigue abajo */ }
  throw new ErrorParkium("Página de retorno no permitida. Agrégala a PARKIUM_ORIGENES.");
}
function conParametros(base: string, p: Record<string, string>) {
  const u = new URL(base);
  Object.entries(p).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
}

async function leerParametros(req: Request): Promise<Record<string, string>> {
  const p: Record<string, string> = Object.fromEntries(new URL(req.url).searchParams);
  if (req.method === "POST") {
    const tipo = req.headers.get("content-type") || "";
    if (tipo.includes("application/x-www-form-urlencoded") || tipo.includes("multipart/form-data")) {
      (await req.formData()).forEach((v, k) => (p[k] = String(v)));
    } else if (tipo.includes("application/json")) {
      Object.assign(p, await req.json().catch(() => ({})));
    }
  }
  return p;
}

const ordenCompra = (reservaId: string) => `PK${reservaId}${Date.now().toString(36).toUpperCase()}`.slice(0, 26);

// Lo que paga el conductor al reservar: el adelanto (para el recinto). cargo_servicio solo existe en reservas antiguas.
const aPagar = (r: { adelanto: number; cargo_servicio?: number }) => r.adelanto + (r.cargo_servicio ?? 0);

async function reservaPorPagar(sb: SupabaseClient, reservaId: string, perfilId: string) {
  const { data: r } = await sb.from("reservas").select("*").eq("id", reservaId).eq("perfil_id", perfilId).maybeSingle();
  if (!r) throw new ErrorParkium("Reserva no encontrada.", 404);
  if (r.estado !== "pendiente_pago" || Date.parse(r.expira_en) <= Date.now())
    throw new ErrorParkium("La reserva ya no está esperando pago. Vuelve a reservar.");
  return r;
}

async function confirmarReserva(sb: SupabaseClient, reservaId: string, pago: Record<string, unknown>) {
  const { data, error } = await sb.rpc("confirmar_pago_reserva", { p_reserva_id: reservaId, p_pago: pago });
  if (error) throw new ErrorParkium(error.message, 409);
  return data;
}

// Anula (reembolsa) un pago aprobado en Transbank
async function anularPago(sb: SupabaseClient, pago: any) {
  let respuesta;
  if (pago.metodo === "webpay") {
    respuesta = await tbk(TBK.webpay, "POST", `${WEBPAY}/${pago.token}/refunds`, { amount: pago.monto });
  } else {
    respuesta = await tbk(TBK.oneclick, "POST", `${ONECLICK}/transactions/${pago.buy_order}/refunds`,
      { commerce_code: TBK.oneclick.hijo, detail_buy_order: pago.hijo_buy_order, amount: pago.monto });
  }
  await sb.from("pagos").update({ estado: "anulado", respuesta: { ...pago.respuesta, anulacion: respuesta }, actualizado_en: new Date().toISOString() })
    .eq("id", pago.id);
  return respuesta;
}

// ============================================================
// Rutas
// ============================================================
async function webpayCrear(req: Request, sb: SupabaseClient) {
  const user = await usuario(req, sb);
  const { reserva_id, volver_a } = await req.json();
  const vuelta = validarVuelta(volver_a);
  const r = await reservaPorPagar(sb, reserva_id, user.id);
  if (r.adelanto <= 0) {   // recinto sin adelanto: se confirma sin cobro
    await confirmarReserva(sb, r.id, { metodo: "sin_cobro", autorizacion: "sin cobro" });
    return json({ ok: true, sin_cobro: true, autorizacion: "sin cobro" });
  }
  const buy_order = ordenCompra(r.id), return_url = `${urlFuncion(req)}/webpay/confirmar`;
  console.info("webpay/crear", buy_order, "vuelve a", return_url);
  const t = await tbk(TBK.webpay, "POST", WEBPAY, { buy_order, session_id: user.id.slice(0, 61), amount: aPagar(r), return_url });
  const { error } = await sb.from("pagos").insert({
    reserva_id: r.id, perfil_id: user.id, metodo: "webpay", monto: aPagar(r), buy_order, token: t.token, volver_a: vuelta,
  });
  if (error) throw new ErrorParkium(error.message, 500);
  return json({ url: t.url, token: t.token });
}

async function webpayConfirmar(req: Request, sb: SupabaseClient) {
  const p = await leerParametros(req);
  const token = p.token_ws;
  // Sin token_ws: el conductor anuló (TBK_TOKEN) o se agotó el tiempo (solo TBK_ORDEN_COMPRA)
  const { data: pago } = token
    ? await sb.from("pagos").select("*").eq("token", token).maybeSingle()
    : await sb.from("pagos").select("*").or(`token.eq.${p.TBK_TOKEN || "-"},buy_order.eq.${p.TBK_ORDEN_COMPRA || "-"}`).maybeSingle();
  if (!pago) return redirigir(conParametros(ORIGENES[0] + "/", { pago: "error" }));
  const volver = pago.volver_a || ORIGENES[0];
  const ir = (estado: string, motivo?: string) =>
    redirigir(conParametros(volver, { pago: estado, reserva: pago.reserva_id, ...(motivo ? { motivo } : {}) }));

  if (pago.estado === "aprobado") return ir("ok");   // el conductor recargó la página
  if (!token) {
    await sb.from("pagos").update({ estado: "rechazado", respuesta: p, actualizado_en: new Date().toISOString() }).eq("id", pago.id);
    await sb.from("reservas").update({ estado: "cancelada", cancelada_en: new Date().toISOString() })
      .eq("id", pago.reserva_id).eq("estado", "pendiente_pago");
    return ir("cancelado");
  }

  let c: any;
  try { c = await tbk(TBK.webpay, "PUT", `${WEBPAY}/${token}`); }
  catch (e) { c = { error: e instanceof Error ? e.message : String(e) }; }   // Transbank no lo autorizó
  const aprobado = c.response_code === 0 && c.status === "AUTHORIZED";
  await sb.from("pagos").update({
    estado: aprobado ? "aprobado" : "rechazado", autorizacion: c.authorization_code ?? null,
    ultimos4: c.card_detail?.card_number ?? null, respuesta: c, actualizado_en: new Date().toISOString(),
  }).eq("id", pago.id);
  if (!aprobado) {
    await sb.from("reservas").update({ estado: "cancelada", cancelada_en: new Date().toISOString() })
      .eq("id", pago.reserva_id).eq("estado", "pendiente_pago");
    return ir("rechazado");
  }
  try {
    await confirmarReserva(sb, pago.reserva_id, {
      metodo: "webpay", autorizacion: c.authorization_code, ultimos4: c.card_detail?.card_number ?? "", marca: c.payment_type_code ?? "",
    });
  } catch {
    // Se pagó tarde (la reserva ya venció): se devuelve el dinero
    await anularPago(sb, { ...pago, respuesta: c }).catch((e) => console.error("No se pudo anular", e));
    return ir("rechazado", "vencida");
  }
  return ir("ok");
}

async function oneclickInscribir(req: Request, sb: SupabaseClient) {
  const user = await usuario(req, sb);
  const { volver_a } = await req.json();
  const vuelta = validarVuelta(volver_a);
  const username = user.id;   // 36 caracteres (máximo 40)
  const t = await tbk(TBK.oneclick, "POST", `${ONECLICK}/inscriptions`, {
    username, email: user.email, response_url: `${urlFuncion(req)}/oneclick/finalizar`,
  });
  const { error } = await sb.from("oneclick_inscripciones").insert({ token: t.token, perfil_id: user.id, username, volver_a: vuelta });
  if (error) throw new ErrorParkium(error.message, 500);
  return json({ url_webpay: t.url_webpay, token: t.token });
}

async function oneclickFinalizar(req: Request, sb: SupabaseClient) {
  const p = await leerParametros(req);
  const token = p.TBK_TOKEN;
  const { data: ins } = await sb.from("oneclick_inscripciones").select("*").eq("token", token || "-").maybeSingle();
  if (!ins) return json({ error: "Inscripción no encontrada" }, 404);
  const volver = ins.volver_a || ORIGENES[0];
  await sb.from("oneclick_inscripciones").delete().eq("token", token);
  let f: any;
  try { f = await tbk(TBK.oneclick, "PUT", `${ONECLICK}/inscriptions/${token}`, {}); }
  catch { return redirigir(conParametros(volver, { inscripcion: "rechazada" })); }
  if (f.response_code !== 0 || !f.tbk_user) return redirigir(conParametros(volver, { inscripcion: "rechazada" }));
  await sb.from("metodos_pago").insert({
    perfil_id: ins.perfil_id, marca: f.card_type || "", tipo: "Crédito", ultimos4: String(f.card_number || "").slice(-4),
    tbk_user: f.tbk_user, tbk_username: ins.username,
  });
  return redirigir(conParametros(volver, { inscripcion: "ok" }));
}

async function oneclickCobrar(req: Request, sb: SupabaseClient) {
  const user = await usuario(req, sb);
  const { reserva_id, tarjeta_id } = await req.json();
  const r = await reservaPorPagar(sb, reserva_id, user.id);
  if (r.adelanto <= 0) {
    await confirmarReserva(sb, r.id, { metodo: "sin_cobro", autorizacion: "sin cobro" });
    return json({ ok: true, autorizacion: "sin cobro" });
  }
  const { data: tj } = await sb.from("metodos_pago").select("*").eq("id", tarjeta_id).eq("perfil_id", user.id).maybeSingle();
  if (!tj) throw new ErrorParkium("Tarjeta no encontrada. Inscríbela de nuevo.", 404);
  const buy_order = ordenCompra(r.id), hijo_buy_order = buy_order.replace(/^PK/, "PH");
  const a = await tbk(TBK.oneclick, "POST", `${ONECLICK}/transactions`, {
    username: tj.tbk_username, tbk_user: tj.tbk_user, buy_order,
    details: [{ commerce_code: TBK.oneclick.hijo, buy_order: hijo_buy_order, amount: aPagar(r), installments_number: 1 }],
  });
  const d = (a.details || [])[0] || {};
  const aprobado = d.response_code === 0 && d.status === "AUTHORIZED";
  const { data: pago } = await sb.from("pagos").insert({
    reserva_id: r.id, perfil_id: user.id, metodo: "oneclick", monto: aPagar(r), buy_order, hijo_buy_order,
    estado: aprobado ? "aprobado" : "rechazado", autorizacion: d.authorization_code ?? null, ultimos4: tj.ultimos4, respuesta: a,
  }).select().single();
  if (!aprobado) return json({ ok: false, error: "La tarjeta fue rechazada. Prueba con otro medio de pago." });
  try {
    await confirmarReserva(sb, r.id, { metodo: "oneclick", autorizacion: d.authorization_code, ultimos4: tj.ultimos4, marca: tj.marca });
  } catch (e) {
    await anularPago(sb, pago).catch((x) => console.error("No se pudo anular", x));
    throw e;
  }
  return json({ ok: true, autorizacion: d.authorization_code });
}

async function oneclickEliminar(req: Request, sb: SupabaseClient) {
  const user = await usuario(req, sb);
  const { tarjeta_id } = await req.json();
  const { data: tj } = await sb.from("metodos_pago").select("*").eq("id", tarjeta_id).eq("perfil_id", user.id).maybeSingle();
  if (!tj) return json({ ok: true });
  await tbk(TBK.oneclick, "DELETE", `${ONECLICK}/inscriptions`, { tbk_user: tj.tbk_user, username: tj.tbk_username })
    .catch((e) => console.error("Transbank no eliminó la inscripción", e));
  await sb.from("metodos_pago").delete().eq("id", tj.id);
  return json({ ok: true });
}

// Cancelación dentro de los primeros 5 minutos: se anula el pago completo (adelanto + servicio)
async function reembolsar(req: Request, sb: SupabaseClient) {
  const user = await usuario(req, sb);
  const { reserva_id } = await req.json();
  const { data: r } = await sb.from("reservas").select("*").eq("id", reserva_id).eq("perfil_id", user.id).maybeSingle();
  if (!r || r.estado !== "cancelada" || !r.reembolso) throw new ErrorParkium("Esta reserva no tiene reembolso.");
  const { data: pago } = await sb.from("pagos").select("*").eq("reserva_id", r.id).eq("tipo", "adelanto").eq("estado", "aprobado").maybeSingle();
  if (!pago) return json({ ok: true, sin_pago: true });
  const a = await anularPago(sb, pago);
  return json({ ok: true, tipo: a.type || null });
}

const RUTAS: Record<string, (req: Request, sb: SupabaseClient) => Promise<Response>> = {
  "webpay/crear": webpayCrear,
  "webpay/confirmar": webpayConfirmar,
  "oneclick/inscribir": oneclickInscribir,
  "oneclick/finalizar": oneclickFinalizar,
  "oneclick/cobrar": oneclickCobrar,
  "oneclick/eliminar": oneclickEliminar,
  "reembolsar": reembolsar,
};

Deno.serve(async (req) => conCors(await atender(req), req.headers.get("origin")));

async function atender(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ruta = new URL(req.url).pathname.replace(/^.*?\/transbank\/?/, "").replace(/\/$/, "");
  const fn = RUTAS[ruta];
  if (!fn) return json({ error: `Ruta desconocida: ${ruta}`, rutas: Object.keys(RUTAS) }, 404);
  try {
    return await fn(req, admin());
  } catch (e) {
    const status = e instanceof ErrorParkium ? e.status : 500;
    console.error(ruta, e);
    return json({ error: e instanceof Error ? e.message : String(e) }, status);
  }
}
