// Rutas públicas de la aplicación: el sitio puede vivir en la raíz o bajo /apkc-web/.
const BASE_SITIO = new URL("./", import.meta.url);

export function urlSitio(ruta) {
  return new URL(String(ruta == null ? "" : ruta).replace(/^\/+/, ""), BASE_SITIO).href;
}

export function rutaSitio(ruta) {
  return new URL(String(ruta == null ? "" : ruta).replace(/^\/+/, ""), BASE_SITIO).pathname;
}
