// Deterministic synthetic sources only. No external app, no APK/JAR embedded.
export const PROYECTO_BENCH="01234567-89ab-4cde-8fab-0123456789ab";
export const PERFILES_BENCH=Object.freeze({
  pequeno:Object.freeze({java:12,xml:8,metodos:20,elementos:16}),
  medio:Object.freeze({java:64,xml:32,metodos:72,elementos:60}),
  cota:Object.freeze({java:192,xml:64,metodos:110,elementos:90}),
});
export const CONSULTA_BENCH="BENCH_UNICO_ULTIMO_JAVA";
export const AUSENTE_BENCH="BENCH_NO_EXISTE_091";
const enc=new TextEncoder();
function java(i,n,ultimo) {
  const etiqueta="Clase"+String(i).padStart(3,"0");
  let s="package com.benchmark;\n\nimport android.widget.TextView;\n\npublic class "+etiqueta+" {\n";
  for(let j=0;j<n;j++){
    s+='    /** Método sintético; conserva UTF-16 y texto español: 😀 acción '+i+'/'+j+'. */\n'+
      '    public int calcula'+j+'(int valor) {\n        int base = valor + '+j+';\n'+
      '        if (base > '+i+') { return base * 2; }\n        return base;\n    }\n\n';
  }
  s+="    public TextView titulo;\n";
  if(ultimo)s+="    // "+CONSULTA_BENCH+"\n";
  s+="}\n";
  return i%4===0?"\uFEFF"+s.replaceAll("\n","\r\n"):s;
}
function xml(i,n) {
  let s='<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"\n'+
    '    android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical">\n';
  for(let j=0;j<n;j++)s+='    <TextView android:id="@+id/label_'+i+'_'+j+'" android:layout_width="wrap_content"\n'+
    '        android:layout_height="wrap_content" android:text="Línea '+i+' · '+j+' 😀"/>\n';
  s+="</LinearLayout>\n";
  return i%4===0?"\uFEFF"+s.replaceAll("\n","\r\n"):s;
}
export function crearDataset(nombre) {
  const p=PERFILES_BENCH[nombre];if(!p)throw Error("Perfil desconocido.");
  const archivos={
    "AndroidManifest.xml":'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.benchmark"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="34"/><application android:label="Benchmark"/></manifest>\n',
    "res/values/strings.xml":'<resources><string name="app_name">Benchmark</string><string name="bench_label">Etiqueta de prueba</string></resources>\n',
  };
  for(let i=0;i<p.java;i++)archivos["src/com/benchmark/Clase"+String(i).padStart(3,"0")+".java"]=java(i,p.metodos,i===p.java-1);
  for(let i=0;i<p.xml;i++)archivos["res/layout/layout_"+String(i).padStart(3,"0")+".xml"]=xml(i,p.elementos);
  const entradas=Object.keys(archivos).sort().map(rel=>({rel,ruta:"/proyectos/"+PROYECTO_BENCH+"/"+rel}));
  const bytes=new Map(entradas.map(e=>[e.ruta,enc.encode(archivos[e.rel])]));
  const estadisticas={perfil:nombre,archivos:entradas.length,java:p.java,xml:p.xml+2,
    bytes:[...bytes.values()].reduce((n,b)=>n+b.length,0),
    maxArchivoBytes:Math.max(...[...bytes.values()].map(b=>b.length)),
    lineas:Object.values(archivos).reduce((n,s)=>n+s.split("\n").length-1,0)};
  return {archivos,entradas,bytes,estadisticas};
}
export function cuantiles(muestras) {
  if(!muestras.length||muestras.some(n=>!Number.isFinite(n)||n<0))throw Error("Muestras inválidas.");
  const s=[...muestras].sort((a,b)=>a-b),q=p=>s[Math.max(0,Math.ceil(s.length*p)-1)];
  return {n:s.length,minMs:s[0],p50Ms:q(.5),p95Ms:q(.95),maxMs:s.at(-1),muestrasMs:muestras};
}
