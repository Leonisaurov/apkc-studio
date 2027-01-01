const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {join}=require("node:path");
const playwright=require("playwright");
const motor=process.env.APKC_BROWSER||"firefox";
if(!["chromium","firefox","webkit"].includes(motor))throw Error("Motor inválido.");
const worker=`
let port;
onmessage=({data})=>{
  if(!port){port=data.port;port.onmessage=e=>postMessage(e.data);port.start();return;}
  port.postMessage(data);
};
`;
(async()=>{
  const codigo=await readFile(join(__dirname,"bluetooth-radio-virtual.mjs"));
  const server=createServer((req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    res.setHeader("Cross-Origin-Opener-Policy","same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'");
    if(path==="/radio.mjs")return res.writeHead(200,{"Content-Type":"text/javascript"}).end(codigo);
    if(path==="/worker.js")return res.writeHead(200,{"Content-Type":"text/javascript"}).end(worker);
    if(path==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><meta charset=utf-8><title>Radio virtual, laboratorio aislado</title>");
    res.writeHead(404).end();
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  let navegador;
  try{
    navegador=await playwright[motor].launch({executablePath:motor==="chromium"?(process.env.CHROME||undefined):undefined});
    const p=await navegador.newPage(),errores=[];
    p.on("pageerror",e=>errores.push(e.message));
    await p.goto("http://127.0.0.1:"+server.address().port+"/");
    const evidencia=await p.evaluate(async()=>{
      if(!isSecureContext||!crossOriginIsolated)throw Error("El laboratorio debe estar aislado.");
      const {crearRadioBluetoothVirtual}=await import("./radio.mjs");
      const r=crearRadioBluetoothVirtual({maxColaBytes:12,maxBloqueBytes:8,maxEnlaces:2,gatt:true});
      const uuid="00001101-0000-1000-8000-00805f9b34fb",permisos={scan:true,connect:true,advertise:true};
      const creados=[];
      const comprobar=(cond,razon)=>{if(!cond)throw Error(razon);};
      function crear(nombre,visible=true){
        const worker=new Worker("/worker.js"),{port1,port2}=new MessageChannel();
        const host=r.registrar({port:port1,nombre,radio:true,visible,permisos});
        worker.postMessage({port:port2},[port2]);creados.push({worker,host});
        let id=0;
        const rpc=(op,args={},repetir=false)=>new Promise((resolve,reject)=>{
          const actual=repetir?id:++id;
          const fin=e=>{
            if(e.data.id!==actual)return;
            clearTimeout(tope);worker.removeEventListener("message",fin);resolve(e.data);
          };
          const tope=setTimeout(()=>{worker.removeEventListener("message",fin);reject(Error("RPC sin respuesta"));},3000);
          worker.addEventListener("message",fin);worker.postMessage({id:actual,op,...args});
        });
        const ok=async(op,args)=>{const v=await rpc(op,args);comprobar(v.ok,JSON.stringify(v));return v.resultado;};
        const no=async(op,args,codigo)=>{const v=await rpc(op,args);comprobar(!v.ok&&v.codigo===codigo,JSON.stringify(v));};
        return {host,worker,ok,no,rpc};
      }
      const a=crear("A"),b=crear("B"),c=crear("C",false);
      try{
        r.establecerProximidad(a.host,b.host);
        comprobar((await a.ok("estado",{remitente:b.host.direccion})).direccion===a.host.direccion,"identidad del puerto");
        const encontrados=await a.ok("descubrir");
        comprobar(encontrados.length===1&&encontrados[0].direccion===b.host.direccion,"descubrimiento real");
        await b.ok("escuchar",{servicio:uuid});
        await a.no("conectar",{destino:b.host.direccion,servicio:uuid},"destino-no-vinculado");
        r.vincular(a.host,b.host);
        const x=(await a.ok("conectar",{destino:b.host.direccion,servicio:uuid})).enlace;
        const y=(await b.ok("aceptar",{servicio:uuid})).enlace;
        const esperado=[0,255,27,64,0,15,128,26,42,1,2,3];
        const primero=Uint8Array.from(esperado.slice(0,8)),segundo=Uint8Array.from(esperado.slice(8));
        await a.ok("escribir",{enlace:x,datos:primero});
        const duplicada=await a.rpc("escribir",{enlace:x,datos:Uint8Array.of(99)},true);
        comprobar(duplicada.codigo==="peticion-repetida","repetición");
        await a.ok("escribir",{enlace:x,datos:segundo});
        await a.no("escribir",{enlace:x,datos:Uint8Array.of(1)},"cola-llena");
        await c.no("leer",{enlace:x,maximo:8},"enlace-invalido");
        await a.ok("cerrar",{enlace:x});
        const datos=[...(await b.ok("leer",{enlace:y,maximo:8})).datos,...(await b.ok("leer",{enlace:y,maximo:8})).datos];
        comprobar(datos.every((n,i)=>n===esperado[i])&&datos.length===esperado.length,"bytes FIFO");
        comprobar((await b.ok("leer",{enlace:y,maximo:8})).estado==="fin","EOF");
        await b.ok("cerrar",{enlace:y});comprobar(r.estado().enlaces===0,"limpieza");
        // Prueba del coordinador GATT, no todavía de las clases Android.
        const le="0000180f-0000-1000-8000-00805f9b34fb",ch="00002a19-0000-1000-8000-00805f9b34fb";
        await b.ok("gattPublicar",{servicio:le,caracteristicas:[{uuid:ch,lectura:true,escritura:true,datos:Uint8Array.of(0,255)}]});
        comprobar((await a.ok("gattDescubrir")).length===0,"publicidad no implícita");
        await b.ok("gattAnunciar",{activo:true});
        comprobar((await a.ok("gattDescubrir",{servicio:le}))[0].direccion===b.host.direccion,"publicidad GATT");
        const g=(await a.ok("gattConectar",{destino:b.host.direccion})).enlace,ref={enlace:g,servicio:le,caracteristica:ch};
        await c.no("gattLeer",ref,"gatt-invalido");
        comprobar(String((await a.ok("gattLeer",ref)).datos)==="0,255","lectura GATT");
        await a.ok("gattEscribir",{...ref,datos:Uint8Array.of(13,0,254)});
        const gattDatos=[...(await b.ok("gattValorPropio",ref)).datos];
        comprobar(String(gattDatos)==="13,0,254","valor del servidor");
        const q=await a.ok("gattSolicitar",{...ref,tipo:"leer"});
        comprobar((await a.ok("gattResultado",{enlace:g,...q})).estado==="espera","sin respuesta inventada");
        const pedido=await b.ok("gattSolicitud");
        comprobar(pedido.tipo==="leer"&&pedido.remoto.direccion===a.host.direccion&&pedido.solicitud!==q.solicitud,"solicitud al servidor");
        await c.no("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(1)},"gatt-solicitud-invalida");
        await b.ok("gattResponder",{solicitud:pedido.solicitud,estado:0,datos:Uint8Array.of(7,255)});
        const respuesta=await a.ok("gattResultado",{enlace:g,...q});
        comprobar(respuesta.estado==="respuesta"&&respuesta.estadoGatt===0&&String(respuesta.datos)==="7,255","respuesta real");
        r.desvincular(a.host,b.host);await a.no("gattLeer",ref,"gatt-invalido");
        return {workers:3,aislado:crossOriginIsolated,descubiertos:encontrados.length,bytes:datos,fin:true,gattDatos,gattRevocado:true,gattRespuesta:[...respuesta.datos],
          enlaceAjenoRechazado:true,consentimiento:true,colaLimitada:true,repeticionRechazada:true};
      }finally{r.cerrar();for(const {worker} of creados)worker.terminate();}
    });
    assert.deepEqual(errores,[]);
    console.log("PASS",motor,JSON.stringify(evidencia));
  }finally{await navegador?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
