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
