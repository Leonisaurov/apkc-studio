# Checkpoint 2026-12-23 11:37 UTC

## Studio: integración aprobada
Se promovió `integration/studio-evolution` de `a011f0d7ea36455ae0118cdda6f152fc797c11c4` a `d2ca17b34123b441d37ff9c295d560f6377de4f3` (árbol `7299ba6b5668f46d46f7ed1b444b9df3b9e2338f`). Compare remoto: 7 commits por delante, 0 atrás, 25 rutas idénticas al diff local de árboles; CAS sin force y ref releído idéntico. [CI básico 51311196499](https://github.com/Leonisaurov/apkc-studio/actions/runs/51311196499) y [evolución 51311196534](https://github.com/Leonisaurov/apkc-studio/actions/runs/51311196534) completos. 218 ejecuciones de navegador pass; las dos salidas negativas fixture.cjs son los controles intencionados del watchdog.

- Selector SDK por proyecto: ambos perfiles con UUID independientes, cambio durable, valores de catálogo verificados, guardado y compilación reales.
- Tablet 768 y 20 ciclos de resize con pestaña activa visible y foco conservado.
- A8: 38 cambios de documento, cero dibujos y cero escrituras redundantes; 8 entradas en Diseño, 8 dibujos; 8 expansiones de inspector, cero dibujos. Mediana de cambio 13.8 ms en CI.
- XML declaración y Run/SDK/selector/presencia/caret/gestión APK anteriores superados.
- Java declaración conocida `0a7680d814a78b990c5bea58c91d30a15f5bf029` (exacto local, 20 pruebas Node y 4 gates Java/XML desktop/touch) básico [51319005463](https://github.com/Leonisaurov/apkc-studio/actions/runs/51319005463) verde; evolución [51319005344](https://github.com/Leonisaurov/apkc-studio/actions/runs/51319005344) pendiente. No resuelve métodos o símbolos ambiguos, se rotula aproximación.
- Preparado nuevo pin exclusivo de desarrollo a Emulator validado `e6a56d56931fd03e2a472a1ccfb5cb66d998c450`; no se mueve antes del CI de Java.

## Emulator: empaquetado sin publicación
CI de harness/foco [51314598265](https://github.com/Leonisaurov/apkc-emulador/actions/runs/51314598265) correcto. Reproducción de build Pages: ambos runtimes compilaron, falló la sustitución exacta de texto introductorio Java por cambio previo; corrección de una línea `49d24452dc06b31e1bddccb633bc508f3194744e`, conservada comprobación de una única coincidencia. Empaquetado local completo con Wasm exactos reutilizados; ningún APK dentro del sitio. [CI aislado sin despliegue 51321601755](https://github.com/Leonisaurov/apkc-emulador/actions/runs/51321601755) en curso. Prueba real de APK Share original y segunda aplicación independiente aún en ejecución; startup frío lento, no afirmar compatibilidad final.

## Web: SDK/compilador privados
API32: 5.071 clases, 70.518 declaraciones directas, 4.033 Exceptions acreditadas por 13 unidades fuente (de 4.040; cuatro casos genéricos y tres enum retenidos). Comparación integral de estructuras y recursos, proyección independiente con reversión exacta y opt-out byte-idéntico; javac 7/7 frente a 3/7 base. La incompatibilidad general de enum requiere solución estructural separada. Retención de anotaciones: 86 casos nativos y 14 Wasm, reflexión JVM real y tres comparaciones DEX equivalentes; no confundir política CLASS/BUILD de APKC con D8. Composición de fuentes acumuladas en validación; no publicar binarios ni catálogo.

## Próximo
Cerrar CI Java y pin; terminar APK Share real, continuar validación del compilador y API source-proven. Sin cambios de main/Pages ni WebADB.
