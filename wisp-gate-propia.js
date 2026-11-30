// La lista blanca del relay propio, decidida en un solo sitio y sin red: fijar la URL nunca basta.
// Hace falta que el escenario declare consentimiento; si no, el host se clasifica como ajeno y el
// gate por defecto sigue exigiendo cero peticiones y cero WebSockets fuera del origen. Lo consumen
// `prueba-pestana.js` y `prueba-sitio.js`; la clasificación de las URL observadas sigue en
// `wisp-gates.js`, que no se toca aquí.
//
//   APKC_WISP_URL_PROPIA=wss://wisp.dolci-vita.link/wisp/  fija el esquema y el host exactos (con
//                                                          puerto, si lo lleva), pero no autoriza
//                                                          por sí sola
//   APKC_WISP_CONSENTIMIENTO=1                             declara el opt-in del escenario
//
// Sin las dos a la vez, el tráfico hacia ese host cuenta como ajeno, igual que en la línea base
// medida con el aviso rechazado (40 peticiones, 0 fuera, 0 WebSockets). Un `http://` al mismo host
// TAMBIÉN cuenta como ajeno: el consentimiento se dio para un `wss://`, no para cualquier esquema.
import { urlRelayValida } from "./wisp.js";

// El par esquema//host exacto de la URL declarada, en minúsculas. Devuelve el host suelto no basta:
// `wisp-gates.js` compararía solo el host y un `http://wisp.dolci-vita.link/x` se colaría como
// local aunque el permiso fuera para `wss://wisp.dolci-vita.link/wisp/`. Se reutiliza la validación
// de la spec v1.2 de `wisp.js`: una URL rota, con credenciales, con consulta o con un esquema que
// no sea wss (o ws en localhost) no autoriza nada y no revienta el gate.
export function hostDeUrlPropia(url) {
  const texto = url == null ? "" : String(url);
  if (!texto || urlRelayValida(texto)) return "";
  try {
    const u = new URL(texto);
    return u.protocol.toLowerCase() + "//" + u.host.toLowerCase();
  } catch (e) { return ""; }
}

// `hosts` son los permitidos por otro motivo (los cuatro relays del modo externo, con esquema, o el
// propio origen del sitio, como host suelto). El relay propio se añade **solo** con consentimiento
// explícito y con su esquema. `consentimiento === true` evita que un texto suelto o un "0" abran
// el gate por accidente.
export function hostsPermitidos({ hosts = [], urlPropia = "", consentimiento = false } = {}) {
  const lista = [...new Set((hosts || []).map((h) => String(h).toLowerCase()))];
  if (consentimiento !== true) return lista;
  const propio = hostDeUrlPropia(urlPropia);
  if (propio && !lista.includes(propio)) lista.push(propio);
  return lista;
}

// Una sola declaración del opt-in, con un entorno explícito para poder falsificarla en node sin
// tocar `process.env`: así la prueba puede pedir «sin consentimiento» y «con consentimiento».
export function consentimientoDelEscenario(entorno = process.env) {
  return entorno.APKC_WISP_CONSENTIMIENTO === "1";
}
