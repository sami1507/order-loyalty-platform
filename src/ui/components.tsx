'use client';

import { ClipboardList, Languages, Minus, Plus, ShoppingBag, User, WifiOff, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OpenState } from '@/shared/types';
import { useI18n } from './i18n';
import { useApp } from './store';

export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="18" fill="#2a1b12" />
      <path
        d="M32 10c3 9 13 13 13 25a13 13 0 0 1-26 0c0-5 2-8 5-11 0 5 2 7 4 7 1-8 1-13 4-21z"
        fill="#f2a93b"
      />
      <path d="M32 30c2 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-6 1 2 2 2 3-5z" fill="#c53d16" />
      <rect x="16" y="50" width="32" height="4" rx="2" fill="#fbf4e6" />
    </svg>
  );
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** Green or red dot plus words — the state is never carried by colour alone. */
export function OpenBadge({ open }: { open: OpenState }) {
  const { t } = useI18n();
  const { clock } = useApp();
  if (!open.isOpen) {
    return (
      <span className="badge-open is-closed">
        {t('open.closed')}
        {open.opensAt && (
          <span className="sub num">· {t('open.opensAt', { time: clock(open.opensAt) })}</span>
        )}
      </span>
    );
  }
  if (!open.acceptingOrders) return <span className="badge-open is-paused">{t('open.paused')}</span>;
  return (
    <span className="badge-open is-open">
      {t('open.now')}
      {open.closesAt && (
        <span className="sub num">· {t('open.closesAt', { time: clock(open.closesAt) })}</span>
      )}
    </span>
  );
}

export function EnvStrips() {
  const { t } = useI18n();
  const { meta } = useApp();
  const online = useOnline();
  return (
    <>
      {meta?.env === 'sandbox' && (
        <div className="strip sandbox" role="status">
          {t('env.sandbox')}
        </div>
      )}
      {!online && (
        <div className="strip offline" role="status">
          <WifiOff size={16} aria-hidden="true" /> {t('common.offline')}
        </div>
      )}
    </>
  );
}

export function LangToggle() {
  const { locale, setLocale, t } = useI18n();
  // A short visible label keeps the phone header uncluttered; the full name is the accessible one.
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
      aria-label={t('common.lang')}
      title={t('common.lang')}
    >
      <span className="row" style={{ gap: 5 }}>
        <Languages size={20} aria-hidden="true" />
        <span className="small" aria-hidden="true">
          {locale === 'ar' ? 'EN' : 'ع'}
        </span>
      </span>
    </button>
  );
}

export function SiteHeader() {
  const { t, pick } = useI18n();
  const { meta, cartCount } = useApp();
  return (
    <>
      <EnvStrips />
      <header className="topbar">
        <div className="topbar-in">
          <Link href="/" className="brand">
            <BrandMark />
            <span>{meta ? pick(meta.shop.nameAr, meta.shop.nameEn) : '…'}</span>
          </Link>
          <span className="grow" />
          <LangToggle />
          <Link href="/orders" className="icon-btn" aria-label={t('nav.orders')} title={t('nav.orders')}>
            <ClipboardList size={22} aria-hidden="true" />
          </Link>
          <Link href="/account" className="icon-btn" aria-label={t('nav.account')} title={t('nav.account')}>
            <User size={22} aria-hidden="true" />
          </Link>
          <Link
            href="/cart"
            className="icon-btn"
            aria-label={`${t('nav.cart')} (${cartCount})`}
            title={t('nav.cart')}
          >
            <ShoppingBag size={22} aria-hidden="true" />
            {cartCount > 0 && <span className="count num">{cartCount}</span>}
          </Link>
        </div>
      </header>
    </>
  );
}

export function Toasts() {
  const { toasts } = useApp();
  return (
    <div className="toasts" aria-live="polite" role="status">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.kind}`}>
          {x.text}
        </div>
      ))}
    </div>
  );
}

export function Qty({
  value,
  min = 1,
  max = 50,
  onChange,
}: {
  value: number;
  min?: number;
  max?: number;
  onChange: (n: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="qty" role="group" aria-label={t('menu.qty')}>
      <button
        type="button"
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        aria-label={t('menu.less')}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <output className="num" aria-live="polite">
        {value}
      </output>
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label={t('menu.more')}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * A modal built on the native <dialog>: the browser supplies focus containment,
 * Esc / back-gesture dismissal, the inert page and focus return.
 */
export function Sheet({
  open,
  onClose,
  labelledBy,
  small = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  small?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    // closedby="any" gives click-outside dismissal natively; this is the fallback where it is missing.
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const down = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const up = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', down);
    dialog.addEventListener('pointerup', up);
    return () => {
      dialog.removeEventListener('pointerdown', down);
      dialog.removeEventListener('pointerup', up);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`sheet${small ? ' small' : ''}`}
      aria-labelledby={labelledBy}
      onClose={onClose}
      {...{ closedby: 'any' }}
    >
      {open && (
        <>
          <button
            type="button"
            className="icon-btn sheet-close"
            onClick={() => ref.current?.close()}
            aria-label={t('common.close')}
          >
            <X size={20} aria-hidden="true" />
          </button>
          {children}
        </>
      )}
    </dialog>
  );
}

/** Ask for a typed reason (or a code) before a consequential staff action. */
export function PromptDialog({
  open,
  title,
  label,
  confirmLabel,
  danger = false,
  inputMode = 'text',
  minLength = 3,
  error,
  busy,
  onSubmit,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  label: string;
  confirmLabel: string;
  danger?: boolean;
  inputMode?: 'text' | 'numeric';
  minLength?: number;
  error?: string | null;
  busy?: boolean;
  onSubmit: (value: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  useEffect(() => {
    if (open) setValue('');
  }, [open]);
  return (
    <Sheet open={open} onClose={onClose} labelledBy="prompt-title" small>
      <form
        className="sheet-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim().length >= minLength) onSubmit(value.trim());
        }}
      >
        <h1 id="prompt-title" className="h2" style={{ paddingInlineEnd: 44 }}>
          {title}
        </h1>
        {children}
        <label className="field">
          <span>{label}</span>
          <input
            className={`input${inputMode === 'numeric' ? ' num' : ''}`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            required
            minLength={minLength}
            maxLength={inputMode === 'numeric' ? 8 : 200}
            inputMode={inputMode}
            autoComplete="off"
          />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="button" className="btn grow" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className={`btn grow ${danger ? 'danger' : 'primary'}`}
            disabled={busy || value.trim().length < minLength}
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
