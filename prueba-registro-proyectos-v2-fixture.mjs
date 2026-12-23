import test from "node:test";
import assert from "node:assert/strict";
import {abrirRegistroNuevosV2Fixture} from "./registro-proyectos-v2-fixture.mjs";
import {zipDelArbol} from "./proyecto.js";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
test("explicit version and fixture certificate prevent database selection",async()=>{
 let opens=0,requests=0;
 const indexedDB={open(){opens++;throw Error("database unexpected");}},locks={request(){requests++;throw Error("lock unexpected");}};
 assert.throws(()=>abrirRegistroNuevosV2Fixture({version:0,indexedDB,locks}),/versión/);
 const reg=abrirRegistroNuevosV2Fixture({version:1,indexedDB,locks});
 await assert.rejects(reg.seleccionar(id,0),/desconocida/);
 await assert.rejects(reg.seleccionar(id,2),/no certificado/);
 await assert.rejects(reg.reanudar(id),/no certificado/);
 await assert.rejects(reg.duplicar(id,{nombre:"Copia",revision:0,nombreEsperado:"Original",revisionSnapshot:0}),/no certificado/);
 await assert.rejects(reg.duplicar(id,{nombre:"Copia",revision:0,nombreEsperado:"Original"}),/Selección de duplicación inválida/);
 await assert.rejects(reg.listar(),/no certificado/);
 assert.equal(opens,0);assert.equal(requests,0);
});
test("canonical ZIP rejects invalid or unrepresentable projects before registration",async()=>{
 let opens=0;const reg=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:()=>true,indexedDB:{open(){opens++;throw Error("unexpected");}},locks:{request(){throw Error("unexpected");}}});
 const manifest=new TextEncoder().encode('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.ejemplo.fixture"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>');
 const invalid=new Blob([zipDelArbol([["AndroidManifest.xml",manifest],["vacia/",new Uint8Array()]])]);
 await assert.rejects(reg.crearDesdeZip(invalid,{nombre:"Fixture",api:34}),/Directorio vacío/);
 await assert.rejects(reg.crearDesdeZip(new Blob([new Uint8Array([0,1])]),{nombre:"Fixture",api:34}),/zip/);
 assert.equal(opens,0);
});
