// Red LAN virtual por objeto explícito. Sólo enruta invitados registrados en esta
// instancia; no usa sockets del host, DNS, WISP ni Internet.
const MAX_IPS=250, MIN_PORT=1, MAX_PORT=65535;
let siguienteSegmento=1, siguientePuerto=0, siguienteEnlace=0;
const segmentosActivos=new Set(), segmentosLibres=[];
const error=codigo=>Object.assign(new Error(codigo),{codigo});
const esEntero=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
function ipValida(ip){
  if(typeof ip!=="string"||ip.length>15)return false;
  const p=ip.split(".");
  return p.length===4&&p.every(x=>/^\d{1,3}$/.test(x)&&Number(x)<=255);
}
function tomarBytes(cola,maximo){
  const salida=[];let falta=maximo;
  while(falta>0&&cola.trozos.length){
    const tramo=cola.trozos[0],n=Math.min(falta,tramo.length-cola.offset);
    for(let i=0;i<n;i++)salida.push(tramo[cola.offset+i]);
    cola.offset+=n;cola.bytes-=n;falta-=n;
    if(cola.offset===tramo.length){cola.trozos.shift();cola.offset=0;}
  }
  return salida;
}

export function crearRedLocalVirtual({
  nombre="LAN virtual", segmento=null, maxDispositivos=8,
  maxColaBytes=65536, maxBloqueBytes=16384, maxPendientes=8,
  maxEscuchas=128, maxEnlaces=128, maxHandlesPorDispositivo=64,
}={}){
  if(typeof nombre!=="string"||!nombre.trim()||nombre.length>80||
     !esEntero(maxDispositivos,2,32)||!esEntero(maxColaBytes,1024,1048576)||
     !esEntero(maxBloqueBytes,1,16384)||!esEntero(maxPendientes,1,32)||
     !esEntero(maxEscuchas,1,128)||!esEntero(maxEnlaces,1,1024)||
     !esEntero(maxHandlesPorDispositivo,1,128))throw error("argumento-invalido");
  if(segmento===null){
    while(segmentosLibres.length&&segmentosActivos.has(segmentosLibres.at(-1)))segmentosLibres.pop();
    if(segmentosLibres.length)segmento=segmentosLibres.pop();
    else{while(segmentosActivos.has(siguienteSegmento)&&siguienteSegmento<=MAX_IPS)siguienteSegmento++;if(siguienteSegmento>MAX_IPS)throw error("limite-redes");segmento=siguienteSegmento++;}
  }
  if(!esEntero(segmento,1,MAX_IPS))throw error("argumento-invalido");
  if(segmentosActivos.has(segmento))throw error("segmento-ocupado");
  segmentosActivos.add(segmento);
  const libre=segmentosLibres.indexOf(segmento);if(libre>=0)segmentosLibres.splice(libre,1);
  const cidr=`10.213.${segmento}.0/24`, dispositivos=new Map(), puertos=new WeakSet(), enlaces=new Set();
  let cerrado=false,siguienteHost=2,escuchas=0;
  function validarOwner(token){
    const d=titulares.get(token);
    if(!d||d.owner!==token||!d.activo)throw error("dispositivo-invalido");
    if(cerrado)throw error("red-cerrada");
    return d;
  }
  const titulares=new WeakMap();
  function handle(d,id){
    const s=d.handles.get(id);
    if(!s||s.localCerrado)throw error("socket-cerrado");
    return s;
  }
  function cerrarEnlace(link){
    if(!link||link.cerrado)return;
    link.cerrado=true;
    for(const s of [link.a,link.b]){
      s.localCerrado=true;s.remotoCerrado=true;s.cola.trozos.length=0;s.cola.offset=0;s.cola.bytes=0;
      s.owner.handles.delete(s.id);
    }
    enlaces.delete(link);
  }
  function terminarLado(s){
    if(s.localCerrado)return;
    s.localCerrado=true;s.cola.trozos.length=0;s.cola.offset=0;s.cola.bytes=0;
    s.owner.handles.delete(s.id);s.remoto.remotoCerrado=true;
    if(s.remoto.localCerrado)cerrarEnlace(s.link);
  }
  function cerrarListener(d,l){
    if(!l.activo)return;
    l.activo=false;d.listeners.delete(l.port);d.listenerIds.delete(l.id);escuchas--;
    for(const lado of l.pendientes.splice(0))cerrarEnlace(lado.link);
  }
  function quitar(d){
    if(!d.activo)return;
    d.activo=false;dispositivos.delete(d.ip);
    for(const l of [...d.listeners.values()])cerrarListener(d,l);
    for(const link of [...enlaces])if(link.a.owner===d||link.b.owner===d)cerrarEnlace(link);
    d.listenerIds.clear();d.handles.clear();
    d.port.removeEventListener("message",d.mensaje);d.port.removeEventListener("messageerror",d.error);
    d.port.close();
    if(!dispositivos.size)siguienteHost=2;
  }
  function respuesta(d,m){
    if(!Number.isSafeInteger(m?.id)||m.id<1)return;
    try{d.port.postMessage({id:m.id,ok:true,resultado:atender(d,m)});}
    catch(e){d.port.postMessage({id:m.id,ok:false,codigo:e?.codigo||"operacion-invalida"});}
  }
  function atender(d,m){
    if(cerrado||!d.activo)throw error("red-cerrada");
    switch(m.op){
      case "estado": return {nombre:d.nombre,ip:d.ip,segmento,red:nombre};
      case "escuchar": {
        if(!esEntero(m.puerto,MIN_PORT,MAX_PORT))throw error("puerto-invalido");
        if(d.listeners.has(m.puerto))throw error("puerto-ocupado");
        if(d.listeners.size>=32||escuchas>=maxEscuchas)throw error("limite-listeners");
        if(siguientePuerto>=Number.MAX_SAFE_INTEGER)throw error("limite-identificadores");
        const l={id:`l${++siguientePuerto}`,owner:d,port:m.puerto,activo:true,pendientes:[]};
        d.listeners.set(l.port,l);d.listenerIds.set(l.id,l);escuchas++;
        return {listener:l.id,ip:d.ip,puerto:l.port};
      }
      case "dejarDeEscuchar": {
        const l=d.listenerIds.get(m.listener);if(!l)throw error("listener-invalido");
        cerrarListener(d,l);return {cerrado:true};
      }
      case "conectar": {
        if(!ipValida(m.host)||!esEntero(m.puerto,MIN_PORT,MAX_PORT))throw error("destino-invalido");
        const remota=dispositivos.get(m.host);
        if(!remota)throw error("host-no-encontrado");
        if(remota===d)throw error("destino-invalido");
        const l=remota.listeners.get(m.puerto);
        if(!l||!l.activo)throw error("conexion-rechazada");
        if(l.pendientes.length>=maxPendientes)throw error("cola-llena");
        if(enlaces.size>=maxEnlaces||d.handles.size>=maxHandlesPorDispositivo||remota.handles.size>=maxHandlesPorDispositivo)throw error("limite-sockets");
        if(siguienteEnlace>=Number.MAX_SAFE_INTEGER)throw error("limite-identificadores");
        const link={a:null,b:null,red:segmento,cerrado:false};
        const a={id:`s${++siguienteEnlace}a`,owner:d,link,remoto:null,localCerrado:false,remotoCerrado:false,cola:{trozos:[],offset:0,bytes:0}};
        const b={id:`s${siguienteEnlace}b`,owner:remota,link,remoto:a,localCerrado:false,remotoCerrado:false,cola:{trozos:[],offset:0,bytes:0}};
        a.remoto=b;link.a=a;link.b=b;d.handles.set(a.id,a);remota.handles.set(b.id,b);enlaces.add(link);l.pendientes.push(b);
        return {estado:"conectado",enlace:a.id,remoto:{nombre:remota.nombre,ip:remota.ip}};
      }
      case "aceptar": {
        const l=d.listenerIds.get(m.listener);if(!l||!l.activo)throw error("listener-invalido");
        const s=l.pendientes.shift();
        return s?{estado:"conectado",enlace:s.id,remoto:{nombre:s.remoto.owner.nombre,ip:s.remoto.owner.ip}}:{estado:"espera"};
      }
      case "escribir": {
        const s=handle(d,m.enlace);
        if(!Array.isArray(m.datos)||m.datos.length<1||m.datos.length>maxBloqueBytes||m.datos.some(x=>!Number.isInteger(x)||x<0||x>255))throw error("bytes-invalidos");
        const peer=s.remoto;
        if(peer.localCerrado||peer.remotoCerrado)throw error("broken-pipe");
        if(peer.cola.bytes+m.datos.length>maxColaBytes)throw error("cola-llena");
        peer.cola.trozos.push(Uint8Array.from(m.datos));peer.cola.bytes+=m.datos.length;
        return {escritos:m.datos.length};
      }
      case "leer": {
        const s=handle(d,m.enlace);
        if(!esEntero(m.maximo,1,maxBloqueBytes))throw error("argumento-invalido");
        if(s.cola.bytes)return {estado:"datos",datos:tomarBytes(s.cola,m.maximo)};
        return s.remotoCerrado?{estado:"fin"}:{estado:"espera"};
      }
      case "disponibles": {
        const s=handle(d,m.enlace);return {disponibles:s.cola.bytes};
      }
      case "cerrar": {
        const s=handle(d,m.enlace);terminarLado(s);return {cerrado:true};
      }
      default: throw error("operacion-invalida");
    }
  }
  function registrar({port,nombre:nombreDispositivo}){
    if(cerrado)throw error("red-cerrada");
    if(!port||typeof port.addEventListener!=="function"||typeof port.removeEventListener!=="function"||
       typeof port.start!=="function"||typeof port.close!=="function"||puertos.has(port)||
       typeof nombreDispositivo!=="string"||!nombreDispositivo.trim()||nombreDispositivo.length>80)throw error("dispositivo-invalido");
    if(dispositivos.size>=maxDispositivos)throw error("limite-dispositivos");
    if(siguienteHost>254)throw error("limite-dispositivos");
    const octeto=siguienteHost++;
    const d={port,nombre:nombreDispositivo.trim(),ip:`10.213.${segmento}.${octeto}`,activo:true,owner:null,handles:new Map(),listeners:new Map(),listenerIds:new Map()};
    d.mensaje=e=>respuesta(d,e.data);d.error=()=>quitar(d);
    const owner=Object.freeze({ip:d.ip,nombre:d.nombre,cerrar:()=>quitar(d)});d.owner=owner;titulares.set(owner,d);
    port.addEventListener("message",d.mensaje);port.addEventListener("messageerror",d.error);port.start();puertos.add(port);dispositivos.set(d.ip,d);
    return owner;
  }
  return Object.freeze({nombre,cidr,segmento,registrar,
    estado:()=>({red:nombre,cidr,segmento,dispositivos:dispositivos.size,escuchas,enlaces:enlaces.size,handles:[...dispositivos.values()].reduce((n,d)=>n+d.handles.size,0)}),
    cerrar(){if(cerrado)return;cerrado=true;for(const d of [...dispositivos.values()])quitar(d);segmentosActivos.delete(segmento);segmentosLibres.push(segmento);},
  });
}
