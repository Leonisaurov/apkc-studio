import {test} from "node:test";
import assert from "node:assert/strict";
import {prepararFuenteNueva,publicarFuenteNueva} from "./creacion-archivo-copia.mjs";
const p="com.ejemplo.app";
test("plan Java y layout con raíz inequívoca, sin traversal, colisión o nombre reservado",()=>{
  const j=(nombre,rutas=[])=>prepararFuenteNueva(p,"java",nombre,rutas);
  const l=(nombre,rutas=[])=>prepararFuenteNueva(p,"layout",nombre,rutas);
  assert.equal(j("Clase").ruta,"src/com/ejemplo/app/Clase.java");
  assert.equal(j("Clase",["src/main/java/com/ejemplo/app/Main.java"]).ruta,"src/main/java/com/ejemplo/app/Clase.java");
  assert.equal(l("nuevo",["src/main/res/values/strings.xml"]).ruta,"src/main/res/layout/nuevo.xml");
  for(const n of ["../Mal","a/b","a.java","class","_","a\n", "X".repeat(65)])assert.throws(()=>j(n));
  for(const n of ["../mal","Mal","a.xml","a/b"])assert.throws(()=>l(n));
  assert.throws(()=>j("Clase",["src/com/ejemplo/app/Clase.kt"]));
  assert.throws(()=>j("Clase",["src/com/ejemplo/app/Clase.java"]));
  assert.throws(()=>j("Clase",["src/com/ejemplo/app/Main.java","src/main/java/com/ejemplo/app/Foo.java"]),/dos raíces/);
  assert.throws(()=>l("nuevo",["res/layout-land/nuevo.xml"]));
  assert.throws(()=>l("nuevo",["res/layout/a.xml","src/main/res/layout/b.xml"]),/dos raíces/);
  assert.throws(()=>prepararFuenteNueva("com../ajeno","java","Clase",[]));
});
const no=(nombre="NotFoundError")=>Object.assign(Error(nombre),{name:nombre});
function fsPrueba() {
  let fallo="",id=0;
  class Dir {
    constructor(){this.nodos=new Map();this.id=++id;}
    isSameEntry(x){return x?.id===this.id;}
    async getDirectoryHandle(n,{create=false}={}){
      let e=this.nodos.get(n);if(!e&&!create)throw no();
      if(!e)this.nodos.set(n,e=new Dir());
      if(!(e instanceof Dir))throw no("TypeMismatchError");return e;
    }
    async getFileHandle(n,{create=false}={}){
      let e=this.nodos.get(n);if(!e&&!create)throw no();
      if(!e)this.nodos.set(n,e=new Archivo(this,n));
      if(!(e instanceof Archivo))throw no("TypeMismatchError");return e;
    }
    async removeEntry(n){const e=this.nodos.get(n);if(!e)throw no();if(e instanceof Dir&&e.nodos.size)throw no("InvalidModificationError");this.nodos.delete(n);}
  }
  class Archivo {
    constructor(padre,nombre){this.padre=padre;this.nombre=nombre;this.bytes=new Uint8Array();this.id=++id;}
    isSameEntry(x){return x?.id===this.id;}
    async getFile(){return new Blob([this.bytes]);}
    async createWritable(){
      let pendiente;
      return {write:async b=>{if(fallo==="write")throw Error("fallo escritura");pendiente=b;},close:async()=>{this.bytes=pendiente;},abort:async()=>{}};
    }
    async move(d,n){
      if(fallo==="move")throw Error("fallo movimiento");
      this.padre.nodos.delete(this.nombre);this.padre=d;this.nombre=n;d.nodos.set(n,this);
      if(fallo==="despues")throw Error("rechazo tras commit");
    }
  }
  return {raiz:new Dir(),staging:new Dir(),fallar:n=>{fallo=n;}};
}
test("publicación no deja archivo parcial; ausencia, colisión, rollback y resultado tras commit",async()=>{
  const f=fsPrueba(),plan=prepararFuenteNueva(p,"java","Clase",[]);
  const crear=()=>publicarFuenteNueva({...f,plan});
  f.fallar("write");await assert.rejects(crear(),/escritura/);assert.equal(f.raiz.nodos.size,0);assert.equal(f.staging.nodos.size,0);
  f.fallar("move");await assert.rejects(crear(),/movimiento/);assert.equal(f.raiz.nodos.size,0);assert.equal(f.staging.nodos.size,0);
  f.fallar("despues");assert.equal(await crear(),plan.ruta);assert.equal(f.staging.nodos.size,0);
  let d=f.raiz;for(const n of ["src","com","ejemplo","app"])d=await d.getDirectoryHandle(n);
  const h=await d.getFileHandle("Clase.java");
  assert.equal(await (await h.getFile()).text(),plan.texto);
  f.fallar("");await assert.rejects(crear(),/Ya existe/);
  assert.equal(await (await h.getFile()).text(),plan.texto);assert.equal(f.staging.nodos.size,0);
  // Aborto antes de publicar no crea rutas del segundo proyecto.
  const otro=fsPrueba(),c=new AbortController();c.abort();
  await assert.rejects(publicarFuenteNueva({...otro,plan,signal:c.signal}),e=>e.name==="AbortError");
  assert.equal(otro.raiz.nodos.size,0);
});
