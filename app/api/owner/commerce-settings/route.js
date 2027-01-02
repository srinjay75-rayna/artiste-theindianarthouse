import {commissionTerms, splitSale} from '@/lib/commission';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { decryptPayoutValue } from '@/lib/encryption';
import { calculatePhotographyPricing, calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { PHOTOGRAPHY_SIZE_OPTIONS } from '@/lib/photography-pricing';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';
import { effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive } from '@/lib/photography-commerce';
import { normaliseIndianPhone, toIndianPhone91 } from '@/lib/india-address';
import { enrichPhotographyInventory } from '@/lib/photography-inventory';
import { registerArtOAddaStudioPickup } from '@/lib/art-o-adda-pickup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const settingFields = [1, 2, 3, 4, 5].map((grade) => `host_profit_grade_${grade}`);
const signatureSizeKeys = { 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' };
const packingCostKeys = [1, 2, 3, 4].flatMap((grade) => PHOTOGRAPHY_SIZE_OPTIONS.map((size) => `${grade}_${size.key}`));

function sovereignSummary(artist, size, global) {
  if (!artist || !global?.grade_5_prices_published) return null;
  try {
    const row = calculateSovereignPhotographyPricing(artist.grade_1_artist_fee ?? 1000, size, global);
    return row ? { retail_price: row.collector_price, vendor_cost: row.lab_cost, host_profit: row.host_profit } : null;
  } catch (error) {
    console.error('Host Sovereign grade preview unavailable:', error.message);
    return null;
  }
}

function parseNullableDate(value, label) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date and time.`);
  return date.toISOString();
}


function parseBundleDate(value, label) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const raw = String(value).trim();
  const localMatch = raw.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?$/);
  const normalized = localMatch
    ? `${localMatch[1]}:${localMatch[2] || '00'}${localMatch[3] ? `.${localMatch[3]}` : ''}+05:30`
    : raw;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date and time, or left blank.`);
  return date.toISOString();
}

function validateDateWindow(start, end, label) {
  if (start && end && new Date(end).getTime() < new Date(start).getTime()) {
    throw new Error(`${label} end date/time must be on or after its start date/time.`);
  }
}

function addCommonCommerceFields(patch, body, prefix = '') {
  const percentKey = `${prefix}discount_percent`;
  const enabledKey = `${prefix}discount_enabled`;
  const startsKey = `${prefix}discount_starts_at`;
  const endsKey = `${prefix}discount_ends_at`;
  if (body.discount_percent !== undefined) {
    const percent = Number(body.discount_percent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('Discount percentage must be between 0 and 100.');
    patch[percentKey] = percent;
  }
  if (body.discount_enabled !== undefined) {
    if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the Discount is ON or OFF.');
    patch[enabledKey] = body.discount_enabled;
  }
  if (body.discount_starts_at !== undefined) patch[startsKey] = parseNullableDate(body.discount_starts_at, 'Discount start date');
  if (body.discount_ends_at !== undefined) patch[endsKey] = parseNullableDate(body.discount_ends_at, 'Discount end date');
  validateDateWindow(patch[startsKey], patch[endsKey], 'Discount');
  for (let grade = 1; grade <= 5; grade += 1) {
    const key = `host_profit_grade_${grade}`;
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === '') {
      patch[key] = null;
      continue;
    }
    const amount = Number(body[key]);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) throw new Error(`Grade ${grade} Host Profit must be a non-negative amount.`);
    patch[key] = money(amount);
  }
}


async function saveSettingsRow(supabase, table, key, value, patch) {
  const { data: existing, error: lookupError } = await supabase.from(table).select(key).eq(key, value).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) {
    const { error } = await supabase.from(table).update(patch).eq(key, value);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from(table).insert({ [key]: value, ...patch });
  if (error) throw error;
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const [globalResult, paintingsResult, artistsResult, settingsResult, paintingSettingsResult, bundleResult] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('paintings').select('id,title,artist_id,category,is_approved,is_sold,stock_quantity,medium,price,host_profit_markup_pct,capture_year').order('created_at', { ascending: false }),
      supabase.from('artists').select('id,artist_name,creator_role,experience_years_15_plus,grade_1_artist_fee,commission_rate,is_founding_artist,organization_name'),
      supabase.from('photography_artwork_settings').select('*'),
      supabase.from('painting_discount_settings').select('*'),
      supabase.from('curated_bundle_discounts').select('*').order('created_at', { ascending: false }),
    ]);
    if (globalResult.error) throw globalResult.error;
    if (paintingsResult.error) throw paintingsResult.error;
    if (artistsResult.error) throw artistsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    if (paintingSettingsResult.error) throw paintingSettingsResult.error;
    if (bundleResult.error) throw bundleResult.error;

    const artistMap = new Map((artistsResult.data || []).map((artist) => [String(artist.id), artist]));
    const settingsMap = new Map((settingsResult.data || []).map((row) => [String(row.painting_id), row]));
    const paintingSettingsMap = new Map((paintingSettingsResult.data || []).map((row) => [String(row.painting_id), row]));
    const storedGlobal = globalResult.data || {};
    const storedMentorContact = storedGlobal.art_o_adda_mentor_contact && typeof storedGlobal.art_o_adda_mentor_contact === 'object'
      ? storedGlobal.art_o_adda_mentor_contact : {};
    let mentorBankAccountNumber = '';
    try {
      if (storedMentorContact.bank_account_number_encrypted) {
        mentorBankAccountNumber = decryptPayoutValue(storedMentorContact.bank_account_number_encrypted);
      }
    } catch (decryptionError) {
      console.error('Art O Adda mentor bank account decryption failed:', decryptionError.message);
    }
    const { bank_account_number_encrypted: _mentorEncryptedAccount, ...safeMentorContact } = storedMentorContact;
    const global = {
      ...storedGlobal,
      art_o_adda_mentor_contact: {
        ...safeMentorContact,
        bank_account_number: mentorBankAccountNumber,
      },
      grade_5_prices_published: Boolean(storedGlobal.grade_5_prices_published),
      grade_5_small_retail_price: storedGlobal.grade_5_small_retail_price ?? null,
      grade_5_large_retail_price: storedGlobal.grade_5_large_retail_price ?? null,
    };
    const toHostRows = (pricing) => pricing.map((row) => ({
      grade: row.grade,
      fixed_lab_cost: money(row.lab_cost),
      artist_payout_locked: money(row.artist_payout),
      packing_cost: money(row.packing_cost),
      production_cost: money(row.production_cost ?? (Number(row.lab_cost || 0) + Number(row.packing_cost || 0))),
      host_profit: money(row.host_profit_before_discount),
      host_profit_after_discount: money(row.host_profit),
      retail_price: money(row.collector_price),
      original_retail_price: money(row.original_collector_price),
      discount_amount: money(row.discount_amount),
      lab_cost_is_estimate: Boolean(row.lab_cost_is_estimate),
    }));
    const globalDiscount = effectiveDiscountSettings({ global, artwork: {} });
    const globalGrades = toHostRows(calculatePhotographyPricing(1000, {
      hostProfitOverrides: effectiveHostProfitOverrides({ global, artwork: {} }),
      discountPercent: isDiscountCurrentlyActive(globalDiscount) ? globalDiscount.percent : 0,
      packingCostsByGradeSize: global.photography_packing_costs_by_grade_size || {},
    }));
    const artworks = (paintingsResult.data || []).map((painting) => {
      const artist = artistMap.get(String(painting.artist_id));
      const isPhotography = painting.category === 'Photography' || (!painting.category && artist?.creator_role === 'Photographer');
      const artworkSettings = (isPhotography ? settingsMap : paintingSettingsMap).get(String(painting.id)) || {};
      let grades = [];
      let globalGrades = [];
      let sizePricing = [];
      if (!isPhotography) {
        const pricing = artist && Number(painting.price) > 0 ? calculatePaintingDiscountedPrice(painting.price, commissionTerms(artist).rate, effectivePaintingDiscountSettings(global, artworkSettings), new Date(), painting.host_profit_markup_pct) : null;
        return { id: painting.id, artist_id: painting.artist_id, title: painting.title, medium: painting.medium, stock_quantity: painting.stock_quantity, is_sold: painting.is_sold, category: 'Painting', artist_name: artist?.artist_name || 'Painter', is_approved: Boolean(painting.is_approved), host_profit_markup_pct: painting.host_profit_markup_pct ?? null, settings: artworkSettings, grades: [], global_grades: [], painting_pricing: pricing ? { original_price: pricing.original_price, retail_price: pricing.collector_price, artist_payout_locked: pricing.artist_payout, platform_margin: splitSale(artist,pricing.collector_price).platform_fee, mentor_share: splitSale(artist,pricing.collector_price).organization_fee, discount_amount: pricing.discount_amount } : null };
      }
      if (artist) {
        const fee = validateGradeOneArtistFee(
          artist.grade_1_artist_fee ?? 1000,
          Boolean(artist.experience_years_15_plus),
        );
        const artworkSettingsBundle = { global, artwork: artworkSettings };
        const artworkDiscount = effectiveDiscountSettings(artworkSettingsBundle);
        const pricing = calculatePhotographyPricing(fee, {
          hostProfitOverrides: effectiveHostProfitOverrides(artworkSettingsBundle),
          discountPercent: isDiscountCurrentlyActive(artworkDiscount) ? artworkDiscount.percent : 0,
          packingCostsByGradeSize: global.photography_packing_costs_by_grade_size || {},
        });
        const globalPricing = calculatePhotographyPricing(fee, {
          hostProfitOverrides: effectiveHostProfitOverrides({ global, artwork: {} }),
          discountPercent: isDiscountCurrentlyActive(globalDiscount) ? globalDiscount.percent : 0,
          packingCostsByGradeSize: global.photography_packing_costs_by_grade_size || {},
        });
        const discountPercent = isDiscountCurrentlyActive(artworkDiscount) ? artworkDiscount.percent : 0;
        const globalDiscountPercent = isDiscountCurrentlyActive(globalDiscount) ? globalDiscount.percent : 0;
        grades = toHostRows(pricing).map((row) => ({ ...row, discount_percent: discountPercent }));
        globalGrades = toHostRows(globalPricing).map((row) => ({ ...row, discount_percent: globalDiscountPercent }));
        sizePricing = [1, 2, 3, 4].map((gradeNumber) => ({
          grade: gradeNumber,
          sizes: PHOTOGRAPHY_SIZE_OPTIONS.map((size) => {
            const row = calculatePhotographySizePricing(gradeNumber, size.key, fee, {
              hostProfitOverrides: effectiveHostProfitOverrides(artworkSettingsBundle),
              discountPercent,
              packingCostsByGradeSize: global.photography_packing_costs_by_grade_size || {},
            });
            return {
              key: size.key,
              size: size.size,
              lab_cost: money(row.lab_cost),
              packing_cost: money(row.packing_cost),
              production_cost: money(row.production_cost),
              photographer_payout_locked: money(row.artist_payout),
              host_profit: money(row.host_profit_before_discount),
              host_profit_after_discount: money(row.host_profit),
              base_retail_price: money(row.original_collector_price),
              customer_price: money(row.collector_price),
              discount_amount: money(row.discount_amount),
              lab_cost_is_estimate: Boolean(row.lab_cost_is_estimate),
            };
          }),
        }));
      }
      return {
        id: painting.id,
        artist_id: painting.artist_id,
        title: painting.title,
        capture_year: painting.capture_year ?? null,
        category: 'Photography',
        host_profit_markup_pct: painting.host_profit_markup_pct ?? null,
        artist_name: artist?.artist_name || 'Photographer',
        is_approved: Boolean(painting.is_approved),
        settings: artworkSettings,
        grades,
        global_grades: globalGrades,
        size_pricing: sizePricing,
        grade_5: {
          smaller: sovereignSummary(artist, 'smaller', global),
          large: sovereignSummary(artist, 'large', global),
        },
      };
    });
    const inventoryEnrichedArtworks = await enrichPhotographyInventory(supabase, artworks);
    const photographyArtistIds = new Set(inventoryEnrichedArtworks.filter((item) => item.category === 'Photography').map((item) => String(item.artist_id || '')));
    const pricingArtists = (artistsResult.data || []).filter((artist) => artist.creator_role === 'Photographer' && photographyArtistIds.has(String(artist.id))).map((artist) => ({ id: artist.id, artist_name: artist.artist_name }));
    return NextResponse.json({ global, global_grades: globalGrades, artworks: inventoryEnrichedArtworks, pricing_artists: pricingArtists, bundle_discounts: bundleResult.data || [] }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Owner commerce settings load failed:', error.message);
    return NextResponse.json({ error: error.message || 'Could not load private commerce settings.' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json();
    const supabase = requireServiceRole();
    if (body.action === 'save_art_o_adda_mentor_contact') {
      const raw = body.mentor_contact && typeof body.mentor_contact === 'object' && !Array.isArray(body.mentor_contact) ? body.mentor_contact : {};
      const email = String(raw.email || '').trim().toLowerCase();
      const phone = normaliseIndianPhone(raw.phone || '');
      const whatsapp = normaliseIndianPhone(raw.whatsapp || '');
      const payout_note = String(raw.payout_note || '').trim();
      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Enter a valid mentor email address or leave it blank to disable notifications.');
      if (raw.phone && !/^\d{10}$/.test(phone)) throw new Error('Enter a valid 10-digit Indian mentor phone number.');
      if (raw.whatsapp && !/^\d{10}$/.test(whatsapp)) throw new Error('Enter a valid 10-digit Indian WhatsApp number.');
      if (payout_note.length > 1000) throw new Error('The mentor payout note must be 1,000 characters or fewer.');
      const mentor_contact = { email, phone, whatsapp, payout_note };
      await saveSettingsRow(supabase, 'photography_global_settings', 'id', 1, { art_o_adda_mentor_contact: mentor_contact });
      return NextResponse.json({ ok: true, mentor_contact, message: 'Art O Adda mentor contact, payout note and automatic order-email settings saved.' });
    }
    if (body.action === 'save_art_o_adda_studio_pickup') {
      const pickup = await registerArtOAddaStudioPickup(body.pickup || body);
      await saveSettingsRow(supabase, 'photography_global_settings', 'id', 1, { art_o_adda_studio_pickup: pickup });
      return NextResponse.json({ ok: true, pickup, message: 'Art O Adda studio pickup address saved and registered with Shiprocket.' });
    }
    if (body.action === 'save_art_o_adda_frames') {
      const frames = Array.isArray(body.frames) ? body.frames : [];
      if (frames.length > 100) throw new Error('A maximum of 100 Art O Adda frame finishes can be saved.');
      const seen = new Set();
      const cleanFrames = frames.map((frame) => {
        const id = String(frame?.id || '').trim();
        const name = String(frame?.name || '').trim();
        const imageUrl = String(frame?.image_url || '').trim();
        const color = String(frame?.color || '').trim();
        if (!/^[a-z0-9_-]{1,60}$/i.test(id) || seen.has(id)) throw new Error('Each Art O Adda frame needs a unique valid ID.');
        if (!name || name.length > 100) throw new Error('Every frame finish needs a name up to 100 characters.');
        if (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 2000) throw new Error(`Upload a valid reference photo for ${name}.`);
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`Enter a valid six-digit finish colour for ${name}.`);
        seen.add(id);
        return { id, name, image_url: imageUrl, color: color.toUpperCase(), active: frame?.active === true };
      });
      const rawRates = body.rates && typeof body.rates === 'object' && !Array.isArray(body.rates) ? body.rates : {};
      const cleanRates = {};
      for (const [sizeKey, optionRates] of Object.entries(rawRates)) {
        if (!/^(default|\d+(?:\.\d+)?x\d+(?:\.\d+)?)$/i.test(sizeKey)) throw new Error('Use a valid size key such as default or 24x36.');
        if (!optionRates || typeof optionRates !== 'object' || Array.isArray(optionRates)) throw new Error(`Rates for ${sizeKey} must be an object.`);
        cleanRates[sizeKey] = {};
        for (const optionKey of ['unframed', 'frame_1', 'frame_2', 'margin_2_frame_1']) {
          const amount = Number(optionRates[optionKey] ?? 0);
          if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) throw new Error(`Enter a valid non-negative ${optionKey.replaceAll('_', ' ')} add-on for ${sizeKey}.`);
          cleanRates[sizeKey][optionKey] = Math.round(amount * 100) / 100;
        }
      }
      await saveSettingsRow(supabase, 'photography_global_settings', 'id', 1, {
        art_o_adda_painting_frame_catalogue: cleanFrames,
        art_o_adda_framing_rates: cleanRates,
      });
      return NextResponse.json({ ok: true, frames: cleanFrames, rates: cleanRates, message: 'Art O Adda painting frames and presentation rates saved.' });
    }
    if (body.action === 'profit_markup') {
      const paintingId = String(body.painting_id || '').trim();
      if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) throw new Error('Choose a valid artwork.');
      let markup = null;
      if (body.host_profit_markup_pct !== null && body.host_profit_markup_pct !== undefined && body.host_profit_markup_pct !== '') {
        markup = Number(body.host_profit_markup_pct);
        if (!Number.isFinite(markup) || markup < 0 || markup > 300) throw new Error('Host Profit (%) must be between 0% and 300%, or blank to use the standard grade setting.');
      }
      const { error } = await supabase.from('paintings').update({ host_profit_markup_pct: markup }).eq('id', paintingId);
      if (error) throw error;
      return NextResponse.json({ ok: true, host_profit_markup_pct: markup, message: 'Artwork Host Profit saved and locked. The customer retail price will recalculate while the artist payout remains unchanged.' });
    }
    const scope = body.scope === 'global' || body.scope === 'bundle' ? body.scope : 'artwork';
    if (scope === 'bundle') {
      if (body.action === 'delete') {
        const id = String(body.id || '').trim();
        if (!/^[0-9a-f-]{20,40}$/i.test(id)) throw new Error('Choose a valid saved bundle offer.');
        const { error } = await supabase.from('curated_bundle_discounts').delete().eq('id', id);
        if (error) throw error;
        return NextResponse.json({ ok: true, message: 'Curated bundle offer removed.' });
      }
      if (body.action !== 'save' || !body.bundle || typeof body.bundle !== 'object') throw new Error('Choose a valid bundle offer action.');
      const source = body.bundle;
      if (typeof source.enabled !== 'boolean') {
        throw new Error('Choose whether the bundle offer is ON or OFF explicitly. New and reset offers must remain OFF until you enable them.');
      }
      const enabled = source.enabled === true;
      const id = String(source.id || '').trim();
      if (id && !/^[0-9a-f-]{20,40}$/i.test(id)) throw new Error('Invalid bundle offer identifier.');

      const name = String(source.name || '').trim();
      const category = String(source.category || '');
      const mode = source.mode === 'series' ? 'series' : 'any';
      const minimum = Number(source.minimum_quantity);
      const percent = Number(source.discount_percent);
      const availabilityMode = String(source.availability_mode || 'individual_and_bundle');
      let artworkIds = Array.isArray(source.artwork_ids) ? [...new Set(source.artwork_ids.map((id) => String(id).trim()))] : [];

      // A blank, disabled, new draft is a reset/no-op. It must never create an
      // empty database row, and it must never be treated as an enabled offer.
      if (!enabled && !name && !id) {
        return NextResponse.json({ ok: true, skipped: true, enabled: false, message: 'Blank bundle draft left OFF; nothing was saved.' });
      }

      if (!name || name.length > 100) throw new Error('Enter a bundle offer name of 1–100 characters.');
      if (!['individual_and_bundle', 'bundle_only'].includes(availabilityMode)) throw new Error('Choose whether works are available individually and in bundles, or bundles only.');
      if (!['Photography', 'Painting'].includes(category)) throw new Error('Choose Fine-Art Photography or Original Paintings for this bundle.');
      if (!Number.isInteger(minimum) || minimum < 2 || minimum > 20) throw new Error('Bundle minimum quantity must be between 2 and 20 works.');
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error('Bundle discount must be greater than 0% and no more than 100%.');

      if (artworkIds.length > 100 || artworkIds.some((workId) => !/^[0-9a-f-]{20,40}$/i.test(workId))) {
        throw new Error('The selected artwork list is invalid. Refresh and select the works again.');
      }

      // The two-work selection requirement applies only to an enabled curated
      // series. OFF offers are harmless drafts and can be saved with no works.
      if (enabled && mode === 'series') {
        if (artworkIds.length < 2) throw new Error('To enable a curated series, select at least two valid works.');
        if (minimum > artworkIds.length) throw new Error('The bundle minimum cannot exceed the number of selected works.');
      }

      // A disabled incomplete series has no active audience. Drop an incomplete
      // selection so it cannot later be mistaken for a one-work curated series.
      if (!enabled && mode === 'series' && artworkIds.length < 2) artworkIds = [];

      const startsAt = parseBundleDate(source.starts_at, 'Bundle start date');
      const endsAt = parseBundleDate(source.ends_at, 'Bundle end date');
      validateDateWindow(startsAt, endsAt, 'Bundle offer');
      if (artworkIds.length) {
        const { data: selected, error } = await supabase.from('paintings').select('id,category').in('id', artworkIds);
        if (error) throw error;
        if (!selected || selected.length !== artworkIds.length || selected.some((row) => (category === 'Photography' ? row.category !== 'Photography' : row.category === 'Photography'))) throw new Error('Every selected work must belong to the chosen category. Refresh and select again.');
      }
      const row = { name, category, minimum_quantity: minimum, discount_percent: percent, enabled, starts_at: startsAt, ends_at: endsAt, artwork_ids: artworkIds, availability_mode: availabilityMode, updated_at: new Date().toISOString() };
      const write = id
        ? await supabase.from('curated_bundle_discounts').update(row).eq('id', id).select('*').maybeSingle()
        : await supabase.from('curated_bundle_discounts').insert(row).select('*').single();
      if (write.error) throw write.error;
      if (!write.data) throw new Error(id ? 'The saved offer could not be found. Refresh the Host Vault and try again.' : 'The bundle offer was not returned after saving. Please try again.');
      return NextResponse.json({ ok: true, bundle: write.data, message: enabled ? 'Curated bundle discount saved and activated.' : 'Curated bundle offer saved OFF.' });
    }
    const patch = { updated_at: new Date().toISOString() };
    addCommonCommerceFields(patch, body);

    if (scope === 'global') {
      patch.id = 1;
      if (body.category === 'painting') {
        delete patch.discount_percent; delete patch.discount_enabled; delete patch.discount_starts_at; delete patch.discount_ends_at;
        for (let grade = 1; grade <= 5; grade += 1) delete patch[`host_profit_grade_${grade}`];
        if (body.discount_percent !== undefined) { const value = Number(body.discount_percent); if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Discount percentage must be between 0 and 100.'); patch.painting_discount_percent = value; }
        if (body.discount_enabled !== undefined) { if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the painting discount is ON or OFF.'); patch.painting_discount_enabled = body.discount_enabled; }
        if (body.discount_starts_at !== undefined) patch.painting_discount_starts_at = parseNullableDate(body.discount_starts_at, 'Painting discount start date');
        if (body.discount_ends_at !== undefined) patch.painting_discount_ends_at = parseNullableDate(body.discount_ends_at, 'Painting discount end date');
        patch.painting_discount_saved_at = new Date().toISOString();
        await saveSettingsRow(supabase, 'photography_global_settings', 'id', 1, patch);
        return NextResponse.json({ ok: true, message: 'Painting discount settings saved successfully.', saved_at: patch.painting_discount_saved_at });
      }
      const partnerTextFields = [
        ['support_phone', 24], ['secondary_support_phone', 24],
        ['photo_stop_partner_name', 100], ['photo_stop_partner_contact_name', 120], ['photo_stop_partner_email', 254], ['photo_stop_partner_phone', 20], ['photo_stop_partner_whatsapp', 20],
        ['photo_stop_partner_warehouse_address', 1000], ['photo_stop_partner_landmark', 120], ['photo_stop_partner_locality', 120], ['photo_stop_partner_city', 100], ['photo_stop_partner_state', 100], ['photo_stop_partner_pincode', 6], ['photo_stop_partner_pickup_instructions', 1500],
        ['grade_5_vendor_name', 100], ['grade_5_vendor_contact_name', 120], ['grade_5_bespoke_partner_email', 254], ['grade_5_vendor_phone', 20], ['grade_5_vendor_whatsapp', 20],
        ['grade_5_vendor_warehouse_address', 1000], ['grade_5_vendor_landmark', 120], ['grade_5_vendor_locality', 120], ['grade_5_vendor_city', 100], ['grade_5_vendor_state', 100], ['grade_5_vendor_pincode', 6], ['grade_5_vendor_pickup_instructions', 1500],
      ];
      for (const [key, max] of partnerTextFields) {
        if (body[key] === undefined) continue;
        let value = String(body[key] || '').trim();
        if (value.length > max) throw new Error(`${key.replaceAll('_', ' ')} is too long.`);
        if (key.endsWith('_email') && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error(`Enter a valid ${key.replaceAll('_', ' ')}.`);
        if (key === 'support_phone' || key === 'secondary_support_phone') {
          const local = normaliseIndianPhone(value);
          const normalizedLocal = key === 'support_phone' && !value ? '9748172985' : local;
          if (normalizedLocal && !/^[6-9]\d{9}$/.test(normalizedLocal)) throw new Error(`${key.replaceAll('_', ' ')} must be a valid 10-digit Indian mobile number.`);
          if (key === 'support_phone' && !normalizedLocal) throw new Error('Primary support phone must be a valid 10-digit Indian mobile number.');
          value = normalizedLocal ? `+91 ${normalizedLocal.slice(0, 5)} ${normalizedLocal.slice(5)}` : '';
        } else if (key.endsWith('_phone') || key.endsWith('_whatsapp')) {
          const normalized = value ? toIndianPhone91(value) : '';
          if (value && !normalized) throw new Error(`${key.replaceAll('_', ' ')} must be a valid 10-digit Indian mobile number.`);
          value = normalized;
        }
        if (key.endsWith('_pincode') && value && !/^\d{6}$/.test(value)) throw new Error(`${key.replaceAll('_', ' ')} must contain six digits.`);
        patch[key] = value;
      }
      if (body.occasion_banner_message !== undefined) {
        const message = String(body.occasion_banner_message || '').trim();
        if (message.length > 220) throw new Error('Occasion banner message must be 220 characters or fewer.');
        patch.occasion_banner_message = message;
      }
      if (body.occasion_banner_enabled !== undefined) {
        if (typeof body.occasion_banner_enabled !== 'boolean') throw new Error('Choose whether the Floating Occasion Announcement Banner is ON or OFF.');
        patch.occasion_banner_enabled = body.occasion_banner_enabled;
      }
      if (body.occasion_banner_scroll_duration_seconds !== undefined) {
        const duration = Number(body.occasion_banner_scroll_duration_seconds);
        if (![24, 14, 11, 7].includes(duration)) throw new Error('Choose a supported announcement banner scroll speed.');
        patch.occasion_banner_scroll_duration_seconds = duration;
      }
      if (body.occasion_banner_starts_at !== undefined) patch.occasion_banner_starts_at = parseNullableDate(body.occasion_banner_starts_at, 'Banner start date');
      if (body.occasion_banner_ends_at !== undefined) patch.occasion_banner_ends_at = parseNullableDate(body.occasion_banner_ends_at, 'Banner end date');
      if (body.occasion_banner_starts_at !== undefined || body.occasion_banner_ends_at !== undefined) {
        const { data: priorBanner, error: priorBannerError } = await supabase.from('photography_global_settings')
          .select('occasion_banner_starts_at,occasion_banner_ends_at').eq('id', 1).maybeSingle();
        if (priorBannerError) throw priorBannerError;
        const effectiveStart = patch.occasion_banner_starts_at !== undefined ? patch.occasion_banner_starts_at : priorBanner?.occasion_banner_starts_at ?? null;
        const effectiveEnd = patch.occasion_banner_ends_at !== undefined ? patch.occasion_banner_ends_at : priorBanner?.occasion_banner_ends_at ?? null;
        validateDateWindow(effectiveStart, effectiveEnd, 'Announcement banner');
      }
      for (const key of ['grade_5_small_retail_price', 'grade_5_large_retail_price', 'grade_5_vendor_cost']) {
        if (body[key] === undefined) continue;
        if (body[key] === null || body[key] === '') { patch[key] = null; continue; }
        const value = Number(body[key]);
        if (!Number.isFinite(value) || value < 0 || value > 100000000) throw new Error(`${key.replaceAll('_', ' ')} must be a non-negative amount.`);
        patch[key] = money(value);
      }
      if (body.grade_5_material_note !== undefined) { const note = String(body.grade_5_material_note || '').trim(); if (note.length > 1200) throw new Error('Sovereign material note is too long.'); patch.grade_5_material_note = note; }
      if (body.grade_5_prices_published !== undefined) {
        if (typeof body.grade_5_prices_published !== 'boolean') throw new Error('Choose whether Sovereign bespoke prices are announced or yet to be announced.');
        patch.grade_5_prices_published = body.grade_5_prices_published;
      }
      if (patch.grade_5_prices_published === true) {
        const { data: savedGrade5, error: savedGrade5Error } = await supabase.from('photography_global_settings')
          .select('grade_5_small_retail_price,grade_5_large_retail_price,grade_5_frame_finishes').eq('id', 1).maybeSingle();
        if (savedGrade5Error) throw savedGrade5Error;
        const small = Number(patch.grade_5_small_retail_price ?? savedGrade5?.grade_5_small_retail_price);
        const large = Number(patch.grade_5_large_retail_price ?? savedGrade5?.grade_5_large_retail_price);
        if (!Number.isFinite(small) || small <= 0 || !Number.isFinite(large) || large <= 0) throw new Error('Enter both final Sovereign bespoke prices before publishing them.');
        const finishes = Array.isArray(patch.grade_5_frame_finishes) ? patch.grade_5_frame_finishes : savedGrade5?.grade_5_frame_finishes;
        if (!Array.isArray(finishes) || finishes.length === 0) throw new Error('Add at least one approved Sovereign frame finish before publishing the edition.');
      }
      if (body.grade_5_frame_finishes !== undefined) {
        if (!Array.isArray(body.grade_5_frame_finishes) || body.grade_5_frame_finishes.length > 8 || body.grade_5_frame_finishes.some((item) => !/^[a-z0-9_-]{1,60}$/i.test(String(item?.id || '')) || !String(item?.name || '').trim() || !/^#[0-9a-f]{6}$/i.test(String(item?.color || '')))) throw new Error('Provide up to eight valid Sovereign frame finishes.');
        patch.grade_5_frame_finishes = body.grade_5_frame_finishes.map((item) => ({ id: String(item.id), name: String(item.name).slice(0, 80), color: String(item.color), ...(item.innerLip && /^#[0-9a-f]{6}$/i.test(item.innerLip) ? { innerLip: item.innerLip } : {}) }));
      }
      await saveSettingsRow(supabase, 'photography_global_settings', 'id', 1, patch);
      return NextResponse.json({ ok: true, message: 'Global discount settings saved.' });
    }

    if (body.pricing_update === true) {
      if (!['profit', 'retail'].includes(body.pricing_mode)) throw new Error('Choose either Host profit or final customer price as the pricing method.');
      const artistId = String(body.artist_id || '').trim();
      const paintingIds = Array.isArray(body.painting_ids) ? [...new Set(body.painting_ids.map((id) => String(id).trim()))] : [];
      if (!/^[0-9a-f-]{20,40}$/i.test(artistId)) throw new Error('Choose one Photographer before changing photography prices.');
      if (!paintingIds.length || paintingIds.length > 250 || paintingIds.some((id) => !/^[0-9a-f-]{20,40}$/i.test(id))) throw new Error('Choose one or more valid photographs belonging to the selected Photographer.');
      const [{ data: artist, error: artistError }, { data: selectedPaintings, error: artworkError }] = await Promise.all([
        supabase.from('artists').select('id,creator_role,grade_1_artist_fee,experience_years_15_plus').eq('id', artistId).maybeSingle(),
        supabase.from('paintings').select('id,artist_id,category').in('id', paintingIds),
      ]);
      if (artistError) throw artistError;
      if (artworkError) throw artworkError;
      if (!artist || artist.creator_role !== 'Photographer') throw new Error('The selected account is not a Photographer.');
      if (!selectedPaintings || selectedPaintings.length !== paintingIds.length || selectedPaintings.some((painting) => String(painting.artist_id) !== artistId || painting.category !== 'Photography')) {
        throw new Error('One or more selected photographs do not belong to this Photographer. Refresh the list and try again.');
      }
      const fee = validateGradeOneArtistFee(artist.grade_1_artist_fee ?? 1000, Boolean(artist.experience_years_15_plus));
      const packingCostsByGradeSize = body.packing_costs_by_grade_size && typeof body.packing_costs_by_grade_size === 'object' && !Array.isArray(body.packing_costs_by_grade_size) ? body.packing_costs_by_grade_size : {};
      for (const key of packingCostKeys) {
        const value = Number(packingCostsByGradeSize[key] ?? 0);
        if (!Number.isFinite(value) || value < 0 || value > 500000) throw new Error(`Packing cost for ${key.replace('_', ' · ').replace('x', ' × ')} must be between ₹0 and ₹5,00,000.`);
        packingCostsByGradeSize[key] = money(value);
      }
      const baseline = calculatePhotographyPricing(fee, { packingCostsByGradeSize });
      const priceValues = body.pricing_values && typeof body.pricing_values === 'object' ? body.pricing_values : {};
      const hostProfit = {};
      for (let grade = 1; grade <= 4; grade += 1) {
        const raw = priceValues[String(grade)] ?? priceValues[grade];
        const value = Number(raw);
        if (raw === undefined || raw === null || raw === '' || !Number.isFinite(value) || value < 0 || value > 10000000) {
          throw new Error(`Enter a valid ${body.pricing_mode === 'retail' ? 'customer price' : 'Host profit'} for Grade ${grade}.`);
        }
        const base = baseline.find((row) => row.grade === grade);
        const signatureSizeKey = signatureSizeKeys[grade];
        const signaturePacking = Number(packingCostsByGradeSize[`${grade}_${signatureSizeKey}`] || 0);
        const profit = body.pricing_mode === 'retail'
          ? money(value - Number(base.lab_cost) - signaturePacking - Number(base.artist_payout))
          : money(value);
        if (profit < 0) throw new Error(`Grade ${grade} customer price must cover the production cost and the Photographer's guaranteed payout.`);
        hostProfit[String(grade)] = profit;
      }
      const { data: updatedCount, error: pricingError } = await supabase.rpc('artiste_save_photography_pricing_v28', {
        p_artist_id: artistId,
        p_painting_ids: paintingIds,
        p_host_profit: hostProfit,
        p_packing_costs_by_grade_size: packingCostsByGradeSize,
      });
      if (pricingError) throw pricingError;
      return NextResponse.json({ ok: true, updated_count: Number(updatedCount || paintingIds.length), message: `Pricing saved for ${paintingIds.length} photograph(s).` });
    }

    const paintingId = String(body.painting_id || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'Choose a valid artwork.' }, { status: 400 });
    if (body.category === 'painting') {
      if (body.remove_discount_override === true) {
        const { error } = await supabase.from('painting_discount_settings').upsert({ painting_id: paintingId, discount_enabled: false, discount_percent: 0, discount_starts_at: null, discount_ends_at: null, updated_at: new Date().toISOString(), discount_saved_at: new Date().toISOString() }, { onConflict: 'painting_id' });
        if (error) throw error;
        return NextResponse.json({ ok: true, message: 'Individual painting discount reset to 0% and switched OFF.' });
      }
      const discountPatch = { painting_id: paintingId, updated_at: new Date().toISOString(), discount_saved_at: new Date().toISOString() };
      if (body.discount_percent !== undefined) { const value = Number(body.discount_percent); if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Discount percentage must be between 0 and 100.'); discountPatch.discount_percent = value; }
      if (body.discount_enabled !== undefined) { if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the painting discount is ON or OFF.'); discountPatch.discount_enabled = body.discount_enabled; }
      if (body.discount_starts_at !== undefined) discountPatch.discount_starts_at = parseNullableDate(body.discount_starts_at, 'Painting discount start date');
      if (body.discount_ends_at !== undefined) discountPatch.discount_ends_at = parseNullableDate(body.discount_ends_at, 'Painting discount end date');
      const { error } = await supabase.from('painting_discount_settings').upsert(discountPatch, { onConflict: 'painting_id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, message: 'Painting discount settings saved successfully.', saved_at: discountPatch.discount_saved_at });
    }
    patch.painting_id = paintingId;
    if (body.remove_discount_override === true) {
      patch.discount_enabled = false;
      patch.discount_percent = 0;
      patch.discount_starts_at = null;
      patch.discount_ends_at = null;
      patch.discount_saved_at = new Date().toISOString();
    }
    if (body.edition_release_mode_v23 !== undefined) {
      if (!['all', 'grade_3_only', 'collector_sovereign', 'sovereign_single'].includes(body.edition_release_mode_v23)) throw new Error('Choose a valid Version 23 edition release mode.');
      patch.edition_release_mode_v23 = body.edition_release_mode_v23;
    }
    if (body.edition_release_note_v23 !== undefined) patch.edition_release_note_v23 = String(body.edition_release_note_v23 || '').trim().slice(0, 500);
    if (body.released_grade_numbers_v24 !== undefined) {
      if (!Array.isArray(body.released_grade_numbers_v24) || body.released_grade_numbers_v24.some((value) => !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 5)) throw new Error('Select valid photography grades I–V.');
      patch.released_grade_numbers_v24 = [...new Set(body.released_grade_numbers_v24.map(Number))].sort((a,b) => a-b);
      patch.release_saved_at = new Date().toISOString();
    }
    if (body.edition_release_note_v24 !== undefined) patch.edition_release_note_v24 = String(body.edition_release_note_v24 || '').trim().slice(0, 500);
    await saveSettingsRow(supabase, 'photography_artwork_settings', 'painting_id', paintingId, patch);
    return NextResponse.json({ ok: true, message: 'Artwork collector settings saved.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save commerce settings.' }, { status: 400 });
  }
}
