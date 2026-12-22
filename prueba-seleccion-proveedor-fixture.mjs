import test from "node:test";
import assert from "node:assert/strict";
import {abrirSeleccionProveedorFixture} from "./seleccion-proveedor-fixture.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
test("default denies selector and presence before database or capture",async()=>{
 let opens=0,requests=0;
 const d={open(){opens++;throw Error("unexpected database");}};
 const locks={request(){requests++;throw Error("unexpected lock");}};
 assert.throws(()=>abrirSeleccionProveedorFixture(pid,{version:0,indexedDB:d,locks}),/Contrato/);
 const s=abrirSeleccionProveedorFixture(pid,{version:1,indexedDB:d,locks});
 await assert.rejects(s.estado(),/no certificado/);
 await assert.rejects(s.seleccionar(0),/desconocido/);
 await assert.rejects(s.preparar(),/certificar/);
 await assert.rejects(s.confirmar(),/certificar/);
 assert.equal(opens,0);assert.equal(requests,0);
});
