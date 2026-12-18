// Contrato puro de identidad y almacén de proyectos de Studio. No toca DOM, OPFS ni red:
// describe el esquema versionado que A3.2 usará para migrar `/proyecto` y que el resto de
// módulos podrá usar para resolver raíz, ajustes de build y ventana activa sin compartir estado
// global. Las llaves privadas se separan del root del proyecto y del almacén compartido de SDK.

export const VERSION_ESQUEMA_PROYECTO = 1;
export const VERSION_ESQUEMA_ALMACEN = 1;
export const RAIZ_PROYECTOS = "/proyectos";
export const RAIZ_LLAVES = "/llaves";
export const ORIGEN_LEGACY_PROYECTO = "/proyecto";
export const RAICES_COMPARTIDAS = Object.freeze({
  sdk: "/sdk",
  dependencias: "/deps",
  apks: "/sdk/instaladas",
});

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RE_PAQUETE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const RESERVADAS = Object.freeze(["/sdk", "/deps", "/llaves"]);
const CLAVES_IDENTIDAD = new Set(["version", "id", "package", "nombre", "root", "build", "creadoEn", "actualizadoEn"]);
const CLAVES_BUILD = new Set(["compileSdk", "minSdk", "targetSdk", "runtimeSdk", "incremental", "v4"]);
const AJUSTES_BUILD_DEFECTO = Object.freeze({
  compileSdk: 34, minSdk: 21, targetSdk: 34, runtimeSdk: null, incremental: true, v4: true,
});

function esObjetoPlano(valor) {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
  const prototipo = Object.getPrototypeOf(valor);
  return prototipo === Object.prototype || prototipo === null;
}

function textoNoVacio(valor, campo) {
  if (typeof valor !== "string" || !valor.trim()) throw new TypeError(campo + " debe ser texto no vacío.");
  return valor;
}

function enteroPositivo(valor, campo) {
  if (!Number.isInteger(valor) || valor < 1) throw new TypeError(campo + " debe ser un entero positivo.");
  return valor;
}

function normalizarUuid(valor, campo = "id") {
  const texto = typeof valor === "string" ? valor.toLowerCase() : "";
  if (!RE_UUID.test(texto)) {
    throw new TypeError(campo + " debe ser un UUID hexadecimal válido.");
  }
  return texto;
}

function normalizarRoot(valor) {
  if (typeof valor !== "string" || !valor.trim()) throw new TypeError("root debe ser una ruta no vacía.");
  const ruta = valor.trim().replace(/\/{2,}/g, "/");
  if (!ruta.startsWith("/")) throw new TypeError("root debe ser absoluta.");
  if (ruta.includes("\\") || ruta.includes("\0")) throw new TypeError("root contiene caracteres no permitidos.");
  const partes = ruta.split("/");
  if (partes.some((p) => p === "." || p === "..")) throw new TypeError("root no puede subir con .. ni usar .");
  const normal = ruta.length > 1 ? ruta.replace(/\/+$/, "") : "/";
  if (normal === "/") throw new TypeError("root no puede ser la raíz del almacenamiento.");
  if (!normal.startsWith(RAIZ_PROYECTOS + "/")) {
    throw new TypeError("root debe estar dentro del namespace de proyectos (" + RAIZ_PROYECTOS + "/<uuid>).");
  }
  for (const reservada of RESERVADAS) {
    if (normal === reservada || normal.startsWith(reservada + "/")) {
      throw new TypeError("root no puede estar dentro de una raíz compartida o de llaves: " + reservada + ".");
    }
  }
  return normal;
}

// El origen legacy solo se acepta por la puerta de importación explícita; una identidad normal
// nunca puede tener root en /proyecto. La importación asigna el root nuevo en /proyectos/<uuid>.
export function validarOrigenLegacyProyecto(origen = ORIGEN_LEGACY_PROYECTO) {
  if (origen !== ORIGEN_LEGACY_PROYECTO) {
    throw new TypeError("El origen legacy debe ser exactamente " + ORIGEN_LEGACY_PROYECTO + ".");
  }
  return ORIGEN_LEGACY_PROYECTO;
}

function normalizarNombre(valor) {
  if (typeof valor !== "string") throw new TypeError("nombre debe ser texto.");
  const nombre = valor.trim();
  if (!nombre) throw new TypeError("nombre no puede estar vacío.");
  if (nombre.length > 120) throw new TypeError("nombre no puede superar 120 caracteres.");
  if (/[\u0000-\u001f\u007f]/.test(nombre)) throw new TypeError("nombre contiene caracteres de control.");
  return nombre;
}

function normalizarPaquete(valor) {
  if (typeof valor !== "string" || !valor.trim()) throw new TypeError("package debe ser texto no vacío.");
  const paquete = valor.trim();
  if (paquete.length > 255) throw new TypeError("package no puede superar 255 caracteres.");
  if (!RE_PAQUETE.test(paquete)) {
    throw new TypeError("package debe ser minúsculas con al menos dos tramos, como com.mi.app.");
  }
  return paquete;
}

function normalizarFecha(valor, campo) {
  if (!(valor instanceof Date) && typeof valor !== "string") {
    throw new TypeError(campo + " debe ser una fecha ISO o Date.");
  }
  const fecha = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new TypeError(campo + " no es una fecha válida.");
  return fecha.toISOString();
}

function fechaAhora(ahora) {
  const bruto = typeof ahora === "function" ? ahora() : (ahora === undefined ? new Date() : ahora);
  return normalizarFecha(bruto, "ahora");
}

function normalizarBuild(valor, base = AJUSTES_BUILD_DEFECTO) {
  if (!esObjetoPlano(valor)) throw new TypeError("build debe ser un objeto.");
  for (const clave of Object.keys(valor)) {
    if (!CLAVES_BUILD.has(clave)) throw new TypeError("build contiene un campo desconocido: " + clave + ".");
  }
  const mezcla = { ...base, ...valor };
  const compileSdk = enteroPositivo(mezcla.compileSdk, "build.compileSdk");
  const minSdk = enteroPositivo(mezcla.minSdk, "build.minSdk");
  const targetSdk = enteroPositivo(mezcla.targetSdk, "build.targetSdk");
  if (targetSdk < minSdk) throw new TypeError("build.targetSdk no puede ser menor que build.minSdk.");
  if (compileSdk < targetSdk) throw new TypeError("build.compileSdk no puede ser menor que build.targetSdk.");
  const runtimeSdk = mezcla.runtimeSdk === null || mezcla.runtimeSdk === undefined
    ? null : enteroPositivo(mezcla.runtimeSdk, "build.runtimeSdk");
  for (const campo of ["incremental", "v4"]) {
    if (typeof mezcla[campo] !== "boolean") throw new TypeError("build." + campo + " debe ser booleano.");
  }
  return Object.freeze({
    compileSdk, minSdk, targetSdk, runtimeSdk,
    incremental: mezcla.incremental, v4: mezcla.v4,
  });
}

function idNuevo(generarId) {
  if (typeof generarId === "function") return normalizarUuid(generarId(), "generarId()");
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return normalizarUuid(globalThis.crypto.randomUUID(), "crypto.randomUUID()");
  }
  throw new TypeError("Se necesita generarId o crypto.randomUUID para crear un proyecto.");
}

export function crearIdentidadProyecto(entrada = {}, { generarId, ahora } = {}) {
  if (!esObjetoPlano(entrada)) throw new TypeError("Los datos del proyecto deben ser un objeto.");
  for (const clave of Object.keys(entrada)) {
    if (!["id", "package", "nombre", "root", "build"].includes(clave)) {
      throw new TypeError("Campo de proyecto desconocido: " + clave + ".");
    }
  }
  const id = entrada.id === undefined ? idNuevo(generarId) : normalizarUuid(entrada.id);
  const paquete = normalizarPaquete(entrada.package);
  const nombre = normalizarNombre(entrada.nombre);
  const root = entrada.root === undefined ? RAIZ_PROYECTOS + "/" + id : normalizarRoot(entrada.root);
  const build = normalizarBuild(entrada.build === undefined ? {} : entrada.build);
  const fecha = fechaAhora(ahora);
  return Object.freeze({
    version: VERSION_ESQUEMA_PROYECTO,
    id, package: paquete, nombre, root, build,
    creadoEn: fecha, actualizadoEn: fecha,
  });
}

export function validarIdentidadProyecto(entrada) {
  if (!esObjetoPlano(entrada)) throw new TypeError("Identidad de proyecto inválida.");
  for (const clave of Object.keys(entrada)) {
    if (!CLAVES_IDENTIDAD.has(clave)) throw new TypeError("Campo de identidad desconocido: " + clave + ".");
  }
  if (entrada.version !== VERSION_ESQUEMA_PROYECTO) {
    throw new TypeError("Versión de identidad de proyecto no soportada: " + entrada.version + ".");
  }
  const id = normalizarUuid(entrada.id);
  if (id !== entrada.id) throw new TypeError("id de proyecto debe estar en minúsculas.");
  const paquete = normalizarPaquete(entrada.package);
  if (paquete !== entrada.package) throw new TypeError("package de proyecto no está normalizado.");
  const nombre = normalizarNombre(entrada.nombre);
  if (nombre !== entrada.nombre) throw new TypeError("nombre de proyecto no está normalizado.");
  const root = normalizarRoot(entrada.root);
  if (root !== entrada.root) throw new TypeError("root de proyecto no está normalizado.");
  if (!esObjetoPlano(entrada.build)) throw new TypeError("build debe ser un objeto.");
  for (const clave of Object.keys(AJUSTES_BUILD_DEFECTO)) {
    if (!Object.hasOwn(entrada.build, clave)) {
      throw new TypeError("build." + clave + " es obligatorio en la identidad.");
    }
  }
  const build = normalizarBuild(entrada.build);
  const creadoEn = normalizarFecha(entrada.creadoEn, "creadoEn");
  if (creadoEn !== entrada.creadoEn) throw new TypeError("creadoEn no está normalizado.");
  const actualizadoEn = normalizarFecha(entrada.actualizadoEn, "actualizadoEn");
  if (actualizadoEn !== entrada.actualizadoEn) throw new TypeError("actualizadoEn no está normalizado.");
  if (Date.parse(actualizadoEn) < Date.parse(creadoEn)) {
    throw new TypeError("actualizadoEn no puede ser anterior a creadoEn.");
  }
  return Object.freeze({
    version: VERSION_ESQUEMA_PROYECTO, id, package: paquete, nombre, root, build,
    creadoEn, actualizadoEn,
  });
}

export function actualizarIdentidadProyecto(identidad, cambios = {}, { ahora } = {}) {
  const actual = validarIdentidadProyecto(identidad);
  if (!esObjetoPlano(cambios)) throw new TypeError("Los cambios del proyecto deben ser un objeto.");
  for (const clave of Object.keys(cambios)) {
    if (clave === "id" || clave === "root" || clave === "version" ||
        clave === "creadoEn" || clave === "actualizadoEn") {
      throw new TypeError("No se puede cambiar " + clave + " de un proyecto existente.");
    }
    if (!["nombre", "package", "build"].includes(clave)) {
      throw new TypeError("Campo de cambio desconocido: " + clave + ".");
    }
  }
  const nombre = cambios.nombre === undefined ? actual.nombre : normalizarNombre(cambios.nombre);
  const paquete = cambios.package === undefined ? actual.package : normalizarPaquete(cambios.package);
  let build = actual.build;
  if (cambios.build !== undefined) {
    if (!esObjetoPlano(cambios.build)) throw new TypeError("build debe ser un objeto.");
    build = normalizarBuild(cambios.build, actual.build);
  }
  const fecha = fechaAhora(ahora);
  const actualizadoEn = Date.parse(fecha) < Date.parse(actual.creadoEn) ? actual.creadoEn : fecha;
  return Object.freeze({
    version: VERSION_ESQUEMA_PROYECTO,
    id: actual.id, package: paquete, nombre, root: actual.root, build,
    creadoEn: actual.creadoEn, actualizadoEn,
  });
}

export function crearIdentidadProyectoLegacy(entrada = {}, {
  generarId, ahora, origenLegacy = ORIGEN_LEGACY_PROYECTO,
} = {}) {
  const origen = validarOrigenLegacyProyecto(origenLegacy);
  if (!esObjetoPlano(entrada)) throw new TypeError("Los datos legacy del proyecto deben ser un objeto.");
  if ("root" in entrada) {
    throw new TypeError("La importación legacy no acepta root; el destino se asigna en " + RAIZ_PROYECTOS + "/<uuid>.");
  }
  const datos = {};
  for (const clave of Object.keys(entrada)) {
    if (!["id", "package", "nombre", "build"].includes(clave)) {
      throw new TypeError("Campo legacy desconocido: " + clave + ".");
    }
    datos[clave] = entrada[clave];
  }
  const identidad = crearIdentidadProyecto(datos, { generarId, ahora });
  return Object.freeze({ identidad, origenLegacy: origen });
}

export function rutasProyecto(identidad) {
  const actual = validarIdentidadProyecto(identidad);
  return Object.freeze({
    raiz: actual.root,
    proyecto: actual.root,
    llavesPrivadas: RAIZ_LLAVES + "/" + actual.id,
    sdkCompartido: RAICES_COMPARTIDAS.sdk,
    dependenciasCompartidas: RAICES_COMPARTIDAS.dependencias,
    apksCompartidas: RAICES_COMPARTIDAS.apks,
  });
}

function ventanaValida(valor) {
  return textoNoVacio(valor, "ventanaId");
}

export function crearAlmacenProyectos({ ahora, generarId, estado } = {}) {
  const proyectos = new Map();
  const ventanas = new Map();
  const raices = new Map();

  function registrar(identidad) {
    const valida = validarIdentidadProyecto(identidad);
    if (proyectos.has(valida.id)) throw new TypeError("Proyecto duplicado: " + valida.id + ".");
    for (const root of raices.keys()) {
      if (valida.root === root || valida.root.startsWith(root + "/") || root.startsWith(valida.root + "/")) {
        throw new TypeError("root de proyecto duplicado o solapado: " + valida.root + ".");
      }
    }
    proyectos.set(valida.id, valida);
    raices.set(valida.root, valida.id);
    return valida;
  }

  function crear(datos = {}) {
    const identidad = crearIdentidadProyecto(datos, { generarId, ahora });
    if (proyectos.has(identidad.id)) throw new TypeError("Proyecto duplicado: " + identidad.id + ".");
    for (const root of raices.keys()) {
      if (identidad.root === root || identidad.root.startsWith(root + "/") || root.startsWith(identidad.root + "/")) {
        throw new TypeError("root de proyecto duplicado o solapado: " + identidad.root + ".");
      }
    }
    proyectos.set(identidad.id, identidad);
    raices.set(identidad.root, identidad.id);
    return identidad;
  }

  function obtener(id) {
    if (typeof id !== "string") return null;
    return proyectos.get(id) || null;
  }

  function listar() {
    return Object.freeze([...proyectos.values()]);
  }

  function exigirProyecto(id) {
    const proyecto = obtener(id);
    if (!proyecto) throw new Error("Proyecto no encontrado: " + id + ".");
    return proyecto;
  }

  function actualizar(id, cambios = {}) {
    const actual = exigirProyecto(id);
    const nueva = actualizarIdentidadProyecto(actual, cambios, { ahora });
    proyectos.set(actual.id, nueva);
    return nueva;
  }

  function eliminar(id) {
    const proyecto = obtener(id);
    if (!proyecto) return false;
    proyectos.delete(proyecto.id);
    raices.delete(proyecto.root);
    for (const [ventanaId, activo] of [...ventanas]) {
      if (activo === proyecto.id) ventanas.delete(ventanaId);
    }
    return true;
  }

  function abrirEnVentana(ventanaId, proyectoId) {
    const ventana = ventanaValida(ventanaId);
    const proyecto = exigirProyecto(proyectoId);
    ventanas.set(ventana, proyecto.id);
    return proyecto;
  }

  function cerrarVentana(ventanaId) {
    const ventana = ventanaValida(ventanaId);
    return ventanas.delete(ventana);
  }

  function activoEnVentana(ventanaId) {
    const ventana = ventanaValida(ventanaId);
    const id = ventanas.get(ventana);
    return id ? (proyectos.get(id) || null) : null;
  }

  function volcar() {
    const paresVentanas = [...ventanas.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.freeze({
      version: VERSION_ESQUEMA_ALMACEN,
      proyectos: Object.freeze([...proyectos.values()]),
      ventanas: Object.freeze(Object.fromEntries(paresVentanas)),
    });
  }

  if (estado !== undefined) {
    if (!esObjetoPlano(estado)) throw new TypeError("Estado del almacén inválido.");
    if (estado.version !== VERSION_ESQUEMA_ALMACEN) {
      throw new TypeError("Versión de estado del almacén no soportada: " + estado.version + ".");
    }
    if (!Array.isArray(estado.proyectos)) throw new TypeError("estado.proyectos debe ser una lista.");
    for (const proyecto of estado.proyectos) registrar(proyecto);
    if (estado.ventanas !== undefined) {
      if (!esObjetoPlano(estado.ventanas)) throw new TypeError("estado.ventanas debe ser un objeto.");
      for (const [ventanaId, proyectoId] of Object.entries(estado.ventanas)) {
        const ventana = ventanaValida(ventanaId);
        if (!proyectos.has(proyectoId)) {
          throw new TypeError("La ventana " + ventana + " apunta a un proyecto inexistente.");
        }
        ventanas.set(ventana, proyectoId);
      }
    }
  }

  return Object.freeze({
    crear, registrar, obtener, listar, actualizar, eliminar,
    abrirEnVentana, cerrarVentana, activoEnVentana, volcar,
  });
}
