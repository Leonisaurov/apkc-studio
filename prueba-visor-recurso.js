// Falsación en node del visor de solo lectura: clasificación ANTES del veto NUL, modelo de los
// drawables, pintura en un lienzo simulado y ausencia de imports de los frentes en curso. No hay
// navegador ni OPFS: si esto pasa, todavía hace falta la sonda CDP (`sonda-visor-recurso.mjs`)
// para comprobar los píxeles reales y que mirar no escribe.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clasificar, raizDe, colorDeCanvas, coloresDeTexto, modeloDeDrawable,
  pintar, muestra } from "./visor-recurso.js";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let fallos = 0;
function caso(nombre, ok, motivo) {
  console.log((ok ? "PASS " : "FALLO ") + nombre + (motivo ? " — " + motivo : ""));
  if (!ok) fallos++;
}

// Un PNG de 16×16 con la magia y un NUL dentro (el NUL aparece en los bytes de la imagen): tiene
// que clasificarse como raster ANTES de mirar el NUL. El mismo NUL en un `.apk` sigue siendo
// binario: el viejo veto no se deroga para los tipos que el visor no entiende.
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 1]);
const binario = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0]);
const raster = clasificar("/proyecto/res/drawable/foto.png", png);
const veto = clasificar("/proyecto/build/app.apk", binario);
caso("clasificar: magia antes que NUL",
  raster.tipo === "raster" && raster.mime === "image/png" &&
  veto.tipo === "binario" && veto.razon.includes("NUL"),
  "png=" + JSON.stringify(raster) + " apk=" + JSON.stringify(veto));

const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
const clasificadoSvg = clasificar("/proyecto/res/drawable/logo.xml", svg);
caso("clasificar: raíz <svg> con prólogo", clasificadoSvg.tipo === "svg" &&
  clasificadoSvg.mime === "image/svg+xml", JSON.stringify(clasificadoSvg));
const forma = new TextEncoder().encode(
  '<shape xmlns:android="http://schemas.android.com/apk/res/android"><solid android:color="#ff112233"/></shape>');
const clasificadoForma = clasificar("/proyecto/res/drawable/fondo.xml", forma);
const noDrawable = clasificar("/proyecto/res/layout/main.xml", forma);
caso("clasificar: drawable solo en res/drawable",
  clasificadoForma.tipo === "drawable" && raizDe(forma) === "shape" &&
  noDrawable.tipo === "texto", JSON.stringify({ forma: clasificadoForma, layout: noDrawable }));

// Un XML a medias no inventa un árbol ni un dibujo.
const roto = modeloDeDrawable("<shape><solid android:color=\"#fff\"");
const vacio = modeloDeDrawable("");
caso("modelo: XML a medias y sin raíz", roto.ok === false && vacio.ok === false &&
  !!roto.error && !!vacio.error, "roto=" + roto.error + " vacio=" + vacio.error);

// Colores: #AARRGGBB se reordena a rgba, @color/ se resuelve con el mapa pasado y los números no
// finitos o negativos se descartan con el criterio de escalaPara (EDITOR.md:150-156).
const colores = coloresDeTexto('<resources><color name="fondo">#ff102030</color>' +
  '<color name="otro">@color/fondo</color></resources>');
const argb = colorDeCanvas("#80ff8040", colores);
const referido = colorDeCanvas("@color/otro", colores);
const sinColor = colorDeCanvas("@color/ausente", colores);
const completo = modeloDeDrawable(
  '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">' +
  '<solid android:color="@color/fondo"/>' +
  '<corners android:radius="16dp" android:topLeftRadius="-5dp" android:topRightRadius="1e400"/>' +
  '<size android:width="1e400dp" android:height="80dp"/>' +
  '<stroke android:width="NaNdp" android:color="#ffffffff"/>' +
  '<gradient android:type="linear" android:angle="90" android:startColor="#ff000000" android:endColor="#ffffffff"/>' +
  '</shape>', colores);
const radios = completo.corners;
caso("colores y números: ARGB, @color/ y no finitos",
  argb === "rgba(255,128,64,0.5019607843137255)" &&
  referido === "rgba(16,32,48,1)" && sinColor === null &&
  completo.solid === "rgba(16,32,48,1)" &&
  radios.tl === 16 && radios.tr === 16 && radios.br === 16 && radios.bl === 16 &&
  completo.caja.ancho === 0 && completo.caja.alto === 80 && completo.stroke.ancho === 1,
  JSON.stringify({ argb, referido, sinColor, solid: completo.solid, radios, caja: completo.caja,
    stroke: completo.stroke, avisos: completo.avisos }));

// Lienzo simulado: registra las órdenes y devuelve un color plano por `getImageData`. La sonda CDP
// es la que mide píxeles reales; aquí solo se falsifica que `pintar` elige rectángulo redondeado,
// degradado lineal y que `muestra` devuelve RGBA.
function lienzoFalso(ancho, alto) {
  const ordenes = [];
  const pixeles = new Map();
  const degradado = { paradas: [], addColorStop(p, c) { this.paradas.push([p, c]); } };
  const registrar = (nombre) => (...args) => { ordenes.push([nombre, ...args]); };
  return {
    width: ancho, height: alto, fillStyle: "", strokeStyle: "", lineWidth: 1, ordenes, pixeles, degradado,
    clearRect: registrar("clearRect"), beginPath: registrar("beginPath"),
    moveTo: registrar("moveTo"), lineTo: registrar("lineTo"), closePath: registrar("closePath"),
    arcTo: registrar("arcTo"), arc: registrar("arc"), ellipse: registrar("ellipse"),
    fill: registrar("fill"), stroke: registrar("stroke"), fillText: registrar("fillText"),
    createLinearGradient: (...a) => { ordenes.push(["lineal", ...a]); return degradado; },
    createRadialGradient: (...a) => { ordenes.push(["radial", ...a]); return degradado; },
    createConicGradient: (...a) => { ordenes.push(["conico", ...a]); return degradado; },
    getImageData(x, y) {
      const c = pixeles.get(x + "," + y) || [0, 0, 0, 0];
      return { data: c };
    },
  };
}
const lienzo = lienzoFalso(100, 60);
pintar(lienzo, completo, { ancho: 100, alto: 60 });
const arcos = lienzo.ordenes.filter((o) => o[0] === "arcTo").length;
const esquinas = lienzo.ordenes.some((o) => o[0] === "lineal") && arcos === 4 &&
  lienzo.degradado.paradas.length === 3;
const capa = modeloDeDrawable('<layer-list xmlns:android="http://schemas.android.com/apk/res/android">' +
  '<item><shape><solid android:color="#fff"/></shape></item>' +
  '<item><shape><solid android:color="#000"/></shape></item></layer-list>');
const lienzoCapas = lienzoFalso(100, 60);
pintar(lienzoCapas, capa, { ancho: 100, alto: 60 });
const aviso = capa.avisos.some((a) => a.includes("sin interpretar")) &&
  lienzoCapas.ordenes.some((o) => o[0] === "fillText");
caso("pintura: esquinas, gradiente y capas sin interpretar", esquinas && aviso,
  JSON.stringify({ arcos, paradas: lienzo.degradado.paradas, capas: capa.capas, avisos: capa.avisos }));

lienzo.pixeles.set("10,10", [218, 30, 39, 255]);
const rgb = muestra(lienzo, [[10, 10], [11, 10]]);
caso("muestra: RGBA por getImageData",
  JSON.stringify(rgb[0]) === JSON.stringify([218, 30, 39, 255]) &&
  JSON.stringify(rgb[1]) === JSON.stringify([0, 0, 0, 0]), JSON.stringify(rgb));

// El módulo no debe importar los frentes que están en curso en otros worktrees.
const fuente = fs.readFileSync(path.join(AQUI, "visor-recurso.js"), "utf8");
const imports = fuente.split("\n").filter((linea) => /^\s*import\b/.test(linea)).join("\n");
const prohibidos = /previa-panel|vista-previa|layout-editor|autocompletado/.test(imports);
caso("sin imports de los frentes en curso", !prohibidos &&
  /from "\.\/vista-xml\.js"/.test(imports), "imports=" + imports.replace(/\n/g, " | "));

console.log(fallos === 0 ? "visor: todo en orden" : "visor: " + fallos + " fallo(s)");
process.exit(fallos === 0 ? 0 : 1);
