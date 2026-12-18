import assert from "node:assert/strict";
import { createPrivateKey, webcrypto } from "node:crypto";
import test from "node:test";
import { credencialesTangoTemporales } from "./tango-credenciales.mjs";

async function claves(store) {
  const lista = [];
  for await (const clave of store.iterateKeys()) lista.push(clave);
  return lista;
}
test("PKCS8 RSA compatible, una clave por sesión y sin reutilizar entre sesiones", async () => {
  const a = credencialesTangoTemporales({ subtle: webcrypto.subtle });
  const b = credencialesTangoTemporales({ subtle: webcrypto.subtle });
  try {
    assert.deepEqual(await claves(a.store), []);
    const [x, y, z] = await Promise.all([a.store.generateKey(), a.store.generateKey(), b.store.generateKey()]);
    assert.strictEqual(x, y);
    assert.notDeepEqual(x.buffer, z.buffer);
    assert.deepEqual(await claves(a.store), [x]);
    const importada = createPrivateKey({ key: Buffer.from(x.buffer), format: "der", type: "pkcs8" });
    assert.equal(importada.asymmetricKeyDetails.modulusLength, 2048);
    a.cerrar();
    assert.ok(x.buffer.every(v => v === 0));
    assert.deepEqual(await claves(a.store), []);
    await assert.rejects(a.store.generateKey(), /cerró/);
    assert.deepEqual(await claves(b.store), [z]);
  } finally { a.cerrar(); b.cerrar(); }
});
test("cerrar mientras Web Crypto exporta no resucita la clave", async () => {
  let exportar, inicio;
  const espera = new Promise(r => { inicio = r; });
  const bytes = Uint8Array.of(1, 2, 3);
  const a = credencialesTangoTemporales({ subtle: {
    async generateKey() { return { privateKey: {} }; },
    exportKey() { inicio(); return new Promise(r => { exportar = r; }); },
  } });
  const resultado = a.store.generateKey();
  await espera;
  a.cerrar();
  exportar(bytes.buffer);
  await assert.rejects(resultado, /cerró/);
  assert.deepEqual(await claves(a.store), []);
  assert.ok(bytes.every(v => v === 0));
});
