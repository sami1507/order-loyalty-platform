'use client';

import { Banknote, MapPin, Navigation, Store, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Quote, TrackedOrder } from '@/shared/types';
import { api, ApiError } from '../api';
import { OpenBadge } from '../components';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { Totals } from './Totals';
import { useQuote } from './useQuote';

const KEY_STORE = 'olp.checkout.v1';
const CONTACT_STORE = 'olp.contact.v1';

/**
 * One key per checkout attempt. A double tap, a retry after a lost connection
 * or a reload sends the same key, so the server answers with the same order
 * instead of creating a second one. A changed cart or total gets a new key.
 */
function attemptKey(signature: string): string {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY_STORE) ?? 'null') as {
      signature: string;
      key: string;
    } | null;
    if (saved?.signature === signature) return saved.key;
    const key = crypto.randomUUID();
    sessionStorage.setItem(KEY_STORE, JSON.stringify({ signature, key }));
    return key;
  } catch {
    return crypto.randomUUID();
  }
}

export function mapLinks(lat: number, lng: number) {
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
    waze: `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`,
    osm: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`,
  };
}

export default function CheckoutPage() {
  const router = useRouter();
  const { t, pick, locale } = useI18n();
  const { meta, money, clock, cart, cartReady, coupon, redeem, clearCart, refreshMeta } = useApp();
  const { quote, open, setQuote } = useQuote();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const done = useRef(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CONTACT_STORE) ?? 'null') as {
        name: string;
        phone: string;
      } | null;
      if (saved) {
        setName(saved.name);
        setPhone(saved.phone);
      }
    } catch {
      /* nothing saved */
    }
  }, []);
  useEffect(() => {
    if (meta?.account) {
      setName((v) => v || meta.account!.name);
      setPhone((v) => v || meta.account!.phone);
    }
  }, [meta?.account]);
  useEffect(() => {
    if (cartReady && cart.length === 0 && !done.current) router.replace('/cart');
  }, [cartReady, cart.length, router]);

  if (!meta || !cartReady || cart.length === 0)
    return <div className="skeleton" style={{ height: 320 }} aria-busy="true" />;

  const state = open ?? meta.open;
  const canSend = state.isOpen && state.acceptingOrders && quote !== null && quote.issues.length === 0;
  const links = mapLinks(meta.branch.latitude, meta.branch.longitude);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!quote || sending) return;
    const next: typeof errors = {};
    if (!name.trim()) next.name = t('checkout.nameRequired');
    if (phone.replace(/\D/g, '').length < 8) next.phone = t('checkout.phoneInvalid');
    setErrors(next);
    if (next.name || next.phone) return;

    const lines = cart.map(({ productId, qty, optionIds, note: n }) => ({
      productId,
      qty,
      optionIds,
      note: n,
    }));
    const signature = JSON.stringify([lines, coupon, redeem, quote.totalMinor]);
    setSending(true);
    setNotice(null);
    try {
      const res = await api<{ order: TrackedOrder; trackingToken: string }>('/api/orders', {
        body: {
          lines,
          contactName: name.trim(),
          contactPhone: phone.trim(),
          note: note.trim() || null,
          couponCode: coupon || null,
          redeemPoints: meta!.account ? redeem : 0,
          expectedTotalMinor: quote.totalMinor,
          idempotencyKey: attemptKey(signature),
          locale,
        },
      });
      // Only now — after the server confirmed the save — is the order shown as placed.
      done.current = true;
      try {
        localStorage.setItem(CONTACT_STORE, JSON.stringify({ name: name.trim(), phone: phone.trim() }));
        sessionStorage.removeItem(KEY_STORE);
      } catch {
        /* fine */
      }
      clearCart();
      void refreshMeta();
      router.replace(`/t/${res.trackingToken}`);
    } catch (err) {
      setSending(false);
      if (!(err instanceof ApiError)) return setNotice(t('common.error'));
      if (err.code === 'price_changed' && err.details?.quote) {
        const fresh = err.details.quote as Quote;
        setQuote(fresh);
        return setNotice(t('cart.priceChanged', { total: money(fresh.totalMinor) }));
      }
      if (err.code === 'cart_changed') {
        router.push('/cart');
        return;
      }
      if (err.code === 'shop_closed' || err.code === 'orders_paused') {
        void refreshMeta();
        return setNotice(t(err.code === 'shop_closed' ? 'checkout.closed' : 'checkout.paused'));
      }
      if (err.code === 'invalid_phone') return setErrors({ phone: t('checkout.phoneInvalid') });
      setNotice(err.status === 0 ? t('checkout.failed') : t('common.error'));
    }
  }

  return (
    <form className="narrow stack" style={{ marginInline: 'auto' }} onSubmit={submit} noValidate>
      <h1 className="h1">{t('checkout.title')}</h1>

      <section className="card pad stack">
        <div className="pickup-card">
          <span className="small muted">{t('checkout.pickupFrom')}</span>
          <strong className="row">
            <Store size={18} aria-hidden="true" /> {pick(meta.shop.nameAr, meta.shop.nameEn)} —{' '}
            {pick(meta.branch.nameAr, meta.branch.nameEn)}
          </strong>
          <span className="row">
            <MapPin size={18} aria-hidden="true" /> {pick(meta.branch.addressAr, meta.branch.addressEn)}
          </span>
          {meta.branch.isDemoLocation && <span className="tag warn">{t('checkout.demoLocation')}</span>}
          <div className="row wrap">
            <span className="tag ember">{t('brand.pickup')}</span>
            <OpenBadge open={state} />
          </div>
          <div className="row wrap" aria-label={t('checkout.directions')}>
            <Navigation size={16} aria-hidden="true" />
            <a href={links.google} target="_blank" rel="noreferrer">
              Google Maps
            </a>
            <a href={links.waze} target="_blank" rel="noreferrer">
              Waze
            </a>
            <a href={links.osm} target="_blank" rel="noreferrer">
              OpenStreetMap
            </a>
          </div>
        </div>
      </section>

      <section className="card pad stack">
        <h2 className="h2">{t('checkout.contact')}</h2>
        <label className="field">
          <span>{t('checkout.name')}</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            maxLength={60}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'err-name' : undefined}
          />
          {errors.name && (
            <span id="err-name" className="error-text" role="alert">
              {errors.name}
            </span>
          )}
        </label>
        <label className="field">
          <span>{t('checkout.phone')}</span>
          <input
            className="input num"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={24}
            style={{ textAlign: 'start' }}
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={errors.phone ? 'err-phone' : 'help-phone'}
          />
          {errors.phone ? (
            <span id="err-phone" className="error-text" role="alert">
              {errors.phone}
            </span>
          ) : (
            <span id="help-phone" className="small muted">
              {t('checkout.phoneHelp')}
            </span>
          )}
        </label>
        <label className="field">
          <span>
            {t('checkout.note')} <span className="muted small">({t('common.optional')})</span>
          </span>
          <textarea
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
          />
        </label>
      </section>

      <section className="card pad stack">
        <h2 className="h2">{t('checkout.payment')}</h2>
        <div className="opt" style={{ cursor: 'default' }}>
          <Banknote size={22} aria-hidden="true" />
          <span className="grow">
            <strong>{t('checkout.cash')}</strong>
            <br />
            <span className="small muted">{t('checkout.cashHelp')}</span>
          </span>
        </div>
        <h2 className="h2">{t('checkout.policy')}</h2>
        <p className="small muted">
          {pick(meta.branch.cancelPolicyAr, meta.branch.cancelPolicyEn) || t('checkout.policyDefault')}
        </p>
      </section>

      <section className="card pad stack">
        {quote ? (
          <>
            <Totals sums={quote} />
            <p className="small muted num">
              {t('cart.eta')}: {t('cart.etaRange', { min: quote.eta.minMinutes, max: quote.eta.maxMinutes })}
            </p>
          </>
        ) : (
          <div className="skeleton" style={{ height: 96 }} />
        )}
        {!state.isOpen && (
          <p className="notice warn">
            <TriangleAlert size={18} aria-hidden="true" />
            <span>
              {t('checkout.closed')} {state.opensAt && t('open.opensAt', { time: clock(state.opensAt) })}
            </span>
          </p>
        )}
        {state.isOpen && !state.acceptingOrders && (
          <p className="notice warn">
            <TriangleAlert size={18} aria-hidden="true" />
            <span>{t('checkout.paused')}</span>
          </p>
        )}
        {notice && (
          <p className="notice bad" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <span>{notice}</span>
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={!canSend || sending}>
          {sending ? (
            t('checkout.placing')
          ) : (
            <>
              {t('checkout.place')}
              {quote && <span className="num"> · {money(quote.totalMinor)}</span>}
            </>
          )}
        </button>
        <Link href="/cart" className="btn quiet block">
          {t('common.back')}
        </Link>
      </section>
    </form>
  );
}
