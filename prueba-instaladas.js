// Prueba de nodo del registro de apps instaladas: un hospedador en memoria con la misma API
// que el worker expone a la página (leer/escribir/limpiar, respuestas con `tipo`). No levanta
// servidor, no usa red, no escribe en disco y no necesita navegador ni wasm.
//   node prueba-instaladas.js
import { hashSha256, guardarUltimaApkBytes, leerUltimaApk,
  RUTA_ULTIMA_APK, RUTA_ULTIMA_META } from "./ultima-apk.js";
import { registrar, listar, borrarFicha, borrarTodas, borrarVerificado, EVENTO_INSTALADAS,
  romDeInstaladas, rutaDentroDe, rutaApk, rutaManifiesto, sanitizarSesion, RAIZ_INSTALADAS } from "./instaladas.js";

let fallos = 0;
const mal = (msg) => { fallos++; console.log("  FALLO:", msg); };
const comprueba = (ok, msg) => { if (!ok) mal(msg); return !!ok; };

function hospedadorMemoria() {
  const ficheros = new Map();
  let escrituras = 0;
  return {
    ficheros,
    get escrituras() { return escrituras; },
    async leer(ruta) {
      if (!ficheros.has(ruta)) return { tipo: "contenido", ruta, bytes: null };
      return { tipo: "contenido", ruta, bytes: ficheros.get(ruta).slice() };
    },
    async bytes(ruta) {
      return ficheros.has(ruta) ? ficheros.get(ruta).slice() : null;
    },
    async escribir(ruta, datos) {
      escrituras++;
      if (typeof ruta !== "string" || !ruta.startsWith("/")) {
        return { tipo: "error", error: "ruta no absoluta" };
      }
      ficheros.set(ruta, new Uint8Array(datos).slice());
      return { tipo: "montado", ruta, bytes: datos.length };
    },
    async limpiar(ruta) {
      // Igual que `removeEntry(..., {recursive:true})`: borra el fichero o el subárbol entero y
      // dice si había algo en el disco, que es lo que exige `borrarVerificado`.
      const afectados = [...ficheros.keys()].filter((k) => k === ruta || k.startsWith(ruta + "/"));
      for (const clave of afectados) ficheros.delete(clave);
      return { tipo: "limpiado", ruta, existia: afectados.length > 0,
        borradoDelDisco: afectados.length > 0 };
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

  // La sesión del origen puede migrar mientras una operación espera Web Locks. Resolver la sesión
  // dinámica después de obtener el bloqueo evita registrar en la carpeta vieja y leer ROM de la nueva.
  const hMigracion = hospedadorMemoria();
  let sesionDuranteEspera = "ventana-migrando";
  const sesionDinamica = () => sesionDuranteEspera;
  const terminaMigracionAlAdquirir = async (tarea) => {
    sesionDuranteEspera = "compartido";
    return tarea();
  };
  const bytesMigracion = apk(90, 91, 92);
  const sumaMigracion = await hashSha256(bytesMigracion);
  const registradaTrasMigracion = await registrar({ hospedador: hMigracion, sesion: sesionDinamica,
    bytes: bytesMigracion, sha256: sumaMigracion,
    modelo: { paquete: "com.ejemplo.migrada", actividad: ".MainActivity", nombre: "Migrada" },
    archivo: "migrada.apk", conBloqueo: terminaMigracionAlAdquirir });
  const manifiestoCompartido = JSON.parse(textoDe(hMigracion.ficheros,
    rutaManifiesto("compartido")) || "{}");
  const listaTrasMigracion = await listar({ hospedador: hMigracion, sesion: sesionDinamica,
    conBloqueo: async (tarea) => tarea() });
  const rutaRomMigrada = await romDeInstaladas({ hospedador: hMigracion, sesion: sesionDinamica,
    conBloqueo: async (tarea) => { sesionDuranteEspera = "compartido"; return tarea(); } });
  const escriturasAntesRomRepetida = hMigracion.escrituras;
  const rutaRomRepetida = await romDeInstaladas({ hospedador: hMigracion, sesion: sesionDinamica,
    conBloqueo: async (tarea) => tarea() });
  const romCompartida = JSON.parse(textoDe(hMigracion.ficheros, rutaRomMigrada) || "{}");
  comprueba(registradaTrasMigracion.cambio === "nueva" && manifiestoCompartido.apps?.length === 1 &&
    manifiestoCompartido.apps[0].paquete === "com.ejemplo.migrada" && listaTrasMigracion.apps.length === 1 &&
    rutaRomMigrada === RAIZ_INSTALADAS + "/compartido/rom.json" &&
    romCompartida.apps?.length === 1 && romCompartida.apps[0].paquete === "com.ejemplo.migrada" &&
    rutaRomRepetida === rutaRomMigrada && hMigracion.escrituras === escriturasAntesRomRepetida &&
    !hMigracion.ficheros.has(rutaManifiesto("ventana-migrando")),
  "la migración de sesión durante Web Lock registra y prepara la ROM compartida sin reescribir la misma ROM");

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

  // 4. Sin metadata no se registra el nombre de fichero; un paquete medido puede no declarar
  // una actividad launcher y aun así debe figurar en PackageManager.
  const sumaSinModelo = await hashSha256(apk(4, 5, 6));
  let rechazoSinModelo = false;
  try {
    await registrar({ hospedador: h, sesion: "sin-modelo", bytes: apk(4, 5, 6),
      sha256: sumaSinModelo, archivo: "Carpeta/Contador.apk" });
  } catch (e) { rechazoSinModelo = /metadata de paquete/.test(String(e && e.message)); }
  comprueba(rechazoSinModelo, "sin modelo medido no se debe registrar por nombre de fichero");
  const sinLauncher = await registrar({ hospedador: h, sesion: "sin-launcher", bytes: apk(4, 5, 6),
    sha256: sumaSinModelo, archivo: "sin-launcher.apk",
    modelo: { paquete: "com.sin.launcher", nombre: "Sin launcher", actividad: "" } });
  comprueba(sinLauncher.ficha.paquete === "com.sin.launcher" && !sinLauncher.ficha.actividad,
    "un paquete medido sin actividad launcher sigue siendo una fila real");

  // 4b. La APK importada también es la copia estable para encender/reiniciar, y un fallo de
  // escritura de metadata no puede dejar bytes nuevos con una ficha vieja.
  const ultimaAntes = await guardarUltimaApkBytes(h, bytesA, { paquete: modelo.paquete,
    tipo: "APK importada" });
  const ultimaLeida = await leerUltimaApk(h);
  comprueba(ultimaLeida.hay && ultimaLeida.meta.sha256 === sumaA &&
    JSON.stringify(h.ficheros.get(RUTA_ULTIMA_APK)) === JSON.stringify(bytesA),
  "la última APK importada debe persistir los mismos bytes medidos");
  const apkPrevia = h.ficheros.get(RUTA_ULTIMA_APK).slice();
  const metaPrevia = h.ficheros.get(RUTA_ULTIMA_META).slice();
  const escribirOriginal = h.escribir;
  let falloMeta = true;
  h.escribir = async (ruta, datos) => {
    if (ruta === RUTA_ULTIMA_META && falloMeta) {
      falloMeta = false;
      return { tipo: "error", error: "fixture: fallo de metadata" };
    }
    return escribirOriginal.call(h, ruta, datos);
  };
  let fallido = false;
  try { await guardarUltimaApkBytes(h, bytesB, { paquete: modelo.paquete, tipo: "reemplazo" }); }
  catch (e) { fallido = /se restauró la anterior/.test(String(e && e.message)); }
  h.escribir = escribirOriginal;
  comprueba(fallido && JSON.stringify(h.ficheros.get(RUTA_ULTIMA_APK)) === JSON.stringify(apkPrevia) &&
    JSON.stringify(h.ficheros.get(RUTA_ULTIMA_META)) === JSON.stringify(metaPrevia),
  "el fallo de metadata debe restaurar el par de última APK anterior");
  comprueba(ultimaAntes.sha256 === sumaA && (await leerUltimaApk(h)).hay,
    "la última APK anterior debe seguir usable después del rollback");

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

  // 7. borrados atómicos: borrar una exige borradoDelDisco; un borrado que falla no toca el
  // manifiesto; borrar todas deja el manifiesto vacío y los bytes fuera de OPFS.
  const bSesion = "borrar";
  const bytesUno = apk(11, 12, 13);
  const bytesDos = apk(21, 22, 23);
  const sumaUno = await hashSha256(bytesUno);
  const sumaDos = await hashSha256(bytesDos);
  const modeloUno = { paquete: "com.uno", actividad: ".MainActivity", nombre: "Uno" };
  const modeloDos = { paquete: "com.dos", actividad: ".MainActivity", nombre: "Dos" };
  const uno = await registrar({ hospedador: h, sesion: bSesion, bytes: bytesUno, sha256: sumaUno,
    modelo: modeloUno, archivo: "uno.apk", conBloqueo });
  const dos = await registrar({ hospedador: h, sesion: bSesion, bytes: bytesDos, sha256: sumaDos,
    modelo: modeloDos, archivo: "dos.apk", conBloqueo });
  const borrada = await borrarFicha({ hospedador: h, sesion: bSesion, paquete: "com.uno",
    sha256: sumaUno, conBloqueoInstaladas: conBloqueo });
  const trasBorrarUna = await listar({ hospedador: h, sesion: bSesion });
  comprueba(borrada.cambio === "borrada" && !h.ficheros.has(uno.ficha.ruta) &&
    h.ficheros.has(dos.ficha.ruta) && trasBorrarUna.apps.length === 1 &&
    trasBorrarUna.apps[0].paquete === "com.dos",
  "borrar una no dejó la ficha y los bytes coherentes");
  const sinVerificar = { ...h, limpiar: async () => ({ tipo: "limpiado" }) };
  let lanzoBorrado = false;
  const manifiestoAntesFallo = textoDe(h.ficheros, rutaManifiesto(bSesion));
  try {
    await borrarFicha({ hospedador: sinVerificar, sesion: bSesion, paquete: "com.dos",
      sha256: sumaDos });
  } catch (e) { lanzoBorrado = true; }
  comprueba(lanzoBorrado && h.ficheros.has(dos.ficha.ruta) &&
    textoDe(h.ficheros, rutaManifiesto(bSesion)) === manifiestoAntesFallo,
  "un borrado sin borradoDelDisco no debía tocar el manifiesto");
  let rechazaBorrado = false;
  try { await borrarVerificado(sinVerificar, dos.ficha.ruta); } catch (e) { rechazaBorrado = true; }
  comprueba(rechazaBorrado, "borrarVerificado tragó una respuesta sin borradoDelDisco");
  const todas = await borrarTodas({ hospedador: h, sesion: bSesion,
    conBloqueoInstaladas: conBloqueo });
  const vacio = JSON.parse(textoDe(h.ficheros, rutaManifiesto(bSesion)));
  const lecturaBorrada = await h.leer(dos.ficha.ruta);
  comprueba(todas.cambio === "borradas" && vacio.apps.length === 0 &&
    !h.ficheros.has(dos.ficha.ruta) && !lecturaBorrada.bytes,
  "borrar todas no dejó apps=[] y los bytes fuera de OPFS");

  // 8. auditoría inducida: OPFS lleno al reescribir el manifiesto de `borrarFicha`. El borrado
  // ya ocurrió, así que la única salida correcta es reponer los bytes, dejar el manifiesto
  // original y NO publicar `EVENTO_INSTALADAS`. Map en memoria, sin OPFS real.
  const sFallo = "fallo-manifiesto";
  const bytesFallo = apk(31, 32, 33);
  const sumaFallo = await hashSha256(bytesFallo);
  const registradaFallo = await registrar({ hospedador: h, sesion: sFallo, bytes: bytesFallo,
    sha256: sumaFallo,
    modelo: { paquete: "com.fallo", actividad: ".MainActivity", nombre: "Fallo" },
    archivo: "fallo.apk", conBloqueo });
  const rutaFallo = registradaFallo.ficha.ruta;
  const manifiestoFalloAntes = textoDe(h.ficheros, rutaManifiesto(sFallo));
  const hFallaManifiesto = {
    ...h,
    escribir: async (ruta, datos) => ruta === rutaManifiesto(sFallo)
      ? { tipo: "error", error: "cuota llena" }
      : h.escribir(ruta, datos),
  };
  const eventos = [];
  globalThis.document = {
    dispatchEvent(e) { if (e && e.type === EVENTO_INSTALADAS) eventos.push(e.type); },
  };
  let mensajeFallo = "";
  try {
    await borrarFicha({ hospedador: hFallaManifiesto, sesion: sFallo,
      paquete: "com.fallo", sha256: sumaFallo, conBloqueoInstaladas: conBloqueo });
  } catch (e) { mensajeFallo = String((e && e.message) || e); }
  delete globalThis.document;
  const leidoTrasFallo = await h.leer(rutaFallo);
  const repuestos = !!(leidoTrasFallo.bytes &&
    await hashSha256(leidoTrasFallo.bytes instanceof Uint8Array
      ? leidoTrasFallo.bytes : new Uint8Array(leidoTrasFallo.bytes)) === sumaFallo);
  const listadoTrasFallo = await listar({ hospedador: h, sesion: sFallo, conBloqueo });
  comprueba(repuestos && textoDe(h.ficheros, rutaManifiesto(sFallo)) === manifiestoFalloAntes &&
    listadoTrasFallo.apps.length === 1 && listadoTrasFallo.noDisponibles.length === 0 &&
    eventos.length === 0 && /cuota llena/.test(mensajeFallo),
  "fallo de manifiesto: bytes repuestos, ficha viva, sin evento y mensaje literal");

  // 9. el mismo fallo en `borrarTodas`, donde `limpiar` sí se lleva por delante el manifiesto:
  // se repone el manifiesto viejo y TODAS las apks, y tampoco se publica éxito.
  const sTodasFallo = "todas-fallo";
  const falloA = apk(41, 42, 43);
  const falloB = apk(51, 52, 53);
  const sumaFalloA = await hashSha256(falloA);
  const sumaFalloB = await hashSha256(falloB);
  const fA = await registrar({ hospedador: h, sesion: sTodasFallo, bytes: falloA,
    sha256: sumaFalloA, modelo: { paquete: "com.a", actividad: ".MainActivity", nombre: "A" },
    archivo: "a.apk", conBloqueo });
  const fB = await registrar({ hospedador: h, sesion: sTodasFallo, bytes: falloB,
    sha256: sumaFalloB, modelo: { paquete: "com.b", actividad: ".MainActivity", nombre: "B" },
    archivo: "b.apk", conBloqueo });
  const manifiestoTodasAntes = textoDe(h.ficheros, rutaManifiesto(sTodasFallo));
  const hFallaTodas = {
    ...h,
    escribir: async (ruta, datos) => {
      // Falla SOLO el manifiesto vacío que intenta escribir `borrarTodas`; reponer el viejo
      // (con dos apps) tiene que funcionar, o no habría salida posible.
      if (ruta === rutaManifiesto(sTodasFallo)) {
        const crudo = JSON.parse(new TextDecoder().decode(
          datos instanceof Uint8Array ? datos : new Uint8Array(datos)));
        if (Array.isArray(crudo.apps) && crudo.apps.length === 0) {
          return { tipo: "error", error: "cuota llena" };
        }
      }
      return h.escribir(ruta, datos);
    },
  };
  const eventosTodas = [];
  globalThis.document = {
    dispatchEvent(e) { if (e && e.type === EVENTO_INSTALADAS) eventosTodas.push(e.type); },
  };
  let mensajeTodas = "";
  try {
    await borrarTodas({ hospedador: hFallaTodas, sesion: sTodasFallo,
      conBloqueoInstaladas: conBloqueo });
  } catch (e) { mensajeTodas = String((e && e.message) || e); }
  delete globalThis.document;
  const trasTodas = await listar({ hospedador: h, sesion: sTodasFallo, conBloqueo });
  comprueba(textoDe(h.ficheros, rutaManifiesto(sTodasFallo)) === manifiestoTodasAntes &&
    trasTodas.apps.length === 2 && trasTodas.noDisponibles.length === 0 &&
    h.ficheros.has(fA.ficha.ruta) && h.ficheros.has(fB.ficha.ruta) &&
    eventosTodas.length === 0 && /cuota llena/.test(mensajeTodas),
  "borrar todas con fallo: manifiesto y dos apks repuestos, sin ficha muerta ni evento");

  if (idaVuelta && huérfanaRechazada) {
    console.log("manifiesto 1 app, sha256 coincide, huérfana rechazada");
  }
  console.log(fallos ? `PRUEBA FALLA: ${fallos} problemas` : "prueba de instaladas: todo en orden");
  process.exitCode = fallos ? 1 : 0;
})();
