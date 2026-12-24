import {test} from "node:test";
import assert from "node:assert/strict";
import {crearSeleccionSdk} from "./catalogo-sdk.mjs";
import {capturarSdkCompletado,mismaCapturaSdkCompletado} from "./captura-sdk-completado.mjs";
const A="abcdefde-abcd-4abc-8abc-000000000000",B="abcdefde-abcd-4abc-8abc-000000000001";
const ajuste=(id,api,revisionSdk)=>({id,compileSdk:api,minSdk:21,targetSdk:33,compileDeclarado:null,revisionSdk,revisionPapelera:0,manifiestoSha256:"a".repeat(64)});
const foto=(id,api,rev,descriptorId="google-"+api)=>capturarSdkCompletado({proyectoId:id,descriptorId,ajuste:ajuste(id,api,rev)});
test("current durable API supersedes opening identity, descriptor and digest are exact",()=>{
  const antigua=foto(A,33,0),nueva=foto(A,34,1);
  // The previous editor reused the opening identity's build and swallowed
  // this exact catalog rejection, so the API34 completion had no SDK.
  assert.throws(()=>crearSeleccionSdk({proyectoId:A,descriptorId:"google-34",...ajuste(A,33,0)}),/compileSdk/);
  assert.equal(nueva.seleccion.compileSdk,34);
  assert.notEqual(nueva.seleccion.sha256,antigua.seleccion.sha256);
  assert.equal(mismaCapturaSdkCompletado(antigua,nueva),false);
  assert.equal(mismaCapturaSdkCompletado(antigua,foto(A,33,2)),false); // ABA
  assert.equal(mismaCapturaSdkCompletado(antigua,foto(B,33,0)),false);
  assert.equal(mismaCapturaSdkCompletado(antigua,foto(A,33,0)),true);
  assert.equal(mismaCapturaSdkCompletado(antigua,{...antigua,seleccion:{...antigua.seleccion,sha256:"b".repeat(64)}}),false);
  assert.equal(mismaCapturaSdkCompletado(antigua,{...antigua,seleccion:{...antigua.seleccion,revision:"other"}}),false);
  assert.equal(mismaCapturaSdkCompletado(antigua,{...antigua,manifiestoSha256:"b".repeat(64)}),false);
});
test("no fallback on incompatible or absent descriptor, wrong UUID, trash, invalid manifest",()=>{
  assert.equal(foto(A,34,1,"google-33").seleccion,null);
  assert.equal(foto(A,34,1,null).seleccion,null);
  assert.throws(()=>capturarSdkCompletado({proyectoId:B,descriptorId:"google-34",ajuste:ajuste(A,34,1)}),TypeError);
  assert.throws(()=>capturarSdkCompletado({proyectoId:A,descriptorId:"google-34",ajuste:{...ajuste(A,34,1),revisionPapelera:1}}),TypeError);
  assert.equal(capturarSdkCompletado({proyectoId:A,descriptorId:"google-34",ajuste:{...ajuste(A,34,1),compileDeclarado:33}}).seleccion,null);
});
