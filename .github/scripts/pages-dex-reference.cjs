/* Chromium test against real Studio, using only the build's authored APK fixtures. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const http=require('node:http'),{chromium}=require('playwright');
const [siteArg,original,otro,localDex,ajenoDex]=process.argv.slice(2);
const site=fs.realpathSync(siteArg),prefix='/apkc-studio/';
const mime={'.css':'text/css','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.svg':'image/svg+xml','.json':'application/json'};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'||!u.pathname.startsWith(prefix))return res.writeHead(404).end();
  const f=path.resolve(site,u.pathname.slice(prefix.length)||'index.html');
  if(!f.startsWith(site+'/'))return res.writeHead(404).end();
  try {
    const data=fs.readFileSync(f);
    res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream',
      'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
(async()=>{
let b;try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+prefix;
  b=await chromium.launch({executablePath:process.env.CHROME||undefined,args:['--disable-dev-shm-usage','--disable-background-networking']});
  for(const touch of [false,true]){
    const ctx=await b.newContext(touch?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1440,height:1000}});
    await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
    await ctx.addInitScript(()=>{
      const post=Worker.prototype.postMessage;
      window.mensajesDex=[];
      Worker.prototype.postMessage=function(m,...args){
        if(JSON.stringify(m,(k,v)=>ArrayBuffer.isView(v)?null:v).includes('intercambi')||m?.tipo==='metodo-exacto-proyecto')
          mensajesDex.push(m?.tipo);
        return post.call(this,m,...args);
      };
    });
    const p=await ctx.newPage(),errores=[];
    p.on('pageerror',e=>errores.push(e.message));
    await p.goto(url);
    await p.evaluate(async()=>{
      const {mostrar}=await import('./vistas.js');
      mostrar('vista');
      document.getElementById('vista-modo-emulador').click();
    });
    const abrir=async(f)=>p.evaluate(async(a)=>{
      await PREVIA_PANEL.abrirApkSoltada(new File([Uint8Array.from(a)],'fixture.apk',{type:'application/vnd.android.package-archive'}));
    },[...fs.readFileSync(f)]);
    await abrir(original);
    await p.evaluate(async()=>{
      const {modeloActual}=await import("./vista-previa.js");
      const accion=modeloActual()?.raiz?.hijos?.find(n=>/^(?:PULSAR|SUMAR)$/i.test(n.textoDinamico??n.texto));
      if(!accion?.idRef)throw Error("No counter action");
      await PREVIA_PANEL.pulsar(accion.idRef);
    });
    const campo=p.locator('#vista-intercambio-firma');
    const grupo=p.locator('details').filter({has:campo});
    const control=grupo.locator('.previa-busqueda-dex input[type=file]');
    const filtro=grupo.getByRole('searchbox',{name:'Filtrar firmas DEX'});
    const firmas=grupo.getByRole('combobox',{name:'Firmas DEX encontradas'});
    const aviso=grupo.getByRole('status');
    const activar=e=>touch?e.tap():e.click();
    await activar(grupo.locator('summary'));
    const estado=()=>p.evaluate(()=>{const {sesion,instanciasSesion}=PREVIA_PANEL.estado();return {sesion,instanciasSesion,mensajesDex};});
    await p.waitForFunction(()=>PREVIA_PANEL.estado().instanciasSesion===1);
    const antes=await estado();
    assert.equal(antes.instanciasSesion,1);
    await campo.fill('referencia manual');
    await control.setInputFiles(ajenoDex);
    await p.waitForFunction(()=>document.querySelector('details:has(#vista-intercambio-firma) .previa-busqueda-dex [role=status]').textContent.includes('No hay firmas'));
    assert.equal(await campo.inputValue(),'referencia manual');
    await control.setInputFiles({name:'vacio.dex',mimeType:'application/octet-stream',buffer:Buffer.alloc(150)});
    await p.waitForFunction(()=>document.querySelector('details:has(#vista-intercambio-firma) .previa-busqueda-dex [role=status]').textContent.includes('No se pudo leer'));
    assert.equal(await campo.inputValue(),'referencia manual');
    await control.setInputFiles(localDex);
    await filtro.fill('onCreate');
    const metodo=firmas.locator('option').filter({hasText:'onCreate'});
    assert.equal(await metodo.count(),1);
    const firma=await metodo.getAttribute('value');
    assert.match(firma,/^Lcom\/hola\/contador\/.*\/onCreate\(Landroid\/os\/Bundle;\)V$/);
    assert.equal(await campo.inputValue(),'referencia manual');
    await firmas.selectOption(firma);
    assert.equal(await campo.inputValue(),firma);
    assert.equal(await aviso.textContent(),'Referencia copiada. No se aplicó ningún cambio.');
    assert.deepEqual(await estado(),antes);
    await abrir(otro);
    await p.waitForFunction(anterior=>PREVIA_PANEL.estado().sesion!==anterior,antes.sesion);
    assert.equal(await campo.inputValue(),'');
    assert.equal(await firmas.locator('option').count(),1);
    assert.deepEqual((await estado()).mensajesDex,[]);
    assert.deepEqual(errores,[]);
    console.log('STUDIO_FILES_LOCAL_DEX_METHOD_REFERENCE_ONLY',touch?'touch':'desktop');
    await ctx.close();
  }
} finally {await b?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
