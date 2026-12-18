#!/usr/bin/env python3
"""Extract the exact Google API 34 test fixture from a caller-supplied official ZIP."""
import hashlib
from pathlib import Path
import sys
from zipfile import ZipFile

ZIP_SHA = "16fdb74c55e59ae3ef52def135aec713508467bd56d7dabcd8c9be31fa8b20f3"
JAR_SHA = "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"
JAR_PATH = "android-34/android.jar"
JAR_BYTES = 26_361_808
BLOCK = 1 << 20


def extraer(fuente: Path, destino: Path):
    with fuente.open("rb") as entrada:
        if hashlib.file_digest(entrada, "sha256").hexdigest() != ZIP_SHA:
            raise ValueError("El ZIP no coincide con la huella del proveedor API 34.")
        entrada.seek(0)
        with ZipFile(entrada) as archivo:
            candidatos = [item for item in archivo.infolist() if item.filename == JAR_PATH]
            if len(candidatos) != 1 or candidatos[0].file_size != JAR_BYTES:
                raise ValueError("Entrada android.jar ausente, duplicada o de tamaño inesperado.")
            resumen = hashlib.sha256()
            escrita = 0
            # Never overwrite a previous fixture, follow a destination symlink or
            # leave unverified bytes behind after a failed extraction.
            salida = destino.open("xb")
            try:
                with salida, archivo.open(candidatos[0]) as jar:
                    while bloque := jar.read(BLOCK):
                        escrita += len(bloque)
                        if escrita > JAR_BYTES:
                            raise ValueError("Entrada mayor de lo esperado.")
                        resumen.update(bloque)
                        salida.write(bloque)
                if escrita != JAR_BYTES or resumen.hexdigest() != JAR_SHA:
                    raise ValueError("El JAR extraído no coincide con el catálogo.")
            except BaseException:
                destino.unlink(missing_ok=True)
                raise


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Uso: sdk34-fixture.py <ZIP oficial API34> <archivo nuevo android.jar>")
    try:
        extraer(Path(sys.argv[1]), Path(sys.argv[2]))
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from error
