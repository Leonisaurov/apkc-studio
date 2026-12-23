import { analizarXml, crearDisenoAndroid } from "./android-diseno/index.mjs";
import * as render from "./vista-previa.js";

import {dimenesDiseno,notaEstilosDiseno} from "./recursos-diseno-copia.mjs";
import {decodificarPng,medirPng} from "./visor-png-copia.mjs";

const pantalla = { x: 0, y: 0, ancho: 360, alto: 640 };
const diseno = crearDisenoAndroid({
  ...render, pintarModelo: (canvas, modelo) => render.pintarModelo(canvas, modelo, pantalla),
}, { pantalla });

export function esLayoutEditable(rel) {
  return /^(?:src\/main\/)?res\/layout(?:-[A-Za-z0-9]+)*\/[a-z][a-z0-9_]*\.xml$/.test(rel);
}

export function limpiarLienzoDiseno(canvas) {
  canvas.hidden = true;
  canvas.width = canvas.height = 0;
}

// Los índices cuentan solo elementos, igual que las rutas del editor canónico.
function jerarquiaDe(raiz) {
  const elementos=[];
  const recorrer=(nodo,ruta,android,espacio,padreLineal=false,cantidadHermanos=0,idPadre="",tipoPadre="")=>{
    android=nodo.atributos["xmlns:android"]??android;
    espacio=nodo.atributos.xmlns??espacio;
    const atributos=Object.entries(nodo.atributos);
    const id=atributos.find(([k])=>k==="android:id")?.[1] ??
      atributos.find(([k])=>k.endsWith(":id"))?.[1] ?? "";
    const hijos=nodo.hijos.filter(hijo=>hijo.nombre!=="#texto");
    elementos.push({
      clave:ruta.join("."), ruta, desde:nodo.desde, hasta:nodo.hasta, fin:nodo.fin,
      numero:ruta.length ? ruta.map(i=>i+1).join(".") : "",
      nivel:ruta.length, nombre:nodo.nombre, id, idPadre, tipoPadre, atributos, tieneHijos:hijos.length>0, autocierre:nodo.fin===nodo.hasta,
      puedeSubir:padreLineal && ruta.at(-1)>0,
      puedeBajar:padreLineal && ruta.at(-1)<cantidadHermanos-1,
      aceptaComponentes: !espacio && android==="http://schemas.android.com/apk/res/android" &&
        (nodo.nombre==="LinearLayout" || nodo.nombre==="FrameLayout"),
    });
    hijos.forEach((hijo,i)=>recorrer(hijo,[...ruta,i],android,espacio,!espacio && nodo.nombre==="LinearLayout",hijos.length,id,espacio ? "" : nodo.nombre));
  };
  recorrer(raiz,[]);
  return elementos;
}

export function mostrarLayoutCopia(canvas, xml, rel, recursos={}, {leerPng,vigente=()=>true}={}) {
  limpiarLienzoDiseno(canvas);
  if (!esLayoutEditable(rel) || typeof xml !== "string")
    return { mensaje:"No se pudo abrir este layout.", elementos:[] };
  if (new TextEncoder().encode(xml).byteLength > 128 * 1024)
    return { mensaje:"Este XML supera 128 KiB de texto para la vista previa.", elementos:[] };
  if (/<!DOCTYPE\b/i.test(xml))
    return { mensaje:"La vista previa no admite declaraciones DOCTYPE.", elementos:[] };
  try {
    // El pintor reutilizado recorre el árbol de forma recursiva. Se comprueba
    // el presupuesto de esta superficie antes de convertir el XML a geometría.
    const raiz=analizarXml(xml);
    const nodos = [[raiz, 1]];
    let cantidad = 0;
    while (nodos.length) {
      const [nodo, nivel] = nodos.pop();
      if (++cantidad > 512 || nivel > 64)
        return { mensaje:"Este layout es demasiado complejo para la vista previa.", elementos:[] };
      for (const hijo of nodo.hijos ?? []) nodos.push([hijo, nivel + 1]);
    }
    // El renderer comparte el mapa de medidas entre ambos namespaces.
    // Nunca presentar una medida local como un recurso del framework.
    const dimenes=dimenesDiseno(raiz,recursos.dimenes,recursos.catalogoEstilos);
    const resultado=diseno.modeloDeLayout(xml, {
      layout: rel, strings:recursos.strings, colores:recursos.colores, dimenes,
      manifiesto:recursos.manifiesto??null,catalogoEstilos:recursos.catalogoEstilos,
    });
    let pintado;
    const dibujar=()=>resultado.ok && (pintado=render.pintarModelo(canvas,resultado.modelo,pantalla))?.valida;
    // Consume the same prepared geometry that was actually painted, not an
    // estimate from the raw XML (wrap_content and measured lines can differ).
    const capturarGeometria=()=>{
      const marco=pintado;
      const zona=()=>{
        if(!marco?.valida)return null;
        const caja=render.escalaPara(marco.modelo,marco.ancho,marco.alto);
        if(!caja.valida)return null;
        return {caja,arriba:marco.decor?.arriba||0,abajo:marco.decor?.abajo||0,
          ancho:marco.ancho,alto:marco.alto};
      };
      return {
        golpe(x,y){
          const z=zona();if(!z||!Number.isFinite(x)||!Number.isFinite(y))return null;
          const p={x:x*z.ancho,y:y*z.alto};
          if(p.x<0||p.x>=z.ancho||p.y<z.arriba||p.y>=z.alto-z.abajo)return null;
          const dp=diseno.puntoModeloEnCaja(z.caja,{x:p.x,y:p.y-z.arriba});
          return dp?diseno.golpeEn(marco.modelo,dp.x,dp.y)?.ruta??null:null;
        },
        rect(ruta){
          const z=zona();if(!z)return null;
          let n=marco.modelo.raiz;
          for(const i of ruta)n=n?.hijos?.[i];
          if(!n?.rect||diseno.nodosOcultos(marco.modelo).has(n))return null;
          const r=n.rect,c=z.caja,sy=diseno.escalaYDe(c);
          const x=Math.max(0,c.x+r.x*c.escala),y=Math.max(z.arriba,c.y+z.arriba+r.y*sy);
          const derecha=Math.min(z.ancho,c.x+(r.x+r.ancho)*c.escala);
          const abajo=Math.min(z.alto-z.abajo,c.y+z.arriba+(r.y+r.alto)*sy);
          if(derecha<=x||abajo<=y)return null;
          return {x:x/z.ancho,y:y/z.alto,ancho:(derecha-x)/z.ancho,alto:(abajo-y)/z.alto};
        },
      };
    };
    if (!dibujar()) {
      limpiarLienzoDiseno(canvas);
      return { mensaje:"No se pudo dibujar este layout.", elementos:[] };
    }
    canvas.hidden=false;
    const notas=["Vista aproximada · 360 × 640 dp · Sin ejecutar la app"];
    if (resultado.modelo.soporteRTLDesconocido) notas.push("Dirección RTL sin confirmar: manifiesto no disponible o no resoluble.");
    if (resultado.modelo.sinStrings) notas.push("Textos sin resolver: "+resultado.modelo.sinStrings+".");
    if (recursos.omitidos) notas.push("Archivos de valores omitidos: "+recursos.omitidos+".");
    const notaEstilos=notaEstilosDiseno(resultado.modelo,recursos.estilosEstado);if(notaEstilos)notas.push(notaEstilos);
    const pendientes=[resultado.modelo.raiz], referencias=[];
    while (leerPng && pendientes.length) {
      const nodo=pendientes.pop();
      pendientes.push(...(nodo.hijos??[]));
      const nombre=/^@drawable\/([a-z][a-z0-9_]{0,47})$/.exec(nodo.recurso??"")?.[1];
      if (nombre) referencias.push({nodo,nombre});
    }
    const actualizarImagenes=referencias.length ? async ()=>{
      const imagenes=new Map();
      let presupuesto=4*1024*1024, sinImagenes=0;
      try {
        for (const {nodo,nombre} of referencias) {
          if (!vigente()) return null;
          if (!imagenes.has(nombre) && imagenes.size<8) {
            let imagen=null;
            try {
              const archivo=await leerPng(nombre);
              const {ancho,alto}=await medirPng(archivo);
              if (vigente() && ancho*alto<=presupuesto) {
                presupuesto-=ancho*alto;
                imagen=await decodificarPng(archivo);
              }
            } catch { /* No sustituir una referencia inexistente con otra imagen. */ }
            imagenes.set(nombre,imagen);
          }
          nodo.imagen=imagenes.get(nombre);
          if (!nodo.imagen) sinImagenes++;
        }
        if (!vigente() || !dibujar()) return null;
        return notas.join(" ")+(sinImagenes ? " Imágenes PNG sin resolver: "+sinImagenes+"." : "");
      } catch { return null; }
      finally { for (const imagen of imagenes.values()) imagen?.close(); }
    } : null;
    return { mensaje:notas.join(" "), elementos:jerarquiaDe(raiz), actualizarImagenes, capturarGeometria };
  } catch (_) {
    limpiarLienzoDiseno(canvas);
    return { mensaje:"No se pudo dibujar este layout. Revisa la estructura del XML.", elementos:[] };
  }
}

// Lista navegable de elementos e inspector: todo el contenido XML se monta
// como texto; ningún nombre o valor se usa como HTML ni como atributo del DOM.
export function montarInspectorCopia({ panel, lista, titulo, propiedades, alternativaFoco, alSeleccionar=()=>{}, orden }) {
  let archivo, seleccionado, preferido, elementos=[], botones=new Map();
  let arrastre=null, indicador=null;
  const sencillo=n=>n.puedeSubir || n.puedeBajar;
  function limpiarIndicador() {
    indicador?.removeAttribute("data-destino-orden");
    indicador=null;
  }
  function cancelarArrastre() {
    limpiarIndicador();
    arrastre=null;
  }
  function destinoDe(evento,elemento) {
    if (!arrastre || !orden.vigente(arrastre.sello) || !sencillo(elemento) ||
        !evento.dataTransfer?.types.includes("application/x-apkc-studio-orden")) return null;
    const origen=arrastre.elemento;
    if (origen===elemento || origen.ruta.slice(0,-1).join(".")!==elemento.ruta.slice(0,-1).join(".")) return null;
    const caja=evento.currentTarget.getBoundingClientRect();
    const antes=evento.clientY<caja.top+caja.height/2;
    const posicion=elemento.ruta.at(-1)+(antes ? 0 : 1);
    const indice=posicion-(origen.ruta.at(-1)<posicion ? 1 : 0);
    return indice===origen.ruta.at(-1) ? null : {indice,antes};
  }
  function prepararArrastre(b,el) {
    b.draggable=!!(orden && sencillo(el) && matchMedia("(any-pointer: fine)").matches);
    b.addEventListener("dragstart",evento=>{
      cancelarArrastre();
      const sello=b.draggable && evento.dataTransfer && orden.capturar(el);
      if (!sello) {evento.preventDefault();return;}
      arrastre={sello,elemento:el};
      evento.dataTransfer.effectAllowed="move";
      evento.dataTransfer.setData("application/x-apkc-studio-orden","local");
    });
    b.addEventListener("dragover",evento=>{
      const destino=destinoDe(evento,el);
      limpiarIndicador();
      if (!destino) return;
      evento.preventDefault();
      evento.dataTransfer.dropEffect="move";
      indicador=b;
      b.dataset.destinoOrden=destino.antes ? "antes" : "despues";
    });
    b.addEventListener("dragleave",evento=>{
      if (indicador===b && !b.contains(evento.relatedTarget)) limpiarIndicador();
    });
    b.addEventListener("drop",evento=>{
      const destino=destinoDe(evento,el), operacion=arrastre;
      cancelarArrastre();
      if (!destino) return;
      evento.preventDefault();
      orden.mover(operacion.sello,destino.indice,lista);
    });
    b.addEventListener("dragend",cancelarArrastre);
  }
  const crear=(tipo,texto)=>{
    const nodo=lista.ownerDocument.createElement(tipo);
    if(texto!==undefined) nodo.textContent=texto;
    return nodo;
  };
  function seleccionar(el,origen="render") {
    if (!el) return;
    botones.get(seleccionado?.clave)?.removeAttribute("aria-current");
    seleccionado=el;
    preferido={archivo,clave:el.clave,nombre:el.nombre,id:el.id};
    botones.get(el.clave)?.setAttribute("aria-current","true");
    titulo.textContent=el.nombre+(el.id ? " · "+el.id : "");
    const fragmento=lista.ownerDocument.createDocumentFragment();
    for (const [nombre,valor] of el.atributos) {
      fragmento.append(crear("dt",nombre),crear("dd",valor==="" ? "“”" : valor));
    }
    propiedades.replaceChildren(fragmento);
    alSeleccionar(el,origen);
  }
  function mostrar(rel,nuevos=[],destino) {
    cancelarArrastre();
    const conFoco=lista.contains(lista.ownerDocument.activeElement);
    // No reutilizar un índice de otro layout ni seleccionar un tipo diferente
    // automáticamente cuando cambió la estructura del XML.
    const previo=preferido?.archivo===rel ? preferido : null;
    archivo=rel;
    elementos=nuevos;
    botones=new Map();
    const fragmento=lista.ownerDocument.createDocumentFragment();
    for (const el of elementos) {
      const li=crear("li"), b=crear("button");
      const etiqueta=el.nombre+(el.id ? " · "+el.id : "");
      b.append(crear("small",el.numero || "Raíz"),crear("span",etiqueta));
      b.type="button";
      b.className="nivel-"+Math.min(el.nivel,4);
      b.setAttribute("aria-label",(el.numero ? "Componente "+el.numero : "Raíz")+" · "+etiqueta);
      b.addEventListener("click",()=>seleccionar(el,"jerarquia"));
      prepararArrastre(b,el);
      li.append(b);
      fragmento.append(li);
      botones.set(el.clave,b);
    }
    lista.replaceChildren(fragmento);
    panel.hidden=!elementos.length;
    const candidato=previo && elementos.find(el=>el.clave===previo.clave &&
      el.nombre===previo.nombre && el.id===previo.id);
    const nuevo=destino && elementos.find(el=>el.clave===destino.ruta.join(".") && el.id===destino.id);
    if (elementos.length) seleccionar(nuevo || candidato || elementos[0]);
    else {
      seleccionado=null;
      titulo.textContent="";
      propiedades.replaceChildren();
      alSeleccionar(null);
    }
    if (conFoco || (nuevo && destino.enfocar?.())) (botones.get(seleccionado?.clave) ?? alternativaFoco).focus({preventScroll:true});
  }
  function seleccionarRuta(ruta,origen){
    if(!Array.isArray(ruta))return false;
    const el=elementos.find(x=>x.clave===ruta.join("."));
    if(!el)return false;
    seleccionar(el,origen);
    return true;
  }
  function seleccionarPosicion(posicion){
    if(!Number.isInteger(posicion))return false;
    const el=elementos.reduce((mejor,n)=>posicion>=n.desde&&posicion<n.fin&&
      (!mejor||n.nivel>mejor.nivel)?n:mejor,null);
    if(!el)return false;
    if(seleccionado!==el)seleccionar(el,"xml");
    return true;
  }
  return { mostrar, seleccionarRuta, seleccionarPosicion, get seleccionado(){return seleccionado;} };
}
