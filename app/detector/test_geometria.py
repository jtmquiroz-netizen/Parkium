"""Pruebas de geometria.py (sin modelo ni cámara):  python -m unittest test_geometria.py"""
import unittest

import geometria as g

# Dos plazas vistas desde una cámara en altura (más angostas atrás) y un pasillo abajo (y > 300)
PLAZAS = {
    "A1": [(100, 100), (200, 100), (210, 300), (80, 300)],
    "A2": [(200, 100), (300, 100), (330, 300), (210, 300)],
}


class Contacto(unittest.TestCase):
    def test_auto_bien_estacionado(self):
        self.assertEqual(g.plaza_de((95, 150, 205, 295), PLAZAS), "A1")

    def test_auto_en_el_pasillo_que_tapa_las_plazas(self):
        # El rectángulo cubre media plaza (por la perspectiva), pero las ruedas están en el pasillo
        self.assertIsNone(g.plaza_de((120, 220, 300, 380), PLAZAS))

    def test_auto_de_la_fila_de_atras_no_cuenta_aunque_roce_el_fondo(self):
        # Su parte de abajo cae dentro del fondo de A1, pero no llega a la mitad de adelante
        self.assertIsNone(g.plaza_de((100, 40, 200, 140), PLAZAS))

    def test_auto_entre_dos_plazas_queda_en_la_de_mas_contacto(self):
        self.assertEqual(g.plaza_de((150, 150, 270, 295), PLAZAS), "A2")


class Tamano(unittest.TestCase):
    def test_un_auto_tiene_el_tamano_de_una_plaza_y_es_alargado(self):
        a = g.area(PLAZAS["A1"])
        self.assertTrue(g.parece_auto((95, 150, 205, 295), a))      # auto en la plaza
        self.assertTrue(g.parece_auto((20, 230, 180, 300), a))      # auto de lado en el pasillo
        self.assertFalse(g.parece_auto((100, 100, 110, 112), a))    # algo chico (un cono, una persona)
        self.assertFalse(g.parece_auto((0, 0, 400, 400), a))        # algo enorme (un camión de lado, una sombra)

    def test_si_el_modelo_dice_auto_basta_con_un_tamano_razonable(self):
        a = g.area(PLAZAS["A1"])
        casi_cuadrado = (95, 200, 205, 300)                        # un auto visto desde atrás
        self.assertFalse(g.parece_auto(casi_cuadrado, a))          # sin etiqueta de vehículo, no basta
        self.assertTrue(g.parece_auto(casi_cuadrado, a, es_vehiculo=True))
        self.assertFalse(g.parece_auto((100, 100, 104, 104), a, es_vehiculo=True))


class Reglas(unittest.TestCase):
    def test_auto_quieto_en_la_plaza_la_ocupa_despues_de_esperar(self):
        p = g.Plazas(PLAZAS)
        caja = (95, 150, 205, 295)
        for t in range(0, 12):
            estado, cambios, _ = p.actualizar([caja], float(t))
            if t < g.QUIETO_SEG + g.OCUPAR_SEG - 1:
                self.assertEqual(estado["A1"], "libre", f"se ocupó muy pronto (t={t})")
        self.assertEqual(estado["A1"], "ocupada")

    def test_auto_que_pasa_por_el_pasillo_no_ocupa_nada(self):
        p = g.Plazas(PLAZAS)
        for t in range(0, 30):
            x = 20 + t * 15                                  # avanza por el pasillo
            estado, _, info = p.actualizar([(x, 230, x + 160, 380)], float(t))
            self.assertFalse(any(a["estacionado"] for a in info))
        self.assertEqual(set(estado.values()), {"libre"})

    def test_auto_que_maniobra_dentro_de_la_plaza_no_cuenta_hasta_quedar_quieto(self):
        p = g.Plazas(PLAZAS)
        t = 0.0
        for paso in range(8):                                # entra retrocediendo: se mueve cada segundo
            y = 200 + paso * 12
            estado, _, info = p.actualizar([(95, y - 145, 205, y)], t); t += 1
            self.assertFalse(info[0]["estacionado"])
        for _ in range(int(g.QUIETO_SEG + g.OCUPAR_SEG) + 2):   # ahora queda quieto
            estado, _, _ = p.actualizar([(95, 151, 205, 296)], t); t += 1
        self.assertEqual(estado["A1"], "ocupada")

    def test_al_irse_el_auto_se_libera_despues_de_esperar(self):
        p = g.Plazas(PLAZAS)
        t = 0.0
        for _ in range(12):
            p.actualizar([(95, 150, 205, 295)], t); t += 1
        self.assertEqual(p.estado["A1"], "ocupada")
        estado, _, _ = p.actualizar([], t); t += 1
        self.assertEqual(estado["A1"], "ocupada", "se liberó al primer cuadro sin auto")
        for _ in range(int(g.LIBERAR_SEG) + 1):
            estado, cambios, _ = p.actualizar([], t); t += 1
        self.assertEqual(estado["A1"], "libre")

    def test_un_auto_por_plaza_gana_el_de_mas_contacto(self):
        p = g.Plazas(PLAZAS)
        de_esta_plaza = (95, 150, 205, 295)
        de_la_fila_de_atras = (100, 40, 200, 120)                  # su parte de abajo roza el fondo de A1
        t = 0.0
        for _ in range(12):
            _, _, info = p.actualizar([de_esta_plaza, de_la_fila_de_atras], t); t += 1
        por_caja = {a["caja"]: a for a in info}
        self.assertEqual(por_caja[de_esta_plaza]["plaza"], "A1")
        self.assertIsNone(por_caja[de_la_fila_de_atras]["plaza"])

    def test_detecciones_que_parpadean_no_liberan_la_plaza(self):
        p = g.Plazas(PLAZAS)
        t = 0.0
        for i in range(30):                                  # el modelo pierde el auto un cuadro de cada tres
            p.actualizar([] if i % 3 == 2 else [(95, 150, 205, 295)], t); t += 0.5
        self.assertEqual(p.estado["A1"], "ocupada")


class ConfigPanel(unittest.TestCase):
    def test_las_plazas_del_panel_pasan_a_pixeles_del_cuadro(self):
        cfg = {"plazas": [{"plaza_id": "utalca-central-A1", "codigo": "A1", "nivel": "Central",
                           "poligono": [[0.1, 0.5], [0.2, 0.5], [0.2, 1.0], [0.1, 1.0]]}]}
        z = g.zonas_desde_config(cfg, 1920, 1080)
        self.assertEqual(z[0]["points"], [(192, 540), (384, 540), (384, 1080), (192, 1080)])
        self.assertEqual(z[0]["plaza_id"], "utalca-central-A1")
        self.assertEqual(g.zonas_desde_config(cfg, 960, 540)[0]["points"][1], (192, 270))   # otra resolución, misma plaza
        self.assertEqual(g.zonas_desde_config(None, 960, 540), [])


class Conteo(unittest.TestCase):
    # Línea vertical en x=500 (de y=100 a 600); el nivel queda a la derecha
    def nuevo(self):
        return g.ContadorLinea(((500, 100), (500, 600)), (700, 350), ancho_img=1000)

    def mover(self, c, xs, y=400, t0=0.0, paso=0.5):
        e = s = 0
        for i, x in enumerate(xs):
            de, ds, _ = c.actualizar([(x - 60, y - 60, x + 60, y)], t0 + i * paso)
            e += de; s += ds
        return e, s

    def test_un_auto_que_entra_cuenta_una_entrada(self):
        self.assertEqual(self.mover(self.nuevo(), range(300, 760, 40)), (1, 0))

    def test_un_auto_que_sale_cuenta_una_salida(self):
        self.assertEqual(self.mover(self.nuevo(), range(740, 280, -40)), (0, 1))

    def test_un_auto_detenido_sobre_la_linea_no_suma_varias_veces(self):
        c = self.nuevo()
        xs = [300, 380, 460] + [495, 505, 492, 508] * 5 + [560, 640, 720]   # duda sobre la línea y entra
        self.assertEqual(self.mover(c, xs), (1, 0))

    def test_un_auto_que_pasa_por_al_lado_de_la_linea_no_cuenta(self):
        self.assertEqual(self.mover(self.nuevo(), range(300, 760, 40), y=900), (0, 0))

    def test_entra_y_despues_sale_cuenta_ambas(self):
        c = self.nuevo()
        e1, s1 = self.mover(c, range(300, 760, 40))
        e2, s2 = self.mover(c, range(740, 280, -40), t0=20)
        self.assertEqual((e1 + e2, s1 + s2), (1, 1))

    def test_auto_rapido_con_pocos_cuadros_igual_se_sigue(self):
        # avanza 90 px por cuadro (sus rectángulos de 120 px casi no se solapan)
        self.assertEqual(self.mover(self.nuevo(), range(250, 800, 90)), (1, 0))

    def test_linea_desde_el_panel(self):
        cfg = {"camara": {"tipo": "acceso", "linea": [[0.5, 0.1], [0.5, 0.9]], "dentro": [0.8, 0.5]}}
        (a, b), d = g.linea_desde_config(cfg, 1000, 500)
        self.assertEqual((a, b, d), ((500, 50), (500, 450), (800, 250)))
        self.assertIsNone(g.linea_desde_config({"camara": {"tipo": "plazas"}}, 1000, 500))


class Caja3D(unittest.TestCase):
    def test_ocho_vertices_con_la_base_en_la_plaza_y_el_techo_arriba(self):
        caja = (95, 40, 205, 295)          # el auto se ve más alto que el fondo de la plaza
        base, techo = g.caja_3d(caja, PLAZAS["A1"])
        self.assertEqual(len(base), 4); self.assertEqual(len(techo), 4)
        for b, s in zip(base, techo):
            self.assertLess(s[1], b[1])                      # el techo queda más arriba (y menor)
            self.assertTrue(caja[0] <= b[0] <= caja[2] and caja[1] <= b[1] <= caja[3], "la base se sale del auto")
        self.assertAlmostEqual(min(p[1] for p in techo), caja[1], delta=1)   # llega al borde de arriba del auto
        self.assertAlmostEqual(max(p[1] for p in base), caja[3], delta=1)    # y la base, al de abajo
        # Lo de adelante sube más que lo de atrás (perspectiva)
        self.assertGreater(base[2][1] - techo[2][1], base[0][1] - techo[0][1])

    def test_tres_aristas_ocultas_que_salen_de_la_misma_esquina(self):
        base, _ = g.caja_3d((95, 150, 205, 295), PLAZAS["A1"])
        aristas = g.aristas_3d(base, centro_x=640)
        self.assertEqual(len(aristas), 12)
        ocultas = [(i, j) for i, j, o in aristas if o]
        self.assertEqual(len(ocultas), 3)
        self.assertTrue(all(0 in par for par in ocultas))   # auto a la izquierda: se oculta la esquina lejos-izq


if __name__ == "__main__":
    unittest.main()
