# Evolución de APKC Studio: punto de entrada

A0 fija la línea publicada; los trabajos de evolución no se despliegan. Lee [estado](BOARD.md), [baseline](BASELINE.md), [ownership](OWNERSHIP.md), [decisiones](DECISIONS.md) y [handoff](HANDOFF.md). Los seis documentos de planificación siguen en la Biblioteca/ZIP del propietario; aquí se conserva el estado operativo, no copias de sus documentos.

```sh
git fetch origin
git show origin/coord/studio-evolution:docs/studio-evolution/HANDOFF.md
git show origin/coord/studio-evolution:docs/studio-evolution/BOARD.md
git worktree add --detach ../studio-evolution-baseline 38c8903a59ef60a00858956e0a594d505005acff
```

No hagas reset ni limpies un checkout existente. Usa un worktree aparte por tarea. Antes de editar, revisa los claims, confirma tus rutas y actualiza con fast-forward. La rama `integration/studio-evolution` es candidata, no fuente de publicación. Local no asume integración hasta transferencia escrita.
