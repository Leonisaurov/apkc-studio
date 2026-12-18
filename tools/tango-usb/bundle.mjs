import { build } from "esbuild";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve, sep } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const output = resolve(root, "dist");
const deps = resolve(root, "node_modules");
const lock = JSON.parse(await readFile(resolve(root, "package-lock.json"), "utf8"));
for (const [key, entry] of Object.entries(lock.packages)) {
  if (!key) continue;
  if (!entry.resolved?.startsWith("https://registry.npmjs.org/") ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity ?? "")) {
    throw new Error("Dependencia sin procedencia o integridad fija: " + key);
  }
  if (key.includes("adb-credential-web")) throw new Error("Almacenamiento persistente de claves no permitido");
}
const result = await build({
  absWorkingDir: root,
  entryPoints: ["entrada.mjs"],
  outfile: "tango-usb.mjs",
  bundle: true, format: "esm", platform: "browser", target: "es2022",
  // Disable the upstream eager singleton; our bridge creates its own manager
  // on a trusted gesture and reads navigator.usb explicitly via Reflect.
  define: { "globalThis.navigator.usb": "undefined" },
  minify: true, legalComments: "inline", sourcemap: false, metafile: true, write: false,
});
const [bundle] = result.outputFiles;
if (Object.values(result.metafile.outputs).some(out => out.imports.length)) {
  throw new Error("El paquete conserva importaciones externas");
}

const notices = ["Tango USB para APKC Studio: licencias del código incluido\n"];
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const path = resolve(root, input);
  if (!path.startsWith(deps + sep)) continue;
  const segments = path.slice(deps.length + 1).split(sep);
  packages.add(segments.slice(0, segments[0].startsWith("@") ? 2 : 1).join("/"));
}
for (const name of [...packages].sort()) {
  const dir = resolve(deps, name);
  const data = JSON.parse(await readFile(resolve(dir, "package.json"), "utf8"));
  if (data.version !== lock.packages["node_modules/" + name]?.version) {
    throw new Error("Dependencia no coincide con el lock: " + name);
  }
  const files = (await readdir(dir)).filter(f => /^(licen[cs]e|copying|notice)(\.|$)/i.test(f)).sort();
  if (!files.some(f => /^(licen[cs]e|copying)(\.|$)/i.test(f))) {
    throw new Error("Falta licencia para " + name);
  }
  for (const file of files) {
    notices.push(name + "@" + data.version + " · " + file + "\n" +
      (await readFile(resolve(dir, file), "utf8")).trim() + "\n");
  }
}
await mkdir(output, { recursive: true });
await writeFile(resolve(output, "tango-usb.mjs"), bundle.contents);
await writeFile(resolve(output, "TANGO-LICENSES.txt"), notices.join("\n"));
