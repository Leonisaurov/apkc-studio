# Recuperación del contrato de proyectos UUID y documentos

Fuente histórica preservada: Studio `integration/studio-evolution` en
`d2ca17b34123b441d37ff9c295d560f6377de4f3`. Estos seis módulos/pruebas
se copian byte por byte a la rama de revisión, sin conectar todavía el
editor ni alterar el formato de un proyecto existente.

```sh
node --test prueba-almacen-proyectos.mjs prueba-migracion-proyectos.mjs prueba-documentos-proyecto.mjs
# 46 pruebas, todas pasan
# En sitio estático empaquetado, con WASM de APKC, Firefox y geckodriver reales:
SITIO_DIR=/ruta/sitio FIREFOX_BIN=/ruta/firefox GECKODRIVER=/ruta/geckodriver \
  python3 prueba-migracion-opfs-firefox.py
```

La prueba de navegador usa un perfil desechable, dos pestañas localhost y
archivos sintéticos: copia de binarios/archivos/directorios vacíos,
reutilización tras recarga, rechazo sin sobrescritura de edición de otra
pestaña, fallo de escritura con reversión y reintento, y modificación
externa del original durante la copia. Nunca ejecuta la retirada del
proyecto legacy. El test deliberadamente no reutiliza objetos JavaScript
WebDriver de otro realm; las pruebas de almacén en Node cubren las
identidades concurrentes dentro de un mismo realm.

Pendiente: integrar registro persistente de proyectos, adaptador del SDK,
borradores y documentos por UUID con la interfaz actual y sus gates.
No habilitar la retirada de `/proyecto`: el hospedador actual no ofrece
`renombrarAtomico` y una sustitución por copia+borrado no es equivalente.
Las rutas de build y recursos compartidos deben respetar cada identidad.
