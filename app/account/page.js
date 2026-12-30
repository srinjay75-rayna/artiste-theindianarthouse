
"use client";

import LocalCurrencyEstimate from '@/components/LocalCurrencyEstimate';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  LogOut,
  MapPin,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  UserRound,
  XCircle,
} from 'lucide-react';
import {
  clearPortalSession,
  getPortalSession,
  portalFetch,
  subscribePortalSession,
} from '@/lib/client-auth';
import EmailOtpAuth from '@/components/EmailOtpAuth';
import IndianAddressForm from '@/components/IndianAddressForm';
import AccountSettings from '@/components/AccountSettings';

const blank = {
  full_name: '',
  phone: '',
  address: '',
  landmark: '',
  locality: '',
  city: '',
  state: '',
  pincode: '',
};

const money = (v) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
}).format(Number(v || 0));

function parseIstDateTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  // Zone-free Shiprocket scan strings are IST wall-clock values. Explicit
  // offsets (including +05:30) and UTC ISO strings are real instants and are
  // formatted below in Asia/Kolkata without subtracting the offset twice.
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

function sortedTrackingHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.map((scan, index) => ({ scan, index, parsed: parseIstDateTime(scan?.timestamp || scan?.date || scan?.activity_date) }))
    .sort((a, b) => {
      if (a.parsed && b.parsed) return b.parsed.getTime() - a.parsed.getTime() || a.index - b.index;
      if (a.parsed) return -1;
      if (b.parsed) return 1;
      return a.index - b.index;
    })
    .map(({ scan }) => scan);
}

function pickupDateFromTrackingHistory(shipment = {}) {
  const pickupScan = sortedTrackingHistory(shipment.tracking_history).find((scan) =>
    /pickup generated|pickup scheduled/i.test(String(scan?.status || scan?.activity || scan?.status_text || ''))
  );
  const raw = String(pickupScan?.timestamp || pickupScan?.date || pickupScan?.activity_date || '').trim();
  if (!raw) return '';
  // Historical values created by the old formatter carry a +05:30 suffix on
  // an IST wall-clock value. Preserve its calendar day for the pickup-date
  // fallback; new values are stored as UTC ISO (Z) and are formatted normally.
  const legacyLocal = raw.match(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\+05:30$/i);
  if (legacyLocal) return legacyLocal[1];
  return raw;
}

function formatPickupDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Awaiting real-time Shiprocket confirmation';
  const isoDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  // Pickup/EDD fields are date values, not scan instants. Retain the date part
  // when Shiprocket returns a date-time carrying its India offset; scan-history
  // values use the instant-aware formatter above.
  const indiaDateTime = raw.match(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\+05:30$/i);
  const parsed = isoDate ? new Date(`${raw}T00:00:00Z`) : (indiaDateTime ? new Date(`${indiaDateTime[1]}T00:00:00Z`) : parseIstDateTime(raw));
  const useUtcDate = Boolean(isoDate || indiaDateTime);
  return parsed && Number.isFinite(parsed.getTime())
    ? parsed.toLocaleDateString('en-IN', { timeZone: useUtcDate ? 'UTC' : 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
    : raw;
}

function isLocalCollection(shipment = {}) {
  return Number(shipment.courier_id) < 0 || /local delivery|studio pickup|studio collection/i.test(String(shipment.shipment_status || ''));
}
function expectedPickupWindow(shipment = {}) {
  return isLocalCollection(shipment) ? 'Appointment-based' : '10:00 AM – 6:00 PM IST';
}
function expectedPickupDate(shipment = {}) {
  if (isLocalCollection(shipment)) return 'Not applicable — arranged by appointment';
  const status = String(shipment.tracking_status || shipment.shipment_status || '').trim();
  const currentStatusDate = /pickup generated|pickup scheduled/i.test(status) ? shipment.latest_scan_at : '';
  return formatPickupDate(shipment.pickup_scheduled_date || pickupDateFromTrackingHistory(shipment) || currentStatusDate);
}

function isOutForDelivery(shipment = {}) {
  return /out for delivery|\bofd\b/i.test(String(shipment.tracking_status || shipment.shipment_status || ''));
}

function estimatedDeliveryLabel(shipment = {}) {
  if (isLocalCollection(shipment)) return 'Not applicable — local collection / delivery';
  return shipment.edd ? formatPickupDate(shipment.edd) : 'Awaiting real-time Shiprocket confirmation';
}

function isActivePaidOrder(order = {}) {
  const status = String(order.status || '').trim().toLowerCase();
  const fulfillment = String(order.fulfillment_status || '').trim().toLowerCase();
  return status === 'paid' && !['cancelled', 'canceled'].includes(fulfillment);
}

const PRE_PACKING_FULFILLMENT_STATES = new Set([
  '',
  'awaiting_packing',
  'in_preparation',
  'in preparation',
  'in_production',
]);

function isPrePackingRecord(record = {}) {
  const fulfillment = String(record.fulfillment_status || '').trim().toLowerCase();
  if (!PRE_PACKING_FULFILLMENT_STATES.has(fulfillment)) return false;

  if (
    record.awb_code
    || record.shiprocket_awb_code
    || record.packed_at
    || record.pickup_requested_at
  ) return false;

  if (['submitting', 'uncertain'].includes(String(record.shipment_creation_status || '').trim().toLowerCase())) return false;

  const operationalState = [
    record.shipment_status,
    record.tracking_status,
    record.pickup_operation_status,
  ].map((value) => String(value || '').trim().toLowerCase()).join(' ');

  const pickupOperation = String(record.pickup_operation_status || '').trim().toLowerCase();
  if (['awb_assigning', 'awb_assigned', 'pickup_submitting', 'uncertain', 'pickup_scheduled'].includes(pickupOperation)) return false;

  return !/(?:cancellation[_ ]+processing|pickup[_ ]+(?:scheduled|generated)|awb[_ ]+(?:assigning|assigned)|packed|shipped|in[_ ]transit|out[_ ]for[_ ]delivery|delivered|collection[_ ]+completed)/i.test(operationalState);
}

const PHOTOGRAPHY_CANCELLATION_WINDOW_MS = 2 * 60 * 60 * 1000;
const PAINTING_CANCELLATION_WINDOW_MS = 24 * 60 * 60 * 1000;

function orderContainsFineArtPhotography(order = {}) {
  const items = Array.isArray(order.items) ? order.items : [];
  return items.some((item) => {
    const category = String(item?.category || '').trim().toLowerCase();
    const hasEditionGrade = item?.edition_grade !== undefined
      && item?.edition_grade !== null
      && String(item.edition_grade).trim() !== '';
    return category === 'photography'
      || category === 'fine-art photography'
      || item?.print_lab_managed === true
      || hasEditionGrade;
  });
}

function isWithinOrderCancellationWindow(order = {}, isPhotographyOrder = orderContainsFineArtPhotography(order)) {
  const createdAt = Date.parse(order.created_at || '');
  if (!Number.isFinite(createdAt)) return false;
  const elapsed = Date.now() - createdAt;
  const windowMs = isPhotographyOrder
    ? PHOTOGRAPHY_CANCELLATION_WINDOW_MS
    : PAINTING_CANCELLATION_WINDOW_MS;
  return elapsed >= 0 && elapsed <= windowMs;
}

function isOriginalPaintingAwaitingPackingRecord(record = {}) {
  const fulfillment = String(record.fulfillment_status || '').trim().toLowerCase();
  if (!['', 'awaiting_packing'].includes(fulfillment)) return false;

  const operationalState = [
    record.shipment_status,
    record.tracking_status,
    record.pickup_operation_status,
  ].map((value) => String(value || '').trim().toLowerCase()).join(' ');
  if (/in[_ ]+preparation|in[_ ]+production/i.test(operationalState)) return false;

  return isPrePackingRecord(record);
}

function canCancelOrder(order = {}) {
  if (String(order.status || '').trim().toLowerCase() !== 'paid') return false;
  if (['cancelled', 'canceled'].includes(String(order.fulfillment_status || '').trim().toLowerCase())) return false;

  const isPhotographyOrder = orderContainsFineArtPhotography(order);
  if (!isWithinOrderCancellationWindow(order, isPhotographyOrder)) return false;

  const isEligiblePrePackingRecord = isPhotographyOrder
    ? isPrePackingRecord
    : isOriginalPaintingAwaitingPackingRecord;
  if (!isEligiblePrePackingRecord(order)) return false;

  const shipments = Array.isArray(order.shipments) ? order.shipments : [];
  return shipments.length
    ? shipments.every((shipment) => isEligiblePrePackingRecord(shipment))
    : isEligiblePrePackingRecord(order);
}

function isPhotographyShipment(shipment = {}) {
  if (String(shipment.dispatch_type || '').trim().toLowerCase() === 'print_lab') return true;
  return (Array.isArray(shipment.items) ? shipment.items : []).some((item) => {
    const category = String(item?.category || '').trim().toLowerCase();
    const editionGrade = item?.edition_grade !== undefined && item?.edition_grade !== null && String(item.edition_grade).trim() !== '';
    return category.includes('photography')
      || String(item?.creator_role || '').trim().toLowerCase() === 'photographer'
      || item?.print_lab_managed === true
      || editionGrade;
  });
}

function canCancelShipment(order = {}, shipment = {}) {
  if (!String(shipment?.id || '').trim()) return false;
  if (String(order.status || '').trim().toLowerCase() !== 'paid') return false;
  if (['cancelled', 'canceled'].includes(String(order.fulfillment_status || '').trim().toLowerCase())) return false;
  if (isShipmentCancelled(shipment)) return false;

  const isPhotography = isPhotographyShipment(shipment);
  if (!isWithinOrderCancellationWindow(order, isPhotography)) return false;
  return isPhotography ? isPrePackingRecord(shipment) : isOriginalPaintingAwaitingPackingRecord(shipment);
}

function isCustomerCancelledShipment(shipment = {}) {
  const fulfillment = String(shipment.fulfillment_status || '').trim().toLowerCase();
  const status = String(shipment.shipment_status || '').trim().toLowerCase();
  const tracking = String(shipment.tracking_status || '').trim().toLowerCase();
  return ['cancelled', 'canceled', 'shiprocket_cancelled'].includes(fulfillment)
    || /cancel(?:led|ed)?/i.test(status)
    || /cancel(?:led|ed)?/i.test(tracking);
}

function isShipmentCancelled(shipment = {}) {
  return isCustomerCancelledShipment(shipment);
}

function customerShipmentStatus(shipment = {}) {
  const state = String(shipment.fulfillment_status || '').trim().toLowerCase();
  const raw = String(shipment.tracking_status || shipment.shipment_status || '').trim();
  const note = String(shipment.dispatch_note || shipment.shipment_note || '').trim();
  if (isCustomerCancelledShipment(shipment)) return 'Cancelled — Refund Initiated';
  if (/shipment cancelled in shiprocket/i.test(note) || /cancelled|canceled/i.test(raw)) return 'Shipment Cancelled — Rescheduling Pickup';
  if (/pickup (exception|error|failed|rescheduled)|shipment not ready/i.test(raw) || /pickup update from shiprocket/i.test(note)) return 'Pickup Rescheduled — Next Attempt';
  if (/out for delivery|\bofd\b/i.test(raw)) return 'Out for Delivery';
  if (/delivered/i.test(raw) || state === 'delivered') return 'Delivered';
  if (/in transit/i.test(raw) || state === 'in_transit') return 'In Transit';
  if (/picked up|shipped/i.test(raw) || state === 'shipped') return 'In Transit';
  if (state === 'pickup_scheduled' || shipment.pickup_requested_at) return 'Pickup Scheduled';
  return 'Awaiting Packing';
}

export default function AccountPage() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [deliveredQuotes, setDeliveredQuotes] = useState([]);
  const [quoteMessage, setQuoteMessage] = useState('');
  const [payingQuote, setPayingQuote] = useState('');
  async function payDeliveredQuote(quote) {
    if (payingQuote) return;
    setPayingQuote(quote.id);
    const post = async (path, body) => {
      const response = await portalFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not proceed with this quote.');
      return data;
    };
    try {
      if (!window.Razorpay) throw new Error('Payment checkout is loading. Try again shortly.');
      if (quote.status === 'approved') await post('/api/international-quotes', { id: quote.id, action: 'accept', dapAccepted: true });
      const amount = Number(quote.customer_total_rupees);
      const order = await post('/api/create-order', { deliveredQuoteId: quote.id, copyrightConsent: true,
        expectedTotals: { artworkSubtotal: amount, shippingTotal: 0, packingTotal: 0, totalPayable: amount } });
      new window.Razorpay({ key: order.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
        handler: async payment => {
          try { await post('/api/verify-payment', payment); setQuoteMessage('Payment verified.'); setDeliveredQuotes(rows => rows.filter(row => row.id !== quote.id)); }
          catch (error) { setQuoteMessage(error.message); }
          finally { setPayingQuote(''); }
        }, modal: { ondismiss: () => setPayingQuote('') }
      }).open();
    } catch (error) { setQuoteMessage(error.message); setPayingQuote(''); }
  }
  const [tab, setTab] = useState('Profile & Shipping Address');
  const [profile, setProfile] = useState(blank);
  const [savedProfile, setSavedProfile] = useState(blank);
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState(false);
  const [collectionBusyId, setCollectionBusyId] = useState('');
  const [trackingSyncBusyId, setTrackingSyncBusyId] = useState('');
  const [cancelBusyId, setCancelBusyId] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scrollRequest, setScrollRequest] = useState(0);
  const pendingScrollTargetRef = useRef('');

  const normaliseAccountTab = (value) => {
    const requested = String(value || '').toLowerCase().replaceAll('_', ' ').trim();
    if (['orders', 'my orders', 'existing orders', 'existing orders & tracking', 'tracking'].includes(requested)) return 'Existing Orders & Tracking';
    if (['details', 'my details', 'profile', 'profile & shipping address', 'shipping address'].includes(requested)) return 'Profile & Shipping Address';
    if (['certificates', 'certificate', 'coa', 'coas', 'certificates of authenticity'].includes(requested)) return 'Certificates of Authenticity';
    if (['settings', 'account settings'].includes(requested)) return 'Account Settings';
    return '';
  };

  const applyAccountTab = (value, shouldScroll = true) => {
    const nextTab = normaliseAccountTab(value);
    if (!nextTab) return;
    if (shouldScroll) {
      pendingScrollTargetRef.current = nextTab === 'Existing Orders & Tracking' ? 'orders' : nextTab === 'Certificates of Authenticity' ? 'certificates' : nextTab === 'Account Settings' ? 'settings' : 'details';
      setScrollRequest((current) => current + 1);
    }
    setTab(nextTab);
  };

  useEffect(() => {
    const readLocationTab = () => {
      const hashTab = normaliseAccountTab(window.location.hash.replace(/^#/, ''));
      const queryTab = normaliseAccountTab(new URLSearchParams(window.location.search).get('tab'));
      const requestedTab = hashTab || queryTab;
      if (requestedTab) applyAccountTab(requestedTab, true);
    };

    const handleAccountTab = (event) => {
      applyAccountTab(event.detail?.tab || event.detail?.section || '', true);
    };

    readLocationTab();
    window.addEventListener('hashchange', readLocationTab);
    window.addEventListener('artiste:account-tab', handleAccountTab);
    return () => {
      window.removeEventListener('hashchange', readLocationTab);
      window.removeEventListener('artiste:account-tab', handleAccountTab);
    };
  }, []);

  useEffect(() => {
    const targetId = pendingScrollTargetRef.current;
    if (!targetId || !session?.user?.id) return;
    pendingScrollTargetRef.current = '';
    const frame = window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab, session?.user?.id, scrollRequest]);

  useEffect(() => {
    let active = true;

    const syncPortalSession = () => {
      if (!active) return;

      const value = getPortalSession('customer');

      setSession(value);
      setAuthLoading(false);

      if (!value) {
        setOrders([]);
        setProfile(blank);
        setSavedProfile(blank);
        setEditingAddress(false);
      }
    };

    syncPortalSession();

    const unsubscribe = subscribePortalSession(syncPortalSession);

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const loadAccount = useCallback(async (current) => {
    if (!current) return;

    setProfileLoading(true);
    setError('');

    try {
      const response = await portalFetch('/api/account');
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 401) {
          clearPortalSession();
          setSession(null);
        }

        throw new Error(
          data.error || 'Could not load your Customer account.'
        );
      }

      const meta = current.user?.user_metadata || {};
      const nextProfile = {
        ...blank,
        ...(data.profile || {}),
      };

      nextProfile.full_name ||= meta.full_name || '';
      nextProfile.phone ||= meta.phone || '';

      setProfile(nextProfile);
      setSavedProfile(nextProfile);
      setDeliveredQuotes(data.deliveredQuotes || []);
      setOrders(data.orders || []);

      setEditingAddress(false);

    } catch (err) {
      setError(err.message);
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session?.user?.id) {
      loadAccount(session);
    } else {
      setOrders([]);
      setProfile(blank);
      setSavedProfile(blank);
      setEditingAddress(false);
    }

    // The data refresh is keyed to the authenticated user ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, loadAccount]);

  useEffect(() => {
    if (!session?.user?.id || tab !== 'Existing Orders & Tracking') return undefined;

    let active = true;
    let requestInFlight = false;
    const refreshOrderStatuses = async () => {
      if (!active || requestInFlight || document.visibilityState === 'hidden') return;
      requestInFlight = true;
      try {
        const response = await portalFetch('/api/account');
        const data = await response.json().catch(() => ({}));
        if (active && response.ok && Array.isArray(data.orders)) setOrders(data.orders);
      } catch {
        // A background status refresh must never interrupt the account page.
      } finally {
        requestInFlight = false;
      }
    };

    const interval = window.setInterval(refreshOrderStatuses, 5000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshOrderStatuses();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', refreshOrderStatuses);

    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', refreshOrderStatuses);
    };
  }, [session?.user?.id, tab]);

  async function refreshLiveTracking(order, shipment) {
    const shipmentId = String(shipment?.id || order?.id || '').trim();
    const orderId = String(order?.id || '').trim();
    if (!shipmentId || !orderId || trackingSyncBusyId) return;
    const busyKey = shipmentId;
    setTrackingSyncBusyId(busyKey);
    setError('');
    setNotice('');
    try {
      const response = await portalFetch('/api/shipping/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, shipmentId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not refresh live courier tracking.');
      setNotice('Live shipment tracking refreshed from Shiprocket.');
      await loadAccount(session);
    } catch (syncError) {
      setError(syncError.message || 'Could not refresh live courier tracking.');
    } finally {
      setTrackingSyncBusyId('');
    }
  }

  async function cancelOrder(order, shipment = null) {
    const orderId = String(order?.id || '').trim();
    const shipmentId = String(shipment?.id || '').trim();
    const busyKey = shipmentId || orderId;
    if (!orderId || cancelBusyId || (shipment ? !canCancelShipment(order, shipment) : !canCancelOrder(order))) return;

    const isPhotography = shipment ? isPhotographyShipment(shipment) : orderContainsFineArtPhotography(order);
    const confirmed = window.confirm(shipment
      ? `Cancel this ${isPhotography ? 'Fine-Art Photography' : 'Original Painting'} shipment before packing? Only this shipment will be cancelled. Its artwork price and allocated shipping amount will be refunded to your original payment method within 5–7 business days; any other active shipment in this order will remain unchanged.`
      : 'Cancel this order before packing? Your full payment will be refunded automatically to your original payment method within 5–7 business days, and the artwork will return to gallery inventory.');
    if (!confirmed) return;

    setCancelBusyId(busyKey);
    setError('');
    setNotice('');
    try {
      const response = await portalFetch('/api/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, ...(shipmentId ? { shipmentId } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not cancel this order.');

      const cancelledAt = data.cancelled_at || new Date().toISOString();
      const cancelledShipmentIds = new Set((Array.isArray(data.cancelled_shipment_ids) ? data.cancelled_shipment_ids : (shipmentId ? [shipmentId] : [])).map(String));
      const cancelledItemIds = new Set((Array.isArray(data.cancelled_item_ids) ? data.cancelled_item_ids : []).map(String));
      setOrders((current) => current.map((row) => {
        if (String(row.id) !== orderId) return row;
        const isWholeOrderCancelled = Boolean(data.order_cancelled) || (!shipmentId && !Array.isArray(data.cancelled_shipment_ids));
        const tagItems = (items) => (Array.isArray(items) ? items : []).map((item) => {
          const itemId = String(item?.id || item?.painting_id || '');
          return cancelledItemIds.has(itemId) ? { ...item, cancelled_at: cancelledAt, refund_id: data.refund_id || item.refund_id || '' } : item;
        });
        return {
          ...row,
          status: isWholeOrderCancelled ? 'cancelled' : row.status,
          fulfillment_status: isWholeOrderCancelled ? 'cancelled' : row.fulfillment_status,
          shipment_status: isWholeOrderCancelled ? 'Cancelled by Customer' : 'Partially Cancelled',
          cancelled_at: isWholeOrderCancelled ? cancelledAt : row.cancelled_at,
          items: tagItems(row.items),
          shipments: (Array.isArray(row.shipments) ? row.shipments : []).map((currentShipment) => {
            if (!cancelledShipmentIds.has(String(currentShipment.id))) return currentShipment;
            return {
              ...currentShipment,
              fulfillment_status: 'cancelled',
              shipment_status: 'Cancelled by Customer',
              shipment_note: 'Cancelled by customer before packing; refund initiated.',
              cancelled_at: cancelledAt,
              refund_id: data.refund_id || currentShipment.refund_id || '',
              items: tagItems(currentShipment.items),
            };
          }),
        };
      }));
      setNotice(data.message || (data.order_cancelled ? 'Your order has been cancelled and the full remaining refund initiated.' : 'The selected shipment has been cancelled and its refund has been initiated. Other shipments remain active.'));
    } catch (cancelError) {
      setError(cancelError.message || 'Could not cancel this order.');
    } finally {
      setCancelBusyId('');
    }
  }

  async function confirmCollection(order, shipment) {
    const key = String(shipment.id || `${order.id}-${shipment.artist_name || 'studio'}`);
    if (collectionBusyId) return;
    setCollectionBusyId(key); setError(''); setNotice('');
    try {
      const response = await portalFetch(`/api/orders/${encodeURIComponent(order.id)}/collection`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'picked_up', shipmentId: shipment.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not confirm your collection.');
      setNotice(data.message || 'Collection confirmation saved.');
      await loadAccount(session);
    } catch (confirmError) { setError(confirmError.message || 'Could not confirm your collection.'); }
    finally { setCollectionBusyId(''); }
  }

  async function save(event) {
    event.preventDefault();

    setBusy(true);
    setError('');
    setNotice('');

    try {
      const response = await portalFetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 401) {
          clearPortalSession();
          setSession(null);
        }

        throw new Error(
          data.error || 'Could not save your details.'
        );
      }

      setProfile({
        ...blank,
        ...data.profile,
      });

      setSavedProfile({
        ...blank,
        ...data.profile,
      });

      setEditingAddress(false);
      setNotice('Your Customer details have been saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // Local credentials are cleared even if the logout request cannot reach the server.
    } finally {
      clearPortalSession();
      setSession(null);
      setOrders([]);
      setProfile(blank);
      setSavedProfile(blank);
      setEditingAddress(false);
      setNotice('You have been signed out.');
    }
  }

  if (authLoading) {
    return (
      <main className="paper-grain min-h-screen px-5 py-16">
        <div className="mx-auto max-w-3xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-10 text-center">
          <ShieldCheck className="mx-auto text-clay" size={30} />
          <p className="mt-3 font-display text-2xl">
            Securing your Customer account…
          </p>
        </div>
      </main>
    );
  }

  const visibleOrders = orders.filter((order) => ['paid', 'cancelled', 'canceled', 'refunded'].includes(String(order.status || '').trim().toLowerCase()));

  return (
    <main className="paper-grain min-h-screen px-5 py-8 md:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex justify-end">
          <a
            href="/#gallery"
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-clay"
          >
            <ArrowLeft size={14} />
            Back to Collection
          </a>
        </div>

        {session && (
          <>
            <p className="eyebrow flex items-center gap-2">
              <UserRound size={14} />
              For Customers
            </p>
            <h1 className="mt-2 font-display text-5xl">
              A home for your{' '}
              <em className="font-normal text-clay">art stories.</em>
            </h1>
          </>
        )}

        {error && (
          <p
            role="alert"
            className="mt-6 rounded-xl bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="mt-6 rounded-xl bg-green-50 p-3 text-sm text-green-800"
          >
            {notice}
          </p>
        )}

        {!session ? (
          <div className="mx-auto mt-8 max-w-xl">
            <EmailOtpAuth accountType="customer" />
          </div>
        ) : (
          <>
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm text-muted">
                <ShieldCheck size={15} className="text-green-700" />
                Verified Customer
                <b className="text-ink">{session.user.email}</b>
              </p>

              <button
                className="action-btn flex items-center gap-2"
                onClick={logout}
              >
                <LogOut size={14} />
                Sign out
              </button>
            </div>

            {profileLoading && (
              <p className="mt-4 text-xs text-muted">
                Refreshing your private account details…
              </p>
            )}

            <div className="mt-6 flex flex-wrap gap-2">
              {['Profile & Shipping Address', 'Existing Orders & Tracking', 'Certificates of Authenticity', 'Account Settings'].map((name) => (
                <button
                  key={name}
                  onClick={() => applyAccountTab(name, true)}
                  className={`rounded-full px-5 py-2 text-xs font-bold uppercase tracking-wider ${
                    tab === name
                      ? 'bg-ink text-white'
                      : 'border border-[#d9cfc1]'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>

            {tab === 'Existing Orders & Tracking' ? (
              <section id="orders" className="mt-5 grid scroll-mt-28 gap-4">
                {deliveredQuotes.map(quote => <article key={quote.id} className="rounded-xl border p-4">
                  <b>International delivered quote ? {quote.destination.city}, {quote.destination.country}</b>
                  {quote.status === 'draft' ? <p>Awaiting measured parcels and insured carrier pricing.</p> : <><p>INR {quote.customer_total_rupees} ? valid until {new Date(quote.expires_at).toLocaleString()}</p>
                  <LocalCurrencyEstimate country={quote.destination.country} rupees={Number(quote.customer_total_rupees)} /><p>{quote.incoterm === 'DDP' ? `Includes INR ${quote.freight} international freight and INR ${quote.import_charges} in prepaid import charges.` : 'Under DAP you pay destination duties and import taxes.'} The purchase is for personal acquisition and conveys no reproduction rights.</p>
                  <button type="button" className="btn-primary" disabled={!!payingQuote || new Date(quote.expires_at) <= new Date()} onClick={() => payDeliveredQuote(quote)}>Accept quote and pay</button></>}
                </article>)}{quoteMessage && <p role="status">{quoteMessage}</p>}
                {visibleOrders.map((order) => {
                  const shipments = Array.isArray(order.shipments) ? order.shipments : [];
                  const cancelledCount = shipments.filter((shipment) => isShipmentCancelled(shipment)).length;
                  const partiallyCancelled = cancelledCount > 0 && cancelledCount < order.shipments.length;
                  const overallShipmentStatus = shipments.length > 0
                    ? (cancelledCount === order.shipments.length
                      ? 'Cancelled'
                      : (partiallyCancelled
                        ? 'Partially Cancelled (Active Shipment Processing)'
                        : (['canceled', 'cancelled'].includes(String(order.shipment_status || '').trim().toLowerCase())
                          ? 'Processing'
                          : (order.shipment_status || 'Processing'))))
                    : (order.shipment_status || 'Processing');
                  return (
                  <article
                    key={order.id}
                    className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="eyebrow">
                          {order.merchant_order_ref}
                        </p>

                        <h2 className="mt-1 font-display text-2xl">
                          {order.painting_title ||
                            `${Array.isArray(order.items) ? order.items.length : 0} artworks`}
                        </h2>

                        <p className="mt-1 text-xs text-muted">
                          Placed {new Date(order.created_at).toLocaleString('en-IN')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="pill">
                          {partiallyCancelled
                            ? 'Partially Cancelled — Other Shipments Active'
                            : (String(order.status || '').toLowerCase() === 'cancelled'
                              ? 'Cancelled — Full Refund Initiated'
                              : (order.status || 'Pending'))}
                        </span>

                        {String(order.status || '').toLowerCase() === 'paid' ? (
                          <>
                            <a
                              href={`/invoice/${order.id}`}
                              className="btn-primary inline-flex items-center gap-2 text-[10px]"
                              target="_blank"
                              rel="noreferrer"
                            >
                              <FileText size={14} />
                              Download Bill of Supply ({order.bill_number || 'serial number pending'})
                            </a>
                            {!order.shipments?.length && canCancelOrder(order) && (
                              <button
                                type="button"
                                onClick={() => cancelOrder(order)}
                                disabled={Boolean(cancelBusyId)}
                                className="inline-flex items-center gap-2 rounded-full border border-[#B88746] bg-white px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#7A332A] transition-colors hover:bg-[#F8EEE9] disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {cancelBusyId === String(order.id)
                                  ? <><RefreshCw size={13} className="animate-spin" /> Cancelling…</>
                                  : <><XCircle size={13} /> Cancel Order</>}
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-[10px] text-muted">
                            Bill of Supply available after payment confirmation
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 grid gap-3 border-t border-[#eee6db] pt-4 sm:grid-cols-2">
                      <div>
                        <small className="eyebrow">Total paid</small>
                        <p className="mt-1 font-semibold">
                          {money(order.total_amount ?? order.amount_paise / 100)}
                        </p>
                      </div>

                      <div>
                        <small className="eyebrow">Overall shipment status</small>
                        <p className="mt-1 font-semibold">
                          {overallShipmentStatus}
                        </p>
                      </div>
                    </div>

                    {order.shipments?.length ? (
                      <div className="mt-4 border-t border-[#eee6db] pt-4">
                        <h3 className="flex items-center gap-2 font-display text-xl">
                          <PackageCheck size={18} />
                          Live Shipment &amp; Courier Tracking
                        </h3>

                        <div className="mt-3 grid gap-3 md:grid-cols-2">
                          {order.shipments.map((shipment, index) => {
                            const cancelled = isShipmentCancelled(shipment);
                            return (
                              <div
                                key={`${shipment.shiprocket_shipment_id || shipment.awb_code || index}`}
                                className={cancelled
                                  ? 'rounded-xl border border-red-200 bg-red-50/50 p-3.5 text-xs leading-5'
                                  : 'rounded-xl border border-[#D5C5AA] bg-white/80 p-3.5 text-xs leading-5'}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="font-semibold text-[#2F4239]">{(Array.isArray(shipment.items) ? shipment.items : []).map((item) => item.title || 'Artwork').join(' · ') || 'Artwork shipment'}</p>
                                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider ${cancelled ? 'bg-red-100 text-red-800 border border-red-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
                                    {cancelled ? 'CANCELLED · REFUNDED' : 'ACTIVE · PROCESSING'}
                                  </span>
                                </div>
                                {cancelled ? (
                                  <p className="mt-2 font-semibold text-red-700">Cancelled by collector · Razorpay refund initiated (5–7 business days)</p>
                                ) : (
                                  <span className="mt-1 inline-flex rounded-full border border-[#B88746]/45 bg-white px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#51483F]">{isPhotographyShipment(shipment) ? 'Fine-Art Photography · 2h Cancel Window' : 'Original Painting · 24h Cancel Window'}</span>
                                )}
                                <p className="mt-2">Courier Partner: <b>{shipment.courier_name || 'Courier being assigned'}</b></p>

                                <p>
                                  AWB Tracking Number:{' '}
                                  <span className="break-all font-semibold">
                                    {shipment.awb_code || 'Assigning upon pickup'}
                                  </span>
                                </p>
                                {!cancelled && <p>Expected Pickup Date: <b>{expectedPickupDate(shipment)}</b></p>}
                                {!cancelled && <p>Expected Pickup Window: <b>{expectedPickupWindow(shipment)}</b></p>}
                                {!cancelled && <p>Estimated Delivery Date (EDD): <b>{estimatedDeliveryLabel(shipment)}</b></p>}
                                <p>Latest Live Status: <b>{customerShipmentStatus(shipment)}</b></p>
                                {(shipment.delivery_executive_name || shipment.delivery_executive_phone || isOutForDelivery(shipment)) && <div className="mt-1 rounded-md border border-[#e8dece] bg-white/70 px-2 py-1.5"><b>{isOutForDelivery(shipment) ? 'Out-for-delivery contact' : 'Delivery executive'}</b><p>{shipment.delivery_executive_name || (isOutForDelivery(shipment) ? 'Delivery executive assigned' : 'Courier rider assigned')}{shipment.delivery_executive_phone ? <> · <a className="font-semibold underline" href={`tel:${shipment.delivery_executive_phone}`}>{shipment.delivery_executive_phone}</a></> : isOutForDelivery(shipment) ? <span className="text-muted"> · Courier has not shared the delivery number yet.</span> : null}</p></div>}
                                {shipment.latest_scan_location && (
                                  <p className="mt-1">Latest scan location: {shipment.latest_scan_location}{shipment.latest_scan_at ? ` · ${formatIstDateTime(shipment.latest_scan_at)}` : ''}</p>
                                )}
                                {((Array.isArray(shipment.tracking_history) && shipment.tracking_history.length > 0) || shipment.tracking_status || shipment.latest_scan_at) && (
                                  <details className="mt-2 rounded-lg border border-[#e8dece] bg-white/70 p-2">
                                    <summary className="cursor-pointer list-none font-bold text-[#2F4239]">View full tracking details · {Array.isArray(shipment.tracking_history) ? shipment.tracking_history.length : 0} events</summary>
                                    <p className="mt-2 text-[10px] uppercase tracking-wider text-muted">Complete courier journey · newest first</p>
                                    {Array.isArray(shipment.tracking_history) && shipment.tracking_history.length > 0 ? <ol className="mt-2 grid gap-2">{sortedTrackingHistory(shipment.tracking_history).map((scan, scanIndex) => (
                                      <li key={`${scan?.timestamp || scan?.date || scanIndex}-${scan?.status || 'scan'}`} className="border-l-2 border-[#B88746]/50 pl-2">
                                        <b>{scan?.shipment_attempt === 'previous' ? `Previous shipment · ${scan?.status || scan?.activity || 'Tracking update'}` : (/cancel/i.test(String(scan?.status || scan?.activity || '')) ? 'Previous shipment attempt · Cancelled' : (scan?.status || scan?.activity || 'Tracking update'))}</b>{scan?.location ? ` · ${scan.location}` : ''}{(scan?.timestamp || scan?.date || scan?.activity_date) ? <span className="block text-[10px] text-muted">{formatIstDateTime(scan.timestamp || scan.date || scan.activity_date)}</span> : null}{scan?.remarks ? <span className="block text-[10px] text-muted">{scan.remarks}</span> : null}
                                      </li>
                                    ))}</ol> : <p className="mt-2 text-xs text-muted">Shiprocket has not supplied scan events for this shipment yet.</p>}
                                  </details>
                                )}
                                <div className="mt-2 flex flex-wrap gap-2">
                                  {isActivePaidOrder(order) && !isLocalCollection(shipment) && !isCustomerCancelledShipment(shipment) && <button type="button" onClick={() => refreshLiveTracking(order, shipment)} disabled={trackingSyncBusyId === String(shipment.id || order.id)} className="inline-flex items-center gap-2 rounded-full border border-[#B88746] bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[#2F4239] disabled:opacity-50">{trackingSyncBusyId === String(shipment.id || order.id) ? <><RefreshCw size={12} className="animate-spin"/> Refreshing…</> : <><RefreshCw size={12}/> Refresh Live Tracking</>}</button>}
                                  {canCancelShipment(order, shipment) && <button type="button" onClick={() => cancelOrder(order, shipment)} disabled={Boolean(cancelBusyId)} className="inline-flex items-center gap-2 rounded-full border border-[#A64D3A] bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[#8A332A] disabled:opacity-50">{cancelBusyId === String(shipment.id) ? <><RefreshCw size={12} className="animate-spin"/> Cancelling…</> : <><XCircle size={12}/> {isPhotographyShipment(shipment) ? 'Cancel Photography' : 'Cancel Painting'}</>}</button>}
                                </div>

                                {Number(shipment.courier_id) === -102 && ['Studio pickup selected', 'Studio collection completed'].includes(shipment.shipment_status) && (
                                  <div className="mt-2 rounded-lg border border-[#D5C5AA] bg-white/70 p-2">
                                    <b>Studio collection point</b>

                                    <p>
                                      {[
                                        shipment.pickup_contact_name,
                                        shipment.pickup_phone,
                                        shipment.pickup_address,
                                        shipment.pickup_landmark,
                                        shipment.pickup_locality,
                                        shipment.pickup_city,
                                        shipment.pickup_state,
                                        shipment.pickup_pincode,
                                      ].filter(Boolean).join(', ')}
                                    </p>

                                    <p className="mt-1">
                                      Private collection instructions: {shipment.pickup_instructions || 'Contact the Artist / studio to arrange a collection appointment.'}
                                    </p>
                                    {shipment.customer_picked_up_at && <p className="mt-1">Collector confirmed: {new Date(shipment.customer_picked_up_at).toLocaleString('en-IN')}</p>}
                                    {shipment.host_handed_over_at && <p className="mt-1">Host handover confirmed: {new Date(shipment.host_handed_over_at).toLocaleString('en-IN')}</p>}
                                    {shipment.shipment_status !== 'Studio collection completed' && !shipment.customer_picked_up_at && <button type="button" onClick={() => confirmCollection(order, shipment)} disabled={Boolean(collectionBusyId)} className="mt-3 rounded-full bg-[#2F4239] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#ECE2D0] disabled:opacity-50">{collectionBusyId === String(shipment.id || `${order.id}-${shipment.artist_name || 'studio'}`) ? 'Saving…' : 'Mark as Picked Up'}</button>}
                                    {shipment.shipment_status === 'Studio collection completed' && <p className="mt-2 font-semibold text-[#2F4239]">Collection confirmed by both parties.</p>}
                                  </div>
                                )}

                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 text-xs leading-5">
                        <h3 className="flex items-center gap-2 font-display text-xl"><PackageCheck size={18}/> Live Shipment &amp; Courier Tracking</h3>
                        <p className="mt-2">Courier Partner: <b>{order.courier_name || 'Courier being assigned'}</b></p>
                        <p>AWB Tracking Number: <b className="break-all">{order.awb_code || 'Assigning upon pickup'}</b></p>
                        <p>Expected Pickup Date: <b>{expectedPickupDate(order)}</b></p>
                        <p>Expected Pickup Window: <b>{expectedPickupWindow(order)}</b></p>
                        <p>Estimated Delivery Date (EDD): <b>{estimatedDeliveryLabel(order)}</b></p>
                        <p>Latest Live Status: <b>{customerShipmentStatus(order)}</b></p>
                        {order.latest_scan_location && <p>Latest scan location: {order.latest_scan_location}{order.latest_scan_at ? ` · ${formatIstDateTime(order.latest_scan_at)}` : ''}</p>}
                        {(order.delivery_executive_name || order.delivery_executive_phone) && <p>Delivery executive: <b>{order.delivery_executive_name || 'Courier rider assigned'}</b>{order.delivery_executive_phone ? ` · ${order.delivery_executive_phone}` : ''}</p>}
                        {Array.isArray(order.tracking_history) && order.tracking_history.length > 0 && <ol className="mt-2 grid gap-1.5">{sortedTrackingHistory(order.tracking_history).map((scan, scanIndex) => <li key={`${scan?.timestamp || scan?.date || scanIndex}-${scan?.status || 'scan'}`} className="border-l-2 border-[#B88746]/50 pl-2"><b>{scan?.status || scan?.activity || 'Tracking update'}</b>{scan?.location ? ` · ${scan.location}` : ''}{(scan?.timestamp || scan?.date || scan?.activity_date) ? <span className="block text-[10px] text-muted">{formatIstDateTime(scan.timestamp || scan.date || scan.activity_date)}</span> : null}{scan?.remarks ? <span className="block text-[10px] text-muted">{scan.remarks}</span> : null}</li>)}</ol>}
                        {isActivePaidOrder(order) && !isLocalCollection(order) && <button type="button" onClick={() => refreshLiveTracking(order, order)} disabled={trackingSyncBusyId === String(order.id)} className="mt-2 inline-flex items-center gap-2 rounded-full border border-[#B88746] bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[#2F4239] disabled:opacity-50">{trackingSyncBusyId === String(order.id) ? <><RefreshCw size={12} className="animate-spin"/> Refreshing…</> : <><RefreshCw size={12}/> Refresh Live Tracking</>}</button>}
                      </div>
                    )}

                  </article>
                  );
                })}

                {!visibleOrders.length && (
                  <div className="rounded-2xl border border-dashed border-[#cfc2b1] p-12 text-center">
                    <PackageCheck className="mx-auto text-clay" size={28} />

                    <h2 className="mt-3 font-display text-2xl">
                      No orders yet
                    </h2>

                    <p className="mt-2 text-sm text-muted">
                      Your successful Artiste™ purchases will appear here.
                    </p>

                    <a
                      href="/#gallery"
                      className="btn-primary mt-5 inline-flex items-center gap-2"
                    >
                      Explore the collection
                      <ArrowUpRight size={15} />
                    </a>
                  </div>
                )}
              </section>
            ) : tab === 'Certificates of Authenticity' ? (
              <section id="certificates" className="mt-5 max-w-3xl scroll-mt-28 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft">
                <h2 className="font-display text-3xl">Certificates of Authenticity</h2>
                <p className="mt-2 text-xs leading-5 text-muted">Download the certificate archive associated with your confirmed photography editions.</p>
                <div className="mt-5 grid gap-3">
                  {orders.filter((order) => String(order.status || '').toLowerCase() === 'paid' && (Array.isArray(order.items) ? order.items : []).some((item) => item.print_lab_managed || item.creator_role === 'Photographer' || item.category === 'Photography')).map((order) => (
                    <article key={order.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D5C5AA] bg-white/70 p-4">
                      <div><p className="eyebrow">{order.merchant_order_ref || order.id}</p><p className="mt-1 font-semibold">{order.painting_title || 'Fine-Art Photography edition'}</p><p className="mt-1 text-xs text-muted">{new Date(order.created_at).toLocaleDateString('en-IN')}</p></div>
                      <a href={`/certificate/${order.id}`} target="_blank" rel="noreferrer" className="btn-primary inline-flex items-center gap-2"><FileText size={14}/> View / Download COA</a>
                    </article>
                  ))}
                  {!orders.some((order) => String(order.status || '').toLowerCase() === 'paid' && (Array.isArray(order.items) ? order.items : []).some((item) => item.print_lab_managed || item.creator_role === 'Photographer' || item.category === 'Photography')) && <p className="rounded-xl border border-dashed border-[#D5C5AA] p-6 text-center text-sm text-muted">Your Certificate of Authenticity PDFs will appear here after a photography edition is confirmed.</p>}
                </div>
              </section>
            ) : tab === 'Account Settings' ? (
              <section id="settings" className="mt-5 scroll-mt-28"><AccountSettings accountType="customer" /></section>
            ) : (
              <section
                id="details"
                className="mt-5 max-w-3xl scroll-mt-28 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="mb-2 flex items-center gap-2 font-display text-3xl">
                      <MapPin size={22} className="text-clay" />
                      My Details
                    </h2>

                    <p className="text-xs leading-5 text-muted">
                      Your saved shipping details are used at checkout and remain private to your account.
                    </p>
                  </div>

                  {!editingAddress && (
                    <button
                      type="button"
                      onClick={() => setEditingAddress(true)}
                      className="btn-secondary"
                    >
                      Edit Shipping Address
                    </button>
                  )}
                </div>

                {!editingAddress ? (
                  <div className="mt-5 rounded-2xl bg-[#F9F4EA] p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">{profile.full_name}</p>
                        <p className="mt-1 text-xs text-muted">
                          +91 {String(profile.phone || '').replace(/^\+?91/, '')}
                        </p>
                      </div>

                      <span className="pill">Saved address</span>
                    </div>

                    <p className="mt-3 text-sm leading-6">
                      {profile.address}
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      Landmark: {profile.landmark}
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      {[
                        profile.locality,
                        profile.city,
                        profile.state,
                        profile.pincode,
                      ].filter(Boolean).join(', ')}
                    </p>
                  </div>
                ) : (
                  <form onSubmit={save} className="mt-5 grid gap-4">
                    <IndianAddressForm
                      value={profile}
                      onChange={(patch) => setProfile(
                        (current) => ({ ...current, ...patch })
                      )}
                      showContact
                    />

                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={busy}
                        className="btn-primary inline-flex items-center justify-center gap-2"
                      >
                        {busy ? <><span className="inline-spinner"/> Saving…</> : <>Save Customer details <ArrowUpRight size={15}/></>}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setProfile(savedProfile);
                          setEditingAddress(false);
                        }}
                        className="btn-secondary"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </section>
            )}
          </>
        )}

        <p className="mt-14 text-center text-[9px] uppercase tracking-[.2em] text-muted">
          Artiste™ · Customer account
        </p>
      </div>
    </main>
  );
}
