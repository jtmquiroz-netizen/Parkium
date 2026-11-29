"""
PARKIUM · geometria.py
Decide qué autos están ESTACIONADOS y dibuja su caja 3D.

Reglas (para no contar autos que circulan por los pasillos):
  1. Contacto con la plaza: se mira la franja de abajo del auto (donde las ruedas
     tocan el suelo). Cuenta solo si al menos la mitad de esa franja cae dentro
     del polígono de una plaza. El centro del rectángulo no sirve: por la
     perspectiva, un auto que pasa por el pasillo tapa las plazas de atrás.
  2. Quieto: cada auto se sigue entre cuadros. Solo cuenta si casi no se movió
     en los últimos segundos. Un auto que pasa, retrocede o maniobra no cuenta.
  3. Tiempo: una plaza pasa a ocupada después de tener un auto quieto encima
     durante OCUPAR_SEG, y a libre después de LIBERAR_SEG sin ninguno.

Sin dependencias (ni numpy ni OpenCV), para poder probarlo sin el modelo.
Cajas: (x1, y1, x2, y2) en píxeles, y crece hacia abajo. Polígonos: [(x, y), ...].
"""

FRANJA_SUELO = 0.25     # parte de abajo del rectángulo que se considera "contacto con el suelo"
CONTACTO_MIN = 0.5      # fracción de esa franja que debe caer dentro de la plaza
FONDO_MIN = 0.45        # el borde de abajo del auto debe pasar esta fracción del largo de la plaza (desde el fondo)
QUIETO_SEG = 3.0        # ventana para decidir si un auto está quieto
QUIETO_MAX = 0.15       # se movió menos que esta fracción del ancho de su rectángulo
OCUPAR_SEG = 6.0        # auto quieto en la plaza durante este tiempo → ocupada
LIBERAR_SEG = 5.0       # sin auto quieto durante este tiempo → libre
OLVIDAR_SEG = 2.0       # un auto que no se ve durante este tiempo se olvida
GRACIA_SEG = 1.5        # si el modelo pierde el auto unos cuadros, la plaza sigue viéndose con auto
ALTO_AUTO = 0.22        # alto del auto (techo) como fracción del alto de su rectángulo en la imagen


# ─────────────────────────── geometría básica ───────────────────────────
def dentro(pt, poligono):
    """Punto dentro de un polígono (regla del rayo)."""
    x, y = pt
    n, adentro = len(poligono), False
    j = n - 1
    for i in range(n):
        xi, yi = poligono[i]
        xj, yj = poligono[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            adentro = not adentro
        j = i
    return adentro


def contacto(caja, poligono, filas=3, columnas=7):
    """Fracción de la franja de abajo del auto que cae dentro de la plaza (0 a 1)."""
    x1, y1, x2, y2 = caja
    alto = (y2 - y1) * FRANJA_SUELO
    fondo = max(p[1] for p in poligono)
    total = dentro_n = 0
    for f in range(filas):
        y = y2 - alto * (f + 0.5) / filas
        if y > fondo:
            continue        # la trompa que sobresale por delante de la plaza (sobre la solera o el pasto) no resta
        for c in range(columnas):
            x = x1 + (x2 - x1) * (c + 0.5) / columnas
            total += 1
            dentro_n += dentro((x, y), poligono)
    return dentro_n / total if total else 0.0


def plaza_de(caja, plazas):
    """Plaza con la que el auto tiene contacto (la de mayor contacto), o None si está en el pasillo
    o en otra fila."""
    mejor, mejor_c = None, CONTACTO_MIN
    for nombre, poligono in plazas.items():
        # Un auto estacionado apoya su parte de abajo en la mitad de adelante de la plaza;
        # el de la fila de atrás (o el que pasa por detrás) solo alcanza el fondo
        ys = [p[1] for p in poligono]
        if caja[3] < min(ys) + FONDO_MIN * (max(ys) - min(ys)):
            continue
        c = contacto(caja, poligono)
        if c >= mejor_c:
            mejor, mejor_c = nombre, c
    return mejor


def area(poligono):
    """Área de un polígono (fórmula del cordón)."""
    n = len(poligono)
    return abs(sum(poligono[i][0] * poligono[(i + 1) % n][1] - poligono[(i + 1) % n][0] * poligono[i][1] for i in range(n))) / 2


def parece_auto(caja, area_plaza, es_vehiculo=False):
    """Filtro por tamaño (comparado con una plaza) y, si hace falta, por forma.

    · Si el modelo dice que es un vehículo, se le cree: solo se descarta un tamaño absurdo.
      (Visto desde atrás, un auto es casi cuadrado, así que no se exige que sea alargado.)
    · Si lo llama de otra forma (visto desde arriba confunde autos con "celular" o "barco"),
      además tiene que ser alargado, como un auto visto desde arriba."""
    w, h = caja[2] - caja[0], caja[3] - caja[1]
    if w <= 0 or h <= 0:
        return False
    proporcion = (w * h) / max(1.0, area_plaza)
    if es_vehiculo:
        return 0.15 <= proporcion <= 3.0
    alargado = max(w, h) / min(w, h)
    return 0.3 <= proporcion <= 1.8 and 1.2 <= alargado <= 4.0


def iou(a, b):
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    area = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / area if area > 0 else 0.0


# ─────────────────────────── seguimiento de autos ───────────────────────────
class Seguidor:
    """Une las detecciones de un cuadro con las del anterior (por solapamiento) y
    recuerda por dónde pasó cada auto, para saber si está quieto."""

    def __init__(self):
        self.autos = {}          # id → {"caja", "historia": [(t, cx, cy_suelo)], "visto"}
        self._sig = 1

    def actualizar(self, cajas, t):
        libres = set(self.autos)
        resultado = []
        for caja in sorted(cajas, key=lambda c: -(c[2] - c[0]) * (c[3] - c[1])):
            mejor, mejor_iou = None, 0.3
            for aid in libres:
                v = iou(caja, self.autos[aid]["caja"])
                if v > mejor_iou:
                    mejor, mejor_iou = aid, v
            if mejor is None:
                # Un auto que avanza rápido (o con pocos cuadros por segundo) casi no se solapa
                # consigo mismo: se une al más cercano de tamaño parecido, si está a menos de un auto
                w, h = caja[2] - caja[0], caja[3] - caja[1]
                cx, cy = (caja[0] + caja[2]) / 2, (caja[1] + caja[3]) / 2
                mejor_d = 0.9 * max(w, h)
                for aid in libres:
                    o = self.autos[aid]["caja"]
                    ow, oh = o[2] - o[0], o[3] - o[1]
                    if not (0.6 <= (w * h) / max(1, ow * oh) <= 1.6):
                        continue
                    d = ((cx - (o[0] + o[2]) / 2) ** 2 + (cy - (o[1] + o[3]) / 2) ** 2) ** 0.5
                    if d < mejor_d:
                        mejor, mejor_d = aid, d
            if mejor is None:
                mejor = self._sig; self._sig += 1
                self.autos[mejor] = {"historia": []}
            else:
                libres.discard(mejor)
            a = self.autos[mejor]
            a["caja"], a["visto"] = caja, t
            a["historia"].append((t, (caja[0] + caja[2]) / 2, caja[3]))
            a["historia"] = [h for h in a["historia"] if t - h[0] <= QUIETO_SEG * 2]
            resultado.append((mejor, caja))
        for aid in [k for k, a in self.autos.items() if t - a["visto"] > OLVIDAR_SEG]:
            del self.autos[aid]
        return resultado

    def quieto(self, aid, t):
        """True si en los últimos QUIETO_SEG segundos se movió menos que QUIETO_MAX de su ancho,
        False si se movió, None si todavía no hay suficiente historia (recién apareció)."""
        a = self.autos.get(aid)
        if not a:
            return False
        h = [p for p in a["historia"] if t - p[0] <= QUIETO_SEG]
        if not h or t - a["historia"][0][0] < QUIETO_SEG * 0.9:
            return None                   # todavía no hay suficiente historia para saberlo
        ancho = max(1, a["caja"][2] - a["caja"][0])
        xs, ys = [p[1] for p in h], [p[2] for p in h]
        return max(max(xs) - min(xs), max(ys) - min(ys)) <= QUIETO_MAX * ancho


# ─────────────────────────── estado de las plazas ───────────────────────────
class Plazas:
    """Decide libre/ocupada por plaza con las tres reglas. actualizar() devuelve
    el estado de cada plaza, los cambios y qué auto ocupa qué plaza."""

    def __init__(self, plazas):
        self.plazas = plazas                                # nombre → polígono
        self.estado = {n: "libre" for n in plazas}
        self._desde = {n: None for n in plazas}             # desde cuándo se ve distinto a su estado
        self._ultimo = {n: None for n in plazas}            # última vez que se vio un auto estacionado ahí
        self.seguidor = Seguidor()

    def actualizar(self, cajas, t):
        autos = self.seguidor.actualizar(cajas, t)
        info = []
        for aid, caja in autos:
            plaza = plaza_de(caja, self.plazas)
            info.append({"id": aid, "caja": caja, "plaza": plaza, "quieto": self.seguidor.quieto(aid, t),
                         "contacto": contacto(caja, self.plazas[plaza]) if plaza else 0.0, "estacionado": False})
        # Un auto por plaza: si dos tocan la misma (p. ej. el de la fila de atrás), gana el de más contacto
        dueno = {}
        for a in info:
            if a["plaza"] and (a["plaza"] not in dueno or a["contacto"] > dueno[a["plaza"]]["contacto"]):
                dueno[a["plaza"]] = a
        for a in info:
            if a["plaza"] and dueno[a["plaza"]] is not a:
                a["plaza"] = None
        for a in info:
            if a["plaza"] and a["quieto"]:
                a["estacionado"] = True
                self._ultimo[a["plaza"]] = t
        cambios = {}
        for n in self.plazas:
            reciente = self._ultimo[n] is not None and t - self._ultimo[n] <= GRACIA_SEG
            visto = "ocupada" if reciente else "libre"
            if visto == self.estado[n]:
                self._desde[n] = None
                continue
            if self._desde[n] is None:
                self._desde[n] = t
            espera = OCUPAR_SEG if visto == "ocupada" else LIBERAR_SEG
            if t - self._desde[n] >= espera:
                self.estado[n] = visto; self._desde[n] = None
                cambios[n] = visto
        return dict(self.estado), cambios, info


# ─────────────────────────── caja 3D ───────────────────────────
def cuatro_esquinas(poligono):
    """Reduce el polígono de la plaza a 4 esquinas: lejos-izq, lejos-der, cerca-der, cerca-izq."""
    pts = list(poligono)
    if len(pts) != 4:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        pts = [(min(xs), min(ys)), (max(xs), min(ys)), (max(xs), max(ys)), (min(xs), max(ys))]
    pts = sorted(pts, key=lambda p: p[1])
    lejos = sorted(pts[:2], key=lambda p: p[0])
    cerca = sorted(pts[2:], key=lambda p: p[0])
    return [lejos[0], lejos[1], cerca[1], cerca[0]]


def caja_3d(caja, poligono, alto=None):
    """Los 8 vértices de la caja que envuelve al auto estacionado.

    El rectángulo del modelo encierra el auto completo: el piso (base) y el techo,
    que por la perspectiva se ve más arriba en la imagen. Entonces:
      · la base va desde el borde de abajo del rectángulo hasta `alto` píxeles antes del de arriba;
      · el techo es la base levantada esos `alto` píxeles (un poco más adelante, que está más cerca);
      · los costados siguen la inclinación de las líneas de la plaza, para que la caja quede
        alineada con ella y no con los bordes de la imagen.
    Devuelve (base, techo), cada uno con 4 puntos: lejos-izq, lejos-der, cerca-der, cerca-izq."""
    x1, y1, x2, y2 = caja
    if alto is None:
        alto = ALTO_AUTO * (y2 - y1)
    esq = cuatro_esquinas(poligono)
    # Inclinación de los costados de la plaza (cuántos px se corre x por cada px de y)
    def incl(a, b):
        return (b[0] - a[0]) / (b[1] - a[1]) if b[1] != a[1] else 0.0
    s_izq, s_der = incl(esq[0], esq[3]), incl(esq[1], esq[2])
    m = (x2 - x1) * 0.04
    y_cerca, y_lejos = y2, y1 + alto
    dy = y_cerca - y_lejos
    # Abajo los costados quedan dentro del rectángulo; arriba se corren según la plaza (sin salirse)
    cerca_izq = x1 + m + max(0.0, s_izq * dy)
    cerca_der = x2 - m - max(0.0, -s_der * dy)
    lejos_izq = min(max(cerca_izq - s_izq * dy, x1), cerca_der)
    lejos_der = max(min(cerca_der - s_der * dy, x2), lejos_izq)
    base = [(lejos_izq, y_lejos), (lejos_der, y_lejos), (cerca_der, y_cerca), (cerca_izq, y_cerca)]
    sube_cerca = alto * 1.1          # lo de adelante está más cerca de la cámara: se ve un poco más alto
    techo = [(base[0][0], y_lejos - alto), (base[1][0], y_lejos - alto),
             (base[2][0], y_cerca - sube_cerca), (base[3][0], y_cerca - sube_cerca)]
    return base, techo


def aristas_3d(base, centro_x):
    """Las 12 aristas como (i, j, oculta), con índices sobre base + techo (8 puntos).

    Desde una cámara en altura se ven el techo, el frente y el costado que mira hacia el
    centro de la imagen. Queda oculta la esquina de abajo y de atrás del otro costado, con
    sus tres aristas (como las líneas punteadas de un cubo dibujado)."""
    cx = sum(p[0] for p in base) / 4
    oculta = 0 if cx < centro_x else 1          # lejos-izq si el auto está a la izquierda, lejos-der si a la derecha
    lista = []
    for i in range(4):
        j = (i + 1) % 4
        lista.append((i, j, oculta in (i, j)))      # base
        lista.append((4 + i, 4 + j, False))         # techo
        lista.append((i, 4 + i, i == oculta))       # verticales
    return lista


# ─────────────────────────── plazas configuradas en el panel ───────────────────────────
def zonas_desde_config(config, ancho, alto):
    """Convierte la respuesta de config_camara (polígonos de 0 a 1 sobre la foto) en las zonas
    del detector, en píxeles del cuadro que llega de la cámara."""
    zonas = []
    for p in (config or {}).get("plazas", []):
        puntos = [(round(x * ancho), round(y * alto)) for x, y in p["poligono"]]
        zonas.append({"name": p["codigo"], "plaza_id": p["plaza_id"], "nivel": p.get("nivel"), "points": puntos, "nube": True})
    return zonas


# ─────────────────────────── conteo de entradas y salidas ───────────────────────────
MARGEN_LINEA = 0.02     # franja alrededor de la línea (fracción del ancho) donde no se decide el lado


class ContadorLinea:
    """Cuenta los autos que cruzan una línea (la entrada o la rampa de un nivel).

    Para niveles sin cámaras sobre las plazas: no se sabe QUÉ plaza está libre, pero sí
    CUÁNTAS, sumando las entradas y restando las salidas. Se mira el punto donde el auto toca
    el suelo (centro del borde de abajo). Cruza cuando pasa de un lado a otro de la línea,
    fuera de una franja angosta (para que un auto detenido sobre la línea no cuente muchas
    veces) y dentro del largo de la línea (un auto que pasa por al lado no cuenta).

    linea: ((x1, y1), (x2, y2)) en píxeles; dentro: un punto del lado del nivel (adonde se entra).
    """

    def __init__(self, linea, dentro, ancho_img):
        self.a, self.b = linea
        self.margen = MARGEN_LINEA * ancho_img
        self.signo_dentro = 1 if self._cruz(dentro) > 0 else -1
        self.seguidor = Seguidor()
        self.lado = {}               # id del auto → último lado firme (+1 dentro, -1 fuera)
        self.entradas = self.salidas = 0

    def _cruz(self, p):
        (ax, ay), (bx, by) = self.a, self.b
        return (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax)

    def _lado(self, p):
        (ax, ay), (bx, by) = self.a, self.b
        largo = max(1e-9, ((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5)
        t = ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / largo ** 2
        if t < -0.1 or t > 1.1:
            return None                               # pasa por al lado de la línea, no la cruza
        d = self._cruz(p) / largo                      # distancia con signo a la línea
        if abs(d) < self.margen:
            return 0
        return self.signo_dentro * (1 if d > 0 else -1)

    def actualizar(self, cajas, t):
        """Devuelve (entradas, salidas) de este cuadro y la lista de autos [(id, caja, lado)]."""
        e = s = 0
        info = []
        for aid, caja in self.seguidor.actualizar(cajas, t):
            lado = self._lado(((caja[0] + caja[2]) / 2, caja[3]))
            if lado in (1, -1):
                antes = self.lado.get(aid)
                if antes == -1 and lado == 1:
                    e += 1
                elif antes == 1 and lado == -1:
                    s += 1
                self.lado[aid] = lado
            info.append((aid, caja, lado))
        for aid in [k for k in self.lado if k not in self.seguidor.autos]:
            del self.lado[aid]
        self.entradas += e
        self.salidas += s
        return e, s, info


def linea_desde_config(config, ancho, alto):
    """La línea de conteo del panel (0..1) en píxeles del cuadro: ((a, b), dentro) o None."""
    cam = (config or {}).get("camara") or {}
    if cam.get("tipo") != "acceso" or not cam.get("linea") or not cam.get("dentro"):
        return None
    (x1, y1), (x2, y2) = cam["linea"]
    dx, dy = cam["dentro"]
    return ((x1 * ancho, y1 * alto), (x2 * ancho, y2 * alto)), (dx * ancho, dy * alto)
