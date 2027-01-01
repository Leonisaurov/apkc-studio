# Sesión multi-dispositivo: corte de interfaz y aislamiento

**Base:** branch de revisión del Studio event-driven `b7cbed7ce34cc2f36962ec24dcd7f9af8d489ff0`, cuyo primer padre es la publicación `1a08d762931dc0ad3e649417ad3e05c31a26deac`. Web publicado: `1d1ffc2dd3f15d608ce8e191bb1bd5680b3462b2`. Referencia de Emulator indicada: `c5d87b1dc33b4c0f0bf0a32f3b4db1cec2caf68`. No se cambiaron pins, despliegues ni repositorios ajenos.

## Cambio

La vista Emulador ahora tiene un gestor general de hasta cuatro instancias. Cada instancia recibe una APK elegida localmente, su Worker Android, superficie, controles de pantalla, directorio temporal OPFS y salida de aplicación separados. Añadir una APK no abre conexiones externas. Radio, visibilidad y permisos de Bluetooth empiezan desactivados.

El aislamiento entre dispositivos es el valor por defecto. Antes de crear la primera instancia, el anfitrión puede optar por un entorno Bluetooth virtual compartido; en ese modo el vínculo entre dos instancias necesita una acción explícita del anfitrión. El manager no reutiliza el OPFS del proyecto, su registro de apps ni sus claves. Al retirar la instancia pide cerrar la superficie, termina su Worker y elimina su directorio temporal.

La salida por instancia corresponde a los mensajes que el runtime publica para la app (`System.out`/`Log.*`); no es Android Logcat. USB virtual, LAN/Wi-Fi, procesos del sistema, terminal/ADB e internet/WISP/WebView no se implementan ni se califican aquí. El laboratorio Bluetooth existente permanece accesible como modo avanzado.

## Evidencia y límites

- `node --check multi-emulador.mjs` y `node --check main.js`: pasan.
- `node --test prueba-laboratorio-entornos.mjs prueba-radio-bluetooth-virtual.mjs`: pasa 17/17 tras añadir alta/retiro dinámico; verifica aislamiento por defecto, opt-in compartido, cierre, RFCOMM y GATT entre Workers de prueba.
- `node prueba.js`: falla por la ausencia de `wasm_exec.js` y, en la primera corrida antes de completar la allowlist del shell, por los módulos recién añadidos. No se atribuye ese fallo de artefacto ausente a un pase de integración. Repetir esta prueba después del cambio de shell.
- El intento de navegador previo no calificó runtime: no había WASM con commit fuente verificable ni APKs de fixture disponibles y el cargador falló por `wasm_exec.js` ausente. El archivo WASM local no aporta procedencia suficiente.
- La fuente privada de chat Bluetooth disponible es un starter sin permisos, descubrimiento, sockets ni chat; no hay APK funcional para la prueba real de dos dispositivos. No se afirma descubrimiento, conexión, intercambio ni reconexión de esa app.

Las pruebas de radio verifican el adaptador virtual con Workers de prueba, no la ejecución Android del APK real. Este corte tampoco acredita la referencia exacta de Emulator como WASM ejecutado en esta máquina. La calificación integral de UI y de la app de chat queda pendiente de los artefactos first-party con procedencia y código de app Bluetooth funcional.
