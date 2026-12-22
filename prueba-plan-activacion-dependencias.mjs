import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {zipDelArbol} from "./proyecto.js";
import {planificarActivacionDependencias as planificar,revalidarActivacionDependencias as revalidar,
  aplicarActivacionDependencias as aplicar} from "./plan-activacion-dependencias.mjs";

const id="12345678-abcd-1234-abcd-123456789abc";
const identidad={id,root:"/proyectos/"+id};
const b=s=>new TextEncoder().encode(s),sha=x=>createHash("sha256").update(x).digest("hex");
const json=x=>b(JSON.stringify(x)),parse=x=>JSON.parse(new TextDecoder().decode(x));
const jar=zipDelArbol([["META-INF/MANIFEST.MF",b("Manifest-Version: 1.0\n")],["fixture.txt",b("inert")]]);
const otroJar=zipDelArbol([["fixture.txt",b("different")]]);
const so=b("inert native fixture"),xml=b("<resources/>"),manifest=b("<manifest/>");
const archivo=(nombre,bytes)=>({nombre,bytes});
const captura=(extra=[],ident=identidad)=>({identidad:ident,entradas:[["AndroidManifest.xml",manifest],...extra]});
const aar=zipDelArbol([["classes.jar",jar],["libs/add.jar",otroJar],["jni/x86/libfixture.so",so],
  ["res/values/strings.xml",xml],["AndroidManifest.xml",manifest]]);
const zip=zipDelArbol([["jar/",b("")],["jar/fixture.jar",jar],["lib/x86/libfixture.so",so],
  ["res/__deps/abcdef01/values/strings.xml",xml]]);
const MAX=32*1024*1024;

test("lector ZIP real y planes existentes: previsualiza destino, hash, bytes y procedencia",async()=>{
  const p=await planificar(captura(),[archivo("source.aar",aar),archivo("pack.zip",zip)]);
  assert.equal(p.proyectoId,id);assert.equal(p.nuevos,6);assert.equal(p.existentes,0);
  assert(p.archivos.some(f=>f.ruta==="jar/source.jar"&&f.sha256===sha(jar)&&f.bytes===jar.length&&f.origen==="source.aar → classes.jar"));
  assert(p.archivos.some(f=>f.ruta==="lib/x86/libfixture.so"&&f.sha256===sha(so)));
  assert(p.archivos.some(f=>f.ruta==="res/__deps/abcdef01/values/strings.xml"));
  assert(p.archivos.some(f=>f.ruta.startsWith("res/__deps/")&&f.ruta.endsWith("/values/strings.xml")&&f.origen.startsWith("source.aar")));
  assert(p.avisos.some(a=>a.includes("no activadas")));assert(p.avisos.some(a=>a.includes("Repetición idéntica")));
  assert(Object.isFrozen(p)&&Object.isFrozen(p.archivos)&&Object.isFrozen(p.archivos[0]));
  const q=await revalidar(p,captura());
  assert.deepEqual(q.crear.map(f=>f.ruta),p.archivos.map(f=>f.ruta));
  assert.deepEqual(parse(q.legado.bytes).artefactos.map(a=>a.ruta),p.archivos.map(f=>f.ruta));
  assert.equal(q.legado.anterior,null);
});
test("idempotencia y colisiones exactas / de archivo-carpeta",async()=>{
  const p=await planificar(captura([["jar/fixture.jar",jar]]),[archivo("fixture.jar",jar),archivo("fixture.jar",jar)]);
  assert.equal(p.nuevos,0);assert.equal(p.existentes,1);
  const q=await revalidar(p,captura([["jar/fixture.jar",jar]]));
  assert.deepEqual(q,{crear:[],legado:null});
  await assert.rejects(planificar(captura(),[archivo("fixture.jar",jar),archivo("fixture.jar",otroJar)]),/Colisión/);
  await assert.rejects(planificar(captura([["jar/fixture.jar",otroJar]]),[archivo("fixture.jar",jar)]),/bytes distintos/);
  await assert.rejects(planificar(captura([["jar",b("file")]]),[archivo("fixture.jar",jar)]),/archivo\/carpeta/);
  await assert.rejects(planificar(captura([["jar/fixture.jar/a.txt",b("sub")]]),[archivo("fixture.jar",jar)]),/archivo\/carpeta/);
});
test("paquete fuera de ámbito, ZIP roto y UUID ajeno rechazan sin escribir",async()=>{
  const fuera=zipDelArbol([["jar/fixture.jar",jar],["src/Example.java",b("class Example {}")]]);
  await assert.rejects(planificar(captura(),[archivo("bad.zip",fuera)]),/fuera/);
  await assert.rejects(planificar(captura(),[archivo("bad.aar",b("corrupt"))]),/zip/);
  const corrupto=zipDelArbol([["jar/fixture.jar",jar]]).slice();
  const v=new DataView(corrupto.buffer,corrupto.byteOffset,corrupto.byteLength);
  const primero=30+v.getUint16(26,true)+v.getUint16(28,true);
  corrupto[primero]^=1;
  await assert.rejects(planificar(captura(),[archivo("bad-crc.zip",corrupto)]),/CRC/);
  await assert.rejects(planificar(captura([], {id,root:"/proyecto"}),[archivo("fixture.jar",jar)]),/UUID/);
  await assert.rejects(planificar(captura(),[archivo("../fixture.jar",jar)]),/inválido/);
});
test("la captura completa se revalida sin mutación ni alias de bytes",async()=>{
  const seleccionado=jar.slice(),snap=captura([["src/F.java",b("class F {}")]]);
  const p=await planificar(snap,[archivo("fixture.jar",seleccionado)]);
  seleccionado.fill(0);
  const q=await revalidar(p,snap);
  assert.equal(sha(q.crear[0].bytes),sha(jar));
  q.crear[0].bytes.fill(0);q.legado.bytes.fill(0);
  assert.equal(sha((await revalidar(p,snap)).crear[0].bytes),sha(jar));
  await assert.rejects(revalidar(p,captura([["src/F.java",b("class G {}")]])),/cambió/);
  const id2="12345678-abcd-1234-abcd-123456789abd";
  await assert.rejects(revalidar(p,captura([], {id:id2,root:"/proyectos/"+id2})),/cambió/);
  await assert.rejects(revalidar({...p},snap),/desconocido/);
  assert.equal(snap.entradas.length,2);
});
test("registro append mantiene fichas y metadata legado, lock sin cambios",async()=>{
  const old={ruta:"jar/existing.jar",bytes:otroJar.length,sha256:sha(otroJar),origen:"previous",extra:{keep:true}};
  const reg=json({version:1,generado:"old",custom:"keep",artefactos:[old]}),lock=b("invalid but retained");
  const c=captura([["jar/existing.jar",otroJar],["deps.importado.json",reg],["deps.lock.json",lock]]);
  const p=await planificar(c,[archivo("fixture.jar",jar),archivo("existing.jar",otroJar)]);
  const q=await revalidar(p,c);
  assert.equal(p.lockPresente,true);assert.deepEqual(q.legado.anterior,reg);
  assert.deepEqual(parse(q.legado.bytes),{version:1,generado:"old",custom:"keep",artefactos:[old,
    {ruta:"jar/fixture.jar",bytes:jar.length,sha256:sha(jar),origen:"fixture.jar"}]});
  assert.deepEqual(q.crear.map(f=>f.ruta),["jar/fixture.jar"]);
  assert.equal(new TextDecoder().decode(c.entradas.at(-1)[1]),"invalid but retained");
  await assert.rejects(revalidar(p,captura([["jar/existing.jar",otroJar],
    ["deps.importado.json",reg],["deps.lock.json",b("different lock")]])),/cambió/);
  await assert.rejects(planificar(captura([["deps.importado.json",b("invalid")]]),[archivo("fixture.jar",jar)]),/legado inválido/);
});
test("presupuestos de origen, expansión, resultado y nodos implícitos",async()=>{
  const enorme=new Uint8Array(MAX+1);
  await assert.rejects(planificar(captura(),[archivo("huge.jar",enorme)]),/32 MiB/);
  await assert.rejects(planificar(captura([["data.bin",new Uint8Array(MAX-manifest.length)]]),[archivo("fixture.jar",jar)]),/32 MiB/);
  const muchos=Array.from({length:5000},(_,i)=>["a"+i+"/file",b("")]);
  await assert.rejects(planificar(captura(muchos),[archivo("fixture.jar",jar)]),/9,999/);
  const abortador=new AbortController();abortador.abort();
  await assert.rejects(planificar(captura(),[archivo("fixture.jar",jar)],{signal:abortador.signal}),{name:"AbortError"});
});
function memoria(extra=[],{fallar,fallarRollback=false}={}) {
  const datos=new Map([["AndroidManifest.xml",manifest],...extra]);let bajo=false;
  const operaciones=[];
  const adapter={
    async conBloqueo(p,t){assert.equal(p,id);assert(!bajo);bajo=true;try{return await t();}finally{bajo=false;}},
    async capturar(p){assert(bajo);assert.equal(p,id);return {identidad,entradas:[...datos]};},
    async crear(p,ruta,bytes){assert(bajo);assert.equal(p,id);assert(!datos.has(ruta));operaciones.push(["crear",ruta]);
      if(fallar===ruta)throw new Error("fallo inyectado");
      datos.set(ruta,bytes.slice());return async()=>{assert(bajo);operaciones.push(["deshacer",ruta]);if(fallarRollback)throw Error("rollback");datos.delete(ruta);};},
    async anexarLegado(p,ruta,anterior,bytes){assert(bajo);assert.equal(ruta,"deps.importado.json");assert.deepEqual(datos.get(ruta)??null,anterior);
      operaciones.push(["legado",ruta]);if(fallar===ruta)throw new Error("fallo inyectado");
      datos.set(ruta,bytes.slice());return async()=>{assert(bajo);if(anterior)datos.set(ruta,anterior);else datos.delete(ruta);};}
  };
  return {datos,adapter,operaciones,captura:()=>({identidad,entradas:[...datos]})};
}
test("transacción bajo candado: solo crea nuevas y anexa registro; revalida de nuevo",async()=>{
  const lock=b("lock"),m=memoria([["deps.lock.json",lock],["jar/existing.jar",otroJar]]);
  const p=await planificar(m.captura(),[archivo("existing.jar",otroJar),archivo("fixture.jar",jar)]);
  assert.deepEqual(await aplicar(p,m.adapter),{creadas:["jar/fixture.jar"],existentes:1,registroActualizado:true});
  assert.deepEqual(m.operaciones,[["crear","jar/fixture.jar"],["legado","deps.importado.json"]]);
  assert.deepEqual(m.datos.get("deps.lock.json"),lock);
  await assert.rejects(aplicar(p,m.adapter),/cambió/);
});
test("rollback de solo creaciones propias; publicación del fallo si restaura mal",async()=>{
  for(const fallo of ["jar/z.jar","deps.importado.json"]){
    const old=b("existing"),m=memoria([["deps.lock.json",old],["jar/existing.jar",otroJar]],{fallar:fallo});
    const p=await planificar(m.captura(),[archivo("a.jar",jar),archivo("z.jar",otroJar)]);
    await assert.rejects(aplicar(p,m.adapter),/fallo inyectado/);
    assert.deepEqual([...m.datos.keys()],["AndroidManifest.xml","deps.lock.json","jar/existing.jar"]);
  }
  const m=memoria([],{fallar:"jar/z.jar",fallarRollback:true});
  const p=await planificar(m.captura(),[archivo("a.jar",jar),archivo("z.jar",otroJar)]);
  await assert.rejects(aplicar(p,m.adapter),/restauración incompleta/);
});
