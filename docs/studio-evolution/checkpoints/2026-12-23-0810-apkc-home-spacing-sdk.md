# Checkpoint 23 dic. 08:10 UTC — Inicio, historial, espaciado y SDK

La rama integrada y comprobada de Studio sigue en `967a5eefa239f6f806a30ab189d6936bdc1d62e8`. Ningún despliegue ni modificación de main.

## Studio
- Candidato A4.1/A4.2 `bb82c9032a041905e59e185a1c74bae5a9158681`: selección directa de lienzo, conservación del inspector al volver de Código a Diseño, creación anidada de LinearLayout/FrameLayout/Button. Pruebas focales Chromium de escritorio y táctil aprobadas; entrenamiento de CI básico 51280343497 aprobado; CI evolución 51280343584 pendiente. Viejas aserciones conservadas.
- Candidato acumulado G01/A3.3 `958a05ac9a76f15ea0cf846d89863536051b02b7`: Inicio navega en la misma pestaña, con opción explícita ↗; protege documento clásico, borrador, composición IME y conflictos. A/B, Back/Forward y bytes exactos verificados en Chromium escritorio y táctil, Node 13/13. El historial conserva dirección, desplazamiento y offsets en Undo/Redo; 66+15 pruebas unitarias y escritorio exacto. La prueba táctil focal pasó, pero la CI acumulada debe comprobar el árbol final: básico 51282643603 aprobado y evolución 51282643526 pendiente.
- A3.3 recuperación privada de borradores: escritorio real OPFS verificado con recarga, descarte explícito, aislamiento de A/B y duplicados, conflicto con base cambiada, cuota/IME, guardado y limpieza; táctil pendiente, no incluido en candidato integrado.
- A2.5 Run conectado al build existente y host canónico se desarrolla aparte. Debe respetar identidad/revisión/SDK/huella y jamás ejecutar la APK previa tras error. No WebADB en este lote.

## Emulator
- Fuente candidata A4.4 `caf9e6f2fb431bd5315feca0b208ede8561be751`, árbol verificado: referencias locales @dimen, ejes seguros, retiro explícito de atajos ambiguos, sin cambiar la precedencia heredada. Seis equivalencias RGBA contra valores literales en escritorio/táctil, pruebas Node aprobadas. CI exacta en `d1f81257830d2fd3128640e15b662103ae768902`, run 51283119986 pendiente. Adapter de Studio separado, no promover antes de CI.
- JList X11 privado: nuevos casos focales aprobados; tres antiguas pruebas temporizaron durante la carga y se repiten sin modificar criterios. Combo desktop/touch rerun aprobado. No promover aún.

## Web
- Compilación privada con SDK29 y 30 corregidos para una forma de enum simple de fuente comprobada. Cada API pasó valores y valueOf, Comparable/Enum con DEX idéntico a javac+D8 y tres negativos sin artefacto. Referencia oficial 34 coincidente en positivos; un negativo oficial compareTo(String) fue **incorrectamente aceptado por el compilador**. Investigar selección de métodos bridge/sintéticos con oráculo Java, no ocultar. No afirmar cobertura completa; Paint con constructor y otras formas quedan fuera.
- Declaraciones genéricas de fuente: 21/21 positivos WASM con DEX idéntico, 6/6 límites diferidos explícitos, negativos restantes en ejecución.
- Suite exacta anterior: dos grupos de raíz y ARM64 terminados sin fallo; uno aún activo. No distribuir SDK/JARs ni publicar Web.

## Próximas decisiones
Verificar CI exacta y evidencia de ambos candidatos Studio, promover mediante avance atómico si todos los gates quedan verdes. Después validar Run y recuperación; integrar espaciado canónico con pin exacto; separar fallo real de bridge en Web de la cobertura SDK. Mantener coordinación sin duplicación, exclusivamente APKC.
