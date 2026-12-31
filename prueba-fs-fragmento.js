import assert from "node:assert/strict";
import { crearFs, N, errorFSParaGo } from "./fs-fragmento.js";

function opfsFalso() {
  const archivos = new Map();
  const dirs = new Map();
  const metricas = { handle: 0, read: 0, write: 0, truncate: 0, flush: 0, close: 0 };
  const fallas = { writeParcial: 0, writeCorto: 0, flush: 0, close: 0, handleBloqueado: false, handleRechazado: false, noBorrar: null };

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
            if (fallas.handleBloqueado) return new Promise(() => {});
            if (fallas.handleRechazado) throw new DOMException("access handle busy", "InvalidStateError");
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
                let cantidad = datos.length;
                const parcial = fallas.writeParcial > 0;
                if (parcial) { fallas.writeParcial--; cantidad = Math.max(1, Math.floor(datos.length / 2)); }
                else if (fallas.writeCorto > 0) { fallas.writeCorto--; cantidad = Math.floor(datos.length / 2); }
                const nuevo = new Uint8Array(Math.max(previo.length, at + cantidad));
                nuevo.set(previo);
                nuevo.set(datos.subarray(0, cantidad), at);
                archivos.set(child, nuevo);
                if (parcial) throw new Error("fixture OPFS partial write");
                return cantidad;
              },
              truncate(largo) {
                metricas.truncate++;
                const previo = archivos.get(child);
                const nuevo = new Uint8Array(largo);
                nuevo.set(previo.subarray(0, Math.min(largo, previo.length)));
                archivos.set(child, nuevo);
              },
              flush() {
                metricas.flush++;
                if (fallas.flush > 0) { fallas.flush--; throw new Error("fixture OPFS flush"); }
              },
              close() {
                metricas.close++;
                if (fallas.close > 0) { fallas.close--; throw new Error("fixture OPFS close"); }
              },
            };
          },
          async getFile() {
            const datos = archivos.get(child).slice();
            return { size: datos.length, lastModified: 1, arrayBuffer: async () => datos.buffer };
          },
        };
      },
      async removeEntry(nombre) {
        const child = path === "/" ? `/${nombre}` : `${path}/${nombre}`;
        if (fallas.noBorrar === child) {fallas.noBorrar=null;throw new DOMException("fixture cannot remove", "NoModificationAllowedError");}
        if (!archivos.delete(child) && !dirs.has(child)) {
          throw Object.assign(new Error("missing"), { name: "NotFoundError" });
        }
        dirs.delete(child);
      },
    };
    dirs.set(path, d);
    return d;
  }
  return { root: carpeta("/"), archivos, metricas, fallas };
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
await cerrar(fs.fs, fdAsync);
assert.deepEqual(disco.archivos.get("/async.bin"), asyncBytes, "write asíncrono se espeja al cerrar");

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

// Una lectura fría después de recargar no espera el handle exclusivo de otra sesión. El fake deja
// ese acquire pendiente para representar el caso observado en Chromium; getFile() da la instantánea.
const bytesTrasRecarga = Uint8Array.of(91, 92, 93, 94, 95);
disco.archivos.set("/tras-recarga.apk", bytesTrasRecarga.slice());
const handlesAntesRecarga = disco.metricas.handle;
disco.fallas.handleBloqueado = true;
const fsTrasRecarga = crearFs(disco.root);
assert.deepEqual(await fsTrasRecarga.extraer("/tras-recarga.apk"), bytesTrasRecarga,
  "extraer tras recargar no espera createSyncAccessHandle exclusivo");
assert.equal(disco.metricas.handle, handlesAntesRecarga,
  "extraer de solo lectura usa getFile sin pedir un handle exclusivo");
disco.fallas.handleBloqueado = false;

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

// O_TRUNC, truncate por ruta y ftruncate comparten el estado dirty con la escritura normal.
const baseDurable = Uint8Array.of(8, 9, 10, 11);
disco.archivos.set("/truncar.bin", baseDurable.slice());
const fdTruncado = await abrir(fs.fs, "/truncar.bin", N.O_WRONLY | N.O_TRUNC);
await cerrar(fs.fs, fdTruncado);
assert.deepEqual(disco.archivos.get("/truncar.bin"), new Uint8Array(0), "O_TRUNC persiste el tamaño cero");
const fdRuta = await abrir(fs.fs, "/truncar.bin", N.O_RDWR);
assert.equal(fs.fs.writeSync(fdRuta, baseDurable), baseDurable.length);
await new Promise((resolve, reject) => fs.fs.fsync(fdRuta, (error) => error ? reject(error) : resolve()));
await new Promise((resolve, reject) => fs.fs.truncate("/truncar.bin", 2, (error) => error ? reject(error) : resolve()));
await cerrar(fs.fs, fdRuta);
assert.deepEqual(disco.archivos.get("/truncar.bin"), baseDurable.subarray(0, 2), "truncate por ruta persiste");
const fdFtruncate = await abrir(fs.fs, "/truncar.bin", N.O_RDWR);
await new Promise((resolve, reject) => fs.fs.ftruncate(fdFtruncate, 1, (error) => error ? reject(error) : resolve()));
await cerrar(fs.fs, fdFtruncate);
assert.deepEqual(disco.archivos.get("/truncar.bin"), baseDurable.subarray(0, 1), "ftruncate persiste");

// Una escritura que falla a mitad o devuelve menos bytes nunca se declara durable; el mismo nodo
// conserva la copia completa en memoria y el siguiente cierre puede reparar el espejo.
async function archivoPendiente(nombre, fallar) {
  const ruta = "/" + nombre;
  const esperado = Uint8Array.of(51, 52, 53, 54, 55, 56);
  const fdPendiente = await abrir(fs.fs, ruta, N.O_CREAT | N.O_RDWR);
  assert.equal(fs.fs.writeSync(fdPendiente, esperado), esperado.length);
  fallar();
  await assert.rejects(cerrar(fs.fs, fdPendiente), /OPFS/,
    "close reporta un fallo real de persistencia en vez de devolver éxito");
  assert.deepEqual(await fs.extraer(ruta), esperado, "los bytes pendientes siguen disponibles en memoria");
  const fdReintento = await abrir(fs.fs, ruta, N.O_RDWR);
  await cerrar(fs.fs, fdReintento);
  assert.deepEqual(disco.archivos.get(ruta), esperado, "reabrir y cerrar reintenta la persistencia completa");
}
await archivoPendiente("fallo-escritura.bin", () => { disco.fallas.writeParcial = 1; });
await archivoPendiente("escritura-corta.bin", () => { disco.fallas.writeCorto = 1; });
await archivoPendiente("fallo-flush.bin", () => { disco.fallas.flush = 1; });

const fdFsync = await abrir(fs.fs, "/fallo-fsync.bin", N.O_CREAT | N.O_RDWR);
const bytesFsync = Uint8Array.of(61, 62, 63, 64);
fs.fs.writeSync(fdFsync, bytesFsync);
disco.fallas.flush = 1;
await new Promise((resolve, reject) => fs.fs.fsync(fdFsync, (error) => error ? resolve(error) : reject(new Error("fsync fallido devolvió éxito"))));
await new Promise((resolve, reject) => fs.fs.fsync(fdFsync, (error) => error ? reject(error) : resolve()));
await cerrar(fs.fs, fdFsync);
assert.deepEqual(disco.archivos.get("/fallo-fsync.bin"), bytesFsync, "fsync puede reintentar los bytes pendientes");

// Si flush ya terminó y falla close, el resultado no es éxito y el handle sigue disponible para
// un segundo close. La segunda llamada libera el handle sin volver a escribir el contenido.
const fdCierre = await abrir(fs.fs, "/fallo-close.bin", N.O_CREAT | N.O_RDWR);
const bytesCierre = Uint8Array.of(71, 72, 73);
fs.fs.writeSync(fdCierre, bytesCierre);
disco.fallas.close = 1;
await assert.rejects(cerrar(fs.fs, fdCierre), /fixture OPFS close/,
  "close del handle devuelve el error del OPFS");
assert.deepEqual(disco.archivos.get("/fallo-close.bin"), bytesCierre,
  "flush anterior a close ya había persistido los bytes");
const fdCierreRetry = await abrir(fs.fs, "/fallo-close.bin", N.O_RDWR);
await cerrar(fs.fs, fdCierreRetry);
assert.deepEqual(disco.archivos.get("/fallo-close.bin"), bytesCierre,
  "reintentar close conserva bytes sin duplicar el espejo");

const bytesMount = Uint8Array.of(101, 102, 103, 104, 105);
const mountFallido = () => { disco.fallas.writeParcial = 1; };
mountFallido();
const falloMount = await fs.montar("/montado.bin", bytesMount);
assert.equal(falloMount.ok, false, "montar no devuelve éxito tras una escritura parcial");
assert.deepEqual(await fs.extraer("/montado.bin"), bytesMount, "montar conserva los bytes completos en memoria tras fallo");
const fdMountRetry = await abrir(fs.fs, "/montado.bin", N.O_RDWR);
await cerrar(fs.fs, fdMountRetry);
assert.deepEqual(disco.archivos.get("/montado.bin"), bytesMount, "un cierre posterior repara el espejo de montar");
disco.fallas.close = 1;
const falloMountClose = await fs.montar("/montado-close.bin", bytesMount);
assert.equal(falloMountClose.ok, false, "montar reporta un fallo al cerrar el handle de OPFS");
const fdMountCloseRetry = await abrir(fs.fs, "/montado-close.bin", N.O_RDWR);
await cerrar(fs.fs, fdMountCloseRetry);
assert.deepEqual(disco.archivos.get("/montado-close.bin"), bytesMount,
  "reabrir reintenta liberar el handle pendiente y persiste los bytes");

// `rename` escribe primero el destino. Una escritura parcial debe quedar como error y no cambiar
// el nombre en memoria; el destino parcial se limpia cuando la restauración del origen es segura.
const bytesRename = Uint8Array.of(111, 112, 113, 114);
disco.archivos.set("/origen.bin", bytesRename.slice());
const fdRenameSeed = await abrir(fs.fs, "/origen.bin", N.O_RDONLY);
await cerrar(fs.fs, fdRenameSeed);
disco.fallas.writeCorto = 1;
const renameError = await new Promise((resolve) => fs.fs.rename("/origen.bin", "/destino.bin", (error) => resolve(error)));
assert.ok(renameError, "rename rechaza una escritura corta del destino");
assert.equal(await fs.existe("/origen.bin"), true, "rename fallido conserva el origen en memoria");
assert.equal(await fs.existe("/destino.bin"), false, "rename fallido no publica destino en memoria");
assert.deepEqual(disco.archivos.get("/origen.bin"), bytesRename, "rename fallido conserva bytes del origen");
assert.equal(disco.archivos.has("/destino.bin"), false, "rename fallido limpia el destino parcial");
disco.fallas.close = 1;
const renameCloseError = await new Promise((resolve) => fs.fs.rename("/origen.bin", "/destino-close.bin", (error) => resolve(error)));
assert.ok(renameCloseError, "rename reporta el fallo de close después del flush");
assert.equal(disco.archivos.has("/destino-close.bin"), false,
  "rollback reintenta cerrar y quita destino escrito antes del fallo de close");
assert.deepEqual(disco.archivos.get("/origen.bin"), bytesRename, "rollback conserva el origen tras fallo de close");

// Varios fd comparten un nodo: cerrar uno de lectura debe persistir el cambio pendiente del otro,
// y el último close no debe repetirlo.
const compartido = "/multiples-fd.bin";
const fdCompartidoWriter = await abrir(fs.fs, compartido, N.O_CREAT | N.O_RDWR);
const fdCompartidoReader = await abrir(fs.fs, compartido, N.O_RDONLY);
const bytesCompartidos = Uint8Array.of(91, 92, 93);
fs.fs.writeSync(fdCompartidoWriter, bytesCompartidos);
const espejoAntesCompartidos = disco.metricas.write;
await cerrar(fs.fs, fdCompartidoReader);
assert.deepEqual(disco.archivos.get(compartido), bytesCompartidos, "un fd compartido no pierde bytes pendientes");
const espejoTrasPrimerClose = disco.metricas.write;
await cerrar(fs.fs, fdCompartidoWriter);
assert.equal(disco.metricas.write, espejoTrasPrimerClose, "el segundo close no vuelve a espejar");
assert.equal(espejoTrasPrimerClose, espejoAntesCompartidos + 1, "el nodo compartido se espeja una vez");

console.log("fs-fragmento: dirty-close; mutation paths, short/partial write, flush/close retry, shared fds");

// Go syscall/mapJSError exige un code de errno conocido, nunca un DOMException sin code de Node.
const falloCodigo = await abrir(fs.fs,"/errno-flush.bin",N.O_CREAT|N.O_RDWR);
fs.fs.writeSync(falloCodigo,Uint8Array.of(1,2,3));disco.fallas.flush=1;
await assert.rejects(cerrar(fs.fs,falloCodigo), e=>e.code==="EIO" && /fixture OPFS flush/.test(e.message), "raw JS error is mapped before reaching Go");
const retryCodigo=await abrir(fs.fs,"/errno-flush.bin",N.O_RDWR);await cerrar(fs.fs,retryCodigo);assert.deepEqual(disco.archivos.get("/errno-flush.bin"),Uint8Array.of(1,2,3));
const fdSinHandle=await abrir(fs.fs,"/exclusive-busy.bin",N.O_CREAT|N.O_RDWR);
fs.fs.writeSync(fdSinHandle,Uint8Array.of(7,8,9));disco.fallas.handleRechazado=true;
await assert.rejects(cerrar(fs.fs,fdSinHandle), e=>e.code==="EBUSY", "no exclusive handle must never acknowledge close as durable");
assert.deepEqual(await fs.extraer("/exclusive-busy.bin"),Uint8Array.of(7,8,9));
disco.fallas.handleRechazado=false;const retryHandle=await abrir(fs.fs,"/exclusive-busy.bin",N.O_RDWR);await cerrar(fs.fs,retryHandle);assert.deepEqual(disco.archivos.get("/exclusive-busy.bin"),Uint8Array.of(7,8,9));
console.log("OPFS_ERRNO_AND_BUSY_CLOSE_FAIL_CLOSED_OK");

for (const [nombre,code] of [["NotFoundError","ENOENT"],["QuotaExceededError","ENOSPC"],["InvalidStateError","EBUSY"],["NotAllowedError","EACCES"],["AbortError","ECANCELED"],["OtherError","EIO"]]) {
 const e=errorFSParaGo(new DOMException("raw fixture",nombre));assert.equal(e.code,code);assert.equal(e.message,"raw fixture");
}
assert.equal(errorFSParaGo(Object.assign(new Error("unknown errno"),{code:"NO_SUCH_ERRNO"})).code,"EIO");

// El destino de rename puede ser un APK firmado existente. Un fallo de escritura o
// borrado de origen no tiene permiso de eliminar ni alterar esos bytes anteriores.
const anteriorDestino=Uint8Array.of(201,202,203,204,205,206,207);
const nuevoOrigen=Uint8Array.of(101,102,103,104);
await fs.montar('/replace-origin.bin',nuevoOrigen);assert.deepEqual(disco.archivos.get('/replace-origin.bin'),nuevoOrigen);
await fs.montar('/replace-dest.bin',anteriorDestino);assert.deepEqual(disco.archivos.get('/replace-dest.bin'),anteriorDestino);
disco.fallas.writeParcial=1;
const falloReplace=await new Promise(ok=>fs.fs.rename('/replace-origin.bin','/replace-dest.bin',ok));
assert.ok(falloReplace);
assert.deepEqual(disco.archivos.get('/replace-dest.bin'),anteriorDestino,'failed replacement must retain prior destination');
assert.deepEqual(disco.archivos.get('/replace-origin.bin'),nuevoOrigen,'failed replacement must retain source');
assert.deepEqual(await fs.extraer('/replace-dest.bin'),anteriorDestino);
const reemplazoSeguro=await new Promise(ok=>fs.fs.rename('/replace-origin.bin','/replace-dest.bin',ok));
assert.equal(reemplazoSeguro,null);assert.deepEqual(disco.archivos.get('/replace-dest.bin'),nuevoOrigen);assert.equal(disco.archivos.has('/replace-origin.bin'),false);
console.log('OPFS_RENAME_REPLACE_PRIOR_DESTINATION_RESTORED_OK');

await fs.montar('/remove-fail-source.bin',nuevoOrigen);await fs.montar('/remove-fail-dest.bin',anteriorDestino);
disco.fallas.noBorrar='/remove-fail-source.bin';const falloBorrar=await new Promise(ok=>fs.fs.rename('/remove-fail-source.bin','/remove-fail-dest.bin',ok));
assert.equal(falloBorrar.code,'EBUSY');assert.deepEqual(disco.archivos.get('/remove-fail-source.bin'),nuevoOrigen);assert.deepEqual(disco.archivos.get('/remove-fail-dest.bin'),anteriorDestino);
const fdDestino=await abrir(fs.fs,'/remove-fail-dest.bin',N.O_RDONLY);const falloDestinoAbierto=await new Promise(ok=>fs.fs.rename('/remove-fail-source.bin','/remove-fail-dest.bin',ok));assert.equal(falloDestinoAbierto.code,'EBUSY');assert.deepEqual(disco.archivos.get('/remove-fail-dest.bin'),anteriorDestino);await cerrar(fs.fs,fdDestino);
console.log('OPFS_RENAME_SOURCE_REMOVE_FAILURE_AND_OPEN_DESTINATION_REFUSED_OK');
