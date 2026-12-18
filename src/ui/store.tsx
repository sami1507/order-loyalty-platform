'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { CartLineInput, CustomerAccount, ShopInfo, StaffUser } from '@/shared/types';
import { api } from './api';
import { formatClock, formatMoney, useI18n } from './i18n';

export interface Meta extends ShopInfo {
  pushKey?: string | null;
  staff: StaffUser | null;
  account: CustomerAccount | null;
  links: { live: string; sandbox: string };
}
export interface CartLine extends CartLineInput {
  /** Stable identity of a line in this browser. */
  key: string;
}
interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error' | 'info';
}

interface App {
  meta: Meta | null;
  metaFailed: boolean;
  refreshMeta: () => Promise<void>;
  money: (minor: number) => string;
  clock: (iso: string) => string;
  // cart
  cart: CartLine[];
  cartReady: boolean;
  cartCount: number;
  addLine: (line: CartLineInput) => void;
  updateLine: (key: string, patch: Partial<CartLineInput>) => void;
  removeLine: (key: string) => void;
  clearCart: () => void;
  coupon: string;
  setCoupon: (code: string) => void;
  redeem: number;
  setRedeem: (points: number) => void;
  favourites: number[];
  toggleFavourite: (productId: number) => void;
  // feedback
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind']) => void;
}
const Ctx = createContext<App | null>(null);

const CART_KEY = 'olp.cart.v1';
const FAV_KEY = 'olp.favourites.v1';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback; // private mode, blocked storage, corrupted value
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* the cart then lives for this visit only */
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaFailed, setMetaFailed] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [extras, setExtras] = useState<{ coupon: string; redeem: number }>({ coupon: '', redeem: 0 });
  const [favourites, setFavourites] = useState<number[]>([]);
  const [cartReady, setCartReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextToast = useRef(1);

  const refreshMeta = useCallback(async () => {
    try {
      setMeta(await api<Meta>('/api/meta'));
      setMetaFailed(false);
    } catch {
      setMetaFailed(true);
    }
  }, []);

  useEffect(() => {
    void refreshMeta();
    // Opening hours change with the clock, so the badge is refreshed regularly.
    const id = setInterval(() => document.visibilityState === 'visible' && void refreshMeta(), 60_000);
    const wake = () => document.visibilityState === 'visible' && void refreshMeta();
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [refreshMeta]);

  useEffect(() => {
    const stored = load<{ lines: CartLine[]; coupon: string; redeem: number }>(CART_KEY, {
      lines: [],
      coupon: '',
      redeem: 0,
    });
    setCart(Array.isArray(stored.lines) ? stored.lines : []);
    setExtras({ coupon: stored.coupon ?? '', redeem: stored.redeem ?? 0 });
    setFavourites(load<number[]>(FAV_KEY, []));
    setCartReady(true);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);
  useEffect(() => {
    if (cartReady) save(CART_KEY, { lines: cart, ...extras });
  }, [cart, extras, cartReady]);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = nextToast.current++;
    setToasts((list) => [...list.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);

  const value = useMemo<App>(() => {
    const currency = meta?.shop.currency ?? 'ILS';
    const timeZone = meta?.shop.timeZone ?? 'Asia/Jerusalem';
    return {
      meta,
      metaFailed,
      refreshMeta,
      money: (minor) => formatMoney(minor, currency, locale),
      clock: (iso) => formatClock(iso, timeZone, locale),
      cart,
      cartReady,
      cartCount: cart.reduce((n, l) => n + l.qty, 0),
      addLine: (line) =>
        setCart((lines) => {
          // The same product with the same choices and note is one line with a higher quantity.
          const same = lines.find(
            (l) =>
              l.productId === line.productId &&
              (l.note ?? '') === (line.note ?? '') &&
              [...l.optionIds].sort().join() === [...line.optionIds].sort().join(),
          );
          if (same) return lines.map((l) => (l === same ? { ...l, qty: Math.min(50, l.qty + line.qty) } : l));
          return [
            ...lines,
            { ...line, key: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` },
          ];
        }),
      updateLine: (key, patch) =>
        setCart((lines) => lines.map((l) => (l.key === key ? { ...l, ...patch } : l))),
      removeLine: (key) => setCart((lines) => lines.filter((l) => l.key !== key)),
      clearCart: () => {
        setCart([]);
        setExtras({ coupon: '', redeem: 0 });
      },
      coupon: extras.coupon,
      setCoupon: (coupon) => setExtras((x) => ({ ...x, coupon })),
      redeem: extras.redeem,
      setRedeem: (redeem) => setExtras((x) => ({ ...x, redeem })),
      favourites,
      toggleFavourite: (id) =>
        setFavourites((list) => {
          const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
          save(FAV_KEY, next);
          return next;
        }),
      toasts,
      toast,
    };
  }, [meta, metaFailed, refreshMeta, locale, cart, cartReady, extras, favourites, toasts, toast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): App {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp outside AppProvider');
  return ctx;
}
