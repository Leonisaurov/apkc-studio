#!/bin/sh
# Oráculo del diagnóstico de imagen real (Vista previa vs Emulador).
# Compila con el MISMO comando que studio/e2e.sh:120-124 y pasa cada APK por apkc preview.
# Todos los artefactos viven en disco, bajo ~/.cache/apkc-web/imagen-diag/.
set -eu
BASE="$HOME/.cache/apkc-web/imagen-diag"
APKC="$HOME/.cache/apkc-web/apps-ejemplo/apkc"
JAR="/home/leonisauro/opt/android-sdk/platforms/android-34/android.jar"
KS="$HOME/.cache/apkc-web/apps-ejemplo/debug.keystore"
PREVIEW="$HOME/.cache/apkc-web/xml-g/apkc-preview-fresco"
FOTO="$BASE/foto-real.jpg"
V="$BASE/variantes"
mkdir -p "$V"
cp -f "$HOME/.cache/apkc-web/xml-g/fixture/res/layout/main.xml" "$BASE/main-con-src.xml"

# --- preparar la imagen real en cuatro formatos -------------------------------------------------
python3 - "$FOTO" "$BASE" <<'PY'
import sys
from PIL import Image, ImageDraw
foto, base = sys.argv[1], sys.argv[2]
im = Image.open(foto).convert("RGB")
# recorte cuadrado de 302x302 para que el ImageView de 120dp no estire demasiado
lado = min(im.size)
caja = ((im.width - lado)//2, (im.height - lado)//2,
        (im.width - lado)//2 + lado, (im.height - lado)//2 + lado)
im = im.crop(caja)
im.save(base + "/foto-real.png")
# PNG con transparencia: esquina superior izquierda transparente
rgba = im.convert("RGBA")
d = ImageDraw.Draw(rgba)
d.ellipse((0, 0, lado//2, lado//2), fill=(0, 0, 0, 0))
rgba.save(base + "/foto-alpha.png")
im.save(base + "/foto-real.webp", "WEBP", quality=90)
print("foto real: %dx%d -> png=%d bytes alpha=%d bytes webp=%d bytes" % (
    im.width, im.height,
    __import__("os").path.getsize(base + "/foto-real.png"),
    __import__("os").path.getsize(base + "/foto-alpha.png"),
    __import__("os").path.getsize(base + "/foto-real.webp")))
PY

preparar() { # $1 nombre, $2 fichero imagen (o "-" para sin imagen)
  nombre="$1"; imagen="$2"
  rm -rf "$V/$nombre"
  cp -a "$HOME/.cache/apkc-web/xml-g/fixture" "$V/$nombre"
  rm -rf "$V/$nombre/build"
  rm -f "$V/$nombre/res/drawable/"*
  if [ "$imagen" != "-" ]; then
    case "$imagen" in
      *.jpg) ext=.jpg ;; *.webp) ext=.webp ;; *) ext=.png ;;
    esac
    cp "$imagen" "$V/$nombre/res/drawable/foto$ext"
  fi
}

compilar() { # $1 directorio
  (cd "$1" && tcr -t 3m "$APKC" build --linker go --compiler go \
    --android-jar "$JAR" --sdk-version 34 --codename 14 --keystore "$KS") \
    > "$BASE/build-$2.log" 2>&1
}

for caso in jpg-real png-real png-alpha webp-real; do
  case "$caso" in
    jpg-real) imagen="$BASE/foto-real.jpg" ;;
    png-real) imagen="$BASE/foto-real.png" ;;
    png-alpha) imagen="$BASE/foto-alpha.png" ;;
    webp-real) imagen="$BASE/foto-real.webp" ;;
  esac
  preparar "$caso" "$imagen"
  if compilar "$V/$caso" "$caso"; then estado=OK; else estado=FALLO; fi
  cp "$V/$caso/build/app.apk" "$BASE/$caso.apk" 2>/dev/null || true
done

# El caso del APK viejo: se compila SIN src y SIN imagen; después se editan los dos a mano.
preparar sin-recompilar -
cat > "$V/sin-recompilar/res/layout/main.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:gravity="center">
    <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="Foto O9"/>
    <ImageView
        android:id="@+id/foto"
        android:layout_width="120dp"
        android:layout_height="120dp"/>
</LinearLayout>
XML
if compilar "$V/sin-recompilar" sin-recompilar; then estado=OK; else estado=FALLO; fi
cp "$V/sin-recompilar/build/app.apk" "$BASE/sin-recompilar.apk" 2>/dev/null || true
cp "$BASE/main-con-src.xml" "$V/sin-recompilar/res/layout/main.xml"
cp "$BASE/foto-real.png" "$V/sin-recompilar/res/drawable/foto.png"

# --- medir ---------------------------------------------------------------------------------------
OUT="$BASE/mediciones.txt"
: > "$OUT"
for caso in jpg-real png-real png-alpha webp-real sin-recompilar; do
  apk="$BASE/$caso.apk"
  {
    echo "=== $caso ==="
    echo "[build] $(grep -o 'finished\|no esta entre los recursos[^ ]*' "$BASE/build-$caso.log" 2>/dev/null | head -1 || echo '?')"
    if [ ! -f "$apk" ]; then echo "[apk] ninguno"; echo "[json] (sin apk)"; continue; fi
    echo "[apk] $(sha256sum "$apk" | cut -c1-16)"
    echo "[zip] $(unzip -l "$apk" | grep -i 'res/drawable/' | awk '{print $4}' | tr '\n' ' ')"
    "$PREVIEW" preview "$apk" > "$BASE/modelo-$caso.json" 2> "$BASE/modelo-$caso.err" || true
    python3 - "$BASE/modelo-$caso.json" "$BASE/modelo-$caso.err" <<'PY'
import json, sys
j, e = sys.argv[1], sys.argv[2]
try:
    m = json.load(open(j))
except Exception:
    print("[json] ILEGIBLE: " + open(e).read()[:200].replace("\n", " ")); raise SystemExit
def rec(n):
    if not isinstance(n, dict): return None
    if n.get("tipo") == "ImageView": return n
    for h in n.get("hijos", []):
        r = rec(h)
        if r: return r
    return None
n = rec(m.get("raiz", {}))
im = n.get("imagen") if n else None
print("[json] ImageView=%s imagen=%s" % (bool(n), bool(im)))
print("[nodo] rect=%s recurso=%s" % (n.get("rect") if n else None, n.get("recurso") if n else None))
if im:
    px = im.get("pixeles", [])
    print("[imagen] ancho=%s alto=%s densidad=%s npix=%s muestra=%s" % (
        im.get("ancho"), im.get("alto"), im.get("densidad"), len(px), px[:3]))
print("[avisos] %s" % str(m.get("Ejecucion", {}).get("Avisos", ""))[:180])
PY
  } >> "$OUT"
done
cat "$OUT"
