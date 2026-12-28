import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { BLANK_CERTIFICATE_PNG } from '../lib/painting-coa-assets.js';

const source = file => readFile(new URL('../lib/'+file+'.js', import.meta.url), 'utf8');
const moduleUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const local = name => new URL('../lib/'+name+'.js', import.meta.url).href;
const resolvePdf = code => code.replace("'pdf-lib'", JSON.stringify(import.meta.resolve('pdf-lib')))
  .replace("'@pdf-lib/fontkit'", JSON.stringify(import.meta.resolve('@pdf-lib/fontkit')));
const painting = moduleUrl(resolvePdf(await source('painting-coa'))
  .replace('@/lib/png-pixels',local('png-pixels')).replace('@/lib/painting-coa-assets',local('painting-coa-assets')));
const {generateAndStorePaintingCoa} = await import(moduleUrl(resolvePdf(await source('coaGenerator'))
  .replace(/^import .*photography-master-gradation.*$/m,'').replace('@/lib/painting-coa',painting)));
const {notifyArtOAddaMentor, outbox} = await import(moduleUrl((await source('art-o-adda-mentor-notifications'))
  .replace(/^import .*$/gm,'') + `
export const outbox = [];
function createMailTransport() {}
function sendMailReliably(_, mail) { outbox.push(mail); }
function sendOrderEmailOnce(_, key, send) { return send(); }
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
    shipments:[{items:[{id:'work'}],pickup_location:'Studio A'}]};
  const item={...artist,id:'work',artist_id:'artist',title:'Test work',price:10000,organization_fee:1500};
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
  artist.signature_storage_path='';
  await assert.rejects(generateAndStorePaintingCoa(db,order,item),/Missing artist signature/);
});
