import test from "node:test";
import assert from "node:assert/strict";
import { MessageChannel } from "node:worker_threads";
import { crearRedLocalVirtual } from "./red-local-virtual.mjs";

function registrar(red,nombre){
  const {port1,port2}=new MessageChannel();
  const owner=red.registrar({port:port1,nombre});let id=0;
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
    assert.deepEqual(red.estado(),{red:"aislada",cidr:"10.213.1.0/24",segmento:1,dispositivos:2,enlaces:1});
    await b.llamar("cerrar",{enlace:accepted.enlace});
    assert.equal(red.estado().enlaces,0);
  }finally{a.cerrar();b.cerrar();red.cerrar();}
});
