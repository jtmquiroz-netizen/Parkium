/* ============================================================
   PARKIUM · app.js — la app del conductor (antes iba dentro de index.html)
   Pantallas: Inicio, Mapa, Reservas y Perfil, más sus modales.
   ============================================================ */
// ============================================================
// AUTH (cuentas vía ParkiumAPI: modo demo o Supabase)
// ============================================================
function switchAuthTab(tab) {
  document.getElementById('tab-login').classList.toggle('active', tab==='login');
  document.getElementById('tab-register').classList.toggle('active', tab==='register');
  document.getElementById('form-login').classList.toggle('active', tab==='login');
  document.getElementById('form-register').classList.toggle('active', tab==='register');
}

// ── ¿Conductor o administrador? Un solo inicio de sesión para los dos ──
// El conductor entra a la app; el admin, con la misma cuenta y contraseña, al panel de su recinto.
let rolAcceso = 'conductor';
function elegirRol(rol) {
  rolAcceso = rol === 'admin' ? 'admin' : 'conductor';
  try { localStorage.setItem('pk.rolAcceso', rolAcceso); } catch {}
  const admin = rolAcceso === 'admin', demo = ParkiumAPI.modo === 'demo';
  document.querySelectorAll('#auth-screen .rol-op').forEach(b => b.setAttribute('aria-checked', String(b.dataset.rol === rolAcceso)));
  document.getElementById('auth-screen').classList.toggle('rol-admin', admin);
  if (admin) switchAuthTab('login');
  const ayuda = document.getElementById('rolAyuda');
  ayuda.hidden = !admin;
  ayuda.textContent = demo ? 'En el modo demo no hace falta cuenta: en el panel eliges el recinto que quieres administrar.'
    : 'Entra con la cuenta de administración de tu recinto. Esas cuentas las crea Parkium, no se registran aquí.';
  document.getElementById('login-btn').textContent = admin ? (demo ? 'Ir al panel del recinto' : 'Entrar al panel') : 'Iniciar sesión';
  ['login-email', 'login-pass'].forEach(id => { document.getElementById(id).required = !(admin && demo); });
}
document.addEventListener('click', (e) => { const b = e.target.closest('#auth-screen .rol-op'); if (b) elegirRol(b.dataset.rol); });
document.addEventListener('keydown', (e) => {
  // Flechas entre las dos opciones (como un grupo de radio)
  const b = e.target.closest && e.target.closest('#auth-screen .rol-op');
  if (!b || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const otro = b.parentElement.querySelector(`.rol-op:not([data-rol="${b.dataset.rol}"])`);
  elegirRol(otro.dataset.rol); otro.focus(); e.preventDefault();
});
function rolInicial() {
  const url = new URLSearchParams(location.search).get('rol');
  let guardado = null; try { guardado = localStorage.getItem('pk.rolAcceso'); } catch {}
  elegirRol(url || guardado || 'conductor');
}

function perfilASesion(perfil, email) {
  return { name: perfil.nombre || email, email: perfil.email || email, phone: perfil.telefono || '',
           plate: perfil.patente || '', vehicle: perfil.vehiculo || 'Auto',
           rut: perfil.rut || '', documento: perfil.num_documento || '', nacimiento: perfil.fecha_nacimiento || '',
           comuna: perfil.comuna || '', marca: perfil.vehiculo_marca || '', modelo: perfil.vehiculo_modelo || '',
           color: perfil.vehiculo_color || '', foto: perfil.foto_url || '', preferencias: perfil.preferencias || {},
           completo: !!(perfil.rut && perfil.num_documento), privacidad: perfil.consentimiento_version || '' };
}

// Versión vigente de la política (privacidad.html). Si cambia, se pide aceptar de nuevo.
const PRIVACIDAD_VERSION = '2026-10-27';

// ── RUT chileno: formato 12.345.678-5 y dígito verificador (módulo 11) ──
function limpiarRut(v) { return String(v || '').toUpperCase().replace(/[^0-9K]/g, ''); }
function rutValido(v) {
  const r = limpiarRut(v); if (r.length < 7) return false;
  const cuerpo = r.slice(0, -1), dv = r.slice(-1);
  if (!/^[0-9]{6,8}$/.test(cuerpo)) return false;
  let s = 0, m = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { s += +cuerpo[i] * m; m = m === 7 ? 2 : m + 1; }
  const resto = 11 - (s % 11);
  return dv === (resto === 11 ? '0' : resto === 10 ? 'K' : String(resto));
}
function rutConPuntos(v) {
  const r = limpiarRut(v); if (r.length < 2) return r;
  return r.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + r.slice(-1);
}
function formatearRut(input) {
  input.value = rutConPuntos(input.value);
  input.classList.toggle('malo', limpiarRut(input.value).length >= 7 && !rutValido(input.value));
}
const documentoValido = (v) => /^[A-Z0-9]{9,10}$/.test(String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, ''));

async function doLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  // Sin espacios en los extremos: al copiar y pegar la contraseña suele venir un espacio al final
  const pass  = document.getElementById('login-pass').value.trim();
  const errEl = document.getElementById('login-error');
  if (rolAcceso === 'admin' && ParkiumAPI.modo === 'demo') { location.href = 'panel.html'; return; }
  try {
    await ParkiumAPI.login(email, pass);
    if (rolAcceso === 'admin') {
      // Misma cuenta y contraseña; solo entra al panel si administra algún recinto
      const s = Parkium.db.sesion && Parkium.db.sesion();
      if (!s || !(s.centros || []).length) {
        await ParkiumAPI.logout();
        throw new Error('Esta cuenta no administra ningún recinto. Si eres conductor, elige «Soy conductor».');
      }
      location.href = 'panel.html';
      return;
    }
    const perfil = await ParkiumAPI.miPerfil();
    errEl.classList.remove('show');
    startSession(perfilASesion(perfil, email));
  } catch (err) {
    errEl.textContent = err.message && !/invalid|credentials/i.test(err.message) ? err.message : 'Correo o contraseña incorrectos';
    errEl.classList.add('show');
  }
}

async function doRegister(e) {
  e.preventDefault();
  const name  = document.getElementById('reg-name').value.trim();
  const email = document.getElementById('reg-email').value.trim().toLowerCase();
  const pass  = document.getElementById('reg-pass').value.trim();   // igual que al entrar
  const pass2 = document.getElementById('reg-pass2').value.trim();
  const errEl = document.getElementById('reg-error');
  const rut = document.getElementById('reg-rut').value, doc = document.getElementById('reg-doc').value;
  const telefono = document.getElementById('reg-phone').value.trim();
  const falla = (m) => { errEl.textContent = m; errEl.classList.add('show'); };
  if (pass !== pass2) return falla('Las contraseñas no coinciden');
  if (!rutValido(rut)) return falla('El RUT no es válido. Revisa el dígito verificador (el número después del guion).');
  if (!documentoValido(doc)) return falla('El número de documento debe tener 9 o 10 caracteres. Está en tu cédula de identidad.');
  try {
    if (!document.getElementById('reg-acepto').checked) return falla('Para crear tu cuenta debes aceptar la política de privacidad.');
    await ParkiumAPI.registrar(email, pass, name, { rut: limpiarRut(rut), num_documento: doc.toUpperCase().replace(/[^0-9A-Z]/g, ''), telefono, privacidad_version: PRIVACIDAD_VERSION });
    errEl.classList.remove('show');
    if (ParkiumAPI.modo === 'supabase') await ParkiumAPI.login(email, pass);
    startSession(perfilASesion(await ParkiumAPI.miPerfil(), email));
  } catch (err) {
    const m = (err.message || '').toLowerCase();
    errEl.textContent = m.includes('registered') ? 'Este correo ya está registrado'
                      : (err.message || 'No se pudo registrar');
    errEl.classList.add('show');
  }
}

let _sesionIniciada = false;
async function startSession(user) {
  profileData = { phone: '', plate: '', vehicle: 'Auto', preferencias: {}, ...user };
  aplicarPreferencias(profileData.preferencias);
  // Cuentas que no han aceptado la versión vigente de la política: se les pide al entrar
  if (profileData.privacidad !== PRIVACIDAD_VERSION) setTimeout(() => document.getElementById('consentModal').classList.add('open'), 400);
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('main-app').classList.add('active');
  const _sb = document.querySelector('.sidebar');
  if (_sb) _sb.style.display = 'flex';
  syncUserUI();
  document.getElementById('locationText').textContent = selectedCity;
  if (!_sesionIniciada) {
    _sesionIniciada = true;
    await cargarRecintos();
    suscribirEnVivo();
    const observer = new MutationObserver(() => {
      const mapScreen = document.getElementById('screen-mapa');
      if (mapScreen.classList.contains('active') && !leafletMap) setTimeout(initMap, 300);
    });
    observer.observe(document.getElementById('screen-mapa'), {attributes:true, attributeFilter:['class']});
  }
  await getCentroActivo();
  poblarSelectorCentros();
  renderMallsListInicio();
  cargarPlazasReales();
  actualizarStatsReales();
  await cargarTarjeta();
  await cargarReservasReales();
  renderNotifList();
  pintarDemoSection();
  navigateTo('inicio');
  setTimeout(applyMobileInicio, 100);
  if ('Notification' in window && Notification.permission === 'default') {
    setTimeout(() => Notification.requestPermission(), 2000);
  }
}

async function logoutUser() {
  try { await ParkiumAPI.logout(); } catch {}
  document.getElementById('main-app').classList.remove('active');
  document.getElementById('auth-screen').classList.remove('hidden');
  const _sb = document.querySelector('.sidebar');
  const _bd = document.getElementById('sidebarBackdrop');
  if (_sb) { _sb.style.display = 'none'; _sb.classList.remove('open'); }
  if (_bd) { _bd.classList.remove('open'); }
  reservationsData = []; cardData = null;
  document.getElementById('login-email').value='';
  document.getElementById('login-pass').value='';
  switchAuthTab('login');
}

function syncUserUI() {
  const initials = (profileData.name || '?').split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
  ['profileAvatar','sidebarAvatar','topBarAvatar'].forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.querySelector('img')) el.textContent = initials;
  });
  const pn = document.getElementById('profileName'); if(pn) pn.textContent = profileData.name;
  const pe = document.getElementById('profileEmail'); if(pe) pe.textContent = profileData.email;
  const pr = document.getElementById('profileRut'); if (pr) pr.textContent = profileData.rut ? 'RUT ' + rutConPuntos(profileData.rut) : '';
  const pi = document.getElementById('perfilIncompleto'); if (pi) pi.hidden = !!profileData.completo;
  const ps = document.getElementById('privacidadSub'); if (ps) ps.textContent = profileData.privacidad ? `Aceptada (versión ${profileData.privacidad})` : 'Pendiente de aceptar';
  pintarLimites();
  if (profileData.foto) ['profileAvatar','sidebarAvatar','topBarAvatar'].forEach(id => {
    const el = document.getElementById(id); if (el) el.innerHTML = `<img src="${esc(profileData.foto)}" alt="Foto de perfil">`;
  });
  const sn = document.getElementById('sidebarName'); if(sn) sn.textContent = profileData.name;
  const se = document.getElementById('sidebarEmail'); if(se) se.textContent = profileData.email;
  const vs = document.getElementById('vehicleSub');
  if(vs) vs.textContent = `${profileData.vehicle || 'Auto'} • ${profileData.plate || 'sin patente'}`;
}

// ============================================================
// RECINTOS EN VIVO
// Solo se muestran recintos con cámaras conectadas a Parkium.
// Los cupos vienen de las cámaras (en modo demo, del simulador).
// ============================================================
let CHILE_MALLS = [];
// Ícono propio (símbolo del <svg> al inicio del body)
const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const ICONO_TIPO = { mall: ico('mall'), retail: ico('carro'), campus: ico('campus') };

async function cargarRecintos() {
  const centros = await ParkiumAPI.getCentros();
  CHILE_MALLS = centros.map(c => ({
    id:c.id, name:c.nombre, city:c.ciudad || c.comuna, address:c.direccion || c.ciudad || '',
    lat:c.lat, lng:c.lng, total:0, avail:0, price:(c.tarifa_min||0)*60, perMin:c.tarifa_min||0,
    adelanto:c.adelanto||1000, cargo:0,   // modelo 2.1: el conductor no le paga a Parkium (el recinto paga el cargo por reserva)
    covered:!!c.techado, icon:ICONO_TIPO[c.tipo]||ico('p'), tags:[],
    closes:c.cierre, opens:c.apertura, reservable:c.reservable!==false, minutos:c.minutos_llegada||[15,20,30],
    piloto:!!c.piloto, niveles:c.niveles||[],
    contorno: Array.isArray(c.contorno) && c.contorno.length > 2 ? c.contorno : null,
    entradas: Array.isArray(c.entradas) ? c.entradas : [],
    conectado: c.conectado !== false,   // false = recinto real sin cámaras de Parkium todavía ("Próximamente")
  }));
  actualizarCuposMalls();
}

function actualizarCuposMalls() {
  CHILE_MALLS.forEach(m => {
    const r = ParkiumAPI.resumenAhora ? ParkiumAPI.resumenAhora(m.id) : { total:m.total, libre:m.avail, niveles:{} };
    m.total = r.total; m.avail = r.libre; m.porNivel = r.niveles || {};
    m.tags = [];
    if (m.avail > 0) m.tags.push('disponible');
    if (m.covered) m.tags.push('techado');
    if (m.perMin <= 10) m.tags.push('economico');
    if (userMarker) { const u = userMarker.getLatLng(); if (calcDist(u.lat, u.lng, m.lat, m.lng) < 3) m.tags.push('cercano'); }
  });
}

// En modo demo se puede fijar la «hora de la demo» para presentar con los recintos abiertos
function ahora() { return (window.Parkium && Parkium.ahora) ? Parkium.ahora() : new Date(); }
function hhmm(ms) { return new Date(ms + (ahora() - Date.now())).toLocaleTimeString('es-CL', { hour:'2-digit', minute:'2-digit', hour12:false }); }
function minDelDia(hm) { const [h, m] = (hm||'00:00').split(':').map(Number); return h*60 + m; }
function estaAbierto(m) { const d = ahora(), x = d.getHours()*60 + d.getMinutes(); return x >= minDelDia(m.opens) && x < minDelDia(m.closes); }
function precioTxt(m) { return m.conectado === false ? '' : m.perMin ? `$${m.perMin}/min` : 'Gratis'; }   // sin cámaras no sabemos la tarifa
function clp(n) { return '$' + Math.round(n).toLocaleString('es-CL'); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

// Recintos de la ciudad seleccionada
function getActiveMalls() {
  const city = selectedCity.split(',')[0].trim();
  // Primero los que ya tienen cámaras; los "Próximamente" al final
  return CHILE_MALLS.filter(m => m.city === city).sort((a, b) => (b.conectado - a.conectado));
}
function ciudadesConParkium() { return [...new Set(CHILE_MALLS.map(m => m.city))]; }

const CHILEAN_REGIONS = [
  { name:'Arica y Parinacota', cities:['Arica','Putre'] },
  { name:'Tarapacá', cities:['Iquique','Alto Hospicio','Pozo Almonte'] },
  { name:'Antofagasta', cities:['Antofagasta','Calama','Tocopilla','Mejillones'] },
  { name:'Atacama', cities:['Copiapó','Vallenar','Chañaral','Diego de Almagro'] },
  { name:'Coquimbo', cities:['La Serena','Coquimbo','Ovalle','Illapel','Vicuña'] },
  { name:'Valparaíso', cities:['Valparaíso','Viña del Mar','Quilpué','Villa Alemana','San Antonio','Los Andes','Quillota','Limache'] },
  { name:'Metropolitana de Santiago', cities:['Santiago','Maipú','Puente Alto','Las Condes','San Bernardo','Providencia','Ñuñoa','La Florida','Peñalolén','Lo Barnechea'] },
  { name:"O'Higgins", cities:['Rancagua','San Fernando','Pichilemu','Rengo','Machalí'] },
  { name:'Maule', cities:['Talca','Curicó','Linares','Cauquenes','Constitución','Parral','San Javier'] },
  { name:'Ñuble', cities:['Chillán','San Carlos','Bulnes','Yungay','Coihueco'] },
  { name:'Biobío', cities:['Concepción','Talcahuano','Los Ángeles','Chiguayante','Coronel','Hualpén'] },
  { name:'La Araucanía', cities:['Temuco','Villarrica','Pucón','Angol','Victoria','Nueva Imperial'] },
  { name:'Los Ríos', cities:['Valdivia','La Unión','Río Bueno','Panguipulli','Futrono'] },
  { name:'Los Lagos', cities:['Puerto Montt','Osorno','Castro','Puerto Varas','Ancud','Calbuco'] },
  { name:'Aysén', cities:['Coyhaique','Puerto Aysén','Chile Chico','Cochrane'] },
  { name:'Magallanes', cities:['Punta Arenas','Puerto Natales','Puerto Williams','Porvenir'] },
];

let reservationsData = [];

let profileData = { name:'', email:'', phone:'', plate:'', vehicle:'Auto' };
let cardData = null;   // tarjeta inscrita con Oneclick (solo marca y últimos 4 dígitos)
let notifState = { reservas:true, disponibilidad:true, demanda:false, recordatorios:true, ofertas:false };   // se cargan desde el perfil
let currentLang = 'es';
let selectedCity = 'Talca, Chile';   // la del perfil se aplica al iniciar sesión
let leafletMap = null;
let userMarker = null;
let currentRoute = null;
let markers = {};
let selectedMallId = null;
let selectedSpot = null;
let currentLevel = null;   // id del nivel visible en el mapa de espacios
let newResStep = 1;
let newResDuration = 1;
let newResSelectedMall = null;
let newResNivel = null;
let newResPlaza = null;
let newResMinutos = 20;
let newResMetodo = 'webpay';
let newResVehicleType = 'Auto';
let activeTimerInterval = null;
let mapFilter = 'todos';


function t(key) { return (translations[currentLang]&&translations[currentLang][key])||(translations['es'][key])||key; }

function setLang(lang, desdePerfil) {
  currentLang = lang;
  if (!desdePerfil) guardarPref({ idioma: lang }).catch(() => {});
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    const val = t(key);
    // data-sin-emoji: el ícono va aparte (SVG), así que se quita el emoji de la traducción
    if (val && val !== key) el.textContent = el.hasAttribute('data-sin-emoji') ? val.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '') : val;
  });
  ['langSelect', 'langSelectPerfil'].forEach(id => { const sel = document.getElementById(id); if (sel) sel.value = lang; });
  const langNames = {es:'Español',en:'English',map:'Mapudungun',ht:'Kreyòl',zh:'中文',pt:'Português'};
  const lbl = document.getElementById('currentLangLabel');
  if (lbl) lbl.textContent = langNames[lang] || lang;
  renderReservations();
  renderNotifList();
}

// ============================================================
// NAVIGATION
// ============================================================
const screenTitles = {inicio:'Inicio',mapa:'Mapa',reservas:'Reservas',perfil:'Perfil'};

function navigateTo(screen) {
  closeSpotDetail();
  closeSidebar();
  const antes = document.querySelector('.screen.active');
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  const pantalla = document.getElementById('screen-' + screen);
  const cambia = antes !== pantalla;
  pantalla.classList.add('active');
  // La animación de entrada se pone solo al cambiar de pantalla y se quita al terminar
  if (cambia) {
    pantalla.classList.remove('entrando'); void pantalla.offsetWidth; pantalla.classList.add('entrando');
    pantalla.addEventListener('animationend', () => pantalla.classList.remove('entrando'), { once: true });
  }
  const nb = document.getElementById('nav-' + screen);
  if (nb) nb.classList.add('active');
  document.querySelectorAll('.bn-item').forEach(b => {
    const activo = b.dataset.vista === screen;
    b.classList.toggle('active', activo);
    if (activo) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const tb = document.getElementById('topBarTitle');
  if (tb) tb.textContent = t('nav_'+screen) || screenTitles[screen] || screen;
  if (screen === 'mapa') {
    setTimeout(() => { if (leafletMap) leafletMap.invalidateSize(); else initMap(); }, 300);
  }
  if (screen === 'inicio') { setTimeout(applyMobileInicio, 50); }
  if (screen === 'perfil') {
    const prc = document.getElementById('profileResCount');
    if(prc) prc.textContent = reservationsData.length;
  }
  if (screen === 'reservas') renderReservationsMallList();
}

// Keep for any legacy calls
function openDrawer() {}
function closeDrawer() {}
function _ensureSidebarPortal() {
  // Move sidebar+backdrop to <body> so they're never trapped inside a stacking context
  const sb = document.querySelector('.sidebar');
  const bd = document.getElementById('sidebarBackdrop');
  if (sb && sb.parentElement !== document.body) document.body.appendChild(sb);
  if (bd && bd.parentElement !== document.body) document.body.appendChild(bd);
}
function toggleSidebar() {
  _ensureSidebarPortal();
  const sb = document.querySelector('.sidebar');
  const bd = document.getElementById('sidebarBackdrop');
  const open = sb.classList.toggle('open');
  bd.classList.toggle('open', open);
}
function closeSidebar() {
  const sb = document.querySelector('.sidebar');
  const bd = document.getElementById('sidebarBackdrop');
  if (sb) sb.classList.remove('open');
  if (bd) bd.classList.remove('open');
}

// ============================================================
// TOAST
// ============================================================
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  // Un aviso nuevo reinicia el tiempo (antes el anterior lo cerraba antes de tiempo)
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 2500 + Math.min(msg.length * 30, 2500));
}

// ============================================================
// ESTADÍSTICAS EN VIVO (recinto seleccionado)
// ============================================================
let PARKIUM_CENTRO = null;   // recinto activo en Inicio
let _ultimoCambio = {};      // última lectura de cámaras por recinto

async function getCentroActivo() {
  if (PARKIUM_CENTRO) return PARKIUM_CENTRO;
  const guardado = _centroPreferido;
  PARKIUM_CENTRO = CHILE_MALLS.find(m => m.id === guardado) || getActiveMalls()[0] || CHILE_MALLS[0] || null;
  ciudadDelCentro(PARKIUM_CENTRO);
  return PARKIUM_CENTRO;
}
// La ciudad de arriba siempre es la del recinto que se está mirando
function ciudadDelCentro(m) {
  if (!m || !m.city || selectedCity.split(',')[0].trim() === m.city) return;
  selectedCity = `${m.city}, Chile`;
  guardarPref({ ciudad: selectedCity }).catch(() => {});
  const lt = document.getElementById('locationText'); if (lt) lt.textContent = selectedCity;
}

// Los números cambian contando hasta el valor nuevo (y destellan), así se nota el cambio en vivo
const SIN_MOVIMIENTO = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function animarNumero(el, nuevo) {
  const viejo = el.dataset.v === undefined ? null : Number(el.dataset.v);
  el.dataset.v = nuevo;
  if (viejo === null || viejo === nuevo || SIN_MOVIMIENTO) { el.textContent = nuevo.toLocaleString('es-CL'); return; }
  const t0 = performance.now(), dur = 450;
  cancelAnimationFrame(el._raf);
  const paso = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = Math.round(viejo + (nuevo - viejo) * e).toLocaleString('es-CL');
    if (k < 1) el._raf = requestAnimationFrame(paso);
  };
  el._raf = requestAnimationFrame(paso);
  // Respaldo: si el navegador frena la animación (pestaña de fondo), el valor final se escribe igual
  clearTimeout(el._fin); el._fin = setTimeout(() => { cancelAnimationFrame(el._raf); el.textContent = nuevo.toLocaleString('es-CL'); }, dur + 80);
  el.classList.remove('destello'); void el.offsetWidth; el.classList.add('destello');
}
function pintarStats(r) {
  const set = (id, val) => { const el = document.getElementById(id); if (el) animarNumero(el, Number(val)); };
  set('statsTotal', r.total);
  set('statsAvail', r.disponibles);
  set('statsOcc',   r.ocupada + r.reservada);
  const pct = r.pct_ocupacion;
  const elP = document.querySelector('.donut-center'); if (elP) elP.textContent = pct + '%';
  const circum = 2 * Math.PI * 19;
  const elD = document.querySelector('.donut-card circle:last-child');
  if (elD) {
    elD.setAttribute('stroke-dasharray', circum.toFixed(1));
    elD.setAttribute('stroke-dashoffset', (circum * (1 - pct / 100)).toFixed(1));
    elD.setAttribute('stroke', pct >= 85 ? '#ff4d6d' : pct >= 60 ? '#ffb020' : '#00c97a');
  }
  const m = PARKIUM_CENTRO; if (!m) return;
  const z = document.getElementById('statsZona'); if (z) z.textContent = m.name;
  const rc = document.getElementById('resumenCard'); if (rc) rc.classList.remove('cargando');
  // Aviso según la ocupación real del recinto
  const banner = document.getElementById('alertBanner'), txt = document.getElementById('alertText'), icon = document.getElementById('alertIcon');
  if (!banner) return;
  banner.classList.remove('ok', 'full');
  if (!estaAbierto(m)) { icon.textContent = '🌙'; txt.textContent = `${m.name} está cerrado · abre a las ${m.opens}`; banner.classList.add('full'); }
  else if (!r.disponibles) { icon.textContent = '⛔'; txt.textContent = `${m.name} está lleno en este momento`; banner.classList.add('full'); }
  // El número ya está grande en el resumen: el aviso solo dice qué significa
  else if (pct >= 75) { icon.textContent = '⚠️'; txt.textContent = 'Alta demanda: conviene reservar antes de ir'; }
  else { icon.textContent = '✅'; txt.textContent = 'Buena disponibilidad en este momento'; banner.classList.add('ok'); }
}

async function actualizarStatsReales() {
  try {
    const centro = await getCentroActivo();
    if (!centro) return;
    if (!centro.conectado) {   // sin cámaras: no se muestran cupos
      ['statsAvail', 'statsTotal', 'statsOcc'].forEach(id => { const el = document.getElementById(id); if (el) { el.textContent = '—'; delete el.dataset.v; } });
      const z = document.getElementById('statsZona'); if (z) z.textContent = centro.name;
      document.getElementById('resumenCard')?.classList.remove('cargando');
      const b = document.getElementById('alertBanner'); b.classList.remove('ok', 'full');
      document.getElementById('alertIcon').textContent = '🕓';
      document.getElementById('alertText').textContent = 'Próximamente: este recinto aún no tiene cámaras de Parkium';
      return;
    }
    pintarStats(await ParkiumAPI.getResumen(centro.id));
  } catch (e) {
    console.warn('No se pudieron cargar las estadísticas:', e.message);
  }
}

// Una sola suscripción para todos los recintos: lista, mapa de espacios,
// estadísticas y marcadores se actualizan solos cuando una cámara detecta un cambio.
let _canalVivo = null, _pintarT = null;
function suscribirEnVivo() {
  if (_canalVivo) return;
  const cambiadas = new Set();   // plazas que cambiaron desde el último repintado
  const alCambiar = (centroId, ids) => {
    if (centroId) _ultimoCambio[centroId] = Date.now();
    if (ids && ids.length < 30) ids.forEach(id => cambiadas.add(id));   // una recarga completa no destella
    actualizarCuposMalls();
    clearTimeout(_pintarT);
    _pintarT = setTimeout(() => {
      actualizarListaEnVivo();
      if (PARKIUM_CENTRO && (!centroId || centroId === PARKIUM_CENTRO.id)) {
        renderLevelTabs(); renderSpotGrid(); actualizarStatsReales();
        cambiadas.forEach(id => document.querySelector(`#spotGrid .lot-spot[data-id="${CSS.escape(id)}"]`)?.classList.add('pk-cambio'));
        avisarSiTomaronPlaza();
      }
      cambiadas.clear();
      if (leafletMap) { renderMapMarkers(mapMallsVisibles(), true); }
    }, 120);
  };
  _canalVivo = ParkiumAPI.suscribirTodo
    ? ParkiumAPI.suscribirTodo(alCambiar)
    : ParkiumAPI.suscribirDisponibilidad(PARKIUM_CENTRO && PARKIUM_CENTRO.id, () => alCambiar(PARKIUM_CENTRO.id));
  if (ParkiumAPI.alCambiarReservas) ParkiumAPI.alCambiarReservas(() => cargarReservasReales());
  // Cambios hechos en el panel del recinto (tarifa, horario, reservas): se ven al instante
  if (Parkium.db && Parkium.db.on) Parkium.db.on('centros', async () => {
    const id = PARKIUM_CENTRO && PARKIUM_CENTRO.id;
    await cargarRecintos();
    PARKIUM_CENTRO = CHILE_MALLS.find(m => m.id === id) || PARKIUM_CENTRO;
    renderMallsListInicio(); cargarPlazasReales(); actualizarStatsReales();
  });
  // Al recuperar la conexión, avisar que los cupos volvieron a estar al día
  let _conAnterior = 'en_vivo';
  if (Parkium.db && Parkium.db.on) Parkium.db.on('conexion', (c) => {
    if (c.estado === 'en_vivo' && (_conAnterior === 'reconectando' || _conAnterior === 'sin_red')) showToast('✓ Conectado de nuevo · cupos al día');
    _conAnterior = c.estado;
    pintarEnVivo();
  });
  setInterval(pintarEnVivo, 1000);
}

function haceTxt(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
}
function pintarEnVivo() {
  const m = PARKIUM_CENTRO;
  // Con el detector conectado, el nivel que cubre la cámara está en vivo de verdad
  const det = ParkiumAPI.modo === 'demo' && Parkium.db.detector ? Parkium.db.detector() : null;
  const real = det && det.conectado && m && det.centro === m.id;
  const demo = ParkiumAPI.modo === 'demo' && !real;
  const t = document.getElementById('liveTag');
  if (t && m) {
    const ult = _ultimoCambio[m.id];
    t.textContent = real ? `● En vivo · cámara ${det.nivel} ${det.ultimo ? haceTxt(det.ultimo) : ''}` : `${demo ? 'Simulado' : 'En vivo'} · cámaras ${ult ? haceTxt(ult) : 'conectadas'}`;
    t.classList.toggle('demo', demo);
  }
  const tl = document.getElementById('liveTagLista');
  if (tl) { tl.textContent = demo ? '● Demo' : '● En vivo'; tl.classList.toggle('demo', demo); }
  // Si la conexión se cortó, no decir "En vivo": avisar desde cuándo no se actualiza
  const con = Parkium.db.conexion ? Parkium.db.conexion() : null;
  const caido = !!con && (con.estado === 'reconectando' || con.estado === 'sin_red');
  const av = document.getElementById('conexionAviso');
  if (av) {
    av.hidden = !caido;
    if (caido) {
      av.classList.toggle('sin-red', con.estado === 'sin_red');
      document.getElementById('conexionTxt').textContent = con.estado === 'sin_red'
        ? `Sin conexión. Los cupos pueden no estar al día (última actualización ${haceTxt(con.sincronizado)}).`
        : `Reconectando… Los cupos mostrados son de ${haceTxt(con.sincronizado)}.`;
    }
  }
  if (caido) {
    const txt = `⚠ Sin actualizar · ${haceTxt(con.sincronizado)}`;
    [t, tl].forEach(el => { if (el) { el.textContent = txt; el.classList.add('viejo'); } });
  } else {
    [t, tl].forEach(el => el && el.classList.remove('viejo'));
  }
}

// ============================================================
// MALLS LIST (Inicio) + BUSCADOR DE RECINTOS
// ============================================================
let _busqueda = '';
function normalizar(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

function buscarRecinto(v) {
  _busqueda = v.trim();
  document.querySelector('.inicio-left').classList.toggle('buscando', !!_busqueda);
  renderMallsListInicio();
  clearTimeout(buscarRecinto._t); buscarRecinto._t = setTimeout(enfocarVista, 600);   // no reabrir el canal en cada letra
}

function mallsInicio() {
  if (!_busqueda) return getActiveMalls();
  const q = normalizar(_busqueda);
  return CHILE_MALLS.filter(m => normalizar(`${m.name} ${m.city} ${m.address}`).includes(q)).sort((a, b) => b.conectado - a.conectado);
}

function filaMall(mall) {
  const abierto = estaAbierto(mall);
  const [k, at] = textoCupos(mall), ac = 'mall-avail-' + k;
  const extra = (mall.piloto ? '<span class="mall-tag">Piloto</span>' : '') + (!mall.conectado ? '<span class="mall-tag prox">Próximamente</span>' : !mall.perMin ? '<span class="mall-tag ok">Gratis</span>' : '');
  return `<div class="mall-row${PARKIUM_CENTRO && PARKIUM_CENTRO.id === mall.id ? ' selected' : ''}" data-id="${mall.id}" role="button" tabindex="0">
      <div class="mall-row-icon">${mall.icon}</div>
      <div class="mall-row-info">
        <div class="mall-row-name">${esc(mall.name)} ${extra}</div>
        <div class="mall-row-addr">${esc(mall.city)}${mall.address && mall.address !== mall.city ? ' · ' + esc(mall.address) : ''}</div>
        <div class="mall-row-avail ${ac}" data-avail>${at}</div>
      </div>
      <div class="mall-row-side">
        <div class="mall-price">${precioTxt(mall)}</div>
        <div class="mall-row-btns">
          <button class="mall-ruta" data-ruta="${mall.id}" title="Cómo llegar" aria-label="Cómo llegar a ${esc(mall.name)}">${ico('ruta')}</button>
          ${mall.reservable && mall.conectado ? `<button class="mall-reservar" data-reservar="${mall.id}"${abierto && mall.avail > 0 ? '' : ' disabled'} aria-label="Reservar en ${esc(mall.name)}">Reservar</button>` : ''}
        </div>
      </div>
    </div>`;
}

let _claveLista = '';
function renderMallsListInicio() {
  const container = document.getElementById('mallsListInicio');
  if (!container) return;
  const lista = mallsInicio();
  const city = selectedCity.split(',')[0].trim();
  const titulo = document.getElementById('mallsTitle');
  if (titulo) titulo.textContent = _busqueda ? `Resultados para «${_busqueda}»` : `Estacionamientos en ${city}`;
  _claveLista = lista.map(m => m.id).join() + '|' + (PARKIUM_CENTRO && PARKIUM_CENTRO.id);
  if (!lista.length) {
    const ciudades = ciudadesConParkium();
    container.innerHTML = `<div class="empty-state" style="padding:18px 10px">${_busqueda ? 'No encontramos recintos con ese nombre.' : `Aún no hay recintos con cámaras conectadas en ${esc(city)}.`}<br>
      <span style="font-size:12px">Prueba en: ${ciudades.map(c => `<a href="#" class="link-ciudad" data-ciudad="${esc(c)}">${esc(c)}</a>`).join(' · ')}</span></div>`;
    return;
  }
  container.innerHTML = lista.map(filaMall).join('');
}

// En vivo solo cambian los números (la lista no se redibuja y no se pierde el toque)
function actualizarListaEnVivo() {
  const lista = mallsInicio();
  if (lista.map(m => m.id).join() + '|' + (PARKIUM_CENTRO && PARKIUM_CENTRO.id) !== _claveLista) { renderMallsListInicio(); return; }
  lista.forEach(m => {
    const el = document.querySelector(`#mallsListInicio .mall-row[data-id="${m.id}"] [data-avail]`);
    if (!el) return;
    const abierto = estaAbierto(m);
    const [k, txt] = textoCupos(m);
    el.className = 'mall-row-avail mall-avail-' + k; el.textContent = txt;
    const btn = document.querySelector(`#mallsListInicio [data-reservar="${m.id}"]`);
    if (btn) btn.disabled = !(abierto && m.avail > 0);
  });
  if (document.getElementById('newResModal').classList.contains('open') && newResStep === 1) pintarListaReserva();
  if (document.getElementById('screen-reservas').classList.contains('active')) renderReservationsMallList();
}

document.addEventListener('click', (e) => {
  const ruta = e.target.closest('.mall-ruta');
  if (ruta) { e.stopPropagation(); navigateTo('mapa'); setTimeout(() => selectMall(ruta.dataset.ruta), 400); return; }
  const res = e.target.closest('.mall-reservar');
  if (res) { e.stopPropagation(); reservarEn(res.dataset.reservar); return; }
  const fila = e.target.closest('#mallsListInicio .mall-row');
  if (fila) { seleccionarCentro(fila.dataset.id, true); return; }
  const ciu = e.target.closest('.link-ciudad');
  if (ciu) { e.preventDefault(); document.getElementById('inicioSearch').value = ''; _busqueda = ''; document.querySelector('.inicio-left').classList.remove('buscando'); selectCity(ciu.dataset.ciudad); }
});
document.addEventListener('keydown', (e) => {
  const fila = e.target.closest && e.target.closest('#mallsListInicio .mall-row');
  if (fila && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); seleccionarCentro(fila.dataset.id, true); }
});

// Elegir recinto: muestra su mapa de espacios y sus estadísticas
function seleccionarCentro(id, desplazar) {
  const m = CHILE_MALLS.find(x => x.id === id); if (!m) return;
  PARKIUM_CENTRO = m; guardarPref({ centro: id }).catch(() => {});
  ciudadDelCentro(m);
  enfocarVista();
  currentLevel = null; selectedSpot = null;
  const sel = document.getElementById('centroSelector'); if (sel) sel.value = id;
  const search = document.getElementById('spotSearch'); if (search) search.value = '';
  renderMallsListInicio(); cargarPlazasReales(); actualizarStatsReales(); pintarEnVivo();
  if (desplazar) {
    const card = document.querySelector('.parking-card');
    if (card && window.innerWidth <= 700) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

// ============================================================
// MAPA DE ESPACIOS POR NIVEL (plano exacto del recinto)
// Cada nivel tiene su plano en metros: pasillos, rampas, ascensores,
// entrada y cada plaza en su posición real.
// ============================================================
function nivelActual() {
  const m = PARKIUM_CENTRO; if (!m || !m.niveles.length) return null;
  return m.niveles.find(n => n.id === currentLevel) || m.niveles[0];
}
function estadoDe(plazaId) { return ParkiumAPI.estadoPlaza ? ParkiumAPI.estadoPlaza(plazaId) : 'libre'; }
function miPlazaReservada() {
  const r = reservationsData.find(x => x.status === 'active' || x.status === 'upcoming' || x.status === 'pending');
  return r ? r.plazaId : null;
}

function renderLevelTabs() {
  const cont = document.getElementById('levelTabs'), m = PARKIUM_CENTRO;
  if (!cont || !m) return;
  const nv = nivelActual();
  cont.innerHTML = m.niveles.map(n => {
    const libres = (m.porNivel[n.id] || {}).libre ?? '';
    return `<button class="level-tab${nv && nv.id === n.id ? ' active' : ''}" onclick="selectLevel('${n.id}',this)">${esc(n.nombre)} <span class="lt-n">${libres}</span></button>`;
  }).join('');
  const t = document.getElementById('pmTitle'); if (t) t.textContent = m.name;
}

function renderSpotGrid(filter) {
  const container = document.getElementById('spotGrid');
  if (!container) return;
  if (filter === undefined) { const s = document.getElementById('spotSearch'); filter = s ? s.value : ''; }
  if (PARKIUM_CENTRO && !PARKIUM_CENTRO.conectado) {
    container.innerHTML = `<div class="empty-state" style="padding:28px 16px;line-height:1.6"><b>${esc(PARKIUM_CENTRO.name)}</b> todavía no tiene cámaras de Parkium.<br>Cuando las instale, aquí verás su plano y sus cupos en vivo. Mientras tanto puedes ver cómo llegar en el Mapa.</div>`;
    return;
  }
  const nv = nivelActual();
  if (!nv) { container.innerHTML = '<div class="empty-state">Elige un recinto para ver su mapa de espacios.</div>'; return; }
  if (nv.conteo_ocupados != null) {
    // Nivel medido contando autos en su entrada: se sabe cuántas plazas quedan, no cuáles
    const x = (PARKIUM_CENTRO.porNivel || {})[nv.id] || {};
    container.innerHTML = `<div class="empty-state conteo-nivel"><b>${x.libre ?? 0} libres</b> de ${x.total ?? nv.plazas.length} en ${esc(nv.nombre)}<br>
      <span>Este nivel cuenta los autos en su entrada: al llegar, estaciona en cualquier plaza libre. Aquí no se reserva una plaza puntual.</span></div>`;
    return;
  }
  const scrollL = container.scrollLeft, scrollT = container.scrollTop;
  const ancho = container.clientWidth || 300;
  container.innerHTML = PlanoOscuro.svg(nv, {
    // _zoom 0 = nivel completo a lo ancho; 1, 2, 3 = más grande (el plano se desplaza)
    anchoPx: ancho * (_zoom ? ZOOMS[_zoom] : 1),
    pxMin: _zoom ? (window.innerWidth <= 700 ? 8 : 0) * ZOOMS[_zoom] : 0,
    mia: miPlazaReservada(), filtro: filter, nombre: PARKIUM_CENTRO.name, estadoDe,
    accion: (p, estado) => estado === 'libre'
      ? `onclick="showSpotDetail('${p.id}')" tabindex="0" role="button" aria-label="Plaza ${p.codigo} libre${PlanoOscuro.TIPO[p.tipo] ? ', ' + PlanoOscuro.TIPO[p.tipo] : ''}"`
      : '',
  });
  container.scrollLeft = scrollL; container.scrollTop = scrollT;
}

// Zoom del plano. En celular parte acercado (8 px por metro) para poder tocar las plazas.
const ZOOMS = [0, 1, 1.6, 2.4];
let _zoom = window.innerWidth <= 700 ? 1 : 0;
function zoomPlano(d) {
  const c = document.getElementById('spotGrid'); if (!c) return;
  // Mantiene centrado lo que se estaba mirando
  const cx = (c.scrollLeft + c.clientWidth / 2) / (c.scrollWidth || 1), cy = (c.scrollTop + c.clientHeight / 2) / (c.scrollHeight || 1);
  _zoom = d === 0 ? (_zoom === 0 ? (window.innerWidth <= 700 ? 1 : 0) : 0) : Math.max(0, Math.min(ZOOMS.length - 1, _zoom + d));
  if (window.innerWidth > 700 && _zoom === 1) _zoom = d > 0 ? 2 : 0;   // en computador 1 = nivel completo
  renderSpotGrid();
  c.scrollLeft = cx * c.scrollWidth - c.clientWidth / 2; c.scrollTop = cy * c.scrollHeight - c.clientHeight / 2;
  c.querySelector('svg')?.classList.add('zoom-entra');
}
function selectLevel(id, btn) {
  currentLevel = id;
  document.querySelectorAll('.level-tab').forEach(t => t.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderSpotGrid();
}
function filterSpots(v) { renderSpotGrid(v); }

// Teclado: Enter sobre una plaza libre abre su detalle
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('#spotGrid [role="button"]')) {
    e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
});

function cargarPlazasReales() {
  renderLevelTabs();
  renderSpotGrid();
}

// Selector de recinto (todos los recintos conectados, agrupados por ciudad)
function poblarSelectorCentros() {
  const sel = document.getElementById('centroSelector');
  if (!sel) return;
  sel.innerHTML = ciudadesConParkium().map(c => `<optgroup label="${esc(c)}">${CHILE_MALLS.filter(m => m.city === c).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</optgroup>`).join('');
  if (PARKIUM_CENTRO) sel.value = PARKIUM_CENTRO.id;
}
function cambiarCentro(centroId) {
  seleccionarCentro(centroId, false);
  const m = PARKIUM_CENTRO; if (m) showToast('📍 ' + m.name);
}

// ============================================================
// DETALLE DE PLAZA → RESERVAR
// ============================================================
function buscarPlaza(plazaId) {
  for (const m of CHILE_MALLS) for (const n of m.niveles) { const p = n.plazas.find(x => x.id === plazaId); if (p) return { mall: m, nivel: n, plaza: p }; }
  return null;
}
function showSpotDetail(plazaId) {
  const d = buscarPlaza(plazaId); if (!d) return;
  selectedSpot = d;
  const tipo = { normal:'Estándar', discapacidad:'♿ Accesible (credencial)', electrico:'⚡ Carga eléctrica', familiar:'👶 Familiar', moto:'🏍️ Moto' }[d.plaza.tipo] || 'Estándar';
  document.getElementById('spotDetailTitle').textContent = `Espacio ${d.plaza.codigo}`;
  document.getElementById('spotDetailStatus').textContent = estadoDe(plazaId) === 'libre' ? '🟢 Disponible' : '🔴 Ya no está libre';
  document.getElementById('spotDetailLevel').textContent = `Nivel ${d.nivel.nombre}`;
  document.getElementById('spotDetailRate').textContent = `${precioTxt(d.mall)} · adelanto ${clp(d.mall.adelanto)}`;
  const tipoEl = document.querySelector('#spotBackdrop [data-i18n="standard_type"]'); if (tipoEl) tipoEl.textContent = tipo;
  document.getElementById('spotBackdrop').classList.add('open');
}
function closeSpotDetail(){document.getElementById('spotBackdrop').classList.remove('open');}
function bookSpotFromModal() {
  closeSpotDetail();
  if (!selectedSpot) { openNewReservationModal(); return; }
  if (estadoDe(selectedSpot.plaza.id) !== 'libre') { showToast('⚠️ Esa plaza se acaba de ocupar. Elige otra.'); return; }
  openNewReservationModal({ mallId: selectedSpot.mall.id, nivelId: selectedSpot.nivel.id, plazaId: selectedSpot.plaza.id });
}

// Si te quitan la plaza que estabas mirando, te avisamos
function avisarSiTomaronPlaza() {
  if (!selectedSpot || !document.getElementById('spotBackdrop').classList.contains('open')) return;
  if (estadoDe(selectedSpot.plaza.id) !== 'libre') {
    document.getElementById('spotDetailStatus').textContent = '🔴 Se acaba de ocupar';
  }
}

// ============================================================
// MAP (LEAFLET)
// ============================================================
function mapMallsVisibles() {
  const act = getActiveMalls();
  const base = act.length ? act : CHILE_MALLS;
  return mapFilter === 'todos' ? base : base.filter(m => m.tags.includes(mapFilter));
}
function initMap() {
  if(leafletMap)return;
  const mapEl=document.getElementById('leaflet-map');
  if(!mapEl)return;
  mapEl.style.height='100%';
  const malls = getActiveMalls().length ? getActiveMalls() : CHILE_MALLS;
  const c = malls[0] || { lat:-35.4264, lng:-71.6553 };
  leafletMap=L.map('leaflet-map',{center:[c.lat,c.lng],zoom:13,zoomControl:false,attributionControl:true});
  // OpenStreetMap (libre, sin llave). Se oscurece con CSS para mantener el estilo de la app.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(leafletMap);
  // Si el mapa se crea mientras su pantalla todavía se está mostrando (o cambia el tamaño de la ventana),
  // Leaflet calcula mal su tamaño y solo dibuja un cuadro: se recalcula cada vez que el contenedor cambia
  if (window.ResizeObserver) new ResizeObserver(() => leafletMap && leafletMap.invalidateSize()).observe(mapEl);
  renderMapMarkers(mapMallsVisibles());
  // Encuadre inicial sin animación: si la animación de zoom no termina (pestaña en segundo plano),
  // Leaflet deja las teselas a medio escalar y el mapa se ve como un cuadro chico en el centro
  if (malls.length > 1) leafletMap.fitBounds(L.latLngBounds(malls.map(m => [m.lat, m.lng])).pad(.4), { maxZoom: 15, animate: false });
  if(navigator.geolocation){
    navigator.geolocation.getCurrentPosition(pos=>{
      const {latitude:lat,longitude:lng}=pos.coords;
      userMarker=L.circleMarker([lat,lng],{radius:8,fillColor:'#4a9eff',color:'#fff',weight:2,fillOpacity:1}).addTo(leafletMap);
      actualizarCuposMalls();
    },()=>{});
  }
}

// Marcador del recinto: color según cupos; gris y sin número si aún no tiene cámaras
function iconoRecinto(mall) {
  const cls = !mall.conectado ? 'marker-prox' : !estaAbierto(mall) ? 'marker-full' : mall.avail > 20 ? 'marker-avail' : mall.avail > 0 ? 'marker-low' : 'marker-full';
  const badge = mall.conectado ? `<span class="marker-badge">${mall.avail}</span>` : '';
  return L.divIcon({className:'',html:`<div class="custom-marker ${cls}${selectedMallId===mall.id?' marker-sel':''}">${mall.icon}${badge}</div>`,iconSize:[34,34],iconAnchor:[17,17]});
}
function renderMapMarkers(malls, soloActualizar) {
  if (!leafletMap) return;
  if (soloActualizar && Object.keys(markers).length === malls.length && malls.every(m => markers[m.id])) {
    malls.forEach(mall => {
      const k = markers[mall.id];
      k.marker.setIcon(iconoRecinto(mall));
    });
    actualizarCardsMapa(malls);
    return;
  }
  Object.values(markers).forEach(m=>{if(m.marker)m.marker.remove();if(m.circle)m.circle.remove();});
  markers={};
  malls.forEach(mall=>{
    const icon=iconoRecinto(mall);
    const m=L.marker([mall.lat,mall.lng],{icon,title:mall.name}).addTo(leafletMap);
    m.on('click',()=>selectMall(mall.id));
    markers[mall.id]={marker:m,circle:null,data:mall};
  });
  renderMapCards(malls);
}

function textoCupos(mall) {
  // Sin cámaras no hay cupos que mostrar: no se inventan
  if (!mall.conectado) return ['prox', 'Aún sin cámaras de Parkium'];
  if (!estaAbierto(mall)) return ['full', `Cerrado · abre ${mall.opens}`];
  return [mall.avail > 20 ? 'ok' : mall.avail > 0 ? 'low' : 'full', mall.avail > 0 ? `${mall.avail} disponibles de ${mall.total}` : 'Sin disponibilidad'];
}
function renderMapCards(malls) {
  const container=document.getElementById('mbsCards');
  if(!container)return;
  container.innerHTML='';
  if (!malls.length) { container.innerHTML = '<div class="empty-state" style="padding:20px 6px">No hay recintos con ese filtro.</div>'; return; }
  malls.forEach(mall=>{
    const [ac, at] = textoCupos(mall);
    const div=document.createElement('div');
    div.className='mbs-card'+(selectedMallId===mall.id?' selected':'');
    div.id='mbs-'+mall.id;
    div.innerHTML=`
      <div class="mbs-card-top">
        <div class="mbs-card-icon">${mall.icon}</div>
        <div><div class="mbs-card-name">${esc(mall.name)}</div><div class="mbs-card-addr">${esc(mall.address || mall.city)}</div></div>
      </div>
      <div class="mbs-card-avail ${ac}" data-avail>${at}</div>
      <div class="mbs-card-price">${precioTxt(mall)} • Cierra ${mall.closes} • ${mall.covered?'🏛 Techado':'🌤 Descubierto'}</div>
      <div style="display:flex;gap:6px">
        <button class="mbs-card-nav" onclick="selectMall('${mall.id}')">🔵 Cómo llegar</button>
        <button class="mbs-card-nav mbs-card-plano" onclick="verPlanoDesdeMapa('${mall.id}')">🅿️ Ver plazas</button>
      </div>
    `;
    div.onclick=(e)=>{if(e.target.tagName!=='BUTTON')selectMall(mall.id);};
    container.appendChild(div);
  });
}
function actualizarCardsMapa(malls) {
  malls.forEach(mall => {
    const el = document.querySelector(`#mbs-${mall.id} [data-avail]`); if (!el) return;
    const [ac, at] = textoCupos(mall);
    el.className = 'mbs-card-avail ' + ac; el.textContent = at;
  });
}
function verPlanoDesdeMapa(id) { navigateTo('inicio'); seleccionarCentro(id, true); }

// Forma del estacionamiento y sus entradas en el mapa (las dibuja el admin en su panel)
let capaRecinto = null;
function dibujarRecinto(mall) {
  if (capaRecinto) { capaRecinto.remove(); capaRecinto = null; }
  if (!leafletMap || !mall) return;
  capaRecinto = L.layerGroup().addTo(leafletMap);
  if (mall.contorno) L.polygon(mall.contorno, { color: '#4a9eff', weight: 2, fillColor: '#4a9eff', fillOpacity: .12, dashArray: '6 4' })
    .bindTooltip(`Estacionamiento de ${esc(mall.name)}`).addTo(capaRecinto);
  mall.entradas.forEach(e => {
    const veh = e.tipo !== 'peatonal';
    L.marker([e.lat, e.lng], { icon: L.divIcon({ className: '', html: `<div class="entrada-mapa ${veh ? 'veh' : 'pea'}">${veh ? '➜' : '🚶'}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .bindTooltip(`${veh ? 'Entrada de autos' : 'Acceso peatonal'}: ${esc(e.nombre || '')}`).addTo(capaRecinto);
  });
}
// Destino de la ruta: la entrada de autos (no el centro del edificio, que puede estar a una cuadra)
function destinoRuta(mall) {
  const e = mall.entradas.find(x => x.tipo !== 'peatonal');
  return e ? { lat: e.lat, lng: e.lng, nombre: e.nombre } : { lat: mall.lat, lng: mall.lng, nombre: '' };
}
async function selectMall(id) {
  selectedMallId=id;
  const mall=CHILE_MALLS.find(m=>m.id===id);
  if(!mall)return;
  dibujarRecinto(mall);
  const dst = destinoRuta(mall);
  if (leafletMap && !markers[id]) { mapFilter = 'todos'; document.querySelectorAll('.filter-pill').forEach((p,i)=>p.classList.toggle('active', i===0)); renderMapMarkers(CHILE_MALLS); }
  if(leafletMap){ if (mall.contorno) leafletMap.fitBounds(L.latLngBounds(mall.contorno), { padding: [40, 40], maxZoom: 18 }); else leafletMap.setView([mall.lat,mall.lng],16); }
  document.querySelectorAll('.mbs-card').forEach(c=>c.classList.remove('selected'));
  const card=document.getElementById('mbs-'+id);
  if(card){card.classList.add('selected');card.scrollIntoView({behavior:'smooth',block:'nearest',inline:'nearest'});}
  renderMapMarkers(mapMallsVisibles(), true);
  const rb=document.getElementById('routeInfoBar');
  document.getElementById('ribName').textContent=mall.name;
  document.getElementById('ribDist').innerHTML=`${esc(mall.address || mall.city)}${dst.nombre ? ' • entrada: ' + esc(dst.nombre) : ''} • ${precioTxt(mall)} • <a href="https://www.google.com/maps/dir/?api=1&destination=${dst.lat},${dst.lng}" target="_blank" rel="noopener" style="color:#4a9eff">Abrir en Google Maps</a>`;
  rb.classList.add('visible');
  if(userMarker&&leafletMap){
    const ul=userMarker.getLatLng();
    if(currentRoute){currentRoute.remove();currentRoute=null;}
    // Ruta real por calles (OSRM); si falla, línea recta
    let coords=[[ul.lat,ul.lng],[dst.lat,dst.lng]], info=`${(calcDist(ul.lat,ul.lng,dst.lat,dst.lng)).toFixed(1)} km en línea recta`;
    try{
      const res=await fetch(`${PARKIUM_CONFIG.OSRM_URL}${ul.lng},${ul.lat};${dst.lng},${dst.lat}?overview=full&geometries=geojson`,{signal:AbortSignal.timeout(6000)});
      const j=await res.json();
      if(j.routes&&j.routes[0]){coords=j.routes[0].geometry.coordinates.map(([lng,lat])=>[lat,lng]);info=`${(j.routes[0].distance/1000).toFixed(1)} km · ${Math.max(1,Math.round(j.routes[0].duration/60))} min en auto`;}
    }catch{}
    if (selectedMallId !== id) return;
    currentRoute=L.polyline(coords,{color:'#4a9eff',weight:4,opacity:.9}).addTo(leafletMap);
    leafletMap.fitBounds(L.latLngBounds(coords),{padding:[40,40]});
    document.getElementById('ribDist').innerHTML=`${info}${dst.nombre ? ' a la entrada ' + esc(dst.nombre) : ''} • ${mall.avail} cupos libres • <a href="https://www.google.com/maps/dir/?api=1&destination=${dst.lat},${dst.lng}" target="_blank" rel="noopener" style="color:#4a9eff">Google Maps</a> · <a href="https://waze.com/ul?ll=${dst.lat},${dst.lng}&navigate=yes" target="_blank" rel="noopener" style="color:#4a9eff">Waze</a>`;
  }
}

function clearRoute(){if(capaRecinto){capaRecinto.remove();capaRecinto=null;}if(currentRoute){currentRoute.remove();currentRoute=null;}document.getElementById('routeInfoBar').classList.remove('visible');selectedMallId=null;document.querySelectorAll('.mbs-card').forEach(c=>c.classList.remove('selected'));renderMapMarkers(mapMallsVisibles(),true);}
function recenterMap(){if(leafletMap&&userMarker)leafletMap.setView(userMarker.getLatLng(),15);else if(leafletMap){const ms=getActiveMalls();if(ms[0])leafletMap.setView([ms[0].lat,ms[0].lng],14);}}
function calcDist(lat1,lon1,lat2,lon2){const R=6371,dLat=(lat2-lat1)*Math.PI/180,dLon=(lon2-lon1)*Math.PI/180,a=Math.sin(dLat/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));}

function setMapFilter(f,el){
  mapFilter=f;
  document.querySelectorAll('.filter-pill').forEach(p=>p.classList.remove('active'));
  el.classList.add('active');
  if (f === 'cercano' && !userMarker) showToast('📍 Activa tu ubicación para ver los cercanos');
  renderMapMarkers(mapMallsVisibles());
}

function filterMapParkings(v){
  const q = normalizar(v);
  const filtered = (q ? CHILE_MALLS : mapMallsVisibles()).filter(m => normalizar(`${m.name} ${m.address} ${m.city}`).includes(q));
  renderMapMarkers(filtered);
}

// ============================================================
// RESERVATIONS
// ============================================================
// Estados: pending (esperando pago) · upcoming (reservada, en camino)
//          active (estacionado) · used (terminada, cancelada o vencida)
function mapearReserva(r) {
  const st = { pendiente_pago:'pending', confirmada:'upcoming', activa:'active' }[r.estado] || 'used';
  const mall = CHILE_MALLS.find(m => m.id === r.centro_id);
  return {
    id:r.id, mallId:r.centro_id, plazaId:r.plaza_id, name:r.centro_nombre, spot:r.codigo, nivel:r.nivel,
    icon: mall ? mall.icon : ico('p'), status:st, estado:r.estado,
    date: new Date(r.creada).toLocaleDateString('es-CL',{day:'numeric',month:'short'}), time: hhmm(r.creada),
    expira:r.expira, minutosLlegada:r.minutos_llegada, llegada:r.llegada, perMin:r.tarifa_min, adelanto:r.adelanto, cargo:r.cargo_servicio||0,
    pago:r.pago, pagada:r.pagada, total:r.total, saldo:r.saldo, minutos:r.minutos, reembolso:r.reembolso,
    closes: mall ? mall.closes : '',
  };
}

function renderReservations() {
  const container=document.getElementById('reservasContainer');
  if(!container)return;
  container.innerHTML='';
  const grupos = [
    ['active', t('badge_active')], ['upcoming', 'Reservada'], ['pending', 'Esperando pago'], ['used', 'Historial'],
  ];
  grupos.forEach(([st, titulo]) => {
    const lista = reservationsData.filter(r => r.status === st);
    if (!lista.length) return;
    const sec=document.createElement('div');
    sec.innerHTML=`<div class="res-section-title">${titulo}</div>`;
    lista.forEach(r=>sec.appendChild(buildResCard(r)));
    container.appendChild(sec);
  });
  if(!reservationsData.length)container.innerHTML=`<div class="empty-state">Aún no tienes reservas.<br><span style="font-size:12px">Elige un recinto en Inicio, toca una plaza libre y resérvala.</span></div>`;
  const prc=document.getElementById('profileResCount'); if(prc) prc.textContent=reservationsData.filter(r=>r.estado==='finalizada'||r.status==='active'||r.status==='upcoming').length;
  const pmin=document.getElementById('profileMinutes'); if(pmin) pmin.textContent=reservationsData.reduce((a,r)=>a+(r.minutos||0),0)+' min';
  if(activeTimerInterval)clearInterval(activeTimerInterval);
  if (reservationsData.some(r => r.status === 'active' || r.status === 'upcoming')) {
    tickReservas(); activeTimerInterval = setInterval(tickReservas, 1000);
  }
}

const _avisadas = new Set(dbLoad('avisadas', []));
function tickReservas() {
  reservationsData.forEach(r => {
    if (r.status === 'upcoming') {
      const rest = r.expira - Date.now();
      if (rest <= 0) { cargarReservasReales(); return; }
      const el = document.getElementById('timer-' + r.id);
      if (el) el.textContent = `${Math.floor(rest / 60000)}:${String(Math.floor(rest / 1000) % 60).padStart(2, '0')}`;
      const bar = document.getElementById('bar-' + r.id);
      if (bar) { bar.style.width = (100 * rest / (r.minutosLlegada * 60000)).toFixed(2) + '%'; bar.classList.toggle('urgente', rest <= 5 * 60000); }
      if (rest <= 5 * 60000 && !_avisadas.has(r.id)) {
        _avisadas.add(r.id); dbSave('avisadas', [..._avisadas]);
        avisar('⏰ Te quedan 5 minutos', `Tu plaza ${r.spot} (${r.nivel}) en ${r.name} se libera a las ${hhmm(r.expira)}.`);
      }
    } else if (r.status === 'active') {
      // El tiempo corre desde tu llegada real (detectada por la cámara)
      const seg = Math.max(0, Math.floor((Date.now() - r.llegada) / 1000));
      const el = document.getElementById('timer-' + r.id);
      if (el) el.textContent = `${String(Math.floor(seg / 3600)).padStart(2, '0')}:${String(Math.floor(seg / 60) % 60).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`;
      const consumo = Math.max(1, Math.ceil(seg / 60)) * r.perMin;
      const c1 = document.getElementById('livecost-' + r.id); if (c1) c1.textContent = clp(consumo);
      const c2 = document.getElementById('saldo-' + r.id); if (c2) c2.textContent = clp(Math.max(0, consumo - r.adelanto));
      const mall = CHILE_MALLS.find(m => m.id === r.mallId);
      if (mall && !_avisadas.has(r.id + 'cierre')) {
        const d = ahora(), faltan = minDelDia(mall.closes) - (d.getHours() * 60 + d.getMinutes());
        if (faltan > 0 && faltan <= 60) {
          _avisadas.add(r.id + 'cierre'); dbSave('avisadas', [..._avisadas]);
          const notif = document.getElementById('closingNotif');
          document.getElementById('closingNotifText').textContent = `⏰ ${mall.name} cierra en ${faltan} min (${mall.closes})`;
          notif.classList.add('show'); setTimeout(() => notif.classList.remove('show'), 8000);
          avisar('🏬 El recinto cierra pronto', `${mall.name} cierra a las ${mall.closes}.`);
        }
      }
    }
  });
}

async function avisar(titulo, cuerpo) {
  showToast(titulo);
  if (!notifState.recordatorios || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) reg.showNotification(titulo, { body: cuerpo, icon: 'icons/icon-192.png', tag: 'parkium' });
    else new Notification(titulo, { body: cuerpo, icon: 'icons/icon-192.png' });
  } catch {}
}

function renderReservationsMallList() {
  const container=document.getElementById('reservas-malls-list');
  if(!container)return;
  container.innerHTML='';
  const ms = getActiveMalls().filter(m=>m.avail>0 && estaAbierto(m));
  if (!ms.length) { container.innerHTML = '<div class="empty-state" style="padding:16px">No hay recintos abiertos con cupos en tu ciudad ahora.</div>'; return; }
  ms.forEach(mall=>{
    const ac=mall.avail>20?'mall-avail-ok':'mall-avail-low';
    const div=document.createElement('div');
    div.className='mall-row';
    div.innerHTML=`<div class="mall-row-icon">${mall.icon}</div><div class="mall-row-info"><div class="mall-row-name">${esc(mall.name)}</div><div class="mall-row-addr">${esc(mall.address||mall.city)}</div><div class="mall-row-avail ${ac}">${mall.avail} disponibles</div></div><div class="mall-price">${precioTxt(mall)}</div>`;
    div.onclick=()=>{openNewReservationModal({mallId:mall.id});};
    container.appendChild(div);
  });
}

function buildResCard(r) {
  const div=document.createElement('div');
  div.className='res-card';
  const badges = {
    active:`<span class="res-badge badge-active">${t('badge_active')}</span>`,
    upcoming:`<span class="res-badge badge-upcoming">Reservada</span>`,
    pending:`<span class="res-badge badge-pending">Esperando pago</span>`,
  };
  const etiquetaFin = { finalizada:'Terminada', cancelada: r.reembolso ? 'Cancelada · reembolsada' : 'Cancelada', expirada:'Venció' }[r.estado] || 'Usada';
  const badgeHtml = badges[r.status] || `<span class="res-badge badge-used">${etiquetaFin}</span>`;
  let cuerpo = '', acciones = '';
  if (r.status === 'upcoming') {
    cuerpo = `<div class="res-detail"><span>⏳</span> Llega antes de las <strong>${hhmm(r.expira)}</strong></div>
      <div class="res-detail"><span>⏱️</span> <span class="res-timer" id="timer-${r.id}">--:--</span></div>
      <div class="res-bar" title="Tiempo restante para llegar"><div class="res-bar-fill" id="bar-${r.id}"></div></div>
      <div class="res-detail"><span>💳</span> Pagaste <strong>${clp(r.adelanto + r.cargo)}</strong>${r.cargo ? ` <small class="res-desglose">(adelanto ${clp(r.adelanto)} + servicio ${clp(r.cargo)})</small>` : ''}${r.pago ? ` · ${esc(r.pago.marca || '')} ••${esc(r.pago.ultimos4 || '')}` : ''}</div>
      <div class="res-hint">Cuando la cámara detecte tu auto en la plaza ${esc(r.spot)}, el tiempo empieza a correr solo.</div>`;
    acciones = `<div class="res-actions"><button class="res-action-btn res-btn-nav" onclick="irAReserva('${r.mallId}')">${t('res_navigate')} 🗺️</button>
      <button class="res-action-btn res-btn-plano" onclick="abrirGuia('${r.plazaId}')">Cómo llegar a la plaza 🅿️</button>
      <button class="res-action-btn res-btn-cancel" onclick="cancelReservation('${r.id}')">${t('res_cancel')}</button></div>
      ${ParkiumAPI.modo === 'demo' ? `<button class="res-demo-btn" onclick="simularLlegada('${r.id}')">📷 Simular llegada (la cámara detecta el auto)</button>` : ''}`;
  } else if (r.status === 'active') {
    cuerpo = `<div class="res-detail"><span>🚗</span> Estacionado desde las <strong>${hhmm(r.llegada)}</strong></div>
      <div class="res-detail"><span>⏱️</span> <span class="res-timer" id="timer-${r.id}">00:00:00</span></div>
      ${r.perMin
        ? `<div class="res-detail"><span>💸</span> Consumo <strong style="color:#00c97a" id="livecost-${r.id}">$0</strong> ($${r.perMin}/min)</div>
      <div class="res-detail"><span>➖</span> Adelanto <strong>${clp(r.adelanto)}</strong> · por pagar al salir <strong id="saldo-${r.id}">$0</strong></div>`
        : `<div class="res-detail"><span>💸</span> Estacionamiento <strong style="color:#00c97a">gratis</strong> · no pagas nada al salir</div>`}`;
    acciones = `<div class="res-actions"><button class="res-action-btn res-btn-plano" onclick="abrirGuia('${r.plazaId}',true)">¿Dónde dejé mi auto? 📍</button>
      <button class="res-action-btn res-btn-nav" onclick="terminarReserva('${r.id}')">Terminar y salir 🏁</button></div>`;
  } else if (r.status === 'pending') {
    cuerpo = `<div class="res-hint">Guardamos la plaza 10 minutos mientras se completa el pago.</div>`;
    acciones = `<div class="res-actions"><button class="res-action-btn res-btn-cancel" onclick="cancelReservation('${r.id}')">${t('res_cancel')}</button></div>`;
  } else {
    // Lo pagado de verdad: el adelanto más el saldo del salir (en recintos gratis, solo el adelanto)
    const monto = r.estado === 'finalizada' ? `Pagado ${clp((r.pago ? r.adelanto + r.cargo : 0) + (r.saldo || 0))} · ${r.minutos} min` : r.reembolso ? `Reembolsado ${clp(r.adelanto + r.cargo)}` : r.pago ? `Pagado ${clp(r.adelanto + r.cargo)}` : 'Sin cobro';
    cuerpo = `<div class="res-detail"><span>📅</span> <strong>${r.date}</strong></div><div class="res-detail"><span>🕐</span> <strong>${r.time}</strong></div><div class="res-detail"><span>💰</span> <strong>${monto}</strong></div>`;
  }
  div.innerHTML=`<div class="res-card-top"><div class="res-icon">${r.icon}</div><div class="res-card-info"><div class="res-name">${esc(r.name)}</div><div class="res-spot">Espacio ${esc(r.spot)} · Nivel ${esc(r.nivel)}</div></div>${badgeHtml}</div><div class="res-card-details">${cuerpo}</div>${acciones}`;
  return div;
}

function irAReserva(mallId) { navigateTo('mapa'); setTimeout(() => selectMall(mallId), 400); }

// Guía dentro del estacionamiento: el camino por los pasillos hasta la plaza, nivel por nivel.
// peaton = "¿dónde dejé mi auto?": desde el ascensor o la escalera del nivel donde quedó.
function abrirGuia(plazaId, peaton) {
  const d = plazaId && buscarPlaza(plazaId); if (!d) return;
  const g = window.GuiaParkium && GuiaParkium.paraPlaza(d.mall, plazaId, { peaton });
  if (!g) { showToast('No pudimos trazar el camino en este recinto'); return; }
  document.getElementById('guiaTitulo').textContent = peaton ? 'Dónde dejaste tu auto' : 'Cómo llegar a tu plaza';
  document.getElementById('guiaSub').innerHTML = `<b>${esc(d.mall.name)}</b> · plaza <b>${esc(d.plaza.codigo)}</b>, nivel ${esc(d.nivel.nombre)}`;
  // Se abre primero para medir el ancho real disponible
  document.getElementById('guiaModal').classList.add('open');
  const ancho = (document.getElementById('guiaTramos').clientWidth - 6) || Math.min(window.innerWidth - 80, 640);
  // Reparte los pasos entre los tramos: el primer tramo termina en "Sube/Baja por la rampa"
  const corte = g.pasos.findIndex((t) => /^(Sube|Baja) por la rampa/.test(t));
  const pasosDe = (i) => g.tramos.length < 2 ? g.pasos : i === 0 ? g.pasos.slice(0, corte) : g.pasos.slice(corte);
  document.getElementById('guiaTramos').innerHTML = g.tramos.map((t, i) => {
    const nv = d.mall.niveles.find((n) => n.id === t.nivelId);
    return `<section class="guia-tramo">
      <div class="guia-nivel">${g.tramos.length > 1 ? `Paso ${i + 1} · ` : ''}Nivel ${esc(nv.nombre)}</div>
      <div class="guia-plano">${PlanoOscuro.svg(nv, { anchoPx: ancho, ruta: t.puntos, mia: plazaId, estadoDe, nombre: d.mall.name })}</div>
      <ol class="guia-pasos" start="${i && corte > 0 ? corte + 1 : 1}">${pasosDe(i).map((p, k, a) => `<li${i === g.tramos.length - 1 && k === a.length - 1 ? ' class="guia-meta"' : ''}>${esc(p)}</li>`).join('')}</ol>
    </section>`;
  }).join('');
}

// Carga "Mis reservas" y las pinta con el diseño existente
async function cargarReservasReales(){
  try{
    const rows = await ParkiumAPI.misReservas();
    // Demo y Supabase entregan las reservas con el mismo formato
    reservationsData = rows.map(mapearReserva);
  }catch(e){
    console.warn('No se pudieron cargar las reservas:', e.message);
  }
  renderReservations();
  if (PARKIUM_CENTRO) renderSpotGrid();
  enfocarVista();
}

// Tiempo real solo de lo que se está mirando: los recintos de la ciudad, el elegido
// y el de una reserva en curso (aunque sea de otra ciudad)
function enfocarVista() {
  if (!Parkium.db || !Parkium.db.enfocar) return;
  const enCurso = reservationsData.filter(r => r.status === 'pending' || r.status === 'upcoming' || r.status === 'active').map(r => r.mallId);
  const buscados = _busqueda ? mallsInicio().map(m => m.id) : [];   // resultados del buscador, aunque sean de otra ciudad
  // Solo recintos con cámaras: los "Próximamente" no tienen plazas que cambien
  const conCamaras = (ids) => ids.filter(id => (CHILE_MALLS.find(m => m.id === id) || {}).conectado);
  Parkium.db.enfocar(conCamaras([...getActiveMalls().map(m => m.id), PARKIUM_CENTRO && PARKIUM_CENTRO.id, ...enCurso, ...buscados]));
}

async function refrescarTodo(){
  await cargarReservasReales();
  actualizarCuposMalls();
  cargarPlazasReales();
  actualizarStatsReales();
}

async function cancelReservation(id){
  const r = reservationsData.find(x => x.id === id);
  const gratis = r && r.status === 'upcoming' && Date.now() - r.pagada < 5 * 60000;
  const msg = r && r.status === 'upcoming'
    ? (gratis ? '¿Cancelar la reserva? Estás dentro de los 5 primeros minutos: te devolvemos todo lo que pagaste.' : '¿Cancelar la reserva? Pasaron más de 5 minutos: lo pagado no se devuelve.')
    : '¿Cancelar la reserva?';
  if (!confirm(msg)) return;
  try{
    const res = await ParkiumAPI.cancelarReserva(id);
    await refrescarTodo();
    showToast(res && res.reembolso ? `✓ Reserva cancelada · te devolvemos ${clp(res.adelanto + (res.cargo_servicio || 0))}` : '✓ Reserva cancelada');
  }catch(err){
    showToast('⚠️ '+(err.message||'No se pudo cancelar'));
  }
}
async function simularLlegada(id) {
  try { await ParkiumAPI.marcarLlegada(id); await refrescarTodo(); showToast('📷 La cámara detectó tu auto. ¡Bienvenido!'); }
  catch (err) { showToast('⚠️ ' + err.message); }
}
async function terminarReserva(id) {
  try {
    const r = await ParkiumAPI.finalizarReserva(id);
    await refrescarTodo();
    showToast(r.total ? `✓ ${r.minutos} min · total ${clp(r.total)} · se cobra ${clp(r.saldo)} al salir` : `✓ ${r.minutos} min · estacionamiento gratis, no se cobra nada al salir`);
  } catch (err) { showToast('⚠️ ' + err.message); }
}

// ============================================================
// NEW RESERVATION MODAL
// Paso 1: recinto · Paso 2: plaza y tiempo para llegar · Paso 3: pago del adelanto
// ============================================================
function pintarListaReserva() {
  const list=document.getElementById('parkingListForRes');
  list.innerHTML='';
  const ms = (_busqueda ? mallsInicio() : getActiveMalls()).filter(m => m.conectado);   // solo se reserva donde hay cámaras
  if (!ms.length) { list.innerHTML = `<div class="empty-state" style="padding:16px">Aún no hay recintos conectados en ${esc(selectedCity.split(',')[0])}. Cambia de ciudad arriba (📍).</div>`; return; }
  ms.forEach(mall=>{
    const div=document.createElement('div');
    const abierto = estaAbierto(mall), puede = abierto && mall.avail > 0 && mall.reservable;
    div.className='parking-list-item'+(newResSelectedMall&&newResSelectedMall.id===mall.id?' selected':'')+(puede?'':' disabled');
    div.id='pli-'+mall.id;
    const [ac, at] = textoCupos(mall);
    div.innerHTML=`<div class="pli-icon">${mall.icon}</div><div class="pli-info"><div class="pli-name">${esc(mall.name)}</div><div class="pli-addr">${esc(mall.address||mall.city)}</div><div class="pli-avail ${ac}" style="color:${ac==='ok'?'#00c97a':ac==='low'?'#ffb020':'#ff4d6d'}">${at}</div></div><div style="font-size:11px;color:#4a9eff;font-weight:600;text-align:right">${precioTxt(mall)}<br><span style="color:#8aa0c0">adelanto ${clp(mall.adelanto)}</span></div>`;
    div.onclick=()=>{
      if(!abierto){showToast(`🌙 ${mall.name} está cerrado`);return;}
      if(mall.avail===0){showToast('Sin disponibilidad');return;}
      if (!newResSelectedMall || newResSelectedMall.id !== mall.id) { newResNivel = null; newResPlaza = null; }
      newResSelectedMall=mall;document.querySelectorAll('.parking-list-item').forEach(e=>e.classList.remove('selected'));div.classList.add('selected');
    };
    list.appendChild(div);
  });
}

async function openNewReservationModal(pre = {}) {
  if (!profileData.completo) { showToast('Completa tu RUT y documento para reservar'); openEditProfileModal(true); return; }
  // Límites contra el abuso: se avisa antes de empezar (la base igual lo exige al reservar)
  try {
    const lim = ParkiumAPI.estadoLimites ? await ParkiumAPI.estadoLimites() : null;
    if (lim && lim.bloqueado_hasta) { showToast(`⛔ ${lim.motivo} Podrás reservar el ${fechaCorta(lim.bloqueado_hasta)}.`); return; }
  } catch {}
  if (reservationsData.some(r => r.status === 'upcoming' || r.status === 'active' || r.status === 'pending')) {
    showToast('Ya tienes una reserva en curso'); navigateTo('reservas'); return;
  }
  newResStep=1; newResSelectedMall=null; newResNivel=null; newResPlaza=null; newResMetodo = cardData ? 'oneclick' : 'webpay';
  if (pre.mallId) newResSelectedMall = CHILE_MALLS.find(m => m.id === pre.mallId) || null;
  if (pre.nivelId) newResNivel = pre.nivelId;
  if (pre.plazaId) newResPlaza = pre.plazaId;
  if (newResSelectedMall) newResMinutos = newResSelectedMall.minutos[1] || newResSelectedMall.minutos[0];
  pintarListaReserva();
  document.getElementById('resError').textContent = '';
  document.getElementById('newResModal').classList.add('open');
  goStep(newResSelectedMall && estaAbierto(newResSelectedMall) ? 2 : 1);
}
function closeNewResModal(){document.getElementById('newResModal').classList.remove('open');}
// Reservar en un recinto ya elegido: se salta el paso 1 y parte con la plaza sugerida
// conAlternativa: si ese recinto no se puede, abre la lista para elegir otro (botón de Inicio)
function reservarEn(id, conAlternativa) {
  const m = id && CHILE_MALLS.find(x => x.id === id);
  const motivo = !m ? '' : !estaAbierto(m) ? `🌙 ${m.name} está cerrado · abre ${m.opens}` : m.avail === 0 ? `${m.name} no tiene plazas libres` : !m.reservable ? `${m.name} no acepta reservas` : '';
  if (motivo) { showToast(motivo); if (conAlternativa) openNewReservationModal(); return; }
  openNewReservationModal(m ? { mallId: m.id } : {});
}

// Plaza libre más cercana a la entrada (recorrido por pasillos)
function sugerirPlaza(nivel) {
  const ent = nivel.elementos.find(e => e.tipo === 'entrada');
  const ex = ent ? ent.x + ent.w : 0, ey = ent ? ent.y + ent.h / 2 : 0;
  const dist = p => Math.abs(p.x + p.w / 2 - ex) + Math.abs((p.abre === 's' ? p.y + p.h : p.y) - ey) * 1.4;
  const libres = nivel.plazas.filter(p => estadoDe(p.id) === 'libre');
  const normales = libres.filter(p => p.tipo === 'normal');
  return (normales.length ? normales : libres).sort((a, b) => dist(a) - dist(b))[0] || null;
}

function pintarPaso2() {
  const m = newResSelectedMall; if (!m) return;
  // Los niveles medidos por conteo no tienen plazas puntuales para reservar
  const reservables = m.niveles.filter(n => n.conteo_ocupados == null);
  if (!reservables.some(n => n.id === newResNivel)) {
    const conLibres = reservables.find(n => (m.porNivel[n.id] || {}).libre > 0);
    newResNivel = (conLibres || reservables[0] || {}).id;
  }
  const nv = m.niveles.find(n => n.id === newResNivel);
  if (!nv) {
    newResPlaza = null;
    document.getElementById('resNivelPills').innerHTML = '';
    document.getElementById('resPlazaBox').innerHTML = `<div class="pa-sub">En este recinto los niveles se miden contando autos en la entrada: no se reserva una plaza puntual. Llega y estaciona en cualquier plaza libre.</div>`;
    return;
  }
  if (!newResPlaza || estadoDe(newResPlaza) !== 'libre' || !nv.plazas.some(p => p.id === newResPlaza)) {
    const sug = sugerirPlaza(nv); newResPlaza = sug ? sug.id : null;
  }
  document.getElementById('resNivelPills').innerHTML = m.niveles.map(n => n.conteo_ocupados != null
    ? `<div class="dur-pill sin-reserva" title="Se mide contando autos en la entrada: no se reservan plazas puntuales">${esc(n.nombre)} · ${(m.porNivel[n.id] || {}).libre ?? 0} · sin reserva</div>`
    : `<div class="dur-pill${n.id === newResNivel ? ' active' : ''}" onclick="newResNivel='${n.id}';newResPlaza=null;pintarPaso2()">${esc(n.nombre)} · ${(m.porNivel[n.id] || {}).libre ?? 0}</div>`).join('');
  const p = newResPlaza ? nv.plazas.find(x => x.id === newResPlaza) : null;
  const tipo = p ? ({ discapacidad:' · ♿ accesible (requiere credencial)', electrico:' · ⚡ con cargador', familiar:' · 👶 familiar' }[p.tipo] || '') : '';
  document.getElementById('resPlazaBox').innerHTML = p
    ? `<div class="pa-codigo">${esc(p.codigo)}<small>${esc(nv.nombre)}</small></div><div><div class="pa-titulo">Plaza ${esc(p.codigo)}${tipo}</div><div class="pa-sub">${selectedSpot && selectedSpot.plaza.id === p.id ? 'La elegiste en el mapa de espacios.' : 'Es la libre más cercana a la entrada.'} Puedes elegir otra tocándola en el mapa de espacios.</div></div>`
    : `<div class="pa-sub">No quedan plazas libres en este nivel. Prueba con otro nivel.</div>`;
  // En recintos gratis no hay nada que descontar al salir: el adelanto es el valor de guardar la plaza
  document.getElementById('resAdelantoTxt').textContent = m.perMin
    ? `Guardamos la plaza hasta que llegues. El adelanto (${clp(m.adelanto)}) va al recinto y se descuenta de lo que pagues al salir. Usar Parkium no tiene costo para ti. Si no llegas a tiempo, la plaza se libera y el adelanto no se devuelve. Puedes cancelar sin costo en los primeros 5 minutos.`
    : `Estacionar aquí es gratis. Pagas ${clp(m.adelanto)} al recinto para guardar tu plaza hasta que llegues y no se cobra nada más al salir; usar Parkium no tiene costo para ti. Si no llegas a tiempo, la plaza se libera y el adelanto no se devuelve. Puedes cancelar sin costo en los primeros 5 minutos.`;
  document.getElementById('resMinPills').innerHTML = m.minutos.map(x =>
    `<div class="dur-pill${x === newResMinutos ? ' active' : ''}" onclick="newResMinutos=${x};pintarPaso2()">${x} min</div>`).join('');
}

function goStep(n){
  if(n>=2&&!newResSelectedMall){showToast('Selecciona un estacionamiento');return;}
  if(n===3&&!newResPlaza){showToast('No hay una plaza libre seleccionada');return;}
  const atras = n < newResStep;
  newResStep=n;
  ['step1','step2','step3'].forEach((id,i)=>{document.getElementById(id).style.display=i+1===n?'block':'none';});
  // El paso nuevo entra deslizándose desde el lado hacia el que se avanza
  const paso = document.getElementById('step' + n);
  paso.classList.remove('paso-entra', 'paso-vuelve'); void paso.offsetWidth; paso.classList.add(atras ? 'paso-vuelve' : 'paso-entra');
  updateStepIndicator(n);
  if(n===2)pintarPaso2();
  if(n===3)buildConfirmCard();
}

function updateStepIndicator(n){
  [1,2,3].forEach(i=>{const dot=document.getElementById('sdot'+i);dot.classList.remove('active','done');if(i<n)dot.classList.add('done');else if(i===n)dot.classList.add('active');});
  [1,2].forEach(i=>{const line=document.getElementById('sline'+i);line.classList.toggle('done',i<n);});
}

function buildConfirmCard(){
  const m = newResSelectedMall; if(!m)return;
  const d = buscarPlaza(newResPlaza);
  document.getElementById('ccParking').textContent=m.name;
  document.getElementById('ccPlaza').textContent=d ? `${d.plaza.codigo} · Nivel ${d.nivel.nombre}` : '–';
  document.getElementById('ccTime').textContent=`${hhmm(Date.now() + newResMinutos * 60000)} (${newResMinutos} min)`;
  document.getElementById('ccDuration').textContent=m.perMin ? `$${m.perMin}/min (hora: $${m.price})` : 'Gratis';
  document.getElementById('ccCost').textContent=m.closes||'–';
  document.getElementById('ccAdelanto').textContent=clp(m.adelanto);
  document.getElementById('ccTotal').textContent=clp(m.adelanto + m.cargo);
  const opts = [];
  if (cardData) opts.push(`<div class="pay-option${newResMetodo==='oneclick'?' active':''}" onclick="newResMetodo='oneclick';buildConfirmCard()"><span>💳</span><div><b>${esc(cardData.marca)} •••• ${esc(cardData.ultimos4)}</b><small>Oneclick · pago en un toque</small></div></div>`);
  opts.push(`<div class="pay-option${newResMetodo==='webpay'?' active':''}" onclick="newResMetodo='webpay';buildConfirmCard()"><span>🔒</span><div><b>Webpay Plus</b><small>Débito, crédito o prepago</small></div></div>`);
  if (!cardData) opts.push(`<div class="pay-option pay-add" onclick="closeNewResModal();openPaymentModal()"><span>＋</span><div><b>Inscribir tarjeta</b><small>Para reservar con un toque la próxima vez</small></div></div>`);
  document.getElementById('payOptions').innerHTML = opts.join('');
  document.getElementById('btnConfirmRes').textContent = `✓ Pagar ${clp(m.adelanto + m.cargo)} y reservar`;
  document.getElementById('payNote').textContent = PagosParkium.modo === 'simulado' ? 'Pagos en modo de prueba: no se hace ningún cargo real.' : 'Pago seguro con Transbank.';
}

let _reservaEnPago = null;
async function confirmReservation(){
  const btn = document.getElementById('btnConfirmRes'), err = document.getElementById('resError');
  err.textContent = ''; btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Procesando…';
  let reserva = null;
  try{
    // Se reserva exactamente la plaza elegida, en el recinto elegido
    reserva = await ParkiumAPI.crearReserva(newResPlaza, newResSelectedMall.id, null, newResMinutos);
    if (newResMetodo === 'oneclick' && cardData) {
      const pago = await PagosParkium.oneclick(reserva, cardData);
      await ParkiumAPI.confirmarPago(reserva.id, pago);
      await reservaLista(pago);
    } else {
      const r = await PagosParkium.webpay(reserva);
      if (r.simulado) abrirWebpay(reserva);
      else if (r.ok) { await ParkiumAPI.confirmarPago(reserva.id, r); await reservaLista(r); }   // recinto sin adelanto
    }
  }catch(e){
    if (reserva && reserva.estado === 'pendiente_pago') { try { await ParkiumAPI.cancelarReserva(reserva.id); } catch {} }
    err.textContent = '⚠️ ' + (e.message || 'No se pudo reservar');
    if (/ocup|reserv/i.test(e.message || '')) { newResPlaza = null; goStep(2); }
  } finally { btn.disabled = false; btn.textContent = txt; }
}

async function reservaLista(pago) {
  closeNewResModal(); closeModal('webpayModal');
  selectedSpot = null;
  await refrescarTodo();
  navigateTo('reservas');
  celebrarPago();
  setTimeout(()=>showToast(`✓ Plaza reservada · autorización ${pago.autorizacion}`),900);
}
// Confirmación visible del pago: un check que se dibuja y se va solo
function celebrarPago(sub) {
  const el = document.getElementById('exitoPago'); if (!el) return;
  el.querySelector('span').textContent = sub || 'Tu plaza está reservada';
  el.classList.remove('ver'); void el.offsetWidth; el.classList.add('ver');
  clearTimeout(celebrarPago._t); celebrarPago._t = setTimeout(() => el.classList.remove('ver'), 1800);
}

// Pasarela de prueba (modo demo). Con Transbank conectado se redirige a Webpay.
let _wpTarjeta = 0;
function abrirWebpay(reserva) {
  _reservaEnPago = reserva; _wpTarjeta = 0;
  document.getElementById('wpComercio').textContent = `Parkium · ${reserva.centro_nombre}`;
  document.getElementById('wpOrden').textContent = reserva.id;
  document.getElementById('wpMonto').textContent = clp(reserva.adelanto + (reserva.cargo_servicio || 0));
  pintarTarjetasPrueba('wpCards', () => _wpTarjeta, (i) => { _wpTarjeta = i; });
  closeNewResModal();
  document.getElementById('webpayModal').classList.add('open');
}
function pintarTarjetasPrueba(contId, actual, alElegir) {
  const cont = document.getElementById(contId);
  cont.innerHTML = PagosParkium.tarjetasPrueba.map((tj, i) =>
    `<div class="pay-option${i === actual() ? ' active' : ''}" data-i="${i}"><span>💳</span><div><b>${tj.marca} •••• ${tj.ultimos4}</b><small>${tj.tipo} · tarjeta de prueba</small></div></div>`).join('');
  cont.querySelectorAll('.pay-option').forEach(el => el.onclick = () => { alElegir(+el.dataset.i); pintarTarjetasPrueba(contId, actual, alElegir); });
}
async function aprobarWebpay() {
  const btn = document.getElementById('btnAprobarWp'); btn.disabled = true; btn.textContent = 'Autorizando…';
  await new Promise(r => setTimeout(r, 900));
  const tj = PagosParkium.tarjetasPrueba[_wpTarjeta];
  const pago = { metodo:'webpay', autorizacion:String(100000 + Math.floor(Math.random() * 899999)), ultimos4:tj.ultimos4, marca:tj.marca };
  try { await ParkiumAPI.confirmarPago(_reservaEnPago.id, pago); _reservaEnPago = null; await reservaLista(pago); }
  catch (e) { showToast('⚠️ ' + e.message); closeModal('webpayModal'); }
  finally { btn.disabled = false; btn.textContent = '✓ Aprobar pago'; }
}
async function rechazarWebpay(soloCerrar) {
  if (_reservaEnPago) { try { await ParkiumAPI.cancelarReserva(_reservaEnPago.id); } catch {} _reservaEnPago = null; }
  closeModal('webpayModal');
  await refrescarTodo();
  showToast(soloCerrar ? 'Pago cancelado · la plaza quedó libre' : '⚠️ Pago rechazado: no se hizo ningún cargo y la plaza quedó libre');
}

// ============================================================
// CITY MODAL
// ============================================================
function buildRegions(){
  const container=document.getElementById('regionsContainer');container.innerHTML='';
  CHILEAN_REGIONS.forEach(region=>{
    const sec=document.createElement('div');sec.className='region-section';
    const header=document.createElement('div');header.className='region-header';
    header.innerHTML=`<span class="region-name">${region.name}</span><span class="region-arrow">▾</span>`;
    const citiesDiv=document.createElement('div');citiesDiv.className='region-cities';
    region.cities.forEach(city=>{const item=document.createElement('div');item.className='city-item'+(city==='Talca'?' active':'');item.textContent=city;item.onclick=()=>selectCity(city,region.name);citiesDiv.appendChild(item);});
    header.onclick=()=>{const isOpen=citiesDiv.classList.contains('open');citiesDiv.classList.toggle('open',!isOpen);header.querySelector('.region-arrow').classList.toggle('open',!isOpen);};
    if(region.name==='Maule'){citiesDiv.classList.add('open');header.querySelector('.region-arrow').classList.add('open');}
    sec.appendChild(header);sec.appendChild(citiesDiv);container.appendChild(sec);
  });
}
function openCityModal(){buildRegions();document.getElementById('citySearchInput').value='';document.getElementById('cityModal').classList.add('open');}
function closeCityModal(){document.getElementById('cityModal').classList.remove('open');}
function selectCity(city,region){
  selectedCity=`${city}, Chile`;
  guardarPref({ ciudad: selectedCity }).catch(() => {});
  document.getElementById('locationText').textContent=selectedCity;
  closeCityModal();
  showToast(`📍 ${city}`);
  // Si la ciudad tiene recintos, se muestra el primero (antes quedaba el de otra ciudad)
  const primero = getActiveMalls()[0];
  if (primero && (!PARKIUM_CENTRO || PARKIUM_CENTRO.city !== city)) seleccionarCentro(primero.id, false);
  enfocarVista();
  renderMallsListInicio();
  if(leafletMap){
    const malls=getActiveMalls();
    renderMapMarkers(malls);
    if(malls.length>0) leafletMap.setView([malls[0].lat,malls[0].lng],13);
  }
}
function filterCities(v){
  const container=document.getElementById('regionsContainer');
  if(!v){buildRegions();return;}
  container.innerHTML='';
  CHILEAN_REGIONS.forEach(region=>{
    const matches=region.cities.filter(c=>c.toLowerCase().includes(v.toLowerCase()));
    if(!matches.length)return;
    const sec=document.createElement('div');sec.className='region-section';
    const header=document.createElement('div');header.className='region-header';
    header.innerHTML=`<span class="region-name">${region.name}</span>`;
    const citiesDiv=document.createElement('div');citiesDiv.className='region-cities open';
    matches.forEach(city=>{const item=document.createElement('div');item.className='city-item';item.textContent=city;item.onclick=()=>selectCity(city,region.name);citiesDiv.appendChild(item);});
    sec.appendChild(header);sec.appendChild(citiesDiv);container.appendChild(sec);
  });
}

// ============================================================
// PAYMENT MODAL (Oneclick: la tarjeta se inscribe en Transbank;
// Parkium solo guarda la marca y los últimos 4 dígitos)
// ============================================================
let _tarjetaElegida = 0;
async function cargarTarjeta() {
  try { const ts = ParkiumAPI.tarjetas ? await ParkiumAPI.tarjetas() : []; cardData = ts[0] || null; } catch { cardData = null; }
  pintarTarjeta();
}
function pintarTarjeta() {
  const num = document.getElementById('ccvNumber'); if (!num) return;
  num.textContent = cardData ? `•••• •••• •••• ${cardData.ultimos4}` : '•••• •••• •••• ••••';
  document.getElementById('ccvName').textContent = cardData ? (profileData.name || '').toUpperCase() : 'SIN TARJETA INSCRITA';
  document.getElementById('ccvExpiry').textContent = cardData ? `${cardData.marca} · ${cardData.tipo}` : '—';
  document.getElementById('btnQuitarTarjeta').style.display = cardData ? '' : 'none';
  document.getElementById('btnInscribir').textContent = cardData ? '↺ Cambiar tarjeta' : '＋ Inscribir tarjeta';
  const sub = document.getElementById('paymentSub');
  if (sub) sub.textContent = cardData ? `${cardData.marca} ••${cardData.ultimos4} · Oneclick` : 'Sin tarjeta · Webpay Plus';
}
function openPaymentModal(){
  pintarTarjeta();
  document.getElementById('cardEditForm').classList.remove('visible');
  document.getElementById('paymentModal').classList.add('open');
}
function toggleCardEdit(){
  const form=document.getElementById('cardEditForm');
  const visible=form.classList.toggle('visible');
  if (visible) {
    if (PagosParkium.modo !== 'simulado') { form.classList.remove('visible'); PagosParkium.inscribir().catch(e => showToast('⚠️ ' + e.message)); return; }
    pintarTarjetasPrueba('testCards', () => _tarjetaElegida, (i) => { _tarjetaElegida = i; });
  }
}
async function saveCard(){
  const btn = document.getElementById('btnGuardarTarjeta'); btn.disabled = true; btn.textContent = 'Inscribiendo…';
  await new Promise(r => setTimeout(r, 900));
  const tj = PagosParkium.tarjetasPrueba[_tarjetaElegida];
  if (cardData) await ParkiumAPI.quitarTarjeta(cardData.id);
  await ParkiumAPI.guardarTarjeta({ id: Math.random().toString(36).slice(2, 10), marca: tj.marca, tipo: tj.tipo, ultimos4: tj.ultimos4, inscrita: Date.now() });
  await cargarTarjeta();
  btn.disabled = false; btn.textContent = '💾 Inscribir con Oneclick';
  document.getElementById('cardEditForm').classList.remove('visible');
  showToast(`✓ ${tj.marca} ••${tj.ultimos4} inscrita con Oneclick`);
}
async function quitarTarjeta(){
  if (!cardData || !confirm(`¿Quitar la tarjeta ${cardData.marca} ••${cardData.ultimos4}?`)) return;
  try { await PagosParkium.quitar(cardData); await ParkiumAPI.quitarTarjeta(cardData.id); } catch (e) { showToast('⚠️ ' + e.message); return; }
  await cargarTarjeta();
  showToast('✓ Tarjeta quitada');
}

// ============================================================
// NOTIFICATIONS MODAL
// ============================================================
function renderNotifList(){
  const keys=['reservas','disponibilidad','demanda','recordatorios','ofertas'];
  const list=document.getElementById('notifList');if(!list)return;
  list.innerHTML='';
  keys.forEach((key,i)=>{
    const div=document.createElement('div');div.className='notif-item';
    div.innerHTML=`<div class="notif-text"><div class="notif-label">${t('notif_label'+i)}</div><div class="notif-desc">${t('notif_desc'+i)}</div></div><div class="toggle-wrap"><input type="checkbox" class="toggle-input" id="ntog-${key}" ${notifState[key]?'checked':''} onchange="notifState['${key}']=this.checked"><label class="toggle-label" for="ntog-${key}"></label></div>`;
    list.appendChild(div);
  });
}
function openNotifModal(){renderNotifList();document.getElementById('notifModal').classList.add('open');}
async function saveNotifs(){
  try { await guardarPref({ notifs: notifState }); }
  catch (e) { showToast('⚠️ No se pudieron guardar: ' + e.message); return; }
  closeModal('notifModal'); showToast(currentLang==='es'?'✓ Preferencias guardadas':'✓ Preferences saved');
}

// ── Cuenta: límites, contraseña, privacidad y eliminar ──
const fechaCorta = (t) => new Date(t).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
async function pintarLimites() {
  const el = document.getElementById('limitesSub'); if (!el || !ParkiumAPI.estadoLimites) return;
  try {
    const l = await ParkiumAPI.estadoLimites(); if (!l) { el.textContent = ''; return; }
    el.textContent = l.bloqueado_hasta ? `⛔ ${l.motivo} Podrás reservar el ${fechaCorta(l.bloqueado_hasta)}.`
      : `Hoy: ${l.reservas_hoy} de ${l.max_dia} reservas · ` + (l.no_show_30d
          ? `no llegaste a ${l.no_show_30d} reserva${l.no_show_30d > 1 ? 's' : ''} en 30 días (con 3 se bloquea por 7 días)`
          : 'sin inasistencias en los últimos 30 días');
    el.classList.toggle('limite-alerta', !!l.bloqueado_hasta || l.no_show_30d >= 2);
  } catch { el.textContent = ''; }
}
function abrirRecuperar() {
  document.getElementById('recEmail').value = document.getElementById('login-email').value.trim();
  document.getElementById('recError').textContent = ''; document.getElementById('recOk').hidden = true;
  document.getElementById('recuperarModal').classList.add('open');
}
async function enviarRecuperar() {
  const email = document.getElementById('recEmail').value.trim(), err = document.getElementById('recError'), ok = document.getElementById('recOk');
  err.textContent = ''; ok.hidden = true;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = 'Escribe un correo válido.'; return; }
  const b = document.getElementById('recBtn'); b.disabled = true;
  try {
    await ParkiumAPI.recuperarClave(email);
    // Mismo mensaje exista o no la cuenta (no revela qué correos están registrados)
    ok.textContent = `Si ${email} tiene una cuenta, te llegará un correo con el enlace. Revisa también la carpeta de spam.`; ok.hidden = false;
  } catch (e) { err.textContent = e.message; }
  finally { b.disabled = false; }
}
let _claveRecuperacion = false;
function abrirCambiarClave(porRecuperacion) {
  _claveRecuperacion = !!porRecuperacion;
  document.getElementById('claveTitulo').textContent = porRecuperacion ? 'Crea tu contraseña nueva' : 'Cambiar contraseña';
  ['claveNueva', 'claveNueva2'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('claveError').textContent = '';
  document.getElementById('claveModal').classList.add('open');
}
async function guardarClaveNueva() {
  const a = document.getElementById('claveNueva').value.trim(), b = document.getElementById('claveNueva2').value.trim(), err = document.getElementById('claveError');
  if (a.length < 6) { err.textContent = 'La contraseña debe tener al menos 6 caracteres.'; return; }
  if (a !== b) { err.textContent = 'Las contraseñas no coinciden.'; return; }
  const btn = document.getElementById('claveBtn'); btn.disabled = true;
  try { await ParkiumAPI.cambiarClave(a); closeModal('claveModal'); showToast('✓ Contraseña guardada'); }
  catch (e) { err.textContent = e.message; }
  finally { btn.disabled = false; }
  if (_claveRecuperacion && !document.getElementById('main-app').classList.contains('active')) {
    try { const p = await ParkiumAPI.miPerfil(); startSession(perfilASesion(p, p.email)); } catch {}
  }
}
async function aceptarPrivacidad() {
  try { await ParkiumAPI.aceptarPrivacidad(PRIVACIDAD_VERSION); profileData.privacidad = PRIVACIDAD_VERSION; closeModal('consentModal'); syncUserUI(); showToast('✓ Gracias'); }
  catch (e) { showToast('⚠️ ' + e.message); }
}
async function descargarMisDatos() {
  try {
    const datos = await ParkiumAPI.misDatos();
    const url = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `parkium-mis-datos-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('✓ Descargando tus datos');
  } catch (e) { showToast('⚠️ ' + e.message); }
}
function abrirEliminarCuenta() {
  document.getElementById('eliminarConfirma').value = ''; document.getElementById('eliminarError').textContent = '';
  document.getElementById('eliminarModal').classList.add('open');
}
async function eliminarMiCuenta() {
  const err = document.getElementById('eliminarError');
  if (document.getElementById('eliminarConfirma').value.trim().toUpperCase() !== 'ELIMINAR') { err.textContent = 'Escribe ELIMINAR para confirmar.'; return; }
  const btn = document.getElementById('eliminarBtn'); btn.disabled = true;
  try {
    // Primero se dan de baja las tarjetas en Transbank (Oneclick), después se borra la cuenta
    for (const t of await ParkiumAPI.tarjetas().catch(() => [])) { try { await PagosParkium.quitar(t); } catch {} }
    await ParkiumAPI.eliminarCuenta();
    closeModal('eliminarModal'); await logoutUser();
    showToast('Tu cuenta fue eliminada');
  } catch (e) { err.textContent = e.message; }
  finally { btn.disabled = false; }
}

// ── Preferencias del usuario: en la base (perfil), no en el navegador ──
// Ciudad, recinto, idioma y notificaciones te siguen a cualquier dispositivo.
function guardarPref(cambios) {
  profileData.preferencias = { ...(profileData.preferencias || {}), ...cambios };
  if (!_sesionIniciada || !ParkiumAPI.guardarPreferencias) return Promise.resolve();
  return ParkiumAPI.guardarPreferencias(cambios);
}
function aplicarPreferencias(p) {
  p = p || {};
  // Claves que versiones anteriores guardaban en el navegador: ya no se usan
  ['parkium_city', 'parkium_centro', 'parkium_notifs'].forEach(k => { try { localStorage.removeItem(k); } catch {} });
  if (p.notifs) notifState = { ...notifState, ...p.notifs };
  if (p.ciudad) { selectedCity = p.ciudad; const lt = document.getElementById('locationText'); if (lt) lt.textContent = selectedCity; }
  if (p.centro && !PARKIUM_CENTRO) _centroPreferido = p.centro;
  if (p.idioma && p.idioma !== currentLang) setLang(p.idioma, true);
}
let _centroPreferido = null;

// ============================================================
// EDIT PROFILE MODAL
// ============================================================
function openEditProfileModal(porReserva){
  const v = (id, x) => { document.getElementById(id).value = x || ''; };
  v('editName', profileData.name); v('editEmail', profileData.email);
  document.getElementById('editEmail').readOnly=true;
  v('editRut', profileData.rut ? rutConPuntos(profileData.rut) : ''); v('editDoc', profileData.documento);
  v('editPhone', profileData.phone); v('editComuna', profileData.comuna); v('editNacimiento', profileData.nacimiento);
  v('editPlate', profileData.plate); v('editMarca', profileData.marca); v('editModelo', profileData.modelo); v('editColor', profileData.color);
  document.getElementById('perfilAvisoModal').hidden = !(porReserva === true || !profileData.completo);
  document.getElementById('perfilError').textContent = '';
  document.querySelectorAll('#vehicleTypePills .dur-pill').forEach(p=>{p.classList.toggle('active',p.textContent===profileData.vehicle||(p.getAttribute('data-i18n')==='type_auto'&&profileData.vehicle==='Auto'));});
  document.getElementById('editProfileModal').classList.add('open');
}
function selectVehicleType(type,el){newResVehicleType=type;profileData.vehicle=type;document.querySelectorAll('#vehicleTypePills .dur-pill').forEach(p=>p.classList.remove('active'));el.classList.add('active');}
// Foto de perfil: se sube a la base (Supabase Storage). Antes solo se veía hasta recargar.
async function setProfilePhoto(input){
  const file = input.files[0]; input.value = ''; if (!file) return;
  if (file.size > 2 * 1024 * 1024) { showToast('⚠️ La foto debe pesar menos de 2 MB'); return; }
  showToast('Subiendo foto…');
  try { profileData.foto = await ParkiumAPI.subirFoto(file); syncUserUI(); showToast('📷 Foto guardada'); }
  catch (e) { showToast('⚠️ ' + e.message); }
}
async function saveProfile(){
  const g = (id) => document.getElementById(id).value.trim();
  const err = document.getElementById('perfilError'), btn = document.getElementById('btnGuardarPerfil');
  const falla = (m, id) => { err.textContent = m; if (id) document.getElementById(id).focus(); };
  const rut = g('editRut'), doc = g('editDoc');
  if (!g('editName')) return falla('Escribe tu nombre.', 'editName');
  if (!rutValido(rut)) return falla('El RUT no es válido. Revisa el dígito verificador (el número después del guion).', 'editRut');
  if (!documentoValido(doc)) return falla('El número de documento debe tener 9 o 10 caracteres. Está en tu cédula de identidad.', 'editDoc');
  const datos = {
    nombre: g('editName'), rut: limpiarRut(rut), num_documento: doc.toUpperCase().replace(/[^0-9A-Z]/g, ''),
    telefono: g('editPhone'), comuna: g('editComuna'), fecha_nacimiento: g('editNacimiento'),
    patente: g('editPlate').toUpperCase().replace(/[^0-9A-Z]/g, ''), vehiculo: profileData.vehicle,
    vehiculo_marca: g('editMarca'), vehiculo_modelo: g('editModelo'), vehiculo_color: g('editColor'),
  };
  btn.disabled = true;
  try {
    await ParkiumAPI.actualizarPerfil(datos);
    // Se vuelve a leer desde la base: lo que se ve es lo que quedó guardado
    profileData = { ...profileData, ...perfilASesion(await ParkiumAPI.miPerfil(), profileData.email) };
  } catch (e) { falla(e.message); return; }
  finally { btn.disabled = false; }
  syncUserUI(); pintarTarjeta();
  closeModal('editProfileModal');
  showToast(currentLang==='es'?'✓ Perfil actualizado':'✓ Profile updated');
}
function cambiarHoraDemo(v) {
  if (v) Parkium.LS.set('horaDemo', { hm: v, desde: Date.now() }); else Parkium.LS.del('horaDemo');
  showToast(v ? `🕐 La demo ahora corre a las ${v}` : '🕐 La demo usa la hora real');
  actualizarCuposMalls(); renderMallsListInicio(); actualizarStatsReales();
}
function pintarDemoSection() {
  const sec = document.getElementById('demoSection'); if (!sec) return;
  sec.style.display = ParkiumAPI.modo === 'demo' ? '' : 'none';
  const sel = document.getElementById('horaDemo');
  if (sel && window.Parkium) sel.value = (Parkium.LS.get('horaDemo', null) || {}).hm || '';
}
function showVehicleInfo(){showToast(`🚗 ${profileData.vehicle} • ${profileData.plate || 'sin patente'}`);}
function closeModal(id){document.getElementById(id).classList.remove('open');}

// ============================================================
// PREFERENCIAS LOCALES (idioma, ciudad, avisos)
// ============================================================
function dbSave(table,data){
  try{localStorage.setItem(`parkium_${table}`,JSON.stringify(data));}catch{}
}
function dbLoad(table,fallback){try{const stored=localStorage.getItem(`parkium_${table}`);return stored?JSON.parse(stored):fallback;}catch{return fallback;}}

// ============================================================
// INIT
// ============================================================

// ── Reordenamiento mobile del Inicio ──
function applyMobileInicio() {
  if (window.innerWidth > 700) return;
  const left   = document.querySelector('.inicio-left');
  const right  = document.querySelector('.inicio-right');
  const malls  = document.querySelector('.inicio-mall-section');
  if (!left || !right || !malls) return;
  // Si inicio-right ya está dentro de inicio-left, no moverlo dos veces
  if (left.contains(right)) return;
  // En el celular primero se elige el recinto (la lista) y debajo se ve su mapa de espacios
  malls.after(right);
}
// ── Accesibilidad: teclado y lectores de pantalla ──
// Los elementos que responden al toque (div con onclick) también se pueden usar con
// Tab + Enter/Espacio, y los modales se anuncian como ventanas y retienen el foco.
const NOMBRES_ICONO = { 'modal-back': 'Volver', 'map-recenter-btn': 'Centrar el mapa en mi ubicación', 'avatar-wrap': 'Cambiar foto de perfil' };
function hacerAccesibles(raiz) {
  raiz.querySelectorAll('[onclick]').forEach(el => {
    if (['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) || el.hasAttribute('tabindex')) return;
    if (el.matches('.sidebar-backdrop, .spot-backdrop, .spot-dialog')) return;   // fondos y contenedores
    el.setAttribute('role', 'button'); el.tabIndex = 0;
    const nombre = Object.keys(NOMBRES_ICONO).find(c => el.classList.contains(c));
    if (nombre && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', NOMBRES_ICONO[nombre]);
  });
}
function activarAccesibilidad() {
  hacerAccesibles(document);
  let pendiente = null;
  new MutationObserver(() => { clearTimeout(pendiente); pendiente = setTimeout(() => hacerAccesibles(document), 50); })
    .observe(document.body, { childList: true, subtree: true });
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && el.getAttribute && el.getAttribute('role') === 'button' && el.tagName !== 'BUTTON') {
      e.preventDefault(); el.click();
    }
  });
  const enfocables = (m) => [...m.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent);
  document.querySelectorAll('.full-modal').forEach(m => {
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    const tit = m.querySelector('.modal-title');
    if (tit) { tit.id = tit.id || m.id + 'Titulo'; m.setAttribute('aria-labelledby', tit.id); }
    let previo = null;
    new MutationObserver(() => {
      if (m.classList.contains('open')) {
        if (previo) return;
        previo = document.activeElement;
        setTimeout(() => { const f = enfocables(m).find(x => !x.classList.contains('modal-back')) || enfocables(m)[0]; if (f) f.focus({ preventScroll: true }); }, 60);
      } else if (previo) {
        if (previo.focus && document.contains(previo)) previo.focus({ preventScroll: true });
        previo = null;
      }
    }).observe(m, { attributes: true, attributeFilter: ['class'] });
    m.addEventListener('keydown', (e) => {          // el Tab no se escapa del modal
      if (e.key !== 'Tab') return;
      const l = enfocables(m); if (!l.length) return;
      if (e.shiftKey && document.activeElement === l[0]) { e.preventDefault(); l[l.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === l[l.length - 1]) { e.preventDefault(); l[0].focus(); }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  // Mover sidebar y backdrop a <body> para evitar problemas de stacking context con Leaflet
  _ensureSidebarPortal();
  const _sbInit = document.querySelector('.sidebar');
  if (_sbInit) _sbInit.style.display = 'none';
  // Close modals on backdrop click
  document.querySelectorAll('.full-modal').forEach(modal=>{
    modal.addEventListener('click',(e)=>{
      if(e.target!==modal)return;
      if(modal.id==='webpayModal'){rechazarWebpay(true);return;}
      modal.classList.remove('open');
    });
  });
  activarAccesibilidad();
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const abierto = [...document.querySelectorAll('.full-modal.open')].pop();
    if (abierto) { if (abierto.id === 'webpayModal') rechazarWebpay(true); else abierto.classList.remove('open'); }
    closeSpotDetail();
    // Escape también cierra el menú lateral y devuelve el foco al botón que lo abrió
    const sb = document.querySelector('.sidebar');
    if (sb && sb.classList.contains('open')) { closeSidebar(); document.querySelector('.hamburger-btn')?.focus(); }
  });
  // Vuelta desde el correo de "recuperar contraseña": se pide la clave nueva
  Parkium.iniciar().then(db => {
    if (db.on) db.on('recuperar', () => { if (db.recuperacionPendiente) db.recuperacionPendiente(); abrirCambiarClave(true); });
    if (db.recuperacionPendiente && db.recuperacionPendiente()) setTimeout(() => abrirCambiarClave(true), 600);
  }).catch(() => {});
  // Recordar la sesión: si ya entraste, no vuelves a ver el login
  try {
    const u = await ParkiumAPI.usuarioActual();
    rolInicial();                       // ya se sabe si es demo o base real
    if (u) { const perfil = await ParkiumAPI.miPerfil(); await startSession(perfilASesion(perfil, perfil.email)); }
  } catch {}
  // Vuelta desde Transbank (cuando los pagos reales estén conectados)
  const q = new URLSearchParams(location.search);
  const ret = PagosParkium.retorno();
  if (ret.pago === 'ok') { navigateTo('reservas'); celebrarPago(); setTimeout(() => showToast('✓ Pago aprobado. Tu plaza está reservada.'), 900); }
  else if (ret.pago) showToast('⚠️ El pago no se completó');
  if (ret.inscripcion === 'ok') { await cargarTarjeta(); showToast('✓ Tarjeta inscrita con Oneclick'); }
  if (q.get('vista') && document.getElementById('main-app').classList.contains('active')) navigateTo(q.get('vista'));
  // App instalable (PWA)
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
});
