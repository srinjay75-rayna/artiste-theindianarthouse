const {sin, cos, PI} = Math;
const tau = 2 * PI;
const brass = ['#6a3714','#b6722f','#ffd888','#fff6c2','#c78941'];
const silver = ['#365454','#7ca19c','#d6e4d8','#fffde8','#95a699'];
const wood = ['#481e19','#8a3830','#c26344','#f5ae75','#812a1f'];
const ink = ['#081d1d','#183f40','#42726c','#709b89','#214540'];

// Solid, double-sided prisms. Dimensions are local to the instrument.
function prism(points, depth, metal, z=0) {
  const front = points.map(([x,y])=>[x,y,z+depth/2]);
  const back = points.map(([x,y])=>[x,y,z-depth/2]);
  return [front, back, ...front.map((p,i)=>{
    const j=(i+1)%points.length;
    return [p,front[j],back[j],back[i]];
  })].map(vertices=>({vertices,metal}));
}
function box(x,y,w,h,d,material,z=0) {
  return prism([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],d,material,z);
}
const frame = [
  ...box(-34,-43,68,5,8,brass), ...box(-34,38,68,5,8,brass),
  ...box(-34,-38,5,76,8,brass), ...box(29,-38,5,76,8,brass),
  ...box(-30,-39,60,2,3,brass,4), ...box(-30,37,60,2,3,brass,4),
  ...box(-30,-37,2,74,3,brass,4), ...box(28,-37,2,74,3,brass,4)
];
const brush = [
  ...prism([[-4,-10],[4,-10],[2,47],[0,51],[-2,47]],5,wood),
  ...box(-5,-25,10,18,8,brass),...box(-6,-10,12,2,9,brass),
  ...prism([[-5,-25],[-7,-34],[0,-51],[7,-34],[5,-25]],6,ink),
  ...prism([[-5,-38],[0,-51],[5,-38],[2,-34]],7,brass)
];
const knife = [
  ...prism([[-5,7],[5,7],[7,39],[4,46],[-4,46],[-7,39]],8,wood),
  ...box(-5,6,10,6,9,brass), ...box(-2,-10,4,17,3,silver),
  ...prism([[0,-49],[12,-19],[7,-8],[-7,-8],[-12,-19]],3,silver),
  ...prism([[0,-48],[3,-10],[0,-8]],1,brass,2)
];
const corner = [...box(-29,-30,58,9,9,brass),...box(-29,-21,9,51,9,brass),
  ...prism([[-20,-21],[1,-21],[-20,0]],4,brass)];
const leaf = prism([[0,-13],[6,-2],[4,6],[0,13],[-5,4],[-6,-4]],1.5,brass);
const blade = prism([[0,-39],[25,-30],[31,-15],[7,-6],[-12,-14]],2,silver);

function solid(ctx, mesh, x,y,scale, pitch,yaw,roll) {
  const a=cos(yaw), b=sin(yaw), c=cos(pitch), d=sin(pitch), e=cos(roll), f=sin(roll);
  const faces=[];
  for (const {vertices,metal} of mesh) {
    let depth=0;
    const points=vertices.map(([u,v,w])=>{
      const px=a*u+b*w, z=a*w-b*u, py=c*v-d*z, pz=d*v+c*z;
      depth+=pz;
      const perspective=scale*230/(230-pz);
      return [(px*e-py*f)*perspective,(px*f+py*e)*perspective,pz*scale];
    });
    const [p,q,r]=points;
    const ux=q[0]-p[0], uy=q[1]-p[1], uz=q[2]-p[2];
    const vx=r[0]-p[0], vy=r[1]-p[1], vz=r[2]-p[2];
    const nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
    if (Math.abs(nz)<.01) continue;
    const light=(-.45*nx-.65*ny+.6*nz)*Math.sign(nz)/Math.hypot(nx,ny,nz);
    faces.push({points,depth:depth/points.length,metal,light});
  }
  ctx.save();
  ctx.translate(x,y);
  for(const {points,metal,light} of faces.sort((a,b)=>a.depth-b.depth)){
    const highlight=Math.max(.05,Math.min(.95,.5+.44*sin(yaw*2+pitch+light)));
    const gradient=ctx.createLinearGradient(-38*scale,-18*scale,38*scale,18*scale);
    gradient.addColorStop(0,metal[0]);
    gradient.addColorStop(highlight*.85,metal[1]);
    gradient.addColorStop(highlight,metal[light>.32?3:2]);
    gradient.addColorStop(1,metal[4]);
    ctx.beginPath();
    for(const [u,v] of points) ctx.lineTo(u,v);
    ctx.closePath();
    ctx.fillStyle=gradient;
    ctx.fill();
    ctx.lineWidth=.48;
    ctx.strokeStyle=light>.3?metal[2]:metal[0];
    ctx.stroke();
  }
  ctx.restore();
}

function iris(ctx,x,y,k,t) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(k*(.74+.24*cos(t)),k);
  ctx.rotate(.35*sin(t));
  for(const radius of [47,42,39]){
    ctx.beginPath();
    ctx.arc(0,0,radius,0,tau);
    ctx.fillStyle=radius===42?'#d59a4c':'#123432';
    ctx.fill();
    ctx.strokeStyle='#f9d994';
    ctx.stroke();
  }
  for(let j=0;j<8;j++){
    const angle=t*.45+j*PI/4;
    const open=3+5*sin(t*2);
    solid(ctx,blade,sin(angle)*open,-cos(angle)*open,.88,.22,.1,angle);
  }
  ctx.restore();
}

function palette(ctx,x,y,size,time) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(-.32+.18*sin(time));
  ctx.scale(size*(.92+.08*cos(time)),size);
  // Curved thumb rest and an open thumb hole in the wooden palette.
  ctx.beginPath();
  ctx.moveTo(-34,0);
  ctx.bezierCurveTo(-34,-40,34,-38,34,-2);
  ctx.bezierCurveTo(34,23,13,35,4,19);
  ctx.bezierCurveTo(-5,4,-24,36,-34,0);
  ctx.closePath();
  ctx.moveTo(19,11);
  ctx.arc(14,11,5,0,tau);
  const wood=ctx.createLinearGradient(-20,-24,15,22);
  wood.addColorStop(0,'#ffe3a4');
  wood.addColorStop(1,'#b77739');
  ctx.fillStyle=wood;
  ctx.fill('evenodd');
  ctx.strokeStyle='#814422';
  ctx.stroke();
  ['#af3026','#f5a521','#fff6df','#267f69','#244a89'].forEach((color,i)=>{
    const a=3.1+i*.73;
    ctx.beginPath();
    ctx.ellipse(24*cos(a),19*sin(a),5.3,4.1,a,0,tau);
    ctx.fillStyle=color;
    ctx.fill();
  });
  ctx.restore();
}

function cameraBody(ctx,t) {
  function panel(x,y,w,h,r,color) {
    ctx.fillStyle=color;
    ctx.beginPath();
    if(ctx.roundRect) ctx.roundRect(x,y,w,h,r);
    else ctx.rect(x,y,w,h);
    ctx.fill();
  }
  panel(-29,-19,12,6,2,'#c99b5a');
  panel(-12,-23,27,14,4,'#172123');
  panel(-7,-21,17,4,1,'#aab3ab');
  panel(-34,-15,68,36,5,'#a79574');
  panel(-33,-14,66,34,5,'#161e20');
  panel(-32,-12,14,31,4,'#374345');
  panel(21,-10,7,4,1,'#eee2b5');
  iris(ctx,4,4,.41,.35*sin(t));
  panel(-2,-5,6,3,1,'#fffbea');
}

// Small original landscape studies distinguish gilt canvas from a matted print.
function study(ctx,photo) {
  const colors=photo?['#171e22','#fff9ec','#b1c3c6','#647780','#263942']:['#ba7c33','#ffe2a2','#f3c27d','#c36138','#27514a'];
  if(!photo) ctx.rotate(-.09);
  else ctx.rotate(.08);
  ctx.fillStyle=colors[0];
  ctx.fillRect(-29,-21,58,42);
  ctx.fillStyle=colors[1];
  ctx.fillRect(-27,-19,54,38);
  const inset=photo?6:3;
  ctx.scale((27-inset)/24,(19-inset)/16);
  ctx.fillStyle=colors[2];
  ctx.fillRect(-24,-16,48,32);
  ctx.fillStyle='#fff3cc';
  ctx.beginPath();
  ctx.arc(photo?-11:11,-7,5,0,tau);
  ctx.fill();
  for(const i of [0,1]){
    ctx.fillStyle=colors[3+i];
    ctx.beginPath();
    ctx.moveTo(-24,16);
    ctx.lineTo(-24,i?4:0);
    ctx.quadraticCurveTo(i?12:-10,i?-5:-17,24,i?10:3);
    ctx.lineTo(24,16);
    ctx.fill();
  }
}

function loginSide(ctx,w,h,t,left,paintingOnly) {
  ctx.save();
  ctx.translate(w/2,h/2);
  ctx.scale(w/200,w/200);
  const beat=sin(t*1.6);
  if(left){
    // Sweep the brush tip between the paint wells.
    ctx.translate(-7,9*beat);
    palette(ctx,0,14,1.86,t);
    const angle=4.6+1.25*sin(t*1.12);
    const roll=-2.71-.29*sin(t*1.12);
    const size=.92;
    const tipX=41*cos(angle), tipY=12+34*sin(angle)-9*Math.abs(beat);
    solid(ctx,brush,tipX-51*size*sin(roll),tipY+51*size*cos(roll),size,.06,.25*beat,roll);
  } else {
    ctx.translate(0,-7*cos(t*1.35));
    ctx.save();
    ctx.translate(-5,-15);
    ctx.rotate(.14*sin(t*1.15));
    ctx.scale(2.12,2.12);
    study(ctx,!paintingOnly);
    ctx.restore();
    if(paintingOnly){
      solid(ctx,knife,39+19*sin(t*1.3),31+12*beat,1.12,.2,.52*cos(t),-.48+.25*beat);
    } else {
      ctx.translate(16+14*cos(t),37+6*beat);
      ctx.rotate(.09*beat);
      ctx.scale(1.48,1.48);
      cameraBody(ctx,t*2);
    }
  }
  ctx.restore();
}

function loginScene(ctx,w,h,time,paintingOnly) {
  const wash=ctx.createLinearGradient(0,0,w,h);
  wash.addColorStop(0,'#173832');
  wash.addColorStop(.45,'#345448');
  wash.addColorStop(1,'#112f2d');
  ctx.fillStyle=wash;
  ctx.fillRect(0,0,w,h);
  const t=time*.55;
  ctx.strokeStyle='#efce8159';
  ctx.beginPath();
  ctx.moveTo(0,h*.63);
  ctx.bezierCurveTo(w*.4,-h*.12,w*.5,h*1.15,w,h*.32);
  ctx.stroke();
  const scale=Math.min(h/84,w/370);
  function place(x,draw){
    ctx.save();
    ctx.translate(w*x,h*.5+2*sin(t+x*7));
    ctx.scale(scale,scale);
    draw();
    ctx.restore();
  }
  place(.14,()=>{
    palette(ctx,-5,2,.89,t);
    solid(ctx,brush,17,-2,.63,.1,.2,.42+.09*sin(t));
  });
  place(paintingOnly?.49:.39,()=>study(ctx,false));
  if(paintingOnly){
    place(.83,()=>{
      solid(ctx,brush,-9,0,.65,.1,.25,-.35+.09*cos(t));
      solid(ctx,knife,10,1,.6,.12,.2,.42);
    });
  } else {
    place(.63,()=>study(ctx,true));
    place(.86,()=>cameraBody(ctx,t));
  }
}

function lighting(ctx,w,h,t,px,power) {
  ctx.save();
  ctx.globalCompositeOperation='lighter';
  for(let i=0;i<3;i++){
    const x=w*(.27+.24*i+.13*sin(t*.85+i)+px*.15);
    const end=x+w*(.24*cos(.64*t+i)+.13);
    const radius=w*(.14+.04*i);
    ctx.save();
    ctx.transform(1,0,(end-x)/h,1,x,0);
    const g=ctx.createLinearGradient(-radius,0,radius,0);
    for(const [point,strength] of [[0,0],[.32,.05],[.51,.14],[.57,.085],[1,0]])
      g.addColorStop(point,'rgba(255,198,99,'+strength*power+')');
    ctx.fillStyle=g;
    ctx.beginPath();
    ctx.moveTo(-radius*.17,0); ctx.lineTo(radius*.17,0);
    ctx.lineTo(radius,h); ctx.lineTo(-radius,h); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export function paintStage(ctx,kind,w,h,t,input,motif='leaf') {
  const {px,py,scroll,pulse,focus}=input;
  const rail=kind.startsWith('rail');
  const card=kind==='card';
  const k=Math.min(w,h)/100;
  const time=t+scroll*.0008;
  ctx.clearRect(0,0,w,h);
  if(kind.startsWith('wing')) return loginSide(ctx,w,h,time,kind==='wing-left',motif==='painting');
  if(kind==='atelier') return loginScene(ctx,w,h,time,motif==='painting');
  const background=kind==='background';
  if(!rail && !background) lighting(ctx,w,h,time,px,(card?.67:1)+pulse*.75+focus*.45);
  if(rail) {
    for(let strand=0;strand<4;strand++){
      ctx.beginPath();
      for(let j=0;j<=60;j++){
        const u=j/60, angle=u*7+time*1.55+strand*.26;
        const z=cos(angle);
        ctx.lineTo(w*(.45+sin(angle)*(.2+.04*z)),h*u);
      }
      ctx.lineWidth=strand===0?1.35:.65;
      ctx.strokeStyle='#b6772c42';
      ctx.stroke();
    }
  }
  const count=background?Math.min(180,Math.max(36,Math.round(w*h/9500))):rail?24:card?18:65;
  for(let i=0;i<count;i++){
    const seed=i*2.39996, angle=seed+time*(.54+i%4*.17);
    const depth=1/(1.43-.51*cos(angle));
    const x=((i*.618+1)%1-.5)+.09*sin(angle+px)+px*.07;
    const y=((i*.783+1+time*(.037+.013*(i%5)))%1-.5)+.07*cos(angle)+py*.06;
    ctx.fillStyle=i%3===0?'#b67928':'#ffda89';
    ctx.globalAlpha=.35+.6*depth;
    ctx.beginPath();
    ctx.arc(w*(.5+x),h*(.5+y),depth*(.9+i%4*.45),0,tau);
    ctx.fill();
  }
  ctx.globalAlpha=1;
  if(background) return;
  if(rail){
    for(let i=0;i<5;i++){
      const angle=i*2.4+time*1.6;
      const y=((i*.2+time*.041)%1)*h;
      if(i===2 && motif==='lens') iris(ctx,w/2,y,w/110,time);
      else {
        const mesh=i!==2?leaf:motif==='studio'?brush:motif==='gilt'?frame:corner;
        solid(ctx,mesh,w*(.5+.14*sin(angle)),y,w/(i===2?96:32),.6*sin(angle),angle,.45*cos(angle));
      }
    }
  } else if(!card){
    for(let i=0;i<3;i++){
      const angle=time*.92+i*2;
      solid(ctx,frame,w*([.14,.86,.76][i]+.05*cos(angle)+px*.04),
        h*([.34,.58,.17][i]+.075*sin(angle)+py*.04),
        k*(i===2?.23:.48),.27*cos(angle),angle+px*.6,.23*sin(angle));
    }
  }
}
