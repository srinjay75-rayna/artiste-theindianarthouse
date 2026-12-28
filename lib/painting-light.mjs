// Fit a robust illumination plane to repeated neutral highlights on the crop.
// Theil?Sen slopes tolerate outliers from ink, impasto and isolated reflections.
const median = values => values.sort((a,b)=>a-b)[Math.floor(values.length/2)];

export function fitLight(data,w,h) {
  const cells = Array.from({length:64},()=>[]);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=4*(y*w+x);
    const r=data[i], g=data[i+1], b=data[i+2];
    const high=Math.max(r,g,b);
    if(data[i+3]<250 || high<125 || high>252 || high-Math.min(r,g,b)>16) continue;
    cells[Math.floor(y*8/h)*8+Math.floor(x*8/w)].push((r+g+b)/3);
  }
  const samples=[];
  cells.forEach((cell,i)=>{
    if(cell.length<Math.max(20,w*h/640)) return;
    const value=cell.sort((a,b)=>a-b)[Math.floor(cell.length*.93)];
    samples.push({x:(i%8+.5)/8,y:(Math.floor(i/8)+.5)/8,value});
  });
  if(samples.length<28) return null;
  function slope(axis,other) {
    const slopes=[];
    for(const a of samples) for(const b of samples){
      const distance=b[axis]-a[axis];
      if(a[other]===b[other] && distance>=.375) slopes.push((b.value-a.value)/distance);
    }
    return slopes.length>=12 ? median(slopes) : NaN;
  }
  const dx=slope('x','y'), dy=slope('y','x');
  const range=Math.abs(dx)+Math.abs(dy);
  if(!Number.isFinite(range) || range<18 || range>115) return null;
  const offsets=samples.map(p=>p.value-dx*p.x-dy*p.y);
  const base=median(offsets);
  const peak=base+Math.max(dx,0)+Math.max(dy,0);
  if(peak<205 || peak>270 || offsets.filter(v=>Math.abs(v-base)<9).length<samples.length*.8) return null;
  return {base,dx,dy,peak};
}

export async function balanceLight(source) {
  const {width,height}=source;
  const out=document.createElement('canvas');
  const scale=Math.min(1,512/Math.max(width,height));
  out.width=Math.max(1,Math.round(width*scale));
  out.height=Math.max(1,Math.round(height*scale));
  const ctx=out.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(source,0,0,out.width,out.height);
  const model=fitLight(ctx.getImageData(0,0,out.width,out.height).data,out.width,out.height);
  if(!model) return source;
  const {base,dx,dy,peak}=model;
  out.width=width;
  out.height=height;
  ctx.drawImage(source,0,0);
  let last=performance.now();
  for(let top=0;top<height;top+=128){
    const tile=ctx.getImageData(0,top,width,Math.min(128,height-top));
    const pixels=tile.data;
    for(let i=0;i<pixels.length;i+=4){
      const x=(i/4%width+.5)/width, y=(top+Math.floor(i/4/width)+.5)/height;
      const high=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
      // Equal RGB gain preserves hue. Limit lift and prevent clipped highlights.
      const gain=Math.min(1.32,peak/(base+dx*x+dy*y),255/Math.max(1,high));
      pixels[i]*=gain;
      pixels[i+1]*=gain;
      pixels[i+2]*=gain;
    }
    ctx.putImageData(tile,0,top);
    if(performance.now()-last>20){
      await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
  }
  return out;
}
