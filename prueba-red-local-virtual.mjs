import test from "node:test";
import assert from "node:assert/strict";
import { MessageChannel } from "node:worker_threads";
import { crearRedLocalVirtual } from "./red-local-virtual.mjs";

function registrar(red,nombre){
  const {port1,port2}=new MessageChannel();
  let owner;try{owner=red.registrar({port:port1,nombre});}catch(e){port1.close();port2.close();throw e;}let id=0;
  const llamar=(op,args={})=>new Promise((resolve,reject)=>{
    const actual=++id;
    const alMensaje=e=>{
      if(e?.id!==actual)return;
      port2.removeListener("message",alMensaje);
      e.ok?resolve(e.resultado):reject(Object.assign(new Error(e.codigo),{codigo:e.codigo}));
    };
    port2.on("message",alMensaje);port2.postMessage({id:actual,op,...args});
  });
  return {owner,llamar,cerrar(){owner.cerrar();port2.close();}};
}

test("objetos LAN aíslan invitados y conservan socket FIFO dentro de cada segmento",async()=>{
  const lan1=crearRedLocalVirtual({nombre:"lab azul",segmento:201});
  const lan2=crearRedLocalVirtual({nombre:"lab rojo",segmento:202});
  const a=registrar(lan1,"A"),b=registrar(lan1,"B"),c=registrar(lan2,"C");
  try{
    const lb=await b.llamar("escuchar",{puerto:4100});
    await assert.rejects(a.llamar("conectar",{host:(await c.llamar("estado")).ip,puerto:4100}),e=>e.codigo==="host-no-encontrado");
    const sa=await a.llamar("conectar",{host:lb.ip,puerto:4100});
    const sb=await b.llamar("aceptar",{listener:lb.listener});
    assert.equal(sb.estado,"conectado");
    const payload=[0,65,80,75,67,255];
    assert.deepEqual(await a.llamar("escribir",{enlace:sa.enlace,datos:payload}),{escritos:payload.length});
    assert.deepEqual(await b.llamar("leer",{enlace:sb.enlace,maximo:32}),{estado:"datos",datos:payload});
    assert.equal((await c.llamar("estado")).red,"lab rojo");
    assert.equal(lan1.estado().enlaces,1);
  }finally{a.cerrar();b.cerrar();c.cerrar();lan1.cerrar();lan2.cerrar();}
});

test("LAN limits, invalid addresses and cleanup are enforced",async()=>{
  const red=crearRedLocalVirtual({nombre:"aislada",maxDispositivos:2});
  const a=registrar(red,"A"),b=registrar(red,"B");
  try{
    assert.throws(()=>registrar(red,"C"),e=>e.codigo==="limite-dispositivos");
    await assert.rejects(a.llamar("conectar",{host:"10.213.1.999",puerto:1}),e=>e.codigo==="destino-invalido");
    const listener=await b.llamar("escuchar",{puerto:7});
    const socket=await a.llamar("conectar",{host:listener.ip,puerto:7});
    const accepted=await b.llamar("aceptar",{listener:listener.listener});
    await a.llamar("cerrar",{enlace:socket.enlace});
    assert.deepEqual(red.estado(),{red:"aislada",cidr:`10.213.${red.segmento}.0/24`,segmento:red.segmento,dispositivos:2,escuchas:1,enlaces:1,handles:1});
    await b.llamar("cerrar",{enlace:accepted.enlace});
    assert.deepEqual(red.estado(),{red:"aislada",cidr:`10.213.${red.segmento}.0/24`,segmento:red.segmento,dispositivos:2,escuchas:1,enlaces:0,handles:0});
  }finally{a.cerrar();b.cerrar();red.cerrar();}
});

test("orderly close delivers queued bytes before EOF, unlike forced teardown",async()=>{
  const red=crearRedLocalVirtual({nombre:"orderly-close"});
  const client=registrar(red,"client"),server=registrar(red,"server");
  try{
    const listener=await server.llamar("escuchar",{puerto:4317});
    const outgoing=await client.llamar("conectar",{host:listener.ip,puerto:4317});
    const incoming=await server.llamar("aceptar",{listener:listener.listener});
    const payload=[65,80,75,67,0,255];
    await client.llamar("escribir",{enlace:outgoing.enlace,datos:payload});
    await client.llamar("cerrar",{enlace:outgoing.enlace});
    assert.deepEqual(await server.llamar("leer",{enlace:incoming.enlace,maximo:32}),{estado:"datos",datos:payload});
    assert.deepEqual(await server.llamar("leer",{enlace:incoming.enlace,maximo:32}),{estado:"fin"});
    assert.equal(red.estado().enlaces,1,"peer handle remains until its owner closes it");
    await server.llamar("cerrar",{enlace:incoming.enlace});
    assert.equal(red.estado().enlaces,0);
    assert.equal(red.estado().handles,0);
  }finally{client.cerrar();server.cerrar();red.cerrar();}
});

test("limits active listeners and connections and clears both endpoints on teardown",async()=>{
  const red=crearRedLocalVirtual({nombre:"limited",maxDispositivos:3,maxEscuchas:2,maxEnlaces:2,maxPendientes:8,maxHandlesPorDispositivo:3});
  const server=registrar(red,"server"),a=registrar(red,"a"),b=registrar(red,"b");
  try{
    const l1=await server.llamar("escuchar",{puerto:4100}),l2=await server.llamar("escuchar",{puerto:4101});
    await assert.rejects(server.llamar("escuchar",{puerto:4102}),e=>e.codigo==="limite-listeners");
    await a.llamar("conectar",{host:l1.ip,puerto:4100});
    await b.llamar("conectar",{host:l2.ip,puerto:4101});
    await assert.rejects(a.llamar("conectar",{host:l2.ip,puerto:4101}),e=>e.codigo==="limite-sockets");
    assert.deepEqual(red.estado(),{red:"limited",cidr:`10.213.${red.segmento}.0/24`,segmento:red.segmento,dispositivos:3,escuchas:2,enlaces:2,handles:4});
    await server.llamar("dejarDeEscuchar",{listener:l1.listener});
    assert.deepEqual(red.estado(),{red:"limited",cidr:`10.213.${red.segmento}.0/24`,segmento:red.segmento,dispositivos:3,escuchas:1,enlaces:1,handles:2});
    server.cerrar();
    assert.deepEqual(red.estado(),{red:"limited",cidr:`10.213.${red.segmento}.0/24`,segmento:red.segmento,dispositivos:2,escuchas:0,enlaces:0,handles:0});
  }finally{server.cerrar();a.cerrar();b.cerrar();red.cerrar();}
});

test("network and host allocation survive churn without cross-generation stale owners",()=>{
  let stale=null;
  for(let i=0;i<300;i++){
    const red=crearRedLocalVirtual({nombre:`churn-${i}`});
    const d=registrar(red,`device-${i}`);
    assert.equal(d.owner.ip,`10.213.${red.segmento}.2`);
    stale=d.owner;d.cerrar();red.cerrar();
    const next=crearRedLocalVirtual({nombre:`next-${i}`});
    const live=registrar(next,`live-${i}`);
    stale.cerrar();
    assert.equal(next.estado().dispositivos,1);
    live.cerrar();next.cerrar();
  }
});

test("host IPs are not recycled while another member can still hold a stale address",()=>{
  const red=crearRedLocalVirtual({nombre:"address-lifetime",maxDispositivos:3});
  const anchor=registrar(red,"anchor"),seen=new Set([anchor.owner.ip]);
  try{
    for(let i=0;i<252;i++){
      const d=registrar(red,`churn-${i}`);
      assert.ok(!seen.has(d.owner.ip),`duplicate live-generation address ${d.owner.ip}`);
      seen.add(d.owner.ip);d.cerrar();
    }
    assert.equal(seen.size,253);
    assert.throws(()=>registrar(red,"overflow"),e=>e.codigo==="limite-dispositivos");
    assert.equal(red.estado().dispositivos,1);
  }finally{anchor.cerrar();}
  const replacement=registrar(red,"replacement");
  try{assert.equal(replacement.owner.ip,anchor.owner.ip);}finally{replacement.cerrar();red.cerrar();}
});

test("segment slots have an explicit active bound and are returned only by close",()=>{
  const reds=Array.from({length:250},(_,i)=>crearRedLocalVirtual({nombre:`cap-${i}`}));
  const held=reds[17],segmento=held.segmento;
  try{
    assert.throws(()=>crearRedLocalVirtual({nombre:"over-cap"}),e=>e.codigo==="limite-redes");
    held.cerrar();
    const replacement=crearRedLocalVirtual({nombre:"replacement"});
    try{
      assert.equal(replacement.segmento,segmento);
      held.cerrar();
      assert.equal(replacement.estado().red,"replacement");
      assert.throws(()=>held.registrar({port:null,nombre:"stale"}),e=>e.codigo==="red-cerrada");
    }finally{replacement.cerrar();}
  }finally{for(const red of reds)red.cerrar();}
});
