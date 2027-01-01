import test from 'node:test';
import assert from 'node:assert/strict';
import {crearTransporteAndroidStudio} from './android-transporte-studio.mjs';
const signal=new AbortController().signal;
test('text is bounded, Unicode and slash exact, stale session not usable',async()=>{
 const sent=[];
 const model={paquete:'fixture.app',actividad:'Main'};
 const trans=crearTransporteAndroidStudio({enviar:async m=>{
   sent.push(m);
   if(m.tipo==='android-sesion-capacidad')return {tipo:'android-sesion-v1',ok:true,version:1,epoca:'e'};
   if(m.tipo==='android-sesion-abrir')return {tipo:'android-sesion-v1',ok:true,codigo:0,consola:'model',lease:{epoca:'e',sesion:m.sesion,instancia:1}};
   if(m.tipo==='android-sesion-cerrar')return {tipo:'android-sesion-v1',ok:true,cerrada:true};
   return {tipo:'android-sesion-v1',ok:true,codigo:0,consola:'model'};
 },modeloDeSalida:()=>model});
 await trans.abrir({sesion:'one',referencia:{ruta:'/app.apk'},signal});
 const send=(vista,texto,sesion='one')=>trans.orden({sesion,accion:'escribir',datos:{vista,texto},signal});
 for(const texto of ['','space / á 😀','a\n\tb','--pulsar id/evil','x'.repeat(4096)]){
  await send('0x7f010003',texto);assert.equal(sent.at(-1).texto,texto);
  assert.deepEqual(sent.at(-1).lease,{epoca:'e',sesion:'one',instancia:1});
 }
 let n=sent.length;
 for(const [v,t] of [['id/a/b','x'],['--pulsar','x'],['0x00000001','x'.repeat(4097)],['id/message','x\0y'],['id/message','\ud800'],['id/message',42]])await assert.rejects(send(v,t));
 await assert.rejects(send('id/message','hello','other'));assert.equal(sent.length,n);
 await trans.cerrar({sesion:'one'});await assert.rejects(send('id/message','stale'));
});
