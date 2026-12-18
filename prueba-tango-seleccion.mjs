import test from "node:test";
import assert from "node:assert/strict";
import { crearSeleccionUsb } from "./tango-seleccion.mjs";

const click = { type:"click", isTrusted:true };
const cap = { seguro:true, webUsb:true, activacion:true };
const defer = () => Promise.withResolvers();
const caso = (opt = {}) => {
  const stats = { eligio:0, abrio:0, cerro:0 };
  const token = Object.freeze({});
  const sesion = { token, cerrar(){ stats.cerro++; } };
  const dispositivo = { identificador:"solo-dentro" };
  const usb = crearSeleccionUsb({
    permiso: () => opt.cap ?? cap,
    elegirDispositivo: () => { stats.eligio++; return opt.elegir?.() ?? dispositivo; },
    abrirSesion: (d, {signal}) => {
      stats.abrio++;
      assert.equal(d, dispositivo);
      return opt.abrir?.(signal, sesion) ?? sesion;
    },
  });
  return { usb, stats, token };
};

test("solo WebUSB en contexto seguro, gesto confiable y activación", async () => {
  for (const key of ["seguro", "webUsb", "activacion"]) {
    const {usb,stats} = caso({cap:{...cap,[key]:false}});
    assert.equal((await usb.seleccionar(click)).estado, key === "activacion" ? "requiere-gesto" : "no-disponible");
    assert.equal(stats.eligio,0);
  }
  const {usb,stats} = caso();
  assert.equal((await usb.seleccionar({...click,isTrusted:false})).estado,"requiere-gesto");
  assert.equal((await usb.seleccionar({...click,type:"pointerdown"})).estado,"requiere-gesto");
  assert.equal(stats.eligio,0);
});

test("solicita inmediatamente, devuelve solo un token opaco y cierra una vez", async () => {
  const {usb,stats,token} = caso();
  const pedido = usb.seleccionar(click);
  assert.equal(stats.eligio,1);
  assert.deepEqual(await pedido,{estado:"seleccionado",token});
  assert.equal((await usb.seleccionar(click)).estado,"ocupado");
  usb.cerrar(); usb.cerrar();
  assert.equal(stats.cerro,1);
  assert.equal((await usb.seleccionar(click)).estado,"seleccionado");
  usb.cerrar();
  assert.equal(stats.cerro,2);
});

test("cancelar el cuadro no reactiva la sesión ni abre dos cuadros", async () => {
  const d = defer();
  const {usb,stats} = caso({elegir:()=>d.promise});
  const pedido = usb.seleccionar(click);
  usb.cerrar();
  assert.equal((await usb.seleccionar(click)).estado,"ocupado");
  d.resolve({ id:"atrasado" });
  assert.equal((await pedido).estado,"cancelado");
  assert.equal(stats.abrio,0);
});

test("sesión autenticada tarde se cierra y no entrega token", async () => {
  const d = defer();
  let signal, sesion;
  const {usb,stats} = caso({abrir:(s,v)=>{signal=s;sesion=v;return d.promise;}});
  const pedido = usb.seleccionar(click);
  await Promise.resolve();
  usb.cerrar();
  assert.equal(signal.aborted,true);
  d.resolve(sesion);
  assert.deepEqual(await pedido,{estado:"cancelado"});
  assert.equal(stats.cerro,1);
});

test("cancelación del navegador y error no abren sesión ni filtran datos", async () => {
  for (const [name, esperado] of [["NotFoundError","cancelado"],["NetworkError","error-usb"]]) {
    const {usb,stats} = caso({elegir(){throw new DOMException("dato interno",name);}});
    assert.deepEqual(await usb.seleccionar(click),{estado:esperado});
    assert.equal(stats.abrio,0);
  }
});

test("un transporte inválido se descarta; el error no deja ocupado el selector", async () => {
  let cerradas = 0;
  const {usb} = caso({abrir:()=>({cerrar(){cerradas++; throw Error("privado");}})});
  assert.deepEqual(await usb.seleccionar(click),{estado:"error-usb"});
  assert.deepEqual(await usb.seleccionar(click),{estado:"error-usb"});
  assert.equal(cerradas,2);
});
