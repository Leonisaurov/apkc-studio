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
function dispositivo(red,nombre,{radio=true,visible=true,permisos:concedidos=permisos,avisoLectura=null}={}){
  const {port1,port2}=new MessageChannel();
  const host=red.registrar({port:port1,nombre,radio,visible,permisos:concedidos,avisoLectura});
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
  r.establecerProximidad(a.host,b.host);
  assert.match(a.host.direccion,/^02:|^[0-9A-F][26AE]:/);
  assert.equal(new Set([a.host.direccion,b.host.direccion,c.host.direccion,d.host.direccion]).size,4);
  assert.deepEqual((await a.ok("descubrir")).map(x=>x.nombre),["B"]);
  assert.deepEqual((await b.ok("descubrir")).map(x=>x.nombre),["A"]);
  assert.deepEqual(await a.ok("vinculados"),[]);
  await a.rechaza("gattDescubrir",{},"operacion-invalida");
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

test("proximidad Bluetooth es por arista, separada del vínculo, y limpia conexiones al alejar",async t=>{
  const {r,crear}=await laboratorio(t,{maxDispositivos:4,gatt:true});
  const a=crear("A"),b=crear("B"),c=crear("C"),d=crear("D");
  const {r:otra,crear:crearOtro}=await laboratorio(t);
  const externo=crearOtro("Externo");

  // C conserva un vínculo previo con A, pero al quitar esa arista de proximidad
  // no aparece en el descubrimiento y tampoco acepta una conexión por dirección.
  r.establecerProximidad(a.host,c.host);r.vincular(a.host,c.host);
  r.retirarProximidad(a.host,c.host);
  r.establecerProximidad(a.host,b.host);r.establecerProximidad(b.host,c.host);
  const le="0000180f-0000-1000-8000-00805f9b34fb",ch="00002a19-0000-1000-8000-00805f9b34fb";
  const anuncio={servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:true,datos:Uint8Array.of(7)}]};
  for(const peer of [a,b,c]){await peer.ok("gattPublicar",anuncio);await peer.ok("gattAnunciar",{activo:true});}
  assert.deepEqual((await a.ok("descubrir")).map(x=>x.nombre),["B"]);
  assert.deepEqual((await b.ok("descubrir")).map(x=>x.nombre),["A","C"]);
  assert.deepEqual((await c.ok("descubrir")).map(x=>x.nombre),["B"]);
  assert.deepEqual(await d.ok("descubrir"),[]);
  assert.deepEqual((await a.ok("gattDescubrir")).map(x=>x.nombre),["B"]);
  assert.deepEqual((await b.ok("gattDescubrir")).map(x=>x.nombre),["A","C"]);
  assert.deepEqual((await c.ok("gattDescubrir")).map(x=>x.nombre),["B"]);
  await a.rechaza("gattConectar",{destino:c.host.direccion},"destino-no-cercano");
  await a.rechaza("conectar",{destino:c.host.direccion,servicio:uuid},"destino-no-cercano");
  assert.throws(()=>r.establecerProximidad(a.host,externo.host),/dispositivo-invalido/);
  assert.deepEqual(await a.ok("descubrir"),[{direccion:b.host.direccion,nombre:"B",virtual:true}]);

  await b.ok("escuchar",{servicio:uuid});
  await a.rechaza("conectar",{destino:b.host.direccion,servicio:uuid},"destino-no-vinculado");
  r.vincular(a.host,b.host);r.vincular(b.host,c.host);
  const gatt=(await c.ok("gattConectar",{destino:b.host.direccion})).enlace;
  async function exchange(client,bytes){
    const x=(await client.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
    const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
    assert.deepEqual((await client.ok("escribir",{enlace:x,datos:Uint8Array.from(bytes)})).escritos,bytes.length);
    assert.deepEqual((await b.ok("leer",{enlace:y,maximo:32})).datos,Uint8Array.from(bytes));
    return [x,y];
  }
  let [ax,by]=await exchange(a,[0,127,255,65,0,254]);
  await a.ok("cerrar",{enlace:ax});await b.ok("cerrar",{enlace:by});
  let [cx,cy]=await exchange(c,[16,4,1,128,66]);
  r.retirarProximidad(b.host,c.host);
  assert.equal(r.estado().enlaces,0);
  await c.rechaza("gattServicios",{enlace:gatt},"gatt-invalido");
  await c.rechaza("leer",{enlace:cx,maximo:8},"enlace-invalido");
  await b.rechaza("leer",{enlace:cy,maximo:8},"enlace-invalido");
  assert.deepEqual((await c.ok("descubrir")).map(x=>x.nombre),[]);

  // Proximity changes do not erase a saved bond; radio reconfiguration closes
  // the live socket and restoring the radio leaves only the direct edge visible.
  r.establecerProximidad(b.host,c.host);
  [cx,cy]=await exchange(c,[67,0,253]);
  c.host.configurar({radio:false,visible:true,permisos});
  assert.equal(r.estado().enlaces,0);
  await b.rechaza("leer",{enlace:cy,maximo:8},"enlace-invalido");
  c.host.configurar({radio:true,visible:true,permisos});
  assert.deepEqual((await c.ok("descubrir")).map(x=>x.nombre),["B"]);
  r.desvincular(b.host,c.host);
  await c.rechaza("conectar",{destino:b.host.direccion,servicio:uuid},"destino-no-vinculado");
  assert.deepEqual((await c.ok("descubrir")).map(x=>x.nombre),["B"]);

  r.retirarProximidad(b.host,c.host);
  r.establecerProximidad(b.host,d.host);d.host.cerrar();
  assert.deepEqual((await b.ok("descubrir")).map(x=>x.nombre),["A"]);
});

test("RFCOMM binario bidireccional, FIFO, wrap, backpressure y EOF ordenado",async t=>{
  const {r,crear}=await laboratorio(t,{maxColaBytes:8,maxBloqueBytes:8});
  const a=crear("A"),b=crear("B");r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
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
  const a=crear("A"),b=crear("B");r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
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
  const a=crear("A"),b=crear("B");r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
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

test("GATT: publicidad explícita, servicios y características reales entre workers",async t=>{
  const {r,crear}=await laboratorio(t,{gatt:true,maxEnlaces:2,maxCaracteristicas:3});
  const a=crear("cliente"),b=crear("servidor"),c=crear("ajeno");
  const le="0000180f-0000-1000-8000-00805f9b34fb", lectura="00002a19-0000-1000-8000-00805f9b34fb", escritura="11111111-2222-3333-4444-555555555555";
  const lista=[{uuid:lectura,lectura:true,escritura:false,datos:Uint8Array.of(0,255,127)},
    {uuid:escritura,lectura:false,escritura:true,datos:Uint8Array.of(9)}];
  assert.deepEqual(await a.ok("gattDescubrir"),[]);
  await b.rechaza("gattAnunciar",{activo:true},"servicio-inactivo");
  await b.rechaza("gattPublicar",{servicio:le,caracteristicas:[lista[0],lista[0]]},"caracteristica-duplicada");
  await b.rechaza("gattValorPropio",{servicio:le,caracteristica:lectura},"caracteristica-inactiva");
  await b.ok("gattPublicar",{servicio:le,caracteristicas:lista});
  assert.deepEqual(await a.ok("gattDescubrir"),[]);
  r.establecerProximidad(a.host,b.host);
  await b.ok("gattAnunciar",{activo:true});
  assert.deepEqual((await a.ok("gattDescubrir",{servicio:le})).map(x=>({nombre:x.nombre,servicios:x.servicios})),[{nombre:"servidor",servicios:[le]}]);
  assert.deepEqual(await a.ok("gattDescubrir",{servicio:otro}),[]);
  await a.rechaza("gattConectar",{destino:b.host.direccion},"destino-no-vinculado");
  r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
  const {enlace}=await a.ok("gattConectar",{destino:b.host.direccion});
  await a.rechaza("gattConectar",{destino:b.host.direccion},"gatt-ocupado");
  assert.deepEqual(await a.ok("gattServicios",{enlace}),[{uuid:le,caracteristicas:[{uuid:lectura,lectura:true,escritura:false},{uuid:escritura,lectura:false,escritura:true}]}]);
  const ref={enlace,servicio:le,caracteristica:lectura};
  assert.deepEqual((await a.ok("gattLeer",ref)).datos,Uint8Array.of(0,255,127));
  await c.rechaza("gattLeer",ref,"gatt-invalido");
  await a.rechaza("gattValorPropio",{servicio:le,caracteristica:lectura},"caracteristica-inactiva");
  await a.rechaza("gattEscribir",{...ref,datos:Uint8Array.of(77)},"gatt-escritura-denegada");
  await a.rechaza("gattLeer",{...ref,caracteristica:escritura},"gatt-lectura-denegada");
  await a.rechaza("gattEscribir",{...ref,caracteristica:escritura,datos:new Uint8Array(new SharedArrayBuffer(2))},"bytes-invalidos");
  await a.rechaza("gattEscribir",{...ref,caracteristica:escritura,datos:new Uint8Array(513)},"argumento-invalido");
  await a.ok("gattEscribir",{...ref,caracteristica:escritura,datos:Uint8Array.of(13,0,254)});
  assert.deepEqual((await b.ok("gattValorPropio",{servicio:le,caracteristica:escritura})).datos,Uint8Array.of(13,0,254));
  await b.ok("gattValorPropio",{servicio:le,caracteristica:lectura,datos:Uint8Array.of(42)});
  assert.deepEqual((await a.ok("gattLeer",ref)).datos,Uint8Array.of(42));
  await b.ok("gattAnunciar",{activo:false});
  assert.deepEqual(await a.ok("gattDescubrir"),[]);
  assert.deepEqual((await a.ok("gattLeer",ref)).datos,Uint8Array.of(42)); // enlace autorizado sigue vivo
  await b.ok("gattRetirar",{servicio:le});
  await a.rechaza("gattLeer",ref,"gatt-invalido");
  await b.rechaza("gattValorPropio",{servicio:le,caracteristica:lectura},"caracteristica-inactiva");
});

test("GATT: revocar permisos, desvincular o apagar invalida capacidades y respeta presupuesto RFCOMM",async t=>{
  const {r,crear}=await laboratorio(t,{gatt:true,maxEnlaces:1});
  const a=crear("cliente"),b=crear("servidor");
  const le="0000180f-0000-1000-8000-00805f9b34fb", ch="00002a19-0000-1000-8000-00805f9b34fb";
  const registro={servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:true,datos:Uint8Array.of(17)}]};
  r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);await b.ok("gattPublicar",registro);await b.ok("gattAnunciar",{activo:true});
  let x=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace;
  await b.ok("escuchar",{servicio:uuid});
  await a.rechaza("conectar",{destino:b.host.direccion,servicio:uuid},"limite-enlaces");
  r.desvincular(a.host,b.host);
  await a.rechaza("gattServicios",{enlace:x},"gatt-invalido");
  r.vincular(a.host,b.host);
  x=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace;
  b.host.configurar({radio:true,visible:true,permisos:{...permisos,advertise:false}});
  assert.deepEqual(await a.ok("gattDescubrir"),[]);
  await b.rechaza("gattAnunciar",{activo:true},"permiso-denegado");
  await a.ok("gattServicios",{enlace:x});
  b.host.configurar({radio:true,visible:true,permisos:{...permisos,connect:false}});
  await a.rechaza("gattServicios",{enlace:x},"gatt-invalido");
  b.host.configurar({radio:true,visible:true,permisos});
  await b.rechaza("gattValorPropio",{servicio:le,caracteristica:ch},"caracteristica-inactiva");
  await b.ok("gattPublicar",registro);await b.ok("gattAnunciar",{activo:true});
  x=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace;
  a.host.configurar({radio:false,visible:true,permisos});
  await a.rechaza("gattServicios",{enlace:x},"radio-apagada");
  a.host.configurar({radio:true,visible:true,permisos});
  await a.rechaza("gattServicios",{enlace:x},"gatt-invalido");
  const y=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace;
  await a.ok("gattCerrar",{enlace:y});await a.rechaza("gattServicios",{enlace:y},"gatt-invalido");
  await b.ok("escuchar",{servicio:uuid});
  const z=await a.ok("conectar",{destino:b.host.direccion,servicio:uuid});
  await a.rechaza("gattConectar",{destino:b.host.direccion},"limite-enlaces");
  await a.ok("cerrar",{enlace:z.enlace});
  await b.ok("dejarDeEscuchar",{servicio:uuid});
  await a.ok("gattConectar",{destino:b.host.direccion});
  await b.cerrar();
  assert.deepEqual(await a.ok("gattDescubrir"),[]);
});

test("GATT: valores binarios, límites atómicos, aislamiento y revocación",async t=>{
  const {r,crear}=await laboratorio(t,{gatt:true,maxServicios:1,maxCaracteristicas:1,maxBloqueBytes:32});
  const a=crear("A"),b=crear("B"),c=crear("C");
  const aislado=await laboratorio(t,{gatt:true}),d=aislado.crear("D");
  const le="0000180f-0000-1000-8000-00805f9b34fb", ch="00002a19-0000-1000-8000-00805f9b34fb";
  const registro={servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:true,datos:Uint8Array.of(17)}]};
  await b.rechaza("gattPublicar",{...registro,caracteristicas:[...registro.caracteristicas,...registro.caracteristicas]},"argumento-invalido");
  await b.ok("gattPublicar",registro);
  await b.rechaza("gattPublicar",{...registro,servicio:otro},"limite-servicios");
  await b.ok("gattAnunciar",{activo:true});
  assert.deepEqual(await d.ok("gattDescubrir"),[]);
  r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);r.establecerProximidad(c.host,b.host);r.vincular(c.host,b.host);
  const x=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace,y=(await c.ok("gattConectar",{destino:b.host.direccion})).enlace;
  const ref={servicio:le,caracteristica:ch,enlace:x},ref2={...ref,enlace:y};
  await d.rechaza("gattLeer",ref,"gatt-invalido");
  await c.rechaza("gattLeer",ref,"gatt-invalido");
  let semilla=0x3a9c1f71,bytes=0;
  for(let i=0;i<100;i++){
    semilla=(Math.imul(semilla,1664525)+1013904223)>>>0;
    const datos=Uint8Array.from({length:semilla%33},(_,j)=>(semilla>>>((j%4)*8))&255);
    bytes+=datos.length;
    await a.ok("gattEscribir",{...ref,datos});
    assert.deepEqual((await c.ok("gattLeer",ref2)).datos,datos);
    await a.rechaza("gattEscribir",{...ref,datos:new Uint8Array(33)},"argumento-invalido");
    assert.deepEqual((await b.ok("gattValorPropio",ref)).datos,datos);
  }
  r.desvincular(a.host,b.host);
  await a.rechaza("gattLeer",ref,"gatt-invalido");
  await c.ok("gattLeer",ref2);
  await b.ok("gattRetirar",{servicio:le});
  await b.ok("gattPublicar",registro);await b.ok("gattAnunciar",{activo:true});
  await c.rechaza("gattLeer",ref2,"gatt-invalido");
  const nuevo=(await c.ok("gattConectar",{destino:b.host.direccion})).enlace;
  assert.notEqual(nuevo,y);
  assert.deepEqual((await c.ok("gattLeer",{...ref2,enlace:nuevo})).datos,Uint8Array.of(17));
  console.log("oráculo GATT: semilla 0x3a9c1f71, operaciones=100, bytes="+bytes);
});

test("GATT: solicitudes asíncronas requieren respuesta del servidor, no eco del coordinador",async t=>{
  const {r,crear}=await laboratorio(t,{gatt:true,plazoGattMs:2000});
  const a=crear("cliente"),b=crear("servidor"),c=crear("ajeno");
  const le="0000180f-0000-1000-8000-00805f9b34fb",ch="00002a19-0000-1000-8000-00805f9b34fb";
  await b.ok("gattPublicar",{servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:true,datos:Uint8Array.of(1)}]});
  await b.ok("gattAnunciar",{activo:true});r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
  const enlace=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace,ref={enlace,servicio:le,caracteristica:ch};
  let q=await a.ok("gattSolicitar",{...ref,tipo:"leer"}),resultado={enlace,...q};
  assert.deepEqual(await a.ok("gattResultado",resultado),{estado:"espera"});
  await a.rechaza("gattLeer",ref,"gatt-pendiente");
  await a.rechaza("gattSolicitar",{...ref,tipo:"leer"},"gatt-pendiente");
  assert.deepEqual(await c.ok("gattSolicitud"),{estado:"espera"});
  let pedido=await b.ok("gattSolicitud");
  assert.equal(pedido.tipo,"leer");assert.equal(pedido.remoto.direccion,a.host.direccion);
  assert.notEqual(q.solicitud,pedido.solicitud);
  assert.deepEqual(await b.ok("gattSolicitud"),{estado:"espera"});
  await c.rechaza("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(9)},"gatt-solicitud-invalida");
  await b.rechaza("gattResponder",{solicitud:q.solicitud,estado:0,datos:Uint8Array.of(9)},"gatt-solicitud-invalida");
  await b.ok("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(0,255,127)});
  await b.rechaza("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(9)},"gatt-solicitud-invalida");
  assert.deepEqual(await a.ok("gattResultado",resultado),{estado:"respuesta",estadoGatt:0,datos:Uint8Array.of(0,255,127)});
  await a.rechaza("gattResultado",resultado,"gatt-solicitud-invalida");
  q=await a.ok("gattSolicitar",{...ref,tipo:"escribir",datos:Uint8Array.of(13,0,254)});resultado={enlace,...q};
  pedido=await b.ok("gattSolicitud");
  assert.equal(pedido.tipo,"escribir");assert.deepEqual(pedido.datos,Uint8Array.of(13,0,254));
  // El servidor rechaza; ni la solicitud ni la respuesta cambian su valor.
  await b.ok("gattResponder",{solicitud:pedido.solicitud,estado:3});
  assert.deepEqual(await a.ok("gattResultado",resultado),{estado:"respuesta",estadoGatt:3});
  assert.deepEqual((await b.ok("gattValorPropio",ref)).datos,Uint8Array.of(1));
  q=await a.ok("gattSolicitar",{...ref,tipo:"escribir",datos:Uint8Array.of(9)});resultado={enlace,...q};
  pedido=await b.ok("gattSolicitud");await a.ok("gattCancelar",resultado);
  await b.rechaza("gattResponder",{solicitud:pedido.solicitud,estado:0},"gatt-solicitud-invalida");
  await a.rechaza("gattResultado",resultado,"gatt-solicitud-invalida");
  q=await a.ok("gattSolicitar",{...ref,tipo:"leer"});pedido=await b.ok("gattSolicitud");
  r.desvincular(a.host,b.host);
  await b.rechaza("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(8)},"gatt-solicitud-invalida");
  await a.rechaza("gattResultado",{enlace,...q},"gatt-invalido");
});

test("GATT: vencimiento invalida respuesta tardía y permite nueva solicitud",async t=>{
  const {r,crear}=await laboratorio(t,{gatt:true,plazoGattMs:500});
  const a=crear("cliente"),b=crear("servidor");
  const le="0000180f-0000-1000-8000-00805f9b34fb",ch="00002a19-0000-1000-8000-00805f9b34fb";
  await b.ok("gattPublicar",{servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:false,datos:Uint8Array.of(1)}]});
  await b.ok("gattAnunciar",{activo:true});r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
  const enlace=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace,ref={enlace,servicio:le,caracteristica:ch};
  const q=await a.ok("gattSolicitar",{...ref,tipo:"leer"}),pedido=await b.ok("gattSolicitud");
  await new Promise(r=>setTimeout(r,650));
  await b.rechaza("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(8)},"gatt-solicitud-invalida");
  assert.deepEqual(await a.ok("gattResultado",{enlace,...q}),{estado:"vencida"});
  const nuevo=await a.ok("gattSolicitar",{...ref,tipo:"leer"}),p2=await b.ok("gattSolicitud");
  await b.ok("gattResponder",{solicitud:p2.solicitud,estado:0,datos:Uint8Array.of(31)});
  assert.deepEqual(await a.ok("gattResultado",{enlace,...nuevo}),{estado:"respuesta",estadoGatt:0,datos:Uint8Array.of(31)});
});

test("frontera JSON/WASM conserva GATT binario, rechaza atajos y valida tamaños antes de enviar",async t=>{
  const {crearClienteRadioBluetoothVirtual}=await import("./bluetooth-radio-cliente.mjs");
  const r=crearRadioBluetoothVirtual({gatt:true}),hosts=[],clientes=[];
  t.after(()=>{for(const c of clientes)c.cerrar();r.cerrar();});
  function crear(nombre){
    const {port1,port2}=new MessageChannel();
    const host=r.registrar({port:port1,nombre,radio:true,visible:true,permisos});
    const c=crearClienteRadioBluetoothVirtual(port2);
    hosts.push(host);clientes.push(c);
    return async(op,args={})=>JSON.parse(await c.rpc(op,JSON.stringify(args)));
  }
  const a=crear("A"),b=crear("B");r.establecerProximidad(hosts[0],hosts[1]);r.vincular(hosts[0],hosts[1]);
  const ok=async(p,op,args)=>{const q=await p(op,args);assert.equal(q.ok,true,JSON.stringify(q));return q.resultado;};
  const no=async(p,op,args,codigo)=>assert.deepEqual(await p(op,args),{ok:false,codigo});
  assert.equal((await ok(a,"estado")).gatt,true);
  await no(b,"gattPublicar",{servicio:uuid,caracteristicas:[{uuid:otro,lectura:true,escritura:true,datos:[256]}]},"bytes-invalidos");
  await ok(b,"gattPublicar",{servicio:uuid,caracteristicas:[{uuid:otro,lectura:true,escritura:true,datos:[0,255]}]});
  await ok(b,"gattAnunciar",{activo:true});
  const {enlace}=await ok(a,"gattConectar",{destino:hosts[1].direccion});
  const destino={enlace,servicio:uuid,caracteristica:otro};
  await no(a,"gattLeer",destino,"operacion-invalida");
  await no(a,"gattEscribir",{...destino,datos:[1]},"operacion-invalida");
  await no(a,"gattSolicitar",{...destino,tipo:"escribir",datos:Array(513).fill(0)},"bytes-invalidos");
  let q=await ok(a,"gattSolicitar",{...destino,tipo:"escribir",datos:[0,255,128]});
  let recibida=await ok(b,"gattSolicitud");
  assert.deepEqual(recibida.datos,[0,255,128]);
  await ok(b,"gattResponder",{solicitud:recibida.solicitud,estado:0});
  assert.equal((await ok(a,"gattResultado",{enlace,solicitud:q.solicitud})).estadoGatt,0);
  q=await ok(a,"gattSolicitar",{...destino,tipo:"leer"});
  recibida=await ok(b,"gattSolicitud");
  await no(b,"gattResponder",{solicitud:recibida.solicitud,estado:0,datos:[-1]},"bytes-invalidos");
  await ok(b,"gattResponder",{solicitud:recibida.solicitud,estado:0,datos:[7,0,255]});
  assert.deepEqual((await ok(a,"gattResultado",{enlace,solicitud:q.solicitud})).datos,[7,0,255]);
  await ok(a,"gattCerrar",{enlace});
});

test("RFCOMM readiness: atomic arm, nonempty edge, FIFO, terminal and retired generations",async t=>{
  const {r,crear}=await laboratorio(t);
  let aAvisos=0,bAvisos=0;
  const a=crear("A",{avisoLectura:()=>aAvisos++}),b=crear("B",{avisoLectura:()=>bAvisos++});
  r.establecerProximidad(a.host,b.host);r.vincular(a.host,b.host);
  await b.ok("escuchar",{servicio:uuid});
  async function par(){
    const x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
    const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
    return [x,y];
  }
  let [x,y]=await par();
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(65,0,255)});
  assert.equal(bAvisos,0); // data before arm is consumed, no fake edge
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:3})).datos,Uint8Array.of(65,0,255));
  for(let i=0;i<3;i++)assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"espera");
  await a.ok("escribir",{enlace:x,datos:new Uint8Array()});
  assert.equal(bAvisos,0);
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(128,66)});
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(67,0,254)});
  assert.equal(bAvisos,1); // one wake until the reader arms again
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:8})).datos,Uint8Array.of(128,66,67,0,254));
  assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"espera");
  await a.ok("escribir",{enlace:x,datos:Uint8Array.of(17,0,238)});
  await a.ok("cerrar",{enlace:x});assert.equal(bAvisos,2);
  assert.deepEqual((await b.ok("leer",{enlace:y,maximo:8})).datos,Uint8Array.of(17,0,238));
  assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"fin");
  await b.ok("cerrar",{enlace:y});
  [x,y]=await par();
  assert.equal((await a.ok("leer",{enlace:x,maximo:8})).estado,"espera");
  assert.equal((await b.ok("leer",{enlace:y,maximo:8})).estado,"espera");
  const [z,w]=await par();
  assert.equal((await a.ok("leer",{enlace:z,maximo:8})).estado,"espera");
  assert.equal((await b.ok("leer",{enlace:w,maximo:8})).estado,"espera");
  // One host wake for two invalidated links; retiring B in the same turn
  // invalidates its queued notification, even if the port emits no close event.
  r.desvincular(a.host,b.host);b.host.cerrar();await Promise.resolve();
  assert.equal(aAvisos,1);assert.equal(bAvisos,2);
  await a.rechaza("leer",{enlace:x,maximo:8},"enlace-invalido");
  await a.rechaza("leer",{enlace:z,maximo:8},"enlace-invalido");
  const b2=crear("B2",{avisoLectura:()=>bAvisos++});
  r.establecerProximidad(a.host,b2.host);r.vincular(a.host,b2.host);await b2.ok("escuchar",{servicio:uuid});
  const nuevo=(await a.ok("conectar",{destino:b2.host.direccion,servicio:uuid})).enlace;
  const remoto=(await b2.ok("aceptar",{servicio:uuid})).enlace;
  assert.equal((await b2.ok("leer",{enlace:remoto,maximo:8})).estado,"espera");
  b2.host.configurar({radio:true,visible:true,permisos:{...permisos,connect:false}});
  await Promise.resolve();assert.equal(bAvisos,3);
  await b2.rechaza("leer",{enlace:remoto,maximo:8},"permiso-denegado");
  await a.rechaza("leer",{enlace:nuevo,maximo:8},"enlace-invalido");
  assert.equal(r.estado().enlaces,0);
});
