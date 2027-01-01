# GATT virtual: coordinador acotado (fase experimental, no publicado)

Base: Studio `7087fb93b72a102f3806668e6d231f47e636b125`,
Emulator `8b9ff759d51461dbdb2761ed9b236ceef19a83a5`, Pages Web
`bc35fd561519ddc90b6cd8a0443973a27cba5606`.

El coordinador reutiliza los puertos privados y titulares de RFCOMM. GATT está
desactivado por omisión, y el laboratorio publicado y el puente del invitado
siguen sin habilitarlo. No se toca Bluetooth físico ni se envía tráfico de red.
La publicidad es explícita, filtrada por visibilidad y permiso ADVERTISE; SCAN
es requerido al descubrir y CONNECT, en ambos extremos más consentimiento
del anfitrión, al conectar. Las capacidades son privadas del puerto cliente.
Retirar un servicio invalida las capacidades de ese servidor; revocar CONNECT,
apagar, cerrar o desvincular invalida las correspondientes conexiones y no
reutiliza identificadores. Revocar ADVERTISE retira la publicidad sin cancelar
una conexión cuyo permiso CONNECT sigue concedido. Las características con
acceso remoto de lectura/escritura se validan antes de publicar; el propietario
puede leer o actualizar su valor. Se limita a 512 bytes por valor (o el límite
menor configurado), número de servicios, características y enlaces compartido
con RFCOMM. Sin fragmentos, notificaciones, indicaciones, autenticación BLE,
atributos duplicados por instancia, MTU ni descriptores en esta fase.

## Medición local

```sh
node --test prueba-radio-bluetooth-virtual.mjs
```

Diez pruebas aprobadas, cero omitidas; cinco de RFCOMM, cinco del coordinador
GATT. Oráculo clásico: 1000 operaciones, 2900 bytes, 119 bloqueos por presión de
cola. Oráculo GATT: semilla 0x3a9c1f71, 100 valores y 1559 bytes; verifica el
valor real en el propietario y en otro cliente autorizado, el rechazo de
escrituras excesivas sin mutar el valor, permisos, alta/baja, capacidades ajenas,
consentimiento y aislamiento entre coordinadores. Las dos pruebas nuevas cubren solicitudes asíncronas, respuesta real del servidor, correlación privada, no duplicación, cancelación, respuesta tardía y revocación. Prueba navegador:
`APKC_BROWSER=firefox node prueba-radio-bluetooth-navegador.cjs` (también
chromium/webkit); añade dos workers con GATT explícito, no un invitado Android.

## Siguiente frontera

El registro guarda valores en memoria; **no equivale al servidor GATT de
Android**. El camino asíncrono ya admite una solicitud pendiente por enlace,
identificadores distintos para cliente y servidor, entrega una sola vez,
respuesta explícita, error, cancelación y plazo (5 s por omisión). Nunca
responde con un valor inventado: la escritura no modifica el valor guardado
sin acción del propietario. Los plazos se comprueban al observar/operar y
la limpieza elimina datos y capacidades. Antes de exponer BluetoothGatt/
BluetoothGattServer se debe conectar este protocolo al scheduler real de
callbacks y errores. Añadir los adaptadores exactos API 34
y dos APK sintéticas reales con permisos y callbacks; validar nativo/WASM,
sin publicar hasta aprobar el gate. La ruta clásica permanece intacta.
