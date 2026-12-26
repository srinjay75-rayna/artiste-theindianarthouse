import { cleanPublicArtwork, cleanPublicArtworkCopy } from '@/lib/public-copy';
import { getPublicServerSupabaseClient } from '@/lib/supabase';
import { resolveArtistProfilePhotoUrl } from '@/lib/artist-photo';
import { enrichPhotographyInventory } from '@/lib/photography-inventory';

export async function getPublicGalleryData() {
  let paintings = [];
  let artists = [];
  let galleryError = '';
  try {
    const supabase = getPublicServerSupabaseClient();
    let result = await supabase.from('paintings')
      .select('id,title,medium,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,price,weight_kg,length_cm,breadth_cm,height_cm,image_url,is_sold,artist_id,artist_name,avatar_url,is_approved,category,stock_quantity,edition_details,print_details,gallery_images,framed_status,framed_image_url,certificate_id,description,delivery_format,delivery_format_other,presentation_options,capture_location,series_collection,clean_crop_box,created_at')
      .eq('is_approved', true).order('created_at', { ascending: false });
    if (result.error && /stock_quantity|edition_details|print_details|gallery_images|framed_status|certificate_id|description|category|weight_kg|length_cm|breadth_cm|height_cm|delivery_format|delivery_format_other|framed_image_url|artwork_width_cm|artwork_height_cm|artwork_width_in|artwork_height_in|presentation_options|capture_location|series_collection|clean_crop_box|schema cache|does not exist/i.test(result.error.message || '')) {
      result = await supabase.from('paintings')
        .select('id,title,medium,dimensions,price,image_url,is_sold,artist_id,artist_name,avatar_url,is_approved,created_at')
        .eq('is_approved', true).order('created_at', { ascending: false });
    }
    if (result.error) throw result.error;
    paintings = (result.data || []).map((painting) => ({
      ...painting,
      category: painting.category === 'Photography' ? 'Photography' : 'Painting',
      stock_quantity: painting.stock_quantity == null ? (painting.is_sold ? 0 : 1) : Number(painting.stock_quantity),
      edition_details: painting.edition_details || '',
      print_details: painting.print_details || '',
      gallery_images: Array.isArray(painting.gallery_images) ? painting.gallery_images : [painting.image_url].filter(Boolean),
      framed_status: painting.framed_status || 'Unframed',
      artwork_width_cm: painting.artwork_width_cm ?? null,
      artwork_height_cm: painting.artwork_height_cm ?? null,
      framed_image_url: painting.framed_image_url || (Array.isArray(painting.gallery_images) && painting.gallery_images[1]) || '',
      certificate_id: painting.certificate_id || '',
      description: painting.description || '',
      capture_location: painting.capture_location || '',
      series_collection: painting.series_collection || '',
      clean_crop_box: painting.clean_crop_box && typeof painting.clean_crop_box === 'object' ? painting.clean_crop_box : null,
      delivery_format: painting.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)',
      delivery_format_other: painting.delivery_format_other || '',
      presentation_options: painting.category === 'Photography' ? null : (painting.presentation_options ? {
        default_key: String(painting.presentation_options.default_key || ''),
        options: (Array.isArray(painting.presentation_options.options) ? painting.presentation_options.options : []).map((option) => ({ key: String(option.key || ''), label: cleanPublicArtworkCopy(option.label || ''), framed_status: option.framed_status || '', delivery_format: cleanPublicArtworkCopy(option.delivery_format || ''), delivery_format_other: cleanPublicArtworkCopy(option.delivery_format_other || ''), price: Number(option.price || 0) })),
        self_packing_cost: Math.max(0, Number(painting.presentation_options.self_packing_cost || 0)),
      } : null),
      created_at: painting.created_at || null,
    })).map(cleanPublicArtwork);
  } catch (error) {
    console.error('Gallery load failed:', error.message);
    galleryError = 'The collection is temporarily unavailable. Please check the Artiste™ gallery setup.';
  }

  try {
    const supabase = getPublicServerSupabaseClient();
    let artistResult = await supabase.from('artists')
      .select('id,artist_name,profile_photo_url,avatar_url,updated_at,city,state,bio,creator_role,is_approved,is_suspended,organization_name')
      .eq('is_approved', true)
      .eq('is_suspended', false)
      .order('artist_name');
    if (artistResult.error && /updated_at|schema cache|does not exist/i.test(artistResult.error.message || '')) {
      artistResult = await supabase.from('artists')
        .select('id,artist_name,profile_photo_url,avatar_url,city,state,bio,creator_role,is_approved,is_suspended,organization_name')
        .eq('is_approved', true)
        .eq('is_suspended', false)
        .order('artist_name');
    }
    if (artistResult.error && /creator_role|schema cache|does not exist/i.test(artistResult.error.message || '')) {
      artistResult = await supabase.from('artists')
        .select('id,artist_name,profile_photo_url,avatar_url,city,state,bio,is_approved,is_suspended,organization_name')
        .eq('is_approved', true)
        .eq('is_suspended', false)
        .order('artist_name');
    }
    if (artistResult.error && /profile_photo_url|schema cache|does not exist/i.test(artistResult.error.message || '')) {
      artistResult = await supabase.from('artists')
        .select('id,artist_name,avatar_url,city,state,bio,is_approved,is_suspended,organization_name')
        .eq('is_approved', true)
        .eq('is_suspended', false)
        .order('artist_name');
    }
    if (artistResult.error) throw artistResult.error;
    artists = await Promise.all((artistResult.data || []).map(async (artist) => ({ ...artist, avatar_url: await resolveArtistProfilePhotoUrl(supabase, artist), bio: cleanPublicArtworkCopy(artist.bio), creator_role: artist.creator_role === 'Photographer' ? 'Photographer' : 'Painter', achievements: [] })));
    const artistMap = new Map(artists.map((artist) => [artist.id, artist]));
    try {
      if (artists.length) {
        const { data: achievementRows, error: achievementsError } = await supabase.from('artist_achievements')
          .select('id,artist_id,title,achievement_year,description,photo_urls,created_at')
          .in('artist_id', artists.map((artist) => artist.id));
        if (achievementsError) throw achievementsError;
        for (const row of achievementRows || []) {
          const creator = artistMap.get(row.artist_id);
          if (creator) creator.achievements = [...(creator.achievements || []), { ...row, title: cleanPublicArtworkCopy(row.title), description: cleanPublicArtworkCopy(row.description), photo_urls: Array.isArray(row.photo_urls) ? row.photo_urls : [] }];
        }
      }
    } catch (achievementError) {
      console.error('Artist achievement showcase is unavailable:', achievementError.message);
    }
    paintings = paintings.map((painting) => {
      const artist = artistMap.get(painting.artist_id);
      return artist ? {
        ...painting,
        category: artist.creator_role === 'Photographer' ? 'Photography' : painting.category,
        artist_name: artist.artist_name,
        creator_role: artist.creator_role || 'Painter',
        organization_name: String(artist.organization_name || ''),
        organization_owner_name: String(artist.organization_owner_name || ''),
        avatar_url: artist.avatar_url || null,
      } : painting;
    });
    paintings = await enrichPhotographyInventory(supabase, paintings);
    paintings = paintings.filter((painting) => painting.category === 'Photography'
      ? Number(painting.stock_quantity || 0) > 0
      : !painting.is_sold && Number(painting.stock_quantity ?? 1) > 0);
  } catch (error) {
    console.error('Artist showcase load failed:', error.message);
  }

  return { paintings, artists, galleryError };
}
