import test from "node:test";
import assert from "node:assert/strict";
import {nivelesSdkManifiesto,validarCompileSdkManifiesto,mismoAjusteCompileSdk} from "./compile-sdk-proyecto.mjs";
const pkg="com.example.app";
const m=(sdk="",attrs="")=>`<manifest xmlns:a="http://schemas.android.com/apk/res/android" package="${pkg}" ${attrs}>${sdk}<application/></manifest>`;
test("manifest defaults, namespace aliases, independent compile and target",()=>{
  const a=nivelesSdkManifiesto(m('<uses-sdk a:minSdkVersion="21" a:targetSdkVersion="33"/>'),pkg);
  assert.deepEqual(a,{minSdk:21,targetSdk:33,compileDeclarado:null});
  validarCompileSdkManifiesto(a,34);assert.throws(()=>validarCompileSdkManifiesto(a,32),/cubrir/);
  assert.deepEqual(nivelesSdkManifiesto(m(),pkg),{minSdk:1,targetSdk:1,compileDeclarado:null});
  assert.deepEqual(nivelesSdkManifiesto(m('<uses-sdk a:minSdkVersion="24"/>'),pkg),{minSdk:24,targetSdk:24,compileDeclarado:null});
  assert.throws(()=>validarCompileSdkManifiesto(nivelesSdkManifiesto(m("","a:compileSdkVersion=\"33\""),pkg),34),/no coincide/);
});
test("ambiguous, malformed or alien manifests fail before identity changes",()=>{
  for(const sdk of ['<uses-sdk a:minSdkVersion="0"/>','<uses-sdk a:targetSdkVersion="33.0"/>','<uses-sdk a:minSdkVersion="34" a:targetSdkVersion="33"/>','<uses-sdk/><uses-sdk/>','<uses-sdk a:targetSdkVersion="33" xmlns:b="http://schemas.android.com/apk/res/android" b:targetSdkVersion="34"/>'])
    assert.throws(()=>nivelesSdkManifiesto(m(sdk),pkg));
  assert.throws(()=>nivelesSdkManifiesto(m(),"com.example.other"),/no corresponde/);
  assert.throws(()=>nivelesSdkManifiesto("<!DOCTYPE xml>"+m(),pkg));
});
test("CAS requires full token including UUID, epoch, manifest and revision",()=>{
  const a={id:"a",revisionSdk:3,revisionPapelera:0,compileSdk:34,manifiestoSha256:"f"};
  assert(mismoAjusteCompileSdk(a,{...a}));
  for(const k of Object.keys(a)){const b={...a};delete b[k];assert(!mismoAjusteCompileSdk(a,b));assert(!mismoAjusteCompileSdk(a,{...a,[k]:"other"}));}
});
