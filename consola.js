// La consola de apkc: colores ANSI, enlaces `ruta:línea` y el buffer que pinta la página.
// Vive aparte de pestana.js para que el editor no cargue con todo el orquestador.
import { htmlConfiable } from "./tt.js";

function textoHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Una salida de javac o del compilador trae `ruta:línea:`; en la consola es un enlace que abre
// el fichero y selecciona esa línea. Se aplica al texto ya escapado, así que las comillas de
// los atributos van como &quot; y no pueden romper el HTML.
const RE_SALTO = /\b(?:[A-Za-z]:[\\/]|https?:\/\/)?([A-Za-z0-9_][A-Za-z0-9_.\\/-]*\.(?:java|kt|xml)):(\d+)\b/g;
function rutaDeSalto(ruta) {
  const normal = ruta.replace(/\\/g, "/");
  const raiz = /(?:^|\/)(?:src|res)\//.exec(normal);
  if (!raiz) return "";                                // ruta ajena al proyecto: no se enlaza
  const destino = normal.slice(raiz.index + (normal[raiz.index] === "/" ? 1 : 0));
  return /(^|\/)\.\.(\/|$)/.test(destino) ? "" : destino;
}
function enlazarSalidas(html) {
  return html.replace(RE_SALTO, (todo, ruta, linea) => {
    const destino = rutaDeSalto(ruta);
    if (!destino) return todo;
    return '<a href="#" class="salto" data-ruta="' + destino + '" data-linea="' + linea + '">' + todo + "</a>";
  });
}

// La consola de apkc escribe colores ANSI (`\u001b[34m...\u001b[0m`). En un <pre> se veían
// los códigos crudos; aquí se convierten en spans con clase y el resto de secuencias CSI
// (borrar línea, mover cursor) se descartan. Los parámetros admiten `;` y `:` para que las
// secuencias extendidas (`38:2::r:g:b`, `38;5;n`) se consuman enteras y no quede código crudo,
// aunque la paleta solo traduzca los colores básicos. Es puro para probarlo en node.
// Una OSC (por ejemplo el título del terminal) termina con BEL o ST. Si acaba el trozo sin
// terminador se descarta hasta el salto de línea: dejar el ESC crudo ensucia el <pre> y la regex
// CSI podría teñir el payload como si fuera salida.
const RE_OSC = /\u001b\](?:[^\u0007\u001b]|\u001b(?!\\))*?(?:\u0007|\u001b\\|$)/gm;
function consolaHtml(texto) {
  const limpio = String(texto).replace(/\r\n/g, "\n").replace(/\r/g, "\n")
    .replace(RE_OSC, "");
  const patron = /\u001b\[([0-9;?:]*)([A-Za-z])/g;
  let salida = "", desde = 0, clases = [];
  const anadir = (c) => { if (!clases.includes(c)) clases.push(c); };
  const quitar = (...cs) => { clases = clases.filter((c) => !cs.includes(c)); };
  const color = (prefijo, n) => {
    quitar(...clases.filter((c) => c.startsWith(prefijo)));
    anadir(prefijo + n);
  };
  const envolver = (trozo) => {
    if (!trozo) return "";
    const html = enlazarSalidas(textoHtml(trozo));
    return clases.length ? '<span class="' + clases.join(" ") + '">' + html + "</span>" : html;
  };
  let m;
  while ((m = patron.exec(limpio))) {
    salida += envolver(limpio.slice(desde, m.index));
    desde = patron.lastIndex;
    if (m[2] !== "m") continue;                       // otra CSI: no se pinta
    const codigos = m[1] === "" ? [0]
      : m[1].split(/[;:]/).filter((x) => x !== "").map((x) => Number(x) || 0);
    for (let i = 0; i < codigos.length; i++) {
      const c = codigos[i];
      if (c === 0) clases = [];
      else if (c === 1) anadir("consola-fuerte");
      else if (c === 2) anadir("consola-tenue");
      else if (c === 3) anadir("consola-cursiva");
      else if (c === 4) anadir("consola-subrayado");
      else if (c === 22) quitar("consola-fuerte", "consola-tenue");
      else if (c === 23) quitar("consola-cursiva");
      else if (c === 24) quitar("consola-subrayado");
      else if (c === 39) quitar(...clases.filter((x) => x.startsWith("consola-fg-")));
      else if (c === 49) quitar(...clases.filter((x) => x.startsWith("consola-bg-")));
      else if (c >= 30 && c <= 37) color("consola-fg-", c - 30);
      else if (c >= 90 && c <= 97) color("consola-fg-", c - 90 + 8);
      else if (c >= 40 && c <= 47) color("consola-bg-", c - 40);
      else if (c >= 100 && c <= 107) color("consola-bg-", c - 100 + 8);
      else if (c === 38 || c === 48) {
        // colores extendidos (256 colores o RGB, con `;` o con `:`): se descarta la secuencia
        // completa sin teñir, porque aquí solo hay clases para la paleta básica de 16 colores.
        // Se apaga antes el color básico anterior, como haría un ESC[0m de ese canal: apagar
        // todo sería quitar también la negrita o la cursiva, que sí tienen clase propia.
        quitar(...clases.filter((x) => x.startsWith(c === 38 ? "consola-fg-" : "consola-bg-")));
        const modo = codigos[i + 1];
        if (modo === 5) i += 2;                       // 38;5;n o 38:5:n
        else if (modo === 2) i += 4;                  // 38;2;r;g;b o 38:2::r:g:b
      }
    }
  }
  salida += envolver(limpio.slice(desde));
  return salida;
}

// Las operaciones con OPFS (leer un apk para el blob, sacar un jar de 26 MB o abrir un
// fichero grande) no son la compilación, pero tardan y antes no decían nada. Se muestra un
// velo con una rueda solo si pasan de 120 ms, para no parpadear en las rápidas.
// Las operaciones pueden solaparse (abrir un fichero dentro de empaquetar, por ejemplo). Un id
// único retiraba el velo en cuanto terminaba la última, aunque siguiera otra en curso: ahora se
// cuenta la profundidad. Solo la operación más externa programa el temporizador y conserva su
// texto, de modo que un hijo no cambia el aviso ni esconde el velo antes de tiempo.
let profundidadCarga = 0;
let textoCarga = "";
let temporizadorCarga = null;
function mostrarCarga(texto) {
  const velo = document.getElementById("cargando");
  const aviso = document.getElementById("cargando-texto");
  if (aviso) aviso.textContent = texto;
  if (velo) velo.hidden = false;
}
function ocultarCarga() {
  const velo = document.getElementById("cargando");
  if (velo) velo.hidden = true;
}
async function conCarga(texto, tarea) {
  if (profundidadCarga === 0) {
    textoCarga = texto;
    temporizadorCarga = setTimeout(() => {
      if (profundidadCarga > 0) mostrarCarga(textoCarga);
    }, 120);
  }
  profundidadCarga++;
  try {
    return await tarea();
  } finally {
    profundidadCarga--;
    if (profundidadCarga === 0) {
      clearTimeout(temporizadorCarga);
      temporizadorCarga = null;
      ocultarCarga();
    }
  }
}

const LIMITE_CONSOLA = 300000;
// Secuencia completa que empieza en el corte. Si el recorte cae dentro de un SGR, conservar la
// secuencia entera en vez de soltar su cola (`1m`) como texto; el exceso se quita del final para
// que el buffer siga midiendo como mucho LIMITE_CONSOLA y no se pierda el color del resto.
const RE_SECUENCIA = /^\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?:]*[A-Za-z]|\][^\n]*)/;
function recortarConsola(texto) {
  if (texto.length <= LIMITE_CONSOLA) return texto;
  let inicio = texto.length - LIMITE_CONSOLA;
  const anterior = texto.lastIndexOf("\u001b", inicio - 1);
  if (anterior >= 0) {
    const secuencia = RE_SECUENCIA.exec(texto.slice(anterior));
    if (secuencia && anterior + secuencia[0].length > inicio) inicio = anterior;
  }
  return texto.slice(inicio, inicio + LIMITE_CONSOLA);
}
const CONSOLA = {
  texto: "",
  escribir(trozo) {
    this.texto = recortarConsola(this.texto + String(trozo));
    pintarConsola();
  },
};

// Preferencia de visibilidad de consola para HotSwap. Las compilaciones normales conservan
// siempre el comportamiento del panel de compilación.
const CLAVE_CONSOLA_HOTSWAP = "apkc-studio/hotswap/consola-v1";
const MODOS_CONSOLA_HOTSWAP = ["solo-errores", "siempre", "manual"];
const MODO_CONSOLA_HOTSWAP_INICIAL = "solo-errores";
function normalizarModoConsolaHotSwap(valor) {
  const texto = String(valor == null ? "" : valor);
  return MODOS_CONSOLA_HOTSWAP.includes(texto) ? texto : MODO_CONSOLA_HOTSWAP_INICIAL;
}
function leerModoConsolaHotSwap(almacen) {
  try {
    const storage = almacen || (typeof localStorage === "undefined" ? null : localStorage);
    return normalizarModoConsolaHotSwap(storage && storage.getItem(CLAVE_CONSOLA_HOTSWAP));
  } catch (e) {
    return MODO_CONSOLA_HOTSWAP_INICIAL;
  }
}
function guardarModoConsolaHotSwap(valor, almacen) {
  const modo = normalizarModoConsolaHotSwap(valor);
  try {
    const storage = almacen || (typeof localStorage === "undefined" ? null : localStorage);
    if (!storage || typeof storage.setItem !== "function") return false;
    storage.setItem(CLAVE_CONSOLA_HOTSWAP, modo);
    return true;
  } catch (e) {
    return false;
  }
}
function mostrarConsolaHotSwapAlInicio(modo) {
  return normalizarModoConsolaHotSwap(modo) === "siempre";
}
function mostrarConsolaHotSwapAlTerminar(modo, fallo) {
  const seleccionado = normalizarModoConsolaHotSwap(modo);
  return seleccionado === "siempre" || (seleccionado === "solo-errores" && !!fallo);
}

function pintarConsola() {
  const cuadro = document.getElementById("consola-pestana");
  if (!cuadro) return;
  // Solo se sigue al final si el usuario ya estaba ahí: desplazarse a mano para leer una línea
  // anterior no debe verse arrastrado por el siguiente trozo de salida. La tolerancia cubre el
  // redondeo de `scrollHeight` y `clientHeight` en los motores que usan fracciones de píxel.
  const alFinal = cuadro.scrollHeight - cuadro.scrollTop - cuadro.clientHeight <= 2;
  cuadro.innerHTML = htmlConfiable(consolaHtml(CONSOLA.texto));
  if (alFinal) cuadro.scrollTop = cuadro.scrollHeight;
}

export { textoHtml, consolaHtml, enlazarSalidas, mostrarCarga, ocultarCarga, conCarga,
  CONSOLA, pintarConsola, CLAVE_CONSOLA_HOTSWAP, leerModoConsolaHotSwap,
  guardarModoConsolaHotSwap, mostrarConsolaHotSwapAlInicio,
  mostrarConsolaHotSwapAlTerminar };
