# Tablero activo

| ID | Estado | Responsable | Alcance / desbloqueo |
|---|---|---|---|
| A0.1 | DONE | Dots | Refs, historia, publicación, pins y fuente de artefacto en BASELINE |
| A0.2 | DONE (baseline reproducible disponible) | Dots, perfil de escritorio local pendiente | CI exacto y gates aislados; Local amplía evidencia host/SDK/visual sin duplicar lo ya probado |
| A0.3 | DONE | Dots | Propiedad, pins y claims. Identidad/ref WebADB pendiente externamente, no bloquea shell |
| A0.4 | DONE | QA read-only | Hallazgos visuales y capturas de prueba; no tocar producto |
| A1.1-a | DONE | Dots | Modelo puro y registro en dc273ab4f4a485f73feb85a3033499a7852202a7; Node 6/6 |
| A1.1-b | DONE | Dots | Router y Atrás/Adelante verificados; integrado como candidato 0477266 |
| A1.1-c | DONE | Dots | Paleta y Guardar probados; CI 50231253785 verde, candidato f40dff26 |
| A1.2 | DONE | Dots | Candidato f183a710 probado en paquete oficial; CI 50233517653 aprobado, integración actual |
| A1.3-a | DONE | Dots | Paleta modal y modo teléfono probados; candidato 2b87c2e8, CI 50233937109 verde; integrado |
| A1.3-b | TODO | Dots / Local según entorno | Teclado de dispositivo y perfiles responsive restantes, no probados aquí |
| A1.3-b-tablet | DONE | Dots | c6ca6fa integrado; CI 50239397169 y 50239397174 exitosos; sin hardware |
| A1.3-c | DONE | Dots | Acceso desde Inicio móvil verificado 320/390, CI 50235599451 e integración caf8dd18 |
| A1.3-d | DONE | Dots | ab708ab integrado; CI 50249600590 y 50249600632 aprobados; sin despliegue |
| A1.4-a | DONE | Dots | Accesibilidad del menú Apariencia y sus tokens, conservar todos los temas |
| A1.4-b | DONE | Dots | Claro y Sistema probados en build local, candidato e2f7838, CI 50235061501 verde; integrado |
| A1.5-a | DONE | Dots | 47506c6 integrado; CI 50236252111 y 50236252066 exitosos, sin despliegue |
| A2.1 | DONE | Local → Dots | 9d2806d integrado; CI 50256555013 y 50256554937 verdes, APK firmada en Chromium, sin deploy |
| A2.2-a | INTEGRADO | Local → Dots | d5e9c93: catálogo, gates y APK API35 comprobados |
| A2.2-b | INTEGRADO | Local → Dots | 49fd73c: dos workflows verdes; OPFS aún separado |
| A2.2-c | INTEGRADO | Local → Dots | 63bf9727: captura y gates CI verdes; integrado tras 50353807151/50353806939 |
| A2.2-d | REVIEW (bloqueo multiventana corregido en `3703562`; APROBAR adversarial ronda 3; candidato Dots `a1499b4` con CI 50362242156/50362242090 verde; PR #5 `4261950` mergeable; pendiente integrar Dots) | Local → Dots | `4261950` (merge de integración; incluye `3703562`): selección SDK por proyecto con lectura tipada/refresco OPFS bajo lock, sin marca local, reintento, manifiesto efectivo, verificación de JAR bajo lock y captura en `compilarCon`; 5/5 + npm test/e2e SDK A/B/A y recarga verdes; sin UI/Web/pins |
| A2.2-e | REVIEW (refresco de origen/destino canónicos desde disco en `d00e15f`; PR #6 mergeable; revisión adversarial ronda 4 en curso; pendiente Dots) | Local → Dots | `d00e15f` (merge de Dots `a1499b4` + e): `inventariarSdkOpfs` refresca `/sdk` antes del árbol/lecturas; `prepararJarSdkEnOpfs` refresca origen y destino bajo lock y el destino tras escribir antes de verificar; errores de refresco/lectura explícitos; 4/4 migración + 5/5 selección + 30/30 suite SDK + npm test (20/10/13/9/8/4/8/5/4) y `prueba-sdk-multiventana.cjs` local verdes; sin llamada automática/UI/Web/pins |
| A3.1 | INTEGRADO en 2f24123 (base 17b35d1); cierre `49c690f` en PR #7 con candidato Dots `bf31931` y CI 50362091747/50362091779 verde; pendiente Dots | Local → Dots | Contrato puro ProjectIdentity/ProjectStore con raíz en `/proyectos/`, importación legacy explícita desde `/proyecto`, `compileSdk >= targetSdk >= minSdk`, ventanas, volcado/recarga y workflow; 8/8 + npm test verdes; `49c690f` añade rechazo de root heredado y pruebas de traversal/actualización |
| A3.2 | IN_PROGRESS (claim Local; contrato puro de migración legacy con adaptador de FS, en worktree `wt-a3.2` sobre `2f24123`) | Local → Dots | Migración no destructiva `/proyecto` → `/proyectos/<uuid>` con manifiesto, verificación desde disco, idempotencia, conflictos A/B, rollback cuota/error y retirada legacy solo autorizada; sin UI/OPFS cableado/Web/pins |
| A2.4-a | DONE | Local → Dots | b4e3a48 integrado tras CI 50256677214 y 50256677222; contrato sin hardware |
| A2.4-b-USB | IN_PROGRESS | Dots | a2510c8: adaptador tipado, 17 pruebas simuladas; falta cableado del transporte real y UI |
| A2.4-físico | PENDIENTE DE PRUEBA | Dots / Local coordinado | Dispositivo de prueba identificado, elección y autorización de depuración interactivas |
| A2.4-c-WiFi | TODO posterior a USB | Por asignar | Emparejamiento ADB oficial mediante ayudante local acotado, sin exponer consola |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.
