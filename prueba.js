// prueba de humo con node: genera el zip con el mismo código que la página y lo escribe en
// disco; después python zipfile y zipcheck.py del harness tienen que estar de acuerdo.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildProject, makeZip, analyze, RULES, crc32, DESCRIPCIONES } from "./app.js";
import * as pestanaMod from "./pestana.js";
import { Historial } from "./historial.js";
import { fusionar } from "./fusion.js";
import { leerZip, normalizarEntradas, zipDelArbol, paqueteDelManifiesto, nombreDeZip, rutaSegura,
  ajustesDelManifiesto, conAjustes } from "./proyecto.js";
import { htmlConfiable } from "./tt.js";
import * as vistaPrevia from "./vista-previa.js";
import * as lienzoRecursos from "./lienzo.js";
import * as previaPanel from "./previa-panel.js";
import * as paneles from "./paneles.js";
import * as autocompletado from "./autocompletado-datos.js";
import * as xmlEditor from "./xml-editor.js";
import * as vistaXml from "./vista-xml.js";
import * as layoutEditor from "./layout-editor.js";
import * as permisosMod from "./permisos.js";
import * as instaladas from "./instaladas.js";
import { hashSha256 } from "./ultima-apk.js";
import * as depsMod from "./deps.js";
import * as coordMod from "./deps-coordenada.js";
import * as wispMod from "./wisp.js";
import { conectarAtajoWispEmulador } from "./red-general.js";
import { CAS_WISP_PEM, CAS_WISP_SHA256 } from "./cas-wisp.js";
import { bufferDelManifiesto, crearAjustes } from "./ajustes.js";
import { crearFs } from "./fs-fragmento.js";
import { CLAVE_CONSOLA_HOTSWAP, leerModoConsolaHotSwap, guardarModoConsolaHotSwap,
  mostrarConsolaHotSwapAlInicio, mostrarConsolaHotSwapAlTerminar } from "./consola.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const a = { buildProject, makeZip, analyze, RULES, crc32 };

const estado = {
  name: "Hola apkc", package: "com.hola.apkcstudio", minsdk: "21", targetsdk: "33",
  hello: "Hello World!", button: true, kotlin: process.env.STUDIO_KOTLIN === "1", libs: true,
  native: true, assets: true, device: true,
};
if (estado.kotlin) estado.package = "com.hola.apkcstudio.kt";

let fallos = 0, omitidos = 0;
const mal = (msg) => { fallos++; console.log("  FALLO:", msg); };
{
  const accion = pestanaMod.crearAccionHotswap();
  let llamadasWorker = 0;
  const entreFases = pestanaMod.solicitarCancelacionHotswap({ accion,
    cancelarComando: () => { llamadasWorker++; return true; } });
  const segunda = pestanaMod.crearAccionHotswap();
  const nuevaSinArrastre = !segunda.cancelada && segunda !== accion;
  if (!entreFases || accion.faseCancelacion !== "preflight" || llamadasWorker !== 0 || !nuevaSinArrastre ||
      pestanaMod.solicitarCancelacionHotswap({ accion }) || llamadasWorker !== 0) {
    mal("HotSwap cancela entre fases sin tocar el worker ni filtrar estado a la siguiente ejecución");
  }
  const ejecucion = { canceladaPorUsuario: false, accion: segunda, etapa: "verificacion" };
  const activa = pestanaMod.solicitarCancelacionHotswap({ accion: segunda, ejecucion,
    cancelarComando: () => { llamadasWorker++; return true; } });
  if (!activa || llamadasWorker !== 1 || !ejecucion.canceladaPorUsuario ||
      segunda.faseCancelacion !== "verificacion") {
    mal("HotSwap cancela el comando activo de verificación y conserva la fase exacta");
  }
  if (pestanaMod.solicitarCancelacionHotswap({ accion: segunda, ejecucion,
      cancelarComando: () => { llamadasWorker++; return true; } }) || llamadasWorker !== 1) {
    mal("dos clics rápidos en Cancelar no matan ni cuentan el mismo worker dos veces");
  }
  const aplicando = pestanaMod.crearAccionHotswap();
  aplicando.etapa = "aplicacion";
  if (pestanaMod.solicitarCancelacionHotswap({ accion: aplicando }) || aplicando.cancelada) {
    mal("HotSwap no ofrece cancelación falsa cuando el intercambio ya está aplicándose");
  }
}
{
  const datos = new Map();
  const almacen = {
    getItem: (clave) => datos.has(clave) ? datos.get(clave) : null,
    setItem: (clave, valor) => datos.set(clave, String(valor)),
  };
  if (leerModoConsolaHotSwap(almacen) !== "solo-errores" ||
      mostrarConsolaHotSwapAlInicio("solo-errores") ||
      !mostrarConsolaHotSwapAlTerminar("solo-errores", true) ||
      mostrarConsolaHotSwapAlTerminar("solo-errores", false)) {
    mal("HotSwap no mantiene el emulador quieto al inicio y abre diagnóstico solo en error");
  }
  if (!guardarModoConsolaHotSwap("siempre", almacen) || datos.get(CLAVE_CONSOLA_HOTSWAP) !== "siempre" ||
      !mostrarConsolaHotSwapAlInicio(leerModoConsolaHotSwap(almacen))) {
    mal("la preferencia Siempre visible no persiste ni abre la consola al iniciar HotSwap");
  }
  guardarModoConsolaHotSwap("manual", almacen);
  if (mostrarConsolaHotSwapAlInicio(leerModoConsolaHotSwap(almacen)) ||
      mostrarConsolaHotSwapAlTerminar(leerModoConsolaHotSwap(almacen), true)) {
    mal("la preferencia Manual abre la consola sin una acción explícita");
  }
  const bloqueado = { getItem() { throw new Error("storage bloqueado"); }, setItem() { throw new Error("storage bloqueado"); } };
  if (leerModoConsolaHotSwap(bloqueado) !== "solo-errores" || guardarModoConsolaHotSwap("siempre", bloqueado)) {
    mal("la preferencia HotSwap falla de forma segura si el almacenamiento no está disponible");
  }
}
{
  let pantallaClicks = 0, focoConPrevencion = false;
  const escuchas = {};
  const boton = { addEventListener: (nombre, fn) => { escuchas[nombre] = fn; } };
  const pantalla = { click: () => { pantallaClicks++; } };
  const campo = { focus: (opciones) => { focoConPrevencion = opciones?.preventScroll === true; } };
  const doc = {
    getElementById(id) {
      if (id === "previa-abrir-wisp") return boton;
      if (id === "vista-red-url") return campo;
      return null;
    },
    querySelector(sel) { return sel === 'button[data-vista="vista"]' ? pantalla : null; },
  };
  const atajo = conectarAtajoWispEmulador({ documento: doc });
  if (!atajo || typeof escuchas.click !== "function") {
    mal("el emulador no registra el atajo visible al control WISP existente");
  } else {
    escuchas.click();
    if (pantallaClicks !== 1 || !focoConPrevencion) {
      mal("el atajo WISP no abre Pantalla y enfoca su campo URL sin salto de scroll");
    }
  }
  if (conectarAtajoWispEmulador({ documento: { getElementById: () => null } }) !== null) {
    mal("el atajo WISP instala una ruta alternativa cuando falta el control real");
  }
}
const historialDireccion=Historial.crear("direccion","original");
const idDireccion=Historial.agregar(historialDireccion,"nuevo",{seleccion:[1,3],direccion:"backward",scroll:[12,4]});
if(historialDireccion.nodos[idDireccion]?.dir!=="backward")
  mal("la historia del documento pierde la dirección de selección");

if (pestanaMod.plazoHospedador([])!==20000 ||
    pestanaMod.plazoHospedador([{tipo:"ejecutar",claveDebug:false}])!==20000 ||
    pestanaMod.plazoHospedador([{tipo:"leer"},{tipo:"ejecutar",claveDebug:true}])!==90000) {
  mal("solo la creación de una clave de depuración aumenta el plazo acotado del worker");
}
// Un «no aplica» legítimo (binario o repo de fuera que el escenario no fija) se dice y se CUENTA:
// antes se imprimía y se olvidaba, así que el resumen no dejaba rastro de lo que no se había medido.
const omite = (msg) => { omitidos++; console.log("  (no aplica:", msg + ")"); };

const p = a.buildProject(estado);
const entradas = Object.entries(p.files).map(([r, t]) => [estado.package + "/" + r, t]);
for (const d of p.dirs) entradas.push([estado.package + "/" + d + "/", ""]);

// El nombre de la app es texto del usuario: sin escapar rompe el XML del manifiesto y de
// strings.xml. La paridad con las plantillas se mantiene para los nombres normales (arriba).
{
  const hostil = a.buildProject({ ...estado, name: 'Mi "App" & Co' });
  const manifiesto = Object.entries(hostil.files).find(([r]) => /AndroidManifest\.xml$/.test(r));
  const esperado = 'android:label="Mi &quot;App&quot; &amp; Co"';
  if (!manifiesto || !manifiesto[1].includes(esperado) ||
      /android:label="Mi "App"/.test(manifiesto[1])) {
    mal("el nombre de la app no se escapa en el manifiesto: " +
      (manifiesto ? manifiesto[1].split("\n").find((l) => l.includes("android:label")) : "sin manifiesto"));
  }
  for (const [ruta, texto] of Object.entries(hostil.files)) {
    if (/\.xml$/.test(ruta) && texto.includes('Mi "App" & Co')) {
      mal("el nombre de la app no se escapa en " + ruta);
    }
  }
}

// 1. lo que se genera es código: un carácter fuera de ascii dentro de una plantilla copia
//    literal de apkc/template/* rompe el XML y aapt2 lo rechaza en el telefono. Los LEEME
//    son prosa para quien descomprime, y esos si pueden llevar tildes.
for (const [ruta, texto] of Object.entries(p.files)) {
  if (!/\.(xml|java|kt)$/.test(ruta)) continue;
  const raros = [...new Set([...texto].filter((c) => c.charCodeAt(0) > 127))];
  if (raros.length) mal(`${ruta} lleva ${raros.length} caracteres no ascii: ${raros.join(" ")}`);
  // un placeholder que no se sustituyo, o un undefined que JS convirtio en texto: el fichero
  // compila y la app sale diciendo "undefined" o mostrando "{{toast}}"
  for (const mala of texto.match(/\{\{\w+\}\}/g) || []) mal(`${ruta} conserva ${mala}`);
  for (const linea of texto.split("\n")) if (/\bundefined\b/.test(linea)) mal(`${ruta}: ${linea.trim()}`);
  const llaves = (texto.match(/\{/g) || []).length, cierres = (texto.match(/\}/g) || []).length;
  if (/\.(java|kt)$/.test(ruta) && llaves !== cierres) mal(`${ruta}: ${llaves} llaves abiertas, ${cierres} cerradas`);
}

// 2. y las partes fijas tienen que ser las del repo, no la versión que uno recuerda: lo que
//    se exige es que todo atributo que apkc escribe esté ahí y bien escrito. La página añade
//    cosas que la plantilla del repo no tiene (un Boton, extractNativeLibs) y eso no es un fallo.
const repo = process.env.APKC_REPO || path.join(process.env.HOME, "Develop/Go/apkc");
const plantillas = { "AndroidManifest.xml": "manifest", "res/layout/main.xml": "layout", "res/values/styles.xml": "styles" };
const token = (s) => [...s.matchAll(/android:[A-Za-z][A-Za-z0-9]*|<[?/]?[A-Za-z][\w.-]*/g)].map((m) => m[0]);
for (const [ruta] of Object.entries(plantillas)) {
  const origen = path.join(repo, "template", path.basename(ruta));
  if (!fs.existsSync(origen)) { omite("sin repo en " + origen + ": comparación con la plantilla del repo"); continue; }
  const esperado = new Set(token(fs.readFileSync(origen, "utf8")));
  const obtenido = new Set(token(p.files[ruta]));
  // maxSdkVersion se omite a propósito: fijar la API máxima en el manifiesto generado deja la
  // app sin poder instalarse en versiones futuras (docs/plan.md, B1)
  const faltan = [...esperado].filter((t) => !obtenido.has(t) && !t.startsWith("<?") &&
    t !== "</manifest>" && t !== "android:maxSdkVersion");
  if (faltan.length) mal(`${ruta} no tiene ${faltan.join(", ")} como en ${origen}`);
}

const buf = Buffer.from(a.makeZip(entradas));
const tmp = process.env.PREFIX ? path.join(process.env.PREFIX, "tmp") : process.env.TMPDIR || ".";
const salida = path.join(tmp, process.env.STUDIO_OUT || "studio-test.zip");
fs.writeFileSync(salida, buf);
console.log("zip:", salida, buf.length, "bytes,", entradas.length, "entradas");

// 2b. la plantilla Contador no puede ser un adorno: cambia el layout y la actividad, y conserva
// el package y el manifiesto. Se comprueba en node y e2e la compila de verdad.
const contador = a.buildProject({ ...estado, template: "contador", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const actContador = contador.files["src/" + estado.package.split(".").join("/") + "/MainActivity.java"];
const layContador = contador.files["res/layout/main.xml"];
if (!/TextView total;/.test(actContador) || !/total\.setText\("Pulsos: " \+ pulsos\)/.test(actContador)) {
  mal("la plantilla Contador no escribe el campo y la cuenta");
}
if (!/@\+id\/total/.test(layContador) || !/@\+id\/pulsar/.test(layContador)) {
  mal("la plantilla Contador no declara los ids que usa la actividad");
}
if (/Hello World!/.test(layContador)) mal("la plantilla Contador conserva el texto de Hola mundo");

// 2c. las tres plantillas nuevas se comprueban igual: mismo rigor de ascii y placeholders que el
// proyecto base, y contenido propio en los ficheros que las distinguen. e2e.sh las compila.
const plantillasNuevas = {
  ciclo: { java: [/public void onCreate\(Bundle savedInstanceState\)/, /public void onStart\(\)/,
    /super\.onStart\(\)/] },
  menu: { java: [/public boolean onCreateOptionsMenu\(Menu menu\)/, /menu\.add\("Opciones"\)/,
    /new MenuItem\.OnMenuItemClickListener\(\)/] },
  traducido: {
    java: [/public void onCreate\(Bundle savedInstanceState\)/],
    "res/layout/main.xml": [/android:text="@string\/saludo"/],
    "res/values/strings.xml": [/<string name="saludo">Hello!<\/string>/],
    "res/values-es/strings.xml": [/<string name="saludo">Hola!<\/string>/],
  },
};
const rutaJava = "src/" + estado.package.split(".").join("/") + "/MainActivity.java";
for (const [nombre, esperado] of Object.entries(plantillasNuevas)) {
  const pr = a.buildProject({ ...estado, template: nombre, kotlin: false, libs: false,
    native: false, assets: false, device: false });
  for (const [ruta, texto] of Object.entries(pr.files)) {
    // El ASCII se exige al código que compila; LEEME.txt es prosa en español y lleva tildes,
    // como dice la comprobación 1 de este mismo fichero. Los marcadores se vigilan en todos.
    if (/\.(java|kt|xml)$/.test(ruta)) {
      const raros = [...new Set([...texto].filter((c) => c.charCodeAt(0) > 127))];
      if (raros.length) mal(`plantilla ${nombre}: ${ruta} lleva ${raros.join(" ")}`);
    }
    for (const mala of texto.match(/\{\{\w+\}\}/g) || []) mal(`plantilla ${nombre}: ${ruta} conserva ${mala}`);
    for (const re of esperado[ruta] || (ruta === rutaJava ? esperado.java : []) || []) {
      if (!re.test(texto)) mal(`plantilla ${nombre}: ${ruta} no contiene ${re}`);
    }
  }
  if (nombre === "traducido") {
    if (!pr.dirs.includes("res/values-es")) mal("la plantilla traducida no crea res/values-es");
    if (!/android:label="@string\/app_name"/.test(pr.files["AndroidManifest.xml"])) {
      mal("la plantilla traducida no etiqueta la app desde @string/app_name");
    }
  }
}

// 2c-bis. la plantilla «Ciclo» fija el contrato de emulación que `apkc preview` publica en su
// JSON. Medido el 2026-11-24 con el apkc nativo 46a9a792 sobre la apk generada por este mismo
// buildProject: en reposo, `ejecucion.consola` trae el Toast "Ciclo: onCreate" (secuencia 1),
// `ejecucion.capturas` el Activity.setTitle "Ciclo: onStart", `ejecucion.ciclo` es
// [onCreate, onStart], `pasos`=15, `nodos`=2 y el TextView dice "Hello World!"; con --recrear,
// `pasos`=30, hay dos Toasts y el ciclo se repite [onCreate, onStart, onCreate, onStart], y el
// JSON es byte a byte idéntico al repetir el mismo guion. Estas tres llamadas son la causa de esas
// tres huellas: si se quitan, la app sigue compilando pero el emulador no tiene nada que publicar.
// El recorrido en tiempo de ejecución se comprueba en e2e.sh; aquí se fija la parte que depende
// exclusivamente del generador, sin binarios ni navegador.
const cicloEmulacion = a.buildProject({ ...estado, template: "ciclo", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const actCicloEmulacion = cicloEmulacion.files["src/" + estado.package.split(".").join("/") + "/MainActivity.java"];
if (!/Toast\.makeText\(this, "Ciclo: onCreate", Toast\.LENGTH_SHORT\)\.show\(\);/.test(actCicloEmulacion)) {
  mal("plantilla Ciclo: falta el Toast de onCreate que preview publica en ejecucion.consola");
}
if (!/public void onStart\(\)/.test(actCicloEmulacion) || !/super\.onStart\(\);/.test(actCicloEmulacion) ||
    !/setTitle\("Ciclo: onStart"\);/.test(actCicloEmulacion)) {
  mal("plantilla Ciclo: faltan onStart/super.onStart/setTitle que preview publica en capturas y ciclo");
}
if (!/android:text="Hello World!"/.test(cicloEmulacion.files["res/layout/main.xml"])) {
  mal("plantilla Ciclo: el layout ya no muestra el texto que preview devuelve en raiz.hijos");
}

// 2c-ter. la plantilla traducida también se EMULA, no solo compila: `apkc preview` del apk que
// generó buildProject devuelve un modelo medido el 2026-11-24 con apkc 46a9a792 (ver el informe
// del subagente). Se copia ese JSON para que la suite de node no dependa del binario nativo.
// Contrato medido: pantalla positiva, nodos y pasos de ejecución, y el nodo id/saludo resuelve
// @string/saludo al texto BASE de values/ ("Hello!"). El «Hola!» de values-es/ NO llega al modelo:
// `bloqueDeTipo` (apkc/recursos.go:604) elige siempre la configuración base y `preview` no acepta
// idioma, así que sin pedir locale el intérprete no aplica la traducción. Se fija aquí para que no
// se confunda «está en resources.arsc» con «llega al emulador».
const modeloTraducido = JSON.parse(`{"paquete":"com.hola.traducido","version":"0.1","actividad":".MainActivity","layout":"res/layout/main.xml","pantalla":{"x":0,"y":0,"ancho":360,"alto":640},"aproximado":true,"nodos":2,"ejecucion":{"actividad":"com.hola.traducido.MainActivity","metodo":"onCreate","pasos":6,"pantallas":["com.hola.traducido.MainActivity"],"ciclo":["com.hola.traducido.MainActivity.onCreate"]},"raiz":{"tipo":"LinearLayout","ancho":"match_parent","alto":"match_parent","gravity":"center","rect":{"x":0,"y":0,"ancho":360,"alto":640},"hijos":[{"tipo":"TextView","id":"id/saludo","idRef":"0x7f010000","texto":"Hello!","estilo":"@0x01030042","ancho":"wrap_content","alto":"wrap_content","rect":{"x":148,"y":308,"ancho":64,"alto":24}}]}}`);
const lineaTraducido = "un aviso suelto\n" + JSON.stringify(modeloTraducido) + "\n[apkc] finished in 1ms\n";
const leidoTraducido = vistaPrevia.modeloDeSalida(lineaTraducido);
if (!leidoTraducido || leidoTraducido.paquete !== "com.hola.traducido") {
  mal("modeloDeSalida no lee el modelo de la plantilla traducida");
} else {
  if (!(leidoTraducido.pantalla.ancho > 0 && leidoTraducido.pantalla.alto > 0)) {
    mal("el modelo de la traducida no trae pantalla positiva");
  }
  if (!(leidoTraducido.nodos > 0)) mal("el modelo de la traducida no trae nodos");
  if (!((leidoTraducido.ejecucion && leidoTraducido.ejecucion.pasos) > 0)) {
    mal("el modelo de la traducida no trae pasos de ejecución");
  }
  if (leidoTraducido.avisos && leidoTraducido.avisos.length) mal("el modelo de la traducida trae avisos");
  if (leidoTraducido.error) mal("el modelo de la traducida trae error");
  const saludo = vistaPrevia.nodosAplanados(leidoTraducido).find((x) => x.nodo.id === "id/saludo");
  if (!saludo) mal("el modelo de la traducida no declara id/saludo");
  else if (vistaPrevia.textoDeNodo(saludo.nodo) !== "Hello!") {
    mal("el emulador no resuelve @string/saludo al texto base: " + vistaPrevia.textoDeNodo(saludo.nodo));
  }
  if (JSON.stringify(leidoTraducido).includes("Hola!")) {
    mal("el modelo de la traducida incluye Hola! de values-es: el intérprete no debería traducir sin locale");
  }
}

// 2c-quater. Proxy de nodo del criterio de la Fase E (§362): `apkc preview` ya publica el tema en
// los campos que el modelo tenía (`fondo` en la raíz, `color` en el texto) y las filas del adaptador
// como `hijos` del ListView con su texto real. La vista consume ESE JSON, sin añadir claves ni
// textos de señuelo. La comparación visual en navegador (CDP) queda pendiente: esta ronda no levanta
// chromium y no puede falsificar lo que se ve, solo lo que el modelo entrega al pintor.
const modeloConTema = JSON.parse(`{"paquete":"com.hola.tema","version":"0.1","actividad":".MainActivity","layout":"res/layout/main.xml","pantalla":{"x":0,"y":0,"ancho":360,"alto":640},"aproximado":true,"nodos":5,"ejecucion":{"actividad":"com.hola.tema.MainActivity","metodo":"onCreate","pasos":9},"raiz":{"tipo":"LinearLayout","ancho":"match_parent","alto":"match_parent","fondo":"#ffffff","rect":{"x":0,"y":0,"ancho":360,"alto":640},"hijos":[{"tipo":"TextView","id":"id/titulo","texto":"Tema","color":"#123456","ancho":"wrap_content","alto":"wrap_content","rect":{"x":8,"y":8,"ancho":64,"alto":24}},{"tipo":"ListView","id":"id/lista","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":40,"ancho":360,"alto":80},"hijos":[{"tipo":"TextView","id":"id/fila0","texto":"fila","textoDinamico":"Fila 0: Alfa","color":"#123456","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":40,"ancho":360,"alto":24}},{"tipo":"TextView","id":"id/fila1","texto":"fila","textoDinamico":"Fila 1: Beta","color":"#123456","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":64,"ancho":360,"alto":24}}]}]}}`);
const lineaConTema = "un aviso suelto\n" + JSON.stringify(modeloConTema) + "\n[apkc] finished in 1ms\n";
const leidoConTema = vistaPrevia.modeloDeSalida(lineaConTema);
if (!leidoConTema) {
  mal("Fase E: modeloDeSalida no lee el JSON con tema y filas");
} else {
  if (JSON.stringify(leidoConTema) !== JSON.stringify(modeloConTema)) {
    mal("Fase E: la vista no consume el mismo JSON que apkc preview");
  }
  const filas = vistaPrevia.nodosAplanados(leidoConTema)
    .filter((x) => x.nodo.id === "id/fila0" || x.nodo.id === "id/fila1");
  if (filas.length !== 2) mal("Fase E: el adaptador no dejó dos filas en el modelo: " + filas.length);
  const esperadas = ["Fila 0: Alfa", "Fila 1: Beta"];
  for (let i = 0; i < filas.length; i++) {
    const visible = vistaPrevia.textoDeNodo(filas[i].nodo);
    if (visible !== esperadas[i]) mal("Fase E: la fila " + i + " dice " + JSON.stringify(visible));
    if (filas[i].nodo.color !== "#123456") mal("Fase E: la fila " + i + " no trae el color del tema");
  }
  // las dos superficies (panel y Pantalla) pasan por el mismo camino de mínimos y reescalado
  const paraEmulador = previaPanel.modeloParaEmulador(leidoConTema, 360, 720);
  if (paraEmulador.raiz.fondo !== "#ffffff") {
    mal("Fase E: el fondo del tema no sobrevive al modelo del emulador");
  }
  const rects = vistaPrevia.rectsEscalados(paraEmulador, 360, 720);
  if (!rects.some((r) => r.fondo === "#ffffff")) mal("Fase E: el pintor no ve el fondo del tema");
  if (!rects.some((r) => r.colorTexto === "#123456")) mal("Fase E: el pintor no ve el color del tema");
  const textos = rects.map((r) => r.texto).filter(Boolean);
  for (const esperado of esperadas) {
    if (!textos.includes(esperado)) mal("Fase E: el pintor no ve la fila " + JSON.stringify(esperado));
  }
  if (textos.some((t) => /FALLO/.test(t))) mal("Fase E: apareció texto de señuelo FALLO en el modelo");
}

// 2d. las cinco apps de banco/apps-ejemplo son plantillas de verdad: su opcion esta en el selector
//     de la pagina y buildProject escribe sus fuentes completas, no el esqueleto de Hola mundo.
//     e2e.sh no las compila todavia; la compilacion se midio en el banco y esta prueba vigila que
//     el generador no pierda un fichero por el camino.
const htmlPlantillas = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const vistasPlantillas = fs.readFileSync(path.join(__dirname, "vistas.js"), "utf8");
const appsEjemplo = {
  lienzo: { java: ["Lienzo.java", "MainActivity.java"], layouts: [] },
  notas: { java: ["MainActivity.java"], layouts: ["principal.xml", "item.xml"] },
  chatbt: { java: ["MainActivity.java"], layouts: ["principal.xml", "item.xml"] },
  tareas: { java: ["MainActivity.java"], layouts: ["principal.xml", "item.xml"] },
  cronometro: { java: ["MainActivity.java"], layouts: ["principal.xml", "item.xml"] },
  navegacion: { java: ["MainActivity.java", "SegundaActivity.java"],
    layouts: ["main.xml", "segunda.xml"] },
};
const fuentesApp = "src/" + estado.package.split(".").join("/");
for (const [nombre, esperado] of Object.entries(appsEjemplo)) {
  if (!new RegExp('value="' + nombre + '"').test(htmlPlantillas)) {
    mal(`el selector de plantillas no ofrece la app ${nombre}`);
  }
  // vistas.js filtra la plantilla elegida: si no la nombra, crear el proyecto cae en hola sin avisar
  if (!new RegExp('"' + nombre + '"').test(vistasPlantillas)) {
    mal(`vistas.js no reconoce la plantilla ${nombre} y la cambiaria por hola`);
  }
  const app = a.buildProject({ ...estado, template: nombre, kotlin: false, libs: false,
    native: false, assets: false, device: false });
  // La navegación trae su propio main.xml del banco; las demás usan principal.xml. Lo que no
  // vale es el main.xml de Hola mundo: si se retira la entrada, vuelve a aparecer con el saludo.
  const mainGenerado = app.files["res/layout/main.xml"];
  if (mainGenerado !== undefined && /Hello World!/.test(mainGenerado)) {
    mal(`la plantilla ${nombre} conserva el layout main.xml de Hola mundo`);
  }
  for (const fichero of esperado.java) {
    if (typeof app.files[fuentesApp + "/" + fichero] !== "string") {
      mal(`la plantilla ${nombre} no escribe ${fuentesApp}/${fichero}`);
    }
  }
  for (const fichero of esperado.layouts) {
    if (typeof app.files["res/layout/" + fichero] !== "string") {
      mal(`la plantilla ${nombre} no escribe res/layout/${fichero}`);
    }
  }
  if (!(app.files["res/values/strings.xml"] || "").includes('name="app_name"')) {
    mal(`la plantilla ${nombre} no escribe app_name en res/values/strings.xml`);
  }
  if (!/android:label="@string\/app_name"/.test(app.files["AndroidManifest.xml"])) {
    mal(`la plantilla ${nombre} no etiqueta la app desde @string/app_name`);
  }
  for (const [ruta, contenido] of Object.entries(app.files)) {
    if (!/\.(xml|java)$/.test(ruta)) continue;
    const raros = [...new Set([...contenido].filter((c) => c.charCodeAt(0) > 127))];
    if (raros.length) mal(`plantilla ${nombre}: ${ruta} lleva ${raros.join(" ")}`);
    for (const mala of contenido.match(/\{\{\w+\}\}/g) || []) mal(`plantilla ${nombre}: ${ruta} conserva ${mala}`);
  }
}
// 2d-bis. La prosa de cada plantilla tiene una sola fuente (DESCRIPCIONES en app.js): la muestra
// el selector, la pinta vistas.js bajo el desplegable y buildProject la escribe en LEEME.txt.
// No se mete en comentarios Java ni en strings.xml, y el readme no puede decir undefined ni
// arrastrar un marcador sin sustituir.
const nombresDescritos = Object.keys(DESCRIPCIONES);
if (nombresDescritos.length !== 11) mal(`DESCRIPCIONES describe ${nombresDescritos.length} plantillas, no once`);
for (const nombre of nombresDescritos) {
  const descripcion = DESCRIPCIONES[nombre];
  if (typeof descripcion !== "string" || !descripcion.trim()) {
    mal(`la plantilla ${nombre} no tiene descripción`);
    continue;
  }
  if (!new RegExp('value="' + nombre + '"').test(htmlPlantillas)) {
    mal(`el selector de plantillas no ofrece la descripción de ${nombre}`);
  }
  const generado = a.buildProject({ ...estado, template: nombre, kotlin: false, libs: false,
    native: false, assets: false, device: false });
  const readme = generado.files["LEEME.txt"] || "";
  if (!readme.includes(descripcion)) mal(`LEEME.txt no incluye la descripción de ${nombre}`);
  if (/\bundefined\b|\{\{\w+\}\}/.test(readme)) mal(`LEEME.txt de ${nombre} lleva undefined o un marcador`);
  for (const [ruta, contenido] of Object.entries(generado.files)) {
    if (!/\.(java|xml|kt)$/.test(ruta)) continue;
    if (contenido.includes(descripcion)) {
      mal(`la descripción de ${nombre} se coló en el código generado: ${ruta}`);
    }
  }
}
// 2d-ter. La navegación es la primera app de ejemplo con dos actividades: exige su opción en el
// selector, su nombre en la lista de vistas.js y los cinco ficheros del banco (manifiesto, dos
// layouts y dos clases Java). Si se retira APPS_EJEMPLO.navegacion, buildProject vuelve al proyecto
// base y esta comprobación falla; lo mismo si se pierde la declaración de la segunda actividad.
if (!/value="navegacion"/.test(htmlPlantillas)) mal("el selector no ofrece la app navegacion");
if (!/"navegacion"/.test(vistasPlantillas)) mal("vistas.js no reconoce la plantilla navegacion");
const navegacion = a.buildProject({ ...estado, template: "navegacion", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const ficherosNavega = [
  "AndroidManifest.xml",
  "res/layout/main.xml",
  "res/layout/segunda.xml",
  fuentesApp + "/MainActivity.java",
  fuentesApp + "/SegundaActivity.java",
];
for (const ruta of ficherosNavega) {
  if (typeof navegacion.files[ruta] !== "string") {
    mal(`la plantilla navegacion no escribe ${ruta}`);
  }
}
const manifiestoNavega = navegacion.files["AndroidManifest.xml"] || "";
if (!/android:name="\.SegundaActivity"/.test(manifiestoNavega)) {
  mal("la plantilla navegacion no declara SegundaActivity en el manifiesto");
}
const mainNavega = navegacion.files[fuentesApp + "/MainActivity.java"] || "";
const segundaNavega = navegacion.files[fuentesApp + "/SegundaActivity.java"] || "";
if (!/startActivity\(new Intent\(this, SegundaActivity\.class\)\)/.test(mainNavega) ||
    !/total\.setText\("Pulsos: " \+ pulsos\)/.test(mainNavega)) {
  mal("la plantilla navegacion no abre la segunda actividad conservando el contador");
}
if (!/findViewById\(R\.id\.volver\)/.test(segundaNavega) || !/finish\(\)/.test(segundaNavega)) {
  mal("la plantilla navegacion no cierra la segunda actividad con finish desde id/volver");
}
// 2e. el cronómetro es la única plantilla que se reprograma a sí misma: si se pierde el Runnable,
//     el postDelayed o el reloj monótono, la compilación sigue verde pero el reloj se queda quieto.
//     La compilación con oráculos la hace e2e.sh; aquí se vigila que el generador no recorte el
//     esqueleto que hace andar el tick y que el layout y los textos sigan a la altura.
const cronometro = a.buildProject({ ...estado, template: "cronometro", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const actCronometro = cronometro.files[fuentesApp + "/MainActivity.java"] || "";
const layCronometro = cronometro.files["res/layout/principal.xml"] || "";
const textosCronometro = cronometro.files["res/values/strings.xml"] || "";
if (!/implements View\.OnClickListener, Runnable/.test(actCronometro) ||
    !/public void run\(\)/.test(actCronometro) ||
    !/manejador\.postDelayed\(this, 50L\)/.test(actCronometro) ||
    !/SystemClock\.elapsedRealtime\(\)/.test(actCronometro)) {
  mal("la plantilla Cronómetro no encadena el Runnable con postDelayed y el reloj monótono");
}
for (const id of ["tiempo", "estado", "iniciar", "pausar", "vuelta", "reiniciar", "vueltas"]) {
  if (!new RegExp('@\\+id/' + id + '"').test(layCronometro)) {
    mal(`la plantilla Cronómetro no declara @+id/${id} en principal.xml`);
  }
}
for (const nombre of ["cero", "parado", "iniciar", "pausar", "vuelta", "reiniciar"]) {
  if (!new RegExp('name="' + nombre + '"').test(textosCronometro)) {
    mal(`la plantilla Cronómetro no escribe el texto ${nombre}`);
  }
}

// 2e-bis. el cronómetro no se da por emulado porque compile: `apkc preview` lee la APK y el
//     intérprete tiene que reprogramar el Runnable y mover el reloj lógico. Se activa con
//     APKC_PREVIEW y APK_CRONOMETRO (los fija quien corra los fixtures); sin ellos se omite,
//     igual que la comparación con el repo, y no se finge que se emuló.
if (process.env.APKC_PREVIEW && process.env.APK_CRONOMETRO) {
  const binario = process.env.APKC_PREVIEW;
  const apk = process.env.APK_CRONOMETRO;
  const preview = (...args) => {
    const crudo = execFileSync(binario, ["preview", ...args, apk], { encoding: "utf8", maxBuffer: 8 << 20 });
    try { return JSON.parse(crudo); }
    catch (e) { mal("apkc preview no devuelve JSON: " + e.message); return null; }
  };
  const reposo = preview();
  const tick = preview("--pulsar", "id/iniciar", "--avanzar", "1000");
  if (reposo && tick) {
    const nodo = (modelo, id) => {
      const buscar = (n) => {
        if (!n) return null;
        if (n.id === id) return n;
        for (const h of n.hijos || []) { const r = buscar(h); if (r) return r; }
        return null;
      };
      return buscar(modelo.raiz);
    };
    const e0 = reposo.ejecucion || {}, e1 = tick.ejecucion || {};
    for (const [nombre, modelo, ejecucion] of [["reposo", reposo, e0], ["tick", tick, e1]]) {
      if (!Number.isInteger(modelo.nodos) || modelo.nodos < 1) mal(nombre + ": nodos=" + modelo.nodos);
      if (!(modelo.pantalla && modelo.pantalla.ancho > 0 && modelo.pantalla.alto > 0)) {
        mal(nombre + ": pantalla=" + JSON.stringify(modelo.pantalla));
      }
      if (!(ejecucion.pasos > 0)) mal(nombre + ": ejecución sin pasos=" + JSON.stringify(ejecucion.pasos));
      if (modelo.avisos || modelo.error) {
        mal(nombre + ": avisos/error=" + JSON.stringify([modelo.avisos, modelo.error]));
      }
    }
    const tiempo0 = nodo(reposo, "id/tiempo"), estado0 = nodo(reposo, "id/estado");
    if (!tiempo0 || tiempo0.textoDinamico !== "00:00.00") {
      mal("el cronómetro en reposo no muestra 00:00.00: " + JSON.stringify(tiempo0 && tiempo0.textoDinamico));
    }
    if (!estado0 || !/parado/.test(estado0.textoDinamico || "")) {
      mal("el cronómetro en reposo no dice parado: " + JSON.stringify(estado0 && estado0.textoDinamico));
    }
    if (!(e0.oyentes || []).some((o) => o.id === "id/iniciar")) {
      mal("el modelo no registra oyente en id/iniciar: " + JSON.stringify(e0.oyentes));
    }
    if (e1.reloj !== 1000) mal("el reloj no avanzó 1000 ms: " + JSON.stringify(e1.reloj));
    if (!(e1.tareas >= 20)) mal("el Runnable no se reprogramó: tareas=" + JSON.stringify(e1.tareas));
    const tiempo1 = nodo(tick, "id/tiempo"), estado1 = nodo(tick, "id/estado");
    if (!tiempo1 || tiempo1.textoDinamico !== "00:01.00") {
      mal("el texto del cronómetro no sigue al reloj: " + JSON.stringify(tiempo1 && tiempo1.textoDinamico));
    }
    if (!estado1 || !/corriendo/.test(estado1.textoDinamico || "") ||
        !/pulsos/.test(estado1.textoDinamico || "")) {
      mal("el estado no cuenta los ticks: " + JSON.stringify(estado1 && estado1.textoDinamico));
    }
    if (e1.interacciones !== 1) {
      mal("--pulsar id/iniciar no se entregó: interacciones=" + e1.interacciones);
    }
    console.log("  emulación Cronómetro: reloj=" + e1.reloj + " ms, " + e1.tareas +
      " ticks, " + JSON.stringify(tiempo1 && tiempo1.textoDinamico) + ", " +
      JSON.stringify(estado1 && estado1.textoDinamico));
  }
} else {
  omite("sin APKC_PREVIEW/APK_CRONOMETRO: la emulación del Cronómetro");
}

const chatbt = a.buildProject({ ...estado, template: "chatbt", kotlin: false, libs: false,
  native: false, assets: false, device: false });
if (!/BLUETOOTH_CONNECT/.test(chatbt.files["AndroidManifest.xml"])) {
  mal("la plantilla chatbt no declara los permisos de Bluetooth en el manifiesto");
}

// 2f. Lienzo es la plantilla de la vista propia: el contenido se dibuja con Canvas dentro de un
// layout que solo declara esa vista como raíz (sin él, `apkc preview` no encuentra pantalla que
// modelar y ni siquiera llega a onDraw). Lo que la hace compilar es el reparto de métodos: onDraw
// delega en pintar, y los seis rayos van en métodos de una sola instrucción, porque el emisor reparte
// registros por método y seis drawLine juntos agotan la forma corta de aload/fload.
const lienzoApp = a.buildProject({ ...estado, template: "lienzo", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const lienzoJava = lienzoApp.files[fuentesApp + "/Lienzo.java"];
const lienzoMain = lienzoApp.files[fuentesApp + "/MainActivity.java"];
if (!/class Lienzo extends View/.test(lienzoJava)) {
  mal("la plantilla Lienzo no define una vista propia que extienda View");
}
if (!/protected void onDraw\(Canvas lienzo\)/.test(lienzoJava)) {
  mal("la plantilla Lienzo no dibuja en onDraw");
}
if (!/setContentView\(R\.layout\.lienzo\)/.test(lienzoMain) ||
    !/findViewById\(R\.id\.lienzo\)/.test(lienzoMain)) {
  mal("la plantilla Lienzo no infla lienzo.xml ni engancha el oyente a la vista inflada");
}
if (!/void onDraw\(Canvas lienzo\) \{\s*super\.onDraw\(lienzo\);\s*actualizarGeometria\(\);\s*pintar\(lienzo\);\s*\}/.test(lienzoJava)) {
  mal("onDraw de Lienzo no delega en actualizarGeometria y pintar");
}
for (let n = 1; n <= 6; n++) {
  const metodo = lienzoJava.match(new RegExp("private void rayo" + n + "\\(Canvas l, float cx, float cy\\) \\{([^}]*)\\}"));
  if (!metodo || (metodo[1].match(/drawLine/g) || []).length !== 1) {
    mal(`el rayo ${n} de Lienzo no es un único drawLine en su propio método`);
  }
}
const pintar = lienzoJava.match(/private void pintar\(Canvas lienzo\) \{([^}]*)\}/);
if (!pintar || /drawLine/.test(pintar[1]) || !/circulos\(/.test(pintar[1]) ||
    !/rayos\(/.test(pintar[1]) || !/textos\(/.test(pintar[1])) {
  mal("pintar de Lienzo no reparte el dibujo entre circulos, rayos y textos");
}

// 2g. regresión del verificador: en pedirPermisos el arreglo de permisos se declara ANTES del if
//     que termina en return. Declararlo después hace que el emisor lea el hueco sin asignar en el
//     camino del return («se lee el hueco 2 sin asignar en algún camino», aload_2) y la plantilla
//     no compila. e2e.sh mide la compilación; aquí se vigila el orden del fuente para no regresar.
const javaChatbt = chatbt.files[fuentesApp + "/MainActivity.java"] || "";
const metodoPermisos = javaChatbt.slice(javaChatbt.indexOf("void pedirPermisos()"));
const declPermisos = metodoPermisos.indexOf("String[] cuales");
const siPermisos = metodoPermisos.indexOf("if (permiso");
const retornoPermisos = metodoPermisos.indexOf("return;");
if (declPermisos < 0 || siPermisos < 0 || retornoPermisos < 0 ||
    declPermisos > siPermisos || declPermisos > retornoPermisos) {
  mal("la plantilla chatbt declara los permisos después del if o del return de pedirPermisos y no compila");
}

// 2g-bis. emulación medida de chatbt: `apkc preview` tiene que ejecutar el dex de la plantilla,
//         registrar los tres botones y entregar el guion de texto y clic. Se activa con
//         APKC_PREVIEW y APK_CHATBT; sin ellos se omite y no se dice que se emuló. Las líneas que
//         miran ids del layout son comprobación estructural del fixture generado, no emulación.
if (process.env.APKC_PREVIEW && process.env.APK_CHATBT) {
  const binario = process.env.APKC_PREVIEW;
  const apk = process.env.APK_CHATBT;
  const preview = (...args) => {
    const crudo = execFileSync(binario, ["preview", ...args, apk], { encoding: "utf8", maxBuffer: 8 << 20 });
    try { return JSON.parse(crudo); }
    catch (e) { mal("apkc preview de chatbt no devuelve JSON: " + e.message); return null; }
  };
  const nodoChatbt = (modelo, id) => {
    const buscar = (n) => {
      if (!n) return null;
      if (n.id === id) return n;
      for (const h of n.hijos || []) { const r = buscar(h); if (r) return r; }
      return null;
    };
    return buscar(modelo && modelo.raiz);
  };
  const reposo = preview();
  const guion = preview("--escribir", "id/entrada/hola", "--pulsar", "id/enviar");
  if (reposo && guion) {
    for (const [nombre, modelo] of [["reposo", reposo], ["guion", guion]]) {
      if (!(modelo.pantalla && modelo.pantalla.ancho > 0 && modelo.pantalla.alto > 0)) {
        mal(nombre + " de chatbt: pantalla=" + JSON.stringify(modelo.pantalla));
      }
      if (!Number.isInteger(modelo.nodos) || modelo.nodos < 1) {
        mal(nombre + " de chatbt: nodos=" + modelo.nodos);
      }
      const ejecucion = modelo.ejecucion || {};
      if (!(ejecucion.pasos > 0)) mal(nombre + " de chatbt: pasos=" + ejecucion.pasos);
      if (ejecucion.error) mal(nombre + " de chatbt: error=" + ejecucion.error);
      // Límite medido, no éxito limpio: el intérprete no tiene checkSelfPermission y devuelve
      // cero, así que la app entra por la rama de permiso concedido sin consultar Bluetooth.
      // Con la entrega de permisos por callback se añade además el rastro de la petición: solo
      // aparece cuando la ROM no concede, y es información, no un error.
      const conocidos = [
        /checkSelfPermission\(Ljava\/lang\/String;\)I no está en el dex ni en los stubs/,
        /^permisos-peticion:/,
      ];
      const nuevos = (ejecucion.avisos || []).filter(
        (aviso) => !conocidos.some((patron) => patron.test(aviso)));
      if (nuevos.length) mal(nombre + " de chatbt: avisos nuevos=" + JSON.stringify(nuevos));
    }
    for (const id of ["id/estado", "id/entrada", "id/enviar", "id/buscar", "id/limpiar", "id/mensajes"]) {
      if (!nodoChatbt(reposo, id)) {
        mal("chatbt: el modelo no tiene " + id + " (estructural del fixture)");
      }
    }
    const e0 = reposo.ejecucion || {};
    for (const id of ["id/enviar", "id/buscar", "id/limpiar"]) {
      if (!(e0.oyentes || []).some((o) => o.id === id)) {
        mal("chatbt en reposo: sin oyente en " + id + ": " + JSON.stringify(e0.oyentes));
      }
    }
    const estado0 = nodoChatbt(reposo, "id/estado");
    if (!estado0 || !/Bluetooth/.test(estado0.textoDinamico || "")) {
      mal("chatbt en reposo: estado=" + JSON.stringify(estado0 && estado0.textoDinamico));
    }
    const e1 = guion.ejecucion || {};
    if (e1.interacciones !== 2 || !(e1.pulsaciones || []).includes("id/enviar") ||
        !(e1.escrituras || []).includes("id/entrada/hola")) {
      mal("chatbt: el guion escribir/pulsar no se entregó: " + JSON.stringify({
        interacciones: e1.interacciones, pulsaciones: e1.pulsaciones, escrituras: e1.escrituras }));
    }
    if (!(e1.capturas || []).some((c) => c.id === "id/estado" && /2 mensajes/.test(c.texto || ""))) {
      mal("chatbt: el estado no cuenta los dos mensajes: " + JSON.stringify(e1.capturas));
    }
    const lista = nodoChatbt(guion, "id/mensajes");
    const filas = ((lista && lista.hijos) || []).map((h) => h.textoDinamico || h.texto || "");
    if (filas.length !== 2 || filas[0] !== "yo: hola" || filas[1] !== "eco: hola (sin socket)") {
      mal("chatbt: el ListView no pinta el eco local: " + JSON.stringify(filas));
    }
    console.log("  emulación chatbt: " + e1.interacciones + " interacciones, ListView=" +
      JSON.stringify(filas) + ", avisos=" + JSON.stringify(e1.avisos || []));
  }
} else {
  omite("sin APKC_PREVIEW/APK_CHATBT: la emulación de chatbt");
}

// 2h. la plantilla Notas se compila de verdad en e2e.sh: vigila las dos formas que el emisor de
//     `--compiler go` rechaza. Reasignar una local dentro de un `if` y leerla despues, o guardar el id
//     de la vista en una local y encadenar tres `else if`, dejan el hueco sin asignar en el marco
//     (`pc N (iload_2): se lee el hueco 2 sin asignar en algun camino`). El indice de borrado vive en
//     su propio metodo con `return` y el despachador compara `getId()` sin local intermedia.
const notas = a.buildProject({ ...estado, template: "notas", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const actNotas = notas.files[fuentesApp + "/MainActivity.java"];
if (!/private int indiceBorrar\(\)/.test(actNotas) || !/int cual = indiceBorrar\(\);/.test(actNotas)) {
  mal("la plantilla Notas reasigna la local del indice de borrado dentro de un `if`");
}
if (/int cual = vista\.getId\(\);/.test(actNotas)) {
  mal("la plantilla Notas guarda el id de la vista en una local");
}
if (!/if \(vista\.getId\(\) == R\.id\.anterior\)/.test(actNotas) ||
    !/if \(vista\.getId\(\) == R\.id\.guardar\)/.test(actNotas) ||
    !/^\s+borrar\(\);\n    \}/m.test(actNotas)) {
  mal("la plantilla Notas encadena else if en vez de comparar y terminar cada rama con return");
}

// 2h-bis. la plantilla Notas no solo compila: se EMULA. Esta comprobación tiene dos partes
// etiquetadas. La PRIMERA es estructural/fixture y corre siempre sin binario: fija el EditText
// id/editor (el que recibe --escribir), el botón id/guardar y las tres llamadas que el intérprete
// tiene que ver para publicar la escritura y el registro de SharedPreferences. La SEGUNDA es la
// ejecución real con `apkc preview`, detrás de APKC_PREVIEW/APK_NOTAS igual que el Cronómetro:
// medida el 2026-11-24 con apkc 46a9a792 sobre la apk generada por este buildProject. Sin esas
// variables se omite y se dice, no se finge que se emuló; e2e.sh añadirá ese recorrido después.
const layNotas = notas.files["res/layout/principal.xml"] || "";
if (!/<EditText\s+android:id="@\+id\/editor"/.test(layNotas)) {
  mal("plantilla Notas: el EditText no es id/editor; --escribir id/editor/... no tendría vista");
}
for (const id of ["guardar", "borrar", "lista", "seleccion"]) {
  if (!new RegExp("@\\+id/" + id + '"').test(layNotas)) {
    mal(`plantilla Notas: falta @+id/${id} en principal.xml`);
  }
}
if (!/getSharedPreferences\("notas", 0\)/.test(actNotas) ||
    !/editor\.getEditableText\(\)\.toString\(\)/.test(actNotas) ||
    !/prefs\.edit\(\)\.putString\(clave, notas\[i\]\)\.apply\(\)/.test(actNotas)) {
  mal("plantilla Notas: faltan SharedPreferences/getEditableText/putString que publica el emulador");
}
if (process.env.APKC_PREVIEW && process.env.APK_NOTAS) {
  const binarioNotas = process.env.APKC_PREVIEW;
  const apkNotas = process.env.APK_NOTAS;
  const previewNotas = (...args) => {
    const crudo = execFileSync(binarioNotas, ["preview", ...args, apkNotas],
      { encoding: "utf8", maxBuffer: 8 << 20 });
    try { return JSON.parse(crudo); }
    catch (e) { mal("apkc preview (Notas) no devuelve JSON: " + e.message); return null; }
  };
  const reposoNotas = previewNotas();
  const guardadoNotas = previewNotas("--escribir", "id/editor/TextoDePrueba", "--pulsar", "id/guardar");
  if (reposoNotas && guardadoNotas) {
    const nodoDeNotas = (modelo, id) => {
      const buscar = (n) => {
        if (!n) return null;
        if (n.id === id) return n;
        for (const h of n.hijos || []) { const r = buscar(h); if (r) return r; }
        return null;
      };
      return buscar(modelo.raiz);
    };
    for (const [nombre, modelo] of [["reposo", reposoNotas], ["guardado", guardadoNotas]]) {
      if (!(modelo.pantalla && modelo.pantalla.ancho > 0 && modelo.pantalla.alto > 0)) {
        mal(nombre + " Notas: pantalla=" + JSON.stringify(modelo.pantalla));
      }
      if (!(modelo.nodos > 0)) mal(nombre + " Notas: nodos=" + modelo.nodos);
      if (!((modelo.ejecucion && modelo.ejecucion.pasos) > 0)) {
        mal(nombre + " Notas: ejecución sin pasos=" + JSON.stringify(modelo.ejecucion));
      }
      if (modelo.avisos || modelo.error) {
        mal(nombre + " Notas: avisos/error=" + JSON.stringify([modelo.avisos, modelo.error]));
      }
    }
    const editor0 = nodoDeNotas(reposoNotas, "id/editor");
    if (!editor0 || editor0.textoDinamico) {
      mal("Notas en reposo: el editor ya trae texto=" + JSON.stringify(editor0 && editor0.textoDinamico));
    }
    if (reposoNotas.ejecucion.preferencias) {
      mal("Notas en reposo: ya hay preferencias=" + JSON.stringify(reposoNotas.ejecucion.preferencias));
    }
    const editor1 = nodoDeNotas(guardadoNotas, "id/editor");
    const seleccion1 = nodoDeNotas(guardadoNotas, "id/seleccion");
    const ejec1 = guardadoNotas.ejecucion;
    if (!editor1 || editor1.textoDinamico !== "TextoDePrueba") {
      mal("--escribir id/editor no llegó a textoDinamico: " + JSON.stringify(editor1 && editor1.textoDinamico));
    }
    if (!seleccion1 || seleccion1.textoDinamico !== "Nota 1 de 1") {
      mal("--pulsar id/guardar no actualizó la selección: " + JSON.stringify(seleccion1 && seleccion1.textoDinamico));
    }
    if (!(ejec1.escrituras || []).includes("id/editor/TextoDePrueba")) {
      mal("la ejecución no registra la escritura: " + JSON.stringify(ejec1.escrituras));
    }
    if (!(ejec1.pulsaciones || []).includes("id/guardar")) {
      mal("la ejecución no registra el clic en guardar: " + JSON.stringify(ejec1.pulsaciones));
    }
    if (!(ejec1.capturas || []).some((c) => c.origen === "usuario.escribir" &&
        c.id === "id/editor" && c.texto === "TextoDePrueba")) {
      mal("no hay captura usuario.escribir del texto tecleado: " + JSON.stringify(ejec1.capturas));
    }
    // Esta plantilla no imprime nada en consola: la huella del guardado está en el registro
    // (SharedPreferences), en las capturas de TextView.setText y en textoDinamico, no en consola.
    const prefs = ejec1.preferencias && ejec1.preferencias.notas;
    if (!prefs || prefs.cuantas !== 1 || prefs.nota0 !== "TextoDePrueba") {
      mal("el guardado no persistió la nota en preferencias: " + JSON.stringify(ejec1.preferencias));
    }
    const lista = nodoDeNotas(guardadoNotas, "id/lista");
    if (!lista || !(lista.hijos || []).some((h) => h.texto === "TextoDePrueba")) {
      mal("el ListView no pinta la nota guardada: " + JSON.stringify(lista && lista.hijos));
    }
    console.log("  emulación Notas: escribir id/editor dejó " +
      JSON.stringify(editor1.textoDinamico) + ", pulsar id/guardar dejó " +
      JSON.stringify(seleccion1.textoDinamico) + " y preferencias " + JSON.stringify(prefs));
  }
} else {
  omite("sin APKC_PREVIEW/APK_NOTAS: la emulación real de Notas (queda el fixture)");
}

// 2i. las locales de los bucles de tareas se declaran en el ámbito del método, no dentro del bloque.
// apkc acumula las muertes de ámbito entre métodos: una local declarada dentro del `for` deja el
// hueco sin asignar al analizar los marcos JVM y la compilación falla con "se lee el hueco N sin
// asignar en algun camino" (medido el 2026-11-24 con apkc build --linker go --compiler go).
const tareas = a.buildProject({ ...estado, template: "tareas", kotlin: false, libs: false,
  native: false, assets: false, device: false });
const actTareas = tareas.files[rutaJava];
for (const nombre of ["clave", "dentro", "pendiente"]) {
  const declarada = new RegExp("^        (?:String|boolean) " + nombre + ";$", "m");
  if (!declarada.test(actTareas)) {
    mal(`la plantilla tareas declara ${nombre} dentro de un bloque; debe estar en el ámbito del método`);
  }
}
// `completar` encadena dos `if` hermanos en vez de anidarlos: el emisor mezcla las muertes de
// ámbito de los dos bloques y deja el hueco del contador sin asignar. Vigilamos el código generado
// con una sonda de texto: el `if (pendiente == true)` tiene que aparecer fuera del primer bloque.
const cuerpoCompletar = actTareas.slice(actTareas.indexOf("private void completar"));
const finCompletar = cuerpoCompletar.indexOf("private void elegirCategoria");
const trozoCompletar = cuerpoCompletar.slice(0, finCompletar);
if ((trozoCompletar.match(/if \(pendiente == true\)/g) || []).length !== 2 ||
    /if \(dentro == true\)/.test(trozoCompletar)) {
  mal("la plantilla tareas anida los if de completar; el emisor mezcla las muertes de ámbito");
}

// 2f-bis. Contrato de emulación de Lienzo, medido con `apkc preview` sobre el apk generado arriba
// (paquete sustituido por el de esta prueba): el intérprete ejecuta el onDraw con el rect de la
// vista y publica 17 `dibujo.operaciones` en el único nodo del modelo. El centro cae en (180,320),
// los colores son los que pide `Color.rgb` y el pintor consume las 17. Detalle medido, no inventado:
// cinco rayos terminan en el centro y solo el cuarto llega a y=500, porque el emisor del fork
// reparte el registro de `cy + 180` así en las líneas con expresiones en las dos puntas.
const lienzoLayout = lienzoApp.files["res/layout/lienzo.xml"] || "";
if (!new RegExp("<" + estado.package.replace(/\./g, "\\.") + "\\.Lienzo\\b").test(lienzoLayout)) {
  mal("la plantilla Lienzo no declara su vista propia como raíz de res/layout/lienzo.xml");
}
if (!/android:id="@\+id\/lienzo"/.test(lienzoLayout)) {
  mal("la raíz de lienzo.xml no lleva @+id/lienzo, que es lo que el emulador pulsa");
}
if (!/public Lienzo\(Context contexto, AttributeSet atributos\)/.test(lienzoJava)) {
  mal("Lienzo no tiene el constructor (Context, AttributeSet) que exige el inflado desde XML");
}
const modeloLienzoMedido = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 1,
  layout: "res/layout/lienzo.xml",
  ejecucion: { metodo: "onCreate", pasos: 13, oyentes: [{ id: "id/lienzo", idRef: "0x7f010000" }] },
  raiz: { tipo: estado.package + ".Lienzo", id: "id/lienzo", idRef: "0x7f010000", oyente: true,
    rect: { x: 0, y: 0, ancho: 360, alto: 640 },
    dibujo: { operaciones: [
      { operacion: "color", color: "#12161e" },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 30 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 52 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 74 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 96 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 118 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 140 },
      { operacion: "circulo", color: "#46beff", grosor: 4, x1: 180, y1: 320, radio: 162 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 72, y1: 140, x2: 0, y2: 320 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 108, y1: 140, x2: 72, y2: 320 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 144, y1: 140, x2: 144, y2: 320 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 180, y1: 140, x2: 180, y2: 500 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 216, y1: 140, x2: 216, y2: 320 },
      { operacion: "linea", color: "#ffb43c", grosor: 2, x1: 252, y1: 140, x2: 288, y2: 320 },
      { operacion: "circulo", color: "#78f096", grosor: 2, x1: 180, y1: 320, radio: 26 },
      { operacion: "texto", color: "#f0f0f0", grosor: 2, x1: 24, y1: 48, texto: "fotograma 0" },
      { operacion: "texto", color: "#f0f0f0", grosor: 2, x1: 24, y1: 84, texto: "toques 0" },
    ] } },
};
const opsLienzo = modeloLienzoMedido.raiz.dibujo.operaciones;
if (opsLienzo.length !== 17 || opsLienzo.filter((o) => o.operacion === "color").length !== 1 ||
    opsLienzo.filter((o) => o.operacion === "circulo").length !== 8 ||
    opsLienzo.filter((o) => o.operacion === "linea").length !== 6 ||
    opsLienzo.filter((o) => o.operacion === "texto").length !== 2) {
  mal("el modelo de Lienzo no trae el reparto medido de 1 fondo, 8 círculos, 6 líneas y 2 textos");
}
if (!["#12161e", "#46beff", "#ffb43c", "#f0f0f0", "#78f096"]
    .every((color) => opsLienzo.some((o) => o.color === color)) ||
    opsLienzo.some((o) => o.color === "#00000000")) {
  mal("los colores medidos de `Color.rgb` no llegan al modelo: " +
    JSON.stringify(opsLienzo.map((o) => o.color)));
}
if (opsLienzo.filter((o) => o.operacion === "texto").map((o) => o.texto).join(",") !==
    "fotograma 0,toques 0") {
  mal("el onDraw de Lienzo no deja los textos del fotograma en el modelo");
}
if (!(modeloLienzoMedido.ejecucion.oyentes || []).some((o) => o.id === "id/lienzo")) {
  mal("el nodo de Lienzo no se marca como oyente en el modelo");
}
const lienzoPintado = lienzoFalso(360, 640);
const resultadoLienzo = vistaPrevia.pintarModelo(lienzoPintado.canvas, modeloLienzoMedido);
if (!resultadoLienzo || resultadoLienzo.valida !== true || resultadoLienzo.operaciones !== 17) {
  mal("el pintor no consume las 17 operaciones de Lienzo: " +
    (resultadoLienzo && resultadoLienzo.operaciones));
}
const llamadasLienzo = lienzoPintado.llamadas;
const cuentaLienzo = (nombre) => llamadasLienzo.filter((c) => c.nombre === nombre).length;
if (cuentaLienzo("arc") !== 8 || cuentaLienzo("moveTo") !== 6 || cuentaLienzo("lineTo") !== 6 ||
    cuentaLienzo("fillText") !== 2) {
  mal("el lienzo no traza 8 arcos, 6 líneas y 2 textos: " +
    JSON.stringify([cuentaLienzo("arc"), cuentaLienzo("moveTo"), cuentaLienzo("lineTo"),
      cuentaLienzo("fillText")]));
}
if (!llamadasLienzo.some((c) => c.nombre === "arc" && c.args[0] === 180 &&
    c.args[1] === 320 && c.args[2] > 0)) {
  mal("los círculos no se dibujan en el centro medido (180,320) con radio mayor que cero");
}
if (llamadasLienzo.some((c) => c.tipo === "propiedad" &&
    (c.nombre === "fillStyle" || c.nombre === "strokeStyle") &&
    /^rgba\(0,\s*0,\s*0,\s*0\)$/.test(c.valor))) {
  mal("el pintor recibió un estilo transparente en lugar de un color de la app");
}
const textosLienzo = llamadasLienzo.filter((c) => c.nombre === "fillText").map((c) => c.args[0]);
if (textosLienzo.join(",") !== "fotograma 0,toques 0") {
  mal("la huella visible del Canvas propio no llega al lienzo: " + JSON.stringify(textosLienzo));
}

// 3. el EOCD y los modos: un lector estricto (zipcheck.py) es el que ve lo que zipfile tolera
const eocd = buf.readUInt16LE(buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1")) + 8);
if (eocd !== entradas.length) mal(`el EOCD anuncia ${eocd} entradas y hay ${entradas.length}`);

// 4. analizador contra salidas reales de apkc, no contra cómo uno se imagina un error
const muestras = JSON.parse(fs.readFileSync(path.join(__dirname, "muestras.json"), "utf8"));
let cubiertas = 0;
for (const m of muestras) {
  const { hits } = a.analyze(m.texto);
  const ok = hits.some((h) => h.id === m.esperada);
  if (ok) cubiertas++;
  else mal(`sin cubrir: ${m.esperada} <- ${m.texto.split("\n")[0].slice(0, 70)}`);
}
console.log("reglas confirmadas contra salidas reales:", cubiertas + "/" + muestras.length);

// 5. y ninguna regla puede estar inventada: la de apkc se busca en el fuente, la de otra
//    herramienta tiene que estar en alguna salida capturada. Sin esto, la página explicaría
//    un mensaje que nadie imprime, que es peor que no explicarlo.
let fuentes = "";
try {
  fuentes = fs.readdirSync(repo).filter((f) => f.endsWith(".go") && !f.endsWith("_test.go"))
    .map((f) => fs.readFileSync(path.join(repo, f), "utf8")).join("\n");
} catch (e) {
  // este repo se puede probar solo (CI de apkc-studio): sin el fuente de apkc no se puede anclar
  // cada regla a su línea, pero las capturas de muestras.json siguen valiendo
  omite("sin fuente de apkc en " + repo + ": no se ancla cada regla");
}
const capturado = muestras.map((m) => m.texto).join("\n");
let sinEvidencia = 0;
for (const r of a.RULES) {
  if (!r.lit) { mal(`${r.id}: sin lit:, no se puede comprobar de donde salio`); continue; }
  if (r.de === "apkc") {
    if (fuentes && !fuentes.includes(r.lit)) mal(`${r.id}: "${r.lit}" no esta en el fuente de apkc: regla inventada`);
  } else if (!capturado.includes(r.lit)) {
    sinEvidencia++;
    omite(`sin captura: ${r.id} para "${r.lit}", dicha por ${r.de}`);
  }
}
console.log("reglas:", a.RULES.length, "| ancladas al fuente de apkc o a una salida capturada:",
  a.RULES.length - sinEvidencia, "| sin captura propia:", sinEvidencia);

// 6. el cableado del DOM, que es lo unico que prueba.js no puede ejecutar: todo id que vistas.js
//    pide tiene que estar en index.html, y todo name del formulario lo tiene que leer el creador
const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "vistas.js"), "utf8");
const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
for (const m of js.matchAll(/getElementById\("([^"]+)"\)/g))
  if (!ids.has(m[1])) mal(`vistas.js pide #${m[1]} y index.html no lo tiene`);
// lo mismo para la pestaña: es el otro fichero que toca el DOM, y un id que no existe se traduce
// en un `addEventListener` sobre null que solo se ve cuando alguien pulsa el boton
const pestana = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
for (const m of pestana.matchAll(/getElementById\("([^"]+)"\)/g))
  if (!ids.has(m[1])) mal(`pestana.js pide #${m[1]} y index.html no lo tiene`);
for (const fichero of ["diagnostico.js", "temas.js", "historial.js", "vista-previa.js",
  "previa-panel.js", "autocompletado.js", "diagnostico-vivo.js", "layout-editor.js", "deps.js",
  "launcher.js", "wisp.js"]) {
  const fuente = fs.readFileSync(path.join(__dirname, fichero), "utf8");
  for (const m of fuente.matchAll(/getElementById\("([^"]+)"\)/g))
    if (!ids.has(m[1])) mal(`${fichero} pide #${m[1]} y index.html no lo tiene`);
}
// la tercera vista es contrato: su botón en la barra de actividad, su pestaña y su sección. Sin
// el id, vistas.js cae a Inicio y la vista previa nunca se ve.
const botonesVista = [...html.matchAll(/<button[^>]*data-vista="([^"]+)"/g)].map((m) => m[1]);
for (const v of botonesVista) if (!ids.has(v)) mal(`el botón data-vista="${v}" no tiene sección con ese id`);
if (!botonesVista.includes("vista")) mal("nav.actividad no tiene el botón de la vista previa");
if (!/class="pestana-vista"[^>]*data-vista="vista"|data-vista="vista"[^>]*class="pestana-vista"/.test(html)) {
  mal("la pestaña .pestana-vista de la vista previa no está en index.html");
}
// Dependencias es una vista de primer nivel, con botón en las dos barras y sección hermana; no
// una pestaña del panel inferior de Compilar.
if (botonesVista.filter((v) => v === "deps").length !== 2) {
  mal("la vista de dependencias no tiene sus dos botones data-vista=deps: " + botonesVista.join(","));
}
if (!/<section id="deps" class="vista[^"]*">/.test(html)) {
  mal("index.html no tiene la sección de primer nivel #deps");
}
const fuenteVistas = fs.readFileSync(path.join(__dirname, "vistas.js"), "utf8");
if (!/NOMBRES\s*=\s*\{[^}]*deps:\s*"Dependencias"/.test(fuenteVistas)) {
  mal("vistas.js no registra el nombre «Dependencias» para la vista deps");
}
for (const m of html.matchAll(/<input[^>]*name="([^"]+)"/g))
  if (!new RegExp(`"(f\\.get|f\\.has)\\(\"${m[1]}\"`).test(js) && !js.includes(`"${m[1]}"`))
    mal(`el formulario tiene ${m[1]} y estado() no lo lee`);

// La API elegida se ve en Inicio, antes de crear: el selector y los ocultos que lee `apkc build`
// viajan juntos en el formulario, y el manejador sigue sincronizando los dos ocultos.
const inicio = html.slice(html.indexOf('<form id="form"'), html.indexOf("</form>"));
for (const id of ["api-version", "sdk-version", "codename"])
  if (!inicio.includes(`id="${id}"`)) mal(`#${id} no está en el formulario de Inicio`);
if (!/codename\.value = API_NOMBRES\[selector\.value\]/.test(pestana) ||
    !/sincronizarApi\(false\)/.test(pestana)) {
  mal("el selector de API ya no sincroniza los ocultos #sdk-version y #codename");
}
if (!/"crear\.api"/.test(fs.readFileSync(path.join(__dirname, "idioma.js"), "utf8"))) {
  mal("la etiqueta de la API visible en Inicio no está traducida");
}
// Un clic en el botón «Compilar» de la barra abre la pestaña y enfoca la acción primaria.
const manejadorCompilar = pestana.slice(pestana.indexOf('en("alternar-panel"'),
  pestana.indexOf('en("cerrar-panel"'));
if (!/mostrarPanel\("compilar"\)/.test(manejadorCompilar) ||
    !/document\.getElementById\("compilar-debug"\)/.test(manejadorCompilar) ||
    !/boton\.disabled = false/.test(manejadorCompilar) ||
    !/boton\.focus\(\)/.test(manejadorCompilar)) {
  mal("el botón Compilar de la barra no deja «Compilar debug» visible y enfocado en un clic");
}
// Las pestañas del panel inferior siguen el orden de uso; los ids y nombres de vista no cambian.
const ordenPanel = [...html.matchAll(/<button class="panel-tab[^"]*"[^>]*data-panel="([^"]+)"/g)]
  .map((m) => m[1]).join(",");
if (ordenPanel !== "salida,compilar,diagnostico,historial,firmar") {
  mal("el orden de las pestañas del panel no es el esperado: " + ordenPanel);
}
if (/data-panel="deps"/.test(html) || /mostrarPanel\("deps"\)/.test(pestana)) {
  mal("dependencias sigue enganchada al panel inferior de Compilar");
}

// 6b. la vista previa: el modelo de `apkc preview` y el pintor. Las funciones de modelo son puras
//     (sin DOM) y esta es su prueba de node; que el canvas pinte se comprueba en chromium. El
//     modelo es el medido sobre la plantilla Contador (docs/plan-vista-previa.md, Fase 1).
const modeloPrevia = {
  paquete: "com.hola.contador", version: "0.1", actividad: ".MainActivity",
  layout: "res/layout/main.xml",
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 3,
  raiz: {
    tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent",
    // Con el cambio 3 el respaldo sale de `--superficie`/`--texto` del editor; el blanco medido
    // del aparato se declara en el modelo para que la prueba siga midiendo ESE tema.
    fondo: "#ffffff",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 },
    hijos: [
      { tipo: "TextView", id: "id/total", idRef: "0x7f010001", texto: "Pulsos: 0",
        estilo: "@0x01030042", ancho: "wrap_content", alto: "wrap_content",
        rect: { x: 0, y: 0, ancho: 88, alto: 24 } },
      { tipo: "Button", id: "id/pulsar", idRef: "0x7f010000", texto: "Pulsar",
        ancho: "wrap_content", alto: "wrap_content",
        rect: { x: 0, y: 24, ancho: 64, alto: 48 } },
    ],
  },
};
const lineaModelo = "un aviso suelto\n" + JSON.stringify(modeloPrevia) + "\n[apkc] finished in 3ms\n";
const leido = vistaPrevia.modeloDeSalida(lineaModelo);
if (!leido || leido.layout !== "res/layout/main.xml" || leido.raiz.tipo !== "LinearLayout") {
  mal("modeloDeSalida no encuentra la línea del modelo entre la consola");
}
if (vistaPrevia.modeloDeSalida("sin json\n[apkc] finished") !== null) mal("modeloDeSalida inventa un modelo sin JSON");
if (vistaPrevia.modeloDeSalida('{"no":"es un modelo"}') !== null) mal("modeloDeSalida acepta un JSON que no es un modelo");
const modeloVersionado = vistaPrevia.modeloDeSalida(JSON.stringify({ ...modeloPrevia, contractVersion: 1 }));
if (!modeloVersionado || modeloVersionado.contractVersion !== 1) mal("modeloDeSalida rechaza el contrato v1");
const modeloV2 = vistaPrevia.modeloDeSalida(JSON.stringify({ ...modeloPrevia, contractVersion: 2,
  configuracion: { perfil: "base-mdpi-360x640", pantallaDp: { ancho: 360, alto: 640 },
    densidadDpi: 160, nivelApi: null, locale: "default", runtime: "modelo-apkc" } }));
if (!modeloV2 || modeloV2.contractVersion !== 2 || !modeloV2.configuracion) {
  mal("modeloDeSalida rechaza el contrato v2 con configuración explícita");
}
if (vistaPrevia.modeloDeSalida(JSON.stringify({ ...modeloPrevia, contractVersion: 2 })) !== null) {
  mal("modeloDeSalida acepta v2 sin perfil explícito");
}
if (vistaPrevia.modeloDeSalida(JSON.stringify({ ...modeloPrevia, contractVersion: 3 })) !== null) {
  mal("modeloDeSalida interpreta un contrato futuro desconocido");
}
// el texto: `texto` es el respaldo y un campo de texto dinámico de la Fase 2 gana sin romper nada
if (vistaPrevia.textoDeNodo({ texto: "Pulsos: 0" }) !== "Pulsos: 0") mal("textoDeNodo no lee texto");
if (vistaPrevia.textoDeNodo({ texto: "Pulsos: 0", textoDinamico: "Pulsos: 3" }) !== "Pulsos: 3") {
  mal("textoDeNodo no prefiere el texto dinámico");
}
if (vistaPrevia.textoDeNodo({ texto: "estático", otraCosa: "x" }) !== "estático") mal("textoDeNodo se pierde con campos nuevos");
// con dos claves de ejecución gana la última en orden alfabético, no la primera
if (vistaPrevia.textoDeNodo({ texto: "viejo", textoCapturado: "primero", textoDinamico: "ultimo" }) !== "ultimo") {
  mal("textoDeNodo no prefiere el último texto de ejecución");
}
// un último setText vacío también es el estado final: no vuelve a aparecer el texto anterior
if (vistaPrevia.textoDeNodo({ texto: "Loading...", textoDinamico: "" }) !== "") {
  mal("textoDeNodo resucita un texto viejo tras un último setText vacío");
}
if (vistaPrevia.textoDeNodo(null) !== "" || vistaPrevia.textoDeNodo({}) !== "") mal("textoDeNodo no tolera nodos vacíos");
// Los TextView.setText de `ejecucion` llegan al MODELO antes de pintar: gana el último de cada
// id y, para las filas sin id del adaptador, los últimos textos no vacíos. Nada se inventa y el
// modelo entrado no se muta (contrato de la vista dividida).
{
  const base = { pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
    ejecucion: { pasos: 9, capturas: [
      { origen: "TextView.setText", id: "id/titulo", texto: "viejo" },
      { origen: "Log.d", texto: "no es un setText" },
      { origen: "TextView.setText", id: "id/titulo", texto: "/storage/emulated/0" },
      { origen: "TextView.setText", texto: "fila UNO" },
      { origen: "TextView.setText", texto: "fila DOS" },
      { origen: "TextView.setText", texto: "" },
    ] },
    raiz: { tipo: "RelativeLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", id: "id/titulo", texto: "del layout",
        rect: { x: 0, y: 0, ancho: 360, alto: 32 } },
      { tipo: "LinearLayout", id: "id/lista", rect: { x: 0, y: 32, ancho: 360, alto: 300 },
        hijos: [
          { tipo: "TextView", texto: "del layout", rect: { x: 0, y: 32, ancho: 360, alto: 40 } },
          { tipo: "TextView", texto: "del layout", rect: { x: 0, y: 72, ancho: 360, alto: 40 } },
        ] },
    ] } };
  const aplicado = vistaPrevia.modeloConEjecucion(base);
  const hijos = aplicado.raiz.hijos;
  if (vistaPrevia.textoDeNodo(hijos[0]) !== "/storage/emulated/0" ||
      vistaPrevia.textoDeNodo(hijos[1].hijos[0]) !== "fila UNO" ||
      vistaPrevia.textoDeNodo(hijos[1].hijos[1]) !== "fila DOS") {
    mal("modeloConEjecucion no aplica el último setText por id ni los del adaptador: " +
      JSON.stringify(aplicado.raiz));
  }
  if (base.raiz.hijos[0].texto !== "del layout" ||
      base.raiz.hijos[0].textoDinamico !== undefined) {
    mal("modeloConEjecucion muta el modelo entrado");
  }
  const sinCapturas = { ...base, ejecucion: { capturas: [] } };
  if (vistaPrevia.modeloConEjecucion(sinCapturas) !== sinCapturas) {
    mal("modeloConEjecucion copia un modelo sin capturas");
  }
  // Un nombre de fichero con puntos suspensivos es una fila, no un aviso del adaptador.
  for (const aviso of ["Loading...", "cutting/copying/deleting files...",
    "Copiando archivos...", "Preparando..."]) {
    if (!vistaPrevia.esMensajeTransitorio(aviso)) mal(`aviso transitorio no reconocido: ${aviso}`);
  }
  for (const fila of ["mis notas...", "fila UNO", "notas/2026...", ""]) {
    if (vistaPrevia.esMensajeTransitorio(fila)) mal(`fila legítima ocultada como transitoria: ${fila}`);
  }
  const conNotas = { ...base, ejecucion: { capturas: [
    { origen: "TextView.setText", texto: "Loading..." },
    { origen: "TextView.setText", texto: "mis notas..." },
  ] } };
  const notasAplicadas = vistaPrevia.modeloConEjecucion(conNotas);
  const filasNotas = notasAplicadas.raiz.hijos[1].hijos;
  if (vistaPrevia.textoDeNodo(filasNotas[0]) !== "mis notas..." ||
      filasNotas.some((f) => f.visible === false)) {
    mal("modeloConEjecucion esconde la fila «mis notas...» del adaptador");
  }
}
const planos = vistaPrevia.nodosAplanados(modeloPrevia);
if (planos.length !== 3 || planos[0].nodo.tipo !== "LinearLayout" || planos[1].nodo.tipo !== "TextView") {
  mal("nodosAplanados no recorre el árbol en orden: " + planos.map((p) => p.nodo.tipo).join(","));
}
const cajaPrevia = vistaPrevia.escalaPara(modeloPrevia, 360, 640);
if (cajaPrevia.escala !== 1 || cajaPrevia.x !== 0 || cajaPrevia.y !== 0) mal("escalaPara no deja 1:1 la pantalla de 360x640");
const cajaDoble = vistaPrevia.escalaPara(modeloPrevia, 720, 1280);
if (cajaDoble.escala !== 2 || cajaDoble.ancho !== 720 || cajaDoble.alto !== 1280) mal("escalaPara no escala x2");
// La captura del Gestor es 960x640 px para un modelo de 360x640 dp: manda el ancho
// (densidad 960/360) y la pantalla se ancla arriba, sin la franja central del editor.
const cajaCell = vistaPrevia.escalaPara(modeloPrevia, 960, 640);
if (cajaCell.escala !== 960 / 360 || cajaCell.x !== 0 || cajaCell.y !== 0 ||
    cajaCell.ancho !== 960) {
  mal("escalaPara no llena el ancho del cell 960x640: " + JSON.stringify(cajaCell));
}
// El modelo de `apkc preview` da 64×48dp para el botón. ART pinta 88×40dp (ancho de
// Widget.Material.Button; alto medido en la captura de Droidloom: 52 px a density 213 ≈ 39dp) y
// centra la caja: x=0−(88−64)/2=−12dp, y=24+(48−40)/2=28dp. Los mínimos se aplican al MODELO,
// antes de escalar, con `modeloConMinimos`; el pintor ya no los reaplica sobre píxeles reducidos.
const conMinimos = vistaPrevia.modeloConMinimos(modeloPrevia);
if (conMinimos === modeloPrevia || conMinimos.raiz === modeloPrevia.raiz ||
    conMinimos.raiz.hijos[1] === modeloPrevia.raiz.hijos[1]) {
  mal("modeloConMinimos muta el modelo que mira la vista dividida");
}
const botonMin = conMinimos.raiz.hijos[1].rect;
if (botonMin.x !== -12 || botonMin.y !== 28 || botonMin.ancho !== 88 || botonMin.alto !== 40) {
  mal("modeloConMinimos no centra ni mide el botón como ART: " + JSON.stringify(botonMin));
}
if (modeloPrevia.raiz.hijos[1].rect.ancho !== 64 || modeloPrevia.raiz.hijos[1].rect.alto !== 48) {
  mal("modeloConMinimos cambia el modelo original");
}
// Exact geometry observed in the real Firefox split emulator at 131×235 CSS px.
{
  const contador = { pantalla: { ancho: 360, alto: 640 }, raiz: {
    tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", id: "id/total", texto: "Pulsos: 5", estilo: "@0x01030042", ancho: "wrap_content", alto: "wrap_content",
        rect: { x: 136, y: 284, ancho: 88, alto: 24 } },
      { tipo: "Button", id: "id/pulsar", texto: "XML LIVE", ancho: "wrap_content", alto: "wrap_content",
        rect: { x: 148, y: 308, ancho: 64, alto: 48 } },
    ] } };
  const original = JSON.stringify(contador);
  const ctx = { font: "", measureText(texto) {
    const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] || 12);
    return { width: String(texto).length * px * 0.55,
      fontBoundingBoxAscent: px * 0.8, fontBoundingBoxDescent: px * 0.2 };
  } };
  for (const [w,h] of [[131,235],[64,114],[360,640]]) {
    const medido = vistaPrevia.modeloConLineas(ctx, vistaPrevia.modeloConMinimos(contador),w,h);
    const [t,b] = medido.raiz.hijos.map(n => n.rect);
    if (t.x < 0 || t.x+t.ancho > 360.001 || t.y+t.alto > b.y+0.001 ||
        Math.abs(t.x+t.ancho/2-180)>0.01 || b.x < 0 || b.x+b.ancho>360.001) {
      mal("Contador: vertical text/button geometry lost after measuring narrow canvas " + JSON.stringify({w,h,t,b}));
    }
  }
  if (JSON.stringify(contador)!==original) mal("Contador: renderer mutated guest model");
}
const rectsPrevia = vistaPrevia.rectsEscalados(conMinimos, 720, 1280);
if (rectsPrevia.length !== 3) mal("rectsEscalados no devuelve un rectángulo por nodo: " + rectsPrevia.length);
const [raizR, totalR, botonR] = rectsPrevia;
if (raizR.x !== 0 || raizR.y !== 0 || raizR.ancho !== 720 || raizR.alto !== 1280 || raizR.profundidad !== 0) {
  mal("el rectángulo de la raíz no cubre la pantalla escalada");
}
if (totalR.x !== 0 || totalR.y !== 0 || totalR.ancho !== 176 || totalR.alto !== 48 || totalR.texto !== "Pulsos: 0") {
  mal("el rectángulo del TextView no coincide con el modelo: " + JSON.stringify(totalR));
}
if (totalR.tipo !== "TextView" || totalR.id !== "id/total") mal("el rectángulo no lleva tipo e id");
if (botonR.x !== -24 || botonR.y !== 56 || botonR.ancho !== 176 || botonR.alto !== 80) {
  mal("el rectángulo del Button no conserva los mínimos ni el centro al escalar: " + JSON.stringify(botonR));
}
if (totalR.ancho !== 176 || raizR.ancho !== 720) mal("el escalado no respeta el modelo");
// 6b-bis. la apariencia por defecto del tema del aparato, medida sobre Contador.apk en Droidloom
// (fondo blanco, texto #30323a, botón #d6d7d7, 14sp, botón 88x40dp con relleno 16/8dp).
const textoPlano = vistaPrevia.aparienciaDe({ tipo: "TextView", texto: "hola" });
const botonPlano = vistaPrevia.aparienciaDe({ tipo: "Button", texto: "Pulsar" });
if (textoPlano.fondo !== "" || textoPlano.colorTexto !== "#30323a" ||
    textoPlano.tamanoDp !== 14 || textoPlano.peso !== 400 || textoPlano.mayusculas !== false) {
  mal("un TextView sin atributos no toma la apariencia del tema claro medido: " + JSON.stringify(textoPlano));
}
if (botonPlano.fondo !== "" || botonPlano.colorTexto !== "#30323a" ||
    botonPlano.tamanoDp !== 14 || botonPlano.peso !== 500 || botonPlano.mayusculas !== true ||
    botonPlano.relleno.izq !== 16 || botonPlano.relleno.der !== 16 ||
    botonPlano.relleno.arr !== 8 || botonPlano.relleno.aba !== 8) {
  mal("un Button sin atributos no tiene el fondo, peso y relleno de Widget.Material.Button: " +
    JSON.stringify(botonPlano));
}
const textoLarge = vistaPrevia.aparienciaDe({ tipo: "TextView", estilo: "@0x01030042" });
const declarado = vistaPrevia.aparienciaDe({ tipo: "TextView", tamTexto: "24sp",
  color: "#123456", fondo: "#654321", estiloTexto: "bold",
  padding: { izq: 4, arr: 2, der: 6, aba: 3 } });
if (textoLarge.tamanoDp !== 22) mal("TextAppearance.Large no se traduce a 22sp");
if (declarado.tamanoDp !== 24 || declarado.peso !== 700 || declarado.colorTexto !== "#123456" ||
    declarado.fondo !== "#654321" || declarado.relleno.izq !== 4 || declarado.relleno.der !== 6 ||
    declarado.relleno.arr !== 2 || declarado.relleno.aba !== 3) {
  mal("lo que declara el modelo no gana al tema por defecto: " + JSON.stringify(declarado));
}
const conArriba = vistaPrevia.aparienciaDe({ tipo: "Button",
  padding: { arriba: 3, abajo: 5 } });
if (conArriba.relleno.arr !== 3 || conArriba.relleno.aba !== 5) {
  mal("no se lee el relleno del modelo del editor (arriba/abajo): " + JSON.stringify(conArriba.relleno));
}
const botonEstrecho = vistaPrevia.rectsEscalados(vistaPrevia.modeloConMinimos(
  { pantalla: { ancho: 100, alto: 100 },
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 },
      hijos: [{ tipo: "Button", texto: "x", rect: { x: 4, y: 6, ancho: 40, alto: 20 } }] } }), 100, 100);
if (botonEstrecho.length !== 2 || botonEstrecho[1].ancho !== 88 || botonEstrecho[1].alto !== 40 ||
    botonEstrecho[1].x !== -20 || botonEstrecho[1].y !== -4) {
  mal("el botón estrecho no se ensancha a 88x40dp conservando el centro: " + JSON.stringify(botonEstrecho[1]));
}
// con escala menor que 1 el alto también se escala: una regresión a Math.max(alto, …) lo dejaba a 48
// cuando el ancho ya valía 50, y rompía la proporción de la pantalla en el emulador
const aMediaPantalla = vistaPrevia.rectsEscalados({ pantalla: { ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 },
    hijos: [{ tipo: "TextView", texto: "x", rect: { x: 0, y: 0, ancho: 100, alto: 48 } }] } }, 180, 320);
if (aMediaPantalla.length !== 2 || aMediaPantalla[1].ancho !== 50 || aMediaPantalla[1].alto !== 24) {
  mal("el alto no se escala con la pantalla a media medida: " + JSON.stringify(aMediaPantalla[1]));
}
// §336. los cinco botones del bloc de notas, con los rect que emite `apkc preview` sobre 360 dp.
// Los mínimos de ART ensanchan cada caja a 88dp; sin reflow el quinto se sale del marco.
const filaNotas = {
  pantalla: { ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    { tipo: "LinearLayout", rect: { x: 0, y: 72, ancho: 360, alto: 48 }, hijos: [
      { tipo: "Button", id: "id/anterior", texto: "Anterior", rect: { x: 0, y: 72, ancho: 80, alto: 48 } },
      { tipo: "Button", id: "id/siguiente", texto: "Siguiente", rect: { x: 80, y: 72, ancho: 88, alto: 48 } },
      { tipo: "Button", id: "id/nueva", texto: "Nueva", rect: { x: 168, y: 72, ancho: 56, alto: 48 } },
      { tipo: "Button", id: "id/guardar", texto: "Guardar", rect: { x: 224, y: 72, ancho: 72, alto: 48 } },
      { tipo: "Button", id: "id/borrar", texto: "Borrar", rect: { x: 296, y: 72, ancho: 64, alto: 48 } },
    ] },
  ] },
};
const botonesFila = vistaPrevia.rectsEscalados(vistaPrevia.modeloConMinimos(filaNotas), 360, 640)
  .filter((r) => r.tipo === "Button");
if (botonesFila.length !== 5) mal("la fila de notas no conserva sus cinco botones: " + JSON.stringify(botonesFila));
for (const b of botonesFila) {
  if (!Number.isFinite(b.x) || b.x < 0 || b.x + b.ancho > 360) {
    mal("un botón de notas se sale del marco de 360 dp: " + JSON.stringify(b));
  }
}
const textosFila = ["Anterior", "Siguiente", "Nueva", "Guardar", "Borrar"];
for (let i = 0; i < botonesFila.length; i++) {
  if (botonesFila[i].texto !== textosFila[i]) {
    mal("el reflow podó el texto del botón " + i + ": " + JSON.stringify(botonesFila[i]));
  }
}
console.log("rectsEscalados (cinco botones en 360 dp): " + JSON.stringify(
  botonesFila.map((b) => ({ id: b.id, x: b.x, ancho: b.ancho, texto: b.texto }))));
// Caso separado: la variante con huecos de 64 dp entre hermanos, donde el primero salía por la
// izquierda. La no-intersección NO se afirma de `notas` (sus botones se tocan en un borde): aquí
// se mide sola, con rects propios y una lista `paresBotones` vacía.
const conHuecos = JSON.parse(JSON.stringify(filaNotas));
const xHuecos = [-12, 140, 292, 444, 596];
conHuecos.raiz.hijos[0].hijos.forEach((b, i) => { b.rect.x = xHuecos[i]; b.rect.ancho = 88; });
const botonesHueco = vistaPrevia.rectsEscalados(vistaPrevia.modeloConMinimos(conHuecos), 360, 640)
  .filter((r) => r.tipo === "Button");
const paresBotones = [];
for (let i = 0; i < botonesHueco.length; i++) {
  for (let j = i + 1; j < botonesHueco.length; j++) {
    const a1 = botonesHueco[i], b1 = botonesHueco[j];
    if (a1.x < b1.x + b1.ancho && b1.x < a1.x + a1.ancho) paresBotones.push([i, j]);
  }
}
if (botonesHueco.length !== 5 || paresBotones.length !== 0) {
  mal("los botones con huecos de 64 dp se solapan o se perdieron: " +
    JSON.stringify({ paresBotones, botones: botonesHueco }));
}
console.log("paresBotones (huecos de 64 dp): " + JSON.stringify(paresBotones));
// ApkShare: el LinearLayout wrap_content que cubre el EditText y un único botón «Search» no puede
// quedarse por debajo del botón después de los mínimos de ART. Es el modelo que emite
// `apkc preview inc/build/app.apk`: botón 64×48dp en (288,8), EditText 280×24dp en (8,8), padre
// 360×64dp con 8dp de relleno. Sin propagación el botón ensanchado llega a x=364 (4dp fuera del
// padre) y se solapa 12dp con el EditText. Con ella el padre mide 372dp, el EditText se remide a
// 268dp antes de escalar y el centro del botón sigue en (320,32), como exige §293.
const modeloApkShare = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "LinearLayout", ancho: "match_parent", alto: "wrap_content",
        padding: { izq: 8, arr: 8, der: 8, aba: 8 },
        rect: { x: 0, y: 0, ancho: 360, alto: 64 }, hijos: [
          { tipo: "EditText", id: "id/searchQuery", pista: "Search. . .",
            ancho: "match_parent", alto: "wrap_content", peso: 1,
            rect: { x: 8, y: 8, ancho: 280, alto: 24 } },
          { tipo: "Button", id: "id/searchBtn", texto: "Search", oyente: true,
            ancho: "wrap_content", alto: "wrap_content",
            rect: { x: 288, y: 8, ancho: 64, alto: 48 } },
        ] },
    ] },
};
const conApkShare = vistaPrevia.modeloConMinimos(modeloApkShare);
const filaApkShare = conApkShare.raiz.hijos[0];
const botonApkShare = filaApkShare.hijos[1].rect;
const editApkShare = filaApkShare.hijos[0].rect;
if (botonApkShare.ancho !== 88 || botonApkShare.alto !== 40 ||
    botonApkShare.x + botonApkShare.ancho / 2 !== 320 ||
    botonApkShare.y + botonApkShare.alto / 2 !== 32) {
  mal("ApkShare: el botón «Search» no conserva su centro con los mínimos: " + JSON.stringify(botonApkShare));
}
if (filaApkShare.rect.ancho < botonApkShare.ancho ||
    filaApkShare.rect.x > botonApkShare.x || filaApkShare.rect.y > botonApkShare.y ||
    filaApkShare.rect.x + filaApkShare.rect.ancho < botonApkShare.x + botonApkShare.ancho ||
    filaApkShare.rect.y + filaApkShare.rect.alto < botonApkShare.y + botonApkShare.alto) {
  mal("ApkShare: el LinearLayout padre no contiene al botón con mínimos: " +
    JSON.stringify({ padre: filaApkShare.rect, boton: botonApkShare }));
}
if (editApkShare.x + editApkShare.ancho > botonApkShare.x) {
  mal("ApkShare: el EditText se solapa con el botón ensanchado: " +
    JSON.stringify({ edit: editApkShare, boton: botonApkShare }));
}
if (modeloApkShare.raiz.hijos[0].rect.ancho !== 360 ||
    modeloApkShare.raiz.hijos[0].hijos[0].rect.ancho !== 280 ||
    modeloApkShare.raiz.hijos[0].hijos[1].rect.ancho !== 64) {
  mal("ApkShare: modeloConMinimos mutó el modelo que mira la vista dividida");
}
const rectsApkShare = vistaPrevia.rectsEscalados(conApkShare, 360, 640);
console.log("rectsEscalados (ApkShare, EditText + un botón): " + JSON.stringify(
  rectsApkShare.map((r) => ({ id: r.id, tipo: r.tipo, x: r.x, y: r.y, ancho: r.ancho, alto: r.alto }))));
// Las filas reales de ApkShare son LinearLayout sin texto con un TextView `textoDinamico`
// dentro. Antes `regionesDeLista` miraba solo a los hijos directos, no encontraba texto y
// cogía la pista del EditText («Search. . .») como si fuera una fila. Con dos filas reales no
// debe sintetizarse zona alguna; con una, la fila real debe quedarse una sola vez en la
// jerarquía; con ninguna, la zona puede tener barras sin texto hasta que llegue el adaptador.
const filaDeListaApkShare = (nombre, y) => ({
  tipo: "LinearLayout", ancho: "match_parent", alto: "wrap_content",
  rect: { x: 0, y, ancho: 360, alto: 24 }, hijos: [
    { tipo: "ImageView", id: "id/app_icon", rect: { x: 8, y, ancho: 40, alto: 40 } },
    { tipo: "TextView", id: "id/app_package", textoDinamico: nombre,
      rect: { x: 48, y: y + 6, ancho: 240, alto: 40 } },
  ],
});
const modeloConListaApkShare = (nombres) => ({
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 64 }, hijos: [
      { tipo: "EditText", id: "id/searchQuery", pista: "Search. . .",
        rect: { x: 8, y: 8, ancho: 280, alto: 24 } },
      { tipo: "Button", id: "id/searchBtn", texto: "Search",
        rect: { x: 288, y: 8, ancho: 64, alto: 48 } },
    ] },
    { tipo: "ListView", id: "id/apps", rect: { x: 0, y: 64, ancho: 360, alto: 336 },
      hijos: nombres.map((nombre, i) => filaDeListaApkShare(nombre, 70 + i * 48)) },
  ] },
});
const nombresRealesApkShare = ["com.android.cts.priv.ctsshim", "System UWB Resources",
  "Corner cutout", "Ad Privacy", "Double cutout", "Phone and Messaging Storage"];
const zonasSeisFilas = vistaPrevia.regionesDeLista(modeloConListaApkShare(nombresRealesApkShare));
if (zonasSeisFilas.length !== 0) {
  mal("regionesDeLista sintetizó filas sobre una lista con seis nombres reales: " +
    JSON.stringify(zonasSeisFilas));
}
const zonasUnaFila = vistaPrevia.regionesDeLista(modeloConListaApkShare([nombresRealesApkShare[0]]));
if (zonasUnaFila.length !== 0) {
  mal("regionesDeLista repitió una fila real del adaptador: " +
    JSON.stringify(zonasUnaFila));
}
const zonasNombresIguales = vistaPrevia.regionesDeLista(modeloConListaApkShare([
  "com.example.shared", "com.example.shared",
]));
if (zonasNombresIguales.length !== 0) {
  mal("regionesDeLista alteró filas reales con etiquetas idénticas: " +
    JSON.stringify(zonasNombresIguales));
}
const zonasSinFilas = vistaPrevia.regionesDeLista(modeloConListaApkShare([]));
if (zonasSinFilas.length !== 1 || zonasSinFilas[0].texto !== "") {
  mal("regionesDeLista inventó texto en una lista vacía: " + JSON.stringify(zonasSinFilas));
}
const modeloFilaTocableApkShare = modeloConListaApkShare(["Apk Share"]);
modeloFilaTocableApkShare.raiz.hijos[1].hijos[0].idRef = "id/apps:0";
modeloFilaTocableApkShare.raiz.hijos[1].hijos[0].oyente = true;
const toqueFilaApkShare = previaPanel.oyenteEnPunto(modeloFilaTocableApkShare, 360, 640, 120, 82);
if (!toqueFilaApkShare || toqueFilaApkShare.idRef !== "id/apps:0" || !toqueFilaApkShare.oyente) {
  mal("ApkShare: el toque de la fila con OnItemClickListener no llega por su posición: " +
    JSON.stringify(toqueFilaApkShare));
}
const modeloFilaNoTocableApkShare = modeloConListaApkShare(["Apk Share"]);
if (previaPanel.oyenteEnPunto(modeloFilaNoTocableApkShare, 360, 640, 120, 82) !== null) {
  mal("ApkShare: una fila sin OnItemClickListener se volvió tocable");
}
console.log("regionesDeLista (ApkShare, filas anidadas): " + JSON.stringify({
  conSeis: zonasSeisFilas.length,
  conUna: zonasUnaFila.length,
  conNombresIguales: zonasNombresIguales.length,
  sinFilas: zonasSinFilas.map((z) => ({ y: z.y, texto: z.texto })),
  toqueFila: toqueFilaApkShare && { idRef: toqueFilaApkShare.idRef, oyente: toqueFilaApkShare.oyente },
}));
// §337. la pintura sigue recortada al marco y la capa del EditText se recorta al canvas. El
// `getBoundingClientRect()` real sobre chromium queda en el bloque CDP condicionado.
const fuenteVistaPrevia = fs.readFileSync(path.join(__dirname, "vista-previa.js"), "utf8");
if (!/ctx\.clip\(\)/.test(fuenteVistaPrevia)) mal("vista-previa.js ya no recorta la pintura al marco");
const cajaCanvas = { left: 100, top: 50, width: 720, height: 1280 };
const recortes = [
  [{ x: 90, y: 40, ancho: 88, alto: 40 }, { x: 100, y: 50, ancho: 78, alto: 30 }],
  [{ x: 800, y: 1300, ancho: 100, alto: 100 }, { x: 800, y: 1300, ancho: 20, alto: 30 }],
  [{ x: 140, y: 70, ancho: 200, alto: 40 }, { x: 140, y: 70, ancho: 200, alto: 40 }],
];
for (const [entrada, esperado] of recortes) {
  const salida = vistaPrevia.recortaACaja(entrada, cajaCanvas);
  if (!salida || Object.keys(esperado).some((k) => salida[k] !== esperado[k])) {
    mal("recortaACaja no contiene la capa en el canvas: " + JSON.stringify({ entrada, salida }));
  }
}
if (vistaPrevia.recortaACaja({ x: NaN, y: 0, ancho: 1, alto: 1 }, cajaCanvas) !== null) {
  mal("recortaACaja acepta una coordenada no finita");
}
// un nodo sin rect se omite en vez de pintarse en (0,0); y la cota corta un árbol desmedido
const sinRect = { pantalla: { ancho: 100, alto: 100 }, raiz: { tipo: "X", hijos: [{ tipo: "Y" }] } };
if (vistaPrevia.rectsEscalados(sinRect, 100, 100).length !== 0) mal("rectsEscalados pinta un nodo sin rect");
// la frontera de las medidas: `1e400` es Infinity en JS y `Number(null)` es 0. Ninguno puede
// acabar en NaN dentro del canvas: la pantalla cae a su respaldo y el rect que no se puede medir
// se omite. Se prueban también cadenas (un JSON puede traerlas) y valores no numéricos.
const finitos = (caja) => [caja.escala, caja.x, caja.y, caja.ancho, caja.alto].every(Number.isFinite);
const fronteras = [
  ["1e400", { ancho: 1e400, alto: 640 }, 360, 640],
  ["NaN e Infinity", { ancho: NaN, alto: Infinity }, 360, 640],
  ["null", null, null, null],
  ["cadenas", { ancho: "360", alto: "640" }, "360", "640"],
  ["basura", { ancho: {}, alto: [] }, "", " "],
];
for (const [nombre, pantalla, ancho, alto] of fronteras) {
  const caja = vistaPrevia.escalaPara({ pantalla }, ancho, alto);
  if (!finitos(caja)) mal(`escalaPara deja NaN con ${nombre}: ${JSON.stringify(caja)}`);
  if (!(caja.escala > 0) || caja.ancho <= 0 || caja.alto <= 0) mal(`escalaPara no da una caja usable con ${nombre}`);
}
const modeloRoto = { pantalla: { ancho: 1e400, alto: 640 },
  raiz: { tipo: "X", rect: { x: 0, y: 0, ancho: 1e400, alto: 10 } } };
if (vistaPrevia.rectsEscalados(modeloRoto, 360, 640).length !== 0) {
  mal("rectsEscalados pinta un rect con 1e400");
}
// una vista que la app puso gone o invisible sigue en el modelo, pero no sale en el lienzo
const modeloOculto = { pantalla: { ancho: 100, alto: 100 }, raiz: { tipo: "X",
  rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [
    { tipo: "Button", id: "id/visible", rect: { x: 0, y: 0, ancho: 10, alto: 10 } },
    { tipo: "Button", id: "id/gone", visibilidad: "gone", rect: { x: 0, y: 10, ancho: 10, alto: 10 } },
    { tipo: "Button", id: "id/invisible", visibilidad: "invisible", rect: { x: 0, y: 20, ancho: 10, alto: 10 } },
  ] } };
const rectosOcultos = vistaPrevia.rectsEscalados(modeloOculto, 100, 100);
const hijosVisibles = rectosOcultos.filter((r) => r.id.startsWith("id/")).map((r) => r.id);
if (hijosVisibles.length !== 1 || hijosVisibles[0] !== "id/visible") {
  mal("rectsEscalados no filtra las vistas ocultas: " + JSON.stringify(hijosVisibles));
}

// 6b-quater. la franja superior se deriva del árbol del modelo, sin medidas por app: gana el nodo
// toolbar, respeta su rect escalado y cae al tema cuando el fondo es transparente (#aarrggbb).
{
  const caja = vistaPrevia.escalaPara({ pantalla: { ancho: 360, alto: 640 } }, 360, 640);
  const modeloBarra = { pantalla: { ancho: 360, alto: 640 }, raiz: { tipo: "X",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "androidx.appcompat.widget.Toolbar", id: "id/toolbar", texto: "Titulo",
        rect: { x: 0, y: 0, ancho: 360, alto: 48 }, fondo: "#112233" },
    ] } };
  const barra = vistaPrevia.cabeceraDeModelo(modeloBarra, caja);
  if (!barra || barra.alto !== 48 || barra.color !== "#112233" || barra.texto !== "Titulo") {
    mal("cabeceraDeModelo no deriva altura, color y texto del nodo toolbar: " + JSON.stringify(barra));
  }
  const modeloIgual = { pantalla: { ancho: 360, alto: 640 }, raiz: { tipo: "X", fondo: "#112233",
    rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "Toolbar", id: "id/toolbar", rect: { x: 0, y: 0, ancho: 360, alto: 48 }, fondo: "#112233" },
    ] } };
  if (vistaPrevia.cabeceraDeModelo(modeloIgual, caja) !== null) {
    mal("cabeceraDeModelo pinta una franja del mismo color que el fondo de la raiz");
  }
  // El alfa 00 ya no se descarta: `#00rrggbb` se hereda como rrggbb opaco (cambio 2). Con la
  // barra y la raíz del mismo color no hay franja; con un color distinto gana el de la barra.
  const barraHeredada = (fondo) => ({ pantalla: { ancho: 360, alto: 640 },
    raiz: { tipo: "X", fondo: "#00333333",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
        { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 64 }, fondo },
      ] } });
  const clara = vistaPrevia.cabeceraDeModelo(barraHeredada("#00eeeeee"), caja);
  if (!clara || clara.color !== "#eeeeee" || clara.alto !== 64) {
    mal("cabeceraDeModelo no hereda el color opaco del alfa 00: " + JSON.stringify(clara));
  }
  if (vistaPrevia.cabeceraDeModelo(barraHeredada("#00333333"), caja) !== null) {
    mal("cabeceraDeModelo pinta una franja del mismo color opaco que la raíz");
  }
}

for (const roto of [null, Infinity, NaN, "no", {}]) {
  const r = vistaPrevia.rectsEscalados(
    { pantalla: { ancho: 10, alto: 10 }, raiz: { tipo: "X", rect: { x: roto, y: 0, ancho: 1, alto: 1 } } }, 10, 10);
  if (r.length !== 0) mal("rectsEscalados acepta " + String(roto) + " como coordenada");
  if (!finitos(vistaPrevia.escalaPara({ pantalla: { ancho: 10, alto: 10, x: roto, y: roto } }, 10, 10))) {
    mal("escalaPara deja NaN con pantalla.x/y = " + String(roto));
  }
}
let cadena = { tipo: "A", rect: { x: 0, y: 0, ancho: 1, alto: 1 }, hijos: [] };
let punta = cadena;
for (let i = 0; i < 600; i++) {
  const hijo = { tipo: "A" + i, rect: { x: 0, y: 0, ancho: 1, alto: 1 }, hijos: [] };
  punta.hijos.push(hijo); punta = hijo;
}
if (vistaPrevia.nodosAplanados({ raiz: cadena }).length > 512) mal("nodosAplanados no pone cota al árbol");

// 6b-sexies. el `onDraw` de una vista propia se pinta dentro de su rect: `previewdibujo.go` publica
// `nodo.dibujo.operaciones` (color, linea, rectangulo, circulo y texto, con el color y el grosor
// del Paint) y el pintor tiene que consumirlas. El canvas es falso y cuenta las llamadas: la
// prueba no necesita navegador y falsifica el enganche (sin él, ninguna operación llega al ctx).
function lienzoFalso(ancho, alto) {
  const llamadas = [];
  const ctx = new Proxy({}, {
    get(_destino, propiedad) {
      return (...args) => { llamadas.push({ tipo: "metodo", nombre: String(propiedad), args }); };
    },
    set(_destino, propiedad, valor) {
      llamadas.push({ tipo: "propiedad", nombre: String(propiedad), valor });
      return true;
    },
  });
  const canvas = { width: 0, height: 0, clientWidth: ancho, clientHeight: alto, dataset: {},
    getContext: () => ctx };
  return { canvas, llamadas };
}
// el último valor que se puso a una propiedad antes de la llamada `indice`
function estiloAntes(llamadas, indice, propiedad) {
  for (let i = indice - 1; i >= 0; i--) {
    if (llamadas[i].tipo === "propiedad" && llamadas[i].nombre === propiedad) return llamadas[i].valor;
  }
  return null;
}

// La regla de PINTURA DE LISTA: las seis filas reales de ApkShare se pintan con el fondo
// #333333, la tinta #eeeeee, divisores #3f3f3f y los bitmaps entregados por PackageManager. Es una regla
// de lista, no de tema: `temaEfectivo` sigue devolviendo blanco/#30323a y no se sintetiza fila
// alguna. Se falsifica con el lienzo falso para no depender de chromium.
{
  const modeloLista = {
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 23,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 64 }, hijos: [
        { tipo: "EditText", id: "id/searchQuery", pista: "Search. . .",
          rect: { x: 8, y: 8, ancho: 280, alto: 24 } },
        { tipo: "Button", id: "id/searchBtn", texto: "Search",
          rect: { x: 288, y: 8, ancho: 64, alto: 48 } },
      ] },
      { tipo: "ListView", id: "id/apps", rect: { x: 0, y: 64, ancho: 360, alto: 336 },
        hijos: nombresRealesApkShare.map((nombre, i) => ({
          tipo: "LinearLayout", rect: { x: 0, y: 64 + i * 56, ancho: 360, alto: 56 }, hijos: [
            { tipo: "ImageView", id: "id/app_icon", imagen: { width: 40, height: 40, fuentePrueba: i },
              rect: { x: 8, y: 72 + i * 56, ancho: 40, alto: 40 } },
            { tipo: "TextView", id: "id/app_package", textoDinamico: nombre,
              rect: { x: 48, y: 80 + i * 56, ancho: 240, alto: 24 } },
          ],
        })) },
    ] },
  };
  const lienzoLista = lienzoFalso(360, 640);
  const pintadoLista = vistaPrevia.pintarModelo(lienzoLista.canvas, modeloLista,
    { ancho: 360, alto: 640 });
  const llamadas = lienzoLista.llamadas;
  if (!pintadoLista || !pintadoLista.lista || pintadoLista.lista.filas !== 6 ||
      pintadoLista.lista.fondo !== "#333333" || pintadoLista.lista.texto !== "#eeeeee" ||
      pintadoLista.lista.divisor !== "#3f3f3f" || pintadoLista.sintesis.filas !== 0) {
    mal("la lista real no se pinta con la paleta medida ni conserva síntesis a cero: " +
      JSON.stringify(pintadoLista && { lista: pintadoLista.lista, sintesis: pintadoLista.sintesis }));
  }
  const fondoLista = llamadas.findIndex((c) => c.nombre === "fillRect" &&
    c.args.join(",") === "0,64,360,576" && estiloAntes(llamadas, llamadas.indexOf(c),
      "fillStyle") === "#333333");
  if (fondoLista < 0) mal("el fondo oscuro de la lista real no se extiende de y=64 al borde inferior");
  const divisores = llamadas.filter((c) => c.nombre === "fillRect" &&
    estiloAntes(llamadas, llamadas.indexOf(c), "fillStyle") === "#3f3f3f");
  if (divisores.length !== 5 || divisores.some((c, i) =>
      c.args.join(",") !== "0," + (119 + i * 56) + ",360,1")) {
    mal("los divisores de la lista real no caen entre las seis filas: " +
      JSON.stringify(divisores.map((c) => c.args)));
  }
  const iconos = llamadas.filter((c) => c.nombre === "drawImage");
  if (iconos.length !== 6 || iconos.some((c) => c.args[1] >= 400)) {
    mal("las seis filas deben pintar el bitmap que entregó PackageManager: " +
      JSON.stringify(iconos.map((c) => c.args.slice(1))));
  }
  const textosFila = llamadas.filter((c) => c.nombre === "fillText" &&
    nombresRealesApkShare.includes(c.args[0]));
  if (textosFila.length !== 6 || textosFila.some((c) => c.args[2] >= 400)) {
    mal("las etiquetas de la lista se extendieron más allá de las seis filas reales");
  }
  for (const nombre of nombresRealesApkShare) {
    const texto = llamadas.find((c) => c.nombre === "fillText" && c.args[0] === nombre);
    if (!texto || estiloAntes(llamadas, llamadas.indexOf(texto), "fillStyle") !== "#eeeeee") {
      mal("la fila «" + nombre + "» no se pinta con la tinta de la lista");
    }
  }
  const nombreUnico = "share.apps.util";
  const lienzoUnaFila = lienzoFalso(360, 640);
  const pintadoUnaFila = vistaPrevia.pintarModelo(lienzoUnaFila.canvas,
    modeloConListaApkShare([nombreUnico]), { ancho: 360, alto: 640 });
  const dibujosUnaFila = lienzoUnaFila.llamadas.filter((c) => c.nombre === "fillText" &&
    c.args[0] === nombreUnico);
  if (dibujosUnaFila.length !== 1 || pintadoUnaFila.sintesis.filas !== 0) {
    mal("una app instalada se dibujó más de una vez en el canvas: " +
      JSON.stringify({ dibujos: dibujosUnaFila.length, sintesis: pintadoUnaFila.sintesis }));
  }
  const lienzoEtiquetasIguales = lienzoFalso(360, 640);
  const pintadoEtiquetasIguales = vistaPrevia.pintarModelo(lienzoEtiquetasIguales.canvas,
    modeloConListaApkShare(["com.example.shared", "com.example.shared"]), { ancho: 360, alto: 640 });
  const dibujosIguales = lienzoEtiquetasIguales.llamadas.filter((c) => c.nombre === "fillText" &&
    c.args[0] === "com.example.shared");
  if (!pintadoEtiquetasIguales.lista || pintadoEtiquetasIguales.lista.filas !== 2 ||
      dibujosIguales.length !== 2 || pintadoEtiquetasIguales.sintesis.filas !== 0) {
    mal("la lista deduplicó dos apps con la misma etiqueta: " + JSON.stringify({
      lista: pintadoEtiquetasIguales.lista, dibujos: dibujosIguales.length,
      sintesis: pintadoEtiquetasIguales.sintesis,
    }));
  }
  console.log("pintura del adaptador (una app y dos etiquetas iguales): " + JSON.stringify({
    uno: { etiquetas: dibujosUnaFila.length, sintesis: pintadoUnaFila.sintesis.filas },
    iguales: { filas: pintadoEtiquetasIguales.lista?.filas, etiquetas: dibujosIguales.length,
      sintesis: pintadoEtiquetasIguales.sintesis.filas },
  }));
  const primeraFila = llamadas.find((c) => c.nombre === "fillText" && c.args[0] === "Search. . .");
  if (!primeraFila || estiloAntes(llamadas, llamadas.indexOf(primeraFila), "fillStyle") === "#eeeeee") {
    mal("la franja de búsqueda cambió con la paleta de la lista");
  }
  const lienzoSinIcono = lienzoFalso(120, 60);
  vistaPrevia.pintarModelo(lienzoSinIcono.canvas, { pantalla: { x: 0, y: 0, ancho: 120, alto: 60 },
    raiz: { tipo: "ImageView", id: "id/app_icon", rect: { x: 0, y: 0, ancho: 40, alto: 40 } } },
  { ancho: 120, alto: 60 });
  if (lienzoSinIcono.llamadas.some((c) => c.nombre === "drawImage")) {
    mal("el lienzo inventó un icono cuando no recibió imagen de PackageManager");
  }
  console.log("pintura de lista real (ApkShare): " + JSON.stringify({ lista: pintadoLista.lista,
    fondo: llamadas[fondoLista].args, divisores: divisores.length, iconos: iconos.length }));

  // Los modelos sin filas icono+etiqueta no pueden entrar en esta regla: Notas y Termux tienen un
  // ListView vacío, Contador y el Gestor no tienen lista; el fondo y la tinta medidos se conservan.
  for (const [nombre, modelo, fondo] of [
    ["notas", { pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, raiz: { tipo: "LinearLayout",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [{ tipo: "ListView", id: "id/lista",
        rect: { x: 0, y: 64, ancho: 360, alto: 576 }, hijos: [] }] } }, "#ffffff"],
    ["contador", { pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, raiz: { tipo: "LinearLayout",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [] } }, "#ffffff"],
    ["termux", { pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, raiz: { tipo: "FrameLayout",
      fondo: "#000000", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [] } }, "#000000"],
  ]) {
    const lienzo = lienzoFalso(360, 640);
    const pintado = vistaPrevia.pintarModelo(lienzo.canvas, modelo, { ancho: 360, alto: 640 });
    // La síntesis de un ListView vacío es comportamiento anterior y no se toca aquí: lo que se
    // prohíbe es que la palette oscura de lista se filtre en estos modelos.
    if (!pintado || pintado.lista !== null ||
        lienzo.llamadas.some((c) => c.nombre === "fillRect" &&
          estiloAntes(lienzo.llamadas, lienzo.llamadas.indexOf(c), "fillStyle") === "#333333")) {
      mal(nombre + ": la regla de lista oscura se aplicó fuera de una lista con filas reales");
    }
    const tema = vistaPrevia.temaEfectivo(modelo, { fondo: "#202020", texto: "#cccccc" });
    if (tema.fondo !== fondo || (nombre === "notas" || nombre === "contador") &&
        tema.texto !== "#30323a") {
      mal(nombre + ": temaEfectivo cambió al añadir la regla de lista: " + JSON.stringify(tema));
    }
  }
}
const modeloDibujo = {
  pantalla: { x: 0, y: 0, ancho: 100, alto: 100 }, aproximado: true, nodos: 2,
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [{
    tipo: "p.q.Lienzo", id: "id/lienzo", rect: { x: 10, y: 20, ancho: 50, alto: 40 },
    dibujo: { operaciones: [
      { operacion: "color", color: "#ffeedd" },
      { operacion: "linea", x1: 0, y1: 0, x2: 20, y2: 10, color: "#336699", grosor: 4 },
      { operacion: "rectangulo", x1: 1, y1: 2, x2: 11, y2: 12, color: "#112233", grosor: 2 },
      { operacion: "circulo", x1: 5, y1: 5, radio: 3, color: "#80ff0000" },
      { operacion: "texto", x1: 2, y1: 8, texto: "hola", color: "#445566" },
      { operacion: "drawArc", x1: 1, y1: 1 },
    ] },
  }] },
};
{
  const { canvas, llamadas } = lienzoFalso(100, 100);
  const pintado = vistaPrevia.pintarModelo(canvas, modeloDibujo);
  if (!pintado || pintado.valida !== true) mal("pintarModelo no pinta el modelo con dibujo");
  // cinco operaciones pintadas: la desconocida (`drawArc`) se ignora sin romper el resto
  if (!pintado || pintado.operaciones !== 5) {
    mal("pintarModelo no consume las operaciones del dibujo: " + (pintado && pintado.operaciones));
  }
  // el tamaño del canvas y la escala no cambian por traer dibujo
  if (pintado.escala !== 1 || canvas.width !== 100 || canvas.height !== 100) {
    mal("el dibujo del nodo cambia el canvas o la escala: " + JSON.stringify(
      { escala: pintado.escala, ancho: canvas.width, alto: canvas.height }));
  }
  // `color` rellena el rect entero del nodo con su color (el relleno del fondo del nodo usa el
  // mismo rect, así que lo que distingue la operación es el color con el que se rellena)
  const relleno = llamadas.findIndex((c, i) => c.nombre === "fillRect" &&
    c.args.join(",") === "10,20,50,40" && estiloAntes(llamadas, i, "fillStyle") === "#ffeedd");
  if (relleno < 0) mal("el drawColor no rellena el rect del nodo con el color del modelo");
  // `linea`: del punto al punto, con el color y el grosor del Paint
  const fin = llamadas.findIndex((c) => c.nombre === "lineTo" && c.args.join(",") === "30,30");
  const trazo = llamadas.findIndex((c, i) => c.nombre === "stroke" && i > fin && fin >= 0);
  if (fin < 0) mal("la linea no llega al segundo punto del modelo");
  else if (llamadas.findIndex((c) => c.nombre === "moveTo" && c.args.join(",") === "10,20") < 0) {
    mal("la linea no arranca en el primer punto del modelo");
  }
  if (trazo < 0) mal("la linea no se traza");
  else if (estiloAntes(llamadas, trazo, "lineWidth") !== 4 ||
    estiloAntes(llamadas, trazo, "strokeStyle") !== "#336699") {
    mal("la linea no usa el grosor o el color del modelo: " + JSON.stringify(
      [estiloAntes(llamadas, trazo, "lineWidth"), estiloAntes(llamadas, trazo, "strokeStyle")]));
  }
  // `rectangulo` con grosor se traza como contorno en su esquina escalada
  const contorno = llamadas.findIndex((c) => c.nombre === "strokeRect" && c.args[0] === 11 && c.args[1] === 22);
  if (contorno < 0) mal("el rectangulo del dibujo no se traza en su esquina");
  else if (estiloAntes(llamadas, contorno, "lineWidth") !== 2 ||
    estiloAntes(llamadas, contorno, "strokeStyle") !== "#112233") {
    mal("el rectangulo no usa el grosor o el color del modelo");
  }
  // `circulo` sin grosor se rellena; el alfa ARGB del modelo pasa a `rgba()` del canvas
  const arco = llamadas.findIndex((c) => c.nombre === "arc" && c.args[0] === 15 && c.args[1] === 25 &&
    c.args[2] === 3);
  const rellenoCirculo = llamadas.findIndex((c, i) => c.nombre === "fill" && i > arco && arco >= 0);
  if (arco < 0) mal("el circulo no se centra donde dice el modelo");
  if (rellenoCirculo < 0) mal("el circulo sin grosor no se rellena");
  else if (estiloAntes(llamadas, rellenoCirculo, "fillStyle") !== "rgba(255, 0, 0, 0.502)") {
    mal("el circulo no traduce el ARGB del modelo: " + estiloAntes(llamadas, rellenoCirculo, "fillStyle"));
  }
  // `texto`: en su punto, con la línea base de `drawText` y sin rotular el nodo con su tipo
  const letras = llamadas.findIndex((c) => c.nombre === "fillText" && c.args[0] === "hola");
  if (letras < 0) mal("el drawText del modelo no se pinta");
  else if (llamadas[letras].args[1] !== 12 || llamadas[letras].args[2] !== 28 ||
    estiloAntes(llamadas, letras, "textBaseline") !== "alphabetic") {
    mal("el drawText no usa el punto ni la línea base del modelo: " +
      JSON.stringify(llamadas[letras].args));
  }
  // y con una pantalla al doble, las coordenadas y el grosor se escalan, no el canvas
  const doble = lienzoFalso(200, 200);
  const pintadoDoble = vistaPrevia.pintarModelo(doble.canvas, modeloDibujo);
  const dobleFin = doble.llamadas.findIndex((c) => c.nombre === "lineTo" && c.args.join(",") === "60,60");
  if (pintadoDoble.escala !== 2 || dobleFin < 0) {
    mal("el dibujo del nodo no se escala con la pantalla: " + (pintadoDoble && pintadoDoble.escala));
  }
  // un modelo sin `dibujo` se pinta exactamente como antes: cero operaciones
  const sinDibujo = lienzoFalso(360, 640);
  const pintadoSin = vistaPrevia.pintarModelo(sinDibujo.canvas, modeloPrevia);
  if (!pintadoSin || pintadoSin.operaciones !== 0) mal("un modelo sin dibujo pinta operaciones");
}

// 6b-sexies-bis. `drawText` publica el `textSize` del Paint en `tamano` (`json:"tamano,omitempty"`),
// así que la pestaña tiene que leerlo y escalarlo en vez de dibujar siempre a los 12px del
// respaldo. Las operaciones antiguas no traen el campo y deben seguir viéndose igual.
const fuenteDeDrawText = (operacion, ancho, alto) => {
  const lienzo = lienzoFalso(ancho, alto);
  const modelo = {
    pantalla: { x: 0, y: 0, ancho: 100, alto: 100 }, aproximado: true, nodos: 2,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [{
      tipo: "p.q.Lienzo", id: "id/lienzo", rect: { x: 0, y: 0, ancho: 100, alto: 100 },
      dibujo: { operaciones: [operacion] },
    }] },
  };
  vistaPrevia.pintarModelo(lienzo.canvas, modelo);
  const indice = lienzo.llamadas.findIndex((c) => c.nombre === "fillText");
  return indice < 0 ? null : estiloAntes(lienzo.llamadas, indice, "font");
};
const texto28 = { operacion: "texto", x1: 2, y1: 8, texto: "28", color: "#445566", tamano: 28 };
const fuente28 = fuenteDeDrawText(texto28, 100, 100);
if (!/^28px\b/.test(String(fuente28))) {
  mal("el pintor ignora el tamano que publica drawText: " + fuente28);
}
const fuente28Doble = fuenteDeDrawText(texto28, 200, 200);
if (!/^56px\b/.test(String(fuente28Doble))) {
  mal("el tamano publicado por drawText no se escala con la pantalla: " + fuente28Doble);
}
const fuenteAntigua = fuenteDeDrawText(
  { operacion: "texto", x1: 2, y1: 8, texto: "28", color: "#445566" }, 100, 100);
if (!/^12px\b/.test(String(fuenteAntigua))) {
  mal("una operación sin tamano dejó de usar el respaldo de 12px: " + fuenteAntigua);
}

// 6b-sexies-ter. Los recursos en línea que publica `apkc preview` se leen del propio JSON: píxeles
// `#rrggbbaa`, color del icono y densidad. Sin document (node) no se crea ningún canvas.
{
  if (lienzoRecursos.colorDePixel("#d27a00ff") !== "#d27a00" ||
      lienzoRecursos.colorDePixel("#80ff0000") !== "rgba(128, 255, 0, 0)" ||
      lienzoRecursos.colorDePixel("#zzzzzz") !== null) {
    mal("colorDePixel no lee el formato #rrggbbaa de los píxeles del modelo");
  }
  const icono = { ancho: 2, alto: 2, pixeles: ["#00000000", "#00000000", "#cd201fff", "#00000000"] };
  if (lienzoRecursos.colorDominante(icono) !== "#cd201f") {
    mal("colorDominante no ignora los píxeles transparentes del icono");
  }
  if (lienzoRecursos.colorDominante({ ancho: 1, alto: 1, pixeles: ["#00000000"] }) !== null) {
    mal("colorDominante inventa un color en un icono vacío");
  }
  const dpAlta = lienzoRecursos.medidaDp({ ancho: 48, alto: 48, densidad: 320 }, 160);
  const dpMdpi = lienzoRecursos.medidaDp({ ancho: 48, alto: 48 }, 160);
  if (!dpAlta || dpAlta.ancho !== 24 || dpAlta.alto !== 24 ||
      !dpMdpi || dpMdpi.ancho !== 48) {
    mal("medidaDp no aplica la densidad del recurso ni su respaldo");
  }
  if (typeof document === "undefined" && lienzoRecursos.imagenDePixeles(icono) !== null) {
    mal("imagenDePixeles crea un canvas fuera de la página");
  }
}

// 6b-ter-bis. El texto se mide con la fuente real: el tamaño se reduce para caber, no se comprime
// con el cuarto argumento de `fillText`, y el mínimo sale de la densidad del aparato.
{
  const medidor = {
    font: "",
    measureText(texto) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]);
      return { width: texto.length * px * 0.6, fontBoundingBoxAscent: px * 0.8,
        fontBoundingBoxDescent: px * 0.2 };
    },
  };
  const ancho = vistaPrevia.ajustarTexto(medidor, "ABCDE", 20, 60, 400, "Roboto", 1);
  if (!ancho.medido || ancho.px !== 20 || ancho.ancho !== 60 || ancho.recortado) {
    mal("el texto que cabe no mantiene su tamaño medido: " + JSON.stringify(ancho));
  }
  const estrecho = vistaPrevia.ajustarTexto(medidor, "ABCDE", 20, 48, 400, "Roboto", 1);
  if (estrecho.px !== 16 || estrecho.recortado) {
    mal("el texto no se reduce según la métrica: " + JSON.stringify(estrecho));
  }
  const piso = vistaPrevia.ajustarTexto(medidor, "ABCDE", 4, 1000, 400, "Roboto", 2);
  if (piso.px !== 6) {
    mal("el mínimo legible no sale de la densidad: " + JSON.stringify(piso));
  }
  const sinMedir = vistaPrevia.ajustarTexto({}, "ABCDE", 14, 10, 400, "Roboto", 1);
  if (sinMedir.medido || sinMedir.px !== 14) {
    mal("un contexto sin measureText dejó de pintar: " + JSON.stringify(sinMedir));
  }
  if (vistaPrevia.densidadLienzo() !== 1) mal("node no tiene densidad de aparato");
  const modeloTexto = {
    pantalla: { x: 0, y: 0, ancho: 100, alto: 100 }, aproximado: true, nodos: 2,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [
      { tipo: "TextView", id: "id/medido", texto: "ABCDE", tamTexto: "20sp",
        rect: { x: 0, y: 0, ancho: 100, alto: 24 } },
    ] },
  };
  const llamadasMedidas = [];
  const ctxMedidor = new Proxy(medidor, {
    get(destino, propiedad) {
      if (propiedad === "measureText") {
        return (texto) => {
          llamadasMedidas.push({ nombre: "measureText", args: [texto] });
          return destino.measureText(texto);
        };
      }
      if (propiedad in destino) return destino[propiedad];
      return (...args) => { llamadasMedidas.push({ nombre: String(propiedad), args }); };
    },
    set(destino, propiedad, valor) {
      destino[propiedad] = valor;
      llamadasMedidas.push({ tipo: "propiedad", nombre: String(propiedad), valor });
      return true;
    },
  });
  const lienzo = lienzoFalso(100, 100);
  lienzo.canvas.getContext = () => ctxMedidor;
  const pintado = vistaPrevia.pintarModelo(lienzo.canvas, modeloTexto);
  const letras = llamadasMedidas.find((c) => c.nombre === "fillText" && c.args[0] === "ABCDE");
  if (!pintado || !pintado.texto || pintado.texto.medidos !== 1 || !letras ||
      letras.args.length !== 3 || typeof letras.args[2] !== "number" ||
      !Number.isFinite(letras.args[2])) {
    mal("el pintor no usa la métrica real o vuelve a comprimir el texto: " +
      JSON.stringify({ texto: pintado && pintado.texto, letras }));
  }
}

// ART parte en líneas al sp declarado; la elipsis solo se aplica si el modelo la publica.
{
  const medidor = { font: "", measureText(texto) {
    const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]);
    return { width: texto.length * px * 0.6, fontBoundingBoxAscent: px * 0.8,
      fontBoundingBoxDescent: px * 0.2 };
  } };
  const lineas = vistaPrevia.partirTextoEnLineas(medidor, "PULSAR", 18, 48, 400, "Roboto", {});
  if (JSON.stringify(lineas.lineas.map((l) => l.texto)) !== JSON.stringify(["PULS", "AR"]) ||
      lineas.px !== 18 || !lineas.partido || lineas.recortado || lineas.elipsizado) {
    mal("el texto no se parte en líneas al sp declarado: " + JSON.stringify(lineas));
  }
  const una = vistaPrevia.partirTextoEnLineas(medidor, "PULSAR", 18, 48, 400, "Roboto",
    { singleLine: true });
  if (una.lineas.length !== 1 || !/[.]{3}$/.test(una.lineas[0].texto) ||
      !una.elipsizado || !una.recortado) {
    mal("singleLine no elipsiza cuando el modelo lo publica: " + JSON.stringify(una));
  }
  const seco = vistaPrevia.partirTextoEnLineas(medidor, "PULSAR", 18, 48, 400, "Roboto",
    { maxLines: 1 });
  if (seco.lineas.length !== 1 || seco.lineas[0].texto === "PULSAR" ||
      seco.elipsizado || !seco.recortado) {
    mal("maxLines=1 sin elipsis no recorta: " + JSON.stringify(seco));
  }
  const modeloPartido = {
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 2,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", texto: "PULSAR", alto: "wrap_content", singleLine: "true",
        tamTexto: "18sp", rect: { x: 0, y: 0, ancho: 48, alto: 27 } },
    ] },
  };
  const escalado = vistaPrevia.rectsEscalados(modeloPartido, 360, 640)[1];
  if (!escalado.creceAlto || escalado.opcionesTexto.singleLine !== true) {
    mal("rectsEscalados no reenvía lo que el modelo publica: " + JSON.stringify(escalado));
  }
}

// 6b-ter. el pintor usa los colores y la letra del tema del aparato, no los del editor: la
// pantalla se rellena de blanco, el botón de gris y el estilo Large se pinta a 22px.
{
  const { canvas, llamadas } = lienzoFalso(360, 640);
  vistaPrevia.pintarModelo(canvas, modeloPrevia, { ancho: 360, alto: 640 });
  const pantalla = llamadas.findLastIndex((c) => c.nombre === "fillRect" && c.args.join(",") === "0,0,360,640");
  if (pantalla < 0 || estiloAntes(llamadas, pantalla, "fillStyle") !== "#ffffff") {
    mal("el fondo de la pantalla no es el blanco del tema de la app: " +
      (pantalla < 0 ? "sin relleno" : estiloAntes(llamadas, pantalla, "fillStyle")));
  }
  const boton = llamadas.findIndex((c) => c.nombre === "roundRect");
  const rellenoBoton = llamadas.findIndex((c, i) => c.nombre === "fill" && i > boton);
  if (boton < 0 || rellenoBoton < 0 || estiloAntes(llamadas, rellenoBoton, "fillStyle") !== "#d6d7d7") {
    mal("el botón sin background no pinta el gris medido en ART");
  }
  const rotulo = llamadas.find((c) => c.nombre === "fillText" && c.args[0] === "Pulsos: 0");
  const fuente = rotulo ? estiloAntes(llamadas, llamadas.indexOf(rotulo), "font") : "";
  if (!/\b22px\b/.test(String(fuente)) || !/Roboto/.test(String(fuente))) {
    mal("el estilo Large no se pinta a 22px con fuente del sistema: " + fuente);
  }
  const pulsar = llamadas.find((c) => c.nombre === "fillText" && c.args[0] === "PULSAR");
  if (!pulsar) mal("el texto del botón no se pinta en mayúsculas como en textAllCaps");
}

// 6b-quater. el tema de la pantalla sale del modelo (no de otra app) y un nodo con texto pero
// `alto=0` no se pierde: los dos botones del cajón de Termux llegan así y antes no pintaban nada.
// Una vista con `visible:false` no debe taparlos con su fondo: `apkc preview` publica ese campo.
{
  const modelo = {
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 3,
    raiz: { tipo: "FrameLayout", fondo: "#000000",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
        { tipo: "Button", id: "id/teclado", texto: "Keyboard",
          rect: { x: 3, y: 0, ancho: 120, alto: 0 } },
        { tipo: "View", id: "id/oculto", visible: false, fondo: "#000000",
          rect: { x: 0, y: 0, ancho: 360, alto: 40 } },
      ] },
  };
  const tema = vistaPrevia.temaDelModelo(modelo);
  const respaldo = vistaPrevia.temaDelModelo({ raiz: { tipo: "FrameLayout" } });
  if (tema.fondo !== "#000000" || tema.texto !== "#ffffff" || respaldo.fondo !== "#ffffff") {
    mal("el tema no se deriva del fondo del modelo: " +
      JSON.stringify({ tema, respaldo }));
  }
  const temaEfectivo = vistaPrevia.temaEfectivo(modelo, { fondo: "#ffffff", texto: "#ffffff" });
  if (vistaPrevia.rectsEscalados(modelo, 197, 353, temaEfectivo)
    .some((r) => r.id === "id/oculto")) {
    mal("una vista con visible:false sigue entrando en el lienzo");
  }
  const { canvas, llamadas } = lienzoFalso(197, 353);
  const pintado = vistaPrevia.pintarModelo(canvas, modelo, { ancho: 197, alto: 353 });
  const tecla = llamadas.find((c) => c.nombre === "fillText" && c.args[0] === "KEYBOARD");
  if (!tecla || estiloAntes(llamadas, llamadas.indexOf(tecla), "fillStyle") !== "#ffffff") {
    mal("el texto de un nodo con alto=0 no se pinta con la tinta derivada del modelo");
  }
  if (!pintado || pintado.texto.nodos !== 1 || pintado.nodos !== 2) {
    mal("el resumen no cuenta el texto del nodo sin altura: " + JSON.stringify(pintado && pintado.texto));
  }
}

// 6b-quater-bis. guarda de la paleta de lista: se comprueba el ORIGEN del tema y los SIETE bloques
// de interfaz contra literales fijados aquí, nunca contra otra lectura del CSS. Sin la comprobación
// de origen la comparación sería tautológica: `temaEfectivo` podría dejar de leer las variables y la
// prueba seguiría verde. La pantalla pintada ya no toma esas variables: con un modelo sin color
// declara el blanco medido del aparato y el CSS solo gobierna divisor y acento de la lista.
{
  const fuenteVista = fs.readFileSync(path.join(__dirname, "vista-previa.js"), "utf8");
  if (!/colorDe\(["']--superficie["']/.test(fuenteVista) ||
      !/colorDe\(["']--texto["']/.test(fuenteVista)) {
    mal("temaEfectivo no lee --superficie y --texto con colorDe en vista-previa.js");
  }
  const fuenteTemas = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
  // Valores medidos en los siete bloques de interfaz; `--texto`, NO `--texto-fuerte`.
  const temasEsperados = [
    ["catppuccin", "#cdd6f4", "#181825"],
    ["rose-pine", "#e0def4", "#1f1d2e"],
    ["tokyo-night", "#c0caf5", "#16161e"],
    ["gruvbox", "#ebdbb2", "#1d2021"],
    ["taller", "#e8dfd1", "#29251f"],
    ["terminal", "#c7e6cd", "#121812"],
    ["azul-refinado", "#dbe7f2", "#1b2836"],
  ];
  const anteriorGet = globalThis.getComputedStyle;
  const anteriorDoc = globalThis.document;
  try {
    for (const [nombre, texto, superficie] of temasEsperados) {
      const bloque = new RegExp(':root\\[data-tema="' + nombre + '"\\]\\s*\\{([^}]*)\\}')
        .exec(fuenteTemas);
      if (!bloque) { mal("falta el bloque de tema " + nombre); continue; }
      const valor = (variable) => {
        const m = new RegExp(variable + ":\\s*(#[0-9a-fA-F]{6})").exec(bloque[1]);
        return m ? m[1].toLowerCase() : null;
      };
      if (valor("--texto") !== texto || valor("--superficie") !== superficie) {
        mal(nombre + ": los literales del tema no coinciden con style.css: " +
          JSON.stringify({ texto: valor("--texto"), superficie: valor("--superficie") }));
      }
      // Se entrega a `colorDe` por el camino del navegador: `getComputedStyle` sobre la raíz.
      // Cada valor se compara con SU literal, nunca con otra lectura del CSS.
      globalThis.getComputedStyle = () => ({
        getPropertyValue: (prop) => prop === "--texto" ? texto
          : prop === "--superficie" ? superficie : "",
      });
      globalThis.document = { documentElement: {} };
      const efectivo = vistaPrevia.temaEfectivo({ raiz: { tipo: "FrameLayout" } });
      if (efectivo.fondo !== "#ffffff" || efectivo.texto !== "#30323a" ||
          efectivo.acento !== texto || efectivo.divisor !== vistaPrevia.divisorDe(superficie)) {
        mal(nombre + ": temaEfectivo no separa la pantalla del tema del editor: " +
          JSON.stringify({ efectivo, texto, superficie }));
      }
    }
  } finally {
    globalThis.getComputedStyle = anteriorGet;
    globalThis.document = anteriorDoc;
  }
  if (!/--texto:\s*#cccccc/.test(fuenteTemas) ||
      !/--superficie:\s*#202020/.test(fuenteTemas)) {
    mal("style.css no fija #cccccc/#202020 como tema por defecto");
  }
  if (vistaPrevia.divisorDe("#333333") !== "#3f3f3f" ||
      vistaPrevia.divisorDe("#eeeeee") !== "#e2e2e2") {
    mal("divisorDe no aplica la regla medida ±12: " + vistaPrevia.divisorDe("#333333") +
      " / " + vistaPrevia.divisorDe("#eeeeee"));
  }
  if (vistaPrevia.colorParaPintar("#00333333", "#ffffff") !== "#333333" ||
      vistaPrevia.colorParaPintar("#00eeeeee", "#ffffff") !== "#eeeeee" ||
      vistaPrevia.colorParaPintar("#abc", "#ffffff") !== "#aabbcc" ||
      vistaPrevia.colorParaPintar("#123456", "#ffffff") !== "#123456" ||
      vistaPrevia.colorParaPintar("no", "#765432") !== "#765432") {
    mal("colorParaPintar no normaliza el alfa heredado, #RGB y el inválido");
  }
}

// 6b-quater-ter. regresión visual confirmada: Notas y Contador no declaran color y el pintor les
// daba el fondo oscuro del editor con tinta clara encima. Con cuatro modelos —dos sin color,
// Termux y Gestor con fondo propio— se exige el tema medido del aparato y la MISMA derivación con
// y sin el argumento opcional de tema en `rectsEscalados` y en `aparienciaDe`.
{
  const respaldoEditor = { fondo: "#202020", texto: "#cccccc" };
  const modeloTema = (paquete, fondo) => {
    const raiz = { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", texto: "Hola", rect: { x: 8, y: 8, ancho: 64, alto: 24 } },
    ] };
    if (fondo) raiz.fondo = fondo;
    return { paquete, pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, raiz };
  };
  const casos = [
    ["notas", modeloTema("com.hola.notas", null), "#ffffff", "#30323a"],
    ["contador", modeloTema("com.hola.contador", null), "#ffffff", "#30323a"],
    ["termux", modeloTema("com.termux", "#000000"), "#000000", "#ffffff"],
    ["gestor", modeloTema("com.martinmimigames.simplefileexplorer", "#2c2c2c"), "#2c2c2c", "#ffffff"],
  ];
  for (const [nombre, modelo, fondoEsperado, textoEsperado] of casos) {
    const efectivo = vistaPrevia.temaEfectivo(modelo, respaldoEditor);
    if (efectivo.fondo !== fondoEsperado || efectivo.texto !== textoEsperado) {
      mal(nombre + ": temaEfectivo no usa el tema del aparato sin color declarado: " +
        JSON.stringify(efectivo));
    }
    const sinTema = JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640));
    const conTema = JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640, efectivo));
    if (sinTema !== conTema) {
      mal(nombre + ": rectsEscalados diverge con y sin tema: " + JSON.stringify({
        sinTema: JSON.parse(sinTema)[0], conTema: JSON.parse(conTema)[0],
      }));
    }
    // `aparienciaDe` solo recibe el nodo: sin tema no puede saber el fondo que declaró la raíz,
    // así que la igualdad se exige solo en los modelos sin color, que son los que se rompían.
    // En los otros, el pintor entrega el tema efectivo a `rectsEscalados`, ya comprobado arriba.
    if (!modelo.raiz.fondo) {
      const apariencia = JSON.stringify(vistaPrevia.aparienciaDe(modelo.raiz.hijos[0]));
      const conApariencia = JSON.stringify(vistaPrevia.aparienciaDe(modelo.raiz.hijos[0], efectivo));
      if (apariencia !== conApariencia) {
        mal(nombre + ": aparienciaDe diverge con y sin tema: " + apariencia + " / " + conApariencia);
      }
    }
  }
  // El píxel de la PANTALLA se lee del segundo rectángulo que cubre el lienzo: el primero es el
  // respaldo del editor y el segundo el marco del aparato.
  const lienzoTema = lienzoFalso(360, 640);
  vistaPrevia.pintarModelo(lienzoTema.canvas, casos[1][1], { ancho: 360, alto: 640 });
  const marcos = lienzoTema.llamadas.map((llamada, indice) => ({ llamada, indice }))
    .filter(({ llamada }) => llamada.nombre === "fillRect" && llamada.args[0] === 0 &&
      llamada.args[1] === 0 && llamada.args[2] === 360 && llamada.args[3] === 640);
  const fondoPintado = marcos.length > 1
    ? estiloAntes(lienzoTema.llamadas, marcos[1].indice, "fillStyle") : null;
  if (fondoPintado !== "#ffffff") {
    mal("la pantalla de Contador no se pinta con el blanco del aparato: " +
      JSON.stringify({ fondoPintado, marcos: marcos.length }));
  }
  console.log("tema del aparato (modelo sin color): " + JSON.stringify({
    notas: vistaPrevia.temaEfectivo(casos[0][1], respaldoEditor),
    contador: vistaPrevia.temaEfectivo(casos[1][1], respaldoEditor),
    rectsIguales: casos.every(([nombre, modelo]) => nombre.length > 0 &&
      JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640)) ===
      JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640,
        vistaPrevia.temaEfectivo(modelo, respaldoEditor)))),
    fondoPintado,
  }));
}

// 6b-quater-quater. #00rrggbb es el color heredado del tema: los seis dígitos son el fondo real y
// el contraste tiene que derivarse de ELLOS, no del blanco por defecto. Se comprueba por la API
// pública `temaDelModelo(modelo)` (sin segundo argumento) y por `temaEfectivo` con respaldo oscuro.
{
  const respaldoEditor = { fondo: "#202020", texto: "#cccccc" };
  const modeloDeFondo = (fondo) => ({
    pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, raiz: { tipo: "LinearLayout", fondo,
      rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
        { tipo: "TextView", texto: "Hola", rect: { x: 8, y: 8, ancho: 64, alto: 24 } },
      ] },
  });
  // `colorParaPintar` sigue cayendo al tema con alfa distinto de 00/ff (contrato anterior), así
  // que en #eeeeeeee solo se exige el CONTRASTE derivado; en #00000000, alfa heredado, el fondo
  // efectivo también es el RGB normalizado.
  const casosARGB = [
    ["negro heredado", modeloDeFondo("#00000000"), "#000000", "#ffffff", "#000000", "#ffffff"],
    ["claro heredado", modeloDeFondo("#eeeeeeee"), "#eeeeee", "#30323a", "#ffffff", "#30323a"],
  ];
  for (const [nombre, modelo, fondoEsperado, textoEsperado, fondoEfectivo, textoEfectivo]
       of casosARGB) {
    const derivado = vistaPrevia.temaDelModelo(modelo);
    const efectivo = vistaPrevia.temaEfectivo(modelo, respaldoEditor);
    if (derivado.fondo !== fondoEsperado || derivado.texto !== textoEsperado ||
        efectivo.fondo !== fondoEfectivo || efectivo.texto !== textoEfectivo) {
      mal(nombre + ": el alfa heredado rompe el contraste derivado: " +
        JSON.stringify({ derivado, efectivo }));
    }
    if (JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640)) !==
        JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640, efectivo))) {
      mal(nombre + ": rectsEscalados diverge con y sin tema efectivo");
    }
  }
  const sinColor = vistaPrevia.temaDelModelo({ raiz: { tipo: "FrameLayout" } });
  if (sinColor.fondo !== "#ffffff" || sinColor.texto !== "#30323a") {
    mal("temaDelModelo sin segundo argumento cambió con la normalización ARGB: " +
      JSON.stringify(sinColor));
  }
  console.log("contraste con alfa heredado: " + JSON.stringify({
    negro: vistaPrevia.temaDelModelo(casosARGB[0][1]),
    claro: vistaPrevia.temaDelModelo(casosARGB[1][1]),
    sinColor,
    rectsIguales: casosARGB.every(([, modelo]) =>
      JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640)) ===
      JSON.stringify(vistaPrevia.rectsEscalados(modelo, 360, 640,
        vistaPrevia.temaEfectivo(modelo, respaldoEditor)))),
  }));
}

// 6b-ter-bis. las plantillas `chatbt` y `tareas` también declaran `android:hint` sobre un EditText
// sin fondo: cada una ha de pintar UN subrayado, no dos, y su pista no puede confundirse con texto.
for (const [nombre, id, pista] of [
  ["chatbt", "id/entrada", "Mensaje para el equipo"],
  ["tareas", "id/nueva", "Nueva tarea"],
]) {
  const modelo = {
    pantalla: { x: 0, y: 0, ancho: 100, alto: 100 }, aproximado: true, nodos: 2,
    raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [
      { tipo: "EditText", id, idRef: "0x7f010002", pista, texto: "",
        rect: { x: 0, y: 48, ancho: 100, alto: 24 } },
    ] },
  };
  if (vistaPrevia.textoDeNodo(modelo.raiz.hijos[0]) !== "") {
    mal(nombre + ": textoDeNodo confunde la pista con el texto del EditText");
  }
  const lienzo = lienzoFalso(100, 100);
  vistaPrevia.pintarModelo(lienzo.canvas, modelo, { ancho: 100, alto: 100 });
  const trazos = lienzo.llamadas.filter((c) => c.nombre === "moveTo" && c.args.join(",") === "0,71.5");
  if (trazos.length !== 1) mal(nombre + ": el EditText pinta " + trazos.length + " subrayados");
  const pistas = lienzo.llamadas.filter((c) => c.nombre === "fillText" && c.args[0] === pista);
  if (pistas.length !== 1) mal(nombre + ": la pista se pinta " + pistas.length + " veces");
}

// 6b-quater. el estado vacío y la línea del emulador son uno solo: el panel (`previa-panel.js`) los
// importa de aquí, así que las dos superficies —la vista dividida y Pantalla— dicen lo mismo del
// mismo modelo y ninguna llama «vista previa» al canvas que ejecuta la app.
if (!/emulador/.test(vistaPrevia.MENSAJE_SIN_MODELO) || /vista previa/i.test(vistaPrevia.MENSAJE_SIN_MODELO)) {
  mal("MENSAJE_SIN_MODELO no habla del emulador: " + vistaPrevia.MENSAJE_SIN_MODELO);
}
const textoEmulador = vistaPrevia.textoDelModelo(modeloPrevia);
if (!/^Emulador/.test(textoEmulador) || !/3 nodos/.test(textoEmulador) || !/360×640 dp/.test(textoEmulador)) {
  mal("textoDelModelo no describe el modelo: " + textoEmulador);
}
if (!/^Emulador de /.test(vistaPrevia.textoDelModelo({ ...modeloPrevia, aproximado: false }))) {
  mal("textoDelModelo sigue diciendo «aproximado» con aproximado: false");
}
if (!/^Emulador aproximado de el layout/.test(vistaPrevia.textoDelModelo({ pantalla: {}, raiz: {} }))) {
  mal("textoDelModelo no cae a «el layout» y a la pantalla por defecto: " +
    vistaPrevia.textoDelModelo({ pantalla: {}, raiz: {} }));
}
// F0 (Compose). Un layout que empieza por `compose:` se clasifica por su sufijo: la línea del
// emulador dice «de Compose …» y nunca inventa un `res/A1.xml`. El caso negativo exige que un
// layout de recursos cualquiera siga diciendo exactamente lo que decía antes.
const textoCompose = vistaPrevia.textoDelModelo({ ...modeloPrevia, layout: "compose:org/fdroid/MainActivity" });
if (!/^Emulador aproximado de Compose/.test(textoCompose) ||
    !/^Emulador aproximado de Compose org\/fdroid\/MainActivity: 3 nodos en una pantalla de 360×640 dp\.$/.test(textoCompose) ||
    /res\/A1\.xml/.test(textoCompose)) {
  mal("textoDelModelo no clasifica el layout de Compose: " + textoCompose);
}
const textoRecurso = vistaPrevia.textoDelModelo({ ...modeloPrevia, layout: "res/A1.xml" });
if (!/^Emulador aproximado de res\/A1\.xml/.test(textoRecurso)) {
  mal("textoDelModelo reescribió un layout de recursos: " + textoRecurso);
}
// La línea visible del emulador ya no cuenta el modelo: el párrafo `role=status` está fuera del
// flujo (`.previa-estado-oculto`, solo para `aria-live`) y el detalle se enseña en la capa
// flotante de registro y consola y en el `title` del canvas. Así ningún modelo puede cambiar la
// altura del dibujo. `textoDelModelo` sigue siendo la fuente única de ese detalle.
const fuenteEstilo = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
// §338: el campo del emulador usa el tema del aparato también al enfocarse. Los cuatro literales
// que comprueba CDP en `prueba-pestana.js` se aseveran aquí en origen, porque el bloque CDP
// solo corre con el equipo frío y autorización; esto basta para detectar una regresión de CSS.
const bloqueCampo = /\.previa-campo-texto\s*\{([^}]*)\}/.exec(fuenteEstilo);
if (!bloqueCampo || !/background:\s*#ffffff/.test(bloqueCampo[1]) ||
    !/color:\s*#30323a/.test(bloqueCampo[1]) ||
    !/caret-color:\s*#30323a/.test(bloqueCampo[1]) ||
    !/border:\s*0/.test(bloqueCampo[1]) || !/border-color:\s*transparent/.test(bloqueCampo[1]) ||
    !/appearance:\s*none/.test(bloqueCampo[1]) ||
    !/min-width:\s*0/.test(bloqueCampo[1]) || !/min-height:\s*0/.test(bloqueCampo[1]) ||
    /color-mix|--superficie2|--texto-fuerte|--acento/.test(bloqueCampo[1])) {
  mal("style.css no da al EditText el tema del aparato en reposo");
}
if (!/\.previa-campo-texto:focus\s*\{[^}]*border:\s*0[^}]*border-color:\s*transparent/.test(fuenteEstilo)) {
  mal("style.css devuelve el color del editor al EditText al enfocarlo");
}
if (!/\.previa-campo-texto/.test(fuenteEstilo) ||
    /\.previa-campo-texto\s*\{[^}]*#e7e7e7/.test(fuenteEstilo)) {
  mal("style.css reintroduce el color del editor en el EditText");
}
const fuentePruebaPestana = fs.readFileSync(path.join(__dirname, "prueba-pestana.js"), "utf8");
// La normalización vive en una plantilla literal que el CDP evalúa dentro de la página: la barra
// tiene que ir doble en el fichero (`/\\s/g`) para que el script evaluado reciba `/\s/g`. Con una
// sola barra la plantilla la convierte en `/s/g` y se quitan las eses del color, no los espacios.
if (!/\.replace\(\/\\\\s\/g,\s*""\)/.test(fuentePruebaPestana) ||
    !["rgb(255,255,255)", "rgb(48,50,58)", "rgba(0,0,0,0)"].every(
      (color) => fuentePruebaPestana.includes(color))) {
  mal("prueba-pestana.js no normaliza los estilos computados del EditText");
}
if (!/\.previa-estado-oculto\s*\{[^}]*position:\s*absolute/.test(fuenteEstilo)) {
  mal("style.css no saca del flujo la línea de estado del emulador (.previa-estado-oculto)");
}
for (const id of ["previa-render-estado", "vista-previa-estado"]) {
  const etiqueta = new RegExp(`<p id="${id}"[^>]*class="([^"]*)"`).exec(html);
  if (!etiqueta || !/previa-estado-oculto/.test(etiqueta[1])) {
    mal(`la línea de estado del emulador ${id} no está fuera del flujo (previa-estado-oculto)`);
  }
}
// El selector acotado se conserva en el único commit fijado del Emulador.
const metodosDexOriginal = path.join(__dirname, "apkc-emulador", "laboratorio", "metodos-dex.mjs");
if (fs.existsSync(metodosDexOriginal) &&
    !fs.readFileSync(metodosDexOriginal).equals(fs.readFileSync(path.join(__dirname, "metodos-dex.mjs")))) {
  mal("metodos-dex.mjs diverge de la fuente recuperada de Emulator");
}
const fuentePreviaEstado = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
// F0 (Compose). `layoutDelModelo` es interna del panel, así que se falsifica en origen: devuelve el
// valor crudo del modelo y no puede reescribir un `compose:` a `res/A1.xml`.
const bloqueLayout = /function layoutDelModelo\(\)\s*\{([\s\S]*?)\n  \}/.exec(fuentePreviaEstado);
if (!bloqueLayout ||
    !/return modelo && typeof modelo\.layout === "string" \? modelo\.layout : ""/.test(bloqueLayout[1]) ||
    /A1\.xml|compose:/.test(bloqueLayout[1])) {
  mal("layoutDelModelo no devuelve el layout crudo (reescritura a res/A1.xml o parecida)");
}
// §340: la geometría y sus constantes viven en `paneles.js`; el test de bordes mira allí.
const fuentePaneles = fs.readFileSync(path.join(__dirname, "paneles.js"), "utf8");
for (const id of ["previa-detalle-modelo", "vista-lado-detalle"]) {
  if (!fuentePreviaEstado.includes(id)) {
    mal(`previa-panel.js no escribe el detalle del modelo en la capa flotante (${id})`);
  }
}
// La consola de Pantalla es una capa desprendida: los tres modos son `fixed` (no reparten) y su
// modo, borde y posición se recuerdan en localStorage.
if (!/\[data-modo="libre"\][\s\S]{0,400}position:\s*fixed/.test(fuenteEstilo)) {
  mal("style.css no desprende la consola de Pantalla (data-modo=libre con position: fixed)");
}
for (const clave of ["apkc-studio/previa-lado-modo", "apkc-studio/previa-lado-borde",
  "apkc-studio/previa-lado-x", "apkc-studio/previa-lado-y"]) {
  if (!fuentePreviaEstado.includes(clave)) {
    mal(`previa-panel.js no persiste la consola flotante (${clave})`);
  }
}
// La cabecera de las dos capas no intercepta el clic: solo el asa y los botones lo reciben, así el
// puntero llega al canvas que hay debajo (el botón del contador cae en esa franja).
const cabecerasCss = [...fuenteEstilo.matchAll(/\.previa-inspector-cab\s*\{([^}]*)\}/g)].map((m) => m[1]);
if (!cabecerasCss.some((c) => /pointer-events:\s*none/.test(c))) {
  mal("style.css no deja pasar el clic por la cabecera de la consola (pointer-events: none)");
}
if (!/\.previa-inspector-cab\s+button[^{]*\{[^}]*pointer-events:\s*auto/.test(fuenteEstilo)) {
  mal("style.css no reactiva el puntero en los botones de la cabecera de la consola");
}
if (!/\.previa-inspector-asidero[^{]*\{[^}]*pointer-events:\s*auto/.test(fuenteEstilo) ||
    !/\.previa-inspector-asidero\s*\{[^}]*cursor:\s*move/.test(fuenteEstilo)) {
  mal("style.css no da un asa de arrastre pequeña a la consola (pointer-events: auto, cursor: move)");
}
// El registro del panel es la misma capa desprendida que la consola de Pantalla: los tres modos son
// `fixed`, así que ninguno reparte ni un píxel del canvas.
if (!/\.previa-inspector\[data-modo="libre"\][\s\S]{0,400}?position:\s*fixed/.test(fuenteEstilo)) {
  mal("style.css no desprende el registro del panel (data-modo=libre con position: fixed)");
}
// Pantalla completa: la clase tiene que fijar las dos superficies con el id en el selector, porque
// `#previa-render { position: relative }` (1,0,0) gana a una clase suelta y el botón no hacía nada.
for (const id of ["#previa-render", "#vista-cuerpo"]) {
  if (!new RegExp(id + "\\.pantalla-completa[\\s\\S]{0,240}?position:\\s*fixed").test(fuenteEstilo)) {
    mal(`style.css no lleva a pantalla completa ${id} (position: fixed con el id en el selector)`);
  }
}
if (!/superficie === "panel" \? el\("previa-render"\) : el\("vista-cuerpo"\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no aplica la pantalla completa al contenedor de cada superficie");
}

// Modo teléfono: entrada explícita, barra mínima de salida y acción, fallback por clase y teclado
// virtual. Estas aseveraciones son estáticas; la comparación visual en móvil real queda para Fase G.
for (const [id, que] of [
  ["modo-telefono", "el botón de entrada al modo teléfono"],
  ["telefono-barra", "la barra mínima del modo teléfono"],
  ["telefono-salir", "el botón de salida del modo teléfono"],
  ["telefono-accion", "el botón de acción del modo teléfono"],
]) {
  if (!new RegExp(`id="${id}"`).test(html)) mal(`index.html no lleva ${que} (id="${id}")`);
}
if (!/name="viewport"[^>]*viewport-fit=cover[^>]*interactive-widget=resizes-content/.test(html)) {
  mal("index.html no pone viewport-fit=cover e interactive-widget=resizes-content en el viewport");
}
for (const [id, que] of [["telefono-salir", "salida"], ["telefono-accion", "acción"], ["modo-telefono", "entrada"]]) {
  if (!new RegExp(`id="${id}"[^>]*[\\s\\S]{0,220}?aria-label="`).test(html)) {
    mal(`index.html no da aria-label al botón de ${que} del modo teléfono (${id})`);
  }
}
if (!/modo-telefono/.test(fuentePreviaEstado) || !/visualViewport/.test(fuentePreviaEstado) ||
    !/requestFullscreen/.test(fuentePreviaEstado) || !/fullscreenchange/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no implementa el modo teléfono con Fullscreen API, fallback por clase y visualViewport");
}
if (!/dvh/.test(fuenteEstilo) || !/dvw/.test(fuenteEstilo)) {
  mal("style.css no usa unidades dvh/dvw en el modo teléfono");
}
if (!/env\(safe-area-inset-/.test(fuenteEstilo)) {
  mal("style.css no usa env(safe-area-inset-*) para notch y barras del sistema");
}
if (!/min-width:\s*44px/.test(fuenteEstilo) || !/min-height:\s*44px/.test(fuenteEstilo)) {
  mal("style.css no garantiza controles táctiles de 44×44 px en el modo teléfono");
}
if (!/:fullscreen/.test(fuenteEstilo) || !/\.modo-telefono/.test(fuenteEstilo)) {
  mal("style.css no tiene estilos :fullscreen y .modo-telefono para el modo teléfono");
}
if (!/name="viewport"[^>]*width=device-width/.test(html)) {
  mal("index.html perdió width=device-width en el viewport");
}
// Los tres hallazgos corregidos también son contrato estático: sin recorte en html/body (para
// que `scroll-padding-bottom` siga sirviendo), con guardia de campo en `fullscreenchange` y con
// foco restaurado al botón de entrada al salir (WCAG 2.4.3/2.4.7).
const bloqueRaizTelefono = /html\.modo-telefono\s*\{([^}]*)\}/.exec(fuenteEstilo);
const bloqueCuerpoTelefono = /html\.modo-telefono body\s*\{([^}]*)\}/.exec(fuenteEstilo);
if (!bloqueRaizTelefono || !/scroll-padding-bottom/.test(bloqueRaizTelefono[1])) {
  mal("style.css perdió scroll-padding-bottom en html.modo-telefono");
}
if (!bloqueCuerpoTelefono || /overflow/.test(bloqueCuerpoTelefono[1])) {
  mal("style.css recorta el body del modo teléfono (overflow: clip/overflow-x: hidden)");
}
if (/html\.modo-telefono[^{}]*\{[^}]*overflow-x:\s*hidden/.test(fuenteEstilo)) {
  mal("style.css fuerza overflow-x: hidden en el modo teléfono");
}
if (!/fullscreenchange[\s\S]{0,600}?document\.activeElement\?\.tagName/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no protege fullscreenchange cuando el foco está en un campo de texto");
}
if (!/telefono\.foco\s*=/.test(fuentePreviaEstado) ||
    !/document\.documentElement\.contains\(objetivo\)/.test(fuentePreviaEstado) ||
    !/objetivo\.focus\(\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no guarda ni restaura el foco al salir del modo teléfono");
}
// Las dos superficies comparten el motor de capa desprendida, y el arrastre empieza en el asa: la
// cabecera entera ya no mueve nada.
for (const superficie of ["panel", "vista"]) {
  if (!fuentePreviaEstado.includes(`conectarFlotante("${superficie}")`)) {
    mal(`previa-panel.js no conecta la capa desprendida de ${superficie}`);
  }
}
if (!/asa\.addEventListener\("pointerdown"/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no arrastra la capa desde su asa");
}
if (/cabecera\.addEventListener\("pointerdown"/.test(fuentePreviaEstado)) {
  mal("previa-panel.js vuelve a arrastrar la capa desde la cabecera entera");
}
// §311: la marca de duplicado viaja con la secuencia de la consola de la app, no con la posición
// de pintado. Las cuatro aseveraciones CDP y la regla estrecha se comprueban aquí en origen; el
// hit-test real queda para CDP, que no corre mientras el equipo no cumpla el umbral frío.
if (!/MARCA-FIDELIDAD-311/.test(fuentePreviaEstado) ||
    !/dataset\.fidelidad\s*=\s*MARCA_FIDELIDAD_311/.test(fuentePreviaEstado) ||
    !/numeroSecuencia === 1/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no liga la marca de fidelidad a la secuencia 1 de la consola");
}
if (!/@media \(max-width: 760px\)/.test(fuenteEstilo) ||
    !/\.tirador-previa \{ display: none; \}/.test(fuenteEstilo)) {
  mal("style.css no oculta los tiradores por debajo de 760 px");
}
const fuenteNavegador = fs.readFileSync(path.join(__dirname, "prueba-navegador.js"), "utf8");
for (const clave of ["fidelidadDuplicado", "fidelidadTeclado", "sondaEstrecha", "lienzoInicial"]) {
  if (!fuenteNavegador.includes(clave)) {
    mal(`prueba-navegador.js no cubre la aseveración de fidelidad ${clave}`);
  }
}
for (const clave of ["apkc-studio/previa-inspector-modo", "apkc-studio/previa-inspector-borde",
  "apkc-studio/previa-inspector-x", "apkc-studio/previa-inspector-y",
  "apkc-studio/previa-inspector-ancho", "apkc-studio/previa-inspector-alto"]) {
  if (!fuentePreviaEstado.includes(clave)) {
    mal(`previa-panel.js no persiste el registro desprendido del panel (${clave})`);
  }
}
// Los cuatro botones de acoplamiento y el de soltar son contrato en las dos capas; los tiradores del
// panel son nuevos y no sustituyen a los ocho que ya tenía la vista Pantalla.
for (const prefijo of ["previa-inspector", "vista-lado"]) {
  for (const sufijo of ["acoplar-izquierda", "acoplar-derecha", "acoplar-arriba", "acoplar-abajo", "soltar"]) {
    const id = prefijo + "-" + sufijo;
    if (!new RegExp(`id="${id}"`).test(html)) mal(`falta en index.html el control acoplable ${id}`);
    if (!fuentePreviaEstado.includes(`f.ids.${sufijo.replace(/-([a-z])/g, (_, c) => c.toUpperCase())}`) &&
        !fuentePreviaEstado.includes(`f.ids[borde]`)) {
      mal(`previa-panel.js no conecta el control acoplable ${id}`);
    }
  }
}
if (!/export const BORDES = \["izquierda", "derecha", "arriba", "abajo"\]/.test(fuentePaneles)) {
  mal("paneles.js no ofrece los cuatro bordes de acoplamiento");
}

// §341: la consola nace pequeña (340 × 240) y el tirador norte/oeste dejan quieta la arista de
// enfrente. La medición 1:1 con `getBoundingClientRect` es CDP y queda en verificación; aquí se
// falsan las causas en el fuente y en el CSS, que sí se pueden comprobar sin navegador.
if (/Math\.min\(560, ventana\(\)\.alto/.test(fuentePreviaEstado)) {
  mal("altoLibreFlotante sigue cayendo al respaldo grande de 560 px");
}
if (!/function altoLibreFlotante\(nombre\)[\s\S]{0,220}return LADO_ALTO_MINIMO;/.test(fuentePreviaEstado)) {
  mal("altoLibreFlotante no usa el mínimo de 240 px como preferencia ausente");
}
if (!/function cajaFlotante\(nombre\)[\s\S]{0,900}arriba: Number\.isFinite\(estado\.y\)/.test(fuentePreviaEstado)) {
  mal("cajaFlotante no entrega el `arriba` real del estado al tirador");
}
if (!/function cajaFlotante\(nombre\)[\s\S]{0,1100}izquierda: Number\.isFinite\(estado\.x\)/.test(fuentePreviaEstado)) {
  mal("cajaFlotante no entrega la `izquierda` real del estado al tirador oeste");
}
if (!/function fijarFlotante\(nombre, caja, altura\)[\s\S]{0,700}estado\.y = caja\.arriba/.test(fuentePreviaEstado) ||
    !/function fijarFlotante\(nombre, caja, altura\)[\s\S]{0,700}estado\.x = caja\.izquierda/.test(fuentePreviaEstado)) {
  mal("fijarFlotante no guarda arriba/x, así que la arista de enfrente se desplaza");
}
if (/\.previa-inspector \{[^}]*height: 46%/.test(fuenteEstilo)) {
  mal("style.css sigue dando a .previa-inspector una altura base del 46 %");
}
if (/\.marco-vista-lado,\s*\.marco-vista-lado\[data-alto="propio"\] \{[^}]*bottom: 0;/.test(fuenteEstilo)) {
  mal("style.css sigue estirando .marco-vista-lado de arriba abajo");
}

// §342: el registro genérico tiene los cinco módulos y las dos consolas son instancias de uno solo.
for (const id of ["explorador", "editor", "previa", "consola-telefono", "compilacion"]) {
  const m = paneles.MODULOS[id];
  if (!m || !m.titulo || !m.raiz || !m.min || !Number.isFinite(m.anchoPref) || !Number.isFinite(m.altoPref)) {
    mal(`MODULOS no describe el módulo ${id}: ${JSON.stringify(m)}`);
  }
}
if (!/const FLOTANTES = \{[\s\S]{0,240}instanciaModulo\("consola-telefono", "panel"/.test(fuentePreviaEstado) ||
    !/instanciaModulo\("consola-telefono", "vista"/.test(fuentePreviaEstado)) {
  mal("las dos consolas no son instancias del mismo módulo del registro");
}
let moduloDesconocidoRechazado = false;
try { paneles.instanciaModulo("no-existe", "x"); } catch (e) { moduloDesconocidoRechazado = true; }
if (!moduloDesconocidoRechazado) mal("instanciaModulo acepta un tipo que no está en el registro");
const instanciaPanel = paneles.instanciaModulo("consola-telefono", "panel");
if (instanciaPanel.anchoPref !== 340 || instanciaPanel.altoPref !== 240 || instanciaPanel.estado.id !== "consola-telefono/panel") {
  mal("instanciaModulo no hereda la geometría pequeña del registro: " + JSON.stringify(instanciaPanel));
}
if (/from "\.\/previa-panel\.js"/.test(fuentePaneles)) {
  mal("paneles.js importa de previa-panel.js: hay importación inversa");
}
// La regla del :not() anterior tiene especificidad (0,3,0): el tirador ha de repetir su clase para
// alcanzarla, o el navegador aplica `none` y los ocho tiradores no reciben el puntero (ni flotando
// ni acoplado). La aserción fija esa especificidad, no solo la presencia de `pointer-events: auto`.
if (!/\.previa-inspector > \.tirador-previa\.tirador-previa \{ pointer-events: auto; \}/.test(fuenteEstilo)) {
  mal("style.css no da a los tiradores del panel bastante especificidad para recibir el puntero");
}
for (const eje of ["oeste", "este", "norte", "sur", "noroeste", "noreste", "suroeste", "sureste"]) {
  const id = "previa-inspector-tirador-" + eje;
  if (!new RegExp(`id="${id}"`).test(html)) mal(`falta en index.html el tirador ${id}`);
}
if (!/montarTiradoresFlotantes\("panel"\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no monta los tiradores de la capa flotante del panel");
}
// Un gesto de la consola no reescala el lienzo. El `ResizeObserver` de la fila se despierta con el
// cambio de la capa, así que el ajuste se salta mientras dura el gesto y `ajustarCanvas` es
// idempotente para la misma caja y el mismo par de dp. El ajuste por ventana o por preset sigue
// pasando porque cambia la caja o el par de dp. La geometría se verifica con navegador; esto fija
// el mecanismo.
if (!/medidasCanvasAplicadas/.test(fuentePreviaEstado) ||
    !/if \(!apagado && !pausaCanvas\) ajustarPantallas\(\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no protege el lienzo del aviso de tamaño que provoca la capa flotante");
}
if (!/function aplicarModoFlotantePorModo[\s\S]{0,600}?pausarAjusteCanvas\(\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no pausa el ajuste del lienzo al acoplar o cambiar de modo la consola");
}
const pausasCanvas = (fuentePreviaEstado.match(/pausarAjusteCanvas\(\)/g) || []).length;
if (pausasCanvas < 6) {
  mal("previa-panel.js no pausa el ajuste del lienzo en todos los gestos de la consola: " + pausasCanvas);
}

// 6c. el texto de un nodo pintado es el dinámico si existe: el rect que va al canvas no puede
//     quedarse con el texto del layout cuando la app ya escribió otro.
const conDinamico = vistaPrevia.rectsEscalados({ pantalla: { ancho: 100, alto: 100 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 100, alto: 100 },
    hijos: [{ tipo: "TextView", texto: "Pulsos: 0", textoDinamico: "Pulsos: 1",
      rect: { x: 0, y: 0, ancho: 88, alto: 24 } }] } }, 100, 100);
if (conDinamico.length !== 2 || conDinamico[1].texto !== "Pulsos: 1") {
  mal("rectsEscalados no usa textoDinamico: " + JSON.stringify(conDinamico.map((r) => r.texto)));
}

// 6c-ter. la pista del EditText viaja aparte del texto: `apkc preview` publica `pista` con `texto`
// vacío, el rect la propaga y el pintor la dibuja con contraste sobre el fondo del campo, a plena
// opacidad, con un subrayado inferior de 1dp. Nunca se convierte en `texto` y el clip recorta.
{
  const nodo = { tipo: "EditText", id: "id/editor", idRef: "0x7f010002", pista: "Escribe una nota",
    texto: "", rect: { x: 0, y: 48, ancho: 100, alto: 24 } };
  const modelo = { pantalla: { x: 0, y: 0, ancho: 100, alto: 100 }, aproximado: true, nodos: 2,
    // El fondo blanco del aparato va declarado: sin él el respaldo sería el del editor (§ cambio 3).
    raiz: { tipo: "LinearLayout", fondo: "#ffffff",
      rect: { x: 0, y: 0, ancho: 100, alto: 100 }, hijos: [nodo] } };
  const rects = vistaPrevia.rectsEscalados(modelo, 100, 100);
  if (rects.length !== 2 || rects[1].pista !== "Escribe una nota" || rects[1].texto !== "") {
    mal("rectsEscalados no propaga la pista sin mezclarla con el texto: " +
      JSON.stringify(rects.map((r) => [r.texto, r.pista])));
  }
  if (vistaPrevia.textoDeNodo(nodo) !== "") mal("textoDeNodo confunde la pista con el texto");
  const { canvas, llamadas } = lienzoFalso(100, 100);
  vistaPrevia.pintarModelo(canvas, modelo, { ancho: 100, alto: 100 });
  const pista = llamadas.findIndex((c) => c.nombre === "fillText" && c.args[0] === "Escribe una nota");
  if (pista < 0) mal("el pintor no dibuja la pista del EditText vacío");
  else {
    const y = llamadas[pista].args[2];
    if (!(y >= 48 && y <= 72)) mal("la pista no se pinta en la fila del EditText: y=" + y);
    // El pintor ya no toca `globalAlpha`: la pista se lee por el color de contraste, no por
    // un alfa que sobre el blanco la dejaba casi invisible.
    const alfa = estiloAntes(llamadas, pista, "globalAlpha");
    if (alfa !== null) mal("la pista no se pinta a plena opacidad: " + alfa);
    const colorPista = estiloAntes(llamadas, pista, "fillStyle");
    if (colorPista !== "#30323a") mal("la pista no se pinta con contraste sobre el campo: " + colorPista);
  }
  const relleno = llamadas.findIndex((c, i) => c.nombre === "fillRect" &&
    c.args.join(",") === "0,48,100,24" && estiloAntes(llamadas, i, "fillStyle") === "#ffffff");
  if (relleno < 0) mal("el EditText sin fondo no pinta el blanco del tema");
  if (llamadas.some((c) => c.nombre === "roundRect")) mal("el EditText pinta el gris del botón");
  const subrayado = llamadas.findIndex((c) => c.nombre === "moveTo" && c.args.join(",") === "0,71.5");
  if (subrayado < 0) mal("el EditText no pinta el subrayado inferior de 1dp");
  else {
    if (estiloAntes(llamadas, subrayado, "strokeStyle") !== "#30323a") {
      mal("el subrayado no usa el color de texto del tema: " + estiloAntes(llamadas, subrayado, "strokeStyle"));
    }
    if (estiloAntes(llamadas, subrayado, "lineWidth") !== 1) {
      mal("el subrayado no mide 1dp escalada: " + estiloAntes(llamadas, subrayado, "lineWidth"));
    }
  }
  if (llamadas.filter((c) => c.nombre === "clip").length < 2) {
    mal("el clip del marco ya no recorta los nodos");
  }
}

// 6c-bis. la entrada de texto del emulador: los tipos que admiten teclado son los mismos que
//         `admiteTecleo` del intérprete, el toque elige el EditText más profundo y el texto tecleado
//         viaja en el guion como `--escribir id/texto`, sin tocar el XML del editor.
const modeloTexto = {
  pantalla: { x: 0, y: 0, ancho: 100, alto: 100 },
  raiz: {
    tipo: "FrameLayout", idRef: "0x7f010009", texto: "orientation",
    rect: { x: 0, y: 0, ancho: 100, alto: 100 },
    hijos: [
      { tipo: "TextView", id: "id/etiqueta", idRef: "0x7f010000", texto: "Nombre",
        rect: { x: 0, y: 0, ancho: 100, alto: 10 } },
      // el caso medido: otro nodo NO editable con el MISMO idRef y un `textoDinamico` prestado
      { tipo: "LinearLayout", id: "id/contenedor", idRef: "0x7f010001",
        texto: "orientation", textoDinamico: "orientation",
        rect: { x: 0, y: 10, ancho: 100, alto: 20 } },
      { tipo: "EditText", id: "id/nombre", idRef: "0x7f010001", texto: "",
        rect: { x: 0, y: 10, ancho: 100, alto: 20 } },
      { tipo: "TextInputEditText", id: "id/apellido", idRef: "0x7f010002", texto: "",
        rect: { x: 0, y: 30, ancho: 100, alto: 20 } },
    ],
  },
};
for (const tipo of ["EditText", "AutoCompleteTextView", "MultiAutoCompleteTextView", "TextInputEditText"]) {
  if (!previaPanel.esEditableTexto(tipo)) mal("esEditableTexto rechaza " + tipo);
}
for (const tipo of ["TextView", "Button", "CheckBox", "", null]) {
  if (previaPanel.esEditableTexto(tipo)) mal("esEditableTexto acepta " + tipo);
}
if (!previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 15) ||
    previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 15).idRef !== "0x7f010001") {
  mal("editableEnPunto no elige el primer EditText");
}
if (!previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 35) ||
    previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 35).idRef !== "0x7f010002") {
  mal("editableEnPunto no elige el segundo EditText");
}
if (previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 5) ||
    previaPanel.editableEnPunto(modeloTexto, 100, 100, 150, 15)) {
  mal("editableEnPunto acepta un punto fuera de los EditText");
}
if (previaPanel.oyenteEnPunto(modeloTexto, 100, 100, 50, 15)) {
  mal("un EditText sin OnClickListener aparece como oyente");
}
// el sembrado del campo lee SOLO el texto propio del EditText tocado: ni el raíz con
// `texto:"orientation"`, ni el contenedor que comparte idRef y trae un `textoDinamico` prestado.
// `textoDeNodo` sigue prefiriendo cualquier `texto*` para la pintura; no se ha tocado.
const rectNombre = previaPanel.editableEnPunto(modeloTexto, 100, 100, 50, 15);
const raizTexto = modeloTexto.raiz;
const prestadoTexto = modeloTexto.raiz.hijos[1];
const editVacio = modeloTexto.raiz.hijos[2];
const editConTexto = JSON.parse(JSON.stringify(editVacio));
editConTexto.texto = "Ana";
const editConDinamico = JSON.parse(JSON.stringify(editConTexto));
editConDinamico.textoDinamico = "Peña/Os";
if (previaPanel.textoEditableDe(rectNombre, editVacio) !== "") {
  mal("un EditText sin texto propio se siembra con el texto de otro nodo");
}
if (previaPanel.textoEditableDe(rectNombre, raizTexto) !== "" ||
    previaPanel.textoEditableDe(rectNombre, prestadoTexto) !== "") {
  mal("textoEditableDe presta el texto de un nodo no editable (raíz o idRef duplicado)");
}
if (previaPanel.textoEditableDe(rectNombre, editConTexto) !== "Ana" ||
    previaPanel.textoEditableDe(rectNombre, editConDinamico) !== "Peña/Os") {
  mal("textoEditableDe no lee texto/textoDinamico del EditText tocado");
}
if (previaPanel.textoEditableDe(rectNombre, {...editConTexto, textoDinamico:""}) !== "") {
  mal("el EditText vacío recupera texto estático después de borrarlo");
}
const modalPintado = {zonas:[{id:"dialogo/vista-7f020001",x:10,y:10,ancho:20,alto:20}]};
if (previaPanel.objetivoDialogoPintado(null,20,20) !== null ||
    previaPanel.objetivoDialogoPintado(modalPintado,20,20)?.zona?.id !== "dialogo/vista-7f020001" ||
    previaPanel.objetivoDialogoPintado(modalPintado,40,40)?.zona !== null) {
  mal("el diálogo no retiene los clics o no entrega la zona pintada");
}
const modalCancelable = {...modalPintado,caja:{x:5,y:5,ancho:30,alto:30},cancelarFuera:"dialogo/afuera-3"};
if (previaPanel.objetivoDialogoPintado(modalCancelable,20,20)?.zona?.id !== "dialogo/vista-7f020001" ||
    previaPanel.objetivoDialogoPintado(modalCancelable,6,6)?.accion !== null ||
    previaPanel.objetivoDialogoPintado(modalCancelable,40,40)?.accion !== "dialogo/afuera-3" ||
    previaPanel.objetivoDialogoPintado({...modalCancelable,cancelarFuera:"dialogo/positivo"},40,40)?.accion !== null ||
    previaPanel.objetivoDialogoPintado({...modalCancelable,cancelarFuera:undefined},40,40)?.accion !== null ||
    previaPanel.objetivoDialogoPintado(modalCancelable,NaN,40)?.accion !== null) {
  mal("cancelar fuera solo obedece la generación de la capa actual y nunca un botón arbitrario");
}
const modeloCancelacion = {raiz:{tipo:"LinearLayout"},ejecucion:{dialogos:[
  {cancelarFuera:"dialogo/afuera-2"},{titulo:"Actual",cancelarFuera:"dialogo/afuera-3"}]}};
if (vistaPrevia.modeloConEjecucion(modeloCancelacion)?.dialogoVista?.cancelarFuera !== "dialogo/afuera-3" ||
    vistaPrevia.modeloConEjecucion({raiz:{tipo:"LinearLayout"},ejecucion:{dialogos:[
      {cancelarFuera:"dialogo/afuera-2"},{titulo:"No cancelable",cancelarFuera:"dialogo/positivo"}]}})?.dialogoVista?.cancelarFuera !== undefined) {
  mal("el pintor no puede recuperar la acción de otra generación de diálogo");
}
const medirCaret = t => [...t].length * 10;
if (previaPanel.posicionCaretPorX("Ana", 11, medirCaret) !== 1 ||
    previaPanel.posicionCaretPorX("Ana", undefined, medirCaret) !== 3 ||
    previaPanel.posicionCaretPorX("A😀B", 19, medirCaret) !== 3 ||
    previaPanel.posicionCaretPorX("Ana", 0, medirCaret) !== 0) {
  mal("el caret inicial no conserva los límites de grafema ni el texto existente");
}
if (vistaPrevia.textoDeNodo(raizTexto) !== "orientation" ||
    vistaPrevia.textoDeNodo(prestadoTexto) !== "orientation") {
  mal("textoDeNodo dejó de preferir los campos `texto*` (se rompería la pintura)");
}
// El hit-test del modo editar y de la miniatura consume el MISMO modelo preparado que se pinta:
// sin decor ni líneas medidas, el centro pintado de un botón seleccionaba la raíz.
const fuentePanelHit = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
if (!/const modelo = canvas\.__modeloPintado \|\| modeloVivo;/.test(fuentePanelHit) ||
    !/golpeEn\(modelo, p\.x, p\.y - bajadaDe\(canvas\)\)/.test(fuentePanelHit) ||
    !/dibujarContorno\(canvas, cajaDeCanvas\(canvas, preparado \|\| modeloVivo\)/.test(fuentePanelHit) ||
    !/cajaDeCanvas\(canvas, canvas\.__modeloPintado \|\| modeloVivo\)/.test(fuentePanelHit)) {
  mal("el modo editar hit-testean un modelo distinto del pintado");
}
if (!/textoInicialDe\(canvas, rect\)/.test(fuentePreviaEstado) ||
    !/setSelectionRange\(caret, caret\)/.test(fuentePreviaEstado)) {
  mal("el campo del emulador no siembra desde el rect ni conserva un caret no destructivo");
}
if (!/escribir:" \+ String\(p\.idRef\) \+ "\/" \+ String\(p\.valor/.test(fuentePreviaEstado)) {
  mal("estado() no identifica el paso de escritura por idRef");
}
const escritoEnModelo = JSON.parse(JSON.stringify(modeloTexto));
escritoEnModelo.raiz.hijos[1].textoDinamico = "Ana";
const rectEscrito = vistaPrevia.rectsEscalados(escritoEnModelo, 100, 100)
  .find((r) => r.idRef === "0x7f010001");
if (!rectEscrito || rectEscrito.texto !== "Ana") {
  mal("el texto tecleado no llega al rect que pinta el canvas");
}
const pasosTexto = [
  { tipo: "pulsar", valor: "id/enviar" },
  { tipo: "escribir", idRef: "0x7f010001", valor: "Ana" },
  { tipo: "escribir", idRef: "0x7f010002", valor: "Peña/Os" },
  { tipo: "escribir", idRef: "0x7f010003", valor: "" },
  { tipo: "menu" },
];
if (JSON.stringify(previaPanel.argvDePrevia(pasosTexto, "build/app.apk")) !==
    JSON.stringify(["preview", "build/app.apk"])) {
  mal("argvDePrevia no es solo el arranque: " + JSON.stringify(previaPanel.argvDePrevia(pasosTexto, "build/app.apk")));
}
// §290 solo mide `values-es` y `values-es-rMX`: los siete casos fijan la whitelist en producción.
const casosLocale = [
  ["", true, ["preview", "build/app.apk"]],
  ["es", true, ["preview", "--locale", "es", "build/app.apk"]],
  ["es-MX", true, ["preview", "--locale", "es-MX", "build/app.apk"]],
  ["es-MX;id", false, ["preview", "build/app.apk"]],
  ["EN", false, ["preview", "build/app.apk"]],
  [null, false, ["preview", "build/app.apk"]],
  [{}, false, ["preview", "build/app.apk"]],
];
for (const [entrada, valido, esperado] of casosLocale) {
  const etiqueta = JSON.stringify(entrada);
  if (previaPanel.localeValido(entrada) !== valido) {
    mal(`localeValido(${etiqueta}) no da ${valido}`);
  }
  const argv = previaPanel.argvDePrevia(pasosTexto, "build/app.apk", entrada);
  if (JSON.stringify(argv) !== JSON.stringify(esperado)) {
    mal(`argvDePrevia con ${etiqueta} dio ${JSON.stringify(argv)} y se esperaba ${JSON.stringify(esperado)}`);
  }
}
// La ROM del emulador sale de los manifiestos medidos, nunca de una lista escrita aquí. La
// etiqueta es el `nombre` que se midió al registrar, y sin apps la ROM no trae la clave `apps`.
{
  const bytesRom = new TextEncoder().encode("APK fixture para PackageManager");
  const shaRom = await hashSha256(bytesRom);
  const rutaApkRom = "/sdk/instaladas/compartido/apps/ejemplo-apk-" + shaRom.slice(0, 12) + ".apk";
  const ficha = { paquete: "com.ejemplo.apk", actividad: ".Main", nombre: "ApkShare",
    version: "1.0", versionCode: 1, bytes: bytesRom.length, sha256: shaRom, ruta: rutaApkRom };
  const rom = instaladas.romDeManifiesto({ apps: [ficha, null, { paquete: "", nombre: "x" }] });
  if (JSON.stringify(rom) !== JSON.stringify({ apps: [{ paquete: "com.ejemplo.apk",
    etiqueta: "ApkShare", actividad: ".Main", version: "1.0", versionCode: 1,
    ruta: rutaApkRom, sha256: shaRom }] })) {
    mal("romDeManifiesto no usa la etiqueta medida ni filtra las fichas sin paquete: " + JSON.stringify(rom));
  }
  const romVacia = instaladas.romDeManifiesto({ apps: [] });
  if (!Array.isArray(romVacia.apps) || romVacia.apps.length !== 0) {
    mal("romDeManifiesto debe escribir apps=[] para que PackageManager no muestre semillas");
  }
  const escrito = new Map();
  const hospedadorRom = {
    leer: async (ruta) => ({ tipo: "contenido", bytes: ruta === instaladas.rutaManifiesto("compartido")
      ? new TextEncoder().encode(JSON.stringify({ version: 1, sesion: "compartido", apps: [ficha] }))
      : ruta === rutaApkRom ? bytesRom.slice() : new Uint8Array() }),
    escribir: async (ruta, bytes) => { escrito.set(ruta, bytes.slice()); return { tipo: "ok" }; },
  };
  const rutaRom = await instaladas.romDeInstaladas({ hospedador: hospedadorRom, sesion: "compartido" });
  if (rutaRom !== instaladas.rutaRom("compartido") || !escrito.has(rutaRom)) {
    mal("romDeInstaladas no devolvió la ruta que escribió: " + rutaRom);
  }
  const grabado = JSON.parse(new TextDecoder().decode(escrito.get(rutaRom)));
  if (!grabado.apps || grabado.apps[0].etiqueta !== "ApkShare") {
    mal("la ROM escrita en OPFS no trae la etiqueta medida: " + JSON.stringify(grabado));
  }
  const argvRom = previaPanel.argvDePrevia([], "build/app.apk", "", [], rutaRom);
  if (JSON.stringify(argvRom) !== JSON.stringify(["preview", "--rom", rutaRom, "build/app.apk"])) {
    mal("argvDePrevia no entrega --rom al lanzar preview: " + JSON.stringify(argvRom));
  }
  const argvGuionRom = previaPanel.argvDeGuion([{ tipo: "pulsar", valor: "id/a" }], "build/app.apk", rutaRom);
  if (JSON.stringify(argvGuionRom) !== JSON.stringify(["preview", "--rom", rutaRom,
    "--pulsar", "id/a", "build/app.apk"])) {
    mal("argvDeGuion no entrega --rom al lanzar preview: " + JSON.stringify(argvGuionRom));
  }
  const perfilSistema = "/sdk/android-system-profile.zip";
  const argvPerfilSistema = previaPanel.argvDePrevia([], "build/app.apk", "", [], rutaRom, [], perfilSistema);
  if (JSON.stringify(argvPerfilSistema) !== JSON.stringify(["preview", "--rom", rutaRom,
    "--perfil-sistema", perfilSistema, "build/app.apk"])) {
    mal("argvDePrevia no entrega el perfil del sistema: " + JSON.stringify(argvPerfilSistema));
  }
  const argvGuionPerfilSistema = previaPanel.argvDeGuion([{ tipo: "pulsar", valor: "id/a" }],
    "build/app.apk", rutaRom, [], perfilSistema);
  if (JSON.stringify(argvGuionPerfilSistema) !== JSON.stringify(["preview", "--rom", rutaRom,
    "--perfil-sistema", perfilSistema, "--pulsar", "id/a", "build/app.apk"])) {
    mal("argvDeGuion no entrega el perfil del sistema en el arranque clásico: " +
      JSON.stringify(argvGuionPerfilSistema));
  }
  const featureWatch = "android.hardware.type.watch";
  const featureSamsung = "com.samsung.android.watch.watchface.config.vi.launching";
  const argvFeatures = previaPanel.argvDePrevia([], "build/app.apk", "", [], rutaRom,
    [featureWatch, " " + featureSamsung + " ", featureWatch]);
  if (JSON.stringify(argvFeatures) !== JSON.stringify(["preview", "--rom", rutaRom,
    "--caracteristica", featureWatch, "--caracteristica", featureSamsung, "build/app.apk"])) {
    mal("argvDePrevia no pasa las características seleccionadas: " + JSON.stringify(argvFeatures));
  }
  const argvGuionFeatures = previaPanel.argvDeGuion([{ tipo: "pulsar", valor: "id/a" }],
    "build/app.apk", rutaRom, featureWatch);
  if (JSON.stringify(argvGuionFeatures) !== JSON.stringify(["preview", "--rom", rutaRom,
    "--caracteristica", featureWatch, "--pulsar", "id/a", "build/app.apk"])) {
    mal("argvDeGuion no conserva el perfil de características: " + JSON.stringify(argvGuionFeatures));
  }
  if (JSON.stringify(previaPanel.caracteristicasDeEntrada("a, b; a\nc")) !==
      JSON.stringify(["a", "b", "c"])) {
    mal("caracteristicasDeEntrada no recorta ni deduplica la lista del perfil");
  }
  console.log("ROM de instaladas (manifiesto -> OPFS -> argv): " + JSON.stringify({
    ruta: rutaRom, apps: grabado.apps, argv: argvRom }));
}

// el guard anti-omisión se falsifica leyendo las fuentes: sin chromium no hace falta levantar uno
// para comprobar que el gate no puede decir «todo en orden» con la pestaña saltada.
const fuenteE2e = fs.readFileSync(path.join(__dirname, "e2e.sh"), "utf8");
for (const [fragmento, motivo] of [
  ["EXIGIR_PESTANA=${EXIGIR_PESTANA:-1}", "e2e.sh no trae el guard activo por defecto"],
  ["pestaña omitida: falta", "e2e.sh no falla cuando falta la pestaña"],
  ["grep -c '^  ok'", "e2e.sh no cuenta las comprobaciones de la pestaña"],
  ['[ "$n" -gt 0 ]', "e2e.sh no exige al menos una comprobación de la pestaña"],
]) {
  if (!fuenteE2e.includes(fragmento)) mal(motivo);
}
// En un worktree del submódulo el `.github` del repo padre no está al lado: se omite la
// comprobación, igual que la del workflow de Maven más abajo, en vez de abortar la suite.
const rutaGate = path.join(__dirname, "..", ".github/workflows/gate.yml");
if (!fs.existsSync(rutaGate)) {
  console.log("  (sin el gate del repo padre: la comprobación de EXIGIR_PESTANA se omite)");
} else if (!fs.readFileSync(rutaGate, "utf8").includes('EXIGIR_PESTANA: "1"')) {
  mal("el job pesado de CI no fija EXIGIR_PESTANA=1");
}
// La línea base al medir es parte del contrato del pintor: medir en "top" y pintar en "alphabetic"
// desplazaba el renglón fuera del clip. Este ctx devuelve métricas distintas según la línea base,
// así que la aserción falla si alguien vuelve a medir con "top".
{
  const ctxBase = {
    textBaseline: "top",
    font: "",
    measureText(texto) {
      return {
        width: texto.length * 9.116831970214844,
        fontBoundingBoxAscent: this.textBaseline === "alphabetic" ? 24 : 6.734375,
        fontBoundingBoxDescent: this.textBaseline === "alphabetic" ? 6 : 23.265625,
      };
    },
  };
  const medido = vistaPrevia.medirTexto(ctxBase, "ABCDE", 20, 400, "Roboto");
  if (!medido || medido.sube !== 24 || medido.baja !== 6) {
    mal("medirTexto no normaliza la línea base a alphabetic: " + JSON.stringify(medido));
  }
  if (ctxBase.textBaseline !== "top") {
    mal("medirTexto no restaura la línea base original: " + ctxBase.textBaseline);
  }
}

// The package identity guard must work under the packaged site's Trusted
// Types CSP, and refuse ambiguous/invalid manifests without HTML parsing.
{
  const {paqueteManifiestoRecursos:f}=await import("./pestana.js");
  if(f('<?xml version="1.0"?><manifest package="org.demo.app" xmlns:android="http://schemas.android.com/apk/res/android"><application/></manifest>')!=="org.demo.app"||
      f('<other package="org.demo.app"/>')!==null || f('<manifest xmlns="urn:wrong" package="org.demo.app"/>')!==null) mal("identidad XML de HotSwap");
  for(const xml of ['<manifest package="org.demo.app" package="org.other.app"/>','<!DOCTYPE manifest><manifest package="org.demo.app"/>','<manifest package="org.demo.app"/><manifest/>']) {
    let rechazo=false;try{rechazo=f(xml)===null}catch(_){rechazo=true}
    if(!rechazo)mal("HotSwap aceptó manifiesto ambiguo");
  }
}
// C1: un `--escribir` rechazado no puede reinsertarse en el guion; se ejecuta el cuerpo real
{
  const fuente = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
  const marca = "  async function enviarEscritura(idRef, valor) {";
  const inicio = fuente.indexOf(marca);
  if (inicio < 0) mal("no se encontró enviarEscritura en previa-panel.js");
  else {
    let nivel = 0, fin = -1;
    for (let i = inicio; i < fuente.length && fin < 0; i++) {
      if (fuente[i] === "{") nivel++;
      else if (fuente[i] === "}" && --nivel === 0) fin = i + 1;
    }
    const guion = [{ tipo: "pulsar", valor: "a" }];
    const antesGuion = JSON.stringify(guion);
    const fabricar = new Function("guion", "textosEscritos", "apagado", "pulsando", "idSesion", "ejecutaGuion",
      fuente.slice(inicio, fin) + "\nreturn {enviar:enviarEscritura, setSesion(v){idSesion=v}};");
    const control = fabricar(guion, new Map(), false, false, "previa-a", async (desde,mensaje,opciones) => {
      if (opciones.sesionEsperada!=="previa-a") mal("escritura no conserva identidad de sesión");
      guion.length = desde;
      return false;
    });
    await control.enviar("0x2", "mal");
    if (JSON.stringify(guion) !== antesGuion) {
      mal("un --escribir rechazado se reinserta en el guion: " + JSON.stringify(guion));
    }
    const nuevo=[{tipo:"pulsar",valor:"nuevo"}];
    const otro=fabricar(guion,new Map(),false,false,"previa-a",async()=>{
      otro.setSesion("previa-b");guion.splice(0,guion.length,...nuevo);return false;
    });
    await otro.enviar("0x2","antiguo");
    if(JSON.stringify(guion)!==JSON.stringify(nuevo)) mal("escritura tardía sobrescribe el guion de la nueva sesión");
  }
}

// Firefox y Chromium entregan `input` mientras una orden previa aún ocupa el worker. El debounce
// no debe borrar ese último texto: una vez libre el worker debe emitir exactamente una escritura.
{
  const fuente = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
  const marca = "  function programarEscritura() {";
  const inicio = fuente.indexOf(marca);
  if (inicio < 0) mal("no se encontró programarEscritura en previa-panel.js");
  else {
    let nivel = 0, fin = -1;
    for (let i = inicio; i < fuente.length && fin < 0; i++) {
      if (fuente[i] === "{") nivel++;
      else if (fuente[i] === "}" && --nivel === 0) fin = i + 1;
    }
    const fabrica = new Function("cuerpo", `
      let temporizadorEscritura = 0, apagado = false, pulsando = true;
      let focoTexto = { idRef: "id/searchQuery", valor: "share.apps.util" }, escrituras = 0, siguiente = 0;
      const timers = new Map();
      const setTimeout = (fn, ms) => { const id = ++siguiente; timers.set(id, { fn, ms }); return id; };
      const clearTimeout = (id) => timers.delete(id);
      const escribirAhora = () => { escrituras++; return Promise.resolve("entregado"); };
      const ESPERA_ESCRITURA = 220;
      eval(cuerpo);
      return { programarEscritura, timers, setOcupado(v) { pulsando = v; },
        disparar(id) { const t = timers.get(id); timers.delete(id); t?.fn(); },
        escrituras: () => escrituras };
    `);
    const prueba = fabrica(fuente.slice(inicio, fin));
    prueba.programarEscritura();
    const primero = [...prueba.timers.entries()][0];
    prueba.disparar(primero[0]);
    const reintento = [...prueba.timers.entries()][0];
    if (prueba.escrituras() !== 0 || !reintento || reintento[1].ms !== 40) {
      mal("el debounce perdió la escritura mientras pulsando=true: " + JSON.stringify({
        escrituras: prueba.escrituras(), reintento: reintento?.[1]?.ms }));
    }
    prueba.setOcupado(false);
    prueba.disparar(reintento[0]);
    if (prueba.escrituras() !== 1 || prueba.timers.size !== 0) {
      mal("el debounce no entregó exactamente una escritura al liberar el worker: " +
        JSON.stringify({ escrituras: prueba.escrituras(), pendientes: prueba.timers.size }));
    }
    console.log("EditText: escritura retenida durante orden ocupada y entregada una vez al liberar");
  }
}

// Un build que no arranca debe decir «no compilé»; las preferencias sembradas con claves
// heredadas o arrays falsos deben caer al respaldo seguro.
{
  const fuentePestana = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
  const inicioCompilar = fuentePestana.indexOf(
    "r = await correr(argv, { build: tipo, consolaHotswap: politicaConsolaHotswap,");
  const bloqueCompilar = fuentePestana.slice(
    inicioCompilar,
    fuentePestana.indexOf("if (r && r.codigo === 0)", inicioCompilar));
  if (!/r\.tipo !== "terminado"/.test(bloqueCompilar) || !/noCompile\(/.test(bloqueCompilar)) {
    mal("compilarCon no marca «no compilé» cuando la orden no terminó");
  }
  if (!/CONSOLA\.escribir\(texto\);\s*\n\s*recibido \+= texto\.length;/.test(fuentePestana)) {
    mal("`recibido` se cuenta antes de escribir");
  }
  if (!/try \{ alSalir\(String\(e\.data\.texto/.test(fuentePestana)) mal("alSalir sin try/catch");
  if (!/Array\.isArray\(dato\.tabs\)/.test(fuentePestana) ||
      !/Array\.isArray\(dato\.abiertos\)/.test(fuentePestana)) {
    mal("leerPersistencia no valida las arrays antes de restaurar");
  }
  if (!/Object\.hasOwn\(API_NOMBRES, pref\)/.test(fuentePestana)) {
    mal("la preferencia de API acepta claves heredadas");
  }
  const fuenteTemas = fs.readFileSync(path.join(__dirname, "temas.js"), "utf8");
  if (!/Object\.hasOwn\(permitidos, valor\)/.test(fuenteTemas)) {
    mal("temas.js acepta claves heredadas como tema o fuente");
  }
}

const esperadosTexto = [
  ["preview", "--sesion", "s1", "--pulsar", "id/enviar"],
  ["preview", "--sesion", "s1", "--escribir", "0x7f010001/Ana"],
  ["preview", "--sesion", "s1", "--escribir", "0x7f010002/Peña/Os"],
  ["preview", "--sesion", "s1", "--escribir", "0x7f010003/"],
  ["preview", "--sesion", "s1", "--menu"],
];
pasosTexto.forEach((paso, i) => {
  const argv = previaPanel.argvDeOrden(paso, "s1");
  if (JSON.stringify(argv) !== JSON.stringify(esperadosTexto[i])) {
    mal("argvDeOrden no entrega solo la orden nueva " + i + ": " + JSON.stringify(argv));
  }
});
if (JSON.stringify(previaPanel.argvDeOrden({ tipo: "pulsar", valor: "id/pulsar" }, "s1")) !==
    JSON.stringify(["preview", "--sesion", "s1", "--pulsar", "id/pulsar"])) {
  mal("argvDeOrden no respeta el contrato preview --sesion <id> --pulsar");
}
const argvPTY = previaPanel.argvDeEscrituraPTY("s1", 64, 1000, new TextEncoder().encode("pwd\r"));
if (JSON.stringify(argvPTY) !== JSON.stringify([
  "preview", "--sesion", "s1", "--pty-escribir", "64:1000:cHdkDQ==",
])) mal("argvDeEscrituraPTY no conserva la identidad y los bytes codificados");
const dimensionesPTY = previaPanel.dimensionarTerminalPTY(70, 50, 7, 14, 2);
if (JSON.stringify(dimensionesPTY) !== JSON.stringify({ rows: 3, columns: 10, xPixels: 140, yPixels: 100 })) {
  mal("dimensionarTerminalPTY no calcula filas, columnas y píxeles del área visible");
}
const argvTamanoPTY = previaPanel.argvDeRedimensionarPTY("s1", 64, 1000, {
  rows: 31, columns: 97, xPixels: 776, yPixels: 496,
});
if (JSON.stringify(argvTamanoPTY) !== JSON.stringify([
  "preview", "--sesion", "s1", "--pty-redimensionar", "64:1000:31:97:776:496",
])) mal("argvDeRedimensionarPTY no transporta el tamaño winsize a Go");
let rechazoTamanoPTY = false;
try { previaPanel.argvDeRedimensionarPTY("s1", 64, 1000, { rows: 0, columns: 1, xPixels: 0, yPixels: 0 }); }
catch (e) { rechazoTamanoPTY = true; }
if (!rechazoTamanoPTY) mal("argvDeRedimensionarPTY aceptó cero filas");
if (JSON.stringify(previaPanel.argvDeActivacionPTY("s1")) !==
    JSON.stringify(["preview", "--sesion", "s1"])) {
  mal("argvDeActivacionPTY no abre la sesión persistente sin repetir la apk");
}
if (JSON.stringify(previaPanel.argvDeActivacionPTY("s1", ["android.permission.READ_EXTERNAL_STORAGE"])) !==
    JSON.stringify(["preview", "--sesion", "s1", "--permiso", "android.permission.READ_EXTERNAL_STORAGE"])) {
  mal("argvDeActivacionPTY no conserva el permiso helper aceptado al abrir la PTY");
}
let rechazoIdPTY = false;
try { previaPanel.argvDeActivacionPTY(""); } catch (e) { rechazoIdPTY = true; }
if (!rechazoIdPTY) mal("argvDeActivacionPTY aceptó un id de sesión vacío");
const tecla = previaPanel.bytesDeTeclaTerminal;
const decodificaTecla = new TextDecoder();
const secuenciasTecla = [
  [{ key: "a" }, "a"], [{ key: "Enter" }, "\r"], [{ key: "Backspace" }, "\x7f"],
  [{ key: "Tab" }, "\t"], [{ key: "Tab", shiftKey: true }, "\x1b[Z"],
  [{ key: "ArrowUp" }, "\x1b[A"], [{ key: "Home" }, "\x1b[H"],
  [{ key: "Delete" }, "\x1b[3~"], [{ key: "F12" }, "\x1b[24~"],
  [{ key: "c", ctrlKey: true }, "\x03"], [{ key: "x", altKey: true }, "\x1bx"],
];
if (secuenciasTecla.some(([evento, esperado]) =>
    decodificaTecla.decode(tecla(evento)) !== esperado) ||
    tecla({ key: "x", metaKey: true }) !== null || tecla({ key: "a", isComposing: true }) !== null) {
  mal("bytesDeTeclaTerminal no traduce texto y controles POSIX o intercepta una tecla Meta");
}
for (const [fd, pid, bytes] of [[-1, 1000, new Uint8Array()], [64, 0, new Uint8Array()],
  [64, 1000, new Uint8Array((1 << 20) + 1)]]) {
  let rechazo = false;
  try { previaPanel.argvDeEscrituraPTY("s1", fd, pid, bytes); } catch (e) { rechazo = true; }
  if (!rechazo) mal("argvDeEscrituraPTY aceptó una identidad inválida o más de 1 MiB");
}
// El hot swap del build entrega el dex y los recursos en la MISMA orden de la sesión viva: sin
// `--intercambiar-recursos build/app.apk` el usuario cambia `main.xml` y la interfaz sigue igual.
const argvSwapRecursos = previaPanel.argvDeOrden({
  tipo: "intercambiar",
  firma: "Lcom/hola/Saludo;/onClick(Landroid/view/View;)V",
  ruta: "/previa-soltada/intercambio-1.dex",
  recursosRuta: "build/app.apk",
}, "s1");
if (JSON.stringify(argvSwapRecursos) !== JSON.stringify([
  "preview", "--sesion", "s1",
  "--intercambiar", "Lcom/hola/Saludo;/onClick(Landroid/view/View;)V=/previa-soltada/intercambio-1.dex",
  "--intercambiar-recursos", "build/app.apk",
])) {
  mal("argvDeOrden no entrega --intercambiar con el dex y --intercambiar-recursos con build/app.apk: " +
    JSON.stringify(argvSwapRecursos));
}
// El swap avanzado de un dex suelto no inventa recursos: conserva el contrato de solo código.
if (JSON.stringify(previaPanel.argvDeOrden({
  tipo: "intercambiar", firma: "Lx;/m()V", ruta: "/previa-soltada/intercambio-2.dex",
}, "s1")) !== JSON.stringify([
  "preview", "--sesion", "s1", "--intercambiar", "Lx;/m()V=/previa-soltada/intercambio-2.dex",
])) {
  mal("el swap de un dex suelto no debe llevar --intercambiar-recursos");
}
// Defensa en profundidad: la ruta del apk cruza un postMessage, así que `../../etc/passwd` no
// puede convertirse en `--intercambiar-recursos` aunque el paso la traiga. La orden rechazada
// sigue siendo de solo código, sin inventar recursos ni romper el swap avanzado de arriba.
for (const rutaMala of ["../../etc/passwd", "/etc/passwd", "etc/passwd",
  "build/../secreto.apk", "build//app.apk", "build/"]) {
  const argv = previaPanel.argvDeOrden({
    tipo: "intercambiar", firma: "Lx;/m()V", ruta: "/previa-soltada/intercambio-3.dex",
    recursosRuta: rutaMala,
  }, "s1");
  if (argv.includes("--intercambiar-recursos") || argv.includes(rutaMala)) {
    mal(`argvDeOrden aceptó la ruta de recursos ${rutaMala}: ${JSON.stringify(argv)}`);
  }
}
// Una edición visual de recursos no debe sustituir un método por accidente.
const soloRecursos = previaPanel.argvDeOrden({
  tipo: "intercambiar-recursos", recursosRuta: "build/.apkc-recursos-1.apk",
}, "s1");
if (JSON.stringify(soloRecursos) !== JSON.stringify([
  "preview", "--sesion", "s1", "--intercambiar-recursos", "build/.apkc-recursos-1.apk",
])) mal("la orden de solo recursos introduce código o reinicia la sesión");
for (const rutaMala of ["../app.apk", "/build/app.apk", "build/../app.apk", "build//app.apk"]) {
  let rechazo = false;
  try { previaPanel.argvDeOrden({ tipo: "intercambiar-recursos", recursosRuta: rutaMala }, "s1"); }
  catch { rechazo = true; }
  if (!rechazo) mal("orden solo recursos aceptó " + rutaMala);
}
const fuenteSwapPestana = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
if (!/PREVIA_PANEL\.intercambiarDelBuild\(dex, firma, build\.apk\)/.test(fuenteSwapPestana)) {
  mal("pestana.js no manda el apk del build junto al dex al intercambiar");
}
const fuenteSwapPanel = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
if (!/hospedador\.escribir\(rutaRecursos, recursos\.bytes\)/.test(fuenteSwapPanel) ||
    !/recursosRuta = recursos\.ruta/.test(fuenteSwapPanel)) {
  mal("previa-panel.js no escribe el apk del build en la sesión ni lo pone en la orden");
}
if (JSON.stringify(previaPanel.argvDeGuion(pasosTexto, "build/app.apk").slice(0, 3)) !==
    JSON.stringify(["preview", "--pulsar", "id/enviar"])) {
  mal("argvDeGuion dejó de conservar el guion clásico para el arranque sin sesión");
}
// El hot swap no puede levantar otra máquina: el contador se sube solo donde se instancia y la
// orden viva se entrega por la cola del worker, no reenviando el guion desde la página.
const fuenteHospedador = fs.readFileSync(path.join(__dirname, "hospedador.js"), "utf8");
if ((fuenteHospedador.match(/instanciasWasm \+= 1/g) || []).length !== 2) {
  mal("el contador de instancias wasm no se incrementa solo al crear la instancia");
}
if (!/if \(idSesion\) return usarSesion/.test(fuenteHospedador) ||
    !/siguiente: \(\) =>/.test(fuenteHospedador) ||
    !/consola: sistema\.consola\.volcar\(\),\s*instanciasWasm/.test(fuenteHospedador)) {
  mal("el worker no entrega el modelo de la orden viva sin que go.run retorne");
}
if (!/postMessage\(\{ tipo: "wisp-nucleo", activo, contrato: CONTRATO_WISP \}\)/.test(fuenteHospedador) ||
    !/forzar-nueva-instancia/.test(fuenteHospedador) ||
    !/go\._resolveExitPromise\(\)/.test(fuenteHospedador)) {
  mal("el worker no cierra la sesión en un solo sitio ni ofrece el disparador del contador");
}
// Los comandos de un solo disparo no pueden anunciar el núcleo vivo: la condición real del worker
// se evalúa aquí con los tres argv que importan. Sin esta exclusión, `wisp-general-get` mandaría
// `wisp-nucleo activo:true` y la página instalaría un puente sobre una instancia ya terminada.
const lineaAnunciaNucleo = /const anunciaNucleo = ([^;]+);/.exec(fuenteHospedador);
if (!lineaAnunciaNucleo) {
  mal("el worker no tiene la condición anunciaNucleo que decide el aviso del núcleo");
} else {
  const condicionNucleo = new Function("argv", "return (" + lineaAnunciaNucleo[1] + ");");
  for (const [argv, esperado] of [["wisp-get", false], ["wisp-general-get", false], ["preview", true]]) {
    const obtenido = condicionNucleo([argv]);
    if (obtenido !== esperado) {
      mal("anunciaNucleo(" + argv + ") dio " + obtenido + ", se esperaba " + esperado);
    }
  }
}
if (!/export function reiniciarContadorDeSesion/.test(fuenteHospedador) ||
    !/cerrarSesion\(\{ forzar: true \}\)/.test(fuenteHospedador) ||
    !/cerradaAProposito/.test(fuenteHospedador)) {
  mal("la falsación no conserva el contador de la sesión: daría 1 en vez de 2");
}
// §326: el locale del arranque clásico se transporta a la sesión en APKC_SESION_LOCALE y se quita
// del argv, porque `preview --sesion` solo registra `-sesion`. Sin esto la sesión vuelve a la base
// en el primer `--pulsar`, aunque el panel siga enseñando el idioma elegido.
if (!/APKC_SESION_LOCALE: localeArranque/.test(fuenteHospedador) ||
    !/localeArranque = argumentoDe\(argv, "--locale"\)/.test(fuenteHospedador) ||
    !/arranque\[i\] === "--locale"/.test(fuenteHospedador)) {
  mal("el worker no transporta el locale al crear la sesión ni lo quita del argv de arranque");
}
const fuentePestanaSesion = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
if (!/e\.data\.tipo === "apkc:fin-orden"/.test(fuentePestanaSesion) ||
    !/postMessage\(\{ tipo: "fin-orden"/.test(fuentePestanaSesion)) {
  mal("la página no reenvía al worker el fin de orden publicado por el bucle Go");
}
if (!/claseOyenteDe\(modelo, idRef\)/.test(fuentePestanaSesion) ||
    !/function actualizarFirmaAutomatica\(dex = null, modeloDado = null\)/.test(fuentePestanaSesion)) {
  mal("la firma que viaja no usa el anclaje por idRef del modelo");
}
if (!/sesionViva\(\)/.test(fuentePreviaEstado) || !/argvDeOrden\(paso, idSesion\)/.test(fuentePreviaEstado)) {
  mal("el panel no elige la orden nueva cuando hay sesión viva");
}
if (!/createElement\("input"\)/.test(fuentePreviaEstado) || !/--escribir/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no monta un campo real ni entrega --escribir al intérprete");
}
// El campo real no puede dejar su texto duplicado en el canvas: con foco se suprime `textoDinamico`
// solo en la copia escalada, y al abrir y al cerrar se repinta para entrar y salir de ese estado.
if (!/if \(focoTexto && escalado\)[\s\S]{0,320}?delete nodo\.textoDinamico/.test(fuentePreviaEstado) ||
    !/if \(!apagado && sesion === idSesion\) pintarRender\(\);/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no aparta el textoDinamico del EditText enfocado ni lo devuelve al cerrar");
}
const abrirCampo = (fuentePreviaEstado.match(/function abrirCampoTexto\([\s\S]*?\n  \}/) || [])[0] || "";
if (!/pintarRender\(\);/.test(abrirCampo) ||
    !/campoTexto\.placeholder\s*=\s*typeof rect\.pista/.test(abrirCampo)) {
  mal("previa-panel.js no conserva la pista Android al abrir el campo ni repinta el modelo");
}

// 6d. la vista dividida: ancho del separador, ruta del layout y bloque `ejecucion`. Son funciones
//     puras; el DOM y los píxeles se prueban en chromium (prueba-pestana.js).
const ancho = previaPanel.anchoValido;
if (ancho(400, 240, 900) !== 400) mal("anchoValido no respeta un ancho dentro del rango");
if (ancho("400", 240, 900) !== 400) mal("anchoValido no acepta un ancho guardado como cadena");
if (ancho(10, 240, 900) !== 240 || ancho(5000, 240, 900) !== 900) mal("anchoValido no recorta a los extremos");
if (ancho(NaN, 240, 900) !== 340 || ancho("basura", 240, 900) !== 340) mal("anchoValido no cae al respaldo");
if (ancho(500, 600, 400) !== 600) mal("anchoValido no corrige un máximo menor que el mínimo");
if (ancho(300, 240, 900) !== 300) mal("anchoValido redondea mal");

// 6d-alt. la consola flotante se acopla a cuatro bordes. La preferencia se valida y la geometría es
//         pura: solo se pega el borde elegido y el tamaño elegido se respeta dentro de la ventana.
const bordeValido = previaPanel.bordeValido;
for (const borde of ["izquierda", "derecha", "arriba", "abajo"]) {
  if (bordeValido(borde) !== borde) mal(`bordeValido rechaza el borde ${borde}`);
}
if (bordeValido("basura") !== "derecha" || bordeValido(null) !== "derecha") {
  mal("bordeValido no cae al borde por defecto");
}
const cajaAcoplada = paneles.cajaAcoplada;
const medidas = { ancho: 1000, alto: 700 };
const acopladaIzquierda = cajaAcoplada("izquierda", 380, 420, medidas);
const acopladaArriba = cajaAcoplada("arriba", 500, 240, medidas);
if (acopladaIzquierda.izquierda !== 8 || acopladaIzquierda.derecha !== "auto" ||
    acopladaIzquierda.arriba !== "auto" || acopladaIzquierda.abajo !== "auto") {
  mal("cajaAcoplada no pega solo el borde izquierdo: " + JSON.stringify(acopladaIzquierda));
}
if (acopladaArriba.arriba !== 8 || acopladaArriba.izquierda !== "auto" ||
    acopladaArriba.ancho !== 500 || acopladaArriba.alto !== 240) {
  mal("cajaAcoplada no pega arriba respetando el tamaño: " + JSON.stringify(acopladaArriba));
}
const recortada = cajaAcoplada("abajo", 5000, 9000, medidas);
if (recortada.ancho !== 984 || recortada.alto !== 684 || recortada.abajo !== 8) {
  mal("cajaAcoplada no recorta el tamaño a la ventana: " + JSON.stringify(recortada));
}

// 6d-bis. el reparto de una esquina o una arista: la arista que se mueve sigue al puntero y la de
//        enfrente se queda; el alto no deja hueco fuera del marco. Puro, probado aquí.
const repartir = paneles.cajaRedimensionada;
const desde = { ancho: 400, alto: 500, arriba: 0 };
const limites = { anchoMin: 240, anchoMax: 900, altoMin: 320, altoMax: 700 };
const oeste = repartir(desde, "oeste", -40, 0, limites);
if (oeste.ancho !== 440 || oeste.alto !== 500 || oeste.arriba !== 0) {
  mal("cajaRedimensionada no agranda desde la arista oeste: " + JSON.stringify(oeste));
}
const este = repartir(desde, "este", -40, 0, limites);
if (este.ancho !== 360) mal("cajaRedimensionada no encoge desde la arista este: " + JSON.stringify(este));
const norte = repartir(desde, "norte", 0, 60, limites);
if (norte.alto !== 440 || norte.arriba !== 60 || norte.alto + norte.arriba !== 500) {
  mal("cajaRedimensionada no mueve la arista norte dejando la de abajo quieta: " + JSON.stringify(norte));
}
const sureste = repartir(desde, "sureste", 30, 40, limites);
if (sureste.ancho !== 430 || sureste.alto !== 540 || sureste.arriba !== 0) {
  mal("cajaRedimensionada no combina las dos aristas en una esquina: " + JSON.stringify(sureste));
}
const topado = repartir({ ancho: 400, alto: 500, arriba: 300 }, "norte", 0, -200, limites);
if (topado.arriba !== 100 || topado.alto !== 600) {
  mal("cajaRedimensionada no detiene la arista norte al llegar al tope: " + JSON.stringify(topado));
}
const minimo = repartir({ ancho: 400, alto: 340, arriba: 0 }, "norte", 0, 200, limites);
if (minimo.alto !== 320) mal("cajaRedimensionada deja un alto por debajo del mínimo: " + JSON.stringify(minimo));
const anchoMinimo = repartir(desde, "este", -400, 0, limites);
if (anchoMinimo.ancho !== 240) mal("cajaRedimensionada deja un ancho por debajo del mínimo");
if (paneles.numeroOpcional("", 320, 900) !== null || paneles.numeroOpcional("basura", 320, 900) !== null) {
  mal("numeroOpcional no distingue «sin alto» de una preferencia rota");
}
if (paneles.numeroOpcional("600", 320, 900) !== 600 || paneles.numeroOpcional(10, 320, 900) !== 320) {
  mal("numeroOpcional no acepta una cadena ni recorta al mínimo");
}

// 6d-c. §340: la geometría pura viaja en `paneles.js` sin importación inversa. El tirador norte
//        deja la arista de abajo quieta y el oeste deja quieta la derecha; el default es 340 × 240.
const limitesConsola = { anchoMin: 220, anchoMax: 1424, altoMin: 240, altoMax: 884 };
const norteConsola = repartir({ ancho: 340, alto: 320, arriba: 96, izquierda: 120 }, "norte", 0, 40, limitesConsola);
if (norteConsola.arriba !== 136 || norteConsola.alto !== 280 || norteConsola.arriba + norteConsola.alto !== 416) {
  mal("cajaRedimensionada norte no deja el bottom 416 invariante: " + JSON.stringify(norteConsola));
}
const norteCrece = repartir({ ancho: 340, alto: 320, arriba: 96, izquierda: 120 }, "norte", 0, -40, limitesConsola);
if (norteCrece.arriba !== 56 || norteCrece.alto !== 360 || norteCrece.arriba + norteCrece.alto !== 416) {
  mal("cajaRedimensionada norte no crece con el bottom quieto: " + JSON.stringify(norteCrece));
}
const oesteConsola = repartir({ ancho: 340, alto: 240, arriba: 96, izquierda: 120 }, "oeste", 40, 0, limitesConsola);
if (oesteConsola.izquierda !== 160 || oesteConsola.ancho !== 300 || oesteConsola.izquierda + oesteConsola.ancho !== 460) {
  mal("cajaRedimensionada oeste no deja la derecha 460 invariante: " + JSON.stringify(oesteConsola));
}
if (paneles.TAMANO_POR_DEFECTO.ancho !== 340 || paneles.TAMANO_POR_DEFECTO.alto !== 240) {
  mal("TAMANO_POR_DEFECTO no es 340 × 240: " + JSON.stringify(paneles.TAMANO_POR_DEFECTO));
}
const inicial = paneles.estadoInicial("consola", 7);
if (inicial.ancho !== 340 || inicial.alto !== 240 || inicial.modo !== "libre" || inicial.z !== 7) {
  mal("estadoInicial no arranca pequeño y flotante: " + JSON.stringify(inicial));
}
const acoplado = paneles.reducirPanel(inicial, { tipo: "acoplar", borde: "abajo" });
if (acoplado.modo !== "acoplado" || acoplado.borde !== "abajo" || inicial.modo !== "libre") {
  mal("reducirPanel acoplar no cambia el modo sin mutar el estado: " + JSON.stringify(acoplado));
}
const acopladoBasura = paneles.reducirPanel(inicial, { tipo: "acoplar", borde: "basura" });
if (acopladoBasura.borde !== "derecha") mal("reducirPanel acoplar no cae al borde por defecto");
const panelMovido = paneles.reducirPanel(inicial, { tipo: "mover", dx: 10, dy: -5 });
if (panelMovido.x !== 10 || panelMovido.y !== -5 || inicial.x !== 0) mal("reducirPanel mover no traslada sin mutar");
const redimensionado = paneles.reducirPanel(
  { ...inicial, x: 120, y: 96, ancho: 340, alto: 320 },
  { tipo: "redimensionar", eje: "norte", dx: 0, dy: 40, limites: limitesConsola });
if (redimensionado.y !== 136 || redimensionado.alto !== 280 || redimensionado.y + redimensionado.alto !== 416) {
  mal("reducirPanel redimensionar no conserva la arista de abajo: " + JSON.stringify(redimensionado));
}
const alFrente = paneles.reducirPanel(inicial, { tipo: "traerAlFrente", z: 12 });
if (alFrente.z !== 12 || inicial.z !== 7) mal("reducirPanel traerAlFrente no sube el z sin mutar");
const cerrado = paneles.reducirPanel(inicial, { tipo: "cerrar" });
if (cerrado.modo !== "cerrado" || cerrado.visible !== false) mal("reducirPanel cerrar no oculta el módulo");
const reiniciado = paneles.reducirPanel(cerrado, { tipo: "reiniciar" });
if (reiniciado.modo !== "libre" || reiniciado.alto !== 240 || reiniciado.visible !== true) {
  mal("reducirPanel reiniciar no devuelve el estado pequeño y visible");
}

// 6d-d. §346: persistencia versionada y z-order. Las tres funciones puras se escriben y se leen sin
//        perder geometría; la preferencia corrupta no lanza; el z crece al traer al frente. Las
//        comprobaciones de `localStorage` y del CSS son de fuente porque no hay DOM en node.
const cv = paneles.clavesDePanel("consola-telefono/panel");
if (cv.modo !== "apkc-studio/paneles/v1/consola-telefono/panel/modo" ||
    cv.z !== "apkc-studio/paneles/v1/consola-telefono/panel/z") {
  mal("clavesDePanel no versiona las claves por id: " + JSON.stringify(cv));
}
const estadoGuardado = { modo: "acoplado", borde: "izquierda", x: 120, y: 96,
  ancho: 340, alto: 320, z: 7 };
const prefGuardada = paneles.preferenciaDeEstado(estadoGuardado);
if (prefGuardada.modo !== "acoplado" || prefGuardada.borde !== "izquierda" ||
    prefGuardada.x !== 120 || prefGuardada.y !== 96 || prefGuardada.ancho !== 340 ||
    prefGuardada.alto !== 320 || prefGuardada.z !== 7) {
  mal("preferenciaDeEstado no serializa la geometría y el z: " + JSON.stringify(prefGuardada));
}
const prefLeida = paneles.estadoDePreferencia(prefGuardada,
  paneles.estadoInicial("consola-telefono/panel"), limitesConsola);
if (prefLeida.modo !== "acoplado" || prefLeida.borde !== "izquierda" || prefLeida.x !== 120 ||
    prefLeida.y !== 96 || prefLeida.ancho !== 340 || prefLeida.alto !== 320 || prefLeida.z !== 7) {
  mal("estadoDePreferencia no recupera la geometría guardada: " + JSON.stringify(prefLeida));
}
// las claves antiguas valían cadenas: la migración las acepta y recorta a los límites de la ventana
const prefMigrada = paneles.estadoDePreferencia(
  { modo: "acoplado", borde: "arriba", x: "40", ancho: "380" },
  paneles.estadoInicial("consola-telefono/panel"), limitesConsola);
if (prefMigrada.modo !== "acoplado" || prefMigrada.borde !== "arriba" ||
    prefMigrada.x !== 40 || prefMigrada.ancho !== 380) {
  mal("estadoDePreferencia no migra las claves antiguas como cadenas: " + JSON.stringify(prefMigrada));
}
if (!/clavesDePanel\(f\.id\)/.test(fuentePreviaEstado) ||
    !/estadoDePreferencia\(pref, estado/.test(fuentePreviaEstado) ||
    !/preferenciaDeEstado\(estado\)/.test(fuentePreviaEstado) ||
    !/leerClave\(f\.claves\.modo, MODO_LIBRE\)/.test(fuentePreviaEstado)) {
  mal("previa-panel.js no integra la preferencia versionada con migración de las claves antiguas");
}
// Una clave rota en localStorage no puede tumbar la página: ni el JSON ni los campos sueltos.
let preferenciaRota = "";
try {
  const jsonRoto = paneles.estadoDePreferencia("{no es json",
    paneles.estadoInicial("vista"), limitesConsola);
  const camposRotos = paneles.estadoDePreferencia(
    { x: "basura", ancho: NaN, z: "no-numero", borde: 99 },
    paneles.estadoInicial("vista"), limitesConsola);
  if (jsonRoto.modo !== "libre" || jsonRoto.borde !== "derecha" || jsonRoto.z !== 1) {
    preferenciaRota = "el JSON roto no cae al estado base";
  } else if (camposRotos.x !== 0 || camposRotos.z !== 1 ||
      camposRotos.borde !== "derecha") {
    preferenciaRota = "los campos rotos no caen al estado base";
  }
} catch (e) {
  preferenciaRota = "estadoDePreferencia lanza con una preferencia corrupta: " + e.message;
}
if (preferenciaRota) mal(preferenciaRota);
// z-order: `traerAlFrente` sube el número sin mutar y el CSS lo coloca en la banda 40-59.
const z0 = paneles.estadoInicial("consola-telefono/panel");
const z1 = paneles.reducirPanel(z0, { tipo: "traerAlFrente" });
const z2 = paneles.reducirPanel(z1, { tipo: "traerAlFrente" });
if (!(z1.z > z0.z && z2.z > z1.z)) mal("traerAlFrente no sube el z de forma creciente");
const fuenteConectar = (fuentePreviaEstado.match(/function conectarFlotante\(nombre\)[\s\S]*?\n  \}/) || [])[0] || "";
if (!/traerAlFrente\(nombre\);/.test(fuenteConectar)) {
  mal("conectarFlotante no trae la capa al frente al agarrar el asa");
}
if (!/contadorZ = siguienteZ\(contadorZ\)/.test(fuentePreviaEstado) ||
    !/setProperty\("--z", String\(contadorZ\)\)/.test(fuentePreviaEstado)) {
  mal("traerAlFrente no sube `--z` dentro de la banda de módulos");
}
const bloquesFlotante = [...fuenteEstilo.matchAll(
  /\.previa-inspector\[data-modo="libre"\][^{]*\{([^}]*)\}/g)];
if (!bloquesFlotante.some((bloque) => /z-index:\s*calc\(40 \+ var\(--z, 0\)\)/.test(bloque[1]))) {
  mal("style.css no coloca las capas flotantes en la banda 40 + --z");
}

// H1/H8: aseveraciones sobre un DOM construido aquí, no sobre el texto de las fuentes. Es un
// modelo mínimo del inspector con `style`, `dataset`, `classList` y `addEventListener`: resuelve
// la regla base de `style.css` como haría la cascada para `z-index: calc(40 + var(--z, 0))`.
// El hit-test real de `getComputedStyle` en chromium queda `incierto` en `prueba-pestana.js`;
// estas comprobaciones falsan el cambio de regla, el tope del z y el cableado sin navegador.
function nodoDomFalso({ id = "", clase = "", datos = {}, estilo = {} } = {}) {
  const props = new Map(Object.entries(estilo));
  const clases = new Set(clase.split(/\s+/).filter(Boolean));
  const oyentes = new Map();
  return {
    id,
    dataset: { ...datos },
    classList: {
      add: (c) => clases.add(c),
      remove: (c) => clases.delete(c),
      contains: (c) => clases.has(c),
    },
    style: {
      setProperty: (k, v) => { props.set(k, String(v)); },
      getPropertyValue: (k) => props.get(k) || "",
    },
    setAttribute: (k, v) => { props.set("@" + k, String(v)); },
    getAttribute: (k) => props.get("@" + k) || null,
    querySelector: () => null,
    addEventListener: (tipo, fn) => {
      if (!oyentes.has(tipo)) oyentes.set(tipo, []);
      oyentes.get(tipo).push(fn);
    },
    _oyentes: oyentes,
    _props: props,
  };
}
function reglaCssModelo(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(esc + "\\s*\\{([^}]*)\\}").exec(css);
  return m ? m[1] : "";
}
function getComputedStyleModelo(css, nodo, propiedad) {
  const valor = (new RegExp(propiedad + "\\s*:\\s*([^;]+)").exec(
    reglaCssModelo(css, ".previa-inspector")) || [])[1] || "";
  return valor
    .replace(/var\(--z\s*,\s*([^)]+)\)/g, (_, respaldo) => nodo.style.getPropertyValue("--z") || respaldo.trim())
    .replace(/calc\(\s*(\d+)\s*\+\s*(\d+)\s*\)/g, (_, x, y) => String(Number(x) + Number(y)))
    .trim();
}
const inspectorPintado = nodoDomFalso({ id: "previa-inspector", datos: { modo: "libre" } });
const zPintado = Number(getComputedStyleModelo(fuenteEstilo, inspectorPintado, "z-index"));
if (!(zPintado > 20)) {
  mal(`el inspector recién pintado queda en z ${zPintado}, debajo de los campos (z20)`);
}
const inspectorElevado = nodoDomFalso({ id: "previa-inspector", datos: { modo: "libre" },
  estilo: { "--z": "19" } });
if (Number(getComputedStyleModelo(fuenteEstilo, inspectorElevado, "z-index")) !== 59) {
  mal("el tope de la banda 40-59 no deja el inspector en z 59 con --z=19");
}
if (!/\bid="previa-inspector"[^>]*data-modo="libre"/.test(html)) {
  mal("index.html no pinta el inspector con data-modo=libre desde el principio");
}

// Un asa, un handler: montar dos veces el mismo módulo no puede duplicar el pointerdown.
const nodoPanel = nodoDomFalso({ id: "panel-inferior", datos: { modulo: "compilacion" } });
const asaPanel = nodoDomFalso({ clase: "modulo-asa" });
const cabPanel = nodoDomFalso({ clase: "modulo-cab", datos: { destinoAcoplado: "abajo" } });
nodoPanel.querySelector = (sel) => sel === ".modulo-asa" ? asaPanel
  : sel === ".modulo-cab" ? cabPanel : null;
const instanciaAsa = paneles.instanciaModulo("compilacion", "");
pestanaMod.conectarAsaModulo(nodoPanel, instanciaAsa);
pestanaMod.conectarAsaModulo(nodoPanel, instanciaAsa);
if ((asaPanel._oyentes.get("pointerdown") || []).length !== 1) {
  mal("el asa del panel inferior tiene más de un handler de pointerdown");
}
if ((asaPanel._oyentes.get("keydown") || []).length !== 1) {
  mal("el asa del panel inferior no tiene su handler de teclado");
}
if (/tabindex="-1"[^>]*title="Mover la consola/.test(html)) {
  mal("el asa de la consola sigue siendo infocalizable (tabindex=-1)");
}
const bloqueCompilacion = (pestana.match(/function aplicarModuloCompilacion\(panel\)[\s\S]*?\n\}/) || [])[0] || "";
if (/addEventListener\("pointerdown"/.test(bloqueCompilacion)) {
  mal("aplicarModuloCompilacion monta un segundo handler en el asa");
}
const bloqueMontar = (pestana.match(/function montarModulosBasicos\(\)[\s\S]*?\n\}/) || [])[0] || "";
if (!/conectarAsaModulo\(nodo, instancia\)/.test(bloqueMontar)) {
  mal("montarModulosBasicos no usa el cableado único del asa");
}

// El tope del z se cumple de verdad sobre la instancia y se persiste en `--z`. El reducer
// también acota el z explícito, así que se comprueba `siguienteZ` directamente: si solo se mirara
// la instancia, un `siguienteZ` sin tope quedaría disfrazado por el acotado del reducer.
if (paneles.siguienteZ(40) !== 19 || paneles.siguienteZ(19) !== 19) {
  mal("siguienteZ no topa en 19: " + paneles.siguienteZ(40));
}
const instanciaZ = paneles.instanciaModulo("compilacion", "");
for (let i = 0; i < 30; i++) pestanaMod.subirModulo(nodoPanel, instanciaZ);
if (instanciaZ.estado.z !== 19 || nodoPanel.style.getPropertyValue("--z") !== "19") {
  mal("subirModulo no topa en 19 ni persiste --z: " + JSON.stringify(instanciaZ.estado));
}

// Acoplar/Soltar usa el reducer con los cinco ids, pero `data-modo` solo se escribe donde el CSS
// implementa el estado: el explorador, el editor y el teléfono no tienen regla que reaccione.
for (const id of Object.keys(paneles.MODULOS)) {
  const nodo = nodoDomFalso({ id, datos: { modulo: id } });
  const instancia = paneles.instanciaModulo(id, "");
  const soporta = Array.isArray(paneles.MODULOS[id].modos) && paneles.MODULOS[id].modos.length > 0;
  const acoplado = pestanaMod.accionModulo(nodo, { tipo: "acoplar", borde: "abajo" }, instancia);
  if (!acoplado || acoplado.modo !== "acoplado" ||
      (soporta ? nodo.dataset.modo !== "acoplado" : nodo.dataset.modo === "acoplado")) {
    mal(`acoplar no aplica el reducer al módulo ${id} (soporta CSS: ${soporta})`);
  }
  const suelto = pestanaMod.accionModulo(nodo, { tipo: "desacoplar" }, instancia);
  if (!suelto || suelto.modo !== "libre" ||
      (soporta ? nodo.dataset.modo !== "libre" : nodo.dataset.modo === "libre")) {
    mal(`desacoplar no aplica el reducer al módulo ${id} (soporta CSS: ${soporta})`);
  }
}
if (!/id="panel-inferior-acoplar"/.test(html) || !/data-destino-acople="abajo"/.test(html)) {
  mal("index.html no tiene el botón Acoplar/Soltar ni la zona destino en .modulo-cab");
}
if (!/box-shadow/.test(reglaCssModelo(fuenteEstilo, ".modulo")) ||
    !/\.modulo\.seleccionado\s*\{[^}]*outline/.test(fuenteEstilo) ||
    !/window\.addEventListener\("pointermove", mover\)/.test(
      (pestana.match(/function conectarAsaModulo\(nodo, instancia\)[\s\S]*?\n\}/) || [])[0] || "")) {
  mal("los módulos no tienen sombra, estado .seleccionado ni arrastre con pointermove");
}

// Correcciones medidas en chromium con la sonda de organización: los tiradores tapados por el
// contenido del panel, la arista de enfrente que se movía, el asa que sacaba el módulo de la
// ventana, la altura cortada por `max-height` y la geometría que se perdía al recargar.
if (!/\.modulo-tiradores\s*\{[^}]*z-index:\s*1\b/.test(fuenteEstilo)) {
  mal("los tiradores de los módulos no están por encima del contenido del panel");
}
const bloqueAsaArreglado = (pestana.match(/function conectarAsaModulo\(nodo, instancia\)[\s\S]*?\n\}/) || [])[0] || "";
if (!/arrastre\.rect\.width/.test(bloqueAsaArreglado) ||
    !/guardarModulo\(instancia, \["x", "y"\]\)/.test(bloqueAsaArreglado)) {
  mal("el asa no recorta el arrastre a la ventana ni persiste la posición");
}
const bloqueMontarArreglado = (pestana.match(/function montarModulosBasicos\(\)[\s\S]*?\n\}/) || [])[0] || "";
if (!/caja\.izquierda - base\.izquierda/.test(bloqueMontarArreglado) ||
    !/nodo\.style\.maxHeight = caja\.alto/.test(bloqueMontarArreglado) ||
    !/guardarModulo\(instancia, \["ancho", "alto", "x", "y"\]\)/.test(bloqueMontarArreglado)) {
  mal("el tirador no conserva la arista de enfrente, no levanta max-height ni persiste el tamaño");
}
if (!/dato\.estado\.modo === "acoplado"[\s\S]{0,240}removeProperty/.test(pestana)) {
  mal("un módulo acoplado no cede su geometría en línea al CSS");
}
if (!/modo === "libre" && tieneGeometriaGuardada\(dato\)/.test(pestana)) {
  mal("al soltar sin geometría guardada se aplican 340×240 y se encoge el panel");
}

// Segunda pasada: lo que funcionaba pero estaba mal configurado o era configuración muerta.
const instanciaExplorador = paneles.instanciaModulo("explorador", "");
if (instanciaExplorador.estado.z !== 1 || instanciaExplorador.estado.ancho !== 260 ||
    instanciaExplorador.estado.alto !== 240) {
  mal("los módulos no nacen en z 1 ni con el ancho/alto que declara el registro: " +
    JSON.stringify(instanciaExplorador.estado));
}
if (/def\.z \|\| 40/.test(fuentePaneles)) {
  mal("el inicializador sigue poniendo z 40 y los módulos arrancan en la banda de diálogos");
}
if (typeof paneles.siguienteZFlotante === "function" || /siguienteZFlotante/.test(fuentePaneles)) {
  mal("siguienteZFlotante sigue exportada sin que nadie la llame");
}
for (const id of Object.keys(paneles.MODULOS)) {
  const def = paneles.MODULOS[id];
  if (Object.hasOwn(def, "claves") || Object.hasOwn(def, "esperarCaja")) {
    mal(`el registro ${id} sigue declarando claves/esperarCaja que solo usa previa-panel.js`);
  }
  if (!Array.isArray(def.modos) || typeof def.anchoPropio !== "boolean" ||
      typeof def.altoPropio !== "boolean") {
    mal(`el registro ${id} no declara los modos ni la propiedad de sus medidas`);
  }
}
if (paneles.MODULOS.explorador.modos.length || !paneles.MODULOS.compilacion.modos.includes("acoplado")) {
  mal("los modos declarados no distinguen el panel acoplable del explorador");
}
if (!/def\.anchoPropio/.test(pestana) || !/def\.anchoPref/.test(pestana)) {
  mal("el ancho preferido del registro no se aplica al módulo que es dueño de su medida");
}
if (!/removeEventListener\("pointermove", mover\)/.test(bloqueAsaArreglado)) {
  mal("el asa deja los listeners de window colgados toda la sesión");
}
const bloqueMarco = (html.match(/<div id="marco-previa"[\s\S]*?separador-previa/) || [])[0] || "";
if (/<span class="modulo-tirador"/.test(bloqueMarco)) {
  mal("#marco-previa repite los tiradores genéricos sobre los ocho .tirador-previa con ARIA");
}
if (!/id="previa-flotante-en-vez"/.test(html) ||
    !/flotanteModo === "en-vez"/.test(fuentePreviaEstado)) {
  mal("el modo en-vez sigue documentado y persistido pero sin control en la página");
}
if (/guardarClave\(f\.claves\.(modo|borde|x|y)/.test(fuentePreviaEstado)) {
  mal("las capas flotantes siguen escribiendo las claves antiguas además de las versionadas");
}
const fuenteIdioma = fs.readFileSync(path.join(__dirname, "idioma.js"), "utf8");
if (!/id="previa-flotante-en-vez"[^>]*data-i18n-title="flotante.enVez"[^>]*data-i18n-aria="flotante.enVez"/.test(html) ||
    (fuenteIdioma.match(/"flotante\.enVez"/g) || []).length < 2) {
  mal("el botón en-vez no está traducido en los dos diccionarios de idioma");
}

// Tercera pasada: separador y secciones del emulador.
if (!/GRUPOS_FILTRO|claveFiltro\(|grupoDeFiltro\(/.test(fuentePreviaEstado) ||
    /guardarClave\(CLAVE_NIVEL_FILTRO, nivelFiltro\)/.test(fuentePreviaEstado) ||
    (html.match(/data-nivel-filtro="/g) || []).length !== 16) {
  mal("el filtro de nivel sigue siendo global en lugar de uno por consola y superficie");
}
for (const [boton, panel] of [["previa-seccion-pulsos", "previa-pulsos"],
  ["previa-seccion-registro", "previa-log"], ["previa-seccion-consola", "previa-consola"],
  ["previa-seccion-terminal", "previa-terminal"],
  ["vista-seccion-pulsos", "vista-pulsos"], ["vista-seccion-registro", "vista-log"],
  ["vista-seccion-consola", "vista-consola"], ["vista-seccion-terminal", "vista-terminal"]]) {
  if (!new RegExp(`id="${boton}"[^>]*aria-controls="${panel}"`).test(html)) {
    mal(`${boton} no controla su sección ${panel}`);
  }
}
for (const seccion of ["previa-pulsos", "previa-log", "previa-consola", "previa-terminal",
  "vista-pulsos", "vista-log", "vista-consola", "vista-terminal"]) {
  if (!new RegExp(`id="${seccion}"[^>]*aria-labelledby="(previa|vista)-seccion-`).test(html)) {
    mal(`${seccion} no declara la pestaña que la etiqueta`);
  }
}
if (!/borrarClave\(claves\.arriba\)/.test(fuentePreviaEstado)) {
  mal("se sigue escribiendo la preferencia arriba aunque no haya alto propio");
}
for (const id of ["separador-previa", "tirador-previa-sur", "vista-tirador-oeste",
  "vista-tirador-sur", "previa-flotante-esquina"]) {
  const bloque = (html.match(new RegExp(`id="${id}"[^>]*`)) || [""])[0];
  if (/aria-valuemin|aria-valuemax|aria-valuenow/.test(bloque.replace(/aria-valuemin="110"|aria-valuemax="300"/g, ""))) {
    mal(`${id} repite valores ARIA que solo el JS debe calcular`);
  }
}

// En las capas flotantes, traer al frente no es solo cosa del asa: botones, teclado y primera
// carga pasan por la misma función (el hit-test en navegador se marca incierto aparte).
const bloqueConexion = (fuentePreviaEstado.match(/function conectarFlotante\(nombre\)[\s\S]*?\n  \}/) || [])[0] || "";
for (const [nombre, patron] of [
  ["asa", /asa\.addEventListener\("pointerdown"[\s\S]{0,700}traerAlFrente\(nombre\)/],
  ["minimizar", /botonMinimizar\.addEventListener\("click"[\s\S]{0,160}traerAlFrente\(nombre\)/],
  ["acoplar", /const acoplar = \(borde\) => \{[\s\S]{0,240}traerAlFrente\(nombre\)/],
  ["soltar", /botonSoltar\.addEventListener\("click"[\s\S]{0,160}traerAlFrente\(nombre\)/],
  ["teclado", /asa\.addEventListener\("keydown"[\s\S]{0,300}traerAlFrente\(nombre\)/],
  ["primera carga", /zInicial[\s\S]{0,240}traerAlFrente\(nombre\)/],
]) {
  if (!patron.test(bloqueConexion)) mal(`traerAlFrente no se llama desde ${nombre}`);
}
const bloqueAplicar = (fuentePreviaEstado.match(
  /function aplicarModoFlotante\(nombre, persistir\)[\s\S]*?\n  \}/) || [])[0] || "";
if (!/zInicial[\s\S]{0,240}traerAlFrente\(nombre\)/.test(bloqueAplicar)) {
  mal("aplicarModoFlotante no trae la capa al frente en su primera pintura");
}
omite("el z calculado real con getComputedStyle y el hit-test solo se pueden jurar en chromium, con CDP");

const esLayout = previaPanel.esRutaDeLayout;
if (!esLayout("/proyecto/res/layout/main.xml")) mal("esRutaDeLayout no reconoce res/layout");
if (!esLayout("/proyecto/res/layout-land/girado.xml")) mal("esRutaDeLayout no reconoce layout-land");
if (esLayout("/proyecto/res/values/strings.xml") || esLayout(null) || esLayout(3)) {
  mal("esRutaDeLayout acepta algo que no es un layout");
}

// Un apk soltado sobre el emulador: el tipo MIME no basta (en Linux suele llegar vacío), la
// extensión sí; y la puerta del zip rechaza con nombre lo que no es un apk antes de escribir en
// OPFS. Un zip válido pasa a `apkc preview`, que es quien dice el motivo exacto si le falta algo.
if (!previaPanel.esArchivoApk({ name: "app.apk", type: "" })) {
  mal("esArchivoApk no reconoce un .apk por la extensión");
}
if (!previaPanel.esArchivoApk({ name: "sin-extension", type: "application/vnd.android.package-archive" })) {
  mal("esArchivoApk no reconoce el tipo MIME del paquete de Android");
}
if (previaPanel.esArchivoApk({ name: "foto.png", type: "image/png" }) || previaPanel.esArchivoApk(null)) {
  mal("esArchivoApk acepta algo que no es un apk");
}
if (!previaPanel.esArchivoAAB({ name: "app.aab", type: "" }) ||
    !previaPanel.esArchivoAAB({ name: "sin-extension", type: "application/vnd.android.aab" }) ||
    previaPanel.esArchivoAAB({ name: "app.apk", type: "application/vnd.android.package-archive" }) ||
    previaPanel.esArchivoAAB(null)) {
  mal("esArchivoAAB confunde el bundle con un APK u otro fichero");
}
const apkValido = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
if (previaPanel.motivoApkInvalido(apkValido) !== "") {
  mal("motivoApkInvalido rechaza una cabecera de zip válida");
}
if (!previaPanel.motivoApkInvalido(new Uint8Array()).includes("vacío")) {
  mal("motivoApkInvalido no nombra un apk vacío");
}
if (!previaPanel.motivoApkInvalido(new Uint8Array([0x25, 0x50, 0x44, 0x46])).includes("no es un zip")) {
  mal("motivoApkInvalido no nombra un fichero que no es zip");
}
const rechazoApk = previaPanel.mensajeApkRechazado("roto.apk", new Uint8Array([0x25, 0x50, 0x44, 0x46]));
if (!rechazoApk.startsWith("no se cargó roto.apk: ") || !rechazoApk.includes("no es un zip")) {
  mal("mensajeApkRechazado no nombra el fichero y el motivo: " + rechazoApk);
}
if (previaPanel.mensajeApkRechazado("app.apk", apkValido) !== "") {
  mal("mensajeApkRechazado rechaza un apk con cabecera válida");
}

const candidatos = previaPanel.candidatosDeLayout;
const soloAbierta = candidatos({ abierta: "/proyecto/res/layout/x.xml", proyecto: "/proyecto" });
if (soloAbierta.length !== 1 || soloAbierta[0] !== "/proyecto/res/layout/x.xml") {
  mal("candidatosDeLayout no empieza por el fichero abierto: " + JSON.stringify(soloAbierta));
}
const conModelo = candidatos({ abierta: "/proyecto/src/A.java", layout: "main", proyecto: "/proyecto" });
if (conModelo[0] !== "/proyecto/res/layout/main.xml") mal("candidatosDeLayout no normaliza el nombre del layout: " + JSON.stringify(conModelo));
const conRutaModelo = candidatos({ layout: "res/layout/main.xml", proyecto: "/proyecto/" });
if (conRutaModelo[0] !== "/proyecto/res/layout/main.xml") mal("candidatosDeLayout duplica el prefijo res/: " + JSON.stringify(conRutaModelo));
const conArbol = candidatos({ layout: "main", proyecto: "/proyecto",
  nodos: ["/proyecto/res/layout/zz.xml", "/proyecto/res/layout/main.xml", "/proyecto/src/A.java"] });
if (conArbol.join(",") !== "/proyecto/res/layout/main.xml,/proyecto/res/layout/zz.xml") {
  mal("candidatosDeLayout no ordena main primero y descarta lo que no es layout: " + JSON.stringify(conArbol));
}
const borrado = candidatos({ layout: "main", proyecto: "/proyecto", nodos: ["/proyecto/res/layout/otro.xml"] });
if (borrado.join(",") !== "/proyecto/res/layout/otro.xml") {
  mal("candidatosDeLayout insiste en un layout que ya no está: " + JSON.stringify(borrado));
}
if (candidatos({ proyecto: "/proyecto", nodos: ["/proyecto/src/A.java"] }).length !== 0) {
  mal("candidatosDeLayout inventa un layout sin ninguno en el árbol");
}
// el árbol del fs trae todo el almacenamiento: un layout de otra carpeta no es de este proyecto
const ajeno = candidatos({ proyecto: "/proyecto", abierta: "/estudio/build/res/layout/main.xml",
  nodos: ["/estudio/build/res/layout/main.xml", "/proyecto/res/layout/main.xml"] });
if (ajeno.join(",") !== "/proyecto/res/layout/main.xml") {
  mal("candidatosDeLayout acepta un layout fuera del proyecto: " + JSON.stringify(ajeno));
}
// build/ es la copia generada: no se enseña como si fuera el layout que se edita
const generado = candidatos({ proyecto: "/proyecto", abierta: "/proyecto/build/res/layout/main.xml",
  nodos: ["/proyecto/build/res/layout/main.xml"] });
if (generado.length !== 0) {
  mal("candidatosDeLayout toma el layout generado de build/: " + JSON.stringify(generado));
}

// 6e. el modo «en vivo» dibuja el layout: el XML del editor se convierte en modelo con la misma
//     forma que el de `apkc preview` (pantalla + nodos con rect). Es puro y se prueba aquí.
const layoutHola = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical" android:layout_width="match_parent"
    android:layout_height="match_parent" android:gravity="center">
  <TextView android:id="@+id/saludo" android:layout_width="wrap_content"
      android:layout_height="wrap_content" android:text="@string/saludo"/>
  <Button android:id="@+id/pulsar" android:layout_width="wrap_content"
      android:layout_height="wrap_content" android:text="Pulsar"/>
</LinearLayout>`;
const enVivo = vistaXml.modeloDeLayout(layoutHola, { layout: "res/layout/main.xml", strings: { saludo: "Hello!" } });
if (!enVivo.ok) {
  mal("modeloDeLayout no convierte el layout de la plantilla: " + enVivo.error);
} else {
  const m = enVivo.modelo;
  if (m.layout !== "res/layout/main.xml" || m.aproximado !== true || m.nodos !== 3 ||
      m.pantalla.ancho !== 360 || m.pantalla.alto !== 640) {
    mal("modeloDeLayout pierde la cabecera del modelo: " + JSON.stringify({ layout: m.layout, nodos: m.nodos, pantalla: m.pantalla }));
  }
  if (m.raiz.tipo !== "LinearLayout" || m.raiz.rect.ancho !== 360 || m.raiz.rect.alto !== 640) {
    mal("la raíz no ocupa la pantalla: " + JSON.stringify(m.raiz.rect));
  }
  const [texto, boton] = m.raiz.hijos;
  if (texto.tipo !== "TextView" || texto.id !== "id/saludo" || texto.texto !== "Hello!") {
    mal("el TextView no resuelve @string ni @+id: " + JSON.stringify(texto));
  }
  if (boton.tipo !== "Button" || boton.texto !== "Pulsar" || boton.rect.alto !== 48) {
    mal("el Button no se mide con su alto: " + JSON.stringify(boton));
  }
  // gravity=center del LinearLayout vertical: cada hijo centrado en horizontal y la pila centrada.
  // «Hello!» resuelto mide 6×8+16=64 dp y «Pulsar» 64 dp con 48 de alto: los dos quedan
  // centrados en x=148. Ya no hay minWidth de 88 dp inventado.
  if (texto.rect.y !== 284 || boton.rect.y !== 308 ||
      Math.round(texto.rect.x) !== 148 || Math.round(boton.rect.x) !== 148) {
    mal("gravity/centrado del LinearLayout no se aplica: " + JSON.stringify({ texto: texto.rect, boton: boton.rect }));
  }
  if (texto.rect.alto !== 24 || Math.round(texto.rect.ancho) !== 64 ||
      boton.rect.alto !== 48 || Math.round(boton.rect.ancho) !== 64) {
    mal("el editor no mide como apkc preview: " + JSON.stringify({ texto: texto.rect, boton: boton.rect }));
  }
  for (const nodo of [texto, boton]) {
    if (nodo.rect.x < 0 || nodo.rect.y < 0 || nodo.rect.x + nodo.rect.ancho > 361 ||
        nodo.rect.y + nodo.rect.alto > 641) mal("un nodo se sale de la pantalla: " + JSON.stringify(nodo.rect));
  }
}

// pesos: dos hijos 0dp con weight 1 en un LinearLayout horizontal se reparten la mitad
const conPesos = vistaXml.modeloDeLayout(`<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:orientation="horizontal" android:layout_width="match_parent" android:layout_height="match_parent">
  <TextView android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:text="A"/>
  <TextView android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:text="B"/>
</LinearLayout>`);
if (!conPesos.ok || conPesos.modelo.raiz.hijos.map((h) => Math.round(h.rect.ancho)).join(",") !== "180,180") {
  mal("layout_weight no reparte el ancho: " + JSON.stringify(conPesos.ok ? conPesos.modelo.raiz.hijos.map((h) => h.rect) : conPesos));
}

// padding en el contenedor y margen en el hijo
const conMargen = vistaXml.modeloDeLayout(`<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:layout_width="match_parent" android:layout_height="match_parent" android:padding="8dp">
  <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
    android:layout_margin="4dp" android:text="x"/>
</FrameLayout>`);
if (!conMargen.ok) {
  mal("modeloDeLayout no lee padding/margen: " + conMargen.error);
} else {
  const hijo = conMargen.modelo.raiz.hijos[0];
  if (Math.round(hijo.rect.x) !== 12 || Math.round(hijo.rect.ancho) !== 336) {
    mal("padding/margen no desplazan al hijo: " + JSON.stringify(hijo.rect));
  }
}

// @string sin resolver y entidades: el modelo no inventa texto y cuenta lo que falta
const sinString = vistaXml.modeloDeLayout(`<TextView xmlns:android="http://schemas.android.com/apk/res/android"
  android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="@string/nada"/>`);
if (!sinString.ok || sinString.modelo.raiz.texto !== "" || sinString.modelo.sinStrings !== 1) {
  mal("modeloDeLayout no cuenta los @string sin resolver: " + JSON.stringify(sinString));
}
const conEntidades = vistaXml.modeloDeLayout(`<TextView xmlns:android="http://schemas.android.com/apk/res/android"
  android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="A &amp; B &lt;x&gt;"/>`);
if (!conEntidades.ok || conEntidades.modelo.raiz.texto !== "A & B <x>") {
  mal("modeloDeLayout no decodifica las entidades del texto: " + JSON.stringify(conEntidades.modelo && conEntidades.modelo.raiz.texto));
}

// un XML a medias no produce modelo: el panel conserva el último render bueno
for (const [nombre, roto] of [
  ["etiqueta sin cerrar", "<LinearLayout><TextView android:text=\"x\""],
  ["cierre que no toca", "<LinearLayout></FrameLayout>"],
  ["sin etiquetas", "android:text=\"x\""],
  ["comentario abierto", "<LinearLayout><!-- hola"],
]) {
  const r = vistaXml.modeloDeLayout(roto);
  if (r.ok !== false || !r.error) mal("modeloDeLayout acepta un XML roto (" + nombre + "): " + JSON.stringify(r));
}
const conLinea = vistaXml.modeloDeLayout("<LinearLayout>\n<TextView\nandroid:text=\"x\"");
if (conLinea.ok !== false || !(conLinea.linea >= 1)) {
  mal("modeloDeLayout no dice la línea del XML roto: " + JSON.stringify(conLinea));
}

// 6e-bis. un tipo propio TOTALMENTE CUALIFICADO cuenta como contenedor por declaración: el editor
// no resuelve la herencia de Java, así que se dibuja como lineal para que sus hijos se repartan.
// Falsificación: si se apaga el reconocimiento, los hijos vuelven a apilarse en (0,0) y esta
// comprobación falla con ese síntoma, que es el que dejó abierto el frente de la vista propia.
const layoutPropia = `<?xml version="1.0" encoding="utf-8"?>
<com.ejemplo.lienzo.Lienzo xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/lienzo"
    android:layout_width="match_parent"
    android:layout_height="match_parent">
    <TextView android:id="@+id/uno" android:layout_width="wrap_content"
        android:layout_height="wrap_content" android:text="Uno"/>
    <Button android:id="@+id/dos" android:layout_width="wrap_content"
        android:layout_height="wrap_content" android:text="Dos"/>
</com.ejemplo.lienzo.Lienzo>`;
const propia = vistaXml.modeloDeLayout(layoutPropia, { layout: "res/layout/main.xml" });
if (!propia.ok) {
  mal("modeloDeLayout no lee un layout de vista propia: " + propia.error);
} else {
  const raiz = propia.modelo.raiz;
  if (raiz.tipo !== "Lienzo" || raiz.contenedor !== "lineal") {
    mal("un tipo propio cualificado no se reconoce como contenedor: " +
      JSON.stringify({ tipo: raiz.tipo, contenedor: raiz.contenedor }));
  }
  const [uno, dos] = raiz.hijos;
  if (uno.rect.y === 0 && dos.rect.y === 0) {
    mal("los hijos de un tipo propio se apilan en el origen: " + JSON.stringify([uno.rect, dos.rect]));
  }
  if (dos.rect.y !== uno.rect.alto) {
    mal("los hijos de un tipo propio no se reparten en vertical: " + JSON.stringify([uno.rect, dos.rect]));
  }
  const capas = vistaPrevia.nodosAplanados(propia.modelo).map((p) => p.nodo.tipo);
  if (capas.join(",") !== "Lienzo,TextView,Button") {
    mal("el modelo no refleja la jerarquía de la vista propia: " + capas.join(","));
  }
}
// el editor acepta hijos en el contenedor propio y los deja en la posición pedida
const enPropia = layoutEditor.insertarElemento(layoutPropia, { tipo: "Button", padre: [], indice: 0 });
if (!enPropia.ok) {
  mal("el editor no admite hijos en un contenedor propio: " + enPropia.error);
} else {
  const modeloPropia = vistaXml.modeloDeLayout(enPropia.xml);
  const hijosPropia = modeloPropia.ok ? modeloPropia.modelo.raiz.hijos : [];
  if (JSON.stringify(enPropia.ruta) !== "[0]" || !hijosPropia[0] || hijosPropia[0].tipo !== "Button" ||
      hijosPropia.length !== 3) {
    mal("el hijo soltado en un contenedor propio no entra en su posición: " +
      JSON.stringify({ ruta: enPropia.ruta, tipos: hijosPropia.map((h) => h.tipo) }));
  }
  if (hijosPropia[0] && hijosPropia[1] && hijosPropia[0].rect.y === hijosPropia[1].rect.y) {
    mal("el hijo nuevo del contenedor propio se apila sobre el primero en el origen");
  }
}
// una vista del framework escrita con su paquete no es un contenedor: manda el nombre simple
if (vistaXml.tipoDeContenedor("android.widget.TextView") !== "") {
  mal("un TextView cualificado se confunde con un contenedor");
}
const textoPropio = `<android.widget.TextView xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="x"/>`;
const enTextoPropio = layoutEditor.insertarElemento(textoPropio, { tipo: "Button" });
if (enTextoPropio.ok || !/no es un contenedor/.test(String(enTextoPropio.error))) {
  mal("el editor mete un hijo en un TextView cualificado: " +
    (enTextoPropio.error || enTextoPropio.xml));
}
// sin cualificar, un nombre desconocido sigue siendo hoja: no se inventa un contenedor
if (vistaXml.tipoDeContenedor("Lienzo") !== "") {
  mal("un tipo desconocido sin paquete se trata como contenedor");
}
// la precedencia es del PAQUETE, no del sufijo: `MiLayout` cualificado reparte aunque acabe en
// «Layout», y el mismo nombre sin paquete sigue siendo hoja porque la herencia no se adivina.
if (vistaXml.tipoDeContenedor("com.ejemplo.MiLayout") !== "lineal") {
  mal("un tipo cualificado que acaba en Layout no se reconoce como contenedor: " +
    vistaXml.tipoDeContenedor("com.ejemplo.MiLayout"));
}
if (vistaXml.tipoDeContenedor("MiLayout") !== "") {
  mal("un tipo sin paquete que acaba en Layout se adivina contenedor: " +
    vistaXml.tipoDeContenedor("MiLayout"));
}
// el modelo con raíz `com.ejemplo.MiLinearLayout` reparte a sus hijos: es el caso que el sufijo
// `Layout` tumbaba al evaluarse antes que el paquete.
const layoutMiLineal = `<com.ejemplo.MiLinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent">
    <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Uno"/>
    <Button android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Dos"/>
</com.ejemplo.MiLinearLayout>`;
const miLineal = vistaXml.modeloDeLayout(layoutMiLineal);
if (!miLineal.ok) {
  mal("modeloDeLayout no lee una raíz MiLinearLayout: " + miLineal.error);
} else {
  const raiz = miLineal.modelo.raiz;
  const [uno, dos] = raiz.hijos;
  if (raiz.contenedor !== "lineal" || !uno || !dos || dos.rect.y !== uno.rect.alto) {
    mal("la raíz MiLinearLayout no reparte a sus hijos: " +
      JSON.stringify({ contenedor: raiz.contenedor, uno: uno && uno.rect, dos: dos && dos.rect }));
  }
}

// 6b-bis. el editor de layout del modo editar: añadir, mover, reordenar y borrar son operaciones
// de TEXTO sobre el XML. Se prueban aquí porque son puras; que el panel las aplique con el canvas
// y el undo tree se conduce en `prueba-pestana.js`.
const layoutBase = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="Hola"/>
</LinearLayout>
`;
const insertado = layoutEditor.insertarElemento(layoutBase, { tipo: "Button" });
if (!insertado.ok) mal("el editor de layout no añade un Button: " + insertado.error);
else {
  if (!/<Button\b/.test(insertado.xml) || !/@\+id\/boton\b/.test(insertado.xml)) {
    mal("el Button añadido no trae su id: " + insertado.xml.slice(-240));
  }
  if (!/android:layout_width="wrap_content"/.test(insertado.xml) || !/android:text="Boton"/.test(insertado.xml)) {
    mal("el Button añadido no trae wrap_content y texto");
  }
  const modeloInsertado = vistaXml.modeloDeLayout(insertado.xml);
  if (!modeloInsertado.ok) mal("el XML con el Button añadido no se puede analizar: " + modeloInsertado.error);
  else {
    const boton = modeloInsertado.modelo.raiz.hijos.find((h) => h.tipo === "Button");
    if (!boton || boton.id !== "id/boton" || boton.texto !== "Boton") {
      mal("el modelo en vivo no ve el Button añadido: " + JSON.stringify(modeloInsertado.modelo.raiz.hijos.map((h) => h.tipo)));
    }
  }
  const otro = layoutEditor.insertarElemento(insertado.xml, { tipo: "Button" });
  if (!otro.ok || otro.id !== "boton2" || !/@\+id\/boton2/.test(otro.xml)) {
    mal("el segundo Button no recibe un id libre: " + otro.id);
  }
  const contenedor = layoutEditor.insertarElemento(layoutBase, { tipo: "FrameLayout" });
  // el contenedor entra SOLO: sin el TextView «Texto» que se veía primero y parecía el insertado
  if (!contenedor.ok || !/<FrameLayout\b/.test(contenedor.xml) ||
      (contenedor.xml.match(/<TextView\b/g) || []).length !== 1) {
    mal("el FrameLayout añadido no entra solo, sin un TextView dentro: " +
      (contenedor.error || contenedor.xml));
  }
}
const conMarco = `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <TextView
        android:id="@+id/uno"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_gravity="center"
        android:text="Uno"/>

    <TextView
        android:id="@+id/dos"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="Dos"/>
</FrameLayout>
`;
const movido = layoutEditor.moverEnMarco(conMarco, [1], { izquierda: 40, arriba: 24 });
if (!movido.ok || !/android:layout_marginLeft="40dp"/.test(movido.xml) ||
    !/android:layout_marginTop="24dp"/.test(movido.xml)) {
  mal("mover en un marco no escribe los márgenes: " + (movido.error || movido.xml));
} else {
  const m = vistaXml.modeloDeLayout(movido.xml);
  const dos = m.ok ? m.modelo.raiz.hijos[1] : null;
  if (!dos || dos.rect.x !== 40 || dos.rect.y !== 24) {
    mal("el margen escrito no coloca el nodo donde se arrastró: " + JSON.stringify(dos && dos.rect));
  }
}
const sinGravedad = layoutEditor.moverEnMarco(conMarco, [0], { izquierda: 8, arriba: 6 });
if (!sinGravedad.ok || /layout_gravity/.test(sinGravedad.xml)) {
  mal("mover no quita layout_gravity: el margen no se aplicaría");
}
const ordenado = layoutEditor.reordenarHijo(conMarco, [0], 1);
if (!ordenado.ok || !ordenado.cambio) mal("no reordena dos hijos del mismo LinearLayout/marco: " + ordenado.error);
else {
  const m = vistaXml.modeloDeLayout(ordenado.xml);
  const ids = m.ok ? m.modelo.raiz.hijos.map((h) => h.id) : [];
  if (ids.join(",") !== "id/dos,id/uno") mal("reordenar no cambia el orden del XML: " + ids.join(","));
}
const quitado = layoutEditor.borrarElemento(conMarco, [1]);
if (!quitado.ok || /id\/dos/.test(quitado.xml) || !vistaXml.modeloDeLayout(quitado.xml).ok) {
  mal("borrar un nodo no deja el XML válido sin él: " + (quitado.error || ""));
}
if (layoutEditor.borrarElemento(conMarco, []).ok) mal("el editor de layout deja borrar la raíz");
if (layoutEditor.insertarElemento("<LinearLayout>", { tipo: "Button" }).ok) {
  mal("el editor de layout acepta un XML roto para añadir");
}
const raizVacia = "<FrameLayout xmlns:android=\"http://schemas.android.com/apk/res/android\" " +
  "android:layout_width=\"match_parent\" android:layout_height=\"match_parent\" />";
const enVacia = layoutEditor.insertarElemento(raizVacia, { tipo: "TextView" });
if (!enVacia.ok || !vistaXml.modeloDeLayout(enVacia.xml).ok || !/<TextView\b/.test(enVacia.xml)) {
  mal("añadir sobre una raíz autocerrada no abre la etiqueta: " + (enVacia.error || enVacia.xml));
}

// 6b-quater. Todos los tipos de la paleta entran COMO EL TIPO PEDIDO y solos. El caso que confundió
// al usuario: un LinearLayout metía un TextView «Texto» dentro y se veía primero. Además, el tamaño
// con el que entra cada tipo es el mismo que pinta el indicador de destino (`tamanoDeTipo`).
const tablaTipos = [];
for (const tipo of layoutEditor.tiposDisponibles()) {
  const r = layoutEditor.insertarElemento(layoutBase, { tipo });
  const modelo = r.ok ? vistaXml.modeloDeLayout(r.xml) : { ok: false };
  const nodo = modelo.ok ? (() => {
    let n = modelo.modelo.raiz;
    for (const i of r.ruta || []) n = n && (n.hijos || [])[i];
    return n || null;
  })() : null;
  const tamano = layoutEditor.tamanoDeTipo(tipo);
  tablaTipos.push({ tipo, ruta: r.ruta, nodo: nodo ? nodo.tipo : null,
    hijos: nodo ? (nodo.hijos || []).length : -1,
    ancho: nodo && nodo.rect ? nodo.rect.ancho : null,
    alto: nodo && nodo.rect ? nodo.rect.alto : null });
  if (!r.ok || !modelo.ok || !nodo) {
    mal("el tipo " + tipo + " no entra en el layout: " + (r.error || "sin nodo"));
    continue;
  }
  if (nodo.tipo !== tipo) {
    mal("la paleta inserta " + nodo.tipo + " cuando se pide " + tipo);
  }
  if (tamano && (Math.abs(nodo.rect.ancho - tamano.ancho) > 0.5 ||
      Math.abs(nodo.rect.alto - tamano.alto) > 0.5)) {
    mal("el tamaño del indicador de " + tipo + " no es el del nodo: " +
      JSON.stringify({ indicador: tamano, nodo: { ancho: nodo.rect.ancho, alto: nodo.rect.alto } }));
  }
  if (layoutEditor.infoTipo(tipo).contenedor && (nodo.hijos || []).length) {
    mal("el contenedor " + tipo + " entra con hijos: " +
      nodo.hijos.map((h) => h.tipo).join(","));
  }
}
console.log("tipos de la paleta: " + tablaTipos.map((f) => f.tipo + "→" + f.nodo +
  " " + f.ancho + "×" + f.alto + (f.hijos ? " (" + f.hijos + " hijos)" : "")).join(", "));

// 6b-quinquies. soltar un tipo de la paleta en el dibujo: entra en el contenedor de la ruta, en la
// posición pedida y, si es un marco, con los márgenes del punto. Es el gesto que conduce
// `prueba-pestana.js`; aquí se prueba el texto que devuelve.
const conAnidado = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <FrameLayout
        android:id="@+id/marco"
        android:layout_width="match_parent"
        android:layout_height="wrap_content">

        <TextView
            android:id="@+id/uno"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="Uno"/>
    </FrameLayout>

    <TextView
        android:id="@+id/dos"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="Dos"/>
</LinearLayout>
`;
const soltadoEnMarco = layoutEditor.insertarElemento(conAnidado, {
  tipo: "Button", padre: [0], indice: 0, margen: { izquierda: 40, arriba: 24 },
});
if (!soltadoEnMarco.ok) {
  mal("el tipo soltado en un marco no se añade: " + soltadoEnMarco.error);
} else if (JSON.stringify(soltadoEnMarco.ruta) !== "[0,0]") {
  mal("el tipo soltado en un marco no devuelve su ruta: " + JSON.stringify(soltadoEnMarco.ruta));
} else {
  const modeloAnidado = vistaXml.modeloDeLayout(soltadoEnMarco.xml);
  const botonMarco = modeloAnidado.ok ? modeloAnidado.modelo.raiz.hijos[0].hijos[0] : null;
  if (!botonMarco || botonMarco.tipo !== "Button" || !botonMarco.rect ||
      botonMarco.rect.x !== 40 || botonMarco.rect.y !== 24) {
    mal("soltar en un marco no coloca el nodo en el punto: " +
      JSON.stringify(botonMarco && { tipo: botonMarco.tipo, rect: botonMarco.rect }));
  }
  if (!/android:layout_marginLeft="40dp"/.test(soltadoEnMarco.xml) ||
      !/android:layout_marginTop="24dp"/.test(soltadoEnMarco.xml)) {
    mal("soltar en un marco no escribe los márgenes del punto");
  }
}
const soltadoEnLineal = layoutEditor.insertarElemento(conAnidado, { tipo: "Button", indice: 0 });
if (!soltadoEnLineal.ok) {
  mal("el tipo soltado en un lineal no se añade: " + soltadoEnLineal.error);
} else {
  const modeloLineal = vistaXml.modeloDeLayout(soltadoEnLineal.xml);
  const primero = modeloLineal.ok ? modeloLineal.modelo.raiz.hijos[0] : null;
  if (!primero || primero.tipo !== "Button" || JSON.stringify(soltadoEnLineal.ruta) !== "[0]") {
    mal("soltar en un lineal no respeta la posición pedida: " +
      JSON.stringify({ tipo: primero && primero.tipo, ruta: soltadoEnLineal.ruta }));
  }
}
const soltadoEnTexto = layoutEditor.insertarElemento(conAnidado, { tipo: "Button", padre: [1] });
if (soltadoEnTexto.ok || !/no es un contenedor/.test(String(soltadoEnTexto.error))) {
  mal("el editor de layout mete un hijo en un TextView: " + (soltadoEnTexto.error || soltadoEnTexto.xml));
}
const soltadoEnRutaMala = layoutEditor.insertarElemento(conAnidado, { tipo: "Button", padre: [7] });
if (soltadoEnRutaMala.ok) mal("el editor de layout acepta una ruta de padre que no existe");

// 6b-ter. las propiedades de un nodo: se leen y se escriben sobre el texto, con entidades, ids,
// colores y la orientación de la raíz. Todo puro; el panel solo pone los campos.
const conProps = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="#101010">

    <TextView
        android:id="@+id/saludo"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="A &amp; B"
        android:textColor="#ff0000"/>
</LinearLayout>
`;
const propsTexto = layoutEditor.leerPropiedades(conProps, [0]);
if (!propsTexto.ok || propsTexto.tipo !== "TextView" || propsTexto.raiz !== false) {
  mal("leerPropiedades no ve el TextView: " + JSON.stringify(propsTexto));
} else if (propsTexto.valores["android:text"] !== "A & B" ||
    propsTexto.valores["android:id"] !== "@+id/saludo" ||
    propsTexto.valores["android:textColor"] !== "#ff0000") {
  mal("leerPropiedades no devuelve los valores del XML: " + JSON.stringify(propsTexto.valores));
}
const propsRaiz = layoutEditor.leerPropiedades(conProps, []);
if (!propsRaiz.ok || propsRaiz.raiz !== true || propsRaiz.tipo !== "LinearLayout" ||
    propsRaiz.valores["android:orientation"] !== "vertical" ||
    propsRaiz.valores["android:background"] !== "#101010") {
  mal("leerPropiedades no lee la raíz y su orientación: " + JSON.stringify(propsRaiz));
}
const textoEscrito = layoutEditor.escribirPropiedad(conProps, [0], "android:text", "Hola <tú> & yo");
if (!textoEscrito.ok || textoEscrito.valor !== "Hola <tú> & yo" ||
    !/android:text="Hola &lt;tú&gt; &amp; yo"/.test(textoEscrito.xml)) {
  mal("escribirPropiedad no escapa el texto: " + (textoEscrito.error || textoEscrito.xml));
} else {
  const m = vistaXml.modeloDeLayout(textoEscrito.xml);
  if (!m.ok || m.modelo.raiz.hijos[0].texto !== "Hola <tú> & yo") {
    mal("el texto escapado no vuelve igual al modelo: " + JSON.stringify(m.modelo && m.modelo.raiz.hijos[0].texto));
  }
}
const idEscrito = layoutEditor.escribirPropiedad(conProps, [0], "android:id", "@id/viejo");
if (!idEscrito.ok || !/android:id="@\+id\/viejo"/.test(idEscrito.xml)) {
  mal("escribirPropiedad no normaliza el id a @+id: " + (idEscrito.error || idEscrito.xml));
}
if (layoutEditor.escribirPropiedad(conProps, [0], "android:id", "1 dos").ok) {
  mal("escribirPropiedad acepta un id que no es un identificador");
}
const clickXml = layoutEditor.escribirPropiedad(conProps, [0], "android:onClick", "sumar");
if (!clickXml.ok || !/android:onClick="sumar"/.test(clickXml.xml) ||
    layoutEditor.leerPropiedades(clickXml.xml, [0]).valores["android:onClick"] !== "sumar") {
  mal("la ficha XML no lee/escribe android:onClick: " + (clickXml.error || clickXml.xml));
}
const clickSinId = layoutEditor.escribirPropiedad(conProps, [], "android:onClick", "sumar");
if (!clickSinId.ok || !/android:onClick="sumar"/.test(clickSinId.xml)) {
  mal("android:onClick se rechazó en una vista sin id, aunque Android identifica la vista en runtime");
}
const colorEscrito = layoutEditor.escribirPropiedad(conProps, [0], "android:background", "#00ff00");
if (!colorEscrito.ok) mal("escribirPropiedad rechaza un color #RRGGBB: " + colorEscrito.error);
else {
  const m = vistaXml.modeloDeLayout(colorEscrito.xml);
  const hijo = m.ok ? m.modelo.raiz.hijos[0] : null;
  if (!hijo || hijo.fondo !== "#00ff00" || hijo.colorTexto !== "#ff0000") {
    mal("el color escrito no llega al modelo en vivo: " + JSON.stringify(hijo && { f: hijo.fondo, t: hijo.colorTexto }));
  }
}
if (layoutEditor.escribirPropiedad(conProps, [0], "android:background", "rojo").ok) {
  mal("escribirPropiedad acepta «rojo» como color");
}
const conRef = vistaXml.modeloDeLayout(
  '<TextView xmlns:android="http://schemas.android.com/apk/res/android" ' +
  'android:background="@color/marca" android:textColor="#80ff0000" android:text="x"/>',
  { colores: { marca: "#123456" } });
if (!conRef.ok || conRef.modelo.raiz.fondo !== "#123456" ||
    conRef.modelo.raiz.colorTexto !== "#ff000080") {
  mal("el modelo en vivo no resuelve @color ni reordena el alfa: " +
    JSON.stringify(conRef.modelo && { f: conRef.modelo.raiz.fondo, t: conRef.modelo.raiz.colorTexto }));
}
const dimensionEscrita = layoutEditor.escribirPropiedad(conProps, [0], "android:layout_width", "match_parent");
if (!dimensionEscrita.ok || !/android:layout_width="match_parent"/.test(dimensionEscrita.xml)) {
  mal("escribirPropiedad no escribe match_parent: " + (dimensionEscrita.error || ""));
}
if (layoutEditor.escribirPropiedad(conProps, [0], "android:layout_width", "ancho").ok) {
  mal("escribirPropiedad acepta «ancho» como dimensión");
}
const pesoEscrito = layoutEditor.escribirPropiedad(conProps, [0], "android:layout_weight", "2");
if (!pesoEscrito.ok || !/android:layout_weight="2"/.test(pesoEscrito.xml)) {
  mal("escribirPropiedad no escribe el peso: " + (pesoEscrito.error || ""));
}
if (layoutEditor.escribirPropiedad(conProps, [0], "android:layout_weight", "-1").ok) {
  mal("escribirPropiedad acepta un peso negativo");
}
const gravedadEscrita = layoutEditor.escribirPropiedad(conProps, [0], "android:gravity", "center|right");
if (!gravedadEscrita.ok || !/android:gravity="center\|right"/.test(gravedadEscrita.xml)) {
  mal("escribirPropiedad no escribe la gravedad: " + (gravedadEscrita.error || ""));
}
if (layoutEditor.escribirPropiedad(conProps, [0], "android:gravity", "centro").ok) {
  mal("escribirPropiedad acepta una gravedad inventada");
}
const orientacionEscrita = layoutEditor.escribirPropiedad(conProps, [], "android:orientation", "horizontal");
if (!orientacionEscrita.ok) mal("escribirPropiedad no cambia la orientación de la raíz: " + orientacionEscrita.error);
else {
  const m = vistaXml.modeloDeLayout(orientacionEscrita.xml);
  if (!m.ok || vistaXml.atributoLocal(m.modelo.raiz.atributos, "orientation") !== "horizontal") {
    mal("la orientación escrita no llega a la raíz del modelo");
  }
}
const desconocida = layoutEditor.escribirPropiedad(conProps, [0], "android:style", "x");
if (desconocida.ok || !/propiedad desconocida/.test(desconocida.error)) {
  mal("escribirPropiedad no rechaza por nombre una propiedad desconocida");
}

// 6b-sexies. `enabled` se lee y se escribe aunque no se ofrezca en la ficha: es `inactiva`,
// porque en una vista del layout nadie consume lo que escribe (solo lo consulta el emulador
// en el manifiesto), pero retirar la lectura o la escritura rompería XML que ya lo trae (O7).
const conEnabled = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <Button
        android:id="@+id/aceptar"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:enabled="false"/>
</LinearLayout>
`;
const propsEnabled = layoutEditor.leerPropiedades(conEnabled, [0]);
if (!propsEnabled.ok || propsEnabled.valores["android:enabled"] !== "false") {
  mal("leerPropiedades no lee android:enabled: " + JSON.stringify(propsEnabled.valores || propsEnabled));
}
if ((propsEnabled.propiedades || []).some((p) => p.nombre === "android:enabled")) {
  mal("la ficha ofrece android:enabled aunque nadie lo consume en una vista del layout");
}
const enabledEscrito = layoutEditor.escribirPropiedad(conEnabled, [0], "android:enabled", "true");
if (!enabledEscrito.ok || !/android:enabled="true"/.test(enabledEscrito.xml)) {
  mal("escribirPropiedad no escribe android:enabled: " + (enabledEscrito.error || enabledEscrito.xml));
}
if (layoutEditor.escribirPropiedad(conEnabled, [0], "android:enabled", "quizá").ok) {
  mal("escribirPropiedad acepta un valor no booleano en android:enabled");
}

// 6b-septies. la imagen de un ImageView: `android:src` se valida (proyecto o framework),
// `contentDescription` se escribe escapado y la lista de iconos es la de API 34.
const conImagen = `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <ImageView
        android:id="@+id/foto"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:src="@drawable/retrato"/>
</FrameLayout>
`;
const propsImg = layoutEditor.leerPropiedades(conImagen, [0]);
if (!propsImg.ok || propsImg.valores["android:src"] !== "@drawable/retrato") {
  mal("leerPropiedades no lee android:src: " + JSON.stringify(propsImg.valores || propsImg));
}
const nombresImg = (propsImg.propiedades || []).map((p) => p.nombre);
if (nombresImg.indexOf("android:src") < 0 ||
  nombresImg.indexOf("android:contentDescription") >= 0) {
  // contentDescription sigue leyéndose y escribiéndose, pero no se ofrece: no tiene consumidor
  // en el pintor ni en el modelo (auditoría de la matriz tipo × propiedad, O7).
  mal("la ficha de una imagen debe ofrecer src y NO contentDescription: " + nombresImg.join(","));
}
if ((layoutEditor.leerPropiedades(conProps, [0]).propiedades || [])
  .some((p) => p.nombre === "android:src")) {
  mal("la ficha de un TextView ofrece android:src");
}

const srcSistema = layoutEditor.escribirPropiedad(conImagen, [0], "android:src",
  "@android:drawable/ic_delete");
if (!srcSistema.ok || !/android:src="@android:drawable\/ic_delete"/.test(srcSistema.xml)) {
  mal("escribirPropiedad no escribe un icono del sistema: " + (srcSistema.error || srcSistema.xml));
}
const srcProyecto = layoutEditor.escribirPropiedad(conImagen, [0], "android:src", "@drawable/otra");
if (!srcProyecto.ok || !/android:src="@drawable\/otra"/.test(srcProyecto.xml)) {
  mal("escribirPropiedad no escribe un drawable del proyecto: " + (srcProyecto.error || srcProyecto.xml));
}
if (layoutEditor.escribirPropiedad(conImagen, [0], "android:src", "foto.png").ok) {
  mal("escribirPropiedad acepta un nombre suelto como android:src");
}
const descImagen = layoutEditor.escribirPropiedad(conImagen, [0], "android:contentDescription",
  "Retrato & fondo");
if (!descImagen.ok || !/android:contentDescription="Retrato &amp; fondo"/.test(descImagen.xml)) {
  mal("escribirPropiedad no escribe contentDescription escapado: " +
    (descImagen.error || descImagen.xml));
}
const modeloImagen = vistaXml.modeloDeLayout(conImagen);
const imgModelo = modeloImagen.ok ? modeloImagen.modelo.raiz.hijos[0] : null;
if (!imgModelo || imgModelo.recurso !== "@drawable/retrato") {
  mal("el modelo en vivo no conserva android:src: " +
    JSON.stringify(imgModelo && imgModelo.recurso));
}
const iconos = layoutEditor.iconosSistema();
if (iconos.join(",") !== "ic_delete,ic_info,ic_menu_add,ic_menu_camera,ic_menu_delete," +
    "ic_menu_edit,ic_menu_gallery,ic_menu_help,ic_menu_search,ic_menu_share") {
  mal("la lista de iconos del sistema cambió sin volver a medirla contra API 34: " + iconos.join(","));
}
if (!iconos.every((n) => /^ic_[a-z0-9_]+$/.test(n))) {
  mal("la lista de iconos del sistema tiene un nombre que no es un recurso de framework");
}

// 6b-octies. el filtro `soloPista` se ejecuta en los dos sentidos: un TextView NO ofrece
// `hint` ni `textColorHint` (no son campos de entrada), y un EditText sí los ofrece. Sin la
// segunda mitad, quitar el filtro entero dejaría la primera a salvo de la regresión inversa.
const nombresTexto = (propsTexto.propiedades || []).map((p) => p.nombre);
if (nombresTexto.some((n) => n === "android:hint" || n === "android:textColorHint")) {
  mal("la ficha de un TextView ofrece hint/textColorHint: " + nombresTexto.join(","));
}
const conPista = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <EditText
        android:id="@+id/entrada"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:hint="Escribe aquí"/>
</LinearLayout>
`;
const propsPista = layoutEditor.leerPropiedades(conPista, [0]);
const nombresPista = (propsPista.propiedades || []).map((p) => p.nombre);
if (!propsPista.ok || !nombresPista.includes("android:hint") ||
    !nombresPista.includes("android:textColorHint")) {
  mal("la ficha de un EditText no ofrece hint/textColorHint: " +
    JSON.stringify(propsPista.valores || propsPista));
}

// el tipo del layout raíz: se conservan atributos e hijos; RelativeLayout se rechaza por nombre
const aMarco = layoutEditor.cambiarTipoRaiz(conProps, "FrameLayout");
if (!aMarco.ok || !/<FrameLayout\b/.test(aMarco.xml) || /<LinearLayout\b/.test(aMarco.xml) ||
    !/<TextView\b/.test(aMarco.xml) || /android:orientation/.test(aMarco.xml)) {
  mal("cambiarTipoRaiz no pasa a FrameLayout conservando los hijos: " + (aMarco.error || aMarco.xml));
}
const aLineal = aMarco.ok ? layoutEditor.cambiarTipoRaiz(aMarco.xml, "LinearLayout") : aMarco;
if (!aLineal.ok || !/android:orientation="vertical"/.test(aLineal.xml)) {
  mal("cambiarTipoRaiz no vuelve a LinearLayout con orientación: " + (aLineal.error || ""));
}
const relativo = layoutEditor.cambiarTipoRaiz(conProps, "RelativeLayout");
if (relativo.ok || relativo.rechazado !== "RelativeLayout" || !/RelativeLayout/.test(relativo.error)) {
  mal("cambiarTipoRaiz no rechaza RelativeLayout por su nombre: " + JSON.stringify(relativo));
}
const desdeRelativo = layoutEditor.cambiarTipoRaiz(
  '<RelativeLayout xmlns:android="http://schemas.android.com/apk/res/android"/>', "LinearLayout");
if (desdeRelativo.ok) mal("cambiarTipoRaiz acepta cambiar una raíz que no es lineal ni marco");

// la paleta: ordenada, sin duplicados, cada tipo deja un XML válido y avisa si el dibujo no lo imita
const paleta = layoutEditor.tiposDisponibles();
const requeridos = ["TextView", "Button", "ImageView", "ImageButton", "EditText", "CheckBox",
  "RadioButton", "Switch", "ProgressBar", "SeekBar", "View", "LinearLayout", "FrameLayout",
  "RelativeLayout", "ScrollView", "TableLayout", "GridLayout", "Space"];
if (new Set(paleta).size !== paleta.length) mal("la paleta repite tipos: " + paleta.join(","));
for (const tipo of requeridos) if (!paleta.includes(tipo)) mal("la paleta no ofrece " + tipo);
for (const tipo of paleta) {
  const info = layoutEditor.infoTipo(tipo);
  if (!info || info.tipo !== tipo) mal("infoTipo no describe " + tipo);
  const insertado2 = layoutEditor.insertarElemento(layoutBase, { tipo });
  if (!insertado2.ok) mal("la paleta no puede añadir " + tipo + ": " + insertado2.error);
  else if (!vistaXml.modeloDeLayout(insertado2.xml).ok) mal("el XML de " + tipo + " no se analiza");
}
if (layoutEditor.infoTipo("CheckBox").aviso === "" || layoutEditor.infoTipo("TextView").aviso !== "") {
  mal("la paleta no marca con aviso los tipos que el dibujo no imita");
}

// el bloque que emite el intérprete: capturas en orden, avisos aparte, cuentas y error tolerantes
const ejecucionContador = {
  actividad: "com.hola.contador.MainActivity", metodo: "onCreate", pasos: 128, interacciones: 1,
  capturas: [
    { origen: "TextView.setText", id: "id/total", idRef: "0x7f010001", texto: "Pulsos: 1" },
    { origen: "Log.d", texto: "arrancada" },
    { origen: "println", texto: "hola" },
  ],
  avisos: ["stub sin resolver: android.widget.Toast", ""],
  diagnosticos: [{ categoria: "api-no-soportada", codigo: "stub-no-encontrado",
    origen: "android.widget.Toast.show()V", actividad: "com.hola.contador.MainActivity",
    metodo: "MainActivity.onCreate()V", mensaje: "stub sin resolver: android.widget.Toast" }],
};
const resumen = previaPanel.resumenEjecucion({ ejecucion: ejecucionContador });
if (!resumen) mal("resumenEjecucion no ve el bloque ejecucion");
else {
  if (resumen.pasos !== 128 || resumen.interacciones !== 1 || resumen.metodo !== "onCreate") {
    mal("resumenEjecucion pierde las cuentas: " + JSON.stringify(resumen));
  }
  if (resumen.capturas.length !== 3 || resumen.capturas[0].texto !== "Pulsos: 1" ||
      resumen.capturas[0].id !== "id/total" || resumen.capturas[1].origen !== "Log.d") {
    mal("resumenEjecucion no conserva el orden de las capturas: " + JSON.stringify(resumen.capturas));
  }
  if (resumen.avisos.length !== 1 || !/Toast/.test(resumen.avisos[0])) {
    mal("resumenEjecucion no filtra los avisos vacíos: " + JSON.stringify(resumen.avisos));
  }
  if (resumen.diagnosticos.length !== 1 || resumen.diagnosticos[0].origen !== "android.widget.Toast.show()V" ||
      resumen.diagnosticos[0].metodo !== "MainActivity.onCreate()V") {
    mal("resumenEjecucion pierde el origen estructurado del aviso: " + JSON.stringify(resumen.diagnosticos));
  }
  if (resumen.error !== "") mal("resumenEjecucion inventa un error");
}
const terminalesNormalizadas = previaPanel.terminalesDeEjecucion([
  { fd: 64, pid: 1000, rows: 37, columns: 113, running: true, connected: true,
    output: "Termux$ ", outputBase64: "ignorar" },
  { fd: -1, pid: 1001, running: true, connected: true },
  { fd: 65, pid: 0, running: true, connected: true },
]);
if (terminalesNormalizadas.length !== 1 || terminalesNormalizadas[0].output !== "Termux$ " ||
    terminalesNormalizadas[0].outputBase64 !== "" || terminalesNormalizadas[0].fd !== 64) {
  mal("terminalesDeEjecucion no valida ni normaliza la PTY: " + JSON.stringify(terminalesNormalizadas));
}
const ptyConC1 = btoa("\u009b[32mTermux$ \u001b[0m");
const textoPTYConC1 = previaPanel.textoDeTerminal({ output: "", outputBase64: ptyConC1 });
if (!textoPTYConC1.includes("Termux$ ") || textoPTYConC1.includes("[salida binaria Base64]")) {
  mal("textoDeTerminal descarta el transcript UTF-8 por un control C1: " + JSON.stringify(textoPTYConC1));
}
const resumenTerminales = previaPanel.resumenEjecucion({ ejecucion: { terminales: [
  { fd: 64, pid: 1000, running: true, connected: true, output: "Termux$ " },
] } });
if (!resumenTerminales || resumenTerminales.terminales.length !== 1 ||
    resumenTerminales.terminales[0].pid !== 1000) {
  mal("resumenEjecucion pierde la sesión PTY: " + JSON.stringify(resumenTerminales));
}
const indiceDeDiagnosticos = previaPanel.indiceDiagnosticosPorAviso([
  { categoria: "api-no-soportada", mensaje: "stub ausente", actividad: "A", metodo: "A.x()V",
    origen: "android.view.View.x()V" },
  { categoria: "api-no-soportada", mensaje: "stub ausente", actividad: "B", metodo: "B.y()V",
    origen: "android.view.View.x()V" },
  { categoria: "api-no-soportada", mensaje: "stub ausente", actividad: "B", metodo: "B.y()V",
    origen: "android.view.View.x()V" },
  { categoria: "api-aproximada", mensaje: "sin contexto" },
]);
const grupoStubAusente = indiceDeDiagnosticos.get("stub ausente");
if (!grupoStubAusente || grupoStubAusente.diagnostico.categoria !== "api-no-soportada" ||
    [...grupoStubAusente.contextos].length !== 2 ||
    !indiceDeDiagnosticos.has("sin contexto")) {
  mal("el índice de diagnósticos pierde categoría o callers distintos: " +
    JSON.stringify([...indiceDeDiagnosticos].map(([aviso, grupo]) =>
      [aviso, grupo.diagnostico.categoria, [...grupo.contextos]])));
}
const diagnosticosDeEscala = Array.from({ length: 24576 }, (_, i) => ({
  categoria: "api-aproximada", mensaje: "aviso-" + i,
  actividad: "Actividad" + i, metodo: "Actividad" + i + ".llamar()V",
}));
const indiceDeEscala = previaPanel.indiceDiagnosticosPorAviso(diagnosticosDeEscala);
if (indiceDeEscala.size !== diagnosticosDeEscala.length) {
  mal("el índice de avisos pierde diagnósticos bajo el volumen multipantalla");
}
const resumenConDex = previaPanel.resumenEjecucion({
  dexCargados: ["classes.dex", "classes2.dex", "classes10.dex"], ejecucion: ejecucionContador,
});
if (!resumenConDex || JSON.stringify(resumenConDex.dexCargados) !==
    JSON.stringify(["classes.dex", "classes2.dex", "classes10.dex"])) {
  mal("resumenEjecucion pierde el inventario ordenado de DEX cargados: " + JSON.stringify(resumenConDex));
}
const resumenConCorte = previaPanel.resumenEjecucion({ ejecucion: { cortes: [{
  tipo: "limite_pasos", actividad: "com.ejemplo.MainActivity", metodo: "MainActivity.bucle()V",
  ejecutados: 256000, limite: 256000, detalle: "el intérprete se detuvo a los 256000 pasos",
}] } });
if (!resumenConCorte || resumenConCorte.cortes.length !== 1 ||
    resumenConCorte.cortes[0].metodo !== "MainActivity.bucle()V" ||
    resumenConCorte.cortes[0].ejecutados !== 256000 || resumenConCorte.cortes[0].limite !== 256000) {
  mal("resumenEjecucion pierde el motivo estructurado del corte: " + JSON.stringify(resumenConCorte));
}
const inventarioNativo = previaPanel.inventarioNativoDeModelo({ nativos: [
  { ruta: "lib/arm64-v8a/libmotor.so", abi: "arm64-v8a", tamano: 4096,
    elf: { estado: "compatible", formato: "ELF64", orden: "little", tipo: 3, maquina: 183,
      analisis: "completo", dependencias: ["libc.so"], jniOnLoad: true,
      simbolosJava: ["Java_example_ping"] } },
  { ruta: "assets/leeme.txt", abi: "arm64-v8a", tamano: 10 },
  { ruta: "lib/armeabi-v7a/libmotor.so", abi: "armeabi-v7a", tamano: "2048" },
  { ruta: "lib/mips/libdesconocida.so", abi: "mips", tamano: 7,
    elf: { estado: "imposible", motivo: "x".repeat(300), tipo: -1, maquina: 999999 } },
] });
if (JSON.stringify(inventarioNativo) !== JSON.stringify([
  { ruta: "lib/arm64-v8a/libmotor.so", abi: "arm64-v8a", tamano: 4096,
    elf: { estado: "compatible", formato: "ELF64", orden: "little", tipo: 3, maquina: 183, motivo: "",
      analisis: "completo", dependencias: ["libc.so"], jniOnLoad: true,
      simbolosJava: ["Java_example_ping"], detallesRecortados: false } },
  { ruta: "lib/armeabi-v7a/libmotor.so", abi: "armeabi-v7a", tamano: 2048 },
  { ruta: "lib/mips/libdesconocida.so", abi: "mips", tamano: 7,
    elf: { estado: "no_inspeccionada", formato: "", orden: "", tipo: null, maquina: null,
      motivo: "x".repeat(240), analisis: "", dependencias: [], jniOnLoad: false,
      simbolosJava: [], detallesRecortados: false } },
])) {
  mal("inventarioNativoDeModelo no limita y normaliza la metadata de .so: " + JSON.stringify(inventarioNativo));
}
if (!previaPanel.resumenInspeccionELF(inventarioNativo[0].elf).includes("carga no validada") ||
    !previaPanel.resumenInspeccionELF(inventarioNativo[0].elf).includes("DT_NEEDED: libc.so") ||
    !previaPanel.resumenInspeccionELF(inventarioNativo[0].elf).includes("JNI_OnLoad: presente") ||
    !previaPanel.resumenInspeccionELF(inventarioNativo[0].elf).includes("Java_example_ping") ||
    !previaPanel.resumenInspeccionELF({ estado: "mismatch", motivo: "ABI distinta" })
      .includes("no coincide con ABI de ruta") ||
    !previaPanel.resumenInspeccionELF({ estado: "malformada" }).includes("malformada") ||
    !previaPanel.resumenInspeccionELF({ estado: "no_inspeccionada" }).includes("no inspeccionada")) {
  mal("resumenInspeccionELF no distingue estados o sugiere carga ejecutable");
}
const relacionNativa = previaPanel.relacionaIntentosNativos([
  { funcion: "loadLibrary", solicitada: "motor", biblioteca: "libmotor.so", estado: "no_cargada" },
  { funcion: "load", solicitada: "/data/app/libausente.so", biblioteca: "libausente.so", estado: "no_cargada" },
], inventarioNativo);
if (relacionNativa.length !== 2 || relacionNativa[0].relacion !== "incluida-no-cargada" ||
    JSON.stringify(relacionNativa[0].coincidencias.map((e) => e.abi)) !==
      JSON.stringify(["arm64-v8a", "armeabi-v7a"]) ||
    relacionNativa[1].relacion !== "ausente-en-apk" || relacionNativa[1].coincidencias.length !== 0) {
  mal("relacionaIntentosNativos no distingue archivo y ABI presentes/ausentes: " + JSON.stringify(relacionNativa));
}
if (previaPanel.resumenEjecucion({ raiz: {} }) !== null) mal("resumenEjecucion inventa ejecución sin bloque");
if (previaPanel.resumenEjecucion({ ejecucion: { capturas: [{ texto: "<script>x</script>" }] } })
  .capturas[0].texto !== "<script>x</script>") {
  mal("resumenEjecucion no deja el texto tal cual (lo escapa el DOM, no el modelo)");
}
const muchas = { ejecucion: { capturas: Array.from({ length: 90 }, (_, i) => ({ origen: "Log.d", texto: "v" + i })),
  avisos: Array.from({ length: 40 }, (_, i) => "a" + i) } };
const acotado = previaPanel.resumenEjecucion(muchas);
if (acotado.capturas.length !== 90 || acotado.avisos.length !== 40) {
  mal("resumenEjecucion recorta capturas/avisos: " + acotado.capturas.length + "/" + acotado.avisos.length);
}
const basura = previaPanel.resumenEjecucion({ ejecucion: { capturas: "no", avisos: [1, null, {}], pasos: -3, error: 42 } });
if (!basura || basura.capturas.length !== 0 || basura.avisos.length !== 0 || basura.pasos !== 0 ||
    basura.error !== "") {
  mal("resumenEjecucion no tolera un JSON hostil: " + JSON.stringify(basura));
}

// la consola de la app es un canal aparte del registro: `consola` no se mezcla con `capturas`, cada
// línea conserva su origen y su secuencia, y se acota igual que el resto
const conConsola = previaPanel.resumenEjecucion({ ejecucion: {
  ...ejecucionContador,
  consola: [
    { origen: "Log.d", texto: "pulso 1", secuencia: 1 },
    { origen: "println", texto: "contador: pulso 1", secuencia: 2 },
    { origen: "", texto: "" },
  ],
  oyentes: [{ id: "id/pulsar", idRef: "0x7f010000" }, { idRef: "0x7f010009" }, null],
  pulsaciones: ["id/pulsar", ""],
} });
if (conConsola.consola.length !== 2 || conConsola.consola[0].origen !== "Log.d" ||
    conConsola.consola[0].secuencia !== 1 || conConsola.consola[1].texto !== "contador: pulso 1") {
  mal("resumenEjecucion no separa la consola de las capturas: " + JSON.stringify(conConsola.consola));
}
if (conConsola.capturas.length !== 3) mal("la consola se comió las capturas: " + conConsola.capturas.length);
if (conConsola.oyentes.length !== 2 || conConsola.oyentes[0].idRef !== "0x7f010000") {
  mal("resumenEjecucion no lee los oyentes: " + JSON.stringify(conConsola.oyentes));
}
if (conConsola.pulsaciones.length !== 1 || conConsola.pulsaciones[0] !== "id/pulsar") {
  mal("resumenEjecucion no lee las pulsaciones: " + JSON.stringify(conConsola.pulsaciones));
}
const consolaHostil = previaPanel.resumenEjecucion({ ejecucion: { consola: "no", oyentes: 42, pulsaciones: {} } });
if (consolaHostil.consola.length !== 0 || consolaHostil.oyentes.length !== 0 ||
    consolaHostil.pulsaciones.length !== 0) {
  mal("resumenEjecucion tolera mal una consola hostil: " + JSON.stringify(consolaHostil));
}
const consolaLarga = previaPanel.resumenEjecucion({ ejecucion: {
  consola: Array.from({ length: 200 }, (_, i) => ({ origen: "println", texto: "l" + i, secuencia: i + 1 })),
} });
if (consolaLarga.consola.length !== 200) mal("resumenEjecucion recorta la consola: " + consolaLarga.consola.length);

// El selector de tamaño no ejecuta la app: reescala el mismo modelo y conserva el original. La
// pantalla destino y todos los rect se ajustan por eje; el objeto de entrada no se muta.
const modeloBase = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    { tipo: "Button", rect: { x: 18, y: 32, ancho: 324, alto: 48 } },
  ] },
};
const modelo411 = previaPanel.modeloConPantalla(modeloBase, 411, 823);
const cerca = (a, b) => Math.abs(a - b) < 0.001;
if (!modelo411 || modelo411.pantalla.ancho !== 411 || modelo411.pantalla.alto !== 823) {
  mal("modeloConPantalla no cambia la pantalla destino");
} else if (!cerca(modelo411.raiz.rect.ancho, 411) || !cerca(modelo411.raiz.rect.alto, 823) ||
    !cerca(modelo411.raiz.hijos[0].rect.x, 18 * 411 / 360) ||
    !cerca(modelo411.raiz.hijos[0].rect.alto, 48 * 823 / 640)) {
  mal("modeloConPantalla no reescala los rectángulos por eje: " + JSON.stringify(modelo411.raiz));
} else if (modeloBase.pantalla.ancho !== 360 || modeloBase.raiz.rect.ancho !== 360) {
  mal("modeloConPantalla muta el modelo original");
}
if (previaPanel.modeloConPantalla(modeloBase, 360, 640) !== modeloBase) {
  mal("modeloConPantalla clona sin cambiar cuando el tamaño ya es el del modelo");
}
// El camino completo del Emulador: mínimos antes de reescalar. A 180×320 el botón de 64×48dp
// del JSON crudo mide 44×20 px (88×40dp × 0,5) y conserva el centro, en vez de volver a 88×48.
const modeloMedio = previaPanel.modeloParaEmulador(modeloPrevia, 180, 320);
const botonMedio = modeloMedio.raiz.hijos[1].rect;
if (!cerca(botonMedio.ancho, 44) || !cerca(botonMedio.alto, 20) ||
    !cerca(botonMedio.x, -6) || !cerca(botonMedio.y, 14)) {
  mal("modeloParaEmulador no aplica los mínimos antes de escalar: " + JSON.stringify(botonMedio));
}
if (modeloPrevia.raiz.hijos[1].rect.ancho !== 64) mal("modeloParaEmulador muta el modelo original");

// La pantalla física del cell ensancha la actividad, pero sus botones conservan sus dp: el
// campo de texto ocupa el hueco entre el botón de la izquierda y el anclado a la derecha.
{
  const modeloFisico = { pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
    raiz: { tipo: "RelativeLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "RelativeLayout", id: "id/header", rect: { x: 0, y: 0, ancho: 360, alto: 68 }, hijos: [
        { tipo: "Button", id: "id/back", rect: { x: 0, y: 0, ancho: 80, alto: 68 } },
        { tipo: "TextView", id: "id/title", rect: { x: 80, y: 0, ancho: 185, alto: 30 } },
        { tipo: "EditText", id: "id/filter", rect: { x: 80, y: 30, ancho: 185, alto: 24 } },
        { tipo: "Button", id: "id/menu", rect: { x: 265, y: 0, ancho: 95, alto: 68 } },
      ] },
    ] } };
  const ancho = previaPanel.modeloParaFramebuffer(modeloFisico, 960, 640);
  const hijos = ancho.raiz.hijos[0].hijos.map((h) => h.rect);
  if (hijos[0].ancho !== 80 || hijos[3].ancho !== 95 || hijos[3].x !== 865 ||
      hijos[1].x !== 80 || hijos[1].ancho !== 785 || hijos[2].ancho !== 785) {
    mal("modeloParaFramebuffer no conserva los controles fijos ni reparte el hueco: " +
      JSON.stringify(hijos));
  }
  if (modeloFisico.raiz.hijos[0].hijos[1].rect.ancho !== 185) {
    mal("modeloParaFramebuffer muta el modelo original");
  }
  const sinEnsanchar = previaPanel.modeloParaFramebuffer(modeloFisico, 360, 640);
  const caminoNormal = previaPanel.modeloParaEmulador(modeloFisico, 360, 640);
  if (sinEnsanchar.pantalla.ancho !== 360 ||
      sinEnsanchar.raiz.hijos[0].hijos[2].rect.ancho !==
      caminoNormal.raiz.hijos[0].hijos[2].rect.ancho) {
    mal("modeloParaFramebuffer reencaja sin ensanchar la pantalla");
  }
}
// El campo de texto sale del tema derivado del modelo: gris claro en tema oscuro (medido en
// gestor-4.png) y blanco en el tema claro medido en Contador.apk.
{
  const conCampo = (fondo) => {
    const { canvas, llamadas } = lienzoFalso(360, 640);
    vistaPrevia.pintarModelo(canvas, { pantalla: { ancho: 360, alto: 640 },
      raiz: { tipo: "LinearLayout", fondo, rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
        { tipo: "EditText", rect: { x: 8, y: 8, ancho: 200, alto: 24 } },
      ] } });
    return llamadas.some((l, i) => l.tipo === "metodo" && l.nombre === "fillRect" &&
      estiloAntes(llamadas, i, "fillStyle") === "#ededed");
  };
  if (!conCampo("#2c2c2c") || conCampo("#ffffff")) {
    mal("el fondo del EditText no se deriva del tema del modelo");
  }
}
// Un TextView ancho pegado arriba es el título, no una franja del sistema: la cabecera debe
// seguir saliendo de la barra cuando las dos compiten en el mismo modelo.
{
  const caja = vistaPrevia.escalaPara({ pantalla: { ancho: 360, alto: 640 } }, 360, 640);
  const modeloBarraYTexto = { pantalla: { ancho: 360, alto: 640 },
    raiz: { tipo: "X", fondo: "#000000", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
      { tipo: "TextView", rect: { x: 0, y: 0, ancho: 360, alto: 30 }, color: "#ededed" },
      { tipo: "Toolbar", id: "id/toolbar", rect: { x: 0, y: 0, ancho: 360, alto: 56 },
        fondo: "#112233" },
    ] } };
  const elegida = vistaPrevia.cabeceraDeModelo(modeloBarraYTexto, caja);
  if (!elegida || elegida.color !== "#112233" || elegida.alto !== 56) {
    mal("cabeceraDeModelo toma un TextView por la barra del sistema: " + JSON.stringify(elegida));
  }
}

// las vistas que responden a un clic, con su etiqueta tomada del árbol, y la vista bajo un punto del
// canvas: las dos son puras y son lo que convierte un clic en un `--pulsar`
const modeloEmulador = {
  layout: "res/layout/main.xml", pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true,
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    { tipo: "TextView", id: "id/total", idRef: "0x7f010001", texto: "Pulsos: 0",
      rect: { x: 0, y: 0, ancho: 88, alto: 24 } },
    { tipo: "Button", id: "id/pulsar", idRef: "0x7f010000", texto: "Pulsar", oyente: true,
      rect: { x: 0, y: 24, ancho: 96, alto: 48 } },
  ] },
  ejecucion: { interacciones: 0, oyentes: [{ id: "id/pulsar", idRef: "0x7f010000" }], capturas: [], consola: [] },
};
const oyentes = previaPanel.oyentesDeModelo(modeloEmulador);
if (oyentes.length !== 1 || oyentes[0].idRef !== "0x7f010000" || oyentes[0].tipo !== "Button" ||
    oyentes[0].texto !== "Pulsar") {
  mal("oyentesDeModelo no cruza el idRef con el árbol: " + JSON.stringify(oyentes));
}
if (previaPanel.oyentesDeModelo({ raiz: {} }).length !== 0) mal("oyentesDeModelo inventa oyentes sin ejecución");
const filasListener = [
  { instanciaVista: 7, evento: "click", origen: "android:onClick", clase: "Lcom/demo/MainActivity;",
    metodo: "sumar", proto: "(Landroid/view/View;)V", archivo: "MainActivity.java", linea: 20,
    destinoSeleccion: "vista-codigo-0.0", seleccionable: true },
  { instanciaVista: 8, evento: "click", origen: "setOnClickListener", clase: "Lcom/demo/MainActivity$2;",
    metodo: "onClick", proto: "(Landroid/view/View;)V", seleccionable: false,
    motivoNoSeleccion: "vista-sin-ruta-activa" },
  { instanciaVista: 9, evento: "onTextChanged", origen: "addTextChangedListener",
    clase: "Lcom/demo/MainActivity$3;", metodo: "onTextChanged",
    proto: "(Ljava/lang/CharSequence;III)V", archivo: "MainActivity.java", linea: 22,
    destinoSeleccion: "0x7f010002", seleccionable: true },
];
const eventosListener = previaPanel.eventosDeOyentes({ ejecucion: { oyentes_evento: filasListener } });
if (eventosListener.length !== 3 || eventosListener[0].instanciaVista !== 7 ||
    eventosListener[1].seleccionable !== false || eventosListener[2].metodo !== "onTextChanged") {
  mal("el inspector no conserva callback, instancia o estado de selección real: " + JSON.stringify(eventosListener));
}
if (previaPanel.eventosDeOyentes({ ejecucion: { oyentes: [{ id: "id/falso" }] } }).length !== 0) {
  mal("el inspector sintetiza callbacks desde el resumen del árbol");
}
// el lienzo mide 270x480: la escala es 0,75 y el botón cae en y 18..54, x 0..72
const enBoton = previaPanel.nodoEnPunto(modeloEmulador, 270, 480, 20, 30);
if (!enBoton || enBoton.idRef !== "0x7f010000" || enBoton.oyente !== true) {
  mal("nodoEnPunto no encuentra el botón oyente: " + JSON.stringify(enBoton));
}
{
  const button = { id: "id/send", tipo: "Button", hijos: [] };
  const src = { raiz: { tipo: "LinearLayout", hijos: [button] } };
  const guest = { raiz: { tipo: "FrameLayout", hijos: [{ tipo: "View" }, button] } };
  const f = previaPanel.rutaEditableEmulador;
  if (JSON.stringify(f(src, guest, button)) !== "[0]") mal("emulator visual editing must map resource id, not runtime position");
  if (f(src, guest, { id: "", tipo: "Button" }) !== null ||
      f(src, guest, { ...button, tipo: "TextView" }) !== null ||
      f(src, { raiz: { hijos: [button, button] } }, button) !== null ||
      f({ raiz: { hijos: [button, button] } }, guest, button) !== null ||
      f(src, guest, { id: "id/send/row", tipo: "Button" }) !== null) {
    mal("emulator visual editing must reject absent, ambiguous, or synthetic identity");
  }
  const noIdSource = { raiz: { tipo: "LinearLayout", hijos: [
    { tipo: "Button", id: "", hijos: [] }, { tipo: "Button", id: "", hijos: [] },
  ] } };
  const noIdGuest = structuredClone(noIdSource);
  if (JSON.stringify(f(noIdSource, noIdGuest, { id: "", tipo: "Button", ruta: [1] })) !== "[1]") {
    mal("editor must map a no-id view by its exact hit-tested path when both trees match");
  }
  const changedNoIdGuest = { raiz: { tipo: "LinearLayout", hijos: [
    { tipo: "Button", id: "", hijos: [] }, { tipo: "TextView", id: "", hijos: [] },
  ] } };
  if (f(noIdSource, changedNoIdGuest, { id: "", tipo: "Button", ruta: [1] }) !== null ||
      f(noIdSource, noIdGuest, { id: "", tipo: "Button", ruta: [2] }) !== null) {
    mal("editor must reject no-id paths when the runtime shape or hit path differs");
  }
}
const enTexto = previaPanel.nodoEnPunto(modeloEmulador, 270, 480, 20, 5);
if (!enTexto || enTexto.idRef !== "0x7f010001" || enTexto.oyente !== false) {
  mal("nodoEnPunto no distingue la vista sin listener: " + JSON.stringify(enTexto));
}
if (previaPanel.nodoEnPunto(modeloEmulador, 270, 480, 900, 900) !== null) {
  mal("nodoEnPunto devuelve una vista fuera del dibujo");
}
if (previaPanel.nodoEnPunto(modeloEmulador, 270, 480, NaN, 0) !== null) mal("nodoEnPunto acepta NaN");
// un toque sobre un hijo sube al contenedor que escucha; sin oyente encima, no hay clic
const conOyenteArriba = { ...modeloEmulador, raiz: { ...modeloEmulador.raiz, hijos: [
  { tipo: "LinearLayout", id: "id/zona", idRef: "0x7f010000", oyente: true,
    rect: { x: 0, y: 0, ancho: 200, alto: 200 }, hijos: [
      { tipo: "TextView", id: "id/total", idRef: "0x7f010001", texto: "Pulsos: 0",
        rect: { x: 0, y: 0, ancho: 88, alto: 24 } },
    ] },
] } };
const hijo = previaPanel.oyenteEnPunto(conOyenteArriba, 270, 480, 20, 10);
if (!hijo || hijo.idRef !== "0x7f010000") {
  mal("oyenteEnPunto no sube del hijo al contenedor que escucha: " + JSON.stringify(hijo));
}
if (previaPanel.oyenteEnPunto(modeloEmulador, 270, 480, 20, 5) !== null) {
  mal("oyenteEnPunto devuelve una vista sin listener");
}

// El Gestor del cell: las filas de `id/list` son contenedores `c.b` sin id ni idRef. Su texto
// manda, y la cuarta es `test_files`: sin una referencia sintética el canvas no podía pedir a
// `pulsaHijoContenedor` que entrara en esa carpeta. El índice es el del hermano, desde cero,
// y las vistas con idRef medido conservan el suyo.
const modeloGestor = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    { tipo: "ListView", id: "id/list", idRef: "0x7f010001",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 },
      hijos: ["Download", "Documents", "Music", "test_files", "Android"].map((nombre, i) => ({
        tipo: "c.b", texto: nombre, rect: { x: 0, y: i * 48, ancho: 360, alto: 48 },
      })) },
  ] },
  ejecucion: { oyentes: [{ id: "id/list", idRef: "id/list:3" }], capturas: [], consola: [] },
};
const rectsGestor = vistaPrevia.rectsEscalados(modeloGestor, 360, 640);
const filasGestor = rectsGestor.filter((r) => r.tipo === "c.b");
if (filasGestor.length !== 5 || filasGestor[3].texto !== "test_files" ||
    filasGestor[3].idRef !== "id/list:3") {
  mal("la fila test_files del Gestor no expone id/list:3: " + JSON.stringify(
    filasGestor.map((r) => ({ texto: r.texto, idRef: r.idRef }))));
}
if (filasGestor.filter((r) => r.idRef).map((r) => r.idRef).join("|") !==
    "id/list:0|id/list:1|id/list:2|id/list:3|id/list:4") {
  mal("las filas del Gestor no llevan su índice entre hermanos: " + JSON.stringify(
    filasGestor.map((r) => r.idRef)));
}
const listaGestor = rectsGestor.find((r) => r.id === "id/list");
if (!listaGestor || listaGestor.idRef !== "0x7f010001") {
  mal("el idRef medido de `id/list` cambió al sintetizar las filas");
}
const filaTests = previaPanel.oyenteEnPunto(modeloGestor, 360, 640, 20, 3 * 48 + 20);
if (!filaTests || filaTests.idRef !== "id/list:3" || filaTests.oyente !== true) {
  mal("el canvas no entrega la fila test_files al intérprete: " + JSON.stringify(filaTests));
}
console.log("filas del Gestor (idRef sintético): " + JSON.stringify(
  filasGestor.map((r) => ({ texto: r.texto, idRef: r.idRef, oyente: r.oyente }))));

// Desplazamiento: el offset corre el pintor y el hit-test con la MISMA cuenta y se aclampa a lo
// que el modelo mide. Con 96dp de scroll la fila que estaba en y=144 se ve en y=48: un clic ahí
// debe pulsar `id/list:3`, no la fila que ocupaba ese sitio antes de desplazar.
const modeloDesplazable = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 160 },
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 160 }, hijos: [
    { tipo: "ListView", id: "id/list", rect: { x: 0, y: 0, ancho: 360, alto: 160 },
      hijos: Array.from({ length: 10 }, (_, i) => ({
        tipo: "c.b", texto: "fila " + i, rect: { x: 0, y: i * 48, ancho: 360, alto: 48 },
      })) },
  ] },
  ejecucion: { oyentes: Array.from({ length: 10 }, (_, i) => ({ idRef: "id/list:" + i })),
    capturas: [], consola: [] },
};
const topeScroll = vistaPrevia.maxDesplazamiento(modeloDesplazable);
if (topeScroll !== 320) mal("maxDesplazamiento no aclampa a lo que mide el modelo: " + topeScroll);
const fila3SinCorre = vistaPrevia.rectsEscalados(modeloDesplazable, 360, 160)
  .find((r) => r.idRef === "id/list:3");
const fila3ConCorre = vistaPrevia.rectsEscalados(modeloDesplazable, 360, 160, null, 96)
  .find((r) => r.idRef === "id/list:3");
if (!fila3SinCorre || !fila3ConCorre || fila3SinCorre.y - fila3ConCorre.y !== 96) {
  mal("el desplazamiento no corre los rects que pinta el canvas: " + JSON.stringify(
    { sin: fila3SinCorre && fila3SinCorre.y, con: fila3ConCorre && fila3ConCorre.y }));
}
const golpeSinCorre = previaPanel.oyenteEnPunto(modeloDesplazable, 360, 160, 20, 60);
const golpeConCorre = previaPanel.oyenteEnPunto(modeloDesplazable, 360, 160, 20, 60, 96);
if (!golpeSinCorre || golpeSinCorre.idRef !== "id/list:1" ||
    !golpeConCorre || golpeConCorre.idRef !== "id/list:3") {
  mal("el clic tras desplazar no cae en la fila visible: " + JSON.stringify(
    { sin: golpeSinCorre && golpeSinCorre.idRef, con: golpeConCorre && golpeConCorre.idRef }));
}
if (vistaPrevia.maxDesplazamiento({ pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
  raiz: { tipo: "FrameLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 } } }) !== 0) {
  mal("un modelo que cabe entero se puede desplazar");
}
console.log("desplazamiento del emulador (pintura y clic): " + JSON.stringify({
  tope: topeScroll, fila3Antes: fila3SinCorre.y, fila3Despues: fila3ConCorre.y,
  clicAntes: golpeSinCorre.idRef, clicDespues: golpeConCorre.idRef }));

// El MODELO REAL del Gestor, medido sobre el cell y guardado por el frente. Las filas de `id/list`
// no traen `oyente` ni `idRef`: el rect sintético se deriva del índice entre hermanos. La señal de
// que la app registró listeners sobre vistas creadas por código es el id sintético publicado en
// `ejecucion.oyentes` (`vista-previa.js:ID_OYENTE_CODIGO`; el dex confirma el `setId` junto a un
// `setOnClickListener` en `gestor-oraculo/dexdump.txt:2654-2656`). No es un `OnItemClickListener`
// de AdapterView: el dex no contiene esa llamada, así que se documenta como señal disponible, no
// como prueba de un listener de ítem.
const rutaGestorReal = path.join(process.env.HOME || "", ".cache/apkc-web/gestor-claro/preview.json");
const modeloGestorReal = fs.existsSync(rutaGestorReal)
  ? JSON.parse(fs.readFileSync(rutaGestorReal, "utf8")) : null;
if (!modeloGestorReal) {
  console.log("  (sin el modelo real del Gestor: se omiten sus comprobaciones)");
} else {
  const filasReales = vistaPrevia.rectsEscalados(modeloGestorReal, 360, 640)
    .filter((r) => /^id\/list:/.test(r.idRef));
  const filaTestsReal = filasReales.find((r) => r.idRef === "id/list:3");
  if (filasReales.length !== 5 || !filaTestsReal || filaTestsReal.texto !== "test_files" ||
      filaTestsReal.oyente !== true) {
    mal("la fila real test_files no responde: " + JSON.stringify(filasReales.map((r) =>
      ({ texto: r.texto, idRef: r.idRef, oyente: r.oyente }))));
  }
  const golpeTestsReal = previaPanel.oyenteEnPunto(modeloGestorReal, 360, 640, 20, 458 + 60);
  if (!golpeTestsReal || golpeTestsReal.idRef !== "id/list:3" || !golpeTestsReal.oyente) {
    mal("el clic real sobre test_files no entrega id/list:3: " + JSON.stringify(golpeTestsReal));
  }
  // CONTROL NEGATIVO: sin la señal de listener creado por código, las filas sintéticas NO responden.
  const sinOyenteCodigo = { ...modeloGestorReal,
    ejecucion: { ...modeloGestorReal.ejecucion, oyentes: [] } };
  const filasSinOyente = vistaPrevia.rectsEscalados(sinOyenteCodigo, 360, 640)
    .filter((r) => /^id\/list:/.test(r.idRef));
  if (filasSinOyente.length !== 5 || filasSinOyente.some((r) => r.oyente !== false) ||
      previaPanel.oyenteEnPunto(sinOyenteCodigo, 360, 640, 20, 518) !== null) {
    mal("el modelo sin listener de código inventa clics en las filas del Gestor");
  }
  // La compuerta `mayor <= altoPantalla -> 0` se conserva arriba; el modelo real desborda y su
  // tope es 106 (74 + la banda inferior de 24dp + 8dp de margen), medido con CDP en el frente.
  if (vistaPrevia.maxDesplazamiento(modeloGestorReal) !== 106) {
    mal("el tope del Gestor real no deja la última fila por encima de la banda: " +
      vistaPrevia.maxDesplazamiento(modeloGestorReal));
  }
  // La cabecera MEDIDA baja con el contenido al desplazar (y=0 -> -74); es comportamiento actual
  // del pintor, no un defecto de este frente. La franja sintética y Registro/Consola no se mueven.
  const nodoPorId = (n, id) => {
    if (!n || typeof n !== "object") return null;
    if (n.id === id) return n;
    for (const h of Array.isArray(n.hijos) ? n.hijos : []) {
      const encontrado = nodoPorId(h, id);
      if (encontrado) return encontrado;
    }
    return null;
  };
  const medidorGestor = {
    textBaseline: "top", font: "",
    measureText(texto) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font) ?.[1] || 20);
      return { width: String(texto).length * px * 0.55,
        fontBoundingBoxAscent: px * 0.8, fontBoundingBoxDescent: px * 0.2 };
    },
  };
  const gestorConLineas = vistaPrevia.modeloConLineas(medidorGestor, modeloGestorReal, 360, 640);
  const titulo = nodoPorId(gestorConLineas.raiz, "id/title");
  if (!titulo || !titulo.lineas || titulo.lineas.length !== 1 ||
      titulo.lineas[0].texto !== "/storage/emulated/0" || titulo.medidaTexto.recortado ||
      titulo.medidaTexto.originalPx !== 20) {
    mal("el título del Gestor real no cabe en una línea con match_parent o cambió de fuente: " +
      JSON.stringify(titulo && { lineas: titulo.lineas,
        recortado: titulo.medidaTexto && titulo.medidaTexto.recortado,
        px: titulo.medidaTexto && titulo.medidaTexto.originalPx }));
  }
  // Los nombres de las filas se achican con la regla de `ajustarTexto`, nunca se elipsizan.
  const nombreFila = vistaPrevia.partirTextoEnLineas(medidorGestor, "Download", 14, 60,
    400, "Roboto", { boton: true, densidad: 1, minPx: 6 });
  if (nombreFila.lineas.length !== 1 || nombreFila.lineas[0].texto !== "Download" ||
      nombreFila.elipsizado || nombreFila.recortado || nombreFila.px >= 14) {
    mal("un nombre de fila se elipsiza en vez de ajustarse: " + JSON.stringify(nombreFila));
  }
  console.log("Gestor real (clic con guarda, tope y título): " + JSON.stringify({
    filas: filasReales.length, idRefClic: golpeTestsReal.idRef, sinListener: filasSinOyente.length,
    tope: vistaPrevia.maxDesplazamiento(modeloGestorReal), titulo: titulo.lineas[0].texto }));

  // El desplegable medido en el cell: un panel continuo, minúsculas, texto alineado al borde
  // derecho y una sola línea aunque la etiqueta sea larga.
  const medidaMenu = vistaPrevia.partirTextoEnLineas(medidorGestor, "Switch drive menu",
    14 * 0.789, 120, 500, "Roboto", { boton: true, minPx: 6, densidad: 1 });
  if (medidaMenu.lineas.length !== 1 || medidaMenu.lineas[0].texto !== "Switch drive menu" ||
      medidaMenu.elipsizado || medidaMenu.recortado) {
    mal("una etiqueta del menú se parte o elipsiza en vez de ajustarse: " + JSON.stringify(medidaMenu));
  }
  const fuenteMenu = fs.readFileSync(path.join(__dirname, "vista-previa.js"), "utf8");
  if (!/mayusculas: boton && !esItemDeMenu/.test(fuenteMenu) ||
      !/ctx\.textAlign = esItemDeMenu\(r\.id\) \? "right"/.test(fuenteMenu) ||
      !/r\.id === "id\/menu_list" && fondoMenu/.test(fuenteMenu)) {
    mal("el pintor no respeta el panel continuo, las minúsculas y la derecha del menú");
  }
}

// El menú flotante del Gestor: los tres contenedores van `visible:false` con rect 0×0 y sus
// botones declaran `visible:true` con medidas propias. Ningún descendiente de un contenedor
// oculto puede entrar en el lienzo; al abrir `id/menu_list` solo aparecen sus cinco ítems.
// Las etiquetas son las del MODELO REAL del Gestor: dos llegan en `textoDinamico` (`Theme: System`
// y `By character ASC`), no en `texto`, y por eso se leen con `textoDeNodo`.
const botonesMenuGestor = [
  ["id/menu_toggle_theme", "Theme: System", 68],
  ["id/menu_toggle_hidden", "Toggle hidden", 116],
  ["id/menu_sorter", "By character ASC", 164],
  ["id/menu_create_new_directory", "New folder", 212],
  ["id/menu_quick_switch", "Switch drive menu", 260],
];
const filaDeMenu = ([id, texto, y]) => ({ tipo: "Button", id,
  ...((id === "id/menu_toggle_theme" || id === "id/menu_sorter")
    ? { textoDinamico: texto } : { texto }),
  tamTexto: "20sp", rect: { x: 208, y, ancho: 152, alto: 48 } });
const grupoDeMenu = (id, hijos) => ({ tipo: "LinearLayout", id, visible: false,
  visibilidad: "gone", rect: { x: 0, y: 0, ancho: 0, alto: 0 }, hijos });
const modeloMenuGestor = {
  pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true,
  raiz: { tipo: "LinearLayout", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
    grupoDeMenu("id/menu_list", botonesMenuGestor.map(filaDeMenu)),
    grupoDeMenu("id/select_operation", [
      filaDeMenu(["id/select_cut", "Cut", 296]),
      filaDeMenu(["id/select_copy", "Copy", 296]),
    ]),
    grupoDeMenu("id/paste_operation", [
      filaDeMenu(["id/paste_paste", "Paste", 296]),
      filaDeMenu(["id/paste_cancel", "Cancel", 296]),
    ]),
  ] },
};
const idsMenu = [...botonesMenuGestor.map((b) => b[0]), "id/select_cut", "id/select_copy",
  "id/paste_paste", "id/paste_cancel"];
const itemsEnLienzo = (modelo) => vistaPrevia.rectsEscalados(modelo, 360, 640)
  .filter((r) => idsMenu.includes(r.id)).map((r) => r.id);
if (itemsEnLienzo(modeloMenuGestor).length !== 0) {
  mal("los botones de los grupos de menú ocultos se pintan: " + JSON.stringify(itemsEnLienzo(modeloMenuGestor)));
}
const modeloMenuAbierto = JSON.parse(JSON.stringify(modeloMenuGestor));
modeloMenuAbierto.raiz.hijos[0].visible = true;
modeloMenuAbierto.raiz.hijos[0].visibilidad = "visible";
const visibles = itemsEnLienzo(modeloMenuAbierto);
if (JSON.stringify(visibles) !== JSON.stringify(botonesMenuGestor.map((b) => b[0]))) {
  mal("abrir id/menu_list no pinta solo sus cinco ítems: " + JSON.stringify(visibles));
}
// La misma regla de ajustarTexto de los botones normales achica la etiqueta antes de recortarla.
// Se recorren los CINCO ítems del menú abierto y se mide `texto || textoDinamico`, que es lo que
// pinta `textoDeNodo`: antes el bucle solo veía dos y la rama de `id/menu_quick_switch` era muerta.
const medidorBoton = {
  textBaseline: "top", font: "",
  measureText(texto) {
    const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font) ?.[1] || 20);
    return { width: String(texto).length * px * 0.55,
      fontBoundingBoxAscent: px * 0.8, fontBoundingBoxDescent: px * 0.2 };
  },
};
const itemsAbiertos = vistaPrevia.nodosAplanados(modeloMenuAbierto).map(({ nodo }) => nodo)
  .filter((nodo) => botonesMenuGestor.some(([id]) => id === nodo.id));
if (itemsAbiertos.length !== 5) {
  mal("el menú abierto no expone cinco ítems medibles: " + itemsAbiertos.length);
}
let etiquetasAchicadas = 0;
for (const nodo of itemsAbiertos) {
  const texto = vistaPrevia.textoDeNodo(nodo);
  const ajustado = vistaPrevia.partirTextoEnLineas(medidorBoton, texto, 20, 152,
    400, "Roboto", { boton: true, densidad: 1, minPx: 6 });
  if (ajustado.lineas.length !== 1 || ajustado.lineas[0].texto !== texto ||
      ajustado.recortado || ajustado.elipsizado || ajustado.px > 20) {
    mal("la etiqueta «" + texto + "» se recorta en vez de achicarse: " + JSON.stringify(ajustado));
  }
  if (ajustado.px < 20) etiquetasAchicadas++;
  if (nodo.id === "id/menu_quick_switch" && !(ajustado.px < 20)) {
    mal("«Switch drive menu» no se achicó para caber en el botón: " + JSON.stringify(ajustado));
  }
}
if (etiquetasAchicadas < 2) mal("ninguna etiqueta larga del menú se achicó: " + etiquetasAchicadas);
console.log("menú del Gestor (visibilidad y etiquetas): " + JSON.stringify({
  cerrados: itemsEnLienzo(modeloMenuGestor).length, abiertos: visibles.length,
  etiquetas: itemsAbiertos.map((n) => vistaPrevia.textoDeNodo(n)), achicadas: etiquetasAchicadas }));

// El menú abierto REAL, devuelto por `apkc preview --pulsar 0x7f030006` sobre el mismo APK y ROM.
// No se muta `visible` a mano: el JSON ya trae `id/menu_list` medido y sus cinco ítems.
const rutaMenuReal = path.join(process.env.HOME || "",
  ".cache/apkc-web/gestor-claro/menu-0x7f030006.json");
if (fs.existsSync(rutaMenuReal)) {
  const modeloMenuReal = JSON.parse(fs.readFileSync(rutaMenuReal, "utf8"));
  const buscarId = (n, id) => {
    if (!n || typeof n !== "object") return null;
    if (n.id === id) return n;
    for (const h of Array.isArray(n.hijos) ? n.hijos : []) {
      const hallado = buscarId(h, id);
      if (hallado) return hallado;
    }
    return null;
  };
  const grupoReal = buscarId(modeloMenuReal.raiz, "id/menu_list");
  const hijosReales = grupoReal && Array.isArray(grupoReal.hijos) ? grupoReal.hijos : [];
  const pintadosReales = vistaPrevia.rectsEscalados(modeloMenuReal, 360, 640)
    .filter((r) => botonesMenuGestor.some(([id]) => id === r.id));
  if (!grupoReal || grupoReal.visible !== true || hijosReales.length !== 5 ||
      pintadosReales.length !== 5) {
    mal("el menú abierto real no pinta sus cinco ítems: " + JSON.stringify({
      visible: grupoReal && grupoReal.visible, hijos: hijosReales.length,
      pintados: pintadosReales.length }));
  }
  const etiquetasReales = hijosReales.map((n) => vistaPrevia.textoDeNodo(n));
  for (const [id, texto] of botonesMenuGestor) {
    if (!etiquetasReales.includes(texto) || !pintadosReales.some((r) => r.id === id)) {
      mal("el menú real no trae la etiqueta " + id + ": " + texto);
    }
  }
  console.log("menú abierto real (0x7f030006): " + JSON.stringify({
    visible: grupoReal.visible, items: etiquetasReales }));
} else {
  console.log("  (sin el modelo del menú real: se omite su comprobación)");
}

// la lista de clics solo se borra ante una ejecución nueva: un repintado del mismo modelo que
// devolvió el clic (entrar en Pantalla, cambiar el tamaño) llega con `pulsando` en false y no puede
// tirar los clics ya entregados. Es la causa del contador que se quedaba en «Pulsos: 1».
const modeloDeUnClic = { ...modeloEmulador };
if (previaPanel.reiniciaPulsos({ pulsando: true, modelo: modeloDeUnClic, modeloDeClics: null })) {
  mal("reiniciaPulsos borra la lista mientras el clic está en vuelo");
}
if (previaPanel.reiniciaPulsos({ pulsando: false, modelo: modeloDeUnClic, modeloDeClics: modeloDeUnClic })) {
  mal("reiniciaPulsos borra la lista al repintar el modelo que devolvió el clic");
}
if (!previaPanel.reiniciaPulsos({ pulsando: false, modelo: { ...modeloEmulador }, modeloDeClics: modeloDeUnClic })) {
  mal("reiniciaPulsos no reinicia con un modelo distinto (build nuevo)");
}
if (!previaPanel.reiniciaPulsos({ pulsando: false, modelo: null, modeloDeClics: modeloDeUnClic })) {
  mal("reiniciaPulsos no reinicia cuando el aviso no trae modelo");
}

// la vista dividida es contrato: sin estos ids y roles, `previa-panel.js` no engancha y las
// pruebas de chromium no tienen qué conducir
for (const [id, donde] of [
  ["editor-fila", "la fila que divide editor y previa"],
  ["marco-previa", "el marco que reparte el panel de la vista previa"],
  ["separador-previa", "la arista izquierda de la vista previa"],
  ["tirador-previa-este", "la arista derecha de la vista previa"],
  ["tirador-previa-norte", "la arista superior de la vista previa"],
  ["tirador-previa-sur", "la arista inferior de la vista previa"],
  ["tirador-previa-noroeste", "la esquina superior izquierda de la vista previa"],
  ["tirador-previa-noreste", "la esquina superior derecha de la vista previa"],
  ["tirador-previa-suroeste", "la esquina inferior izquierda de la vista previa"],
  ["tirador-previa-sureste", "la esquina inferior derecha de la vista previa"],
  ["previa-aviso-estrecho", "el aviso de que en pantalla estrecha no se redimensiona"],
  ["previa-lateral", "el panel de la vista previa"],
  ["previa-alternar", "el botón que lo muestra y lo oculta"],
  ["previa-modo-vivo", "la pestaña Vista previa"],
  ["previa-modo-emulador", "la pestaña Emulador"],
  ["previa-vivo-canvas", "el canvas del layout en vivo"],
  ["previa-vivo-estado", "la línea de estado del layout en vivo"],
  ["previa-lateral-canvas", "el canvas del emulador"],
  ["previa-pulsos", "los controles de clic del emulador"],
  ["previa-oyentes", "los botones de las vistas que responden a un clic"],
  ["previa-pulsos-cuenta", "la cuenta de clics entregados"],
  ["previa-consola", "la consola de la app"],
  ["previa-consola-lista", "las líneas de la consola de la app"],
  ["previa-consola-cabecera", "el resumen de la consola de la app"],
  ["previa-consola-vacio", "el mensaje de «sin salida»"],
  ["previa-log-lista", "el registro del emulador"],
  ["previa-log-cabecera", "la cabecera del registro del emulador"],
  ["previa-log-vacio", "el mensaje de «sin ejecución» del registro del emulador"],
  ["previa-modo-editar", "el lápiz que entra y sale del modo editar"],
  ["previa-paleta", "la paleta de añadir elementos"],
  ["previa-anadir-textview", "el botón que añade un TextView"],
  ["previa-anadir-button", "el botón que añade un Button"],
  ["previa-anadir-imageview", "el botón que añade un ImageView"],
  ["previa-anadir-linearlayout", "el botón que añade un LinearLayout"],
  ["previa-anadir-framelayout", "el botón que añade un FrameLayout"],
  ["previa-anadir-edittext", "el botón que añade un EditText"],
  ["previa-anadir-imagebutton", "el botón que añade un ImageButton"],
  ["previa-anadir-checkbox", "el botón que añade un CheckBox"],
  ["previa-anadir-radiobutton", "el botón que añade un RadioButton"],
  ["previa-anadir-switch", "el botón que añade un Switch"],
  ["previa-anadir-progressbar", "el botón que añade un ProgressBar"],
  ["previa-anadir-seekbar", "el botón que añade un SeekBar"],
  ["previa-anadir-view", "el botón que añade un View"],
  ["previa-anadir-space", "el botón que añade un Space"],
  ["previa-anadir-relativelayout", "el botón que añade un RelativeLayout"],
  ["previa-anadir-scrollview", "el botón que añade un ScrollView"],
  ["previa-anadir-tablelayout", "el botón que añade un TableLayout"],
  ["previa-anadir-gridlayout", "el botón que añade un GridLayout"],
  ["previa-propiedades", "la ficha de propiedades del modo editar"],
  ["previa-propiedades-titulo", "el título de la ficha de propiedades"],
  ["previa-propiedades-campos", "los campos de la ficha de propiedades"],
  ["previa-propiedades-vacio", "el aviso de que no hay nada seleccionado"],
  ["previa-propiedades-plegar", "el botón que pliega la ficha de propiedades"],
  ["previa-propiedades-cerrar", "el botón que cierra la ficha de propiedades"],
  ["previa-propiedades-padre", "el botón que sube la selección al padre"],
  ["previa-propiedades-eliminar", "el botón de basura de la ficha"],
  ["previa-paleta-plegar", "el botón que pliega la paleta"],
  ["previa-paleta-scroll", "la lista con scroll de la paleta"],
  ["previa-editar-deshacer", "el botón que deshace el último cambio del diseño"],
  ["previa-editar-rehacer", "el botón que rehace el último cambio del diseño"],
  ["previa-editar-eliminar", "el botón de basura de la barra del modo editar"],
  ["previa-jerarquia-alternar", "el botón que abre y cierra la jerarquía"],
  ["previa-jerarquia", "la capa del visor de jerarquía"],
  ["previa-jerarquia-lista", "las filas del visor de jerarquía"],
  ["previa-jerarquia-cerrar", "el botón que cierra la jerarquía"],
  ["previa-destino-linea", "la línea de inserción del arrastre"],
  ["previa-destino-hueco", "el hueco discontinuo del arrastre"],
  ["previa-imagen-archivo", "el selector de fichero de imagen de la ficha"],
  ["previa-editar-estado", "la línea de estado del modo editar"],
  ["vista-modo-previa", "la pestaña Vista previa de la vista Pantalla"],
  ["vista-modo-emulador", "la pestaña Emulador de la vista Pantalla"],
  ["vista-layout", "el panel de Vista previa de la vista Pantalla"],
  ["vista-layout-canvas", "el canvas de Vista previa de la vista Pantalla"],
  ["vista-layout-estado", "la línea de estado de Vista previa en la vista Pantalla"],
  ["vista-emulador", "el panel del Emulador de la vista Pantalla"],
  ["vista-log-lista", "el registro del emulador en la vista Pantalla"],
  ["vista-log-cabecera", "la cabecera del registro del emulador en la vista Pantalla"],
  ["vista-log-vacio", "el mensaje de «sin ejecución» en la vista Pantalla"],
  ["marco-vista-lado", "el marco redimensionable de la vista Pantalla"],
  ["vista-tirador-oeste", "la arista izquierda del panel de la vista Pantalla"],
  ["vista-tirador-este", "la arista derecha del panel de la vista Pantalla"],
  ["vista-tirador-norte", "la arista superior del panel de la vista Pantalla"],
  ["vista-tirador-sur", "la arista inferior del panel de la vista Pantalla"],
  ["vista-tirador-noroeste", "la esquina superior izquierda del panel de la vista Pantalla"],
  ["vista-tirador-noreste", "la esquina superior derecha del panel de la vista Pantalla"],
  ["vista-tirador-suroeste", "la esquina inferior izquierda del panel de la vista Pantalla"],
  ["vista-tirador-sureste", "la esquina inferior derecha del panel de la vista Pantalla"],
  ["vista-lado", "la columna de estado y consola de la vista Pantalla"],
  ["previa-seccion-pulsos", "la pestaña Pulsar del emulador"],
  ["previa-seccion-registro", "la pestaña Registro del emulador"],
  ["previa-seccion-consola", "la pestaña Consola de la app del emulador"],
  ["previa-seccion-terminal", "la pestaña Terminal del emulador"],
  ["previa-seccion-terminal", "la pestaña Terminal del emulador"],
  ["vista-seccion-pulsos", "la pestaña Pulsar del emulador en la vista Pantalla"],
  ["vista-seccion-registro", "la pestaña Registro del emulador en la vista Pantalla"],
  ["vista-seccion-consola", "la pestaña Consola de la app en la vista Pantalla"],
  ["vista-seccion-terminal", "la pestaña Terminal en la vista Pantalla"],
  ["previa-terminal-sesion", "el selector de sesión PTY"],
  ["previa-terminal-estado", "el estado de la sesión PTY"],
  ["previa-terminal-iniciar", "el botón para iniciar la sesión PTY persistente"],
  ["previa-terminal-salida", "la salida de la sesión PTY"],
  ["previa-terminal-form", "el formulario de entrada PTY"],
  ["previa-terminal-entrada", "la orden de entrada PTY"],
  ["previa-terminal-enviar", "el botón para enviar entrada PTY"],
  ["vista-terminal-sesion", "el selector de sesión PTY en Pantalla"],
  ["vista-terminal-estado", "el estado de la sesión PTY en Pantalla"],
  ["vista-terminal-iniciar", "el botón para iniciar la sesión PTY en Pantalla"],
  ["vista-terminal-salida", "la salida de la sesión PTY en Pantalla"],
  ["vista-terminal-form", "el formulario de entrada PTY en Pantalla"],
  ["vista-terminal-entrada", "la orden de entrada PTY en Pantalla"],
  ["vista-terminal-enviar", "el botón para enviar entrada PTY en Pantalla"],
  ["vista-seccion-terminal", "la pestaña Terminal en la vista Pantalla"],
  ["vista-pulsos", "los controles de clic en la vista Pantalla"],
  ["vista-oyentes", "los botones de las vistas que responden a un clic en la vista Pantalla"],
  ["vista-pulsos-cuenta", "la cuenta de clics entregados en la vista Pantalla"],
  ["vista-pulsos-nota", "el aviso de que no hay vistas que pulsar en la vista Pantalla"],
  ["vista-consola", "la consola de la app en la vista Pantalla"],
  ["vista-consola-lista", "las líneas de la consola de la app en la vista Pantalla"],
  ["vista-consola-cabecera", "el resumen de la consola de la app en la vista Pantalla"],
  ["vista-consola-vacio", "el mensaje de «sin salida» en la vista Pantalla"],
  ["previa-pulsos-nota", "la nota de las vistas que responden a un clic"],
  ["previa-emulador-controles", "la barra de controles del emulador"],
  ["previa-energia", "el control de energía del emulador"],
  ["previa-reiniciar", "el botón de reiniciar el emulador"],
  ["previa-usar-ultima", "el botón de usar la última apk guardada"],
  ["previa-abrir-paquete", "el botón para abrir APK/AAB en el emulador"],
  ["previa-pantalla-tamano", "el selector de tamaño de pantalla del emulador"],
  ["previa-pantalla-personalizada", "los campos del tamaño personalizado del emulador"],
  ["previa-pantalla-ancho", "el ancho personalizado del emulador"],
  ["previa-pantalla-alto", "el alto personalizado del emulador"],
  ["previa-pantalla-completa", "el botón de pantalla completa del emulador"],
  ["previa-salir-completa", "el botón de salir de pantalla completa del emulador"],
  ["previa-inspector", "la capa flotante de registro y consola del panel"],
  ["previa-inspector-asidero", "el asa de arrastre del registro y consola del panel"],
  ["previa-inspector-minimizar", "el botón que minimiza y restaura el registro y consola del panel"],
  ["previa-inspector-acoplar-izquierda", "el botón que acopla el panel al borde izquierdo"],
  ["previa-inspector-acoplar-derecha", "el botón que acopla el panel al borde derecho"],
  ["previa-inspector-acoplar-arriba", "el botón que acopla el panel al borde superior"],
  ["previa-inspector-acoplar-abajo", "el botón que acopla el panel al borde inferior"],
  ["previa-inspector-soltar", "el botón que suelta el panel y lo deja flotante"],
  ...["oeste", "este", "norte", "sur", "noroeste", "noreste", "suroeste", "sureste"]
    .map((eje) => ["previa-inspector-tirador-" + eje, `el tirador ${eje} del panel flotante`]),
  ["previa-inspector-cerrar", "el botón que cierra el registro y la consola del panel"],
  ["previa-inspector-abrir", "el botón que abre el registro y la consola del panel"],
  ["editor-apps", "el registro de apps junto a la previsualización dividida del Editor"],
  ["editor-apps-lista", "la lista de apps instaladas junto al Editor"],
  ["editor-apps-estado", "el estado del registro de apps junto al Editor"],
  ["editor-apps-vacias", "el estado vacío del registro de apps junto al Editor"],
  ["previa-detalle-modelo", "el detalle del modelo en la capa flotante del panel"],
  ["vista-cuerpo", "la superficie del emulador de la vista Pantalla"],
  ["vista-emulador-controles", "la barra de controles del emulador en Pantalla"],
  ["vista-energia", "el control de energía del emulador en Pantalla"],
  ["vista-reiniciar", "el botón de reiniciar el emulador en Pantalla"],
  ["vista-usar-ultima", "el botón de usar la última apk guardada en Pantalla"],
  ["vista-abrir-paquete", "el botón para abrir APK/AAB en Pantalla"],
  ["vista-pantalla-tamano", "el selector de tamaño de pantalla en Pantalla"],
  ["vista-pantalla-personalizada", "los campos del tamaño personalizado en Pantalla"],
  ["vista-pantalla-ancho", "el ancho personalizado en Pantalla"],
  ["vista-pantalla-alto", "el alto personalizado en Pantalla"],
  ["vista-pantalla-completa", "el botón de pantalla completa en Pantalla"],
  ["vista-salir-completa", "el botón de salir de pantalla completa en Pantalla"],
  ["vista-inspector-cerrar", "el botón que cierra el registro y la consola en Pantalla"],
  ["vista-inspector-abrir", "el botón que abre el registro y la consola en Pantalla"],
  ["vista-lado-detalle", "el detalle del modelo en la consola flotante de Pantalla"],
  ["vista-lado-asidero", "el asa de arrastre de la consola flotante de Pantalla"],
  ["vista-lado-minimizar", "el botón que minimiza y restaura la consola de Pantalla"],
  ["vista-lado-acoplar-izquierda", "el botón que acopla la consola al borde izquierdo"],
  ["vista-lado-acoplar-derecha", "el botón que acopla la consola al borde derecho"],
  ["vista-lado-acoplar-arriba", "el botón que acopla la consola al borde superior"],
  ["vista-lado-acoplar-abajo", "el botón que acopla la consola al borde inferior"],
  ["vista-lado-soltar", "el botón que suelta la consola y la deja flotante"],
]) {
  if (!ids.has(id)) mal(`${donde} (${id}) no está en index.html`);
}
const mainEditorApps = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
if (!/prefijo:\s*["']editor-apps["']/.test(mainEditorApps) ||
    !/launcherEditor\.iniciar\(\)/.test(mainEditorApps) ||
    !/launcherEditor\.actualizar\(\)/.test(mainEditorApps)) {
  mal("el registro del Editor no comparte el launcher OPFS ni se refresca tras migración");
}
if (!/<input type="file" id="abrir-paquete-emulador"[^>]*accept="[^"]*\.apk,[^"]*\.aab/.test(html)) {
  mal("el selector del emulador no acepta APK y AAB");
}

// Las secciones del emulador son contrato: cuatro pestañas por superficie, cada una apuntando a su
// panel con aria-controls, y exactamente una activa. Así alternar no esconde contenido perdido: los
// cuatro paneles siguen en el DOM y solo cambia `hidden`.
for (const [nombre, botones, paneles] of [
  ["panel", ["previa-seccion-pulsos", "previa-seccion-registro", "previa-seccion-consola", "previa-seccion-terminal"],
    { pulsos: "previa-pulsos", registro: "previa-log", consola: "previa-consola", terminal: "previa-terminal" }],
  ["Pantalla", ["vista-seccion-pulsos", "vista-seccion-registro", "vista-seccion-consola", "vista-seccion-terminal"],
    { pulsos: "vista-pulsos", registro: "vista-log", consola: "vista-consola", terminal: "vista-terminal" }],
]) {
  let activos = 0;
  for (const id of botones) {
    const etiqueta = new RegExp(`<button id="${id}"[^>]*>`).exec(html);
    if (!etiqueta) { mal(`la pestaña ${id} de las secciones del emulador no está en index.html`); continue; }
    const control = /aria-controls="([^"]+)"/.exec(etiqueta[0]);
    if (!control) { mal(`la pestaña ${id} no declara aria-controls`); continue; }
    if (!ids.has(control[1])) mal(`la pestaña ${id} apunta a ${control[1]}, que no existe`);
    if (!/role="tab"/.test(etiqueta[0])) mal(`la pestaña ${id} no declara role="tab"`);
    if (/aria-selected="true"/.test(etiqueta[0])) activos++;
  }
  if (activos !== 1) mal(`las secciones del emulador (${nombre}) tienen ${activos} pestañas activas y debe haber una`);
  for (const [clave, idPanel] of Object.entries(paneles)) {
    const etiqueta = new RegExp(`<(section|div) id="${idPanel}"[^>]*>`).exec(html);
    if (!etiqueta) { mal(`el panel ${idPanel} de las secciones del emulador no está en index.html`); continue; }
    if (!new RegExp(`data-seccion="${clave}"`).test(etiqueta[0])) {
      mal(`el panel ${idPanel} no declara data-seccion="${clave}"`);
    }
    const oculto = /hidden/.test(etiqueta[0]);
    if (clave !== "pulsos" && !oculto) mal(`el panel ${idPanel} no empieza oculto`);
    if (clave === "pulsos" && oculto) mal(`el panel ${idPanel} es la sección por defecto y empieza oculto`);
    if (!/previa-seccion/.test(etiqueta[0])) mal(`el panel ${idPanel} no lleva la clase previa-seccion`);
  }
}
if (!/id="previa-modo-editar"[^>]*aria-label="Editar layout"/.test(html)) {
  mal("el lápiz del modo editar no se llama «Editar layout»");
}
if (!/id="previa-modo-editar"[^>]*aria-pressed="false"/.test(html)) {
  mal("el lápiz del modo editar no declara aria-pressed");
}
if (!/id="previa-paleta"[^>]*hidden/.test(html)) {
  mal("la paleta de añadir empieza visible: solo debe verse en modo editar");
}
for (const tipo of ["TextView", "Button", "ImageView", "LinearLayout", "FrameLayout", "EditText",
  "ImageButton", "CheckBox", "RadioButton", "Switch", "ProgressBar", "SeekBar", "View", "Space",
  "RelativeLayout", "ScrollView", "TableLayout", "GridLayout"]) {
  if (!new RegExp('data-tipo="' + tipo + '"').test(html)) mal("la paleta no ofrece " + tipo);
  // cada botón se anuncia con su nombre y se alcanza con Tab: no basta el `title`
  if (!new RegExp('<button[^>]*data-tipo="' + tipo + '"[^>]*aria-label=').test(html)) {
    mal("el botón de la paleta de " + tipo + " no tiene aria-label");
  }
}
// La paleta se agrupa por categorías y el orden del HTML es el de la herramienta: una lista
// corrida de 18 tipos no se recorre. Cada tipo aparece una vez y el grupo tiene su encabezado.
const gruposDePaleta = layoutEditor.gruposPaleta();
const tiposAgrupados = gruposDePaleta.flatMap((g) => g.tipos);
const tiposDeLaPaleta = layoutEditor.tiposDisponibles();
if (gruposDePaleta.length !== 7) mal("la paleta no tiene siete categorías: " + gruposDePaleta.length);
for (const grupo of gruposDePaleta) {
  if (!grupo.tipos.length) mal("la categoría " + grupo.titulo + " está vacía");
  if (!new RegExp('<span class="previa-paleta-categoria">' + grupo.titulo + "</span>").test(html)) {
    mal("index.html no pinta la categoría " + grupo.titulo);
  }
}
if (tiposAgrupados.length !== tiposDeLaPaleta.length) {
  mal("la paleta agrupada no cubre los tipos: " + tiposAgrupados.length + " de " + tiposDeLaPaleta.length);
}
if (new Set(tiposAgrupados).size !== tiposAgrupados.length) mal("la paleta repite un tipo");
for (const tipo of tiposDeLaPaleta) {
  if (!tiposAgrupados.includes(tipo)) mal("la paleta no agrupa " + tipo);
}
const tiposEnElHtml = [...html.matchAll(/data-tipo="([^"]+)"/g)].map((m) => m[1]);
if (tiposEnElHtml.join(",") !== tiposAgrupados.join(",")) {
  mal("el orden de la paleta del HTML no es el de layout-editor.js: " + tiposEnElHtml.join(","));
}
if (!/id="previa-paleta-scroll"[^>]*aria-label=/.test(html)) {
  mal("la lista de la paleta no se anuncia para lectores de pantalla");
}
// la raíz se selecciona con un clic en el hueco del dibujo, no con un botón
if (ids.has("previa-seleccionar-raiz")) {
  mal("el botón «Layout raíz» sigue en index.html: la raíz se selecciona con el clic en el hueco");
}
// las capas del modo editar: acciones, visor de jerarquía, indicador de destino y selector de imagen
for (const [id, donde] of [
  ["previa-editar-deshacer", "el botón de deshacer del diseñador"],
  ["previa-editar-rehacer", "el botón de rehacer del diseñador"],
  ["previa-editar-eliminar", "la basura de la barra del modo editar"],
  ["previa-propiedades-eliminar", "la basura de la ficha"],
  ["previa-propiedades-padre", "el botón «↑ Padre» de la ficha"],
  ["previa-jerarquia-alternar", "el interruptor del visor de jerarquía"],
  ["previa-jerarquia", "la capa del visor de jerarquía"],
  ["previa-jerarquia-lista", "la lista del visor de jerarquía"],
  ["previa-jerarquia-cerrar", "el botón que cierra la jerarquía"],
  ["previa-destino-linea", "la línea de destino del arrastre"],
  ["previa-destino-hueco", "el hueco de destino del arrastre"],
  ["previa-imagen-archivo", "el selector de fichero de imagen"],
]) {
  if (!ids.has(id)) mal(`falta ${donde} (${id}) en index.html`);
}
if (!/id="previa-editar-eliminar"[^>]*aria-label="Eliminar elemento"/.test(html)) {
  mal("la basura del modo editar no se llama «Eliminar elemento»");
}
if (!/id="previa-propiedades-eliminar"[^>]*aria-label="Eliminar elemento"/.test(html)) {
  mal("la basura de la ficha no se llama «Eliminar elemento»");
}
if (!/id="previa-jerarquia"[^>]*hidden/.test(html)) {
  mal("el visor de jerarquía no empieza cerrado");
}
if (!/id="previa-destino-linea"[^>]*hidden/.test(html) ||
    !/id="previa-destino-hueco"[^>]*hidden/.test(html)) {
  mal("los indicadores de destino no empiezan ocultos");
}
if (!/id="previa-imagen-archivo"[^>]*accept="image\/\*"/.test(html)) {
  mal("el selector de imagen no acepta image/*");
}
// el modo «en vivo» dibuja el layout: no puede quedar ni un visor de código XML en el panel
for (const idViejo of ["previa-xml", "previa-xml-codigo", "previa-xml-estado", "previa-modo-xml"]) {
  if (ids.has(idViejo)) mal(`el visor de código XML (${idViejo}) sigue en index.html`);
}
const panelPrevia = /<aside id="previa-lateral"[^]*?<\/aside>/.exec(html);
if (!panelPrevia) {
  mal("no se encuentra el panel de la vista previa en index.html");
} else {
  const inicioEmulador = panelPrevia[0].indexOf('id="previa-render"');
  const layoutEnVivo = inicioEmulador < 0 ? panelPrevia[0] : panelPrevia[0].slice(0, inicioEmulador);
  if (/<pre\b/.test(layoutEnVivo)) mal("la vista previa del layout enseña un <pre>: eso es código, no un layout");
  if (/previa-xml/.test(panelPrevia[0])) mal("el panel de la previa conserva el visor de XML");
  if (!/<canvas id="previa-vivo-canvas"/.test(panelPrevia[0])) mal("el modo en vivo no tiene canvas propio");
}
if (!/<div[^>]*id="separador-previa"[^>]*role="separator"/.test(html) &&
    !/<div[^>]*role="separator"[^>]*id="separador-previa"/.test(html)) {
  mal("el separador no declara role=separator");
}
if (!/id="separador-previa"[^>]*tabindex="0"|tabindex="0"[^>]*id="separador-previa"/.test(html)) {
  mal("el separador no es enfocable por teclado");
}
if (!/id="previa-modo-vivo"[^>]*role="tab"/.test(html) || !/id="previa-modo-emulador"[^>]*role="tab"/.test(html)) {
  mal("los dos modos de la previa no son role=tab");
}
if (!/id="previa-log"[^>]*role="log"/.test(html)) mal("el registro del emulador no es role=log");
if (!/id="previa-consola"[^>]*role="log"/.test(html)) mal("la consola de la app no es role=log");
// los dos paneles son distintos y se llaman distinto: uno es el registro del emulador y el otro la
// salida de la app. La consola de los comandos es la del panel inferior, que conserva su id
if (!/id="previa-log"[^>]*aria-label="Registro del emulador"/.test(html)) {
  mal("el panel de capturas no se llama «Registro del emulador»");
}
if (!/id="previa-consola"[^>]*aria-label="Consola de la app"/.test(html)) {
  mal("el panel de salida no se llama «Consola de la app»");
}
if (!/id="consola-pestana"/.test(html)) mal("la consola de los comandos desapareció del panel inferior");

// §343: el panel inferior es el módulo `compilacion`. El id y el `aria-controls` del botón
// «Compilar» son contrato: si falta cualquiera de los dos, la prueba debe fallar aquí.
if (!/id="panel-inferior"/.test(html)) mal('index.html no tiene id="panel-inferior"');
if (!/aria-controls="panel-inferior"/.test(html)) mal('index.html no tiene aria-controls="panel-inferior"');
if (!/id="panel-inferior"[^>]*data-modulo="compilacion"/.test(html)) {
  mal('index.html no declara #panel-inferior como módulo "compilacion"');
}
const ejesModulo = [...html.matchAll(/data-eje="([^"]+)"/g)].map((m) => m[1]);
for (const eje of ["norte", "sur", "este", "oeste", "noreste", "noroeste", "sureste", "suroeste"]) {
  if (!ejesModulo.includes(eje)) mal(`falta el tirador ${eje} del módulo compilacion`);
}
if (/height: 34vh/.test(fuenteEstilo) ||
    !/height:\s*min\(var\(--modulo-alto[^;]*\).*?\);/s.test(fuenteEstilo) ||
    !/max-height:\s*min\(var\(--modulo-alto[^;]*\).*?\);/s.test(fuenteEstilo)) {
  mal("style.css no alinea el alto del panel inferior con la geometría del módulo");
}
if (!/aplicarModuloCompilacion/.test(pestana)) {
  mal("pestana.js no aplica la geometría del módulo al panel inferior");
}

// §344: el explorador y el editor son módulos declarados en el DOM. Se conservan el undo tree,
// la carga diferida (`texto = null`), el `readOnly` de la pestaña en carga y el `ResizeObserver`.
if (!/class="lateral modulo" data-modulo="explorador"/.test(html)) {
  mal('index.html no declara el explorador como módulo data-modulo="explorador"');
}
if (!/class="editor modulo" data-modulo="editor"/.test(html)) {
  mal('index.html no declara el editor como módulo data-modulo="editor"');
}
if (!/montarModulosBasicos/.test(pestana) || !/MODULOS_DOM/.test(pestana)) {
  mal("pestana.js no cablea los módulos declarados en el DOM");
}
if (!/ARBOL\.abiertos/.test(pestana) || !/readOnly/.test(pestana) || !/ResizeObserver/.test(pestana)) {
  mal("el módulo explorador/editor perdió el árbol, la carga diferida o el ResizeObserver");
}
if (!/typeof vista !== "string"/.test(js)) {
  mal("vistas.js conmuta de vista con un gesto de módulo en lugar de solo con data-vista");
}

// §345: el teléfono del editor y el lienzo de Pantalla son el mismo módulo `previa`. Los dos
// puntos de clic, `canvas.__espacio`, la pantalla completa y la pausa del ajuste siguen ahí.
if (!/id="marco-previa"[^>]*data-modulo="previa"/.test(html)) {
  mal('index.html no declara #marco-previa como módulo "previa"');
}
if (!/class="previa-marco previa-marco-vista" data-modulo="previa"/.test(html)) {
  mal("index.html no declara el lienzo de Pantalla como módulo previa");
}
if (!/id="vista-previa"/.test(html) || !/id="previa-lateral-canvas"/.test(html)) {
  mal("index.html perdió uno de los dos canvas en los que se pulsa el emulador");
}
if (!/canvas\.__espacio = \{ ancho, alto \}/.test(fuentePreviaEstado)) {
  mal("previa-panel.js dejó de publicar el espacio real del canvas");
}
if (!/pausarAjuste: pausarAjusteCanvas/.test(fuentePreviaEstado) ||
    !/PREVIA_PANEL\.pausarAjuste/.test(pestana)) {
  mal("un gesto del módulo previa no pausa el ajuste del canvas");
}
if (!/pantalla-completa/.test(fuentePreviaEstado)) {
  mal("previa-panel.js perdió la pantalla completa del emulador");
}
// el canvas del render se puede pulsar: sin foco ni manejador no habría forma de tocar la app
if (!/<canvas id="previa-lateral-canvas"[^>]*tabindex="0"/.test(html)) {
  mal("el canvas del render no es enfocable: no se puede pulsar con el teclado");
}
if (!/id="previa-vivo"[^>]*role="tabpanel"/.test(html) || !/id="previa-render"[^>]*role="tabpanel"/.test(html)) {
  mal("los paneles en vivo y emulador no son role=tabpanel");
}
// los modos se llaman por lo que hacen: «Vista previa» dibuja el XML y «Emulador» ejecuta los
// eventos de la app. Los nombres viejos no pueden volver a la interfaz.
if (/Render \(eventos\)|En vivo<|>En vivo/.test(html)) {
  mal("index.html conserva un nombre viejo de modo (Render (eventos) o En vivo)");
}
if (!/>Vista previa<\/button>/.test(html) || !/>Emulador<\/button>/.test(html)) {
  mal("las pestañas de modo no se llaman Vista previa y Emulador");
}
if (!/id="previa-modo-vivo"[^>]*>Vista previa</.test(html) || !/id="previa-modo-emulador"[^>]*>Emulador</.test(html)) {
  mal("los ids de modo no llevan el nombre nuevo en su texto");
}
// el nombre viejo tampoco vale en un `aria-label`: el mismo control —el canvas del emulador— decía
// «Vista previa aproximada…» en el panel y «Emulador: …» en Pantalla. Las dos superficies se
// anuncian igual, y el modo Vista previa no se cuela en el canvas que ejecuta la app.
if (/aria-label="Vista previa[^"]*pantalla del apk/.test(html)) {
  mal("el canvas del emulador conserva «Vista previa» en su aria-label");
}
const canvasEmulador = [...html.matchAll(/<canvas id="(previa-lateral-canvas|vista-previa)"[^>]*aria-label="([^"]*)"/g)];
if (canvasEmulador.length !== 2) mal("los dos canvas del emulador no declaran aria-label");
for (const [, idCanvas, rotulo] of canvasEmulador) {
  if (!/^Emulador: /.test(rotulo)) mal("el canvas " + idCanvas + " no se anuncia como «Emulador: …»: " + rotulo);
}
// los ocho tiradores de cada marco: role=separator, el eje en data-eje y el cursor que toca
for (const tirador of html.matchAll(/<div id="([^"]*tirador[^"]*|[^"]*separador-previa)"[^>]*>/g)) {
  const etiqueta = tirador[0];
  if (!/role="separator"/.test(etiqueta)) mal("el tirador " + tirador[1] + " no es role=separator");
  if (!/data-eje="(oeste|este|norte|sur|noroeste|noreste|suroeste|sureste)"/.test(etiqueta)) {
    mal("el tirador " + tirador[1] + " no declara su eje");
  }
  if (!/aria-controls="(previa-lateral|vista-lado|previa-inspector)"/.test(etiqueta)) {
    mal("el tirador " + tirador[1] + " no dice qué panel redimensiona");
  }
}
const tiradoresPanel = [...html.matchAll(/id="(tirador-previa-[a-z]+|separador-previa)"/g)].length;
if (tiradoresPanel !== 8) mal("la vista previa no tiene sus ocho tiradores: " + tiradoresPanel);
const tiradoresVista = [...html.matchAll(/id="vista-tirador-[a-z]+"/g)].length;
if (tiradoresVista !== 8) mal("la vista Pantalla no tiene sus ocho tiradores: " + tiradoresVista);
const tiradoresFlotante = [...html.matchAll(/id="previa-inspector-tirador-[a-z]+"/g)].length;
if (tiradoresFlotante !== 8) mal("la capa flotante no tiene sus ocho tiradores: " + tiradoresFlotante);
// el rótulo de tipo/id sobre un nodo lo pinta el pintor compartido; este módulo no añade el suyo,
// porque el panel y el emulador deben enseñar lo mismo sin duplicar el dibujo
const fuentePrevia = fs.readFileSync(path.join(__dirname, "previa-panel.js"), "utf8");
if (/\bfillText\s*\(/.test(fuentePrevia)) {
  mal("previa-panel.js pinta texto en el canvas: el rótulo del nodo es del pintor compartido");
}

// 7. el resaltador del editor es puro y se puede probar sin DOM; si se rompe, el código se
// queda sin color o, peor, el HTML del resaltado se come el texto
// La firma automática del modo intercambio se deriva del .java activo sin tocar el DOM.
const firmaAuto = pestanaMod.firmaPorDefectoDe(
  "package com.hola.apkcstudio;\npublic class MainActivity extends Activity {}\n",
  "/proyecto/src/com/hola/apkcstudio/MainActivity.java");
if (firmaAuto !== "Lcom/hola/apkcstudio/MainActivity;") {
  mal("la firma automática no deriva la clase del .java activo: " + firmaAuto);
}
if (pestanaMod.firmaPorDefectoDe("class SinPaquete {}", "/proyecto/src/SinPaquete.java") !==
    "LSinPaquete;") {
  mal("la firma automática no admite el paquete por defecto");
}
if (pestanaMod.firmaPorDefectoDe("", "/proyecto/res/layout/main.xml") !== "") {
  mal("la firma automática inventa una clase donde no hay fuente Java");
}
// El Contador pone el `onClick` en una anónima: intercambiar la clase exterior deja el clic viejo.
// La firma tiene que ser la del listener, no la de MainActivity.
const actContadorSwap = [
  "package com.hola.contador;",
  "import android.app.*;",
  "import android.view.*;",
  "public class MainActivity extends Activity {",
  "    TextView total;",
  "    public void onCreate(Bundle b) {",
  "        total = (TextView) findViewById(R.id.total);",
  "        findViewById(R.id.pulsar).setOnClickListener(new View.OnClickListener() {",
  "            public void onClick(View v) { total.setText(\"Pulsos\"); }",
  "        });",
  "    }",
  "}",
  "",
].join("\n");
const rutaContadorSwap = "/proyecto/src/com/hola/contador/MainActivity.java";
const firmaListenerSwap = "Lcom/hola/contador/MainActivity$1;/onClick(Landroid/view/View;)V";
// Esta forma `$1` es solo la derivación desde el fuente, para rellenar el campo sin modelo.
if (pestanaMod.firmaPorDefectoDe(actContadorSwap, rutaContadorSwap) !== firmaListenerSwap) {
  mal("la firma automática eligió la clase exterior en vez del OnClickListener anónimo: " +
    pestanaMod.firmaPorDefectoDe(actContadorSwap, rutaContadorSwap));
}
// LÍMITE DECLARADO: el ordinal `$N` que `firmaPorDefectoDe` saca del fuente NO es un anclaje. Si se
// borra una anónima intermedia, `javac` renumera las demás y el dex nuevo puede no traer la clase con
// ese nombre. El anclaje verdadero lo publica la ejecución: `ejecucion.oyentes` lleva
// `oyenteRegistrado.oyente.clase` por idRef (previewinterprete.go:616-622). La falsación con una
// anónima intermedia borrada es `TestDeltaBorraElOyenteIntermedioSinRenumerar`, en la suite Go del
// frente A; esta suite node solo comprueba que la interfaz lee la clase real cuando está disponible.
const modeloAnclado = {
  ejecucion: {
    oyentes: [
      { id: "id/runnable", idRef: "0x7f010001",
        oyenteRegistrado: { oyente: { clase: "Lcom/hola/contador/MainActivity$1;" } } },
      { id: "id/pulsar", idRef: "0x7f010000",
        oyenteRegistrado: { oyente: { clase: "Lcom/hola/contador/MainActivity$2;" } } },
    ],
  },
};
if (previaPanel.claseOyenteDe(modeloAnclado, "id/pulsar") !== "Lcom/hola/contador/MainActivity$2;") {
  mal("el anclaje por idRef no lee la clase real del oyente registrado");
}
if (previaPanel.claseOyenteDe(modeloAnclado, "id/runnable") !== "Lcom/hola/contador/MainActivity$1;") {
  mal("el anclaje por idRef confunde dos anónimas del mismo modelo");
}
if (previaPanel.claseOyenteDe(modeloAnclado, "0x7f010000") !== "Lcom/hola/contador/MainActivity$2;") {
  mal("el anclaje no acepta el idRef que el panel envía a --pulsar");
}
if (previaPanel.claseOyenteDe(modeloAnclado, "id/ausente") !== "") {
  mal("el anclaje inventa una clase para un idRef que el modelo no registró");
}
if (previaPanel.claseOyenteDe(
      { ejecucion: { oyentes: [{ id: "id/pulsar", idRef: "0x7f010000" }] } }, "id/pulsar") !== "") {
  mal("el anclaje finge una clase cuando el modelo no publica oyenteRegistrado");
}
// La derivación desde fuente sigue siendo un recurso de la interfaz cuando no hay modelo: cuenta
// las anónimas anteriores al listener, pero no se presenta como contrato del intercambio.
const conRunnableSwap = actContadorSwap.replace("        total =",
  "        new Runnable() { public void run() {} }.run();\n        total =");
if (pestanaMod.firmaPorDefectoDe(conRunnableSwap, rutaContadorSwap) !==
    firmaListenerSwap.replace("$1;", "$2;")) {
  mal("la derivación desde fuente no cuenta las anónimas anteriores al listener");
}
// Las plantillas sin anónima declaran la interfaz en la propia actividad.
const oyenteDirectoSwap = "package com.hola.lienzo;\npublic class MainActivity " +
  "implements View.OnClickListener {\n    public void onClick(View v) {}\n}\n";
if (pestanaMod.firmaPorDefectoDe(oyenteDirectoSwap, "/proyecto/src/MainActivity.java") !==
    "Lcom/hola/lienzo/MainActivity;/onClick(Landroid/view/View;)V") {
  mal("la firma automática no reconoce el OnClickListener de la actividad");
}
{
  // Con un dex en la mano se comprueba que la anónima existe; si no está se degrada a la clase.
  // `nota` y el campo de la firma necesitan un DOM mínimo, que se retira al terminar.
  const anteriorDocumento = globalThis.document;
  const anteriorActiva = pestanaMod.DOCUMENTOS.activa;
  const campoFirma = { value: "Lcom/manual/Otra;/metodo()V" };
  globalThis.document = {
    getElementById: (id) => id === "hotswap-firma" ? campoFirma : null,
  };
  const documentoFirma = { ruta: rutaContadorSwap, texto: actContadorSwap, sucio: false, hist: null };
  pestanaMod.DOCUMENTOS.lista.push(documentoFirma);
  pestanaMod.DOCUMENTOS.activa = rutaContadorSwap;
  try {
    const dexSinAnonima = new TextEncoder().encode("Lcom/hola/contador/MainActivity;");
    if (pestanaMod.firmaPorDefectoDe(actContadorSwap, rutaContadorSwap, dexSinAnonima) !==
        "Lcom/hola/contador/MainActivity$1;") {
      mal("la firma automática no degrada a la anónima cuando el dex no la trae");
    }
    const dexConAnonima = new TextEncoder().encode(firmaListenerSwap);
    if (pestanaMod.firmaPorDefectoDe(actContadorSwap, rutaContadorSwap, dexConAnonima) !==
        firmaListenerSwap) {
      mal("la firma automática no conserva el método cuando el dex sí trae la anónima");
    }
    // El anclaje por idRef GANA en producción: aunque el fuente siga diciendo $1, el modelo
    // publica la clase real $2 y es esa la que tiene que viajar en `--intercambiar`.
    campoFirma.value = "";
    const modeloAncladoProduccion = {
      ejecucion: {
        pulsaciones: ["id/pulsar"],
        oyentes: [{ id: "id/pulsar", idRef: "0x7f010000",
          oyenteRegistrado: { oyente: { clase: "Lcom/hola/contador/MainActivity$2;" } } }],
      },
    };
    pestanaMod.actualizarFirmaAutomatica(null, modeloAncladoProduccion);
    if (campoFirma.value !== "Lcom/hola/contador/MainActivity$2;/onClick(Landroid/view/View;)V") {
      mal("la firma que viaja no usa la clase anclada por idRef: " + campoFirma.value);
    }
    // una firma escrita a mano gana: ni el cambio de pestaña ni el dex la pisan
    campoFirma.value = "Lcom/manual/Otra;/metodo()V";
    pestanaMod.actualizarFirmaAutomatica(dexConAnonima);
    if (pestanaMod.firmaDeHotswap() !== campoFirma.value ||
        campoFirma.value !== "Lcom/manual/Otra;/metodo()V") {
      mal("la firma automática pisó una firma escrita a mano");
    }
  } finally {
    pestanaMod.DOCUMENTOS.lista.splice(pestanaMod.DOCUMENTOS.lista.indexOf(documentoFirma), 1);
    pestanaMod.DOCUMENTOS.activa = anteriorActiva;
    if (anteriorDocumento === undefined) delete globalThis.document;
    else globalThis.document = anteriorDocumento;
  }
}

const java = pestanaMod.resaltar("package x;\n// hola\npublic class X {}\n", "java");
if (!/<span class="palabra">package<\/span>/.test(java)) mal("el resaltador no pinta package");
if (!/<span class="comentario">\/\/ hola<\/span>/.test(java)) mal("el resaltador no pinta el comentario");
const anotado = pestanaMod.resaltar("@Override int x = 42; char c = 'a';", "java");
if (!/class="anotacion">@Override</.test(anotado)) mal("el resaltador no pinta la anotación");
if (!/class="numero">42</.test(anotado)) mal("el resaltador no pinta el número");
if (!/class="cadena">'a'</.test(anotado)) mal("el resaltador no pinta el char");
const xml = pestanaMod.resaltar('<manifest package="x">', "xml");
if (!/class="etiqueta">manifest</.test(xml)) mal("el resaltador no pinta la etiqueta XML");
if (!/class="atributo">package</.test(xml)) mal("el resaltador no pinta el atributo XML");
if (pestanaMod.esXml("package x;") || !pestanaMod.esXml('<?xml version="1.0"?>')) mal("esXml no distingue Java de XML");
if (pestanaMod.esXml("package x; import java.util.List; class X { List<String> xs; }"))
  mal("esXml confunde los genéricos de Java con etiquetas XML");
if (!pestanaMod.esXml('<!-- c --><resources><string name="x">y</string></resources>'))
  mal("esXml no reconoce un recurso que empieza por comentario");

// el guardado del manifiesto tiene un veto: pasa lo que deja `<manifest>` por raíz después de los
// prólogos que apkc traga (BOM, espacios, declaración XML, comentarios y DOCTYPE), y no pasa el
// XML de un layout ni otro elemento raíz. El XML de un layout no puede guardarse en esa pestaña.
if (!pestanaMod.pareceManifiesto('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="x"/>'))
  mal("pareceManifiesto rechaza un manifiesto sin declaración");
if (!pestanaMod.pareceManifiesto('<?xml version="1.0" encoding="utf-8"?>\n<manifest package="x">\n</manifest>\n'))
  mal("pareceManifiesto rechaza un manifiesto con declaración XML");
if (!pestanaMod.pareceManifiesto('\uFEFF  \n<?xml version="1.0"?><manifest package="x"/>'))
  mal("pareceManifiesto rechaza un manifiesto con BOM y espacios delante");
// los prólogos que el parser de apkc se salta no pueden hacer que el veto sea más estricto
if (!pestanaMod.pareceManifiesto('<!--x--><manifest package="x"/>'))
  mal("pareceManifiesto rechaza un comentario delante de manifest");
if (!pestanaMod.pareceManifiesto('<?xml version="1.0"?><!--c--><manifest/>'))
  mal("pareceManifiesto rechaza declaración y comentario delante de manifest");
if (!pestanaMod.pareceManifiesto('<!DOCTYPE manifest><manifest/>'))
  mal("pareceManifiesto rechaza un DOCTYPE delante de manifest");
if (!pestanaMod.pareceManifiesto('<!DOCTYPE manifest [ <!ENTITY x "y"> ]>\n<!--a\nb--><manifest\n package="x"/>'))
  mal("pareceManifiesto rechaza DOCTYPE con subconjunto interno y comentario multilínea");
if (!pestanaMod.pareceManifiesto('<!doctype manifest><manifest/>'))
  mal("pareceManifiesto rechaza un doctype en minúsculas");
if (!pestanaMod.pareceManifiesto('<!DOCTYPE manifest SYSTEM "a>b"><manifest/>'))
  mal("pareceManifiesto rechaza un DOCTYPE con > dentro de las comillas");
if (!pestanaMod.pareceManifiesto("<!DOCTYPE manifest PUBLIC 'a>b' [ <!ENTITY x \"y>z\"> ]><manifest/>"))
  mal("pareceManifiesto rechaza un DOCTYPE con comillas simples y dobles antes del manifiesto");
if (!pestanaMod.pareceManifiesto('<manifest\n xmlns:android="http://schemas.android.com/apk/res/android">'))
  mal("pareceManifiesto rechaza manifest con salto de línea");
if (pestanaMod.pareceManifiesto('<?xml version="1.0" encoding="utf-8"?>\n<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" />'))
  mal("pareceManifiesto acepta el XML de un layout");
if (pestanaMod.pareceManifiesto('<LinearLayout manifest="x"/>') ||
    pestanaMod.pareceManifiesto('<manifestacion/>') || pestanaMod.pareceManifiesto('<android:manifest/>'))
  mal("pareceManifiesto acepta otro elemento que empieza por manifest");
if (pestanaMod.pareceManifiesto("") || pestanaMod.pareceManifiesto("package x;"))
  mal("pareceManifiesto acepta un contenido vacío o Java");

// los códigos ANSI de apkc no se enseñan crudos: se convierten en spans con su color
const color = pestanaMod.consolaHtml("\u001b[31mrojo\u001b[0m y \u001b[1;34mazul\u001b[0m");
if (!/class="consola-fg-1">rojo</.test(color) || !/class="consola-fuerte consola-fg-4">azul</.test(color))
  mal("consolaHtml no traduce los colores ANSI");
if (/\u001b/.test(color)) mal("consolaHtml deja códigos de escape en la consola");
if (!/&lt;b&gt;/.test(pestanaMod.consolaHtml("<b>"))) mal("consolaHtml no escapa el HTML");
// una salida `ruta:línea` se convierte en un enlace que abre el fichero
const conSalto = pestanaMod.consolaHtml("src/com/x/Main.java:7: error: falta ;");
if (!/<a href="#" class="salto" data-ruta="src\/com\/x\/Main\.java" data-linea="7">src\/com\/x\/Main\.java:7<\/a>/.test(conSalto)) {
  mal("consolaHtml no enlaza ruta:línea: " + conSalto);
}
if (/class="salto"[^>]*>.*&lt;/.test(conSalto)) mal("el enlace de la consola se come el texto escapado");

// La política de Trusted Types no puede rechazar TEXTO ESCAPADO que parezca marcado, y los
// identificadores Java corrientes no pueden dejar el editor sin resaltado.
{
  const ttAnterior = globalThis.trustedTypes;
  globalThis.trustedTypes = { createPolicy: (_nombre, reglas) => reglas };
  try {
    const escapado = pestanaMod.consolaHtml("<a onclick=alert(1)>");
    htmlConfiable(escapado);
    htmlConfiable(pestanaMod.resaltar('String onError = "x";', "java"));
    if (/\u001b/.test(pestanaMod.consolaHtml("\u001b[38:2::255:0:0mHOLA"))) {
      mal("consolaHtml deja un SGR con ':' sin traducir");
    }
  } catch (e) {
    mal("la política rechaza texto escapado o resaltado corriente: " + e.message);
  } finally {
    if (ttAnterior === undefined) delete globalThis.trustedTypes;
    else globalThis.trustedTypes = ttAnterior;
  }
}

// 8. el árbol de deshacer: ramas, reconstrucción y poda sin tocar la rama actual
const historial = Historial;
const h = historial.crear("/proyecto/A.java", "uno");
historial.agregar(h, "uno\ndos");
historial.agregar(h, "uno\ndos\ntres");
if (historial.textoDe(h, h.actual) !== "uno\ndos\ntres") mal("el árbol no reconstruye el texto actual");
historial.deshacer(h);
historial.agregar(h, "uno\nRAMA");
const raiz = h.nodos[h.raiz];
const rama = raiz.h[0] ? h.nodos[raiz.h[0]] : null;
if (!rama || rama.h.length !== 2) mal("deshacer + escribir no creó una rama");
if (historial.textoDe(h, h.actual) !== "uno\nRAMA") mal("la rama nueva no se lee");
historial.restaurar(h, h.nodos[raiz.h[0]].h[0]);
if (historial.textoDe(h, h.actual) !== "uno\ndos\ntres") mal("la rama vieja no se conserva");
const recorrido = historial.recorrer(h);
if (recorrido.length !== 4 || recorrido[0].nivel !== 0) mal("recorrer no devuelve el árbol con niveles");
for (let i = 0; i < 300; i++) historial.agregar(h, "v" + i);
const nodos = Object.keys(h.nodos).length;
if (nodos > historial.MAX_NODOS) mal("la poda no respeta MAX_NODOS: " + nodos);
if (!h.nodos[h.actual]) mal("la poda borró el nodo actual");

// 9. fusión de tres vías: cambios separados se combinan; los que se pisan, conflicto
const baseFusion = "uno\ndos\ntres\n";
const auto = fusionar(baseFusion, "uno\nDOS\ntres\n", "uno\ndos\nTRES\n");
if (auto.estado !== "auto" || auto.texto !== "uno\nDOS\nTRES\n") mal("la fusión automática no combina cambios separados");
const choque = fusionar(baseFusion, "uno\nMIO\ntres\n", "uno\nSUYO\ntres\n");
if (choque.estado !== "conflicto") mal("la fusión no detecta el cambio en la misma línea");
if (fusionar(baseFusion, baseFusion, "uno\ndos\nTRES\n").estado !== "suyo") mal("la fusión no toma el remoto si el local no cambió");
if (fusionar(baseFusion, "uno\nDOS\ntres\n", baseFusion).estado !== "nuestro") mal("la fusión no conserva el local si el remoto no cambió");

// Un cambio compartido con distinta forma de LCS no se aplica dos veces ni declara conflicto.
{
  const a = fusionar("a\nb\n", "A\nb\nx\n", "a\nB\nx\n");
  if (a.estado !== "auto" || a.texto !== "A\nB\nx\n") mal("la fusión duplicó la inserción compartida");
  const b = fusionar("a\nb", "A\nb\n", "a\nB\n");
  if (b.estado !== "auto" || b.texto !== "A\nB\n") mal("la fusión duplicó el salto final compartido");
  const c = fusionar("a\nb\nc\n", "A\nb\nZ\n", "a\nB\nZ\n");
  if (c.estado !== "auto" || c.texto !== "A\nB\nZ\n") mal("la fusión declaró conflicto por un cambio compartido");
  const d = fusionar("a\nb\n", "A\nb", "a\nB");
  if (d.estado !== "auto" || d.texto !== "A\nB") mal("la fusión declaró conflicto al quitar el salto en ambas ramas");
  const muchas = Array.from({ length: 2000 }, (_, i) => "L" + i).join("\n") + "\n";
  const e = fusionar(muchas, muchas.replace("L0", "MIO"), muchas.replace("L1", "SUYO"));
  if (e.estado !== "auto" || e.texto !== muchas.replace("L0", "MIO").replace("L1", "SUYO")) {
    mal("la fusión rechazó 2000 líneas con salto final");
  }
  const muchasMas = muchas + "L2000\n";
  const f = fusionar(muchasMas, muchasMas.replace("L0", "MIO"), muchasMas.replace("L1", "SUYO"));
  if (f.estado !== "conflicto") mal("la fusión aceptó 2001 líneas");
}

// 9. el paquete oficial de la plataforma es un zip con android-34/android.jar: el editor tiene
// que sacarlo sin depender de un unzip externo. Se prueba con el mismo makeZip de la página.
//
// `zipBomba` fabrica el zip que miente: el directorio central declara `declarado` bytes para una
// entrada cuyo flujo deflate expande `megas` MiB. Se comprime en streaming para no materializar el
// origen aquí. Vive en el módulo porque lo usan el lote de los zips y el del autocompletado.
async function zipBomba(megas, ruta, declarado) {
  const cero = new Uint8Array(1 << 20);
  const origen = new ReadableStream({
    start(c) { for (let i = 0; i < megas; i++) c.enqueue(cero); c.close(); },
  });
  const comprimido = new Uint8Array(await new Response(
    origen.pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const nombre = Buffer.from(ruta);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8); local.writeUInt32LE(a.crc32(cero), 14);
  local.writeUInt32LE(comprimido.length, 18); local.writeUInt32LE(declarado, 22);
  local.writeUInt16LE(nombre.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(a.crc32(cero), 16); central.writeUInt32LE(comprimido.length, 20);
  central.writeUInt32LE(declarado, 24); central.writeUInt16LE(nombre.length, 28);
  central.writeUInt32LE(0, 42);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(46 + nombre.length, 12); fin.writeUInt32LE(30 + nombre.length + comprimido.length, 16);
  return new Uint8Array(Buffer.concat([local, nombre, comprimido, central, nombre, fin]));
}

(async () => {
  const interior = "PK" + "x".repeat(2048);
  const zip = a.makeZip([["android-34/android.jar", interior]]);
  const jar = await pestanaMod.jarDeSeleccion(zip);
  if (new TextDecoder().decode(jar) !== interior) mal("jarDeSeleccion no extrae android.jar del .zip oficial");

  // 10. exportar e importar el proyecto: binarios intactos, carpetas, y rutas que no salen
  const icono = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 1, 254]);
  const zipProyecto = zipDelArbol([
    ["AndroidManifest.xml", '<manifest package="com.hola.apkcstudio"/>'],
    ["res/drawable/icono.png", icono],
    ["res/drawable/", new Uint8Array(0)],
  ]);
  const vuelta = await leerZip(zipProyecto);
  const png = vuelta.find((e) => e.ruta === "res/drawable/icono.png");
  if (!png || png.datos.length !== icono.length || png.datos.some((b, i) => b !== icono[i])) {
    mal("leerZip no devuelve el PNG byte a byte");
  }
  if (!vuelta.some((e) => e.ruta === "res/drawable/" && e.dir)) mal("leerZip pierde las carpetas");

  // «Download ZIP» de GitHub: todo dentro de una carpeta raíz. El import recorta ese prefijo, y
  // solo si es único y lleva el manifiesto dentro; con dos raíces o un fichero suelto no adivina.
  const zipGithub = zipDelArbol([
    ["ApkShare-main/", new Uint8Array(0)],
    ["ApkShare-main/AndroidManifest.xml", '<manifest package="com.apkshare"/>'],
    ["ApkShare-main/res/values/strings.xml", "<resources/>"],
    ["ApkShare-main/src/Main.java", "class Main {}\n"],
  ]);
  const github = normalizarEntradas(await leerZip(zipGithub));
  const githubManifiesto = github.find((e) => e.ruta === "AndroidManifest.xml" && !e.dir);
  const githubJava = github.find((e) => e.ruta === "src/Main.java");
  if (!githubManifiesto || !githubJava || github.some((e) => e.ruta.startsWith("ApkShare-main"))) {
    mal("normalizarEntradas no recorta la carpeta raíz del zip de GitHub");
  }
  if (github.some((e) => e.ruta === "")) mal("normalizarEntradas deja la entrada del directorio raíz");
  if (githubManifiesto && new TextDecoder().decode(githubManifiesto.datos) !== '<manifest package="com.apkshare"/>') {
    mal("normalizarEntradas altera los datos del manifiesto");
  }
  if (githubJava && githubJava.dir !== false) mal("normalizarEntradas cambia el tipo de una entrada");
  if (normalizarEntradas(vuelta) !== vuelta) mal("normalizarEntradas toca un zip que ya está normalizado");
  const dosRaices = [
    { ruta: "A/AndroidManifest.xml", dir: false, datos: new Uint8Array([1]) },
    { ruta: "B/AndroidManifest.xml", dir: false, datos: new Uint8Array([2]) },
  ];
  const suelto = [
    { ruta: "A/AndroidManifest.xml", dir: false, datos: new Uint8Array([1]) },
    { ruta: "LEEME.txt", dir: false, datos: new Uint8Array([2]) },
  ];
  for (const [nombreCaso, entradasCaso] of [["dos raíces", dosRaices], ["fichero suelto", suelto]]) {
    let motivo = "";
    try { normalizarEntradas(entradasCaso); } catch (e) { motivo = String(e && e.message ? e.message : e); }
    if (!/AndroidManifest\.xml en la raíz/.test(motivo)) {
      mal("normalizarEntradas no explica el rechazo con " + nombreCaso + ": " + motivo);
    }
  }
  let raizSinManifiesto = "";
  try { normalizarEntradas([{ ruta: "ApkShare-main/LEEME.txt", dir: false, datos: new Uint8Array([1]) }]); }
  catch (e) { raizSinManifiesto = String(e && e.message ? e.message : e); }
  if (!/no trae AndroidManifest\.xml/.test(raizSinManifiesto)) {
    mal("normalizarEntradas acepta una carpeta raíz sin manifiesto: " + raizSinManifiesto);
  }

  // un zip hecho con DEFLATE (lo normal fuera de esta página) también entra
  const texto = "package x;\nclass X {}\n";
  const crudo = Buffer.from(texto);
  const comprimido = new Uint8Array(await new Response(
    new Blob([crudo]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const nombre = Buffer.from("src/x/X.java");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8); local.writeUInt32LE(a.crc32(crudo), 14);
  local.writeUInt32LE(comprimido.length, 18); local.writeUInt32LE(crudo.length, 22);
  local.writeUInt16LE(nombre.length, 26);
  const centralD = Buffer.alloc(46);
  centralD.writeUInt32LE(0x02014b50, 0); centralD.writeUInt16LE(20, 4); centralD.writeUInt16LE(20, 6);
  centralD.writeUInt16LE(0x0800, 8); centralD.writeUInt16LE(8, 10);
  centralD.writeUInt32LE(a.crc32(crudo), 16); centralD.writeUInt32LE(comprimido.length, 20);
  centralD.writeUInt32LE(crudo.length, 24); centralD.writeUInt16LE(nombre.length, 28);
  centralD.writeUInt32LE(0, 42);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(46 + nombre.length, 12); fin.writeUInt32LE(30 + nombre.length + comprimido.length, 16);
  const zipDeflate = Buffer.concat([local, nombre, comprimido, centralD, nombre, fin]);
  const deflate = await leerZip(new Uint8Array(zipDeflate));
  if (deflate.length !== 1 || new TextDecoder().decode(deflate[0].datos) !== texto) {
    mal("leerZip no infla una entrada DEFLATE");
  }

  // B4: un central directory que declara 128 MB por entrada se rechaza antes de descomprimir
  const zipBombo = Buffer.from(zipDeflate);
  const centralEn = 30 + nombre.length + comprimido.length;
  zipBombo.writeUInt32LE(128 * 1024 * 1024, centralEn + 24);
  let rechazoCota = false;
  try { await leerZip(new Uint8Array(zipBombo)); }
  catch (e) { rechazoCota = /demasiado grande/.test(String(e && e.message ? e.message : e)); }
  if (!rechazoCota) mal("leerZip no pone cota al tamaño declarado de una entrada");

  // B5: el tamaño declarado es una promesa del fichero, no un hecho. La auditoría infló 1024 B
  // declarados a 200 MiB; aquí el zip se fabrica con un central directory que dice poco y un flujo
  // deflate que expande mucho. Sin el tope por bytes producidos, la entrada termina en «no cuadra»
  // después de materializar los 200 MiB.
  const antesBomba = process.memoryUsage().rss;
  let rechazoBomba = "";
  try { await leerZip(await zipBomba(200, "res/bomba.bin", 1024)); }
  catch (e) { rechazoBomba = String(e && e.message ? e.message : e); }
  const rssBomba = (process.memoryUsage().rss - antesBomba) / (1024 * 1024);
  if (!/demasiado grande/.test(rechazoBomba)) {
    mal("leerZip no corta por los bytes producidos: " + (rechazoBomba || "la entrada pasó entera") +
      "; pasaron " + Math.round(rssBomba) + " MB de RSS");
  }
  // el tope es 64 MiB: cortar en el flujo no puede engordar el proceso como los 653 MB del informe
  if (rssBomba > 200) {
    mal("leerZip se pasó de memoria con 1024 B declarados: " + Math.round(rssBomba) + " MB de RSS");
  }

  // el mismo agujero estaba en el jar anidado del paquete de la plataforma: se corta igual
  let rechazoJarBomba = "";
  try { await pestanaMod.jarDeSeleccion(await zipBomba(160, "android-34/android.jar", 1024)); }
  catch (e) { rechazoJarBomba = String(e && e.message ? e.message : e); }
  if (!/demasiado grande/.test(rechazoJarBomba)) {
    mal("jarDeSeleccion no corta por los bytes producidos: " + (rechazoJarBomba || "la entrada pasó entera"));
  }

  if (rutaSegura("../fuera.txt") || rutaSegura("/abs.txt") || rutaSegura("a\\b.txt") || !rutaSegura("a/b.txt")) {
    mal("rutaSegura no filtra las rutas que salen del proyecto");
  }

  // El EOCD de 16 bits no puede truncar un proyecto grande, y un comentario con la firma del
  // EOCD no puede convertir un zip válido en uno vacío.
  {
    const MAN_REPARO = '<manifest package="x.a"/>';
    const muchas = [["AndroidManifest.xml", MAN_REPARO]];
    for (let i = 0; i < 65536; i++) muchas.push(["src/C" + i + ".java", "class C" + i + "{}"]);
    let rechazoMuchas = "";
    try { zipDelArbol(muchas); } catch (e) { rechazoMuchas = String(e && e.message ? e.message : e); }
    if (!/formato clásico no pasa de 65534/.test(rechazoMuchas)) {
      mal("zipDelArbol trunca el EOCD en vez de rechazar 65537 entradas: " + rechazoMuchas);
    }
    const zTruncado = Buffer.from(zipDelArbol([["AndroidManifest.xml", MAN_REPARO]]));
    zTruncado.writeUInt16LE(0, zTruncado.length - 22 + 10);
    let rechazoTruncado = "";
    try { await leerZip(new Uint8Array(zTruncado)); }
    catch (e) { rechazoTruncado = String(e && e.message ? e.message : e); }
    if (!/recuento del EOCD no cuadra/.test(rechazoTruncado)) {
      mal("leerZip importa solo un prefijo cuando el EOCD miente: " + rechazoTruncado);
    }
    const escritasDir = [], borradasDir = [];
    const vueltaDir = await pestanaMod.reemplazarProyecto({
      entradas: [
        { ruta: "AndroidManifest.xml", dir: false, datos: new TextEncoder().encode(MAN_REPARO) },
        { ruta: "res/vacio/", dir: true, datos: null },
      ],
      previo: [], prefijo: "/proyecto",
      limpiar: async (r) => { borradasDir.push(r); return { nodos: 1, borradoDelDisco: true, existia: true }; },
      escribir: async (r) => { escritasDir.push(r); return { tipo: "montado" }; },
      refrescar: async () => {},
    });
    if (!vueltaDir.ok || JSON.stringify(escritasDir) !==
        JSON.stringify(["/proyecto/AndroidManifest.xml", "/proyecto/res/vacio/.keep"]) ||
        JSON.stringify(borradasDir) !==
        JSON.stringify(["/proyecto", "/proyecto/res/vacio/.keep"])) {
      mal("el directorio vacío del zip no se recrea: " + JSON.stringify({ escritasDir, borradasDir }));
    }
    if (rutaSegura("C:/Users/x") !== false || rutaSegura("d:/x") !== false ||
        rutaSegura("C:x.txt") !== false || rutaSegura("a/b.txt") !== true) {
      mal("rutaSegura acepta una unidad de Windows o rechaza una ruta relativa");
    }
    const zComentario = Buffer.from(zipDelArbol([["AndroidManifest.xml", MAN_REPARO]]));
    const falsoEocd = Buffer.alloc(22);
    falsoEocd.writeUInt32LE(0x06054b50, 0);
    const eocdReal = zComentario.length - 22;
    zComentario.writeUInt16LE(falsoEocd.length, eocdReal + 20);
    const conFirmaFalsa = await leerZip(new Uint8Array(Buffer.concat([zComentario, falsoEocd])));
    if (conFirmaFalsa.length !== 1 ||
        new TextDecoder().decode(conFirmaFalsa[0].datos) !== MAN_REPARO) {
      mal("un comentario con PK\\x05\\x06 se lee como zip vacío");
    }
  }
  if (paqueteDelManifiesto('<manifest package="com.x.y">') !== "com.x.y") mal("no lee el paquete del manifiesto");
  if (nombreDeZip("com.x.y") !== "com.x.y.zip" || nombreDeZip("") !== "proyecto.zip") mal("nombreDeZip no nombra el zip");

  // 11. los ajustes se escriben en el manifiesto y no en un fichero paralelo
  const manifiesto = p.files["AndroidManifest.xml"];
  if (/maxSdkVersion/.test(manifiesto)) mal("la plantilla sigue fijando maxSdkVersion");
  const ajustado = conAjustes(manifiesto, { minSdk: 24, targetSdk: 35, versionCode: 7, versionName: "1.0" });
  const leidos = ajustesDelManifiesto(ajustado);
  if (leidos.minSdk !== "24" || leidos.targetSdk !== "35" || leidos.versionCode !== "7" ||
      leidos.versionName !== "1.0") mal("conAjustes no escribe los cuatro valores: " + JSON.stringify(leidos));
  if (/maxSdkVersion/.test(ajustado)) mal("conAjustes no quita maxSdkVersion");
  if ((ajustado.match(/<uses-sdk/g) || []).length !== 1) mal("conAjustes duplica el bloque uses-sdk");
  // sin uses-sdk se añade, y los atributos que ya estaban no se pierden
  const sinUsos = conAjustes('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x">\n</manifest>',
    { minSdk: 21, targetSdk: 34, versionCode: 1, versionName: "0.1" });
  if (!/<uses-sdk[^>]*android:minSdkVersion="21"/.test(sinUsos) || !/package="com.x"/.test(sinUsos)) {
    mal("conAjustes no añade uses-sdk cuando falta");
  }
  let rechazo = "";
  try { conAjustes(manifiesto, { minSdk: 34, targetSdk: 21, versionCode: 1, versionName: "1" }); }
  catch (e) { rechazo = e.message; }
  if (!/targetSdk no puede ser menor/.test(rechazo)) mal("conAjustes acepta targetSdk menor que minSdk");
  let rechazoNombre = "";
  try { conAjustes(manifiesto, { minSdk: 21, targetSdk: 34, versionCode: 1, versionName: "1<2" }); }
  catch (e) { rechazoNombre = e.message; }
  if (!/versionName/.test(rechazoNombre)) mal("conAjustes acepta un versionName con <");

  // 12. la consola redacta contraseñas, pero el comando que se ejecuta no se toca (M1).
  const argv = ["sign", "--keystore", "/ks.p12", "--storepass", "saludo", "--keyalias", "k",
    "--old-storepass=anterior", "--out", "/salida.apk"];
  const redactado = pestanaMod.redactarArgv(argv);
  if (redactado.join(" ").includes("saludo") || redactado.join(" ").includes("anterior")) {
    mal("redactarArgv deja una contraseña en la copia que se pinta");
  }
  if (!redactado.includes("***") || !redactado.includes("--old-storepass=***")) {
    mal("redactarArgv no pone *** en las opciones con pass");
  }
  if (argv[4] !== "saludo" || argv[7] !== "--old-storepass=anterior") {
    mal("redactarArgv cambia el argv real que se ejecuta");
  }
  // una contraseña que empieza por guion también es una contraseña (y viaja a `ULTIMO.argv`)
  const raro = pestanaMod.redactarArgv(["--storepass", "-clave-rara"]);
  if (raro[1] !== "***") mal("redactarArgv deja una contraseña que empieza por -");


  // 11. autocompletado: la parte que no necesita DOM. Los recursos salen del árbol y de los XML,
  // y el jar se parte por su directorio central; si esto se rompe, la lista sugiere basura.
  {
    const tipos = autocompletado.recursosDeRutas([
      "/proyecto/res/layout/main.xml",
      "/proyecto/res/layout-land/main.xml",
      "/proyecto/res/drawable-hdpi/icono.9.png",
      "/proyecto/res/mipmap/ic_launcher.webp",
      "/proyecto/res/values/strings.xml",
      "/proyecto/src/com/x/R.java",
    ]);
    if (!tipos.layout || !tipos.layout.has("main")) mal("recursosDeRutas pierde res/layout/main.xml");
    if (!tipos.drawable || !tipos.drawable.has("icono")) mal("recursosDeRutas no quita el .9.png");
    if (!tipos.mipmap || !tipos.mipmap.has("ic_launcher")) mal("recursosDeRutas pierde el mipmap");
    if (tipos.values || tipos.java) mal("recursosDeRutas mete values o src como si fueran recursos");

    const valores = autocompletado.agregarValores(`<resources>
      <string name="hola">Hola</string>
      <string-array name="dias"><item>lun</item></string-array>
      <style name="AppTheme" parent="@android:style/Theme"/>
      <item type="id" name="suelto"/>
      <declare-styleable name="Propia"><attr name="modo" format="integer"/></declare-styleable>
    </resources>`, {});
    if (!valores.string || !valores.string.has("hola")) mal("agregarValores pierde el <string>");
    if (!valores.array || !valores.array.has("dias")) mal("agregarValores no mapea string-array a array");
    if (!valores.style || !valores.style.has("AppTheme")) mal("agregarValores pierde el <style>");
    if (!valores.id || !valores.id.has("suelto")) mal("agregarValores pierde el <item type=\"id\">");
    if (!valores.styleable || !valores.styleable.has("Propia")) mal("agregarValores pierde el declare-styleable");

    const ids = autocompletado.agregarIdsDeXml(`<LinearLayout><TextView android:id="@+id/total"/></LinearLayout>`, {});
    if (!ids.id || !ids.id.has("total")) mal("agregarIdsDeXml pierde el @+id/total");

    // con la forma que escriben aapt2 y el enlazador de apkc: una clase por tipo y un campo por línea
    const deR = autocompletado.recursosDeRJava(`package a;
public final class R {
  public static final class layout {
    public static final int main=0x7f020000;
  }
  public static final class styleable {
    public static final int[] Propia = { 0x7f010000 };
    public static final int Propia_modo = 0;
  }
}`, {});
    if (!deR.layout || !deR.layout.has("main")) mal("recursosDeRJava pierde R.layout.main");
    if (!deR.styleable || !deR.styleable.has("Propia")) mal("recursosDeRJava pierde el styleable");

    const casos = [
      ["R.layout.ma", "valores", "layout", "ma"],
      ["R.", "tipos", null, ""],
      ["Toast.", "metodos", null, ""],
    ];
    for (const [texto, modo, tipo, prefijo] of casos) {
      const ctx = autocompletado.contextoDeCompletado(texto, texto.length);
      if (!ctx || ctx.modo !== modo) mal(`contextoDeCompletado no ve ${modo} en ${JSON.stringify(texto)}`);
      else if (tipo && ctx.tipo !== tipo) mal(`contextoDeCompletado se equivoca de tipo en ${JSON.stringify(texto)}`);
      else if (ctx.prefijo !== prefijo) mal(`contextoDeCompletado se equivoca de prefijo en ${JSON.stringify(texto)}`);
    }
    if (autocompletado.contextoDeCompletado('String s = "R.layout.";', 21)) {
      mal("contextoDeCompletado sugiere dentro de una cadena");
    }
    if (autocompletado.contextoDeCompletado("// R.layout.", 12)) {
      mal("contextoDeCompletado sugiere dentro de un comentario");
    }

    // D6: el receptor `v.` no se adivina, se resuelve por la declaración del buffer. Sin
    // declaración no hay lista (mejor nada que los métodos de otra clase).
    const tipo = (texto, nombre) => autocompletado.tipoDeVariable(texto, nombre, texto.length);
    const tiposVistos = [
      ["TextView v = null;", "v", "TextView"],
      ["private final Button boton;", "boton", "Button"],
      ["void f(EditText campo, int n) {", "campo", "EditText"],
      ["for (String s : lista) {", "s", "String"],
      ["android.widget.TextView vista;", "vista", "TextView"],
      ["Map<String, TextView> mapa;", "mapa", "Map"],
      ["TextView[] filas;", "filas", "TextView"],
      ["catch (IOException e) {", "e", "IOException"],
    ];
    for (const [texto, nombre, esperado] of tiposVistos) {
      if (tipo(texto, nombre) !== esperado) {
        mal(`tipoDeVariable no resuelve ${nombre} en ${JSON.stringify(texto)}: ${tipo(texto, nombre)}`);
      }
    }
    if (tipo("TextView v = null;", "otra")) mal("tipoDeVariable inventa un tipo para una variable que no está");
    // El paquete se conserva salvo en `android.*`, y una declaración múltiple define todas sus variables.
    if (tipo("java.util.Date d;", "d") !== "java.util.Date") mal("tipoDeVariable pierde el paquete");
    if (tipo("TextView a, v;", "v") !== "TextView") {
      mal("tipoDeVariable no resuelve declaradores múltiples");
    }
    if (tipo("TextView a, v; Button b;", "b") !== "Button") {
      mal("tipoDeVariable roba el tipo de la sentencia siguiente");
    }

    const contextoVariable = (texto) => autocompletado.contextoDeCompletado(texto, texto.length);
    const receptores = [
      ["TextView v = null;\nv.", "TextView", "v"],
      ["private Button boton;\nvoid f() { boton.", "Button", "boton"],
      ["void f(EditText campo) {\n campo.", "EditText", "campo"],
      ["android.widget.Toast aviso;\nthis.aviso.", "Toast", "aviso"],
    ];
    for (const [texto, clase, variable] of receptores) {
      const ctx = contextoVariable(texto);
      if (!ctx || ctx.modo !== "metodos" || ctx.clase !== clase || ctx.variable !== variable) {
        mal(`el completado tras ${variable}. no resuelve ${clase}: ${JSON.stringify(ctx)}`);
      }
    }
    if (contextoVariable("desconocida.")) {
      mal("el completado tras una variable sin declaración ofrece una lista inventada");
    }

    // los bloques `/* … */` de varias líneas ya no dejan la lista abierta dentro (frontera de D3)
    const dentroDeBloque = [
      ["/* R.layout.\n   sigue el comentario */", "un bloque de varias líneas"],
      ["/*\n * R.layout.\n */", "un bloque con asteriscos"],
      ['String s = """\nR.layout.', "un bloque de texto"],
    ];
    for (const [texto, que] of dentroDeBloque) {
      const corte = que === "un bloque de texto" ? texto.length : texto.lastIndexOf("*/");
      const ctx = autocompletado.contextoDeCompletado(texto, corte);
      if (ctx) mal(`contextoDeCompletado sugiere dentro de ${que}: ${JSON.stringify(ctx)}`);
    }
    const despuesDeBloque = "Texto v = null;\n/* una línea */\nv.";
    const ctxBloque = contextoVariable(despuesDeBloque);
    if (!ctxBloque || ctxBloque.modo !== "metodos") {
      mal(`contextoDeCompletado no vuelve tras un bloque cerrado: ${JSON.stringify(ctxBloque)}`);
    }
    if (!contextoVariable("char c = '/'; R.layout.")) {
      mal("un carácter con barra no corta el completado de R.layout.");
    }
    if (contextoVariable('String s = "\\"R.layout.')) {
      mal("una cadena abierta con comilla escapada no corta el completado");
    }

    // la matriz Java: los cuatro modos se alcanzan desde el texto que se teclea de verdad
    const matrizJava = [
      ["R.", "tipos"], ["R.lay", "tipos"], ["R.layout.ma", "valores"], ["R.id.", "valores"],
      ["android.R.layout.", "valores"], ["Toast.", "metodos"], ["TextView v = null;\nv.", "metodos"],
      ["MainAct", "clases"],
    ];
    const modosVistos = new Set();
    for (const [texto, modo] of matrizJava) {
      const ctx = contextoVariable(texto);
      if (!ctx || ctx.modo !== modo) mal(`matriz Java: ${JSON.stringify(texto)} no da ${modo}: ${JSON.stringify(ctx)}`);
      else modosVistos.add(ctx.modo);
    }
    if (modosVistos.size !== 4) mal(`matriz Java: faltan modos, vistos ${[...modosVistos].join(", ")}`);

    // tipos del proyecto: se leen del árbol y del buffer, sin abrir ni parsear los `.java`
    const declaradas = autocompletado.clasesDeclaradas(
      "public class MainActivity extends Activity {}\ninterface Lista {}\nenum Modo { A, B }");
    if (!["MainActivity", "Lista", "Modo"].every((c) => declaradas.includes(c))) {
      mal(`clasesDeclaradas pierde tipos del buffer: ${JSON.stringify(declaradas)}`);
    }
    const delProyecto = autocompletado.clasesDeRutas([
      "/proyecto/src/com/x/MainActivity.java",
      "/proyecto/src/com/x/Util.java",
      "/proyecto/src/com/x/R.java",
      "/proyecto/src/com/x/utilidad.txt",
    ]);
    if (!delProyecto.includes("MainActivity") || !delProyecto.includes("Util") ||
        delProyecto.includes("R") || delProyecto.includes("utilidad")) {
      mal(`clasesDeRutas no separa tipos de proyecto: ${JSON.stringify(delProyecto)}`);
    }

    // los dos contextos se eligen por extensión y no se cruzan: `.xml` es la rama de
    // `contextoXml` y `.java` la de `contextoDeCompletado`
    if (!autocompletado.esRutaXml("/proyecto/res/layout/main.xml") ||
        !autocompletado.esRutaXml("/proyecto/AndroidManifest.XML") ||
        autocompletado.esRutaXml("/proyecto/src/MainActivity.java") ||
        autocompletado.esRutaXml("")) {
      mal("esRutaXml no separa los dos contextos");
    }

    // el zip del jar: el mismo makeZip de la página, leído por el directorio central
    const zipJar = a.makeZip([["android/app/Activity.class", "PK" + "x".repeat(64)],
      ["android/widget/Toast.class", "PK" + "x".repeat(64)]]);
    const fin = autocompletado.buscarFinDirectorio(new Uint8Array(zipJar));
    if (!fin || fin.entradas !== 2) mal(`buscarFinDirectorio no ve las dos entradas: ${JSON.stringify(fin)}`);
    else {
      const central = autocompletado.leerEntradasDirectorio(new Uint8Array(zipJar.subarray(fin.inicioDirectorio)));
      // el offset del registro central es absoluto: la cabecera local tiene que estar ahí
      const primera = central[0];
      const cabeceraLocal = autocompletado.offsetDeDatosLocales(
        new Uint8Array(zipJar.subarray(primera.local, primera.local + 30)));
      if (primera.local >= zipJar.length || cabeceraLocal < 30) {
        mal(`el offset local de ${primera.nombre} no apunta a una cabecera local (${primera.local} de ${zipJar.length})`);
      }
      const clases = autocompletado.clasesDelJar(central);
      if (clases.length !== 2) mal(`clasesDelJar ve ${clases.length} clases y hay dos`);
      if (!clases.some((c) => c.simple === "Toast" && c.ruta === "android.widget.Toast")) {
        mal("clasesDelJar no nombra android.widget.Toast");
      }
    }

    // un .class mínimo: pool con "hola" y "()V", un método publico estatico y ningún atributo
    const clase = new Uint8Array(43);
    const v = new DataView(clase.buffer);
    v.setUint32(0, 0xcafebabe, false);
    v.setUint16(4, 0); v.setUint16(6, 52);
    v.setUint16(8, 3);                       // constant_pool_count = 3 (dos entradas)
    v.setUint8(10, 1); v.setUint16(11, 4);   // Utf8 "hola"
    clase.set(new TextEncoder().encode("hola"), 13);
    v.setUint8(17, 1); v.setUint16(18, 3);   // Utf8 "()V"
    clase.set(new TextEncoder().encode("()V"), 20);
    v.setUint16(23, 0x0021);                 // ACC_PUBLIC | ACC_SUPER
    v.setUint16(25, 0); v.setUint16(27, 0);  // this, super
    v.setUint16(29, 0);                      // interfaces
    v.setUint16(31, 0);                      // campos
    v.setUint16(33, 1);                      // métodos
    v.setUint16(35, 0x0009);                 // public static
    v.setUint16(37, 1); v.setUint16(39, 2);  // nombre y descriptor
    v.setUint16(41, 0);                      // atributos del método
    const metodos = autocompletado.metodosDeClase(clase);
    if (metodos.length !== 1 || metodos[0].nombre !== "hola" || metodos[0].descriptor !== "()V" ||
        !metodos[0].publico || !metodos[0].estatico) {
      mal(`metodosDeClase no lee el método del .class: ${JSON.stringify(metodos)}`);
    }
  }

  // 11b. el XML del editor: contexto de tecleo, catálogo y linter. Es la parte pura de la rama
  // XML de `autocompletado.js` y de `diagnostico-vivo.js`; sin DOM se prueba aquí. Las
  // comprobaciones de que la lista y el subrayado se pintan van en `prueba-pestana.js`.
  {
    const ruta = "/proyecto/res/layout/main.xml";
    const ctxDe = (texto) => xmlEditor.contextoXml(texto, texto.length);

    const etiqueta = ctxDe("<LinearLayout>\n  <TextVie");
    if (!etiqueta || etiqueta.modo !== "etiqueta" || etiqueta.prefijo !== "TextVie" ||
        etiqueta.desde !== "<LinearLayout>\n  <".length) {
      mal(`contextoXml no ve la etiqueta a medio escribir: ${JSON.stringify(etiqueta)}`);
    }
    const atributo = ctxDe("<LinearLayout android:te");
    if (!atributo || atributo.modo !== "atributo" || atributo.prefijo !== "android:te" ||
        atributo.desde !== "<LinearLayout ".length) {
      mal(`contextoXml no ve el atributo a medio escribir: ${JSON.stringify(atributo)}`);
    }
    const valor = ctxDe('<TextView android:layout_width="wrap');
    if (!valor || valor.modo !== "valor" || valor.atributo !== "android:layout_width" ||
        valor.prefijo !== "wrap") {
      mal(`contextoXml no ve el valor entre comillas: ${JSON.stringify(valor)}`);
    }
    const referencia = ctxDe('<TextView android:text="@string/ap');
    if (!referencia || referencia.modo !== "referencia" || referencia.tipo !== "string" ||
        referencia.prefijo !== "ap") {
      mal(`contextoXml no ve la referencia @string/: ${JSON.stringify(referencia)}`);
    }
    if (ctxDe('<TextView android:text="@')?.tipo !== "") {
      mal("contextoXml no ofrece los tipos de recurso tras una @ suelta");
    }
    for (const fuera of ['<TextView>Hola', "<!-- <TextVie -->", "<TextView></TextV",
      "<?xml version=\"1.0\"?>"]) {
      if (ctxDe(fuera)) mal(`contextoXml sugiere XML donde no toca: ${JSON.stringify(fuera)}`);
    }

    const etiquetas = xmlEditor.sugerenciasXml(
      { modo: "etiqueta", prefijo: "Text", desde: 0, hasta: 4 }, { ruta });
    if (!etiquetas.lista.some((i) => i.texto === "TextView") || !/^xml ·/.test(etiquetas.estado)) {
      mal(`las etiquetas del layout no incluyen TextView o el estado no dice xml: ${etiquetas.estado}`);
    }
    const deValores = xmlEditor.sugerenciasXml(
      { modo: "etiqueta", prefijo: "", desde: 0, hasta: 0 },
      { ruta: "/proyecto/res/values/strings.xml" });
    if (!deValores.lista.some((i) => i.texto === "string") ||
        deValores.lista.some((i) => i.texto === "LinearLayout")) {
      mal("un res/values ofrece etiquetas de layout en vez de las suyas");
    }
    const deManifiesto = xmlEditor.sugerenciasXml(
      { modo: "etiqueta", prefijo: "", desde: 0, hasta: 0 },
      { ruta: "/proyecto/AndroidManifest.xml" });
    if (!deManifiesto.lista.some((i) => i.texto === "uses-permission")) {
      mal("el manifiesto no ofrece <uses-permission>");
    }
    const atributos = xmlEditor.sugerenciasXml(
      { modo: "atributo", prefijo: "", desde: 0, hasta: 0 }, { ruta });
    if (!atributos.lista.some((i) => i.insertar === "android:layout_width") ||
        !atributos.lista.some((i) => i.insertar === "tools:text")) {
      mal("faltan android:/tools: en la lista de atributos");
    }
    const porLocal = xmlEditor.sugerenciasXml(
      { modo: "atributo", prefijo: "textS", desde: 0, hasta: 5 }, { ruta });
    if (!porLocal.lista.some((i) => i.insertar === "android:textSize" && i.filtro === "textSize")) {
      mal("un atributo sin prefijo no se encuentra por su nombre local");
    }
    const enumerados = xmlEditor.sugerenciasXml(
      { modo: "valor", atributo: "android:layout_width", prefijo: "", desde: 0, hasta: 0 },
      { ruta, recursos: {} });
    if (!enumerados.lista.some((i) => i.texto === "match_parent") ||
        !enumerados.lista.some((i) => i.texto === "wrap_content")) {
      mal("layout_width no ofrece match_parent/wrap_content");
    }
    const visibilidad = xmlEditor.sugerenciasXml(
      { modo: "valor", atributo: "android:visibility", prefijo: "", desde: 0, hasta: 0 },
      { ruta, recursos: {} });
    if (!["visible", "gone", "invisible"].every((v) => visibilidad.lista.some((i) => i.texto === v))) {
      mal("visibility no ofrece visible/invisible/gone");
    }
    const propios = xmlEditor.sugerenciasXml(
      { modo: "referencia", tipo: "string", prefijo: "", desde: 0, hasta: 0 },
      { ruta, recursos: { string: new Set(["app_name", "saludo"]) } });
    if (!propios.lista.some((i) => i.texto === "app_name") || !/@string/.test(propios.estado)) {
      mal(`las referencias @string no salen del proyecto: ${JSON.stringify(propios)}`);
    }

    // D6: la matriz XML. Cada etiqueta, atributo y valor del catálogo tiene que ofrecerse en su
    // modo y en el grupo de fichero que le toca, y ninguno puede colarse en el catálogo del otro
    // lenguaje ni el de otro grupo.
    const pedir = (ctx, datos) => xmlEditor.sugerenciasXml(ctx, datos);
    const textos = (r) => new Set((r.lista || []).map((i) => i.texto));
    const inserts = (r) => new Set((r.lista || []).map((i) => i.insertar));

    const grupos = [
      ["/proyecto/res/layout/main.xml", xmlEditor.ETIQUETAS_VISTA],
      ["/proyecto/res/values/strings.xml", xmlEditor.ETIQUETAS_VALORES],
      ["/proyecto/AndroidManifest.xml", xmlEditor.ETIQUETAS_MANIFIESTO],
    ];
    for (const [archivo, catalogo] of grupos) {
      const r = pedir({ modo: "etiqueta", prefijo: "", desde: 0, hasta: 0 }, { ruta: archivo });
      if (!/^xml ·/.test(r.estado)) mal(`la matriz XML no marca el origen xml en ${archivo}: ${r.estado}`);
      for (const etiqueta of catalogo) {
        if (!textos(r).has(etiqueta)) mal(`la matriz XML pierde la etiqueta <${etiqueta}> de ${archivo}`);
      }
      if (r.lista.some((i) => /^(?:android|tools):/.test(i.texto) || i.texto === "R.")) {
        mal(`la matriz XML cruza atributos o Java en las etiquetas de ${archivo}`);
      }
    }

    const atributosLayout = pedir({ modo: "atributo", prefijo: "", desde: 0, hasta: 0 }, { ruta });
    for (const a of xmlEditor.ATRIBUTOS_ANDROID) {
      if (!inserts(atributosLayout).has("android:" + a)) mal(`falta android:${a} en la lista de atributos`);
    }
    for (const a of xmlEditor.ATRIBUTOS_TOOLS) {
      if (!inserts(atributosLayout).has("tools:" + a)) mal(`falta tools:${a} en la lista de atributos`);
    }
    if (textos(atributosLayout).has("LinearLayout")) mal("la lista de atributos cruza una etiqueta del layout");
    const atributosValores = pedir({ modo: "atributo", prefijo: "", desde: 0, hasta: 0 },
      { ruta: "/proyecto/res/values/strings.xml" });
    for (const a of xmlEditor.ATRIBUTOS_SIN_PREFIJO) {
      if (!inserts(atributosValores).has(a)) mal(`falta ${a} en los atributos sin prefijo de values`);
    }
    if ([...inserts(atributosValores)].some((t) => t.startsWith("android:"))) {
      mal("un res/values ofrece android: como atributo (no se escribe así en values)");
    }

    for (const [atributo, valores] of Object.entries(xmlEditor.VALORES)) {
      const r = pedir({ modo: "valor", atributo, prefijo: "", desde: 0, hasta: 0 }, { ruta, recursos: {} });
      for (const valor of valores) {
        if (!textos(r).has(valor)) mal(`el valor ${valor} de ${atributo} no se ofrece`);
      }
    }
    for (const [atributo, tipos] of Object.entries(xmlEditor.TIPOS_POR_ATRIBUTO)) {
      const recursos = {};
      for (const t of tipos) recursos[t] = new Set(["recurso"]);
      const r = pedir({ modo: "valor", atributo, prefijo: "", desde: 0, hasta: 0 }, { ruta, recursos });
      for (const t of tipos) {
        if (!inserts(r).has("@" + t + "/recurso")) {
          mal(`el atributo ${atributo} no ofrece @${t}/recurso`);
        }
      }
    }
    for (const atributo of xmlEditor.ATRIBUTOS_COLOR) {
      const r = pedir({ modo: "valor", atributo, prefijo: "", desde: 0, hasta: 0 },
        { ruta, recursos: { color: new Set(["rojo"]) } });
      if (!inserts(r).has("@color/rojo")) mal(`el atributo de color ${atributo} no ofrece @color/rojo`);
    }

    const recursos = { string: new Set(["app_name"]), layout: new Set(["main"]) };
    const errores = xmlEditor.diagnosticarXml(
      "<LinearLayout>\n  <TextView\n  <Button android:id=\"@+id/a\"/>\n" +
      "<Button android:id=\"@+id/a\" android:layout_widht=\"3dp\"\n" +
      "  android:text=\"@string/noexiste\"/>\n", { archivo: ruta, recursos });
    if (!errores.length || !errores.every((e) => e.origen === "XML" && e.linea > 0 && e.columna > 0)) {
      mal(`el linter no devuelve diagnósticos con línea y columna: ${JSON.stringify(errores)}`);
    }
    const texto = (e) => e.mensaje;
    if (!errores.some((e) => /no se cierra/.test(texto(e)))) mal("el linter no ve una etiqueta sin cerrar");
    if (!errores.some((e) => /no lleva valor/.test(texto(e)))) mal("el linter no ve un atributo sin valor");
    if (!errores.some((e) => /layout_widht/.test(texto(e)) && /layout_width/.test(texto(e)))) {
      mal("el linter no propone layout_width para layout_widht");
    }
    if (!errores.some((e) => /@string\/noexiste/.test(texto(e)))) {
      mal("el linter no ve un @string que no existe");
    }
    const duplicado = xmlEditor.diagnosticarXml(
      "<LinearLayout>\n<TextView android:id=\"@+id/a\"/>\n<TextView android:id=\"@+id/a\"/>\n</LinearLayout>",
      { archivo: ruta, recursos });
    if (duplicado.length !== 1 || duplicado[0].linea !== 3 || !/el id a ya se declaró/.test(duplicado[0].mensaje)) {
      mal(`el linter no ve el @+id repetido: ${JSON.stringify(duplicado)}`);
    }
    // sin datos del proyecto no se acusa una referencia: no se puede saber si existe
    if (xmlEditor.diagnosticarXml("<TextView android:text=\"@string/x\"/>", { archivo: ruta, recursos: {} }).length) {
      mal("el linter acusa @string sin haber barrido res/values");
    }
    // el `<string>` que se acaba de escribir en el propio buffer cuenta como declarado
    if (xmlEditor.diagnosticarXml(
      "<resources><string name=\"nuevo\">N</string><color name=\"c\">#fff</color></resources>",
      { archivo: "/proyecto/res/values/mia.xml", recursos: {} }).length) {
      mal("el linter no acepta los recursos declarados en el propio fichero");
    }
    // la columna va en runes: un astral delante del token cuenta una sola celda
    const conAstral = "<Button android:text=\"@string/noexiste\"/>";
    const lineaAstral = "/* \uD83D\uDE00 */ " + conAstral;
    const astral = xmlEditor.diagnosticarXml(lineaAstral, { archivo: ruta, recursos });
    const columnaEsperada = Array.from("/* \uD83D\uDE00 */ <Button android:text=\"").length + 1;
    if (astral.length !== 1 || astral[0].columna !== columnaEsperada) {
      mal(`la columna del linter no cuenta runes: ${JSON.stringify(astral)} (esperado ${columnaEsperada})`);
    }
    // CDATA, comentarios y DOCTYPE no son marcado: lo que va dentro no se tokeniza. Sin esto, el
    // `<b>` de un `<![CDATA[<b>…</b>]]>` se leía como etiqueta y el fichero salía con dos errores
    // falsos (hallazgo H1 del crítico).
    const casosCdata = [
      ['<string name="a"><![CDATA[<b>text & stuff</b>]]></string>', "el CDATA exacto del hallazgo"],
      ['<string name="b"><![CDATA[a &amp; <b>c</b> &lt;d&gt;]]></string>', "entidades y etiquetas dentro de CDATA"],
      ['<resources>\n  <string name="c"><![CDATA[<i>\n no rompe\n</i>]]></string>\n</resources>',
        "un CDATA de varias líneas"],
      ['<!-- <b> -->\n<string name="d">x</string>', "un comentario con etiquetas dentro"],
      ['<!DOCTYPE resources [ <!ELEMENT resources (string)> ]>\n' +
        '<resources><string name="e">x</string></resources>', "un DOCTYPE con subconjunto interno"],
    ];
    for (const [texto, que] of casosCdata) {
      const salida = xmlEditor.diagnosticarXml(texto, { archivo: "/proyecto/res/values/strings.xml" });
      if (salida.length) mal(`el linter inventa errores en ${que}: ${JSON.stringify(salida)}`);
    }
    const dentroCdata = "<string><![CDATA[<b>";
    if (xmlEditor.contextoXml(dentroCdata, dentroCdata.length)) {
      mal("contextoXml sugiere etiquetas dentro de un CDATA");
    }
    // el CDATA no tapa los errores de verdad: lo que va después se sigue comprobando
    const fueraCdata = xmlEditor.diagnosticarXml(
      '<LinearLayout>\n  <![CDATA[<b>x</b> & stuff]]>\n' +
      '  <TextView android:text="@string/noexiste"/>\n</LinearLayout>',
      { archivo: "/proyecto/res/layout/m.xml", recursos: { string: new Set(["f"]) } });
    if (fueraCdata.length !== 1 || !/@string\/noexiste/.test(fueraCdata[0].mensaje)) {
      mal(`el CDATA silencia errores de fuera: ${JSON.stringify(fueraCdata)}`);
    }

    // comprensión: el mensaje nombra lo que no se resolvió (el atributo, la referencia, la
    // etiqueta) y no repite `archivo:línea:columna`, que ya viaja en `posicion`.
    for (const e of errores) {
      if (!e.mensaje || !/^[^\s]/.test(e.mensaje)) mal(`un error del linter no dice qué pasa: ${JSON.stringify(e)}`);
      if (/\b\d+:\d+/.test(e.mensaje)) mal(`el mensaje repite la posición: ${e.mensaje}`);
    }
    if (!errores.some((e) => e.mensaje.includes("layout_widht"))) {
      mal("el aviso de errata no nombra el atributo que no existe");
    }
    if (!errores.some((e) => e.mensaje.includes("@string/noexiste"))) {
      mal("el aviso de recurso no nombra la referencia que no existe");
    }
    // un `<` sin nombre no se queda en «error»: dice qué falta
    const sinNombre = xmlEditor.diagnosticarXml("<>", { archivo: ruta, recursos });
    if (!sinNombre.length || !/nombre válido|vacía/.test(sinNombre[0].mensaje) || sinNombre[0].origen !== "XML") {
      mal(`el linter no explica una etiqueta sin nombre: ${JSON.stringify(sinNombre)}`);
    }
  }

  // 11c. overhead del autocompletado: el índice del jar se reutiliza, los métodos se cachean por
  // clase y el popup no puede lanzar `apkc check` ni recorrer OPFS por tecla. Se comprueba en la
  // fuente porque estos módulos necesitan DOM; la medición de tiempo es de las funciones puras.
  {
    const fuenteAuto = fs.readFileSync(path.join(__dirname, "autocompletado.js"), "utf8");
    const fuenteRecursos = fs.readFileSync(path.join(__dirname, "recursos-proyecto.js"), "utf8");
    if (!/if \(jar\) return jar;/.test(fuenteAuto)) mal("el índice del jar no se reutiliza entre pulsaciones");
    if (!/if \(metodosVistos\.has\(entrada\.local\)\) return/.test(fuenteAuto)) {
      mal("los métodos de una clase se vuelven a leer en cada pulsación");
    }
    if (/hospedador\.ejecutar|["']check["']/.test(fuenteAuto)) {
      mal("el autocompletado lanza apkc check: el popup no puede reparar nada");
    }
    if (!/medida: \(\) =>/.test(fuenteAuto)) {
      mal("el autocompletado no expone las lecturas para poder medir el overhead");
    }
    if (!/if \(listoRecursos\) return cache/.test(fuenteRecursos)) {
      mal("el barrido de recursos no se cachea: se recorrería OPFS por tecla");
    }
    if (!/if \(listoClases\) return cacheClases/.test(fuenteRecursos)) {
      mal("la lista de clases del proyecto no se cachea");
    }
    if (!/apkc:proyecto-cambio/.test(fuenteRecursos)) {
      mal("la caché de recursos no se invalida con los cambios del proyecto");
    }
    const fuentePestana = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
    if (!/CustomEvent\("apkc:proyecto-cambio"/.test(fuentePestana) ||
        !/function publicar\(mensaje\) \{\s*avisarCambioDeProyecto/.test(fuentePestana)) {
      mal("el guardado/creación no avisa a la caché de recursos");
    }
    // el linter de XML es local: ni `apkc check` ni temporal
    const fuenteXml = fs.readFileSync(path.join(__dirname, "xml-editor.js"), "utf8");
    if (/hospedador|\.apkc-check\.java|ejecutar/.test(fuenteXml)) {
      mal("el linter de XML toca el hospedador o `apkc check`");
    }
    if (!/origen: "XML"/.test(fuenteXml)) mal("el linter de XML no etiqueta sus avisos como XML");
    // el diagnóstico Java compone `archivo:línea[:columna]` si `apkc` no manda `posicion`; el
    // mensaje no repite esa posición
    const fuenteVivo = fs.readFileSync(path.join(__dirname, "diagnostico-vivo.js"), "utf8");
    if (!/e\.posicion \|\|/.test(fuenteVivo)) {
      mal("una fila de Java sin `posicion` se queda sin decir dónde");
    }

    // coste de las funciones puras que corren por pulsación (no es un umbral de producto: es la
    // cifra que se registra en la salida para comparar con la de la pestaña)
    const textoJava = "public class MainActivity extends Activity {\n" +
      "  private TextView titulo;\n  void f(Button b) { titulo.setText(\"hola\"); b. }\n}\n";
    const t0 = Date.now();
    const cursorJava = textoJava.indexOf("b. }") + 2;
    let contextos = 0;
    for (let i = 0; i < 20000; i++) {
      if (autocompletado.contextoDeCompletado(textoJava, cursorJava)) contextos++;
    }
    const msJava = Date.now() - t0;
    const textoXml = "<LinearLayout xmlns:android=\"http://schemas.android.com/apk/res/android\">\n" +
      "  <TextView android:text=\"@string/ap\" />\n</LinearLayout>";
    const t1 = Date.now();
    let xml = 0;
    for (let i = 0; i < 20000; i++) {
      if (xmlEditor.contextoXml(textoXml, textoXml.indexOf("@string/ap") + 10)) xml++;
    }
    const msXml = Date.now() - t1;
    console.log(`  (medida: 20000 contextos Java en ${msJava} ms y 20000 de XML en ${msXml} ms; ` +
      `${contextos + xml} con resultado)`);
    if (msJava > 3000 || msXml > 3000) mal(`el contexto por pulsación es demasiado caro: ${msJava} ms Java, ${msXml} ms XML`);
  }

  // 11c-bis. el diagnóstico en vivo no repite un check que no puede cambiar de resultado y no
  // cancela uno obsoleto porque la medición en la pestaña no lo justifica (sonda-check.js). Se
  // comprueba en la fuente de los dos módulos, que necesitan DOM y worker para correr.
  {
    const fuenteVivo = fs.readFileSync(path.join(__dirname, "diagnostico-vivo.js"), "utf8");
    if (!/function mismaEstructura/.test(fuenteVivo)) {
      mal("el diagnóstico no tiene la regla que evita un check cuando solo cambian espacios");
    }
    if (!/ultimaLimpia\.api === clave\.api/.test(fuenteVivo) ||
        !/ultimaLimpia\.codename === clave\.codename/.test(fuenteVivo) ||
        !/ultimaLimpia\.jar === clave\.jar/.test(fuenteVivo)) {
      mal("la clave de la pasada limpia no incluye la API, el codename y el jar");
    }
    if (!/estado\.textContent = ultimaLimpia\.estado;/.test(fuenteVivo)) {
      mal("saltar una pasada no restaura el resumen: el estado se quedaría en «comprobando…»");
    }
    if (!/apkc:proyecto-cambio", \(\) => \{ ultimaLimpia = null; \}/.test(fuenteVivo)) {
      mal("un cambio del proyecto no invalida la última pasada limpia: se saltaría el check que hace falta");
    }
    if (!/saltadas\+\+/.test(fuenteVivo)) mal("el diagnóstico no cuenta las pasadas que se salta");
    if (/cancelarSiNadieEspera|hospedador\.cancelar/.test(fuenteVivo)) {
      mal("el diagnóstico cancela el worker: la medición de la pestaña no lo justifica (esperar cuesta menos)");
    }
    const fuentePestana = fs.readFileSync(path.join(__dirname, "pestana.js"), "utf8");
    if (!/cancelarSiNadieEspera\(\) \{ return comandosDelUsuario > 0 \? false : detener\(\); \}/.test(fuentePestana)) {
      mal("el hospedador no niega la cancelación cuando hay un comando del usuario en la cola");
    }
    if (!/comandosDelUsuario\+\+;/.test(fuentePestana) || !/comandosDelUsuario--;/.test(fuentePestana)) {
      mal("los comandos de la interfaz no cuentan para protegerlos de la cancelación del diagnóstico");
    }
    // la primitiva existe y, sin worker, no finge que canceló: es lo que la sonda mide después
    if (typeof pestanaMod.hospedador.cancelarSiNadieEspera !== "function") {
      mal("el hospedador no expone cancelarSiNadieEspera");
    } else if (pestanaMod.hospedador.cancelarSiNadieEspera() !== false) {
      mal("cancelarSiNadieEspera sin worker devuelve algo distinto de false");
    }
  }

  // 11c-bis. el worker que no carga y el que se queda mudo. Sin estos dos caminos la promesa de
  // `pedir` no se resuelve nunca: el velo de carga se queda encima y el comando parece colgado
  // (solo lo salvaba pulsar «Detener»). Se conduce el hospedador real con un Worker de mentira.
  {
    const hospedador = pestanaMod.hospedador;
    const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
    const descNavegador = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const WorkerReal = globalThis.Worker;
    const armar = () => {
      Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true,
        value: { storage: { getDirectory: async () => ({ nombre: "raiz-de-prueba" }) } } });
    };
    const soltar = () => {
      if (WorkerReal === undefined) delete globalThis.Worker; else globalThis.Worker = WorkerReal;
      if (descNavegador) Object.defineProperty(globalThis, "navigator", descNavegador);
      else delete globalThis.navigator;
      hospedador.cancelar();
    };
    // (a) el módulo del worker no carga: el navegador dispara `error` en el Worker
    {
      const creados = [];
      class WorkerRoto {
        constructor(url, opciones) {
          this.url = String(url); this.opciones = opciones; this.oyentes = {};
          creados.push(this);
        }
        addEventListener(tipo, fn) { (this.oyentes[tipo] = this.oyentes[tipo] || []).push(fn); }
        postMessage() { /* el módulo no cargó: nunca contesta */ }
        terminate() { this.terminado = true; }
      }
      globalThis.Worker = WorkerRoto;
      armar();
      try {
        const t0 = Date.now();
        const promesa = hospedador.ejecutar(["version"]);
        await pausa(20);
        for (const fn of (creados[0] && creados[0].oyentes.error) || []) {
          fn({ type: "error", message: "Failed to fetch dynamically imported module hospedador.js" });
        }
        const salida = await promesa;
        const ms = Date.now() - t0;
        if (ms >= 2000) mal("el fallo de import del worker tardó " + ms + " ms en resolverse");
        if (!salida || salida.tipo !== "error" ||
            !/hospedador no arrancó/i.test(String(salida.error || ""))) {
          mal("el fallo de import del worker no resolvió con un error con nombre: " +
            JSON.stringify(salida).slice(0, 200));
        }
        if (!/módulo|module|import/i.test(String(salida && salida.mensaje || ""))) {
          mal("el mensaje del fallo no dice que el worker no cargó: " +
            String(salida && salida.mensaje).slice(0, 160));
        }
        if (!creados[0] || creados[0].terminado !== true) {
          mal("el worker roto no se terminó: la siguiente petición reutilizaría uno muerto");
        }
      } catch (e) {
        mal("el fallo de import del worker rechazó en vez de resolver: " + ((e && e.message) || e));
      } finally {
        soltar();
      }
    }
    // (b) el worker arranca y se queda mudo: el vigilante resuelve con un mensaje y lo reinicia
    {
      class WorkerMudo {
        constructor() { this.oyentes = {}; this.terminado = false; }
        addEventListener() { /* nada: no hay eventos que lleguen */ }
        postMessage() { /* traga el mensaje */ }
        terminate() { this.terminado = true; }
      }
      globalThis.Worker = WorkerMudo;
      armar();
      const setTimeoutReal = globalThis.setTimeout;
      const clearTimeoutReal = globalThis.clearTimeout;
      // se acelera SOLO el vigilante (espera de segundos): el temporizador de la prueba sigue real
      globalThis.setTimeout = (fn, ms) => {
        if (Number(ms) >= 1000) {
          const asa = { fn, ms, cancelado: false };
          setTimeoutReal(() => { if (!asa.cancelado) fn(); }, 10);
          return asa;
        }
        return setTimeoutReal(fn, ms);
      };
      globalThis.clearTimeout = (asa) => {
        if (asa && typeof asa === "object" && "cancelado" in asa) { asa.cancelado = true; return; }
        clearTimeoutReal(asa);
      };
      try {
        const t0 = Date.now();
        const salida = await hospedador.arbol();
        const ms = Date.now() - t0;
        if (ms >= 2000) mal("el vigilante del worker mudo tardó " + ms + " ms");
        if (!salida || salida.tipo !== "error" || !/no respondió/i.test(String(salida.error || ""))) {
          mal("un worker mudo no resolvió con «no respondió»: " + JSON.stringify(salida).slice(0, 200));
        }
        // el siguiente comando ya no espera: el recuerdo del fallo contesta al momento
        const despues = await hospedador.arbol();
        if (!despues || despues.tipo !== "error") {
          mal("tras el vigilante, el hospedador siguió esperando a un worker muerto: " +
            JSON.stringify(despues).slice(0, 160));
        }
      } catch (e) {
        mal("el vigilante del worker mudo rechazó en vez de resolver: " + ((e && e.message) || e));
      } finally {
        globalThis.setTimeout = setTimeoutReal;
        globalThis.clearTimeout = clearTimeoutReal;
        // «Detener» olvida el fallo: `cancelar` deja el hospedador disponible otra vez
        soltar();
      }
    }
  }

  // 11d. la lista de clases se invalida sin `refrescar()`: crear o renombrar un `.java` publica
  // `apkc:proyecto-cambio` (lo mismo que hace `pestana.js` al guardar/crear/mover) y el siguiente
  // `cargarClasesProyecto()` vuelve a mirar el árbol. Se conduce con un OPFS de mentira y un
  // `document` mínimo, porque el módulo registra el oyente al importarse.
  {
    const hospedador = pestanaMod.hospedador;
    const arbolReal = hospedador.arbol;
    const bytesReal = hospedador.bytes;
    let nodos = ["/proyecto/src/Vieja.java"];
    hospedador.arbol = async () => ({ nodos: nodos.map((ruta) => ({ ruta, dir: false })) });
    hospedador.bytes = async () => null;
    const oyentes = [];
    globalThis.document = {
      addEventListener(tipo, fn) { if (tipo === "apkc:proyecto-cambio") oyentes.push(fn); },
      dispatchEvent(evento) { for (const fn of oyentes) fn(evento); return true; },
    };
    try {
      const recursos = await import("./recursos-proyecto.js");
      if (!oyentes.length) mal("recursos-proyecto.js no escucha apkc:proyecto-cambio");
      const publicar = (detalle) =>
        globalThis.document.dispatchEvent(
          new CustomEvent("apkc:proyecto-cambio", { detail: detalle }));
      recursos.invalidarRecursosProyecto();
      const antes = await recursos.cargarClasesProyecto();
      if (!antes.has("Vieja") || antes.has("Nueva")) {
        mal(`la caché de clases no parte del árbol falso: ${[...antes].join(", ")}`);
      }
      nodos.push("/proyecto/src/Nueva.java");
      publicar({ tipo: "mutacion", accion: "crear", rutas: ["/proyecto/src/Nueva.java"] });
      const trasCrear = await recursos.cargarClasesProyecto();
      if (!trasCrear.has("Nueva")) {
        mal(`crear un .java no invalida la caché de clases sin refrescar(): ${[...trasCrear].join(", ")}`);
      }
      nodos = nodos.filter((r) => r !== "/proyecto/src/Vieja.java")
        .concat("/proyecto/src/Renombrada.java");
      publicar({ tipo: "mutacion", accion: "renombrar",
        origen: "/proyecto/src/Vieja.java", destino: "/proyecto/src/Renombrada.java" });
      const trasRenombrar = await recursos.cargarClasesProyecto();
      if (!trasRenombrar.has("Renombrada") || trasRenombrar.has("Vieja")) {
        mal(`renombrar un .java no invalida la caché de clases: ${[...trasRenombrar].join(", ")}`);
      }
    } finally {
      hospedador.arbol = arbolReal;
      hospedador.bytes = bytesReal;
      delete globalThis.document;
    }
  }

  // 11d-ter. el autocompletado infla el `.class` que va a completar, y ese camino tenía el mismo
  // agujero: el directorio central declara poco y el flujo expande mucho. Se importa el módulo aquí,
  // con `document` ya borrado (el IIFE se retira sin DOM) y después de 11d, que necesita importar
  // `recursos-proyecto.js` con su `document` de mentira para ver el registro del oyente.
  {
    const { inflarConTope } = await import("./autocompletado.js");
    const zipClase = await zipBomba(64, "com/x/Bomba.class", 1024);
    const finClase = autocompletado.buscarFinDirectorio(zipClase);
    const entradasClase = finClase && !finClase.zip64
      ? autocompletado.leerEntradasDirectorio(
        zipClase.subarray(finClase.inicioDirectorio, finClase.inicioDirectorio + finClase.tamanoDirectorio))
      : [];
    const entradaClase = entradasClase[0];
    if (!entradaClase || entradaClase.descomprimido !== 1024) {
      mal("el zip de la clase bomba no se parte: no se pudo probar el tope del autocompletado");
    } else {
      // se recorre la vía real: el zip se parte con el lector de autocompletado-datos y solo la
      // entrada comprimida llega al inflador, como en `metodosDe`
      const inicioClase = autocompletado.offsetDeDatosLocales(
        zipClase.subarray(entradaClase.local, entradaClase.local + 30));
      const crudoClase = zipClase.subarray(entradaClase.local + inicioClase,
        entradaClase.local + inicioClase + entradaClase.comprimido);
      const antesClase = process.memoryUsage().rss;
      let rechazoClase = "";
      try { await inflarConTope(crudoClase, 8 * 1024 * 1024, "com.x.Bomba"); }
      catch (e) { rechazoClase = String(e && e.message ? e.message : e); }
      const rssClase = (process.memoryUsage().rss - antesClase) / (1024 * 1024);
      if (!/com\.x\.Bomba/.test(rechazoClase) || !/8 MiB/.test(rechazoClase)) {
        mal("el autocompletado no corta el .class por los bytes producidos: " +
          (rechazoClase || "la clase pasó entera"));
      }
      // 64 MiB declarados como 1024 B: sin tope se materializan y el proceso engorda; con el tope
      // de 8 MiB la lectura se corta sin llegar a esos números
      if (rssClase > 100) {
        mal("inflarConTope del autocompletado se pasó de memoria: " + Math.round(rssClase) + " MB de RSS");
      }
    }
  }

  // 11d-bis. conducción del diagnóstico en vivo con un DOM y un hospedador de mentira: una pasada
  // que se invalida y otra que se salta no pueden dejar «comprobando…» en el indicador, y bajar la
  // API tiene que invalidar la pasada limpia aunque el texto solo cambie en espacios. El módulo
  // registra oyentes al importarse, así que va después de 11d (que importa recursos-proyecto).
  {
    const hospedador = pestanaMod.hospedador;
    const reales = { escribir: hospedador.escribir, ejecutar: hospedador.ejecutar, limpiar: hospedador.limpiar };
    const previos = { document: globalThis.document, window: globalThis.window,
      getComputedStyle: globalThis.getComputedStyle };
    const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
    const nodo = () => ({
      className: "", textContent: "", dataset: {}, style: {}, children: [],
      appendChild(hijo) { this.children.push(hijo); },
      addEventListener(tipo, fn) { (this.oyentes ||= {})[tipo] = fn; },
      setAttribute() {}, remove() {}, focus() {},
    });
    const area = nodo();
    const marcas = nodo();
    const lista = nodo();
    const indicador = nodo();
    const api = Object.assign(nodo(), { value: "34" });
    const codename = Object.assign(nodo(), { value: "14" });
    const porId = {
      codigo: area, "diagnostico-marcas": marcas, "diagnostico-vivo-lista": lista,
      "diagnostico-vivo-estado": indicador, "sdk-version": api, codename,
    };
    globalThis.document = {
      getElementById: (id) => porId[id] || null,
      createElement: () => nodo(),
      addEventListener() {}, dispatchEvent() { return true; },
    };
    globalThis.window = { addEventListener() {} };
    globalThis.getComputedStyle = () => ({ lineHeight: "20px" });
    const cola = [];
    hospedador.escribir = async () => ({ tipo: "montado" });
    hospedador.limpiar = async () => ({ tipo: "limpiado" });
    hospedador.ejecutar = (argv) => new Promise((resolver) => cola.push({ argv, resolver }));
    const responder = () => {
      const turno = cola.shift();
      if (!turno) return false;
      turno.resolver({ tipo: "terminado", codigo: 0,
        consola: JSON.stringify({ tipo: "check", fichero: "MainActivity.java", lineas: 2,
          emisor: true, recursos: "R.java del proyecto", errores: [] }) });
      return true;
    };
    try {
      pestanaMod.estadoPestana.ruta = "/proyecto/src/com/myapp/MainActivity.java";
      area.value = "public class MainActivity {}\n";
      await import("./diagnostico-vivo.js");
      await pausa(500);
      if (!responder()) mal("el diagnóstico no lanzó el primer check al importarse");
      await pausa(80);
      if (indicador.textContent !== "sin errores · Java") {
        mal(`el primer check no dejó el resumen limpio: «${indicador.textContent}»`);
      }

      // una pasada con otro texto queda en vuelo; el texto vuelve al limpio y la invalida. La
      // pasada vieja termina sin pintar y la nueva se salta: el indicador no puede quedarse mudo.
      area.value = "public class MainActivity { int x; }\n";
      area.oyentes.input();
      await pausa(450);
      if (!cola.length) mal("la pasada con otro texto no llegó a lanzarse");
      area.value = "public class MainActivity {}   \n";
      area.oyentes.input();
      await pausa(450); // la pasada nueva invalida la vieja (enCurso) antes de que esta termine
      if (!responder()) mal("la pasada invalidada no tenía comando que resolver");
      await pausa(700); // el finally programa otra, que se salta
      if (indicador.textContent !== "sin errores · Java") {
        mal(`el estado se quedó en «${indicador.textContent}» tras una pasada invalidada y una saltada`);
      }

      // bajar la API cambia el classpath: el mismo texto con espacios de sobra tiene que relanzar
      api.value = "21";
      area.value = "public class MainActivity {}    \n";
      area.oyentes.input();
      await pausa(450);
      if (!cola.length) {
        mal("bajar la API no relanzó el check: se saltó con la clave vieja");
      } else if (!responder()) {
        mal("el check tras bajar la API no tenía comando que resolver");
      }
      await pausa(80);
      if (indicador.textContent !== "sin errores · Java") {
        mal(`el check tras bajar la API no dejó el resumen limpio: «${indicador.textContent}»`);
      }
    } catch (e) {
      mal("no se pudo conducir el diagnóstico en vivo: " + ((e && e.message) || e));
    } finally {
      hospedador.escribir = reales.escribir;
      hospedador.ejecutar = reales.ejecutar;
      hospedador.limpiar = reales.limpiar;
      pestanaMod.estadoPestana.ruta = null;
      for (const [clave, valor] of Object.entries({ document: previos.document,
        window: previos.window, getComputedStyle: previos.getComputedStyle })) {
        if (valor === undefined) delete globalThis[clave];
        else globalThis[clave] = valor;
      }
    }
  }

  // 13. la sección de dependencias (R4): importa a OPFS un paquete estático del propio origen.
  //     Aquí se prueban el índice, la validación, el hash y el camino completo con un fetch y un
  //     hospedador de mentira; en `prueba-pestana.js` se conduce el panel real en chromium y se
  //     cuenta que no salga ni una petición del origen.
  {
    // el rechazo del proxy se queda como regresión: el usuario no quiere red en tiempo de ejecución
    const fuenteDeps = fs.readFileSync(path.join(__dirname, "deps.js"), "utf8");
    const servidor = fs.readFileSync(path.join(__dirname, "servidor.js"), "utf8");
    if (/deps-proxy/.test(fuenteDeps) || /deps-proxy/.test(servidor)) {
      mal("sigue habiendo un endpoint /deps-proxy; la red en tiempo de ejecución está descartada");
    }
    for (const fichero of ["index.html", "main.js", "vistas.js", "hospedador.js", "sw.js"]) {
      if (/deps-proxy/.test(fs.readFileSync(path.join(__dirname, fichero), "utf8"))) {
        mal(fichero + " menciona /deps-proxy");
      }
    }

    // rutas del índice: relativas y siempre dentro de deps/
    const ficheroBueno = "deps/com.example/prueba/1.0/prueba-1.0.jar";
    if (!depsMod.ficheroDelOrigenSeguro(ficheroBueno)) mal("el cargador rechaza un fichero válido de deps/");
    for (const malo of ["../fuera.jar", "/deps/x.jar", "deps/../../x.jar", "deps\\x.jar",
      "deps/x.jar?x", "deps/x.jar#y", "otra/x.jar", "deps//x.jar", "deps/./x.jar", ""]) {
      if (depsMod.ficheroDelOrigenSeguro(malo)) mal("el cargador acepta un fichero fuera de deps/: " + JSON.stringify(malo));
    }

    const bytesFalsos = new TextEncoder().encode("PK\u0003\u0004prueba de dependencias de apkc studio\n");
    const hashFalso = await depsMod.sha256Hex(bytesFalsos);
    const entradaBuena = {
      coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba",
      version: "1.0", extension: "jar", fichero: ficheroBueno,
      bytes: bytesFalsos.length, sha256: hashFalso,
    };
    if (depsMod.validarEntrada(entradaBuena) !== "") mal("validarEntrada rechaza una entrada correcta: " + depsMod.validarEntrada(entradaBuena));
    for (const rota of [
      { ...entradaBuena, sha256: "arriba" },
      { ...entradaBuena, bytes: 0 },
      { ...entradaBuena, fichero: "../x.jar" },
      { ...entradaBuena, extension: "apk" },
      { ...entradaBuena, grupo: "com/example" },
      { ...entradaBuena, version: ".." },
      {},
    ]) if (!depsMod.validarEntrada(rota)) mal("validarEntrada acepta una entrada rota: " + JSON.stringify(rota).slice(0, 120));

    // fetch de mentira: el índice y el artefacto, del mismo origen, sin tocar la red de verdad
    const llamadas = [];
    const respuesta = (cuerpo, tipo) => ({
      ok: true, status: 200,
      headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? tipo : null) },
      text: async () => (typeof cuerpo === "string" ? cuerpo : new TextDecoder().decode(cuerpo)),
      arrayBuffer: async () => cuerpo.buffer.slice(cuerpo.byteOffset, cuerpo.byteOffset + cuerpo.byteLength),
    });
    const indice = { version: 1, generado: "2026-11-22T00:00:00Z", artefactos: [entradaBuena] };
    const fetchMentira = async (ruta) => {
      llamadas.push(ruta);
      if (ruta === "./deps-index.json") return respuesta(JSON.stringify(indice), "application/json");
      if (ruta === "./" + ficheroBueno) return respuesta(bytesFalsos, "application/java-archive");
      return { ok: false, status: 404, headers: { get: () => null }, text: async () => "no" };
    };
    const escritos = new Map();
    // el bloqueo entre ventanas se espía: el artefacto y su descriptor tienen que entrar dentro
    const ordenBloqueo = [];
    const conBloqueoMentira = async (tarea) => {
      ordenBloqueo.push("toma");
      try { return await tarea(); } finally { ordenBloqueo.push("suelta"); }
    };
    const hospedadorMentira = {
      escribir: async (ruta, datos) => {
        ordenBloqueo.push("escribe:" + ruta);
        escritos.set(ruta, datos);
        return { tipo: "montado", ruta, bytes: datos.length };
      },
    };
    const leido = await depsMod.leerIndice({ fetchImpl: fetchMentira });
    if (leido.artefactos.length !== 1 || leido.generado !== "2026-11-22T00:00:00Z") mal("leerIndice no devuelve el índice válido");
    if (!depsMod.buscarArtefacto(leido, "com.example:prueba:1.0") || depsMod.buscarArtefacto(leido, "com.example:otra:1.0")) {
      mal("buscarArtefacto no distingue la coordenada del índice");
    }
    const baseLlamadas = llamadas.length;
    const importado = await depsMod.resolverDependencia({
      coord: "com.example:prueba:1.0", hospedador: hospedadorMentira, fetchImpl: fetchMentira,
      conBloqueo: conBloqueoMentira,
    });
    const llamadasImport = llamadas.slice(baseLlamadas);
    const rutaEsperada = "/deps/com.example/prueba/1.0/prueba-1.0.jar";
    if (importado.ruta !== rutaEsperada || importado.hash !== hashFalso ||
        importado.bytes !== bytesFalsos.length || importado.nombre !== "prueba-1.0.jar") {
      mal("resolverDependencia no importa el artefacto con su hash y su ruta: " + JSON.stringify(importado).slice(0, 240));
    }
    if (!escritos.has(rutaEsperada) || escritos.get(rutaEsperada).length !== bytesFalsos.length) {
      mal("resolverDependencia no escribe el artefacto en OPFS bajo /deps/");
    }
    if (JSON.stringify(ordenBloqueo) !== JSON.stringify([
      "toma", "escribe:" + rutaEsperada,
      "escribe:/deps/com.example/prueba/1.0/deps.json", "suelta",
    ])) {
      mal("resolverDependencia no escribe el artefacto y su descriptor dentro de conBloqueo: " +
        JSON.stringify(ordenBloqueo));
    }
    const descriptor = JSON.parse(new TextDecoder().decode(escritos.get("/deps/com.example/prueba/1.0/deps.json") || new Uint8Array([123, 125])));
    if (descriptor.sha256 !== hashFalso || descriptor.bytes !== bytesFalsos.length || descriptor.coordenada !== "com.example:prueba:1.0") {
      mal("el descriptor de OPFS no repite coordenada, tamaño y sha256");
    }
    if (llamadasImport.length !== 2 || llamadasImport[0] !== "./deps-index.json" || llamadasImport[1] !== "./" + ficheroBueno) {
      mal("la importación no lee exactamente el índice y su fichero, del propio origen: " + JSON.stringify(llamadasImport));
    }
    if (llamadasImport.some((u) => /^https?:|^\/\//.test(u))) mal("la importación construye una URL absoluta: " + JSON.stringify(llamadasImport));

    // un índice ausente no se inventa: 404 con mensaje que manda al workflow
    let falloIndice = "";
    try { await depsMod.leerIndice({ fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null }, text: async () => "" }) }); }
    catch (e) { falloIndice = String(e && e.message ? e.message : e); }
    if (!/no hay deps-index\.json/.test(falloIndice) || !/workflow/.test(falloIndice)) {
      mal("sin índice el cargador no explica que hay que ejecutar el workflow: " + falloIndice);
    }
    // un 200 con HTML no es un índice
    let falloHtml = "";
    try { await depsMod.leerIndice({ fetchImpl: async () => respuesta("<html></html>", "text/html") }); }
    catch (e) { falloHtml = String(e && e.message ? e.message : e); }
    if (!/HTML/.test(falloHtml)) mal("el cargador acepta HTML como índice");
    // un artefacto con otro hash no entra en OPFS
    const escritosMalos = new Map();
    const fetchAlterado = async (ruta) => {
      if (ruta === "./deps-index.json") return respuesta(JSON.stringify(indice), "application/json");
      return respuesta(new TextEncoder().encode("otro contenido"), "application/java-archive");
    };
    let falloHash = "";
    try {
      await depsMod.resolverDependencia({ coord: "com.example:prueba:1.0", fetchImpl: fetchAlterado,
        hospedador: { escribir: async (r, d) => { escritosMalos.set(r, d); return { tipo: "montado", bytes: d.length }; } } });
    } catch (e) { falloHash = String(e && e.message ? e.message : e); }
    if (!/tamaño no coincide|sha256 no coincide/.test(falloHash) || escritosMalos.size) {
      mal("un artefacto alterado no se rechaza antes de escribir en OPFS: " + falloHash);
    }

    // vía local, sin red: el .zip con la forma de apkc-deps se queda en jar/, lib/<abi>/ y
    // res/__deps/; lo demás (src/, el res/ propio, assets/) no se pisa desde dependencias.
    const texto = (s) => new TextEncoder().encode(s);
    const paquete = [
      { ruta: "res/__deps/0123456789ab/values/strings.xml", dir: false, datos: texto("<resources/>") },
      { ruta: "jar/gson-2.10.1.jar", dir: false, datos: bytesFalsos },
      { ruta: "lib/arm64-v8a/libgson.so", dir: false, datos: new Uint8Array([1, 2, 3]) },
      { ruta: "src/com/example/Main.java", dir: false, datos: texto("class Main {}") },
      { ruta: "res/values/strings.xml", dir: false, datos: texto("<resources/>") },
      { ruta: "lib/../x.so", dir: false, datos: new Uint8Array([1]) },
      { ruta: "res/__deps/no-es-hex/values/x.xml", dir: false, datos: texto("<resources/>") },
      { ruta: "jar/sub/anidado.jar", dir: false, datos: new Uint8Array([1]) },
    ];
    const planPaquete = depsMod.planDePaquete(paquete);
    if (JSON.stringify(planPaquete.ficheros.map((f) => f.ruta)) !== JSON.stringify([
      "res/__deps/0123456789ab/values/strings.xml", "jar/gson-2.10.1.jar",
      "lib/arm64-v8a/libgson.so",
    ])) {
      mal("planDePaquete no deja solo jar/, lib/<abi>/ y res/__deps/: " +
        JSON.stringify(planPaquete.ficheros.map((f) => f.ruta)));
    }
    if (planPaquete.ignorados !== 5) mal("planDePaquete no cuenta los ficheros ignorados: " + planPaquete.ignorados);
    let falloPaqueteVacio = "";
    try { depsMod.planDePaquete([{ ruta: "src/A.java", dir: false, datos: texto("x") }]); }
    catch (e) { falloPaqueteVacio = String(e && e.message ? e.message : e); }
    if (!/no trae jar/.test(falloPaqueteVacio)) mal("un zip sin jar/, lib/ ni res/__deps/ no se rechaza: " + falloPaqueteVacio);

    // un .aar se abre como zip y se reparte en las tres carpetas; el manifiesto y el R.txt no se
    // finge que se fusionan
    const aar = makeZip([
      ["classes.jar", bytesFalsos],
      ["libs/inner.jar", texto("PK\u0003\u0004interno")],
      ["jni/arm64-v8a/libnativo.so", new Uint8Array([9, 9])],
      ["res/values/strings.xml", texto("<resources/>")],
      ["AndroidManifest.xml", texto("<manifest/>")],
      ["R.txt", texto("")],
    ]);
    const planAar = depsMod.planDeAar("material-1.12.0.aar", await leerZip(new Uint8Array(aar)));
    const isla = depsMod.hashCorto("material-1.12.0");
    if (!/^[0-9a-f]{12}$/.test(isla) || isla !== depsMod.hashCorto("material-1.12.0")) {
      mal("hashCorto no es estable ni de doce hex: " + isla);
    }
    if (JSON.stringify(planAar.ficheros.map((f) => f.ruta)) !== JSON.stringify([
      "jar/material-1.12.0.jar", "jar/material-1.12.0-inner.jar", "lib/arm64-v8a/libnativo.so",
      "res/__deps/" + isla + "/values/strings.xml",
    ])) {
      mal("planDeAar no reparte classes.jar, libs/, jni/ y res/: " +
        JSON.stringify(planAar.ficheros.map((f) => f.ruta)));
    }
    if (planAar.ignorados !== 2) mal("planDeAar no ignora manifiesto y R.txt: " + planAar.ignorados);
    const planJar = depsMod.planDeJar("gson-2.10.1.jar", bytesFalsos);
    if (planJar.ficheros.length !== 1 || planJar.ficheros[0].ruta !== "jar/gson-2.10.1.jar") {
      mal("planDeJar no deja el .jar en jar/: " + JSON.stringify(planJar.ficheros.map((f) => f.ruta)));
    }

    // el plan unido va en orden de ruta (el orden en el que se escribe) y dos artefactos que
    // escriben la misma ruta son un error visible, no el último que gana
    const planUnido = depsMod.unirPlanes([planAar, planJar]);
    const ordenEsperado = [
      "jar/gson-2.10.1.jar", "jar/material-1.12.0-inner.jar", "jar/material-1.12.0.jar",
      "lib/arm64-v8a/libnativo.so", "res/__deps/" + isla + "/values/strings.xml",
    ];
    if (JSON.stringify(planUnido.ficheros.map((f) => f.ruta)) !== JSON.stringify(ordenEsperado)) {
      mal("unirPlanes no ordena las rutas: " + JSON.stringify(planUnido.ficheros.map((f) => f.ruta)));
    }
    let falloDuplicado = "";
    try { depsMod.unirPlanes([planJar, depsMod.planDeJar("gson-2.10.1.jar", bytesFalsos)]); }
    catch (e) { falloDuplicado = String(e && e.message ? e.message : e); }
    if (!/misma ruta/.test(falloDuplicado)) mal("unirPlanes acepta dos artefactos con la misma ruta: " + falloDuplicado);
    let falloVacio = "";
    try { depsMod.unirPlanes([]); } catch (e) { falloVacio = String(e && e.message ? e.message : e); }
    if (!/nada que importar/.test(falloVacio)) mal("unirPlanes acepta un plan vacío: " + falloVacio);

    // la escritura: dentro de conBloqueo, en el orden del plan y con el registro al final
    const escritosImport = new Map();
    const ordenImport = [];
    const progresoImport = [];
    const hospedadorImport = {
      escribir: async (ruta, datos) => {
        ordenImport.push("escribe:" + ruta);
        escritosImport.set(ruta, datos);
        return { tipo: "montado", ruta, bytes: datos.length };
      },
      leer: async () => ({ ok: false, error: "ENOENT" }),
    };
    const importadoLocal = await depsMod.importarDependencias({
      plan: planUnido, hospedador: hospedadorImport,
      conBloqueo: async (tarea) => {
        ordenImport.push("toma");
        try { return await tarea(); } finally { ordenImport.push("suelta"); }
      },
      alProgreso: (p) => progresoImport.push(p.hechos),
    });
    const ordenEscritura = ["toma"];
    for (const ruta of ordenEsperado) ordenEscritura.push("escribe:/proyecto/" + ruta);
    ordenEscritura.push("escribe:/proyecto/deps.importado.json", "suelta");
    if (JSON.stringify(ordenImport) !== JSON.stringify(ordenEscritura)) {
      mal("importarDependencias no escribe en orden dentro de conBloqueo: " + JSON.stringify(ordenImport));
    }
    if (JSON.stringify(progresoImport) !== JSON.stringify([0, 1, 2, 3, 4, 5])) {
      mal("la barra de progreso no avanza de 0 a N: " + JSON.stringify(progresoImport));
    }
    if (importadoLocal.ficheros !== 5 || importadoLocal.bytes !==
        ordenEsperado.reduce((n, ruta) => n + escritosImport.get("/proyecto/" + ruta).length, 0)) {
      mal("importarDependencias no devuelve ficheros y bytes: " + JSON.stringify(importadoLocal).slice(0, 200));
    }
    const registroImport = JSON.parse(new TextDecoder().decode(escritosImport.get("/proyecto/deps.importado.json") || new Uint8Array([123, 125])));
    if (!Array.isArray(registroImport.artefactos) || registroImport.artefactos.length !== 5 ||
        registroImport.artefactos.map((a) => a.ruta).join(",") !== ordenEsperado.join(",")) {
      mal("deps.importado.json no registra los artefactos en orden");
    }
    if (registroImport.artefactos[0].sha256 !== await depsMod.sha256Hex(planJar.ficheros[0].bytes)) {
      mal("deps.importado.json no lleva el sha256 de lo que se escribió");
    }

    // pisar exige confirmación: si se dice que no, no se escribe nada
    let escritosCancelados = 0;
    let falloCancelado = "";
    try {
      await depsMod.importarDependencias({
        plan: planUnido,
        hospedador: { escribir: async () => { escritosCancelados++; return { tipo: "montado" }; },
          leer: async () => ({ bytes: 1 }) },
        confirmar: async () => false,
      });
    } catch (e) { falloCancelado = String(e && e.message ? e.message : e); }
    if (!/cancelada/.test(falloCancelado) || escritosCancelados) {
      mal("importarDependencias pisa sin confirmar: " + falloCancelado + " escritos=" + escritosCancelados);
    }
    // un fallo de cuota se explica como cuota, no como un error opaco
    if (!depsMod.esFalloDeCuota({ name: "QuotaExceededError" }) ||
        !/cuota de OPFS/.test(depsMod.mensajeDeImportacion({ message: "The quota has been exceeded." }))) {
      mal("el fallo de cuota de OPFS no se explica");
    }

    // el generador local sin red produce un índice que la página acepta y consume. Se lee del
    // disco con un fetch de mentira para no depender de un servidor en node.
    const dirIndice = fs.mkdtempSync(path.join(tmp, "deps-index-"));
    const fechaFija = "2026-11-22T00:00:00Z";
    execFileSync(process.execPath, [path.join(__dirname, "deps-index-local.mjs"),
      "--salida", dirIndice, "--licencia", "Apache-2.0", "--fecha", fechaFija], { stdio: "pipe" });
    const indiceLocal = JSON.parse(fs.readFileSync(path.join(dirIndice, "deps-index.json"), "utf8"));
    const entLocal = indiceLocal.artefactos[0];
    const artefactoLocal = fs.readFileSync(path.join(dirIndice, entLocal.fichero));
    const hashLocal = await depsMod.sha256Hex(new Uint8Array(artefactoLocal));
    if (indiceLocal.version !== 1 || !entLocal ||
        entLocal.coordenada !== "com.example:prueba:1.0" ||
        !depsMod.ficheroDelOrigenSeguro(entLocal.fichero) ||
        entLocal.bytes !== artefactoLocal.length || entLocal.sha256 !== hashLocal ||
        entLocal.licencia !== "Apache-2.0" || entLocal.fecha !== fechaFija) {
      mal("el generador local no deja coordenada, ruta, bytes, sha256, licencia y fecha: " +
        JSON.stringify({ ent: entLocal && { coordenada: entLocal.coordenada, fichero: entLocal.fichero,
          bytes: entLocal.bytes, sha: entLocal.sha256, licencia: entLocal.licencia, fecha: entLocal.fecha },
          real: artefactoLocal.length, hash: hashLocal }).slice(0, 360));
    }
    if (depsMod.validarEntrada(entLocal) !== "") mal("el índice del generador local no valida: " + depsMod.validarEntrada(entLocal));
    // La ficha del índice declara su procedencia: ejemplo del generador local, no la salida del
    // workflow deps-maven que publica el sitio. Y el servidor de la preview solo lo sirve con
    // DEPS_INDICE_LOCAL=1: sin la variable debe seguir enseñando el estado real del origen.
    if (!/generador local/.test(String(indiceLocal.origen || "")) ||
        /deps-maven/.test(String(indiceLocal.origen || ""))) {
      mal("el índice local no se identifica como ejemplo local: " + JSON.stringify(indiceLocal.origen));
    }
    const fuenteServidor = fs.readFileSync(path.join(__dirname, "servidor.js"), "utf8");
    if (!fuenteServidor.includes('DEPS_INDICE_LOCAL === "1"') ||
        !fuenteServidor.includes('INDICE_LOCAL && ruta === "/deps-index.json"') ||
        !fuenteServidor.includes('INDICE_LOCAL && ruta.startsWith("/deps/")')) {
      mal("las rutas del índice local no están tras DEPS_INDICE_LOCAL en servidor.js");
    }
    const fetchDisco = async (ruta) => {
      if (ruta === "./deps-index.json") {
        return { ok: true, status: 200,
          headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "application/json" : null) },
          text: async () => fs.readFileSync(path.join(dirIndice, "deps-index.json"), "utf8") };
      }
      const rel = String(ruta).replace(/^\.\//, "");
      const datos = fs.readFileSync(path.join(dirIndice, rel));
      return { ok: true, status: 200,
        headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "application/java-archive" : null) },
        arrayBuffer: async () => datos.buffer.slice(datos.byteOffset, datos.byteOffset + datos.byteLength) };
    };
    const escritoLocal = new Map();
    const importadoLocalGen = await depsMod.resolverDependencia({
      coord: entLocal.coordenada, fetchImpl: fetchDisco,
      hospedador: { escribir: async (r, d) => { escritoLocal.set(r, d); return { tipo: "montado", bytes: d.length }; } },
    });
    if (importadoLocalGen.hash !== hashLocal || importadoLocalGen.licencia !== "Apache-2.0" ||
        importadoLocalGen.fecha !== fechaFija ||
        !escritoLocal.has("/deps/com.example/prueba/1.0/prueba-1.0.jar")) {
      mal("la página no importa el índice del generador local: " + JSON.stringify({
        hash: importadoLocalGen.hash, licencia: importadoLocalGen.licencia,
        fecha: importadoLocalGen.fecha }).slice(0, 240));
    }
    // y el mismo generador indexa un jar real (--jar): el sha es el del fichero de entrada
    const dirJar = fs.mkdtempSync(path.join(tmp, "deps-jar-"));
    execFileSync(process.execPath, [path.join(__dirname, "deps-index-local.mjs"),
      "--salida", dirJar, "--jar", path.join(dirIndice, entLocal.fichero),
      "--coordenada", "com.example:real:2.0", "--licencia", "MIT"], { stdio: "pipe" });
    const indiceJar = JSON.parse(fs.readFileSync(path.join(dirJar, "deps-index.json"), "utf8"));
    const entJar = indiceJar.artefactos[0];
    if (entJar.coordenada !== "com.example:real:2.0" || entJar.sha256 !== hashLocal ||
        entJar.bytes !== artefactoLocal.length || entJar.licencia !== "MIT" ||
        entJar.fichero !== "deps/com.example/real/2.0/real-2.0.jar") {
      mal("el generador no indexa un jar real con su coordenada: " + JSON.stringify(entJar).slice(0, 240));
    }
    // La licencia no se presume: un jar real sin `--licencia` sale con `licencia: null` y el
    // generador avisa por stdout; solo el sintético, que creamos nosotros, nace con CC0-1.0.
    const dirJarSin = fs.mkdtempSync(path.join(tmp, "deps-jar-sin-licencia-"));
    const salidaSin = execFileSync(process.execPath, [path.join(__dirname, "deps-index-local.mjs"),
      "--salida", dirJarSin, "--jar", path.join(dirIndice, entLocal.fichero),
      "--coordenada", "com.example:tercero:3.0", "--fecha", fechaFija], { stdio: "pipe" });
    const entSin = JSON.parse(fs.readFileSync(path.join(dirJarSin, "deps-index.json"), "utf8")).artefactos[0];
    if (entSin.licencia !== null || !/aviso/.test(String(salidaSin)) || !/--licencia/.test(String(salidaSin))) {
      mal("un jar real sin --licencia no puede declararse CC0-1.0 en silencio: " +
        JSON.stringify({ licencia: entSin.licencia, salida: String(salidaSin).slice(0, 200) }).slice(0, 360));
    }
    if (depsMod.validarEntrada(entSin) !== "") {
      mal("el índice de un jar sin licencia no valida: " + depsMod.validarEntrada(entSin));
    }
    const dirSinteticoSin = fs.mkdtempSync(path.join(tmp, "deps-sin-licencia-"));
    execFileSync(process.execPath, [path.join(__dirname, "deps-index-local.mjs"),
      "--salida", dirSinteticoSin, "--fecha", fechaFija], { stdio: "pipe" });
    const entSintetica = JSON.parse(fs.readFileSync(path.join(dirSinteticoSin, "deps-index.json"), "utf8")).artefactos[0];
    if (entSintetica.licencia !== "CC0-1.0") {
      mal("el jar sintético del generador debería declararse CC0-1.0: " + JSON.stringify(entSintetica.licencia));
    }

    // ids contrato de la sección, y la pestaña propia separada de Compilar/Diagnóstico/Historial
    for (const id of ["deps-coordenada", "deps-coordenada-info", "deps-resolver", "deps-estado",
      "deps-resultado", "deps-nombre", "deps-bytes", "deps-hash", "deps-licencia", "deps-fecha",
      "deps-ruta", "deps-indice", "deps-origen", "deps-instalacion", "deps-ficheros", "deps-soltar",
      "deps-progreso", "deps-importar-estado", "deps-importado", "deps-importado-ficheros",
      "deps-importado-bytes", "deps-importado-destino", "deps-importado-descriptor",
      "deps-importado-origen", "deps-importado-instalacion"]) {
      if (!ids.has(id)) mal("index.html no tiene el id de dependencias #" + id);
    }
    // los ids de dependencias son únicos: mover el bloque no puede dejar dos fichas con el mismo id
    const idsDeps = [...html.matchAll(/id="(deps-[^"]+)"/g)].map((m) => m[1]);
    const repetidos = idsDeps.filter((id, i) => idsDeps.indexOf(id) !== i);
    if (repetidos.length) mal("ids de dependencias duplicados: " + repetidos.join(", "));
    // la fecha del artefacto se pinta junto a la licencia, y no se inventa si el índice no la trae
    const pintarDeps = fuenteDeps.slice(fuenteDeps.indexOf("const pintar = (r) =>"),
      fuenteDeps.indexOf("const resolver = async"));
    if (!/deps-fecha/.test(fuenteDeps) ||
        !/fecha\.textContent = r\.fecha \|\| "sin declarar"/.test(pintarDeps)) {
      mal("el panel de dependencias no pinta la fecha del artefacto junto a la licencia");
    }
    if (!/id="panel-deps" class="deps-cuerpo"/.test(html)) {
      mal("el bloque de dependencias no se movió a la sección #deps");
    }
    const desdeDeps = html.indexOf('<section id="deps"');
    const hastaDeps = html.indexOf("</section>", desdeDeps);
    const bloqueDeps = desdeDeps >= 0 && hastaDeps > desdeDeps ? html.slice(desdeDeps, hastaDeps) : "";
    for (const id of ["deps-coordenada", "deps-wisp", "deps-resultado", "deps-ficheros"]) {
      if (!bloqueDeps.includes('id="' + id + '"')) {
        mal("la sección #deps no contiene #" + id);
      }
    }
    for (const id of ["wisp-aviso", "wisp-general-aviso"]) {
      if (bloqueDeps.includes('id="' + id + '"')) {
        mal("el diálogo #" + id + " tiene que quedar fuera de la sección #deps");
      }
    }
    // deps.js viaja en el shell del service worker o la recarga sin red se queda sin módulo
    if (!fs.readFileSync(path.join(__dirname, "sw.js"), "utf8").includes('"./deps.js"')) {
      mal("sw.js no cachea deps.js en el shell");
    }
    // el paquete de dependencias no se duplica en la caché del SW
    const sw = fs.readFileSync(path.join(__dirname, "sw.js"), "utf8");
    if (!sw.includes("/^\\/deps-index\\.json$/") || !sw.includes("/^\\/deps\\//")) {
      mal("sw.js no deja el índice y los artefactos fuera de su caché (SOLO_RED)");
    }

    // El parser puro: la forma de `deps.json` de apkc-deps y la validación estrecha del núcleo
    // WISP son dos cosas distintas; un clasificador o un BOM no se recortan en silencio.
    const coordValida = coordMod.parsearCoordenada("com.google.code.gson:gson:2.10.1");
    if (!coordValida.ok || coordValida.coord !== "com.google.code.gson:gson:2.10.1" ||
        !coordValida.wisp.ok) {
      mal("el parser rechaza una coordenada simple o la declara mala para WISP: " +
        JSON.stringify(coordValida));
    }
    const rangoFijado = coordMod.parsearCoordenada("com.example:prueba:[1.2.3]");
    if (!rangoFijado.ok || rangoFijado.coord !== "com.example:prueba:1.2.3" ||
        !/fijado/.test(rangoFijado.avisos.join(" "))) {
      mal("un rango [x] no se colapsa a x como en apkc-deps: " + JSON.stringify(rangoFijado));
    }
    const rangoIguales = coordMod.parsearCoordenada("com.example:prueba:[1.2.3,1.2.3]");
    if (!rangoIguales.ok || rangoIguales.version !== "1.2.3") {
      mal("un rango [x,x] no se colapsa a x: " + JSON.stringify(rangoIguales));
    }
    const conClasificador = coordMod.parsearCoordenada("com.example:prueba:1.0:sources");
    if (!conClasificador.ok || conClasificador.clasificador !== "sources" ||
        conClasificador.wisp.ok || !/no se recorta/.test(conClasificador.wisp.motivo)) {
      mal("el clasificador no se conserva para el índice o se recorta para WISP: " +
        JSON.stringify(conClasificador));
    }
    const conBom = coordMod.parsearCoordenada("com.example:prueba");
    if (conBom.ok || !/BOM/.test(String(conBom.error))) {
      mal("dos tramos se aceptan sin BOM o el motivo no lo explica: " + JSON.stringify(conBom));
    }
    const conBomPermitido = coordMod.parsearCoordenada("com.example:prueba", { permitirBom: true });
    if (!conBomPermitido.ok || !/BOM/.test(conBomPermitido.avisos.join(" "))) {
      mal("con un BOM que fija la versión, dos tramos se rechazan: " + JSON.stringify(conBomPermitido));
    }
    const conBomUnicode = coordMod.parsearCoordenada("\ufeffcom.example:prueba:1.0");
    if (!conBomUnicode.ok || !/BOM Unicode/.test(conBomUnicode.avisos.join(" "))) {
      mal("un BOM Unicode no se explica: " + JSON.stringify(conBomUnicode));
    }
    for (const texto of ["", "com.example", "com.example:prueba:", "g:a:v:cls:otro",
      "g:a:(,1.0],[1.2,)", "../g:a:1.0", "g:a:1 0", "g:a:.."]) {
      if (coordMod.parsearCoordenada(texto).ok) mal("el parser acepta la coordenada inválida «" + texto + "»");
    }
    const multi = coordMod.parsearCoordenada("g:a:(,1.0],[1.2,)");
    if (!/multi-rango/.test(String(multi.error)) || !/declararlos sueltos/.test(String(multi.error))) {
      mal("el multi-rango no dice el mismo motivo que apkc-deps: " + multi.error);
    }
    const rangoAbierto = coordMod.parsearCoordenada("g:a:[1.0,)");
    if (!rangoAbierto.ok || !/maven-metadata/.test(rangoAbierto.avisos.join(" ")) ||
        rangoAbierto.wisp.ok) {
      mal("un rango de un tramo no se marca como no resoluble aquí: " + JSON.stringify(rangoAbierto));
    }

    // el workflow es quien descarga de Maven; el índice tiene que salir con hash y tamaño
    const workflow = path.join(__dirname, "..", ".github", "workflows", "deps-maven.yml");
    if (!fs.existsSync(path.join(__dirname, "..", ".github"))) {
      console.log("  (sin el .github del repo padre: la comprobación del workflow se omite)");
    } else if (!fs.existsSync(workflow)) {
      mal("falta .github/workflows/deps-maven.yml: sin él no hay índice que importar");
    } else {
      const yml = fs.readFileSync(workflow, "utf8");
      for (const pieza of ["workflow_dispatch", "deps-index.json", "sha256sum", "repo1.maven.org",
        "dl.google.com", "upload-artifact", "licencia"]) {
        if (!yml.includes(pieza)) mal("deps-maven.yml no menciona " + pieza);
      }
      if (/deps-proxy/.test(yml)) mal("deps-maven.yml habla de un proxy en tiempo de ejecución");
    }
  }

  // 13b. el módulo WISP es opcional y apagado: la puerta, el aviso, la lista de relays y el
  //      contrato con el núcleo. Aquí no se abre ningún socket: el núcleo no existe en esta
  //      compilación y `resolverPorWisp` tiene que decirlo, no intentarlo.
  {
    // la lista versionada: cuatro relays medidos el 2026-11-23, con auditoría parcial del 2026-11-30
    const crudoRelays = JSON.parse(fs.readFileSync(path.join(__dirname, "wisp-relays.json"), "utf8"));
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(crudoRelays.generated))) {
      mal("wisp-relays.json no lleva la fecha de la medición");
    }
    if (!/terceros/i.test(String(crudoRelays.note)) || !/auditad/i.test(String(crudoRelays.note))) {
      mal("wisp-relays.json no avisa de que los relays son de terceros y no están auditados");
    }
    if (!crudoRelays.bufferPackets || crudoRelays.bufferPackets.medidoPorRelay !== false) {
      mal("wisp-relays.json no declara que bufferPackets no se midió por relay");
    }
    const rango = crudoRelays.bufferPackets && crudoRelays.bufferPackets.rangoObservado;
    if (!Array.isArray(rango) || rango[0] !== 128 || rango[1] !== 2147483647) {
      mal("wisp-relays.json no registra el rango observado de bufferPackets (128..2147483647)");
    }
    const verificado = wispMod.leerRelays(crudoRelays);
    if (verificado.relays.length !== 4) {
      mal("wisp-relays.json debería traer los 4 relays medidos: " + verificado.relays.length);
    }
    const latencias = {
      "wss://wisp.mercurywork.shop/wisp/": 400, "wss://terbiumon.top/wisp/": 430,
      "wss://anura.pro/wisp/": 447, "wss://lichology.com/wisp/": 509,
    };
    for (const relay of verificado.relays) {
      if (latencias[relay.url] !== relay.latencyMs) {
        mal("la latencia de " + relay.url + " no es la medida: " + relay.latencyMs);
      }
      if (!relay.url.endsWith("/") || relay.protocol !== "v1" || relay.verified !== true ||
          relay.bufferPackets !== null) {
        mal("relay mal descrito en wisp-relays.json: " + JSON.stringify(relay));
      }
    }

    // el validador no arregla nada: sin handshake, sin latencia, sin barra final o con v2, fuera
    for (const roto of [
      { ...verificado.relays[0], url: "wss://wisp.mercurywork.shop/wisp" },
      { ...verificado.relays[0], verified: false },
      { ...verificado.relays[0], latencyMs: null },
      { ...verificado.relays[0], protocol: "v2" },
      { ...verificado.relays[0], bufferPackets: 0 },
    ]) {
      if (!wispMod.validarRelay(roto)) mal("validarRelay acepta un relay roto: " + JSON.stringify(roto).slice(0, 120));
    }
    for (const malo of ["wss://x/wisp", "http://x/wisp/", "wss:// /wisp/", "", "x"]) {
      if (!wispMod.urlRelayValida(malo)) mal("urlRelayValida acepta una URL rota: " + JSON.stringify(malo));
    }
    if (wispMod.urlRelayValida("wss://wisp.local/wisp/") !== "" ||
        wispMod.urlRelayValida("ws://127.0.0.1:8080/") !== "") {
      mal("urlRelayValida rechaza un relay que la spec v1.2 admite");
    }
    // la forma de Go rechaza query/fragmento, credenciales y ws:// ajeno antes de abrir el socket
    for (const [rota, motivo] of [
      ["wss://evil@wisp.mercurywork.shop/wisp/", "la URL del relay no admite credenciales de usuario; recibido "],
      ["wss://wisp.mercurywork.shop/wisp/?x=/", "la URL del relay no admite «#» ni «?»; recibido "],
      ["ws://ejemplo/wisp/", "el relay debe usar wss:// (o ws:// en localhost); recibido "],
    ]) {
      const obtenido = wispMod.urlRelayValida(rota);
      if (obtenido !== motivo + JSON.stringify(rota)) {
        mal("urlRelayValida no rechaza " + rota + " con el mensaje de la forma de Go: " + JSON.stringify(obtenido));
      }
    }
    let relaysRepetidos = "";
    try { wispMod.leerRelays({ version: 1, relays: [verificado.relays[0], verificado.relays[0]] }); }
    catch (e) { relaysRepetidos = String(e && e.message ? e.message : e); }
    if (!/repite/.test(relaysRepetidos)) mal("wisp-relays.json acepta dos veces el mismo relay");

    // la elección: por defecto no se guarda nada; «recordar» es lo único que escribe
    const almacen = {
      datos: new Map(),
      getItem(k) { return this.datos.has(k) ? this.datos.get(k) : null; },
      setItem(k, v) { this.datos.set(k, v); },
      removeItem(k) { this.datos.delete(k); },
    };
    const eleccion = wispMod.crearEleccion({ almacen });
    if (eleccion.decidido() || eleccion.activo() || eleccion.guardada() !== "") {
      mal("el módulo WISP arranca decidido o activo sin preguntar");
    }
    if (!/sin decisión/.test(eleccion.estado.origen)) mal("el estado inicial del módulo no es «sin decisión»");
    eleccion.decidir(true, { recordar: false });
    if (!eleccion.activo() || almacen.datos.size !== 0) {
      mal("«activar para esta sesión» escribe en localStorage: " + JSON.stringify([...almacen.datos]));
    }
    if (wispMod.crearEleccion({ almacen }).decidido()) {
      mal("una elección sin recordar se lee como si estuviera guardada");
    }
    eleccion.decidir(true, { recordar: true });
    if (almacen.datos.get(wispMod.CLAVE_ELECCION) !== "activo") {
      mal("«recordar elección» no guarda el módulo activo");
    }
    const recordada = wispMod.crearEleccion({ almacen });
    if (!recordada.decidido() || !recordada.activo() || !/recordada/.test(recordada.estado.origen)) {
      mal("una elección recordada no se recupera al arrancar");
    }
    recordada.decidir(false, { recordar: true });
    if (almacen.datos.get(wispMod.CLAVE_ELECCION) !== "inactivo") {
      mal("«recordar» no guarda también la decisión de no usar el módulo");
    }
    recordada.desactivar();
    if (almacen.datos.size !== 0 || recordada.decidido() !== true) {
      mal("«Desactivar» no borra la elección recordada y la deja decidida en la sesión");
    }

    // F3: dos avisos, dos claves y ninguna herencia entre niveles. La clave general se siembra
    // aquí solo como setup: `decidirGeneral` exige el testigo privado del diálogo, así que la
    // aceptación de verdad se conduce más abajo pulsando #wisp-general-activar.
    const dosNiveles = wispMod.crearEleccion({ almacen });
    dosNiveles.decidir(true, { recordar: true });
    if (dosNiveles.decididoGeneral() || dosNiveles.activoGeneral()) {
      mal("aceptar Maven hereda el consentimiento general");
    }
    almacen.setItem(wispMod.CLAVE_ELECCION_GENERAL, "activo");
    const dosClaves = wispMod.crearEleccion({ almacen });
    if (!dosClaves.activo() || !dosClaves.activoGeneral()) {
      mal("la clave general sembrada no se lee o se heredó del permiso Maven");
    }
    if (almacen.datos.get(wispMod.CLAVE_ELECCION) !== "activo" ||
        almacen.datos.get(wispMod.CLAVE_ELECCION_GENERAL) !== "activo") {
      mal("los dos consentimientos no se guardan en claves distintas");
    }
    if (!wispMod.crearEleccion({ almacen }).activoGeneral()) {
      mal("el consentimiento general recordado no se recupera al arrancar");
    }
    const sinHerencia = wispMod.crearEleccion({ almacen });
    if (!sinHerencia.activo() || !sinHerencia.activoGeneral() || almacen.datos.size !== 2) {
      mal("la elección general sembrada tocó Maven o escribió de más en localStorage");
    }
    sinHerencia.desactivar();
    if (almacen.datos.size !== 0 || sinHerencia.decidido() !== true ||
        sinHerencia.decididoGeneral() !== true || sinHerencia.activoGeneral()) {
      mal("«Desactivar» no borra las dos claves ni deja ambos niveles decididos y apagados");
    }
    almacen.datos.clear();
    const sinRecordarGeneral = wispMod.crearEleccion({ almacen });
    if (sinRecordarGeneral.decididoGeneral() || sinRecordarGeneral.activoGeneral() ||
        almacen.datos.size !== 0) {
      mal("sin el diálogo no hay consentimiento general ni escritura en localStorage");
    }

    // Escalada cerrada: la única forma de fijar el nivel general es el diálogo. Una llamada
    // directa lanza, no escribe la clave y no deja superficie pública en el panel.
    let escaladaDirecta = "";
    try { sinRecordarGeneral.decidirGeneral(true, { recordar: true }); }
    catch (e) { escaladaDirecta = String(e && e.message ? e.message : e); }
    if (!/sin escalada de permiso/.test(escaladaDirecta) ||
        almacen.datos.has(wispMod.CLAVE_ELECCION_GENERAL)) {
      mal("una escalada directa fijó el consentimiento general: " + escaladaDirecta);
    }

    // el contrato con el núcleo: sin él no se abre nada; con él se le pasan relay, coordenada y
    // destino de OPFS, sin que esta página hable WISP
    const hospedadorFalso = { escribir: async () => ({ tipo: "escrito" }), leer: async () => null };
    if (wispMod.nucleoDisponible()) mal("nucleoDisponible ve un núcleo que esta compilación no tiene");
    let sinNucleo = "";
    try {
      await wispMod.resolverPorWisp({
        relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0", hospedador: hospedadorFalso,
      });
    } catch (e) { sinNucleo = String(e && e.message ? e.message : e); }
    if (!/núcleo WISP no disponible en esta compilación/.test(sinNucleo)) {
      mal("sin núcleo, resolverPorWisp no dice qué falta: " + sinNucleo);
    }
    const visto = {};
    const bytesBuenos = new Uint8Array([1, 2, 3]);
    const hashBueno = await depsMod.sha256Hex(bytesBuenos);
    const globalConNucleo = {
      apkcWisp: {
        version: "apkc-wisp/1",
        obtener: async (peticion) => {
          Object.assign(visto, peticion);
          return { bytes: bytesBuenos, sha256: hashBueno, ruta: peticion.destino + "prueba-1.0.jar" };
        },
      },
      // con bundle oficial por defecto, el núcleo simulado acepta CAs antes de `obtener`
      apkcWispCargarCAs: async () => ({ ok: true }),
    };
    const conNucleo = await wispMod.resolverPorWisp({
      relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
      hospedador: hospedadorFalso, global: globalConNucleo,
    });
    if (!conNucleo || conNucleo.bytes.length !== 3 ||
        visto.relay !== "wss://wisp.local/wisp/" || visto.coordenada !== "com.example:prueba:1.0" ||
        visto.destino !== "/deps/com/example/prueba/1.0/") {
      mal("el contrato del núcleo no recibe relay, coordenada y destino: " + JSON.stringify(visto));
    }

    // La página pinta la respuesta sin mirarla, así que cada campo se contrasta antes de devolverla.
    // Un núcleo falso se cierra con su mensaje literal y no entrega respuesta.
    const nucleoQueDevuelve = (respuesta) => ({
      apkcWisp: { version: "apkc-wisp/1", obtener: async () => respuesta },
      apkcWispCargarCAs: async () => ({ ok: true }),
    });
    const rechaza = async (hacer, mensaje, etiqueta) => {
      let devuelto = null;
      let vistoError = "";
      try { devuelto = await hacer(); }
      catch (e) { vistoError = String(e && e.message ? e.message : e); }
      if (devuelto !== null || vistoError !== mensaje) {
        mal(etiqueta + ": esperado " + JSON.stringify(mensaje) + ", devuelto " +
          JSON.stringify(devuelto) + ", error " + JSON.stringify(vistoError));
      }
    };
    const resolverCon = (respuesta) => () => wispMod.resolverPorWisp({
      relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
      hospedador: hospedadorFalso, global: nucleoQueDevuelve(respuesta),
    });
    await rechaza(resolverCon({ bytes: 1 }),
      "el núcleo WISP no devolvió los bytes como Uint8Array", "{bytes:1} sin sha256");
    const hashMalo = "0".repeat(64);
    await rechaza(resolverCon({
      bytes: bytesBuenos, sha256: hashMalo, ruta: "/deps/com.example/prueba/1.0/prueba.jar",
    }), "el sha256 del núcleo WISP no coincide con los bytes: declarado " + hashMalo + ", real " + hashBueno,
    "hash erróneo");
    await rechaza(resolverCon({
      bytes: bytesBuenos, sha256: hashBueno, ruta: "../../x",
    }), "la ruta del núcleo WISP no empieza por /deps/: ../../x", "ruta fuera de /deps/");
    await rechaza(resolverCon({
      bytes: bytesBuenos, sha256: hashBueno, ruta: "/deps/../../x",
    }), "la ruta del núcleo WISP lleva «..», «\\», «?» o «#»: /deps/../../x", "ruta con «..»");
    // El tope se falsifica con el parámetro del helper: no hace falta asignar 64 MiB para probarlo.
    // El destino también es obligatorio en la llamada directa, aunque aquí el tope salta primero.
    await rechaza(() => wispMod.validarRespuestaNucleo({
      bytes: bytesBuenos, sha256: hashBueno, ruta: "/deps/com.example/prueba/1.0/prueba.jar",
    }, 2, "/deps/com.example/prueba/1.0/"),
    "el núcleo WISP devolvió 3 bytes, por encima del tope de 2 bytes", "bytes sobre el tope");

    let relaySinBarra = "";
    try {
      await wispMod.resolverPorWisp({
        relay: "wss://wisp.local/wisp", coordenada: "com.example:prueba:1.0",
        hospedador: hospedadorFalso, global: globalConNucleo,
      });
    } catch (e) { relaySinBarra = String(e && e.message ? e.message : e); }
    if (!/acabar en «\/»/.test(relaySinBarra)) mal("el relay sin barra final no se rechaza: " + relaySinBarra);
    for (const [coord, destino] of [
      ["com.example:prueba:1.0", "/deps/com/example/prueba/1.0/"],
      ["com.google.code.gson:gson:2.10.1", "/deps/com/google/code/gson/gson/2.10.1/"],
      ["gson:gson:2.10.1", "/deps/gson/gson/2.10.1/"],
    ]) {
      const vistoDestino = wispMod.destinoDeCoordenada(coord);
      if (vistoDestino !== destino) {
        mal("destinoDeCoordenada trocea mal " + JSON.stringify(coord) + ": " + JSON.stringify(vistoDestino));
      }
    }
    for (const mala of ["com.example:", "com.example:prueba", "../x:y:1.0", "a:b:1.0:extra", "com.:prueba:1.0"]) {
      let fallo = "";
      try { wispMod.destinoDeCoordenada(mala); } catch (e) { fallo = String(e && e.message ? e.message : e); }
      if (!fallo) mal("destinoDeCoordenada acepta una coordenada rota: " + JSON.stringify(mala));
    }

    // el contrato de CAs: el bundle oficial va en el propio origen y un PEM local es override;
    // los dos se validan como `CargarCAsPEM` y se pasan al núcleo como `{pem, huella}`. La clave
    // es texto: no hay ningún binario versionado.
    const derCA = "MIIDAjCCAeqgAwIBAgIUcfLu8HtBeK0Pc4ZtX36u3FU77OswDQYJKoZIhvcNAQEL" +
      "BQAwITEfMB0GA1UEAwwWYXBrYy1zdHVkaW8gcHJ1ZWJhIENBczAeFw0yNjExMjQw" +
      "NDE2MzZaFw0zNjExMjEwNDE2MzZaMCExHzAdBgNVBAMMFmFwa2Mtc3R1ZGlvIHBy" +
      "dWViYSBDQXMwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQCfNXjQA/mO" +
      "w6KFf77v0K4iszPUBH2P9x3GvgaThIx5Hk8j0Mc1URGaYFKPdAC6mIitGt+EB2MF" +
      "BfvIbBje564rZflcjKPzY0OMbfb4Kf3naZuNXehSFhoDCL49O5j8AmMkDnXVMe2M" +
      "Ns6W9kmAJRSQtD6z2tYHm5p4KDrSvDyapPmNT+5+4lVa/IZUUnBh1OUZtO6IVyjF" +
      "E9lXv4NZ2ToFgqzx0eMdwXNv/h6vjGjJ3mXM0vt1CyHB4OQxKt63bO6pDeou3HF2" +
      "B9WGbiSrhDacGzm5qGRSuswYSkJJ2Ed9xXH4CpdaNaxE+xpK4dPgy+IwoT3kHBpE" +
      "NWq1TcBmLSWLAgMBAAGjMjAwMB0GA1UdDgQWBBRIgcsCpoXOy9Z1uGO79MVtLAOn" +
      "pjAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQBizkZ9Glrqeuze" +
      "YyKe2ekq6SnTuqrTPuSre0+jWBTXsukdyZ1oW4K4IGFD30fb81PDsV1aMADUHtwO" +
      "Go1a3x3l/EypLdJtRkNt/hpyvdjjp0RJTc6p3pOxBMrDAQVKhtSn7cVU5xjhnbZb" +
      "FD48IEf8WgnXYs39VoDb5paybSnwUSGDUR+FvEcj4qpsaYoNunXSjBMR76TgRTyU" +
      "T+fMAgzuxdtiCNoSX7zj9rQLa/QhPpbDL0ivZRA6pas5NnRjgrwBMVLBXj7k4YOE" +
      "kGeizPtoymklUU1ak9Ag8Xyc2eGxT9VeztyRh7Y+RCNFA3HwdbkfPBFBW7O21tO5" +
      "11dIxSEU";
    const armarPEM = (b64) => "-----BEGIN CERTIFICATE-----\n" +
      String(b64).match(/.{1,64}/g).join("\n") + "\n-----END CERTIFICATE-----\n";
    const pemCA = armarPEM(derCA);
    const bytesCA = new TextEncoder().encode(pemCA);
    // el PEM de prueba es un certificado autocertificado de verdad: node lo parsea
    const certCA = new X509Certificate(pemCA);
    if (!/apkc-studio/.test(certCA.subject)) {
      mal("el PEM de prueba no es el certificado autocertificado: " + certCA.subject);
    }
    const problemaPEM = wispMod.validarCAsPEM(pemCA);
    if (problemaPEM) mal("validarCAsPEM rechaza un bundle válido: " + problemaPEM);
    for (const basura of ["", "no es pem", "-----BEGIN CERTIFICATE-----\nAAAA\n",
      "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n",
      pemCA + "basura", "----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"]) {
      if (!wispMod.validarCAsPEM(basura)) {
        mal("validarCAsPEM acepta basura: " + JSON.stringify(basura).slice(0, 90));
      }
    }
    if (wispMod.nombreCASValido("ca.pem") || wispMod.nombreCASValido("CA.CRT")) {
      mal("nombreCASValido rechaza un .pem/.crt local");
    }
    for (const nombre of ["https://relay.example/ca.pem", "ca.pfx", "certificados/ca.pem", ""]) {
      if (!wispMod.nombreCASValido(nombre)) {
        mal("nombreCASValido acepta un fichero que no es un .pem/.crt local: " + JSON.stringify(nombre));
      }
    }

    const preparado = await wispMod.prepararCAS({ nombre: "ca.pem", bytes: bytesCA });
    const huellaCA = await depsMod.sha256Hex(bytesCA);
    if (preparado.pem !== pemCA || preparado.bytes !== bytesCA.length || preparado.huella !== huellaCA) {
      mal("prepararCAS no devuelve el PEM y su huella sha256: " + JSON.stringify(preparado).slice(0, 160));
    }
    const fijado = await wispMod.prepararCAS({
      nombre: "ca.pem", bytes: bytesCA, huellaEsperada: huellaCA.toUpperCase().replace(/(..)/g, "$1:").slice(0, -1),
    });
    if (fijado.huella !== huellaCA) mal("prepararCAS no acepta la huella esperada en mayúscula y con «:»");
    let huellaMala = "";
    try {
      await wispMod.prepararCAS({ nombre: "ca.pem", bytes: bytesCA, huellaEsperada: "00".repeat(32) });
    } catch (e) { huellaMala = String(e && e.message ? e.message : e); }
    if (!/no coincide/.test(huellaMala)) mal("prepararCAS acepta un bundle con la huella equivocada: " + huellaMala);

    // el bundle oficial incrustado: huella exacta, 118 bloques y preparación con esa huella fija
    if (!/^[0-9a-f]{64}$/.test(CAS_WISP_SHA256)) {
      mal("CAS_WISP_SHA256 no es un sha256 hexadecimal de 64 dígitos: " + CAS_WISP_SHA256);
    }
    const bytesOficiales = new TextEncoder().encode(CAS_WISP_PEM);
    const huellaOficialCalculada = await depsMod.sha256Hex(bytesOficiales);
    if (bytesOficiales.length !== 178255 || huellaOficialCalculada !== CAS_WISP_SHA256) {
      mal("el bundle oficial no es el medido en §349: " + bytesOficiales.length + " bytes, sha256 " +
        huellaOficialCalculada);
    }
    if (wispMod.validarCAsPEM(CAS_WISP_PEM) ||
        (CAS_WISP_PEM.match(/-----BEGIN CERTIFICATE-----/g) || []).length !== 118) {
      mal("el bundle oficial no trae 118 bloques CERTIFICATE válidos");
    }
    const preparadoOficial = await wispMod.prepararCASOficial();
    if (preparadoOficial.pem !== CAS_WISP_PEM || preparadoOficial.huella !== CAS_WISP_SHA256 ||
        preparadoOficial.nombre !== "cas-wisp.pem") {
      mal("prepararCASOficial no devuelve el bundle con su huella fija: " +
        JSON.stringify(preparadoOficial).slice(0, 160));
    }
    // falsación: cambiar un byte del PEM contradice la huella fija y se rechaza antes del núcleo
    const pemOficialFalsificado = CAS_WISP_PEM.replace("MIICCTCC", "MIICCTCD");
    let oficialFalsificado = "";
    try {
      await wispMod.prepararCAS({
        nombre: "cas-wisp.pem", bytes: new TextEncoder().encode(pemOficialFalsificado),
        huellaEsperada: CAS_WISP_SHA256,
      });
    } catch (e) { oficialFalsificado = String(e && e.message ? e.message : e); }
    if (!/no coincide/.test(oficialFalsificado)) {
      mal("el bundle oficial falsificado no se rechaza por huella: " + oficialFalsificado);
    }

    let casGrande = "";
    try {
      await wispMod.prepararCAS({ nombre: "ca.pem", bytes: new Uint8Array(256 * 1024 + 1).fill(10) });
    } catch (e) { casGrande = String(e && e.message ? e.message : e); }
    if (!/256 KiB/.test(casGrande)) mal("prepararCAS no acota el bundle a 256 KiB: " + casGrande);
    let casBasura = "";
    try {
      await wispMod.prepararCAS({ nombre: "ca.pem", bytes: new TextEncoder().encode("basura") });
    } catch (e) { casBasura = String(e && e.message ? e.message : e); }
    if (!/CERTIFICATE/.test(casBasura)) mal("prepararCAS acepta un fichero que no es PEM: " + casBasura);
    let casUrl = "";
    try {
      await wispMod.prepararCAS({ nombre: "https://relay.example/ca.pem", bytes: bytesCA });
    } catch (e) { casUrl = String(e && e.message ? e.message : e); }
    if (!/no de una URL/.test(casUrl)) mal("prepararCAS acepta un nombre con URL: " + casUrl);

    // el puente: sin núcleo lo dice, con núcleo sin CAs lo dice, y con el puente recibe {pem, huella}
    let sinNucleoCA = "";
    try { await wispMod.cargarCAsEnNucleo({ pem: pemCA, huella: huellaCA, global: {} }); }
    catch (e) { sinNucleoCA = String(e && e.message ? e.message : e); }
    if (!/núcleo WISP no disponible en esta compilación/.test(sinNucleoCA)) {
      mal("sin núcleo, cargarCAsEnNucleo no dice qué falta: " + sinNucleoCA);
    }
    let sinPuente = "";
    try {
      await wispMod.cargarCAsEnNucleo({
        pem: pemCA, huella: huellaCA,
        global: { apkcWisp: { version: "apkc-wisp/1", obtener: async () => ({}) } },
      });
    } catch (e) { sinPuente = String(e && e.message ? e.message : e); }
    if (!/sin carga de CAs/.test(sinPuente)) {
      mal("un núcleo sin apkcWispCargarCAs no se rechaza con motivo: " + sinPuente);
    }
    let payloadCA = null;
    const globalCAS = {
      apkcWisp: { version: "apkc-wisp/1", obtener: async () => ({}) },
      apkcWispCargarCAs: async (peticion) => { payloadCA = peticion; return { ok: true }; },
    };
    await wispMod.cargarCAsEnNucleo({ pem: pemCA, huella: huellaCA, global: globalCAS });
    if (!payloadCA || payloadCA.pem !== pemCA || payloadCA.huella !== huellaCA ||
        Object.keys(payloadCA).sort().join(",") !== "huella,pem") {
      mal("apkcWispCargarCAs no recibe exactamente {pem, huella}: " + JSON.stringify(payloadCA).slice(0, 160));
    }
    // y Resolver carga las CAs antes de abrir el relay: el orden es contrato
    const ordenCA = [];
    const hashUnByte = await depsMod.sha256Hex(new Uint8Array([1]));
    const globalOrden = {
      apkcWisp: {
        version: "apkc-wisp/1",
        obtener: async () => {
          ordenCA.push("obtener");
          return { bytes: new Uint8Array([1]), sha256: hashUnByte,
            ruta: "/deps/com/example/prueba/1.0/prueba-1.0.jar" };
        },
      },
      apkcWispCargarCAs: async () => { ordenCA.push("cas"); return { ok: true }; },
    };
    await wispMod.resolverPorWisp({
      relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
      hospedador: hospedadorFalso, cas: preparado, global: globalOrden,
    });
    if (ordenCA.join(",") !== "cas,obtener") {
      mal("resolverPorWisp no carga las CAs antes de usar el relay: " + ordenCA.join(","));
    }

    // sin `File` local, el resolver prepara el bundle oficial y lo carga antes de `obtener`
    const ordenOficial = [];
    const payloadOficial = [];
    const globalOficial = {
      apkcWisp: {
        version: "apkc-wisp/1",
        obtener: async () => {
          ordenOficial.push("obtener");
          return { bytes: new Uint8Array([1]), sha256: hashUnByte,
            ruta: "/deps/com/example/prueba/1.0/prueba-1.0.jar" };
        },
      },
      apkcWispCargarCAs: async (peticion) => {
        ordenOficial.push("cas");
        payloadOficial.push(peticion);
        return { ok: true };
      },
    };
    await wispMod.resolverPorWisp({
      relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
      hospedador: hospedadorFalso, global: globalOficial,
    });
    if (ordenOficial.join(",") !== "cas,obtener") {
      mal("sin File, resolverPorWisp no carga el bundle oficial antes de obtener: " + ordenOficial.join(","));
    }
    if (!payloadOficial[0] || payloadOficial[0].pem !== CAS_WISP_PEM ||
        payloadOficial[0].huella !== CAS_WISP_SHA256 ||
        Object.keys(payloadOficial[0]).sort().join(",") !== "huella,pem") {
      mal("el núcleo no recibe {pem,huella} del bundle oficial: " +
        JSON.stringify(payloadOficial[0]).slice(0, 160));
    }
    // SIN_CAS: si el núcleo rechaza el bundle, avisa y no abre el relay
    let relayAbierto = false;
    let motivoOficial = "";
    const globalSinCAS = {
      apkcWisp: {
        version: "apkc-wisp/1",
        obtener: async () => { relayAbierto = true; return {}; },
      },
      apkcWispCargarCAs: async () => ({ ok: false, error: "bundle no fijado" }),
    };
    try {
      await wispMod.resolverPorWisp({
        relay: "wss://wisp.local/wisp/", coordenada: "com.example:prueba:1.0",
        hospedador: hospedadorFalso, global: globalSinCAS,
        alFalloCAS: (motivo) => { motivoOficial = motivo; },
      });
    } catch (e) { /* se espera: fallo cerrado */ }
    if (relayAbierto || !/rechazó el bundle de CAs/.test(motivoOficial)) {
      mal("SIN_CAS abre el relay o no explica el motivo en #wisp-cas-estado: " + motivoOficial);
    }

    // El BOM UTF-8 marca el fichero, no el PEM: la huella se calcula sobre el texto que se entrega
    // al núcleo, así que `sha256(pem) === huella` siempre. Falsificación que dejó la auditoría de
    // CAs: con la huella tomada del fichero crudo (70 bytes) y el PEM entregado (67), el núcleo
    // recibiría un par que no valida nada.
    const conBOM = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesCA]);
    const preparadoBOM = await wispMod.prepararCAS({ nombre: "ca.pem", bytes: conBOM });
    const huellaPEMEntregado = await depsMod.sha256Hex(new TextEncoder().encode(preparadoBOM.pem));
    const huellaFicheroCrudo = await depsMod.sha256Hex(conBOM);
    console.log("  BOM: bytes=" + conBOM.length + " pemBytes=" + preparadoBOM.bytes +
      " sha256(pem)=" + preparadoBOM.huella.slice(0, 12) +
      " sha256(fichero)=" + huellaFicheroCrudo.slice(0, 12));
    if (preparadoBOM.pem !== pemCA) {
      mal("el BOM (U+FEFF) llega al PEM que se entrega al núcleo");
    }
    if (preparadoBOM.bytes !== bytesCA.length) {
      mal("prepararCAS cuenta los bytes del fichero y no los del PEM entregado: " + preparadoBOM.bytes +
        " frente a " + bytesCA.length);
    }
    if (preparadoBOM.huella !== huellaPEMEntregado) {
      mal("sha256(pem) no es la huella del bundle: " + preparadoBOM.huella + " frente a " + huellaPEMEntregado);
    }
    if (huellaPEMEntregado === huellaFicheroCrudo) {
      mal("la falsificación por el fichero crudo no diverge: la prueba no prueba nada");
    }
    // y el núcleo recibe exactamente ese par, coherente
    let payloadBOM = null;
    const globalBOM = {
      apkcWisp: { version: "apkc-wisp/1", obtener: async () => ({}) },
      apkcWispCargarCAs: async (peticion) => { payloadBOM = peticion; return { ok: true }; },
    };
    await wispMod.cargarCAsEnNucleo({
      pem: preparadoBOM.pem, huella: preparadoBOM.huella, global: globalBOM,
    });
    if (!payloadBOM || payloadBOM.pem !== preparadoBOM.pem || payloadBOM.huella !== preparadoBOM.huella) {
      mal("apkcWispCargarCAs no recibe el par {pem, huella} del bundle con BOM: " +
        JSON.stringify(payloadBOM).slice(0, 160));
    }
    if (await depsMod.sha256Hex(new TextEncoder().encode(payloadBOM.pem)) !== payloadBOM.huella) {
      mal("el núcleo recibe una huella que no es el sha256 del PEM entregado");
    }
    // el puente corta el par incoherente: la huella del fichero crudo no vale con el PEM sin BOM
    let parIncoherente = "";
    try {
      await wispMod.cargarCAsEnNucleo({
        pem: preparadoBOM.pem, huella: huellaFicheroCrudo, global: globalBOM,
      });
    } catch (e) { parIncoherente = String(e && e.message ? e.message : e); }
    if (!/no es el sha256 del PEM/.test(parIncoherente)) {
      mal("cargarCAsEnNucleo acepta una huella que no es el sha256 del PEM: " + parIncoherente);
    }
    // el BOM no añade bytes fuera de bloque: un segundo BOM o basura detrás siguen rechazados
    for (const [etiqueta, bytesMalos] of [
      ["un BOM doble", new Uint8Array([0xef, 0xbb, 0xbf, ...conBOM])],
      ["un BOM con basura detrás", new Uint8Array([...conBOM, ...new TextEncoder().encode("basura")])],
    ]) {
      let rechazo = "";
      try { await wispMod.prepararCAS({ nombre: "ca.pem", bytes: bytesMalos }); }
      catch (e) { rechazo = String(e && e.message ? e.message : e); }
      if (!/fuera de un bloque|CERTIFICATE/.test(rechazo)) {
        mal("prepararCAS acepta " + etiqueta + ": " + rechazo);
      }
    }
    // la huella esperada se compara con la del PEM entregado, no con la del fichero
    const fijadoBOM = await wispMod.prepararCAS({
      nombre: "ca.pem", bytes: conBOM, huellaEsperada: huellaPEMEntregado,
    });
    if (fijadoBOM.huella !== preparadoBOM.huella) {
      mal("prepararCAS no acepta como esperada la huella del PEM entregado");
    }

    // el aviso dice las cuatro cosas que importan, y las dice el HTML que se pinta, no una copia
    const desdeAviso = html.indexOf('id="wisp-aviso"');
    const hastaAviso = desdeAviso < 0 ? -1 : html.indexOf("</dialog>", desdeAviso);
    const textoAviso = (desdeAviso >= 0 && hastaAviso > desdeAviso)
      ? html.slice(desdeAviso, hastaAviso).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
    if (!textoAviso) mal("index.html no tiene el diálogo #wisp-aviso");
    for (const frase of wispMod.AVISO) {
      if (!textoAviso.includes(frase.replace(/\s+/g, " ").trim())) {
        mal("el aviso de WISP no dice: «" + frase + "»");
      }
    }
    // F3: el aviso Maven ya no promete internet general; ese permiso tiene su propio aviso.
    if (/teléfono emulado|autoalojado|wss:\/\/wisp\.dolci-vita\.link\/wisp\//.test(textoAviso)) {
      mal("el aviso Maven sigue prometiendo internet general");
    }
    for (const parte of ["repo1.maven.org:443", "repo.maven.apache.org:443",
      "El acceso general a internet queda cerrado y necesita su propio aviso",
      "Rechazar deja Resolver leyendo deps-index.json del propio origen"]) {
      if (!textoAviso.includes(parte)) mal("el aviso Maven no dice «" + parte + "»");
    }
    const desdeGeneral = html.indexOf('id="wisp-general-aviso"');
    const hastaGeneral = desdeGeneral < 0 ? -1 : html.indexOf("</dialog>", desdeGeneral);
    const textoGeneral = (desdeGeneral >= 0 && hastaGeneral > desdeGeneral)
      ? html.slice(desdeGeneral, hastaGeneral).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
    if (!textoGeneral) mal("index.html no tiene el diálogo #wisp-general-aviso");
    for (const frase of wispMod.AVISO_GENERAL) {
      if (!textoGeneral.includes(frase.replace(/\s+/g, " ").trim())) {
        mal("el aviso general no dice: «" + frase + "»");
      }
    }
    // el sentido nuevo se dice explícitamente y el viejo no queda duplicado
    if (!/repo1\.maven\.org/.test(textoAviso)) mal("el aviso no nombra el host repo1.maven.org");
    if (/se lee de tu dispositivo|nunca del relay/.test(textoAviso)) {
      mal("el aviso conserva el sentido viejo de las CAs");
    }
    const desdeCasEstado = html.indexOf('id="wisp-cas-estado"');
    const textoCasEstado = desdeCasEstado < 0 ? ""
      : html.slice(desdeCasEstado, desdeCasEstado + 300).replace(/\s+/g, " ");
    if (!/CAs oficiales del sitio/.test(textoCasEstado)) {
      mal("#wisp-cas-estado no dice que las CAs oficiales vienen del sitio");
    }
    for (const id of ["wisp-aviso", "wisp-aviso-activar", "wisp-aviso-cancelar", "wisp-recordar",
      "wisp-general-aviso", "wisp-general-activar", "wisp-general-cancelar", "wisp-general-recordar",
      "wisp-general-estado", "wisp-estado", "wisp-activar", "wisp-desactivar", "wisp-selector",
      "wisp-relay", "wisp-url", "wisp-url-estado", "wisp-cas", "wisp-cas-huella", "wisp-cas-estado"]) {
      if (!ids.has(id)) mal("index.html no tiene el id del módulo WISP #" + id);
    }
    // el selector nace plegado: sin opt-in no hay nada que elegir
    const bloqueWisp = html.slice(html.indexOf('id="deps-wisp"'), desdeAviso);
    if (!/id="wisp-selector" hidden/.test(bloqueWisp)) {
      mal("el selector de relays no nace oculto en index.html");
    }
    // El relay propio está precargado en el campo, pero eso no enciende el módulo.
    if (!bloqueWisp.includes('id="wisp-url" value="wss://wisp.dolci-vita.link/wisp/"')) {
      mal("index.html no precarga el relay propio en #wisp-url");
    }
    const fuenteWisp = fs.readFileSync(path.join(__dirname, "wisp.js"), "utf8");
    const swFuente = fs.readFileSync(path.join(__dirname, "sw.js"), "utf8");
    for (const pieza of ['"./wisp.js"', '"./wisp-relays.json"']) {
      if (!swFuente.includes(pieza)) mal("sw.js no cachea " + pieza + " en el shell");
    }
    // y no se cuela un cliente en JS: el framing y el TLS son del núcleo
    if (/new WebSocket|createWebSocket|crypto\.subtle\.sign|subtle\.encrypt/i.test(fuenteWisp)) {
      mal("wisp.js abre un socket o hace criptografía: ese trabajo es del núcleo");
    }

    // el panel: sin opt-in Resolver sigue por el índice del propio origen; con opt-in y sin
    // núcleo, dice qué falta y no pide nada
    const anteriorDocumento = globalThis.document;
    const nodo = (extra) => Object.assign({
      textContent: "", value: "", hidden: false, disabled: false, children: [],
      classList: { toggle() {}, remove() {}, add() {} },
      addEventListener() {}, appendChild(hijo) { this.children.push(hijo); },
    }, extra || {});
    const porId = {};
    for (const id of ["deps-coordenada", "deps-coordenada-info", "deps-resolver", "deps-estado",
      "deps-resultado", "deps-nombre", "deps-bytes", "deps-hash", "deps-ruta", "deps-indice",
      "deps-licencia", "deps-fecha", "deps-origen", "deps-instalacion", "deps-ficheros",
      "deps-soltar", "deps-progreso", "deps-importar-estado", "deps-importado",
      "deps-importado-ficheros", "deps-importado-bytes", "deps-importado-destino",
      "deps-importado-descriptor", "deps-importado-origen", "deps-importado-instalacion"]) {
      porId[id] = nodo();
    }
    for (const id of ["wisp-estado", "wisp-activar", "wisp-desactivar", "wisp-selector",
      "wisp-relay", "wisp-url", "wisp-url-estado", "wisp-aviso", "wisp-recordar",
      "wisp-cas", "wisp-cas-huella", "wisp-cas-estado", "wisp-general-activar",
      "wisp-general-cancelar", "wisp-general-recordar", "wisp-general-estado"]) {
      porId[id] = nodo();
    }
    // el velo de carga vive en el shell, pero `conCarga` lo enciende desde el panel de deps
    porId["cargando"] = nodo();
    porId["cargando-texto"] = nodo();
    porId["wisp-aviso"].open = false;
    // El segundo diálogo se falsifica con `showModal` y con sus oyentes capturados: así la prueba
    // puede cerrarlo por «Cancelar» exactamente como lo cerraría un clic en la página.
    const escuchasGenerales = {};
    porId["wisp-general-aviso"] = nodo({
      open: false,
      showModal() { this.open = true; },
      close() { this.open = false; },
      addEventListener(nombre, fn) { escuchasGenerales[nombre] = fn; },
    });
    // Los botones del aviso también se falsifican: aceptar y rechazar son clics reales sobre el
    // diálogo, no una llamada a una API que permita saltárselo.
    const escuchasBotonesGenerales = {};
    porId["wisp-general-activar"] = nodo({
      addEventListener(nombre, fn) { escuchasBotonesGenerales.activar = fn; },
    });
    porId["wisp-general-cancelar"] = nodo({
      addEventListener(nombre, fn) { escuchasBotonesGenerales.cancelar = fn; },
    });
    porId["wisp-relay"].appendChild = function (hijo) { this.children.push(hijo); };
    globalThis.document = {
      getElementById: (id) => porId[id] || null,
      createElement: () => nodo(),
      addEventListener() {}, dispatchEvent() { return true; },
    };
    try {
      // (a) el selector no se ve con el módulo apagado, y se ve al decidirlo sin recordar
      const panelWisp = wispMod.crearPanelWisp({
        hospedador: hospedadorFalso, almacen: null,
        fetchImpl: async () => ({
          ok: true, status: 200, headers: { get: () => "application/json" },
          text: async () => JSON.stringify(crudoRelays),
        }),
      });
      if (!porId["wisp-selector"].hidden) mal("el selector de relays se pinta con el módulo apagado");
      const decision = await panelWisp.asegurarDecision();
      if (decision !== false || porId["wisp-selector"].hidden !== true) {
        mal("sin diálogo en el documento, «asegurarDecision» no cae al modo seguro (apagado)");
      }
      // (a1) campo precargado y módulo apagado: relayActual falla cerrado. La garantía vive en
      // relayActual, no en que el llamador haya pasado antes por asegurarDecision().
      porId["wisp-url"].value = "wss://wisp.dolci-vita.link/wisp/";
      let relayApagado = "";
      try { relayApagado = panelWisp.relayActual(); }
      catch (e) { relayApagado = String(e && e.message ? e.message : e); }
      if (!/módulo WISP desactivado/.test(relayApagado)) {
        mal("relayActual devolvió el relay precargado con el módulo apagado: " + relayApagado);
      }
      panelWisp.decidir(true);
      await new Promise((r) => setTimeout(r, 0));
      if (porId["wisp-selector"].hidden) mal("al activar el módulo no aparece el selector de relays");
      if (panelWisp.relayActual() !== "wss://wisp.dolci-vita.link/wisp/") {
        mal("con el módulo activo, relayActual no devuelve la URL precargada");
      }

      // F3: Maven aceptado no hereda el permiso general; la URL general no sale del selector.
      if (panelWisp.decididoGeneral() || panelWisp.activoGeneral()) {
        mal("el panel hereda el consentimiento general del permiso Maven");
      }
      let relayGeneralCerrado = "";
      try { relayGeneralCerrado = panelWisp.relayActual("general"); }
      catch (e) { relayGeneralCerrado = String(e && e.message ? e.message : e); }
      if (!/acceso general a internet desactivado/.test(relayGeneralCerrado)) {
        mal("relayActual(\"general\") entregó una URL sin consentimiento: " + relayGeneralCerrado);
      }
      if (!/cerrado/.test(String(porId["wisp-general-estado"].textContent))) {
        mal("#wisp-general-estado no dice que el acceso general está cerrado");
      }
      // Cero sockets falsificados: abrir y rechazar el aviso general no conecta al relay.
      const socketOriginal = globalThis.WebSocket;
      let socketsGenerales = 0;
      globalThis.WebSocket = class {
        constructor(url) { socketsGenerales++; throw new Error("socket inesperado: " + url); }
      };
      try {
        const promesaGeneral = panelWisp.asegurarDecision("general");
        if (porId["wisp-general-aviso"].open !== true) {
          mal("asegurarDecision(\"general\") no abrió #wisp-general-aviso");
        }
        escuchasGenerales.cancel({ preventDefault() {} });
        if (await promesaGeneral !== false) mal("rechazar el aviso general no devolvió false");
        if (panelWisp.decididoGeneral() !== true || panelWisp.activoGeneral() !== false) {
          mal("rechazar el aviso general no quedó registrado como decisión cerrada");
        }
        let generalTrasRechazo = "";
        try { generalTrasRechazo = panelWisp.relayActual("general"); }
        catch (e) { generalTrasRechazo = String(e && e.message ? e.message : e); }
        if (!/acceso general a internet desactivado/.test(generalTrasRechazo)) {
          mal("el relay general sigue disponible tras rechazar el aviso: " + generalTrasRechazo);
        }
        // Escalada desde fuera del diálogo: ni la elección suelta ni el panel exponen una vía
        // para fijar la clave general, y ninguna de las dos abre un socket.
        let escaladaPanel = "";
        try { wispMod.crearEleccion({ almacen }).decidirGeneral(true, { recordar: true }); }
        catch (e) { escaladaPanel = String(e && e.message ? e.message : e); }
        if (!/sin escalada de permiso/.test(escaladaPanel) ||
            almacen.datos.has(wispMod.CLAVE_ELECCION_GENERAL)) {
          mal("la escalada directa fijó la clave general: " + escaladaPanel);
        }
        if (panelWisp.decidirGeneral !== undefined || panelWisp.eleccion !== undefined) {
          mal("el panel expone decidirGeneral o eleccion: hay escalada pública del permiso general");
        }
      } finally {
        globalThis.WebSocket = socketOriginal;
      }
      if (socketsGenerales !== 0) {
        mal("rechazar el aviso general abrió " + socketsGenerales + " socket(s)");
      }
      if (porId["wisp-general-aviso"].open !== false) mal("el aviso general no se cerró al rechazarlo");
      // Aceptar general pasa por el diálogo: se abre el aviso y se pulsa su botón, sin API
      // pública que fije la clave. Devuelve la URL fija y no cambia la decisión Maven.
      porId["wisp-general-recordar"].checked = false;
      const promesaAceptar = panelWisp.abrirAvisoGeneral();
      if (porId["wisp-general-aviso"].open !== true) {
        mal("abrir el aviso general no lo dejó abierto para aceptar");
      }
      escuchasBotonesGenerales.activar({ preventDefault() {} });
      if (await promesaAceptar !== true) mal("aceptar el aviso general no devolvió true");
      if (panelWisp.relayActual("general") !== wispMod.URL_RELAY_GENERAL) {
        mal("con general activo, relayActual(\"general\") no devuelve la URL canónica general");
      }
      if (!panelWisp.activo() || panelWisp.relayActual() !== "wss://wisp.dolci-vita.link/wisp/") {
        mal("aceptar el aviso general cambió el permiso Maven");
      }
      if (!/autorizado/.test(String(porId["wisp-general-estado"].textContent))) {
        mal("el estado general no dice que está autorizado tras aceptar el diálogo");
      }

      porId["wisp-url"].value = "";
      if (porId["wisp-relay"].children.length !== 4) {
        mal("el selector de relays no lista los 4 conocidos: " + porId["wisp-relay"].children.length);
      }
      if (!/400 ms/.test(String(porId["wisp-relay"].children[0].textContent))) {
        mal("el selector no muestra la latencia medida del primer relay");
      }

      // (a2) el fichero de CAs del dispositivo: válido se acepta con su huella, basura se rechaza
      const casPanel = await panelWisp.seleccionarCAS({ name: "ca.pem", bytes: bytesCA });
      if (!casPanel || !panelWisp.casActual() || panelWisp.casActual().huella !== huellaCA ||
          !/aceptadas/.test(String(porId["wisp-cas-estado"].textContent))) {
        mal("el panel no acepta un PEM local válido con su huella: " +
          String(porId["wisp-cas-estado"].textContent));
      }
      let casPanelBasura = "";
      try {
        await panelWisp.seleccionarCAS({ name: "ca.pem", bytes: new TextEncoder().encode("basura") });
      } catch (e) { casPanelBasura = String(e && e.message ? e.message : e); }
      if (!/CERTIFICATE/.test(casPanelBasura) || panelWisp.casActual() ||
          !/rechazadas/.test(String(porId["wisp-cas-estado"].textContent))) {
        mal("el panel no rechaza un fichero con basura y deja de tener CAs: " + casPanelBasura);
      }
      let casPanelUrl = "";
      try {
        await panelWisp.seleccionarCAS({ name: "https://relay.example/ca.pem", bytes: bytesCA });
      } catch (e) { casPanelUrl = String(e && e.message ? e.message : e); }
      if (!/no de una URL/.test(casPanelUrl) || panelWisp.casActual()) {
        mal("el panel acepta un .pem con nombre de URL: " + casPanelUrl);
      }

      // (b) sin opt-in, el panel de dependencias sigue pidiendo el índice del propio origen
      const llamadas = [];
      const fetchContador = async (url) => {
        llamadas.push(String(url));
        return { ok: false, status: 404, headers: { get: () => null }, text: async () => "" };
      };
      porId["deps-coordenada"].value = "com.example:prueba:1.0";
      const panelLocal = depsMod.crearPanelDeps({
        hospedador: hospedadorFalso,
        wisp: { asegurarDecision: async () => false, relayActual() { throw new Error("no se debe llamar"); } },
      });
      globalThis.fetchOriginal = globalThis.fetch;
      globalThis.fetch = fetchContador;
      try { await panelLocal.resolver(); } finally { globalThis.fetch = globalThis.fetchOriginal; }
      if (llamadas.length !== 1 || llamadas[0] !== "./deps-index.json") {
        mal("sin opt-in, Resolver no fue solo al índice del propio origen: " + JSON.stringify(llamadas));
      }
      if (!/no hay deps-index\.json/.test(String(porId["deps-estado"].textContent))) {
        mal("sin opt-in, Resolver no dice que falta el índice: " + porId["deps-estado"].textContent);
      }

      // (c) con opt-in y sin núcleo, Resolver no abre ningún relay y lo dice
      const llamadasWisp = [];
      const fetchWisp = async (url) => { llamadasWisp.push(String(url)); throw new Error("no hay red en esta compilación"); };
      const panelWispDeps = depsMod.crearPanelDeps({
        hospedador: hospedadorFalso,
        wisp: { asegurarDecision: async () => true, relayActual: () => "wss://wisp.local/wisp/" },
      });
      globalThis.fetchOriginal = globalThis.fetch;
      globalThis.fetch = fetchWisp;
      try { await panelWispDeps.resolver(); } finally { globalThis.fetch = globalThis.fetchOriginal; }
      if (llamadasWisp.length !== 0) {
        mal("con el módulo activo y sin núcleo se hizo una petición: " + JSON.stringify(llamadasWisp));
      }
      if (!/núcleo WISP no disponible en esta compilación/.test(String(porId["deps-estado"].textContent))) {
        mal("con el módulo activo y sin núcleo, el panel no dice qué falta: " + porId["deps-estado"].textContent);
      }
      if (!/^error/.test(String(porId["deps-estado"].textContent))) {
        mal("el fallo del núcleo no se pinta como error en el panel");
      }

      // (d) procedencia de la vía local: índice del propio origen y instalación en OPFS
      porId["deps-coordenada"].value = "com.example:prueba:1.0";
      const bytesDep = new Uint8Array([80, 75, 3, 4, 7]);
      const hashDep = await depsMod.sha256Hex(bytesDep);
      const indiceLocal = {
        version: 1, generado: "2026-11-22", artefactos: [{
          coordenada: "com.example:prueba:1.0", grupo: "com.example", artefacto: "prueba",
          version: "1.0", extension: "jar",
          fichero: "deps/com.example/prueba/1.0/prueba-1.0.jar",
          bytes: bytesDep.length, sha256: hashDep, licencia: "Apache-2.0", fecha: "2026-11-22",
        }],
      };
      const panelExito = depsMod.crearPanelDeps({ hospedador: hospedadorFalso, wisp: null });
      globalThis.fetchOriginal = globalThis.fetch;
      globalThis.fetch = async (url) => String(url).includes("deps-index.json")
        ? { ok: true, status: 200, headers: { get: () => "application/json" },
            text: async () => JSON.stringify(indiceLocal) }
        : { ok: true, status: 200, headers: { get: () => "application/octet-stream" },
            arrayBuffer: async () => bytesDep.buffer };
      try { await panelExito.resolver(); } finally { globalThis.fetch = globalThis.fetchOriginal; }
      if (!/^listo/.test(String(porId["deps-estado"].textContent)) ||
          porId["deps-origen"].textContent !== "índice local del propio origen" ||
          porId["deps-instalacion"].textContent !== "instalado en OPFS" ||
          porId["deps-licencia"].textContent !== "Apache-2.0" ||
          porId["deps-hash"].textContent !== hashDep) {
        mal("la ficha local no dice procedencia, licencia, hash e instalación: " +
          JSON.stringify({ estado: porId["deps-estado"].textContent,
            origen: porId["deps-origen"].textContent, instalacion: porId["deps-instalacion"].textContent,
            licencia: porId["deps-licencia"].textContent, hash: porId["deps-hash"].textContent }));
      }

      // (e) procedencia por relay: el núcleo (falso) escribe en OPFS y no hay petición de página
      const nucleoAnterior = globalThis.apkcWisp;
      const puenteAnterior = globalThis.apkcWispCargarCAs;
      globalThis.apkcWisp = {
        version: wispMod.CONTRATO_NUCLEO,
        obtener: async () => ({ bytes: bytesDep, sha256: hashDep,
          ruta: "/deps/com/example/prueba/1.0/prueba-1.0.jar" }),
        apkcWispCargarCAs: async () => ({ ok: true }),
      };
      globalThis.apkcWispCargarCAs = globalThis.apkcWisp.apkcWispCargarCAs;
      porId["deps-coordenada"].value = "com.example:prueba:1.0";
      const panelRelay = depsMod.crearPanelDeps({
        hospedador: hospedadorFalso,
        wisp: { asegurarDecision: async () => true, relayActual: () => "wss://wisp.local/wisp/" },
      });
      let peticionesRelay = 0;
      globalThis.fetchOriginal = globalThis.fetch;
      globalThis.fetch = async () => { peticionesRelay++; throw new Error("no se debe pedir nada"); };
      try { await panelRelay.resolver(); } finally {
        globalThis.fetch = globalThis.fetchOriginal;
        if (nucleoAnterior === undefined) delete globalThis.apkcWisp;
        else globalThis.apkcWisp = nucleoAnterior;
        if (puenteAnterior === undefined) delete globalThis.apkcWispCargarCAs;
        else globalThis.apkcWispCargarCAs = puenteAnterior;
      }
      if (peticionesRelay !== 0 || !/^listo/.test(String(porId["deps-estado"].textContent)) ||
          porId["deps-origen"].textContent !== "relay wisp.local (WISP)" ||
          porId["deps-instalacion"].textContent !== "escrito en OPFS por el núcleo WISP") {
        mal("la ficha del relay no dice procedencia o se pidió algo fuera del núcleo: " +
          JSON.stringify({ estado: porId["deps-estado"].textContent,
            origen: porId["deps-origen"].textContent,
            instalacion: porId["deps-instalacion"].textContent, peticionesRelay }));
      }

      // (e2) la descarga del módulo enciende el velo de `conCarga` mientras el núcleo responde y
      //      lo retira al terminar, también si falla. El núcleo tarda a propósito: el velo sale a
      //      los 120 ms, así que una resolución instantánea no lo llegaría a mostrar. La barra
      //      `#deps-progreso` es de la vía local y no debe cambiar con esta pantalla nueva.
      const velo = porId["cargando"];
      const textoVelo = porId["cargando-texto"];
      const barra = porId["deps-progreso"];
      const barraAntes = barra.hidden;
      velo.hidden = true;
      const nucleoPrevioCarga = globalThis.apkcWisp;
      const puentePrevioCarga = globalThis.apkcWispCargarCAs;
      let liberarNucleo;
      const esperaNucleo = new Promise((r) => { liberarNucleo = r; });
      globalThis.apkcWisp = {
        version: wispMod.CONTRATO_NUCLEO,
        obtener: async () => {
          await esperaNucleo;
          return { bytes: bytesDep, sha256: hashDep,
            ruta: "/deps/com/example/prueba/1.0/prueba-1.0.jar" };
        },
        apkcWispCargarCAs: async () => ({ ok: true }),
      };
      globalThis.apkcWispCargarCAs = globalThis.apkcWisp.apkcWispCargarCAs;
      porId["deps-coordenada"].value = "com.example:prueba:1.0";
      const panelConCarga = depsMod.crearPanelDeps({
        hospedador: hospedadorFalso,
        wisp: { asegurarDecision: async () => true, relayActual: () => "wss://wisp.local/wisp/" },
      });
      try {
        const descarga = panelConCarga.resolver();
        await new Promise((r) => setTimeout(r, 140));
        if (velo.hidden !== false || !/Descargando módulo/.test(String(textoVelo.textContent))) {
          mal("al descargar el módulo por WISP no se enciende el velo de carga: " +
            JSON.stringify({ hidden: velo.hidden, texto: textoVelo.textContent }));
        }
        if (barra.hidden !== barraAntes) {
          mal("el velo de descarga cambió la barra #deps-progreso de la vía local");
        }
        liberarNucleo();
        await descarga;
        if (velo.hidden !== true) mal("el velo de carga no se oculta cuando la descarga sale bien");
        if (barra.hidden !== barraAntes) {
          mal("el velo de descarga dejó cambiada la barra #deps-progreso al terminar");
        }
        // y en error: `conCarga` cierra con finally, así que el velo no se queda colgado
        globalThis.apkcWisp = {
          version: wispMod.CONTRATO_NUCLEO,
          obtener: async () => { await new Promise((r) => setTimeout(r, 140)); throw new Error("relay caído"); },
          apkcWispCargarCAs: async () => ({ ok: true }),
        };
        globalThis.apkcWispCargarCAs = globalThis.apkcWisp.apkcWispCargarCAs;
        porId["deps-coordenada"].value = "com.example:prueba:1.0";
        const panelQueFalla = depsMod.crearPanelDeps({
          hospedador: hospedadorFalso,
          wisp: { asegurarDecision: async () => true, relayActual: () => "wss://wisp.local/wisp/" },
        });
        await panelQueFalla.resolver();
        if (velo.hidden !== true) mal("el velo de carga no se oculta cuando falla la descarga");
        if (!/^error/.test(String(porId["deps-estado"].textContent))) {
          mal("el fallo del relay no se pinta como error en el panel");
        }
      } finally {
        liberarNucleo();
        if (nucleoPrevioCarga === undefined) delete globalThis.apkcWisp;
        else globalThis.apkcWisp = nucleoPrevioCarga;
        if (puentePrevioCarga === undefined) delete globalThis.apkcWispCargarCAs;
        else globalThis.apkcWispCargarCAs = puentePrevioCarga;
      }

      // (f) un clasificador no se recorta para que encaje en los tres tramos del núcleo
      porId["deps-coordenada"].value = "com.example:prueba:1.0:sources";
      const panelClasificador = depsMod.crearPanelDeps({
        hospedador: hospedadorFalso,
        wisp: { asegurarDecision: async () => true, relayActual: () => "wss://wisp.local/wisp/" },
      });
      try { await panelClasificador.resolver(); } catch (e) { mal("Resolver lanzó en vez de avisar: " + e); }
      if (!/no se recorta/.test(String(porId["deps-estado"].textContent)) ||
          !/no se recorta/.test(String(porId["deps-coordenada-info"].textContent))) {
        mal("un clasificador se recortó o no se explicó en la ficha: " +
          porId["deps-coordenada-info"].textContent);
      }
    } finally {
      globalThis.document = anteriorDocumento;
      if (globalThis.fetchOriginal) { globalThis.fetch = globalThis.fetchOriginal; delete globalThis.fetchOriginal; }
    }
  }

  // 13. F1, C1-C4 y F2: contratos del editor que no se pueden conducir sin DOM. Aquí se fija la
  //     decisión pura y el orden del fuente; la carrera real de pestañas y el panel
  //     `#ultimo-codigo` se conducen en `prueba-pestana.js`, que necesita chromium.
  {
    // F2: los ajustes se aplican sobre el buffer abierto, no sobre la copia de OPFS
    const manifiestoSucio = { ruta: "/proyecto/AndroidManifest.xml", texto: "<manifest/>", sucio: true };
    if (bufferDelManifiesto(manifiestoSucio, true, "<manifest a/>") !== "<manifest a/>") {
      mal("bufferDelManifiesto ignora el buffer del documento activo");
    }
    if (bufferDelManifiesto(manifiestoSucio, false, null) !== "<manifest/>") {
      mal("bufferDelManifiesto pierde el texto de una pestaña sucia inactiva");
    }
    if (bufferDelManifiesto({ texto: null, sucio: false }, false, null) !== null ||
        bufferDelManifiesto(null, false, null) !== null) {
      mal("bufferDelManifiesto no cae a OPFS cuando no hay buffer");
    }

    // C1: la frase del panel cuando el build ni siquiera empieza
    if (pestanaMod.mensajeNoCompile("falta el android.jar") !== "no compilé: falta el android.jar" ||
        pestanaMod.mensajeNoCompile("") !== "no compilé") {
      mal("mensajeNoCompile no dice «no compilé» con y sin motivo");
    }

    // F1/C1-C4: el orden del fuente es el contrato que las pruebas CDP no pueden fijar
    const entre = (inicio, fin) => {
      const i = pestana.indexOf(inicio);
      const j = i < 0 ? -1 : pestana.indexOf(fin, i + inicio.length);
      return i < 0 || j < 0 ? "" : pestana.slice(i, j);
    };
    const guardarFn = entre("async function guardar()", "async function guardarParaCompilar()");
    const guardaIdx = guardarFn.indexOf("if (cargandoDocumento)");
    const primerAwaitGuardar = guardarFn.indexOf("await");
    if (guardaIdx < 0 || (primerAwaitGuardar > 0 && guardaIdx > primerAwaitGuardar)) {
      mal("F1: guardar() no se bloquea antes de su primer await mientras una pestaña lee OPFS");
    }
    const activarFn = entre("async function activarDocumento(", "async function cerrarDocumento(");
    const marcaIdx = activarFn.indexOf("cargandoDocumento += 1");
    const primerAwaitActivar = activarFn.indexOf("await");
    if (marcaIdx < 0 || primerAwaitActivar < 0 || marcaIdx > primerAwaitActivar ||
        !/finally/.test(activarFn)) {
      mal("F1: activarDocumento no marca la carga antes de leer OPFS con try/finally");
    }
    const compilarFn = entre("async function compilarCon(", "async function previsualizarLoCompilado(");
    if (!/noCompile\(/.test(compilarFn) || !/build: tipo/.test(compilarFn)) {
      mal("C1/C3: compilarCon no dice «no compilé» o no recuerda el build para Ctrl+Enter");
    }
    const verificarFn = entre("async function verificarLoCompilado(", "// --- ajustes del proyecto");
    if (!/recordar: false/.test(verificarFn)) {
      mal("C2: el verify interno sigue pisando #ultimo-codigo");
    }
    const correrFn = entre("async function correr(argv", "// Go wasm no se puede matar");
    if (!/ULTIMO\.argv = redactarArgv\(argv\)/.test(correrFn) || /ULTIMO\.argv = argv/.test(correrFn)) {
      mal("C4: correr guarda el argv con la contraseña en ULTIMO.argv");
    }
    const ejecutarFn = entre("async function ejecutarUltimo(", "// La línea que se pinta");
    if (!/ULTIMO\.build/.test(ejecutarFn) || !/compilarDebug\(\)/.test(ejecutarFn)) {
      mal("C3: Ctrl+Enter no repite un build por el camino que guarda los sucios");
    }

    // F5: el tecleo durante la ventana de carga se rechaza con aviso y no ensucia el documento
    // nuevo. La política es pura (tres funciones) y el orden del fuente prueba que el listener y
    // `marcarSucio` la consultan; si se acepta la entrada o se marca sucio un `texto=null`, falla.
    if (!/espera/.test(pestanaMod.rechazoTecleo(1) || "")) {
      mal("F5: no hay aviso al rechazar el tecleo durante la carga");
    }
    if (pestanaMod.rechazoTecleo(0) !== null) {
      mal("F5: rechaza el tecleo con la pestaña ya cargada");
    }
    const docNuevo = { ruta: "/proyecto/B.java", texto: null, sucio: false };
    if (pestanaMod.aceptarEntrada(docNuevo, 1)) {
      mal("F5: acepta tecleo mientras la pestaña lee OPFS: el texto se descartaría después");
    }
    if (!pestanaMod.aceptarEntrada(docNuevo, 0)) {
      mal("F5: rechaza el tecleo con la pestaña cargada");
    }
    if (pestanaMod.puedeMarcarSucio(docNuevo, 1)) {
      mal("F5: marca sucio un documento con texto=null durante la carga");
    }
    if (!pestanaMod.puedeMarcarSucio(docNuevo, 0)) {
      mal("F5: no deja marcar sucio un documento limpio ya cargado (texto=null es normal)");
    }
    if (!pestanaMod.puedeMarcarSucio({ ruta: "/proyecto/A.java", texto: "x" }, 1)) {
      mal("F5: pierde el estado sucio de un documento ya leído al terminar la carga");
    }
    const entradaFn = entre('area.addEventListener("input"', 'area.addEventListener("scroll"');
    const aceptaIdx = entradaFn.indexOf("aceptarEntrada(");
    const sucioIdx = entradaFn.indexOf("marcarSucio(true)");
    if (aceptaIdx < 0 || sucioIdx < 0 || aceptaIdx > sucioIdx) {
      mal("F5: el listener de input marca sucio antes de consultar la política de carga");
    }
    const marcarFn = entre("function marcarSucio(", "function estaSucio(");
    if (!/puedeMarcarSucio\(/.test(marcarFn)) {
      mal("F5: marcarSucio no consulta la política de carga");
    }
    const activarF5 = entre("async function activarDocumento(", "async function cargarDocumentoEnEditor(");
    const bloqueoIdx = activarF5.indexOf("bloquearTecleo()");
    const primerAwaitF5 = activarF5.indexOf("await");
    if (bloqueoIdx < 0 || primerAwaitF5 < 0 || bloqueoIdx > primerAwaitF5 ||
        !/finally[\s\S]*bloquearTecleo\(\)/.test(activarF5)) {
      mal("F5: el textarea no se cierra a la escritura antes de leer OPFS con try/finally");
    }
    const bloquearFn = entre("function bloquearTecleo(", "async function activarDocumento(");
    if (!/readOnly\s*=\s*bloqueado/.test(bloquearFn) || !/aria-busy/.test(bloquearFn)) {
      mal("F5: bloquearTecleo no cierra el textarea a la escritura ni marca aria-busy");
    }
  }

  // 14. F4: la importación no mezcla el zip con el árbol viejo ni deja un proyecto a medias.
  //     Decisión y rollback son puros (el fs entra por parámetro), así que se falsifican aquí.
  {
    // el borrado falla y hay proyecto previo: se aborta antes de escribir nada
    const aborta = pestanaMod.decidirImportacion({ nodos: 2, borradoDelDisco: false, existia: true });
    if (aborta.puede || !/cancela/.test(aborta.motivo)) {
      mal("F4: decidirImportacion deja pasar la importación con /proyecto sin borrar");
    }
    if (!pestanaMod.decidirImportacion({ nodos: 0, borradoDelDisco: true }).puede) {
      mal("F4: decidirImportacion bloquea la importación con /proyecto ya borrado");
    }
    if (!pestanaMod.decidirImportacion({ nodos: 0, borradoDelDisco: false, existia: false }).puede) {
      mal("F4: decidirImportacion bloquea la primera importación (no había /proyecto)");
    }
    if (pestanaMod.decidirImportacion(null).puede) {
      mal("F4: decidirImportacion acepta una limpieza sin respuesta");
    }

    // camino del aborto: no se escribe ni una entrada y el espejo del worker se refresca
    let escrituras = 0, refrescos = 0;
    const aborto = await pestanaMod.reemplazarProyecto({
      entradas: [{ ruta: "AndroidManifest.xml", datos: "nuevo" }],
      previo: [{ ruta: "A.java", datos: "viejo" }],
      prefijo: "/proyecto",
      limpiar: async () => ({ nodos: 1, borradoDelDisco: false, existia: true }),
      escribir: async () => { escrituras++; return { tipo: "montado" }; },
      refrescar: async () => { refrescos++; },
    });
    if (aborto.ok || aborto.restaurado !== true || escrituras !== 0 || refrescos !== 1) {
      mal("F4: con el borrado fallido la importación escribe o no refresca el árbol");
    }

    // falla la segunda escritura: vuelve la copia previa entera, sin restos del zip
    const disco = new Map([["/proyecto/A.java", "viejo"]]);
    let paso = 0;
    const vuelta = await pestanaMod.reemplazarProyecto({
      entradas: [{ ruta: "AndroidManifest.xml", datos: "nuevo" },
        { ruta: "B.java", datos: "nuevoB" }],
      previo: [{ ruta: "A.java", datos: "viejo" }],
      prefijo: "/proyecto",
      limpiar: async () => { disco.clear(); return { nodos: 1, borradoDelDisco: true, existia: true }; },
      escribir: async (ruta, datos) => {
        paso++;
        if (paso === 2) return { tipo: "error", error: "QuotaExceededError" };
        disco.set(ruta, datos);
        return { tipo: "montado" };
      },
      refrescar: async () => {},
    });
    if (vuelta.ok || vuelta.restaurado !== true) {
      mal("F4: una escritura fallida a mitad se da por buena");
    }
    if (disco.size !== 1 || disco.get("/proyecto/A.java") !== "viejo") {
      mal("F4: el rollback no devuelve la copia previa de /proyecto");
    }

    // tampoco se puede restaurar: /proyecto queda vacío y la respuesta dice que no hubo vuelta
    const sucio = new Map([["/proyecto/A.java", "viejo"]]);
    let otro = 0;
    const perdido = await pestanaMod.reemplazarProyecto({
      entradas: [{ ruta: "AndroidManifest.xml", datos: "nuevo" },
        { ruta: "B.java", datos: "nuevoB" }],
      previo: [{ ruta: "A.java", datos: "viejo" }],
      prefijo: "/proyecto",
      limpiar: async () => { sucio.clear(); return { nodos: 1, borradoDelDisco: true, existia: true }; },
      escribir: async (ruta, datos) => {
        otro++;
        if (otro >= 2) return { tipo: "error", error: "QuotaExceededError" };
        sucio.set(ruta, datos);
        return { tipo: "montado" };
      },
      refrescar: async () => {},
    });
    if (perdido.ok || perdido.restaurado !== false) {
      mal("F4: sin rollback posible la importación se declara buena");
    }
    if (sucio.size !== 0) {
      mal("F4: sin rollback posible queda una mezcla silenciosa en /proyecto");
    }

    // el orden del fuente: la copia se lee antes de limpiar y el fallo no sigue como éxito
    const importarFn = pestana.slice(
      pestana.indexOf("async function importarProyecto("),
      pestana.indexOf("// --- documentos abiertos"));
    if (!importarFn || importarFn.indexOf("copiaDelProyecto()") < 0 ||
        importarFn.indexOf("copiaDelProyecto()") > importarFn.indexOf("conBloqueo(")) {
      mal("F4: importarProyecto no copia /proyecto antes de limpiarlo");
    }
    if (!/reemplazarProyecto\(/.test(importarFn) || !/resultado\.ok/.test(importarFn)) {
      mal("F4: importarProyecto no comprueba el resultado del reemplazo");
    }
  }

  // 15. F3: la revisión y las escrituras compartidas van bajo `conBloqueo` (Web Locks). Es un
  //     contrato del fuente que la prueba de node no puede conducir sin DOM; la carrera real de
  //     dos pestañas se conduce en `prueba-pestana.js`, que necesita chromium.
  {
    const entreFuente = (fuente, inicio, fin) => {
      const i = fuente.indexOf(inicio);
      const j = i < 0 ? -1 : fuente.indexOf(fin, i + inicio.length);
      return i < 0 || j < 0 ? "" : fuente.slice(i, j);
    };

    // TOCTOU: en `guardar()` la revisión se lee y se confirma dentro del mismo bloqueo que escribe
    const guardarFn = entreFuente(pestana, "async function guardar()", "async function guardarParaCompilar()");
    const bloqueoGuardar = guardarFn.indexOf("await conBloqueo(async () => {");
    const lecturaRev = guardarFn.indexOf("revisionActual(ruta)");
    const confirmarRev = guardarFn.indexOf('window.confirm("Otra ventana guardó');
    if (bloqueoGuardar < 0 || lecturaRev < bloqueoGuardar || confirmarRev < bloqueoGuardar) {
      mal("guardar() lee o confirma la revisión fuera de conBloqueo: sigue el TOCTOU entre ventanas");
    }

    // el jar entra en OPFS por el mismo bloqueo en los dos caminos que lo escriben
    const jarUrl = entreFuente(pestana, "async function ponerJarDeUrl(", "async function traerJarDelSdk(");
    const jarElegido = entreFuente(pestana, "async function usarJarElegido(", "function actualizarEstadoSdk(");
    for (const [que, cuerpo] of [["ponerJarDeUrl", jarUrl], ["usarJarElegido", jarElegido]]) {
      const bloque = cuerpo.indexOf("await conBloqueo(async () => {");
      const escribir = cuerpo.indexOf("await guardarJarIdentidadEnBloqueo(");
      if (bloque < 0 || escribir < bloque) {
        mal(que + " escribe RUTA_JAR sin conBloqueo: dos ventanas pueden pisarse el jar");
      }
    }

    const persistirSdk=entreFuente(pestana,"async function guardarJarIdentidadEnBloqueo(","async function ponerJarDeUrl(");
    if(!persistirSdk.includes("await hospedador.escribir(RUTA_JAR,") ||
       !persistirSdk.includes("await hospedador.escribir(RUTA_JAR_META,") ||
       jarUrl.indexOf("await leerIdentidadJar()") < jarUrl.indexOf("await conBloqueo(async () => {")) {
      mal("la identidad del SDK debe revalidarse y escribirse con su JAR bajo el mismo bloqueo");
    }
    // la imagen del drawable: elegir nombre libre y escribir van bajo el mismo bloqueo
    if (!/export function crearPreviaPanel\(\{[^}]*conBloqueo/.test(fuentePrevia)) {
      mal("crearPreviaPanel no recibe conBloqueo: la importación de imágenes no coordina ventanas");
    }
    const importarFn = entreFuente(fuentePrevia, "async function importarImagen(", "function abrirSelectorImagen(");
    const bloqueoImagen = importarFn.indexOf("await bloquear(async () => {");
    if (bloqueoImagen < 0 ||
        importarFn.indexOf("nombreDrawableLibre(") < bloqueoImagen ||
        importarFn.indexOf("hospedador.escribir(") < bloqueoImagen) {
      mal("importarImagen elige el nombre o escribe el PNG fuera del bloqueo: dos ventanas escogen el mismo drawable");
    }
  }

  // 15. F3: ningún `window.confirm` de `guardar()` puede quedar fuera de un `conBloqueo`. La
  //     rama sin documento activo («Ya existe … ¿Reemplazarlo?») leía y confirmaba antes de
  //     entrar al bloqueo y, como el documento nuevo no traía `revision`, el guard del bloqueo
  //     no disparaba: otra ventana podía crear el fichero entre la confirmación y el `escribir`.
  //     Se recorre el fuente de verdad —los cuerpos de todos los `conBloqueo(...)`— en vez de
  //     dar por bueno el orden de un solo texto literal.
  {
    const fuenteGuardar = (() => {
      const i = pestana.indexOf("async function guardar()");
      const j = i < 0 ? -1 : pestana.indexOf("async function guardarParaCompilar()", i);
      return i < 0 || j < 0 ? "" : pestana.slice(i, j);
    })();
    // rangos [inicio, fin] de cada cuerpo `conBloqueo(… => { … })`, con las llaves emparejadas
    const rangosDeBloqueo = (fuente) => {
      const rangos = [];
      const marca = "conBloqueo(";
      for (let desde = 0; ;) {
        const i = fuente.indexOf(marca, desde);
        if (i < 0) break;
        const abre = fuente.indexOf("{", i);
        if (abre < 0) break;
        let nivel = 0;
        for (let j = abre; j < fuente.length; j++) {
          if (fuente[j] === "{") nivel += 1;
          else if (fuente[j] === "}" && --nivel === 0) { rangos.push([i, j]); break; }
        }
        desde = i + marca.length;
      }
      return rangos;
    };
    const rangos = rangosDeBloqueo(fuenteGuardar);
    const dentro = (indice) => rangos.some(([a, b]) => indice > a && indice < b);
    const confirmes = [...fuenteGuardar.matchAll(/window\.confirm\(/g)].map((m) => m.index);
    if (!confirmes.length) {
      mal("guardar() no tiene ningún window.confirm: la prueba no puede vigilar el TOCTOU");
    }
    for (const indice of confirmes) {
      if (!dentro(indice)) {
        mal("guardar() confirma fuera de conBloqueo: otra ventana puede escribir entre la confirmación y el guardado");
      }
    }
    // la lectura que decide si el fichero ya existe corre con el mismo bloqueo que la escritura
    for (const m of fuenteGuardar.matchAll(/hospedador\.leer\(/g)) {
      if (!dentro(m.index)) {
        mal("guardar() lee OPFS fuera de conBloqueo: la comprobación de «ya existe» sigue siendo TOCTOU");
      }
    }
  }

  // 16. El mtime de lo que ya está en OPFS es el del File, no el de la sesión. apkc mete el mtime
  //     del android.jar en la huella del jar (I5): si cambia al crear un worker nuevo, una recarga
  //     reindexa y recompila I3 entero sin que el fichero haya cambiado. Se falsifica con un OPFS
  //     de mentira, que es lo único que deja fijar el `lastModified` de un File en node.
  {
    const FECHA_JAR = 1700000000000;
    const trozo = (bytes) => ({ arrayBuffer: async () => bytes.slice().buffer });
    const ficheroFalso = (nombre, lastModified, contenido = "") => {
      const datos = { bytes: new TextEncoder().encode(contenido), lastModified };
      return {
        kind: "file", name: nombre,
        async getFile() {
          // lastModified null simula un mango cuyo File no se puede leer (permiso retirado)
          if (datos.lastModified === null) throw Object.assign(new Error("sin File"), { name: "NotReadableError" });
          return {
            name: nombre, size: datos.bytes.length, lastModified: datos.lastModified,
            slice: (ini, fin) => trozo(datos.bytes.slice(ini, fin)),
            arrayBuffer: async () => datos.bytes.slice().buffer,
          };
        },
        async createSyncAccessHandle() {
          return {
            getSize: () => datos.bytes.length,
            read: (buf, { at = 0 } = {}) => { buf.set(datos.bytes.subarray(at, at + buf.length)); return buf.length; },
            write: (buf, { at = 0 } = {}) => {
              const salida = new Uint8Array(Math.max(datos.bytes.length, at + buf.length));
              salida.set(datos.bytes); salida.set(buf, at); datos.bytes = salida;
              return buf.length;
            },
            truncate: (largo) => { datos.bytes = datos.bytes.slice(0, largo); },
            flush: () => {}, close: () => {},
          };
        },
      };
    };
    const carpetaFalsa = (nombre, hijos = {}) => ({
      kind: "directory", name: nombre,
      async getDirectoryHandle(n, { create } = {}) {
        const h = hijos[n];
        if (h && h.kind === "directory") return h;
        if (h) throw Object.assign(new Error("TypeMismatchError"), { name: "TypeMismatchError" });
        if (!create) throw Object.assign(new Error("NotFoundError"), { name: "NotFoundError" });
        const d = carpetaFalsa(n); hijos[n] = d; return d;
      },
      async getFileHandle(n, { create } = {}) {
        const h = hijos[n];
        if (h && h.kind === "file") return h;
        if (h) throw Object.assign(new Error("TypeMismatchError"), { name: "TypeMismatchError" });
        if (!create) throw Object.assign(new Error("NotFoundError"), { name: "NotFoundError" });
        const f = ficheroFalso(n, Date.now()); hijos[n] = f; return f;
      },
      async removeEntry(n) { delete hijos[n]; },
      async *entries() { for (const [n, h] of Object.entries(hijos)) yield [n, h]; },
    });
    const opfsFalso = () => carpetaFalsa("/", {
      sdk: carpetaFalsa("sdk", { "android.jar": ficheroFalso("android.jar", FECHA_JAR, "PK") }),
      proyecto: carpetaFalsa("proyecto", {
        "A.java": ficheroFalso("A.java", FECHA_JAR + 1000, "class A {}"),
        "sin-file.bin": ficheroFalso("sin-file.bin", null, "x"),
      }),
    });
    const statDe = (sistema, ruta) => new Promise((ok, falla) =>
      sistema.fs.stat(ruta, (e, s) => (e ? falla(e) : ok(s))));

    const primera = crearFs(opfsFalso());
    await primera.sincronizar();
    const jarUno = await statDe(primera, "/sdk/android.jar");
    const jarDos = await statDe(primera, "/sdk/android.jar");
    if (jarUno.mtimeMs !== FECHA_JAR || jarDos.mtimeMs !== FECHA_JAR) {
      mal(`el stat inventa el mtime del jar: ${jarUno.mtimeMs} y ${jarDos.mtimeMs}, el File dice ${FECHA_JAR}`);
    }
    // un worker nuevo (la recarga de la pestaña) barre OPFS otra vez: mismo File, mismo mtime
    const segunda = crearFs(opfsFalso());
    await segunda.sincronizar();
    const jarRecargado = await statDe(segunda, "/sdk/android.jar");
    if (jarRecargado.mtimeMs !== jarUno.mtimeMs) {
      mal(`tras recargar el jar cambia de mtime: ${jarUno.mtimeMs} -> ${jarRecargado.mtimeMs} (otra huella de I5)`);
    }
    // sin nodo en memoria (no se barrió) el stat tampoco puede inventarse la fecha
    const sinBarrer = crearFs(opfsFalso());
    const jarSinBarrer = await statDe(sinBarrer, "/sdk/android.jar");
    if (jarSinBarrer.mtimeMs !== FECHA_JAR) {
      mal("el stat de un fichero aún no descubierto inventa el mtime: " + jarSinBarrer.mtimeMs);
    }
    // un mango sin File legible cae a Date.now(), no a NaN ni a 0
    const antes = Date.now();
    const sinFile = await statDe(primera, "/proyecto/sin-file.bin");
    if (!Number.isFinite(sinFile.mtimeMs) || sinFile.mtimeMs < antes - 1000 || sinFile.mtimeMs > Date.now() + 1000) {
      mal("sin File el stat no deja una fecha válida de la sesión: " + sinFile.mtimeMs);
    }
    // y un fichero creado ahora mismo sigue teniendo una fecha válida
    await primera.montar("/proyecto/Nuevo.java", new TextEncoder().encode("class Nuevo {}"));
    const recienCreado = await statDe(primera, "/proyecto/Nuevo.java");
    if (!Number.isFinite(recienCreado.mtimeMs) || recienCreado.mtimeMs < antes - 1000) {
      mal("un fichero montado en la sesión no tiene mtime válido: " + recienCreado.mtimeMs);
    }
  }

  // 6z. la plantilla «hola» no solo compila: se emula. Fija el contrato de su modelo medido con
  //     `apkc preview` sobre la apk generada en esta rama (nodos/ids/texto). La base no lleva botón
  //     ni android:id: un TextView dice «Hello World!» y el onCreate solo hace setContentView, así
  //     que no hay nada que pulsar (el intérprete lo dice con rc 2) pero sí pantalla y pasos.
  const hola = a.buildProject({ name: "Hola apkc", package: "com.hola.apkcstudio", minsdk: "21",
    targetsdk: "34", hello: "Hello World!", template: "hola", button: false, kotlin: false,
    libs: false, native: false, assets: false, device: false });
  const layoutHola = hola.files["res/layout/main.xml"] || "";
  const actividadHola = hola.files["src/com/hola/apkcstudio/MainActivity.java"] || "";
  const textviewsHola = layoutHola.match(/<TextView\b/g) || [];
  if (textviewsHola.length !== 1) mal(`hola: ${textviewsHola.length} TextView en el layout, esperado 1`);
  if (!/android:text="Hello World!"/.test(layoutHola)) mal("hola: el layout no muestra «Hello World!»");
  if (/android:id=/.test(layoutHola)) mal("hola: la plantilla base no debe declarar ids en el layout");
  if (/setOnClickListener|findViewById/.test(actividadHola)) mal("hola: la actividad base no debe registrar oyentes");

  const modeloHola = vistaPrevia.modeloDeSalida(
    '{"paquete":"com.hola.apkcstudio","version":"0.1","actividad":".MainActivity",' +
    '"layout":"res/layout/main.xml","pantalla":{"x":0,"y":0,"ancho":360,"alto":640},' +
    '"aproximado":true,"nodos":2,"ejecucion":{"actividad":"com.hola.apkcstudio.MainActivity",' +
    '"metodo":"onCreate","pasos":6,"pantallas":["com.hola.apkcstudio.MainActivity"],' +
    '"ciclo":["com.hola.apkcstudio.MainActivity.onCreate"]},' +
    '"raiz":{"tipo":"LinearLayout","ancho":"match_parent","alto":"match_parent",' +
    '"rect":{"x":0,"y":0,"ancho":360,"alto":640},"hijos":[{"tipo":"TextView",' +
    '"texto":"Hello World!","estilo":"@0x01030042","ancho":"wrap_content",' +
    '"alto":"wrap_content","rect":{"x":124,"y":308,"ancho":112,"alto":24}}]}}');
  if (!modeloHola) mal("hola: modeloDeSalida rechaza el JSON de apkc preview");
  else {
    const planoHola = vistaPrevia.nodosAplanados(modeloHola);
    if (modeloHola.nodos !== 2 || planoHola.length !== 2) {
      mal(`hola: nodos=${modeloHola.nodos} y aplanados=${planoHola.length}, esperados 2`);
    }
    const pantallaHola = modeloHola.pantalla || {};
    if (!(pantallaHola.ancho > 0 && pantallaHola.alto > 0)) {
      mal(`hola: pantalla ${JSON.stringify(pantallaHola)} sin ancho/alto positivos`);
    }
    const rectHola = modeloHola.raiz.rect || {};
    if (!(rectHola.ancho > 0 && rectHola.alto > 0)) {
      mal(`hola: rect de la raíz ${JSON.stringify(rectHola)} no es positivo`);
    }
    const hijosHola = modeloHola.raiz.hijos || [];
    if (hijosHola.length !== 1 || hijosHola[0].tipo !== "TextView" || hijosHola[0].id !== undefined) {
      mal(`hola: hijos ${JSON.stringify(hijosHola)}, esperado un TextView sin id`);
    }
    if (vistaPrevia.textoDeNodo(hijosHola[0]) !== "Hello World!") {
      mal("hola: textoDeNodo no devuelve «Hello World!»");
    }
    if (!/\b2 nodos\b/.test(vistaPrevia.textoDelModelo(modeloHola))) {
      mal("hola: textoDelModelo no cuenta los 2 nodos: " + vistaPrevia.textoDelModelo(modeloHola));
    }
    if (!((modeloHola.ejecucion || {}).pasos > 0) || modeloHola.avisos || modeloHola.error) {
      mal(`hola: ejecución sin pasos o con avisos/error: ${JSON.stringify(modeloHola.ejecucion)}`);
    }
    const rectsHola = vistaPrevia.rectsEscalados(modeloHola, 360, 640);
    if (rectsHola.length !== 2 || rectsHola[1].texto !== "Hello World!") {
      mal(`hola: rectsEscalados no pinta el texto: ${JSON.stringify(rectsHola)}`);
    }
  }

  // 6za. CONTRATO ESTRUCTURAL de la emulación del Contador, no la emulación real: aquí solo se
  //      fija que la plantilla genera lo que el intérprete necesita y que la página entiende el
  //      JSON que `apkc preview` entregó en esta rama, en reposo y tras pulsar id/pulsar. La
  //      emulación de verdad se mide fuera de node con la apk compilada y se añadirá a e2e.sh
  //      centralmente: este bloque no la sustituye ni la falsifica.
  const modeloContador = (pasos, extra, dinamico) => ({
    paquete: "com.hola.contador", version: "0.1", actividad: ".MainActivity",
    layout: "res/layout/main.xml", pantalla: { x: 0, y: 0, ancho: 360, alto: 640 },
    aproximado: true, nodos: 3,
    ejecucion: Object.assign({
      actividad: "com.hola.contador.MainActivity", metodo: "onCreate", pasos,
      oyentes: [{ id: "id/pulsar", idRef: "0x7f010000" }],
      pantallas: ["com.hola.contador.MainActivity"],
      ciclo: ["com.hola.contador.MainActivity.onCreate"],
    }, extra),
    raiz: {
      tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent", gravity: "center",
      rect: { x: 0, y: 0, ancho: 360, alto: 640 },
      hijos: [
        Object.assign({ tipo: "TextView", id: "id/total", idRef: "0x7f010001",
          texto: "Pulsos: 0", estilo: "@0x01030042", ancho: "wrap_content", alto: "wrap_content",
          rect: { x: 136, y: 284, ancho: 88, alto: 24 } },
          dinamico ? { textoDinamico: dinamico } : {}),
        { tipo: "Button", id: "id/pulsar", idRef: "0x7f010000", texto: "Pulsar", oyente: true,
          ancho: "wrap_content", alto: "wrap_content", rect: { x: 148, y: 308, ancho: 64, alto: 48 } },
      ],
    },
  });
  const reposoContador = vistaPrevia.modeloDeSalida(JSON.stringify(modeloContador(22, {}, null)));
  const clicContador = vistaPrevia.modeloDeSalida(JSON.stringify(modeloContador(69, {
    interacciones: 1,
    capturas: [
      { origen: "TextView.setText", id: "id/total", idRef: "0x7f010001", texto: "Pulsos: 1" },
      { origen: "Log.d", texto: "pulso 1" },
      { origen: "println", texto: "contador: pulso 1" },
    ],
    consola: [
      { origen: "Log.d", texto: "pulso 1", secuencia: 1 },
      { origen: "println", texto: "contador: pulso 1", secuencia: 2 },
    ],
    pulsaciones: ["id/pulsar"],
  }, "Pulsos: 1")));
  if (!reposoContador || !clicContador) {
    mal("contador: modeloDeSalida rechaza el JSON del emulador");
  } else {
    // el botón registra su oyente en Java (no con android:onClick) y el TextView muestra la cuenta
    if (!/findViewById\(R\.id\.pulsar\)\.setOnClickListener/.test(actContador)) {
      mal("contador: la actividad no registra el oyente de id/pulsar");
    }
    if (!/android:text="Pulsos: 0"/.test(layContador) || !/android:text="Pulsar"/.test(layContador)) {
      mal("contador: el layout no parte de «Pulsos: 0» con el botón «Pulsar»");
    }
    const planoReposo = vistaPrevia.nodosAplanados(reposoContador);
    const planoCl = vistaPrevia.nodosAplanados(clicContador);
    if (planoReposo.length !== 3 || planoCl.length !== 3) {
      mal(`contador: ${planoReposo.length} y ${planoCl.length} nodos aplanados, esperados 3`);
    }
    const totalReposo = planoReposo.find((x) => x.nodo.id === "id/total");
    const totalClic = planoCl.find((x) => x.nodo.id === "id/total");
    const botonContador = planoReposo.find((x) => x.nodo.id === "id/pulsar");
    if (!totalReposo || !totalClic || !botonContador) {
      mal("contador: faltan id/total o id/pulsar en el modelo");
    } else {
      if (vistaPrevia.textoDeNodo(totalReposo.nodo) !== "Pulsos: 0" ||
          vistaPrevia.textoDeNodo(totalClic.nodo) !== "Pulsos: 1") {
        mal("contador: textoDeNodo no prefiere textoDinamico tras el clic");
      }
      if (botonContador.nodo.oyente !== true || botonContador.nodo.idRef !== "0x7f010000") {
        mal("contador: el botón del modelo no es el oyente que registra la actividad");
      }
    }
    const ejecucionReposo = reposoContador.ejecucion || {}, ejecucionClic = clicContador.ejecucion || {};
    if (!(ejecucionReposo.pasos > 0) || !(ejecucionClic.pasos > 0) ||
        reposoContador.avisos || reposoContador.error || clicContador.avisos || clicContador.error) {
      mal("contador: ejecución sin pasos o con avisos/error");
    }
    if (!(ejecucionReposo.oyentes || []).some((o) => o.id === "id/pulsar") ||
        ejecucionReposo.interacciones !== undefined) {
      mal("contador: en reposo debe haber oyente id/pulsar y cero interacciones");
    }
    if (ejecucionClic.interacciones !== 1 ||
        !(ejecucionClic.consola || []).some((c) => /^Log\.|println/.test(c.origen) && /pulso 1/.test(c.texto))) {
      mal("contador: el clic no deja una interacción y una línea de consola");
    }
    if (!/\b3 nodos\b/.test(vistaPrevia.textoDelModelo(clicContador))) {
      mal("contador: textoDelModelo no cuenta los 3 nodos");
    }
    const rectsContador = vistaPrevia.rectsEscalados(clicContador, 360, 640);
    if (rectsContador.length !== 3 || rectsContador[1].texto !== "Pulsos: 1" ||
        rectsContador[2].oyente !== true) {
      mal("contador: rectsEscalados no pinta el texto dinámico ni el botón oyente");
    }
  }

  // 6z-bis. la plantilla «menú» no solo compila: se emula. Dos etiquetas: (a) estructural, con el
  //         JSON medido con `apkc preview --menu --menu-item menu/0` y el modelo de la pestaña;
  //         (b) de fixture, si APKC y APK_MENU apuntan al binario y a una apk real de esta plantilla.
  const menu = a.buildProject({ name: "Hola apkc", package: "com.hola.menu", minsdk: "21",
    targetsdk: "34", hello: "Hello World!", template: "menu", button: false, kotlin: false,
    libs: false, native: false, assets: false, device: false });
  const actividadMenu = menu.files["src/com/hola/menu/MainActivity.java"] || "";
  if (!/onCreateOptionsMenu\(Menu menu\)/.test(actividadMenu) ||
      !/menu\.add\("Opciones"\)/.test(actividadMenu) ||
      !/MenuItem\.OnMenuItemClickListener/.test(actividadMenu) ||
      !/Toast\.makeText\([^;]*"Menu pulsado"/.test(actividadMenu)) {
    mal("menú (estructural): la actividad no añade «Opciones» con su oyente y su Toast");
  }

  // Medido el 2026-11-24 con el apkc nativo de ~/.cache/apkc-web/ejemplos/apkc sobre la apk
  // generada desde esta rama (build --linker go --compiler go): el menú se publica en
  // ejecucion.menu y pulsar menu/0 deja huella en ejecucion.toast y ejecucion.consola.
  const salidaMenu = '{"paquete":"com.hola.menu","version":"0.1","actividad":".MainActivity",' +
    '"layout":"res/layout/main.xml","pantalla":{"x":0,"y":0,"ancho":360,"alto":640},' +
    '"aproximado":true,"nodos":2,"ejecucion":{"actividad":"com.hola.menu.MainActivity",' +
    '"metodo":"onCreate","pasos":25,"interacciones":1,' +
    '"consola":[{"origen":"Toast","texto":"Menu pulsado","secuencia":1}],' +
    '"pantallas":["com.hola.menu.MainActivity"],' +
    '"ciclo":["com.hola.menu.MainActivity.onCreate"],' +
    '"menu":{"items":[{"id":"menu/0","titulo":"Opciones"}],"seleccionado":"menu/0"},' +
    '"toast":"Menu pulsado"},"raiz":{"tipo":"LinearLayout","ancho":"match_parent",' +
    '"alto":"match_parent","gravity":"center","rect":{"x":0,"y":0,"ancho":360,"alto":640},' +
    '"hijos":[{"tipo":"TextView","texto":"Hello World!","estilo":"@0x01030042",' +
    '"ancho":"wrap_content","alto":"wrap_content",' +
    '"rect":{"x":124,"y":308,"ancho":112,"alto":24}}]}}';
  const modeloMenu = vistaPrevia.modeloDeSalida(salidaMenu);
  if (!modeloMenu) mal("menú (estructural): modeloDeSalida rechaza el JSON de apkc preview con menú");
  else {
    const pantallaMenu = modeloMenu.pantalla || {};
    if (!(pantallaMenu.ancho > 0 && pantallaMenu.alto > 0) || !(modeloMenu.nodos > 0) ||
        !((modeloMenu.ejecucion || {}).pasos > 0) || modeloMenu.avisos || modeloMenu.error) {
      mal(`menú (estructural): pantalla/nodos/pasos o avisos/error: ${JSON.stringify(modeloMenu.ejecucion)}`);
    }
    const itemsMenu = previaPanel.menuDeModelo(modeloMenu);
    if (!itemsMenu || itemsMenu.items.length !== 1 || itemsMenu.items[0].id !== "menu/0" ||
        itemsMenu.items[0].titulo !== "Opciones" || itemsMenu.seleccionado !== "menu/0") {
      mal(`menú (estructural): menuDeModelo no publica el ítem pulsado: ${JSON.stringify(itemsMenu)}`);
    }
    const resumenMenu = previaPanel.resumenEjecucion(modeloMenu);
    if (!resumenMenu || resumenMenu.toast !== "Menu pulsado" ||
        !resumenMenu.consola.some((l) => l.origen === "Toast" && l.texto === "Menu pulsado")) {
      mal(`menú (estructural): el Toast del ítem no llega al resumen: ${JSON.stringify(resumenMenu && resumenMenu.consola)}`);
    }
    const argvAbrir = previaPanel.argvDeOrden({ tipo: "menu" }, "s1");
    const argvItem = previaPanel.argvDeOrden({ tipo: "menu-item", valor: "menu/0" }, "s1");
    if (JSON.stringify(argvAbrir) !== JSON.stringify(["preview", "--sesion", "s1", "--menu"]) ||
        JSON.stringify(argvItem) !==
          JSON.stringify(["preview", "--sesion", "s1", "--menu-item", "menu/0"])) {
      mal("menú (estructural): argvDeOrden no entrega --menu y --menu-item solos: " +
        JSON.stringify([argvAbrir, argvItem]));
    }
    if (JSON.stringify(previaPanel.argvDeGuion(
        [{ tipo: "menu" }, { tipo: "menu-item", valor: "menu/0" }], "build/app.apk")) !==
        JSON.stringify(["preview", "--menu", "--menu-item", "menu/0", "build/app.apk"])) {
      mal("menú (estructural): el arranque clásico perdió el guion completo");
    }
  }

  // (b) de fixture: opcional, porque prueba.js corre sin binario. Con APKC y APK_MENU se repite
  // la misma comprobación contra una apk real generada por buildProject desde esta rama.
  if (process.env.APKC && process.env.APK_MENU) {
    const salidaReal = execFileSync(process.env.APKC,
      ["preview", "--menu", "--menu-item", "menu/0", process.env.APK_MENU],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const modeloReal = vistaPrevia.modeloDeSalida(salidaReal);
    if (!modeloReal) mal("menú (fixture): apkc preview no devolvió un modelo JSON");
    else {
      const menuReal = previaPanel.menuDeModelo(modeloReal);
      const resumenReal = previaPanel.resumenEjecucion(modeloReal);
      if (!menuReal || !(menuReal.items || []).some((i) => i.id === "menu/0" && i.titulo === "Opciones") ||
          menuReal.seleccionado !== "menu/0") {
        mal(`menú (fixture): el menú o su ítem no aparecen: ${JSON.stringify(menuReal)}`);
      }
      if (!resumenReal || resumenReal.toast !== "Menu pulsado" ||
          !(resumenReal.consola || []).some((l) => l.origen === "Toast" && l.texto === "Menu pulsado")) {
        mal(`menú (fixture): pulsar menu/0 no dejó huella: ${JSON.stringify(resumenReal && resumenReal.consola)}`);
      }
      if (!((modeloReal.ejecucion || {}).pasos > 0) || modeloReal.avisos || modeloReal.error) {
        mal("menú (fixture): ejecución sin pasos o con avisos/error");
      }
    }
    console.log("menú (fixture): comprobado con apkc preview sobre", process.env.APK_MENU);
  } else {
    omite("menú (fixture): sin APKC/APK_MENU");
  }


  // 6z-ter. la plantilla «tareas» no solo compila: se emula. Dos etiquetas: (a) estructural, con el
  //         JSON medido con `apkc preview --escribir id/nueva/Comprar leche --pulsar id/agregar`
  //         sobre la apk generada por buildProject desde esta rama; (b) de fixture, si APKC y
  //         APK_TAREAS apuntan al binario y a esa apk. Medido el 2026-11-24 con apkc 46a9a792:
  //         el EditText entrega el texto, el botón Agregar lo guarda en SharedPreferences, el
  //         adaptador pinta la fila "[ ] Comprar leche (Casa)" y el rótulo dice 1 pendiente.
  const tareasPr = a.buildProject({ name: "Hola apkc", package: "com.hola.tareas",
    minsdk: "21", targetsdk: "34", hello: "Hello World!", template: "tareas",
    button: false, kotlin: false, libs: false, native: false, assets: false, device: false });
  const actividadTareas = tareasPr.files["src/com/hola/tareas/MainActivity.java"] || "";
  const layoutTareas = tareasPr.files["res/layout/principal.xml"] || "";
  for (const id of ["nueva", "categoria", "casa", "trabajo", "estudio", "agregar", "completar",
    "filtrar", "lista"]) {
    if (!layoutTareas.includes('android:id="@+id/' + id + '"')) {
      mal(`tareas (estructural): el layout no declara id/${id}`);
    }
  }
  if (!/getSharedPreferences\("tareas", 0\)/.test(actividadTareas) ||
      !/new ArrayAdapter\(this, R\.layout\.item, copia\)/.test(actividadTareas) ||
      !/lista\.setAdapter\(adaptador\)/.test(actividadTareas) ||
      !/etiqueta\.setText\(texto\)/.test(actividadTareas)) {
    mal("tareas (estructural): faltan SharedPreferences, el adaptador o el rótulo del filtro");
  }
  const guionTareas = [
    { tipo: "escribir", idRef: "id/nueva", valor: "Comprar leche" },
    { tipo: "pulsar", valor: "id/agregar" },
  ];
  const argvTareas = guionTareas.map((paso) => previaPanel.argvDeOrden(paso, "s1"));
  if (JSON.stringify(argvTareas) !== JSON.stringify([
      ["preview", "--sesion", "s1", "--escribir", "id/nueva/Comprar leche"],
      ["preview", "--sesion", "s1", "--pulsar", "id/agregar"]])) {
    mal("tareas (estructural): argvDeOrden no entrega --escribir y --pulsar solos: " +
      JSON.stringify(argvTareas));
  }
  if (JSON.stringify(previaPanel.argvDeGuion(guionTareas, "build/app.apk")) !==
      JSON.stringify(["preview", "--escribir", "id/nueva/Comprar leche",
        "--pulsar", "id/agregar", "build/app.apk"])) {
    mal("tareas (estructural): el arranque clásico perdió los dos pasos");
  }
  const compruebaTareas = (salida, etiqueta) => {
    const modelo = vistaPrevia.modeloDeSalida(salida);
    if (!modelo) { mal(`tareas (${etiqueta}): apkc preview no devolvió un modelo JSON`); return; }
    const pantalla = modelo.pantalla || {};
    if (!(pantalla.ancho > 0 && pantalla.alto > 0) || !(modelo.nodos > 0) ||
        !((modelo.ejecucion || {}).pasos > 0) || modelo.avisos || modelo.error) {
      mal(`tareas (${etiqueta}): pantalla/nodos/pasos o avisos/error`);
      return;
    }
    const resumen = previaPanel.resumenEjecucion(modelo);
    if (!resumen || !(resumen.capturas || []).some((c) =>
        c.id === "id/categoria" && c.texto === "Filtro: Todas - 1 - pendientes 1")) {
      mal(`tareas (${etiqueta}): el rótulo no llega a capturas: ` +
        JSON.stringify(resumen && resumen.capturas));
      return;
    }
    const nodos = vistaPrevia.nodosAplanados(modelo).map((x) => x.nodo);
    const categoria = nodos.find((n) => n.id === "id/categoria");
    if (!categoria || vistaPrevia.textoDeNodo(categoria) !== "Filtro: Todas - 1 - pendientes 1") {
      mal(`tareas (${etiqueta}): el pintor no ve el textoDinamico de id/categoria`);
      return;
    }
    const lista = nodos.find((n) => n.id === "id/lista");
    if (!lista || !Array.isArray(lista.hijos) ||
        !lista.hijos.some((f) => (f.texto || f.textoDinamico) === "[ ] Comprar leche (Casa)")) {
      mal(`tareas (${etiqueta}): la ListView no pinta la fila agregada`);
      return;
    }
    const prefs = (modelo.ejecucion || {}).preferencias || {};
    if (!prefs.tareas || prefs.tareas.texto0 !== "Comprar leche" ||
        prefs.tareas.categoria0 !== "Casa" || prefs.tareas.hecha0 !== "no") {
      mal(`tareas (${etiqueta}): SharedPreferences no conserva la tarea: ${JSON.stringify(prefs)}`);
    }
  };
  compruebaTareas(`{"paquete":"com.hola.tareas","version":"0.1","actividad":".MainActivity","layout":"res/layout/principal.xml","pantalla":{"x":0,"y":0,"ancho":360,"alto":640},"aproximado":true,"nodos":14,"ejecucion":{"actividad":"com.hola.tareas.MainActivity","metodo":"onCreate","pasos":454,"interacciones":2,"capturas":[{"origen":"TextView.setText","id":"id/categoria","idRef":"0x7f010002","texto":"Filtro: Todas - 0 - pendientes 0"},{"origen":"usuario.escribir","id":"id/nueva","idRef":"0x7f010007","texto":"Comprar leche"},{"origen":"TextView.setText","id":"id/nueva","idRef":"0x7f010007","texto":""},{"origen":"TextView.setText","id":"id/categoria","idRef":"0x7f010002","texto":"Filtro: Todas - 1 - pendientes 1"}],"oyentes":[{"id":"id/casa","idRef":"0x7f010001"},{"id":"id/trabajo","idRef":"0x7f010009"},{"id":"id/estudio","idRef":"0x7f010004"},{"id":"id/agregar","idRef":"0x7f010000"},{"id":"id/completar","idRef":"0x7f010003"},{"id":"id/filtrar","idRef":"0x7f010005"}],"pulsaciones":["id/agregar"],"escrituras":["id/nueva/Comprar leche"],"pantallas":["com.hola.tareas.MainActivity"],"ciclo":["com.hola.tareas.MainActivity.onCreate"],"preferencias":{"tareas":{"categoria0":"Casa","cuantas":1,"hecha0":"no","texto0":"Comprar leche"}}},"raiz":{"tipo":"LinearLayout","ancho":"match_parent","alto":"match_parent","rect":{"x":0,"y":0,"ancho":360,"alto":640},"hijos":[{"tipo":"TextView","id":"id/titulo","idRef":"0x7f010008","texto":"Lista de tareas","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":0,"ancho":360,"alto":24}},{"tipo":"TextView","id":"id/categoria","idRef":"0x7f010002","texto":"Categoría: ","textoDinamico":"Filtro: Todas - 1 - pendientes 1","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":24,"ancho":360,"alto":24}},{"tipo":"EditText","id":"id/nueva","idRef":"0x7f010007","pista":"Nueva tarea","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":48,"ancho":360,"alto":24}},{"tipo":"LinearLayout","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":72,"ancho":360,"alto":48},"hijos":[{"tipo":"Button","id":"id/casa","idRef":"0x7f010001","texto":"Casa","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":0,"y":72,"ancho":48,"alto":48}},{"tipo":"Button","id":"id/trabajo","idRef":"0x7f010009","texto":"Trabajo","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":48,"y":72,"ancho":72,"alto":48}},{"tipo":"Button","id":"id/estudio","idRef":"0x7f010004","texto":"Estudio","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":120,"y":72,"ancho":72,"alto":48}}]},{"tipo":"LinearLayout","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":120,"ancho":360,"alto":48},"hijos":[{"tipo":"Button","id":"id/agregar","idRef":"0x7f010000","texto":"Agregar","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":0,"y":120,"ancho":72,"alto":48}},{"tipo":"Button","id":"id/completar","idRef":"0x7f010003","texto":"Completar la primera","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":72,"y":120,"ancho":176,"alto":48}},{"tipo":"Button","id":"id/filtrar","idRef":"0x7f010005","texto":"Filtrar","oyente":true,"ancho":"wrap_content","alto":"wrap_content","rect":{"x":248,"y":120,"ancho":72,"alto":48}}]},{"tipo":"ListView","id":"id/lista","idRef":"0x7f010006","ancho":"match_parent","alto":"wrap_content","rect":{"x":0,"y":168,"ancho":360,"alto":24},"hijos":[{"tipo":"TextView","texto":"[ ] Comprar leche (Casa)","rect":{"x":0,"y":168,"ancho":360,"alto":24}}]}]}}`, "estructural");

  // (b) de fixture: opcional, porque prueba.js corre sin binario. Con APKC y APK_TAREAS se repite
  // la misma comprobación contra una apk real generada por buildProject desde esta rama.
  if (process.env.APKC && process.env.APK_TAREAS) {
    // El binario de esta fixture es anterior al contrato `--sesion`: se usa el guion clásico.
    const argvTareasReales = previaPanel.argvDeGuion(guionTareas, process.env.APK_TAREAS);
    const salidaTareasReal = execFileSync(process.env.APKC, argvTareasReales,
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    compruebaTareas(salidaTareasReal, "fixture");
    console.log("tareas (fixture): comprobado con apkc preview sobre", process.env.APK_TAREAS);
  } else {
    omite("tareas (fixture): sin APKC/APK_TAREAS");
  }

  // Fidelidad de casilla, radio e interruptor contra el fixture del cell
  // (`arnes-widgets-fieles/fixture/`). El modelo es el que imprime `apkc preview` sobre esa apk
  // (`modelo.json` del arnés); `cell-widgets.png` y `pintor-widgets.png` fijan tres exigencias: la
  // pista del Switch no se pinta encima de «Wi-Fi», la etiqueta larga sigue en un renglón donde ART
  // la mantiene en uno, y la marca usa el acento #4e5c7f, no la tinta #30323a del tema.
  {
    const modeloWidgets = {
      pantalla: { x: 0, y: 0, ancho: 360, alto: 640 }, aproximado: true, nodos: 11,
      raiz: { tipo: "LinearLayout", ancho: "match_parent", alto: "match_parent", visible: true,
        fondo: "#ffffff", rect: { x: 0, y: 0, ancho: 360, alto: 640 }, hijos: [
          { tipo: "TextView", id: "id/titulo", texto: "Widgets fieles", ancho: "match_parent",
            alto: "wrap_content", rect: { x: 0, y: 0, ancho: 360, alto: 24 } },
          { tipo: "CheckBox", id: "id/cb_corta", texto: "Sí", marcado: true,
            ancho: "wrap_content", alto: "wrap_content", rect: { x: 0, y: 24, ancho: 32, alto: 24 } },
          { tipo: "CheckBox", id: "id/cb_larga",
            texto: "Aceptar los términos y condiciones de uso y privacidad de esta aplicación",
            marcado: false, ancho: "match_parent", alto: "wrap_content",
            rect: { x: 0, y: 48, ancho: 360, alto: 24 } },
          { tipo: "RadioGroup", id: "id/grupo", ancho: "match_parent", alto: "wrap_content",
            rect: { x: 0, y: 72, ancho: 360, alto: 48 }, hijos: [
              { tipo: "RadioButton", id: "id/rb_corta", texto: "No", marcado: false,
                ancho: "wrap_content", alto: "wrap_content",
                rect: { x: 0, y: 72, ancho: 32, alto: 24 } },
              { tipo: "RadioButton", id: "id/rb_larga",
                texto: "Opción larga con etiqueta que ocupa casi toda la pantalla", marcado: true,
                ancho: "match_parent", alto: "wrap_content",
                rect: { x: 0, y: 96, ancho: 360, alto: 24 } },
            ] },
          { tipo: "Switch", id: "id/sw_corta", texto: "Wi-Fi", marcado: true,
            ancho: "wrap_content", alto: "wrap_content", rect: { x: 0, y: 120, ancho: 56, alto: 24 } },
          { tipo: "Switch", id: "id/sw_larga",
            texto: "Activar la sincronización automática de datos en segundo plano", marcado: true,
            ancho: "match_parent", alto: "wrap_content", rect: { x: 0, y: 144, ancho: 360, alto: 24 } },
          { tipo: "ToggleButton", id: "id/tg_corta", texto: "Sí", marcado: true,
            ancho: "wrap_content", alto: "wrap_content", rect: { x: 0, y: 168, ancho: 32, alto: 24 } },
          { tipo: "ToggleButton", id: "id/tg_larga", texto: "Activado con una etiqueta bastante larga",
            marcado: true, ancho: "match_parent", alto: "wrap_content",
            rect: { x: 0, y: 192, ancho: 360, alto: 24 } },
        ] },
    };
    // `cell-widgets.png` mide 960×640 px a densidad 1, y ahí ART deja las etiquetas largas en un
    // renglón; el JSON publica 360 dp. Se adapta solo la anchura del framebuffer, sin tocar ids,
    // textos, estados ni etiquetas, que son lo que se compara con la captura.
    const modeloCell = JSON.parse(JSON.stringify(modeloWidgets));
    modeloCell.pantalla.ancho = 960;
    (function ensanchar(nodo) {
      if (nodo.rect && nodo.rect.ancho === 360) nodo.rect.ancho = 960;
      for (const hijo of nodo.hijos || []) ensanchar(hijo);
    })(modeloCell.raiz);
    const FACTOR_GLIFO = 0.58;
    const anchoDe = (texto, fuente) => texto.length *
      Number(/(\d+(?:\.\d+)?)px/.exec(fuente)[1]) * FACTOR_GLIFO;
    function lienzoWidgets() {
      const llamadas = [];
      const destino = { font: "" };
      const ctx = new Proxy(destino, {
        get(t, propiedad) {
          if (propiedad === "measureText") return (texto) => {
            const px = Number(/(\d+(?:\.\d+)?)px/.exec(t.font)[1]);
            return { width: texto.length * px * FACTOR_GLIFO, fontBoundingBoxAscent: px * 0.8,
              fontBoundingBoxDescent: px * 0.2 };
          };
          if (propiedad === "fillText") return (...args) => {
            llamadas.push({ tipo: "metodo", nombre: "fillText", args, fuente: t.font });
          };
          if (propiedad in t) return t[propiedad];
          return (...args) => { llamadas.push({ tipo: "metodo", nombre: String(propiedad), args }); };
        },
        set(t, propiedad, valor) {
          llamadas.push({ tipo: "propiedad", nombre: String(propiedad), valor });
          t[propiedad] = valor;
          return true;
        },
      });
      const canvas = { width: 0, height: 0, clientWidth: 960, clientHeight: 640, dataset: {},
        getContext: () => ctx };
      return { canvas, llamadas };
    }
    const { canvas, llamadas } = lienzoWidgets();
    const pintado = vistaPrevia.pintarModelo(canvas, modeloCell, { ancho: 960, alto: 640 });
    if (!pintado || pintado.valida !== true) {
      mal("el modelo del fixture de widgets no se pinta a la anchura del cell");
    }
    // 1. la pista aislada: el último glifo de «Wi-Fi» debe acabar ANTES de que empiece la pista.
    const wifi = llamadas.find((c) => c.tipo === "metodo" && c.nombre === "fillText" &&
      c.args[0] === "Wi-Fi");
    const pista = llamadas.find((c) => c.tipo === "metodo" && c.nombre === "roundRect" &&
      c.args[1] > 119 && c.args[1] < 144 && Math.abs(c.args[4] - 9) < 0.01);
    if (!wifi || !pista || wifi.args[1] + anchoDe(wifi.args[0], wifi.fuente) > pista.args[0]) {
      mal("la pista del Switch solapa la etiqueta «Wi-Fi»: " + JSON.stringify({
        texto: wifi && wifi.args, pista: pista && pista.args }));
    }
    // 2. las etiquetas largas del fixture no se parten donde ART las deja en un solo renglón. El
    // RadioButton entra en la regla de botón (el pintador lo mide aparte), así que su comprobación
    // se hace sobre el texto que realmente llega al canvas, no sobre `modeloConLineas`.
    const preparado = vistaPrevia.modeloConLineas(canvas.getContext("2d"), modeloCell, 960, 640);
    for (const id of ["id/cb_larga", "id/sw_larga"]) {
      const nodo = vistaPrevia.nodosAplanados(preparado).find((x) => x.nodo.id === id);
      if (!nodo || !nodo.nodo.lineas || nodo.nodo.lineas.length !== 1) {
        mal(id + ": la etiqueta larga se parte en renglones donde el cell la mantiene en uno: " +
          JSON.stringify(nodo && nodo.nodo.lineas));
      }
    }
    const nodosFixture = vistaPrevia.nodosAplanados(modeloCell);
    for (const id of ["id/cb_larga", "id/rb_larga", "id/sw_larga"]) {
      const nodo = nodosFixture.find((x) => x.nodo.id === id);
      const texto = nodo && vistaPrevia.textoDeNodo(nodo.nodo);
      const pintadoEntero = !!texto && llamadas.some((c) => c.tipo === "metodo" &&
        c.nombre === "fillText" && (c.args[0] === texto || c.args[0] === texto.toUpperCase()));
      if (!pintadoEntero) mal(id + ": la etiqueta larga no llega entera al canvas del cell");
    }
    // 3. la tinta de la marca es el acento medido del cell, no el texto del tema.
    const indicePista = llamadas.findIndex((c) => c === pista);
    if (indicePista < 0 || estiloAntes(llamadas, indicePista, "strokeStyle") !== "#4e5c7f") {
      mal("la pista del Switch no se tracea con el acento #4e5c7f del cell");
    }
    const indiceCasilla = llamadas.findIndex((c) => c.tipo === "metodo" && c.nombre === "strokeRect" &&
      Math.abs(c.args[0] - 1.5) < 0.01 && Math.abs(c.args[1] - 27.5) < 0.01);
    if (indiceCasilla < 0 || estiloAntes(llamadas, indiceCasilla, "strokeStyle") !== "#4e5c7f") {
      mal("la casilla no se tracea con el acento #4e5c7f del cell");
    }
    // El estado `marcado` solo cambia la marca: ni la posición ni el reparto del texto se mueven.
    const sinMarca = JSON.parse(JSON.stringify(modeloCell));
    (function quitar(nodo) {
      if (nodo.id === "id/sw_corta") delete nodo.marcado;
      for (const hijo of nodo.hijos || []) quitar(hijo);
    })(sinMarca.raiz);
    const otro = lienzoWidgets();
    vistaPrevia.pintarModelo(otro.canvas, sinMarca, { ancho: 960, alto: 640 });
    const textoDe = (x) => x.llamadas.filter((c) => c.tipo === "metodo" && c.nombre === "fillText")
      .map((c) => JSON.stringify([c.args[0], c.args[1]]));
    if (JSON.stringify(textoDe({ llamadas })) !== JSON.stringify(textoDe(otro))) {
      mal("marcar el Switch desplaza o reparte la etiqueta fuera del widget");
    }
    console.log("widgets del cell (fixture): " + JSON.stringify({
      pista: pista && pista.args[0], etiqueta: wifi && wifi.args[1], acento: "#4e5c7f" }));
  }

  // La UI y la ROM no pueden divergir: las rutas que enseña el diálogo salen del rom.json real.
  // En un worktree con el submódulo sin materializar no hay oráculo: se omite, no se inventa uno.
  const rutaRomOraculo = path.join(__dirname, "apkc-emulador", "rom.json");
  if (!fs.existsSync(rutaRomOraculo)) {
    console.log("  (sin apkc-emulador/rom.json: la paridad de la ROM se omite)");
  } else {
    const rom = JSON.parse(fs.readFileSync(rutaRomOraculo, "utf8"));
    const esperadas = new Map();
    for (const regla of rom.reglas || []) {
      if (!esperadas.has(regla.permiso)) esperadas.set(regla.permiso, []);
      esperadas.get(regla.permiso).push({ prefijo: regla.prefijo, conceder: regla.conceder });
    }
    if (esperadas.size < 4) {
      mal("rom.json sin reglas suficientes para la paridad: " + esperadas.size);
    }
    // ROM -> UI: cada regla del rom.json debe estar en la UI.
    for (const [nombre, rutas] of esperadas) {
      const leidas = permisosMod.rutasPermiso(nombre);
      if (JSON.stringify(leidas) !== JSON.stringify(rutas)) {
        mal("rutasPermiso(" + nombre + ") diverge de rom.json: " + JSON.stringify(leidas));
      }
    }
    // UI -> ROM: ninguna ruta declarada en la UI puede quedar sin regla en el rom.json.
    for (const nombre of permisosMod.clavesRutasRom()) {
      if (!esperadas.has(nombre)) {
        mal("rutasPermiso(" + nombre + ") diverge de rom.json: clave sin regla");
        continue;
      }
      const leidas = permisosMod.rutasPermiso(nombre);
      if (JSON.stringify(leidas) !== JSON.stringify(esperadas.get(nombre))) {
        mal("rutasPermiso(" + nombre + ") diverge de rom.json: " + JSON.stringify(leidas));
      }
    }
  }

  // El servidor de desarrollo solo sirve los módulos de su lista blanca. Un módulo nuevo importado
  // por el grafo ESM que no esté en ella devuelve 403: la página carga pero ningún módulo se
  // ejecuta y la navegación muere sin excepción visible (§439). Recorrer los imports desde main.js
  // falsifica esa regresión antes de publicar.
  {
    const servidor = fs.readFileSync(path.join(__dirname, "servidor.js"), "utf8");
    const bloque = servidor.match(/const FICHEROS_SERVIBLES = new Set\(\[([\s\S]*?)\]\);/);
    if (!bloque) {
      mal("servidor.js sin lista blanca de ficheros servibles");
    } else {
      const permitidos = new Set([...bloque[1].matchAll(/"([\w.-]+\.(?:js|mjs))"/g)].map((m) => m[1]));
      // El SW que gobierna el puerto de desarrollo se genera en servidor.js (no en sw.js, que es
      // el del sitio publicado). Su SHELL es lo único que se precachea al instalar: un módulo del
      // grafo que no esté ahí se sirve por red mientras hay red, pero desaparece offline (§448).
      const precache = servidor.match(/const SHELL = \[([\s\S]*?)\];/);
      if (!precache) {
        mal("servidor.js sin SHELL precacheado en el service worker de desarrollo");
      }
      const precacheados = precache
        ? new Set([...precache[1].matchAll(/"\.\/([\w.-]+\.(?:js|mjs))"/g)].map((m) => m[1]))
        : new Set();
      const visitados = new Set();
      const explorar = (nombre) => {
        if (visitados.has(nombre)) return;
        visitados.add(nombre);
        // Go's wasm_exec.js is a real runtime file, but it is deliberately not checked into
        // Studio and is not part of the ordinary static-file allowlist. CI supplies the exact
        // Go 1.24.0 GOROOT file through APKC_WASM_EXEC; a local pure test may omit that external
        // toolchain input while still checking the dedicated server route and service-worker shell.
        const runtimeWasmExec = nombre === "wasm_exec.js";
        const ruta = runtimeWasmExec && process.env.APKC_WASM_EXEC
          ? process.env.APKC_WASM_EXEC : path.join(__dirname, nombre);
        if (!fs.existsSync(ruta)) {
          if (runtimeWasmExec && !process.env.APKC_WASM_EXEC) {
            console.log("wasm_exec.js: runtime externo no suministrado; ruta GOROOT dedicada verificada");
            return;
          }
          mal("módulo importado sin fichero: " + nombre); return;
        }
        if (runtimeWasmExec) {
          const sha = createHash("sha256").update(fs.readFileSync(ruta)).digest("hex");
          if (sha !== "0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14") {
            mal("wasm_exec.js no coincide con Go 1.24.0 fijado: " + sha);
          }
          return;
        }
        const fuente = fs.readFileSync(ruta, "utf8");
        for (const coincidencia of fuente.matchAll(/["'](\.\/[\w.-]+\.(?:js|mjs))["']/g)) {
          explorar(coincidencia[1].slice(2));
        }
      };
      explorar("main.js");
      let enPrecache = 0;
      for (const nombre of visitados) {
        if (nombre === "wasm_exec.js") {
          if (permitidos.has(nombre)) {
            mal("wasm_exec.js no debe entrar en la lista blanca estática; debe usar la ruta GOROOT dedicada");
          }
          if (!/if\s*\(ruta\s*===\s*["']\/wasm_exec\.js["']\)/.test(servidor) ||
              !/fichero\s*=\s*EJECUTA/.test(servidor) ||
              !/const\s+EJECUTA\s*=\s*path\.join\(GOROOT,\s*["']lib["'],\s*["']wasm["'],\s*["']wasm_exec\.js["']\)/.test(servidor)) {
            mal("wasm_exec.js perdió su ruta dedicada al fichero fijado de GOROOT");
          }
          if (precacheados.has(nombre)) enPrecache++;
          else mal("wasm_exec.js fuera del SHELL precacheado de servidor.js (runtime externo)");
          continue;
        }
        if (!permitidos.has(nombre) && !permitidos.has(nombre.replace(/\.mjs$/, ".js"))) {
          mal("módulo " + nombre + " fuera de la lista blanca de servidor.js");
        }
        if (precacheados.has(nombre) || precacheados.has(nombre.replace(/\.mjs$/, ".js"))) {
          enPrecache++;
        } else {
          mal("módulo " + nombre + " fuera del SHELL precacheado de servidor.js (SW de 8791)");
        }
      }
      console.log("grafo ESM servible: " + visitados.size + " módulos");
      console.log("grafo ESM precacheado: " + enPrecache + "/" + visitados.size + " módulos");
    }
  }

  // --- falsaciones del estado del editor interrumpido y de la coordinación entre ventanas ----
  const rutaManifest = pestanaMod.PROYECTO + "/AndroidManifest.xml";
  const manifestViejo = '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x"><application/></manifest>';
  const camposAjustes = { "ajustes-minsdk": "21", "ajustes-targetsdk": "34",
    "ajustes-versioncode": "1", "ajustes-versionname": "0.1" };
  const domMudo = (area) => ({
    getElementById: (id) => (area && id === "codigo" ? area :
      (Object.hasOwn(camposAjustes, id) ? { value: camposAjustes[id] } : null)),
    querySelectorAll: () => [],
    querySelector: () => null,
    dispatchEvent() {},
    createElement: () => ({ click() {} }),
  });

  // 1. una pestaña con buffer en memoria se activa, pero otra activación gana mientras se hidrata
  //    el historial: el buffer de B no puede acabar en el textarea de A.
  {
    const previoDocumento = globalThis.document;
    const previaLista = pestanaMod.DOCUMENTOS.lista;
    const previaActiva = pestanaMod.DOCUMENTOS.activa;
    const previosAbiertos = new Set(pestanaMod.ARBOL.abiertos);
    const cargarOriginal = Historial.cargar;
    const area = { value: "texto de A", selectionStart: 0, selectionEnd: 0,
      scrollTop: 0, scrollLeft: 0, setSelectionRange() {} };
    const docA = { ruta: "/proyecto/A.java", texto: "texto de A", base: "texto de A", sucio: false };
    const docB = { ruta: "/proyecto/B.java", texto: "texto de B", base: "texto de B", sucio: true };
    globalThis.document = domMudo(area);
    pestanaMod.DOCUMENTOS.lista = [docA, docB];
    pestanaMod.DOCUMENTOS.activa = docA.ruta;
    const turno = pestanaMod.avanzarTurno();
    Historial.cargar = async () => { pestanaMod.avanzarTurno(); return null; };
    try {
      await pestanaMod.cargarDocumentoEnEditor(docB, docB.ruta, turno);
      if (area.value !== "texto de A") {
        mal("carga interrumpida: se volcó el buffer de B en el textarea (" + area.value + ")");
      }
      if (docB.texto !== "texto de B") {
        mal("carga interrumpida: el buffer en memoria de B se perdió (" + docB.texto + ")");
      }
      console.log("turno interrumpido: textarea=" + JSON.stringify(area.value) +
        ", buffer B=" + JSON.stringify(docB.texto));
    } finally {
      Historial.cargar = cargarOriginal;
      pestanaMod.DOCUMENTOS.lista = previaLista;
      pestanaMod.DOCUMENTOS.activa = previaActiva;
      pestanaMod.ARBOL.abiertos.clear();
      for (const ruta of previosAbiertos) pestanaMod.ARBOL.abiertos.add(ruta);
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
    }
  }

  // 2. guardar ajustes publica `guardado` (no `mutacion/guardar`) y con esa revisión la otra
  //    ventana recarga el manifiesto del espejo.
  {
    const previoDocumento = globalThis.document;
    const previaLista = pestanaMod.DOCUMENTOS.lista;
    const previaActiva = pestanaMod.DOCUMENTOS.activa;
    const refrescarOriginal = pestanaMod.hospedador.refrescar;
    const bytesOriginal = pestanaMod.hospedador.bytes;
    globalThis.document = domMudo(null);
    const publicados = [];
    let escrito = null;
    const nuevoTexto = manifestViejo.replace("com.x", "com.y");
    const docLocal = { ruta: rutaManifest, texto: manifestViejo, base: manifestViejo, revision: "rev-vieja" };
    const ajustes = crearAjustes({
      hospedador: {
        texto: async () => manifestViejo,
        escribir: async (_ruta, bytes) => { escrito = new TextDecoder().decode(bytes); return {}; },
      },
      rutaManifiesto: rutaManifest, conBloqueo: async (t) => t(),
      claveRevision: (r) => "rev:" + r, revisionActual: () => "rev-vieja",
      nuevaRevision: () => "rev-nueva", documentoDe: () => docLocal,
      DOCUMENTOS: { activa: null }, EDITOR: { poner() {} },
      renderPestanas() {}, refrescarArbol: async () => {},
      publicar: (m) => publicados.push(m), nota() {}, ajustesDelManifiesto, conAjustes,
    });
    await ajustes.guardarAjustes();
    const mensaje = publicados.find((m) => m.tipo === "guardado");
    if (!mensaje || mensaje.ruta !== rutaManifest || mensaje.revision !== "rev-nueva") {
      mal("ajustes no publicaron guardado con ruta y revisión: " + JSON.stringify(publicados));
    }
    if (publicados.some((m) => m.tipo === "mutacion" && m.accion === "guardar")) {
      mal("ajustes siguen publicando mutacion/guardar, que recibirRemoto ignora");
    }
    const leidas = [];
    const docRemoto = { ruta: rutaManifest, texto: null, base: manifestViejo,
      revision: "rev-vieja", sucio: false };
    pestanaMod.DOCUMENTOS.lista = [docRemoto];
    pestanaMod.DOCUMENTOS.activa = null;
    pestanaMod.hospedador.refrescar = async () => {};
    pestanaMod.hospedador.bytes = async (ruta) => {
      leidas.push(ruta);
      return new TextEncoder().encode(escrito || nuevoTexto);
    };
    try {
      if (mensaje) await pestanaMod.recibirRemoto({ ...mensaje, origen: "otra-ventana" });
      if (!leidas.includes(rutaManifest)) mal("recibirRemoto no recargó el manifiesto guardado");
      if (docRemoto.base !== escrito || docRemoto.revision !== "rev-nueva") {
        mal("la otra ventana no tomó la revisión nueva del manifiesto: " +
          JSON.stringify({ base: docRemoto.base, revision: docRemoto.revision }));
      }
      console.log("ajustes remotos: " + JSON.stringify(mensaje) + ", recargado=" + leidas.length);
    } finally {
      pestanaMod.hospedador.refrescar = refrescarOriginal;
      pestanaMod.hospedador.bytes = bytesOriginal;
      pestanaMod.DOCUMENTOS.lista = previaLista;
      pestanaMod.DOCUMENTOS.activa = previaActiva;
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
    }
  }

  // 3. la revisión se compara dentro del bloqueo: con una revisión ajena y el diálogo cancelado
  //    no se escribe; sin cambio de revisión sí se escribe.
  {
    const previoDocumento = globalThis.document;
    const previoWindow = globalThis.window;
    globalThis.document = domMudo(null);
    let escrituras = 0;
    const hacerAjustes = (revisionGuardada, confirmar) => crearAjustes({
      hospedador: {
        texto: async () => manifestViejo,
        escribir: async () => { escrituras++; return {}; },
      },
      rutaManifiesto: rutaManifest, conBloqueo: async (t) => t(),
      claveRevision: (r) => "rev:" + r, revisionActual: () => revisionGuardada,
      nuevaRevision: () => "rev-nueva",
      documentoDe: () => ({ ruta: rutaManifest, revision: "rev-local" }),
      DOCUMENTOS: { activa: null }, EDITOR: { poner() {} },
      renderPestanas() {}, refrescarArbol: async () => {},
      publicar() {}, nota() {}, ajustesDelManifiesto, conAjustes,
    });
    try {
      globalThis.window = { confirm: () => false };
      await hacerAjustes("rev-otra-ventana", false).guardarAjustes();
      if (escrituras !== 0) mal("ajustes escribió pese a revisión ajena y confirmación cancelada");
      await hacerAjustes("rev-local", false).guardarAjustes();
      if (escrituras !== 1) mal("ajustes no escribió con la revisión local sin cambios");
      console.log("revisión de ajustes: cancelada=0 escrituras, sin cambios=1 escritura");
    } finally {
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
      if (previoWindow === undefined) delete globalThis.window;
      else globalThis.window = previoWindow;
    }
  }

  // 4. dos `guardado` seguidos de la misma ruta no se solapan: el segundo espera al primero.
  {
    const previoDocumento = globalThis.document;
    const refrescarOriginal = pestanaMod.hospedador.refrescar;
    const bytesOriginal = pestanaMod.hospedador.bytes;
    const previaLista = pestanaMod.DOCUMENTOS.lista;
    const previaActiva = pestanaMod.DOCUMENTOS.activa;
    globalThis.document = domMudo(null);
    const doc = { ruta: rutaManifest, texto: null, base: manifestViejo,
      revision: "rev-vieja", sucio: false };
    pestanaMod.DOCUMENTOS.lista = [doc];
    pestanaMod.DOCUMENTOS.activa = null;
    let enVuelo = 0, maxEnVuelo = 0;
    pestanaMod.hospedador.refrescar = async () => {};
    pestanaMod.hospedador.bytes = async () => {
      enVuelo++;
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
      await Promise.resolve();
      enVuelo--;
      return new TextEncoder().encode(manifestViejo);
    };
    try {
      await Promise.all([
        pestanaMod.recibirRemoto({ tipo: "guardado", ruta: rutaManifest, revision: "r1", origen: "otra" }),
        pestanaMod.recibirRemoto({ tipo: "guardado", ruta: rutaManifest, revision: "r2", origen: "otra" }),
      ]);
      if (maxEnVuelo !== 1) mal("dos guardados remotos de la misma ruta se solaparon: " + maxEnVuelo);
      console.log("guardados remotos en cola: solapamiento máximo " + maxEnVuelo);
    } finally {
      pestanaMod.hospedador.refrescar = refrescarOriginal;
      pestanaMod.hospedador.bytes = bytesOriginal;
      pestanaMod.DOCUMENTOS.lista = previaLista;
      pestanaMod.DOCUMENTOS.activa = previaActiva;
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
    }
  }

  // 5. exportar con una pestaña sucia guarda primero: el zip no se queda sin ese cambio.
  {
    const previoDocumento = globalThis.document;
    const previoWindow = globalThis.window;
    const previaLista = pestanaMod.DOCUMENTOS.lista;
    const previaActiva = pestanaMod.DOCUMENTOS.activa;
    const previoSucio = pestanaMod.estadoPestana.sucio;
    const escribirOriginal = pestanaMod.hospedador.escribir;
    const arbolOriginal = pestanaMod.hospedador.arbol;
    const textoOriginal = pestanaMod.hospedador.texto;
    const bytesOriginal = pestanaMod.hospedador.bytes;
    const urlOriginal = URL.createObjectURL;
    const revocarOriginal = URL.revokeObjectURL;
    globalThis.document = domMudo(null);
    globalThis.window = { confirm: () => true };
    URL.createObjectURL = () => "blob:falso";
    URL.revokeObjectURL = () => {};
    const rutaSucia = pestanaMod.PROYECTO + "/src/X.java";
    const docSucio = { ruta: rutaSucia, texto: "class X {}", base: "", revision: "r0", sucio: true };
    pestanaMod.DOCUMENTOS.lista = [docSucio];
    pestanaMod.DOCUMENTOS.activa = null;
    pestanaMod.estadoPestana.sucio = false;
    let escrituras = 0;
    pestanaMod.hospedador.escribir = async () => { escrituras++; return {}; };
    pestanaMod.hospedador.arbol = async () => ({
      nodos: [{ ruta: rutaManifest }, { ruta: rutaSucia }],
    });
    pestanaMod.hospedador.texto = async () => manifestViejo;
    pestanaMod.hospedador.bytes = async (ruta) => new TextEncoder().encode(
      ruta === rutaManifest ? manifestViejo : "class X {}");
    try {
      await pestanaMod.exportarProyecto();
      if (escrituras !== 1) mal("exportar no guardó la pestaña sucia antes de empaquetar: " + escrituras);
      if (docSucio.sucio) mal("la pestaña sigue sucia después de exportar");
      console.log("exportar con pestaña sucia: " + escrituras + " escritura previa");
    } finally {
      pestanaMod.hospedador.escribir = escribirOriginal;
      pestanaMod.hospedador.arbol = arbolOriginal;
      pestanaMod.hospedador.texto = textoOriginal;
      pestanaMod.hospedador.bytes = bytesOriginal;
      URL.createObjectURL = urlOriginal;
      URL.revokeObjectURL = revocarOriginal;
      pestanaMod.DOCUMENTOS.lista = previaLista;
      pestanaMod.DOCUMENTOS.activa = previaActiva;
      pestanaMod.estadoPestana.sucio = previoSucio;
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
      if (previoWindow === undefined) delete globalThis.window;
      else globalThis.window = previoWindow;
    }
  }

  // 6. con el proyecto limpio no se pregunta: aunque `confirm` diga que no, se genera el zip.
  //    El diálogo de guardar no puede convertirse en un veto incondicional de la exportación.
  {
    const previoDocumento = globalThis.document;
    const previoWindow = globalThis.window;
    const previaLista = pestanaMod.DOCUMENTOS.lista;
    const previaActiva = pestanaMod.DOCUMENTOS.activa;
    const previoSucio = pestanaMod.estadoPestana.sucio;
    const escribirOriginal = pestanaMod.hospedador.escribir;
    const arbolOriginal = pestanaMod.hospedador.arbol;
    const textoOriginal = pestanaMod.hospedador.texto;
    const bytesOriginal = pestanaMod.hospedador.bytes;
    const urlOriginal = URL.createObjectURL;
    const revocarOriginal = URL.revokeObjectURL;
    globalThis.document = domMudo(null);
    let dialogos = 0, zips = 0, escrituras = 0;
    globalThis.window = { confirm: () => { dialogos++; return false; } };
    URL.createObjectURL = (blob) => {
      if (blob.type !== "application/zip") mal("el proyecto limpio no generó un zip");
      zips++;
      return "blob:falso";
    };
    URL.revokeObjectURL = () => {};
    pestanaMod.DOCUMENTOS.lista = [{ ruta: rutaManifest, texto: null, base: manifestViejo,
      revision: "r0", sucio: false }];
    pestanaMod.DOCUMENTOS.activa = null;
    pestanaMod.estadoPestana.sucio = false;
    pestanaMod.hospedador.escribir = async () => { escrituras++; return {}; };
    pestanaMod.hospedador.arbol = async () => ({ nodos: [{ ruta: rutaManifest }] });
    pestanaMod.hospedador.texto = async () => manifestViejo;
    pestanaMod.hospedador.bytes = async () => new TextEncoder().encode(manifestViejo);
    try {
      await pestanaMod.exportarProyecto();
      if (dialogos !== 0) mal("proyecto limpio: se preguntó aunque no hubiera cambios (" + dialogos + ")");
      if (escrituras !== 0) mal("proyecto limpio: se intentó guardar (" + escrituras + ")");
      if (zips !== 1) mal("proyecto limpio: no se generó el zip (" + zips + ")");
      console.log("exportar con proyecto limpio: " + zips + " zip, " + dialogos +
        " diálogos, " + escrituras + " escrituras");
    } finally {
      pestanaMod.hospedador.escribir = escribirOriginal;
      pestanaMod.hospedador.arbol = arbolOriginal;
      pestanaMod.hospedador.texto = textoOriginal;
      pestanaMod.hospedador.bytes = bytesOriginal;
      URL.createObjectURL = urlOriginal;
      URL.revokeObjectURL = revocarOriginal;
      pestanaMod.DOCUMENTOS.lista = previaLista;
      pestanaMod.DOCUMENTOS.activa = previaActiva;
      pestanaMod.estadoPestana.sucio = previoSucio;
      if (previoDocumento === undefined) delete globalThis.document;
      else globalThis.document = previoDocumento;
      if (previoWindow === undefined) delete globalThis.window;
      else globalThis.window = previoWindow;
    }
  }

  console.log("omitidos (no aplica, declarados): " + omitidos);
  console.log(fallos ? `PRUEBA FALLA: ${fallos} problemas` : "prueba: todo en orden");
  process.exit(fallos ? 1 : 0);
})();
