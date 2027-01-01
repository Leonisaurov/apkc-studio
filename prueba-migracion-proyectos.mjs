import test from "node:test";
import assert from "node:assert/strict";
import {
  crearAlmacenProyectos, crearIdentidadProyecto, RAIZ_PROYECTOS,
} from "./almacen-proyectos.mjs";
import {
  VERSION_ESQUEMA_MIGRACION, migrarProyectoLegacy, retirarProyectoLegacy,
} from "./migracion-proyectos.mjs";
import { leerZip, zipDelArbol, normalizarEntradas } from "./proyecto.js";

const ID_A = "123e4567-e89b-42d3-a456-426614174000";
const ID_B = "123e4567-e89b-42d3-a456-426614174001";
const ID_C = "123e4567-e89b-42d3-a456-426614174002";
const T0 = "2026-12-18T10:00:00.000Z";
const ROOT_A = RAIZ_PROYECTOS + "/" + ID_A;
const ROOT_B = RAIZ_PROYECTOS + "/" + ID_B;
const MANIFIESTO_A = '<manifest package="com.ejemplo.a"><application/></manifest>';
const MANIFIESTO_B = '<manifest package="com.ejemplo.b"><application/></manifest>';
const enc = (texto) => new TextEncoder().encode(texto);
const dec = (bytes) => new TextDecoder().decode(bytes);
const copia = (bytes) => new Uint8Array(bytes);

function crearFsFalso() {
  const disco = new Map([["/", { dir: true }]]);
  const memoria = new Map([["/", { dir: true }]]);
  const eventos = [];
  const erroresRefresco = new Map();
  let fallarEscritura = null;
  let alterarEscritura = null;
  let fallarLimpieza = null;
  let sinConfirmarLimpieza = null;
  let antesDeRenombrar = null;
  let fallarRenombrar = null;
  const nodosBajo = (mapa, prefijo) => [...mapa.keys()].filter(
    (k) => k === prefijo || k.startsWith(prefijo + "/"));
  const asegurarPadres = (mapa, ruta) => {
    const partes = ruta.split("/").filter(Boolean);
    let acumulado = "";
    for (let i = 0; i < partes.length - 1; i++) {
      acumulado += "/" + partes[i];
      if (!mapa.has(acumulado)) mapa.set(acumulado, { dir: true });
    }
  };
  const escribirMapa = (mapa, ruta, valor) => {
    asegurarPadres(mapa, ruta);
    if (valor === null) mapa.set(ruta, { dir: true });
    else mapa.set(ruta, { dir: false, bytes: copia(valor) });
  };
  const borrarMapa = (mapa, prefijo) => {
    let n = 0;
    for (const k of nodosBajo(mapa, prefijo)) { mapa.delete(k); n += 1; }
    return n;
  };
  return {
    disco, memoria, eventos,
    poner(ruta, valor) { escribirMapa(disco, ruta, valor); escribirMapa(memoria, ruta, valor); },
    ponerDisco(ruta, valor) { escribirMapa(disco, ruta, valor); },
    leerDisco(ruta) { const n = disco.get(ruta); return n && !n.dir ? n.bytes : null; },
    existeDisco(ruta) { return disco.has(ruta); },
    setErrorRefresco(ruta, mensaje) {
      if (mensaje === null) erroresRefresco.delete(ruta);
      else erroresRefresco.set(ruta, mensaje);
    },
    setFallarEscritura(fn) { fallarEscritura = fn; },
    setAlterarEscritura(fn) { alterarEscritura = fn; },
    setFallarLimpieza(fn) { fallarLimpieza = fn; },
    setSinConfirmarLimpieza(fn) { sinConfirmarLimpieza = fn; },
    setAntesDeRenombrar(fn) { antesDeRenombrar = fn; },
    setFallarRenombrar(fn) { fallarRenombrar = fn; },
    forzarFicheroEnDisco(ruta, bytes) {
      for (const k of nodosBajo(disco, ruta)) disco.delete(k);
      escribirMapa(disco, ruta, bytes);
    },
    refrescar: async (ruta) => {
      eventos.push(["refrescar", ruta]);
      if (erroresRefresco.has(ruta)) {
        return { tipo: "error", error: erroresRefresco.get(ruta) };
      }
      // Como fs-fragmento.recargar + sincronizar: tira el subárbol cacheado y redescubre del
      // disco los nodos que falten, sin tocar lo cacheado fuera del prefijo.
      borrarMapa(memoria, ruta);
      for (const [k, v] of disco) {
        if (!memoria.has(k)) {
          memoria.set(k, v.dir ? { dir: true } : { dir: false, bytes: copia(v.bytes) });
        }
      }
      return { tipo: "refrescado", ruta };
    },
    arbol: async () => {
      eventos.push(["arbol"]);
      return {
        nodos: [...memoria].map(([ruta, n]) => ({
          ruta, dir: n.dir, bytes: n.dir ? 0 : n.bytes.length,
        })),
      };
    },
    leer: async (ruta) => {
      eventos.push(["leer", ruta]);
      const n = memoria.get(ruta);
      if (!n || n.dir) return { tipo: "contenido", ruta, bytes: null };
      return { tipo: "contenido", ruta, bytes: copia(n.bytes) };
    },
    escribir: async (ruta, bytes) => {
      eventos.push(["escribir", ruta, bytes.length]);
      if (fallarEscritura) {
        const error = fallarEscritura(ruta, bytes);
        if (error) return { tipo: "error", error };
      }
      if (disco.has(ruta) && disco.get(ruta).dir) return { tipo: "error", error: "EISDIR " + ruta };
      asegurarPadres(memoria, ruta);
      memoria.set(ruta, { dir: false, bytes: copia(bytes) });
      // La memoria del worker conserva los bytes montados; el disco puede divergir en la sonda.
      const enDisco = alterarEscritura ? alterarEscritura(ruta, bytes) : bytes;
      asegurarPadres(disco, ruta);
      disco.set(ruta, { dir: false, bytes: copia(enDisco) });
      return { tipo: "montado", ruta, bytes: bytes.length };
    },
    limpiar: async (prefijo) => {
      eventos.push(["limpiar", prefijo]);
      if (fallarLimpieza) {
        const error = fallarLimpieza(prefijo);
        if (error) return { tipo: "error", error };
      }
      if (sinConfirmarLimpieza && sinConfirmarLimpieza(prefijo)) {
        return { tipo: "limpiado", nodos: 0, borradoDelDisco: false, existia: true };
      }
      const existia = nodosBajo(disco, prefijo).length > 0;
      const nodos = borrarMapa(disco, prefijo);
      borrarMapa(memoria, prefijo);
      return { tipo: "limpiado", nodos, borradoDelDisco: true, existia };
    },
    renombrarAtomico: async (de, a) => {
      eventos.push(["renombrarAtomico", de, a]);
      if (fallarRenombrar) {
        const error = fallarRenombrar(de, a);
        if (error) return { tipo: "error", error };
      }
      if (antesDeRenombrar) {
        const error = antesDeRenombrar(de, a);
        if (error) return { tipo: "error", error };
      }
      if (nodosBajo(disco, de).length === 0) return { tipo: "error", error: "ENOENT " + de };
      if (nodosBajo(disco, a).length > 0) return { tipo: "error", error: "EEXIST " + a };
      const mover = (mapa) => {
        const entradas = [...mapa.entries()]
          .filter(([k]) => k === de || k.startsWith(de + "/"));
        for (const [k] of entradas) mapa.delete(k);
        for (const [k, v] of entradas) {
          const nueva = a + k.slice(de.length);
          mapa.set(nueva, v.dir ? { dir: true } : { dir: false, bytes: copia(v.bytes) });
        }
      };
      mover(disco);
      mover(memoria);
      return { tipo: "renombrado", de, a };
    },
  };
}

function prepararLegacy(fs, manifiesto = MANIFIESTO_A, extra = {}) {
  fs.poner("/proyecto", null);
  fs.poner("/proyecto/AndroidManifest.xml", enc(manifiesto));
  fs.poner("/proyecto/src/Main.java", enc("class Main {}\n"));
  fs.poner("/proyecto/res/drawable", null);
  for (const [ruta, bytes] of Object.entries(extra)) fs.poner("/proyecto/" + ruta, bytes);
}

function opcionesMigracion(fs, almacen, identidad, extra = {}) {
  return { almacen, fs, identidad, ...extra };
}

test("migrarProyectoLegacy copia desde disco, conserva /proyecto y registra el UUID", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ generarId: () => ID_A, ahora: () => T0 });
  prepararLegacy(fs);
  fs.poner("/proyecto/res/drawable/icono.bin", new Uint8Array([0, 1, 2, 255]));
  // La memoria del worker está vieja: manifiesto y un fichero nuevo solo existen en el disco.
  fs.poner("/proyecto/AndroidManifest.xml", enc("viejo"));
  fs.ponerDisco("/proyecto/AndroidManifest.xml", enc(MANIFIESTO_A));
  fs.ponerDisco("/proyecto/res/nuevo.txt", enc("solo-disco"));
  fs.eventos.length = 0;
  const resultado = await migrarProyectoLegacy({
    almacen, fs,
    datosProyecto: { id: ID_A, package: "com.ejemplo.a", nombre: "Ejemplo A" },
    ahora: () => T0,
  });
  assert.equal(resultado.version, VERSION_ESQUEMA_MIGRACION);
  assert.equal(resultado.ok, true);
  assert.equal(resultado.estado, "migrado");
  assert.equal(resultado.identidad.id, ID_A);
  assert.equal(resultado.root, ROOT_A);
  assert.equal(resultado.respaldoLegacy, "/proyecto");
  assert.equal(resultado.ficheros, 4);
  assert.equal(resultado.directorios, 3);
  assert.match(resultado.huella, /^[0-9a-f]{64}$/);
  assert.equal(Object.isFrozen(resultado), true);
  assert.deepEqual(almacen.obtener(ID_A), resultado.identidad);
  assert.equal(almacen.listar().length, 1);

  assert.equal(dec(fs.leerDisco(ROOT_A + "/AndroidManifest.xml")), MANIFIESTO_A);
  assert.equal(dec(fs.leerDisco(ROOT_A + "/src/Main.java")), "class Main {}\n");
  assert.equal(dec(fs.leerDisco(ROOT_A + "/res/nuevo.txt")), "solo-disco");
  assert.deepEqual(fs.leerDisco(ROOT_A + "/res/drawable/icono.bin"),
    new Uint8Array([0, 1, 2, 255]));
  assert.equal(fs.disco.get(ROOT_A + "/res/drawable").dir, true,
    "conserva el directorio vacío");
  assert.equal(dec(fs.leerDisco("/proyecto/AndroidManifest.xml")), MANIFIESTO_A);
  assert.equal(fs.existeDisco("/proyecto/src/Main.java"), true, "el legacy no se toca");

  const refrescos = fs.eventos.filter((e) => e[0] === "refrescar").map((e) => e[1]);
  assert.equal(eventosIndice(fs.eventos, ["refrescar", "/proyecto"]) <
    eventosIndice(fs.eventos, ["arbol"]), true, "refresca el legacy antes del árbol");
  assert.equal(refrescos.filter((r) => r === ROOT_A).length, 2,
    "refresca el destino antes de comprobar y después de escribir");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar" && e[1] === "/proyecto"), false,
    "la migración no borra el legacy");
  const ultimoLeer = fs.eventos.map((e, i) => (e[0] === "leer" &&
    e[1] === ROOT_A + "/AndroidManifest.xml" ? i : -1)).filter((i) => i >= 0).pop();
  const ultimoEscribir = fs.eventos.map((e, i) => (e[0] === "escribir" &&
    e[1] === ROOT_A + "/AndroidManifest.xml" ? i : -1)).filter((i) => i >= 0).pop();
  assert.ok(ultimoLeer > ultimoEscribir, "la verificación relee el destino tras escribir");
});

function eventosIndice(eventos, buscado) {
  return eventos.findIndex((e) => e.length >= buscado.length &&
    buscado.every((valor, i) => valor === undefined || e[i] === valor));
}

test("migrarProyectoLegacy es idempotente y falla cerrado ante conflictos A/B", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ generarId: () => ID_A, ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "Ejemplo A",
  }, { ahora: () => T0 });
  const primera = await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  assert.equal(primera.estado, "migrado");

  fs.eventos.length = 0;
  const segunda = await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  assert.equal(segunda.estado, "reutilizado");
  assert.equal(segunda.huella, primera.huella);
  assert.equal(fs.eventos.some((e) => e[0] === "escribir"), false, "idempotente no reescribe");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar"), false, "idempotente no limpia");
  assert.equal(almacen.listar().length, 1);

  // Destino existente con contenido distinto: no se sobrescribe.
  fs.poner(ROOT_A + "/ajeno.txt", enc("no tocar"));
  fs.eventos.length = 0;
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "CONFLICTO_DESTINO" && /contenido distinto/.test(e.message));
  assert.equal(fs.eventos.some((e) => e[0] === "escribir"), false);
  assert.equal(dec(fs.leerDisco(ROOT_A + "/ajeno.txt")), "no tocar");
  assert.equal(dec(fs.leerDisco(ROOT_A + "/AndroidManifest.xml")), MANIFIESTO_A);
  fs.limpiar("/proyectos/" + ID_A + "/ajeno.txt");

  // Destino vacío preexistente: tampoco se ocupa.
  fs.limpiar(ROOT_A);
  fs.poner(ROOT_A, null);
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "CONFLICTO_DESTINO");
  assert.equal(fs.existeDisco(ROOT_A + "/AndroidManifest.xml"), false);

  // Id ya registrado con otra identidad.
  const otraIdentidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.otra", nombre: "Joven distinto",
  }, { ahora: () => T0 });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, otraIdentidad)),
    (e) => e.codigo === "CONFLICTO_ID");

  // Raíz solapada en el almacén: se detecta antes de escribir.
  const almacenSolapado = crearAlmacenProyectos({ ahora: () => T0 });
  almacenSolapado.registrar(crearIdentidadProyecto({
    id: ID_B, package: "com.ejemplo.b", nombre: "B",
    root: ROOT_A + "/hijo",
  }, { ahora: () => T0 }));
  const fsVacio = crearFsFalso();
  prepararLegacy(fsVacio);
  fsVacio.eventos.length = 0;
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsVacio, almacenSolapado, identidad)),
    (e) => e.codigo === "CONFLICTO_ROOT");
  assert.equal(fsVacio.eventos.some((e) => e[0] === "escribir"), false);

  // Proyecto B convive aislado en su propio UUID y el legacy con bytes de A no pisa A.
  const fsAB = crearFsFalso();
  const almacenAB = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsAB, MANIFIESTO_A);
  const ida = crearIdentidadProyecto({ id: ID_A, package: "com.ejemplo.a", nombre: "A" },
    { ahora: () => T0 });
  const idb = crearIdentidadProyecto({ id: ID_B, package: "com.ejemplo.b", nombre: "B" },
    { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fsAB, almacenAB, ida));
  fsAB.limpiar("/proyecto");
  fsAB.poner("/proyecto", null);
  fsAB.poner("/proyecto/AndroidManifest.xml", enc(MANIFIESTO_B));
  fsAB.poner("/proyecto/src/Main.java", enc("class B {}\n"));
  const migradaB = await migrarProyectoLegacy(opcionesMigracion(fsAB, almacenAB, idb));
  assert.equal(migradaB.estado, "migrado");
  assert.equal(dec(fsAB.leerDisco(ROOT_A + "/AndroidManifest.xml")), MANIFIESTO_A);
  assert.equal(dec(fsAB.leerDisco(ROOT_B + "/AndroidManifest.xml")), MANIFIESTO_B);
  assert.equal(dec(fsAB.leerDisco(ROOT_B + "/src/Main.java")), "class B {}\n");
  assert.equal(almacenAB.listar().length, 2);
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsAB, almacenAB, ida)),
    (e) => e.codigo === "CONFLICTO_DESTINO");
  assert.equal(dec(fsAB.leerDisco(ROOT_A + "/AndroidManifest.xml")), MANIFIESTO_A,
    "el intento de A con bytes de B no pisa el proyecto A");
});

test("migrarProyectoLegacy revierte cuota, verificación alterada y fallo de rollback", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });

  // Falla a mitad de escritura (cuota): limpia solo el destino nuevo y permite reintentar.
  let llamadas = 0;
  fs.setFallarEscritura(() => (++llamadas >= 3 ? "cuota" : null));
  fs.eventos.length = 0;
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "MIGRACION_FALLIDA" && e.restaurado === true &&
      e.causa === "cuota" && /se revirtió el destino/.test(e.message));
  assert.equal(fs.existeDisco(ROOT_A), false, "el destino parcial se borra del disco");
  assert.equal(fs.leerDisco("/proyecto/AndroidManifest.xml") !== null, true,
    "/proyecto sigue intacto");
  assert.equal(almacen.listar().length, 0, "no registra un proyecto fallido");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar" && e[1] === ROOT_A), true);
  fs.setFallarEscritura(null);
  const reintento = await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  assert.equal(reintento.estado, "migrado");
  assert.equal(almacen.listar().length, 1);

  // Verificación desde disco: al escribir se corrompe el disco pero la memoria tiene lo bueno.
  // El destino ya no es lo que escribimos: no se borra a ciegas y se informa restaurado=false.
  const fs2 = crearFsFalso();
  const almacen2 = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs2);
  fs2.setAlterarEscritura((ruta, bytes) => {
    if (!ruta.endsWith("/AndroidManifest.xml")) return bytes;
    const malo = copia(bytes);
    malo[0] ^= 0xff;
    return malo;
  });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs2, almacen2, identidad)),
    (e) => e.codigo === "MIGRACION_FALLIDA" && e.restaurado === false &&
      /no coinciden/.test(e.causa) && /modificó AndroidManifest\.xml/.test(e.message) &&
      /no se pudo revertir/.test(e.message));
  assert.equal(fs2.existeDisco(ROOT_A), true,
    "no se borra un destino que ya difiere de lo escrito");
  assert.equal(almacen2.listar().length, 0);
  assert.equal(fs2.leerDisco("/proyecto/AndroidManifest.xml") !== null, true);

  // Si otra pestaña escribe en el destino nuevo durante la migración, el rollback no borra su
  // dato ajeno: informa restaurado=false y lo conserva.
  const fsAjeno = crearFsFalso();
  const almacenAjeno = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsAjeno);
  let escriturasAjenas = 0;
  fsAjeno.setFallarEscritura(() => {
    if (++escriturasAjenas >= 2) {
      fsAjeno.ponerDisco(ROOT_A + "/otra-pestana.txt", enc("ajena"));
      return "cuota";
    }
    return null;
  });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsAjeno, almacenAjeno, identidad)),
    (e) => e.codigo === "MIGRACION_FALLIDA" && e.restaurado === false &&
      /fichero ajeno/.test(e.message) && /otra-pestana\.txt/.test(e.message));
  assert.equal(dec(fsAjeno.leerDisco(ROOT_A + "/otra-pestana.txt")), "ajena",
    "el rollback no borra el fichero de la otra pestaña");
  assert.equal(fsAjeno.leerDisco("/proyecto/AndroidManifest.xml") !== null, true);
  assert.equal(almacenAjeno.listar().length, 0);

  // Si el destino se convierte en un fichero ajeno en la raíz, tampoco se borra a ciegas.
  const fsRaiz = crearFsFalso();
  const almacenRaiz = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsRaiz);
  let escriturasRaiz = 0;
  fsRaiz.setFallarEscritura(() => {
    if (++escriturasRaiz >= 2) {
      fsRaiz.forzarFicheroEnDisco(ROOT_A, enc("fichero-raiz-ajeno"));
      return "cuota";
    }
    return null;
  });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsRaiz, almacenRaiz, identidad)),
    (e) => e.codigo === "MIGRACION_FALLIDA" && e.restaurado === false &&
      /raíz del destino ya no es un directorio/.test(e.message));
  assert.equal(dec(fsRaiz.leerDisco(ROOT_A)), "fichero-raiz-ajeno");
  assert.equal(almacenRaiz.listar().length, 0);

  // Rollback fallido: informa restaurado=false, conserva legacy y no sobrescribe al reintentar.
  const fs3 = crearFsFalso();
  const almacen3 = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs3);
  let escrituras3 = 0;
  fs3.setFallarEscritura(() => (++escrituras3 >= 2 ? "cuota" : null));
  fs3.setFallarLimpieza((ruta) => (ruta === ROOT_A ? "EIO-rollback" : null));
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs3, almacen3, identidad)),
    (e) => e.codigo === "MIGRACION_FALLIDA" && e.restaurado === false &&
      /no se pudo revertir/.test(e.message) && /EIO-rollback/.test(e.message));
  assert.equal(almacen3.listar().length, 0);
  assert.equal(fs3.leerDisco("/proyecto/AndroidManifest.xml") !== null, true);
  fs3.setFallarEscritura(null);
  fs3.setFallarLimpieza(null);
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs3, almacen3, identidad)),
    (e) => e.codigo === "CONFLICTO_DESTINO",
    "un destino parcial no se sobrescribe automáticamente");
});

test("migrarProyectoLegacy valida entradas, manifiesto, refresco y nodos duplicados", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await assert.rejects(migrarProyectoLegacy({ almacen, fs }),
    /exactamente una de identidad o datosProyecto/);
  await assert.rejects(migrarProyectoLegacy({
    almacen, fs, identidad: { ...identidad, extra: true },
  }), TypeError);
  const noCanonica = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A", root: "/proyectos/custom",
  }, { ahora: () => T0 });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, noCanonica)),
    /raíz de migración debe ser la canónica/);

  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "LEGACY_AUSENTE");

  fs.poner("/proyecto", null);
  fs.poner("/proyecto/src/Main.java", enc("class Main {}\n"));
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "LEGACY_SIN_MANIFIESTO");

  fs.poner("/proyecto/AndroidManifest.xml", enc(MANIFIESTO_A));
  fs.eventos.length = 0;
  fs.setErrorRefresco("/proyecto", "EIO-legacy");
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "LEGACY_AUSENTE" && /EIO-legacy/.test(e.message));
  assert.equal(fs.eventos.some((e) => e[0] === "escribir"), false);
  fs.setErrorRefresco("/proyecto", null);

  // Disco con destino conflictivo pero espejo viejo que lo cree ausente: debe refrescar y verlo.
  fs.poner(ROOT_A, null);
  fs.poner(ROOT_A + "/ajeno.txt", enc("en disco"));
  fs.memoria.delete(ROOT_A);
  fs.memoria.delete(ROOT_A + "/ajeno.txt");
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "CONFLICTO_DESTINO");
  assert.equal(dec(fs.leerDisco(ROOT_A + "/ajeno.txt")), "en disco");

  // Un nodo de fichero duplicado en el árbol se detecta (el booleano `dir:false` no basta).
  const fsDup = crearFsFalso();
  const almacenDup = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsDup);
  const arbolOriginal = fsDup.arbol;
  fsDup.arbol = async () => {
    const arbol = await arbolOriginal();
    const fichero = arbol.nodos.find((n) => n.ruta.endsWith("/src/Main.java"));
    return { nodos: [...arbol.nodos, { ...fichero }] };
  };
  fsDup.eventos.length = 0;
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsDup, almacenDup, identidad)),
    (e) => e.codigo === "LEGACY_AUSENTE" && /nodo duplicado/.test(e.message));
  assert.equal(fsDup.eventos.some((e) => e[0] === "escribir"), false);
  assert.equal(almacenDup.listar().length, 0);
  assert.equal(fsDup.existeDisco(ROOT_A), false);

  // Raíz duplicada: no se acepta aunque ambos nodos sean directorios.
  const fsRaizDup = crearFsFalso();
  const almacenRaizDup = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsRaizDup);
  const arbolRaizDup = fsRaizDup.arbol;
  fsRaizDup.arbol = async () => {
    const arbol = await arbolRaizDup();
    return { nodos: [...arbol.nodos, { ruta: "/proyecto", dir: true }] };
  };
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsRaizDup, almacenRaizDup, identidad)),
    (e) => e.codigo === "LEGACY_AUSENTE" && /nodo duplicado/.test(e.message));
  assert.equal(fsRaizDup.eventos.some((e) => e[0] === "escribir"), false);
  assert.equal(fsRaizDup.existeDisco(ROOT_A), false);
  assert.equal(almacenRaizDup.listar().length, 0);

  // Raíz mal tipada seguida de otra válida: falla antes de escribir nada.
  const fsRaizMala = crearFsFalso();
  const almacenRaizMala = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fsRaizMala);
  const arbolRaizMala = fsRaizMala.arbol;
  fsRaizMala.arbol = async () => {
    const arbol = await arbolRaizMala();
    return { nodos: [{ ruta: "/proyecto", dir: "si" }, ...arbol.nodos] };
  };
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fsRaizMala, almacenRaizMala, identidad)),
    (e) => e.codigo === "LEGACY_AUSENTE" &&
      /nodo raíz \/proyecto no declara si es directorio/.test(e.message));
  assert.equal(fsRaizMala.eventos.some((e) => e[0] === "escribir"), false);
  assert.equal(fsRaizMala.existeDisco(ROOT_A), false);
  assert.equal(almacenRaizMala.listar().length, 0);
});

test("retirarProyectoLegacy exige autorización, titularidad y bytes idénticos", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));

  const base = { almacen, fs, identidad };
  fs.eventos.length = 0;
  await assert.rejects(retirarProyectoLegacy(base),
    (e) => e.codigo === "AUTORIZACION_REQUERIDA");
  await assert.rejects(retirarProyectoLegacy({ ...base, autorizar: "si" }),
    (e) => e.codigo === "AUTORIZACION_REQUERIDA");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar"), false);
  assert.equal(fs.existeDisco("/proyecto"), true);

  const noRegistrada = crearIdentidadProyecto({
    id: ID_B, package: "com.ejemplo.b", nombre: "B",
  }, { ahora: () => T0 });
  fs.eventos.length = 0;
  await assert.rejects(retirarProyectoLegacy({ almacen, fs, identidad: noRegistrada, autorizar: true }),
    (e) => e.codigo === "RETIRO_SIN_TITULAR");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar"), false);

  // Cambió legacy después de migrar: negarse sin borrar.
  fs.poner("/proyecto/nuevo.txt", enc("cambio posterior"));
  await assert.rejects(retirarProyectoLegacy({ ...base, autorizar: true }),
    (e) => e.codigo === "RETIRO_CONFLICTO");
  assert.equal(fs.existeDisco("/proyecto/AndroidManifest.xml"), true);
  assert.equal(fs.existeDisco(ROOT_A + "/AndroidManifest.xml"), true);
  fs.limpiar("/proyecto/nuevo.txt");

  // Borrado no confirmado por el disco: se intenta restaurar /proyecto y no se afirma éxito.
  const tumba = "/proyecto.retirando." + ID_A;
  fs.setSinConfirmarLimpieza((ruta) => ruta === tumba);
  await assert.rejects(retirarProyectoLegacy({ ...base, autorizar: true }),
    (e) => e.codigo === "RETIRO_FALLIDO" && e.restaurado === true &&
      /se restauró \/proyecto/.test(e.message));
  fs.setSinConfirmarLimpieza(null);
  assert.equal(fs.existeDisco("/proyecto/AndroidManifest.xml"), true);
  assert.equal(fs.existeDisco(tumba), false);

  fs.eventos.length = 0;
  const retirado = await retirarProyectoLegacy({ ...base, autorizar: true });
  assert.equal(retirado.ok, true);
  assert.equal(retirado.estado, "retirado");
  assert.equal(retirado.root, ROOT_A);
  assert.equal(fs.existeDisco("/proyecto"), false);
  assert.equal(fs.existeDisco(tumba), false);
  assert.equal(fs.existeDisco(ROOT_A + "/AndroidManifest.xml"), true,
    "el destino verificado permanece");
  assert.equal(aminora(fs.eventos, "renombrarAtomico", "/proyecto") >= 0, true);
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar" && e[1] === tumba), true);
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar" && e[1] === "/proyecto"), false,
    "el retiro aparta y borra la tumba, no borra /proyecto directamente");
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar" && e[1] === ROOT_A), false,
    "retirar no toca el destino");
});

test("retirarProyectoLegacy restaura si /proyecto cambia durante el renombre atómico", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  let renombres = 0;
  fs.setAntesDeRenombrar(() => {
    if (++renombres === 1) fs.ponerDisco("/proyecto/nuevo-durante.txt", enc("cambio concurrente"));
  });
  fs.eventos.length = 0;
  await assert.rejects(retirarProyectoLegacy({ almacen, fs, identidad, autorizar: true }),
    (e) => e.codigo === "RETIRO_CONFLICTO" && e.restaurado === true &&
      /Se restauró \/proyecto sin borrar nada/.test(e.message));
  assert.equal(dec(fs.leerDisco("/proyecto/nuevo-durante.txt")), "cambio concurrente");
  assert.equal(fs.leerDisco("/proyecto/AndroidManifest.xml") !== null, true);
  assert.equal(fs.existeDisco("/proyecto.retirando." + ID_A), false);
  assert.equal(fs.eventos.some((e) => e[0] === "limpiar"), false,
    "si la copia apartada no coincide, no se borra nada");
  assert.equal(almacen.obtener(ID_A)?.root, ROOT_A);
});

test("retirarProyectoLegacy informa restaurado=false si falla el renombre inverso", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  const tumba = "/proyecto.retirando." + ID_A;
  let renombres = 0;
  fs.setAntesDeRenombrar(() => {
    if (++renombres === 1) fs.ponerDisco("/proyecto/cambio.txt", enc("x"));
  });
  fs.setFallarRenombrar((de) => (de === tumba ? "EIO-restaurar" : null));
  await assert.rejects(retirarProyectoLegacy({ almacen, fs, identidad, autorizar: true }),
    (e) => e.codigo === "RETIRO_CONFLICTO" && e.restaurado === false &&
      e.message.includes(tumba) && /No se pudo restaurar/.test(e.message));
  assert.equal(fs.existeDisco("/proyecto"), false);
  assert.equal(dec(fs.leerDisco(tumba + "/cambio.txt")), "x");
  assert.equal(fs.leerDisco(ROOT_A + "/AndroidManifest.xml") !== null, true);
});

test("retirarProyectoLegacy restaura si limpiar la tumba lanza", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  const tumba = "/proyecto.retirando." + ID_A;
  fs.setFallarLimpieza((ruta) => (ruta === tumba ? "EIO-borrar" : null));
  await assert.rejects(retirarProyectoLegacy({ almacen, fs, identidad, autorizar: true }),
    (e) => e.codigo === "RETIRO_FALLIDO" && e.restaurado === true &&
      /se restauró \/proyecto/.test(e.message));
  assert.equal(fs.existeDisco("/proyecto/AndroidManifest.xml"), true);
  assert.equal(fs.existeDisco(tumba), false);
  assert.equal(fs.leerDisco(ROOT_A + "/AndroidManifest.xml") !== null, true);
});

function aminora(eventos, tipo, ruta) {
  return eventos.findIndex((e) => e[0] === tipo && e[1] === ruta);
}

test("retirarProyectoLegacy exige renombrarAtomico y no usa el renombrar genérico", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id: ID_A, package: "com.ejemplo.a", nombre: "A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  let llamadasGenerico = 0;
  const soloGenerico = {
    ...fs,
    renombrarAtomico: undefined,
    renombrar: async () => { llamadasGenerico += 1; return { tipo: "renombrado" }; },
  };
  fs.eventos.length = 0;
  await assert.rejects(retirarProyectoLegacy({
    almacen, fs: soloGenerico, identidad, autorizar: true,
  }), /fs\.renombrarAtomico debe ser una función/);
  assert.equal(llamadasGenerico, 0, "no cae al renombrar genérico no atómico");
  assert.equal(fs.eventos.length, 0, "no toca el FS antes de exigir la capacidad atómica");
  assert.equal(fs.existeDisco("/proyecto/AndroidManifest.xml"), true);
  assert.equal(fs.leerDisco(ROOT_A + "/AndroidManifest.xml") !== null, true);
});

test("la migración conserva bytes binarios, coincide con ZIP STORE y rechaza CRC corrupto", async () => {
  const entradas = [
    ["AndroidManifest.xml", enc(MANIFIESTO_A)],
    ["src/Main.java", enc("class Main {}\n")],
    ["res/drawable/icono.bin", new Uint8Array([0, 255, 1, 2, 3])],
  ];
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  const identidad = crearIdentidadProyecto({
    id: ID_C, package: "com.ejemplo.a", nombre: "ZIP",
  }, { ahora: () => T0 });
  fs.poner("/proyecto", null);
  for (const [ruta, bytes] of entradas) fs.poner("/proyecto/" + ruta, bytes);
  const resultado = await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad));
  assert.equal(resultado.estado, "migrado");
  const rootC = RAIZ_PROYECTOS + "/" + ID_C;
  for (const [ruta, bytes] of entradas) {
    assert.deepEqual(fs.leerDisco(rootC + "/" + ruta), bytes);
  }

  const zip = zipDelArbol(entradas);
  const leidas = normalizarEntradas(await leerZip(zip));
  const porRuta = new Map(leidas.map((e) => [e.ruta, e]));
  for (const [ruta, bytes] of entradas) {
    assert.deepEqual(porRuta.get(ruta).datos, bytes);
    assert.deepEqual(porRuta.get(ruta).datos, fs.leerDisco(rootC + "/" + ruta));
  }
  const malo = copia(zip);
  const patron = enc("com.ejemplo.a");
  let hallado = -1;
  for (let i = 0; i <= malo.length - patron.length; i++) {
    let igual = true;
    for (let j = 0; j < patron.length; j++) {
      if (malo[i + j] !== patron[j]) { igual = false; break; }
    }
    if (igual) { hallado = i; break; }
  }
  assert.ok(hallado >= 0, "el texto plano está en el zip STORE");
  malo[hallado] ^= 0xff;
  await assert.rejects(leerZip(malo), /CRC/);
});

test("no registra una copia si otro escritor cambia el legacy durante la migración", async () => {
  const fs = crearFsFalso();
  const almacen = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id:ID_A, package:"com.ejemplo.a", nombre:"Ejemplo A",
  }, { ahora: () => T0 });
  const nueva = MANIFIESTO_A.replace("<application/>", '<application android:label="Nueva"/>');
  fs.setAlterarEscritura((ruta, bytes) => {
    if (ruta === ROOT_A + "/src/Main.java") {
      fs.ponerDisco("/proyecto/AndroidManifest.xml", enc(nueva));
    }
    return bytes;
  });
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad)),
    (e) => e.codigo === "LEGACY_CAMBIO" && e.restaurado === true);
  assert.equal(almacen.listar().length, 0);
  assert.equal(fs.existeDisco(ROOT_A), false);
  assert.equal(dec(fs.leerDisco("/proyecto/AndroidManifest.xml")), nueva);
  fs.setAlterarEscritura(null);
  assert.equal((await migrarProyectoLegacy(opcionesMigracion(fs, almacen, identidad))).estado, "migrado");
  assert.equal(dec(fs.leerDisco(ROOT_A + "/AndroidManifest.xml")), nueva);
});

test("releer el origen no borra un destino previo ni registra si falla la lectura", async () => {
  const fs = crearFsFalso();
  const previo = crearAlmacenProyectos({ ahora: () => T0 });
  prepararLegacy(fs);
  const identidad = crearIdentidadProyecto({
    id:ID_A, package:"com.ejemplo.a", nombre:"Ejemplo A",
  }, { ahora: () => T0 });
  await migrarProyectoLegacy(opcionesMigracion(fs, previo, identidad));
  const vacio = crearAlmacenProyectos({ ahora: () => T0 });
  let cuenta = 0;
  const conFallo = {...fs,refrescar(ruta) {
    if (ruta === "/proyecto" && ++cuenta === 2)
      return Promise.resolve({tipo:"error",error:"Lectura transitoria"});
    return fs.refrescar(ruta);
  }};
  fs.eventos.length = 0;
  await assert.rejects(migrarProyectoLegacy(opcionesMigracion(conFallo, vacio, identidad)),
    (e) => e.codigo === "LEGACY_CAMBIO" && e.restaurado === false && /Lectura transitoria/.test(e.message));
  assert.equal(vacio.listar().length, 0);
  assert.equal(dec(fs.leerDisco(ROOT_A + "/AndroidManifest.xml")), MANIFIESTO_A);
  assert.equal(fs.eventos.some(([accion]) => accion === "limpiar" || accion === "escribir"), false);
});
