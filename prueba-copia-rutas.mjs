import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

const leer=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("El servidor local y ambos service workers incluyen los módulos del editor de copia",()=>{
  const servidor=leer("servidor.js");
  const rutas=servidor.match(/const FICHEROS_SERVIBLES = new Set\(\[([\s\S]*?)\]\);/)[1];
  const shell=servidor.match(/const SHELL = \[([\s\S]*?)\];/)[1];
  const publicado=leer("sw.js");
  const montajes=["editor-copia.html","editor-copia.mjs","sesion-vista-editor.mjs","build-copia-opfs.mjs",
    "exportar-copia-opfs.mjs","zip-fuentes.mjs","emulador-copia.mjs","hospedador-copia.mjs","apk-copia-registro.mjs",
    "android-session.mjs","android-superficie.mjs","android-transporte-studio.mjs"];
  for(const nombre of montajes) {
    assert.ok(rutas.includes(JSON.stringify(nombre)),nombre+" no se sirve en desarrollo");
    assert.ok(shell.includes(JSON.stringify("./"+nombre)),nombre+" falta en caché de desarrollo");
    assert.ok(publicado.includes(JSON.stringify("./"+nombre)),nombre+" falta en caché del sitio");
  }
});
