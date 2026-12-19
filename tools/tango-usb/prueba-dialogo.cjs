const {chromium}=require("playwright");
const {createServer}=require("node:http");
const {readFileSync}=require("node:fs");
const assert=require("node:assert/strict");
(async()=>{
  const html=`<!doctype html><button id="abrir">USB</button><main></main><script type="module">
  import {montarDialogoUsb} from "./dialogo.mjs";
  const stats=window.stats={elegir:0,confirmar:0,cerrar:0};
  const pin={dispositivo:"Android de prueba",paquete:"app.fixture.usb",sha256:"a".repeat(64)};
  const control={
    async seleccionar(e){if(!e.isTrusted)throw Error();stats.elegir++;if(window.esperar)await window.esperar.promise;window.perdida=Promise.withResolvers();return {estado:"seleccionado",perdida:window.perdida.promise};},
    async preparar(){return pin;},
    async confirmar(e,p){if(e.isTrusted&&p===pin)stats.confirmar++;if(window.commitPendiente)await window.commitPendiente.promise;return {estado:window.resultadoCommit||"no-confirmado"};},
    cerrar(){stats.cerrar++;},
  };
  const dialogo=montarDialogoUsb({contenedor:document.querySelector("main"),control});
  document.querySelector("#abrir").onclick=()=>dialogo.abrir({});
  </script>`;
  const server=createServer((req,res)=>{
    res.setHeader("Permissions-Policy","usb=()");
    const script=req.url==="/dialogo.mjs";
    res.setHeader("Content-Type",script?"text/javascript":"text/html");
    res.end(script?readFileSync(__dirname+"/dialogo.mjs"):html);
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
    const page=await browser.newPage();
    await page.goto("http://127.0.0.1:"+server.address().port);
    const boton=nombre=>page.getByRole("button",{name:nombre,exact:true});
    const abrir=()=>boton("USB").click();
    const dialog=page.getByRole("dialog",{name:"Instalar APK por USB"});
    await abrir();
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"Cancelar");
    assert.equal(await page.evaluate(()=>stats.elegir),0);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"abrir");
    assert.equal(await page.evaluate(()=>stats.confirmar),0);
    await page.evaluate(()=>window.esperar=Promise.withResolvers());
    await abrir();await boton("Elegir dispositivo").click();await boton("Cancelar").click();
    await page.evaluate(()=>{window.esperar.resolve();delete window.esperar;});
    assert.equal(await dialog.isVisible(),false);
    assert.equal(await page.evaluate(()=>stats.confirmar),0);
    await abrir();await boton("Elegir dispositivo").click();
    await dialog.getByText("app.fixture.usb",{exact:true}).waitFor();
    await dialog.getByText("a".repeat(64),{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"Cancelar");
    await boton("Instalar APK").click();
    await dialog.getByText(/No se pudo confirmar la instalación/).waitFor();
    assert.equal(await page.evaluate(()=>stats.confirmar),1);
    assert.equal(await boton("Instalar APK").isVisible(),false);
    await boton("Cerrar").click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),"abrir");
    await abrir();await boton("Elegir dispositivo").click();
    await boton("Instalar APK").waitFor();
    const antes=await page.evaluate(()=>stats.confirmar);
    await page.evaluate(()=>window.perdida.resolve());
    await dialog.getByText(/El dispositivo se desconectó/).waitFor();
    assert.equal(await boton("Instalar APK").isVisible(),false);
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"Elegir dispositivo");
    assert.equal(await page.evaluate(()=>stats.confirmar),antes);
    await boton("Elegir dispositivo").click();
    await boton("Instalar APK").waitFor();
    await boton("Cancelar").click();
    for (const salir of [()=>page.keyboard.press("Escape"),()=>boton("Dejar de esperar").click()]) {
      await page.evaluate(()=>{window.commitPendiente=Promise.withResolvers();window.resultadoCommit="instalado";});
      await abrir();await boton("Elegir dispositivo").click();
      await boton("Instalar APK").click();
      await boton("Dejar de esperar").waitFor();
      const intentos=await page.evaluate(()=>stats.confirmar);
      await salir();
      await dialog.getByText(/Revisa el dispositivo antes de volver a intentarlo/).waitFor();
      await page.evaluate(()=>window.commitPendiente.resolve());
      await dialog.getByText(/Revisa el dispositivo antes de volver a intentarlo/).waitFor();
      assert.equal(await dialog.getByText("APK instalada.",{exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>stats.confirmar),intentos);
      await boton("Cerrar").click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),"abrir");
    }
    console.log("PASS: teclado, foco, cancelación tardía y segundo clic en diálogo USB inerte");
  } finally {await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
