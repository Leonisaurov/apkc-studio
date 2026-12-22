import test from "node:test";
import assert from "node:assert/strict";
import {diagnosticarFalloBuildCopia} from "./diagnostico-build-copia.mjs";
const raiz="/proyectos/abcdefde-abcd-4abc-8abc-000000000000",h="a".repeat(64);
const archivos=new Map([["src/uno/Main.java",h],["src/dos/Main.java",h],["src/A.java",h],["res/layout/main.xml",h],["AndroidManifest.xml",h]]);
const interpretar=consola=>diagnosticarFalloBuildCopia({raiz,revision:h,archivos,consola,codigo:1});
test("Resuelve ubicación real por ruta o basename inequívoco, nunca ajeno",()=>{
  const resultado=interpretar([
    "\x1b[31m[compile] A.java: linea 2: linea 4, columna 7: tipo desconocido\x1b[0m",
    "[compile] Main.java: linea 1: error ambiguo",
    "[link] "+raiz+"/res/layout/main.xml:3:5: atributo inválido",
    "[compile] /otro/src/A.java:2: error ajeno",
    "[compile] ../A.java:2: ruta inválida",
    "[compile] AndroidManifest.xml:2: documento incorrecto",
  ].join("\n"));
  assert.deepEqual(resultado.avisos.map(a=>[a.ruta,a.numero,a.columna]),[
    ["src/A.java",4,7],[null,null,null],["res/layout/main.xml",3,5],[null,null,null],[null,null,null],["AndroidManifest.xml",2,null]
  ]);
  assert.equal(resultado.avisos[0].mensaje,"tipo desconocido");
  assert.equal(resultado.avisos[0].digest,h);
});
test("Acota, elimina secuencias de terminal y ignora mensajes ajenos a fase",()=>{
  const r=interpretar("no es una fase\n[compile] A.java:3: una cosa\n[compile] A.java:3: una cosa\n[build] --storepass secreto\n"+
    Array.from({length:200},(_,i)=>"[compile] A.java:"+i+": error "+i).join("\n"));
  assert.equal(r.avisos.length,60);
  assert.ok(!r.avisos.some(x=>x.mensaje.includes("secreto")));
  assert.throws(()=>diagnosticarFalloBuildCopia({raiz,revision:h,archivos,codigo:0,consola:""}),TypeError);
});
