import test from "node:test";
import assert from "node:assert/strict";
import {conLecturaTextoBusqueda} from "./editor-copia-opfs.mjs";
import {buscarTextoGuardado} from "./busqueda-texto-copia.mjs";
import {crearIndiceTextoCopia} from "./indice-texto-copia.mjs";

const RAIZ="/proyectos/fixture";
const enc=new TextEncoder(), dec=new TextDecoder();
const falta=()=>Object.assign(Error("falta"),{name:"NotFoundError"});
function mundo() {
  const datos=new Map([["src/com/A.java",enc.encode("\ufefflínea\r\n🙂 antes")],
    ["src/com/B.java",enc.encode("antes")],["res/layout/main.xml",enc.encode("<antes/>")],
    ["res/raw/bad.dat",new Uint8Array([0,1])],["build/hidden.txt",enc.encode("antes")]]);
  const cuenta={locks:0,raiz:0,validar:0,dirs:0,files:0,bytes:0};
  let agarrado=false, antesBytes=null, antesEnumerar=null;
  const directorio=(ruta="")=>({
    kind:"directory",name:ruta.split("/").at(-1),
    async *values() {
      assert.ok(agarrado);
      const nombres=new Map();
      const prefijo=ruta?ruta+"/":"";
      for(const k of datos.keys())if(k.startsWith(prefijo)){
        const [nombre,...resto]=k.slice(prefijo.length).split("/");
        nombres.set(nombre,resto.length>0);
      }
      for(const [nombre,dir] of nombres){
        await antesEnumerar?.();
        yield dir?directorio(prefijo+nombre):{kind:"file",name:nombre};
      }
    },
    async getDirectoryHandle(nombre) {
      assert.ok(agarrado);cuenta.dirs++;
      const r=ruta?ruta+"/"+nombre:nombre;
      if(![...datos.keys()].some(k=>k.startsWith(r+"/")))throw falta();
      return directorio(r);
    },
    async getFileHandle(nombre) {
      assert.ok(agarrado);cuenta.files++;
      const r=ruta?ruta+"/"+nombre:nombre;
      if(!datos.has(r))throw falta();
      return {async getFile(){
        assert.ok(agarrado);
        if(!datos.has(r))throw falta();
        const b=datos.get(r);
        return {size:b.byteLength,async arrayBuffer(){
          assert.ok(agarrado);cuenta.bytes++;await antesBytes?.(r);
          return new Uint8Array(b).buffer;
        }};
      }};
    }
  });
  const locks={async request(nombre,op,fn){
    assert.equal(nombre,"proyecto-fixture");assert.equal(op.mode,"shared");
    op.signal?.throwIfAborted();cuenta.locks++;
    assert.equal(agarrado,false);agarrado=true;
    try{return await fn();}finally{agarrado=false;}
  }};
  const todos=Object.keys(Object.fromEntries(datos)).filter(r=>!r.startsWith("build/")).sort();
  return {datos,cuenta,locks,activo:()=>agarrado,todos,
    antesBytes:fn=>{antesBytes=fn;},antesEnumerar:fn=>{antesEnumerar=fn;},
    opciones(extra={}){return {locks,candado:"proyecto-fixture",raiz:RAIZ,
      validarRaiz:async()=>{assert.ok(agarrado);cuenta.validar++;},
      abrirRaiz:async()=>{assert.ok(agarrado);cuenta.raiz++;return directorio();},
      ...extra};}};
}
const entradas=rutas=>rutas.map(rel=>({rel,ruta:RAIZ+"/"+rel}));
// Baseline has binary rejection at adapter, so model same physical file rules.
const leerAnterior=(m,q,i)=>buscarTextoGuardado(entradas(m.todos),q,r=>{
  const bytes=m.datos.get(r.slice(RAIZ.length+1));if(bytes?.includes(0))throw Error("binario");
  return {bytes};
},undefined,i);
const buscar=(m,q,i,signal)=>conLecturaTextoBusqueda(m.opciones({signal,usar:(rutas,leer)=>
  buscarTextoGuardado(entradas(rutas),q,leer,signal,i)}));

test("same exact search output; one shared lock and root per query; directory hits reused only locally",async()=>{
  const m=mundo(), idx=crearIndiceTextoCopia(RAIZ);
  const antes=await leerAnterior(m,"antes",crearIndiceTextoCopia(RAIZ));
  const despues=await buscar(m,"antes",idx);
  assert.deepEqual(despues,antes);
  assert.equal(m.cuenta.locks,1);assert.equal(m.cuenta.raiz,1);assert.equal(m.cuenta.validar,1);
  // Five distinct parent path segments, not per-file root/path lookups.
  assert.equal(m.cuenta.dirs,5);assert.equal(m.cuenta.files,4);assert.equal(m.cuenta.bytes,4);
  m.datos.set("src/com/A.java",enc.encode("\ufefflínea\r\n🙂 nuevo")); // same size, no notification
  const siguiente=await buscar(m,"nuevo",idx);
  assert.equal(siguiente.resultados.length,1);assert.equal(siguiente.resultados[0].linea,2);
  assert.equal(m.cuenta.locks,2);assert.equal(m.cuenta.raiz,2);assert.equal(m.cuenta.files,8);
  assert.equal(m.cuenta.dirs,10);
  assert.equal(m.activo(),false);
});
test("scope, path, deletion and expired reader do not leak stale bytes",async()=>{
  const m=mundo();let escape;
  await conLecturaTextoBusqueda(m.opciones({usar:async(rutas,leer)=>{
    assert.ok(Object.isFrozen(rutas));escape=leer;
    await assert.rejects(leer("/proyectos/otro/src/A.java"),TypeError);
    await assert.rejects(leer(RAIZ+"/src/../src/A.java"),TypeError);
    await assert.rejects(leer(RAIZ+"/build/hidden.txt"),TypeError);
    assert.equal((await leer(RAIZ+"/src/no.java")).bytes,null);
    m.datos.delete("src/com/B.java");
    assert.equal((await leer(RAIZ+"/src/com/B.java")).bytes,null);
    const contenido=await leer(RAIZ+"/src/com/A.java");
    assert.match(dec.decode(contenido.bytes),/antes/);
  }}));
  await assert.rejects(escape(RAIZ+"/src/com/A.java"),/terminó/);
  assert.equal(m.activo(),false);
});
test("abort during directory enumeration or file bytes releases shared lock and returns no result",async()=>{
  const a=mundo(), ca=new AbortController();let invocada=false;
  a.antesEnumerar(()=>ca.abort());
  await assert.rejects(conLecturaTextoBusqueda(a.opciones({signal:ca.signal,usar:()=>{invocada=true;}})),{name:"AbortError"});
  assert.equal(invocada,false);assert.equal(a.activo(),false);assert.equal(a.cuenta.files,0);
  const b=mundo(), cb=new AbortController();
  b.antesBytes(()=>cb.abort());
  await assert.rejects(buscar(b,"antes",crearIndiceTextoCopia(RAIZ),cb.signal),{name:"AbortError"});
  assert.equal(b.activo(),false);assert.equal(b.cuenta.files,1);assert.equal(b.cuenta.bytes,1);
});
test("context validation under acquired lock rejects missing project before OPFS access",async()=>{
  const m=mundo();
  await assert.rejects(conLecturaTextoBusqueda(m.opciones({validarRaiz:()=>{
    assert.ok(m.activo());throw Error("proyecto ausente");
  },usar:()=>assert.fail("no buscar")})),/proyecto ausente/);
  assert.equal(m.cuenta.raiz,0);assert.equal(m.activo(),false);
});
