import test from "node:test";
import assert from "node:assert/strict";
import {normalizarEstimacionStorage,consultarAlmacenamiento,textoAlmacenamiento} from "./cuota-almacenamiento.mjs";

test("quota estimates never report negative space or unknown as zero",()=>{
  assert.deepEqual(normalizarEstimacionStorage({usage:8,quota:5}),{usage:8,quota:5,disponible:0});
  assert.deepEqual(normalizarEstimacionStorage({usage:Infinity,quota:5}),{usage:null,quota:5,disponible:null});
  assert.deepEqual(normalizarEstimacionStorage({usage:0,quota:7}),{usage:0,quota:7,disponible:7});
  assert.deepEqual(normalizarEstimacionStorage(),{usage:null,quota:null,disponible:null});
});
test("partial permission failure is isolated; only exact cache scope counted",async()=>{
  const f=async()=>{throw new DOMException("denied","NotAllowedError")};
  assert.deepEqual(await consultarAlmacenamiento({storage:{estimate:f,persisted:async()=>false},
    serviceWorker:{getRegistration:async()=>({scope:"https://example.invalid/a/"})},
    caches:{keys:async()=>["apkc-studio-%2Fa%2F-x","apkc-studio-%2Fa%2F-y","apkc-studio-%2Fb%2F-z","foreign"]}}),
    {usage:null,quota:null,disponible:null,persistente:false,versionesCache:2});
  assert.deepEqual(await consultarAlmacenamiento({storage:{estimate:async()=>({usage:1024,quota:2048}),persisted:f},
    serviceWorker:{getRegistration:f},caches:{keys:f}}),
    {usage:1024,quota:2048,disponible:1024,persistente:null,versionesCache:null});
});
test("localized status distinguishes unknown and zero",()=>{
  const info={usage:0,quota:0,disponible:0,persistente:false,versionesCache:null};
  assert.match(textoAlmacenamiento(info)[0],/0 B/);
  assert.match(textoAlmacenamiento(info)[4],/Desconocido/);
  assert.match(textoAlmacenamiento(info,"en-US")[3],/evicted/);
});
