// Agrupa transportes de dispositivos sin mezclar sus sesiones de APK.
// El gestor no conoce Bluetooth, USB ni red: cada entorno es un adaptador
// privado con registrar() y cerrar(). Los transportes futuros deben conservar
// esta frontera y añadir sus permisos y consentimiento de forma independiente.
export function crearEntornosMultidispositivo(dispositivos, {compartido=false, crearEntorno}={}) {
  if (!Array.isArray(dispositivos) || dispositivos.length < 1 || dispositivos.length > 32 ||
      dispositivos.some(id => typeof id !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(id)) ||
      new Set(dispositivos).size !== dispositivos.length || typeof compartido !== "boolean" ||
      typeof crearEntorno !== "function") throw new TypeError("configuración de entornos inválida");
  const ids = [...dispositivos], entornos = new Map();
  let cerrado = false;
  function obtener(id) {
    if (cerrado) throw new Error("gestor de entornos cerrado");
    if (!ids.includes(id)) throw new Error("dispositivo desconocido");
    const clave = compartido ? "compartido" : id;
    if (!entornos.has(clave)) {
      const miembros = compartido ? [...ids] : [id];
      const entorno = crearEntorno({id: clave, dispositivos: miembros, compartido});
      if (!entorno || typeof entorno.registrar !== "function" || typeof entorno.cerrar !== "function")
        throw new TypeError("el transporte no implementa registrar() y cerrar()");
      entornos.set(clave, entorno);
    }
    return entornos.get(clave);
  }
  function cerrar() {
    if (cerrado) return;
    cerrado = true;
    let primerError = null;
    for (const entorno of entornos.values()) {
      try { entorno.cerrar(); } catch (error) { primerError ??= error; }
    }
    if (primerError) throw primerError;
  }
  function agregar(id) {
    if (cerrado || typeof id !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(id) || ids.includes(id) || ids.length >= 32)
      throw new Error("dispositivo duplicado o gestor cerrado");
    ids.push(id);
  }
  function retirar(id) {
    const index=ids.indexOf(id);
    if(cerrado||index<0)throw new Error("dispositivo desconocido o gestor cerrado");
    ids.splice(index,1);
    if(!compartido) {
      const entorno=entornos.get(id);
      if(entorno){entornos.delete(id);entorno.cerrar();}
    }
  }
  return Object.freeze({compartido, obtener, agregar, retirar, cerrar});
}
