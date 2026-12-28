import test from 'node:test';
import assert from 'node:assert/strict';
import {fitLight} from '../lib/painting-light.mjs';

function fit(pixel) {
  const data=new Uint8ClampedArray(128*128*4);
  for(let i=0;i<128*128;i++){
    const value=pixel(i%128/128,Math.floor(i/128)/128);
    data.set([value,value,value,255],4*i);
  }
  return fitLight(data,128,128);
}
test('recovers directional light across neutral paper',()=>{
  const model=fit((x,y)=>172+50*x+12*y);
  assert.ok(Math.abs(model.dx-50)<2 && Math.abs(model.dy-12)<2);
});
test('leaves uniform and divided tones alone',()=>{
  assert.equal(fit(()=>225),null);
  assert.equal(fit(x=>x<.5?165:230),null);
  assert.equal(fit(x=>30+x*60),null);
});
