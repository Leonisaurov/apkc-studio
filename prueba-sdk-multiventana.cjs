const {chromium}=require('playwright'), http=require('node:http'), fs=require('node:fs/promises'), path=require('node:path'), assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]);
const mime={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm'};
const srv=http.createServer(async(q,r)=>{const u=new URL(q.url,'http://local');const f=path.resolve(root,'.'+u.pathname); try {
if (!f.startsWith(root + path.sep) && f !== root) return r.writeHead(404).end();
r.setHeader('Cross-Origin-Opener-Policy','same-origin');r.setHeader('Cross-Origin-Embedder-Policy','require-corp');if(u.pathname==='/'){r.setHeader('Content-Type','text/html');return r.end('<!doctype html><title>Fixture OPFS</title>');} const b=await fs.readFile(f);r.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');r.end(b);}catch(e){r.writeHead(404).end();}});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const b=await chromium.launch({executablePath:process.env.CHROME});try {const c=await b.newContext({serviceWorkers:'block'});await c.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:'+srv.address().port?r.continue():r.abort());const page=async()=>{const p=await c.newPage();await p.goto('http://127.0.0.1:'+srv.address().port); await p.evaluate(async()=>{window.mod=await import('/pestana.js');window.sdk=await import('/catalogo-sdk.mjs');});return p;};
const write=(p,id,min,stage)=>p.evaluate(async({id,min,stage})=>{const {hospedador:h,guardarSeleccionSdkProyecto:save}=window.mod;const orig=h[stage]; if(stage)h[stage]=async()=>({tipo:'error',error:'simulado'});try{const s=window.sdk.crearSeleccionSdk({proyectoId:id,descriptorId:id==='/proyecto'?'google-34':'apkc-34',compileSdk:34,minSdk:min,targetSdk:34});await save(s);}finally{if(stage)h[stage]=orig;}},{id,min,stage});
const read=p=>p.evaluate(async()=>{const {leerSeleccionSdkProyecto:r}=window.mod;return [(await r('/proyecto'))?.minSdk,(await r('/otro'))?.minSdk];});
const a=await page();const second=await page();await write(a,'/proyecto',21);await write(second,'/otro',23);await write(a,'/proyecto',22);assert.deepEqual(await read(second),[22,23]);await a.reload();await a.evaluate(async()=>{window.mod=await import('/pestana.js');window.sdk=await import('/catalogo-sdk.mjs');});assert.deepEqual(await read(a),[22,23]);
for(const stage of ['refrescar','leer','escribir']){await write(second,'/proyecto',25,stage);assert.deepEqual(await read(a),[22,23]);}
await write(second,'/proyecto',25);assert.deepEqual(await read(a),[25,23]);
if (process.env.SDK_BYTES_CHECK === '1') {
  const jar = '/sdk/android.jar';
  const writeJar = (p, bytes) => p.evaluate(async ({ruta, datos}) => {
    const {conBloqueo, hospedador} = window.mod;
    const r = await conBloqueo(() => hospedador.escribir(ruta, Uint8Array.from(datos)));
    if (r?.tipo === 'error') throw new Error(r.error);
  }, {ruta: jar, datos: bytes});
  const original = [71, 66, 65, 1], otro = [71, 66, 65, 2];
  const sha256 = require('node:crypto').createHash('sha256').update(Buffer.from(original)).digest('hex');
  const comprobar = () => a.evaluate(({ruta, sha256}) => {
    const {conBloqueo, verificarJarSdkParaCompilar} = window.mod;
    return conBloqueo(() => verificarJarSdkParaCompilar(ruta, {bytes: 4, sha256}));
  }, {ruta: jar, sha256});
  await writeJar(a, original);
  assert.equal(await comprobar(), null);
  await writeJar(a, original);
  await writeJar(second, otro);
  const espejo = await a.evaluate(async ruta => Array.from((await window.mod.hospedador.leer(ruta)).bytes), jar);
  assert.deepEqual(espejo, original);
  assert.match(await comprobar(), /cambió después de verificar/);
  await writeJar(second, original);
  assert.equal(await comprobar(), null);
  console.log('SDK_REAL_BYTES_OK: edición desde otra ventana detectada con SHA-256 real');
}
console.log('SDK_REAL_ABA_OK luego de recarga [22,23]; 3 fallos inertes; reintento [25,23]');}finally{await b.close();srv.close();}})().catch(e=>{console.error(e);process.exitCode=1});
