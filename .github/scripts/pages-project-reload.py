#!/usr/bin/env python3
"""Test explicit project resource reload against a packaged Studio site and real WASM.

Usage: python pages-project-reload.py SITE CHROMIUM SDK34_JAR
Supply a locally authorized SDK34 JAR matching the Studio platform dialog.
The test serves the disposable artifacts on loopback and never uploads them.
"""
import functools, hashlib, http.server, sys, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright
if len(sys.argv) != 4:
 raise SystemExit("Usage: python pages-project-reload.py SITE CHROMIUM SDK34_JAR")
site, chrome, jar = sys.argv[1:4]
expected = "6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"
with Path(jar).open("rb") as f:
 if hashlib.file_digest(f, "sha256").hexdigest() != expected:
  raise SystemExit("Expected the exact locally supplied SDK 34 JAR accepted by Studio.")
class H(http.server.SimpleHTTPRequestHandler):
 def do_GET(self):
  self.path=self.path.removeprefix('/apkc-studio')
  super().do_GET()
 def log_message(self,*a):pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=site)) as h,sync_playwright() as p:
 threading.Thread(target=h.serve_forever,daemon=True).start()
 b=p.chromium.launch(executable_path=chrome,args=['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
 ctx=b.new_context(viewport={'width':1500,'height':1000}); page=ctx.new_page(); page.on("pageerror",lambda e:print("PAGE:",str(e),flush=True));page.on("dialog",lambda d:d.accept());page.goto(f'http://127.0.0.1:{h.server_port}/apkc-studio/')
 def poll(x,sec=50):
  stop=time.monotonic()+sec
  while time.monotonic()<stop:
   try:
    v=page.evaluate(x)
    if v:return v
   except Exception as e:
    if 'destroyed' not in str(e):raise
   time.sleep(.06)
  print('debug',page.evaluate("()=>Object.fromEntries(['estado-jar','estado-crear','estado-pestana','previa-render-estado','fichero-abierto','previa-editar-estado','hotswap-firma'].map(x=>[x,document.getElementById(x)?.value||document.getElementById(x)?.textContent]))"),flush=True)
  raise TimeoutError(x)
 poll("()=>!!window.PREVIA_PANEL && !!navigator.serviceWorker.controller")
 page.locator('button[data-vista=crear]:visible').first.click()
 page.locator('#plantilla').select_option('contador')
 page.locator('#crear-proyecto').click()
 poll("()=>/proyecto creado/.test(document.querySelector('#estado-crear').textContent)")
 page.locator('#android-jar').set_input_files(jar)
 page.evaluate("()=>document.querySelector('#usar-android-jar').click()")
 poll("()=>/listo|guardado|verificad[oa]/i.test(document.querySelector('#estado-jar').textContent)")
 page.locator('#alternar-panel').click()
 page.evaluate("""async()=>{const {hospedador}=await import('./pestana.js');const run=hospedador.ejecutar.bind(hospedador);
 window.ho=hospedador;window.build=()=>run(window.argvBuild);
 hospedador.ejecutar=async argv=>{if(argv[0]==='build')window.argvBuild=argv.slice();return run(argv);};
 document.querySelector('#compilar-debug').click();}""")
 poll("async()=>{const {modeloActual}=await import('./vista-previa.js');return !!modeloActual()?.ejecucion;}",95)
 page.locator('#previa-modo-emulador').click()
 current = """async()=>{const m=(await import('./vista-previa.js')).modeloActual();const flatten=n=>n?[n,...(n.hijos||[]).flatMap(flatten)]:[];
 const nodes=flatten(m?.raiz); const total=nodes.find(n=>n.id==='id/total');const button=nodes.find(n=>n.id==='id/pulsar');
 const canvas=document.getElementById('previa-lateral-canvas');
 return {total: total?.textoDinamico??total?.texto,button:button?.idRef, session:PREVIA_PANEL.idSesion(), instances:PREVIA_PANEL.fichaMetodoExacto()?.instancia, rgb:[...canvas.getContext('2d').getImageData(0,0,1,1).data], render:m?.ejecucion?.intercambios};
 }"""
 a=page.evaluate(current); print("initial",a,flush=True)
 assert a['button']
 for n in range(1,3):
  page.evaluate("(id)=>PREVIA_PANEL.pulsar(id)",a['button'])
  assert page.evaluate(current)['total']==f'Pulsos: {n}'
 a=page.evaluate(current)

 boton=page.locator('#previa-actualizar-recursos')
 page.evaluate("""()=>{
   const n=document.getElementById('previa-render-estado'); window.notices=[];
   new MutationObserver(()=>notices.push(n.textContent)).observe(n,{childList:true,characterData:true,subtree:true});
 }""")

 poll("()=>document.querySelector('#previa-actualizar-recursos').disabled===false")
 assert page.evaluate("()=>document.querySelector('#vista-actualizar-recursos').disabled===false")
 r=page.evaluate("""async()=>{
 const xml=await ho.texto('/proyecto/res/layout/main.xml');
 if(!xml?.includes('Pulsar')) throw Error('layout fixture has no button label');
 await ho.escribir('/proyecto/res/layout/main.xml',new TextEncoder().encode(xml.replace('<LinearLayout','<LinearLayout android:background="#680080"')));
 await ho.refrescar('/proyecto/res/layout/main.xml');
 const r=await build();return {codigo:r.codigo,err:r.codigo===0?'':r.consola?.slice(-220)};
 }""")
 assert r['codigo']==0,r
 boton.click()
 poll("()=>notices.includes('Recursos del proyecto actualizados sin reiniciar.')",15)
 ahora=page.evaluate(current)
 assert ahora['session']==a['session'] and ahora['instances']==a['instances']==1 and ahora['total']=='Pulsos: 2' and ahora['rgb']==[104,0,128,255],(a,ahora)
 print('STUDIO_SHARED_RELOAD_BROWSER_COUNTER_LAYOUT_SAME_SESSION_OK',flush=True)
 r=page.evaluate("""async()=>{
 const ruta='/proyecto/AndroidManifest.xml';
 const xml=await ho.texto(ruta);
 await ho.escribir(ruta,new TextEncoder().encode(xml.replace('<application','<application android:allowBackup="false"')));
 await ho.refrescar(ruta);
 const r=await build();return {codigo:r.codigo,err:r.codigo===0?'':r.consola?.slice(-250)};
 }""")
 assert r['codigo']==0,r
 boton.click()
 poll("()=>notices.some(n=>n.includes('manifiesto cambiaron'))",15)
 assert page.evaluate(current)==ahora
 print('STUDIO_SHARED_RELOAD_BROWSER_CHANGED_MANIFEST_REJECTED_OK',flush=True)
 assert not page.evaluate("async()=> (await ho.arbol()).nodos.some(n=>n.ruta.includes('.previa-recursos-'))")
