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
| A2.2-c | REVIEW (APROBAR adversarial; pendiente Dots) | Local → Dots | `d763c67`: captura `seleccionSdk` validada en `crearSolicitudBuild`, congelada en la instantánea e identidad; `argv` sin cambios; base `9659d37`; 4/4 + npm test verdes; sin UI/OPFS/Web/pins |
| A2.2-d | REVIEW (APROBAR adversarial ronda 2 sin CONFIRMADO; pendiente Dots) | Local → Dots | `6c7d9d5`: selección SDK verificada persistida en `/sdk/seleccion-sdk.json` con reintento y fail-closed, rearmado en `compilarCon` con manifiesto efectivo y marca concurrente segura; base `0da70e7`; 2/2 + npm test y prueba-navegador verdes; sin UI visible/rutas legacy/Web/pins |
| A2.2-e | REVIEW (APROBAR adversarial ronda 2 sin CONFIRMADO; pendiente Dots) | Local → Dots | `d3de2e3`: `inventariarSdkOpfs` y `prepararJarSdkEnOpfs` con revalidación de origen/destino bajo lock, lectura de errores explícita, rutas seguras y relectura verificada; base `6c7d9d5`; 3/3 + npm test y prueba-navegador verdes; sin llamada automática/UI/rutas legacy/Web/pins |
| A3.1 | REVIEW (APROBAR adversarial ronda 4 sin CONFIRMADO; revisión de Dots atendida; pendiente Dots) | Local → Dots | `49c690f`: contrato puro ProjectIdentity/ProjectStore con raíz en `/proyectos/`, importación legacy explícita desde `/proyecto`, `compileSdk >= targetSdk >= minSdk`, ventanas y volcado/recarga; base `49fd73c`; 8/8 + npm test verdes; paso en workflow; sin UI/OPFS/Web/pins |
| A2.4-a | DONE | Local → Dots | b4e3a48 integrado tras CI 50256677214 y 50256677222; contrato sin hardware |
| A2.4-b-USB | IN_PROGRESS | Dots | a2510c8: adaptador tipado, 17 pruebas simuladas; falta cableado del transporte real y UI |
| A2.4-físico | PENDIENTE DE PRUEBA | Dots / Local coordinado | Dispositivo de prueba identificado, elección y autorización de depuración interactivas |
| A2.4-c-WiFi | TODO posterior a USB | Por asignar | Emparejamiento ADB oficial mediante ayudante local acotado, sin exponer consola |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.
