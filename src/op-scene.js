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
 var grad=x.createLinearGradient(0,0,0,H);
 grad.addColorStop(0,'#0c100e');grad.addColorStop(0.6,c.hue||'#33443a');grad.addColorStop(1,'#080b09');
 x.fillStyle=grad;x.fillRect(0,0,W,H);
 if(name==='sky'||name==='breach'){
  x.save();x.globalAlpha=0.5;for(var i=0;i<stars.length;i++){var s=stars[i];x.fillStyle='rgba(230,230,210,'+(0.3+0.4*Math.abs(Math.sin(t*0.6+s.ph)))+')';x.fillRect(s.x*W,s.y*H,s.s,s.s);}x.restore();
  if(name==='breach'){var g=x.createRadialGradient(W*0.62,H*0.45,0,W*0.62,H*0.45,H*0.6);g.addColorStop(0,'rgba(255,220,140,'+(0.5*ss(78,86,t))+')');g.addColorStop(1,'rgba(255,220,140,0)');x.fillStyle=g;x.fillRect(0,0,W,H);}
 }
 if(name==='forest'){
  x.save();x.globalAlpha=0.22;x.strokeStyle='#8fa06a';x.lineWidth=3;
  for(var f=0;f<14;f++){var fx=f*150+(f%3)*40;x.beginPath();x.moveTo(fx,0);x.lineTo(fx+60,H*0.72);x.stroke();}
  x.restore();
 }
 if(name==='wall'||name==='breach'){
  var y=H*0.68;x.fillStyle='#0d130e';x.fillRect(0,y,W,H-y);
  x.strokeStyle='rgba(160,180,150,0.35)';x.lineWidth=2;x.beginPath();x.moveTo(0,y);x.lineTo(W,y);x.stroke();
  x.globalAlpha=0.12;for(var r=0;r<7;r++){var yy=y+20+r*54;if(yy>H)break;x.beginPath();x.moveTo(0,yy);x.lineTo(W,yy);x.stroke();
   for(var b=0;b<12;b++){var bx=b*170+(r%2)*85;x.beginPath();x.moveTo(bx,yy);x.lineTo(bx,yy+54);x.stroke();}}
  x.globalAlpha=1;
 }
 if(name==='mist'||name==='night'){
  x.save();for(var m=0;m<6;m++){var cy=H*(0.25+m*0.07)+Math.sin(t*0.12+m)*8;var g2=x.createLinearGradient(0,cy-50,0,cy+50);g2.addColorStop(0,'rgba(160,180,170,0)');g2.addColorStop(0.5,'rgba(160,180,170,'+(0.04+0.01*m)+')');g2.addColorStop(1,'rgba(160,180,170,0)');x.fillStyle=g2;x.fillRect(0,cy-50,W,100);}x.restore();
 }
}
function fx(name,t,shot){
 if(!name)return;
 if(name.indexOf('birds')>=0){x.save();x.strokeStyle='#c9d6b0';x.lineWidth=2;x.globalAlpha=0.55;
  for(var i=0;i<9;i++){var p=(t*0.05+hash(i))%1,bx=W*1.1-p*W,by=H*(0.16+hash(i*3)*0.22)-p*H*0.05;
   x.beginPath();x.moveTo(bx-9,by-3);x.lineTo(bx,by);x.lineTo(bx+9,by-3);x.stroke();}x.restore();}
 if(name.indexOf('dust')>=0||name.indexOf('debris')>=0){x.save();
  for(var j=0;j<70;j++){var p=(t*0.13+hash(j*7))%1,px=hash(j*11)*W,py=p*H;
   x.fillStyle='rgba(200,190,160,'+(0.08+0.2*(1-p))+')';x.fillRect(px,py,1.5,2+hash(j)*3);}x.restore();}
 if(name.indexOf('speed')>=0||name.indexOf('impact')>=0){x.save();x.globalAlpha=0.3;x.strokeStyle='#c9d6b0';x.lineWidth=1.4;
  for(var k=0;k<80;k++){var a=k*0.0785+hash(k)*0.1,r0=H*0.35+hash(k+3)*H*0.2;
   x.beginPath();x.moveTo(W/2+Math.cos(a)*r0,H/2+Math.sin(a)*r0);x.lineTo(W/2+Math.cos(a)*(r0+160),H/2+Math.sin(a)*(r0+160));x.stroke();}x.restore();}
 if(name.indexOf('light')>=0||name.indexOf('crack')>=0){x.save();x.strokeStyle='rgba(255,235,180,0.65)';x.lineWidth=3;
  x.beginPath();x.moveTo(W*0.62,0);for(var y=0;y<H;y+=60)x.lineTo(W*0.62+Math.sin(y*0.03+t)*80,y);x.stroke();x.restore();}
 if(name.indexOf('embers')>=0){x.save();for(var e=0;e<60;e++){var ep=(t*0.1+hash(e*5))%1;x.fillStyle='rgba(210,90,60,'+(0.2+0.4*(1-ep))+')';x.fillRect(hash(e*13)*W,ep*H,2,3);}x.restore();}
 if(name.indexOf('giant')>=0){
  var cx=W*0.7,base=H*0.78;x.save();x.globalAlpha=0.45;x.fillStyle='#111710';x.strokeStyle='#9fb08a';x.lineWidth=2;
  x.beginPath();x.ellipse(cx,base-300,58,70,0,0,6.283);x.fill();x.stroke();
  x.beginPath();x.moveTo(cx-100,base-250);x.lineTo(cx+100,base-250);x.lineTo(cx+150,base);x.lineTo(cx-150,base);x.closePath();x.fill();x.stroke();x.restore();}
 if(name.indexOf('blades')>=0){x.save();x.strokeStyle='#e8d8c0';x.lineWidth=4;x.globalAlpha=0.8;
  x.beginPath();x.moveTo(W*0.2,H*0.25);x.lineTo(W*0.8,H*0.75);x.moveTo(W*0.8,H*0.25);x.lineTo(W*0.2,H*0.75);x.stroke();x.restore();}
}
function type(t,shot){
 var label=shot.title||'';if(!label)return;
 var k=ss(shot.t0,shot.t0+1.5,t)*(1-ss(shot.t1-1.5,shot.t1,t));
 x.save();x.globalAlpha=k;x.textAlign='center';x.lineWidth=8;x.strokeStyle='#0a0d0a';
 x.font='700 '+(label.length>8?52:76)+'px "PingFang SC",sans-serif';
 x.strokeText(label,W/2,H*0.24);x.fillStyle='#efe9d8';x.fillText(label,W/2,H*0.24);x.restore();
}
function finish(t){
 var g=x.createRadialGradient(W/2,H/2,H*0.25,W/2,H/2,H*0.9);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,0.6)');
 x.fillStyle=g;x.fillRect(0,0,W,H);
 x.save();x.globalAlpha=0.05;x.globalCompositeOperation='overlay';var off=(Math.floor(t*24)*29)%256;x.save();x.translate(-off,-off);x.fillStyle=paper;x.fillRect(0,0,W+256,H+256);x.restore();x.restore();
 x.fillStyle='#080a08';x.fillRect(0,0,W,H*0.05);x.fillRect(0,H*0.95,W,H*0.05);
 x.fillStyle='rgba(255,210,122,0.5)';x.fillRect(0,H-3,W*Math.max(0,Math.min(1,t/DATA.dur)),2);
}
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
