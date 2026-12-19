import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const fuente = process.env.STUDIO_FUENTE
  ? pathToFileURL(resolve(process.env.STUDIO_FUENTE, "fs-fragmento.js"))
  : new URL("./fs-fragmento.js", import.meta.url);
const { crearFs, N } = await import(fuente);
const enc = new TextEncoder(), dec = new TextDecoder();
const fallo = nombre => new DOMException(nombre, nombre);
const renombrar = (s, ...args) => operar(s, "rename", ...args);
const abrir = (s, ...args) => operar(s, "open", ...args, 0o644);
const cerrar = (s, fd) => operar(s, "close", fd);
function operar(s, op, ...args) {
  return new Promise((ok, falla) => s.fs[op](...args, (e, valor) => e ? falla(e) : ok(valor)));
}
function crearRaiz() {
  const ficheros = new Map();
  const prohibidos = new Set();
  return {
    ficheros, prohibidos,
    async getFileHandle(nombre, { create = false } = {}) {
      if (!ficheros.has(nombre)) {
        if (!create) throw fallo("NotFoundError");
        let bytes = new Uint8Array(0), ocupado = false, falloFlush = false;
        ficheros.set(nombre, {
          kind: "file",
          texto: () => dec.decode(bytes),
          provocarFalloFlush: () => { falloFlush = true; },
          async getFile() {
            const copia = bytes.slice();
            return { lastModified: 1, size: copia.length, arrayBuffer: async () => copia.buffer };
          },
          async createSyncAccessHandle() {
            if (ocupado) throw fallo("NoModificationAllowedError");
            ocupado = true;
            return {
              getSize: () => bytes.length,
              read: (b, { at = 0 } = {}) => {
                const porcion = bytes.subarray(at, at + b.length);
                b.set(porcion);
                return porcion.length;
              },
              write: (b, { at = 0 } = {}) => {
                const copia = new Uint8Array(Math.max(bytes.length, at + b.length));
                copia.set(bytes);
                copia.set(b, at);
                bytes = copia;
                return b.length;
              },
              truncate: l => { bytes = bytes.slice(0, l); },
              flush() { if (falloFlush) { falloFlush = false; throw fallo("QuotaExceededError"); } },
              close() { ocupado = false; },
            };
          },
        });
      }
      return ficheros.get(nombre);
    },
    async removeEntry(nombre) {
      if (prohibidos.has(nombre)) throw fallo("NoModificationAllowedError");
      if (!ficheros.delete(nombre)) throw fallo("NotFoundError");
    },
    async *entries() { yield* ficheros; },
  };
}
async function escribir(s, p, texto) {
  const fd = await abrir(s, p, N.O_WRONLY | N.O_CREAT | N.O_TRUNC);
  const b = enc.encode(texto);
  await operar(s, "write", fd, b, 0, b.length, 0);
  await cerrar(s, fd);
}

test("si falla al borrar el origen, el rollback restaura los bytes más recientes de OPFS, no la caché", async () => {
  const raiz = crearRaiz(), a = crearFs(raiz), b = crearFs(raiz);
  await escribir(a, "/destino", "versión que quedó en la caché de A");
  await escribir(b, "/destino", "versión posterior guardada por B");
  await escribir(a, "/temporal", "candidato A");
  raiz.prohibidos.add("temporal");
  const quitar = raiz.removeEntry.bind(raiz);
  let escritorBloqueadoDuranteRollback = false;
  raiz.removeEntry = async nombre => {
    if (nombre === "temporal") {
      // El archivo ya se escribió, pero A todavía no sabe si debe restaurarlo. B no debe
      // poder abrirlo como escritor en medio de esa ventana.
      const error = await abrir(b, "/destino", N.O_WRONLY).then(async fd => {
        await cerrar(b, fd);
        return null;
      }, e => e);
      escritorBloqueadoDuranteRollback = error?.code === "EBUSY";
    }
    return quitar(nombre);
  };
  await assert.rejects(renombrar(a, "/temporal", "/destino"), { code: "EBUSY" });
  assert.equal(escritorBloqueadoDuranteRollback, true);
  assert.equal(raiz.ficheros.get("destino").texto(), "versión posterior guardada por B");
  assert.equal(raiz.ficheros.get("temporal").texto(), "candidato A");
});
test("si el destino tiene un escritor ajeno, rename no interfiere y el otro escritor puede continuar", async () => {
  const raiz = crearRaiz(), a = crearFs(raiz), b = crearFs(raiz);
  await escribir(a, "/destino", "anterior");
  await escribir(a, "/temporal", "candidato A");
  const fd = await abrir(b, "/destino", N.O_WRONLY);
  await assert.rejects(renombrar(a, "/temporal", "/destino"), { code: "EBUSY" });
  assert.equal(raiz.ficheros.get("destino").texto(), "anterior");
  assert.equal(raiz.ficheros.get("temporal").texto(), "candidato A");
  const bNuevo = enc.encode("posterior");
  await operar(b, "write", fd, bNuevo, 0, bNuevo.length, 0);
  await cerrar(b, fd);
  assert.equal(raiz.ficheros.get("destino").texto(), "posterior");
});

test("cerrar O_RDONLY|O_CREAT no borra un reemplazo posterior", async () => {
  const raiz = crearRaiz(), a = crearFs(raiz);
  const lector = await abrir(a, "/destino", N.O_RDONLY | N.O_CREAT);
  assert.equal(raiz.ficheros.get("destino").texto(), "");
  await escribir(a, "/temporal", "APK nuevo");
  await renombrar(a, "/temporal", "/destino");
  await cerrar(a, lector);
  assert.equal(raiz.ficheros.get("destino").texto(), "APK nuevo");
});
test("close que falla con ENOSPC libera el último handle para otro escritor", async () => {
  const raiz = crearRaiz(), a = crearFs(raiz), b = crearFs(raiz);
  const escritor = await abrir(a, "/destino", N.O_WRONLY | N.O_CREAT);
  raiz.ficheros.get("destino").provocarFalloFlush();
  await assert.rejects(cerrar(a, escritor), { code: "ENOSPC" });
  const siguiente = await abrir(b, "/destino", N.O_WRONLY);
  await cerrar(b, siguiente);
});
