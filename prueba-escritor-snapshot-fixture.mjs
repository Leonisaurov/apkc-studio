import test from "node:test";
import assert from "node:assert/strict";
import {abrirEscritorSnapshotFixture,VERSION_ESCRITOR_FIXTURE} from "./escritor-snapshot-fixture.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
test("version and explicit certificate before database open",async()=>{
 let opens=0;const indexedDB={open(){opens++;throw Error("unexpected open");}};
 assert.throws(()=>abrirEscritorSnapshotFixture(pid,{version:1,indexedDB}),/Versión/);
 assert.throws(()=>abrirEscritorSnapshotFixture("invalid",{version:VERSION_ESCRITOR_FIXTURE,indexedDB}),/Versión/);
 const writer=abrirEscritorSnapshotFixture(pid,{version:2,indexedDB});
 await assert.rejects(writer.leer(),/no certificado/);
 await assert.rejects(writer.listarOperaciones(),/no certificado/);
 await assert.rejects(writer.confirmar("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),/no certificado/);
 assert.equal(opens,0);
});
test("inventory and edit input bounds before database open",async()=>{
 let opens=0;const writer=abrirEscritorSnapshotFixture(pid,{version:2,certificarAlcance:()=>true,indexedDB:{open(){opens++;throw Error("unexpected open");}}});
 await assert.rejects(writer.instalar([]),/cota/);
 await assert.rejects(writer.instalar([["test",new Uint8Array(1024*1024+1)]]),/cota/);
 await assert.rejects(writer.instalar([["test","string"]]),/cota/);
 await assert.rejects(writer.prepararEdicion({documento:"invalid",datos:new Uint8Array()}),/Edición/);
 await assert.rejects(writer.recuperar("invalid"),/Operación/);
 assert.equal(opens,0);
});
