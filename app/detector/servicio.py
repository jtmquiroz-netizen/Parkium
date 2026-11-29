"""
Parkium · servicio.py
=====================
El detector sin ventana, manejado desde el panel del recinto (sección Cámaras).
Mira VARIAS cámaras a la vez: cada una lee su video por separado y una sola IA las
analiza por turnos (la que lleva más tiempo sin analizar va primero).

Se enciende una vez en el computador de las cámaras («Iniciar detector.bat», o el
servidor completo con «Iniciar servidor Parkium.bat») y queda esperando. Desde el panel:
  · cada cámara con su link (RTSP del NVR, YouTube en vivo, archivo o n.º de webcam),
  · «▶ En vivo» la enciende; el video con lo que ve la IA se ve en el panel,
  · «📸 Foto del detector» en Mapear, y el mapeo guardado se usa al instante.

Rutas del puente (http://127.0.0.1:8765), además de /eventos y /estado:
    GET  /video?cam=<id>  → video con las detecciones (MJPEG, sirve en un <img>)
    GET  /foto?cam=<id>   → cuadro actual sin dibujos: {"imagen": base64, "ancho", "alto"}
    GET  /config          → {"camaras": [cómo va cada cámara], "modelo": ...}
    POST /config          → enciende/actualiza una cámara: {"camara": {...}, "fuente": "...",
                            "plazas": [...], "token": "..."}   (fuente "" la apaga)
Con base de datos (variables PARKIUM_SUPABASE_URL y PARKIUM_SUPABASE_ANON) cada cámara
manda sus cambios a la base con el token que le pasa el panel.

Uso:  python servicio.py                              (yolov8s a 1280 px: el validado)
      python servicio.py --modelo yolov8n.pt --imgsz 640     ← computadores lentos
"""
import argparse
import base64
import json
import os
import threading
import time

import cv2

import geometria as g
from dibujo import dibujar
from puente import EnvioNube, Puente

AQUI = os.path.dirname(os.path.abspath(__file__))
ARCHIVO_CONFIG = os.path.join(AQUI, "servicio_config.json")
ANCHO_MIN = 960          # los videos chicos (YouTube a 240p) se agrandan para dibujar y analizar mejor


def resolver_fuente(fuente):
    """El link que pegó el admin → (algo que OpenCV pueda abrir, ¿es en vivo?)."""
    f = str(fuente or "").strip()
    if not f:
        raise ValueError("La cámara no tiene link de video.")
    if f.isdigit():
        return int(f), True                        # webcam
    if "youtube.com/" in f or "youtu.be/" in f:
        try:
            import yt_dlp
        except ImportError:
            raise RuntimeError("Para cámaras de YouTube falta instalar yt-dlp:  pip install \"yt-dlp[default]\"")
        opciones = {"quiet": True, "no_warnings": True, "js_runtimes": {"node": {}},
                    "format": "best[vcodec!=none][height<=720]/bestvideo[height<=720]/best[vcodec!=none]/bestvideo"}
        with yt_dlp.YoutubeDL(opciones) as y:
            info = y.extract_info(f, download=False)
        return info["url"], bool(info.get("is_live", True))
    if os.path.exists(f) or os.path.exists(os.path.join(AQUI, f)):
        return (f if os.path.exists(f) else os.path.join(AQUI, f)), False
    return f, True                                  # rtsp://, http(s)://…m3u8, etc.


def nube_para(token):
    """Envío a la base con el token de la cámara (si el servidor tiene la base configurada)."""
    url = os.environ.get("PARKIUM_SUPABASE_URL", "").strip()
    anon = os.environ.get("PARKIUM_SUPABASE_ANON", "").strip()
    return EnvioNube(url, anon, token) if (url and anon and token) else None


class Camara:
    """Una cámara: su video, sus plazas, sus reglas y lo último que vio la IA."""

    def __init__(self, cfg):
        self.lock = threading.Lock()
        self.cuadro = None
        self.cuadro_n = 0
        self.analizado_n = -1
        self.analizado_t = 0.0
        self.jpg = None
        self.estado = "abriendo la cámara…"
        self.error = None
        self.tiempos = []
        self.autos = 0
        self.plazas_estado = {}
        self.conteo = None
        self.encendida = True
        self.gen = 0
        self.clave = None
        self.nube = None
        self.token = None
        self.aplicar(cfg)
        threading.Thread(target=self._leer_video, daemon=True).start()

    @property
    def id(self):
        return self.cfg["camara"]["id"]

    def aplicar(self, cfg):
        misma_fuente = getattr(self, "cfg", {}).get("fuente") == cfg["fuente"]
        with self.lock:
            self.cfg = cfg
            self.gen += 1
            if not misma_fuente:
                self.cuadro = None
        if cfg.get("token") != self.token:
            self.token = cfg.get("token")
            self.nube = nube_para(self.token)

    def origen(self):
        cam = self.cfg["camara"]
        centro, nivel_id = cam.get("centro_id") or "", cam.get("nivel_id") or ""
        nivel = nivel_id[len(centro) + 1:] if nivel_id.startswith(centro + "-") else (nivel_id or "todo")
        return {"centro_id": centro, "nivel": nivel, "camara": cam.get("nombre") or "Cámara"}

    def info(self):
        cam = self.cfg["camara"]
        return {"camara": cam, "fuente": self.cfg.get("fuente"), "plazas": len(self.cfg.get("plazas") or []),
                "estado": self.estado, "error": self.error, "analisis_seg": round(len(self.tiempos) / 5, 1),
                "autos": self.autos, "ocupadas": sum(v == "ocupada" for v in self.plazas_estado.values()),
                "conteo": self.conteo, "base": (self.nube.estado if self.nube else None),
                "cuadro": list(self.cuadro.shape[1::-1]) if self.cuadro is not None else None}

    def _leer_video(self):
        cap, gen, en_vivo, espera, fps = None, -1, True, 2, 25
        while self.encendida:
            if gen != self.gen or cap is None:
                if cap is not None:
                    cap.release(); cap = None
                gen = self.gen
                try:
                    self.estado = "abriendo la cámara…"
                    src, en_vivo = resolver_fuente(self.cfg.get("fuente"))
                    cap = cv2.VideoCapture(src)
                    if not cap.isOpened():
                        raise RuntimeError("no se pudo abrir el video")
                    fps = cap.get(cv2.CAP_PROP_FPS) or 25
                    self.estado, self.error, espera = ("en vivo" if en_vivo else "reproduciendo video"), None, 2
                    print(f"[Cámara] {self.cfg['camara'].get('nombre')}: abierta")
                except Exception as e:
                    self.error = f"No se pudo abrir la cámara: {e}"
                    print("[Cámara]", self.error)
                    cap = None; gen = -1
                    time.sleep(espera); espera = min(espera * 2, 60)
                    continue
            t0 = time.time()
            ok, c = cap.read()
            if not ok:
                if not en_vivo:                       # archivo: vuelve a empezar
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0); continue
                self.error = "Se cortó la señal de la cámara. Reconectando…"
                cap.release(); cap = None; time.sleep(2)
                continue                               # un link de YouTube vence: se vuelve a pedir
            if c.shape[1] < ANCHO_MIN:
                c = cv2.resize(c, (ANCHO_MIN, round(c.shape[0] * ANCHO_MIN / c.shape[1])), interpolation=cv2.INTER_CUBIC)
            with self.lock:
                if gen == self.gen:
                    self.cuadro = c; self.cuadro_n += 1
            self.error = None
            if not en_vivo:                            # un archivo se reproduce a su velocidad real
                time.sleep(max(0.0, 1 / fps - (time.time() - t0)))
        if cap is not None:
            cap.release()

    def analizar(self, detector, puente):
        """Un análisis de la IA sobre el último cuadro; aplica las reglas e informa."""
        with self.lock:
            c, n, gen, cfg = self.cuadro, self.cuadro_n, self.gen, self.cfg
        self.analizado_n, self.analizado_t = n, time.time()
        alto, ancho = c.shape[:2]
        if self.clave != (gen, ancho, alto):            # cámara o plazas nuevas: se arma todo de nuevo
            self.clave = (gen, ancho, alto)
            zonas = g.zonas_desde_config(cfg, ancho, alto)
            self.plazas = {z["plaza_id"]: [tuple(p) for p in z["points"]] for z in zonas}
            self.nombres = {z["plaza_id"]: z["name"] for z in zonas}
            self.area = (sum(g.area(v) for v in self.plazas.values()) / len(self.plazas)) if self.plazas else None
            self.motor = g.Plazas(self.plazas)
            linea = g.linea_desde_config(cfg, ancho, alto)
            self.contador = g.ContadorLinea(linea[0], linea[1], ancho) if linea else None
            self.conteo = {"entradas": 0, "salidas": 0} if self.contador else None
            self.plazas_estado = {}
        t = time.time()
        cajas = detector.detectar(c, None if self.contador else self.area)
        self.tiempos = [x for x in self.tiempos if t - x < 5] + [t]
        self.autos = len(cajas)
        out = c.copy()
        if self.contador:
            e, s, info = self.contador.actualizar([b[:4] for b in cajas], t)
            self.conteo = {"entradas": self.contador.entradas, "salidas": self.contador.salidas}
            if self.nube and (e or s):
                try:
                    self.nube.llamar("reportar_conteo", {"entradas": e, "salidas": s})
                except Exception as ex:
                    print(f"[Base] No se pudo enviar el conteo: {ex}")
            a, b = tuple(map(int, self.contador.a)), tuple(map(int, self.contador.b))
            cv2.line(out, a, b, (255, 167, 59), 3, cv2.LINE_AA)
            for _, caja, lado in info:
                color = (122, 201, 0) if lado == 1 else (109, 77, 255) if lado == -1 else (200, 200, 200)
                cv2.rectangle(out, caja[:2], caja[2:], color, 2)
            cv2.putText(out, f"Entradas {self.contador.entradas}   Salidas {self.contador.salidas}", (12, 30),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
        else:
            estado, _, info = self.motor.actualizar([b[:4] for b in cajas], t)
            self.plazas_estado = estado
            if estado:
                cambios = puente.reportar(estado, len(estado), self.origen())
                if self.nube and cambios:
                    self.nube.enviar(cambios)
            if self.plazas:
                out = dibujar(out, self.plazas, estado, info, self.nombres)
            else:                                   # sin plazas marcadas: se ven los autos detectados
                for b_ in cajas:
                    cv2.rectangle(out, b_[:2], b_[2:4], (59, 167, 255), 2)
        ok, jpg = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 78])
        if ok:
            self.jpg = jpg.tobytes()


class Servicio:
    def __init__(self, puente, modelo, imgsz):
        self.puente = puente
        self.modelo, self.imgsz = modelo, imgsz
        self.detector = None
        self.error_modelo = None
        self.camaras = {}
        self.lock = threading.Lock()
        threading.Thread(target=self._cargar_modelo, daemon=True).start()
        for cfg in self._leer():
            try:
                self.cambiar(cfg, guardar=False)
            except Exception as e:
                print("[Config]", e)
        threading.Thread(target=self._bucle_ia, daemon=True).start()

    # ── configuración (la manda el panel) ────────────────────
    def _leer(self):
        try:
            with open(ARCHIVO_CONFIG, encoding="utf-8") as f:
                d = json.load(f)
            return d.get("camaras", []) if isinstance(d, dict) and "camaras" in d else ([d] if d.get("fuente") else [])
        except (OSError, ValueError, AttributeError):
            return []

    def _guardar(self):
        with open(ARCHIVO_CONFIG, "w", encoding="utf-8") as f:
            json.dump({"camaras": [c.cfg for c in self.camaras.values()]}, f, ensure_ascii=False, indent=1)

    def config(self):
        estado = ("cargando el modelo de IA…" if self.detector is None and not self.error_modelo else None)
        return {"camaras": [c.info() for c in list(self.camaras.values())], "modelo": self.modelo,
                "ia": estado, "error": self.error_modelo, "base": bool(os.environ.get("PARKIUM_SUPABASE_URL"))}

    def cambiar(self, cfg, guardar=True):
        if not isinstance(cfg, dict) or not isinstance(cfg.get("camara"), dict) or not cfg["camara"].get("id"):
            raise ValueError("Falta la cámara.")
        cfg = {"camara": cfg["camara"], "fuente": str(cfg.get("fuente") or "").strip(), "token": cfg.get("token") or None,
               "plazas": [p for p in (cfg.get("plazas") or []) if len(p.get("poligono") or []) >= 3]}
        cid = cfg["camara"]["id"]
        with self.lock:
            actual = self.camaras.get(cid)
            if not cfg["fuente"]:                      # sin link: se apaga
                if actual:
                    actual.encendida = False
                    del self.camaras[cid]
                    print(f"[Panel] {cfg['camara'].get('nombre', cid)}: apagada")
            elif actual:
                if not cfg["token"]:
                    cfg["token"] = actual.token        # el panel no siempre reenvía el token
                actual.aplicar(cfg)
            else:
                self.camaras[cid] = Camara(cfg)
            if cfg["fuente"]:
                print(f"[Panel] {cfg['camara'].get('nombre', cid)}: {len(cfg['plazas'])} plazas · "
                      f"{'con base' if self.camaras[cid].nube else 'solo local'}")
        if guardar:
            self._guardar()
        return self.config()

    def _cam(self, cid):
        if cid and cid in self.camaras:
            return self.camaras[cid]
        if not cid and self.camaras:
            return next(iter(self.camaras.values()))
        raise KeyError("Esa cámara no está encendida en el detector.")

    def foto(self, cid=None):
        cam = self._cam(cid)
        with cam.lock:
            c = None if cam.cuadro is None else cam.cuadro.copy()
        if c is None:
            raise RuntimeError("Todavía no llega imagen de la cámara.")
        ok, jpg = cv2.imencode(".jpg", c, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return {"imagen": base64.b64encode(jpg.tobytes()).decode("ascii"), "ancho": c.shape[1], "alto": c.shape[0]}

    def jpg_video(self, cid=None):
        try:
            return self._cam(cid).jpg
        except KeyError:
            return None

    def iniciales(self):
        """Estado completo de cada cámara, para quien se conecta a /eventos."""
        return [dict(c.origen(), zonas=len(c.plazas_estado),
                     cambios=[{"plaza": p, "estado": e} for p, e in c.plazas_estado.items()])
                for c in list(self.camaras.values())]

    def latido(self):
        for c in list(self.camaras.values()):
            if c.cuadro is not None:
                self.puente._enviar({"tipo": "latido", "cambios": [], "zonas": len(c.plazas_estado), **c.origen()})
                if c.nube:
                    c.nube.latido()

    # ── modelo e IA ──────────────────────────────────────────
    def _cargar_modelo(self):
        import parkium as P                     # la misma detección que valida la prueba con video
        P.MODEL_NAME, P.IMGSZ = os.path.join(AQUI, self.modelo), self.imgsz
        try:
            self.detector = P.Detector()
        except Exception as e:
            self.error_modelo = f"No se pudo cargar el modelo {self.modelo}: {e}"
            print("[IA]", self.error_modelo)

    def _bucle_ia(self):
        while True:
            listas = [c for c in list(self.camaras.values())
                      if c.cuadro is not None and c.cuadro_n != c.analizado_n]
            if self.detector is None or not listas:
                time.sleep(0.05); continue
            cam = min(listas, key=lambda c: c.analizado_t)      # por turnos
            try:
                cam.analizar(self.detector, self.puente)
            except Exception as e:
                cam.error = f"Error de la IA: {e}"
                print("[IA]", cam.error)
                time.sleep(0.5)


def main():
    ap = argparse.ArgumentParser(description="Detector Parkium sin ventana, manejado desde el panel")
    ap.add_argument("--modelo", default="yolov8s.pt", help="yolov8s.pt (validado) o yolov8n.pt (más rápido)")
    ap.add_argument("--imgsz", type=int, default=1280, help="1280 (validado) o 640 para computadores lentos")
    ap.add_argument("--puerto", type=int, default=8765)
    a = ap.parse_args()
    puente = Puente("parkium", "todo", puerto=a.puerto)
    puente.nube = None                         # en este modo, cada cámara manda a la base con su token
    puente.servicio = Servicio(puente, a.modelo, a.imgsz)
    puente.iniciar()
    print("Detector Parkium encendido. Manéjalo desde el panel del recinto → Cámaras.")
    print("Para apagarlo, cierra esta ventana.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
