// OP scene compiler: turn spec.op (cast, poses, actions, shotlist, colorScript)
// into a self-contained deterministic HTML with window.renderAt(t).
import { readProjectFile, getProject, writeProjectFile } from './store.js';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';

function esc(s) { return String(s ?? '').replace(/[<\\>]/g, c => ({ '<': '\\u003c', '>': '\\u003e', '\\': '\\\\' }[c])); }

export function compileOpScene(spec) {
  const op = spec.op || {};
  const dur = Number(spec.duration || 92);
  const rigSrc = fs.readFileSync(new URL('./op-rig.js', import.meta.url), 'utf8').replace(/export /g, '');
  const camSrc = fs.readFileSync(new URL('./op-camera.js', import.meta.url), 'utf8').replace(/export /g, '');
  const data = {
    cast: op.cast || [], poses: op.poses || {}, actions: op.actions || {},
    shots: op.shotlist || [], color: op.colorScript || [], dur
  };
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:#0b0f0c;overflow:hidden;width:100%;height:100%}
canvas{display:block;width:100%;height:100%}
</style></head><body><canvas id="c" width="1920" height="1080"></canvas><script>
/* BREAK THE WALL — compiled from spec.op. Deterministic renderAt(t). */
(function(){
var DATA=${JSON.stringify(data)};
${rigSrc}
${camSrc}
var cv=document.getElementById('c'),x=cv.getContext('2d'),W=1920,H=1080;
var R=(function(){var s=20261217>>>0;return function(){s=(s*1664525+1013904223)>>>0;return s/4294967296;};})();
var stars=[],dust=[],leaves=[];
for(var i=0;i<180;i++)stars.push({x:R(),y:R()*0.7,s:R()*1.6+0.3,ph:R()*6.28});
for(var j=0;j<120;j++)dust.push({x:R(),y:R(),r:R()*2+0.5,ph:R()*6.28,sp:0.3+R()*0.7});
for(var k=0;k<40;k++)leaves.push({x:R(),y:R(),ph:R()*6.28,s:0.5+R()});
var tile=document.createElement('canvas');tile.width=tile.height=256;
var tx=tile.getContext('2d'),im=tx.createImageData(256,256);
for(var q=0;q<im.data.length;q+=4){var v=110+R()*140;im.data[q]=im.data[q+1]=im.data[q+2]=v;im.data[q+3]=255;}
tx.putImageData(im,0,0);var paper=x.createPattern(tile,'repeat');
function ss(a,b,t){var p=Math.max(0,Math.min(1,(t-a)/(b-a)));return p*p*(3-2*p);}
function hash(n){var s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s);}
function colFor(t){var c=DATA.color;if(!c.length)return {hue:'#5a6b5d',temp:'cold',saturation:1};
 var s=DATA.shots,cur=c[0];for(var i=0;i<s.length;i++){if(t>=s[i].t0&&t<s[i].t1){cur=c[Math.min(i,c.length-1)]||cur;break;}}
 return cur;}
function bg(name,t,c){
 var hue=c.hue||'#33443a';
 var grad=x.createLinearGradient(0,0,0,H);
 grad.addColorStop(0,'#0a0e0b');grad.addColorStop(0.55,hue);grad.addColorStop(1,'#070a08');
 x.fillStyle=grad;x.fillRect(0,0,W,H);
 // distant cloud/haze bands give depth (cel bands, not smooth blur)
 x.save();x.globalAlpha=0.08;x.fillStyle='#c9d6b0';
 for(var i=0;i<6;i++)x.fillRect(0,H*(0.10+i*0.075)+Math.sin(t*0.1+i)*6,W,H*0.012);
 x.restore();
 if(name==='sky'||name==='breach'){
  x.save();x.globalAlpha=0.55;for(var i=0;i<stars.length;i++){var st=stars[i];
   x.fillStyle='rgba(235,235,215,'+(0.25+0.45*Math.abs(Math.sin(t*0.6+st.ph)))+')';x.fillRect(st.x*W,st.y*H,st.s,st.s);}x.restore();
  var r=window.ss(78,86,t);
  if(name==='breach'&&r>0){
   var g=x.createRadialGradient(W*0.62,H*0.48,0,W*0.62,H*0.48,H*0.72);
   g.addColorStop(0,'rgba(255,226,150,'+(0.72*r)+')');g.addColorStop(0.35,'rgba(255,198,110,'+(0.22*r)+')');g.addColorStop(1,'rgba(255,198,110,0)');
   x.fillStyle=g;x.fillRect(0,0,W,H);
  }
 }
 if(name==='forest'){
  // layered tree silhouettes with parallax + canopy gaps
  var layers=[{n:16,w:34,a:0.16,sp:0.004,col:'#263326'},{n:11,w:58,a:0.24,sp:0.010,col:'#1a261b'},{n:7,w:90,a:0.32,sp:0.019,col:'#101a12'}];
  layers.forEach(function(L,li){
   x.save();x.globalAlpha=L.a;x.fillStyle=L.col;
   for(var f=0;f<L.n;f++){
    var off=((f*W/L.n - t*L.sp*W)% (W+L.w*2))-L.w;
    x.beginPath();x.moveTo(off,H*0.28);x.lineTo(off+L.w,H*0.28);x.lineTo(off+L.w*0.6,H*0.78);x.lineTo(off+L.w*0.4,H*0.78);x.closePath();x.fill();
    x.beginPath();x.ellipse(off+L.w*0.5,H*0.3,L.w*0.9,H*0.10,0,0,6.283);x.fill();
   }
   x.restore();
  });
  x.save();x.globalAlpha=0.12;x.strokeStyle='#d8e0b0';x.lineWidth=2;
  for(var l=0;l<18;l++){var lx=(hash(l)*W+t*12)%W;x.beginPath();x.moveTo(lx,0);x.lineTo(lx+40,H*0.25);x.stroke();}
  x.restore();
 }
 if(name==='wall'||name==='breach'){
  var y=H*0.68;
  var wg=x.createLinearGradient(0,y,0,H);wg.addColorStop(0,'#121a13');wg.addColorStop(1,'#070a08');
  x.fillStyle=wg;x.fillRect(0,y,W,H-y);
  x.strokeStyle='rgba(180,195,160,0.42)';x.lineWidth=2.5;x.beginPath();x.moveTo(0,y);x.lineTo(W,y);x.stroke();
  x.save();x.globalAlpha=0.13;x.strokeStyle='#aab89a';x.lineWidth=1;
  for(var r=0;r<7;r++){var yy=y+20+r*54;if(yy>H)break;x.beginPath();x.moveTo(0,yy);x.lineTo(W,yy);x.stroke();
   for(var b=0;b<12;b++){var bx=b*170+(r%2)*85;x.beginPath();x.moveTo(bx,yy);x.lineTo(bx,yy+54);x.stroke();}}
  x.restore();
  // wall surface texture: hand-drawn cracks
  x.save();x.globalAlpha=0.1;x.strokeStyle='#0a0d0a';x.lineWidth=2;
  for(var k=0;k<24;k++){var kx=hash(k)*W,ky=y+hash(k+9)*(H-y);
   x.beginPath();x.moveTo(kx,ky);x.lineTo(kx+Math.sin(k)*30,ky+40);x.lineTo(kx+Math.cos(k)*18,ky+80);x.stroke();}
  x.restore();
 }
 if(name==='mist'||name==='night'){
  x.save();
  for(var m=0;m<9;m++){var cy=H*(0.18+m*0.062)+Math.sin(t*0.12+m)*9;
   var g2=x.createLinearGradient(0,cy-58,0,cy+58);
   g2.addColorStop(0,'rgba(175,195,180,0)');
   g2.addColorStop(0.5,'rgba(175,195,180,'+(0.045+0.012*m)+')');
   g2.addColorStop(1,'rgba(175,195,180,0)');
   x.fillStyle=g2;x.fillRect(0,cy-58,W,116);}
  x.restore();
  if(name==='night'){
   x.save();x.globalAlpha=0.4;
   for(var w=0;w<26;w++){var wx=hash(w*3)*W,wy=H*(0.5+hash(w*7)*0.16);
    x.fillStyle='rgba(240,210,150,'+(0.2+0.5*Math.abs(Math.sin(t+w)))+')';x.fillRect(wx,wy,3,5);}
   x.restore();
  }
 }
}

function fx(name,t,shot){
 if(!name)return;
 var list=String(name).split('|');
 if(list.indexOf('birds')>=0){x.save();x.strokeStyle='#d2dcb8';x.lineWidth=2.2;x.globalAlpha=0.62;
  for(var i=0;i<11;i++){var p=(t*0.05+hash(i))%1,bx=W*1.12-p*W*1.02,by=H*(0.14+hash(i*3)*0.24)-p*H*0.06;
   var w=Math.sin(t*5+i)*3;x.beginPath();x.moveTo(bx-10,by-w);x.lineTo(bx,by);x.lineTo(bx+10,by-w);x.stroke();}x.restore();}
 if(list.indexOf('dust')>=0||list.indexOf('debris')>=0){
  x.save();for(var j=0;j<90;j++){var p=(t*0.13+hash(j*7))%1;
   var px=hash(j*11)*W+Math.sin(t*0.4+j)*20,py=p*H;
   x.fillStyle='rgba(205,195,160,'+(0.10+0.25*(1-p))+')';
   x.fillRect(px,py,1.5+hash(j)*2,2+hash(j)*4);}x.restore();}
 if(list.indexOf('speed')>=0||list.indexOf('impact')>=0){x.save();x.globalAlpha=0.34;x.strokeStyle='#d2dcb8';x.lineWidth=1.5;
  for(var k=0;k<95;k++){var an=k*0.066+hash(k)*0.08,r0=H*0.32+hash(k+3)*H*0.2;
   x.beginPath();x.moveTo(W/2+Math.cos(an)*r0,H/2+Math.sin(an)*r0);
   x.lineTo(W/2+Math.cos(an)*(r0+180),H/2+Math.sin(an)*(r0+180));x.stroke();}x.restore();
  // impact flash: 2 frames at the apex of the shot
  var loc=window.ss(shot.t0,shot.t0+0.5,t);
  if(loc>0.6&&list.indexOf('impact')>=0){x.fillStyle='rgba(245,238,220,'+Math.min(0.7,(loc-0.6)*1.4)+')';x.fillRect(0,0,W,H);}}
 if(list.indexOf('light')>=0||list.indexOf('crack')>=0){
  x.save();x.strokeStyle='rgba(255,238,175,0.8)';x.lineWidth=3.5;
  x.beginPath();x.moveTo(W*0.62,0);
  for(var y=0;y<H;y+=50)x.lineTo(W*0.62+Math.sin(y*0.03+t*2)*90,y);x.stroke();
  x.lineWidth=1.5;x.globalAlpha=0.5;x.strokeStyle='#fff4cf';
  x.beginPath();x.moveTo(W*0.58,0);
  for(var y2=0;y2<H;y2+=70)x.lineTo(W*0.58+Math.cos(y2*0.03+t)*70,y2);x.stroke();x.restore();}
 if(list.indexOf('embers')>=0){x.save();for(var e=0;e<80;e++){var ep=(t*0.1+hash(e*5))%1;
  x.fillStyle='rgba(215,95,62,'+(0.22+0.45*(1-ep))+')';x.fillRect(hash(e*13)*W,ep*H,2,3+hash(e)*4);}x.restore();}
 if(list.indexOf('giant')>=0){
  var cx=W*0.7,base=H*0.8,gk=window.ss(shot.t0,shot.t0+8,t);
  x.save();x.globalAlpha=0.5*gk;x.fillStyle='#111710';x.strokeStyle='#a9bb8e';x.lineWidth=2.5;
  x.beginPath();x.ellipse(cx,base-310,62,74,0,0,6.283);x.fill();x.stroke();
  x.beginPath();x.moveTo(cx-110,base-260);x.lineTo(cx+110,base-260);x.lineTo(cx+165,base);x.lineTo(cx-165,base);x.closePath();x.fill();x.stroke();
  x.beginPath();x.moveTo(cx-105,base-250);x.lineTo(cx-220,base-70);x.lineTo(cx-180,base-40);x.lineTo(cx-75,base-200);x.closePath();x.fill();x.stroke();
  x.beginPath();x.moveTo(cx+105,base-250);x.lineTo(cx+220,base-70);x.lineTo(cx+180,base-40);x.lineTo(cx+75,base-200);x.closePath();x.fill();x.stroke();
  x.fillStyle='#f2d98f';x.globalAlpha=0.95*gk;
  x.beginPath();x.ellipse(cx-25,base-342,8,3.5,0,0,6.283);x.fill();
  x.beginPath();x.ellipse(cx+25,base-342,8,3.5,0,0,6.283);x.fill();
  x.fillStyle='rgba(255,220,140,'+(0.18*gk)+')';
  x.beginPath();x.ellipse(cx-25,base-342,20,10,0,0,6.283);x.fill();
  x.beginPath();x.ellipse(cx+25,base-342,20,10,0,0,6.283);x.fill();
  x.strokeStyle='rgba(225,185,105,'+(0.6*gk)+')';x.lineWidth=2.5;x.beginPath();
  for(var r=0;r<6;r++){var yy=base-245+r*34;x.moveTo(cx-78,yy);x.quadraticCurveTo(cx,yy-12,cx+78,yy);}x.stroke();x.restore();}
 if(list.indexOf('blades')>=0){x.save();x.strokeStyle='#f0e4cc';x.lineWidth=5;x.globalAlpha=0.85;
  x.beginPath();x.moveTo(W*0.18,H*0.22);x.lineTo(W*0.82,H*0.78);x.moveTo(W*0.82,H*0.22);x.lineTo(W*0.18,H*0.78);x.stroke();
  x.strokeStyle='rgba(220,80,55,0.5)';x.lineWidth=12;x.globalAlpha=0.4;x.stroke();x.restore();}
 if(list.indexOf('leaves')>=0){x.save();for(var lf=0;lf<34;lf++){var lp=(t*0.09+hash(lf*3))%1;
  var lx=hash(lf*5)*W+Math.sin(t+lf)*40,ly=lp*H;
  x.fillStyle='rgba(150,175,110,'+(0.15+0.3*(1-lp))+')';
  x.save();x.translate(lx,ly);x.rotate(t+lf);x.fillRect(0,0,4,9);x.restore();}x.restore();}
 if(list.indexOf('sun')>=0){var sr=window.ss(shot.t0,shot.t0+8,t),sx=W*0.70,sy=H*0.40;
  var sg=x.createRadialGradient(sx,sy,0,sx,sy,H*0.42);
  sg.addColorStop(0,'rgba(255,226,150,'+(0.55*sr)+')');sg.addColorStop(1,'rgba(255,210,120,0)');
  x.fillStyle=sg;x.beginPath();x.arc(sx,sy,H*0.42,0,6.283);x.fill();
  x.fillStyle='rgba(255,238,190,'+(0.7*sr)+')';x.beginPath();x.arc(sx,sy,H*0.10,0,6.283);x.fill();}
}

function type(t,shot){
 var label=shot.title||'';if(!label)return;
 var k=window.ss(shot.t0,shot.t0+1.4,t)*(1-window.ss(shot.t1-1.4,shot.t1,t));
 if(k<0.01)return;
 x.save();x.globalAlpha=k;x.textAlign='center';x.textBaseline='alphabetic';
 var size=label.length>8?72:96;
 // Title card: hairline frame + accent bar + title with ink outline
 x.strokeStyle='rgba(217,164,65,'+(0.45*k)+')';x.lineWidth=1;
 x.strokeRect(W/2-320,H*0.16,640,150);
 x.fillStyle='rgba(217,164,65,'+(0.75*k)+')';x.fillRect(W/2-320,H*0.16+150,640,3);
 x.lineWidth=10;x.strokeStyle='#0a0d0a';
 x.font='700 '+size+'px "PingFang SC","Hiragino Sans GB",sans-serif';
 x.strokeText(label,W/2,H*0.24);
 x.fillStyle='#f2ede0';x.fillText(label,W/2,H*0.24);
 x.font='400 15px "Helvetica Neue",Arial,sans-serif';
 x.fillStyle='rgba(210,220,200,'+(0.7*k)+')';
 x.fillText('BREAK THE WALL  ·  ORIGINAL CODE OP',W/2,H*0.24+38);
 x.restore();
}

function finish(t){
 var g=x.createRadialGradient(W/2,H/2,H*0.25,W/2,H/2,H*0.9);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,0.6)');
 x.fillStyle=g;x.fillRect(0,0,W,H);
 x.save();x.globalAlpha=0.05;x.globalCompositeOperation='overlay';var off=(Math.floor(t*24)*29)%256;x.save();x.translate(-off,-off);x.fillStyle=paper;x.fillRect(0,0,W+256,H+256);x.restore();x.restore();
 x.fillStyle='#080a08';x.fillRect(0,0,W,H*0.05);x.fillRect(0,H*0.95,W,H*0.05);
 x.fillStyle='rgba(255,210,122,0.5)';x.fillRect(0,H-3,W*Math.max(0,Math.min(1,t/DATA.dur)),2);
}
window.ss=ss;window.hash=hash;
window.evalCamera=evalCamera;window.applyCamera=applyCamera;
window.poseAt=poseAt;window.drawFigure=drawFigure;
window.renderAt=function(t){
 t=Math.max(0,Math.min(DATA.dur,t));
 var shots=DATA.shots,shot=shots[0];
 for(var i=0;i<shots.length;i++){if(t>=shots[i].t0&&t<shots[i].t1){shot=shots[i];break;}}
 var local=(t-shot.t0)/Math.max(0.01,shot.t1-shot.t0),c=colFor(t);
 x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,W,H);
 bg(shot.bg||'wall',t,c);
 var cm=window.evalCamera(shot,local,t);
 x.save();window.applyCamera(x,cm,W,H);
 (shot.cast||[]).forEach(function(ca){
  var action=ca.action||'stand',pose=window.poseAt(DATA.actions,DATA.poses,action,local);
  var v=pose.__v||{},speed=Math.abs(v.armL||0)+Math.abs(v.armR||0)+Math.abs(v.torso||0)+Math.abs(v.legL||0)+Math.abs(v.legR||0);
  var px=W*(ca.x==null?0.5:ca.x),py=H*(ca.y==null?0.72:ca.y),sc=(ca.scale||2.8);
  // After-images during fast movement: three earlier poses, fading out.
  if(speed>18){for(var g=3;g>=1;g--){
   var gp=window.poseAt(DATA.actions,DATA.poses,action,Math.max(0,local-0.035*g));
   window.drawFigure(x,gp,{x:px-6*g,y:py,scale:sc,palette:(DATA.cast[0]||{}).palette||{},t:t,boil:0.8,alpha:0.10*(4-g)/3,trail:0});
  }}
  window.drawFigure(x,pose,{x:px,y:py,scale:sc,palette:(DATA.cast[0]||{}).palette||{},t:t,boil:0.8,trail:speed>24?1:0});
 });
 (shot.fx||[]).forEach(function(f){fx(f,t,shot);});
 x.restore();
 type(t,shot);finish(t);
};
window.__ready=true;
})();
</script></body></html>`;
}

export async function buildOpScene(projectId) {
  const meta = await getProject(projectId);
  const html = compileOpScene(meta.spec || {});
  await writeProjectFile(projectId, 'scene/index.html', html);
  return { projectId, bytes: Buffer.byteLength(html), shots: (meta.spec?.op?.shotlist || []).length };
}
