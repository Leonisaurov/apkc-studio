import test from "node:test";
import assert from "node:assert/strict";
import {inicialMapaFixture,resolverMapaFixture,entradasZipMapaFixture,cambiarMapaFixture} from "./mapa-rutas-fixture.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", bytes=x=>new TextEncoder().encode(x);
const entrada=()=>[["AndroidManifest.xml",bytes("manifest")],["res/raw/a.txt",bytes("x")],["res/raw/b.txt",bytes("x")]];
const inicial=()=>inicialMapaFixture(pid,entrada());
const ren=(origen="res/raw/a.txt",destino="res/raw/c.txt")=>({tipo:"renombrar",origen,destino});
test("rename metadata only, stable identity, old logical absent, ZIP names projected",()=>{
 const r=inicial(),a=resolverMapaFixture(r,"res/raw/a.txt"),next=cambiarMapaFixture(r,0,ren());
 assert.equal(resolverMapaFixture(next,"res/raw/a.txt"),null);
 assert.deepEqual(resolverMapaFixture(next,"res/raw/c.txt"),{...a,ruta:"res/raw/c.txt"});
 assert.deepEqual(entradasZipMapaFixture(next).map(([n])=>n),["AndroidManifest.xml","res/","res/raw/","res/raw/b.txt","res/raw/c.txt"]);
 assert.equal(r.revision,0);
});
test("collision, traversal, directory and manifest protections",()=>{
 const r=inicial();
 for(const [o,d] of [["res/raw/a.txt","res/raw/b.txt"],["res/raw/a.txt","res/raw/../z"],["res/raw/a.txt","other/z"],["AndroidManifest.xml","x.xml"]]){
   assert.throws(()=>cambiarMapaFixture(r,0,ren(o,d)));
 }
 assert.throws(()=>inicialMapaFixture(pid,[...entrada(),["res",bytes("x")]]),/Colisión/);
 assert.throws(()=>inicialMapaFixture(pid,[...entrada(),["res/raw/a.txt",bytes("x")]]),/repetida/);
});
test("monotonic undo and stale revision rejection",()=>{
 const r=inicial(),next=cambiarMapaFixture(r,0,ren());
 assert.throws(()=>cambiarMapaFixture(next,0,{tipo:"revertir"}),/obsoleta/);
 const undo=cambiarMapaFixture(next,1,{tipo:"revertir"});
 assert.equal(undo.revision,2);assert.deepEqual(undo.filas,r.filas);
 assert.throws(()=>cambiarMapaFixture(undo,2,{tipo:"revertir"}),/No hay/);
});
test("writes require correct stable identity and exact bytes, cannot revive old logical path",()=>{
 const r=inicial(),next=cambiarMapaFixture(r,0,ren()),a=resolverMapaFixture(next,"res/raw/c.txt");
 const w={tipo:"escribir",origen:a.ruta,fisica:a.fisica,antes:bytes("x"),datos:bytes("z")};
 assert.throws(()=>cambiarMapaFixture(next,1,{...w,antes:bytes("y")}),/Conflicto/);
 assert.throws(()=>cambiarMapaFixture(next,1,{...w,origen:"res/raw/a.txt"}),/Conflicto/);
 const changed=cambiarMapaFixture(next,1,w);
 assert.deepEqual(resolverMapaFixture(changed,a.ruta),{...a,datos:bytes("z")});
 assert.throws(()=>cambiarMapaFixture(changed,2,{tipo:"revertir"}),/No hay/);
});
test("length cap and copies: caller buffers and read projections do not mutate original rows",()=>{
 const inputs=entrada(),r=inicialMapaFixture(pid,inputs);inputs[1][1][0]=9;
 const a=resolverMapaFixture(r,"res/raw/a.txt");a.datos[0]=8;
 assert.deepEqual(resolverMapaFixture(r,"res/raw/a.txt").datos,bytes("x"));
 assert.throws(()=>inicialMapaFixture(pid,[...entrada(),["enorme",new Uint8Array(1024*1024)]]),/cota/);
 assert.throws(()=>inicialMapaFixture(pid,Array(65).fill(entrada()[0])),/Fixture/);
});
