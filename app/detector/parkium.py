"""
ParkiumVision – Detector de Estacionamiento
============================================
Reemplaza sensores físicos con visión por computadora.
Interfaz de escritorio para trabajadores con cambio de cámara en tiempo real.

INSTALACIÓN:
    pip install -r requirements.txt      (MySQL es opcional: pip install mysql-connector-python)

USO:
    python parkium.py --centro mall-curico --nivel N1 --cam 0
    python parkium.py --centro plaza-maule --nivel N2 --video estacionamiento.mp4
    python parkium.py --centro utalca --nivel Central --rtsp rtsp://usuario:clave@ip:554/stream

CONEXIÓN CON LA APP:
    Al abrir, el detector levanta un puente local (http://127.0.0.1:8765).
    En el panel del recinto (panel.html → Cámaras) toca «Conectar detector»:
    la app y el panel ven en vivo lo que detecta esta cámara.
    Cada zona que dibujes se asocia a una plaza del plano (ej: A4).

ENVÍO A SUPABASE (opcional):
    Si defines PARKIUM_SUPABASE_URL, PARKIUM_SUPABASE_ANON y
    PARKIUM_TOKEN_CAMARA, el puente también manda cada cambio a la base
    (función reportar_ocupacion). Ver supabase/README.md.

CONTROLES EN LA INTERFAZ:
    Combo / ◀ ▶       → Cambiar cámara
    ▶ Iniciar          → Iniciar/detener stream
    ✏ Definir zonas   → Activar modo dibujo (clic en el video para agregar puntos)
    ✓ Confirmar zona  → Guardar zona actual
    🗑 Borrar última  → Elimina el último polígono
    💾 Guardar        → Guarda zonas en archivo local
    📂 Cargar         → Carga zonas guardadas

CONFIGURACIÓN BD (opcional):
    Edita DB_CONFIG abajo. Si MySQL no está disponible la app funciona sin BD.
"""

import argparse
import base64
import json
import os
import re
import threading
import time
from datetime import datetime

import cv2
import numpy as np
import tkinter as tk
from tkinter import ttk, messagebox, simpledialog
from PIL import Image, ImageTk
from ultralytics import YOLO

from puente import Puente
import geometria
from dibujo import dibujar

# ─────────────────────────────────────────────────────────────
# CONFIGURACIÓN
# ─────────────────────────────────────────────────────────────
DB_CONFIG = {
    "host":     "localhost",
    "port":     3306,
    "user":     "root",
    "password": os.environ.get("PARKIUM_DB_PASS", ""),   # nunca escribas la clave en el código
    "database": "parkium",
}

MODEL_NAME      = "yolov8s.pt"   # el validado en el video de prueba (pruebas/); yolov8n.pt es más rápido y menos preciso
IMGSZ           = 1280           # tamaño de análisis validado; 640 es más rápido en computadores lentos
VEHICLE_CLASSES = {2: "auto", 3: "moto", 5: "bus", 7: "camioneta"}
CONF_THRESHOLD  = 0.40
OSCURO          = 90             # brillo medio (0-255) bajo el cual el cuadro se aclara antes de la IA (noche, lluvia)
ZONES_FILE      = "parkium_zones.json"
SYNC_INTERVAL   = 10             # segundos entre sync con BD
ESTABLE_SEG     = 0.0            # la espera ya la hace geometria.Plazas (OCUPAR_SEG / LIBERAR_SEG)
REPORTE_SEG     = 0.5            # frecuencia máxima de envío al puente
CONFIG_SEG      = 60             # cada cuánto se revisan las plazas marcadas en el panel
FOTO_SEG        = 600            # cada cuánto se manda una foto actual de la cámara al panel

# Paleta de colores (tema oscuro Parkium)
C_BG     = "#0d1526"
C_PANEL  = "#162035"
C_BORDER = "#1e2f4a"
C_TEXT   = "#e8f0ff"
C_TEXT2  = "#5570a0"
C_ACCENT = "#4a9eff"
C_GREEN  = "#00c97a"
C_RED    = "#ff4d6d"
C_YELLOW = "#ffb020"

# ─────────────────────────────────────────────────────────────
# BASE DE DATOS  (opcional)
# ─────────────────────────────────────────────────────────────
try:
    import mysql.connector
    _MYSQL_OK = True
except ImportError:
    _MYSQL_OK = False


class Database:
    """Acceso a MySQL. Si no hay conexión todo funciona en modo local."""

    def __init__(self):
        self.conn = None
        if _MYSQL_OK:
            try:
                self.conn = mysql.connector.connect(**DB_CONFIG)
                print("[BD] Conectado a MySQL ✓")
            except Exception as e:
                print(f"[BD] Sin conexión ({e}) — modo local activado")

    # ── Cámaras ──────────────────────────────────────────────
    def get_camaras(self, estacionamiento_id=1):
        if not self.conn:
            return self._camaras_demo()
        try:
            cur = self.conn.cursor(dictionary=True)
            cur.execute("""
                SELECT id, nombre, fuente, tipo_fuente, nivel, descripcion, orden
                FROM camaras
                WHERE estacionamiento_id = %s AND activa = 1
                ORDER BY orden
            """, (estacionamiento_id,))
            rows = cur.fetchall(); cur.close()
            return rows or self._camaras_demo()
        except Exception as e:
            print(f"[BD] {e}")
            return self._camaras_demo()

    @staticmethod
    def _camaras_demo():
        return [
            {"id": 1, "nombre": "Webcam 0 (principal)", "fuente": "0", "tipo_fuente": "webcam", "nivel": 1, "descripcion": "Cámara principal",   "orden": 0},
            {"id": 2, "nombre": "Webcam 1 (secundaria)","fuente": "1", "tipo_fuente": "webcam", "nivel": 1, "descripcion": "Cámara secundaria",  "orden": 1},
            {"id": 3, "nombre": "Webcam 2",              "fuente": "2", "tipo_fuente": "webcam", "nivel": 2, "descripcion": "Cámara nivel 2",     "orden": 2},
        ]

    # ── Zonas / polígonos ─────────────────────────────────────
    def get_zonas(self, camara_id):
        if not self.conn:
            return []
        try:
            cur = self.conn.cursor(dictionary=True)
            cur.execute("""
                SELECT id, nombre, poligono, spot_id
                FROM zonas_camara
                WHERE camara_id = %s AND activa = 1
            """, (camara_id,))
            rows = cur.fetchall(); cur.close()
            for r in rows:
                if isinstance(r["poligono"], str):
                    r["poligono"] = json.loads(r["poligono"])
            return rows
        except Exception as e:
            print(f"[BD] {e}"); return []

    # ── Log de ocupación ──────────────────────────────────────
    def registrar_ocupacion(self, zona_id, camara_id, estado, confianza):
        if not self.conn:
            return
        try:
            cur = self.conn.cursor()
            cur.callproc("sp_actualizar_ocupacion_ia",
                         (zona_id, camara_id, estado, float(confianza)))
            self.conn.commit(); cur.close()
        except Exception as e:
            print(f"[BD] {e}")

    # ── Estadísticas ──────────────────────────────────────────
    def get_stats(self, estacionamiento_id=1):
        if not self.conn:
            return {"total_spots": 50, "disponibles": 22, "ocupados": 28}
        try:
            cur = self.conn.cursor(dictionary=True)
            cur.execute("""
                SELECT total_spots, disponibles, ocupados
                FROM v_disponibilidad WHERE estacionamiento_id = %s
            """, (estacionamiento_id,))
            row = cur.fetchone(); cur.close()
            return row or {"total_spots": 0, "disponibles": 0, "ocupados": 0}
        except:
            return {"total_spots": 0, "disponibles": 0, "ocupados": 0}

    def close(self):
        if self.conn:
            try: self.conn.close()
            except: pass


# ─────────────────────────────────────────────────────────────
# DETECTOR DE VEHÍCULOS  (YOLOv8)
# ─────────────────────────────────────────────────────────────
def aclarar(frame_bgr):
    """De noche o con lluvia la IA pierde autos oscuros. Si el cuadro está oscuro, lo aclara con
    una curva gamma (lleva el brillo medio a ~100) y un desenfoque leve para no realzar el ruido.
    Medido con fotos de día oscurecidas: 59/72 → 62/72 plazas bien, sin inventar autos;
    eliminar el ruido (fastNlMeans) empeoraba las muy oscuras."""
    m = float(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY).mean())
    if m >= OSCURO:
        return frame_bgr
    gamma = np.log(100 / 255) / np.log(max(m, 5) / 255)
    tabla = np.clip(((np.arange(256) / 255) ** gamma) * 255, 0, 255).astype(np.uint8)
    return cv2.LUT(cv2.GaussianBlur(frame_bgr, (3, 3), 0), tabla)


class Detector:
    def __init__(self):
        print(f"[IA] Cargando {MODEL_NAME}...")
        self.model = YOLO(MODEL_NAME)
        print("[IA] Modelo listo ✓")

    def detectar(self, frame_bgr, area_plaza=None):
        """Vehículos del cuadro. Con plazas dibujadas (area_plaza), acepta cualquier objeto con
        tamaño y forma de auto aunque el modelo lo llame distinto: visto desde arriba, el modelo
        general encuentra bien los autos pero a veces los nombra "celular" o "barco"."""
        # Nunca más grande que el propio cuadro: una cámara chica no gana nada y la IA va el doble de lenta
        imgsz = min(IMGSZ, -(-frame_bgr.shape[1] // 32) * 32)
        frame_bgr = aclarar(frame_bgr)
        results = self.model(frame_bgr, verbose=False, imgsz=imgsz,
                             classes=None if area_plaza else list(VEHICLE_CLASSES.keys()))[0]
        boxes = []
        for box in results.boxes:
            cls  = int(box.cls[0])
            conf = float(box.conf[0])
            if conf < CONF_THRESHOLD * (0.6 if area_plaza else 1):
                continue
            x1, y1, x2, y2 = map(int, box.xyxy[0])
            if area_plaza:
                if not geometria.parece_auto((x1, y1, x2, y2), area_plaza, cls in VEHICLE_CLASSES):
                    continue
                if any(geometria.iou((x1, y1, x2, y2), b[:4]) > 0.6 for b in boxes):
                    continue                     # el mismo auto como "auto" y como "camión"
            elif cls not in VEHICLE_CLASSES:
                continue
            boxes.append((x1, y1, x2, y2, VEHICLE_CLASSES.get(cls, "vehículo"), conf))
        return boxes



# ─────────────────────────────────────────────────────────────
# APLICACIÓN PRINCIPAL
# ─────────────────────────────────────────────────────────────
class ParkiumApp:

    def __init__(self, root, initial_source=None, centro="mall-curico", nivel="N1"):
        self.root = root
        self.root.title("ParkiumVision – Panel de Operador")
        self.root.configure(bg=C_BG)
        self.root.minsize(1100, 680)
        try:    self.root.state("zoomed")
        except: self.root.attributes("-zoomed", True)

        # Estado interno
        self.db            = Database()
        self.detector      = None           # se carga en hilo aparte
        self.cap           = None
        self.camaras       = []
        self.cam_idx       = 0
        self.zonas         = []             # lista de dicts {name, points, camara_id, db_id}
        self.cur_points    = []             # puntos del polígono en edición
        self.drawing       = False
        self.running       = False
        self.frame_rgb     = None           # último frame capturado
        self.frame_lock    = threading.Lock()
        self._canvas_off   = (0, 0, 1.0)   # (x0, y0, escala) para convertir coords
        self.last_sync     = 0
        self.initial_source = initial_source
        # Puente hacia la app web: estado estable por plaza (anti-parpadeo)
        self.centro        = centro
        self.nivel         = nivel
        self.puente        = Puente(centro, nivel, camara=f"ParkiumVision {nivel}").iniciar()
        self._estable      = {}             # código → (estado confirmado, candidato, desde)
        self._ultimo_envio = 0
        # Configuración desde el panel (con el token de la cámara): plazas y foto
        self.nube          = self.puente.nube
        self._config_nube  = None           # respuesta de config_camara
        self._zonas_nube_de = None          # (actualizado, ancho, alto) con que se armaron las zonas
        self._foto_enviada = 0
        if self.nube:
            threading.Thread(target=self._bucle_config_nube, daemon=True).start()

        self._build_ui()
        self._log(f"🔌 Puente activo para {centro} · {nivel} — en el panel: Cámaras → Conectar detector")
        self._load_detector_async()
        self._load_camaras()
        self._tick_clock()

    # ══════════════════════════════════════════════════════════
    # CONSTRUCCIÓN DE LA INTERFAZ
    # ══════════════════════════════════════════════════════════
    def _build_ui(self):

        # ── Barra superior ────────────────────────────────────
        top = tk.Frame(self.root, bg="#0c1628", height=52)
        top.pack(fill="x"); top.pack_propagate(False)

        tk.Label(top, text="P  ParkiumVision",
                 bg="#0c1628", fg=C_TEXT,
                 font=("Segoe UI", 14, "bold")).pack(side="left", padx=18)

        self.lbl_status = tk.Label(top, text="⏳ Cargando modelo IA...",
                                   bg="#0c1628", fg=C_YELLOW, font=("Segoe UI", 10))
        self.lbl_status.pack(side="left", padx=10)

        self.lbl_clock = tk.Label(top, text="", bg="#0c1628",
                                  fg=C_TEXT2, font=("Segoe UI", 10))
        self.lbl_clock.pack(side="right", padx=18)

        # ── Cuerpo ────────────────────────────────────────────
        body = tk.Frame(self.root, bg=C_BG)
        body.pack(fill="both", expand=True)

        # Panel izquierdo: video
        left = tk.Frame(body, bg=C_BG)
        left.pack(side="left", fill="both", expand=True, padx=(12,6), pady=12)

        # Selector de cámara
        cam_row = tk.Frame(left, bg=C_PANEL,
                           highlightbackground=C_BORDER, highlightthickness=1)
        cam_row.pack(fill="x", pady=(0,8))

        tk.Label(cam_row, text="📷  Cámara:", bg=C_PANEL, fg=C_TEXT2,
                 font=("Segoe UI", 10, "bold")).pack(side="left", padx=(12,4), pady=8)

        self.cam_var   = tk.StringVar()
        self.cam_combo = ttk.Combobox(cam_row, textvariable=self.cam_var,
                                      state="readonly", width=36,
                                      font=("Segoe UI", 10))
        self.cam_combo.pack(side="left", padx=4, pady=8)
        self.cam_combo.bind("<<ComboboxSelected>>", self._on_cam_change)

        for txt, cmd in [("◀", self._prev_cam), ("▶", self._next_cam)]:
            tk.Button(cam_row, text=txt, command=cmd,
                      bg=C_PANEL, fg=C_TEXT, bd=0,
                      font=("Segoe UI", 12), cursor="hand2").pack(side="left", padx=2)

        self.btn_start = tk.Button(cam_row, text="▶ Iniciar",
                                   command=self._toggle_stream,
                                   bg=C_GREEN, fg="#fff",
                                   font=("Segoe UI", 10, "bold"),
                                   bd=0, padx=14, pady=4, cursor="hand2")
        self.btn_start.pack(side="right", padx=12, pady=6)

        # Canvas de video
        self.canvas = tk.Canvas(left, bg="#020810", highlightthickness=0,
                                cursor="crosshair")
        self.canvas.pack(fill="both", expand=True)
        self.canvas.bind("<ButtonPress-1>", self._on_click)
        self.canvas.bind("<ButtonPress-3>", self._on_rclick)

        # Barra de herramientas
        tools = tk.Frame(left, bg=C_PANEL)
        tools.pack(fill="x", pady=(6,0))

        self.btn_draw = tk.Button(tools, text="✏ Definir zonas",
                                  command=self._toggle_draw,
                                  bg=C_PANEL, fg=C_ACCENT,
                                  font=("Segoe UI", 9, "bold"),
                                  bd=0, padx=10, pady=5, cursor="hand2")
        self.btn_draw.pack(side="left", padx=8)

        for txt, fg, cmd in [
            ("✓ Confirmar zona", C_GREEN,  self._confirm_zone),
            ("🗑 Borrar última", C_RED,    self._delete_last),
            ("💾 Guardar",       C_TEXT,   self._save_zones),
            ("📂 Cargar",        C_TEXT,   self._load_zones),
        ]:
            tk.Button(tools, text=txt, command=cmd,
                      bg=C_PANEL, fg=fg,
                      font=("Segoe UI", 9, "bold"),
                      bd=0, padx=10, pady=5, cursor="hand2").pack(side="left", padx=3)

        self.lbl_hint = tk.Label(tools, text="",
                                 bg=C_PANEL, fg=C_YELLOW, font=("Segoe UI", 9))
        self.lbl_hint.pack(side="right", padx=12)

        # ── Panel derecho ─────────────────────────────────────
        right = tk.Frame(body, bg=C_BG, width=270)
        right.pack(side="right", fill="y", padx=(6,12), pady=12)
        right.pack_propagate(False)

        # Estadísticas
        stats = tk.Frame(right, bg=C_PANEL,
                         highlightbackground=C_BORDER, highlightthickness=1)
        stats.pack(fill="x", pady=(0,10))

        tk.Label(stats, text="📊  Estadísticas", bg=C_PANEL, fg=C_TEXT,
                 font=("Segoe UI", 11, "bold")).pack(anchor="w", padx=14, pady=(10,6))

        self.stat_vars = {}
        for key, label, color in [
            ("total",      "Total spots",     C_TEXT),
            ("disponibles","Disponibles",     C_GREEN),
            ("ocupados",   "Ocupados",        C_RED),
            ("ia_detec",   "Detectados (IA)", C_ACCENT),
        ]:
            row = tk.Frame(stats, bg=C_PANEL)
            row.pack(fill="x", padx=14, pady=3)
            tk.Label(row, text=label, bg=C_PANEL, fg=C_TEXT2,
                     font=("Segoe UI", 9)).pack(side="left")
            v = tk.StringVar(value="–")
            self.stat_vars[key] = v
            tk.Label(row, textvariable=v, bg=C_PANEL, fg=color,
                     font=("Segoe UI", 11, "bold")).pack(side="right")

        tk.Button(stats, text="🔄 Actualizar", command=self._refresh_stats,
                  bg=C_PANEL, fg=C_ACCENT, bd=0,
                  font=("Segoe UI", 9), pady=6, cursor="hand2").pack(pady=(4,10))

        # Lista de zonas
        tk.Label(right, text="🅿  Zonas definidas", bg=C_BG, fg=C_TEXT,
                 font=("Segoe UI", 11, "bold")).pack(anchor="w", pady=(0,4))

        zf = tk.Frame(right, bg=C_PANEL,
                      highlightbackground=C_BORDER, highlightthickness=1)
        zf.pack(fill="both", expand=True)

        sb = tk.Scrollbar(zf); sb.pack(side="right", fill="y")
        self.zone_list = tk.Listbox(zf, bg=C_PANEL, fg=C_TEXT,
                                    selectbackground=C_BORDER,
                                    font=("Consolas", 9), bd=0,
                                    highlightthickness=0,
                                    yscrollcommand=sb.set)
        self.zone_list.pack(fill="both", expand=True)
        sb.config(command=self.zone_list.yview)

        # Log
        tk.Label(right, text="📋  Log", bg=C_BG, fg=C_TEXT,
                 font=("Segoe UI", 10, "bold")).pack(anchor="w", pady=(10,4))

        lf = tk.Frame(right, bg=C_PANEL, height=130,
                      highlightbackground=C_BORDER, highlightthickness=1)
        lf.pack(fill="x"); lf.pack_propagate(False)

        self.log_box = tk.Text(lf, bg=C_PANEL, fg=C_TEXT2,
                               font=("Consolas", 8), bd=0, state="disabled",
                               wrap="word", highlightthickness=0)
        self.log_box.pack(fill="both", expand=True, padx=6, pady=6)

    # ══════════════════════════════════════════════════════════
    # RELOJ
    # ══════════════════════════════════════════════════════════
    def _tick_clock(self):
        self.lbl_clock.config(text=datetime.now().strftime("%H:%M:%S  |  %d/%m/%Y"))
        self.root.after(1000, self._tick_clock)

    # ══════════════════════════════════════════════════════════
    # MODELO IA  (carga en hilo para no bloquear la UI)
    # ══════════════════════════════════════════════════════════
    def _load_detector_async(self):
        def _load():
            self.detector = Detector()
            self.root.after(0, lambda: self.lbl_status.config(
                text="✅ Modelo IA listo", fg=C_GREEN))
            # Si se abrió con --video / --rtsp / --cam, parte solo apenas el modelo está listo
            if self.initial_source is not None:
                self.root.after(0, lambda: self.running or self._start_stream())
        threading.Thread(target=_load, daemon=True).start()

    # ══════════════════════════════════════════════════════════
    # CÁMARAS
    # ══════════════════════════════════════════════════════════
    def _load_camaras(self):
        self.camaras = self.db.get_camaras()
        nombres = [f"[N{c.get('nivel',1)}] {c['nombre']}" for c in self.camaras]
        self.cam_combo["values"] = nombres
        if nombres:
            # Si se pasó --cam o --video por línea de comandos, intentar pre-seleccionar
            if self.initial_source is not None:
                src = str(self.initial_source)
                for i, c in enumerate(self.camaras):
                    if str(c["fuente"]) == src:
                        self.cam_idx = i
                        break
            self.cam_combo.current(self.cam_idx)
        self._load_zones_for_cam()

    def _on_cam_change(self, _=None):
        new = self.cam_combo.current()
        if new == self.cam_idx:
            return
        was_running = self.running
        if was_running:
            self._stop_stream()
            time.sleep(0.25)
        self.cam_idx = new
        self._load_zones_for_cam()
        if was_running:
            self._start_stream()

    def _prev_cam(self):
        if not self.camaras: return
        self.cam_combo.current((self.cam_idx - 1) % len(self.camaras))
        self._on_cam_change()

    def _next_cam(self):
        if not self.camaras: return
        self.cam_combo.current((self.cam_idx + 1) % len(self.camaras))
        self._on_cam_change()

    def _get_source(self):
        if self.initial_source is not None:
            src, self.initial_source = self.initial_source, None
            return src
        cam = self.camaras[self.cam_idx]
        src = cam["fuente"]
        # Webcam: fuente es un número (índice del dispositivo)
        # RTSP:   fuente es la URL rtsp://...
        return int(src) if cam["tipo_fuente"] == "webcam" and str(src).isdigit() else src

    # ══════════════════════════════════════════════════════════
    # STREAM DE VIDEO
    # ══════════════════════════════════════════════════════════
    def _toggle_stream(self):
        if self.running: self._stop_stream()
        else:            self._start_stream()

    def _start_stream(self):
        src = self._get_source()
        self.cap = cv2.VideoCapture(src)
        if not self.cap.isOpened():
            self._log(f"❌ No se pudo abrir: {src}")
            messagebox.showerror("Error de cámara",
                                 f"No se pudo abrir:\n{src}\n\n"
                                 "Verifica el índice o la ruta del video.")
            return
        self.running = True
        self._det = (getattr(self, "_det", (0,))[0] + 1, [], time.time())   # no usar cajas de la fuente anterior
        self.btn_start.config(text="⏹ Detener", bg=C_RED)
        self._log(f"▶ {self.camaras[self.cam_idx]['nombre']}")
        threading.Thread(target=self._capture_loop, daemon=True).start()
        threading.Thread(target=self._bucle_deteccion, daemon=True).start()
        self._render_loop()

    def _stop_stream(self):
        self.running = False
        if self.cap:
            self.cap.release()
            self.cap = None
        self.btn_start.config(text="▶ Iniciar", bg=C_GREEN)
        self._log("⏹ Stream detenido")

    def _capture_loop(self):
        """Hilo que captura frames continuamente."""
        while self.running:
            if not self.cap or not self.cap.isOpened():
                break
            ret, frame = self.cap.read()
            if not ret:
                # Cámara desconectada → reintentar
                time.sleep(1)
                continue
            with self.frame_lock:
                self.frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            time.sleep(0.030)   # ~33 FPS máximo

    def _bucle_deteccion(self):
        """Hilo de la IA: analiza el cuadro más reciente apenas termina el anterior.
        Así la ventana sigue fluida aunque el modelo tarde ~1 s por cuadro en un computador sin GPU."""
        while self.running:
            with self.frame_lock:
                frame = self.frame_rgb.copy() if self.frame_rgb is not None else None
            if frame is None or not self.detector:
                time.sleep(0.1)
                continue
            t = time.time()
            frame_bgr = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
            try:
                area = None if getattr(self, "_contador", None) else getattr(self, "_area_plaza", None)
                cajas = self.detector.detectar(frame_bgr, area)
            except Exception as e:
                print(f"[IA] Error al analizar el cuadro: {e}")
                time.sleep(1)
                continue
            self._det = (getattr(self, "_det", (0,))[0] + 1, cajas, t)

    def _render_loop(self):
        """Bucle de renderizado en el hilo principal de tkinter."""
        if not self.running:
            return
        with self.frame_lock:
            frame = self.frame_rgb.copy() if self.frame_rgb is not None else None

        if frame is not None:
            frame = self._procesar_frame(frame)
            self._mostrar_frame(frame)

        self.root.after(30, self._render_loop)

    # ══════════════════════════════════════════════════════════
    # PROCESAMIENTO DE FRAME  (IA + overlay)
    # ══════════════════════════════════════════════════════════
    def _reglas(self):
        """geometria.Plazas para las zonas dibujadas; se rehace si cambian."""
        firma = tuple((z["name"], tuple(map(tuple, z["points"]))) for z in self.zonas)
        if getattr(self, "_firma_zonas", None) != firma:
            self._firma_zonas = firma
            self._plazas = {str(i): [tuple(p) for p in z["points"]] for i, z in enumerate(self.zonas)}
            self._nombres = {str(i): z["name"] for i, z in enumerate(self.zonas)}
            self._area_plaza = (sum(geometria.area(v) for v in self._plazas.values()) / len(self._plazas)) if self._plazas else None
            self._motor = geometria.Plazas(self._plazas)
        return self._motor

    # ── Configuración desde el panel ──────────────────────────
    def _bucle_config_nube(self):
        """Descarga las plazas marcadas en el panel al encender y cada CONFIG_SEG segundos."""
        anterior = None
        while True:
            try:
                cfg = self.nube.config()
                n = len(cfg.get("plazas", []))
                acceso = (cfg.get("camara") or {}).get("tipo") == "acceso"
                if cfg.get("actualizado") != anterior:
                    anterior = cfg.get("actualizado")
                    self.root.after(0, lambda n=n, acceso=acceso, cfg=cfg: self._log(
                        ("☁ Cámara de acceso: cuenta los autos que cruzan la línea marcada en el panel" if (cfg["camara"].get("linea"))
                         else "☁ Cámara de acceso sin línea: márcala en el panel (Cámaras → 🗺️ Mapear)") if acceso else
                        f"☁ {n} plazas marcadas en el panel para esta cámara" if n else
                        "☁ Esta cámara aún no tiene plazas marcadas en el panel (se usan las zonas locales)"))
                self._config_nube = cfg if (n or acceso) else None
            except Exception as e:
                print(f"[Nube] No se pudo leer la configuración de la cámara: {e}")
            time.sleep(CONFIG_SEG)

    def _usar_zonas_nube(self, alto, ancho):
        """Si el panel tiene plazas para esta cámara, reemplazan a las zonas locales.
        Si es una cámara de acceso, se arma el contador de la línea."""
        cfg = self._config_nube
        if not cfg:
            return
        firma = (cfg.get("actualizado"), ancho, alto)
        if firma != self._zonas_nube_de:
            self._zonas_nube_de = firma
            linea = geometria.linea_desde_config(cfg, ancho, alto)
            self._contador = geometria.ContadorLinea(linea[0], linea[1], ancho) if linea else None
            self.zonas = [] if (cfg.get("camara") or {}).get("tipo") == "acceso" else geometria.zonas_desde_config(cfg, ancho, alto)
            self.root.after(0, self._refresh_zone_list)

    def _contar(self, frame_bgr, boxes, nuevo=True, t=None):
        """Cámara de acceso: cuenta los cruces de la línea e informa entradas y salidas a la base."""
        if nuevo or getattr(self, "_info_contador_de", None) is not self._contador:
            e, s, info = self._contador.actualizar([b[:4] for b in boxes], t or time.time())
            self._info_contador, self._info_contador_de = info, self._contador
        else:
            e, s, info = 0, 0, self._info_contador
        self._pend_e = getattr(self, "_pend_e", 0) + e
        self._pend_s = getattr(self, "_pend_s", 0) + s
        if e or s:
            self.root.after(0, lambda e=e, s=s: self._log(f"🚦 {'+' + str(e) + ' entrada' if e else ''}{' ' if e and s else ''}{'-' + str(s) + ' salida' if s else ''}"))
        if (self._pend_e or self._pend_s) and time.time() - getattr(self, "_conteo_enviado", 0) >= 2:
            pe, ps = self._pend_e, self._pend_s
            self._pend_e = self._pend_s = 0
            self._conteo_enviado = time.time()
            def _enviar():
                try:
                    r = self.nube.llamar("reportar_conteo", {"entradas": pe, "salidas": ps})
                    self.root.after(0, lambda r=r: self._log(f"☁ Conteo del nivel: {r.get('ocupados')} de {r.get('total')}"))
                except Exception as ex:
                    self._pend_e += pe; self._pend_s += ps          # se reintenta en el próximo envío
                    print(f"[Nube] No se pudo enviar el conteo: {ex}")
            threading.Thread(target=_enviar, daemon=True).start()
        # Dibujo: la línea, la flecha hacia adentro y los totales
        c = self._contador
        a, b = tuple(map(int, c.a)), tuple(map(int, c.b))
        cv2.line(frame_bgr, a, b, (255, 167, 59), 3, cv2.LINE_AA)
        for aid, caja, lado in info:
            color = (122, 201, 0) if lado == 1 else (109, 77, 255) if lado == -1 else (200, 200, 200)
            cv2.rectangle(frame_bgr, caja[:2], caja[2:], color, 2)
        cv2.putText(frame_bgr, f"Entradas {c.entradas}   Salidas {c.salidas}", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
        return frame_bgr

    def _enviar_foto(self, frame_bgr):
        """Manda al panel una foto actual de la cámara (al partir y cada FOTO_SEG)."""
        if not self.nube or time.time() - self._foto_enviada < FOTO_SEG:
            return
        self._foto_enviada = time.time()
        img = frame_bgr
        if img.shape[1] > 1280:
            img = cv2.resize(img, (1280, round(img.shape[0] * 1280 / img.shape[1])))
        ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 82])
        if not ok:
            return
        datos = base64.b64encode(jpg.tobytes()).decode("ascii")
        def _subir():
            try:
                self.nube.subir_foto(datos, img.shape[1], img.shape[0])
                self.root.after(0, lambda: self._log("☁ Foto de la cámara enviada al panel"))
            except Exception as e:
                print(f"[Nube] No se pudo enviar la foto: {e}")
        threading.Thread(target=_subir, daemon=True).start()

    def _procesar_frame(self, frame_rgb):
        frame_bgr = cv2.cvtColor(frame_rgb, cv2.COLOR_RGB2BGR)
        self._usar_zonas_nube(*frame_bgr.shape[:2])
        self._enviar_foto(frame_bgr)
        # La IA corre en su propio hilo (_bucle_deteccion); aquí se usa su último resultado
        n_det, boxes, t_det = getattr(self, "_det", (0, [], time.time()))
        nuevo = n_det != getattr(self, "_det_usada", 0)
        self._det_usada = n_det
        if getattr(self, "_contador", None):
            return cv2.cvtColor(self._contar(frame_bgr, boxes, nuevo, t_det), cv2.COLOR_BGR2RGB)
        motor_antes = getattr(self, "_motor", None)
        reglas = self._reglas()
        if reglas is not motor_antes:
            self._info_reglas = []          # zonas nuevas: se parte de cero

        # Solo cuentan los autos con las ruedas en una plaza y quietos (los que circulan no).
        # Las reglas avanzan solo con cada análisis nuevo, con la hora en que se tomó el cuadro.
        if nuevo:
            _, _, self._info_reglas = reglas.actualizar([b[:4] for b in boxes], t_det)
        estado, info = dict(reglas.estado), getattr(self, "_info_reglas", [])
        ocupado = {id(z): estado.get(str(i)) == "ocupada" for i, z in enumerate(self.zonas)}

        # Enviar a la app los cambios
        self._informar_app(ocupado)

        # Sincronizar con BD periódicamente
        now = time.time()
        if now - self.last_sync >= SYNC_INTERVAL:
            self.last_sync = now
            self._sync_bd(ocupado)

        # ── Plazas libres, cajas 3D de los estacionados y autos que no cuentan ──
        frame_rgb = cv2.cvtColor(dibujar(frame_bgr, self._plazas, estado, info, self._nombres), cv2.COLOR_BGR2RGB)

        # ── Puntos del polígono en edición ────────────────────
        if self.drawing and self.cur_points:
            for pt in self.cur_points:
                cv2.circle(frame_rgb, pt, 5, (0, 200, 255), -1)
            if len(self.cur_points) >= 2:
                cv2.polylines(frame_rgb,
                              [np.array(self.cur_points)], False,
                              (0, 200, 255), 2)

        # ── Actualizar contador IA ────────────────────────────
        n_occ = sum(ocupado.values())
        self.root.after(0, lambda: self.stat_vars["ia_detec"].set(
            f"{n_occ} / {len(self.zonas)}"))

        return frame_rgb

    @staticmethod
    def codigo_plaza(nombre):
        """'A-01' → 'A1' (mismo formato que el plano de Parkium)."""
        m = re.match(r"^\s*([A-Za-z]+)\s*-?\s*0*(\d+)\s*$", str(nombre))
        return f"{m.group(1).upper()}{int(m.group(2))}" if m else str(nombre).strip().upper()

    def _informar_app(self, ocupado):
        now = time.time()
        for z in self.zonas:
            # Plazas del panel: se informan con su id (no depende del nivel de la cámara)
            codigo = z.get("plaza_id") or self.codigo_plaza(z.get("plaza") or z["name"])
            visto = "ocupada" if ocupado.get(id(z), False) else "libre"
            conf, cand, desde = self._estable.get(codigo, (None, visto, now))
            if visto != cand:
                cand, desde = visto, now
            if conf != cand and now - desde >= ESTABLE_SEG:
                conf = cand
            self._estable[codigo] = (conf, cand, desde)
        if now - self._ultimo_envio < REPORTE_SEG:
            return
        self._ultimo_envio = now
        estados = {c: v[0] for c, v in self._estable.items() if v[0] is not None}
        cambios = self.puente.reportar(estados, zonas=len(self.zonas))
        for c in cambios:
            self.root.after(0, lambda c=c: self._log(f"📡 {c['plaza']} → {c['estado']}"))

    def _mostrar_frame(self, frame_rgb):
        cw = self.canvas.winfo_width()
        ch = self.canvas.winfo_height()
        if cw < 4 or ch < 4:
            return
        h, w = frame_rgb.shape[:2]
        scale = min(cw / w, ch / h)
        nw, nh = int(w * scale), int(h * scale)
        img = ImageTk.PhotoImage(
            Image.fromarray(cv2.resize(frame_rgb, (nw, nh))))
        x0 = (cw - nw) // 2
        y0 = (ch - nh) // 2
        self.canvas.delete("all")
        self.canvas.create_image(x0, y0, anchor="nw", image=img)
        self.canvas._img = img          # evitar que el GC destruya la imagen
        self._canvas_off = (x0, y0, scale)

    # ══════════════════════════════════════════════════════════
    # DIBUJO DE ZONAS
    # ══════════════════════════════════════════════════════════
    def _toggle_draw(self):
        self.drawing = not self.drawing
        self.cur_points.clear()
        if self.drawing:
            self.btn_draw.config(text="✕ Cancelar dibujo", fg=C_RED)
            self.lbl_hint.config(
                text="Clic izq = agregar punto  |  Clic der = cancelar  |  ✓ = confirmar")
        else:
            self.btn_draw.config(text="✏ Definir zonas", fg=C_ACCENT)
            self.lbl_hint.config(text="")

    def _on_click(self, event):
        if not self.drawing:
            return
        pt = self._canvas_a_frame(event.x, event.y)
        if pt:
            self.cur_points.append(pt)

    def _on_rclick(self, event):
        if self.drawing:
            self.cur_points.clear()
            self._log("Dibujo cancelado")

    def _canvas_a_frame(self, cx, cy):
        x0, y0, scale = self._canvas_off
        return (int((cx - x0) / scale), int((cy - y0) / scale))

    def _confirm_zone(self):
        if len(self.cur_points) < 3:
            messagebox.showwarning("Zona incompleta", "Necesitas al menos 3 puntos.")
            return
        name = (simpledialog.askstring(
            "Plaza del plano", f"Código de la plaza en el plano de Parkium ({self.centro} · {self.nivel}), ej: A4:",
            parent=self.root) or f"Z-{len(self.zonas)+1}")
        name = self.codigo_plaza(name)
        cam_id = self.camaras[self.cam_idx]["id"] if self.camaras else 0
        self.zonas.append({"name": name, "plaza": name, "points": list(self.cur_points),
                           "camara_id": cam_id, "db_id": None})
        self.cur_points.clear()
        self._refresh_zone_list()
        self._log(f"✅ Zona '{name}' creada")

    def _delete_last(self):
        if self.zonas:
            z = self.zonas.pop()
            self._refresh_zone_list()
            self._log(f"🗑 '{z['name']}' eliminada")

    def _refresh_zone_list(self):
        self.zone_list.delete(0, "end")
        for i, z in enumerate(self.zonas):
            self.zone_list.insert("end", f"[{i+1}] {z['name']}")

    # ══════════════════════════════════════════════════════════
    # GUARDAR / CARGAR ZONAS
    # ══════════════════════════════════════════════════════════
    def _save_zones(self):
        cam_key = str(self.camaras[self.cam_idx]["id"]) if self.camaras else "0"
        existing = {}
        if os.path.exists(ZONES_FILE):
            try:
                with open(ZONES_FILE) as f:
                    existing = json.load(f)
            except:
                pass
        existing[cam_key] = self.zonas
        with open(ZONES_FILE, "w") as f:
            json.dump(existing, f, indent=2)
        self._log(f"💾 {len(self.zonas)} zonas guardadas")

    def _load_zones(self):
        self._load_zones_for_cam()

    def _load_zones_for_cam(self):
        if not self.camaras:
            return
        cam_id  = self.camaras[self.cam_idx]["id"]
        cam_key = str(cam_id)

        # Primero intentar desde BD
        db_zonas = self.db.get_zonas(cam_id)
        if db_zonas:
            self.zonas = [{"name": z["nombre"], "points": z["poligono"],
                           "camara_id": cam_id, "db_id": z["id"]}
                          for z in db_zonas]
            self._log(f"📂 {len(self.zonas)} zonas desde BD")
        elif os.path.exists(ZONES_FILE):
            try:
                with open(ZONES_FILE) as f:
                    data = json.load(f)
                self.zonas = data.get(cam_key, [])
                if self.zonas:
                    self._log(f"📂 {len(self.zonas)} zonas desde archivo local")
            except:
                self.zonas = []
        else:
            self.zonas = []

        self._refresh_zone_list()

    # ══════════════════════════════════════════════════════════
    # SINCRONIZACIÓN CON BD
    # ══════════════════════════════════════════════════════════
    def _sync_bd(self, ocupado_dict):
        def _run():
            for z in self.zonas:
                if z.get("db_id") is None:
                    continue
                estado = "ocupado" if ocupado_dict.get(id(z), False) else "libre"
                self.db.registrar_ocupacion(z["db_id"], z["camara_id"], estado, 0.90)
        threading.Thread(target=_run, daemon=True).start()

    # ══════════════════════════════════════════════════════════
    # ESTADÍSTICAS
    # ══════════════════════════════════════════════════════════
    def _refresh_stats(self):
        def _fetch():
            s = self.db.get_stats()
            self.root.after(0, lambda: [
                self.stat_vars["total"].set(str(s.get("total_spots", "–"))),
                self.stat_vars["disponibles"].set(str(s.get("disponibles", "–"))),
                self.stat_vars["ocupados"].set(str(s.get("ocupados", "–"))),
            ])
        threading.Thread(target=_fetch, daemon=True).start()

    # ══════════════════════════════════════════════════════════
    # LOG
    # ══════════════════════════════════════════════════════════
    def _log(self, msg):
        ts = datetime.now().strftime("%H:%M:%S")
        self.log_box.configure(state="normal")
        self.log_box.insert("end", f"[{ts}] {msg}\n")
        self.log_box.see("end")
        self.log_box.configure(state="disabled")

    # ══════════════════════════════════════════════════════════
    # CIERRE
    # ══════════════════════════════════════════════════════════
    def on_close(self):
        self.running = False
        if self.cap:
            self.cap.release()
        self.puente.detener()
        self.db.close()
        self.root.destroy()


# ─────────────────────────────────────────────────────────────
# ENTRY POINT
# ─────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(description="ParkiumVision – Detector de estacionamiento en tiempo real")
    parser.add_argument("--cam", type=int, default=None,
                        help="Índice de webcam con la que iniciar (0, 1, 2…)")
    parser.add_argument("--video", default=None, help="Archivo de video para probar sin cámara")
    parser.add_argument("--rtsp", default=None, help="URL RTSP de una cámara IP o del NVR del recinto")
    parser.add_argument("--centro", default="mall-curico",
                        help="Recinto en Parkium (mall-curico, plaza-maule, utalca, portal-centro, lider-curico, sodimac-curico, plaza-linares)")
    parser.add_argument("--nivel", default="N1", help="Nivel que cubre la cámara (N1, N2, N3, Central, Superficie)")
    parser.add_argument("--modelo", default=MODEL_NAME,
                        help="Modelo YOLO (yolov8s.pt es el validado; yolov8n.pt es más rápido)")
    parser.add_argument("--imgsz", type=int, default=IMGSZ,
                        help="Tamaño de análisis en píxeles (1280 validado; 640 para computadores lentos)")
    parser.add_argument("--zonas", default=ZONES_FILE,
                        help="Archivo con las plazas dibujadas (por defecto parkium_zones.json)")
    args = parser.parse_args()
    globals().update(MODEL_NAME=args.modelo, IMGSZ=args.imgsz, ZONES_FILE=args.zonas)

    initial_source = args.video or args.rtsp or args.cam

    root = tk.Tk()

    # Estilo oscuro para el Combobox
    style = ttk.Style(root)
    style.theme_use("clam")
    style.configure("TCombobox",
                    fieldbackground=C_PANEL, background=C_PANEL,
                    foreground=C_TEXT, arrowcolor=C_ACCENT,
                    bordercolor=C_BORDER, selectbackground=C_BORDER,
                    selectforeground=C_TEXT)
    style.map("TCombobox",
              fieldbackground=[("readonly", C_PANEL)],
              selectbackground=[("readonly", C_BORDER)])

    app = ParkiumApp(root, initial_source=initial_source, centro=args.centro, nivel=args.nivel)
    root.protocol("WM_DELETE_WINDOW", app.on_close)
    root.mainloop()


if __name__ == "__main__":
    main()
