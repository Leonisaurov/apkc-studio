// Prueba de nodo del registro de apps instaladas: un hospedador en memoria con la misma API
// que el worker expone a la página (leer/escribir/limpiar, respuestas con `tipo`). No levanta
// servidor, no usa red, no escribe en disco y no necesita navegador ni wasm.
//   node prueba-instaladas.js
import { hashSha256 } from "./ultima-apk.js";
import { registrar, listar, borrarFicha, borrarTodas, borrarVerificado, EVENTO_INSTALADAS,
  rutaDentroDe, rutaApk, rutaManifiesto, rutaRom, romDeInstaladas, sanitizarSesion, RAIZ_INSTALADAS } from "./instaladas.js";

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

  // 2. idempotencia: la misma apk no duplica la ficha ni reescribe el manifiesto.
  const antes = textoDe(h.ficheros, rutaManifiesto(sesion));
  const repetido = await registrar({ hospedador: h, sesion, bytes: bytesA, sha256: sumaA,
    modelo, archivo: "otro-nombre.apk", fecha: "2026-11-26T11:00:00.000Z" });
  comprueba(repetido.cambio === "sin-cambios", "la misma apk debería ser idempotente");
  comprueba(textoDe(h.ficheros, rutaManifiesto(sesion)) === antes,
    "la repetición reescribió el manifiesto");
  const trasRepetir = await listar({ hospedador: h, sesion });
  comprueba(trasRepetir.apps.length === 1, "la repetición duplicó la app");

  // Rótulo provisional: la reapertura solo corrige el nombre si ambas copias
  // conservan la huella. No modifica bytes, fecha, actividad ni cantidad.
  const legado = hospedadorMemoria();
  const opciones = { hospedador: legado, sesion, bytes: bytesA, sha256: sumaA, archivo: "legado.apk", conBloqueo };
  const previa = await registrar({ ...opciones, modelo: { ...modelo, nombre: modelo.paquete },
    fecha: "2026-11-26T13:00:00.000Z" });
  const manifiestoLegado = textoDe(legado.ficheros, rutaManifiesto(sesion));
  const rutasEscritas = [];
  const escribirLegado = legado.escribir;
  legado.escribir = (ruta, bytes) => { rutasEscritas.push(ruta); return escribirLegado(ruta, bytes); };
  const engaño = await registrar({ ...opciones, bytes: apk(0, 0, 0, 0), modelo, soloEtiqueta:true });
  comprueba(engaño.cambio === "sin-cambios", "no corrige con bytes reabiertos de otra APK");
  legado.ficheros.set(previa.ficha.ruta, apk(0, 0, 0, 0));
  const corrupta = await registrar({ ...opciones, modelo, soloEtiqueta:true });
  comprueba(corrupta.cambio === "sin-cambios" && rutasEscritas.length === 0 &&
    textoDe(legado.ficheros, rutaManifiesto(sesion)) === manifiestoLegado,
    "no corrige si cambió la copia instalada");
  legado.ficheros.set(previa.ficha.ruta, bytesA.slice());
  const reparada = await registrar({ ...opciones,
    modelo: { ...modelo, nombre: "Contador <b>Ω</b>", actividad: ".NoCambiar" }, soloEtiqueta:true });
  comprueba(reparada.cambio === "etiqueta" &&
    JSON.stringify(reparada.ficha) === JSON.stringify({ ...previa.ficha, nombre: "Contador <b>Ω</b>" }) &&
    reparada.manifiesto.actualizado === previa.manifiesto.actualizado &&
    reparada.manifiesto.apps.length === 1 &&
    rutasEscritas.join() === rutaManifiesto(sesion) &&
    await hashSha256(legado.ficheros.get(previa.ficha.ruta)) === sumaA,
    "la reapertura solo corrige el nombre con copia APK y metadatos preservados");
  const noAñadida = await registrar({ ...opciones, modelo: { ...modelo, paquete:"com.otro.paquete" }, soloEtiqueta:true });
  const noSobrescrita = await registrar({ ...opciones, modelo, soloEtiqueta:true });
  comprueba(noAñadida.cambio === "sin-cambios" && noSobrescrita.cambio === "sin-cambios" &&
    rutasEscritas.length === 1, "la reapertura no instala ni sobrescribe una etiqueta ya medida");
  console.log("STUDIO_APK_ETIQUETA_REPARACION_CONFINADA_OK");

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

  // La migración conserva el lock del registro y cambia el puntero antes de
  // liberarlo. La ROM debe resolver la sesión después de esperar ese lock.
  const hRom = hospedadorMemoria();
  const viejo = "rom-ventana";
  const compartido = "compartido";
  let sesionDuranteMigracion = viejo;
  const dato = { version: 1, sesion: compartido, apps: [{ paquete: "com.rom.probada", nombre: "ROM medida", actividad: ".Main" }] };
  await hRom.escribir(rutaManifiesto(compartido), new TextEncoder().encode(JSON.stringify(dato)));
  const rutaMontada = await romDeInstaladas({
    hospedador: hRom, sesion: () => sesionDuranteMigracion,
    conBloqueo: async (tarea) => {
      await hRom.limpiar(RAIZ_INSTALADAS + "/" + viejo);
      sesionDuranteMigracion = compartido;
      return tarea();
    },
  });
  comprueba(rutaMontada === rutaRom(compartido) && !hRom.ficheros.has(rutaRom(viejo)) &&
    textoDe(hRom.ficheros, rutaMontada) ===
      JSON.stringify({ apps: [{ paquete: "com.rom.probada", etiqueta: "ROM medida", actividad: ".Main" }] }),
    "la ROM espera el cambio de registro y no recrea la carpeta que borró la migración");

  // Solo viajan bytes medidos: igual tamaño o una ficha correcta no bastan.
  const bytesIcono = apk(5, 6, 7);
  const fichaIcono = {
    paquete: "com.icono.real", nombre: "Icono real", actividad: ".Main",
    bytes: bytesIcono.length, sha256: await hashSha256(bytesIcono),
  };
  fichaIcono.ruta = rutaApk(compartido, fichaIcono.paquete, fichaIcono.sha256.slice(0, 12));
  const fichaInventada = { ...fichaIcono, paquete:"com.no.medido", origen:"nombre-de-fichero" };
  await hRom.escribir(fichaIcono.ruta, bytesIcono);
  await hRom.escribir(rutaManifiesto(compartido), new TextEncoder().encode(JSON.stringify({
    ...dato, apps:[fichaIcono, fichaInventada],
  })));
  const opcionesIcono = { hospedador:hRom, sesion:compartido, incluirIconos:true };
  const conIcono = await romDeInstaladas(opcionesIcono);
  const romIcono = JSON.parse(textoDe(hRom.ficheros, conIcono.ruta));
  comprueba(conIcono.catalogo?.nonce?.length === 32 &&
    conIcono.catalogo.iconos.length === 1 &&
    romIcono.apps.length === 1 && romIcono.apps[0].iconoSha256 === fichaIcono.sha256 &&
    !/datos|nonce/.test(textoDe(hRom.ficheros, conIcono.ruta)),
  "icono verificado por huella local y metadatos sin bytes; la ficha no medida no aparece");
  await hRom.escribir(fichaIcono.ruta, apk(8, 6, 7));
  const sinIcono = await romDeInstaladas(opcionesIcono);
  comprueba(sinIcono.catalogo === null && !/iconoSha256/.test(textoDe(hRom.ficheros, sinIcono.ruta)),
    "un APK alterado del mismo tamaño no puede aportar píxeles");

  if (idaVuelta && huérfanaRechazada) {
    console.log("manifiesto 1 app, sha256 coincide, huérfana rechazada");
  }
  console.log(fallos ? `PRUEBA FALLA: ${fallos} problemas` : "prueba de instaladas: todo en orden");
  process.exitCode = fallos ? 1 : 0;
})();
