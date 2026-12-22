import test from "node:test";
import assert from "node:assert/strict";
import { crearDivisionEditorCopia } from "./division-editor-copia.mjs";
import { crearAlmacenDocumentos } from "./documentos-proyecto.mjs";
const A="/A.java", B="/B.xml", C="/C.java";
function entorno(proyectoId="uuid-1") {
  let writes=0, timers=0;
  const documentos=crearAlmacenDocumentos({proyectoId,leerRemoto:async()=>null,
    escribir:async()=>{writes++;return {ok:true};},programar:()=>++timers,cancelar:()=>{}});
  for(const ruta of [A,B,C])documentos.abrir({ruta,texto:"abc",revision:"r1"});
  const d=crearDivisionEditorCopia({proyectoId,documentos,inicial:A});
  return {d,documentos,writes:()=>writes};
}
const pos=(inicio,arriba)=>({inicio,fin:inicio,direccion:"none",arriba,izquierda:0});
test("two distinct visible documents, swapping preserves route-specific selections",()=>{
  const {d,documentos}=entorno();
  assert.equal(d.seleccionar("secundario",A).ok,false);
  assert.equal(d.seleccionar("secundario",B).ok,true);
  d.recordar("principal",pos(1,90));d.recordar("secundario",pos(2,101));
  assert.equal(d.seleccionar("principal",B).ok,true);
  assert.deepEqual([d.foto().principal,d.foto().secundario],[B,A]);
  assert.deepEqual(d.posicion("principal"),pos(2,101));
  assert.deepEqual(d.posicion("secundario"),pos(1,90));
  assert.equal(documentos.activa(),B);
  d.enfocar("secundario");d.unir();
  assert.deepEqual([d.foto().principal,d.foto().secundario],[A,null]);
  assert.deepEqual(documentos.pestanas(),[A,B,C]);
});
test("dirty close delegated to store; removing a split never closes or saves a draft",()=>{
  const {d,documentos,writes}=entorno();
  d.seleccionar("secundario",B);documentos.cambiarTexto(B,"dirty");
  assert.equal(d.cerrarDocumento(B).ok,false);
  assert.equal(d.foto().secundario,B);
  d.enfocar("principal");d.unir();
  assert.equal(documentos.estado(B).texto,"dirty");
  assert.equal(writes(),0);
  d.seleccionar("secundario",C);
  assert.equal(d.cerrarDocumento(A).ok,true);
  assert.equal(d.foto().principal,C);
  assert.equal(d.foto().secundario,null);
  assert.equal(writes(),0);
});
test("IME prevents navigation/close until exact composition ends, late events ignored",()=>{
  const {d,documentos}=entorno();
  d.seleccionar("secundario",B);
  const t=d.iniciarComposicion("secundario");
  for(const r of [d.seleccionar("principal",C),d.enfocar("principal"),d.cerrarDocumento(A),d.unir(),d.cerrar(),d.sincronizar()])
    assert.equal(r.ok,false);
  documentos.cambiarTexto(B,"日本語");
  assert.equal(d.terminarComposicion(t),true);
  const t2=d.iniciarComposicion("secundario");
  assert.equal(d.terminarComposicion(t),false);
  assert.equal(d.terminarComposicion(t2),true);
  assert.equal(d.seleccionar("principal",C).ok,true);
  assert.equal(documentos.estado(B).texto,"日本語");
});
test("tickets reject stale unsaved revisions, swaps, external closes and separate instances",()=>{
  const {d,documentos}=entorno();
  d.seleccionar("secundario",B);
  const t=d.capturar("principal");
  assert.equal(d.vigente(t),true);
  documentos.cambiarTexto(A,"unsaved");
  assert.equal(documentos.estado(A).revision,"r1");
  assert.equal(d.vigente(t),false);
  const u=d.capturar("secundario");
  assert.equal(entorno().d.vigente(u),false);
  assert.equal(entorno("uuid-2").d.vigente(u),false);
  d.seleccionar("principal",B);assert.equal(d.vigente(u),false);
  const v=d.capturar("principal");
  documentos.cerrar(B);assert.equal(d.vigente(v),false);
  d.sincronizar();assert.equal(d.foto().principal,A);
  assert.equal(d.cerrar().ok,true);
  assert.equal(d.capturar("principal"),null);
  assert.equal(documentos.estado(A).texto,"unsaved");
});
test("position validation and bounded LRU retain visible route",()=>{
  const {d,documentos}=entorno();
  d.recordar("principal",pos(1,10));
  assert.equal(d.recordar("principal",pos(-1,10)),false);
  for(let i=0;i<30;i++){
    const r="/extra"+i;documentos.abrir({ruta:r,texto:"abc",revision:"r1"});
    d.seleccionar("secundario",r);d.recordar("secundario",pos(2,i));
  }
  assert.deepEqual(d.posicion("principal"),pos(1,10));
  d.seleccionar("secundario","/extra0");
  assert.deepEqual(d.posicion("secundario"),pos(0,0));
});
test("real conflict veto survives until store resolves it",()=>{
  const {d,documentos}=entorno();
  d.seleccionar("secundario",B);
  documentos.cambiarTexto(B,"local");
  const r=documentos.recibirRemoto({ruta:B,revision:"r2",texto:"remote"});
  assert.equal(documentos.estadoAutoguardado(B).estado,"conflicto");
  assert.equal(d.cerrarDocumento(B).ok,false);
  assert.equal(d.foto().secundario,B);
  assert.equal(documentos.estado(B).texto,"local");
});
