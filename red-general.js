// Botón de red general de apkc-studio. Una URL pública se pide por el relay general de WISP
// solo después de que la persona acepte su propio aviso: este módulo no guarda respuestas, no
// consulta localStorage para leerlas y no habla WISP ni TLS (el framing vive en el núcleo de Go).
//
// Contrato del núcleo: `nucleo.obtenerGeneral({version, nivel, relay, url})` devuelve —o lanza— una
// respuesta con la forma de `respuestaRedWisp` del intérprete. El núcleo es quien abre el WebSocket
// al relay (`ConectarWISP` en Go); aquí solo se decide cuándo se le permite hacerlo. El bundle de CAs
// NO viaja en ese objeto: se escribe en OPFS y `wisp-general-get` lo lee de ahí. La URL se reescribe
// aquí siempre con la que se pidió, venga o no en la salida.

import { CONTRATO_NUCLEO, URL_RELAY_GENERAL, prepararCASOficial } from "./wisp.js";
import { RUTA_ULTIMA_APK } from "./ultima-apk.js";

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const MARCA_WISP_GET = "APKC_WISP_GET:";

// Ni una IP literal ni un nombre de loopback se piden: ni IPv4, ni IPv6, ni `localhost`, ni
// cualquier subdominio de `localhost` (que el resolvedor del relay también resuelve a 127.0.0.1).
// Todos los puntos finales y las mayúsculas se normalizan antes de decidir: quitar solo el último
// punto deja colar `foo.localhost..` y `127.0.0.1..`, que el resolvedor del relay sigue tomando por
// loopback. El relay general solo autoriza hosts públicos por TLS en el puerto 443, y esto se
// comprueba antes del consentimiento.
export function esIpLiteral(hostname) {
  const host = String(hostname == null ? "" : hostname)
    .trim().replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return true;
  if (IPV4.test(host)) return host.split(".").every((parte) => Number(parte) >= 0 && Number(parte) <= 255);
  return host.includes(":");
}

// Devuelve "" si la URL es pedible por el túnel general, o el motivo por el que se rechaza. No se
// admiten credenciales, consulta ni fragmento: la petición tiene que ser exactamente la que se
// escribe en `APKC_RED_RESPUESTAS`, sin normalizaciones escondidas.
export function urlGeneralValida(url) {
  const texto = String(url == null ? "" : url).trim();
  if (!texto) return "escribe la URL https que quieres pedir";
  if (/\s/.test(texto)) return "la URL no admite espacios";
  if (texto.includes("?") || texto.includes("#")) {
    return "la URL no admite «?» ni «#»; recibida " + JSON.stringify(texto);
  }
  let analizada;
  try { analizada = new URL(texto); }
  catch (e) { return "la URL no se puede analizar: " + JSON.stringify(texto); }
  if (analizada.protocol !== "https:") return "la URL tiene que usar https:// (no " + analizada.protocol + ")";
  if (analizada.username || analizada.password) return "la URL no admite credenciales de usuario";
  if (esIpLiteral(analizada.hostname)) return "la URL no admite IP literales ni localhost: " + analizada.hostname;
  const etiquetas = analizada.hostname.split(".").filter(Boolean);
  if (etiquetas.length < 2) return "el host necesita al menos dos etiquetas: " + analizada.hostname;
  if (analizada.port && analizada.port !== "443") {
    return "el puerto tiene que ser 443 o estar ausente; recibido " + analizada.port;
  }
  return "";
}

// La forma de fallo del intérprete es `red-sin-respuesta:` con código 0: nunca un 200 inventado.
export function sinRespuesta(url, motivo) {
  return {
    url: String(url || ""),
    estado: "red-sin-respuesta: " + String(motivo || ""),
    codigo: 0,
    cabeceras: {},
    cuerpo: "",
  };
}

function normalizarRespuesta(crudo, url) {
  let dato = crudo;
  if (typeof dato === "string") {
    const texto = dato.trim();
    const plano = texto.startsWith(MARCA_WISP_GET) ? texto.slice(MARCA_WISP_GET.length) : texto;
    try { dato = JSON.parse(plano); }
    catch (e) { return sinRespuesta(url, "la respuesta del núcleo no es JSON"); }
  }
  if (Array.isArray(dato)) dato = dato[0];
  if (!dato || typeof dato !== "object" || Array.isArray(dato)) {
    return sinRespuesta(url, "el núcleo no devolvió una respuesta con forma de registro");
  }
  const codigo = Number(dato.codigo);
  if (!Number.isInteger(codigo)) return sinRespuesta(url, "el núcleo no devolvió un código numérico");
  const cabeceras = dato.cabeceras && typeof dato.cabeceras === "object" && !Array.isArray(dato.cabeceras)
    ? dato.cabeceras : {};
  // La URL es la que pidió la persona, no la que diga el transporte: así cada entrada del payload
  // adjudica la respuesta a su petición exacta.
  return {
    url,
    estado: String(dato.estado || ""),
    codigo,
    cabeceras,
    cuerpo: String(dato.cuerpo == null ? "" : dato.cuerpo),
  };
}

// La puerta. Sin consentimiento no se llama al núcleo y, por tanto, no se abre ningún socket.
export async function pedirRedGeneral({ url, wisp, nucleo } = {}) {
  const destino = String(url == null ? "" : url).trim();
  const problema = urlGeneralValida(destino);
  if (problema) throw new Error(problema);
  if (!wisp || typeof wisp.asegurarDecision !== "function" || typeof wisp.relayActual !== "function") {
    throw new Error("no hay panel WISP que pueda pedir el consentimiento general");
  }
  const aceptado = await wisp.asegurarDecision("general");
  if (!aceptado) return sinRespuesta(destino, "consentimiento general rechazado en el diálogo");
  const relay = wisp.relayActual("general");
  if (relay !== URL_RELAY_GENERAL) {
    throw new Error("el panel devolvió un relay general distinto del declarado: " + JSON.stringify(relay));
  }
  if (!nucleo || typeof nucleo.obtenerGeneral !== "function") {
    throw new Error("este núcleo no tiene obtenerGeneral: no se abre el relay general");
  }
  let crudo;
  try {
    crudo = await nucleo.obtenerGeneral({
      version: CONTRATO_NUCLEO, nivel: "general", relay, url: destino,
    });
  } catch (e) {
    return sinRespuesta(destino, String(e && e.message ? e.message : e));
  }
  return normalizarRespuesta(crudo, destino);
}

// Copia plana y congelada de la petición. Cada campo se lee y se convierte a texto una sola vez,
// así que ni un getter ni un `toString()` mutable pueden cambiar lo validado entre la puerta y el
// `APKC_WISP_REQ` que se entrega al núcleo: la validación y el env comparten esta misma copia.
function instantaneaGeneral(peticion) {
  return Object.freeze({
    version: String(peticion.version),
    nivel: String(peticion.nivel),
    relay: String(peticion.relay),
    url: String(peticion.url),
  });
}

// `obtenerGeneral` es una superficie pública: cualquiera podría construir el objeto a mano y
// pedirle un nivel ajeno, un relay ajeno o una IP literal. El núcleo de Go vuelve a comprobarlo,
// pero el puente no debe escribir el bundle ni ejecutar el comando con esos datos. Las dos claves
// de consentimiento viven en `wisp.js` (`apkc-studio/wisp` para Maven y `apkc-studio/wisp/general`
// para internet) y no se mezclan: exigir el nivel literal «general» es lo que impide que el
// permiso Maven autorice este túnel. Devuelve "" si la petición es pedible, o el motivo.
export function validarPeticionGeneral(peticion) {
  if (!peticion || typeof peticion !== "object" || Array.isArray(peticion)) {
    return "la petición general no es un registro";
  }
  const datos = instantaneaGeneral(peticion);
  if (datos.version !== CONTRATO_NUCLEO) {
    return "contrato WISP desconocido en la petición general: " + JSON.stringify(datos.version);
  }
  if (datos.nivel !== "general") {
    return "el nivel de la petición general tiene que ser «general»: " + JSON.stringify(datos.nivel);
  }
  if (datos.relay !== URL_RELAY_GENERAL) {
    return "el relay general tiene que ser el declarado " + URL_RELAY_GENERAL + ": " + JSON.stringify(datos.relay);
  }
  return urlGeneralValida(datos.url);
}

// Puente con el comando de un solo disparo: `wisp-general-get` lee APKC_WISP_REQ del entorno de
// esa instancia y escribe una línea con la respuesta. El PEM no cabe en ese entorno (el tope de
// go.env es de 8 KiB y el bundle ocupa 178255 bytes): se prepara con su huella fija, se escribe en
// OPFS y solo la ruta viaja en el payload. No se toca el `go.env` de una instancia viva: cada
// ejecución recibe su propio objeto de entorno en el hospedador.
export function crearNucleoGeneral(hospedador) {
  return {
    async obtenerGeneral(peticion) {
      // La validación va antes de escribir en OPFS y antes de ejecutar: una petición ajena no
      // deja ni el bundle escrito ni un `wisp-general-get` lanzado. La petición se congela antes
      // de validar y esa copia es la que viaja en el env: un objeto con getters no puede entregar
      // al núcleo otros valores que los que pasaron la puerta.
      const datos = peticion && typeof peticion === "object" && !Array.isArray(peticion)
        ? instantaneaGeneral(peticion) : peticion;
      const problema = validarPeticionGeneral(datos);
      if (problema) throw new Error(problema);
      if (!hospedador || typeof hospedador.ejecutar !== "function") {
        throw new Error("no hay hospedador donde ejecutar wisp-general-get");
      }
      if (!hospedador || typeof hospedador.escribir !== "function") {
        throw new Error("no hay OPFS donde escribir el bundle de CAs para wisp-general-get");
      }
      const bundle = await prepararCASOficial();
      const rutaCAS = "/sdk/cas-wisp.pem";
      const escrito = await hospedador.escribir(rutaCAS, new TextEncoder().encode(bundle.pem));
      if (escrito && escrito.tipo === "error") {
        throw new Error(escrito.error || "no se pudo escribir el bundle de CAs en OPFS");
      }
      const env = {
        APKC_WISP_REQ: JSON.stringify({
          version: datos.version,
          nivel: datos.nivel,
          relay: datos.relay,
          url: datos.url,
          ruta_cas: rutaCAS,
          huella: bundle.huella,
        }),
      };
      const r = await hospedador.ejecutar(["wisp-general-get"], env);
      if (!r || r.tipo === "error") throw new Error((r && r.error) || "wisp-general-get no corrió");
      if (Number(r.codigo) !== 0) {
        throw new Error("wisp-general-get terminó con código " + r.codigo +
          ": " + String(r.error || r.consola || "").trim().split("\n").pop());
      }
      const salida = String(r.consola || "");
      const linea = salida.split("\n").find((s) => s.includes(MARCA_WISP_GET));
      if (!linea) throw new Error("wisp-general-get no devolvió la línea de marca");
      return linea.trim();
    },
  };
}

// Segunda ejecución: el modelo lee la respuesta de `go.env` en APKC_RED_RESPUESTAS. Se cierra la
// sesión antes para que el `preview` siguiente cree una instancia nueva con ese entorno, sin
// mutar la que estaba viva. El apk sale de la copia estable de `ultima-apk.js`.
export async function relanzarConRespuesta({ hospedador, respuesta, apk = RUTA_ULTIMA_APK } = {}) {
  if (!hospedador || typeof hospedador.ejecutar !== "function") {
    throw new Error("no hay hospedador donde relanzar preview");
  }
  if (!respuesta || typeof respuesta !== "object" || !respuesta.url) {
    throw new Error("no hay respuesta con URL para entregar al preview");
  }
  const env = { APKC_RED_RESPUESTAS: JSON.stringify([respuesta]) };
  if (typeof hospedador.cerrarSesion === "function") await hospedador.cerrarSesion();
  return hospedador.ejecutar(["preview", apk], env);
}

// Enganche del botón de la pestaña. Solo escribe texto en el estado: ni la URL ni la respuesta se
// guardan en localStorage ni en caché; el botón se desactiva mientras hay una petición en vuelo.
export function conectarBotonRedGeneral({ documento, wisp, nucleo, hospedador } = {}) {
  const doc = documento || (typeof document === "undefined" ? null : document);
  if (!doc || typeof doc.getElementById !== "function") return null;
  const boton = doc.getElementById("vista-pedir-red");
  if (!boton) return null;
  const campo = doc.getElementById("vista-red-url");
  const estado = doc.getElementById("vista-red-estado");
  const decir = (texto, malo) => {
    if (!estado) return;
    estado.textContent = texto;
    if (typeof estado.classList !== "undefined" && estado.classList.toggle) {
      estado.classList.toggle("mal", !!malo);
    }
  };
  const pedir = async () => {
    if (boton.disabled) return null;
    boton.disabled = true;
    try {
      const url = campo && typeof campo.value === "string" ? campo.value : "";
      decir("pidiendo " + url + " por el túnel general…");
      const respuesta = await pedirRedGeneral({ url, wisp, nucleo });
      if (respuesta.codigo === 0) {
        decir(respuesta.estado, true);
        return respuesta;
      }
      decir("respuesta " + respuesta.codigo + " de " + respuesta.url +
        ": " + (respuesta.cabeceras["Content-Length"] || "cuerpo de " + respuesta.cuerpo.length + " caracteres"));
      if (hospedador) await relanzarConRespuesta({ hospedador, respuesta });
      return respuesta;
    } catch (e) {
      decir(String(e && e.message ? e.message : e), true);
      return null;
    } finally {
      boton.disabled = false;
    }
  };
  boton.addEventListener("click", () => { void pedir(); });
  return { pedir };
}

// Atajo desde el emulador integrado. No pide red ni abre WISP: lleva a la persona al control
// existente de Pantalla, que conserva su propia URL, aviso general y llamada al núcleo.
export function conectarAtajoWispEmulador({ documento } = {}) {
  const doc = documento || (typeof document === "undefined" ? null : document);
  if (!doc || typeof doc.getElementById !== "function") return null;
  const boton = doc.getElementById("previa-abrir-wisp");
  if (!boton || typeof boton.addEventListener !== "function") return null;
  const abrir = () => {
    const pantalla = doc.querySelector && doc.querySelector('button[data-vista="vista"]');
    if (pantalla && typeof pantalla.click === "function") pantalla.click();
    const campo = doc.getElementById("vista-red-url");
    if (campo && typeof campo.focus === "function") {
      try { campo.focus({ preventScroll: true }); }
      catch (e) { campo.focus(); }
    }
    return !!campo;
  };
  boton.addEventListener("click", abrir);
  return { abrir };
}
