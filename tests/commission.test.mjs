import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source = file => readFile(new URL('../lib/'+file,import.meta.url),'utf8');
const load = text => import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
const {splitSale,settleSale} = await load(await source('commission.js'));
const {postPaidOrderAccounting} = await load(await source('accounting.js'));
const processor=await source('order-processing.js');
const {saveArtistLedger}=await load(processor.match(/^const money = .*$/m)[0]+'\n'+processor.match(/export async function saveArtistLedger[\s\S]*?\n}/)[0]);
const painting={artist_id:'p',creator_role:'Painter',price:10500,self_packing_cost:500};
const founder={...painting,is_founding_artist:true};
const collective={...founder,artist_id:'a',organization_name:'Art O Adda'};
const photo={...collective,artist_id:'f',creator_role:'Photographer',print_lab_managed:true,
  price:10000,self_packing_cost:0,photography_lab_cost:2000,photography_artist_fee:1000,
  photography_host_profit:6500,photography_pricing_mode:'artiste_v26_size_rate_card'};

for(const [label,item,artist,platform,mentor] of [
  ['founder',founder,8500,2000,0],['standard',painting,8000,2500,0],
  ['collective',collective,7500,1500,1500],['photography',photo,7125,2375,0]
]) test(label+' preview matches the sale after packing',()=>{
  const settled=settleSale({...item,commission_rate:0,artist_payout:1,platform_fee:0});
  const preview=splitSale(item,item.price-500,item.self_packing_cost);
  for(const [field,expected] of Object.entries({artist_payout:artist,platform_fee:platform,organization_fee:mentor})){
    assert.equal(preview[field],expected);
    assert.equal(settled[field],expected);
  }
  assert.deepEqual(settleSale(settled),settled);
});

test('paise reconcile across all tiers and packing stays whole',()=>{
  for(const creator of [founder,painting,collective,photo]) for(let n=0;n<1000;n++){
    const split=splitSale(creator,n/100,2.33);
    assert.equal(Math.round(100*(split.artist_payout+split.platform_fee+split.organization_fee)),n+(creator===photo?0:233));
  }
});

test('mixed creator ledger and accounting include the mentor, packing and lab exactly once',async()=>{
  const items=[collective,photo,painting].map(settleSale);
  let rows,voucher;
  const db={
    from(){return this;},select(){return this;},
    in(_,codes){return {data:codes.map(id=>({id,ledger_code:id}))};},
    upsert(values,options){assert.equal(options.ignoreDuplicates,true);rows=values;return {};},
    rpc(_,args){voucher=args.p_lines;return {data:'saved'};}
  };
  const order={id:'order',shipping_amount:150,courier_cost:150};
  await saveArtistLedger(db,order,items);
  assert.deepEqual(rows.map(r=>[r.artist_id,r.artist_payout,r.organization_fee,r.platform_fee,r.gross_amount]),
    [['a',7500,1500,1500,10500],['f',7125,0,2375,10000],['p',8000,0,2500,10500]]);
  await postPaidOrderAccounting(db,order,items);
  const line=code=>voucher.find(l=>l.ledger_id===code);
  assert.equal(line('2030').credit,2500);
  assert.equal(line('2040').credit,1500);
  assert.equal(line('4000').credit,4375);
  assert.equal(line('2000').credit,22625);
  const costly=settleSale({...photo,photography_packing_cost:500,photography_lab_cost:3000});
  await postPaidOrderAccounting(db,order,[costly]);
  assert.equal(line('4000').debit,625);
  assert.equal(line('2000').credit,7125);
});
