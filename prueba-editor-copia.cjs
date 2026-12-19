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
    const contexto = await navegador.newContext();
    const url = "http://127.0.0.1:"+servidor.address().port+prefijo;
    await contexto.route("**/*",r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    const abrir = async()=>{
      const p=await contexto.newPage();
      await p.goto(url);
      await p.waitForFunction(()=>navigator.serviceWorker.controller && !!window.estadoPestana);
      return p;
    };
    const a=await abrir();
    await a.getByText("Las copias que abras para editar aparecerán aquí.",{exact:true}).waitFor();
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
    const xml='<manifest package="com.ejemplo.app"><application/></manifest>';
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
    assert.equal(await selector(vista).isDisabled(),true);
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
    await a.evaluate(async()=>{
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
              const id=pendientes[estado], registro={...r.result[0],origen:crypto.randomUUID(),estado,
                identidad:{...r.result[0].identidad,id,root:"/proyectos/"+id,nombre:"No ofrecer"}};
              s.add(registro);
            }
          };
          t.oncomplete=ok;t.onabort=()=>no(t.error);
        });
      }finally {db.close();}
    });
    await contexto.setOffline(true);
    await a.reload();
    await a.bringToFront();
    // El shell conserva la apertura automática del proyecto legacy al recargar.
    // Volver a Inicio debe ofrecer las dos copias sin activar ninguna.
    await a.waitForFunction(()=>document.body.dataset.vista==="pestana");
    await a.locator('button[data-vista="crear"]:visible').first().click();
    const inicio=a.locator("#proyectos-editables-inicio");
    await inicio.getByRole("link",{name:"Copia 0 (edición)",exact:true}).waitFor();
    assert.equal(await inicio.getByRole("link").count(),2);
    const retomar=async(nombre,id)=>{
      await a.bringToFront();
      const enlace=inicio.getByRole("link",{name:nombre,exact:true});
      assert.equal(await enlace.getAttribute("href"),"./editor-copia.html#"+id);
      const [p]=await Promise.all([a.waitForEvent("popup"),enlace.click()]);
      await elegir(p,rel);
      assert.equal(new URL(p.url()).hash,"#"+id);
      return p;
    };
    const reabiertaA=await retomar("Copia 0 (edición)",idA), reabiertaB=await retomar("Copia 1 (edición)",idB);
    assert.equal(await campo(reabiertaA).inputValue(),"cambio de la primera pestaña\nsegunda\n");
    assert.equal(await campo(reabiertaB).inputValue(),"otra copia\n");
    await reabiertaA.close();await reabiertaB.close();
    console.log("PASS: Inicio offline abre dos proyectos editables por UUID y omite instantáneas, pendientes y raíces ausentes");
    await otra.reload();
    await elegir(otra,rel);
    assert.equal(await campo(otra).inputValue(),"otra copia\n");
    await campo(otra).fill("guardado sin conexión\n");
    await guardarVista(otra);
    await contexto.setOffline(false);
    assert.equal(await texto(a,ruta(idB)+"/"+rel),"guardado sin conexión\n");
    assert.equal(await texto(a,"proyecto/"+rel),"original intacto");
    console.log("PASS: binarios y finales mixtos protegidos, ruta inválida rechazada y guardado disponible sin conexión");
  } finally {
    await navegador?.close();
    await new Promise(r=>servidor.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
