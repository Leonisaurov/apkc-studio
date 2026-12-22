import assert from "node:assert/strict";
import test from "node:test";
import {buscarTextoGuardado,coincidenciaSigueVisible} from "./busqueda-texto-copia.mjs";

const entrada=(r)=>({ruta:"/proyectos/de-prueba/"+r,rel:r});
const bytes=(txt)=>({bytes:new TextEncoder().encode(txt)});

test("rutas, posiciones UTF-16, CRLF, BOM y revalidación",async()=>{
  const texto="inicio\n🙂 buscar y buscar\nfin";
  const r=await buscarTextoGuardado([entrada("uno.txt"),entrada("dos.txt")],"buscar",
    ruta=>ruta.endsWith("uno.txt") ? bytes("\ufeff"+texto.replaceAll("\n","\r\n")) : bytes("ajeno"));
  assert.deepEqual(r.resultados.map(x=>[x.rel,x.linea,x.indice]),[["uno.txt",2,10],["uno.txt",2,19]]);
  assert.equal(coincidenciaSigueVisible(texto,r.resultados[0]),true);
  assert.equal(coincidenciaSigueVisible("x"+texto,r.resultados[0]),false);
  assert.equal(r.limite,false);
});

test("resultados, archivos y bytes acotados; fallos se contabilizan",async()=>{
  const r=await buscarTextoGuardado([entrada("lleno")],"a",()=>bytes("a".repeat(101)));
  assert.equal(r.resultados.length,100);assert.equal(r.limite,true);
  let leidos=0;
  const muchos=Array.from({length:300},(_,i)=>entrada(String(i)));
  const max=await buscarTextoGuardado(muchos,"z",()=>{leidos++;throw Error();});
  assert.equal(leidos,256);assert.equal(max.omitidos,256);assert.equal(max.limite,true);
  leidos=0;
  const grande=bytes("a".repeat(512*1024));
  const tope=await buscarTextoGuardado(muchos,"z",()=>{leidos++;return grande;});
  assert.equal(leidos,8);assert.equal(tope.limite,true);
});

test("cancela antes de usar los resultados de una lectura y descarta consultas vacías",async()=>{
  const c=new AbortController();
  await assert.rejects(buscarTextoGuardado([entrada("uno")],"x",()=>{
    c.abort();return bytes("x");
  },c.signal),{name:"AbortError"});
  await assert.rejects(buscarTextoGuardado([],"\n",()=>bytes("")),TypeError);
});

test("índice incremental relee bytes y detecta cambios del mismo tamaño, sin vaciar todas las fichas",async()=>{
  const {crearIndiceTextoCopia}=await import("./indice-texto-copia.mjs");
  const indice=crearIndiceTextoCopia("/proyecto-prueba");
  const a="/proyecto-prueba/a.java",b="/proyecto-prueba/b.xml";
  const enc=new TextEncoder(), docs=new Map([[a,enc.encode("línea\r\n".repeat(137)+"antes")],[b,enc.encode("\uFEFFantes")]]);
  const archivos=[{ruta:a,rel:"a.java"},{ruta:b,rel:"b.xml"}];
  let lecturas=0;
  const leer=ruta=>{lecturas++;return {bytes:docs.get(ruta)};};
  const buscar=(q,lista=archivos)=>buscarTextoGuardado(lista,q,leer,null,indice);
  const primero=await buscar("antes");
  assert.deepEqual(primero.resultados.map(r=>[r.ruta,r.linea,r.extracto]),[[a,138,"antes"],[b,1,"antes"]]);
  assert.equal(primero.originales.get(b),"\uFEFFantes");
  assert.equal((await buscar("línea")).resultados[63].linea,64);
  assert.equal((await buscar("línea")).resultados[64].linea,65);
  assert.equal(indice.estadisticas().lecturasNuevas,2);
  // Mutar el mismo objeto Uint8Array, mismo tamaño, sin notificación OPFS.
  const anterior=docs.get(a);anterior.set(enc.encode("nuevo"),anterior.length-5);
  const segundo=await buscar("nuevo");
  assert.deepEqual(segundo.resultados.map(r=>[r.ruta,r.linea]),[[a,138]]);
  assert.equal(indice.estadisticas().lecturasNuevas,3);
  assert.equal(indice.estadisticas().reutilizadas,3);
  assert.equal(lecturas,6);
  await buscar("nuevo",[archivos[0]]);
  assert.equal(indice.estadisticas().archivos,1);
});

test("el índice limita memoria, no cruza proyectos y no reutiliza UTF-8 dañado",async()=>{
  const {crearIndiceTextoCopia}=await import("./indice-texto-copia.mjs");
  const indice=crearIndiceTextoCopia("/p");
  const datos=new Uint8Array(512*1024).fill(65);
  for(let i=0;i<10;i++)indice.analizar("/p/"+i,datos);
  assert.equal(indice.estadisticas().archivos,8);
  assert.equal(indice.estadisticas().bytes,4*1024*1024);
  assert.throws(()=>indice.analizar("/pa/afuera",datos),TypeError);
  assert.throws(()=>indice.analizar("/p/9",new Uint8Array([255])),TypeError);
  assert.equal(indice.estadisticas().archivos,7);
  for(let i=0;i<330;i++)indice.analizar("/p/min/"+i,new Uint8Array([65]));
  assert.equal(indice.estadisticas().archivos,256);
  assert.equal(indice.estadisticas().bytes,256);
});
