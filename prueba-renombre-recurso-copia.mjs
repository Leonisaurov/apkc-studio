import test from "node:test";
import assert from "node:assert/strict";
import {previsualizarRenombreXml,verificarRenombreXml,rutasParaRenombreXml} from "./renombre-recurso-copia.mjs";
import {examinarFuenteXml} from "./formato-copia.mjs";
const raiz="/proyectos/abcdefde-abcd-4abc-8abc-000000000001", anterior="titulo",nuevo="encabezado";
const doc=(rel,texto)=>({rel,texto});
const xml='\uFEFF<resources>\r\n<!-- @string/titulo 😃 -->\r\n<string name="titulo">Hola 😃</string>\r\n<string name="titulo_extra">Otro</string>\r\n<item type="string" name="alias">@string/titulo</item>\r\n</resources>\r\n';
const layout='<TextView xmlns:android="http://schemas.android.com/apk/res/android" android:text="@string/titulo" android:hint="@string/titulo_extra" />\n';
const originales=[doc("res/values/strings.xml",xml), doc("res/values-es/strings.xml",'<resources><item type="string" name="titulo">Hola</item></resources>'), doc("res/layout/main.xml",layout),doc("src/MainActivity.java","class MainActivity { int unrelated; }")];
const plan=(documentos=originales,opts={})=>previsualizarRenombreXml({raiz,tipo:"string",anterior,nuevo,documentos,...opts});

test("preserves BOM, CRLF, Unicode offsets, comments, substring and quote spelling; base plus variant and leaf alias",()=>{
 const p=plan(); assert.equal(p.cambios.length,3);assert.equal(p.coincidencias,4);
 const a=p.cambios.find(c=>c.rel==="res/values/strings.xml");
 assert.equal(a.despues,xml.replace('name="titulo"','name="encabezado"').replace('>@string/titulo</item>','>@string/encabezado</item>'));
 assert.equal(p.cambios.find(c=>c.rel==="res/layout/main.xml").despues,layout.replace('android:text="@string/titulo"','android:text="@string/encabezado"'));
 for(const c of p.cambios)for(const f of c.fragmentos)assert.equal(c.antes.slice(f.inicio,f.fin),f.antes);
 assert.equal(xml,originales[0].texto);assert.ok(Object.isFrozen(p.cambios));
});
test("plan is not exposed for stale equality, added or removed file, dirty, forged and foreign root",()=>{
 const p=plan();assert.equal(verificarRenombreXml(p,raiz,originales),true);
 const mod=originales.map(d=>d.rel.endsWith(".java")?{...d,texto:d.texto.replace("unrelated","unrelateD")}:d);
 for(const docs of [mod,originales.slice(1),[...originales,doc("res/values/other.xml","<resources/>")],originales.map((d,i)=>i===0?{...d,sucio:true}:d)])assert.equal(verificarRenombreXml(p,raiz,docs),false);
 assert.equal(verificarRenombreXml({...p},raiz,originales),false);
 assert.equal(verificarRenombreXml(p,raiz.replace(/1$/,"2"),originales),false);
});
test("rejects duplicate or new declaration, new exact reference and Java/Kotlin possibility",()=>{
 for(const extra of [
 doc("res/values/duplicate.xml",'<resources><string name="titulo">a</string></resources>'),
 doc("res/values-es/other.xml",'<resources><item type="string" name="encabezado">a</item></resources>'),
 doc("res/layout/other.xml",'<view text="@string/encabezado"/>'),
 doc("src/Other.java","class Other { int a = R.string.titulo; }"),
 doc("src/Other.kt",'fun a() = getIdentifier("titulo", "string", "p")'),
 doc("src/Other.java","class Other { int a = R.string.encabezado; }"),
 doc("src/Other.java","class Other { int a = R.string.\\u0074itulo; }"),
 doc("src/main/res/values/strings.xml",'<resources><string name="titulo">a</string></resources>'),
 doc("res/__deps/lib/values/strings.xml",'<resources><string name="titulo">a</string></resources>'),
 ])assert.throws(()=>plan([...originales,extra]),Error,extra.rel);
});
test("rejects malformed or ambiguous references; preserves exact unqualified syntax only",()=>{
 for(const t of [
 '<x a="&#64;string/titulo"/>','<x a="@com.foo:string/titulo"/>','<x a="prefix @string/titulo"/>',
 '<x><![CDATA[@string/titulo]]></x>','<item><x/>@string/titulo</item>',
 '<x a="@string/titulo" a="no"/>','<!DOCTYPE x><x/>','<x><y></x>',
 '<x a="&#x0;"/>','<x xmlns:z="u" z:a="test" a="@string/titulo" />\n<x/>',
 ])assert.throws(()=>plan([...originales,doc("res/layout/otro.xml",t)]),Error,t);
 assert.throws(()=>plan(originales,{tipo:"id"}));
 assert.throws(()=>plan(originales,{nuevo:"../no"}));
});
test("limits and scope",()=>{
 assert.deepEqual(rutasParaRenombreXml(["build/generated.java","res/values/x.xml","src/A.java","assets/example.xml","res/drawable/x.png"]),["res/values/x.xml","src/A.java"]);
 assert.throws(()=>rutasParaRenombreXml(["res/../otro.xml"]));
 assert.throws(()=>rutasParaRenombreXml(Array.from({length:129},(_,i)=>"src/"+i+".java")));
 assert.throws(()=>plan([...originales,doc("src/Big.java","a".repeat(512*1024+1))]));
 assert.throws(()=>plan([...originales,...Array.from({length:16},(_,i)=>doc("res/layout/"+i+".xml",'<x a="@string/titulo"/>'))]));
 assert.throws(()=>plan([...originales,doc("res/layout/muchos.xml","<x>"+'<n a="@string/titulo"/>'.repeat(100)+"</x>")]));
});
test("strict scanner returns exact attr/text offsets and no partial success for malformed XML",()=>{
 const e=examinarFuenteXml(xml); const attr=e.find(x=>x.tipo==="elemento"&&x.nombre==="string").atributos[0];
 assert.equal(xml.slice(attr.inicio,attr.fin),"titulo");
 assert.equal(e.some(x=>x.tipo==="texto"&&x.valor==="@string/titulo"),true);
 assert.throws(()=>examinarFuenteXml("<root><x a='1'/><broken></root>"));
});

test("color and dimen exact direct values; resource path collision and encoded item type are rejected",()=>{
 for(const tipo of ["color","dimen"]){
   const d=[doc("res/values/valores.xml",'<resources><'+tipo+' name="titulo">5dp</'+tipo+'></resources>'),
   doc("res/layout/otro.xml",'<x a="@'+tipo+'/titulo"/>')];
   const p=plan(d,{tipo});assert.equal(p.coincidencias,2);assert.match(p.cambios.find(c=>c.rel.endsWith("otro.xml")).despues,new RegExp("@"+tipo+"/encabezado"));
 }
 const base=[doc("res/values/colores.xml",'<resources><color name="titulo">#fff</color></resources>')];
 for(const rel of ["res/color/titulo.xml","res/color-night/encabezado.xml"])assert.throws(()=>plan([...base,doc(rel,"<selector/>")],{tipo:"color"}),/definido por archivo/);
 assert.throws(()=>plan([doc("res/values/strings.xml",'<resources><item type="str&#105;ng" name="titulo">x</item></resources>')]),/no literal/);
 assert.throws(()=>plan([...originales,doc("res/values/new.xml",'<resources><item type="str&#105;ng" name="encabezado">x</item></resources>')]),/ya está declarado/);
});

test("string references in styles, array variants and plurals remain exact; nested names and comments are untouched",()=>{
 const d=[
  doc("res/values/strings.xml",'<resources><string name="titulo">Hola</string></resources>'),
  doc("res/values/styles.xml",'<resources><style name="Tema" parent="Tema.Base"><item name="android:text">@string/titulo</item><item name="titulo">@string/titulo_extra</item></style></resources>'),
  doc("res/values/arrays.xml",'<resources><string-array name="items"><item>@string/titulo</item><!-- @string/titulo --><item>@string/titulo_extra</item></string-array><plurals name="mensajes"><item quantity="one">@string/titulo</item></plurals></resources>'),
  doc("res/values-es/arrays.xml",'<resources><array name="items"><item>@string/titulo</item></array></resources>'),
 ];
 const p=plan(d);assert.equal(p.coincidencias,5);
 const style=p.cambios.find(c=>c.rel.endsWith("styles.xml"));
 assert.equal(style.despues,style.antes.replace('>@string/titulo</item>','>@string/encabezado</item>'));
 const array=p.cambios.find(c=>c.rel==="res/values/arrays.xml");
 assert.equal(array.despues,array.antes.replaceAll('>@string/titulo</item>','>@string/encabezado</item>'));
});

test("all array declarations share the array type, with variants, styles and literal aliases",()=>{
 const d=[
  doc("res/values/arrays.xml",'<resources><string-array name="titulo"><item>@string/otro</item></string-array><item type="array" name="alias">@array/titulo</item></resources>'),
  doc("res/values-es/arrays.xml",'<resources><integer-array name="titulo"><item>1</item></integer-array></resources>'),
  doc("res/values-night/arrays.xml",'<resources><array name="titulo"><item>5</item></array></resources>'),
  doc("res/values/styles.xml",'<resources><style name="Tema.Base"><item name="android:entries">@array/titulo</item></style></resources>'),
  doc("res/layout/main.xml",'<Spinner xmlns:android="http://schemas.android.com/apk/res/android" android:entries="@array/titulo" />'),
 ];
 const p=plan(d,{tipo:"array"});assert.equal(p.coincidencias,6);
 assert.equal(p.cambios.length,5);
 assert.equal(p.cambios.find(c=>c.rel==="res/values/arrays.xml").despues,d[0].texto.replace('name="titulo"','name="encabezado"').replace("@array/titulo","@array/encabezado"));
 for(const [i,t] of [[0,"string-array"],[1,"integer-array"],[2,"array"]])assert.ok(p.cambios.find(c=>c.rel===d[i].rel).despues.includes('<'+t+' name="encabezado"'));
 for(const t of ['<array name="titulo"/>','<integer-array name="encabezado"/>','<item type="array" name="encabezado">@array/otra</item>'])
   assert.throws(()=>plan([...d,doc("res/values/colision.xml","<resources>"+t+"</resources>")],{tipo:"array"}),Error,t);
 assert.throws(()=>plan([...d,doc("res/__deps/lib/values/x.xml",'<resources><string-array name="titulo"><item>A</item></string-array></resources>')],{tipo:"array"}),/dependencia/);
 assert.throws(()=>plan([...d,doc("src/X.java","class X { int a = R.array.titulo; }")],{tipo:"array"}),/código/);
});

test("plurals variants and aliases preserve quantity and string refs; hash inventory rejects equal-size changes",()=>{
 const d=[
  doc("res/values/plurals.xml",'<resources><plurals name="titulo"><item quantity="one">@string/otro</item><item quantity="other">Hola</item></plurals><item name="alias" type="plurals">@plurals/titulo</item></resources>'),
  doc("res/values-es/plurals.xml",'<resources><plurals name="titulo"><item quantity="other">Hola</item></plurals></resources>'),
 ];
 const p=plan(d,{tipo:"plurals"});assert.equal(p.coincidencias,3);
 assert.equal(p.cambios[0].despues,p.cambios[0].antes.replace('name="titulo"','name="encabezado"').replace("@plurals/titulo","@plurals/encabezado"));
 assert.equal(verificarRenombreXml(p,raiz,d),true);
 assert.equal(verificarRenombreXml(p,raiz,d.map(x=>({...x,texto:x.texto.replace("Hola","Olah")}))),false);
 assert.throws(()=>plan([...d,doc("res/values/collision.xml",'<resources><plurals name="encabezado"><item quantity="other">X</item></plurals></resources>')],{tipo:"plurals"}));
});

test("file and style renames are explicitly unavailable; new mixed or qualified references and binding R access veto",()=>{
 for(const tipo of ["layout","drawable","style"])assert.throws(()=>plan(originales,{tipo}),/no está disponible/i);
 for(const t of [
  '<x a="prefix @string/encabezado"/>','<x a="@com.ejemplo:string/encabezado"/>',
  '<x a="@*com.ejemplo:string/titulo"/>','<x a="@+string/titulo"/>',
  '<x a="@{R.string.titulo}"/>','<x a="@{foo.R . string . encabezado}"/>',
  '<x a="&#64;string/encabezado"/>',
 ])assert.throws(()=>plan([...originales,doc("res/layout/ambiguo.xml",t)]),/Referencia/i,t);
 const p=plan([...originales,doc("res/layout/otro.xml",'<x a="@string/titulo_extra" b="@string/encabezado_extra"/>')]);
 assert.equal(p.cambios.some(c=>c.rel==="res/layout/otro.xml"),false);
});
