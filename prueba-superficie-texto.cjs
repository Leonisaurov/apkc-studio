// Browser integration oracle: deterministic delayed guest transport, real trusted input/clicks.
// Actual APK transport is separately qualified by the radio guest/lab gates.
const assert=require("node:assert/strict"),{createServer}=require("node:http"),{readFile}=require("node:fs/promises"),{resolve,sep}=require("node:path");
const {chromium,firefox,webkit}=require("playwright");
const root=__dirname;
const html='<!doctype html><meta charset="utf-8"><style>body{margin:0;display:flex;gap:20px}canvas{display:block;width:320px;height:260px}canvas[hidden],input[hidden]{display:none}input{position:fixed;box-sizing:border-box}</style><div id="a"></div><div id="b"></div><script type="module" src="/fixture.mjs"></script>';
const fixture=`
import {montarSuperficieAndroid} from './android-superficie.mjs';
window.experimento={};
for(const clave of ['a','b']){
 const ordenes=[];let valor="",sesion="",modo="normal";
 const modelo=()=>({paquete:'fixture.app',actividad:'Main',valor,modo});
 const boxes=m=>{
   const w=m.valor.length>5?200:80;
   return [{idRef:"0x7f010001",id:"id/text",tipo:"EditText",texto:m.valor,pista:"Type here",x:0,y:0,ancho:w,alto:32,colorTexto:"#000",campoFondo:"#fff",colorPista:"#777",escala:1,tamanoDp:14},
      {idRef:"0x7f010002",x:w,y:0,ancho:72,alto:32,identidad:"send"},
      {idRef:"id/list:0",x:0,y:64,ancho:80,alto:32},
      {idRef:"0x7f010003",x:80,y:64,ancho:80,alto:32,identidad:m.modo==="changed"&&m.valor?"new":"old"}];
 };
 const api=montarSuperficieAndroid(document.getElementById(clave),{
   clave,obtenerReferencia:()=>({ruta:"/app.apk"}),
   transporte:{
    async abrir(o){valor="";sesion=o.sesion;return modelo();},
    async orden(o){ordenes.push([o.accion,o.datos,o.sesion]);if(o.accion==="escribir"){
      await new Promise(r=>setTimeout(r,250));valor=o.datos.texto;
    }return modelo();},
    async cerrar(){}
   },
   pintar(c,m){return {ancho:320,alto:260,modelo:m,rects:boxes(m)};},
   camposTexto:d=>d.rects.filter(r=>r.tipo==="EditText"),
   vistaEnPunto:(d,x,y)=>d.rects.find(r=>r.tipo!=="EditText"&&x>=r.x&&x<r.x+r.ancho&&y>=r.y&&y<r.y+r.alto)?.idRef,
   identidadPulsable:(d,id)=>d.rects.find(r=>r.idRef===id)?.identidad||null
 });
 window.experimento[clave]={api,ordenes,modo:m=>modo=m};
}
`;
const server=createServer(async(q,r)=>{
 const url=new URL(q.url,"http://localhost"),p=url.pathname;
 if(p==="/")return r.writeHead(200,{"Content-Type":"text/html"}).end(html);
 if(p==="/fixture.mjs")return r.writeHead(200,{"Content-Type":"text/javascript"}).end(fixture);
 const f=resolve(root,p.slice(1));if(!f.startsWith(root+sep)||!/\.mjs$/.test(f))return r.writeHead(404).end();
 try{return r.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(f));}catch{return r.writeHead(404).end();}
});
(async()=>{
 await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
 const motor=process.env.APKC_BROWSER||"chromium";
 let browser;
 try {
  browser=await {chromium,firefox,webkit}[motor].launch({headless:true,...(process.env.APKC_BROWSER_EXE?{executablePath:process.env.APKC_BROWSER_EXE}:{})});
  const p=await browser.newPage({viewport:{width:900,height:540}});
  await p.goto("http://127.0.0.1:"+server.address().port+"/");
  const tap=(k,x,y)=>p.locator("#"+k+" canvas").click({position:{x,y}});
  const input=k=>p.locator("#"+k+" input");
  const orders=k=>p.evaluate(k=>window.experimento[k].ordenes,k);
  const waitN=(k,n)=>p.waitForFunction(([k,n])=>window.experimento[k].ordenes.length===n&& !window.experimento[k].api.estado().ocupada,[k,n]);
  for(const k of ["a","b"])await p.locator("#"+k).getByRole("button",{name:"Abrir APK"}).click();
  await tap("a",12,15);
  assert.equal(await input("a").getAttribute("placeholder"),"Type here");
  assert.equal(await input("a").inputValue(),"");
  await input("a").fill("a long message");
  await tap("a",110,15); // static Send moves from x80 to x200 once write returns
  await waitN("a",2);
  assert.deepEqual((await orders("a")).map(x=>x.slice(0,2)),[["escribir",{vista:"0x7f010001",texto:"a long message"}],["pulsar",{vista:"0x7f010002"}]]);
  await tap("a",12,15);await input("a").fill("");
  await tap("a",230,15); // old x200 button moves to x80 when value clears
  await waitN("a",4);
  assert.equal((await orders("a"))[2][1].texto,"");
  assert.equal((await orders("a"))[3][1].vista,"0x7f010002");
  // A synthetic list index does not acquire authority over a new row after edit.
  await tap("a",12,15);await input("a").fill("new row");
  await tap("a",20,80);await waitN("a",5);
  assert.equal((await orders("a")).length,5);
  // A static ID whose action label changes is also not replayed.
  await p.evaluate(()=>window.experimento.a.modo("changed"));
  await tap("a",12,15);await input("a").fill("another row");
  await tap("a",100,80);await waitN("a",6);
  assert.equal((await orders("a")).length,6);
  // Composition events are simulated; assert no interim guest RPC and exact final string.
  await tap("b",10,15);
  await input("b").evaluate(e=>{e.dispatchEvent(new CompositionEvent("compositionstart",{data:""}));e.value="に";e.dispatchEvent(new InputEvent("input",{data:"に",isComposing:true}));});
  await p.waitForTimeout(400);assert.equal((await orders("b")).length,0);
  await input("b").evaluate(e=>{e.value="日本語";e.dispatchEvent(new CompositionEvent("compositionend",{data:"日本語"}));});
  await waitN("b",1);
  assert.deepEqual((await orders("b"))[0].slice(0,2),["escribir",{vista:"0x7f010001",texto:"日本語"}]);
  await input("b").fill("discard on hide");
  await p.evaluate(()=>window.experimento.b.api.visible(false));
  await p.waitForTimeout(400);assert.equal((await orders("b")).length,1);
  await p.evaluate(()=>window.experimento.b.api.visible(true));
  await tap("b",10,15);assert.equal(await input("b").inputValue(),"日本語");
  await p.evaluate(()=>Promise.all(Object.values(window.experimento).map(x=>x.api.dispose())));
  assert.equal(await p.locator("canvas").count(),0);
  console.log("PASS",motor,"old static tap, clear, stale list/changed action rejected, composition deferred, sessions isolated, hide/dispose");
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
