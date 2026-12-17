// Solo para el perfil temporal y el proceso creados por prueba-navegador.js.
import { rm } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout as esperar } from "node:timers/promises";

function esperarSalida(proceso, ms) {
  if (!proceso.pid || proceso.exitCode !== null || proceso.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolver) => {
    const terminar = (salio) => {
      clearTimeout(reloj);
      proceso.off("exit", salioNormal);
      resolver(salio);
    };
    const salioNormal = () => terminar(true);
    const reloj = setTimeout(() => terminar(false), ms);
    proceso.once("exit", salioNormal);
  });
}

export async function cerrarNavegadorDePrueba(proceso) {
  if (!proceso.pid || proceso.exitCode !== null || proceso.signalCode !== null) return true;
  // Cierre ordenado antes de forzar la salida. Nunca buscar ni señalar otros navegadores.
  proceso.kill("SIGTERM");
  if (await esperarSalida(proceso, 1500)) return true;
  proceso.kill("SIGKILL");
  return esperarSalida(proceso, 1000);
}

export async function borrarPerfilDePrueba(perfil, borrar = rm) {
  const limite = performance.now() + 500;
  // Desactivar reintentos por operación de fs.rm; se comparte un único plazo entre intentos.
  for (;;) {
    try {
      await borrar(perfil, { recursive: true, force: true, maxRetries: 0 });
      return null;
    } catch (error) {
      if (error.code !== "ENOTEMPTY" && error.code !== "EBUSY") throw error;
      const restante = limite - performance.now();
      if (restante <= 0) return error.code;
      await esperar(Math.min(50, restante));
    }
  }
}
