@echo off
chcp 65001 >nul
rem Quita el encendido automatico del servidor de Parkium al iniciar Windows.
set "DESTINO=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Servidor Parkium.lnk"
if exist "%DESTINO%" (del "%DESTINO%" & echo Listo: el servidor ya no se enciende solo.) else (echo El inicio automatico no estaba activado.)
pause
