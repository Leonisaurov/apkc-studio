import {test} from "node:test";
import assert from "node:assert/strict";
import {diagnosticarCopia,crearDiagnosticoVivoCopia,COTAS_DIAGNOSTICO} from "./diagnostico-copia.mjs";
const proyectoId="abcdefde-abcd-4abc-8abc-000000000000",otroId="abcdefde-abcd-4abc-8abc-000000000001";
const foto=(ruta,texto,mas={})=>({proyectoId,ruta:"/proyectos/"+proyectoId+"/"+ruta,texto,revision:"r1",contexto:1,...mas});
const analizar=(ruta,texto,recursos)=>diagnosticarCopia(foto(ruta,texto),recursos);
const inventario=(mas={})=>({proyectoId,contexto:1,completo:true,recursos:{string:new Set(["known"])},...mas});
test("Java reutiliza léxico del esquema, ignora comentarios/literales y conserva posiciones UTF-16",()=>{
  const limpio='class A { String s="{ ] 😀"; char c=\'}\'; /* } */ // [\n void f() {} }';
  const r=analizar("src/A.java",limpio);
  assert.equal(r.alcance,"lexico-aproximado");
  assert.equal(r.estado,"listo");
  assert.deepEqual(r.avisos,[]);
  assert.match(r.nota,/no comprueba tipos/);assert.match(r.nota,/No consulta android\.jar/);
  const s='\uFEFFclass A {\r\n String s="😀"; int[] x = ];\r\n}';
  const x=analizar("src/A.java",s);
  const d=x.avisos.find(a=>a.mensaje.includes("distinto"));
  assert.equal(d.linea,2);
  assert.equal(d.inicioFuente,s.lastIndexOf("]"));
  assert.equal(s.slice(d.inicioFuente,d.finFuente),"]");
  const visible=s.slice(1).replaceAll("\r\n","\n");
  assert.equal(visible.slice(d.inicio,d.fin),"]");
  assert.equal(d.columna,Array.from(visible.split("\n")[1].slice(0,visible.split("\n")[1].lastIndexOf("]"))).length+1);
  const mal=analizar("src/A.java","class A { /* sin cerrar");
  assert.equal(mal.estado,"limitado");
  assert.equal(mal.avisos.length,1);
  assert.match(mal.avisos[0].mensaje,/Comentario Java/);
  const escalado=analizar("src/A.java",String.raw`class A \u007b }`);
  assert.equal(escalado.estado,"limitado");
  assert.deepEqual(escalado.avisos,[]);
});
test("XML usa el linter compartido y convierte runes a UTF16 en BOM/CRLF y tabs",()=>{
  const s='\uFEFF<LinearLayout>\r\n\t<TextView android:text="😀" android:texColor="#fff" />\r\n</Otro>';
  const r=analizar("res/layout/main.xml",s);
  assert.equal(r.alcance,"linter-local-parcial");
  const d=r.avisos.find(x=>x.categoria==="atributo-aproximado");
  assert.equal(d.inicioFuente,s.indexOf("android:texColor"));
  assert.equal(d.inicio,s.slice(1).replaceAll("\r\n","\n").indexOf("android:texColor"));
  assert.equal(d.columna,Array.from(s.split("\r\n")[1].slice(0,s.split("\r\n")[1].indexOf("android:texColor"))).length+1);
  assert.match(d.mensaje,/parece una errata/);
  assert.ok(r.avisos.some(x=>x.categoria==="estructura-xml"));
  assert.ok(r.avisos.every(x=>x.nivel==="aviso"));
});
test("No atribuye recursos a otro UUID, época o inventario incompleto; referencias solo orientativas",()=>{
  const s='<TextView android:text="@string/missing" />';
  const r=analizar("res/layout/main.xml",s,inventario());
  assert.equal(r.recursos,"inventario-local");
  assert.equal(r.avisos.filter(x=>x.categoria==="recurso-local").length,1);
  for(const r of [undefined,inventario({proyectoId:otroId}),inventario({contexto:0}),inventario({completo:false})]) {
    const a=analizar("res/layout/main.xml",s,r);
    assert.equal(a.recursos,"sin-inventario");
    assert.equal(a.avisos.filter(x=>x.categoria==="recurso-local").length,0);
  }
  const propio='<resources><string name="foo">@string/missing</string><string name="known">ok</string></resources>';
  assert.ok(!analizar("res/values/strings.xml",propio).avisos.some(x=>x.categoria==="recurso-local"));
});
test("Ámbitos, cotas, extensiones, límite de avisos e inventario excesivo",()=>{
  const s=foto("a.xml","<A/>");
  for(const ruta of ["/proyecto/a.xml","/sdk/android.xml","/proyectos/"+otroId+"/a.xml",
    "/proyectos/"+proyectoId+"/../a.xml","/proyectos/"+proyectoId+"/build/a.xml",
    "/proyectos/"+proyectoId+"//a.xml"]) assert.throws(()=>diagnosticarCopia({...s,ruta}));
  assert.equal(analizar("a.txt","<A").estado,"omitido");
  assert.equal(analizar("a.xml","<".repeat(COTAS_DIAGNOSTICO.marcasXml+1)).estado,"limitado");
  assert.equal(analizar("a.java","x".repeat(COTAS_DIAGNOSTICO.java+1)).estado,"limitado");
  const r=analizar("a.xml","</A>".repeat(100));
  assert.equal(r.estado,"limitado");
  assert.equal(r.avisos.length,COTAS_DIAGNOSTICO.avisos);
  assert.equal(analizar("a.xml","<A/>",inventario({recursos:{string:new Set(Array.from({length:4097},(_,i)=>String(i)))}})).recursos,"sin-inventario");
  assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.avisos)&&Object.isFrozen(r.avisos[0]));
});
test("Debounce, serialización y última-solicitud gana incluso edición/época sin cambio de revisión",async()=>{
  const jobs=new Map(),emitidos=[],cargas=[];
  let id=0;
  const c=crearDiagnosticoVivoCopia({
    publicar:d=>emitidos.push(d),programar:fn=>{jobs.set(++id,fn);return id;},cancelarTimer:i=>jobs.delete(i),
    obtenerRecursos:(s,{signal})=>new Promise(resolve=>cargas.push({s,signal,resolve}))
  });
  const tick=async()=>{const pendientes=[...jobs.values()];jobs.clear();for(const fn of pendientes)fn();await Promise.resolve();await Promise.resolve();};
  const a=foto("a.xml",'<A attr="@string/missing" />');
  assert.equal(c.solicitar(a),true);
  assert.equal(c.solicitar({...a}),false);
  c.solicitar({...a,texto:"<A/>"});
  assert.equal(jobs.size,1);
  await tick();
  assert.equal(cargas.length,1);
  assert.ok(!Object.hasOwn(cargas[0].s,"texto"));
  // No pintar una lectura vieja mientras el nuevo debounce no ha vencido.
  const b=foto("b.xml","<B/>",{contexto:2});
  c.solicitar(b);
  assert.equal(cargas[0].signal.aborted,true);
  cargas[0].resolve(inventario());
  await tick();
  assert.equal(cargas.length,2);
  c.solicitar({...b,contexto:3});
  await tick(); // el tercero queda pendiente sin lanzar carga simultánea
  assert.equal(cargas.length,2);
  cargas[1].resolve(inventario({contexto:2}));await Promise.resolve();await Promise.resolve();
  assert.equal(cargas.length,3);
  cargas[2].resolve(inventario({contexto:3}));await Promise.resolve();await Promise.resolve();
  assert.deepEqual(emitidos.filter(x=>x?.estado==="listo").map(x=>[x.ruta,x.contexto]),[[b.ruta,3]]);
  c.solicitar(foto("a.java","class A{"));
  await tick();
  assert.equal(emitidos.at(-1).lenguaje,"Java");
  assert.equal(emitidos.at(-1).avisos.length,1);
  c.solicitar(a);await tick();c.cancelar();
  cargas.at(-1).resolve(inventario());await Promise.resolve();await Promise.resolve();
  assert.equal(emitidos.at(-1),null);
  c.cerrar();assert.equal(c.solicitar(a),false);
});
