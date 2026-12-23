const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, realpath } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const dist = await realpath(process.argv[2]);
  const prefijo = "/apkc-studio/";
  const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
    ".xml":"application/xml", ".css":"text/css", ".json":"application/json", ".wasm":"application/wasm" };
  const servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://127.0.0.1").pathname;
    if (!ruta.startsWith(prefijo)) return res.writeHead(404).end();
    const local = resolve(dist, ruta.slice(prefijo.length) || "index.html");
    if (!local.startsWith(dist+sep)) return res.writeHead(404).end();
    try {
      const bytes=await readFile(local);
      res.writeHead(200, {
        "Content-Type": mime[extname(local)] || "application/octet-stream",
        "Cross-Origin-Opener-Policy":"same-origin", "Cross-Origin-Embedder-Policy":"require-corp",
      }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>servidor.listen(0,"127.0.0.1",r));
  let navegador;
  try {
    navegador = await chromium.launch({executablePath:process.env.CHROME});
    const contexto = await navegador.newContext(process.env.APKC_PRUEBA_TACTIL ?
      {viewport:{width:390,height:720},hasTouch:true,isMobile:true} : {});
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    await a.getByText("Aquí aparecerán los proyectos que crees, importes o prepares para editar.",{exact:true}).waitFor();
    const b=await abrir();
    const ids = Array.from({length:3},(_,i)=>"abcdefde-abcd-4abc-8abc-"+String(i).padStart(12,"0"));
    const ruta = id => "proyectos/"+id;
    const acceso=(p, archivo, escribir)=>p.evaluate(async({archivo,escribir})=>{
      const partes=archivo.split("/");
      let d=await navigator.storage.getDirectory();
      try {
        for(const nombre of partes.slice(0,-1)) d=await d.getDirectoryHandle(nombre,{create:escribir!==undefined});
        const f=await d.getFileHandle(partes.at(-1),{create:escribir!==undefined});
        if(escribir===undefined) return [...new Uint8Array(await (await f.getFile()).arrayBuffer())];
        const w=await f.createWritable();
        await w.write(Uint8Array.from(escribir)); await w.close();
        return true;
      }catch(e){if(e.name==="NotFoundError")return null;throw e;}
    },{archivo,escribir});
    const texto=async(p,path)=>Buffer.from(await acceso(p,path)).toString("utf8");
    const guardar=(p,path,s)=>acceso(p,path,[...Buffer.from(s)]);
    const preparar=(p,id)=>p.evaluate(async id=>{
      const {hospedador}=await import("./pestana.js");
      const {abrirRegistroCopias,crearCopiaProyectoLegacy}=await import("./copia-proyecto-legacy.mjs");
      const registro=await abrirRegistroCopias();
      try {
        const copia=crearCopiaProyectoLegacy({fs:hospedador,registro,generacionActual:()=>"fixture",generarId:()=>id});
        const t=await copia.preparar({nombre:"Copia "+id.at(-1),build:{minSdk:21,targetSdk:34,compileSdk:34}});
        return (await copia.confirmar(t)).identidad.id;
      } finally { registro.cerrar(); }
    },id);
    const xml='<manifest package="com.ejemplo.app" xmlns:a="http://schemas.android.com/apk/res/android">'+
      '<uses-sdk a:minSdkVersion="21" a:targetSdkVersion="34"/><application/></manifest>';
    const rel="res/raw/nota.txt", marcador="/sdk/estado-prueba.txt";
    await guardar(a,"proyecto/AndroidManifest.xml",xml);
    await guardar(a,"proyecto/"+rel,"\ufeffprimera\r\nsegunda\r\n");
    await guardar(a,"proyecto/res/raw/lineas-mixtas.txt","a\r\nb\nc\n");
    await acceso(a,"proyecto/res/raw/binario.dat",[0,255,24,82]);
    await guardar(a,marcador.slice(1),"SDK intacto");
    await preparar(a,ids[0]);
    await guardar(a,"proyecto/"+rel,"otra copia\n");
    await preparar(a,ids[1]);
    await guardar(a,"proyecto/"+rel,"original intacto");
    const asistente=async id=>{
      const p=await contexto.newPage();
      await p.goto(url+"consulta-copia.html#"+id);
      await p.getByRole("button",{name:"Abrir copia editable",exact:true}).click();
      await p.waitForURL(/\/editor-copia\.html#[a-f0-9-]+$/);
      await p.locator("#archivos").waitFor({state:"visible"});
      await p.locator("#texto").waitFor({state:"visible"});
      assert.equal(p.workers().length,0);
      return p;
    };
    const vista=await asistente(ids[0]), otra=await asistente(ids[1]);
    const idA=new URL(vista.url()).hash.slice(1), idB=new URL(otra.url()).hash.slice(1);
    assert.notEqual(idA,idB);
    const campo=p=>p.locator("#texto"), selector=p=>p.locator("#archivos");
    const elegir=async(p,r)=>{
      await selector(p).selectOption(r);
      await p.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    };
    const estado=p=>p.locator("#estado");
    const guardarVista=async p=>{
      await p.getByRole("button",{name:"Guardar",exact:true}).click();
      await p.getByText("Guardado.",{exact:true}).waitFor();
    };
    await elegir(vista,rel); await elegir(otra,rel);
    assert.equal(await campo(vista).inputValue(),"primera\nsegunda\n");
    assert.equal(await campo(otra).inputValue(),"otra copia\n");
    assert.equal(await vista.locator("#guardar").isDisabled(),true);

    await campo(vista).fill("edición A\nsegunda\n");
    await vista.getByText("Cambios sin guardar.",{exact:true}).waitFor();
    assert.equal(await selector(vista).isDisabled(),false);
    assert.equal(await vista.locator("#exportar-copia").isDisabled(),true);
    await vista.getByText("Guarda o descarta los cambios pendientes para exportar el proyecto.").waitFor();
    // Debe quedar sin tocar aunque transcurra el debounce del DocumentStore.
    await new Promise(r=>setTimeout(r,900));
    assert.equal(await texto(a,ruta(idA)+"/"+rel),"\ufeffprimera\r\nsegunda\r\n");
    await guardarVista(vista);
    assert.equal(await texto(a,ruta(idA)+"/"+rel),"\ufeffedición A\r\nsegunda\r\n");
    assert.equal(await texto(a,ruta(idB)+"/"+rel),"otra copia\n");
    assert.equal(await texto(a,ruta(ids[0])+"/"+rel),"\ufeffprimera\r\nsegunda\r\n");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    assert.equal(await texto(a,marcador.slice(1)),"SDK intacto");
    console.log("PASS: guardado explícito conserva BOM y CRLF, y separa dos proyectos, instantánea, original y SDK");

    const mismo=await contexto.newPage();
    await mismo.goto(vista.url());
    await elegir(mismo,rel);
    await campo(mismo).fill("borrador de la segunda pestaña\nsegunda\n");
    await campo(vista).fill("cambio de la primera pestaña\nsegunda\n");
    await guardarVista(vista);
    await mismo.getByText(/Otra pestaña cambió este archivo/).waitFor();
    assert.equal(await campo(mismo).inputValue(),"borrador de la segunda pestaña\nsegunda\n");
    assert.equal(await mismo.locator("#guardar").isDisabled(),true);
    assert.equal(await mismo.locator("#exportar-copia").isDisabled(),true);
    await mismo.getByRole("button",{name:"Descartar mi borrador"}).click();
    await mismo.waitForFunction(()=>document.querySelector("#texto").value.startsWith("cambio de la primera pestaña"));
    await mismo.reload();
    await elegir(mismo,rel);
    assert.equal(await campo(mismo).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    console.log("PASS: en dos pestañas de la misma raíz, el conflicto conserva el borrador y permite recargar la versión guardada");

    await elegir(vista,"res/raw/binario.dat");
    assert.equal(await campo(vista).isVisible(),false);
    assert.equal(await vista.locator("#guardar").isDisabled(),true);
    await elegir(vista,"res/raw/lineas-mixtas.txt");
    assert.equal(await campo(vista).evaluate(e=>e.readOnly),true);
    await elegir(vista,"AndroidManifest.xml");
    await campo(vista).fill('<manifest package="com.otra.app"/>');
    await vista.locator("#guardar").click();
    await vista.getByText(/Conserva el elemento manifest y el paquete/).waitFor();
    assert.equal(await texto(a,ruta(idA)+"/AndroidManifest.xml"),xml);
    await vista.getByRole("button",{name:"Descartar mi borrador"}).click();
    await vista.waitForFunction(()=>document.querySelector("#texto").value.includes("com.ejemplo.app"));

    const falsificada=await contexto.newPage();
    await falsificada.goto(url+"editor-copia.html#"+ids[0]);
    await falsificada.getByText(/No hay un proyecto editable listo/).waitFor();
    assert.equal(await falsificada.locator("#vista").isVisible(),false);
    const rechazadas=await otra.evaluate(async id=>{
      const m=await import("./editor-copia-opfs.mjs");
      const opfs=await m.abrirArchivosEditables(id);
      const rutas=["/proyecto/AndroidManifest.xml",opfs.contexto.rutas.raiz+"/../AndroidManifest.xml","/sdk/estado-prueba.txt"];
      return Promise.all(rutas.map(async r=>{
        try{ await opfs.fs.escribir(r,new TextEncoder().encode("no escribir"));return false; }
        catch{return true;}
      }));
    },idB);
    assert.deepEqual(rechazadas,[true,true,true]);
    assert.match(await estado(vista).textContent(),/Guardado manual/);

    await a.bringToFront();
    await a.evaluate(()=>import("./idioma.js").then(m=>m.aplicarIdioma("en")));
    await a.getByRole("heading",{name:"Editable projects",exact:true}).waitFor();
    await a.evaluate(()=>import("./idioma.js").then(m=>m.aplicarIdioma("es")));
    // Registros sin publicar o con directorio ausente no se ofrecen en Inicio.
    const pendientes=await a.evaluate(async()=>{
      const db=await new Promise((ok,no)=>{
        const r=indexedDB.open("apkc-studio-proyectos-editables",1);
        r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
      });
      try {
        const pendientes={pendiente:crypto.randomUUID(),listo:crypto.randomUUID()};
        const opfs=await navigator.storage.getDirectory();
        const raiz=await opfs.getDirectoryHandle("proyectos");
        await raiz.getDirectoryHandle(pendientes.pendiente,{create:true});
        await new Promise((ok,no)=>{
          const t=db.transaction("proyectos","readwrite");
          const s=t.objectStore("proyectos"), r=s.getAll();
          r.onsuccess=()=>{
            for(const estado of ["pendiente","listo"]){
              const id=pendientes[estado], registro={...r.result[0],origen:crypto.randomUUID(),estado,ordenApertura:0,
                identidad:{...r.result[0].identidad,id,root:"/proyectos/"+id,nombre:"No ofrecer"}};
              s.add(registro);
            }
          };
          t.oncomplete=ok;t.onabort=()=>no(t.error);
        });
        return pendientes;
      }finally {db.close();}
    });
    const fuera=["build/app.apk","sdk/android.jar","llaves/debug.jks",".git/config",
      ".env.local","res/raw/test.PK8","res/raw/oculto.apk","local.properties"];
    for (const f of fuera) await guardar(a,ruta(idA)+"/"+f,"archivo ajeno al ZIP");
    await guardar(a,"llaves/"+idA+"/debug.jks","llave intacta");
    await contexto.setOffline(true);
    await a.reload();
    await a.bringToFront();
    // El shell conserva la apertura automática del proyecto legacy al recargar.
    // Volver a Inicio debe ofrecer las dos copias sin activar ninguna.
    await a.waitForFunction(()=>document.body.dataset.vista==="pestana");
    await a.locator('button[data-vista="crear"]:visible').first().click();
    const inicio=a.locator("#proyectos-editables-inicio");
    await inicio.getByRole("link",{name:"Copia 0 (edición)",exact:true}).waitFor();
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]:visible').count(),2);
    assert.equal(await inicio.locator('a[data-abrir-proyecto="externo"]:visible').count(),2);
    const retomar=async(nombre,id)=>{
      await a.bringToFront();
      const enlace=inicio.getByRole("link",{name:nombre,exact:true});
      assert.equal(await enlace.getAttribute("href"),"./editor-copia.html#"+id);
      // La navegación principal ahora es en esta pestaña. Esta prueba de
      // ventanas independientes usa la alternativa explícita ↗.
      const externo=inicio.locator('a[data-abrir-proyecto="externo"][href="./editor-copia.html#'+id+'"]');
      assert.equal(await externo.getAttribute("target"),"_blank");
      const [p]=await Promise.all([a.waitForEvent("popup"),externo.click()]);
      await elegir(p,rel);
      assert.equal(new URL(p.url()).hash,"#"+id);
      return p;
    };
    const reabiertaA=await retomar("Copia 0 (edición)",idA), reabiertaB=await retomar("Copia 1 (edición)",idB);
    assert.equal(await campo(reabiertaA).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    assert.equal(await campo(reabiertaB).inputValue(),"otra copia\n");
    // El escritor cooperativo mantiene el candado entre dos escrituras. La
    // exportación debe esperar, y después capturar las dos en la misma revisión.
    await vista.evaluate(async id=>{
      let aviso;
      const adquirido=new Promise(r=>aviso=r);
      window.pruebaCandadoZip=navigator.locks.request("apkc-studio:/proyectos/"+id,async()=>{
        let d=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos");
        d=await (await (await d.getDirectoryHandle(id)).getDirectoryHandle("res")).getDirectoryHandle("raw");
        const escribir=async(n,s)=>{
          const w=await (await d.getFileHandle(n,{create:true})).createWritable();
          await w.write(s);await w.close();
        };
        await escribir("revision1.txt","nueva");
        await new Promise(r=>{window.liberarZip=r; aviso();});
        await escribir("revision2.txt","nueva");
      });
      await adquirido;
    },idA);
    const pulsarExportar=p=>{
      const boton=p.getByRole("button",{name:"Exportar proyecto guardado (.zip)",exact:true});
      return process.env.APKC_PRUEBA_TACTIL ? boton.tap() : boton.click();
    };
    const pendienteA=reabiertaA.waitForEvent("download");
    await pulsarExportar(reabiertaA);
    await reabiertaA.waitForFunction(async id=>(await navigator.locks.query()).pending
      .some(l=>l.name==="apkc-studio:/proyectos/"+id),idA);
    // Otra copia puede exportarse mientras A sigue bloqueada.
    const [archivoB]=await Promise.all([reabiertaB.waitForEvent("download"),pulsarExportar(reabiertaB)]);
    await vista.evaluate(async()=>{window.liberarZip();await window.pruebaCandadoZip;});
    const archivoA=await pendienteA;
    assert.equal(archivoA.suggestedFilename(),"com.ejemplo.app.zip");
    const revisar=async(p,archivo)=>{
      const bytes=await readFile(await archivo.path());
      return p.evaluate(async bytes=>{
        const {normalizarEntradas,leerZip}=await import("./proyecto.js");
        return Object.fromEntries(normalizarEntradas(await leerZip(Uint8Array.from(bytes)))
          .filter(e=>!e.dir).map(e=>[e.ruta,[...e.datos]]));
      },[...bytes]);
    };
    const aa=await revisar(reabiertaA,archivoA), bb=await revisar(reabiertaB,archivoB);
    for(const [zip,nota] of [[aa,"\ufeffcambio de la primera pestaña\r\nsegunda\r\n"],[bb,"otra copia\n"]]){
      assert.deepEqual(zip[rel],[...Buffer.from(nota)]);
      assert.deepEqual(zip["AndroidManifest.xml"],[...Buffer.from(xml)]);
      assert.deepEqual(zip["res/raw/binario.dat"],[0,255,24,82]);
      assert.deepEqual(zip["res/raw/lineas-mixtas.txt"],[...Buffer.from("a\r\nb\nc\n")]);
      for(const f of fuera) assert.equal(zip[f],undefined,f);
    }
    assert.equal(Buffer.from(aa["res/raw/revision1.txt"]).toString(),"nueva");
    assert.equal(Buffer.from(aa["res/raw/revision2.txt"]).toString(),"nueva");
    assert.equal(bb["res/raw/revision1.txt"],undefined);
    assert.equal(await texto(a,"llaves/"+idA+"/debug.jks"),"llave intacta");
    assert.equal(await texto(a,marcador.slice(1)),"SDK intacto");
    assert.equal(await texto(a,ruta(ids[0])+"/"+rel),"\ufeffprimera\r\nsegunda\r\n");
    // Usar el flujo original y cancelar en su puerta de confirmación.
    const confirmar=a.waitForEvent("dialog");
    const importar=a.evaluate(async bytes=>{
      const {importarProyecto}=await import("./pestana.js");
      await importarProyecto(new File([Uint8Array.from(bytes)],"copia.zip",{type:"application/zip"}));
    },[...await readFile(await archivoA.path())]);
    const aviso=await confirmar;
    assert.match(aviso.message(),/reemplaza el proyecto actual \(6 ficheros\)/);
    await aviso.dismiss(); await importar;
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: ZIP offline de dos proyectos, bytes exactos y candado; el importador lo acepta sin reemplazar el original");
    await reabiertaA.close();await reabiertaB.close();
    const inicioEn=async p=>{
      await p.bringToFront();
      await p.waitForFunction(()=>document.body.dataset.vista==="pestana");
      await p.locator('button[data-vista="crear"]:visible').first().click();
      return p.locator("#proyectos-editables-inicio");
    };
    const segundoInicio=await contexto.newPage();
    await segundoInicio.goto(url);
    const listaB=await inicioEn(segundoInicio);
    const nombreAnterior="Copia 0 (edición)", nuevoNombre="Mapa • edición dos";
    const botonRenombrar=(l,n)=>l.getByRole("button",{name:"Renombrar proyecto: "+n,exact:true});
    const abrirDialogo=async(p,l)=>{
      await p.bringToFront();
      const ctl=botonRenombrar(l,nombreAnterior);
      if(process.env.APKC_PRUEBA_TACTIL)await ctl.tap();else await ctl.click();
      const d=p.getByRole("dialog",{name:"Renombrar proyecto",exact:true});
      const nombre=d.getByRole("textbox",{name:"Nombre del proyecto"});
      assert.equal(await nombre.inputValue(),nombreAnterior);
      return {d,nombre,guardar:d.getByRole("button",{name:"Guardar nombre",exact:true})};
    };
    function leerRegistro(p,id) {
      return p.evaluate(async(id)=>{
        const {leerContextoProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
        return await leerContextoProyectoEditable(id);
      },id);
    }
    const antes=await leerRegistro(a,idA), antesOtra=await leerRegistro(a,idB);
    // En la segunda pestaña queda abierto un formulario con un nombre obsoleto.
    const anterior=await abrirDialogo(segundoInicio,listaB);
    const actual=await abrirDialogo(a,inicio);
    await actual.nombre.fill("   ");
    await actual.guardar.click();
    await actual.d.getByRole("alert").filter({hasText:"Escribe un nombre válido"}).waitFor();
    assert.deepEqual(await leerRegistro(a,idA),antes);
    await actual.nombre.fill(nuevoNombre);
    await actual.guardar.click();
    await actual.d.waitFor({state:"hidden"});
    await inicio.getByRole("link",{name:nuevoNombre,exact:true}).waitFor();
    assert.equal(await botonRenombrar(inicio,nuevoNombre).evaluate(e=>e===document.activeElement),true);
    const despues=await leerRegistro(a,idA);
    assert.equal(despues.identidad.nombre,nuevoNombre);
    assert.deepEqual({...despues,identidad:{...despues.identidad,
      nombre:antes.identidad.nombre,actualizadoEn:antes.identidad.actualizadoEn}},antes);
    assert.deepEqual(await leerRegistro(a,idB),antesOtra);
    await segundoInicio.bringToFront();
    await anterior.nombre.fill("No sobrescribir");
    await anterior.guardar.click();
    await anterior.d.getByRole("alert").filter({hasText:"Otra pestaña cambió el nombre"}).waitFor();
    assert.deepEqual(await leerRegistro(segundoInicio,idA),despues);
    await anterior.d.getByRole("button",{name:"Cancelar",exact:true}).click();
    assert.equal(await listaB.getByRole("link",{name:nuevoNombre,exact:true}).getAttribute("href"),
      "./editor-copia.html#"+idA);
    await a.reload();
    await inicioEn(a);
    const renombrada=await retomar(nuevoNombre,idA);
    await renombrada.getByRole("heading",{name:nuevoNombre,exact:true}).waitFor();
    assert.equal(await campo(renombrada).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    assert.equal(await texto(a,ruta(ids[0])+"/"+rel),"\ufeffprimera\r\nsegunda\r\n");
    assert.equal(await texto(a,marcador.slice(1)),"SDK intacto");
    assert.equal(await texto(a,"llaves/"+idA+"/debug.jks"),"llave intacta");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    await renombrada.close();await segundoInicio.close();
    await a.bringToFront();
    await inicio.getByRole("button",{name:"Importar ZIP como proyecto nuevo",exact:true}).click();
    const imp=a.getByRole("dialog",{name:"Importar ZIP como proyecto nuevo"});
    const cargar=buffer=>imp.locator('input[type="file"]').setInputFiles({
      name:"proyecto.zip",mimeType:"application/zip",buffer});
    const botonImportar=imp.getByRole("button",{name:"Importar",exact:true});
    await cargar(Buffer.from("esto no es un ZIP"));
    await imp.getByLabel("API de compilación").selectOption("34");
    await botonImportar.click();
    await imp.getByRole("alert").filter({hasText:"no es un zip"}).waitFor();
    const bytesZip=await readFile(await archivoA.path());
    await cargar(bytesZip);
    await imp.getByLabel("Nombre del proyecto").fill("Importado offline");
    await imp.getByLabel("API de compilación").selectOption("33");
    await botonImportar.click();
    await imp.getByRole("alert").filter({hasText:"cubra targetSdkVersion"}).waitFor();
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]:visible').count(),2);
    await imp.getByLabel("API de compilación").selectOption("34");
    await botonImportar.click();
    await imp.waitFor({state:"hidden"});
    const reimportada=inicio.getByRole("link",{name:"Importado offline",exact:true});
    const nuevoId=(await reimportada.getAttribute("href")).split("#")[1];
    assert.notEqual(nuevoId,idA);
    assert.notEqual(nuevoId,idB);
    const recibo=await leerRegistro(a,nuevoId);
    assert.equal(recibo.identidad.package,"com.ejemplo.app");
    const nuevo=await retomar("Importado offline",nuevoId);
    assert.equal(await campo(nuevo).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    for (const [rel,bytes] of Object.entries(aa))
      assert.deepEqual(await acceso(a,ruta(nuevoId)+"/"+rel),bytes);
    assert.equal(await acceso(a,"llaves/"+nuevoId+"/debug.jks"),null);
    await nuevo.close();
    const pruebaAborto=await vista.evaluate(async ({datos,manifiesto})=>{
      const {importarProyectoEditableZip,listarProyectosEditables}=await import("./proyecto-editable-opfs.mjs");
      const {zipDelArbol}=await import("./proyecto.js");
      const opfs=await navigator.storage.getDirectory();
      const proyectos=await opfs.getDirectoryHandle("proyectos");
      const inventario=async()=>{
        const lista=[];for await(const h of proyectos.keys())lista.push(h);
        return lista.sort().join("|");
      };
      const antes=await inventario();
      const fichero=new File([Uint8Array.from(datos)],"cancelar.zip");
      const ctrl=new AbortController();
      const original=FileSystemFileHandle.prototype.createWritable;
      let escrito=false, motivo;
      FileSystemFileHandle.prototype.createWritable=async function(...args) {
        const real=await original.apply(this,args);
        if(this.name!=="AndroidManifest.xml")return real;
        return {write:real.write.bind(real),abort:real.abort.bind(real),close:async()=>{
          await real.close();escrito=true;ctrl.abort();
        }};
      };
      try {await importarProyectoEditableZip(fichero,{nombre:"No publicar",api:34,signal:ctrl.signal});}
      catch(e){motivo=e.name}
      finally{FileSystemFileHandle.prototype.createWritable=original;}
      if(!escrito || motivo!=="AbortError" || (await inventario())!==antes)
        throw new Error("La cancelación no retiró solo su carpeta parcial.");
      if((await listarProyectosEditables()).some(p=>p.nombre==="No publicar"))
        throw new Error("Se publicó la importación interrumpida.");
      const privada=new File([zipDelArbol([
        ["AndroidManifest.xml",manifiesto],["res/raw/dato.bin",new Uint8Array([5,4,3])],
        ["llaves/debug.jks","clave"],["sdk/android.jar","sdk"],["res/raw/aplicacion.apk","apk"]
      ])],"privada.zip");
      const privado=await importarProyectoEditableZip(privada,{nombre:"Sin artefactos",api:34});
      return privado.identidad.id;
    },{datos:[...bytesZip],manifiesto:xml});
    assert.deepEqual(await acceso(a,ruta(pruebaAborto)+"/res/raw/dato.bin"),[5,4,3]);
    for(const privado of ["llaves/debug.jks","sdk/android.jar","res/raw/aplicacion.apk"])
      assert.equal(await acceso(a,ruta(pruebaAborto)+"/"+privado),null);
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    assert.equal(await texto(a,ruta(idA)+"/"+rel),"\ufeffcambio de la primera pestaña\r\nsegunda\r\n");
    await a.reload();await inicioEn(a);
    await inicio.getByRole("link",{name:"Importado offline",exact:true}).waitFor();
    console.log("PASS: ZIP reimportado offline como nuevo proyecto; mismo paquete, bytes exactos, inválidos y cancelación no publicados");

    console.log("PASS: renombrar offline en Inicio conserva identidad y archivos; otra pestaña no sobrescribe un nombre nuevo");
    console.log("PASS: Inicio offline abre dos proyectos editables por UUID y omite instantáneas, pendientes y raíces ausentes");
    await a.bringToFront();
    const abrirPlantilla=inicio.getByRole("button",{name:"Crear desde plantilla",exact:true});
    const dPlantilla=a.getByRole("dialog",{name:"Crear desde plantilla",exact:true});
    const nombrePlantilla=dPlantilla.getByLabel("Nombre del proyecto");
    const paquetePlantilla=dPlantilla.getByLabel("Package");
    const tipoPlantilla=dPlantilla.locator("#tipo-plantilla-editable");
    const apiPlantilla=dPlantilla.getByLabel("API de compilación y objetivo");
    const crearPlantilla=dPlantilla.getByRole("button",{name:"Crear proyecto",exact:true});
    const prepararPlantilla=async(nombre,plantilla,api)=>{
      if(process.env.APKC_PRUEBA_TACTIL) await abrirPlantilla.tap(); else await abrirPlantilla.click();
      await nombrePlantilla.fill(nombre);
      await paquetePlantilla.fill("com.ejemplo.app");
      await tipoPlantilla.selectOption(plantilla);
      await apiPlantilla.selectOption(api);
    };
    const cuenta=await inicio.locator('a[data-abrir-proyecto="local"]:visible').count();
    await prepararPlantilla("Error o cancelación","hola","34");
    await paquetePlantilla.fill("Paquete inválido");
    await crearPlantilla.click();
    await dPlantilla.getByRole("alert").filter({hasText:"package debe ser minúsculas"}).waitFor();
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]').count(),cuenta);
    await dPlantilla.getByRole("button",{name:"Cancelar",exact:true}).click();
    const cancelada=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla,listarProyectosEditables}=await import("./proyecto-editable-opfs.mjs");
      const original=FileSystemFileHandle.prototype.createWritable;
      const ctrl=new AbortController();
      let escrito=false, cancelado=false;
      FileSystemFileHandle.prototype.createWritable=async function(...args) {
        const real=await original.apply(this,args);
        if(this.name!=="AndroidManifest.xml")return real;
        return {write:real.write.bind(real),abort:real.abort.bind(real),close:async()=>{
          await real.close();escrito=true;ctrl.abort();
        }};
      };
      try {await crearProyectoEditablePlantilla({nombre:"Plantilla interrumpida",paquete:"com.ejemplo.app",
        plantilla:"contador",api:34,signal:ctrl.signal});}
      catch(e){cancelado=e.name==="AbortError";}
      finally{FileSystemFileHandle.prototype.createWritable=original;}
      return escrito && cancelado && !(await listarProyectosEditables()).some(p=>p.nombre==="Plantilla interrumpida");
    });
    assert.equal(cancelada,true);
    const proyectosNuevos=[];
    for(const [nombre,plantilla,api] of [["Hola $& Álbum","hola","33"],["Contador offline","contador","34"]]){
      await prepararPlantilla(nombre,plantilla,api);
      await crearPlantilla.click();
      await dPlantilla.waitFor({state:"hidden"});
      const enlace=inicio.getByRole("link",{name:nombre,exact:true});
      const id=(await enlace.getAttribute("href")).split("#")[1];
      const datos=await leerRegistro(a,id);
      assert.equal(datos.identidad.package,"com.ejemplo.app");
      assert.equal(datos.identidad.build.compileSdk,Number(api));
      assert.equal(datos.identidad.build.targetSdk,Number(api));
      assert.equal(datos.identidad.build.minSdk,21);
      const externo=inicio.locator('a[data-abrir-proyecto="externo"][href="./editor-copia.html#'+id+'"]');
      const [editor]=await Promise.all([a.waitForEvent("popup"),externo.click()]);
      await editor.getByRole("heading",{name:nombre,exact:true}).waitFor();
      assert.equal(new URL(editor.url()).hash,"#"+id);
      assert.equal(editor.workers().length,0);
      const [zip]=await Promise.all([editor.waitForEvent("download"),pulsarExportar(editor)]);
      const archivos=await revisar(editor,zip);
      const xmlGenerado=Buffer.from(archivos["AndroidManifest.xml"]).toString("utf8");
      assert.ok(xmlGenerado.includes('android:targetSdkVersion="'+api+'"'));
      assert.ok(xmlGenerado.includes('package="com.ejemplo.app"'));
      if(plantilla==="hola") assert.equal(xmlGenerado.split("Hola $&amp; Álbum").length-1,2);
      const java=Buffer.from(archivos["src/com/ejemplo/app/MainActivity.java"]).toString("utf8");
      assert.equal(java.includes("contador"),plantilla==="contador");
      for(const [k,bytes] of Object.entries(archivos)) assert.deepEqual(await acceso(a,ruta(id)+"/"+k),bytes);
      assert.equal(await acceso(a,"llaves/"+id+"/debug.jks"),null);
      assert.equal(await acceso(a,ruta(id)+"/build/app.apk"),null);
      proyectosNuevos.push(id);await editor.close();
    }
    assert.notEqual(proyectosNuevos[0],proyectosNuevos[1]);
    await a.reload();await inicioEn(a);
    await inicio.getByRole("link",{name:"Contador offline",exact:true}).waitFor();
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    assert.equal(await texto(a,marcador.slice(1)),"SDK intacto");
    console.log("PASS: Hola mundo y Contador se crean, abren y exportan offline; mismo paquete, raíces distintas y legacy intacto");
    // Inicio duplica una revisión guardada de una pestaña de edición,
    // sin copiar su borrador ni consultar la red o el compilador.
    const origenEditor=await retomar(nuevoNombre,idA);
    await campo(origenEditor).fill("borrador privado del origen");
    const inventarioCopia=p=>p.evaluate(async()=>{
      const raiz=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos");
      const entradas=[];
      for await(const nombre of raiz.keys()) entradas.push(nombre);
      return entradas.sort();
    });
    const antesCopia=await inventarioCopia(a);
    const filasAntes=await inicio.locator('a[data-abrir-proyecto="local"]:visible').count();
    const dCopia=a.getByRole("dialog",{name:"Duplicar proyecto",exact:true});
    const botonCopia=inicio.getByRole("button",{name:"Duplicar proyecto: "+nuevoNombre,exact:true});
    const copiar=dCopia.getByRole("button",{name:"Duplicar",exact:true});
    const abrirCopia=async(nombre)=>{
      await a.bringToFront();
      if(process.env.APKC_PRUEBA_TACTIL)await botonCopia.tap();else await botonCopia.click();
      const campoNombre=dCopia.getByLabel("Nombre del proyecto");
      assert.equal(await campoNombre.inputValue(),nuevoNombre+" (copia)");
      await campoNombre.fill(nombre);
    };
    await abrirCopia("   ");
    await copiar.click();
    await dCopia.getByRole("alert").filter({hasText:"Escribe un nombre válido"}).waitFor();
    assert.deepEqual(await inventarioCopia(a),antesCopia);
    await dCopia.getByRole("button",{name:"Cancelar",exact:true}).click();

    // Abortar ya con un archivo realmente escrito, desde el propio diálogo.
    await a.evaluate(()=>{
      const proto=FileSystemFileHandle.prototype, original=proto.createWritable;
      proto.createWritable=async function(...args) {
        const w=await original.apply(this,args);
        if(this.name!=="AndroidManifest.xml")return w;
        return {write:w.write.bind(w),abort:w.abort.bind(w),close:async()=>{
          await w.close();
          window.copiaYaEscrita=true;
          await new Promise(r=>{window.reanudarCopia=r;});
        }};
      };
      window.restaurarCopia=()=>{proto.createWritable=original;};
    });
    await abrirCopia("No publicar copia");
    await copiar.click();
    await a.waitForFunction(()=>window.copiaYaEscrita);
    assert.equal((await inventarioCopia(a)).length,antesCopia.length+1);
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]:visible').count(),filasAntes);
    await dCopia.getByRole("button",{name:"Cancelar",exact:true}).click();
    await a.evaluate(()=>{window.restaurarCopia();window.reanudarCopia();});
    await dCopia.waitFor({state:"hidden"});
    assert.deepEqual(await inventarioCopia(a),antesCopia);
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]:visible').count(),filasAntes);
    assert.equal(await inicio.getByRole("link",{name:"No publicar copia",exact:true}).count(),0);

    await origenEditor.evaluate(async id=>{
      let listo;
      const adquirido=new Promise(r=>listo=r);
      window.candadoCopia=navigator.locks.request("apkc-studio:/proyectos/"+id,()=>
        new Promise(r=>{window.liberarCopia=r;listo();}));
      await adquirido;
    },idA);
    await abrirCopia("Duplicado offline");
    await copiar.click();
    await a.waitForFunction(async id=>(await navigator.locks.query()).pending
      .some(l=>l.name==="apkc-studio:/proyectos/"+id),idA);
    assert.deepEqual(await inventarioCopia(a),antesCopia);
    await origenEditor.evaluate(async()=>{window.liberarCopia();await window.candadoCopia;});

    const enlaceCopia=inicio.getByRole("link",{name:"Duplicado offline",exact:true});
    await enlaceCopia.waitFor();
    const idCopia=(await enlaceCopia.getAttribute("href")).split("#")[1];
    assert.notEqual(idCopia,idA);
    const registroCopia=await leerRegistro(a,idCopia);
    assert.equal(registroCopia.identidad.package,despues.identidad.package);
    assert.deepEqual(registroCopia.identidad.build,despues.identidad.build);
    assert.equal(await enlaceCopia.evaluate(e=>e===document.activeElement),true);
    assert.equal(await inicio.locator('a[data-abrir-proyecto="local"]:visible').count(),filasAntes+1);
    const editorCopia=await retomar("Duplicado offline",idCopia);
    assert.equal(await campo(editorCopia).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    for(const [k,bytes] of Object.entries(aa)) assert.deepEqual(await acceso(a,ruta(idCopia)+"/"+k),bytes,k);
    for(const f of fuera) assert.equal(await acceso(a,ruta(idCopia)+"/"+f),null,f);
    assert.equal(await acceso(a,"llaves/"+idCopia+"/debug.jks"),null);
    assert.equal(await acceso(a,"estado-proyectos/"+idCopia+"/ultimo.apk"),null);
    assert.equal(editorCopia.workers().length,0);
    await campo(editorCopia).fill("cambio solo en el duplicado\n");
    await guardarVista(editorCopia);
    assert.equal(await campo(origenEditor).inputValue(),"borrador privado del origen");
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+rel),aa[rel]);
    assert.notDeepEqual(await acceso(a,ruta(idCopia)+"/"+rel),aa[rel]);
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    assert.equal(await texto(a,marcador.slice(1)),"SDK intacto");
    await a.reload();await inicioEn(a);
    await inicio.getByRole("link",{name:"Duplicado offline",exact:true}).waitFor();
    await editorCopia.close();await origenEditor.close();
    console.log("PASS: duplicación offline desde Inicio conserva fuentes guardadas y configuración; cancelación limpia, raíces independientes y legacy intacto");
    // La recencia deriva de un archivo realmente abierto, no de crear,
    // renombrar, listar, abrir una instantánea o entrar a una raíz inválida.
    const listaInicio=inicio.locator('li > a[data-abrir-proyecto="local"]');
    const orden=()=>listaInicio.evaluateAll(as=>as.map(b=>b.hash.slice(1)));
    const primera=async esperado=>a.waitForFunction(id=>
      document.querySelector('#proyectos-editables-inicio li > a[data-abrir-proyecto="local"]')?.hash==="#"+id,esperado);
    const estadoOrden=p=>p.evaluate(async()=>{
      const db=await new Promise((ok,no)=>{
        const r=indexedDB.open("apkc-studio-proyectos-editables",1);
        r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
      });
      try {
        return await new Promise((ok,no)=>{
          const r=db.transaction("proyectos").objectStore("proyectos").getAll();
          r.onsuccess=()=>ok(Object.fromEntries(r.result.map(x=>[x.identidad.id,x.ordenApertura||0])));
          r.onerror=()=>no(r.error);
        });
      }finally{db.close();}
    });
    await primera(idCopia);
    // Crear dos nuevos proyectos, renombrar uno y releer Inicio no les da
    // prioridad hasta que el usuario los abre de verdad.
    const sinVisitar=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla,renombrarProyectoEditable}=await import("./proyecto-editable-opfs.mjs");
      const crear=(nombre)=>crearProyectoEditablePlantilla({nombre,paquete:"com.ejemplo.pendiente",plantilla:"hola",api:34});
      const z=await crear("Zeta sin abrir"), b=await crear("Beta sin abrir");
      await renombrarProyectoEditable(b.identidad.id,"Alfa sin abrir",b.identidad.nombre);
      return {alfa:b.identidad.id,zeta:z.identidad.id};
    });
    await a.reload();await inicioEn(a);await primera(idCopia);
    const antesRecientes=await estadoOrden(a);
    assert.equal(antesRecientes[sinVisitar.alfa],0);
    assert.equal(antesRecientes[sinVisitar.zeta],0);
    assert.ok(antesRecientes[idCopia]>antesRecientes[idA]);
    const ordenAntes=await orden();
    const vacios=ordenAntes.filter(id=>!antesRecientes[id]);
    assert.ok(vacios.length>=2);
    const nombresVacios=await listaInicio.evaluateAll((as,ids)=>
      as.filter(b=>ids.includes(b.hash.slice(1))).map(b=>b.textContent),vacios);
    assert.deepEqual(nombresVacios,[...nombresVacios].sort(new Intl.Collator("es",{numeric:true,sensitivity:"base"}).compare));
    assert.ok(ordenAntes.slice(-vacios.length).every(id=>!antesRecientes[id]));

    const {pendiente}=pendientes;
    const rechazado=await contexto.newPage();
    await rechazado.goto(new URL("editor-copia.html#"+pendiente,url).href);
    await rechazado.locator("#estado").filter({hasText:"No hay un proyecto editable listo"}).waitFor();
    await rechazado.close();
    // Un proyecto listo cuyo OPFS sí existe pero no contiene archivos editables.
    const vacio=await a.evaluate(async()=>{
      const {crearProyectoEditablePlantilla}=await import("./proyecto-editable-opfs.mjs");
      const datos=await crearProyectoEditablePlantilla({nombre:"Raíz sin archivos",paquete:"com.ejemplo.vacio",plantilla:"hola",api:34});
      const proyectos=await (await navigator.storage.getDirectory()).getDirectoryHandle("proyectos");
      const dir=await proyectos.getDirectoryHandle(datos.identidad.id);
      const nombres=[];for await(const k of dir.keys()) nombres.push(k);
      for(const k of nombres) await dir.removeEntry(k,{recursive:true});
      return datos.identidad.id;
    });
    const sinArchivos=await contexto.newPage();
    await sinArchivos.goto(new URL("editor-copia.html#"+vacio,url).href);
    await sinArchivos.locator("#estado").filter({hasText:"No quedaron archivos editables"}).waitFor();
    await sinArchivos.close();
    const despuesRechazos=await estadoOrden(a);
    assert.equal(despuesRechazos[pendiente],0);
    assert.equal(despuesRechazos[vacio],0);
    for(const [id,orden] of Object.entries(antesRecientes)) assert.equal(despuesRechazos[id],orden);

    // La pestaña Inicio no gana ni pierde foco como consecuencia del orden.
    const desdeOtra=await contexto.newPage();
    await a.bringToFront();
    const fCopia=inicio.getByRole("button",{name:"Duplicar proyecto: Duplicado offline",exact:true});
    await fCopia.focus();
    await desdeOtra.goto(new URL("editor-copia.html#"+idA,url).href);
    await desdeOtra.locator("#texto:visible").waitFor();
    await primera(idA);
    assert.equal(await fCopia.evaluate(e=>document.activeElement===e),true);
    const recienteA=await estadoOrden(a);
    assert.ok(recienteA[idA]>recienteA[idCopia]);
    const rB=await retomar("Copia 1 (edición)",idB);
    await a.bringToFront();
    await primera(idB);
    await rB.close(); await desdeOtra.close();
    const recienteB=await estadoOrden(a);
    assert.ok(recienteB[idB]>recienteB[idA]);
    await a.reload(); await inicioEn(a);
    await primera(idB);
    assert.deepEqual(await estadoOrden(a),recienteB);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+rel),aa[rel]);
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: proyectos recientes ordenados solo tras abrir un archivo; recarga offline, dos pestañas, foco y legacy intactos");
    const movil=!!process.env.APKC_PRUEBA_TACTIL;
    const lanzador=a.locator(movil?"#proyectos-abrir-movil":"#proyectos-abrir-barra");
    const dialogoSelector=a.getByRole("dialog",{name:"Abrir proyecto",exact:true});
    const buscar=dialogoSelector.getByRole("searchbox",{name:"Buscar por nombre o paquete"});
    const abrirSelector=async()=>{
      await lanzador.focus();
      if(movil)await lanzador.tap();else await lanzador.press("Enter");
      await dialogoSelector.waitFor();
      await a.waitForFunction(()=>document.activeElement?.id==="selector-proyectos-filtrar");
    };
    await abrirSelector();
    const enlaces=dialogoSelector.locator('a[data-abrir-proyecto="local"]');
    const alternativas=dialogoSelector.locator('a[data-abrir-proyecto="externo"]');
    await enlaces.first().waitFor();
    assert.equal(await enlaces.first().getAttribute("href"),"./editor-copia.html#"+idB);
    assert.equal(await dialogoSelector.getByText("No ofrecer",{exact:true}).count(),0);
    const medidas=await dialogoSelector.evaluate(e=>{
      const r=e.getBoundingClientRect();
      return {cabe:r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight,
        pagina:document.documentElement.scrollWidth<=innerWidth};
    });
    assert.deepEqual(medidas,{cabe:true,pagina:true});
    await buscar.fill("no coincide");
    assert.equal(await enlaces.count(),0);
    assert.equal(await alternativas.count(),0);
    await dialogoSelector.getByRole("status").filter({hasText:"No hay proyectos que coincidan."}).waitFor();
    await buscar.press("Escape");await dialogoSelector.waitFor({state:"hidden"});
    await a.waitForFunction(id=>document.activeElement?.id===id,movil?"proyectos-abrir-movil":"proyectos-abrir-barra");

    await abrirSelector();
    await enlaces.first().waitFor();
    await a.evaluate(id=>{
      document.querySelector("#selector-proyectos").close();
      document.getElementById(id).click();
    },movil?"proyectos-abrir-movil":"proyectos-abrir-barra");
    await buscar.fill("mapa edicion");
    await enlaces.first().waitFor();
    assert.equal(await enlaces.count(),1);
    assert.equal(await alternativas.count(),1);
    assert.equal(await enlaces.first().getAttribute("href"),"./editor-copia.html#"+idA);
    console.log("PASS: un cierre tardío no deja el selector reabierto buscando indefinidamente");
    const antesSelector=await estadoOrden(a);
    const destino=a.waitForEvent("popup");
    if(movil) await alternativas.first().tap();
    else {
      await buscar.press("ArrowDown");
      assert.equal(await enlaces.first().evaluate(e=>e===document.activeElement),true);
      await a.keyboard.press("Tab");
      assert.equal(await alternativas.first().evaluate(e=>e===document.activeElement),true);
      await alternativas.first().press("Enter");
    }
    const elegida=await destino;await elegir(elegida,rel);
    assert.equal(await campo(elegida).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    assert.equal(new URL(elegida.url()).hash,"#"+idA);
    assert.equal(await elegida.evaluate(()=>window.opener===null),true);
    await a.bringToFront();await dialogoSelector.waitFor({state:"hidden"});await primera(idA);
    assert.ok((await estadoOrden(a))[idA]>antesSelector[idA]);
    assert.equal(await a.evaluate(()=>document.body.dataset.vista),"crear");
    await elegida.close();

    // La paleta abre el mismo selector, y al cerrar restaura el foco al
    // editor anterior sin escribir el contenido. La barra de móvil queda
    // intacta y conserva todas sus vistas.
    await a.locator('button[data-vista="pestana"]:visible').first().click();
    // El editor legacy autoguarda normalmente. El borrador del selector
    // usa otro archivo para no depender del tiempo que tarde Chromium y no
    // alterar el centinela original de las demás pruebas.
    const rutaBorrador="/proyecto/res/raw/borrador-selector.txt";
    await guardar(a,rutaBorrador.slice(1),"texto de prueba");
    assert.ok(await a.evaluate(r=>window.abrir(r),rutaBorrador));
    const anteriorCodigo=a.locator("#codigo");
    await anteriorCodigo.waitFor();
    await anteriorCodigo.fill("borrador en el editor original");
    await anteriorCodigo.press("Control+Shift+P");
    const paleta=a.locator("#paleta");
    await paleta.getByRole("combobox").fill("abrir proyecto");
    await paleta.getByRole("combobox").press("Enter");
    await dialogoSelector.waitFor();
    await buscar.press("Escape");await dialogoSelector.waitFor({state:"hidden"});
    assert.equal(await anteriorCodigo.inputValue(),"borrador en el editor original");
    assert.equal(await a.evaluate(()=>estadoPestana.ruta),rutaBorrador);
    assert.equal(await a.evaluate(()=>document.body.dataset.vista),"pestana");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: selector rápido offline con teclado y toque, búsqueda, foco y proyecto original intacto");
    await otra.reload();
    await elegir(otra,rel);
    assert.equal(await campo(otra).inputValue(),"otra copia\n");
    await campo(otra).fill("guardado sin conexión\n");
    await guardarVista(otra);
    const home=await contexto.newPage();
    await home.goto(url);
    const proyectos=await inicioEn(home);
    const originalB=await leerRegistro(home,idB);
    const editarB=proyectos.locator('a[data-abrir-proyecto="local"][href="./editor-copia.html#'+idB+'"]');
    const nombreB=await editarB.textContent();
    const clic=elemento=>process.env.APKC_PRUEBA_TACTIL ? elemento.tap() : elemento.click();
    const moverB=proyectos.getByRole("button",{name:"Mover a la papelera: "+nombreB,exact:true});
    const dialogoMover=home.locator("#mover-proyecto-editable");
    await home.evaluate(clave=>localStorage.setItem(clave,"fixture SDK B"),originalB.ajustesSdk);
    await clic(moverB);
    await dialogoMover.getByRole("button",{name:"Cancelar",exact:true}).click();
    assert.deepEqual(await leerRegistro(home,idB),originalB);
    assert.equal(await editarB.count(),1);
    await campo(otra).fill("borrador en papelera\n");
    const otraHome=await contexto.newPage();
    await otraHome.goto(url);await inicioEn(otraHome);
    const selectorEnOtra=process.env.APKC_PRUEBA_TACTIL ? "#proyectos-abrir-movil" : "#proyectos-abrir-barra";
    await clic(otraHome.locator(selectorEnOtra));
    const enlaceSelector=otraHome.locator('#selector-proyectos a[data-abrir-proyecto="local"][href="./editor-copia.html#'+idB+'"]');
    await enlaceSelector.waitFor({state:"visible"});
    await clic(moverB);
    await dialogoMover.getByRole("button",{name:"Mover a la papelera",exact:true}).click();
    await editarB.waitFor({state:"detached"});
    await enlaceSelector.waitFor({state:"detached"});
    assert.equal(await leerRegistro(home,idB),null);
    assert.equal(await texto(home,ruta(idB)+"/"+rel),"guardado sin conexión\n");
    assert.equal(await campo(otra).inputValue(),"borrador en papelera\n");
    await guardarVista(otra);
    const rechazada=await contexto.newPage();
    await rechazada.goto(url+"editor-copia.html#"+idB);
    await rechazada.getByText("El proyecto está en la papelera. Restáuralo desde Inicio.",{exact:true}).waitFor();
    const bloqueado=await home.evaluate(async origen=>{
      try {await (await import("./proyecto-editable-opfs.mjs")).prepararProyectoEditable(origen);}
      catch(e) {return e.codigo;}
      return false;
    },ids[1]);
    assert.equal(bloqueado,"EDITABLE_PAPELERA");
    await home.reload();await inicioEn(home);
    assert.equal(await editarB.count(),0);
    await clic(home.locator("#papelera-proyectos summary"));
    const restaurarB=home.getByRole("button",{name:"Restaurar: "+nombreB,exact:true});
    await restaurarB.waitFor({state:"visible"});
    await clic(restaurarB);
    await editarB.waitFor({state:"visible"});await enlaceSelector.waitFor({state:"visible"});
    assert.deepEqual(await leerRegistro(home,idB),originalB);
    assert.equal(await home.evaluate(k=>localStorage.getItem(k),originalB.ajustesSdk),"fixture SDK B");
    assert.equal(await texto(home,ruta(idB)+"/"+rel),"borrador en papelera\n");
    assert.equal(await texto(home,ruta(ids[1])+"/"+rel),"otra copia\n");
    assert.equal(await texto(home,marcador.slice(1)),"SDK intacto");
    assert.equal(await texto(home,"proyecto/"+rel),"original intacto");
    const obsoleto=await home.evaluate(async({id,nombre})=>{
      try {await (await import("./proyecto-editable-opfs.mjs")).cambiarPapeleraProyectoEditable(id,{mover:true,revision:0,nombre});}
      catch(e) {return e.codigo;}
      return false;
    },{id:idB,nombre:nombreB});
    assert.equal(obsoleto,"EDITABLE_PAPELERA_CAMBIO");
    await rechazada.reload();await elegir(rechazada,rel);
    assert.equal(await campo(rechazada).inputValue(),"borrador en papelera\n");
    console.log("PASS: papelera reversible offline, cancelación, selector entre pestañas, borrador guardado, restauración exacta y legacy intacto");
    // Una sesión de vista no usa el almacén de fuentes ni se comparte entre
    // pestañas del mismo origen. La posición horizontal también se restaura.
    const largoVista="res/raw/posicion-editor.txt";
    const contenidoVista=Array.from({length:180},(_,i)=>String(i).padStart(4,"0")+" "+"x".repeat(155)).join("\n");
    for(const id of [idA,idB])await guardar(a,ruta(id)+"/"+largoVista,contenidoVista);
    // nowrap solo en la prueba, para que exista desplazamiento horizontal.
    async function sinAjuste(p){await campo(p).evaluate(t=>t.wrap="off");}
    // Tras recargar, la vista debe tener desbordamiento horizontal desde el
    // primer frame. init script ajusta wrap antes de que se ejecute el módulo.
    await contexto.addInitScript(()=>{
      new MutationObserver((_,o)=>{
        const t=document.querySelector("#texto");
        if(t){t.wrap="off";o.disconnect();}
      }).observe(document,{childList:true,subtree:true});
    });
    const abrirEditor=async id=>{
      const p=await contexto.newPage();await p.goto(url+"editor-copia.html#"+id);
      await p.locator("#texto").waitFor({state:"visible"});
      return p;
    };
    const pA=await abrirEditor(idA), pB=await abrirEditor(idB), pA2=await abrirEditor(idA);
    const estadoVista=p=>campo(p).evaluate(t=>[t.selectionStart,t.selectionEnd,t.selectionDirection,t.scrollTop,t.scrollLeft]);
    async function colocar(p,inicio,fin,arriba,izquierda) {
      await p.bringToFront();
      await campo(p).evaluate((t,[i,f,a,l])=>{
        t.setSelectionRange(i,f,"backward");t.scrollTop=a;t.scrollLeft=l;
        t.dispatchEvent(new Event("select"));
      },[inicio,fin,arriba,izquierda]);
      await p.waitForFunction(()=>Array.from({length:sessionStorage.length},(_,i)=>sessionStorage.key(i))
        .filter(k=>k.startsWith("apkc-studio:vista-editor:v1:"))
        .map(k=>sessionStorage.getItem(k)).some(raw=>JSON.parse(raw)?.archivos?.some(([,v])=>v.inicio>0)));
      return estadoVista(p);
    }
    await elegir(pA,largoVista);await sinAjuste(pA);
    const dondeA=await colocar(pA,75,85,635,128);
    assert.ok(dondeA[3]>0 && dondeA[4]>0);
    await elegir(pA,rel);await elegir(pA,largoVista);
    assert.deepEqual(await estadoVista(pA),dondeA);
    await elegir(pA2,largoVista);
    assert.deepEqual((await estadoVista(pA2)).slice(0,2),[0,0]);
    const dondeA2=await colocar(pA2,3,9,30,50);
    await elegir(pB,largoVista);
    const dondeB=await colocar(pB,21,37,242,71);
    for(const [p,donde] of [[pA,dondeA],[pB,dondeB],[pA2,dondeA2]]) {
      await p.reload();await campo(p).waitFor({state:"visible"});
      assert.equal(await selector(p).inputValue(),largoVista);
      assert.deepEqual(await estadoVista(p),donde);
      assert.equal(await campo(p).evaluate(t=>t===document.activeElement),false);
      assert.equal(await campo(p).inputValue(),contenidoVista);
    }
    const ponerSesion=(p,id,valor)=>p.evaluate(({id,valor})=>sessionStorage.setItem("apkc-studio:vista-editor:v1:"+id,valor),{id,valor});
    // Navigate (sin pagehide del editor) antes de inyectar estado inválido:
    // la página saliente guarda sus coordenadas normalmente en pagehide.
    const corrompido=await contexto.newPage();
    await corrompido.goto(url);await ponerSesion(corrompido,idA,"{inválido");
    await corrompido.goto(url+"editor-copia.html#"+idA);
    await campo(corrompido).waitFor({state:"visible"});
    assert.equal(await selector(corrompido).inputValue(),"AndroidManifest.xml");
    const faltante=await contexto.newPage();
    await faltante.goto(url);
    const rutaAusenteVista="/"+ruta(idA)+"/res/raw/no-existe.txt";
    await ponerSesion(faltante,idA,JSON.stringify({version:1,ultima:rutaAusenteVista,archivos:[[rutaAusenteVista,
      {inicio:20,fin:20,direccion:"none",arriba:30,izquierda:0}]]}));
    await faltante.goto(url+"editor-copia.html#"+idA);await campo(faltante).waitFor({state:"visible"});
    assert.equal(await selector(faltante).inputValue(),"AndroidManifest.xml");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: sesión de vista offline por pestaña y proyecto, archivo, selección, desplazamiento y fallback sin texto");
    // Un conflicto recibido mientras otro archivo está activo no puede
    // ocultarse ni hacer que Compilar/Exportar escriban el borrador.
    const borradorUno="res/raw/multi-uno.txt", borradorDos="res/raw/multi-dos.txt";
    for(const id of [idA,idB]) {
      await guardar(a,ruta(id)+"/"+borradorUno,"uno original\n");
      await guardar(a,ruta(id)+"/"+borradorDos,"dos original\n");
    }
    const multi=await abrirEditor(idA), remotoMulti=await abrirEditor(idA), otroMulti=await abrirEditor(idB);
    const opcionMulti=(p,rel)=>selector(p).locator("option").filter({hasText:rel});
    await elegir(multi,borradorUno);await campo(multi).fill("borrador local uno\n");
    await elegir(multi,borradorDos);await campo(multi).fill("borrador local dos\n");
    await elegir(multi,borradorUno);
    assert.equal(await campo(multi).inputValue(),"borrador local uno\n");
    await elegir(multi,borradorDos);
    assert.equal(await campo(multi).inputValue(),"borrador local dos\n");
    await multi.locator("#pendientes-copia").filter({hasText:"otro archivo"}).waitFor();
    assert.match(await opcionMulti(multi,borradorUno).textContent(),/Sin guardar/);
    assert.equal(await multi.evaluate(()=>JSON.stringify(Object.values(sessionStorage)).includes("borrador local")),false);
    assert.equal(await texto(a,ruta(idA)+"/"+borradorUno),"uno original\n");
    assert.equal(await texto(a,ruta(idA)+"/"+borradorDos),"dos original\n");
    // Comprobar beforeunload con un archivo limpio seleccionado y el borrador en otro.
    await elegir(multi,"AndroidManifest.xml");
    assert.equal(await multi.evaluate(()=>{
      const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;
    }),true);
    await elegir(remotoMulti,borradorUno);await campo(remotoMulti).fill("uno guardado remoto\n");await guardarVista(remotoMulti);
    await multi.waitForFunction(rel=>[...document.querySelector("#archivos").options].some(o=>
      o.value===rel && o.textContent.includes("Conflicto")),borradorUno);
    assert.equal(await selector(multi).inputValue(),"AndroidManifest.xml");
    assert.equal(await multi.locator("#exportar-copia").isDisabled(),true);
    await elegir(multi,borradorDos);await guardarVista(multi);
    assert.equal(await texto(a,ruta(idA)+"/"+borradorDos),"borrador local dos\n");
    assert.equal(await multi.locator("#exportar-copia").isDisabled(),true);
    await elegir(multi,borradorUno);
    assert.equal(await campo(multi).inputValue(),"borrador local uno\n");
    assert.equal(await campo(multi).evaluate(t=>t.readOnly),true);
    assert.equal(await multi.locator("#guardar").isDisabled(),true);
    await multi.getByRole("button",{name:"Descartar mi borrador"}).click();
    await multi.waitForFunction(()=>document.querySelector("#texto").value==="uno guardado remoto\n");
    assert.equal(await multi.locator("#exportar-copia").isDisabled(),false);
    await elegir(otroMulti,borradorUno);
    assert.equal(await campo(otroMulti).inputValue(),"uno original\n");
    await multi.reload();await campo(multi).waitFor({state:"visible"});
    assert.equal(await selector(multi).inputValue(),borradorUno);
    assert.equal(await campo(multi).inputValue(),"uno guardado remoto\n");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: varios borradores offline por proyecto, conflicto inactivo, guardado único y exportación protegida");
    const tabs=await abrirEditor(idA), tabsAjena=await abrirEditor(idB);
    const barra=p=>p.getByRole("tablist",{name:"Archivos abiertos"});
    const tab=(p,rel)=>barra(p).getByRole("tab",{name:rel,exact:true});
    const cerrar=(p,rel)=>p.getByRole("button",{name:"Cerrar archivo: "+rel,exact:true});
    const tapTab=b=>process.env.APKC_PRUEBA_TACTIL ? b.tap() : b.click();
    const manifestTab="AndroidManifest.xml";
    await elegir(tabs,borradorUno);await elegir(tabs,borradorDos);await elegir(tabs,borradorUno);
    assert.equal(await barra(tabs).getByRole("tab").count(),3);
    assert.equal(await barra(tabsAjena).getByRole("tab").count(),1);
    await tab(tabs,borradorUno).focus();
    await tab(tabs,borradorUno).press("Home");
    assert.equal(await tab(tabs,manifestTab).evaluate(b=>b===document.activeElement),true);
    assert.equal(await tab(tabs,borradorUno).getAttribute("aria-selected"),"true");
    await tab(tabs,manifestTab).press("End");
    await tab(tabs,borradorDos).press("Enter");
    await tabs.waitForFunction(r=>document.querySelector("#archivos").value===r && !document.querySelector("#archivos").disabled,borradorDos);
    assert.equal(await tab(tabs,borradorDos).getAttribute("aria-selected"),"true");
    await campo(tabs).fill("borrador protegido en pestaña\n");
    await tapTab(cerrar(tabs,borradorDos));
    await tabs.getByText("Guarda o descarta el borrador antes de cerrar este archivo.",{exact:true}).waitFor();
    assert.equal(await campo(tabs).inputValue(),"borrador protegido en pestaña\n");
    assert.equal(await tabs.locator("#exportar-copia").isDisabled(),true);
    await tapTab(tab(tabs,borradorUno));
    await tab(tabs,borradorUno).press("ArrowRight");
    const pendienteTab=tab(tabs,borradorDos+" · Sin guardar");
    assert.equal(await pendienteTab.evaluate(b=>b===document.activeElement),true);
    await pendienteTab.press("Delete");
    assert.equal(await pendienteTab.count(),1);
    assert.equal(await tab(tabs,borradorUno).getAttribute("aria-selected"),"true");
    await tapTab(pendienteTab);
    await tabs.getByRole("button",{name:"Descartar mi borrador"}).click();
    await tabs.waitForFunction(()=>document.querySelector("#texto").value==="borrador local dos\n");
    await tapTab(cerrar(tabs,borradorDos));
    await tab(tabs,borradorDos).waitFor({state:"detached"});
    assert.equal(await tab(tabs,borradorUno).evaluate(b=>b===document.activeElement),true);
    assert.equal(await tabs.locator("#exportar-copia").isDisabled(),false);
    await tab(tabs,borradorUno).press("Delete");
    await tab(tabs,manifestTab).waitFor({state:"visible"});
    await tapTab(cerrar(tabs,manifestTab));
    await barra(tabs).waitFor({state:"hidden"});
    assert.equal(await selector(tabs).evaluate(x=>x===document.activeElement),true);
    await elegir(tabs,borradorDos);
    assert.equal(await campo(tabs).inputValue(),"borrador local dos\n");
    assert.equal(await barra(tabs).getByRole("tab").count(),1);
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: pestañas de archivo offline, teclado, foco, sin duplicados y cierre sin perder borradores");
    // Restaurar la sesión propia reabre documentos de disco en orden, no
    // recrea los que se cerraron ni conserva borradores o rutas de otra raíz.
    await elegir(tabs,largoVista);await elegir(tabs,borradorUno);await elegir(tabs,manifestTab);
    await tapTab(cerrar(tabs,manifestTab));
    await tabs.waitForFunction(()=>!document.querySelector("#archivos").disabled);
    await elegir(tabs,largoVista);
    const puntoRecarga=await colocar(tabs,45,55,555,66);
    await tabs.reload();
    await tab(tabs,largoVista).waitFor({state:"visible"});
    const nombresTab=p=>barra(p).getByRole("tab").evaluateAll(bs=>bs.map(b=>b.getAttribute("aria-label")));
    assert.deepEqual(await nombresTab(tabs),[borradorDos,largoVista,borradorUno]);
    assert.equal(await tab(tabs,largoVista).getAttribute("aria-selected"),"true");
    assert.deepEqual(await estadoVista(tabs),puntoRecarga);
    assert.equal(await campo(tabs).evaluate(b=>b===document.activeElement),false);
    await tabsAjena.reload();await tab(tabsAjena,manifestTab).waitFor();
    assert.deepEqual(await nombresTab(tabsAjena),[manifestTab]);

    const aislada=await contexto.newPage();await aislada.goto(url);
    const raizA="/"+ruta(idA)+"/", abrirFresco=url+"editor-copia.html#"+idA;
    const estadoV2=(abiertas,ultima)=>JSON.stringify({version:2,abiertas,ultima,archivos:[]});
    await ponerSesion(aislada,idA,estadoV2([raizA+borradorUno,raizA+"res/raw/binario.dat",
      raizA+"no-existe.txt","/"+ruta(idB)+"/"+borradorDos,raizA+manifestTab],raizA+"res/raw/binario.dat"));
    await aislada.goto(abrirFresco);
    await tab(aislada,borradorUno).waitFor({state:"visible"});
    assert.deepEqual(await nombresTab(aislada),[borradorUno,manifestTab]);
    assert.equal(await tab(aislada,borradorUno).getAttribute("aria-selected"),"true");
    assert.equal(await campo(aislada).inputValue(),"uno guardado remoto\n");
    await tapTab(cerrar(aislada,borradorUno));
    await tapTab(cerrar(aislada,manifestTab));
    await barra(aislada).waitFor({state:"hidden"});
    await aislada.reload();
    await aislada.getByText("Elige un archivo para abrirlo.",{exact:true}).waitFor();
    assert.equal(await barra(aislada).isVisible(),false);
    await elegir(aislada,manifestTab);
    assert.deepEqual(await nombresTab(aislada),[manifestTab]);
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: recarga offline restaura pestañas en orden, omite archivos inválidos y respeta el cierre");
    const historiaRuta="res/raw/historia.txt";
    for(const id of [idA,idB])await guardar(a,ruta(id)+"/"+historiaRuta,"\ufeffuno\r\ndos\r\n");
    const historia=await abrirEditor(idA), historiaAjena=await abrirEditor(idB), editRemoto=await abrirEditor(idA);
    const undo=p=>p.getByRole("button",{name:"Deshacer",exact:true});
    const redo=p=>p.getByRole("button",{name:"Rehacer",exact:true});
    await elegir(historia,historiaRuta);
    assert.equal(await undo(historia).isDisabled(),true);
    await campo(historia).focus();
    await campo(historia).evaluate(t=>t.setSelectionRange(4,7));
    await historia.keyboard.insertText("DOS");
    assert.equal(await campo(historia).inputValue(),"uno\nDOS\n");
    assert.equal(await undo(historia).isEnabled(),true);
    await campo(historia).press("Control+z");
    assert.equal(await campo(historia).inputValue(),"uno\ndos\n");
    assert.deepEqual(await campo(historia).evaluate(t=>[t.selectionStart,t.selectionEnd]),[4,7]);
    assert.equal(await historia.locator("#guardar").isDisabled(),true);
    await tapTab(redo(historia));
    assert.equal(await campo(historia).inputValue(),"uno\nDOS\n");
    assert.deepEqual(await campo(historia).evaluate(t=>[t===document.activeElement,t.selectionStart,t.selectionEnd]),[true,7,7]);
    await campo(historia).evaluate(t=>{
      t.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
      const k=new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true,isComposing:true});
      if(!t.dispatchEvent(k))throw Error("El atajo interrumpió la composición");
      t.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
    });
    await selector(historia).focus();
    assert.equal(await selector(historia).evaluate(t=>t===document.activeElement),true);
    await historia.keyboard.press("Control+z");
    assert.equal(await campo(historia).inputValue(),"uno\nDOS\n");
    await elegir(historia,borradorDos);
    assert.equal(await undo(historia).isDisabled(),true);
    await elegir(historiaAjena,historiaRuta);
    assert.equal(await undo(historiaAjena).isDisabled(),true);
    assert.equal(await campo(historiaAjena).inputValue(),"uno\ndos\n");
    await elegir(historia,historiaRuta);
    assert.equal(await campo(historia).inputValue(),"uno\nDOS\n");
    await tapTab(undo(historia));
    await campo(historia).press("Control+Shift+z");
    assert.equal(await campo(historia).inputValue(),"uno\nDOS\n");
    assert.equal(await campo(historia).evaluate(t=>t.dispatchEvent(new InputEvent("beforeinput",{
      inputType:"historyUndo",bubbles:true,cancelable:true}))),false);
    assert.equal(await campo(historia).inputValue(),"uno\ndos\n");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffuno\r\ndos\r\n");
    await campo(historia).press("Control+y");
    await guardarVista(historia);
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffuno\r\nDOS\r\n");

    await elegir(editRemoto,historiaRuta);
    await campo(historia).fill("borrador local\n");
    await campo(editRemoto).fill("versión remota\n");await guardarVista(editRemoto);
    await historia.waitForFunction(()=>document.querySelector("#texto").readOnly);
    assert.equal(await undo(historia).isDisabled(),true);
    assert.equal(await redo(historia).isDisabled(),true);
    await campo(historia).press("Control+z");
    assert.equal(await campo(historia).inputValue(),"borrador local\n");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffversión remota\r\n");
    await historia.getByRole("button",{name:"Descartar mi borrador"}).click();
    await historia.waitForFunction(()=>document.querySelector("#texto").value==="versión remota\n");
    assert.equal(await undo(historia).isDisabled(),true);
    console.log("PASS: deshacer y rehacer offline por archivo y UUID, selección, guardado exacto y bloqueo en conflicto");
    const homonimo="src/uno/Guía.txt", homonimo2="res/raw/Guía.txt";
    await guardar(a,ruta(idA)+"/"+homonimo,"guía de fuentes\n");
    await guardar(a,ruta(idA)+"/"+homonimo2,"guía de recursos\n");
    await guardar(a,ruta(idB)+"/"+homonimo2,"guía de otro proyecto\n");
    const rapido=await abrirEditor(idA), rapidoAjeno=await abrirEditor(idB);
    const botonBuscar=p=>p.getByRole("button",{name:"Abrir archivo rápido",exact:true});
    const modalBuscar=p=>p.getByRole("dialog",{name:"Abrir archivo rápido"});
    const consultaArchivo=p=>modalBuscar(p).getByRole("searchbox",{name:"Nombre o ruta del archivo"});
    const filaArchivo=(p,n)=>modalBuscar(p).getByRole("button",{name:n,exact:true});
    await elegir(rapido,borradorDos);
    await campo(rapido).fill("borrador para conservar\n");
    await campo(rapido).focus();
    const seleccionRapida=await colocar(rapido,3,9,0,0);
    await campo(rapido).press("Control+p");
    await consultaArchivo(rapido).waitFor();
    assert.equal(await consultaArchivo(rapido).evaluate(x=>x===document.activeElement),true);
    await consultaArchivo(rapido).fill("no-se-puede-encontrar");
    await modalBuscar(rapido).getByText("No se encontraron archivos.").waitFor();
    await consultaArchivo(rapido).press("Enter");
    assert.equal(await modalBuscar(rapido).isVisible(),true);
    await consultaArchivo(rapido).press("Escape");
    await modalBuscar(rapido).waitFor({state:"hidden"});
    assert.equal(await campo(rapido).evaluate(x=>x===document.activeElement),true);
    assert.deepEqual(await estadoVista(rapido),seleccionRapida);

    await tapTab(botonBuscar(rapido));
    await consultaArchivo(rapido).fill("GUIA.txt");
    const fuente=filaArchivo(rapido,"Guía.txt src/uno"), recurso=filaArchivo(rapido,"Guía.txt res/raw");
    assert.equal(await fuente.count(),1);
    assert.equal(await recurso.count(),1);
    await consultaArchivo(rapido).fill("src/uno guia");
    assert.equal(await recurso.count(),0);
    await consultaArchivo(rapido).press("ArrowDown");
    assert.equal(await fuente.evaluate(x=>x===document.activeElement),true);
    await fuente.press("Enter");
    await rapido.waitForFunction(()=>document.querySelector("#texto").value==="guía de fuentes\n");
    assert.equal(await campo(rapido).evaluate(x=>x===document.activeElement),true);
    const totalTabs=await barra(rapido).getByRole("tab").count();
    await tapTab(botonBuscar(rapido));
    await consultaArchivo(rapido).fill("src/uno/guia.txt");
    await consultaArchivo(rapido).press("Enter");
    await modalBuscar(rapido).waitFor({state:"hidden"});
    assert.equal(await barra(rapido).getByRole("tab").count(),totalTabs);
    await elegir(rapido,borradorDos);
    assert.equal(await campo(rapido).inputValue(),"borrador para conservar\n");
    assert.deepEqual(await estadoVista(rapido),seleccionRapida);
    assert.equal(await texto(a,ruta(idA)+"/"+borradorDos),"borrador local dos\n");

    await tapTab(botonBuscar(rapidoAjeno));
    await consultaArchivo(rapidoAjeno).fill("guia");
    assert.equal(await filaArchivo(rapidoAjeno,"Guía.txt src/uno").count(),0);
    await tapTab(filaArchivo(rapidoAjeno,"Guía.txt res/raw"));
    await rapidoAjeno.waitForFunction(()=>document.querySelector("#texto").value==="guía de otro proyecto\n");
    await tapTab(botonBuscar(rapidoAjeno));
    await modalBuscar(rapidoAjeno).getByRole("button",{name:"Cancelar"}).click();
    assert.equal(await botonBuscar(rapidoAjeno).evaluate(x=>x===document.activeElement),true);
    console.log("PASS: buscador de archivos offline por nombre/ruta, homónimos, teclado y toque, borrador y ámbito UUID");
    await guardar(a,ruta(idA)+"/build/salida/aparente.txt","generado\n");
    const arbolA=await abrirEditor(idA), arbolB=await abrirEditor(idB);
    const explorar=p=>p.getByText("Explorar carpetas",{exact:true});
    const nav=p=>p.getByRole("navigation",{name:"Carpetas del proyecto"});
    const carpeta=(p,n)=>nav(p).locator("summary").filter({hasText:new RegExp("^"+n+"$")});
    const fichero=(p,rel)=>nav(p).locator("button").and(p.getByTitle(rel,{exact:true}));
    await explorar(arbolA).press("Enter");
    assert.equal(await nav(arbolA).isVisible(),true);
    assert.equal(await carpeta(arbolA,"build").count(),0);
    assert.equal(await fichero(arbolA,manifestTab).getAttribute("aria-current"),"true");
    await carpeta(arbolA,"src").press("Enter");
    await carpeta(arbolA,"uno").press("Enter");
    await fichero(arbolA,homonimo).press("Enter");
    await arbolA.waitForFunction(()=>document.querySelector("#texto").value==="guía de fuentes\n");
    assert.equal(await fichero(arbolA,homonimo).getAttribute("aria-current"),"true");
    assert.equal(await fichero(arbolA,homonimo).evaluate(x=>x===document.activeElement),true);
    await campo(arbolA).fill("borrador desde el árbol\n");
    const posicionArbol=await colocar(arbolA,3,8,0,0);
    await tapTab(carpeta(arbolA,"res"));
    await tapTab(carpeta(arbolA,"raw"));
    await tapTab(fichero(arbolA,homonimo2));
    await arbolA.waitForFunction(()=>document.querySelector("#texto").value==="guía de recursos\n");
    assert.equal(await fichero(arbolA,homonimo2).getAttribute("aria-current"),"true");
    assert.match(await fichero(arbolA,homonimo).textContent(),/Sin guardar/);
    await tapTab(fichero(arbolA,homonimo));
    await arbolA.waitForFunction(()=>document.querySelector("#texto").value==="borrador desde el árbol\n");
    assert.deepEqual(await estadoVista(arbolA),posicionArbol);
    assert.equal(await texto(a,ruta(idA)+"/"+homonimo),"guía de fuentes\n");
    // Navegar por el selector revela los ancestros del nuevo archivo activo.
    await tapTab(carpeta(arbolA,"res"));
    assert.equal(await fichero(arbolA,homonimo2).isVisible(),false);
    await elegir(arbolA,homonimo2);
    assert.equal(await fichero(arbolA,homonimo2).isVisible(),true);
    assert.equal(await fichero(arbolA,homonimo2).getAttribute("aria-current"),"true");
    await tapTab(explorar(arbolB));
    assert.equal(await carpeta(arbolB,"src").count(),0);
    await tapTab(carpeta(arbolB,"res"));
    await tapTab(carpeta(arbolB,"raw"));
    await tapTab(fichero(arbolB,homonimo2));
    await arbolB.waitForFunction(()=>document.querySelector("#texto").value==="guía de otro proyecto\n");
    assert.equal(await fichero(arbolB,homonimo2).getAttribute("aria-current"),"true");
    assert.equal(await fichero(arbolA,homonimo2).getAttribute("aria-current"),"true");
    console.log("PASS: árbol de carpetas offline, teclado y toque, archivos activos, borradores y separación de compilación");
    const estadoArbol=(p,id)=>p.evaluate(id=>JSON.parse(sessionStorage.getItem("apkc-studio:arbol-editor:v1:"+id)),id);
    const cerrarRama=(p,n)=>tapTab(carpeta(p,n));
    // La pestaña activa está en res/raw, pero el usuario la plegó a propósito.
    await cerrarRama(arbolA,"res");
    assert.equal(await fichero(arbolA,homonimo2).isVisible(),false);
    assert.equal(await texto(a,ruta(idA)+"/"+homonimo),"guía de fuentes\n");
    await arbolA.waitForFunction(id=>{
      const raw=sessionStorage.getItem("apkc-studio:arbol-editor:v1:"+id), x=JSON.parse(raw);
      return x.panel && !x.abiertas.includes("res") && x.abiertas.includes("res/raw") && x.abiertas.includes("src/uno");
    },idA);
    const soloVista=await estadoArbol(arbolA,idA);
    assert.deepEqual(Object.keys(soloVista).sort(),["abiertas","panel","version"]);
    assert.equal(JSON.stringify(soloVista).includes("borrador desde el árbol"),false);
    arbolA.once("dialog",d=>d.accept());
    await arbolA.reload();
    await campo(arbolA).waitFor({state:"visible"});
    // La recarga ahora protege el borrador privado, en lugar de perderlo.
    // Conserva el objetivo original de esta prueba (árbol guardado e
    // integridad de las fuentes) tras una decisión de descarte explícita.
    const descartarArbol=arbolA.getByRole("button",{name:"Descartar copia privada: "+homonimo,exact:true});
    await descartarArbol.waitFor({state:"visible"});
    assert.equal(await arbolA.locator("#vista").evaluate(v=>v.inert),true);
    assert.equal(await texto(a,ruta(idA)+"/"+homonimo),"guía de fuentes\n");
    await tapTab(descartarArbol);
    await arbolA.waitForFunction(()=>!document.querySelector("#vista").inert);
    assert.equal(await selector(arbolA).inputValue(),homonimo2);
    assert.equal(await fichero(arbolA,homonimo2).isVisible(),false);
    assert.equal(await fichero(arbolA,homonimo).isVisible(),true);
    await tapTab(carpeta(arbolA,"res"));
    assert.equal(await fichero(arbolA,homonimo2).getAttribute("aria-current"),"true");
    assert.equal(await fichero(arbolA,homonimo2).isVisible(),true);
    await elegir(arbolA,homonimo);
    assert.equal(await campo(arbolA).inputValue(),"guía de fuentes\n");
    await tapTab(explorar(arbolA));
    await arbolA.reload();
    await campo(arbolA).waitFor({state:"visible"});
    assert.equal(await nav(arbolA).isVisible(),false);
    await tapTab(explorar(arbolA));
    assert.equal(await fichero(arbolA,homonimo).isVisible(),true);

    await arbolB.close();
    const ambitoArbol=await contexto.newPage();await ambitoArbol.goto(url);
    await ambitoArbol.evaluate(id=>sessionStorage.setItem("apkc-studio:arbol-editor:v1:"+id,
      JSON.stringify({version:1,panel:true,abiertas:["src","src/uno","../ajena","res","res/raw","build/salida"]})),idB);
    await ambitoArbol.goto(url+"editor-copia.html#"+idB);
    await campo(ambitoArbol).waitFor({state:"visible"});
    assert.equal(await fichero(ambitoArbol,homonimo2).isVisible(),true);
    assert.equal(await carpeta(ambitoArbol,"src").count(),0);
    await ambitoArbol.waitForFunction(id=>{
      const x=JSON.parse(sessionStorage.getItem("apkc-studio:arbol-editor:v1:"+id));
      return x.abiertas.every(r=>["res","res/raw"].includes(r)) && x.abiertas.length===2;
    },idB);
    // Carga el caso corrupto desde una página sin el guardado de pagehide del editor.
    const arbolCorrupto=await contexto.newPage();await arbolCorrupto.goto(url);
    await arbolCorrupto.evaluate(id=>sessionStorage.setItem("apkc-studio:arbol-editor:v1:"+id,"x".repeat(32769)),idB);
    await arbolCorrupto.goto(url+"editor-copia.html#"+idB);
    await campo(arbolCorrupto).waitFor({state:"visible"});
    assert.equal(await nav(arbolCorrupto).isVisible(),false);
    console.log("PASS: sesión del árbol offline por UUID, panel y carpetas restaurados, cierre deliberado y solo metadatos");
    const imagenRuta="res/drawable/ejemplo.png", falsaRuta="res/drawable/falsa.png", giganteRuta="res/drawable/gigante.png";
    const png=(w,h,color)=>a.evaluate(async({w,h,color})=>{
      const c=document.createElement("canvas");c.width=w;c.height=h;
      const ctx=c.getContext("2d");ctx.fillStyle=color;ctx.fillRect(0,0,w,h);
      const b=await new Promise(r=>c.toBlob(r,"image/png"));
      return [...new Uint8Array(await b.arrayBuffer())];
    },{w,h,color});
    const verde=await png(2,3,"#00ff00"), azul=await png(3,2,"#0000ff");
    await acceso(a,ruta(idA)+"/"+imagenRuta,verde);
    await acceso(a,ruta(idB)+"/"+imagenRuta,azul);
    await guardar(a,ruta(idA)+"/"+falsaRuta,"<svg xmlns='http://www.w3.org/2000/svg'/>");
    const gigante=verde.slice();gigante[16]=1;
    await acceso(a,ruta(idA)+"/"+giganteRuta,gigante);
    await a.evaluate(async({raiz})=>{
      let d=await navigator.storage.getDirectory();
      for(const n of raiz.split("/"))d=await d.getDirectoryHandle(n);
      const f=await d.getFileHandle("peso.png",{create:true}), w=await f.createWritable();
      await w.truncate(8*1024*1024+1);await w.close();
    },{raiz:ruta(idA)+"/res/drawable"});
    const vistaPng=await abrirEditor(idA), ajenaPng=await abrirEditor(idB);
    const dialogoPng=p=>p.getByRole("dialog",{name:"Vista previa de PNG"});
    const canvasPng=p=>dialogoPng(p).getByRole("img",{name:imagenRuta});
    const volverPng=p=>dialogoPng(p).getByRole("button",{name:"Volver al archivo"});
    const colorPng=p=>canvasPng(p).evaluate(c=>[...c.getContext("2d").getImageData(0,0,1,1).data]);
    await elegir(vistaPng,homonimo);
    await campo(vistaPng).fill("borrador que el visor no toca\n");
    const posPng=await colocar(vistaPng,4,9,0,0);
    await campo(vistaPng).focus();
    await campo(vistaPng).press("Control+p");
    await consultaArchivo(vistaPng).fill("ejemplo.png");
    await consultaArchivo(vistaPng).press("Enter");
    await canvasPng(vistaPng).waitFor({state:"visible"});
    await dialogoPng(vistaPng).getByText("2 × 3 px · Solo lectura",{exact:true}).waitFor();
    assert.deepEqual(await colorPng(vistaPng),[0,255,0,255]);
    await volverPng(vistaPng).press("Escape");
    await dialogoPng(vistaPng).waitFor({state:"hidden"});
    await vistaPng.waitForFunction(()=>document.querySelector("#imagen-png").width===0);
    assert.equal(await campo(vistaPng).evaluate(t=>t===document.activeElement),true);
    assert.deepEqual(await estadoVista(vistaPng),posPng);
    assert.equal(await campo(vistaPng).inputValue(),"borrador que el visor no toca\n");
    assert.equal(await barra(vistaPng).getByRole("tab",{name:imagenRuta}).count(),0);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+imagenRuta),verde);
    for(const [rel,error] of [[falsaRuta,"Este archivo no es un PNG válido."],
      [giganteRuta,"Las dimensiones del PNG superan el límite de la vista previa."],
      ["res/drawable/peso.png","La imagen PNG supera 8 MiB."]]) {
      await selector(vistaPng).selectOption(rel);
      await dialogoPng(vistaPng).getByText(error,{exact:true}).waitFor();
      assert.equal(await vistaPng.locator("#imagen-png").isVisible(),false);
      assert.equal(await selector(vistaPng).inputValue(),homonimo);
      await tapTab(volverPng(vistaPng));
    }
    await tapTab(explorar(ajenaPng));
    await tapTab(carpeta(ajenaPng,"res"));
    await tapTab(carpeta(ajenaPng,"drawable"));
    await tapTab(fichero(ajenaPng,imagenRuta));
    await canvasPng(ajenaPng).waitFor({state:"visible"});
    await dialogoPng(ajenaPng).getByText("3 × 2 px · Solo lectura",{exact:true}).waitFor();
    assert.deepEqual(await colorPng(ajenaPng),[0,0,255,255]);
    await tapTab(volverPng(ajenaPng));
    assert.equal(await selector(ajenaPng).inputValue(),manifestTab);
    assert.deepEqual(await acceso(a,ruta(idB)+"/"+imagenRuta),azul);
    console.log("PASS: PNG offline por UUID y píxeles, teclado y toque, límites, vuelta al borrador y bytes intactos");
    const descargaA=await abrirEditor(idA), descargaB=await abrirEditor(idB), remotoDescarga=await abrirEditor(idA);
    const descargarArchivo=p=>p.getByRole("button",{name:"Descargar versión guardada",exact:true});
    async function obtenerDescarga(p,boton,nombre,esperados) {
      const [d]=await Promise.all([p.waitForEvent("download"),tapTab(boton)]);
      assert.equal(d.suggestedFilename(),nombre);
      assert.deepEqual(await readFile(await d.path()),Buffer.from(esperados));
    }
    await elegir(descargaA,historiaRuta);
    await campo(descargaA).fill("esto es solo un borrador\n");
    const rutaDialogo=p=>p.getByRole("dialog",{name:"Ruta relativa al proyecto",exact:true});
    const campoRuta=p=>rutaDialogo(p).getByRole("textbox",{name:"Ruta del archivo",exact:true});
    const cerrarRuta=p=>rutaDialogo(p).getByRole("button",{name:"Cerrar ruta",exact:true});
    const copiarRuta=p=>rutaDialogo(p).getByRole("button",{name:"Copiar ruta",exact:true});
    const botonRutaA=descargaA.getByRole("button",{name:"Ruta relativa",exact:true});
    await descargaA.evaluate(()=>{
      Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
        async writeText(ruta){globalThis.rutaCopiada=ruta;},
      }});
    });
    await tapTab(botonRutaA);
    assert.equal(await campoRuta(descargaA).inputValue(),historiaRuta);
    await tapTab(copiarRuta(descargaA));
    await rutaDialogo(descargaA).getByText("Ruta relativa copiada.",{exact:true}).waitFor();
    assert.equal(await descargaA.evaluate(()=>globalThis.rutaCopiada),historiaRuta);
    await tapTab(cerrarRuta(descargaA));
    assert.equal(await botonRutaA.evaluate(el=>el===document.activeElement),true);
    await obtenerDescarga(descargaA,descargarArchivo(descargaA),"historia.txt","\ufeffversión remota\r\n");
    assert.equal(await campo(descargaA).inputValue(),"esto es solo un borrador\n");
    assert.equal(await descargaA.locator("#guardar").isEnabled(),true);
    assert.equal(await descargaA.locator("#exportar-copia").isDisabled(),true);
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffversión remota\r\n");
    await elegir(descargaB,historiaRuta);
    await obtenerDescarga(descargaB,descargarArchivo(descargaB),"historia.txt","\ufeffuno\r\ndos\r\n");
    await elegir(remotoDescarga,historiaRuta);
    await campo(remotoDescarga).fill("otra revisión guardada\n");await guardarVista(remotoDescarga);
    await descargaA.waitForFunction(()=>document.querySelector("#texto").readOnly);
    assert.equal(await descargarArchivo(descargaA).isDisabled(),true);
    assert.equal(await campo(descargaA).inputValue(),"esto es solo un borrador\n");
    await selector(descargaB).selectOption(imagenRuta);
    await canvasPng(descargaB).waitFor({state:"visible"});
    const descargarPng=p=>dialogoPng(p).getByRole("button",{name:"Descargar PNG guardado",exact:true});
    await obtenerDescarga(descargaB,descargarPng(descargaB),"ejemplo.png",azul);
    const botonRutaPng=dialogoPng(descargaB).getByRole("button",{name:"Ruta relativa",exact:true});
    await descargaB.evaluate(()=>{
      Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
        async writeText(){throw new DOMException("Permiso denegado","NotAllowedError");},
      }});
    });
    await tapTab(botonRutaPng);
    assert.equal(await campoRuta(descargaB).inputValue(),imagenRuta);
    await tapTab(copiarRuta(descargaB));
    await rutaDialogo(descargaB).getByText(/La ruta está seleccionada/).waitFor();
    assert.deepEqual(await campoRuta(descargaB).evaluate(el=>[
      el.readOnly,el.selectionStart,el.selectionEnd,document.activeElement===el,
    ]),[true,0,imagenRuta.length,true]);
    await tapTab(cerrarRuta(descargaB));
    assert.equal(await botonRutaPng.evaluate(el=>el===document.activeElement),true);
    assert.deepEqual(await colorPng(descargaB),[0,0,255,255]);
    await tapTab(volverPng(descargaB));
    assert.equal(await selector(descargaB).inputValue(),historiaRuta);
    await selector(descargaA).selectOption(falsaRuta);
    await dialogoPng(descargaA).getByText("Este archivo no es un PNG válido.",{exact:true}).waitFor();
    assert.equal(await descargarPng(descargaA).isDisabled(),true);
    await tapTab(volverPng(descargaA));
    console.log("PASS: ruta relativa de texto y PNG sin conexión, con retorno de foco y copia manual si no hay permiso");
    console.log("PASS: descarga individual offline conserva bytes y nombre, separa UUID y no guarda borradores ni conflictos");
    const ir=descargaB.getByRole("button",{name:"Ir a línea",exact:true});
    const dlgLinea=descargaB.getByRole("dialog",{name:"Ir a línea",exact:true});
    const numLinea=dlgLinea.getByRole("textbox",{name:"Número de línea",exact:true});
    const campoLinea=campo(descargaB);
    assert.equal(await campoLinea.inputValue(),"uno\ndos\n");
    await tapTab(ir);
    await numLinea.fill("4");
    await dlgLinea.getByRole("button",{name:"Ir",exact:true}).click();
    await dlgLinea.getByText("Escribe una línea entre 1 y 3.",{exact:true}).waitFor();
    await numLinea.fill("2");await numLinea.press("Enter");
    await dlgLinea.waitFor({state:"hidden"});
    assert.deepEqual(await campoLinea.evaluate(e=>[e.selectionStart,e.selectionEnd,e===document.activeElement]),[4,4,true]);
    if (process.env.APKC_PRUEBA_TACTIL!=="1") {
      await campoLinea.press("Control+g");
      await dlgLinea.waitFor({state:"visible"});
      await numLinea.press("Escape");
      assert.equal(await campoLinea.evaluate(e=>e===document.activeElement),true);
    }
    const largo=Array.from({length:180},(_,i)=>"🙂 Línea "+(i+1)+" abc ".repeat(i%3===0?40:1)).join("\n");
    await campoLinea.fill(largo);
    await tapTab(ir);await numLinea.fill("160");await numLinea.press("Enter");
    const inicioLargo=largo.split("\n").slice(0,159).join("\n").length+1;
    assert.deepEqual(await campoLinea.evaluate(e=>[e.selectionStart,e.selectionEnd,e.scrollTop>0]),[inicioLargo,inicioLargo,true]);
    assert.equal(await campoLinea.inputValue(),largo);
    assert.equal(await texto(a,ruta(idB)+"/"+historiaRuta),"\ufeffuno\r\ndos\r\n");
    await tapTab(descargaB.getByRole("button",{name:"Descartar mi borrador",exact:true}));
    console.log("PASS: ir a línea offline respeta CRLF, UTF-16, scroll, foco y borradores");
    const buscarTexto=p=>p.getByRole("button",{name:"Buscar texto guardado",exact:true});
    const dlgTexto=p=>p.getByRole("dialog",{name:"Buscar texto en el proyecto",exact:true});
    async function consultarTexto(p,q) {
      if (!await dlgTexto(p).isVisible()) await tapTab(buscarTexto(p));
      const d=dlgTexto(p);
      await d.getByRole("searchbox").fill(q);
      await tapTab(d.getByRole("button",{name:"Buscar",exact:true}));
      return d;
    }
    const sinBorrador=await consultarTexto(descargaA,"esto es solo un borrador");
    await sinBorrador.getByText(/^0 coincidencias/).waitFor();
    await tapTab(sinBorrador.getByRole("button",{name:"Cerrar búsqueda"}));
    assert.equal(await campo(descargaA).inputValue(),"esto es solo un borrador\n");
    const sinAjeno=await consultarTexto(descargaB,"otra revisión guardada");
    await sinAjeno.getByText(/^0 coincidencias/).waitFor();
    await sinAjeno.getByRole("searchbox").press("Escape");
    await dlgTexto(descargaB).waitFor({state:"hidden"});
    await descargaB.waitForFunction(()=>document.activeElement?.id==="buscar-texto-copia");
    const conResultado=await consultarTexto(remotoDescarga,"revisión guardada");
    await conResultado.getByText(/^1 coincidencias/).waitFor();
    const resultadoTexto=conResultado.getByRole("button",{name:/historia\.txt:1/});
    await tapTab(resultadoTexto);
    await dlgTexto(remotoDescarga).waitFor({state:"hidden"});
    assert.equal(await campo(remotoDescarga).evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),"revisión guardada");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffotra revisión guardada\r\n");
    console.log("PASS: búsqueda literal offline por UUID abre la coincidencia y no muta el borrador");
    const reemplazar=remotoDescarga.getByRole("button",{name:"Reemplazar selección",exact:true});
    const dlgReemplazo=remotoDescarga.getByRole("dialog",{name:"Reemplazar selección",exact:true});
    const textoNuevo=dlgReemplazo.getByRole("textbox",{name:"Texto nuevo",exact:true});
    const previsualizar=dlgReemplazo.getByRole("button",{name:"Previsualizar reemplazo",exact:true});
    const aplicarReemplazo=dlgReemplazo.getByRole("button",{name:"Aplicar al borrador",exact:true});
    await tapTab(reemplazar);
    await textoNuevo.fill("valor nuevo <literal>");
    await tapTab(previsualizar);
    assert.equal(await dlgReemplazo.locator("#antes-reemplazo-copia").textContent(),"revisión guardada");
    assert.equal(await dlgReemplazo.locator("#despues-reemplazo-copia").textContent(),"valor nuevo <literal>");
    assert.equal(await campo(remotoDescarga).inputValue(),"otra revisión guardada\n");
    await textoNuevo.fill("otro valor");
    assert.equal(await aplicarReemplazo.isVisible(),false);
    await tapTab(previsualizar);
    await tapTab(aplicarReemplazo);
    await dlgReemplazo.waitFor({state:"hidden"});
    assert.equal(await campo(remotoDescarga).inputValue(),"otra otro valor\n");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffotra revisión guardada\r\n");
    await tapTab(remotoDescarga.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(remotoDescarga).inputValue(),"otra revisión guardada\n");
    assert.equal(await remotoDescarga.locator("#guardar").isDisabled(),true);
    await tapTab(reemplazar);
    await textoNuevo.fill("vista que caducará");
    await tapTab(previsualizar);
    const remotoReemplazo=await abrirEditor(idA);
    await elegir(remotoReemplazo,historiaRuta);
    await campo(remotoReemplazo).fill("cambió desde otra ventana\n");await guardarVista(remotoReemplazo);
    await remotoDescarga.waitForFunction(()=>document.querySelector("#texto").value==="cambió desde otra ventana\n");
    await tapTab(aplicarReemplazo);
    await dlgReemplazo.getByText("La vista previa ya no está vigente. No se cambió el borrador.",{exact:true}).waitFor();
    await tapTab(dlgReemplazo.getByRole("button",{name:"Cancelar",exact:true}));
    assert.equal(await campo(remotoDescarga).inputValue(),"cambió desde otra ventana\n");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),"\ufeffcambió desde otra ventana\r\n");
    await remotoReemplazo.close();
    console.log("PASS: reemplazo con vista previa, borrador, deshacer y rechazo de una revisión tardía");
    const otroLoteRel=rel, primeroLote="﻿lote α / lote β\r\n", segundoLote="lote γ\n";
    await elegir(remotoDescarga,historiaRuta);
    await campo(remotoDescarga).fill("lote α / lote β\n");await guardarVista(remotoDescarga);
    await elegir(remotoDescarga,otroLoteRel);
    await campo(remotoDescarga).fill(segundoLote);await guardarVista(remotoDescarga);
    await elegir(remotoDescarga,historiaRuta);
    const pnlLote=remotoDescarga.locator("#reemplazo-lote-copia");
    const btnPrev=remotoDescarga.getByRole("button",{name:"Previsualizar marcadas",exact:true});
    const btnAplicar=remotoDescarga.getByRole("button",{name:"Aplicar a los borradores",exact:true});
    const btnUndo=remotoDescarga.getByRole("button",{name:"Deshacer reemplazo múltiple",exact:true});
    const obtenerLote=async()=>{
      const d=await consultarTexto(remotoDescarga,"lote");
      await d.getByText(/^3 coincidencias/).waitFor();
      await tapTab(d.getByRole("checkbox",{name:/historia\.txt:1 .*posición 1\)/}));
      await tapTab(d.getByRole("checkbox",{name:/nota\.txt:1/}));
      await pnlLote.getByRole("textbox").fill("cambio <literal> 😀");
      await tapTab(btnPrev);
      await btnAplicar.waitFor();
      return d;
    };
    const dlgLote=await obtenerLote();
    assert.match(await remotoDescarga.locator("#cambios-lote-copia").textContent(),/\+ cambio <literal> 😀 α \/ lote β/);
    assert.equal(await campo(remotoDescarga).inputValue(),"lote α / lote β\n");
    await tapTab(btnAplicar);await dlgLote.waitFor({state:"hidden"});
    assert.equal(await campo(remotoDescarga).inputValue(),"cambio <literal> 😀 α / lote β\n");
    await elegir(remotoDescarga,otroLoteRel);
    assert.equal(await campo(remotoDescarga).inputValue(),"cambio <literal> 😀 γ\n");
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),primeroLote);
    // La segunda ruta también conserva sus bytes originales (esta copia usa CRLF+BOM).
    const bytesOtroLote=await texto(a,ruta(idA)+"/"+otroLoteRel);
    assert.equal(bytesOtroLote.replace(/^\uFEFF/,"").replaceAll("\r\n","\n"),segundoLote);
    assert.equal(await remotoDescarga.locator("#exportar-copia").isDisabled(),true);
    await tapTab(btnUndo);
    assert.equal(await campo(remotoDescarga).inputValue(),segundoLote);
    await elegir(remotoDescarga,historiaRuta);
    assert.equal(await campo(remotoDescarga).inputValue(),"lote α / lote β\n");
    assert.equal(await remotoDescarga.locator("#guardar").isDisabled(),true);
    assert.equal(await texto(a,ruta(idA)+"/"+historiaRuta),primeroLote);
    assert.equal(await texto(a,ruta(idA)+"/"+otroLoteRel),bytesOtroLote);
    const dlgCaduco=await obtenerLote();
    const escritorLote=await abrirEditor(idA);
    await elegir(escritorLote,otroLoteRel);
    await campo(escritorLote).fill("revisión remota\n");await guardarVista(escritorLote);
    await tapTab(btnAplicar);
    await dlgCaduco.getByText("La vista previa caducó. No se cambió ningún borrador.",{exact:true}).waitFor();
    await tapTab(dlgCaduco.getByRole("button",{name:"Cerrar búsqueda"}));
    assert.equal(await campo(remotoDescarga).inputValue(),"lote α / lote β\n");
    assert.equal(await remotoDescarga.locator("#guardar").isDisabled(),true);
    await elegir(remotoDescarga,otroLoteRel);
    await remotoDescarga.waitForFunction(()=>document.querySelector("#texto").value==="revisión remota\n");
    await escritorLote.close();
    console.log("PASS: reemplazo múltiple offline, selección explícita, deshacer todo y rechazo sin cambios parciales");
    const layoutRel="res/layout/pantalla.xml", rotoRel="res/layout/roto.xml";
    const soloB="res/layout-land-pixel/solo_b.xml", ajenoRel="res/xml/no_es_una_pantalla.xml";
    const xmlLayout=color=>`<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
      android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent"
      android:background="${color}"><TextView android:layout_width="wrap_content"
      android:layout_height="wrap_content" android:text="Vista del proyecto" /></LinearLayout>
`;
    const jerarquiaXml=(color,nombre)=>xmlLayout(color).replace("</LinearLayout>",
      `<FrameLayout xmlns:custom="urn:studio:test" android:id="@+id/grupo"
      android:layout_width="match_parent" android:layout_height="wrap_content">
      Ignorar texto entre elementos
      <com.muestra.Control custom:info="Primero &amp; listo" />
      <com.muestra.Control custom:info="${nombre} &lt;literal&gt;" custom:vacio="" />
      </FrameLayout></LinearLayout>`);
    const xmlA=jerarquiaXml("#ff0000","guardado A"), xmlB=jerarquiaXml("#0000ff","guardado B"), xmlBorrador=jerarquiaXml("#00ff00","borrador A");
    await guardar(a,ruta(idA)+"/"+layoutRel,xmlA);
    await guardar(a,ruta(idB)+"/"+layoutRel,xmlB);
    await guardar(a,ruta(idA)+"/"+rotoRel,'<LinearLayout><TextView></LinearLayout>');
    await guardar(a,ruta(idA)+"/"+ajenoRel,xmlA);
    await guardar(a,ruta(idA)+"/build/"+layoutRel,xmlB);
    await guardar(a,ruta(idB)+"/"+soloB,xmlB);
    const disenoA=await abrirEditor(idA), disenoB=await abrirEditor(idB);
    const botonDiseno=p=>p.getByRole("button",{name:"Diseño de layouts",exact:true});
    const dialogoDiseno=p=>p.getByRole("dialog",{name:"Diseño de layouts"});
    const elegirLayout=p=>dialogoDiseno(p).getByLabel("Layout del proyecto");
    const lienzo=p=>p.locator("#lienzo-diseno-copia");
    const volverCodigo=p=>dialogoDiseno(p).getByRole("button",{name:"Volver al código"});
    const pixelDiseno=p=>lienzo(p).evaluate(c=>[...c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data]);
    const opcionesLayout=p=>elegirLayout(p).locator("option").evaluateAll(op=>op.map(o=>o.value));
    await elegir(disenoA,homonimo);
    await campo(disenoA).fill("otro borrador que queda en Código\n");
    const posDiseno=await colocar(disenoA,4,11,0,0);
    await tapTab(botonDiseno(disenoA));
    assert.equal((await opcionesLayout(disenoA)).includes(soloB),false);
    assert.equal((await opcionesLayout(disenoA)).some(r=>r===ajenoRel||r.startsWith("build/")),false);
    await elegirLayout(disenoA).selectOption(layoutRel);
    await lienzo(disenoA).waitFor({state:"visible"});
    assert.deepEqual(await pixelDiseno(disenoA),[255,0,0,255]);
    const panelJerarquia=p=>p.locator("#panel-inspector-copia");
    const listaWidgets=p=>p.getByRole("list",{name:"Componentes del layout"});
    const atributosWidget=p=>p.locator("#atributos-copia");
    const control=(p,n)=>listaWidgets(p).getByRole("button",{name:"Componente 2."+n+" · com.muestra.Control",exact:true});
    async function abrirInspector(p) {
      if(!await panelJerarquia(p).evaluate(el=>el.open))await tapTab(panelJerarquia(p).locator("summary"));
    }
    await abrirInspector(disenoA);
    assert.equal(await listaWidgets(disenoA).getByRole("button").count(),5);
    assert.equal(await listaWidgets(disenoA).getByRole("button",{name:"Componente 2 · FrameLayout · @+id/grupo",exact:true}).count(),1);
    await tapTab(control(disenoA,1));
    assert.equal(await control(disenoA,1).getAttribute("aria-current"),"true");
    await atributosWidget(disenoA).getByText("Primero & listo",{exact:true}).waitFor();
    await tapTab(control(disenoA,2));
    assert.equal(await control(disenoA,1).getAttribute("aria-current"),null);
    await atributosWidget(disenoA).getByText("guardado A <literal>",{exact:true}).waitFor();
    await atributosWidget(disenoA).getByText("custom:vacio",{exact:true}).waitFor();
    await atributosWidget(disenoA).getByText("“”",{exact:true}).waitFor();
    await tapTab(volverCodigo(disenoA));
    assert.equal(await selector(disenoA).inputValue(),layoutRel);
    assert.equal(await botonDiseno(disenoA).evaluate(b=>b===document.activeElement),true);
    await campo(disenoA).fill(xmlBorrador);
    await tapTab(botonDiseno(disenoA));
    assert.equal(await elegirLayout(disenoA).inputValue(),layoutRel);
    await lienzo(disenoA).waitFor({state:"visible"});
    assert.deepEqual(await pixelDiseno(disenoA),[0,255,0,255]);
    await abrirInspector(disenoA);
    await atributosWidget(disenoA).getByText("borrador A <literal>",{exact:true}).waitFor();
    assert.equal(await control(disenoA,2).getAttribute("aria-current"),"true");
    await elegirLayout(disenoA).selectOption(rotoRel);
    await dialogoDiseno(disenoA).getByText("No se pudo dibujar este layout. Revisa la estructura del XML.",{exact:true}).waitFor();
    assert.equal(await lienzo(disenoA).isVisible(),false);
    assert.equal(await panelJerarquia(disenoA).isVisible(),false);
    assert.equal(await atributosWidget(disenoA).evaluate(el=>el.childElementCount),0);
    assert.equal(await lienzo(disenoA).evaluate(c=>c.width),0);
    await volverCodigo(disenoA).press("Escape");
    await dialogoDiseno(disenoA).waitFor({state:"hidden"});
    await elegir(disenoA,homonimo);
    assert.equal(await campo(disenoA).inputValue(),"otro borrador que queda en Código\n");
    assert.deepEqual(await estadoVista(disenoA),posDiseno);
    await elegir(disenoA,layoutRel);
    assert.equal(await campo(disenoA).inputValue(),xmlBorrador);
    assert.equal(await texto(a,ruta(idA)+"/"+layoutRel),xmlA);
    assert.equal(await disenoA.locator("#exportar-copia").isDisabled(),true);
    await tapTab(botonDiseno(disenoB));
    assert.equal((await opcionesLayout(disenoB)).includes(soloB),true);
    assert.equal((await opcionesLayout(disenoB)).includes(rotoRel),false);
    await elegirLayout(disenoB).selectOption(layoutRel);
    await lienzo(disenoB).waitFor({state:"visible"});
    assert.deepEqual(await pixelDiseno(disenoB),[0,0,255,255]);
    await abrirInspector(disenoB);
    assert.equal(await listaWidgets(disenoB).getByRole("button",{name:"Raíz · LinearLayout",exact:true}).getAttribute("aria-current"),"true");
    await tapTab(control(disenoB,2));
    await atributosWidget(disenoB).getByText("guardado B <literal>",{exact:true}).waitFor();
    assert.equal(await atributosWidget(disenoB).getByText("borrador A <literal>",{exact:true}).count(),0);
    console.log("PASS: inspector de layout offline conserva atributos reales, hermanos, selección y aislamiento por UUID");
    await tapTab(volverCodigo(disenoB));
    assert.equal(await texto(a,ruta(idB)+"/"+layoutRel),xmlB);
    console.log("PASS: Diseño offline renderiza layouts por UUID y borrador, excluye otras raíces y no escribe XML");
    const dividir=p=>p.getByRole("button",{name:"Dividida",exact:true});
    const soloCodigo=p=>p.getByRole("button",{name:"Código",exact:true});
    const partido=p=>p.locator("#diseno-en-linea");
    const xmlNuevo=jerarquiaXml("#00ffff","revisión en vivo");
    if (process.env.APKC_PRUEBA_TACTIL) {
      assert.equal(await dividir(disenoA).isVisible(),false);
      await campo(disenoA).fill(xmlNuevo);
      assert.equal(await lienzo(disenoA).evaluate(c=>c.width),0);
      const antesMovil=await colocar(disenoA,8,16,0,0);
      await tapTab(botonDiseno(disenoA));
      await lienzo(disenoA).waitFor({state:"visible"});
      assert.deepEqual(await pixelDiseno(disenoA),[0,255,255,255]);
      await tapTab(volverCodigo(disenoA));
      assert.deepEqual(await estadoVista(disenoA),antesMovil);
      assert.equal(await campo(disenoA).inputValue(),xmlNuevo);
    } else {
      const antesDividida=await colocar(disenoA,4,13,0,0);
      await tapTab(dividir(disenoA));
      await partido(disenoA).waitFor({state:"visible"});
      assert.equal(await dividir(disenoA).getAttribute("aria-pressed"),"true");
      assert.equal(await soloCodigo(disenoA).getAttribute("aria-pressed"),"false");
      const [editorCaja,previewCaja]=await Promise.all([campo(disenoA).boundingBox(),partido(disenoA).boundingBox()]);
      assert(editorCaja.x+editorCaja.width<=previewCaja.x);
      assert.equal(await campo(disenoA).evaluate(t=>document.activeElement===t),true);
      assert.deepEqual(await estadoVista(disenoA),antesDividida);
      assert.deepEqual(await pixelDiseno(disenoA),[0,255,0,255]);
      await campo(disenoA).fill(xmlNuevo);
      await lienzo(disenoA).evaluate(c=>new Promise((resolve,reject)=>{
        const inicio=performance.now();
        function verificar(){
          if(c.width && c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data[0]===0 &&
              c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data[2]===255) return resolve();
          if(performance.now()-inicio>3000)return reject(new Error("No se pintó la edición en vivo"));
          requestAnimationFrame(verificar);
        }
        verificar();
      }));
      assert.equal(await campo(disenoA).evaluate(t=>document.activeElement===t),true);
      await campo(disenoA).fill("<LinearLayout>");
      await partido(disenoA).getByText(/^Mostrando la última vista válida/).waitFor();
      assert.deepEqual(await pixelDiseno(disenoA),[0,255,255,255]);
      assert.equal(await campo(disenoA).evaluate(t=>document.activeElement===t),true);
      await campo(disenoA).fill(xmlNuevo);
      await partido(disenoA).getByLabel("Layout del proyecto").selectOption(rotoRel);
      await partido(disenoA).getByText("No se pudo dibujar este layout. Revisa la estructura del XML.",{exact:true}).waitFor();
      assert.equal(await selector(disenoA).inputValue(),rotoRel);
      await elegir(disenoA,homonimo);
      await partido(disenoA).waitFor({state:"hidden"});
      assert.equal(await campo(disenoA).inputValue(),"otro borrador que queda en Código\n");
      await elegir(disenoA,layoutRel);
      await lienzo(disenoA).waitFor({state:"visible"});
      assert.deepEqual(await pixelDiseno(disenoA),[0,255,255,255]);
      assert.equal(await campo(disenoA).inputValue(),xmlNuevo);
      const antesCodigo=await colocar(disenoA,9,23,0,0);
      await tapTab(soloCodigo(disenoA));
      assert.equal(await partido(disenoA).isVisible(),false);
      assert.equal(await soloCodigo(disenoA).getAttribute("aria-pressed"),"true");
      assert.equal(await campo(disenoA).evaluate(t=>document.activeElement===t),true);
      assert.deepEqual(await estadoVista(disenoA),antesCodigo);
      await campo(disenoA).fill(xmlNuevo+" ");
      assert.equal(await lienzo(disenoA).evaluate(c=>c.width),0);
      await tapTab(dividir(disenoB));
      await lienzo(disenoB).waitFor({state:"visible"});
      assert.deepEqual(await pixelDiseno(disenoB),[0,0,255,255]);
      await disenoB.setViewportSize({width:390,height:720});
      await partido(disenoB).waitFor({state:"hidden"});
      assert.equal(await dividir(disenoB).isVisible(),false);
      assert.equal(await campo(disenoB).inputValue(),xmlB);
    }
    assert.equal(await texto(a,ruta(idA)+"/"+layoutRel),xmlA);
    assert.equal(await texto(a,ruta(idB)+"/"+layoutRel),xmlB);
    console.log("PASS: Código Dividida Diseño offline comparten borrador, foco y lienzo sin tocar XML guardado");
    const valores="res/values/preview.xml", layoutValores="res/layout/valores.xml";
    const xmlValores=(color,dp,nombre)=>`<resources><color name="fondo">${color}</color>
      <dimen name="ancho">${dp}dp</dimen><string name="titulo">${nombre} &amp; hola</string></resources>`;
    const recursosA=xmlValores("#008800",100,"Proyecto A"), recursosB=xmlValores("#bb4400",60,"Proyecto B");
    const recursosBorrador=xmlValores("#4400bb",140,"Borrador de A");
    const xmlConValores=`<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
      android:orientation="vertical" android:layout_width="match_parent" android:layout_height="match_parent"
      android:background="#ffffff">
      <View android:layout_width="@dimen/ancho" android:layout_height="60dp" android:background="@color/fondo" />
      <TextView android:layout_width="match_parent" android:layout_height="60dp" android:text="@string/titulo" />
      <TextView android:layout_width="match_parent" android:layout_height="60dp" android:text="@string/ausente" />
      </LinearLayout>`;
    for(const [id,contenido] of [[idA,recursosA],[idB,recursosB]]) {
      await guardar(a,ruta(id)+"/"+valores,contenido);
      await guardar(a,ruta(id)+"/"+layoutValores,xmlConValores);
      await guardar(a,ruta(id)+"/res/values-land/preview.xml",xmlValores("#ff00ff",200,"Variante"));
      await guardar(a,ruta(id)+"/build/"+valores,xmlValores("#ff00ff",200,"Salida"));
      await guardar(a,ruta(id)+"/src/main/"+valores,xmlValores("#ff00ff",200,"Otra raíz"));
    }
    await guardar(a,ruta(idA)+"/res/values/roto.xml",'<resources><color name="fondo">#ff00ff</resources>');
    // Anotación de observación del pintor, sin modificar píxeles ni el código de producción.
    await contexto.addInitScript(()=>{
      const textosPorLienzo=new WeakMap();
      const pintor=CanvasRenderingContext2D.prototype;
      const pintar=pintor.fillText, copiar=pintor.drawImage;
      pintor.fillText=function(texto,...args) {
        if (!textosPorLienzo.has(this.canvas)) textosPorLienzo.set(this.canvas,[]);
        textosPorLienzo.get(this.canvas).push(texto);
        return pintar.call(this,texto,...args);
      };
      pintor.drawImage=function(imagen,...args) {
        if (this.canvas.id==="lienzo-diseno-copia") {
          this.canvas.textosPrueba=textosPorLienzo.get(imagen)??[];
          textosPorLienzo.delete(imagen);
        }
        return copiar.call(this,imagen,...args);
      };
    });
    const conValoresA=await abrirEditor(idA), conValoresB=await abrirEditor(idB);
    await elegir(conValoresA,valores);
    await campo(conValoresA).fill(recursosBorrador);
    await elegir(conValoresA,layoutValores);
    const usarDividida=!process.env.APKC_PRUEBA_TACTIL;
    for(const p of [conValoresA,conValoresB]) {
      await elegir(p,layoutValores);
      await tapTab(usarDividida ? dividir(p) : botonDiseno(p));
      await lienzo(p).waitFor({state:"visible"});
      await p.getByText(/Textos sin resolver: 1\./).waitFor();
    }
    const punto=(p,x,y)=>lienzo(p).evaluate((c,{x,y})=>[...c.getContext("2d")
      .getImageData(Math.round(x*c.width/360),Math.round(y*c.height/640),1,1).data],{x,y});
    assert.deepEqual(await punto(conValoresA,120,30),[68,0,187,255]);
    assert.deepEqual(await punto(conValoresA,160,30),[255,255,255,255]);
    assert.deepEqual(await punto(conValoresB,40,30),[187,68,0,255]);
    assert.deepEqual(await punto(conValoresB,80,30),[255,255,255,255]);
    assert((await lienzo(conValoresA).evaluate(c=>c.textosPrueba)).includes("Borrador de A & hola"));
    assert((await lienzo(conValoresB).evaluate(c=>c.textosPrueba)).includes("Proyecto B & hola"));
    await conValoresA.getByText(/Archivos de valores omitidos: 1\./).waitFor();
    const remotoValores=await abrirEditor(idA);
    await elegir(remotoValores,valores);
    await campo(remotoValores).fill(xmlValores("#005555",75,"guardado remoto"));
    await guardarVista(remotoValores);
    // El borrador en conflicto no debe aparecer, tampoco se elige un recurso
    // alternativo de otra raíz con el mismo nombre.
    await conValoresA.getByText(/Archivos de valores omitidos: 2\./).waitFor();
    assert.deepEqual(await punto(conValoresA,30,30),[255,255,255,255]);
    if (usarDividida) await tapTab(soloCodigo(conValoresA));
    else await tapTab(volverCodigo(conValoresA));
    await elegir(conValoresA,valores);
    assert.equal(await campo(conValoresA).inputValue(),recursosBorrador);
    assert.equal(await campo(conValoresA).evaluate(c=>c.readOnly),true);
    assert.equal(await texto(a,ruta(idA)+"/"+layoutValores),xmlConValores);
    assert.equal(await texto(a,ruta(idB)+"/"+valores),recursosB);
    console.log("PASS: vista de recursos offline resuelve texto color y dimensión por UUID y excluye conflictos y variantes");
    const relAncho="res/layout/tamano.xml", relMixto="res/layout/tamano_mixto.xml";
    const xmlAncho=(w,n)=>'\ufeff'+`<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
      xmlns:custom="urn:studio:test" android:orientation="vertical"
      android:layout_width="match_parent" android:layout_height="match_parent">
      <!-- No borrar este comentario -->
      <TextView android:layout_width='60dp' android:layout_height="wrap_content" android:text="Hermano" />
      <TextView custom:extra="intacto &amp; exacto" android:layout_width = '${w}'
        android:layout_height="wrap_content" android:text="${n}" />
      </LinearLayout>
`.replace(/\n/g,"\r\n");
    const baseAncho=xmlAncho("70dp","Segundo A"), nuevoAncho=xmlAncho("120dp","Segundo A");
    const baseBAncho=xmlAncho("85dp","Segundo B");
    await guardar(a,ruta(idA)+"/"+relAncho,baseAncho);
    await guardar(a,ruta(idB)+"/"+relAncho,baseBAncho);
    await guardar(a,ruta(idA)+"/"+relMixto,baseAncho.replace("\r\n","\n"));
    const anchoA=await abrirEditor(idA), anchoB=await abrirEditor(idB);
    const anchoCampo=p=>p.getByRole("textbox",{name:"Ancho del componente"});
    const aplicarAncho=p=>p.getByRole("button",{name:"Aplicar ancho",exact:true});
    const segundoWidget=p=>listaWidgets(p).getByRole("button",{name:"Componente 2 · TextView",exact:true});
    await elegir(anchoA,relAncho);
    const posAncho=await colocar(anchoA,3,12,0,0);
    await tapTab(usarDividida ? dividir(anchoA) : botonDiseno(anchoA));
    await lienzo(anchoA).waitFor({state:"visible"});
    await abrirInspector(anchoA);
    await tapTab(segundoWidget(anchoA));
    assert.equal(await anchoCampo(anchoA).inputValue(),"70dp");
    await anchoCampo(anchoA).fill("sin unidades válidas");
    await tapTab(aplicarAncho(anchoA));
    await anchoA.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();
    assert.equal(await campo(anchoA).inputValue(),baseAncho.slice(1).replace(/\r\n/g,"\n"));
    await anchoCampo(anchoA).fill("120dp");
    await tapTab(aplicarAncho(anchoA));
    await anchoA.getByText("Ancho aplicado al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
    assert.equal(await campo(anchoA).inputValue(),nuevoAncho.slice(1).replace(/\r\n/g,"\n"));
    assert.equal(await texto(a,ruta(idA)+"/"+relAncho),baseAncho);
    assert.equal(await texto(a,ruta(idB)+"/"+relAncho),baseBAncho);
    if (usarDividida) await tapTab(soloCodigo(anchoA));
    else await tapTab(volverCodigo(anchoA));
    assert.deepEqual(await estadoVista(anchoA),posAncho);
    await tapTab(anchoA.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(anchoA).inputValue(),baseAncho.slice(1).replace(/\r\n/g,"\n"));
    assert.equal(await anchoA.getByRole("button",{name:"Deshacer",exact:true}).isDisabled(),true);
    await tapTab(anchoA.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await campo(anchoA).inputValue(),nuevoAncho.slice(1).replace(/\r\n/g,"\n"));
    await guardarVista(anchoA);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relAncho),[...Buffer.from(nuevoAncho)]);
    await elegir(anchoB,relAncho);
    await tapTab(usarDividida ? dividir(anchoB) : botonDiseno(anchoB));
    await lienzo(anchoB).waitFor({state:"visible"});
    await abrirInspector(anchoB);
    await tapTab(segundoWidget(anchoB));
    assert.equal(await anchoCampo(anchoB).inputValue(),"85dp");
    if (usarDividida) await tapTab(soloCodigo(anchoB));
    else await tapTab(volverCodigo(anchoB));
    await elegir(anchoA,relMixto);
    await tapTab(usarDividida ? dividir(anchoA) : botonDiseno(anchoA));
    await lienzo(anchoA).waitFor({state:"visible"});
    await abrirInspector(anchoA);
    assert.equal(await aplicarAncho(anchoA).isDisabled(),true);
    if (usarDividida) await tapTab(soloCodigo(anchoA));
    else await tapTab(volverCodigo(anchoA));
    console.log("PASS: inspector edita un ancho reversible en el borrador sin perder BOM CRLF cursor ni otros atributos");
    const ficha=p=>p.getByLabel("Propiedad del componente");
    const aplicar=p=>p.locator("#editar-ancho-copia button");
    await elegir(anchoA,relAncho);
    await tapTab(usarDividida ? dividir(anchoA) : botonDiseno(anchoA));
    await lienzo(anchoA).waitFor({state:"visible"});
    await abrirInspector(anchoA);
    assert.equal(await ficha(anchoA).locator('option[value="android:text"]').count(),0,"La raíz no ofrece texto");
    await tapTab(segundoWidget(anchoA));
    await ficha(anchoA).selectOption("android:layout_height");
    const altura=anchoA.getByRole("textbox",{name:"Altura del componente"});
    assert.equal(await altura.inputValue(),"wrap_content");
    await altura.fill("96dp");await tapTab(aplicar(anchoA));
    await anchoA.getByText("Altura aplicada al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
    assert.equal(await ficha(anchoA).inputValue(),"android:layout_height");
    await ficha(anchoA).selectOption("android:text");
    const campoLabel=anchoA.getByRole("textbox",{name:"Texto del componente"});
    await campoLabel.fill("Rojo & verde < listo");await tapTab(aplicar(anchoA));
    await anchoA.getByText("Texto aplicado al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
    await campoLabel.fill("");await tapTab(aplicar(anchoA));
    const borradorSinTexto=await campo(anchoA).inputValue();
    assert(borradorSinTexto.includes('android:layout_height="96dp"'));
    assert(!borradorSinTexto.includes('android:text="Segundo A"'));
    assert(borradorSinTexto.includes('android:text="Hermano"'));
    if (usarDividida) await tapTab(soloCodigo(anchoA));
    else await tapTab(volverCodigo(anchoA));
    await tapTab(anchoA.getByRole("button",{name:"Deshacer",exact:true}));
    const borradorPropiedades=await campo(anchoA).inputValue();
    assert(borradorPropiedades.includes('android:text="Rojo &amp; verde &lt; listo"'));
    assert(borradorPropiedades.includes('android:layout_height="96dp"'));
    assert.equal(await texto(a,ruta(idA)+"/"+relAncho),nuevoAncho);
    await tapTab(usarDividida ? dividir(anchoA) : botonDiseno(anchoA));
    await lienzo(anchoA).waitFor({state:"visible"});
    await abrirInspector(anchoA);
    await ficha(anchoA).selectOption("android:text");
    await campoLabel.fill("Propuesta no aplicada");
    const externo=await abrirEditor(idA);
    await elegir(externo,relAncho);
    const remotoAncho=xmlAncho("120dp","Texto del otro editor");
    await campo(externo).fill(remotoAncho.slice(1).replace(/\r\n/g,"\n"));
    await guardarVista(externo);
    const modoAncho=usarDividida ? partido(anchoA) : dialogoDiseno(anchoA);
    await modoAncho.getByText("Resuelve el conflicto del XML para ver el layout.",{exact:true}).waitFor();
    assert.equal(await aplicar(anchoA).isVisible(),false);
    assert.equal(await lienzo(anchoA).isVisible(),false,"Un conflicto descarta cualquier imagen anterior");
    await anchoA.locator("#editar-ancho-copia").evaluate(f=>f.requestSubmit());
    assert.equal(await campo(anchoA).inputValue(),borradorPropiedades);
    assert.equal(await texto(a,ruta(idA)+"/"+relAncho),remotoAncho);
    assert.equal(await texto(a,ruta(idB)+"/"+relAncho),baseBAncho);
    console.log("PASS: inspector edita altura y texto permitidos y no aplica una ficha obsoleta tras conflicto remoto");
    const relPaleta="res/layout/paleta.xml";
    const xmlPaleta=(ns="http://schemas.android.com/apk/res/android")=>'\ufeff'+[
      '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="vertical">',
      '    <!-- Conservar exactamente -->',
      '    <TextView android:id="@+id/texto" android:text="Original" />',
      '    <FrameLayout android:id="@+id/interior" android:layout_width="match_parent" android:layout_height="90dp"/>',
      '    <FrameLayout android:id="@+id/otro" xmlns:android="'+ns+'"/>',
      '</LinearLayout>',"",
    ].join("\r\n");
    const basePaleta=xmlPaleta("urn:otro");
    const basePaletaB=xmlPaleta();
    await guardar(a,ruta(idA)+"/"+relPaleta,basePaleta);
    await guardar(a,ruta(idB)+"/"+relPaleta,basePaletaB);
    const plantilla=await abrirEditor(idA);
    const agregar=p=>p.getByRole("button",{name:"Agregar componente",exact:true});
    const tipo=p=>p.getByLabel("Componente nuevo",{exact:true});
    const seleccionado=p=>listaWidgets(p).locator('[aria-current="true"]');
    const regresar=()=>tapTab(usarDividida ? soloCodigo(plantilla) : volverCodigo(plantilla));
    const disenar=async()=>{
      await tapTab(usarDividida ? dividir(plantilla) : botonDiseno(plantilla));
      await lienzo(plantilla).waitFor({state:"visible"});
      await abrirInspector(plantilla);
    };
    const abrirNodo=n=>tapTab(listaWidgets(plantilla).getByRole("button",{name:n,exact:true}));
    const fuenteBase=basePaleta.slice(1).replace(/\r\n/g,"\n");
    await elegir(plantilla,relPaleta);
    await disenar();
    await abrirNodo("Componente 1 · TextView · @+id/texto");
    assert.equal(await agregar(plantilla).isDisabled(),true);
    await plantilla.locator("#agregar-componente-copia").evaluate(f=>f.requestSubmit());
    await abrirNodo("Componente 3 · FrameLayout · @+id/otro");
    assert.equal(await agregar(plantilla).isDisabled(),true,"Rechaza el prefijo android redefinido");
    assert.equal(await campo(plantilla).inputValue(),fuenteBase);
    await abrirNodo("Componente 2 · FrameLayout · @+id/interior");
    await tipo(plantilla).selectOption("EditText");
    await tapTab(agregar(plantilla));
    await seleccionado(plantilla).getByText(/EditText/).waitFor();
    assert.match(await seleccionado(plantilla).getAttribute("aria-label"),/^Componente 2\.1 · EditText · @\+id\//);
    const hijo=await campo(plantilla).inputValue();
    assert.match(hijo,/<FrameLayout android:id="@\+id\/interior"[^>]*>\n +<EditText[\s\S]*?<\/FrameLayout>/);
    assert.equal(await texto(a,ruta(idA)+"/"+relPaleta),basePaleta);
    await regresar();
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),fuenteBase);
    assert.equal(await plantilla.getByRole("button",{name:"Deshacer",exact:true}).isDisabled(),true);
    await tapTab(plantilla.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),hijo);
    await disenar();
    await abrirNodo("Raíz · LinearLayout");
    await tipo(plantilla).selectOption("TextView");
    await tapTab(agregar(plantilla));
    await seleccionado(plantilla).getByText("TextView · @+id/texto2",{exact:true}).waitFor();
    const dos=await campo(plantilla).inputValue();
    assert(dos.startsWith(hijo.slice(0,hijo.lastIndexOf("</LinearLayout>"))));
    assert.equal(await texto(a,ruta(idA)+"/"+relPaleta),basePaleta);
    assert.equal(await texto(a,ruta(idB)+"/"+relPaleta),basePaletaB);
    await regresar();
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),hijo);
    await tapTab(plantilla.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),dos);
    await disenar();
    await abrirNodo("Raíz · LinearLayout");
    await tipo(plantilla).selectOption("Button");
    await tapTab(agregar(plantilla));
    await seleccionado(plantilla).getByText(/Button/).waitFor();
    assert.match(await seleccionado(plantilla).getAttribute("aria-label"),/^Componente 5 · Button · @\+id\//);
    await regresar();
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),dos);
    await guardarVista(plantilla);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relPaleta),[...Buffer.from('\ufeff'+dos.replace(/\n/g,"\r\n"))]);
    assert.equal(await texto(a,ruta(idB)+"/"+relPaleta),basePaletaB);
    console.log("PASS: paleta inserta en raiz y contenedor anidado, selecciona el nodo y conserva borrador, BOM y CRLF");
    await disenar();
    const subir=p=>p.getByRole("button",{name:"Subir componente",exact:true});
    const bajar=p=>p.getByRole("button",{name:"Bajar componente",exact:true});
    await abrirNodo("Raíz · LinearLayout");
    assert.equal(await subir(plantilla).isVisible(),false);
    await abrirNodo("Componente 2 · FrameLayout · @+id/interior");
    await abrirNodo(await listaWidgets(plantilla).getByRole("button",{name:/^Componente 2\.1 · EditText/}).getAttribute("aria-label"));
    assert.equal(await bajar(plantilla).isVisible(),false);
    await abrirNodo("Componente 1 · TextView · @+id/texto");
    assert.equal(await subir(plantilla).isDisabled(),true);
    await tapTab(bajar(plantilla));
    await seleccionado(plantilla).getByText("TextView · @+id/texto",{exact:true}).waitFor();
    assert.equal(await seleccionado(plantilla).getAttribute("aria-label"),"Componente 2 · TextView · @+id/texto");
    const ordenado=await campo(plantilla).inputValue();
    const lineaTexto='    <TextView android:id="@+id/texto" android:text="Original" />\n';
    assert(dos.includes(lineaTexto));
    const sin=dos.replace(lineaTexto,"");
    const siguiente=sin.indexOf('    <FrameLayout android:id="@+id/otro"');
    assert(siguiente>0);
    assert.equal(ordenado,sin.slice(0,siguiente)+lineaTexto+sin.slice(siguiente));
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relPaleta),[...Buffer.from('\ufeff'+dos.replace(/\n/g,"\r\n"))]);
    await regresar();
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),dos);
    await tapTab(plantilla.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),ordenado);
    await guardarVista(plantilla);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relPaleta),[...Buffer.from('\ufeff'+ordenado.replace(/\n/g,"\r\n"))]);
    assert.equal(await texto(a,ruta(idB)+"/"+relPaleta),basePaletaB);
    console.log("PASS: orden accesible cambia un hermano de LinearLayout con historial y bytes exactos");
    await disenar();
    const quitar=p=>p.getByRole("button",{name:"Quitar componente",exact:true});
    await abrirNodo("Raíz · LinearLayout");
    assert.equal(await quitar(plantilla).isVisible(),false);
    await abrirNodo("Componente 1 · FrameLayout · @+id/interior");
    const confirmacion=plantilla.getByRole("group",{name:"Confirmar eliminación"});
    await tapTab(quitar(plantilla));
    const cancelarQuitar=confirmacion.getByRole("button",{name:"Cancelar",exact:true});
    assert.equal(await cancelarQuitar.evaluate(el=>el===el.ownerDocument.activeElement),true);
    await plantilla.waitForFunction(()=>{
      const boton=document.getElementById("cancelar-quitar-copia");
      const fin=boton.getBoundingClientRect().bottom;
      const dialogo=boton.closest("dialog");
      return fin<=innerHeight && (!dialogo?.open || fin<=dialogo.getBoundingClientRect().bottom);
    });
    await tapTab(cancelarQuitar);
    assert.equal(await campo(plantilla).inputValue(),ordenado);
    assert.equal(await confirmacion.isVisible(),false);
    await tapTab(quitar(plantilla));
    await abrirNodo("Componente 2 · TextView · @+id/texto");
    assert.equal(await confirmacion.isVisible(),false);
    await tapTab(quitar(plantilla));
    assert.equal(await seleccionado(plantilla).getAttribute("aria-label"),"Raíz · LinearLayout");
    const sinHoja=await campo(plantilla).inputValue();
    assert.equal(sinHoja,ordenado.replace(lineaTexto,""));
    await abrirNodo("Componente 1 · FrameLayout · @+id/interior");
    await tapTab(quitar(plantilla));
    await tapTab(confirmacion.getByRole("button",{name:"Quitar componente y sus hijos",exact:true}));
    assert.equal(await seleccionado(plantilla).getAttribute("aria-label"),"Raíz · LinearLayout");
    const sinContenedor=await campo(plantilla).inputValue();
    assert.equal(sinContenedor,sinHoja.replace(/    <FrameLayout android:id="@\+id\/interior"[\s\S]+?<\/FrameLayout>\n/,""));
    assert.equal(await texto(a,ruta(idA)+"/"+relPaleta),'\ufeff'+ordenado.replace(/\n/g,"\r\n"));
    await regresar();
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),sinHoja);
    await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(plantilla).inputValue(),ordenado);
    assert.equal(await texto(a,ruta(idB)+"/"+relPaleta),basePaletaB);
    console.log("PASS: quitar componentes exige confirmar subarbol, mantiene la raiz y permite deshacer sin escribir");
    await disenar();
    const hermano=(nombre)=>listaWidgets(plantilla).getByRole("button",{name:nombre,exact:true});
    const origenOrden=hermano("Componente 2 · TextView · @+id/texto");
    const anteriorOrden=hermano("Componente 1 · FrameLayout · @+id/interior");
    const hijoAjeno=listaWidgets(plantilla).getByRole("button",{name:/^Componente 1\.1 · EditText/});
    assert.equal(await hermano("Raíz · LinearLayout").getAttribute("draggable"),"false");
    assert.equal(await hijoAjeno.getAttribute("draggable"),"false");
    const transferencia=await plantilla.evaluateHandle(()=>{
      const dt=new DataTransfer();
      dt.setData("application/x-apkc-studio-orden","local");
      return dt;
    });
    await anteriorOrden.dispatchEvent("drop",{dataTransfer:transferencia});
    await transferencia.dispose();
    assert.equal(await campo(plantilla).inputValue(),ordenado,"Un arrastre externo no edita el diseño");
    if (process.env.APKC_PRUEBA_TACTIL) {
      assert.equal(await origenOrden.getAttribute("draggable"),"false");
      await tapTab(origenOrden);
      assert.equal(await subir(plantilla).isEnabled(),true);
    } else {
      assert.equal(await origenOrden.getAttribute("draggable"),"true");
      await origenOrden.dragTo(hijoAjeno,{targetPosition:{x:40,y:8}});
      assert.equal(await campo(plantilla).inputValue(),ordenado,"No mover a otro contenedor");
      await origenOrden.dragTo(anteriorOrden,{targetPosition:{x:40,y:8}});
      await hermano("Componente 1 · TextView · @+id/texto").waitFor();
      assert.equal(await seleccionado(plantilla).getAttribute("aria-label"),"Componente 1 · TextView · @+id/texto");
      assert.equal(await campo(plantilla).inputValue(),dos);
      assert.equal(await texto(a,ruta(idA)+"/"+relPaleta),'\ufeff'+ordenado.replace(/\n/g,"\r\n"));
      await regresar();
      await tapTab(plantilla.getByRole("button",{name:"Deshacer",exact:true}));
      assert.equal(await campo(plantilla).inputValue(),ordenado);
    }
    assert.equal(await texto(a,ruta(idB)+"/"+relPaleta),basePaletaB);
    console.log("PASS: arrastre solo entre hermanos, ignora origen externo y conserva alternativa tactil e historial");
    const relEstilo="res/layout/estilo.xml";
    const xmlEstilo='\ufeff'+[
      '<LinearLayout xmlns:a="http://schemas.android.com/apk/res/android" a:orientation="vertical"',
      '  a:layout_width="match_parent" a:layout_height="match_parent" a:background="#ff0000">',
      '  <TextView a:layout_width="80dp" a:layout_height="40dp" a:text="Etiqueta"/>',
      '  <EditText a:layout_width="120dp" a:layout_height="48dp"/>',
      '</LinearLayout>',"",
    ].join("\r\n");
    await guardar(a,ruta(idA)+"/"+relEstilo,xmlEstilo);
    await guardar(a,ruta(idB)+"/"+relEstilo,xmlEstilo);
    const estilo=await abrirEditor(idA);
    await elegir(estilo,relEstilo);
    await tapTab(usarDividida ? dividir(estilo) : botonDiseno(estilo));
    await lienzo(estilo).waitFor({state:"visible"});
    await abrirInspector(estilo);
    assert.deepEqual(await pixelDiseno(estilo),[255,0,0,255]);
    const valorEstilo=estilo.locator("#ancho-layout-copia");
    const cambiarEstilo=async (nombre,valor)=>{
      await ficha(estilo).selectOption(nombre);
      await valorEstilo.fill(valor);
      await tapTab(aplicar(estilo));
    };
    await cambiarEstilo("android:background","nombre-inválido");
    await estilo.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();
    assert.deepEqual(await pixelDiseno(estilo),[255,0,0,255]);
    await cambiarEstilo("android:background","#00ff00");
    assert.deepEqual(await pixelDiseno(estilo),[0,255,0,255]);
    await cambiarEstilo("android:orientation","horizontal");
    await estilo.getByText("Orientación aplicada al borrador. Aún no se ha guardado.",{exact:true}).waitFor();
    await tapTab(listaWidgets(estilo).getByRole("button",{name:"Componente 1 · TextView",exact:true}));
    assert.equal(await ficha(estilo).locator('option[value="android:orientation"]').count(),0);
    assert.equal(await ficha(estilo).locator('option[value="android:hint"]').count(),0);
    await cambiarEstilo("android:textColor","#112233");
    await tapTab(listaWidgets(estilo).getByRole("button",{name:"Componente 2 · EditText",exact:true}));
    await cambiarEstilo("android:hint","Aquí & ahora");
    const nuevoEstilo=await campo(estilo).inputValue();
    assert.equal(nuevoEstilo,xmlEstilo.slice(1).replace(/\r\n/g,"\n")
      .replace('"vertical"','"horizontal"').replace('"#ff0000"','"#00ff00"')
      .replace('a:text="Etiqueta"','a:text="Etiqueta" a:textColor="#112233"')
      .replace('a:layout_height="48dp"','a:layout_height="48dp" a:hint="Aquí &amp; ahora"'));
    assert.equal(await texto(a,ruta(idA)+"/"+relEstilo),xmlEstilo);
    if (usarDividida) await tapTab(soloCodigo(estilo)); else await tapTab(volverCodigo(estilo));
    await tapTab(estilo.getByRole("button",{name:"Deshacer",exact:true}));
    assert(!((await campo(estilo).inputValue()).includes("a:hint")));
    await tapTab(estilo.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await campo(estilo).inputValue(),nuevoEstilo);
    await guardarVista(estilo);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relEstilo),[...Buffer.from('\ufeff'+nuevoEstilo.replace(/\n/g,"\r\n"))]);
    assert.equal(await texto(a,ruta(idB)+"/"+relEstilo),xmlEstilo);
    console.log("PASS: propiedades de estilo cambian fondo, color, pista y orientacion con prefijo Android alterno");
    const relGeo="res/layout/geometria.xml";
    const xmlGeo='\ufeff'+[
      '<LinearLayout xmlns:a="http://schemas.android.com/apk/res/android"',
      '  a:layout_width="match_parent" a:layout_height="match_parent" a:background="#000000">',
      '  <TextView a:layout_width="40dp" a:layout_height="40dp" a:background="#ff0000"/>',
      '</LinearLayout>',"",
    ].join("\r\n");
    await guardar(a,ruta(idA)+"/"+relGeo,xmlGeo);
    await guardar(a,ruta(idB)+"/"+relGeo,xmlGeo);
    const geo=await abrirEditor(idA);
    await elegir(geo,relGeo);
    await tapTab(usarDividida ? dividir(geo) : botonDiseno(geo));
    await lienzo(geo).waitFor({state:"visible"});
    await abrirInspector(geo);
    const muestraGeo=(x,y)=>lienzo(geo).evaluate((c,p)=>[...c.getContext("2d").getImageData(p.x,p.y,1,1).data],{x,y});
    assert.deepEqual(await muestraGeo(5,5),[255,0,0,255]);
    const opcionesGeo=()=>ficha(geo).locator("option").evaluateAll(xs=>xs.map(x=>x.value));
    const valorGeo=geo.locator("#ancho-layout-copia");
    async function cambiarGeo(nombre,valor) {
      await ficha(geo).selectOption(nombre);
      await valorGeo.fill(valor);
      await tapTab(aplicar(geo));
    }
    let geos=await opcionesGeo();
    assert(geos.includes("android:padding")&&geos.includes("android:gravity"));
    assert(!geos.includes("android:layout_margin")&&!geos.includes("android:layout_gravity"));
    const lados=["Left","Top","Right","Bottom"];
    assert(lados.every(l=>geos.includes("android:padding"+l)&&!geos.includes("android:layout_margin"+l)));
    await cambiarGeo("android:paddingLeft","16dp");
    assert.deepEqual(await muestraGeo(5,5),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(19,5),[255,0,0,255]);
    assert.equal(await campo(geo).inputValue(),xmlGeo.slice(1).replace(/\r\n/g,"\n")
      .replace('a:background="#000000"','a:background="#000000" a:paddingLeft="16dp"'));
    await cambiarGeo("android:paddingLeft","");
    assert.deepEqual(await muestraGeo(5,5),[255,0,0,255]);
    await cambiarGeo("android:padding","12dp");
    geos=await opcionesGeo();
    assert(lados.every(l=>!geos.includes("android:padding"+l)));
    assert.deepEqual(await muestraGeo(5,5),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(15,15),[255,0,0,255]);
    await tapTab(listaWidgets(geo).getByRole("button",{name:"Componente 1 · TextView",exact:true}));
    geos=await opcionesGeo();
    assert(!geos.includes("android:gravity")&&!geos.includes("android:padding"));
    assert(lados.every(l=>geos.includes("android:layout_margin"+l)&&!geos.includes("android:padding"+l)));
    await cambiarGeo("android:layout_marginTop","14dp");
    assert.deepEqual(await muestraGeo(15,15),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(15,29),[255,0,0,255]);
    assert.match(await campo(geo).inputValue(),/ a:layout_marginTop="14dp"/);
    await cambiarGeo("android:layout_marginTop","");
    assert.deepEqual(await muestraGeo(15,15),[255,0,0,255]);
    console.log("PASS: propiedades por lado en Diseño respetan los atajos, el namespace y los píxeles");
    await cambiarGeo("android:layout_margin","falso");
    await geo.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();
    assert.deepEqual(await muestraGeo(15,15),[255,0,0,255]);
    await cambiarGeo("android:layout_margin","8dp");
    assert.deepEqual(await muestraGeo(15,15),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(25,25),[255,0,0,255]);
    await cambiarGeo("android:layout_gravity","center_horizontal|fill_vertical");
    await geo.locator("#estado-ancho-copia").getByText(/no admite fill ni clip/).waitFor();
    assert(!(await campo(geo).inputValue()).includes("a:layout_gravity"));
    await cambiarGeo("android:layout_gravity","center_horizontal");
    assert.deepEqual(await muestraGeo(25,25),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(175,25),[255,0,0,255]);
    await tapTab(listaWidgets(geo).getByRole("button",{name:"Raíz · LinearLayout",exact:true}));
    await cambiarGeo("android:gravity","bottom");
    assert.deepEqual(await muestraGeo(175,25),[0,0,0,255]);
    assert.deepEqual(await muestraGeo(175,595),[255,0,0,255]);
    const nuevoGeo=await campo(geo).inputValue();
    assert.equal(nuevoGeo,xmlGeo.slice(1).replace(/\r\n/g,"\n")
      .replace('a:background="#000000"','a:background="#000000" a:padding="12dp" a:gravity="bottom"')
      .replace('a:background="#ff0000"','a:background="#ff0000" a:layout_margin="8dp" a:layout_gravity="center_horizontal"'));
    assert.equal(await texto(a,ruta(idA)+"/"+relGeo),xmlGeo);
    if (usarDividida) await tapTab(soloCodigo(geo)); else await tapTab(volverCodigo(geo));
    await tapTab(geo.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(geo).inputValue(),nuevoGeo.replace(' a:gravity="bottom"',""));
    await tapTab(geo.getByRole("button",{name:"Rehacer",exact:true}));
    await guardarVista(geo);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relGeo),[...Buffer.from('\ufeff'+nuevoGeo.replace(/\n/g,"\r\n"))]);
    assert.equal(await texto(a,ruta(idB)+"/"+relGeo),xmlGeo);
    console.log("PASS: geometria de diseno aplica relleno margen y alineacion con pixeles y XML exactos");
    const relPeso="res/layout/peso.xml";
    const xmlPeso='\ufeff'+[
      '<LinearLayout xmlns:a="http://schemas.android.com/apk/res/android" a:orientation="horizontal"',
      '  a:layout_width="match_parent" a:layout_height="match_parent">',
      '  <TextView a:layout_width="0dp" a:layout_height="40dp" a:layout_weight="1" a:background="#ff0000"/>',
      '  <TextView a:layout_width="0dp" a:layout_height="40dp" a:layout_weight="1" a:background="#00ff00"/>',
      '</LinearLayout>',"",
    ].join("\r\n");
    await guardar(a,ruta(idA)+"/"+relPeso,xmlPeso);
    await guardar(a,ruta(idB)+"/"+relPeso,xmlPeso);
    const peso=await abrirEditor(idA);
    await elegir(peso,relPeso);
    await tapTab(usarDividida ? dividir(peso) : botonDiseno(peso));
    await lienzo(peso).waitFor({state:"visible"});
    await abrirInspector(peso);
    const puntoPeso=()=>lienzo(peso).evaluate(c=>[...c.getContext("2d").getImageData(220,10,1,1).data]);
    assert.deepEqual(await puntoPeso(),[0,255,0,255]);
    assert.equal(await ficha(peso).locator('option[value="android:layout_weight"]').count(),0);
    await tapTab(listaWidgets(peso).getByRole("button",{name:"Componente 1 · TextView",exact:true}));
    await ficha(peso).selectOption("android:layout_weight");
    const valorPeso=peso.getByRole("textbox",{name:"Peso del componente"});
    assert.equal(await valorPeso.inputValue(),"1");
    await valorPeso.fill("-3");await tapTab(aplicar(peso));
    await peso.locator("#estado-ancho-copia").getByText(/no es un valor válido/).waitFor();
    assert.deepEqual(await puntoPeso(),[0,255,0,255]);
    await valorPeso.fill("3");await tapTab(aplicar(peso));
    assert.deepEqual(await puntoPeso(),[255,0,0,255]);
    const nuevoPeso=xmlPeso.replace('a:layout_weight="1" a:background="#ff0000"','a:layout_weight="3" a:background="#ff0000"');
    assert.equal(await texto(a,ruta(idA)+"/"+relPeso),xmlPeso);
    if (usarDividida) await tapTab(soloCodigo(peso));else await tapTab(volverCodigo(peso));
    await tapTab(peso.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(peso).inputValue(),xmlPeso.slice(1).replace(/\r\n/g,"\n"));
    await tapTab(peso.getByRole("button",{name:"Rehacer",exact:true}));
    await guardarVista(peso);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relPeso),[...Buffer.from(nuevoPeso)]);
    assert.equal(await texto(a,ruta(idB)+"/"+relPeso),xmlPeso);
    console.log("PASS: peso de LinearLayout redistribuye espacio visible, valida y conserva bytes");
    const relRaiz="res/layout/raiz.xml", relAliasRaiz="res/layout/raiz_alias.xml",
      relAutoRaiz="res/layout/raiz_auto.xml";
    const xmlRaiz='\ufeff'+[
      '<?xml version="1.0" encoding="utf-8"?>',
      '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:orientation="horizontal"',
      '    android:layout_width="match_parent" android:layout_height="match_parent" android:id="@+id/raiz">',
      '    <!-- conservar este comentario y el hijo -->',
      '    <FrameLayout android:layout_width="40dp" android:layout_height="40dp" />',
      '</LinearLayout>',"",
    ].join("\r\n");
    const xmlAlias=xmlRaiz.replaceAll("android:","a:").replace("xmlns:android=","xmlns:a=");
    const xmlAuto='<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"/>';
    await guardar(a,ruta(idA)+"/"+relRaiz,xmlRaiz);
    await guardar(a,ruta(idB)+"/"+relRaiz,xmlAlias);
    await guardar(a,ruta(idA)+"/"+relAliasRaiz,xmlAlias);
    await guardar(a,ruta(idA)+"/"+relAutoRaiz,xmlAuto);
    const raiz=await abrirEditor(idA), selectorRaiz=raiz.getByLabel("Tipo de contenedor raíz");
    const cambiarRaiz=raiz.getByRole("button",{name:"Cambiar contenedor raíz",exact:true});
    const abrirDisenoRaiz=async rel=>{
      await elegir(raiz,rel);
      await tapTab(usarDividida ? dividir(raiz) : botonDiseno(raiz));
      await lienzo(raiz).waitFor({state:"visible"});
      await abrirInspector(raiz);
    };
    const cerrarDisenoRaiz=()=>tapTab(usarDividida ? soloCodigo(raiz) : volverCodigo(raiz));
    await abrirDisenoRaiz(relAliasRaiz);
    assert.equal(await cambiarRaiz.isVisible(),false,"El mutador no debe cambiar un alias Android");
    await raiz.locator("#cambiar-raiz-copia").evaluate(f=>f.requestSubmit());
    assert.equal(await campo(raiz).inputValue(),xmlAlias.slice(1).replace(/\r\n/g,"\n"));
    await cerrarDisenoRaiz();
    await abrirDisenoRaiz(relRaiz);
    assert.equal(await selectorRaiz.inputValue(),"LinearLayout");
    assert.equal(await cambiarRaiz.isDisabled(),true);
    await tapTab(listaWidgets(raiz).getByRole("button",{name:"Componente 1 · FrameLayout",exact:true}));
    assert.equal(await cambiarRaiz.isVisible(),false,"El tipo solo se cambia en la raíz");
    await tapTab(listaWidgets(raiz).getByRole("button",{name:"Raíz · LinearLayout · @+id/raiz",exact:true}));
    await selectorRaiz.selectOption("FrameLayout"); await tapTab(cambiarRaiz);
    assert.equal(await seleccionado(raiz).getAttribute("aria-label"),"Raíz · FrameLayout · @+id/raiz");
    const xmlMarco=xmlRaiz.replace("<LinearLayout","<FrameLayout").replace("</LinearLayout>","</FrameLayout>")
      .replace(' android:orientation="horizontal"',"");
    assert.equal(await campo(raiz).inputValue(),xmlMarco.slice(1).replace(/\r\n/g,"\n"));
    assert.equal(await texto(a,ruta(idA)+"/"+relRaiz),xmlRaiz);
    await cerrarDisenoRaiz();
    await tapTab(raiz.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(raiz).inputValue(),xmlRaiz.slice(1).replace(/\r\n/g,"\n"));
    await tapTab(raiz.getByRole("button",{name:"Rehacer",exact:true}));
    await guardarVista(raiz);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relRaiz),[...Buffer.from(xmlMarco)]);
    assert.equal(await texto(a,ruta(idB)+"/"+relRaiz),xmlAlias);
    await abrirDisenoRaiz(relAutoRaiz);
    await selectorRaiz.selectOption("LinearLayout"); await tapTab(cambiarRaiz);
    assert.equal(await campo(raiz).inputValue(),xmlAuto.replace("FrameLayout","LinearLayout")
      .replace('/>',' android:orientation="vertical"/>'));
    assert.equal(await cambiarRaiz.isVisible(),false,"No convertir un autocierre si conservaría una orientación inerte");
    assert.equal(await texto(a,ruta(idA)+"/"+relAutoRaiz),xmlAuto);
    console.log("PASS: cambio de contenedor raiz preserva hijos, namespace, historial y bytes sin autoguardar");
    const relPicker="res/layout/referencias.xml", relValoresPicker="res/values/referencias.xml";
    const xmlPicker='\ufeff'+[
      '<LinearLayout xmlns:a="http://schemas.android.com/apk/res/android" a:layout_width="match_parent" a:layout_height="match_parent">',
      '    <TextView a:layout_width="40dp" a:layout_height="40dp" a:background="#ff0000" a:text="Original"/>',
      '</LinearLayout>',"",
    ].join("\r\n");
    const valoresPicker=(id,color)=>'<resources><string name="picker_texto_'+id+'">Proyecto '+id+'</string>'+
      '<color name="picker_color_'+id+'">'+color+'</color><dimen name="picker_ancho_'+id+'">80dp</dimen></resources>';
    await guardar(a,ruta(idA)+"/"+relPicker,xmlPicker);
    await guardar(a,ruta(idB)+"/"+relPicker,xmlPicker);
    await guardar(a,ruta(idA)+"/"+relValoresPicker,valoresPicker("a","#00ff00"));
    await guardar(a,ruta(idB)+"/"+relValoresPicker,valoresPicker("b","#0000ff"));
    const pickerA=await abrirEditor(idA), pickerB=await abrirEditor(idB);
    const elegirRecursos=async p=>{
      await elegir(p,relPicker);
      await tapTab(usarDividida ? dividir(p) : botonDiseno(p));
      await lienzo(p).waitFor({state:"visible"});
      await abrirInspector(p);
      await tapTab(listaWidgets(p).getByRole("button",{name:"Componente 1 · TextView",exact:true}));
    };
    const menuRecursos=p=>p.getByLabel("Recurso base del proyecto",{exact:true});
    const opcionesRecursos=p=>menuRecursos(p).locator('option').evaluateAll(xs=>xs.map(x=>x.value));
    await elegirRecursos(pickerA);
    for(const [prop,ref] of [["android:text","@string/picker_texto_a"],["android:background","@color/picker_color_a"],["android:layout_width","@dimen/picker_ancho_a"]]) {
      await ficha(pickerA).selectOption(prop);
      const opciones=await opcionesRecursos(pickerA);
      assert(opciones.includes(ref)&&!opciones.includes(ref.replace(/a$/,"b")));
      const antes=await campo(pickerA).inputValue();
      await menuRecursos(pickerA).selectOption(ref);
      assert.equal(await pickerA.locator("#ancho-layout-copia").inputValue(),ref);
      assert.equal(await campo(pickerA).inputValue(),antes,"Elegir no modifica el borrador");
      await tapTab(aplicar(pickerA));
    }
    assert.deepEqual(await lienzo(pickerA).evaluate(c=>[...c.getContext("2d").getImageData(55,30,1,1).data]),[0,255,0,255]);
    const xmlReferencias=xmlPicker.replace('a:text="Original"','a:text="@string/picker_texto_a"')
       .replace('a:background="#ff0000"','a:background="@color/picker_color_a"')
       .replace('a:layout_width="40dp"','a:layout_width="@dimen/picker_ancho_a"');
    assert.equal(await texto(a,ruta(idA)+"/"+relPicker),xmlPicker);
    await elegirRecursos(pickerB);
    await ficha(pickerB).selectOption("android:text");
    assert((await opcionesRecursos(pickerB)).includes("@string/picker_texto_b"));
    assert(!(await opcionesRecursos(pickerB)).includes("@string/picker_texto_a"));
    if (usarDividida) await tapTab(soloCodigo(pickerA));else await tapTab(volverCodigo(pickerA));
    await tapTab(pickerA.getByRole("button",{name:"Deshacer",exact:true}));
    assert(!(await campo(pickerA).inputValue()).includes("@dimen/picker_ancho_a"));
    await tapTab(pickerA.getByRole("button",{name:"Rehacer",exact:true}));
    await guardarVista(pickerA);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relPicker),[...Buffer.from(xmlReferencias)]);
    assert.equal(await texto(a,ruta(idB)+"/"+relPicker),xmlPicker);
    console.log("PASS: selector de recursos ofrece string color y dimension del UUID actual sin cambiar hasta Aplicar");
    const relPintado="res/layout/pintado.xml", relInvalido="res/layout/sin_render.xml";
    const roto='<LinearLayout><TextView></LinearLayout>';
    const pintadoRojo=xmlLayout("#ff0000"), pintadoVerde=xmlLayout("#00ff00");
    await guardar(a,ruta(idA)+"/"+relPintado,pintadoRojo);
    await guardar(a,ruta(idA)+"/"+relInvalido,roto);
    await guardar(a,ruta(idB)+"/"+relPintado,roto);
    const pintado=await abrirEditor(idA), escritor=await abrirEditor(idA), otroPintado=await abrirEditor(idB);
    const entrarPintado=async (p,rel)=>{
      await elegir(p,rel);
      await tapTab(usarDividida ? dividir(p) : botonDiseno(p));
    };
    const codigoPintado=p=>tapTab(usarDividida ? soloCodigo(p) : volverCodigo(p));
    const avisoAnterior=p=>p.getByText(/^Mostrando la última vista válida. Edición visual desactivada[.]/);
    const errorPintado=p=>p.locator("#estado-diseno-copia").filter({hasText:/No se pudo dibujar este layout/});
    await entrarPintado(pintado,relPintado);
    await lienzo(pintado).waitFor({state:"visible"});
    assert.deepEqual(await pixelDiseno(pintado),[255,0,0,255]);
    await abrirInspector(pintado);
    await elegir(escritor,relPintado);
    // En móvil, el XML llega desde otra pestaña mientras Diseño es modal.
    // En Split también comprobamos el borrador local sin guardar.
    if (usarDividida) await campo(pintado).fill(roto);
    else { await campo(escritor).fill(roto);await guardarVista(escritor); }
    await avisoAnterior(pintado).waitFor();
    assert.deepEqual(await pixelDiseno(pintado),[255,0,0,255]);
    assert.equal(await panelJerarquia(pintado).isVisible(),false);
    assert.equal(await aplicar(pintado).isVisible(),false);
    assert.equal(await lienzo(pintado).getAttribute("aria-describedby"),"estado-diseno-copia");
    await pintado.locator("#editar-ancho-copia").evaluate(f=>f.requestSubmit());
    assert.equal(await campo(pintado).inputValue(),roto);
    assert.equal(await texto(a,ruta(idA)+"/"+relPintado),usarDividida ? pintadoRojo : roto);
    await entrarPintado(otroPintado,relPintado);
    await errorPintado(otroPintado).waitFor();
    assert.equal(await lienzo(otroPintado).isVisible(),false);
    assert.equal(await avisoAnterior(otroPintado).count(),0);
    const sustituirXml=async xml=>{
      if (usarDividida) await campo(pintado).fill(xml);
      else { await campo(escritor).fill(xml);await guardarVista(escritor); }
    };
    await sustituirXml(pintadoVerde);
    await pintado.locator("#estado-diseno-copia").filter({hasText:/Vista aproximada/}).waitFor();
    assert.deepEqual(await pixelDiseno(pintado),[0,255,0,255]);
    assert.equal(await lienzo(pintado).getAttribute("aria-describedby"),null);
    await abrirInspector(pintado);
    assert.equal(await listaWidgets(pintado).getByRole("button").count(),2);
    await sustituirXml(roto);
    await avisoAnterior(pintado).waitFor();
    assert.deepEqual(await pixelDiseno(pintado),[0,255,0,255]);
    if (usarDividida) {
      // La selección de Código cambia de archivo sin salir de Split.
      await elegir(pintado,relInvalido);
    } else await elegirLayout(pintado).selectOption(relInvalido);
    await errorPintado(pintado).waitFor();
    assert.equal(await lienzo(pintado).isVisible(),false);
    assert.equal(await avisoAnterior(pintado).count(),0);
    await codigoPintado(pintado);
    await entrarPintado(pintado,relPintado);
    await errorPintado(pintado).waitFor();
    assert.equal(await lienzo(pintado).isVisible(),false);
    console.log("PASS: diseño conserva solo el ultimo render valido del layout y bloquea edicion con XML invalido");
    // 640 CSS px es el ancho efectivo de un viewport de 1280 al 200%.
    // Probamos reflujo por ancho efectivo, no simulamos la lupa del navegador.
    const relZoom="res/layout/pintado.xml";
    const zoom=await abrirEditor(idA);
    await elegir(zoom,relZoom);
    await campo(zoom).fill(pintadoVerde);
    const comprobarCajas=async (p,modo)=>{
      const cajas=await p.evaluate(modo=>{
        const caja=id=>document.getElementById(id).getBoundingClientRect().toJSON();
        const contenedor=modo==="dividida" ? "diseno-en-linea" : "diseno-copia";
        return {ancho:innerWidth, pagina:document.documentElement.scrollWidth,
          contenedor:caja(contenedor), editor:caja("texto"), lienzo:caja("lienzo-diseno-copia"),
          panel:caja("panel-inspector-copia")};
      },modo);
      assert(cajas.pagina<=cajas.ancho+1,"Sin desplazamiento horizontal de toda la página");
      assert(cajas.lienzo.width>0);
      assert(cajas.lienzo.left>=cajas.contenedor.left && cajas.lienzo.right<=cajas.contenedor.right);
      assert(cajas.panel.left>=cajas.contenedor.left && cajas.panel.right<=cajas.contenedor.right);
      const noSolapa=(a,b)=>a.right<=b.left+1 || b.right<=a.left+1 || a.bottom<=b.top+1 || b.bottom<=a.top+1;
      assert(noSolapa(cajas.lienzo,cajas.panel),"El inspector no tapa el layout");
      if (modo==="dividida") assert(noSolapa(cajas.editor,cajas.contenedor),"El código no se superpone a Diseño");
    };
    if (usarDividida) {
      await zoom.setViewportSize({width:900,height:720});
      await tapTab(dividir(zoom));
      await lienzo(zoom).waitFor({state:"visible"});
      await abrirInspector(zoom);
      await comprobarCajas(zoom,"dividida");
      await zoom.setViewportSize({width:640,height:480});
      await partido(zoom).waitFor({state:"hidden"});
      assert.equal(await dividir(zoom).isVisible(),false);
    } else await zoom.setViewportSize({width:320,height:568});
    await tapTab(botonDiseno(zoom));
    await lienzo(zoom).waitFor({state:"visible"});
    await abrirInspector(zoom);
    await comprobarCajas(zoom,"modal");
    assert.deepEqual(await pixelDiseno(zoom),[0,255,0,255]);
    await tapTab(volverCodigo(zoom));
    assert.equal(await campo(zoom).inputValue(),pintadoVerde);
    console.log("PASS: diseño ajusta ancho efectivo de zoom y movil sin solapes ni perder borrador");
    const relImagen="res/layout/prueba_drawable.xml", recursoImagen="res/drawable/ilustracion.png";
    const layoutImagen='<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"'+
      ' android:layout_width="match_parent" android:layout_height="match_parent" android:background="#ffffff">'+
      '<ImageView android:layout_width="40dp" android:layout_height="40dp"/></LinearLayout>';
    const verdeImagen=await png(40,40,"#00ff00"), azulImagen=await png(40,40,"#0000ff");
    for (const id of [idA,idB]) await guardar(a,ruta(id)+"/"+relImagen,layoutImagen);
    await acceso(a,ruta(idB)+"/"+recursoImagen,azulImagen);
    await acceso(a,ruta(idB)+"/res/drawable/exclusivo_b.png",azulImagen);
    await acceso(a,ruta(idA)+"/res/drawable-night/solo_noche.png",verdeImagen);
    await acceso(a,ruta(idA)+"/src/main/res/drawable/raiz_alterna.png",verdeImagen);
    const layoutAlt="src/main/"+relImagen;
    await guardar(a,ruta(idA)+"/"+layoutAlt,layoutImagen);
    await acceso(a,ruta(idA)+"/res/drawable/segmentada.9.png",verdeImagen);
    await acceso(a,ruta(idA)+"/res/drawable/ambiguo.png",verdeImagen);
    await guardar(a,ruta(idA)+"/res/drawable/ambiguo.xml","<shape/>");
    const imagenA=await abrirEditor(idA), imagenB=await abrirEditor(idB);
    const seleccionarImagen=async (p,layout=relImagen)=>{
      await entrarPintado(p,layout);
      await lienzo(p).waitFor({state:"visible"});
      await abrirInspector(p);
      await tapTab(listaWidgets(p).getByRole("button",{name:"Componente 1 · ImageView",exact:true}));
      await ficha(p).selectOption("android:src");
    };
    const pickerPng=(p,bytes)=>p.locator("#archivo-drawable-copia").setInputFiles({
      name:"imagen.png",mimeType:"image/png",buffer:Buffer.from(bytes),
    });
    const estadoPng=p=>p.locator("#estado-png-importado-copia");
    const imagenA2=await abrirEditor(idA);
    await elegir(imagenA2,relImagen);
    const borradorImagen=layoutImagen.replace('40dp','42dp');
    await campo(imagenA2).fill(borradorImagen);
    await campo(imagenA2).focus();
    await campo(imagenA2).evaluate(c=>c.setSelectionRange(10,20,"backward"));
    const opcionImportada=p=>selector(p).locator('option[value="'+recursoImagen+'"]');
    assert.equal(await opcionImportada(imagenA2).count(),0);
    await seleccionarImagen(imagenA);
    const antesPng=await opcionesRecursos(imagenA);
    assert(antesPng.includes("@drawable/ejemplo"));
    for (const nombre of ["exclusivo_b","solo_noche","raiz_alterna","segmentada","ambiguo","ilustracion"])
      assert(!antesPng.includes("@drawable/"+nombre));
    await imagenA.getByLabel("Nombre del recurso PNG").fill("ilustracion");
    await pickerPng(imagenA,[23,45,67]);
    await estadoPng(imagenA).filter({hasText:"no es un PNG válido"}).waitFor();
    assert.equal(await acceso(a,ruta(idA)+"/"+recursoImagen),null);
    await pickerPng(imagenA,verdeImagen);
    await estadoPng(imagenA).filter({hasText:"PNG guardado"}).waitFor();
    assert.equal(await campo(imagenA).inputValue(),layoutImagen);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+recursoImagen),verdeImagen);
    await opcionImportada(imagenA2).waitFor({state:"attached"});
    assert.equal(await selector(imagenA2).inputValue(),relImagen);
    assert.equal(await campo(imagenA2).inputValue(),borradorImagen);
    assert.deepEqual(await campo(imagenA2).evaluate(c=>[
      c===document.activeElement,c.selectionStart,c.selectionEnd,c.selectionDirection,
    ]),[true,10,20,"backward"]);
    assert.equal(await texto(a,ruta(idA)+"/"+relImagen),layoutImagen);
    await tapTab(imagenA2.getByRole("button",{name:"Abrir archivo rápido",exact:true}));
    await consultaArchivo(imagenA2).fill("res/drawable");
    const resultadoPrevio=imagenA2.getByRole("button",{name:"ilustracion.png res/drawable",exact:true});
    await resultadoPrevio.focus();
    await imagenA.getByLabel("Nombre del recurso PNG").fill("solo_a_nuevo");
    await pickerPng(imagenA,verdeImagen);
    const nuevoRemoto=imagenA2.getByRole("button",{name:"solo_a_nuevo.png res/drawable",exact:true});
    await nuevoRemoto.waitFor();
    assert.equal(await resultadoPrevio.evaluate(c=>c===document.activeElement),true);
    console.log("PASS: Abrir archivo rápido conserva el resultado enfocado al llegar un PNG nuevo");
    assert.equal(await selector(imagenB).locator('option[value="res/drawable/solo_a_nuevo.png"]').count(),0);
    await consultaArchivo(imagenA2).press("Escape");
    assert.equal(await campo(imagenA2).inputValue(),borradorImagen);
    await imagenA2.reload();
    await campo(imagenA2).waitFor({state:"visible"});
    const recuperarImagen=imagenA2.getByRole("button",{name:"Recuperar borrador: "+relImagen,exact:true});
    await recuperarImagen.waitFor({state:"visible"});
    assert.equal(await imagenA2.locator("#vista").evaluate(v=>v.inert),true);
    await tapTab(recuperarImagen);
    await imagenA2.waitForFunction(()=>!document.querySelector("#vista").inert);
    assert.equal(await campo(imagenA2).inputValue(),borradorImagen);
    assert.equal(await texto(a,ruta(idA)+"/"+relImagen),layoutImagen);
    await opcionImportada(imagenA2).waitFor({state:"attached"});
    assert.equal(await opcionImportada(imagenA2).count(),1);
    assert.equal(await selector(imagenA2).locator('option[value="res/drawable/solo_a_nuevo.png"]').count(),1);
    await imagenA2.close();
    console.log("PASS: inventario PNG compartido offline conserva foco y borrador, aísla UUID y persiste al recargar");
    await imagenA.getByLabel("Nombre del recurso PNG").fill("ilustracion");
    await pickerPng(imagenA,azulImagen);
    await estadoPng(imagenA).filter({hasText:"Ya existe un drawable"}).waitFor();
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+recursoImagen),verdeImagen);
    assert.equal(await campo(imagenA).inputValue(),layoutImagen);
    assert((await opcionesRecursos(imagenA)).includes("@drawable/ilustracion"));
    await menuRecursos(imagenA).selectOption("@drawable/ejemplo");
    assert.equal(await imagenA.getByRole("textbox",{name:"Imagen del componente"}).inputValue(),"@drawable/ejemplo");
    assert.equal(await campo(imagenA).inputValue(),layoutImagen);
    await menuRecursos(imagenA).selectOption("@drawable/ilustracion");
    assert.equal(await campo(imagenA).inputValue(),layoutImagen);
    await tapTab(imagenA.getByRole("button",{name:"Aplicar imagen",exact:true}));
    const layoutAplicado=await campo(imagenA).inputValue();
    assert.match(layoutAplicado,/android:src="@drawable\/ilustracion"/);
    assert.equal(layoutAplicado.replace(/ android:src="@drawable\/ilustracion"/,""),layoutImagen);
    const coincideImagen=async(p,verde)=>p.waitForFunction(verde=>{
      const c=document.querySelector("#lienzo-diseno-copia");
      if (!c.width) return false;
      const data=c.getContext("2d").getImageData(Math.round(20*c.width/360),Math.round(20*c.height/640),1,1).data;
      return data[0]===0 && data[1]===(verde?255:0) && data[2]===(verde?0:255) && data[3]===255;
    },verde);
    await coincideImagen(imagenA,true);
    await seleccionarImagen(imagenB);
    assert((await opcionesRecursos(imagenB)).includes("@drawable/exclusivo_b"));
    await menuRecursos(imagenB).selectOption("@drawable/ilustracion");
    assert.equal(await campo(imagenB).inputValue(),layoutImagen);
    await tapTab(imagenB.getByRole("button",{name:"Aplicar imagen",exact:true}));
    await coincideImagen(imagenB,false);
    await codigoPintado(imagenA);
    await guardarVista(imagenA);
    assert.deepEqual(await acceso(a,ruta(idA)+"/"+relImagen),[...Buffer.from(layoutAplicado)]);
    assert.equal(await texto(a,ruta(idB)+"/"+relImagen),layoutImagen);
    assert.deepEqual(await acceso(a,ruta(idB)+"/"+recursoImagen),azulImagen);
    const [zipImagen]=await Promise.all([imagenA.waitForEvent("download"),pulsarExportar(imagenA)]);
    // El proyecto de prueba contiene también un archivo de más de 8 MiB.
    // Leer en Node evita serializar todos sus bytes como arrays por CDP.
    const {normalizarEntradas,leerZip}=await import("./proyecto.js");
    const entradasImagen=normalizarEntradas(await leerZip(await readFile(await zipImagen.path())));
    const bytesImagen=rel=>[...entradasImagen.find(e=>e.ruta===rel).datos];
    assert.deepEqual(bytesImagen(recursoImagen),verdeImagen);
    assert.deepEqual(bytesImagen(relImagen),[...Buffer.from(layoutAplicado)]);
    // Un recurso nuevo aparece de inmediato en Abrir rápido, además de Diseño.
    await tapTab(imagenA.getByRole("button",{name:"Abrir archivo rápido",exact:true}));
    await consultaArchivo(imagenA).fill("ILUSTRACION.PNG");
    await tapTab(imagenA.getByRole("button",{name:"ilustracion.png res/drawable",exact:true}));
    await imagenA.getByRole("dialog",{name:"Vista previa de PNG"}).waitFor({state:"visible"});
    assert.equal(await selector(imagenA).inputValue(),relImagen);
    assert.equal(await selector(imagenA).locator('option[value="res/drawable/ilustracion.png"]').count(),1);
    console.log("PASS: inventario único ofrece el PNG nuevo en búsqueda y selector sin cambiar el archivo activo");
    const dialogoPngImportado=imagenA.getByRole("dialog",{name:"Vista previa de PNG"});
    await tapTab(dialogoPngImportado.getByRole("button",{name:"Volver al archivo",exact:true}));
    await seleccionarImagen(imagenA,layoutAlt);
    assert.deepEqual(await opcionesRecursos(imagenA),["","@drawable/raiz_alterna"]);
    assert.equal(await campo(imagenA).inputValue(),layoutImagen);
    console.log("PASS: selector PNG base respeta raíz y UUID; incluye la importación sin editar hasta Aplicar");
    console.log("PASS: Diseño importa PNG sin sobrescribir; XML explícito, píxeles por UUID y bytes exactos en el ZIP");
    const rutaEsquema="src/Pantalla.java";
    const fuenteEsquema="class Pantalla {\n  void mostrar() {}\n}\n";
    await guardar(a,ruta(idA)+"/"+rutaEsquema,"\uFEFF"+fuenteEsquema.replaceAll("\n","\r\n"));
    const navEsquema=await abrirEditor(idA);
    await elegir(navEsquema,rutaEsquema);
    const abrirEsquema=navEsquema.getByRole("button",{name:"Estructura",exact:true});
    const dlgEsquema=navEsquema.getByRole("dialog",{name:"Estructura del archivo",exact:true});
    await campo(navEsquema).fill(fuenteEsquema.replace("mostrar","mostrarBorrador"));
    await tapTab(abrirEsquema);
    await dlgEsquema.getByText(/Lectura aproximada/).waitFor();
    await tapTab(dlgEsquema.getByRole("button",{name:"mostrarBorrador · declaración · línea 2",exact:true}));
    assert.equal(await campo(navEsquema).evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),"mostrarBorrador");
    const vigenteEsquema=await campo(navEsquema).inputValue();
    await campo(navEsquema).evaluate((e,i)=>e.setSelectionRange(i,i),vigenteEsquema.indexOf("{"));
    await tapTab(abrirEsquema);
    await tapTab(dlgEsquema.getByRole("button",{name:"Ir al delimitador correspondiente · línea 3",exact:true}));
    assert.deepEqual(await campo(navEsquema).evaluate(e=>[e.selectionStart,e.selectionEnd]),
      [vigenteEsquema.lastIndexOf("}"),vigenteEsquema.lastIndexOf("}")+1]);
    assert.equal(await texto(a,ruta(idA)+"/"+rutaEsquema),"\uFEFF"+fuenteEsquema.replaceAll("\n","\r\n"));
    await elegir(navEsquema,layoutRel);
    await tapTab(abrirEsquema);
    await tapTab(dlgEsquema.getByRole("button",{name:/^LinearLayout · elemento · línea /}));
    assert.equal(await campo(navEsquema).evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),"LinearLayout");
    await elegir(navEsquema,rel);
    assert.equal(await abrirEsquema.isDisabled(),true);
    await navEsquema.close();
    console.log("PASS: estructura Java/XML offline navega el borrador y empareja llaves sin editar ni guardar");
    const rutaPliegue="src/Plegable.java";
    const fuentePliegue="class A {\n  void f() {\n    String secreto = \"conserva 😀\";\n    int x=1;\n  }\n  void g() {\n    int y=2;\n  }\n}\n";
    const exactoPliegue=v=>"\uFEFF"+v.replaceAll("\n","\r\n");
    await guardar(a,ruta(idA)+"/"+rutaPliegue,exactoPliegue(fuentePliegue));
    const editarPliegue=await abrirEditor(idA);
    await elegir(editarPliegue,rutaPliegue);
    const canonicoPliegue=campo(editarPliegue);
    const campoPlegado=editarPliegue.locator("#texto-plegado-copia");
    const botonPlegar=editarPliegue.getByRole("button",{name:"Plegar bloque",exact:true});
    const botonExpandir=editarPliegue.getByRole("button",{name:"Expandir bloque",exact:true});
    const botonExpandirTodo=editarPliegue.getByRole("button",{name:"Expandir todo",exact:true});
    const selectEn=async (el,q)=>el.evaluate((e,q)=>{
      const i=e.value.indexOf(q);if(i<0)throw new Error(q);e.focus();e.setSelectionRange(i,i);
      e.dispatchEvent(new Event("select"));
    },q);
    await selectEn(canonicoPliegue,"int x");
    await tapTab(botonPlegar);
    await campoPlegado.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.isVisible(),false);
    assert.match(await campoPlegado.inputValue(),/⋯ 2 líneas plegadas ⋯/u);
    assert.equal((await campoPlegado.inputValue()).includes("conserva 😀"),false);
    assert.equal(await canonicoPliegue.inputValue(),fuentePliegue);
    assert.equal(await editarPliegue.locator("#guardar").isDisabled(),true);
    await tapTab(botonExpandirTodo);
    assert.equal(await canonicoPliegue.evaluate(e=>e.selectionStart),fuentePliegue.indexOf("int x"));
    await tapTab(botonPlegar);
    await selectEn(campoPlegado,"int y");
    // Edición nativa fuera del bloque, sin retirar el pliegue.
    await campoPlegado.press("X");
    await editarPliegue.waitForFunction(()=>document.querySelector("#texto").value.includes("Xint y"));
    assert.match(await campoPlegado.inputValue(),/⋯ 2 líneas plegadas ⋯/u);
    assert.equal(await canonicoPliegue.inputValue(),fuentePliegue.replace("int y","Xint y"));
    // Composición IME simulada: nada entra al borrador hasta confirmar.
    await selectEn(campoPlegado,"Xint y");
    const antesIme=await canonicoPliegue.inputValue();
    await campoPlegado.evaluate(e=>{
      const p=e.selectionStart;
      e.dispatchEvent(new CompositionEvent("compositionstart",{data:""}));
      e.setRangeText("漢",p,p,"end");
      e.dispatchEvent(new InputEvent("input",{inputType:"insertCompositionText",data:"漢",isComposing:true,bubbles:true}));
    });
    assert.equal(await canonicoPliegue.inputValue(),antesIme);
    await campoPlegado.evaluate(e=>e.dispatchEvent(new CompositionEvent("compositionend",{data:"漢"})));
    await editarPliegue.waitForFunction(()=>document.querySelector("#texto").value.includes("漢Xint y"));
    const editadaPliegue=fuentePliegue.replace("int y","漢Xint y");
    assert.equal(await canonicoPliegue.inputValue(),editadaPliegue);
    await campoPlegado.press("Control+z");
    await canonicoPliegue.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.inputValue(),antesIme);
    await tapTab(editarPliegue.getByRole("button",{name:"Rehacer",exact:true}));
    assert.equal(await canonicoPliegue.inputValue(),editadaPliegue);
    await selectEn(canonicoPliegue,"int x");await tapTab(botonPlegar);
    await guardarVista(editarPliegue);
    assert.equal(await texto(a,ruta(idA)+"/"+rutaPliegue),exactoPliegue(editadaPliegue));
    await campoPlegado.waitFor({state:"visible"});
    const [zipPlegado]=await Promise.all([editarPliegue.waitForEvent("download"),pulsarExportar(editarPliegue)]);
    const entradasPlegado=normalizarEntradas(await leerZip(await readFile(await zipPlegado.path())));
    assert.deepEqual([...entradasPlegado.find(e=>e.ruta===rutaPliegue).datos],[...Buffer.from(exactoPliegue(editadaPliegue))]);
    // La marca no es texto editable. Intentar escribir en ella expande
    // de forma explícita y no toca campos visibles u ocultos.
    await selectEn(campoPlegado,"2 líneas plegadas");
    await campoPlegado.press("Z");
    await canonicoPliegue.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.inputValue(),editadaPliegue);
    assert.equal(await editarPliegue.locator("#guardar").isDisabled(),true);
    await selectEn(canonicoPliegue,"int x");await tapTab(botonPlegar);
    await elegir(editarPliegue,rel);await campoPlegado.waitFor({state:"hidden"});
    await elegir(editarPliegue,rutaPliegue);await campoPlegado.waitFor({state:"visible"});
    await selectEn(campoPlegado,"líneas plegadas"); await tapTab(botonExpandir);
    await canonicoPliegue.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.inputValue(),editadaPliegue);
    // Una modificación por otra ventana invalida la proyección antes de editar.
    await selectEn(canonicoPliegue,"int x");await tapTab(botonPlegar);
    const escritorPliegue=await abrirEditor(idA);await elegir(escritorPliegue,rutaPliegue);
    const remotaPliegue=editadaPliegue.replace("int x=1","int x=9");
    await campo(escritorPliegue).fill(remotaPliegue);await guardarVista(escritorPliegue);
    await canonicoPliegue.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.inputValue(),remotaPliegue);
    assert.equal(await texto(a,ruta(idA)+"/"+rutaPliegue),exactoPliegue(remotaPliegue));
    await selectEn(canonicoPliegue,"int x");await tapTab(botonPlegar);
    await campoPlegado.press("Control+g");
    const dlgLineaPlegada=editarPliegue.getByRole("dialog",{name:"Ir a línea"});
    await dlgLineaPlegada.locator("#numero-linea-copia").fill("4");
    await dlgLineaPlegada.locator("form").evaluate(f=>f.requestSubmit());
    await canonicoPliegue.waitFor({state:"visible"});
    assert.equal(await canonicoPliegue.evaluate(e=>e.selectionStart),remotaPliegue.split("\n").slice(0,3).join("\n").length+1);
    await selectEn(canonicoPliegue,"int x");await tapTab(botonPlegar);
    await selectEn(campoPlegado,"漢Xint y");
    // Simula un teclado que entrega input sin beforeinput: usa la última
    // selección verificada, sin copiar el marcador a la fuente.
    await campoPlegado.evaluate(e=>{
      const i=e.selectionStart;
      e.setRangeText("!",i,i,"end");
      e.dispatchEvent(new InputEvent("input",{inputType:"insertText",data:"!",bubbles:true}));
    });
    assert.equal(await canonicoPliegue.inputValue(),remotaPliegue.replace("漢Xint y","!漢Xint y"));
    await campoPlegado.waitFor({state:"visible"});
    await tapTab(botonExpandirTodo);
    assert.equal(await canonicoPliegue.inputValue(),remotaPliegue.replace("漢Xint y","!漢Xint y"));
    await escritorPliegue.close();await editarPliegue.close();
    console.log("PASS: plegado conserva Ctrl+G y entrada sin beforeinput");
    console.log("PASS: plegado de código real edita solo fuente visible, IME confirmado, BOM/CRLF, pestañas y revisión remota");
    const rutaDiag="src/Diagnostico.java",rutaDiagXml="res/layout/diagnostico.xml";
    const javaDiag='class A {\n String s="😀"; int[] x = ];\n}';
    const xmlDiag='<LinearLayout>\n\t<TextView android:text="😀" android:texColor="#fff" />\n</Otro>';
    await guardar(a,ruta(idA)+"/"+rutaDiag,exactoPliegue(javaDiag));
    await guardar(a,ruta(idA)+"/"+rutaDiagXml,exactoPliegue(xmlDiag));
    const vistaDiag=await abrirEditor(idA);
    await elegir(vistaDiag,rutaDiag);
    const panelDiag=vistaDiag.locator("#diagnostico-copia");
    const filasDiag=()=>panelDiag.locator("li button");
    await panelDiag.waitFor({state:"visible"});
    await tapTab(panelDiag.locator("summary"));
    const javaAviso=panelDiag.getByRole("button",{name:/distinto/});
    await javaAviso.waitFor();
    assert.match(await panelDiag.locator("#estado-diagnostico-copia").textContent(),/no comprueba tipos/);
    await tapTab(javaAviso);
    assert.deepEqual(await campo(vistaDiag).evaluate(e=>[e.selectionStart,e.selectionEnd]),[javaDiag.lastIndexOf("]"),javaDiag.lastIndexOf("]")+1]);
    const javaValido=javaDiag.replace("= ]","= null");
    await campo(vistaDiag).fill(javaValido);
    await panelDiag.getByText("Diagnóstico local · 0 avisos",{exact:true}).waitFor();
    assert.equal(await filasDiag().count(),0);
    assert.equal(await texto(a,ruta(idA)+"/"+rutaDiag),exactoPliegue(javaDiag));
    // Una revisión que aún no terminó no puede aparecer en otro documento.
    await campo(vistaDiag).fill(javaDiag);
    await elegir(vistaDiag,rutaDiagXml);
    const xmlAviso=panelDiag.getByRole("button",{name:/parece una errata/});
    await xmlAviso.waitFor();
    assert.equal(await javaAviso.count(),0);
    await tapTab(xmlAviso);
    assert.equal(await campo(vistaDiag).evaluate(e=>e.selectionStart),xmlDiag.indexOf("android:texColor"));
    assert.match(await panelDiag.locator("#estado-diagnostico-copia").textContent(),/no equivale a un parser XML completo/);
    await elegir(vistaDiag,rel);await panelDiag.waitFor({state:"hidden"});
    assert.equal(await filasDiag().count(),0);
    await vistaDiag.close();
    console.log("PASS: diagnóstico vivo Java/XML offline navega UTF16 y elimina avisos obsoletos sin guardar");
    const rutaFormato="res/xml/formato.xml";
    const fuenteFormato="<r   x = '😀' >\n  <!-- conserva  comentario -->\n  texto  <a v = \"  literal  \"  /> después\n</r  >\n";
    const esperadoFormato="<r x='😀'>\n  <!-- conserva  comentario -->\n  texto  <a v=\"  literal  \" /> después\n</r>\n";
    await guardar(a,ruta(idA)+"/"+rutaFormato,exactoPliegue(fuenteFormato));
    const vistaFmt=await abrirEditor(idA);await elegir(vistaFmt,rutaFormato);
    const dlgFmt=vistaFmt.getByRole("dialog",{name:"Previsualizar formato XML",exact:true});
    const lanzarFmt=vistaFmt.getByRole("button",{name:"Formato XML",exact:true});
    const aplicarFmt=dlgFmt.getByRole("button",{name:"Aplicar formato al borrador",exact:true});
    await campo(vistaFmt).evaluate(e=>{const i=e.value.indexOf("😀");e.focus();e.setSelectionRange(i,i+2);});
    await tapTab(lanzarFmt);
    assert.equal(await dlgFmt.locator("#antes-formato-copia").textContent(),exactoPliegue(fuenteFormato));
    assert.equal(await dlgFmt.locator("#despues-formato-copia").textContent(),exactoPliegue(esperadoFormato));
    await tapTab(aplicarFmt);await dlgFmt.waitFor({state:"hidden"});
    assert.equal(await campo(vistaFmt).inputValue(),esperadoFormato);
    assert.equal(await campo(vistaFmt).evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),"😀");
    assert.equal(await texto(a,ruta(idA)+"/"+rutaFormato),exactoPliegue(fuenteFormato));
    await tapTab(vistaFmt.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(vistaFmt).inputValue(),fuenteFormato);
    await tapTab(lanzarFmt);
    const remotoFmt=await abrirEditor(idA);await elegir(remotoFmt,rutaFormato);
    const nuevaFmt=fuenteFormato.replace("después","remoto");
    await campo(remotoFmt).fill(nuevaFmt);await guardarVista(remotoFmt);
    await dlgFmt.getByText(/La fuente cambió/).waitFor();
    assert.equal(await aplicarFmt.isDisabled(),true);
    await tapTab(dlgFmt.getByRole("button",{name:"Cerrar",exact:true}));
    assert.equal(await campo(vistaFmt).inputValue(),nuevaFmt);
    await campo(vistaFmt).fill("<r    x='1'><a></r>");
    await tapTab(lanzarFmt);
    assert.equal(await aplicarFmt.isDisabled(),true);
    await tapTab(dlgFmt.getByRole("button",{name:"Cerrar",exact:true}));
    assert.equal(await campo(vistaFmt).inputValue(),"<r    x='1'><a></r>");
    await remotoFmt.close();await vistaFmt.close();
    console.log("PASS: formato XML con diff, UTF16, BOM/CRLF, undo y rechazo de revisión o sintaxis");
    const rutaFormatoJava="src/Formato.java";
    const fuenteJavaFmt='class A {\nString  s="x   😀  ";\n  // comment   \n int  y=2;  \n}\n';
    const esperadoJavaFmt='class A {\n    String s="x   😀  ";\n    // comment   \n    int y=2;\n}\n';
    await guardar(a,ruta(idA)+"/"+rutaFormatoJava,exactoPliegue(fuenteJavaFmt));
    const vistaJavaFmt=await abrirEditor(idA);await elegir(vistaJavaFmt,rutaFormatoJava);
    const dlgJavaFmt=vistaJavaFmt.getByRole("dialog",{name:"Previsualizar formato Java",exact:true});
    const lanzarJavaFmt=vistaJavaFmt.getByRole("button",{name:"Formato Java",exact:true});
    await campo(vistaJavaFmt).evaluate(e=>{const i=e.value.indexOf("😀");e.focus();e.setSelectionRange(i,i+2);});
    await tapTab(lanzarJavaFmt);
    assert.equal(await dlgJavaFmt.locator("#antes-formato-copia").textContent(),exactoPliegue(fuenteJavaFmt));
    assert.equal(await dlgJavaFmt.locator("#despues-formato-copia").textContent(),exactoPliegue(esperadoJavaFmt));
    await tapTab(dlgJavaFmt.getByRole("button",{name:"Aplicar formato al borrador",exact:true}));
    await dlgJavaFmt.waitFor({state:"hidden"});
    assert.equal(await campo(vistaJavaFmt).inputValue(),esperadoJavaFmt);
    assert.equal(await campo(vistaJavaFmt).evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),"😀");
    assert.equal(await texto(a,ruta(idA)+"/"+rutaFormatoJava),exactoPliegue(fuenteJavaFmt));
    await tapTab(vistaJavaFmt.getByRole("button",{name:"Deshacer",exact:true}));
    assert.equal(await campo(vistaJavaFmt).inputValue(),fuenteJavaFmt);
    await campo(vistaJavaFmt).fill('class A { String s = """\nabc\n"""; }');
    await tapTab(lanzarJavaFmt);
    assert.equal(await dlgJavaFmt.getByRole("button",{name:"Aplicar formato al borrador",exact:true}).isDisabled(),true);
    await tapTab(dlgJavaFmt.getByRole("button",{name:"Cerrar",exact:true}));
    assert.equal(await campo(vistaJavaFmt).inputValue(),'class A { String s = """\nabc\n"""; }');
    await vistaJavaFmt.close();
    console.log("PASS: formato léxico Java preserva literales, comentarios, UTF16 y BOM/CRLF; undo y rechazo seguro");
    await contexto.setOffline(false);
    assert.equal(await texto(a,ruta(idB)+"/"+rel),"borrador en papelera\n");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: binarios y finales mixtos protegidos, ruta inválida rechazada y guardado disponible sin conexión");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
