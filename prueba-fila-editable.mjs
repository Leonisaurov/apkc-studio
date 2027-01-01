import test from 'node:test';
import assert from 'node:assert/strict';
import {modeloConMinimos,modeloConLineas} from './vista-previa.js';
const ctx={font:'',measureText(t){return {width:t.length*8}}};
const rect=(x,y,ancho,alto)=>({x,y,ancho,alto});
function fixture(texto=''){
 return {paquete:'test.fixture',actividad:'Main',pantalla:{ancho:360,alto:640},raiz:{tipo:'LinearLayout',ancho:'match_parent',alto:'wrap_content',rect:rect(0,0,360,48),hijos:[
  {tipo:'EditText',id:'id/text',idRef:'0x7f010001',ancho:'wrap_content',alto:'wrap_content',pista:'Type text here',textoDinamico:texto,rect:rect(0,0,32,24)},
  {tipo:'Button',id:'id/send',idRef:'0x7f010002',ancho:'wrap_content',alto:'wrap_content',texto:'Send',rect:rect(32,0,48,48)}
 ]}};
}
test('horizontal layout reserves button width after minimum and text measurement',()=>{
 for(const texto of ['', 'diagnostic', 'long '.repeat(100)]){
  const modelo=fixture(texto),copia=JSON.stringify(modelo);
  const minimo=modeloConMinimos(modelo);
  const [a,b]=minimo.raiz.hijos;
  assert.ok(a.rect.x+a.rect.ancho<=b.rect.x);
  const [c,d]=modeloConLineas(ctx,minimo,360,640).raiz.hijos;
  assert.ok(c.rect.x+c.rect.ancho<=d.rect.x+0.001);
  assert.ok(d.rect.x+d.rect.ancho<=360.001);
  assert.equal(JSON.stringify(modelo),copia);
 }
});
