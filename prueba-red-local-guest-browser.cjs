// Real DEX/Socket qualification for explicit LAN membership in the ordinary multi-emulator UI.
// Uses only synthetic first-party API 34 APKs and the local WASM build; no outside network or WISP.
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {chromium,firefox}=require("playwright");
const path=require("node:path");

;(async()=>{
  const studio=__dirname,fixtures=process.env.APKC_LAN_FIXTURES;
  if(!fixtures)throw Error("APKC_LAN_FIXTURES is required");
  const port=Number(process.env.APKC_LAN_PORT||8847);
  const env={...process.env,APKC_WASM:process.env.APKC_WASM,GOROOT:process.env.GOROOT,STUDIO_SERVIDOR_PORT:String(port),SIN_CABECERAS:"1"};
  const server=spawn(process.execPath,[path.join(studio,"servidor.js"),String(port)],{cwd:studio,env,stdio:["ignore","pipe","pipe"]});
  let serverLog="";server.stdout.on("data",b=>serverLog+=b);server.stderr.on("data",b=>serverLog+=b);
  const browserType=process.env.APKC_BROWSER==="firefox"?firefox:chromium;
  let browser,context;
  try{
    let ready=false;for(let i=0;i<100;i++){try{const r=await fetch(`http://127.0.0.1:${port}/`);if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
    if(!ready)throw Error("Studio server did not start: "+serverLog.slice(-1000));
    browser=await browserType.launch({headless:true,...(browserType===chromium&&process.env.APKC_CHROME?{executablePath:process.env.APKC_CHROME}:{})});
    context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();
    const pageErrors=[],external=[];
    page.on("pageerror",e=>pageErrors.push(e.message));
    context.on("request",r=>{if(!r.url().startsWith(`http://127.0.0.1:${port}/`)&&!r.url().startsWith("data:")&&!r.url().startsWith("blob:"))external.push(r.url());});
    await page.goto(`http://127.0.0.1:${port}/`,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>crossOriginIsolated&&!!navigator.serviceWorker?.controller,{timeout:120000});
    await page.waitForFunction(()=>typeof correr==="function"&&!!document.querySelector("#codigo"),{timeout:120000});
    await page.locator('.pestana-vista[data-vista="vista"]').click();
    await page.locator("#vista-modo-emulador").click();
    await page.waitForFunction(()=>!document.querySelector("#multi-emulador-anadir").disabled,{timeout:30000});

    async function createLAN(name){
      await page.locator("#multi-emulador-lan-nombre").fill(name);
      await page.locator("#multi-emulador-lan-crear").click();
      await page.waitForFunction(n=>[...document.querySelector("#multi-emulador-lan").options].some(o=>o.textContent.startsWith(n+" (")),name);
      const options=await page.locator("#multi-emulador-lan option").allTextContents();
      return options.find(x=>x.startsWith(name+" ("));
    }
    const lane1=await createLAN("LAN guest one"),lane2=await createLAN("LAN guest two");
    // The native labeled LAN selector remains keyboard-operable and does not auto-attach a guest.
    const lanPicker=page.locator("#multi-emulador-lan");
    await lanPicker.focus();await page.keyboard.press("Home");
    assert.equal(await lanPicker.inputValue(),"");
    await page.keyboard.press("ArrowDown");
    assert.equal(await lanPicker.inputValue(),[...await lanPicker.locator("option").evaluateAll(os=>os.map(o=>({value:o.value,text:o.textContent})))].find(o=>o.text.startsWith("LAN guest one ("))?.value);
    assert.equal(await page.locator(".multi-emulador-dispositivo").count(),0,"selector changes must not create devices");
    const apkFor=role=>path.join(fixtures,role,"build","app.apk");
    const cardFor=name=>page.locator(".multi-emulador-dispositivo").filter({has:page.locator("h3").getByText(name,{exact:true})});
    async function add(name,role,lane){
      await page.locator("#multi-emulador-nombre").fill(name);
      await page.locator("#multi-emulador-apk").setInputFiles(apkFor(role));
      await page.locator("#multi-emulador-lan").selectOption({label:lane||"Sin LAN (aislado)"});
      await page.locator("#multi-emulador-anadir").click();
      const card=cardFor(name);
      try{await card.waitFor({state:"visible",timeout:30000});}catch(e){throw Error(`${e.message}; status=${await page.locator("#multi-emulador-estado").innerText()}; server=${serverLog.slice(-1000)}`);}
      return card;
    }
    async function open(card){
      await card.getByRole("button",{name:"Abrir APK"}).click({timeout:30000});
      await page.waitForFunction(c=>{const canvas=c.querySelector("canvas");return canvas&&!canvas.hidden&&canvas.getBoundingClientRect().width>0;},await card.elementHandle(),{timeout:120000});
    }
    async function screen(card,re,timeout=30000){
      const p=card.locator(".multi-emulador-texto-pantalla"),h=await p.elementHandle();
      try{await page.waitForFunction(([n,s])=>new RegExp(s).test(n?.textContent||""),[h,re.source],{timeout});}
      catch(e){await page.screenshot({path:"/tmp/apkc-multidevice-review/lan-browser-failure.png"});throw Error(`${e.message}; screen=${await p.innerText()}; status=${await page.locator("#multi-emulador-estado").innerText()}; output=${await card.locator(".multi-emulador-salida").innerText()}; worker=${serverLog.slice(-1000)}`);}
      return p.innerText();
    }
    async function tap(card,y){const c=card.locator("canvas"),box=await c.boundingBox();assert.ok(box?.width>0,"canvas visible");await c.click({position:{x:box.width/2,y:box.height*y/640}});}
    async function remove(card,timeout=9000){await card.getByRole("button",{name:"Quitar dispositivo"}).click();await card.waitFor({state:"detached",timeout});}
    async function countTemps(){return page.evaluate(async()=>{const root=await navigator.storage.getDirectory();let d;try{d=await root.getDirectoryHandle("apkc-multi-instance-v1");}catch(e){if(e.name==="NotFoundError")return 0;throw e;}let n=0;for await(const _ of d.entries())n++;return n;});}

    // Two independently listening guests may bind the same port in distinct explicit LANs.
    const server1=await add("Server one","server",lane1),server2=await add("Server two","server",lane2);
    const client1=await add("Client one","client",lane1),client2=await add("Client two","client",lane1);
    for(const c of [server1,server2,client1,client2])await open(c);
    assert.match(await screen(server1,/LISTEN 4100/),/LISTEN 4100/);
    assert.match(await screen(server2,/LISTEN 4100/),/LISTEN 4100/);
    assert.match(await server1.locator(".multi-emulador-lan-estado").innerText(),/10\.213\.1\.2/);
    assert.match(await server2.locator(".multi-emulador-lan-estado").innerText(),/10\.213\.2\.2/);

    // Both actual client DEX instances send ordered bytes to the same listener on LAN 1.
    await tap(client1,48);await tap(client2,48);
    await tap(server1,48);assert.match(await screen(server1,/RX 3 11 12 13 TX 3 21 22 23/),/RX 3 11 12 13 TX 3 21 22 23/);
    assert.match(await screen(client1,/TX 3 11 12 13 RX 3 21 22 23/),/TX 3 11 12 13 RX 3 21 22 23/);
    await tap(server1,48);assert.match(await screen(server1,/RX 3 11 12 13 TX 3 21 22 23/),/RX 3 11 12 13 TX 3 21 22 23/);
    assert.match(await screen(client2,/TX 3 11 12 13 RX 3 21 22 23/),/TX 3 11 12 13 RX 3 21 22 23/);

    // LAN 1 cannot address LAN 2's actual server despite identical port and address host suffix.
    await tap(client1,102);assert.match(await screen(client1,/Conexión LAN virtual rechazada: host-no-encontrado/),/Conexión LAN virtual rechazada: host-no-encontrado/);
    assert.match(await screen(server2,/LISTEN 4100/),/LISTEN 4100/);

    // Re-add the second client to LAN 2 and exchange bytes with its independent same-port server.
    await remove(client2);
    const client2b=await add("Client two","client",lane2);await open(client2b);
    await tap(client2b,96);await tap(server2,48);
    assert.match(await screen(server2,/RX 3 11 12 13 TX 3 21 22 23/),/RX 3 11 12 13 TX 3 21 22 23/);
    assert.match(await screen(client2b,/TX 3 11 12 13 RX 3 21 22 23/),/TX 3 11 12 13 RX 3 21 22 23/);

    // Graceful close preserves bytes already queued at the peer, then produces EOF.
    await tap(client1,192);await tap(server1,48);
    assert.match(await screen(server1,/RX 3 31 32 33 EOF -1/),/RX 3 31 32 33 EOF -1/);

    // A live guest read is interrupted by removing its server; forced teardown is an abort.
    await tap(client1,144);await tap(server1,48);
    assert.match(await screen(server1,/RX 3 99 12 13 HOLD OPEN/),/RX 3 99 12 13 HOLD OPEN/);
    await remove(server1);
    assert.match(await screen(client1,/socket-cerrado/),/socket-cerrado/);

    // A real DEX accept waiting on the other listener is bounded and removable.
    await tap(server2,48);await new Promise(r=>setTimeout(r,150));await remove(server2,9000);
    await remove(client1);await remove(client2b);
    assert.equal(await countTemps(),0,"all APK/session OPFS directories must be retired");

    // INTERNET permission and LAN membership are independent gates, never inferred from WISP.
    const noInternet=await add("Client without INTERNET","client-no-internet",lane2);await open(noInternet);
    await tap(noInternet,48);
    assert.match(await screen(noInternet,/Permission denied \(missing INTERNET permission\?\)/),/Permission denied \(missing INTERNET permission\?\)/);
    await remove(noInternet);
    const noLAN=await add("Client without LAN","client",null);await open(noLAN);
    await tap(noLAN,48);
    assert.match(await screen(noLAN,/Network is unreachable \(no LAN virtual attached\)/),/Network is unreachable \(no LAN virtual attached\)/);
    await remove(noLAN);
    assert.equal(await countTemps(),0,"permission and no-LAN negatives also leave no guest directories");
    await page.locator("#multi-emulador-lan").selectOption({label:lane1});await page.locator("#multi-emulador-lan-quitar").click();
    await page.locator("#multi-emulador-lan").selectOption({label:lane2});await page.locator("#multi-emulador-lan-quitar").click();
    assert.deepEqual(pageErrors,[]);assert.deepEqual(external,[]);
    console.log(`PASS ${browserType.name()}: real target-34 DEX Socket/ServerSocket guests, four concurrent Workers, same port across isolated LANs, ordered bytes both ways, orderly queued-bytes-before-EOF, cross-LAN denial, missing-INTERNET SecurityException, no-LAN ConnectException, forced-removal abort, blocked-accept cleanup, zero OPFS orphans, no outside requests`);
  } finally {
    try{await context?.close();await browser?.close();}finally{server.kill("SIGKILL");}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
