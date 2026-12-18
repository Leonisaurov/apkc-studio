// Implementa AdbCredentialStore del Tango fijado sin almacenar claves en el origen.
// Una instancia por sesión USB. Solo el adaptador puede recibir su API.
export function credencialesTangoTemporales({ subtle = globalThis.crypto?.subtle } = {}) {
  if (!subtle) throw new Error("Web Crypto no está disponible.");
  let cerrada = false, clave, pendiente;
  const activa = () => {
    if (cerrada) throw new Error("La credencial USB ya se cerró.");
  };
  async function crear() {
    const algoritmo = {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: Uint8Array.of(1, 0, 1),
      hash: "SHA-1", // Parámetros del protocolo ADB de Android; no se usan para firmar APKs.
    };
    const { privateKey } = await subtle.generateKey(algoritmo, true, ["sign", "verify"]);
    activa();
    const buffer = new Uint8Array(await subtle.exportKey("pkcs8", privateKey));
    if (cerrada) {
      buffer.fill(0);
      activa();
    }
    clave = Object.freeze({ buffer, name: "APKC Studio USB (temporal)" });
    return clave;
  }
  const store = Object.freeze({
    async generateKey() {
      activa();
      if (!clave) {
        pendiente ??= crear().finally(() => { pendiente = undefined; });
        await pendiente;
      }
      activa();
      return clave;
    },
    async *iterateKeys() {
      if (!cerrada && clave) yield clave;
    },
  });
  return Object.freeze({
    store,
    cerrar() {
      cerrada = true;
      clave?.buffer.fill(0);
      clave = undefined;
    },
  });
}
