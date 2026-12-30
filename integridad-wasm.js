// Comprobación del contenedor WASM y de la identidad publicada en wasm-manifest.json.
// El worker y la prueba de falsación llaman el mismo predicado; no sustituye WebAssembly.validate.
export async function evaluarIntegridadWasm(bytes, manifest, huella) {
  if (!bytes || bytes.length < 1024 || bytes[0] !== 0 || bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    return { ok: false, motivo: "cabecera", bytes: bytes && bytes.length };
  }
  if (manifest && manifest.bytes && bytes.length !== manifest.bytes) {
    return { ok: false, motivo: "tamaño", bytes: bytes.length, esperado: manifest.bytes };
  }
  if (manifest && manifest.sha256) {
    const sha256 = await huella(bytes);
    if (sha256 && sha256 !== manifest.sha256) {
      return { ok: false, motivo: "sha256", sha256, esperado: manifest.sha256 };
    }
    return { ok: true, sha256, verificadoPorHash: !!sha256 };
  }
  return { ok: true, verificadoPorHash: false };
}
