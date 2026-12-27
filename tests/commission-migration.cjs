// Run with @electric-sql/pglite available. Only an in-memory database is used.
const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const migration=require('node:fs').readFileSync('schema-v61-commission-cohorts.sql','utf8');
async function verify() {
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table artists(id uuid primary key, creator_role text, organization_name text,
        created_at timestamptz, is_founding_artist boolean, approved boolean, is_approved boolean,
        is_suspended boolean, updated_at timestamptz, commission_rate numeric, organization_commission_rate numeric);
      create table artist_applications(id uuid primary key, artist_id uuid, application_status text,
        approval_tier text, commission_rate numeric, approved_at timestamptz, updated_at timestamptz);
      insert into artists
      select md5(i::text)::uuid, case when i=1 then 'Photographer' else 'Painter' end,
        case when i=3 then 'Art O Adda' else '' end, now()+i*interval '1 minute',
        i<6,i<6,true,false from generate_series(1,13)i;
      insert into artist_applications select id,id,case when approved then 'approved' else 'pending' end from artists;
    `);
    await db.exec(migration);
    const count=async()=> (await db.query('select count(*)::int as n from independent_painter_founders')).rows[0].n;
    assert.equal(await count(),3);
    await db.exec("update artist_applications set application_status='pending' where id in (md5('1')::uuid,md5('3')::uuid,md5('2')::uuid)");
    for(const i of [1,3,2]) await db.query('select artiste_approve_founding_application(md5($1::text)::uuid)',[String(i)]);
    assert.equal(await count(),3);
    for(let i=6;i<=13;i++) await db.query('select artiste_approve_founding_application(md5($1::text)::uuid)',[String(i)]);
    await db.exec(migration);
    const {rows}=await db.query('select is_founding_artist as founder,commission_rate::float as rate, organization_commission_rate::float as mentor from artists order by created_at');
    assert.equal(rows.filter(r=>r.founder).length,10);
    assert.deepEqual(rows[0],{founder:false,rate:.25,mentor:0});
    assert.deepEqual(rows[2],{founder:false,rate:.30,mentor:.15});
    assert.deepEqual(rows[11],{founder:true,rate:.2,mentor:0});
    assert.deepEqual(rows[12],{founder:false,rate:.25,mentor:0});
    await assert.rejects(db.query("select artiste_approve_founding_application(md5('13')::uuid)"),/reviewed/);
    console.log('Commission migration passed');
  } finally {await db.close();}
}
verify().catch(error=>{console.error(error.message,error.where);process.exitCode=1;});
