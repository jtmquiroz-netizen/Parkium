# Cambios de Parkium

Formato: cada subida a GitHub lleva su tag `vX.Y.Z` y su entrada aquí. El detalle técnico de cada
parte está en [app/CAMBIOS.md](app/CAMBIOS.md).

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
