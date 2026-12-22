import test from "node:test";
import assert from "node:assert/strict";
import {crearLectorSdkProyecto} from "./gestor-sdk.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {CATALOGO_SDK,crearCatalogoSdk} from "./catalogo-sdk.mjs";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",otro="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const identidad=crearIdentidadProyecto({id,nombre:"SDK",package:"com.ejemplo.sdk"});
const bytes=new Uint8Array([1,2,3]),bad=new Uint8Array([3,2,1]),otroBytes=new Uint8Array([4,5]);
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const g=CATALOGO_SDK.porId("google-34"),a=CATALOGO_SDK.porId("apkc-34");
async function armar(){
 const catalogo=crearCatalogoSdk({descriptores:[{...g,bytes:bytes.length,sha256:await hash(bytes)},{...a,bytes:otroBytes.length,sha256:await hash(otroBytes)}]});
 const archivos=new Map([[catalogo.rutaCanonica(catalogo.porId(g.id)),bytes],[catalogo.rutaCanonica(catalogo.porId(a.id)),otroBytes]]);
 const rutas=[];let vigente=true;
 const lector=crearLectorSdkProyecto({identidad,catalogo,confirmar:async()=>vigente,abrirJar:async ruta=>{
   rutas.push(ruta);const b=archivos.get(ruta);if(!b)throw new DOMException("ausente","NotFoundError");
   return new Blob([b]);
 }});
 return {catalogo,archivos,rutas,lector,revocar:()=>vigente=false};
}
test("inventario sólo canónico por digest; cambio mismo tamaño no se sustituye",async()=>{
 const {catalogo,archivos,rutas,lector}=await armar();
 assert.deepEqual((await lector.listar(id)).map(f=>f.id),[g.id,a.id]);
 const ruta=catalogo.rutaCanonica(catalogo.porId(g.id)),r=await lector.leer(id,g.id);
 assert.deepEqual([...new Uint8Array(r.datos)],[...bytes]);assert.equal(r.ruta,ruta);
 archivos.set(ruta,bad);assert.deepEqual((await lector.listar(id)).map(f=>f.id),[a.id]);
 await assert.rejects(lector.leer(id,g.id),/no coincide/);
 archivos.delete(ruta);await assert.rejects(lector.leer(id,g.id),/no coincide/);
 assert(rutas.every(r=>r.startsWith("/sdk/catalogo/")));assert.deepEqual([...new Uint8Array(r.datos)],[...bytes]);
});
test("UUID, API, revisión y selección obsoleta se rechazan",async()=>{
 const {lector,rutas,revocar}=await armar();
 await assert.rejects(lector.listar(otro),/UUID/);await assert.rejects(lector.leer(otro,g.id),/UUID/);
 await assert.rejects(lector.leer(id,"google-33"),/API/);assert.equal(rutas.length,0);
 assert.equal(lector.seleccion(id,g.id,{minSdk:21,targetSdk:34}).proyectoId,identidad.root);
 assert.throws(()=>lector.seleccion(otro,g.id,{minSdk:21,targetSdk:34}),/UUID/);
 revocar();await assert.rejects(lector.leer(id,g.id),/obsoleta/);
});
