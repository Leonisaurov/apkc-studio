import assert from "node:assert/strict";
import { crearFs, N } from "./fs-fragmento.js";

function opfsFalso() {
  const archivos = new Map();
  const dirs = new Map();
  const metricas = { handle: 0, read: 0, write: 0, truncate: 0, flush: 0 };

  function carpeta(path) {
    if (dirs.has(path)) return dirs.get(path);
    const d = {
      async getDirectoryHandle(nombre, { create = false } = {}) {
        const child = path === "/" ? `/${nombre}` : `${path}/${nombre}`;
        if (!dirs.has(child) && !create) throw Object.assign(new Error("missing"), { name: "NotFoundError" });
        return carpeta(child);
      },
      async getFileHandle(nombre, { create = false } = {}) {
        const child = path === "/" ? `/${nombre}` : `${path}/${nombre}`;
        if (!archivos.has(child)) {
          if (!create) throw Object.assign(new Error("missing"), { name: "NotFoundError" });
          archivos.set(child, new Uint8Array(0));
        }
        return {
          async createSyncAccessHandle() {
            metricas.handle++;
            return {
              getSize: () => archivos.get(child).length,
              read(destino, { at = 0 } = {}) {
                metricas.read++;
                const datos = archivos.get(child);
                const cantidad = Math.max(0, Math.min(destino.length, datos.length - at));
                destino.set(datos.subarray(at, at + cantidad));
                return cantidad;
              },
              write(datos, { at = 0 } = {}) {
                metricas.write++;
                const previo = archivos.get(child);
                const nuevo = new Uint8Array(Math.max(previo.length, at + datos.length));
                nuevo.set(previo);
                nuevo.set(datos, at);
                archivos.set(child, nuevo);
                return datos.length;
              },
              truncate(largo) {
                metricas.truncate++;
                const previo = archivos.get(child);
                const nuevo = new Uint8Array(largo);
                nuevo.set(previo.subarray(0, Math.min(largo, previo.length)));
                archivos.set(child, nuevo);
              },
              flush() { metricas.flush++; },
              close() {},
            };
          },
          async getFile() {
            const datos = archivos.get(child).slice();
            return { size: datos.length, lastModified: 1, arrayBuffer: async () => datos.buffer };
          },
        };
      },
    };
    dirs.set(path, d);
    return d;
  }
  return { root: carpeta("/"), archivos, metricas };
}

function abrir(fs, ruta, flags) {
  return new Promise((resolve, reject) => {
    fs.open(ruta, flags, 0o666, (error, fd) => error ? reject(error) : resolve(fd));
  });
}

function truncar(fs, ruta, largo) {
  return new Promise((resolve, reject) => {
    fs.truncate(ruta, largo, (error) => error ? reject(error) : resolve());
  });
}

function cerrar(fs, fd) {
  return new Promise((resolve, reject) => {
    fs.close(fd, (error) => error ? reject(error) : resolve());
  });
}

const disco = opfsFalso();
const fs = crearFs(disco.root);

function leer(fs, fd, largo, posicion = 0) {
  return new Promise((resolve, reject) => {
    const destino = new Uint8Array(largo);
    fs.read(fd, destino, 0, largo, posicion, (error, cantidad) => {
      if (error) return reject(error);
      resolve(destino.subarray(0, cantidad));
    });
  });
}

const fd = await abrir(fs.fs, "/fragmentado.bin", N.O_CREAT | N.O_RDWR);
const fragmento = 1024;
const cantidadFragmentos = 1024;
const total = fragmento * cantidadFragmentos;
let esperado = new Uint8Array(total);

// Cuenta los bytes fuente de cada TypedArray.set durante las escrituras. Una reserva geométrica
// copia el prefijo solo cuando crece; la versión anterior lo copiaba en cada uno de los 1024 writes.
const setOriginal = Uint8Array.prototype.set;
let bytesCopiados = 0;
Uint8Array.prototype.set = function (origen, ...args) {
  bytesCopiados += origen?.length ?? 0;
  return setOriginal.call(this, origen, ...args);
};
try {
  for (let i = 0; i < cantidadFragmentos; i++) {
    const valor = i % 251;
    const trozo = new Uint8Array(fragmento).fill(valor);
    esperado.fill(valor, i * fragmento, (i + 1) * fragmento);
    assert.equal(fs.fs.writeSync(fd, trozo), fragmento);
  }
} finally {
  Uint8Array.prototype.set = setOriginal;
}

assert.deepEqual(await leer(fs.fs, fd, total), esperado, "los writes fragmentados conservan cada byte");
assert.ok(bytesCopiados <= total * 2,
  `la reserva geométrica copia ${bytesCopiados} bytes para ${total} bytes escritos`);
console.log(`fragmentos: ${cantidadFragmentos} × ${fragmento} B; bytes escritos: ${total}; bytes copiados por set: ${bytesCopiados}`);

// Escritura posicional, avance del descriptor y append deben seguir respetando sus posiciones.
const reemplazo = Uint8Array.of(201, 202, 203);
assert.equal(fs.fs.writeSync(fd, reemplazo, 0, reemplazo.length, 17), reemplazo.length);
esperado.set(reemplazo, 17);
assert.deepEqual(await leer(fs.fs, fd, total), esperado, "la escritura posicional reemplaza sin alterar el resto");
const fdCursor = await abrir(fs.fs, "/fragmentado.bin", N.O_WRONLY);
const desdeInicio = Uint8Array.of(211, 212);
assert.equal(fs.fs.writeSync(fdCursor, desdeInicio), desdeInicio.length);
esperado.set(desdeInicio, 0);
assert.deepEqual(await leer(fs.fs, fd, total), esperado, "la posición inicial del descriptor actúa como cursor");
assert.equal(fs.fs.writeSync(fd, Uint8Array.of(7)), 1);
const conByteFinal = new Uint8Array(esperado.length + 1);
conByteFinal.set(esperado);
conByteFinal[esperado.length] = 7;
esperado = conByteFinal;

const fdAppend = await abrir(fs.fs, "/fragmentado.bin", N.O_WRONLY | N.O_APPEND);
const apendice = Uint8Array.of(31, 32, 33, 34);
assert.equal(fs.fs.writeSync(fdAppend, apendice), apendice.length);
const conApendice = new Uint8Array(esperado.length + apendice.length);
conApendice.set(esperado);
conApendice.set(apendice, esperado.length);
esperado = conApendice;
assert.deepEqual(await fs.extraer("/fragmentado.bin"), esperado, "O_APPEND agrega al final");

// Expandir un hueco produce ceros, y truncate/ftruncate mantienen el tamaño lógico exacto.
const hueco = Uint8Array.of(88, 89);
assert.equal(fs.fs.writeSync(fd, hueco, 0, hueco.length, esperado.length + 5), hueco.length);
const conHueco = new Uint8Array(esperado.length + 7);
conHueco.set(esperado);
conHueco.set(hueco, esperado.length + 5);
assert.deepEqual(await fs.extraer("/fragmentado.bin"), conHueco, "hueco disperso queda rellenado con ceros");

await truncar(fs.fs, "/fragmentado.bin", 32);
assert.deepEqual(await fs.extraer("/fragmentado.bin"), conHueco.subarray(0, 32), "truncate reduce el archivo");
await truncar(fs.fs, "/fragmentado.bin", 48);
assert.deepEqual(await fs.extraer("/fragmentado.bin"), new Uint8Array(48).map((_, i) => i < 32 ? conHueco[i] : 0),
  "truncate extendido devuelve ceros");
await new Promise((resolve, reject) => fs.fs.ftruncate(fd, 16, (error) => error ? reject(error) : resolve()));
assert.deepEqual(await fs.extraer("/fragmentado.bin"), conHueco.subarray(0, 16), "ftruncate reduce el archivo");

const fdAsync = await abrir(fs.fs, "/async.bin", N.O_CREAT | N.O_RDWR);
const asyncBytes = Uint8Array.of(4, 5, 6, 7);
await new Promise((resolve, reject) => {
  fs.fs.write(fdAsync, asyncBytes, 0, asyncBytes.length, null,
    (error, cantidad) => error ? reject(error) : resolve(cantidad));
});
assert.deepEqual(await leer(fs.fs, fdAsync, asyncBytes.length), asyncBytes, "write asíncrono avanza el descriptor");

// Abrir, leer y cerrar un fichero ya duradero no debe volver a escribir el fichero entero en OPFS.
const soloLectura = Uint8Array.of(11, 22, 33, 44);
disco.archivos.set("/solo-lectura.bin", soloLectura.slice());
const antesLectura = disco.metricas.write;
const fdLectura = await abrir(fs.fs, "/solo-lectura.bin", N.O_RDONLY);
assert.deepEqual(await leer(fs.fs, fdLectura, soloLectura.length), soloLectura,
  "el descriptor de solo lectura recibe los bytes persistidos");
await cerrar(fs.fs, fdLectura);
assert.equal(disco.metricas.write, antesLectura, "close de solo lectura no reescribe OPFS");
assert.deepEqual(disco.archivos.get("/solo-lectura.bin"), soloLectura,
  "close de solo lectura conserva bytes persistidos");

// Las escrituras reales sí se espejan; fsync las hace duraderas una sola vez y close no duplica.
const fdEscritura = await abrir(fs.fs, "/solo-lectura.bin", N.O_RDWR);
assert.equal(fs.fs.writeSync(fdEscritura, Uint8Array.of(99)), 1);
await new Promise((resolve, reject) => fs.fs.fsync(fdEscritura, (error) => error ? reject(error) : resolve()));
const despuesFsync = disco.metricas.write;
await cerrar(fs.fs, fdEscritura);
assert.equal(disco.metricas.write, despuesFsync, "close no vuelve a espejar tras fsync exitoso");
assert.equal(disco.archivos.get("/solo-lectura.bin")[0], 99, "fsync preserva el byte escrito");

// O_CREAT tiene que persistir también un fichero vacío al cerrarlo.
const antesVacio = disco.metricas.write;
const fdVacio = await abrir(fs.fs, "/vacio.bin", N.O_CREAT | N.O_WRONLY);
await cerrar(fs.fs, fdVacio);
assert.equal(disco.metricas.write, antesVacio + 1, "crear fichero vacío hace una escritura de persistencia");
assert.equal(disco.archivos.get("/vacio.bin").length, 0, "el fichero vacío queda en OPFS");

console.log("fs-fragmento: exactitud y dirty-close; lectura no reescribe, fsync no duplica, O_CREAT vacío persiste");
