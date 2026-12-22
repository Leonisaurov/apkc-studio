import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {inventariarDependencias,tipoDependencia,RUTA_LOCK_DEPS} from "./inventario-dependencias-copia.mjs";
const bytes=s=>new TextEncoder().encode(s);
const sha=b=>createHash("sha256").update(b).digest("hex");
const json=x=>bytes(JSON.stringify(x));
const jar=bytes("fixture jar"), so=bytes("fixture nativa"), resource=bytes("<string/>");
const entradas=[["jar/demo.jar",jar],["lib/arm64-v8a/libdemo.so",so],["res/__deps/demo/values/strings.xml",resource],["res/values/strings.xml",resource],["src/Demo.java",bytes("class Demo {}")]];
test("detecta archivos activos, no atribuye coordenada por nombre, y ordena reproduciblemente",async()=>{
  const a=await inventariarDependencias(entradas),b=await inventariarDependencias([...entradas].reverse());
  assert.deepEqual(a.propuesta,b.propuesta);
  assert.deepEqual(a.archivos.map(x=>x.tipo),["jar","nativa","recurso"]);
  assert.equal(a.archivos[0].sha256,sha(jar));assert.equal(a.archivos[0].coordenada,null);
  assert.equal(a.archivos[0].transitivas,null);assert.equal(a.coincide,false);
  const c=await inventariarDependencias([...entradas,[RUTA_LOCK_DEPS,a.propuesta]]);
  assert.equal(c.coincide,true);assert.deepEqual(c.propuesta,a.propuesta);
});
test("legado preserva procedencia coincidente, no inventa transitivas",async()=>{
  const legacy={version:1,artefactos:[{ruta:"jar/demo.jar",bytes:jar.length,sha256:sha(jar),origen:"demo.aar"}]};
  const a=await inventariarDependencias([...entradas,["deps.importado.json",json(legacy)]]);
  assert.equal(a.archivos[0].estado,"coincide-legado");assert.equal(a.archivos[0].fuente,"demo.aar");
  legacy.artefactos[0].sha256=sha(so);
  const b=await inventariarDependencias([...entradas,["deps.importado.json",json(legacy)]]);
  assert.equal(b.archivos[0].fuente,null);assert.match(b.avisos[0],/distinta/);
});
test("distingue cambio de bytes, falta y archivo nuevo sin conservar atribución obsoleta",async()=>{
  const a=await inventariarDependencias(entradas),l=JSON.parse(new TextDecoder().decode(a.propuesta));
  l.archivos[0].coordenada="example:demo:1.0";
  l.archivos[0].fuente="catálogo declarado";
  l.archivos[0].transitivas=["example:lib:2.0"];
  const b=await inventariarDependencias([...entradas,[RUTA_LOCK_DEPS,json(l)]]);
  assert.equal(b.archivos[0].coordenada,"example:demo:1.0");assert.equal(b.coincide,true);
  const c=await inventariarDependencias([["jar/demo.jar",bytes("cambiado")],["jar/nuevo.jar",jar],[RUTA_LOCK_DEPS,json(l)]]);
  assert.equal(c.coincide,false);
  assert.deepEqual(c.inconsistencias.map(x=>x.estado),["cambiado","nuevo","ausente","ausente"]);
  assert.equal(c.archivos[0].coordenada,null);assert.equal(c.archivos[0].transitivas,null);
});
test("no confía en lock parcial/inválido o duplicado; no sustituye en disco",async()=>{
  const a=await inventariarDependencias(entradas),l=JSON.parse(new TextDecoder().decode(a.propuesta));
  l.archivos[0].coordenada="example:demo:[1.0,)";
  const b=await inventariarDependencias([...entradas,[RUTA_LOCK_DEPS,json(l)]]);
  assert.equal(b.lockValido,false);assert.equal(b.coincide,false);assert.equal(b.archivos[0].coordenada,null);
  l.archivos[0].coordenada=null;l.archivos.push(l.archivos[0]);
  const c=await inventariarDependencias([...entradas,[RUTA_LOCK_DEPS,json(l)]]);
  assert.equal(c.lockValido,false);assert.equal(c.archivos.length,3);
});
test("rechaza rutas no relativas, entradas repetidas, inconsistencia archivo/carpeta y cancelación",async()=>{
  for(const ruta of ["/jar/a.jar","jar/../a.jar","jar\\a.jar","C:/a.jar","jar/a\x00.jar"]) {
    assert.equal(tipoDependencia(ruta),null);
    await assert.rejects(inventariarDependencias([[ruta,jar]]),/inválida/);
  }
  await assert.rejects(inventariarDependencias([...entradas,entradas[0]]),/inválida/);
  await assert.rejects(inventariarDependencias([["jar/",bytes("")],["jar",jar]]),/inválida/);
  await assert.rejects(inventariarDependencias(entradas,{signal:AbortSignal.abort()}),/abort/i);
});
test("copia bytes antes de awaits y conserva resultados si el caller modifica su buffer",async()=>{
  const b=jar.slice(),p=inventariarDependencias([["jar/demo.jar",b],["jar/other.jar",b]]);
  b.fill(0);const a=await p;
  assert.equal(a.archivos[0].sha256,sha(jar));assert.equal(a.archivos[1].sha256,sha(jar));
});
test("ZIP e importador real conservan JAR, SO, recursos y lock descriptivo sin caché global",async()=>{
  const {zipDelArbol}=await import("./proyecto.js");
  const {leerProyectoZip}=await import("./zip-fuentes.mjs");
  const manifest=bytes('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.example.test"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/></manifest>');
  const fuente=[["AndroidManifest.xml",manifest],...entradas];
  const a=await inventariarDependencias(fuente);
  const zip=zipDelArbol([...fuente,[RUTA_LOCK_DEPS,a.propuesta]]);
  const reimportado=await leerProyectoZip(new Blob([zip]),34);
  const b=await inventariarDependencias(reimportado.entradas);
  assert.equal(b.coincide,true);assert.deepEqual(b.propuesta,a.propuesta);
  for(const [ruta,b] of fuente)assert.deepEqual(reimportado.entradas.find(x=>x[0]===ruta)[1],b);
});
