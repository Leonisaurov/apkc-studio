import test from "node:test";
import assert from "node:assert/strict";
import {bloquesPlegables,bloquearCercano,agregarPliegue,proyectarCodigo,revalidarPliegues} from "./plegado-codigo-copia.mjs";
const java="class A {\n  void f() {\n    String s=\"{ no } 😀\";\n    int x=1;\n  }\n  void g() {\n    int y=2;\n  }\n}\n";
test("Java: solo cuerpos multilínea, anidamiento y delimitadores nunca ocultos",()=>{
  const b=bloquesPlegables(java,"A.java");
  assert.equal(b.length,3);
  const c=bloquearCercano(b,java.indexOf("int x"),[]);
  assert.equal(c.inicio,java.indexOf("{",java.indexOf("void f")));
  const p=proyectarCodigo(java,[c]);
  assert.match(p.texto,/void f\(\) \{\n⋯ 2 líneas plegadas ⋯\n  \}/u);
  assert.ok(!p.texto.includes("int x"));
  assert.match(p.texto,/int y=2/);
  assert.equal(p.aFuente(p.aVista(java.indexOf("void g"))),java.indexOf("void g"));
  const [m]=p.pliegues;
  assert.equal(p.aFuente(m.ini+1),c.desde);
  assert.equal(p.aFuente(m.ini+1,"fin"),c.hasta);
  assert.deepEqual(agregarPliegue([c],b[0]),[b[0]]);
});
test("XML: preserva apertura multilínea y cierre, ignora comentario/CDATAs",()=>{
  const s="<A\n  label=\">\">\n  <!-- <C/> -->\n  <![CDATA[<B/>]]>\n  <X>\n    texto\n  </X>\n</A>";
  const b=bloquesPlegables(s,"res/layout/a.xml");
  assert.equal(b.length,2);
  assert.match(proyectarCodigo(s,[b[0]]).texto,/label=">">\n⋯ 5 líneas plegadas ⋯\n<\/A>/u);
});
test("Edición visible conserva bytes ocultos, posiciones UTF16 y revalida sintaxis",()=>{
 const b=bloquesPlegables(java,"A.java"),p=proyectarCodigo(java,[b[1]]);
 const i=p.texto.indexOf("void g");
 const cambio=p.texto.slice(0,i)+"// comentario 😀\n  "+p.texto.slice(i);
 const e=p.editar(cambio,{inicio:i,fin:i},"insertText");
 assert.equal(e.fuente,java.replace("void g","// comentario 😀\n  void g"));
 assert.equal(e.proyeccion.texto,cambio);
 assert.equal(revalidarPliegues(e.fuente,"A.java",e.activos).length,1);
 const q=revalidarPliegues(e.fuente.replace("void f() {","void f()  "),"A.java",e.activos);
 assert.equal(q.length,0);
});
test("Edición en marcador o cruce es rechazada; repetición, backspace y reemplazo son exactos",()=>{
 const p=proyectarCodigo(java,[bloquesPlegables(java,"A.java")[1]]);
 const m=p.pliegues[0],i=m.ini+1;
 assert.equal(p.editar(p.texto.slice(0,i)+"X"+p.texto.slice(i),{inicio:i,fin:i},"insertText"),null);
 assert.equal(p.editar(p.texto.slice(0,m.ini)+p.texto.slice(m.fin),{inicio:m.ini,fin:m.fin},"deleteContentBackward"),null);
 assert.equal(p.editar(p.texto+"⋯ 2 líneas plegadas ⋯\n",{inicio:p.texto.length,fin:p.texto.length},"insertFromPaste"),null);
 const q=proyectarCodigo("aa\n",[]);
 assert.equal(q.editar("a\n",{inicio:1,fin:1},"deleteContentBackward").fuente,"a\n");
 assert.equal(q.editar("b\n",{inicio:0,fin:2},"insertText").fuente,"b\n");
});
