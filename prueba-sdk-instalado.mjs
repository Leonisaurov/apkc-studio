import test from "node:test";
import assert from "node:assert/strict";
import {SDK_PAGES_ANTERIOR as viejo,SDK_PAGES_CORREGIDO as nuevo,CATALOGO_SDK_RECUPERADO,
  decidirSdkInstalado as decidir,metadatoSdk,identidadCatalogoSdk} from "./sdk-instalado.mjs";
import {validarSdkParaCompilar} from "./compile-sdk-proyecto.mjs";
const publicado={...nuevo,version:34};
const base={actual:viejo,seleccion:"34",publicado};
test("migrates only the exact older Pages revision to the measured current one",()=>{
  assert.equal(decidir(base).accion,"actualizar");
  assert.equal(decidir({...base,publicado:{...publicado,sha256:"0".repeat(64)}}).accion,"rechazar");
  assert.equal(decidir({...base,actual:{...viejo,bytes:viejo.bytes+1}}).accion,"conservar");
  assert.equal(decidir({...base,seleccion:33}).accion,"rechazar");
  assert.equal(decidir({...base,actual:nuevo}).accion,"conservar");
  assert.equal(identidadCatalogoSdk({...nuevo,bytes:nuevo.bytes+1}),null);
});
test("explicit manual SDK and unknown historical JAR are preserved",()=>{
  const manual=metadatoSdk({...viejo,tipo:"manual",api:34});
  assert.equal(decidir({...base,meta:manual}).accion,"conservar");
  assert.equal(decidir({...base,meta:manual,seleccion:33}).accion,"rechazar");
  const desconocido={bytes:12345,sha256:"1".repeat(64)};
  assert.equal(decidir({...base,actual:desconocido}).accion,"conservar");
  assert.equal(decidir({...base,actual:desconocido,meta:manual}).accion,"rechazar");
  const conocido=CATALOGO_SDK_RECUPERADO.porId("google-33");
  assert.equal(decidir({...base,actual:conocido}).accion,"rechazar");
});
test("verified managed JAR can recover a damaged copy, but not an unrelated identity",()=>{
  const meta=metadatoSdk({...nuevo,tipo:"publicado",api:34});
  const corrupto={bytes:nuevo.bytes,sha256:"f".repeat(64)};
  assert.equal(decidir({...base,actual:corrupto,meta}).accion,"actualizar");
  assert.equal(decidir({...base,actual:corrupto,meta,publicado:{...publicado,sha256:"3".repeat(64)}}).accion,"rechazar");
  assert.equal(decidir({...base,actual:corrupto,meta:{tipo:"invalid"}}).accion,"rechazar");
});
test("strict saved manifest preflight does not change the manifest",()=>{
  const m='<manifest xmlns:a="http://schemas.android.com/apk/res/android" package="app.example"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
  assert.equal(validarSdkParaCompilar(m,"34").targetSdk,34);
  assert.throws(()=>validarSdkParaCompilar(m,"33"),/cubrir/);
  assert.throws(()=>validarSdkParaCompilar(m,"34.0"),/válida/);
  assert.throws(()=>validarSdkParaCompilar(m+m,"34"),/único/);
});


test("the recovered published SDK is valid in frozen build requests without changing the historical catalog", async()=>{
  const {crearSeleccionSdk,CATALOGO_SDK}=await import("./catalogo-sdk.mjs");
  const {crearSolicitudBuild,argvDeSolicitud}=await import("./servicio-build.mjs");
  assert.equal(CATALOGO_SDK.porId(nuevo.id),null);
  const proyecto="/proyectos/fixture";
  const seleccionSdk=crearSeleccionSdk({proyectoId:proyecto,descriptorId:nuevo.id,
    compileSdk:34,minSdk:21,targetSdk:34,catalogo:CATALOGO_SDK_RECUPERADO});
  const ruta=CATALOGO_SDK_RECUPERADO.rutaCanonica(nuevo);
  const entrada={proyecto,tipo:"debug",sdk:{api:34,codename:"14",ruta,seleccionSdk},
    keystore:{ruta:"/llaves/debug.jks",alias:"androiddebugkey"}};
  const solicitud=crearSolicitudBuild(entrada);
  assert.equal(solicitud.sdk.seleccionSdk.sha256,nuevo.sha256);
  assert.ok(argvDeSolicitud(solicitud,{storepass:"android"}).includes(ruta));
  assert.throws(()=>crearSolicitudBuild({...entrada,sdk:{...entrada.sdk,seleccionSdk:{...seleccionSdk,sha256:"0".repeat(64)}}}),/no coincide/);
});
