"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Download, RefreshCw, ShieldCheck, Trash2, UserRound, Wallet, XCircle, FileText, Plus, Printer, X, Sparkles } from 'lucide-react';
import OwnerCommerceSettings from '@/components/OwnerCommerceSettings';
import { ArtisteLogoMark } from '@/components/ArtisteLogo';
import GaneshPartnerSettings from '@/components/GaneshPartnerSettings';
import MasterGradationController from '@/components/MasterGradationController';
import ArtworkProfitOverride from '@/components/ArtworkProfitOverride';
import { hostFetch } from '@/lib/host-fetch';

const money = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(v || 0));
const workspaceTabs = {
  'Fine-Art Photography': ['Photography Pricing & Releases'],
  'Original Paintings': ['Paintings'],
  'Host Engine & Operations': ['Packing & Dispatch Partners'],
  'Consolidated Discounts & Offers': ['Discounts & Offers'],
  'Orders, Artists & Vault Ledger': ['Orders', 'Artists', 'Founding Applications', 'Open Creative Entries', 'ACCOUNTS & LEDGER'],
};
const workspaceNames = Object.keys(workspaceTabs);
const dash = (v) => v || '—';

function parseIstDateTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  const legacyDoubleOffset = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\+05:30$/i);
  if (legacyDoubleOffset) {
    const legacyInstant = new Date(`${legacyDoubleOffset[1]}T${legacyDoubleOffset[2]}+05:30`);
    const normalized = new Date(legacyInstant.getTime() - (5.5 * 60 * 60 * 1000));
    return Number.isFinite(normalized.getTime()) ? normalized : null;
  }

  const zoneFree = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw);
  const parsed = new Date(zoneFree ? `${raw.replace(' ', 'T')}+05:30` : raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatIstDateTime(value) {
  const parsed = parseIstDateTime(value);
  return parsed ? parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
  }) : '—';
}

function formatPickupDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Awaiting real-time Shiprocket confirmation';
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const parsed = isoDate ? new Date(`${raw}T00:00:00Z`) : parseIstDateTime(raw);
  return parsed && Number.isFinite(parsed.getTime())
    ? parsed.toLocaleDateString('en-IN', { timeZone: isoDate ? 'UTC' : 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
    : raw;
}

function isLocalCollection(shipment = {}) {
  return Number(shipment.courier_id) < 0 || /local delivery|studio pickup|studio collection/i.test(String(shipment.shipment_status || ''));
}

function expectedPickupWindow(shipment = {}) {
  return isLocalCollection(shipment) ? 'Appointment-based' : '10:00 AM – 6:00 PM IST';
}

function expectedPickupDate(shipment = {}) {
  return isLocalCollection(shipment) ? 'Not applicable — arranged by appointment' : formatPickupDate(shipment.pickup_scheduled_date);
}

function estimatedDeliveryLabel(shipment = {}) {
  return shipment.edd ? formatPickupDate(shipment.edd) : 'Awaiting real-time Shiprocket confirmation';
}

function isShiprocketCancelled(shipment = {}) {
  const status = `${shipment.tracking_status || ''} ${shipment.shipment_status || ''}`;
  const note = `${shipment.dispatch_note || ''} ${shipment.shipment_note || ''}`;
  return /cancelled|canceled/i.test(status) || /previous shipment cancelled in shiprocket/i.test(note);
}

const roleName = (value) => value === 'Photographer' ? 'Photographer' : 'Artist';
const roleRate = (_value, isFoundingArtist = false) => isFoundingArtist ? 0.20 : 0.25;
const csv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
const payoutEligibleAt = (row) => {
  const delivered = row?.delivered_at ? new Date(row.delivered_at).getTime() : NaN;
  const recorded = row?.payout_available_at ? new Date(row.payout_available_at).getTime() : 0;
  return Number.isFinite(delivered) ? Math.max(delivered + 72 * 60 * 60 * 1000, Number.isFinite(recorded) ? recorded : 0) : Infinity;
};
const payoutIsEligible = (row) => Date.now() >= payoutEligibleAt(row);

function makeAccountingVoucherRows(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    const voucher = entry.voucher || {};
    const key = voucher.id || entry.voucher_id || entry.id;
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: key,
        date: voucher.voucher_date || entry.created_at || '',
        voucherNo: voucher.voucher_no || `VCH-${String(voucher.id || key).slice(0, 8).toUpperCase()}`,
        particulars: voucher.description || entry.description || 'Automated accounting entry',
        reference: voucher.reference || '',
        debits: [],
        credits: [],
        debitTotal: 0,
        creditTotal: 0,
      });
    }
    const row = grouped.get(key);
    const account = entry.ledger
      ? `${entry.ledger.ledger_code || ''} · ${entry.ledger.ledger_name || 'Ledger'}`.trim()
      : 'Ledger';
    const debit = Number(entry.debit || 0);
    const credit = Number(entry.credit || 0);
    if (debit > 0) {
      row.debits.push({ account, amount: debit });
      row.debitTotal += debit;
    }
    if (credit > 0) {
      row.credits.push({ account, amount: credit });
      row.creditTotal += credit;
    }
  }
  return Array.from(grouped.values()).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

const LEGACY_AGREEMENT_TEXTS = {
  original_work: 'I confirm that every submitted artwork is 100% original work created by me and that I hold the rights to sell it.',
  commission_and_payout: 'I agree to the 75% Painter / 25% Platform split, or the 80% Painter / 20% Platform split if I am approved as a Founding Painter, and understand payout is released 72 hours after courier delivery is marked Delivered.',
  secure_packing: 'I agree to securely pack each sold artwork and make it ready for courier pickup within 72 hours of order confirmation.',
  promotion_permission: 'I permit Artiste™ to use approved artwork photos and promotional / behind-the-scenes clips to market my work.'
};

function applicationAgreementText(application, key) {
  if (key === 'commission_and_payout' && application?.creator_role === 'Photographer') return 'I agree to Artiste™’s published grade-based artist fee and understand payout is released 72 hours after courier delivery is marked Delivered.';
  return application?.agreement_texts?.[key] || (application?.agreements?.[key] ? LEGACY_AGREEMENT_TEXTS[key] : 'Consent text not recorded');
}

function makeAccountsLedger(payouts, orders, artists) {
  const orderMap = new Map(orders.map((order) => [order.id, order]));
  const artistMap = new Map(artists.map((artist) => [artist.id, artist]));
  return payouts.map((row) => {
    const order = orderMap.get(row.order_id) || {};
    const creator = artistMap.get(row.artist_id) || {};
    const creatorRole = row.creator_role || creator.creator_role || 'Painter';
    const matchedItems = (Array.isArray(order.items) ? order.items : []).filter((item) =>
      String(item.artist_id || '') === String(row.artist_id || '') ||
      (!item.artist_id && String(item.artist_name || '').trim().toLowerCase() === String(row.artist_name || '').trim().toLowerCase())
    );
    const shipmentMatches = (order.shipments || []).filter((shipment) => String(shipment.artist_id || '') === String(row.artist_id || ''));
    const courierCost = shipmentMatches.reduce((total, shipment) => total + Number(shipment.shipping_amount || 0), 0) ||
      ((orderPayoutCount(payouts, row.order_id) === 1) ? Number(order.courier_cost || 0) : 0);
    const isPhotographer = creatorRole === 'Photographer';
    const commissionRate = isPhotographer ? 0 : Number(row.commission_rate ?? roleRate(creatorRole, creator.is_founding_artist));
    const photographyPayoutFallback = matchedItems.reduce((sum, item) => sum + Number(item.artist_payout ?? item.photography_artist_fee ?? 0), 0);
    return {
      ...row,
      order,
      creator,
      creator_role: creatorRole,
      commission_rate: commissionRate,
      platform_fee: isPhotographer ? 0 : Number(row.platform_fee ?? (Number(row.gross_amount || 0) * commissionRate)),
      artist_payout: Number(row.artist_payout ?? (isPhotographer ? photographyPayoutFallback : Number(row.gross_amount || 0) * (1 - commissionRate))),
      order_date: order.paid_at || order.created_at || row.created_at,
      item_title: matchedItems.map((item) => item.title || item.painting_title).filter(Boolean).join(', ') || 'Artwork',
      courier_cost: courierCost,
    };
  });
}

function orderPayoutCount(payouts, orderId) {
  return payouts.filter((entry) => entry.order_id === orderId).length;
}

export default function AdminDashboard() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState('Fine-Art Photography');
  const [tab, setTab] = useState('Photography Pricing & Releases');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [paintings, setPaintings] = useState([]);
  const [artists, setArtists] = useState([]);
  const [orders, setOrders] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [foundingApplications, setFoundingApplications] = useState([]);
  const [approvedApplications, setApprovedApplications] = useState([]);
  const [creativeEntries, setCreativeEntries] = useState([]);
  const [creativeEntryFilter, setCreativeEntryFilter] = useState('all');
  const [creativeEntriesLoading, setCreativeEntriesLoading] = useState(false);
  const [coaPreviewBusy, setCoaPreviewBusy] = useState(false);
  const [cropIsolationBusy, setCropIsolationBusy] = useState(false);
  const cropIsolationLockRef = useRef(false);
  const [accountingLedgers, setAccountingLedgers] = useState([]);
  const [accountingEntries, setAccountingEntries] = useState([]);
  const [payoutModalRow, setPayoutModalRow] = useState(null);
  const [packerBusyId, setPackerBusyId] = useState('');
  const [retryBusyId, setRetryBusyId] = useState('');
  const [pickupBusyId, setPickupBusyId] = useState('');
  const [trackingSyncBusyId, setTrackingSyncBusyId] = useState('');
  const [packerPartner, setPackerPartner] = useState({});
  const [payoutPayment, setPayoutPayment] = useState({ amount: '', utr: '', proof: null });
  const [mentorUtrById, setMentorUtrById] = useState({});
  const [ledgerForm, setLedgerForm] = useState({ ledger_code: '', ledger_name: '', ledger_type: 'asset', description: '' });
  const [showLedgerCreator, setShowLedgerCreator] = useState(false);
  const [accountingReport, setAccountingReport] = useState('trial-balance');
  const [originalPaintingsFilter, setOriginalPaintingsFilter] = useState('Listed Paintings');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const request = useCallback(async (url, options = {}) => {
    const res = await hostFetch(url, { cache: 'no-store', ...options });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }, []);

  async function isolateExistingPaintingBackgrounds() {
    if (cropIsolationLockRef.current || cropIsolationBusy) return;

    const pending = originalPaintings.filter((painting) => !painting.clean_crop_box);
    if (!pending.length) {
      setNotice('All original paintings already have saved AI crop coordinates.');
      setError('');
      return;
    }

    cropIsolationLockRef.current = true;
    setCropIsolationBusy(true);
    setError('');
    setNotice('');

    let completed = 0;
    let failed = 0;
    let firstError = '';
    const batchSize = 1;

    try {
      for (let index = 0; index < pending.length; index += batchSize) {
        const chunk = pending.slice(index, index + batchSize);

        await Promise.all(chunk.map(async (painting) => {
          try {
            await request('/api/paintings/detect-artwork-box', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ paintingId: painting.id }),
            });
            completed += 1;
          } catch (isolationError) {
            failed += 1;
            if (!firstError) firstError = isolationError?.message || 'Unknown error';
            console.warn(`AI isolation failed for painting ${painting.id}:`, isolationError?.message || isolationError);
          }
        }));

        setNotice(`Isolating paintings… ${completed + failed} / ${pending.length} (${completed} saved)`);
                if (index + batchSize < pending.length) {
          await new Promise((resolve) => window.setTimeout(resolve, 4500));
        }

      }
    } catch (isolationRunError) {
      failed += Math.max(0, pending.length - completed - failed);
      if (!firstError) firstError = isolationRunError?.message || 'Unknown error';
    } finally {
      cropIsolationLockRef.current = false;
      setCropIsolationBusy(false);
      setNotice(`AI artwork isolation finished: ${completed} saved, ${failed} failed, across ${pending.length} existing painting(s).${firstError ? ` Reason: ${firstError}` : ''}`);
      setRefreshVersion((version) => version + 1);
    }
  }

  function sendPackerWhatsApp(order) {
    if (!order?.id) return;
    const phoneDigits = String(packerPartner.whatsapp || packerPartner.phone || '').replace(/\D/g, '').replace(/^0+/, '');
    const recipient = phoneDigits.startsWith('91') ? phoneDigits : (phoneDigits.length === 10 ? `91${phoneDigits}` : '');
    if (!recipient) {
      setError('Save a valid Ganesh WhatsApp number in Host Vault → Ganesh Partner Settings first.');
      return;
    }
    const items = Array.isArray(order.items) ? order.items.filter((item) => item.packing_mode === 'partner' && item.category !== 'Photography' && item.print_lab_managed !== true) : [];
    const shipments = Array.isArray(order.shipments) ? order.shipments : [];
    const courier = shipments.filter((row) => items.some((item) => (row.items || []).some((entry) => String(entry.id) === String(item.id))));
    const message = [
      'Artiste™ — Ganesh Packers & Movers dispatch coordination',
      `Order: ${order.merchant_order_ref || order.id}`,
      `Order date: ${new Date(order.paid_at || order.created_at || Date.now()).toLocaleString('en-IN')}`,
      `Painter artwork(s): ${items.map((item) => `${item.title || 'Painting'} (${item.medium || 'Medium not recorded'}; ${item.dimensions || 'Dimensions not recorded'})`).join('; ') || 'See attached order details'}`,
      `Collector: ${order.customer_name || order.buyer_name || 'Not recorded'}`,
      `Collector phone: ${order.customer_phone || order.buyer_phone || 'Not recorded'}`,
      `Delivery address: ${[order.shipping_address || order.buyer_address, order.landmark, order.locality, order.city, order.state, order.pincode || order.buyer_pincode].filter(Boolean).join(', ')}`,
      `Selected courier / AWB: ${courier.map((row) => `${row.courier_name || 'Courier'} · ${row.awb_code || 'AWB pending'}`).join('; ') || 'Refer Host Vault order record'}`,
      'Please complete archival protective packing and make all parcels ready for courier pickup within 72 hours of order confirmation. Please confirm packed parcel dimensions, weight and readiness here.',
    ].join('\n');
    window.open(`https://wa.me/${recipient}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
    setNotice('WhatsApp opened with the Ganesh dispatch message. Send it from your WhatsApp account.');
  }

  async function triggerPickupAndLabel(order, shipment) {
    const key = `${order?.id || ''}:${shipment?.id || ''}`;
    if (!order?.id || !shipment?.id || pickupBusyId) return;
    setPickupBusyId(key);
    setError('');
    setNotice('');
    try {
      const result = await request('/api/shipping/schedule-pickup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id, shipmentId: shipment.id }),
      });
      setNotice(result.shipping_label_url
        ? `Courier pickup is scheduled for ${result.courier_name || 'the assigned courier'} · AWB ${result.awb_code || 'recorded'}. The label is available in this order row.`
        : `Courier pickup is scheduled for ${result.courier_name || 'the assigned courier'} · AWB ${result.awb_code || 'recorded'}. Shiprocket has not returned a printable label URL yet.`);
      await load();
    } catch (dispatchError) {
      setError(dispatchError.message || 'Could not trigger the Shiprocket pickup / label.');
    } finally {
      setPickupBusyId('');
    }
  }

  async function syncHostShipment(order, shipment) {
    const shipmentId = String(shipment?.id || '').trim();
    if (!order?.id || !shipmentId || (!shipment?.awb_code && !shipment?.shiprocket_order_id) || trackingSyncBusyId) return;
    setTrackingSyncBusyId(shipmentId);
    setError('');
    setNotice('');
    try {
      const result = await request('/api/shipping/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id, shipmentId }),
      });
      setNotice(`Live Shiprocket status refreshed: ${result.tracking_status || result.fulfillment_status || 'Updated'}.`);
      await load();
    } catch (syncError) {
      setError(syncError.message || 'Could not refresh live Shiprocket status.');
    } finally {
      setTrackingSyncBusyId('');
    }
  }

  async function retryOrderEmailsAndAwb(order) {
    if (!order?.id || retryBusyId) return;
    setRetryBusyId(order.id);
    setError('');
    setNotice('');
    try {
      const result = await request(`/api/owner/orders/${order.id}/retry`, { method: 'POST' });
      setNotice(result.message || 'Resend and shipment retry completed.');
      await load();
    } catch (retryError) {
      setError(retryError.message || 'Could not retry the order emails or AWB.');
    } finally {
      setRetryBusyId('');
    }
  }

  async function generateSampleCoaPreview() {
    if (coaPreviewBusy) return;
    const previewWindow = window.open('about:blank', '_blank');
    setCoaPreviewBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await hostFetch('/api/owner/coa-preview', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        throw new Error(failure.error || 'Could not generate the generic COA layout preview.');
      }
      const blob = await response.blob();
      if (!blob.size || !String(blob.type || '').includes('pdf')) throw new Error('The COA preview response was not a valid PDF.');
      const url = URL.createObjectURL(blob);
      if (previewWindow && !previewWindow.closed) previewWindow.location.href = url;
      else window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setNotice('Generic A5 layout-only preview generated. It contains placeholder data and is NOT the selected artwork COA. Use the Exact Artwork & Material Test to generate an artwork-specific certificate.');
    } catch (previewError) {
      if (previewWindow && !previewWindow.closed) previewWindow.close();
      setError(previewError.message || 'Could not generate the generic COA layout preview.');
    } finally {
      setCoaPreviewBusy(false);
    }
  }

  const load = useCallback(async () => {
    const [p, o, fa, ac, ganesh] = await Promise.all([
      request('/api/admin/paintings'),
      request('/api/admin/overview'),
      request('/api/admin/artist-applications'),
      request('/api/owner/accounting').catch(() => ({ ledgers: [], entries: [] })),
      request('/api/owner/packer-dispatch').catch(() => ({ partner: {} }))
    ]);
    setPackerPartner(ganesh.partner || {});
    setFoundingApplications(fa.applications || []);
    setApprovedApplications(fa.approvedApplications || []);
    setAccountingLedgers(ac.ledgers || []);
    setAccountingEntries(ac.entries || []);
    setPaintings(p.paintings || []);
    setArtists(o.artists || []);
    setOrders(o.orders || []);
    setPayouts(o.payouts || []);
  }, [request]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  useEffect(() => {
    let active = true;
    const refreshLivePayouts = async () => {
      try {
        const response = await hostFetch('/api/admin/overview', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (active && response.ok) {
          setOrders(data.orders || []);
          setPayouts(data.payouts || []);
        }
      } catch {}
    };
    const timer = setInterval(refreshLivePayouts, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  async function refreshVault() {
    if (refreshing) return;
    setRefreshing(true);
    setError('');
    setNotice('');
    try {
      await load();
      setRefreshVersion((value) => value + 1);
      setNotice('Updated');
    } catch (refreshError) {
      setError(refreshError.message || 'Could not refresh the Host Vault.');
    } finally {
      setRefreshing(false);
    }
  }

  function chooseWorkspace(nextWorkspace) {
    setWorkspace(nextWorkspace);
    setTab(workspaceTabs[nextWorkspace]?.[0] || 'Photography Pricing & Releases');
  }

  useEffect(() => {
    let active = true;
    const refreshPending = async () => {
      try {
        const response = await hostFetch('/api/admin/artist-applications', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (active && response.ok) {
          setFoundingApplications(data.applications || []);
          setApprovedApplications(data.approvedApplications || []);
        }
      } catch {}
    };
    const timer = setInterval(refreshPending, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const refreshAccounting = async () => {
      try {
        const response = await hostFetch('/api/owner/accounting', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (active && response.ok) {
          setAccountingLedgers(data.ledgers || []);
          setAccountingEntries(data.entries || []);
        }
      } catch {}
    };
    const refreshOnExpense = () => refreshAccounting();
    window.addEventListener('artiste:accounting-refresh', refreshOnExpense);
    refreshAccounting();
    const timer = setInterval(refreshAccounting, 30000);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('artiste:accounting-refresh', refreshOnExpense);
    };
  }, []);

  useEffect(() => {
    if (tab !== 'Open Creative Entries') return;
    let active = true;
    setCreativeEntriesLoading(true);
    request(`/api/creative-entries?status=${encodeURIComponent(creativeEntryFilter)}`)
      .then((data) => {
        if (active) setCreativeEntries(data.entries || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setCreativeEntriesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, creativeEntryFilter, request]);

  async function updateCreativeEntry(id, status) {
    try {
      const result = await request('/api/creative-entries', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status })
      });
      setCreativeEntries((current) => current.map((entry) => entry.id === id ? result.entry : entry));
      setNotice('Creative entry status updated.');
    } catch (updateError) {
      setError(updateError.message);
    }
  }

  const accountsLedger = makeAccountsLedger(payouts, orders, artists);
  const accountingVoucherRows = makeAccountingVoucherRows(accountingEntries);
  const foundingSlotsFilled = artists.filter((artist) => Boolean(artist.is_founding_artist)).length;
  const paintingArtists = artists.filter((artist) => artist.creator_role !== 'Photographer');
  const collectivePainters = paintingArtists.filter((artist) => String(artist.organization_name || '').trim() === 'Art O Adda').length;
  const independentPainters = paintingArtists.filter((artist) => String(artist.organization_name || '').trim() !== 'Art O Adda');
  const foundingPainters = independentPainters.filter((artist) => Boolean(artist.is_founding_artist)).length;
  const standardPainters = Math.max(0, independentPainters.length - foundingPainters);

  const totalSales = orders
    .filter((order) => order.is_test_order !== true && String(order.status || '').toLowerCase() === 'paid')
    .reduce((sum, order) => sum + Number(order.total_amount ?? (order.amount_paise != null ? Number(order.amount_paise) / 100 : (order.artwork_price || 0))), 0);

  const pendingArtistPayouts = payouts.reduce((sum, row) => {
    const alreadyPaid = Number(row.payout_paid_amount || 0) || (['Paid', 'paid'].includes(String(row.payout_status || '')) ? Number(row.artist_payout || 0) : 0);
    return sum + Math.max(0, Number(row.artist_payout || 0) - alreadyPaid);
  }, 0);

  const payoutAlreadyPaid = (row) => Number(row.payout_paid_amount || 0) || (['Paid', 'paid'].includes(String(row.payout_status || '')) ? Number(row.artist_payout || 0) : 0);
  const payoutRemaining = (row) => Math.max(0, Number(row.artist_payout || 0) - payoutAlreadyPaid(row));
  const payoutStatusLabel = (row) => {
    const remaining = payoutRemaining(row);
    if (remaining <= 0) return 'Paid';
    if (payoutAlreadyPaid(row) > 0) return `Part-Paid · ${money(remaining)} Pending`;
    return 'Pending';
  };

  const weeklyCutoff = Date.now() - (7 * 24 * 60 * 60 * 1000);
  const weeklyOrders = orders.filter((order) => {
    if (order.is_test_order === true || String(order.status || '').toLowerCase() !== 'paid') return false;
    const paidAt = new Date(order.paid_at || order.created_at || 0).getTime();
    return Number.isFinite(paidAt) && paidAt >= weeklyCutoff;
  });
  const weeklyOrderIds = new Set(weeklyOrders.map((order) => String(order.id)));
  const weeklyPayouts = payouts.filter((row) => weeklyOrderIds.has(String(row.order_id)));
  const weeklySales = weeklyOrders.reduce((sum, order) => sum + Number(order.total_amount ?? (order.amount_paise != null ? Number(order.amount_paise) / 100 : (order.artwork_price || 0))), 0);
  const weeklyArtistOwed = weeklyPayouts.reduce((sum, row) => sum + Number(row.artist_payout || 0), 0);
  const weeklyArtistPaid = weeklyPayouts.reduce((sum, row) => sum + payoutAlreadyPaid(row), 0);
  const weeklyMentorRows = weeklyPayouts.filter((row) => String(row.organization_name || '').trim() === 'Art O Adda');
  const weeklyMentorOwed = weeklyMentorRows.reduce((sum, row) => sum + Number(row.organization_fee || 0), 0);
  const weeklyMentorPaid = weeklyMentorRows.reduce((sum, row) => sum + (Number(row.organization_paid_amount || 0) || (String(row.organization_payout_status || '').toLowerCase() === 'paid' ? Number(row.organization_fee || 0) : 0)), 0);
  const weeklyPhotographyHostEarnings = weeklyOrders.reduce((sum, order) => sum + (Array.isArray(order.items) ? order.items.reduce((itemSum, item) => itemSum + Number(item.photography_host_profit || 0), 0) : 0), 0);
  const weeklyArtisteNetEarnings = weeklyPayouts.reduce((sum, row) => sum + Number(row.platform_fee || 0), 0) + weeklyPhotographyHostEarnings;

  function downloadAccountsCsv() {
    const headers = ['Order ID', 'Date', 'Item Title', 'Creator Name', 'Creator Role', 'Gross Sale INR', 'Courier Cost INR', 'Platform Commission INR', 'Commission Rate', 'Net Creator Payout INR', 'Payout Status'];
    const rows = accountsLedger.map((row) => [row.order_ref || row.order_id, row.order_date, row.item_title, row.artist_name || row.creator?.artist_name, row.creator_role, row.gross_amount, row.courier_cost, row.platform_fee, row.creator_role === 'Photographer' ? 'Fixed Grade I–V artist payout' : `${((1 - row.commission_rate) * 100).toFixed(0)}% Painter share`, row.artist_payout, row.payout_status || 'Pending']);
    const content = [headers, ...rows].map((line) => line.map(csv).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `artiste-accounts-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function logout() {
    await hostFetch('/api/admin/logout', { method: 'POST', credentials: 'include', cache: 'no-store' });
    window.dispatchEvent(new Event('artiste:admin-session'));
    router.refresh();
  }

  async function updatePainting(p, patch) {
    setBusy(true);
    setError('');
    try {
      await request(`/api/admin/paintings/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function deletePainting(p) {
    if (!confirm(`Delete “${p.title}”?`)) return;
    setBusy(true);
    try {
      await request(`/api/admin/paintings/${p.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateArtist(a, patch) {
    setBusy(true);
    try {
      await request(`/api/admin/artists/${a.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteArtist(a) {
    if (!confirm(`Delete Artist ${a.artist_name} and their artworks?`)) return;
    setBusy(true);
    try {
      await request(`/api/admin/artists/${a.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function openPayoutModal(row) {
    setPayoutModalRow(row);
    setPayoutPayment({ amount: String(payoutRemaining(row).toFixed(2)), utr: '', proof: null });
    setError('');
  }

  async function submitPayoutPayment(event) {
    event.preventDefault();
    if (!payoutModalRow) return;
    if (!payoutPayment.proof) {
      setError('Attach the mandatory payment proof photo or receipt.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = new FormData();
      body.set('payout_id', payoutModalRow.id);
      body.set('amount_paid', payoutPayment.amount);
      body.set('utr', payoutPayment.utr);
      body.set('proof', payoutPayment.proof);
      const result = await request('/api/owner/payout-proof', { method: 'POST', body });
      setNotice(result.message || 'Payment recorded.');
      setPayoutModalRow(null);
      setPayoutPayment({ amount: '', utr: '', proof: null });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function markMentorPayoutPaid(row) {
    if (!row?.id || String(row.organization_name || '').trim() !== 'Art O Adda') return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request('/api/owner/art-o-adda-mentor-payout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payout_id: row.id, utr: mentorUtrById[row.id] ?? row.organization_utr ?? '' }),
      });
      setNotice(result.message || 'Art O Adda mentor share marked as paid.');
      await load();
    } catch (mentorPayoutError) {
      setError(mentorPayoutError.message || 'Could not mark the mentor share as paid.');
    } finally {
      setBusy(false);
    }
  }

  function renderMentorPayoutAction(row) {
    if (String(row?.organization_name || '').trim() !== 'Art O Adda') return null;
    const isPaid = String(row.organization_payout_status || '').toLowerCase() === 'paid';
    return (
      <div className="mt-2 min-w-[220px] rounded-lg border border-[#D5C5AA] bg-white/70 p-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-[#795629]">Mentor 15% Share · {money(row.organization_fee)}</p>
        {isPaid ? (
          <>
            <span className="mt-1 inline-flex rounded-full bg-green-100 px-2.5 py-1 text-[10px] font-semibold text-green-800">Received / Paid</span>
            <small className="mt-1 block text-[10px] text-muted">Paid {money(row.organization_paid_amount)} · {row.organization_paid_at ? new Date(row.organization_paid_at).toLocaleString('en-IN') : 'Date unavailable'}</small>
            {row.organization_utr && <small className="block break-all text-[10px] text-muted">UTR: {row.organization_utr}</small>}
          </>
        ) : (
          <>
            <input
              className="field mt-2 py-2 text-xs"
              maxLength={200}
              value={mentorUtrById[row.id] ?? row.organization_utr ?? ''}
              onChange={(event) => setMentorUtrById((current) => ({ ...current, [row.id]: event.target.value }))}
              placeholder="Mentor transfer UTR (optional)"
              aria-label={`Mentor share UTR for ${row.order_ref || row.id}`}
            />
            <button type="button" disabled={busy} onClick={() => markMentorPayoutPaid(row)} className="action-btn mt-2 w-full">
              {busy ? 'Saving…' : 'Mark Mentor 15% Share Paid'}
            </button>
          </>
        )}
      </div>
    );
  }

  async function createCustomLedger(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('/api/owner/accounting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_ledger', ...ledgerForm })
      });
      setLedgerForm({ ledger_code: '', ledger_name: '', ledger_type: 'asset', description: '' });
      setShowLedgerCreator(false);
      setNotice('Custom ledger created.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function downloadAccountingCsv() {
    const headers = ['Date', 'Voucher No.', 'Particulars', 'Debit (Dr) Accounts', 'Debit (Dr) Amount INR', 'Credit (Cr) Accounts', 'Credit (Cr) Amount INR'];
    const rows = accountingVoucherRows.map((row) => [row.date, row.voucherNo, row.particulars, row.debits.map((line) => line.account).join(' | '), row.debitTotal, row.credits.map((line) => line.account).join(' | '), row.creditTotal]);
    const content = [headers, ...rows].map((line) => line.map(csv).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `artiste-accounting-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function ledgerBalances() {
    return accountingLedgers.map((ledger) => {
      const relevant = accountingEntries.filter((entry) => entry.ledger_id === ledger.id);
      const debit = relevant.reduce((sum, entry) => sum + Number(entry.debit || 0), 0);
      const credit = relevant.reduce((sum, entry) => sum + Number(entry.credit || 0), 0);
      const balance = ['asset', 'expense'].includes(ledger.ledger_type) ? debit - credit : credit - debit;
      return { ...ledger, debit, credit, balance };
    });
  }

  function statementNetProfit(balances = ledgerBalances()) {
    const income = balances.filter((ledger) => ledger.ledger_type === 'income').reduce((sum, ledger) => sum + ledger.balance, 0);
    const expenses = balances.filter((ledger) => ledger.ledger_type === 'expense').reduce((sum, ledger) => sum + ledger.balance, 0);
    return income - expenses;
  }

  function downloadFinancialStatementCsv() {
    const balances = ledgerBalances();
    let headers = [];
    let rows = [];
    if (accountingReport === 'trial-balance') {
      headers = ['Ledger Code', 'Ledger Name', 'Account Type', 'Total Debit INR', 'Total Credit INR', 'Closing Balance INR'];
      rows = balances.map((ledger) => [ledger.ledger_code, ledger.ledger_name, ledger.ledger_type, ledger.debit, ledger.credit, ledger.balance]);
      rows.push(['TOTAL', '', '', balances.reduce((sum, ledger) => sum + ledger.debit, 0), balances.reduce((sum, ledger) => sum + ledger.credit, 0), '']);
    } else if (accountingReport === 'profit-loss') {
      headers = ['Section', 'Ledger Code', 'Ledger Name', 'Amount INR'];
      rows = balances.filter((ledger) => ['income', 'expense'].includes(ledger.ledger_type)).map((ledger) => [ledger.ledger_type, ledger.ledger_code, ledger.ledger_name, ledger.balance]);
      rows.push(['Net profit / (loss)', '', '', statementNetProfit(balances)]);
    } else {
      headers = ['Section', 'Ledger Code', 'Ledger Name', 'Amount INR'];
      rows = balances.filter((ledger) => ['asset', 'liability', 'equity'].includes(ledger.ledger_type)).map((ledger) => [ledger.ledger_type, ledger.ledger_code, ledger.ledger_name, ledger.balance]);
      rows.push(['Equity', '', 'Current earnings', statementNetProfit(balances)]);
    }
    const content = [headers, ...rows].map((line) => line.map(csv).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `artiste-${accountingReport}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function reviewFoundingApplication(application, decision) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request('/api/admin/artist-applications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: application.id, decision })
      });
      setNotice(result.message || 'Application updated.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const originalPaintings = (paintings || []).filter((painting) =>
    String(painting.category || '').toLowerCase() !== 'photography' &&
    String(painting.creator_role || '').toLowerCase() !== 'photographer' &&
    painting.print_lab_managed !== true
  );
  const paintingIsSold = (painting) => painting.is_sold === true || Number(painting.stock_quantity ?? (painting.is_sold ? 0 : 1)) <= 0;
  const listedOriginalPaintings = originalPaintings.filter((painting) => !paintingIsSold(painting) && painting.is_approved === true);
  const soldOriginalPaintings = originalPaintings.filter(paintingIsSold);
  const visibleOriginalPaintings = originalPaintingsFilter === 'Sold Paintings'
    ? soldOriginalPaintings
    : originalPaintingsFilter === 'All'
      ? originalPaintings
      : listedOriginalPaintings;

  const paintingProfitContext = (painting) => {
    const artist = artists.find((row) => String(row.id) === String(painting.artist_id));
    const baseArtistPrice = Number(painting.price || 0);
    const commissionRate = Number(artist?.commission_rate ?? (artist?.is_founding_artist ? 0.20 : 0.25));
    return { type: 'painting', baseArtistPrice, artistPayout: baseArtistPrice * (1 - commissionRate), vendorCost: 0, commissionRate, standardMarkup: 0 };
  };

  const collectiveArtists = artists.filter((artist) => String(artist.organization_name || '') === 'Art O Adda');
  const soloArtists = artists.filter((artist) => String(artist.organization_name || '') !== 'Art O Adda');

  const renderArtistCard = (a) => (
    <article key={a.id} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
      <div className="flex gap-4">
        <img src={a.avatar_url || a.profile_photo_url} alt={a.artist_name} className="h-20 w-20 rounded-full object-cover"/>
        <div className="min-w-0">
          <h3 className="font-display text-2xl">{a.artist_name}</h3>
          <p className="text-[10px] font-bold uppercase tracking-widest text-clay">{roleName(a.creator_role)} · {a.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio'}</p>
          {String(a.organization_name || '') === 'Art O Adda' && <span className="mt-1 inline-flex rounded-full border border-[#B88746]/50 bg-[#F2E5D1] px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-[#795629]">Art O Adda Collective · Kolkata</span>}
          <p className="text-xs text-muted">{a.city}, {a.state} · {a.is_suspended ? 'Suspended' : a.is_approved ? 'Active' : 'Completing setup'}</p>
          <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-clay">{a.creator_role === 'Photographer' ? 'Photographer · guaranteed Grade I–V fixed payouts' : String(a.organization_name || '').trim() === 'Art O Adda' ? 'Art O Adda Painter · 70% artist / 30% platform & collective' : (a.is_founding_artist ? 'Founding Painter · 80% artist / 20% platform' : 'Painter · 75% artist / 25% platform')}</p>
          <p className="mt-2 text-sm">{a.bio}</p>
          <p className="mt-2 break-all text-xs text-muted">{a.email}</p>
        </div>
      </div>
      <div className="mt-4 rounded-xl bg-[#F9F4EA] p-3 text-xs leading-5">
        <b>Pickup / dispatch details</b><br/>
        {dash(a.pickup_contact_name)} · {dash(a.pickup_phone)}<br/>
        {dash(a.pickup_address)}, {dash(a.pickup_landmark)}, {dash(a.pickup_locality)}, {dash(a.city)}, {dash(a.state)} – {dash(a.pickup_pincode)}<br/>
        Shiprocket pickup location: {dash(a.pickup_location)}
      </div>
      <div className="mt-3 rounded-xl border border-[#eee6db] p-3 text-xs leading-5">
        <b>Verified payout details</b><br/>
        {a.payout_account?.verified_at ? 'IFSC verified' : 'Not verified'} · {dash(a.payout_account?.account_holder_name)}<br/>
        A/c {dash(a.payout_account?.bank_account_number || a.payout_account?.bank_account_number_masked)} · {dash(a.payout_account?.ifsc_code)}<br/>
        {dash(a.payout_account?.bank_name)} · {dash(a.payout_account?.branch_name)}<br/>
        UPI: {dash(a.payout_account?.upi_id)}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button disabled={busy} className="action-btn" onClick={() => updateArtist(a, { is_approved: Boolean(a.is_suspended || !a.is_approved) })}>{a.is_suspended ? 'Reactivate Artist' : 'Suspend'}</button>
        <span className="pill">Tier assigned automatically at approval</span>
        <button disabled={busy} className="action-btn danger" onClick={() => deleteArtist(a)}>Delete Artist</button>
      </div>
    </article>
  );

  return (
    <main className="paper-grain min-h-screen px-5 py-8 md:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="mb-9 flex flex-wrap items-center justify-between gap-4">
          <a href="/" className="flex items-center gap-3">
            <ArtisteLogoMark size={46}/>
            <span>
              <b className="block font-display text-2xl">Artiste<sup className="ml-0.5 align-super text-[10px]">™</sup></b>
              <small className="eyebrow flex items-center gap-1"><ShieldCheck size={11}/> The Indian Art House · Private studio vault</small>
            </span>
          </a>
          <div className="flex items-center gap-4">
            <button onClick={logout} className="text-xs font-bold uppercase tracking-wider text-clay">Sign out</button>
            <a href="/" className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-clay"><ArrowLeft size={13}/> View gallery</a>
          </div>
        </header>

        <section className="mb-8 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Host / Studio Vault Profile</p>
              <h1 className="mt-2 font-display text-3xl">Artiste<sup className="ml-0.5 align-super text-[10px]">™</sup> Host</h1>
              <p className="mt-1 text-xs text-muted">Private owner control centre · Founding artist approvals and studio operations</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={generateSampleCoaPreview} disabled={coaPreviewBusy} className="inline-flex items-center gap-2 rounded-full border border-[#C69249] bg-white/80 px-4 py-2 text-xs font-bold text-[#815F2E] disabled:opacity-60">
                <FileText size={14}/>{coaPreviewBusy ? 'Generating PDF…' : 'GENERIC LAYOUT ONLY · NOT AN ARTWORK COA (PDF)'}
              </button>
              <span className="rounded-full bg-[#18221D] px-4 py-2 text-xs font-semibold text-white">Artist packing window: 72 hours · Shiprocket pickup follows completion</span>
            </div>
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-2xl bg-white/70 p-4">
              <p className="eyebrow">Founding artist slots</p>
              <p className="mt-2 font-display text-2xl">{Math.min(foundingSlotsFilled, 10)} / 10</p>
              <p className="mt-1 text-xs text-muted">Founding Artist 80/20 spots filled · Next tier: 75/25</p>
            </div>
            <div className="rounded-2xl bg-white/70 p-4">
              <p className="eyebrow">TOTAL SALES</p>
              <p className="mt-2 font-display text-2xl">{money(totalSales)}</p>
              <p className="mt-1 text-xs text-muted">Confirmed customer order revenue</p>
            </div>
            <div className="rounded-2xl bg-white/70 p-4">
              <p className="eyebrow">Pending artist payouts</p>
              <p className="mt-2 font-display text-2xl">{money(pendingArtistPayouts)}</p>
              <p className="mt-1 text-xs text-muted">After recorded full and partial transfers</p>
            </div>
          </div>
        </section>

        <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5" role="tablist" aria-label="Host Vault workspaces">
          {workspaceNames.map((name) => (
            <button key={name} type="button" role="tab" aria-selected={workspace === name} onClick={() => chooseWorkspace(name)} className={`min-h-12 rounded-2xl border px-4 py-3 text-left text-xs font-bold uppercase tracking-wider transition-colors duration-200 ${workspace === name ? 'border-[#B88746]/45 bg-[#2F4239] text-[#F7F1E3]' : 'border-[#D5C5AA] bg-[#F9F4EA] text-[#18221D] hover:border-[#A6722E]'}`}>
              {name}
            </button>
          ))}
        </div>

        <div className="mb-7 flex flex-wrap items-center gap-2 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-2">
          {(workspaceTabs[workspace] || []).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-full px-4 py-2 text-[10px] font-bold uppercase tracking-wider ${tab === t ? 'border border-[#B88746]/45 bg-[#2F4239] text-[#F7F1E3]' : 'border border-[#D5C5AA] text-[#18221D]'}`}>
              {t}{t === 'Founding Applications' && foundingApplications.length > 0 ? ` · ${foundingApplications.length}` : t === 'Open Creative Entries' && creativeEntries.length > 0 ? ` · ${creativeEntries.length}` : ''}
            </button>
          ))}
          <button type="button" onClick={refreshVault} disabled={refreshing} aria-busy={refreshing} className="ml-auto inline-flex items-center gap-2 rounded-full border border-[#D5C5AA] px-4 py-2 text-xs font-semibold disabled:opacity-60">
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''}/> {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {notice && <p className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

        {['Orders', 'ACCOUNTS & LEDGER'].includes(tab) && (
          <section className="mb-6 rounded-3xl border border-[#B88746]/50 bg-gradient-to-br from-[#F9F4EA] to-[#EFE4D1] p-5 shadow-sm md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Rolling seven-day performance</p>
                <h2 className="mt-1 font-display text-2xl">This Week&apos;s Sales, Host Earnings &amp; Payouts Due (Last 7 Days)</h2>
              </div>
              <span className="pill">Last 7 × 24 hours</span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border border-[#D5C5AA] bg-white/75 p-4">
                <p className="eyebrow">Weekly Confirmed Sales</p>
                <p className="mt-2 font-display text-3xl">{money(weeklySales)}</p>
                <small className="text-muted">{weeklyOrders.length} paid order(s)</small>
              </div>
              <div className="rounded-2xl border border-[#D5C5AA] bg-white/75 p-4">
                <p className="eyebrow">Weekly Artiste™ Net Earnings</p>
                <p className="mt-2 font-display text-3xl">{money(weeklyArtisteNetEarnings)}</p>
                <small className="text-muted">Platform allocation + photography host margin</small>
              </div>
              <div className="rounded-2xl border border-[#D5C5AA] bg-white/75 p-4">
                <p className="eyebrow">Weekly Artist Payouts Owed vs. Paid</p>
                <p className="mt-2 font-display text-2xl">{money(weeklyArtistOwed)}</p>
                <small className="text-muted">Owed · {money(weeklyArtistPaid)} paid · {money(Math.max(0, weeklyArtistOwed - weeklyArtistPaid))} pending</small>
              </div>
              <div className="rounded-2xl border border-[#D5C5AA] bg-white/75 p-4">
                <p className="eyebrow">Weekly Art O Adda Mentor (15%) Share Owed vs. Paid</p>
                <p className="mt-2 font-display text-2xl">{money(weeklyMentorOwed)}</p>
                <small className="text-muted">Owed · {money(weeklyMentorPaid)} paid · {money(Math.max(0, weeklyMentorOwed - weeklyMentorPaid))} pending</small>
              </div>
            </div>
          </section>
        )}

        {tab === 'Paintings' && (
          <>
            <section className="mb-6 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">Original Paintings · pricing &amp; creator settlement</p>
                  <h2 className="mt-1 font-display text-2xl">Painting Commission &amp; Pricing Overview</h2>
                  <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Retail prices remain listed against each original work below. Creator settlement applies 80/20 to independent Founding Painters, 75/25 to independent Standard Painters, and 70/30 artist / platform &amp; collective for Art O Adda. Packing is calculated separately and is excluded from each artwork split.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="pill">{listedOriginalPaintings.length} listed · {soldOriginalPaintings.length} sold</span>
                  <button type="button" onClick={isolateExistingPaintingBackgrounds} disabled={cropIsolationBusy || !originalPaintings.some((painting) => !painting.clean_crop_box)} className="action-btn inline-flex items-center gap-2 disabled:opacity-50">
                    {cropIsolationBusy ? <RefreshCw size={13} className="animate-spin"/> : <Sparkles size={13}/>}
                    {cropIsolationBusy ? 'Isolating paintings…' : 'AI Isolate Existing Painting Backgrounds'}
                  </button>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="rounded-2xl border border-[#D5C5AA] bg-white/60 p-4">
                  <p className="eyebrow">Founding Painters</p>
                  <p className="mt-1 font-display text-2xl">80% Painter · 20% Platform</p>
                  <p className="mt-1 text-xs text-muted">{foundingPainters} independent founding Painter profile(s)</p>
                </div>
                <div className="rounded-2xl border border-[#D5C5AA] bg-white/60 p-4">
                  <p className="eyebrow">Standard Painters</p>
                  <p className="mt-1 font-display text-2xl">75% Painter · 25% Platform</p>
                  <p className="mt-1 text-xs text-muted">{standardPainters} independent standard Painter profile(s)</p>
                </div>
                <div className="rounded-2xl border border-[#B88746]/45 bg-[#F7F2E7] p-4">
                  <p className="eyebrow">Art O Adda Collective</p>
                  <p className="mt-1 font-display text-2xl">70% Artist · 30% Combined</p>
                  <p className="mt-1 text-xs text-muted">{collectivePainters} collective Painter profile(s) · private internal 15% / 15% split</p>
                </div>
              </div>
            </section>

            <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Original painting inventory filter">
              {[
                ['Listed Paintings', listedOriginalPaintings.length],
                ['Sold Paintings', soldOriginalPaintings.length],
                ['All', originalPaintings.length]
              ].map(([label, count]) => (
                <button key={label} type="button" role="tab" aria-selected={originalPaintingsFilter === label} onClick={() => setOriginalPaintingsFilter(label)} className={`rounded-full border px-4 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors ${originalPaintingsFilter === label ? 'border-[#2F4239] bg-[#2F4239] text-[#F7F1E3]' : 'border-[#D5C5AA] bg-[#F9F4EA] text-[#231F1E]'}`}>
                  {label} · {count}
                </button>
              ))}
            </div>

            {visibleOriginalPaintings.length ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {visibleOriginalPaintings.map((painting) => {
                  const sold = paintingIsSold(painting);
                  const stock = Math.max(0, Number(painting.stock_quantity ?? (sold ? 0 : 1)));
                  const status = sold ? 'Sold' : painting.is_approved === true ? 'Listed / Available' : 'Delisted';
                  const dimensions = painting.dimensions || [painting.artwork_width_in, painting.artwork_height_in].filter((value) => Number(value) > 0).join(' × ') + (Number(painting.artwork_width_in) > 0 && Number(painting.artwork_height_in) > 0 ? ' in' : '');
                  return (
                    <article key={painting.id} className="min-w-0 overflow-hidden rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] shadow-sm">
                      <div className="relative aspect-[4/3] bg-[#E9E0D2]">
                        {painting.image_url ? <img src={painting.image_url} alt={painting.title || 'Original painting'} loading="lazy" className="h-full w-full object-cover"/> : <div className="flex h-full items-center justify-center text-xs text-muted">Artwork preview unavailable</div>}
                        <span className={`absolute left-3 top-3 rounded-full px-3 py-1 text-[9px] font-bold uppercase tracking-wider ${sold ? 'bg-red-100 text-red-800' : painting.is_approved ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{status}</span>
                      </div>
                      <div className="p-3">
                        <h3 className="line-clamp-2 min-h-[2.8rem] font-display text-lg leading-tight">{painting.title || 'Untitled painting'}</h3>
                        <p className="mt-1 truncate text-[11px] text-muted">{painting.artist_name || 'Artiste™ Studio'}</p>
                        <p className="mt-2 text-sm font-bold">{money(painting.price)}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="pill">{stock > 1 ? `Stock: ${stock}` : stock === 1 ? 'Stock: 1' : 'Out of stock'}</span>
                          <span className="pill">{painting.is_approved ? 'Published' : 'Unpublished'}</span>
                        </div>
                        <details className="group mt-3 border-t border-[#D5C5AA] pt-3">
                          <summary className="cursor-pointer list-none text-[10px] font-bold uppercase tracking-wider text-[#795629] marker:content-none">Open Details &amp; Controls <span className="float-right group-open:rotate-180">⌄</span></summary>
                          <div className="mt-3 space-y-3">
                            <div className="rounded-xl bg-white/70 p-3 text-xs leading-5">
                              <b>Dimensions</b><br/>{dimensions || 'Not recorded'}<br/>
                              <b>Medium</b><br/>{painting.medium || 'Not recorded'}<br/>
                              <b>Inventory</b><br/>{stock} remaining
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button type="button" className="action-btn" disabled={busy} onClick={() => updatePainting(painting, { is_sold: !sold })}>Mark {sold ? 'Available' : 'Sold'}</button>
                              <button type="button" className="action-btn" disabled={busy} onClick={() => updatePainting(painting, { is_approved: !painting.is_approved })}>{painting.is_approved ? 'Unpublish' : 'Publish'}</button>
                              <button type="button" className="action-btn danger inline-flex items-center gap-1" disabled={busy} onClick={() => deletePainting(painting)}><Trash2 size={13}/> Delete</button>
                            </div>
                            <ArtworkProfitOverride artworkId={painting.id} title={painting.title} currentValue={painting.host_profit_markup_pct ?? null} creatorRole="Painter" pricingContext={paintingProfitContext(painting)}/>
                          </div>
                        </details>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-[#D5C5AA] bg-[#F9F4EA] p-10 text-center text-sm text-muted">No paintings match this inventory view.</p>
            )}
          </>
        )}

        {workspace === 'Host Engine & Operations' && tab === 'Packing & Dispatch Partners' && (
          <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6">
            <p className="eyebrow">Host Engine · Partner &amp; Dispatch Control</p>
            <h2 className="mt-1 font-display text-2xl">Ganesh Packers and Movers</h2>
            <p className="mt-1 mb-4 max-w-3xl text-xs leading-5 text-muted">Manage the existing ledger-linked packing partner contact, dispatch address, pickup instructions, WhatsApp and email recipients, and private eligible-painting packing buffer.</p>
            <GaneshPartnerSettings refreshKey={refreshVersion}/>
          </section>
        )}

        {workspace === 'Fine-Art Photography' && tab === 'Photography Pricing & Releases' && <MasterGradationController/>}

        <OwnerCommerceSettings
          paintings={paintings}
          initialView={workspace === 'Consolidated Discounts & Offers' ? 'discounts' : 'photography'}
          workspaceVisible={workspace === 'Consolidated Discounts & Offers' ? tab === 'Discounts & Offers' : tab === 'Photography Pricing & Releases'}
          refreshKey={refreshVersion}
        />

        <OwnerCommerceSettings
          paintings={paintings}
          artists={artists}
          initialView="art-o-adda"
          workspaceVisible={workspace === 'Original Paintings' && tab === 'Paintings'}
          refreshKey={refreshVersion}
        />

        {tab === 'Artists' && (
          <section>
            <h2 className="mb-6 font-display text-3xl">Artist applications <span className="text-muted">({artists.length})</span></h2>
            <section aria-labelledby="solo-artist-vault-heading">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 id="solo-artist-vault-heading" className="font-display text-2xl">Independent Artists</h3>
                <span className="pill">{soloArtists.length} profiles</span>
              </div>
              <div className="grid gap-4 md:grid-cols-2">{soloArtists.map(renderArtistCard)}</div>
            </section>
            {collectiveArtists.length > 0 && (
              <section className="mt-10 border-t border-[#D5C5AA] pt-8" aria-labelledby="art-o-adda-vault-heading">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="eyebrow">Dedicated collective wing</p>
                    <h3 id="art-o-adda-vault-heading" className="mt-1 font-display text-2xl">Art O Adda Collective · Kolkata</h3>
                    <p className="mt-1 text-xs text-muted">Mentored by Sri Pranab Roy</p>
                  </div>
                  <span className="pill">{collectiveArtists.length} profiles</span>
                </div>
                <div className="grid gap-4 md:grid-cols-2">{collectiveArtists.map(renderArtistCard)}</div>
              </section>
            )}
            {!artists.length && <p className="rounded-2xl border border-dashed p-10 text-center text-muted">No Artist profiles yet.</p>}
          </section>
        )}

        {tab === 'Founding Applications' && (
          <section>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-3xl">Founding Artist review queue</h2>
                <p className="mt-1 text-xs text-muted">Pending applications are listed first. Tier assignment and the welcome email run automatically when approved.</p>
              </div>
              <span className="rounded-full bg-[#18221D] px-4 py-2 text-xs font-bold text-white">{foundingApplications.length} pending</span>
            </div>
            <div className="grid gap-4">
              {foundingApplications.map((application) => (
                <article key={application.id} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-2xl">{application.studio_name}</h3>
                      <p className="text-xs text-muted">{application.full_name} · {application.city} – {application.pincode}</p>
                      <p className="mt-1 text-xs">{application.whatsapp_number}{application.instagram_handle ? ` · @${application.instagram_handle}` : ''}</p>
                      {application.email && <p className="mt-1 break-all text-xs text-muted">{application.email}</p>}
                      <p className="mt-3 max-w-3xl whitespace-pre-wrap text-sm">{application.art_style_bio}</p>
                    </div>
                    <span className="pill">{application.application_status}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                    {(Array.isArray(application.artwork_photos) ? application.artwork_photos : []).map((photo, index) => (
                      <a key={`${photo}-${index}`} href={photo} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-[#D5C5AA]">
                        <img src={photo} alt={`Portfolio photo ${index + 1}`} className="h-36 w-full object-cover"/>
                      </a>
                    ))}
                  </div>
                  <details className="mt-4 rounded-xl border border-[#e8ddcf] bg-white/60 p-3 text-xs">
                    <summary className="cursor-pointer font-semibold">Review the four accepted consent agreements</summary>
                    <div className="mt-3 grid gap-2">
                      {['original_work','commission_and_payout','secure_packing','promotion_permission'].map((key) => (
                        <p key={key}><b>{key.replaceAll('_', ' ')}:</b> {applicationAgreementText(application, key)}</p>
                      ))}
                    </div>
                  </details>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button disabled={busy} className="btn-primary" onClick={() => reviewFoundingApplication(application, 'approve')}>Approve · tier assigned automatically</button>
                    <button disabled={busy} className="action-btn danger" onClick={() => reviewFoundingApplication(application, 'decline')}>Decline</button>
                  </div>
                </article>
              ))}
              {!foundingApplications.length && <p className="rounded-2xl border border-dashed p-7 text-center text-sm text-muted">No pending Founding Artist applications.</p>}
            </div>

            <div className="mt-10 border-t border-[#D5C5AA] pt-7">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl">Approved Applications</h3>
                  <p className="mt-1 text-xs text-muted">Permanent approval archive with submitted details, portfolio links, assigned tier, approval timestamp and accepted agreements.</p>
                </div>
                <span className="pill">{approvedApplications.length} approved</span>
              </div>
              <div className="grid gap-3">
                {approvedApplications.map((application) => (
                  <article key={application.id} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h4 className="font-display text-xl">{application.studio_name}</h4>
                        <p className="text-xs text-muted">{application.full_name} · {application.email} · {application.whatsapp_number}</p>
                        <p className="mt-1 text-xs text-muted">{application.city} – {application.pincode} · {application.instagram_handle ? `@${application.instagram_handle}` : 'Instagram not supplied'}</p>
                        <p className="mt-2 text-xs">{application.creator_role === 'Photographer' ? 'Photographer · guaranteed Grade I–V fixed payout schedule' : `${application.approval_tier || (Number(application.commission_rate) === 0.2 ? '80/20' : '75/25')} Painter tier`} · {application.approved_at ? new Date(application.approved_at).toLocaleString('en-IN') : 'Approval timestamp unavailable'}</p>
                      </div>
                      <a className="action-btn inline-flex items-center gap-2" href={`/api/admin/artist-applications/${application.id}/pdf`}><FileText size={13}/> Download Approval PDF</a>
                    </div>
                    <details className="mt-3 text-xs">
                      <summary className="cursor-pointer font-semibold">Full submitted details and accepted agreements</summary>
                      <div className="mt-2 grid gap-2">
                        <p><b>Bio:</b> {application.art_style_bio}</p>
                        <p><b>Portfolio:</b> {(application.artwork_photos || []).join(' · ')}</p>
                        {['original_work','commission_and_payout','secure_packing','promotion_permission'].map((key) => (
                          <p key={key}><b>{key.replaceAll('_', ' ')}:</b> {applicationAgreementText(application, key)}</p>
                        ))}
                      </div>
                    </details>
                  </article>
                ))}
                {!approvedApplications.length && <p className="rounded-2xl border border-dashed p-7 text-center text-sm text-muted">Approved Applications will be preserved here for the permanent archive.</p>}
              </div>
            </div>
          </section>
        )}

        {tab === 'Orders' && (
          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-3xl">Customer orders <span className="text-muted">({orders.filter((order) => order.is_test_order !== true).length})</span></h2>
                <p className="mt-1 text-xs text-muted">Private owner ledger: Customer details, dispatch origins, courier records and Artist payout information.</p>
              </div>
              <span className="pill">Owner-only financial ledger</span>
            </div>
            <div className="grid gap-4">
              {orders.map((o) => {
                const orderPayouts = payouts.filter((p) => p.order_id === o.id);
                return (
                  <article key={o.id} className="overflow-hidden rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA]">
                    <div className="grid gap-4 bg-[#f0e9df] p-4 md:grid-cols-4">
                      <div>
                        <small className="eyebrow">Order reference</small>
                        <p className="font-semibold">{o.merchant_order_ref}</p>
                        {o.is_test_order === true && <span className="mt-1 inline-flex rounded-full bg-[#EEE5D8] px-2 py-1 text-[9px] font-bold tracking-wider text-[#75634C]">TEST ORDER · EXCLUDED FROM LIVE TOTALS</span>}
                        <p className="mt-1 text-xs text-muted">{new Date(o.created_at).toLocaleString('en-IN')}</p>
                        {String(o.status || '').toLowerCase() === 'paid' && <a href={`/invoice/${o.id}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-clay underline"><FileText size={12}/> Download / Print Receipt</a>}
                        <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-clay underline disabled:opacity-40" disabled={o.is_test_order === true || String(o.status || '').toLowerCase() !== 'paid' || retryBusyId === o.id} onClick={() => retryOrderEmailsAndAwb(o)}>
                          {o.is_test_order === true ? 'Archived test order' : retryBusyId === o.id ? 'Retrying…' : 'Resend Emails / Retry AWB'}
                        </button>
                        {String(o.status || '').toLowerCase() === 'paid' && Array.isArray(o.items) && o.items.some((item) => item.print_lab_managed || item.creator_role === 'Photographer') && <a href={`/certificate/${o.id}`} target="_blank" rel="noreferrer" className="mt-2 ml-3 inline-flex items-center gap-1 text-xs font-bold text-[#9a6a3c] underline"><FileText size={12}/> Download Gold-Sealed COA</a>}
                      </div>
                      <div>
                        <small className="eyebrow">Customer</small>
                        <p className="font-semibold">{o.customer_name || o.buyer_name}</p>
                        <p className="text-xs">{o.customer_email || o.buyer_email}</p>
                        <p className="text-xs">{o.customer_phone || o.buyer_phone}</p>
                      </div>
                      <div>
                        <small className="eyebrow">Total / Payment</small>
                        {o.is_test_order === true ? (
                          <p className="font-semibold text-muted">Historical test transaction · not counted</p>
                        ) : (
                          <>
                            <p className="font-semibold">{money(o.total_amount ?? o.amount_paise / 100)} · {o.status}</p>
                            <p className="text-xs text-muted">Ship: {money(o.shipping_amount ?? o.shipping_price)}</p>
                          </>
                        )}
                      </div>
                      <div>
                        <small className="eyebrow">Artist / Platform allocation ledger</small>
                        {o.is_test_order === true ? (
                          <p className="font-semibold text-muted">Excluded from live artist and platform calculations</p>
                        ) : (
                          <>
                            <p className="font-semibold">Platform fee: {money(orderPayouts.reduce((sum, row) => sum + Number(row.platform_fee || 0), 0))}</p>
                            <p className="text-sm font-semibold text-clay">Creator net payout: {money(orderPayouts.reduce((sum, row) => sum + Number(row.artist_payout || 0), 0))}</p>
                          </>
                        )}
                        <p className="text-xs text-muted">
                          {orderPayouts.map((row) => row.creator_role === 'Photographer'
                            ? 'Photographer · fixed grade payout'
                            : String(row.organization_name || '').trim() === 'Art O Adda'
                              ? 'Art O Adda Painter · 70% artist / 30% platform & mentor'
                              : `Painter · ${Math.round(Number(row.commission_rate ?? 0.25) * 100)}% platform allocation`
                          ).join(' · ') || 'No creator ledger'} · Payout: {o.payout_status || 'Pending'}
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-4 p-4 lg:grid-cols-2">
                      <div className="rounded-xl border border-[#eee6db] p-3 text-xs leading-5">
                        <b className="eyebrow">Customer delivery address</b>
                        <p className="mt-2">{dash(o.shipping_address || o.buyer_address)}, {dash(o.landmark)}, {dash(o.locality || o.city || o.buyer_city)}, {dash(o.city)}, {dash(o.state || o.buyer_state)} – {dash(o.pincode || o.buyer_pincode)}</p>
                      </div>
                      <div className="rounded-xl border border-[#eee6db] p-3 text-xs leading-5">
                        <b className="eyebrow">Purchased artworks</b>
                        {Array.isArray(o.items) ? o.items.map((item, index) => (
                          <div key={`${item.id || item.painting_id || index}`} className="mt-2">
                            <p>{item.title || item.painting_title || 'Artwork'} · {item.artist_name || 'Artiste™ Studio'} · {o.is_test_order === true ? 'Test price hidden' : money(item.price || item.unit_price)}</p>
                            <p className="text-[10px] text-muted">{item.delivery_format === 'Other (Specify exact format)' ? (item.delivery_format_other || 'Custom presentation format') : (item.delivery_format || 'Presentation format not recorded')} · {item.packing_mode === 'partner' ? 'Ganesh partner packing' : 'Artist self-packing'}</p>
                            {item.print_lab_managed && (
                              <>
                                <p className="mt-1 text-[10px] text-[#8A623D]">Print Lab · Grade {item.edition_grade}{Number(item.edition_grade) === 5 ? ' · The Sovereign Baryta (Single Edition 1 of 1)' : ''} · Edition #{item.edition_number || 'Reserved'} of {item.edition_total || item.edition_limit} · {item.coa_serial || item.certificate_id || 'COA pending'}</p>
                                {o.is_test_order !== true && <p className="mt-1 text-[10px] text-muted">Internal only · Artist payout {money(item.photography_artist_fee || item.artist_payout)} · Lab payable {money(item.photography_lab_cost)}{item.photography_lab_cost_is_estimate ? ' (estimate; framing quotations pending)' : ''} · Artiste™ host profit {money(item.photography_host_profit)}</p>}
                                {item.coa_pdf_signed_url && <a href={item.coa_pdf_signed_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-2 rounded-full border border-[#C69249] bg-[#ECE2D0] px-3 py-2 text-[11px] font-bold tracking-wide text-[#231F1E] transition-colors duration-200 hover:bg-[#C69249]/10"><Download size={13}/> Download COA PDF</a>}
                              </>
                            )}
                          </div>
                        )) : <p className="mt-1">{o.painting_title}</p>}
                        {o.is_test_order !== true && Number(o.insured_packing_amount || 0) > 0 && <p className="mt-2 font-semibold text-clay">Ganesh partner packing estimate (provisional; no Artiste margin): {money(o.insured_packing_amount)}</p>}
                      </div>
                      {o.is_test_order !== true && String(o.status || '').toLowerCase() === 'paid' && Array.isArray(o.items) && o.items.some((item) => item.packing_mode === 'partner' && item.category !== 'Photography' && item.print_lab_managed !== true) && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3">
                          <div>
                            <b className="text-xs">Ganesh Packers and Movers</b>
                            <p className="text-[10px] text-muted">Packing completion due within 72 hours of order confirmation.</p>
                          </div>
                          <button type="button" className="action-btn" disabled={packerBusyId === o.id} onClick={() => sendPackerWhatsApp(o)}>Send WhatsApp to Ganesh</button>
                        </div>
                      )}
                    </div>

                    <div className="border-t border-[#eee6db] p-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-xl">Artist dispatch &amp; courier details</h3>
                        <span className="pill">{(o.shipments || []).length} shipment group(s)</span>
                      </div>
                      {(o.shipments || []).length ? (
                        <div className="grid gap-3 xl:grid-cols-2">
                          {o.shipments.map((s) => {
                            const orderCancelled = String(o.status || '').toLowerCase() === 'cancelled' || String(o.fulfillment_status || '').toLowerCase() === 'cancelled';
                            const shipmentState = String(s.fulfillment_status || '').toLowerCase();
                            const shipmentTrackingText = `${s.tracking_status || ''} ${s.shipment_status || ''}`.toLowerCase();
                            const shipmentScheduled = Boolean(String(s.awb_code || s.shiprocket_awb_code || o.awb_code || o.shiprocket_awb_code || '').trim()) || ['pickup_scheduled','shipped','in_transit','out_for_delivery','delivered'].includes(shipmentState) || String(s.pickup_operation_status || '').toLowerCase() === 'pickup_scheduled' || /out for pickup|pickup generated|pickup scheduled|picked up|in transit|out for delivery|delivered/i.test(shipmentTrackingText);
                            const shipmentPacked = Boolean(s.packed_at) || shipmentState === 'packed';
                            const shipmentInProduction = shipmentState === 'in_production';
                            const shipmentCancelledByShiprocket = isShiprocketCancelled(s);
                            const pickupKey = `${o.id}:${s.id}`;
                            const courierIdForDispatch = s.courier_id === null || s.courier_id === undefined || s.courier_id === '' ? null : Number(s.courier_id);
                            const canHostDispatch = !orderCancelled && String(o.status || '').toLowerCase() === 'paid' && (courierIdForDispatch === null || (Number.isFinite(courierIdForDispatch) && courierIdForDispatch >= 0)) && !shipmentScheduled;

                            return (
                              <div key={s.id} className="rounded-xl bg-[#f8f4ed] p-4 text-xs leading-5">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div>
                                    <b>{s.artist_dispatch?.artist_name || s.artist_name || 'Artist'}</b>
                                    <p>{s.courier_name || 'Courier awaiting assignment'} · {s.shipment_status || 'Pending'}</p>
                                    <span className={`mt-2 inline-flex rounded-full px-3 py-1 text-[10px] font-bold ${orderCancelled ? 'bg-red-100 text-red-800' : shipmentScheduled ? 'bg-green-100 text-green-800' : shipmentCancelledByShiprocket ? 'bg-amber-100 text-amber-900' : 'bg-amber-100 text-amber-900'}`}>
                                      {orderCancelled ? 'Cancelled by Collector — Refund Due' : shipmentScheduled ? `Pickup Scheduled · ${s.courier_name || 'Courier'} · AWB: ${s.awb_code || 'Recorded'}` : shipmentCancelledByShiprocket ? 'Shipment Cancelled by Shiprocket · Ready to Reschedule' : shipmentInProduction ? 'In Production · Non-cancellable' : shipmentPacked ? 'Packed · Pickup pending' : 'Awaiting Packing'}
                                    </span>
                                  </div>
                                  <span className="pill">{money(s.shipping_amount ?? s.shipping_price)}</span>
                                </div>
                                <p className="mt-2">AWB / Tracking: <b>{s.awb_code || s.shiprocket_awb_code || s.shiprocket_shipment_id || 'Awaiting dispatch'}</b></p>
                                <p>Shiprocket order: {dash(s.shiprocket_order_id)} · Pickup PIN: {dash(s.pickup_pincode)}</p>
                                <p>Expected Pickup Date: <b>{expectedPickupDate(s)}</b>{s.pickup_requested_at ? ' · request sent' : ''}</p>
                                <p>Expected Pickup Window: <b>{expectedPickupWindow(s)}</b></p>
                                <p>Estimated Delivery Date (EDD): <b>{estimatedDeliveryLabel(s)}</b></p>
                                {s.tracking_status && <p>Live tracking: <b>{s.tracking_status}</b></p>}
                                {(s.dispatch_note || s.shipment_note) && (!shipmentScheduled || /pickup exception|pickup rescheduled/i.test(shipmentTrackingText)) && <p className="mt-1 text-amber-800">{s.dispatch_note || s.shipment_note}</p>}
                                {s.latest_scan_location && <p>Latest scan: <b>{s.latest_scan_location}</b>{s.latest_scan_at ? ` · ${formatIstDateTime(s.latest_scan_at)}` : ''}</p>}
                                {(s.delivery_executive_name || s.delivery_executive_phone) && <p>Delivery executive: <b>{s.delivery_executive_name || 'Courier rider assigned'}</b>{s.delivery_executive_phone ? ` · ${s.delivery_executive_phone}` : ''}</p>}

                                {Array.isArray(s.tracking_history) && s.tracking_history.length > 0 && (
                                  <details className="mt-2 rounded-lg border border-[#e6ddd1] bg-white/70 p-2">
                                    <summary className="cursor-pointer font-semibold">View full Shiprocket journey · {s.tracking_history.length} events</summary>
                                    <ol className="mt-2 grid gap-1">
                                      {[...s.tracking_history].sort((a, b) => new Date(b?.timestamp || b?.date || 0).getTime() - new Date(a?.timestamp || a?.date || 0).getTime()).map((scan, scanIndex) => (
                                        <li key={`${scan?.timestamp || scan?.date || scanIndex}-${scan?.status || 'scan'}`} className="border-l-2 border-[#B88746]/50 pl-2">
                                          <b>{scan?.shipment_attempt === 'previous' ? `Previous shipment · ${scan?.status || scan?.activity || 'Tracking update'}` : (scan?.status || scan?.activity || 'Tracking update')}</b>
                                          {scan?.location ? ` · ${scan.location}` : ''}
                                          {scan?.timestamp ? <span className="block text-[10px] text-muted">{formatIstDateTime(scan.timestamp)}</span> : null}
                                          {scan?.remarks ? <span className="block text-[10px] text-muted">{scan.remarks}</span> : null}
                                        </li>
                                      ))}
                                    </ol>
                                  </details>
                                )}

                                {(s.dispatch_note || s.shipment_note) && (!shipmentScheduled || /pickup exception|pickup rescheduled/i.test(shipmentTrackingText)) && <p className="mt-1 text-red-700">{s.dispatch_note || s.shipment_note}</p>}

                                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#e6ddd1] pt-3">
                                  {(s.awb_code || s.shiprocket_order_id) && (
                                    <button type="button" onClick={() => syncHostShipment(o, s)} disabled={trackingSyncBusyId === String(s.id)} className="inline-flex items-center gap-2 rounded-full border border-[#B88746] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#815F2E] disabled:opacity-50">
                                      {trackingSyncBusyId === String(s.id) ? <><RefreshCw size={12} className="animate-spin"/> Syncing…</> : 'Sync Live Status'}
                                    </button>
                                  )}
                                  {s.shipping_label_url ? (
                                    <a href={s.shipping_label_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full bg-[#2F4239] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#F7F1E3]">
                                      <Download size={12}/> Download / Print Shipping Label (PDF)
                                    </a>
                                  ) : shipmentScheduled && (
                                    <button type="button" onClick={() => triggerPickupAndLabel(o, s)} disabled={pickupBusyId === `${o.id}:${s.id}`} className="inline-flex items-center gap-2 rounded-full bg-[#2F4239] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#F7F1E3] disabled:opacity-50">
                                      {pickupBusyId === `${o.id}:${s.id}` ? 'Retrieving label…' : <><Download size={12}/> Retrieve Shipping Label (PDF)</>}
                                    </button>
                                  )}
                                  {canHostDispatch && (
                                    <>
                                      <div className="basis-full rounded-xl border border-[#D5C5AA] bg-white/75 px-3 py-2 text-[11px] leading-5 text-[#5F4A34]">
                                        <b>Pack &amp; Seal First:</b> Clicking this button immediately books the courier for <b>same-day pickup (before 2:00 PM IST)</b> or <b>next-business-day pickup (after 2:00 PM IST)</b> based on Shiprocket&apos;s live slot engine. Click only when the box is sealed and ready for handover.
                                      </div>
                                      <button type="button" onClick={() => triggerPickupAndLabel(o, s)} disabled={Boolean(pickupBusyId)} className="inline-flex items-center gap-2 rounded-full border border-[#B88746] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#815F2E] disabled:opacity-50">
                                        {pickupBusyId === pickupKey ? <><RefreshCw size={12} className="animate-spin"/> Booking pickup…</> : 'Mark Packed & Schedule Courier Pickup'}
                                      </button>
                                    </>
                                  )}
                                </div>

                                <div className="mt-3 border-t border-[#e6ddd1] pt-3">
                                  <b>Artist pickup location</b>
                                  <p>{dash(s.artist_dispatch?.pickup_contact_name)} · {dash(s.artist_dispatch?.pickup_phone)}</p>
                                  <p>{dash(s.artist_dispatch?.pickup_address)}, {dash(s.artist_dispatch?.pickup_landmark)}, {dash(s.artist_dispatch?.pickup_locality)}, {dash(s.artist_dispatch?.city)}, {dash(s.artist_dispatch?.state)} – {dash(s.artist_dispatch?.pickup_pincode)}</p>
                                  <p>Shiprocket registered pickup: {dash(s.artist_dispatch?.pickup_location)}</p>
                                </div>

                                <div className="mt-3 border-t border-[#e6ddd1] pt-3">
                                  <b>Verified Artist bank / UPI details</b>
                                  <p>{dash(s.payout_account?.account_holder_name)} · A/c {dash(s.payout_account?.bank_account_number || s.payout_account?.bank_account_number_masked)}</p>
                                  <p>{dash(s.payout_account?.bank_name)} · {dash(s.payout_account?.branch_name)} · IFSC {dash(s.payout_account?.ifsc_code)}</p>
                                  <p>UPI: {dash(s.payout_account?.upi_id)} · {s.payout_account?.verified_at ? 'IFSC verified' : 'Not verified'}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="rounded-xl border border-dashed p-4 text-xs text-muted">No shipment records are attached to this order yet. Check the payment / fulfilment event log before dispatch.</p>
                      )}
                    </div>

                    {orderPayouts.length > 0 && (
                      <div className="border-t border-[#eee6db] p-4">
                        <h3 className="mb-3 font-display text-xl">Payout actions for this order</h3>
                        <div className="grid gap-2 md:grid-cols-2">
                          {orderPayouts.map((row) => (
                            <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#eee6db] p-3 text-xs">
                              <div>
                                <b>{row.artist_name} · {roleName(row.creator_role)}</b>
                                <p>{money(row.gross_amount)} sale · {row.creator_role === 'Photographer' ? 'Fixed photography artist payout' : String(row.organization_name || '').trim() === 'Art O Adda' ? `${money(row.platform_fee)} Artiste™ platform fee · ${money(row.organization_fee)} mentor share` : `${money(row.platform_fee)} platform fee (${Math.round(Number(row.commission_rate ?? 0.25) * 100)}%)`} · {money(row.artist_payout)} net</p>
                                <p><span className={payoutRemaining(row) <= 0 ? 'inline-flex rounded-full bg-green-100 px-2.5 py-1 font-semibold text-green-800' : payoutAlreadyPaid(row) > 0 ? 'inline-flex rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900' : 'inline-flex rounded-full bg-[#eee6db] px-2.5 py-1 text-muted'}>{payoutStatusLabel(row)}</span></p>
                                <p className="text-[10px] text-muted">Paid: {money(payoutAlreadyPaid(row))} · Remaining: {money(payoutRemaining(row))}</p>
                                <p className="text-[10px] text-muted">{row.payout_available_at ? `Standard 72-hour cycle ends ${new Date(row.payout_available_at).toLocaleString('en-IN')}` : 'Awaiting Delivered + 72 hours'}</p>
                                {row.payout_proof_signed_url && <a className="text-xs font-semibold text-clay underline" href={row.payout_proof_signed_url} target="_blank" rel="noreferrer">View Payment Proof</a>}
                              </div>
                              <div className="flex min-w-[220px] flex-col items-stretch gap-2">
                                <button disabled={busy || payoutRemaining(row) <= 0 || !payoutIsEligible(row)} title={!payoutIsEligible(row) ? 'Available 72 hours after delivery is marked Delivered.' : undefined} className="action-btn" onClick={() => openPayoutModal(row)}>Mark Payout Paid</button>
                                {renderMentorPayoutAction(row)}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
              {!orders.length && <p className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted">Customer orders will appear here after payment confirmation.</p>}
            </div>

            <div className="mt-9">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl">Complete Artist earnings &amp; payout ledger</h3>
                  <p className="mt-1 text-xs text-muted">Artist payout may be recorded only after 72 hours have elapsed from courier delivery marked Delivered.</p>
                </div>
                <span className="pill">{payouts.length} Artist ledger entries</span>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA]">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-[#f0e9df] text-[10px] uppercase tracking-wider">
                    <tr>{['Order','Creator / role','Sale value','Platform commission','Net creator payout','Payout status','Action'].map((x) => <th className="p-4" key={x}>{x}</th>)}</tr>
                  </thead>
                  <tbody>
                    {payouts.map((row) => (
                      <tr key={row.id} className="border-t border-[#eee6db]">
                        <td className="p-4">{row.order_ref}</td>
                        <td className="p-4 font-semibold">
                          {row.artist_name}
                          <small className="block text-[10px] font-normal text-muted">{row.creator_role === 'Photographer' ? 'Photographer · fixed Grade I–V payout' : String(row.organization_name || '').trim() === 'Art O Adda' ? 'Art O Adda Painter · 70% artist / 30% platform & collective' : `Painter · ${Math.round(Number(row.commission_rate ?? 0.25) * 100)}% platform allocation`}</small>
                          {String(row.organization_name || '') === 'Art O Adda' && <small className="block text-[10px] font-semibold text-[#876239]">Art O Adda mentor 15% · {money(row.organization_fee)} · {row.organization_payout_status || 'Pending'} · received {money(row.organization_paid_amount)}</small>}
                          {String(row.organization_name || '') === 'Art O Adda' && row.organization_utr && <small className="block text-[10px] text-muted">Mentor UTR / note: {row.organization_utr}</small>}
                        </td>
                        <td className="p-4">{money(row.gross_amount)}</td>
                        <td className="p-4">{money(row.platform_fee)}</td>
                        <td className="p-4 font-semibold text-clay">{money(row.artist_payout)}</td>
                        <td className="p-4">
                          <span className={payoutRemaining(row) <= 0 ? 'font-semibold text-green-800' : ''}>{payoutStatusLabel(row)}</span>
                          <small className="block text-[10px] text-muted">Paid {money(payoutAlreadyPaid(row))} · Pending {money(payoutRemaining(row))}</small>
                          <small className="block text-[10px] text-muted">{row.payout_available_at ? `Standard 72-hour cycle ends ${new Date(row.payout_available_at).toLocaleString('en-IN')}` : 'Awaiting Delivered + 72 hours'}</small>
                          {row.payout_proof_signed_url && <a className="text-xs font-semibold text-clay underline" href={row.payout_proof_signed_url} target="_blank" rel="noreferrer">View Payment Proof</a>}
                        </td>
                        <td className="p-4">
                          <div className="grid min-w-[220px] gap-2">
                            <button disabled={busy || payoutRemaining(row) <= 0 || !payoutIsEligible(row)} title={!payoutIsEligible(row) ? 'Available 72 hours after delivery is marked Delivered.' : undefined} className="action-btn" onClick={() => openPayoutModal(row)}>Mark Payout Paid</button>
                            {renderMentorPayoutAction(row)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!payouts.length && <p className="p-8 text-center text-sm text-muted">Artist payout entries appear after paid orders.</p>}
              </div>
            </div>
          </section>
        )}

        {tab === 'Open Creative Entries' && (
          <section>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Open creative call · Host review queue</p>
                <h2 className="mt-2 font-display text-3xl">Open Creative Entries</h2>
                <p className="mt-1 text-xs text-muted">Review submissions, explore portfolios and move suitable creators into Artiste™’s commercial pipeline.</p>
              </div>
              <label className="label">Filter by status
                <select className="field mt-1 min-w-44" value={creativeEntryFilter} onChange={(e) => setCreativeEntryFilter(e.target.value)}>
                  {['all','new','reviewing','contacted','converted','declined'].map((status) => <option key={status} value={status}>{status === 'all' ? 'All entries' : status[0].toUpperCase() + status.slice(1)}</option>)}
                </select>
              </label>
            </div>
            {creativeEntriesLoading && <p className="rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 text-xs text-muted">Loading creative entries…</p>}
            <div className="grid gap-4">
              {creativeEntries.map((entry) => (
                <article key={entry.id} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-display text-2xl">{entry.full_name}</p>
                      <p className="mt-1 text-xs text-muted">{entry.discipline} · {entry.city} · {new Date(entry.created_at).toLocaleString('en-IN')}</p>
                    </div>
                    <span className="pill">{entry.status}</span>
                  </div>
                  <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    <p><b>Email:</b> <a className="text-clay underline" href={`mailto:${entry.email}`}>{entry.email}</a></p>
                    <p><b>Phone / WhatsApp:</b> <a className="text-clay underline" href={`tel:${entry.phone}`}>{entry.phone}</a></p>
                    {entry.portfolio_url && <p className="sm:col-span-2"><b>Portfolio:</b> <a className="text-clay underline" href={entry.portfolio_url} target="_blank" rel="noreferrer">{entry.portfolio_url}</a></p>}
                  </div>
                  {Array.isArray(entry.media) && entry.media.length > 0 && (
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {entry.media.filter((media) => media.url).map((media, index) => (
                        <a key={`${media.path || media.url}-${index}`} href={media.url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-[#D5C5AA] bg-white/70">
                          <div className="aspect-square bg-[#eee5d9]">
                            {media.type === 'video' ? (
                              <video controls preload="metadata" className="h-full w-full object-cover"><source src={media.url}/></video>
                            ) : (
                              <img src={media.url} alt={`Creative entry attachment ${index + 1}`} className="h-full w-full object-cover"/>
                            )}
                          </div>
                          <p className="px-2 py-1 text-[9px] font-semibold text-clay">Open {media.type === 'video' ? 'video' : 'photo'}</p>
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 rounded-xl bg-white/70 p-3 text-sm leading-6">
                    <b className="text-xs uppercase tracking-wider">How they would like to showcase themselves on Artiste™</b>
                    <p className="mt-1 whitespace-pre-line">{entry.showcase_vision}</p>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <label className="label">Review status
                      <select className="field mt-1 min-w-40" value={entry.status} onChange={(e) => updateCreativeEntry(entry.id, e.target.value)}>
                        {['new','reviewing','contacted','converted','declined'].map((status) => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
                      </select>
                    </label>
                    <a className="btn-secondary mt-4" href={`mailto:${entry.email}?subject=${encodeURIComponent('Artiste™ — Your creative entry')}`}>Contact creator</a>
                  </div>
                  <p className="mt-2 text-[10px] text-muted">Host notification: {entry.host_notified_at ? `sent ${new Date(entry.host_notified_at).toLocaleString('en-IN')}` : 'email notification requires attention'} · Entry ID: {entry.id}</p>
                </article>
              ))}
              {!creativeEntriesLoading && creativeEntries.length === 0 && <p className="rounded-2xl border border-dashed border-[#D5C5AA] p-8 text-center text-sm text-muted">No creative entries match this filter yet.</p>}
            </div>
          </section>
        )}

        {tab === 'ACCOUNTS & LEDGER' && (
          <section>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Private double-entry accounting</p>
                <h2 className="mt-2 font-display text-3xl">ACCOUNTS &amp; LEDGER</h2>
                <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">Automatically balanced journals for confirmed artwork sales, customer shipping, provisional Ganesh partner packing estimates, platform commission, Shiprocket courier charges and documented Artist payout transfers.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={downloadAccountingCsv} disabled={!accountingEntries.length} className="btn-secondary inline-flex items-center gap-2"><Download size={14}/> Ledger CSV</button>
                <button onClick={downloadFinancialStatementCsv} disabled={!accountingLedgers.length} className="btn-secondary inline-flex items-center gap-2"><Download size={14}/> Statement CSV</button>
                <button onClick={() => window.print()} className="btn-secondary inline-flex items-center gap-2"><Printer size={14}/> Print</button>
              </div>
            </div>

            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {[
                ['Gross artwork sales', accountsLedger.reduce((sum, row) => sum + Number(row.gross_amount || 0), 0)],
                ['Courier fulfilment amount', accountsLedger.reduce((sum, row) => sum + Number(row.courier_cost || 0), 0)],
                ['Ganesh partner packing estimate (provisional; no Artiste margin)', orders.reduce((sum, order) => sum + Number(order.insured_packing_amount || 0), 0)],
                ['Platform commission', accountsLedger.reduce((sum, row) => sum + Number(row.platform_fee || 0), 0)],
                ['Remaining artist payable', accountsLedger.reduce((sum, row) => sum + payoutRemaining(row), 0)],
              ].map(([label, total]) => (
                <div key={label} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
                  <p className="eyebrow">{label}</p>
                  <p className="mt-2 font-display text-3xl">{money(total)}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-6">
              <section className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-2xl">Chart of Accounts</h3>
                    <p className="text-xs text-muted">System and custom ledgers</p>
                  </div>
                  <button className="action-btn inline-flex items-center gap-2" onClick={() => setShowLedgerCreator((value) => !value)}><Plus size={13}/> Create Custom Ledger</button>
                </div>
                {showLedgerCreator && (
                  <form onSubmit={createCustomLedger} className="mt-4 grid gap-3 rounded-xl border border-[#e2d6c7] bg-white/70 p-4 sm:grid-cols-2">
                    <label className="label">Ledger code<input className="field mt-1" required value={ledgerForm.ledger_code} onChange={(e) => setLedgerForm({ ...ledgerForm, ledger_code: e.target.value })}/></label>
                    <label className="label">Ledger name<input className="field mt-1" required value={ledgerForm.ledger_name} onChange={(e) => setLedgerForm({ ...ledgerForm, ledger_name: e.target.value })}/></label>
                    <label className="label">Account type
                      <select className="field mt-1" value={ledgerForm.ledger_type} onChange={(e) => setLedgerForm({ ...ledgerForm, ledger_type: e.target.value })}>
                        {['asset','liability','equity','income','expense'].map((type) => <option key={type} value={type}>{type[0].toUpperCase()+type.slice(1)}</option>)}
                      </select>
                    </label>
                    <label className="label">Description<input className="field mt-1" value={ledgerForm.description} onChange={(e) => setLedgerForm({ ...ledgerForm, description: e.target.value })}/></label>
                    <button disabled={busy} className="btn-primary sm:col-span-2">Save Custom Ledger</button>
                  </form>
                )}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[460px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#dfd1bd] text-[10px] uppercase tracking-wider">
                        <th className="p-2">Code</th><th className="p-2">Ledger</th><th className="p-2">Type</th><th className="p-2 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerBalances().map((ledger) => (
                        <tr key={ledger.id} className="border-b border-[#eee6db]">
                          <td className="p-2">{ledger.ledger_code}</td>
                          <td className="p-2 font-semibold">{ledger.ledger_name}</td>
                          <td className="p-2 capitalize">{ledger.ledger_type}</td>
                          <td className="p-2 text-right">{money(ledger.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!accountingLedgers.length && <p className="p-4 text-xs text-muted">Run the V17 schema migration to initialise the Chart of Accounts.</p>}
                </div>
              </section>
            </div>

            <div className="mt-8 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl">Financial Statements</h3>
                  <p className="text-xs text-muted">Built from posted double-entry ledger movements.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['trial-balance','Trial Balance'],
                    ['profit-loss','Profit & Loss'],
                    ['balance-sheet','Balance Sheet']
                  ].map(([key,label]) => (
                    <button key={key} onClick={() => setAccountingReport(key)} className={`rounded-full px-4 py-2 text-xs font-semibold ${accountingReport === key ? 'border border-[#B88746]/45 bg-[#2F4239] text-[#F7F1E3]' : 'border border-[#d9cfc1]'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {accountingReport === 'trial-balance' && (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[550px] text-left text-sm">
                    <thead>
                      <tr className="border-b text-[10px] uppercase">
                        <th className="p-3">Ledger</th><th className="p-3 text-right">Debit</th><th className="p-3 text-right">Credit</th><th className="p-3 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerBalances().map((ledger) => (
                        <tr key={ledger.id} className="border-b border-[#eee6db]">
                          <td className="p-3">{ledger.ledger_code} · {ledger.ledger_name}</td>
                          <td className="p-3 text-right">{money(ledger.debit)}</td>
                          <td className="p-3 text-right">{money(ledger.credit)}</td>
                          <td className="p-3 text-right">{money(ledger.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {accountingReport === 'profit-loss' && (
                <div className="mt-4 grid gap-5 md:grid-cols-2">
                  <div>
                    <h4 className="font-semibold">Income</h4>
                    {ledgerBalances().filter((ledger) => ledger.ledger_type === 'income').map((ledger) => (
                      <p key={ledger.id} className="flex justify-between border-b border-[#eee6db] py-2 text-sm"><span>{ledger.ledger_name}</span><b>{money(ledger.balance)}</b></p>
                    ))}
                  </div>
                  <div>
                    <h4 className="font-semibold">Expenses</h4>
                    {ledgerBalances().filter((ledger) => ledger.ledger_type === 'expense').map((ledger) => (
                      <p key={ledger.id} className="flex justify-between border-b border-[#eee6db] py-2 text-sm"><span>{ledger.ledger_name}</span><b>{money(ledger.balance)}</b></p>
                    ))}
                  </div>
                  <p className="font-display text-2xl md:col-span-2">
                    Net Profit / (Loss): {money(
                      ledgerBalances().filter((ledger) => ledger.ledger_type === 'income').reduce((sum, ledger) => sum + ledger.balance, 0) -
                      ledgerBalances().filter((ledger) => ledger.ledger_type === 'expense').reduce((sum, ledger) => sum + ledger.balance, 0)
                    )}
                  </p>
                </div>
              )}

              {accountingReport === 'balance-sheet' && (
                <div className="mt-4 grid gap-5 md:grid-cols-3">
                  {[
                    ['Assets','asset'],
                    ['Liabilities','liability'],
                    ['Equity','equity']
                  ].map(([label,type]) => (
                    <div key={type}>
                      <h4 className="font-semibold">{label}</h4>
                      {ledgerBalances().filter((ledger) => ledger.ledger_type === type).map((ledger) => (
                        <p key={ledger.id} className="flex justify-between border-b border-[#eee6db] py-2 text-sm"><span>{ledger.ledger_name}</span><b>{money(ledger.balance)}</b></p>
                      ))}
                      {type === 'equity' && <p className="flex justify-between border-b border-[#eee6db] py-2 text-sm"><span>Current earnings</span><b>{money(statementNetProfit())}</b></p>}
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-6 border-t border-[#dfd1bd] pt-4">
                <h4 className="font-display text-xl">Automated double-entry journal</h4>
                <p className="mt-1 text-xs text-muted">Each confirmed sale, shipping allocation, platform commission and recorded Artist payment appears as one balanced voucher.</p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[1100px] text-left text-xs">
                    <thead>
                      <tr className="border-b text-[10px] uppercase">
                        <th className="p-3">Date</th><th className="p-3">Voucher No.</th><th className="p-3">Particulars</th><th className="p-3">Debit (Dr) Account &amp; Amount</th><th className="p-3">Credit (Cr) Account &amp; Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accountingVoucherRows.map((row) => (
                        <tr key={row.id} className="border-b border-[#eee6db] align-top">
                          <td className="p-3 whitespace-nowrap">{row.date ? new Date(row.date).toLocaleDateString('en-IN') : '—'}</td>
                          <td className="p-3 font-semibold whitespace-nowrap">{row.voucherNo}</td>
                          <td className="p-3">
                            <b>{row.particulars}</b>
                            {row.reference && <small className="mt-1 block text-muted">Ref: {row.reference}</small>}
                          </td>
                          <td className="p-3">
                            <div className="grid gap-1">
                              {row.debits.map((line, index) => (
                                <div key={`${row.id}-dr-${index}`} className="flex flex-wrap justify-between gap-2">
                                  <span>{line.account}</span><b className="whitespace-nowrap">{money(line.amount)}</b>
                                </div>
                              ))}
                              <div className="mt-1 flex justify-between gap-2 border-t border-[#e5dacb] pt-1 font-bold"><span>Total Dr</span><span>{money(row.debitTotal)}</span></div>
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="grid gap-1">
                              {row.credits.map((line, index) => (
                                <div key={`${row.id}-cr-${index}`} className="flex flex-wrap justify-between gap-2">
                                  <span>{line.account}</span><b className="whitespace-nowrap">{money(line.amount)}</b>
                                </div>
                              ))}
                              <div className="mt-1 flex justify-between gap-2 border-t border-[#e5dacb] pt-1 font-bold"><span>Total Cr</span><span>{money(row.creditTotal)}</span></div>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!accountingVoucherRows.length && <p className="p-5 text-center text-xs text-muted">Confirmed sales and documented Artist payouts will post here automatically.</p>}
                </div>
              </div>
            </div>
          </section>
        )}

        {payoutModalRow && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="payout-proof-title">
            <section className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">Owner payout settlement</p>
                  <h2 id="payout-proof-title" className="mt-1 font-display text-2xl">Record payment</h2>
                  <p className="mt-1 text-xs text-muted">{payoutModalRow.artist_name} · {payoutModalRow.order_ref}</p>
                </div>
                <button type="button" className="rounded-full p-2 hover:bg-[#eee6db]" onClick={() => setPayoutModalRow(null)} aria-label="Close payout modal"><X size={18}/></button>
              </div>

              <div className="mt-4 rounded-xl bg-white p-4 text-sm">
                <p className="flex justify-between"><span>Artist share due</span><b>{money(payoutModalRow.artist_payout)}</b></p>
                <p className="mt-1 flex justify-between"><span>Already paid</span><b>{money(payoutAlreadyPaid(payoutModalRow))}</b></p>
                <p className="mt-2 flex justify-between border-t pt-2"><span>Remaining pending</span><b>{money(payoutRemaining(payoutModalRow))}</b></p>
              </div>

              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Standard payout cycle: 72 hours after delivery is confirmed. This is an informational timing note only; payment proof can be recorded after the 72-hour delivery settlement window has elapsed.</p>

              <form onSubmit={submitPayoutPayment} className="mt-5 grid gap-4">
                <label className="label">Amount Paid (₹)
                  <input className="field mt-1" type="number" required min="0.01" max={payoutRemaining(payoutModalRow)} step="0.01" value={payoutPayment.amount} onChange={(e) => setPayoutPayment({ ...payoutPayment, amount: e.target.value })}/>
                  <small className="text-muted">Pre-filled with the remaining due. Enter a smaller amount to record a partial payment.</small>
                </label>
                <label className="label">Transaction Reference / UTR (optional)
                  <input className="field mt-1" value={payoutPayment.utr} maxLength={150} onChange={(e) => setPayoutPayment({ ...payoutPayment, utr: e.target.value })} placeholder="UPI / NEFT transaction reference"/>
                </label>
                <label className="label">Payment Proof Photo / Receipt <span className="text-red-700">(required)</span>
                  <input className="mt-2 block w-full text-xs" type="file" required accept="image/jpeg,image/png,image/webp,image/avif,.pdf,application/pdf" onChange={(e) => setPayoutPayment({ ...payoutPayment, proof: e.target.files?.[0] || null })}/>
                  <small className="text-muted">JPG, PNG, WEBP, AVIF or PDF · maximum 10 MB</small>
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="btn-secondary" onClick={() => setPayoutModalRow(null)}>Cancel</button>
                  <button disabled={busy || !payoutPayment.proof || Number(payoutPayment.amount) <= 0 || Number(payoutPayment.amount) > payoutRemaining(payoutModalRow)} className="btn-primary">
                    {busy ? 'Saving payment…' : 'Save Payment + Proof'}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}

        <p className="mt-12 text-center text-[9px] uppercase tracking-[.2em] text-muted">Artiste™ · The Indian Art House · Owner dashboard</p>
      </div>
    </main>
  );
}
