import assert from "node:assert/strict";
import {moduloArranqueValido,separarArranque} from "./prueba-resolver-bootstrap.mjs";
const origen="http://127.0.0.1:8791";
const paths=["/fs-fragmento.js","/archivo-compartido.mjs","/integridad-wasm.js","/wasm_exec.js","/wasm-manifest.json","/apkc.wasm.gz"];
function rec(ruta,target="worker",extra={}) {
  return {url:origen+ruta,method:"GET",tipoTarget:target,status:200,finishedTimestamp:1,failed:"",
    initiatorUrl:target==="worker"?origen+"/hospedador.js":"",
    initiatorStack:target==="service_worker"?[{url:origen+"/sw.js"}]:
      [{url:origen+"/hospedador.js",functionName:ruta==="/wasm-manifest.json"?"ejecutar":"entero"}],...extra};
}
const boot=paths.flatMap(r=>[rec(r),rec(r,"service_worker")]);
assert.equal(separarArranque(boot,origen).arranque.length,12);
assert.equal(separarArranque(boot,origen).otros.length,0);
const deps=[rec("/deps-index.json","page"),rec("/deps/com.example/prueba/1.0/prueba-1.0.jar","page")];
assert.deepEqual(separarArranque([...boot,...deps],origen).otros,deps);
const negatives=[
  rec("/archivo-compartido.mjs","page"),
  rec("/fs-fragmento.js","worker",{method:"POST"}),
  rec("/fs-fragmento.js","worker",{url:"https://example.invalid/fs-fragmento.js"}),
  rec("/apkc.wasm.gz","worker",{url:"https://example.invalid/apkc.wasm.gz"}),
  rec("/fs-fragmento.js","worker",{status:206}),
  rec("/fs-fragmento.js","worker",{finishedTimestamp:null}),
  rec("/fs-fragmento.js","worker",{failed:"net::ERR_ABORTED"}),
  rec("/fs-fragmento.js","worker",{initiatorUrl:origen+"/other.js",initiatorStack:[]}),
  rec("/archivo-compartido.mjs","service_worker",{initiatorStack:[{url:"https://example.invalid/sw.js"}]}),
  rec("/otra-ruta.js"),
  rec("/wasm-manifest.json","worker",{initiatorStack:[{url:origen+"/hospedador.js",functionName:"otro"}]}),
];
for(const d of negatives) {
  assert.equal(moduloArranqueValido(d,origen),false);
  assert.deepEqual(separarArranque([...boot,d],origen).otros,[d]);
}
const dupe=rec("/archivo-compartido.mjs");
assert.deepEqual(separarArranque([...boot,dupe],origen).otros,[dupe]);
const sw=rec("/hospedador.js","service_worker"), mirror=rec("/hospedador.js","page",{status:null,finishedTimestamp:null});
assert.equal(separarArranque([mirror,sw],origen).espejos.length,1);
assert.deepEqual(separarArranque([mirror,sw,{...mirror}],origen).otros,[mirror]);
assert.deepEqual(separarArranque([mirror],origen).otros,[mirror]);
console.log("PASS: 12 complete bootstrap requests classified; dependencies, foreign/duplicate/page/pending requests remain visible.");
