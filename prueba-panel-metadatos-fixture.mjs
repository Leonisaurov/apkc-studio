import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {montarPanelMetadatosFixture} from "./panel-metadatos-proyecto-fixture.mjs";
test("panel requires explicitly injected registry capabilities before DOM",()=>{
  assert.throws(()=>montarPanelMetadatosFixture({}),/sin registro/);
  assert.throws(()=>montarPanelMetadatosFixture({},{registro:{listarMetadatos(){}}}),/sin registro/);
});
test("laboratory panel is not selected, served or cached by the product shell",async()=>{
  for(const p of ["main.js","index.html","servidor.js","sw.js","proveedor-editor-copia.mjs","proyectos-inicio.mjs"]){
    const texto=await readFile(new URL(p,import.meta.url),"utf8");
    assert(!texto.includes("panel-metadatos-proyecto-fixture"),p);
  }
});
