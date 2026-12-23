import assert from "node:assert/strict";
import {test} from "node:test";
import {referenciaXmlEn,rutasDeclaracionXml,buscarDeclaracionesXml} from "./declaracion-recurso-copia.mjs";
const raiz="/proyectos/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",rel="res/layout/main.xml";
test("UTF16/BOM/CRLF y sólo referencia literal local",()=>{
  const texto='\uFEFF<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android">\r\n<!-- @string/title -->\r\n<TextView android:hint="😀" android:text="@string/title"/>\r\n</LinearLayout>';
  const i=texto.lastIndexOf("@string/title");
  const ref=referenciaXmlEn({rel,texto,inicio:i+3});
  assert.equal(ref.literal,"@string/title");assert.equal(ref.inicio,i);assert.equal(ref.fin,i+13);
  assert.equal(referenciaXmlEn({rel,texto,inicio:texto.indexOf("@string/title")+3}),null);
  for(const x of ["@android:string/title","@pkg:string/title","@{x}","\\@string/title","prefix @string/title","&#64;string/title","@+id/title"]){
    const texto='<X a="'+x+'"/>';assert.equal(referenciaXmlEn({rel,texto,inicio:7}),null,x);
  }
  const leaf='<resources><string name="alias"> @string/title </string></resources>';
  assert.equal(referenciaXmlEn({rel:"res/values/foo.xml",texto:leaf,inicio:leaf.indexOf("@")+3}).nombre,"title");
  assert.equal(referenciaXmlEn({rel:"res/values/foo.xml",texto:'<resources><string name="x"><![CDATA[@string/title]]></string></resources>',inicio:42}),null);
});
test("variantes explícitas, no raíces duplicadas ni rutas build/deps",()=>{
  const ref={tipo:"string",nombre:"title",literal:"@string/title"};
  const documentos=[{rel:"res/values/base.xml",texto:'\uFEFF<resources>\r\n<string name="title">Hola</string></resources>'},
    {rel:"res/values-es/other.xml",texto:'<resources><string name="title">Hola es</string></resources>'}];
  assert.deepEqual(rutasDeclaracionXml([rel,"build/res/values/tmp.xml","res/__deps/values/x.xml",...documentos.map(x=>x.rel)]),documentos.map(x=>x.rel).sort());
  assert.throws(()=>rutasDeclaracionXml([rel,"src/main/res/values/x.xml"]),/ambiguo/);
  assert.throws(()=>rutasDeclaracionXml(["res/color-night/title.xml"],{tipo:"color",nombre:"title"}),/por archivo/);
  const d=buscarDeclaracionesXml({raiz,ref,documentos});
  assert.equal(d.length,2);
  for(const x of d)assert.equal(x.texto.slice(x.inicio,x.fin),'<string name="title">');
  assert.throws(()=>buscarDeclaracionesXml({raiz,ref,documentos:[...documentos,{...documentos[0],rel:"res/values/duplicate.xml"}]}),/duplicada/);
  assert.throws(()=>buscarDeclaracionesXml({raiz,ref,documentos:[{rel:"res/values/invalid.xml",texto:"<resources>"}]}));
});
