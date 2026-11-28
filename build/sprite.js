const puppeteer=require('/opt/npm-tools/node_modules/puppeteer');const fs=require('fs');
(async()=>{const dir='/home/claude/site3/flags';const files=fs.readdirSync(dir).filter(f=>f.endsWith('.svg')).sort();
const CW=240,CH=160,COLS=15,rows=Math.ceil(files.length/COLS);
const items=files.map(f=>({n:f.replace('.svg',''),u:'data:image/svg+xml;base64,'+fs.readFileSync(dir+'/'+f).toString('base64')}));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});const p=await b.newPage();
await p.setContent('<canvas id=c></canvas>');
const idx=await p.evaluate(async(items,CW,CH,COLS,rows)=>{const c=document.getElementById('c');c.width=CW*COLS;c.height=CH*rows;const x=c.getContext('2d');const out={};
 for(let i=0;i<items.length;i++){const im=new Image();im.src=items[i].u;await im.decode();const ar=(im.naturalWidth||3)/(im.naturalHeight||2);let w=Math.min(CW,Math.round(CH*ar)),h=Math.round(w/ar);
  const cx=(i%COLS)*CW,cy=Math.floor(i/COLS)*CH;x.drawImage(im,cx,cy,w,h);out[items[i].n]=[cx,cy,w,h]}
 window._png=c.toDataURL('image/png');return out},items,CW,CH,COLS,rows);
const png=await p.evaluate(()=>window._png);fs.writeFileSync('/home/claude/site3/data/flags.png',Buffer.from(png.split(',')[1],'base64'));
fs.writeFileSync('/home/claude/site3/data/flags.json',JSON.stringify(idx));
// labelled contact sheet for checking
await p.setViewport({width:1500,height:1000});
await p.setContent('<body style="margin:0;font:11px sans-serif;display:grid;grid-template-columns:repeat(12,120px);gap:4px">'+items.map(i=>`<div><img src="${i.u}" style="width:110px;height:74px;object-fit:contain;background:#eee"><br>${i.n}</div>`).join('')+'</body>');
await p.screenshot({path:'/home/claude/test/flagsheet.png',fullPage:true});await b.close();console.log(files.length,'flags', fs.statSync('/home/claude/site3/data/flags.png').size)})();
