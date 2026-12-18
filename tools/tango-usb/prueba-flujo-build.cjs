const {chromium}=require("playwright");
const {createServer}=require("node:http");
const {readFileSync}=require("node:fs");
const {resolve}=require("node:path");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict");

// Run against an explicit Studio BuildService tree; no real USB, ADB, or signing.
const studio=resolve(process.argv[2]);
const rutaApk=process.argv[3];
const apkReal=rutaApk?readFileSync(rutaApk):null;
function huella(bytes){return createHash("sha256").update(bytes).digest("hex");}
const paqueteReal=apkReal?execFileSync(process.env.AAPT2,["dump","badging",rutaApk],{encoding:"utf8"}).match(/^package: name='([^']+)'/m)?.[1]:null;
if(apkReal)assert.ok(paqueteReal,"aapt2 debe reconocer el paquete del APK real");
const html=`<!doctype html><button id="usb">USB</button><main></main><script type="module">
import {montarDialogoUsb} from "/tools/tango-usb/dialogo.mjs";
import {crearRecibosBuildUsb} from "/tools/tango-usb/recibo-build.mjs";
import {crearControlInstalacionUsb} from "/tools/tango-usb/control.mjs";
import {crearSolicitudBuild, crearEjecucionBuild, prepararPublicacionBuild, sellarArtefactoBuild,
  coincideArtefacto, verificarArtefactoBuild} from "/servicio-build.mjs";

let recibo=null, perder;
const fixtureReal=${JSON.stringify(apkReal?{sha256:huella(apkReal),paquete:paqueteReal}:null)};
async function huella(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
const registro=window.registro=[];
const paquetes=new Map([["build-A","test.apkc.uno"],["build-B","test.apkc.dos"]]);
const control=crearControlInstalacionUsb({
  activacion:e=>e instanceof Event&&navigator.userActivation.isActive,
  verificar:ficha=>recibos.verificar(ficha),
  conexion:{
    async seleccionar(){perder=Promise.withResolvers();return {estado:"seleccionado",token:{}};},
    estadoSesion(){return {etiqueta:"Dispositivo simulado",perdida:perder.promise};},
    cerrar(){},
    async abrirInstalacion(_token,{paquete}){
      registro.push(["sesion",paquete]);
      return {
        async cargar(blob){registro.push(blob.size>1000?["apk",blob.size,await huella(await blob.arrayBuffer())]:["bytes",await blob.text()]);},
        async confirmar(){registro.push(["confirmar",paquete]);return {estado:"instalado",paquete};},
        async abandonar(){registro.push(["abandonar"]);},
      };
    },
  },
});
const recibos=crearRecibosBuildUsb({
  coincideArtefacto,verificarArtefactoBuild,
  invalidarConsentimiento:control.invalidarConfirmaciones,
  leerPaquete:async apk=>fixtureReal && await huella(await apk.arrayBuffer())===fixtureReal.sha256
    ?fixtureReal.paquete:paquetes.get(await apk.text()),
});
const dialogo=montarDialogoUsb({contenedor:document.querySelector("main"),control});
document.querySelector("#usb").onclick=()=>dialogo.abrir(recibo);
window.publicar=async (texto,{valido=true,alterar=false}={})=>{
  recibo=null;
  const ticket=recibos.iniciar();
  const solicitud=crearSolicitudBuild({proyecto:"/proyecto",tipo:"debug",
    sdk:{api:35,codename:"15",ruta:"/sdk/android.jar"},
    keystore:{ruta:"/sdk/debug.keystore",alias:"androiddebugkey"}});
  const ejecucion=crearEjecucionBuild(solicitud);
  ejecucion.avanzar("guardando"); ejecucion.avanzar("compilando");
  const captura={ruta:"/proyecto/build/app.apk",bytes:Array.isArray(texto)?new Uint8Array(texto):new TextEncoder().encode(texto)};
  const publicacion=await prepararPublicacionBuild(ejecucion,{
    verificar:()=>({tipo:"terminado",codigo:valido?0:1,consola:"v2 (APK Signature Scheme v2): ok"}),
    sellar:()=>sellarArtefactoBuild(ejecucion,solicitud,{ruta:captura.ruta,leerBytes:()=>captura.bytes}),
    descargar:()=>{},ofrecerDescarga:()=>{},
  });
  if(alterar)captura.bytes[0]^=1;
  recibo=await recibos.registrar(ticket,{solicitud,ejecucion,publicacion,captura});
  captura.bytes.fill(0);
  return recibo?.paquete ?? null;
};
</script>`;
const archivos=new Map([
  ...["servicio-build.mjs","catalogo-sdk.mjs"].map(x=>["/"+x,resolve(studio,x)]),
  ...["dialogo.mjs","recibo-build.mjs","control.mjs"].map(x=>["/tools/tango-usb/"+x,resolve(__dirname,x)]),
  ["/tango-instalacion.mjs",resolve(__dirname,"../../tango-instalacion.mjs")],
]);
const servidor=createServer((req,res)=>{
  res.setHeader("Permissions-Policy","usb=()");
  const archivo=archivos.get(req.url);
  if(!archivo&&req.url!=="/"){res.writeHead(404).end();return;}
  res.setHeader("Content-Type",archivo?"text/javascript":"text/html");
  res.end(archivo?readFileSync(archivo):html);
});
(async()=>{
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let b;
  try{
    b=await chromium.launch({executablePath:process.env.CHROME});
    const p=await b.newPage();
    p.setDefaultTimeout(5000); p.on("pageerror",e=>console.error(e));
    await p.goto("http://127.0.0.1:"+servidor.address().port);
    await p.waitForFunction(()=>typeof window.publicar==="function");
    const boton=name=>p.getByRole("button",{name,exact:true});
    const publicar=(txt,opts)=>p.evaluate(([t,o])=>window.publicar(t,o),[txt,opts]);
    const lista=()=>p.evaluate(()=>window.registro);
    const abrir=()=>boton("USB").click();
    const elegir=()=>boton("Elegir dispositivo").click();
    const confirmar=()=>boton("Instalar APK").click();
    for(const opts of [{valido:false},{alterar:true}]) {
      assert.equal(await publicar("build-A",opts),null);
      await abrir();
      await p.getByText("Compila y verifica una APK antes de instalarla.").waitFor();
      assert.deepEqual(await lista(),[]);
      await boton("Cerrar").click();
    }

    assert.equal(await publicar("build-A"),"test.apkc.uno");
    await abrir();await elegir();
    await p.getByText("test.apkc.uno",{exact:true}).waitFor();
    await p.getByText(createHash("sha256").update("build-A").digest("hex"),{exact:true}).waitFor();
    assert.deepEqual(await lista(),[]);
    assert.equal(await publicar("build-B"),"test.apkc.dos");
    await confirmar();
    await p.getByText("No se instaló la APK.",{exact:true}).waitFor();
    assert.deepEqual(await lista(),[],"una confirmación anterior no abre sesión");
    await boton("Cerrar").click();

    await abrir();await elegir();
    await p.getByText("test.apkc.dos",{exact:true}).waitFor();
    assert.deepEqual(await lista(),[]);
    await confirmar();
    await p.getByText("APK instalada.",{exact:true}).waitFor();
    assert.deepEqual(await lista(),[["sesion","test.apkc.dos"],["bytes","build-B"],["confirmar","test.apkc.dos"]]);
    if(apkReal){
      await boton("Cerrar").click();
      const previo=await lista();
      assert.equal(await publicar([...apkReal],{alterar:true}),null);
      assert.deepEqual(await lista(),previo);
      assert.equal(await publicar([...apkReal]),paqueteReal);
      await abrir();await elegir();
      await p.getByText(paqueteReal,{exact:true}).waitFor();
      await p.getByText(huella(apkReal),{exact:true}).waitFor();
      assert.deepEqual(await lista(),previo,"elegir no entrega bytes ni abre sesión");
      await confirmar();
      await p.getByText("APK instalada.",{exact:true}).waitFor();
      assert.deepEqual(await lista(),[...previo,["sesion",paqueteReal],
        ["apk",apkReal.length,huella(apkReal)],["confirmar",paqueteReal]]);
      console.log("APK_REAL_REPLAY_OK",paqueteReal,apkReal.length,huella(apkReal));
    }
    console.log("PASS: BuildService → recibo → diálogo → dispositivo simulado; sin reuso del consentimiento");
  }finally{await b?.close();await new Promise(r=>servidor.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
