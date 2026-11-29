"""
Parkium · puente.py
===================
Conecta el detector de cámaras (parkium.py) con la app y el panel web.

El detector llama a  puente.reportar(...)  cada vez que una plaza cambia,
y el puente lo transmite al instante (Server-Sent Events) a todas las
pestañas abiertas de la app y del panel. Solo usa la biblioteca estándar.

Endpoints (http://127.0.0.1:8765):
    GET  /eventos   → flujo en vivo (text/event-stream)
    GET  /estado    → foto actual: recinto, nivel y estado de cada plaza
    (con servicio.py además: GET /video, GET /foto, GET /config y POST /config; ver servicio.py)
    POST /reportar  → otro programa puede informar cambios:
                      {"centro_id": "mall-curico", "nivel": "N1",
                       "cambios": [{"plaza": "A4", "estado": "ocupada"}]}

Prueba sin cámara (con el puente corriendo):
    python puente.py --centro mall-curico --nivel N1
    curl -X POST http://127.0.0.1:8765/reportar -d "{\"centro_id\":\"mall-curico\",\"nivel\":\"N1\",\"cambios\":[{\"plaza\":\"A4\",\"estado\":\"ocupada\"}]}"

Envío a Supabase (opcional). Si existen estas variables de entorno, el
puente además manda cada cambio a la base con la función
reportar_ocupacion, usando el token de la cámara:
    PARKIUM_SUPABASE_URL    ej: http://127.0.0.1:54321 (local) o https://xxxx.supabase.co
    PARKIUM_SUPABASE_ANON   llave anon (pública) del proyecto
    PARKIUM_TOKEN_CAMARA    token de la cámara (select public.nuevo_token_camara('<id>');)
Sin esas variables, todo sigue funcionando solo en local, como antes.
"""

import argparse
import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PUERTO = 8765
LATIDO_NUBE_SEG = 20     # cada cuánto se avisa a la base que la cámara sigue viva


class EnvioNube:
    """Manda los cambios a Supabase (RPC reportar_ocupacion) en segundo plano.
    Si no hay conexión, guarda los cambios pendientes (gana el último estado
    de cada plaza) y reintenta, sin frenar al detector."""

    def __init__(self, url, anon, token):
        self.base = url.rstrip("/") + "/rest/v1/rpc/"
        self.url = self.base + "reportar_ocupacion"
        self.anon = anon
        self.token = token
        self.pendientes = {}          # código → estado
        self.estado = "conectando"
        self.ultimo_envio = 0
        self._hay = threading.Event()
        self._lock = threading.Lock()
        threading.Thread(target=self._bucle, daemon=True).start()

    @classmethod
    def desde_entorno(cls):
        url = os.environ.get("PARKIUM_SUPABASE_URL", "").strip()
        anon = os.environ.get("PARKIUM_SUPABASE_ANON", "").strip()
        token = os.environ.get("PARKIUM_TOKEN_CAMARA", "").strip()
        if url and anon and token:
            return cls(url, anon, token)
        if url or anon or token:
            print("[Nube] Faltan variables: se necesitan PARKIUM_SUPABASE_URL, PARKIUM_SUPABASE_ANON y PARKIUM_TOKEN_CAMARA.")
        return None

    def enviar(self, cambios):
        with self._lock:
            for c in cambios:
                self.pendientes[c["plaza"]] = c["estado"]
        self._hay.set()

    def latido(self):
        if time.time() - self.ultimo_envio >= LATIDO_NUBE_SEG:
            self._hay.set()

    def llamar(self, funcion, cuerpo=None, timeout=15):
        """Llama una función de la base con el token de la cámara."""
        datos = json.dumps({"token_camara": self.token, **(cuerpo or {})}).encode("utf-8")
        req = urllib.request.Request(self.base + funcion, data=datos, method="POST", headers={
            "apikey": self.anon, "Authorization": f"Bearer {self.anon}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"null")

    def config(self):
        """Las plazas que el admin marcó en el panel sobre la foto de esta cámara (config_camara)."""
        return self.llamar("config_camara")

    def subir_foto(self, jpeg_base64, ancho, alto):
        """Manda una foto actual de lo que ve la cámara, para mapear sus plazas desde el panel."""
        return self.llamar("foto_desde_camara", {"p_imagen": jpeg_base64, "p_ancho": ancho, "p_alto": alto}, timeout=30)

    def _post(self, cambios):
        return self.llamar("reportar_ocupacion", {"cambios": cambios}, timeout=10) or {}

    def _bucle(self):
        espera = 2
        while True:
            self._hay.wait(timeout=LATIDO_NUBE_SEG)
            self._hay.clear()
            with self._lock:
                lote, self.pendientes = self.pendientes, {}
            cambios = [{"plaza": k, "estado": v} for k, v in lote.items()]
            try:
                r = self._post(cambios)          # sin cambios = solo latido
                self.ultimo_envio = time.time()
                if self.estado != "ok":
                    print(f"[Nube] Conectado a Supabase (cámara {r.get('camara')}).")
                self.estado = "ok"
                espera = 2
            except urllib.error.HTTPError as e:
                detalle = e.read().decode("utf-8", "replace")
                self.estado = "error"
                print(f"[Nube] Supabase rechazó el envío ({e.code}): {detalle[:200]}")
                if e.code in (401, 403) or "Token" in detalle:
                    print("[Nube] Revisa PARKIUM_TOKEN_CAMARA. Los cambios siguen llegando a la app local.")
                    time.sleep(30)
                    continue                       # con token malo no se reintenta el lote
                self._devolver(lote); time.sleep(espera); espera = min(espera * 2, 60); self._hay.set()
            except (urllib.error.URLError, OSError) as e:
                if self.estado != "sin_red":
                    print(f"[Nube] Sin conexión con Supabase ({e}). Reintentando…")
                self.estado = "sin_red"
                self._devolver(lote); time.sleep(espera); espera = min(espera * 2, 60); self._hay.set()

    def _devolver(self, lote):
        # Lo nuevo que llegó mientras tanto gana sobre lo que no se pudo enviar
        with self._lock:
            self.pendientes = {**lote, **self.pendientes}


class Puente:
    def __init__(self, centro_id, nivel, camara="Cámara 1", puerto=PUERTO):
        self.centro_id = centro_id
        self.nivel = nivel
        self.camara = camara
        self.puerto = puerto
        self.estados = {}            # código de plaza → "libre" | "ocupada"
        self.zonas = 0
        self.ultimo = None
        self._clientes = []
        self._lock = threading.Lock()
        self._servidor = None
        self.nube = EnvioNube.desde_entorno()
        self.servicio = None         # servicio.py (detector sin ventana) → /video, /foto y /config

    # ── API para el detector ─────────────────────────────────
    def reportar(self, estados, zonas=None, origen=None):
        """estados: {"A4": "ocupada", "A5": "libre", ...}. Solo envía lo que cambió.
        origen (servicio con varias cámaras): {"centro_id", "nivel", "camara"} de esa cámara."""
        cambios = []
        with self._lock:
            for codigo, estado in estados.items():
                if self.estados.get(codigo) != estado:
                    self.estados[codigo] = estado
                    cambios.append({"plaza": codigo, "estado": estado})
            if zonas is not None and origen is None:
                self.zonas = zonas
            self.ultimo = time.time()
        extra = dict(origen or {}, **({"zonas": zonas} if origen is not None and zonas is not None else {}))
        self._enviar({"tipo": "cambios" if cambios else "latido", "cambios": cambios, **extra})
        if self.nube and cambios and origen is None:
            self.nube.enviar(cambios)
        return cambios

    def latido(self):
        self.ultimo = time.time()
        self._enviar({"tipo": "latido", "cambios": []})
        if self.nube:
            self.nube.latido()

    def clientes(self):
        with self._lock:
            return len(self._clientes)

    # ── Transmisión ──────────────────────────────────────────
    def _enviar(self, datos):
        datos = {"centro_id": self.centro_id, "nivel": self.nivel, "camara": self.camara,
                 "zonas": self.zonas, "t": int(time.time() * 1000), **datos}
        linea = f"data: {json.dumps(datos, ensure_ascii=False)}\n\n".encode("utf-8")
        with self._lock:
            for q in list(self._clientes):
                try:
                    q.put_nowait(linea)
                except queue.Full:
                    pass

    def _foto(self):
        with self._lock:
            return {"centro_id": self.centro_id, "nivel": self.nivel, "camara": self.camara,
                    "zonas": self.zonas, "ultimo": self.ultimo, "clientes": len(self._clientes),
                    "nube": self.nube.estado if self.nube else "desactivada",
                    "estados": dict(self.estados)}

    # ── Servidor HTTP ────────────────────────────────────────
    def iniciar(self):
        puente = self

        class Manejador(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _cors(self):
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                # El panel publicado (https) habla con este computador: Chrome lo pide para la red local
                self.send_header("Access-Control-Allow-Private-Network", "true")

            def do_OPTIONS(self):
                self.send_response(204); self._cors(); self.end_headers()

            def _json(self, datos, codigo=200):
                cuerpo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
                self.send_response(codigo); self._cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.end_headers(); self.wfile.write(cuerpo)

            def _video(self, srv, cam=None):
                """MJPEG: el panel lo muestra en un <img> sin nada más. ?cam=<id> elige la cámara."""
                self.send_response(200); self._cors()
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=cuadro")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                anterior = None
                try:
                    while True:
                        jpg = srv.jpg_video(cam)
                        if jpg is not None and jpg is not anterior:
                            anterior = jpg
                            self.wfile.write(b"--cuadro\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                             + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n")
                            self.wfile.flush()
                        time.sleep(1 / 8)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                    pass

            def do_GET(self):
                srv = puente.servicio
                cam = parse_qs(urlparse(self.path).query).get("cam", [None])[0]
                if srv and self.path.startswith("/video"):
                    return self._video(srv, cam)
                if srv and self.path.startswith("/foto"):
                    try:
                        return self._json(srv.foto(cam))
                    except Exception as e:
                        return self._json({"error": str(e)}, 503)
                if srv and self.path.startswith("/config"):
                    return self._json(srv.config())
                if self.path.startswith("/estado"):
                    cuerpo = json.dumps(puente._foto(), ensure_ascii=False).encode("utf-8")
                    self.send_response(200); self._cors()
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers(); self.wfile.write(cuerpo)
                    return
                if not self.path.startswith("/eventos"):
                    self.send_response(404); self._cors(); self.end_headers(); return
                self.send_response(200); self._cors()
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                q = queue.Queue(maxsize=200)
                with puente._lock:
                    puente._clientes.append(q)
                    # Al conectarse, la pestaña recibe el estado completo actual
                    inicial = [{"plaza": c, "estado": e} for c, e in puente.estados.items()]
                try:
                    if puente.servicio:            # una foto inicial por cada cámara, con su recinto y nivel
                        lista = [dict(d, tipo="inicial", t=int(time.time() * 1000)) for d in puente.servicio.iniciales()]
                    else:
                        lista = [{"centro_id": puente.centro_id, "nivel": puente.nivel, "camara": puente.camara,
                                  "zonas": puente.zonas, "tipo": "inicial", "cambios": inicial, "t": int(time.time() * 1000)}]
                    self.wfile.write(b"retry: 3000\n" + b"".join(
                        f"data: {json.dumps(d, ensure_ascii=False)}\n\n".encode("utf-8") for d in lista))
                    self.wfile.flush()
                    while True:
                        try:
                            linea = q.get(timeout=15)
                        except queue.Empty:
                            linea = b": sigo aqui\n\n"   # mantiene viva la conexión
                        self.wfile.write(linea); self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                    pass
                finally:
                    with puente._lock:
                        if q in puente._clientes:
                            puente._clientes.remove(q)

            def do_POST(self):
                if puente.servicio and self.path.startswith("/config"):
                    try:
                        largo = int(self.headers.get("Content-Length", 0))
                        return self._json(puente.servicio.cambiar(json.loads(self.rfile.read(largo) or b"{}")))
                    except Exception as e:
                        return self._json({"error": str(e)}, 400)
                if not self.path.startswith("/reportar"):
                    self.send_response(404); self._cors(); self.end_headers(); return
                try:
                    largo = int(self.headers.get("Content-Length", 0))
                    d = json.loads(self.rfile.read(largo) or b"{}")
                    if d.get("centro_id"): puente.centro_id = d["centro_id"]
                    if d.get("nivel"): puente.nivel = d["nivel"]
                    estados = {c["plaza"]: c["estado"] for c in d.get("cambios", [])}
                    cambios = puente.reportar(estados)
                    cuerpo = json.dumps({"ok": True, "cambios": len(cambios)}).encode()
                    self.send_response(200)
                except Exception as e:
                    cuerpo = json.dumps({"ok": False, "error": str(e)}).encode()
                    self.send_response(400)
                self._cors(); self.send_header("Content-Type", "application/json"); self.end_headers()
                self.wfile.write(cuerpo)

        self._servidor = ThreadingHTTPServer(("127.0.0.1", self.puerto), Manejador)
        self._servidor.daemon_threads = True
        threading.Thread(target=self._servidor.serve_forever, daemon=True).start()
        # Latido cada 5 s: la app sabe que la cámara sigue conectada
        def _latir():
            while self._servidor:
                time.sleep(5)
                if self.servicio:
                    self.servicio.latido()          # un latido por cada cámara encendida
                else:
                    self.latido()
        threading.Thread(target=_latir, daemon=True).start()
        print(f"[Puente] Escuchando en http://127.0.0.1:{self.puerto}  ({self.centro_id} · {self.nivel})")
        print("[Puente] Envío a Supabase: " + ("activado" if self.nube else "desactivado (solo local)"))
        return self

    def detener(self):
        if self._servidor:
            s, self._servidor = self._servidor, None
            s.shutdown()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Puente Parkium: detector de cámaras → app web")
    ap.add_argument("--centro", default="mall-curico", help="id del recinto (ej: mall-curico, plaza-maule, utalca)")
    ap.add_argument("--nivel", default="N1", help="nivel que cubre la cámara (ej: N1, Central, Superficie)")
    ap.add_argument("--puerto", type=int, default=PUERTO)
    a = ap.parse_args()
    Puente(a.centro, a.nivel, puerto=a.puerto).iniciar()
    print("Puente activo. Informa cambios con POST /reportar. Ctrl+C para salir.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
