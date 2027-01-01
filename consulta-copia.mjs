// Por defecto el visor solo lee. Abrir una copia editable es una acción explícita, independiente.
import { rutasProyecto } from "./almacen-proyectos.mjs";
import { abrirRegistroCopias, obtenerCopiaLista } from "./copia-proyecto-legacy.mjs";
import { leerCopiaVerificada } from "./migracion-proyectos.mjs";
import { prepararProyectoEditable } from "./proyecto-editable-opfs.mjs";
import { abrirLecturaDeProyecto } from "./lectura-proyecto-opfs.mjs";

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_TEXTO = 512 * 1024;

async function consultar(id) {
  if (!ID.test(id)) throw new Error("El enlace a la copia no es válido.");
  if (!navigator.locks || !navigator.storage?.getDirectory) throw new Error("Este navegador no puede consultar la copia local.");
  const registro = await abrirRegistroCopias();
  try {
    // Este candado es por copia; no retiene al editor de /proyecto. Un registro listo es inmutable.
    return await navigator.locks.request("apkc-studio:consulta-copia:" + id, {mode:"shared"}, async () => {
      const {identidad, huella} = await obtenerCopiaLista(registro, id);
      const {raiz} = rutasProyecto(identidad);
      const espacio = await navigator.storage.getDirectory();
      let carpeta = espacio;
      try {
        for (const segmento of raiz.slice(1).split("/")) carpeta = await carpeta.getDirectoryHandle(segmento);
      } catch (e) {
        if (e.name === "NotFoundError") throw new Error("La copia guardada no está en este navegador.");
        throw e;
      }
      const entradas = await leerCopiaVerificada({fs:abrirLecturaDeProyecto(raiz,carpeta), identidad, huella});
      return {identidad, entradas};
    });
  } finally { registro.cerrar(); }
}

const el = id => document.getElementById(id);
const estado = el("estado");
const archivos = el("archivos");
window.addEventListener("hashchange", () => {
  el("vista").hidden = true;
  el("titulo").textContent = "Copia guardada";
  el("paquete").textContent = "";
  estado.textContent = "Verificando la copia…";
  location.reload();
});
try {
  const {identidad, entradas} = await consultar(location.hash.slice(1));
  const ficheros = entradas.filter(([ruta]) => !ruta.endsWith("/"));
  el("titulo").textContent = identidad.nombre;
  el("paquete").textContent = identidad.package;
  const opciones = document.createDocumentFragment();
  for (const [ruta] of ficheros) {
    const opcion = document.createElement("option");
    opcion.value = ruta;
    opcion.textContent = ruta;
    opciones.append(opcion);
  }
  archivos.replaceChildren(opciones);
  archivos.value = "AndroidManifest.xml";
  const mapa = new Map(ficheros);
  function leerSeleccionado() {
    const bytes = mapa.get(archivos.value);
    const contenido = el("contenido");
    const aviso = el("archivo-aviso");
    contenido.hidden = true;
    contenido.textContent = "";
    aviso.textContent = "";
    if (!bytes) return;
    if (bytes.length > MAX_TEXTO) { aviso.textContent = "Este archivo es demasiado grande para mostrarlo aquí."; return; }
    try {
      const texto = new TextDecoder("utf-8", {fatal:true}).decode(bytes);
      if (texto.includes("\0")) throw new Error("No es texto.");
      contenido.textContent = texto;
      contenido.hidden = false;
    } catch { aviso.textContent = "Archivo binario o texto que no está en UTF-8."; }
  }
  archivos.addEventListener("change", leerSeleccionado);
  leerSeleccionado();
  const editar=el("editar-copia"), reintentar=el("recuperar-edicion");
  el("edicion").hidden=false;
  let reserva=null;
  async function abrirEdicion(reemplazarReserva) {
    if(editar.disabled) return;
    editar.disabled=reintentar.disabled=true;
    estado.textContent="Preparando el proyecto editable…";
    try {
      const proyecto=await prepararProyectoEditable(identidad.id,{reemplazarReserva});
      location.assign("./editor-copia.html#"+proyecto.identidad.id);
    } catch(e) {
      reserva=e?.reserva || null;
      reintentar.hidden=!reserva;
      estado.textContent=e?.message || "No se pudo preparar un proyecto editable.";
      editar.disabled=reintentar.disabled=false;
    }
  }
  editar.addEventListener("click",e=>{if(e.isTrusted) void abrirEdicion(undefined);});
  reintentar.addEventListener("click",e=>{if(e.isTrusted && reserva) void abrirEdicion(reserva);});
  el("vista").hidden = false;
  estado.textContent = ficheros.length + (ficheros.length === 1 ? " archivo verificado." : " archivos verificados.");
} catch (e) {
  estado.textContent = e?.message || "No se pudo comprobar la copia.";
}
