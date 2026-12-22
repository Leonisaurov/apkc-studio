import test from "node:test";
import assert from "node:assert/strict";
import {indexarEsquemaCodigo} from "./esquema-codigo-copia.mjs";

test("Java: tipos anidados, constructor, métodos y posiciones UTF-16",()=>{
  const s=`// emoji 😀 y class Falso {}
package ejemplo;
class Café {
  private String saludo = "record Falso() {}";
  private String texto = """
    class TambiénFalso {}
  """;
  Café() {}
  public java.util.List<String> vista() throws java.io.IOException {
    // estoEsUnaLlamada(); }
    return java.util.Collections.emptyList();
  }
  interface Interna {
    void ejecutar();
  }
  Object f = new Object() { void anonimo() {} };
  static { invocar(); }
  int g = toString().length();
}`;
  const r=indexarEsquemaCodigo(s,"src/Café.java");
  assert.equal(r.lenguaje,"Java");
  assert.equal(r.truncado,false);
  assert.deepEqual(r.simbolos.map(x=>[x.tipo,x.nombre,x.nivel,x.linea]),[
    ["class","Café",0,3],["declaración","Café",1,8],["declaración","vista",1,9],
    ["interface","Interna",1,13],["declaración","ejecutar",2,14],
  ]);
  for(const x of r.simbolos) assert.equal(s.slice(x.inicio,x.inicio+x.nombre.length),x.nombre);
  assert.equal(r.parejas.get(s.indexOf("{",s.indexOf("class Café"))),s.lastIndexOf("}"));
  assert.equal(r.parejas.has(s.indexOf("{",s.indexOf("class Falso"))),false);
  assert.equal(r.parejas.has(s.indexOf("{",s.indexOf("record Falso"))),false);
});

test("XML: ignora CDATA, comentarios y > dentro del atributo; empareja etiquetas",()=>{
  const s=`<?xml version="1.0"?>
<LinearLayout title="a>b">
  <!-- <Falsa /> -->
  <android.widget.TextView android:text="a > b"/>
  <![CDATA[<SinEtiqueta/>]]>
  <grupo><interior/></grupo>
</LinearLayout>`;
  const r=indexarEsquemaCodigo(s,"res/layout/pantalla.xml");
  assert.equal(r.truncado,false);
  assert.deepEqual(r.simbolos.map(x=>[x.nombre,x.nivel,x.linea]),[
    ["LinearLayout",0,2],["android.widget.TextView",1,4],["grupo",1,6],["interior",2,6],
  ]);
  assert.equal(r.parejas.get(s.indexOf("<grupo")),s.indexOf("</grupo"));
  assert.equal(r.simbolos[0].fin,s.length);
  assert.equal(r.parejas.has(s.indexOf("<Falsa")),false);
});
test("entradas incompletas y límites no inventan pares",()=>{
  const java=indexarEsquemaCodigo("class A { void f() { int x = (1+2]; }","A.java");
  assert.equal(java.parejas.size,2); // Solo los paréntesis completos de f().
  assert.equal(java.simbolos[0].fin,null);
  const xml=indexarEsquemaCodigo("<A><B></A>","archivo.xml");
  assert.equal(xml.parejas.size,0);
  assert.equal(xml.simbolos[0].fin,null);
  assert.equal(indexarEsquemaCodigo("<!DOCTYPE a><a/>","a.xml").truncado,true);
  assert.equal(indexarEsquemaCodigo("x".repeat(524289),"a.java").truncado,true);
  assert.equal(indexarEsquemaCodigo("class A {}","a.txt").lenguaje,null);
  const muchos=indexarEsquemaCodigo("<a/>".repeat(301),"a.xml");
  assert.equal(muchos.truncado,true);
  assert.equal(muchos.simbolos.length,300);
  assert.equal(indexarEsquemaCodigo("(".repeat(4097),"a.java").truncado,true);
});
