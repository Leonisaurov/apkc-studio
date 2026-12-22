import test from "node:test";
import assert from "node:assert/strict";
import {crearDocumentosEditor} from "./documentos-editor.mjs";
import {revisionConHuella} from "./documentos-adaptador.mjs";
import {abrirDocumentosSnapshotFixture} from "./documentos-snapshot-fixture.mjs";
const ruta="/proyecto/prueba.txt",enc=s=>new TextEncoder().encode(s),dec=b=>new TextDecoder().decode(b);
test("gancho versionado recibe CAS exacto y no usa escribir físico",async()=>{
 let texto="old",revision=revisionConHuella("anterior",texto),meta;
 const editor=crearDocumentosEditor({proyectoId:"fixture",ventanaId:"uno",crearCanal:()=>null,
   programar:()=>1,cancelar:()=>{},generarRevision:()=>"nuevo",
   fs:{refrescar:()=>({tipo:"refrescado"}),leer:()=>({tipo:"contenido",bytes:enc(texto)}),
     escribir:()=>{throw Error("physical write unexpected");},
     escribirVersionado:(r,bytes,m)=>{
       assert.equal(r,ruta);assert.equal(m.revisionEsperada,revision);meta=m;texto=dec(bytes);revision=m.revision;return {ok:true};
     }},
   revisiones:{leer:()=>revision,guardar:(r,rev)=>assert.equal(rev,revision)}});
 try{
   const initial=await editor.abrirRuta(ruta);editor.cambiarTexto(ruta,"new");
   assert.equal((await editor.guardar(ruta)).ok,true);
   assert.equal(meta.revisionEsperada,initial.revision);
   assert.equal(editor.estado(ruta).revision,revision);
   assert.equal(editor.estado(ruta).sucio,false);
 }finally{editor.desconectar();}
});
test("readback versionado con bytes correctos pero revisión antigua no confirma guardado",async()=>{
 let texto="old",revision=revisionConHuella("anterior",texto),regs=0;
 const editor=crearDocumentosEditor({proyectoId:"fixture",ventanaId:"dos",crearCanal:()=>null,
   programar:()=>1,cancelar:()=>{},generarRevision:()=>"nuevo",
   fs:{refrescar:()=>({tipo:"refrescado"}),leer:()=>({tipo:"contenido",bytes:enc(texto)}),
     escribir:()=>{throw Error("physical write unexpected");},
     escribirVersionado:(r,bytes)=>{texto=dec(bytes);return {ok:true};}},
   revisiones:{leer:()=>revision,guardar:()=>{regs++;}}});
 try{
   await editor.abrirRuta(ruta);editor.cambiarTexto(ruta,"new");
   const r=await editor.guardar(ruta);assert.equal(r.ok,false);assert.match(r.motivo,/revisión versionada/);
   assert.equal(editor.estado(ruta).sucio,true);assert.equal(regs,0);
 }finally{editor.desconectar();}
});
test("fixture requires v2 and Web Locks",()=>{
 assert.throws(()=>abrirDocumentosSnapshotFixture({version:1}),/Contrato/);
 assert.throws(()=>abrirDocumentosSnapshotFixture({version:2,locks:null,host:{leerDocumento(){},prepararEdicion(){},confirmar(){}}}),/Contrato/);
});
