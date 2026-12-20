import { analizarXml, crearDisenoAndroid } from "./android-diseno/index.mjs";
import * as render from "./vista-previa.js";

const pantalla = { x: 0, y: 0, ancho: 360, alto: 640 };
const diseno = crearDisenoAndroid({
  ...render, pintarModelo: (canvas, modelo) => render.pintarModelo(canvas, modelo, pantalla),
}, { pantalla });

export function esLayoutEditable(rel) {
  return /^(?:src\/main\/)?res\/layout(?:-[A-Za-z0-9]+)*\/[a-z][a-z0-9_]*\.xml$/.test(rel);
}

export function limpiarLienzoDiseno(canvas) {
  canvas.hidden = true;
  canvas.width = canvas.height = 0;
}

export function mostrarLayoutCopia(canvas, xml, rel) {
  limpiarLienzoDiseno(canvas);
  if (!esLayoutEditable(rel) || typeof xml !== "string")
    return "No se pudo abrir este layout.";
  if (new TextEncoder().encode(xml).byteLength > 128 * 1024)
    return "Este XML supera 128 KiB de texto para la vista previa.";
  if (/<!DOCTYPE\b/i.test(xml))
    return "La vista previa no admite declaraciones DOCTYPE.";
  try {
    // El pintor reutilizado recorre el árbol de forma recursiva. Se comprueba
    // el presupuesto de esta superficie antes de convertir el XML a geometría.
    const nodos = [[analizarXml(xml), 1]];
    let cantidad = 0;
    while (nodos.length) {
      const [nodo, nivel] = nodos.pop();
      if (++cantidad > 512 || nivel > 64)
        return "Este layout es demasiado complejo para la vista previa.";
      for (const hijo of nodo.hijos ?? []) nodos.push([hijo, nivel + 1]);
    }
    const resultado = diseno.pintarLayout(canvas, xml, { layout: rel });
    if (!resultado.ok || !resultado.pintado?.valida) {
      limpiarLienzoDiseno(canvas);
      return "No se pudo dibujar este layout.";
    }
    canvas.hidden = false;
    return "Vista aproximada de solo lectura · 360 × 640 dp · Sin ejecutar la app";
  } catch (_) {
    limpiarLienzoDiseno(canvas);
    return "No se pudo dibujar este layout. Revisa la estructura del XML.";
  }
}
