// Buffer de la consola tipo LogCat de la pestaña. Vive aparte de `consola.js` para no tocar los
// colores ANSI, los enlaces `ruta:línea` ni el velo de carga: aquí solo se acumulan entradas con
// nivel y tiempo relativo, y el DOM se pinta siempre desde este buffer. No depende del DOM, así que
// se prueba en node sin navegador (`prueba-buffer.mjs`).

const MAX_ENTRADAS = 1200;
const MAX_TEXTO = 4000;
const MAX_ERRORES = 20;

let t0 = 0;
let generacion = 1;
let proximoN = 1;
let retiradasPrevias = 0;
let buffer = [];
let clavesDeEstaEjecucion = new Set();
let marcaUltimoReinicio = 1;

function ahora() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now() : Date.now();
}

function nivelDe(nivel) {
  const n = String(nivel || "").toUpperCase();
  if (n === "WARN" || n === "AVISO") return "WARN";
  if (n === "ERROR" || n === "PELIGRO") return "ERROR";
  return "INFO";
}

function nuevaEntrada(campos) {
  const n = proximoN++;
  const registradoEn = ahora();
  const base = campos.claveBase || ("libre:" + n);
  return {
    n,
    generacion,
    nivel: campos.nivel || "INFO",
    origen: campos.origen || "",
    texto: campos.texto || "",
    tMs: Math.round(registradoEn - t0),
    registradoEn,
    canal: campos.canal || "registro",
    claveBase: base,
    clave: base + "@G" + generacion,
    separador: campos.separador === true,
    retiradas: campos.retiradas === true,
    conservar: campos.conservar === true || campos.separador === true || campos.retiradas === true,
    clase: campos.clase || "",
    secuencia: campos.secuencia || 0,
    fidelidad: campos.fidelidad === true,
  };
}

// Se recorta por la cabeza: se conserva la cola reciente, los separadores y los últimos errores.
// La fila de retiradas se rehace en cada corte para que no haya más de una en el buffer.
function recortar() {
  const conservar = new Set();
  let errores = 0;
  for (let i = buffer.length - 1; i >= 0; i--) {
    const entrada = buffer[i];
    if (entrada.conservar) conservar.add(entrada);
    else if (entrada.nivel === "ERROR" && errores < MAX_ERRORES) {
      conservar.add(entrada);
      errores++;
    }
  }
  const sobrantes = buffer.length - MAX_ENTRADAS + 1;
  if (sobrantes <= 0) return;
  const descartar = new Set();
  let quitadas = 0;
  for (const entrada of buffer) {
    if (quitadas >= sobrantes) break;
    if (conservar.has(entrada)) continue;
    descartar.add(entrada);
    quitadas++;
  }
  if (!quitadas) return;
  retiradasPrevias += quitadas;
  const marca = nuevaEntrada({
    nivel: "INFO",
    texto: "⋯ " + retiradasPrevias + " líneas anteriores retiradas ⋯",
    canal: "ambos",
    claveBase: "retiradas",
    retiradas: true,
  });
  buffer = [marca, ...buffer.filter((entrada) => !descartar.has(entrada) && !entrada.retiradas)];
}

function insertar(entrada, dedupe) {
  if (dedupe) {
    if (clavesDeEstaEjecucion.has(entrada.clave)) return null;
    clavesDeEstaEjecucion.add(entrada.clave);
  }
  buffer.push(entrada);
  if (buffer.length > MAX_ENTRADAS) recortar();
  return entrada;
}

export function iniciarRegistro() {
  t0 = ahora();
  generacion = 1;
  proximoN = 1;
  retiradasPrevias = 0;
  buffer = [];
  clavesDeEstaEjecucion = new Set();
  marcaUltimoReinicio = 1;
}

export function generacionActual() {
  return generacion;
}

// Vacía el conjunto de dedupe y toma la marca de corte. No borra entradas: el historial sigue en
// el buffer y `entradas({desdeUltimoReinicio:true})` sirve para pintar solo el arranque actual.
export function reiniciarDedupe() {
  clavesDeEstaEjecucion = new Set();
  marcaUltimoReinicio = proximoN;
}

export function siguienteSesion(motivo) {
  generacion++;
  // La marca se toma antes del separador para que este pertenezca al arranque que abre.
  reiniciarDedupe();
  const entrada = nuevaEntrada({
    nivel: "INFO",
    texto: "── sesión " + generacion + " · " + (String(motivo || "nueva ejecución")) + " ──",
    canal: "ambos",
    claveBase: "sesion:" + generacion,
    separador: true,
  });
  insertar(entrada, false);
  return generacion;
}

export function registrarEvento(nivel, origen, texto, opciones = {}) {
  const canales = opciones.espejoConsola ? ["registro", "consola"] : [opciones.canal || "registro"];
  const salidas = [];
  for (const canal of canales) {
    const base = (opciones.claveBase || opciones.clave || "libre") +
      (canales.length > 1 ? ":" + canal : "");
    const entrada = nuevaEntrada({
      nivel: nivelDe(nivel),
      origen: String(origen == null ? "" : origen),
      texto: String(texto == null ? "" : texto).slice(0, MAX_TEXTO),
      canal,
      claveBase: base,
      clase: opciones.clase,
      secuencia: opciones.secuencia,
      fidelidad: opciones.fidelidad === true,
    });
    const puesta = insertar(entrada, true);
    if (puesta) salidas.push(puesta);
  }
  return salidas[0] || null;
}

export function entradas(filtro = {}) {
  const { canal, nivel, desde, desdeUltimoReinicio } = filtro;
  return buffer.filter((entrada) => {
    if (canal && entradasDelCanal(entrada, canal) === false) return false;
    if (nivel && entrada.nivel !== nivel) return false;
    if (typeof desde === "number" && entrada.n < desde) return false;
    if (desdeUltimoReinicio && entrada.n < marcaUltimoReinicio) return false;
    return true;
  });
}

function entradasDelCanal(entrada, canal) {
  return entrada.canal === canal || entrada.canal === "ambos";
}

export function hayErrorReciente(ms) {
  const limite = Number(ms) || 0;
  const instante = ahora();
  return buffer.some((entrada) => entrada.nivel === "ERROR" && instante - entrada.registradoEn <= limite);
}

export function formatoTiempo(tMs) {
  const segundos = Math.max(0, Number(tMs) || 0) / 1000;
  return "+" + segundos.toFixed(1) + " s";
}
