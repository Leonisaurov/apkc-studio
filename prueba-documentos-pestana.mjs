import test from "node:test";
import assert from "node:assert/strict";
import { crearPuenteDocumentos } from "./documentos-pestana.mjs";
import { crearDocumentosEditor } from "./documentos-editor.mjs";
import { nombreCanalProyecto } from "./documentos-proyecto.mjs";

const PROYECTO = "proyecto-uuid-1";
const RUTA = "/proyecto/res/a.txt";
const RUTA_B = "/proyecto/res/sub/b.txt";
const RUTA_C = "/proyecto/otro/c.txt";
const enc = new TextEncoder();

function turno() {
  return new Promise((resuelve) => setTimeout(resuelve, 0));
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

function crearMundo() {
  const archivos = new Map();
  const revisionesMap = new Map();
  const fs = {
    escrituras: 0,
    intentosEscritura: 0,
    lecturasActivas: 0,
    maxLecturasSimultaneas: 0,
    alLeer: null,
    alEscribir: null,
    async refrescar(ruta) { return { tipo: "refrescado", ruta }; },
    async leer(ruta) {
      fs.lecturasActivas += 1;
      fs.maxLecturasSimultaneas = Math.max(fs.maxLecturasSimultaneas, fs.lecturasActivas);
      try {
        if (fs.alLeer) await fs.alLeer(ruta);
        const bytes = archivos.get(ruta);
        return { tipo: "contenido", bytes: bytes ? new Uint8Array(bytes) : null };
      } finally {
        fs.lecturasActivas -= 1;
      }
    },
    async escribir(ruta, bytes) {
      if (fs.alEscribir) await fs.alEscribir(ruta);
      fs.intentosEscritura += 1;
      fs.escrituras += 1;
      archivos.set(ruta, new Uint8Array(bytes));
      return { tipo: "montado" };
    },
  };
  const revisiones = {
    async leer(ruta) { return revisionesMap.has(ruta) ? revisionesMap.get(ruta) : null; },
    async guardar(ruta, revision) { revisionesMap.set(ruta, revision); },
  };
  function ponerBytes(ruta, bytes) { archivos.set(ruta, Uint8Array.from(bytes)); }
  function ponerArchivo(ruta, texto) { ponerBytes(ruta, enc.encode(texto)); }
  function bytes(ruta) {
    const b = archivos.get(ruta);
    return b ? new Uint8Array(b) : null;
  }
  return { fs, revisiones, archivos, revisionesMap, ponerBytes, ponerArchivo, bytes };
}

function crearPuente(mundo, extra = {}) {
  const timers = crearTemporizadores();
  const canalesCreados = [];
  const errores = [];
  const puente = crearPuenteDocumentos({
    proyectoId: PROYECTO,
    ventanaId: "A",
    fs: mundo.fs,
    revisiones: mundo.revisiones,
    crearCanal: (nombre) => { canalesCreados.push(nombre); return null; },
    programar: timers.programar,
    cancelar: timers.cancelar,
    alError: (e) => errores.push(e),
    ...extra,
  });
  return { puente, timers, canalesCreados, errores };
}

test("abrirBuffer conserva BOM, relee siempre de disco y no programa autosave", async () => {
  const mundo = crearMundo();
  const bom = [0xEF, 0xBB, 0xBF];
  mundo.ponerBytes(RUTA, [...bom, ...enc.encode("hola\n")]);
  const { puente, timers, canalesCreados } = crearPuente(mundo);
  try {
    assert.equal(puente.iniciada(), false);
    assert.equal(puente.cerrando(), false);
    assert.equal(puente.estado(RUTA), null);
    assert.deepEqual(puente.pestanas(), []);

    const abierto = await puente.abrirBuffer({ ruta: RUTA });
    assert.equal(abierto.texto, "\uFEFFhola\n");
    assert.equal(abierto.sucio, false);
    assert.match(abierto.revision, /^contenido#/);
    assert.equal(puente.iniciada(), true);
    assert.equal(puente.estado(RUTA).texto, "\uFEFFhola\n");
    assert.equal(puente.estadoAutoguardado(RUTA).estado, "inactivo");
    assert.equal(timers.pendientes(), 0);
    assert.deepEqual(canalesCreados, [nombreCanalProyecto(PROYECTO)]);

    // Cambio directo en disco: la siguiente apertura no sirve la caché vieja.
    mundo.ponerArchivo(RUTA, "otra versión\n");
    const releido = await puente.abrirBuffer({ ruta: RUTA });
    assert.equal(releido.texto, "otra versión\n");
    assert.equal(puente.estado(RUTA).texto, "otra versión\n");
    assert.notEqual(releido.revision, abierto.revision);

    // Abrir no edita ni programa el autosave del almacén: avanzar temporizadores no escribe.
    await timers.avanzar();
    await turno();
    assert.equal(mundo.fs.escrituras, 0);
    assert.equal(mundo.fs.intentosEscritura, 0);
    assert.equal(puente.estadoAutoguardado(RUTA).estado, "inactivo");
    assert.equal(timers.pendientes(), 0);
    assert.equal(puente.foto().documentos.length, 1);

    assert.equal(await puente.activarBuffer(RUTA) !== null, true);
    assert.equal(await puente.activarBuffer(RUTA_B), null);
    const cerrado = await puente.cerrarBuffer(RUTA);
    assert.equal(cerrado.ok, true);
    assert.equal(puente.estado(RUTA), null);
    assert.equal(await puente.cerrarBuffer(RUTA), null);
  } finally {
    await puente.cerrarTodo({ vaciar: true });
  }
});

test("cerrarTodo bloquea entradas durante el cierre, espera la cola y descarta la instancia", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "contenido\n");
  let instancias = 0;
  const { puente, timers } = crearPuente(mundo, {
    crearFachada: (opciones) => {
      instancias += 1;
      return crearDocumentosEditor(opciones);
    },
  });
  const primera = await puente.abrirBuffer({ ruta: RUTA });
  assert.equal(primera.texto, "contenido\n");
  assert.equal(instancias, 1);
  assert.equal(timers.pendientes(), 0);

  let soltar;
  const pausa = new Promise((resuelve) => { soltar = resuelve; });
  let avisar;
  const entrando = new Promise((resuelve) => { avisar = resuelve; });
  let pausado = false;
  mundo.fs.alLeer = async () => {
    if (!pausado) {
      pausado = true;
      avisar();
      await pausa;
    }
  };
  const relectura = puente.abrirBuffer({ ruta: RUTA });
  await entrando;
  const cierre = puente.cerrarTodo({ vaciar: true });
  assert.equal(puente.cerrando(), true);
  assert.equal(await puente.abrirBuffer({ ruta: RUTA }), null);
  assert.equal(await puente.activarBuffer(RUTA), null);
  assert.equal(await puente.cerrarBuffer(RUTA), null);
  soltar();
  mundo.fs.alLeer = null;
  assert.equal((await relectura).texto, "contenido\n");
  const resultado = await cierre;
  assert.equal(resultado.ok, true);
  assert.equal(resultado.cerrado, true);
  assert.equal(puente.cerrando(), false);
  assert.equal(puente.iniciada(), false);
  assert.deepEqual(puente.pestanas(), []);
  assert.equal(await puente.abrirBuffer({ ruta: RUTA }), null);
  assert.equal(instancias, 1, "la instancia cerrada no se reutiliza ni se recrea ahí");
  await timers.avanzar();
  await turno();
  assert.equal(mundo.fs.escrituras, 0);
  assert.equal(timers.pendientes(), 0);

  const { puente: nuevo } = crearPuente(mundo, {
    crearFachada: (opciones) => {
      instancias += 1;
      return crearDocumentosEditor(opciones);
    },
  });
  try {
    assert.equal((await nuevo.abrirBuffer({ ruta: RUTA })).texto, "contenido\n");
    assert.equal(instancias, 2, "un puente nuevo crea una instancia nueva");
  } finally {
    await nuevo.cerrarTodo({ vaciar: true });
  }
});

test("cerrarTodo con fallo neutraliza la instancia (cierre forzado + desconectar) y devuelve el fallo", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "x\n");
  const llamadas = [];
  const fake = {
    async abrirRuta() { return { ruta: RUTA, texto: "x\n", revision: "contenido#0", sucio: false }; },
    cerrar() { return { ok: true }; },
    activar() { return { ruta: RUTA, texto: "x\n" }; },
    estado(ruta) { return ruta === RUTA ? { ruta: RUTA, texto: "x\n", sucio: false } : null; },
    listar() { return [{ ruta: RUTA, texto: "x\n", guardado: "x\n", sucio: false }]; },
    pestanas() { return [RUTA]; },
    foto() { return { pestanas: [RUTA], activa: RUTA, documentos: [], conflictos: [] }; },
    desconectar() { llamadas.push("desconectar"); },
    async cerrarTodo(opciones) {
      llamadas.push("cerrarTodo:" + String(opciones?.vaciar));
      if (opciones?.vaciar === true) {
        return { ok: false, estado: "conflicto", motivo: "conflicto pendiente" };
      }
      return { ok: true, cerrado: true };
    },
  };
  const { puente, errores } = crearPuente(mundo, { crearFachada: () => fake });
  try {
    await puente.abrirBuffer({ ruta: RUTA });
    const resultado = await puente.cerrarTodo({ vaciar: true });
    assert.equal(resultado.ok, false);
    assert.equal(resultado.estado, "conflicto");
    assert.deepEqual(llamadas, ["cerrarTodo:true", "cerrarTodo:false", "desconectar"]);
    assert.equal(puente.iniciada(), false);
    assert.equal(puente.cerrando(), false);
    assert.equal(await puente.abrirBuffer({ ruta: RUTA }), null);
    assert.deepEqual(errores, []);
  } finally {
    await puente.cerrarTodo({ vaciar: false });
  }
});

test("quitarBajo y remapear cierran solo las cachés afectadas y no escriben", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "a\n");
  mundo.ponerArchivo(RUTA_B, "b\n");
  mundo.ponerArchivo(RUTA_C, "c\n");
  const { puente } = crearPuente(mundo);
  try {
    await puente.abrirBuffer({ ruta: RUTA });
    await puente.abrirBuffer({ ruta: RUTA_B });
    await puente.abrirBuffer({ ruta: RUTA_C });
    assert.equal(puente.pestanas().length, 3);
    const quitado = await puente.quitarBajo("/proyecto/res");
    assert.equal(quitado.ok, true);
    assert.deepEqual([...quitado.cerradas].sort(), [RUTA, RUTA_B]);
    assert.equal(puente.estado(RUTA), null);
    assert.equal(puente.estado(RUTA_B), null);
    assert.equal(puente.estado(RUTA_C).texto, "c\n");

    await puente.abrirBuffer({ ruta: RUTA });
    const remapeado = await puente.remapear("/proyecto/otro", "/proyecto/nuevo");
    assert.equal(remapeado.ok, true);
    assert.deepEqual([...remapeado.cerradas], [RUTA_C]);
    assert.equal(puente.estado(RUTA_C), null);
    assert.notEqual(puente.estado(RUTA), null, "no cierra rutas ajenas al renombrado");
    assert.equal(mundo.fs.escrituras, 0);
  } finally {
    await puente.cerrarTodo({ vaciar: true });
  }
});

test("serializa lecturas/cierres en cola, valida entradas y cierra de forma idempotente", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "a\n");
  mundo.ponerArchivo(RUTA_B, "b\n");
  const { puente } = crearPuente(mundo);
  try {
    const resultados = await Promise.all([
      puente.abrirBuffer({ ruta: RUTA }),
      puente.abrirBuffer({ ruta: RUTA_B }),
      puente.abrirBuffer({ ruta: RUTA }),
    ]);
    assert.deepEqual(resultados.map((r) => r.texto), ["a\n", "b\n", "a\n"]);
    assert.equal(mundo.fs.maxLecturasSimultaneas, 1, "la cola serializa las operaciones");
    await assert.rejects(() => puente.abrirBuffer({ ruta: "relativa" }), /ruta absoluta/);
    await assert.rejects(() => puente.abrirBuffer({ ruta: RUTA, otro: true }), /Opción desconocida/);
    await assert.rejects(() => puente.cerrarBuffer(RUTA, null), /opciones objeto/);
    await assert.rejects(() => puente.quitarBajo(123), /ruta absoluta/);
    await assert.rejects(() => puente.cerrarTodo({ vaciar: "sí" }), /vaciar debe ser booleano/);
    assert.throws(() => crearPuenteDocumentos({
      proyectoId: PROYECTO, ventanaId: "A", fs: mundo.fs, revisiones: mundo.revisiones,
      noExiste: true,
    }), /Opción desconocida/);
    assert.equal((await puente.cerrarTodo({ vaciar: true })).ok, true);
    assert.equal((await puente.cerrarTodo({ vaciar: true })).ok, true, "idempotente");
    assert.equal(puente.iniciada(), false);
    assert.equal(await puente.abrirBuffer({ ruta: RUTA }), null);
    assert.equal(mundo.fs.escrituras, 0);
  } finally {
    await puente.cerrarTodo({ vaciar: false });
  }
});

test("cambiarTexto refleja en el store; guardar/puerta/resolver verifican bytes y conflicto", async () => {
  const mundo = crearMundo();
  const bom = [0xEF, 0xBB, 0xBF];
  mundo.ponerBytes(RUTA, [...bom, ...enc.encode("base\n")]);
  const { puente, timers } = crearPuente(mundo);
  try {
    const abierto = await puente.abrirBuffer({ ruta: RUTA });
    assert.equal(abierto.texto, "\uFEFFbase\n");
    const editado = puente.cambiarTexto(RUTA, "\uFEFFlocal\n");
    assert.equal(editado.sucio, true);
    assert.equal(puente.estado(RUTA).sucio, true);
    assert.equal(puente.estadoAutoguardado(RUTA).estado, "pendiente");
    assert.equal(puente.enConflicto(RUTA), false);
    assert.equal(mundo.fs.escrituras, 0, "el temporizador aún no ha vencido");

    const guardado = await puente.guardar(RUTA);
    assert.equal(guardado.ok, true);
    assert.equal(mundo.fs.escrituras, 1);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode("\uFEFFlocal\n")]);
    assert.equal(puente.estado(RUTA).sucio, false);
    assert.equal(timers.pendientes(), 0);
    assert.equal(puente.estadoAutoguardado(RUTA).estado, "guardado");

    // Autosave con el temporizador del llamador: editar y avanzar el reloj escribe.
    puente.cambiarTexto(RUTA, "\uFEFFautosave\n");
    assert.equal(mundo.fs.escrituras, 1);
    assert.equal(puente.estadoAutoguardado(RUTA).estado, "pendiente");
    await timers.avanzar();
    await turno();
    await turno();
    assert.equal(mundo.fs.escrituras, 2);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode("\uFEFFautosave\n")]);
    assert.equal(puente.estado(RUTA).sucio, false);

    // Carrera remota: el disco cambia antes de guardar -> conflicto sin sobrescribir.
    puente.cambiarTexto(RUTA, "\uFEFFmia\n");
    mundo.ponerArchivo(RUTA, "remoto\n");
    const choque = await puente.guardar(RUTA);
    assert.equal(choque.ok, false);
    assert.equal(choque.estado, "conflicto");
    assert.equal(mundo.fs.escrituras, 2);
    assert.equal(mundo.bytes(RUTA)[0], 0x72, "el remoto sigue en disco");
    assert.equal(puente.enConflicto(RUTA), true);
    const info = await puente.conflicto(RUTA);
    assert.equal(info.local, "\uFEFFmia\n");
    assert.equal(info.remoto.texto, "remoto\n");

    // El remoto avanza: resolver con la revisión mostrada vieja se rechaza sin escribir.
    mundo.ponerArchivo(RUTA, "remoto2\n");
    const obsoleta = await puente.resolverConflicto(RUTA, "\uFEFFmia\n", info.remoto.revision);
    assert.equal(obsoleta.ok, false);
    assert.equal(obsoleta.estado, "conflicto");
    assert.equal(obsoleta.remoto.texto, "remoto2\n");
    assert.equal(mundo.fs.escrituras, 2);
    const fresca = await puente.conflicto(RUTA);
    assert.equal(fresca.remoto.texto, "remoto2\n");
    const resuelta = await puente.resolverConflicto(RUTA, "\uFEFFmia\n", fresca.remoto.revision);
    assert.equal(resuelta.ok, true);
    assert.equal(puente.enConflicto(RUTA), false);
    const compuerta = await puente.puerta();
    assert.equal(compuerta.ok, true);
    assert.deepEqual([...mundo.bytes(RUTA)], [...enc.encode("\uFEFFmia\n")]);
  } finally {
    await puente.cerrarTodo({ vaciar: true });
  }
});

test("quitarBajo y remapear conservan borradores sucios y solo cierran limpios", async () => {
  const mundo = crearMundo();
  mundo.ponerArchivo(RUTA, "a\n");
  mundo.ponerArchivo(RUTA_B, "b\n");
  mundo.ponerArchivo(RUTA_C, "c\n");
  const { puente } = crearPuente(mundo);
  try {
    await puente.abrirBuffer({ ruta: RUTA });
    await puente.abrirBuffer({ ruta: RUTA_B });
    await puente.abrirBuffer({ ruta: RUTA_C });
    puente.cambiarTexto(RUTA, "a editado\n");
    const quitado = await puente.quitarBajo("/proyecto/res");
    assert.equal(quitado.ok, true);
    assert.deepEqual([...quitado.cerradas], [RUTA_B]);
    assert.deepEqual([...quitado.conservadas], [RUTA]);
    assert.equal(puente.estado(RUTA).sucio, true);
    assert.equal(puente.estado(RUTA_B), null);
    assert.equal(puente.estado(RUTA_C).texto, "c\n");
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "a\n");

    // remapear conserva también el borrador sucio bajo el origen (no lo cierra).
    const remapeado = await puente.remapear("/proyecto/res", "/proyecto/nuevo");
    assert.equal(remapeado.ok, true);
    assert.deepEqual([...remapeado.conservadas], [RUTA]);
    assert.equal(puente.estado(RUTA).sucio, true);
    assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(mundo.bytes(RUTA)), "a\n");
  } finally {
    await puente.cerrarTodo({ vaciar: false });
  }
});

test("el veto sobre bytes persistidos protege el autosave y conserva el borrador", async () => {
  const mundo = crearMundo();
  const ruta = "/proyecto/AndroidManifest.xml";
  const original = "\uFEFF<manifest package=\"original\"/>";
  const invalido = "<LinearLayout/>";
  const corregido = "\uFEFF<manifest package=\"corregido\"/>";
  mundo.ponerArchivo(ruta, original);
  const { puente, timers } = crearPuente(mundo, {
    validarGuardado(r, bytes) {
      const texto = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      return r === ruta && !texto.replace(/^\uFEFF/, "").startsWith("<manifest ")
        ? "manifiesto inválido" : null;
    },
  });
  try {
    await puente.abrirBuffer({ ruta });
    puente.cambiarTexto(ruta, invalido);
    await timers.avanzar();
    await turno();
    assert.equal(mundo.fs.intentosEscritura, 0);
    assert.deepEqual(mundo.bytes(ruta), enc.encode(original));
    assert.equal(puente.estado(ruta).texto, invalido);
    assert.equal(puente.estado(ruta).sucio, true);
    assert.equal(puente.estadoAutoguardado().estado, "error");
    assert.match(puente.estadoAutoguardado().motivo, /manifiesto inválido/);
    assert.equal((await puente.puerta()).ok, false);
    assert.equal(mundo.fs.intentosEscritura, 0);

    puente.cambiarTexto(ruta, corregido);
    await timers.avanzar();
    await turno();
    assert.equal(mundo.fs.escrituras, 1);
    assert.deepEqual(mundo.bytes(ruta), enc.encode(corregido));
    assert.equal(puente.estado(ruta).sucio, false);
    assert.equal((await puente.puerta()).ok, true);
  } finally {
    await puente.cerrarTodo({ vaciar: false });
  }
});
