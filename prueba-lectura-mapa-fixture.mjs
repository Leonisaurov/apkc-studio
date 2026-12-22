import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {capturarLecturaMapaFixture} from "./lectura-mapa-fixture.mjs";
import {inicialMapaFixture,cambiarMapaFixture} from "./mapa-rutas-fixture.mjs";
import {crearIdentidadProyecto} from "./almacen-proyectos.mjs";
import {leerZip,zipDelArbol} from "./proyecto.js";
const pid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",enc=s=>new TextEncoder().encode(s);
const identidad=crearIdentidadProyecto({id:pid,package:"com.ejemplo.mapa",nombre:"Fixture"},{ahora:()=>new Date("2026-01-01")});
const manifiesto=enc("<manifest package=\"com.ejemplo.mapa\"/>"), contenido=enc("mismo"), binario=new Uint8Array([0,128,255]);
const initial=()=>inicialMapaFixture(pid,[["AndroidManifest.xml",manifiesto],["res/raw/a.txt",contenido],["res/raw/b.bin",binario]]);
const rename={tipo:"renombrar",origen:"res/raw/a.txt",destino:"res/raw/c.txt"};
// Oráculo independiente sólo en pruebas con entradas conocidas, no código de producción.
const sha=x=>createHash("sha256").update(x).digest("hex");
function huella(nombre,datos=contenido){
 const rows=[["AndroidManifest.xml",manifiesto],["res",null],["res/raw",null],["res/raw/"+nombre,datos],["res/raw/b.bin",binario]].sort(([a],[b])=>a<b?-1:a>b?1:0);
 return sha(rows.map(([r,b])=>b===null?"d\t"+r+"\t0\t":"f\t"+r+"\t"+b.length+"\t"+sha(b)).join("\n"));
}
test("capture pinned, canonical verified sources and real ZIP, stale after rename and rollback",async()=>{
 let mapa=initial();const host={leer:async()=>mapa};
 const old=await capturarLecturaMapaFixture(host,identidad);
 await old.fs.refrescar(old.raiz);
 assert(old.fs.arbol().nodos.some(n=>n.ruta.endsWith("/a.txt")));
 assert.equal(await old.sigueVigente(),true);
 mapa=cambiarMapaFixture(mapa,0,rename);
 assert.equal(await old.sigueVigente(),false);
 const sources=await old.fuentesVerificadas(huella("a.txt"));
 assert.deepEqual(sources.find(([p])=>p==="res/raw/a.txt")[1],contenido);
 const newer=await capturarLecturaMapaFixture(host,identidad);
 await assert.rejects(newer.fuentesVerificadas(huella("a.txt")),/cambió/);
 const verified=await newer.fuentesVerificadas(huella("c.txt"));
 assert(!verified.some(([p])=>p===rename.origen));
 const zip=zipDelArbol(verified),again=zipDelArbol(await newer.fuentesVerificadas(huella("c.txt")));
 assert.equal(sha(zip),sha(again));
 const rows=await leerZip(zip);
 assert.equal(sha(rows.find(f=>f.ruta===rename.destino).datos),sha(contenido));
 assert.deepEqual(rows.find(f=>f.ruta==="res/raw/b.bin").datos,binario);
 mapa=cambiarMapaFixture(mapa,1,{tipo:"revertir"});
 assert.equal(await old.sigueVigente(),false,"ABA revision");
});
test("defensive copied buffers, wrong root/UUID/traversal, stale on same-size content without revision",async()=>{
 let mapa=initial();const host={leer:async()=>mapa};
 const snap=await capturarLecturaMapaFixture(host,identidad);
 await assert.rejects(snap.fs.leer(snap.raiz+"/AndroidManifest.xml"),/Refresca/);
 await assert.rejects(snap.fs.refrescar("/proyectos/otro"),/incorrecta/);
 await snap.fs.refrescar(snap.raiz);
 await assert.rejects(snap.fs.leer(snap.raiz+"/../otro"),/fuera/);
 await assert.rejects(snap.fs.leer("/proyecto/AndroidManifest.xml"),/fuera/);
 const tree=snap.fs.arbol();tree.nodos[0].ruta="/mal";
 assert.equal(snap.fs.arbol().nodos[0].ruta,snap.raiz);
 const x=await snap.fs.leer(snap.raiz+"/res/raw/a.txt");new Uint8Array(x.bytes)[0]=0;
 assert.deepEqual(new Uint8Array((await snap.fs.leer(snap.raiz+"/res/raw/a.txt")).bytes),contenido);
 assert.equal((await snap.fs.leer(snap.raiz+"/res/raw/absence")).bytes,null);
 const wrong=inicialMapaFixture("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",[["AndroidManifest.xml",manifiesto]]);
 await assert.rejects(capturarLecturaMapaFixture({leer:async()=>wrong},identidad),/otro UUID/);
 mapa.filas.find(f=>f.ruta===rename.origen).datos[0]=88;
 assert.equal(await snap.sigueVigente(),false);
 assert.deepEqual((await snap.fuentesVerificadas(huella("a.txt"))).find(([p])=>p===rename.origen)[1],contenido);
});
