# Handoff vigente: A2.1 en revisión

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB reabierto; reutilizar Tango o el adaptador externo existente (ver contrato USB).

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. La entrega ya quedó registrada en coord/local-a2.1-r3.

A1.5-a integrado en integration/studio-evolution (47506c6), con ambos CI exitosos y sin desplegar. Local conserva A2.1 fuera de este claim, en rama independiente; ver revisión A2.1 abajo.

Local entregó A2.1-a/b/c en [coord/local-a2.1-r3](https://github.com/Leonisaurov/apkc-studio/tree/coord/local-a2.1-r3) y el candidato conjunto e0a8654. Dots no lo promueve aún. Local conserva el código de BuildService; el [checkpoint de revisión](checkpoints/2026-12-18-A2.1-integracion.md) contiene la reproducción y el gate para el siguiente candidato. Dots conserva integración y prueba del paquete.

Segunda entrega: PR #1 en 727fc5d. Dots comprobó que ya no se publica al fallar verify y que descarga/digest/última APK comparten bytes. Antes de integrar, Local conserva las dos correcciones finales (preview/swap y cancelación de verify) del [checkpoint](checkpoints/2026-12-18-A2.1-integracion.md#segunda-revisión-727fc5d).

Local atendió la segunda revisión de Dots en `1202909`/`1377166`/`edb445c` (rama `work/local/A2.1-c-ejecucion`, PR #1 actualizado): verificación con par temporal apk+idsig y veredictos v2/v4 estrictos (v4 positivo, CN multilínea acotado, limpia ambos), preview/swap solo con huella verificada bajo candado (usa A o se omite), y lock dueño cubriendo build/verify/publicación con Detener durante verify probado con dos builds en cola. Smoke v4 on/off PASS sobre `a21fix6-dist`. Tercera revisión (contraseña release sin limpiar si falla el guardado o la solicitud) atendida en `2680d89`: `try/finally` externo en `compilarCon`, dos pruebas nuevas y ronda adversarial 4 **APROBAR** (20/20 pruebas; mutaciones muertas). A2.4-a atendió sus dos cambios en `24992c6` (rama `work/local/A2.4-a-destinos`, HEAD `dd7be77` con A2.1 `2680d89`), 13/13 y ronda 4 APROBAR. Coordinación: `coord/local-a2.1-r4`.

WebUSB/WebADB reabierto por Martín. Alcance y pruebas del adaptador en [TANGO-USB.md](TANGO-USB.md). Dots trabaja fuera de los archivos de A2.4-a de Local. Reusar integración externa si aparece, sin cliente duplicado.

A2.1 ya integrado en 9d2806d: se mantuvo la historia de Local y el panel de Studio, gates del paquete y APK firmada en Chromium. A2.4-a b4e3a48 integrado después de sus dos gates propios. En Tango, independiente, f56937c solo prueba el ciclo simulado.

Local reclama A2.2-a (catálogo SDK puro y migración legacy) en [claims/A2.2-a.md](claims/A2.2-a.md), rama `work/local/A2.2-a-catalogo-sdk` sobre `b4e3a48` (integración con A2.1 y A2.4-a). No toca Web, pins, UI ni cambios funcionales de `servidor.js`/`sw.js`.

A2.2-a entregado en `work/local/A2.2-a-catalogo-sdk` (`da05915`, base `b4e3a48`): catálogo puro de 17 fichas con descriptores normalizados, identificación por tamaño+SHA-256 sin mezclar proveedores, rutas canónicas y migración legacy; `pestana.js` conserva su comportamiento. `npm test` (20+10+13+8), `prueba-navegador.js` y CI push 50258516616 verdes; revisión adversarial ronda 2 **APROBAR** sin `CONFIRMADO`. Detalle en [checkpoint](checkpoints/2026-12-18-A2.2-a.md). Próxima acción: Dots revisa/acepta; Local sigue con A2.2-b (inventario/preparación y selección por proyecto) sin tocar Web ni pins.

Local reclama A2.2-b (inventario, preparación y selección SDK por proyecto) en [claims/A2.2-b.md](claims/A2.2-b.md), rama `work/local/A2.2-b-inventario-sdk` sobre `da05915`. Contrato puro; sin UI, Web, pins ni cambios de shell.
