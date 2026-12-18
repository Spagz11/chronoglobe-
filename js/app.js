/* Chronoglobe — the map app. Loaded by index.html after d3 (vendor/d3.min.js) and MapLibre (vendor/maplibre-gl.js).
   Sections: helpers · state · border data (two levels of detail) · flags · Wikidata snapshot · Wikipedia · map layers ·
   overlay (names, capitals, flags, wars, battles) · time · camera · hover/tap · cards · wars panel · search ·
   controls · share links · modal · bottom sheet · timeline strip · start-up. */
{
/* ---------- helpers ---------- */
const $=id=>document.getElementById(id);
const ov=$('ov'),ctx=ov.getContext('2d');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MON=['January','February','March','April','May','June','July','August','September','October','November','December'];
const fy=y=>y<0?(-y).toLocaleString('en-US')+' BCE':y+' CE';
const clean=n=>n.replace(/^\((.*)\)$/,'$1');
const K=(y,m,d)=>y*512+m*32+d; // m = 1..12; there is no year 0 (1 BCE is -1)
const kY=k=>Math.floor(k/512),kM=k=>(k-kY(k)*512)>>5,kD=k=>(k-kY(k)*512)&31;
const fk=k=>{const y=kY(k),m=kM(k),d=kD(k);return (m===1&&d===1)||(m===12&&d===31)?fy(y):`${d} ${MON[m-1].slice(0,3)} ${fy(y)}`};
const wholeYear=(f,t)=>kY(f)===kY(t)&&kM(f)===1&&kD(f)===1&&kM(t)===12&&kD(t)===31;
const ERAS=[['Prehistory',-123000,-3401,'#8d7b68'],['Bronze Age',-3400,-801,'#c08a3e'],['Classical',-800,499,'#b5523b'],['Medieval',500,1491,'#5d7a3a'],['Early modern',1492,1799,'#2f6f8f'],['Modern',1800,2024,'#4b4fa8']];
const PAL=['#e07a5f','#81b29a','#f2cc8f','#9c89b8','#f4a259','#5b8e7d','#bc4b51','#8cb369','#e9c46a','#6d9dc5','#d4a5a5','#a3a380','#c97c5d','#7fb7be','#d8973c','#b56576','#92a8d1','#c9b458','#70a37f','#e5989b'];
const hash=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0};
const colorOf=n=>PAL[hash(n)%PAL.length];
const MINY=-123000,MAXY=2024;
const BP=[[0,-123000],[4,-10000],[10,-3400],[30,-500],[58,1500],[78,1886],[100,2024]];
function posToYear(p){p/=100;for(let i=1;i<BP.length;i++)if(p<=BP[i][0])return Math.round(BP[i-1][1]+(p-BP[i-1][0])/(BP[i][0]-BP[i-1][0])*(BP[i][1]-BP[i-1][1]));return MAXY}
function yearToPos(y){for(let i=1;i<BP.length;i++)if(y<=BP[i][1])return 100*(BP[i-1][0]+(y-BP[i-1][1])/(BP[i][1]-BP[i-1][1])*(BP[i][0]-BP[i-1][0]));return 10000}
const dim=(y,m)=>[31,(y%4===0&&(y%100!==0||y%400===0))?29:28,31,30,31,30,31,31,30,31,30,31][m];
const overlaps=(b,boxes)=>boxes.some(o=>b[0]<o[2]&&b[2]>o[0]&&b[1]<o[3]&&b[3]>o[1]);
const TW=new Map();function textW(font,t){const key=font+'|'+t;let w=TW.get(key);if(w==null){ctx.font=font;w=ctx.measureText(t).width;if(TW.size>6000)TW.clear();TW.set(key,w)}return w}

/* ---------- state ---------- */
const SAT_TILES='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'; // Esri World Imagery (credit in Sources)
const DEM_TILES='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'; // AWS Terrain Tiles (open data)
const DETAIL_ZOOM=4.3;   // at or above this zoom the detailed borders (data/hi/) are used
let W=0,H=0,DPR=1,chunks=[],NM=[],Q=[200,1000],landFC=null,CAPS=[];
let feats=[],conts=[],rels=[],caps=[],featByName=new Map(),contByName=new Map();
let date={y:1914,m:6,d:28},unit='day',ystep=1,speed=400,shownK=null,shownLod=0,playing=null;
let flat=false,base='sat',fill='colour',terrain=false,showLabels=true,showCaps=true,showFlags=true,showWars=true,showBats=true,useWD=true;
let sel=null,hover=null,selWar=null,selBat=null;
let map=null,mapReady=false,satFail=0,satOK=false;
let WARS=null,warsNow=[],BATS=null,batsNow=[];
const dkey=()=>K(date.y,date.m+1,date.d);
const EMPTY={type:'FeatureCollection',features:[]};

/* ---------- border data: chunks by period, two levels of detail ---------- */
function decRing(a,q){const r=[[a[0]/q,a[1]/q]];let x=a[0],y=a[1];for(let i=2;i<a.length;i+=2){x+=a[i];y+=a[i+1];r.push([x/q,y/q])}return r}
/* Records carry their area, label point and bounds (computed when the data is built), so nothing heavy runs here. */
function prepRow(row,q){
  const geo={type:'MultiPolygon',coordinates:row.g.map(p=>p.map(r=>decRing(r,q)))};
  const N=NM[row.i],own=row.o!=null?NM[row.o][0]:'';
  let a=row.a,l=row.l,la=row.la,b=row.b;
  if(a==null){a=d3.geoArea(geo);b=d3.geoBounds(geo);let best=geo.coordinates[0];la=-1;for(const p of geo.coordinates){const x=d3.geoArea({type:'Polygon',coordinates:p});if(x>la){la=x;best=p}}l=d3.geoCentroid({type:'Polygon',coordinates:best})}
  return {id:row.i,n:N[0],k:N[1],mem:N[2]?N[2].split(';'):[],q:N[4]||'',o:own,st:row.st||'',fl:row.fl||'',f:row.f,t:row.t,geo,bounds:b,lp:l,la,area:a};
}
function chunkOf(y){const i=chunks.findIndex(c=>y>=c[0]&&y<=c[1]);return i<0?(y<chunks[0][0]?0:chunks.length-1):i}
const chunkCache=[new Map(),new Map()],CACHE_MAX=[14,5];
function loadChunk(i,lod){
  if(i<0||i>=chunks.length)return Promise.resolve([]);
  const c=chunkCache[lod];
  if(c.has(i)){const p=c.get(i);c.delete(i);c.set(i,p);return p}   // most recently used goes last
  const p=fetch((lod?'data/hi/':'data/')+chunks[i][2]).then(r=>{if(!r.ok)throw new Error(r.status);return r.json()}).then(a=>a.map(r=>prepRow(r,Q[lod])));
  c.set(i,p);p.catch(()=>c.delete(i));
  while(c.size>CACHE_MAX[lod])c.delete(c.keys().next().value);
  return p;
}
const lodNow=()=>mapReady&&map.getZoom()>=DETAIL_ZOOM?1:0;
let reqK=null,busyN=0;
function busy(on){busyN=Math.max(0,busyN+(on?1:-1));$('prog').classList.toggle('on',busyN>0)}
async function showDate(force){
  const k=dkey(),lod=lodNow();if(k===shownK&&lod===shownLod&&!force)return;reqK=k;const ci=chunkOf(date.y);
  busy(true);
  try{
    // detailed level: show the quick overview first if the detail isn't loaded yet
    if(lod&&!chunkCache[1].has(ci)&&shownK!==k){const lo=await loadChunk(ci,0);if(reqK!==k)return;display(lo,k,0)}
    const rows=await loadChunk(ci,lod);if(reqK!==k)return;display(rows,k,lod);
  }catch(e){$('yrsub').textContent='Could not load borders for this period. Check your connection.'}
  finally{busy(false)}
  const idle=window.requestIdleCallback||(f=>setTimeout(f,300));
  idle(()=>{loadChunk(ci+1,0);if(ci>0)loadChunk(ci-1,0)});
}
function display(rows,k,lod){
  const act=rows.filter(r=>r.f<=k&&r.t>=k);
  feats=act.filter(r=>r.k==='p').sort((a,b)=>b.area-a.area);conts=act.filter(r=>r.k==='c');rels=act.filter(r=>r.k==='r');
  featByName=new Map(feats.map(f=>[f.n,f]));contByName=new Map(conts.map(f=>[f.n,f]));
  /* Members of an empire (e.g. the states of the Holy Roman Empire) share the colour of the largest empire they belong
     to at this date; their own borders stay visible as thinner lines. Colonies take their ruler's colour. */
  for(const f of feats){
    const inside=f.mem.filter(m=>contByName.has(m)).sort((a,b)=>contByName.get(b).area-contByName.get(a).area);
    f.mc=inside[0]||'';f.col=colorOf(f.o||f.mc||f.n);
  }
  const same=shownK===k;shownK=k;shownLod=lod;
  if(sel){const m=act.find(f=>f.n===sel.n);sel=m||null;if(!m)closeInfo()}
  hover=null;refresh(true,!same);
}
/* Everything that depends on the date: capitals, Wikidata flags, wars, battles, map data, open card. */
function refresh(newBorders,animate=true){
  const k=shownK;if(k==null)return;
  caps=CAPS.filter(c=>c[4]<=k&&c[5]>=k);
  if(useWD){const have=new Set(caps.map(c=>c[3]));
    for(const f of [...feats,...conts]){if(!f.q||have.has(f.n))continue;for(const c of wdCapsAt(f,k)){caps.push(c);have.add(f.n)}}}
  for(const f of feats){f.wdFlag=null;if(!f.fl&&useWD)f.wdFlag=wdFlagAt(f,k)}
  warsNow=WARS?WARS.filter(w=>w[3]<=k&&w[4]>=k):[];updateWars();
  const k0=K(date.y===1?-1:date.y-1,date.m+1,date.d);batsNow=BATS?BATS.filter(b=>b[3]<=k&&b[4]>=k0):[];
  if(newBorders)pushData(animate);updateSub();redraw();
  if(sel&&$('info').dataset.kind==='nation')showInfo(sel,true);
}

/* ---------- flags ---------- */
let SPR=null,SPI=null,WSPR=null,WSPI=null;const flagURL=new Map();
function sprite(im,idx,key){if(!im||!idx||!idx[key])return null;const [sx,sy,w,h]=idx[key];return {im,sx,sy,w,h}}
/* The flag for a nation at this date: its own flag file, else a dated Wikidata flag (saved sprite sheet). */
function flagOf(f){return (f.fl&&sprite(SPR,SPI,f.fl))||(f.wdFlag&&sprite(WSPR,WSPI,f.wdFlag.file))||null}
function flagDataURL(F,key){if(!F)return '';if(!flagURL.has(key)){const c=document.createElement('canvas');c.width=F.w;c.height=F.h;c.getContext('2d').drawImage(F.im,F.sx,F.sy,F.w,F.h,0,0,F.w,F.h);flagURL.set(key,c.toDataURL('image/png'))}return flagURL.get(key)}
function loadSprite(json,png){return fetch(json).then(r=>{if(!r.ok)throw 0;return r.json()}).then(j=>fetch(png).then(r=>r.blob()).then(b=>createImageBitmap(b)).then(im=>[j,im]))}

/* ---------- Wikidata (saved snapshot from build/wikidata.py): capitals, flags, founded/ended ---------- */
const WD=new Map();
function loadWD(){
  fetch('data/wikidata.json').then(r=>{if(!r.ok)throw 0;return r.json()}).then(j=>{
    for(const [q,v] of Object.entries(j.q))WD.set(q,{
      cap:v.cap.map(c=>({name:c[0],qid:c[1],lon:c[2],lat:c[3],s:c[4],e:c[5],dated:!!c[6],vague:!!c[7]})),
      flag:v.flag.map(f=>({file:f[0],s:f[1],e:f[2],dated:!!f[3],vague:!!f[4]})),inc:v.inc,dis:v.dis});
    refresh();
  }).catch(()=>{});
  loadSprite('data/flags-wd.json','data/flags-wd.png').then(([j,im])=>{WSPI=j;WSPR=im;refresh()}).catch(()=>{});
}
/* Dated statements -> periods. Only a start: it ends the day before the next one starts (or at the record's end).
   Only an end: it starts at the record's start. Dates vaguer than a year are not used. */
function periods(list,row){
  const okd=list.filter(x=>x.dated&&!x.vague);
  return okd.map(x=>{let s=x.s,e=x.e;if(s==null)s=row[5];
    if(e==null){const later=okd.filter(y=>y!==x&&y.s!=null&&y.s>s).map(y=>y.s);e=later.length?Math.min(...later)-1:row[6]}
    return {...x,from:s,to:e}});
}
function wdCapsAt(f,k){
  const v=WD.get(f.q);if(!v||!v.cap.length)return [];const row=NM[f.id];
  const out=periods(v.cap,row).filter(c=>c.from<=k&&c.to>=k&&c.lon!=null).map(c=>[c.name,c.lon,c.lat,f.n,c.from,c.to,0,{wd:f.q,dated:true}]);
  if(out.length)return out;
  // a single capital with no dates at all is shown, labelled as undated
  if(v.cap.length===1&&!v.cap[0].dated&&v.cap[0].lon!=null){const c=v.cap[0];return [[c.name,c.lon,c.lat,f.n,row[5],row[6],0,{wd:f.q,dated:false}]]}
  return [];
}
// only flags with known dates of use, and only if their picture is in the sprite
function wdFlagAt(f,k){const v=WD.get(f.q);if(!v||!WSPI)return null;const p=periods(v.flag,NM[f.id]).filter(x=>x.from<=k&&x.to>=k&&WSPI[x.file]);return p[0]||null}

/* ---------- Wikipedia summaries (live, cached for the session) ---------- */
const WIKI=new Map();
function wikiSummary(title){
  if(!title)return Promise.resolve(null);
  if(!WIKI.has(title))WIKI.set(title,fetch('https://en.wikipedia.org/api/rest_v1/page/summary/'+encodeURIComponent(title.replace(/ /g,'_'))+'?redirect=true')
    .then(r=>r.ok?r.json():null).then(j=>j&&j.type!=='disambiguation'&&j.extract?{text:j.extract,img:j.thumbnail&&j.thumbnail.source,url:j.content_urls&&j.content_urls.desktop.page}:null)
    .catch(()=>{WIKI.delete(title);return null}));
  return WIKI.get(title);
}
function fillWiki(title,tok){
  wikiSummary(title).then(w=>{const i=$('info');if(!w||i.dataset.tok!==tok)return;const slot=i.querySelector('.wk');if(!slot)return;
    slot.innerHTML=`<p class="wiki">${esc(w.text)}</p><p class="src">From <a href="${esc(w.url||'#')}" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA) · <button class="lnk more-wk">more</button></p>`;
    const m=slot.querySelector('.more-wk');m.onclick=()=>{const p=slot.querySelector('.wiki');p.classList.toggle('open');m.textContent=p.classList.contains('open')?'less':'more'};
    if(w.img&&!i.querySelector('.hero')){const im=new Image();im.className='hero';im.alt='';im.decoding='async';im.src=w.img;im.onerror=()=>im.remove();i.querySelector('.x').after(im)}
  });
}

/* ---------- map layers ---------- */
/* Borders live in two identical layer sets, A and B. A new date goes into the hidden set, which fades in while the old
   one fades out, so changes look smooth. The shapes themselves are never altered or blended. */
let act='A',fadeT=1,fadeRaf=0,waitTok=0,shownOnce=false;
const other=P=>P==='A'?'B':'A',fadeOf=P=>P===act?fadeT:1-fadeT;
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
function buildFC(){
  const fs=[];let uid=0;
  for(const f of feats)fs.push({type:'Feature',id:uid,properties:{uid:uid++,n:f.n,k:'p',col:f.col,sub:!!(f.o||f.mc)},geometry:f.geo});
  for(const f of conts)fs.push({type:'Feature',id:uid,properties:{uid:uid++,n:f.n,k:'c'},geometry:f.geo});
  for(const f of rels)fs.push({type:'Feature',id:uid,properties:{uid:uid++,n:f.n,k:'r'},geometry:f.geo});
  return {type:'FeatureCollection',features:fs};
}
function finishFade(){waitTok++;if(fadeRaf){cancelAnimationFrame(fadeRaf);fadeRaf=0}if(fadeT<1){fadeT=1;map.getSource('nat'+other(act)).setData(EMPTY)}setOpacity()}
function pushData(animate){
  if(!mapReady)return;
  setHover(null);
  const fc=buildFC();
  if(!animate||reduceMotion||!shownOnce){finishFade();map.getSource('nat'+act).setData(fc);shownOnce=true;styleLayers();return}
  finishFade();
  const old=act;act=other(act);fadeT=0;
  map.getSource('nat'+act).setData(fc);styleLayers();
  const dur=playing?Math.max(120,Math.min(320,speed*.7)):360,tok=++waitTok;
  const start=()=>{if(tok!==waitTok)return;const t0=performance.now();
    const stepF=now=>{if(tok!==waitTok)return;fadeT=Math.min(1,(now-t0)/dur);setOpacity();if(fadeT<1)fadeRaf=requestAnimationFrame(stepF);else{fadeRaf=0;map.getSource('nat'+old).setData(EMPTY)}};
    fadeRaf=requestAnimationFrame(stepF)};
  // fade once the new shapes are ready to draw (or after 700 ms at most)
  let done=false;const go=()=>{if(done)return;done=true;map.off('sourcedata',h);start()};
  const h=e=>{if(e.sourceId==='nat'+act&&e.isSourceLoaded)go()};map.on('sourcedata',h);setTimeout(go,700);
}
function setOpacity(){
  if(!mapReady)return;const S=base==='sat',lo=S?.4:.82,hi=S?.62:1,hot=['boolean',['feature-state','hot'],false];
  const isSel=['==',['get','n'],sel?sel.n:'\u0000'];
  for(const P of ['A','B']){const a=fadeOf(P);
    map.setPaintProperty(P+'fill','fill-opacity',fill==='none'?0:['*',a,['case',['any',hot,isSel],hi,lo]]);
    map.setPaintProperty(P+'case','line-opacity',a*(S?.55:.25));
    for(const L of ['line-p','line-c','line-r','sel-halo','sel-line'])map.setPaintProperty(P+L,'line-opacity',a)}
}
function styleLayers(){
  if(!mapReady)return;const S=base==='sat';
  map.setLayoutProperty('sat','visibility',S?'visible':'none');
  map.setLayoutProperty('land','visibility',S?'none':'visible');
  map.setLayoutProperty('shade','visibility',terrain||!S?'visible':'none');
  map.setPaintProperty('sea','background-color',S?'#0b1a33':'#4f7fad');
  const ink=S?'255,255,255':'40,35,30',isSel=['==',['get','n'],sel?sel.n:'\u0000'];
  for(const P of ['A','B']){
    map.setPaintProperty(P+'line-p','line-color',['case',['get','sub'],`rgba(${ink},.5)`,`rgba(${ink},.92)`]);
    map.setPaintProperty(P+'line-c','line-color',`rgba(${ink},.95)`);map.setPaintProperty(P+'line-r','line-color',`rgba(${ink},.75)`);
    map.setPaintProperty(P+'case','line-color',S?'#000':'#fff');
    map.setFilter(P+'sel-halo',['all',['==',['get','k'],'p'],isSel]);map.setFilter(P+'sel-line',['all',['==',['get','k'],'p'],isSel]);
  }
  setOpacity();
}
/* Line width grows as you zoom in. MapLibre needs the zoom curve outermost, so a choice (e.g. member or not) goes inside each stop. */
const zw=(a,b,c)=>['interpolate',['linear'],['zoom'],1,a,5,b,9,c];
const zwIf=(cond,yes,no)=>['interpolate',['linear'],['zoom'],1,['case',cond,yes[0],no[0]],5,['case',cond,yes[1],no[1]],9,['case',cond,yes[2],no[2]]];
function natLayers(P){const src='nat'+P;return [
  {id:P+'fill',type:'fill',source:src,filter:['==',['get','k'],'p'],paint:{'fill-color':['get','col'],'fill-opacity':0,'fill-antialias':false}},
  {id:P+'case',type:'line',source:src,filter:['!=',['get','k'],'r'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-color':'#000','line-width':zwIf(['==',['get','k'],'c'],[2.6,3.6,5.2],[1.7,2.4,3.4]),'line-blur':.5,'line-opacity':0}},
  {id:P+'line-p',type:'line',source:src,filter:['==',['get','k'],'p'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-width':zwIf(['get','sub'],[.35,.6,1],[.7,1.1,1.7]),'line-opacity':0}},
  {id:P+'line-c',type:'line',source:src,filter:['==',['get','k'],'c'],layout:{'line-join':'round','line-cap':'round'},paint:{'line-width':zw(1.2,1.8,2.8),'line-opacity':0}},
  {id:P+'line-r',type:'line',source:src,filter:['==',['get','k'],'r'],paint:{'line-width':zw(1,1.3,2),'line-dasharray':[4,3],'line-opacity':0}},
  {id:P+'sel-halo',type:'line',source:src,filter:['==',['get','k'],'none'],layout:{'line-join':'round'},paint:{'line-color':'#fff','line-width':zw(3,4,6),'line-opacity':0}},
  {id:P+'sel-line',type:'line',source:src,filter:['==',['get','k'],'none'],layout:{'line-join':'round'},paint:{'line-color':'#2f7de1','line-width':zw(1.6,2.2,3.2),'line-opacity':0}}]}
const initialZoom=()=>Math.max(0,Math.log2(Math.min(W,H)*0.42*2*Math.PI/512));
function tlPad(){const h=$('tl').offsetHeight||170;return {top:Math.min(70,H*.1),bottom:h+12,left:0,right:0}}
function makeMap(){
  const src={type:'geojson',data:EMPTY,tolerance:.3,buffer:64};
  const style={version:8,projection:{type:flat?'mercator':'globe'},
    sky:{'atmosphere-blend':['interpolate',['linear'],['zoom'],0,1,5,1,7,0]},
    sources:{
      sat:{type:'raster',tiles:[SAT_TILES],tileSize:256,maxzoom:19},
      dem:{type:'raster-dem',tiles:[DEM_TILES],encoding:'terrarium',tileSize:256,maxzoom:14},
      land:{type:'geojson',data:landFC||EMPTY},
      natA:{...src},natB:{...src}},
    layers:[
      {id:'sea',type:'background',paint:{'background-color':'#0b1a33'}},
      {id:'land',type:'fill',source:'land',layout:{visibility:'none'},paint:{'fill-color':'#e9e4d6'}},
      {id:'sat',type:'raster',source:'sat',paint:{'raster-fade-duration':150}},
      {id:'shade',type:'hillshade',source:'dem',layout:{visibility:'none'},paint:{'hillshade-exaggeration':.35,'hillshade-shadow-color':'rgba(40,30,20,.5)','hillshade-highlight-color':'rgba(255,255,255,.25)'}},
      ...natLayers('A'),...natLayers('B')]};
  map=new maplibregl.Map({container:'map',style,center:[15,30],zoom:initialZoom(),minZoom:0,maxZoom:18.5,attributionControl:false,keyboard:false,
    renderWorldCopies:true,fadeDuration:0,canvasContextAttributes:{antialias:true}});
  window.cgMap=map; // handy for debugging in the browser console
  map.once('style.load',()=>{mapReady=true;map.setPadding(tlPad());if(START.view){map.jumpTo(START.view);START.view=null}if(terrain)setTerrain(true,false);refresh(true,false);showDate(true);$('load').classList.add('gone')});
  map.on('render',redraw);
  map.on('error',e=>{const id=e.sourceId||(e.source&&e.source.id);if(id==='sat'){satFail++;if(!satOK&&satFail>=6&&base==='sat'){base='atlas';setBaseUI('atlas');styleLayers();toast('Satellite photos could not load, so the atlas map is shown.')}}else if(id!=='dem')console.error('Map:',e.error&&e.error.message)});
  map.on('sourcedata',e=>{if(e.sourceId==='sat'&&e.tile&&e.tile.state==='loaded')satOK=true});
  map.on('rotate',()=>{$('compass').firstElementChild.style.transform=`rotate(${-map.getBearing()}deg)`});
  map.on('zoomend',()=>{if(lodNow()!==shownLod)showDate(true)});
  map.on('moveend',saveURL);
  map.on('mousemove',e=>hoverAt(e.point.x,e.point.y));
  map.on('mouseout',()=>{setHover(null);$('tip').style.display='none'});
  map.on('click',e=>clickAt(e.point.x,e.point.y));
  map.on('movestart',e=>{if(e.originalEvent)closePanels()});
}
let hoverUid=null,hoverSrc=null;
function setHover(f,uid){if(!mapReady)return;if(hoverUid!=null&&hoverSrc)map.setFeatureState({source:hoverSrc,id:hoverUid},{hot:false});hoverUid=f?uid:null;hover=f;hoverSrc='nat'+act;if(hoverUid!=null)map.setFeatureState({source:hoverSrc,id:hoverUid},{hot:true})}
let toastT=0;
function toast(s,ms=3500){const t=$('toast');clearTimeout(toastT);if(!s){t.classList.remove('on');return}t.textContent=s;t.classList.add('on');if(ms)toastT=setTimeout(()=>t.classList.remove('on'),ms)}
/* 3D terrain: real elevation under the satellite photos; the 3D button also tilts the camera. */
function setTerrain(on,tilt=true){
  terrain=on;$('terChk').checked=on;$('tilt').setAttribute('aria-pressed',on);
  if(!mapReady)return;
  try{map.setTerrain(on?{source:'dem',exaggeration:1.4}:null)}catch(e){console.warn(e)}
  styleLayers();if(tilt)map.easeTo({pitch:on?62:0,duration:900});
  saveURL();
}

/* ---------- overlay: names, capitals, flags, wars, battles (a canvas above the map) ---------- */
function resize(){DPR=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;ov.width=W*DPR;ov.height=H*DPR;drawStars();if(map){map.resize();if(mapReady)map.setPadding(tlPad())}densSoon();redraw()}
function drawStars(){const s=$('stars'),g=s.getContext('2d');s.width=W*DPR;s.height=H*DPR;g.setTransform(DPR,0,0,DPR,0,0);let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<260;i++){g.fillStyle=`rgba(255,255,255,${rnd()*.6+.2})`;const r=rnd()*1.2+.2;g.fillRect(rnd()*W,rnd()*H,r,r)}}
const radiusPx=()=>512*2**map.getZoom()/(2*Math.PI);          // size of the globe on screen, in pixels
const viewK=()=>radiusPx()/(Math.min(W,H)*0.42);               // 1 = whole globe fits the screen
function proj(ll){
  if(!flat){const t=map.transform;
    if(t&&t.isLocationOccluded){try{if(t.isLocationOccluded(new maplibregl.LngLat(ll[0],ll[1])))return null}catch(e){}}  // behind the globe
    const c=map.getCenter();if(d3.geoDistance(ll,[c.lng,c.lat])>1.4)return null}
  const p=map.project(ll);return [p.x,p.y];
}
const onScreen=(p,m)=>p&&p[0]>=-m&&p[0]<=W+m&&p[1]>=-m&&p[1]<=H+m;
let raf=0;const redraw=()=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw()})};
function draw(){
  if(!W||!mapReady)return;ctx.setTransform(DPR,0,0,DPR,0,0);ctx.clearRect(0,0,W,H);
  const S=base==='sat',boxes=[];
  const capDrawn=showCaps?drawCaps(boxes,S):[];
  if(showLabels)labels(boxes,S);
  if(showFlags)drawFlags(boxes,capDrawn);
  if(showBats)drawBats(boxes);
  if(showWars)drawWars(S,boxes);
}
const halo=(S,a)=>S?`rgba(0,0,0,${a})`:`rgba(255,255,255,${a+.15})`;
let capPts=[];
function drawCaps(boxes,S){
  capPts=[];const k=viewK(),big=k>=2.2,r2=radiusPx()**2,drawn=[],F='600 12px Figtree,sans-serif';
  for(const c of caps){const sf=featByName.get(c[3])||contByName.get(c[3]);if(k<3&&(!sf||sf.la*r2<(W<600?4000:1800)))continue;
    const dep=c[6]===1;if(dep&&k<1.6)continue;
    const p=proj([c[1],c[2]]);if(!onScreen(p,5))continue;
    capPts.push([p[0],p[1],c]);drawn.push([p[0],p[1],c,sf]);
    ctx.beginPath();ctx.arc(p[0],p[1],dep?2.6:3.6,0,7);ctx.fillStyle=dep?'#fff':'#c81e1e';ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle=dep?'#333':'#fff';
    if(c[7]&&!c[7].dated)ctx.setLineDash([2,2]);ctx.stroke();ctx.setLineDash([]);
    boxes.push([p[0]-5,p[1]-5,p[0]+5,p[1]+5]);
    if(big&&!dep||k>=4){const w=textW(F,c[0]),b=[p[0]+6,p[1]-8,p[0]+8+w,p[1]+8];if(overlaps(b,boxes))continue;boxes.push(b);
      ctx.font=F;ctx.textAlign='left';ctx.textBaseline='middle';ctx.lineWidth=3;ctx.strokeStyle=halo(S,.75);ctx.strokeText(c[0],p[0]+7,p[1]);ctx.fillStyle=S?'#fff':'#222';ctx.fillText(c[0],p[0]+7,p[1])}
  }
  return drawn;
}
/* Flags as small icons: above the capital's dot; for a nation with no known capital, above its name. */
function drawFlags(boxes,capDrawn){
  const k=viewK(),hgt=k<1.6?12:k<3?15:19,r2=radiusPx()**2,done=new Set();
  const put=(F,x,y)=>{const w=Math.min(hgt*2,hgt*F.w/F.h),b=[x-w/2-1,y-hgt-1,x+w/2+1,y+1];
    if(b[2]<0||b[0]>W||b[3]<0||b[1]>H||overlaps(b,boxes))return false;
    ctx.save();ctx.shadowColor='rgba(0,0,0,.5)';ctx.shadowBlur=3;ctx.fillStyle='#fff';ctx.fillRect(b[0],b[1],b[2]-b[0],b[3]-b[1]);ctx.restore();
    ctx.drawImage(F.im,F.sx,F.sy,F.w,F.h,x-w/2,y-hgt,w,hgt);boxes.push(b);return true};
  for(const [x,y,c,sf] of capDrawn.sort((a,b)=>((b[3]&&b[3].la)||0)-((a[3]&&a[3].la)||0))){
    const f=featByName.get(c[3]);if(!f||done.has(f.n))continue;const F=flagOf(f);if(!F)continue;
    if(c[6]===1&&k<2)continue;                        // colonies carry the ruling power's flag: only when zoomed in
    if(put(F,x,y-10))done.add(f.n)}
  for(const f of feats){if(done.has(f.n)||(f.la*r2<(W<600?4000:1800)&&k<3))continue;if(showCaps&&caps.some(c=>c[3]===f.n))continue;
    const F=flagOf(f);if(!F||(f.o&&k<2))continue;
    const p=proj(f.lp);if(p&&put(F,p[0],p[1]-13))done.add(f.n)}
}
function labels(boxes,S){
  const r=radiusPx();ctx.textAlign='center';ctx.textBaseline='middle';let n=0;
  const cand=[...conts.map(c=>({f:c,isC:true})),...feats.map(f=>({f,isC:false}))].sort((a,b)=>b.f.la-a.f.la);
  for(const {f,isC} of cand){
    const px=f.la*r*r;if(px<(isC?3000:1400))continue;
    const p=proj(f.lp);if(!p||p[0]<0||p[0]>W||p[1]<0||p[1]>H)continue;
    const fs=Math.round(Math.max(11,Math.min(isC?24:20,Math.sqrt(px)/(isC?8:9)))),big=isC||fs>15,nm=clean(f.n),txt=big?nm.toUpperCase():nm;
    const font=`${big?600:500} ${fs}px "EB Garamond",Georgia,serif`,w=textW(font,txt)+(big?txt.length*1.2:0);
    if(w>Math.sqrt(px)*2.6&&!isC)continue;
    const b=[p[0]-w/2-3,p[1]-fs/2-2,p[0]+w/2+3,p[1]+fs/2+2];if(overlaps(b,boxes))continue;boxes.push(b);
    ctx.font=font;if('letterSpacing' in ctx)ctx.letterSpacing=big?'1.2px':'0px';
    ctx.lineWidth=3.5;ctx.strokeStyle=halo(S,.7);ctx.strokeText(txt,p[0],p[1]);
    ctx.fillStyle=S?(isC?'#ffe9b0':'#fff'):(isC?'#4a1f12':'#2a2118');ctx.fillText(txt,p[0],p[1]);if(++n>150)break;
  }
  if('letterSpacing' in ctx)ctx.letterSpacing='0px';
}
/* Wars: red markers with a cross at every place Wikidata records. */
let warPts=[];
function drawWars(S,boxes){
  warPts=[];const k=viewK(),seen=new Map(),F='600 12px Figtree,sans-serif';
  for(const w of warsNow)for(const pl of w[6]){const p=proj([pl[0],pl[1]]);if(!onScreen(p,12))continue;
    const key=Math.round(p[0]/6)+','+Math.round(p[1]/6),n=seen.get(key)||0;seen.set(key,n+1);
    const x=p[0]+n*9,y=p[1]-n*3,r=k<2?8:9.5;warPts.push([x,y,w]);
    ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.fillStyle=w===selWar?'#2f7de1':'#b3261e';ctx.fill();ctx.lineWidth=1.8;ctx.strokeStyle='#fff';ctx.stroke();
    const d=r*.5;ctx.beginPath();ctx.moveTo(x-d,y-d);ctx.lineTo(x+d,y+d);ctx.moveTo(x+d,y-d);ctx.lineTo(x-d,y+d);ctx.lineCap='round';ctx.stroke();ctx.lineCap='butt';
    if(k>=3.5){const tw=textW(F,w[0]),lb=[x+r+2,y-8,x+r+5+tw,y+8];if(lb[2]>W-60||overlaps(lb,boxes))continue;boxes.push(lb);
      ctx.font=F;ctx.textAlign='left';ctx.textBaseline='middle';ctx.lineWidth=3;ctx.strokeStyle=halo(S,.75);ctx.strokeText(w[0],x+r+3,y);ctx.fillStyle=S?'#ffd2cc':'#7a120c';ctx.fillText(w[0],x+r+3,y)}}
}
/* Battles: amber diamonds (naval: blue) for the 12 months up to the current date; older ones fade. */
let batPts=[];
function drawBats(boxes){
  batPts=[];if(!batsNow.length)return;const k=shownK,k0=K(date.y===1?-1:date.y-1,date.m+1,date.d),kz=viewK(),r=kz<2?4:kz<4?5:6,F='600 11px Figtree,sans-serif';
  for(const b of batsNow){const p=proj([b[5],b[6]]);if(!onScreen(p,8))continue;
    const age=Math.max(0,Math.min(1,(k-b[4])/Math.max(1,k-k0)));ctx.globalAlpha=1-age*.65;batPts.push([p[0],p[1],b]);
    ctx.beginPath();ctx.moveTo(p[0],p[1]-r);ctx.lineTo(p[0]+r,p[1]);ctx.lineTo(p[0],p[1]+r);ctx.lineTo(p[0]-r,p[1]);ctx.closePath();
    ctx.fillStyle=b===selBat?'#2f7de1':b[2]==='n'?'#3fa7d6':'#f29d38';ctx.fill();ctx.lineWidth=1.2;ctx.strokeStyle='rgba(0,0,0,.55)';ctx.stroke();
    ctx.globalAlpha=1;
    if(kz>=5&&age<.5){const tw=textW(F,b[0]),lb=[p[0]+r+2,p[1]-7,p[0]+r+5+tw,p[1]+7];if(lb[2]>W-60||overlaps(lb,boxes))continue;boxes.push(lb);
      ctx.font=F;ctx.textAlign='left';ctx.textBaseline='middle';ctx.lineWidth=3;ctx.strokeStyle='rgba(0,0,0,.7)';ctx.strokeText(b[0],p[0]+r+3,p[1]);ctx.fillStyle='#ffe2b8';ctx.fillText(b[0],p[0]+r+3,p[1])}}
  ctx.globalAlpha=1;
}

/* ---------- time ---------- */
function eraOf(y){return ERAS.find(e=>y>=e[1]&&y<=e[2])||ERAS.at(-1)}
function fmtDate(){const {y,m,d}=date;if(unit==='day')return `${d} ${MON[m].slice(0,3)} ${fy(y)}`;if(unit==='month')return `${MON[m]} ${fy(y)}`;return fy(y)}
function updateSub(){
  const y=date.y,n=feats.length,c=conts.length;
  let s=`${eraOf(y)[0]} · ${n} ${y<-3400?'cultures':'territories'}${c?` · ${c} empire${c>1?'s':''}`:''}`;
  if(y<-3400)s+=' · approximate regions';else if(y<1886&&unit!=='year')s+=' · borders change yearly before 1886';else if(y>=1886&&y<=2019)s+=' · borders exact to the day';else if(y>2019)s+=' · no border changes recorded after 2019';
  if(showWars&&WARS)s+=` · ${warsNow.length} war${warsNow.length===1?'':'s'}`;
  if(showBats&&batsNow.length)s+=` · ${batsNow.length} battle${batsNow.length===1?'':'s'} in the past year`;
  $('yrsub').textContent=s;
}
function setDate(nd,from){
  nd={...nd};nd.y=Math.max(MINY,Math.min(MAXY,Math.round(nd.y)||1));if(nd.y===0)nd.y=from&&from.y<0?1:-1;
  nd.m=Math.max(0,Math.min(11,nd.m??date.m));nd.d=Math.max(1,Math.min(nd.d??date.d,dim(nd.y,nd.m)));date=nd;
  $('yrbig').textContent=fmtDate();if(document.activeElement!==$('rng'))$('rng').value=Math.round(yearToPos(date.y));
  saveURL();updateSub();showDate();
}
function step(dir){
  let {y,m,d}=date;
  if(unit==='day'){d+=dir;if(d<1){m--;if(m<0){m=11;y--;if(y===0)y=-1}d=dim(y,m)}else if(d>dim(y,m)){d=1;m++;if(m>11){m=0;y++;if(y===0)y=1}}}
  else if(unit==='month'){m+=dir;if(m<0){m=11;y--;if(y===0)y=-1}else if(m>11){m=0;y++;if(y===0)y=1}}
  else{const ny=y+ystep*dir;y=(y<0&&ny>=0)?ny+1:(y>0&&ny<=0)?ny-1:ny}
  setDate({y,m,d},date);
}
function setPlayIcon(){$('pico').innerHTML=`<use href="#i-${playing?'pause':'play'}"/>`;$('play').setAttribute('aria-label',playing?'Pause':'Play through time')}
function tick(){if(date.y>=MAXY&&(unit==='year'||date.m===11)){stop();return}step(1)}
function stop(){clearInterval(playing);playing=null;setPlayIcon();saveURL()}
function togglePlay(){if(playing){stop();return}if(date.y>=MAXY)setDate({y:-3400,m:0,d:1});playing=setInterval(tick,speed);setPlayIcon()}
function restartPlay(){if(playing){clearInterval(playing);playing=setInterval(tick,speed)}}
const stopIf=()=>{if(playing)stop()};
const goKey=k=>{stopIf();setDate({y:kY(k),m:kM(k)-1,d:kD(k)})};
function parseDate(s){
  s=s.trim().toLowerCase().replace(/,/g,' ').replace(/\s+/g,' ');
  let m=s.match(/^(\d{1,2}) ([a-z]+) (\d+)\s*(bce|bc|ce|ad)?$/);
  if(m){const mi=MON.findIndex(x=>x.toLowerCase().startsWith(m[2].slice(0,3)));if(mi<0)return null;let y=+m[3];if(/^b/.test(m[4]||''))y=-y;return {y,m:mi,d:+m[1]}}
  m=s.match(/^([a-z]+) (\d+)\s*(bce|bc|ce|ad)?$/);
  if(m){const mi=MON.findIndex(x=>x.toLowerCase().startsWith(m[1].slice(0,3)));if(mi<0)return null;let y=+m[2];if(/^b/.test(m[3]||''))y=-y;return {y,m:mi,d:1}}
  m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);if(m)return {y:+m[1],m:+m[2]-1,d:+m[3]};
  m=s.match(/^(-)?\s*(\d+)\s*(bce|bc|b\.c\.|ce|ad|a\.d\.)?$/);if(!m)return null;let n=+m[2];if(m[1]||/^b/.test(m[3]||''))n=-n;return {y:n};
}

/* ---------- camera ---------- */
function flyToFeat(f){
  if(!mapReady)return;let [[x0,y0],[x1,y1]]=f.bounds;if(x1<x0)x1+=360;
  if(x1-x0>300){map.flyTo({center:f.lp,zoom:initialZoom(),duration:1200});return}
  const pad=tlPad(),side=Math.min(60,W*.08),top=Math.min(pad.top+20,H*.3);
  map.fitBounds([[x0,Math.max(-85,y0)],[x1,Math.min(85,y1)]],{padding:{top,bottom:Math.min(pad.bottom+20,H*.5),left:side+(W>700&&$('info').style.display==='block'?400:0),right:side},maxZoom:8,duration:1200});
}
function flyToPlaces(pl){if(!pl.length)return;if(pl.length===1){map.flyTo({center:[pl[0][0],pl[0][1]],zoom:Math.max(map.getZoom(),4.5),duration:1100});return}
  const xs=pl.map(p=>p[0]),ys=pl.map(p=>p[1]),pad=tlPad();map.fitBounds([[Math.min(...xs),Math.max(-80,Math.min(...ys))],[Math.max(...xs),Math.min(80,Math.max(...ys))]],{padding:{top:pad.top+40,bottom:Math.min(pad.bottom+40,H*.5),left:60,right:60},maxZoom:5,duration:1100})}

/* ---------- hover and tap ---------- */
const nearest=(pts,x,y,r2)=>{let best=null,bd=r2;for(const p of pts){const d=(p[0]-x)**2+(p[1]-y)**2;if(d<bd){bd=d;best=p[2]}}return best};
const batAt=(x,y)=>nearest(batPts,x,y,100),warAt=(x,y)=>nearest(warPts,x,y,144),capAt=(x,y)=>nearest(capPts,x,y,100);
function featAt(x,y){if(!mapReady)return null;const hit=map.queryRenderedFeatures([x,y],{layers:[act+'fill']})[0];return hit?[featByName.get(hit.properties.n),hit.id]:null}
let hq=0;
function hoverAt(x,y){
  if(matchMedia('(hover:none)').matches)return;cancelAnimationFrame(hq);
  hq=requestAnimationFrame(()=>{const wr=showWars?warAt(x,y):null,bt=!wr&&showBats?batAt(x,y):null,c=!wr&&!bt&&showCaps?capAt(x,y):null,h=c||wr||bt?null:featAt(x,y),f=h&&h[0],t=$('tip');
    let html='';
    if(bt)html=`<b>${esc(bt[0])}</b><br><span>${esc(batSpan(bt))}</span>`;
    else if(wr)html=`<b>${esc(wr[0])}</b><br><span>${esc(warSpan(wr))}</span>`;
    else if(c)html=`<b>${esc(c[0])}</b><br><span>Capital of ${esc(clean(c[3]))}${c[7]?' · Wikidata':''}</span>`;
    else if(f)html=`<b>${esc(clean(f.n))}</b>${f.o?`<br><span>${esc((f.st||'Part')+' of '+f.o)}</span>`:f.mc?`<br><span>${esc(clean(f.mc))}</span>`:''}`;
    if(html){t.innerHTML=html;t.style.display='block';t.style.left=Math.min(x+14,W-t.offsetWidth-8)+'px';t.style.top=Math.min(y+14,H-t.offsetHeight-8)+'px';map.getCanvas().style.cursor='pointer'}
    else{t.style.display='none';map.getCanvas().style.cursor=''}
    if(f!==hover)setHover(f,h&&h[1])});
}
function clickAt(x,y){
  const wr=showWars?warAt(x,y):null;if(wr){showWar(wr);return}
  const bt=showBats?batAt(x,y):null;if(bt){showBattle(bt);return}
  const c=showCaps?capAt(x,y):null;const f=c?(featByName.get(c[3])||(featAt(x,y)||[])[0]):(featAt(x,y)||[])[0];
  if(f){sel=f;showInfo(f)}else{sel=null;closeInfo()}styleLayers();redraw();
}

/* ---------- info cards ---------- */
const nameRow=n=>NM.find(r=>r[0]===n);
const span=r=>r[5]===r[6]?fk(r[5]):`${fk(r[5])} – ${fk(r[6])}`;
const wdLink=q=>`<a href="https://www.wikidata.org/wiki/${esc(q)}" target="_blank" rel="noopener">Wikidata</a>`;
let cardTok=0;
function card(kind,html){
  const i=$('info'),tok=String(++cardTok);i.dataset.tok=tok;i.dataset.kind=kind;
  i.innerHTML=`<button class="x" aria-label="Close">×</button><div class="body">${html}</div>`;i.style.display='block';i.scrollTop=0;
  i.querySelector('.x').onclick=()=>{sel=null;closeInfo();styleLayers()};
  return [i,tok];
}
function closeInfo(){const i=$('info');i.style.display='none';i.dataset.tok='';i.dataset.kind='';if(selWar||selBat){selWar=null;selBat=null;redraw()}}
function showInfo(f,keepScroll){
  const r=NM[f.id],myCaps=caps.filter(c=>c[3]===f.n),F=flagOf(f),fl=F?flagDataURL(F,f.fl||('w:'+f.wdFlag.file)):'';
  const wdv=f.q?WD.get(f.q):null,wdCap=myCaps.find(c=>c[7]),scroll=$('info').scrollTop;
  const facts=[];
  if(myCaps.length)facts.push(['Capital',myCaps.map(c=>esc(c[0])).join(', ')+(wdCap?(wdCap[7].dated?` <small>(${esc(fk(wdCap[4]))} – ${esc(fk(wdCap[5]))})</small>`:' <small>(no dates in Wikidata)</small>'):'')]);
  if(f.o)facts.push([esc(f.st||'Territory')+' of',esc(f.o)]);
  const inside=f.mem.filter(m=>contByName.has(m)&&clean(m)!==clean(f.n));
  if(inside.length)facts.push(['Part of',inside.map(m=>{const row=nameRow(m);return esc(clean(m))+(row?` <small>(${esc(span(row))})</small>`:'')}).join('<br>')]);
  facts.push(['On the map',esc(span(r))]);
  facts.push(['These borders',esc(f.f===f.t?fk(f.f):fk(f.f)+' – '+fk(f.t))]);
  if(wdv&&(wdv.inc||wdv.dis))facts.push(['Wikidata dates',`${wdv.inc?'founded '+esc(fk(wdv.inc)):''}${wdv.inc&&wdv.dis?', ':''}${wdv.dis?'ended '+esc(fk(wdv.dis)):''}`]);
  if(f.wdFlag&&!f.fl)facts.push(['Flag in use',`${esc(fk(f.wdFlag.from))} – ${esc(fk(f.wdFlag.to))}`]);
  const notes=[];
  if(fl&&f.o)notes.push('Flag shown is the ruling power’s.');
  if(r[7]==='h')notes.push('Approximate prehistoric cultural region.');
  if(wdv&&useWD){if(!f.fl&&!f.wdFlag&&wdv.flag.length)notes.push('Wikidata has a flag for this state but no dates for when it was used, so it is not shown.');
    if(!myCaps.length)notes.push(wdv.cap.length?'Wikidata gives no capital for this exact date.':'No capital recorded.')}
  const wiki=r[7]!=='h'?(r[3]||clean(r[0])):'';
  const [i,tok]=card('nation',`${fl?`<img class="flag" alt="Flag" src="${esc(fl)}">`:''}<div class="kicker">${f.o?'Territory':'Nation'} · ${esc(fmtDate())}</div><h2>${esc(clean(f.n))}</h2>
  <dl class="facts">${facts.map(([a,b])=>`<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>
  ${notes.map(n=>`<p>${n}</p>`).join('')}
  <div class="wk"></div>
  ${f.q?`<p class="src">Capital and flag data: ${wdLink(f.q)} (CC0)</p>`:''}
  <div class="row"><button class="pill solid" data-a="fly">Zoom to</button><button class="pill" data-a="start">Its start</button><button class="pill" data-a="end">Its end</button></div>`);
  i.querySelector('.row').onclick=e=>{const a=e.target.closest('[data-a]');if(!a)return;if(a.dataset.a==='fly')flyToFeat(sel||f);else goKey(a.dataset.a==='start'?r[5]:r[6])};
  if(keepScroll)i.scrollTop=scroll;
  if(wiki)fillWiki(wiki,tok);
}
const warSpan=w=>w[5]?`${fk(w[3])} – ${fk(w[4])}`:`began ${fk(w[3])} · end date not recorded`;
const batSpan=b=>b[3]===b[4]?fk(b[3]):wholeYear(b[3],b[4])?fy(kY(b[3])):`${fk(b[3])} – ${fk(b[4])}`;
const BKIND={b:'Battle',s:'Siege',n:'Naval battle'};
const battlesOf=q=>BATS?BATS.filter(b=>b[7]===q):[];
function showWar(w){
  sel=null;selBat=null;selWar=w;styleLayers();redraw();closePanels();
  const where=w[7]==='l'?['Where',w[6].map(p=>esc(p[2])).join(', ')]:w[7]===''?['Where','not recorded (no marker)']:null,bs=battlesOf(w[1]);
  const [i,tok]=card('war',`<div class="kicker">${esc(w[2][0].toUpperCase()+w[2].slice(1))}</div><h2>${esc(w[0])}</h2>
  <dl class="facts"><dt>When</dt><dd>${esc(warSpan(w))}</dd>${where?`<dt>${where[0]}</dt><dd>${where[1]}</dd>`:''}${w[9].length?`<dt>Fought by</dt><dd>${w[9].map(esc).join(', ')}</dd>`:''}</dl>
  ${w[5]?'':'<p>Shown on the map only during the year it began.</p>'}
  <div class="wk"></div>
  ${bs.length?`<p><b>${bs.length} battle${bs.length>1?'s':''}</b> recorded in Wikidata</p><div class="list">${bs.slice(0,60).map((b,j)=>`<button data-b="${j}"><span>${esc(b[0])}</span><small>${esc(batSpan(b))}</small></button>`).join('')}</div>`:''}
  <p class="src">From ${wdLink(w[1])} (CC0)</p>
  <div class="row">${w[6].length?'<button class="pill solid" data-a="fly">Zoom to</button>':''}<button class="pill" data-a="start">Its start</button>${w[5]?'<button class="pill" data-a="end">Its end</button>':''}</div>`);
  i.querySelector('.x').onclick=()=>closeInfo();
  i.querySelector('.body').onclick=e=>{const a=e.target.closest('[data-a],[data-b]');if(!a)return;
    if(a.dataset.b!=null){const b=bs[+a.dataset.b];goKey(b[3]);showBattle(b);map.flyTo({center:[b[5],b[6]],zoom:Math.max(map.getZoom(),5),duration:1100});return}
    if(a.dataset.a==='fly')flyToPlaces(w[6]);else goKey(a.dataset.a==='start'?w[3]:w[4])};
  if(w[8])fillWiki(w[8],tok);
}
function showBattle(b){
  sel=null;selWar=null;selBat=b;styleLayers();redraw();
  const war=WARS&&b[7]?WARS.find(w=>w[1]===b[7]):null;
  const [i,tok]=card('battle',`<div class="kicker">${BKIND[b[2]]||'Battle'}</div><h2>${esc(b[0])}</h2>
  <dl class="facts"><dt>When</dt><dd>${esc(batSpan(b))}${b[9]?' <small>(exact date not recorded)</small>':''}</dd>${war?`<dt>Part of</dt><dd><button class="lnk" data-a="war">${esc(war[0])}</button></dd>`:''}</dl>
  <div class="wk"></div>
  <p class="src">From ${wdLink(b[1])} (CC0)</p>
  <div class="row"><button class="pill solid" data-a="fly">Zoom to</button><button class="pill" data-a="go">Go to its date</button></div>`);
  i.querySelector('.x').onclick=()=>closeInfo();
  i.querySelector('.body').onclick=e=>{const a=e.target.closest('[data-a]');if(!a)return;
    if(a.dataset.a==='fly')map.flyTo({center:[b[5],b[6]],zoom:Math.max(map.getZoom(),6),duration:1100});else if(a.dataset.a==='go')goKey(b[3]);else if(a.dataset.a==='war')showWar(war)};
  if(b[8])fillWiki(b[8],tok);
}

/* ---------- wars panel ---------- */
function updateWars(){
  const n=showWars?warsNow.length:0,b=$('warN');b.textContent=n>99?'99+':n;b.style.display=n?'block':'none';
  $('warBtn').setAttribute('aria-label',`Wars at this date: ${n}`);
  if($('warp').style.display==='block')listWars();
}
function listWars(){
  const p=$('warp'),ws=[...warsNow].sort((a,b)=>(b[6].length>0)-(a[6].length>0)||a[3]-b[3]);
  p.innerHTML=`<h3>${WARS?`${ws.length} war${ws.length===1?'':'s'} on ${esc(fmtDate())}`:'Loading wars…'}</h3>`+
    (ws.length?ws.map((w,i)=>`<button class="row-btn" data-i="${i}"><span>${esc(w[0])}</span><small>${esc(warSpan(w))}${w[6].length?'':' · no place recorded'}</small></button>`).join(''):(WARS?'<div class="none">No wars recorded in Wikidata for this date.</div>':''));
  p.onclick=e=>{const b=e.target.closest('button');if(!b)return;const w=ws[+b.dataset.i];showWar(w);if(w[6].length)flyToPlaces(w[6])};
}

/* ---------- search: nations, wars, battles ---------- */
let rs=[],ri=0;
function doSearch(){
  const q=$('q').value.trim().toLowerCase();$('clr').style.display=q?'block':'none';const box=$('res');
  if(!q){box.style.display='none';return}
  const here=new Set([...feats,...conts].map(f=>f.n));
  const nat=NM.filter(r=>r[1]!=='r'&&r[5]<=r[6]&&r[0].toLowerCase().includes(q)).map(r=>({t:'n',r,here:here.has(r[0]),st:clean(r[0]).toLowerCase().startsWith(q)}))
    .sort((a,b)=>b.here-a.here||b.st-a.st||(b.r[6]-b.r[5])-(a.r[6]-a.r[5])).slice(0,25);
  const war=(WARS||[]).filter(w=>w[0].toLowerCase().includes(q)).map(w=>({t:'w',w,st:w[0].toLowerCase().startsWith(q)})).sort((a,b)=>b.st-a.st||(b.w[4]-b.w[3])-(a.w[4]-a.w[3])).slice(0,12);
  const bat=q.length>2?(BATS||[]).filter(b=>b[0].toLowerCase().includes(q)).map(b=>({t:'b',b,st:b[0].toLowerCase().startsWith(q)})).sort((a,b)=>b.st-a.st).slice(0,8):[];
  rs=[...nat,...war,...bat];ri=0;box.style.display='block';
  const row=(x,i)=>x.t==='n'?`<button role="option" data-i="${i}"><span>${esc(clean(x.r[0]))}</span><small>${x.r[1]==='c'?'Empire · ':''}${x.here?'On this map':esc(span(x.r))}</small></button>`
    :`<button role="option" data-i="${i}"><span>${esc((x.w||x.b)[0])}</span><small>${esc(fy(kY((x.w||x.b)[3])))}</small></button>`;
  let html='',i=0;for(const [label,list] of [['Nations',nat],['Wars',war],['Battles',bat]])if(list.length){html+=`<div class="grp">${label}</div>`;for(const x of list)html+=row(x,i++)}
  box.innerHTML=html||'<div class="none">Nothing by that name in the data.</div>';
  const first=box.querySelector('button');if(first)first.classList.add('on');
}
async function pick(x){
  $('res').style.display='none';$('q').blur();stopIf();
  if(x.t==='w'){const w=x.w;if(!(w[3]<=dkey()&&w[4]>=dkey()))goKey(w[3]);showWar(w);flyToPlaces(w[6]);return}
  if(x.t==='b'){const b=x.b;goKey(b[3]);showBattle(b);map.flyTo({center:[b[5],b[6]],zoom:Math.max(map.getZoom(),5),duration:1100});return}
  const r=x.r,find=()=>[...feats,...conts].find(f=>f.n===r[0]);
  if(!x.here){const k=Math.max(r[5],Math.min(r[6],dkey()));setDate({y:kY(k),m:kM(k)-1,d:kD(k)});await showDate()}
  let f=find();if(!f){setDate({y:kY(r[5]),m:kM(r[5])-1,d:kD(r[5])});await showDate();f=find()}
  if(!f){toast('No borders recorded for it at this date.');return}
  if(f.k==='p'){selWar=null;sel=f;showInfo(f);styleLayers()}
  flyToFeat(f);
}
$('q').addEventListener('input',doSearch);$('q').addEventListener('focus',doSearch);
$('q').addEventListener('keydown',e=>{const bs=$('res').querySelectorAll('button');
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!bs.length)return;bs[ri]?.classList.remove('on');ri=(ri+(e.key==='ArrowDown'?1:bs.length-1))%bs.length;bs[ri].classList.add('on');bs[ri].scrollIntoView({block:'nearest'})}
  else if(e.key==='Enter'&&rs[ri]){e.preventDefault();pick(rs[ri])}else if(e.key==='Escape'){$('res').style.display='none';$('q').blur()}});
$('res').addEventListener('click',e=>{const b=e.target.closest('button');if(b)pick(rs[+b.dataset.i])});
$('clr').onclick=()=>{$('q').value='';doSearch();$('q').focus()};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#top'))$('res').style.display='none'});

/* ---------- controls and panels ---------- */
function seg(id,val,on){const g=$(id);const set=v=>g.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==String(v)));set(val);g.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;set(b.dataset.v);on(b.dataset.v)});return set}
seg('unit',unit,v=>{unit=v;$('ystep').style.display=v==='year'?'':'none';setDate(date);restartPlay()});
seg('ystep',ystep,v=>{ystep=+v});
seg('speed',speed,v=>{speed=+v;restartPlay()});
const setBaseUI=seg('baseSeg',base,v=>{base=v;styleLayers();redraw();saveURL()});
seg('fillSeg',fill,v=>{fill=v;styleLayers()});
const setProjUI=seg('projSeg','globe',v=>{flat=v==='flat';if(mapReady)map.setProjection({type:flat?'mercator':'globe'});redraw();saveURL()});
$('capChk').onchange=e=>{showCaps=e.target.checked;redraw()};
$('lblChk').onchange=e=>{showLabels=e.target.checked;redraw()};
$('flagChk').onchange=e=>{showFlags=e.target.checked;redraw()};
$('wdChk').onchange=e=>{useWD=e.target.checked;refresh()};
$('warChk').onchange=e=>{showWars=e.target.checked;if(!showWars){closePanel('warp');if(selWar)closeInfo()}refresh()};
$('batChk').onchange=e=>{showBats=e.target.checked;if(!showBats&&selBat)closeInfo();if(showBats)loadBats();refresh()};
$('terChk').onchange=e=>setTerrain(e.target.checked);
$('tilt').onclick=()=>setTerrain(!terrain);
$('compass').onclick=()=>map&&map.easeTo({bearing:0,pitch:terrain?map.getPitch():0,duration:600});
const PANELS={layers:'lay',warp:'warBtn'};
function closePanel(id){$(id).style.display='none';$(PANELS[id]).setAttribute('aria-expanded','false')}
function closePanels(){for(const id in PANELS)closePanel(id)}
function togglePanel(id){const open=$(id).style.display==='block';closePanels();if(open)return;if(id==='warp')listWars();$(id).style.display='block';$(PANELS[id]).setAttribute('aria-expanded','true')}
$('lay').onclick=()=>togglePanel('layers');
$('warBtn').onclick=()=>togglePanel('warp');
$('zin').onclick=()=>map&&map.zoomIn({duration:350});
$('zout').onclick=()=>map&&map.zoomOut({duration:350});
$('home').onclick=()=>map&&map.flyTo({center:[15,30],zoom:initialZoom(),bearing:0,pitch:0,duration:900});
$('shareBtn').onclick=share;
$('brand').onclick=()=>openModal('aboutT');$('aboutBtn').onclick=()=>openModal('aboutT');
$('grab').onclick=()=>setSheet(!$('tl').classList.contains('collapsed'));
$('play').onclick=togglePlay;$('prev').onclick=()=>{stopIf();step(-1)};$('next').onclick=()=>{stopIf();step(1)};
let rt=0;
$('rng').addEventListener('input',e=>{stopIf();const y=posToYear(+e.target.value);date={...date,y:y===0?1:y};$('yrbig').textContent=fmtDate();clearTimeout(rt);rt=setTimeout(()=>setDate(date),70)});
$('rng').addEventListener('change',()=>{clearTimeout(rt);setDate(date)});
$('go').addEventListener('submit',e=>{e.preventDefault();const p=parseDate($('yin').value);$('yin').value='';if(!p){toast('Try a year like 1914, 44 BC, or 28 Jun 1914.');return}stopIf();setDate({y:p.y,m:p.m??date.m,d:p.d??date.d});$('yin').blur()});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){closePanels();closeModal();return}
  if(e.target.matches('input')||!$('modal').hidden)return;
  if(e.key==='ArrowRight'){e.preventDefault();stopIf();step(1)}else if(e.key==='ArrowLeft'){e.preventDefault();stopIf();step(-1)}
  else if(e.key===' '&&!e.target.matches('button')){e.preventDefault();togglePlay()}else if(e.key==='+'||e.key==='=')$('zin').click();else if(e.key==='-')$('zout').click();
  else if(e.key==='/'){e.preventDefault();$('q').focus()}});
addEventListener('resize',resize);

/* ---------- shareable links: #d=date&v=lon,lat,zoom,bearing,pitch&b=atlas&t=1&p=flat ---------- */
const pad2=n=>String(n).padStart(2,'0');
function urlState(){
  const p=new URLSearchParams();p.set('d',`${date.y}-${pad2(date.m+1)}-${pad2(date.d)}`);
  if(mapReady){const c=map.getCenter();p.set('v',[c.lng.toFixed(3),c.lat.toFixed(3),map.getZoom().toFixed(2),Math.round(map.getBearing()),Math.round(map.getPitch())].join(','))}
  if(base!=='sat')p.set('b',base);if(terrain)p.set('t','1');if(flat)p.set('p','flat');
  return '#'+p.toString().replace(/%2C/g,',');
}
let urlT=0;function saveURL(){if(playing)return;clearTimeout(urlT);urlT=setTimeout(()=>{try{history.replaceState(null,'',urlState())}catch(e){}},250)}
function readURL(){
  const h=location.hash.slice(1),out={};
  const old=h.match(/^year-(bc)?(\d+)$/);if(old){out.date={y:old[1]?-old[2]:+old[2],m:6,d:28};return out}
  const p=new URLSearchParams(h),d=(p.get('d')||'').match(/^(-?\d+)-(\d+)-(\d+)$/);
  if(d)out.date={y:+d[1],m:+d[2]-1,d:+d[3]||1};
  const v=(p.get('v')||'').split(',').map(Number);if(v.length===5&&v.every(isFinite))out.view={center:[v[0],v[1]],zoom:v[2],bearing:v[3],pitch:v[4]};
  if(p.get('b')==='atlas')out.base='atlas';if(p.get('t')==='1')out.terrain=true;if(p.get('p')==='flat')out.flat=true;
  return out;
}
const START=readURL();
async function share(){
  saveURL();const url=location.href.split('#')[0]+urlState(),title=`Chronoglobe · ${fmtDate()}`;
  try{if(navigator.share&&matchMedia('(hover:none)').matches){await navigator.share({title,url});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);toast('Link copied: it opens this date and view.')}catch(e){prompt('Copy this link:',url)}
}
addEventListener('hashchange',()=>{const st=readURL();if(st.date&&(st.date.y!==date.y||st.date.m!==date.m||st.date.d!==date.d))setDate(st.date);if(st.view&&mapReady)map.jumpTo(st.view)});

/* ---------- modal (welcome, sources & help) ---------- */
function openModal(id){const m=$('modal');$('mbody').replaceChildren($(id).content.cloneNode(true));m.hidden=false;m.querySelector('.dialog').focus()}
function closeModal(){$('modal').hidden=true}
$('modal').addEventListener('click',e=>{if(e.target.closest('[data-close]'))closeModal()});

/* ---------- bottom sheet (phones): collapse to just the date and play controls ---------- */
function setSheet(collapsed){$('tl').classList.toggle('collapsed',collapsed);$('grab').setAttribute('aria-expanded',!collapsed);try{localStorage.setItem('cg-sheet',collapsed?'1':'0')}catch(e){}
  if(mapReady)requestAnimationFrame(()=>map.easeTo({padding:tlPad(),duration:300}))}

/* ---------- war and battle density strip above the timeline ---------- */
function drawDensity(){
  const c=$('dens');if(!c||!c.offsetWidth)return;const w=c.offsetWidth,h=c.offsetHeight,d=Math.min(devicePixelRatio||1,2);c.width=w*d;c.height=h*d;
  const g=c.getContext('2d');g.scale(d,d);const N=Math.max(60,Math.floor(w/3)),wars=new Float32Array(N),bats=new Float32Array(N);
  const bins=[];for(let i=0;i<N;i++){const y0=posToYear(i/N*10000),y1=posToYear((i+1)/N*10000);bins.push([K(y0,1,1),K(y1,12,31),Math.max(1,y1-y0+1)])}
  const binOf=k=>{let lo=0,hi=N-1;while(lo<hi){const m=(lo+hi)>>1;if(bins[m][1]<k)lo=m+1;else hi=m}return lo};
  if(WARS)for(const x of WARS)if(x[4]-x[3]<512*60)for(let i=binOf(x[3]);i<N&&bins[i][0]<=x[4];i++)wars[i]++;
  if(BATS)for(const b of BATS){const i=binOf(b[3]);if(bins[i][0]<=b[3])bats[i]+=1/bins[i][2]}
  const mw=Math.max(1,...wars),mb=Math.max(.01,...bats),bw=w/N;
  for(let i=0;i<N;i++){const hw=Math.sqrt(wars[i]/mw)*h,hb=Math.sqrt(bats[i]/mb)*h*.9;
    if(hw){g.fillStyle='rgba(198,40,40,.55)';g.fillRect(i*bw,h-hw,Math.max(1,bw-.5),hw)}
    if(hb){g.fillStyle='rgba(242,157,56,.75)';g.fillRect(i*bw+bw*.3,h-hb,Math.max(1,bw*.4),hb)}}
}
let densT=0;function densSoon(){clearTimeout(densT);densT=setTimeout(drawDensity,200)}
function buildTimeline(){
  $('bar').innerHTML=ERAS.map(e=>`<i style="flex:${yearToPos(e[2]+1)-yearToPos(e[1])};background:${e[3]}" title="${e[0]}"></i>`).join('');
  const marks=[[-10000,'10k BC',1],[-3400,'3400 BC',0],[-1000,'1000 BC',1],[1,'1 CE',0],[1000,'1000',1],[1500,'1500',0],[1800,'1800',1],[1886,'1886',1],[1914,'1914',0],[1945,'1945',1],[2024,'2024',0]];
  $('ticks').innerHTML=marks.map(([y,l,m])=>`<span class="${m?'m':''}" style="left:${yearToPos(y)/100}%">${l}</span>`).join('');
}
let batsLoading=null;
function loadBats(){if(BATS||batsLoading)return;batsLoading=fetch('data/battles.json').then(r=>{if(!r.ok)throw 0;return r.json()}).then(j=>{BATS=j.battles;refresh();densSoon()}).catch(()=>{BATS=[]})}

/* ---------- start-up ---------- */
$('ystep').style.display='none';
if(START.base){base=START.base;setBaseUI(base)}
if(START.flat){flat=true;setProjUI('flat')}
if(START.terrain){terrain=true;$('terChk').checked=true;$('tilt').setAttribute('aria-pressed','true')}
if(START.date)date={...date,...START.date};
try{if(localStorage.getItem('cg-sheet')==='1'||(localStorage.getItem('cg-sheet')==null&&innerWidth<=700&&innerHeight<760))$('tl').classList.add('collapsed')}catch(e){}
try{if(!localStorage.getItem('cg-welcomed')&&!location.hash){localStorage.setItem('cg-welcomed','1');setTimeout(()=>openModal('welcomeT'),700)}}catch(e){}
W=innerWidth;H=innerHeight;resize();
loadSprite('data/flags.json','data/flags.png').then(([j,im])=>{SPI=j;SPR=im;redraw()}).catch(()=>{});
Promise.all([fetch('data/index.json').then(r=>r.json()),fetch('data/land.json').then(r=>r.json()),fetch('data/capitals.json').then(r=>r.json())]).then(([idx,l,cp])=>{
  chunks=idx.chunks;NM=idx.names;if(idx.q)Q=idx.q;CAPS=cp;
  landFC={type:'Feature',properties:{},geometry:{type:'MultiPolygon',coordinates:l.map(p=>p.map(r=>decRing(r,200)))}};
  buildTimeline();
  fetch('data/wars.json').then(r=>r.json()).then(j=>{WARS=j.wars;refresh();densSoon()}).catch(()=>{WARS=[];updateSub()});
  loadWD();if(showBats)loadBats();
  try{makeMap()}catch(e){$('load').querySelector('span').textContent='This browser cannot show the 3D map (WebGL is turned off or not supported).';return}
  setDate(date);
}).catch(()=>{$('load').querySelector('span').textContent='Could not load the map data. Try reloading the page.'});
if(document.fonts)document.fonts.ready.then(()=>{TW.clear();redraw()});
/* installable app: cache the app and viewed data (see sw.js) */
if('serviceWorker' in navigator&&location.protocol!=='file:')addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
}
