@echo off
rem Demo del detector Parkium sobre un video real de camara de seguridad (dominio publico, Wikimedia Commons).
rem Las 8 plazas ya vienen marcadas. Toca "Iniciar" si el video no parte solo.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Instalando el entorno por primera vez, puede tardar varios minutos...
  py -m venv .venv && .venv\Scripts\pip install -r requirements.txt
)
.venv\Scripts\python.exe parkium.py --centro plaza-maule --nivel N1 --video "pruebas\video\estacionamiento.webm" --zonas "pruebas\zonas_video.json"
if errorlevel 1 pause
