# Parkium

**Optimiza tu espacio, ahorra tu tiempo.** Plataforma que muestra, plaza por plaza y en tiempo real,
los estacionamientos libres de un recinto (mall, universidad, supermercado) usando las **cámaras de
seguridad que el recinto ya tiene**. Proyecto del ramo Formulación y Evaluación de Proyectos (UTalca, 2026).

- **App del conductor:** https://jtmquiroz-netizen.github.io/Parkium/
- **Panel del recinto:** https://jtmquiroz-netizen.github.io/Parkium/panel.html
- **Pantalla de entrada:** https://jtmquiroz-netizen.github.io/Parkium/pantalla.html

La página funciona sola en **modo demostración** (datos y pagos simulados en el navegador). Cuando el
equipo enciende su servidor (`Iniciar servidor Parkium.bat`), la misma página pasa a usar **datos reales
y compartidos**: cuentas, reservas, pagos de prueba de Transbank y cámaras.

## Modelo de negocio (2.1)

El conductor **no le paga a Parkium**: paga el adelanto de la reserva y el saldo, que son del recinto.
El recinto paga a Parkium la instalación ($1,5 MM), una mantención mensual ($150.000) y **$100 por
reserva pagada**, que se descuenta en la liquidación mensual del panel.

## Qué hay en el repositorio

| Carpeta | Qué es |
|---|---|
| `app/` | La página: app del conductor (PWA), panel del recinto y pantalla de entrada. Se publica sola en GitHub Pages. |
| `app/detector/` | Detector de cámaras (Python + YOLOv8): mira varias cámaras a la vez y se maneja desde el panel. |
| `servidor/` | El computador del equipo como servidor: base, túneles de Cloudflare, pagos y detector. |
| `supabase/` | Base de datos (PostgreSQL + Supabase): migraciones, función de pagos Transbank y 50 pruebas. |
| `e2e/` | Pruebas en un navegador de verdad (Playwright con Edge) y pruebas manuales del detector. |
| `herramientas/` | `sincronizar_repo.py`: copia el proyecto a este repositorio sin nada privado. |

## Cómo se usa

**Servidor (todo junto):** doble clic en `Iniciar servidor Parkium.bat`. Enciende Docker y la base
(aplica migraciones y respalda los datos), abre dos túneles https de Cloudflare, levanta la función de
pagos y el detector, y avisa a la página publicada (`app/servidor.json`). Al cerrar la ventana, la página
vuelve sola a la demostración. `servidor/Activar inicio automatico.bat` lo enciende con Windows.

**Solo el detector:** doble clic en `app/detector/Iniciar detector.bat` y, en el panel → Cámaras,
«Conectar detector». En cada cámara: **Editar** (link RTSP, YouTube en vivo, archivo o webcam),
**▶ En vivo** (video con lo que ve la IA) y **🗺️ Mapear → 📸 Foto del detector** (marcar las plazas).
`app/detector/Probar detector (video demo).bat` abre una demo con un video real y las plazas ya marcadas.

**Requisitos:** Windows, Python 3.10–3.13, Node.js, Docker Desktop y `cloudflared`
(`winget install Cloudflare.cloudflared`). El detector instala lo suyo la primera vez
(`app/detector/requirements.txt`); los modelos YOLO (`*.pt`) se descargan solos.

**Secreto de la base:** crea `supabase/.env` (no se sube) con `PARKIUM_JWT_SECRET=<48+ caracteres al azar>`.
Las claves de desarrollo de Supabase son públicas; sin un secreto propio, publicar la base sería inseguro.
Si cambias el secreto, actualiza la llave anon de pruebas en `app/js/config.js` (`npx supabase status`).

## Pruebas

```
npm test              # reglas de reserva, liquidación, proyección de cámaras y cobertura (node:test)
npm run test:base     # 50 pruebas contra la base local (necesita `npx supabase start`)
npm run test:e2e      # la app en Edge, como un conductor
```
Detector: `python app/detector/test_geometria.py` y `python app/detector/prueba_video.py …` (ver el archivo).
Precisión en una cámara real: `python app/detector/medir_precision.py registrar|resultado …`.

## Precisión del detector

Medida en una cámara pública de estacionamiento (Aeon Mall Suzaka, YouTube), revisando a mano cada plaza
de 16 fotos tomadas cada 10 minutos, de día y de noche:

| | Plazas bien | Autos no vistos | Ocupadas inventadas |
|---|---|---|---|
| Fotos reales (detector de v2.3) | 95 / 96 (99 %) | 1 | 0 |
| Fotos reales (detector de v3.0) | 96 / 96 (100 %) | 0 | 0 |
| Fotos de día oscurecidas y con lluvia (v3.0) | 62 / 72 (86 %) | 10 | 0 |

Segunda cámara, más difícil (Brighton, Utah, nieve): 10 plazas en dos filas, la de atrás tapada a ratos por
los autos de adelante. 41 fotos cada 10 minutos, desde las 13:50 hasta las 20:30 (hora de allá), revisadas a mano:

| | Plazas bien | Autos no vistos | Ocupadas inventadas |
|---|---|---|---|
| Registro en vivo (con los tiempos de confirmación) | 360 / 385 (93,5 %) | 25 | 0 |
| Las mismas fotos, una por una (v3.1) | 376 / 385 (97,7 %) | 9 | 0 |
| Solo con poca luz (atardecer y noche, lote vacío) | 50 / 50 | — | 0 |
| Fotos de día oscurecidas ×0,5 / ×0,3 | 94,9 % / 86,8 % | 15 / 39 | 0 |
| Fotos de día con lluvia simulada | 89,5 % | 31 | 0 |

No se contaron 9 plazas «dudosas» (marcadas en `verdad.json`): una camioneta grande que quedó cruzada,
con la caja dentro de la plaza y la cabina en el pasillo, y autos que iban pasando. Contándolas como ocupadas,
el registro en vivo da 361 / 394 (91,6 %).
Los dos estacionamientos quedaron vacíos al oscurecer: en ninguna de las dos cámaras hubo autos de noche
que medir. Con poca luz no inventó autos, y la noche con autos se probó oscureciendo las fotos de día.
Cuando falla, el detector **deja pasar un auto** (la plaza se ve libre). En las 57 fotos revisadas de
las dos cámaras no marcó ninguna plaza ocupada sin auto. Para repetirlo: `python app/detector/medir_precision.py registrar|resultado|estres …`.

## Versiones

Ver [CHANGELOG.md](CHANGELOG.md) y las [releases](https://github.com/jtmquiroz-netizen/Parkium/releases).
Equipo: Joaquín Miño Quiroz · Diego Torres Vergara · Joaquín Méndez Quezada · Martín Contreras Salomón.
