# Apps instaladas y ciclo del emulador

Prueba local del candidato Studio `fix/emulator-app-inventory-lifecycle`, basado en
`ea8904cd562f2b4ae8bec50e1963fb4826c87ff0`. No modifica el preview publicado.

## Hallazgo y cambio

Cuando el manifiesto OPFS no tenía fichas válidas, `romDeManifiesto` omitía `apps`. El emulador
conserva seis paquetes antiguos de compatibilidad cuando el campo falta; por eso una sesión sin
instalaciones podía mostrar paquetes que no estaban en el registro real. Studio ahora serializa
`apps: []` en el caso vacío. La ROM sigue llevando solo paquetes y etiquetas medidos al importar
APKs válidas. El mismo registro se muestra también junto a la vista dividida del Editor; Editor,
Pantalla y Aplicaciones comparten OPFS, candado, acciones y eventos.

El emulador toma el mismo inventario de la ROM para `getInstalledPackages` y
`getInstalledApplications`; `getApplicationInfo(package, flags)` devuelve la ficha registrada o
`NameNotFoundException` si el paquete no existe. Los campos `sourceDir` siguen siendo rutas
virtuales del preview (`/data/app/<paquete>/base.apk`); no representan archivos Android montados ni
una consulta al PackageManager del sistema anfitrión.

## Verificación

APK de prueba first-party `com.hola.apkcstudio`:

```text
sha256 3d212b1f73a34c7129a5dfa196c712736903bc6c10563d5d03a82392eb6abf64
```

Segunda APK first-party `com.hola.traducido`:

```text
sha256 409728167b412b83f18f339025aff954ef7cda2733dd64324eb8583dd2fe3df1
```

```bash
$ node prueba.js
...
ROM de instaladas (manifiesto -> OPFS -> argv): {"ruta":"/sdk/instaladas/compartido/rom.json","apps":[{"paquete":"com.ejemplo.apk","etiqueta":"ApkShare","actividad":".Main"}],"argv":["preview","--rom","/sdk/instaladas/compartido/rom.json","build/app.apk"]}
...
prueba: todo en orden
exit=0
```

El gate específico de Chromium usa el WASM de API34 previamente verificado y ambas APK first-party:

```bash
$ APKC_WASM=/workspace/apkc-release-bundle-work/locale-qualified/current-wasm/apkc.wasm APK_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/hola/build/app.apk APK_EJEMPLO_2=/workspace/apkc-release-bundle-work/fixtures/traducido/build/app.apk KS_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/debug.keystore GOROOT=/workspace/apkc-release-bundle-work/sdk/go PREFIX=/tmp/apkc-inventory-browser CHROME_BIN=/usr/bin/chromium LAUNCHER_SERVIDOR_PORT=18808 LAUNCHER_CDP=19378 node prueba-launcher.js
...
ok   una sesión vacía entrega apps=[] a PackageManager, sin paquetes de compatibilidad
ok   el lateral del Editor comparte el estado vacío del registro
ok   la última APK persistida puede usarse, apagarse/encenderse y reiniciarse
ok   persistencia: la recarga conserva la ficha y el sha
ok   dos APK first-party aparecen desde PackageManager/registro y en Editor + Pantalla
prueba del launcher: todo en orden
exit=0
```

La puerta Go del submódulo `apkc-emulador` se ejecutó después de materializar exactamente su
commit `76acb21b7839ad1dc692ac43181f8c351b6e51f9` en el árbol de APKC:

```bash
$ XDG_CACHE_HOME=/tmp/apkc-inventory-cache GOCACHE=/tmp/apkc-inventory-gocache GOPATH=/tmp/apkc-inventory-gopath /workspace/apkc-release-bundle-work/sdk/go/bin/go test -count=1 -run 'TestAppsDelJsonAlimentanAlPackageManager|TestRomSinAppsConservaLaListaSembrada' .
ok  github.com/ajinasokan/apkc  0.038s
exit=0
```

El test verifica dos filas registradas, orden, etiqueta, `ApplicationInfo`, ruta virtual, lookup por
paquete y rechazo de paquete inexistente; también verifica que `apps: []` no vuelva a las seis
semillas.

## Límite de esta prueba

No se proporcionó el APK «Chat App Util» del reporte, así que no se afirma haber probado esa app.
Las dos APK first-party prueban registro/persistencia y la lista del Studio; el test Go prueba las
APIs de PackageManager modeladas. No se probó equivalencia con un dispositivo Android físico ni la
lectura de los bytes del APK desde una ruta Android virtual.

## WASM e integridad: causa y cierre local

La primera salida llamada `apkc.wasm` medía 14,922,020 bytes pero comenzaba con `7f 45 4c 46`:
era un ELF de host, porque el build se invocó sin `GOOS=js GOARCH=wasm`. El `wasm-manifest.json`
describía correctamente esos bytes y el worker los rechazó correctamente por cabecera. No era un
fallo de OPFS, gzip ni del SHA. Se reconstruyó con Go 1.24.0 y `GOOS=js GOARCH=wasm`:

```bash
$ GOOS=js GOARCH=wasm CGO_ENABLED=0 GOCACHE=/tmp/apkc-inventory-wasm-gocache GOPATH=/tmp/apkc-inventory-wasm-gopath /workspace/apkc-release-bundle-work/sdk/go/bin/go build -buildvcs=false -trimpath -ldflags='-s -w' -o /tmp/apkc-inventory-apkc-correct.wasm .
$ file /tmp/apkc-inventory-apkc-correct.wasm
/tmp/apkc-inventory-apkc-correct.wasm: WebAssembly (wasm) binary module version 0x1 (MVP)
$ sha256sum /tmp/apkc-inventory-apkc-correct.wasm
2e5ea9e81519587fc0a0961e7a1630de965495f598378590bcad729d5c3182ff  /tmp/apkc-inventory-apkc-correct.wasm
```

El WASM es de 27,561,920 bytes y empieza `00 61 73 6d 01 00 00 00`. `tools/sitio.sh` ahora
falla antes de borrar o crear el destino si `APKC_WASM` no es un módulo WebAssembly 1.0. La prueba
con `/bin/true` (ELF) terminó con `exit=1`, imprimió la cabecera requerida y dejó el destino ausente.
La prueba positiva de empaquetado conservó la cabecera, tamaño y SHA iguales al manifiesto. El
worker conserva las verificaciones de cabecera, tamaño y SHA sin cambios.

`node prueba-integridad-wasm.js` pasó: módulo válido, cabecera alterada con SHA manifiesto propio,
payload alterado bajo cabecera y tamaño correctos, y tamaño esperado incorrecto. La prueba niega
los tres controles negativos. El stub oficial API34 usado en las pruebas mide 3,089,587 bytes y
tiene SHA-256 `520e51f40735aef6864404382b28b2a0e718e1b6dde1a14ee18e9819fd0c6ae1`.

El gate completo de Chromium pasó tanto en servidor con cabeceras como en el modo que simula un
host sin COOP/COEP y corrompe el gzip cacheado. Ambos comandos usaron el WASM anterior, APKs
first-party, el stub API34 y perfiles temporales nuevos:

```bash
$ APKC_WASM=/tmp/apkc-inventory-apkc-correct.wasm APK_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/hola/build/app.apk APKC_COMPOSE_REPRO_APK=/workspace/apkc-release-bundle-work/fixtures/compose-navigation-repro-bb31c50b.apk APK_FIXTURE_I18N=/workspace/apkc-release-bundle-work/locale-fixture-e2e/com.hola.traducido/build/app.apk KS_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/debug.keystore GOROOT=/workspace/apkc-release-bundle-work/sdk/go ANDROID_STUB_JAR=/workspace/apkc-release-bundle-work/native-ci-evidence/APKC-API34-native-qualification-dba71ada/stubs/android-stub-34-candidate.jar PREFIX=/tmp/apkc-inventory-e2e-normal-qualified CHROME_BIN=/usr/bin/chromium STUDIO_SERVIDOR_PORT=18843 STUDIO_PORT=19408 node prueba-pestana.js
102 comprobaciones bien, 0 mal
exit=0

$ SIN_CABECERAS=1 APKC_WASM=/tmp/apkc-inventory-apkc-correct.wasm APK_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/hola/build/app.apk APKC_COMPOSE_REPRO_APK=/workspace/apkc-release-bundle-work/fixtures/compose-navigation-repro-bb31c50b.apk APK_FIXTURE_I18N=/workspace/apkc-release-bundle-work/locale-fixture-e2e/com.hola.traducido/build/app.apk KS_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/debug.keystore GOROOT=/workspace/apkc-release-bundle-work/sdk/go ANDROID_STUB_JAR=/workspace/apkc-release-bundle-work/native-ci-evidence/APKC-API34-native-qualification-dba71ada/stubs/android-stub-34-candidate.jar PREFIX=/tmp/apkc-inventory-e2e-corrupt-final3 CHROME_BIN=/usr/bin/chromium STUDIO_SERVIDOR_PORT=18844 STUDIO_PORT=19409 node prueba-pestana.js
106 comprobaciones bien, 0 mal
exit=0
```

La suite comprueba en Chromium WASM/SDK, persistencia OPFS tras recargar, rechazo de tamper,
compilación y firma de APK de prueba, traducciones `es`/predeterminado/`es-MX`, navegación Compose
en una sola sesión (`Pulsos: 1` → `Detalle 7` → `Volver` con `Pulsos: 1`), y cero peticiones externas.
El gate normal verifica que el artefacto y descriptor recuperados de OPFS conservan los mismos
bytes y SHA. El gate `SIN_CABECERAS=1` envenena el gzip del service worker y verifica la salida
visible de recuperación; en este modo el test no intenta usar OPFS mientras el origen carece de
aislamiento. El `node prueba-launcher.js` de ciclo de vida con dos APKs first-party también pasó
en la compilación correcta (salida `prueba del launcher: todo en orden`, exit 0).

En `prueba-launcher.js` se mantuvo la comprobación exacta de bytes, tamaños, hashes y cabecera,
pero se movió la lectura de los artefactos grandes desde `Runtime.evaluate` a un fetch local de
Node contra el mismo origen. El pase de Chromium de esa evaluación de 27 MB no devolvía un
resultado en 150 s; la descarga del origen funciona y el navegador sigue cargando y ejecutando el
WASM en el worker durante la prueba de ciclo. El gate de Chromium pasó sobre el paquete estático
recién construido: registro vacío, una APK, apagado/encendido, última APK persistida, reinicio,
recarga y dos APKs en PackageManager modelado, Editor y Pantalla. La huella del segundo fixture fue
`869cee29d04eedf95d65bfda6d42bf1f88b81f20ec20ff00ad094c118b14cbca`.

```bash
$ SITIO_DIR=/tmp/apkc-inventory-site-18c85 APKC_WASM=/tmp/apkc-inventory-candidate-18c85.wasm APK_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/hola/build/app.apk APK_EJEMPLO_2=/workspace/apkc-release-bundle-work/locale-fixture-e2e/com.hola.traducido/build/app.apk KS_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/debug.keystore GOROOT=/workspace/apkc-release-bundle-work/sdk/go PREFIX=/tmp/apkc-inventory-launcher-final CHROME_BIN=/usr/bin/chromium LAUNCHER_SERVIDOR_PORT=18850 LAUNCHER_CDP=19414 node prueba-launcher.js
  ok   registro vacío apps=[] para PackageManager
  ok   última APK guardada, energía apagada/encendida y reinicio
  ok   recarga conserva la ficha y el SHA
  ok   dos APK first-party en PackageManager, Editor y Pantalla
prueba del launcher: todo en orden
exit=0
```

La suite nativa Go del emulador pasó desde el módulo `javase` con el toolchain JDK/Go ya fijado:

```bash
$ XDG_CACHE_HOME=/tmp/apkc-inventory-cache GOCACHE=/tmp/apkc-inventory-gocache GOPATH=/tmp/apkc-inventory-gopath /workspace/apkc-release-bundle-work/sdk/go/bin/go test -count=1 ./...
ok  github.com/Leonisaurov/apkc-emulador/javase  0.033s
ok  github.com/Leonisaurov/apkc-emulador/javase/cmd/jar-x11  0.010s
ok  github.com/Leonisaurov/apkc-emulador/javase/internal/browserx11  0.006s
exit=0
```

Esta evidencia es local. La suite hosted del Studio pendiente se ejecuta al empujar el commit de
prueba a la rama de revisión; no se tocó Pages ni se desplegó un paquete rojo.
