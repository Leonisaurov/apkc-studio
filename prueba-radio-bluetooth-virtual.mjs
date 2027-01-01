import assert from "node:assert/strict";
import {MessageChannel,Worker} from "node:worker_threads";
import test from "node:test";
import {crearRadioBluetoothVirtual} from "./bluetooth-radio-virtual.mjs";

const uuid="00001101-0000-1000-8000-00805f9b34fb"; // estándar SPP, no dispositivo físico
const otro="00001102-0000-1000-8000-00805f9b34fb";
const permisos={scan:true,connect:true,advertise:true};
const workerCodigo=`
const {parentPort,workerData}=require("node:worker_threads");
const port=workerData.port;
port.on("message",r=>parentPort.postMessage(r));
parentPort.on("message",m=>port.postMessage(m));
`;
function dispositivo(red,nombre,{radio=true,visible=true,permisos:concedidos=permisos}={}){
  const {port1,port2}=new MessageChannel();
  const host=red.registrar({port:port1,nombre,radio,visible,permisos:concedidos});
  const worker=new Worker(workerCodigo,{eval:true,workerData:{port:port2},transferList:[port2]});
  let id=0;
  function enviar(op,args={},repetir=false){
    const actual=repetir?id:++id;
    return new Promise((resolve,reject)=>{
      const cancelar=setTimeout(()=>{worker.off("message",recibir);reject(new Error("RPC sin respuesta: "+op));},3000);
      function recibir(r){
        if(r.id!==actual)return;
        clearTimeout(cancelar);worker.off("message",recibir);
        resolve(r);
      }
      worker.on("message",recibir);worker.postMessage({id:actual,op,...args});
    });
  }
  async function ok(op,args){const r=await enviar(op,args);assert.equal(r.ok,true,JSON.stringify(r));return r.resultado;}
  async function rechaza(op,args,codigo){const r=await enviar(op,args);assert.deepEqual(r,{id:r.id,ok:false,codigo});}
  return {host,ok,rechaza,repetir:(op,args)=>enviar(op,args,true),async cerrar(){host.cerrar();await worker.terminate();}};
}
async function laboratorio(t,config={}){
  const r=crearRadioBluetoothVirtual(config),ds=[];
  t.after(async()=>{r.cerrar();await Promise.all(ds.map(d=>d.cerrar()));});
  return {r,crear:(n,c)=>{const d=dispositivo(r,n,c);ds.push(d);return d;}};
}

test("dos workers independientes descubren únicamente pares reales y requieren consentimiento",async t=>{
  const {r,crear}=await laboratorio(t);
  const a=crear("A"),b=crear("B"),c=crear("C",{visible:false}),d=crear("D",{radio:false});
  assert.match(a.host.direccion,/^02:|^[0-9A-F][26AE]:/);
  assert.equal(new Set([a.host.direccion,b.host.direccion,c.host.direccion,d.host.direccion]).size,4);
  assert.deepEqual((await a.ok("descubrir")).map(x=>x.nombre),["B"]);
  assert.deepEqual((await b.ok("descubrir")).map(x=>x.nombre),["A"]);
  assert.deepEqual(await a.ok("vinculados"),[]);
  await b.ok("escuchar",{servicio:uuid});
  await a.rechaza("conectar",{destino:b.host.direccion,servicio:uuid},"destino-no-vinculado");
  await a.rechaza("vincular",{destino:b.host.direccion},"operacion-invalida");
  r.vincular(a.host,b.host);
  assert.deepEqual((await a.ok("vinculados")).map(x=>x.nombre),["B"]);
  await a.rechaza("conectar",{destino:b.host.direccion,servicio:otro},"servicio-inactivo");
  assert.equal((await b.ok("aceptar",{servicio:uuid})).estado,"espera");
  const x=await a.ok("conectar",{destino:b.host.direccion,servicio:uuid});
  const y=await b.ok("aceptar",{servicio:uuid});
  assert.equal(y.estado,"conectado");assert.equal(y.remoto.direccion,a.host.direccion);
  assert.notEqual(x.enlace,y.enlace);
  await c.rechaza("leer",{enlace:x.enlace,maximo:8},"enlace-invalido");
  await b.rechaza("escribir",{enlace:x.enlace,datos:new Uint8Array([1])},"enlace-invalido");
  // Un campo remitente no cambia el titular del puerto.
  const propio=await a.ok("estado",{remitente:b.host.direccion});assert.equal(propio.direccion,a.host.direccion);
});

test("RFCOMM binario bidireccional, FIFO, wrap, backpressure y EOF ordenado",async t=>{
  const {r,crear}=await laboratorio(t,{maxColaBytes:8,maxBloqueBytes:8});
  const a=crear("A"),b=crear("B");r.vincular(a.host,b.host);
  await b.ok("escuchar",{servicio:uuid});
  const x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
  // El servidor todavía no aceptó: la cola conserva bytes, no se inventa eco.
  assert.equal((await a.ok("escribir",{enlace:x,datos:Uint8Array.of(0,255,26,27,64,128)})).escritos,6);
  const repetida=await a.repetir("escribir",{enlace:x,datos:Uint8Array.of(99)});
  assert.equal(repetida.codigo,"peticion-repetida");
  const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:4})).datos,Uint8Array.of(0,255,26,27));
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(11,12,13,14,15,16)});
  await a.rechaza("escribir",{enlace:x,datos:Uint8Array.of(99)},"cola-llena");
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:8})).datos,Uint8Array.of(64,128,11,12,13,14,15,16));
  assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"espera");
  await b.ok("escribir",{enlace:y,datos:Uint8Array.of(42,0,255)});
  assert.deepEqual((await a.ok("leer",{enlace:x,maximo:8})).datos,Uint8Array.of(42,0,255));
  await a.rechaza("escribir",{enlace:x,datos:new Uint8Array(9)},"argumento-invalido");
  await a.rechaza("escribir",{enlace:x,datos:new Uint8Array(new SharedArrayBuffer(4))},"bytes-invalidos");
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(1,2,3)});
  await a.ok("cerrar",{enlace:x});
  await a.rechaza("leer",{enlace:x,maximo:8},"enlace-invalido");
  await b.rechaza("escribir",{enlace:y,datos:Uint8Array.of(1)},"remoto-cerrado");
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:8})).datos,Uint8Array.of(1,2,3));
  assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"fin");
  await b.ok("cerrar",{enlace:y});assert.equal(r.estado().enlaces,0);
});

test("revocación, apagado, cierre de listener y sesión invalidan enlaces y no dejan bytes",async t=>{
  const {r,crear}=await laboratorio(t,{maxEnlaces:1,maxServicios:1});
  const a=crear("A"),b=crear("B");r.vincular(a.host,b.host);
  await b.ok("escuchar",{servicio:uuid});
  await b.rechaza("escuchar",{servicio:otro},"limite-servicios");
  let x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
  await a.rechaza("conectar",{destino:b.host.direccion,servicio:uuid},"limite-enlaces");
  await b.ok("dejarDeEscuchar",{servicio:uuid});
  assert.equal(r.estado().enlaces,0);await a.rechaza("leer",{enlace:x,maximo:8},"enlace-invalido");
  await b.ok("escuchar",{servicio:uuid});
  x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
  const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(42)});
  b.host.configurar({radio:true,visible:true,permisos:{...permisos,connect:false}});
  assert.equal(r.estado().enlaces,0);
  await b.rechaza("leer",{enlace:y,maximo:8},"permiso-denegado");
  await a.rechaza("leer",{enlace:x,maximo:8},"enlace-invalido");
  b.host.configurar({radio:true,visible:true,permisos});
  await b.rechaza("leer",{enlace:y,maximo:8},"enlace-invalido");
  await b.ok("escuchar",{servicio:uuid});
  x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
  b.host.configurar({radio:false,visible:true,permisos});
  await a.rechaza("leer",{enlace:x,maximo:8},"enlace-invalido");
  assert.deepEqual(await a.ok("descubrir"),[]);
  await b.cerrar();
  assert.deepEqual(await a.ok("vinculados"),[]);
  const reemplazo=crear("B");assert.notEqual(reemplazo.host.direccion,b.host.direccion);
  assert.deepEqual(await a.ok("vinculados"),[]);
  assert.equal(r.estado().dispositivos,2);
  r.desvincular(a.host,reemplazo.host);
  assert.deepEqual(await a.ok("vinculados"),[]);
});

test("permiso scan y advertise, límites y ámbitos privados independientes",async t=>{
  const {r,crear}=await laboratorio(t,{maxDispositivos:2,maxRegistros:2});
  const a=crear("A",{permisos:{...permisos,scan:false}}),b=crear("B",{permisos:{...permisos,advertise:false}});
  await a.rechaza("descubrir",{},"permiso-denegado");
  a.host.configurar({radio:true,visible:true,permisos});
  assert.deepEqual(await a.ok("descubrir"),[]);
  const otra=await laboratorio(t);const c=otra.crear("C");assert.deepEqual(await c.ok("descubrir"),[]);
  assert.throws(()=>r.vincular(a.host,c.host),/dispositivo-invalido/);
  const p=new MessageChannel();
  try{
    assert.throws(()=>r.registrar({port:p.port1,nombre:"X"}),/limite-dispositivos/);
    await b.cerrar();
    assert.throws(()=>r.registrar({port:p.port1,nombre:"X"}),/limite-registros/);
  }finally{p.port1.close();p.port2.close();}
});

test("oráculo independiente: mil lecturas y escrituras binarias reproducibles en ambas direcciones",async t=>{
  const {r,crear}=await laboratorio(t,{maxColaBytes:31,maxBloqueBytes:15});
  const a=crear("A"),b=crear("B");r.vincular(a.host,b.host);
  await b.ok("escuchar",{servicio:uuid});
  const x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
  const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
  const extremos=[{d:a,link:x,espera:[]},{d:b,link:y,espera:[]}];
  let semilla=0x827a52f1,total=0,llenos=0;
  const siguiente=()=>{semilla=(Math.imul(semilla,1664525)+1013904223)>>>0;return semilla;};
  for(let i=0;i<1000;i++){
    const e=extremos[(siguiente()>>>24)&1],p=extremos.find(s=>s!==e);
    const n=1+((siguiente()>>>20)%15);
    if((siguiente()>>>16)&1){
      const datos=Uint8Array.from({length:n},()=>siguiente()>>>24);
      if(p.espera.length+n>31){await e.d.rechaza("escribir",{enlace:e.link,datos},"cola-llena");llenos++;}
      else {await e.d.ok("escribir",{enlace:e.link,datos});p.espera.push(...datos);total+=n;}
    }else{
      const esperado=e.espera.splice(0,n),got=await e.d.ok("leer",{enlace:e.link,maximo:n});
      assert.deepEqual([...got.datos],esperado);
      assert.equal(got.estado,esperado.length?"datos":"espera");
    }
  }
  for(const e of extremos)while(e.espera.length){
    assert.deepEqual([...(await e.d.ok("leer",{enlace:e.link,maximo:15})).datos],e.espera.splice(0,15));
  }
  assert.ok(total>1000&&llenos>0);
  console.log("oráculo virtual: semilla 0x827a52f1, operaciones=1000, bytes="+total+", backpressure="+llenos);
});
