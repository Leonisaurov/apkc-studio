import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crearControlInstalacionUsb } from "./control.mjs";
const click = () => ({type:"click",isTrusted:true});
const build = (text="verified bytes") => ({
  apk: new Blob([text]), paquete: "app.fixture.tango",
  sha256: createHash("sha256").update(text).digest("hex"),
});
function fixture({verificar=()=>true, commit, read}={}) {
  let perdida;
  const log = [];
  const c = crearControlInstalacionUsb({
    conexion:{
      async seleccionar(){perdida=Promise.withResolvers();return {estado:"seleccionado",token:{}};},
      estadoSesion(){return {etiqueta:"Android fixture",perdida:perdida.promise};},
      cerrar(){log.push("cerrar");},
      async abrirInstalacion(_token,opts){
        log.push(["abrir",opts.paquete,opts.reemplazar]);
        return {
          async cargar(blob){log.push(await blob.text());await read?.();},
          async confirmar(){log.push("commit"); await commit?.();return {estado:"instalado",paquete:opts.paquete};},
          async abandonar(){log.push("abandonar");},
        };
      },
    }, verificar, activacion:()=>true,
  });
  return {c,log,desconectar:()=>perdida.resolve()};
}
test("elegir no instala: exige segundo gesto, envía exactamente el Blob confirmado y una vez",async()=>{
  const {c,log}=fixture();
  const e=click();
  const { perdida, ...seleccion } = await c.seleccionar(e);
  assert.deepEqual(seleccion,{estado:"seleccionado",dispositivo:"Android fixture"});
  assert.equal(typeof perdida.then, "function");
  const p=await c.preparar(build());
  assert.equal((await c.confirmar(e,p)).estado,"requiere-gesto");
  assert.equal((await c.confirmar({type:"click",isTrusted:false},p)).estado,"requiere-gesto");
  assert.deepEqual(log,[]);
  assert.equal((await c.confirmar(click(),p)).estado,"instalado");
  assert.equal((await c.confirmar(click(),p)).estado,"sin-confirmacion");
  assert.deepEqual(log,[["abrir","app.fixture.tango",false],"verified bytes","commit","cerrar"]);
});
test("una sustitución de APK invalida la confirmación anterior, incluso si falla verificación",async()=>{
  const {c,log}=fixture({verificar:({sha256})=>sha256===build().sha256});
  await c.seleccionar(click());
  const p=await c.preparar(build());
  await assert.rejects(c.preparar(build("rejected")));
  assert.equal((await c.confirmar(click(),p)).estado,"sin-confirmacion");
  assert.deepEqual(log,[]);
});
test("un token viejo de sesión no autoriza instalación aunque el nombre USB coincida",async()=>{
  const {c,log,desconectar}=fixture();
  await c.seleccionar(click());
  const p=await c.preparar(build());
  desconectar();await Promise.resolve();
  await c.seleccionar(click());
  assert.equal((await c.confirmar(click(),p)).estado,"sin-confirmacion");
  assert.deepEqual(log,["cerrar"]);
});
test("si se pierde USB vía commit no declara éxito ni vuelve a intentar",async()=>{
  const d=Promise.withResolvers();
  const {c,log,desconectar}=fixture({commit:()=>d.promise});
  await c.seleccionar(click());
  const p=await c.preparar(build());
  const instalacion=c.confirmar(click(),p);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(log.at(-1),"commit");
  desconectar();await Promise.resolve();d.resolve();
  assert.equal((await instalacion).estado,"no-confirmado");
  assert.equal(log.filter(x=>x==="commit").length,1);
});
