// Visor de solo lectura de los recursos del proyecto: imágenes de mapa de bits, SVG y los XML de
// `res/drawable*`. No edita, no escribe OPFS y no conoce el undo tree: solo clasifica bytes que ya
// leyó la pestaña y pinta un modelo efímero en un canvas. Las decisiones son puras para poder
// falsarlas en node sin navegador; la pintura usa canvas 2D y admite un lienzo simulado en la
// prueba. Un recurso que no se entiende se dice «sin interpretación», nunca se muestra como bytes
// en un <pre>.
//
// El orden de clasificación importa: la magia del PNG (y del JPEG, WebP, GIF y BMP) y la raíz
// `<svg>` o `<shape>` se deciden ANTES de mirar si hay un byte NUL. El viejo veto de
// `pestana.js` («parece un binario; el editor solo abre texto») se deroga solo para los tipos que
// este módulo entiende; un `.apk`, un `.idsig` o un binario sin magia conocida sigue rechazándose.
//
// Las medidas son una aproximación declarada (dp≈px a 160 dpi), como la de `vista-xml.js`: esto
// sirve para DISTINGUIR una esquina redondeada o un gradiente, no para medir Android.

import { analizarXml, atributoLocal, decodificarEntidades } from "./vista-xml.js";

// Una entrada por raíz de drawable que sabemos reconocer. Añadir una forma nueva es añadir una
// entrada aquí y su caso en `prueba-visor-recurso.js`, sin tocar la ruta de apertura.
export const FORMAS = {
  shape: "rectangle",
  "layer-list": "capas",
  selector: "capas",
  vector: "sin-interpretacion",
  bitmap: "sin-interpretacion",
};

const EXTENSIONES_RASTER = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
};

function extensionDe(ruta) {
  const nombre = String(ruta || "").split("/").pop().toLowerCase();
  const m = /\.([a-z0-9]+)$/.exec(nombre);
  return m ? m[1] : "";
}

// La raíz del XML sin dejarse engañar por BOM, declaración, comentarios ni DOCTYPE (el mismo
// prólogo que acepta `pareceManifiesto()` en la pestaña). Devuelve el nombre local en minúsculas.
export function raizDe(texto) {
  let resto = textoDe(texto).replace(/^\uFEFF/, "");
  for (;;) {
    resto = resto.trimStart();
    if (resto.startsWith("<?xml")) {
      const fin = resto.indexOf("?>");
      if (fin < 0) return "";
      resto = resto.slice(fin + 2);
      continue;
    }
    if (resto.startsWith("<!--")) {
      const fin = resto.indexOf("-->");
      if (fin < 0) return "";
      resto = resto.slice(fin + 3);
      continue;
    }
    if (resto.slice(0, 9).toUpperCase() === "<!DOCTYPE") {
      const fin = resto.indexOf(">");
      if (fin < 0) return "";
      resto = resto.slice(fin + 1);
      continue;
    }
    break;
  }
  const m = /^<([A-Za-z_][\w.:-]*)/.exec(resto);
  return m ? m[1].split(":").pop().toLowerCase() : "";
}

function textoDe(bytes) {
  if (typeof bytes === "string") return bytes;
  if (bytes && typeof bytes.length === "number") {
    if (typeof TextDecoder === "function") return new TextDecoder().decode(bytes);
    let fuera = "";
    for (const b of bytes) fuera += String.fromCharCode(b);
    return fuera;
  }
  return "";
}

function magiaRaster(bytes) {
  const b = bytes && typeof bytes.length === "number" ? bytes : [];
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  if (b.length >= 6 && /^GIF8[79]a$/.test(String.fromCharCode(...b.slice(0, 6)))) return "image/gif";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  return null;
}

// Clasifica ANTES del veto NUL: magia/extensión para mapa de bits, raíz para SVG y drawable; solo
// después se mira el NUL. Un `.xml` normal, `.java` o `.txt` sin NUL sigue siendo texto.
export function clasificar(ruta, bytes) {
  const ext = extensionDe(ruta);
  const mimeMagia = magiaRaster(bytes);
  if (mimeMagia) return { tipo: "raster", mime: mimeMagia, razon: "magia del formato" };
  if (EXTENSIONES_RASTER[ext]) {
    return { tipo: "raster", mime: EXTENSIONES_RASTER[ext], razon: "extensión ." + ext };
  }
  const mimeSvg = /\.svgz?$/.test(ext) ? "image/svg+xml" : null;
  const texto = textoDe(bytes);
  const raiz = raizDe(texto);
  if (mimeSvg || raiz === "svg") {
    return { tipo: "svg", mime: "image/svg+xml", razon: raiz === "svg" ? "raíz <svg>" : "extensión .svg" };
  }
  // el drawable se decide por la ruta Y por la raíz: un layout con <shape> dentro no es un drawable
  if (/^\/proyecto\/res\/drawable[^/]*\/[^/]+\.xml$/i.test(String(ruta || "")) &&
      Object.prototype.hasOwnProperty.call(FORMAS, raiz)) {
    return { tipo: "drawable", mime: "application/xml", razon: "drawable <" + raiz + ">" };
  }
  if (bytes && typeof bytes.includes === "function" && bytes.includes(0)) {
    return { tipo: "binario", mime: "application/octet-stream", razon: "byte NUL sin magia conocida" };
  }
  return { tipo: "texto", mime: "text/plain; charset=utf-8", razon: "texto UTF-8" };
}

// Número de un atributo de Android: quita la unidad y descarta NaN e infinitos con el mismo
// criterio de `escalaPara` del editor (EDITOR.md:150-156). `radio` además descarta negativos.
function numero(valor, defecto) {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : defecto;
  const texto = String(valor == null ? "" : valor).trim().replace(/(dp|dip|sp|px|mm|in|pt)$/i, "");
  if (!texto) return defecto;
  const n = Number(texto);
  return Number.isFinite(n) ? n : defecto;
}
function radio(valor, defecto) {
  const n = numero(valor, defecto);
  return n < 0 ? defecto : n;
}

// `#RGB`, `#ARGB`, `#RRGGBB` y `#AARRGGBB` → `rgba(r,g,b,a)` para el canvas. Android pone la
// opacidad delante; el canvas la quiere detrás, por eso se reordenan los canales. `@color/nombre`
// se resuelve SOLO con el mapa que se pasa (leído de `res/values*/colors.xml` por la pestaña);
// este módulo no importa `previa-panel.js`, donde vive `coloresDelProyecto()`.
export function colorDeCanvas(valor, colores, profundidad = 0) {
  if (typeof valor !== "string") return null;
  let v = decodificarEntidades(valor).trim();
  if (/^@(?:android:)?color\//.test(v)) {
    if (profundidad >= 4) return null;
    const nombre = v.replace(/^@(?:android:)?color\//, "");
    const referido = colores && colores[nombre];
    return referido ? colorDeCanvas(referido, colores, profundidad + 1) : null;
  }
  if (!v.startsWith("#")) return null;
  v = v.slice(1);
  let r, g, b, a = 1;
  if (/^[0-9a-fA-F]{3}$/.test(v)) {
    r = parseInt(v[0] + v[0], 16); g = parseInt(v[1] + v[1], 16); b = parseInt(v[2] + v[2], 16);
  } else if (/^[0-9a-fA-F]{4}$/.test(v)) {
    a = parseInt(v[0] + v[0], 16) / 255;
    r = parseInt(v[1] + v[1], 16); g = parseInt(v[2] + v[2], 16); b = parseInt(v[3] + v[3], 16);
  } else if (/^[0-9a-fA-F]{6}$/.test(v)) {
    r = parseInt(v.slice(0, 2), 16); g = parseInt(v.slice(2, 4), 16); b = parseInt(v.slice(4, 6), 16);
  } else if (/^[0-9a-fA-F]{8}$/.test(v)) {
    a = parseInt(v.slice(0, 2), 16) / 255;
    r = parseInt(v.slice(2, 4), 16); g = parseInt(v.slice(4, 6), 16); b = parseInt(v.slice(6, 8), 16);
  } else return null;
  return "rgba(" + r + "," + g + "," + b + "," + a + ")";
}

// Los colores de `res/values*/colors.xml` como mapa `{nombre: valor}`. Puro: la pestaña solo lee
// el fichero de OPFS y le pasa el texto; aquí se reutilizan el parser y las entidades de
// `vista-xml.js` («vista-xml.js:55/:93/:175»).
export function coloresDeTexto(texto) {
  const mapa = {};
  let arbol;
  try { arbol = analizarXml(texto); } catch (e) { return mapa; }
  const recorrer = (nodo) => {
    if (!nodo || typeof nodo !== "object") return;
    if (nodo.nombre === "color") {
      // `atributoLocal` solo mira prefijos (`android:name`); en `colors.xml` el atributo va sin
      // prefijo, así que se lee directo y se mantiene el prefijo como respaldo.
      const nombre = (nodo.atributos && nodo.atributos.name) || atributoLocal(nodo.atributos, "name");
      const valor = (nodo.hijos || []).map((h) => h.texto || "").join("").trim();
      if (nombre && valor) mapa[nombre] = decodificarEntidades(valor);
    }
    for (const hijo of nodo.hijos || []) recorrer(hijo);
  };
  recorrer(arbol);
  return mapa;
}

function hijosDe(nodo) {
  return (nodo && nodo.hijos || []).filter((h) => h && h.nombre && h.nombre[0] !== "#");
}

function formaShape(nodo, modelo, colores) {
  const tipo = (atributoLocal(nodo.atributos, "shape") || "rectangle").toLowerCase();
  if (!["rectangle", "oval", "line", "ring"].includes(tipo)) {
    modelo.avisos.push("forma <shape " + tipo + "> sin interpretación");
    return modelo;
  }
  modelo.tipo = tipo;
  modelo.interpretado = true;
  for (const hijo of hijosDe(nodo)) {
    const a = hijo.atributos || {};
    switch (hijo.nombre) {
      case "solid": {
        const color = colorDeCanvas(atributoLocal(a, "color"), colores);
        if (color) modelo.solid = color;
        else modelo.avisos.push("solid con color no resuelto");
        break;
      }
      case "gradient": {
        const inicio = colorDeCanvas(atributoLocal(a, "startColor"), colores);
        const centro = colorDeCanvas(atributoLocal(a, "centerColor"), colores);
        const fin = colorDeCanvas(atributoLocal(a, "endColor"), colores);
        if (!inicio && !fin) modelo.avisos.push("gradient sin colores interpretables");
        else modelo.gradient = {
          tipo: (atributoLocal(a, "type") || "linear").toLowerCase(),
          angulo: numero(atributoLocal(a, "angle"), 0),
          inicio: inicio || centro || fin, centro, fin: fin || centro || inicio,
        };
        break;
      }
      case "corners": {
        const general = radio(atributoLocal(a, "radius"), 0);
        modelo.corners = {
          tl: radio(atributoLocal(a, "topLeftRadius"), general),
          tr: radio(atributoLocal(a, "topRightRadius"), general),
          br: radio(atributoLocal(a, "bottomRightRadius"), general),
          bl: radio(atributoLocal(a, "bottomLeftRadius"), general),
        };
        break;
      }
      case "stroke": {
        const color = colorDeCanvas(atributoLocal(a, "color"), colores);
        const ancho = radio(atributoLocal(a, "width"), 1);
        if (color) modelo.stroke = { color, ancho };
        else modelo.avisos.push("stroke con color no resuelto");
        break;
      }
      case "size": {
        modelo.caja = {
          ancho: radio(atributoLocal(a, "width"), 0),
          alto: radio(atributoLocal(a, "height"), 0),
        };
        break;
      }
      case "padding": {
        const general = radio(atributoLocal(a, "padding"), 0);
        modelo.padding = {
          izq: radio(atributoLocal(a, "left"), general),
          arr: radio(atributoLocal(a, "top"), general),
          der: radio(atributoLocal(a, "right"), general),
          abj: radio(atributoLocal(a, "bottom"), general),
        };
        break;
      }
      default:
        modelo.avisos.push("<" + hijo.nombre + "> sin interpretación");
    }
  }
  return modelo;
}

function formaCapas(nodo, modelo) {
  const hijos = hijosDe(nodo);
  modelo.capas = hijos.map((h) => h.nombre);
  modelo.interpretado = false;
  modelo.avisos.push("capas sin interpretar: " +
    (modelo.capas.length ? modelo.capas.join(", ") : "sin elementos"));
  return modelo;
}

function formaSinInterpretacion(nodo, modelo) {
  modelo.interpretado = false;
  modelo.avisos.push("<" + nodo.nombre + "> sin interpretación");
  return modelo;
}

const PINTORAS = {
  shape: formaShape,
  "layer-list": formaCapas,
  selector: formaCapas,
  vector: formaSinInterpretacion,
  bitmap: formaSinInterpretacion,
};

function modeloVacio() {
  return {
    ok: true, forma: "", tipo: "", interpretado: false, avisos: [],
    caja: { ancho: 0, alto: 0 }, padding: { izq: 0, arr: 0, der: 0, abj: 0 },
    solid: null, gradient: null, corners: null, stroke: null, capas: [],
  };
}

// Convierte el XML en un modelo efímero. La raíz se resuelve con `analizarXml` de vista-xml.js;
// un XML a medias devuelve `{ok:false}` con el error en vez de inventar un dibujo.
export function modeloDeDrawable(texto, colores = {}) {
  const modelo = modeloVacio();
  let arbol;
  try { arbol = analizarXml(texto); } catch (e) {
    return { ...modelo, ok: false, error: e && e.message ? e.message : String(e) };
  }
  // `analizarXml` devuelve ya el elemento raíz (vista-xml.js:93), no un documento contenedor.
  const raiz = arbol && arbol.nombre === "#documento" ? hijosDe(arbol)[0] : arbol;
  if (!raiz || !raiz.nombre) return { ...modelo, ok: false, error: "XML sin raíz" };
  modelo.forma = raiz.nombre;
  const pintora = PINTORAS[raiz.nombre];
  if (!pintora) {
    modelo.avisos.push("<" + raiz.nombre + "> sin interpretación");
    return modelo;
  }
  return pintora(raiz, modelo, colores || {});
}

// Un path redondeado con arcTo: funciona en canvas viejos que no tienen `roundRect`. Los cuatro
// radios se recortan a la mitad del lado para que no se pisen entre ellos.
function trazoRedondeado(lienzo, x, y, ancho, alto, radios) {
  const r = radios || { tl: 0, tr: 0, br: 0, bl: 0 };
  const limite = Math.min(ancho, alto) / 2;
  const tl = Math.min(r.tl || 0, limite), tr = Math.min(r.tr || 0, limite);
  const br = Math.min(r.br || 0, limite), bl = Math.min(r.bl || 0, limite);
  lienzo.beginPath();
  lienzo.moveTo(x + tl, y);
  lienzo.lineTo(x + ancho - tr, y);
  lienzo.arcTo(x + ancho, y, x + ancho, y + tr, tr);
  lienzo.lineTo(x + ancho, y + alto - br);
  lienzo.arcTo(x + ancho, y + alto, x + ancho - br, y + alto, br);
  lienzo.lineTo(x + bl, y + alto);
  lienzo.arcTo(x, y + alto, x, y + alto - bl, bl);
  lienzo.lineTo(x, y + tl);
  lienzo.arcTo(x, y, x + tl, y, tl);
  lienzo.closePath();
}

function relleno(lienzo, modelo, x, y, ancho, alto) {
  const g = modelo.gradient;
  if (!g) return modelo.solid || "#888888";
  const centroX = x + ancho / 2, centroY = y + alto / 2;
  try {
    let degradado = null;
    if (g.tipo === "radial" && typeof lienzo.createRadialGradient === "function") {
      degradado = lienzo.createRadialGradient(centroX, centroY, 0, centroX, centroY,
        Math.max(ancho, alto) / 2);
    } else if (g.tipo === "sweep" && typeof lienzo.createConicGradient === "function") {
      degradado = lienzo.createConicGradient(g.angulo * Math.PI / 180, centroX, centroY);
    } else if (typeof lienzo.createLinearGradient === "function") {
      const a = g.angulo * Math.PI / 180;
      const dx = Math.cos(a) * ancho / 2, dy = Math.sin(a) * alto / 2;
      degradado = lienzo.createLinearGradient(centroX - dx, centroY - dy,
        centroX + dx, centroY + dy);
    }
    if (degradado) {
      degradado.addColorStop(0, g.inicio);
      degradado.addColorStop(0.5, g.centro || g.inicio);
      degradado.addColorStop(1, g.fin);
      return degradado;
    }
  } catch (e) { /* un degradado no soportado cae al color plano */ }
  return g.inicio || "#888888";
}

// Pinta el modelo en un canvas 2D. `caja` permite forzar el tamaño en la prueba; en la página se
// usa el tamaño del propio canvas. Devuelve el modelo para que la sonda pueda leer sus avisos.
export function pintar(lienzo, modelo, caja) {
  if (!lienzo || !modelo || !modelo.ok) return modelo;
  const ancho = (caja && caja.ancho) || modelo.caja.ancho || lienzo.width || 320;
  const alto = (caja && caja.alto) || modelo.caja.alto || lienzo.height || 240;
  if (typeof lienzo.clearRect === "function") lienzo.clearRect(0, 0, ancho, alto);
  if (!modelo.interpretado) {
    if (typeof lienzo.fillText === "function" && modelo.avisos.length) {
      lienzo.fillStyle = "#888888";
      lienzo.fillText(modelo.avisos[0], 12, Math.min(28, alto - 6));
    }
    return modelo;
  }
  const p = modelo.padding || { izq: 0, arr: 0, der: 0, abj: 0 };
  const x = p.izq, y = p.arr;
  const w = Math.max(1, ancho - p.izq - p.der), h = Math.max(1, alto - p.arr - p.abj);
  if (modelo.tipo === "line") {
    lienzo.beginPath();
    lienzo.moveTo(x, y + h / 2);
    lienzo.lineTo(x + w, y + h / 2);
    lienzo.strokeStyle = modelo.stroke ? modelo.stroke.color : (modelo.solid || "#888888");
    lienzo.lineWidth = Math.max(1, modelo.stroke ? modelo.stroke.ancho : 2);
    lienzo.stroke();
    return modelo;
  }
  if (modelo.tipo === "oval" || modelo.tipo === "ring") {
    const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
    lienzo.beginPath();
    if (typeof lienzo.ellipse === "function") lienzo.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    else lienzo.arc(cx, cy, Math.min(rx, ry), 0, Math.PI * 2);
    if (modelo.tipo === "ring") {
      lienzo.lineWidth = Math.max(1, modelo.stroke ? modelo.stroke.ancho : Math.min(rx, ry) / 3);
      lienzo.strokeStyle = modelo.stroke ? modelo.stroke.color :
        (modelo.solid || relleno(lienzo, modelo, x, y, w, h));
      lienzo.stroke();
      return modelo;
    }
    lienzo.fillStyle = relleno(lienzo, modelo, x, y, w, h);
    lienzo.fill();
    if (modelo.stroke) {
      lienzo.lineWidth = Math.max(1, modelo.stroke.ancho);
      lienzo.strokeStyle = modelo.stroke.color;
      lienzo.stroke();
    }
    return modelo;
  }
  trazoRedondeado(lienzo, x, y, w, h, modelo.corners);
  lienzo.fillStyle = relleno(lienzo, modelo, x, y, w, h);
  lienzo.fill();
  if (modelo.stroke) {
    lienzo.lineWidth = Math.max(1, modelo.stroke.ancho);
    lienzo.strokeStyle = modelo.stroke.color;
    lienzo.stroke();
  }
  return modelo;
}

// RGBA de los puntos pedidos, para comparar esquinas, centros y extremos del degradado en el
// oráculo CDP sin fiarse de un rótulo ni de una captura.
export function muestra(lienzo, puntos) {
  return puntos.map((p) => {
    const datos = lienzo.getImageData(Math.round(p[0]), Math.round(p[1]), 1, 1).data;
    return [datos[0], datos[1], datos[2], datos[3]];
  });
}
