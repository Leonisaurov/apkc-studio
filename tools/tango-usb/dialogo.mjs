// Private host preview; does not import Tango or access USB on its own.
export function montarDialogoUsb({ contenedor, control }) {
  const doc = contenedor.ownerDocument;
  const nodo = (tipo, texto) => {
    const elemento = doc.createElement(tipo);
    if (texto) elemento.textContent = texto;
    return elemento;
  };
  const dialogo = nodo("dialog");
  dialogo.setAttribute("aria-label","Instalar APK por USB");
  const titulo = nodo("h2","Instalar APK por USB");
  const estado = nodo("p");
  estado.setAttribute("role","status");
  const detalle = nodo("dl");
  const valores = {};
  for (const [campo, rotulo] of [["dispositivo","Dispositivo"],["paquete","Paquete"],["sha256","Huella SHA-256"]]) {
    const valor = nodo("dd");
    valor.style.overflowWrap = "anywhere";
    valores[campo] = valor;
    detalle.append(nodo("dt",rotulo),valor);
  }
  const elegir = nodo("button","Elegir dispositivo");
  const instalar = nodo("button","Instalar APK");
  const salir = nodo("button","Cancelar");
  for (const boton of [elegir,instalar,salir]) boton.type = "button";
  dialogo.append(titulo,estado,detalle,elegir,instalar,salir);
  contenedor.append(dialogo);

  let revision = {};
  let artefacto, propuesta, estadoActual, origen;
  const incertidumbre = "No se pudo confirmar la instalación. Revisa el dispositivo antes de volver a intentarlo.";
  function mostrarEstado(fase, mensaje) {
    estadoActual = fase;
    estado.textContent = mensaje;
    elegir.hidden = fase !== "elegir";
    instalar.hidden = fase !== "confirmar";
    detalle.hidden = fase !== "confirmar";
    salir.textContent = fase === "resultado" ? "Cerrar" : fase === "instalando" ? "Dejar de esperar" : "Cancelar";
  }
  function cerrar() {
    revision = {};
    artefacto = propuesta = null;
    control.cerrar();
    if (dialogo.open) dialogo.close();
    origen?.focus();
    origen = null;
  }
  function salirDelFlujo() {
    if (estadoActual !== "instalando") { cerrar(); return; }
    // Tras aprobar, la operación puede haber llegado ya a Android. No prometer que
    // cerrar la sesión revierte el commit ni permitir que una respuesta tardía
    // sustituya el aviso.
    revision = {};
    artefacto = propuesta = null;
    control.cerrar();
    mostrarEstado("resultado",incertidumbre);
    salir.focus();
  }
  salir.addEventListener("click",salirDelFlujo);
  dialogo.addEventListener("cancel",evento=>{evento.preventDefault();salirDelFlujo();});

  elegir.addEventListener("click",async evento=>{
    if (estadoActual !== "elegir") return;
    const actual = revision;
    mostrarEstado("esperar","Esperando la autorización de Android…");
    salir.focus();
    try {
      const r = await control.seleccionar(evento);
      if (actual !== revision) return;
      if (r.estado !== "seleccionado") {
        mostrarEstado("elegir",r.estado === "no-disponible"
          ? "WebUSB no está disponible en este navegador."
          : r.estado === "cancelado" ? "No se eligió un dispositivo."
            : "No se pudo abrir el dispositivo. Vuélvelo a elegir.");
        elegir.focus();
        return;
      }
      void r.perdida.then(() => {
        if (actual !== revision || !["esperar", "confirmar"].includes(estadoActual)) return;
        revision = {};
        propuesta = null;
        control.cerrar();
        mostrarEstado("elegir","El dispositivo se desconectó. Vuelve a conectarlo y elígelo de nuevo.");
        elegir.focus();
      });
      const pin = await control.preparar(artefacto);
      if (actual !== revision) return;
      propuesta = pin;
      for (const campo of Object.keys(valores)) valores[campo].textContent = pin[campo];
      mostrarEstado("confirmar","Comprueba el dispositivo y la APK antes de instalar.");
      salir.focus();
    } catch {
      if (actual !== revision) return;
      control.cerrar();
      mostrarEstado("resultado","No se pudo preparar la APK verificada. No se instaló nada.");
      salir.focus();
    }
  });

  instalar.addEventListener("click",async evento=>{
    if (estadoActual !== "confirmar" || !propuesta) return;
    const actual = revision, pin = propuesta;
    propuesta = null;
    mostrarEstado("instalando","Esperando el resultado de Android…");
    salir.focus();
    let r;
    try { r = await control.confirmar(evento,pin); }
    catch { r = {estado:"no-confirmado"}; }
    if (actual !== revision) return;
    control.cerrar();
    mostrarEstado("resultado",r.estado === "instalado" ? "APK instalada."
      : r.estado === "no-confirmado" ? "No se pudo confirmar la instalación. No se reintentará automáticamente."
        : "No se instaló la APK.");
    salir.focus();
  });

  return Object.freeze({
    abrir(apkVerificada, disparador = doc.activeElement) {
      if (dialogo.open) cerrar();
      revision = {};
      artefacto = apkVerificada;
      propuesta = null;
      origen = disparador;
      mostrarEstado(apkVerificada ? "elegir" : "resultado",apkVerificada
        ? "Elige un dispositivo Android conectado por USB."
        : "Compila y verifica una APK antes de instalarla.");
      dialogo.showModal();
      salir.focus();
    },
    cerrar,
    destruir() { cerrar(); dialogo.remove(); },
  });
}
