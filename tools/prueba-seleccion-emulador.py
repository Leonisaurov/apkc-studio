#!/usr/bin/env python3
"""Test real emulator hit → exact project XML → resource update with no app restart.

Args: packaged Studio site, Chromium headless executable, verified SDK JAR.
Optional fourth argument: overlay checkout for the deployed Studio sources.
Uses the built-in synthetic Counter. No APKs are downloaded or published.
"""
import http.server,pathlib,threading,time,functools,sys
from playwright.sync_api import sync_playwright
site, chrome, jar = sys.argv[1:4]
checkout=pathlib.Path(sys.argv[4]).resolve() if len(sys.argv)>4 else None
class H(http.server.SimpleHTTPRequestHandler):
 def do_GET(self):
  self.path=self.path.removeprefix('/apkc-studio')
  if self.path=='/': self.path='/index.html'
  super().do_GET()
 def translate_path(self, url):
  result=pathlib.Path(super().translate_path(url))
  if checkout:
   candidate=checkout/result.relative_to(pathlib.Path(site).resolve())
   if candidate.is_file(): return str(candidate)
  return str(result)
 def log_message(self,*a):pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=site)) as h,sync_playwright() as p:
 threading.Thread(target=h.serve_forever,daemon=True).start()
 b=p.chromium.launch(executable_path=chrome,args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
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
  print('debug',page.evaluate("()=>Object.fromEntries(['estado-jar','estado-crear','estado-pestana','previa-render-estado','fichero-abierto','previa-editar-estado','previa-seleccion-runtime-estado','hotswap-firma'].map(x=>[x,document.getElementById(x)?.value||document.getElementById(x)?.textContent]))"),flush=True)
  raise TimeoutError(x)
 poll("()=>!!window.PREVIA_PANEL && !!navigator.serviceWorker.controller")
 page.locator('button[data-vista=crear]:visible').first.click()
 page.locator('#plantilla').select_option('contador')
 page.locator('#crear-proyecto').click()
 poll("()=>/proyecto creado/.test(document.querySelector('#estado-crear').textContent)")
 page.locator('#android-jar').set_input_files(jar)
 page.evaluate("()=>document.querySelector('#usar-android-jar').click()")
 poll("()=>document.querySelector('#sdk-badge')?.hidden===false")
 page.locator('#alternar-panel').click()
 page.evaluate("()=>document.querySelector('#compilar-debug').click()")
 poll("async()=>{const {modeloActual}=await import('./vista-previa.js');return !!modeloActual()?.ejecucion;}",95)
 page.locator('#previa-modo-emulador').click()
 current = """async()=>{const m=(await import('./vista-previa.js')).modeloActual();const flatten=n=>n?[n,...(n.hijos||[]).flatMap(flatten)]:[];
 const nodes=flatten(m?.raiz); const total=nodes.find(n=>n.id==='id/total');const button=nodes.find(n=>n.id==='id/pulsar');
 const canvas=document.getElementById('previa-lateral-canvas');
 return {total: total?.textoDinamico??total?.texto,button:button?.idRef, bounds:button?.rect, width:button?.ancho, session:PREVIA_PANEL.idSesion(), rgb:[...canvas.getContext('2d').getImageData(0,0,1,1).data], render:m?.ejecucion?.intercambios};
 }"""
 a=page.evaluate(current); print("initial",a,flush=True)
 assert a['button']
 for n in range(1,3):
  page.evaluate("(id)=>PREVIA_PANEL.pulsar(id)",a['button'])
  assert page.evaluate(current)['total']==f'Pulsos: {n}'
 a=page.evaluate(current)

 select=page.locator('#previa-seleccionar-en-emulador')
 select.click()
 assert select.get_attribute('aria-pressed')=='true'
 node="""async (name)=>{
 const canvas=document.getElementById('previa-lateral-canvas');
 const {rectsEscalados}=await import('./vista-previa.js');
 const {ancho,alto}=canvas.__espacio;
 const q=rectsEscalados(canvas.__modeloPintado,ancho,alto).find(n=>n.id===name);
 const b=canvas.getBoundingClientRect();
 return {x:b.left+(q.x+q.ancho/2)*b.width/ancho,y:b.top+(q.y+q.alto/2+(canvas.__decorArriba||0))*b.height/alto};}"""
 xy=page.evaluate(node,'id/pulsar')
 print("runtime target",xy,flush=True)
 page.mouse.click(xy['x'],xy['y'])
 poll("()=>document.querySelector('#previa-seleccion-runtime-estado').textContent.includes('Vista vinculada')")
 assert page.locator('#previa-modo-emulador').get_attribute('aria-selected')=='true'
 assert page.locator('#previa-render #previa-propiedades').is_visible()
 assert page.evaluate("()=>estadoPestana.ruta")== '/proyecto/res/layout/main.xml'
 assert page.evaluate("()=>document.querySelector('#previa-propiedades-titulo').textContent").startswith('Propiedades de id/pulsar')
 assert page.evaluate(current)['total']=='Pulsos: 2'
 width=page.locator('#previa-propiedades-campos [data-propiedad="android:layout_width"]')
 assert width.input_value()=='wrap_content'
 width.fill('10dp'); width.press('Enter')
 poll("()=>document.querySelector('#codigo').value.includes('android:layout_width=\"10dp\"')")
 assert width.input_value()=='10dp'
 assert page.evaluate(current)['session']==a['session']
 page.evaluate("()=>{document.querySelector('#hotswap-compilar').checked=true;}")
 def aplicar():
  assert page.evaluate("async()=> (await (await import('./pestana.js')).compilarDebug())?.codigo")==0
  assert page.evaluate("()=>document.querySelector('#estado-pestana').textContent").startswith('Recursos actualizados')
  actual=page.evaluate(current)
  assert actual['total']=='Pulsos: 2' and actual['session']==a['session']
  assert page.locator('#previa-modo-emulador').get_attribute('aria-selected')=='true'
  return actual
 estrecho=aplicar()
 assert estrecho['bounds']['ancho']==10,(estrecho,a)
 print("runtime edited",estrecho,page.evaluate("()=>({estado:PREVIA_PANEL.estado(),hist:document.querySelector('#previa-propiedades-historial-runtime')?.hidden,disabled:document.querySelector('#previa-propiedades-deshacer')?.disabled,aviso:document.querySelector('#previa-seleccion-runtime-estado').textContent})"),flush=True)
 for acc,wanted,ancho in [('deshacer','wrap_content',a['bounds']['ancho']),('rehacer','10dp',10)]:
  page.locator('#previa-propiedades-'+acc).click(timeout=5000)
  assert width.input_value()==wanted
  assert aplicar()['bounds']['ancho']==ancho
 page.locator('#previa-modo-vivo').click()
 assert page.locator('#previa-vivo #previa-propiedades').is_visible()
 width.fill('wrap_content'); width.press('Enter')
 poll("()=>!document.querySelector('#codigo').value.includes('android:layout_width=\"10dp\"')")
 page.locator('#previa-modo-emulador').click()
 assert aplicar()['bounds']['ancho']==a['bounds']['ancho']
 # Ambiguous unsaved XML cannot inherit the running resource ID's identity.
 original=page.evaluate("()=>EDITOR.texto()")
 page.evaluate("""() => {
  const fuente=EDITOR.texto(), i=fuente.lastIndexOf('</LinearLayout>');
  EDITOR.cambiar(i,i,'<Button android:id="@+id/pulsar" android:layout_width="wrap_content" android:layout_height="wrap_content" />');
 }""")
 select.click()
 xy=page.evaluate(node,'id/pulsar')
 page.mouse.click(xy['x'],xy['y'])
 poll("()=>document.querySelector('#previa-seleccion-runtime-estado').textContent.includes('XML único')")
 assert page.evaluate(current)['total']=='Pulsos: 2' and page.evaluate(current)['session']==a['session']
 assert page.evaluate(r"()=>EDITOR.texto().match(/@\+id\/pulsar/g).length")==2
 page.evaluate("(x)=>EDITOR.cambiar(0,EDITOR.texto().length,x)",original)
 # Regular pointer behavior resumes after one-shot selection.
 xy=page.evaluate(node,'id/pulsar')
 page.mouse.click(xy['x'],xy['y'])
 poll("async()=> (await import('./vista-previa.js')).modeloActual()?.raiz?.hijos?.find(n=>n.id==='id/total')?.textoDinamico==='Pulsos: 3'")
 # Opening the saved artifact is a new, separate runtime, not the project compile session.
 page.locator('#previa-usar-ultima').click()
 poll("async()=>{const m=(await import('./vista-previa.js')).modeloActual();return PREVIA_PANEL.idSesion()!=="+repr(a["session"])+" && m?.raiz?.hijos?.find(n=>n.id==='id/total')?.texto==='Pulsos: 0' && !m?.raiz?.hijos?.find(n=>n.id==='id/total')?.textoDinamico;}")
 select.click()
 assert select.get_attribute('aria-pressed')=='false'
 poll("()=>document.querySelector('#previa-seleccion-runtime-estado').textContent.includes('proyecto compilado')")
 print('STUDIO_RUNTIME_PROPERTIES_WIDTH_EDIT_UNDO_REDO_AND_PREVIEW_SAME_GUEST',flush=True)
