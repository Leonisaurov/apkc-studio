import test from "node:test";
import assert from "node:assert/strict";
import {crearLecturaPngGuardado,MAX_BYTES_PNG,medirPng} from "./visor-png-copia.mjs";
const raiz="/proyectos/propio/";
const relativa=r=>{if(!r.startsWith(raiz)||r.includes(".."))throw Error("Fuera");return r.slice(raiz.length);};
test("lector neutro materializa File/Blob y copia bytes binarios",async()=>{
 const bytes=new Uint8Array([137,80,78,71,0,255,128]),f=new Blob([bytes]);
 const x=crearLecturaPngGuardado({relativa,abrir:async()=>f});
 assert.deepEqual([...new Uint8Array(await (await x(raiz+"a.png")).arrayBuffer())],[...bytes]);
 const y=crearLecturaPngGuardado({relativa,abrir:async()=>bytes});
 const captura=await y(raiz+"b.PNG");bytes.fill(0);
 assert.deepEqual([...new Uint8Array(await captura.arrayBuffer())],[137,80,78,71,0,255,128]);
 await assert.rejects(medirPng(captura),/no es un PNG/);
});
test("fuera, extensión, ausencia, cota y cancelación no decodifican ni abren",async()=>{
 let n=0;const x=crearLecturaPngGuardado({relativa,abrir:async()=>{n++;return null;}});
 await assert.rejects(x("/otro/a.png"),/Fuera/);await assert.rejects(x(raiz+"../a.png"),/Fuera/);
 await assert.rejects(x(raiz+"a.txt"),/Solo/);
 const a=new AbortController();a.abort();await assert.rejects(x(raiz+"a.png",a.signal),{name:"AbortError"});
 assert.equal(n,0);await assert.rejects(x(raiz+"a.png"),/ya no existe/);assert.equal(n,1);
 const y=crearLecturaPngGuardado({relativa,abrir:async()=>new Uint8Array(MAX_BYTES_PNG+1)});
 await assert.rejects(y(raiz+"a.png"),/8 MiB/);
 const z=crearLecturaPngGuardado({relativa,abrir:async()=>({size:0})});
 await assert.rejects(z(raiz+"a.png"),/no verificables/);
 const b=new AbortController(),w=crearLecturaPngGuardado({relativa,abrir:async()=>{b.abort();return new Blob();}});
 await assert.rejects(w(raiz+"a.png",b.signal),{name:"AbortError"});
});
