// Chromium real, sin Wasm ni APK de terceros. Uso: CHROME=... node ... <árbol de Studio>.
const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const worker = `
import { crearFs, N } from "/fs-fragmento.js";
self.onmessage=async ({data:{raiz,redescubrir}})=>{
  const encoder=new TextEncoder(), decoder=new TextDecoder();
  const bytes=(s)=>encoder.encode(s);
  let sim=crearFs(raiz), {fs}=sim;
  const f=(op,...args)=>new Promise((resolve,reject)=>fs[op](...args,(e,r)=>e?reject(e):resolve(r)));
  const anterior="apk anterior", siguiente="apk nuevo";
  const ruta="/build/app.apk", temporal="/build/.apkc-test.tmp";
  const archivo=async el=> {
    const dir=await raiz.getDirectoryHandle("build");
    const fh=await dir.getFileHandle(el);
    return (await fh.getFile()).text();
  };
  const leerFd=async fd=>{
    const buf=new Uint8Array(64);
    const len=await f("read",fd,buf,0,buf.length,0);
    return decoder.decode(buf.subarray(0,len));
  };
  const verificar=(a,b,msg)=>{if(a!==b)throw Error(msg+": "+JSON.stringify({a,b}));};
  try {
    await f("mkdir","/build",0o755);
    for(const [nombre,texto] of [[ruta,anterior],[temporal,siguiente]]) {
      const fd=await f("open",nombre,N.O_CREAT|N.O_WRONLY,0o644);
      const b=bytes(texto); await f("write",fd,b,0,b.length,0); await f("close",fd);
    }
    if(redescubrir){sim=crearFs(raiz);fs=sim.fs;await sim.sincronizar();}
    const lectura=await f("open",ruta,N.O_RDONLY,0);
    try {
      verificar(await leerFd(lectura),anterior,"lector inicial");
      await f("rename",temporal,ruta);
      verificar(await archivo("app.apk"),siguiente,"reemplazo mientras el lector vive");
      verificar(await leerFd(lectura),anterior,"el descriptor mantiene la versión que abrió");
    } finally { await f("close",lectura); }
    verificar(await archivo("app.apk"),siguiente,"cerrar el lector no repone bytes anteriores");
    try { await archivo(".apkc-test.tmp"); throw Error("temporal no retirado"); }
    catch(e){ if(e.name!=="NotFoundError") throw e; }
    postMessage({ok:true});
  } catch(e){postMessage({ok:false,nombre:e.name,mensaje:e.message});}
};
`;
(async()=>{
  const modulo=readFileSync(join(process.argv[2],"fs-fragmento.js"));
  const server=createServer((req,res)=>{
    res.setHeader("Cross-Origin-Opener-Policy","same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
    if(req.url==="/fs-fragmento.js"||req.url==="/worker.js"){
      res.setHeader("Content-Type","text/javascript");
      return res.end(req.url==="/worker.js"?worker:modulo);
    }
    res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>OPFS</title>");
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME});
    const p=await browser.newPage();await p.goto("http://127.0.0.1:"+server.address().port);
    const resultados=[];
    for(const redescubrir of [false,true]) resultados.push(await p.evaluate(async redescubrir=>{
      const raiz=await navigator.storage.getDirectory();
      const prueba=await raiz.getDirectoryHandle(redescubrir?"redescubierto":"nuevo",{create:true});
      const w=new Worker("/worker.js",{type:"module"});
      try {
        return await new Promise((resolve,reject)=>{
          const t=setTimeout(()=>reject(Error("worker no respondió")),15000);
          w.onmessage=e=>{clearTimeout(t);resolve(e.data);};
          w.onerror=e=>{clearTimeout(t);reject(Error(e.message));};
          w.postMessage({raiz:prueba,redescubrir});
        });
      } finally {w.terminate();}
    },redescubrir));
    if(resultados.some(r=>!r.ok))throw Error(JSON.stringify({nuevo:resultados[0],redescubierto:resultados[1]}));
    console.log("PASS: reemplazo de APK con lector vivo; cerrar el lector preserva el archivo nuevo");
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
