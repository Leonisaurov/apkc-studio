// Permisos del emulador: lo que declara la APK y lo que decide la persona que la ejecuta.
//
// Es un módulo puro salvo el acceso a `localStorage`: lee el manifiesto real (texto del proyecto o
// AXML binario dentro de la APK), nunca una lista fija de permisos, y entrega banderas `--permiso`
// para el intérprete. Las etiquetas y las rutas son solo presentación; el nombre que viaja al motor
// es siempre el que estaba escrito en el manifiesto.
import { leerZip } from "./proyecto.js";

const CLAVE_PERMISOS = "apkc-studio/permisos/v1/";
const SIN_VALOR = 0xffffffff;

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
