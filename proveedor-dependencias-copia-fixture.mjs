// Sólo el servidor de pruebas puede sustituir el módulo de producto por
// este lector. No se distribuye ni abre por parámetro de URL.
import {abrirRegistroNuevosV2Fixture} from "./registro-proyectos-v2-fixture.mjs";
import {crearSelectorProveedorProyecto} from "./selector-proveedor-proyecto.mjs";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {inspeccionarCopiaGuardada} from "./migracion-proyectos.mjs";
const prohibido=()=>{throw Error("El proveedor versionado sólo admite lectura de dependencias.");};
export const proveedorDependenciasCopia=Object.freeze({
  escritura:false,catalogo:false,
  async capturar(id,signal){
    signal?.throwIfAborted();
    const registro=abrirRegistroNuevosV2Fixture({version:1,certificarAlcance:a=>a.version===1&&a.espacio==="apkc-registro-nuevos-v2-fixture-v1"});
    const seleccionar=crearSelectorProveedorProyecto({
      leerLegacy:async()=>null,abrirLegacy:prohibido,
      leerVersionado:p=>registro.consultar(p),
      abrirVersionado:r=>registro.seleccionar(r.identidad.id,r.versionLector),
      permitirVersionado:"laboratorio",
    });
    const {identidad,host}=await seleccionar(id);
    const cap=await capturarLecturaMapaFixture(host,identidad);
    const {huella}=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
    const entradas=await cap.fuentesVerificadas(huella);
    signal?.throwIfAborted();
    if(!await cap.sigueVigente())throw Error("La revisión de dependencias cambió.");
    return Object.freeze({identidad,revision:cap.revision,entradas,sigueVigente:cap.sigueVigente});
  },
  crearLock:prohibido,actualizarLock:prohibido,activar:prohibido,
});
