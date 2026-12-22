# Reemplazo múltiple, etiquetas compartidas y SDK 35 (22 dic. UTC)

### Studio A5.1
- Contrato puro previo 53523dc4238d89cee615d264363920f983c9e0d9, base de candidato **9a3b0742e8c6203fdd5728e28fd8e638d223a11e**, árbol **90d5dabda6f9b83beee7089d0e2975e95d52e318**, work/dots/A51-reemplazo-lote-ui.
- Búsqueda de guardados; marcar coincidencias explícitas, vista previa antes/después y confirmación. Operación local a borradores con relectura de los bytes y la revisión de todos bajo el candado del proyecto. Si cualquiera cambió no se toca ninguno. Deshacer de grupo mientras todos conservan la revisión y el nodo exacto. No autoguarda. Historial individual sigue disponible si se cambia un borrador después.
- 61 pruebas Node locales y 51 PASS en Chromium de escritorio y táctil, paquete real. Marcador: «PASS: reemplazo múltiple offline, selección explícita, deshacer todo y rechazo sin cambios parciales». Gates exactos: 50961679023 y 50961679015 (job 157325368788). No avanzar integración desde e421a757 hasta ambos success y marcador exacto.

### Emulator A4.3
- Canonical 29afc28c5929a8c005cc6bbcd411c3cae35fc643 (árbol 3268cd83c0bdbc22beb13e170c5190ab443f969b, work/dots/A43-etiquetas-canonicas), directo de c40a2da. Consume el rótulo literal o de recurso del manifiesto sin sustituir controles, renderer ni margen/padding.
- Prueba de Go y paquete Studio Chromium escritorio/táctil con dos APK de prueba: dos rótulos auténticos, caracteres HTML inertes y persistencia. El candidato de Studio que actualiza las fichas antiguas se verifica por separado; no cambiar sus documentos del editor. Al incorporar el pin sobre nueva integración, repetir CI del SHA combinado.
- No se publicó ni se distribuyó la APK de prueba privada. No se alteró la página pública.

### Web: candidato privado
- API35 Connectivity ec5be896edbf4a27a3c9795002fc3da9ca1b0005 (árbol 173066aaf31dd83734db5ad2c8bb152f9cd677eb, hijo ae28029). +85 clases y +703 firmas, sin pérdidas; 78,511/81,183 descriptores en el oráculo congelado. Cada entrada anterior preservada. Dos builds reproducibles, AOSP y avisos de licencia fijados. Sin cambios en API34.
- Javac 17 y Web WASM: dos casos se compilan en el nuevo JAR; JAR anterior/API34 no pretenden resolver DiscoveryRequest, y la constante ausente del inventario se rechaza. No se verificó runtime. Patch de código sin JAR ni fuente privada en custodia local; no push/pin/catálogo.
- Los dos fixes independientes del compilador del checkpoint anterior se están revalidando como candidato combinado, sin cambiar el pin todavía.

### Ownership
Dots mantiene integración. A5.2: esquema sintáctico Java/XML, navegación por declaración y delimitador, sin afirmar resolución semántica. Plegado real de código e índice incremental no se dan por hechos. Sin cambios en main, Pages, USB/Tango ni otros proyectos.

### Cadena de candidatos exacta sobre Studio
1. 9a3b0742e8c6203fdd5728e28fd8e638d223a11e es hijo de contrato 53523dc (que desciende de e421a757); promoción no forzada desde e421a757 después de gates y marcador.
2. 8e32718109d24750600f378b88f52df199234b10 (árbol 39fb8f22fe0643c23ef2fc0928e17ba1185842c7, work/dots/A43-etiquetas-after-lote) hijo directo de 9a3b074. Es delta 54f9312/d4f7dab aplicado sin conflictos, rerun empaquetado con el pin 29afc28 probado, tanto desktop/touch `STUDIO_CANONICAL_APK_LABEL_REPAIR_REAL_PREVIEW` como Node `STUDIO_APK_ETIQUETA_REPARACION_CONFINADA_OK`. Reloj de instalación, actividad, ruta y digest originales intactos; no remueve el antiguo binario. Gates de push de la combinación: test 50962342286 y Studio 50962342235.
3. 5fdcc6b4e611c52414bd380da0e62bb6c43fd664 (árbol 788377325f1c9daeb03d99c05e2ae2a95b18db42, work/dots/A52-esquema-after-etiquetas) hijo directo de 8e32718. Esquema sintáctico acotado Java/XML por archivo, abre el borrador activo y navega a declaración/etiqueta o al delimitador. No cambia ni guarda texto, ignora comentarios/literales conocidos, rechaza pares inválidos, preserva UTF-16, no resuelve referencias semánticas. 3 grupos Node, 52 PASS en desktop/touch sobre candidato A52 sin pin nuevo; repetir combinación exacta con CI y marcador `PASS: estructura Java/XML offline navega el borrador y empareja llaves sin editar ni guardar`. No proclamar plegado ni índice incremental.
