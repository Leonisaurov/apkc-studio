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

## WASM reconstruido del candidato

Se materializó el emulador `76acb21b7839ad1dc692ac43181f8c351b6e51f9` en el candidato Web
`a6f7cffdaa035007ff8271febed7c4631d1186c3`, se ejecutó el build WASM con Go 1.24.0 y se empaquetó
con `tools/sitio.sh` más el stub API34 ya verificado. El paquete local tuvo 75 archivos; el ZIP mide
15,082,903 bytes y su SHA-256 es `df188ad1cf8a8b1a0c8b216acfdefa8332ae8c1262fd5a4f8a5421b43a6fa25f`.
El WASM mide 14,922,020 bytes y su SHA-256 es
`23fd7ce2a765d3cc8bc5eb851b3ce64aca16c1c19882760f02097b89d32878cf`.

```bash
$ APKC_WASM=/tmp/apkc-inventory-apkc.wasm APKC_GOROOT=/workspace/apkc-release-bundle-work/sdk/go ANDROID_STUB_JAR=/workspace/apkc-release-bundle-work/native-ci-evidence/APKC-API34-native-qualification-dba71ada/stubs/android-stub-34-candidate.jar sh tools/sitio.sh /tmp/apkc-inventory-site
wasm_exec: sha256 0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14 (go go1.24.0) OK
sitio: /tmp/apkc-inventory-site (75 ficheros, version ef4c356003ed)
zip: /tmp/apkc-inventory-site.zip (15082903 bytes)
exit=0
```

En Chromium, un fetch directo al WASM servido devolvió HTTP 200, tamaño y SHA iguales al
`wasm-manifest.json`. Sin embargo, al abrir una APK, el worker todavía falló con
`no se pudo bajar un apkc.wasm íntegro`; la prueba de lifecycle/instaladas con el WASM recién
construido quedó roja y no se considera cerrada. El perfil headless registró las solicitudes de la
página, pero no obtuvo eventos de red del worker; el fallo exacto dentro del worker sigue pendiente.
El mismo gate del Studio pasó con el WASM API34 previamente verificado (`prueba del launcher: todo
en orden`, incluyendo dos APK, relaunch, energía, reinicio y recarga). No se publicó ni se desplegó
este paquete local.

Se corrigió la instrumentación CDP para adjuntarse automáticamente al Dedicated Worker y recoger
`Network.requestWillBeSent`, `responseReceived`, `loadingFinished` y el cuerpo de respuesta. Un
primer intento omitió `SITIO_DIR` y recibió `no existe` al leer el manifiesto; ese intento no cuenta.
Con el paquete correcto, el worker informó entorno seguro, `crypto.subtle` y
`DecompressionStream`. CDP recogió cuerpos íntegros del worker en la pasada sin bypass del SW:
manifiesto 197 bytes, gzip 5,971,870 bytes y WASM 14,922,020 bytes, todos con HTTP 200; los dos
últimos corresponden a los tamaños declarados. La pasada de diagnóstico controlada también probó
`Network.setBypassServiceWorker` en la sesión del worker y vio los mismos cuerpos exactos; aun así
el preview rechazó el binario como no íntegro. Esto descarta un cuerpo truncado observado por CDP,
pero todavía no identifica qué predicado interno de `hospedador.js` lo rechaza. El arrastre, registro
y lifecycle con este WASM se mantienen rojos; no se cerró el gate y no se publica este candidato.

Comando de la pasada CDP controlada (el flag solo cambia la intercepción del SW durante esta prueba):

```bash
$ SITIO_DIR=/tmp/apkc-inventory-site APKC_TEST_BYPASS_SW=1 APKC_WASM=/tmp/apkc-inventory-apkc.wasm APK_EJEMPLO=/workspace/apkc-release-bundle-work/fixtures/hola/build/app.apk GOROOT=/workspace/apkc-release-bundle-work/sdk/go PREFIX=/tmp/apkc-inventory-browser CHROME_BIN=/usr/bin/chromium LAUNCHER_SERVIDOR_PORT=18815 LAUNCHER_CDP=19381 node prueba-launcher.js
  FALLA el arrastre directo entrega un modelo crudo — no llegó el modelo del arrastre
  FALLA el lateral del Editor refleja la APK registrada con el mismo hash — {"filas":0,"estado":""}
  FALLA la última APK persistida puede usarse, apagarse/encenderse y reiniciarse — no se pudo bajar un apkc.wasm íntegro
exit=1
```

En esa pasada, el test imprimió además las trazas worker/page con status, `fromServiceWorker`,
`requestId`, initiator, bytes recuperados por CDP y capacidades del worker. La suite terminó roja
por el rechazo arriba; los checks siguientes de lifecycle que dependen de una preview ejecutable no
son evidencia de que el binario se haya iniciado.
