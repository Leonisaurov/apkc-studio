import test from "node:test";
import assert from "node:assert/strict";
import {revisarRenombreArchivo,prepararRespaldoRenombre,continuarRespaldoRenombre,
  inspeccionarJournalRenombre,cancelarRespaldoRenombre} from "./journal-renombre-copia.mjs";

const proyecto="abcdefde-abcd-4abc-8abc-000000000001",otroProyecto="abcdefde-abcd-4abc-8abc-000000000002";
const operacion="abcdefde-abcd-4abc-8abc-000000000010",origen="res/raw/origen.dat",destino="res/raw/destino.dat";
const args={proyecto,operacion,origen,destino},bytes=Uint8Array.from([0,255,1,13,10,239,187,191]);
function simular(){
  const archivos=new Map([[origen,{tipo:"archivo",bytes:bytes.slice()}],["AndroidManifest.xml",{tipo:"archivo",bytes:Uint8Array.from([1,2])}]]);
  const registro=new Map(),staging=new Map(),eventos=[],fallos=new Map();
  let disponible=true, ocupados=new Set(), cola=Promise.resolve(), bloqueado=false;
  const copia=x=>structuredClone(x);
  const clave=(p,o)=>p+"|"+o;
  function falla(punto){
    const f=fallos.get(punto);if(f){fallos.delete(punto);f();}
  }
  const a={
    async conCandadoProyecto(p,usar){
      assert.equal(p,proyecto);const siguiente=cola.then(async()=>{
        assert.equal(bloqueado,false);bloqueado=true;eventos.push("lock");
        try{return await usar();}finally{bloqueado=false;eventos.push("unlock");}
      });
      cola=siguiente.catch(()=>{});return siguiente;
    },
    async validarProyecto(p){assert(bloqueado);return disponible&&p===proyecto;},
    async leerEntrada(p,r){assert(bloqueado);assert.equal(p,proyecto);return copia(archivos.get(r)??null);},
    async estadoDocumentos(p,rutas){
      assert(bloqueado);assert.equal(p,proyecto);
      falla("documentos");
      return rutas.map(ruta=>({ruta,conocido:true,abierto:ocupados.has(ruta),sucio:ocupados.has(ruta),conflicto:false,guardando:false}));
    },
    async leerRegistro(p,o){assert(bloqueado);return copia(registro.get(clave(p,o))??null);},
    async crearRegistroExclusivo(p,o,r){
      assert(bloqueado);assert.equal(r.estado,"preparado");eventos.push("journal-crear");falla("antes-journal");
      const c=clave(p,o);if(registro.has(c))return false;
      registro.set(c,copia(r));falla("despues-journal");return true;
    },
    async actualizarRegistroCAS(p,o,previo,sig){
      assert(bloqueado);eventos.push("journal-"+sig.estado);falla("antes-"+sig.estado);
      const c=clave(p,o);assert.deepEqual(registro.get(c),previo);registro.set(c,copia(sig));falla("despues-"+sig.estado);return true;
    },
    async leerStaging(p,o){assert(bloqueado);falla("leer-staging");return copia(staging.get(clave(p,o))??null);},
    async crearStagingExclusivo(p,o,marca,b){
      assert(bloqueado);eventos.push("respaldo-crear");falla("antes-staging");
      const c=clave(p,o);assert.equal(registro.get(c)?.estado,"preparado");
      if(staging.has(c))return false;
      staging.set(c,{marca,bytes:b.slice()});falla("despues-staging");return true;
    },
    async retirarStagingPropio(p,o,marca,sha,longitud){
      assert(bloqueado);eventos.push("respaldo-retirar");falla("antes-retirar");
      const c=clave(p,o),s=staging.get(c);assert.equal(registro.get(c).estado,"cancelando");
      if(s?.marca!==marca || s.bytes.byteLength!==longitud)return false;
      const d=new Uint8Array(await crypto.subtle.digest("SHA-256",s.bytes));
      if(Array.from(d,b=>b.toString(16).padStart(2,"0")).join("")!==sha)return false;
      staging.delete(c);falla("despues-retirar");return true;
    },
  };
  return {a,archivos,registro,staging,eventos,fallos,ocupados,clave,
    cambiarProyecto(v){disponible=v;},sinMutar(){assert.deepEqual(archivos.get(origen),{tipo:"archivo",bytes});
      assert.equal(archivos.has(destino),false);assert.deepEqual(archivos.get("AndroidManifest.xml"),{tipo:"archivo",bytes:Uint8Array.from([1,2])});}};
}
const inspeccionar=s=>inspeccionarJournalRenombre(proyecto,operacion,s.a);
const continuar=s=>continuarRespaldoRenombre(proyecto,operacion,s.a);
const cancelar=s=>cancelarRespaldoRenombre(proyecto,operacion,s.a);
const revisar=s=>revisarRenombreArchivo(args,s.a);
const preparar=async s=>prepararRespaldoRenombre(await revisar(s),s.a);
const fallo=()=>{throw Error("interrupcion simulada");};
const mutaciones=s=>s.eventos.filter(e=>e!=="lock"&&e!=="unlock");

test("review not writable; durable journal precedes exclusive backup; zero project mutations and idempotent continuation/cancellation",async()=>{
 const s=simular(),plan=await revisar(s);
 assert.equal(plan.estado,"preparado");assert.equal(plan.bytes,bytes.length);assert.equal(mutaciones(s).length,0);
 assert.equal((await prepararRespaldoRenombre(plan,s.a)).estado,"solo-respaldo-verificado");
 assert.deepEqual(mutaciones(s),["journal-crear","respaldo-crear","journal-respaldo-verificado"]);
 const respaldo=s.staging.get(s.clave(proyecto,operacion));
 assert.deepEqual(respaldo.bytes,bytes);
 assert.equal(JSON.parse(respaldo.marca).proyecto,proyecto);
 s.sinMutar();
 assert.equal((await inspeccionar(s)).estado,"solo-respaldo-verificado");
 assert.equal((await continuar(s)).estado,"solo-respaldo-verificado");
 assert.equal((await cancelar(s)).estado,"cancelado");s.sinMutar();
 assert.equal(s.staging.size,0);assert.equal(s.registro.size,1);
 const n=mutaciones(s).length;assert.equal((await cancelar(s)).estado,"cancelado");assert.equal(mutaciones(s).length,n);
});

test("stale same-size source, destination directory or existing identical bytes, open/unknown document and host mismatch veto before journal",async()=>{
 for(const cambio of [
  s=>s.archivos.set(origen,{tipo:"archivo",bytes:Uint8Array.from(bytes,e=>e^1)}),
  s=>s.archivos.set(destino,{tipo:"archivo",bytes:bytes.slice()}),
  s=>s.archivos.set(destino,{tipo:"directorio"}),
  s=>s.ocupados.add(origen),s=>s.ocupados.add(destino),
  s=>{s.a.estadoDocumentos=async()=>[];},
 ]){
   const s=simular(),p=await revisar(s);cambio(s);const antes=structuredClone(s.archivos);
   const r=await prepararRespaldoRenombre(p,s.a);
   assert.notEqual(r.estado,"solo-respaldo-verificado");assert.equal(s.registro.size,0);assert.equal(s.staging.size,0);
   assert.deepEqual(s.archivos,antes);assert.equal(mutaciones(s).length,0);
 }
 const s=simular(),p=await revisar(s),otro=simular();
 await assert.rejects(prepararRespaldoRenombre(p,otro.a),/autentica|auténtica/);
 await assert.rejects(prepararRespaldoRenombre({...p},s.a),/auténtica/);
 s.sinMutar();otro.sinMutar();
});

test("crash before journal never stages, after journal can resume; journal before stage verified",async()=>{
 const s=simular(),p=await revisar(s);s.fallos.set("antes-journal",fallo);
 await assert.rejects(prepararRespaldoRenombre(p,s.a));
 assert.equal(s.registro.size,0);assert.equal(s.staging.size,0);s.sinMutar();
 s.fallos.set("despues-journal",fallo);
 await assert.rejects(prepararRespaldoRenombre(p,s.a));
 assert.equal(s.registro.size,1);assert.equal(s.staging.size,0);
 assert.equal((await inspeccionar(s)).estado,"respaldo-pendiente");
 assert.equal((await continuar(s)).estado,"solo-respaldo-verificado");s.sinMutar();
});

test("crashes after backup and before/after phase CAS recover by verified bytes, without duplicate copy",async()=>{
 for(const punto of ["despues-staging","antes-respaldo-verificado","despues-respaldo-verificado"]){
   const s=simular();s.fallos.set(punto,fallo);
   await assert.rejects(preparar(s));s.sinMutar();
   assert.equal(s.staging.size,1);
   assert.equal((await inspeccionar(s)).estado,punto.startsWith("despues-respaldo")?"solo-respaldo-verificado":"respaldo-confirmable");
   assert.equal((await continuar(s)).estado,"solo-respaldo-verificado");s.sinMutar();
   assert.equal(mutaciones(s).filter(e=>e==="respaldo-crear").length,1);
 }
});

test("cancellation crash before or after removing verified owned stage retains journal and resumes",async()=>{
 for(const punto of ["antes-cancelando","despues-cancelando","antes-retirar","despues-retirar","antes-cancelado","despues-cancelado"]){
   const s=simular();await preparar(s);s.fallos.set(punto,fallo);
   await assert.rejects(cancelar(s));s.sinMutar();
   const r=s.registro.get(s.clave(proyecto,operacion));assert.ok(["respaldo-verificado","cancelando","cancelado"].includes(r.estado));
   assert.equal((await cancelar(s)).estado,"cancelado");s.sinMutar();assert.equal(s.staging.size,0);
 }
});

test("same bytes without durable owner mark, corrupt bytes, missing source, occupied destination or dirty document never remove stage",async()=>{
 for(const cambio of [
  s=>s.staging.get(s.clave(proyecto,operacion)).marca="otro",
  s=>s.staging.get(s.clave(proyecto,operacion)).bytes[0]^=1,
  s=>s.archivos.delete(origen),s=>s.archivos.get(origen).bytes[0]^=1,
  s=>s.archivos.set(destino,{tipo:"archivo",bytes:bytes.slice()}),
  s=>s.ocupados.add(origen),
 ]){
   const s=simular();await preparar(s);cambio(s);const antes=structuredClone(s.archivos),staging=structuredClone(s.staging);
   const r=await cancelar(s);assert.notEqual(r.estado,"cancelado");assert.deepEqual(s.staging,staging);
   assert.deepEqual(s.archivos,antes);assert.equal(mutaciones(s).includes("respaldo-retirar"),false);
 }
 const s=simular();await preparar(s);s.cambiarProyecto(false);
 await assert.rejects(cancelar(s),/Proyecto no disponible/);assert.equal(s.staging.size,1);s.sinMutar();
});

test("project changes during creation leave durable evidence and never claim verified",async()=>{
 const s=simular();s.fallos.set("despues-staging",()=>s.archivos.get(origen).bytes[0]^=1);
 const r=await preparar(s);assert.equal(r.estado,"origen-cambio");assert.equal(r.registro.estado,"preparado");
 assert.equal(s.staging.size,1);assert.equal((await inspeccionar(s)).estado,"origen-cambio");
 assert.equal((await cancelar(s)).estado,"origen-cambio");assert.equal(s.staging.size,1);
});

test("prepared without stage can cancel; abandoned stage without journal cannot be retired; malformed records stop",async()=>{
 const s=simular();s.fallos.set("despues-journal",fallo);await assert.rejects(preparar(s));
 assert.equal((await cancelar(s)).estado,"cancelado");s.sinMutar();
 const t=simular();await preparar(t);t.registro.clear();
 assert.equal((await inspeccionar(t)).estado,"sin-journal");assert.equal((await cancelar(t)).estado,"sin-journal");
 assert.equal(t.staging.size,1);t.sinMutar();
 const u=simular();await preparar(u);u.registro.get(u.clave(proyecto,operacion)).proyecto=otroProyecto;
 await assert.rejects(cancelar(u),/otra operación/);assert.equal(u.staging.size,1);u.sinMutar();
});

test("guardrails: only validated UUID and file basename in same parent; no reserved routes; no generic write/delete capability",async()=>{
 const s=simular();
 for(const x of [
  {origen:"../fuera",destino:"destino"}, {destino:"res/raw/../destino"},
  {destino:"res/otro/destino.dat"}, {destino:origen}, {origen:"AndroidManifest.xml",destino:"otro.xml"},
  {origen:"res/__deps/x.dat",destino:"res/__deps/y.dat"},
  {origen:"deps.lock.json",destino:"x.json"},{proyecto:"../x"}, {operacion:proyecto}
 ])await assert.rejects(revisarRenombreArchivo({...args,...x},s.a));
 assert.equal(mutaciones(s).length,0);s.sinMutar();
 assert.equal(s.a.escribirEntrada,undefined);assert.equal(s.a.borrarEntrada,undefined);assert.equal(s.a.renombrarEntrada,undefined);
});

test("concurrent continuation serialized by the project lock; no duplicate stage creation",async()=>{
 const s=simular();s.fallos.set("despues-journal",fallo);await assert.rejects(preparar(s));
 const [a,b]=await Promise.all([continuar(s),continuar(s)]);
 assert.equal(a.estado,"solo-respaldo-verificado");assert.equal(b.estado,"solo-respaldo-verificado");
 assert.equal(mutaciones(s).filter(e=>e==="respaldo-crear").length,1);s.sinMutar();
});

test("unknown, conflict, unsaved and saving states independently fail even for closed routes",async()=>{
 for(const [clave,valor] of [["conocido",false],["conflicto",true],["sucio",true],["guardando",true],["abierto",true]]){
   const s=simular();
   s.a.estadoDocumentos=async(p,rutas)=>rutas.map((ruta,i)=>({ruta,conocido:true,abierto:false,sucio:false,conflicto:false,guardando:false,...(!i?{[clave]:valor}:{})}));
   await assert.rejects(revisar(s));assert.equal(mutaciones(s).length,0);s.sinMutar();
 }
});

test("ambiguous durable acknowledgements are not mistaken for a commit",async()=>{
 const s=simular(),p=await revisar(s),crear=s.a.crearRegistroExclusivo;
 s.a.crearRegistroExclusivo=async(...args)=>{await crear(...args);return false;};
 await assert.rejects(prepararRespaldoRenombre(p,s.a),/journal/);
 assert.equal(s.staging.size,0);assert.equal((await inspeccionar(s)).estado,"respaldo-pendiente");
 s.a.crearRegistroExclusivo=crear;assert.equal((await continuar(s)).estado,"solo-respaldo-verificado");
 const cas=s.a.actualizarRegistroCAS;
 s.a.actualizarRegistroCAS=async(...args)=>{await cas(...args);return false;};
 await assert.rejects(cancelar(s),/Journal cambió/);
 assert.equal(s.staging.size,1);assert.equal((await inspeccionar(s)).estado,"cancelacion-pendiente");
 s.a.actualizarRegistroCAS=cas;assert.equal((await cancelar(s)).estado,"cancelado");s.sinMutar();
});

test("zero length is a valid file and its backup, not missing; cancelled record persists",async()=>{
 const s=simular();s.archivos.set(origen,{tipo:"archivo",bytes:new Uint8Array()});
 const p=await revisar(s);assert.equal(p.bytes,0);
 assert.equal((await prepararRespaldoRenombre(p,s.a)).estado,"solo-respaldo-verificado");
 assert.ok(s.staging.has(s.clave(proyecto,operacion)));
 assert.equal((await cancelar(s)).estado,"cancelado");
 assert.equal(s.archivos.get(origen).bytes.byteLength,0);assert.equal(s.archivos.has(destino),false);
 assert.equal(s.registro.get(s.clave(proyecto,operacion)).estado,"cancelado");
});

test("source changes after durable cancellation intent preserve the backup and both paths",async()=>{
 const s=simular();await preparar(s);
 s.fallos.set("despues-cancelando",()=>s.archivos.get(origen).bytes[0]^=1);
 const resultado=await cancelar(s);
 assert.equal(resultado.estado,"origen-cambio");assert.equal(resultado.registro.estado,"cancelando");
 assert.equal(s.staging.size,1);assert.equal(mutaciones(s).includes("respaldo-retirar"),false);
 assert.equal(s.archivos.has(origen),true);assert.equal(s.archivos.has(destino),false);
});
