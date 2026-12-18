import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const fuente = process.env.STUDIO_FUENTE;
assert.ok(fuente, "Establece STUDIO_FUENTE al checkout que se está validando.");
const { crearDocumentosEditor } = await import(pathToFileURL(resolve(fuente,"documentos-editor.mjs")));
const ruta="/proyecto/nota.txt";
const encoder=new TextEncoder();
function escenario() {
  let bytes=encoder.encode("original\n"), escrituras=0, revision=null, pausa=null;
  const editor=crearDocumentosEditor({
    proyectoId:"prueba-cierre-compilacion", ventanaId:"editor-prueba",
    crearCanal:()=>null,
    programar:()=>0, cancelar:()=>{},
    fs:{
      refrescar:async()=>({tipo:"refrescado"}),
      async leer(){
        if(pausa){
          const p=pausa; pausa=null; p.lectura.resolve(); await p.continuar.promise;
        }
        return {tipo:"contenido",bytes};
      },
      async escribir(_,nuevo){bytes=nuevo.slice();escrituras++;return {tipo:"montado"};},
    },
    revisiones:{leer:async()=>revision,guardar:async(_,v)=>{revision=v;}},
  });
  return {editor,escrituras:()=>escrituras,texto:()=>new TextDecoder().decode(bytes),
    pausar(){return pausa={lectura:Promise.withResolvers(),continuar:Promise.withResolvers()};}};
}

test("la puerta de build guarda el cambio y permite continuar sin un cierre concurrente",async()=>{
  const s=escenario();
  try {
    await s.editor.abrirRuta(ruta);
    s.editor.cambiarTexto(ruta,"otra versión\n");
    const r=await s.editor.puerta();
    assert.equal(r.ok,true);
    assert.equal(s.escrituras(),1);
    assert.equal(s.texto(),"otra versión\n");
  } finally {s.editor.desconectar();}
});
test("cerrar un documento durante su guardado impide compilar o exportar", {timeout:4000},async()=>{
  const s=escenario();
  try {
    await s.editor.abrirRuta(ruta);
    s.editor.cambiarTexto(ruta,"sin guardar\n");
    const p=s.pausar(), resultado=s.editor.puerta();
    try {
      await p.lectura.promise;
      assert.equal(s.editor.cerrar(ruta,{forzar:true}).ok,true);
    } finally {p.continuar.resolve();}
    const r=await resultado;
    assert.equal(s.escrituras(),0);
    assert.equal(s.texto(),"original\n");
    assert.equal(r.ok,false,"un cierre con guardado fallido no debe autorizar build: "+JSON.stringify(r));
  } finally {s.editor.desconectar();}
});
