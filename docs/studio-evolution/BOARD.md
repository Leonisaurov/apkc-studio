# Tablero vigente — 22 dic. UTC
Referencia integración comprobada **e610a272d1c8a1b9133470baf1c43c6284f57fc9**; siguiente cadena no desplegada. Evidencia exacta en [checkpoint A5–A7](checkpoints/2026-12-22-A55-A63-A71.md). Estados INTEGRADO/PROBADO no significan publicación en Pages ni dominio de toda la plataforma.

| Frente | Estado | Responsable / alcance pendiente |
|---|---|---|
| A0 / A1 shell | Integrado, parcial | Navegador desktop/táctil y ciertos tamaños; verificar restante accesibilidad/zoom/teclado físico en A8 con entorno autorizado. |
| A2.1 BuildService | Integrado | Debug/artefacto firmado, captura consistente. Release independiente A7.4 integrado, sin publicación. |
| A2.2/2.3 SDK | Integrado, perfil parcial | Catálogo selección/ruta/digest, SDK Google real 34/35; Web propio 34/35 ampliado privadamente, auditar 27–33, no alterar catálogo sin artefacto aprobado. |
| A2.4 USB/físico/WiFi | EXTERNO | Martín lo gestiona por separado: no tocar WebADB/Tango/hardware. Destinos locales conservados. |
| A3.1–3.4 | Integrado | UUID, OPFS, almacén edición, conflictos, ZIP y migración no destructiva; retiro legacy no autorizado. |
| A3.5–3.6 | Parcial integrado | Explorador, buscador rápido, export de archivos/PNG, inventario entre tabs, comparación digest APK. Pendientes de inventario/acciones no acreditadas por prueba; no borrar proyecto. |
| A4.1/4.2 | Parcial integrado | Diseño, jerarquía, inspector, vista dividida, edición de propiedades, paleta/orden/borra, recursos base, PNG. No declarar todos los atributos, variantes ni compatibilidad runtime. |
| A4.3/4.4/4.5 | Parcial integrado | Espaciado por lado medido, cursor no destructivo y etiquetas canónicas, último render válido, recorrido PNG→ZIP→build→píxeles. Comparar más widgets/estilos reales sin hacks app-specific. |
| A5.1/5.2/5.3 | Integrado en subalcances | Búsqueda/reemplazo y lote, esquema y plegado léxico, diagnóstico vivo y real build, autocomplete SDK con digest. No análisis Java semántico completo, no fake refactors. |
| A5.4 | Parcial integrado | Formato conservador Java/XML, diff y undo. Renombrado XML local string/color/dimen candidato af8de7d, vista previa y lote de borradores, rechaza ambiguos/Java/dirty/conflicto. Sin generalidad semántica probada. |
| A5.5 | Integrado | Dos paneles con store único, focus/IME/scroll/conflicto, sesión por UUID. Multicursor no implementado ni engine pesado aprobado. |
| A5.6 | Integrado | Bench pareado y lectura shared; 51fe exacto. 20 pares, resultados exactos, p50 lector -60/-67%; latencia UI p95 desktop variable. |
| A6.1/6.2 | Parcial integrado | Biblioteca por SHA, una sesión/montaje, importación/archivo/export/retirada explícita, logs. Menú/reinicio/fullscreen y EditText e622 integrados; diálogo bbe1 y scroll integrado 35146 con paquete real desktop/táctil. Permisos virtuales b5b7d52 integrados, gate 78/78 y Chromium desktop/táctil. Marco visual 1457767 integrado tras ambos CI y Emulator. Locale real 25e4475 y recarga explícita bb5c78c candidatos; gate Emulator falló marco móvil por toolbar añadida, corrección compacta b3cf728 candidato en CI combinada; perfil mdpi experimental en motor 35518c6 (no UI); resolver limitado AAPT2 real 26c3a8 candidato local, no configuración universal. |
| A6.3/6.5 | Parcial integrado | Clic primario canónico, guest Log.* filtrado, no Logcat físico ni raw host paths. Mantener paridad default; no duplicar renderer. |
| A6.4 | EXTERNO | Físico lo gestiona Martín. |
| A7.1/7.5 | Integrado | Activación local JAR/AAR/ZIP exacta, candado y rollback, ciclo firmado de dos UUIDs con DEX/recursos/manifest idénticos. |
| A7.2 | Integrado | 98ec catálogo mismo origen y cache verificada, metadata/lock explícito e3d5. No transitivas inferidas; offline si índice de sesión cargado y artefacto válido existente. |
| A7.3 | Integrado, defensivo | Permiso Maven fail-closed al revocar, pruebas inertes y estado UUID separado. No red de terceros ni nuevos relays; no activar WISP automáticamente. Integración y CI verdes. |
| A7.4 | Integrado | c747 firma APK/AAB con JKS sintético, verificación externa, temporales propios bajo lock/recuperación tras cierre abrupto, debug intacto; archivo release por build explícito c031, verificado tras recarga, no publicación. |
| A8.1 | Parcial | 51fe vista Android oculta no repinta; cero montajes temporales al cerrar, benchmark acotado. Cuota y accesibilidad integradas; arranque/inventario 20fc469 comparte lecturas por ciclo verificadas (2→1 por APK) sin caché obsoleta. Pendientes memoria/temas/responsive a escala general. |
| A8.2/8.3 | En progreso | Guía exacta 31048 integrada; 57+57 pruebas editor completas, diálogo y scroll candidatos. Accesibilidad 9a6cd falla en Chrome CI; corrección 35146 reproduce y elimina overflow, paquete real 80 pares, cuota y scroll ambos perfiles. Gate remoto combinado verde, 35146 integrado por CAS. Cuota, 80 perfiles accesibilidad y scroll verificados CI. |
| A8.4 | Pendiente | Consolidación final solo tras gates y aprobación de despliegue. No tocar main/Pages; Web código privado hasta pedido expreso. |

## Orden de integración desde 28b2
98ec catálogo → 614c controles → c747 firma release → e3d5 metadata/lock → c031 archivo release. Cada candidato requiere test y Studio evolution checks success del SHA exacto, marcadores y compare identical del padre; no force. Nuevos candidatos defensivos y canónicos se añaden por separado.

## Web
API35: 5,972/5,972 clases auditadas y 81,181/81,183 firmas; las dos diferencias de oracle son miembros heredados accesibles por javac. API34 5,714/5,716 clases y 78,182/78,216 firmas tras corrección de un descriptor anidado incorrecto (sustitución explícita, no suma ficticia). No es compatibilidad runtime. Diferencias reales de default interface y restantes perfiles 27–33 en investigación. Compilador privado arrays/ConstantValue/campos heredados: tests con javac/WASM auténticos, sin cambio de catálogo/pins, no afirmar full suite verde hasta comparar.

No se consolidan ramas ni despliega por este tablero. No desarrollar WebADB, hardware ni otros proyectos por última instrucción. Conservar claims y evidencia en checkpoint; solo Dots integra por CAS.

**11:43 UTC:** A8 y mínimos/journal integrados hasta28b2. Presencia e610 y gravedad+snapshot bc07 en CI; pin de evolución separado sin modificar Pages. Web full nuevo detectó 4 regresiones ya corregidas focalmente, repetir. AAB fallo real en prueba recuperada, investigando.

**11:33 UTC:** presencia Studio exacta 57+57 en CI. OPFS move sobrescribe destino; no UI, prototipo lógico next. Gravedad FrameLayout 51 cajas 0 diff, CI sólo sin deploy. Web varargs focal, fixture SAM reproducible pasó 3 históricas (sintético explícito), full gate en curso. Terminal DEC CI verde y XTGETTCAP en CI.

**11:26 UTC:** Java terminal DEC area attrs in CI; SDK graph6 +10/+200 privado; A3 presencia cooperativa en paquete de prueba, no renombre habilitado.

**11:23 UTC:** A8 b889 y mínimos+journal 28b2 respaldados exactos, CI pendiente. Web 31,211 PASS +22 vs previa, cero nuevas regresiones; SDK graph5 +15/+200 privado. Terminal DEC y guardas editor en progreso.

**11:22 UTC:** A8 proyecto lectura real 2→1 ambos, regresión touch faltante. Mínimos A4.3 41 cajas (10 nuevas +31 previas) y journal OPFS read-only preparatorio probado, candidato combinado local. Web enum extra privado, 83 elegibles. Weight retry en CI.

**11:10 UTC:** arrays/plurals y perfil invitado Studio integrados hasta aad9630, Emulator weight green. Studio weight timeout 20m; nuevo gate29a7 con 30m, cobertura completa. A8.1 comparte IDB por turno en prueba. Web/A3/A4 en paralelo.

**10:18 UTC:** Web nested imports/constructores 16/16 real SDK y 6/6 sintéticos WASM, broad pendiente. Perfil Emulator CI verde. No Pages.

**10:16 UTC:** candidato e1b892b Studio weight+journal pruebas exactas OK, CI en cola. No renombre real.

**10:15 UTC:** A4.3 Studio ba4729 integrado tras 2 CI verdes; Web constructores privados 10/12 real, nested import pendiente.

**10:13 UTC:** A4.3 visibility/weight 12→0 diferencias, 31 cajas total de 3 fixtures; gate nuevo. Journal A3 preparatorio 14/14 pruebas inertes, no renombre real aún. SDK enum pilot privado respaldado, compiler targeted en curso.

**10:09 UTC:** A4.3 ambos gates Emulator verdes, Studio espera; perfil compartido probado desde proyecto y biblioteca, en CI. Full compiler 31,189 PASS / 163 SKIP / 3 fallos fixture ausente, 0 regresiones nuevas. Enum piloto en cierre privado.

**10:06 UTC:** compact locale/recarga/rename INTEGRADOS b3cf728; arrays+relative 1e6f4e3 en CI, perfil invitado canónico dc603854 y Studio adaptador en prueba combinada. SDK grafo agotado 133+488; enum y full gate privado en curso.

**10:00 UTC:** RelativeLayout 6/8→0/8, array/plurals 18/18 + 90/90; Studio A4.3 ba4729 en CI, perfil invitado opt-in ambos navegadores, no Studio todavía. Web graph3 129+488 acumuladas; full compiler 31,177 PASS y 2 discrepancias nuevas reparadas, gate repetición.

**09:53 UTC:** A4.3 canonical 4bde5f56 (0/8 diferencias cajas; CI no-deploy 5c9bc536 pendiente); A6.2 compacto CI verde, Studio b3cf728 pendiente segundo gate; A6.2 variantes a6e05d5 CI pendiente, opt-in; Web inferencia y escritor de recursos privados, gate completo en curso.

# Tablero histórico — primeras fases

| ID | Estado | Responsable | Alcance / desbloqueo |
|---|---|---|---|
| A0.1 | DONE | Dots | Refs, historia, publicación, pins y fuente de artefacto en BASELINE |
| A0.2 | DONE (baseline reproducible disponible) | Dots, perfil de escritorio local pendiente | CI exacto y gates aislados; Local amplía evidencia host/SDK/visual sin duplicar lo ya probado |
| A0.3 | DONE | Dots | Propiedad, pins y claims. Identidad/ref WebADB pendiente externamente, no bloquea shell |
| A0.4 | DONE | QA read-only | Hallazgos visuales y capturas de prueba; no tocar producto |
| A1.1-a | DONE | Dots | Modelo puro y registro en dc273ab4f4a485f73feb85a3033499a7852202a7; Node 6/6 |
| A1.1-b | DONE | Dots | Router y Atrás/Adelante verificados; integrado como candidato 0477266 |
| A1.1-c | DONE | Dots | Paleta y Guardar probados; CI 50231253785 verde, candidato f40dff26 |
| A1.2 | DONE | Dots | Candidato f183a710 probado en paquete oficial; CI 50233517653 aprobado, integración actual |
| A1.3-a | DONE | Dots | Paleta modal y modo teléfono probados; candidato 2b87c2e8, CI 50233937109 verde; integrado |
| A1.3-b | TODO | Dots / Local según entorno | Teclado de dispositivo y perfiles responsive restantes, no probados aquí |
| A1.3-b-tablet | DONE | Dots | c6ca6fa integrado; CI 50239397169 y 50239397174 exitosos; sin hardware |
| A1.3-c | DONE | Dots | Acceso desde Inicio móvil verificado 320/390, CI 50235599451 e integración caf8dd18 |
| A1.3-d | DONE | Dots | ab708ab integrado; CI 50249600590 y 50249600632 aprobados; sin despliegue |
| A1.4-a | DONE | Dots | Accesibilidad del menú Apariencia y sus tokens, conservar todos los temas |
| A1.4-b | DONE | Dots | Claro y Sistema probados en build local, candidato e2f7838, CI 50235061501 verde; integrado |
| A1.5-a | DONE | Dots | 47506c6 integrado; CI 50236252111 y 50236252066 exitosos, sin despliegue |
| A2.1 | DONE | Local → Dots | 9d2806d integrado; CI 50256555013 y 50256554937 verdes, APK firmada en Chromium, sin deploy |
| A2.2-a | INTEGRADO | Local → Dots | d5e9c93: catálogo, gates y APK API35 comprobados |
| A2.2-b | INTEGRADO | Local → Dots | 49fd73c: dos workflows verdes; OPFS aún separado |
| A2.4-a | DONE | Local → Dots | b4e3a48 integrado tras CI 50256677214 y 50256677222; contrato sin hardware |
| A2.4-b-USB | EXTERNO (no retomar) | Martín / propietario WebADB | a2510c8: adaptador tipado, 17 pruebas simuladas; falta cableado del transporte real y UI |
| A2.4-físico | EXTERNO | Martín / propietario WebADB | Dispositivo de prueba identificado, elección y autorización de depuración interactivas |
| A2.4-c-WiFi | EXTERNO | Martín / propietario WebADB | Emparejamiento ADB oficial mediante ayudante local acotado, sin exponer consola |

Cualquier actualización del tablero hace fast-forward sobre coordinación. No tomar una tarea ajena sin reconciliar su claim y ramas.

### 2026-12-22 11:48 UTC — validación transversal, sin publicación
- Studio A3: mapa lógico → ZIP → importación de un UUID nuevo → BuildService Debug real (SDK Google34 exacto), Chromium escritorio/táctil: recurso res/raw/c.txt exacto, a.txt ausente, fuentes originales y ambas copias intactas; ZIP canónicos iguales en ambas pruebas. Rama local 1eb8a51c797e2162782f5a1114388e8fde502ed7, test/docs solamente, respaldo privado libfile_fde3_f-78a1ab5bb22081919a0c878c23c8b1ec_d8610cea2444819182e7e740a735a60c SHA256 5b4bd0dba6521b4dfa102e3a9418064a897ab2b5e21968ab924a84578a09a0a9. Aún no renombre in-place ni prueba de ejecutar APK.
- Web: AAB proto XML mal estructurado (START_TAG antes de descendientes, falta envoltura XmlNode, sin END_TAG). Corregido por contrato, manifiesto y layout ida/vuelta, tipos/IDs, AAPT2 35 XML equivalente y test real JSON preview idéntico. Fixture autónomo t.Chdir(dir); no bundletool disponible. Parche privado commit 2598109a07d5c8acb38a4a68541f861362e32d18 tree d849cc82210ba78c77c5cc737b8cf11070e175b5, Library libfile_fde3_f-5f46c08534f88191ba99c15e82a35608_d8610cea2444819182e7e740a735a60c SHA256 887b296fcbea533e31750bd37a13ccb02430ab1fb8ddc8f0141410cfb253c10e.
- Web consolidación privada: compiler 64704cf + herramientas SDK graph6 exactas (subárbol certificado), commit 01ec4d976c9d0ab374f1e42cc53d94def63e155e tree01aed13720d2ba1eb3a8f4904ad6d0b94daba39b; libfile_fde3_f-3019166260c881919c14bd867d197a1e_d8610cea2444819182e7e740a735a60c SHA 7e574c00de518d537e30d199c890c444e7cc27ee9bb79dbce31a211ae266b99a. Sin push Web. Gate completo del compilador 64704cf en curso. Ronda7 SDK +16 clases/+200 métodos, cero delta contra oráculo; falsopositivo EnumSet.of con F-bound incompatible se mantiene abierto; quedan 17 raíces candidatas y 75 bloqueadas. API27/28 requieren extractor Doclava; 29/30 error de firma genérica no asignada exige prueba; 31/32 (mismo source) 124 raíces y API33 110, sin errores de extractor, candidatos a piloto independiente.
- Studio integración actual 28b2f46f992b0013f5c144222f7da705e42f28d7; gates e610 presencia y bc07 gravedad/mapa siguen en curso, no adelantarlos. Pages no tocado.

### 2026-12-22 11:51 UTC — gate completo y consolidación
- Studio presencia **e610a272d1c8a1b9133470baf1c43c6284f57fc9** integrada en integration/studio-evolution (CAS 28b2→e610, 1 ahead/0 behind, compare identical antes/después). CI 51046548535 y 51046548823 success, job157607672272 marca Presence UUID escritorio/táctil, journal read-only, 2 editores/UUID diferente, cierre abrupto, veto no cooperador, espera locks, cero escrituras; regresiones locale/profile/release/saved library. Siguiente bc07, gate pendiente.
- Studio test real mapa ZIP + importación + build, añadido a workflow exclusivamente staging (dos ejecuciones con SDK34 exacto ya existente). Candidato **bd1528e1f79e3b1ccd97ab7b994e424fe5ebc96b** tree24ab59905a6355e12135cbdf0e39b9c8c653d3fa padre bc07; rama work/dots/A3-mapa-import-build, todavía no promover antes de gates. Páginas intactas, runtime sin cambios.
- **64704cf gate general verde**: 31 255 PASS/163 SKIP preexistentes/0 FAIL, +569 frente a 632332d normalizado; 4 fallos regresión vuelven a PASS, 3 casos SAM con fixture sintético explícito (original ausente); 31 415/31 377 IDs comunes retenidos. JSONL SHA4a6538b725e1bbb7e75c9050f1bc340e92e81a587cfe43f6c993dfb26cb96eec; comparación SHA73ca23da60bb7b60f7bb43ffa8ddd2d4e4eb4e4e764245887aacce0a14f8bf54. Usuario informado. 
- Graph7 standalone ea0768f2dec96fcc014b56e2df376313d3b81421 tree7f87d9dbc30527079b3ca43829e9d45faa458795 Library libfile_fde3_f-b6988e7bb1dc8191ad101127ca9061a4_d8610cea2444819182e7e740a735a60c SHA e284dd1c5d7f1f905a149c996683298e161b256bfbd9af23e09fa22e043de452. JARs 34 b0d55149.../35 fe9c503c..., 6+6 javac y 6+5 WASM 2ce9b1d, un falso positivo EnumSet F-bound abierto; 17 candidatas /75 bloqueadas. Combinado privado 7ffd65b9b1737efe2cfbd270b8785b3d9d8338b3 treeeebfb6fa34b9de8b5f68040df00fc2a929ad1ff2 (sobre 2598109 AAB), SDK tree1cc943b1946dac47dbf260caf08c2c592bfe092d; libfile_fde3_f-eee1840c82088191b464d50f84a47ced_d8610cea2444819182e7e740a735a60c SHA15c4c3c7b87c5a2972d788d35fe5e09c084b53251830312245f6f689766567c2. En combinado, nueve tests AAB/ProtoXml/AAR/signing PASS reales (apksigner v1/v2/v3 y zipalign), SDK tools/androidjar test ./... PASS. Logs SHA0eb13ccb370a9e66fb77163765faac48bf8d5393b1b03e1baab4e6ceaa217b83 y ad24ec9770edc1598ec3a0a89917a581d31edb64251affdd65fdee9ae95af7a3; no gate completo aún sobre AAB+SDK combinados. No push Web.
- Siguiente: delegado piloto SDK31/32 exact sources; terminal DECLRMM/DECSLRM general, fuera de host. Pendiente prueba persistente A3 in-place y cobertura A4/A5; no modificar proyectos originales ni claims sin prueba.

### 2026-12-22 11:57 UTC — márgenes DEC y API31/32
- Emulator terminal Java SE: **02ddf03f14a4602a8e5798b95c6eb307178aee53** tree5aab93b244a6ac5f51340eaea4d9ffdfd8559428 padre ab5dbcc4; DECLRMM/DECSLRM, CUP/DECOM, scroll/edición acotada, wide cells e imágenes enteras, sin tocar pane exterior, Node y browser completos. Canon sin workflow/deploy; CI-only 49c4c94a59992afe28811a7776695141c3ce0d29 tree0b15f1fa189c651a6aa4242598017b9b4f6232f0 run51050997752 verde job157622788110, marker HORIZONTAL_MARGINS_SPLIT_PANES_RENDER_OK x2, DEC/XTGETTCAP x2, component suite (no boot guest). Patch libfile_fde3_f-35a4464cfc5c8191915f12bdf276cfac_d8610cea2444819182e7e740a735a60c SHA a4710aac20beb3a9e58cf8df79dd4dce8bb87f1c3c4099c95c4e7d50b7b2b16c.
- Studio A3 mismo UUID laboratorio referencia física inmutable aislada fuera /proyectos, IDB CAS versionado strict. 2 ventanas, una revision1, snapshot antiguo exacto, cierre/reapertura, ruta/bytes/timestamps físicos idénticos, veto versión no compatible, detección alteración de misma longitud; escritorio/táctil y Node19/19. No garantiza lectores no cooperantes ni adopción runtime real. Remote 4009c06fef2372f28201ca37837063b8b9f5d314 treea2fa1482e703cc80fe65eca1055447fb71bd63ae padre bd152, branch work/dots/A3-referencias-fixture, both CI pendientes 51051167410/51051167394. Library libfile_fde3_f-6ad01902b7e08191ab46199f6d1ec279_d8610cea2444819182e7e740a735a60c SHA e5b569b0c2d422e928177ae3383227171640387b1aad2bb71099c541f48ee885. A3 import build bd152 CI51050209829 success/51050209942 in progress. No promover antes bc07 gates.
- Web piloto 31/32 a52ed243a639fc38299703ee3fd719f0f4b4e55e: +8/+37, oráculos completos 5065/70409 y5071/70489, 4pos/4neg ambos javac/WASM 2ce9b1d, 116 raíces y131 owners bloqueados. Library libfile_fde3_f-85f63dfbc2688191b1c47c990046755b_d8610cea2444819182e7e740a735a60c SHA c9f73cd2039f7e0af56f7e77e0caaa8b84d0ed1e0ef2f3039f6abb9dc103396b; compuesto b719191f2d621e0e1fe39ad65edc9f3b4fc5b26e tree9f0cf79beb849cb763358355214179aa78942174 libfile_fde3_f-eda226e10f208191b3c57005528bee99_d8610cea2444819182e7e740a735a60c SHA87fbc48a1e214b3fbfc84e360fb2492c224f61a47a2c218f7bc13f16ffc0ed1b. Flags default/static histórico 31/32 **3a5c6dfdbc75dddea62989ec6fde23619807e44d** 93/392 y95/397, reproducibilidad inversa exacta, 3 interfaces superpuestas conservan firmas, JARs SHA366811c4.../27b7ec5b... y javac/WASM dispatch invokeinterface/invokestatic, 2 huecos compilador documentados (argumento String inválido vs IntUnaryOperator, lookup método default heredado clase concreta), otros negativos correctos. Library libfile_fde3_f-639c3665197c819197461e76953454eb_d8610cea2444819182e7e740a735a60c SHAea3165abee603641b7551a2f106ff0413eab82243c842f34b22b29c22cda3f50; aún no compuesto. 
- Web smallestWidth e03d0cf compuesto 698daea3a5ed2f11be673167fbc7e75e26a543ed tree b638efec2c6156e2a2386a0bfca21e8e76100928, 4 pruebas PASS, Library libfile_fde3_f-b9e423f020d881918ab0598bd7a69306_d8610cea2444819182e7e740a735a60c SHA d5e713d118e41db0a15464804b76f4ed1a0ae8f65c645d6f3c464a789d4f4c15. UTF16 ya estaba integrado 7188fab, no duplicado. F-bound inferencia destino explícito genérico (no hardcode EnumSet), standalone 4dcf4c17b9924e9550e85f21a9d1cb778130a2b6, 121 subtests, 18/18 decisiones SDK34/35 reales (10pos 8neg) comprobadas, Library libfile_fde3_f-bb64da2aa4888191901bc8061aeec0b5_d8610cea2444819182e7e740a735a60c SHA d9e119... Combinado **7ec202fcf8320b290777c49190a9db8906c3b4b1 tree16605459b96601d6d472f70c72590769c3125bb6** libfile_fde3_f-b213e665a4bc8191aaae8ccba82fc884_d8610cea2444819182e7e740a735a60c SHA9579d676b59e46db40ed47d42c96dc03d980054e3e99c3ffe331cfb611cde004; gate completo en curso session67507, logs full-web-compiler-7ec202f.jsonl en apkc-dec22, exact SDK34 hash y mismos fixtures ignored. No editar checkout hasta termine. Comparar 64704cf, 163 skips históricas; AAB scoped/SDK verde; WASM exact F-bound aún pendiente. Disk ~930MB tras retirada de paquetes web generados antiguos, código/evidencias conservados. No push Web; no publicar Pages.
