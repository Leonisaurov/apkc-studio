// Use CHROME=/path/to/chromium node prueba-accesibilidad-dialogos-copia.cjs /path/to/packaged-site
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  const prefijo = "/apkc-studio/";
  const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".xml":"application/xml", ".css":"text/css", ".json":"application/json", ".wasm":"application/wasm" };
  const servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://127.0.0.1").pathname;
    if (!ruta.startsWith(prefijo)) return res.writeHead(404).end();
    const local = resolve(dist, ruta.slice(prefijo.length) || "index.html");
    if (!local.startsWith(dist+sep)) return res.writeHead(404).end();
    try {
      const bytes=await readFile(local);
      res.writeHead(200, {
        "Content-Type": mime[extname(local)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin", "Cross-Origin-Embedder-Policy":"require-corp",
      }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try {
    navegador = await chromium.launch({executablePath:process.env.CHROME});
    const contexto = await navegador.newContext(process.env.APKC_PRUEBA_TACTIL ?
      {viewport:{width:390,height:720},hasTouch:true,isMobile:true} : {});
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    const errores=[], externas=[];
    contexto.on("page",p=>p.on("pageerror",e=>errores.push(e.message)));
    await contexto.route("**/*",r=>{
      if(r.request().url().startsWith(url))return r.continue();
      externas.push(r.request().url());return r.abort();
    });
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    // Fixture only, created through the existing copy contract after the worker
    // has mounted the normal application origin.
    const id="abcdefde-abcd-4abc-8abc-000000000001";
    await a.evaluate(async id=>{
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const d=await navigator.storage.getDirectory();
      const raiz=await d.getDirectoryHandle("proyecto",{create:true});
      const f=await raiz.getFileHandle("AndroidManifest.xml",{create:true});
      const w=await f.createWritable();
      await w.write('<manifest package="com.ejemplo.app" xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>');
      await w.close();
      const registro=await abrirRegistroCopias();
      try {
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture",generarId:()=>id});
        await copia.confirmar(await copia.preparar({nombre:"Prueba de accesibilidad",build:{minSdk:21,targetSdk:34,compileSdk:34}}));
      } finally { registro.cerrar(); }
    },id);
    const vista=await contexto.newPage();
    await vista.goto(url+"consulta-copia.html#"+id);
    await vista.getByRole("button",{name:"Abrir copia editable",exact:true}).click();
    await vista.waitForURL(/\/editor-copia\.html#[a-f0-9-]+$/);
    await vista.locator("#texto").waitFor({state:"visible"});
    const samples=[];
    const touch=!!process.env.APKC_PRUEBA_TACTIL;
    const tap=e=>touch?e.tap():e.click();
    for(const [width,height,scheme,rootSize,espaciado="normal"] of [
      [320,640,"light",16],[390,720,"dark",16],[1440,900,"light",16],[320,450,"dark",32],
      [320,450,"dark",32,".12em"]]) {
      await vista.setViewportSize({width,height});
      await vista.emulateMedia({colorScheme:scheme});
      await vista.evaluate(({size,espaciado})=>{
        document.documentElement.style.fontSize=size+"px";
        document.documentElement.style.letterSpacing=espaciado;
      },{size:rootSize,espaciado});
      const perfil={width,height,scheme,rootSize,espaciado,touch};
      const field=vista.locator("#archivos");
      await field.selectOption("AndroidManifest.xml");
      await vista.waitForFunction(()=>!document.querySelector("#archivos").disabled);
      for(const [button,dialog] of [
        ["#abrir-archivo-rapido","#buscador-archivos"],
        ["#buscar-texto-copia","#dialogo-buscar-texto-copia"],
        ["#renombrar-recurso-copia","#dialogo-renombre-copia"],
        ["#ir-linea-copia","#dialogo-linea-copia"],
        ["#ruta-archivo","#dialogo-ruta-archivo"],
        ["#reemplazar-seleccion-copia","#dialogo-reemplazo-copia"],
        ["#esquema-copia","#dialogo-esquema-copia"],
        ["#completar-copia","#dialogo-completar-copia"],
        ["#formato-xml-copia","#dialogo-formato-copia"]]) {
        const opener=vista.locator(button);
        if(button==="#reemplazar-seleccion-copia"){
          await vista.locator("#texto").evaluate(el=>{el.focus();el.setSelectionRange(1,8);el.dispatchEvent(new Event("select"));});
          await opener.waitFor();
          await vista.waitForFunction(()=>!document.querySelector("#reemplazar-seleccion-copia").disabled);
        }
        if(button==="#completar-copia"){
          await vista.locator("#texto").evaluate(el=>{el.focus();el.setSelectionRange(5,5);el.dispatchEvent(new Event("select"));});
          await vista.waitForFunction(()=>!document.querySelector("#completar-copia").disabled);
        }
        assert.equal(await opener.isEnabled(),true,button+" disabled");
        await tap(opener);
        const d=vista.locator(dialog);
        await d.waitFor({state:"visible"});
        const result=await d.evaluate(e=>{
          const b=e.getBoundingClientRect();
          const controls=[...e.querySelectorAll("button,input,textarea,select")].filter(c=>c.getClientRects().length&&!c.disabled);
          const parse=c=>c.match(/\d+/g).slice(0,3).map(Number);
          const lum=c=>parse(c).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
          const cs=getComputedStyle(e),bg=lum(cs.backgroundColor),fg=lum(cs.color);
          return {contrast:(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05),left:b.left,right:b.right,top:b.top,bottom:b.bottom,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,focused:e.contains(document.activeElement),controls:controls.map(c=>({id:c.id||c.textContent.trim(),width:c.getBoundingClientRect().width,height:c.getBoundingClientRect().height}))};
        });
        assert.ok(result.left>=-1 && result.right<=width+1,dialog+" horizontal viewport: "+JSON.stringify(result));
        assert.ok(result.top>=-1 && result.bottom<=height+1,dialog+" vertical viewport");
        assert.ok(result.scrollWidth<=result.clientWidth+1,dialog+" horizontal scroll");
        assert.ok(result.focused,dialog+" initial focus");
        assert.ok(result.contrast>=4.5,dialog+" text contrast");
        for(const c of result.controls) assert.ok(c.height>=44,dialog+" undersized target "+JSON.stringify(c));
        // A native modal may cycle through browser chrome; no in-page focus
        // may fall through to the obscured editor. Test several real Tab presses.
        for(let i=0;i<3;i++){
          await vista.keyboard.press("Tab");
          assert.ok(await d.evaluate(e=>e.contains(document.activeElement)||document.activeElement===document.body),dialog+" modal focus escaped");
        }
        // Focusing the last enabled action in a taller dialog must be possible
        // without forcing the outer page to scroll.
        assert.ok(await d.evaluate(e=>{
          const controles=[...e.querySelectorAll("button:not([disabled])")].filter(c=>c.getClientRects().length);
          const ultimo=controles.at(-1);
          if(!ultimo)return false;
          const y=scrollY;
          ultimo.focus();
          const r=ultimo.getBoundingClientRect(),b=e.getBoundingClientRect();
          return document.activeElement===ultimo && scrollY===y && r.top>=b.top-1 && r.bottom<=b.bottom+1;
        }),dialog+" last action unreachable");
        await vista.keyboard.press("Escape");
        await d.waitFor({state:"hidden"});
        await vista.waitForFunction(()=>!document.querySelector("dialog[open]"));
        const after=await vista.evaluate(()=>document.activeElement?.id);
        assert.ok([button.slice(1),"texto","texto-plegado-copia"].includes(after),dialog+" restoration "+after);
        const pagina=await vista.evaluate(()=>{
          const raiz=document.documentElement, resumen=document.querySelector("#resumen-diagnostico-copia");
          const candidatos=[...document.querySelectorAll("body *")]
            .filter(e=>e.getClientRects().length && !e.closest("[hidden]"))
            .map(e=>{
              const r=e.getBoundingClientRect(), c=getComputedStyle(e);
              return {id:e.id||e.tagName,izquierda:r.left,derecha:r.right,ancho:e.clientWidth,
                contenido:e.scrollWidth,overflowX:c.overflowX};
            }).filter(e=>e.derecha>raiz.clientWidth+1||e.izquierda<-1||
              (e.contenido>e.ancho+1 && e.overflowX==="visible")).slice(0,20);
          return {viewport:innerWidth,ancho:raiz.clientWidth,contenido:raiz.scrollWidth,
            diagnostico:resumen?.getClientRects().length ? {
              ancho:resumen.clientWidth,contenido:resumen.scrollWidth,estado:resumen.textContent
            } : null,candidatos};
        });
        const evidencia=JSON.stringify({perfil,dialog,pagina});
        assert.ok(pagina.contenido<=pagina.viewport+1,dialog+" page overflow "+evidencia);
        assert.ok(pagina.contenido<=pagina.ancho+1,dialog+" horizontal document scroll "+evidencia);
        if(pagina.diagnostico)assert.ok(pagina.diagnostico.contenido<=pagina.diagnostico.ancho+1,
          dialog+" diagnostic title overflow "+evidencia);
        samples.push({ ...perfil,dialog,...result,after,pagina });
      }
    }
    assert.deepEqual(errores,[]);
    assert.deepEqual(externas,[]);
    assert.equal(samples.length,45);
    console.log(JSON.stringify(samples,null,2));
    console.log("PASS: 45 modal/profile pairs, focus/Tab/Escape, dimensions, scroll width and text contrast; root font 32px is text enlargement, not browser zoom");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
