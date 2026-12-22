// Proveedor de producto explícito: el registro OPFS actual sigue siendo
// autoridad. No interpreta parámetros de URL para seleccionar un backend.
import {capturarFuentesGuardadas,crearLockDependenciasCopia,activarDependenciasCopia,actualizarLockDependenciasCopia} from "./proyecto-editable-opfs.mjs";
export const proveedorDependenciasCopia=Object.freeze({
  escritura:true,catalogo:true,
  capturar:capturarFuentesGuardadas,
  crearLock:crearLockDependenciasCopia,
  actualizarLock:actualizarLockDependenciasCopia,
  activar:activarDependenciasCopia,
});
