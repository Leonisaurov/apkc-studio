// servidor de la pestaña: sin dependencias, para poder cargar apkc.wasm como módulo y usar
// OPFS. No es un servicio ni un backend del build: es lo mínimo para que el navegador trate
// la página como un origen seguro (file:// no deja importar workers ni crear access handles
// sincrónicos) y para que el binario wasm no acabe versionado en el repo.
//
// uso: sh -c 'APKC_WASM=$PREFIX/tmp/apkc-wasm.wasm node servidor.js [puerto]'
//   APKC_WASM   el binario wasm, construido con GOOS=js GOARCH=wasm (obligatorio)
//   GOROOT      de donde se saca wasm_exec.js (por defecto `go env GOROOT`)
//   STUDIO_HOST dirección de enlace (por defecto 127.0.0.1; 0.0.0.0 abre a la LAN)
//
// lo que sirve y por qué:
//   /                 studio/ (esta carpeta)
//   /apkc.wasm        el binario, con su mime correcto
//   /wasm_exec.js     el del GOROOT de quien corre: no se versiona (regla 2 del repo)
//   /android-jar      el android.jar del SDK local, si está instalado; no se versiona
//   /android-jar-info JSON con versión y tamaño del jar que encuentra (para la pestaña)
//   /android-stub.json   JSON del jar AOSP publicado (F3): versión, tamaño y SHA-256
//   /android-stub-34.jar el jar AOSP publicado, del mismo origen; sin ANDROID_STUB_JAR no está
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
// SITIO_DIR permite servir el paqueta empaquetado por tools/sitio.sh en vez del árbol de desarrollo.
// SIN_CABECERAS=1 simula un host estático que no pone COOP/COEP (Surge): la página tiene que
// conseguirlos ella sola con el service worker y una recarga.
const RAIZ_SITIO = process.env.SITIO_DIR || AQUI;
const PUERTO = Number(process.argv[2] || process.env.STUDIO_SERVIDOR_PORT || 8787);
const WASM = process.env.APKC_WASM || "";
let GOROOT = process.env.GOROOT || "";
if (!GOROOT) {
  try { GOROOT = execSync("go env GOROOT", { encoding: "utf8" }).trim(); } catch (e) { GOROOT = ""; }
}
const EJECUTA = path.join(GOROOT, "lib", "wasm", "wasm_exec.js");
// Preview con índice local: solo si DEPS_INDICE_LOCAL=1 se sirve el par que deja
// deps-index-local.mjs en ~/.cache/apkc-web/deps-index/sitio. Sin la variable el sitio sigue
// enseñando su estado real (publicado con el workflow deps-maven, o el 404 que falsifica
// prueba-pestana.js): este servidor no debe inventar dependencias donde no las hay.
const INDICE_LOCAL = process.env.DEPS_INDICE_LOCAL === "1"
  ? path.join(process.env.HOME || "", ".cache", "apkc-web", "deps-index", "sitio") : "";

// El android.jar no se puede versionar (26 MB y licencia de la SDK), pero sí se puede leer del
// SDK que ya está instalado en la máquina. Se busca en ANDROID_JAR, ANDROID_HOME, ANDROID_SDK_ROOT
// y ~/Android, **prefiriendo android-34**: es la API con la que la pestaña compila por defecto y la
// única cuya tabla de recursos es densa (el enlazador de Go no lee las tablas ralas de 35 y 36).
// La preferencia es por raíz, no por orden de raíces: primero se recogen TODAS las plataformas de
// TODAS las raíces; después se elige 34 en cualquier raíz y solo si no hay 34 se ordena por versión
// (de la más nueva a la más vieja). Antes se devolvía el 35 de ANDROID_HOME sin mirar el 34 de
// ~/Android, y la pestaña compilaba con la tabla rala. La página lo pide a su propio origen y lo
// guarda en OPFS: no sale ni una petición a Google desde la pestaña.
function jarDelSdk() {
  if (process.env.ANDROID_JAR && fs.existsSync(process.env.ANDROID_JAR)) return process.env.ANDROID_JAR;
  const raices = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.HOME ? path.join(process.env.HOME, "Android") : ""].filter(Boolean);
  const PREFERIDA = 34;
  const candidatos = [];
  for (const raiz of raices) {
    const plataformas = path.join(raiz, "platforms");
    if (!fs.existsSync(plataformas)) continue;
    let nombres;
    try { nombres = fs.readdirSync(plataformas); }
    catch (e) { continue; }
    for (const nombre of nombres) {
      const version = Number((/^android-(\d+)$/.exec(nombre) || [])[1]);
      if (!Number.isInteger(version)) continue;
      const jar = path.join(plataformas, nombre, "android.jar");
      if (fs.existsSync(jar)) candidatos.push({ jar, version });
    }
  }
  // Primera pasada global: la API preferida gana aunque esté en la última raíz de la lista.
  const preferidos = candidatos.filter((c) => c.version === PREFERIDA);
  if (preferidos.length) return preferidos[0].jar;
  // Segunda pasada: el resto, de la más nueva a la más vieja.
  candidatos.sort((a, b) => b.version - a.version);
  return candidatos.length ? candidatos[0].jar : null;
}

// F4: el sitio puede publicar el jar sintético de AOSP en su propio origen (F3 lo copia a
// sitio/android-stub-34.jar y escribe android-stub.json). ANDROID_STUB_JAR apunta al jar cuando se
// sirve el árbol de desarrollo o un worktree; si no está, se usa el fichero publicado en SITIO_DIR.
// El JSON es la fuente de la versión: el nombre `android-stub-34.jar` no encaja con el regex
// android-(\d+) que saca la API del jar de la SDK. Antes el JSON se leía siempre de RAIZ_SITIO aunque
// ANDROID_STUB_JAR sirviera otro jar: la página validaba el sha del JSON ajeno (pestana.js:3422-3428)
// y rechazaba un jar correcto. Ahora se busca primero el JSON al lado del jar elegido; si solo está
// el de RAIZ_SITIO, se miden bytes y SHA-256 del jar servido, se corrigen en la respuesta y se avisa
// una vez por pareja cuando el JSON describía otro fichero.
const AVISOS_STUB = new Set();

function jarDelStub() {
  const publicado = path.join(RAIZ_SITIO, "android-stub-34.jar");
  const jar = (process.env.ANDROID_STUB_JAR && fs.existsSync(process.env.ANDROID_STUB_JAR))
    ? process.env.ANDROID_STUB_JAR : publicado;
  if (!fs.existsSync(jar)) return null;
  const hermano = path.join(path.dirname(jar), "android-stub.json");
  const json = fs.existsSync(hermano) ? hermano : path.join(RAIZ_SITIO, "android-stub.json");
  if (!fs.existsSync(json)) return null;
  let info;
  try { info = JSON.parse(fs.readFileSync(json, "utf8")); }
  catch (e) { return null; }
  try {
    const bytes = fs.statSync(jar).size;
    const sha256 = crypto.createHash("sha256").update(fs.readFileSync(jar)).digest("hex");
    const bytesJson = Number(info.bytes);
    const difiereBytes = Number.isFinite(bytesJson) && info.bytes !== undefined && bytesJson !== bytes;
    const difiereSha = !!info.sha256 && String(info.sha256).toLowerCase() !== sha256;
    if (difiereBytes || difiereSha || !info.bytes || !info.sha256) {
      if (difiereBytes || difiereSha) {
        const clave = jar + "|" + String(info.sha256) + "|" + String(info.bytes);
        if (!AVISOS_STUB.has(clave)) {
          AVISOS_STUB.add(clave);
          console.warn("android-stub.json (" + json + ") describe otro jar que " + jar +
            ": se sirve sha256=" + sha256 + " (" + bytes + " bytes) en vez de " +
            (info.sha256 || "sin sha") + " (" + (info.bytes || "?") + " bytes)");
        }
      }
      // La página valida este hash antes de aceptar el jar: tiene que ser el del jar servido.
      info = { ...info, bytes, sha256 };
    }
  } catch (e) {
    // Sin poder medir el jar no se inventa una huella; el envío dará 500 más abajo.
  }
  return { jar, info };
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm", ".apk": "application/vnd.android.package-archive",
  ".aab": "application/octet-stream", ".idsig": "application/octet-stream",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".jar": "application/java-archive",
  ".aar": "application/octet-stream", ".pom": "text/xml; charset=utf-8",
};

// Lista blanca de estáticos. Servir todo el árbol filtraba el `.git`, las pruebas, las sondas,
// `e2e.sh`, el zip de pruebas y los índices `deps-*` de auditoría; con el enlace 0.0.0.0 eso
// quedaba a la vista de la LAN. Aquí entra solo lo que la página pide: el shell, los módulos que
// importa y sus datos. El wasm, `wasm_exec.js` y el jar tienen rutas propias más abajo y no pasan
// por esta lista.
const FICHEROS_SERVIBLES = new Set([
  "index.html", "consulta-copia.html", "consulta-copia.mjs", "consulta-copia.css", "lectura-proyecto-opfs.mjs", "proyecto-editable-opfs.mjs", "dependencias-copia.css", "biblioteca-apks-copia.html", "biblioteca-apks-copia.css", "biblioteca-apks-copia.mjs", "biblioteca-apks-registro.mjs", "inventario-apks-copia.mjs", "panel-inventario-apks-copia.mjs", "firma-release-copia.html", "firma-release-copia.css", "firma-release-copia.mjs", "firma-release-opfs.mjs", "archivo-release-copia.mjs", "panel-firma-release-copia.mjs", "dependencias-copia.html", "dependencias-copia.mjs", "proveedor-dependencias-copia.mjs", "catalogo-dependencias-copia.mjs", "inventario-dependencias-copia.mjs", "plan-activacion-dependencias.mjs", "editor-copia.html", "editor-copia.mjs", "panel-comandos-copia.mjs", "panel-ajustes-sdk-copia.mjs", "compile-sdk-proyecto.mjs", "borradores-uuid.mjs", "panel-borradores-uuid.mjs", "proveedor-editor-copia.mjs", "presencia-editor-renombre.mjs", "visor-png-copia.mjs", "ruta-archivo-copia.mjs", "diseno-copia.mjs", "recursos-diseno-copia.mjs", "arbol-archivos-copia.mjs", "inventario-copia.mjs", "buscador-archivos-copia.mjs", "busqueda-texto-copia.mjs", "indice-texto-copia.mjs", "reemplazo-lote-copia.mjs", "renombre-recurso-copia.mjs", "declaracion-recurso-copia.mjs", "declaracion-java-copia.mjs", "panel-declaracion-recurso-copia.mjs", "panel-esquema-copia.mjs", "esquema-codigo-copia.mjs", "plegado-codigo-copia.mjs", "panel-plegado-copia.mjs", "diagnostico-copia.mjs", "panel-diagnostico-copia.mjs", "diagnostico-build-copia.mjs", "panel-diagnostico-build-copia.mjs", "autocompletado-copia.mjs", "captura-sdk-completado.mjs", "panel-completado-copia.mjs", "formato-copia.mjs", "formato-java-copia.mjs", "division-editor-copia.mjs", "panel-formato-copia.mjs", "sesion-vista-editor.mjs", "editor-copia-opfs.mjs", "creacion-archivo-copia.mjs", "exportar-copia-opfs.mjs","zip-fuentes.mjs", "build-copia-opfs.mjs", "apk-copia-registro.mjs", "hospedador-copia.mjs", "emulador-copia.mjs", "actualizacion-apk-copia.mjs", "style.css", "manifest.webmanifest", "main.js", "proyectos-inicio.mjs", "cuota-almacenamiento.mjs", "temas.js", "offline.js",
  "app.js", "pestana.js", "vistas.js", "workspace-comandos.mjs", "servicio-build.mjs", "guardado-compilacion.mjs", "catalogo-sdk.mjs", "gestor-sdk.mjs",
  "documentos-proyecto.mjs", "documentos-adaptador.mjs", "documentos-editor.mjs", "documentos-pestana.mjs",
  "almacen-proyectos.mjs", "migracion-proyectos.mjs", "copia-proyecto-legacy.mjs", "panel-copias-proyecto.mjs",
  "diagnostico.js", "diagnostico-vivo.js",
  "consola.js", "registro-sesion.js", "editor.js", "autocompletado.js", "autocompletado-datos.js", "xml-editor.js",
  "recursos-proyecto.js", "busqueda.js", "ajustes.js", "historial.js", "fusion.js", "proyecto.js",
  "vista-previa.js", "vista-xml.js", "layout-editor.js", "previa-panel.js", "shared-emulator.mjs", "locale-app.js", "menu-app.js", "metodos-dex.mjs", "deps.js", "planes-dependencias.js", "indice-dependencias.js",
  "android-session.mjs", "android-superficie.mjs", "perfil-invitado.mjs", "preflight-perfil-studio.mjs", "permisos-simulados.mjs", "desplazamiento-guardado.mjs", "marco-guardado.mjs", "pantalla-marco.js", "android-reproductor.mjs", "campo-editable.js", "android-transporte-studio.mjs", "previa-compartida.mjs",
  "archivo-compartido.mjs", "panel-archivo-compartido.mjs", "archivo-compartido-studio.mjs",
  "deps-coordenada.js", "hospedador.js", "fs-fragmento.js", "ultima-apk.js",
  "idioma.js", "tt.js", "reparar.js", "paleta.js", "paneles.js", "permisos.js", "lienzo.js", "red-general.js",
  "instaladas.js", "instaladas-sesion.js", "launcher.js", "cas-wisp.js", "wisp.js",
  "wisp-gates.js", "wisp-gate-propia.js", "wisp-puente.js", "visor-recurso.js",
  "wisp-relays.json", "muestras.json", "wasm-manifest.json", "apkc.wasm.gz",
  "deps-index.json",
]);
// Los módulos de la página pueden llevar .js o .mjs con el mismo contrato ESM; se admiten las dos
// variantes de los nombres ya listados para que `nosniff` no tumbe un import por la extensión. Ningún
// fichero interno se cuela: `sonda-*.mjs`, `prueba-*.mjs` y `deps-index-local.mjs` no son variantes
// de un módulo permitido.
for (const nombre of [...FICHEROS_SERVIBLES]) {
  if (nombre.endsWith(".js")) FICHEROS_SERVIBLES.add(nombre.slice(0, -3) + ".mjs");
}
// Dos carpetas legítimas: los iconos del manifest y los artefactos que resuelve `deps.js`. Cada una
// se comprueba contra su propia raíz para que un `deps/../.git/config` no escape del subárbol.
const CARPETAS_SERVIBLES = new Set(["icons", "deps", "android-diseno"]);

function ficheroServible(rel) {
  if (rel.includes("\\") || rel.includes("\0")) return null;
  const partes = rel.split("/");
  if (partes.length === 1) {
    return FICHEROS_SERVIBLES.has(partes[0]) ? path.join(RAIZ_SITIO, partes[0]) : null;
  }
  if (!CARPETAS_SERVIBLES.has(partes[0])) return null;
  const raiz = path.join(RAIZ_SITIO, partes[0]);
  const dentro = path.normalize(path.join(raiz, ...partes.slice(1)));
  if (dentro !== raiz && !dentro.startsWith(raiz + path.sep)) return null;
  return dentro;
}

// LISTA ÚNICA DEL SHELL: el grafo ESM completo (entradas de index.html, todo lo que importan y la
// entrada del worker con su fs) más los datos y assets que la página necesita. El worker de
// desarrollo se genera desde aquí y sw.js lleva la misma lista: al arrancar se comprueban y se avisa
// si alguien añadió un módulo en un sitio pero no en el otro (§448: lo que no está en el SHELL
// desaparece sin red). Antes había dos copias distintas y sw.js se quedó con 29 módulos menos.
const SHELL = [
  "./", "./index.html", "./style.css", "./manifest.webmanifest",
  "./main.js", "./proyectos-inicio.mjs", "./cuota-almacenamiento.mjs", "./temas.js", "./offline.js",
  "./consulta-copia.html", "./consulta-copia.mjs", "./consulta-copia.css", "./lectura-proyecto-opfs.mjs", "./proyecto-editable-opfs.mjs",
  "./dependencias-copia.css", "./biblioteca-apks-copia.html", "./biblioteca-apks-copia.css", "./biblioteca-apks-copia.mjs", "./biblioteca-apks-registro.mjs", "./inventario-apks-copia.mjs", "./panel-inventario-apks-copia.mjs", "./firma-release-copia.html", "./firma-release-copia.css", "./firma-release-copia.mjs", "./firma-release-opfs.mjs", "./archivo-release-copia.mjs", "./panel-firma-release-copia.mjs", "./dependencias-copia.html", "./dependencias-copia.mjs", "./proveedor-dependencias-copia.mjs", "./catalogo-dependencias-copia.mjs", "./inventario-dependencias-copia.mjs", "./plan-activacion-dependencias.mjs", "./editor-copia.html", "./editor-copia.mjs", "./panel-comandos-copia.mjs", "./panel-ajustes-sdk-copia.mjs", "./compile-sdk-proyecto.mjs", "./borradores-uuid.mjs", "./panel-borradores-uuid.mjs", "./proveedor-editor-copia.mjs", "./presencia-editor-renombre.mjs", "./visor-png-copia.mjs", "./ruta-archivo-copia.mjs", "./diseno-copia.mjs", "./recursos-diseno-copia.mjs", "./arbol-archivos-copia.mjs", "./inventario-copia.mjs", "./buscador-archivos-copia.mjs", "./busqueda-texto-copia.mjs", "./indice-texto-copia.mjs", "./reemplazo-lote-copia.mjs", "./renombre-recurso-copia.mjs", "./declaracion-recurso-copia.mjs", "./declaracion-java-copia.mjs", "./panel-declaracion-recurso-copia.mjs", "./panel-esquema-copia.mjs", "./esquema-codigo-copia.mjs", "./plegado-codigo-copia.mjs", "./panel-plegado-copia.mjs", "./diagnostico-copia.mjs", "./panel-diagnostico-copia.mjs", "./diagnostico-build-copia.mjs", "./panel-diagnostico-build-copia.mjs", "./autocompletado-copia.mjs", "./captura-sdk-completado.mjs", "./panel-completado-copia.mjs", "./formato-copia.mjs", "./formato-java-copia.mjs", "./division-editor-copia.mjs", "./panel-formato-copia.mjs", "./sesion-vista-editor.mjs", "./editor-copia-opfs.mjs", "./creacion-archivo-copia.mjs", "./exportar-copia-opfs.mjs", "./zip-fuentes.mjs", "./build-copia-opfs.mjs", "./apk-copia-registro.mjs", "./hospedador-copia.mjs", "./emulador-copia.mjs", "./actualizacion-apk-copia.mjs",
  "./ajustes.js", "./app.js", "./autocompletado-datos.js", "./autocompletado.js",
  "./busqueda.js", "./cas-wisp.js", "./consola.js", "./deps-coordenada.js", "./deps.js", "./planes-dependencias.js", "./indice-dependencias.js",
  "./diagnostico-vivo.js", "./diagnostico.js", "./editor.js", "./fs-fragmento.js",
  "./fusion.js", "./historial.js", "./hospedador.js", "./idioma.js",
  "./instaladas-sesion.js", "./instaladas.js", "./launcher.js", "./layout-editor.js",
  "./lienzo.js", "./paleta.js", "./paneles.js", "./permisos.js", "./pestana.js",
  "./previa-panel.js", "./shared-emulator.mjs", "./locale-app.js", "./menu-app.js", "./metodos-dex.mjs", "./proyecto.js", "./recursos-proyecto.js", "./red-general.js",
  "./android-diseno/index.mjs", "./android-diseno/vista-xml.mjs", "./android-diseno/layout-editor.mjs",
  "./android-diseno/xml-editor.mjs", "./android-diseno/autocompletado-datos.mjs", "./android-diseno/geometria.mjs",
  "./android-session.mjs", "./android-superficie.mjs", "./perfil-invitado.mjs", "./preflight-perfil-studio.mjs", "./permisos-simulados.mjs", "./desplazamiento-guardado.mjs", "./marco-guardado.mjs", "./pantalla-marco.js", "./android-reproductor.mjs", "./campo-editable.js", "./android-transporte-studio.mjs", "./previa-compartida.mjs",
  "./archivo-compartido.mjs", "./panel-archivo-compartido.mjs", "./archivo-compartido-studio.mjs",
  "./registro-sesion.js", "./reparar.js", "./tt.js", "./ultima-apk.js",
  "./visor-recurso.js", "./vista-previa.js", "./vista-xml.js", "./vistas.js", "./workspace-comandos.mjs",
  "./almacen-proyectos.mjs", "./migracion-proyectos.mjs", "./copia-proyecto-legacy.mjs", "./panel-copias-proyecto.mjs",
  "./servicio-build.mjs", "./guardado-compilacion.mjs", "./catalogo-sdk.mjs", "./gestor-sdk.mjs",
  "./documentos-proyecto.mjs", "./documentos-adaptador.mjs", "./documentos-editor.mjs", "./documentos-pestana.mjs",
  "./wisp-puente.js", "./wisp.js", "./xml-editor.js",
  "./wisp-relays.json", "./muestras.json", "./apkc.wasm", "./wasm_exec.js",
  "./apkc.wasm.gz", "./wasm-manifest.json",
  "./icons/icon-192.png", "./icons/icon-512.png",
];

function comprobarShellDeSw() {
  try {
    const texto = fs.readFileSync(path.join(AQUI, "sw.js"), "utf8");
    const bloque = /const SHELL = \[([\s\S]*?)\n\];/.exec(texto);
    const lista = bloque ? [...bloque[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : null;
    if (!lista || JSON.stringify(lista) !== JSON.stringify(SHELL)) {
      console.warn("sw.js y servidor.js no precachean la misma lista: actualiza SHELL en los dos");
    }
  } catch (e) {
    console.warn("no se pudo comprobar el SHELL de sw.js: " + (e && e.message ? e.message : e));
  }
}

// El service worker de desarrollo. Se genera aquí para no versionar un fichero más ni depender de
// la sustitución de marcadores de tools/sitio.sh. Mismo contrato que sw.js (shell precacheado,
// COOP/COEP en todas las respuestas del mismo origen, jar/keystores/deps fuera de la caché) con
// dos diferencias deliberadas: la versión sale del wasm, así que cada reconstrucción instala una
// caché nueva; y el fetch es red-primero para todo —también el wasm y las imágenes—, de modo que
// lo recién construido nunca se sirve desde una copia vieja. La caché sigue siendo el respaldo
// que necesita el modo sin red de `prueba-pestana.js`/`e2e.sh`.
function serviceWorkerDeDesarrollo() {
  const est = fs.statSync(WASM);
  // tamaño + mtime: dos builds con el mismo tamaño pero otro contenido cambian de mtime, y una
  // reconstrucción cualquiera invalida la caché sin tocar el código del worker.
  const version = `apkc-studio-dev-${est.size}-${Math.floor(est.mtimeMs)}`;
  return String.raw`// service worker de desarrollo de apkc studio: generado por servidor.js, no se versiona.
const VERSION = "${version}";
const CACHE = VERSION;

const CABECERAS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
};
// Sin Content-Security-Policy a propósito: en desarrollo index.html lleva <script> inline sin
// hash y tools/sitio.sh solo sustituye el marcador __APKC_CSP__ al publicar. El resto de
// cabeceras del worker real sí van, y siempre al servir: las respuestas de Cache no las traen.

function conCabeceras(respuesta) {
  if (!respuesta) return respuesta;
  const cabeceras = new Headers(respuesta.headers);
  // Mismo recorte que sw.js: una cabecera content-encoding: gzip en una copia ya descomprimida
  // haría que el navegador volviera a descomprimir el wasm y lo diera por truncado.
  for (const nombre of ["content-encoding", "content-length", "etag"]) cabeceras.delete(nombre);
  for (const nombre of Object.keys(CABECERAS)) cabeceras.set(nombre, CABECERAS[nombre]);
  return new Response(respuesta.body, {
    status: respuesta.status, statusText: respuesta.statusText, headers: cabeceras,
  });
}

// La lista única está definida arriba en servidor.js y se inyecta aquí al generar el worker; es el
// mismo grafo ESM para los dos. Lo que no exista en el árbol de desarrollo se omite al cachear, sin
// romper la instalación.
const SHELL = ${JSON.stringify(SHELL, null, 2)};

const SOLO_RED = [
  /^\/android-jar/, /^\/android-stub/, /^\/keystore/, /^\/apk-ejemplo$/, /^\/aab-ejemplo$/,
  /^\/apkc-test\.wasm$/, /^\/deps-index\.json$/, /^\/deps\//,
];

// Copia de compararVersiones de sw.js (sw.js:41-58). El worker se genera aquí como un único
// literal String.raw y se sirve directamente, sin módulos ni un fichero nuevo que importar,
// así que no puede compartir la función del SW real: se duplica con el mismo criterio —los
// números se comparan como números y, si empatan, como texto— para que el respaldo conservado
// sea el penúltimo por versión y no el penúltimo léxico (999 pasa antes que 1000). Si cambia
// el comparador de sw.js, cambiar también aquí.
function compararVersiones(a, b) {
  const trozos = (v) => String(v).match(/\d+|\D+/g) || [];
  const A = trozos(a), B = trozos(b);
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const x = A[i], y = B[i];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d < 0 ? -1 : 1;
      continue;
    }
    return x < y ? -1 : 1;
  }
  return 0;
}

self.addEventListener("install", (evento) => {
  evento.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const ruta of SHELL) await cache.add(ruta).catch(() => { /* falta o no se pudo: se salta */ });
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(caches.keys().then((claves) => {
    // Se conserva la caché actual y la anterior, ordenadas por versión con el mismo comparador
    // que sw.js (no léxicamente): así la vieja es un respaldo real si la instalación nueva se
    // queda a medias o no hay red, también cuando el tamaño del wasm cambia de dígitos.
    const versiones = claves.filter((k) => k.indexOf("apkc-studio-") === 0).sort(compararVersiones);
    const conservar = new Set([CACHE]);
    if (versiones.length > 1) conservar.add(versiones[versiones.length - 2]);
    return Promise.all(claves.filter((k) => !conservar.has(k)).map((k) => caches.delete(k)));
  }).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (evento) => {
  const peticion = evento.request;
  if (peticion.method !== "GET") return;
  const url = new URL(peticion.url);
  if (url.origin !== self.location.origin) return;
  if (SOLO_RED.some((patron) => patron.test(url.pathname))) return;
  // ?directo pide la red explícitamente, igual que en el worker real.
  if (url.searchParams.has("directo")) {
    evento.respondWith(fetch(peticion).then(conCabeceras));
    return;
  }

  const documento = peticion.mode === "navigate" &&
    ["/consulta-copia.html", "/editor-copia.html"].includes(url.pathname) ? "." + url.pathname : "./index.html";

  // Red primero para todo, wasm incluido: la pestaña tiene que ver lo que acaba de construir.
  // Si la red falla, la copia cacheada (instalada o guardada en una carga anterior) responde.
  evento.respondWith(
    fetch(peticion).then((respuesta) => {
      if (respuesta && respuesta.ok) {
        const copia = respuesta.clone();
        const clave = peticion.mode === "navigate" ? documento : peticion;
        caches.open(CACHE).then((cache) => cache.put(clave, copia)).catch(() => {});
      }
      return conCabeceras(respuesta);
    }).catch(() => caches.match(peticion, { ignoreSearch: true })
      .then((cacheada) => cacheada || caches.match(documento))
      .then((respuesta) => respuesta ? conCabeceras(respuesta) : Response.error()))
  );
});
`;
}

if (!WASM || !fs.existsSync(WASM)) {
  console.error("falta APKC_WASM apuntando a un binario wasm construido, por ejemplo:");
  console.error("  sh -c 'cd ../apkc && GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -o \"$PREFIX/tmp/apkc-wasm.wasm\" .'");
  process.exit(2);
}
if (!fs.existsSync(EJECUTA)) {
  console.error("no hay wasm_exec.js en " + EJECUTA + " (GOROOT mal); con GOROOT= lo señalas tú");
  process.exit(2);
}
comprobarShellDeSw();

const servidor = http.createServer((req, res) => {
  // el aislamiento es lo que abre OPFS (createSyncAccessHandle); sin estas dos cabeceras la página
  // carga, el worker arranca y el fs se cae en el primer handle. En modo SIN_CABECERAS se omiten
  // a propósito para comprobar que el service worker de la propia página las pone.
  if (!process.env.SIN_CABECERAS) {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
  }
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    return void res.end("método no permitido\n");
  }
  let ruta;
  try { ruta = decodeURIComponent((req.url || "/").split("?")[0]); }
  catch (e) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return void res.end("URL mal formada\n");
  }
  let fichero = null, cuerpo = null;
  // Desarrollo: el service worker de producción cachea el wasm y lleva una versión fija, así que
  // una reconstrucción local nunca llegaba a la pestaña (medido: la página pedía el hash nuevo y
  // el worker servía el de la primera build). Aquí se sirve un worker con el mismo contrato que
  // `sw.js` —precarga el shell, pone COOP/COEP en todas las respuestas y deja fuera el jar, los
  // keystores y deps— pero con la versión sacada del binario y red-primero para todo: el wasm
  // recién construido siempre se sirve nuevo y la caché queda como respaldo sin red.
  // Define SW_REAL=1 para probar el service worker verdadero.
  if (ruta === "/sw.js" && !process.env.SW_REAL) {
    const script = serviceWorkerDeDesarrollo();
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return void res.end(req.method === "HEAD" ? undefined : script);
  }
  if (ruta === "/apkc.wasm") {
    fichero = WASM;
  } else if (ruta === "/wasm_exec.js") {
    fichero = EJECUTA;
  } else if (ruta === "/apkc-test.wasm" && process.env.APKC_TEST_WASM && fs.existsSync(process.env.APKC_TEST_WASM)) {
    fichero = process.env.APKC_TEST_WASM;                  // la suite, conducida desde la pestaña
  } else if (ruta === "/apk-ejemplo" && process.env.APK_EJEMPLO && fs.existsSync(process.env.APK_EJEMPLO)) {
    fichero = process.env.APK_EJEMPLO;                     // solo para la prueba de la pestaña
  } else if (ruta === "/aab-ejemplo" && process.env.AAB_EJEMPLO && fs.existsSync(process.env.AAB_EJEMPLO)) {
    fichero = process.env.AAB_EJEMPLO;                     // idem: el .aab de la prueba
  } else if (ruta === "/keystore-ejemplo" && process.env.KS_EJEMPLO && fs.existsSync(process.env.KS_EJEMPLO)) {
    fichero = process.env.KS_EJEMPLO;                      // idem: el keystore de debug del sitio
  } else if (ruta === "/keystore-release" && process.env.KS_RELEASE && fs.existsSync(process.env.KS_RELEASE)) {
    fichero = process.env.KS_RELEASE;                      // el de release, de usar y tirar: contraseña y alias conocidos
  } else if (ruta === "/android-stub.json") {
    const stub = jarDelStub();
    if (!stub) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("no hay android stub publicado; usa el SDK local o el selector de fichero\n");
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return void res.end(JSON.stringify(stub.info));
  } else if (ruta === "/android-stub-34.jar") {
    const stub = jarDelStub();
    if (!stub) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("no hay android stub publicado\n");
    }
    fichero = stub.jar;                                     // el jar AOSP, servido por el mismo origen
  } else if (ruta === "/android-jar-info") {
    const stub = jarDelStub();
    if (stub) {
      // La versión sale del JSON: `android-stub-34.jar` no lleva el prefijo android-34 que el
      // regex de abajo espera en la ruta de la SDK, y daría null.
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return void res.end(JSON.stringify({
        disponible: true, version: Number(stub.info.version) || null,
        bytes: stub.info.bytes || fs.statSync(stub.jar).size,
        sha256: stub.info.sha256 || "", origen: stub.info.origen || "AOSP",
      }));
    }
    const jar = jarDelSdk();
    const version = jar ? Number((/android-(\d+)/.exec(path.basename(path.dirname(jar))) || [])[1]) : null;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return void res.end(JSON.stringify({
      disponible: !!jar, version, bytes: jar ? fs.statSync(jar).size : 0,
    }));
  } else if (ruta === "/android-jar") {
    const stub = jarDelStub();
    if (stub) {
      fichero = stub.jar;                                   // el jar AOSP publicado, mismo origen
    } else {
      const jar = jarDelSdk();
      if (!jar) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return void res.end("no hay android.jar del SDK local; usa el selector de fichero o tools/entorno.sh jar\n");
      }
      fichero = jar;                                        // el jar del SDK, por su origen: la pestaña no habla con nadie más
    }
  } else if (INDICE_LOCAL && ruta === "/deps-index.json") {
    // Ejemplo local generado por deps-index-local.mjs, no la salida del workflow deps-maven del
    // sitio publicado. El propio JSON lo dice en `origen`; se sirve tal cual, sin reescribirlo.
    const indice = path.join(INDICE_LOCAL, "deps-index.json");
    if (!fs.existsSync(indice)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("no hay índice local: genera el par con deps-index-local.mjs\n");
    }
    fichero = indice;
  } else if (INDICE_LOCAL && ruta.startsWith("/deps/")) {
    // Mismo arraigo que los estáticos, pero dentro de `sitio/deps/`: un `..` no puede sacar el
    // artefacto del par generado ni leer otro sitio del disco.
    const raiz = path.join(INDICE_LOCAL, "deps");
    const rel = ruta.slice("/deps/".length);
    const dentro = path.normalize(path.join(raiz, rel));
    if (rel.includes("\\") || (dentro !== raiz && !dentro.startsWith(raiz + path.sep))) {
      res.writeHead(403); return void res.end("fuera\n");
    }
    if (!fs.existsSync(dentro) || fs.statSync(dentro).isDirectory()) {
      res.writeHead(404); return void res.end("no existe\n");
    }
    fichero = dentro;
  } else {
    // La barra inicial no cuenta y `/` es el index: la lista blanca trabaja con rutas relativas.
    const rel = ruta.replace(/^\/+/, "") || "index.html";
    const permitido = ficheroServible(rel);
    if (!permitido) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("fuera de la lista blanca\n");
    }
    if (!fs.existsSync(permitido) || fs.statSync(permitido).isDirectory()) {
      res.writeHead(404); return void res.end("no existe\n");
    }
    fichero = permitido;
  }
  try { cuerpo = fs.readFileSync(fichero); }
  catch (e) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    return void res.end("no se pudo leer " + path.basename(fichero) + "\n");
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(fichero)] || "application/octet-stream" });
  res.end(req.method === "HEAD" ? undefined : cuerpo);
});

const HOST = process.env.STUDIO_HOST || "127.0.0.1";
servidor.listen(PUERTO, HOST, () => {
  const jar = jarDelSdk();
  console.log(`apkc-studio en http://${HOST}:${PUERTO}/ (wasm: ${WASM})`);
  console.log(jar
    ? `android.jar del SDK local: ${jar} (${fs.statSync(jar).size} bytes)`
    : "sin android.jar local: usa el selector de fichero o tools/entorno.sh jar");
  if (INDICE_LOCAL) {
    console.log(`índice de dependencias: ejemplo local desde ${INDICE_LOCAL} ` +
      "(deps-index-local.mjs; no es salida del workflow deps-maven)");
  }
});
