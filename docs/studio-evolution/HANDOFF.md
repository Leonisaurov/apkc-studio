# Handoff vigente: A0 → A1.1

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB externo: pedir al propietario un ref/commit y contacto cuando llegue su integración; no invadirlo.

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. No hay aceptación local registrada todavía.

Siguiente en Dots: A1.3-a integrado en 2b87c2e8, CI verde y sin desplegar. Reclamo A1.4-a accesibilidad del menú Apariencia; la comprobación de teclado en dispositivo sigue aparte. A2.1 permanece reservado para el agente local.
