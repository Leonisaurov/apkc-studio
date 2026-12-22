# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Desarrolladores que escriben y prueban una app Android mínima desde el navegador, sin SDK ni JDK en su máquina, y que necesitan ver el proyecto, editar fuentes y recursos, compilar, firmar y descargar un apk en una sola sesión de trabajo.

## Product Purpose

Crear un proyecto apkc, editarlo y conservarlo entre sesiones en OPFS, compilarlo y firmarlo enteramente en la pestaña (sin servidor, sin conexión y sin processes), y verificar el resultado con oráculos externos. El éxito es un apk instalable y verificado.

## Positioning

Todo el compilador, el enlazador de recursos, el dexer y el firmante viajan en el propio origen de la página: no se presta una JVM ni se llama a un CDN. Lo que el editor no sabe emitir se rechaza por nombre con su línea.

## Operating Context

Trabajo continuo en un editor de código ligero dentro de una pestaña, en escritorio o móvil; los proyectos independientes de la evolución viven en OPFS bajo UUID. El SDK se elige por API/proveedor/revisión y se comprueba por contenido; el usuario puede volver al proyecto y a sus pestañas abiertas. Hay atajos de teclado, consola de salida y un panel de diagnóstico con contadores locales.

## Capabilities and Constraints

Sin servidor de compilación, sin tipografías ni librerías remotas necesarias para editar;
COOP/COEP para OPFS sincrónico y scripts inline autorizados por hash CSP. El empaquetado de Pages
es estático y el candidato no se confunde con el despliegue público. Dependencias desde el
catálogo del mismo origen requieren acción explícita; importación local y SDK instalado sirven
sin red. La copia UUID no usa WISP. Los SDK 34/35 son insumos locales/privados, no se distribuyen
en Pages; cobertura de cada proveedor debe quedar visible. La interfaz conserva acceso por
teclado y táctil, foco visible y estados de conflicto/guardado claros.

Studio es editor y orquestador de proyectos; Emulator es autoridad del renderer y de los
controles Android que expone, y Web es autoridad de compilación y firma. WebADB se desarrolla
aparte y no se promete como función integrada en las pantallas de copia.
La biblioteca APK, el build debug y el archivo de versiones release son registros distintos.
El ZIP guardado facilita recuperación, pero el almacenamiento local no es un respaldo externo.
El panel de almacenamiento solo consulta estimaciones del origen: no libera espacio
ni borra datos. Los permisos de almacenamiento de la APK en la biblioteca son virtuales,
acotados a la sesión del invitado, y no conceden acceso al equipo anfitrión.
El candidato permite probar campos de texto, diálogos y listas compatibles, sin
prometer compatibilidad Android total ni dar por actualizada la página pública.

## Brand Commitments

Nombre: apkc studio. Voz directa y técnica en español; cero caracteres de otros alfabetos en la prosa. El usuario pidió explícitamente que el editor no parezca una copia barata de Visual Studio Code.

## Evidence on Hand

[README](README.md), [EDITOR](EDITOR.md), [DESIGN](DESIGN.md) y el [workflow de evolución](.github/workflows/studio-evolution-checks.yml) documentan el producto, sus contratos y las pruebas. Las fichas de CI corresponden siempre a una revisión concreta. No hay testimoniales, métricas de uso externas ni assets de marca además del favicon y los iconos PWA generados en este repo.

## Product Principles

- La edición y compilación local no dependen de un servidor de ejecución; cualquier consulta de catálogo tiene autorización explícita y alternativa local.
- Se distingue lo comprobado de lo aproximado, parcial o pendiente; una importación o una prueba de fixture no es garantía universal.
- El usuario conserva el proyecto y sus datos en su navegador.
- La interfaz es un instrumento de trabajo: jerarquía clara, estado honesto y atajos descubribles.
