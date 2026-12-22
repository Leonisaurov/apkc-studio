import assert from "node:assert/strict";
import {crearLectorValoresDiseno,dimenesDiseno,catalogoEstilosDiseno} from "./recursos-diseno-copia.mjs";
import {analizarXml} from "./android-diseno/index.mjs";
const ns="http://schemas.android.com/apk/res/android",pkg="org.apkc.fixture";
const manifest='<manifest package="'+pkg+'"><application/></manifest>';
const values='<resources><style name="Base"><item name="android:paddingStart">20dp</item><item name="android:paddingEnd">@android:dimen/mismo</item></style><dimen name="mismo">99dp</dimen></resources>';
const other='<resources><style name="Base.Child"><item name="android:paddingStart">0dp</item></style></resources>';
const draft=other.replace("0dp","7dp");
const entradas=[
 {rel:"AndroidManifest.xml",ruta:"/copy/manifest"},
 {rel:"res/values/one.xml",ruta:"/copy/one"},
 {rel:"res/values/two.xml",ruta:"/copy/two"},
 {rel:"res/values-night/night.xml",ruta:"/copy/night"},
 {rel:"src/main/res/values/one.xml",ruta:"/copy/other"},
 {rel:"else/AndroidManifest.xml",ruta:"/copy/else"},
];
const files=new Map([["/copy/manifest",manifest],["/copy/one",values],["/copy/two",other],["/copy/night","bad"],["/copy/other","<resources/>"]]);
const drafts=new Map(),reads=[];
const lector=crearLectorValoresDiseno({entradas,borrador:r=>drafts.get(r),leer:async r=>{reads.push(r);return files.get(r);}});
const rel="res/layout/main.xml",lookup=async()=>lector.obtener(rel).promesa;
const first=await lookup();
assert.equal(first.estilosEstado,"disponible");
assert.equal(first.catalogoEstilos.resolver("@style/Base.Child").items.find(i=>i.nombre==="paddingStart").valor,"0dp");
assert.deepEqual(reads,["/copy/one","/copy/two","/copy/manifest"]);
assert.equal(first,await lookup());
const root=analizarXml('<TextView xmlns:android="'+ns+'" style="@style/Base.Child"/>');
assert.ok(!Object.hasOwn(dimenesDiseno(root,first.dimenes,first.catalogoEstilos),"mismo"),"framework same name not replaced by local dimen");
drafts.set("/copy/two",draft);
const cambiado=await lookup();assert.equal(cambiado.catalogoEstilos.resolver("@style/Base.Child").items.find(i=>i.nombre==="paddingStart").valor,"7dp");
assert.equal(reads.filter(r=>r==="/copy/two").length,1);
drafts.set("/copy/two",null);
const conflicto=await lookup();assert.equal(conflicto.catalogoEstilos,null);assert.equal(conflicto.estilosEstado,"incompleto");
assert.equal(reads.filter(r=>r==="/copy/two").length,1);
drafts.delete("/copy/two");drafts.set("/copy/manifest",null);
const sinPaquete=await lookup();assert.equal(sinPaquete.catalogoEstilos,null);assert.equal(sinPaquete.estilosEstado,"sin-paquete");
drafts.delete("/copy/manifest");
const otra=await lector.obtener("src/main/res/layout/main.xml").promesa;
assert.deepEqual(otra.catalogoEstilos.resolver("@style/Base").items,[]);
assert.equal(catalogoEstilosDiseno([{ruta:"res/values/a.xml",xml:"<bad>"}],manifest).estilosEstado,"incompleto");
console.log("Host estilos: snapshot values exacta, herencia, caché, borrador/conflicto, namespace framework y aislamiento");

// El proveedor fixture aporta una revisión fija. Nunca lector vivo ante
// captura obsoleta o borrador inválido.
let vigente=true,docTexto=draft;
const versionados=new Map([["/copy/one",values],["/copy/two",other],["/copy/manifest",manifest]]);
const capDraft=new Map([["/copy/two",draft]]);
const versionado=crearLectorValoresDiseno({entradas,borrador:r=>capDraft.get(r),documento:r=>({ruta:r,texto:docTexto}),leer:()=>assert.fail("no lector live"),
 capturar:async()=>({revision:3,leer:async r=>versionados.get(r),validarDocumento:async doc=>doc.texto===draft,sigueVigente:async()=>vigente})});
let version=versionado.obtener(rel);
assert.equal((await version.promesa).catalogoEstilos.resolver("@style/Base.Child").items.find(i=>i.nombre==="paddingStart").valor,"7dp");
versionado.invalidar();docTexto="otro borrador";version=versionado.obtener(rel);
assert.equal(await version.promesa,null);assert.match(version.error.message,/obsoleto/);
versionado.invalidar();docTexto=draft;vigente=false;version=versionado.obtener(rel);
assert.equal(await version.promesa,null);assert.match(version.error.message,/revisión/);
console.log("Host estilos: captura versionada válida, rechazo de borrador/base y revisión obsoletos");
