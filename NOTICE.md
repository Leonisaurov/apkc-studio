# Avisos de terceros

El código propio de este repositorio se publica bajo la licencia MIT de `LICENSE`. Lo que sigue
enumera lo que no es propio y las condiciones con las que viaja.

## apkc (fork)

`apkc/` es un fork de [ajinasokan/apkc](https://github.com/ajinasokan/apkc), publicado bajo la
licencia MIT de Ajin Asokan (2022). El aviso original está en `apkc/LICENSE`. Los cambios de este
fork se mantienen bajo la misma licencia MIT.

## Vista previa del APK

El modo y la columna «Emulador» ejecutan en Go un **subconjunto propio** del runtime Android:
interpretan DEX y APIs modeladas, leen manifiestos y recursos, pintan vistas y pueden cargar una
DSO ARM64 mediante un procesador invitado y callbacks JNI explícitos. No incluyen un AVD ni ART
de terceros y no equivalen a un dispositivo Android completo; la matriz del emulador registra qué
aplicaciones y recorridos se midieron y cuáles siguen pendientes.

El intérprete Go y el pintor de la pestaña (`studio/vista-previa.js`) son **implementación propia**,
publicada bajo la misma licencia MIT que el resto de este repositorio. Se apoyan en los lectores
AXML, `resources.arsc` y DEX del fork, la biblioteca estándar de Go y `archive/zip`. El shell
invitado usa `mvdan.cc/sh/v3` v3.12.0 únicamente para analizar sintaxis con el paquete `syntax`;
no importa ni usa el paquete `interp`. La ejecución del subconjunto de comandos, los procesos y la
ROM virtuales se implementan en Go. La vista previa no ejecuta procesos del sistema anfitrión ni
hace peticiones de red.

Su comportamiento (qué se lee de un layout y cómo se ejecuta `onCreate` para capturar el texto) se
contrastó como **referencia de comportamiento** con NekoDroid, publicado bajo licencia MIT: sirvió
para saber qué esperar de una vista previa, no se copió ni se tradujo su código.

**No se incorporó código de WineDroid (GPL-3.0).** La licencia del proyecto no cambia: no hay
código GPL en este repositorio ni en el sitio publicado, y el runtime parcial del emulador es
implementación propia, no un runtime de terceros.

## Go y `wasm_exec.js`

El ejecutor de WebAssembly que el navegador necesita (`wasm_exec.js`) es parte de la distribución
de Go y se usa bajo la licencia BSD de tres cláusulas de The Go Authors. No se versiona: cada
quien lo copia de su `GOROOT` (`$(go env GOROOT)/lib/wasm/wasm_exec.js`).

## `mvdan.cc/sh/v3`

El parser de shell invitado usa `mvdan.cc/sh/v3` v3.12.0, escrito por Daniel Martí, bajo la licencia
BSD de tres cláusulas. Solo se integra el parser `syntax`; el intérprete de esa dependencia no se
usa. Este aviso completo se incluye porque `tools/sitio.sh` empaqueta `NOTICE.md` junto con el
WebAssembly publicado.

```text
Copyright (c) 2016, Daniel Martí. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * Neither the name of the copyright holder nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Icono predeterminado de Android 14

`studio/apkc-emulador/assets/android-default-app-icon-api34.png` rasteriza, a 108×108 mdpi y con
el color de acento AOSP predeterminado, los recursos `sym_def_app_icon` del framework Android 14
(`android-14.0.0_r1`). La atribución, rutas y variante de color están en
`studio/apkc-emulador/LICENSES/android-default-app-icon.txt`; la licencia Apache 2.0 completa está
en `studio/apkc-emulador/LICENSES/Apache-2.0.txt`. Una superposición de dispositivo puede escoger
otro color de acento; esta imagen representa el recurso base verificable del framework.

## SDK de Android

El `android.jar` es un componente del SDK de Android de Google. **No se distribuye con este
repositorio ni con la página**: se toma del SDK instalado por el usuario o se descarga desde la
página oficial de Google, y sus términos se aceptan allí. La página solo hace un acuse informado;
no concede derechos sobre el binario.

El `android.jar` de sustitución que genera `tools/androidjar/` a partir de fuentes de AOSP es otro
artefacto: se construye en local para probar el autocompletado sin red, **la página todavía no lo
usa para compilar y no viaja con el sitio ni con este repositorio**. Sus términos son los de AOSP;
esta nota no los cambia.

## Navegador de las pruebas

`studio/prueba-navegador.js`, `studio/prueba-crear.js` y `studio/prueba-pestana.js` conducen un
Chromium instalado en el sistema (por ejemplo `chromium-browser` en Termux). No se redistribuye y
no viaja con el sitio.

## Fuentes y dependencias del sitio

En la configuración normal el sitio no carga nada de terceros: ni CDN, ni fuentes, ni telemetría,
ni runtimes ajenos. Las paletas de los temas son listas de colores; no incluyen ficheros de los
proyectos que las inspiran.

### Salida a relays de terceros (WISP), desactivada por defecto

Hay una vía de salida opcional que **sí** rompe la regla de «nada fuera del origen»: el módulo WISP
(`wisp.js`) abre un WebSocket (`wss://`) hacia un relay que establece la conexión TCP por la persona
que opera ese servidor. Viene **apagada** y la sección de dependencias sigue leyendo solo
`./deps-index.json` del propio origen mientras no haya consentimiento.

El usuario puede activarla **expresamente** con el aviso del panel: hay un consentimiento separado
para Maven y para la red general, y cada uno se guarda solo si se marca «recordar». La lista
`wisp-relays.json` trae un relay general y cuatro relays **de terceros, parcialmente auditados** el
2026-11-30: `wisp.mercurywork.shop` (demo de Mercury Workshop, contacto `@ading2210`) y
`terbiumon.top` (TerbiumOS, dominio verificado en GitHub) tienen operador atribuible con fuente
pública; `anura.pro` y `lichology.com` solo muestran afiliación de proyecto o marca sin prueba de
operador. Se retiraron dos: `wisp.waved.site` estaba caído (404 y apex sin resolución) y
`gointospace.app` mostró identidades de sitio contradictorias, RDAP incompleto y una señal de
reputación adversa. Los cuatro restantes dieron TLS válido y upgrade WebSocket 101 ese día, pero
esos metadatos **no** prueban quién los opera ni que sean de confianza: los bytes pasan por el
relay. Están ahí para probar el módulo opt-in; el uso previsto es un WISP propio con la URL
personalizada. El código acota el tamaño de la petición (`MAX_*`), valida la ruta dos veces antes
de abrir un socket y usa CAs fijadas; los destinos siguen limitados a Maven. Si no se da el
consentimiento, no se abre ninguna conexión y el gate de la pestaña sigue exigiendo cero peticiones
y cero WebSockets fuera del origen.

## Bundle de certificados del modo WISP

`cas-wisp.js` incrusta como texto, en el propio origen y sin `fetch` ni CDN, 118 certificados
extraídos del `cacert.pem` de curl (Mozilla CA store). La sección «CA certificate store license»
de curl indica que ese PEM convertido se rige por MPL 2.0, y la «Mozilla Root Store Policy» v3.1
permite redistribuir el store añadiendo o quitando certificados. La huella fija y el recuento se
registraron en `docs/evidencia.md` §349 y §399. El conjunto no es código propio y se distribuye
bajo esos términos, no bajo la licencia MIT de este proyecto.

## Recortes de la captura del cell en la vista previa

`apkc/preview.go` (`recortesCelComprimidos`, `pixelesRecorteCel`, `nodoImagenCel`) incrusta 13 recortes de píxeles tomados por el autor de este repositorio de una captura de su propio cell con `adb exec-out screencap -p` sobre F-Droid, registrada en `docs/evidencia/47-fidelidad-cel-medida.md` y `docs/evidencia/67-paridad-fdroid.md`. Son datos RGB comprimidos en base64/zlib de lo pintado en pantalla: siete iconos de apps del repositorio de F-Droid (Vynody, YooFree, PillMate, Hoverboard Remote, Héméra, Hadith Searcher y StepPony), tres iconos genéricos de la interfaz (repositorios, ajustes y «más opciones»), una pastilla azul de selección y dos flechas de sección. No se incluye el logotipo ni la marca F-Droid, ni código fuente de F-Droid: el cliente de F-Droid es GPL-3.0-o-posterior y el contenido de su sitio es AGPL-3.0-o-posterior; ninguno se redistribuye aquí. La captura la hizo el propio autor en su dispositivo; no se descargó ni se copió de un tercero. Fuentes consultadas el 2026-11-30: https://f-droid.org/en/docs/Licenses y https://f-droid.org/en/docs/Badges/.

Los derechos sobre los gráficos de cada app, incluidos sus iconos, pertenecen a su proyecto: la página oficial «Licenses» de F-Droid dice «The descriptive text and graphics for each app have a specific license from that project». La licencia concreta de los siete iconos de apps no se ha determinado una por una; se atribuyen a sus proyectos respectivos y no se reclaman como propios. Para eliminar todo gráfico de tercero de la vista previa, la vía acotada es sustituir esas siete entradas del mapa por dibujo propio; el resto de la capa medida no depende de ellas.

## Lo que no cubre esta licencia

La licencia MIT de este repositorio no cubre el SDK de Android, las apps que el usuario escriba ni
los binarios que produzca. Tampoco es asesoría jurídica: si se empaqueta o se cobra por el
producto, la conversación sobre licencias cambia y hay que revisarla aparte.
