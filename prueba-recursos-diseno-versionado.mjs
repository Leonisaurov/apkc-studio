import test from "node:test";
import assert from "node:assert/strict";
import {crearLectorValoresDiseno} from "./recursos-diseno-copia.mjs";
const raiz="/proyectos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",val=raiz+"/res/values/base.xml",man=raiz+"/AndroidManifest.xml",rel="res/layout/main.xml";
const entradas=[{rel:"AndroidManifest.xml",ruta:man},{rel:"res/values/base.xml",ruta:val}];
test("recursos y manifiesto usan snapshot y borrador con base verificada, no lector live",async()=>{
 const drafts=new Map([[val,"<resources><color name='color'>#123456</color></resources>"]]),docs=new Map([[val,{texto:drafts.get(val),guardado:"base",revision:"rev"}]]);
 const leidos=[],validos=[];let vivo=true;
 const lector=crearLectorValoresDiseno({entradas,leer:()=>assert.fail("lectura no fijada"),borrador:r=>drafts.get(r),documento:r=>docs.get(r),
   capturar:async()=>({revision:3,leer:async r=>{leidos.push(r);return "<manifest/>";},validarDocumento:async d=>{validos.push(d);return true;},sigueVigente:async()=>vivo})});
 const c=lector.obtener(rel),r=await c.promesa;
 assert.equal(r.colores.color,"#123456");assert.equal(r.manifiesto,"<manifest/>");assert.equal(c.vista.revision,3);
 assert.deepEqual(leidos,[man]);assert.deepEqual(validos,[docs.get(val)]);assert.equal(lector.obtener(rel),c);
 vivo=false;lector.invalidar();const obsoleto=lector.obtener(rel);assert.equal(await obsoleto.promesa,null);assert.match(obsoleto.error.message,/cambió/);
});
test("borrador con documento base distinto bloquea; conflicto no se sustituye por disco",async()=>{
 const drafts=new Map([[man,"<manifest/>"]]),leer=[];
 const lector=crearLectorValoresDiseno({entradas:entradas.slice(0,1),leer:()=>assert.fail(),borrador:r=>drafts.get(r),documento:r=>({texto:drafts.get(r)}),
   capturar:async()=>({revision:0,leer:async r=>{leer.push(r);return "<otro/>";},validarDocumento:async()=>false,sigueVigente:async()=>true})});
 const a=lector.obtener(rel);assert.equal(await a.promesa,null);assert.match(a.error.message,/obsoleto/);
 drafts.set(man,null);const b=await lector.obtener(rel).promesa;
 assert.equal(b.manifiesto,null);assert.deepEqual(leer,[]);
});
