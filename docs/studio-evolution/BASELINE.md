# A0: baseline 2026-12-18

Repositorios de GitHub del propietario. Refs leídos desde remotos y worktrees efímeros independientes; se dejan intactos los árboles del propietario.

| Repo | Ref | SHA | Uso verificado |
|---|---|---|---|
| Studio | github-pages-preview | 38c8903a59ef60a00858956e0a594d505005acff | Publicado; [Pages](https://github.com/Leonisaurov/apkc-studio/actions/runs/50227814082) y [tests](https://github.com/Leonisaurov/apkc-studio/actions/runs/50227814078) verdes |
| Studio | main | 16fc3031c376faacc3e8be26d897d4c8c8c20afa | Predeterminada; no es Pages. Gitlink Emulator 2bb7f77d4a8157b11eebac29b93077af1dbbf3f6 |
| Studio | guarded-android-session-preview | caa8c4d8c2dad97c31a35e7343fd08dea136c578 | Camino protegido previo; no se fusiona |
| Studio | codex/emulador-audit | 7333393a6403f2f892d7e98b2c530a37aef1ddbe | Auditoría paralela; no se fusiona |
| Studio | emulador-sin-topes | 4a17f84919d8a7b08df9a43845b5b70791ea2f47 | Histórico |
| Emulator | github-pages-preview | 8d697f46c0206b9cafa30b46dc7da16f65096328 | Publicado; [Pages](https://github.com/Leonisaurov/apkc-emulador/actions/runs/50227823042) verde |
| Emulator | pin de Studio | b619efd9b9de8957a14862ab5b637021b28fb912 | Mismo árbol que el desplegado; sincronizador Studio 0 diferencias |
| Emulator | emulador-modulo | b7854d6ad010518676e42f0090914c53eba89fda | Predeterminada, no equivale al artefacto Pages |
| Emulator | integracion-apkc-emulador | 6d7b6269b1b624a46d89f383ce590436468b9619 | Historia de integración, ancestro de Pages; no fusionar por nombre |
| Web | main | 8e7b014162d1bfd5c0d26f15fde7acc87005a173 | Predeterminada; gitlink Studio 3f35ee45ed74e4cbeb73dd1f8c94af1305f1f26c no determina Pages |
| Web | pin de Studio, studio-compat-api27 | 3d78bc079036f0fbedfcfca7956e24d0dfc506d7 | Go fijado 1.24.0 en Pages |
| Web | pin de Emulator, chatgpt/native-n10-godot | c4bf75ac322aebd5e45c5da8fe8194d8c7c5e4a5 | Ensamblador distinto; no unificar por comodidad |
| Web | chatgpt/androidjar-development | 54b1f96a60d5b7e9c74d80617549d96c4c990773 | Generador JAR propio, no el binario desplegado |

`git rev-list --left-right --count Pages...rama`: Studio vs main 90/0, guarded 78/3, audit 90/130, histórico 343/0; Emulator vs integración 90/0. Open PRs Studio/Web 0; Emulator #1 Dalvik/JNI ajeno al frente. No se encontró ref de WebADB por nombre en esos tres remotos: puede existir local/en otro ref. Su rama exacta y acuerdo de contrato quedan pendientes; no se tocó código ni USB.

## Evidencia y límites

- PASS publicación de ambos sitios: los manifests WASM y app.js/CSS comparados byte por byte con la compilación exacta. GitHub Actions es el origen operativo, no la referencia histórica a Surge.
- PASS sincronización: `python3 .github/scripts/actualizar-emulador-ui.py ../emulador-base b619efd9b9de8957a14862ab5b637021b28fb912 --check`, 0 cambios. La identidad de árbol entre el pin y el deploy Emulator coincide.
- PASS CI en el SHA exacto: [Studio Pages](https://github.com/Leonisaurov/apkc-studio/actions/runs/50227814082), [Studio general](https://github.com/Leonisaurov/apkc-studio/actions/runs/50227814078), [Emulator Pages](https://github.com/Leonisaurov/apkc-emulador/actions/runs/50227823042). Gates Back, superficies, permisos y controles de integridad cuentan según el workflow, no como validación de todos los dispositivos.
- PASS Chromium 143.0.7499.4 en loopback, escritorio y táctil: `node .github/scripts/pages-permissions-fallback.cjs <Studio empaquetado>`, rechazo de diálogo obsoleto, y `node .github/scripts/pages-google-sdks.cjs <Studio empaquetado> --solo-opciones`, selector/consentimiento 27–35. No descarga SDK ni comprueba compilación completa. Back local con JDK no disponible en ese entorno; Back CI sí.
- SKIP/BLOCKED para este corte: hardware Android/USB y WebADB real, performance p95, Firefox/WebKit, SDK completo por proveedor y todos los flujos de la matriz. A0 no convierte un éxito de CI en certificación de esos gates.

Fuentes de verdad: `.github/workflows/github-pages.yml` de Studio, `.github/workflows/emulator-pages-preview.yml` de Emulator, scripts de materialización y manifests publicados. AGENTS/PRODUCT/DESIGN revisados en los checkouts aplicables; la documentación histórica no cambia esos pins. La base de integración es Studio Pages verificada, sin cambiar producción.

A0.4: Chromium desde build local oficial, 1440×900 y 390×844, creó Hola mundo API 33 con OPFS limpio, sin errores de página ni peticiones fuera del sitio. Confirmó cinco rutas duplicadas visibles en desktop, no en móvil; paleta solapa el lienzo 144 px de ancho en desktop y 124×76 px en móvil. Compilar debug sin SDK en desktop muestra `no compilé: falta el android.jar de API 33`; no es un build exitoso. Se guardaron capturas sintéticas localmente, no en este repo.
