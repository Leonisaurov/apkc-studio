"""Actualizar la UI de Emulador desde un commit exacto, sin red ni publicación."""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess

STUDIO = Path(__file__).resolve().parents[2]
WORKFLOW = STUDIO / ".github/workflows/github-pages.yml"
BUILD = STUDIO / ".github/scripts/pages-build.sh"
EVOLUTION_PIN = STUDIO / ".github/emulator-evolution-pin.txt"
RUTAS = {
    "shared-emulator.mjs": "shared-emulator.mjs",
    "campo-editable.js": "campo-editable.js",
    "archivo-compartido.mjs": "archivo-compartido.mjs",
    "panel-archivo-compartido.mjs": "panel-archivo-compartido.mjs",
    "android-reproductor.mjs": "android-reproductor.mjs",
    "android-session.mjs": "android-session.mjs",
    "android-superficie.mjs": "android-superficie.mjs",
    "desplazamiento-guardado.mjs": "desplazamiento-guardado.mjs",
    "marco-guardado.mjs": "marco-guardado.mjs",
    "pantalla-marco.js": "pantalla-marco.js",
    "permisos-simulados.mjs": "permisos-simulados.mjs",
    "vendor/lienzo.js": "lienzo.js",
    "vendor/vista-previa.js": "vista-previa.js",
    "menu-app.js": "menu-app.js",
    "locale-app.js": "locale-app.js",
    "perfil-invitado.mjs": "perfil-invitado.mjs",
    "metodos-dex.mjs": "metodos-dex.mjs",
}
DISENO = (
    "index", "vista-xml", "layout-editor", "xml-editor", "autocompletado-datos", "geometria",
)
SHA = re.compile(r"[0-9a-f]{40}")
PIN = re.compile(r"(repository: Leonisaurov/apkc-emulador\n\s+ref: )([0-9a-f]{40})(\n\s+path: emulator-ui\n)")


def git(repo, *args):
    return subprocess.check_output(["git", "-C", repo, *args])


def preparar(repo, commit, comprobar, evolucion=False):
    if SHA.fullmatch(commit) is None or git(repo, "cat-file", "-t", commit).strip() != b"commit":
        raise ValueError("Indica el SHA completo de un commit de APKC Emulador")
    workflow = WORKFLOW.read_text()
    build = BUILD.read_text()
    pin = list(PIN.finditer(workflow))
    if len(pin) != 1:
        raise ValueError("No se encontró exactamente un pin para emulator-ui")
    fuente = {}
    for origen, destino in RUTAS.items():
        datos = git(repo, "show", f"{commit}:laboratorio/{origen}")
        datos.decode("utf-8")
        if not datos or b"\0" in datos:
            raise ValueError(f"El archivo del componente no es texto: {origen}")
        fuente[STUDIO / destino] = datos
        variable = '$module' if origen == "shared-emulator.mjs" else f'$shared_dir/{origen}'
        patron = r'[0-9a-f]{64}(?= "' + re.escape(variable) + r'")'
        hashes = re.findall(patron, build)
        if len(hashes) != 1:
            raise ValueError(f"No se encontró exactamente un hash para {origen}")
        local = (STUDIO / destino).read_bytes()
        if not comprobar and local != datos and hashlib.sha256(local).hexdigest() != hashes[0]:
            raise ValueError(f"{destino} tiene cambios locales fuera de la revisión previa")
        build = re.sub(patron, hashlib.sha256(datos).hexdigest(), build, count=1)
    # Package-owned modules use the commit itself as the lock. The Studio
    # checkout retains byte-identical snapshots for offline and local builds.
    for nombre in DISENO:
        ruta = f"android-diseno/{nombre}.mjs"
        destino = STUDIO / ruta
        datos = git(repo, "show", f"{commit}:laboratorio/{ruta}")
        datos.decode("utf-8")
        if not datos or b"\0" in datos or destino.is_symlink() or destino.parent.is_symlink():
            raise ValueError(f"No es un módulo válido: {ruta}")
        if not comprobar and destino.exists() and destino.read_bytes() != datos:
            try:
                anterior = git(str(STUDIO), "show", f"HEAD:{ruta}")
            except subprocess.CalledProcessError as err:
                raise ValueError(f"{ruta} existe fuera de la instantánea anterior") from err
            if destino.read_bytes() != anterior:
                raise ValueError(f"{ruta} tiene cambios locales; edítalo en APKC Emulador")
        fuente[destino] = datos
    if evolucion:
        if EVOLUTION_PIN.is_symlink() or (EVOLUTION_PIN.exists() and
                (not EVOLUTION_PIN.is_file() or not re.fullmatch(r"[0-9a-f]{40}\n", EVOLUTION_PIN.read_text()))):
            raise ValueError("El pin de evolución no es un SHA literal")
        return {**fuente, EVOLUTION_PIN: (commit + "\n").encode(), BUILD: build.encode()}
    actualizado = PIN.sub(lambda m: m[1] + commit + m[3], workflow)
    return {**fuente, WORKFLOW: actualizado.encode(), BUILD: build.encode()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("emulador", help="checkout local de APKC Emulador")
    parser.add_argument("commit", help="SHA de 40 caracteres del commit de Emulador")
    parser.add_argument("--check", action="store_true", help="falla si hay divergencias, sin escribir")
    parser.add_argument("--evolution-only", action="store_true", help="valida o fija solo el candidato de integración; no modifica Pages")
    args = parser.parse_args()
    try:
        archivos = preparar(args.emulador, args.commit, args.check, args.evolution_only)
        cambios = [(p, datos) for p, datos in archivos.items() if not p.is_file() or p.read_bytes() != datos]
        if args.check and cambios:
            parser.exit(1, "Divergencia: " + ", ".join(str(p.relative_to(STUDIO)) for p, _ in cambios) + "\n")
        for path, datos in cambios:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(datos)
        print(f"UI compartida: {args.commit} ({len(cambios)} cambios)")
    except (ValueError, OSError, subprocess.CalledProcessError) as err:
        parser.exit(1, f"No se pudo sincronizar el componente: {err}\n")


if __name__ == "__main__":
    main()
