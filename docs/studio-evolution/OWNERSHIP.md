# Propiedad y contratos

- Studio: shell, router, comandos, documentos/proyecto, UX de SDK, adapters de build y destinos. El almacén existing /proyecto y el buffer siguen siendo fuente de verdad en A1.1; no introducir migración.
- Emulator: `laboratorio/shared-emulator.mjs`, sesión v1, superficie, reproductor, campo editable, menú, locale, renderer y `android-diseno/`, inventario Go, compartir archivos. Mantener representación explícita de capacidades. Studio consume pin/sincronizador en lugar de editar espejos.
- Web: toolchain Go/WASM, compilador, recursos, DEX, firma, generación/catalogación de SDK. No escribir ni mover los pins en A1.1.
- WebADB: vía USB reabierta por el propietario. Dots posee la integración de Studio con Tango o un adaptador externo existente; Local conserva TargetRegistry/RunController. No duplicar un cliente ADB. USB primero; Wi-Fi aparte. La validación física requiere aparato de prueba y consentimiento en navegador y Android.
- Local: candidato a A2.1 después de A1.1; rutas nuevas preferidas y caracterización. No comenzar un cambio compartido en pestana/vistas/index sin arbitraje en el board.
