import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { borrarPerfilDePrueba, cerrarNavegadorDePrueba } from "./prueba-navegador-limpieza.mjs";

test("limpieza elimina perfil temporal y reintenta solo errores esperados", async () => {
  const perfil = mkdtempSync(join(tmpdir(), "studio-cleanup-test-"));
  writeFileSync(join(perfil, "fixture"), "test");
  assert.equal(await borrarPerfilDePrueba(perfil), null);
  assert.equal(existsSync(perfil), false);
  let intentos = 0;
  assert.equal(await borrarPerfilDePrueba(perfil, async (_ruta, opciones) => {
    assert.equal(opciones.maxRetries, 0);
    if (++intentos < 3) throw Object.assign(new Error("fixture"), { code: "ENOTEMPTY" });
  }), null);
  assert.equal(intentos, 3);
  await assert.rejects(borrarPerfilDePrueba(perfil, async () => {
    throw Object.assign(new Error("fixture"), { code: "EACCES" });
  }), { code: "EACCES" });
});

test("perfil siempre ocupado devuelve aviso en vez de reintentar sin límite", { timeout: 3000 }, async () => {
  assert.equal(await borrarPerfilDePrueba("fixture", async () => {
    throw Object.assign(new Error("fixture"), { code: "EBUSY" });
  }), "EBUSY");
});

for (const responde of [true, false]) {
  test("espera salida del hijo propio: " + (responde ? "SIGTERM" : "recurre a SIGKILL"),
    { timeout: 5000, skip: process.platform === "win32" }, async () => {
      const proceso = spawn(process.execPath, ["-e",
        `process.on("SIGTERM", () => { if (${responde}) process.exit(37); });
          setInterval(() => {}, 100);
          console.log("listo");`], { stdio: ["ignore", "pipe", "inherit"] });
      try {
        await once(proceso.stdout, "data");
        assert.equal(await cerrarNavegadorDePrueba(proceso), true);
        assert.equal(proceso.exitCode, responde ? 37 : null);
        assert.equal(proceso.signalCode, responde ? null : "SIGKILL");
      } finally {
        proceso.kill("SIGKILL");
      }
    });
}
