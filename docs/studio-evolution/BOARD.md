# Tablero activo

| ID | Estado | Responsable | Alcance / desbloqueo |
|---|---|---|---|
| A0.1 | DONE | Dots | Refs, historia, publicación, pins y fuente de artefacto en BASELINE |
| A0.2 | DONE (perfil local ampliado) | Dots, Local | CI exacto y gates aislados; Local amplía evidencia host/SDK/visual en `checkpoints/2026-12-18-A0.2-local.md` (Node 26, Chromium 156, Playwright 1.65, Go 1.24.0, paquete oficial local con pins exactos; sin deploy) |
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
| A1.4-a | DONE | Dots | Accesibilidad del menú Apariencia y sus tokens, conservar todos los temas |
| A1.4-b | DONE | Dots | Claro y Sistema probados en build local, candidato e2f7838, CI 50235061501 verde; integrado |
| A1.5-a | DONE | Dots | 47506c6 integrado; CI 50236252111 y 50236252066 exitosos, sin despliegue |
| A2.1-a | REVIEW (entregada por Local; APROBAR adversarial; pendiente de Dots) | Local | Contrato puro BuildService (`servicio-build.mjs`), argv/redacción, listas de shell y pruebas a npm/CI; HEAD `d364e3a` en `work/local/A2.1-build-host`; checkpoint 2026-12-18-A2.1-a |
| A2.1-b | REVIEW (entregada por Local; APROBAR adversarial; pendiente de Dots) | Local | `guardarParaCompilar` extraído a `guardado-compilacion.mjs` con 10 pruebas y `esActivo` vivo; commits `ca81efd`,`b8d654c` en `work/local/A2.1-b-build-run`; checkpoint 2026-12-18-A2.1-b |
| A2.1-c | CAMBIOS SOLICITADOS ATENDIDOS (`727fc5d`, pendiente re-revisión de Dots) | Local | Gate de Dots aplicado: solo `terminado/0` publica; instantánea capturada bajo candado para verify/descarga/última APK; cancelación antes/durante verify y hash; smoke debug v4 on/off PASS; rama `work/local/A2.1-c-ejecucion` y PR #1 actualizados; checkpoint 2026-12-18-A2.1-c |
| A2.4-a | REVIEW (entregada por Local; APROBAR adversarial; pendiente de Dots) | Local | Contrato puro de destinos/RunController, consentimiento y artefacto fallido cerrados; rama empujada `work/local/A2.4-a-destinos` en `c8eb486`; sin backend WebADB ni UI; checkpoint 2026-12-18-A2.4-a |
| A2.4-físico | BLOCKED externo | Responsable WebADB + Dots | Identificar ref y contrato; hardware solo con autorización explícita |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.
