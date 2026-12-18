import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { instalacionUsb } from "./tango-instalacion.mjs";

const paquete = "mx.apkc.prueba";
const bytes = Uint8Array.of(80, 75, 3, 4, 7, 8);
const artefacto = { paquete, apk: new Blob([bytes]), sha256: createHash("sha256").update(bytes).digest("hex") };
const espera = () => {
  let resolver;
  return { promesa: new Promise(r => { resolver = r; }), resolver };
};
const caso = ({ cargar, confirmar, verificar, abandonar, plazoLimpiezaMs } = {}) => {
  const pasos = [], sesion = Object.freeze({});
  const usb = instalacionUsb({
    plazoLimpiezaMs,
    verificar: verificar || (async () => true),
    abrir: async (elegida, opciones) => {
      assert.strictEqual(elegida, sesion);
      assert.equal(opciones.reemplazar, false);
      pasos.push("abrir");
      return {
        cargar: async (apk, opciones) => {
          assert.deepEqual(new Uint8Array(await apk.arrayBuffer()), bytes);
          pasos.push("cargar");
          return cargar?.(opciones);
        },
        confirmar: async () => {
          pasos.push("confirmar");
          return confirmar ? confirmar() : { estado: "instalado", paquete };
        },
        abandonar: async opciones => { pasos.push("abandonar"); return abandonar?.(opciones); },
      };
    },
  });
  const generacion = usb.elegir(sesion, "Simulado");
  return { sesion, usb, pasos, generacion, permiso: async () => usb.autorizar(await usb.preparar(artefacto)) };
};

test("preparar no llama al adaptador; la confirmación es opaca y de un solo uso", async () => {
  const { usb, pasos } = caso();
  const propuesta = await usb.preparar(artefacto);
  assert.deepEqual(propuesta, { paquete, sha256: artefacto.sha256, bytes: 6, dispositivo: "Simulado" });
  assert.equal(usb.autorizar({ ...propuesta }), null);
  assert.deepEqual(await usb.instalar(propuesta), { estado: "sin-confirmacion" });
  assert.deepEqual(pasos, []);
  const permiso = usb.autorizar(propuesta);
  assert.equal(usb.autorizar(propuesta), null);
  assert.deepEqual(await usb.instalar(permiso), { estado: "instalado" });
  assert.deepEqual(await usb.instalar(permiso), { estado: "sin-confirmacion" });
  assert.deepEqual(pasos, ["abrir", "cargar", "confirmar"]);
});
test("hash o verificación incorrectos: no se puede confirmar ni abrir", async () => {
  const { usb, pasos } = caso({ verificar: async () => false });
  await assert.rejects(usb.preparar({ ...artefacto, sha256: "a".repeat(64) }), /no coincide/);
  await assert.rejects(usb.preparar(artefacto), /no coincide/);
  await assert.rejects(usb.preparar({ ...artefacto, paquete: "../malo" }), /inválidos/);
  assert.deepEqual(pasos, []);
});
test("reelegir el mismo dispositivo invalida permisos previos e ignora desconexiones viejas", async () => {
  const { usb, sesion, generacion, permiso, pasos } = caso();
  const anterior = await permiso();
  const nueva = usb.elegir(sesion, "Reconectado");
  assert.equal(usb.revocar(generacion), false);
  assert.deepEqual(await usb.instalar(anterior), { estado: "cancelado" });
  assert.deepEqual(pasos, []);
  const nuevo = await permiso();
  assert.equal(usb.revocar(nueva), true);
  assert.deepEqual(await usb.instalar(nuevo), { estado: "cancelado" });
  assert.deepEqual(pasos, []);
});
test("si cambia destino durante verificación se invalida la propuesta", async () => {
  const entrada = espera(), fin = espera();
  const { usb, generacion, pasos } = caso({ verificar: async () => { entrada.resolver(); return fin.promesa; } });
  const p = usb.preparar(artefacto);
  await entrada.promesa;
  assert.equal(usb.revocar(generacion), true);
  fin.resolver(true);
  await assert.rejects(p, /Cambió/);
  assert.deepEqual(pasos, []);
});
test("cancelar antes de confirmar abandona con el mismo destino, sin instalar", async () => {
  const entrada = espera(), fin = espera(), abortar = new AbortController();
  const { usb, permiso, pasos } = caso({ cargar: () => { entrada.resolver(); return fin.promesa; } });
  const p = usb.instalar(await permiso(), { signal: abortar.signal });
  await entrada.promesa;
  abortar.abort();
  fin.resolver();
  assert.deepEqual(await p, { estado: "cancelado" });
  assert.deepEqual(pasos, ["abrir", "cargar", "abandonar"]);
});
test("sin confirmación cierta después del envío no se reintenta ni se abandona", async () => {
  const iniciado = espera(), fin = espera();
  const { usb, generacion, permiso, pasos } = caso({ confirmar: () => { iniciado.resolver(); return fin.promesa; } });
  const a = await permiso(), b = await permiso();
  const pendiente = usb.instalar(a);
  await iniciado.promesa;
  assert.deepEqual(await usb.instalar(b), { estado: "ocupado" });
  usb.revocar(generacion);
  fin.resolver({ estado: "instalado", paquete });
  assert.deepEqual(await pendiente, { estado: "no-confirmado" });
  assert.deepEqual(await usb.instalar(a), { estado: "sin-confirmacion" });
  assert.deepEqual(await usb.instalar(b), { estado: "sin-confirmacion" });
  assert.deepEqual(pasos, ["abrir", "cargar", "confirmar"]);
});
test("recibo para otro paquete no es éxito; rechazo explícito es distinguible", async () => {
  const otro = caso({ confirmar: async () => ({ estado: "instalado", paquete: "mx.apkc.otro" }) });
  assert.deepEqual(await otro.usb.instalar(await otro.permiso()), { estado: "no-confirmado" });
  const rechazo = caso({ confirmar: async () => ({ estado: "rechazado" }) });
  assert.deepEqual(await rechazo.usb.instalar(await rechazo.permiso()), { estado: "rechazado" });
});

test("reemplazar diálogo invalida propuesta y permiso sin perder el destino", async () => {
  const { usb, permiso, pasos } = caso();
  const anterior = await usb.preparar(artefacto), confirmado = await permiso();
  usb.invalidarConfirmaciones();
  assert.equal(usb.autorizar(anterior), null);
  assert.deepEqual(await usb.instalar(confirmado), { estado: "cancelado" });
  assert.deepEqual(pasos, []);
  assert.deepEqual(await usb.instalar(await permiso()), { estado: "instalado" });
});
test("revocar aborta la operación enlazada, sin solicitar otro comando al destino", async () => {
  const empezada = espera();
  const { usb, permiso, generacion, pasos } = caso({
    cargar: ({ signal }) => new Promise((_, rechazar) => {
      signal.addEventListener("abort", () => rechazar(new Error("abortada")), { once: true });
      empezada.resolver();
    }),
  });
  const p = usb.instalar(await permiso());
  await empezada.promesa;
  usb.revocar(generacion);
  assert.deepEqual(await p, { estado: "cancelado" });
  assert.deepEqual(pasos, ["abrir", "cargar"]);
});
test("limpieza sin respuesta caduca y obliga a volver a elegir", async () => {
  const abortar = new AbortController(), aviso = espera();
  const { usb, permiso, pasos } = caso({
    plazoLimpiezaMs: 10,
    cargar: () => abortar.abort(),
    abandonar: ({ signal }) => new Promise(() => {
      signal.addEventListener("abort", () => aviso.resolver(), { once: true });
    }),
  });
  assert.deepEqual(await usb.instalar(await permiso(), { signal: abortar.signal }), { estado: "cancelado" });
  await aviso.promesa;
  assert.deepEqual(pasos, ["abrir", "cargar", "abandonar"]);
  await assert.rejects(usb.preparar(artefacto), /No hay un destino/);
});
