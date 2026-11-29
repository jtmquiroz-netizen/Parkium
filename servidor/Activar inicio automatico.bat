@echo off
chcp 65001 >nul
rem Hace que el servidor de Parkium se encienda solo al iniciar sesion en Windows
rem (crea un acceso directo minimizado en la carpeta Inicio). Se deshace con
rem «Desactivar inicio automatico.bat».
set "DESTINO=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Servidor Parkium.lnk"
set "BAT=%~dp0..\Iniciar servidor Parkium.bat"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:DESTINO); $s.TargetPath=(Resolve-Path $env:BAT).Path; $s.WorkingDirectory=(Resolve-Path '%~dp0..').Path; $s.WindowStyle=7; $s.Description='Servidor Parkium'; $s.Save()"
if exist "%DESTINO%" (echo Listo: el servidor de Parkium se encendera solo al iniciar Windows.) else (echo No se pudo crear el acceso directo.)
pause
