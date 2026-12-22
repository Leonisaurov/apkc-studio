import test from "node:test";
import assert from "node:assert/strict";
import {abrirFuenteSnapshotBuild} from "./fuente-snapshot-build.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const id=crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture"});
const enc=s=>new TextEncoder().encode(s),huella="a".repeat(64);
const entries=()=>[["AndroidManifest.xml",enc("<manifest/>")],["res/",new Uint8Array()],["res/raw/c.txt",enc("x")]];
function options(entradas=entries()){
 const captura={identidad:id,raiz:id.root,revision:0,fuentesVerificadas:async h=>{assert.equal(h,huella);return entradas;},sigueVigente:async()=>true};
 return {version:1,proyecto:pid,huella,captura};
}
test("source snapshot version and identity are explicit",async()=>{
 const o=options();
 await assert.rejects(abrirFuenteSnapshotBuild({...o,version:0}),/Contrato/);
 await assert.rejects(abrirFuenteSnapshotBuild({...o,proyecto:"otro"}),/Identidad/);
 await assert.rejects(abrirFuenteSnapshotBuild({...o,captura:{...o.captura,revision:-1}}),/Identidad/);
});
test("build source copies data and hashes canonical diagnostic paths",async()=>{
 const e=entries(),o=options(e),source=await abrirFuenteSnapshotBuild(o);
 const mapa=new Map,hash=await source.procesar(null,mapa);
 assert.match(hash,/^[a-f0-9]{64}$/);assert.deepEqual([...mapa.keys()],["AndroidManifest.xml"]);
 e[2][1][0]=9;assert.equal(await source.procesar(),hash);
 assert.equal(await source.sigueVigente(),true);o.captura.revision++;
 assert.equal(await source.sigueVigente(),false);
});
test("malformed snapshot entries reject before processing",async()=>{
 for(const add of [["../x",enc("x")],["/x",enc("x")],["build/app.apk",enc("x")],["res",enc("x")],["res/raw/c.txt",enc("x")],
   ["res/raw/c.txt/z",enc("x")],["empty/",enc("bad")],["huge",new Uint8Array(32*1024*1024+1)]]){
   await assert.rejects(abrirFuenteSnapshotBuild(options([...entries(),add])));
 }
 await assert.rejects(abrirFuenteSnapshotBuild(options([["src/Main.java",enc("x")]])),/manifiesto/);
});
