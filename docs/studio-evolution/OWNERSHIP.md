# Propiedad y contratos

- Studio: shell, router, comandos, documentos/proyecto, UX de SDK, adapters de build y destinos. El almacén existing /proyecto y el buffer siguen siendo fuente de verdad en A1.1; no introducir migración.
- Emulator: `laboratorio/shared-emulator.mjs`, sesión v1, superficie, reproductor, campo editable, menú, locale, renderer y `android-diseno/`, inventario Go, compartir archivos. Mantener representación explícita de capacidades. Studio consume pin/sincronizador en lugar de editar espejos.
- Web: toolchain Go/WASM, compilador, recursos, DEX, firma, generación/catalogación de SDK. No escribir ni mover los pins en A1.1.
- WebADB: frente externo ya existente, controlado por su responsable. No crear un cliente alternativo ni contactar sistemas o dispositivos. Diseño futuro en Studio solo por interfaz de destino y capacidades acordadas.
- Local: candidato a A2.1 después de A1.1; rutas nuevas preferidas y caracterización. No comenzar un cambio compartido en pestana/vistas/index sin arbitraje en el board.
