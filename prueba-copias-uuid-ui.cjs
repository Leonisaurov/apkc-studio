const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const url = process.env.STUDIO_URL || "http://127.0.0.1:8787/";
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const context = await browser.newContext();
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(String(e)));
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.LAUNCHER);
    await page.locator("#form [name=name]").fill("UUID copy smoke");
    await page.locator("#form [name=package]").fill("com.example.uuidcopy");
    await page.locator("#crear-proyecto").click();
    await page.waitForFunction(async () => {
      try {
        const root = await navigator.storage.getDirectory();
        const project = await root.getDirectoryHandle("proyecto");
        await project.getFileHandle("AndroidManifest.xml");
        return true;
      } catch { return false; }
    }, null, { timeout: 30000 });
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const res = await (await root.getDirectoryHandle("proyecto")).getDirectoryHandle("res", {create:true});
      const values = await res.getDirectoryHandle("values", {create:true});
      const handle = await values.getFileHandle("strings.xml", {create:true});
      const stream = await handle.createWritable();
      await stream.write('<resources><string name="app_name">UUID copy smoke</string></resources>');
      await stream.close();
    });
    await page.locator('#pestanas button[data-vista="crear"]').click();
    await page.locator("#abrir-copias-proyecto").click();
    await page.locator("#copias-revisar").click();
    await page.waitForFunction(() => !document.querySelector("#copias-detalle").hidden);
    await page.locator("#copias-confirmar").click();
    await page.waitForFunction(() => document.querySelector("#copias-lista").children.length === 1);

    const popupWait = context.waitForEvent("page");
    await page.locator('#copias-lista button[aria-label^="Abrir la copia editable"]').click();
    const copy = await popupWait;
    copy.on("pageerror", e => errors.push(String(e)));
    await copy.waitForURL(/editor-copia\.html#/);
    await copy.waitForFunction(() => {
      const vista = document.querySelector("#vista");
      return vista && !vista.hidden;
    });
    const id = new URL(copy.url()).hash.slice(1);
    const title = await copy.locator("#titulo").textContent();
    assert.match(title, /com\.example\.uuidcopy/);

    const descargaFuentes = copy.waitForEvent("download");
    await copy.locator("#exportar-copia").click();
    const zip = await descargaFuentes;
    assert.match(zip.suggestedFilename(), /\.zip$/);
    await copy.locator("#compilacion summary").click();
    await copy.waitForFunction(() => document.querySelector("#estado-compilar").textContent.includes("No hay un SDK instalado"));

    await copy.reload();
    await copy.waitForFunction(() => {
      const vista = document.querySelector("#vista");
      return vista && !vista.hidden;
    });
    assert.equal(await copy.locator("#titulo").textContent(), title, "copy registry survives page reload");
    const manifest = await copy.locator("#texto").inputValue();
    await copy.locator("#texto").fill(manifest + "\n<!-- independent copy -->");
    await copy.locator("#guardar").click();
    await copy.waitForFunction(() => document.querySelector("#guardar").disabled &&
      document.querySelector("#estado").textContent.includes("Guardado"));

    // Two real tabs on the same UUID must expose a stale draft rather than overwrite
    // a commit from the other tab. Then exercise a real OPFS write rejection and retry.
    const peer = await context.newPage();
    peer.on("pageerror", e => errors.push(String(e)));
    await peer.goto(url + "editor-copia.html#" + id);
    await peer.waitForFunction(() => !document.querySelector("#vista").hidden);
    await peer.waitForFunction(() => !document.querySelector("#archivos").disabled);
    await peer.locator("#archivos").selectOption("res/values/strings.xml");
    await peer.waitForFunction(() => !document.querySelector("#texto").hidden && !!document.querySelector("#texto").value);
    const peerBefore = await peer.locator("#texto").inputValue();
    const peerDraft = peerBefore.replace("UUID copy smoke", "Peer app name");
    assert.notEqual(peerDraft, peerBefore, "fixture string resource is present for a conflicting edit: " + JSON.stringify(peerBefore));
    await peer.locator("#texto").fill(peerDraft);

    await copy.locator("#archivos").selectOption("res/values/strings.xml");
    await copy.waitForFunction(() => !document.querySelector("#texto").hidden && !!document.querySelector("#texto").value);
    const committed = await copy.locator("#texto").inputValue();
    const remoteDraft = committed.replace("UUID copy smoke", "Remote app name");
    assert.notEqual(remoteDraft, committed, "fixture package is present for remote edit");
    await copy.locator("#texto").fill(remoteDraft);
    await copy.locator("#guardar").click();
    await copy.waitForFunction(async () => {
      const root = await navigator.storage.getDirectory();
      const d = await root.getDirectoryHandle("proyectos");
      const id = new URL(location.href).hash.slice(1);
      const p = await d.getDirectoryHandle(id);
      const values = await p.getDirectoryHandle("res");
      const dirs = await values.getDirectoryHandle("values");
      return (await (await dirs.getFileHandle("strings.xml")).getFile()).text()
        .then(text => text.includes("Remote app name"));
    });
    await peer.locator("#guardar").click();
    await peer.waitForFunction(() => document.querySelector("#estado").textContent.includes("Otra pestaña cambió"), null, {timeout:10000});
    assert.equal(await peer.locator("#guardar").isDisabled(), true, "conflicting draft cannot overwrite peer commit");
    assert.match(await peer.locator("#texto").inputValue(), /Peer app name/);
    await peer.locator("#descartar").click();
    await peer.waitForFunction(() => !document.querySelector("#estado").textContent.includes("Otra pestaña cambió"));

    const originalBytes = await peer.evaluate(async id => {
      const root = await navigator.storage.getDirectory();
      const d = await root.getDirectoryHandle("proyectos");
      const project = await d.getDirectoryHandle(id);
      const values = await (await project.getDirectoryHandle("res")).getDirectoryHandle("values");
      const file = await values.getFileHandle("strings.xml");
      const original = FileSystemFileHandle.prototype.createWritable;
      globalThis.__restoreWriter = () => { FileSystemFileHandle.prototype.createWritable = original; };
      FileSystemFileHandle.prototype.createWritable = async function(options) {
        if (this.name === "strings.xml")
          throw new DOMException("fixture OPFS quota", "QuotaExceededError");
        return original.call(this, options);
      };
      return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
    }, id);
    const beforeText = await peer.locator("#texto").inputValue();
    await peer.locator("#texto").fill(beforeText + "\n<!-- retry after quota -->");
    await peer.locator("#guardar").click();
    await peer.waitForFunction(() => document.querySelector("#estado").textContent.includes("fixture OPFS quota"));
    const unchanged = await peer.evaluate(async id => {
      const root = await navigator.storage.getDirectory();
      const p = await (await root.getDirectoryHandle("proyectos")).getDirectoryHandle(id);
      const values=await (await p.getDirectoryHandle("res")).getDirectoryHandle("values");
      return [...new Uint8Array(await (await (await values.getFileHandle("strings.xml")).getFile()).arrayBuffer())];
    }, id);
    assert.deepEqual(unchanged, originalBytes, "failed write leaves the previous committed bytes intact");
    await peer.evaluate(() => globalThis.__restoreWriter());
    await peer.locator("#guardar").click();
    await peer.waitForFunction(() => document.querySelector("#guardar").disabled && document.querySelector("#estado").textContent.includes("Guardado"), null, {timeout:10000});
    await peer.waitForFunction(async () => {
      const root = await navigator.storage.getDirectory();
      const p = await (await root.getDirectoryHandle("proyectos")).getDirectoryHandle(new URL(location.href).hash.slice(1));
      const values=await (await p.getDirectoryHandle("res")).getDirectoryHandle("values");
      return (await (await values.getFileHandle("strings.xml")).getFile()).text()
        .then(text => text.includes("retry after quota"));
    });

    const files = await page.evaluate(async id => {
      async function read(parts) {
        let dir = await navigator.storage.getDirectory();
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        const handle = await dir.getFileHandle(parts.at(-1));
        return await (await handle.getFile()).text();
      }
      return {
        legacy: await read(["proyecto", "AndroidManifest.xml"]),
        copy: await read(["proyectos", id, "AndroidManifest.xml"]),
        strings: await read(["proyectos", id, "res", "values", "strings.xml"]),
      };
    }, id);
    assert.equal(files.legacy.includes("independent copy"), false, "legacy bytes stay unchanged");
    assert.equal(files.copy.includes("independent copy"), true, "edit is stored under the copy UUID");
    assert.equal(files.strings.includes("Remote app name"), true, "peer commit is retained");
    assert.equal(files.strings.includes("retry after quota"), true, "failed OPFS save can be retried");
    assert.deepEqual(errors, []);
    console.log("PASS: explicit snapshot, saved-copy list, separate editor, reload and isolated OPFS write");
    console.log("PASS: two-tab stale draft conflict, durable-write failure preserves bytes, explicit retry succeeds");
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
