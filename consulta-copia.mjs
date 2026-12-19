// Esta entrada no arranca Studio, Wasm ni el editor. El único acceso a OPFS es de lectura.
import { rutasProyecto } from "./almacen-proyectos.mjs";
import { abrirRegistroCopias, obtenerCopiaLista } from "./copia-proyecto-legacy.mjs";
import { leerCopiaVerificada } from "./migracion-proyectos.mjs";

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_LECTURA = 32 * 1024 * 1024;
const MAX_NODOS = 10000;
const MAX_TEXTO = 512 * 1024;

function soloLectura(raiz, directorio) {
  let nodos = [], ficheros = new Map(), total = 0;
  return Object.freeze({
    async refrescar(ruta) {
      if (ruta !== raiz) throw new TypeError("Raíz de copia incorrecta.");
      nodos = [{ruta:raiz,dir:true}];
      ficheros = new Map();
      total = 0;
      const pendientes = [[raiz, directorio]];
      while (pendientes.length) {
        const [base, carpeta] = pendientes.pop();
        for await (const entrada of carpeta.values()) {
          if (nodos.length >= MAX_NODOS) throw new Error("Hay demasiados archivos para la vista previa. Usa Descargar ZIP.");
          const ruta = base + "/" + entrada.name;
          const dir = entrada.kind === "directory";
          nodos.push({ruta,dir});
          if (dir) pendientes.push([ruta, entrada]);
          else ficheros.set(ruta, entrada);
        }
      }
      return {tipo:"refrescado"};
    },
    arbol: () => ({nodos}),
    async leer(ruta) {
      const entrada = ficheros.get(ruta);
      if (!entrada) return {bytes:null};
      const archivo = await entrada.getFile();
      total += archivo.size;
      if (total > MAX_LECTURA) throw new Error("La copia supera 32 MiB para la vista previa. Usa Descargar ZIP.");
      return {bytes:await archivo.arrayBuffer()};
    },
  });
}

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
      const entradas = await leerCopiaVerificada({fs:soloLectura(raiz,carpeta), identidad, huella});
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
  el("vista").hidden = false;
  estado.textContent = ficheros.length + (ficheros.length === 1 ? " archivo verificado." : " archivos verificados.");
} catch (e) {
  estado.textContent = e?.message || "No se pudo comprobar la copia.";
}
