# A2.4-b: USB mediante Tango, Wi-Fi después

El propietario reabrió el desarrollo. La falta de un dispositivo de pruebas solo limita la validación física; no bloquea arquitectura, adaptador ni pruebas con simulaciones.

- En Studio: destino explícito USB, no sustituye al simulador. Local posee TargetRegistry/RunController; Dots posee un adaptador independiente. Reutilizar cualquier implementación existente antes de incorporar Tango. No alterar el emulador, el compilador Web ni los pins de producción.
- Primera entrega: Chromium de escritorio, origen seguro, elección WebUSB iniciada por el usuario y aprobación normal de depuración en Android. Identidad ADB de sesión, en memoria; no localStorage/IndexedDB por defecto: Studio y Emulador comparten origen en Pages. Limpieza al desconectar o abandonar el flujo.
- Solo instalar la APK ya construida y verificada de ese proyecto. Antes de instalar, confirmar dispositivo, paquete, APK y su huella. Si el dispositivo cambia, se desconecta o se revoca el permiso, invalidar esa confirmación. Sin consola ADB expuesta, instalación transparente, reinstalación automática ni operaciones sobre otros dispositivos.
- Una desconexión tras iniciar el envío es «No se pudo confirmar», no éxito ni reintento sin una nueva decisión. Si Android devuelve una incompatibilidad de firma, mostrarla; no desinstalar ni borrar datos por defecto. Una respuesta tardía no altera una sesión nueva.
- Gates antes de conectar hardware: permisos denegados, dispositivo cambiado, dos sesiones, desconexión antes/durante, recibo tardío, memoria/limpieza, mismo digest desde Studio hasta el adaptador. Verificar procedencia, versión y licencia de la biblioteca y no usar CDN en runtime. Probar sin USB físico primero.
- Gate físico posterior, consentido: APK de contador con marca visible, Chrome/Edge escritorio (Linux/Windows/macOS donde disponibles), conflicto de firma y desconexión; OTG Android con otro teléfono aparte. No afirmar esos resultados sin la prueba.
- Wi-Fi tras USB: explorar el emparejamiento oficial de Android mediante ayudante local limitado al dispositivo/instalación autorizados, no un proxy ADB genérico. Sin dependencia para la primera entrega.

## Pin y primer corte

- Tango v2.6.4, commit cdc74fa6b14313ae38c3136f32cf5b0a153a20f0, licencia MIT. Versiones verificadas: @yume-chan/adb 2.6.4, adb-daemon-webusb 2.3.2 y android-bin 2.1.0. Evitar el almacén persistente adb-credential-web 2.1.0; conservar lock y avisos al materializar el bundle. Referencias: https://github.com/yume-chan/ya-webadb/releases/tag/v2.6.4 y https://tangoadb.dev/tango/daemon/credential-store/.
- La instalación USB no equivale a lanzar una aplicación. Primera integración: acción separada y resultado «instalada», sin fingir estado de ejecución. El contrato actual de Local pide despliegue y lanzamiento; no cambiarlo a la fuerza. Exponer solo la sesión tipada de instalación; ninguna interfaz de shell o transporte genérico.
- Las referencias remotas revisadas no muestran rama WebADB por nombre. Esto no descarta un checkout externo. Integrar mediante una fachada reemplazable y no iniciar un cliente alterno. A2.4-a necesita validar consentimiento justo antes de entrar al adaptador.

## Primer corte implementado

ee48f4f6c52ebe49c4a376d80b2da561ef5a1f41: almacén en memoria compatible con el contrato de Tango. Dos pruebas Node: PKCS8 RSA normal, generación única dentro de una sesión y claves distintas entre sesiones; cierre antes de que termine la exportación sin que vuelva a quedar disponible. El cierre limpia el búfer que controla el módulo (no garantiza borrar copias internas del navegador). La capa no conecta a USB, no persiste claves en el origen, no monta UI y no integra todavía con TargetRegistry. Siguiente: fachada de instalación con transporte falso y plan de empaquetado fijado; sin hardware.

## Fachada simulada

f5f15054e69c8e814158ca8b137eb0067551c8af, en work/dots/A2.4-tango-usb. Ahora hay una fachada que verifica SHA-256 de un Blob inmutable y exige el resultado positivo del verificador inyectado; una confirmación solo autoriza una tentativa y se invalida por cambio de sesión. Un evento de desconexión viejo no corta una reconexión al mismo dispositivo. Tras iniciar el commit, un recibo ambiguo o una pérdida de conexión dejan «no-confirmado», sin reintento ni comandos de limpieza al destino equivocado. 9/9 con Node (2 de credencial + 7 de fachada inerte); no hay USB real, lógica criptográfica de firma APK, acceso a comandos ni UI. El verificador y transporte reales aún no se conectan.

Revisión independiente 7/7 en archivo del commit f5f1505. Antes de cablear el dispositivo hay que invalidar confirmaciones también al reemplazar build/diálogo, consumir intentos ocupados (sin cola automática), y exigir al adaptador cancelación/limpieza con tiempo acotado. Revocar hoy invalida el resultado pero no cancela por sí solo una promesa del adaptador; no confundir el mock con tolerancia de un equipo real.

f56937cae3112a36aaccadec43d7aa08c5c54eb3 completa el ciclo aislado: cambiar build/diálogo invalida propuestas y dispara la señal de cancelación, un intento ocupado consume su permiso, el aborto se propaga al transporte y una limpieza que no responde vence y obliga a elegir de nuevo. Pasan 12 pruebas Node (incluyendo las dos de credencial); CI 50256347188 y 50256347151 verdes. El futuro adaptador debe respetar AbortSignal y cerrar su transporte; no se afirma un comportamiento físico.

## Adaptador tipado

a2510c8baea1bacd2e9254291a932ace70ec0101: implementado tango-adaptador.mjs, usando solo create / addSplitStream / commit / abandon de la interfaz de sesión de instalación de Tango (fuente fijada https://github.com/yume-chan/ya-webadb/blob/cdc74fa6b14313ae38c3136f32cf5b0a153a20f0/libraries/android-bin/src/pm.ts#L588-L631). Requiere paquete explícito y skipExisting, usa únicamente el Blob de la fachada y admite un uso por vínculo. Pruebas de transporte inerte: 17/17 combinadas; confirma hash/carga, no reemplazo, aborto, limpieza y resultado no confirmado tras desconexión. No importó ni ejecutó Tango, no está montado en el editor, no obtuvo permisos WebUSB de un dispositivo. Siguiente: verificar bundle fijado y conexión de sesión con proveedor simulado antes del gate físico.

CI general y shell del SHA a2510c8: 50260287496 y 50260287485 verdes; los 17 casos específicos fueron ejecutados aparte en Node, no atribuirlos a esos workflows.
