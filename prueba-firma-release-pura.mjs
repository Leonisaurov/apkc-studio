import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {crearSeleccionSdk,CATALOGO_SDK} from "./catalogo-sdk.mjs";
import {prepararFirmaReleaseCopia as preparar,autorizarFirmaReleaseCopia as autorizar,
  inspeccionarClaveReleaseCopia as inspeccionar,ejecutarFirmaReleaseCopia as ejecutar,
  leerArtefactoReleaseCopia as leer} from "./firma-release-copia.mjs";
import {zipDelArbol} from "./proyecto.js";
const id="12345678-abcd-1234-abcd-123456789abc";
const descriptor=CATALOGO_SDK.porId("google-34");
const sdk={api:34,codename:"14",ruta:CATALOGO_SDK.rutaCanonica(descriptor),
  seleccionSdk:crearSeleccionSdk({proyectoId:"/proyectos/"+id,descriptorId:descriptor.id,compileSdk:34,minSdk:21,targetSdk:34})};
const clave=new Uint8Array([1,2,3]),sha=b=>createHash("sha256").update(b).digest("hex");
const pass="test-only-ephemeral-secret",cert="ab".repeat(32),alias="fixture-release";
const base={proyectoId:id,revisionProyecto:"12".repeat(32),sdk,formato:"apk",alias,certificadoSha256:cert,keystoreSha256:sha(clave)};
const ok=consola=>({tipo:"terminado",codigo:0,consola});
const fichas=()=>ok("keystore-json: "+JSON.stringify({keys:1,entries:[{alias,sha256:cert,subject:"CN=Release fixture",notAfter:"2029-01-01"}]}));
function adaptador({buildOk=false,fallarLimpieza=false,paquete=null}={}) {
  const llamadas=[],args=[];
  const a={clave,storepass:pass,
    escribirClave:async(r,b)=>{llamadas.push(["escribir",r]);assert.deepEqual(b,clave);},
    limpiarClave:async r=>{llamadas.push(["limpiar",r]);if(fallarLimpieza)throw Error(pass);},
    ejecutar:async argv=>{args.push(argv);llamadas.push([argv[0],...argv.filter(x=>x!==pass)]);
      if(argv[0]==="keystore")return fichas();
      if(argv[0]==="build")return buildOk?ok(""):{tipo:"terminado",codigo:1,consola:pass};
      return ok("[verify] v1 (JAR signing): ok\n[verify] v2 (APK Signature Scheme v2): ok");
    },
    leer:async r=>{llamadas.push(["leer",r]);return paquete;}
  };
  return {a,llamadas,args};
}
test("solicitud release independiente, congelada y sin secretos/clave debug",()=>{
  const p=preparar(base),a=preparar({...base,formato:"aab"});
  assert.notEqual(p.solicitud.id,a.solicitud.id);
  assert.equal(p.solicitud.tipo,"release");assert.equal(p.solicitud.v4,false);assert.equal(p.solicitud.incremental,false);
  assert.match(p.rutaClave,/^\/firma-release\/[a-f0-9-]+\/clave$/);
  assert.match(p.referenciaLocal,/\/release\/.+\/app.apk$/);
  assert(!JSON.stringify(p).includes(pass));assert(Object.isFrozen(p));
  assert.throws(()=>preparar({...base,alias:"androiddebugkey"}),/debug/);
  assert.throws(()=>preparar({...base,sdk:{...sdk,seleccionSdk:undefined}}),/catálogo/);
  assert.throws(()=>preparar({...base,formato:"idsig"}),/inválida/);
  assert.throws(()=>autorizar({...p},{confirmado:true}),/reconocida/);
  assert.throws(()=>autorizar(p),/Confirma/);
});
test("sin consentimiento no se escribe; token de operación no es reutilizable",async()=>{
  const p=preparar(base),otro=preparar(base),permiso=autorizar(p,{confirmado:true}),{a,llamadas}=adaptador();
  await assert.rejects(ejecutar(otro,permiso,a),/confirmación/);
  assert.deepEqual(llamadas,[]);
  await assert.rejects(ejecutar(p,permiso,a),/compilación/);
  await assert.rejects(ejecutar(p,permiso,a),/confirmación/);
  assert.throws(()=>autorizar(p,{confirmado:true}),/Confirma/);
  assert.equal(llamadas.at(-1)[0],"limpiar");
});
test("inspección solo expone alias/huella, nunca consola ni contraseña",async()=>{
  const {a,args,llamadas}=adaptador();
  const i=await inspeccionar(a);
  assert.equal(i.keystoreSha256,sha(clave));
  assert.deepEqual(i.identidades,[{alias,sha256:cert,validezHasta:"2029-01-01"}]);
  assert(!JSON.stringify(i).includes(pass));assert(args.every(v=>v.every(x=>x==="")));
  assert.equal(llamadas.at(-1)[0],"limpiar");
  await assert.rejects(inspeccionar({...a,ejecutar:async()=>({tipo:"terminado",codigo:1,consola:pass})}),e=>!e.message.includes(pass));
});
test("fallo de firma oculto y limpieza propia; clave modificada no ejecuta",async()=>{
  const m=adaptador(),p=preparar(base),token=autorizar(p,{confirmado:true});
  await assert.rejects(ejecutar(p,token,m.a),e=>/compilación/.test(e.message)&&!e.message.includes(pass));
  assert(m.args.every(v=>v.every(x=>x==="")));assert.equal(m.llamadas.at(-1)[0],"limpiar");
  const n=adaptador(),q=preparar(base);
  await assert.rejects(ejecutar(q,autorizar(q,{confirmado:true}),{...n.a,clave:new Uint8Array([9])}),/clave/);
  assert.deepEqual(n.llamadas.map(x=>x[0]),["limpiar"]);
});
test("un veredicto textual no convierte un ZIP sin certificado en release",async()=>{
  const paquete=zipDelArbol([["AndroidManifest.xml",new Uint8Array([1])],["classes.dex",new Uint8Array([2])]]);
  const m=adaptador({buildOk:true,paquete}),p=preparar(base);
  await assert.rejects(ejecutar(p,autorizar(p,{confirmado:true}),m.a),/verificación/);
  assert.equal(m.llamadas.at(-1)[0],"limpiar");
  await assert.rejects(leer({referencia:{}},id),/ajeno/);
});
test("limpieza imposible no se declara éxito ni expone causa",async()=>{
  const m=adaptador({fallarLimpieza:true}),p=preparar(base);
  await assert.rejects(ejecutar(p,autorizar(p,{confirmado:true}),m.a),e=>/limpieza/.test(e.message)&&!e.message.includes(pass));
});

test("abortar durante operación no ofrece bytes y limpia la clave",async()=>{
  const m=adaptador(),cancelar=new AbortController(),p=preparar(base);
  await assert.rejects(ejecutar(p,autorizar(p,{confirmado:true}),{...m.a,signal:cancelar.signal,
    ejecutar:async argv=>{if(argv[0]==="keystore"){cancelar.abort();return fichas();}throw Error("build unexpectedly started");}}),/No se confirmó/);
  assert.deepEqual(m.llamadas.map(x=>x[0]),["escribir","limpiar"]);
});
