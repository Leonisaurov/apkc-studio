import test from "node:test";
import assert from "node:assert/strict";
import {vigenciaSeleccionFixture} from "./recuperacion-seleccion-fixture.mjs";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",identidad={id,root:"/proyectos/"+id,package:"com.ejemplo.fixture",build:{compileSdk:34},creadoEn:"2026-12-22",nombre:"Original"};
const seleccion={id,revision:2,identidad};
const fila={identidad,revision:2,estado:"listo",proveedor:"v2",papelera:false};
test("lifecycle identity, stale and unavailable are independent states",()=>{
 assert.equal(vigenciaSeleccionFixture(fila,seleccion),"vigente");
 assert.equal(vigenciaSeleccionFixture({...fila,papelera:true,revision:3},seleccion),"papelera");
 assert.equal(vigenciaSeleccionFixture({...fila,revision:4},seleccion),"obsoleta");
 assert.equal(vigenciaSeleccionFixture(null,seleccion),"ausente");
 for(const invalida of [{...fila,revision:null},{...fila,revision:1},{...fila,papelera:null},{...fila,proveedor:"opfs"},
  {...fila,identidad:{...identidad,package:"com.otro"}},{...fila,identidad:{...identidad,nombre:"Corrupto"}}])
    assert.equal(vigenciaSeleccionFixture(invalida,seleccion),"no-verificable");
});
