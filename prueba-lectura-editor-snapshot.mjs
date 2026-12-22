import test from "node:test";
import assert from "node:assert/strict";
import {abrirLecturaEditorSnapshot} from "./lectura-editor-snapshot.mjs";
import {abrirFuenteSnapshotBuild} from "./fuente-snapshot-build.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",enc=s=>new TextEncoder().encode(s);
const identidad=crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture"});
async function armar(){
 const captura={identidad,raiz:identidad.root,revision:0,fuentesVerificadas:async()=>[
   ["AndroidManifest.xml",enc("<manifest/>")],["res/raw/a.txt",enc("\uFEFFhola\r\nmundo\r\n")],
   ["res/raw/mixed.txt",enc("x\r\ny\n")],["res/raw/b.bin",new Uint8Array([0,128])],
 ],sigueVigente:async()=>true};
 const fuente=await abrirFuenteSnapshotBuild({version:1,captura,proyecto:pid,huella:"a".repeat(64)});
 return {captura,fuente,lector:abrirLecturaEditorSnapshot({version:1,fuente,proyecto:pid})};
}
test("same verified source projection, BOM/CRLF, binary, copy isolation",async()=>{
 const {fuente,lector}=await armar();
 assert.deepEqual(await lector.listar(),fuente.listarRutas());
 const ruta=lector.ruta("res/raw/a.txt"),v=await lector.leerTexto(ruta);
 assert.equal(v.texto,"\uFEFFhola\r\nmundo\r\n");assert.equal(v.formato.visible,"hola\nmundo\n");
 assert.equal(v.formato.textoExacto("a\nb"),"\uFEFFa\r\nb");
 v.bytes[0]=0;assert.equal((await lector.leerTexto(ruta)).texto,v.texto);
 assert.equal((await lector.leerTexto(lector.ruta("res/raw/mixed.txt"))).formato.editable,false);
 await assert.rejects(lector.leerTexto(lector.ruta("res/raw/b.bin")));
 assert.equal(await lector.leerTexto(lector.ruta("res/raw/missing.txt")),null);
 assert.equal(typeof lector.fs.escribir,"undefined");
});
test("version, UUID, unsafe paths, abort and stale are fail closed",async()=>{
 const {captura,fuente,lector}=await armar();
 assert.throws(()=>abrirLecturaEditorSnapshot({version:0,fuente,proyecto:pid}),/versionado/);
 assert.throws(()=>abrirLecturaEditorSnapshot({version:1,fuente,proyecto:"otro"}),/versionado/);
 await assert.rejects(lector.fs.leer("/proyecto/a"),/fuera/);
 await assert.rejects(lector.fs.leer(lector.raiz+"/../a"),/no válida/);
 const abort=new AbortController();abort.abort();
 await assert.rejects(lector.fs.leer(lector.ruta("res/raw/a.txt"),abort.signal),{name:"AbortError"});
 captura.revision++;assert.equal(await lector.sigueVigente(),false);
});
