// Recovery of f93dea8: real browser pixel witness, neither external images nor app fixtures.
export async function verificarPaddingImagen(visor) {
  const {pintarModelo,rectsEscalados} = visor;
  const c = document.createElement("canvas");
  const source = document.createElement("canvas");
  source.width = source.height = 48;
  const context = source.getContext("2d");
  context.fillStyle = "#1234ee";
  context.fillRect(0,0,48,48);
  const decoded = await createImageBitmap(source);
  const inline = {ancho:48,alto:48,densidad:160,pixeles:Array(48*48).fill("#1234eeff")};
  const one = (imagen,padding) => {
    const node = {id:"id/icon",tipo:"ImageView",visible:true,rect:{x:8,y:8,ancho:40,alto:40},padding,imagen};
    const modelo = {paquete:"qa.images",pantalla:{x:0,y:0,ancho:80,alto:80},decorSistema:false,
      raiz:{tipo:"LinearLayout",fondo:"#333333",rect:{x:0,y:0,ancho:80,alto:80},hijos:[node]}};
    const salida = pintarModelo(c,modelo,{ancho:80,alto:80});
    const r = rectsEscalados(salida.modelo,salida.ancho,salida.alto).find(v=>v.id==="id/icon");
    const ctx = c.getContext("2d");
    return {box:[r.x,r.y,r.ancho,r.alto],
      pixels:[[35,28],[41,28],[10,10]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data))};
  };
  try {
    const results = [one(inline,{der:8}),one(decoded,{der:8}),one(inline,{}),one(decoded,{}),
      one(inline,{izq:40}),one(decoded,{izq:40})];
    const blue=[18,52,238,255], bg=[51,51,51,255];
    return results.map((result,i) => ({...result,ok:JSON.stringify(result.box)===JSON.stringify([8,8,40,40]) &&
      JSON.stringify(result.pixels)===JSON.stringify(i<2?[blue,bg,bg]:i<4?[blue,blue,blue]:[bg,bg,bg])}));
  } finally { decoded.close(); }
}
