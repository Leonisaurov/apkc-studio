// Run: node benchmark-editor-node.mjs /path/to/verified-google34.jar
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {performance} from "node:perf_hooks";
import os from "node:os";
import {createHash} from "node:crypto";
const crearHash=bytes=>createHash("sha256").update(bytes).digest("hex");
import {crearDataset,PERFILES_BENCH,PROYECTO_BENCH,CONSULTA_BENCH,AUSENTE_BENCH,cuantiles} from "./benchmark-editor-fixture.mjs";
import {buscarTextoGuardado,coincidenciaSigueVisible} from "../busqueda-texto-copia.mjs";
import {crearIndiceTextoCopia} from "../indice-texto-copia.mjs";
import {indexarEsquemaCodigo} from "../esquema-codigo-copia.mjs";
import {crearAutocompletadoCopia} from "../autocompletado-copia.mjs";
import {crearSeleccionSdk,CATALOGO_SDK} from "../catalogo-sdk.mjs";
import {crearAlmacenDocumentos} from "../documentos-proyecto.mjs";
import {crearDivisionEditorCopia} from "../division-editor-copia.mjs";
const rutaJar=process.argv[2];if(!rutaJar)throw Error("Se requiere JAR API34 local; no se descarga.");
const jar=await readFile(rutaJar), ficha=CATALOGO_SDK.porId("google-34");
assert.equal(jar.length,ficha.bytes);assert.equal(crearHash(jar),ficha.sha256);
const seleccion=crearSeleccionSdk({proyectoId:PROYECTO_BENCH,descriptorId:ficha.id,compileSdk:34,minSdk:21,targetSdk:34});
const raiz="/proyectos/"+PROYECTO_BENCH;
const resultado={version:1,plataforma:process.platform,arch:process.arch,node:process.version,cpu:os.cpus()[0]?.model,
  sdk:{id:ficha.id,revision:ficha.revision,bytes:jar.length,sha256:ficha.sha256},reloj:"performance.now monotónico; nearest-rank",
  alcance:"Node puro: bytes ya residentes; excluye lectura OPFS, render, preparación de fixtures y descarga.",perfiles:{}};
async function medir(fn,n=30,calentar=5) {
  for(let i=0;i<calentar;i++)await fn(i);
  const m=[];for(let i=0;i<n;i++){const t=performance.now();await fn(i);m.push(performance.now()-t);}
  return cuantiles(m);
}
for(const nombre of Object.keys(PERFILES_BENCH)){
  const d=crearDataset(nombre), leer=r=>({bytes:d.bytes.get(r)}), idx=crearIndiceTextoCopia(raiz);
  const unico=await buscarTextoGuardado(d.entradas,CONSULTA_BENCH,leer,undefined,idx);
  const ausencia=await buscarTextoGuardado(d.entradas,AUSENTE_BENCH,leer,undefined,idx);
  assert.equal(ausencia.resultados.length,0);assert.equal(unico.limite,ausencia.limite);
  assert.equal(unico.resultados.length,unico.limite?0:1);
  if(unico.resultados.length)assert.ok(coincidenciaSigueVisible(d.archivos[unico.resultados[0].rel].replace(/^\uFEFF/,"").replaceAll("\r\n","\n"),unico.resultados[0]));
  const medirBusqueda=async(i,q)=>{const r=await buscarTextoGuardado(d.entradas,q,leer,undefined,i);assert.equal(r.resultados.length,q===AUSENTE_BENCH?0:unico.resultados.length);assert.equal(r.limite,unico.limite);};
  const m={...d.estadisticas,sha256Fixture:crearHash(JSON.stringify(d.archivos)),busquedaCota:unico.limite,coincidencias:unico.resultados.length,
    busquedaFria:await medir(()=>medirBusqueda(crearIndiceTextoCopia(raiz),AUSENTE_BENCH),20,3),
    busquedaCaliente:await medir(()=>medirBusqueda(idx,AUSENTE_BENCH),30,5),
    busquedaUnica:await medir(()=>medirBusqueda(idx,CONSULTA_BENCH),30,5),
    indice:idx.estadisticas()};
  const java=d.entradas.find(x=>x.rel.endsWith(".java")), xml=d.entradas.find(x=>x.rel.startsWith("res/layout"));
  for(const [k,e] of [["Java",java],["XML",xml]]){
    const s=d.archivos[e.rel].replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
    const inicial=indexarEsquemaCodigo(s,e.ruta);assert.ok(inicial.simbolos.length);
    m["esquema"+k]={utf16:s.length,simbolos:inicial.simbolos.length,truncado:inicial.truncado,
      tiempos:await medir(()=>{const r=indexarEsquemaCodigo(s,e.ruta);assert.equal(r.simbolos.length,inicial.simbolos.length);assert.equal(r.truncado,inicial.truncado);})};
  }
  const store=crearAlmacenDocumentos({proyectoId:PROYECTO_BENCH,leerRemoto:()=>null,escribir:()=>{throw Error("No se escribe");},programar:()=>Symbol(),cancelar:()=>{}});
  for(const e of [java,xml])store.abrir({ruta:e.ruta,texto:d.archivos[e.rel],revision:"r1"});
  const dividir=crearDivisionEditorCopia({proyectoId:PROYECTO_BENCH,documentos:store,inicial:java.ruta});
  dividir.seleccionar("secundario",xml.ruta);
  m.navegacionStore=await medir(i=>assert.equal(dividir.enfocar(i%2?"principal":"secundario").ok,true));
  m.edicionStore=await medir(i=>{const s=d.archivos[java.rel]+(i%2?"//a":"//b");
    assert.equal(store.cambiarTexto(java.ruta,s).texto,s);});
  resultado.perfiles[nombre]=m;
}
function consulta(s,texto,extra={}){return s.consultar({proyectoId:PROYECTO_BENCH,ruta:raiz+"/src/A.java",texto,cursor:texto.length,
  seleccion,epoca:1,contexto:1,...extra});}
let lecturas=0;
const nuevo=()=>crearAutocompletadoCopia({leerJar:r=>{lecturas++;assert.equal(r,CATALOGO_SDK.rutaCanonica(ficha));return jar;}});
let servicio=nuevo();
async function validarClase(s){const r=await consulta(s,"TextVie");assert.ok(r.lista.some(x=>x.insertar==="android.widget.TextView"));}
async function validarMetodo(s){const r=await consulta(s,"android.widget.TextView.setText");assert.ok(r.lista.filter(x=>x.texto==="setText").length>=2);}
await validarClase(servicio);await validarMetodo(servicio);
resultado.completado={
  claseFria:await medir(async()=>{const s=nuevo();await validarClase(s);s.cerrar();},20,3),
  claseCaliente:await medir(()=>validarClase(servicio)),
  metodoCaliente:await medir(()=>validarMetodo(servicio)),
  metodoFrio:await medir(async()=>{const s=nuevo();await validarMetodo(s);s.cerrar();},20,3),
  lecturasJar:lecturas};
const inventario={proyectoId:PROYECTO_BENCH,contexto:1,recursos:{string:new Set(Array.from({length:1000},(_,i)=>"bench_label_"+i))}};
const xml='<TextView android:text="@string/bench_label_9';
resultado.completado.xml=await medir(async()=>{const r=await consulta(servicio,xml,{ruta:raiz+"/res/layout/main.xml",inventario});assert.ok(r.lista.some(x=>x.insertar==="bench_label_9"));});
servicio.cerrar();
console.log(JSON.stringify(resultado,null,2));
