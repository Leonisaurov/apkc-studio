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

    await copy.reload();
    await copy.waitForFunction(() => {
      const vista = document.querySelector("#vista");
      return vista && !vista.hidden;
    });
    assert.equal(await copy.locator("#titulo").textContent(), title, "copy registry survives page reload");
    const manifest = await copy.locator("#texto").inputValue();
    await copy.locator("#texto").fill(manifest + "\n<!-- independent copy -->");
    await copy.locator("#guardar").click();
    await copy.waitForTimeout(500);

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
      };
    }, id);
    assert.equal(files.legacy.includes("independent copy"), false, "legacy bytes stay unchanged");
    assert.equal(files.copy.includes("independent copy"), true, "edit is stored under the copy UUID");
    assert.deepEqual(errors, []);
    console.log("PASS: explicit snapshot, saved-copy list, separate editor, reload and isolated OPFS write");
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
