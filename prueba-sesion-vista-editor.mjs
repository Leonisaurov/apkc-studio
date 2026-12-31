import test from "node:test";
import assert from "node:assert/strict";
import {crearSesionVistaEditor,restaurarCampoEditor} from "./sesion-vista-editor.mjs";

const ruta=i=>"/proyectos/fixture/f"+i+".java";
const ids=Array.from({length:40},(_,i)=>ruta(i));
const almacenamiento=()=>{const m=new Map();return {m,getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};};
const punto={inicio:3,fin:12,direccion:"backward",arriba:40,izquierda:17,contenido:"no se guarda"};
const clave="apkc-studio:vista-editor:v1:A";
test("acota las posiciones por archivo y guarda solo coordenadas",()=>{
  const a=almacenamiento(), m=crearSesionVistaEditor("A",ids,a);
  for(const r of ids)m.recordar(r,punto);
  m.persistir();
  assert.equal(JSON.parse(a.m.get(clave)).archivos.length,24);
  assert.ok(!a.m.get(clave).includes("no se guarda"));
  const n=crearSesionVistaEditor("A",ids,a);
  assert.equal(n.ultima,ids.at(-1));
  assert.deepEqual(n.posicion(ids.at(-1)),{inicio:3,fin:12,direccion:"backward",arriba:40,izquierda:17});
  assert.equal(n.posicion(ids[0]).fin,0);
  assert.equal(crearSesionVistaEditor("B",ids,a).ultima,null);
  assert.equal(crearSesionVistaEditor("A",ids,almacenamiento()).ultima,null);
});
test("omite formatos inválidos y rutas ausentes, sin depender del acceso a storage",()=>{
  const a=almacenamiento();
  for(const raw of ["{", "x".repeat(32769), JSON.stringify({version:1,ultima:ruta(0),archivos:[[ruta(0),{...punto,inicio:-1}]]})]){
    a.m.set(clave,raw);
    assert.equal(crearSesionVistaEditor("A",ids,a).ultima,null);
  }
  const m=crearSesionVistaEditor("A",ids,a);
  m.recordar(ruta(0),punto);m.persistir();
  assert.equal(crearSesionVistaEditor("A",[ruta(1)],a).ultima,null);
  const bloqueado={getItem(){throw Error("storage");},setItem(){throw Error("quota");}};
  const n=crearSesionVistaEditor("A",ids,bloqueado);
  n.recordar(ruta(1),punto);n.persistir();assert.equal(n.ultima,ruta(1));
});
test("una revisión más corta recorta la selección antes de restaurar desplazamiento",()=>{
  const campo={value:"abcde",setSelectionRange(...a){this.args=a;}};
  restaurarCampoEditor(campo,punto);
  assert.deepEqual(campo.args,[3,5,"backward"]);
  assert.equal(campo.scrollTop,40);
  assert.equal(campo.scrollLeft,17);
});

test("v2 conserva orden, activa y cierre total; los registros v1 siguen legibles",()=>{
  const a=almacenamiento(), m=crearSesionVistaEditor("A",ids,a);
  m.recordar(ruta(1),punto);m.persistir();
  assert.equal(crearSesionVistaEditor("A",ids,a).abiertas,null);
  m.recordarAbiertas([ruta(3),ruta(2),ruta(3),ruta(1),"otra raíz"],ruta(2));
  m.persistir();
  let n=crearSesionVistaEditor("A",ids,a);
  assert.deepEqual(n.abiertas,[ruta(3),ruta(2),ruta(1)]);
  assert.equal(n.ultima,ruta(2));
  n=crearSesionVistaEditor("A",ids.filter(r=>r!==ruta(2)),a);
  assert.deepEqual(n.abiertas,[ruta(3),ruta(1)]);
  assert.equal(n.ultima,ruta(3));
  m.recordarAbiertas(ids,ids.at(-1));m.persistir();
  n=crearSesionVistaEditor("A",ids,a);
  assert.equal(n.abiertas.length,24);
  assert.equal(n.ultima,ids.at(-1));
  assert.equal(n.abiertas.at(-1),n.ultima);
  m.recordarAbiertas([],null);m.persistir();
  n=crearSesionVistaEditor("A",ids,a);
  assert.deepEqual(n.abiertas,[]);
  assert.equal(n.ultima,null);
});

test("v3 restaura división exclusivamente con rutas válidas y activa coherente",()=>{
  const a=almacenamiento(), m=crearSesionVistaEditor("A",ids,a);
  m.recordarAbiertas([ruta(0),ruta(1)],ruta(1));
  m.recordarDivision({principal:ruta(0),secundario:ruta(1),activo:"secundario",texto:"NO"});
  m.persistir();
  assert.equal(JSON.parse(a.m.get(clave)).version,3);
  assert.ok(!a.m.get(clave).includes("NO"));
  const n=crearSesionVistaEditor("A",ids,a);
  assert.deepEqual(n.division,{principal:ruta(0),secundario:ruta(1),activo:"secundario"});
  assert.equal(crearSesionVistaEditor("A",[ruta(1)],a).division,null);
  assert.equal(crearSesionVistaEditor("B",ids,a).division,null);
  n.recordarDivision(null);n.persistir();
  assert.equal(crearSesionVistaEditor("A",ids,a).division,null);
});

test("replacing the classic project clears only its view metadata",()=>{
  const persisted=new Map();
  const store={getItem:k=>persisted.get(k),setItem:(k,v)=>persisted.set(k,v),removeItem:k=>persisted.delete(k)};
  const session=crearSesionVistaEditor("clasico",[ruta(1)],store);
  session.recordar(ruta(1),punto); session.persistir();
  assert.equal(session.posicion(ruta(1)).direccion,"backward");
  session.limpiar();
  assert.equal(session.posicion(ruta(1)).inicio,0);
  assert.equal(crearSesionVistaEditor("clasico",[ruta(1)],store).posicion(ruta(1)).inicio,0);
});
