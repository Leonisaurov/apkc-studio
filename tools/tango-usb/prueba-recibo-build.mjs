import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crearRecibosBuildUsb } from "./recibo-build.mjs";
const sha = bytes => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
function fixture({ leerPaquete } = {}) {
  let cortes = 0;
  const ruta = "/proyecto/build/app.apk";
  const ids = new WeakMap();
  const recibos = crearRecibosBuildUsb({
    coincideArtefacto: (a,s) => ids.get(a) === s,
    verificarArtefactoBuild: (_s,a,bytes) => sha(bytes) === a.sha256,
    leerPaquete: leerPaquete ?? (() => "app.fixture.recibo"),
    invalidarConsentimiento: () => cortes++,
  });
  function build() {
    const bytes = Buffer.from("exact apk bytes");
    const solicitud = {};
    const artefacto = { ruta, bytes:bytes.length, sha256:sha(bytes) };
    ids.set(artefacto,solicitud);
    const ejecucion = {estado:()=>({terminal:true,cancelado:false,codigo:0,fase:"completado",artefacto})};
    return {solicitud,ejecucion,publicacion:{ok:true,artefacto},captura:{ruta,bytes}};
  }
  return {recibos,build,cortes:()=>cortes};
}
test("sella bytes inmutables y verifica paquete, huella y contenido, no la ruta mutable", async()=>{
  const {recibos,build,cortes}=fixture();
  const b=build();
  const datos=await recibos.registrar(recibos.iniciar(),b);
  b.captura.bytes.fill(0);
  assert.equal(await datos.apk.text(),"exact apk bytes");
  assert.equal(await recibos.verificar({...datos,apk:datos.apk.slice()}),true);
  assert.equal(await recibos.verificar({...datos,apk:new Blob([b.captura.bytes])}),false);
  assert.equal(await recibos.verificar({...datos,paquete:"app.otra"}),false);
  recibos.iniciar();
  assert.equal(cortes(),2);
  assert.equal(await recibos.verificar(datos),false);
});
test("rechaza recibos forjados, cancelados, discrepancias y reuso de ticket", async()=>{
  const {recibos,build}=fixture();
  const b=build();
  for(const dato of [
    {...b,publicacion:{...b.publicacion,ok:false}},
    {...b,publicacion:{ok:true,artefacto:{...b.publicacion.artefacto}}},
    {...b,ejecucion:{estado:()=>({...b.ejecucion.estado(),cancelado:true})}},
    {...b,captura:{...b.captura,bytes:Buffer.from("other apk bytes")}},
  ]) {
    const ticket=recibos.iniciar();
    assert.equal(await recibos.registrar(ticket,dato),null);
    assert.equal(await recibos.registrar(ticket,b),null);
  }
});
test("resultados tardíos no reactivan el recibo de una compilación anterior",async()=>{
  const d=Promise.withResolvers();
  const {recibos,build}=fixture({leerPaquete:()=>d.promise});
  const viejo=recibos.registrar(recibos.iniciar(),build());
  await new Promise(resolve=>setImmediate(resolve));
  recibos.iniciar();
  d.resolve("app.fixture.recibo");
  assert.equal(await viejo,null);
});
