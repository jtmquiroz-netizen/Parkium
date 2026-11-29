"""
PARKIUM · dibujo.py
Dibuja sobre la imagen de la cámara (en BGR, como OpenCV):
  · plaza libre: contorno verde con su número
  · auto estacionado: caja 3D naranja con sus 8 vértices (las aristas ocultas, punteadas)
  · auto que no cuenta: rectángulo gris punteado con el motivo (en tránsito, verificando…)
Lo usan el detector en vivo (parkium.py) y la prueba con fotos (prueba_cajas.py).
"""
import cv2
import numpy as np

import geometria as g

NARANJA, VERDE, GRIS, ROJO = (48, 90, 216), (117, 158, 29), (150, 150, 150), (60, 60, 230)


def linea_punteada(img, a, b, color, grosor=1, paso=8):
    a, b = np.array(a, float), np.array(b, float)
    largo = max(1.0, np.linalg.norm(b - a))
    for s in np.arange(0, largo, paso * 2):
        p = a + (b - a) * s / largo
        q = a + (b - a) * min(s + paso, largo) / largo
        cv2.line(img, tuple(map(int, p)), tuple(map(int, q)), color, grosor, cv2.LINE_AA)


def dibujar(img, plazas, estado, info, nombres=None):
    """nombres: cómo mostrar cada plaza (por defecto, su clave)."""
    nombres = nombres or {}
    out = img.copy()
    capa = img.copy()
    alto_img, ancho_img = img.shape[:2]
    # Plazas libres: contorno verde
    for n, poly in plazas.items():
        if estado[n] == "libre":
            pts = np.array(poly, np.int32)
            cv2.fillPoly(capa, [pts], VERDE)
    out = cv2.addWeighted(capa, 0.18, out, 0.82, 0)
    for n, poly in plazas.items():
        if estado[n] == "libre":
            pts = np.array(poly, np.int32)
            cv2.polylines(out, [pts], True, VERDE, 2, cv2.LINE_AA)
            cx, cy = np.mean(poly, axis=0).astype(int)
            cv2.putText(out, str(nombres.get(n, n)), (cx - 9, cy), cv2.FONT_HERSHEY_SIMPLEX, 0.5, VERDE, 2, cv2.LINE_AA)
    # Autos
    for a in info:
        x1, y1, x2, y2 = a["caja"]
        if a["plaza"] and estado.get(a["plaza"]) == "ocupada":
            base, techo = g.caja_3d(a["caja"], plazas[a["plaza"]])
            v = base + techo
            caras = [techo, [base[3], base[2], techo[2], techo[3]]]
            relleno = out.copy()
            for cara in caras:
                cv2.fillPoly(relleno, [np.array(cara, np.int32)], NARANJA)
            out = cv2.addWeighted(relleno, 0.22, out, 0.78, 0)
            for i, j, oculta in g.aristas_3d(base, ancho_img / 2):
                p, q = tuple(map(int, v[i])), tuple(map(int, v[j]))
                if oculta:
                    linea_punteada(out, p, q, NARANJA, 1, 5)
                else:
                    cv2.line(out, p, q, NARANJA, 2, cv2.LINE_AA)
            for p in v:
                cv2.circle(out, tuple(map(int, p)), 4, ROJO, -1, cv2.LINE_AA)
            nombre = str(nombres.get(a["plaza"], a["plaza"]))
            tx = int((x1 + x2) / 2) - 9 * len(nombre) // 2
            ty = int(min(p[1] for p in techo)) - 8
            cv2.putText(out, nombre, (tx, max(14, ty)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, NARANJA, 2, cv2.LINE_AA)
        else:
            if not a["plaza"] and a["quieto"] is not False:
                continue            # quieto fuera de las plazas marcadas (otra zona del recinto): no se marca
            motivo = ("en transito" if not a["plaza"] else "verificando" if a["quieto"] is None
                      else "moviendose" if not a["quieto"] else "esperando")
            for (p, q) in [((x1, y1), (x2, y1)), ((x2, y1), (x2, y2)), ((x2, y2), (x1, y2)), ((x1, y2), (x1, y1))]:
                linea_punteada(out, p, q, GRIS, 1, 6)
            cv2.putText(out, motivo, (x1, max(12, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.45, GRIS, 1, cv2.LINE_AA)
    return out
