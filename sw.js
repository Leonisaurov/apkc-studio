// Service worker de apkc studio: cachea el shell para recargar sin red y, en hosts que no dejan
// fijar cabeceras de servidor (Surge, GitHub Pages), añade COOP/COEP a TODAS las respuestas del
// mismo origen, incluidas las que salen de la caché y la navegación inicial. Sin esas dos
// cabeceras no hay crossOriginIsolated, no hay createSyncAccessHandle y el fs que exige Go no
// arranca. index.html registra este worker y se recarga una vez cuando la página no está aislada.
const ALCANCE = new URL(self.registration.scope);
const PREFIJO_CACHE = "apkc-studio-" + encodeURIComponent(ALCANCE.pathname) + "-";
const CACHE = PREFIJO_CACHE + "__APKC_VERSION__";

const CABECERAS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  // En desarrollo se permite inline; tools/sitio.sh sustituye el marcador por los hashes SHA-256
  // de los <script> inline de index.html (§172), para que la página publicada no necesite
  // 'unsafe-inline'. Surge no deja fijar cabeceras, así que el SW las añade también aquí.
  "Content-Security-Policy": "__APKC_CSP__",
};

// Las respuestas que vienen de Cache no traen las cabeceras que pusimos al guardarlas: se añaden
// siempre al servir, no al cachear. Las peticiones de otro origen se descartan antes (no se pueden
// reescribir respuestas opacas), y la página no hace ninguna (regla 4 del repo).
// El host puede servir `/apkc.wasm.gz` con `content-encoding: gzip`: si esa cabecera se copia a una
// respuesta ya descomprimida al guardarla, el navegador intenta descomprimir dos veces y el wasm
// llega truncado. `content-length` y `etag` describen el fichero del host, no la copia de Cache.
function conCabeceras(respuesta) {
  if (!respuesta) return respuesta;
  const cabeceras = new Headers(respuesta.headers);
  for (const nombre of ["content-encoding", "content-length", "etag"]) cabeceras.delete(nombre);
  for (const [nombre, valor] of Object.entries(CABECERAS)) cabeceras.set(nombre, valor);
  return new Response(respuesta.body, {
    status: respuesta.status, statusText: respuesta.statusText, headers: cabeceras,
  });
}

// Cachear es un extra: si falla (cuota llena, respuesta no cacheable) la página sigue funcionando.
// Antes el `.catch(() => {})` se lo tragaba sin dejar rastro; ahora queda en la consola del SW.
function falloSilencioso(contexto, e) {
  console.warn("[apkc-sw] " + contexto + ": " + (e && e.message ? e.message : e));
}

// Integridad del par wasm/gz ANTES de meterlo en Cache. Sin manifiesto no se cachea: una copia
// truncada servida por cache-first es peor que no tener copia, porque el worker la descarta y
// tiene que bajar de la red de todos modos. La huella se calcula en un clon para no consumir el
// cuerpo que se entrega al navegador ni el que se guarda.
let promesaManifiesto = null;
function leerManifiesto() {
  if (!promesaManifiesto) {
    promesaManifiesto = fetch(new URL("./wasm-manifest.json", self.location.href).href,
      { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .catch((e) => { falloSilencioso("leer wasm-manifest.json", e); return null; });
  }
  return promesaManifiesto;
}
async function huella256(bytes) {
  if (!self.crypto || !self.crypto.subtle) return null;
  const resumen = await self.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(resumen)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function tipoWasm(ruta) {
  if (/\/apkc\.wasm\.gz$/.test(ruta)) return "gz";
  if (/\/apkc\.wasm$/.test(ruta)) return "plano";
  return null;
}
async function cacheable(respuesta, ruta) {
  const tipo = tipoWasm(ruta);
  if (!tipo) return true;
  const manifiesto = await leerManifiesto();
  if (!manifiesto) return false;
  const bytes = tipo === "gz" ? manifiesto.gzBytes : manifiesto.bytes;
  const sha = tipo === "gz" ? manifiesto.gzSha256 : manifiesto.sha256;
  if (!Number.isInteger(bytes) || !sha) return false;
  try {
    const paraMedir = respuesta.clone();
    const contenido = await paraMedir.arrayBuffer();
    if (contenido.byteLength !== bytes) return false;
    const huella = await huella256(contenido);
    return !!huella && huella === sha;
  } catch (e) {
    falloSilencioso("validar " + ruta, e);
    return false;
  }
}

// La versión del cache lleva fecha (apkc-studio-2026-11-22-...). Compararlas como texto pone
// «1.10» antes que «1.9»; se comparan los números y, si empatan, el texto.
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

// No cachea el jar del SDK ni el jar AOSP publicado (este se valida por SHA-256 antes de entrar en
// OPFS), los keystores ni el proyecto (OPFS no pasa por HTTP). El binario wasm
// y wasm_exec.js sí se intentan cachear en la instalación; si el host no los sirve, se cachean la
// primera vez que se usan.
//
// MISMA LISTA QUE servidor.js: al arrancar el servidor de desarrollo se comprueba que los dos
// precachean idéntico (antes cada uno tenía su copia y sw.js se quedó con 29 módulos menos). Incluye
// el grafo ESM completo: las entradas de index.html (`main.js`, `temas.js` y `offline.js`), todo lo
// que importan de forma estática o dinámica y la entrada del worker (`hospedador.js` y su
// `fs-fragmento.js`). Al añadir un módulo nuevo, actualizar SHELL en los dos ficheros.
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

const SOLO_RED = [
  /^\/android-jar(\/|$)/, /^\/android-jar-info$/, /^\/android-stub/, /^\/keystore/,
  /^\/apk-ejemplo$/, /^\/aab-ejemplo$/, /^\/apkc-test\.wasm$/,
  // el paquete de dependencias es estático y grande: se lee de la red en cada importación y no
  // se duplica en la caché del service worker (el artefacto va a OPFS)
  /^\/deps-index\.json$/, /^\/deps\//,
];

self.addEventListener("install", (evento) => {
  evento.waitUntil((async () => {
    // Secuencial: además de no precipitar la caché, deja que la página vea cómo crece el número
    // de entradas mientras espera el aislamiento (el velo lo refleja).
    const cache = await caches.open(CACHE);
    for (const ruta of SHELL) {
      // `cache.add` protestaba en consola ante cualquier 403 del servidor de desarrollo. Un
      // estático que falte no rompe la instalación: solo se guarda si la red respondió bien.
      try {
        const respuesta = await fetch(ruta);
        if (respuesta.ok && await cacheable(respuesta, ruta)) await cache.put(ruta, respuesta);
      } catch (e) {
        falloSilencioso("precachear " + ruta, e);
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys().then((claves) => {
      // Buscar en la versión anterior de este alcance da un
      // respaldo real si la instalación nueva se queda a medias o no hay red. Solo se guardan dos.
      const versiones = claves
        .filter((k) => k.startsWith(PREFIJO_CACHE))
        .sort(compararVersiones);
      const conservar = new Set([CACHE]);
      if (versiones.length > 1) conservar.add(versiones[versiones.length - 2]);
      return Promise.all(versiones.filter((k) => !conservar.has(k)).map((k) => caches.delete(k)));
    // `claim()` va dentro de waitUntil: hasta que resuelve, la página puede seguir sin
    // controlador aunque `navigator.serviceWorker.ready` ya haya resuelto. index.html espera el
    // `controllerchange` resultante antes de recargar; no recargar antes es lo que fija el aislamiento.
    }).then(() => self.clients.claim())
  );
});

// Limitar hasta las lecturas al scope: Cache Storage es compartido por origen.
async function buscarCache(peticion) {
  const claves = [CACHE, ...(await caches.keys())
    .filter((k) => k !== CACHE && k.startsWith(PREFIJO_CACHE))
    .sort(compararVersiones).reverse()];
  for (const clave of claves) {
    const respuesta = await caches.match(peticion, { cacheName: clave, ignoreSearch: true });
    if (respuesta) return respuesta;
  }
  return undefined;
}

self.addEventListener("fetch", (evento) => {
  const peticion = evento.request;
  if (peticion.method !== "GET") return;
  const url = new URL(peticion.url);
  if (url.origin !== ALCANCE.origin || !url.pathname.startsWith(ALCANCE.pathname)) return;
  const ruta = "/" + url.pathname.slice(ALCANCE.pathname.length);
  if (SOLO_RED.some((patron) => patron.test(ruta))) return;
  // `?directo=` pide explícitamente la red: la copia cacheada puede estar truncada y un
  // una consulta de caché con ignoreSearch la devolvería aunque la URL lleve otra query.
  if (url.searchParams.has("directo")) {
    evento.respondWith(fetch(peticion).then(conCabeceras));
    return;
  }

  // El shell y los módulos van a la red primero: así una actualización no se queda servida por
  // una caché vieja. La caché es el respaldo para cuando no hay red. El wasm y las imágenes sí
  // son cache-first porque son grandes y cambian poco.
  const redPrimero = peticion.mode === "navigate" || /\.(?:html|js|css|json)$/.test(url.pathname);
  if (redPrimero) {
    const documento = peticion.mode === "navigate" && ["consulta-copia.html", "editor-copia.html"]
      .includes(url.pathname.slice(ALCANCE.pathname.length))
      ? "./" + url.pathname.slice(ALCANCE.pathname.length) : "./index.html";
    evento.respondWith(
      fetch(peticion)
        .then((respuesta) => {
          if (respuesta && respuesta.ok) {
            const copia = respuesta.clone();
            const clave = peticion.mode === "navigate" ? documento : peticion;
            caches.open(CACHE).then((cache) => cache.put(clave, copia))
              .catch((e) => falloSilencioso("guardar en caché " + clave, e));
          }
          return conCabeceras(respuesta);
        })
        .catch(() => buscarCache(peticion)
          .then((cacheada) => cacheada || buscarCache(documento))
          .then((respuesta) => respuesta ? conCabeceras(respuesta) : Response.error()))
    );
    return;
  }

  evento.respondWith(
    buscarCache(peticion).then((cacheada) => {
      if (cacheada) return conCabeceras(cacheada);
      return fetch(peticion).then(async (respuesta) => {
        if (respuesta && respuesta.ok && await cacheable(respuesta, url.pathname)) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((cache) => cache.put(peticion, copia))
            .catch((e) => falloSilencioso("guardar en caché una respuesta de la red", e));
        }
        return conCabeceras(respuesta);
      });
    })
  );
});
