import test from "node:test";
import assert from "node:assert/strict";
import { crearDocumentosEditor } from "./documentos-editor.mjs";
import {
  nombreBloqueoDocumento, nombreCanalProyecto,
} from "./documentos-proyecto.mjs";

const PROYECTO = "proyecto-uuid-1";
const PROYECTO_OTRO = "proyecto-uuid-2";
const RUTA = "/proyecto/nota.txt";
const RUTA_B = "/proyecto/otra.txt";
const enc = new TextEncoder();

function turno() {
  return new Promise((resuelve) => setTimeout(resuelve, 0));
}

async function esperarHasta(condicion, mensaje, timeoutMs = 1500) {
  const limite = Date.now() + timeoutMs;
  while (!(await condicion())) {
    if (Date.now() > limite) throw new Error("no se cumplió a tiempo: " + (mensaje || "condición"));
    await turno();
  }
}

function crearTemporizadores() {
  let siguiente = 0;
  const tareas = new Map();
  return {
    programar(fn, ms) {
      const id = ++siguiente;
      tareas.set(id, { fn, ms });
      return id;
    },
    cancelar(id) { tareas.delete(id); },
    pendientes() { return tareas.size; },
    async avanzar() {
      const actuales = [...tareas.values()];
      tareas.clear();
      for (const tarea of actuales) await tarea.fn();
    },
  };
}

function crearCanalBus() {
  const canales = new Map();
  const nombresAbiertos = [];
  const mensajes = [];
  const registro = {
    nombresAbiertos,
    mensajes,
    abrir(nombre) {
      if (!nombresAbiertos.includes(nombre)) nombresAbiertos.push(nombre);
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
    empujar(nombre, mensaje) {
      for (const canal of [...(canales.get(nombre) || [])]) {
        if (canal.cerrado) continue;
        for (const fn of [...canal.oyentes]) fn({ ...mensaje });
      }
    },
  };
  return registro;
}

function crearMundo() {
  const archivos = new Map();
  const revisionesMap = new Map();
  const canales = crearCanalBus();
  const colas = new Map();
  const bloqueosNombres = [];
  const escrituras = [];
  const fs = {
    intentosEscritura: 0,
    fallarEscritura: null,
    alLeer: null,
    alEscribir: null,
    async refrescar(ruta) { return { tipo: "refrescado", ruta }; },
    async leer(ruta) {
      if (fs.alLeer) await fs.alLeer(ruta);
      const bytes = archivos.get(ruta);
      return { tipo: "contenido", bytes: bytes ? new Uint8Array(bytes) : null };
    },
    async escribir(ruta, bytes) {
      if (fs.alEscribir) await fs.alEscribir(ruta);
      fs.intentosEscritura += 1;
      escrituras.push(ruta);
      if (fs.fallarEscritura === ruta || fs.fallarEscritura === "*") {
        return { tipo: "error", error: "EIO" };
      }
      archivos.set(ruta, new Uint8Array(bytes));
      return { tipo: "montado" };
    },
  };
  const revisiones = {
    async leer(ruta) { return revisionesMap.has(ruta) ? revisionesMap.get(ruta) : null; },
    async guardar(ruta, revision) { revisionesMap.set(ruta, revision); },
  };
  const bloqueos = {
    pedir(nombre, tarea) {
      bloqueosNombres.push(nombre);
      const previa = colas.get(nombre) || Promise.resolve();
      const ejecucion = previa.then(() => tarea());
      const cola = ejecucion.catch(() => {});
      colas.set(nombre, cola);
      cola.finally(() => { if (colas.get(nombre) === cola) colas.delete(nombre); });
      return ejecucion;
    },
  };
  function ponerBytes(ruta, bytes) {
    archivos.set(ruta, Uint8Array.from(bytes));
  }
  function ponerArchivo(ruta, texto) {
    ponerBytes(ruta, enc.encode(texto));
  }
  function bytes(ruta) {
    const b = archivos.get(ruta);
    return b ? new Uint8Array(b) : null;
  }
  function borrarArchivo(ruta) { archivos.delete(ruta); }
  return {
    fs, revisiones, bloqueos, canales, archivos, revisionesMap,
    bloqueosNombres, escrituras, ponerBytes, ponerArchivo, bytes, borrarArchivo,
  };
}

function crearVentana(mundo, ventanaId, extra = {}) {
  const timers = crearTemporizadores();
  const cambios = [];
  const editor = crearDocumentosEditor({
    proyectoId: PROYECTO,
    ventanaId,
    fs: mundo.fs,
    revisiones: mundo.revisiones,
    bloqueos: mundo.bloqueos,
    crearCanal: (nombre) => mundo.canales.abrir(nombre),
    programar: timers.programar,
    cancelar: timers.cancelar,
    alCambiar: (foto, evento) => cambios.push({ foto, evento }),
    ...extra,
  });
  return { editor, timers, cambios };
}

test("abrirRuta conserva BOM exacto, autoguardado con debounce y avisos de estado", async () => {
  const mundo = crearMundo();
  const bytesBom = [0xEF, 0xBB, 0xBF, ...enc.encode("hola\n")];
  mundo.ponerBytes(RUTA, bytesBom);
  // La ruta legacy `new TextDecoder().decode` pierde el BOM; la fachada debe conservarlo.
  assert.equal(new TextDecoder().decode(mundo.bytes(RUTA)), "hola\n");
  const A = crearVentana(mundo, "A");
  try {
    const abierto = await A.editor.abrirRuta(RUTA);
    assert.equal(abierto.texto, "\uFEFFhola\n");
    assert.equal(abierto.sucio, false);
    assert.match(abierto.revision, /^contenido#/);
    assert.equal(A.editor.estadoAutoguardado(RUTA).estado, "inactivo");

    const antes = A.cambios.length;
    A.editor.cambiarTexto(RUTA, "\uFEFFhola mundo\n");
    assert.equal(mundo.escrituras.length, 0, "editar no escribe antes del debounce");
    assert.equal(mundo.fs.intentosEscritura, 0);
    assert.equal(A.editor.estadoAutoguardado(RUTA).estado, "pendiente");
    assert.equal(A.timers.pendientes(), 1);
    assert.ok(A.cambios.length > antes);
    assert.equal(A.cambios.at(-1).foto.documentos[0].sucio, true);
    assert.equal(A.cambios.at(-1).evento.motivo, "cambiarTexto");

    const guardado = await A.editor.guardar(RUTA);
    assert.equal(guardado.ok, true);
    assert.equal(mundo.escrituras.length, 1);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode("\uFEFFhola mundo\n")]);
    assert.equal(mundo.bytes(RUTA)[0], 0xEF);
    assert.equal(A.editor.estadoAutoguardado(RUTA).estado, "guardado");
    assert.equal(A.timers.pendientes(), 0);

    A.editor.cambiarTexto(RUTA, "\uFEFFotra\n");
    assert.equal(mundo.escrituras.length, 1);
    await A.timers.avanzar();
    await turno();
    await turno();
    assert.equal(mundo.escrituras.length, 2);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode("\uFEFFotra\n")]);
    assert.equal(A.editor.estado(RUTA).sucio, false);
    assert.equal(A.editor.estadoAutoguardado(RUTA).estado, "guardado");
    assert.ok(A.cambios.some((c) => c.evento.motivo === "autoguardado"));
    const foto = A.editor.foto();
    assert.equal(foto.pestanas.length, 1);
    assert.equal(foto.activa, RUTA);
    assert.equal(foto.conflictos.length, 0);
  } finally {
    A.editor.desconectar();
  }
});

test("aislamiento por proyecto: canal y candado namespaced; el mismo proyecto sí se avisa", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  const C = crearVentana(mundo, "C", { proyectoId: PROYECTO_OTRO });
  try {
    await A.editor.abrirRuta(RUTA);
    await B.editor.abrirRuta(RUTA);
    await C.editor.abrirRuta(RUTA);
    A.editor.cambiarTexto(RUTA, "A\n");
    const guardado = await A.editor.guardar(RUTA);
    assert.equal(guardado.ok, true);
    await esperarHasta(() => B.editor.estado(RUTA).texto === "A\n", "B recibió el remoto");
    assert.equal(B.editor.estado(RUTA).texto, "A\n");
    assert.ok(B.cambios.some((c) => c.evento.motivo === "remoto"));
    await turno();
    await turno();
    assert.equal(C.editor.estado(RUTA).texto, "base\n", "otro proyecto no recibe el aviso");

    const nombreA = nombreBloqueoDocumento(PROYECTO, RUTA);
    const nombreC = nombreBloqueoDocumento(PROYECTO_OTRO, RUTA);
    assert.notEqual(nombreA, nombreC);
    assert.ok(mundo.bloqueosNombres.includes(nombreA));
    assert.ok(mundo.bloqueosNombres.includes(nombreC));
    assert.ok(mundo.canales.nombresAbiertos.includes(nombreCanalProyecto(PROYECTO)));
    assert.ok(mundo.canales.nombresAbiertos.includes(nombreCanalProyecto(PROYECTO_OTRO)));
    assert.equal(mundo.canales.mensajes.some((m) =>
      m.nombre === nombreCanalProyecto(PROYECTO) &&
      m.mensaje.proyectoId === PROYECTO && m.mensaje.ruta === RUTA), true);
  } finally {
    A.editor.desconectar();
    B.editor.desconectar();
    C.editor.desconectar();
  }
});

test("dos ventanas: conflicto bajo candado, puerta bloqueada y resolución con revisión mostrada", async () => {
  const mundo = crearMundo();
  const bom = [0xEF, 0xBB, 0xBF];
  const T0 = "\uFEFFuno\ndos\n";
  const T_A1 = "\uFEFFA1\ndos\n";
  const T_A2 = "\uFEFFA2\ndos\n";
  const T_A3 = "\uFEFFA3\ndos\n";
  const T_B1 = "\uFEFFB1\ndos\n";
  const T_FINAL = "\uFEFFFINAL\ndos\n";
  mundo.ponerBytes(RUTA, [...bom, ...enc.encode("uno\ndos\n")]);
  mundo.ponerArchivo(RUTA_B, "otra\n");
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  try {
    assert.equal((await A.editor.abrirRuta(RUTA)).texto, T0);
    assert.equal((await B.editor.abrirRuta(RUTA)).texto, T0);

    A.editor.cambiarTexto(RUTA, T_A1);
    assert.equal((await A.editor.guardar(RUTA)).ok, true);
    await esperarHasta(() => B.editor.estado(RUTA).texto === T_A1, "B adopta A1 limpio");
    assert.equal(B.editor.estadoAutoguardado(RUTA).estado, "inactivo");

    // B y A editan la misma línea; A guarda primero y B queda en conflicto al recibir el remoto.
    B.editor.cambiarTexto(RUTA, T_B1);
    A.editor.cambiarTexto(RUTA, T_A2);
    assert.equal((await A.editor.guardar(RUTA)).ok, true);
    await esperarHasta(() => B.editor.estadoAutoguardado(RUTA).estado === "conflicto",
      "B queda en conflicto");
    assert.equal(mundo.escrituras.length, 2);
    assert.equal(B.editor.estado(RUTA).texto, T_B1, "el buffer local no se pisa");
    assert.equal(mundo.bytes(RUTA)[0], 0xEF);

    const rechazo = await B.editor.guardar(RUTA);
    assert.equal(rechazo.ok, false);
    assert.equal(rechazo.estado, "conflicto");
    assert.equal(mundo.escrituras.length, 2, "no escribe con conflicto");
    assert.equal(B.editor.exportar().estado, "conflicto");
    const puertaCerrada = await B.editor.puerta();
    assert.equal(puertaCerrada.ok, false);
    assert.equal(puertaCerrada.estado, "conflicto");
    assert.equal(mundo.escrituras.length, 2);
    const cierreConflictivo = await B.editor.cerrarTodo({ vaciar: true });
    assert.equal(cierreConflictivo.ok, false);
    assert.equal(cierreConflictivo.estado, "conflicto");
    assert.equal(cierreConflictivo.cerrado, false);
    assert.notEqual(B.editor.estado(RUTA), null, "un cierre con vaciado fallido no cierra");

    // Guardar otro documento no limpia el conflicto de RUTA.
    await B.editor.abrirRuta(RUTA_B);
    B.editor.cambiarTexto(RUTA_B, "otra cambiada\n");
    assert.equal((await B.editor.guardar(RUTA_B)).ok, true);
    assert.equal(B.editor.estadoAutoguardado(RUTA).estado, "conflicto");
    assert.equal((await B.editor.puerta()).ok, false);
    assert.equal(mundo.escrituras.length, 3);

    const infoVieja = await B.editor.conflicto(RUTA);
    assert.equal(infoVieja.local, T_B1);
    assert.equal(infoVieja.remoto.texto, T_A2);
    assert.equal(infoVieja.remoto.revision, A.editor.estado(RUTA).revision);

    // El remoto avanza antes de que B resuelva: la decisión con la revisión vieja se rechaza.
    A.editor.cambiarTexto(RUTA, T_A3);
    assert.equal((await A.editor.guardar(RUTA)).ok, true);
    await esperarHasta(async () => {
      const actual = await B.editor.conflicto(RUTA);
      return actual?.remoto?.texto === T_A3 &&
        actual.remoto.revision === A.editor.estado(RUTA).revision;
    }, "conflicto expone el remoto fresco");
    const obsoleta = await B.editor.resolverConflicto(RUTA, T_FINAL, infoVieja.remoto.revision);
    assert.equal(obsoleta.ok, false);
    assert.equal(obsoleta.estado, "conflicto");
    assert.equal(obsoleta.remoto.texto, T_A3);
    assert.equal(mundo.escrituras.length, 4);
    assert.equal(B.editor.estado(RUTA).texto, T_B1, "la decisión obsoleta no cambia el buffer");
    assert.equal(B.editor.estadoAutoguardado(RUTA).estado, "conflicto");

    const infoFresca = await B.editor.conflicto(RUTA);
    assert.equal(infoFresca.remoto.texto, T_A3);
    const resuelto = await B.editor.resolverConflicto(RUTA, T_FINAL, infoFresca.remoto.revision);
    assert.equal(resuelto.ok, true);
    assert.equal(resuelto.estado, "pendiente");
    assert.equal(B.timers.pendientes(), 1);
    assert.equal(mundo.escrituras.length, 4);
    await B.timers.avanzar();
    await turno();
    await turno();
    assert.equal(mundo.escrituras.length, 5);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode(T_FINAL)]);
    assert.equal(mundo.bytes(RUTA)[0], 0xEF);
    assert.equal(B.editor.estado(RUTA).texto, T_FINAL);
    assert.equal(B.editor.estadoAutoguardado(RUTA).estado, "guardado");
    assert.equal((await B.editor.puerta()).ok, true);
    assert.equal(B.editor.exportar().ok, true);
    assert.equal(A.editor.exportar().ok, true);
    await esperarHasta(() => A.editor.estado(RUTA).texto === T_FINAL, "A recibe la resolución");
  } finally {
    A.editor.desconectar();
    B.editor.desconectar();
  }
});

test("puerta guarda lo sucio y bloquea error de escritura, surrogado suelto y cursor/undo", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A");
  try {
    await A.editor.abrirRuta(RUTA);
    A.editor.cambiarTexto(RUTA, "cambio\n");
    assert.equal(mundo.escrituras.length, 0);
    const puertaSucia = await A.editor.puerta();
    assert.equal(puertaSucia.ok, true, "lo sucio se guarda, no se rechaza");
    assert.equal(mundo.escrituras.length, 1);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "cambio\n");
    assert.equal(A.editor.estadoAutoguardado(RUTA).estado, "guardado");
    assert.equal(A.timers.pendientes(), 0);

    // deshacer/rehacer y cursor/scroll se reflejan en el estado del almacén.
    A.editor.cambiarTexto(RUTA, "cambio2\n");
    const deshecho = A.editor.deshacer(RUTA);
    assert.equal(deshecho.cambiado, true);
    assert.equal(A.editor.estado(RUTA).texto, "cambio\n");
    const rehecho = A.editor.rehacer(RUTA);
    assert.equal(rehecho.cambiado, true);
    assert.equal(A.editor.estado(RUTA).texto, "cambio2\n");
    A.editor.moverCursor(RUTA, { seleccion: [1, 3], scroll: [2, 4] });
    assert.deepEqual(A.editor.estado(RUTA).seleccion, [1, 3]);
    assert.deepEqual(A.editor.estado(RUTA).scroll, [2, 4]);

    // Error de escritura: la puerta falla cerrada y no se da por guardado.
    mundo.fs.fallarEscritura = RUTA;
    A.editor.cambiarTexto(RUTA, "fallo\n");
    const fallido = await A.editor.guardar(RUTA);
    assert.equal(fallido.ok, false);
    assert.equal(fallido.estado, "error");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "cambio\n");
    const puertaError = await A.editor.puerta();
    assert.equal(puertaError.ok, false);
    assert.equal(puertaError.estado, "error");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "cambio\n");

    // Un surrogado suelto no puede sustituirse en silencio: falla antes de escribir.
    mundo.fs.fallarEscritura = null;
    A.editor.cambiarTexto(RUTA, "x\uD800\n");
    const intentosAntes = mundo.fs.intentosEscritura;
    const suelto = await A.editor.guardar(RUTA);
    assert.equal(suelto.ok, false);
    assert.equal(suelto.estado, "error");
    assert.equal(mundo.fs.intentosEscritura, intentosAntes, "no toca el disco");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "cambio\n");

    // Vuelve a un texto válido y la puerta vuelve a dejar pasar guardándolo.
    A.editor.cambiarTexto(RUTA, "recuperado\n");
    const recuperada = await A.editor.puerta();
    assert.equal(recuperada.ok, true);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "recuperado\n");
  } finally {
    A.editor.desconectar();
  }
});

test("puerta bloquea cierre forzado durante el vaciado (estado cerrado no es éxito)", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A");
  try {
    await A.editor.abrirRuta(RUTA);
    A.editor.cambiarTexto(RUTA, "editado\n");
    let soltar;
    const pausa = new Promise((resuelve) => { soltar = resuelve; });
    let avisar;
    const entrando = new Promise((resuelve) => { avisar = resuelve; });
    let primero = true;
    mundo.fs.alLeer = async (ruta) => {
      if (ruta === RUTA && primero) {
        primero = false;
        avisar();
        await pausa;
      }
    };
    const puertaPromesa = A.editor.puerta();
    await entrando;
    const cerrado = A.editor.cerrar(RUTA, { forzar: true });
    assert.equal(cerrado.ok, true);
    soltar();
    mundo.fs.alLeer = null;
    const resultado = await puertaPromesa;
    assert.equal(resultado.ok, false, "un resultado interno cerrado debe bloquear la puerta");
    assert.equal(resultado.estado, "cerrado");
    assert.equal(resultado.resultados.some((r) => r.ok === false && r.estado === "cerrado"), true);
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(mundo.fs.intentosEscritura, 0);
  } finally {
    A.editor.desconectar();
  }
});

test("cerrarTodo cancela temporizadores, espera escrituras en vuelo y puede vaciar antes de cerrar", async () => {
  // Sin vaciar: se cancela el autosave pendiente y no queda ninguna escritura tras el cierre.
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "base\n");
  const A = crearVentana(mundo, "A");
  try {
    await A.editor.abrirRuta(RUTA);
    A.editor.cambiarTexto(RUTA, "pendiente\n");
    assert.equal(A.timers.pendientes(), 1);
    assert.equal(await A.editor.cerrarTodo({ otro: true }).catch((e) => e.message), "Opción desconocida: otro.");
    const cerrado = await A.editor.cerrarTodo();
    assert.equal(cerrado.ok, true);
    assert.equal(cerrado.cerrado, true);
    assert.equal(A.editor.pestanas().length, 0);
    assert.equal((await A.editor.cerrarTodo()).ok, true, "cerrarTodo es idempotente");
    assert.equal(A.timers.pendientes(), 0);
    await A.timers.avanzar();
    await turno();
    await turno();
    assert.equal(mundo.escrituras.length, 0, "no escribe tras el cierre confirmado");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "base\n");
  } finally {
    A.editor.desconectar();
  }

  // Con vaciar:true: guarda antes de cerrar y después no queda temporizador que vuelva a escribir.
  const mundo2 = crearMundo();
  mundo2.ponerArchivo(RUTA, "base\n");
  const B = crearVentana(mundo2, "B");
  try {
    await B.editor.abrirRuta(RUTA);
    B.editor.cambiarTexto(RUTA, "guardar al cerrar\n");
    assert.equal(B.timers.pendientes(), 1);
    const cerrado = await B.editor.cerrarTodo({ vaciar: true });
    assert.equal(cerrado.ok, true);
    assert.equal(cerrado.cerrado, true);
    assert.equal(mundo2.escrituras.length, 1);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo2.bytes(RUTA)), "guardar al cerrar\n");
    assert.equal(B.timers.pendientes(), 0);
    await B.timers.avanzar();
    await turno();
    await turno();
    assert.equal(mundo2.escrituras.length, 1);
    assert.equal(B.editor.pestanas().length, 0);
  } finally {
    B.editor.desconectar();
  }

  // Con una escritura en vuelo: el cierre espera a que termine y no deja escrituras posteriores.
  const mundo3 = crearMundo();
  mundo3.ponerArchivo(RUTA, "base\n");
  const C = crearVentana(mundo3, "C");
  try {
    await C.editor.abrirRuta(RUTA);
    C.editor.cambiarTexto(RUTA, "en vuelo\n");
    let soltar;
    const pausa = new Promise((resuelve) => { soltar = resuelve; });
    let avisar;
    const entrando = new Promise((resuelve) => { avisar = resuelve; });
    let pausado = false;
    mundo3.fs.alEscribir = async (ruta) => {
      if (ruta === RUTA && !pausado) {
        pausado = true;
        avisar();
        await pausa;
      }
    };
    const guardado = C.editor.guardar(RUTA);
    await entrando;
    let confirmado = false;
    const cierre = C.editor.cerrarTodo().then((resultado) => {
      confirmado = true;
      return resultado;
    });
    await turno();
    await turno();
    assert.equal(confirmado, false, "el cierre espera la escritura en vuelo");
    soltar();
    mundo3.fs.alEscribir = null;
    assert.equal((await guardado).ok, true);
    const resultadoCierre = await cierre;
    assert.equal(resultadoCierre.ok, true);
    assert.equal(mundo3.escrituras.length, 1);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo3.bytes(RUTA)), "en vuelo\n");
    await turno();
    await turno();
    assert.equal(mundo3.escrituras.length, 1, "no hay escritura posterior al cierre confirmado");
    assert.equal(C.editor.pestanas().length, 0);
  } finally {
    C.editor.desconectar();
  }
});

test("cerrarTodo no confirma si el cierre falla y deja inerte el temporizador crudo", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "base\n");
  const crudos = new Map();
  const errores = [];
  let secuencia = 0;
  const programar = (fn) => {
    const id = ++secuencia;
    crudos.set(id, fn);
    return id;
  };
  const cancelar = () => { throw new Error("cancelar roto"); };
  const A = crearDocumentosEditor({
    proyectoId: PROYECTO,
    ventanaId: "A",
    fs: mundo.fs,
    revisiones: mundo.revisiones,
    bloqueos: mundo.bloqueos,
    crearCanal: (nombre) => mundo.canales.abrir(nombre),
    programar,
    cancelar,
    debounceMs: 5,
    alError: (e) => errores.push(String((e && e.message) || e)),
  });
  try {
    await A.abrirRuta(RUTA);
    A.cambiarTexto(RUTA, "editado\n");
    assert.equal(crudos.size, 1);
    const resultado = await A.cerrarTodo();
    assert.equal(resultado.ok, false, "no puede devolver ok:true si el cierre falló");
    assert.equal(resultado.estado, "cierre");
    assert.equal(resultado.cerrado, false);
    assert.deepEqual([...resultado.documentos], [RUTA]);
    assert.equal(A.pestanas().length, 1);
    assert.ok(errores.length > 0);
    // El temporizador crudo del llamador sigue vivo, pero su control cancelado no ejecuta fn.
    for (const fn of crudos.values()) await fn();
    await turno();
    await turno();
    assert.equal(mundo.escrituras.length, 0);
    assert.equal(mundo.fs.intentosEscritura, 0);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "base\n");
  } finally {
    A.desconectar();
  }
});

test("creación explícita, cierre con sucio, validaciones y desconexión", async () => {
  const mundo = crearMundo();
  const A = crearVentana(mundo, "A");
  const B = crearVentana(mundo, "B");
  try {
    assert.equal(await A.editor.abrirRuta(RUTA), null);
    const creado = await A.editor.abrirRuta(RUTA, { crear: true });
    assert.equal(creado.texto, "");
    assert.equal(creado.sucio, false);
    A.editor.cambiarTexto(RUTA, "nuevo\n");
    const cerradoSucio = A.editor.cerrar(RUTA);
    assert.equal(cerradoSucio.ok, false);
    assert.equal(cerradoSucio.motivo, "cambios sin guardar");
    assert.equal((await A.editor.puerta()).ok, true);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "nuevo\n");
    assert.equal((await A.editor.abrirRuta(RUTA)).texto, "nuevo\n");

    // Borrado tras crear: sin nueva autorización no se recrea.
    mundo.borrarArchivo(RUTA);
    A.editor.cambiarTexto(RUTA, "otra vez\n");
    const trasBorrar = await A.editor.guardar(RUTA);
    assert.equal(trasBorrar.ok, false);
    assert.equal(trasBorrar.estado, "error");
    assert.equal(mundo.bytes(RUTA), null);
    assert.equal(A.editor.exportar().ok, false);

    assert.throws(() => crearDocumentosEditor({
      proyectoId: PROYECTO, ventanaId: "X", fs: mundo.fs, revisiones: mundo.revisiones,
      opcionDesconocida: true,
    }), /Opción desconocida/);
    await assert.rejects(() => A.editor.abrirRuta("/proyecto/x", { otro: true }), /Opción desconocida/);
    assert.throws(() => A.editor.cambiarTexto(RUTA, 123), TypeError);

    // Desconectar corta el canal: B guardando ya no avisa a A.
    mundo.ponerArchivo(RUTA_B, "b\n");
    await A.editor.abrirRuta(RUTA_B);
    await B.editor.abrirRuta(RUTA_B);
    const avisosA = A.cambios.length;
    A.editor.desconectar();
    B.editor.cambiarTexto(RUTA_B, "b2\n");
    assert.equal((await B.editor.guardar(RUTA_B)).ok, true);
    await turno();
    await turno();
    assert.equal(A.cambios.length, avisosA);
  } finally {
    A.editor.desconectar();
    B.editor.desconectar();
  }
});
