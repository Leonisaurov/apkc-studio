// Índice acotado de texto normalizado por proyecto. OPFS sigue siendo la
// autoridad: nunca inferir igualdad por nombre, mtime, tamaño ni avisos.
const MAX_BYTES=4*1024*1024, MAX_ENTRADAS=256;
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
function iguales(a,b) {
  if (a.byteLength!==b.byteLength) return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}
function indexar(ruta,bytes) {
  const original=decoder.decode(bytes);
  const visible=original.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  const PASO=64;
  let muestras;
  return Object.freeze({
    ruta,original,visible,
    // Solo los archivos con una coincidencia necesitan este índice disperso.
    // Un salto binario más hasta 63 líneas, incluso en archivos de muchas líneas vacías.
    ventana(indice) {
      if (!muestras) {
        muestras=[0];
        let cuenta=0;
        for(let i=visible.indexOf("\n");i>=0;i=visible.indexOf("\n",i+1))
          if(++cuenta%PASO===0)muestras.push(i+1);
      }
      let a=0,b=muestras.length;
      while(a+1<b) {
        const m=(a+b)>>1;
        if(muestras[m]<=indice)a=m;
        else b=m;
      }
      let linea=a*PASO+1, inicio=muestras[a], fin=visible.indexOf("\n",inicio);
      while(fin!==-1 && fin<indice) {
        linea++;inicio=fin+1;fin=visible.indexOf("\n",inicio);
      }
      return {linea,inicio,fin:fin===-1?visible.length:fin};
    },
  });
}

export function crearIndiceTextoCopia(raiz=null) {
  const entradas=new Map();
  let bytesCacheados=0, lecturasNuevas=0, reutilizadas=0;
  function quitar(ruta) {
    if(!entradas.has(ruta))return;
    bytesCacheados-=entradas.get(ruta).bytes.byteLength;
    entradas.delete(ruta);
  }
  return Object.freeze({
    analizar(ruta,bytes) {
      if(typeof ruta!=="string" || !(bytes instanceof Uint8Array) ||
         (raiz!==null && !ruta.startsWith(raiz+"/"))) throw new TypeError("Entrada fuera de su índice.");
      const anterior=entradas.get(ruta);
      if(anterior && iguales(anterior.bytes,bytes)) {
        entradas.delete(ruta);entradas.set(ruta,anterior);reutilizadas++;
        return anterior.ficha;
      }
      quitar(ruta);
      lecturasNuevas++;
      const ficha=indexar(ruta,bytes);
      if(bytes.byteLength<=MAX_BYTES) {
        while(entradas.size>=MAX_ENTRADAS || bytesCacheados+bytes.byteLength>MAX_BYTES)
          quitar(entradas.keys().next().value);
        // No retener una vista cuyo proveedor pueda mutar los bytes después.
        entradas.set(ruta,{bytes:new Uint8Array(bytes),ficha});
        bytesCacheados+=bytes.byteLength;
      }
      return ficha;
    },
    conservar(rutas) {
      for(const ruta of entradas.keys())if(!rutas.has(ruta))quitar(ruta);
    },
    estadisticas:()=>({archivos:entradas.size,bytes:bytesCacheados,lecturasNuevas,reutilizadas}),
  });
}
