import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { loadPhotographyEditionAvailability, photographyEditionIsUnavailable } from '@/lib/photography-edition-availability';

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


function savedItemsFailure(error, fallbackMessage) {
  const code = String(error?.code || '').toUpperCase();
  const detail = String(error?.message || '');
  const tableMissing = code === '42P01' || code === 'PGRST205'
    || /customer_saved_items/i.test(detail) && /(does not exist|not found|schema cache|could not find)/i.test(detail);
  if (tableMissing) {
    return {
      status: 503,
      message: 'Customer Cart / Wishlist storage is not installed in Supabase. Run database/customer-saved-items-migration.sql in the Supabase SQL Editor, then retry.',
    };
  }
  const status = Number(error?.status);
  return {
    status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500,
    message: detail || fallbackMessage,
  };
}

function cleanSavedItems(value, maximum) {
  if (!Array.isArray(value)) return [];
  const unique = new Map();
  for (const source of value.slice(0, maximum * 2)) {
    if (!source || typeof source !== 'object') continue;
    const id = String(source.id || source.paintingId || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(id)) continue;
    const item = { id };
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


async function loadAnyAvailablePhotographyEditionIds(supabase, paintingIds) {
  const ids = [...new Set((paintingIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return new Set();

  const [regularResult, gradeFiveResult] = await Promise.all([
    supabase.from('photography_editions')
      .select('painting_id,edition_limit,sold_count')
      .in('painting_id', ids),
    supabase.from('photography_grade5_v23_editions')
      .select('painting_id,edition_limit,sold_count')
      .in('painting_id', ids),
  ]);
  if (regularResult.error) throw regularResult.error;
  if (gradeFiveResult.error) throw gradeFiveResult.error;

  const available = new Set();
  for (const row of [...(regularResult.data || []), ...(gradeFiveResult.data || [])]) {
    const remaining = Math.max(0, Number(row.edition_limit || 0) - Number(row.sold_count || 0));
    if (remaining > 0) available.add(String(row.painting_id));
  }
  return available;
}

function hasSelectedPhotographyEdition(item) {
  return Boolean(
    Number(item?.edition_grade) >= 1
    && Number(item?.edition_grade) <= 5
    && item?.edition_size_option
    && item?.photography_presentation_format,
  );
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
  const selectedPhotographyEditions = photographySelections.filter(hasSelectedPhotographyEdition);
  const artworkLevelPhotography = photographySelections.filter((item) => !hasSelectedPhotographyEdition(item));
  const [editionAvailability, anyAvailableEditionIds] = await Promise.all([
    loadPhotographyEditionAvailability(supabase, selectedPhotographyEditions),
    loadAnyAvailablePhotographyEditionIds(supabase, artworkLevelPhotography.map((item) => item.id)),
  ]);

  return items.map((item) => {
    const painting = paintingMap.get(String(item.id));
    let unavailableReason = '';
    if (!painting) unavailableReason = 'This artwork is no longer listed.';
    else if (painting.is_sold === true || Number(painting.stock_quantity || 0) <= 0) unavailableReason = 'This artwork has sold or is out of stock.';
    else if (painting.is_approved === false) unavailableReason = 'This artwork is no longer approved for purchase.';
    else {
      const isPhotography = painting.category === 'Photography' || item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true;
      if (isPhotography && hasSelectedPhotographyEdition(item) && photographyEditionIsUnavailable(editionAvailability, item.id, item.edition_grade)) {
        unavailableReason = 'The selected photography edition has sold out.';
      } else if (isPhotography && !hasSelectedPhotographyEdition(item) && !anyAvailableEditionIds.has(String(item.id))) {
        unavailableReason = 'No photography edition is currently available.';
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
    const failure = savedItemsFailure(error, 'Could not load your saved cart and wishlist.');
    return NextResponse.json({ error: failure.message }, { status: failure.status, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const body = await request.json();
    const supabase = requireServiceRole();
    const action = String(body?.action || '').trim();

    if (action) {
      const allowedActions = new Set(['add_cart', 'replace_cart', 'add_wishlist', 'remove_cart', 'remove_wishlist']);
      if (!allowedActions.has(action)) {
        return NextResponse.json({ error: 'The saved-items action is not supported.' }, { status: 400 });
      }

      // Atomic item-level operations preserve the server's existing list even
      // when the initial browser hydration request failed or another tab wrote
      // to the saved record moments earlier.
      const existing = await readSavedRow(supabase, user.id);
      let cartItems = cleanSavedItems(existing?.cart_items, 100);
      let wishlistItems = cleanSavedItems(existing?.wishlist_items, 200);
      const itemId = String(body?.item_id || body?.item?.id || '').trim();
      const item = cleanSavedItems(body?.item ? [body.item] : [], 1)[0] || null;

      if (action === 'remove_cart') {
        if (!itemId) return NextResponse.json({ error: 'A saved artwork ID is required.' }, { status: 400 });
        cartItems = cartItems.filter((entry) => String(entry.id) !== itemId);
      } else if (action === 'remove_wishlist') {
        if (!itemId) return NextResponse.json({ error: 'A saved artwork ID is required.' }, { status: 400 });
        wishlistItems = wishlistItems.filter((entry) => String(entry.id) !== itemId);
      } else {
        if (!item) return NextResponse.json({ error: 'A valid artwork selection is required.' }, { status: 400 });
        if (action === 'add_cart' || action === 'replace_cart') {
          const [checkedItem] = await decorateAvailability(supabase, [item]);
          if (!checkedItem || checkedItem.is_unavailable) {
            return NextResponse.json({ error: 'This artwork or selected photography edition is sold or unavailable.' }, { status: 409 });
          }
          cartItems = action === 'replace_cart'
            ? [item]
            : [...cartItems.filter((entry) => String(entry.id) !== String(item.id)), item];
        } else {
          wishlistItems = [...wishlistItems.filter((entry) => String(entry.id) !== String(item.id)), item];
        }
      }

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
    }

    const cartItems = cleanSavedItems(body.cart_items, 100);
    const wishlistItems = cleanSavedItems(body.wishlist_items, 200);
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
    const failure = savedItemsFailure(error, 'Could not save your cart and wishlist.');
    return NextResponse.json({ error: failure.message }, { status: failure.status, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
