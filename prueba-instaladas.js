// Prueba de nodo del registro de apps instaladas: un hospedador en memoria con la misma API
// que el worker expone a la página (leer/escribir/limpiar, respuestas con `tipo`). No levanta
// servidor, no usa red, no escribe en disco y no necesita navegador ni wasm.
//   node prueba-instaladas.js
import { hashSha256 } from "./ultima-apk.js";
import { registrar, listar, rutaDentroDe, rutaApk, rutaManifiesto,
  sanitizarSesion, RAIZ_INSTALADAS } from "./instaladas.js";

let fallos = 0;
const mal = (msg) => { fallos++; console.log("  FALLO:", msg); };
const comprueba = (ok, msg) => { if (!ok) mal(msg); return !!ok; };

function hospedadorMemoria() {
  const ficheros = new Map();
  return {
    ficheros,
    async leer(ruta) {
      if (!ficheros.has(ruta)) return { tipo: "contenido", ruta, bytes: null };
      return { tipo: "contenido", ruta, bytes: ficheros.get(ruta).slice() };
    },
    async escribir(ruta, datos) {
      if (typeof ruta !== "string" || !ruta.startsWith("/")) {
        return { tipo: "error", error: "ruta no absoluta" };
      }
      ficheros.set(ruta, new Uint8Array(datos).slice());
      return { tipo: "montado", ruta, bytes: datos.length };
    },
    async limpiar(ruta) {
      ficheros.delete(ruta);
      return { tipo: "limpiado", ruta };
    },
  };
}

function apk(...cuerpo) {
  return new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...cuerpo]);
}

function rechaza(hacer, etiqueta) {
  let lanzo = false;
  try { hacer(); } catch (e) { lanzo = true; }
  comprueba(lanzo, etiqueta + " debería rechazarse");
}

function textoDe(ficheros, ruta) {
  const bytes = ficheros.get(ruta);
  return bytes ? new TextDecoder().decode(bytes) : "";
}

(async () => {
  const h = hospedadorMemoria();
  const sesion = "prueba-1";
  const modelo = { paquete: "com.hola.contador", actividad: ".MainActivity", nombre: "Contador" };
  const bytesA = apk(1, 2, 3, 4);
  const sumaA = await hashSha256(bytesA);
  let bloqueos = 0;
  const conBloqueo = async (tarea) => { bloqueos++; return tarea(); };

  // 1. ida y vuelta: la ficha escrita y la leída coinciden, y la apk está en OPFS dentro de la raíz.
  const alto = await registrar({ hospedador: h, sesion, bytes: bytesA, sha256: sumaA,
    modelo, archivo: "contador.apk", fecha: "2026-11-26T10:00:00.000Z", conBloqueo });
  comprueba(alto.cambio === "nueva", "el primer registro debería ser una app nueva");
  const leido = await listar({ hospedador: h, sesion, conBloqueo });
  const idaVuelta = leido.apps.length === 1 && leido.apps[0].sha256 === sumaA &&
    leido.apps[0].bytes === bytesA.length && leido.apps[0].paquete === modelo.paquete &&
    leido.apps[0].actividad === modelo.actividad && leido.apps[0].origen === "preview" &&
    leido.apps[0].ruta === alto.ficha.ruta && h.ficheros.has(alto.ficha.ruta);
  comprueba(idaVuelta, "la ida y vuelta no devuelve la ficha registrada");
  comprueba(leido.apps[0] && leido.apps[0].ruta.startsWith(
    RAIZ_INSTALADAS + "/" + sesion + "/apps/"), "la apk no quedó bajo la raíz de la sesión");
  comprueba(bloqueos >= 2, "registrar y listar no pasaron por conBloqueo");
  const crudo = JSON.parse(textoDe(h.ficheros, rutaManifiesto(sesion)));
  comprueba(crudo.version === 1 && crudo.sesion === sesion && crudo.apps.length === 1,
    "el manifiesto en OPFS no tiene la forma acordada");
  comprueba(crudo.actualizado === "2026-11-26T10:00:00.000Z",
    "el manifiesto no guarda la fecha de actualización");

  // 2. idempotencia: la misma apk no duplica la ficha ni reescribe el manifiesto.
  const antes = textoDe(h.ficheros, rutaManifiesto(sesion));
  const repetido = await registrar({ hospedador: h, sesion, bytes: bytesA, sha256: sumaA,
    modelo, archivo: "otro-nombre.apk", fecha: "2026-11-26T11:00:00.000Z" });
  comprueba(repetido.cambio === "sin-cambios", "la misma apk debería ser idempotente");
  comprueba(textoDe(h.ficheros, rutaManifiesto(sesion)) === antes,
    "la repetición reescribió el manifiesto");
  const trasRepetir = await listar({ hospedador: h, sesion });
  comprueba(trasRepetir.apps.length === 1, "la repetición duplicó la app");

  // 3. reemplazo: otra apk del mismo paquete actualiza la ficha, la fecha y borra la vieja.
  const bytesB = apk(9, 8, 7, 6);
  const sumaB = await hashSha256(bytesB);
  const reemplazo = await registrar({ hospedador: h, sesion, bytes: bytesB, sha256: sumaB,
    modelo, archivo: "contador.apk", fecha: "2026-11-26T12:00:00.000Z" });
  comprueba(reemplazo.cambio === "reemplazo", "otra apk del mismo paquete debería reemplazar");
  const trasReemplazo = await listar({ hospedador: h, sesion });
  comprueba(trasReemplazo.apps.length === 1 && trasReemplazo.apps[0].sha256 === sumaB,
    "el reemplazo no dejó una sola ficha con el hash nuevo");
  comprueba(trasReemplazo.actualizado === "2026-11-26T12:00:00.000Z",
    "el reemplazo no actualizó la fecha del manifiesto");
  comprueba(!h.ficheros.has(alto.ficha.ruta),
    "la apk sustituida sigue en OPFS: se estarían versionando apps");
  comprueba(h.ficheros.has(reemplazo.ficha.ruta), "la apk nueva no se escribió en OPFS");

  // 4. sin modelo: el nombre de fichero se rotula como tal y no se inventa una actividad.
  const sumaSinModelo = await hashSha256(apk(4, 5, 6));
  const sinModelo = await registrar({ hospedador: h, sesion: "sin-modelo", bytes: apk(4, 5, 6),
    sha256: sumaSinModelo, archivo: "Carpeta/Contador.apk" });
  comprueba(sinModelo.ficha.origen === "nombre-de-fichero",
    "sin modelo de preview el origen debe decir nombre-de-fichero");
  comprueba(sinModelo.ficha.paquete === "Contador" && sinModelo.ficha.actividad === "",
    "sin modelo no se puede inventar la actividad");

  // 5. huérfana: una ficha sin apk o con otra apk se marca «no disponible» y no se lista.
  const bytesHuerfana = apk(7, 7, 7, 7);
  const huerfana = await registrar({ hospedador: h, sesion: "huerfana",
    bytes: bytesHuerfana, sha256: await hashSha256(bytesHuerfana), modelo, archivo: "x.apk" });
  h.ficheros.delete(huerfana.ficha.ruta);
  const sinApk = await listar({ hospedador: h, sesion: "huerfana" });
  const huérfanaRechazada = sinApk.apps.length === 0 && sinApk.noDisponibles.length === 1 &&
    sinApk.noDisponibles[0].estado === "no disponible" &&
    sinApk.noDisponibles[0].motivo === "sin APK";
  comprueba(huérfanaRechazada, "una ficha sin apk se mostró como instalada");
  h.ficheros.set(huerfana.ficha.ruta, apk(1, 1, 1, 1));
  const otroHash = await listar({ hospedador: h, sesion: "huerfana" });
  comprueba(otroHash.apps.length === 0 && otroHash.noDisponibles[0].motivo === "hash distinto",
    "una apk con hash distinto se mostró como instalada");

  // 6. rutas: ni la sesión, ni el paquete, ni una ruta inventada pueden salirse de la raíz.
  rechaza(() => rutaDentroDe(sesion, RAIZ_INSTALADAS + "/" + sesion + "/../../fuera.apk"),
    "una ruta con ..");
  rechaza(() => rutaDentroDe(sesion, RAIZ_INSTALADAS + "/otra/manifiesto.json"),
    "una ruta de otra sesión");
  rechaza(() => rutaApk(sesion, "com.x", "no-es-hexadecimal"),
    "un prefijo de hash no hexadecimal");
  rechaza(() => sanitizarSesion("../.."), "una sesión que solo son caracteres raros");
  const rutaRara = rutaApk(sesion, "../../escape", sumaA.slice(0, 12));
  comprueba(rutaRara.startsWith(RAIZ_INSTALADAS + "/" + sesion + "/apps/") &&
    !rutaRara.includes(".."), "un paquete con .. escapó de la raíz");

  if (idaVuelta && huérfanaRechazada) {
    console.log("manifiesto 1 app, sha256 coincide, huérfana rechazada");
  }
  console.log(fallos ? `PRUEBA FALLA: ${fallos} problemas` : "prueba de instaladas: todo en orden");
  process.exitCode = fallos ? 1 : 0;
})();
