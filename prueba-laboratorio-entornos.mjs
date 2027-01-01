import assert from "node:assert/strict";
import test from "node:test";
import {crearEntornosMultidispositivo,crearControlInstancias} from "./laboratorio-entornos.mjs";

function fabrica(registros) {
  return config => {
    const entorno = {config, cerrado: false, registrar() {}, cerrar() {this.cerrado=true;}};
    registros.push(entorno); return entorno;
  };
}

test("cada dispositivo obtiene un entorno aislado por defecto", () => {
  const registros=[], gestor=crearEntornosMultidispositivo(["a","b"],{crearEntorno:fabrica(registros)});
  const a=gestor.obtener("a"), b=gestor.obtener("b");
  assert.notEqual(a,b);
  assert.deepEqual(registros.map(x=>x.config.dispositivos),[["a"],["b"]]);
  gestor.cerrar();gestor.cerrar();
  assert.deepEqual(registros.map(x=>x.cerrado),[true,true]);
  assert.throws(()=>gestor.obtener("a"),/cerrado/);
});

test("el entorno compartido es una opción explícita y se cierra una vez", () => {
  const registros=[], gestor=crearEntornosMultidispositivo(["a","b"],{compartido:true,crearEntorno:fabrica(registros)});
  assert.equal(gestor.obtener("a"),gestor.obtener("b"));
  assert.equal(registros.length,1);
  assert.equal(registros[0].config.compartido,true);
  assert.deepEqual(registros[0].config.dispositivos,["a","b"]);
  gestor.cerrar();assert.equal(registros[0].cerrado,true);
});

test("admite alta incremental para instancias privadas o un grupo compartido", () => {
  const priv=[], gestor=crearEntornosMultidispositivo(["a"],{crearEntorno:fabrica(priv)});
  gestor.agregar("b");
  assert.notEqual(gestor.obtener("a"),gestor.obtener("b"));
  assert.throws(()=>gestor.agregar("b"),/duplicado/);
  gestor.cerrar();
  const comunes=[], compartido=crearEntornosMultidispositivo(["a"],{compartido:true,crearEntorno:fabrica(comunes)});
  compartido.agregar("b");
  assert.equal(compartido.obtener("a"),compartido.obtener("b"));
  compartido.cerrar();
});

test("retirar cierra inmediatamente solo el entorno privado que pertenece al dispositivo", () => {
  const priv=[], gestor=crearEntornosMultidispositivo(["a","b"],{crearEntorno:fabrica(priv)});
  gestor.obtener("a");gestor.obtener("b");gestor.retirar("a");
  assert.equal(priv[0].cerrado,true);assert.equal(priv[1].cerrado,false);
  assert.throws(()=>gestor.obtener("a"),/desconocido/);
  gestor.cerrar();
  const common=[], compartido=crearEntornosMultidispositivo(["a","b"],{compartido:true,crearEntorno:fabrica(common)});
  const radio=compartido.obtener("a");compartido.retirar("a");
  assert.equal(compartido.obtener("b"),radio);assert.equal(common[0].cerrado,false);
  compartido.cerrar();assert.equal(common[0].cerrado,true);
});

test("serializa altas, reserva el cuarto cupo y congela el modo hasta commit o cancel", () => {
  const c=crearControlInstancias(4), first=c.reservar("a",true);
  assert.equal(c.ocupado(),true);assert.equal(c.cantidad(),1);assert.equal(c.modo(),true);
  assert.throws(()=>c.reservar("b",false),/alta en curso/);
  first.confirmar();c.reservar("b",true).confirmar();c.reservar("c",true).confirmar();
  const fourth=c.reservar("d",true);
  assert.equal(c.cantidad(),4);fourth.confirmar();assert.throws(()=>c.reservar("e",true),/límite/);
  assert.equal(c.cantidad(),4);assert.equal(c.modo(),true);
  c.retirar("a");assert.throws(()=>c.reservar("e",false),/modo compartido/);
  c.retirar("b");c.retirar("c");c.retirar("d");assert.equal(c.modo(),null);
});

test("cancelar un alta fallida libera su cupo y permite elegir otro modo", () => {
  const c=crearControlInstancias(2), pending=c.reservar("broken",true);
  pending.cancelar();
  assert.equal(c.ocupado(),false);assert.equal(c.cantidad(),0);assert.equal(c.modo(),null);
  const next=c.reservar("next",false);next.confirmar();
  assert.equal(c.modo(),false);assert.equal(c.activos(),1);
});

test("retirar un dispositivo durante otro alta conserva la reserva pendiente", () => {
  const c=crearControlInstancias(2), active=c.reservar("old",true);active.confirmar();
  const pending=c.reservar("new",true);
  assert.equal(c.retirar("old"),true);assert.equal(c.ocupado(),true);assert.equal(c.modo(),true);
  pending.confirmar();assert.equal(c.cantidad(),1);assert.equal(c.activos(),1);
  c.retirar("new");assert.equal(c.modo(),null);
});

test("rechaza alias de dispositivo y adaptadores incompletos", () => {
  assert.throws(()=>crearEntornosMultidispositivo(["a","a"],{crearEntorno:fabrica([])}),/inválida/);
  const gestor=crearEntornosMultidispositivo(["a"],{crearEntorno:()=>({cerrar(){}})});
  assert.throws(()=>gestor.obtener("a"),/registrar/);
  assert.throws(()=>gestor.obtener("otro"),/desconocido/);
  gestor.cerrar();
});
