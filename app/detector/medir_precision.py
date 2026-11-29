"""
Parkium · medir_precision.py
============================
Mide qué tan bien acierta el detector, plaza por plaza, en una cámara real.

1) REGISTRAR (deja corriendo horas, de día y de noche):
     python medir_precision.py registrar <link> <plazas.json> <carpeta> [--cada 10] [--horas 14]
   Cada --cada minutos toma ~8 s de video, aplica las mismas reglas que el detector
   (auto quieto dentro de la plaza) y guarda:
     · la foto con las plazas dibujadas (NNN.jpg) y la foto limpia (NNN_limpia.jpg)
     · lo que dijo la IA de cada plaza, la hora y el brillo de la imagen (registro.jsonl)

2) ANOTAR la verdad: en <carpeta>/verdad.json, para cada foto, qué plazas tienen auto
   (mirando NNN_limpia.jpg). Ej: {"001": ["A2", "A3"], "002": ["A2"]}

3) RESULTADO:
     python medir_precision.py resultado <carpeta>
   Acierto total, por plaza y de día / de noche, y la lista de errores para revisarlos.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone

import cv2

import geometria as g
from dibujo import dibujar

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)


def registrar(a):
    import parkium as P
    from servicio import resolver_fuente, ANCHO_MIN
    P.MODEL_NAME, P.IMGSZ = os.path.join(AQUI, a.modelo), 1280
    det = P.Detector()
    plazas_n = json.load(open(a.plazas, encoding="utf-8"))
    os.makedirs(a.carpeta, exist_ok=True)
    reg = os.path.join(a.carpeta, "registro.jsonl")
    n = sum(1 for _ in open(reg, encoding="utf-8")) if os.path.exists(reg) else 0
    fin = time.time() + a.horas * 3600
    while time.time() < fin:
        t0 = time.time()
        try:
            src, _ = resolver_fuente(a.link)
            cap = cv2.VideoCapture(src)
            cuadros = []
            while len(cuadros) < 8 and time.time() - t0 < 60:      # ~8 cuadros a lo largo de ~8 s
                ok, c = cap.read()
                if not ok:
                    break
                if int(cap.get(cv2.CAP_PROP_POS_FRAMES)) % 30 == 0:
                    if c.shape[1] < ANCHO_MIN:
                        c = cv2.resize(c, (ANCHO_MIN, round(c.shape[0] * ANCHO_MIN / c.shape[1])), interpolation=cv2.INTER_CUBIC)
                    cuadros.append(c)
            cap.release()
            if not cuadros:
                raise RuntimeError("no llegó video")
            alto, ancho = cuadros[0].shape[:2]
            plazas = {k: [(round(x * ancho), round(y * alto)) for x, y in v] for k, v in plazas_n.items()}
            area = sum(g.area(v) for v in plazas.values()) / len(plazas)
            motor = g.Plazas(plazas)
            # Las mismas reglas del detector, con el tiempo "estirado" para que alcancen a decidir
            for i, c in enumerate(cuadros):
                estado, _, info = motor.actualizar([b[:4] for b in det.detectar(c, area)], i * 2.0)
            n += 1
            nombre = f"{n:03d}"
            cv2.imwrite(os.path.join(a.carpeta, nombre + "_limpia.jpg"), cuadros[-1])
            cv2.imwrite(os.path.join(a.carpeta, nombre + ".jpg"), dibujar(cuadros[-1], plazas, estado, info))
            gris = cv2.cvtColor(cuadros[-1], cv2.COLOR_BGR2GRAY)
            fila = {"foto": nombre, "utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "brillo": round(float(gris.mean()), 1), "ia": estado}
            with open(reg, "a", encoding="utf-8") as f:
                f.write(json.dumps(fila, ensure_ascii=False) + "\n")
            print(f"[{datetime.now():%H:%M}] foto {nombre} · brillo {fila['brillo']} · "
                  + " ".join(f"{k}{'X' if v == 'ocupada' else '.'}" for k, v in estado.items()), flush=True)
        except Exception as e:
            print(f"[{datetime.now():%H:%M}] sin foto: {e}", flush=True)
        time.sleep(max(5, a.cada * 60 - (time.time() - t0)))


def resultado(a):
    filas = [json.loads(l) for l in open(os.path.join(a.carpeta, "registro.jsonl"), encoding="utf-8")]
    verdad = json.load(open(os.path.join(a.carpeta, "verdad.json"), encoding="utf-8"))
    tot = {"todo": [0, 0], "dia": [0, 0], "noche": [0, 0]}
    por_plaza, errores = {}, []
    tp = fp = fn = 0
    for f in filas:
        if f["foto"] not in verdad:
            continue
        ocupadas = set(verdad[f["foto"]])
        momento = "noche" if f["brillo"] < a.umbral_noche else "dia"
        for plaza, ia in f["ia"].items():
            real = plaza in ocupadas
            ok = (ia == "ocupada") == real
            for k in ("todo", momento):
                tot[k][0] += ok; tot[k][1] += 1
            pp = por_plaza.setdefault(plaza, [0, 0]); pp[0] += ok; pp[1] += 1
            tp += real and ia == "ocupada"; fp += (not real) and ia == "ocupada"; fn += real and ia != "ocupada"
            if not ok:
                errores.append(f"{f['foto']} {plaza}: IA dijo {ia}, era {'ocupada' if real else 'libre'} ({momento})")
    pct = lambda x: f"{100 * x[0] / x[1]:.1f} % ({x[0]}/{x[1]})" if x[1] else "sin datos"
    print(f"Acierto por plaza: {pct(tot['todo'])}")
    print(f"  de día:   {pct(tot['dia'])}")
    print(f"  de noche: {pct(tot['noche'])}")
    print(f"  autos no vistos (plaza ocupada que dijo libre): {fn} · falsas ocupadas: {fp}")
    for p, x in sorted(por_plaza.items()):
        print(f"  {p}: {pct(x)}")
    if errores:
        print("\nErrores:\n  " + "\n  ".join(errores))
    json.dump({"total": tot, "por_plaza": por_plaza, "no_vistos": fn, "falsas_ocupadas": fp, "errores": errores},
              open(os.path.join(a.carpeta, "resultado.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Mide el acierto del detector en una cámara real")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("registrar"); r.add_argument("link"); r.add_argument("plazas"); r.add_argument("carpeta")
    r.add_argument("--cada", type=float, default=10); r.add_argument("--horas", type=float, default=14)
    r.add_argument("--modelo", default="yolov8s.pt")
    s = sub.add_parser("resultado"); s.add_argument("carpeta"); s.add_argument("--umbral-noche", type=float, default=60)
    a = ap.parse_args()
    registrar(a) if a.cmd == "registrar" else resultado(a)
