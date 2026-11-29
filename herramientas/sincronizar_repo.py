"""
Parkium · herramientas/sincronizar_repo.py
==========================================
Copia el proyecto (carpeta Parkium FEP) al clon local del repositorio de GitHub, con la
MISMA estructura, dejando fuera todo lo privado o pesado. Después se revisa con
`git status` y se sube con un commit, un tag vX.Y.Z y una entrada en CHANGELOG.md.

    python herramientas/sincronizar_repo.py [carpeta del clon]
    (por defecto: C:\\Users\\<usuario>\\Documents\\GitHub\\Parkium)

Lo que se sube está en INCLUIR; dentro de eso se salta lo de EXCLUIR. Al final revisa que
no se haya colado ningún secreto conocido (el del .env, contraseñas de prueba, llaves de servicio).
"""
import fnmatch
import os
import re
import shutil
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESTINO = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.expanduser("~"), "Documents", "GitHub", "Parkium")

INCLUIR = ["app", "servidor", "supabase", "e2e", "herramientas", ".github",
           "package.json", "package-lock.json", "playwright.config.js", ".gitignore",
           "Iniciar servidor Parkium.bat", "README.md", "CHANGELOG.md"]
EXCLUIR = [
    "*/.venv", "*/__pycache__", "*.pyc", "*.pt", "*.log", "*.mp4", "*.webm",
    "app/detector/servicio_config.json",          # lleva los tokens de las cámaras
    "app/detector/pruebas/video", "app/detector/pruebas/precision-*",
    "app/servidor.json",                          # lo escribe el servidor directo en GitHub
    "servidor/funciones.env", "servidor/respaldos",  # respaldos = datos de usuarios
    "supabase/.env", "supabase/functions/.env", "supabase/cuentas-prueba.local.txt",
    "supabase/.temp", "supabase/.branches", "node_modules",
]


def excluido(rel):
    """«*/x» = cualquier carpeta o archivo llamado x; «*.ext» = por nombre; lo demás = ruta (o su contenido)."""
    rel = rel.replace("\\", "/")
    nombre = rel.rsplit("/", 1)[-1]
    for p in EXCLUIR:
        if p.startswith("*/"):
            if fnmatch.fnmatch(nombre, p[2:]):
                return True
        elif p.startswith("*."):
            if fnmatch.fnmatch(nombre, p):
                return True
        elif fnmatch.fnmatch(rel, p) or rel.startswith(p + "/"):
            return True
    return False


def secretos():
    """Textos que nunca deben quedar en el repositorio."""
    lista = []
    env = os.path.join(RAIZ, "supabase", ".env")
    if os.path.exists(env):
        lista += [l.split("=", 1)[1].strip() for l in open(env, encoding="utf-8") if "=" in l and not l.startswith("#")]
    cuentas = os.path.join(RAIZ, "supabase", "cuentas-prueba.local.txt")
    if os.path.exists(cuentas):
        lista += re.findall(r"/\s*(\S+)\s*$", open(cuentas, encoding="utf-8").read(), re.M)
    return [s for s in lista if len(s) >= 8]


# Llaves de servicio de Supabase (armado por partes para que este archivo no se detecte a sí mismo)
PATRON_LLAVES = "sb_" + "secret_" + "|" + r'"role"\s*:\s*"' + "service" + "_role" + '"'


def main():
    if not os.path.isdir(os.path.join(DESTINO, ".git")):
        sys.exit(f"No encontré el clon del repositorio en {DESTINO}")
    # 1) Borra del clon todo lo que no sea .git (el clon queda igual al proyecto)
    #    (menos app/servidor.json: lo escribe el servidor directo en GitHub y se conserva)
    conservar = os.path.join(DESTINO, "app", "servidor.json")
    guardado = open(conservar, "rb").read() if os.path.exists(conservar) else None
    for x in os.listdir(DESTINO):
        if x != ".git":
            ruta = os.path.join(DESTINO, x)
            shutil.rmtree(ruta) if os.path.isdir(ruta) else os.remove(ruta)
    # 2) Copia lo incluido
    copiados = 0
    for item in INCLUIR:
        origen = os.path.join(RAIZ, item)
        if not os.path.exists(origen):
            continue
        if os.path.isfile(origen):
            shutil.copy2(origen, os.path.join(DESTINO, item)); copiados += 1
            continue
        for carpeta, subs, archivos in os.walk(origen):
            rel_c = os.path.relpath(carpeta, RAIZ)
            subs[:] = [s for s in subs if not excluido(os.path.join(rel_c, s))]
            for a in archivos:
                rel = os.path.join(rel_c, a)
                if excluido(rel):
                    continue
                os.makedirs(os.path.join(DESTINO, rel_c), exist_ok=True)
                shutil.copy2(os.path.join(RAIZ, rel), os.path.join(DESTINO, rel)); copiados += 1
    if guardado is not None:
        os.makedirs(os.path.dirname(conservar), exist_ok=True)
        open(conservar, "wb").write(guardado)
    # 3) Ningún secreto conocido
    malos = []
    for carpeta, subs, archivos in os.walk(DESTINO):
        subs[:] = [s for s in subs if s != ".git"]
        for a in archivos:
            ruta = os.path.join(carpeta, a)
            try:
                txt = open(ruta, encoding="utf-8").read()
            except (UnicodeDecodeError, OSError):
                continue
            for s in secretos():
                if s in txt:
                    malos.append(os.path.relpath(ruta, DESTINO))
            if re.search(PATRON_LLAVES, txt):
                malos.append(os.path.relpath(ruta, DESTINO))
    if malos:
        sys.exit("❌ Hay secretos en: " + ", ".join(sorted(set(malos))) + ". No subas nada; revísalo.")
    print(f"✓ {copiados} archivos copiados a {DESTINO}, sin secretos.")


if __name__ == "__main__":
    main()
