import assert from "node:assert/strict";
import test from "node:test";
import {crearInventarioApksCopia,agruparApks} from "./inventario-apks-copia.mjs";
import {registrar} from "./instaladas.js";
import {hashSha256} from "./ultima-apk.js";
const uuid=n=>"12345678-abcd-4abc-8abc-"+String(n).padStart(12,"0");
const a=new Uint8Array([1,2,3]), b=new Uint8Array([4,5,6]);
const ha=await hashSha256(a),hb=await hashSha256(b);
const tipo="application/vnd.android.package-archive";
async function fixture(){
  const filas=new Map(),contextos=new Map(),archivos=new Map();
  let activa=0,escrituras=0;
  const lock=async tarea=>{assert.equal(activa,0);activa++;try{return await tarea();}finally{activa--;}};
  const locks={request:(k,o,t)=>lock(t)};
  for(const [i,datos,sha256] of [[1,a,ha],[2,b,hb],[3,null,null]]){
    const id=uuid(i),ruta="/estado-proyectos/"+id+"/ultimo.apk";
    const c={identidad:{id,nombre:"Proyecto "+i,package:"com.fixture.app"},candado:id,ultimaApk:ruta};
    contextos.set(id,c);
    if(datos)filas.set(id,{referencia:{proyecto:id,ruta,publicacion:uuid(i+40),sha256,bytes:datos.length,sdk:"google-34"},
      blob:new Blob([datos],{type:tipo})});
  }
  const hospedador={
    leer:ruta=>({tipo:"contenido",bytes:archivos.get(ruta)?.slice()??null}),
    escribir:(ruta,datos)=>{escrituras++;archivos.set(ruta,datos.slice());return {tipo:"escrito"};},
  };
  const instaladas={hospedador,sesion:"fixture",conBloqueo:lock};
  await registrar({hospedador,sesion:"fixture",bytes:a,modelo:{paquete:"com.fixture.app",actividad:".Main",nombre:"Fixture"},conBloqueo:lock});
  const antes=escrituras;
  const inv=crearInventarioApksCopia({proyectos:async()=>[...contextos.values()].map(c=>({id:c.identidad.id,nombre:c.identidad.nombre})),
    contexto:async id=>contextos.get(id),locks,instaladas, recuperar:async(c,esperado)=>{
      assert.equal(activa,1);
      const r=filas.get(c.identidad.id);
      if(esperado&&(!r||r.referencia.publicacion!==esperado.publicacion||r.referencia.sha256!==esperado.sha256))throw Error("obsoleto");
      return r??null;
    }});
  return {inv,filas,contextos,archivos,escrito:()=>escrituras-antes};
}
test("la misma huella agrupa procedencias, dos versiones del paquete no son la misma APK",async()=>{
  const f=await fixture(),d=await f.inv.listar();
  assert.equal(d.apks.length,2);assert.equal(d.noDisponibles.length,0);assert.equal(d.registro,"consultado");
  assert.deepEqual(d.apks.find(x=>x.sha256===ha).fuentes.map(x=>x.tipo),["compilacion","instalada"]);
  for(const row of d.apks)for(const fuente of row.fuentes){
    const r=await f.inv.leerFuente(fuente);
    assert.equal(await hashSha256(new Uint8Array(await r.blob.arrayBuffer())),row.sha256);
    assert.match(r.nombre,/^com\.fixture\.app-[a-f0-9]{12}\.apk$/);
  }
  assert.equal(f.escrito(),0);
});
test("la revisión de publicación y bytes del registro se revalidan al elegir una ficha antigua",async()=>{
  const f=await fixture(),d=await f.inv.listar(),row=d.apks.find(x=>x.sha256===ha);
  const [comp,inst]=row.fuentes;
  f.filas.get(comp.id).referencia.publicacion=uuid(99);
  await assert.rejects(f.inv.leerFuente(comp));
  f.archivos.set(inst.id,b.slice());
  await assert.rejects(f.inv.leerFuente(inst));
  const nuevo=await f.inv.listar();
  assert.equal(nuevo.noDisponibles.length,1);
  assert.equal(f.escrito(),0);
});
test("metadatos conflictivos no adivinan identidad y un registro no conectado se señala",async()=>{
  const row=agruparApks([{tipo:"compilacion",id:"a",sha256:ha,bytes:3,paquete:"a"},{tipo:"instalada",id:"b",sha256:ha,bytes:3,paquete:"b"}])[0];
  assert.equal(row.paquete,null);assert.equal(row.conflictoMetadatos,true);
  const inv=crearInventarioApksCopia({proyectos:async()=>[]});
  assert.deepEqual(await inv.listar(),{apks:[],noDisponibles:[],registro:"no conectado"});
  const ac=new AbortController();ac.abort();await assert.rejects(inv.listar({signal:ac.signal}),{name:"AbortError"});
});
