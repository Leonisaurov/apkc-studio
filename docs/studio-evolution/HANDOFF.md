# Handoff vigente: A0 → A1.1

Integrador: Dots. Base 38c8903a en Studio, ramas de coordinación e integración distintas. Emulator y Web conservan pins exactos de [baseline](BASELINE.md). No se consolidaron ramas, no se modificó producción por el rediseño. WebADB externo: pedir al propietario un ref/commit y contacto cuando llegue su integración; no invadirlo.

Local: usa el ZIP del propietario y este directorio sin depender del chat. Abre worktrees separados, confirma la versión del navegador/JDK/SDK y toma únicamente el alcance complementario A0.2 (perfil visual/SDK local no ejercido en CI). Después de A1.1, reclama A2.1 con rutas propias de caracterización/extracción y deja el enlace. No editar los mismos archivos del shell a la vez. No hay aceptación local registrada todavía.

Siguiente en Dots: Apariencia en Inicio móvil integrada caf8dd18 con CI 50235599451 y paquete verificado. A1.5-a da durabilidad al gate de shell en ramas candidatas; no configura deploy. A2.1 sigue separado para Local.
