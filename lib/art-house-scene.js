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

// Layered cones with a moving focal point. These are painted behind artwork.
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
  const atelier=kind==='atelier'||kind==='camera';
  const card=kind==='card';
  const k=Math.min(w,h)/100;
  const time=t+scroll*.0008;
  ctx.clearRect(0,0,w,h);
  if(kind.startsWith('wing')){
    const left=kind==='wing-left';
    const a=time*1.22+(left?0:PI), scale=Math.min(w/150,h/230);
    const x=w*(.5+.065*sin(a)+.06*px);
    const y=h*(.5+.045*cos(a)+.025*py);
    ctx.save();
    ctx.translate(x,y);
    for(let i=0;i<3;i++){
      ctx.beginPath();
      ctx.ellipse(0,0,w*(.34+.075*sin(a+i)),h*.37,.12*cos(a+i),0,tau);
      ctx.strokeStyle='rgba(158,101,33,'+(.26+focus*.23)+')';
      ctx.stroke();
    }
    ctx.restore();
    const glow=ctx.createRadialGradient(x,y,0,x,y,w*.49);
    glow.addColorStop(0,'rgba(255,241,181,'+(.52+pulse*.27)+')');
    glow.addColorStop(1,'rgba(255,220,134,0)');
    ctx.fillStyle=glow;
    ctx.fillRect(0,0,w,h);
    solid(ctx,frame,x,y,scale*1.24,.32*sin(a),a*.64+px,.21*cos(a));
    solid(ctx,left?brush:knife,x,y,scale*1.58,.22*sin(a),.8*sin(a+px),.4*cos(a)+(left?.42:-.42));
    for(let i=0;i<9;i++){
      const theta=a+i*tau/9;
      solid(ctx,leaf,x+w*.36*cos(theta),y+h*.34*sin(theta),scale*.32,.3,theta,theta);
    }
    return;
  }
  if(atelier){
    const floor=ctx.createRadialGradient(w*.5,h*.45,0,w*.5,h*.5,w*.57);
    floor.addColorStop(0,focus?'#496954':'#345349');
    floor.addColorStop(1,'#102c2c');
    ctx.fillStyle=floor;
    ctx.fillRect(0,0,w,h);
  }
  const background=kind==='background';
  if(!rail && !background) lighting(ctx,w,h,time,px,(atelier?1.3:card?.67:1)+pulse*.75+focus*.45);
  if(atelier || rail) {
    for(let strand=0;strand<4;strand++){
      ctx.beginPath();
      for(let j=0;j<=60;j++){
        const u=j/60, angle=u*7+time*1.55+strand*.26;
        const z=cos(angle);
        const offset=sin(angle)*(.2+.04*z+focus*.05)+.04*strand;
        if(rail) ctx.lineTo(w*(.45+offset),h*u);
        else ctx.lineTo(w*u,h*(.45+offset));
      }
      ctx.lineWidth=strand===0?1.35:.65;
      ctx.strokeStyle=rail?'#b6772c42':'#fed68b80';
      ctx.stroke();
    }
  }
  const count=background?Math.min(180,Math.max(36,Math.round(w*h/9500))):rail?24:card?18:65;
  for(let i=0;i<count;i++){
    const seed=i*2.39996, angle=seed+time*(.54+i%4*.17);
    const depth=1/(1.43-.51*cos(angle));
    const pull=atelier?Math.min(.86,pulse*.56):0;
    const x=((i*.618+1)%1-.5)*(1-pull)+.09*sin(angle+px)+px*.07;
    const y=((i*.783+1+time*(.037+.013*(i%5)))%1-.5)*(1-pull)+.07*cos(angle)+py*.06;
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
  } else if(atelier){
    const instruments=[corner,brush,null,knife,corner];
    instruments.forEach((mesh,i)=>{
      const angle=time*1.65+i*1.76;
      const x=w*(.11+i*.195+.022*sin(angle)+.025*px+(2-i)*pulse*.025);
      const y=h*(.5+.095*cos(angle)+py*.05);
      const size=k*(.7+.08*sin(angle)+pulse*.035);
      if(!mesh) palette(ctx,x,y,size*1.28,time+pulse*.35);
      else solid(ctx,mesh,x,y,size,.33*sin(angle),angle*.8+px,.45*sin(angle*.73)+(i===4?PI:.3));
    });
  } else if(!card){
    for(let i=0;i<3;i++){
      const angle=time*.92+i*2;
      solid(ctx,frame,w*([.14,.86,.76][i]+.05*cos(angle)+px*.04),
        h*([.34,.58,.17][i]+.075*sin(angle)+py*.04),
        k*(i===2?.23:.48),.27*cos(angle),angle+px*.6,.23*sin(angle));
    }
  }
}
