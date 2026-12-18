# Empaquetado local de Tango para APKC Studio
En este directorio, con Node 24 y npm:
```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```
La instalación de dependencias requiere npm; el módulo generado no descarga nada al importarse. Conserva juntos `dist/tango-usb.mjs` y `dist/TANGO-LICENSES.txt`. No se publica desde esta rama. esbuild se usa solo para empaquetar y su binario opcional se instala con npm, sin ejecutar scripts de paquetes.

Se fijan Tango ADB 2.6.4, WebUSB 2.3.2 y Android Bin 2.1.0, más las dependencias transitivas e integridades. Referencia: [Tango v2.6.4](https://github.com/yume-chan/ya-webadb/releases/tag/v2.6.4), commit `cdc74fa6b14313ae38c3136f32cf5b0a153a20f0`. El bundle incluye el gestor WebUSB ya fijado y la sesión de instalación mediante un adaptador acotado. La creación del módulo no lee USB ni pide permisos. La selección requiere un clic real, un contexto seguro y activación del usuario; la credencial es efímera. No se exporta shell ni dispositivo crudo. Este módulo aún no se ofrece en la interfaz de Studio: la entrada de instalación debe quedar detrás de la confirmación y el verificador de APK de Studio. Las pruebas usan transportes inertes, no un teléfono.

La fachada de navegador recibe un verificador obligatorio e independiente: debe confirmar los bytes, el SHA-256 y el paquete. No incluye un verificador permisivo. Un clic de selección no autoriza instalación: se requiere otro clic explícito para la propuesta, que se consume una vez y queda invalidada si cambia la APK, se cierra el diálogo, se cambia de sesión o se desconecta el teléfono. Studio todavía no enchufa este módulo a su BuildService ni a su UI.

`recibo-build.mjs` es el puente que debe invocar el host desde la publicación exitosa de BuildService, con los bytes capturados bajo candado. Fija el paquete leído del APK, exige que el artefacto pertenezca a la ejecución verificada, y vuelve a cotejar los bytes en la preparación USB. No toma la última APK ni relee una ruta de build reemplazable. `iniciar` o `invalidar` deben enlazarse al ciclo de compilación/proyecto para que cambien tanto el recibo como el consentimiento. La prueba del puente no monta esta llamada en Studio.

Prueba compuesta de publicación y diálogo (Chromium, sin USB): pasar como primer
argumento la raíz exacta de Studio que contiene `servicio-build.mjs` y
`catalogo-sdk.mjs` a `node tools/tango-usb/prueba-flujo-build.cjs <studio>`.
Usa bytes, veredicto de firma y dispositivo de prueba. Prueba la huella real
y el flujo de publicación, no la criptografía de firmas, ADB ni un teléfono.

Para repetir el traspaso con una APK real ya generada y verificada por Studio:
`AAPT2=/ruta/aapt2 node tools/tango-usb/prueba-flujo-build.cjs <studio> <app.apk>`.
AAPT2 lee el nombre del paquete; la prueba compara SHA-256 y longitud de lo que recibe
el instalador simulado, también tras intentar registrar una copia alterada.
El veredicto del verificador en este fixture y el instalador siguen simulados.
