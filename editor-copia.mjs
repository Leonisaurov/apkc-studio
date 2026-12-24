import { montarAjustesSdkCopia } from "./panel-ajustes-sdk-copia.mjs";
import { montarComandosCopia } from "./panel-comandos-copia.mjs";
import { adquirirPresenciaEditor } from "./presencia-editor-renombre.mjs";
import { montarFormatoCopia,posicionFormateada } from "./panel-formato-copia.mjs";
import { montarCompletadoCopia } from "./panel-completado-copia.mjs";
import { CATALOGO_SDK } from "./catalogo-sdk.mjs";
import { capturarSdkCompletado } from "./captura-sdk-completado.mjs";
import { recursosDeRutas } from "./autocompletado-datos.js";
import { montarFallosBuildCopia } from "./panel-diagnostico-build-copia.mjs";
import { montarDiagnosticoCopia } from "./panel-diagnostico-copia.mjs";
import { montarPlegadoCopia } from "./panel-plegado-copia.mjs";
import { montarDeclaracionRecurso } from "./panel-declaracion-recurso-copia.mjs";
import { esFuenteDeclaracionXml,referenciaXmlEn,rutasDeclaracionXml,buscarDeclaracionesXml } from "./declaracion-recurso-copia.mjs";
import { esFuenteDeclaracionJava,capturarDeclaracionJava,mismaCapturaDeclaracionJava } from "./declaracion-java-copia.mjs";
import { montarEsquemaCopia } from "./panel-esquema-copia.mjs";
import { previsualizarReemplazoGuardado, verificarPrevisualizacionReemplazo } from "./reemplazo-lote-copia.mjs";
import { rutasParaRenombreXml,previsualizarRenombreXml,verificarRenombreXml } from "./renombre-recurso-copia.mjs";
import { crearIndiceTextoCopia } from "./indice-texto-copia.mjs";
import { buscarTextoGuardado, coincidenciaSigueVisible } from "./busqueda-texto-copia.mjs";
import { borrarElemento, cambiarTipoRaiz, escribirPropiedad, insertarElemento, leerPropiedades, reordenarHijo } from "./android-diseno/layout-editor.mjs";
import { crearLectorValoresDiseno, referenciasPngBase } from "./recursos-diseno-copia.mjs";
import { esLayoutEditable, limpiarLienzoDiseno, mostrarLayoutCopia, montarInspectorCopia } from "./diseno-copia.mjs";
import { montarRutaArchivo } from "./ruta-archivo-copia.mjs";
import { crearVisorPng, esPng } from "./visor-png-copia.mjs";
import { crearInventarioCopia, vigilarInventarioCopia } from "./inventario-copia.mjs";
import { montarBuscadorArchivos } from "./buscador-archivos-copia.mjs";
import { montarArbolArchivos } from "./arbol-archivos-copia.mjs";
import { prepararFuenteNueva, esFuenteNuevaCopia } from "./creacion-archivo-copia.mjs";
import { formatoTexto, ArchivoNoTextualError } from "./editor-copia-opfs.mjs";
import { abrirProveedorEditorCopia } from "./proveedor-editor-copia.mjs";
import { crearDivisionEditorCopia } from "./division-editor-copia.mjs";
import { crearSesionVistaEditor, posicionCampoEditor, restaurarCampoEditor } from "./sesion-vista-editor.mjs";
import { abrirBorradoresUuid } from "./borradores-uuid.mjs";
import { montarPanelBorradoresUuid } from "./panel-borradores-uuid.mjs";

const el = id => document.getElementById(id);
const selector=el("archivos"), texto=el("texto"), estado=el("estado"), guardar=el("guardar"), descartar=el("descartar");
const irLinea=el("ir-linea-copia"), dialogoLinea=el("dialogo-linea-copia");
const numeroLinea=el("numero-linea-copia"), estadoLinea=el("estado-linea-copia");
let origenLinea=null, rutaLinea=null;
const textoVisible=()=>!!ruta && !restaurando && !trabajando && !componiendo && !texto.hidden;
function abrirIrLinea(origen) {
  if (!textoVisible() || document.querySelector("dialog[open]")) return;
  origenLinea=origen;
  rutaLinea=ruta;
  numeroLinea.value="";
  const total=texto.value.split("\n").length;
  estadoLinea.textContent="Líneas disponibles: 1 a "+total+".";
  dialogoLinea.showModal();
}
el("cancelar-linea-copia").addEventListener("click",()=>dialogoLinea.close());
dialogoLinea.addEventListener("close",()=>{
  const origen=origenLinea;
  origenLinea=null;
  rutaLinea=null;
  if (origen?.isConnected && !origen.disabled) origen.focus({preventScroll:true});
});
irLinea.addEventListener("click",()=>abrirIrLinea(irLinea));
el("form-linea-copia").addEventListener("submit",e=>{
  e.preventDefault();
  if (!textoVisible() || ruta!==rutaLinea) {dialogoLinea.close();return;}
  const valor=numeroLinea.value.trim(), n=/^[0-9]+$/.test(valor) ? Number(valor) : NaN;
  const contenido=texto.value, lineas=contenido.split("\n");
  if (!Number.isSafeInteger(n) || n<1 || n>lineas.length) {
    estadoLinea.textContent="Escribe una línea entre 1 y "+lineas.length+".";
    return;
  }
  let inicio=0;
  for (let i=1;i<n;i++) inicio+=lineas[i-1].length+1;
  origenLinea=texto;
  dialogoLinea.close();
  llevarEditorA(inicio);
});
function llevarEditorA(inicio,fin=inicio) {
  plegado.expandirTodo();
  plegado.enfocar();
  texto.setSelectionRange(inicio,fin);
  const css=getComputedStyle(texto);
  // Mide las líneas visuales con el mismo ancho y tipografía que el textarea.
  // Usa nodos de texto, nunca HTML procedente del archivo.
  const espejo=document.createElement("div");
  espejo.setAttribute("aria-hidden","true");
  espejo.className="medir-linea-copia";
  espejo.style.inlineSize=Math.max(1,texto.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))+"px";
  espejo.style.font=css.font;
  espejo.style.letterSpacing=css.letterSpacing;
  espejo.style.tabSize=css.tabSize;
  espejo.textContent=texto.value.slice(0,inicio)+"\u200b";
  texto.after(espejo);
  const arriba=espejo.getBoundingClientRect().height-parseFloat(css.lineHeight);
  espejo.remove();
  texto.scrollTop=Math.max(0,arriba-texto.clientHeight/3);
  texto.scrollLeft=0;
  botonReemplazo.disabled=!seleccionReemplazable();
  persistirVista();
}
const esquema=montarEsquemaCopia({
  boton:el("esquema-copia"),dialogo:el("dialogo-esquema-copia"),
  lista:el("simbolos-esquema-copia"),estado:el("estado-esquema-copia"),
  cerrar:el("cerrar-esquema-copia"),pareja:el("pareja-esquema-copia"),
  obtener:()=>textoVisible() && /\.(?:java|xml)$/i.test(ruta)
    ? {ruta,texto:texto.value,cursor:texto.selectionStart} : null,
  ir:llevarEditorA,
});
// Read-only local declaration navigation for XML and bounded Java syntax.
// Re-read the exact saved UUID snapshot before jumping; not a semantic resolver.
function origenDeclaracion(){
  if(!textoVisible()||!archivosCopia||esProveedorFixture()||!formato?.editable||
     plegado.componiendo||bloqueadaRecuperacion()||documentosPendientes().length)return null;
  const doc=actual(),rel=opcionesArchivo.get(ruta)?.rel;
  if(!doc||(!esFuenteDeclaracionXml(rel)&&!esFuenteDeclaracionJava(rel)))return null;
  return {raiz:archivosCopia.contexto.rutas.raiz,rel,ruta,texto:doc.texto,revision:doc.revision,
    inicio:formato.textoExacto(texto.value.slice(0,texto.selectionStart)).length,
    fin:formato.textoExacto(texto.value.slice(0,texto.selectionEnd)).length};
}
function vigenteOrigenDeclaracion(o){
  const a=origenDeclaracion();
  return !!a&&["raiz","rel","ruta","texto","revision"].every(k=>a[k]===o[k]);
}
async function capturaDeclaracion(o,signal){
  if(!vigenteOrigenDeclaracion(o))throw Error("El documento original cambió. Repite la búsqueda.");
  if(esFuenteDeclaracionJava(o.rel))
    return archivosCopia.conLecturaBusqueda((lista,leer)=>capturarDeclaracionJava({
      origen:o,lista,leer:(rel,s)=>leer(archivosCopia.ruta(rel),s),signal,vigente:vigenteOrigenDeclaracion,
    }),signal);
  const ref=referenciaXmlEn(o);
  if(!ref)throw Error("Sitúa el cursor en una referencia XML literal local (@string, @color, @dimen, @array o @plurals).");
  return archivosCopia.conLecturaBusqueda(async(lista,leer)=>{
    const documentosGuardados=[],decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    const rutas=rutasDeclaracionXml(lista,ref);
    if(!lista.includes(o.rel))throw Error("El documento original ya no existe.");
    let total=0,fuente=null;
    for(const rel of new Set([o.rel,...rutas])){
      const leido=await leer(archivosCopia.ruta(rel),signal);
      if(!leido?.bytes||(total+=leido.bytes.byteLength)>4*1024*1024)throw Error("Inventario XML ilegible o supera 4 MiB.");
      const contenido=decoder.decode(leido.bytes);
      if(rel===o.rel)fuente=contenido;
      if(rutas.includes(rel))documentosGuardados.push({rel,texto:contenido});
    }
    signal.throwIfAborted();
    if(fuente!==o.texto||!vigenteOrigenDeclaracion(o))throw Error("El documento original cambió. Repite la búsqueda.");
    return {ref,documentosGuardados,coincidencias:buscarDeclaracionesXml({raiz:o.raiz,ref,documentos:documentosGuardados})};
  },signal);
}
const declaracion=montarDeclaracionRecurso({
  boton:el("declaracion-recurso-copia"),dialogo:el("dialogo-declaracion-copia"),
  lista:el("declaraciones-copia"),estado:el("estado-declaracion-copia"),cerrar:el("cerrar-declaracion-copia"),
  obtener:origenDeclaracion,capturar:capturaDeclaracion,
  navegar:async(o,plan,d,signal,vigente)=>{
    const nueva=await capturaDeclaracion(o,signal);
    const coincide=esFuenteDeclaracionJava(o.rel)?mismaCapturaDeclaracionJava(plan,nueva):
      JSON.stringify(nueva.documentosGuardados)===JSON.stringify(plan.documentosGuardados);
    if(!vigente()||!coincide)
      throw Error("Las declaraciones cambiaron. Cierra y repite la búsqueda.");
    const destino=archivosCopia.ruta(d.rel);
    if(!opcionesArchivo.has(destino)||!vigenteOrigenDeclaracion(o))throw Error("El destino ya no está disponible.");
    if(destino!==ruta&&!await abrir(destino))throw Error("No se pudo abrir la declaración.");
    if(!vigente()||ruta!==destino||sucio()||conflicto()||actual()?.texto!==d.texto||archivosCopia.contexto.rutas.raiz!==o.raiz)
      throw Error("El destino cambió. No se seleccionó una posición obsoleta.");
    return ()=>llevarEditorA(formatoTexto(d.texto.slice(0,d.inicio)).visible.length,
      formatoTexto(d.texto.slice(0,d.fin)).visible.length);
  },
});
let aplicarHistorialPlegado=null;
const plegado=montarPlegadoCopia({
  original:texto,visor:el("texto-plegado-copia"),plegar:el("plegar-copia"),
  expandir:el("expandir-copia"),expandirTodo:el("expandir-todo-copia"),estado:el("estado-plegado-copia"),
  obtener:()=>ruta && !texto.hidden ? {ruta,fuente:texto.value,revision:actual()?.revision,
    editable:!!formato?.editable&&!conflicto(),ocupado:restaurando||trabajando} : null,
  aplicar:(nuevo,posicion,antes)=>{
    const previa=posicionExactaCon(formato,texto.value,antes);
    texto.value=nuevo;restaurarCampoEditor(texto,posicion);
    mensaje="";
    documentos.cambiarTexto(ruta,formato.textoExacto(nuevo),{
      ...posicionExactaCon(formato,nuevo,posicion),antes:previa,
    });
    estadoUI();
  },
  historial:accion=>aplicarHistorialPlegado?.(accion),irLinea:abrirIrLinea,
  composicion:valor=>{componiendo=valor;estadoUI();},recordar:programarVista,
});
const diagnosticoCopia=montarDiagnosticoCopia({
  panel:el("diagnostico-copia"),resumen:el("resumen-diagnostico-copia"),
  estado:el("estado-diagnostico-copia"),lista:el("avisos-diagnostico-copia"),
  obtener:()=>{
    if(!ruta || texto.hidden || restaurando || trabajando || componiendo)return null;
    const doc=actual();
    return doc ? {proyectoId:id,ruta,texto:doc.texto,revision:doc.revision,contexto:revisionInventario} : null;
  },
  ir:llevarEditorA,
});
const fallosBuild=montarFallosBuildCopia({
  panel:el("fallos-build-copia"),lista:el("lista-fallos-build-copia"),nota:el("nota-fallos-build-copia"),
  navegar:async(aviso,informe,vigente)=>{
    if(trabajando || !vigente() || informe.proyecto!==archivosCopia?.contexto.rutas.raiz)
      return "El intento ya no está disponible.";
    const r=archivosCopia.ruta(aviso.ruta),entrada=opcionesArchivo.get(r);
    if(!entrada || documentos.estado(r)?.sucio || documentos.estadoAutoguardado(r)?.estado==="conflicto")
      return "Hay un archivo no disponible o con borrador. Compila de nuevo cuando esté guardado.";
    const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    const lectura=await navigator.locks.request(archivosCopia.contexto.candado,{mode:"shared"},()=>archivosCopia.fs.leer(r));
    if(!vigente() || trabajando || !lectura?.bytes || await hash(lectura.bytes)!==aviso.digest)
      return "El archivo guardado cambió desde esa compilación. Compila de nuevo.";
    if(!vigente()||trabajando)return "El intento ya no está disponible.";
    if(r!==ruta && !await abrir(r))return "No se pudo abrir el archivo de la compilación.";
    const comprobada=actual()?.texto;
    if(!vigente() || ruta!==r || trabajando || sucio() || conflicto() ||
       typeof comprobada!=="string" || await hash(new TextEncoder().encode(comprobada))!==aviso.digest)
      return "El documento actual difiere del que se compiló.";
    if(!vigente()||ruta!==r||trabajando||sucio()||conflicto()||actual()?.texto!==comprobada)
      return "El documento cambió durante la comprobación.";
    const lineas=texto.value.split("\n");
    if(aviso.numero<1 || aviso.numero>lineas.length)return "La línea reportada no existe en la vista actual.";
    let offset=0;for(let i=1;i<aviso.numero;i++)offset+=lineas[i-1].length+1;
    llevarEditorA(offset);
    return "Línea reportada "+aviso.numero+" en la fuente verificada.";
  },
});
const completadoCopia=montarCompletadoCopia({
  boton:el("completar-copia"),dialogo:el("dialogo-completar-copia"),
  estado:el("estado-completar-copia"),lista:el("lista-completar-copia"),cerrar:el("cerrar-completar-copia"),
  obtener:()=>{
    if(!editableSeleccion() || !actual() || !archivosCopia || componiendo)return null;
    const pos=posicionCampoEditor(texto),doc=actual();
    if(pos.inicio!==pos.fin)return null;
    let preferido=sdk.value;
    if(estadoSdk==="pendiente") {
      try {preferido=localStorage.getItem(archivosCopia.contexto.ajustesSdk)??"";} catch {/* selección no disponible */}
    }
    return {proyectoId:id,ruta,texto:texto.value,cursor:pos.inicio,fin:pos.fin,
      revision:doc.revision,contexto:revisionInventario,descriptorId:preferido||null};
  },
  capturarSdk:async foto=>{
    const fixture=esProveedorFixture();
    const ajuste=fixture?{id,revisionSdk:archivosCopia.contexto.revisionSdk??0,
      ...archivosCopia.contexto.identidad.build}:
      await (await import("./proyecto-editable-opfs.mjs")).leerAjustesCompileSdkProyecto(id,{});
    return capturarSdkCompletado({proyectoId:foto.proyectoId,descriptorId:foto.descriptorId,ajuste,fixture});
  },
  leerJar:async seleccion=>{
    const ficha=CATALOGO_SDK.porId(seleccion.descriptorId);
    if(!ficha)return null;
    const ruta=CATALOGO_SDK.rutaCanonica(ficha);
    const tramos=ruta.slice(1).split("/");
    try {
      let dir=await navigator.storage.getDirectory();
      for(const x of tramos.slice(0,-1))dir=await dir.getDirectoryHandle(x);
      const file=await (await dir.getFileHandle(tramos.at(-1))).getFile();
      if(file.size>64*1024*1024)return null;
      return {ruta,bytes:new Uint8Array(await file.arrayBuffer())};
    }catch(e){if(e.name==="NotFoundError")return null;throw e;}
  },
  recursos:async foto=>{
    const mapa=recursosDeRutas(inventario.listar().map(x=>x.ruta),Object.create(null));
    const carga=lectorValores?.obtener(opcionesArchivo.get(foto.ruta)?.rel??"");
    const res=await carga?.promesa;
    for(const [tipo,categoria] of tiposReferencia.values()) {
      if(res?.[categoria])mapa[tipo]=new Set([...(mapa[tipo]??[]),...Object.keys(res[categoria])]);
    }
    return {proyectoId:id,contexto:foto.contexto,recursos:mapa};
  },
  insertar:(foto,desde,hasta,valor)=>{
    if(ruta!==foto.ruta || texto.value!==foto.texto || actual()?.revision!==foto.revision || !editableSeleccion())return;
    plegado.expandirTodo();
    const posicion=posicionCampoEditor(texto),previa=posicionExactaCon(formato,texto.value,posicion);
    const siguiente=foto.texto.slice(0,desde)+valor+foto.texto.slice(hasta),cursor=desde+valor.length;
    const destino={...posicion,inicio:cursor,fin:cursor,direccion:"none"};
    texto.value=siguiente;restaurarCampoEditor(texto,destino);
    documentos.cambiarTexto(ruta,formato.textoExacto(siguiente),{...posicionExactaCon(formato,siguiente,destino),antes:previa});
    actualizarContenido();plegado.enfocar();restaurarCampoEditor(texto,destino);
    mensaje="Sugerencia aplicada al borrador. No se guardó automáticamente.";persistirVista();estadoUI();
  },
  enfocar:()=>plegado.enfocar(),
});
const formateoCopia=montarFormatoCopia({
  boton:el("formato-xml-copia"),dialogo:el("dialogo-formato-copia"),titulo:el("titulo-formato-copia"),estado:el("estado-formato-copia"),
  comparacion:el("comparacion-formato-copia"),antes:el("antes-formato-copia"),despues:el("despues-formato-copia"),
  aplicar:el("aplicar-formato-copia"),cerrar:el("cerrar-formato-copia"),
  obtener:()=>editableSeleccion()&&actual() ? {ruta,texto:actual().texto,revision:actual().revision}:null,
  insertar:(nuevo,cambios)=>{
    plegado.expandirTodo();
    const p=posicionCampoEditor(texto),antes=posicionExactaCon(formato,texto.value,p),siguiente=formatoTexto(nuevo);
    const a=posicionFormateada(antes.seleccion[0],cambios),b=posicionFormateada(antes.seleccion[1],cambios);
    const vista=i=>formatoTexto(nuevo.slice(0,i)).visible.length;
    const posicion={...p,inicio:vista(a),fin:vista(b)};
    texto.value=siguiente.visible;restaurarCampoEditor(texto,posicion);
    documentos.cambiarTexto(ruta,nuevo,{...posicionExactaCon(siguiente,siguiente.visible,posicion),antes});
    actualizarContenido();plegado.enfocar();restaurarCampoEditor(texto,posicion);
    mensaje="Formato aplicado al borrador. Aún no se ha guardado.";persistirVista();estadoUI();renovarDiseno();
  },enfocar:()=>plegado.enfocar(),
});
const botonReemplazo=el("reemplazar-seleccion-copia"), dialogoReemplazo=el("dialogo-reemplazo-copia");
const campoReemplazo=el("valor-reemplazo-copia"), vistaReemplazo=el("preview-reemplazo-copia");
const estadoReemplazo=el("estado-reemplazo-copia");
let reemplazo=null, propuestaReemplazo=null, reemplazoAplicado=false;
const editableSeleccion=()=>textoVisible() && !texto.readOnly && !!formato?.editable && !conflicto();
function seleccionReemplazable() {
  const largo=texto.selectionEnd-texto.selectionStart;
  return editableSeleccion() && largo>0 && largo<=4096;
}
function reiniciarPropuesta() {
  propuestaReemplazo=null;
  el("antes-reemplazo-copia").textContent="";
  el("despues-reemplazo-copia").textContent="";
  vistaReemplazo.hidden=true;
  estadoReemplazo.textContent="";
}
function vigenteReemplazo() {
  return dialogoReemplazo.open && reemplazo && editableSeleccion() && ruta===reemplazo.ruta &&
    actual()?.revision===reemplazo.revision && texto.value===reemplazo.original;
}
botonReemplazo.addEventListener("click",()=>{
  if (!seleccionReemplazable() || document.querySelector("dialog[open]")) return;
  reemplazo={ruta,revision:actual()?.revision,original:texto.value,posicion:posicionCampoEditor(texto)};
  reemplazoAplicado=false;
  reiniciarPropuesta();
  campoReemplazo.value="";
  el("archivo-reemplazo-copia").textContent=opcionesArchivo.get(ruta)?.rel??"";
  dialogoReemplazo.showModal();
});
campoReemplazo.addEventListener("input",reiniciarPropuesta);
el("cancelar-reemplazo-copia").addEventListener("click",()=>dialogoReemplazo.close());
dialogoReemplazo.addEventListener("close",()=>{
  if (dialogoReemplazo.open) return;
  reemplazo=null;
  reiniciarPropuesta();
  if (!reemplazoAplicado) (botonReemplazo.disabled ? texto : botonReemplazo).focus({preventScroll:true});
});
el("previsualizar-reemplazo-copia").addEventListener("click",()=>{
  reiniciarPropuesta();
  if (!vigenteReemplazo()) {
    estadoReemplazo.textContent="El archivo cambió. Cierra el diálogo y vuelve a seleccionar.";
    return;
  }
  const {original,posicion:{inicio,fin}}=reemplazo, escrito=campoReemplazo.value;
  if (escrito.length>4096 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(escrito) ||
      escrito===original.slice(inicio,fin)) {
    estadoReemplazo.textContent="Usa texto distinto, de hasta 4,096 caracteres.";
    return;
  }
  const siguiente=original.slice(0,inicio)+escrito+original.slice(fin);
  if (new TextEncoder().encode(formato.textoExacto(siguiente)).byteLength>512*1024) {
    estadoReemplazo.textContent="El archivo superaría 512 KiB.";
    return;
  }
  propuestaReemplazo={siguiente,escrito};
  el("antes-reemplazo-copia").textContent=original.slice(inicio,fin);
  el("despues-reemplazo-copia").textContent=escrito||"(Se eliminará la selección)";
  vistaReemplazo.hidden=false;
});
el("aplicar-reemplazo-copia").addEventListener("click",()=>{
  if (!propuestaReemplazo || campoReemplazo.value!==propuestaReemplazo.escrito || !vigenteReemplazo()) {
    reiniciarPropuesta();
    estadoReemplazo.textContent="La vista previa ya no está vigente. No se cambió el borrador.";
    return;
  }
  const {inicio,izquierda,arriba}=reemplazo.posicion;
  const {siguiente,escrito}=propuestaReemplazo;
  const posicion={inicio,fin:inicio+escrito.length,izquierda,arriba,direccion:"none"};
  antesEdicion=null;
  documentos.cambiarTexto(ruta,formato.textoExacto(siguiente),{
    ...posicionExactaCon(formato,siguiente,posicion),
    antes:posicionExactaCon(formato,reemplazo.original,reemplazo.posicion),
  });
  reemplazoAplicado=true;
  dialogoReemplazo.close();
  actualizarContenido();
  plegado.enfocar();
  restaurarCampoEditor(texto,posicion);
  persistirVista();
  mensaje="Selección reemplazada en el borrador. Aún no se ha guardado.";
  estadoUI();
  renovarDiseno();
});
const descargarArchivo=el("descargar-archivo"), rutaArchivo=el("ruta-archivo");
const mostrarRutaArchivo=montarRutaArchivo({dialogo:el("dialogo-ruta-archivo"),campo:el("valor-ruta-archivo"),
  estado:el("estado-ruta-archivo"),copiar:el("copiar-ruta-archivo"),cerrar:el("cerrar-ruta-archivo")});
rutaArchivo.addEventListener("click",()=>{
  if(!rutaArchivo.disabled)mostrarRutaArchivo(opcionesArchivo.get(ruta)?.rel,rutaArchivo);
});
const deshacer=el("deshacer"), rehacer=el("rehacer");
const rapido=el("abrir-archivo-rapido"), buscador=el("buscador-archivos"), consulta=el("buscar-archivo");
const resultados=el("resultados-archivos"), resumenBusqueda=el("resumen-buscador-archivos");
const vista=el("vista");
const diseno=el("diseno-copia"), lanzarDiseno=el("abrir-diseno-copia");
const layouts=el("layout-copia"), lienzoDiseno=el("lienzo-diseno-copia"), estadoDiseno=el("estado-diseno-copia");
const irXmlDiseno=el("ir-xml-diseno-copia");
const cerrarDiseno=el("cerrar-diseno-copia"), rutasLayout=new Map();
let archivosCopia, inventario, vigilanciaInventario, importandoPng=false, revisionInventario=0;
let abriendoLayout=false, regresoDiseno=null, ultimaVistaDiseno=null, timerDiseno, quiereDividida=false, lectorValores;
const dividida=el("abrir-dividida-copia"), codigo=el("solo-codigo-copia"), vistaEnLinea=el("diseno-en-linea");
const contenidoDiseno=el("contenido-diseno-copia"), superficieCodigo=el("superficie-codigo");
const marcoAmplio=matchMedia("(min-width: 900px)"), main=vista.closest("main");
const layoutActivo=()=>opcionesArchivo.get(ruta)?.rel;
const disenoVisible=()=>diseno.open || !vistaEnLinea.hidden;
const panelInspector=el("panel-inspector-copia"), formAncho=el("editar-ancho-copia");
const campoAncho=el("ancho-layout-copia"), estadoAncho=el("estado-ancho-copia"), botonAncho=formAncho.querySelector("button");
const propiedadLayout=el("propiedad-layout-copia"), etiquetaValor=el("etiqueta-valor-layout-copia");
const ayudaPropiedad=el("ayuda-ancho-copia");
const grupoRecurso=el("recursos-propiedad-copia"), recursoPropiedad=el("recurso-propiedad-copia");
const tiposReferencia=new Map([["texto",["string","strings"]],["color",["color","colores"]],["dimension",["dimen","dimenes"]],["medida",["dimen","dimenes"]],["tamanoTexto",["dimen","dimenes"]],["rellenoRelativo",["dimen","dimenes"]],["margenRelativo",["dimen","dimenes"]]]);
const formRaiz=el("cambiar-raiz-copia"), tipoRaiz=el("tipo-raiz-copia"), botonRaiz=formRaiz.querySelector("button");
const formPaleta=el("agregar-componente-copia"), tipoComponente=el("tipo-componente-copia");
const botonPaleta=formPaleta.querySelector("button"), estadoPaleta=el("estado-paleta-copia");
const panelImportarPng=el("importar-imagen-copia"), nombrePng=el("nombre-drawable-copia");
const archivoPng=el("archivo-drawable-copia"), botonImportarPng=el("elegir-png-copia"), estadoPng=el("estado-png-importado-copia");
const ayudaPaleta=el("ayuda-paleta-copia"), tiposPaleta=new Set(["TextView","Button","EditText","ImageView","LinearLayout","FrameLayout"]);
const grupoOrden=el("orden-componente-copia"), subirComponente=el("subir-componente-copia");
const bajarComponente=el("bajar-componente-copia");
const grupoQuitar=el("quitar-componente-copia"), quitarComponente=el("pedir-quitar-componente-copia");
const confirmarQuitar=el("confirmar-quitar-componente-copia");
const aceptarQuitar=el("confirmar-quitar-copia"), cancelarQuitar=el("cancelar-quitar-copia");
let validandoDiseno=false, ultimoAvisoPropiedad=null, intentoPng=null, pngPorPreparar=null;
let seleccionAncho=null, componiendoAncho=false, seleccionPaleta=null, seleccionOrden=null, seleccionNueva=null;
let seleccionQuitar=null, solicitudQuitar=null, seleccionRaiz=null;
const inspector=montarInspectorCopia({panel:panelInspector, lista:el("jerarquia-copia"),
  titulo:el("elemento-inspector-copia"), propiedades:el("atributos-copia"), alternativaFoco:layouts, alSeleccionar:seleccionDiseno,
  orden:{capturar:nodo=>{const s=fichaOrden(nodo);return !validandoDiseno&&!(esProveedorFixture()&&importandoPng)&&seleccionEditable(s)?s:null;},
    vigente:s=>!validandoDiseno&&!(esProveedorFixture()&&importandoPng)&&seleccionEditable(s),mover:moverAIndice}});
const id=location.hash.slice(1);
const resumen=el("pendientes-copia");
const barraArchivos=el("barra-archivos"), pestanasArchivos=el("pestanas-archivos"), panelArchivo=el("panel-archivo");
const cerrarActivo=el("cerrar-archivo"), avisoArchivo=el("aviso-archivo");
const controlesPestana=new Map();
let siguientePestana=0, pestanaRevelada=null;
function revelarPestana(b) {
  if(!b || barraArchivos.hidden || !pestanasArchivos.clientWidth)return;
  // Move only the tab strip, not the document or its focused editor.
  const zona=pestanasArchivos.getBoundingClientRect(),r=b.getBoundingClientRect();
  const inicio=zona.left+pestanasArchivos.clientLeft,fin=inicio+pestanasArchivos.clientWidth;
  if(r.left<inicio)pestanasArchivos.scrollLeft+=Math.floor(r.left-inicio);
  else if(r.right>fin)pestanasArchivos.scrollLeft+=Math.ceil(r.right-fin);
}
let anchoTirasPestanas=0;
const revelarAlRedimensionar=()=>{
  if(pestanasArchivos.clientWidth)revelarPestana(pestanasArchivos.contains(document.activeElement)
    ? document.activeElement : pestanaRevelada);
};
new ResizeObserver(()=>{
  const ancho=pestanasArchivos.clientWidth;
  if(ancho===anchoTirasPestanas)return;
  anchoTirasPestanas=ancho;
  revelarAlRedimensionar();
}).observe(pestanasArchivos);
// A real viewport resize can clamp scrollLeft before the size observer is
// delivered (or coalesce a widen/shrink into its former width). Reveal on
// the viewport event as well; ordinary repaint/focus/scroll never calls it.
addEventListener("resize",revelarAlRedimensionar);
const compilar=el("compilar-copia"), sdk=el("sdk-copia"), descarga=el("descargar-apk");
const ejecutar=el("ejecutar-copia"),cancelarRun=el("cancelar-ejecutar-copia"),estadoRun=el("estado-ejecutar-copia");
let abortoRun=null;
const emulador=el("abrir-emulador"), ventanaAndroid=el("ventana-android");
const exportar=el("exportar-copia"), estadoExportar=el("estado-exportar");
const estadoBuild=el("estado-compilar"), estadoApk=el("estado-apk"), fichaApk=el("ficha-apk-copia");
const compararFuentes=el("comparar-fuentes-copia"), estadoComparar=el("estado-comparar-fuentes-copia");
let comparando=null;
const camposFichaApk=["sdk","revision","huella","tamano"].map(c=>el("ficha-"+c+"-copia"));
let apk=null, apkAnterior=false, moduloBuild=null, estadoSdk="pendiente", versionSdk=0, versionRecibo=0, compilando=false;
let documentos, arbolArchivos, visorPng, ruta, formato, trabajando=false, sesion, timerVista, restaurando=true;
let mensaje="", antesEdicion=null, componiendo=false;
let borradoresPrivados=null,panelBorradores=null;
const bloqueadaRecuperacion=()=>!!borradoresPrivados?.bloqueada();
function actualizarRespaldoPrivado(){
  if(!borradoresPrivados||restaurando||componiendo||plegado.componiendo||componiendoAncho)return;
  const foto=documentos.foto().documentos.map(d=>{
    if(trabajando||d.ruta!==ruta||texto.hidden||!formato?.editable||
       formato.textoExacto(texto.value)!==d.texto||!d.sucio)return d;
    // Posición visible actual, no la selección que tenía el último input.
    return {...d,posicionActual:true,...posicionExactaCon(formato,texto.value,posicionCampoEditor(texto))};
  });
  borradoresPrivados.actualizar(foto);
}
let division=null, rutaInactiva=null, ticketComposicion=null;
// The inactive view is derived from the exact current DocumentStore text only.
// Never cache OPFS reads or use timestamps/revisions as a substitute for bytes.
let fuenteInactiva=null, visibleInactivo="";
const botonDivision=el("dividir-documentos"), opcionesDivision=el("documento-secundario");
const campoInactivo=el("texto-inactivo"), contenedorInactivo=el("codigo-inactivo");
const gruposCodigo={principal:el("codigo-principal"),secundario:el("codigo-secundario")};
const campoActivo=el("codigo-editable");
const alterno=p=>p==="principal"?"secundario":"principal";
const bloqueadoDivision=()=>trabajando||restaurando||componiendo||plegado.componiendo||componiendoAncho;
function guardarPosicionesDivision() {
  if(!division||!ruta)return;
  const f=division.foto();
  if(f[f.activo]===ruta&&!texto.hidden)division.recordar(f.activo,posicionCampoEditor(texto));

}
// Do not emit redundant accessibility/layout mutations while typing.
// Setting an unchanged attribute still notifies MutationObserver and AT.
function atributoSiCambia(elemento,nombre,valor) {
  if(valor===null) {
    if(elemento.hasAttribute(nombre))elemento.removeAttribute(nombre);
  } else if(elemento.getAttribute(nombre)!==String(valor))elemento.setAttribute(nombre,String(valor));
}
function propiedadSiCambia(elemento,nombre,valor) {
  if(elemento[nombre]!==valor)elemento[nombre]=valor;
}

function pintarDivision() {
  const f=division?.foto(), dos=!!f?.secundario;
  propiedadSiCambia(botonDivision,"disabled",!!(bloqueadoDivision()||!ruta));
  propiedadSiCambia(botonDivision,"textContent",dos?"Unir editor":opcionesDivision.dataset.eligiendo?"Cancelar división":"Dividir editor");
  atributoSiCambia(botonDivision,"aria-expanded",dos);
  propiedadSiCambia(opcionesDivision,"hidden",dos||!opcionesDivision.dataset.eligiendo);
  propiedadSiCambia(opcionesDivision,"disabled",!!bloqueadoDivision());
  if(!f || !ruta || f[f.activo]!==ruta)return;
  el("grupo-codigo").classList.toggle("dos-documentos",dos);
  propiedadSiCambia(gruposCodigo.secundario,"hidden",!dos);
  for(const p of ["principal","secundario"]){
    const encabezado=el("nombre-codigo-"+p);
    propiedadSiCambia(encabezado,"hidden",!dos);
    const r=f[p], nombre=opcionesArchivo.get(r)?.rel??"";
    if(encabezado.textContent!==nombre)encabezado.textContent=nombre;
    atributoSiCambia(gruposCodigo[p],"data-activo",f.activo===p);
  }
  // Keep both panes in place when switching focus; only the single canonical
  // editing surface moves to the newly active slot.
  if(campoActivo.parentElement!==gruposCodigo[f.activo])gruposCodigo[f.activo].append(campoActivo);
  propiedadSiCambia(contenedorInactivo,"hidden",!dos);
  if(!dos){rutaInactiva=null;fuenteInactiva=null;visibleInactivo="";campoInactivo.value="";return;}
  const lado=alterno(f.activo), r=f[lado], doc=documentos.estado(r);
  if(contenedorInactivo.parentElement!==gruposCodigo[lado])gruposCodigo[lado].append(contenedorInactivo);
  if(!doc){campoInactivo.value="";rutaInactiva=null;fuenteInactiva=null;visibleInactivo="";return;}
  const cambioRuta=rutaInactiva!==r;
  if(cambioRuta || fuenteInactiva!==doc.texto) {
    fuenteInactiva=doc.texto;
    visibleInactivo=formatoTexto(fuenteInactiva).visible;
  }
  if(cambioRuta||campoInactivo.value!==visibleInactivo){
    campoInactivo.value=visibleInactivo;
    restaurarCampoEditor(campoInactivo,division.posicion(lado));
  }
  rutaInactiva=r;
  propiedadSiCambia(campoInactivo,"disabled",!!bloqueadoDivision());
}
function activarPanelInactivo() {
  if(bloqueadoDivision()||!division||!rutaInactiva)return;
  guardarPosicionesDivision();persistirVista();
  const p=alterno(division.foto().activo), r=rutaInactiva;
  if(!division.enfocar(p).ok)return;
  mostrarDocumentoDivision(r,division.posicion(p));
  plegado.enfocar();
}
function mostrarDocumentoDivision(r,posicion) {
  if(!vistaEnLinea.hidden)limpiarDiseno();
  ruta=r;antesEdicion=null;
  selector.value=opcionesArchivo.get(ruta).rel;
  actualizarContenido();
  pintarDivision();
  restaurarCampoEditor(texto,posicion);
  // Fold restoration depends on canonical cursor. Reapply after displaying.
  plegado.actualizar();
  mensaje=formato.editable?"":"Este archivo mezcla finales de línea y se muestra en solo lectura.";
  persistirVista();estadoUI();
}
botonDivision.addEventListener("click",()=>{
  if(bloqueadoDivision()||!ruta)return;
  guardarPosicionesDivision();
  if(division.foto().secundario){
    division.unir();opcionesDivision.hidden=true;delete opcionesDivision.dataset.eligiendo;
    pintarDivision();persistirVista();return;
  }
  if(opcionesDivision.dataset.eligiendo){
    delete opcionesDivision.dataset.eligiendo;pintarDivision();return;
  }
  opcionesDivision.replaceChildren(new Option("Elige otro archivo…",""));
  for(const [r,e] of opcionesArchivo)if(r!==ruta&&!esPng(r))
    opcionesDivision.add(new Option(e.rel,r));
  opcionesDivision.dataset.eligiendo="true";pintarDivision();
  opcionesDivision.focus();
});
opcionesDivision.addEventListener("change",async()=>{
  const r=opcionesDivision.value;
  if(!r||bloqueadoDivision()||!ruta||r===ruta)return;
  const previa=ruta;
  guardarPosicionesDivision();persistirVista();
  trabajando=true;estadoUI();
  try{
    const d=await documentos.abrirRuta(r);
    if(!d||ruta!==previa)throw new Error("No se pudo abrir el segundo archivo.");
    if(!division.seleccionar("secundario",r).ok)throw new Error("No se pudo dividir el editor.");
    // Keep original focus and do not implicitly replace the primary buffer.
    division.enfocar("principal");
    division.recordar("secundario",sesion.posicion(r));
    delete opcionesDivision.dataset.eligiendo;
    opcionesDivision.hidden=true;
  }catch(e){aviso(e?.message||"No se pudo dividir el editor.");}
  finally{trabajando=false;estadoUI();persistirVista();}
});
campoInactivo.addEventListener("focus",activarPanelInactivo);
campoInactivo.addEventListener("scroll",()=>{
  if(!rutaInactiva||!division)return;
  const f=division.foto(), p=alterno(f.activo);
  if(f[p]!==rutaInactiva)return;
  const posicion=division.posicion(p), actual=posicionCampoEditor(campoInactivo);
  division.recordar(p,{...posicion,arriba:actual.arriba,izquierda:actual.izquierda});
});

const opcionesArchivo=new Map();
let marcadas=new Set();
let mensajeZip="Incluye las fuentes y recursos guardados, sin APK, SDK ni claves.";
const actual=()=>ruta && documentos?.estado(ruta);
const sucio=()=>!!actual()?.sucio;
const conflicto=()=>ruta && documentos?.estadoAutoguardado(ruta)?.estado==="conflicto";

function documentosPendientes() {
  return documentos?.listar().flatMap(doc=>{
    const conflicto=documentos.estadoAutoguardado(doc.ruta)?.estado==="conflicto";
    return doc.sucio || conflicto ? [{ruta:doc.ruta,conflicto}] : [];
  })??[];
}

function pintarPendientes(pendientes) {
  const nuevas=new Set();
  for(const p of pendientes) {
    const entrada=opcionesArchivo.get(p.ruta);
    if(!entrada)continue;
    const etiqueta=entrada.rel+(p.conflicto ? " · Conflicto" : " · Sin guardar");
    if(entrada.opcion.textContent!==etiqueta)entrada.opcion.textContent=etiqueta;
    nuevas.add(p.ruta);
  }
  for(const vieja of marcadas)if(!nuevas.has(vieja)){
    const {opcion,rel}=opcionesArchivo.get(vieja);
    opcion.textContent=rel;
  }
  marcadas=nuevas;
  const restantes=pendientes.filter(p=>p.ruta!==ruta);
  const aviso=restantes.length
    ? restantes.length===1 ? "Hay cambios pendientes en otro archivo." : "Hay cambios pendientes en otros "+restantes.length+" archivos."
    : "";
  if(resumen.textContent!==aviso)resumen.textContent=aviso;
  propiedadSiCambia(resumen,"hidden",!aviso);
}

function aviso(texto) {
  avisoArchivo.textContent=texto;
  avisoArchivo.hidden=!texto;
}

function pintarPestanas(pendientes) {
  const rutas=documentos?.pestanas()??[], abiertas=new Set(rutas);
  const marcas=new Map(pendientes.map(p=>[p.ruta,p.conflicto ? " · Conflicto" : " · Sin guardar"]));
  const activa=abiertas.has(ruta) ? ruta : null;
  for(const [r,b] of controlesPestana)if(!abiertas.has(r)){
    b.remove();
    controlesPestana.delete(r);
  }
  const foco=[...controlesPestana].find(([,b])=>b===document.activeElement)?.[0];
  const marcada=foco??activa??rutas[0];
  for(const r of rutas) {
    const rel=opcionesArchivo.get(r).rel;
    let b=controlesPestana.get(r);
    if(!b) {
      b=document.createElement("button");
      b.type="button";
      b.id="pestana-archivo-"+(++siguientePestana);
      b.setAttribute("role","tab");
      b.setAttribute("aria-controls",panelArchivo.id);
      b.addEventListener("click",()=>{if(!restaurando && r!==ruta)void abrir(r);});
      controlesPestana.set(r,b);
      pestanasArchivos.append(b);
    }
    const marca=marcas.get(r)??"", titulo=rel.split("/").at(-1)+marca, etiqueta=rel+marca;
    if(b.textContent!==titulo)b.textContent=titulo;
    if(b.getAttribute("aria-label")!==etiqueta){b.title=etiqueta;b.setAttribute("aria-label",etiqueta);}
    atributoSiCambia(b,"aria-selected",r===activa);
    atributoSiCambia(b,"aria-disabled",trabajando);
    propiedadSiCambia(b,"tabIndex",r===marcada ? 0 : -1);
  }
  propiedadSiCambia(barraArchivos,"hidden",restaurando || !rutas.length);
  // Selecting a document from the file tree or quick-open must reveal its
  // selected tab even if the browser did not focus it. Repaint/focus events
  // do not snap back a user's manually scrolled tab strip.
  const nuevaActiva=activa ? controlesPestana.get(activa) : null;
  if(!nuevaActiva)pestanaRevelada=null;
  else if(!barraArchivos.hidden && nuevaActiva!==pestanaRevelada){
    pestanaRevelada=nuevaActiva;
    revelarPestana(nuevaActiva);
  }
  propiedadSiCambia(panelArchivo,"hidden",!activa);
  atributoSiCambia(panelArchivo,"aria-labelledby",activa?controlesPestana.get(activa).id:null);
  propiedadSiCambia(cerrarActivo,"disabled",trabajando || !activa);
  atributoSiCambia(cerrarActivo,"aria-label",activa?"Cerrar archivo: "+opcionesArchivo.get(activa).rel:null);
}

async function cerrarPestana(r) {
  if(!r || bloqueadoDivision())return;
  aviso("");
  const pendiente=documentosPendientes().find(p=>p.ruta===r);
  if(pendiente) {
    aviso(pendiente.conflicto ? "Resuelve el conflicto o descarta el borrador antes de cerrar este archivo." :
      "Guarda o descarta el borrador antes de cerrar este archivo.");
    return;
  }
  persistirVista();
  const resultado=division ? division.cerrarDocumento(r) : documentos.cerrar(r);
  if(!resultado?.ok) {aviso("No se pudo cerrar este archivo. No se descartaron cambios.");return;}
  if(ruta===r || !ruta) {
    ruta=null;formato=null;texto.value="";texto.hidden=true;
    const destino=division?.foto()?.[division.foto().activo]??resultado.activa;
    if(destino) await abrir(destino);
    else {
      selector.selectedIndex=-1;
      mensaje="Elige un archivo para abrirlo.";
    }
  }
  persistirVista();
  estadoUI();
  const destino=controlesPestana.get(ruta)??selector;
  destino.focus({preventScroll:true});
}

pestanasArchivos.addEventListener("keydown",e=>{
  if(trabajando || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey)return;
  const rutas=documentos?.pestanas()??[];
  const i=rutas.findIndex(r=>controlesPestana.get(r)===e.target);
  if(i<0)return;
  if(e.key==="Delete") {e.preventDefault();void cerrarPestana(rutas[i]);return;}
  const nuevo=e.key==="ArrowLeft" ? (i+rutas.length-1)%rutas.length :
    e.key==="ArrowRight" ? (i+1)%rutas.length : e.key==="Home" ? 0 :
    e.key==="End" ? rutas.length-1 : -1;
  if(nuevo<0)return;
  e.preventDefault();
  controlesPestana.get(rutas[nuevo]).focus();
});
pestanasArchivos.addEventListener("focusin",()=>pintarPestanas(documentosPendientes()));
pestanasArchivos.addEventListener("focusout",()=>queueMicrotask(()=>pintarPestanas(documentosPendientes())));
cerrarActivo.addEventListener("click",()=>{void cerrarPestana(ruta);});

function cargarModuloBuild() {
  return moduloBuild ??= proveedorEditor.cargarBuild().catch(e=>{moduloBuild=null;throw e;});
}

function asignarApk(nueva) {
  apk=nueva;
  comparando=null;
  estadoComparar.textContent="";
  fichaApk.hidden=!nueva;
  if (!nueva) fichaApk.open=false;
  descarga.hidden=!nueva;
  const valores=nueva ? [nueva.sdk,nueva.revisionProyecto,nueva.sha256,nueva.bytes+" bytes"] : [];
  for (const [i,campo] of camposFichaApk.entries()) campo.textContent=valores[i]??"";
}

compararFuentes.addEventListener("click",async()=>{
  if (trabajando || comparando || !apk) return;
  const referencia=apk;
  comparando=referencia;
  compararFuentes.disabled=true;
  estadoComparar.textContent="Comparando las fuentes guardadas…";
  try {
    const m=await cargarModuloBuild();
    const coincide=await m.compararFuentesConApkDeCopia(id,referencia);
    if (apk!==referencia || comparando!==referencia) return;
    estadoComparar.textContent=(coincide
      ? "En esta comprobación, las fuentes guardadas coinciden con la APK."
      : "En esta comprobación, las fuentes guardadas difieren de las usadas para crear la APK.")
      +" No incluye borradores.";
  } catch {
    if (apk===referencia && comparando===referencia)
      estadoComparar.textContent="No se pudo comparar con esta APK. Recarga el editor y vuelve a intentarlo.";
  } finally {
    if (comparando===referencia) {
      comparando=null;
      compararFuentes.disabled=trabajando || !apk;
    }
  }
});

function estadoUI() {
  if(falloProveedorVista){
    el("vista").hidden=true;
    propiedadSiCambia(estado,"textContent","Sesión fixture incoherente tras el cambio de ruta. Recarga para releer el catálogo.");
    return;
  }
  const pendientes=documentosPendientes(), hayPendientes=pendientes.length>0;
  if(navegacionProyectoCopia.some(({estado})=>!estado.hidden)&&!motivoNavegacionProyecto(hayPendientes))for(const {estado} of navegacionProyectoCopia){
    propiedadSiCambia(estado,"hidden",true);
    propiedadSiCambia(estado,"textContent","");
  }
  propiedadSiCambia(selector,"disabled",!!(proveedorEditor?.fallido===true || trabajando || restaurando || plegado.componiendo || componiendo));
  propiedadSiCambia(rapido,"disabled",!!(selector.disabled || componiendo));
  propiedadSiCambia(botonNuevoArchivo,"disabled",!!(selector.disabled || componiendoAncho || typeof archivosCopia?.crearFuenteNueva!=="function"));
  propiedadSiCambia(botonBuscarTexto,"disabled",!!(rapido.disabled));
  propiedadSiCambia(botonRenombre,"disabled",!!(rapido.disabled || hayPendientes || !archivosCopia));
  propiedadSiCambia(botonDeshacerLote,"hidden",!!(!ticketLote));
  propiedadSiCambia(botonDeshacerLote,"disabled",!!(trabajando || componiendo || !documentos?.puedeDeshacerLote(ticketLote)));
  propiedadSiCambia(botonDeshacerLote,"title",botonDeshacerLote.disabled
    ? "Algún archivo del lote se editó, cerró o guardó. Usa el historial de cada archivo."
    : "");
  propiedadSiCambia(lanzarDiseno,"disabled",!!(rapido.disabled || rutasLayout.size===0));
  pintarPendientes(pendientes);
  arbolArchivos?.actualizar(ruta,pendientes,trabajando || restaurando,restaurando);
  pintarPestanas(pendientes);
  pintarDivision();
  if(esProveedorFixture()){
    propiedadSiCambia(botonDivision,"disabled",!!(true));
    propiedadSiCambia(botonBuscarTexto,"disabled",!!(rapido.disabled || proveedorEditor.capacidades?.busqueda!==true));
    propiedadSiCambia(botonRenombre,"disabled",!!(rapido.disabled || hayPendientes || !archivosCopia || proveedorEditor.capacidades?.renombreXml!==true));
    if(botonRenombreArchivoFixture)botonRenombreArchivoFixture.disabled=bloqueadoDivision()||!ruta;
  }
  propiedadSiCambia(irLinea,"disabled",!!(!textoVisible()));
  esquema.actualizar();
  declaracion.actualizar();
  propiedadSiCambia(rutaArchivo,"disabled",!!(trabajando || !actual()));
  propiedadSiCambia(descargarArchivo,"disabled",!!(rutaArchivo.disabled || !!conflicto()));
  propiedadSiCambia(guardar,"disabled",!!(proveedorEditor?.fallido===true || bloqueadaRecuperacion() || trabajando || componiendo || plegado.componiendo || !sucio() || conflicto() || !formato?.editable));
  propiedadSiCambia(descartar,"hidden",!!(!sucio() && !conflicto()));
  propiedadSiCambia(descartar,"disabled",!!(trabajando || plegado.componiendo));
  propiedadSiCambia(texto,"readOnly",!!(proveedorEditor?.fallido===true || bloqueadaRecuperacion() || trabajando || !formato?.editable || conflicto()));
  plegado.actualizar();
  diagnosticoCopia.actualizar();
  completadoCopia.actualizar();
  formateoCopia.actualizar();
  propiedadSiCambia(botonReemplazo,"disabled",!!(!seleccionReemplazable()));
  const doc=actual();
  propiedadSiCambia(deshacer,"disabled",!!(texto.readOnly || componiendo || !doc?.puedeDeshacer));
  propiedadSiCambia(rehacer,"disabled",!!(texto.readOnly || componiendo || !doc?.puedeRehacer));
  propiedadSiCambia(compilar,"disabled",!!(bloqueadaRecuperacion() || trabajando || componiendo || plegado.componiendo || hayPendientes || estadoSdk!=="listo" || !sdk.value));
  propiedadSiCambia(ejecutar,"hidden",!!esProveedorFixture());
  propiedadSiCambia(ejecutar,"disabled",!!(bloqueadaRecuperacion()||proveedorEditor?.fallido||motivoNavegacionProyecto(hayPendientes)));
  propiedadSiCambia(cancelarRun,"hidden",!abortoRun);
  propiedadSiCambia(sdk,"disabled",!!(trabajando || estadoSdk!=="listo" || sdk.options.length<=1));
  propiedadSiCambia(el("ajustes-sdk-copia"),"disabled",!!(esProveedorFixture()||motivoNavegacionProyecto(hayPendientes)||bloqueadaRecuperacion()||proveedorEditor?.fallido));
  propiedadSiCambia(descarga,"disabled",!!(trabajando || esProveedorFixture() && hayPendientes));
  propiedadSiCambia(compararFuentes,"disabled",!!(trabajando || !!comparando || !apk));
  propiedadSiCambia(exportar,"disabled",!!(bloqueadaRecuperacion() || esProveedorFixture() && proveedorEditor.capacidades?.exportar!==true || trabajando || componiendo || plegado.componiendo || hayPendientes));
  propiedadSiCambia(estadoExportar,"textContent",esProveedorFixture() && proveedorEditor.capacidades?.exportar!==true ? "Exportación de la página aún no conectada al proveedor fixture." : hayPendientes
    ? "Guarda o descarta los cambios pendientes para exportar el proyecto." : mensajeZip);
  propiedadSiCambia(emulador,"hidden",!!(esProveedorFixture() || !apk));
  propiedadSiCambia(emulador,"disabled",!!(esProveedorFixture() || trabajando || !crossOriginIsolated));
  propiedadSiCambia(emulador,"textContent",apkAnterior || hayPendientes ? "Probar APK anterior" : "Probar APK");
  propiedadSiCambia(descarga,"textContent",apkAnterior || hayPendientes ? "Descargar APK anterior" : "Descargar APK");
  actualizarModoDiseno();
  sincronizarAncho();
  propiedadSiCambia(estado,"textContent",conflicto() ? "Otra pestaña cambió este archivo. Tu borrador no se guardó. Puedes copiarlo antes de descartarlo." :
    (mensaje || (sucio() ? "Cambios sin guardar." : "Guardado manual. La copia guardada no cambia.")));
  // Solo ediciones confirmadas por el DocumentStore. No persiste texto
  // intermedio del teclado IME, inspector ni editor plegado.
  actualizarRespaldoPrivado();
}

// La navegación local no descarta documentos ni intenta guardarlos. El
// enlace explícito de nueva pestaña sigue disponible y conserva el editor
// actual para la persona que no desea resolver sus borradores todavía.
const navegacionProyectoCopia=[
  {local:el("inicio-en-editor"),externa:el("inicio-en-otra-pestana"),estado:el("estado-navegacion-inicio-copia"),inicio:true},
  {local:el("dependencias-en-editor"),externa:el("dependencias-proyecto-copia"),estado:el("estado-navegacion-dependencias"),pagina:"dependencias-copia.html"},
  {local:el("firma-en-editor"),externa:el("firma-release-enlace"),estado:el("estado-navegacion-firma"),pagina:"firma-release-copia.html"},
];
function motivoNavegacionProyecto(hayPendientes=documentosPendientes().length>0){
  if(bloqueadoDivision()||validandoDiseno||importandoPng||abriendoLayout)
    return "Espera a que termine la operación o la composición del editor.";
  return hayPendientes
    ? "Guarda o descarta los borradores y resuelve los conflictos antes de salir. También puedes abrir en otra pestaña."
    : "";
}
for(const {local,estado,inicio} of navegacionProyectoCopia)local.addEventListener("click",e=>{
  if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  // Un proyecto inválido o inexistente también puede regresar a Inicio.
  const motivo=inicio&&!documentos?"":motivoNavegacionProyecto();
  if(motivo){e.preventDefault();estado.textContent=motivo;estado.hidden=false;return;}
  estado.hidden=true;estado.textContent="";
  persistirVista();arbolArchivos?.persistir();
});
function inicializarNavegacionProyecto(){
  for(const {local,externa,estado,pagina,inicio} of navegacionProyectoCopia){
    if(inicio)continue;
    if(esProveedorFixture()){local.remove();externa.remove();estado.remove();continue;}
    local.href=externa.href="./"+pagina+"#"+id;
  }
}

function recordarVista() {
  guardarPosicionesDivision();
  if(rutaInactiva && !contenedorInactivo.hidden && division)
    sesion?.recordar(rutaInactiva,division.posicion(alterno(division.foto().activo)));
  if(ruta && !texto.hidden)sesion?.recordar(ruta,posicionCampoEditor(texto));
}

function persistirVista() {
  clearTimeout(timerVista);
  if(restaurando || !sesion)return;
  recordarVista();
  sesion.recordarAbiertas(documentos.pestanas(),ruta??documentos.activa());
  sesion.recordarDivision(division?.foto());
  sesion.persistir();
}

function programarVista() {
  if(!ruta || trabajando || texto.hidden)return;
  actualizarRespaldoPrivado();
  clearTimeout(timerVista);
  timerVista=setTimeout(persistirVista,150);
}

function actualizarContenido() {
  const doc=actual();
  if (!doc) return;
  formato=formatoTexto(doc.texto);
  if (texto.value!==formato.visible) texto.value=formato.visible;
  texto.hidden=false;
}

async function abrir(rutaNueva, origen) {
  if (trabajando || componiendo || plegado.componiendo || componiendoAncho) {
    // Una selección tardía no puede desincronizar el selector de la vista.
    if(ruta)selector.value=opcionesArchivo.get(ruta).rel;
    else selector.selectedIndex=-1;
    return false;
  }
  const nueva=opcionesArchivo.get(rutaNueva);
  if(esPng(rutaNueva)) {
    if(ruta)selector.value=opcionesArchivo.get(ruta).rel;
    else selector.selectedIndex=-1;
    if(nueva && !restaurando)void visorPng(rutaNueva,nueva.rel,origen);
    return false;
  }
  persistirVista();
  // Conservar la vista, selección y borrador hasta que el lector haya
  // validado el nuevo documento. Durante la lectura el editor es de sólo lectura.
  const focoSelector=document.activeElement===selector;
  if(ruta)selector.value=opcionesArchivo.get(ruta).rel;
  else selector.selectedIndex=-1;
  aviso("");
  trabajando=true;
  mensaje="Abriendo el archivo…";
  estadoUI();
  try {
    const doc=await documentos.abrirRuta(rutaNueva);
    if (!doc) throw new Error("El archivo ya no existe.");
    if(!division)division=crearDivisionEditorCopia({proyectoId:archivosCopia.contexto.documento,documentos,inicial:rutaNueva});
    else if(!division.seleccionar(division.foto().activo,rutaNueva).ok)
      throw new Error("No se pudo seleccionar el documento.");
    if (!vistaEnLinea.hidden) limpiarDiseno();
    ruta=rutaNueva;
    antesEdicion=null; componiendo=false;
    selector.value=opcionesArchivo.get(ruta).rel;
    panelArchivo.hidden=false;
    actualizarContenido();
    pintarDivision();
    restaurarCampoEditor(texto,sesion.posicion(ruta));
    persistirVista();
    mensaje=formato.editable ? "" : "Este archivo mezcla finales de línea y se muestra en solo lectura.";
    return true;
  } catch(e) {
    if(e instanceof ArchivoNoTextualError) {
      // Selección válida de un archivo no editable, no fallo de lectura.
      // Ocultar la superficie de texto sin cerrar ni descartar documentos.
      if(!vistaEnLinea.hidden)limpiarDiseno();
      ruta=null;formato=null;antesEdicion=null;
      texto.hidden=true;texto.value="";
      selector.value=nueva.rel;
      mensaje=e.message;
      return false;
    }
    mensaje="No se pudo abrir el archivo."+(e?.message ? " "+e.message : "");
    if(ruta)selector.value=opcionesArchivo.get(ruta).rel;
    else selector.selectedIndex=-1;
    // El estado de conflicto tiene precedencia en la barra general.
    if(conflicto())aviso(mensaje);
  }
  finally {
    trabajando=false; estadoUI();
    // Deshabilitar temporalmente un select puede desenfocarlo en Chromium.
    // No recuperar el foco si el usuario ya lo movió a otro control.
    if(focoSelector&&document.activeElement===document.body&&!selector.disabled)
      selector.focus({preventScroll:true});
  }
}

const botonBuscarTexto=el("buscar-texto-copia"), dialogoBuscarTexto=el("dialogo-buscar-texto-copia");
const consultaTexto=el("consulta-texto-copia"), estadoBuscarTexto=el("estado-buscar-texto-copia");
const resultadosTexto=el("resultados-texto-copia");
let busquedaTexto=null, navegandoDesdeBusqueda=false, indiceTexto=null, revisionBusqueda=null;
const panelLote=el("reemplazo-lote-copia"), valorLote=el("valor-lote-copia");
const previsualizarLote=el("previsualizar-lote-copia"), aplicarLote=el("aplicar-lote-copia");
const estadoLote=el("estado-lote-copia"), previewLote=el("preview-lote-copia");
const listaLote=el("cambios-lote-copia"), botonDeshacerLote=el("deshacer-lote-copia");
let propuestaLote=null, ticketLote=null, operacionLote=null, marcas=[], originalesLote=new Map();
function limpiarLote() {
  operacionLote=null; propuestaLote=null;
  previewLote.hidden=true; listaLote.replaceChildren(); estadoLote.textContent="";
  aplicarLote.disabled=false;
  previsualizarLote.disabled=!marcas.some(({check})=>check.checked);
}
function reiniciarLote() {
  marcas=[]; originalesLote=new Map(); revisionBusqueda=null; panelLote.hidden=true; valorLote.value="";
  limpiarLote();
}
function ejecutarEnLote(rutas,usar) {
  if(esProveedorFixture())return archivosCopia.conLoteBusqueda(rutas,revisionBusqueda,usar);
  return documentos.conInstantaneaGuardada(rutas,
    tarea=>navigator.locks.request(archivosCopia.contexto.candado,{mode:"shared"},tarea),usar);
}
function documentoMezclado(guardarDisco,r) {
  const doc=documentos.estado(r), guardado=guardarDisco(r);
  if (!guardado || (doc && (doc.sucio || doc.revision!==guardado.revision || doc.texto!==guardado.texto ||
    ["guardando","conflicto"].includes(documentos.estadoAutoguardado(r).estado)))) return null;
  return guardado;
}
function pintarPropuestaLote(p) {
  for (const c of p.cambios) {
    const item=document.createElement("li"), titulo=document.createElement("strong");
    titulo.textContent=opcionesArchivo.get(c.ruta).rel;
    item.append(titulo);
    for (const f of c.fragmentos) {
      const x=marcas.find(m=>m.x.ruta===c.ruta && m.x.indice===f.indice).x;
      const i=f.indice-x.contextoInicio;
      const antes=document.createElement("pre"), despues=document.createElement("pre");
      antes.textContent="− "+x.contexto;
      despues.textContent="+ "+x.contexto.slice(0,i)+f.despues+x.contexto.slice(i+f.antes.length);
      item.append(antes,despues);
    }
    listaLote.append(item);
  }
  previewLote.hidden=false;
}
valorLote.addEventListener("input",limpiarLote);
previsualizarLote.addEventListener("click",async()=>{
  limpiarLote();
  if (trabajando || previsualizarLote.disabled || !dialogoBuscarTexto.open) return;
  const coincidencias=marcas.filter(({check})=>check.checked).map(({x})=>x);
  const rutas=[...new Set(coincidencias.map(c=>c.ruta))], reemplazo=valorLote.value, buscar=consultaTexto.value;
  if (rutas.length>16) {estadoLote.textContent="Selecciona 16 archivos o menos.";return;}
  const token=operacionLote={};
  previsualizarLote.disabled=true;
  estadoLote.textContent="Comprobando archivos…";
  try {
    await ejecutarEnLote(rutas,leer=>{
      if (operacionLote!==token || !dialogoBuscarTexto.open) return;
      propuestaLote=previsualizarReemplazoGuardado({
        raiz:archivosCopia.contexto.rutas.raiz,buscar,reemplazo,coincidencias,
        leerDocumento:r=>{
          const doc=documentoMezclado(leer,r);
          return doc?.texto===originalesLote.get(r) ? doc : null;
        },
      });
      pintarPropuestaLote(propuestaLote);
      estadoLote.textContent=propuestaLote.coincidencias+" coincidencias en "+rutas.length+
        " archivos. No se sobrescribe el disco: revisa los cambios antes de guardar.";
    });
  } catch {
    if (operacionLote===token && dialogoBuscarTexto.open) estadoLote.textContent=
      "No se pudo preparar el lote. Repite la búsqueda y selecciona archivos guardados, sin conflictos y dentro de los límites.";
  } finally {
    if (operacionLote===token) previsualizarLote.disabled=false;
  }
});
aplicarLote.addEventListener("click",async()=>{
  const p=propuestaLote;
  if (!p || trabajando || !dialogoBuscarTexto.open || aplicarLote.disabled) return;
  const token=operacionLote={};
  aplicarLote.disabled=true; previsualizarLote.disabled=true;
  try {
    await ejecutarEnLote(p.cambios.map(c=>c.ruta),leer=>{
      if (operacionLote!==token || !dialogoBuscarTexto.open || propuestaLote!==p) return;
      if (!verificarPrevisualizacionReemplazo(p,archivosCopia.contexto.rutas.raiz,
        r=>documentoMezclado(leer,r))) throw new Error("Lote caducado");
      const ticket=documentos.aplicarLoteBorradores(p.cambios);
      if (!ticket) throw new Error("Lote caducado");
      ticketLote=ticket;
      navegandoDesdeBusqueda=true;
      dialogoBuscarTexto.close();
      if (!ruta) void abrir(documentos.activa());
      else {
        actualizarContenido();
        const doc=actual();
        if (doc && p.cambios.some(c=>c.ruta===ruta))
          restaurarCampoEditor(texto,posicionVisibleDe(doc));
      }
      persistirVista();
      mensaje="Reemplazo aplicado a "+ticket.archivos+" borradores. No se guardó ningún archivo.";
      estadoUI();
      if (!texto.hidden) plegado.enfocar();
    });
  } catch {
    if (operacionLote===token && dialogoBuscarTexto.open) {
      limpiarLote();
      estadoLote.textContent="La vista previa caducó. No se cambió ningún borrador.";
    }
  }
});
botonDeshacerLote.addEventListener("click",()=>{
  if (trabajando || componiendo || !documentos.deshacerLoteBorradores(ticketLote)) return;
  ticketLote=null;
  actualizarContenido();
  const doc=actual();
  if (doc && !texto.hidden) restaurarCampoEditor(texto,posicionVisibleDe(doc));
  mensaje="Se deshizo el reemplazo en todos sus borradores.";
  estadoUI();
  (texto.hidden ? botonBuscarTexto : texto).focus({preventScroll:true});
});
function detenerBusquedaTexto() {busquedaTexto?.abort();busquedaTexto=null;}
botonBuscarTexto.addEventListener("click",()=>{
  if (botonBuscarTexto.disabled || document.querySelector("dialog[open]")) return;
  navegandoDesdeBusqueda=false;
  reiniciarLote();
  consultaTexto.value="";
  resultadosTexto.replaceChildren();
  estadoBuscarTexto.textContent="";
  dialogoBuscarTexto.showModal();
});
el("cerrar-buscar-texto-copia").addEventListener("click",()=>dialogoBuscarTexto.close());
dialogoBuscarTexto.addEventListener("keydown",e=>{
  if (e.key!=="Escape" || e.isComposing || e.keyCode===229) return;
  e.preventDefault();
  dialogoBuscarTexto.close();
});
dialogoBuscarTexto.addEventListener("close",()=>{
  if (dialogoBuscarTexto.open) return;
  detenerBusquedaTexto();
  reiniciarLote();
  if (!navegandoDesdeBusqueda) botonBuscarTexto.focus({preventScroll:true});
});
consultaTexto.addEventListener("input",()=>{
  detenerBusquedaTexto();
  reiniciarLote();
  resultadosTexto.replaceChildren();
  estadoBuscarTexto.textContent="";
});
el("form-buscar-texto-copia").addEventListener("submit",async e=>{
  e.preventDefault();
  if (!dialogoBuscarTexto.open || trabajando) return;
  detenerBusquedaTexto();
  const control=busquedaTexto=new AbortController(), signal=control.signal;
  const buscar=consultaTexto.value;
  reiniciarLote();
  resultadosTexto.replaceChildren();
  estadoBuscarTexto.textContent="Buscando…";
  try {
    // Releer el inventario una vez; el adaptador lleva el ámbito UUID y no devuelve raíces ajenas.
    const r=await archivosCopia.conLecturaBusqueda(async(lista,leer,revision)=>{
      signal.throwIfAborted();
      if(esProveedorFixture()&&lista.some(rel=>!opcionesArchivo.has(archivosCopia.ruta(rel))))throw Error("Actualiza el inventario del editor.");
      const entradas=lista.filter(rel=>!esPng(rel)).map(rel=>({rel,ruta:archivosCopia.ruta(rel)}))
        .filter(e=>opcionesArchivo.has(e.ruta));
      return {...await buscarTextoGuardado(entradas,buscar,leer,signal,indiceTexto),revision};
    },signal);
    if (control!==busquedaTexto || !dialogoBuscarTexto.open) return;
    const fila=document.createDocumentFragment();
    originalesLote=r.originales; revisionBusqueda=r.revision??null;
    for (const x of r.resultados) {
      const item=document.createElement("li"), boton=document.createElement("button");
      boton.type="button";
      boton.textContent=x.rel+":"+x.linea;
      const contexto=document.createElement("span");
      contexto.textContent=x.extracto;
      boton.append(contexto);
      const check=document.createElement("input");
      check.type="checkbox";
      if(esProveedorFixture()&&x.rel==="AndroidManifest.xml"){check.disabled=true;check.title="Manifest de sólo lectura en el laboratorio.";}
      check.setAttribute("aria-label","Marcar "+x.rel+":"+x.linea+" (posición "+(x.indice+1)+")");
      check.addEventListener("change",limpiarLote);
      marcas.push({x,check});
      item.append(check,boton);fila.append(item);
      boton.addEventListener("click",async()=>{
        const entrada=opcionesArchivo.get(x.ruta);
        if (trabajando || !entrada || !dialogoBuscarTexto.open) return;
        const rev=revisionBusqueda;
        if(esProveedorFixture()){
          let vigente=false;
          try{vigente=await archivosCopia.validarRevisionBusqueda(rev);}catch{}
          if(!dialogoBuscarTexto.open||revisionBusqueda!==rev||control!==busquedaTexto)return;
          if(!vigente){reiniciarLote();resultadosTexto.replaceChildren();estadoBuscarTexto.textContent="La revisión cambió. Repite la búsqueda.";return;}
        }
        navegandoDesdeBusqueda=true;
        dialogoBuscarTexto.close();
        const abierto=x.ruta===ruta || await abrir(x.ruta);
        let vigente=true;
        if(esProveedorFixture())try{vigente=await archivosCopia.validarRevisionBusqueda(rev);}catch{vigente=false;}
        if (abierto && vigente && ruta===x.ruta && coincidenciaSigueVisible(texto.value,x)) llevarEditorA(x.indice,x.indice+x.buscar.length);
        else {
          mensaje=abierto ? "La coincidencia cambió. Guarda el archivo y repite la búsqueda." : "No se pudo abrir esa coincidencia.";
          estadoUI();
          (abierto ? texto : botonBuscarTexto).focus({preventScroll:true});
        }
      });
    }
    resultadosTexto.append(fila);
    panelLote.hidden=!r.resultados.length;
    estadoBuscarTexto.textContent=r.resultados.length+" coincidencias."
      +(r.omitidos?" Archivos no legibles: "+r.omitidos+".":"")
      +(r.limite?" Se alcanzó un límite de búsqueda.":"");
  } catch(e) {
    if (control===busquedaTexto && dialogoBuscarTexto.open) estadoBuscarTexto.textContent=
      e instanceof TypeError ? "Escribe entre 1 y 120 caracteres en una sola línea." : esProveedorFixture()&&e.message==="Actualiza el inventario del editor." ? "Reabre el proyecto para actualizar el inventario." : "No se pudieron consultar los archivos.";
  }
});
// Reutiliza la captura del proyecto y el lote de DocumentStore. Captura también
// los archivos no modificados: una nueva definición/ref en otra pestaña torna
// obsoleta la propuesta. No se toman candados anidados.
const botonRenombre=el("renombrar-recurso-copia"), dialogoRenombre=el("dialogo-renombre-copia");
const formRenombre=el("form-renombre-copia"), tipoRenombre=el("tipo-renombre-copia");
const anteriorRenombre=el("anterior-renombre-copia"), nuevoRenombre=el("nuevo-renombre-copia");
const revisarRenombre=el("revisar-renombre-copia"), aplicarRenombre=el("aplicar-renombre-copia");
const estadoRenombre=el("estado-renombre-copia"), previewRenombre=el("preview-renombre-copia");
const cambiosRenombre=el("cambios-renombre-copia");
let operacionRenombre=null, propuestaRenombre=null, revisionRenombre=null, renombreAplicado=false;
function invalidarRenombre() {
  operacionRenombre?.abort();operacionRenombre=null;propuestaRenombre=null;revisionRenombre=null;
  previewRenombre.hidden=true;cambiosRenombre.replaceChildren();
  revisarRenombre.disabled=false;aplicarRenombre.disabled=false;
}
function puedeRenombrar() {
  return !trabajando&&!restaurando&&!componiendo&&!plegado.componiendo&&!documentosPendientes().length;
}
async function capturarRenombre(usar,signal) {
  if(!puedeRenombrar())throw Error("Guarda o resuelve todos los borradores antes de renombrar.");
  return archivosCopia.conLecturaBusqueda(async(lista,leer,revision)=>{
    if(esProveedorFixture()&&lista.some(rel=>!opcionesArchivo.has(archivosCopia.ruta(rel))))throw Error("Reabre el proyecto para actualizar el inventario.");
    const documentosGuardados=[], decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    let total=0;
    for(const rel of rutasParaRenombreXml(lista)) {
      signal.throwIfAborted();
      const r=archivosCopia.ruta(rel), leido=await leer(r,signal);
      if(!leido?.bytes)throw Error("Archivo no legible: "+rel);
      if((total+=leido.bytes.byteLength)>4*1024*1024)throw Error("Inventario XML/código supera 4 MiB.");
      documentosGuardados.push({rel,texto:decoder.decode(leido.bytes)});
    }
    signal.throwIfAborted();
    if(!puedeRenombrar())throw Error("Un borrador o conflicto apareció. Repite la revisión.");
    return usar(documentosGuardados,revision);
  },signal);
}
function pintarRenombre(plan) {
  for(const c of plan.cambios) {
    const li=document.createElement("li"), titulo=document.createElement("strong");
    titulo.textContent=c.rel;li.append(titulo);
    for(const f of c.fragmentos) {
      const antes=document.createElement("pre"), despues=document.createElement("pre");
      const izq=c.antes.slice(Math.max(0,f.inicio-40),f.inicio);
      const der=c.antes.slice(f.fin, f.fin+40);
      antes.textContent="− "+izq+f.antes+der;
      despues.textContent="+ "+izq+f.despues+der;
      li.append(antes,despues);
    }
    cambiosRenombre.append(li);
  }
  previewRenombre.hidden=false;
}
botonRenombre.addEventListener("click",()=>{
  if(botonRenombre.disabled||document.querySelector("dialog[open]"))return;
  invalidarRenombre();renombreAplicado=false;formRenombre.reset();estadoRenombre.textContent="";
  dialogoRenombre.showModal();
});
el("cerrar-renombre-copia").addEventListener("click",()=>dialogoRenombre.close());
dialogoRenombre.addEventListener("close",()=>{
  if(dialogoRenombre.open)return;
  invalidarRenombre();
  if(!renombreAplicado)botonRenombre.focus({preventScroll:true});
});
formRenombre.addEventListener("input",()=>{invalidarRenombre();estadoRenombre.textContent="";});
formRenombre.addEventListener("submit",async e=>{
  e.preventDefault();invalidarRenombre();
  if(!dialogoRenombre.open)return;
  const control=operacionRenombre=new AbortController(),signal=control.signal;
  const tipo=tipoRenombre.value,anterior=anteriorRenombre.value,nuevo=nuevoRenombre.value;
  revisarRenombre.disabled=true;estadoRenombre.textContent="Revisando inventario guardado…";
  try {
    const {plan:p,revision}=await capturarRenombre((docs,revision)=>({revision,plan:previsualizarRenombreXml({
      raiz:archivosCopia.contexto.rutas.raiz,tipo,anterior,nuevo,documentos:docs,
    })}),signal);
    if(signal.aborted||operacionRenombre!==control||!dialogoRenombre.open)return;
    if(esProveedorFixture()&&p.cambios.some(c=>/^(?:src\/main\/)?AndroidManifest\.xml$/.test(c.rel)))
      throw Error("El renombre afecta al manifiesto de sólo lectura en el laboratorio.");
    propuestaRenombre=p;revisionRenombre=revision??null;pintarRenombre(p);
    estadoRenombre.textContent=p.coincidencias+" cambios en "+p.cambios.length+
      " archivos. Revisa los cambios literales; no se resolverá código Java ni se guardará el disco.";
  }catch(e){
    if(!signal.aborted&&dialogoRenombre.open)estadoRenombre.textContent=e?.message||"No se pudo revisar el renombre.";
  }finally{if(operacionRenombre===control)revisarRenombre.disabled=false;}
});
aplicarRenombre.addEventListener("click",async()=>{
  const p=propuestaRenombre;if(!p||!dialogoRenombre.open||aplicarRenombre.disabled)return;
  const revision=revisionRenombre;
  const control=operacionRenombre=new AbortController(),signal=control.signal;
  aplicarRenombre.disabled=true;revisarRenombre.disabled=true;
  estadoRenombre.textContent="Revalidando inventario y archivos…";
  try {
    const vigente=()=>!signal.aborted&&operacionRenombre===control&&dialogoRenombre.open&&propuestaRenombre===p&&puedeRenombrar();
    const validar=(docs,revisionActual)=>{
      if(!vigente()||!verificarRenombreXml(p,archivosCopia.contexto.rutas.raiz,docs)||
        (esProveedorFixture()&&revisionActual!==revision))throw Error("Vista previa obsoleta.");
      if(p.cambios.some(c=>!opcionesArchivo.has(c.ruta)))throw Error("Actualiza el inventario del editor.");
    };
    const aplicar=leer=>{
      if(!vigente())throw Error("Vista previa obsoleta.");
      const lote=p.cambios.map(c=>{
        const d=documentoMezclado(leer,c.ruta);
        if(!d||d.texto!==c.antes)throw Error("Archivo obsoleto o en conflicto.");
        return {...c,revision:d.revision};
      });
      const ticket=documentos.aplicarLoteBorradores(lote);
      if(!ticket)throw Error("No se pudo aplicar el lote completo.");
      ticketLote=ticket;renombreAplicado=true;dialogoRenombre.close();
      if(!ruta)void abrir(documentos.activa());
      else {
        actualizarContenido();
        const doc=actual();
        if(doc&&p.cambios.some(c=>c.ruta===ruta))restaurarCampoEditor(texto,posicionVisibleDe(doc));
      }
      persistirVista();mensaje="Renombre aplicado a "+ticket.archivos+" borradores. No se guardó ningún archivo.";
      estadoUI();if(!texto.hidden)plegado.enfocar();
    };
    const rutas=p.cambios.map(c=>c.ruta);
    if(esProveedorFixture()){
      // El lector snapshot no retiene un candado: validar primero su captura
      // completa. Tras salir de la lectura, el lease documentos→catálogo
      // revalida exactamente esa revisión (también los archivos no editados).
      // No ejecutar efectos sobre borradores dentro de la lectura.
      await capturarRenombre(validar,signal);
      if(!vigente())throw Error("Vista previa obsoleta.");
      await archivosCopia.conLoteBusqueda(rutas,revision,aplicar);
    }else{
      // En OPFS la captura conserva el candado compartido.
      await capturarRenombre(async(docs,revisionActual)=>{
        validar(docs,revisionActual);
        await documentos.conInstantaneaGuardada(rutas,tarea=>tarea(),aplicar);
      },signal);
    }
  }catch {
    if(!signal.aborted&&dialogoRenombre.open&&operacionRenombre===control){
      invalidarRenombre();estadoRenombre.textContent="La revisión caducó o no se puede aplicar. No se cambió ningún borrador.";
    }
  }finally{if(operacionRenombre===control){aplicarRenombre.disabled=false;revisarRenombre.disabled=false;}}
});
const busquedaArchivos=montarBuscadorArchivos({
  vista,boton:rapido,buscador,consulta,resultados,resumenBusqueda,cancelar:el("cancelar-buscador-archivos"),
  buscar:q=>inventario.buscar(q),
  async abrirEntrada(archivo,origen) {
    if(esPng(archivo.ruta)) {void abrir(archivo.ruta,origen);return true;}
    if(archivo.ruta!==ruta && !await abrir(archivo.ruta)) return false;
    plegado.enfocar();
    return true;
  },
});

const ladosEspaciado=[["Left","izquierdo"],["Top","superior"],["Right","derecho"],["Bottom","inferior"]];
const PROPIEDADES_EDITABLES=new Map([
  ["android:layout_width",{nombre:"Ancho",aplicar:"Aplicar ancho"}],
  ["android:layout_height",{nombre:"Altura",aplicar:"Aplicar altura",femenina:true}],
  ["android:text",{nombre:"Texto",aplicar:"Aplicar texto"}],
  ["android:background",{nombre:"Fondo",aplicar:"Aplicar fondo"}],
  ["android:textColor",{nombre:"Color del texto",aplicar:"Aplicar color del texto"}],
  ["android:textSize",{nombre:"Tamaño del texto",aplicar:"Aplicar tamaño del texto"}],
  ["android:textStyle",{nombre:"Estilo del texto",aplicar:"Aplicar estilo del texto"}],
  ["android:visibility",{nombre:"Visibilidad",aplicar:"Aplicar visibilidad",femenina:true}],
  ["android:src",{nombre:"Imagen",aplicar:"Aplicar imagen",femenina:true}],
  ["android:hint",{nombre:"Pista",aplicar:"Aplicar pista",femenina:true}],
  ["android:orientation",{nombre:"Orientación",aplicar:"Aplicar orientación",femenina:true}],
  ["android:padding",{nombre:"Relleno",aplicar:"Aplicar relleno",valida:n=>contenedorGeometria(n.nombre)}],
  ["android:layout_margin",{nombre:"Margen",aplicar:"Aplicar margen",valida:n=>contenedorGeometria(n.tipoPadre)}],
  ...ladosEspaciado.flatMap(([lado,etiqueta])=>[
    ["android:padding"+lado,{nombre:"Relleno "+etiqueta,aplicar:"Aplicar relleno "+etiqueta,
      valida:n=>contenedorGeometria(n.nombre)}],
    ["android:layout_margin"+lado,{nombre:"Margen "+etiqueta,aplicar:"Aplicar margen "+etiqueta,
      valida:n=>contenedorGeometria(n.tipoPadre)}],
  ]),
  ...[["Horizontal","horizontal"],["Vertical","vertical"]].flatMap(([eje,etiqueta])=>[
    ["android:padding"+eje,{nombre:"Relleno "+etiqueta,aplicar:"Aplicar relleno "+etiqueta,
      valida:n=>contenedorGeometria(n.nombre)}],
    ["android:layout_margin"+eje,{nombre:"Margen "+etiqueta,aplicar:"Aplicar margen "+etiqueta,
      valida:n=>contenedorGeometria(n.tipoPadre)}],
  ]),
  ["android:layoutDirection",{nombre:"Dirección del layout",aplicar:"Aplicar dirección del layout",femenina:true}],
  ...[["Start","inicio"],["End","fin"]].flatMap(([lado,etiqueta])=>[
    ["android:padding"+lado,{nombre:"Relleno de "+etiqueta,aplicar:"Aplicar relleno de "+etiqueta,
      valida:n=>contenedorGeometria(n.nombre)||/^(TextView|AppCompatTextView|MaterialTextView)$/.test(n.nombre)}],
    ["android:layout_margin"+lado,{nombre:"Margen de "+etiqueta,aplicar:"Aplicar margen de "+etiqueta,
      valida:n=>contenedorGeometria(n.tipoPadre)}],
  ]),
  ["android:textDirection",{nombre:"Dirección del párrafo",aplicar:"Aplicar dirección del párrafo",femenina:true}],
  ["android:textAlignment",{nombre:"Alineación del texto",aplicar:"Aplicar alineación del texto",femenina:true}],
  ["android:layout_weight",{nombre:"Peso",aplicar:"Aplicar peso",valida:n=>n.tipoPadre==="LinearLayout"}],
  ["android:gravity",{nombre:"Alineación del contenido",aplicar:"Aplicar alineación del contenido",
    femenina:true,valida:n=>n.nombre==="LinearLayout"}],
  ["android:layout_gravity",{nombre:"Alineación en el contenedor",aplicar:"Aplicar alineación en el contenedor",
    femenina:true,valida:n=>contenedorGeometria(n.tipoPadre)}],
]);
const contenedorGeometria=nombre=>nombre==="LinearLayout" || nombre==="FrameLayout";
function propiedadActual() {
  return seleccionAncho?.permitidas.find(p=>p.nombre===propiedadLayout.value);
}
function cargarRecursosPropiedad(p) {
  const tipo=tiposReferencia.get(p?.tipo);
  const mapa=tipo && ultimaVistaDiseno?.recursos?.resultado?.[tipo[1]];
  const refs=p?.soloQuitar ? [] : p?.nombre==="android:src" && seleccionAncho
    ? referenciasPngBase(seleccionAncho.rel,inventario.listar())
    : Object.keys(mapa??{}).filter(n=>p.tipo!=="medida" || /^\d+(?:\.\d+)?\s*(?:dip|dp|sp|px|pt|in|mm)$/.test(mapa[n])).sort().map(n=>"@"+tipo[0]+"/"+n);
  grupoRecurso.hidden=!refs.length;
  recursoPropiedad.replaceChildren(new Option("Elegir referencia…",""),
    ...refs.map(ref=>new Option(ref,ref)));
}
function cargarCampoPropiedad() {
  const p=propiedadActual(), ui=PROPIEDADES_EDITABLES.get(p?.nombre);
  campoAncho.value=seleccionAncho?.valores[p?.nombre]??"";
  if (ui) {
    etiquetaValor.textContent=ui.nombre+" del componente";
    botonAncho.textContent=ui.aplicar;
    ayudaPropiedad.textContent=p.tipo==="texto"
      ? "Texto literal o @string/nombre. Vacío quita el atributo del XML."
      : p.tipo==="gravedad"
        ? "Ejemplos: center, top|left o bottom|right. Se aplica al borrador. La vista no admite fill ni clip."
        : p.ayuda+". Se aplica al borrador."+
          (p.nombre==="android:padding" || p.nombre==="android:layout_margin"
            ? " Quita el valor general si quieres editar cada lado por separado." : "");
  }
  cargarRecursosPropiedad(p);
  propiedadSiCambia(panelImportarPng,"hidden",p?.nombre!=="android:src" || !importarPngDisponible());
  nombrePng.value="";
  estadoPng.textContent="";
  const a=ultimoAvisoPropiedad;
  estadoAncho.textContent=a&&seleccionAncho?.rel===a.rel&&seleccionAncho.xml===a.xml&&
    seleccionAncho.revision===a.revision&&seleccionAncho.ruta.join(".")===a.ruta&&p?.nombre===a.propiedad?a.mensaje:"";
}
function seleccionEditable(s) {
  const doc=actual();
  return !!(s && disenoVisible() && !abriendoLayout && !trabajando && !restaurando &&
    !componiendo && !componiendoAncho && formato?.editable && !conflicto() &&
    s.rel===layoutActivo() && s.rel===layouts.value && s.xml===doc?.texto && s.revision===doc?.revision &&
    (!esProveedorFixture() || proveedorEditor.capacidades?.disenoPropiedades===true &&
      ultimaVistaDiseno?.snapshotValido===true && formato.textoExacto(texto.value)===s.xml));
}
const importarPngDisponible=()=>!esProveedorFixture()||proveedorEditor.capacidades?.importarPng===true;
const estructuraDisponible=()=>!esProveedorFixture()||proveedorEditor.capacidades?.disenoEstructura===true;
function sincronizarAncho() {
  const editando=validandoDiseno||esProveedorFixture()&&importandoPng;
  // estadoUI también se ejecuta al alternar pestañas con el inspector cerrado.
  // Mantener los mismos guardas, sin reescribir atributos/ayuda idénticos.
  propiedadSiCambia(irXmlDiseno,"disabled",editando||componiendoAncho||!inspector.seleccionado||!contextoSeleccionDiseno());
  propiedadSiCambia(botonAncho,"disabled",editando || !propiedadActual() || !seleccionEditable(seleccionAncho));
  const pngDeshabilitado=!importarPngDisponible() || botonAncho.disabled || importandoPng;
  propiedadSiCambia(nombrePng,"disabled",pngDeshabilitado);
  propiedadSiCambia(botonImportarPng,"disabled",pngDeshabilitado);
  const paletaDeshabilitada=editando||!seleccionEditable(seleccionPaleta);
  propiedadSiCambia(tipoComponente,"disabled",paletaDeshabilitada);
  propiedadSiCambia(botonPaleta,"disabled",paletaDeshabilitada);
  propiedadSiCambia(formRaiz,"hidden",!seleccionRaiz);
  propiedadSiCambia(tipoRaiz,"disabled",editando||!seleccionEditable(seleccionRaiz));
  propiedadSiCambia(botonRaiz,"disabled",tipoRaiz.disabled || tipoRaiz.value===seleccionRaiz?.nombre);
  propiedadSiCambia(grupoOrden,"hidden",!seleccionOrden);
  const ordenVigente=!editando&&seleccionEditable(seleccionOrden);
  propiedadSiCambia(subirComponente,"disabled",!ordenVigente || !seleccionOrden.puedeSubir);
  propiedadSiCambia(bajarComponente,"disabled",!ordenVigente || !seleccionOrden.puedeBajar);
  propiedadSiCambia(grupoQuitar,"hidden",!seleccionQuitar);
  propiedadSiCambia(quitarComponente,"disabled",editando||!seleccionEditable(seleccionQuitar));
  if (quitarComponente.disabled || seleccionQuitar!==solicitudQuitar) ocultarConfirmarQuitar();
  propiedadSiCambia(ayudaPaleta,"textContent",!estructuraDisponible()?"El laboratorio permite editar propiedades del borrador; la estructura sigue deshabilitada.":seleccionPaleta
    ? "Se agrega al final del contenedor seleccionado, sin guardar."
    : "Selecciona un LinearLayout o FrameLayout con el espacio de nombres de Android.");
  propiedadSiCambia(propiedadLayout,"disabled",botonAncho.disabled);
  propiedadSiCambia(recursoPropiedad,"disabled",botonAncho.disabled || !!propiedadActual()?.soloQuitar);
  // No deshabilitar durante la composición del propio campo: perdería el IME.
  propiedadSiCambia(campoAncho,"readOnly",!componiendoAncho && botonAncho.disabled);
}

function fichaOrden(nodo) {
  const foto=ultimaVistaDiseno;
  return estructuraDisponible() && foto?.xml && (nodo?.puedeSubir || nodo?.puedeBajar)
    ? {rel:foto.rel,xml:foto.xml,revision:foto.revision,ruta:nodo.ruta,id:nodo.id,
        puedeSubir:nodo.puedeSubir,puedeBajar:nodo.puedeBajar} : null;
}
function mostrarAncho(nodo) {
  const foto=ultimaVistaDiseno;
  const props=nodo && foto?.xml && leerPropiedades(foto.xml,nodo.ruta);
  seleccionPaleta=estructuraDisponible() && nodo?.aceptaComponentes && foto?.xml
    ? {rel:foto.rel, xml:foto.xml, revision:foto.revision, ruta:nodo.ruta} : null;
  // El mutador canónico usa android:orientation literalmente. No lo invocar si
  // cambiaría de prefijo, o si dejaría una orientación en un marco autocerrado.
  const sinAlias=nodo?.atributos.every(([k])=>k==="android:orientation" || !/(^|:)orientation$/.test(k));
  const marcoAutocerradoInexacto=nodo?.autocierre && nodo.atributos.some(([k])=>k==="android:orientation");
  const anteriorRaiz=seleccionRaiz;
  seleccionRaiz=estructuraDisponible() && nodo?.ruta.length===0 && nodo.aceptaComponentes && sinAlias && !marcoAutocerradoInexacto && foto?.xml
    ? {rel:foto.rel,xml:foto.xml,revision:foto.revision,ruta:[],id:nodo.id,nombre:nodo.nombre} : null;
  if (seleccionRaiz && (anteriorRaiz?.xml!==foto.xml || anteriorRaiz?.rel!==foto.rel ||
      anteriorRaiz?.revision!==foto.revision)) tipoRaiz.value=nodo.nombre;
  seleccionOrden=fichaOrden(nodo);
  seleccionQuitar=estructuraDisponible() && nodo?.ruta.length && foto?.xml
    ? {rel:foto.rel,xml:foto.xml,revision:foto.revision,ruta:nodo.ruta,idPadre:nodo.idPadre,tieneHijos:nodo.tieneHijos}
    : null;
  const anterior=seleccionAncho;
  const permitidas=props?.ok ? [...PROPIEDADES_EDITABLES.keys()].flatMap(nombre=>{
    const p=props.propiedades.find(p=>p.nombre===nombre && (PROPIEDADES_EDITABLES.get(nombre).valida?.(nodo)??true));
    return p ? [p] : [];
  }) : [];
  const mismoNodo=!!(anterior && nodo && foto && anterior.rel===foto.rel && anterior.ruta.join(".")===nodo.ruta.join("."));
  seleccionAncho=permitidas.length ? {
    rel:foto.rel, xml:foto.xml, revision:foto.revision, ruta:nodo.ruta, permitidas, valores:props.valores,
  } : null;
  formAncho.hidden=!seleccionAncho;
  if (!seleccionAncho) {
    componiendoAncho=false;
    propiedadLayout.replaceChildren();
    cargarCampoPropiedad();
  } else if (!mismoNodo || anterior.xml!==foto.xml || anterior.revision!==foto.revision) {
    const previa=mismoNodo ? propiedadLayout.value : "";
    propiedadLayout.replaceChildren(...permitidas.map(p=>new Option(PROPIEDADES_EDITABLES.get(p.nombre).nombre,p.nombre)));
    propiedadLayout.value=permitidas.some(p=>p.nombre===previa) ? previa : permitidas[0].nombre;
    cargarCampoPropiedad();
  } else cargarRecursosPropiedad(propiedadActual());
  if(pngPorPreparar){
    const p=pngPorPreparar,s=seleccionAncho;
    pngPorPreparar=null;
    // La captura ya se repintó; sólo ofrecer la referencia a la misma
    // ficha de XML y propiedad. No aplicar ni guardar XML implícitamente.
    if(s&&p.rel===s.rel&&p.xml===s.xml&&p.revision===s.revision&&
      p.ruta===s.ruta.join(".")&&propiedadActual()?.nombre==="android:src"&&
      ultimaVistaDiseno?.snapshotValido===true&&referenciasPngBase(s.rel,inventario.listar()).includes(p.ref)){
      campoAncho.value=p.ref;estadoPng.textContent="PNG guardado. Pulsa Aplicar imagen para cambiar el borrador.";
    }
  }
  sincronizarAncho();
}
function ajustarSeleccion(original, nuevo, posicion) {
  let inicio=0, fin=original.length, finNuevo=nuevo.length;
  while(inicio<fin && inicio<finNuevo && original[inicio]===nuevo[inicio]) inicio++;
  while(fin>inicio && finNuevo>inicio && original[fin-1]===nuevo[finNuevo-1]) {fin--;finNuevo--;}
  const mover=i=>i<inicio ? i : i>=fin ? i+finNuevo-fin : inicio+Math.min(i-inicio,finNuevo-inicio);
  return {...posicion,inicio:mover(posicion.inicio),fin:mover(posicion.fin)};
}
function posicionVisibleDe(doc) {
  const visible=i=>formatoTexto(doc.texto.slice(0,i)).visible.length;
  return {inicio:visible(doc.seleccion[0]),fin:visible(doc.seleccion[1]),
    direccion:doc.direccion??"none",izquierda:doc.scroll[0],arriba:doc.scroll[1]};
}
function posicionExactaCon(fuente, campo, p) {
  const exacta=i=>fuente.textoExacto(campo.slice(0,i)).length;
  return {seleccion:[exacta(p.inicio),exacta(p.fin)],scroll:[p.izquierda,p.arriba],direccion:p.direccion??"none"};
}
propiedadLayout.addEventListener("change",()=>{ultimoAvisoPropiedad=null;pngPorPreparar=null;cargarCampoPropiedad();sincronizarAncho();});
recursoPropiedad.addEventListener("change",()=>{
  const seleccion=recursoPropiedad.value;
  if (seleccion && seleccionEditable(seleccionAncho) && !recursoPropiedad.disabled &&
      (propiedadActual()?.nombre==="android:src"
        ? referenciasPngBase(seleccionAncho.rel,inventario.listar()).includes(seleccion)
        : ultimaVistaDiseno?.recursos===lectorValores?.obtener(seleccionAncho.rel))) {
    campoAncho.value=seleccion;
    estadoAncho.textContent="Referencia preparada. Pulsa Aplicar para cambiar el borrador.";
  }
  recursoPropiedad.value="";
});
botonImportarPng.addEventListener("click",()=>{
  if (botonImportarPng.disabled || panelImportarPng.hidden) return;
  if(esProveedorFixture()){
    intentoPng={seleccion:seleccionAncho,vista:ultimaVistaDiseno?.recursos?.vista,doc:actual(),nombre:nombrePng.value.trim()};
  }
  archivoPng.value="";
  archivoPng.click();
});
archivoPng.addEventListener("cancel",()=>{intentoPng=null;});
archivoPng.addEventListener("change",async()=>{
  const f=archivoPng.files?.[0], seleccion=seleccionAncho;
  const intento=intentoPng;intentoPng=null;
  if (!f || botonImportarPng.disabled || panelImportarPng.hidden) return;
  const nombre=nombrePng.value.trim();
  if(esProveedorFixture()&&(!intento||intento.seleccion!==seleccion||intento.nombre!==nombre||
    intento.vista!==ultimaVistaDiseno?.recursos?.vista))return;
  const vigente=()=>seleccionAncho===seleccion && seleccionEditable(seleccion) && propiedadActual()?.nombre==="android:src" &&
    (!esProveedorFixture()||intento.vista===ultimaVistaDiseno?.recursos?.vista && nombrePng.value.trim()===nombre);
  importandoPng=true;sincronizarAncho();estadoPng.textContent="Importando PNG…";
  try {
    const rel=await archivosCopia.importarPng(seleccion.rel,nombre,f,vigente,intento??undefined);
    if (!rel) return;
    const preparar=vigente();
    if(esProveedorFixture()&&preparar)pngPorPreparar={rel:seleccion.rel,xml:seleccion.xml,revision:seleccion.revision,ruta:seleccion.ruta.join("."),ref:"@drawable/"+nombre};
    incorporarArchivosNuevos([rel]);
    vigilanciaInventario?.publicar();
    if (!esProveedorFixture() && vigente()) {
      cargarRecursosPropiedad(propiedadActual());
      campoAncho.value="@drawable/"+nombre;
      estadoPng.textContent="PNG guardado. Pulsa Aplicar imagen para cambiar el borrador.";
    }
  } catch(e) {
    if (vigente()) {
      estadoPng.textContent=e?.message || "No se pudo importar el PNG.";
      if(esProveedorFixture()&&e?.message?.includes("revisión guardada cambió"))ultimaVistaDiseno.snapshotValido=false;
    }
  } finally { importandoPng=false;sincronizarAncho(); }
});
campoAncho.addEventListener("compositionstart",()=>{componiendoAncho=true;sincronizarAncho();});
campoAncho.addEventListener("compositionend",()=>{componiendoAncho=false;sincronizarAncho();});
campoAncho.addEventListener("keydown",e=>{
  if ((e.isComposing || e.keyCode===229 || componiendoAncho) && e.key==="Enter") e.preventDefault();
});
function aplicarCambioDiseno(xml) {
  const posicion=posicionCampoEditor(texto), antes=posicionExactaCon(formato,texto.value,posicion);
  const siguiente=formatoTexto(xml), nuevaPosicion=ajustarSeleccion(texto.value,siguiente.visible,posicion);
  antesEdicion=null;
  documentos.cambiarTexto(ruta,xml,{...posicionExactaCon(siguiente,siguiente.visible,nuevaPosicion),antes});
  actualizarContenido();
  restaurarCampoEditor(texto,nuevaPosicion);
  persistirVista();
  mensaje="";
  estadoUI();
  renovarDiseno();
}
// Propiedades y estructura comparten una única barrera de edición. OPFS
// conserva la ejecución síncrona existente; el snapshot v2 valida la
// revisión guardada bajo el lease antes de llamar al mismo mutador.
function editarDisenoVerificado(s,comprobar,aplicar,estado) {
  if(validandoDiseno||esProveedorFixture()&&importandoPng||!seleccionEditable(s)||!comprobar())return;
  if(!esProveedorFixture()){aplicar();return;}
  const foto=ultimaVistaDiseno,vista=foto?.recursos?.vista,doc=actual();
  validandoDiseno=true;
  sincronizarAncho();
  void (async()=>{
    try{
      if(!vista?.conEdicion)throw Error("No se pudo verificar el diseño.");
      await vista.conEdicion(doc,()=>{
        if(ultimaVistaDiseno!==foto||!seleccionEditable(s)||!comprobar())return;
        aplicar();
      });
    }catch(e){
      if(ultimaVistaDiseno===foto){foto.snapshotValido=false;estado.textContent=e?.message??"No se pudo verificar el diseño.";}
    }finally{validandoDiseno=false;sincronizarAncho();}
  })();
}
formAncho.addEventListener("submit",e=>{
  e.preventDefault();
  if (validandoDiseno || !propiedadActual() || !seleccionEditable(seleccionAncho)) return;
  const s=seleccionAncho;
  const propiedad=propiedadActual().nombre, ui=PROPIEDADES_EDITABLES.get(propiedad);
  const valor=campoAncho.value;
  editarDisenoVerificado(s,()=>seleccionAncho===s&&propiedadActual()?.nombre===propiedad&&campoAncho.value===valor,()=>{
    if (propiedadActual().tipo==="gravedad" && valor.split("|").some(p=>/^(?:fill|clip)(?:_|$)/.test(p.trim()))) {
      estadoAncho.textContent="La vista previa no admite fill ni clip. No se cambió el XML.";
      return;
    }
    const dimen=propiedadActual().tipo==="medida" && /^@dimen\/([A-Za-z_][A-Za-z0-9_]*)$/.exec(valor.trim());
    const valorDimen=dimen && ultimaVistaDiseno?.recursos?.resultado?.dimenes?.[dimen[1]];
    if (valor!==s.valores[propiedad] && typeof valorDimen==="string" && Number.parseFloat(valorDimen)<0) {
      estadoAncho.textContent="La medida no admite una referencia negativa. No se cambió el XML.";
      return;
    }
    const resultado=escribirPropiedad(s.xml,s.ruta,propiedad,valor);
    if (!resultado.ok) {estadoAncho.textContent=resultado.error;return;}
    if (!resultado.cambio) {estadoAncho.textContent=ui.nombre+": sin cambios.";return;}
    const mensajePropiedad=ui.nombre+(ui.femenina ? " aplicada" : " aplicado")+" al borrador. Aún no se ha guardado.";
    if(esProveedorFixture())ultimoAvisoPropiedad={rel:s.rel,xml:resultado.xml,revision:s.revision,ruta:s.ruta.join("."),propiedad,mensaje:mensajePropiedad};
    aplicarCambioDiseno(resultado.xml);
    estadoAncho.textContent=mensajePropiedad;
  },estadoAncho);
});
tipoRaiz.addEventListener("change",sincronizarAncho);
formRaiz.addEventListener("submit",e=>{
  e.preventDefault();
  const s=seleccionRaiz, tipo=tipoRaiz.value;
  if (!seleccionEditable(s) || !contenedorGeometria(tipo) || tipo===s.nombre) return;
  const conFoco=formRaiz.contains(document.activeElement);
  editarDisenoVerificado(s,()=>seleccionRaiz===s&&tipoRaiz.value===tipo,()=>{
    const resultado=cambiarTipoRaiz(formatoTexto(s.xml).visible,tipo);
    if (!resultado.ok) {estadoPaleta.textContent=resultado.error;return;}
    if (resultado.cambio) aplicarEstructura({...resultado,ruta:[]},s,s.id,formRaiz,
      "Contenedor raíz cambiado en el borrador. Aún no se ha guardado.",conFoco);
  },estadoPaleta);
});
formPaleta.addEventListener("submit",e=>{
  e.preventDefault();
  const s=seleccionPaleta, tipo=tipoComponente.value;
  if (!seleccionEditable(s) || !tiposPaleta.has(tipo)) return;
  const conFoco=formPaleta.contains(document.activeElement);
  editarDisenoVerificado(s,()=>seleccionPaleta===s&&tipoComponente.value===tipo,()=>{
    const resultado=insertarElemento(formatoTexto(s.xml).visible,{tipo,padre:s.ruta});
    if (!resultado.ok) {estadoPaleta.textContent=resultado.error;return;}
    aplicarEstructura(resultado,s,"@+id/"+resultado.id,formPaleta,
      tipo+" agregado al borrador. Aún no se ha guardado.",conFoco);
  },estadoPaleta);
});
function aplicarEstructura(resultado,seleccion,id,control,aviso,conFoco=control.contains(document.activeElement)) {
  const xml=formatoTexto(seleccion.xml).textoExacto(resultado.xml);
  seleccionNueva={rel:seleccion.rel,xml,ruta:resultado.ruta,id,
    enfocar:()=>conFoco && (control.contains(document.activeElement) || document.activeElement===document.body)};
  aplicarCambioDiseno(xml);
  estadoPaleta.textContent=aviso;
}
function moverComponente(delta) {
  const s=seleccionOrden;
  if (!seleccionEditable(s) || !(delta<0 ? s.puedeSubir : s.puedeBajar)) return;
  moverAIndice(s,s.ruta.at(-1)+delta,grupoOrden);
}
function moverAIndice(s,indice,control) {
  if (!seleccionEditable(s)) return;
  // El arrastre puede originarse en un nodo no seleccionado. El sello de
  // captura sigue ligado al mismo XML, ruta e identidad del render.
  const conFoco=control.contains(document.activeElement);
  editarDisenoVerificado(s,()=>control!==grupoOrden||seleccionOrden===s,()=>{
    const resultado=reordenarHijo(formatoTexto(s.xml).visible,s.ruta,indice);
    if (!resultado.ok) {estadoPaleta.textContent=resultado.error;return;}
    if (resultado.cambio) aplicarEstructura(resultado,s,s.id,control,"Orden cambiado en el borrador. Aún no se ha guardado.",conFoco);
  },estadoPaleta);
}
subirComponente.addEventListener("click",()=>moverComponente(-1));
bajarComponente.addEventListener("click",()=>moverComponente(1));

function ocultarConfirmarQuitar() {
  solicitudQuitar=null;
  propiedadSiCambia(confirmarQuitar,"hidden",true);
}
function quitarSeleccion(s,control) {
  if (s!==seleccionQuitar || !seleccionEditable(s)) return;
  const conFoco=control.contains(document.activeElement);
  editarDisenoVerificado(s,()=>s===seleccionQuitar,()=>{
    const resultado=borrarElemento(formatoTexto(s.xml).visible,s.ruta);
    if (!resultado.ok) {estadoPaleta.textContent=resultado.error;return;}
    aplicarEstructura(resultado,s,s.idPadre,control,"Componente quitado del borrador. Aún no se ha guardado.",conFoco);
  },estadoPaleta);
}
quitarComponente.addEventListener("click",()=>{
  const s=seleccionQuitar;
  if (validandoDiseno || !seleccionEditable(s)) return;
  if (!s.tieneHijos) {quitarSeleccion(s,grupoQuitar);return;}
  solicitudQuitar=s;
  confirmarQuitar.hidden=false;
  cancelarQuitar.focus();
});
aceptarQuitar.addEventListener("click",()=>quitarSeleccion(solicitudQuitar,confirmarQuitar));
cancelarQuitar.addEventListener("click",()=>{
  ocultarConfirmarQuitar();
  quitarComponente.focus({preventScroll:true});
});

// Un único búfer de tamaño fijo del pintor. Un intento fallido no toca
// el lienzo visible ni conserva un árbol editable de la versión anterior.
const lienzoAuxiliarDiseno=document.createElement("canvas");
const contornoDiseno=el("contorno-diseno-copia");
let enlaceXmlDiseno=null, seleccionXmlPendiente=null, teclaXmlDiseno=null, punteroXmlDiseno=null;
function contextoSeleccionDiseno(){
  const foto=ultimaVistaDiseno,doc=actual();
  return foto?.geometria && disenoVisible() && !abriendoLayout && !trabajando && !restaurando &&
    !componiendo && !plegado.componiendo && !conflicto() && foto.rel===layoutActivo() && foto.rel===layouts.value &&
    foto.xml===doc?.texto && foto.revision===doc?.revision && formato?.editable &&
    formato.textoExacto(texto.value)===foto.xml && foto.recursos===lectorValores?.obtener(foto.rel) &&
    (!esProveedorFixture()||foto.snapshotValido===true) ? foto : null;
}
function dibujarSeleccionDiseno(nodo){
  const r=nodo&&contextoSeleccionDiseno()?.geometria.rect(nodo.ruta);
  contornoDiseno.hidden=!r;
  if(r)Object.assign(contornoDiseno.style,{left:(100*r.x)+"%",top:(100*r.y)+"%",
    width:(100*r.ancho)+"%",height:(100*r.alto)+"%"});
}
function navegarXmlDiseno(nodo,{cerrar=false}={}){
  seleccionXmlPendiente=null;
  const foto=contextoSeleccionDiseno();
  if(!foto||!nodo||validandoDiseno||componiendoAncho||esProveedorFixture()&&importandoPng)return;
  const visible=i=>formatoTexto(foto.xml.slice(0,i)).visible.length;
  const enlace={rel:foto.rel,xml:foto.xml,revision:foto.revision,inicio:visible(nodo.desde),fin:visible(nodo.hasta)};
  if(diseno.open){
    enlaceXmlDiseno=enlace;
    if(cerrar)diseno.close();
  }else llevarEditorA(enlace.inicio,enlace.fin);
}
function seleccionDiseno(nodo,origen){
  mostrarAncho(nodo);
  dibujarSeleccionDiseno(nodo);
  // Selecting a component in the inspector only changes its property sheet.
  // Do not steal the source cursor (also used by the undo history) unless
  // the person explicitly selects the drawing or asks to navigate to XML.
  if(origen==="jerarquia"){enlaceXmlDiseno=null;seleccionXmlPendiente=null;}
  else if(origen==="lienzo")navegarXmlDiseno(nodo);
}
irXmlDiseno.addEventListener("click",()=>{
  if(!irXmlDiseno.disabled)navegarXmlDiseno(inspector.seleccionado,{cerrar:true});
});
lienzoDiseno.addEventListener("click",e=>{
  const foto=contextoSeleccionDiseno();
  if(!foto||lienzoDiseno.hidden||validandoDiseno||componiendoAncho||esProveedorFixture()&&importandoPng)return;
  const b=lienzoDiseno.getBoundingClientRect();
  const sx=b.width/lienzoDiseno.offsetWidth,sy=b.height/lienzoDiseno.offsetHeight;
  const x=(e.clientX-b.left-lienzoDiseno.clientLeft*sx)/(lienzoDiseno.clientWidth*sx);
  const y=(e.clientY-b.top-lienzoDiseno.clientTop*sy)/(lienzoDiseno.clientHeight*sy);
  const ruta=foto.geometria.golpe(x,y);
  if(!ruta)return;
  lienzoDiseno.focus({preventScroll:true});
  if(inspector.seleccionarRuta(ruta,"lienzo"))panelInspector.open=true;
});
function seleccionarDesdeXml(e){
  const tecla=e.type==="keyup", gesto=tecla?teclaXmlDiseno===e.code:punteroXmlDiseno===e.pointerId;
  if(tecla)teclaXmlDiseno=null;else punteroXmlDiseno=null;
  // Programmatic selection/focus when opening the split, undoing an edit or
  // restoring a tab isn't a navigation request. A source key/pointer
  // gesture is: if the frame hasn't caught up yet, retain only its exact
  // document intent until that same revision is painted.
  if(!gesto||!e.isTrusted||e.isComposing||e.keyCode===229||document.activeElement!==texto||
    diseno.open||!disenoVisible()||abriendoLayout||trabajando||restaurando||
    componiendo||plegado.componiendo||conflicto()||!formato?.editable)return;
  const doc=actual(),rel=layoutActivo();
  if(!doc||rel!==layouts.value||formato.textoExacto(texto.value)!==doc.texto)return;
  const posicion=formato.textoExacto(texto.value.slice(0,texto.selectionStart)).length;
  if(contextoSeleccionDiseno()){
    seleccionXmlPendiente=null;
    inspector.seleccionarPosicion(posicion);
  }else seleccionXmlPendiente={rel,xml:doc.texto,revision:doc.revision,posicion};
}
texto.addEventListener("keydown",e=>{if(e.isTrusted)teclaXmlDiseno=e.code;});
texto.addEventListener("pointerdown",e=>{if(e.isTrusted)punteroXmlDiseno=e.pointerId;});
for(const evento of ["keyup","pointerup"])texto.addEventListener(evento,seleccionarDesdeXml);
texto.addEventListener("pointercancel",()=>{punteroXmlDiseno=null;});
texto.addEventListener("blur",()=>{teclaXmlDiseno=null;punteroXmlDiseno=null;});
function aplicarSeleccionXmlPendiente(foto){
  const p=seleccionXmlPendiente;
  seleccionXmlPendiente=null;
  if(p&&p.rel===foto.rel&&p.xml===foto.xml&&p.revision===foto.revision&&
    document.activeElement===texto&&!diseno.open&&contextoSeleccionDiseno()===foto)
    inspector.seleccionarPosicion(p.posicion);
}
let rutaUltimoRenderDiseno=null;
function limpiarRenderDiseno() {
  rutaUltimoRenderDiseno=null;
  limpiarLienzoDiseno(lienzoDiseno);
  contornoDiseno.hidden=true;
  irXmlDiseno.disabled=true;
  lienzoDiseno.removeAttribute("aria-describedby");
}

function limpiarDiseno() {
  clearTimeout(timerDiseno);
  timerDiseno=null;
  limpiarRenderDiseno();
  ultimaVistaDiseno=null;
  enlaceXmlDiseno=null;seleccionXmlPendiente=null;
  seleccionNueva=null;ultimoAvisoPropiedad=null;pngPorPreparar=null;intentoPng=null;
  estadoPaleta.textContent="";
  inspector.mostrar(null);
  estadoDiseno.textContent="";
}

function actualizarModoDiseno() {
  const rel=layoutActivo(), esLayout=rutasLayout.has(rel);
  const mostrar=quiereDividida && marcoAmplio.matches &&
    (esLayout || trabajando && !vistaEnLinea.hidden) && !diseno.open;
  dividida.hidden=!marcoAmplio.matches;
  dividida.disabled=!esLayout || trabajando || restaurando || componiendo;
  dividida.setAttribute("aria-pressed",String(mostrar));
  codigo.setAttribute("aria-pressed",String(!mostrar));
  if (mostrar===vistaEnLinea.hidden) {
    const focoEnVista=vistaEnLinea.contains(document.activeElement);
    vistaEnLinea.hidden=!mostrar;
    superficieCodigo.classList.toggle("dividida",mostrar);
    main.classList.toggle("edicion-ancha",mostrar);
    if (mostrar) {
      vistaEnLinea.append(contenidoDiseno);
      panelInspector.open=false;
    } else {
      diseno.insertBefore(contenidoDiseno,cerrarDiseno.parentElement);
      limpiarDiseno();
      if (focoEnVista) (texto.hidden ? selector : texto).focus({preventScroll:true});
    }
  }
  if (mostrar && esLayout && !abriendoLayout) {
    layouts.value=rel;
    // Habilita la escritura continua y agrupa los cambios al XML. No se
    // pinta mientras la persona compone texto ni fuera de la vista visible.
    if (!componiendo && (ultimaVistaDiseno?.rel!==rel ||
        ultimaVistaDiseno?.xml!==actual()?.texto || ultimaVistaDiseno?.revision!==actual()?.revision || ultimaVistaDiseno?.enConflicto!==!!conflicto() || ultimaVistaDiseno?.recursos!==lectorValores?.obtener(rel))) {
      clearTimeout(timerDiseno);
      timerDiseno=setTimeout(renovarDiseno,100);
    }
  } else if (diseno.open) renovarDiseno();
}

dividida.addEventListener("click",()=>{
  if (dividida.disabled || diseno.open) return;
  const posicion=posicionCampoEditor(texto);
  quiereDividida=true;
  actualizarModoDiseno();
  renovarDiseno();
  restaurarCampoEditor(texto,posicion);
  plegado.enfocar();
});
codigo.addEventListener("click",()=>{
  const posicion=posicionCampoEditor(texto);
  quiereDividida=false;
  actualizarModoDiseno();
  if (!texto.hidden) {
    restaurarCampoEditor(texto,posicion);
    plegado.enfocar();
  }
});
marcoAmplio.addEventListener("change",()=>{
  if (!marcoAmplio.matches) quiereDividida=false;
  actualizarModoDiseno();
});

function renovarDiseno() {
  if (!disenoVisible() || abriendoLayout || componiendo) return;
  const rel=layouts.value, doc=actual();
  const xml=rutasLayout.get(rel)===ruta ? doc?.texto : undefined;
  const enConflicto=xml!==undefined && !!conflicto();
  const recursos=xml!==undefined && !enConflicto ? lectorValores?.obtener(rel) : null;
  if (ultimaVistaDiseno?.rel===rel && ultimaVistaDiseno.xml===xml &&
      ultimaVistaDiseno.enConflicto===enConflicto && ultimaVistaDiseno.recursos===recursos && ultimaVistaDiseno.revision===doc?.revision) return;
  const foto=ultimaVistaDiseno={rel,xml,enConflicto,recursos,revision:doc?.revision};
  contornoDiseno.hidden=true;
  irXmlDiseno.disabled=true;
  if (xml===undefined || enConflicto) {
    seleccionXmlPendiente=null;
    limpiarRenderDiseno();
    seleccionNueva=null;
    estadoPaleta.textContent="";
    inspector.mostrar(null);
    estadoDiseno.textContent=enConflicto ? "Resuelve el conflicto del XML para ver el layout." : "No se pudo abrir este layout.";
    return;
  }
  const rutaRender=ruta;
  if (rutaUltimoRenderDiseno!==rutaRender) limpiarRenderDiseno();
  const vigente=()=>ultimaVistaDiseno===foto && disenoVisible() && !abriendoLayout && !componiendo &&
    layouts.value===rel && ruta===rutaRender && actual()?.texto===xml && !conflicto() &&
    recursos===lectorValores?.obtener(rel);
  const falloSnapshot=mensaje=>{
    if(!vigente())return;
    foto.snapshotValido=false;seleccionXmlPendiente=null;limpiarRenderDiseno();inspector.mostrar(null);
    estadoDiseno.textContent=mensaje;
  };
  const pintar=mapas=>{
    if (!vigente()) {
      if (ultimaVistaDiseno===foto) ultimaVistaDiseno=null;
      return;
    }
    const prefijo=rel.startsWith("src/main/") ? "src/main/" : "";
    const {mensaje,elementos,actualizarImagenes,capturarGeometria}=mostrarLayoutCopia(lienzoAuxiliarDiseno,xml,rel,mapas??undefined,{
      vigente,
      leerPng:nombre=>(recursos?.vista?.leerImagen??archivosCopia.leerImagen)(archivosCopia.ruta(prefijo+"res/drawable/"+nombre+".png")),
    });
    if (!elementos.length) {
      seleccionXmlPendiente=null;
      seleccionNueva=null;
      estadoPaleta.textContent="";
      inspector.mostrar(null);
      contornoDiseno.hidden=true;
      if (rutaUltimoRenderDiseno===rutaRender && !lienzoDiseno.hidden) {
        lienzoDiseno.setAttribute("aria-describedby",estadoDiseno.id);
        estadoDiseno.textContent="Mostrando la última vista válida. Edición visual desactivada. "+mensaje;
      } else estadoDiseno.textContent=mensaje;
      return;
    }
    const copiarLienzo=()=>{
      lienzoDiseno.width=lienzoAuxiliarDiseno.width;
      lienzoDiseno.height=lienzoAuxiliarDiseno.height;
      lienzoDiseno.getContext("2d").drawImage(lienzoAuxiliarDiseno,0,0);
      limpiarLienzoDiseno(lienzoAuxiliarDiseno);
    };
    copiarLienzo();
    lienzoDiseno.removeAttribute("aria-describedby");
    lienzoDiseno.hidden=false;
    rutaUltimoRenderDiseno=rutaRender;
    foto.geometria=capturarGeometria();
    estadoDiseno.textContent=mensaje;
    const destino=seleccionNueva?.rel===rel && seleccionNueva.xml===xml ? seleccionNueva : undefined;
    seleccionNueva=null;
    inspector.mostrar(rel,elementos,destino);
    if (!destino) {
      estadoPaleta.textContent="";
      aplicarSeleccionXmlPendiente(foto);
    }else seleccionXmlPendiente=null;
    if (actualizarImagenes) void actualizarImagenes().then(async nota=>{
      if (!nota || !vigente()) return;
      if(recursos?.vista&&!await recursos.vista.sigueVigente()){
        falloSnapshot("La revisión guardada cambió; vuelve a abrir el diseño.");return;
      }
      if(!vigente())return;
      copiarLienzo();
      foto.geometria=capturarGeometria();
      dibujarSeleccionDiseno(inspector.seleccionado);
      estadoDiseno.textContent=nota;
    }).catch(()=>falloSnapshot("No se pudo verificar la revisión de diseño."));
  };
  const comprobarYPintar=async mapas=>{
    if(!vigente())return;
    if(esProveedorFixture()){
      try{
        const vista=recursos?.vista;
        if(recursos?.error)throw recursos.error;
        if(!vista||!await vista.validarDocumento(doc)||!await vista.sigueVigente()){
          falloSnapshot("La revisión guardada cambió; vuelve a abrir el diseño.");return;
        }
        if(!vigente())return;
        foto.snapshotValido=true;
      }catch(e){falloSnapshot(e?.message??"No se pudo verificar el diseño.");return;}
    }
    pintar(mapas);
  };
  if (!recursos || recursos.resultado) void comprobarYPintar(recursos?.resultado);
  else {
    estadoDiseno.textContent="Leyendo recursos base del proyecto…";
    void recursos.promesa.then(comprobarYPintar);
  }

}

async function elegirLayout(rel) {
  const objetivo=rutasLayout.get(rel);
  if (!objetivo || abriendoLayout || !disenoVisible() || trabajando || componiendo) return;
  if (objetivo===ruta) { renovarDiseno();return; }
  abriendoLayout=true;
  // aria-disabled mantiene el foco en el selector mientras se abre el XML.
  layouts.setAttribute("aria-disabled","true");
  cerrarDiseno.setAttribute("aria-disabled","true");
  limpiarRenderDiseno();
  inspector.mostrar(null);
  estadoDiseno.textContent="Abriendo el XML…";
  const anterior=ruta;
  try {
    if (!(await abrir(objetivo)) && anterior) await abrir(anterior);
  }
  finally {
    layouts.value=rel;
    layouts.removeAttribute("aria-disabled");
    cerrarDiseno.removeAttribute("aria-disabled");
    abriendoLayout=false;
    renovarDiseno();
  }
}

lanzarDiseno.addEventListener("click",()=>{
  if (lanzarDiseno.disabled || document.querySelector("dialog[open]")) return;
  quiereDividida=false;
  actualizarModoDiseno();
  regresoDiseno=lanzarDiseno;
  if(esProveedorFixture())lectorValores?.invalidar();
  const actualRel=opcionesArchivo.get(ruta)?.rel;
  layouts.value=rutasLayout.has(actualRel) ? actualRel : rutasLayout.keys().next().value;
  panelInspector.open=matchMedia("(min-width: 700px)").matches;
  diseno.showModal();
  void elegirLayout(layouts.value);
});
layouts.addEventListener("change",()=>{
  if (abriendoLayout || trabajando || componiendo) { layouts.value=layoutActivo()??"";return; }
  void elegirLayout(layouts.value);
});
cerrarDiseno.addEventListener("click",()=>{ if (!abriendoLayout) diseno.close(); });
diseno.addEventListener("cancel",e=>{ if (abriendoLayout) e.preventDefault(); });
diseno.addEventListener("close",()=>{
  if (diseno.open) return;
  const enlace=enlaceXmlDiseno,doc=actual();
  const vigente=enlace&&enlace.rel===layoutActivo()&&enlace.xml===doc?.texto&&enlace.revision===doc?.revision&&!conflicto()&&formato?.editable;
  limpiarDiseno();
  if(vigente)llevarEditorA(enlace.inicio,enlace.fin);
  else regresoDiseno?.focus({preventScroll:true});
  regresoDiseno=null;
});

function descargarCopia(archivo,rel) {
  const limpio=rel.split("/").at(-1)?.replace(/[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,"_").trim().replace(/[. ]+$/,"");
  const reservado=/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(limpio??"");
  const nombre=reservado ? "_"+limpio : limpio||"archivo";
  const url=URL.createObjectURL(archivo);
  const enlace=document.createElement("a");
  enlace.href=url;enlace.download=nombre;
  try { document.body.append(enlace);enlace.click(); }
  finally { enlace.remove();setTimeout(()=>URL.revokeObjectURL(url),30000); }
}

function registrarArchivoEnVista(rel, destino) {
  const entrada=inventario.agregar(rel);
  if (!entrada) return null;
  const o=new Option(rel,rel);
  opcionesArchivo.set(entrada.ruta,{opcion:o,rel});
  destino.append(o);
  if ((!esProveedorFixture() || proveedorEditor.capacidades?.disenoLectura===true) && esLayoutEditable(rel)) {
    rutasLayout.set(rel,entrada.ruta);
    layouts.add(new Option(rel,rel));
  }
  return entrada;
}

function incorporarArchivosNuevos(lista) {
  const entradas=[];
  for (const rel of lista) {
    if (!/^(?:src\/main\/)?res\/drawable\/[a-z][a-z0-9_]{0,47}\.png$/.test(rel) &&
        (esProveedorFixture()||!esFuenteNuevaCopia(rel))) continue;
    const entrada=registrarArchivoEnVista(rel,selector);
    if (entrada) entradas.push(entrada);
  }
  if (!entradas.length) return;
  ++revisionInventario;
  sesion?.incorporarRutas(entradas.filter(e=>!esPng(e.ruta)).map(e=>e.ruta));
  if(esProveedorFixture())lectorValores?.invalidar();
  arbolArchivos.agregarTodos(entradas);
  busquedaArchivos.actualizar();
  if (propiedadActual()?.nombre==="android:src") cargarRecursosPropiedad(propiedadActual());
  apkAnterior=!!apk;
  estadoUI();
}

const botonNuevoArchivo=el("nuevo-archivo-copia"),dlgNuevoArchivo=el("dialogo-nuevo-archivo-copia");
const tipoNuevoArchivo=el("tipo-nuevo-archivo-copia"),nombreNuevoArchivo=el("nombre-nuevo-archivo-copia");
const rutaNuevoArchivo=el("ruta-nuevo-archivo-copia"),estadoNuevoArchivo=el("estado-nuevo-archivo-copia");
const confirmarNuevoArchivo=el("confirmar-nuevo-archivo-copia"),cancelarNuevoArchivo=el("cancelar-nuevo-archivo-copia");
let planNuevoArchivo=null,creandoArchivo=false,nuevoCreado=false;
function revisarNuevoArchivo(){
  planNuevoArchivo=null;estadoNuevoArchivo.textContent="";rutaNuevoArchivo.textContent="";
  if(nombreNuevoArchivo.value)try{
    planNuevoArchivo=prepararFuenteNueva(archivosCopia.contexto.identidad.package,tipoNuevoArchivo.value,
      nombreNuevoArchivo.value,inventario.listar().map(e=>e.rel));
    rutaNuevoArchivo.textContent=planNuevoArchivo.ruta;
  }catch(e){estadoNuevoArchivo.textContent=e.message;}
  confirmarNuevoArchivo.disabled=!planNuevoArchivo||creandoArchivo;
}
botonNuevoArchivo.addEventListener("click",()=>{
  if(botonNuevoArchivo.disabled||document.querySelector("dialog[open]"))return;
  nuevoCreado=false;nombreNuevoArchivo.value="";tipoNuevoArchivo.value="java";revisarNuevoArchivo();
  dlgNuevoArchivo.showModal();
});
tipoNuevoArchivo.addEventListener("change",revisarNuevoArchivo);
nombreNuevoArchivo.addEventListener("input",revisarNuevoArchivo);
cancelarNuevoArchivo.addEventListener("click",()=>{if(!creandoArchivo)dlgNuevoArchivo.close();});
dlgNuevoArchivo.addEventListener("cancel",e=>{if(creandoArchivo)e.preventDefault();});
dlgNuevoArchivo.addEventListener("close",()=>{if(!dlgNuevoArchivo.open&&!nuevoCreado&&!botonNuevoArchivo.disabled)botonNuevoArchivo.focus({preventScroll:true});});
el("form-nuevo-archivo-copia").addEventListener("submit",async e=>{
  e.preventDefault();
  const plan=planNuevoArchivo;
  if(!plan||creandoArchivo||trabajando||componiendo||plegado.componiendo||componiendoAncho||!dlgNuevoArchivo.open)return;
  creandoArchivo=true;trabajando=true;
  confirmarNuevoArchivo.disabled=cancelarNuevoArchivo.disabled=tipoNuevoArchivo.disabled=nombreNuevoArchivo.disabled=true;
  estadoNuevoArchivo.textContent="Creando archivo…";estadoUI();
  let creada;
  try{
    creada=await archivosCopia.crearFuenteNueva(plan.tipo,plan.nombre,plan.ruta);
    incorporarArchivosNuevos([creada]);
    nuevoCreado=true;dlgNuevoArchivo.close();
  }catch(e){
    estadoNuevoArchivo.textContent=e?.message||"No se pudo crear el archivo.";
    vigilanciaInventario?.releer();
  }finally{
    creandoArchivo=false;trabajando=false;
    cancelarNuevoArchivo.disabled=tipoNuevoArchivo.disabled=nombreNuevoArchivo.disabled=false;
    confirmarNuevoArchivo.disabled=!planNuevoArchivo;estadoUI();
  }
  if(creada){
    if(await abrir(archivosCopia.ruta(creada))){
      mensaje="Archivo nuevo guardado.";estadoUI();plegado.enfocar();
    }else{
      mensaje="El archivo se creó, pero no se pudo abrir. Búscalo en el inventario.";estadoUI();
      botonNuevoArchivo.focus({preventScroll:true});
    }
  }
});

async function recuperarBorradorPrivado(copia){
  if(!borradoresPrivados?.bloqueada()||restaurando||trabajando||componiendo||plegado.componiendo||componiendoAncho)
    throw Error("El editor está ocupado. Revisa el borrador de nuevo.");
  if(!opcionesArchivo.has(copia.ruta)||copia.texto===copia.base||
      !formatoTexto(copia.texto).editable||!formatoTexto(copia.base).editable)
    throw Error("No se puede recuperar sobre una fuente editable actual. Puedes copiar el contenido privado o descartarlo.");
  trabajando=true;estadoUI();
  try{
    const fresco=await documentos.leerDocumento(copia.ruta);
    if(!fresco||fresco.revision!==copia.revision||fresco.texto!==copia.base)
      throw Error("La base guardada cambió. No se recuperó ni sobrescribió nada. Revisa o copia el contenido privado.");
    const doc=await documentos.abrirRuta(copia.ruta);
    if(!doc||doc.sucio||documentos.estadoAutoguardado(copia.ruta)?.estado==="conflicto"||
       doc.revision!==copia.revision||doc.guardado!==copia.base)
      throw Error("El documento cambió durante la revisión. No se recuperó el borrador.");
    // No se escribe en disco. El guardado explícito posterior sigue
    // pasando por la comprobación normal del DocumentStore.
    documentos.cambiarTexto(copia.ruta,copia.texto,{seleccion:copia.seleccion,scroll:copia.scroll,direccion:copia.direccion??"none"});
    borradoresPrivados.recuperado(copia.ruta,documentos.foto().documentos);
  }finally{trabajando=false;estadoUI();}
  if(await abrir(copia.ruta)){
    restaurarCampoEditor(texto,posicionVisibleDe(actual()));
    persistirVista();mensaje="Borrador recuperado. No se guardó en el proyecto.";estadoUI();
  }
}

let presenciaEditor=null, proveedorEditor=null, remapeandoProveedor=false, falloProveedorVista=false, botonRenombreArchivoFixture=null;
const esProveedorFixture=()=>proveedorEditor?.modo==="fixture-v2";
try {
  // Presencia cooperativa antes de leer/abrir el DocumentStore. No se
  // libera al cambiar de archivo, ni al ocultar/suspender esta ventana.
  presenciaEditor=await adquirirPresenciaEditor(id);
  proveedorEditor=await abrirProveedorEditorCopia(id,{presencia:presenciaEditor});
  const archivos=archivosCopia=proveedorEditor.archivos;
  botonNuevoArchivo.hidden=typeof archivos.crearFuenteNueva!=="function";
  inventario=crearInventarioCopia(archivos.ruta);
  indiceTexto=crearIndiceTextoCopia(archivos.contexto.rutas.raiz);
  visorPng=crearVisorPng({dialogo:el("visor-png"),canvas:el("imagen-png"),
    nombre:el("nombre-png"),estado:el("estado-png"),cerrar:el("cerrar-png"),leer:archivos.leerImagen,
    botonDescarga:el("descargar-png"),descargar:descargarCopia,
    botonRuta:el("ruta-png"),mostrarRuta:mostrarRutaArchivo});
  el("titulo").textContent=archivos.contexto.identidad.nombre;
  el("paquete").textContent=archivos.contexto.identidad.package;
  documentos=proveedorEditor.crearDocumentos({
    // Guardado solamente por acción de la persona; no se ejecuta la tarea de debounce.
    programar:()=>Symbol("guardado-manual"), cancelar:()=>{},
    alCambiar(_foto,e) {
      if(remapeandoProveedor)return;
      if(esProveedorFixture()&&["guardar","resolverConflicto","descartarConflicto","descartarBorrador","abrir"].includes(e.motivo))lectorValores?.invalidar();
      if(e.motivo==="remoto") {
        lectorValores?.invalidar();
        apkAnterior=!!apk;
        // Con Diseño modal abierto no se está editando el textarea. Una
        // fusión remota no conflictiva puede dejar el DocumentStore sucio;
        // actualizar también esa superficie v2 para no mantener código viejo
        // mientras el inspector pinta el nuevo borrador.
        const fusionDiseno=esProveedorFixture()&&diseno.open&&sucio()&&
          !componiendo&&!plegado.componiendo&&!componiendoAncho;
        if(ruta && !texto.hidden && (!sucio()||fusionDiseno) && !conflicto()) {
          const previo=texto.value, posicion=posicionCampoEditor(texto);
          actualizarContenido();
          if(texto.value!==previo) {
            restaurarCampoEditor(texto,fusionDiseno?ajustarSeleccion(previo,texto.value,posicion):posicion);
            mensaje=fusionDiseno?"Borrador fusionado con cambios de otra pestaña.":"Archivo actualizado desde otra pestaña.";
          }
        }
      }
      estadoUI();
    },
  });
  const lista=await archivos.listarActual();
  if (!lista.length) throw new Error("No quedaron archivos editables en este proyecto.");
  const opciones=document.createDocumentFragment();
  for (const rel of lista) registrarArchivoEnVista(rel,opciones);
  const entradas=inventario.listar(), rutas=entradas.map(e=>e.ruta);
  const utf8Valores=new TextDecoder("utf-8",{fatal:true});
  const crearLectorValoresActual=()=>crearLectorValoresDiseno({
    entradas:inventario.listar(),
    borrador:r=>documentos.estadoAutoguardado(r)?.estado==="conflicto" ? null : documentos.estado(r)?.texto,
    documento:r=>documentos.estado(r),
    capturar:esProveedorFixture()?archivos.capturarDiseno:null,
    async leer(r) {
      const {bytes}=await archivos.fs.leer(r);
      return bytes?.byteLength<=64*1024 ? utf8Valores.decode(bytes) : null;
    },
  });
  lectorValores=crearLectorValoresActual();
  selector.replaceChildren(opciones);
  arbolArchivos=montarArbolArchivos(el("arbol-archivos"),
    entradas,abrir,{id,panel:el("explorador-archivos")});
  sesion=crearSesionVistaEditor(id,rutas.filter(r=>!esPng(r)));
  const predeterminado=lista.includes("AndroidManifest.xml") ? "AndroidManifest.xml" : lista[0];
  const anteriores=sesion.abiertas, ultima=sesion.ultima;
  inicializarNavegacionProyecto();
  el("vista").hidden=false;
  // Primero se relee en orden desde disco, sin mostrar o enfocar cada pestaña
  // intermedia. Un archivo eliminado, binario o ilegible no bloquea las otras.
  for(const r of anteriores??[]) {
    try { await documentos.abrirRuta(r); }
    catch { /* este archivo ya no es recuperable */ }
  }
  const recuperadas=documentos.pestanas();
  const elegibles=anteriores?.length===0 ? [] :
    recuperadas.length ? [recuperadas.includes(ultima) ? ultima : recuperadas[0]] :
    [...new Set([inventario.obtener(ultima) ? ultima : archivos.ruta(predeterminado),
      archivos.ruta(predeterminado),...rutas])];
  for(const r of elegibles) {
    selector.value=inventario.obtener(r)?.rel;
    if(await abrir(r)) {
      void proveedorEditor.registrarApertura().catch(()=>{});
      break;
    }
  }
  const recuperada=sesion.division;
  if(division && recuperada && ruta===recuperada[recuperada.activo] &&
     recuperadas.includes(recuperada.principal)&&recuperadas.includes(recuperada.secundario)){
    division.seleccionar("principal",recuperada.principal);
    division.seleccionar("secundario",recuperada.secundario);
    division.recordar("principal",sesion.posicion(recuperada.principal));
    division.recordar("secundario",sesion.posicion(recuperada.secundario));
    division.enfocar(recuperada.activo);
    pintarDivision();
    restaurarCampoEditor(texto,sesion.posicion(ruta));
  }
  if(anteriores?.length===0) {
    selector.selectedIndex=-1;
    mensaje="Elige un archivo para abrirlo.";
    estadoUI();
  }
  if(!esProveedorFixture()){
    el("vista").inert=true;
    let estadoPrivado=null;
    try{
      borradoresPrivados=await abrirBorradoresUuid(id,{raiz:archivos.contexto.rutas.raiz,
        alEstado:x=>{estadoPrivado=x;panelBorradores?.estado(x);}});
      panelBorradores=montarPanelBorradoresUuid({estadoGeneral:estado,vista:el("vista"),
        almacen:borradoresPrivados,recuperar:recuperarBorradorPrivado,alResolver:estadoUI});
      if(estadoPrivado)panelBorradores.estado(estadoPrivado);
    }catch(e){
      panelBorradores=montarPanelBorradoresUuid({estadoGeneral:estado,vista:el("vista"),fallo:true});
    }
  }
  restaurando=false;
  vigilanciaInventario=vigilarInventarioCopia(archivos.contexto.generacion,archivos.listarActual,incorporarArchivosNuevos);
  vigilanciaInventario.iniciar();
  addEventListener("pagehide",vigilanciaInventario.pausar);
  addEventListener("pagehide",detenerBusquedaTexto);
  addEventListener("pagehide",diagnosticoCopia.pausar);
  addEventListener("pageshow",diagnosticoCopia.actualizar);
  // The actual SDK CAS already broadcasts after committing. Re-read the
  // durable adjustment rather than treating a notification as authority.
  let canalSdkCompletado=null;
  const iniciarVigilanciaSdk=()=>{
    if(esProveedorFixture()||typeof BroadcastChannel!=="function"||canalSdkCompletado)return;
    try{
      canalSdkCompletado=new BroadcastChannel("apkc-studio:proyectos-editables-v1");
      canalSdkCompletado.addEventListener("message",()=>void completadoCopia.revisarSdk());
    }catch{/* render/apply still revalidate */}
  };
  iniciarVigilanciaSdk();
  addEventListener("pagehide",()=>{canalSdkCompletado?.close();canalSdkCompletado=null;});
  addEventListener("pageshow",()=>{iniciarVigilanciaSdk();void completadoCopia.revisarSdk();});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void completadoCopia.revisarSdk();});
  addEventListener("storage",e=>{
    if(e.key===archivos.contexto.ajustesSdk||e.key===null)completadoCopia.actualizar();
  });
  addEventListener("pageshow",()=>{vigilanciaInventario.iniciar();vigilanciaInventario.releer();});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)vigilanciaInventario.releer();});
  persistirVista();
  estadoUI();

  if(esProveedorFixture()){
    const avisoProveedor=document.createElement("p");
    avisoProveedor.textContent="Proveedor v2 experimental aislado: ZIP y compilación Debug verificables con registro local de laboratorio; búsqueda de texto guardado y reemplazo en borradores por revisión; renombre XML literal en borradores; sin emulador, firma release ni división; la gestión de dependencias se prueba en su página separada. Diseño con recursos de revisión verificada, estructura y propiedades del borrador; importación PNG nueva bajo revisión (sin reemplazar).";
    el("vista").prepend(avisoProveedor);
    botonRenombreArchivoFixture=document.createElement("button");
    botonRenombreArchivoFixture.id="renombrar-archivo-fixture";
    botonRenombreArchivoFixture.type="button";
    botonRenombreArchivoFixture.textContent="Renombrar archivo (fixture)";
    el("vista").querySelector(".acciones-copia").append(botonRenombreArchivoFixture);
    botonRenombreArchivoFixture.addEventListener("click",async()=>{
      if(proveedorEditor.fallido||!ruta||bloqueadoDivision()||documentosPendientes().length||document.querySelector("dialog[open]")){
        aviso("Guarda o resuelve los borradores antes de renombrar.");return;
      }
      const anterior=ruta,rel=opcionesArchivo.get(ruta).rel,partes=rel.split("/");
      const nombre=prompt("Nuevo nombre de archivo",partes.at(-1));
      if(nombre===null||!nombre||nombre.includes("/")||nombre===partes.at(-1))return;
      partes[partes.length-1]=nombre;
      const destino=archivos.ruta(partes.join("/")),pos=posicionCampoEditor(texto);
      trabajando=true;remapeandoProveedor=true;
      let commitVista=false;
      try{
        await proveedorEditor.renombrarLimpio(documentos,anterior,destino);
        commitVista=true;
        arbolArchivos?.persistir();
        inventario=crearInventarioCopia(archivos.ruta);opcionesArchivo.clear();rutasLayout.clear();layouts.replaceChildren();
        const fragmento=document.createDocumentFragment();
        for(const archivo of await archivos.listarActual())registrarArchivoEnVista(archivo,fragmento);
        selector.replaceChildren(fragmento);
        el("arbol-archivos").replaceChildren();
        arbolArchivos=montarArbolArchivos(el("arbol-archivos"),inventario.listar(),abrir,{id,panel:el("explorador-archivos")});
        controlesPestana.clear();pestanasArchivos.replaceChildren();
        ruta=destino;selector.value=partes.join("/");
        division=crearDivisionEditorCopia({proyectoId:archivos.contexto.documento,documentos,inicial:ruta});
        sesion=crearSesionVistaEditor(id,inventario.listar().map(x=>x.ruta).filter(r=>!esPng(r)));
        indiceTexto=crearIndiceTextoCopia(archivos.contexto.rutas.raiz);lectorValores=crearLectorValoresActual();++revisionInventario;
        actualizarContenido();restaurarCampoEditor(texto,pos);
        mensaje="Archivo renombrado.";aviso("");
      }catch(e){
        if(commitVista||proveedorEditor.fallido)falloProveedorVista=true;
        aviso(e?.message||"No se pudo renombrar.");
      }
      finally{trabajando=false;remapeandoProveedor=false;if(!falloProveedorVista)persistirVista();estadoUI();}
    });
  }

  selector.addEventListener("change",()=>{void abrir(archivos.ruta(selector.value));});
  for(const evento of ["select","scroll","keyup","pointerup","input"])texto.addEventListener(evento,programarVista);
  for(const evento of ["select","keyup","pointerup"])
    texto.addEventListener(evento,()=>{botonReemplazo.disabled=!seleccionReemplazable();completadoCopia.actualizar();});
  el("texto-plegado-copia").addEventListener("select",()=>completadoCopia.actualizar());
  const persistirVistas=()=>{persistirVista();arbolArchivos?.persistir();};
  addEventListener("pagehide",persistirVistas);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)persistirVistas();});
  function posicionExacta() {
    return posicionExactaCon(formato,texto.value,posicionCampoEditor(texto));
  }
  function aplicarHistorial(accion) {
    if(!ruta || restaurando || texto.readOnly || componiendo || document.querySelector("dialog[open]"))return;
    const boton=accion==="deshacer" ? deshacer : rehacer;
    if(boton.disabled)return;
    plegado.expandirTodo();
    antesEdicion=null;
    if(!documentos[accion](ruta).cambiado)return;
    const doc=actual();
    actualizarContenido();
    plegado.enfocar();
    restaurarCampoEditor(texto,posicionVisibleDe(doc));
    persistirVista();
    mensaje="";
    estadoUI();
  }
  aplicarHistorialPlegado=aplicarHistorial;
  function puedeAtajo(e) {
    return document.activeElement===texto && !e.defaultPrevented && !e.isComposing && !componiendo &&
      !document.querySelector("dialog[open]");
  }
  texto.addEventListener("compositionstart",()=>{
    componiendo=true;ticketComposicion=division?.iniciarComposicion(division.foto().activo);estadoUI();
  });
  texto.addEventListener("compositionend",()=>{
    // The final input event may follow compositionend; release after that
    // dispatch turn, never switch routes in the middle of committing text.
    const t=ticketComposicion;
    queueMicrotask(()=>{if(ticketComposicion!==t)return;
      division?.terminarComposicion(t);ticketComposicion=null;componiendo=false;estadoUI();
    });
  });
  texto.addEventListener("keydown",e=>{
    if(!puedeAtajo(e) || e.altKey || e.ctrlKey===e.metaKey || e.keyCode===229)return;
    const tecla=e.key.toLowerCase();
    if (tecla==="g" && !e.shiftKey && !irLinea.disabled) {e.preventDefault();abrirIrLinea(texto);return;}
    const accion=tecla==="z" ? (e.shiftKey ? "rehacer" : "deshacer") :
      tecla==="y" && e.ctrlKey && !e.shiftKey ? "rehacer" : null;
    if(!accion)return;
    e.preventDefault();
    aplicarHistorial(accion);
  });
  texto.addEventListener("beforeinput",e=>{
    antesEdicion=null;
    if(!ruta || texto.readOnly)return;
    if(e.inputType==="historyUndo" || e.inputType==="historyRedo") {
      if(!e.isComposing && !componiendo && e.cancelable) {
        e.preventDefault();
        if(document.activeElement===texto)aplicarHistorial(e.inputType==="historyUndo" ? "deshacer" : "rehacer");
      }
      return;
    }
    if(!e.defaultPrevented)antesEdicion={ruta,posicion:posicionExacta()};
  });
  texto.addEventListener("input",e=>{
    const antes=antesEdicion?.ruta===ruta ? antesEdicion.posicion : undefined;
    antesEdicion=null;
    if(!ruta || bloqueadaRecuperacion() || trabajando || !formato?.editable || conflicto()) return;
    // A non-cancelable native undo may reach input. Never let the textarea's
    // buffer (which survives tab switches) become the document's history.
    if(e.inputType==="historyUndo" || e.inputType==="historyRedo") {
      if(puedeAtajo(e))aplicarHistorial(e.inputType==="historyUndo" ? "deshacer" : "rehacer");
      if(!e.isComposing && !componiendo)actualizarContenido();
      return;
    }
    mensaje="";
    documentos.cambiarTexto(ruta,formato.textoExacto(texto.value),{...posicionExacta(),antes});
    estadoUI();
  });
  deshacer.addEventListener("click",()=>aplicarHistorial("deshacer"));
  rehacer.addEventListener("click",()=>aplicarHistorial("rehacer"));
  descargarArchivo.addEventListener("click",async()=>{
    if(descargarArchivo.disabled || document.querySelector("dialog[open]"))return;
    const r=ruta, doc=actual(), rel=opcionesArchivo.get(r).rel;
    trabajando=true;mensaje="Leyendo la última versión guardada…";estadoUI();
    try {
      const bytes=await archivos.leerTextoGuardado(r,doc.guardado);
      if(ruta!==r || conflicto() || actual()?.revision!==doc.revision)
        throw new Error("El archivo guardado cambió. Reabre el archivo antes de descargar.");
      descargarCopia(new Blob([bytes],{type:"application/octet-stream"}),rel);
      mensaje=sucio() ? "Se descargó la versión guardada. El borrador sigue sin guardar." : "Descarga iniciada.";
    } catch(e) { mensaje=e?.message || "No se pudo descargar el archivo guardado."; }
    finally { trabajando=false;estadoUI(); }
  });
  async function guardarActual() {
    if (!ruta || guardar.disabled) return;
    trabajando=true; mensaje="Guardando…"; estadoUI();
    try {
      const r=await documentos.guardar(ruta);
      mensaje=r.ok ? "Guardado." : (r.motivo || "No se guardaron los cambios.");
      if(r.ok) {
        apkAnterior=!!apk;
        actualizarContenido();
        if(borradoresPrivados){
          actualizarRespaldoPrivado();
          try{await borradoresPrivados.esperar();}
          catch{mensaje="Guardado. No se confirmó la limpieza del respaldo privado.";}
        }
      }
    } catch(e) { mensaje=e?.message || "No se guardó el archivo."; }
    finally { trabajando=false; estadoUI(); }
  }
  guardar.addEventListener("click",()=>{void guardarActual();});
  // Use the existing concrete action and its live state for every entry. A
  // modal command can never silently save a different file or bypass Run.
  let generacionComandos=0,ultimaIdentidadComandos=null;
  const contextoComandos=()=>{
    const doc=actual(), identidad=doc?JSON.stringify([ruta,doc.revision,revisionInventario]):null;
    if(identidad!==ultimaIdentidadComandos){ultimaIdentidadComandos=identidad;++generacionComandos;}
    return {proyecto:id,documento:doc?{proyecto:id,ruta,generacion:generacionComandos}:null};
  };
  const puertaComandos=()=>location.hash.slice(1)===id&&!el("vista").hidden&&!bloqueadoDivision()&&!bloqueadaRecuperacion()&&!proveedorEditor?.fallido;
  const razonControl=control=>control.disabled||control.closest("[hidden]")||control.getAttribute("aria-disabled")==="true"?"Acción no disponible en el estado actual.":"";
  const comando=(codigo,etiqueta,control,{documento=false,pista="",razon=()=>"",ejecutarAccion=()=>control.click()}={})=>({id:codigo,etiqueta,pista,documento,
    razon:()=>!puertaComandos()?"El proyecto está ocupado.":razon()||razonControl(control),
    ejecutar:({sigueActivo})=>sigueActivo()&&ejecutarAccion()});
  montarComandosCopia({boton:el("comandos-copia"),dialogo:el("dialogo-comandos-copia"),entrada:el("buscar-comando-copia"),lista:el("lista-comandos-copia"),cerrar:el("cerrar-comandos-copia"),estado:el("estado-comandos-copia"),leerContexto:contextoComandos,puerta:puertaComandos,acciones:[
    comando("editor.guardar","Guardar archivo",guardar,{documento:true,pista:"Ctrl+S",ejecutarAccion:guardarActual}),
    comando("editor.abrir","Abrir archivo rápido",rapido,{pista:"Ctrl+P"}),
    comando("editor.diseno","Diseño de layouts",lanzarDiseno),
    comando("editor.buscar","Buscar texto guardado",botonBuscarTexto),
    comando("proyecto.ejecutar","Ejecutar APK",ejecutar,{razon:()=>motivoNavegacionProyecto()}),
    comando("proyecto.compilar","Compilar APK",compilar),
    comando("proyecto.exportar","Exportar proyecto guardado",exportar),
    comando("proyecto.inicio","Inicio del proyecto",el("inicio-en-editor"),{razon:()=>motivoNavegacionProyecto()}),
    comando("proyecto.dependencias","Dependencias",el("dependencias-en-editor"),{razon:()=>motivoNavegacionProyecto()}),
  ]});

  descartar.addEventListener("click",async()=>{
    if(!ruta || bloqueadaRecuperacion() || trabajando || componiendo || plegado.componiendo || (!sucio() && !conflicto())) return;
    const r=ruta;
    persistirVista();
    trabajando=true;mensaje="Leyendo la versión guardada…";estadoUI();
    let confirmado=false;
    try {
      const resultado=await documentos.descartarBorrador(r);
      if(!resultado?.ok){mensaje=resultado?.motivo||"No se pudo descartar el borrador.";aviso(mensaje);return;}
      confirmado=true;antesEdicion=null;apkAnterior=!!apk;
      plegado.expandirTodo();actualizarContenido();
      restaurarCampoEditor(texto,sesion.posicion(r));
      // Ya se ve la versión guardada. Recuperar el estado de reposo
      // (como al abrir un archivo limpio), no dejar un aviso de éxito
      // persistente que oculte el contrato de guardado manual.
      aviso("");mensaje="";
      renovarDiseno();
      if(borradoresPrivados){
        actualizarRespaldoPrivado();
        try{await borradoresPrivados.esperar();}
        catch{mensaje="Borrador descartado. No se confirmó la limpieza del respaldo privado.";}
      }
    }catch(e){
      mensaje=confirmado?"Borrador descartado, pero no se pudo actualizar la vista.":"No se pudo leer la versión guardada; no se descartó el borrador.";
      aviso(mensaje);
    }
    finally{trabajando=false;estadoUI();persistirVista();}
  });
  document.addEventListener("keydown",e=>{
    // No consumir combinaciones que pertenecen al IME, AltGr, navegador
    // u otro controlador. Algunos IME reportan 229 o composición interna
    // sin marcar KeyboardEvent.isComposing durante todo el ciclo.
    if(bloqueadaRecuperacion() || e.defaultPrevented || e.isComposing || e.keyCode===229 ||
      componiendo || plegado.componiendo || componiendoAncho ||
      e.altKey || e.shiftKey || e.ctrlKey===e.metaKey || document.querySelector("dialog[open]"))return;
    if(e.ctrlKey && e.code==="Space" && !el("completar-copia").disabled &&
        (document.activeElement===texto||document.activeElement===el("texto-plegado-copia"))){
      e.preventDefault();void completadoCopia.abrir();return;
    }
    if(e.key.toLowerCase()==="s"){e.preventDefault();void guardarActual();}
  });
  addEventListener("beforeunload",e=>{if(documentosPendientes().length||trabajando||borradoresPrivados?.pendiente()){e.preventDefault();e.returnValue="";}});
  addEventListener("hashchange",()=>{ if(location.hash.slice(1)!==id) history.replaceState(null,"","#"+id); });

  el("exportacion").hidden=esProveedorFixture() && proveedorEditor.capacidades?.exportar!==true;
  exportar.addEventListener("click",async()=>{
    if (exportar.disabled || documentosPendientes().length) return;
    trabajando=true;
    mensajeZip="Preparando ZIP…";
    estadoUI();
    let url;
    try {
      const {nombre,bytes}=await proveedorEditor.exportar();
      url=URL.createObjectURL(new Blob([bytes],{type:"application/zip"}));
      const a=document.createElement("a");
      a.href=url;a.download=nombre;a.click();
      mensajeZip="ZIP del proyecto guardado listo.";
    } catch(e) { mensajeZip=e?.message || "No se pudo exportar el ZIP."; }
    finally {
      if(url) setTimeout(()=>URL.revokeObjectURL(url),30000);
      trabajando=false;estadoUI();
    }
  });

  el("compilacion").hidden=esProveedorFixture() && proveedorEditor.capacidades?.build!==true;
  const build=el("compilacion").querySelector("details");
  const claveSdk=archivos.contexto.ajustesSdk;
  let ajusteSdkActual=null;
  const botonAjustesSdk=el("ajustes-sdk-copia");
  botonAjustesSdk.hidden=esProveedorFixture();
  const puertaAjustesSdk=()=>!esProveedorFixture()&&!motivoNavegacionProyecto()&&!bloqueadaRecuperacion()&&!proveedorEditor?.fallido&&location.hash.slice(1)===id;
  montarAjustesSdkCopia({boton:botonAjustesSdk,dialogo:el("dialogo-ajustes-sdk-copia"),actual:el("api-ajustes-sdk-copia"),selector:el("opciones-ajustes-sdk-copia"),confirmar:el("confirmar-ajustes-sdk-copia"),cancelar:el("cancelar-ajustes-sdk-copia"),estado:el("estado-ajustes-sdk-copia"),puerta:puertaAjustesSdk,
    listar:async opciones=>(await import("./proyecto-editable-opfs.mjs")).listarOpcionesCompileSdkProyecto(id,opciones),
    cambiar:async opciones=>(await import("./proyecto-editable-opfs.mjs")).cambiarCompileSdkProyecto(id,opciones),
    alCambiar:(resultado,descriptor)=>{
      // CAS has committed. Close the confirmation immediately instead of
      // holding it open while separately re-reading the available JARs.
      // The build controls stay disabled until that verification finishes.
      ajusteSdkActual=resultado.ajuste;apkAnterior=!!apk;guardarPreferenciaSdk(descriptor);
      consultaPanel=null;estadoSdk="pendiente";sdk.replaceChildren();
      estadoBuild.textContent="API guardada. Actualizando SDK instalados…";estadoUI();
      void consultarPanel();
    }});

  let sdkEnEstaPestana;
  let soloEnEstaPestana=false;
  function leerPreferenciaSdk() {
    if(soloEnEstaPestana)return sdkEnEstaPestana;
    try { return localStorage.getItem(claveSdk); }
    catch { return sdkEnEstaPestana??null; }
  }
  function guardarPreferenciaSdk(seleccion) {
    sdkEnEstaPestana=seleccion;
    try {
      if(seleccion) localStorage.setItem(claveSdk,seleccion);
      else localStorage.removeItem(claveSdk);
      soloEnEstaPestana=false;return true;
    } catch { soloEnEstaPestana=true;return false; }
  }
  let consultaPanel=null;
  function consultarPanel(){
    if(!build.open||compilando)return Promise.resolve();
    if(!consultaPanel)consultaPanel=leerPanelCompilacion(++versionSdk);
    return consultaPanel;
  }
  build.addEventListener("toggle",()=>{
    if(compilando)return;
    if(!build.open){++versionSdk;consultaPanel=null;return;}
    void consultarPanel();
  });
  async function leerPanelCompilacion(version){
    // La recuperación usa solo el registro local, sin pedir Wasm, Android SDK
    // ni aislamiento del navegador. La comprobación no sustituye un build actual.
    const recibo=++versionRecibo;
    estadoApk.hidden=false;
    estadoApk.textContent="Buscando el último APK verificado…";
    void (async()=>{
      try {
        const m=await cargarModuloBuild();
        const ultima=await m.localizarUltimoApkDeCopia(id);
        if(version!==versionSdk || recibo!==versionRecibo)return;
        if(ultima?.publicacion!==apk?.publicacion) {
          asignarApk(ultima); apkAnterior=!!ultima;
        }
        estadoApk.textContent=esProveedorFixture() ? (ultima ? "APK verificado guardado en el laboratorio local." : "No hay APK verificado en el laboratorio local.") : ultima ? "Último APK verificado guardado en este navegador." :
          "Todavía no hay un APK verificado guardado para esta copia.";
      }catch(e){
        if(version!==versionSdk || recibo!==versionRecibo)return;
        asignarApk(null); estadoApk.hidden=false;
        estadoApk.textContent=e?.message||"No se pudo recuperar el APK guardado.";
      }
      estadoUI();
    })();
    let api=archivos.contexto.identidad.build.compileSdk;
    if(!crossOriginIsolated) {
      estadoBuild.textContent="Abre APKC Studio desde el enlace de arriba y vuelve a abrir esta copia para poder compilar.";
      return;
    }
    estadoSdk="cargando"; estadoUI();
    estadoBuild.textContent="Consultando SDK instalados…";
    try {
      const m=await cargarModuloBuild();
      if(!esProveedorFixture()){
        const ajuste=await (await import("./proyecto-editable-opfs.mjs")).leerAjustesCompileSdkProyecto(id,{});
        if(version!==versionSdk)return;
        if(ajusteSdkActual&&ajusteSdkActual.revisionSdk!==ajuste.revisionSdk)apkAnterior=!!apk;
        ajusteSdkActual=ajuste;api=ajuste.compileSdk;
      }
      const preferido=leerPreferenciaSdk();
      const fichas=await m.sdkInstaladosParaCopia(id,{verificarId:preferido});
      if(version!==versionSdk)return;
      const opcionVacia=new Option("Elige un SDK instalado para API "+api,"");
      sdk.replaceChildren(opcionVacia,...fichas.map(f=>new Option(f.proveedor+" · API "+f.api+" · "+f.revision,f.id)));
      const recuperado=preferido!==null && fichas.some(x=>x.id===preferido);
      if(recuperado)sdk.value=preferido;
      else if(preferido===null && fichas.length===1)sdk.value=fichas[0].id;
      estadoSdk="listo";
      if(esProveedorFixture() && !fichas.length && preferido===null){
        estadoBuild.textContent="No hay un SDK canónico verificado para API "+api+". Instálalo en el gestor de APKC Studio.";
      } else if(preferido!==null && !recuperado) {
        estadoBuild.textContent=fichas.length
          ? "El SDK guardado no está disponible. Elige otro SDK para este proyecto."
          : "El SDK guardado no está disponible. Instala un SDK de API "+api+" en el gestor de APKC Studio.";
      } else estadoBuild.textContent=fichas.length ? "Se compilan solo los cambios guardados." :
        "No hay un SDK instalado para API "+api+". Instálalo en el gestor de APKC Studio.";
    } catch(e) {
      if(version!==versionSdk)return;
      estadoSdk="error";
      estadoBuild.textContent=e?.message || "No se pudieron consultar los SDK.";
    }
    estadoUI();
  }
  sdk.addEventListener("change",()=>{
    if(estadoSdk!=="listo" || trabajando)return;
    const guardado=guardarPreferenciaSdk(sdk.value || null);
    estadoBuild.textContent=!guardado ? "La selección solo se conserva en esta pestaña." :
      (sdk.value ? "SDK recordado para este proyecto." : "Se quitó la preferencia de SDK.");
    apkAnterior=!!apk;
    estadoUI();
  });
  compilar.addEventListener("click",async()=>{
    if(compilar.disabled || documentosPendientes().length) return;
    const elegido=sdk.value, revision=revisionInventario;
    ++versionRecibo;
    fallosBuild.limpiar();
    trabajando=true; compilando=true; estadoBuild.textContent="Compilando y verificando…";estadoUI();
    try {
      const m=await cargarModuloBuild();
      asignarApk(await m.compilarCopiaDebug(id,elegido,ajusteSdkActual?{revisionSdkEsperada:ajusteSdkActual.revisionSdk}:{}));
      apkAnterior=revisionInventario!==revision; estadoApk.hidden=true;
      estadoBuild.textContent=esProveedorFixture() ? "APK de prueba verificado y guardado en el laboratorio local." : "APK de prueba verificado.";
    } catch(e) {
      apkAnterior=!!apk;
      estadoBuild.textContent=e?.message || "No se pudo compilar.";
      fallosBuild.mostrar(e?.diagnostico);
    }
    finally { compilando=false; trabajando=false; estadoUI(); }
  });
  let montaje=null, cambioAndroid=null, abortoAndroid=null, revisionAndroid=0;
  function cerrarEmulador() {
    ++revisionAndroid;
    abortoRun?.abort();
    abortoAndroid?.abort();abortoAndroid=null;cambioAndroid?.dispose();cambioAndroid=null;
    const anterior=montaje;montaje=null;
    if(anterior) void anterior.dispose().catch(()=>{});
  }
  ventanaAndroid.addEventListener("close",()=>{if(!ventanaAndroid.open)cerrarEmulador();});
  el("cerrar-emulador").addEventListener("click",()=>{cerrarEmulador();ventanaAndroid.close();});
  addEventListener("pagehide",()=>{cerrarEmulador();if(ventanaAndroid.open)ventanaAndroid.close();});
  document.addEventListener("visibilitychange",()=>{montaje?.visible(!document.hidden);if(document.hidden)cambioAndroid?.cancelar();});
  async function abrirVentanaAndroid(referencia,{captura=null,signal=null,vigente=()=>{},encender=false}={}){
    if(ventanaAndroid.open)throw Error("Ya está abierto el emulador.");
    const turno=++revisionAndroid, aviso=el("estado-emulador"),aborto=new AbortController();
    abortoAndroid=aborto;
    const comprobar=()=>{
      signal?.throwIfAborted();aborto.signal.throwIfAborted();vigente();
      if(turno!==revisionAndroid||!ventanaAndroid.open)throw new DOMException("Sesión cerrada.","AbortError");
    };
    const cancelar=()=>{if(turno===revisionAndroid){cerrarEmulador();if(ventanaAndroid.open)ventanaAndroid.close();}};
    signal?.addEventListener("abort",cancelar,{once:true});
    aviso.textContent="Preparando el emulador…";
    ventanaAndroid.showModal();
    try{
      const [{montarEmuladorApk},{capturarApkCopia,montarActualizacionApkCopia}]=await Promise.all([
        import("./emulador-copia.mjs"),import("./actualizacion-apk-copia.mjs")]);
      comprobar();
      let inicial=captura;
      if(!inicial)try{inicial=await capturarApkCopia(id,{esperado:referencia,signal:aborto.signal});}
      catch(e){if(aborto.signal.aborted||encender)throw e;}
      comprobar();
      if(encender&&!inicial)throw Error("No hay una APK nueva verificada para ejecutar.");
      const paquete=archivos.contexto.identidad.package;
      montaje=montarEmuladorApk(el("montaje-emulador"),{
        clave:"copia-"+id,leerApk:r=>r.blob,paqueteEsperado:r=>r.paquete,
        obtenerReferencia:()=>{
          const elegida=cambioAndroid?.referencia()??inicial;
          if(!elegida)throw Error("Busca la última APK guardada.");
          return elegida;
        },
      });
      montaje.visible(!document.hidden);
      if(encender){
        aviso.textContent="Abriendo la APK recién compilada…";
        await montaje.abrirReferencia(inicial);comprobar();
      }
      cambioAndroid=montarActualizacionApkCopia(ventanaAndroid,{
        id,paquete,superficie:montaje,inicial,signal:aborto.signal,antesDe:el("montaje-emulador"),
        alCambiar(nueva){
          if(turno!==revisionAndroid||aborto.signal.aborted)return;
          ++versionRecibo;
          asignarApk(nueva);apkAnterior=true;estadoUI();
          estadoApk.hidden=false;
          estadoApk.textContent="APK verificada seleccionada. No se cambiaron ni se compararon las fuentes.";
        },
      });
      aviso.textContent=encender?"APK recién verificada · SDK "+referencia.sdk+" · SHA-256 "+referencia.sha256:
        "Se probará una copia inmutable de la APK seleccionada, no los cambios posteriores.";
    }catch(e){
      if(encender)throw e;
      if(turno===revisionAndroid && ventanaAndroid.open)
        aviso.textContent="No se pudo cargar el emulador. Cierra esta vista y vuelve a intentarlo.";
    }finally{signal?.removeEventListener("abort",cancelar);}
  }
  emulador.addEventListener("click",()=>{
    if(trabajando||!apk||ventanaAndroid.open||emulador.disabled)return;
    void abrirVentanaAndroid(apk);
  });
  function informarRun(mensaje){estadoRun.hidden=!mensaje;estadoRun.textContent=mensaje;}
  cancelarRun.addEventListener("click",()=>abortoRun?.abort());
  ejecutar.addEventListener("click",async()=>{
    if(ejecutar.disabled||bloqueadaRecuperacion()||esProveedorFixture()||ventanaAndroid.open||motivoNavegacionProyecto())return;
    if(!crossOriginIsolated){informarRun("Abre APKC Studio en un contexto aislado para ejecutar esta copia.");return;}
    const aborto=new AbortController();abortoRun=aborto;
    const revision=revisionInventario;
    let elegido=null,recibo=null;
    const vigente=()=>{
      aborto.signal.throwIfAborted();
      if(abortoRun!==aborto||location.hash.slice(1)!==id||revisionInventario!==revision||proveedorEditor?.fallido||
        bloqueadaRecuperacion()||documentosPendientes().length||componiendo||plegado.componiendo||componiendoAncho||validandoDiseno||importandoPng||abriendoLayout||elegido!==null&&sdk.value!==elegido)
        throw Error("El proyecto, el SDK o los cambios pendientes variaron. Ejecuta de nuevo.");
    };
    trabajando=true;estadoUI();informarRun("Comprobando SDK local…");
    try{
      // Si está cerrado, abre el panel para que la selección explícita esté
      // disponible. La consulta deduplica el evento toggle, no descarga nada.
      if(!build.open){consultaPanel=null;build.open=true;}
      else if(estadoSdk!=="cargando" && (estadoSdk!=="listo" || !sdk.value))consultaPanel=null;
      await consultarPanel();vigente();
      if(estadoSdk!=="listo"||!sdk.value){informarRun("Elige un SDK canónico instalado para ejecutar. No se abrió ninguna APK.");return;}
      elegido=sdk.value;
      ++versionRecibo;fallosBuild.limpiar();compilando=true;
      estadoBuild.textContent="Compilando y verificando…";informarRun("Compilando las fuentes guardadas…");
      const m=await cargarModuloBuild();vigente();
      const revisionEsperada=await m.revisionGuardadaParaRun(id,{signal:aborto.signal});vigente();
      recibo=await m.compilarCopiaDebug(id,elegido,{revisionEsperada,signal:aborto.signal,...(ajusteSdkActual?{revisionSdkEsperada:ajusteSdkActual.revisionSdk}:{})});vigente();
      if(recibo.proyecto!==id||recibo.sdk!==elegido||recibo.revisionProyecto!==revisionEsperada||!/^[0-9a-f]{64}$/.test(recibo.sha256))
        throw Error("El recibo no corresponde a esta ejecución.");
      asignarApk(recibo);apkAnterior=false;estadoApk.hidden=true;
      estadoBuild.textContent="APK de prueba verificado.";
      informarRun("Abriendo la APK verificada…");
      await m.conApkActualParaRun(id,recibo,{signal:aborto.signal,usar:captura=>{
        vigente();return abrirVentanaAndroid(recibo,{captura,signal:aborto.signal,vigente,encender:true});
      }});
      vigente();
      informarRun("Ejecutando la APK recién verificada · SHA-256 "+recibo.sha256);
    }catch(e){
      const cancelado=aborto.signal.aborted;
      // No hay fallback al recibo previo. Si falló el arranque, libera la
      // sesión incluso si Android llegó a publicar un modelo.
      if(ventanaAndroid.open){cerrarEmulador();ventanaAndroid.close();}
      apkAnterior=!!apk;
      const mensaje=cancelado?"Ejecución cancelada. No se abrió ninguna APK anterior.":e?.message||"No se pudo ejecutar esta copia.";
      if(compilando){estadoBuild.textContent=mensaje;fallosBuild.mostrar(e?.diagnostico);}
      informarRun(mensaje);
    }finally{
      if(abortoRun===aborto)abortoRun=null;
      compilando=false;trabajando=false;estadoUI();
    }
  });
  descarga.addEventListener("click",async()=>{
    if(trabajando || !apk) return;
    ++versionRecibo;
    trabajando=true;estadoUI();
    let url;
    try {
      const m=await cargarModuloBuild();
      const fichero=await m.leerApkCompiladoDeCopia(id,apk);
      url=URL.createObjectURL(fichero);
      const a=document.createElement("a");
      a.href=url;a.download=archivos.contexto.identidad.package+"-debug.apk";a.click();
    } catch(e) {
      asignarApk(null); estadoApk.hidden=false;
      estadoApk.textContent=e?.message || "No se pudo descargar.";
    }
    finally { if(url)setTimeout(()=>URL.revokeObjectURL(url),30000);trabajando=false;estadoUI(); }
  });
} catch(e) {
  if(!documentos)presenciaEditor?.liberar();
  estado.textContent=e?.message || "No se pudo abrir el proyecto.";
}
