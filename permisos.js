// Permisos del emulador: lo que declara la APK y lo que decide la persona que la ejecuta.
//
// Es un módulo puro salvo el acceso a `localStorage`: lee el manifiesto real (texto del proyecto o
// AXML binario dentro de la APK), nunca una lista fija de permisos, y entrega banderas `--permiso`
// para el intérprete. Las etiquetas y las rutas son solo presentación; el nombre que viaja al motor
// es siempre el que estaba escrito en el manifiesto.
import { leerZip } from "./proyecto.js";
import { EVENTO_PREVIA, modeloDeSalida, pintarVistaPrevia } from "./vista-previa.js";

const CLAVE_PERMISOS = "apkc-studio/permisos/v1/";
const SIN_VALOR = 0xffffffff;
const DIALOGO_PETICION = "dialogo-peticion-permisos";
const ID_AYUDA_HELPER = "dialogo-peticion-permisos-helper";

// Texto propio del ESTUDIO, no de Android: la ROM pidió el permiso como ayuda del emulador porque
// `canRead` lo encontró denegado y la petición nunca se entregó. Se dice literalmente para que
// nadie lo confunda con el diálogo del sistema.
const TEXTO_AYUDA_HELPER = "Se detectó que este permiso estaba denegado y no se pidió el permiso. " +
  "Es una ayuda del emulador de desarrollo, no un comportamiento de Android.";

// Los nombres legibles son display, no una decisión: un permiso que no esté aquí se muestra con su
// sufijo separado en palabras. No se añade ningún permiso que no viniera del manifiesto.
const ETIQUETAS = {
  "android.permission.ACCESS_FINE_LOCATION": "Ubicación exacta",
  "android.permission.ACCESS_COARSE_LOCATION": "Ubicación aproximada",
  "android.permission.ACCESS_BACKGROUND_LOCATION": "Ubicación en segundo plano",
  "android.permission.BLUETOOTH": "Bluetooth (antiguo)",
  "android.permission.BLUETOOTH_ADMIN": "Administrar Bluetooth (antiguo)",
  "android.permission.BLUETOOTH_CONNECT": "Conectar por Bluetooth",
  "android.permission.BLUETOOTH_SCAN": "Buscar dispositivos Bluetooth",
  "android.permission.CAMERA": "Cámara",
  "android.permission.INTERNET": "Internet",
  "android.permission.MANAGE_EXTERNAL_STORAGE": "Gestionar todo el almacenamiento",
  "android.permission.POST_NOTIFICATIONS": "Mostrar notificaciones",
  "android.permission.READ_EXTERNAL_STORAGE": "Leer almacenamiento",
  "android.permission.READ_CONTACTS": "Leer contactos",
  "android.permission.RECORD_AUDIO": "Grabar audio",
  "android.permission.REQUEST_INSTALL_PACKAGES": "Instalar aplicaciones",
  "android.permission.SEND_SMS": "Enviar mensajes",
  "android.permission.VIBRATE": "Vibrar",
  "android.permission.WAKE_LOCK": "Mantener despierto",
  "android.permission.WRITE_EXTERNAL_STORAGE": "Escribir almacenamiento",
  "android.permission.READ_MEDIA_IMAGES": "Leer imágenes",
  "android.permission.READ_MEDIA_VIDEO": "Leer vídeos",
  "android.permission.READ_MEDIA_AUDIO": "Leer audio",
  "android.permission.ACCESS_MEDIA_LOCATION": "Ubicación de los archivos multimedia",
  "android.permission.READ_SMS": "Leer mensajes",
  "android.permission.RECEIVE_SMS": "Recibir mensajes",
  "android.permission.CALL_PHONE": "Hacer llamadas",
  "android.permission.READ_PHONE_STATE": "Leer estado del teléfono",
  "android.permission.ACCESS_WIFI_STATE": "Ver conexiones Wi-Fi",
  "android.permission.CHANGE_WIFI_STATE": "Cambiar conexiones Wi-Fi",
  "android.permission.NFC": "NFC",
  "android.permission.USE_BIOMETRIC": "Biometría",
  "android.permission.READ_CALENDAR": "Leer calendario",
  "android.permission.WRITE_CALENDAR": "Escribir calendario",
  "android.permission.ACTIVITY_RECOGNITION": "Actividad física",
  "android.permission.BODY_SENSORS": "Sensores corporales",
  "android.permission.FOREGROUND_SERVICE": "Servicio en primer plano",
  "android.permission.SYSTEM_ALERT_WINDOW": "Ventana superpuesta",
  "android.permission.WRITE_SETTINGS": "Modificar ajustes del sistema",
};

// Las rutas son las reglas de la ROM sembrada en el emulador (preview.go, romPorDefectoJSON). Solo
// se enseñan cuando el permiso tiene una regla; el resto no tiene ruta que mostrar.
const RUTAS_ROM = {
  "android.permission.READ_EXTERNAL_STORAGE": [
    { prefijo: "/storage/emulated/0", conceder: true },
  ],
  "android.permission.WRITE_EXTERNAL_STORAGE": [
    { prefijo: "/storage/emulated/0/Download", conceder: true },
    { prefijo: "/storage/emulated/0", conceder: false },
  ],
  "android.permission.MANAGE_EXTERNAL_STORAGE": [
    { prefijo: "/storage/emulated/0", conceder: false },
  ],
  "android.permission.REQUEST_INSTALL_PACKAGES": [
    { prefijo: "/storage/emulated/0", conceder: false },
  ],
};

function unicos(nombres) {
  const lista = nombres instanceof Set ? [...nombres] : Array.isArray(nombres) ? nombres : [];
  return [...new Set(lista.filter((n) => typeof n === "string" && n))].sort();
}

// Permisos declarados en un AndroidManifest.xml de texto (el fichero del proyecto, antes de
// empaquetar). Acepta comillas simples, `uses-permission-sdk-23` y el prefijo `android:`.
export function permisosDeTexto(texto) {
  const fuente = String(texto || "");
  const encontrados = [];
  const etiqueta = /<uses-(?:permission|permission-sdk-23)\b([^>]*)\/?>/g;
  let m;
  while ((m = etiqueta.exec(fuente))) {
    const nombre = m[1].match(/\b(?:android:)?name\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if (nombre) encontrados.push(nombre[1] !== undefined ? nombre[1] : nombre[2]);
  }
  return unicos(encontrados);
}

// --- el AXML binario de la APK ---------------------------------------------------------------
// Solo hace falta la tabla de cadenas y los elementos de inicio: con eso se leen los atributos
// `name` de `<uses-permission>`. No reconstruye el árbol ni resuelve recursos.
function cadenasAxml(bytes, inicio, cabecera) {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const total = vista.getUint32(inicio + 8, true);
  const banderas = vista.getUint32(inicio + 16, true);
  const desde = inicio + vista.getUint32(inicio + 20, true);
  const salida = [];
  for (let i = 0; i < total; i++) {
    const offset = vista.getUint32(inicio + cabecera + i * 4, true);
    let at = desde + offset;
    if (at + 2 > bytes.length) break;
    if (banderas & 0x100) {
      let largo = bytes[at++];
      if (largo & 0x80) largo = ((largo & 0x7f) << 8) | bytes[at++];
      at += 1; // longitud en unidades UTF-16, que no necesitamos
      salida.push(new TextDecoder().decode(bytes.subarray(at, at + largo)));
    } else {
      const largo = bytes[at] | (bytes[at + 1] << 8);
      at += 2;
      let texto = "";
      for (let n = 0; n < largo; n++, at += 2) {
        texto += String.fromCharCode(bytes[at] | (bytes[at + 1] << 8));
      }
      salida.push(texto);
    }
  }
  return salida;
}

export function permisosDeAxml(bytes) {
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (datos.length < 8) return [];
  const vista = new DataView(datos.buffer, datos.byteOffset, datos.byteLength);
  if (vista.getUint16(0, true) !== 0x0003) return [];
  let cadenas = [];
  const declarados = [];
  // El primer bloque es la raíz RES_XML_TYPE (0x0003); sus hijos empiezan tras su cabecera.
  let at = vista.getUint16(0, true) === 0x0003 ? vista.getUint16(2, true) : 0;
  while (at + 8 <= datos.length) {
    const tipo = vista.getUint16(at, true);
    const cabecera = vista.getUint16(at + 2, true);
    const tamano = vista.getUint32(at + 4, true);
    if (tamano < 8 || at + tamano > datos.length) break;
    if (tipo === 0x0001 && !cadenas.length) {
      cadenas = cadenasAxml(datos, at, cabecera);
    } else if (tipo === 0x0102 && cabecera >= 16 && at + cabecera + 20 <= datos.length) {
      const nombre = vista.getUint32(at + cabecera + 4, true);
      const etiqueta = cadenas[nombre] || "";
      if (etiqueta === "uses-permission" || etiqueta === "uses-permission-sdk-23") {
        // ResXMLTree_attrExt: ns(+0), name(+4), attributeStart(+8), attributeSize(+10),
        // attributeCount(+12), todos relativos al principio de la extensión (`at + cabecera`).
        const inicioAtr = vista.getUint16(at + cabecera + 8, true);
        const tamAtr = vista.getUint16(at + cabecera + 10, true);
        const cuenta = vista.getUint16(at + cabecera + 12, true);
        let p = at + cabecera + inicioAtr;
        for (let i = 0; i < cuenta && p + 20 <= at + tamano; i++, p += tamAtr) {
          const ns = vista.getUint32(p, true);
          const attr = cadenas[vista.getUint32(p + 4, true)] || "";
          // `android:name` lleva el espacio de nombres android; un `name` sin prefijo también vale.
          if (attr !== "name") continue;
          if (ns !== SIN_VALOR && !/^http:\/\/schemas\.android\.com\/apk\/res\/android$/.test(cadenas[ns] || "")) continue;
          // El nombre de un permiso es una cadena: viene en `rawValue` o en el valor tipado.
          const crudo = vista.getUint32(p + 8, true);
          const tipoDato = datos[p + 15];
          const valor = crudo !== SIN_VALOR ? cadenas[crudo]
            : tipoDato === 0x03 ? cadenas[vista.getUint32(p + 16, true)] : "";
          if (valor && /^[\w.]+$/.test(valor)) declarados.push(valor);
        }
      }
    }
    at += tamano;
  }
  return unicos(declarados);
}

// Un manifiesto suelto puede ser texto (el del proyecto) o AXML (el de una APK ya empaquetada).
export function permisosDeManifiesto(bytes) {
  const datos = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (datos.length >= 2 && datos[0] === 0x03 && datos[1] === 0x00) return permisosDeAxml(datos);
  return permisosDeTexto(new TextDecoder().decode(datos));
}

// Permisos declarados por la APK: se lee de su `AndroidManifest.xml`, no de una lista interna.
export async function permisosDeApk(bytes) {
  const entradas = await leerZip(bytes);
  const manifiesto = entradas.find((e) => !e.dir && e.ruta === "AndroidManifest.xml");
  if (!manifiesto || !manifiesto.datos) return [];
  return permisosDeManifiesto(manifiesto.datos);
}

function bonito(nombre) {
  return nombre.replace(/^android\.permission\./, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._]/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

export function etiquetaPermiso(nombre) {
  return ETIQUETAS[nombre] || bonito(nombre);
}

export function rutasPermiso(nombre) {
  return RUTAS_ROM[nombre] || [];
}

// Solo para la prueba de paridad: expone las claves declaradas en la UI, nunca las reglas mutables.
export function clavesRutasRom() {
  return Object.keys(RUTAS_ROM);
}

// Banderas para el motor. Se ponen delante de la apk, como manda el parser de `apkc preview`.
export function banderasPermisos(concedidos) {
  const argv = [];
  for (const nombre of unicos([...(concedidos instanceof Set ? concedidos : (concedidos || []))])) {
    argv.push("--permiso", nombre);
  }
  return argv;
}

function almacen() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch (e) {
    return null;
  }
}

export function clavePermisos(idApk) {
  return CLAVE_PERMISOS + encodeURIComponent(String(idApk || "sin-apk"));
}

export function borrarDecision(idApk) {
  const ssh = almacen();
  if (!ssh) return false;
  try {
    ssh.removeItem(clavePermisos(idApk));
    return true;
  } catch (e) {
    return false;
  }
}

export function leerDecision(idApk) {
  const ssh = almacen();
  if (!ssh) return null;
  try {
    const crudo = ssh.getItem(clavePermisos(idApk));
    if (!crudo) return null;
    const dato = JSON.parse(crudo);
    if (!dato || !Array.isArray(dato.concedidos)) return null;
    return { concedidos: unicos(dato.concedidos), fecha: dato.fecha || "" };
  } catch (e) {
    return null;
  }
}

export function guardarDecision(idApk, concedidos) {
  const ssh = almacen();
  if (!ssh) return false;
  try {
    ssh.setItem(clavePermisos(idApk), JSON.stringify({
      concedidos: unicos(concedidos), fecha: new Date().toISOString(),
    }));
    return true;
  } catch (e) {
    return false;
  }
}

// --- la petición que publica el emulador ---------------------------------------------------------
// El disparador es el CAMPO ESTRUCTURADO `ejecucion.solicitudesPermisos`. Mientras el campo no
// exista no se abre nada: el texto de `ejecucion.avisos` (por ejemplo «permisos-peticion:…») es
// información para la consola, NO una orden para la interfaz. Se acepta una lista de nombres o un
// objeto con `permisos` para no depender del orden de los campos que elija el intérprete.
export function solicitudesDeModelo(modelo) {
  const ejecucion = modelo && typeof modelo === "object" ? modelo.ejecucion : null;
  if (!ejecucion || typeof ejecucion !== "object" ||
      !Object.hasOwn(ejecucion, "solicitudesPermisos")) return null;
  const campo = ejecucion.solicitudesPermisos;
  const crudo = Array.isArray(campo) ? campo
    : campo && typeof campo === "object" && Array.isArray(campo.permisos) ? campo.permisos : null;
  if (!crudo) return null;
  // El emulador publica cada petición como objeto con `permisos` (plural, arreglo), `resultados`
  // y `entregada`; el antiguo `permiso` suelto solo era del arnés. Aplanar las dos formas evita
  // que el diálogo se quede sin disparador con la salida REAL de `apkc preview`.
  const permisos = unicos(crudo.flatMap((uno) => {
    if (typeof uno === "string") return [uno];
    if (!uno || typeof uno !== "object") return [];
    if (Array.isArray(uno.permisos)) return uno.permisos.filter((p) => typeof p === "string" && p);
    return [uno.permiso || uno.nombre || uno.name || ""].filter(Boolean);
  }));
  if (!permisos.length) return null;
  // `helper:true` marca una petición generada por el emulador de desarrollo (la ROM denegó
  // `canRead` y no entregó la petición). No es un permiso de Android: se trata distinto en el
  // diálogo (se explica), en el dedupe (no hay) y en la persistencia (no se escribe). Solo se
  // considera helper una lista formada íntegramente por entradas helper: en una lista mixta
  // gana la petición real para no perder su dedupe y su persistencia.
  const helper = crudo.length > 0 && crudo.every((uno) =>
    uno && typeof uno === "object" && uno.helper === true);
  // El nombre de la app se toma de la identidad de la PETICIÓN, no del modelo: el emulador publica
  // cada entrada con su `paquete`, que puede diferir del `modelo.paquete` que envuelve la pantalla
  // (en `oracle-chatbt.json` la petición es de `com.hola.reloj` y el modelo dice `com.hola.contador`).
  // Las entradas helper se omiten: su `paquete` es un marcador del emulador de desarrollo (`"a"` en
  // `oracle-gestor.json`), no una identidad de app. El modelo solo es respaldo si nadie la trae.
  let app = "";
  for (const uno of crudo) {
    if (uno && typeof uno === "object" && uno.helper === true) continue;
    if (uno && typeof uno === "object" && (uno.paquete || uno.app || uno.actividad)) {
      app = uno.paquete || uno.app || uno.actividad;
      break;
    }
  }
  if (!app && campo && typeof campo === "object") {
    app = campo.app || campo.paquete || campo.actividad || "";
  }
  if (!app) app = (modelo && (modelo.paquete || modelo.actividad)) || "";
  return { app: String(app), permisos, firma: permisos.join("|"), helper };
}

function nombreDeCaja(caja) {
  const codigo = caja && caja.parentElement && caja.parentElement.querySelector("code");
  return codigo ? codigo.textContent.trim() : "";
}

function esperar(ms) {
  return new Promise((resuelve) => setTimeout(resuelve, ms));
}

// La decisión se entrega al intérprete por el camino que ya existe: los ajustes de permisos de la
// apk pintan una casilla por permiso declarado y su evento `change` llama a `aplicarPermisos`, que
// guarda, reinicia el guion y vuelve a lanzar `preview` con `--permiso`. No se promete repetir el
// callback que pedía el permiso (D1): la PANTALLA se repinta con la nueva ejecución. Tocar los
// ajustes es también la única forma de cambiar la respuesta después; el aviso no se repite.
async function aplicarDesdeAjustes(documento, solicitud, conceder) {
  const botonAjustes = documento.getElementById("previa-permisos") ||
    documento.getElementById("vista-permisos");
  if (!botonAjustes) return false;
  const ajustes = documento.getElementById("previa-permisos-dialogo") ||
    documento.getElementById("vista-permisos-dialogo");
  // La apertura del diálogo de ajustes es asíncrona: el botón relee el manifiesto, rehidrata el
  // conjunto de concedidos desde `localStorage` y solo al final pinta las casillas y abre el diálogo.
  // Conmutar casillas de una apertura anterior antes de ese repintado dejaba la decisión nueva en el
  // conjunto, que el manejador del botón sobrescribía acto seguido desde la decisión guardada. El
  // `await` de `rutaRomDePrevia()` en el lanzamiento ensanchaba esa carrera y el argv salía con la
  // decisión vieja (o sin ninguna). Se cierra si quedó abierto y se espera a la apertura NUEVA: en
  // ese momento las casillas y el conjunto son ya los de esta corrida.
  if (ajustes && ajustes.open) ajustes.close();
  botonAjustes.click();
  for (let i = 0; i < 40; i++) {
    if (ajustes && ajustes.open) break;
    await esperar(25);
  }
  const cajas = ajustes ? [...ajustes.querySelectorAll(".previa-permisos-caja")] : [];
  let tocada = false;
  for (const caja of cajas) {
    if (!solicitud.permisos.includes(nombreDeCaja(caja))) continue;
    if (caja.checked !== conceder) caja.checked = conceder;
    caja.dispatchEvent(new Event("change", { bubbles: true }));
    tocada = true;
    await esperar(0);
  }
  if (ajustes && ajustes.open) ajustes.close();
  return tocada;
}

// Aviso visible cuando la respuesta no se pudo entregar: sin cajas en los ajustes, la petición no
// puede descartarse en silencio. Se crea aquí para no depender de un id del index.html.
const AVISO_SIN_CAJAS = "No se pudo aplicar la respuesta: los ajustes de permisos de esta apk " +
  "no están disponibles. La petición sigue pendiente; inténtalo otra vez.";

function avisarNoAplicado(documento) {
  const cuerpo = documento.getElementById("dialogo-peticion-permisos-cuerpo");
  if (!cuerpo) return;
  let aviso = documento.getElementById("dialogo-peticion-permisos-aviso");
  if (!aviso) {
    aviso = documento.createElement("p");
    aviso.id = "dialogo-peticion-permisos-aviso";
    aviso.className = "nota";
    aviso.setAttribute("role", "alert");
    cuerpo.appendChild(aviso);
  }
  aviso.textContent = AVISO_SIN_CAJAS;
}

function pintarPeticion(documento, solicitud) {
  const anteriorAviso = documento.getElementById("dialogo-peticion-permisos-aviso");
  if (anteriorAviso) anteriorAviso.remove();
  const nombre = documento.getElementById("dialogo-peticion-permisos-app");
  if (nombre) nombre.textContent = solicitud.app || "esta app";
  const lista = documento.getElementById("dialogo-peticion-permisos-lista");
  if (lista) {
    lista.replaceChildren();
    for (const permiso of solicitud.permisos) {
      const fila = documento.createElement("li");
      const etiqueta = documento.createElement("strong");
      etiqueta.textContent = etiquetaPermiso(permiso);
      const codigo = documento.createElement("code");
      codigo.textContent = permiso;
      fila.append(etiqueta, codigo);
      lista.appendChild(fila);
    }
  }
  // La nota del index.html dice que la respuesta se guarda para esta apk: en una petición helper
  // sería falsa, así que se oculta y se sustituye por la explicación del estudio. El id de la
  // explicación entra en `aria-describedby` sin quitar el del cuerpo, que sigue nombrando la app
  // y los permisos. Al volver a una petición normal todo queda como estaba.
  const cuerpo = documento.getElementById("dialogo-peticion-permisos-cuerpo");
  const dialogo = documento.getElementById(DIALOGO_PETICION);
  const notaGuardado = cuerpo && [...cuerpo.querySelectorAll("p.nota")]
    .find((p) => p.id !== ID_AYUDA_HELPER);
  const anteriorAyuda = documento.getElementById(ID_AYUDA_HELPER);
  if (anteriorAyuda) anteriorAyuda.remove();
  if (solicitud.helper) {
    const ayuda = documento.createElement("p");
    ayuda.id = ID_AYUDA_HELPER;
    ayuda.className = "nota";
    ayuda.textContent = TEXTO_AYUDA_HELPER;
    if (cuerpo) cuerpo.appendChild(ayuda);
    if (notaGuardado) notaGuardado.hidden = true;
    if (dialogo) dialogo.setAttribute("aria-describedby",
      "dialogo-peticion-permisos-cuerpo " + ID_AYUDA_HELPER);
  } else {
    if (notaGuardado) notaGuardado.hidden = false;
    if (dialogo) dialogo.setAttribute("aria-describedby", "dialogo-peticion-permisos-cuerpo");
  }
}

// Una sola instalación por documento. La decisión pendiente se guarda en una variable: el botón
// Permitir y el Denegar (y Escape, que deniega como en Android) llaman a la MISMA función, sin
// acumular manejadores al volver a abrir el diálogo.
let instalacion = null;

export function instalarDialogoPeticiones({ documento = typeof document === "undefined" ? null : document,
  panel = null } = {}) {
  if (!documento || (instalacion && instalacion.documento === documento)) return instalacion;
  const dialogo = documento.getElementById(DIALOGO_PETICION);
  if (!dialogo) return null;
  const permitir = documento.getElementById("permiso-peticion-permitir");
  const denegar = documento.getElementById("permiso-peticion-denegar");
  if (!permitir || !denegar) return null;
  const api = () => panel || (typeof window === "undefined" ? null : window.PREVIA_PANEL);
  let pendiente = null;
  let aplicando = false;
  let generacion = 0;
  // La repintada que hace el propio relanzamiento de una petición helper no debe volver a abrir el
  // diálogo: la respuesta ya se tomó para esa corrida. Se consume en el primer evento de
  // `EVENTO_PREVIA` que llegue, sea o no otra petición helper.
  let ignorarSiguienteHelper = false;

  // Una petición helper es una ayuda del emulador de desarrollo, no un permiso de Android: su
  // respuesta vale SOLO para la corrida que se relanza aquí. Por eso no pasa por los ajustes, que
  // conmutan casillas y escriben la decisión en `localStorage`, y tampoco escribe nada. El cerrojo
  // de `aplicarPermisos` del panel sigue intacto para las peticiones normales; este camino comparte
  // el guard de reentrada `aplicando` de `decidir`.
  async function aplicarHelper(solicitud, conceder) {
    const gestor = api();
    const actuales = gestor && typeof gestor.permisosConcedidos === "function"
      ? gestor.permisosConcedidos() : [];
    const concedidos = conceder
      ? unicos([...actuales, ...solicitud.permisos])
      : actuales.filter((p) => !solicitud.permisos.includes(p));
    // La APK se toma del puente del panel: es la MISMA ruta que `argvDePrevia` está usando en esta
    // corrida, no la del JSON (que no trae `apk`) ni la última copia registrada. Sin panel no hay
    // APK cargada y el build es el respaldo; con panel, una ruta no resoluble NO se relanza contra
    // otra apk: se deja la petición pendiente y el aviso visible (`false` en `decidir`).
    let apk = "build/app.apk";
    if (gestor && typeof gestor.apkDePrevia === "function") {
      let ruta;
      try {
        ruta = gestor.apkDePrevia();
      } catch (e) {
        return false;
      }
      if (typeof ruta !== "string" || !ruta.trim()) return false;
      apk = ruta;
    }
    // La ROM de las instaladas viaja en el arranque, no en los pasos de una sesión viva. Si el
    // panel la expone se reutiliza LA MISMA ruta que usa `argvDePrevia`; sin ella el repintado de la
    // respuesta caería en la ROM sembrada y la app volvería a pedir el permiso. Es solo la orden:
    // la decisión helper sigue sin escribirse en `localStorage`.
    const rom = gestor && typeof gestor.rutaRomDePrevia === "function"
      ? await gestor.rutaRomDePrevia() : "";
    const argv = ["preview", ...banderasPermisos(concedidos)];
    if (typeof rom === "string" && rom) argv.push("--rom", rom);
    argv.push(String(apk));
    const hospedador = typeof window === "undefined" ? null : window.hospedador;
    if (!hospedador || typeof hospedador.ejecutar !== "function") return false;
    try {
      const resultado = await hospedador.ejecutar(argv);
      const salida = modeloDeSalida(resultado && resultado.consola);
      if (!salida) return false;
      ignorarSiguienteHelper = true;
      pintarVistaPrevia(salida);
      // El permiso helper solo se concedió para esta corrida, así que no se persiste. Si la persona
      // abre la sesión interactiva a continuación, el panel debe llevar la misma concesión al
      // siguiente `preview --sesion`; de otro modo Termux vuelve a abrir el helper y no llega a la
      // PTY aunque la persona acaba de aceptarlo.
      if (gestor && typeof gestor.aceptarPermisosHelper === "function") {
        gestor.aceptarPermisosHelper(solicitud.permisos);
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  const decidir = async (conceder) => {
    if (!pendiente || aplicando) return;
    aplicando = true;
    const { solicitud, id } = pendiente;
    try {
      // La apertura de los ajustes y la búsqueda de casillas son asíncronas: hasta que termina no
      // se sabe si la decisión se pudo entregar. `false` significa que no había botón o no apareció
      // ninguna casilla; en ese caso no se descarta la petición ni se cierra el diálogo sin aviso.
      // Las peticiones helper tienen su propio camino: relanzar sin persistir la respuesta.
      const aplicado = solicitud.helper
        ? await aplicarHelper(solicitud, conceder)
        : await aplicarDesdeAjustes(documento, solicitud, conceder);
      if (!aplicado) {
        pendiente = { solicitud, id };
        avisarNoAplicado(documento);
        if (!dialogo.open) {
          if (typeof dialogo.showModal === "function") dialogo.showModal();
          else dialogo.setAttribute("open", "");
        }
        return;
      }
      pendiente = null;
      if (dialogo.open) dialogo.close();
    } finally {
      aplicando = false;
    }
  };
  permitir.addEventListener("click", () => decidir(true));
  denegar.addEventListener("click", () => decidir(false));
  dialogo.addEventListener("cancel", (evento) => {
    evento.preventDefault();
    decidir(false);
  });

  const alActualizar = async (modelo, mia) => {
    // El evento publicado por la repintada de nuestra propia relanzada helper no abre nada: la
    // decisión de esa corrida ya se tomó. Se consume aquí, antes de mirar si hay petición, para que
    // también se gaste si la app relanzada ya no pide el permiso.
    if (ignorarSiguienteHelper) {
      ignorarSiguienteHelper = false;
      return;
    }
    const solicitud = solicitudesDeModelo(modelo);
    if (!solicitud || dialogo.open) return;
    const gestor = api();
    const idDe = () => gestor && typeof gestor.identidadPermisos === "function"
      ? gestor.identidadPermisos() : "";
    // Las vías de build miden el hash de los bytes de forma asíncrona, así que la identidad puede
    // llegar DESPUÉS del evento. El panel publica esa medición como promesa en su puente: esperarla
    // evita leer el hash del artefacto anterior y descartar la petición por una decisión ajena. El
    // sondeo con `idDe()` queda como respaldo para un panel que no ofrezca la promesa. Un modelo más
    // nuevo descarta esta espera mediante `generacion`.
    let id = "";
    if (gestor && typeof gestor.identidadPermisosCuandoLista === "function") {
      id = await gestor.identidadPermisosCuandoLista();
      if (mia !== generacion) return;
    }
    for (let i = 0; i < 40 && !id; i++) {
      await esperar(25);
      if (mia !== generacion) return;
      id = idDe();
    }
    // La deduplicación es solo de las peticiones normales: una decisión guardada NO puede callar a
    // una ayuda del emulador, porque el permiso es efímero y debe preguntarse en cada corrida.
    if (mia !== generacion || dialogo.open || !id || (!solicitud.helper && leerDecision(id))) return;
    pendiente = { solicitud, id };
    pintarPeticion(documento, solicitud);
    if (typeof dialogo.showModal === "function") dialogo.showModal();
    else dialogo.setAttribute("open", "");
    permitir.focus();
  };
  // El panel fija la identidad paquete|sha256 en su propio oyente de ESTE MISMO evento. Este módulo
  // se importa antes de que el panel instale el suyo, así que procesar en la misma dispatcher leía
  // una identidad todavía vacía y perdía la primera petición. La microtarea corre cuando todos los
  // oyentes del evento ya han terminado, sin relanzar `preview` ni tocar el modelo.
  const escuchar = (evento) => {
    const modelo = evento && evento.detail && evento.detail.modelo;
    const mia = ++generacion;
    queueMicrotask(() => { void alActualizar(modelo, mia); });
  };
  documento.addEventListener(EVENTO_PREVIA, escuchar);
  instalacion = {
    documento,
    cerrar: () => {
      documento.removeEventListener(EVENTO_PREVIA, escuchar);
      if (dialogo.open) dialogo.close();
      instalacion = null;
    },
  };
  return instalacion;
}

if (typeof document !== "undefined" && document.getElementById(DIALOGO_PETICION)) {
  instalarDialogoPeticiones();
}
