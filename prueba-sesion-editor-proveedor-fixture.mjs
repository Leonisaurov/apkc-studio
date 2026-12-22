import test from "node:test";
import assert from "node:assert/strict";
import {crearAlmacenDocumentos} from "./documentos-proyecto.mjs";
import {crearDocumentosEditor} from "./documentos-editor.mjs";
const a="/proyecto/a.txt",b="/proyecto/b.txt",c="/proyecto/c.txt";
function crear(){
 const rem=new Map([[a,{revision:"r0",texto:"old"}],[b,{revision:"r1",texto:"b"}]]);
 const store=crearAlmacenDocumentos({proyectoId:"fixture",leerRemoto:async r=>rem.get(r)??null,escribir:async(r,texto,m)=>{rem.set(r,{revision:m.revision,texto});return {ok:true};},programar:()=>1,cancelar:()=>{},generarRevision:()=>"r2"});
 store.abrir({ruta:a,texto:"old",revision:"r0"});store.abrir({ruta:b,texto:"b",revision:"r1"});store.activar(a);
 return store;
}
test("remap clean preserves open position, selection and history, exact proof required",async()=>{
 const s=crear();s.cambiarTexto(a,"new",{seleccion:[1,2],scroll:[3,4]});
 assert.equal(s.remapearRutaLimpia(a,c,{revision:"r0",texto:"old"}).ok,false);
 assert.equal((await s.guardar(a)).ok,true);
 const before=s.estado(a);assert.equal(before.puedeDeshacer,true);
 assert.equal(s.remapearRutaLimpia(a,b,{revision:before.revision,texto:"new"}).ok,false);
 assert.equal(s.remapearRutaLimpia(a,c,{revision:"incorrecta",texto:"new"}).ok,false);
 assert.equal(s.remapearRutaLimpia(a,c,{revision:before.revision,texto:"different"}).ok,false);
 assert.equal(s.remapearRutaLimpia(a,c,{revision:before.revision,texto:"new"}).ok,true);
 assert.equal(s.estado(a),null);assert.deepEqual(s.pestanas(),[c,b]);assert.equal(s.activa(),c);
 assert.deepEqual(s.estado(c),{...before,ruta:c});
 assert.equal(s.deshacer(c).cambiado,true);assert.equal(s.estado(c).texto,"old");
});
test("legacy provider does not offer in-memory remap via facade",async()=>{
 const e=crearDocumentosEditor({proyectoId:"fixture",crearCanal:()=>null,
   fs:{refrescar:()=>({tipo:"refrescado"}),leer:()=>({tipo:"contenido",bytes:new TextEncoder().encode("x")}),escribir:()=>({ok:true})},
   revisiones:{leer:()=>null,guardar:()=>{}}});
 try{await e.abrirRuta(a);assert.equal((await e.remapearRutaLimpia(a,c)).ok,false);assert.equal(e.estado(a).texto,"x");}
 finally{e.desconectar();}
});
