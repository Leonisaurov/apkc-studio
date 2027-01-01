// El diálogo nunca monta un proyecto, guarda un borrador ni ejecuta una importación.
import { abrirRegistroCopias, crearCopiaProyectoLegacy } from "./copia-proyecto-legacy.mjs";
import { prepararProyectoEditable } from "./proyecto-editable-opfs.mjs";

export function conectarPanelCopias({ fs, generacionActual, datosGuardados, descargar,
  doc = globalThis.document } = {}) {
  const el = id => doc?.getElementById(id);
  const abrir=el("abrir-copias-proyecto"), dialogo=el("copias-proyecto");
  if (!abrir || !dialogo) return;
  const nombre=el("copias-nombre"), detalle=el("copias-detalle"), revisar=el("copias-revisar"),
    confirmar=el("copias-confirmar"), cerrar=el("copias-cerrar"), estado=el("copias-estado"),
    lista=el("copias-lista"), vacio=el("copias-vacio");
  let ocupado = false, registro = null, servicio = null, ticket = null, foco = null;

  function actualizarBotones() {
    const habilitada = !ocupado && !!servicio;
    nombre.disabled = !habilitada;
    revisar.disabled = !habilitada;
    confirmar.disabled = !habilitada || !ticket || ticket.estado === "lista";
    cerrar.disabled = ocupado;
    for (const boton of lista.querySelectorAll("button")) boton.disabled = !habilitada;
    dialogo.setAttribute("aria-busy", String(ocupado));
  }
  function invalidar() {
    ticket = null;
    detalle.hidden = true;
    confirmar.textContent = "Guardar copia";
    actualizarBotones();
  }
  async function dibujarLista() {
    const modelos = await servicio.listar();
    lista.replaceChildren();
    vacio.hidden = modelos.length > 0;
    for (const modelo of modelos) {
      const item = doc.createElement("li");
      const etiqueta = doc.createElement("span");
      etiqueta.textContent = modelo.nombre + " · " + modelo.package;
      const boton = doc.createElement("button");
      boton.type = "button";
      boton.textContent = "Descargar ZIP";
      boton.setAttribute("aria-label", "Descargar ZIP de " + modelo.nombre);
      boton.addEventListener("click", e => {
        if (!e.isTrusted) return;
        void conEstado("Verificando copia…", async () => {
          const zip = await servicio.empaquetar(modelo.id);
          descargar(zip.nombre, zip.bytes, "application/zip");
          estado.textContent = "Descarga lista.";
        });
      });
      const acciones = doc.createElement("div");
      acciones.className = "copias-acciones";
      const consultar = doc.createElement("a");
      consultar.href = "./consulta-copia.html#" + modelo.id;
      consultar.target = "_blank";
      consultar.rel = "noopener";
      consultar.textContent = "Ver en otra pestaña";
      consultar.setAttribute("aria-label", "Ver " + modelo.nombre + " en otra pestaña");
      const abrir = doc.createElement("button");
      abrir.type = "button";
      abrir.textContent = "Abrir copia editable";
      abrir.setAttribute("aria-label", "Abrir la copia editable de " + modelo.nombre);
      abrir.addEventListener("click", e => {
        if (!e.isTrusted) return;
        // Reservar la pestaña en el gesto de la persona antes del trabajo OPFS/IndexedDB.
        const destino = globalThis.open("about:blank", "_blank");
        if (!destino) {
          estado.textContent = "El navegador bloqueó la pestaña nueva. Permite ventanas para abrir la copia.";
          return;
        }
        // Keep the reserved browsing context for navigation, then sever the opener edge.
        try { destino.opener = null; } catch { destino.close(); return; }
        void conEstado("Preparando una raíz editable independiente…", async () => {
          try {
            const contexto = await prepararProyectoEditable(modelo.id);
            destino.location.replace("./editor-copia.html#" + contexto.identidad.id);
            estado.textContent = "Copia abierta en una pestaña independiente.";
          } catch (error) {
            destino.close();
            throw error;
          }
        });
      });
      acciones.append(consultar, abrir, boton);
      item.append(etiqueta, acciones);
      lista.append(item);
    }
  }
  async function conEstado(mensaje, tarea) {
    if (ocupado) return;
    ocupado = true;
    actualizarBotones();
    estado.textContent = mensaje;
    try { await tarea(); }
    catch (e) {
      const base=e?.message || "No se terminó la operación.";
      estado.textContent=e?.reserva
        ? base+" La reserva quedó pendiente y no se publica; repite la operación para crear otra identidad segura."
        : base;
    }
    finally { ocupado = false; actualizarBotones(); }
  }

  abrir.addEventListener("click", e => {
    if (!e.isTrusted || dialogo.open) return;
    foco = abrir.closest("details")?.querySelector("summary") || abrir;
    abrir.closest("details")?.removeAttribute("open");
    nombre.value = "";
    invalidar();
    lista.replaceChildren();
    vacio.hidden = true;
    dialogo.showModal();
    el("copias-proyecto-titulo")?.setAttribute("tabindex", "-1");
    el("copias-proyecto-titulo")?.focus();
    void conEstado("Leyendo copias guardadas…", async () => {
      if (typeof globalThis.navigator?.storage?.getDirectory !== "function" ||
          typeof globalThis.navigator?.locks?.request !== "function" || !globalThis.indexedDB) {
        // No abrir ni reservar nada si el navegador no ofrece almacenamiento aislado.
        estado.textContent = "Este navegador no ofrece el almacenamiento local (OPFS), IndexedDB o los bloqueos necesarios para copias independientes. No se modificó ningún proyecto.";
        return;
      }
      registro = await abrirRegistroCopias();
      servicio = crearCopiaProyectoLegacy({ fs, registro, generacionActual });
      await dibujarLista();
      estado.textContent = "";
    });
  });
  nombre.addEventListener("input", invalidar);
  revisar.addEventListener("click", e => {
    if (!e.isTrusted || !servicio) return;
    invalidar();
    void conEstado("Leyendo la versión guardada…", async () => {
      ticket = await servicio.preparar(xml => datosGuardados(xml, nombre.value.trim()));
      const fmt = new Intl.NumberFormat(doc.documentElement.lang || "es");
      detalle.textContent = ticket.identidad.nombre + " · " + ticket.identidad.package + " · " +
        fmt.format(ticket.ficheros) + " archivos · " + fmt.format(ticket.bytes) + " bytes";
      detalle.hidden = false;
      confirmar.textContent = ticket.estado === "pendiente" ? "Retomar copia" : "Guardar copia";
      estado.textContent = ticket.estado === "lista" ? "Ya existe una copia de esta versión." :
        "Revisa los datos y confirma para guardar la copia.";
    });
  });
  confirmar.addEventListener("click", e => {
    if (!e.isTrusted || !ticket || !servicio) return;
    void conEstado("Guardando una copia del proyecto…", async () => {
      try {
        const resultado = await servicio.confirmar(ticket);
        invalidar();
        await dibujarLista();
        estado.textContent = resultado.estado === "ya-registrada" ? "La copia ya estaba guardada." : "Copia guardada.";
      } catch (e) {
        invalidar();
        throw e;
      }
    });
  });
  function liberarPanel() {
    if (dialogo.open) return;
    registro?.cerrar();
    servicio = registro = ticket = null;
    const destino = foco;
    foco = null;
    destino?.focus();
  }
  function cerrarPanel() {
    if (ocupado || !dialogo.open) return;
    dialogo.close();
    liberarPanel();
  }
  cerrar.addEventListener("click", cerrarPanel);
  dialogo.addEventListener("cancel", e => { e.preventDefault(); cerrarPanel(); });
  dialogo.addEventListener("close", liberarPanel);
}
