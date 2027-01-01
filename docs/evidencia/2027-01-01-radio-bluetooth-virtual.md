# Bluetooth virtual clásico — transporte de laboratorio, fase 1

**Alcance:** transporte binario RFCOMM virtual entre dispositivos invitados explícitamente por un anfitrión. No es todavía una implementación de `android.bluetooth` en Dalvik, ni un dispositivo físico, GATT/BLE, una impresora real, un despliegue o una función que ya ofrece la interfaz de APKC. No cambia el comportamiento de la vista previa publicada.

## Frontera y pruebas

- Un coordinador por laboratorio, sin red, almacenamiento, radio del host, dispositivos globales ni `BroadcastChannel`. Cada invitado recibe un MessagePort propio. La identidad de origen está asociada al puerto, no a campos de las peticiones.
- Se descubren exclusivamente los otros dispositivos virtuales registrados, encendidos, visibles y autorizados para anunciarse; el solicitante necesita permiso de escaneo. El vínculo necesita una acción explícita del anfitrión antes de conectar.
- Un servicio RFCOMM identificado por UUID admite conexión de un par vinculado. Las operaciones independientes de lectura y escritura tienen capacidad acotada, conservan todos los bytes aceptados en orden, rechazan repetición y escritura cuando se llena la cola, y distinguen espera de EOF.
- La revocación de CONNECT, el apagado, el cierre del listener pendiente, la desvinculación o el retiro del dispositivo invalidan enlaces y eliminan sus colas. El cierre normal del socket deja al interlocutor drenar los bytes aceptados antes de EOF. La dirección local unicast se crea para el laboratorio, nunca se extrae del host.
- La sesión propietaria del puerto debe cerrar el titular en su teardown; las operaciones no se quedan esperando en el coordinador. El puente del intérprete debe implementar la semántica asíncrona de discovery y de los callbacks, así como el bloqueo/cancelación real de streams y accept. No se deben convertir `espera` o cola llena en EOF o éxito falso.

## Evidencia reproducible local

```sh
node --test prueba-radio-bluetooth-virtual.mjs
# 5/5; 1,000 operaciones reproducibles en ambas direcciones
# semilla 0x827a52f1, 2,900 bytes, 119 casos de backpressure
APKC_BROWSER=firefox node prueba-radio-bluetooth-navegador.cjs
APKC_BROWSER=webkit node prueba-radio-bluetooth-navegador.cjs
# 3 Workers en cada motor, contexto COOP/COEP aislado; descubre un único par anunciado
# bytes [0,255,27,64,0,15,128,26,42,1,2,3], EOF, consentimiento y rechazo de enlace ajeno,
# cola llena y repetición verificados. Node/Playwright instalados sólo para la prueba.
```

Próximas etapas: dos superficies Android independientes con puerto de sesión exclusivo; integración de adaptador/discovery/vinculación RFCOMM, callbacks y streams reales del guest; APK sintético cliente/servidor compilado, instalado y ejecutado en ambos emuladores; luego GATT virtual y evaluación separada de acceso BLE físico con consentimiento. Preservar las negativas del adaptador actual cuando no hay laboratorio opt-in. No anunciar compatibilidad con impresoras físicas clásicas a partir de Web Bluetooth.
