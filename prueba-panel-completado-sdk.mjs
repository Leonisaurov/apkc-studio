import {test} from "node:test";
import assert from "node:assert/strict";
import {zipDelArbol} from "./proyecto.js";
import {CATALOGO_SDK,crearCatalogoSdk} from "./catalogo-sdk.mjs";
import {capturarSdkCompletado} from "./captura-sdk-completado.mjs";
import {montarCompletadoCopia} from "./panel-completado-copia.mjs";
const A="abcdefde-abcd-4abc-8abc-000000000000",B="abcdefde-abcd-4abc-8abc-000000000001";
const enc=new TextEncoder(),dos=n=>[n>>8&255,n&255];
function clase(nombre){
  const b=enc.encode(nombre);
  return Uint8Array.from([0xca,0xfe,0xba,0xbe,0,0,0,52,0,3,1,...dos(b.length),...b,7,0,1,0,1,0,2,0,0,0,0,0,0,0,0,0,0]);
}
function nodo(){
  return {open:false,disabled:false,textContent:"",hijos:[],events:{},
    addEventListener(n,f){this.events[n]=f;},append(...h){this.hijos.push(...h);},
    replaceChildren(...h){this.hijos=h;},showModal(){this.open=true;},
    close(){this.open=false;queueMicrotask(()=>this.events.close?.());}};
}
test("panel: current SDK switch, ABA render/apply, corrupt/missing, two UUIDs, verified insertion",async()=>{
  const a=new Uint8Array(zipDelArbol([["a/ViewAlpha.class",clase("a/ViewAlpha")]]));
  const b=new Uint8Array(zipDelArbol([["b/ViewBeta.class",clase("b/ViewBeta")]]));
  const sha=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",x)),n=>n.toString(16).padStart(2,"0")).join("");
  const d=CATALOGO_SDK.porId("google-34");
  const catalogo=crearCatalogoSdk({descriptores:await Promise.all([a,b].map(async(bytes,i)=>({...d,id:"test-"+i,api:33+i,revision:"test-"+i,bytes:bytes.length,sha256:await sha(bytes)})))});
  let id=A,rev=0,n=0,modo="normal",gate=null,empezo=null,aplicado=[],text="View";
  const boton=nodo(),dialogo=nodo(),estado=nodo(),lista=nodo(),cerrar=nodo();
  const original=global.document;
  global.document={querySelector:()=>dialogo.open?dialogo:null,createElement:nodo};
  const obtener=()=>({proyectoId:id,ruta:"/proyectos/"+id+"/src/Main.java",texto:text,cursor:text.length,fin:text.length,revision:3,contexto:2,descriptorId:"test-"+n});
  const foto=s=>capturarSdkCompletado({proyectoId:s.proyectoId,descriptorId:s.descriptorId,
      ajuste:{id:s.proyectoId,revisionSdk:rev,revisionPapelera:0,manifiestoSha256:"c".repeat(64),compileSdk:33+n,minSdk:21,targetSdk:33,compileDeclarado:null},catalogo});
  const panel=montarCompletadoCopia({boton,dialogo,estado,lista,cerrar,obtener,capturarSdk:async s=>foto(s),catalogo,
    leerJar:async s=>{
      if(gate){empezo();const espera=gate;gate=null;await espera;}
      if(modo==="ausente")return null;
      const bytes=(s.descriptorId==="test-0"?a:b).slice();if(modo==="corrupto")bytes[0]^=1;
      return {ruta:s.rutaCanonica,bytes};
    },insertar:(s,desde,hasta,valor)=>aplicado.push({s,desde,hasta,valor}),enfocar(){}});
  const items=()=>lista.hijos.map(li=>li.hijos[0]);
  const abrir=async()=>{panel.actualizar();await panel.abrir();};
  const salir=async()=>{dialogo.close();await Promise.resolve();};
  try{
    await abrir();assert.deepEqual(items().map(x=>x.textContent),["ViewAlpha"]);await salir();
    n=1;rev++;await abrir();assert.deepEqual(items().map(x=>x.textContent),["ViewBeta"]);await salir();
    let soltar;gate=new Promise(r=>soltar=r);const inicio=new Promise(r=>empezo=r);
    const carga=abrir();await inicio;n=0;rev++;n=1;rev++;soltar();await carga;
    assert.equal(items().length,0);assert.match(estado.textContent,/cambió/);await salir();
    await abrir();const viejo=items()[0];assert.ok(viejo);rev+=2;
    await viejo.events.click();assert.equal(items().length,0);assert.deepEqual(aplicado,[]);await salir();
    await abrir();const corrupta=items()[0];modo="corrupto";
    await corrupta.events.click();assert.deepEqual(aplicado,[]);assert.equal(items().length,0);await salir();
    await abrir();assert.equal(items().length,0);await salir();modo="ausente";
    await abrir();assert.equal(items().length,0);await salir();modo="normal";
    id=B;await abrir();assert.deepEqual(items().map(x=>x.textContent),["ViewBeta"]);
    await items()[0].events.click();assert.equal(aplicado.length,1);assert.equal(aplicado[0].s.proyectoId,B);assert.equal(aplicado[0].valor,"b.ViewBeta");
  }finally{global.document=original;}
});
