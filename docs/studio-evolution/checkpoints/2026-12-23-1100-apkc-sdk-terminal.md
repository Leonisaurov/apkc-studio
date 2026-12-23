# Checkpoint 2026-12-23 11:00 UTC

## Studio — candidato acumulativo, no despliegue
La integración estable sigue en `a011f0d7ea36455ae0118cdda6f152fc797c11c4`. Candidato `d2ca17b34123b441d37ff9c295d560f6377de4f3`, árbol `7299ba6b5668f46d46f7ed1b444b9df3b9e2338f`, reúne paleta, declaraciones XML, responsive 768 px, selector SDK verificado por proyecto y corrección de escrituras redundantes en inspector. Comprobaciones locales reales: tablet 20 ciclos, SDK touch/desktop, dos UUID separados, diálogo obsoleto rechazado y 38 cambios de modo sin render redundante (8 dibujos al entrar a Diseño y 8 expansiones del inspector sin dibujo adicional). CI básico [51311196499](https://github.com/Leonisaurov/apkc-studio/actions/runs/51311196499) correcto; evolución [51311196534](https://github.com/Leonisaurov/apkc-studio/actions/runs/51311196534) aún en curso; no promoción hasta confirmar todos los gates anteriores y nuevos.

## Emulator — foco y teclado validados
Fuente canónica candidata `50ec6703fb77f1e23ac7fadb537801e1b0078334`, árbol `5268bdcff50fc68b0c3bbdab040bf36228e85e51`: Shift+Escape devuelve foco al control host visible, sin alterar Tab/Shift+Tab/Escape del invitado. [CI completa 51311521405](https://github.com/Leonisaurov/apkc-emulador/actions/runs/51311521405) correcta en escritorio y táctil, incluidos gates anteriores. Candidato separado únicamente de harness `e6a56d56931fd03e2a472a1ccfb5cb66d998c450`, CI [51314598265](https://github.com/Leonisaurov/apkc-emulador/actions/runs/51314598265) pendiente. No cambio de producto en dicho candidato. Pin de Studio se actualizará tras la validación acumulativa.

## Web — verificación privada
Se validaron 66 casos de excepciones Java en Wasm contra javac en dos SDK, y las declaraciones históricas API27–30 acreditadas por fuentes originales. La API32 dispone de 4.040 declaraciones throws acreditadas mediante grafo de fuentes; regeneración moderna pendiente de prueba. Nueva composición de correcciones del compilador construyéndose y regresión de la composición anterior aún ejecutándose. No publicar SDK ni binarios ni modificar catálogo.

## Coordinación
APKC Studio, Emulator y Web exclusivamente. Dispositivos externos y WebADB fuera de este bloque. Próximo: cerrar CI acumulativo, probar composición Web y su regresión, validar cobertura Android con APK real, y resolver navegación Java A5.2 conservadora. Sin main ni Pages.
