// Búsqueda literal de solo lectura. El lector del proyecto valida raíz y bytes.
const MAX_ARCHIVOS=256, MAX_BYTES=4*1024*1024, MAX_RESULTADOS=100, MAX_CONSULTA=120;
import {crearIndiceTextoCopia} from "./indice-texto-copia.mjs";

export async function buscarTextoGuardado(entradas, buscar, leer, signal, indice=crearIndiceTextoCopia()) {
  if (typeof buscar!=="string" || !buscar.trim() || buscar.length>MAX_CONSULTA || /[\r\n]/.test(buscar))
    throw new TypeError("Escribe entre 1 y 120 caracteres en una sola línea.");
  const resultados=[], originales=new Map();
  signal?.throwIfAborted();
  indice.conservar(new Set(entradas.map(e=>e.ruta)));
  let archivos=0, omitidos=0, suma=0, limite=false;
  for (const entrada of entradas) {
    signal?.throwIfAborted();
    if (archivos===MAX_ARCHIVOS || suma>=MAX_BYTES || resultados.length===MAX_RESULTADOS) {
      limite=true;break;
    }
    archivos++;
    let leido;
    try {leido=await leer(entrada.ruta,signal);}
    catch {signal?.throwIfAborted();omitidos++;continue;}
    signal?.throwIfAborted();
    const bytes=leido?.bytes;
    if (!(bytes instanceof Uint8Array)) {omitidos++;continue;}
    suma+=bytes.byteLength;
    if (suma>MAX_BYTES) {limite=true;break;}
    let ficha;
    try {ficha=indice.analizar(entrada.ruta,bytes);}
    catch {omitidos++;continue;}
    const {original,visible:texto}=ficha;
    let i=texto.indexOf(buscar);
    while(i!==-1) {
      if (resultados.length===MAX_RESULTADOS) {limite=true;break;}
      const {linea,inicio,fin}=ficha.ventana(i);
      const a=Math.max(inicio,i-32), b=Math.min(fin,i+buscar.length+32);
      const antes=texto.slice(a,i), despues=texto.slice(i+buscar.length,b);
      originales.set(entrada.ruta,original);
      resultados.push({ruta:entrada.ruta,rel:entrada.rel,indice:i,linea,buscar,
        contextoInicio:a, contexto:antes+buscar+despues,
        extracto:(a>inicio?"…":"")+antes+buscar+despues+(b<fin?"…":"")});
      i=texto.indexOf(buscar,i+buscar.length);
    }
    if (limite) break;
  }
  return {resultados,omitidos,limite,originales};
}

export function coincidenciaSigueVisible(texto,r) {
  // No seleccionar un desplazamiento tomado de otro estado del documento.
  return texto.slice(r.contextoInicio,r.contextoInicio+r.contexto.length)===r.contexto &&
    texto.slice(r.indice,r.indice+r.buscar.length)===r.buscar;
}
