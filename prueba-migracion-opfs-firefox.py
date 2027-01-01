import pathlib, subprocess, json, urllib.request, urllib.error, time, os, tempfile
# Only synthetic files at a fresh localhost origin; never open or retire a user's project.
p=pathlib.Path(__file__).resolve().parent
out=pathlib.Path(os.environ.get('APKC_UUID_LOG_DIR',tempfile.mkdtemp(prefix='apkc-uuid-'))).resolve()
out.mkdir(parents=True,exist_ok=True)
site=pathlib.Path(os.environ['SITIO_DIR']).resolve()
port=int(os.environ.get('SITIO_SERVIDOR_PORT',18953)); gecko=int(os.environ.get('GECKODRIVER_PORT',18954))
server=subprocess.Popen(['node',str(p/'servidor-estatico.js'),str(port)],env={**os.environ,'SITIO_DIR':str(site)},stdout=open(out/'uuid-recovery-server.log','w'),stderr=subprocess.STDOUT)
driver=subprocess.Popen([os.environ['GECKODRIVER'],'--host','127.0.0.1','--port',str(gecko)],stdout=open(out/'uuid-recovery-gecko.log','w'),stderr=subprocess.STDOUT)
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}));S=None
def wd(method,path,body=None):
 r=urllib.request.Request(f'http://127.0.0.1:{gecko}'+path,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json'},method=method)
 try:
  with opener.open(r,timeout=90) as f:return json.load(f).get('value')
 except urllib.error.HTTPError as e:raise RuntimeError(e.read().decode())
def js(code,args=[]):return wd('POST',S+'/execute/sync',{'script':code,'args':args})
def wait(code):
 for i in range(200):
  try:
   if js(code):return
  except Exception:pass
  time.sleep(.15)
 raise AssertionError(code)
def go():
 wd('POST',S+'/url',{'url':f'http://127.0.0.1:{port}/'})
 wait("return crossOriginIsolated && navigator.serviceWorker.controller && !!window.hospedador")
def switch(handle):wd('POST',S+'/window',{'handle':handle})
def migrate(id,fail='',race=False):
 return js("""return (async()=>{const id=arguments[0],fallar=arguments[1],carrera=arguments[2];const h=window.hospedador;const {crearAlmacenProyectos,crearIdentidadProyecto}=await import('./almacen-proyectos.mjs');const {migrarProyectoLegacy}=await import('./migracion-proyectos.mjs');const identidad=crearIdentidadProyecto({id,package:'com.ejemplo.app',nombre:'Ejemplo',build:{compileSdk:34,minSdk:27,targetSdk:34,runtimeSdk:34}},{ahora:()=>new Date('2026-12-01')});const almacen=crearAlmacenProyectos();let mutado=false;const fs=fallar||carrera?{...h,async escribir(path,bytes){if(carrera&&!mutado&&path.endsWith('/res/raw/fixture.bin')){mutado=true;const root=await navigator.storage.getDirectory();const legacy=await root.getDirectoryHandle('proyecto');const res=await legacy.getDirectoryHandle('res');const raw=await res.getDirectoryHandle('raw');const f=await raw.getFileHandle('fixture.bin');const w=await f.createWritable();await w.write(Uint8Array.of(42,43));await w.close()}if(fallar&&path.endsWith(fallar))return {tipo:'error',error:'fallo simulado'};return h.escribir(path,bytes)}}:h;return navigator.locks.request('apkc-studio:/proyecto',async()=>{try{const r=await migrarProyectoLegacy({almacen,identidad,fs});return {estado:r.estado,huella:r.huella,ficheros:r.ficheros,directorios:r.directorios}}catch(e){return {codigo:e.codigo,mensaje:e.message,restaurado:e.restaurado}}})})()""",[id,fail,race])
def read(path):
 return js("""return (async()=>{const piezas=arguments[0].split('/');let d=await navigator.storage.getDirectory();try{for(const p of piezas.slice(0,-1))d=await d.getDirectoryHandle(p);const f=await d.getFileHandle(piezas.at(-1));return [...new Uint8Array(await (await f.getFile()).arrayBuffer())]}catch(e){if(e.name==='NotFoundError')return null;throw e}})()""",[path])
def empty(path):
 return js("""return (async()=>{let d=await navigator.storage.getDirectory();for(const p of arguments[0].split('/'))d=await d.getDirectoryHandle(p);return (await d.entries().next()).done})()""",[path])
try:
 for i in range(30):
  try:wd('GET','/status');break
  except:time.sleep(.2)
 sess=wd('POST','/session',{'capabilities':{'alwaysMatch':{'browserName':'firefox','moz:firefoxOptions':{'binary':os.environ['FIREFOX_BIN'],'args':['-headless'],'prefs':{'network.proxy.type':0}}}}})
 S='/session/'+sess['sessionId'];print('Firefox',sess['capabilities']['browserVersion'],flush=True)
 go();a=wd('GET',S+'/window')
 manifest='<manifest package="com.ejemplo.app"><application/></manifest>'
 seed=js("""return (async()=>{const h=window.hospedador;const enc=new TextEncoder();return navigator.locks.request('apkc-studio:/proyecto',async()=>{for(const [ruta,bytes] of [['/proyecto/AndroidManifest.xml',enc.encode(arguments[0])],['/proyecto/res/raw/fixture.bin',Uint8Array.of(0,255,21,7)],['/proyecto/res/raw/empty.bin',new Uint8Array(0)]]){const r=await h.escribir(ruta,bytes);if(r.tipo==='error')throw Error(r.error)}const root=await navigator.storage.getDirectory();const legacy=await root.getDirectoryHandle('proyecto');await legacy.getDirectoryHandle('carpeta-vacia',{create:true});return true})})()""",[manifest]);assert seed
 b=wd('POST',S+'/window/new',{'type':'tab'})['handle'];switch(b);go()
 ids=['123e4567-e89b-42d3-a456-426614174011','123e4567-e89b-42d3-a456-426614174012','123e4567-e89b-42d3-a456-426614174013'];dest='proyectos/'+ids[0]
 r=migrate(ids[0]);print('real OPFS first migration',r,flush=True);assert r['estado']=='migrado' and r['ficheros']==3,r
 switch(a);assert read(dest+'/res/raw/fixture.bin')==[0,255,21,7] and read(dest+'/res/raw/empty.bin')==[] and empty(dest+'/carpeta-vacia') and read('proyecto/AndroidManifest.xml')==list(manifest.encode())
 switch(b);wd('POST',S+'/refresh',{});wait("return crossOriginIsolated && navigator.serviceWorker.controller && !!window.hospedador")
 r2=migrate(ids[0]);assert r2['estado']=='reutilizado' and r2['huella']==r['huella'],r2;print('reload reuses identical copy',r2,flush=True)
 switch(a);assert js("""return (async()=>{const h=window.hospedador;const r=await navigator.locks.request('apkc-studio:/proyecto',()=>h.escribir('/'+arguments[0]+'/res/raw/fixture.bin',Uint8Array.of(1,2,3)));return r.tipo!=='error'})()""",[dest])
 switch(b);r3=migrate(ids[0]);assert r3['codigo']=='CONFLICTO_DESTINO' and read(dest+'/res/raw/fixture.bin')==[1,2,3],r3;print('other tab edit preserved',r3,flush=True)
 r4=migrate(ids[1],'fixture.bin');assert r4['codigo']=='MIGRACION_FALLIDA' and r4['restaurado'] and read('proyectos/'+ids[1]+'/AndroidManifest.xml') is None,r4;assert read('proyecto/res/raw/fixture.bin')==[0,255,21,7];retry=migrate(ids[1]);print('write fault rollback and retry',r4,retry,flush=True);assert retry.get('estado')=='migrado',retry
 r5=migrate(ids[2],race=True);print('external origin mutation during copy',r5,flush=True);assert r5['codigo']=='LEGACY_CAMBIO' and r5['restaurado'] and read('proyecto/res/raw/fixture.bin')==[42,43] and read('proyectos/'+ids[2]+'/AndroidManifest.xml') is None,r5
 assert migrate(ids[2])['estado']=='migrado' and read('proyectos/'+ids[2]+'/res/raw/fixture.bin')==[42,43]
 print('MIGRATION_OWNER_SOURCE_NEVER_DELETED_ALL_GATES_PASS',flush=True)
finally:
 if S:
  try:wd('DELETE',S)
  except Exception:pass
 driver.terminate();server.terminate()
