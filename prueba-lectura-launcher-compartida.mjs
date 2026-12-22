import test from "node:test";
import assert from "node:assert/strict";
import {crearLecturaLauncherCompartida} from "./launcher.js";
test("solo comparte el mismo turno y sesión; no comparte lectura iniciada ni errores previos",async()=>{
 const llamadas=[]; const leer=crearLecturaLauncherCompartida(o=>new Promise((resolve,reject)=>llamadas.push({o,resolve,reject})));
 const a=leer({sesion:"a"}),b=leer({sesion:"a"}),c=leer({sesion:"b"});
 assert.equal(a,b);assert.notEqual(a,c);
 await Promise.resolve();assert.equal(llamadas.length,2);
 const nueva=leer({sesion:"a"}); assert.notEqual(nueva,a);
 await Promise.resolve();assert.equal(llamadas.length,3);
 llamadas[0].resolve(1);llamadas[1].reject(new Error("cuota"));llamadas[2].resolve(2);
 assert.equal(await a,1);await assert.rejects(c,/cuota/);assert.equal(await nueva,2);
 const reintento=leer({sesion:"b"});await Promise.resolve();llamadas[3].resolve(3);
 assert.equal(await reintento,3);
});
