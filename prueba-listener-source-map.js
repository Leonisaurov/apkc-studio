import assert from "node:assert/strict";
import { capturarFuentesJava, crearMapaFuenteDeBuild, fuenteDeOyente,
  mapaDeFuentesSigueVigente } from "./listener-source-map.js";

function anfitrion(archivos) {
  return {
    async arbol() {
      return { nodos: Object.keys(archivos).map((ruta) => ({ ruta, dir: false })) };
    },
    async bytes(ruta) {
      if (!(ruta in archivos)) throw new Error("missing " + ruta);
      return new TextEncoder().encode(archivos[ruta]);
    },
  };
}

const APK = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const fuentes = {
  "/proyecto/src/main/java/com/demo/MainActivity.java":
    "package com.demo;\npublic class MainActivity { public void sumar(android.view.View v) {} }\n",
  "/proyecto/src/main/java/com/demo/Otros.java":
    "package com.demo;\nclass Otros {}\n",
  "/proyecto/build/generated/com/demo/MainActivity.java":
    "package com.demo; class MainActivity {}\n",
};

const host = anfitrion(fuentes);
const snapshot = await capturarFuentesJava(host, "/proyecto");
assert.equal(snapshot.archivos.length, 2, "generated build sources are not mapped");
const mapa = await crearMapaFuenteDeBuild(host, "/proyecto", APK, snapshot);
assert.ok(mapa);
const callback = { seleccionable: true, archivo: "MainActivity.java", clase: "Lcom/demo/MainActivity$2;",
  metodo: "onClick", proto: "(Landroid/view/View;)V", linea: 20, instanciaVista: 8 };
assert.deepEqual(fuenteDeOyente(mapa, callback), {
  ruta: "/proyecto/src/main/java/com/demo/MainActivity.java", linea: 20,
  sha256: snapshot.archivos[0].ruta.endsWith("MainActivity.java")
    ? snapshot.archivos[0].sha256 : snapshot.archivos[1].sha256,
  artifactSha256: mapa.artifactSha256,
});
assert.equal(await mapaDeFuentesSigueVigente(host, mapa, APK), true);
assert.equal(await mapaDeFuentesSigueVigente(host, mapa, new Uint8Array([9])), false,
  "a different installed APK must not use this source map");
assert.deepEqual(fuenteDeOyente(mapa, { ...callback, seleccionable: false })?.ruta,
  "/proyecto/src/main/java/com/demo/MainActivity.java",
  "source navigation remains read-only and exact even when a detached view cannot be selected");
assert.equal(fuenteDeOyente(mapa, { ...callback, proto: "(Ljava/lang/Object;)V" }), null,
  "unknown callback signatures do not navigate");

const duplicadas = anfitrion({
  "/proyecto/src/a/MainActivity.java": fuentes["/proyecto/src/main/java/com/demo/MainActivity.java"],
  "/proyecto/src/b/MainActivity.java": fuentes["/proyecto/src/main/java/com/demo/MainActivity.java"],
});
const mapaAmbiguo = await crearMapaFuenteDeBuild(duplicadas, "/proyecto", APK);
assert.equal(fuenteDeOyente(mapaAmbiguo, callback), null,
  "duplicate source candidates stay ambiguous even when the basename matches");

fuentes["/proyecto/src/main/java/com/demo/MainActivity.java"] += "// edited after build\n";
assert.equal(await mapaDeFuentesSigueVigente(host, mapa, APK), false,
  "a changed project snapshot invalidates the source map");
console.log("Listener source-map provenance checks passed.");
