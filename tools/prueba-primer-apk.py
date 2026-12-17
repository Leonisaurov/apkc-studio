"""Exercise Studio's real APK drop while the registry migrates (synthetic APK only)."""
import argparse,hashlib,http.server,json,pathlib,threading,time,functools
from playwright.sync_api import sync_playwright
p=argparse.ArgumentParser();p.add_argument('site',type=pathlib.Path);p.add_argument('apk',type=pathlib.Path);p.add_argument('chrome');p.add_argument('--package',default='org.fixture.a');p.add_argument('--expect-red',action='store_true');o=p.parse_args()
class H(http.server.SimpleHTTPRequestHandler):
 def do_GET(self):
  if self.path.startswith('/apkc-studio/'):
   self.path=self.path.removeprefix('/apkc-studio')
   super().do_GET()
  else:self.send_error(404)
 def log_message(self,*a):pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=o.site)) as h,sync_playwright() as p:
 threading.Thread(target=h.serve_forever,daemon=True).start()
 root=f'http://127.0.0.1:{h.server_port}/apkc-studio/'
 b=p.chromium.launch(executable_path=o.chrome,args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
 lanes=['sin-proyecto'] if o.expect_red else ['sin-proyecto','con-proyecto']
 for lane in lanes:
  c=b.new_context(viewport={'width':940,'height':788},has_touch=True)
  c.add_init_script(r"""(() => {
   window.observado=[]; window.controlRom={};
   const old=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...xs) {
    if(m.tipo==='montar'&&m.ruta?.endsWith('/rom.json')) observado.push(['rom',m.ruta,new TextDecoder().decode(m.datos)]);
    if(m.tipo==='ejecutar'&&m.argv?.includes('--rom')) observado.push(['preview',m.argv[m.argv.indexOf('--rom')+1]]);
    if(m.tipo==='limpiar'&&m.ruta?.startsWith('/sdk/instaladas/')) observado.push(['limpiar',m.ruta]);
    if (m.tipo==='limpiar'&&/^\/sdk\/instaladas\/v[^/]+$/.test(m.ruta||'')&&!controlRom.limpiar) {
     controlRom.limpiar=()=>old.call(this,m,...xs); return;
    }
    if (m.tipo==='ejecutar'&&m.argv?.includes('--rom')&&m.argv.some(x=>/^\/sdk\/instaladas\/v[^/]+\/rom.json$/.test(x))&&!controlRom.ejecutar) {
     controlRom.ejecutar=()=>old.call(this,m,...xs); return;
    }
    return old.call(this,m,...xs);
   };
  })()""")
  denied=[];errors=[]
  def route(r):
   if r.request.url.startswith(root) and r.request.method=='GET':r.continue_()
   else:denied.append(r.request.url);r.abort()
  c.route('**/*',route)
  def page_of():
   page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.on('websocket',lambda ws:denied.append(ws.url))
   page.goto(root)
   return page
  def poll(page,expr,secs=45):
   end=time.monotonic()+secs
   while time.monotonic()<end:
    try:
     value=page.evaluate(expr)
     if value:return value
    except Exception as e:
     if 'destroyed' not in str(e):raise
    time.sleep(.06)
   raise TimeoutError(expr)
  def ready(page):poll(page,"() => crossOriginIsolated && !!navigator.serviceWorker.controller && !!window.LAUNCHER")
  page=page_of();ready(page)
  if lane=='con-proyecto':page.evaluate("async()=>{const {correr}=await import('./pestana.js');await correr(['create','/proyecto']);}")
  poll(page,'() => !!controlRom.limpiar')
  if lane=='con-proyecto':
   page.evaluate('() => controlRom.limpiar()')
   poll(page,"() => localStorage.getItem('apkc-studio/instaladas/sesion')==='v2:compartido'")
  page.locator('button[data-vista=vista]:visible').first.click()
  page.evaluate("""() => {const i=document.createElement('input');i.type='file';i.id='qa-file';i.hidden=true;document.body.append(i);}""")
  page.locator('#qa-file').set_input_files(str(o.apk))
  page.evaluate("""() => {
   const dt=new DataTransfer();
   dt.items.add(document.querySelector('#qa-file').files[0]);
   const canvas=document.querySelector('#vista-previa');
   canvas.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
   canvas.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
  }""")
  if lane=='sin-proyecto':
   if o.expect_red:poll(page,'() => !!controlRom.ejecutar')
   else:poll(page,"async() => (await navigator.locks.query()).pending.some(l=>l.name==='apkc-studio:/sdk/instaladas')")
   page.evaluate('() => controlRom.limpiar()')
   poll(page,"() => localStorage.getItem('apkc-studio/instaladas/sesion')==='v2:compartido'")
   if o.expect_red:page.evaluate('() => controlRom.ejecutar()')
  estado=poll(page,"()=>{const s=document.querySelector('#vista-previa-estado').textContent.trim();return /^(APK soltado|no se pudo abrir)/.test(s)?s:null;}")
  print(lane,estado,page.evaluate('window.observado'),flush=True)
  if o.expect_red:
   assert 'rom.json: No such file or directory' in estado,estado
  else:
   assert estado.startswith('APK soltado'),estado
   apk=poll(page,"async()=>{const {modeloActual}=await import('./vista-previa.js');return modeloActual()?.paquete;}")
   assert apk==o.package,apk
   trace=page.evaluate('window.observado')
   roms=[t for t in trace if t[0]=='rom']; previews=[t for t in trace if t[0]=='preview']
   assert len(roms)>=1 and roms[-1][1]==previews[-1][1] and roms[-1][1].endswith('/compartido/rom.json'),trace
   assert json.loads(roms[-1][2])=={},roms[-1]
   consulta="""async()=>{const {hospedador}=await import('./pestana.js'); const {listar}=await import('./instaladas.js'); const {SESION_INSTALADAS}=await import('./instaladas-sesion.js');
    const l=await listar({hospedador,sesion:SESION_INSTALADAS});
    return l.apps.length ? l.apps.map(({paquete,sha256})=>[paquete,sha256]) : null;}"""
   expected=[[o.package,hashlib.sha256(o.apk.read_bytes()).hexdigest()]]
   assert poll(page,consulta)==expected
   page.reload();ready(page)
   poll(page,'() => !!controlRom.limpiar')
   page.evaluate('() => controlRom.limpiar()')
   assert poll(page,consulta)==expected
   other=page_of();ready(other)
   assert poll(other,consulta)==expected
   # The next tab may itself be migrating. Release only its held real cleanup
   # before trying to acquire the same origin-wide registry lock from the launcher.
   poll(other,'() => !!controlRom.limpiar')
   other.evaluate('() => controlRom.limpiar()')
   other.locator('button[data-vista=apps]:visible').first.click()
   launcher=other.locator('#apps-lista li button').first
   launcher.click()
   assert poll(other,"async()=>{const {modeloActual}=await import('./vista-previa.js');return modeloActual()?.paquete;}")==o.package
   registro=other.evaluate("window.observado.filter(i=>i[0]==='rom').at(-1)")
   real_rows=json.loads(registro[2])['apps']
   assert len(real_rows)==1 and real_rows[0]['paquete']==o.package,real_rows
   other.close()
   print('STUDIO_PRE_PROJECT_DROP_ROM_AND_RELOADED_SCOPE_OK',lane,flush=True)
  assert not errors and not denied,[errors,denied]
  c.close()
 b.close()
