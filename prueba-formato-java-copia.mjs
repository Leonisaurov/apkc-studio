import assert from "node:assert/strict";
import {previsualizarFormatoJavaCopia as preview,aplicarFormatoJavaCopia as apply} from "./formato-java-copia.mjs";
const input=texto=>({ruta:"/src/Test.java",texto,revision:"r1"});
const caso=texto=>{
  const foto=input(texto),p=preview(foto);
  assert.notEqual(p.estado,"rechazado",p.motivo);
  let salida="",cursor=0;
  for(const c of p.cambios){
    assert(c.inicio>=cursor);assert.equal(texto.slice(c.inicio,c.fin),c.antes);
    assert.match(c.antes,/^[ \t]*$/);assert.match(c.despues,/^[ \t]*$/);
    salida+=texto.slice(cursor,c.inicio)+c.despues;cursor=c.fin;
  }
  assert.equal(salida+texto.slice(cursor),p.propuesto);
  assert.equal(preview(input(p.propuesto)).estado,"sin-cambios");
  assert.equal(p.propuesto.match(/\r?\n/g)?.join(""),texto.match(/\r?\n/g)?.join(""));
  if(p.estado==="listo"){
    assert.equal(apply(p,foto),p.propuesto);
    assert.equal(apply(p,{...foto,revision:"r2"}),null);
    assert.equal(apply({...p,propuesto:"otro"},foto),null);
    assert.equal(apply(p,{...foto,texto:texto+" "}),null);
  }
  return p.propuesto;
};
assert.equal(caso('class Test {\nint   x=1;  \n  void f() {\n x += 2;\n }\n}  \n'),'class Test {\n    int x=1;\n    void f() {\n        x += 2;\n    }\n}\n');
assert.equal(caso('\uFEFFclass Test {\r\nString  s="x   😀  \\"";\r\n  // comment   \r\n  /* {   */\r\nchar c=\'\\123\';\r\n}\r\n').startsWith('\uFEFF'),true);
assert.equal(caso('class Test {\nint  f(int a,\n      int b) {\n return a + + b;\n}\n}').includes('a + + b'),true);
assert.equal(caso('class Test {\nString  url="http://a  b";\n/*   inline\n   block   */ int x;\n}\n').includes('/*   inline\n   block   */'),true);
for(const texto of [
  'class Test {', 'class Test { void f(] {} }','class Test { /*', 'class Test { String s="x\n"; }',
  'class Test { char c=\'xx\'; }', 'class Test { String s="\\q"; }',
  'class Test { String s="""\nabc\n"""; }', 'class Test { // \\u000a\n}',
  'class Test {\r\nint x;\n}', 'class Test { int café; }','class Test { \u0000 }',
  'a'.repeat(512*1024+1)
]){
  const p=preview(input(texto));assert.equal(p.estado,"rechazado",texto.slice(0,60));
  assert.equal(p.propuesto,texto);assert.deepEqual(p.cambios,[]);assert.equal(apply(p,input(texto)),null);
}
console.log("Formato Java: 4 grupos conservadores + 12 rechazos; idempotencia, revisión y cambios horizontales exactos.");
