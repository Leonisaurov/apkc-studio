// Browser qualification of the ordinary emulator manager using only the
// first-party signed synthetic RFCOMM pair built by APKC.
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile,realpath}=require("node:fs/promises");
const {resolve,extname,sep}=require("node:path");
const {chromium,firefox}=require("playwright");

;(async()=>{
const root=await realpath(process.env.APKC_SITE);
const fixtures=await realpath(process.env.APKC_GUEST_FIXTURES);
const server=createServer(async(req,res)=>{
  const u=new URL(req.url,"http://localhost"),pathname=decodeURIComponent(u.pathname),file=resolve(root,"."+(pathname==="/"?"/index.html":pathname));
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403).end();return;}
  const mime={".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm",".json":"application/json",".html":"text/html",".css":"text/css",".gz":"application/gzip",".svg":"image/svg+xml",".webmanifest":"application/manifest+json"};
  try{const bytes=await readFile(file);res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Cache-Control":"no-cache","Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp","Cross-Origin-Resource-Policy":"same-origin"}).end(bytes);}
  catch{res.writeHead(404,{"Cross-Origin-Opener-Policy":"same-origin","Cross-Origin-Embedder-Policy":"require-corp"}).end();}
});
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
const url=`http://127.0.0.1:${server.address().port}/`;
let browser,context,page;
try{
  const browserType=process.env.APKC_BROWSER==="firefox"?firefox:chromium;
  browser=await browserType.launch({headless:true,...(browserType===chromium&&process.env.APKC_CHROME?{executablePath:process.env.APKC_CHROME}:{})});
  context=await browser.newContext({viewport:{width:1440,height:1000}});
  page=await context.newPage();
  const pageErrors=[],external=[];
  page.on("pageerror",e=>pageErrors.push(e.message));
  context.on("request",r=>{if(!r.url().startsWith(url)&&!r.url().startsWith("data:")&&!r.url().startsWith("blob:"))external.push(r.url());});
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{timeout:120000});
  await page.locator('.pestana-vista[data-vista="vista"]').click();
  await page.locator("#vista-modo-emulador").click();
  await page.locator("#multi-emulador").waitFor({state:"visible"});
  await page.waitForFunction(()=>!document.querySelector("#multi-emulador-anadir").disabled,{timeout:30000});
  const file=role=>resolve(fixtures,role,"build/app.apk");
  const count=()=>page.locator(".multi-emulador-dispositivo").count();
  async function add(name,path){
    await page.locator("#multi-emulador-nombre").fill(name);
    await page.locator("#multi-emulador-apk").setInputFiles(path);
    await page.locator("#multi-emulador-anadir").click();
    const card=page.locator(".multi-emulador-dispositivo").filter({has:page.locator("h3").filter({hasText:name})});
    try{await card.waitFor({state:"visible",timeout:30000});}catch(e){throw Error(`${e.message}; status=${await page.locator("#multi-emulador-estado").innerText()}; errors=${JSON.stringify(pageErrors)}`);}
    return card;
  }
  async function open(card){
    const button=card.getByRole("button",{name:"Abrir APK"});
    const canvas=card.locator(".multi-emulador-superficie canvas"),handle=await button.elementHandle();
    await page.waitForFunction(button=>button&&!button.disabled,handle,{timeout:30000});
    await button.click({timeout:30000});
    await page.waitForFunction(canvas=>canvas&&!canvas.hidden&&canvas.getBoundingClientRect().width>0,await canvas.elementHandle(),{timeout:120000});
  }
  async function text(card,re){
    const screen=card.locator(".multi-emulador-texto-pantalla"),handle=await screen.elementHandle();
    try{await page.waitForFunction(([node,pattern])=>new RegExp(pattern).test(node?.textContent||""),[handle,re.source],{timeout:30000});}catch(e){await page.screenshot({path:"/tmp/apkc-multidevice-review/failure.png"});throw Error(`${e.message}; screen=${await screen.innerText()}; cards=${JSON.stringify(await page.locator(".multi-emulador-texto-pantalla").allInnerTexts())}; radio=${await page.locator("#multi-emulador-radio-estado").innerText()}; canvas=${JSON.stringify(await card.locator("canvas").boundingBox())}`);}
    return screen.innerText();
  }
  async function tap(card,y){
    const canvas=card.locator(".multi-emulador-superficie canvas"),box=await canvas.boundingBox();
    assert.ok(box&&box.width>0&&box.height>0,"instance canvas must be visible");
    await canvas.click({position:{x:box.width/2,y:box.height*y/640}});
  }
  async function check(card,label){await card.locator(".multi-emulador-radio label").filter({hasText:label}).locator("input").check();}
  async function relation(left,right,button){await page.locator("#multi-emulador-par-a").selectOption({label:left});await page.locator("#multi-emulador-par-b").selectOption({label:right});await page.locator(button).click();}
  async function remove(card){await card.getByRole("button",{name:"Quitar dispositivo"}).click();await card.waitFor({state:"detached",timeout:30000});}
  async function countTemps(){return page.evaluate(async()=>{const root=await navigator.storage.getDirectory();let d;try{d=await root.getDirectoryHandle("apkc-multi-instance-v1");}catch(e){if(e.name==="NotFoundError")return 0;throw e;}let n=0;for await(const _ of d.entries())n++;return n;});}

  // Hold a second OPFS instance-directory creation while a first device is
  // active. A second synthetic click and a scripted toggle must not race the
  // reservation; removing the active device must preserve the pending add.
  const oldServer=await add("Aislado server",file("server"));
  await page.evaluate(()=>{
    const proto=FileSystemDirectoryHandle.prototype,original=proto.getDirectoryHandle;
    window.__restoreDirectory=()=>{proto.getDirectoryHandle=original;};
    window.__holdDirectory=true;
    proto.getDirectoryHandle=function(name,...args){
      if(window.__holdDirectory&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(name)){
        window.__holdDirectory=false;
        return new Promise((resolve,reject)=>{window.__releaseDirectory=()=>original.call(this,name,...args).then(resolve,reject);});
      }
      return original.call(this,name,...args);
    };
  });
  await page.locator("#multi-emulador-nombre").fill("Aislado client");
  await page.locator("#multi-emulador-apk").setInputFiles(file("client"));
  await page.locator("#multi-emulador-anadir").click();
  await page.waitForFunction(()=>!!window.__releaseDirectory);
  assert.equal(await page.locator("#multi-emulador-anadir").isDisabled(),true);
  assert.equal(await page.locator("#multi-emulador-entorno").isDisabled(),true);
  await page.evaluate(()=>{
    document.querySelector("#multi-emulador-entorno").checked=true;
    document.querySelector("#multi-emulador-entorno").dispatchEvent(new Event("change",{bubbles:true}));
    document.querySelector("#multi-emulador-anadir").dispatchEvent(new MouseEvent("click",{bubbles:true}));
  });
  assert.equal(await page.locator("#multi-emulador-entorno").isChecked(),false,"shared mode must stay frozen during add");
  await remove(oldServer);
  assert.equal(await count(),0,"removal of an active device must not cancel another pending add");
  assert.equal(await page.locator("#multi-emulador-anadir").isDisabled(),true);
  await page.evaluate(()=>window.__releaseDirectory());
  await page.evaluate(()=>window.__restoreDirectory());
  const isolatedClient=page.locator(".multi-emulador-dispositivo").filter({has:page.locator("h3").filter({hasText:"Aislado client"})});
  await isolatedClient.waitFor({state:"visible"});
  assert.equal(await count(),1,"duplicate synthetic Add during an in-flight create must be ignored");
  const isolatedServer=await add("Aislado server",file("server"));
  assert.equal(await page.locator("#multi-emulador-vincular").isDisabled(),true,"private radios must not be pairable");
  for(const c of [isolatedServer,isolatedClient]){await check(c,"Radio Bluetooth");await check(c,"Permiso de búsqueda");await check(c,"Permiso de conexión");await check(c,"Permiso de anuncio");}
  await open(isolatedServer);await open(isolatedClient);
  // The first-party server APK reports its own bonded-device count with the
  // literal SERVER LISTEN label. Keep this assertion tied to that real DEX UI.
  assert.match(await text(isolatedServer,/SERVER LISTEN 0/),/SERVER LISTEN 0/);
  await tap(isolatedClient,50);
  assert.match(await text(isolatedClient,/ERROR/),/ERROR/);
  assert.doesNotMatch(await isolatedClient.locator(".multi-emulador-texto-pantalla").innerText(),/CONNECTED/);
  await remove(isolatedClient);await remove(isolatedServer);
  assert.equal(await countTemps(),0,"removing all isolated instances must remove their APK directories");

  // A real scanner APK in an A-B-C topology must see direct neighbors only.
  await page.locator("#multi-emulador-entorno").check();
  const scanner=await add("Scanner A",file("scanner")),scanPeer=await add("Visible peer B",file("server")),transitive=await add("Transitive peer C",file("server"));
  for(const c of [scanner,scanPeer,transitive]){await check(c,"Radio Bluetooth");await check(c,"Visible");await check(c,"Permiso de búsqueda");await check(c,"Permiso de conexión");await check(c,"Permiso de anuncio");}
  await relation("Scanner A","Visible peer B","#multi-emulador-acercar");
  await relation("Visible peer B","Transitive peer C","#multi-emulador-acercar");
  assert.match(await page.locator("#multi-emulador-topologia").innerText(),/Scanner A ↔ Visible peer B, Visible peer B ↔ Transitive peer C/);
  await open(scanner);await open(scanPeer);await open(transitive);
  const scanOutput=await text(scanner,/SCAN 1 1 1 Visible peer B/);
  assert.match(scanOutput,/SCAN 1 1 1 Visible peer B/);
  assert.doesNotMatch(scanOutput,/Transitive peer C/,"A must not discover C through B");
  await remove(transitive);await remove(scanPeer);await remove(scanner);assert.equal(await countTemps(),0);

  // A real DEX client has a saved A-C bond but only A-B and B-C proximity.
  // It must fail its direct A-C socket attempt, then connect after A-C is made
  // adjacent. Removing that edge closes the live guest socket; restoring it
  // allows the same APKs and independent B state to reconnect.
  const appA=await add("Cliente A",file("client")),appB=await add("Intermedio B",file("server")),appC=await add("Servidor C",file("server"));
  for(const c of [appA,appB,appC]){await check(c,"Radio Bluetooth");await check(c,"Visible");await check(c,"Permiso de búsqueda");await check(c,"Permiso de conexión");await check(c,"Permiso de anuncio");}
  await relation("Cliente A","Intermedio B","#multi-emulador-acercar");
  await relation("Intermedio B","Servidor C","#multi-emulador-acercar");
  await relation("Cliente A","Servidor C","#multi-emulador-vincular");
  await open(appB);await open(appC);await open(appA);
  assert.match(await text(appB,/SERVER LISTEN 0/),/SERVER LISTEN 0/);
  assert.match(await text(appC,/SERVER LISTEN 1/),/SERVER LISTEN 1/);
  // Opening the APK performs the first DEX connect attempt. A click here
  // would instead invoke its receive action with a null socket and replace
  // the platform-facing non-neighbor result with the fixture's own NPE.
  assert.match(await text(appA,/destino-no-cercano/),/destino-no-cercano/);
  assert.doesNotMatch(await appA.locator(".multi-emulador-texto-pantalla").innerText(),/CONNECTED/);
  assert.match(await text(appC,/SERVER LISTEN 1/),/SERVER LISTEN 1/,"C's listener must remain intact after denied direct connect");
  await relation("Cliente A","Servidor C","#multi-emulador-acercar");
  await open(appA);await tap(appC,50);
  assert.match(await text(appA,/CONNECTED/),/CONNECTED/);
  assert.match(await text(appC,/PEER CONNECTED/),/PEER CONNECTED/);
  // This fixture leaves its client status at CONNECTED after writing. The server's
  // actual DEX read below is the byte-send oracle; there is no SENT label to assert.
  await tap(appA,98);await tap(appC,50);
  assert.match(await text(appC,/PEER RX 3 16 4 1/),/PEER RX 3 16 4 1/);
  await relation("Cliente A","Servidor C","#multi-emulador-alejar");
  await text(appA,/CLOSED/);
  await tap(appC,50);
  assert.match(await text(appC,/SERVER LISTEN 1/),/SERVER LISTEN 1/);
  assert.match(await text(appB,/SERVER LISTEN 0/),/SERVER LISTEN 0/,"unrelated B must keep independent app state");
  await relation("Cliente A","Servidor C","#multi-emulador-acercar");
  await tap(appA,50);await tap(appC,50);
  assert.match(await text(appA,/CONNECTED/),/CONNECTED/);
  assert.match(await text(appC,/PEER CONNECTED/),/PEER CONNECTED/);
  await tap(appA,98);await tap(appC,50);
  assert.match(await text(appC,/PEER RX 3 16 4 1/),/PEER RX 3 16 4 1/);
  await remove(appC);await remove(appB);await remove(appA);assert.equal(await countTemps(),0);

  // Explicit shared group: distinct Workers and canvases, host consent, real
  // Android DEX interaction, ordered bytes, disconnect and a fresh reconnect.
  const client=await add("Cliente",file("client"));
  const peer=await add("Servidor",file("server"));
  assert.equal(await page.locator("#multi-emulador-radio-panel").isVisible(),true);
  for(const c of [client,peer]){await check(c,"Radio Bluetooth");await check(c,"Visible");await check(c,"Permiso de búsqueda");await check(c,"Permiso de conexión");await check(c,"Permiso de anuncio");}
  await page.locator("#multi-emulador-par-a").selectOption({label:"Cliente"});
  await page.locator("#multi-emulador-par-b").selectOption({label:"Servidor"});
  if(await page.locator("#multi-emulador-vincular").isDisabled())throw Error(`vincular disabled after selection: ${JSON.stringify(await page.evaluate(()=>({count:document.querySelectorAll(".multi-emulador-dispositivo").length,shared:document.querySelector("#multi-emulador-entorno").checked,locked:document.querySelector("#multi-emulador-entorno").disabled,addDisabled:document.querySelector("#multi-emulador-anadir").disabled,a:document.querySelector("#multi-emulador-par-a").value,b:document.querySelector("#multi-emulador-par-b").value,status:document.querySelector("#multi-emulador-estado").textContent})))}`);
  await page.locator("#multi-emulador-acercar").click();
  await page.locator("#multi-emulador-vincular").click();
  await open(client);await open(peer);
  assert.match(await text(peer,/SERVER LISTEN 1/),/SERVER LISTEN 1/);
  await tap(client,50);await tap(peer,50);
  assert.match(await text(client,/CONNECTED/),/CONNECTED/);
  assert.match(await text(peer,/PEER CONNECTED/),/PEER CONNECTED/);
  await tap(client,98);await tap(peer,50);
  assert.match(await text(peer,/PEER RX 3 16 4 1/),/PEER RX 3 16 4 1/);
  await tap(peer,50);
  assert.match(await text(client,/RX 3 320 65 0 255/),/RX 3 320 65 0 255/);
  await tap(client,146);await tap(peer,50);
  assert.match(await text(peer,/PEER RX 3 0 127 255/),/PEER RX 3 0 127 255/);
  await tap(peer,50);await text(client,/RX 5 514 65 0 255 128 66/);
  await tap(peer,50);await text(client,/RX 8 835 65 0 255 128 66 67 0 254/);
  await tap(peer,50);
  assert.match(await text(client,/CLOSED 11/),/CLOSED 11/);
  assert.match(await text(peer,/PEER CLOSED/),/PEER CLOSED/);
  await tap(peer,50);assert.match(await text(peer,/SERVER LISTEN 1/),/SERVER LISTEN 1/);
  await tap(client,50);await tap(peer,50);
  assert.match(await text(client,/CONNECTED/),/CONNECTED/);
  await tap(client,98);await tap(peer,50);
  assert.match(await text(peer,/PEER RX 3 16 4 1/),/PEER RX 3 16 4 1/);
  assert.notEqual(await client.locator(".multi-emulador-salida").elementHandle(),await peer.locator(".multi-emulador-salida").elementHandle(),"each device must have its own output panel");
  await page.locator("#multi-emulador-desvincular").click();
  await remove(peer);await remove(client);
  assert.equal(await countTemps(),0,"shared workers, radio registrations and APK directories must retire");

  // A failed OPFS write cancels its reservation, deletes the partial folder,
  // and returns controls to an empty state.
  await page.evaluate(()=>{
    const proto=FileSystemFileHandle.prototype,original=proto.createWritable;
    window.__restoreWrite=()=>{proto.createWritable=original;};
    window.__failNextWrite=true;
    proto.createWritable=function(...args){if(window.__failNextWrite){window.__failNextWrite=false;return Promise.reject(new Error("synthetic write rejection"));}return original.apply(this,args);};
  });
  await page.locator("#multi-emulador-nombre").fill("Write failure");
  await page.locator("#multi-emulador-apk").setInputFiles(file("client"));
  await page.locator("#multi-emulador-anadir").click();
  await page.waitForFunction(()=>/No se pudo crear Write failure/.test(document.querySelector("#multi-emulador-estado").textContent));
  await page.evaluate(()=>window.__restoreWrite());
  assert.equal(await count(),0);assert.equal(await countTemps(),0);
  assert.equal(await page.locator("#multi-emulador-entorno").isDisabled(),false,"failed first add must release sharing choice");

  // Four-device cap and removal while another create is blocked are covered
  // at the state-controller unit level; browser-side creation of four real
  // separate Workers confirms the rendered cap and teardown.
  const maxCards=[];for(let i=0;i<4;i++)maxCards.push(await add(`Límite ${i+1}`,file(i%2?"client":"server")));
  assert.equal(await count(),4);assert.equal(await page.locator("#multi-emulador-anadir").isDisabled(),true);
  for(const c of maxCards)await remove(c);
  assert.equal(await countTemps(),0);

  // Leave an active directory, reload the same browser profile, and verify
  // the owner lock is released and the orphan cleanup removes it on startup.
  await add("Orphan",file("client"));assert.equal(await countTemps(),1);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{timeout:120000});
  await page.locator('.pestana-vista[data-vista="vista"]').click();
  await page.locator("#vista-modo-emulador").click();
  await page.waitForFunction(()=>/Se limpiaron 1 carpeta/.test(document.querySelector("#multi-emulador-estado").textContent),{timeout:30000});
  assert.equal(await countTemps(),0,"page reload must clean the previous tab's orphan APK directory");
  assert.deepEqual(pageErrors,[]);assert.deepEqual(external,[]);
  console.log("PASS normal multi-device UI: A-B-C real DEX discovery excludes transitive C, bonded A-C DEX rejection then live edge cut/reconnect, explicit shared RFCOMM, ordered exchange, disconnect/reconnect, reservation races, four-device cap, failure cleanup and reload orphan cleanup");
}finally{
  try{await context?.close();await browser?.close();}
  finally{await new Promise(ok=>server.close(ok));}
}
})().catch(error=>{console.error(error);process.exitCode=1;});
