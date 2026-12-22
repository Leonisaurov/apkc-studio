import test from "node:test";
import assert from "node:assert/strict";
import {planificarActivacionDependencias,revalidarActivacionDependencias} from "./plan-activacion-dependencias.mjs";
import {inventariarDependencias,RUTA_LOCK_DEPS} from "./inventario-dependencias-copia.mjs";
import {sha256Hex} from "./planes-dependencias.js";
import {zipDelArbol} from "./proyecto.js";
const id="01234567-89ab-4cde-8fab-0123456789ab";
const enc=new TextEncoder(),json=b=>JSON.parse(new TextDecoder().decode(b));
const captura=entradas=>({identidad:{id,root:"/proyectos/"+id},entradas});
const jar=zipDelArbol([["META-INF/MANIFEST.MF",enc.encode("Manifest-Version: 1.0\n\n")]]);
const aar=zipDelArbol([["classes.jar",jar],["res/values/a.xml",enc.encode("<resources/>")]]);
async function origen(nombre,extension,bytes,extra={}){
 const fichero="deps/com.example/lib/1.0/"+nombre;
 return {coordenada:"com.example:lib:1.0",fuente:"https://local.example/studio/"+fichero,licencia:"CC0-1.0",
  artefacto:{fichero,extension,bytes:bytes.length,sha256:await sha256Hex(bytes)},...extra};
}
async function aplicarLocal(plan,entradas){
 const q=await revalidarActivacionDependencias(plan,captura(entradas));
 return [...entradas.filter(([r])=>!q.legado||r!==q.legado.ruta),
   ...q.crear.map(f=>[f.ruta,f.bytes]),...(q.legado?[[q.legado.ruta,q.legado.bytes]]:[])];
}
test("JAR original SHA/length verified, declared metadata attached to matching file; no transitives",async()=>{
 const catalogo=await origen("lib.jar","jar",jar),p=await planificarActivacionDependencias(captura([]),[{nombre:"lib.jar",bytes:jar,catalogo}]);
 const f=p.archivos[0];assert.equal(f.catalogo.relacion,"identico");assert.equal(f.sha256,catalogo.artefacto.sha256);
 const entradas=await aplicarLocal(p,[]),i=await inventariarDependencias(entradas);
 assert.equal(i.archivos[0].coordenada,catalogo.coordenada);assert.equal(i.archivos[0].licencia,catalogo.licencia);
 assert.equal(i.archivos[0].transitivas,null);assert.deepEqual(i.archivos[0].catalogo.artefacto,catalogo.artefacto);
 assert.deepEqual(json(i.propuesta).archivos[0].catalogo,f.catalogo);
 const alterado=jar.slice();alterado[10]^=1;
 await assert.rejects(planificarActivacionDependencias(captura([]),[{nombre:"lib.jar",bytes:alterado,catalogo}]),/ya no coincide/);
 const cambiadas=entradas.map(([r,b])=>[r,r==="jar/lib.jar"?alterado:b]);
 const no=await inventariarDependencias(cambiadas);assert.equal(no.archivos[0].coordenada,null);assert.equal(no.archivos[0].catalogo,undefined);
});
test("AAR original and components have separate SHA and declared origin",async()=>{
 const catalogo=await origen("lib.aar","aar",aar),p=await planificarActivacionDependencias(captura([]),[{nombre:"lib.aar",bytes:aar,catalogo}]);
 assert.ok(p.archivos.length>=2);
 for(const f of p.archivos){
   assert.equal(f.catalogo.relacion,"componente");assert.equal(f.catalogo.artefacto.sha256,await sha256Hex(aar));assert.notEqual(f.sha256,f.catalogo.artefacto.sha256);
 }
 const i=await inventariarDependencias(await aplicarLocal(p,[]));
 assert.ok(i.archivos.every(a=>a.coordenada===catalogo.coordenada&&a.transitivas===null&&a.catalogo.relacion==="componente"));
});
test("metadata-only plan retains existing bytes and valid old lock until explicit update",async()=>{
 const local=await planificarActivacionDependencias(captura([]),[{nombre:"lib.jar",bytes:jar}]);
 const inicial=await aplicarLocal(local,[]),previo=await inventariarDependencias(inicial);
 const conLock=[...inicial,[RUTA_LOCK_DEPS,previo.propuesta]];
 const catalogo=await origen("lib.jar","jar",jar);
 const p=await planificarActivacionDependencias(captura(conLock),[{nombre:"lib.jar",bytes:jar,catalogo}]);
 assert.equal(p.nuevos,0);assert.equal(p.metadatosNuevos,1);
 const entrada=await aplicarLocal(p,conLock);
 assert.deepEqual(entrada.find(([r])=>r===RUTA_LOCK_DEPS)[1],previo.propuesta);
 const i=await inventariarDependencias(entrada);
 assert.equal(i.coincide,false);assert.equal(i.diferenciasLock[0].tipo,"metadatos");
 assert.equal(i.lockSha256,await sha256Hex(previo.propuesta));
 const ya=await planificarActivacionDependencias(captura(entrada),[{nombre:"lib.jar",bytes:jar,catalogo}]);
 assert.equal(ya.metadatosNuevos,0);assert.equal((await revalidarActivacionDependencias(ya,captura(entrada))).legado,null);
 await assert.rejects(planificarActivacionDependencias(captura(entrada),[{nombre:"lib.jar",bytes:jar,catalogo:{...catalogo,licencia:"MIT"}}]),/diferente/);
 const otro=await inventariarDependencias(entrada.map(([r,b])=>[r,r===RUTA_LOCK_DEPS?i.propuesta:b]));
 assert.equal(otro.coincide,true);assert.equal(otro.diferenciasLock.length,0);
});
test("same-size file change revokes metadata; extras preserved on unchanged lock entries",async()=>{
 const catalogo=await origen("lib.jar","jar",jar),p=await planificarActivacionDependencias(captura([]),[{nombre:"lib.jar",bytes:jar,catalogo}]);
 const entrada=await aplicarLocal(p,[]),inv=await inventariarDependencias(entrada);
 const l=json(inv.propuesta);l.nota="personal";l.archivos[0].extra="anotación";
 const guardado=enc.encode(JSON.stringify(l));
 const igual=await inventariarDependencias([...entrada,[RUTA_LOCK_DEPS,guardado]]);
 assert.equal(igual.coincide,true);assert.equal(json(igual.propuesta).nota,"personal");assert.equal(json(igual.propuesta).archivos[0].extra,"anotación");
 const otro=jar.slice();otro[10]^=1;
 const cambiado=await inventariarDependencias([...entrada.map(([r,b])=>[r,r==="jar/lib.jar"?otro:b]),[RUTA_LOCK_DEPS,guardado]]);
 assert.equal(cambiado.diferenciasLock[0].tipo,"bytes");assert.equal(cambiado.archivos[0].catalogo,undefined);
 assert.equal(json(cambiado.propuesta).archivos[0].extra,undefined);
 const corrupto=await inventariarDependencias([...entrada,[RUTA_LOCK_DEPS,enc.encode("no JSON")]]);
 assert.equal(corrupto.lockValido,false);assert.equal(corrupto.coincide,false);
});
