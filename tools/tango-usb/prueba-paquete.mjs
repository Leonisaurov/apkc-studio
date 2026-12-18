import test from "node:test";
import assert from "node:assert/strict";
import { PackageManagerInstallSession } from "@yume-chan/android-bin";
import { adaptadorInstalacionTango } from "../../tango-adaptador.mjs";
import { readFile } from "node:fs/promises";

test("el módulo local incluye un adaptador estrecho y usa la sesión real con un transporte inerte", async () => {
  const tango = await import("./dist/tango-usb.mjs");
  assert.deepEqual(Object.keys(tango), ["crearTangoUsb"]);
  assert.throws(() => tango.crearTangoUsb());
  const adaptador = adaptadorInstalacionTango({PackageManagerInstallSession});
  const llamadas = [];
  const enlace = adaptador.vincular({
    packageManager: {
      async sessionCreate(opciones) { llamadas.push(["crear", opciones]); return 42; },
      async sessionAddSplitStream(id, nombre, size, stream) {
        llamadas.push(["cargar", id, nombre, size, await new Response(stream).text()]);
      },
      async sessionCommit(id) { llamadas.push(["confirmar", id]); },
    },
    cerrarTransporte() { llamadas.push(["cerrar"]); },
  });
  const opts = { paquete: "app.fixture.tango", reemplazar: false };
  const sesion = await adaptador.abrir(enlace.token, opts);
  await assert.rejects(adaptador.abrir(enlace.token, opts));
  await sesion.cargar(new Blob(["inert"]));
  assert.deepEqual(await sesion.confirmar(), { estado: "instalado", paquete: opts.paquete });
  assert.deepEqual(llamadas, [
    ["crear", { packageName: opts.paquete, skipExisting: true }],
    ["cargar", 42, "base.apk", 5, "inert"], ["confirmar", 42], ["cerrar"],
  ]);
});

test("las licencias exactas de las dependencias transitivas se distribuyen con el módulo", async () => {
  const notices = await readFile(new URL("./dist/TANGO-LICENSES.txt", import.meta.url), "utf8");
  assert.match(notices, /@yume-chan\/adb@2\.6\.4 · LICENSE/);
  assert.match(notices, /@yume-chan\/android-bin@2\.1\.0 · LICENSE/);
  assert.match(notices, /Permission is hereby granted/);
});
