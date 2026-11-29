@echo off
chcp 65001 >nul
title Servidor Parkium
rem Tu computador como servidor de Parkium (base de datos, pagos de prueba y detector de camaras),
rem publicado en internet con tuneles gratuitos de Cloudflare. La pagina de siempre
rem (jtmquiroz-netizen.github.io/Parkium) lo usa mientras esta ventana este abierta.
rem Para apagarlo, cierra esta ventana: la pagina vuelve sola al modo demostracion.
cd /d "%~dp0"
set PY=app\detector\.venv\Scripts\python.exe
if not exist "%PY%" set PY=python
"%PY%" servidor\servidor.py %*
echo.
pause
