import test from "node:test";
import assert from "node:assert/strict";
import { crearFronteraUsb } from "./sesion.mjs";
import { adaptadorInstalacionTango } from "../../tango-adaptador.mjs";

const gesto = {type:"click", isTrusted:true};
const turno = () => new Promise(resolve => setImmediate(resolve));
function escenario({auth, close, connect} = {}) {
  const log = [];
  const desconexion = Promise.withResolvers();
  const memoria = {};
  const nativo = { requestDevice() {} };
  const conexion = {};
  const dispositivo = {serial:"fixture",
    connect() { log.push("connect"); return connect ? connect() : Promise.resolve(conexion); },
  };
  const transporte = {
    disconnected:desconexion.promise,
    close(){log.push("close");return close?.();},
  };
  let clave;
  const usb = crearFronteraUsb({
    entorno:()=>({seguro:true,usb:nativo,activacion:true}),
    crearGestor:v=>{
      assert.equal(v,nativo);
      return {requestDevice(){log.push("selector");return Promise.resolve(dispositivo);}};
    },
    autenticar:({connection,credentialStore})=>{
      log.push("auth");
      assert.equal(connection,conexion);
      assert.equal(credentialStore,memoria);
      return auth ? auth(transporte) : Promise.resolve(transporte);
    },
    cerrarConexion(d,c){ assert.equal(d,dispositivo); assert.equal(c,conexion); log.push("raw-close"); },
    crearPackageManager:t=>{assert.equal(t,transporte);return {};},
    crearCredencial:()=>{
      clave=new Uint8Array([7,8,9]);
      return {store:memoria,cerrar(){clave.fill(0);}};
    },
    adaptador:adaptadorInstalacionTango({PackageManagerInstallSession:{
      async create(_pm,opts) { log.push(opts); return {async addSplitStream(){},async commit(){},async abandon(){}}; },
    }}),
  });
  return {usb,log,desconexion,clave:()=>[...clave]};
}

test("selección explícita, credencial limpiada, cierre impide reutilización",async()=>{
  const {usb,log,clave}=escenario();
  assert.deepEqual(log,[]);
  const primer=usb.seleccionar(gesto);
  assert.deepEqual(log,["selector"]);
  const {estado,token}=await primer;
  assert.equal(estado,"seleccionado");
  assert.deepEqual(clave(),[0,0,0]);
  usb.cerrar();
  assert.equal((await usb.seleccionar(gesto)).estado,"ocupado");
  await assert.rejects(usb.abrirInstalacion(token,{paquete:"app.fixture.tango",reemplazar:false}));
  await turno();
  assert.deepEqual(log,["selector","connect","auth","close"]);
});

test("la desconexión invalida el token y el cierre pendiente bloquea otra selección",async()=>{
  const c=Promise.withResolvers();
  const {usb,log,desconexion}=escenario({close:()=>c.promise});
  const {token}=await usb.seleccionar(gesto);
  desconexion.resolve();
  await turno();
  await assert.rejects(usb.abrirInstalacion(token,{paquete:"app.fixture.tango",reemplazar:false}));
  assert.equal((await usb.seleccionar(gesto)).estado,"ocupado");
  c.resolve();
  await turno();
  assert.equal(log.filter(x=>x==="close").length,1);
  assert.equal(log.filter(x=>x==="selector").length,1);
});

test("si el usuario cancela autenticación, limpia primero y cierra el transporte tardío",async()=>{
  const d=Promise.withResolvers();
  const {usb,log,clave}=escenario({auth:t=>d.promise.then(()=>t)});
  const candidato=usb.seleccionar(gesto);
  await turno();
  usb.cerrar();
  assert.deepEqual(clave(),[0,0,0]);
  assert.equal((await usb.seleccionar(gesto)).estado,"ocupado");
  d.resolve();
  assert.deepEqual(await candidato,{estado:"cancelado"});
  assert.deepEqual(log,["selector","connect","auth","raw-close","close"]);
});

test("rechazo de autorización nunca expone ni el dispositivo ni la sesión",async()=>{
  const {usb,log,clave}=escenario({auth:()=>Promise.reject(Error("información interna"))});
  assert.deepEqual(await usb.seleccionar(gesto),{estado:"error-usb"});
  assert.deepEqual(clave(),[0,0,0]);
  assert.deepEqual(log,["selector","connect","auth","raw-close"]);
});

test("terminar una instalación de prueba libera la selección sin reabrir automáticamente",async()=>{
  const {usb,log}=escenario();
  const {token}=await usb.seleccionar(gesto);
  const s=await usb.abrirInstalacion(token,{paquete:"app.fixture.tango",reemplazar:false});
  await s.cargar(new Blob(["bytes de prueba"]));
  assert.equal((await s.confirmar()).estado,"instalado");
  await turno();
  assert.deepEqual(log,["selector","connect","auth",{packageName:"app.fixture.tango",skipExisting:true},"close"]);
  assert.equal((await usb.seleccionar(gesto)).estado,"seleccionado");
  usb.cerrar();
});
