// Run against the exact locally packaged site, not deployed pages:
// CHROME=/path/chrome node benchmark-editor-browser.cjs /path/dist /path/android.jar [medio]
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {extname,resolve,sep}=require("node:path");
const {createHash}=require("node:crypto");
const {performance}=require("node:perf_hooks");
const os=require("node:os");
const {chromium}=require("playwright");

(async()=>{
  const {crearDataset,cuantiles,CONSULTA_BENCH}=await import("./benchmark-editor-fixture.mjs");
  const {CATALOGO_SDK}=await import("../catalogo-sdk.mjs");
  const {indexarEsquemaCodigo}=await import("../esquema-codigo-copia.mjs");
  const dist=await realpath(process.argv[2]), jar=await readFile(process.argv[3]);
  const descriptor=CATALOGO_SDK.porId("google-34");
  assert.equal(jar.length,descriptor.bytes);
  assert.equal(createHash("sha256").update(jar).digest("hex"),descriptor.sha256);
  const perfil=process.argv[4]||"medio", d=crearDataset(perfil);
  const n=Number(process.env.APKC_BENCH_REPETICIONES||20);
  if(!Number.isInteger(n)||n<5||n>100)throw Error("Repeticiones entre 5 y 100.");
  const prefijo="/apkc-studio/", mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",
    ".xml":"application/xml",".css":"text/css",".json":"application/json",".wasm":"application/wasm"};
  const servidor=createServer(async(req,res)=>{
    const ruta=new URL(req.url,"http://127.0.0.1").pathname;
    if(!ruta.startsWith(prefijo))return res.writeHead(404).end();
    const headers={"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"};
    if(ruta===prefijo+"fixture-google34.jar")return res.writeHead(200,{...headers,"Content-Type":"application/octet-stream"}).end(jar);
    const local=resolve(dist,ruta.slice(prefijo.length)||"index.html");
    if(!local.startsWith(dist+sep))return res.writeHead(404).end();
    try{const bytes=await readFile(local);res.writeHead(200,{...headers,"Content-Type":mime[extname(local)]||"application/octet-stream"}).end(bytes);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try{
    navegador=await chromium.launch({executablePath:process.env.CHROME});
    const tactil=!!process.env.APKC_PRUEBA_TACTIL;
    const contexto=await navegador.newContext(tactil?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{viewport:{width:1280,height:900}});
    const url="http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url)?r.continue():r.abort());
    const inicio=await contexto.newPage();
    await inicio.goto(url);await inicio.waitForFunction(()=>navigator.serviceWorker.controller&&!!window.estadoPestana);
    await inicio.getByText("Aquí aparecerán los proyectos que crees, importes o prepares para editar.",{exact:true}).waitFor();
    // Setup excluded from measurement: local synthetic files + exact official SDK.
    const id=await inicio.evaluate(async({archivos,sdk})=>{
      const raiz=await navigator.storage.getDirectory();
      const escribir=async(r,v)=>{const partes=r.split("/");let dir=raiz;
        for(const x of partes.slice(0,-1))dir=await dir.getDirectoryHandle(x,{create:true});
        const w=await (await dir.getFileHandle(partes.at(-1),{create:true})).createWritable();
        await w.write(v);await w.close();};
      for(const [r,s] of Object.entries(archivos))await escribir("proyecto/"+r,s);
      await escribir(sdk,(await (await fetch("./fixture-google34.jar")).arrayBuffer()));
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const {prepararProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const registro=await abrirRegistroCopias();
      try{
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"benchmark"});
        const t=await copia.preparar({nombre:"Benchmark sintético",build:{minSdk:21,targetSdk:34,compileSdk:34}});
        const fuente=(await copia.confirmar(t)).identidad.id;
        return (await prepararProyectoEditable(fuente)).identidad.id;
      }finally{registro.cerrar();}
    },{archivos:d.archivos,sdk:CATALOGO_SDK.rutaCanonica(descriptor).slice(1)});
    console.error("Preparación OPFS completa",perfil,d.estadisticas.archivos);
    const pagina=await contexto.newPage();await pagina.goto(url+"editor-copia.html#"+id);
    const campo=pagina.locator("#texto"), selector=pagina.locator("#archivos");
    await campo.waitFor({state:"visible"});
    await pagina.getByText("Compilar APK de prueba",{exact:true}).click();
    await pagina.getByText("Se compilan solo los cambios guardados.",{exact:true}).waitFor();
    await contexto.setOffline(true);
    const tap=b=>tactil?b.tap():b.click();
    const click=id=>tap(pagina.locator("#"+id));
    const esperar=()=>pagina.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    const elegir=async r=>{await selector.selectOption(r);await esperar();};
    const normalizar=s=>s.replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
    const rutaJava="src/com/benchmark/Clase000.java", rutaXml="res/layout/layout_000.xml";
    const fuenteJava=normalizar(d.archivos[rutaJava]), fuenteXml=normalizar(d.archivos[rutaXml]);
    const cantidadJava=indexarEsquemaCodigo(fuenteJava,rutaJava).simbolos.length;
    const cantidadXml=indexarEsquemaCodigo(fuenteXml,rutaXml).simbolos.length;
    // Capture actual event time inside Chromium (excludes CDP call overhead).
    // Completion means the expected DOM state exists, not merely a timer.
    // This does not claim paint/presentation latency or physical input lag.
    async function medirEvento({objetivo,evento,tipo,esperado},accion) {
      await pagina.evaluate(({objetivo,evento,tipo,esperado})=>{
        const el=id=>document.getElementById(id);
        let resolver, rechazar, inicio, obser, plazo, sondeo;
        window.__benchMedicion=new Promise((res,rej)=>{resolver=res;rechazar=rej;});
        // Avoid unhandled rejection while Playwright finishes the action.
        window.__benchMedicion.catch(()=>{});
        const limpiar=()=>{obser?.disconnect();clearTimeout(plazo);clearInterval(sondeo);};
        const listo=()=>{
          if(tipo==="navegar")return el("archivos").value===esperado.ruta&&!el("archivos").disabled&&!el("texto").hidden&&el("texto").value===esperado.texto;
          if(tipo==="buscar")return el("estado-buscar-texto-copia").textContent.startsWith(esperado+" coincidencias.");
          if(tipo==="esquema")return el("dialogo-esquema-copia").open&&el("simbolos-esquema-copia").children.length===esperado;
          if(tipo==="completar")return el("dialogo-completar-copia").open&&[...el("lista-completar-copia").querySelectorAll("button")].some(b=>b.textContent.startsWith(esperado));
          if(tipo==="editar")return el("texto").value===esperado&&!el("guardar").disabled;
          return false;
        };
        const comprobar=()=>{if(inicio!==undefined&&listo()){
          const fin=performance.now();limpiar();resolver(fin-inicio);
        }};
        plazo=setTimeout(()=>{limpiar();rechazar(Error("No llegó el evento "+evento+" para "+tipo));},30000);
        el(objetivo).addEventListener(evento,()=>{
          clearTimeout(plazo);
          inicio=performance.now();obser=new MutationObserver(comprobar);
          obser.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});
          sondeo=setInterval(comprobar,4);
          queueMicrotask(comprobar);
          plazo=setTimeout(()=>{limpiar();rechazar(Error("DOM no alcanzó condición "+tipo));},30000);
        },{capture:true,once:true});
      },{objetivo,evento,tipo,esperado});
      const t=performance.now();await accion();const ui=await pagina.evaluate(()=>window.__benchMedicion);
      return {ui,host:performance.now()-t};
    }
    async function serie(fn,calentar=3) {
      for(let i=0;i<calentar;i++)await fn(i);
      const ui=[],host=[];
      for(let i=0;i<n;i++){const m=await fn(i);ui.push(m.ui);host.push(m.host);}
      return {eventoADom:cuantiles(ui),automatizacion:cuantiles(host)};
    }
    const r={version:1,perfil:{...d.estadisticas,sha256Fixture:createHash("sha256").update(JSON.stringify(d.archivos)).digest("hex")},navegador:await navegador.version(),cpu:os.cpus()[0]?.model,
      sistema:process.platform,arch:process.arch,tactil,viewport:pagina.viewportSize(),repeticiones:n,
      sdk:{id:descriptor.id,revision:descriptor.revision,bytes:jar.length,sha256:descriptor.sha256},
      alcance:"Chromium headless, OPFS local, sitio empaquetado y contexto offline. eventoADom = evento capturado a condición DOM; automatizacion = incluye Playwright/CDP. Sin medición de paint ni latencia física.",
      estado:"medido",mediciones:{}};
    const navegacion=async(i,destino)=>medirEvento({objetivo:"archivos",evento:"change",tipo:"navegar",
      esperado:{ruta:destino,texto:normalizar(d.archivos[destino])}},()=>selector.selectOption(destino));
    r.mediciones.navegacionPrimera=await navegacion(0,rutaJava);
    await elegir(rutaXml);
    r.mediciones.navegacionCaliente=await serie(async i=>{
      const destino=await selector.inputValue()===rutaJava?rutaXml:rutaJava;return navegacion(i,destino);
    });
    console.error("Navegación medida");
    const buscar=async(q,esperado)=>{
      await click("buscar-texto-copia");
      await pagina.locator("#consulta-texto-copia").fill(q);
      const m=await medirEvento({objetivo:"form-buscar-texto-copia",evento:"submit",tipo:"buscar",esperado},
        ()=>tap(pagina.locator("#form-buscar-texto-copia button[type=submit]")));
      const estado=await pagina.locator("#estado-buscar-texto-copia").textContent();
      await click("cerrar-buscar-texto-copia");return {...m,estado};
    };
    const resultados=perfil==="cota"?0:1;
    r.mediciones.busquedaPrimera=await buscar(CONSULTA_BENCH,resultados);
    r.mediciones.busquedaCaliente=await serie(()=>buscar(CONSULTA_BENCH,resultados),2);
    console.error("Búsqueda medida");
    for(const [k,ruta,cantidad] of [["Java",rutaJava,cantidadJava],["XML",rutaXml,cantidadXml]]){
      await elegir(ruta);
      r.mediciones["esquema"+k]=await serie(async()=>{
        const m=await medirEvento({objetivo:"esquema-copia",evento:"click",tipo:"esquema",esperado:cantidad},()=>click("esquema-copia"));
        await click("cerrar-esquema-copia");return m;
      });
    }
    console.error("Esquemas medidos");
    await elegir(rutaJava);
    r.mediciones.edicion=await serie(async i=>{
      await campo.evaluate(e=>{e.focus({preventScroll:true});e.setSelectionRange(e.value.length,e.value.length);});
      const sufijo="\n// edición sintética "+i;
      const m=await medirEvento({objetivo:"texto",evento:"input",tipo:"editar",esperado:fuenteJava+sufijo},
        ()=>pagina.keyboard.insertText(sufijo));
      await click("deshacer");assert.equal(await campo.inputValue(),fuenteJava);return m;
    });
    // Actual SDK verified by editor on every opening; distinguish initial and
    // steady-state requests, do not claim that warm skips the OPFS hash.
    console.error("Edición medida");
    await campo.fill("android.widget.TextView.setTe");
    const completar=async(esperado,conSdk=true)=>{
      await campo.evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));
      const m=await medirEvento({objetivo:"completar-copia",evento:"click",tipo:"completar",esperado},()=>click("completar-copia"));
      const nota=await pagina.locator("#estado-completar-copia").textContent();
      if(conSdk)assert.match(nota,/Google.*API 34/i);else assert.doesNotMatch(nota,/Google.*API 34/i);await click("cerrar-completar-copia");return m;
    };
    r.mediciones.completadoMetodoPrimero=await completar("setText");
    r.mediciones.completadoMetodoCaliente=await serie(()=>completar("setText"),2);
    await campo.fill("TextVie");
    r.mediciones.completadoClaseCaliente=await serie(()=>completar("TextView"),2);
    await elegir(rutaXml);
    await campo.fill('<TextView android:text="@string/bench_l');
    r.mediciones.completadoXmlPrimero=await completar("bench_label",false);
    r.mediciones.completadoXmlCaliente=await serie(()=>completar("bench_label",false),2);
    const integridad=await pagina.evaluate(async({id,rutas,sdk})=>{
      const root=await navigator.storage.getDirectory(), huellas={};
      for(const ruta of [...rutas.map(r=>"proyectos/"+id+"/"+r),sdk]){
        const p=ruta.split("/");let dir=root;
        for(const x of p.slice(0,-1))dir=await dir.getDirectoryHandle(x);
        const datos=await (await (await dir.getFileHandle(p.at(-1))).getFile()).arrayBuffer();
        huellas[ruta]=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",datos)),x=>x.toString(16).padStart(2,"0")).join("");
      }
      return huellas;
    },{id,rutas:[rutaJava,rutaXml],sdk:CATALOGO_SDK.rutaCanonica(descriptor).slice(1)});
    for(const ruta of [rutaJava,rutaXml])assert.equal(integridad["proyectos/"+id+"/"+ruta],
      createHash("sha256").update(d.archivos[ruta]).digest("hex"));
    assert.equal(integridad[CATALOGO_SDK.rutaCanonica(descriptor).slice(1)],descriptor.sha256);
    r.integridad={fuentesGuardadas:"2/2 huellas sin cambios",sdk:"huella exacta sin cambios"};
    console.error("Autocompletado Java y XML medido");
    console.log(JSON.stringify(r,null,2));
  }finally{
    await navegador?.close();await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
