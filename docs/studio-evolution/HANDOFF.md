# Handoff vigente: A0 → A1.1

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB externo: pedir al propietario un ref/commit y contacto cuando llegue su integración; no invadirlo.

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. No hay aceptación local registrada todavía.

Siguiente en Dots: A1.1 integrado en f40dff26, sin deploy. Toma A1.2 navegación única según la revisión de QA. Local tiene A2.1 disponible: confirmar claim antes de editar, usar work/local/A2.1-build-host desde f40dff26, comenzar con caracterización y rutas nuevas; si necesita pestana.js debe comprobar claims y arbitrar con Dots. Local no sustituye al integrador sin transferencia explícita.
