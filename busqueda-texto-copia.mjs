// Búsqueda literal de solo lectura. El lector del proyecto valida raíz y bytes.
const MAX_ARCHIVOS=256, MAX_BYTES=4*1024*1024, MAX_RESULTADOS=100, MAX_CONSULTA=120;
const exacto=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});

export async function buscarTextoGuardado(entradas, buscar, leer, signal) {
  if (typeof buscar!=="string" || !buscar.trim() || buscar.length>MAX_CONSULTA || /[\r\n]/.test(buscar))
    throw new TypeError("Escribe entre 1 y 120 caracteres en una sola línea.");
  const resultados=[], originales=new Map();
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
    let texto,original;
    try {
      original=exacto.decode(bytes);
      texto=original.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
    }
    catch {omitidos++;continue;}
    let linea=1, inicio=0, i=texto.indexOf(buscar);
    while(i!==-1) {
      for (let nl=texto.indexOf("\n",inicio);nl!==-1 && nl<i;nl=texto.indexOf("\n",inicio)) {
        inicio=nl+1;linea++;
      }
      if (resultados.length===MAX_RESULTADOS) {limite=true;break;}
      const fin=texto.indexOf("\n",i);
      const a=Math.max(inicio,i-32), b=Math.min(fin===-1 ? texto.length : fin,i+buscar.length+32);
      const antes=texto.slice(a,i), despues=texto.slice(i+buscar.length,b);
      originales.set(entrada.ruta,original);
      resultados.push({ruta:entrada.ruta,rel:entrada.rel,indice:i,linea,buscar,
        contextoInicio:a, contexto:antes+buscar+despues,
        extracto:(a>inicio?"…":"")+antes+buscar+despues+(fin!==-1 && b<fin || b<texto.length && fin===-1?"…":"")});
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
