import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { adaptadorInstalacionTango } from "./tango-adaptador.mjs";
import { instalacionUsb } from "./tango-instalacion.mjs";

const paquete = "mx.apkc.contador";
const bytes = Uint8Array.of(80, 75, 3, 4, 9);
const datos = { apk: new Blob([bytes]), paquete, sha256: createHash("sha256").update(bytes).digest("hex") };
const opcion = { paquete, reemplazar: false };
function banco({ cargar, confirmar, abandonar } = {}) {
  const llamadas = [], pm = Object.freeze({});
  const adaptador = adaptadorInstalacionTango({
    PackageManagerInstallSession: { async create(instancia, args) {
      assert.strictEqual(instancia, pm);
      llamadas.push(["crear", args]);
      return {
        async addSplitStream(nombre, n, stream) {
          assert.deepEqual(new Uint8Array(await new Response(stream).arrayBuffer()), bytes);
          llamadas.push(["datos", nombre, n]);
          await cargar?.();
        },
        async commit() { llamadas.push(["commit"]); await confirmar?.(); },
        async abandon() { llamadas.push(["abandonar"]); await abandonar?.(); },
      };
    } },
  });
  const vinculo = adaptador.vincular({ packageManager: pm, cerrarTransporte: () => llamadas.push(["cerrar"]) });
  const usb = instalacionUsb({ abrir: adaptador.abrir, verificar: async () => true });
  const generacion = usb.elegir(vinculo.token, "Contador simulado");
  const permiso = async () => usb.autorizar(await usb.preparar(datos));
  return { adaptador, vinculo, usb, permiso, generacion, llamadas };
}

test("fachada y Tango tipado envían exactamente el Blob confirmado, sin reemplazo", async () => {
  const b = banco();
  const p = await b.permiso();
  assert.deepEqual(b.llamadas, []);
  assert.deepEqual(await b.usb.instalar(p), { estado: "instalado" });
  assert.deepEqual(b.llamadas, [
    ["crear", { packageName: paquete, skipExisting: true }], ["datos", "base.apk", 5], ["commit"], ["cerrar"],
  ]);
  await assert.rejects(b.adaptador.abrir(b.vinculo.token, opcion), /no autorizada/);
  b.vinculo.cerrar();
  assert.equal(b.llamadas.filter(([nombre]) => nombre === "cerrar").length, 1);
});
test("no se puede reemplazar ni usar un token fabricado", async () => {
  const b = banco();
  await assert.rejects(b.adaptador.abrir({}, opcion), /no autorizada/);
  await assert.rejects(b.adaptador.abrir(b.vinculo.token, { ...opcion, reemplazar: true }), /no autorizada/);
  await assert.rejects(b.adaptador.abrir(b.vinculo.token, { ...opcion, paquete: "../no" }), /no autorizada/);
  assert.deepEqual(b.llamadas, []);
});
test("un fallo de carga antes del commit abandona y cierra el transporte", async () => {
  const b = banco({ cargar: async () => { throw Error("fallo de datos"); } });
  assert.deepEqual(await b.usb.instalar(await b.permiso()), { estado: "error-preparacion" });
  assert.deepEqual(b.llamadas.map(([nombre]) => nombre), ["crear","datos","abandonar","cerrar"]);
});
test("desconectar durante commit pendiente no confirma, abandona ni reintenta", async () => {
  let inicio;
  const entrada = new Promise(resolve => { inicio = resolve; });
  const b = banco({ confirmar: () => new Promise(() => { inicio(); }) });
  const permiso = await b.permiso(), resultado = b.usb.instalar(permiso);
  await entrada;
  assert.ok(b.usb.revocar(b.generacion));
  assert.deepEqual(await resultado, { estado: "no-confirmado" });
  assert.deepEqual(await b.usb.instalar(permiso), { estado: "sin-confirmacion" });
  assert.deepEqual(b.llamadas.map(([nombre]) => nombre), ["crear","datos","commit","cerrar"]);
});
test("cerrar la conexión inerte durante carga evita el commit aunque la carga termine después", async () => {
  let iniciar, resolver;
  const entrada = new Promise(r => { iniciar = r; });
  const b = banco({ cargar: () => new Promise(r => { resolver = r; iniciar(); }) });
  const progreso = b.usb.instalar(await b.permiso());
  await entrada;
  b.vinculo.cerrar();
  assert.deepEqual(await progreso, { estado: "error-preparacion" });
  resolver();
  assert.deepEqual(b.llamadas.map(([nombre]) => nombre), ["crear","datos","cerrar"]);
});
