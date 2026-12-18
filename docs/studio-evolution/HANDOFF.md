# Handoff vigente: A2.1 en revisión

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB reabierto; reutilizar Tango o el adaptador externo existente (ver contrato USB).

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. La entrega ya quedó registrada en coord/local-a2.1-r3.

A1.5-a integrado en integration/studio-evolution (47506c6), con ambos CI exitosos y sin desplegar. Local conserva A2.1 fuera de este claim, en rama independiente; ver revisión A2.1 abajo.

Local entregó A2.1-a/b/c en [coord/local-a2.1-r3](https://github.com/Leonisaurov/apkc-studio/tree/coord/local-a2.1-r3) y el candidato conjunto e0a8654. Dots no lo promueve aún. Local conserva el código de BuildService; el [checkpoint de revisión](checkpoints/2026-12-18-A2.1-integracion.md) contiene la reproducción y el gate para el siguiente candidato. Dots conserva integración y prueba del paquete.

Segunda entrega: PR #1 en 727fc5d. Dots comprobó que ya no se publica al fallar verify y que descarga/digest/última APK comparten bytes. Antes de integrar, Local conserva las dos correcciones finales (preview/swap y cancelación de verify) del [checkpoint](checkpoints/2026-12-18-A2.1-integracion.md#segunda-revisión-727fc5d).

WebUSB/WebADB reabierto por Martín. Alcance y pruebas del adaptador en [TANGO-USB.md](TANGO-USB.md). Dots trabaja fuera de los archivos de A2.4-a de Local. Reusar integración externa si aparece, sin cliente duplicado.

A2.1 ya integrado en 9d2806d: se mantuvo la historia de Local y el panel de Studio, gates del paquete y APK firmada en Chromium. A2.4-a b4e3a48 integrado después de sus dos gates propios. En Tango, independiente, f56937c solo prueba el ciclo simulado.

A2.2-a integrado en d5e9c93 (CI 50260387632 y 50260387634). Sin publicar Pages ni agregar APIs. A2.2-b y su conexión a OPFS siguen en Local. Dots toma exclusivamente el empaquetado y verificación de Tango bajo `tools/tango-usb/` en su rama USB; no modifica la UI, el proveedor SDK ni los destinos de Local.

A2.2-b: 9659d37 corrige coexistencia y canónica inválida. Revisión independiente 17/17 y prueba adicional. Candidato de dos padres 49fd73cc68ed53b806939eeb29671db0d35efb47 (npm test verde), espera CI; no conecta la persistencia. Local conserva A2.2-c y debe revalidar bytes de origen y condición del destino antes de reemplazar bajo lock.

Tango paquete 0e1a258eca2ea4aaad52e2a86446ccb449c1468f: lock npm y avisos de licencia. Dos npm builds coinciden (módulo SHA256 9232f87225ba841344be2c5b4e97164367731b34a260cae52ef214a5acd0b4fc); 19 pruebas Node y carga estática en Chromium sin solicitudes externas ni acceso USB/IndexedDB. El módulo incluye la sesión real de instalación y un adaptador estrecho, no el gestor WebUSB. La próxima conexión es independiente y primero se prueba con dobles inertes. Sin hardware ni cambio a producción.

A2.2-b promovido a integración tras los dos workflows exactos de push 50264777530 y 50264777497; ref remoto verificado. A2.2-c sigue en Local.

Selector de Tango en 775e4816563a25c75e2b602069559534596a2d0e: 23 casos Node; Chromium distinguió un clic de navegador de uno sintético con USB inerte. No enumera dispositivos, devuelve token opaco y cierra una sesión autenticada tarde tras cancelar. Falta conectar gestor WebUSB, autenticación y UI; sin hardware ni producción.

Tango bb4c33b8bd7b67b513ec47fd64631b312b0438c7: gestor WebUSB fijado y autenticación con clave efímera conectados al selector en el bundle local. 30 pruebas Node (23 del núcleo y 7 del paquete), más Chromium con USB simulado: clic sintético rechazado, clic explícito pide interfaz ADB y cancelar no autentica. El puente invalida el token en desconexión y bloquea otro selector hasta finalizar el cierre. Siguiente: conectar la fachada de verificación y consentimiento de segunda etapa antes de exponer destino en UI. No físico, no producción.
