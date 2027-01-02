// Service worker de apkc studio: cachea el shell para recargar sin red y, en hosts que no dejan
// fijar cabeceras de servidor (Surge, GitHub Pages), añade COOP/COEP a TODAS las respuestas del
// mismo origen, incluidas las que salen de la caché y la navegación inicial. Sin esas dos
// cabeceras no hay crossOriginIsolated, no hay createSyncAccessHandle y el fs que exige Go no
// arranca. index.html registra este worker y se recarga una vez cuando la página no está aislada.
const VERSION = "__APKC_VERSION__";
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const CACHE_PREFIX = "apkc-studio-scope-" + encodeURIComponent(SCOPE_PATH) + "-";
const CACHE = CACHE_PREFIX + VERSION;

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
  "./main.js", "./temas.js", "./offline.js",
  "./almacen-proyectos.mjs", "./migracion-proyectos.mjs",
  "./ajustes.js", "./app.js", "./autocompletado-datos.js", "./autocompletado.js",
  "./archivo-compartido.mjs", "./archivo-compartido-studio.mjs", "./panel-archivo-compartido.mjs",
  "./catalogo-sdk.mjs", "./compile-sdk-proyecto.mjs", "./sdk-instalado.mjs", "./sesion-vista-editor.mjs",
  "./busqueda.js", "./cas-wisp.js", "./consola.js", "./deps-coordenada.js", "./deps.js",
  "./diagnostico-vivo.js", "./diagnostico.js", "./editor.js", "./fs-fragmento.js", "./integridad-wasm.js",
  "./fusion.js", "./historial.js", "./hospedador.js", "./bluetooth-radio-cliente.mjs", "./red-local-virtual-cliente.mjs", "./idioma.js",
  "./copia-proyecto-legacy.mjs", "./lectura-proyecto-opfs.mjs", "./proyecto-editable-opfs.mjs",
  "./documentos-proyecto.mjs",
  "./panel-copias-proyecto.mjs", "./editor-copia.html", "./editor-copia.mjs",
  "./editor-copia-opfs.mjs", "./documentos-editor.mjs", "./documentos-adaptador.mjs",
  "./documentos-pestana.mjs", "./consulta-copia.html", "./consulta-copia.mjs",
  "./consulta-copia.css", "./zip-fuentes.mjs", "./build-copia-opfs.mjs",
  "./hospedador-copia.mjs", "./apk-copia-registro.mjs", "./servicio-build.mjs",
  "./laboratorio-bluetooth.html", "./laboratorio-bluetooth.css", "./laboratorio-bluetooth.mjs", "./laboratorio-entornos.mjs", "./multi-emulador.mjs", "./bluetooth-radio-virtual.mjs", "./red-local-virtual.mjs",
  "./exportar-copia-opfs.mjs", "./emulador-copia.mjs", "./android-superficie.mjs",
  "./android-transporte-studio.mjs", "./android-session.mjs", "./shared-emulator.mjs",
  "./android-diseno/vista-xml.mjs", "./android-diseno/index.mjs",
  "./android-diseno/geometria.mjs", "./android-diseno/layout-editor.mjs",
  "./android-diseno/xml-editor.mjs", "./android-diseno/autocompletado-datos.mjs",
  "./instaladas-sesion.js", "./instaladas.js", "./launcher.js", "./layout-editor.js",
  "./lienzo.js", "./paleta.js", "./paneles.js", "./permisos.js", "./pestana.js", "./listener-source-map.js",
  "./previa-panel.js", "./metodo-exacto-studio.js", "./metodos-dex.mjs", "./proyecto.js", "./recursos-proyecto.js", "./red-general.js",
  "./registro-sesion.js", "./reparar.js", "./tt.js", "./ultima-apk.js",
  "./visor-recurso.js", "./vista-previa.js", "./vista-xml.js", "./vistas.js",
  "./wisp-puente.js", "./wisp.js", "./xml-editor.js",
  "./wisp-relays.json", "./muestras.json", "./apkc.wasm", "./wasm_exec.js",
  "./apkc.wasm.gz", "./wasm-manifest.json", "./rutas.js",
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
      // Solo se consulta esta aplicación y su ámbito: nunca se borra ni se reutiliza una caché ajena.
      const versiones = claves
        .filter((k) => k.indexOf(CACHE_PREFIX) === 0)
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

self.addEventListener("fetch", (evento) => {
  const peticion = evento.request;
  if (peticion.method !== "GET") return;
  const url = new URL(peticion.url);
  if (url.origin !== self.location.origin) return;
  const rutaRelativa = "/" + url.pathname.slice(SCOPE_PATH.length).replace(/^\/+/, "");
  if (SOLO_RED.some((patron) => patron.test(rutaRelativa))) return;
  // `?directo=` pide explícitamente la red: la copia cacheada puede estar truncada y un
  // `caches.match(..., { ignoreSearch: true })` la devolvería aunque la URL lleve otra query.
  if (url.searchParams.has("directo")) {
    evento.respondWith(fetch(peticion).then(conCabeceras));
    return;
  }

  // El shell y los módulos van a la red primero: así una actualización no se queda servida por
  // una caché vieja. La caché es el respaldo para cuando no hay red. El wasm y las imágenes sí
  // son cache-first porque son grandes y cambian poco.
  const navegacion = peticion.mode === "navigate";
  const redPrimero = navegacion || /\.(?:html|js|css|json)$/.test(url.pathname);
  if (redPrimero) {
    // Cada documento HTML del shell tiene identidad propia. En particular, abrir
    // un editor UUID no debe sustituir index.html ni la consulta de otra copia.
    // Solo las rutas estáticas conocidas se normalizan sin fragmento/query.
    const documentos = new Map([
      ["/", "./index.html"], ["/index.html", "./index.html"],
      ["/editor-copia.html", "./editor-copia.html"],
      ["/consulta-copia.html", "./consulta-copia.html"],
      ["/laboratorio-bluetooth.html", "./laboratorio-bluetooth.html"],
    ]);
    const nombre = navegacion ? documentos.get(rutaRelativa) : null;
    const clave = navegacion ? (nombre ? new URL(nombre, self.registration.scope).href : null) : peticion;
    evento.respondWith(
      caches.open(CACHE).then((cache) => fetch(peticion)
        .then(async (respuesta) => {
          if (respuesta && respuesta.ok && clave) {
            try { await cache.put(clave, respuesta.clone()); }
            catch (e) { falloSilencioso("guardar en caché " + clave, e); }
          }
          return conCabeceras(respuesta);
        })
        .catch(async () => {
          const cacheada = clave ? await cache.match(clave, { ignoreSearch: !navegacion }) : null;
          // Un recurso o ruta desconocidos sin red no se disfrazan de la portada.
          return conCabeceras(cacheada || new Response("Recurso no disponible sin conexión.", {
            status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
          }));
        }))
    );
    return;
  }

  evento.respondWith(
    caches.open(CACHE).then((cache) => cache.match(peticion, { ignoreSearch: true }).then((cacheada) => {
      if (cacheada) return conCabeceras(cacheada);
      return fetch(peticion).then(async (respuesta) => {
        if (respuesta && respuesta.ok && await cacheable(respuesta, url.pathname)) {
          const copia = respuesta.clone();
          cache.put(peticion, copia).catch((e) => falloSilencioso("guardar en caché una respuesta de la red", e));
        }
        return conCabeceras(respuesta);
      });
    }))
  );
});
