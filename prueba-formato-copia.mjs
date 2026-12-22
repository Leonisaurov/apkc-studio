import test from "node:test";
import assert from "node:assert/strict";
import {previsualizarFormatoCopia,aplicarFormatoCopia} from "./formato-copia.mjs";

const ruta="/proyectos/abcdefde-abcd-4abc-8abc-000000000000/res/layout/main.xml";
const foto=(texto,mas={})=>({ruta,texto,revision:"r1",...mas});
const ver=(s)=>previsualizarFormatoCopia(foto(s));
function reproducir(s,cambios) {
  let salida="",cursor=0;
  for(const c of cambios) {
    assert.ok(c.inicio>=cursor);
    assert.equal(s.slice(c.inicio,c.fin),c.antes);
    assert.match(c.antes,/^[ \t\r\n]*$/);
    assert.match(c.despues,/^[ \t\r\n]*$/);
    salida+=s.slice(cursor,c.inicio)+c.despues;
    cursor=c.fin;
  }
  return salida+s.slice(cursor);
}

test("Atributos, comillas, namespaces y anidamiento: solo espacios sintácticos",()=>{
  const s = '<LinearLayout   xmlns:android = "http://schemas.android.com/apk/res/android" >\n  <TextView\nandroid:text = \'a  > b &amp; 😀\'   android:layout_width = "wrap_content"  />\n</LinearLayout   >';
  const esperado='<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android">\n  <TextView\n      android:text=\'a  > b &amp; 😀\' android:layout_width="wrap_content" />\n</LinearLayout>';
  const r=ver(s);
  assert.equal(r.estado,"listo");
  assert.equal(r.propuesto,esperado);
  assert.equal(reproducir(s,r.cambios),esperado);
  assert.equal(ver(esperado).estado,"sin-cambios");
  assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.cambios)&&r.cambios.every(Object.isFrozen));
});

test("Conserva texto mixto, CDATA, comentarios, PI, entidades y valores multilínea",()=>{
  const s = '<r xml:space = "preserve">\n  <!-- <a   b="x"/> 😀 -->\n  <?test   datos?>\n   texto  <a v = "uno\n   dos"  /> final   <![CDATA[<z   x = \'  \'/>]]>\n &lt;&gt;&#x1F600;&#9;\n</r>';
  const r=ver(s);
  assert.equal(r.estado,"listo");
  assert.equal(r.propuesto,s.replace('xml:space = "preserve"','xml:space="preserve"').replace('v = "uno','v="uno').replace('   dos"  />','   dos" />'));
  assert.equal(ver(r.propuesto).estado,"sin-cambios");
  assert.equal(reproducir(s,r.cambios),r.propuesto);
});

test("BOM/CRLF, líneas vacías y offsets UTF-16 exactos",()=>{
  const s="\uFEFF<?xml version='1.0' encoding='UTF-8'?>\r\n<r>😀\r\n  <a\r\n\r\n k = '😀'\r\n   />\r\n</r>\r\n";
  const esperado=s.replace("\r\n k = '😀'\r\n   />","\r\n      k='😀'\r\n  />");
  const r=ver(s);
  assert.equal(r.estado,"listo");
  assert.equal(r.propuesto,esperado);
  assert.equal(reproducir(s,r.cambios),esperado);
  assert.equal(ver(esperado).estado,"sin-cambios");
  assert.ok(!r.propuesto.replace(/\r\n/g,"").includes("\n"));
  assert.ok(r.cambios[0].inicio>s.indexOf("😀")+1);
});

test("Malformado o fuera de alcance: sin cambio parcial",()=>{
  for (const s of ["<a v = '1'><b></a>","<a x = '1' x='2'/>","<a x='1'y='2'/>","<a x=hello/>",
    "<a x='1' /><b/>","texto<a />","<a>&inventada;</a>","<a>&#x110000;</a>","<a>]]></a>",
    "<a><!-- mal -- formado --></a>","<a><![CDATA[falta</a>","<!DOCTYPE a><a/>",
    "<a p:x='1' />","<a xmlns:p='urn:x' xmlns:q='urn:x' p:x='1' q:x='2'/>",
    "<a xmlns:xml='urn:x' />","<a x='<'/>","<a>\r\nx\n</a>","<a>\u0000</a>","<a>\ud800</a>",
    "<?xml version='1.1'?><a/>","<𐀀/>","<a>\r</a>","<a "+ "x".repeat(700)+"='z'/>"]) {
    const r=ver(s);
    assert.equal(r.estado,"rechazado",JSON.stringify(s));
    assert.equal(r.propuesto,s);
    assert.deepEqual(r.cambios,[]);
  }
  assert.equal(ver("x".repeat(512*1024+1)).estado,"rechazado");
  assert.equal(ver("<a>".repeat(129)+"</a>".repeat(129)).estado,"rechazado");
  assert.equal(previsualizarFormatoCopia(foto("class A {} ",{ruta:"A.java"})).estado,"rechazado");
});

test("Aplicación condicionada a misma ruta, revisión y texto",()=>{
  const f=foto("<a    v = '1' />"),p=previsualizarFormatoCopia(f);
  assert.equal(aplicarFormatoCopia(p,f),"<a v='1' />");
  assert.equal(aplicarFormatoCopia(p,{...f,texto:"<r/>"}),null);
  assert.equal(aplicarFormatoCopia(p,{...f,revision:"r2"}),null);
  assert.equal(aplicarFormatoCopia(p,{...f,ruta:"otra.xml"}),null);
  assert.equal(aplicarFormatoCopia({...p,propuesto:"<r/>"},f),null);
});

test("Idempotencia cuando cierre de etiqueta y siguiente apertura comparten línea",()=>{
  const s="<r\n   ><a\n   v\n = \n 'z'  /></r>";
  const r=ver(s);
  assert.equal(r.estado,"listo");
  assert.equal(r.propuesto.split("\n").length,s.split("\n").length);
  assert.equal(ver(r.propuesto).estado,"sin-cambios");
  assert.equal(previsualizarFormatoCopia(null).estado,"rechazado");
});

test("mapeo de selección tras cambios múltiples y en borde de espacios",async()=>{
  const {posicionFormateada}=await import("./panel-formato-copia.mjs");
  const s="<A   x = '😀'    y = 'q' />";
  const p=ver(s);
  for(const c of ["A","x","😀","y","q","/>"]) {
    const i=s.indexOf(c);
    assert.equal(p.propuesto.slice(posicionFormateada(i,p.cambios),posicionFormateada(i,p.cambios)+c.length),c);
  }
});
