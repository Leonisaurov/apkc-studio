import test from "node:test";
import assert from "node:assert/strict";
import * as pestana from "./pestana.js";
import { CATALOGO_SDK } from "./catalogo-sdk.mjs";

const g34 = CATALOGO_SDK.porId("google-34");
const a34 = CATALOGO_SDK.porId("apkc-34");
const canonicaG = CATALOGO_SDK.rutaCanonica(g34);
const canonicaA = CATALOGO_SDK.rutaCanonica(a34);

function prepararEntorno() {
  const descriptorNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const descriptorCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const eventos = [];
  let activo = 0, maxActivo = 0;
  let cola = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, writable: true,
    value: { locks: { request(_nombre, _opciones, tarea) {
      const turno = cola.then(async () => {
        activo += 1;
        maxActivo = Math.max(maxActivo, activo);
        eventos.push(["lock-entrar"]);
        try { return await tarea(); }
        finally { activo -= 1; eventos.push(["lock-salir"]); }
      });
      cola = turno.catch(() => {});
      return turno;
    } } },
  });
  const hashes = new Map([
    ["google-34", g34.sha256], ["apkc-34", a34.sha256],
    ["otro", "1".repeat(64)], ["mal", "0".repeat(64)],
  ]);
  Object.defineProperty(globalThis, "crypto", {
    configurable: true, writable: true,
    value: { subtle: { digest: async (_algoritmo, bytes) => {
      eventos.push(["digest", bytes?.marca || "?"]);
      const hex = hashes.get(bytes?.marca) || "0".repeat(64);
      return Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));
    } } },
  });
  const h = pestana.hospedador;
  const metodos = ["leer", "escribir", "arbol", "bytes", "refrescar"];
  const originales = Object.fromEntries(metodos.map((m) => [m, h[m]]));
  const archivos = new Map();
  const cache = new Map();
  const erroresLectura = new Map();
  const erroresRefresco = new Map();
  let nodosDisco = [];
  let nodosCache = [];
  let fallarEscritura = false;
  let alterarEscritura = null;
  const mismaRuta = (ruta, base) => ruta === base || ruta.startsWith(base + "/");
  h.refrescar = async (ruta) => {
    eventos.push(["refrescar", ruta]);
    if (erroresRefresco.has(ruta)) return { tipo: "error", error: erroresRefresco.get(ruta) };
    for (const k of [...cache.keys()]) if (mismaRuta(k, ruta)) cache.delete(k);
    nodosCache = nodosCache.filter((n) => !mismaRuta(n.ruta, ruta));
    for (const n of nodosDisco) if (!nodosCache.some((x) => x.ruta === n.ruta)) nodosCache.push(n);
    return { tipo: "refrescado", ruta };
  };
  h.arbol = async () => { eventos.push(["arbol"]); return { nodos: nodosCache }; };
  h.leer = async (ruta) => {
    eventos.push(["leer", ruta]);
    if (erroresLectura.has(ruta)) return { tipo: "error", error: erroresLectura.get(ruta) };
    if (cache.has(ruta)) return { bytes: cache.get(ruta) };
    return archivos.has(ruta) ? { bytes: archivos.get(ruta) } : {};
  };
  h.escribir = async (ruta, bytes) => {
    eventos.push(["escribir", ruta]);
    if (fallarEscritura) return { tipo: "error", error: "cuota" };
    archivos.set(ruta, alterarEscritura ? alterarEscritura(bytes) : bytes);
    cache.set(ruta, bytes);
    return { tipo: "ok" };
  };
  h.bytes = async () => null;
  return {
    h, archivos, cache, eventos, canonicaG, canonicaA,
    get maxActivo() { return maxActivo; },
    setNodos: (lista) => { nodosDisco = lista; nodosCache = lista.slice(); },
    setNodosCache: (lista) => { nodosCache = lista; },
    setCache: (ruta, bytes) => { cache.set(ruta, bytes); },
    setErrorLectura: (ruta, mensaje) => {
      if (mensaje === null) erroresLectura.delete(ruta);
      else erroresLectura.set(ruta, mensaje);
    },
    setErrorRefresco: (ruta, mensaje) => {
      if (mensaje === null) erroresRefresco.delete(ruta);
      else erroresRefresco.set(ruta, mensaje);
    },
    setFallarEscritura: (v) => { fallarEscritura = v; },
    setAlterarEscritura: (fn) => { alterarEscritura = fn; },
    restaurar() {
      for (const [m, fn] of Object.entries(originales)) h[m] = fn;
      if (descriptorNav) Object.defineProperty(globalThis, "navigator", descriptorNav);
      else delete globalThis.navigator;
      if (descriptorCrypto) Object.defineProperty(globalThis, "crypto", descriptorCrypto);
      else delete globalThis.crypto;
    },
  };
}

test("inventariarSdkOpfs clasifica los JAR de /sdk sin escribir", async () => {
  const env = prepararEntorno();
  const bytesG = { length: g34.bytes, marca: "google-34" };
  const bytesA = { length: a34.bytes, marca: "apkc-34" };
  env.archivos.set("/sdk/android.jar", bytesG);
  env.archivos.set(canonicaA, bytesA);
  env.archivos.set("/sdk/android-35.jar", { length: g34.bytes, marca: "mal" });
  env.archivos.set("/sdk/ajeno.jar", { length: 99, marca: "otro" });
  env.archivos.set("/sdk/../otro/secreto.jar", { length: 10, marca: "otro" });
  env.archivos.set("/sdk/notas.txt", { length: 4, marca: "otro" });
  env.archivos.set("/proyecto/otro.jar", { length: 10, marca: "otro" });
  env.setNodos([
    { ruta: "/sdk/android.jar", dir: false },
    { ruta: canonicaA, dir: false },
    { ruta: "/sdk/android-35.jar", dir: false },
    { ruta: "/sdk/ajeno.jar", dir: false },
    { ruta: "/sdk/../otro/secreto.jar", dir: false },
    { ruta: "/sdk/android-27.jar", dir: false },
    { ruta: "/sdk/notas.txt", dir: false },
    { ruta: "/proyecto/otro.jar", dir: false },
    { ruta: "/sdk/sub", dir: true },
  ]);
  // El espejo del worker está viejo: árbol y bytes cacheados no coinciden con el disco.
  env.setNodosCache([{ ruta: "/sdk/viejo.jar", dir: false }]);
  env.setCache("/sdk/android.jar", { length: g34.bytes, marca: "otro" });
  try {
    const inv = await pestana.inventariarSdkOpfs();
    assert.deepEqual(env.eventos[0], ["refrescar", "/sdk"],
      "el inventario refresca /sdk desde el disco antes de leer el árbol");
    assert.equal(env.eventos.findIndex((e) => e[0] === "arbol") >
      env.eventos.findIndex((e) => e[0] === "refrescar" && e[1] === "/sdk"), true);
    assert.equal(env.eventos.some((e) => e[1] === "/sdk/viejo.jar"), false,
      "no conserva nodos viejos del espejo del worker");
    assert.equal(inv.canonicas.length, 1);
    assert.equal(inv.canonicas[0].descriptor.id, "apkc-34");
    assert.equal(inv.canonicas[0].ruta, canonicaA);
    assert.equal(inv.legacy.length, 1);
    assert.equal(inv.legacy[0].descriptor.id, "google-34");
    assert.equal(inv.legacy[0].ruta, "/sdk/android.jar");
    assert.equal(inv.invalidas.length, 3,
      "API 35 con huella mala, API 27 ausente y la ruta con .. son inválidas");
    assert.ok(inv.invalidas.some((e) => e.ruta === "/sdk/../otro/secreto.jar"));
    assert.equal(inv.ajenas.length, 1);
    assert.equal(inv.ajenas[0].ruta, "/sdk/ajeno.jar");
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);
    assert.equal(env.eventos.some((e) => e[0] === "leer" && e[1] === "/sdk/../otro/secreto.jar"), false,
      "la ruta con .. se rechaza sin leerla");
    assert.deepEqual(env.eventos.filter((e) => e[0] === "leer").map((e) => e[1]).sort(), [
      "/sdk/ajeno.jar", "/sdk/android-27.jar", "/sdk/android-35.jar", "/sdk/android.jar", canonicaA,
    ].sort());
    assert.equal(env.archivos.get("/sdk/android.jar"), bytesG,
      "la lectura usó los bytes del disco, no la caché vieja");

    env.eventos.length = 0;
    env.setErrorRefresco("/sdk", "EIO");
    await assert.rejects(pestana.inventariarSdkOpfs(),
      /No se pudo refrescar \/sdk desde OPFS: EIO/);
    assert.equal(env.eventos.some((e) => e[0] === "arbol" || e[0] === "leer" || e[0] === "escribir"),
      false, "sin refresco válido no lee ni escribe");
    env.setErrorRefresco("/sdk", null);
  } finally { env.restaurar(); }
});

test("prepararJarSdkEnOpfs escribe, reutiliza y reemplaza bajo lock revalidando origen y destino", async () => {
  const env = prepararEntorno();
  const bytesG = { length: g34.bytes, marca: "google-34" };
  env.archivos.set("/sdk/android.jar", bytesG);
  try {
    env.eventos.length = 0;
    const escribir = await pestana.prepararJarSdkEnOpfs("google-34");
    assert.equal(escribir.accion, "escribir");
    assert.equal(escribir.ruta, canonicaG);
    assert.equal(escribir.origen, "/sdk/android.jar");
    assert.equal(escribir.descriptor.id, "google-34");
    assert.equal(env.archivos.get(canonicaG), bytesG, "escribe los bytes revalidados del origen");
    assert.equal(env.archivos.get("/sdk/android.jar"), bytesG, "conserva la ruta legacy");
    assert.equal(env.maxActivo, 1);
    assert.equal(env.eventos[0][0], "lock-entrar");
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    assert.ok(env.eventos.findIndex((e) => e[0] === "escribir") >
      env.eventos.findIndex((e) => e[0] === "leer" && e[1] === "/sdk/android.jar"));
    const idxEscribir = env.eventos.findIndex((e) => e[0] === "escribir");
    assert.ok(env.eventos.findIndex((e) => e[0] === "leer" && e[1] === "/sdk/android.jar") < idxEscribir);
    const lecturasCanonica = env.eventos
      .map((e, i) => (e[0] === "leer" && e[1] === canonicaG ? i : -1))
      .filter((i) => i >= 0);
    assert.ok(lecturasCanonica.some((i) => i < idxEscribir), "lee el destino antes de reemplazar");
    assert.ok(lecturasCanonica.some((i) => i > idxEscribir), "relee el destino tras escribir");

    env.eventos.length = 0;
    const reutilizar = await pestana.prepararJarSdkEnOpfs(g34, "/sdk/android.jar");
    assert.equal(reutilizar.accion, "reutilizar");
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);
    assert.equal(env.eventos[0][0], "lock-entrar");
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");

    const corrupto = { length: g34.bytes, marca: "otro" };
    env.archivos.set(canonicaG, corrupto);
    env.eventos.length = 0;
    const reemplazar = await pestana.prepararJarSdkEnOpfs("google-34");
    assert.equal(reemplazar.accion, "reemplazar");
    assert.equal(env.archivos.get(canonicaG), bytesG);
    assert.equal(env.eventos.filter((e) => e[0] === "escribir").length, 1);
    assert.equal(env.eventos[0][0], "lock-entrar");
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");

    // El origen canónico también es una fuente válida si ya está reutilizable.
    env.eventos.length = 0;
    const desdeCanonica = await pestana.prepararJarSdkEnOpfs("google-34", canonicaG);
    assert.equal(desdeCanonica.accion, "reutilizar");
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);
  } finally { env.restaurar(); }
});

test("prepararJarSdkEnOpfs lee origen y destino del disco y no de la caché del worker", async () => {
  const env = prepararEntorno();
  const bytesG = { length: g34.bytes, marca: "google-34" };
  const otro = { length: g34.bytes, marca: "otro" };
  env.archivos.set("/sdk/android.jar", bytesG);
  env.setCache("/sdk/android.jar", otro);
  env.setCache(canonicaG, bytesG);
  env.setNodosCache([{ ruta: canonicaG, dir: false }]);
  try {
    env.eventos.length = 0;
    const r = await pestana.prepararJarSdkEnOpfs("google-34");
    assert.equal(r.accion, "escribir",
      "el destino real está ausente aunque el espejo del worker diga que existe");
    assert.equal(env.archivos.get(canonicaG), bytesG);
    const idxLock = env.eventos.findIndex((e) => e[0] === "lock-entrar");
    const idxRefO = env.eventos.findIndex((e) => e[0] === "refrescar" && e[1] === "/sdk/android.jar");
    const idxRefC = env.eventos.findIndex((e) => e[0] === "refrescar" && e[1] === canonicaG);
    const idxEscribir = env.eventos.findIndex((e) => e[0] === "escribir" && e[1] === canonicaG);
    assert.ok(idxRefO > idxLock && idxRefC > idxLock, "refresca origen y destino dentro del candado");
    assert.ok(idxEscribir > idxRefO && idxEscribir > idxRefC, "refresca antes de leer y escribir");
    const idxRefC2 = env.eventos
      .map((e, i) => (e[0] === "refrescar" && e[1] === canonicaG ? i : -1)).filter((i) => i >= 0);
    assert.equal(idxRefC2.length, 2, "refresca el destino antes de decidir y después de escribir");
    const idxLeerTras = env.eventos
      .map((e, i) => (e[0] === "leer" && e[1] === canonicaG ? i : -1)).filter((i) => i >= 0);
    assert.ok(idxLeerTras[idxLeerTras.length - 1] > idxRefC2[1],
      "la verificación posterior a la escritura lee el disco tras refrescar");
    assert.equal(env.maxActivo, 1);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");

    env.eventos.length = 0;
    env.setErrorRefresco("/sdk/android.jar", "EIO-origen");
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"),
      /No se pudo refrescar el JAR de origen desde OPFS: EIO-origen/);
    assert.equal(env.eventos.some((e) => e[0] === "leer" || e[0] === "escribir"), false);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    env.setErrorRefresco("/sdk/android.jar", null);

    env.eventos.length = 0;
    env.setErrorRefresco(canonicaG, "EIO-destino");
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"),
      /No se pudo refrescar el destino canónico desde OPFS: EIO-destino/);
    assert.equal(env.eventos.some((e) => e[0] === "leer" || e[0] === "escribir"), false);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
  } finally { env.restaurar(); }
});

test("prepararJarSdkEnOpfs rechaza origen o destino inválidos y falla cerrado", async () => {
  const env = prepararEntorno();
  const bytesG = { length: g34.bytes, marca: "google-34" };
  try {
    env.archivos.set("/sdk/android.jar", { length: g34.bytes, marca: "otro" });
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"), /origen no coincide/);
    assert.equal(env.archivos.has(canonicaG), false);
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);

    env.archivos.set("/sdk/android.jar", { length: g34.bytes + 1, marca: "google-34" });
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"), /origen no coincide/);

    env.archivos.delete("/sdk/android.jar");
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"), /No hay JAR de origen/);
    await assert.rejects(pestana.prepararJarSdkEnOpfs("inexistente"), /Descriptor SDK desconocido/);
    env.archivos.set("/sdk/android.jar", bytesG);
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34", "/sdk/otro.jar"),
      /ruta de origen no pertenece/);

    env.setFallarEscritura(true);
    env.eventos.length = 0;
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"), /cuota/);
    assert.equal(env.archivos.has(canonicaG), false);
    assert.equal(env.eventos[0][0], "lock-entrar");
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    assert.equal(env.maxActivo, 1);

    env.setFallarEscritura(false);
    env.setAlterarEscritura((bytes) => ({ length: bytes.length, marca: "otro" }));
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"), /escritura canónica no coincide/);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    assert.equal(env.maxActivo, 1);

    // Un error de lectura del destino no se confunde con ausencia: no se escribe nada.
    env.archivos.delete(canonicaG);
    env.setAlterarEscritura(null);
    env.archivos.set("/sdk/android.jar", bytesG);
    env.setErrorLectura(canonicaG, "EIO");
    env.eventos.length = 0;
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"),
      /No se pudo leer el destino canónico: EIO/);
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);
    assert.equal(env.archivos.has(canonicaG), false);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    env.setErrorLectura(canonicaG, null);

    // Un error de lectura del origen tampoco se confunde con «no hay JAR».
    env.setErrorLectura("/sdk/android.jar", "EIO2");
    env.eventos.length = 0;
    await assert.rejects(pestana.prepararJarSdkEnOpfs("google-34"),
      /No se pudo leer el JAR de origen: EIO2/);
    assert.equal(env.eventos.some((e) => e[0] === "escribir"), false);
    assert.equal(env.eventos[env.eventos.length - 1][0], "lock-salir");
    env.setErrorLectura("/sdk/android.jar", null);
  } finally { env.restaurar(); }
});
