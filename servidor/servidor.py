"""
Parkium · servidor.py  —  tu computador como servidor de Parkium (como PsycoEduca)
================================================================================
Con doble clic en «Iniciar servidor Parkium.bat»:

  1. Enciende Docker Desktop (si está apagado) y la base de datos local (Supabase),
     y aplica las migraciones pendientes.
  2. Abre dos túneles gratuitos de Cloudflare (https públicas, sin abrir puertos del router):
       · uno para la base (y los pagos de prueba de Transbank),
       · otro para el detector de cámaras (para ver el video en vivo desde cualquier lugar).
  3. Levanta la función de pagos y el detector de cámaras (servicio.py), conectado a la base.
  4. Publica la dirección de los túneles en GitHub (servidor.json). La página de siempre,
     https://jtmquiroz-netizen.github.io/Parkium/, la lee (app/servidor.json) y usa tu computador como servidor:
     cuentas, reservas y cámaras reales, compartidas entre todos los que la abran.

Mientras la ventana esté abierta y el computador encendido, Parkium funciona con datos reales.
Al cerrarla, servidor.json vuelve a "apagado" y la página vuelve sola al modo demostración.

Opciones:  --sin-detector   no levanta el detector de cámaras
           --sin-publicar   no toca GitHub (solo para probar en este computador)
"""
import argparse
import atexit
import base64
import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))     # carpeta Parkium FEP
AQUI = os.path.dirname(os.path.abspath(__file__))
DETECTOR = os.path.join(RAIZ, "app", "detector")
REPO = os.environ.get("PARKIUM_REPO", "jtmquiroz-netizen/Parkium")
PAGINA = "https://jtmquiroz-netizen.github.io/Parkium/"
SIN_VENTANA = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}
hijos = []


def paso(t):
    print(f"\n▶ {t}", flush=True)


def ubicar(nombre, extras=()):
    for r in (shutil.which(nombre), *[os.path.expandvars(x) for x in extras]):
        if r and os.path.exists(r):
            return r
    return None


DOCKER = ubicar("docker", [r"%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe",
                           r"%ProgramFiles%\Docker\Docker\resources\bin\docker.exe"])
NPX = ubicar("npx.cmd") or ubicar("npx")
CLOUDFLARED = ubicar("cloudflared", [r"%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe",
                                     r"%ProgramFiles(x86)%\cloudflared\cloudflared.exe",
                                     r"%ProgramFiles%\cloudflared\cloudflared.exe"])
GH = ubicar("gh", [r"%ProgramFiles%\GitHub CLI\gh.exe"])


def correr(cmd, **kw):
    env = dict(os.environ)
    if DOCKER:
        env["PATH"] = os.path.dirname(DOCKER) + os.pathsep + env.get("PATH", "")
    return subprocess.run(cmd, cwd=RAIZ, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, **kw)


def lanzar(cmd, env_extra=None, cwd=RAIZ, salida=None):
    env = dict(os.environ, **(env_extra or {}), PYTHONIOENCODING="utf-8")
    if DOCKER:
        env["PATH"] = os.path.dirname(DOCKER) + os.pathsep + env.get("PATH", "")
    p = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                         stdout=salida or subprocess.DEVNULL, stderr=subprocess.STDOUT if salida else subprocess.PIPE,
                         text=True, encoding="utf-8", errors="replace", **SIN_VENTANA)
    hijos.append(p)
    return p


# ── 1. Docker y base de datos ───────────────────────────────────
def docker_listo():
    return DOCKER and correr([DOCKER, "info", "--format", "{{.ServerVersion}}"]).returncode == 0


def encender_docker():
    if docker_listo():
        return
    exe = ubicar("", [r"%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe", r"%ProgramFiles%\Docker\Docker\Docker Desktop.exe"])
    if not exe:
        sys.exit("❌ No encontré Docker Desktop. Instálalo desde https://www.docker.com/products/docker-desktop/")
    print("   Encendiendo Docker Desktop…")
    subprocess.Popen([exe])
    for _ in range(90):
        time.sleep(2)
        if docker_listo():
            return
    sys.exit("❌ Docker Desktop no terminó de encender. Ábrelo a mano y vuelve a intentar.")


def encender_base():
    r = correr([NPX, "supabase", "start", "-o", "json"], timeout=900)
    if r.returncode != 0:
        print(r.stdout[-2000:], r.stderr[-2000:])
        sys.exit("❌ No se pudo encender la base de datos local (supabase start).")
    m = correr([NPX, "supabase", "migration", "up"], timeout=300)
    if m.returncode != 0:
        print(m.stdout[-1500:], m.stderr[-1500:])
        sys.exit("❌ No se pudieron aplicar las migraciones.")
    st = correr([NPX, "supabase", "status", "-o", "json"], timeout=120)
    datos = json.loads(st.stdout[st.stdout.index("{"):st.stdout.rindex("}") + 1])
    return datos["API_URL"], datos["ANON_KEY"], datos["SERVICE_ROLE_KEY"]


def cuenta_demo(api, llave_servicio):
    """La misma cuenta fija de conductor de la demo, también en la base real (si no existe)."""
    cuerpo = json.dumps({"email": "demo.conductor@parkium.cl", "password": "ParkiumDemo2026", "email_confirm": True,
                         "user_metadata": {"nombre": "Conductor Demo", "rut": "11111111-1", "num_documento": "100000001",
                                           "privacidad_version": "2026-10-27"}}).encode()
    req = urllib.request.Request(api + "/auth/v1/admin/users", data=cuerpo, method="POST", headers={
        "apikey": llave_servicio, "Authorization": f"Bearer {llave_servicio}", "Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=20)
        print("   Cuenta fija de conductor creada en la base")
    except urllib.error.HTTPError as e:
        if e.code not in (409, 422):                  # 422/409 = ya existía
            print(f"⚠️  No se pudo crear la cuenta fija de conductor ({e.code})")


# ── Respaldo de la base ─────────────────────────────────────────
def respaldar(guardar=7):
    """Copia de la base (datos) en servidor/respaldos/ al encender. Quedan las últimas `guardar`."""
    carpeta = os.path.join(AQUI, "respaldos")
    os.makedirs(carpeta, exist_ok=True)
    archivo = os.path.join(carpeta, f"parkium-{datetime.now():%Y-%m-%d_%H%M}.sql")
    r = correr([DOCKER, "exec", "supabase_db_parkium", "pg_dump", "-U", "postgres", "--data-only",
                "--schema=public", "--schema=auth", "postgres"], timeout=300)
    if r.returncode != 0 or not r.stdout:
        print("⚠️  No se pudo respaldar la base:", r.stderr.strip()[:200]); return
    with open(archivo, "w", encoding="utf-8") as f:
        f.write(r.stdout)
    viejos = sorted(x for x in os.listdir(carpeta) if x.startswith("parkium-") and x.endswith(".sql"))[:-guardar]
    for x in viejos:
        os.remove(os.path.join(carpeta, x))
    print(f"   Respaldo de la base: servidor\\respaldos\\{os.path.basename(archivo)}")


# ── 2. Túneles de Cloudflare ────────────────────────────────────
def tunel(puerto, intentos=4):
    """Abre un túnel rápido de Cloudflare hacia un puerto local y devuelve (proceso, dirección https).
    Cloudflare a veces tarda o limita los túneles seguidos: se reintenta con esperas crecientes."""
    ultimo = ""
    for intento in range(1, intentos + 1):
        p = lanzar([CLOUDFLARED, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{puerto}"])
        encontrada, lineas = {}, []

        def leer(p=p, encontrada=encontrada, lineas=lineas):
            for linea in p.stderr:
                lineas.append(linea.strip()); del lineas[:-5]
                m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", linea)
                if m and "url" not in encontrada:
                    encontrada["url"] = m.group(0)
        threading.Thread(target=leer, daemon=True).start()
        for _ in range(45):
            if "url" in encontrada:
                return p, encontrada["url"]
            if p.poll() is not None:
                break
            time.sleep(1)
        p.terminate()
        ultimo = " | ".join(l for l in lineas if l)[-300:]
        if intento < intentos:
            espera = 10 * intento
            print(f"   El túnel del puerto {puerto} no respondió (intento {intento}); reintento en {espera} s…", flush=True)
            time.sleep(espera)
    raise RuntimeError(f"El túnel del puerto {puerto} no entregó dirección. Revisa tu conexión a internet. {ultimo}")


def esperar_https(url, cabeceras=None, intentos=40):
    """Los túneles nuevos tardan unos segundos en responder (DNS)."""
    for _ in range(intentos):
        try:
            req = urllib.request.Request(url, headers=cabeceras or {})
            with urllib.request.urlopen(req, timeout=8) as r:
                if r.status < 500:
                    return True
        except urllib.error.HTTPError as e:
            if e.code < 500:
                return True
        except Exception:
            pass
        time.sleep(3)
    return False


# ── 4. servidor.json en GitHub ──────────────────────────────────
def publicar(datos):
    """Escribe servidor.json en el repositorio de la página (GitHub Pages lo publica en ~1 min)."""
    if not GH:
        print("⚠️  Sin GitHub CLI (gh) no se puede avisar a la página publicada.")
        return False
    ruta = f"repos/{REPO}/contents/app/servidor.json"     # la página se publica desde app/
    sha = correr([GH, "api", ruta, "--jq", ".sha"], timeout=30).stdout.strip()
    cuerpo = {"message": "Servidor encendido" if datos.get("activo") else "Servidor apagado",
              "content": base64.b64encode((json.dumps(datos, ensure_ascii=False, indent=1) + "\n").encode()).decode()}
    if sha and not sha.startswith("{"):
        cuerpo["sha"] = sha
    r = subprocess.run([GH, "api", "-X", "PUT", ruta, "--input", "-"], input=json.dumps(cuerpo),
                       capture_output=True, text=True, timeout=40, **SIN_VENTANA)
    if r.returncode != 0:
        print(f"⚠️  No se pudo actualizar servidor.json en {REPO}: {r.stderr.strip()[:200]}")
        return False
    return True


def apagar(publicado):
    if publicado.get("hecho"):
        publicado["hecho"] = False
        print("\nApagando: la página vuelve al modo demostración…", flush=True)
        publicar({"activo": False, "desde": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    for p in hijos:
        try:
            p.terminate()
        except Exception:
            pass


def main():
    ap = argparse.ArgumentParser(description="Tu computador como servidor de Parkium")
    ap.add_argument("--sin-detector", action="store_true")
    ap.add_argument("--sin-publicar", action="store_true")
    a = ap.parse_args()
    for nombre, ruta, ayuda in (("Node.js (npx)", NPX, "https://nodejs.org"),
                                ("cloudflared", CLOUDFLARED, "winget install Cloudflare.cloudflared")):
        if not ruta:
            sys.exit(f"❌ Falta {nombre}. Instálalo: {ayuda}")

    publicado = {"hecho": False}
    atexit.register(apagar, publicado)
    if sys.platform == "win32":                    # cerrar la ventana también avisa que se apagó
        @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_uint)
        def al_cerrar(_evento):
            apagar(publicado)
            return False
        ctypes.windll.kernel32.SetConsoleCtrlHandler(al_cerrar, True)
        main.al_cerrar = al_cerrar                 # que no lo borre el recolector de basura

    paso("Base de datos (Docker + Supabase)")
    encender_docker()
    api_local, anon, llave_servicio = encender_base()
    print(f"   Base lista en {api_local}")
    cuenta_demo(api_local, llave_servicio)          # la llave de servicio nunca sale de este computador

    respaldar()

    estado = {"base": "", "det": ""}
    funciones = {"p": None}
    registro_f = open(os.path.join(AQUI, "funciones.log"), "a", encoding="utf-8")

    def abrir_tuneles():
        """Túneles + función de pagos (su dirección pública depende del túnel de la base)."""
        estado["p_base"], estado["base"] = tunel(54321)
        print(f"   Base:     {estado['base']}")
        if not a.sin_detector:
            try:
                estado["p_det"], estado["det"] = tunel(8765)
                print(f"   Detector: {estado['det']}")
            except RuntimeError as e:          # sin túnel del detector, todo lo demás sigue funcionando
                estado["p_det"], estado["det"] = None, ""
                print(f"⚠️  {e}\n   Sigo sin video del detector desde internet (en este computador sí se ve).", flush=True)
        env_f = os.path.join(AQUI, "funciones.env")
        with open(env_f, "w", encoding="utf-8") as f:
            f.write(f"PARKIUM_FUNCIONES_URL={estado['base']}/functions/v1\n"
                    "PARKIUM_ORIGENES=http://localhost:5173,http://127.0.0.1:5173,https://jtmquiroz-netizen.github.io\n")
        if funciones["p"] is not None and funciones["p"].poll() is None:
            funciones["p"].terminate()
        funciones["p"] = lanzar([NPX, "supabase", "functions", "serve", "--env-file", env_f], salida=registro_f)

    def avisar():
        ok_base = esperar_https(estado["base"] + "/rest/v1/", {"apikey": anon})
        print("   Base desde internet: " + ("✓" if ok_base else "⚠️ todavía no responde (puede tardar un poco más)"))
        if estado["det"]:
            print("   Detector desde internet: " + ("✓" if esperar_https(estado["det"] + "/config") else "⚠️ todavía no responde"))
        if not a.sin_publicar:
            datos = {"activo": True, "SUPABASE_URL": estado["base"], "SUPABASE_ANON": anon, "DETECTOR_URL": estado["det"],
                     "desde": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            publicado["hecho"] = publicar(datos) or publicado["hecho"]

    paso("Túneles de Cloudflare (direcciones públicas https) y pagos de prueba")
    abrir_tuneles()

    detector = {"p": None}
    py = os.path.join(DETECTOR, ".venv", "Scripts", "python.exe")

    def encender_detector():
        registro_d = open(os.path.join(AQUI, "detector.log"), "a", encoding="utf-8")
        detector["p"] = lanzar([py, "servicio.py"], {"PARKIUM_SUPABASE_URL": api_local, "PARKIUM_SUPABASE_ANON": anon},
                               cwd=DETECTOR, salida=registro_d)

    if not a.sin_detector:
        paso("Detector de cámaras")
        if not os.path.exists(py):
            print("⚠️  El detector no tiene su entorno instalado: abre una vez app\\detector\\Iniciar detector.bat.")
            a.sin_detector = True
        else:
            encender_detector()
            print("   Encendido (registro en servidor\\detector.log)")

    paso("Comprobando desde internet y avisando a la página publicada")
    avisar()

    print("\n" + "=" * 64)
    print("🅿️  PARKIUM ESTÁ FUNCIONANDO CON TU COMPUTADOR COMO SERVIDOR")
    print(f"   App:    {PAGINA}")
    print(f"   Panel:  {PAGINA}panel.html")
    print("   (GitHub tarda ~1 minuto en actualizar la página)")
    print("   Datos reales y compartidos: cuentas, reservas y cámaras.")
    print("   Funciona mientras esta ventana esté abierta. Para apagarlo, ciérrala.")
    print("=" * 64 + "\n", flush=True)

    # Vigilancia: si algo se cae, se levanta solo (y la página recibe la dirección nueva)
    try:
        while True:
            time.sleep(10)
            hijos[:] = [p for p in hijos if p.poll() is None]
            tunel_caido = estado["p_base"].poll() is not None or (estado.get("p_det") and estado["p_det"].poll() is not None)
            if tunel_caido:
                print(f"[{datetime.now():%H:%M}] ⚠️  Se cayó un túnel de Cloudflare: abriendo otros…", flush=True)
                for k in ("p_base", "p_det"):
                    if estado.get(k) and estado[k].poll() is None:
                        estado[k].terminate()
                try:
                    abrir_tuneles(); avisar()
                except Exception as e:
                    print(f"   No se pudo: {e}. Reintento en 1 minuto.", flush=True); time.sleep(50)
            elif funciones["p"].poll() is not None:
                print(f"[{datetime.now():%H:%M}] ⚠️  Se cerró la función de pagos: reiniciándola…", flush=True)
                funciones["p"] = lanzar([NPX, "supabase", "functions", "serve", "--env-file",
                                         os.path.join(AQUI, "funciones.env")], salida=registro_f)
            if not a.sin_detector and detector["p"].poll() is not None:
                print(f"[{datetime.now():%H:%M}] ⚠️  Se cerró el detector: reiniciándolo…", flush=True)
                encender_detector()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
