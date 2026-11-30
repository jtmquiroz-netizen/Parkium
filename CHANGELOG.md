# Cambios de Parkium

Formato: cada subida a GitHub lleva su tag `vX.Y.Z` y su entrada aquí. El detalle técnico de cada
parte está en [app/CAMBIOS.md](app/CAMBIOS.md).

## v3.1.1 · 29 nov 2026 — Precisión en una segunda cámara
- **Brighton (Utah, con nieve)**, 41 fotos revisadas a mano: 93,5 % en vivo y 97,7 % foto por foto.
  Ninguna plaza ocupada inventada.
- El lote se vació antes de oscurecer: de noche solo se comprobó que no inventa autos (50/50).
  La noche con autos sigue medida con fotos oscurecidas.
- `medir_precision.py`: plazas «dudosas» que no se cuentan y `--plazas-solo`.

## v3.1.0 · 29 nov 2026 — Lo que promete el plan, cumplido
- **No se guardan imágenes:** la base ya no guarda fotos de las cámaras y el detector dejó de enviarlas.
  La foto para marcar las plazas vive solo en el panel mientras se marca (del detector o subida a mano).
- **Rotación en las analíticas:** autos por plaza al día, con las llegadas que ven las cámaras.
- Cámaras de YouTube que entregan video sin audio ya funcionan (antes el detector no las abría).

## v3.0.0 · 29 nov 2026 — Versión final: precisión medida
- **Precisión del detector en una cámara real** (Aeon Mall, 16 fotos de día y de noche, 96 plazas revisadas a
  mano): 99 % (95/96) y ninguna plaza ocupada inventada. Con los ajustes de esta versión: 96/96.
- Un auto estacionado con la trompa sobre la solera ya no queda como «libre».
- De noche o con lluvia el detector aclara la imagen antes de la IA (noche y lluvia simuladas: 59 → 62 de 72).
- `medir_precision.py estres` (noche y lluvia simuladas) y `--hora-local` para separar día y noche.

## v2.3.1 · 29 nov 2026 — Servidor más robusto
- Si Cloudflare tarda o limita un túnel, el servidor reintenta con esperas; si el del detector no se
  abre, todo lo demás sigue funcionando (solo falta el video del detector desde internet).
- `herramientas/sincronizar_repo.py` conserva `app/servidor.json` al sincronizar.

## v2.3.0 · 29 nov 2026 — El proyecto completo en el repositorio
- **Todo el proyecto** queda en GitHub con la misma estructura que la carpeta de trabajo: página (`app/`),
  detector, servidor, base de datos (migraciones, función de pagos y pruebas) y pruebas de navegador.
  La página se publica con una acción de GitHub desde `app/`; el link no cambia.
- **Tu computador como servidor:** `Iniciar servidor Parkium.bat` enciende Docker y la base, respalda los
  datos (últimos 7), abre túneles https de Cloudflare, levanta los pagos de prueba y el detector, y avisa
  a la página. Si un túnel o proceso se cae, lo vuelve a levantar.
- **Si el servidor se apaga sin avisar**, la página entra sola a la demostración con un aviso (antes
  quedaba en «No hay conexión con la base»).
- **Seguridad:** la base usa un secreto propio (fuera del repositorio) en vez de las claves públicas de
  desarrollo de Supabase.
- **Detector con varias cámaras a la vez**; con la base, cada cámara informa con su token (lo genera el panel).
- **Medición de precisión** en una cámara real (`app/detector/medir_precision.py`).
- Migración del modelo 2.1 aplicada y probada (50 pruebas de la base).

## v2.2.0 · 29 nov 2026 — La página usa el servidor del equipo
- `servidor.json`: con el servidor encendido la página usa su base por un túnel; si no, sigue en demo.
- Panel: el detector del servidor se conecta solo.

## v2.1.0 · 29 nov 2026 — Detector manejado desde el panel
- Panel → Cámaras: link de cada cámara, «▶ En vivo» con el video de la IA y «📸 Foto del detector» para mapear.
- Detector sin ventana (`servicio.py`); cámaras públicas de YouTube; probado en vivo con un estacionamiento real.
- Cuenta fija de conductor para presentar la demo en cualquier navegador.

## v2.0.0 · 28 nov 2026 — Parkium 2.0 con el modelo de negocio 2.1
- App del conductor, panel del recinto y pantalla de entrada nuevos (reemplazan al prototipo de agosto).
- El conductor no paga a Parkium; el recinto paga $100 por reserva pagada, descontado en la liquidación.

## v1.0.0 · 31 ago 2026 — Prototipo
- Primer prototipo con Supabase: login, mapa de estacionamientos, estadísticas y reservas en tiempo real.
