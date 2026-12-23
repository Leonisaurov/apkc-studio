import test from "node:test";
import assert from "node:assert/strict";
import {
  crearAdaptadorDocumentos,
} from "./documentos-adaptador.mjs";
import {
  nombreBloqueoDocumento, nombreCanalProyecto,
} from "./documentos-proyecto.mjs";

const PROYECTO = "proyecto-uuid-1";
const RUTA = "/proyecto/A.java";
const RUTA_B = "/proyecto/B.java";
const codificar = (texto) => new TextEncoder().encode(texto);

function crearTemporizadores() {
  let siguiente = 0;
  const tareas = new Map();
  const programaciones = [];
  return {
    programar(fn, ms) {
      const id = ++siguiente;
      tareas.set(id, { fn, ms });
      programaciones.push({ id, ms });
      return id;
    },
    cancelar(id) { tareas.delete(id); },
    pendientes() { return tareas.size; },
    programaciones,
    async avanzar() {
      const actuales = [...tareas.values()];
      tareas.clear();
      for (const tarea of actuales) await tarea.fn();
    },
  };
}

function crearCanalBus() {
  const canales = new Map();
  const mensajes = [];
  const registro = {
    abrir(nombre) {
      const oyentes = new Set();
      const canal = {
        nombre,
        cerrado: false,
        enviar(mensaje) {
          if (canal.cerrado) throw new Error("canal cerrado");
          mensajes.push({ nombre, mensaje: { ...mensaje } });
          for (const otro of [...(canales.get(nombre) || [])]) {
            if (otro === canal || otro.cerrado) continue;
            for (const fn of [...otro.oyentes]) fn({ ...mensaje });
          }
        },
        escuchar(fn) {
          oyentes.add(fn);
          return () => { oyentes.delete(fn); };
        },
        cerrar() {
          canal.cerrado = true;
          oyentes.clear();
          const lista = canales.get(nombre);
          if (lista) {
            lista.delete(canal);
            if (!lista.size) canales.delete(nombre);
          }
        },
        oyentes,
      };
      if (!canales.has(nombre)) canales.set(nombre, new Set());
      canales.get(nombre).add(canal);
      return canal;
    },
    // Entrega arbitraria a todos los suscriptores, incluido el propio emisor.
    empujar(nombre, mensaje) {
      for (const canal of [...(canales.get(nombre) || [])]) {
        if (canal.cerrado) continue;
        for (const fn of [...canal.oyentes]) fn({ ...mensaje });
      }
    },
    mensajes,
    canales,
  };
  return registro;
}

function crearMundo() {
  const archivos = new Map();
  const revisionesMap = new Map();
  const canalBus = crearCanalBus();
  const refrescos = [];
  const lecturas = [];
  const escrituras = [];
  const locks = [];
  const cadenas = new Map();
  let activos = 0;
  let simultaneos = 0;
  let violacionMismoNombre = false;
  const fs = {
    archivos, refrescos, lecturas, escrituras,
    errorRefrescar: null,
    respuestaRefrescar: null,
    errorLectura: null,
    errorEscritura: null,
    respuestaEscritura: null,
    respuestaSinBytes: false,
    corromperProximaEscritura: null,
    alLeer: null,
    alEscribir: null,
    async refrescar(ruta) {
      refrescos.push(ruta);
      if (fs.respuestaRefrescar) {
        const r = fs.respuestaRefrescar;
        fs.respuestaRefrescar = null;
        return typeof r === "function" ? r(ruta) : r;
      }
      if (fs.errorRefrescar) return { tipo: "error", error: fs.errorRefrescar };
      return { tipo: "refrescado", ruta };
    },
    async leer(ruta) {
      lecturas.push(ruta);
      if (fs.alLeer) {
        const override = await fs.alLeer(ruta);
        if (override !== undefined) return override;
      }
      if (fs.errorLectura) return { tipo: "error", error: fs.errorLectura };
      if (fs.respuestaSinBytes) return { tipo: "contenido", ruta };
      return { tipo: "contenido", ruta, bytes: archivos.get(ruta) ?? null };
    },
    async escribir(ruta, bytes) {
      escrituras.push({ ruta, bytes: new Uint8Array(bytes) });
      if (fs.alEscribir) await fs.alEscribir(ruta, bytes);
      if (fs.respuestaEscritura) {
        const r = fs.respuestaEscritura;
        fs.respuestaEscritura = null;
        if (typeof r === "function") return r(ruta, bytes);
        return r;
      }
      if (fs.errorEscritura) return { tipo: "error", error: fs.errorEscritura };
      const corromper = fs.corromperProximaEscritura;
      fs.corromperProximaEscritura = null;
      if (corromper !== null) {
        archivos.set(ruta, codificar(corromper));
      } else {
        archivos.set(ruta, new Uint8Array(bytes));
      }
      return { tipo: "montado", ruta, bytes: bytes.length };
    },
    ponerArchivo(ruta, texto) {
      archivos.set(ruta, codificar(texto));
    },
  };
  const revisiones = {
    lecturas: [],
    guardados: [],
    leer(ruta) {
      revisiones.lecturas.push(ruta);
      if (revisiones.errorLeer) throw new Error(revisiones.errorLeer);
      return revisionesMap.has(ruta) ? revisionesMap.get(ruta) : null;
    },
    guardar(ruta, revision) {
      revisiones.guardados.push({ ruta, revision });
      if (revisiones.errorGuardar) throw new Error(revisiones.errorGuardar);
      revisionesMap.set(ruta, revision);
    },
    errorLeer: null,
    errorGuardar: null,
  };
  const bloqueos = {
    pedir(nombre, tarea) {
      locks.push(nombre);
      const previo = cadenas.get(nombre) || Promise.resolve();
      const ejecucion = previo.then(async () => {
        activos += 1;
        if (activos > 1) violacionMismoNombre = true;
        simultaneos = Math.max(simultaneos, activos);
        try {
          return await tarea();
        } finally {
          activos -= 1;
        }
      });
      cadenas.set(nombre, ejecucion.catch(() => {}));
      return ejecucion;
    },
  };
  return {
    fs, revisiones, revisionesMap, canalBus, locks, bloqueos,
    archivos, escrituras, lecturas, refrescos,
    get simultaneos() { return simultaneos; },
    get violacionMismoNombre() { return violacionMismoNombre; },
  };
}

function crearVentana(mundo, ventanaId, extra = {}) {
  let base = 0;
  const timers = extra.timers || crearTemporizadores();
  const opciones = {
    proyectoId: extra.proyectoId || PROYECTO,
    ventanaId,
    fs: extra.fs || mundo.fs,
    revisiones: extra.revisiones || mundo.revisiones,
    bloqueos: extra.bloqueos || mundo.bloqueos,
    crearCanal: extra.crearCanal === undefined
      ? (nombre) => mundo.canalBus.abrir(nombre)
      : extra.crearCanal,
    programar: timers.programar,
    cancelar: timers.cancelar,
    debounceMs: extra.debounceMs === undefined ? 400 : extra.debounceMs,
    generarRevision: extra.generarRevision || (() => "b" + (++base)),
    alError: extra.alError,
  };
  const adaptador = crearAdaptadorDocumentos(opciones);
  return { adaptador, timers };
}

async function turno() {
  await new Promise((resuelve) => setImmediate(resuelve));
}

async function abrirEn(ventana, ruta) {
  const leido = await ventana.adaptador.leerDocumento(ruta);
  assert.ok(leido);
  ventana.adaptador.abrir({
    ruta, texto: leido.texto, revision: leido.revision, activar: true,
  });
  return leido;
}

test("valida opciones de creación, dependencias y valores devueltos", () => {
  assert.throws(() => crearAdaptadorDocumentos(), TypeError);
  const fs = { refrescar() {}, leer() {}, escribir() {} };
  const revisiones = { leer() {}, guardar() {} };
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, desconocida: true,
  }), /Opción desconocida/);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: "", fs, revisiones,
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, ventanaId: "a\u0000b", fs, revisiones,
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, ventanaId: "x".repeat(121), fs, revisiones,
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs: {}, revisiones,
  }), /fs\.refrescar/);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones: { leer() {} },
  }), /revisiones\.guardar/);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, bloqueos: { pedir: true },
  }), /bloqueos\.pedir/);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, crearCanal: "no",
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, generarRevision: "no",
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, alError: "no",
  }), TypeError);
  assert.throws(() => crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones,
    crearCanal: () => ({ enviar() {}, escuchar() {} }),
  }), /canal\.cerrar/);

  const uno = crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, crearCanal: () => null,
  });
  const dos = crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones, crearCanal: () => null,
  });
  assert.equal(Object.isFrozen(uno), true);
  assert.equal(typeof uno.guardar, "function");
  assert.equal(typeof uno.leerDocumento, "function");
  assert.equal(typeof uno.recibirRemoto, "function");
  assert.equal(typeof uno.desconectar, "function");
  assert.equal(uno.proyectoId, PROYECTO);
  assert.notEqual(uno.ventanaId, dos.ventanaId);

  // `crearCanal` recibe el nombre namespaced del proyecto y recibe el null permitido.
  let nombreRecibido = null;
  const tres = crearAdaptadorDocumentos({
    proyectoId: PROYECTO, fs, revisiones,
    crearCanal: (nombre) => { nombreRecibido = nombre; return null; },
  });
  assert.equal(nombreRecibido, nombreCanalProyecto(PROYECTO));
  tres.desconectar();
  tres.desconectar();
});

test("leerDocumento refresca, valida bytes/UTF-8, deriva revisión y falla cerrado", async () => {
  const mundo = crearMundo();
  const ventana = crearVentana(mundo, "A");
  const { adaptador, timers } = ventana;
  try {
    assert.equal(await adaptador.leerDocumento(RUTA), null);
    assert.deepEqual(mundo.refrescos, [RUTA]);
    assert.deepEqual(mundo.locks, [nombreBloqueoDocumento(PROYECTO, RUTA)]);
    assert.equal(mundo.lecturas.length, 1);

    mundo.fs.ponerArchivo(RUTA, "hola ñ 😀\n");
    const leido = await adaptador.leerDocumento(RUTA);
    assert.equal(leido.ruta, RUTA);
    assert.equal(leido.texto, "hola ñ 😀\n");
    assert.match(leido.revision, /^contenido#/);
    assert.equal(Object.isFrozen(leido), true);

    const otra = await adaptador.leerDocumento(RUTA);
    assert.equal(otra.revision, leido.revision);

    // Una marca obsoleta/incorrecta no hace pasar contenido distinto por el mismo.
    mundo.revisionesMap.set(RUTA, "vieja#0000000000000000-1");
    const corregida = await adaptador.leerDocumento(RUTA);
    assert.match(corregida.revision, /^contenido#/);
    assert.notEqual(corregida.revision, "vieja#0000000000000000-1");

    // Marca ajena sin huella también se reemplaza por la derivada del contenido.
    mundo.revisionesMap.set(RUTA, "legacy-sin-huella");
    const legacy = await adaptador.leerDocumento(RUTA);
    assert.equal(legacy.revision, corregida.revision);

    mundo.fs.ponerArchivo(RUTA_B, "");
    const vacio = await adaptador.leerDocumento(RUTA_B);
    assert.equal(vacio.texto, "");
    assert.match(vacio.revision, /^contenido#/);

    // La revisión escrita por el adaptador (con huella) sí se conserva al releer.
    adaptador.abrir({ ruta: RUTA, texto: leido.texto, revision: leido.revision });
    adaptador.cambiarTexto(RUTA, "hola ñ 😀\nMIO\n");
    const guardado = await adaptador.guardar(RUTA);
    assert.equal(guardado.ok, true);
    const trasGuardar = await adaptador.leerDocumento(RUTA);
    assert.equal(trasGuardar.revision, guardado.revision);
    assert.equal(mundo.revisionesMap.get(RUTA), guardado.revision);

    // Errores de refresco, lectura, forma o UTF-8 fallan cerrados.
    mundo.fs.errorRefrescar = "disco";
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /No se pudo refrescar/);
    mundo.fs.errorRefrescar = null;
    mundo.fs.respuestaRefrescar = { tipo: "otra-cosa" };
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /respuesta inválida/);
    mundo.fs.errorLectura = "EIO";
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /No se pudo leer/);
    mundo.fs.errorLectura = null;
    mundo.fs.respuestaSinBytes = true;
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /sin bytes/);
    mundo.fs.respuestaSinBytes = false;

    mundo.fs.alLeer = async () => ({ tipo: "contenido", ruta: RUTA, bytes: "no-binario" });
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /no son binarios/);
    mundo.fs.alLeer = async () => ({
      tipo: "contenido", ruta: RUTA, bytes: new Uint8Array([0xff, 0xfe]),
    });
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /UTF-8/);
    mundo.fs.alLeer = async () => ({
      tipo: "otra-forma", ruta: RUTA, bytes: new Uint8Array([0x61]),
    });
    await assert.rejects(() => adaptador.leerDocumento(RUTA), /Respuesta de lectura inválida/);
    mundo.fs.alLeer = null;

    await assert.rejects(() => adaptador.leerDocumento("relativa"), TypeError);
    await assert.rejects(() => adaptador.leerDocumento("/proyecto/a/../b"), TypeError);
  } finally {
    adaptador.desconectar();
    assert.equal(timers.pendientes(), 0);
  }
});

test("dos ventanas guardan con candado, verifican bytes, registran revisión y se avisan", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "uno\ndos\ntres\n");
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  try {
    await abrirEn(A, RUTA);
    await abrirEn(B, RUTA);

    A.adaptador.cambiarTexto(RUTA, "uno\ndos\ntres\nA\n");
    assert.equal(A.timers.pendientes(), 1);
    assert.equal(A.timers.programaciones.at(-1).ms, 400);
    const guardadoA = await A.adaptador.guardar(RUTA);
    assert.equal(guardadoA.ok, true);
    assert.equal(guardadoA.estado, "guardado");
    assert.match(guardadoA.revision, /^b1#/);
    assert.equal(A.timers.pendientes(), 0);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "uno\ndos\ntres\nA\n");
    assert.equal(mundo.escrituras.length, 1);
    assert.ok(mundo.escrituras[0].bytes instanceof Uint8Array);
    assert.ok(mundo.refrescos.includes(RUTA));
    assert.ok(mundo.lecturas.length >= 2, "leyó antes y después de escribir");
    assert.equal(mundo.revisionesMap.get(RUTA), guardadoA.revision);
    assert.equal(mundo.violacionMismoNombre, false);
    assert.equal(mundo.simultaneos, 1);
    assert.deepEqual(new Set(mundo.locks), new Set([nombreBloqueoDocumento(PROYECTO, RUTA)]));
    assert.equal(mundo.canalBus.mensajes.length, 1);
    const aviso = mundo.canalBus.mensajes[0];
    assert.equal(aviso.nombre, nombreCanalProyecto(PROYECTO));
    assert.deepEqual(aviso.mensaje, {
      tipo: "guardado", proyectoId: PROYECTO, origen: "A", ruta: RUTA,
      revision: guardadoA.revision,
    });

    await turno();
    assert.equal(B.adaptador.estado(RUTA).texto, "uno\ndos\ntres\nA\n");
    assert.equal(B.adaptador.estado(RUTA).revision, guardadoA.revision);
    assert.equal(B.adaptador.estado(RUTA).sucio, false);

    // B edita y guarda; A recibe la versión nueva sin conflicto.
    B.adaptador.cambiarTexto(RUTA, "uno\ndos\ntres\nA\nB\n");
    const guardadoB = await B.adaptador.guardar(RUTA);
    assert.equal(guardadoB.ok, true);
    assert.match(guardadoB.revision, /^b1#/);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "uno\ndos\ntres\nA\nB\n");
    assert.equal(mundo.escrituras.length, 2);
    assert.equal(mundo.canalBus.mensajes.length, 2);
    await turno();
    assert.equal(A.adaptador.estado(RUTA).texto, "uno\ndos\ntres\nA\nB\n");
    assert.equal(A.adaptador.estado(RUTA).revision, guardadoB.revision);

    // `vaciarAutoguardado` usa el mismo camino y también avisa.
    B.adaptador.cambiarTexto(RUTA, "uno\ndos\ntres\nA\nB\nC\n");
    const vaciado = await B.adaptador.vaciarAutoguardado();
    assert.equal(vaciado.length, 1);
    assert.equal(vaciado[0].ok, true);
    assert.equal(mundo.canalBus.mensajes.length, 3);
    assert.equal(mundo.escrituras.length, 3);
    assert.equal(B.timers.pendientes(), 0);
  } finally {
    A.adaptador.desconectar();
    B.adaptador.desconectar();
  }
});

test("canal ignora propio, otro proyecto y malformados; encola por ruta y no confía en el mensaje", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "v0\n");
  const errores = [];
  const A = crearVentana(mundo, "A", { alError: (e) => errores.push(e) });
  try {
    await abrirEn(A, RUTA);
    const cantidadLecturas = mundo.lecturas.length;
    const nombreCanal = nombreCanalProyecto(PROYECTO);
    const avisoBase = {
      tipo: "guardado", proyectoId: PROYECTO, origen: "B", ruta: RUTA, revision: "r1#x",
    };
    // Avisos propios, de otro proyecto, tipo incorrecto o rutas/revisiones inválidas no leen.
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, origen: "A", texto: "propio" });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, proyectoId: "otro", texto: "ajeno" });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, tipo: "otro" });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, ruta: "/x/../y" });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, ruta: 5 });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, revision: "" });
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, revision: "x".repeat(300) });
    mundo.canalBus.empujar(nombreCanal, null);
    await turno();
    assert.equal(mundo.lecturas.length, cantidadLecturas, "ningún aviso inválido lee disco");

    // Un aviso válido relee el disco e ignora el texto/revisión del mensaje.
    mundo.fs.ponerArchivo(RUTA, "v1 real\n");
    mundo.revisionesMap.set(RUTA, "r2#falso");
    mundo.canalBus.empujar(nombreCanal, {
      ...avisoBase, revision: "falsa", texto: "TEXTO FALSO",
    });
    await turno();
    assert.equal(A.adaptador.estado(RUTA).texto, "v1 real\n");
    assert.match(A.adaptador.estado(RUTA).revision, /^contenido#/);

    // Dos avisos seguidos se serializan por ruta: el primero captura bytes viejos y se retrasa;
    // el segundo debe esperar y el estado final es el último disco, nunca el viejo.
    mundo.fs.ponerArchivo(RUTA, "antes\n");
    mundo.revisionesMap.delete(RUTA);
    await A.adaptador.recibirRemoto({ ruta: RUTA });
    let soltar;
    const bloqueo = new Promise((resuelve) => { soltar = resuelve; });
    let avisarPrimera;
    const primeraLista = new Promise((resuelve) => { avisarPrimera = resuelve; });
    let primeras = 1;
    let activas = 0, maxActivas = 0;
    let capturadas = 0;
    mundo.fs.alLeer = async (ruta) => {
      if (ruta !== RUTA) return undefined;
      activas += 1;
      maxActivas = Math.max(maxActivas, activas);
      primeras -= 1;
      if (primeras === 0) {
        capturadas += 1;
        const viejos = mundo.archivos.get(RUTA) ?? null;
        avisarPrimera();
        await bloqueo;
        activas -= 1;
        return { tipo: "contenido", ruta: RUTA, bytes: viejos };
      }
      activas -= 1;
      return undefined;
    };
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, origen: "B", revision: "r3" });
    await primeraLista;
    mundo.fs.ponerArchivo(RUTA, "después\n");
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, origen: "C", revision: "r4" });
    await Promise.resolve();
    await Promise.resolve();
    // Mientras el primer aviso está retenido, el segundo no puede leer a la vez.
    assert.equal(maxActivas, 1);
    assert.equal(capturadas, 1);
    soltar();
    await turno();
    await turno();
    assert.equal(capturadas, 1);
    assert.equal(maxActivas, 1);
    assert.equal(A.adaptador.estado(RUTA).texto, "después\n");
    assert.match(A.adaptador.estado(RUTA).revision, /^contenido#/);

    // Errores de lectura durante una entrega automática van a `alError`, no como rechazo suelto.
    mundo.fs.alLeer = null;
    mundo.fs.errorLectura = "disco caído";
    mundo.canalBus.empujar(nombreCanal, { ...avisoBase, origen: "D", revision: "r5" });
    await turno();
    assert.equal(errores.length, 1);
    assert.match(String(errores[0]?.message || errores[0]), /disco caído/);
  } finally {
    mundo.fs.alLeer = null;
    mundo.fs.errorLectura = null;
    A.adaptador.desconectar();
  }
});

test("revalida la revisión justo antes de escribir y marca conflicto sin sobrescribir", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  let carreraArmada = true;
  const A = crearVentana(mundo, "A", {
    generarRevision: () => {
      if (carreraArmada) {
        carreraArmada = false;
        // Otra ventana escribe entre `leerRemoto` y `escribir`; deja además una marca obsoleta.
        mundo.fs.ponerArchivo(RUTA, "OTRO\n");
        mundo.revisionesMap.set(RUTA, "ajena#1111111111111111-1");
      }
      return "b1";
    },
  });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, "base\nMIO\n");
    const resultado = await A.adaptador.guardar(RUTA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.equal(resultado.remoto.texto, "OTRO\n");
    assert.match(resultado.remoto.revision, /^contenido#/);
    assert.equal(mundo.escrituras.length, 0, "no debe sobrescribir el remoto");
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "OTRO\n");
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal(A.adaptador.exportar().estado, "conflicto");
    assert.equal(mundo.canalBus.mensajes.length, 0);

    // El remoto avanza otra vez sin aviso; `descartarConflicto` relee fresco bajo el candado.
    mundo.fs.ponerArchivo(RUTA, "OTRO2\n");
    const descartado = await A.adaptador.descartarConflicto(RUTA);
    assert.equal(descartado.ok, true);
    assert.equal(descartado.texto, "OTRO2\n");
    assert.match(descartado.revision, /^contenido#/);
    assert.equal(A.adaptador.estado(RUTA).texto, "OTRO2\n");
    assert.equal(A.adaptador.estado(RUTA).sucio, false);
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(A.adaptador.exportar().ok, true);
    assert.equal(
      A.adaptador.exportar().documentos.find((d) => d.ruta === RUTA).revision,
      A.adaptador.estado(RUTA).revision,
    );
  } finally {
    A.adaptador.desconectar();
  }
});

test("resolverConflicto exige la revisión mostrada y si el remoto avanzó expone conflicto fresco", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  let carreraArmada = true;
  const A = crearVentana(mundo, "A", {
    generarRevision: () => {
      if (carreraArmada) {
        carreraArmada = false;
        mundo.fs.ponerArchivo(RUTA, "OTRO\n");
        mundo.revisionesMap.set(RUTA, "obsoleta#2222222222222222-1");
      }
      return "b1";
    },
  });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, "base\nMIO\n");
    const choque = await A.adaptador.guardar(RUTA);
    assert.equal(choque.estado, "conflicto");
    assert.equal(mundo.escrituras.length, 0);
    const revisionMostrada = choque.remoto?.revision;
    assert.match(revisionMostrada, /^contenido#/);
    assert.equal(choque.remoto.texto, "OTRO\n");

    // El remoto avanza sin broadcast. Una decisión ligada a la revisión antigua no se aplica:
    // no escribe, no programa guardado y deja expuesto el conflicto fresco.
    mundo.fs.ponerArchivo(RUTA, "OTRO3\n");
    const obsoleta = await A.adaptador.resolverConflicto(
      RUTA, "FINAL\n", revisionMostrada);
    assert.equal(obsoleta.ok, false);
    assert.equal(obsoleta.estado, "conflicto");
    assert.match(obsoleta.motivo, /cambió desde la mostrada/);
    assert.equal(obsoleta.remoto.texto, "OTRO3\n");
    assert.notEqual(obsoleta.remoto.revision, revisionMostrada);
    assert.equal(A.timers.pendientes(), 0);
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(mundo.canalBus.mensajes.length, 0);
    assert.equal(A.adaptador.estado(RUTA).texto, "base\nMIO\n",
      "la decisión obsoleta no sustituye el buffer local");
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal(A.adaptador.exportar().estado, "conflicto");
    await A.timers.avanzar();
    await turno();
    assert.equal(mundo.escrituras.length, 0, "no hay guardado programado con decisión obsoleta");

    // Con la revisión fresca que se acaba de exponer, la nueva decisión sí se aplica y verifica.
    const resuelto = await A.adaptador.resolverConflicto(
      RUTA, "FINAL\n", obsoleta.remoto.revision);
    assert.equal(resuelto.ok, true);
    assert.equal(resuelto.estado, "pendiente");
    assert.equal(A.adaptador.estado(RUTA).texto, "FINAL\n");
    assert.match(resuelto.revision, /^contenido#/);
    assert.equal(A.timers.pendientes(), 1);
    await A.timers.avanzar();
    await turno();
    const final = A.adaptador.estado(RUTA);
    assert.equal(final.sucio, false);
    assert.equal(final.revision.includes("#"), true);
    assert.notEqual(final.revision, resuelto.revision);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "FINAL\n");
    assert.equal(mundo.escrituras.length, 1);
    assert.equal(mundo.canalBus.mensajes.length, 1);
    assert.equal(mundo.revisionesMap.get(RUTA), final.revision);
  } finally {
    A.adaptador.desconectar();
  }
});

test("conflicto sin remoto legible o con guardado en curso no muta ni resuelve", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  mundo.fs.ponerArchivo(RUTA_B, "Bbase\n");
  const A = crearVentana(mundo, "A");
  try {
    await abrirEn(A, RUTA);
    await abrirEn(A, RUTA_B);
    // Provoca conflicto en A sobre la misma línea.
    A.adaptador.activar(RUTA);
    A.adaptador.cambiarTexto(RUTA, "MIO\n");
    mundo.fs.ponerArchivo(RUTA, "OTRO\n");
    A.adaptador.recibirRemoto({ ruta: RUTA });
    await turno();
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");

    // Lectura fallida: ambos métodos fallan sin tocar el conflicto.
    mundo.fs.errorLectura = "EIO";
    const noDescarte = await A.adaptador.descartarConflicto(RUTA);
    assert.equal(noDescarte.ok, false);
    assert.match(noDescarte.motivo, /no se pudo leer/);
    const noResuelto = await A.adaptador.resolverConflicto(RUTA, "X\n", "mostrada");
    assert.equal(noResuelto.ok, false);
    assert.match(noResuelto.motivo, /no se pudo leer/);
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    mundo.fs.errorLectura = null;

    // Remoto ausente: tampoco adopta ni limpia.
    mundo.archivos.delete(RUTA);
    const sinRemoto = await A.adaptador.descartarConflicto(RUTA);
    assert.equal(sinRemoto.ok, false);
    assert.match(sinRemoto.motivo, /no hay remoto actual/);
    assert.equal(A.adaptador.estadoAutoguardado().estado, "conflicto");
    mundo.fs.ponerArchivo(RUTA, "OTRO\n");

    // Con otro documento guardándose, ambos rechazan antes de mutar el conflicto.
    A.adaptador.cambiarTexto(RUTA_B, "Bbase\nB\n");
    let soltar;
    const bloqueo = new Promise((resuelve) => { soltar = resuelve; });
    let enEscritura = false;
    mundo.fs.alEscribir = async (ruta) => {
      if (ruta === RUTA_B) { enEscritura = true; await bloqueo; }
    };
    const guardandoB = A.adaptador.guardar(RUTA_B);
    while (!enEscritura) await Promise.resolve();
    const rechazoDescarte = await A.adaptador.descartarConflicto(RUTA);
    assert.equal(rechazoDescarte.ok, false);
    assert.equal(rechazoDescarte.motivo, "guardado en curso");
    const rechazoResolver = await A.adaptador.resolverConflicto(RUTA, "Y\n", "mostrada");
    assert.equal(rechazoResolver.ok, false);
    assert.equal(rechazoResolver.motivo, "guardado en curso");
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    soltar();
    mundo.fs.alEscribir = null;
    const guardadoB = await guardandoB;
    assert.equal(guardadoB.ok, true);

    // Validaciones directas.
    await assert.rejects(() => A.adaptador.resolverConflicto(RUTA, 123, "r"), TypeError);
    await assert.rejects(() => A.adaptador.resolverConflicto(RUTA, "x"), TypeError);
    await assert.rejects(() => A.adaptador.resolverConflicto(RUTA, "x", ""), TypeError);
    await assert.rejects(() => A.adaptador.resolverConflicto(RUTA, "x", "a".repeat(257)), TypeError);
    assert.equal((await A.adaptador.descartarConflicto("/proyecto/ausente.java")).ok, false);
    assert.equal((await A.adaptador.resolverConflicto("/proyecto/ausente.java", "x", "r")).ok, false);
  } finally {
    A.adaptador.desconectar();
  }
});

test("otra revisión remota con el mismo texto se rechaza como conflicto bajo candado", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  let armar = true;
  const A = crearVentana(mundo, "A", {
    generarRevision: (datos) => {
      if (armar) {
        armar = false;
        // Otra ventana guardó el mismo texto final con otra revisión entre leer y escribir.
        mundo.fs.ponerArchivo(RUTA, datos.texto);
        mundo.revisionesMap.set(RUTA, "ajena#3333333333333333-1");
      }
      return "b1";
    },
  });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, "base\nMIO\n");
    const resultado = await A.adaptador.guardar(RUTA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.equal(resultado.remoto.texto, "base\nMIO\n");
    assert.match(resultado.remoto.revision, /^contenido#/);
    assert.equal(mundo.escrituras.length, 0,
      "la revisión esperada no coincide aunque el texto sea igual");
    assert.equal(mundo.revisionesMap.get(RUTA), "ajena#3333333333333333-1");
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "base\nMIO\n");
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal(mundo.canalBus.mensajes.length, 0);
  } finally {
    A.adaptador.desconectar();
  }
});

test("un documento existente que desaparece de disco no se recrea sin crear:true", async () => {
  const mundo = crearMundo();
  const rutaB = "/proyecto/B.java";
  const rutaC = "/proyecto/C.java";
  const rutaD = "/proyecto/D.java";
  mundo.fs.ponerArchivo(RUTA, "base\n");
  let borrar = true;
  let base = 0;
  const A = crearVentana(mundo, "A", {
    generarRevision: () => {
      if (borrar) { borrar = false; mundo.archivos.delete(RUTA); }
      return "b" + (++base);
    },
  });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, "base\nMIO\n");
    const resultado = await A.adaptador.guardar(RUTA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "error");
    assert.match(resultado.motivo, /no existe y la creación no está autorizada/);
    assert.equal(mundo.archivos.has(RUTA), false, "no recrea el archivo desaparecido");
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(mundo.canalBus.mensajes.length, 0);
    assert.equal(mundo.revisiones.guardados.length, 0);
    assert.equal(A.adaptador.estado(RUTA).sucio, true);
    assert.equal(A.adaptador.estadoAutoguardado().estado, "error");

    // Si desaparece antes de `leerRemoto` (no entre lectura y escritura), tampoco se recrea.
    mundo.fs.ponerArchivo(rutaB, "otro\n");
    await abrirEn(A, rutaB);
    A.adaptador.cambiarTexto(rutaB, "otro\nMIO\n");
    mundo.archivos.delete(rutaB);
    const antesDeLeer = await A.adaptador.guardar(rutaB);
    assert.equal(antesDeLeer.ok, false);
    assert.equal(antesDeLeer.estado, "error");
    assert.match(antesDeLeer.motivo, /no existe y la creación no está autorizada/);
    assert.equal(mundo.archivos.has(rutaB), false);
    assert.equal(mundo.escrituras.length, 0);

    // Abrir un archivo ausente sin crear:true no autoriza a crearlo al guardar.
    assert.equal(await A.adaptador.leerDocumento(rutaC), null);
    A.adaptador.abrir({ ruta: rutaC, texto: "", revision: "inicial" });
    A.adaptador.cambiarTexto(rutaC, "nuevo\n");
    const sinAutorizacion = await A.adaptador.guardar(rutaC);
    assert.equal(sinAutorizacion.ok, false);
    assert.equal(sinAutorizacion.estado, "error");
    assert.match(sinAutorizacion.motivo, /no existe y la creación no está autorizada/);
    assert.equal(mundo.archivos.has(rutaC), false);
    assert.throws(() => A.adaptador.abrir({
      ruta: rutaC, texto: "", revision: "inicial", crear: "sí",
    }), /crear debe ser booleano/);

    // Creación expresamente autorizada con crear:true: crea una vez y consume la autorización.
    A.adaptador.abrir({ ruta: rutaD, texto: "", revision: "inicial", crear: true });
    A.adaptador.cambiarTexto(rutaD, "creado\n");
    const creado = await A.adaptador.guardar(rutaD);
    assert.equal(creado.ok, true);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(rutaD)), "creado\n");
    assert.equal(mundo.canalBus.mensajes.at(-1).mensaje.ruta, rutaD);
    mundo.archivos.delete(rutaD);
    A.adaptador.cambiarTexto(rutaD, "creado\nMIO\n");
    const trasBorrar = await A.adaptador.guardar(rutaD);
    assert.equal(trasBorrar.ok, false);
    assert.equal(trasBorrar.estado, "error");
    assert.match(trasBorrar.motivo, /no existe y la creación no está autorizada/);
    assert.equal(mundo.archivos.has(rutaD), false);
  } finally {
    A.adaptador.desconectar();
  }
});

test("creación explícita no pisa un archivo vacío aparecido antes de la primera lectura", async () => {
  const mundo = crearMundo();
  const A = crearVentana(mundo, "A");
  try {
    A.adaptador.abrir({ ruta: RUTA, texto: "", revision: "inicial", crear: true });
    A.adaptador.cambiarTexto(RUTA, "MIO\n");
    // Otra ventana crea un archivo vacío antes de que A lea el remoto al guardar: el almacén
    // adopta esa revisión al coincidir con la base vacía, pero el adaptador no debe sobrescribir.
    mundo.fs.ponerArchivo(RUTA, "");
    const resultado = await A.adaptador.guardar(RUTA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.equal(resultado.remoto.texto, "");
    assert.match(resultado.remoto.revision, /^contenido#/);
    assert.equal(mundo.escrituras.length, 0, "no escribe sobre el archivo de la otra ventana");
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "");
    assert.equal(mundo.canalBus.mensajes.length, 0);
    assert.equal(mundo.revisiones.guardados.length, 0);
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal(A.adaptador.exportar().estado, "conflicto");

    // Descartar adopta el archivo vacío ajeno y consume la autorización de creación: si luego
    // desaparece, un guardado posterior no lo recrea.
    const descartado = await A.adaptador.descartarConflicto(RUTA);
    assert.equal(descartado.ok, true);
    assert.equal(descartado.texto, "");
    mundo.archivos.delete(RUTA);
    A.adaptador.cambiarTexto(RUTA, "OTRA VEZ\n");
    const trasDescartar = await A.adaptador.guardar(RUTA);
    assert.equal(trasDescartar.ok, false);
    assert.equal(trasDescartar.estado, "error");
    assert.match(trasDescartar.motivo, /no existe y la creación no está autorizada/);
    assert.equal(mundo.archivos.has(RUTA), false);
    assert.equal(mundo.escrituras.length, 0);
  } finally {
    A.adaptador.desconectar();
  }
});

test("creación explícita no pisa si otro archivo aparece entre lectura y escritura", async () => {
  const mundo = crearMundo();
  let base = 0;
  let armar = true;
  const A = crearVentana(mundo, "A", {
    generarRevision: () => {
      if (armar) {
        armar = false;
        mundo.fs.ponerArchivo(RUTA, "ajeno\n");
      }
      return "b" + (++base);
    },
  });
  try {
    A.adaptador.abrir({ ruta: RUTA, texto: "", revision: "inicial", crear: true });
    A.adaptador.cambiarTexto(RUTA, "mia\n");
    const resultado = await A.adaptador.guardar(RUTA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "ajeno\n");
    assert.equal(A.adaptador.exportar().estado, "conflicto");
    assert.equal(mundo.canalBus.mensajes.length, 0);
  } finally {
    A.adaptador.desconectar();
  }
});

test("el conflicto de creación bloquea reintentos, edición, autosave y vaciado hasta resolver", async () => {
  const mundo = crearMundo();
  const A = crearVentana(mundo, "A");
  try {
    A.adaptador.abrir({ ruta: RUTA, texto: "", revision: "inicial", crear: true });
    A.adaptador.cambiarTexto(RUTA, "MIO\n");
    mundo.fs.ponerArchivo(RUTA, "");
    const primero = await A.adaptador.guardar(RUTA);
    assert.equal(primero.ok, false);
    assert.equal(primero.estado, "conflicto");
    const revisionMostrada = primero.remoto?.revision;
    assert.match(revisionMostrada, /^contenido#/);
    assert.equal(mundo.escrituras.length, 0);

    // Dos reintentos manuales sin resolver no escriben ni limpian el conflicto.
    for (let i = 0; i < 2; i++) {
      const reintento = await A.adaptador.guardar(RUTA);
      assert.equal(reintento.ok, false);
      assert.equal(reintento.estado, "conflicto");
      assert.equal(mundo.escrituras.length, 0);
      assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "");
      assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
      assert.equal(A.adaptador.exportar().estado, "conflicto");
    }

    // Editar durante el conflicto y dejar correr el autoguardado tampoco escribe.
    A.adaptador.cambiarTexto(RUTA, "MIO-2\n");
    await A.timers.avanzar();
    await turno();
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(mundo.canalBus.mensajes.length, 0);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "");
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");

    // `vaciarAutoguardado` informa el conflicto y no toca el archivo ajeno.
    const vaciado = await A.adaptador.vaciarAutoguardado();
    assert.equal(vaciado.some((r) => r.ruta === RUTA && r.estado === "conflicto"), true);
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "");

    // La resolución explícita con la revisión fresca mostrada sí escribe y avisa una vez.
    const resuelto = await A.adaptador.resolverConflicto(RUTA, "FINAL\n", revisionMostrada);
    assert.equal(resuelto.ok, true);
    await A.timers.avanzar();
    await turno();
    assert.equal(mundo.escrituras.length, 1);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "FINAL\n");
    assert.equal(mundo.canalBus.mensajes.length, 1);
    assert.equal(A.adaptador.exportar().ok, true);
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "guardado");
  } finally {
    A.adaptador.desconectar();
  }
});

test("una escritura en cola no pisa un conflicto establecido mientras esperaba el candado", async () => {
  const mundo = crearMundo();
  const base = "uno\ndos\ntres\n";
  mundo.fs.ponerArchivo(RUTA, base);
  // Revisión y contenido remotos R2 (cambio en la primera línea).
  const remoto = "UNO\ndos\ntres\n";
  let pausarGeneracion = true;
  let soltarGeneracion;
  const generacionPausada = new Promise((r) => { soltarGeneracion = r; });
  let avisarRevision;
  const entrandoRevision = new Promise((r) => { avisarRevision = r; });
  let baseA = 0;
  const A = crearVentana(mundo, "A", {
    generarRevision: async () => {
      if (pausarGeneracion) {
        pausarGeneracion = false;
        avisarRevision();
        await generacionPausada;
      }
      return "b" + (++baseA);
    },
  });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, base + "MIO\n");
    // Otra ventana publica R2 en disco (sin aviso todavía): cambiar línea 1.
    mundo.fs.ponerArchivo(RUTA, remoto);
    const guardado = A.adaptador.guardar(RUTA);
    await entrandoRevision;
    // Mientras el guardado espera en `generarRevision`, el usuario edita la misma línea que
    // cambió el remoto y llega el aviso remoto; se retiene su lectura bajo el candado para que
    // la escritura quede en cola detrás del aviso.
    A.adaptador.cambiarTexto(RUTA, "MIO-LINEA-1\ndos\ntres\n");
    let soltarLecturaAviso;
    const lecturaAvisoPausada = new Promise((r) => { soltarLecturaAviso = r; });
    let avisoEnLectura;
    const avisoLeyendo = new Promise((r) => { avisoEnLectura = r; });
    const leerBase = mundo.fs.alLeer;
    let pausarProxima = true;
    mundo.fs.alLeer = async (ruta) => {
      if (ruta === RUTA && pausarProxima) {
        pausarProxima = false;
        avisoEnLectura();
        await lecturaAvisoPausada;
      }
      if (leerBase) return leerBase(ruta);
      return undefined;
    };
    const aviso = A.adaptador.recibirRemoto({ ruta: RUTA });
    await avisoLeyendo;
    // Se suelta la generación: la escritura pasa el chequeo inicial (aún no hay conflicto) y
    // queda esperando el candado que tiene el aviso.
    soltarGeneracion();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    soltarLecturaAviso();
    await aviso;
    const resultado = await guardado;
    mundo.fs.alLeer = leerBase;
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.equal(mundo.escrituras.length, 0, "no escribe tras el aviso remoto");
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), remoto);
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal(A.adaptador.exportar().estado, "conflicto");
    assert.equal(mundo.canalBus.mensajes.length, 0);
  } finally {
    soltarGeneracion?.();
    A.adaptador.desconectar();
  }
});

test("verificación posterior falla cerrada y no actualiza revisión ni avisa", async () => {
  const casos = [
    ["bytes distintos", (m) => { m.fs.corromperProximaEscritura = "cortado"; }, /no coinciden/],
    ["respuesta error", (m) => { m.fs.respuestaEscritura = { tipo: "error", error: "cuota" }; }, /cuota/],
    ["respuesta ok false", (m) => { m.fs.respuestaEscritura = { ok: false, motivo: "lleno" }; }, /lleno/],
    ["respuesta inválida", (m) => { m.fs.respuestaEscritura = () => undefined; }, /Respuesta de escritura inválida/],
    ["respuesta vacía", (m) => { m.fs.respuestaEscritura = {}; }, /Respuesta de escritura inválida/],
    ["refresco posterior falla", (m) => {
      m.fs.alEscribir = () => { m.fs.respuestaRefrescar = { tipo: "error", error: "disco" }; };
    }, /No se pudo refrescar/],
    ["lectura posterior error", (m) => {
      m.fs.alEscribir = () => { m.fs.errorLectura = "EIO"; };
    }, /No se pudo leer/],
    ["lectura posterior ausente", (m) => {
      m.fs.respuestaEscritura = () => {
        m.archivos.delete(RUTA);
        return { tipo: "montado", ruta: RUTA };
      };
    }, /no encontró/],
  ];
  for (const [nombre, preparar, patron] of casos) {
    const mundo = crearMundo();
    mundo.fs.ponerArchivo(RUTA, "base\n");
    const A = crearVentana(mundo, "A");
    try {
      await abrirEn(A, RUTA);
      A.adaptador.cambiarTexto(RUTA, "base\nMIO\n");
      preparar(mundo);
      const resultado = await A.adaptador.guardar(RUTA);
      assert.equal(resultado.ok, false, nombre);
      assert.equal(resultado.estado, "error", nombre);
      assert.match(resultado.motivo, patron, nombre);
      assert.equal(A.adaptador.estado(RUTA).sucio, true, nombre);
      assert.equal(A.adaptador.estadoAutoguardado().estado, "error", nombre);
      assert.equal(mundo.canalBus.mensajes.length, 0, nombre);
      assert.equal(mundo.revisionesMap.has(RUTA), false, nombre);
    } finally {
      A.adaptador.desconectar();
    }
  }
});

test("marcas ausentes, obsoletas o fallo del registro no pisan cambios externos", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "uno\ndos\ntres\n");
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  try {
    await abrirEn(A, RUTA);
    await abrirEn(B, RUTA);
    A.adaptador.cambiarTexto(RUTA, "uno\ndos\ntres\nA\n");
    const guardadoA = await A.adaptador.guardar(RUTA);
    assert.equal(guardadoA.ok, true);
    await turno();
    assert.equal(B.adaptador.estado(RUTA).texto, "uno\ndos\ntres\nA\n");

    // B edita la última línea; un cambio externo toca la primera sin actualizar la marca.
    B.adaptador.cambiarTexto(RUTA, "uno\ndos\ntres\nA\nB\n");
    mundo.fs.ponerArchivo(RUTA, "UNO\ndos\ntres\nA\n");
    const guardadoB = await B.adaptador.guardar(RUTA);
    assert.equal(guardadoB.ok, true);
    assert.equal(guardadoB.fusionada, true);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)),
      "UNO\ndos\ntres\nA\nB\n");
    assert.equal(mundo.revisionesMap.get(RUTA), guardadoB.revision);

    // Registro que falla: el guardado verificado sigue siendo bueno y avisa; se reporta el fallo.
    const errores = [];
    const C = crearVentana(mundo, "C", { alError: (e) => errores.push(e) });
    try {
      await abrirEn(C, RUTA);
      mundo.revisiones.errorGuardar = "sin espacio";
      C.adaptador.cambiarTexto(RUTA, "UNO\ndos\ntres\nA\nB\nC\n");
      const guardadoC = await C.adaptador.guardar(RUTA);
      assert.equal(guardadoC.ok, true);
      assert.equal(guardadoC.estado, "guardado");
      assert.equal(mundo.canalBus.mensajes.length, 3);
      assert.equal(errores.length, 1);
      assert.match(String(errores[0]?.message || errores[0]), /sin espacio/);
      assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)),
        "UNO\ndos\ntres\nA\nB\nC\n");

      // El registro quedó obsoleto tras el guardado de C: D lee por contenido y, al guardar,
      // detecta el cambio externo sin perderlo.
      mundo.revisiones.errorGuardar = null;
      const D = crearVentana(mundo, "D");
      try {
        await abrirEn(D, RUTA);
        const revD = D.adaptador.estado(RUTA).revision;
        assert.match(revD, /^contenido#/);
        mundo.fs.ponerArchivo(RUTA, "EXTERNO\ndos\ntres\nA\nB\nC\n");
        D.adaptador.cambiarTexto(RUTA, "UNO\ndos\ntres\nA\nB\nC\nD\n");
        const guardadoD = await D.adaptador.guardar(RUTA);
        assert.equal(guardadoD.ok, true);
        assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)),
          "EXTERNO\ndos\ntres\nA\nB\nC\nD\n");
      } finally {
        D.adaptador.desconectar();
      }
    } finally {
      mundo.revisiones.errorGuardar = null;
      C.adaptador.desconectar();
    }

    // Falla de lectura del registro: se lee por contenido y se reporta sin impedir la lectura.
    await turno();
    const errores2 = [];
    const E = crearVentana(mundo, "E", { alError: (e) => errores2.push(e) });
    try {
      mundo.revisiones.errorLeer = "bloqueado";
      const leido = await E.adaptador.leerDocumento(RUTA);
      assert.equal(leido.texto, "EXTERNO\ndos\ntres\nA\nB\nC\nD\n");
      assert.match(leido.revision, /^contenido#/);
      assert.equal(errores2.length, 1);
    } finally {
      mundo.revisiones.errorLeer = null;
      E.adaptador.desconectar();
    }
  } finally {
    A.adaptador.desconectar();
    B.adaptador.desconectar();
  }
});

test("autoguardado con debounce y exportación pasan por el adaptador", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A", { debounceMs: 350 });
  try {
    await abrirEn(A, RUTA);
    A.adaptador.cambiarTexto(RUTA, "base\nA\n");
    assert.equal(A.timers.pendientes(), 1);
    assert.equal(A.timers.programaciones.at(-1).ms, 350);
    assert.equal(A.adaptador.exportar().estado, "sucio");
    A.adaptador.moverCursor(RUTA, { seleccion: [2, 4], scroll: [0, 7] });
    await A.timers.avanzar();
    await turno();
    assert.equal(A.timers.pendientes(), 0);
    assert.equal(A.adaptador.estadoAutoguardado(RUTA).estado, "guardado");
    assert.equal(A.adaptador.exportar().ok, true);
    const exportado = A.adaptador.exportar();
    assert.equal(exportado.documentos.length, 1);
    assert.equal(exportado.documentos[0].texto, "base\nA\n");
    assert.deepEqual(exportado.documentos[0].seleccion, [2, 4]);
    assert.deepEqual(exportado.documentos[0].scroll, [0, 7]);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "base\nA\n");
    assert.equal(mundo.escrituras.length, 1);

    // Deshacer/rehacer y cerrar delegan sin romper el estado del almacén.
    assert.equal(A.adaptador.deshacer(RUTA).texto, "base\n");
    assert.equal(A.adaptador.rehacer(RUTA).texto, "base\nA\n");
    assert.equal(A.adaptador.cerrar(RUTA, { forzar: true }).ok, true);
    assert.equal(A.adaptador.estado(RUTA), null);
  } finally {
    A.adaptador.desconectar();
  }
});

test("recibirRemoto público no lee sin documento abierto, ignora contenido falso y propaga errores", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A");
  try {
    assert.throws(() => A.adaptador.recibirRemoto(), TypeError);
    assert.throws(() => A.adaptador.recibirRemoto({ ruta: 3 }), TypeError);
    assert.throws(() => A.adaptador.recibirRemoto({ ruta: "relativa" }), TypeError);
    const sinAbrir = await A.adaptador.recibirRemoto({ ruta: RUTA });
    assert.equal(sinAbrir.aplicado, false);
    assert.equal(sinAbrir.motivo, "no abierto");
    assert.equal(mundo.lecturas.length, 0);
    assert.equal(mundo.locks.length, 0);

    await abrirEn(A, RUTA);
    mundo.fs.ponerArchivo(RUTA, "disco manda\n");
    const aplicado = await A.adaptador.recibirRemoto({
      ruta: RUTA, revision: "falsa", texto: "NO DEBE APLICARSE",
    });
    assert.equal(aplicado.aplicado, true);
    assert.equal(A.adaptador.estado(RUTA).texto, "disco manda\n");
    assert.match(A.adaptador.estado(RUTA).revision, /^contenido#/);

    mundo.archivos.delete(RUTA);
    const sinRemoto = await A.adaptador.recibirRemoto({ ruta: RUTA });
    assert.equal(sinRemoto.aplicado, false);
    assert.equal(sinRemoto.motivo, "sin remoto");

    mundo.fs.errorLectura = "EIO";
    await assert.rejects(() => A.adaptador.recibirRemoto({ ruta: RUTA }), /No se pudo leer/);
  } finally {
    mundo.fs.errorLectura = null;
    A.adaptador.desconectar();
  }
});

test("desconectar cierra el canal, deja de escuchar y no impide guardar en silencio", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "base\n");
  const errores = [];
  const A = crearVentana(mundo, "A", { alError: (e) => errores.push(e) });
  try {
    await abrirEn(A, RUTA);
    const lista = mundo.canalBus.canales.get(nombreCanalProyecto(PROYECTO));
    const canal = [...lista][0];
    A.adaptador.desconectar();
    assert.equal(canal.cerrado, true);
    assert.equal(canal.oyentes.size, 0);
    A.adaptador.cambiarTexto(RUTA, "base\nsin canal\n");
    const guardado = await A.adaptador.guardar(RUTA);
    assert.equal(guardado.ok, true);
    assert.equal(mundo.canalBus.mensajes.length, 0);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "base\nsin canal\n");

    // Un `enviar` que lanza o rechaza no hace fallar un guardado ya verificado.
    const mundo2 = crearMundo();
    mundo2.fs.ponerArchivo(RUTA, "base\n");
    let modo = "lanzar";
    const canalRoto = {
      enviar() {
        if (modo === "lanzar") throw new Error("canal roto");
        return Promise.reject(new Error("promesa rechazada"));
      },
      escuchar() { return () => {}; },
      cerrar() {},
    };
    const B = crearVentana(mundo2, "B", {
      crearCanal: () => canalRoto, alError: (e) => errores.push(e),
    });
    try {
      await abrirEn(B, RUTA);
      B.adaptador.cambiarTexto(RUTA, "base\n1\n");
      const uno = await B.adaptador.guardar(RUTA);
      assert.equal(uno.ok, true);
      assert.equal(errores.length, 1);
      assert.match(String(errores[0]?.message || errores[0]), /canal roto/);

      modo = "rechazar";
      B.adaptador.cambiarTexto(RUTA, "base\n1\n2\n");
      const dos = await B.adaptador.guardar(RUTA);
      assert.equal(dos.ok, true);
      await turno();
      assert.equal(errores.length, 2);
      assert.match(String(errores[1]?.message || errores[1]), /promesa rechazada/);
    } finally {
      B.adaptador.desconectar();
    }
  } finally {
    A.adaptador.desconectar();
  }
});

test("dos ventanas con ediciones concurrentes fusionan o marcan conflicto sin perder datos", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "uno\ndos\ntres\n");
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  try {
    await abrirEn(A, RUTA);
    await abrirEn(B, RUTA);
    // Ediciones simultáneas en líneas distintas: se fusionan al guardar y al recibir el aviso.
    B.adaptador.cambiarTexto(RUTA, "uno\ndos\nTRES-B\n");
    A.adaptador.cambiarTexto(RUTA, "UNO-A\ndos\ntres\n");
    const guardadoA = await A.adaptador.guardar(RUTA);
    assert.equal(guardadoA.ok, true);
    await turno();
    assert.equal(B.adaptador.estado(RUTA).texto, "UNO-A\ndos\nTRES-B\n");
    assert.equal(B.adaptador.estado(RUTA).sucio, true);
    const guardadoB = await B.adaptador.guardar(RUTA);
    assert.equal(guardadoB.ok, true);
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "UNO-A\ndos\nTRES-B\n");
    await turno();
    assert.equal(A.adaptador.estado(RUTA).texto, "UNO-A\ndos\nTRES-B\n");
    assert.equal(A.adaptador.estado(RUTA).sucio, false);

    // Ediciones sobre la misma línea sin aviso previo: conflicto por documento, sin sobrescribir.
    B.adaptador.cambiarTexto(RUTA, "UNO-B\ndos\nTRES-B\n");
    A.adaptador.cambiarTexto(RUTA, "UNO-A2\ndos\nTRES-B\n");
    const guardadoA2 = await A.adaptador.guardar(RUTA);
    assert.equal(guardadoA2.ok, true);
    await turno();
    assert.equal(B.adaptador.estadoAutoguardado(RUTA).estado, "conflicto");
    const choque = await B.adaptador.guardar(RUTA);
    assert.equal(choque.estado, "conflicto");
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "UNO-A2\ndos\nTRES-B\n");
    assert.equal(B.adaptador.exportar().estado, "conflicto");

    // Resolver explícitamente con el remoto actual y guardar el texto elegido.
    const revisionConflicto = guardadoA2.revision;
    assert.equal(typeof revisionConflicto, "string");
    const resuelto = await B.adaptador.resolverConflicto(
      RUTA, "UNO-FINAL\ndos\nTRES-B\n", revisionConflicto);
    assert.equal(resuelto.ok, true);
    await B.timers.avanzar();
    await turno();
    assert.equal(new TextDecoder().decode(mundo.archivos.get(RUTA)), "UNO-FINAL\ndos\nTRES-B\n");
    await turno();
    assert.equal(A.adaptador.estado(RUTA).texto, "UNO-FINAL\ndos\nTRES-B\n");
  } finally {
    A.adaptador.desconectar();
    B.adaptador.desconectar();
  }
});

test("BOM inicial y surrogados sueltos: viaje UTF-8 exacto y fallo sin escribir", async () => {
  const mundo = crearMundo();
  const A = crearVentana(mundo, "A");
  try {
    const conBom = "\uFEFFhola ñ 😀\n";
    mundo.fs.ponerArchivo(RUTA, conBom);
    const leido = await A.adaptador.leerDocumento(RUTA);
    assert.equal(leido.texto, conBom, "el BOM inicial no se pierde al leer");
    assert.equal(leido.texto.charCodeAt(0), 0xfeff);
    A.adaptador.abrir({ ruta: RUTA, texto: leido.texto, revision: leido.revision });
    A.adaptador.cambiarTexto(RUTA, conBom + "más\n");
    const guardado = await A.adaptador.guardar(RUTA);
    assert.equal(guardado.ok, true);
    const bytes = mundo.archivos.get(RUTA);
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const releido = await A.adaptador.leerDocumento(RUTA);
    assert.equal(releido.texto, conBom + "más\n");
    assert.equal(releido.revision, guardado.revision);

    // Un surrogado suelto no se puede representar en UTF-8 sin sustituirlo: falla antes de
    // escribir y no avisa ni registra revisión.
    const escriturasAntes = mundo.escrituras.length;
    const revisionesAntes = mundo.revisiones.guardados.length;
    const avisosAntes = mundo.canalBus.mensajes.length;
    A.adaptador.cambiarTexto(RUTA, "roto\uD800\n");
    const roto = await A.adaptador.guardar(RUTA);
    assert.equal(roto.ok, false);
    assert.equal(roto.estado, "error");
    assert.match(roto.motivo, /surrogado suelto/);
    assert.equal(mundo.escrituras.length, escriturasAntes);
    assert.equal(mundo.revisiones.guardados.length, revisionesAntes);
    assert.equal(mundo.canalBus.mensajes.length, avisosAntes);
    assert.equal(A.adaptador.estado(RUTA).sucio, true);
    assert.equal(A.adaptador.estadoAutoguardado().estado, "error");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.archivos.get(RUTA)),
      conBom + "más\n");
  } finally {
    A.adaptador.desconectar();
  }
});

test("sin Web Locks, el fallback serializa en el mismo ámbito por ruta", async () => {
  const descriptorNavegador = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    Object.defineProperty(globalThis, "navigator", {
      value: {}, configurable: true, writable: true,
    });
    const mundo = crearMundo();
    mundo.fs.ponerArchivo(RUTA, "base\n");
    let baseA = 0, baseB = 0;
    const timersA = crearTemporizadores();
    const timersB = crearTemporizadores();
    const opciones = (ventanaId, timers, generar) => ({
      proyectoId: PROYECTO, ventanaId,
      fs: mundo.fs, revisiones: mundo.revisiones,
      crearCanal: () => null,
      programar: timers.programar, cancelar: timers.cancelar, debounceMs: 0,
      generarRevision: generar,
    });
    const A = crearAdaptadorDocumentos(opciones("A", timersA, () => "a" + (++baseA)));
    const B = crearAdaptadorDocumentos(opciones("B", timersB, () => "b" + (++baseB)));
    try {
      let soltar;
      const bloqueo = new Promise((resuelve) => { soltar = resuelve; });
      let avisarPrimera;
      const primeraActiva = new Promise((resuelve) => { avisarPrimera = resuelve; });
      let activas = 0, maxActivas = 0;
      mundo.fs.alLeer = async (ruta) => {
        if (ruta !== RUTA) return undefined;
        activas += 1;
        maxActivas = Math.max(maxActivas, activas);
        if (activas === 1) {
          avisarPrimera();
          await bloqueo;
        }
        activas -= 1;
        return undefined;
      };
      const leidoA = A.leerDocumento(RUTA);
      await primeraActiva;
      const leidoB = B.leerDocumento(RUTA);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(maxActivas, 1,
        "sin navigator.locks, dos adaptadores del mismo ámbito no leen a la vez la misma ruta");
      soltar();
      const [deA, deB] = await Promise.all([leidoA, leidoB]);
      assert.equal(deA.texto, "base\n");
      assert.equal(deB.texto, "base\n");
      assert.equal(maxActivas, 1);
      mundo.fs.alLeer = null;

      // También se serializan las escrituras concurrentes de ambos adaptadores: una gana y la
      // otra detecta el conflicto sin pisar la ganadora.
      A.abrir({ ruta: RUTA, texto: deA.texto, revision: deA.revision });
      B.abrir({ ruta: RUTA, texto: deB.texto, revision: deB.revision });
      A.cambiarTexto(RUTA, "A\nbase\n");
      B.cambiarTexto(RUTA, "base\nB\n");
      const resultados = await Promise.all([A.guardar(RUTA), B.guardar(RUTA)]);
      assert.equal(resultados.filter((r) => r.ok).length, 1);
      const perdedor = resultados.find((r) => !r.ok);
      assert.equal(perdedor.estado, "conflicto");
      const textoFinal = new TextDecoder().decode(mundo.archivos.get(RUTA));
      assert.ok(textoFinal === "A\nbase\n" || textoFinal === "base\nB\n");
      assert.equal(mundo.escrituras.length, 1, "solo escribió la ventana ganadora");
    } finally {
      A.desconectar();
      B.desconectar();
    }
  } finally {
    if (descriptorNavegador) {
      Object.defineProperty(globalThis, "navigator", descriptorNavegador);
    } else {
      delete globalThis.navigator;
    }
  }
});

test("nombres de canal y candado se namespacian por proyecto", async () => {
  const mundo = crearMundo();
  mundo.fs.ponerArchivo(RUTA, "x\n");
  const A = crearVentana(mundo, "A", { proyectoId: "proyecto-a" });
  const B = crearVentana(mundo, "B", { proyectoId: "proyecto-b" });
  try {
    await abrirEn(A, RUTA);
    await abrirEn(B, RUTA);
    assert.ok(mundo.locks.includes(nombreBloqueoDocumento("proyecto-a", RUTA)));
    assert.ok(mundo.locks.includes(nombreBloqueoDocumento("proyecto-b", RUTA)));
    assert.notEqual(
      nombreBloqueoDocumento("proyecto-a", RUTA),
      nombreBloqueoDocumento("proyecto-b", RUTA),
    );
    A.adaptador.cambiarTexto(RUTA, "a\n");
    await A.adaptador.guardar(RUTA);
    assert.equal(mundo.canalBus.mensajes.at(-1).nombre, nombreCanalProyecto("proyecto-a"));
    await turno();
    assert.equal(B.adaptador.estado(RUTA).texto, "x\n");
    assert.equal(mundo.violacionMismoNombre, false);
  } finally {
    A.adaptador.desconectar();
    B.adaptador.desconectar();
  }
});

test("descartar borrador relee antes de mutar, conserva orden y rechaza edición concurrente", async()=>{
  const mundo=crearMundo(),rutas=[RUTA,RUTA_B,"/proyecto/C.java"];
  for(const r of rutas)mundo.fs.ponerArchivo(r,"base "+r+"\n");
  const A=crearVentana(mundo,"A");
  try{
    for(const r of rutas)await abrirEn(A,r);
    const a=A.adaptador;
    a.cambiarTexto(RUTA,"otro borrador intacto");
    a.activar(RUTA_B);
    a.cambiarTexto(RUTA_B,"borrador local");
    const previo=a.estado(RUTA_B),otro=a.estado(RUTA),orden=a.pestanas();
    mundo.fs.errorLectura="EIO";
    assert.match((await a.descartarBorrador(RUTA_B)).motivo,/no se descartó/);
    assert.deepEqual(a.estado(RUTA_B),previo);assert.deepEqual(a.pestanas(),orden);
    mundo.fs.errorLectura=null;
    mundo.archivos.delete(RUTA_B);
    assert.match((await a.descartarBorrador(RUTA_B)).motivo,/no existe/i);
    assert.deepEqual(a.estado(RUTA_B),previo);
    mundo.fs.ponerArchivo(RUTA_B,"guardado nuevo");
    let liberar,iniciar;
    const listo=new Promise(r=>iniciar=r),espera=new Promise(r=>liberar=r);
    mundo.fs.alLeer=async r=>{if(r===RUTA_B){iniciar();await espera;}};
    const descarte=a.descartarBorrador(RUTA_B);
    await listo;
    a.cambiarTexto(RUTA_B,"edición concurrente");
    a.deshacer(RUTA_B); // ABA de texto: el historial sí cambió.
    liberar();mundo.fs.alLeer=null;
    assert.match((await descarte).motivo,/cambió/);
    assert.equal(a.estado(RUTA_B).texto,previo.texto);
    assert.equal(a.estado(RUTA_B).puedeRehacer,true);
    // La intención nueva adopta solamente la versión que acaba de leerse.
    const resultado=await a.descartarBorrador(RUTA_B);
    assert.equal(resultado.ok,true);assert.equal(a.estado(RUTA_B).texto,"guardado nuevo");
    assert.equal(a.estado(RUTA_B).sucio,false);
    assert.equal(a.estado(RUTA_B).puedeDeshacer,false);assert.equal(a.estado(RUTA_B).puedeRehacer,false);
    assert.equal(a.activa(),RUTA_B);assert.deepEqual(a.pestanas(),orden);
    assert.deepEqual(a.estado(RUTA),otro);assert.equal(mundo.fs.escrituras.length,0);
  }finally{A.adaptador.desconectar();}
});

test("fallo de lectura conserva conflicto al descartar; reintento usa remoto fresco",async()=>{
  const mundo=crearMundo();mundo.fs.ponerArchivo(RUTA,"base\n");mundo.fs.ponerArchivo(RUTA_B,"otro\n");
  const A=crearVentana(mundo,"A");
  try{
    await abrirEn(A,RUTA);await abrirEn(A,RUTA_B);const a=A.adaptador;
    a.cambiarTexto(RUTA,"local\n");a.cambiarTexto(RUTA_B,"otro borrador\n");
    mundo.fs.ponerArchivo(RUTA,"remoto\n");await a.recibirRemoto({ruta:RUTA});
    assert.equal(a.estadoAutoguardado(RUTA).estado,"conflicto");
    const previo=a.estado(RUTA),otro=a.estado(RUTA_B),orden=a.pestanas();
    mundo.fs.errorLectura="EIO";
    assert.equal((await a.descartarBorrador(RUTA)).ok,false);
    assert.deepEqual(a.estado(RUTA),previo);
    assert.equal(a.estadoAutoguardado(RUTA).estado,"conflicto");
    mundo.fs.errorLectura=null;mundo.fs.ponerArchivo(RUTA,"remoto posterior\n");
    assert.equal((await a.descartarBorrador(RUTA)).ok,true);
    assert.equal(a.estado(RUTA).texto,"remoto posterior\n");
    assert.equal(a.estadoAutoguardado(RUTA).estado,"inactivo");
    assert.deepEqual(a.estado(RUTA_B),otro);assert.deepEqual(a.pestanas(),orden);
    assert.equal(mundo.fs.escrituras.length,0);
  }finally{A.adaptador.desconectar();}
});
