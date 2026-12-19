// El fs que exige src/syscall/fs_js.go, con la forma de Node y los bytes detrás de OPFS.
//
// Por qué OPFS y no memoria: en memoria todo lo que escribe apkc se pierde al cerrar la
// pestaña, y un proyecto de un par de docenas de ficheros no puede editarse entre sesiones.
// OPFS es el único sitio del navegador con acceso aleatorio síncrono desde un worker, que
// es justo lo que Go pide (read/write con posición explícita).
//
// Las 24 funciones no se inventaron: son las que llama fs_js.go, y el mismo hospedador con
// forma de navegador del repo (../shim/navegador-sim.js) las pasó 98 veces. Aquí cambia el
// respaldo, no la API. Cualquier omisión la detecta la suite de apkc corriendo en la pestaña,
// que es la prueba que la conduce.
//
// La memoria manda y OPFS es el espejo: cada nodo tiene su acceso sincrónico si vive en el
// árbol, y close/fsync lo vuelven visible. Los flujos 0,1,2 no se espejan: son la consola.

const MODO_DIR = 0o040000 | 0o755;
const MODO_FICHERO = 0o100644;

// constantes de Node/Linux, con los valores que Go espera traducir
export const N = {
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 0o100, O_EXCL: 0o200, O_TRUNC: 0o1000,
  O_APPEND: 0o2000, O_SYNC: 0o4010000, O_DIRECTORY: 0o40000, COPYFILE_EXCL: 1,
  S_IFDIR: 0o40000, S_IFREG: 0o100000, S_IFLNK: 0o120000,
};

export function crearFs(carpeta) {
  const raiz = new Map();
  const descriptores = new Map();
  let proximoFd = 10;
  let salidaConsola = "";
  const consola = {
    escribir: (trozo) => { salidaConsola += trozo; },
    volcar: () => { const s = salidaConsola; salidaConsola = ""; return s; },
  };

  // La fecha de una entrada que ya está en OPFS es la del File, no la de hoy. apkc mete el mtime
  // del android.jar en la huella del jar (I5): si el mismo fichero cambia de fecha al crear un
  // worker nuevo, una recarga reindexa y recompila I3 entero. `fechaMs` llega del disco cuando se
  // descubre la entrada; Date.now() se queda para lo que nace en esta sesión.
  function nuevoNodo(calle, esDir, fechaMs) {
    const ahora = typeof fechaMs === "number" && Number.isFinite(fechaMs) ? fechaMs : Date.now();
    const n = {
      dir: esDir, data: esDir ? null : new Uint8Array(0), mode: esDir ? MODO_DIR : MODO_FICHERO,
      mtimeMs: ahora, atimeMs: ahora, ctimeMs: ahora, uid: 1000, gid: 1000, acceso: null,
      // Un mismo nodo puede tener varios fd abiertos. El handle exclusivo es del nodo, no del fd:
      // se cuenta cuántos descriptores de escritura quedan para no cerrarlo mientras uno escribe.
      // Los lectores no abren handle exclusivo: usan una instantánea con getFile().
      abiertos: 0, escritores: 0,
    };
    raiz.set(calle, n);
    return n;
  }
  nuevoNodo("/", true);
  nuevoNodo("/tmp", true);
  // /dev/null lo pide os/exec (y apkc build, al enrutar la salida de una herramienta). Sin
  // nodo, el error que sale es "open /dev/null: No such file or directory" y tapa el muro de
  // verdad (que js/wasm no puede crear tuberías). Los tres flujos, por la misma razón.
  for (const nombre of ["/dev", "/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr"]) {
    nuevoNodo(nombre, nombre === "/dev");
  }          // testing.T.TempDir lo pide; sin él fallan los tests por el hospedador

  const err = (code, calle) => Object.assign(new Error(code + ": " + code + ", " + calle), { code, path: calle });
  // Convierte los DOMException de OPFS en errores con código POSIX compatible con Go sin
  // ocultar el nombre/mensaje real del navegador (queda en cause y en el mensaje).
  function mapearErrorOPFS(e, calle) {
    if (e && typeof e.code === "string" && /^[A-Z0-9]+$/.test(e.code)) return e;
    const nombre = (e && e.name) || "";
    const codigos = {
      NotFoundError: "ENOENT", NotAllowedError: "EACCES", SecurityError: "EACCES",
      NoModificationAllowedError: "EBUSY", InvalidStateError: "EBUSY",
      QuotaExceededError: "ENOSPC", TypeMismatchError: "EISDIR", AbortError: "EINTR",
    };
    const code = codigos[nombre] || "EIO";
    const salida = err(code, calle);
    salida.cause = e;
    salida.name = nombre || "OPFSError";
    salida.message = code + ": " + code + ", " + calle + " (" + nombre +
      (e && e.message ? ": " + e.message : "") + ")";
    return salida;
  }
  const limpiar = (calle) => { const p = calle.replace(/\/+$/, ""); return p === "" ? "/" : p; };

  let cwd = "/";
  function absoluta(calle) {
    if (typeof calle !== "string") return calle;
    const p = calle.startsWith("/") ? calle : limpiar(cwd + "/" + calle);
    const tramos = [];
    for (const t of p.split("/")) {
      if (t === "" || t === ".") continue;
      if (t === "..") tramos.pop();
      else tramos.push(t);
    }
    return "/" + tramos.join("/");
  }
  const padre = (calle) => { const i = calle.lastIndexOf("/"); return i <= 0 ? "/" : calle.slice(0, i); };
  const tramosDe = (a) => a.split("/").filter(Boolean);

  // --- OPFS ---------------------------------------------------------------------------
  async function directorio(tramos, crear) {
    let d = carpeta;
    for (const t of tramos) d = await d.getDirectoryHandle(t, { create: !!crear });
    return d;
  }
  async function ficheroOPFS(a, crear) {
    const tramos = tramosDe(a);
    const nombre = tramos.pop();
    try {
      const d = await directorio(tramos, crear);
      return await d.getFileHandle(nombre, { create: !!crear });
    } catch (e) {
      if (e && (e.name === "NotFoundError" || e.name === "NotAllowedError" || e.name === "TypeMismatchError")) return null;
      throw e;
    }
  }
  async function borrarOPFS(a, recursivo) {
    const tramos = tramosDe(a);
    const nombre = tramos.pop();
    let d;
    try { d = await directorio(tramos, false); }
    catch (e) {
      // El directorio padre no está en el disco: no hay entrada que borrar. Cualquier otro
      // motivo (permisos, otra ventana con el handle abierto) se propaga: callar aquí
      // dejaba la entrada vieja en OPFS y la memoria decía que ya no estaba.
      if (e && (e.name === "NotFoundError" || e.name === "TypeMismatchError")) return;
      throw e;
    }
    try { await d.removeEntry(nombre, { recursive: !!recursivo }); }
    catch (e) {
      if (e && e.name === "NotFoundError") return;  // ya no estaba: es el caso «nada que borrar»
      throw e;                                       // fail-closed: el disco NO quedó limpio
    }
  }
  // getFile() no pide el acceso exclusivo y da el lastModified real del fichero en OPFS. Si el
  // navegador no lo da (handle sin File, permiso retirado), devuelve null y el nodo cae a Date.now().
  async function fechaDeDisco(mango) {
    try {
      const f = await mango.getFile();
      return typeof f.lastModified === "number" && Number.isFinite(f.lastModified) ? f.lastModified : null;
    } catch (e) { return null; }
  }

  // Un acceso sincrónico por fichero abierto: solo el escritor toma el handle exclusivo.
  // Un lector de un nodo descubierto lee una instantánea con getFile() (sin handle exclusivo),
  // para no bloquear rename/escrituras de otra pestaña ni retener el archivo abierto.
  async function asegurarAcceso(n, a, paraEscribir) {
    if (n.dir) return;
    if (!paraEscribir) {
      if (n.acceso || n.sinCargar === true || n.descubierto !== true) return;
      let fh;
      try { fh = await ficheroOPFS(a, false); }
      catch (e) { throw mapearErrorOPFS(e, a); }
      if (!fh) throw err("ENOENT", a);
      try {
        const copia = await fh.getFile();
        n.data = new Uint8Array(await copia.arrayBuffer());
        n.descubierto = false;
      } catch (e) { throw mapearErrorOPFS(e, a); }
      return;
    }
    if (n.acceso) return;
    let fh;
    try { fh = await ficheroOPFS(a, true); }
    catch (e) { throw mapearErrorOPFS(e, a); }
    if (!fh) throw err("EACCES", a);
    // createSyncAccessHandle() es ASÍNCRONA (lo que es sincrónico son sus métodos:
    // read, write, getSize, flush). Guardar la promesa sin aguardarla dejaba el acceso
    // inservible: las escrituras se tragaban en el try/catch y el fichero nunca se espejaba.
    // Si el navegador lo rechaza (p. ej. otro escritor tiene el handle), se propaga un error
    // con código Go y no se finge acceso exclusivo.
    try { n.acceso = await fh.createSyncAccessHandle(); }
    catch (e) { n.acceso = null; throw mapearErrorOPFS(e, a); }
    // Solo un nodo DESCUBIERTO en OPFS necesita traer los bytes del disco: su `data` está vacía.
    // La memoria manda para cualquiera que ya tenga contenido en esta ventana (B5). `sinCargar`
    // sigue significando «nació en esta ventana» y nunca se rellena desde el disco.
    if (n.sinCargar === true || n.descubierto !== true) return;
    const largo = n.acceso.getSize();
    if (largo > 0) {
      const buf = new Uint8Array(largo);
      n.acceso.read(buf, { at: 0 });
      n.data = buf;
    } else {
      n.data = new Uint8Array(0);
    }
    n.descubierto = false;
  }

  // Devuelve los bytes reales de un nodo (los descubiertos viven en OPFS) sin abrir handle
  // exclusivo: getFile() da una instantánea legible aunque otro descriptor esté abierto.
  async function bytesDeNodoOPFS(n, ruta) {
    if (n.dir) return null;
    if (n.sinCargar === true || !n.descubierto) return n.data;
    const fh = await ficheroOPFS(ruta, false);
    if (!fh) return n.data;
    const copia = await fh.getFile();
    return new Uint8Array(await copia.arrayBuffer());
  }

  // Espeja el contenido COMPLETO del nodo en su handle y lo hace visible en OPFS. La memoria
  // manda, pero un `fsync` sin `close` tiene que dejar el fichero escrito en el disco: antes
  // `escribirEspejo` estaba definido y nunca se llamaba, y `fsync` solo hacía `flush()` sobre un
  // handle al que nadie había escrito todavía (fichero vacío tras recargar).
  function escribirEspejo(n) {
    if (!n.acceso || n.dir) return false;
    try {
      n.acceso.write(n.data, { at: 0 });
      n.acceso.truncate(n.data.length);
      n.acceso.flush();
      n.errorEspejo = null;
      return true;
    } catch (e) { n.errorEspejo = e; return false; }
  }

  function escribirEnHandleOPFS(sh, bytes) {
    sh.write(bytes, { at: 0 });
    sh.truncate(bytes.length);
    sh.flush();
  }

  // Escribir con acceso exclusivo temporal, por ejemplo para restaurar un origen del rename.
  async function escribirBytesOPFS(a, bytes) {
    let fh;
    try { fh = await ficheroOPFS(a, true); }
    catch (e) { throw mapearErrorOPFS(e, a); }
    if (!fh) throw err("EACCES", a);
    let sh = null;
    try {
      try { sh = await fh.createSyncAccessHandle(); }
      catch (e) { throw mapearErrorOPFS(e, a); }
      escribirEnHandleOPFS(sh, bytes);
    } catch (e) {
      throw mapearErrorOPFS(e, a);
    } finally {
      if (sh) { try { sh.close(); } catch (e) { /* ya estaba cerrado */ } }
    }
  }

  // Solo NotFound permite crear. El respaldo se toma después de adquirir el handle: el
  // espejo local puede estar atrasado y otro escritor pudo guardar tras el getFileHandle.
  async function abrirDestinoRename(a) {
    const tramos = tramosDe(a);
    const nombre = tramos.pop();
    let fh, existia = true, sh;
    try {
      try { fh = await (await directorio(tramos, false)).getFileHandle(nombre); }
      catch (e) {
        if (e?.name !== "NotFoundError") throw e;
        existia = false;
        fh = await (await directorio(tramos, true)).getFileHandle(nombre, { create: true });
      }
      sh = await fh.createSyncAccessHandle();
      // Si apareció contenido entre el ENOENT y el handle, hay que restaurarlo y no borrar.
      const previo = existia || sh.getSize() > 0
        ? new Uint8Array(await (await fh.getFile()).arrayBuffer()) : null;
      return { ruta: a, sh, previo };
    } catch (e) {
      if (sh) { try { sh.close(); } catch (e2) { /* ya cerrado */ } }
      throw mapearErrorOPFS(e, a);
    }
  }

  // los flujos reales viven fuera del árbol: sin esto la salida de apkc se pierde en un
  // EBADF mudo y parece que el programa calla cuando es el hospedador el que calla
  const flujo = (n) => ({
    dir: false, data: new Uint8Array(0), mode: MODO_FICHERO, mtimeMs: Date.now(),
    atimeMs: Date.now(), ctimeMs: Date.now(), uid: 1000, gid: 1000, acceso: null, flujo: n,
  });
  // el descriptor lleva el número de flujo EN LA CASILLA QUE MIRAN write y writeSync: sin él,
  // la salida de apkc se acumulaba en un nodo suelto y la consola de la página no veía nada
  descriptores.set(0, { nodo: flujo(0), pos: 0, calle: "/dev/stdin", flujo: 0 });
  descriptores.set(1, { nodo: flujo(1), pos: 0, calle: "/dev/stdout", flujo: 1 });
  descriptores.set(2, { nodo: flujo(2), pos: 0, calle: "/dev/stderr", flujo: 2 });

  function statDe(n, calle) {
    return {
      // Go copia estos doce campos uno a uno (fs_js.go: setStat); falta uno y el runtime
      // entra en pánico dentro de os.MkdirAll, que parece un fallo de apkc y es del hospedador
      dev: 1, ino: [...raiz.keys()].indexOf(calle) + 2, mode: n.mode, nlink: n.dir ? 2 : 1,
      uid: n.uid, gid: n.gid, rdev: 0,
      // `tamano` lo usa el nodo sintético del `stat` de un fichero descubierto pero aún no abierto:
      // su `data` está vacía porque los bytes no se han traído del disco (B4).
      size: n.dir ? 4096 : (Number.isFinite(n.tamano) ? n.tamano : n.data.length), blksize: 4096, blocks: 8,
      atimeMs: n.atimeMs, mtimeMs: n.mtimeMs, ctimeMs: n.ctimeMs,
      isDirectory: () => n.dir, isFile: () => !n.dir, isSymbolicLink: () => false,
    };
  }

  const llamar = (cb) => (error, valor) => {
    if (typeof cb !== "function") { if (error) throw error; return; }
    if (typeof setImmediate === "function") setImmediate(() => (error ? cb(error) : cb(null, valor)));
    else Promise.resolve().then(() => (error ? cb(error) : cb(null, valor)));
  };

  function caminoAbierto(a) {
    const partes = tramosDe(a);
    let actual = "/";
    for (let i = 0; i < partes.length - 1; i++) {
      actual = actual === "/" ? "/" + partes[i] : actual + "/" + partes[i];
      const n = raiz.get(actual);
      if (!n) return { error: err("ENOENT", a) };
      if (!n.dir) return { error: err("ENOTDIR", a) };
    }
    return { ok: true };
  }

  // --- las 24 funciones que llama fs_js.go --------------------------------------------
  const fsSim = {
    constants: N,

    async open(calle, flags, modo, cb) {
      if (typeof modo === "function") return fsSim.open(calle, flags, 0o666, modo);
      const r = llamar(cb);
      try {
        const a = absoluta(String(calle));
        const mal = caminoAbierto(a);
        if (mal.error) return void r(mal.error);
        let n = raiz.get(a);
        if (n && (flags & N.O_CREAT) && (flags & N.O_EXCL)) return void r(err("EEXIST", a));
        let creadoAhora = false;
        if (!n) {
          // Puede estar en OPFS y no en la memoria (otra sesión u otra pestaña): se consulta
          // siempre el disco antes de crear. Un O_CREAT sobre un fichero existente no puede
          // sustituirlo por vacío, y O_CREAT|O_EXCL debe dar EEXIST aunque solo viva en OPFS.
          let fh = null;
          try {
            const dh = await directorio(tramosDe(a).slice(0, -1), false);
            fh = await dh.getFileHandle(tramosDe(a).pop());
          } catch (e) { fh = null; }
          if (fh) {
            if ((flags & N.O_CREAT) && (flags & N.O_EXCL)) return void r(err("EEXIST", a));
            n = nuevoNodo(a, false, await fechaDeDisco(fh));
            // lo descubrimos ahora: los bytes siguen en el disco y `asegurarAcceso` los trae
            n.descubierto = true;
          } else {
            if (!(flags & N.O_CREAT)) return void r(err("ENOENT", a));
            n = nuevoNodo(a, false);
            n.sinCargar = true;
            creadoAhora = true;
          }
        }
        if (n.dir && (flags & (N.O_WRONLY | N.O_RDWR))) return void r(err("EISDIR", a));
        const esEscritura = !!(flags & (N.O_WRONLY | N.O_RDWR | N.O_APPEND | N.O_TRUNC));
        // El escritor toma el handle exclusivo también si el nodo nació/vive en memoria
        // (`sinCargar`): el fichero puede existir ya en OPFS y debe bloquear rename/escrituras
        // ajenas mientras el descriptor siga abierto. Un O_CREAT de solo lectura crea el
        // fichero vacío al abrir sin dejar retenido el handle exclusivo.
        if (esEscritura || creadoAhora) {
          try { await asegurarAcceso(n, a, true); }
          catch (e) {
            if (creadoAhora) raiz.delete(a);
            return void r(mapearErrorOPFS(e, a));
          }
          if (!esEscritura && n.acceso) {
            try { n.acceso.close(); } catch (e) { /* ya cerrado */ }
            n.acceso = null;
          }
        } else if (!n.sinCargar) {
          try { await asegurarAcceso(n, a, false); }
          catch (e) { return void r(mapearErrorOPFS(e, a)); }
        }
        if (!n.dir && (flags & N.O_TRUNC)) {
          n.data = new Uint8Array(0);
          if (n.acceso) { try { n.acceso.truncate(0); } catch (e) { /* en memoria ya está truncado */ } }
        }
        const fd = proximoFd++;
        descriptores.set(fd, { nodo: n, pos: (flags & N.O_APPEND) ? n.data.length : 0,
          calle: a, flujo: n.flujo, escritura: esEscritura });
        if (typeof n.abiertos === "number") n.abiertos += 1;
        if (esEscritura && typeof n.escritores === "number") n.escritores += 1;
        r(null, fd);
      } catch (e) { r(e); }
    },

    close(fd, cb) {
      const r = llamar(cb);
      const d = descriptores.get(fd);
      descriptores.delete(fd);
      if (!d || !d.nodo || d.nodo.flujo) return void r(null);
      const n = d.nodo;
      const rutaActual = () => n.calle || d.calle;
      if (typeof n.abiertos === "number") n.abiertos = Math.max(0, n.abiertos - 1);
      (async () => {
        let error = null;
        try {
          // O_CREAT ya materializó el archivo al abrir. Al cerrar un lector, jamás
          // reflejar su instantánea: la ruta puede contener un reemplazo más reciente.
          if (d.escritura) {
            const a = rutaActual();
            await asegurarAcceso(n, a, true);
            if (!n.acceso) throw err("EIO", a);
            if (!escribirEspejo(n)) throw n.errorEspejo || err("EIO", a);
          }
        } catch (e) { error = mapearErrorOPFS(e, rutaActual()); }
        finally {
          // Cuenta el escritor hasta que termine su flush; un lector que cierre durante
          // la espera no debe soltarle el handle. Libera incluso si falla el último flush.
          if (d.escritura && typeof n.escritores === "number") {
            n.escritores = Math.max(0, n.escritores - 1);
            if (n.acceso && n.escritores === 0) {
              try { n.acceso.close(); }
              catch (e) { error ||= mapearErrorOPFS(e, rutaActual()); }
              n.acceso = null;
            }
          }
        }
        r(error);
      })();
    },

    read(fd, buf, offset, length, pos, cb) {
      const d = descriptores.get(fd);
      if (!d) return void llamar(cb)(err("EBADF", "fd" + fd));
      if (d.flujo === 0) return void llamar(cb)(null, 0);
      const desde = (pos === null || pos === undefined) ? d.pos : pos;
      const fin = Math.min(d.nodo.data.length, desde + length);
      const n = Math.max(0, fin - desde);
      buf.set(d.nodo.data.subarray(desde, fin), offset);
      if (pos === null || pos === undefined) d.pos = fin;
      llamar(cb)(null, n);
    },

    write(fd, buf, offset, length, pos, cb) {
      const d = descriptores.get(fd);
      if (!d) return void llamar(cb)(err("EBADF", "fd" + fd));
      const trozo = buf.subarray(offset, offset + length);
      if (d.flujo) {
        (d.flujo === 1 ? consola.escribir : consola.escribir)(new TextDecoder().decode(trozo));
        return void llamar(cb)(null, trozo.length);
      }
      const desde = (pos === null || pos === undefined) ? d.nodo.data.length : pos;
      const salida = new Uint8Array(Math.max(d.nodo.data.length, desde + trozo.length));
      salida.set(d.nodo.data);
      salida.set(trozo, desde);
      d.nodo.data = salida;
      d.nodo.mtimeMs = Date.now();
      if (pos === null || pos === undefined) d.pos = desde + trozo.length;
      llamar(cb)(null, trozo.length);
    },

    // el RUNTIME de Go escribe panics y traces con la versión síncrona: si no existe, el
    // programa muere al intentar avisar de su propio error (wasm_exec.js:255)
    writeSync(fd, buf, offset = 0, length = buf.length - offset, position = null) {
      const d = descriptores.get(fd);
      if (!d) throw err("EBADF", "fd" + fd);
      const trozo = buf.subarray(offset, offset + length);
      if (d.flujo) { consola.escribir(new TextDecoder().decode(trozo)); return trozo.length; }
      const desde = position === null ? d.nodo.data.length : position;
      const salida = new Uint8Array(Math.max(d.nodo.data.length, desde + trozo.length));
      salida.set(d.nodo.data);
      salida.set(trozo, desde);
      d.nodo.data = salida;
      if (position === null) d.pos = desde + trozo.length;
      return trozo.length;
    },

    fstat(fd, cb) {
      const d = descriptores.get(fd);
      if (!d) return void llamar(cb)(err("EBADF", "fd" + fd));
      llamar(cb)(null, statDe(d.nodo, d.calle));
    },

    async stat(calle, cb) {
      const a = absoluta(String(calle));
      const n = raiz.get(a);
      if (n) {
        // El barrido descubre el fichero SIN traer sus bytes (B4): `data` está vacía y `stat`
        // mentiría con size=0. El File da el tamaño del disco sin pedir el handle exclusivo;
        // el mtime ya está bien porque `sincronizar` lo tomó del mismo File y no se toca.
        if (n.dir || n.descubierto !== true) return void llamar(cb)(null, statDe(n, a));
        try {
          const fh = await ficheroOPFS(a, false);
          const copia = fh ? await fh.getFile() : null;
          const tamano = copia && Number.isFinite(copia.size) ? copia.size : n.data.length;
          return void llamar(cb)(null, statDe({ ...n, tamano }, a));
        } catch (e) { return void llamar(cb)(null, statDe(n, a)); }
      }
      // sin nodo en memoria: si está en OPFS existe, y los tests de apkc lo piden
      try {
        const tramos = tramosDe(a);
        const fh = await ficheroOPFS(a, false);
        if (fh) {
          // El File da la fecha y el tamaño del disco sin pedir el handle exclusivo, que puede
          // estar en otra ventana. Antes el nodo sintético nacía con `data` vacío y el `stat`
          // decía size=0 aunque el fichero tuviera bytes (B4). La fecha sigue siendo la del File.
          let fecha = Date.now(), tamano = 0;
          try {
            const copia = await fh.getFile();
            if (typeof copia.lastModified === "number" && Number.isFinite(copia.lastModified)) fecha = copia.lastModified;
            if (Number.isFinite(copia.size)) tamano = copia.size;
          } catch (e) { /* sin File legible: fecha de la sesión y tamaño desconocido */ }
          return void llamar(cb)(null, statDe({ dir: false, data: new Uint8Array(0), tamano,
            mode: MODO_FICHERO, mtimeMs: fecha, atimeMs: fecha, ctimeMs: fecha,
            uid: 1000, gid: 1000 }, a));
        }
        await directorio(tramos, false);
        return void llamar(cb)(null, statDe({ dir: true, mode: MODO_DIR, mtimeMs: Date.now(), atimeMs: Date.now(), ctimeMs: Date.now(), uid: 1000, gid: 1000 }, a));
      } catch (e) { llamar(cb)(err("ENOENT", a)); }
    },

    lstat(calle, cb) { return fsSim.stat(calle, cb); },

    async readdir(calle, cb) {
      const a = absoluta(String(calle));
      if (!raiz.get(a)) return void llamar(cb)(err("ENOENT", a));
      const nombres = new Set([...raiz.keys()].filter((k) => k !== a && padre(k) === a).map((k) => k.slice(k.lastIndexOf("/") + 1)));
      try {
        const d = await directorio(tramosDe(a), false);
        // entries() rinde [nombre, mango], NO [nombre, "directory"]: el tipo vive en mango.kind.
        // Comparar contra una cadena trataba todo de fichero, y un directorio convertido en
        // fichero de 0 bytes es un chdir que dice "Not a directory" (así se perdió el proyecto
        // al recargar).
        for await (const [nombre, mango] of d.entries()) {
          if (!nombres.has(nombre)) {
            const hijo = a === "/" ? "/" + nombre : a + "/" + nombre;
            if (!raiz.get(hijo)) {
              const esDir = mango.kind === "directory";
              // Igual que en sincronizar(): un fichero descubierto aquí trae los bytes del
              // disco al abrirlo, así que hay que marcarlo como descubierto para que `stat`
              // no mienta con size=0 y `asegurarAcceso` sí lea el contenido (B4). Sin la
              // fecha del File, el mtime del android.jar cambiaría en cada descubrimiento y
              // la huella de I5 mandaría recompilar sin que nada hubiera cambiado.
              const hallado = nuevoNodo(hijo, esDir, esDir ? undefined : await fechaDeDisco(mango));
              if (!esDir) hallado.descubierto = true;
            }
            nombres.add(nombre);
          }
        }
      } catch (e) { /* el directorio no está en el disco: lo que hay es la memoria */ }
      llamar(cb)(null, [...nombres]);
    },

    async mkdir(calle, modo, cb) {
      if (typeof modo === "function") return fsSim.mkdir(calle, 0o777, modo);
      const a = absoluta(String(calle));
      if (raiz.get(a)) return void llamar(cb)(err("EEXIST", a));
      const p = padre(a);
      if (!raiz.get(p)) return void llamar(cb)(err("ENOENT", a));
      if (!raiz.get(p).dir) return void llamar(cb)(err("ENOTDIR", a));
      try { await directorio(tramosDe(a), true); } catch (e) { return void llamar(cb)(mapearErrorOPFS(e, a)); }
      nuevoNodo(a, true);
      llamar(cb)(null);
    },

    async rmdir(calle, cb) {
      const a = absoluta(String(calle));
      const n = raiz.get(a);
      if (!n) return void llamar(cb)(err("ENOENT", a));
      if (!n.dir) return void llamar(cb)(err("ENOTDIR", a));
      if ([...raiz.keys()].some((k) => padre(k) === a)) return void llamar(cb)(err("ENOTEMPTY", a));
      // recursivo porque el árbol de OPFS puede conservar hijos que la memoria ya no tiene:
      // un removeEntry sin recursive sobre ese directorio fallaba en silencio y dejaba un
      // `build/res` fantasma que reaparecía al volver a compilar. Se espera el borrado y se
      // quita de la memoria SOLO si el disco quedó limpio (fail-closed).
      try { await borrarOPFS(a + "/", true); }
      catch (e) { return void llamar(cb)(mapearErrorOPFS(e, a)); }
      raiz.delete(a);
      llamar(cb)(null);
    },

    async unlink(calle, cb) {
      const a = absoluta(String(calle));
      const n = raiz.get(a);
      if (!n) return void llamar(cb)(err("ENOENT", a));
      // unlink sobre un directorio es EISDIR, como en un fs de verdad. Aceptarlo borraba el
      // nodo del directorio y dejaba sus hijos vivos: `os.RemoveAll("build/res")` borraba
      // `build/res` y después la compilación siguiente no encontraba el layout (evidencia §143).
      if (n.dir) return void llamar(cb)(err("EISDIR", a));
      // recursivo por la misma razón que rmdir: si en OPFS quedó un directorio con ese
      // nombre, un removeEntry sin recursive falla en silencio y el árbol se desincroniza.
      // Sin `await` respondíamos éxito antes del borrado y la entrada vieja resurgía.
      try { await borrarOPFS(a, true); }
      catch (e) { return void llamar(cb)(mapearErrorOPFS(e, a)); }
      raiz.delete(a);
      llamar(cb)(null);
    },

    async rename(de0, hasta0, cb) {
      const de = absoluta(String(de0)), hasta = absoluta(String(hasta0));
      if (de === hasta) return void llamar(cb)(null);
      const n = raiz.get(de);
      if (!n) return void llamar(cb)(err("ENOENT", de));
      // mover el subtree entero: apkc publica un cubo con rename, y dejar ficheros detrás es
      // un build a medias
      const hijos = [...raiz.entries()].filter(([k]) => k === de || k.startsWith(de + "/"));
      const destinos = [];  // respaldos y handles exclusivos hasta terminar o revertir
      const borrados = [];   // { origen, bytes } de los ficheros ya quitados del disco
      const datos = new Map(); // bytes reales de cada fichero (los descubiertos se leen de OPFS)
      // ORDEN ESTRICTO: (1) escribir TODOS los destinos, (2) borrar los orígenes y su
      // directorio, (3) mover la memoria. Si (2) falla a mitad, se restaura cada origen desde
      // sus bytes y cada destino existente desde su copia previa ANTES de retirar los nuevos.
      try {
        for (const [k, v] of hijos) {
          if (v.dir) continue;
          const bytes = await bytesDeNodoOPFS(v, k);
          if (!bytes) throw err("ENOENT", k);
          datos.set(k, bytes);
          const nuevo = hasta + k.slice(de.length);
          const destino = await abrirDestinoRename(nuevo);
          destinos.push(destino);
          escribirEnHandleOPFS(destino.sh, bytes);
        }
        for (const [k, v] of hijos) {
          if (v.dir) continue;
          await borrarOPFS(k);
          borrados.push({ origen: k, bytes: datos.get(k) });
        }
        if (n.dir) await borrarOPFS(de + "/");
      } catch (e) {
        // La memoria no se tocó, así que sigue anunciando los orígenes. El disco tiene que
        // coincidir: se restauran los orígenes borrados y, solo si se logró, se deshacen los
        // destinos (restaurando el APK previo si existía o retirando los nuevos).
        let restaurados = 0;
        for (const { origen, bytes } of borrados) {
          try { await escribirBytesOPFS(origen, bytes); restaurados++; }
          catch (e2) { /* no se retira el destino: al menos ahí siguen los bytes */ }
        }
        if (restaurados === borrados.length) {
          for (const { sh, previo } of destinos) {
            if (previo === null) continue;
            // No soltar y volver a adquirir el handle para restaurar: se podría pisar una
            // nueva escritura que otra pestaña hubiera guardado entre ambas operaciones.
            try { escribirEnHandleOPFS(sh, previo); }
            catch (e2) { /* se conserva al menos el destino nuevo */ }
          }
        }
        for (const { sh } of destinos) {
          try { sh.close(); } catch (e2) { /* ya cerrado */ }
        }
        if (restaurados === borrados.length) {
          for (const { ruta, previo } of destinos) {
            if (previo !== null) continue;
            try { await borrarOPFS(ruta); } catch (e2) { /* se conserva el espejo */ }
          }
        }
        return void llamar(cb)(mapearErrorOPFS(e, hasta));
      }
      for (const { sh } of destinos) {
        try { sh.close(); } catch (e) { /* ya cerrado */ }
      }
      // MEMORIA SOLO TRAS EL ÉXITO EN DISCO.
      for (const [k, v] of hijos) {
        raiz.delete(k);
        const nuevo = hasta + k.slice(de.length);
        if (v.acceso) {
          try { v.acceso.close(); } catch (e) { /* ya cerrado */ }
          v.acceso = null;
        }
        raiz.set(nuevo, v);
        v.calle = nuevo;
        if (!v.dir) {
          if (v.descubierto) {
            v.data = datos.get(k);
            v.descubierto = false;
          }
        }
        for (const d of descriptores.values()) {
          if (d && d.nodo === v) d.calle = nuevo;
        }
      }
      llamar(cb)(null);
    },

    ftruncate(fd, largo, cb) {
      const d = descriptores.get(fd);
      if (!d) return void llamar(cb)(err("EBADF", "fd" + fd));
      const s = new Uint8Array(largo);
      s.set(d.nodo.data.subarray(0, Math.min(largo, d.nodo.data.length)));
      d.nodo.data = s;
      if (d.nodo.acceso) { try { d.nodo.acceso.truncate(largo); } catch (e) { /* en memoria ya está */ } }
      llamar(cb)(null);
    },

    truncate(calle, largo, cb) {
      const n = raiz.get(absoluta(String(calle)));
      if (!n) return void llamar(cb)(err("ENOENT", String(calle)));
      const s = new Uint8Array(largo);
      s.set(n.data.subarray(0, Math.min(largo, n.data.length)));
      n.data = s;
      llamar(cb)(null);
    },

    utimes(calle, atime, mtime, cb) {
      const n = raiz.get(absoluta(String(calle)));
      if (!n) return void llamar(cb)(err("ENOENT", String(calle)));
      n.atimeMs = Math.round(atime * 1000); n.mtimeMs = Math.round(mtime * 1000);
      llamar(cb)(null);
    },

    chmod(calle, modo, cb) {
      const n = raiz.get(absoluta(String(calle)));
      if (n) n.mode = (n.dir ? MODO_DIR & 0o170000 : MODO_FICHERO & 0o170000) | (modo & 0o7777);
      llamar(cb)(n ? null : err("ENOENT", String(calle)));
    },
    fchmod(fd, modo, cb) {
      const d = descriptores.get(fd);
      if (d) d.nodo.mode = (d.nodo.dir ? 0o040000 : 0o100000) | (modo & 0o7777);
      llamar(cb)(null);
    },
    chown(calle, u, g, cb) {
      const n = raiz.get(absoluta(String(calle)));
      if (n) { n.uid = u; n.gid = g; }
      llamar(cb)(n ? null : err("ENOENT", String(calle)));
    },
    fchown(fd, u, g, cb) {
      const d = descriptores.get(fd);
      if (d) { d.nodo.uid = u; d.nodo.gid = g; }
      llamar(cb)(null);
    },
    lchown(calle, u, g, cb) { fsSim.chown(calle, u, g, cb); },
    async fsync(fd, cb) {
      const d = descriptores.get(fd);
      if (!d) return void llamar(cb)(err("EBADF", "fd" + fd));
      const n = d.nodo, a = d.calle;
      if (n.dir || n.flujo) return void llamar(cb)(null);  // no hay bytes que espejar
      try {
        // Un lector sin handle no abre uno de escritura solo para "sincronizar": no tiene
        // bytes propios que reflejar. El escritor sí adquiere/usa el handle y verifica bytes.
        if (!d.escritura && !n.acceso) {
          llamar(cb)(null);
          return;
        }
        if (!n.acceso) await asegurarAcceso(n, a, true);
        // fail-closed: si no se puede espejar, se dice con un error en vez de jurar que el
        // fichero está persistido. Antes solo se hacía `flush()` sobre un handle vacío.
        if (!escribirEspejo(n)) {
          return void llamar(cb)(mapearErrorOPFS(n.errorEspejo || err("EIO", a), a));
        }
        llamar(cb)(null);
      } catch (e) { llamar(cb)(mapearErrorOPFS(e, a)); }
    },
    symlink(dest, origen, cb) {
      const a = absoluta(String(origen));
      raiz.set(a, { dir: false, data: new Uint8Array(new TextEncoder().encode(String(dest))), mode: 0o120000 | 0o777, mtimeMs: Date.now(), atimeMs: Date.now(), ctimeMs: Date.now(), uid: 1000, gid: 1000, acceso: null });
      llamar(cb)(null);
    },
    readlink(calle, cb) {
      const n = raiz.get(absoluta(String(calle)));
      if (!n) return void llamar(cb)(err("ENOENT", String(calle)));
      llamar(cb)(null, new TextDecoder().decode(n.data));
    },
    link(a0, b0, cb) {
      const n = raiz.get(absoluta(String(a0)));
      if (n) raiz.set(absoluta(String(b0)), n);
      llamar(cb)(n ? null : err("ENOENT", String(a0)));
    },
    realpath(calle, cb) {
      const a = absoluta(String(calle));
      llamar(cb)(raiz.get(a) ? null : err("ENOENT", a), a);
    },
  };

  // --- lo que añade el hospedador sobre la API de Node --------------------------------
  const extras = {
    cwd: () => cwd,
    chdir: (p) => {
      const a = absoluta(String(p));
      if (!raiz.get(a)) throw err("ENOENT", a);
      cwd = a;
    },
    // meter en el árbol un fichero que viene de fuera (el apk a firmar, el fuente editado)
    async montar(rutaSimulada, bytes) {
      const a = absoluta(String(rutaSimulada));
      await directorio(tramosDe(a).slice(0, -1), true);
      // los directorios intermedios tienen que existir TAMBIÉN en la memoria: `open` comprueba con
      // caminoAbierto que cada tramo del camino sea un nodo directorio, y aquí solo se creaban en OPFS.
      // El síntoma era un montaje que la página leía bien y apkc no abría:
      // "open /sdk/android.jar: No such file or directory"
      let acumulado = "";
      for (const t of tramosDe(a).slice(0, -1)) {
        acumulado += "/" + t;
        if (!raiz.get(acumulado)) nuevoNodo(acumulado, true);
      }
      const n = nuevoNodo(a, false);
      n.sinCargar = true;
      n.data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const fh = await ficheroOPFS(a, true);
      // Otra ventana puede sostener el handle exclusivo: createSyncAccessHandle() lanza
      // InvalidStateError sin aviso (B6). Los bytes ya están en el nodo de ESTE worker, así que
      // el comando actual puede seguir; lo que no se pudo hacer fue el espejo en OPFS. Se devuelve
      // un fallo explícito en vez de dejar escapar la excepción, y se cierra el handle si se abrió.
      let sh = null;
      try {
        sh = await fh.createSyncAccessHandle();
        sh.write(n.data, { at: 0 }); sh.truncate(n.data.length); sh.flush();
        return n.data.length;
      } catch (e) {
        return { ok: false, error: "no se pudo espejar en OPFS " + a + ": " +
          String((e && e.message) || e) };
      } finally {
        if (sh) { try { sh.close(); } catch (e) { /* ya estaba cerrado */ } }
      }
    },
    // Leer un trozo de un fichero sin copiarlo entero. Lo usa el autocompletado para mirar el
    // directorio central del android.jar (50 MB que ya están en OPFS): `extraer` devolvería los
    // 50 MB y los clonaría por postMessage en cada sugerencia. Devuelve también el tamaño total,
    // que es lo que permite pedir el final del fichero sin conocerlo antes.
    async rango(rutaSimulada, desde, largo) {
      const a = absoluta(String(rutaSimulada));
      const ini = Math.max(0, Number(desde) || 0);
      const cuantos = Math.max(0, Number(largo) || 0);
      const n = raiz.get(a);
      if (n && !n.dir && !n.descubierto) {
        return { bytes: n.data.slice(ini, ini + cuantos), tamano: n.data.length };
      }
      const fh = await ficheroOPFS(a, false);
      if (!fh) return { ok: false, error: "ENOENT " + a };
      // getFile() no pide el acceso exclusivo, igual que en extraer: otra pestaña puede tenerlo
      const copia = await fh.getFile();
      const trozo = copia.slice(ini, ini + cuantos);
      return { bytes: new Uint8Array(await trozo.arrayBuffer()), tamano: copia.size };
    },
    // sacar del árbol (el apk firmado, para descargarlo)
    async extraer(rutaSimulada) {
      const a = absoluta(String(rutaSimulada));
      const n = raiz.get(a);
      if (n && !n.dir && !n.descubierto) return n.data;
      const fh = await ficheroOPFS(a, false);
      if (!fh) return null;
      // Otra pestaña del mismo origen puede tener el acceso exclusivo abierto en este momento.
      // Antes eso reventaba la lectura y la pestaña nueva decía «no existe» (un e2e intermitente
      // lo destapó). getFile() no pide el acceso exclusivo y da una copia consistente.
      let sh = null;
      try { sh = await fh.createSyncAccessHandle(); } catch (e) { sh = null; }
      if (!sh) {
        const copia = await fh.getFile();
        return new Uint8Array(await copia.arrayBuffer());
      }
      try {
        const buf = new Uint8Array(sh.getSize());
        sh.read(buf, { at: 0 });
        return buf;
      } finally {
        // si `getSize()` o `read()` lanza, el handle exclusivo tiene que cerrarse igual:
        // dejarlo abierto bloquea la pestaña hasta matar el worker.
        try { sh.close(); } catch (e) { /* ya estaba cerrado */ }
      }
    },
    // Borrar una rama entera (memoria y OPFS), de verdad y de una vez: borrar entrada a entrada
    // deja los directorios no vacíos atrás (removeEntry los rechaza), y un /proyecto heredado de
    // la sesión anterior hace que el create siguiente no escriba nada. recursive:true es lo que
    // hace falta, y se borra primero de la memoria para que el árbol no mienta mientras tanto.
    async limpiar(prefijo) {
      const a = absoluta(String(prefijo));
      const tramos = tramosDe(a);
      const nombre = tramos.pop();
      const afectados = [...raiz.keys()].filter((k) => k === a || k.startsWith(a + "/"));
      for (const k of afectados) raiz.delete(k);
      let borradoDelDisco = false;
      let existia = false;
      try {
        const carpetaPadre = await directorio(tramos, false);
        // `existia` separa «no había nada que borrar» de «estaba y el borrado falló» (otra
        // pestaña con un handle abierto): sin esa diferencia la importación no puede decidir
        // entre seguir con un proyecto vacío y abortar para no mezclar.
        try { await carpetaPadre.getDirectoryHandle(nombre); existia = true; } catch (e) { existia = false; }
        await carpetaPadre.removeEntry(nombre, { recursive: true });
        borradoDelDisco = true;
      } catch (e) { /* no estaba en el disco: solo se quitó de la memoria */ }
      return { nodos: afectados.length, borradoDelDisco, existia };
    },
    async existe(rutaSimulada) { return !!raiz.get(absoluta(String(rutaSimulada))); },
    // Otra ventana cambió OPFS: este worker tiene su propio espejo en memoria. Se tira el
    // subárbol afectado y se vuelve a descubrir desde el disco; el siguiente leer/stat ve lo
    // que escribió la otra ventana.
    async recargar(rutaSimulada) {
      const a = absoluta(String(rutaSimulada));
      const afectados = [...raiz.keys()].filter((k) => k === a || k.startsWith(a + "/"));
      for (const k of afectados) {
        const n = raiz.get(k);
        if (n && n.acceso) { try { n.acceso.close(); } catch (e) { /* ya cerrado */ } }
        raiz.delete(k);
      }
      await extras.sincronizar();
      return { nodos: afectados.length };
    },
    // renombrar una entrada del árbol (fichero o carpeta) sin copiar bytes
    renombrar(de, hasta) {
      return new Promise((resuelve) => {
        const a = absoluta(String(de)), b = absoluta(String(hasta));
        if (raiz.get(b)) return resuelve({ ok: false, error: "EEXIST " + b });
        fsSim.rename(a, b, (e) => resuelve(e ? { ok: false, error: e.message || String(e) } : { ok: true }));
      });
    },
    lista: () => [...raiz.entries()].filter(([k]) => k !== "/").map(([k, v]) => ({
      ruta: k, dir: v.dir, bytes: v.dir ? 0 : v.data.length, mtimeMs: v.mtimeMs,
    })).sort((x, y) => (x.ruta < y.ruta ? -1 : 1)),
    // una copia de seguridad del árbol, para la prueba de que sobrevive a recargar
    async volcar() {
      const fuera = {};
      for (const [k, v] of raiz.entries()) if (!v.dir && !v.flujo) fuera[k] = v.data.length;
      return fuera;
    },
    // Barrer OPFS y materializar el árbol en memoria. Hace falta porque el proceso dentro de
    // wasm consulta `process.cwd` y `chdir` de forma SÍNCRONA: si el directorio solo está en el
    // disco (porque la página se recargó), chdir diría ENOENT y apkc contestaría "esto no es un
    // proyecto" teniendo el proyecto delante.
    async sincronizar() {
      async function caminar(carpeta, prefijo) {
        for await (const [nombre, mango] of carpeta.entries()) {
          const ruta = prefijo === "/" ? "/" + nombre : prefijo + "/" + nombre;
          const esDir = mango.kind === "directory";
          if (raiz.get(ruta)) {
            if (esDir) await caminar(mango, ruta);
            continue;
          }
          if (esDir) {
            nuevoNodo(ruta, true);
            await caminar(mango, ruta);
          } else {
            // el contenido aún NO está: se lee al abrir o al extraer. Se marca, porque un nodo
            // de 0 bytes descubierto y un nodo de 0 bytes recién truncado no son lo mismo.
            // La fecha sale del File: si fuera Date.now(), cada recarga cambiaría el mtime del
            // android.jar y la huella de I5 mandaría reindexar y recompilar I3 sin que nada cambiara.
            const hallado = nuevoNodo(ruta, false, await fechaDeDisco(mango));
            hallado.descubierto = true;
          }
        }
      }
      await caminar(carpeta, "/");
    },
    consola,
    fs: fsSim,
  };
  return extras;
}
