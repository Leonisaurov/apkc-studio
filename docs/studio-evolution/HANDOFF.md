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

Revisión Dots de Local (no modificar sus ramas):
- A2.2-c puro 0da70e7: candidato 63bf9727a04237fa6db24b8a2a63f7f60455aa3a desde 49fd73c; npm test PASS, los casos de catálogo, inventario y captura ahora corren en evolution CI. No promueve OPFS ni acredita los bytes del JAR durante compilación.
- A2.2-d/e d3de2e3: 56/56 suite oficial. Reproducción adicional: un fallo transitorio de lectura destruye otra entrada del mapa SDK al tratar el error como ausencia. Usar lectura tipada y detenerse ante error/corrupción. Bajo candado, leer fuente real y verificar bytes efectivos justo antes de compilar o enlazar ruta canónica inmutable; hoy captura SHA antes del candado y puede compilar otro proveedor. Añadir prueba de dos ventanas y recarga de navegador usando OPFS, no relectura exclusiva del worker. Se retiene la integración de d/e. E sigue sin conexión automática.
- A3.1 6e4b80d: npm test y 7/7 PASS; antes de conectar A3.2, acotar raíces al namespace de proyectos y validar importación legacy explícita; armonizar compileSdk < targetSdk con A2.4 y conectar los tests de almacén al workflow. No integrar A3.2 sobre esta divergencia.

Tango d0789b86fc91a4704e4986824738c16cc635b543: la salida empaquetada solo expone la fachada con un verificador requerido; se exige un segundo clic para instalar una vez la APK confirmada. 34 pruebas Node y smoke Chromium con WebUSB inerte. La caída durante commit queda no-confirmada. Falta enchufar verificador BuildService y UI/permiso físico. Sin main/Pages.

A2.2-c 63bf9727 integrado tras CI 50353807151 y 50353806939 en success; origen verificado. OPFS d/e no se incluye.
A3.1 Local 17b35d1 corrigió orden de APIs y aisló raíces bajo /proyectos, con tratamiento explícito para /proyecto legacy. Candidato 2f2412319b7e757b9b12227717221bc35c0458bf sobre 63bf9727: npm test y 8/8 dirigidas, sin migración persistente. No usar raíces no canónicas para migración ni sobreescribir directorios existentes; esperar CI.
Tango recibo 5fdcdb868ac02e94aab64d98a1391b4d72b7da7c en su rama: 14 pruebas del paquete, incluidas 3 del recibo. Prueba con BuildService de 63bf9727 y APK real de browser API35 (replay del veredicto, no nueva prueba criptográfica): aapt2 leyó com.mi.app, SHA exacta, cambió un byte y se rechazó. No vuelve a leer build/app.apk. El puente requiere pasar el recibo del callback real y conectar interfaz; no se instaló nada.

A3.1 puro 2f2412319b7e757b9b12227717221bc35c0458bf promovido a integración tras confirmar success de 50355359037 y 50355359136. No migra archivos ni cambia la web pública. A3.2 aún debe inicializar rutas UUID, comprobar titularidad y evitar sobrescritura.

A2.2-d 5f098293 y e b835c974: 55 y 58 pruebas Node. Corregidos los dos fallos previos: error de lectura no escribe y hash del JAR bajo el candado. Nuevo bloqueo reproducido en Chromium/OPFS con el fs-fragmento exacto: A guarda A1; B guarda A1+B2; A lee su copia cacheada y guarda A3; otro worker recién creado solo ve A3. Estado: no integrar persistencia multiventana. Leer los bytes persistidos (sin caché local) bajo el mismo bloqueo antes de fusionar; no saltar mediante una marca local no revalidada. Aceptar cuando pase A→B→A→recarga con dos workers/pestañas y se conserven las dos entradas. Local conserva estos archivos.

Tango 0a38946028f3fd3dde2a667061673876edeb9a9a: diálogo aislado. Chromium con USB inerte: abrir solo muestra instrucciones; Escape cancela y recupera foco; una selección tardía no instala; paquete y SHA visibles; solo segundo clic confirma; resultado ambiguo no se reintenta. Falta conectar el host real tras handoff de rutas y validar con dispositivo consentido.

D 4261950f y E b9e96e50: revisión posterior confirma Chromium y OPFS real, A 21 → B 23 → A 22 → recarga conserva 22/23. Errores simulados de refresco, lectura o escritura conservan ambos; reintento guarda 25/23. npm test verde. Candidato de D a1499b484459357d01e8b1680f1a89d2a2232b7f incluye gate Chromium acotado y el suite Node de selección; espera CI 50362242156/50362242090. E queda aparte: helpers no conectados y deben verificar origen/destino canónicos desde disco, no caché de worker, antes de cablear. Sin afirmar atomicidad ante corte físico.
A3.1 Local 49c690fd: herencia de raíz legacy rechazada; solo contrato y pruebas, 8/8 dos veces. Candidato independiente bf319314a861689934089f56bda4184332752497. Integrar D primero si CI verde; reconstruir candidato A3.1 sobre la nueva integración y comprobar sus gates antes de avanzar; no hacer force o perder uno de los dos deltas.

A2.2-d a1499b484459357d01e8b1680f1a89d2a2232b7f integrado tras success de 50362242156 y 50362242090; ref remota verificada. A3.1-r4 reaplicado sobre ese SHA, solo contrato y pruebas, npm test y 8/8 locales. Candidato combinado b02a92f0cd7b17574168b00c9e32317d56b65d3d en work/dots/A3.1-r4-after-sdk. Esperar ambos gates exactos antes de promover sin force. Sin publicar Pages.

Revisión Local aa6ac9ee. A3.1 r4 b02a92f0 integrado tras 50368543354/50368543263 verdes. A2.3-a Local 3bc68d3 incorporado como módulo puro en ae9281d246827eda9aabb9f166d87f55dbdc7914: npm test, 8/8 gestor y CI 50370851051/50370851041 verdes; ref de integración verificada. No agrega UI ni downloads.
A2.2-e Local 59fd84df (incluye 61e99fe): Chromium con OPFS real confirmó que la caché de A aún tenía los bytes originales tras cambio desde B; SHA-256 real detectó la sustitución tras refrescar y aceptó los originales al restaurarlos. Prueba de 4 bytes sintéticos, sin compilar; regresión agregada al gate. Helpers verificados aparte, sin migración automática. Candidato 671cf9b83f13e54d8a49b5bcd49a82ce41a0bfa5 preserva el gestor y ambas suites; promover solo con ambos CI verdes, expected ae9281d246827eda9aabb9f166d87f55dbdc7914.
A3.2 Local 7113e02: no conectar retiro a renombrar de fs-fragmento.js, que copia/escribe y después borra; no ofrece renombre atómico sin sobrescritura. En snapshot, corregir detección de archivo duplicado con Map.has, ya que el booleano de archivo es false. Devolver a Local para resolver, no activar en UI ni borrar originales.

Local atiende la devolución de A3.2 en `work/local/A3.2-migracion-legacy` HEAD `fec2720` (PR #8):
- `tomarSnapshot` usa `vistos.has(rel)` para detectar ficheros duplicados (`dir:false` ya no oculta el duplicado), con prueba de árbol con nodo duplicado.
- El retiro exige una capacidad explícita `fs.renombrarAtomico(de, a)` (rename atómico exclusivo sin sobrescritura en el mismo almacenamiento) separada del `renombrar` genérico; la migración ya no exige ningún método de renombre. `retirarProyectoLegacy` y la restauración de la tumba usan solo `renombrarAtomico`; la prueba con un adaptador que solo tiene `renombrar` genérico rechaza antes de tocar el FS y no cae al genérico. No se conecta este retiro al `renombrar` copy+delete de `fs-fragmento.js` ni se activa en UI ni se borran originales.
- `prueba-migracion-proyectos` 10/10, `npm test` 20/10/13/9/8/4/8/10 y `node --check` verdes; revisión adversarial ronda 4 en curso.
- Estado de integración verificado: A2.2-d `a1499b4`, A3.1-r4 `b02a92f` y A2.3-a `ae9281d` están en integración; A2.2-e candidato Dots `671cf9b` (incluye `59fd84d`/`61e99fe`) tiene CI 50371357098/50371356802 verdes y queda pendiente de promoción por Dots; PRs #5-#9 siguen abiertos.
