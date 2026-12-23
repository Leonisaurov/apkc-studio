# Checkpoint 2026-12-23 09:17 UTC

## Studio
- Integración verificada 80b3757857f70e5015dbfc0ff61e95491b184c3f (tree ac5848b892e33501c26eaa9d0bb6409c52803026), CAS desde 958a, workflows test 51284759667 y evolución 51284759657 verdes. Inspector de margen/padding por ejes, referencias locales y edición XML exacta, desktop/touch. Sin Pages.
- Recuperación de borradores + Run: e979b41d177adf0667b746e74b531ef7673a8c36 test 51288062839 verde, evolución 51288062721 sigue. No promover hasta los dos gates.
- CI encontró interbloqueo cooperativo: misma captura exclusiva solicita presencia compartida anidada. Corrección acotada mediante lease exclusivo opaco y vigente para mismo UUID; conserva lock normal, expiración, rechazo capacidad inválida y espera de captura iniciada. Original selector real desktop/touch verde y nueva prueba desktop; CI candidata se está preparando. No se habilita renombre inseguro.
- Responsivo: 4 perfiles pruebas pestañas activas fuera de vista, sizing y scroll; siguiente mejora área táctil botón dividir/unir, aislada.

## Emulator
- Canónico f0ded02c48c42b36b451e30a26c9b0c0dd78d4ee, tree4661184bf353489df3a66dd48603dc25563708ed, CI completa 51290201349 éxito. Conserva reordenación Frame/Relative y espaciado XML, JList y Java X11.

## Web (privado, sin publicar SDK)
- Compuesto exacto b8f3f06 (compiler bf2209b3aa1898c92dcb937d32a3c497ca43f194): nuevos bridges y casts nominales con oráculos javac/D8; full regresión lanzada, anotar resultado solamente cuando termine. Último c9b8032 sólo añade evidencia de colecciones.
- API31 regenerada con scanner de comillas/comentarios genérico: dos auditores exactos 5,065/5,065 clases, 70,438/70,438 miembros; recuperados 29 omitidos, cero pérdida; no implica paridad semántica total. API34 regeneración en curso, manifiesto histórico alternativo separado en estudio, no cambiar cohortes sin pruebas. Auditar 27–30 existentes independientemente.
- Tres frentes Java independientes: class literal, adaptación genérica intermedia (repro JVM observable), excepciones checked. No publicar cambios Web ni artefactos generados; no WebADB.
