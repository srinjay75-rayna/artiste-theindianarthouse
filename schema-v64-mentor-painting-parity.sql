begin;

create table if not exists public.mentor_painting_uploads (
  scope text primary key,
  expires_at timestamptz not null default (now() + interval '2 hours')
);
alter table public.mentor_painting_uploads enable row level security;
revoke all on public.mentor_painting_uploads from public,anon,authenticated;
grant insert,delete,select on public.mentor_painting_uploads to service_role;

create or replace function public.publish_mentor_painting(p_scope text, p_name text, p_email text, p_work jsonb)
returns uuid language plpgsql set search_path = public as $$
declare
  member public.artists%rowtype;
  matches uuid[];
  work public.paintings%rowtype;
begin
  delete from public.mentor_painting_uploads where scope=p_scope and expires_at > now();
  if not found then raise exception 'Request a fresh upload approval code.'; end if;
  delete from public.mentor_painting_uploads where expires_at <= now();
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
  insert into public.paintings(artist_id, artist_name, avatar_url,
    title, medium, dimensions, artwork_width_in,
    artwork_height_in, artwork_width_cm, artwork_height_cm, description,
    framed_status, delivery_format, delivery_format_other, packing_mode,
    gallery_images, presentation_options, video_urls, series_collection,
    capture_location, capture_year, camera_capture_notes, photo_orientation,
    edition_cap, framed_image_url, framed_storage_path, clean_crop_box,
    category, price, weight_kg, length_cm,
    breadth_cm, height_cm, image_url, stock_quantity,
    high_res_storage_path, master_storage_paths, edition_details, print_details,
    is_sold, is_approved, pickup_location, print_lab_managed)
  values(member.id, member.artist_name, coalesce(member.avatar_url,''),
    work.title, work.medium, work.dimensions, work.artwork_width_in,
    work.artwork_height_in, work.artwork_width_cm, work.artwork_height_cm, work.description,
    work.framed_status, work.delivery_format, work.delivery_format_other, work.packing_mode,
    work.gallery_images, work.presentation_options, work.video_urls, work.series_collection,
    work.capture_location, work.capture_year, work.camera_capture_notes, work.photo_orientation,
    work.edition_cap, work.framed_image_url, work.framed_storage_path, work.clean_crop_box,
    work.category, work.price, work.weight_kg, work.length_cm,
    work.breadth_cm, work.height_cm, work.image_url, work.stock_quantity,
    work.high_res_storage_path, work.master_storage_paths, work.edition_details, work.print_details,
    work.is_sold, work.is_approved, work.pickup_location, work.print_lab_managed);
  return member.id;
end $$;

revoke all on function public.publish_mentor_painting(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.publish_mentor_painting(text,text,text,jsonb) to service_role;
commit;
