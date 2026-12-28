import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { BLANK_CERTIFICATE_PNG } from '../lib/painting-coa-assets.js';

const source = file => readFile(new URL('../lib/'+file+'.js', import.meta.url), 'utf8');
const moduleUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const local = name => new URL('../lib/'+name+'.js', import.meta.url).href;
const resolvePdf = code => code.replace("'pdf-lib'", JSON.stringify(import.meta.resolve('pdf-lib')))
  .replace("'@pdf-lib/fontkit'", JSON.stringify(import.meta.resolve('@pdf-lib/fontkit')));
const painting = moduleUrl(resolvePdf(await source('painting-coa'))
  .replace('@/lib/png-pixels',local('png-pixels')).replace('@/lib/painting-coa-assets',local('painting-coa-assets')));
const { buildPaintingCoaPdf, paintingCoaFields, paintingSizeInInches, paintingSurface, resolvePaintingCoaArtwork } = await import(painting);
const {generateAndStorePaintingCoa} = await import(moduleUrl(resolvePdf(await source('coaGenerator'))
  .replace(/^import .*photography-master-gradation.*$/m,'').replace('@/lib/painting-coa',painting)));
const {notifyArtOAddaMentor, sendArtOAddaMentorOrderEmail, sendPendingMentorCertificate, outbox} = await import(moduleUrl((await source('art-o-adda-mentor-notifications'))
  .replace(/^import .*$/gm,'') + `
export const outbox = [];
function createMailTransport() {}
function sendMailReliably(_, mail) { outbox.push(mail); }
function sendOrderEmailOnce(_, key, send) { return send(); }
function buildDispatchReadyUrl(orderId, shipmentId) { return 'https://example.invalid/dispatch/ready?orderId='+orderId+'&shipmentId='+shipmentId; }
const paintingSurface = ${paintingSurface.toString()};
const paintingSizeInInches = ${paintingSizeInInches.toString()};
const clean = value => String(value || '').trim();
`));

test('collective sale stores the signed A5 PDF and attaches identical bytes to the mentor summary', async () => {
  const signature = await sharp(Buffer.from('<svg width="120" height="44"><path stroke="black" stroke-width="2" d="M5 24 L60 5 L30 40 L110 15"/></svg>')).png().toBuffer();
  const artist = {artist_name:'Test Artist', organization_name:'Art O Adda', signature_storage_path:'signatures/test.png'};
  const tables = {artists:artist, paintings:{medium:'Oil on canvas',artwork_width_in:24,artwork_height_in:16},
    photography_global_settings:{art_o_adda_mentor_contact:{email:'mentor@example.invalid'}}};
  const saved = new Map();
  const db = {
    from(table) {
      return {
        select(){return this}, eq(){return this}, maybeSingle(){return {data:tables[table]}},
        like(){return {data:[]}}, upsert(row){this.row=row;return this}, single(){return {data:this.row}},
        update(){return this}
      };
    },
    storage:{from(bucket){
      assert.equal(bucket,'coa-assets');
      return {
        download(path){
          const bytes = path==='templates/art_o_adda_painting_coa_shell.png' ? Buffer.from(BLANK_CERTIFICATE_PNG,'base64')
            : path==='signatures/test.png' ? signature : null;
          return {data:bytes && new Blob([bytes])};
        },
        upload(path,bytes){saved.set(path,bytes);return {}}
      };
    }}
  };
  const order={id:'order',paid_at:'2026-01-02T11:00:00Z',customer_name:'Test Collector',total_amount:10000,
    shipments:[{id:'shipment',courier_id:1,items:[{id:'work'}],pickup_location:'Studio A'}]};
  const item={...artist,id:'work',artist_id:'artist',title:'Test work',price:10000,organization_fee:1500,pickup_origin:'art_o_adda_studio'};
  const result=await generateAndStorePaintingCoa(db,order,item);
  const bytes=saved.get('issued-coas/COA-ART-PTG-2026-001.pdf');
  const pdf=await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(),1);
  assert.ok(Math.abs(pdf.getPage(0).getWidth()-148*72/25.4)<0.01);
  await notifyArtOAddaMentor(db,order,[item],[{status:'fulfilled',value:result}]);
  assert.equal(outbox.length,1);
  const [mail]=outbox;
  assert.equal(mail.to,'mentor@example.invalid');
  assert.deepEqual(mail.attachments[0].content,bytes);
  assert.match(mail.text,/Mentor share \(15%\).*1,500/);
  assert.match(mail.html,/PICKUP SUMMARY.*Studio A/);
  assert.match(mail.html,/Confirm Packed &amp; Schedule Courier Pickup/);
  assert.equal(result.artwork.medium,'Oil on canvas');
  assert.equal(result.artwork.surface,'Canvas');
  assert.equal(result.artwork.dimensions,'24 × 16 in');
  assert.match(mail.text,/Medium \/ dimensions: Oil on canvas · 24 × 16 inches/);
  assert.match(mail.html,/Surface: Canvas/);
  assert.match(mail.html,/COA serial: ART-PTG-2026-001/);
  assert.match(mail.html,/single-sided A5 portrait/);
  artist.signature_storage_path='';
  await assert.rejects(generateAndStorePaintingCoa(db,order,item),/Missing artist signature/);
});

test('approved bundled shell keeps signed certificate generation working during a template outage', async () => {
  const signature=await sharp(Buffer.from('<svg width="80" height="30"><path stroke="black" d="M2 20 L70 4"/></svg>')).png().toBuffer();
  const bytes=await buildPaintingCoaPdf({storage:{from(){return {download(){throw new Error('Template unavailable');}}}}}, {
    artist_signature_bytes:signature,require_artist_signature:true,organization_name:'Art O Adda',
    serial_no:'ART-PTG-2026-123',artist_name:'Artist',collector_name:'Collector',artwork_title:'Work',
    item:{medium:'Oil on canvas',dimensions:'8 × 12 in'},
  });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
});

test('purchased painting details stay authoritative after listing or artist-profile edits', async () => {
  const purchased = {id:'bought',artist_id:'artist',artist_name:'Original Artist',title:'Blue [Study]',
    organization_name:'Art O Adda',medium:'Watercolour on handmade paper',dimensions:'18.125 × 24.375 in',
    delivery_format:'Unframed Fine-Art Paper / Print (Flat or Tube)'};
  const edited = {id:'bought',title:'New Title',medium:'Acrylic on canvas',artwork_width_in:90,artwork_height_in:100,
    delivery_format:'Stretched Canvas (Gallery-Wrapped, Unframed)'};
  const artwork=resolvePaintingCoaArtwork(purchased,edited,{id:'artist',artist_name:'New Profile Name'});
  assert.equal(artwork.artist_name,'Original Artist');
  assert.equal(artwork.title,'Blue [Study]');
  assert.equal(artwork.size,'18.125 × 24.375');
  assert.equal(artwork.medium,'Watercolour on handmade paper');
  assert.equal(artwork.surface,'Handmade paper');
  const fields=paintingCoaFields({item:artwork});
  assert.equal(fields.title,'BLUE [STUDY]');
  assert.equal(fields.artist,'By Original Artist · Represented by ARTISTE ™');
  assert.equal(fields.medium,'Medium: Watercolour on handmade paper');
  assert.equal(fields.surface,'Surface: Handmade paper');
  assert.match(fields.edition,/18\.125 × 24\.375 INCHES/);
  const fallback=resolvePaintingCoaArtwork({id:'bought',artist_name:'Artist',title:'Work'},edited);
  assert.equal(fallback.size,'90 × 100');
  assert.throws(()=>resolvePaintingCoaArtwork(purchased,{id:'different'}),/does not match/);
  assert.throws(()=>resolvePaintingCoaArtwork(purchased,edited,{id:'wrong-artist'}),/signature owner/);
  assert.throws(()=>resolvePaintingCoaArtwork({id:'incomplete',title:'Work',artist_name:'Artist'}),/artwork dimensions, medium, surface/);
  assert.throws(()=>resolvePaintingCoaArtwork({id:'incomplete',title:'Work',artist_name:'Artist',medium:'Acrylic',dimensions:'8 × 10 in'}),/surface/);
});

test('filled painting certificate keeps the approved fonts, archive colour and field spacing', async () => {
  const db = {storage:{from(){return {download(){return {data:new Blob([Buffer.from(BLANK_CERTIFICATE_PNG,'base64')])}}}}}};
  const bytes = await buildPaintingCoaPdf(db, {organization_name:'Art O Adda',serial_no:'ART-PTG-2026-001',
    issued_at:'2026-12-01',collector_name:'Collector Full Name',artist_name:'SB',artwork_title:'Painting Title',
    item:{medium:'Acrylic on Stretched Canvas',artwork_width_in:18,artwork_height_in:24}});
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPage(0);
  const stream = page.node.Contents().asArray().map(ref => Buffer.from(decodePDFRawStream(pdf.context.lookup(ref)).decode()).toString()).join('');
  const blocks = [...stream.matchAll(/BT\n([\s\S]*?)ET/g)].map(match => match[1]);
  assert.equal(blocks.length,9, 'each sample field is drawn once, without extra letter spacing');
  const fontName = block => {
    const key = block.match(/\/(\S+) [\d.]+ Tf/)[1];
    return page.node.Resources().lookup(PDFName.of('Font')).lookup(PDFName.of(key)).get(PDFName.of('BaseFont')).toString();
  };
  assert.match(fontName(blocks[0]),/Montserrat-Regular/);
  assert.match(blocks[0],/0\.35294117647058826 0\.34509803921568627 0\.3215686274509804 rg/);
  assert.match(fontName(blocks[3]),/Cormorant.*Italic/);
  assert.match(fontName(blocks.at(-1)),/Montserrat-SemiBold/);
  const fields = paintingCoaFields({item:{medium:'Watercolour on handmade paper',size:'18 × 24 in'}});
  assert.equal(fields.surface,'Surface: Handmade paper');
  assert.match(fields.edition,/18 × 24 INCHES/);
  assert.equal(paintingSurface({medium:'Acrylic',delivery_format:'Canvas Board'}),'Canvas board');
  assert.equal(paintingSurface({surface:'Cotton rag, 300 gsm',medium:'Acrylic on canvas'}),'Cotton rag, 300 gsm');
  assert.equal(paintingSurface({medium:'Acrylic'}),'Not recorded by artist');
});

test('mixed pickup order gives each artist only their own certificate and personal pickup action', async () => {
  outbox.length = 0;
  const items = [
    {id:'studio-work',artist_id:'one',title:'Studio Work',artist_name:'One',organization_name:'Art O Adda',pickup_origin:'art_o_adda_studio'},
    {id:'personal-one',artist_id:'one',title:'Personal One',artist_name:'One',organization_name:'Art O Adda',pickup_origin:'artist_address'},
    {id:'personal-two',artist_id:'two',title:'Personal Two',artist_name:'Two',organization_name:'Art O Adda',pickup_origin:'artist_address'},
  ];
  const order = {id:'mixed',paid_at:'2026-12-01T10:00:00Z',shipments:items.map(item => ({
    id:`shipment-${item.id}`,courier_id:1,items:[item],pickup_location:item.id,pickup_address:'Saved pickup address',courier_name:'Selected Courier',
  }))};
  const db = {from(table){return {select(){return this},eq(_,value){this.value=value;return this},maybeSingle(){
    return {data:table==='artists' ? {email:`${this.value}@example.invalid`} : {art_o_adda_mentor_contact:{email:'mentor@example.invalid'}}};
  }}}};
  const certificates = items.map(item => ({status:'fulfilled',value:{bytes:Buffer.from(`PDF-${item.id}`),certificate:{serial_no:item.id}}}));
  assert.equal((await notifyArtOAddaMentor(db,order,items,certificates)).sent,true);
  assert.equal(outbox.length,3);
  const mentor=outbox.find(mail=>mail.to==='mentor@example.invalid');
  assert.equal(mentor.attachments.length,3);
  assert.match(mentor.html,/shipmentId=shipment-studio-work/);
  assert.doesNotMatch(mentor.html,/shipmentId=shipment-personal/);
  for (const id of ['one','two']) {
    const mail=outbox.find(mail=>mail.to===`${id}@example.invalid`);
    assert.equal(mail.attachments.length,1);
    assert.deepEqual(mail.attachments[0].content,Buffer.from(`PDF-personal-${id}`));
    assert.match(mail.html,new RegExp(`shipmentId=shipment-personal-${id}`));
    assert.doesNotMatch(mail.html,/shipmentId=shipment-studio/);
    assert.match(mail.text,/Your personal address was selected/);
    assert.match(mail.text,/Saved pickup address/);
  }
});

test('personal pickup still reaches the artist when mentor contact is missing, and tests contain no live actions', async () => {
  outbox.length=0;
  const db={from(table){return {select(){return this},eq(){return this},maybeSingle(){return {data:table==='artists'?{email:'artist@example.invalid'}:{}}}}}};
  const item={id:'work',artist_id:'artist',artist_name:'Artist',organization_name:'Art O Adda'};
  const order={id:'paid',paid_at:'2026-12-01',shipments:[{id:'shipment',courier_id:1,items:[item]}]};
  const result=await notifyArtOAddaMentor(db,order,[item],[{status:'fulfilled',value:{bytes:Buffer.from('PDF')}}]);
  assert.equal(result.sent,false);
  assert.equal(outbox.length,1);
  assert.equal(outbox[0].to,'artist@example.invalid');
  assert.match(outbox[0].html,/Confirm Packed &amp; Schedule Courier Pickup/);
  outbox.length=0;
  await sendArtOAddaMentorOrderEmail(db,{...order,id:'TEST-ONLY-sample'},[item],[],{artistId:'artist'});
  assert.equal(outbox.length,1);
  assert.doesNotMatch(outbox[0].html,/href=.*dispatch\/ready/);
});

test('signed collective pickup actions pass the shipment gate and labels reach the selected pickup owner', async () => {
  const route = await readFile(new URL('../app/api/shipping/schedule-pickup/route.js',import.meta.url),'utf8');
  const endpoint = await import(moduleUrl(route.replace(/^import[\s\S]*?;\r?\n/gm,'') + `
    export let currentItems = [];
    export const mails = [];
    export function setItems(items) { currentItems = items; }
    const NextResponse = {json(body, options={}) {return {body,status:options.status || 200};}};
    function requireServiceRole() {return {
      from(table) {return {select(){return this},eq(){return this},
        maybeSingle(){return {data:table==='orders' ? {id:'order',status:'Paid',paid_at:'2026-12-01'}
          : {id:'shipment',artist_id:'artist',items:currentItems,courier_id:-102}};}}
      }
    };}
    function verifyReadyPickupToken(_, __, ___, token) {return token==='valid';}
    async function isAdminRequest() {return false;}
    async function getUserFromRequest() {return null;}
    function isValidShiprocketId() {return false;}
    const nodemailer = {createTransport(){return {sendMail(mail){mails.push(mail);}}}};
    export {notifyPacker};
  `));
  for (const origin of ['art_o_adda_studio','artist_address']) {
    endpoint.setItems([{id:'work',organization_name:'Art O Adda',pickup_origin:origin}]);
    const result=await endpoint.POST({json:async()=>({orderId:'order',shipmentId:'shipment',token:'valid'})});
    assert.equal(result.status,409, 'valid signed collective request reaches the local-courier guard');
    assert.match(result.body.error,/local collection/);
  }
  endpoint.setItems([{id:'work',organization_name:'Independent',packing_mode:'self'}]);
  assert.equal((await endpoint.POST({json:async()=>({orderId:'order',shipmentId:'shipment',token:'valid'})})).status,403);
  const db={from(table){return {select(){return this},eq(){return this},update(){return this},maybeSingle(){
    return {data:table==='artists' ? {email:'artist@example.invalid',artist_name:'Artist'} : {art_o_adda_mentor_contact:{email:'mentor@example.invalid'}}};
  }}}};
  const previous=Object.fromEntries(['SMTP_HOST','SMTP_USER','SMTP_PASS'].map(key=>[key,process.env[key]]));
  Object.assign(process.env,{SMTP_HOST:'smtp.example.invalid',SMTP_USER:'host@example.invalid',SMTP_PASS:'test'});
  try {
    for (const origin of ['art_o_adda_studio','artist_address']) {
      await endpoint.notifyPacker(db,{id:'order'}, {id:'shipment',artist_id:'artist',items:[{organization_name:'Art O Adda',pickup_origin:origin,packing_mode:'partner'}]},{});
    }
    assert.deepEqual(endpoint.mails.map(mail=>mail.to),['mentor@example.invalid','artist@example.invalid']);
  } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});

test('artist sale notice explains the selected pickup responsibility in both mail formats', async () => {
  const {buildArtistSaleContent} = await import(moduleUrl((await source('artist-order-notifications'))
    .replace(/^import .*$/gm,'')+'\nexport {buildArtistSaleContent};'));
  const content=buildArtistSaleContent({id:'order'},[
    {id:'work',artist_id:'artist',title:'Work',organization_name:'Art O Adda',pickup_origin:'art_o_adda_studio'},
  ],[{id:'artist',artist_name:'Artist'}]);
  assert.match(content.text,/Sri Pranab Roy \/ Art O Adda handles certificate printing/);
  assert.match(content.html,/Sri Pranab Roy \/ Art O Adda handles certificate printing/);
});

test('pickup action waits for every certificate in its parcel and recovery sends only owed certificate mail', async () => {
  outbox.length=0;
  const items=['first','second'].map(id=>({id,artist_id:'artist',artist_name:'Artist',title:id,organization_name:'Art O Adda',pickup_origin:'artist_personal'}));
  const order={id:'certificate-retry',paid_at:'2026-12-01',shipments:[{id:'parcel',courier_id:1,items}]};
  const db={from(table){return {select(){return this},eq(key,value){if(key==='recipient_key')this.recipientKey=value;return this},maybeSingle(){
    return {data:table==='order_email_log' ? (this.recipientKey==='artist:artist'?{id:'pending',sent_at:null}:null)
      : table==='artists'?{email:'artist@example.invalid'}:{art_o_adda_mentor_contact:{email:'mentor@example.invalid'}}};
  }}}};
  const ready=items.map(item=>({status:'fulfilled',value:{bytes:Buffer.from(`PDF-${item.id}`),certificate:{serial_no:item.id}}}));
  await notifyArtOAddaMentor(db,order,items,[ready[0],{status:'rejected',reason:new Error('Signature unavailable')}]);
  assert.equal(outbox.length,2);
  assert.ok(outbox.every(mail=>!mail.html.includes('href="https://example.invalid/dispatch/ready')));
  outbox.length=0;
  await sendPendingMentorCertificate(db,order,items,ready);
  assert.equal(outbox.length,1);
  assert.equal(outbox[0].to,'artist@example.invalid');
  assert.equal(outbox[0].attachments.length,2);
  assert.match(outbox[0].html,/shipmentId=parcel/);
});
