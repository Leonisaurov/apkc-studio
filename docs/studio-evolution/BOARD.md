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
| A2.1 | REVIEW (APROBAR adversarial ronda 4; tercera revisión atendida en `2680d89`; pendiente Dots) | Local → Dots | 727fc5d/1202909/1377166/edb445c/2680d89: verify v2/v4 estricto con par temporal y CN acotado, preview/swap por huella bajo candado, Detener durante verify con dueño real y prueba de cola; limpieza release en todo el flujo de `compilarCon`; smoke v4 on/off PASS; rama `work/local/A2.1-c-ejecucion` y PR #1 actualizados |
| A2.2-a | IN_PROGRESS | Local → Dots | Catálogo SDK puro: descriptores normalizados (api/proveedor/revisión/hash/bytes/fuente/cobertura/licencia/capacidades) y migración de rutas legacy confirmando huella; base `2680d89`, sin Web ni pins |
| A2.4-a | APROBADO AISLADO, depende de A2.1 (incluye A2.1 `2680d89`; APROBAR adversarial ronda 4) | Local → Dots | `dd7be77`: revalidación previa al adaptador y reinicio/filtro de identidad por preparación; 20/20 + 10/10 + 13/13 pruebas; sin hardware ni WebADB |
| A2.4-b-USB | IN_PROGRESS | Dots | f5f1505: credencial y fachada probadas con mock; falta adaptador real Tango y UI |
| A2.4-físico | PENDIENTE DE PRUEBA | Dots / Local coordinado | Dispositivo de prueba identificado, elección y autorización de depuración interactivas |
| A2.4-c-WiFi | TODO posterior a USB | Por asignar | Emparejamiento ADB oficial mediante ayudante local acotado, sin exponer consola |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.
