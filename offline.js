// Registro del service worker. Solo en http(s): file:// no tiene SW y los módulos tampoco.
// La política `apkc-sw` se crea en el script inline de index.html en la PRIMERA carga, cuando el
// origen aún no está aislado; en la segunda (crossOriginIsolated) ese IIFE sale antes y la política
// no existe en este documento. Por eso el módulo la obtiene o la crea por su cuenta: registrar con
// una cadena lanzaría TypeError bajo `require-trusted-types-for 'script'` y el SW viejo —que inyecta
// una CSP antigua— nunca se sustituiría. Sin política no se registra nada y se avisa.
function politicaDelSw() {
  if (typeof trustedTypes === "undefined" || !trustedTypes.createPolicy) return null;
  // El script inline de index.html publica aquí su política: consultarla ANTES evita crearla dos
  // veces en el mismo documento (Chromium 156 no expone getPolicy y sale allow-duplicates).
  if (window.__apkcSwPolicy) return window.__apkcSwPolicy;
  // `getPolicy` no está en todos los motores (en este Chromium solo se expone `createPolicy`).
  if (typeof trustedTypes.getPolicy === "function") {
    try {
      const existente = trustedTypes.getPolicy("apkc-sw");
      if (existente) {
        window.__apkcSwPolicy = existente;
        return existente;
      }
    } catch (e) {
      return null; // la API rechaza nombres no válidos: no hay política utilizable
    }
  }
  try {
    const politica = trustedTypes.createPolicy("apkc-sw", {
      createScriptURL(cadena) {
        if (String(cadena).indexOf("./sw.js?v=") !== 0) {
          throw new Error("URL de service worker inesperada");
        }
        return cadena;
      },
    });
    window.__apkcSwPolicy = politica;
    return politica;
  } catch (e) {
    // El nombre ya está tomado y este motor no permite recuperarlo: no hay cadena de reserva.
    return null;
  }
}

function yaRecargado() {
  try { return sessionStorage.getItem("apkc-coi-reintento") === "1"; }
  catch (e) { return false; }
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    // En la primera carga el script inline de index.html ya registró el SW con su política. Crear
    // `apkc-sw` aquí otra vez deja en la consola una violación de CSP por nombre duplicado.
    if (!crossOriginIsolated && !yaRecargado()) return;
    const politica = politicaDelSw();
    if (!politica) {
      // En la primera carga el script inline ya registró el SW con su propia política; solo
      // avisamos cuando el documento ya está aislado, donde ese script no vuelve a registrarlo.
      if (crossOriginIsolated) {
        console.warn("sin service worker: no se pudo obtener la política apkc-sw");
      }
      return;
    }
    navigator.serviceWorker.register(politica.createScriptURL("./sw.js?v=__APKC_VERSION__"),
      { scope: new URL("./", import.meta.url).pathname, updateViaCache: "none" }).catch((e) => {
        // no es un fallo de la app: si el host no sirve sw.js, la página sigue en línea
        console.warn("sin service worker:", e && e.message ? e.message : e);
      });
  });
}
