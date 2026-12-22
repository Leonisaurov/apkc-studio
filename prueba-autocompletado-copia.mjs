import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {zipDelArbol} from "./proyecto.js";
import {crearSeleccionSdk,crearCatalogoSdk,CATALOGO_SDK} from "./catalogo-sdk.mjs";
import {crearAutocompletadoCopia,COTAS_COMPLETADO} from "./autocompletado-copia.mjs";
const proyectoId="abcdefde-abcd-4abc-8abc-000000000000",otroId="abcdefde-abcd-4abc-8abc-000000000001";
const enc=new TextEncoder();
const dos=n=>[n>>8&255,n&255];
function clase(nombre,superclase,metodos) {
  const cp=[];
  function utf(s){const b=enc.encode(s);cp.push([1,...dos(b.length),...b]);return cp.length;}
  function ref(s){const i=utf(s);cp.push([7,...dos(i)]);return cp.length;}
  const esta=ref(nombre),superId=superclase?ref(superclase):0;
  const ms=metodos.map(([n,d,a])=>[a,utf(n),utf(d)]);
  return Uint8Array.from([0xca,0xfe,0xba,0xbe,0,0,0,52,...dos(cp.length+1),...cp.flat(),
    ...dos(0x421),...dos(esta),...dos(superId),0,0,0,0,...dos(ms.length),
    ...ms.flatMap(([a,n,d])=>[...dos(a),...dos(n),...dos(d),0,0]),0,0]);
}
function jar(sufijo) {
  return zipDelArbol([
    ["a/Same.class",clase("a/Same","a/Base",[["alpha"+sufijo,"()V",0x401],["oculto","()V",0x102]])],
    ["b/Same.class",clase("b/Same","java/lang/Object",[["beta"+sufijo,"()V",0x109]])],
    ["a/Base.class",clase("a/Base","java/lang/Object",[["inherited"+sufijo,"()V",0x401],["inherited"+sufijo,"(I)V",0x401]])],
    ["java/lang/Object.class",clase("java/lang/Object",null,[])],
  ]);
}
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
async function fixture() {
  const a=new Uint8Array(jar("Uno")),b=new Uint8Array(jar("Dos"));
  const descriptor=CATALOGO_SDK.porId("google-34");
  const fichas=await Promise.all([a,b].map(async (bytes,i)=>({...descriptor,id:"fixture-"+i,revision:"fixture-"+i,bytes:bytes.length,sha256:await sha(bytes)})));
  const catalogo=crearCatalogoSdk({descriptores:fichas});
  const selecciones=fichas.map(d=>crearSeleccionSdk({proyectoId,descriptorId:d.id,compileSdk:34,minSdk:21,targetSdk:34,catalogo}));
  const rutas=fichas.map(d=>catalogo.rutaCanonica(d));
  return {a,b,catalogo,selecciones,rutas};
}
function q(texto,seleccion,extra={}) {
  return {proyectoId,ruta:"/proyectos/"+proyectoId+"/src/A.java",texto,cursor:texto.length,
    seleccion,epoca:1,contexto:1,...extra};
}
test("ZIP sintético: huella real, alternativas explícitas, métodos públicos y heredados exactos",async()=>{
  const f=await fixture();let lecturas=0;
  const vista=crearAutocompletadoCopia({catalogo:f.catalogo,leerJar:path=>{
    assert.equal(path,f.rutas[0]);lecturas++;return f.a;
  }});
  const [s]=f.selecciones;
  const clases=await vista.consultar(q("😀 Same",s));
  assert.equal(clases.desde,3);assert.equal(clases.hasta,7);
  assert.equal(clases.estado,"parcial");
  assert.deepEqual(clases.lista.map(x=>x.insertar),["a.Same","b.Same"]);
  assert.equal(clases.sdk.sha256,await sha(f.a));
  assert.deepEqual((await vista.consultar(q("Same.",s))).alternativas,["a.Same","b.Same"]);
  const metodos=(await vista.consultar(q("a.Same.",s))).lista;
  assert.deepEqual(metodos.map(x=>x.texto),["alphaUno","inheritedUno","inheritedUno"]);
  assert.ok(metodos.some(x=>x.pista.startsWith("a.Base")));
  const otro=(await vista.consultar(q("b.Same.be",s))).lista;
  assert.equal(otro[0].texto,"betaUno");assert.match(otro[0].pista,/static/);
  assert.equal((await vista.consultar(q("// Same.",s))).estado,"sin-contexto");
  assert.equal(lecturas,1);
});
test("SDK ausente, descriptor falsificado, tamaño/huella modificados, cambio de época",async()=>{
  const f=await fixture();let lecturas=0;
  const buffer=Buffer.from(f.a);
  const vista=crearAutocompletadoCopia({catalogo:f.catalogo,leerJar:()=>{lecturas++;return buffer;}});
  const [s]=f.selecciones;
  assert.equal((await vista.consultar(q("Same",null))).estado,"sin-sdk");
  assert.equal((await vista.consultar(q("Same",{...s,sha256:"0".repeat(64)}))).estado,"sdk-invalido");
  assert.equal((await vista.consultar(q("Same",{...s,proyectoId:otroId}))).estado,"sdk-invalido");
  assert.equal(lecturas,0);
  await vista.consultar(q("Same",s));
  // El proveedor puede modificar su buffer después de la lectura: no el índice verificado.
  buffer.fill(0);
  assert.ok((await vista.consultar(q("a.Same.",s))).lista.some(x=>x.texto==="alphaUno"));
  assert.equal((await vista.consultar(q("Same",s,{epoca:2}))).estado,"sdk-invalido");
  assert.equal(lecturas,2);
  const ausente=crearAutocompletadoCopia({catalogo:f.catalogo,leerJar:()=>null});
  assert.equal((await ausente.consultar(q("Same",s))).estado,"sin-sdk");
  const corto=crearAutocompletadoCopia({catalogo:f.catalogo,leerJar:()=>new Uint8Array(1)});
  assert.equal((await corto.consultar(q("Same",s))).estado,"sdk-invalido");
  vista.cerrar();assert.equal(await vista.consultar(q("Same",s)),null);
});
test("Cambio de SDK invalida respuestas asíncronas y no mezcla clases de revisiones",async()=>{
  const f=await fixture(),peticiones=[];
  const vista=crearAutocompletadoCopia({catalogo:f.catalogo,leerJar:(ruta,{signal})=>new Promise(resolve=>peticiones.push({ruta,signal,resolve}))});
  const a=vista.consultar(q("a.Same.",f.selecciones[0]));
  while(!peticiones.length)await new Promise(r=>setImmediate(r));
  const b=vista.consultar(q("a.Same.",f.selecciones[1]));
  assert.equal(peticiones[0].signal.aborted,true);
  assert.equal(peticiones.length,1);
  peticiones[0].resolve(f.a);
  assert.equal((await a).estado,"obsoleto");
  while(peticiones.length<2)await new Promise(r=>setImmediate(r));
  assert.equal(peticiones[1].ruta,f.rutas[1]);peticiones[1].resolve(f.b);
  const resultado=await b;
  assert.ok(resultado.lista.some(x=>x.texto==="alphaDos"));
  assert.ok(!resultado.lista.some(x=>x.texto==="alphaUno"));
  assert.equal(resultado.sdk.sha256,await sha(f.b));
});
test("XML sugiere recursos positivos del mismo proyecto y contexto sin consultar SDK",async()=>{
  const vista=crearAutocompletadoCopia({leerJar:()=>{throw new Error("no debe leer SDK");}});
  const texto='<TextView android:text="@string/fo';
  const inventario={proyectoId,contexto:1,recursos:{string:new Set(["foo","formal","bar"])}};
  const xml={ruta:"/proyectos/"+proyectoId+"/res/layout/main.xml",inventario};
  const r=await vista.consultar(q(texto,null,xml));
  assert.ok(r.lista.some(x=>x.insertar==="foo"));assert.equal(r.sdk,null);
  assert.equal(r.estado,"parcial");
  const stale=await vista.consultar(q(texto,null,{...xml,contexto:2}));
  assert.ok(!stale.lista.some(x=>x.insertar==="foo"));
  assert.ok(!(await vista.consultar(q(texto,null,{...xml,inventario:{...inventario,proyectoId:otroId}}))).lista.some(x=>x.insertar==="foo"));
  assert.equal((await vista.consultar(q("a".repeat(COTAS_COMPLETADO.texto+1),null))).estado,"limitado");
  await assert.rejects(()=>vista.consultar(q("Same",null,{ruta:"/proyectos/"+otroId+"/a.java"})));
});
test("SDK Google 34 real verificado: Manifest ambiguo, sobrecarga TextView, Button hereda View",{skip:!process.env.APKC_JAR_COMPLETADO},async()=>{
  const bytes=await readFile(process.env.APKC_JAR_COMPLETADO);let lecturas=0;
  const s=crearSeleccionSdk({proyectoId,descriptorId:"google-34",compileSdk:34,minSdk:21,targetSdk:34});
  const vista=crearAutocompletadoCopia({leerJar:()=>{lecturas++;return bytes;}});
  assert.deepEqual((await vista.consultar(q("Manifest.",s))).alternativas,["android.Manifest","java.util.jar.Manifest"]);
  const text=(await vista.consultar(q("android.widget.TextView.setText",s))).lista;
  assert.ok(text.filter(x=>x.texto==="setText").length>=2);
  const boton=(await vista.consultar(q("android.widget.Button.findViewById",s))).lista;
  assert.ok(boton.some(x=>x.texto==="findViewById"&&x.pista.startsWith("android.view.View")));
  assert.equal(lecturas,1);
});
