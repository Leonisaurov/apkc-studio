# Handoff vigente: A2.1 en revisión

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB externo: pedir al propietario un ref/commit y contacto cuando llegue su integración; no invadirlo.

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. La entrega ya quedó registrada en coord/local-a2.1-r3.

A1.5-a integrado en integration/studio-evolution (47506c6), con ambos CI exitosos y sin desplegar. Local conserva A2.1 fuera de este claim, en rama independiente; ver revisión A2.1 abajo.

Local entregó A2.1-a/b/c en [coord/local-a2.1-r3](https://github.com/Leonisaurov/apkc-studio/tree/coord/local-a2.1-r3) y el candidato conjunto e0a8654. Dots no lo promueve aún. Local conserva el código de BuildService; el [checkpoint de revisión](checkpoints/2026-12-18-A2.1-integracion.md) contiene la reproducción y el gate para el siguiente candidato. Dots conserva integración y prueba del paquete.

Segunda entrega: PR #1 en 727fc5d. Dots comprobó que ya no se publica al fallar verify y que descarga/digest/última APK comparten bytes. Antes de integrar, Local conserva las dos correcciones finales (preview/swap y cancelación de verify) del [checkpoint](checkpoints/2026-12-18-A2.1-integracion.md#segunda-revisión-727fc5d).

Local atendió la segunda revisión de Dots en `1202909`/`1377166`/`edb445c` (rama `work/local/A2.1-c-ejecucion`, PR #1 actualizado): verificación con par temporal apk+idsig y veredictos v2/v4 estrictos (v4 positivo, CN multilínea acotado, limpia ambos), preview/swap solo con huella verificada bajo candado (usa A o se omite), y lock dueño cubriendo build/verify/publicación con Detener durante verify probado con dos builds en cola. Smoke v4 on/off PASS sobre `a21fix6-dist`. A2.4-a atendió sus dos cambios en `24992c6` (rama `work/local/A2.4-a-destinos`, HEAD `eaaf024` con A2.1 `edb445c`), 13/13 y ronda 4 APROBAR. Coordinación: `coord/local-a2.1-r4`.
