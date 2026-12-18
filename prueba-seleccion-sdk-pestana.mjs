import test from "node:test";
import assert from "node:assert/strict";
import * as pestana from "./pestana.js";
import { CATALOGO_SDK, PLATAFORMAS_SDK } from "./catalogo-sdk.mjs";

test("decirEstadoJar guarda la selección SDK del proyecto en OPFS y compilar usa la vigente", async () => {
  const descriptor = CATALOGO_SDK.porId("google-34");
  const shaBytes = Uint8Array.from(descriptor.sha256.match(/../g).map((h) => parseInt(h, 16)));
  const descriptorDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const descriptorNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const elems = new Map([
    ["estado-jar", { textContent: "" }],
    ["detalle-sdk", { classList: { toggle() {} } }],
    ["sdk-badge", { hidden: true, textContent: "" }],
    ["abrir-dialogo-sdk", { textContent: "", classList: { toggle() {} } }],
  ]);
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
  let manifiesto = '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x">' +
    '<uses-sdk android:minSdkVersion="23" android:targetSdkVersion="33"/><application/></manifest>';
  h.leer = async (ruta) => ruta === "/sdk/android.jar" && jarPresente
    ? { bytes: { length: descriptor.bytes } } : {};
  h.texto = async (ruta) => ruta === "/proyecto/AndroidManifest.xml"
    ? manifiesto : (archivos.get(ruta) || "");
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
  const p34 = PLATAFORMAS_SDK["34"];
  try {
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
    assert.equal(seleccion.minSdk, 23);
    assert.equal(seleccion.targetSdk, 33);
    assert.equal(seleccion.runtimeSdk, null);
    assert.equal(seleccion.rutaCanonica, CATALOGO_SDK.rutaCanonica(descriptor));

    const vigente = await pestana.seleccionSdkParaCompilar(p34);
    assert.equal(vigente.descriptorId, "google-34");
    assert.equal(vigente.minSdk, 23);
    assert.equal(vigente.targetSdk, 33);
    assert.equal(await pestana.seleccionSdkParaCompilar({ ...p34 }), null,
      "otra instancia de plataforma no pasa el guard de identidad");

    const antes = escrituras.length;
    assert.equal(await pestana.decirEstadoJar(), true);
    assert.equal(escrituras.length, antes, "no reescribe la selección si no cambió");

    manifiesto = '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.x">' +
      '<uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>';
    assert.equal(await pestana.decirEstadoJar(), true);
    guardadas = escrituras.filter((e) => e.ruta === "/sdk/seleccion-sdk.json");
    assert.equal(guardadas.length, 2);
    const actualizada = JSON.parse(guardadas[1].texto)["/proyecto"];
    assert.equal(actualizada.minSdk, 21);
    assert.equal(actualizada.targetSdk, 34);

    jarPresente = false;
    assert.equal(await pestana.decirEstadoJar(), false);
    assert.equal(await pestana.seleccionSdkParaCompilar(p34), null,
      "un JAR ausente no deja selección vigente para compilar");
  } finally {
    for (const [m, fn] of Object.entries(originales)) h[m] = fn;
    if (descriptorDoc) Object.defineProperty(globalThis, "document", descriptorDoc);
    else delete globalThis.document;
    if (descriptorNav) Object.defineProperty(globalThis, "navigator", descriptorNav);
    else delete globalThis.navigator;
    if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
    else delete globalThis.crypto;
  }
});
