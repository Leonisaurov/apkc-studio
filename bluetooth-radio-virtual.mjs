// Transporte virtual clásico RFCOMM y núcleo GATT acotado (no radio física ni WISP).
// Un coordinador explícito por laboratorio. El anfitrión concede un MessagePort
// privado por dispositivo; las peticiones nunca eligen su identidad remitente.
// El puente Android consume RFCOMM. Las operaciones GATT nuevas son el contrato
// del coordinador; aún no hay adaptador Android ni sus callbacks asíncronos.

const SERVICIO=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIRECCION=/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
const fallo=codigo=>Object.assign(new Error(codigo),{codigo});
function entero(n,min,max) {
  if(!Number.isSafeInteger(n)||n<min||n>max)throw fallo("argumento-invalido");
  return n;
}
function servicio(valor) {
  if(typeof valor!=="string"||!SERVICIO.test(valor))throw fallo("servicio-invalido");
  return valor.toLowerCase();
}
function direccion(valor) {
  if(typeof valor!=="string"||!DIRECCION.test(valor))throw fallo("direccion-invalida");
  return valor.toUpperCase();
}
function cola(capacidad) {
  const almacen=new Uint8Array(capacidad);
  let inicio=0,largo=0;
  return {
    get largo(){return largo;},
    escribir(datos) {
      if(datos.length>capacidad-largo)throw fallo("cola-llena");
      const fin=(inicio+largo)%capacidad,n=Math.min(datos.length,capacidad-fin);
      almacen.set(datos.subarray(0,n),fin);
      almacen.set(datos.subarray(n),0);
      largo+=datos.length;
    },
    leer(maximo) {
      const n=Math.min(maximo,largo),primero=Math.min(n,capacidad-inicio);
      const datos=new Uint8Array(n);
      datos.set(almacen.subarray(inicio,inicio+primero));
      datos.set(almacen.subarray(0,n-primero),primero);
      inicio=(inicio+n)%capacidad;
      largo-=n;
      return datos;
    },
    limpiar(){almacen.fill(0);inicio=0;largo=0;},
  };
}

// El anfitrión debe cancelar el puerto al cerrar o reemplazar la sesión del
// emulador. No hay BroadcastChannel, red, almacenamiento, ni pares globales.
export function crearRadioBluetoothVirtual({
  maxDispositivos=8,maxEnlaces=16,maxServicios=8,maxColaBytes=65536,maxBloqueBytes=16384,maxRegistros=4096,maxCaracteristicas=16,gatt=false,plazoGattMs=5000,
}={}) {
  entero(maxDispositivos,2,32);entero(maxEnlaces,1,64);
  entero(maxServicios,1,32);entero(maxColaBytes,1,1024*1024);
  entero(maxBloqueBytes,1,maxColaBytes);entero(maxRegistros,maxDispositivos,65536);
  entero(maxCaracteristicas,1,32);
  entero(plazoGattMs,50,30000);
  if(typeof gatt!=="boolean")throw fallo("argumento-invalido");
  const dispositivos=new Map(),enlaces=new Set(),puertos=new WeakSet(),titulares=new WeakMap();
  const conexionesGatt=new Set();
  const emitidas=new Set(); // no reutilizar una dirección en este laboratorio
  let cerrado=false;
  function nuevaDireccion(){
    if(emitidas.size>=maxRegistros)throw fallo("limite-registros");
    for(let i=0;i<32;i++){
      const b=crypto.getRandomValues(new Uint8Array(6));
      b[0]=(b[0]&0xfc)|2; // dirección local, unicast; nunca es MAC del host
      const d=Array.from(b,x=>x.toString(16).padStart(2,"0")).join(":").toUpperCase();
      if(!emitidas.has(d)){emitidas.add(d);return d;}
    }
    throw fallo("direcciones-agotadas");
  }
  function exigir(d,permiso){
    if(cerrado||!d.activoSesion)throw fallo("sesion-cerrada");
    if(!d.radio)throw fallo("radio-apagada");
    if(!d.permisos[permiso])throw fallo("permiso-denegado");
  }
  function descripcion(d){return {direccion:d.direccion,nombre:d.nombre,virtual:true};}
  function ladoDe(d,id){
    if(typeof id!=="string"||id.length!==36)throw fallo("enlace-invalido");
    const lado=d.sockets.get(id);
    if(!lado||lado.cerrado||lado.enlace.abortado)throw fallo("enlace-invalido");
    return lado;
  }
  function borrarPendiente(lado){
    const escucha=lado.escucha;
    if(escucha) {
      escucha.pendientes=escucha.pendientes.filter(s=>s!==lado);
      lado.escucha=null;
    }
  }
  // One-shot edge per waiting socket, coalesced per private host registration.
  // Only the host may supply the callback; it never receives guest bytes.
  function despertar(lado){
    if(!lado.esperaLectura)return;
    lado.esperaLectura=false;
    const d=lado.dispositivo;
    if(!d.avisoLectura||!d.activoSesion||d.avisoEnCola||cerrado)return;
    d.avisoEnCola=true;
    queueMicrotask(()=>{
      d.avisoEnCola=false;
      if(d.activoSesion&&!cerrado)d.avisoLectura();
    });
  }
  function abortar(enlace) {
    if(enlace.abortado)return;
    enlace.abortado=true;
    for(const lado of enlace.lados){
      despertar(lado);
      borrarPendiente(lado);
      lado.cola.limpiar();
      lado.cerrado=true;
      lado.dispositivo.sockets.delete(lado.id);
    }
    enlaces.delete(enlace);
  }
  function cerrarSocket(lado) {
    if(lado.cerrado)return;
    lado.cerrado=true;
    despertar(lado);despertar(lado.par);
    lado.dispositivo.sockets.delete(lado.id);
    borrarPendiente(lado);
    lado.cola.limpiar();
    // Lo ya escrito en la cola del interlocutor se drena en orden antes de EOF.
    if(lado.par.cerrado)enlaces.delete(lado.enlace);
  }
  // El identificador GATT es una capacidad privada del cliente. El servidor sólo
  // manipula su propio registro y no necesita conocer capacidades ajenas.
  function liberarSolicitudGatt(g){
    if(!g.solicitud)return;
    g.solicitud.datos?.fill(0);
    g.solicitud.respuesta?.datos?.fill(0);
    g.solicitud=null;
  }
  function cerrarGatt(g){
    liberarSolicitudGatt(g);
    g.cliente.gattClientes.delete(g.id);
    conexionesGatt.delete(g);
  }
  function invalidarGatt(d){
    for(const g of [...conexionesGatt])if(g.cliente===d||g.servidor===d)cerrarGatt(g);
    d.publicidadGatt=false;
    for(const registro of d.serviciosGatt.values())for(const c of registro.values())c.datos.fill(0);
    d.serviciosGatt.clear();
  }
  function conexionGatt(d,id){
    if(typeof id!=="string"||id.length!==36)throw fallo("gatt-invalido");
    const g=d.gattClientes.get(id);
    if(!g||!d.vinculos.has(g.servidor)||!estaCerca(d,g.servidor))throw fallo("gatt-invalido");
    exigir(g.servidor,"connect");
    return g;
  }
  function estaCerca(a,b){return a.proximos.has(b)&&b.proximos.has(a);}
  function cerrarEntre(a,b){
    for(const l of [...enlaces])if(l.lados.some(s=>s.dispositivo===a)&&l.lados.some(s=>s.dispositivo===b))abortar(l);
    for(const g of [...conexionesGatt])if((g.cliente===a&&g.servidor===b)||(g.cliente===b&&g.servidor===a))cerrarGatt(g);
  }
  function titularesDePar(a,b){
    const da=titulares.get(a),db=titulares.get(b);
    if(!da||!db||da===db)throw fallo("dispositivo-invalido");
    if(cerrado||!da.activoSesion||!db.activoSesion)throw fallo("sesion-cerrada");
    return [da,db];
  }
  function datosGatt(datos){
    if(!(datos instanceof Uint8Array)||!(datos.buffer instanceof ArrayBuffer))throw fallo("bytes-invalidos");
    entero(datos.length,0,Math.min(512,maxBloqueBytes));
    // Copiar únicamente el rango presentado: no conservar el buffer completo.
    return new Uint8Array(datos);
  }
  function vencerSolicitudGatt(g){
    const q=g.solicitud;
    if(!q||performance.now()<q.vence)return;
    // El cliente puede consumir un fallo explícito; se libera cualquier dato
    // sensible. La capacidad de respuesta del servidor queda invalidada.
    q.datos?.fill(0);q.datos=null;
    q.respuesta?.datos?.fill(0);q.respuesta=null;
    q.vencida=true;
  }
  function caracteristicaGatt(d,m){
    const registro=d.serviciosGatt.get(servicio(m.servicio));
    const c=registro?.get(servicio(m.caracteristica));
    if(!c)throw fallo("caracteristica-inactiva");
    return c;
  }
  function invalidarRadio(d) {
    for(const l of [...enlaces])if(l.lados.some(s=>s.dispositivo===d))abortar(l);
    d.escuchas.clear();
    invalidarGatt(d);
  }
  function quitar(d){
    if(!d.activoSesion)return;
    d.activoSesion=false;
    invalidarRadio(d);
    for(const p of d.vinculos)p.vinculos.delete(d);
    d.vinculos.clear();
    for(const p of d.proximos)p.proximos.delete(d);
    d.proximos.clear();
    dispositivos.delete(d.direccion);
    d.port.removeEventListener("message",d.mensaje);
    d.port.removeEventListener("messageerror",d.error);
    d.port.removeEventListener("close",d.error);
    d.port.close();
  }
  function configurar(d,{radio,visible,permisos}={}){
    if(!d.activoSesion)throw fallo("sesion-cerrada");
    // La configuración de radio y permisos pertenece únicamente al anfitrión.
    if(typeof radio!=="boolean"||typeof visible!=="boolean"||!permisos||
       ["scan","connect","advertise"].some(p=>typeof permisos[p]!=="boolean"))
      throw fallo("configuracion-invalida");
    d.radio=radio;d.visible=visible;
    d.permisos={scan:permisos.scan,connect:permisos.connect,advertise:permisos.advertise};
    if(!radio||!permisos.connect)invalidarRadio(d);
    else if(!permisos.advertise){
      // Revocar publicidad detiene nuevos descubrimientos; no destruye un
      // enlace GATT ya autorizado, que depende de CONNECT.
      d.publicidadGatt=false;
    }
  }
  function operar(d,m) {
    if(m.op.startsWith("gatt")&&!gatt)throw fallo("operacion-invalida");
    switch(m.op){
      case "estado":
        if(!d.activoSesion)throw fallo("sesion-cerrada");
        return {...descripcion(d),radio:d.radio,permisos:{...d.permisos},...(gatt?{gatt:true}:{})};
      case "descubrir":
        exigir(d,"scan");
        return [...dispositivos.values()].filter(p=>p!==d&&estaCerca(d,p)&&p.radio&&p.visible&&p.permisos.advertise).map(descripcion);
      case "vinculados":
        exigir(d,"connect");
        return [...d.vinculos].filter(p=>p.activoSesion).map(descripcion);
      case "gattPublicar": {
        exigir(d,"connect");const uuid=servicio(m.servicio);
        if(d.serviciosGatt.has(uuid))throw fallo("servicio-ocupado");
        if(d.serviciosGatt.size>=maxServicios)throw fallo("limite-servicios");
        if(!Array.isArray(m.caracteristicas))throw fallo("argumento-invalido");
        entero(m.caracteristicas.length,1,maxCaracteristicas);
        const registro=new Map();
        // Validar todo y luego publicar; un fallo nunca expone un servicio parcial.
        for(const c of m.caracteristicas){
          if(!c||typeof c!=="object"||typeof c.lectura!=="boolean"||typeof c.escritura!=="boolean"||!(c.lectura||c.escritura))throw fallo("argumento-invalido");
          const id=servicio(c.uuid);
          if(registro.has(id))throw fallo("caracteristica-duplicada");
          registro.set(id,{lectura:c.lectura,escritura:c.escritura,datos:datosGatt(c.datos)});
        }
        d.serviciosGatt.set(uuid,registro);return {servicio:uuid};
      }
      case "gattRetirar": {
        exigir(d,"connect");const uuid=servicio(m.servicio),registro=d.serviciosGatt.get(uuid);
        if(!registro)throw fallo("servicio-inactivo");
        for(const c of registro.values())c.datos.fill(0);
        d.serviciosGatt.delete(uuid);
        // No dejar capacidades que sobrevivan a una revisión del registro.
        for(const g of [...conexionesGatt])if(g.servidor===d)cerrarGatt(g);
        if(!d.serviciosGatt.size)d.publicidadGatt=false;
        return {cerrado:true};
      }
      case "gattAnunciar":
        exigir(d,"advertise");exigir(d,"connect");
        if(typeof m.activo!=="boolean")throw fallo("argumento-invalido");
        if(m.activo&&!d.serviciosGatt.size)throw fallo("servicio-inactivo");
        d.publicidadGatt=m.activo;return {activo:d.publicidadGatt};
      case "gattDescubrir": {
        exigir(d,"scan");const filtro=m.servicio===undefined?null:servicio(m.servicio);
        return [...dispositivos.values()].filter(p=>p!==d&&estaCerca(d,p)&&p.radio&&p.visible&&p.permisos.advertise&&p.permisos.connect&&p.publicidadGatt&&(!filtro||p.serviciosGatt.has(filtro)))
          .map(p=>({...descripcion(p),servicios:[...p.serviciosGatt.keys()]}));
      }
      case "gattConectar": {
        exigir(d,"connect");const p=dispositivos.get(direccion(m.destino));
        if(!p||p===d||!estaCerca(d,p))throw fallo("destino-no-cercano");
        if(!p||p===d||!d.vinculos.has(p))throw fallo("destino-no-vinculado");
        exigir(p,"connect");
        if(!p.publicidadGatt||!p.visible||!p.permisos.advertise||!p.serviciosGatt.size)throw fallo("servicio-inactivo");
        if(enlaces.size+conexionesGatt.size>=maxEnlaces)throw fallo("limite-enlaces");
        if([...d.gattClientes.values()].some(g=>g.servidor===p))throw fallo("gatt-ocupado");
        const g={id:crypto.randomUUID(),cliente:d,servidor:p,solicitud:null};
        conexionesGatt.add(g);d.gattClientes.set(g.id,g);
        return {enlace:g.id,remoto:descripcion(p)};
      }
      case "gattServicios": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace);
        return [...g.servidor.serviciosGatt].map(([uuid,cs])=>({uuid,caracteristicas:[...cs].map(([uuid,c])=>({uuid,lectura:c.lectura,escritura:c.escritura}))}));
      }
      // Camino asíncrono destinado al posterior BluetoothGattServer. No
      // simula una respuesta Android a partir del valor guardado.
      case "gattSolicitar": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace),c=caracteristicaGatt(g.servidor,m);
        if(g.solicitud)throw fallo("gatt-pendiente");
        if(m.tipo!=="leer"&&m.tipo!=="escribir")throw fallo("argumento-invalido");
        if(m.tipo==="leer"&&!c.lectura)throw fallo("gatt-lectura-denegada");
        if(m.tipo==="escribir"&&!c.escritura)throw fallo("gatt-escritura-denegada");
        if(m.tipo==="leer"&&m.datos!==undefined)throw fallo("argumento-invalido");
        const q={clienteId:crypto.randomUUID(),servidorId:crypto.randomUUID(),tipo:m.tipo,
          servicio:servicio(m.servicio),caracteristica:servicio(m.caracteristica),
          datos:m.tipo==="escribir"?datosGatt(m.datos):null,entregada:false,
          vence:performance.now()+plazoGattMs,respuesta:null,vencida:false};
        g.solicitud=q;return {solicitud:q.clienteId};
      }
      case "gattSolicitud": {
        exigir(d,"connect");
        for(const g of conexionesGatt){
          if(g.servidor!==d)continue;
          vencerSolicitudGatt(g);const q=g.solicitud;
          if(!q||q.vencida||q.entregada||q.respuesta)continue;
          q.entregada=true;
          return {estado:"solicitud",solicitud:q.servidorId,remoto:descripcion(g.cliente),tipo:q.tipo,
            servicio:q.servicio,caracteristica:q.caracteristica,...(q.datos?{datos:new Uint8Array(q.datos)}:{})};
        }
        return {estado:"espera"};
      }
      case "gattResponder": {
        exigir(d,"connect");
        if(typeof m.solicitud!=="string"||m.solicitud.length!==36)throw fallo("gatt-solicitud-invalida");
        const g=[...conexionesGatt].find(g=>g.servidor===d&&g.solicitud?.servidorId===m.solicitud);
        if(!g)throw fallo("gatt-solicitud-invalida");
        vencerSolicitudGatt(g);const q=g.solicitud;
        if(q.vencida||!q.entregada||q.respuesta)throw fallo("gatt-solicitud-invalida");
        const estado=entero(m.estado,0,255);
        let datos=null;
        if(estado===0&&q.tipo==="leer")datos=datosGatt(m.datos);
        else if(m.datos!==undefined)throw fallo("argumento-invalido");
        q.datos?.fill(0);q.datos=null;
        q.respuesta={estadoGatt:estado,...(datos?{datos}:{})};
        q.vence=performance.now()+plazoGattMs;
        return {respondida:true};
      }
      case "gattResultado": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace),q=g.solicitud;
        if(!q||q.clienteId!==m.solicitud)throw fallo("gatt-solicitud-invalida");
        vencerSolicitudGatt(g);
        if(q.vencida){liberarSolicitudGatt(g);return {estado:"vencida"};}
        if(!q.respuesta)return {estado:"espera"};
        const {estadoGatt,datos}=q.respuesta;
        const r={estado:"respuesta",estadoGatt,...(datos?{datos:new Uint8Array(datos)}:{})};
        liberarSolicitudGatt(g);return r;
      }
      case "gattCancelar": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace);
        if(!g.solicitud||g.solicitud.clienteId!==m.solicitud)throw fallo("gatt-solicitud-invalida");
        liberarSolicitudGatt(g);return {cancelada:true};
      }
      case "gattLeer": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace),c=caracteristicaGatt(g.servidor,m);
        if(g.solicitud)throw fallo("gatt-pendiente");
        if(!c.lectura)throw fallo("gatt-lectura-denegada");
        return {datos:new Uint8Array(c.datos)};
      }
      case "gattEscribir": {
        exigir(d,"connect");const g=conexionGatt(d,m.enlace),c=caracteristicaGatt(g.servidor,m);
        if(g.solicitud)throw fallo("gatt-pendiente");
        if(!c.escritura)throw fallo("gatt-escritura-denegada");
        const datos=datosGatt(m.datos);c.datos.fill(0);c.datos=datos;
        return {escritos:datos.length};
      }
      case "gattValorPropio": {
        exigir(d,"connect");const c=caracteristicaGatt(d,m);
        // El propietario de la base puede observar lo escrito por el cliente
        // o modificar el valor, incluso cuando es de sólo lectura remota.
        if(m.datos!==undefined){const datos=datosGatt(m.datos);c.datos.fill(0);c.datos=datos;}
        return {datos:new Uint8Array(c.datos)};
      }
      case "gattCerrar":
        exigir(d,"connect");cerrarGatt(conexionGatt(d,m.enlace));return {cerrado:true};
      case "escuchar": {
        exigir(d,"connect");const uuid=servicio(m.servicio);
        if(d.escuchas.has(uuid))throw fallo("servicio-ocupado");
        if(d.escuchas.size>=maxServicios)throw fallo("limite-servicios");
        d.escuchas.set(uuid,{pendientes:[]});return {servicio:uuid};
      }
      case "dejarDeEscuchar": {
        exigir(d,"connect");const uuid=servicio(m.servicio),e=d.escuchas.get(uuid);
        if(!e)throw fallo("servicio-inactivo");
        for(const s of [...e.pendientes])abortar(s.enlace);
        d.escuchas.delete(uuid);return {cerrado:true};
      }
      case "conectar": {
        exigir(d,"connect");const p=dispositivos.get(direccion(m.destino)),uuid=servicio(m.servicio);
        if(!p||p===d||!estaCerca(d,p))throw fallo("destino-no-cercano");
        if(!p||p===d||!d.vinculos.has(p))throw fallo("destino-no-vinculado");
        exigir(p,"connect");
        const e=p.escuchas.get(uuid);if(!e)throw fallo("servicio-inactivo");
        if(enlaces.size+conexionesGatt.size>=maxEnlaces)throw fallo("limite-enlaces");
        const enlace={lados:[],abortado:false};
        function nuevo(dispositivo){
          return {id:crypto.randomUUID(),dispositivo,enlace,cola:cola(maxColaBytes),cerrado:false,escucha:null,esperaLectura:false};
        }
        const a=nuevo(d),b=nuevo(p);a.par=b;b.par=a;enlace.lados=[a,b];
        enlaces.add(enlace);d.sockets.set(a.id,a);b.escucha=e;e.pendientes.push(b);
        return {enlace:a.id,remoto:descripcion(p)};
      }
      case "aceptar": {
        exigir(d,"connect");const e=d.escuchas.get(servicio(m.servicio));
        if(!e)throw fallo("servicio-inactivo");
        const b=e.pendientes.shift();
        if(!b)return {estado:"espera"};
        b.escucha=null;d.sockets.set(b.id,b);
        return {estado:"conectado",enlace:b.id,remoto:descripcion(b.par.dispositivo)};
      }
      case "escribir": {
        exigir(d,"connect");const a=ladoDe(d,m.enlace);
        if(a.par.cerrado)throw fallo("remoto-cerrado");
        exigir(a.par.dispositivo,"connect");
        const datos=m.datos;
        if(!(datos instanceof Uint8Array)||!(datos.buffer instanceof ArrayBuffer))throw fallo("bytes-invalidos");
        entero(datos.length,0,maxBloqueBytes);
        a.par.cola.escribir(datos);
        if(datos.length)despertar(a.par);
        return {escritos:datos.length};
      }
      case "disponibles": {
        exigir(d,"connect");const a=ladoDe(d,m.enlace);
        return {disponibles:a.cola.largo};
      }
      case "leer": {
        exigir(d,"connect");const a=ladoDe(d,m.enlace);
        const maximo=entero(m.maximo,1,maxBloqueBytes);
        if(a.cola.largo){a.esperaLectura=false;return {estado:"datos",datos:a.cola.leer(maximo)};}
        if(a.par.cerrado){a.esperaLectura=false;return {estado:"fin",datos:new Uint8Array()};}
        // Same broker turn as the empty check: a following write cannot miss it.
        a.esperaLectura=!!d.avisoLectura;
        return {estado:"espera",datos:new Uint8Array()};
      }
      case "cerrar": {
        exigir(d,"connect");cerrarSocket(ladoDe(d,m.enlace));return {cerrado:true};
      }
      default:throw fallo("operacion-invalida");
    }
  }
  function registrar({port,nombre,avisoLectura=null,radio=false,visible=false,permisos={scan:false,connect:false,advertise:false}}={}){
    if(cerrado||dispositivos.size>=maxDispositivos)throw fallo("limite-dispositivos");
    if(avisoLectura!==null&&typeof avisoLectura!=="function")throw fallo("dispositivo-invalido");
    if(!port||typeof port.postMessage!=="function"||typeof port.addEventListener!=="function"||
       typeof port.removeEventListener!=="function"||typeof port.start!=="function"||typeof port.close!=="function"||
       puertos.has(port)||typeof nombre!=="string"||nombre.trim().length===0||nombre.length>80)
      throw fallo("dispositivo-invalido");
    const d={port,nombre,avisoLectura,avisoEnCola:false,direccion:nuevaDireccion(),activoSesion:true,ultimoId:0,vinculos:new Set(),proximos:new Set(),escuchas:new Map(),sockets:new Map(),serviciosGatt:new Map(),gattClientes:new Map(),publicidadGatt:false};
    configurar(d,{radio,visible,permisos});
    const titular=Object.freeze({direccion:d.direccion,configurar:c=>configurar(d,c),cerrar:()=>quitar(d)});
    titulares.set(titular,d);puertos.add(port);dispositivos.set(d.direccion,d);
    d.error=()=>quitar(d);
    d.mensaje=ev=>{
      const m=ev.data;
      // Sólo responder a paquetes bien formados, sin ejecutar claves heredadas.
      if(!m||typeof m!=="object"||Array.isArray(m)||!Number.isSafeInteger(m.id)||m.id<1||
         typeof m.op!=="string"||!Object.hasOwn(m,"op"))return;
      let respuesta;
      if(m.id<=d.ultimoId)respuesta={id:m.id,ok:false,codigo:"peticion-repetida"};
      else {
        d.ultimoId=m.id;
        try {respuesta={id:m.id,ok:true,resultado:operar(d,m)};}
        catch(e){respuesta={id:m.id,ok:false,codigo:e.codigo||"operacion-invalida"};}
      }
      try{port.postMessage(respuesta);}catch{quitar(d);}
    };
    try{
      port.addEventListener("message",d.mensaje);
      port.addEventListener("messageerror",d.error);
      port.addEventListener("close",d.error);
      port.start();
      return titular;
    }catch(e){quitar(d);throw new Error("No se pudo abrir el puerto virtual",{cause:e});}
  }
  function vincular(a,b) {
    // Acción de consentimiento del anfitrión, no una orden del invitado.
    const [da,db]=titularesDePar(a,b);
    exigir(da,"connect");exigir(db,"connect");
    da.vinculos.add(db);db.vinculos.add(da);
  }
  function establecerProximidad(a,b) {
    const [da,db]=titularesDePar(a,b);
    da.proximos.add(db);db.proximos.add(da);
  }
  function retirarProximidad(a,b) {
    const [da,db]=titularesDePar(a,b);
    da.proximos.delete(db);db.proximos.delete(da);
    cerrarEntre(da,db);
  }
  function desvincular(a,b) {
    const [da,db]=titularesDePar(a,b);
    da.vinculos.delete(db);db.vinculos.delete(da);
    cerrarEntre(da,db);
  }
  return Object.freeze({registrar,establecerProximidad,retirarProximidad,vincular,desvincular,
    estado:()=>({dispositivos:dispositivos.size,enlaces:enlaces.size,...(gatt?{enlacesGatt:conexionesGatt.size,pendientesGatt:[...conexionesGatt].filter(g=>g.solicitud!==null).length}:{})}),
    cerrar(){if(cerrado)return;cerrado=true;for(const d of [...dispositivos.values()])quitar(d);},
  });
}
