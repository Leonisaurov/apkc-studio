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
| A2.2-d | INTEGRADO: base `a1499b4` y corrección del refresco del JAR `61e99fe` integrada en `671cf9b` tras CI 50371357098/50371356802 | Local → Dots | `61e99fe`: selección SDK por proyecto con lectura tipada/refresco OPFS bajo lock, sin marca local, reintento, manifiesto efectivo, `verificarJarSdkParaCompilar` refresca el JAR desde disco y falla cerrado si el refresco no es `refrescado`; 5/5 + npm test verdes y mutante sin refresco muerto; sin UI/Web/pins |
| A2.2-e | INTEGRADO en `671cf9b` (sobre `ae9281d`) tras CI 50371357098/50371356802 verdes; verificación Chromium/OPFS real de Dots; helpers sin activación automática | Local → Dots | `59fd84d` (mergea D `61e99fe` + e `d00e15f`/`c02dcf9`): `inventariarSdkOpfs` refresca `/sdk`; `prepararJarSdkEnOpfs` refresca origen, destino y destino tras escribir; `verificarJarSdkParaCompilar` refresca el JAR; 4/4 migración + 5/5 selección + npm test (20/10/13/9/8/4/8/5/4) y gate Chromium local `prueba-sdk-multiventana.cjs` verdes; sin llamada automática/UI/Web/pins |
| A2.3-a | INTEGRADO en `ae9281d` sobre `b02a92f` tras CI 50370851051/50370851041 verdes; PR #9 abierto | Local → Dots | `3bc68d3`: contrato puro `gestor-sdk.mjs` + 8 pruebas; filas por API/proveedor/revisión con estados, cobertura honesta, instantánea congelada de archivos, consentimiento Google e importación APKC sin descargas inventadas, `reemplazarInvalido` derivado de la preparación, preflight que compara compile/min/target sin mutar nada; `npm test` 20/10/13/9/8/4/8/8 verde; sin UI/OPFS/Web/pins |
| A2.3-b | REVIEW (APROBAR adversarial ronda 1 sin CONFIRMADO; rama `work/local/A2.3-b-gestor-ui` `6f32ebd` y PR #11; pendiente Dots) | Local → Dots | `6f32ebd`: diálogo Gestor SDK en `index.html`/`pestana.js`/`style.css` consumiendo `gestor-sdk.mjs` e inventario OPFS real; estados por API/proveedor, cobertura/licencia/huella, consentimiento Google explícito sin enlace previo, APKC importa archivo/guía real sin descargas falsas, importación validada, teclado/Escape/foco y móvil 390; `servidor.js`/`sw.js` sirven/precachean `gestor-sdk.mjs`; prueba Chromium escritorio+móvil y `prueba-tema-claro` verdes; `npm test` verde; manifiesto/minSdk/targetSdk intactos; 1 APROBAR sin CONFIRMADO |
| A3.3-a | REVIEW (APROBAR adversarial ronda 7; flush tardío corregido en `13f8d7e`; N9 de conflictos múltiples corregido en `248e50c`; ronda 9 adversarial en curso; PR #10 actualizado; pendiente Dots) | Local → Dots | `248e50c`: contrato puro `documentos-proyecto.mjs` + 22 pruebas; buffers, revisiones, pestañas, cursores validados, historial con `Historial`, guardado que relee/fusiona remoto sin pisar conflictos, conflictos por documento con export bloqueado, `guardar`/`vaciar` informan conflictos sin escribir, `vaciar` reevalúa en bucle y reporta todos los conflictos y éxitos, `descartarConflicto`/`resolverConflicto` con remoto conocido y rechazo durante guardado, autoguardado debounce/estado, `recibirRemoto`, namespacing de canal/bloqueo; `npm test` verde; sin UI/OPFS/Web/pins |
| A3.1 | INTEGRADO en `b02a92f` sobre `ae9281d` (r4) tras CI 50368543354/50368543263; contrato y cierre cubiertos | Local → Dots | Contrato puro ProjectIdentity/ProjectStore con raíz en `/proyectos/`, importación legacy explícita desde `/proyecto`, `compileSdk >= targetSdk >= minSdk`, ventanas, volcado/recarga y workflow; 8/8 + npm test verdes; `49c690f` añade rechazo de root heredado y pruebas de traversal/actualización |
| A3.2 | INTEGRADO en `1b4aeab` sobre `671cf9b` tras CI 50379588497/50379588431 verdes y ref remota confirmada; contrato puro sin cablear migración/retiro | Local → Dots | `1326eea` (integrado como `1b4aeab`): contrato puro `migracion-proyectos.mjs` + 10 pruebas; migra `/proyecto` → `/proyectos/<uuid>` refrescando desde disco, manifiesto obligatorio, copia verificada byte a byte con directorios vacíos, idempotencia, conflictos A/B/titularidad, rollback acotado a lo escrito (no borra datos ajenos ni raíz no-directorio), retirada legacy solo con `renombrarAtomico` exclusivo y bytes idénticos (nunca `renombrar` genérico de fs-fragmento; restaura si cambia/falla), raíz con tipo booleano y unicidad validadas, ZIP/CRC real; `npm test` verde; pasos de workflow de migración y gestor SDK incluidos; sin UI/OPFS cableado/Web/pins |
| A2.4-a | DONE | Local → Dots | b4e3a48 integrado tras CI 50256677214 y 50256677222; contrato sin hardware |
| A2.4-b-USB | IN_PROGRESS | Dots | a2510c8: adaptador tipado, 17 pruebas simuladas; falta cableado del transporte real y UI |
| A2.4-físico | PENDIENTE DE PRUEBA | Dots / Local coordinado | Dispositivo de prueba identificado, elección y autorización de depuración interactivas |
| A2.4-c-WiFi | TODO posterior a USB | Por asignar | Emparejamiento ADB oficial mediante ayudante local acotado, sin exponer consola |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.
