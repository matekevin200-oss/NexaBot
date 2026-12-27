'use strict';
(()=>{
  const names=['Vega','Lyra','Aurora','Titan','NEXA Prime'];
  const colors=['#73e6ff','#ffc07d','#70fff2','#caafff','#ffca68'];
  const sprites=new Map(),tau=Math.PI*2;
  const frac=n=>n-Math.floor(n);
  function seed(n){return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
  const rnd=seed(2027),grid=Float32Array.from({length:65536},rnd);
  function noise(x,y) {
    const i=Math.floor(x),j=Math.floor(y);
    let u=frac(x),v=frac(y);
    u*=u*(3-2*u);v*=v*(3-2*v);
    const at=(a,b)=>grid[(a&255)+256*(b&255)];
    return (at(i,j)*(1-u)+at(i+1,j)*u)*(1-v)+(at(i,j+1)*(1-u)+at(i+1,j+1)*u)*v;
  }
  function clouds(x,y) {
    return .52*noise(x,y)+.26*noise(2.1*x,2.1*y)+.13*noise(4.5*x,4.5*y)+.07*noise(9*x,9*y)+.04*noise(x*21,y*21);
  }
  const palettes=[
    [[16,58,162],[60,198,254],[198,249,255]],
    [[112,35,32],[245,119,60],[255,231,173]],
    [[8,55,123],[1,154,158],[170,255,234]],
    [[49,22,131],[157,104,224],[250,194,249]],
    [[218,71,26],[255,158,43],[255,251,194]]
  ];
  // Spherical coordinates, seeded surface textures, directional light and atmospheric rim.
  function sphere(index) {
    if (sprites.has(index)) return sprites.get(index);
    const size=280,c=document.createElement('canvas');
    c.width=c.height=size;
    const ctx=c.getContext('2d'),img=ctx.createImageData(size,size);
    const palette=palettes[index];
    for(let i=0;i<size*size;i++) {
      const x=(i%size+.5)*2/size-1,y=(Math.floor(i/size)+.5)*2/size-1;
      const z2=1-x*x-y*y;
      if (z2<0) continue;
      const z=Math.sqrt(z2),u=Math.atan2(x,z)*3.2+index*31,v=Math.asin(y)*3.2;
      const f=clouds(u,v);
      const mix=index===3?.5+.33*Math.sin((v+x*.7)*8+f*2)+.18*Math.cos(21*v+14*x):
        index===2?(f<.53?f*.6:.6+(f-.53)*1.6)+.32*Math.max(0,Math.sin(v*5+x+f*6)):
        index===1?.6*f+.21+.23*Math.cos(v*10+f*9-x*14):.46+(f-.49)*2.8;
      const w=Math.min(1,Math.max(0,mix))*2,l=w<1?0:1;
      const diffuse=Math.max(0,-.7*x-.55*y+.4*z);
      const light=index===4?.9+.15*f:.12+1.08*diffuse;
      for(let k=0;k<3;k++){
        const tone=palette[l][k]*(1-w+l)+palette[l+1][k]*(w-l);
        img.data[i*4+k]=tone*light+palette[2][k]*Math.pow(1-z,3)*(.32+.8*diffuse)+[3,7,23][k];
      }
      img.data[i*4+3]=255*Math.min(1,z2*size/4);
    }
    ctx.putImageData(img,0,0);sprites.set(index,c);return c;
  }
  function haze(c,x,y,r,color) {
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
    c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
  }
  function world(c,i,x,y,r) {
    c.save();c.translate(x,y);
    haze(c,0,0,r*(i===4?2.45:1.75),colors[i]+'9a');
    c.rotate(-.29);
    function ring(front) {
      for(let k=0;k<28;k++){
        if(k===16||k===17)continue;
        c.strokeStyle=colors[i]+(k%4?'b0':'54');c.lineWidth=r*.023;
        c.beginPath();c.ellipse(0,0,r*(1.3+.021*k),r*(.32+.007*k),0,front?0:Math.PI,front?Math.PI:tau);c.stroke();
      }
    }
    if(i===3)ring(false);
    c.drawImage(sphere(i),-r,-r,r*2,r*2);
    if(i===3)ring(true);
    c.restore();
  }
  function sky(c,w,h) {
    c.fillStyle='#040a20';c.fillRect(0,0,w,h);
    const rand=seed(2712);
    c.globalCompositeOperation='screen';
    for(let i=0;i<70;i++){
      const u=rand();
      haze(c,w*u,h*(.78-.6*u+rand()*.36-.18),h*(.15+rand()*.67),u<.55?'#075bb51d':'#612aae1e');
    }
    for(let i=0;i<w*h/185;i++){
      const x=rand()*w,y=rand()*h,b=rand();
      c.fillStyle='rgba(204,231,255,'+(.17+b*.7)+')';
      c.beginPath();c.arc(x,y,.23+Math.pow(b,7)*.99,0,tau);c.fill();
      if (b>.984) {
        haze(c,x,y,8,'#49afff88');
        c.fillRect(x-.36,y-3.8,.72,7.6);c.fillRect(x-3.8,y-.36,7.6,.72);
      }
    }
    c.globalCompositeOperation='source-over';
  }
  const positions=vertical=>vertical?[[.18,.22],[.55,.29],[.8,.55],[.46,.68],[.17,.82]]:
    [[.095,.56],[.28,.32],[.49,.56],[.704,.31],[.9,.54]];
  let background;
  function paint(canvas,state) {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if (!w||!h) return;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    canvas.width=w*dpr;canvas.height=h*dpr;
    const c=canvas.getContext('2d');
    if (!background || background.width!==canvas.width || background.height!==canvas.height || background.scale!==dpr) {
      background=document.createElement('canvas');
      background.width=canvas.width;background.height=canvas.height;background.scale=dpr;
      const ctx=background.getContext('2d');ctx.scale(dpr,dpr);sky(ctx,w,h);
    }
    c.drawImage(background,0,0);c.scale(dpr,dpr);
    const mobile=w<610;
    const coords=positions(mobile).map(([x,y])=>[x*w,y*h]);
    const n=state.log.length;
    const base=mobile?Math.min(w*.067,26):Math.min(w*.038,47);
    const start=n===0?0:Math.ceil(state.goal*n/5);
    const toNext=Math.max(0,Math.min(1,(state.points-start)/Math.max(1,state.next-start)));
    const from=mobile?[-2,56]:[-10,h*.27];
    coords.forEach(([x,y],i)=>{
      const [a,b]=i===0?from:coords[i-1];
      const u=(a+x)/2+(y-b)*.19,v=(b+y)/2-(x-a)*.16;
      const pos=t=>[(1-t)**2*a+2*t*(1-t)*u+t*t*x,(1-t)**2*b+2*t*(1-t)*v+t*t*y];
      c.save();
      c.beginPath();c.moveTo(a,b);c.quadraticCurveTo(u,v,x,y);
      c.setLineDash([4,6]);c.strokeStyle='#c1dfff86';c.lineWidth=1.5;c.stroke();c.setLineDash([]);
      if (i<=n) {
        c.strokeStyle='#66f2ff';c.shadowColor='#12bcff';c.shadowBlur=10;c.lineWidth=2;
        const t=i===n?toNext:1;
        const end=pos(t);
        c.beginPath();c.moveTo(a,b);c.quadraticCurveTo(a+t*(u-a),b+t*(v-b),...end);c.stroke();
        if (i===n) {
          const p=Math.min(.76,.25+t*.53),[dx,dy]=pos(p),[ex,ey]=pos(p+.02);
          c.translate(dx,dy);c.rotate(Math.atan2(ey-dy,ex-dx));c.fillStyle='#e7fcff';
          c.beginPath();c.moveTo(11,0);c.lineTo(-8,-6);c.lineTo(-4,0);c.lineTo(-8,6);c.closePath();c.fill();
        }
      }
      c.restore();
    });
    coords.forEach(([x,y],i)=>{
      const r=base*(i===n?1.12:i===4?.92:i===3?.78:.76);
      c.save();
      if(i>n)c.globalAlpha=.6;
      world(c,i,x,y,r);
      if (i===n) {
        c.strokeStyle='#98edff55';c.lineWidth=1;c.beginPath();c.arc(x,y,r+8,0,tau);c.stroke();
        c.strokeStyle='#5deaff';c.lineWidth=2.8;c.shadowColor='#258cfd';c.shadowBlur=7;
        c.beginPath();c.arc(x,y,r+8,-Math.PI/2,tau*toNext-Math.PI/2);c.stroke();
      }
      c.restore();
    });
    [...canvas.parentElement.querySelectorAll('[data-planet]')].forEach((el,i)=>{
      el.style.left=coords[i][0]+'px';el.style.top=coords[i][1]+'px';
      el.style.setProperty('--shift',(base*1.14+12)+'px');
    });
  }
  function passport(s,hu) {
    const canvas=document.createElement('canvas');
    canvas.width=1200;canvas.height=650;
    const c=canvas.getContext('2d');sky(c,1200,650);
    const n=s.log?.length??s.worlds;
    world(c,Math.max(0,n-1),930,295,165);
    const txt=(label,y,size,color='#f2faff')=>{
      c.font='bold '+size+'px Arial, sans-serif';c.fillStyle=color;c.fillText(label,64,y,700);
    };
    txt('N E X A     /     O R B I T                                      2 0 2 7',80,22,'#87dfff');
    txt(s.title,209,64);
    txt((s.reason==='win'?(hu?'CÉLBA ÉRTÜNK':'ARRIVED'):(hu?'CSILLAGÚTLEVÉL':'STAR PASSPORT')),266,26,'#98eaff');
    txt((s.me?.score??s.score)+' '+(hu?'saját pont':'personal points')+'    /    '+n+' '+(hu?'bolygó':'planets'),352,35);
    txt(s.points+' / '+s.goal+'   '+(hu?'közös energia':'crew energy'),403,26,'#bed2f4');
    for(let i=0;i<5;i++){
      const x=125+i*234;
      c.globalAlpha=i<n?1:.4;
      world(c,i,x,516,28);
      c.fillStyle='#ffffff';c.textAlign='center';c.font='bold 20px Arial';
      c.fillText(names[i],x,583);
    }
    const a=document.createElement('a');
    a.download='NEXA-ORBIT-2027.png';a.href=canvas.toDataURL();a.click();
  }
  window.OrbitSky={paint,passport,names};
})();
