// Launcher de aplicaciones instaladas (fase II). Solo enumera lo que `instaladas.js` ya tiene en
// OPFS: nombre, paquete, actividad, tamaño y el prefijo del SHA-256. No dibuja modelos ni guarda
// copias propias: al abrir una ficha le pide al panel que vuelva a ejecutar `apkc preview` sobre
// los bytes del registro. Por eso dos filas del mismo paquete con distinto hash son dos apps.
//
// El registro es del origen: `SESION_INSTALADAS` lee la clave de `localStorage` y, mientras la
// migración no la escribe, cae a la sesión de la ventana. Aquí solo se lee, se borra con borrado
// verificado y se dice en la vista; nunca se guarda una copia propia del manifiesto.
//
// Este módulo no importa `pestana.js` ni `vistas.js`: el hospedador, el panel y la conmutación
// llegan como dependencias desde `main.js`, para que las pruebas de node puedan importarlo sin DOM.

import { listar, borrarFicha, borrarTodas, EVENTO_INSTALADAS } from "./instaladas.js";

export const EVENTO_VISTA_POR_DEFECTO = "apkc:vista";

// Comparte exclusivamente solicitudes lanzadas en el mismo turno de JS. No
// reutiliza un resultado terminado ni una lectura ya iniciada: un aviso nuevo
// durante la lectura debe volver a comprobar el registro bajo su candado.
export function crearLecturaLauncherCompartida(leer = listar) {
  const pendientes = new Map();
  return opciones => {
    const clave = opciones.sesion;
    if (pendientes.has(clave)) return pendientes.get(clave);
    const promesa = Promise.resolve().then(() => {
      pendientes.delete(clave);
      return leer(opciones);
    });
    pendientes.set(clave,promesa);
    return promesa;
  };
}

export function crearLauncher({
  hospedador, sesion, conBloqueo, abrirFicha, conmutar, aplicarModo,
  eventoVista = EVENTO_VISTA_POR_DEFECTO, prefijo = "apps", leerRegistro = listar,
} = {}) {
  const id = (s) => prefijo + "-" + s;
  let fichas = [];
  let turno = 0;
  // La sesión puede llegar como función (`SESION_INSTALADAS`) para resolverla tarde, tras la
  // migración del cargue, o como texto fijo en las pruebas de nodo.
  const idSesion = () => (typeof sesion === "function" ? sesion() : sesion);

  function el(id) {
    return typeof document === "undefined" ? null : document.getElementById(id);
  }

  function decir(texto) {
    const aviso = el(id("estado"));
    if (!aviso) return;
    aviso.textContent = texto;
    aviso.hidden = !texto;
  }

  function rotulo(ficha) {
    return ficha && ficha.nombre ? String(ficha.nombre) : String(ficha && ficha.paquete || "app");
  }

  function pintar(dato) {
    const lista = el(id("lista"));
    const vacias = el(id("vacias"));
    const sesionVista = el(id("sesion"));
    if (!lista) return;
    fichas = Array.isArray(dato.apps) ? dato.apps.slice() : [];
    lista.replaceChildren();
    for (const [indice, ficha] of fichas.entries()) {
      const fila = document.createElement("li");
      fila.className = "apps-fila";
      fila.dataset.sha = String(ficha.sha256 || "").toLowerCase();
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "apps-abrir";
      boton.id = id("abrir-" + indice);
      boton.dataset.indice = String(indice);
      boton.dataset.paquete = String(ficha.paquete || "");
      boton.dataset.sha = String(ficha.sha256 || "").toLowerCase();

      const nombre = document.createElement("span");
      nombre.className = "apps-nombre";
      nombre.textContent = rotulo(ficha) + (ficha.origen === "nombre-de-fichero"
        ? " · nombre de fichero, sin modelo de preview" : "");
      const detalle = document.createElement("span");
      detalle.className = "apps-detalle";
      const sha12 = String(ficha.sha256 || "").slice(0, 12);
      detalle.textContent = [ficha.paquete, ficha.actividad,
        Number(ficha.bytes || 0) + " bytes", "sha256 " + sha12].filter(Boolean).join(" · ");
      boton.append(nombre, detalle);
      const borrarBoton = document.createElement("button");
      borrarBoton.type = "button";
      borrarBoton.className = "apps-borrar";
      borrarBoton.id = id("borrar-" + indice);
      borrarBoton.dataset.borrar = String(indice);
      borrarBoton.title = "Borrar esta app del registro y del disco";
      borrarBoton.textContent = "Borrar";
      fila.append(boton, borrarBoton);
      lista.append(fila);
    }
    for (const no of Array.isArray(dato.noDisponibles) ? dato.noDisponibles : []) {
      const fila = document.createElement("li");
      fila.className = "apps-fila no-disponible";
      const nombre = document.createElement("span");
      nombre.className = "apps-nombre";
      nombre.textContent = rotulo(no) + (no.paquete ? " · " + no.paquete : "");
      const motivo = document.createElement("span");
      motivo.className = "apps-motivo";
      motivo.textContent = "no disponible: " + String(no.motivo || "motivo desconocido");
      fila.append(nombre, motivo);
      lista.append(fila);
    }
    if (vacias) vacias.hidden = fichas.length > 0 || lista.children.length > 0;
    const todas = el(id("borrar-todas"));
    if (todas) todas.disabled = fichas.length === 0;
    if (sesionVista) {
      const idSesionTexto = String(idSesion() || "");
      sesionVista.textContent = "Registro de la sesión " + idSesionTexto +
        " · registro compartido de este origen: compartido (OPFS y localStorage).";
    }
  }

  async function actualizar() {
    if (!hospedador || typeof hospedador.leer !== "function") {
      decir("sin hospedador: no se puede leer el registro de aplicaciones");
      return;
    }
    const mio = ++turno;
    try {
      const dato = await leerRegistro({ hospedador, sesion: idSesion(), conBloqueo });
      if (mio !== turno) return;
      pintar(dato);
      decir("");
    } catch (e) {
      if (mio !== turno) return;
      decir("no se pudo leer el registro: " + String((e && e.message) || e));
    }
  }

  async function abrir(indice) {
    const ficha = fichas[indice];
    if (!ficha) return;
    const boton = el(id("abrir-" + indice));
    if (boton) boton.disabled = true;
    decir("Abriendo " + rotulo(ficha) + "…");
    try {
      const abierto = typeof abrirFicha === "function" ? await abrirFicha(ficha) : null;
      if (abierto === false || abierto == null) {
        decir("no se pudo abrir " + rotulo(ficha) + ": el emulador dice el motivo");
        return;
      }
      decir("");
      if (typeof conmutar === "function") conmutar("vista");
      if (typeof aplicarModo === "function") aplicarModo("render");
    } catch (e) {
      decir("no se pudo abrir " + rotulo(ficha) + ": " + String((e && e.message) || e));
    } finally {
      if (boton) boton.disabled = false;
    }
  }

  // Los borrados usan la MISMA cerradura que el registro y el panel: si una apk se está
  // registrando mientras se borra, la una espera a la otra y el manifiesto nunca ve mediados.
  async function borrarUno(indice) {
    const ficha = fichas[indice];
    if (!ficha) return { cambio: "sin-cambios" };
    decir("Borrando " + rotulo(ficha) + "…");
    try {
      const resultado = await borrarFicha({
        hospedador, sesion: idSesion(), paquete: ficha.paquete, sha256: ficha.sha256,
        conBloqueoInstaladas: typeof conBloqueo === "function" ? conBloqueo : undefined,
      });
      if (resultado.cambio === "borrada") decir("");
      await actualizar();
      return resultado;
    } catch (e) {
      decir("no se pudo borrar " + rotulo(ficha) + ": " + String((e && e.message) || e));
      throw e;
    }
  }

  async function borrarTodo() {
    decir("Borrando todas las apps del registro…");
    try {
      const resultado = await borrarTodas({
        hospedador, sesion: idSesion(),
        conBloqueoInstaladas: typeof conBloqueo === "function" ? conBloqueo : undefined,
      });
      decir("");
      await actualizar();
      return resultado;
    } catch (e) {
      decir("no se pudieron borrar las apps: " + String((e && e.message) || e));
      throw e;
    }
  }

  function iniciar() {
    if (typeof document === "undefined") return;
    const lista = el(id("lista"));
    if (lista) {
      lista.addEventListener("click", (e) => {
        const borrar = e.target && typeof e.target.closest === "function"
          ? e.target.closest("button[data-borrar]") : null;
        if (borrar && lista.contains(borrar)) {
          const indice = Number(borrar.dataset.borrar);
          if (Number.isInteger(indice)) borrarUno(indice).catch(() => {});
          return;
        }
        const boton = e.target && typeof e.target.closest === "function"
          ? e.target.closest("button[data-indice]") : null;
        if (!boton || !lista.contains(boton)) return;
        const indice = Number(boton.dataset.indice);
        if (Number.isInteger(indice)) abrir(indice);
      });
    }
    const todas = el(id("borrar-todas"));
    if (todas) todas.addEventListener("click", () => { borrarTodo().catch(() => {}); });
    document.addEventListener(EVENTO_INSTALADAS, () => { actualizar(); });
    if (eventoVista) {
      document.addEventListener(eventoVista, (e) => {
        const vista = e && e.detail && e.detail.vista;
        if (vista === "apps" || vista === "vista") actualizar();
      });
    }
    // si la página se abrió con #apps o #vista, `mostrar()` ya pasó antes de que este módulo se montara
    if (document.body && (document.body.dataset.vista === "apps" ||
        document.body.dataset.vista === "vista")) actualizar();
  }

  return { iniciar, actualizar, borrarUno, borrarTodo };
}
