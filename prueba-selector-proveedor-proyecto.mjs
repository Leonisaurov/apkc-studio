import test from "node:test";
import assert from "node:assert/strict";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {crearSelectorProveedorProyecto,evaluarCapacidadesEditor,CAPACIDADES_EDITOR_REQUERIDAS} from "./selector-proveedor-proyecto.mjs";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const identidad=crearIdentidadProyecto({id,nombre:"Prueba",package:"com.ejemplo.prueba"},{ahora:"2026-01-01T00:00:00.000Z"});
const legacy={identidad,estado:"listo",proveedor:"opfs",versionLector:1},v2={...legacy,proveedor:"v2",versionLector:2};
function crear(l=null,v=null,op={}){
  const llamadas=[];
  const seleccionar=crearSelectorProveedorProyecto({
    leerLegacy:async()=>l,leerVersionado:async()=>v,
    abrirLegacy:async r=>{llamadas.push("opfs");return r;},
    abrirVersionado:async r=>{llamadas.push("v2");return r;},...op,
  });return {seleccionar,llamadas};
}
test("legacy exacto únicamente y UUID estricto",async()=>{
 const x=crear(legacy);assert.deepEqual(await x.seleccionar(id),legacy);
 assert.deepEqual(x.llamadas,["opfs"]);await assert.rejects(x.seleccionar(id+"?proveedor=v2"),/UUID/);
});
test("ausente, pendiente, registro doble y desconocido rechazan sin abrir",async()=>{
 for(const [l,v,patron] of [
  [null,null,/no registrado/],[null,{...v2,estado:"pendiente"},/pendiente/],
  [legacy,v2,/dos proveedores/],[legacy,{...v2,estado:"pendiente"},/dos proveedores/],
  [legacy,{...v2,versionLector:17},/desconocida/],[legacy,undefined,/desconocida/],
  [legacy,{...v2,identidad:{...identidad,root:"/proyectos/ajeno"}},/incorrecta/],
 ]){
  // undefined must come from a malformed reader, not default argument.
  const x=crear(l,v,v===undefined?{leerVersionado:async()=>undefined}:{});
  await assert.rejects(x.seleccionar(id),patron);assert.deepEqual(x.llamadas,[]);
 }
});
test("error de cualquiera de los registros no se traduce en ausencia",async()=>{
 const x=crear(legacy,null,{leerVersionado:async()=>{throw Error("lectura falló");}});
 await assert.rejects(x.seleccionar(id),/lectura falló/);assert.deepEqual(x.llamadas,[]);
});
test("v2 listo no habilita producto sin capacidades exactas",async()=>{
 for(const permiso of [false,true,"producto"]){
   const x=crear(null,v2,{permitirVersionado:permiso,capacidadesVersionado:{documentos:true}});
   await assert.rejects(x.seleccionar(id),/no habilitado/);assert.deepEqual(x.llamadas,[]);
 }
 const x=crear(null,v2,{permitirVersionado:"laboratorio"});assert.deepEqual(await x.seleccionar(id),v2);
 assert.deepEqual(x.llamadas,["v2"]);
 const capacidades=Object.fromEntries(CAPACIDADES_EDITOR_REQUERIDAS.map(k=>[k,true]));
 assert.equal(evaluarCapacidadesEditor(capacidades).listo,true);
 capacidades.release=1;assert.deepEqual(evaluarCapacidadesEditor(capacidades).faltan,["release"]);
});
test("registro y proveedor abierto deben coincidir; error no cae a legacy",async()=>{
 const x=crear(null,v2,{permitirVersionado:"laboratorio",abrirVersionado:async()=>legacy});
 await assert.rejects(x.seleccionar(id),/no coincide/);
 const y=crear(null,v2,{permitirVersionado:"laboratorio",abrirVersionado:async()=>({...v2,identidad:{...identidad,nombre:"otro"}})});
 await assert.rejects(y.seleccionar(id),/no coincide/);
});
