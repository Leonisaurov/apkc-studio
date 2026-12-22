import test from "node:test";
import assert from "node:assert/strict";
import {crearLecturaProyectosPorTurno} from "./proyecto-editable-opfs.mjs";

test("Inicio y selector comparten solo solicitudes del mismo turno; papelera independiente",async()=>{
 const llamadas=[];
 const leer=crearLecturaProyectosPorTurno(o=>new Promise((resolve,reject)=>llamadas.push({o,resolve,reject})));
 const a=leer(),b=leer(false),p=leer(true);
 assert.equal(a,b);assert.notEqual(a,p);
 await Promise.resolve();assert.deepEqual(llamadas.map(x=>x.o.papelera),[false,true]);
 const nueva=leer();assert.notEqual(nueva,a);
 await Promise.resolve();assert.equal(llamadas.length,3);
 llamadas[0].resolve(["A"]);llamadas[1].reject(new Error("papelera no accesible"));llamadas[2].resolve(["B"]);
 assert.deepEqual(await a,["A"]);await assert.rejects(p,/papelera/);assert.deepEqual(await nueva,["B"]);
 const recuperada=leer(true);await Promise.resolve();llamadas[3].resolve([]);
 assert.deepEqual(await recuperada,[]);
 assert.throws(()=>leer({papelera:false}),TypeError);
});

test("un error de activos tampoco se conserva ni afecta la siguiente lectura",async()=>{
 let llamadas=0;
 const leer=crearLecturaProyectosPorTurno(()=>{if(++llamadas===1)throw Error("transitorio");return ["nuevo"];});
 await assert.rejects(leer, /transitorio/);
 assert.deepEqual(await leer(),["nuevo"]);
 assert.equal(llamadas,2);
});
