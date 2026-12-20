// Paleta Ctrl+Mayús+P: usa las mismas acciones existentes y consulta su
// disponibilidad en el registro, sin duplicar guardado, build ni firma.
import { PROYECTO, DOCUMENTOS, estadoPestana, documentoActivo, guardar, compilarDelTodo, firmar } from "./pestana.js";
import { coincideAtajo, crearRegistroComandos } from "./workspace-comandos.mjs";

(() => {
  const caja = document.getElementById("paleta");
  const entrada = document.getElementById("paleta-buscar");
  const lista = document.getElementById("paleta-lista");
  if (!caja || !entrada || !lista) return;

  function vista(nombre, id) {
    const boton = document.querySelector('[data-vista="' + nombre + '"]');
    if (boton) boton.click();
    const control = document.getElementById(id);
    if (control) { control.focus(); if (typeof control.click === "function") control.click(); }
  }

  const generaciones = new WeakMap();
  let siguienteGeneracion = 0;
  function contexto() {
    const activo = documentoActivo();
    // Un búfer sin pestaña también se puede guardar: la acción existente pide
    // nombre. La lista cambia de objeto al reemplazar el proyecto actual.
    const identidad = activo || DOCUMENTOS.lista;
    if (!generaciones.has(identidad)) generaciones.set(identidad, ++siguienteGeneracion);
    return {
      documento: {
        proyecto: PROYECTO,
        ruta: activo?.ruta || estadoPestana.ruta || "(sin nombre)",
        generacion: generaciones.get(identidad),
      },
      soloLectura: activo?.soloLectura === true,
    };
  }

  const ACCIONES = [
    { id: "editor.abrir", etiqueta: "Abrir fichero", pista: "Enfoca el filtro del árbol del proyecto",
      ejecutar: () => vista("pestana", "filtro-arbol") },
    { id: "editor.guardar", etiqueta: "Guardar fichero", pista: "Ctrl+S", documento: true,
      razon: c => c.soloLectura ? "El documento es de solo lectura." : "",
      ejecutar: ({ sigueActivo }) => sigueActivo() && guardar() },
    { id: "proyecto.abrir", etiqueta: "Abrir proyecto", pista: "Abre un proyecto editable en otra pestaña",
      ejecutar: () => document.getElementById("proyectos-abrir-barra")?.click() },
    { id: "proyecto.compilar", etiqueta: "Compilar APK", pista: "Guarda la clave, compila y verifica",
      ejecutar: () => compilarDelTodo() },
    { id: "apk.firmar", etiqueta: "Firmar otra APK", pista: "Firma un paquete que ya existe",
      ejecutar: () => firmar() },
    { id: "ajustes.tema", etiqueta: "Cambiar tema", pista: "Selector de tema de la interfaz",
      ejecutar: () => vista("crear", "tema-ui") },
    { id: "ajustes.idioma", etiqueta: "Cambiar idioma", pista: "Selector de idioma de la página",
      ejecutar: () => vista("crear", "idioma-ui") },
  ];
  const registro = crearRegistroComandos(ACCIONES, { leerContexto: contexto });
  const pistas = new Map(ACCIONES.map(({ id, pista }) => [id, pista]));
  const atajoPaleta = { tecla: "p", principal: true, mayus: true, enEditable: true };

  let visibles = [];
  let activa = 0;
  let seleccion = null;

  entrada.setAttribute("role", "combobox");
  entrada.setAttribute("aria-controls", lista.id);
  entrada.setAttribute("aria-autocomplete", "list");
  entrada.setAttribute("aria-expanded", "false");

  function pintar() {
    const q = entrada.value.trim().toLocaleLowerCase();
    visibles = registro.listar().filter(a =>
      (a.etiqueta + " " + pistas.get(a.id)).toLocaleLowerCase().includes(q));
    if (activa >= visibles.length) activa = 0;
    lista.textContent = "";
    entrada.removeAttribute("aria-activedescendant");
    if (!visibles.length) {
      const vacia = document.createElement("li");
      vacia.className = "paleta-vacia";
      vacia.textContent = "Ningún comando coincide.";
      lista.appendChild(vacia);
      return;
    }
    const abrirSeleccion = seleccion;
    visibles.forEach((accion, i) => {
      const item = document.createElement("li");
      item.setAttribute("role", "presentation");
      const boton = document.createElement("button");
      boton.type = "button";
      boton.id = "comando-" + accion.id;
      boton.tabIndex = -1;
      boton.className = "paleta-opcion" + (i === activa ? " activa" : "");
      boton.setAttribute("role", "option");
      boton.setAttribute("aria-selected", String(i === activa));
      boton.setAttribute("aria-disabled", String(!accion.habilitado));
      boton.appendChild(document.createTextNode(accion.etiqueta));
      const pista = document.createElement("small");
      pista.textContent = accion.razon || pistas.get(accion.id);
      boton.appendChild(pista);
      boton.addEventListener("click", () => {
        if (boton.isConnected && lista.contains(boton)) void elegir(accion, abrirSeleccion);
      });
      item.appendChild(boton);
      lista.appendChild(item);
      if (i === activa) entrada.setAttribute("aria-activedescendant", boton.id);
    });
  }

  function abrir() {
    seleccion = { documento: contexto().documento, foco: document.activeElement };
    caja.hidden = false;
    entrada.value = "";
    activa = 0;
    entrada.setAttribute("aria-expanded", "true");
    pintar();
    entrada.focus();
  }

  function cerrar() {
    const foco = seleccion?.foco;
    seleccion = null;
    caja.hidden = true;
    lista.textContent = "";
    entrada.removeAttribute("aria-activedescendant");
    entrada.setAttribute("aria-expanded", "false");
    if (foco?.isConnected && typeof foco.focus === "function") foco.focus({ preventScroll: true });
  }

  function aviso(mensaje) {
    const estado = document.getElementById("estado-pestana");
    if (estado) estado.textContent = "no se pudo ejecutar: " + mensaje;
  }

  async function elegir(accion, prevista) {
    // Un nodo ya retirado (o de otra apertura) no puede ejecutar un comando.
    if (!prevista || prevista !== seleccion || caja.hidden || !accion.habilitado) return;
    cerrar();
    try {
      const r = await registro.ejecutar(accion.id, { documento: prevista.documento });
      if (!r.ok) aviso(r.razon);
    } catch (e) {
      aviso((e && e.message) || e);
    }
  }

  entrada.addEventListener("input", () => { activa = 0; pintar(); });
  caja.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); cerrar(); return; }
    if (e.key === "Tab") { e.preventDefault(); entrada.focus(); return; }
    if (e.target !== entrada) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!visibles.length) return;
      activa = (activa + (e.key === "ArrowDown" ? 1 : -1) + visibles.length) % visibles.length;
      pintar();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (visibles[activa]) void elegir(visibles[activa], seleccion);
    }
  });
  caja.addEventListener("click", (e) => { if (e.target === caja) cerrar(); });

  // Conserva el atajo deliberado desde el editor; no toma Ctrl+P ni la
  // composición del IME. En captura gana solo sobre ese atajo de la paleta.
  document.addEventListener("keydown", (e) => {
    if (document.getElementById("selector-proyectos")?.open || !coincideAtajo(e, atajoPaleta)) return;
    e.preventDefault();
    e.stopPropagation();
    if (caja.hidden) abrir(); else cerrar();
  }, true);
})();
