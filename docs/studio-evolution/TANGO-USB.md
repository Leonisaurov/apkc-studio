# A2.4-b: USB mediante Tango, Wi-Fi después

El propietario reabrió el desarrollo. La falta de un dispositivo de pruebas solo limita la validación física; no bloquea arquitectura, adaptador ni pruebas con simulaciones.

- En Studio: destino explícito USB, no sustituye al simulador. Local posee TargetRegistry/RunController; Dots posee un adaptador independiente. Reutilizar cualquier implementación existente antes de incorporar Tango. No alterar el emulador, el compilador Web ni los pins de producción.
- Primera entrega: Chromium de escritorio, origen seguro, elección WebUSB iniciada por el usuario y aprobación normal de depuración en Android. Identidad ADB de sesión, en memoria; no localStorage/IndexedDB por defecto: Studio y Emulador comparten origen en Pages. Limpieza al desconectar o abandonar el flujo.
- Solo instalar la APK ya construida y verificada de ese proyecto. Antes de instalar, confirmar dispositivo, paquete, APK y su huella. Si el dispositivo cambia, se desconecta o se revoca el permiso, invalidar esa confirmación. Sin consola ADB expuesta, instalación transparente, reinstalación automática ni operaciones sobre otros dispositivos.
- Una desconexión tras iniciar el envío es «No se pudo confirmar», no éxito ni reintento sin una nueva decisión. Si Android devuelve una incompatibilidad de firma, mostrarla; no desinstalar ni borrar datos por defecto. Una respuesta tardía no altera una sesión nueva.
- Gates antes de conectar hardware: permisos denegados, dispositivo cambiado, dos sesiones, desconexión antes/durante, recibo tardío, memoria/limpieza, mismo digest desde Studio hasta el adaptador. Verificar procedencia, versión y licencia de la biblioteca y no usar CDN en runtime. Probar sin USB físico primero.
- Gate físico posterior, consentido: APK de contador con marca visible, Chrome/Edge escritorio (Linux/Windows/macOS donde disponibles), conflicto de firma y desconexión; OTG Android con otro teléfono aparte. No afirmar esos resultados sin la prueba.
- Wi-Fi tras USB: explorar el emparejamiento oficial de Android mediante ayudante local limitado al dispositivo/instalación autorizados, no un proxy ADB genérico. Sin dependencia para la primera entrega.
