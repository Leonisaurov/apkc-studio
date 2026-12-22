// Defensive consent regression with inert doubles only. No real URL is
// contacted, no WebSocket/client/TLS transport is created by this harness.
import test from "node:test";
import assert from "node:assert/strict";
import {crearPanelWisp,crearEleccion,resolverPorWisp,prepararCAS,CONTRATO_NUCLEO,CLAVE_ELECCION,CLAVE_ELECCION_GENERAL} from "./wisp.js";
import {sha256Hex} from "./planes-dependencias.js";
const datos=new TextEncoder().encode("fixture sintético; sin ejecución");
const ruta="/deps/com/example/prueba/1.0/prueba.jar",coordenada="com.example:prueba:1.0";
const sha=await sha256Hex(datos);
const cas=await prepararCAS({nombre:"ca-fixture.pem",bytes:new TextEncoder().encode("-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n")});
const diferido=()=>{let resolver,rechazar;const promesa=new Promise((a,b)=>{resolver=a;rechazar=b;});return {promesa,resolver,rechazar};};
const respuesta=()=>({ruta,sha256:sha,bytes:datos.slice()});
function fixture(relay){
  const nodos=new Map(),estado=new Map();
  const nodo=extra=>Object.assign({textContent:"",value:"",hidden:false,disabled:false,open:false,children:[],
    classList:{toggle(){},remove(){},add(){}},addEventListener(){},appendChild(){}},extra);
  for(const id of ["wisp-estado","wisp-url","wisp-desactivar","wisp-activar","wisp-selector"])nodos.set(id,nodo({}));
  nodos.get("wisp-url").value=relay;
  const cuenta={autorizaciones:0,revocaciones:0,obtener:0,cas:0,escribir:0,fetchLocal:0};
  let permitirRevocar=async()=>{},obtener=async()=>respuesta(),cargarCAs=async()=>({ok:true});
  const global={
    apkcWispDecision:{
      autorizar(){cuenta.autorizaciones++;return String(cuenta.autorizaciones);},
      async revocar(peticion){cuenta.revocaciones++;return permitirRevocar(peticion);},
    },
    apkcWisp:{version:CONTRATO_NUCLEO,async obtener(){cuenta.obtener++;return obtener();}},
    async apkcWispCargarCAs(){cuenta.cas++;return cargarCAs();},
  };
  const almacen={getItem:k=>estado.get(k)??null,setItem:(k,v)=>estado.set(k,v),removeItem:k=>estado.delete(k)};
  const panel=crearPanelWisp({global,almacen,documento:{getElementById:id=>nodos.get(id)??null},
    fetchImpl:async()=>{cuenta.fetchLocal++;throw Error("fixture sin red");}});
  const hospedador={escribir:async()=>{cuenta.escribir++;return {tipo:"escrito"};}};
  const consultar=(extra={})=>resolverPorWisp({relay,coordenada,cas,global,wisp:panel,hospedador,...extra});
  const activar=()=>{panel.decidir(true);assert.equal(panel.relayActual(),relay);};
  return {panel,nodos,estado,cuenta,global,consultar,activar,permitirRevocar:f=>{permitirRevocar=f;},
    obtener:f=>{obtener=f;},cargarCAs:f=>{cargarCAs=f;}};
}
test("failed or pending revoke closes local gate immediately, exposes retry, remembers neither level",async()=>{
  const f=fixture("wss://desktop-fixture.invalid/relay/");
  f.activar();
  await f.consultar();assert.equal(f.cuenta.obtener,1);assert.equal(f.cuenta.escribir,1);
  const espera=diferido();f.permitirRevocar(()=>espera.promesa);
  f.estado.set(CLAVE_ELECCION,"activo");f.estado.set(CLAVE_ELECCION_GENERAL,"activo");
  const rev=f.panel.desactivar();
  assert.equal(f.estado.has(CLAVE_ELECCION),false);assert.equal(f.estado.has(CLAVE_ELECCION_GENERAL),false);
  assert.equal(f.panel.activo(),false);
  assert.match(f.nodos.get("wisp-estado").textContent,/Revocando/);
  assert.equal(f.nodos.get("wisp-desactivar").disabled,true);
  await assert.rejects(f.consultar(),/Revocada/);
  assert.equal(f.cuenta.obtener,1);assert.equal(f.cuenta.escribir,1);
  espera.rechazar(Error("fixture revoke no confirmado"));
  await assert.rejects(rev,/no se pudo revocar/);
  assert.match(f.nodos.get("wisp-estado").textContent,/no se pudo revocar/);
  assert.equal(f.nodos.get("wisp-desactivar").hidden,false);
  assert.equal(f.nodos.get("wisp-desactivar").disabled,false);
  // Explicit re-enable cannot use permission while previous revocation is
  // unconfirmed; no new authorization or resolver operation is permitted.
  f.panel.decidir(true);
  assert.throws(()=>f.panel.relayActual(),/Revocada/);
  await assert.rejects(f.consultar(),/Revocada/);
  assert.equal(f.cuenta.autorizaciones,1);assert.equal(f.cuenta.obtener,1);
  f.permitirRevocar(async()=>{});await f.panel.desactivar();
  assert.match(f.nodos.get("wisp-estado").textContent,/módulo desactivado/);
  assert.equal(f.cuenta.revocaciones,2);
  assert.equal(f.panel.activo(),false);
});
test("authorization generation stays retired even after fresh consent; no late result write",async()=>{
  const f=fixture("wss://respuesta-fixture.invalid/relay/");
  f.activar();
  const iniciado=diferido(),espera=diferido();
  f.obtener(()=>{iniciado.resolver();return espera.promesa;});
  const vieja=f.consultar();vieja.catch(()=>{});
  await iniciado.promesa;
  await f.panel.desactivar();
  // New consent produces a fresh generation. It must not resurrect the
  // previous operation even if the previous mock response is syntactically valid.
  f.activar();f.obtener(async()=>respuesta());
  espera.resolver(respuesta());await assert.rejects(vieja,/Revocada/);
  assert.equal(f.cuenta.escribir,0);
  await f.consultar();assert.equal(f.cuenta.escribir,1);
  await f.panel.desactivar();
});
test("revocation while CA validation or project write waits prevents subsequent side effect",async()=>{
  const a=fixture("wss://ca-fixture.invalid/relay/");a.activar();
  const caIniciada=diferido(),ca=diferido();
  a.cargarCAs(()=>{caIniciada.resolver();return ca.promesa;});
  const pendiente=a.consultar();pendiente.catch(()=>{});
  await caIniciada.promesa;await a.panel.desactivar();ca.resolver({ok:true});
  await assert.rejects(pendiente,/Revocada/);
  assert.equal(a.cuenta.obtener,0);assert.equal(a.cuenta.escribir,0);
  const b=fixture("wss://cola-fixture.invalid/relay/");b.activar();
  const enCola=diferido(),liberar=diferido();
  const escritura=b.consultar({conBloqueo:async fn=>{enCola.resolver();await liberar.promesa;return fn();}});
  escritura.catch(()=>{});
  await enCola.promesa;await b.panel.desactivar();liberar.resolver();
  await assert.rejects(escritura,/Revocada/);
  assert.equal(b.cuenta.obtener,1);assert.equal(b.cuenta.escribir,0);
});
test("retry revokes only unconfirmed generations; duplicate stop does not reopen or duplicate",async()=>{
  const primero="wss://primero-fixture.invalid/relay/",segundo="wss://segundo-fixture.invalid/relay/";
  const f=fixture(primero);f.activar();
  f.nodos.get("wisp-url").value=segundo;assert.equal(f.panel.relayActual(),segundo);
  const llamadas=[],espera=diferido();let falla=true;
  f.permitirRevocar(async p=>{
    llamadas.push(p.relay);
    if(p.relay===segundo&&falla){await espera.promesa;throw Error("fixture pendiente");}
  });
  const a=f.panel.desactivar(),b=f.panel.desactivar();
  a.catch(()=>{});b.catch(()=>{});
  espera.resolver();await assert.rejects(a,/no se pudo revocar/);await assert.rejects(b,/no se pudo revocar/);
  assert.deepEqual(llamadas,[primero,segundo]);
  falla=false;await f.panel.desactivar();
  assert.deepEqual(llamadas,[primero,segundo,segundo]);
  assert.equal(f.cuenta.obtener,0);assert.equal(f.cuenta.escribir,0);
});
test("missing decision bridge after consent is not falsely reported as confirmed revocation",async()=>{
  const f=fixture("wss://puente-fixture.invalid/relay/");f.activar();
  const puente=f.global.apkcWispDecision;
  delete f.global.apkcWispDecision;
  await assert.rejects(f.panel.desactivar(),/Puente del núcleo no disponible/);
  assert.match(f.nodos.get("wisp-estado").textContent,/no se pudo revocar/);
  assert.equal(f.nodos.get("wisp-desactivar").hidden,false);
  await assert.rejects(f.consultar(),/Revocada/);
  f.global.apkcWispDecision=puente;
  await f.panel.desactivar();
  assert.equal(f.cuenta.revocaciones,1);
  assert.match(f.nodos.get("wisp-estado").textContent,/módulo desactivado/);
  assert.equal(f.cuenta.obtener,0);assert.equal(f.cuenta.escribir,0);
});
test("default choice is inactive; stored Maven choice does not authorize general",()=>{
  const nueva=crearEleccion({almacen:{getItem:()=>null}});
  assert.equal(nueva.activo(),false);assert.equal(nueva.activoGeneral(),false);
  const recordada=crearEleccion({almacen:{getItem:k=>k===CLAVE_ELECCION?"activo":null}});
  assert.equal(recordada.activo(),true);assert.equal(recordada.activoGeneral(),false);
});
