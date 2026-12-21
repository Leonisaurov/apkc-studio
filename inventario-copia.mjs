// Índice del proyecto editable. El adaptador decide qué rutas son válidas;
// este módulo no conoce la interfaz, el disco ni el proyecto global.
const normalizar=s=>s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
export const MAX_RESULTADOS_ARCHIVOS=80;

export function crearInventarioCopia(rutaDe) {
  const indice=new Map();
  function agregar(rel) {
    const ruta=rutaDe(rel);
    if (indice.has(ruta)) return null;
    const corte=rel.lastIndexOf("/"), nombre=rel.slice(corte+1);
    const datos=Object.freeze({ruta,rel,nombre,carpeta:rel.slice(0,Math.max(0,corte))});
    indice.set(ruta,{datos,clave:normalizar(rel),nombreClave:normalizar(nombre)});
    return datos;
  }
  function buscar(entrada) {
    const q=normalizar(entrada.trim()), terminos=q.split(/\s+/).filter(Boolean);
    const coincidencias=[...indice.values()].filter(f=>terminos.every(t=>f.clave.includes(t)));
    if (q) {
      const rango=f=>f.nombreClave===q ? 0 : f.nombreClave.startsWith(q) ? 1 :
        f.nombreClave.includes(q) ? 2 : f.clave.startsWith(q) ? 3 : 4;
      coincidencias.sort((a,b)=>rango(a)-rango(b));
    }
    return {total:coincidencias.length, archivos:coincidencias.slice(0,MAX_RESULTADOS_ARCHIVOS).map(f=>f.datos)};
  }
  return Object.freeze({
    agregar,buscar,
    obtener:ruta=>indice.get(ruta)?.datos,
    listar:()=>[...indice.values()].map(f=>f.datos),
  });
}
