begin;

alter table public.artists alter column user_id drop not null;
create table if not exists public.art_o_adda_pending_claims (
  artist_id uuid primary key references public.artists(id) on delete cascade,
  claim_email text not null
);
alter table public.art_o_adda_pending_claims enable row level security;
revoke all on public.art_o_adda_pending_claims from public, anon, authenticated;
grant select,insert,delete on public.art_o_adda_pending_claims to service_role;

alter table public.email_otps drop constraint if exists email_otps_purpose_check;
alter table public.email_otps add constraint email_otps_purpose_check check (purpose in ('login','signup','mentor_upload'));
create unique index if not exists art_o_adda_claim_email_unique on public.art_o_adda_pending_claims (lower(claim_email));

create or replace function public.add_mentor_painting(p_name text, p_email text, p_work jsonb)
returns uuid language plpgsql set search_path = public as $$
declare
  member public.artists%rowtype;
  matches uuid[];
  work public.paintings%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('Art O Adda/' || p_name, 0));
  if nullif(p_email,'') is null then raise exception 'Artist email is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('Art O Adda/email/' || lower(p_email), 0));
  select array_agg(id) into matches from public.artists
    where organization_name='Art O Adda' and creator_role='Painter' and artist_name=p_name;
  if cardinality(matches)>1 then raise exception 'Multiple collective painters share this exact name. Resolve the roster entry before uploading.'; end if;
  if matches is null then
    if nullif(p_email,'') is null then raise exception 'Enter the artist signup email for this new profile.'; end if;
    if exists(select 1 from public.artists where lower(email)=p_email and creator_role='Painter') then
      raise exception 'This email already has a painter profile. Have the artist join Art O Adda and check the exact name.';
    end if;
    insert into public.artists(artist_name,email,organization_name,organization_owner_name,creator_role,is_approved,approved,commission_rate,organization_commission_rate)
      values(p_name,'','Art O Adda','Sri Pranab Roy','Painter',true,true,.30,.15) returning * into member;
    insert into public.art_o_adda_pending_claims values(member.id,p_email);
  else
    select * into strict member from public.artists where id=matches[1] for update;
    if lower(coalesce((select claim_email from public.art_o_adda_pending_claims where artist_id=member.id),member.email,'')) <> p_email then
      raise exception 'The email does not match this artist profile.';
    end if;
    if member.is_suspended then raise exception 'This artist is suspended.'; end if;
  end if;
  select * into work from jsonb_populate_record(null::public.paintings,p_work);
  insert into public.paintings(id,artist_id,artist_name,avatar_url,title,medium,price,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,weight_kg,length_cm,breadth_cm,height_cm,image_url,gallery_images,high_res_storage_path,master_storage_paths,presentation_options,framed_status,delivery_format,packing_mode,is_approved,category)
    values(work.id,member.id,p_name,coalesce(member.avatar_url,''),work.title,work.medium,work.price,work.dimensions,work.artwork_width_in,work.artwork_height_in,work.artwork_width_cm,work.artwork_height_cm,work.weight_kg,work.length_cm,work.breadth_cm,work.height_cm,work.image_url,work.gallery_images,work.high_res_storage_path,work.master_storage_paths,work.presentation_options,'Unframed',work.delivery_format,'self',true,'Painting');
  return member.id;
end $$;

create or replace function public.claim_mentor_artist(p_name text,p_email text,p_user uuid,p_phone text)
returns boolean language plpgsql set search_path = public as $$
declare target uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('Art O Adda/' || p_name,0));
  select a.id into strict target from public.artists a join public.art_o_adda_pending_claims c on c.artist_id=a.id
    where a.organization_name='Art O Adda' and a.creator_role='Painter' and a.artist_name=p_name and a.user_id is null
      and c.claim_email=p_email for update;
  update public.artists set user_id=p_user,email=p_email,phone=p_phone where id=target;
  delete from public.art_o_adda_pending_claims where artist_id=target;
  return true;
exception when no_data_found then return false;
end $$;

revoke all on function public.add_mentor_painting(text,text,jsonb), public.claim_mentor_artist(text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.add_mentor_painting(text,text,jsonb), public.claim_mentor_artist(text,text,uuid,text) to service_role;
commit;
