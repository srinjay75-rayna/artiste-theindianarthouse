import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { loadPhotographyEditionAvailability, photographyEditionIsUnavailable, photographyArtworkIsUnavailable } from '@/lib/photography-edition-availability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ITEM_FIELDS = [
  'id', 'title', 'image_url', 'artist_name', 'artist_id', 'creator_role', 'category',
  'dimensions', 'artwork_width_in', 'artwork_height_in', 'artwork_width_cm', 'artwork_height_cm',
  'framed_status', 'delivery_format', 'delivery_format_other', 'presentation_key', 'presentation_label',
  'edition_grade', 'edition_grade_name', 'edition_size_option', 'edition_size', 'edition_actual_size',
  'photo_aspect_ratio', 'photography_substrate_key', 'photography_presentation_format',
  'frame_finish_id', 'frame_catalogue_category', 'frame_finish_image_url', 'frame_finish_name',
  'frame_finish_color', 'frame_finish_inner_lip', 'frame_finish_profile', 'print_lab_managed',
  'public_price', 'price', 'original_price', 'discount_amount', 'edition_details', 'print_details',
];

function cleanSavedItems(value, maximum) {
  if (!Array.isArray(value)) return [];
  const unique = new Map();
  for (const source of value.slice(0, maximum * 2)) {
    if (!source || typeof source !== 'object') continue;
    const id = String(source.id || source.paintingId || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(id)) continue;
    const item = { id };
    const quantity = Number(source.quantity ?? 1);
    if (Number.isSafeInteger(quantity) && quantity > 1 && quantity <= 20 && source.category !== 'Photography') {
      item.quantity = quantity;
    }
    for (const field of ITEM_FIELDS) {
      if (field === 'id' || source[field] === undefined) continue;
      const entry = source[field];
      if (entry === null || typeof entry === 'boolean' || typeof entry === 'number') item[field] = entry;
      else if (typeof entry === 'string') item[field] = entry.slice(0, field === 'image_url' ? 2048 : 1200);
      else if (field === 'public_price' && typeof entry === 'object') item[field] = entry;
    }
    unique.set(id, item);
    if (unique.size >= maximum) break;
  }
  return [...unique.values()];
}

async function decorateAvailability(supabase, savedItems) {
  const items = Array.isArray(savedItems) ? savedItems : [];
  const ids = [...new Set(items.map((item) => String(item.id || '')).filter(Boolean))];
  if (!ids.length) return [];

  const { data: paintings, error } = await supabase.from('paintings')
    .select('id,title,image_url,artist_id,artist_name,category,is_sold,stock_quantity,is_approved')
    .in('id', ids);
  if (error) throw error;

  const paintingMap = new Map((paintings || []).map((row) => [String(row.id), row]));
  const photographySelections = items.filter((item) => {
    const painting = paintingMap.get(String(item.id));
    return painting?.category === 'Photography' || item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true;
  });
  const editionAvailability = await loadPhotographyEditionAvailability(supabase, photographySelections);

  return items.map((item) => {
    const painting = paintingMap.get(String(item.id));
    let unavailableReason = '';
    if (!painting) unavailableReason = 'This artwork is no longer listed.';
    else if (painting.is_sold === true || Number(painting.stock_quantity || 0) <= 0) unavailableReason = 'This artwork has sold or is out of stock.';
    else if (painting.is_approved === false) unavailableReason = 'This artwork is no longer approved for purchase.';
    else {
      const isPhotography = painting.category === 'Photography' || item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true;
      if (isPhotography) {
        const hasSelectedEdition = item.edition_grade != null && item.edition_grade !== '';
        const editionUnavailable = hasSelectedEdition
          ? photographyEditionIsUnavailable(editionAvailability, item.id, item.edition_grade)
          : photographyArtworkIsUnavailable(editionAvailability, item.id);
        if (editionUnavailable) unavailableReason = hasSelectedEdition
          ? 'The selected photography edition has sold out.'
          : 'All photography editions have sold out.';
      }
    }

    return {
      ...item,
      ...(painting ? {
        title: painting.title || item.title,
        image_url: painting.image_url || item.image_url,
        artist_id: painting.artist_id || item.artist_id,
        artist_name: painting.artist_name || item.artist_name,
        category: painting.category || item.category,
        stock_quantity: painting.stock_quantity,
      } : {}),
      is_unavailable: Boolean(unavailableReason),
      availability_message: unavailableReason ? 'Out of Stock / Sold — Unavailable for Purchase' : '',
      availability_reason: unavailableReason,
    };
  });
}

async function readSavedRow(supabase, userId) {
  const { data, error } = await supabase.from('customer_saved_items')
    .select('cart_items,wishlist_items')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function GET(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const supabase = requireServiceRole();
    const row = await readSavedRow(supabase, user.id);
    const [cartItems, wishlistItems] = await Promise.all([
      decorateAvailability(supabase, cleanSavedItems(row?.cart_items, 100)),
      decorateAvailability(supabase, cleanSavedItems(row?.wishlist_items, 200)),
    ]);
    return NextResponse.json({
      has_saved_record: Boolean(row),
      cart_items: cartItems,
      wishlist_items: wishlistItems,
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load your saved cart and wishlist.' }, { status: Number(error?.status) || 401 });
  }
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const body = await request.json();
    const cartItems = cleanSavedItems(body.cart_items, 100);
    const wishlistItems = cleanSavedItems(body.wishlist_items, 200);
    const supabase = requireServiceRole();
    const { error } = await supabase.from('customer_saved_items').upsert({
      user_id: user.id,
      cart_items: cartItems,
      wishlist_items: wishlistItems,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });
    if (error) throw error;

    const [checkedCartItems, checkedWishlistItems] = await Promise.all([
      decorateAvailability(supabase, cartItems),
      decorateAvailability(supabase, wishlistItems),
    ]);
    return NextResponse.json({ cart_items: checkedCartItems, wishlist_items: checkedWishlistItems }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save your cart and wishlist.' }, { status: Number(error?.status) || 400 });
  }
}
