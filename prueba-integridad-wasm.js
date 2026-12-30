import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { evaluarIntegridadWasm } from "./integridad-wasm.js";

const huella = async (bytes) => {
  const digest = await webcrypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
};

// Módulo WASM válido de 1024 bytes: cabecera, versión y una sección custom opaca.
const wasm = new Uint8Array(1024);
wasm.set([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, 0xf5, 7, 1, 0x78]);
assert.equal(WebAssembly.validate(wasm), true, "fixture positivo debe ser un módulo wasm válido");
const manifest = { bytes: wasm.length, sha256: await huella(wasm) };

const positivo = await evaluarIntegridadWasm(wasm, manifest, huella);
assert.deepEqual(positivo, { ok: true, sha256: manifest.sha256, verificadoPorHash: true });
console.log("ok positivo: módulo válido, tamaño y SHA del manifiesto coinciden");

const badMagic = wasm.slice();
badMagic[0] = 1;
const controlCabecera = await evaluarIntegridadWasm(badMagic, { bytes: badMagic.length,
  sha256: await huella(badMagic) }, huella);
assert.equal(controlCabecera.ok, false);
assert.equal(controlCabecera.motivo, "cabecera");
console.log("ok negativo independiente: cabecera alterada rechazada aunque su SHA coincida con manifiesto");

const badPayload = wasm.slice();
badPayload[100] ^= 1;
const controlHash = await evaluarIntegridadWasm(badPayload, manifest, huella);
assert.equal(controlHash.ok, false);
assert.equal(controlHash.motivo, "sha256");
console.log("ok negativo independiente: payload alterado con misma cabecera/tamaño rechazado por SHA");

const controlTamaño = await evaluarIntegridadWasm(wasm, { bytes: wasm.length + 1,
  sha256: manifest.sha256 }, huella);
assert.equal(controlTamaño.ok, false);
assert.equal(controlTamaño.motivo, "tamaño");
console.log("ok negativo: tamaño declarado distinto rechazado");

console.log("prueba-integridad-wasm: todo en orden");
