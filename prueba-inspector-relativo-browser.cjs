const assert=require('node:assert/strict');
const {createServer}=require('node:http');const {readFile,realpath}=require('node:fs/promises');const {resolve,sep,extname}=require('node:path');const {chromium}=require('playwright');
(async()=>{
 const dist=await realpath(process.argv[2]),prefix='/apkc-studio/',touch=!!process.env.APKC_PRUEBA_TACTIL,mime={'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.wasm':'application/wasm'};
 const s=createServer(async(q,r)=>{const p=new URL(q.url,'http://localhost').pathname;if(!p.startsWith(prefix))return r.writeHead(404).end();const f=resolve(dist,p.slice(prefix.length)||'index.html');if(!f.startsWith(dist+sep))return r.writeHead(404).end();try{const bytes=await readFile(f);r.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}).end(bytes);}catch{r.writeHead(404).end();}});
 await new Promise(r=>s.listen(0,'127.0.0.1',r));let b;
 try{
  b=await chromium.launch({executablePath:process.env.CHROME});const ctx=await b.newContext(touch?{viewport:{width:390,height:720},hasTouch:true,isMobile:true}:{}),url='http://127.0.0.1:'+s.address().port+prefix;
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(url);await p.waitForFunction(()=>navigator.serviceWorker.controller&&crossOriginIsolated);
  const ns='http://schemas.android.com/apk/res/android',layout=`<LinearLayout xmlns:a="${ns}" a:layout_width="match_parent" a:layout_height="match_parent" a:orientation="vertical" a:background="#ffffff"><TextView a:layout_width="40dp" a:layout_height="44dp" a:background="#ff0000" a:text="X"/></LinearLayout>`,manifest=`<manifest xmlns:a="${ns}" package="com.ejemplo.relativo"><uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application a:supportsRtl="true"/></manifest>`;
  const id=await p.evaluate(async({layout,manifest})=>{const {crearProyectoEditablePlantilla}=await import('./proyecto-editable-opfs.mjs');const {identidad}=await crearProyectoEditablePlantilla({nombre:'Relativo fixture',paquete:'com.ejemplo.relativo',plantilla:'hola',api:34});const root=await navigator.storage.getDirectory();async function escribir(ruta,valor){const parts=('proyectos/'+identidad.id+'/'+ruta).split('/');let d=root;for(const n of parts.slice(0,-1))d=await d.getDirectoryHandle(n,{create:true});const h=await d.getFileHandle(parts.at(-1),{create:true}),w=await h.createWritable();await w.write(valor);await w.close();}await escribir('AndroidManifest.xml',manifest);await escribir('res/layout/main.xml',layout);return identidad.id;},{layout,manifest});
  await p.goto(url+'editor-copia.html#'+id);await p.locator('#archivos').waitFor();await p.locator('#archivos').selectOption('res/layout/main.xml');await p.waitForFunction(()=>document.querySelector('#texto')?.value.includes('TextView')&&!document.querySelector('#archivos').disabled);
  await ctx.setOffline(true);const press=loc=>touch?loc.tap():loc.click();await press(p.locator('#abrir-diseno-copia'));const canvas=p.locator('#lienzo-diseno-copia');await canvas.waitFor();const panel=p.locator('#panel-inspector-copia');await panel.waitFor();if(!await panel.evaluate(e=>e.open))await press(panel.locator('summary'));
  const tree=p.getByRole('list',{name:'Componentes del layout'}),select=p.locator('#propiedad-layout-copia'),field=p.locator('#ancho-layout-copia'),form=p.locator('#editar-ancho-copia');
  const edit=async(k,v)=>{await select.selectOption(k);await field.fill(v);await press(form.locator('button[type=submit]'));};
  await press(tree.getByRole('button',{name:'Raíz · LinearLayout',exact:true}));
  await edit('android:layoutDirection','locale');await p.locator('#estado-ancho-copia').getByText(/no es un valor válido/).waitFor();assert.equal(await p.locator('#texto').inputValue(),layout);
  await edit('android:layoutDirection','rtl');await p.waitForFunction(()=>document.querySelector('#texto').value.includes('a:layoutDirection="rtl"'));
  await press(tree.getByRole('button',{name:'Componente 1 · TextView',exact:true}));
  await edit('android:layout_marginEnd','20dp');await p.waitForFunction(()=>document.querySelector('#texto').value.includes('a:layout_marginEnd="20dp"'));
  const point=(x,y)=>canvas.evaluate((c,{x,y})=>Array.from(c.getContext('2d').getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data),{x,y});
  const expected=layout.replace('<LinearLayout ','<LinearLayout ').replace(' a:background="#ffffff">',' a:background="#ffffff" a:layoutDirection="rtl">').replace(' a:text="X"/>',' a:text="X" a:layout_marginEnd="20dp"/>');
  assert.equal(await p.locator('#texto').inputValue(),expected);
  // The border of the red child moves to x=20 in RTL, independent of the glyph.
  await p.waitForFunction(()=>{const c=document.querySelector('#lienzo-diseno-copia');const a=c.getContext('2d').getImageData(Math.round(5*c.width/360),Math.round(30*c.height/640),1,1).data;const d=c.getContext('2d').getImageData(Math.round(25*c.width/360),Math.round(30*c.height/640),1,1).data;return a[0]===255&&a[1]===255&&d[0]===255&&d[1]===0;});
  await edit('android:paddingStart','6dp');await p.waitForFunction(()=>document.querySelector('#texto').value.includes('a:paddingStart="6dp"'));
  await edit('android:textAlignment','viewStart');await p.waitForFunction(()=>document.querySelector('#texto').value.includes('a:textAlignment="viewStart"'));
  const actual=await p.locator('#texto').inputValue();assert.ok(actual.includes('a:paddingStart="6dp"')&&actual.includes('a:textAlignment="viewStart"'));
  const disk=await p.evaluate(async id=>{let d=await navigator.storage.getDirectory();for(const n of ['proyectos',id,'res','layout'])d=await d.getDirectoryHandle(n);return (await (await d.getFileHandle('main.xml')).getFile()).text();},id);assert.equal(disk,layout);
  console.log(JSON.stringify({touch,result:'PASS real inspector: invalid locale rejected; explicit RTL, relative margin/padding and alignment, exact draft + moved pixel, saved XML untouched'}));
 }finally{await b?.close();await new Promise(r=>s.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
