@echo off
title Detector Parkium
rem Enciende el detector Parkium sin ventana de video. Se maneja desde el panel del recinto
rem (seccion Camaras): elegir camara, ver el video con la IA y mapear plazas.
rem Para apagarlo, cierra esta ventana.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Instalando el detector por primera vez, puede tardar varios minutos...
  py -m venv .venv && .venv\Scripts\pip install -r requirements.txt
)
.venv\Scripts\python.exe servicio.py %*
if errorlevel 1 pause
