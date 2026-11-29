"""
PARKIUM · prueba_video.py
Corre las reglas de geometria.py y la caja 3D sobre un video real de una cámara de estacionamiento.

  python prueba_video.py video.webm plazas.json salida/ [--desde 0] [--hasta 150] [--fps 2] [--ancho 960]

  · plazas.json: polígonos de las plazas en píxeles del cuadro ya achicado a --ancho
  · procesa --fps cuadros por segundo de video (el tiempo de las reglas es el del video)
  · guarda salida/resultado.mp4 (4 veces más rápido), algunos cuadros sueltos y un resumen:
    cada cambio de plaza y qué pasó con los autos que se movieron (¿alguno ocupó una plaza?)
"""
import argparse
import json
import os
import time

import cv2
from ultralytics import YOLO

import geometria as g
from dibujo import dibujar
from prueba_cajas import detectar


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video"); ap.add_argument("plazas"); ap.add_argument("salida")
    ap.add_argument("--desde", type=float, default=0); ap.add_argument("--hasta", type=float, default=150)
    ap.add_argument("--fps", type=float, default=2); ap.add_argument("--ancho", type=int, default=960)
    ap.add_argument("--modelo", default="yolov8s.pt")
    a = ap.parse_args()
    os.makedirs(a.salida, exist_ok=True)

    plazas = {k: [tuple(p) for p in v] for k, v in json.load(open(a.plazas, encoding="utf-8")).items()}
    area_plaza = sum(g.area(v) for v in plazas.values()) / len(plazas)
    modelo = YOLO(a.modelo)
    reglas = g.Plazas(plazas)
    cap = cv2.VideoCapture(a.video)

    escritor = None
    cambios_log, recorridos = [], {}          # recorridos: id → posiciones (para saber cuánto se movió cada auto)
    usados_por = {}                           # id → plazas en que quedó estacionado
    t0, n = time.time(), 0
    t = a.desde
    while t <= a.hasta:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, cuadro = cap.read()
        if not ok:
            break
        alto = int(cuadro.shape[0] * a.ancho / cuadro.shape[1])
        cuadro = cv2.resize(cuadro, (a.ancho, alto))
        cajas = detectar(modelo, cuadro, area_plaza)
        estado, cambios, info = reglas.actualizar(cajas, t)
        for p, e in cambios.items():
            cambios_log.append((t, p, e))
            print(f"  t={t:6.1f}s  plaza {p} → {e}", flush=True)
        for x in info:
            c = x["caja"]
            recorridos.setdefault(x["id"], []).append((t, (c[0] + c[2]) / 2, c[3], x["plaza"]))
            if x["estacionado"]:
                usados_por.setdefault(x["id"], set()).add(x["plaza"])
        out = dibujar(cuadro, plazas, estado, info)
        libres = sum(v == "libre" for v in estado.values())
        cv2.putText(out, f"t = {t:5.1f} s   libres {libres}/{len(estado)}", (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 2, cv2.LINE_AA)
        if escritor is None:
            for codec in ("avc1", "mp4v"):
                escritor = cv2.VideoWriter(os.path.join(a.salida, "resultado.mp4"), cv2.VideoWriter_fourcc(*codec), a.fps * 4, (out.shape[1], out.shape[0]))
                if escritor.isOpened():
                    break
        escritor.write(out)
        if n % 20 == 0:
            cv2.imwrite(os.path.join(a.salida, f"cuadro_{int(t):04d}s.jpg"), out)
        n += 1
        t = round(t + 1 / a.fps, 3)
    escritor and escritor.release()

    # ── Resumen ──
    print(f"\n{n} cuadros en {time.time() - t0:.0f} s ({n / max(1e-6, time.time() - t0):.1f} cuadros/s)")
    movidos = []
    for aid, pos in recorridos.items():
        if len(pos) < 2:
            continue
        dx = max(p[1] for p in pos) - min(p[1] for p in pos)
        dy = max(p[2] for p in pos) - min(p[2] for p in pos)
        if max(dx, dy) > 40:                         # se movió de verdad (más de ~media plaza)
            movidos.append((aid, pos[0][0], pos[-1][0], round(max(dx, dy)), sorted(usados_por.get(aid, []))))
    print(f"\nVehículos que se movieron por la imagen: {len(movidos)}")
    for aid, ini, fin, dist, plazas_usadas in movidos:
        print(f"  auto #{aid}: visto de {ini:.1f}s a {fin:.1f}s, recorrió {dist} px, "
              + (f"QUEDÓ ESTACIONADO en {plazas_usadas}" if plazas_usadas else "nunca ocupó una plaza"))
    print("\nEstado final:", json.dumps(reglas.estado, ensure_ascii=False))
    json.dump({"cambios": cambios_log, "movidos": movidos, "final": reglas.estado}, open(os.path.join(a.salida, "resumen.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
