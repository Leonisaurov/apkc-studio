import test from "node:test";
import assert from "node:assert/strict";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {leerInventarioDependenciasProyecto,mismaPropuestaDependencias,inventariarDependencias} from "./inventario-dependencias-copia.mjs";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",otro="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const identidad=crearIdentidadProyecto({id,nombre:"Deps",package:"com.ejemplo.deps"}),bytes=s=>new TextEncoder().encode(s);
const entradas=[["AndroidManifest.xml",bytes("<manifest/>")],["jar/demo.jar",bytes("jar fixture")]];
test("dos proveedores describen los mismos bytes y la identidad no se mezcla",async()=>{
 const propuesta=(await inventariarDependencias(entradas)).propuesta,c=[...entradas,["deps.lock.json",propuesta]];
 const legacy=await leerInventarioDependenciasProyecto({id,capturar:async()=>({identidad,entradas:c})});
 const v2=await leerInventarioDependenciasProyecto({id,capturar:async()=>({identidad,entradas:c,revision:1,sigueVigente:async()=>true})});
 assert.deepEqual(legacy.inventario,v2.inventario);assert.equal(v2.inventario.coincide,true);
 assert.equal(mismaPropuestaDependencias(legacy,v2),false);
 assert.equal(mismaPropuestaDependencias(v2,v2),true);
 assert.equal(mismaPropuestaDependencias(v2,{...v2,revision:2}),false);
 await assert.rejects(leerInventarioDependenciasProyecto({id:otro,capturar:async()=>({identidad,entradas:c})}),/otro UUID/);
});
test("versión obsoleta, error de transporte, cancelación y lock corrupto se distinguen",async()=>{
 const leer=capturar=>leerInventarioDependenciasProyecto({id,capturar});
 await assert.rejects(leer(async()=>({identidad,entradas,revision:0})),/Revisión/);
 let n=0;await assert.rejects(leer(async()=>({identidad,entradas,revision:0,sigueVigente:async()=>++n===1})),/cambió/);
 await assert.rejects(leer(async()=>{throw Error("captura no verificable");}),/no verificable/);
 await assert.rejects(leerInventarioDependenciasProyecto({id,capturar:async()=>{throw Error("no debe abrir");},signal:AbortSignal.abort()}),/abort/i);
 const c=await leer(async()=>({identidad,entradas:[...entradas,["deps.lock.json",bytes("{")]],revision:1,sigueVigente:async()=>true}));
 assert.equal(c.inventario.lockPresente,true);assert.equal(c.inventario.lockValido,false);assert.equal(c.inventario.coincide,false);
 assert.equal(c.inventario.archivos[0].coordenada,null);assert.match(c.inventario.avisos.join(" "),/lock inválido/);
 const d=await leer(async()=>({identidad,entradas:[...entradas,["deps.lock.json",bytes("[")]],revision:1,sigueVigente:async()=>true}));
 assert.deepEqual(c.inventario.propuesta,d.inventario.propuesta);
 assert.equal(mismaPropuestaDependencias(c,d),false); // bytes corruptos distintos, propuesta igual
});
test("grafo de dependencias publicado tiene allowlist y ambos precaches; fixture no es parte del grafo",async()=>{
 const {readFile}=await import("node:fs/promises"),{posix}=await import("node:path");
 const leer=nombre=>readFile(new URL(nombre,import.meta.url),"utf8");
 const servidor=await leer("servidor.js"),sw=await leer("sw.js");
 const listado=(s,patron)=>new Set([...s.match(patron)[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]));
 const allow=listado(servidor,/const FICHEROS_SERVIBLES = new Set\(\[([\s\S]*?)\]\);/);
 const carpetas=listado(servidor,/const CARPETAS_SERVIBLES = new Set\(\[([\s\S]*?)\]\);/);
 const cacheDev=listado(servidor,/const SHELL = \[([\s\S]*?)\];/),cachePub=listado(sw,/const SHELL = \[([\s\S]*?)\];/);
 const vistos=new Set;
 async function explorar(r){
   if(vistos.has(r))return;vistos.add(r);const s=await leer(r);
   for(const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.(?:mjs|js))["']/g))
     await explorar(posix.normalize(posix.join(posix.dirname(r),m[1])));
 }
 await explorar("dependencias-copia.mjs");
 for(const r of vistos){
   assert(!r.includes("fixture"),r);assert(allow.has(r)||carpetas.has(r.split("/")[0]),"allowlist: "+r);
   assert(cacheDev.has("./"+r),"cache dev: "+r);assert(cachePub.has("./"+r),"cache público: "+r);
 }
 assert(vistos.has("proveedor-dependencias-copia.mjs"));
 assert(!allow.has("proveedor-dependencias-copia-fixture.mjs"));
 assert(!cacheDev.has("./proveedor-dependencias-copia-fixture.mjs"));assert(!cachePub.has("./proveedor-dependencias-copia-fixture.mjs"));
 console.log("Grafo dependencias:",vistos.size,"módulos con ambos precaches");
});
