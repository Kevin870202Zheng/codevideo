import { getPath } from './util.js';

const PALETTES = {
  ink: ['#f4f1e8', '#1c1c1a', '#b23b2e', '#6b705c', '#d8c9a8'],
  cyber: ['#080b18', '#22d3ee', '#f472b6', '#a78bfa', '#e2e8f0'],
  pixel: ['#1a1c2c', '#f4d35e', '#ee964b', '#6ea4bf', '#f5f5f5'],
  warm: ['#15110e', '#f2b264', '#e76f51', '#e9c46a', '#f7f3ec'],
  mono: ['#101010', '#f5f5f5', '#bdbdbd', '#757575', '#e0e0e0'],
  nature: ['#eef3e6', '#2f4f3e', '#8bab6a', '#c8d6a5', '#4a6b52']
};

function normalizePalette(colors) {
  const out = colors.slice(0, 5).map(c => String(c).toLowerCase());
  const fallback = PALETTES.warm;
  while (out.length < 5) out.push(fallback[out.length % fallback.length]);
  return out;
}

function parsePalette(spec, style) {
  const text = `${style?.prompt || style?.promptTemplate || ''} ${spec?.stylePrompt || ''} ${spec?.title || ''} ${spec?.brief || ''}`.toLowerCase();
  const found = text.match(/#[0-9a-f]{6}\b/gi);
  if (found && found.length >= 3) return normalizePalette(found);
  if (/水墨|国风|剪纸|皮影|敦煌|年画|青花|工笔|留白|ink|paper/.test(text)) return normalizePalette(PALETTES.ink);
  if (/赛博|霓虹|cyber|neon|雨夜|全息/.test(text)) return normalizePalette(PALETTES.cyber);
  if (/像素|8bit|retro|街机|pixel/.test(text)) return normalizePalette(PALETTES.pixel);
  if (/自然|森林|植物|山|春|green|nature/.test(text)) return normalizePalette(PALETTES.nature);
  if (/黑白|noir|辛德勒|默片/.test(text)) return normalizePalette(PALETTES.mono);
  return normalizePalette(PALETTES.warm);
}

function esc(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '');
}

function json(value) {
  return JSON.stringify(value);
}

// font: { family, base64 } — embedded so the scene is self-contained and the font bytes
// enter the scene fingerprint (frame cache). Without it the system stack is used.
export function compileScene(spec, { style = null, width = 1920, height = 1080, font = null } = {}) {
  const palette = parsePalette(spec, style);
  const bpm = Number(spec.bpm || 96);
  const duration = Number(spec.duration || 15);
  const fps = Number(spec.fps || 30);
  const inset = Number.parseFloat(String(getPath(spec, 'constraints.safeInset') || '5%')) || 5;
  const hook = spec.hook || null;
  const matchCut = spec.matchCut || null;
  const shotOrder = Array.isArray(spec.shotOrder) && spec.shotOrder.length
    ? spec.shotOrder
    : Object.keys(spec.shots || {});

  const shots = shotOrder.map((id, i) => {
    const s = (spec.shots && spec.shots[id]) || {};
    const start = Number(s.start ?? (duration / Math.max(1, shotOrder.length)) * i);
    const end = Number(s.end ?? (duration / Math.max(1, shotOrder.length)) * (i + 1));
    return {
      id: id || `s${String(i + 1).padStart(2, '0')}`,
      start, end,
      text: String(s.text ?? s.action ?? spec.title ?? ''),
      caption: String(s.caption ?? ''),
      camera: String(s.camera ?? 'static'),
      emphasis: String(s.emphasis ?? ''),
      sides: 3 + (i % 6),
      colorIndex: (i + 1) % palette.length,
      transition: s.transition ? { type: String(s.transition.type || 'polygon'), duration: Number(s.transition.duration || 0.18) } : { type: 'polygon', duration: 0.18 },
      layout: s.layout && Number.isFinite(Number(s.layout.x)) && Number.isFinite(Number(s.layout.y)) ? { x: Number(s.layout.x), y: Number(s.layout.y) } : null,
      shape: s.shape && Number.isFinite(Number(s.shape.x)) && Number.isFinite(Number(s.shape.y)) ? { x: Number(s.shape.x), y: Number(s.shape.y) } : null,
      cameraAmount: Number.isFinite(Number(s.cameraAmount)) ? Math.min(2, Math.max(0.25, Number(s.cameraAmount))) : 1
    };
  });
  if (!shots.length) {
    shots.push({ id: 's01', start: 0, end: duration, text: spec.title || 'Code Video', caption: '', camera: 'static', emphasis: '', sides: 6, colorIndex: 1 });
  }

  const lines = [];
  lines.push('<!doctype html>');
  lines.push('<html lang="zh-CN"><head><meta charset="utf-8">');
  lines.push('<title>' + esc(spec.title || 'codevideo') + '</title>');
  const fontFamily = font ? String(font.family).replace(/[^A-Za-z0-9 _-]/g, '') || 'Embedded' : null;
  const capStyle = { position: spec.captionStyle?.position === 'top' ? 'top' : 'bottom', outline: !!spec.captionStyle?.outline, size: Math.min(0.06, Math.max(0.02, Number(spec.captionStyle?.size || 0.034))), anchor: spec.captionStyle?.anchor && Number.isFinite(Number(spec.captionStyle.anchor.x)) && Number.isFinite(Number(spec.captionStyle.anchor.y)) ? { x: Number(spec.captionStyle.anchor.x), y: Number(spec.captionStyle.anchor.y) } : null };
  const titleStyle = { outline: !!spec.titleStyle?.outline, shadow: !!spec.titleStyle?.shadow };
  const fontFace = font
    ? '@font-face{font-family:"' + fontFamily + '";src:url(data:font/ttf;base64,' + font.base64 + ') format("truetype");font-weight:100 900;font-display:block;}'
    : '';
  lines.push('<style>' + fontFace + 'html,body{margin:0;padding:0;overflow:hidden;background:' + palette[0] + '}canvas{display:block}</style>');
  lines.push('</head><body>');
  lines.push('<canvas id="c" width="' + width + '" height="' + height + '"></canvas>');
  lines.push('<script>');
  lines.push('"use strict";');
  lines.push('var W=' + width + ',H=' + height + ',FPS=' + fps + ',DUR=' + duration + ';');
  lines.push('var P=' + json(palette) + ';');
  lines.push('var BPM=' + bpm + ';');
  lines.push('var INSET=' + inset + ';');
  lines.push('var SHOTS=' + json(shots) + ';');
  lines.push('var HOOK=' + json(hook) + ';');
  lines.push('var MATCHCUT=' + json(matchCut) + ';');
  lines.push('var cv=document.getElementById("c"),ctx=cv.getContext("2d");');
  lines.push('function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}');
  lines.push('function clamp(v,a,b){return Math.max(a,Math.min(b,v));}');
  lines.push('function ease(p){return p<0.5?4*p*p*p:1-Math.pow(-2*p+2,3)/2;}');
  lines.push('function seg(t,a,b){return clamp((t-a)/Math.max(0.001,b-a),0,1);}');
  lines.push('function rgba(hex,a){var n=parseInt(hex.slice(1),16);return "rgba("+(n>>16)+","+((n>>8)&255)+","+(n&255)+","+a+")";}');
  const stack = (fontFamily ? '"' + fontFamily + '", ' : '') + '-apple-system,BlinkMacSystemFont, sans-serif';
  lines.push('function font(size,weight){return (weight||400)+" "+size+"px ' + stack.replace(/"/g, '\\"') + '";}');
  lines.push('var PARTICLES=(function(){var r=mulberry32(20261128),a=[];for(var i=0;i<160;i++)a.push({x:r(),y:r(),s:0.4+r()*2.2,ph:r()*6.283,sp:0.2+r()*0.8,sh:r()<0.3?1:0});return a;})();');
  lines.push('function background(t){if(window.__clipImg&&window.__clipMode!=="inset"){ctx.drawImage(window.__clipImg,0,0,W,H);return;}var g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,P[0]);g.addColorStop(1,rgba(P[0],0.86));ctx.fillStyle=g;ctx.fillRect(0,0,W,H);var r=mulberry32(Math.floor(t*FPS));ctx.fillStyle=rgba(P[4],0.06);for(var i=0;i<60;i++)ctx.fillRect(r()*W,r()*H,1+r()*2,1+r()*2);}');
  lines.push('function polygon(cx,cy,radius,sides,rot,fill,stroke){ctx.beginPath();for(var i=0;i<sides;i++){var a=rot+i*2*Math.PI/sides;var x=cx+Math.cos(a)*radius,y=cy+Math.sin(a)*radius;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();}}');
  lines.push('function particles(t,color){for(var i=0;i<PARTICLES.length;i++){var q=PARTICLES[i];var x=(q.x+Math.sin(t*q.sp+q.ph)*0.03)*W;var y=(q.y+Math.cos(t*q.sp*0.7+q.ph)*0.04)*H;var a=0.08+0.18*(0.5+0.5*Math.sin(t*2+q.ph));ctx.fillStyle=rgba(color,a);if(q.sh){ctx.fillRect(x,y,q.s,q.s);}else{ctx.beginPath();ctx.arc(x,y,q.s,0,6.283);ctx.fill();}}}');
  lines.push('function wrapText(str,maxWidth){var out=[],cur="";for(var i=0;i<str.length;i++){var ch=str[i];if(ch==="\\n"){if(cur)out.push(cur);cur="";continue;}var test=cur+ch;if(ctx.measureText(test).width>maxWidth&&cur){out.push(cur);cur=ch;}else{cur=test;}}if(cur)out.push(cur);return out;}');
  lines.push('function core(shot,p,t){');
  lines.push('  var SX=W*(shot.shape?shot.shape.x:0.5),SY=H*(shot.shape?shot.shape.y:0.47);');
  lines.push('  var beat=(t*BPM/60)%1, pulse=Math.exp(-beat*6);');
  lines.push('  var e=ease(clamp(p*1.15,0,1));');
  lines.push('  var radius=Math.min(W,H)*(0.13+0.05*e+0.012*pulse);');
  lines.push('  var rot=t*0.12+shot.sides*0.3;');
  lines.push('  var col=P[shot.colorIndex];');
  lines.push('  polygon(SX,SY,radius+18*pulse,shot.sides,rot,rgba(col,0.10),rgba(col,0.35));');
  lines.push('  polygon(SX,SY,radius,shot.sides,rot,rgba(col,0.16),rgba(P[1],0.75));');
  lines.push('  particles(t,col);');
  lines.push('  var safe=W*INSET/100;');
  lines.push('  ctx.font=font(Math.round(Math.min(W,H)*0.072),700);');
  lines.push('  var lines=wrapText(shot.text,W-2*safe);');
  lines.push('  var show=clamp(p*2.4,0,1), count=Math.ceil(lines.length*show);');
  lines.push('  ctx.textAlign="center";ctx.textBaseline="middle";');
  lines.push('  for(var i=0;i<count;i++){');
  lines.push('    var local=clamp(show*lines.length-i,0,1);');
  lines.push('    var LX=W*(shot.layout?shot.layout.x:0.5),LY=H*(shot.layout?shot.layout.y:0.47);');
  lines.push('    var y=LY+(i-(count-1)/2)*H*0.085;');
  lines.push('    ctx.font=font(Math.round(Math.min(W,H)*0.072),700);');
  lines.push('    if(TSTYLE.shadow){ctx.shadowColor="rgba(0,0,0,"+(0.6*local)+")";ctx.shadowBlur=H*0.014;ctx.shadowOffsetY=H*0.004;}');
  lines.push('    if(TSTYLE.outline){ctx.lineWidth=H*0.009;ctx.lineJoin="round";ctx.strokeStyle="rgba(0,0,0,"+(0.85*local)+")";ctx.strokeText(lines[i],LX,y+(1-ease(local))*18);}');
  lines.push('    ctx.fillStyle=rgba(P[1],local);');
  lines.push('    ctx.fillText(lines[i],LX,y+(1-ease(local))*18);');
  lines.push('    if(TSTYLE.shadow){ctx.shadowColor="rgba(0,0,0,0)";ctx.shadowBlur=0;ctx.shadowOffsetY=0;}');
  lines.push('  }');
  lines.push('  if(shot.caption){ctx.font=font(Math.round(H*0.03),400);ctx.fillStyle=rgba(P[1],0.65);ctx.textAlign="center";ctx.fillText(shot.caption,W*0.5,H*(1-INSET/100)-H*0.04);}');
  lines.push('}');
  lines.push('function transition(shot,p,next,t){var tr=shot.transition||{type:"polygon",duration:0.18};var type=tr.type||"polygon";if(type==="cut"||type==="dissolve")return;var d=clamp(Number(tr.duration||0.18),0.02,0.6);var w=clamp((p-(1-d))/d,0,1);if(w<=0)return;var e=ease(w);if(type==="dip"){ctx.fillStyle=rgba(P[0],e);ctx.fillRect(0,0,W,H);return;}if(type==="wipe-left"){ctx.fillStyle=rgba(P[0],0.85);ctx.fillRect(W*(1-e),0,W*e,H);return;}if(type==="wipe-right"){ctx.fillStyle=rgba(P[0],0.85);ctx.fillRect(0,0,W*e,H);return;}ctx.fillStyle=rgba(P[0],e*0.85);ctx.fillRect(0,0,W,H);if(next){var r=Math.min(W,H)*(0.05+0.35*e);polygon(W*0.5,H*0.47,r,next.sides,t*0.2,rgba(P[next.colorIndex],(1-e)*0.4),rgba(P[next.colorIndex],1-e));}}');
  lines.push('function cameraFor(kind,p,amt){var k=Number(amt)||1;var z=1,dx=0;if(kind==="slow-push")z=1+0.06*p*k;else if(kind==="pull-back")z=1+0.06*(1-p)*k;else if(kind==="pan-left")dx=-0.04*W*p*k;else if(kind==="pan-right")dx=0.04*W*p*k;return {z:z,dx:dx};}');
  lines.push('var CUES=' + json(spec.captions || []) + ';');
  lines.push('var CSTYLE=' + json(capStyle) + ';');
  lines.push('var TSTYLE=' + json(titleStyle) + ';');
  lines.push('function cueDraw(t){if(!CUES.length)return;var c=null;for(var i=0;i<CUES.length;i++){if(t>=CUES[i].t0&&t<CUES[i].t1){c=CUES[i];break;}}if(!c)return;var fs=Math.round(H*CSTYLE.size);ctx.save();ctx.font=font(fs,600);ctx.textAlign="center";ctx.textBaseline="bottom";var ls=wrapText(c.text,W*(1-2*INSET/100)).slice(0,3);var lh=fs*1.25,pad=H*0.012,widest=0;for(var j=0;j<ls.length;j++)widest=Math.max(widest,ctx.measureText(ls[j]).width);var cxA=CSTYLE.anchor?W*CSTYLE.anchor.x:W*0.5;var top=CSTYLE.position===\"top\";var first=top?H*INSET/100+fs:H*(1-INSET/100)-(ls.length-1)*lh;if(CSTYLE.anchor){var blockH=(ls.length-1)*lh+fs;first=H*CSTYLE.anchor.y-blockH/2+fs;}var boxTop=first-fs-pad*0.4,boxBottom=first+(ls.length-1)*lh+pad*0.4;ctx.fillStyle=\"rgba(0,0,0,0.55)\";ctx.fillRect(cxA-widest/2-pad,boxTop,widest+pad*2,boxBottom-boxTop);for(var k=0;k<ls.length;k++){var y=first+k*lh;if(CSTYLE.outline){ctx.lineWidth=fs*0.12;ctx.strokeStyle=\"rgba(0,0,0,0.85)\";ctx.strokeText(ls[k],cxA,y);}ctx.fillStyle=rgba(P[1],0.97);ctx.fillText(ls[k],cxA,y);}ctx.restore();}');
  lines.push('function insetDraw(){var im=window.__clipImg;if(!im||window.__clipMode!==\"inset\")return;var r=window.__clipRect||{x:0.6,y:0.1,w:0.35,h:0.35};var rw=W*r.w,rh=H*r.h;var sc=Math.max(rw/W,rh/H);var sw=rw/sc,sh=rh/sc;ctx.save();ctx.globalAlpha=Math.max(0,Math.min(1,window.__clipOpacity==null?1:Number(window.__clipOpacity)));ctx.drawImage(im,(W-sw)/2,(H-sh)/2,sw,sh,W*r.x,H*r.y,rw,rh);ctx.restore();}');
  lines.push('function dissolveDraw(idx,p,t){var s=SHOTS[idx];var tr=s.transition||{};if(tr.type!==\"dissolve\")return;var d=clamp(Number(tr.duration||0.18),0.02,0.6);var w=clamp((p-(1-d))/d,0,1);if(w<=0)return;var nx=SHOTS[(idx+1)%SHOTS.length];var off=document.createElement(\"canvas\");off.width=W;off.height=H;var octx=off.getContext(\"2d\");var keepCtx=ctx,keepImg=window.__clipImg,keepMode=window.__clipMode;ctx=octx;window.__clipImg=null;window.__clipMode=null;try{background(nx.start);(DRAW[nx.id]||core)(octx,0,nx.start);}finally{ctx=keepCtx;window.__clipImg=keepImg;window.__clipMode=keepMode;}ctx.save();ctx.globalAlpha=ease(w);ctx.drawImage(off,0,0,W,H);ctx.restore();}');
  lines.push('function hud(t){var w=W*clamp(t/DUR,0,1);ctx.fillStyle=rgba(P[1],0.25);ctx.fillRect(0,0,w,3);}');
  lines.push('function overlayMethod(t){');
  lines.push('  if(HOOK&&HOOK.text&&t<Number(HOOK.by||3)){');
  lines.push('    var a=clamp((Number(HOOK.by||3)-t)/0.5,0,1);ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";');
  lines.push('    ctx.font=font(Math.round(Math.max(Number(HOOK.hookPx||84),Math.min(W,H)*0.078)),700);');
  lines.push('    ctx.fillStyle=rgba(P[1],a);ctx.fillText(HOOK.text,W*0.5,H*0.15);');
  lines.push('    if(HOOK.cta){ctx.font=font(Math.round(Math.max(Number(HOOK.ctaPx||48),Math.min(W,H)*0.045)),600);ctx.fillStyle=rgba(P[2],a*0.9);ctx.fillText(HOOK.cta,W*0.5,H*0.23);}');
  lines.push('    ctx.restore();}');
  lines.push('  if(MATCHCUT&&MATCHCUT.enabled){var win=Number(MATCHCUT.window||0.6);for(var i=1;i<SHOTS.length;i++){var c=Number(SHOTS[i].start||0);if(t<=c-win||t>=c+win)continue;var k=(t-(c-win))/(win*2),x=W*0.34+W*0.32*k,y=H*0.47;var a=Math.sin(Math.PI*k)*0.7;ctx.save();ctx.strokeStyle=rgba(P[2],a);ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,18+6*Math.sin(Math.PI*k),0,6.283);ctx.stroke();ctx.restore();}}');
  lines.push('}');

  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    lines.push('function draw_' + s.id + '(ctx,p,t){');
    lines.push('// @shot:' + s.id + ' @el:scene:begin');
    lines.push('core(SHOTS[' + i + '],p,t);transition(SHOTS[' + i + '],p,SHOTS[' + ((i + 1) % shots.length) + '],t);');
    lines.push('// @shot:' + s.id + ' @el:scene:end');
    lines.push('}');
  }
  lines.push('var DRAW={' + shots.map((s, i) => JSON.stringify(s.id) + ':draw_' + s.id).join(',') + '};');
  lines.push('window.renderAt=function(t){t=clamp(t,0,DUR);background(t);insetDraw();var idx=0;for(var i=0;i<SHOTS.length;i++){if(t>=SHOTS[i].start&&t<SHOTS[i].end){idx=i;break;}}var s=SHOTS[idx];var p=seg(t,s.start,s.end);var cm=cameraFor(s.camera,p,s.cameraAmount);ctx.save();ctx.translate(W*0.5,H*0.5);ctx.scale(cm.z,cm.z);ctx.translate(-W*0.5+cm.dx,-H*0.5);try{(DRAW[s.id]||core)(ctx,p,t);}catch(err){ctx.fillStyle=rgba(P[1],0.7);ctx.font=font(24,400);ctx.fillText("scene error: "+err.message,W*0.5,H*0.9);}ctx.restore();dissolveDraw(idx,p,t);overlayMethod(t);cueDraw(t);hud(t);};');
  lines.push('window.__audioEvents=' + json(compileAudioEvents(spec)) + ';');
  if (fontFamily) {
    // Canvas text drawn before the face is loaded would fall back silently; wait for it.
    lines.push('window.__fontError=null;(document.fonts&&document.fonts.load?document.fonts.load("700 48px \\"' + fontFamily + '\\""):Promise.resolve([])).then(function(){window.__ready=true;},function(e){window.__fontError=String(e);window.__ready=true;});');
  } else {
    lines.push('window.__ready=true;');
  }
  lines.push('window.__sceneMeta=' + json({ title: spec.title, duration, fps, bpm, palette, shots: shots.map(s => ({ id: s.id, start: s.start, end: s.end })) }) + ';');
  lines.push('</script></body></html>');
  return lines.join('\n');
}

export function compileAudioEvents(spec) {
  const bpm = Number(spec.bpm || 96);
  const duration = Number(spec.duration || 15);
  const type = spec.audio?.type || 'bgm';
  const events = [];
  if (type === 'none') return events;
  const beat = 60 / bpm;
  for (let t = 0; t < duration; t += beat) {
    events.push({ t: Number(t.toFixed(3)), type: 'kick', dur: 0.18, gain: 0.34 });
    events.push({ t: Number((t + beat / 2).toFixed(3)), type: 'hat', dur: 0.06, gain: 0.10 });
    if (Math.round(t / beat) % 4 === 0) events.push({ t: Number(t.toFixed(3)), type: 'bass', dur: beat * 1.8, freq: 82.41, gain: 0.16 });
  }
  return events;
}
