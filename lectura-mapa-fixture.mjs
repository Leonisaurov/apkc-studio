// Lectura fijada a una única confirmación de un mapa sintético. No conecta
// ningún proyecto OPFS ni ejecuta compiladores. "refrescar" API conserva la
// captura (no relee la última revisión); obtener otra captura es explícito.
import {entradasZipMapaFixture,validarEstadoMapaFixture} from "./mapa-rutas-fixture.mjs";
import {validarIdentidadProyecto,RAIZ_PROYECTOS} from "./almacen-proyectos.mjs";
import {leerCopiaVerificada} from "./migracion-proyectos.mjs";
const iguales=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function tomar(mapa,identidad){
  if(mapa?.proyecto!==identidad.id)throw Error("Mapa de otro UUID.");
  const validado=validarEstadoMapaFixture(mapa);
  const entradas=entradasZipMapaFixture(validado);
  return {revision:validado.revision,entradas,ficheros:validado.filas};
}
function mismo(a,b){
  return a.revision===b.revision&&a.ficheros.length===b.ficheros.length&&
    a.ficheros.every((f,i)=>f.ruta===b.ficheros[i].ruta&&f.fisica===b.ficheros[i].fisica&&iguales(f.datos,b.ficheros[i].datos));
}
export async function capturarLecturaMapaFixture(almacen,identidadEntrada){
  if(typeof almacen?.leer!=="function")throw Error("Almacén de fixture no válido.");
  const identidad=validarIdentidadProyecto(identidadEntrada);
  const raiz=RAIZ_PROYECTOS+"/"+identidad.id;
  if(identidad.root!==raiz)throw Error("Raíz UUID no canónica.");
  const captura=tomar(await almacen.leer(),identidad);
  const nodos=[{ruta:raiz,dir:true},...captura.entradas.map(([r])=>({ruta:raiz+"/"+r.replace(/\/$/,""),dir:r.endsWith("/")}))];
  const porRuta=new Map(captura.ficheros.map(f=>[raiz+"/"+f.ruta,f.datos]));
  let listo=false,total=0;
  const fs=Object.freeze({
    async refrescar(ruta){
      if(ruta!==raiz)throw Error("Raíz de captura incorrecta.");
      listo=true;total=0;return {tipo:"refrescado"};
    },
    arbol(){
      if(!listo)throw Error("Refresca primero la captura.");
      return {nodos:nodos.map(n=>({...n}))};
    },
    async leer(ruta){
      if(!listo)throw Error("Refresca primero la captura.");
      if(typeof ruta!=="string"||!ruta.startsWith(raiz+"/")||
        ruta.slice(raiz.length+1).split("/").some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p)))
        throw Error("Ruta fuera de la captura.");
      const bytes=porRuta.get(ruta);
      if(!bytes)return {bytes:null};
      total+=bytes.length;if(total>32*1024*1024)throw Error("Cota acumulada de lectura superada.");
      return {bytes:bytes.slice().buffer};
    },
  });
  return Object.freeze({
    identidad,raiz,revision:captura.revision,fs,
    // Huella de la revisión aprobada, obtenida fuera del adaptador. Usa
    // el verificador real para migración/ZIP sin replicar su algoritmo.
    fuentesVerificadas(huella){return leerCopiaVerificada({fs,identidad,huella});},
    // Este check es informativo: el resultado puede cambiar después
    // del await. No autoriza publicación de un artefacto real.
    async sigueVigente(){
      try{return mismo(captura,tomar(await almacen.leer(),identidad));}
      catch{return false;}
    },
  });
}
