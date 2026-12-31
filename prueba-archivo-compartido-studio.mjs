import assert from 'node:assert/strict';
import {crearPuenteArchivoStudio} from './archivo-compartido-studio.mjs';

let worker = {}, sesion = 'preview-1', activo = true, cola, baja;
let montajes=0, limpiezas=0, acciones, actual=null;
const lecturas=[];
const documento = Object.assign(new EventTarget(), {
  body: { append(){}, dataset:{vista:'vista'} }, hidden:false, defaultView:new EventTarget(),
  createElement(){ return Object.assign(new EventTarget(), {remove(){}}); },
});
const modelo = (id='a'.repeat(32)) => ({paquete:'org.prueba',
  ejecucion: id ? {archivoCompartido:{id, nombre:'nota.txt', tipo:'text/plain', bytes:3, sha256:'f'.repeat(64)}} : {}});
const respuesta = (sello='12345678-1234-1234-1234-123456789abc') => ({codigo:0,selloArchivo:sello});

const puente = crearPuenteArchivoStudio({documento, sesion:()=>sesion, activo:()=>activo,
  hospedador:{
    identidadWorker:()=>worker,
    observarBajaWorker(fn){ baja=fn; return ()=>{ baja=undefined }; },
    ejecutar:async()=>respuesta(),
    ejecutarParaArchivoCompartido:async()=>cola ? cola : {respuesta:respuesta(),worker},
    pedirArchivoCompartido:async(w,m)=>{ lecturas.push({w,m}); return 'ok'; },
  },
  montarPanel(raiz,cfg){ montajes++; acciones=cfg;
    return {
      ofrecer(f){ if (f.id===actual?.id) return false; actual=f; return true; },
      limpiar(){ limpiezas++; actual=null; },
      desmontar(){ actual=null; },
    };
  },
  materializar:(f,{pedir})=>pedir({tipo:'share-leer',idArchivo:f.id}),
  retirar:(f,{pedir})=>pedir({tipo:'share-retirar',idArchivo:f.id}),
});

const ejecutar = () => puente.ejecutar(['preview','--sesion',sesion,'apk']);
// La prueba simula la ficha sellada por el Worker, no datos del invitado.
function presentar(m, r) {
  if (m?.ejecucion?.archivoCompartido && !r.ofertaArchivo)
    r.ofertaArchivo={...m.ejecucion.archivoCompartido,sesion,selloArchivo:r.selloArchivo};
  return puente.actualizar(m,r);
}
const clasico = await puente.ejecutar(['preview','app.apk']);
assert.equal(presentar(modelo(),clasico),false);
assert.equal(presentar(modelo(),respuesta()),false,'sin autoría del Worker no abre el panel');
assert.equal(montajes,0);
let noAutorizada = await ejecutar();
noAutorizada.ofertaArchivo = {...modelo().ejecucion.archivoCompartido,nombre:'otro.txt',
  sesion,selloArchivo:noAutorizada.selloArchivo};
assert.equal(presentar(modelo(),noAutorizada),false,'la consola no puede reemplazar metadatos sellados');
assert.equal(montajes,0);

let r = await ejecutar();
assert.equal(presentar(modelo(),r),true);
assert.equal(montajes,1);
assert.equal(lecturas.length,0,'una oferta no lee ni retira bytes');
const primera = actual;
assert.equal(actual.sesion,sesion);
assert.equal(presentar(modelo(),r),false,'resultado consumido');
r = await ejecutar(); assert.equal(presentar(modelo(),r),false,'repetir instantánea no remonta');
assert.equal(actual,primera);
assert.equal(await acciones.materializar(primera,{}),'ok');
assert.equal(lecturas.at(-1).w,worker);

r = await ejecutar();
assert.equal(presentar(modelo(null),r),false);
assert.equal(actual,null,'la instantánea Android sin oferta retira la vista');
await assert.rejects(acciones.materializar(primera,{}),/ya no está disponible/);
assert.equal(lecturas.length,1);

let resolver;
cola = new Promise(a => resolver=a);
const enVuelo = ejecutar();
sesion='preview-2';
puente.limpiar();
resolver({respuesta:respuesta(),worker});
assert.equal(presentar(modelo('b'.repeat(32)),await enVuelo),false);
cola=null;
r=await ejecutar();
worker={};
assert.equal(presentar(modelo('c'.repeat(32)),r),false,'otro Worker no hereda una oferta');
r=await ejecutar(); assert.equal(presentar(modelo('d'.repeat(32)),r),true);
const segunda = actual;
baja(); assert.equal(actual,null);
await assert.rejects(acciones.materializar(segunda,{}),/ya no está disponible/);

r=await ejecutar(); assert.equal(presentar(modelo('e'.repeat(32)),r),true);
await acciones.retirar(actual);
assert.deepEqual(lecturas.at(-1).m,{tipo:'share-retirar',idArchivo:'e'.repeat(32)});
assert.equal(montajes,1,'Pantalla y Editor usan una sola interfaz anfitriona');

r=await ejecutar(); assert.equal(presentar(modelo('7'.repeat(32)),r),true);
documento.hidden=true;
documento.dispatchEvent(new Event('visibilitychange'));
assert.equal(actual,null);
assert.equal(lecturas.at(-1).m.tipo,'share-retirar','ocultar revoca en el Worker exacto');
documento.hidden=false;
r=await ejecutar();
assert.equal(presentar(modelo('7'.repeat(32)),r),false,'no reaparece aunque llegue una foto obsoleta');
let entregarTardia;
cola=new Promise(a=>entregarTardia=a);
const tardia=ejecutar();
documento.visibilityState='hidden'; // aun si document.hidden estuviera desfasado
documento.dispatchEvent(new Event('visibilitychange'));
const t=respuesta(), tardeModelo=modelo('5'.repeat(32)), idTardio=tardeModelo.ejecucion.archivoCompartido.id;
t.ofertaArchivo={...tardeModelo.ejecucion.archivoCompartido,sesion,selloArchivo:t.selloArchivo};
entregarTardia({respuesta:t,worker});
assert.equal(presentar(tardeModelo,await tardia),false,'la oferta que llegó oculta nunca se presenta');
assert.deepEqual(lecturas.at(-1).m,{tipo:'share-retirar',idArchivo:idTardio});
cola=null;
documento.visibilityState='visible';
r=await ejecutar();
assert.equal(presentar(tardeModelo,r),false,'tampoco reaparece al recuperar el foco');
r=await ejecutar(); assert.equal(presentar(modelo('9'.repeat(32)),r),true);
documento.body.dataset.vista='crear';
documento.dispatchEvent(new CustomEvent('apkc:vista',{detail:{vista:'crear'}}));
assert.equal(actual,null);
documento.body.dataset.vista='vista';
r=await ejecutar(); assert.equal(presentar(modelo('8'.repeat(32)),r),true);
documento.defaultView.dispatchEvent(new Event('pagehide'));
assert.equal(actual,null);
r=await ejecutar(); activo=false;
assert.equal(presentar(modelo('6'.repeat(32)),r),false);
puente.desmontar(); assert.equal(baja,undefined);
assert.ok(limpiezas>=5);
console.log('STUDIO_ARCHIVO_COMPARTIDO_SCOPED_PANEL_OK');
