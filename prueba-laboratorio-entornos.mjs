import assert from "node:assert/strict";
import test from "node:test";
import {crearEntornosMultidispositivo} from "./laboratorio-entornos.mjs";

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

test("rechaza alias de dispositivo y adaptadores incompletos", () => {
  assert.throws(()=>crearEntornosMultidispositivo(["a","a"],{crearEntorno:fabrica([])}),/inválida/);
  const gestor=crearEntornosMultidispositivo(["a"],{crearEntorno:()=>({cerrar(){}})});
  assert.throws(()=>gestor.obtener("a"),/registrar/);
  assert.throws(()=>gestor.obtener("otro"),/desconocido/);
  gestor.cerrar();
});
