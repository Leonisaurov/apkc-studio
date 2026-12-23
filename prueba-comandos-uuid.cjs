const assert=require('node:assert/strict'),{createServer}=require('node:http'),{readFile}=require('node:fs/promises'),{resolve,sep,extname}=require('node:path'),{chromium}=require('playwright');
const root=resolve(__dirname),mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json'};
(async()=>{
 const server=createServer(async(req,res)=>{
   const rel=new URL(req.url,'http://localhost').pathname.slice(1),headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
   if(rel==='control.html')return res.writeHead(200,{...headers,'Content-Type':'text/html'}).end('<!doctype html><title>Control comandos</title>');
   const f=resolve(root,rel);if(!f.startsWith(root+sep)||!mime[extname(f)])return res.writeHead(404).end();
   try{res.writeHead(200,{...headers,'Content-Type':mime[extname(f)]}).end(await readFile(f));}catch{res.writeHead(404).end();}
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-background-networking']});
  const url='http://127.0.0.1:'+server.address().port+'/',touch=process.env.APKC_PRUEBA_TACTIL==='1';
  const ctx=await browser.newContext({viewport:touch?{width:360,height:640}:{width:1366,height:900},isMobile:touch,hasTouch:touch}),errors=[],external=[];
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():(external.push(r.request().url()),r.abort()));
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(url+'control.html');
  const ids=await p.evaluate(async()=>{
    const {zipDelArbol}=await import('./proyecto.js'),{importarProyectoEditableZip}=await import('./proyecto-editable-opfs.mjs');
    const enc=s=>new TextEncoder().encode(s),out=[];
    for(const n of ['uno','dos']){const m=`<manifest package="org.apkc.${n}" xmlns:android="http://schemas.android.com/apk/res/android"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application/></manifest>`;
      out.push((await importarProyectoEditableZip(new Blob([zipDelArbol([['AndroidManifest.xml',enc(m)],['res/raw/a.txt',enc(n+' A')],['res/raw/b.txt',enc(n+' B')]])]),{nombre:n,api:34})).identidad.id);}
    return out;
  });
  const pages=[];for(const id of ids){const e=await ctx.newPage();e.on('pageerror',x=>errors.push(x.message));await e.goto(url+'editor-copia.html#'+id);await e.waitForFunction(()=>!document.querySelector('#archivos').disabled);pages.push(e);}
  const [e,f]=pages,press=q=>touch?q.tap():q.click(),dlg=e.locator('#dialogo-comandos-copia'),q=e.locator('#buscar-comando-copia'),field=e.locator('#texto');
  async function select(page,rel,expected){await page.locator('#archivos').selectOption(rel);await page.waitForFunction(({rel,expected})=>!document.querySelector('#archivos').disabled&&document.querySelector('#archivos').value===rel&&document.querySelector('#texto').value===expected,{rel,expected});}
  await select(e,'res/raw/a.txt','uno A');await select(e,'res/raw/b.txt','uno B');await select(f,'res/raw/b.txt','dos B');
  await field.focus();await e.keyboard.press('Control+Shift+P');await dlg.waitFor();assert.equal(await q.evaluate(x=>x===document.activeElement),true);
  assert.equal(await dlg.evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);await e.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});assert.equal(await field.evaluate(x=>x===document.activeElement),true);
  // IME keyboard must not open the palette. A real existing modal owns shortcuts.
  await field.evaluate(x=>x.dispatchEvent(new KeyboardEvent('keydown',{key:'P',ctrlKey:true,shiftKey:true,isComposing:true,bubbles:true,cancelable:true})));
  assert.equal(await dlg.evaluate(x=>x.open),false);
  await press(e.locator('#abrir-archivo-rapido'));await e.locator('#buscador-archivos').waitFor();await e.keyboard.press('Control+Shift+P');assert.equal(await dlg.evaluate(x=>x.open),false);await e.keyboard.press('Escape');await e.locator('#buscador-archivos').waitFor({state:'hidden'});
  await field.fill('uno B editado');await e.waitForFunction(()=>!document.querySelector('#guardar').disabled);
  await press(e.locator('#comandos-copia'));await dlg.waitFor();await q.fill('Ejecutar APK');assert.equal(await e.locator('[id="comando-copia-proyecto.ejecutar"]').getAttribute('aria-disabled'),'true');await q.press('Enter');assert.equal(await dlg.evaluate(x=>x.open),true);
  await q.fill('Guardar archivo');const save=e.locator('[id="comando-copia-editor.guardar"]');assert.equal(await save.getAttribute('aria-disabled'),'false');
  if(touch)await press(save);else await q.press('Enter');await dlg.waitFor({state:'hidden'});await e.waitForFunction(()=>document.querySelector('#guardar').disabled&&document.querySelector('#estado').textContent.includes('Guardado'));
  await select(e,'res/raw/a.txt','uno A');await select(e,'res/raw/b.txt','uno B editado');assert.equal(await f.locator('#texto').inputValue(),'dos B');
  await e.reload();await e.waitForFunction(()=>!document.querySelector('#archivos').disabled);await select(e,'res/raw/b.txt','uno B editado');
  await press(e.locator('#comandos-copia'));await dlg.waitFor();await q.fill('Abrir archivo rápido');await q.press('Enter');await e.locator('#buscador-archivos').waitFor();await e.keyboard.press('Escape');await e.locator('#buscador-archivos').waitFor({state:'hidden'});
  assert.equal(await e.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS UUID command palette: live guards, IME/other modal, Escape focus, save exact active document, second UUID untouched, reload, quick open; touch='+touch);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
