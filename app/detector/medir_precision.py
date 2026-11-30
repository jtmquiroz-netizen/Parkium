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
     python medir_precision.py resultado <carpeta> [--hora-local 9] [--plazas-solo A1,A2]
   Acierto total, por plaza y de día / de noche, y la lista de errores para revisarlos.
   De noche = entre las 19:00 y las 07:00 en la hora de la cámara (--hora-local = diferencia
   con UTC; Chile -3, Japón 9). Sin --hora-local se usa el brillo de la foto.

4) REVISAR CON LAS REGLAS ACTUALES y PRUEBA DE ESTRÉS (noche y lluvia simuladas):
     python medir_precision.py estres <plazas.json> <carpeta>
   Vuelve a pasar la IA por las fotos anotadas (NNN_limpia.jpg) con el detector de hoy, y por
   las mismas fotos oscurecidas y con lluvia, para ver cuánto aguanta sin esperar a que llueva.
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
        v = verdad[f["foto"]]
        # Lista de ocupadas, o {"ocupadas": [...], "dudosas": [...]} (las dudosas no se cuentan)
        ocupadas = set(v["ocupadas"] if isinstance(v, dict) else v)
        dudosas = set(v.get("dudosas", [])) if isinstance(v, dict) else set()
        if a.hora_local is None:
            momento = "noche" if f["brillo"] < a.umbral_noche else "dia"
        else:
            hora = (datetime.fromisoformat(f["utc"]).hour + a.hora_local) % 24
            momento = "noche" if hora >= 19 or hora < 7 else "dia"
        for plaza, ia in f["ia"].items():
            if plaza in dudosas or (a.plazas_solo and plaza not in a.plazas_solo):
                continue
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


def estres(a):
    """La IA (una foto, sin las reglas de tiempo) sobre las fotos anotadas, tal cual y alteradas."""
    import numpy as np
    import parkium as P
    P.MODEL_NAME = os.path.join(AQUI, a.modelo)
    det = P.Detector()
    plazas_n = json.load(open(a.plazas, encoding="utf-8"))
    verdad = json.load(open(os.path.join(a.carpeta, "verdad.json"), encoding="utf-8"))

    def oscura(im, f, rng):
        return np.clip(im * f + rng.normal(0, 6, im.shape), 0, 255).astype(np.uint8)

    def lluvia(im, rng):
        im = cv2.GaussianBlur(oscura(im, 0.6, rng), (5, 5), 0)
        gotas = np.zeros(im.shape[:2], np.uint8)
        for _ in range(600):
            x, y = int(rng.integers(0, im.shape[1])), int(rng.integers(0, im.shape[0]))
            cv2.line(gotas, (x, y), (x + 4, y + 18), 255, 1)
        return np.clip(im.astype(int) + (cv2.GaussianBlur(gotas, (3, 3), 0)[..., None] * 0.35).astype(int), 0, 255).astype(np.uint8)

    casos = [("tal cual", lambda im, r: im, False),
             ("oscura ×0,5", lambda im, r: oscura(im, 0.5, r), True),
             ("oscura ×0,3", lambda im, r: oscura(im, 0.3, r), True),
             ("oscura ×0,18", lambda im, r: oscura(im, 0.18, r), True),
             ("lluvia", lluvia, True)]
    resumen = {}
    for nombre, alterar, solo_con_autos in casos:
        ok = tot = fn = fp = 0
        for n, v in sorted(verdad.items()):
            ocupadas = set(v["ocupadas"] if isinstance(v, dict) else v)
            dudosas = set(v.get("dudosas", [])) if isinstance(v, dict) else set()
            if solo_con_autos and not ocupadas:
                continue                          # oscurecer una foto vacía no prueba nada
            im = cv2.imread(os.path.join(a.carpeta, n + "_limpia.jpg"))
            if im is None:
                continue
            im = alterar(im, np.random.default_rng(int(n)))
            alto, ancho = im.shape[:2]
            plazas = {k: [(round(x * ancho), round(y * alto)) for x, y in v] for k, v in plazas_n.items()}
            area = sum(g.area(v) for v in plazas.values()) / len(plazas)
            vistas = {g.plaza_de(b[:4], plazas) for b in det.detectar(im, area)}
            for k in plazas:
                if k in dudosas:
                    continue
                real, ia = k in ocupadas, k in vistas
                ok += real == ia; tot += 1; fn += real and not ia; fp += ia and not real
        resumen[nombre] = {"bien": ok, "total": tot, "no_vistos": fn, "falsas_ocupadas": fp}
        print(f"  {nombre:13s} {100 * ok / max(tot, 1):5.1f} % ({ok}/{tot}) · no vistos {fn} · falsas ocupadas {fp}", flush=True)
    json.dump(resumen, open(os.path.join(a.carpeta, "estres.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Mide el acierto del detector en una cámara real")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("registrar"); r.add_argument("link"); r.add_argument("plazas"); r.add_argument("carpeta")
    r.add_argument("--cada", type=float, default=10); r.add_argument("--horas", type=float, default=14)
    r.add_argument("--modelo", default="yolov8s.pt")
    s = sub.add_parser("resultado"); s.add_argument("carpeta"); s.add_argument("--umbral-noche", type=float, default=60)
    s.add_argument("--hora-local", type=float, default=None)
    s.add_argument("--plazas-solo", type=lambda t: set(t.split(",")), default=None, help="ej. A1,A2: cuenta solo esas plazas")
    e = sub.add_parser("estres"); e.add_argument("plazas"); e.add_argument("carpeta"); e.add_argument("--modelo", default="yolov8s.pt")
    a = ap.parse_args()
    {"registrar": registrar, "resultado": resultado, "estres": estres}[a.cmd](a)
