import test from "node:test";
import assert from "node:assert/strict";
import {crearCatalogoDependenciasCopia,esActivableCatalogo,rutaCacheCatalogo,leerCacheCatalogo} from "./catalogo-dependencias-copia.mjs";
import {sha256Hex} from "./planes-dependencias.js";
import {planificarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
const BASE="https://sitio.example/apkc-studio/", enc=new TextEncoder();
const datos=enc.encode("fixture JAR sin ejecutar");
const id="01234567-89ab-4cde-8fab-0123456789ab";
const coordenada="com.example:fixture:1.0";
async function crearEntrada(extra={}) {
  return {coordenada,grupo:"com.example",artefacto:"fixture",version:"1.0",
    extension:"jar",fichero:"deps/com/example/fixture/1.0/fixture.jar",
    bytes:datos.length,sha256:await sha256Hex(datos),licencia:"CC0-1.0",
    licencia_url:"https://externo.invalid/licencia",proveedor:"Proveedor sintético",
    descripcion:"Biblioteca de álgebra",fecha:"2026-12-22",...extra};
}
const json=x=>new Response(JSON.stringify(x),{headers:{"content-type":"application/json"}});
function indice(artefactos){return json({version:1,generado:"2026-12-22",artefactos});}
function captura(entradas=[]){return {identidad:{id,root:"/proyectos/"+id},entradas};}
function servidor(artefactos,bytes=datos){
  let solicitudes=[];
  return {solicitudes,fetchImpl:async(url,op)=>{
    solicitudes.push({url,op});
    if(url===BASE+"deps-index.json")return indice(artefactos);
    if(url===BASE+artefactos[0].fichero)return new Response(bytes);
    assert.fail("Petición no autorizada: "+url);
  }};
}
test("catalog query is explicit; local metadata and exact coordinate search; no third-party requests",async()=>{
  const ficha=await crearEntrada(), pom=await crearEntrada({coordenada:"com.example:descriptor:2.0",
    artefacto:"descriptor",version:"2.0",extension:"pom",fichero:"deps/descriptor.pom"});
  const s=servidor([ficha,pom]);
  const c=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:s.fetchImpl,leerCache:async()=>({estado:"ausente"})});
  assert.equal(s.solicitudes.length,0);
  const i=await c.cargar();
  assert.equal(s.solicitudes.length,1);assert.ok(Object.isFrozen(i.artefactos[0]));
  assert.deepEqual(c.buscar(i,"algebra sintetico").map(a=>a.coordenada),[coordenada,pom.coordenada]);
  assert.deepEqual(c.buscar(i," COM.example:fixture:1.0 ","exacta"),[]);
  assert.equal(c.buscar(i," "+coordenada+" ","exacta")[0].coordenada,coordenada);
  assert.equal(c.buscar(i,"CC0-1.0","metadatos").length,2);
  assert.equal(esActivableCatalogo(pom),false);
  assert.equal(esActivableCatalogo({...ficha,bytes:33*1024*1024}),false);
  assert.equal(s.solicitudes.length,1);
  const r=await c.obtener(i,coordenada);
  assert.equal(r.fuente,"origen");assert.equal(await r.archivo.text(),new TextDecoder().decode(datos));
  assert.equal(s.solicitudes.length,2);
  for(const {url,op} of s.solicitudes){
    assert.ok(url.startsWith(BASE));assert.equal(op.mode,"same-origin");
    assert.equal(op.redirect,"error");assert.equal(op.cache,"no-store");
  }
  await assert.rejects(c.obtener({...i},coordenada),/consulta/i);
  const plan=await planificarActivacionDependencias(captura(),[{nombre:r.ficha.nombre,bytes:new Uint8Array(await r.archivo.arrayBuffer())}]);
  assert.equal(plan.nuevos,1);assert.equal(plan.archivos[0].ruta,"jar/fixture.jar");
  assert.equal(plan.archivos[0].sha256,ficha.sha256);
  await assert.rejects(planificarActivacionDependencias(captura([["jar/fixture.jar",enc.encode("distinto")]]),
    [{nombre:r.ficha.nombre,bytes:datos}]),/bytes distintos/);
});
test("exact canonical cache can be used offline after an index load; invalid cache falls back without writing",async()=>{
  const ficha=await crearEntrada(),s=servidor([ficha]);
  let offline=false,cacheDatos=datos.slice();
  const c=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:(...args)=>{
    if(offline)throw Error("offline");return s.fetchImpl(...args);
  },leerCache:async()=>({estado:"leido",bytes:cacheDatos})});
  const i=await c.cargar();offline=true;
  const a=await c.obtener(i,coordenada);
  assert.equal(a.fuente,"cache-canonica");assert.equal(a.estadoCache,"verificado");
  cacheDatos.fill(88);
  assert.deepEqual(new Uint8Array(await a.archivo.arrayBuffer()),datos);
  await assert.rejects(c.obtener(i,coordenada),/offline/);
  offline=false;
  const b=await c.obtener(i,coordenada);
  assert.equal(b.fuente,"origen");assert.equal(b.estadoCache,"invalido");
  assert.ok(cacheDatos.every(x=>x===88));assert.equal(s.solicitudes.length,2);
});
test("reject missing or forged index, redirect, size or SHA; abort is forwarded",async()=>{
  const ficha=await crearEntrada();
  for(const mala of [
    {...ficha,fichero:"https://externo.invalid/f.jar"},
    {...ficha,fichero:"deps/../f.jar"},
    {...ficha,coordenada:"otra:coord:1"},
  ]){
    const c=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:async()=>indice([mala])});
    await assert.rejects(c.cargar(),/no válido/);
  }
  const duplicada=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:async()=>indice([ficha,ficha])});
  await assert.rejects(duplicada.cargar(),/coordenada repetida/);
  const falta=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:async()=>new Response("",{status:404})});
  await assert.rejects(falta.cargar(),/no hay deps-index.json/);
  const redirect=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:async()=>({redirected:true,url:"https://externo.invalid/",ok:true})});
  await assert.rejects(redirect.cargar(),/no pertenece/);
  for(const bytes of [enc.encode("corto"),new Uint8Array(datos.length+1),new Uint8Array(datos.length).fill(65)]){
    const s=servidor([ficha],bytes),c=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:s.fetchImpl,leerCache:async()=>({estado:"ausente"})});
    const i=await c.cargar();await assert.rejects(c.obtener(i,coordenada),/tamaño|sha-256|pasa de/i);
  }
  const abort=new AbortController();
  const c=crearCatalogoDependenciasCopia({base:BASE,fetchImpl:async(_url,op)=>{
    assert.equal(op.signal,abort.signal);abort.abort();return indice([ficha]);
  }});
  await assert.rejects(c.cargar(abort.signal),{name:"AbortError"});
});
test("canonical OPFS path reads with legacy shared lock and refuses mismatched size before reading",async()=>{
  const ficha=await crearEntrada();
  assert.equal(rutaCacheCatalogo(ficha),"/deps/com.example/fixture/1.0/fixture.jar");
  const recorrida=[];let lecturas=0,size=datos.length,lock=false;
  const dir={async getDirectoryHandle(n){assert.ok(lock);recorrida.push(n);return dir;},
    async getFileHandle(n){assert.ok(lock);recorrida.push(n);return {getFile:async()=>({
      size,arrayBuffer:async()=>{assert.ok(lock);lecturas++;return datos.slice().buffer;}
    })};}};
  const locks={async request(n,o,fn){assert.equal(n,"apkc-studio:/proyecto");assert.equal(o.mode,"shared");
    lock=true;try{return await fn();}finally{lock=false;}}};
  const storage={async getDirectory(){return dir;}};
  assert.equal((await leerCacheCatalogo(ficha,{storage,locks})).estado,"leido");
  assert.deepEqual(recorrida,["deps","com.example","fixture","1.0","fixture.jar"]);
  size++;assert.equal((await leerCacheCatalogo(ficha,{storage,locks})).estado,"invalido");
  assert.equal(lecturas,1);
});
