import test from "node:test";
import assert from "node:assert/strict";
globalThis.self = {}; // Solo se registra un handler de Worker al importar.
globalThis.postMessage = () => {};
const { crearInstanciadorWasm } = await import("./hospedador.js");
delete globalThis.self;
delete globalThis.postMessage;

const binarioVacio = () => Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0).buffer;

test("Go recibe instancias Wasm nuevas, pero comparten una compilación por binario", async () => {
  const compilaciones = [], instancias = [];
  const crear = crearInstanciadorWasm({
    async compile(bytes) {
      const modulo = await WebAssembly.compile(bytes);
      compilaciones.push({bytes, modulo});
      return modulo;
    },
    async instantiate(modulo, imports) {
      const instance = await WebAssembly.instantiate(modulo, imports);
      instancias.push({modulo, imports, instance});
      return instance;
    },
  });
  const bytes = binarioVacio();
  const importA = {gojs: {panico() {}}};
  const importB = {gojs: {salida() {}}};
  const [a, b] = await Promise.all([crear(bytes, importA), crear(bytes, importB)]);
  assert.ok(a instanceof WebAssembly.Instance);
  assert.notEqual(a, b);
  assert.deepEqual(instancias.map(i => i.imports), [importA, importB]);
  assert.equal(compilaciones.length, 1);
  assert.ok(instancias.every(i => i.modulo === compilaciones[0].modulo));
  await crear(binarioVacio(), importA);
  assert.equal(compilaciones.length, 2, "cambiar de binario invalida el módulo anterior");
});

test("un error al compilar no impide reintentar esos bytes", async () => {
  let intentos = 0;
  const crear = crearInstanciadorWasm({
    async compile(bytes) {
      if (++intentos === 1) throw new Error("compilación transitoria");
      return WebAssembly.compile(bytes);
    },
    instantiate: WebAssembly.instantiate,
  });
  const bytes = binarioVacio();
  const errores = await Promise.allSettled([crear(bytes, {}), crear(bytes, {})]);
  assert.ok(errores.every(r => r.status === "rejected" && /transitoria/.test(r.reason.message)));
  assert.equal(intentos, 1, "las dos llamadas compartieron la compilación fallida");
  assert.ok(await crear(bytes, {}) instanceof WebAssembly.Instance);
  assert.ok(await crear(bytes, {}) instanceof WebAssembly.Instance);
  assert.equal(intentos, 2, "el reintento válido se reutiliza");
});
