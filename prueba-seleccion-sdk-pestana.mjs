import test from "node:test";
import assert from "node:assert/strict";
import * as pestana from "./pestana.js";
import {
  CATALOGO_SDK, PLATAFORMAS_SDK, crearSeleccionSdk, capturarSdkParaBuild,
} from "./catalogo-sdk.mjs";

const manifiesto = (min, target, comentario = "") =>
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x">' +
  comentario + '<uses-sdk android:minSdkVersion="' + min + '" android:targetSdkVersion="' + target +
  '"/><application/></manifest>';

function montarEntorno() {
  const descriptor = CATALOGO_SDK.porId("google-34");
  const shaBytes = Uint8Array.from(descriptor.sha256.match(/../g).map((h) => parseInt(h, 16)));
  const elems = new Map([
    ["api-version", {
      value: "34",
      options: ["27", "28", "29", "30", "31", "32", "33", "34", "35"]
        .map((value) => ({ value, disabled: false })),
    }],
    ["v4-compilar", { checked: true }],
    ["inc-compilar", { checked: true }],
    ["ultimo-codigo", { textContent: "" }],
    ["estado-pestana", { textContent: "" }],
    ["estado-jar", { textContent: "" }],
    ["detalle-sdk", { classList: { toggle() {} } }],
    ["sdk-badge", { hidden: true, textContent: "" }],
    ["abrir-dialogo-sdk", { textContent: "", classList: { toggle() {} } }],
  ]);
  const descriptorDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const descriptorNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "document", {
    configurable: true, writable: true,
    value: {
      getElementById: (id) => elems.get(id) || null,
      querySelector: () => null, querySelectorAll: () => [],
      createElement: () => ({ style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} } }),
      body: { dataset: {} }, documentElement: { dataset: {} },
      addEventListener() {}, removeEventListener() {},
    },
  });
  let cola = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, writable: true,
    value: { locks: { request(_nombre, _opciones, tarea) {
      const turno = cola.then(() => tarea());
      cola = turno.catch(() => {});
      return turno;
    } } },
  });
  const h = pestana.hospedador;
  const metodos = ["cwd", "ejecutar", "bytes", "escribir", "limpiar", "escucharSalida", "cancelar", "leer", "texto", "arbol", "refrescar"];
  const originales = Object.fromEntries(metodos.map((m) => [m, h[m]]));
  const archivos = new Map();
  const erroresMapa = new Map();
  const escrituras = [];
  let jarPresente = true;
  let jarMarca = "buena";
  let jarCache = null;
  let manifiestoActual = manifiesto(21, 34);
  let refrescos = 0;
  let errorRefresco = null;
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: async (_algoritmo, bytes) => bytes?.marca === "otro"
      ? new Uint8Array(32).fill(0) : shaBytes } },
  });
  h.leer = async (ruta) => {
    if (ruta === "/sdk/android.jar") {
      return jarPresente ? { bytes: { length: descriptor.bytes, marca: jarCache ?? jarMarca } } : {};
    }
    if (erroresMapa.has(ruta)) return { tipo: "error", error: erroresMapa.get(ruta) };
    if (archivos.has(ruta)) return { bytes: new TextEncoder().encode(archivos.get(ruta)) };
    return { tipo: "contenido", bytes: null };
  };
  h.texto = async (ruta) => ruta === "/proyecto/AndroidManifest.xml"
    ? manifiestoActual : (archivos.get(ruta) || "");
  h.escribir = async (ruta, datos) => {
    const texto = datos instanceof Uint8Array ? new TextDecoder().decode(datos) : String(datos);
    archivos.set(ruta, texto);
    escrituras.push({ ruta, texto });
    return { tipo: "ok" };
  };
  h.bytes = async () => null;
  h.cwd = async () => {};
  h.ejecutar = async () => ({ tipo: "terminado", codigo: 0, consola: "" });
  h.limpiar = async () => {};
  h.escucharSalida = () => {};
  h.cancelar = async () => true;
  h.arbol = async () => ({ nodos: [] });
  h.refrescar = async (ruta) => {
    refrescos += 1;
    if (ruta === "/sdk/android.jar") jarCache = jarMarca;
    return errorRefresco ? { tipo: "error", error: errorRefresco } : { tipo: "refrescado" };
  };
  return {
    descriptor, h, archivos, escrituras, elements: elems, p34: PLATAFORMAS_SDK["34"],
    apiVersion: elems.get("api-version"),
    setManifiesto: (texto) => { manifiestoActual = texto; },
    setJarPresente: (v) => { jarPresente = v; },
    setJarMarca: (m) => { jarMarca = m; },
    setJarCache: (m) => { jarCache = m; },
    getRefrescos: () => refrescos,
    setErrorRefresco: (mensaje) => { errorRefresco = mensaje; },
    setErrorMapa: (mensaje) => {
      if (mensaje === null) erroresMapa.delete("/sdk/seleccion-sdk.json");
      else erroresMapa.set("/sdk/seleccion-sdk.json", mensaje);
    },
    restaurar() {
      for (const [m, fn] of Object.entries(originales)) h[m] = fn;
      if (descriptorDoc) Object.defineProperty(globalThis, "document", descriptorDoc);
      else delete globalThis.document;
      if (descriptorNav) Object.defineProperty(globalThis, "navigator", descriptorNav);
      else delete globalThis.navigator;
      if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
      else delete globalThis.crypto;
    },
  };
}

test("decirEstadoJar persiste la selección con reintento, rearmado, comentarios y limpieza", async () => {
  const env = montarEntorno();
  const { h, escrituras, archivos, p34, descriptor } = env;
  const escribirBase = h.escribir;
  let fallos = 1;
  h.escribir = async (ruta, datos) => {
    if (ruta === "/sdk/seleccion-sdk.json" && fallos > 0) {
      fallos -= 1;
      return { tipo: "error", error: "cuota" };
    }
    return escribirBase(ruta, datos);
  };
  try {
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json").length, 0);
    assert.equal(archivos.has("/sdk/seleccion-sdk.json"), false,
      "una escritura fallida no deja el archivo como persistido");

    // La segunda verificación reintenta la escritura aunque la selección no haya cambiado.
    assert.equal(await pestana.decirEstadoJar(), true);
    let guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, 1);
    const seleccion = JSON.parse(guardadas[0].texto)["/proyecto"];
    assert.equal(seleccion.proyectoId, "/proyecto");
    assert.equal(seleccion.descriptorId, "google-34");
    assert.equal(seleccion.proveedor, "google");
    assert.equal(seleccion.revision, descriptor.revision);
    assert.equal(seleccion.sha256, descriptor.sha256);
    assert.equal(seleccion.bytes, descriptor.bytes);
    assert.equal(seleccion.compileSdk, 34);
    assert.equal(seleccion.minSdk, 21);
    assert.equal(seleccion.targetSdk, 34);
    assert.equal(seleccion.runtimeSdk, null);
    assert.equal(seleccion.rutaCanonica, CATALOGO_SDK.rutaCanonica(descriptor));

    const vigente = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(vigente.descriptorId, "google-34");
    assert.equal(vigente.minSdk, 21);
    assert.equal(vigente.targetSdk, 34);
    assert.equal(await pestana.seleccionSdkParaCompilar({ ...p34 }), null,
      "otra instancia de plataforma no pasa el guard de identidad");

    const antes = escrituras.length;
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(escrituras.length, antes + 1,
      "cada verificación refresca el mapa de OPFS y lo reescribe sin saltar por marca local");

    // Rearmar en la captura de build: cambia el manifiesto sin volver a llamar decirEstadoJar.
    const antesRearme = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json").length;
    env.setManifiesto(manifiesto(24, 34));
    const rearmada = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(rearmada.minSdk, 24);
    assert.equal(rearmada.targetSdk, 34);
    guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, antesRearme + 1);

    // Un comentario XML con minSdk/targetSdk falsos no cambia los ajustes efectivos.
    const antesComentario = guardadas.length;
    env.setManifiesto(manifiesto(23, 33,
      '<!-- <uses-sdk android:minSdkVersion="19" android:targetSdkVersion="19"/> -->'));
    assert.equal(await pestana.decirEstadoJar(), true);
    guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, antesComentario + 1);
    const conComentario = JSON.parse(guardadas[guardadas.length - 1].texto)["/proyecto"];
    assert.equal(conComentario.minSdk, 23);
    assert.equal(conComentario.targetSdk, 33);

    // Cambiar de plataforma invalida la marca en memoria hasta volver a verificar el JAR.
    env.apiVersion.value = "27";
    pestana.fijarPlataformaVerificada();
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null);
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null,
      "volver a la plataforma no recupera una marca sin verificar el JAR");
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "google-34");

    // Un archivo de selecciones corrupto no se pisa; la selección sigue en memoria para el build.
    env.archivos.set("/sdk/seleccion-sdk.json", "{corrupto");
    env.setManifiesto(manifiesto(22, 34));
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(env.archivos.get("/sdk/seleccion-sdk.json"), "{corrupto");
    const enMemoria = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(enMemoria.minSdk, 22);
    assert.equal(enMemoria.targetSdk, 34);

    env.setJarPresente(false);
    assert.equal(await pestana.decirEstadoJar(), false);
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null,
      "un JAR ausente no deja selección vigente para compilar");
  } finally {
    env.restaurar();
  }
});

test("una consulta vieja de decirEstadoJar no borra la marca verificada de otra más nueva", async () => {
  const env = montarEntorno();
  const { h, descriptor, p34 } = env;
  let lecturas = 0;
  let liberarMala;
  h.leer = async (ruta) => {
    if (ruta !== "/sdk/android.jar") return {};
    lecturas += 1;
    return { bytes: { length: descriptor.bytes, marca: lecturas === 1 ? "mala" : "buena" } };
  };
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: (_algoritmo, bytes) => {
      if (bytes && bytes.marca === "mala") {
        return new Promise((resolve) => {
          liberarMala = () => resolve(new Uint8Array(32).fill(0));
        });
      }
      return Promise.resolve(Uint8Array.from(
        descriptor.sha256.match(/../g).map((x) => parseInt(x, 16))));
    } } },
  });
  try {
    const pA = pestana.decirEstadoJar();
    for (let i = 0; i < 100 && typeof liberarMala !== "function"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    assert.equal(typeof liberarMala, "function", "la primera consulta quedó esperando el digest");
    const pB = pestana.decirEstadoJar();
    assert.equal(await pB, true);
    const vigenteB = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(vigenteB.descriptorId, "google-34");

    liberarMala();
    assert.equal(await pA, false);
    const trasA = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(trasA?.descriptorId, "google-34",
      "la consulta vieja no puede borrar la marca de la verificación nueva");
    assert.equal(trasA?.compileSdk, 34);
  } finally {
    env.restaurar();
    if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
    else delete globalThis.crypto;
  }
});

test("un error de lectura del mapa SDK no destruye la entrada de otro proyecto", async () => {
  const env = montarEntorno();
  const { archivos, escrituras, p34 } = env;
  env.setManifiesto(manifiesto(25, 34));
  try {
    assert.equal(await pestana.decirEstadoJar(), true);
    const escriturasAntes = escrituras.length;
    const mapaPrevio = JSON.parse(archivos.get("/sdk/seleccion-sdk.json"));
    mapaPrevio["/otro"] = { proyectoId: "/otro", descriptorId: "apkc-34" };
    const textoPrevio = JSON.stringify(mapaPrevio);
    archivos.set("/sdk/seleccion-sdk.json", textoPrevio);

    env.setErrorMapa("EIO");
    env.setManifiesto(manifiesto(26, 34));
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(escrituras.length, escriturasAntes, "un error de lectura no escribe el mapa");
    assert.equal(archivos.get("/sdk/seleccion-sdk.json"), textoPrevio,
      "el error de lectura no pisa las entradas existentes");
    const enMemoria = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(enMemoria.minSdk, 26);

    env.setErrorMapa(null);
    env.setManifiesto(manifiesto(27, 34));
    assert.equal(await pestana.decirEstadoJar(), true);
    const despues = JSON.parse(archivos.get("/sdk/seleccion-sdk.json"));
    assert.equal(despues["/otro"].descriptorId, "apkc-34",
      "al reintentar se conserva la entrada de otro proyecto");
    assert.equal(despues["/proyecto"].minSdk, 27);
  } finally {
    env.restaurar();
  }
});

test("compilarCon no compila si el JAR cambió después de verificar dentro del candado", async () => {
  const env = montarEntorno();
  const { h, p34 } = env;
  let ejecuciones = 0;
  h.ejecutar = async () => { ejecuciones += 1; return { tipo: "terminado", codigo: 0, consola: "" }; };
  h.cwd = async () => {};
  try {
    assert.equal(await pestana.decirEstadoJar(), true);
    const seleccion = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(await pestana.verificarJarSdkParaCompilar("/sdk/android.jar", seleccion), null);
    env.setJarMarca("otro");
    // El espejo del worker conserva los bytes viejos: verificar debe refrescar desde disco.
    env.setJarCache("buena");
    const refrescosAntes = env.getRefrescos();
    assert.match(await pestana.verificarJarSdkParaCompilar("/sdk/android.jar", seleccion),
      /cambió después de verificar/);
    assert.ok(env.getRefrescos() > refrescosAntes, "verificar refresca el JAR antes de leerlo");

    const refrescarOriginal = h.refrescar;
    h.refrescar = async () => undefined;
    assert.match(await pestana.verificarJarSdkParaCompilar("/sdk/android.jar", seleccion),
      /No se pudo refrescar el android\.jar/);
    h.refrescar = refrescarOriginal;

    const r = await pestana.compilarCon(
      { ruta: "/sdk/debug.keystore", pass: "android", alias: "androiddebugkey" },
      "debug", {}, p34,
    );
    assert.equal(ejecuciones, 0, "no se invocó apkc con un JAR distinto al verificado");
    assert.equal(r?.tipo, "error");
    assert.match(String(r?.error), /cambió después de verificar/);
    assert.equal(env.elements.get("ultimo-codigo").textContent, "no compilé");
    assert.match(env.elements.get("estado-pestana").textContent, /la compilación falló/);
  } finally {
    env.restaurar();
  }
});

test("selección canónica persistida compila desde su ruta sin alias legacy y rechaza bytes ajenos", async () => {
  const env = montarEntorno();
  const { h, descriptor, archivos, p34 } = env;
  const canonica = CATALOGO_SDK.rutaCanonica(descriptor);
  const leerBase = h.leer;
  let lecturaLegacy = 0;
  let jarCanonico = { bytes: { length: descriptor.bytes, marca: "buena" } };
  h.leer = async (ruta) => {
    if (ruta === canonica) return jarCanonico;
    if (ruta === "/sdk/android.jar") { lecturaLegacy += 1; return { bytes: null }; }
    return leerBase(ruta);
  };
  const shaBytes = Uint8Array.from(descriptor.sha256.match(/../g).map((x) => parseInt(x, 16)));
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const seleccion = capturarSdkParaBuild(crearSeleccionSdk({
      proyectoId: "/proyecto", descriptorId: "google-34", compileSdk: 34,
      minSdk: 21, targetSdk: 34,
    }));
    await pestana.guardarSeleccionSdkProyecto(seleccion);
    assert.equal(await pestana.decirEstadoJar(), true,
      "la copia canónica del descriptor google-34 se verifica sin alias legacy");
    assert.equal(lecturaLegacy, 0, "no se leyó el alias legacy");
    assert.match(env.elements.get("estado-jar").textContent, /ruta canónica/);
    const resuelto = await pestana.resolverSdkProyectoParaCompilar(p34);
    assert.equal(resuelto?.ruta, canonica);
    assert.equal(resuelto?.seleccion.descriptorId, "google-34");
    assert.equal(resuelto?.seleccion.proveedor, "google");
    assert.equal(resuelto?.seleccion.revision, descriptor.revision);
    assert.equal(resuelto?.seleccion.minSdk, 21);
    assert.equal(resuelto?.seleccion.targetSdk, 34);
    assert.equal(pestana.RUTA_JAR, canonica);

    // La solicitud y el argv usan la ruta canónica, no el alias legacy.
    let argvCompilado = null;
    h.ejecutar = async (argv) => {
      argvCompilado = argv;
      return { tipo: "terminado", codigo: 0, consola: "" };
    };
    await pestana.compilarCon(
      { ruta: "/sdk/debug.keystore", pass: "android", alias: "androiddebugkey" },
      "debug", { incremental: false }, p34);
    assert.ok(argvCompilado, "se invocó la compilación");
    const iJar = argvCompilado.indexOf("--android-jar");
    assert.equal(argvCompilado[iJar + 1], canonica);
    assert.equal(argvCompilado.includes("/sdk/android.jar"), false);
    assert.equal(lecturaLegacy, 0);

    // Al recargar, la identidad persistida restaura la API del proyecto.
    env.apiVersion.value = "27";
    pestana.fijarPlataformaVerificada();
    assert.equal(env.apiVersion.value, "27");
    const restaurada = await pestana.restaurarSeleccionSdkProyecto();
    assert.equal(restaurada?.descriptorId, "google-34");
    assert.equal(env.apiVersion.value, "34");
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "google-34");

    // Cambiar los bytes canónicos (aunque sea por un JAR válido de otro proveedor) falla cerrado
    // y no sustituye la selección por el alias legacy.
    jarCanonico = { bytes: { length: descriptor.bytes, marca: "otro" } };
    assert.equal(await pestana.decirEstadoJar(), false);
    assert.match(env.elements.get("estado-jar").textContent,
      /no se sustituye por otro proveedor/);
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null);
    assert.equal((await pestana.leerSeleccionSdkProyecto("/proyecto"))?.descriptorId, "google-34");

    // Un JAR válido de APKC 34 en la ruta canónica de google-34 tampoco se acepta como google-34.
    const apkc = CATALOGO_SDK.porId("apkc-34");
    const apkcSha = Uint8Array.from(apkc.sha256.match(/../g).map((x) => parseInt(x, 16)));
    Object.defineProperty(globalThis, "crypto", {
      configurable: true, writable: true,
      value: { subtle: { digest: async (_algoritmo, bytes) =>
        bytes?.marca === "apkc" ? apkcSha : shaBytes } },
    });
    jarCanonico = { bytes: { length: apkc.bytes, marca: "apkc" } };
    assert.equal(await pestana.decirEstadoJar(), false);
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null);
    assert.equal((await pestana.leerSeleccionSdkProyecto("/proyecto"))?.descriptorId, "google-34");
  } finally {
    if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
    else delete globalThis.crypto;
    env.restaurar();
  }
});

test("selecciones concurrentes de la misma API no dejan ganar a la respuesta vieja", async () => {
  const env = montarEntorno();
  const { h, p34 } = env;
  const google = CATALOGO_SDK.porId("google-34");
  const apkc = CATALOGO_SDK.porId("apkc-34");
  const rutaGoogle = CATALOGO_SDK.rutaCanonica(google);
  const rutaApkc = CATALOGO_SDK.rutaCanonica(apkc);
  const leerBase = h.leer;
  let avisarGoogle;
  const googleLeida = new Promise((r) => { avisarGoogle = r; });
  let soltarGoogle;
  const googleDetenida = new Promise((r) => { soltarGoogle = r; });
  h.leer = async (ruta) => {
    if (ruta === rutaGoogle) {
      avisarGoogle();
      await googleDetenida;
      return { bytes: { length: google.bytes, marca: "google" } };
    }
    if (ruta === rutaApkc) return { bytes: { length: apkc.bytes, marca: "apkc" } };
    if (ruta === "/sdk/android.jar") return { bytes: null };
    return leerBase(ruta);
  };
  const shaGoogle = Uint8Array.from(google.sha256.match(/../g).map((x) => parseInt(x, 16)));
  const shaApkc = Uint8Array.from(apkc.sha256.match(/../g).map((x) => parseInt(x, 16)));
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: async (_algoritmo, bytes) =>
      bytes?.marca === "apkc" ? shaApkc : shaGoogle } },
  });
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const pGoogle = pestana.seleccionarDescriptorSdkProyecto("google-34");
    await googleLeida;
    const pApkc = await pestana.seleccionarDescriptorSdkProyecto("apkc-34");
    assert.equal(pApkc.ok, true);
    assert.equal(pApkc.descriptor.id, "apkc-34");
    soltarGoogle();
    const resultadoGoogle = await pGoogle;
    assert.equal(resultadoGoogle.ok, false);
    assert.match(resultadoGoogle.motivo, /reemplazó a esta solicitud/);
    const persistida = await pestana.leerSeleccionSdkProyecto("/proyecto");
    assert.equal(persistida?.descriptorId, "apkc-34",
      "la respuesta vieja de Google no pisa la selección APKC ya persistida");
    assert.equal(pestana.RUTA_JAR, rutaApkc);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "apkc-34");
  } finally {
    soltarGoogle();
    if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
    else delete globalThis.crypto;
    env.restaurar();
  }
});

test("una escritura de selección completada no se informa como fallida si otra falla al superarla", async () => {
  const env = montarEntorno();
  const { h, p34 } = env;
  const google = CATALOGO_SDK.porId("google-34");
  const rutaGoogle = CATALOGO_SDK.rutaCanonica(google);
  const leerBase = h.leer;
  const escribirBase = h.escribir;
  h.leer = async (ruta) => {
    if (ruta === rutaGoogle) return { bytes: { length: google.bytes, marca: "buena" } };
    if (ruta === "/sdk/android.jar") return { bytes: null };
    if (ruta.startsWith("/sdk/catalogo/")) return { bytes: null };
    return leerBase(ruta);
  };
  let avisarEscritura;
  const escrituraIniciada = new Promise((r) => { avisarEscritura = r; });
  let soltarEscritura;
  const escrituraPausada = new Promise((r) => { soltarEscritura = r; });
  let pausada = false;
  h.escribir = async (ruta, datos) => {
    if (ruta === "/sdk/seleccion-sdk.json" && !pausada) {
      pausada = true;
      avisarEscritura();
      await escrituraPausada;
    }
    return escribirBase(ruta, datos);
  };
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const pGoogle = pestana.seleccionarDescriptorSdkProyecto("google-34");
    await escrituraIniciada;
    // Mientras Google está en `hospedador.escribir`, entra APKC 34 sin JAR y falla.
    const apkc = await pestana.seleccionarDescriptorSdkProyecto("apkc-34");
    assert.equal(apkc.ok, false);
    soltarEscritura();
    const googleFinal = await pGoogle;
    assert.equal(googleFinal.ok, true,
      "la escritura ya completada de Google no se informa como no guardada");
    const persistida = await pestana.leerSeleccionSdkProyecto("/proyecto");
    assert.equal(persistida?.descriptorId, "google-34");
    assert.equal(pestana.RUTA_JAR, rutaGoogle);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "google-34");
  } finally {
    soltarEscritura?.();
    env.restaurar();
  }
});

test("dos selecciones válidas concurrentes devuelven recibos coherentes y la última persiste", async () => {
  const env = montarEntorno();
  const { h, p34 } = env;
  const google = CATALOGO_SDK.porId("google-34");
  const apkc = CATALOGO_SDK.porId("apkc-34");
  const rutaGoogle = CATALOGO_SDK.rutaCanonica(google);
  const rutaApkc = CATALOGO_SDK.rutaCanonica(apkc);
  const leerBase = h.leer;
  const escribirBase = h.escribir;
  h.leer = async (ruta) => {
    if (ruta === rutaGoogle) return { bytes: { length: google.bytes, marca: "google" } };
    if (ruta === rutaApkc) return { bytes: { length: apkc.bytes, marca: "apkc" } };
    if (ruta === "/sdk/android.jar") return { bytes: null };
    return leerBase(ruta);
  };
  let avisarEscritura;
  const escrituraIniciada = new Promise((r) => { avisarEscritura = r; });
  let soltarEscritura;
  const escrituraPausada = new Promise((r) => { soltarEscritura = r; });
  let pausada = false;
  h.escribir = async (ruta, datos) => {
    if (ruta === "/sdk/seleccion-sdk.json" && !pausada) {
      pausada = true;
      avisarEscritura();
      await escrituraPausada;
    }
    return escribirBase(ruta, datos);
  };
  const shaGoogle = Uint8Array.from(google.sha256.match(/../g).map((x) => parseInt(x, 16)));
  const shaApkc = Uint8Array.from(apkc.sha256.match(/../g).map((x) => parseInt(x, 16)));
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: async (_algoritmo, bytes) =>
      bytes?.marca === "apkc" ? shaApkc : shaGoogle } },
  });
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const pGoogle = pestana.seleccionarDescriptorSdkProyecto("google-34");
    await escrituraIniciada;
    const pApkc = pestana.seleccionarDescriptorSdkProyecto("apkc-34");
    soltarEscritura();
    const [rGoogle, rApkc] = await Promise.all([pGoogle, pApkc]);
    assert.equal(rGoogle.ok, true);
    assert.equal(rGoogle.descriptor.id, "google-34");
    assert.equal(rGoogle.ruta, rutaGoogle);
    assert.equal(rGoogle.seleccion.descriptorId, "google-34",
      "el recibo de Google no mezcla el descriptor de APKC");
    assert.equal(rGoogle.seleccion.rutaCanonica, rutaGoogle);
    assert.equal(rGoogle.seleccion.sha256, google.sha256);
    assert.equal(rApkc.ok, true);
    assert.equal(rApkc.descriptor.id, "apkc-34");
    assert.equal(rApkc.ruta, rutaApkc);
    assert.equal(rApkc.seleccion.descriptorId, "apkc-34");
    assert.equal(rApkc.seleccion.rutaCanonica, rutaApkc);
    assert.equal(rApkc.seleccion.sha256, apkc.sha256);
    const persistida = await pestana.leerSeleccionSdkProyecto("/proyecto");
    assert.equal(persistida?.descriptorId, "apkc-34");
    assert.equal(pestana.RUTA_JAR, rutaApkc);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "apkc-34");

    // Simula recarga: se pierde la memoria y la selección persistida restaura APKC.
    env.apiVersion.value = "27";
    pestana.fijarPlataformaVerificada();
    const restaurada = await pestana.restaurarSeleccionSdkProyecto();
    assert.equal(restaurada?.descriptorId, "apkc-34");
    assert.equal(env.apiVersion.value, "34");
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(pestana.RUTA_JAR, rutaApkc);
    assert.equal((await pestana.seleccionSdkParaCompilar(p34))?.descriptorId, "apkc-34");
  } finally {
    soltarEscritura?.();
    if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
    else delete globalThis.crypto;
    env.restaurar();
  }
});

test("compilarCon falla cerrado si el SDK cambia al guardar o falta captura explícita", async () => {
  const env = montarEntorno();
  const { h, descriptor, p34 } = env;
  const canonica = CATALOGO_SDK.rutaCanonica(descriptor);
  const leerBase = h.leer;
  h.leer = async (ruta) => {
    if (ruta === canonica) return { bytes: { length: descriptor.bytes, marca: "buena" } };
    if (ruta === "/sdk/android.jar") return { bytes: null };
    return leerBase(ruta);
  };
  const escribirBase = h.escribir;
  const ejecutarBase = h.ejecutar;
  let ejecuciones = 0;
  h.ejecutar = async () => {
    ejecuciones += 1;
    return { tipo: "terminado", codigo: 0, consola: "" };
  };
  const listaAntes = pestana.DOCUMENTOS.lista;
  const activaAntes = pestana.DOCUMENTOS.activa;
  const sucioAntes = pestana.estadoPestana.sucio;
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    await pestana.guardarSeleccionSdkProyecto(capturarSdkParaBuild(crearSeleccionSdk({
      proyectoId: "/proyecto", descriptorId: "google-34", compileSdk: 34,
      minSdk: 21, targetSdk: 34,
    })));
    assert.equal(await pestana.decirEstadoJar(), true);
    // Guardar un documento cambia la plataforma/SDK a mitad del guardado previo al build.
    h.escribir = async (ruta, datos) => {
      const r = await escribirBase(ruta, datos);
      if (ruta === "/proyecto/A.java") {
        env.apiVersion.value = "27";
        pestana.fijarPlataformaVerificada();
      }
      return r;
    };
    pestana.DOCUMENTOS.lista = [
      { ruta: "/proyecto/A.java", texto: "hola", sucio: true, soloLectura: false },
    ];
    pestana.DOCUMENTOS.activa = null;
    pestana.estadoPestana.sucio = false;
    const r = await pestana.compilarCon(
      { ruta: "/sdk/debug.keystore", pass: "android", alias: "androiddebugkey" },
      "debug", { exigirSdkVerificado: true }, p34);
    assert.equal(r, null);
    assert.equal(ejecuciones, 0, "no se invocó apkc con el SDK cambiado");
    assert.equal(env.elements.get("ultimo-codigo").textContent, "no compilé");
    assert.match(env.elements.get("estado-pestana").textContent, /SDK verificado cambió/);

    // Sin captura previa, el modo explícito de la página tampoco compila sin SDK verificado.
    h.escribir = escribirBase;
    pestana.DOCUMENTOS.lista = [];
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const sinSdk = await pestana.compilarCon(
      { ruta: "/sdk/debug.keystore", pass: "android", alias: "androiddebugkey" },
      "debug", { exigirSdkVerificado: true }, p34);
    assert.equal(sinSdk, null);
    assert.equal(ejecuciones, 0);
    assert.equal(env.elements.get("ultimo-codigo").textContent, "no compilé");
    assert.match(env.elements.get("estado-pestana").textContent, /falta un SDK verificado/);
  } finally {
    h.escribir = escribirBase;
    h.ejecutar = ejecutarBase;
    pestana.DOCUMENTOS.lista = listaAntes;
    pestana.DOCUMENTOS.activa = activaAntes;
    pestana.estadoPestana.sucio = sucioAntes;
    env.restaurar();
  }
});

test("seleccionarDescriptorSdkProyecto no anuncia éxito si el mapa SDK no se persiste", async () => {
  const env = montarEntorno();
  const { h, descriptor, p34 } = env;
  const canonica = CATALOGO_SDK.rutaCanonica(descriptor);
  const leerBase = h.leer;
  const escribirBase = h.escribir;
  h.leer = async (ruta) => {
    if (ruta === canonica) return { bytes: { length: descriptor.bytes, marca: "buena" } };
    if (ruta === "/sdk/android.jar") return { bytes: null };
    return leerBase(ruta);
  };
  h.escribir = async (ruta, datos) => {
    if (ruta === "/sdk/seleccion-sdk.json") return { tipo: "error", error: "cuota" };
    return escribirBase(ruta, datos);
  };
  try {
    env.apiVersion.value = "34";
    pestana.fijarPlataformaVerificada();
    const resultado = await pestana.seleccionarDescriptorSdkProyecto("google-34");
    assert.equal(resultado.ok, false);
    assert.match(resultado.motivo, /No se pudo persistir la selección SDK/);
    assert.equal(await pestana.leerSeleccionSdkProyecto("/proyecto"), null);
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null);
    assert.equal(pestana.RUTA_JAR, "/sdk/android.jar",
      "un fallo de persistencia no deja la ruta canónica como JAR verificado");
  } finally {
    env.restaurar();
  }
});

test("leerSeleccionSdkProyecto distingue ausencia, proyecto ajeno, corrupción y error de lectura", async () => {
  const env = montarEntorno();
  const { archivos } = env;
  try {
    const seleccion = capturarSdkParaBuild(crearSeleccionSdk({
      proyectoId: "/proyecto", descriptorId: "google-34", compileSdk: 34,
      minSdk: 21, targetSdk: 34,
    }));
    assert.equal((await pestana.guardarSeleccionSdkProyecto(seleccion)).descriptorId, "google-34");
    assert.ok(env.getRefrescos() > 0, "guardar refresca el espejo del worker antes de fusionar");
    const leida = await pestana.leerSeleccionSdkProyecto("/proyecto");
    assert.equal(leida.descriptorId, "google-34");
    assert.equal(leida.minSdk, 21);
    assert.equal(await pestana.leerSeleccionSdkProyecto("/otro-proyecto"), null);

    env.setErrorMapa("EIO");
    await assert.rejects(pestana.leerSeleccionSdkProyecto("/proyecto"), /No se pudo leer el mapa/);
    env.setErrorMapa(null);

    const escriturasAntes = env.escrituras.length;
    env.setErrorRefresco("EIO-refresco");
    await assert.rejects(pestana.leerSeleccionSdkProyecto("/proyecto"),
      /No se pudo refrescar el mapa/);
    await pestana.guardarSeleccionSdkProyecto(seleccion);
    assert.equal(env.escrituras.length, escriturasAntes,
      "si falla el refresco no se escribe el mapa");
    env.setErrorRefresco(null);

    archivos.set("/sdk/seleccion-sdk.json", "{corrupto");
    await assert.rejects(pestana.leerSeleccionSdkProyecto("/proyecto"), /mapa de selecciones SDK inválido/);

    archivos.set("/sdk/seleccion-sdk.json", JSON.stringify({
      "/proyecto": { ...seleccion, proyectoId: "/otro-proyecto" },
    }));
    await assert.rejects(pestana.leerSeleccionSdkProyecto("/proyecto"), /no pertenece al proyecto/);
  } finally {
    env.restaurar();
  }
});
