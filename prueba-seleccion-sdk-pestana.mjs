import test from "node:test";
import assert from "node:assert/strict";
import * as pestana from "./pestana.js";
import { CATALOGO_SDK, PLATAFORMAS_SDK } from "./catalogo-sdk.mjs";

const manifiesto = (min, target, comentario = "") =>
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x">' +
  comentario + '<uses-sdk android:minSdkVersion="' + min + '" android:targetSdkVersion="' + target +
  '"/><application/></manifest>';

function montarEntorno() {
  const descriptor = CATALOGO_SDK.porId("google-34");
  const shaBytes = Uint8Array.from(descriptor.sha256.match(/../g).map((h) => parseInt(h, 16)));
  const elems = new Map([
    ["api-version", { value: "34" }],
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
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: async () => shaBytes } },
  });
  const h = pestana.hospedador;
  const metodos = ["cwd", "ejecutar", "bytes", "escribir", "limpiar", "escucharSalida", "cancelar", "leer", "texto", "arbol"];
  const originales = Object.fromEntries(metodos.map((m) => [m, h[m]]));
  const archivos = new Map();
  const escrituras = [];
  let jarPresente = true;
  let manifiestoActual = manifiesto(21, 34);
  h.leer = async (ruta) => ruta === "/sdk/android.jar" && jarPresente
    ? { bytes: { length: descriptor.bytes, marca: "buena" } } : {};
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
  return {
    descriptor, h, archivos, escrituras, p34: PLATAFORMAS_SDK["34"],
    apiVersion: elems.get("api-version"),
    setManifiesto: (texto) => { manifiestoActual = texto; },
    setJarPresente: (v) => { jarPresente = v; },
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
    assert.equal(escrituras.length, antes, "no reescribe la selección si ya está persistida");

    // Rearmar en la captura de build: cambia el manifiesto sin volver a llamar decirEstadoJar.
    env.setManifiesto(manifiesto(24, 34));
    const rearmada = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(rearmada.minSdk, 24);
    assert.equal(rearmada.targetSdk, 34);
    guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, 2);

    // Un comentario XML con minSdk/targetSdk falsos no cambia los ajustes efectivos.
    env.setManifiesto(manifiesto(23, 33,
      '<!-- <uses-sdk android:minSdkVersion="19" android:targetSdkVersion="19"/> -->'));
    assert.equal(await pestana.decirEstadoJar(), true);
    guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, 3);
    const conComentario = JSON.parse(guardadas[2].texto)["/proyecto"];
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
