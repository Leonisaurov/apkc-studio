const {chromium,devices}=require('playwright'),assert=require('node:assert/strict');
const fs=require('node:fs');
const url=process.argv[2];
const fixture=fs.readFileSync(process.env.BACK_APK).toString('base64');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--no-sandbox']});
try {
for(const touch of [false,true]){
  const context=await browser.newContext(touch?devices['Pixel 5']:{viewport:{width:1440,height:1000}});
  const p=await context.newPage();
  const errors=[]; p.on('pageerror',e=>errors.push(String(e)));
  const act=async s=>{const x=typeof s==='string'?p.locator(s):s; return touch?x.tap():x.click()};
  await p.goto(url);
  await p.waitForFunction(()=>Boolean(window.LAUNCHER) && crossOriginIsolated);
  await p.locator('#plantilla').selectOption('contador');
  await act('#crear-proyecto');
  await p.waitForFunction(()=>/proyecto creado/i.test(document.querySelector('#estado-crear').textContent));
  const vista=p.locator('button[data-vista="vista"]:visible').first();
  await act(vista);
  assert.equal(await p.locator('#vista-modo-emulador, #vista-layout-canvas, #vista-seleccionar-en-emulador').count(),0);
  const back=p.locator('#vista-atras');
  assert.equal(await back.count(),1);
  assert(await back.isDisabled(), 'must not route Back if no Activity is running');
  assert.equal(await back.getAttribute('title'),'Atrás de Android');
  assert.equal(await p.locator('iframe').count(),0);
  assert.equal(await p.evaluate(async()=>typeof (await import('./shared-emulator.mjs')).mountEmulatorControls),'function');
  await p.evaluate(async()=>{window.__panel=(await import('./pestana.js')).PREVIA_PANEL;});
  await p.evaluate(async()=>{window.__testModelo=(await import('./vista-previa.js')).modeloActual;});
  await p.evaluate(data=>{
    const datos=new DataTransfer();
    datos.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],"atras.apk",{type:"application/vnd.android.package-archive"}));
    document.querySelector("#vista-previa").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:datos}));
  },fixture);
  await p.waitForFunction(()=>{
    const m=window.__testModelo();
    return m?.paquete==='com.hola.navega' && m?.actividad?.endsWith('MainActivity') && Boolean(document.querySelector('#vista-previa').__espacio);
  },undefined,{timeout:45000});
  const c=await p.evaluate(async()=>{
    const pp=await import('./previa-panel.js'),vp=await import('./vista-previa.js');
    const l=document.querySelector('#vista-previa');l.scrollIntoView({block:'center'});
    const caja=l.getBoundingClientRect(),ctx=document.createElement('canvas').getContext('2d');
    const e=l.__espacio;
    const escalado=pp.modeloParaFramebuffer(vp.modeloActual(),360,640);
    const modelo=vp.modeloConLineas(ctx,vp.modeloConEjecucion(escalado),e.ancho,e.alto);
    const r=vp.rectsEscalados(modelo,e.ancho,e.alto,null,Number(l.dataset.desplazamiento||0)).find(r=>r.idRef==='id/abrir'||r.idRef==='0x7f010000');
    if(!r) throw Error('Missing Open control');
    const x=caja.left+(r.x+r.ancho/2)*caja.width/e.ancho, y=caja.top+(r.y+r.alto/2+(l.__bajada||0))*caja.height/e.alto;
    return {x,y,hit:document.elementFromPoint(x,y)?.id};
  });
  assert.equal(c.hit,'vista-previa');
  if(touch) await p.touchscreen.tap(c.x,c.y); else await p.mouse.click(c.x,c.y);
  await p.waitForFunction(()=> window.__testModelo()?.actividad?.endsWith('SegundaActivity'));
  assert(await back.isEnabled());
  const prev=await p.evaluate(()=>[location.href,history.length,history.state,window.__panel.idSesion()]);
  await act('#vista-atras');
  await p.waitForFunction(()=>{
    const m=window.__testModelo();
    return m?.actividad?.endsWith('SegundaActivity') && JSON.stringify(m).includes('Android recibió Atrás');
  });
  await act('#vista-atras');
  await p.waitForFunction(()=>{
    const m=window.__testModelo();
    return m?.paquete==='com.hola.navega' && m?.actividad?.endsWith('MainActivity');
  });
  assert.deepEqual(await p.evaluate(()=>[location.href,history.length,history.state,window.__panel.idSesion()]),prev);
  const vuelta=await p.evaluate(async()=>{
    const m=window.__testModelo();
    return {paquete:m.paquete,actividad:m.actividad,hijos:m.raiz.hijos.map(n=>[n.texto,n.textoDinamico])};
  });
  console.log('back return',touch,vuelta);
  assert.equal(JSON.stringify(vuelta).includes('Pulsos: 1'),true);
  await act('#vista-energia');
  assert(await back.isDisabled(),'Back must not be active with emulator powered off');
  assert.deepEqual(errors,[]);
  console.log('PAGES_STUDIO_SHARED_BACK_ACTIVITY_HISTORY_OK',touch?'touch':'desktop');
  await context.close();
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
