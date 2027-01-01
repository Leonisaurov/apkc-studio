// Adaptador limitado a un subárbol de OPFS. No ofrece operaciones de escritura.
const MAX_LECTURA = 32 * 1024 * 1024;
const MAX_NODOS = 10000;

export function abrirLecturaDeProyecto(raiz, directorio) {
  let nodos = [], ficheros = new Map(), total = 0;
  return Object.freeze({
    async refrescar(ruta) {
      if (ruta !== raiz) throw new TypeError("Raíz de copia incorrecta.");
      nodos = [{ruta:raiz,dir:true}];
      ficheros = new Map();
      total = 0;
      const pendientes = [[raiz, directorio]];
      while (pendientes.length) {
        const [base, carpeta] = pendientes.pop();
        for await (const entrada of carpeta.values()) {
          if (nodos.length >= MAX_NODOS) throw new Error("Hay demasiados archivos para la vista previa. Usa Descargar ZIP.");
          const ruta = base + "/" + entrada.name;
          const dir = entrada.kind === "directory";
          nodos.push({ruta,dir});
          if (dir) pendientes.push([ruta, entrada]);
          else ficheros.set(ruta, entrada);
        }
      }
      return {tipo:"refrescado"};
    },
    arbol: () => ({nodos}),
    async leer(ruta) {
      const entrada = ficheros.get(ruta);
      if (!entrada) return {bytes:null};
      const archivo = await entrada.getFile();
      total += archivo.size;
      if (total > MAX_LECTURA) throw new Error("La copia supera 32 MiB para la vista previa. Usa Descargar ZIP.");
      return {bytes:await archivo.arrayBuffer()};
    },
  });
}

