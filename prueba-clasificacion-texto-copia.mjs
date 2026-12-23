import {test} from "node:test";
import assert from "node:assert/strict";
import {bytesTexto,formatoTexto,ArchivoNoTextualError} from "./editor-copia-opfs.mjs";
const archivo=datos=>({getFile:async()=>new Blob([datos])});
test("sólo bytes efectivamente leídos clasifican un archivo como no textual",async()=>{
  for(const bytes of [[0,255,24,82],[65,0,66]]) {
    await assert.rejects(bytesTexto(archivo(Uint8Array.from(bytes))),ArchivoNoTextualError);
  }
  for(const error of [new Error("Huella de objeto no coincide."),new TypeError("Error de proveedor")]){
    await assert.rejects(bytesTexto({getFile:async()=>{throw error;}}),e=>e===error);
    await assert.rejects(bytesTexto({getFile:async()=>({size:12,arrayBuffer:async()=>{throw error;}})}),e=>e===error);
  }
  await assert.rejects(bytesTexto(archivo(new Uint8Array(512*1024+1))),e=>!(e instanceof ArchivoNoTextualError)&&/512 KiB/.test(e.message));
  const c=new AbortController();c.abort();
  await assert.rejects(bytesTexto(archivo("texto"),c.signal),e=>!(e instanceof ArchivoNoTextualError)&&e.name==="AbortError");
  const {texto}=await bytesTexto(archivo("a\r\nb\nc\n"));
  assert.equal(formatoTexto(texto).editable,false);
  assert.equal((await bytesTexto(archivo("\ufeffhola\r\n"))).texto,"\ufeffhola\r\n");
});
