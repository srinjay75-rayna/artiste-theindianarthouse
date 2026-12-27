import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import sharp from 'sharp';

const code = file => readFile(new URL('../lib/'+file,import.meta.url),'utf8');
const load = source => import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const {findArtworkCorners} = await load(await code('artwork-edges.js'));
const {paintingWindow,detectedBox} = await load(await code('painting-window.js'));

test('same-aspect wall and dark frame are excluded without modifying the original',()=>{
  const rgba=new Uint8ClampedArray(320*320*4).fill(255);
  function fill(inset, rgb) {
    for(let y=inset;y<320-inset;y++) for(let x=inset;x<320-inset;x++)
      rgba.set(rgb,4*(320*y+x));
  }
  assert.equal(detectedBox(findArtworkCorners(rgba,320,320)),null);
  fill(40,[25,25,25]);
  fill(54,[180,40,60]);
  const original=rgba.slice();
  const box=detectedBox(findArtworkCorners(rgba,320,320));
  assert.deepEqual(rgba,original);
  assert.ok(box && box.xmin>=168 && box.xmin<183 && box.xmax<=832 && box.xmax>817,JSON.stringify(box));
  assert.ok(paintingWindow({naturalWidth:320,naturalHeight:320},box,12,12).matrix);
});

test('projection maps all four corners and rejects folded geometry',()=>{
  const points=[{x:.1,y:.12},{x:.85,y:.05},{x:.95,y:.89},{x:.04,y:.97}];
  const photo={naturalWidth:1200,naturalHeight:900};
  const {matrix:m}=paintingWindow(photo,{version:2,points});
  [[0,0],[1,0],[1,1],[0,1]].forEach(([u,v],i)=>{
    const z=m[2]*u+m[5]*v+1;
    assert.ok(Math.abs((m[0]*u+m[3]*v+m[6])/z-points[i].x)<1e-8);
    assert.ok(Math.abs((m[1]*u+m[4]*v+m[7])/z-points[i].y)<1e-8);
  });
  assert.equal(paintingWindow(photo,{version:2,points:points.reverse()}).w,1);
});

test('Host saves only display metadata and automatic jobs respect manual edits',async t=>{
  const source=(await code('clean-crop-box.js')).replace(/^import .*$/gm,'').replaceAll('export async','async');
  const run=new Function('sharp','findArtworkCorners','detectedBox','fetch','process',
    source+'\nreturn detectAndSaveCleanCropBox;');
  const origin='https://fixture.invalid';
  const image_url=origin+'/storage/v1/object/public/artworks/source.jpg';
  const photo=await sharp(Buffer.from('<svg width="320" height="320"><rect width="320" height="320" fill="white"/><rect x="40" y="40" width="240" height="240" fill="red"/></svg>')).png().toBuffer();
  const download=t.mock.fn(async ()=>new Response(photo));
  const save=run(sharp,findArtworkCorners,detectedBox,download,{env:{NEXT_PUBLIC_SUPABASE_URL:origin}});
  const painting={image_url,category:'Painting'};
  const writes=[];
  const database={
    from(table){assert.equal(table,'paintings');return this;},
    select(){return this;},eq(){return this;},is(){return this;},
    maybeSingle(){return {data:painting};},
    update(values){writes.push(values);return this;},
    then(){throw Error('Update executed before conditional filters');},
    single(){return {data:{id:'p'}};}
  };
  const box=await save(database,'p',image_url);
  assert.ok(box.points.length===4);
  assert.deepEqual(writes,[{clean_crop_box:box}]);
  const manual={manual:true,version:2,xmin:0,ymin:0,xmax:1000,ymax:1000};
  await save(database,'p',image_url,{manual});
  painting.clean_crop_box=manual;
  assert.equal(await save(database,'p',image_url),manual);
  await assert.rejects(save(database,'p',image_url+'-stale'),/Artwork changed/);
  painting.category='Photography';
  assert.equal(await save(database,'p',image_url,{manual}),null);
  assert.equal(writes.length,2);
  assert.equal(download.mock.callCount(),1);
});

test('a lit wall and striped wooden surround are separated from the image',()=>{
  const w=320,h=400, rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const light=120+Math.floor(110*x/w);
    const grain=40+Math.floor(45*Math.sin((x+y)/28));
    let rgb=[light,light,light];
    if(x>=30 && x<290 && y>=92 && y<308) rgb=[grain+40,grain,20];
    if(x>=55 && x<265 && y>=117 && y<283) rgb=[17,118,192];
    rgba.set([...rgb,255],4*(w*y+x));
  }
  const box=detectedBox(findArtworkCorners(rgba,w,h));
  assert.ok(box && Math.abs(box.xmin-172)<14 && Math.abs(box.ymin-293)<14,JSON.stringify(box));
  const area=paintingWindow({naturalWidth:w,naturalHeight:h},box,8,10);
  assert.ok(area.matrix && area.ratio>1.2);
});
test('a single horizon does not create a new painting window',()=>{
  const rgba=new Uint8ClampedArray(320*320*4);
  rgba.fill(255,320*160*4);
  assert.equal(detectedBox(findArtworkCorners(rgba,320,320)),null);
});
