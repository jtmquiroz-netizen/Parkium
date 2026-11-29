"""
PARKIUM · prueba_cajas.py
Prueba de la caja 3D y de la regla "solo autos estacionados" sobre una foto real.

  python prueba_cajas.py foto.jpg plazas.json salida/ [--transito]

  · plazas.json: {"52": [[x, y], [x, y], [x, y], [x, y]], ...} en píxeles de la foto
  · --transito: además pega una copia de un auto en el pasillo y lo hace avanzar
    cuadro a cuadro, para comprobar que un auto que circula no ocupa ninguna plaza.

Corre el modelo YOLO en cada cuadro, aplica geometria.Plazas (contacto con la plaza,
quieto, tiempo) y dibuja:
  · caja 3D naranja con sus 8 vértices: auto estacionado
  · rectángulo gris punteado "en tránsito": auto que el modelo ve pero no cuenta
  · contorno verde: plaza libre
Guarda los cuadros en salida/ y un resumen de cada plaza.
"""
import json
import os
import sys

import cv2
import numpy as np
from ultralytics import YOLO

import geometria as g
from dibujo import dibujar

VEHICULOS = {2: "auto", 3: "moto", 5: "bus", 7: "camioneta"}


def detectar(modelo, img, area_plaza, conf=0.25):
    """Cualquier objeto con tamaño y forma de auto (ver geometria.parece_auto), se llame como se llame."""
    r = modelo(img, verbose=False, imgsz=1280)[0]
    cajas = [tuple(map(int, b.xyxy[0])) for b in r.boxes
             if float(b.conf[0]) >= conf and g.parece_auto(tuple(map(int, b.xyxy[0])), area_plaza, int(b.cls[0]) in VEHICULOS)]
    # El mismo auto puede venir dos veces (como "auto" y como "camión"): se deja una
    unicas = []
    for c in cajas:
        if all(g.iou(c, u) < 0.6 for u in unicas):
            unicas.append(c)
    return unicas


def pegar_auto(img, recorte, x, y):
    """Pega una copia de un auto (recorte) con la esquina de arriba-izquierda en (x, y)."""
    out = img.copy()
    h, w = recorte.shape[:2]
    H, W = out.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 > x0 and y1 > y0:
        out[y0:y1, x0:x1] = recorte[y0 - y:y1 - y, x0 - x:x1 - x]
    return out


def main():
    foto, archivo_plazas, carpeta = sys.argv[1:4]
    transito = "--transito" in sys.argv
    os.makedirs(carpeta, exist_ok=True)
    img = cv2.imread(foto)
    plazas = {k: [tuple(p) for p in v] for k, v in json.load(open(archivo_plazas, encoding="utf-8")).items()}
    modelo = YOLO("yolov8s.pt")
    p = g.Plazas(plazas)
    area_plaza = sum(g.area(v) for v in plazas.values()) / len(plazas)

    cajas = detectar(modelo, img, area_plaza)
    print(f"El modelo ve {len(cajas)} vehículos en la foto")
    recorte = None
    if transito:
        # El auto que se copia al pasillo: el más chico de los que están en una plaza, girado 90° (va de lado por el pasillo)
        en_plaza = [c for c in cajas if g.plaza_de(c, plazas)]
        x1, y1, x2, y2 = min(en_plaza, key=lambda c: (c[2] - c[0]) * (c[3] - c[1]))
        recorte = cv2.rotate(img[y1:y2, x1:x2].copy(), cv2.ROTATE_90_CLOCKWISE)

    fps, segundos = 2, 14
    resumen = []
    for k in range(fps * segundos):
        t = k / fps
        cuadro = img
        if recorte is not None:
            # Cruza el pasillo de izquierda a derecha durante toda la prueba
            ancho = img.shape[1]
            x = int(-recorte.shape[1] + (ancho + recorte.shape[1]) * k / (fps * segundos - 1))
            cuadro = pegar_auto(img, recorte, x, TRANSITO_Y)
        cajas = detectar(modelo, cuadro, area_plaza)
        estado, cambios, info = p.actualizar(cajas, t)
        for n, e in cambios.items():
            resumen.append(f"t={t:4.1f}s  plaza {n} → {e}")
        out = dibujar(cuadro, plazas, estado, info)
        cv2.putText(out, f"t = {t:4.1f} s", (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        cv2.imwrite(os.path.join(carpeta, f"cuadro_{k:03d}.jpg"), out)
        transitando = [a for a in info if not a["estacionado"]]
        print(f"t={t:4.1f}s  vehículos={len(info)}  estacionados={sum(a['estacionado'] for a in info)}  "
              f"sin contar={len(transitando)}  ocupadas={sum(v == 'ocupada' for v in estado.values())}/{len(estado)}")
    print("\nCambios de estado:")
    print("\n".join(resumen) or "  (ninguno)")
    print("\nEstado final:", json.dumps(estado, ensure_ascii=False))


TRANSITO_Y = int(os.environ.get("TRANSITO_Y", "630"))

if __name__ == "__main__":
    main()
