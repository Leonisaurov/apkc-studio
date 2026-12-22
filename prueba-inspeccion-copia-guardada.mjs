import test from "node:test";
import assert from "node:assert/strict";
import {inspeccionarCopiaGuardada,leerCopiaVerificada} from "./migracion-proyectos.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {inicialMapaFixture} from "./mapa-rutas-fixture.mjs";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",enc=s=>new TextEncoder().encode(s);
const identidad=crearIdentidadProyecto({id:pid,package:"com.ejemplo.fixture",nombre:"Fixture"});
test("canonical inspection produces expected digest for the same fixed snapshot",async()=>{
 const mapa=inicialMapaFixture(pid,[["AndroidManifest.xml",enc("<manifest/>")],["res/raw/c.txt",enc("x")]]);
 const cap=await capturarLecturaMapaFixture({leer:async()=>mapa},identidad);
 const info=await inspeccionarCopiaGuardada({fs:cap.fs,identidad});
 assert.match(info.huella,/^[a-f0-9]{64}$/);assert.equal(info.ficheros,2);assert.equal(info.directorios,2);
 const rows=await leerCopiaVerificada({fs:cap.fs,identidad,huella:info.huella});
 assert.deepEqual(rows.find(([r])=>r==="res/raw/c.txt")[1],enc("x"));
 await assert.rejects(leerCopiaVerificada({fs:cap.fs,identidad,huella:"0".repeat(64)}),/cambió/);
});
test("inspection rejects missing canonical root and missing manifest",async()=>{
 const fs={refrescar:async()=>({tipo:"refrescado"}),arbol:()=>({nodos:[]}),leer:async()=>({bytes:null})};
 await assert.rejects(inspeccionarCopiaGuardada({fs,identidad}),/falta/);
 await assert.rejects(inspeccionarCopiaGuardada({fs,identidad:{...identidad,root:"/proyecto"}}),/root|Raíz/);
});
