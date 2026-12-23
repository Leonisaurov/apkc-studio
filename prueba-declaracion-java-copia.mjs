import {test} from "node:test";
import assert from "node:assert/strict";
import {referenciaJavaEn,rutasDeclaracionJava,buscarDeclaracionesJava,capturarDeclaracionJava,mismaCapturaDeclaracionJava} from "./declaracion-java-copia.mjs";
const raiz="/proyectos/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",rel="src/app/Main.java";
const enc=new TextEncoder();
function en(texto,buscar,pos=2){return referenciaJavaEn({rel,texto,inicio:texto.indexOf(buscar)+pos});}
const texto="\uFEFFpackage app;\r\nimport lib.types.Real;\r\nclass Main {\r\n// 😀 import lib.types.Comentario;\r\nString falsa=\"new lib.types.Falsa()\";\r\nString t=\"\"\"\nnew lib.types.Otra();\n\"\"\";\r\nObject f(){return new lib.types.Real();}\r\n}";
const origen={raiz,rel,texto,revision:"rev-1",inicio:texto.indexOf("lib.types.Real")+4};
const ref=referenciaJavaEn(origen);
const destino="src/lib/types/Real.java";
const docs=[{rel,texto},{rel:destino,texto:"package lib.types;\n// 😀 class Falsa {}\npublic final class Real { class Interna {} }"},
 {rel:"src/other/Real.java",texto:"package other; class Real {}"}];
test("import y new cualificados, comentarios/textos y posiciones UTF-16",()=>{
 assert.equal(ref.literal,"lib.types.Real");
 assert.equal(ref.contexto,"import");
 assert.equal(texto.slice(ref.inicio,ref.fin),"lib.types.Real");
 const p=texto.lastIndexOf("lib.types.Real")+4;
 assert.deepEqual(referenciaJavaEn({...origen,inicio:p}),{literal:"lib.types.Real",nombreCompleto:"lib.types.Real",contexto:"new",inicio:p-4,fin:p-4+"lib.types.Real".length});
 assert.equal(en(texto,"lib.types.Comentario"),null);
 assert.equal(en(texto,"lib.types.Falsa"),null);
 assert.equal(en(texto,"lib.types.Otra"),null);
 const pref="package app; import lib /* no referencia aquí */ .types.Real; class Main{}";
 assert.equal(en(pref,"no referencia"),null);
 assert.equal(en(pref,"types.Real").literal,"lib.types.Real");
 const seleccion=texto.indexOf("lib.types.Real");
 assert.equal(referenciaJavaEn({...origen,inicio:seleccion,fin:seleccion+"lib.types.Real".length}).literal,"lib.types.Real");
 assert.equal(referenciaJavaEn({...origen,inicio:seleccion,fin:seleccion+"lib.types.Real;".length}),null);
});
test("no adivina imports estáticos/wildcard, expresiones ni nombres simples",()=>{
 for(const [s,p] of [
  ["package app; import static lib.types.Real.metodo; class Main{}","lib.types.Real"],
  ["package app; import lib.types.*; class Main{}","lib.types"],
  ["package app; class Main {void f(){lib.types.Real.metodo();}}","lib.types.Real"],
  ["package app; import lib.types.Real; class Main {Object f(){return new Real();}}","Real()"],
  ["package app; class Main {void f(){String s=\"lib.types.Real\";}}","lib.types.Real"],
 ])assert.equal(en(s,p),null,s);
 assert.equal(en("package app; class Main extends p.Base {}","p.Base").contexto,"extends");
 assert.equal(en("package app; class Main implements p.Contract {}","p.Contract").contexto,"implements");
 assert.throws(()=>en("package app; import one.Real; import two.Real; class Main{}","one.Real"),/ambiguo/);
});
test("declaración top-level exacta por package, no por nombre de archivo ni tipos anidados",()=>{
 const r=buscarDeclaracionesJava({raiz,ref,documentos:docs});
 assert.equal(r.length,1);
 assert.equal(r[0].rel,destino);
 assert.equal(r[0].texto.slice(r[0].inicio,r[0].fin),"Real");
 const d=[{rel:"src/x/Incorrecto.java",texto:"package lib.types; @Deprecated interface Real {}"}];
 assert.equal(buscarDeclaracionesJava({raiz,ref,documentos:d})[0].tipo,"interface");
 const anidada=[{rel:destino,texto:"package lib.types; class Outer { class Real {} void f(){class Real2{}} }"}];
 assert.deepEqual(buscarDeclaracionesJava({raiz,ref,documentos:anidada}),[]);
 const falsa=[{rel:destino,texto:"package lib.types; class Other { String s=\"class Real {}\"; } /* class Real{} */"}];
 assert.deepEqual(buscarDeclaracionesJava({raiz,ref,documentos:falsa}),[]);
 for(const tipo of ["enum","record","@interface"]){
  const cabecera=tipo==="record"?"Real(int x)":"Real";
  const testDocs=[{rel:destino,texto:"package lib.types; "+tipo+" "+cabecera+" {}"}];
  assert.equal(buscarDeclaracionesJava({raiz,ref,documentos:testDocs})[0].tipo,tipo);
 }
});
test("duplicate qualified names, duplicate paths and source roots never choose arbitrary destination",()=>{
 assert.throws(()=>buscarDeclaracionesJava({raiz,ref,documentos:[...docs,{rel:"src/lib/types/Duplicate.java",texto:"package lib.types; class Real {}"}]}),/duplicada/);
 assert.throws(()=>buscarDeclaracionesJava({raiz,ref,documentos:[...docs,docs[1]]}),/duplicado/);
 assert.throws(()=>rutasDeclaracionJava([rel,"src/main/java/lib/types/Real.java"]),/ambiguo/);
 assert.deepEqual(rutasDeclaracionJava([rel,"build/Real.java","jar/Real.java","res/raw/Real.java","src/__deps/Real.java",destino]),[rel,destino].sort());
 assert.deepEqual(rutasDeclaracionJava(["src/main/java/a/A.java","src/main/java/b/B.java"]),["src/main/java/a/A.java","src/main/java/b/B.java"]);
 assert.throws(()=>rutasDeclaracionJava([rel,"src/../Other.java"]),/inválido/);
 assert.throws(()=>rutasDeclaracionJava(Array.from({length:129},(_,i)=>"src/C"+i+".java")),/cota/);
});
test("unsupported lexical inputs and incomplete declarations fail closed",()=>{
 for(const bad of [
  "package lib.types; class Real {",
  "package lib.types; class Real {} /*",
  "package lib.types; class Real {String s=\"bad\n}",
  "package lib.types; class Real { void f(){ (] } }",
  "package lib.types; cl\\u0061ss Real {}",
  "package lib.types; // bad\rclass Real {}",
  "package lib.types; something class Real {}",
  "class A {} package lib.types; class Real {}",
 ]){
  assert.throws(()=>buscarDeclaracionesJava({raiz,ref,documentos:[{rel:destino,texto:bad}]}),Error,bad);
 }
 assert.throws(()=>buscarDeclaracionesJava({raiz,ref,documentos:[{rel:destino,texto:"package lib.types; class Real {}"+" ".repeat(512*1024)}]}),/cota/);
});
test("read-only capture verifies origin revision/text, UUID, all saved candidates, and signal",async()=>{
 const map=new Map(docs.map(d=>[d.rel,d.texto]));let revision="rev-1";
 const leer=async rel=>({bytes:enc.encode(map.get(rel))});
 const captura=()=>capturarDeclaracionJava({origen,lista:[...map.keys()],leer,vigente:o=>o.revision===revision});
 const a=await captura(), b=await captura();
 assert(mismaCapturaDeclaracionJava(a,b));assert.equal(a.coincidencias.length,1);
 assert.equal(a.revision,"rev-1");
 map.set(destino,"package lib.types; class Real {}");
 const c=await captura();assert(!mismaCapturaDeclaracionJava(a,c));
 map.set("src/other/Real.java","package other; class Real { int x; }");
 assert(!mismaCapturaDeclaracionJava(c,await captura()));
 assert(!mismaCapturaDeclaracionJava(a,{...a,raiz:"/proyectos/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"}));
 assert(!mismaCapturaDeclaracionJava(a,{...a,revision:"rev-2"}));
 revision="rev-2";await assert.rejects(captura(),/cambió/);
 revision="rev-1";map.set(rel,texto+" ");await assert.rejects(captura(),/cambió/);
 map.set(rel,texto);
 const ac=new AbortController();ac.abort();
 await assert.rejects(capturarDeclaracionJava({origen,lista:[...map.keys()],leer,vigente:()=>true,signal:ac.signal}),/abort/i);
 let llamadas=0;
 await assert.rejects(capturarDeclaracionJava({origen,lista:[...map.keys()],leer:async r=>{llamadas++;if(llamadas===1)revision="rev-2";return leer(r);},vigente:o=>o.revision===revision}),/cambió/);
 assert(llamadas>0);
});
