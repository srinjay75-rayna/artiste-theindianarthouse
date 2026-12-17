"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  LogOut,
  MapPin,
  PackageCheck,
  ShieldCheck,
  UserRound,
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

export default function AccountPage() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [tab, setTab] = useState('Profile & Shipping Address');
  const [profile, setProfile] = useState(blank);
  const [savedProfile, setSavedProfile] = useState(blank);
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState(false);
  const [collectionBusyId, setCollectionBusyId] = useState('');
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

  async function cancelOrder(order) {
    if (!order?.id || cancelBusyId) return;
    const confirmed = window.confirm('Cancel this order before packing begins? Your full order amount will be refunded to your original payment method within 5–7 business days. Once packing or production begins, cancellation is no longer available.');
    if (!confirmed) return;
    setCancelBusyId(String(order.id));
    setError('');
    setNotice('');
    try {
      const response = await portalFetch('/api/orders/cancel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not cancel this order.');
      setNotice(data.message || 'Order cancelled. Your full refund is due within 5–7 business days.');
      await loadAccount(session);
    } catch (cancelError) {
      setError(cancelError.message || 'Could not cancel this order.');
    } finally {
      setCancelBusyId('');
    }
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
          <div className="mt-8 max-w-2xl">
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
                {orders.map((order) => (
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
                          {order.status || 'Pending'}
                        </span>

                        {String(order.status || '').toLowerCase() === 'paid' ? (
                          <a
                            href={`/invoice/${order.id}`}
                            className="btn-primary inline-flex items-center gap-2 text-[10px]"
                            target="_blank"
                            rel="noreferrer"
                          >
                            <FileText size={14} />
                            Download Bill of Supply ({order.bill_number || 'serial number pending'})
                          </a>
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
                          {order.shipment_status || 'Processing'}
                        </p>
                      </div>
                    </div>
                    {String(order.fulfillment_status || '').toLowerCase() === 'cancelled' || String(order.status || '').toLowerCase() === 'cancelled' ? (
                      <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">Cancelled by Collector — Refund Due. The full refund is to be returned to the original payment method within 5–7 business days.</p>
                    ) : String(order.fulfillment_status || '').toLowerCase() === 'in_production' || (order.shipments || []).some((shipment) => String(shipment.fulfillment_status || '').toLowerCase() === 'in_production') ? (
                      <p className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs leading-5 text-[#2F4239]">In production — this fine-art photography edition is being custom-printed to the collector’s selected specifications. Per gallery policy, it can no longer be cancelled or returned.</p>
                    ) : (order.shipments || []).some((shipment) => shipment.packed_at || shipment.pickup_requested_at || ['pickup_scheduled','packed','shipped','delivered'].includes(String(shipment.fulfillment_status || '').toLowerCase())) ? (
                      <p className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs leading-5 text-[#2F4239]">Packed &amp; scheduled for courier pickup ({(order.shipments || []).filter((shipment) => shipment.packed_at || shipment.pickup_requested_at || ['pickup_scheduled','packed','shipped','delivered'].includes(String(shipment.fulfillment_status || '').toLowerCase())).map((shipment) => `${shipment.courier_name || 'Courier'} · AWB: ${shipment.awb_code || 'Assigned'}`).join('; ')}) — per gallery policy, artworks cannot be cancelled once packed.</p>
                    ) : String(order.status || '').toLowerCase() === 'paid' && ['awaiting_packing','in_preparation','in preparation'].includes(String(order.fulfillment_status || 'awaiting_packing').toLowerCase()) && (order.shipments || []).every((shipment) => !shipment.packed_at && !shipment.pickup_requested_at && ['awaiting_packing','in_preparation','in preparation'].includes(String(shipment.fulfillment_status || 'awaiting_packing').toLowerCase())) ? (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><p className="text-xs leading-5 text-muted"><b className="text-ink">Awaiting Packing / In Preparation.</b> Cancellation remains available until the Artist or production partner marks the order packed.</p><button type="button" onClick={() => cancelOrder(order)} disabled={Boolean(cancelBusyId)} className="rounded-full border border-[#8b4c3e] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#8b4c3e] disabled:opacity-50">{cancelBusyId === String(order.id) ? 'Cancelling…' : 'Cancel Order'}</button></div>
                    ) : null}

                    {order.shipments?.length ? (
                      <div className="mt-4 border-t border-[#eee6db] pt-4">
                        <h3 className="flex items-center gap-2 font-display text-xl">
                          <PackageCheck size={18} />
                          Courier &amp; tracking
                        </h3>

                        <div className="mt-3 grid gap-3 md:grid-cols-2">
                          {order.shipments.map((shipment, index) => (
                            <div
                              key={`${shipment.shiprocket_shipment_id || shipment.awb_code || index}`}
                              className="rounded-xl bg-[#F9F4EA] p-3 text-xs leading-5"
                            >
                              <b>
                                {shipment.courier_name || 'Courier being assigned'}
                              </b>

                              <p>
                                Tracking / AWB:{' '}
                                <span className="break-all font-semibold">
                                  {shipment.awb_code ||
                                    shipment.shiprocket_shipment_id ||
                                    (/Local delivery|Studio pickup/i.test(shipment.shipment_status || '')
                                      ? 'Not applicable — local delivery / studio collection'
                                      : 'Awaiting dispatch')}
                                </span>
                              </p>

                              <p>
                                Shipment status: {shipment.shipment_status || 'Processing'}
                              </p>
                              {shipment.shipping_label_url && <a className="mt-2 inline-flex font-semibold text-clay underline" href={shipment.shipping_label_url} target="_blank" rel="noreferrer">Download Shipping Label (PDF)</a>}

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

                              {shipment.shipment_note && (
                                <p className="mt-1 text-muted">
                                  {shipment.shipment_note}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 grid gap-3 border-t border-[#eee6db] pt-4 sm:grid-cols-2">
                        <div>
                          <small className="eyebrow">Courier</small>
                          <p className="mt-1 font-semibold">
                            {order.courier_name || 'Being assigned'}
                          </p>
                        </div>

                        <div>
                          <small className="eyebrow">Shiprocket tracking ID</small>
                          <p className="mt-1 break-all font-semibold">
                            {order.shiprocket_awb_code ||
                              order.shiprocket_shipment_id ||
                              'Awaiting dispatch'}
                          </p>
                        </div>
                      </div>
                    )}

                    {order.shipment_note && (
                      <p className="mt-3 text-xs text-muted">
                        Shipping update: {order.shipment_note}
                      </p>
                    )}
                  </article>
                ))}

                {!orders.length && (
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
