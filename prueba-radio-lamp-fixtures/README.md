# Fixtures visuales BLE/GATT

Estas dos APK se compilan durante la prueba, con una clave de depuración desechable. No se distribuyen como binarios.

- `lamp`: Android GATT server con estado de lámpara propio. El interruptor del APK cambia la alimentación localmente. Una lectura GATT devuelve alimentación, color y brillo que mantiene ese servidor.
- `controller`: Android GATT client. «Azul · 50%» no muestra «Confirmado» hasta recibir el callback de escritura y completar una lectura GATT nueva que devuelva exactamente `[1, 1, 50]`. «Leer estado» siempre hace otra lectura; el controlador no conserva ni inventa estado de la lámpara.

Wire format: tres bytes `[alimentación, color, brillo]`; alimentación `0/1`, color `0=blanca` o `1=azul`, brillo `0..100`. El transporte es solo el BLE/GATT virtual del laboratorio APKC; no usa radio física, host Bluetooth ni red externa.
