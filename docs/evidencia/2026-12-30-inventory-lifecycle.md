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
