// Launcher de aplicaciones instaladas (fase II). Solo enumera lo que `instaladas.js` ya tiene en
// OPFS: nombre, paquete, actividad, tamaño y el prefijo del SHA-256. No dibuja modelos ni guarda
// copias propias: al abrir una ficha le pide al panel que vuelva a ejecutar `apkc preview` sobre
// los bytes del registro. Por eso dos filas del mismo paquete con distinto hash son dos apps.
//
// El registro es de la sesión de la ventana (`VENTANA`, sessionStorage), no de localStorage: aquí
// solo se lee y se dice en la vista. La persistencia entre sesiones se decidirá en otra fase.
//
// Este módulo no importa `pestana.js` ni `vistas.js`: el hospedador, el panel y la conmutación
// llegan como dependencias desde `main.js`, para que las pruebas de node puedan importarlo sin DOM.

import { listar, EVENTO_INSTALADAS } from "./instaladas.js";

export const EVENTO_VISTA_POR_DEFECTO = "apkc:vista";

export function crearLauncher({
  hospedador, sesion, conBloqueo, abrirFicha, conmutar, aplicarModo,
  eventoVista = EVENTO_VISTA_POR_DEFECTO,
} = {}) {
  let fichas = [];
  let turno = 0;

  function el(id) {
    return typeof document === "undefined" ? null : document.getElementById(id);
  }

  function decir(texto) {
    const aviso = el("apps-estado");
    if (!aviso) return;
    aviso.textContent = texto;
    aviso.hidden = !texto;
  }

  function rotulo(ficha) {
    return ficha && ficha.nombre ? String(ficha.nombre) : String(ficha && ficha.paquete || "app");
  }

  function pintar(dato) {
    const lista = el("apps-lista");
    const vacias = el("apps-vacias");
    const sesionVista = el("apps-sesion");
    if (!lista) return;
    fichas = Array.isArray(dato.apps) ? dato.apps.slice() : [];
    lista.replaceChildren();
    for (const [indice, ficha] of fichas.entries()) {
      const fila = document.createElement("li");
      fila.className = "apps-fila";
      const boton = document.createElement("button");
      boton.type = "button";
      boton.id = "apps-abrir-" + indice;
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
      fila.append(boton);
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
    if (sesionVista) {
      sesionVista.textContent = "Registro de la sesión " + String(sesion || "") +
        " (solo esta ventana, sessionStorage).";
    }
  }

  async function actualizar() {
    if (!hospedador || typeof hospedador.leer !== "function") {
      decir("sin hospedador: no se puede leer el registro de aplicaciones");
      return;
    }
    const mio = ++turno;
    try {
      const dato = await listar({ hospedador, sesion, conBloqueo });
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
    const boton = el("apps-abrir-" + indice);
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

  function iniciar() {
    if (typeof document === "undefined") return;
    const lista = el("apps-lista");
    if (lista) {
      lista.addEventListener("click", (e) => {
        const boton = e.target && typeof e.target.closest === "function"
          ? e.target.closest("button[data-indice]") : null;
        if (!boton || !lista.contains(boton)) return;
        const indice = Number(boton.dataset.indice);
        if (Number.isInteger(indice)) abrir(indice);
      });
    }
    document.addEventListener(EVENTO_INSTALADAS, () => { actualizar(); });
    if (eventoVista) {
      document.addEventListener(eventoVista, (e) => {
        if (e && e.detail && e.detail.vista === "apps") actualizar();
      });
    }
    // si la página se abrió con #apps, `mostrar()` ya pasó antes de que este módulo se montara
    if (document.body && document.body.dataset.vista === "apps") actualizar();
  }

  return { iniciar, actualizar };
}
