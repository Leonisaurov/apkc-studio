import test from "node:test";
import assert from "node:assert/strict";
import {previsualizarReemplazoGuardado,verificarPrevisualizacionReemplazo} from "./reemplazo-lote-copia.mjs";

const raiz="/proyectos/11111111-2222-4333-8444-555555555555";
const a=raiz+"/src/A.java", b=raiz+"/res/values/strings.xml", alien="/proyectos/11111111-2222-4333-8444-666666666666/src/A.java";
const fixture=()=>new Map([[a,{ruta:a,revision:"a",texto:"\ufeff🙂 z\r\nz\r\n"}],
  [b,{ruta:b,revision:"b",texto:"z\n"}]]);
const todos=[{ruta:a,indice:5},{ruta:b,indice:0},{ruta:a,indice:3}];
const previsto=(d,extras={})=>previsualizarReemplazoGuardado({raiz,buscar:"z",reemplazo:"uno\ndos",
  coincidencias:todos,leerDocumento:r=>d.get(r),...extras});
test("previsualización ordena, conserva BOM y CRLF, e incluye antes/después por coincidencia",()=>{
  const d=fixture(),p=previsto(d);
  assert.deepEqual(p.cambios.map(c=>c.despues),["\ufeff🙂 uno\r\ndos\r\nuno\r\ndos\r\n","uno\ndos\n"]);
  assert.deepEqual(p.cambios[0].fragmentos.map(x=>x.indice),[3,5]);
  assert.equal(d.get(a).texto,"\ufeff🙂 z\r\nz\r\n");
  assert.equal(verificarPrevisualizacionReemplazo(p,raiz,r=>d.get(r)),true);
  assert.equal(verificarPrevisualizacionReemplazo({...p},raiz,r=>d.get(r)),false);
  assert.equal(verificarPrevisualizacionReemplazo(p,alien,r=>d.get(r)),false);
});
test("revisa el lote completo antes de cualquier escritura; cambios, borradores y conflictos vetan",()=>{
  for(const cambio of [{revision:"b2"},{texto:"x\n"},{sucio:true},{conflicto:true}]){
    const d=fixture(),p=previsto(d);
    d.set(b,{...d.get(b),...cambio});
    assert.equal(verificarPrevisualizacionReemplazo(p,raiz,r=>d.get(r)),false);
    assert.equal(d.get(a).texto,"\ufeff🙂 z\r\nz\r\n");
  }
});
test("rechaza resultado repetido o viejo, raíz ajena, generados, mezcla y tamaño",()=>{
  const d=fixture(),uno=(ruta,indice=0)=>({coincidencias:[{ruta,indice}]});
  assert.throws(()=>previsto(d,uno(alien)),/fuera/);
  assert.throws(()=>previsto(d,uno(raiz+"/../otro")),/fuera/);
  assert.throws(()=>previsto(d,uno(raiz+"/build/R.java")),/fuera/);
  assert.throws(()=>previsto(d,uno(a)),/cambió/);
  assert.throws(()=>previsto(d,{coincidencias:[...todos,todos[0]]}),/duplicada/);
  d.get(b).texto="z\r\nz\n";assert.throws(()=>previsto(d),/mixtos/);
  d.get(b).texto="z"+" ".repeat(512*1024-1);
  assert.throws(()=>previsto(d),/tamaño/);
});
